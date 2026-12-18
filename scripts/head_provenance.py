#!/usr/bin/env python3
"""Which grid heads are transcribed from a real tool, and which this project invented.

`docs/designs/column-headers.md` §3A rests on this split, and the first draft of that section
rested on a remembered one that was wrong: it claimed the heads are transcriptions of Unix tools,
when 7 of 45 are, 7 are abbreviations of a tool that spells the same thing LONGER, and 31 are
printed by no tool at all. The tables below are the evidence, each row read out of the cited page.

`REAL` and `NEAR` are hand-kept and that is the honest shape: whether `ps(1)` prints `FDS` is a
fact about someone else's program, and no scan of this repository can answer it. What the script
adds is the join -- it reads the live head set out of `src/` through `head_inventory.py`, so a head
added or renamed here appears as UNCLASSIFIED rather than being quietly dropped from the count.
"""
import argparse
import importlib.util
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent

#: Head -> the tool that prints exactly this string, and where it was read.
REAL = {
    'PID': 'ps(1), top(1) §3a',
    'STAT': 'ps(1), code `stat`',
    'PGID': 'ps(1), code `pgid`',
    'SID': 'ps(1), code `sid`',
    'WCHAN': 'ps(1), code `wchan`',
    'TARGET': 'findmnt(8), the mount point column',
    'COMMAND': 'ps(1) codes `comm`/`args`, top(1) §3a',
    'FDS': 'ps(1), code `fds`',
    'FSTYPE': 'findmnt(8), the filesystem-kind column',
    'SYSCALL': 'bcc syscount, the call column',
    'COUNT': 'bcc syscount, the tally column',
}

#: Head -> the tool that prints the SAME FACT under a different spelling, and which spelling.
#: This bucket is not one-directional: the original is longer for `DEVICE` and `BLOCKSIZE` and
#: SHORTER for `SYS%`, so a value states what the tool writes rather than leaving it to be read
#: off the key's length. A head here is a departure from a counterpart that exists; a head in
#: neither table is a name no tool prints at all.
NEAR = {
    'DEVICE': 'findmnt(8) prints SOURCE for the same fact',
    'FOUND': 'e2fsck(8) pass 4 counts it; no tool prints it as a column',
    'INODE': 'stat(1) prints `Inode:`; ls -i prints the number unheaded',
    'BLOCKSIZE': 'statfs(2) names it f_bsize; stat -f prints `Block size:`',
    'TYPE': "ls -l prints the kind as its first letter, with no header",
    'SYS%': 'top(1) prints %sy, and only in its summary line',
    # `SIZE` was in REAL against `findmnt(8) --df` until 2026-12-18. That matched the STRING and not
    # the fact: findmnt's SIZE is a filesystem's capacity, where both of these columns are one
    # file's length. The head is now `BYTES` and its counterpart is the one that prints a length.
    'BYTES': "stat(1) prints `Size:`; ls -l prints it unheaded",
    'us/CALL': 'strace(1) -c prints the column `usecs/call`',
}

CITATIONS = (
    'ps(1)        https://man7.org/linux/man-pages/man1/ps.1.html',
    'top(1)       https://man7.org/linux/man-pages/man1/top.1.html',
    'findmnt(8)   https://man7.org/linux/man-pages/man8/findmnt.8.html',
    'bcc syscount https://raw.githubusercontent.com/iovisor/bcc/v0.30.0/'
    'tools/syscount_example.txt',
    'stat(1)      https://man7.org/linux/man-pages/man1/stat.1.html',
    'strace(1)    https://man7.org/linux/man-pages/man1/strace.1.html',
)


def live_heads():
    """Every head the grids actually draw, read through `scripts/head_inventory.py`."""
    spec = importlib.util.spec_from_file_location('hi', HERE / 'head_inventory.py')
    hi = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(hi)
    out = set()
    for path in hi.GRIDS.values():
        src = pathlib.Path(path).read_text()
        for grid, body in hi.GRID_RE.findall(src):
            out |= {h for h, _ in hi.entries(body, grid)}
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--strict', action='store_true',
                    help='exit 1 when a classified head is no longer drawn anywhere')
    args = ap.parse_args()

    heads = live_heads()
    transcribed = sorted(heads & REAL.keys())
    near = sorted(heads & NEAR.keys())
    invented = sorted(heads - REAL.keys() - NEAR.keys())

    print(f'transcribed exactly ({len(transcribed)}):')
    for h in transcribed:
        print(f'  {h:11s} {REAL[h]}')
    print(f'\na tool prints the same fact, spelled differently ({len(near)}):')
    for h in near:
        print(f'  {h:11s} {NEAR[h]}')
    print(f'\nno tool prints this header ({len(invented)}):\n  {" ".join(invented)}')
    print(f'\n{len(heads)} distinct head(s) drawn. Sources:')
    for line in CITATIONS:
        print(f'  {line}')

    # A classification for a head nothing draws is a claim about a column that was renamed or
    # deleted, and it silently inflates the transcribed count the design argues from.
    stale = sorted((REAL.keys() | NEAR.keys()) - heads)
    if stale:
        print(f'\nSTALE -- classified but drawn by no grid ({len(stale)}): {" ".join(stale)}')
    if args.strict and stale:
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
