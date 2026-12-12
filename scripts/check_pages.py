#!/usr/bin/env python3
"""Syntax-check the inline module of every page in `www/`, without a browser.

    scripts/check_pages.py                  # every www/*.html
    scripts/check_pages.py --prove-failure  # inject a syntax error; the run MUST report it
    scripts/check_pages.py www/m14.html     # one page
"""
from __future__ import annotations

import argparse
import pathlib
import re
import subprocess
import sys
import tempfile

REPO = pathlib.Path(__file__).resolve().parent.parent

#: The inline module. `type="module"` and not every `<script>`: the classic ones are the little
#: bootstrap blocks that set `globalThis.M14`, and they are not modules — `node --check` would
#: reject a bare `import` in them for the wrong reason.
MODULE_RE = re.compile(r'<script type="module">(.*?)</script>', re.S)

#: What `--prove-failure` injects. A redeclaration rather than a stray bracket, because the defect
#: this script was written for was a redeclaration and a control must break the thing the check is
#: about (CLAUDE.md).
#: The identifier the poison redeclares, named once so the injection and the assertion that it was
#: reported cannot drift apart.
POISON_ID = "__proveFailure"
POISON = "\nconst %s = 1\nconst %s = 2\n" % (POISON_ID, POISON_ID)


def check_source(body: str, label: str) -> str:
    """Parse one module body. Returns "" when it parses, else the error, with its line."""
    with tempfile.NamedTemporaryFile("w", suffix=".mjs", delete=False) as handle:
        handle.write(body)
        # RESOLVED, because node prints the real path and the substitution below is textual. On
        # macOS `tempfile` answers `/var/folders/…` where node prints `/private/var/folders/…`, so
        # an unresolved name matched only the tail and left `/private` glued to the label —
        # `/privatewww/index.html`, a path no reader can open.
        path = str(pathlib.Path(handle.name).resolve())
    try:
        done = subprocess.run(["node", "--check", path], capture_output=True, text=True)
        if done.returncode == 0:
            return ""
        # node prints the temp path; the line number is the useful part and the temp name is not.
        out = (done.stderr or done.stdout or "").strip()
        return out.replace(path, label)
    finally:
        pathlib.Path(path).unlink(missing_ok=True)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pages", nargs="*", help="pages to check; default every www/*.html")
    ap.add_argument("--prove-failure", action="store_true",
                    help="inject a redeclaration into every module; the run MUST report it")
    args = ap.parse_args(argv)

    pages = [pathlib.Path(p) for p in args.pages] or sorted((REPO / "www").glob("*.html"))
    if not pages:
        print("no pages found under www/", file=sys.stderr)
        return 2

    checked = 0
    bad: list[str] = []
    for page in pages:
        text = page.read_text(encoding="utf-8")
        rel = page.relative_to(REPO) if page.is_absolute() else page
        bodies = MODULE_RE.findall(text)
        if not bodies:
            print("%-22s no inline module" % rel)
            continue
        for index, body in enumerate(bodies):
            label = "%s (module %d)" % (rel, index)
            if args.prove_failure:
                body += POISON
            error = check_source(body, label)
            checked += 1
            if error:
                bad.append(error)
                print("%-22s FAIL\n%s" % (label, error))
            else:
                print("%-22s ok  %d lines" % (label, body.count("\n") + 1))

    print("\n%d module(s) checked, %d failed" % (checked, len(bad)))
    if args.prove_failure:
        # EXIT 0 WHEN THE PROOF SUCCEEDED, which is `scripts/check.py`'s own convention: a
        # non-zero exit is reserved for a proof that FAILED to fail.
        # THE INJECTED FAULT AND NOT MERELY A FAULT. Counting failures makes a module that was
        # already broken score as a proof, and the line below then claims a redeclaration that was
        # never reported. `POISON` names its own identifier, so the error must carry it.
        named = [e for e in bad if POISON_ID in e]
        if len(named) == checked and checked:
            print("the proof succeeded: every module reported its injected redeclaration")
            return 0
        print("THE PROOF FAILED: %d of %d modules did not report the injected redeclaration "
              "(%d failed for some other reason)"
              % (checked - len(named), checked, len(bad) - len(named)))
        return 1
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
