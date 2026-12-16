#!/usr/bin/env python3
"""Which checks a change can reach, derived from what each check's page actually imports.

`scripts/check.py --changed` narrows a run to the checks a working tree's edits can affect. The
narrowing is only as honest as this mapping, so the mapping is DERIVED and not written down: a
hand-kept table of "m22 covers these files" is a table that goes stale the first time an import
moves, and a stale table narrows a run silently - the one failure mode a harness must not have.

The rule that makes it safe: a changed path this file cannot place selects EVERYTHING. Unknown is
never treated as unaffected. `scripts/check.py` itself, `docs/`, a new directory, a renamed module -
all of them widen the run to the full suite rather than quietly shrinking it.

Run it directly to see the mapping for the current tree:

    python3 scripts/affected.py                 # the checks the working tree's edits can reach
    python3 scripts/affected.py --explain       # and why each one was selected
    python3 scripts/affected.py --base origin/main   # include what is committed on this branch
"""
from __future__ import annotations

import argparse
import pathlib
import re
import subprocess
import sys
from typing import Dict, Iterable, List, Sequence, Set, Tuple

REPO = pathlib.Path(__file__).resolve().parents[1]

#: Every form this tree uses to name another module or asset from inside a page or a module:
#: `from "/src/abi.mjs"`, a bare `import "/src/x.mjs"`, `import("/src/x.mjs")`, and `src=`/`href=`
#: on an element.
#:
#: Relative specifiers are followed too, and leaving them out was a defect: `src/wm/winhost.mjs:17`
#: imports `./surface.mjs`, and `www/m10.html:83` imports only `/src/wm/winhost.mjs`. A closure
#: that stopped at root-relative targets therefore placed `src/wm/surface.mjs` in 10 checks and not
#: in m10, m11 or m12 - and because the file IS directly imported by some pages, it was "placed"
#: and the run narrowed instead of widening. A green narrowed run over a suite that never loaded
#: the edited module is the one failure this file exists to prevent.
_REFERENCE = re.compile(
    r"""(?:from|import)\s*\(?\s*["'](?P<module>[./][^"']*)["']"""
    r"""|\b(?:src|href)\s*=\s*["'](?P<asset>[./][^"']*)["']""")

#: A path that is part of every page's world: changing one of these can reach any check, so it is
#: not a narrowing signal at all. Kept explicit rather than inferred, because the import graph
#: cannot see a server, a harness or a floor file.
#:
#: `src/bin/` and `src/kernel/` are here for a reason the import graph cannot see: programs are
#: resolved at run time. `src/kernel/exec.mjs:50` walks a program's source for its specifiers and
#: loads it from the filesystem image, and `src/kernel/providerfs.mjs:354` names bench programs by
#: path as image entries. So a page that never mentions `/src/bin/sh.mjs` can still execute it, and
#: a static closure that reports "no check reaches this program" is wrong in the direction that
#: skips a check. Only a recorded map of what each check's server actually served could narrow
#: these honestly; until that exists, they widen.
WIDENS_EVERYTHING = (
    "scripts/",
    "docs/",
    "CLAUDE.md",
    "MILESTONES.md",
    "www/index.html",
    "www/shell.mjs",
    "src/abi.mjs",
    "src/bin/",
    "src/kernel/",
)


def _document_path(document: str, root_name: str) -> pathlib.Path:
    """The file a check's `document` column names, as a path in this repo.

    Root.WWW serves `www/`, so its `/` is `www/`; Root.REPO serves the repository root, so its
    `/www/m22.html` is `www/m22.html`. The query string is not part of the file.
    """
    path = document.split("?", 1)[0].split("#", 1)[0]
    if root_name == "www":
        return REPO / "www" / (path.lstrip("/") or "index.html")
    return REPO / path.lstrip("/")


def _resolve(target: str, importer: pathlib.Path) -> pathlib.Path:
    """A specifier as a path in this repo.

    A root-relative target resolves against the served root, which for every page in this tree is
    the repository root. A relative one resolves against the file that wrote it, which is why the
    importer has to be passed in: resolving `./surface.mjs` against the root would look for
    `surface.mjs` beside `www/`.
    """
    clean = target.split("?", 1)[0].split("#", 1)[0]
    if clean.startswith("/"):
        return REPO / clean.lstrip("/")
    return (importer.parent / clean).resolve()


def closure(start: pathlib.Path, seen: Set[pathlib.Path] | None = None) -> Set[pathlib.Path]:
    """Every file `start` can reach by import, src or href, transitively."""
    seen = set() if seen is None else seen
    if start in seen or not start.is_file():
        return seen
    seen.add(start)
    try:
        text = start.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return seen
    for match in _REFERENCE.finditer(text):
        target = match.group("module") or match.group("asset")
        if not target:
            continue
        nxt = _resolve(target, start)
        # Only source this tree owns is followed. A data URL, a CDN or an absolute http(s) target
        # resolves to nothing on disk and is dropped by the is_file guard above.
        if str(nxt).startswith(str(REPO)):
            closure(nxt, seen)
    return seen


