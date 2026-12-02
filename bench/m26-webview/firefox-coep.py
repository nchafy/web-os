#!/usr/bin/env python3
"""THE SAME QUESTION IN A SECOND ENGINE, because the answer is a Chrome-shaped one.

    pkill -9 -f "showup-firefox-"            # IN A SEPARATE COMMAND. See CLAUDE.md.
    python3 bench/m26-webview/firefox-coep.py

`bench/m26-webview/probe.py` measured in Chrome that a web view is reachable, and that it takes
BOTH `COEP: credentialless` on the document AND the `credentialless` attribute on the iframe. The
attribute is a Chrome-originated feature. `CLAUDE.md` is blunt about what assuming otherwise costs:
"The suite drives Chrome only, and that has now cost two milestones... It has now cost four...
IT HAS NOW COST FIVE." A capability this milestone would be designed around has to be asked of the
other engine before any of it is designed.

EXIT 4 ON DISAGREEMENT, not on an answer. `bench/m23-blit/firefox-decode.py` set that precedent: a
decode site available in one engine is not one, and the useful signal is whether the two engines
agree — a web view that works in Chrome and is blank in Firefox is a feature this project does not
have, by its own standard.
"""
from __future__ import annotations

import http.server
import json
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import bidi         # noqa: E402  the project's one Firefox driver, WebDriver BiDi

#: Reused verbatim from the Chrome probe, so both engines are asked by the same server with the
#: same headers. A second copy of the handler is a second chance to serve a different policy.
sys.path.insert(0, str(HERE))
from probe import Handler, POLICIES  # noqa: E402


def serve(coep: str, corp: bool = False):
    cls = type("H", (Handler,), {"coep": coep, "corp": corp})
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), cls)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def world(ff, coep: str, frame_attr: bool, other_corp: bool = False,
          same_origin: bool = False, label: str = "") -> dict:
    host, host_port = serve(coep, corp=other_corp)
    other, other_port = serve("require-corp", corp=other_corp)
    try:
        origin = "http://127.0.0.1:%d" % (host_port if same_origin else other_port)
        url = ("http://127.0.0.1:%d/bench/m26-webview/page.html?policy=%s&other=%s%s"
               % (host_port, label or coep, origin,
                  "&frame_credentialless=1" if frame_attr else ""))
        ff.navigate(url)
        deadline = time.time() + 60
        state = ""
        while time.time() < deadline:
            state = ff.evaluate(
                "(() => { const s = globalThis.M26WV && globalThis.M26WV.state; "
                "return (s === 'done' || s === 'error') ? s : '' })()")
            if state:
                break
            time.sleep(0.25)
        if state != "done":
            return {"policy": coep, "frameAttr": frame_attr, "error": state or "timeout"}
        # `bidi.evaluate` DESERIALIZES ALREADY and hands back a dict; `cdp.evaluate` hands back
        # the string. Wrapping this in `json.loads` raised TypeError — the two drivers do not have
        # the same return contract, which is worth knowing before a third bench assumes they do.
        return ff.evaluate("JSON.stringify(globalThis.M26WV.results)")
    finally:
        for s in (host, other):
            s.shutdown()
            s.server_close()


def main() -> int:
    rows = []
    try:
        with bidi.Firefox() as ff:
            for coep in POLICIES:
                rows.append(world(ff, coep, frame_attr=False))
            rows.append(world(ff, "credentialless", frame_attr=True))
            rows.append(world(ff, "require-corp", False, other_corp=True,
                              label="require-corp|frame sends CORP"))
            rows.append(world(ff, "require-corp", False, same_origin=True,
                              label="require-corp|same-origin frame"))
    except bidi.BidiError as error:
        print(json.dumps({"ok": False, "why": str(error)}, indent=2))
        return 3

    print("")
    print("FIREFOX")
    got = {}
    for row in rows:
        tag = row.get("policy", "?") + ("+frameattr" if row.get("frameCredentialless") else "")
        if row.get("error"):
            print("  %-26s COULD NOT MEASURE: %s" % (tag, row["error"]))
            continue
        iso = bool(row.get("isolated")) and bool(row.get("sab"))
        arrived = bool((row.get("frame") or {}).get("arrived"))
        got[tag] = (iso, arrived)
        print("  %-26s isolated+SAB %-5s   cross-origin frame loaded %s" % (tag, iso, arrived))
        payload = (row.get("frame") or {}).get("payload")
        if payload:
            has = payload.get("has") or {}
            print("       the frame has: %s"
                  % ", ".join(k for k in sorted(has) if has[k]))

    #: WHAT CHROME SAID, from `probe.py`'s own run on 2026-12-02. Written down so a disagreement is
    #: reported rather than left for a reader to notice, and so a change in EITHER engine shows up.
    chrome = {
        "require-corp": (True, False),
        "credentialless": (True, False),
        "credentialless+frameattr": (True, True),
        # Filled in from probe.py's own run; a disagreement on either is the finding.
        "require-corp|frame sends CORP": (True, True),
        "require-corp|same-origin frame": (True, True),
    }
    print("")
    disagree = [k for k in chrome if k in got and got[k] != chrome[k]]
    missing = [k for k in chrome if k not in got]
    for k in sorted(set(disagree)):
        print("  DISAGREES on %s: Chrome %s, Firefox %s" % (k, chrome[k], got[k]))
    for k in sorted(missing):
        print("  UNMEASURED in Firefox: %s" % k)

    if not disagree and not missing:
        print("  AGREED on all three worlds. A web view is reachable in BOTH engines, and the")
        print("  design may rest on the document header plus the per-frame attribute.")
        return 0
    print("")
    print("  THE ENGINES DISAGREE, so a web view built on the Chrome reading would be blank in")
    print("  Firefox. That is the class of defect CLAUDE.md records five milestones of, and it is")
    print("  the whole reason this ran before anything was designed.")
    return 4


if __name__ == "__main__":
    raise SystemExit(main())
