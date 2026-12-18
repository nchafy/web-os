#!/usr/bin/env python3
"""WHICH IMAGE FORMATS CAN A PROCESS DECODE? The measurement `img` is written against.

    python3 bench/img-formats/probe.py                    # the measurement
    python3 bench/img-formats/probe.py --control-truncate  # eight bytes each; ALL must refuse
    python3 bench/img-formats/probe.py --control-no-mime   # the stated type withheld
    python3 bench/img-formats/probe.py --prove-failure     # ...and the truncate gate, fired on the
                                                           # plain world, where it MUST NOT pass
    python3 bench/img-formats/probe.py --headed            # watch it
    python3 bench/img-formats/firefox-formats.py           # ...and the same question in Firefox

`bench/m23-blit/` answered the question for a PNG: a decode promise settles inside a real process in
a stripped realm, in an awaited turn, and the pixels come back byte-exact. The association table is
about to name five more extensions, and an answer assumed per format is an answer invented — a
`.svg` row whose window is blank is a promise the table made and the program could not keep.

WHAT A CORRECT RESULT LOOKS LIKE. Every format reports a verdict with a reason; the rasters decode
and the lossless ones come back exact. SVG is the one whose answer is not known in advance, and
either answer is a finding: it decides whether `img` draws an SVG or refuses one by name.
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

DOC = "/bench/img-formats/page.html"
DEADLINE_S = 180.0

#: The formats whose encoding is lossless for this picture, so a non-zero delta is a DEFECT and not
#: a cost. Derived from the program's own rows rather than restated: `lossless` travels with each.
#: Kept here only as the name of the idea the gate below reads.
EXACT_CLAUSE = "every lossless format comes back pixel-exact"


def verdict_of(row: dict, control: str) -> dict:
    """What the figures permit, scored from the rows rather than asserted."""
    formats = row.get("formats") or []
    summary = row.get("summary") or {}
    realm = row.get("realmHas") or {}
    v = {
        "realmHasCreateImageBitmap": realm.get("createImageBitmap"),
        "realmFetchIsStripped": realm.get("fetch") == "undefined",
        "decoded": summary.get("decoded") or [],
        "refused": summary.get("refused") or [],
        "pixelExact": summary.get("exact") or [],
        "mimeMattersFor": summary.get("mimeMattersFor") or [],
    }
    lossy = [f["ext"] for f in formats if not f.get("lossless")]
    drifted = [
        "%s: maxDelta %s" % (f["ext"], f.get("maxDelta"))
        for f in formats
        if f.get("lossless") and f.get("decoded") and not f.get("exact")
    ]
    v["losslessFormatsThatDrifted"] = drifted
    v[EXACT_CLAUSE] = not drifted
    v["lossyFormats"] = {f: next((x.get("maxDelta") for x in formats if x["ext"] == f), None)
                         for f in lossy}
    if control == "truncate":
        v["control"] = ("truncate: eight bytes of each file. Every format MUST refuse; %d did"
                        % len(v["refused"]))
    elif control == "no-mime":
        v["control"] = ("no-mime: the stated type withheld, so every decode is sniffed. A format "
                        "that decodes here needed no type")
    else:
        v["control"] = ""
    return v


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--control-truncate", action="store_true",
                    help="hand every decoder the first eight bytes of its own file. EVERY format "
                         "MUST refuse; a decode here would be this probe reporting its own bug.")
    ap.add_argument("--control-no-mime", action="store_true",
                    help="withhold the stated MIME type, so every decode is sniffed. Whichever "
                         "formats stop decoding are the ones whose type is load-bearing.")
    ap.add_argument("--prove-failure", action="store_true",
                    help="run the PLAIN world and apply the truncate control's gate to it. The "
                         "rasters decode, the gate demands that every format refuse, so the gate "
                         "MUST fire — exits 0 when it did, because a gate nobody has seen fire is "
                         "a gate nobody has checked (CLAUDE.md).")
    ap.add_argument("--headed", action="store_true", help="show the browser")
    args = ap.parse_args(argv[1:])

    if args.control_truncate and args.control_no_mime:
        print("the two controls move different subsets and MUST NOT be combined: a run with both "
              "cannot attribute a refusal to either", file=sys.stderr)
        return 2

    control = "truncate" if args.control_truncate else ("no-mime" if args.control_no_mime else "")

    os.chdir(REPO)
    httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
    port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    query = ("?control=%s" % control) if control else ""
    url = "http://127.0.0.1:%d%s%s" % (port, DOC, query)
    print("image-format decode probe  %s" % url, file=sys.stderr)

    try:
        with cdp.Browser(headless=not args.headed) as browser:
            page = browser.page()
            page.navigate(url, timeout=60)
            deadline = time.time() + DEADLINE_S
            state = ""
            while time.time() < deadline:
                state = page.evaluate(
                    "(() => { const s = globalThis.IMGFMT && globalThis.IMGFMT.state; "
                    "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")
                if state:
                    break
                time.sleep(0.25)
            if state != "done":
                why = page.evaluate("String((globalThis.IMGFMT && globalThis.IMGFMT.why) || '')")
                print(json.dumps({"ok": False, "state": state or "timeout", "why": why}, indent=2))
                return 3
            got = page.evaluate("JSON.stringify(globalThis.IMGFMT.results)")
            log = page.evaluate("document.getElementById('log').textContent")
    except cdp.CDPError as error:
        print(json.dumps({"ok": False, "state": "no-browser", "why": str(error)}, indent=2))
        return 3
    finally:
        httpd.shutdown()
        httpd.server_close()

    r = json.loads(got)
    row = r.get("row") or {}
    v = verdict_of(row, control)
    print(log)
    print(json.dumps({"ok": True, "verdict": v, "measured": row}, indent=2))

    refused = set(v["refused"])
    every = {f["ext"] for f in (row.get("formats") or [])}

    if args.prove_failure:
        if refused == every:
            print("PROOF FAILED: the plain world refused every format too, so the truncate gate "
                  "does not discriminate", file=sys.stderr)
            return 4
        print("PROOF SUCCEEDED: the truncate gate fired on the plain world — %d of %d formats "
              "decoded where the gate demands none do"
              % (len(every - refused), len(every)), file=sys.stderr)
        return 0
    if args.control_truncate:
        if refused != every:
            print("CONTROL FAILED: %s decoded eight bytes, which cannot be an image"
                  % ", ".join(sorted(every - refused)), file=sys.stderr)
            return 4
        return 0
    if v["realmHasCreateImageBitmap"] != "function":
        print("NO FIGURES: the realm has no createImageBitmap, so nothing here was measured in the "
              "realm M6 ships", file=sys.stderr)
        return 4
    if not v[EXACT_CLAUSE]:
        print("DRIFT: %s" % "; ".join(v["losslessFormatsThatDrifted"]), file=sys.stderr)
        return 4
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
