#!/usr/bin/env python3
"""DO THE SAME FORMATS DECODE IN A SECOND ENGINE? The image-format measurement, in Firefox.

    python3 bench/img-formats/firefox-formats.py
    python3 bench/img-formats/firefox-formats.py --headed
    python3 bench/img-formats/firefox-formats.py --prove-failure

A per-format answer is a platform claim, and a platform claim from one engine is a Chrome claim.
This matters most for the format whose answer decides a feature: SVG. `createImageBitmap` is
specified over a raster source, and an SVG needs a renderer and a document to resolve its intrinsic
size against — so the two engines are free to disagree, and whether they do is the difference
between "this system cannot draw an SVG in a process" and "Chrome cannot".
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

import bidi         # noqa: E402  the project's one WebDriver BiDi driver
import serve        # noqa: E402  the project's one static server, COOP/COEP and ranges

sys.path.insert(0, str(HERE))
from probe import EXACT_CLAUSE, verdict_of  # noqa: E402  ONE verdict function for both engines

DOC = "/bench/img-formats/page.html"
#: A cold Firefox profile fetches the libos module graph with `Cache-Control: no-store` on every
#: response, which is what this is an order above.
DEADLINE_S = 180.0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--headed", action="store_true", help="show the browser")
    ap.add_argument("--prove-failure", action="store_true",
                    help="drive `?control=truncate`, where every decoder is handed eight bytes. "
                         "EVERY format must refuse; it exits 0 when they did.")
    args = ap.parse_args(argv[1:])

    os.chdir(REPO)
    if not bidi.find_firefox():
        print(json.dumps({"ok": False, "state": "no-firefox",
                          "why": "no Firefox on this machine; scripts/bidi.py needs one"},
                         indent=2))
        return 3
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    query = "?control=truncate" if args.prove_failure else ""
    url = "http://127.0.0.1:%d%s%s" % (port, DOC, query)
    print("firefox image-format gate  %s" % url, file=sys.stderr)

    try:
        with bidi.Firefox(headless=not args.headed) as ff:
            ff.navigate(url)
            deadline = time.time() + DEADLINE_S
            state = ""
            while time.time() < deadline:
                state = ff.evaluate(
                    "(() => { const s = globalThis.IMGFMT && globalThis.IMGFMT.state; "
                    "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()",
                    raw=True)
                if state:
                    break
                time.sleep(0.5)
            if state != "done":
                why = ff.evaluate("String((globalThis.IMGFMT && globalThis.IMGFMT.why) || '')",
                                  raw=True)
                print(json.dumps({"ok": False, "state": state or "timeout", "why": why}, indent=2))
                return 3
            # WITHOUT `raw`, `scripts/bidi.py` PARSES the JSON this returns, so there is no
            # `json.loads` here. With it, a string comes back verbatim — which is what the log is.
            r = ff.evaluate("JSON.stringify(globalThis.IMGFMT.results)")
            log = ff.evaluate("document.getElementById('log').textContent", raw=True)
    finally:
        httpd.shutdown()
        httpd.server_close()

    row = (r or {}).get("row") or {}
    control = "truncate" if args.prove_failure else ""
    v = verdict_of(row, control)
    print(log)
    print(json.dumps({"ok": True, "engine": "firefox", "verdict": v, "measured": row}, indent=2))

    refused = set(v["refused"])
    every = {f["ext"] for f in (row.get("formats") or [])}
    if args.prove_failure:
        if refused != every:
            print("CONTROL FAILED: %s decoded eight bytes in Firefox, which cannot be an image"
                  % ", ".join(sorted(every - refused)), file=sys.stderr)
            return 4
        return 0
    if v["realmHasCreateImageBitmap"] != "function":
        print("NO FIGURES: this Firefox realm has no createImageBitmap", file=sys.stderr)
        return 4
    if not v[EXACT_CLAUSE]:
        print("DRIFT: %s" % "; ".join(v["losslessFormatsThatDrifted"]), file=sys.stderr)
        return 4
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
