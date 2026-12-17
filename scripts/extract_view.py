#!/usr/bin/env python3
"""Split an observability program into a view module and the process that drives it.

WHAT THIS IS FOR. `src/bin/syscount.mjs`, `debugfs.mjs`, `wchan.mjs` and `strace.mjs` each draw a
picture of the system, and `src/bin/inspect.mjs` draws all four in one window. A picture with two
definitions is two pictures, so the drawing moves into `src/views/<name>.mjs` and both programs
import it. This script performs the move rather than a person retyping two hundred lines of display
list, because a transcription error in a renderer is a wrong pixel and not a failed parse.

IT IS A ONE-SHOT TOOL AND NOT A BUILD STEP. There is no build step (CLAUDE.md). Run it once per
program, read the diff, and the generated files are the source from then on. It is committed because
the NEXT view is extracted the same way and because the free-variable analysis below is the part
worth not rewriting from memory.

THE ANALYSIS IS THE WHOLE RISK, AND IT HAS BEEN WRONG. `paint` is a closure: it reads its window's
state off `run`'s scope, and the state record is exactly the set of names it reads from there. A
name missed is not a failed parse -- both files parse -- it is a `ReferenceError` inside a process,
which means the window never paints and the program faults with no row filed anywhere.

The first version of this analysis subtracted every name that appears after a dot, to drop property
accesses. That dropped `edges`, which `paint` reads BOTH bare and as `account.edges`, and shipped a
dead `wchan`. So the rule here is: a name is a property access only at the position it is used,
never globally. `bare_identifiers` implements that, and `scripts/check_views.py` is the gate that
does not trust it.
"""

from __future__ import annotations

import argparse
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

#: Names that are JavaScript's or the platform's, never a program's state.
BUILTINS = frozenset("""
Math Object String Number JSON Array Set Map Boolean isNaN isFinite parseInt parseFloat undefined
null true false this const let var return if else for of in function new typeof Infinity NaN break
continue while performance Date RegExp Promise Error self async await try catch finally throw delete
void instanceof do switch case default export import from TextDecoder TextEncoder Atomics
SharedArrayBuffer globalThis state ctx now
""".split())


def code_only(src: str) -> str:
    """Comments, string bodies and TEMPLATE TEXT removed; `${}` interiors kept, at any depth.

    REGEX LITERALS ARE NOT STRIPPED, so `/<pid>/g` contributes `g` and `/\t+/g` contributes `t`.
    That over-reports and never under-reports -- a flag is reported as a name needing resolution,
    which is checked and dismissed, where a missed name is a ReferenceError inside a process. Left
    as it is deliberately: telling a regex literal from a division needs the parse state this
    scanner does not keep.

    A hand-written scanner and not a regex, for the reason `specifiersIn` in `src/kernel/exec.mjs`
    is one: the thing being matched nests. A template literal may contain `${...}` which may contain
    another template literal, and no regular expression pairs those backticks -- `` `(?:[^`]|\\.)*` ``
    stops at the inner opening backtick and every pairing after it is shifted by one.

    Both directions of that error shipped here within an hour. Keeping whole literals reported
    `relationships` and `ago` as state fields of `wchan`; dropping whole literals LOST `excludeSelf`
    from `syscount` and `blobs` from `debugfs`, which is the direction that leaves a dead window.
    """
    out: list[str] = []
    i, n = 0, len(src)
    # A stack of template depths: each entry is the brace depth at which this template resumes.
    tmpl: list[int] = []
    braces = 0
    while i < n:
        c = src[i]
        nxt = src[i + 1] if i + 1 < n else ""
        if not tmpl or braces > tmpl[-1]:
            if c == "/" and nxt == "/":
                j = src.find("\n", i)
                i = n if j < 0 else j
                continue
            if c == "/" and nxt == "*":
                j = src.find("*/", i + 2)
                i = n if j < 0 else j + 2
                out.append(" ")
                continue
            if c in "\"'":
                i += 1
                while i < n and src[i] != c:
                    i += 2 if src[i] == "\\" else 1
                i += 1
                out.append('""')
                continue
            if c == "`":
                tmpl.append(braces)
                i += 1
                out.append(" ")
                continue
            if c == "{":
                braces += 1
            elif c == "}":
                braces -= 1
                if tmpl and braces < tmpl[-1]:
                    braces = tmpl[-1]
            out.append(c)
            i += 1
            continue
        # Inside template TEXT: drop it, and look only for `${` or the closing backtick.
        if c == "\\":
            i += 2
            continue
        if c == "`":
            tmpl.pop()
            i += 1
            out.append(" ")
            continue
        if c == "$" and nxt == "{":
            braces += 1
            i += 2
            out.append(" ")
            continue
        i += 1
    return "".join(out)


