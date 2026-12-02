#!/usr/bin/env python3
"""CAN THIS OPERATING SYSTEM HOLD A WEB VIEW AT ALL? Asked before any ABI is designed.

    python3 bench/m26-webview/probe.py             # both policies, which is the whole measurement
    python3 bench/m26-webview/probe.py --headed    # watch it

web-os needs `SharedArrayBuffer` — the syscall channel IS one (constraint 1) — and that needs
cross-origin isolation, which `scripts/serve.py` buys with
`Cross-Origin-Embedder-Policy: require-corp`. Under `require-corp` every embedded resource, iframes
included, must itself send `Cross-Origin-Resource-Policy`, and no ordinary site does. So before
anyone designs a `WROLE_WEBVIEW` or a fourth window content mode, the question is whether a web
view can exist here at all.

`COEP: credentialless` is the candidate: it is meant to keep isolation while letting cross-origin
frames load without their cooperation, by sending no credentials. THREE WORLDS ARE RUN AND THE
COMPARISON IS THE MEASUREMENT:

    require-corp                 the policy shipped today
    credentialless               the candidate
    credentialless + frame attr  the per-frame form of the same opt-in

THE SECOND ORIGIN IS A SECOND PORT ON LOOPBACK, which is a genuine cross-origin by the same-origin
rule. A probe that embedded a real website would be measuring somebody else's headers and would
fail for reasons that are not about this system.

WHAT A FAILURE HERE MEANS, stated up front so the result is not over-read: if isolation does not
survive `credentialless`, a web view costs the kernel and the milestone is dead. If isolation
survives but frames still do not load, the milestone collapses from "browse the web" to "embed
content that opted in" — a different, much smaller feature. Either way that is worth an afternoon
rather than a milestone.
"""
from __future__ import annotations

import argparse
import http.server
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

#: The policies compared. `require-corp` is what `scripts/serve.py` ships today.
POLICIES = ("require-corp", "credentialless")


class Handler(http.server.SimpleHTTPRequestHandler):
    """Serve the repo with a CHOSEN `COEP`, and nothing else clever.

    NOT `scripts/serve.py`: that file ships one policy on purpose and this probe's whole subject is
    the difference between two. Reusing it would mean adding a flag to the server every page in the
    suite is served by, to answer a question no page in the suite asks.
    """

    coep = "require-corp"
    #: Whether this origin sends `Cross-Origin-Resource-Policy`. The EMBEDDED origin does not, which
    #: is what makes it stand for an ordinary website: a cooperating one is a different measurement.
    corp = False

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", type(self).coep)
        if type(self).corp:
            self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def translate_path(self, path):
        rel = path.split("?", 1)[0].lstrip("/")
        return str(REPO / rel)

    def log_message(self, *_args):
        return


