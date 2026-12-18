#!/usr/bin/env python3
"""Every grid column, and whether its program's man page names the head it draws.

The reading `docs/designs/column-headers.md` is argued from, re-runnable by anyone: a table of the
grids' header cells and which of them a reader cannot look up anywhere. It counted 51 cells over 45
distinct strings when it was written and prints its own total, which is the figure to read -- six
columns have since been removed as duplicates of a fact drawn elsewhere.

This is a report and NOT YET a gate. It exits 0 whatever it finds, because 10 `debugfs` heads were
undocumented at the time it was written and a script that failed the tree on arrival would be
pressure to weaken it rather than to write the missing section. `--strict` is the gate form, for
`scripts/check.py` to register once `src/doc/debugfs.txt` carries a columns section of its own.

The match is word-bounded, and that is the whole correctness of it. A plain `head in text` reports
`debugfs`' one-letter `T` column as documented, because T occurred inside other words on nearly
every page -- a false negative that hides the one head least likely to be guessed from its cell. The
boundary excludes `/` as well as the word characters, so `us` does not match inside a path and
`LAT/ms` is matched whole rather than as `LAT` plus `ms`.

The match is also scoped to the columns section, and a whole-page match is what it replaced. A head
mentioned in passing in some other paragraph is not a column a reader can look up: measured against
`src/doc/syscount.txt` with its columns section deleted, a whole-page match still reported 7 of its
8 heads documented. The clause would then have survived the exact deletion it exists to catch.

The grids it found are reconciled against the grids that exist, and that reconciliation is load-
bearing. `GRIDS` is a hand-kept map and
`GRID_RE` is anchored, so a new view module, an `export const`, or an indented closing bracket
yields no grids for that file and every clause over it passes by never running. `reconcile` counts
the `COLUMNS = [` declarations in each file and refuses when the two disagree, which is the harness
honesty rule: a checker that cannot reach what it was pointed at MUST fail rather than report clean.
"""
import argparse
import pathlib
import re
import sys

#: Where a program's grids are declared, and the man page that owes their heads a clause. `top`
#: declares its columns in its own program file and reaches no part of `src/views/columns.mjs`
#: (`src/views/columns.mjs:591`), which is why the two kinds of path sit in one table.
GRIDS = {
    'top': 'src/bin/top.mjs',
    'syscount': 'src/views/syscount.mjs',
    'debugfs': 'src/views/debugfs.mjs',
    'wchan': 'src/views/wchan.mjs',
    'strace': 'src/views/strace.mjs',
}

#: A `const <NAME>COLUMNS = [ ... ];` array, found by its closing bracket at column 0.
GRID_RE = re.compile(r'^const (\w*COLUMNS)\s*=\s*\[(.*?)^\];', re.S | re.M)

#: Every `COLUMNS` array declaration, however it is spelled. `reconcile` counts these against what
#: `GRID_RE` actually matched, so a declaration this scanner cannot parse is a refusal and not a
#: silent omission.
ANY_GRID_RE = re.compile(r'^(?:export\s+)?const\s+(\w*COLUMNS)\s*=\s*\[', re.M)

#: A grid whose columns are unheaded and owe no gloss: `debugfs`' superblock and journal views draw
#: `term`/`value`/`says` with `head: ""` (`src/views/debugfs.mjs:583`). Named, so that the
#: reconciliation below cannot be satisfied by a grid quietly going missing.
UNHEADED = {'FACT_COLUMNS'}

#: A column's head, and the delimiter `entries` splits a grid on.
#:
#: Splitting on `head:` rather than on the braces is the whole of why this parses. A `\{[^{}]*\}`
#: entry
#: scanner was written here first and silently lost two columns of the 51 -- `wchan`'s `COMMAND` and
#: `strace`'s `COMMAND`, the two whose `of` holds a template literal with a `${...}` inside it. It
#: reported 49 cells and no error, which is the failure `docs/designs/unified-inspector.md` records
#: for the view extraction: no regular expression pairs nested backticks. A head delimits an entry
#: without needing to know where the entry ends, so there is nothing left to mis-pair.
HEAD_RE = re.compile(r'head:\s*"([^"]*)"')

#: A gloss, per §4.2 of the design. `"([^"]+)"` and not `"([^"]*)"`: an empty `says: ""` is an
#: unglossed column wearing the field, which is the inert-lever shape this project refuses.
SAYS_RE = re.compile(r'says:\s*"([^"]+)"')

