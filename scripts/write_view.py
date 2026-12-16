#!/usr/bin/env python3
"""Perform the split `scripts/extract_view.py` reports: write the view and rewrite the program.

SEPARATE FROM THE ANALYSIS ON PURPOSE. `extract_view.py` prints a state record and writes nothing,
because that record is a judgement and the diff is where it gets reviewed. This file is the hands.

WHAT IT GUARANTEES. The drawing's text is MOVED, never retyped -- the body is sliced out of the
program and pasted into the view with one level of indentation removed and nothing else touched. A
renderer that is retyped is a renderer with a wrong pixel somewhere nobody is looking.

WHAT IT CANNOT GUARANTEE. That the state record is complete. A missing field parses, loads, and
then throws `ReferenceError` the first time the window paints -- see this script's sibling, and
constraint 446. `scripts/check_views.py` is the gate for that, and it runs the real renderer.
"""

from __future__ import annotations

import argparse
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from extract_view import ROOT, analyse, block_at  # noqa: E402

VIEW_HEADER = """// `{name}`'s view: the readings, and the drawing made from them.
//
// WHAT LIVES HERE AND WHAT DOES NOT. This module parses the files the program reads, accounts what
// they say, and draws. It opens nothing and polls nothing of its own: it issues syscalls through an
// `env` it is HANDED and closes over none, which is the whole of a view's relationship to
// capability -- it receives one per call exactly as a program does, and holds nothing between
// calls. `src/bin/{name}.mjs` is the process that drives it and `src/bin/inspect.mjs` is the
// unified window that drives it differently; both import this file, so the picture and the
// readings behind it have ONE definition and neither program owns it.
//
// It is NOT `src/libos/` and it is NOT kernel code. A view may import `/src/abi.mjs` and other
// views and nothing else, which is a reviewable property of a short import list and is the only
// reason `PROGRAM_IMPORTS` can name it -- `linkProgram` scans a program's own text and never its
// imports, so a view's import list is reviewed here or nowhere (446).
//
// ITS TOP LEVEL MUST STAY FROZEN TABLES. Every process preloads this module, and function bodies
// cost 0.16 ms a process against 5.60 ms for the same bytes executed at module scope.
//
// The subject, the columns and every refusal are in the man page at `/usr/doc/{name}.txt`.
"""

RENDER_DOC = """/**
 * THE DRAWING, AS A TOTAL FUNCTION OF A STATE RECORD. It returns a display list and performs no
 * syscall, so the standalone program and the unified window draw the same picture from the same
 * expression and neither owns it. THE CALLER DRAWS: `render` must not know which window it is for.
 *
 * EVERY FIELD IS REQUIRED and there are no defaults. A missing one is a throw at the first read
 * rather than a panel drawn from `undefined` -- and a missing one is exactly what shipped when
 * `wchan` was split, so this is not a hypothetical (446).
 */"""


def write_split(name: str, state: list[str], apply: bool) -> int:
    a = analyse(name)
    lines = a["lines"]
    header = lines[:a["imp_start"]]
    abi_imp = lines[a["imp_start"]:a["imp_end"] + 1]
    pure = a["pure"]
    run_head = lines[a["run_at"]:a["paint_at"]]
    paint = lines[a["paint_at"]:a["paint_end"] + 1]
    run_tail = lines[a["paint_end"] + 1:]

    if "env.win.draw" not in paint[-2]:
        raise SystemExit(f"{name}: paint does not end in a draw; the seam is elsewhere:\n"
                         f"  {paint[-2]!r}")

    inner = [l[2:] if l.startswith("  ") else l for l in paint[1:-2]]
    destructure = ["export function render(state) {", "  const {"]
    for i in range(0, len(state), 5):
        destructure.append("    " + ", ".join(state[i:i + 5]) + ",")
    destructure += ["  } = state;"]
    render = RENDER_DOC.split("\n") + destructure + inner + ["  return ops;", "}"]

    view_text = "\n".join(
        VIEW_HEADER.format(name=name).split("\n") + abi_imp + pure + render) + "\n"

    needs = sorted(set(a["needs"]) | {"render"})
    imp = ["import {"]
    for i in range(0, len(needs), 4):
        imp.append("  " + ", ".join(needs[i:i + 4]) + ",")
    imp.append(f'}} from "/src/views/{name}.mjs";')

    passed = [f for f in state if f != "env"]
    shim = [
        "  /* The drawing is `render` in `src/views/" + name + ".mjs`: a total function of the",
        "   * record below that performs no syscall. This is the ONE place a window fd meets it,",
        "   * which is what lets the unified window draw the same picture into a window of its own.",
        "   */",
        "  const paint = () => env.win.draw(made.fd, render({",
    ]
    for i in range(0, len(passed), 7):
        shim.append("    " + ", ".join(passed[i:i + 7]) + ",")
    shim.append("  }));")

    prog_text = "\n".join(header + abi_imp + [""] + imp + [""] + run_head + shim + run_tail) + "\n"

    print(f"{name}: view {len(view_text.splitlines())} lines, "
          f"program {len(prog_text.splitlines())} lines, "
          f"{len(passed)} state field(s), {len(needs)} import(s)")
    if not apply:
        print("  (reported only -- pass --apply to write)")
        return 0
    (ROOT / "src" / "views" / f"{name}.mjs").write_text(view_text)
    (ROOT / "src" / "bin" / f"{name}.mjs").write_text(prog_text)
    print("  written")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("name")
    ap.add_argument("--state", required=True,
                    help="comma-separated state record, taken from extract_view.py's report after "
                         "a person has read it")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args(argv)
    state = sorted(s.strip() for s in args.state.split(",") if s.strip())
    return write_split(args.name, state, args.apply)


if __name__ == "__main__":
    sys.exit(main())
