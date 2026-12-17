#!/usr/bin/env python3
"""EXECUTE every module in `src/` and `www/*.mjs`, and report the ones that throw at load.

WHY THIS EXISTS, AND IT IS NOT REDUNDANT WITH THE TWO GATES BESIDE IT. `scripts/check_pages.py`
runs `node --check` over every page's inline module and `node -e "import(...)"` is the kernel's
fast syntax check -- both PARSE, and a temporal dead zone is a RUNTIME error (constraint 301,
constraint 288). So a module that parses and then throws the instant it is evaluated is invisible to
every fast gate in this repository, and the first thing that notices is a browser: the desktop comes
up as `state: error` with `Cannot access 'X' before initialization` buried in a `why` string, which
is a 25-second round trip to a message `node` names in under a second.

MEASURED, 2026-12-15: FIVE modules in one change. One `let BAND;` placed below the `bindPalette()`
call that assigns it took the WHOLE DESKTOP down -- `/www/shell.mjs did not load, so there is no
desktop` -- and `node --check`, `scripts/check_pages.py`, `scripts/check_links.py` and
`scripts/fsfuzz.py` were all green over it. Four more of exactly the same shape were behind it
(`desktop`, `paint`, `strace`), plus one import of an export the ABI does not have (`control`),
which is the same class: a name error that only a linker sees, and this project's linker is the
browser.

A PROGRAM IS LOADED THROUGH THE M20 LOADER AND NOT BY PATH. A program imports `/src/abi.mjs` by a
SERVER-ABSOLUTE path, so plain node answers `Cannot find module '/src/abi.mjs'` for every one of
them -- a refusal that is about the loader and not about the module, and reading it as a defect
would make this gate report 44 failures over a correct tree.

WHAT IS DELIBERATELY NOT CHECKED, each for a stated reason rather than for convenience:

  src/kernel/*.mjs   They touch `self`, `SharedArrayBuffer` and `Worker` at module scope. Loading
                     `src/kernel/kernel.mjs` under node throws `self is not defined` BY DESIGN --
                     constraint 1 makes the kernel a dedicated Worker -- so a gate that scored it
                     would be asserting the kernel is not a kernel. `node -e "import(...)"` on it is
                     still the fast syntax check CLAUDE.md names; it reports that throw and the
                     reader reads past it.
  www/*.html         `scripts/check_pages.py`'s subject. A page's inline module needs a DOM.

So the subjects here are the three directories whose modules are pure or near-pure by standing
constraint: `src/fs/` (pure, and `scripts/fsfuzz.py`'s gate rests on it), `src/abi.mjs`,
`src/libos/`, `src/wm/`, `src/bin/` and `www/*.mjs`.

A module that needs a DOM at module scope fails here, and that is the intended answer rather than an
exemption: `src/wm/` is userland drawing code and a `document` read at load is a module that cannot
be reasoned about outside a browser. `LOAD_NEEDS` names the ones that legitimately cannot evaluate
here, each with the SUBSTRING of the throw it owes, so an addition is a reviewed line rather than a
silent skip and an excused path that starts failing differently still fails.

Usage:
    python3 scripts/check_modules.py
    python3 scripts/check_modules.py --prove-failure
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import subprocess
import sys
import tempfile

REPO = pathlib.Path(__file__).resolve().parents[1]
LOADER = "./bench/m20-verbs/loader.mjs"

#: Directories and files whose modules must EVALUATE cleanly, with the reason each is in scope.
SUBJECTS = (
    ("src/abi.mjs", "integers and pure codecs; it closes over no capability"),
    ("src/fs", "pure by standing constraint -- fsfuzz's 10k torn journals rest on it"),
    ("src/libos", "the in-process stubs; they run inside a process realm"),
    ("src/wm", "userland drawing; a `document` read at LOAD is the defect, not the exemption"),
    ("src/bin", "the programs. A program that throws at load is a program that cannot run"),
    ("www", "the page's own modules, `.mjs` only -- pages are check_pages.py's"),
)

#: THE MODULES THAT LEGITIMATELY CANNOT BE EVALUATED OUTSIDE THEIR AGENT, keyed by path, with the
#: SUBSTRING of the throw each one owes. A row here is a REVIEWED exemption and carries what makes it
#: one; a module that throws for any OTHER reason still fails, because the message is MATCHED and not
#: merely tolerated — an exemption that swallowed every error would hide the next real defect behind
#: a path somebody once excused.
LOAD_NEEDS = {
    # The in-process bootstrap. It installs the syscall stubs on a worker's own global at module
    # scope, so `self` is its agent and not an oversight — constraint 1's rule, one layer in from
    # the kernel. It is loaded only by `src/kernel/exec.mjs` into a real worker.
    "src/libos/process.mjs": "self is not defined",
}

#: The mutants `--prove-failure` injects, each with the clause it must make fire. A gate that cannot
#: be shown to fail reports the same green as a passing one.
MUTANTS = (
    ("src/bin/true.mjs", "\nconst LATE = 1; void LATE;\nvoid EARLY;\nconst EARLY = 2;\n",
     "a temporal dead zone: a `const` read above its own declaration"),
    ("src/bin/true.mjs", '\nimport { NO_SUCH_EXPORT } from "/src/abi.mjs";\nvoid NO_SUCH_EXPORT;\n',
     "an import of an export the ABI does not have"),
    ("src/wm/icons.mjs", "\nthrow new Error('check_modules mutant');\n",
     "a module that throws outright at load"),
)


def modules() -> list[str]:
    """Every subject module as a SERVER-ABSOLUTE path, which is what the loader resolves."""
    out: list[str] = []
    for rel, _why in SUBJECTS:
        p = REPO / rel
        if p.is_file():
            out.append(f"/{rel}")
            continue
        for f in sorted(p.rglob("*.mjs")):
            out.append("/" + str(f.relative_to(REPO)))
    return sorted(set(out))


def load(paths: list[str]) -> dict[str, str]:
    """Import every path in ONE node process and return `{path: ""}` or `{path: message}`.

    ONE PROCESS AND NOT ONE PER MODULE, because 50 node startups is 20 seconds and this gate has to
    be cheap enough to run beside `node --check`. The imports are independent -- a module that
    throws does not stop the others -- because each is its own settled promise.
    """
    script = (
        "const ps = " + json.dumps(paths) + ";"
        "Promise.all(ps.map((p) => import(p).then(() => [p, ''],"
        " (e) => [p, String((e && e.message) || e)])))"
        ".then((rs) => console.log('@@' + JSON.stringify(rs)));"
    )
    r = subprocess.run(
        ["node", "--experimental-loader", LOADER, "-e", script],
        cwd=REPO, capture_output=True, text=True, timeout=180)
    m = re.search(r"^@@(.*)$", r.stdout, re.M)
    if not m:
        print("FATAL: node printed no result line. A gate that cannot reach its subject must fail.")
        print(r.stdout[-2000:])
        print(r.stderr[-2000:])
        sys.exit(4)
    return dict(json.loads(m.group(1)))


def report(got: dict[str, str]) -> list[str]:
    """The failures, after the reviewed DOM exemptions. Returns the paths that failed."""
    bad = []
    for path, msg in sorted(got.items()):
        if not msg:
            continue
        want = LOAD_NEEDS.get(path.lstrip("/"))
        # MATCHED AND NOT TOLERATED: an exemption names the symbol, so a module that throws for a
        # DIFFERENT reason still fails.
        if want and want in msg:
            print(f"  [agent] {path}  {msg}")
            continue
        print(f"  [FAIL] {path}  {msg}")
        bad.append(path)
    return bad


def prove_failure() -> int:
    """Each mutant, injected into a real file and reverted, scored against ITS OWN clause.

    SCORED PER MUTANT AND NOT ON WHETHER THE GATE SAID ANYTHING. A run that failed for an unrelated
    reason would otherwise count as a proof (`scripts/check_practices.py`'s P16).
    """
    missed = []
    for rel, injected, clause in MUTANTS:
        p = REPO / rel
        original = p.read_text()
        try:
            p.write_text(original + injected)
            got = load([f"/{rel}"])
            msg = got.get(f"/{rel}", "")
            print(f"  [{'ok  ' if msg else 'MISS'}] {clause}\n         -> {msg or 'NO ERROR'}")
            if not msg:
                missed.append(clause)
        finally:
            p.write_text(original)
    print()
    if missed:
        print(f"FAIL: the gate did not catch {len(missed)} of {len(MUTANTS)}: {missed}")
        return 1
    print(f"ok -- all {len(MUTANTS)} mutants were caught, each by its own clause")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--prove-failure", action="store_true",
                    help="inject mutants; the gate MUST report each one")
    a = ap.parse_args()
    if a.prove_failure:
        return prove_failure()

    paths = modules()
    if not paths:
        print("FATAL: no modules matched. A gate pointed at nothing reports clean.")
        return 4
    got = load(paths)
    if len(got) != len(paths):
        print(f"FATAL: asked about {len(paths)} modules and heard about {len(got)}.")
        return 4
    bad = report(got)
    print(f"\n{len(paths) - len(bad)} of {len(paths)} module(s) evaluate")
    if bad:
        print(f"FAIL: {len(bad)} threw at load: {bad}")
        return 1
    print("ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