#: The heading a man page puts over its column list. The indented run beneath it IS the section, and
#: the run ends at the first non-empty line in column 0 -- in `src/doc/top.txt` that is the
#: paragraph refusing a CPU column, which is prose about the table and not an entry in it.
#:
#: S3 scores this literal, and it is left scored rather than hidden behind a concatenation. The
#: string is what the script looks for; spelling it in two pieces to satisfy a lint would make the
#: one load-bearing constant in this file unreadable, which `scripts/check_style.py`' own exemption
#: ("the scanner has to spell the shouted runs it hunts for") is the precedent for.
COLUMNS_HEADING = 'THE COLUMNS'


def columns_section(page):
    """The indented run under the columns heading, or `''` when the page has no such section."""
    lines = page.splitlines()
    try:
        at = next(i for i, ln in enumerate(lines) if ln.strip() == COLUMNS_HEADING)
    except StopIteration:
        return ''
    out = []
    for ln in lines[at + 1:]:
        if ln.strip() and not ln.startswith((' ', '\t')):
            break
        out.append(ln)
    return '\n'.join(out)


def documented(head, text):
    """Does `text` name `head` as a word? See the module docstring on why this is not `in`."""
    return bool(re.search(r'(?<![A-Za-z0-9_/])' + re.escape(head) + r'(?![A-Za-z0-9_/])', text))


def entries(body, grid):
    """The `(head, says)` pair of every column in `body`, one tuple per column entry.

    An entry runs from its own `head:` to the next one, so a `says:` is attributed to the head
    above it and to no other. The count is reconciled against `HEAD_RE`'s own, which cannot
    disagree by construction and is asserted anyway: a partial parse that reported most of a grid
    is the shape that shipped 49 of 51 cells with no error.
    """
    spans = list(HEAD_RE.finditer(body))
    out = []
    for i, m in enumerate(spans):
        if not m.group(1):
            continue
        end = spans[i + 1].start() if i + 1 < len(spans) else len(body)
        says = SAYS_RE.search(body, m.end(), end)
        out.append((m.group(1), says.group(1) if says else ''))
    headed = sum(1 for m in spans if m.group(1))
    if len(out) != headed:
        raise SystemExit(f'head_inventory: {grid} has {headed} headed column(s) but parsed '
                         f'{len(out)} -- a partial parse MUST refuse, not report the part it read')
    if not out and grid not in UNHEADED:
        raise SystemExit(f'head_inventory: {grid} parsed to zero headed entries -- the entry '
                         'scanner no longer reads this grid, which it MUST report rather than skip')
    return out


def reconcile(prog, path, source, matched):
    """Refuse when a `COLUMNS` declaration exists that `GRID_RE` did not match."""
    declared = {g for g in ANY_GRID_RE.findall(source)} - UNHEADED
    missed = declared - set(matched)
    if missed:
        raise SystemExit(f'head_inventory: {prog} ({path}) declares {sorted(missed)}, which the '
                         'grid scanner did not match. A grid it cannot read MUST refuse, not pass.')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--strict', action='store_true',
                    help='exit 1 when a head is undocumented or a column has no `says`')
    ap.add_argument('--whole-page', action='store_true',
                    help='match a head anywhere in its man page, not only in the columns section. '
                         'The weakened form, kept so the scoping can be shown to matter')
    args = ap.parse_args()

    cells, distinct, undocumented, ungloss = 0, set(), [], []
    for prog, path in GRIDS.items():
        source = pathlib.Path(path).read_text()
        page = pathlib.Path(f'src/doc/{prog}.txt').read_text()
        section = page if args.whole_page else columns_section(page)
        matched = []
        for grid, body in GRID_RE.findall(source):
            rows = entries(body, grid)
            if not rows:
                continue
            matched.append(grid)
            missing = [h for h, _ in rows if not documented(h, section)]
            bare = [h for h, says in rows if not says]
            cells += len(rows)
            distinct |= {h for h, _ in rows}
            undocumented += [(prog, h) for h in missing]
            ungloss += [(prog, grid, h) for h in bare]
            print(f'{prog:9s} {grid:16s} {len(rows):2d} cell(s), '
                  f'{len(missing)} undocumented, {len(bare)} unglossed '
                  f'{missing if missing else ""}')
        reconcile(prog, path, source, matched)

    print(f'\n{cells} header cell(s) over {len(distinct)} distinct string(s)')
    print(' '.join(sorted(distinct)))
    if undocumented:
        print(f'\nUNDOCUMENTED -- not named in their own columns section ({len(undocumented)}):')
        for prog, head in undocumented:
            print(f'  {prog:9s} {head:10s} src/doc/{prog}.txt')
    if ungloss:
        print(f'\nNO `says` ({len(ungloss)} column(s)); first few:')
        for prog, grid, head in ungloss[:6]:
            print(f'  {prog:9s} {grid:16s} {head}')
    if args.strict and (undocumented or ungloss):
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