def serve(coep: str, corp: bool) -> tuple[http.server.ThreadingHTTPServer, int]:
    cls = type("H", (Handler,), {"coep": coep, "corp": corp})
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), cls)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def world(browser, coep: str, frame_credentialless: bool,
          other_corp: bool = False, same_origin: bool = False, label: str = "") -> dict:
    """One policy, measured.

    `other_corp` makes the embedded origin send `Cross-Origin-Resource-Policy: cross-origin` — a
    COOPERATING site, which is what content we serve ourselves would be. `same_origin` embeds from
    the HOST's own origin instead of a second port, which is the local-content case and the one a
    design can actually rely on.
    """
    host, host_port = serve(coep, corp=False)
    other, other_port = serve("require-corp", corp=other_corp)
    try:
        origin = ("http://127.0.0.1:%d" % (host_port if same_origin else other_port))
        url = ("http://127.0.0.1:%d/bench/m26-webview/page.html?policy=%s&other=%s%s"
               % (host_port, label or coep, origin,
                  "&frame_credentialless=1" if frame_credentialless else ""))
        page = browser.page()
        page.navigate(url, timeout=60)
        deadline = time.time() + 60
        state = ""
        while time.time() < deadline:
            state = page.evaluate(
                "(() => { const s = globalThis.M26WV && globalThis.M26WV.state; "
                "return (s === 'done' || s === 'error') ? s : '' })()")
            if state:
                break
            time.sleep(0.2)
        if state != "done":
            why = page.evaluate("String((globalThis.M26WV && globalThis.M26WV.why) || '')")
            return {"policy": coep, "frameAttr": frame_credentialless,
                    "error": why or "never reached done"}
        got = page.evaluate("JSON.stringify(globalThis.M26WV.results)")
        log = page.evaluate("document.getElementById('log').textContent")
        row = json.loads(got)
        row["log"] = log
        return row
    finally:
        for s in (host, other):
            s.shutdown()
            s.server_close()


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--headed", action="store_true", help="show the browser")
    args = ap.parse_args(argv[1:])
    os.chdir(REPO)

    rows = []
    try:
        with cdp.Browser(headless=not args.headed) as browser:
            for coep in POLICIES:
                rows.append(world(browser, coep, frame_credentialless=False))
            # THE PER-FRAME OPT-IN, only under `credentialless`: the attribute is meaningless when
            # the document already demands CORP of everything.
            rows.append(world(browser, "credentialless", frame_credentialless=True))
            # AND THE TWO WORLDS THAT SAY WHAT IS REACHABLE WITHOUT CHANGING THE POLICY AT ALL.
            # If either loads under `require-corp`, a web view over content this system serves
            # needs no new header and no Chrome-only attribute — which is a different feature from
            # browsing, and one both engines can be expected to agree about.
            rows.append(world(browser, "require-corp", False, other_corp=True,
                              label="require-corp|frame sends CORP"))
            rows.append(world(browser, "require-corp", False, same_origin=True,
                              label="require-corp|same-origin frame"))
    except cdp.CDPError as error:
        print(json.dumps({"ok": False, "why": str(error)}, indent=2))
        return 3

    for row in rows:
        print("")
        print("=" * 78)
        print(row.get("log") or json.dumps(row, indent=2))

    print("")
    print("=" * 78)
    print("WHAT THIS MEANS FOR A WEBVIEW MILESTONE")
    print("")
    verdicts = []
    for row in rows:
        tag = row.get("policy", "?") + ("+frameattr" if row.get("frameCredentialless") else "")
        if row.get("error"):
            print("  %-26s COULD NOT MEASURE: %s" % (tag, row["error"]))
            verdicts.append((tag, None, None))
            continue
        iso = bool(row.get("isolated")) and bool(row.get("sab"))
        arrived = bool((row.get("frame") or {}).get("arrived"))
        print("  %-26s isolated+SAB %-5s   cross-origin frame loaded %s"
              % (tag, iso, arrived))
        verdicts.append((tag, iso, arrived))

    print("")
    shipped = next((v for v in verdicts if v[0] == "require-corp"), None)
    cred = next((v for v in verdicts if v[0] == "credentialless"), None)
    attr = next((v for v in verdicts if v[0].endswith("+frameattr")), None)

    if shipped and shipped[1] and not shipped[2]:
        print("  CONFIRMED: under the policy shipped TODAY the kernel works and a cross-origin")
        print("  frame does NOT load. That is the blocker, measured rather than assumed.")
    if cred and cred[1] is False:
        print("  DEAD: `credentialless` costs cross-origin isolation, so it costs the kernel.")
        print("  A web view cannot be had this way at any price.")
    elif attr and attr[1] and attr[2]:
        # THE DOCUMENT HEADER ALONE IS NOT THE ANSWER, and reading only that row understated this
        # run once: the header keeps isolation but loads nothing, and it is the header PLUS the
        # per-frame `credentialless` attribute that loads a frame. BOTH are required, which is a
        # sharper finding than either row alone.
        print("  OPEN, AND IT TAKES BOTH: `COEP: credentialless` on the DOCUMENT *and* the")
        print("  `credentialless` attribute on the IFRAME. Isolation and the SharedArrayBuffer")
        print("  survive, and a cross-origin frame loads with NO cooperation from it.")
        if cred and cred[1] and not cred[2]:
            print("  The header on its own loads nothing — so a design that set only the header")
            print("  would ship a web view that is permanently blank.")
    elif cred and cred[1] and not cred[2]:
        print("  NARROWED: `credentialless` keeps isolation but no frame loaded, with or without")
        print("  the per-frame attribute. So the milestone is NOT 'browse the web'. It is 'embed")
        print("  content that opted in', which is a different and much smaller feature.")
    print("")
    print("  AND THE CAPABILITY QUESTION IS SEPARATE FROM BOTH. Whatever loads, the frame's own")
    print("  report says which of the bindings M6 strips from a process it still has. A web view")
    print("  is a capability the SYSTEM grants, not one a process gains — the surface's own")
    print("  arrangement (D31, constraint 219) — and that is the only shape in which it preserves")
    print("  the one invariant.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