def strip_noncode(src: str) -> str:
    """Comments and string literals blanked, template-literal PROSE dropped and `${}` kept.

    A template literal is the one place English and code share a token stream. Keeping the whole
    literal makes every word in it look like an identifier -- the first run of this analysis
    reported `the`, `because` and `relationships` as state fields. Dropping the whole literal loses
    the expressions, which is where half the state is actually read. So the interiors are kept and
    the text between them is not.
    """
    src = re.sub(r"/\*[\s\S]*?\*/", " ", src)
    src = re.sub(r"//[^\n]*", " ", src)
    src = re.sub(r'"(?:[^"\\]|\\.)*"', '""', src)
    src = re.sub(r"'(?:[^'\\]|\\.)*'", "''", src)

    def interiors(m: re.Match[str]) -> str:
        inner = re.findall(r"\$\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}", m.group(0))
        return " " + " ".join(inner) + " "

    # TO A FIXED POINT, because a template literal nests. `${cond ? `${n} ms ago` : ""}` yields an
    # interior that is itself a template, and one pass hands its PROSE back as identifiers -- `ms`
    # and `ago` were reported as state fields of `wchan` on the first run of this.
    for _ in range(8):
        once = re.sub(r"`(?:[^`\\]|\\.)*`", interiors, src)
        if once == src:
            break
        src = once
    return src


def bare_identifiers(code: str) -> set[str]:
    """Every identifier USED as a value: not after a dot, not an object-literal key.

    Positional, for the reason in this module's docstring. `account.edges` contributes nothing and
    a bare `edges` three lines later contributes `edges`; a set-subtraction approach cannot express
    that difference and silently prefers the property.
    """
    found: set[str] = set()
    for m in re.finditer(r"[A-Za-z_$][\w$]*", code):
        start, end = m.start(), m.end()
        if start > 0 and code[start - 1] == ".":
            continue
        after = code[end:end + 40].lstrip()
        if after.startswith(":") and not after.startswith("::"):
            continue
        found.add(m.group(0))
    return found


def declared_in(code: str) -> set[str]:
    """Names a block binds itself: declarations, parameters, destructures, loop heads."""
    names = set(re.findall(r"\b(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)", code))
    names |= set(re.findall(r"\b([A-Za-z_$][\w$]*)\s*=>", code))
    for group in re.findall(r"\(([^()]*)\)\s*=>", code):
        for part in group.split(","):
            bare = part.split("=")[0].strip()
            if re.fullmatch(r"[A-Za-z_$][\w$]*", bare):
                names.add(bare)
    for group in re.findall(r"\{([^{}]*)\}\s*=", code):
        for part in group.split(","):
            bare = part.split(":")[-1].split("=")[0].strip()
            if re.fullmatch(r"[A-Za-z_$][\w$]*", bare):
                names.add(bare)
    names |= set(re.findall(r"for\s*\(\s*(?:const|let)\s+\[?([A-Za-z_$][\w$]*)", code))
    names |= set(re.findall(r"catch\s*\(\s*([A-Za-z_$][\w$]*)", code))
    names |= set(re.findall(r"function\s+\w*\s*\(\s*([A-Za-z_$][\w$]*)", code))
    return names


def module_scope(lines: list[str]) -> set[str]:
    """Top-level declarations ONLY -- column zero.

    Allowing leading whitespace swept every local inside every function and reported `run` as
    needing 67 names when it needs 20.
    """
    names = set()
    for line in lines:
        m = re.match(
            r"(?:export\s+)?(?:const|let|class|function|async function)\s+([A-Za-z_$][\w$]*)", line)
        if m:
            names.add(m.group(1))
    return names


