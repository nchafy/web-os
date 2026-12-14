#!/usr/bin/env python3
"""Move a program's file-reading closure into its view as an exported function.

THE SECOND HALF OF THE SPLIT. `scripts/write_view.py` moves the drawing; this moves the reading.
`src/bin/inspect.mjs` needs both, because to draw a window's picture you need that window's
readings, and a second copy of the reading is a second answer to the same question.

WHAT A READER IS, AND WHY IT MAY LIVE IN A VIEW. It issues syscalls through the `env` it is handed
and closes over none. That is not a weakening of the view contract, it is the contract: a view
receives a capability per call exactly as a program does, and holds nothing between calls. A view
that CAPTURED an env -- stored it at module scope, or returned a closure over it -- would be holding
one, and that is the line.

THE SEAM IS WHERE THE READING STOPS AND THE WINDOW STARTS. `wchan`'s sampler picked an opening
cursor and re-clamped the scroll in its last eleven lines, which made a reading depend on `visible`,
`setScroll` and `clamp`. Those stayed with the caller. A reader that cannot be separated from its
window's cursor is NOT extracted by this script -- `xray`'s `snapshot` interleaves the two through
167 lines and is left alone rather than forced.

THE WRITE-BACK IS ONE CALL FOR EVERY EXIT. A reader returns 0 or a negative errno, and an early
errno must not leave the caller holding half a sample it has no way to detect.
"""

from __future__ import annotations

import argparse
import pathlib
import re
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from extract_view import ROOT, block_at, code_only, declared_in  # noqa: E402


def analyse_reader(name: str, fn: str) -> dict:
    lines = (ROOT / "src" / "bin" / f"{name}.mjs").read_text().split("\n")
    start = next(i for i, l in enumerate(lines) if re.match(rf"  const {fn} = ", l))
    end = block_at(lines, start)
    body = lines[start + 1:end]
    code = code_only("\n".join(body))
    local = declared_in(code)

    writes = sorted({
        m.group(1) for m in
        re.finditer(r"(?<![.\w$])([A-Za-z_$][\w$]*)\s*(?:=[^=]|\+=|-=|\+\+|--)", code)
        if m.group(1) not in local})

    ui = [i + 1 for i, l in enumerate(body)
          if re.search(r"setScroll|visible\(|clamp\(|paint\(", l)]
    return {"lines": lines, "start": start, "end": end, "body": body,
            "writes": writes, "ui": ui, "signature": lines[start]}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("name")
    ap.add_argument("fn", help="the closure in run(), e.g. `sample` or `reread`")
    args = ap.parse_args(argv)

    a = analyse_reader(args.name, args.fn)
    print(f"{args.name}.{args.fn}: lines {a['start'] + 1}-{a['end'] + 1} "
          f"({len(a['body'])} body)")
    print(f"  signature: {a['signature'].strip()}")
    print(f"  writes to run()'s scope: {a['writes'] or '(none)'}")
    if a["ui"]:
        print(f"  REFUSED: it touches the window at body line(s) {a['ui']}. A reading entangled "
              f"with a cursor is separated by hand or not at all -- see this script's docstring.")
        return 2
    print("  no window state touched, so the seam is clean")
    print("  REPORT ONLY. This script does not move code and has no --apply: the move is a cut, a")
    print("  ctx parameter and a rewritten call site, and a wrong one is a ReferenceError inside a")
    print("  process that no gate here would see. It carried an --apply flag with no writer behind")
    print("  it, which reported three extractions that never happened, at exit 0.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
