#!/usr/bin/env python3
"""Every grid column, and whether its program's man page names the head it draws.

The reading `docs/designs/column-headers.md` is argued from, re-runnable by anyone: a table of 51
header cells over 45 distinct strings, and which of them a reader cannot look up anywhere.

This is a report and NOT YET a gate. It exits 0 whatever it finds, because 10 `debugfs` heads are
undocumented at the time it was written and a script that failed the tree on arrival would be
pressure to weaken it rather than to write the missing section. `--strict` is the gate form, for
`scripts/check.py` to register once `src/doc/debugfs.txt` carries a columns section of its own.

The match is word-bounded, and that is the whole correctness of it. A plain `head in text` reports
`debugfs`' `T` column as documented, because the letter T occurs inside other words on nearly every
page -- a false negative that hides the one head least likely to be guessed from its cell. The
boundary excludes `/` as well as the word characters, so `us` does not match inside a path and
`LAT/ms` is matched whole rather than as `LAT` plus `ms`.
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

#: A `const <NAME>COLUMNS = [ ... ];` array, found by its closing bracket at column 0. The views
#: declare one grid each and `debugfs` three, and a nested array inside an entry would break a
#: brace count -- the anchored `^];` is what makes a scan unnecessary.
GRID_RE = re.compile(r'^const (\w*COLUMNS)\s*=\s*\[(.*?)^\];', re.S | re.M)

#: A column's head. Entries whose head is the empty string are the unheaded `term`/`value`/`says`
#: columns of `debugfs`' fact views, which are a different shape and owe no gloss.
HEAD_RE = re.compile(r'head:\s*"([^"]*)"')

#: What a gloss will be called when §4.2 of the design lands. Reported as absent until then.
SAYS_RE = re.compile(r'says:\s*"')


def documented(head, text):
    """Does `text` name `head` as a word? See the module docstring on why this is not `in`."""
    return re.search(r'(?<![A-Za-z0-9_/])' + re.escape(head) + r'(?![A-Za-z0-9_/])', text)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--strict', action='store_true',
                    help='exit 1 when a head is undocumented or a column has no `says`')
    args = ap.parse_args()

    cells, distinct, undocumented, ungloss = 0, set(), [], []
    for prog, path in GRIDS.items():
        source = pathlib.Path(path).read_text()
        page = pathlib.Path(f'src/doc/{prog}.txt').read_text()
        for grid, body in GRID_RE.findall(source):
            heads = [h for h in HEAD_RE.findall(body) if h]
            if not heads:
                continue
            missing = [h for h in heads if not documented(h, page)]
            cells += len(heads)
            distinct |= set(heads)
            undocumented += [(prog, h) for h in missing]
            if not SAYS_RE.search(body):
                ungloss.append(f'{prog} {grid}')
            print(f'{prog:9s} {grid:16s} {len(heads):2d} cell(s), '
                  f'{len(missing)} undocumented {missing if missing else ""}')

    print(f'\n{cells} header cell(s) over {len(distinct)} distinct string(s)')
    print(' '.join(sorted(distinct)))
    if undocumented:
        print(f'\nUNDOCUMENTED -- named nowhere in their own man page ({len(undocumented)}):')
        for prog, head in undocumented:
            print(f'  {prog:9s} {head:10s} src/doc/{prog}.txt')
    if ungloss:
        print(f'\nNO `says` FIELD on any column of: {", ".join(ungloss)}')
    if args.strict and (undocumented or ungloss):
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