def block_at(lines: list[str], start: int) -> int:
    """The line index that closes the brace opened on `start`."""
    depth = 0
    for i in range(start, len(lines)):
        depth += lines[i].count("{") - lines[i].count("}")
        if i > start and depth <= 0:
            return i
    raise SystemExit(f"unbalanced block opened at line {start + 1}")


def analyse(name: str) -> dict:
    path = ROOT / "src" / "bin" / f"{name}.mjs"
    lines = path.read_text().split("\n")

    imp_start = next(i for i, l in enumerate(lines) if l.startswith("import {"))
    imp_end = next(i for i, l in enumerate(lines) if l.startswith('} from "/src/abi.mjs";'))
    run_at = next(i for i, l in enumerate(lines) if l.startswith("export function run("))
    paint_at = next(i for i, l in enumerate(lines) if l.strip().startswith("const paint = ()"))
    paint_end = block_at(lines, paint_at)

    pure = lines[imp_end + 1:run_at]
    paint_code = strip_noncode("\n".join(lines[paint_at:paint_end + 1]))
    run_without_paint = strip_noncode(
        "\n".join(lines[run_at:paint_at] + lines[paint_end + 1:]))

    mod = module_scope(pure)
    abi = set(
        n.strip()
        for n in re.search(r'^import \{([\s\S]*?)\} from "/src/abi\.mjs";',
                           "\n".join(lines), re.M).group(1).replace("\n", " ").split(",")
        if n.strip())

    # A CANDIDATE MUST BE SOMETHING `run` ACTUALLY BINDS. The identifier scan over-reports, because
    # a template literal nests and no regex pairs nested backticks -- `wchan`'s scan returns `ago`,
    # `ms` and `relationships`, which are English from inside `${cond ? `${n} ms ago` : ""}`.
    #
    # Stripping harder is the wrong repair and over-inclusion is not a safe default either: a dead
    # `const { ago } = state` is `undefined` and harmless, but it is also a claim in the source that
    # a reader has to disprove. The discriminator is positive rather than subtractive -- a real
    # state field is a name `run` DECLARES, and prose is declared nowhere.
    run_body = strip_noncode("\n".join(lines[run_at:block_at(lines, run_at) + 1]))
    run_binds = declared_in(run_body) | {"env"}
    candidates = bare_identifiers(paint_code) - declared_in(paint_code) - mod - abi - BUILTINS
    state = sorted(candidates & run_binds)
    dropped = sorted(candidates - run_binds)
    needs = [n for n in sorted(mod) if re.search(r"\b" + re.escape(n) + r"\b", run_without_paint)]

    return {
        "path": path, "lines": lines, "imp_start": imp_start, "imp_end": imp_end,
        "run_at": run_at, "paint_at": paint_at, "paint_end": paint_end,
        "pure": pure, "state": state, "needs": needs, "mod": sorted(mod),
        "dropped": dropped,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("name", help="the program under src/bin, without .mjs")
    ap.add_argument("--report", action="store_true",
                    help="print the analysis and write nothing (the default is also this: the\n"
                         "write path is deliberately not automatic, because the state record is a\n"
                         "judgement the diff must show)")
    args = ap.parse_args(argv)

    a = analyse(args.name)
    print(f"{args.name}: {len(a['lines'])} lines, run() at {a['run_at'] + 1}, "
          f"paint {a['paint_at'] + 1}-{a['paint_end'] + 1} "
          f"({a['paint_end'] - a['paint_at'] + 1} lines)")
    print(f"\nSTATE RECORD paint reads from run() ({len(a['state'])}):")
    print("  " + ", ".join(a["state"]))
    if a["dropped"]:
        print(f"\n  dropped as not bound by run() -- template prose, or a defect in this scan:")
        print("    " + ", ".join(a["dropped"]))
    print(f"\nrun() still needs from the view ({len(a['needs'])}):")
    print("  " + ", ".join(a["needs"]))
    print(f"\npure half: {len(a['pure'])} lines, {len(a['mod'])} module-scope names")
    return 0


if __name__ == "__main__":
    sys.exit(main())