def registry() -> List[Tuple[str, str, str]]:
    """(name, root, document) per registered check, from check.py's own `--list`.

    Shelling out rather than importing: `--list` is the published shape of the registry, it takes
    about a quarter of a second, and a second in-process copy of the registry is a second thing to
    keep in step with the first.
    """
    out = subprocess.run([sys.executable, str(REPO / "scripts" / "check.py"), "--list"],
                         capture_output=True, text=True, cwd=str(REPO))
    if out.returncode != 0:
        raise SystemExit("affected.py: check.py --list failed (%d): %s"
                         % (out.returncode, out.stderr.strip() or "no stderr"))
    rows: List[Tuple[str, str, str]] = []
    for line in out.stdout.splitlines():
        parts = line.split("|")
        if len(parts) < 4 or parts[0] == "name":
            continue
        rows.append((parts[0], parts[2], parts[3]))
    if not rows:
        raise SystemExit("affected.py: check.py --list printed no registry rows, so there is "
                         "nothing to map a change onto.")
    return rows


def changed_paths(base: str = "") -> List[str]:
    """Working tree plus index, and optionally everything committed since `base`."""
    commands = [["git", "diff", "--name-only"],
                ["git", "diff", "--name-only", "--cached"],
                ["git", "ls-files", "--others", "--exclude-standard"]]
    if base:
        commands.append(["git", "diff", "--name-only", "%s...HEAD" % base])
    found: List[str] = []
    for command in commands:
        out = subprocess.run(command, capture_output=True, text=True, cwd=str(REPO))
        if out.returncode != 0:
            raise SystemExit("affected.py: %s failed: %s"
                             % (" ".join(command), out.stderr.strip() or "no stderr"))
        found.extend(line.strip() for line in out.stdout.splitlines() if line.strip())
    return sorted(dict.fromkeys(found))


def affected(paths: Sequence[str]) -> Tuple[List[str], Dict[str, List[str]], List[str]]:
    """(check names, why each was selected, paths that widened the run to everything)."""
    rows = registry()
    names = [name for name, _, _ in rows]
    widened = [path for path in paths
               if any(path == part or path.startswith(part) for part in WIDENS_EVERYTHING)]
    if widened:
        reason = "a change outside any page's import graph"
        return names, {name: [reason] for name in names}, widened

    why: Dict[str, List[str]] = {}
    for name, root, document in rows:
        reach = closure(_document_path(document, root))
        relative = {str(path.relative_to(REPO)) for path in reach
                    if str(path).startswith(str(REPO))}
        for path in paths:
            if path in relative:
                why.setdefault(name, []).append(path)
            # A milestone's own bench directory is its rig: nothing imports it, and a change there
            # is a change to how that milestone is measured.
            elif path.startswith("bench/") and _milestone_dir(path) == name:
                why.setdefault(name, []).append(path)
    unplaced = [path for path in paths
                if not any(path in reasons for reasons in why.values())]
    if unplaced:
        reason = "could not place %s" % ", ".join(unplaced)
        return names, {name: [reason] for name in names}, unplaced
    return sorted(why, key=names.index), why, []


def _milestone_dir(path: str) -> str:
    """`bench/m22-band/probe.py` -> `m22`. A directory this pattern does not fit returns "", which
    makes the path unplaceable and widens the run."""
    part = path.split("/")[1] if path.count("/") >= 1 else ""
    match = re.match(r"^(m\d+[a-z]?)(?:-|$)", part)
    return match.group(1) if match else ""


def main(argv: Iterable[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="affected.py", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="", metavar="REF",
                    help="also count everything committed since REF (e.g. origin/main)")
    ap.add_argument("--explain", action="store_true",
                    help="print why each check was selected")
    ap.add_argument("--path", action="append", default=[], metavar="PATH",
                    help="score this path instead of asking git, repeatable")
    args = ap.parse_args(list(argv) if argv is not None else None)

    paths = args.path or changed_paths(args.base)
    if not paths:
        print("# nothing changed", file=sys.stderr)
        return 0
    names, why, widened = affected(paths)
    if args.explain:
        print("# %d changed path(s)" % len(paths), file=sys.stderr)
        if widened:
            print("# widened to the whole suite by: %s" % ", ".join(widened), file=sys.stderr)
        for name in names:
            print("# %-10s %s" % (name, ", ".join(sorted(set(why.get(name, []))))),
                  file=sys.stderr)
    print(" ".join(names))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
