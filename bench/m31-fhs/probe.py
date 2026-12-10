#!/usr/bin/env python3
"""WHAT SHAPE IS THIS FILESYSTEM, AND WHAT WOULD FHS CALL EACH DIRECTORY IN IT?

THE MEASUREMENT THAT COMES BEFORE THE CONSOLIDATION. The owner asked to "walk the entire file
system and consolidate everything down to what a basic linux file system is shaped like", and this
project's own rule is that a deduplication is SURVEYED before it is designed: `bench/m25-grid/` ran
before any source file was touched and found that the two icon grids disagreed on four axes nobody
could see from either file alone, one of them a live defect and one pair not a duplication at all
(constraint 320). A consolidation designed from a READING of the tree rather than a measurement of
it would reverse decisions that have recorded, measured reasons.

IT WALKS AND IT DOES NOT WRITE. The whole guest filesystem at a REAL PROMPT on the BARE URL —
`ls -la` per directory, breadth first, through the same syscalls a reader's shell makes — printing
the tree, the mount table, `$HOME`, `$PATH`, and a verdict per directory against a declared spec
table.

**IT WAS THE SURVEY AND IT IS NOW ALSO THE GATE.** It started with four clauses written as
TRIPWIRES for the consolidation — `theRootHoldsNoEtc`, `theBaseHoldsASkelDirectory`,
`theOnlySessionNameThatIsNotTheBasesIsDesktop`, `theRootHoldsTheSixKnownNames` — and every one of
them has now been flipped by the slice it was pointed at. The four slices are:

  S1  `/etc` is a provider mount of its own and `skel` lives in it (Debian Policy §10.7.5)
  S2  the home stops being a copy of the base's system directories (`BASE_IN_HOME`)
  S3  the home holds the XDG base directories, and the pin list moves into `$XDG_CONFIG_HOME`
  S4  `/var` exists at the root and `/bin` is a symlink to `/usr/bin`

The survey's numbers are still in `tree-headless.json`, which is the tree BEFORE any of this: it is
the baseline and it is deliberately not re-written, for `bench/m21-bin/sidecar.mjs`'s reason — the
evidence a design was chosen against cannot be re-run once the design has landed.

WHY A DRIVEN WALK AND NOT A READ OF `USR_ENTRIES`. The manifest is what the base PROMISES; the tree
is what a reader GETS. Three of the directories this survey was about existed only because
something COPIED them — `src/kernel/seed.mjs` copied the whole base into `/home/nchafy` once
(D40) — and the copy is invisible from any source file. A survey of the manifest would not have
found that a reader's home held `bin/ doc/ icons/ include/ lib/ share/ skel/`, which is the shape
the owner reacted to. The same is true of the fix: `BASE_IN_HOME` being empty is one line and what
a reader's home actually holds is three `ls` calls away from it.

WHAT THE CONTROLS MOVE, DECLARED HERE AND SCORED BY THE RUN (`docs/PRACTICES.md` P3). None is a
product flag: each is a PATCHED COPY of the tree served from memory, which is `bench/m19-hover/`'s
and `bench/m26-desktop/`'s pattern — `www/index.html` reads no query string by design
(constraint 283), so a control here cannot be a URL parameter.

  --control no-bench-mountpoint
        `src/kernel/kernel.mjs`'s mountpoint loop loses `/bench`, so the root has five entries
        instead of six AND THE MOUNT IS STILL THERE — the mount table is a separate structure, which
        is `cfg.noMountpoints`' own recorded world ("the mounts still work, so what breaks is only
        what a person sees"). MOVES `theRootHoldsTheSixKnownNames` and
        `benchIsMountedAndListedOnTheProductUrl`, and HOLDS
        `theBenchMountServesFourProgramDirectories`, which is the positive control: the two are
        separate facts and a probe that conflated them would score this world green.

  --control doc-under-share
        **THE CANDIDATE MOVE ITSELF, SERVED.** `src/kernel/providerfs.mjs`'s two `doc/*.txt` rows
        become `share/doc/*.txt`, which is where FHS puts them (`/usr/share/doc`, hier(7),
        <https://manpages.ubuntu.com/manpages/noble/man7/hier.7.html>, which cites FHS 3.0). MOVES
        FIVE clauses, listed in `MOVES`. It exists to MEASURE the blast radius the base's own
        comments assert rather than to argue about it, and the measurement is:

            baseline         /usr/share  [archives, logo.png, logo.rgba, readme.txt]
            doc-under-share  /usr/share  [archives, doc, logo.png, logo.rgba, readme.txt]

        `doc` sorts between `archives` and `logo.png` — directories first — so `logo.png` goes from
        index 1 to 2, `logo.rgba` from 2 to 3 and `readme.txt` from 3 to 4. That is exactly the
        shift `src/kernel/providerfs.mjs`' `skel/` note records costing `check_m23` three sampled
        pixels, as a reading rather than a memory. `src/libos/std.mjs`'s `DOC_DIR` is NOT patched
        with it, deliberately — the subject is the listing, and a half-done move is also the shape
        a real slice would pass through.

  --control etc-unmounted
        **S1'S CONTROL.** `src/kernel/kernel.mjs`'s `mounts.add("/etc", ...)` never runs, so the
        mountpoint DIRECTORY is still created by the loop above it and `/etc` is EMPTY. That split
        is `no-bench-mountpoint`'s read from the other side, and it is why
        `theRootHoldsTheSevenKnownNames` and `theRootHoldsAnEtc` are the positive controls here:
        a probe that read the root's listing as proof of the mount would score this world green.
        MOVES `theMountTableIsTheSevenProductRows`, `theEtcMountServesASkelDirectory` and
        `theSkelTemplateHoldsTheTwoLaunchers`.

  --control skel-in-usr
        **S1'S OTHER HALF, AND IT IS A SEPARATE CONTROL BECAUSE IT IS A SEPARATE CHANGE.** The two
        `skel/Desktop` rows go back into `USR_ENTRIES` with `/etc` still mounted, so the base holds
        `skel` again and the seed copies it into the home again — while every `/etc` clause HOLDS.
        That is what says `~/skel` went away because the BASE's contents changed and not because a
        mount appeared. MOVES `theBaseHoldsSixTopLevelDirectories`,
        `theBaseHoldsNoSkelDirectory` and `theSessionTreeHoldsNoCopyOfTheSkelTemplate`.

  --control copy-the-whole-base
        **S2'S CONTROL, AND THE WORLD THAT SLICE REMOVED.** `BASE_IN_HOME` in
        `src/kernel/seed.mjs` names the base's six top-level directories again, so the seed copies
        the whole of `/usr` into the session's tree — `~/bin` the same 35 programs as `/usr/bin`,
        `~/doc` the same 3 help files, `~/icons` the same 11 PNGs, read by nothing. MOVES SIX
        clauses, listed in `MOVES`. The XDG clauses and the `skel` clauses HOLD, which is what says
        the three halves of the home's shape are three facts.

  --control no-xdg-dirs
        **S3'S CONTROL.** `HOME_DIRS` is empty, so `ensureHome` makes the home and nothing under it
        and a reader's settings have nowhere the XDG spec names to go. MOVES
        `theHomeHoldsExactlyDesktopAndTheXdgDirectories`,
        `theHomesConfigDirectoryIsTheOneStdNames` and
        `theLocalDirectoryHoldsTheSpecsTwoDefaults`.

  --control bin-as-a-directory
        **S4'S CONTROL.** `ROOT_LINKS` in `src/kernel/kernel.mjs` is empty, so no `/bin` is created
        and `/bin/ls` is a path that names nothing. `theRootHoldsAnEmptyVar` HOLDS, which is the
        positive control: the two root names are made by two loops and a probe that conflated them
        would score this world green on `/var`. MOVES `theRootHoldsTheNineKnownNames`,
        `theRootsBinIsASymlinkAndNotADirectory`, `theBinSymlinkListsTheBasesPrograms` and
        `aProgramLoadedThroughTheBinSymlinkRuns`.

  --prove-failure  all seven at once; the run MUST report the union of the declared sets.

THE SPEC TABLE IS DATA AND EVERY ROW CARRIES ITS OWN CITATION, because a verdict asserted from
memory of a standard is the thing this project calls an unsourced claim. The sources actually read
for it are named in `SPEC_SOURCES` below.

HOW IT IS RUN:

    python3 bench/m31-fhs/probe.py
    python3 bench/m31-fhs/probe.py --control doc-under-share
    python3 bench/m31-fhs/probe.py --prove-failure
    python3 bench/m31-fhs/probe.py --json bench/m31-fhs/tree-headless.json

IT DOES NOT KILL A BROWSER. `pkill -f "showup-chrome-"` reaches a browser another run is driving
and has cost this project a day of misdiagnosis (CLAUDE.md §Verification); if a stray Chrome is
interfering, that is a thing to report rather than to shoot.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
import time

HERE = pathlib.Path(__file__).resolve()
REPO = HERE.parents[2]

# `bench/m26-desktop/probe.py` IS THE HARNESS AND IS NOT REIMPLEMENTED. `serve_repo` carries the
# COOP/COEP headers, the process realm's CSP and — the part that cost that file a session — a RANGED
# response, which `mountProvider`'s capability probe refuses to mount without. `focus_prompt`,
# `typed` and `SCREEN` carry the prompt route. A second copy of any of them is a world that differs
# from the product in a way no clause here would see.
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import cdp  # noqa: E402
import probe as m26  # noqa: E402

#: THE SPECIFICATIONS THIS SURVEY'S VERDICTS ARE AGAINST, with the address each was read at. FHS 3.0
#: itself is behind a bot wall from here (`refspecs.linuxfoundation.org` answers an Anubis
#: access-denied page), so the FHS claims below were read in two places that are reachable: hier(7),
#: whose STANDARDS section cites "The Filesystem Hierarchy Standard (FHS), Version 3.0", and the
#: full text of FHS 2.3, which carries the required/optional root tables and the `/usr/share`
#: subdirectory table verbatim. Where 2.3 and 3.0 could differ the row says so.
SPEC_SOURCES = {
    "hier7": "https://manpages.ubuntu.com/manpages/noble/man7/hier.7.html",
    "fhs23": "https://www.pathname.com/fhs/pub/fhs-2.3.html",
    "fhs30-usr-share": "https://refspecs.linuxfoundation.org/FHS_3.0/fhs/ch04s11.html",
    "xdg-basedir": "http://specifications.freedesktop.org/basedir/latest/",
    "xdg-icon-theme": "http://specifications.freedesktop.org/icon-theme/latest/",
    "xdg-desktop-entry": "http://specifications.freedesktop.org/desktop-entry/latest/",
    "xdg-trash": "http://specifications.freedesktop.org/trash/latest/",
    "xdg-user-dirs": "https://wiki.freedesktop.org/Software/xdg-user-dirs/",
    "debian-policy-skel": "https://www.debian.org/doc/debian-policy/ch-files.html",
}

#: ONE ROW PER DIRECTORY THIS SYSTEM MOUNTS, CREATES OR REFERENCES BY NAME: what the spec calls it,
#: which source says so, and the verdict. `absent` rows are measured too — the walk asserts they are
#: NOT there, which is what makes "there is no /etc" a reading rather than an impression.
#:
#: VERDICTS: `right` — the spec's name in the spec's place. `misplaced` — the spec has this concept
#: somewhere else. `unnamed` — no spec names it. `absent` — the spec names it and it is not here.
SPEC = (
    ("/", "FHS root filesystem", "fhs23", "right"),
    ("/dev", "FHS required: device files", "hier7", "right"),
    ("/proc", "FHS: mount point for the proc filesystem", "hier7", "right"),
    ("/tmp", "FHS required: temporary files", "hier7", "right"),
    ("/usr", "FHS required: secondary hierarchy", "fhs23", "right"),
    ("/home", "FHS optional: user home directories", "hier7", "right"),
    ("/home/nchafy", "a home directory under /home", "hier7", "right"),
    ("/bench", "no FHS root directory of this name; add-on trees go in /opt", "fhs23", "unnamed"),
    ("/usr/bin", "FHS: most user commands", "fhs23", "right"),
    ("/usr/lib", "FHS: libraries for programming and packages", "fhs23", "right"),
    ("/usr/include", "FHS: header files included by C programs", "fhs23", "right"),
    ("/usr/share", "FHS required: architecture-independent data", "fhs23", "right"),
    ("/usr/doc", "FHS puts documentation at /usr/share/doc (optional)", "hier7", "misplaced"),
    ("/usr/icons", "the Icon Theme Spec looks in $XDG_DATA_DIRS/icons, i.e. /usr/share/icons",
     "xdg-icon-theme", "misplaced"),
    ("/usr/skel", "Debian Policy 10.7.5 and hier(7) put skeleton files in /etc/skel",
     "debian-policy-skel", "absent"),
    ("/etc", "FHS required: host-specific system configuration", "hier7", "right"),
    ("/etc/skel", "Debian Policy 10.7.5: files for the home of a new user",
     "debian-policy-skel", "right"),
    ("/var", "FHS required: variable data", "hier7", "right"),
    ("/bin", "FHS required: essential user command binaries; a symlink to /usr/bin in the "
             "merged-/usr layout", "hier7", "right"),
    ("/usr/local", "FHS: for locally installed software, not /usr", "fhs23", "absent"),
    ("/opt", "FHS required: add-on application packages", "fhs23", "absent"),
)

#: THE PATCHES EACH CONTROL SERVES. `(relative path, find, replace)`, applied to ONE text per file
#: so two controls touching one file cannot silently replace each other — `bench/m26-desktop/`'s
#: rule. A missing anchor is a STALE RIG and raises rather than quietly serving the tree unpatched.
PATCHES: dict[str, tuple[str, str, str]] = {
    "no-bench-mountpoint": (
        "src/kernel/kernel.mjs",
        'for (const where of ["/proc", "/dev", "/tmp", "/usr", "/etc", "/bench"]) {',
        'for (const where of ["/proc", "/dev", "/tmp", "/usr", "/etc"]) {',
    ),
    "doc-under-share": (
        "src/kernel/providerfs.mjs",
        'Object.freeze({ name: "doc/editor.txt", path: "src/doc/editor.txt", mode: DATA_MODE }),',
        'Object.freeze({ name: "share/doc/editor.txt", path: "src/doc/editor.txt",'
        " mode: DATA_MODE }),",
    ),
    "etc-unmounted": (
        "src/kernel/kernel.mjs",
        "        if (cfg.etcMount !== false) {",
        "        if (false && cfg.etcMount !== false) {",
    ),
    "copy-the-whole-base": (
        "src/kernel/seed.mjs",
        "export const BASE_IN_HOME = Object.freeze([]);",
        'export const BASE_IN_HOME = Object.freeze(["bin", "doc", "icons", "include", "lib",'
        ' "share"]);',
    ),
    "bin-as-a-directory": (
        "src/kernel/kernel.mjs",
        'const ROOT_LINKS = [{ at: "/bin", to: "/usr/bin" }];',
        "const ROOT_LINKS = [];",
    ),
    "no-xdg-dirs": (
        "src/kernel/seed.mjs",
        'export const HOME_DIRS = Object.freeze([".config", ".local/share", ".local/state"]);',
        "export const HOME_DIRS = Object.freeze([]);",
    ),
    # A DIFFERENT ANCHOR FROM `doc-under-share`'s, DELIBERATELY. Both add to `USR_ENTRIES` and both
    # are served together under `--prove-failure`; sharing an anchor would make the second one
    # raise STALE AS A RIG over a tree that is fine, because the first replaced the text it looks
    # for. The `icons/generic.png` row is touched by no other control here.
    "skel-in-usr": (
        "src/kernel/providerfs.mjs",
        'Object.freeze({ name: "icons/generic.png", path: "src/icons/generic.png",'
        " mode: DATA_MODE }),",
        'Object.freeze({ name: "icons/generic.png", path: "src/icons/generic.png",'
        " mode: DATA_MODE }),\n"
        '  Object.freeze({ name: "skel/Desktop/programs.desktop",'
        ' path: "src/skel/Desktop/programs.desktop", mode: DATA_MODE }),\n'
        '  Object.freeze({ name: "skel/Desktop/recycle-bin.desktop",'
        ' path: "src/skel/Desktop/recycle-bin.desktop", mode: DATA_MODE }),',
    ),
}

#: `doc-under-share` needs all three rows moved, and the second and third live apart from the first
#: in `USR_ENTRIES`. A second entry in `PATCHES` keyed by the same control would serve one file
#: twice, so the extra edits ride here and are applied to the same text.
EXTRA: dict[str, tuple[tuple[str, str], ...]] = {
    "doc-under-share": (
        ('Object.freeze({ name: "doc/files.txt", path: "src/doc/files.txt", mode: DATA_MODE }),',
         'Object.freeze({ name: "share/doc/files.txt", path: "src/doc/files.txt",'
         " mode: DATA_MODE }),"),
        ('Object.freeze({ name: "doc/taskmgr.txt", path: "src/doc/taskmgr.txt",'
         " mode: DATA_MODE }),",
         'Object.freeze({ name: "share/doc/taskmgr.txt", path: "src/doc/taskmgr.txt",'
         " mode: DATA_MODE }),"),
    ),
}

#: WHAT EACH CONTROL IS DECLARED TO MOVE. A control satisfied by any failure verifies nothing
#: (CLAUDE.md §Verification), so the run exits 4 when the moved set is not exactly this.
MOVES: dict[str, set[str]] = {
    "no-bench-mountpoint": {
        "theRootHoldsTheNineKnownNames",
        "benchIsMountedAndListedOnTheProductUrl",
    },
    "doc-under-share": {
        "theBaseHoldsSixTopLevelDirectories",
        "theBaseHoldsADocDirectory",
        "theShareListingIsTheFourKnownNames",
        # The pairing clause goes with them and is not a surprise: it asserts the base STILL HOLDS
        # a `doc` and that the home does not, and in this world there is no `/usr/doc` to hold
        # anything. Declared rather than loosened — a clause rewritten to survive its own control
        # stops measuring, and the half that would have been dropped is the anti-vacuity.
        "theBasesOwnDocIsNotCopiedIntoTheHome",
    },
    # S1's control, and the SPLIT it exists to keep is the one `no-bench-mountpoint` already
    # measures from the other side: the mountpoint DIRECTORY and the mount are two facts. Here the
    # mount is gone and the directory stays, so `theRootHoldsTheSevenKnownNames` and
    # `theRootHoldsAnEtc` are the POSITIVE CONTROLS — a probe that conflated them would score this
    # world green on the root's listing and never notice `/etc` is empty.
    "etc-unmounted": {
        "theMountTableIsTheSevenProductRows",
        "theEtcMountServesASkelDirectory",
        "theSkelTemplateHoldsTheTwoLaunchers",
        # AND THE PRODUCT DEFECT THE MISSING MOUNT CAUSES, which is the clause that makes this
        # control about more than a mount table: with no skel to copy, a new reader's desktop holds
        # the two SYMLINKS and neither launcher, and `src/bin/desktop.mjs` reports no failure.
        "theDesktopHoldsBothKindsOfShortcut",
    },
    # S1's OTHER half as its own control, because moving `skel` out of `/usr` and mounting `/etc`
    # are two changes and only one of them took `~/skel` off a new reader's home. This world has
    # `/etc` mounted AND `skel` back in the base, so the `/etc` clauses HOLD — which is what says
    # the home's copy is a consequence of the base's contents and not of the mount.
    # **IT DECLARED A THIRD CLAUSE AND THE RUN TOOK IT AWAY, WHICH IS A READING AND NOT A
    # CORRECTION.** Moving `skel` out of `/usr` removed `~/skel` because the seed copied the whole
    # base; the seed copies NOTHING now (`BASE_IN_HOME`), so `skel` back in the base no longer
    # reaches the home and `theSessionTreeHoldsNoCopyOfTheSkelTemplate` HOLDS under this control.
    # The clause is still worth having — it is what a reader would check — but it is S2's subject
    # now and S2's control is the one that moves it. Declaring it here was true of the tree between
    # the two slices and false after the second, measured by running the control rather than by
    # reading the diff.
    "skel-in-usr": {
        "theBaseHoldsSixTopLevelDirectories",
        "theBaseHoldsNoSkelDirectory",
    },
    # S2's control, and it is the WORLD THIS SLICE REMOVED served back: `BASE_IN_HOME` names the
    # base's six directories again, so the seed copies the whole of `/usr` into the home as it did
    # before. It is the widest control here and honestly so — the duplicate was six directories.
    # The XDG clauses HOLD, which is the positive control: `ensureHome` makes those whatever the
    # copy did, and the two halves of the home's shape are separate facts.
    "copy-the-whole-base": {
        "theSessionTreeHoldsNoneOfTheBasesDirectories",
        "theHomeHoldsExactlyDesktopAndTheXdgDirectories",
        "theBasesOwnBinIsNotCopiedIntoTheHome",
        "theBasesOwnDocIsNotCopiedIntoTheHome",
        "theBasesOwnIconsIsNotCopiedIntoTheHome",
        # It also puts `skel` back in the home — but only via the base, which under this control
        # does not hold one, so that clause STAYS GREEN. That is the second positive control and it
        # is what separates S1's half of the home's shape from S2's.
    },
    # S3's control: `HOME_DIRS` is empty, so `ensureHome` creates the home and no directory under
    # it. The home then holds `Desktop` alone and a reader's settings have nowhere the spec names to
    # go, which is the world before this slice. Every S2 clause HOLDS beside it.
    "no-xdg-dirs": {
        "theHomeHoldsExactlyDesktopAndTheXdgDirectories",
        "theHomesConfigDirectoryIsTheOneStdNames",
        "theLocalDirectoryHoldsTheSpecsTwoDefaults",
    },
    # S4's control. `ROOT_LINKS` is empty, so `/bin` is never created — and `/var` still is, which
    # is the positive control that keeps the two root names two facts.
    #
    # THE NAME IS WHAT THIS CONTROL IS *NOT*, DELIBERATELY: it does not build a `bin` DIRECTORY
    # full of copies, which is the world a merged-`/usr` layout removes and which no code here can
    # produce. It serves the ABSENCE, and `theRootsBinIsASymlinkAndNotADirectory` is the clause
    # that would tell those apart — it reads the MODE row off `ls -la /`, so it turns over a
    # directory with the right name and the right contents.
    "bin-as-a-directory": {
        "theRootHoldsTheNineKnownNames",
        "theRootsBinIsASymlinkAndNotADirectory",
        "theBinSymlinkListsTheBasesPrograms",
        "aProgramLoadedThroughTheBinSymlinkRuns",
    },
}

CONTROLS = tuple(MOVES)

#: THE WALK'S CEILINGS. `MAX_DIRS` is a floor under a cycle — a symlink loop would otherwise make
#: this run forever and say nothing — and `/proc` is listed but NOT descended into: its children are
#: live pids, so a walk of them describes a process table that has already changed.
MAX_DIRS = 80
NO_DESCEND = ("/proc",)

#: `ls -la`'s row: a mode string, nlink, uid, gid, size, name (`src/bin/ls.mjs`'s `longRow`, which
#: omits the timestamp because this ABI has no `strftime` — docs/CONSTRAINTS.md 138).
ROW = re.compile(r"^([dl-][rwx-]{9})\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.+)$")

#: THE SHELL'S PROMPT, as a whole line: `src/bin/sh.mjs` prints `<cwd>$ ` with the cwd abbreviated
#: to `~` inside the home. Anchored both ends, because a trailing `$` in a filename is legal here —
#: `$Recycle.Bin` is one.
PROMPT = re.compile(r"\S*\$\s*")


def _const_in(rel: str, name: str) -> str:
    """The string a `export const <name> = "..."` in `rel` declares, read at run time.

    `bench/m19-advance/probe.py`'S DISCIPLINE, AND FOR ITS REASON: a clause about a constant in
    another file has to READ that constant, or it is a second copy of it with no gate between them.
    An EMPTY ANSWER is a refusal and not a default — the clause reading it goes red, which is what a
    renamed or relocated binding should do here rather than pass against a literal written down in
    this file.
    """
    text = (REPO / rel).read_text()
    m = re.search(rf'^export const {re.escape(name)} = "([^"]*)";', text, re.MULTILINE)
    return m.group(1) if m else ""


def served_tree(names: tuple[str, ...]) -> dict[str, bytes]:
    """Every path this run answers from memory, for the controls in `names`."""
    texts: dict[str, str] = {}
    for name in names:
        rel, find, replace = PATCHES[name]
        text = texts.get(rel) or (REPO / rel).read_text()
        edits = ((find, replace),) + EXTRA.get(name, ())
        for f, r in edits:
            if f not in text:
                raise SystemExit(
                    f"bench/m31-fhs/probe.py is STALE AS A RIG: {rel} no longer contains\n"
                    f"  {f}\n"
                    f"so --control {name} cannot be served. Fix the anchor rather than dropping "
                    "the clause.")
            text = text.replace(f, r, 1)
        texts[rel] = text
    return {f"/{rel}": text.encode() for rel, text in texts.items()}


def command(page, line: str, mark: int) -> str:
    """Run `line` at the real prompt and return ONLY its output.

    SENTINELS AND NOT A LENGTH DELTA, which is what `bench/m26-desktop/probe.py`'s `typed` uses.
    `src/wm/terminal.mjs` keeps `MAX_LINES = 400` and splices the FRONT off beyond that, so a
    cumulative offset into `textContent` silently slides once a walk of ~28 directories passes the
    cap and every later reading is misaligned with nothing refused. An echoed mark is found from the
    END of the screen, so it survives any amount of scroll above it.
    """
    tag = f"@@M{mark}"
    m26.typed(page, f"echo {tag}")
    m26.typed(page, line, want=12.0)
    screen = page.evaluate(m26.SCREEN) or ""
    # The LAST occurrence is `echo`'s OUTPUT line; the one before it is the command the shell
    # re-printed with its prompt. Cutting at the last is what makes the command's own echo
    # unreachable from here.
    cut = screen.rfind(tag)
    if cut < 0:
        return ""
    after = screen[cut + len(tag):]
    # Then the prompt line carrying `line` itself. Cut PAST it rather than filtering lines that
    # "look like a prompt": the prompt is `<cwd>$ ` (`src/bin/sh.mjs`), so a filter keyed on a bare
    # `$ ` reads `~$ cat /proc/mounts` as a row of output — measured, it put `cat` in the mount
    # table on this probe's first run.
    hit = after.find(line)
    if hit >= 0:
        after = after[hit + len(line):]
        nl = after.find("\n")
        after = after[nl + 1:] if nl >= 0 else ""
    # And the trailing prompt, which has no newline after it. Matched as a WHOLE line of
    # `<non-space>$` so a filename ending in `$` is not eaten.
    lines = after.splitlines()
    while lines and PROMPT.fullmatch(lines[-1]):
        lines.pop()
    return "\n".join(lines)


def listing(page, path: str, mark: int) -> dict:
    """`ls -la path`, parsed. `{entries: [...], error: str}` — never a throw and never a guess."""
    text = command(page, f"ls -la {path}", mark)
    entries = []
    error = ""
    for raw in text.splitlines():
        line = raw.rstrip()
        if not line:
            continue
        m = ROW.match(line.strip())
        if m:
            entries.append({
                "mode": m.group(1), "nlink": int(m.group(2)), "uid": int(m.group(3)),
                "gid": int(m.group(4)), "size": int(m.group(5)), "name": m.group(6).strip(),
            })
            continue
        if "ls:" in line or "No such" in line or "ENOENT" in line:
            error = line.strip()
    return {"path": path, "entries": entries, "error": error, "raw": text}


def walk(page, roots: tuple[str, ...]) -> dict[str, dict]:
    """Breadth-first over the whole guest tree, one `ls -la` per directory."""
    out: dict[str, dict] = {}
    queue = list(roots)
    mark = 0
    while queue and len(out) < MAX_DIRS:
        path = queue.pop(0)
        if path in out:
            continue
        mark += 1
        out[path] = listing(page, path, mark)
        if path in NO_DESCEND:
            continue
        for e in out[path]["entries"]:
            if not e["mode"].startswith("d"):
                continue
            child = "/" + e["name"] if path == "/" else f"{path}/{e['name']}"
            if child not in out:
                queue.append(child)
    return out


def names_of(tree: dict[str, dict], path: str) -> list[str]:
    row = tree.get(path)
    return sorted(e["name"] for e in row["entries"]) if row else []


def dirs_of(tree: dict[str, dict], path: str) -> list[str]:
    row = tree.get(path)
    if not row:
        return []
    return sorted(e["name"] for e in row["entries"] if e["mode"].startswith("d"))


def run(headed: bool, names: tuple[str, ...]) -> dict:
    override = served_tree(names)
    httpd, port = m26.serve_repo(override)
    out: dict = {"controls": list(names), "served": sorted(override),
                 "clauses": {}, "readings": {}, "tree": {}, "verdicts": []}
    args = () if headed else ("--headless=new",)
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=m26.VIEW_W, height=m26.VIEW_H, scale_factor=2, mobile=False)
            page.navigate(f"http://127.0.0.1:{port}/www/")
            deadline = time.time() + 120
            phase = ""
            while time.time() < deadline:
                st = page.evaluate(
                    "(() => ({ phase: String((globalThis.INDEX||{}).phase||''),"
                    " state: String((globalThis.INDEX||{}).state||'') }))()") or {}
                phase = st.get("phase") or ""
                if phase == "live":
                    break
                m26.settle(page, 250)
            out["readings"]["phase"] = phase
            if phase != "live":
                out["readings"]["why"] = "the desktop never reached phase: live"
                return out
            m26.settle(page, 600)

            # THE BOOT REPORT THE PAGE WAS GIVEN, read beside the walk because it names the SEED's
            # own destination — `src/kernel/seed.mjs`'s `SEED_DEST` — and a tree that disagrees with
            # it is the `drifted` world `www/shell.mjs` publishes.
            out["readings"]["seed"] = page.evaluate(
                "(() => { const s = (globalThis.INDEX||{}).seed;"
                " return s ? JSON.parse(JSON.stringify(s)) : null })()")

            focus = m26.focus_prompt(page)
            if focus.get("error"):
                out["readings"]["why"] = focus["error"]
                return out

            out["readings"]["home"] = command(page, "echo $HOME", 900).strip()
            out["readings"]["path"] = command(page, "echo $PATH", 901).strip()
            out["readings"]["pwd"] = command(page, "pwd", 902).strip()
            out["readings"]["mounts"] = [
                line.split() for line in command(page, "cat /proc/mounts", 903).splitlines()
                if line.strip()]
            # THE WALK IS SEEDED FROM THE MOUNT TABLE AND NOT FROM `/` ALONE, which this probe
            # learned from its own `no-bench-mountpoint` control rather than from a reading of the
            # kernel. A mount and its mountpoint DIRECTORY are two separate facts — the table is in
            # `src/fs/mounts.mjs` and the directory is an inode on the root volume — so a walk that
            # only follows a parent's listing cannot see a mount whose mountpoint was never created,
            # and scored the control's world as "the mount is gone". It is not gone: `ls /bench`
            # resolves through the table. That world is `cfg.noMountpoints`' own, and this is what
            # tells it from an absent mount.
            seeds = ["/"] + [r[1] for r in out["readings"]["mounts"] if len(r) > 1]
            # AND `/bin`, WHICH THE WALK CANNOT REACH BY ITSELF AND THAT IS THE POINT. It is a
            # SYMLINK, so its `ls -la /` row begins `l` and the walk — which descends only a `d`
            # row — never follows it. Seeding it is how its listing is read at all, and the two
            # facts stay separate: the row's MODE says it is a link and this listing says the link
            # RESOLVES, across a mount point (constraint 329).
            seeds.append("/bin")
            out["tree"] = walk(page, tuple(dict.fromkeys(seeds)))

            # S4'S REAL QUESTION, AND A LISTING DOES NOT ANSWER IT: `readdir` through a crossing is
            # one code path and `SYS_spawn`'s program load is another (`src/kernel/exec.mjs` goes
            # through `atPath` too, but a shipped symlink that lists and will not run is exactly
            # the defect constraint 329 recorded the first time). So a program is RUN through the
            # link, at the prompt, and its output is read.
            out["readings"]["binLs"] = command(page, "/bin/ls /usr", 904)
            out["readings"]["binEcho"] = command(page, "/bin/echo m31-bin-link", 905)
    finally:
        httpd.shutdown()

    tree = out["tree"]
    home = out["readings"].get("home") or "/home/nchafy"
    root = names_of(tree, "/")
    base = dirs_of(tree, "/usr")
    session = sorted(e["name"] for e in tree.get(home, {"entries": []})["entries"])
    mounted = {r[1] for r in out["readings"].get("mounts") or [] if len(r) > 1}

    out["readings"]["rootNames"] = root
    out["readings"]["baseDirs"] = base
    out["readings"]["sessionNames"] = session
    out["readings"]["shareNames"] = names_of(tree, "/usr/share")
    out["readings"]["mountedAt"] = sorted(mounted)
    out["readings"]["dirCount"] = len(tree)

    c = out["clauses"]
    # THE ROOT. Six names, and `bench` is one of them ON THE PRODUCT URL — which was this probe's
    # first surprise and is not what `src/kernel/kernel.mjs`'s own comment implies. `/bench` is
    # described there as mounted "UNDER A BENCH BOOT ONLY", and `www/shell.mjs`'s `bootShell` passes
    # `bench: 1` for EVERY page that imports it, the landing desktop included. So the dev tree is
    # mounted, listed and spawnable at `http://127.0.0.1:8000/www/`.
    c["theRootHoldsTheNineKnownNames"] = root == [
        "bench", "bin", "dev", "etc", "home", "proc", "tmp", "usr", "var"]
    c["benchIsMountedAndListedOnTheProductUrl"] = "bench" in root and "/bench" in mounted
    # THE POSITIVE CONTROL FOR THE ONE ABOVE: the mount is a row in the mount table and the
    # mountpoint is a directory on the root volume, and they are TWO facts. `no-bench-mountpoint`
    # takes the directory away and this clause must stay green, which is what says the reading is
    # about what a reader SEES and not about whether the tree resolves.
    c["theBenchMountServesFourProgramDirectories"] = names_of(tree, "/bench") == [
        "m4-fs", "m4b-fs", "m5-sh", "m6-realm"]
    # S1. `/etc` IS AT THE ROOT NOW, AND IT HOLDS WHAT DEBIAN POLICY §10.7.5 PUTS THERE.
    #
    # It is a provider mount of its own (`ETC_ENTRIES` in `src/kernel/providerfs.mjs`), so these
    # are the same two facts `/bench` has: a row in the mount table, and a DIRECTORY on the volume
    # beneath it that makes the row visible to `ls /`.
    c["theRootHoldsAnEtc"] = "etc" in root
    c["theEtcMountServesASkelDirectory"] = dirs_of(tree, "/etc") == ["skel"]
    c["theSkelTemplateHoldsTheTwoLaunchers"] = names_of(tree, "/etc/skel/Desktop") == [
        "programs.desktop", "recycle-bin.desktop"]
    # S4. `/var` AND `/bin`, THE TWO FHS ROOT NAMES LEFT.
    #
    # `/var` is REQUIRED and EMPTY, and the emptiness is the honest reading: nothing here writes
    # system-wide variable data and `src/bin/pkg.mjs` keeps its database per-session under
    # `<home>/var/lib/pkg`. A clause asserting content would be asserting a feature that does not
    # exist.
    c["theRootHoldsAnEmptyVar"] = "var" in root and names_of(tree, "/var") == []
    # `/bin` IS A SYMLINK AND NOT A DIRECTORY, which is the merged-`/usr` layout and is what the
    # `l` in the mode row says. Read off `ls -la /` rather than off a listing of `/bin`, because a
    # DIRECTORY called `bin` would list the same programs and satisfy any clause about contents.
    rootRows = {e["name"]: e for e in (tree.get("/", {"entries": []})["entries"])}
    c["theRootsBinIsASymlinkAndNotADirectory"] = (
        rootRows.get("bin", {}).get("mode", "").startswith("l"))
    # AND THE LINK RESOLVES, IN BOTH DIRECTIONS THAT MATTER. `readdir` through it must list
    # `/usr/bin`'s own programs, and a program LOADED through it must run — the second is the one a
    # reader hits and the one a listing cannot answer.
    c["theBinSymlinkListsTheBasesPrograms"] = (
        bool(names_of(tree, "/usr/bin"))
        and names_of(tree, "/bin") == names_of(tree, "/usr/bin"))
    # `rstrip("/")`, BECAUSE `src/bin/ls.mjs` SUFFIXES A DIRECTORY. The first draft of this clause
    # compared against bare names and went red over a `/bin/ls` that ran perfectly — the reading is
    # `'bin/      doc/      icons/ ...'`. A clause that had been loosened to "it printed something"
    # instead would have passed either way.
    #
    # AND THE EXPECTED OUTPUT IS DERIVED FROM THE TREE, NOT WRITTEN DOWN, which is what keeps this
    # clause about the LINK. Spelled as the base's six names it also turned under
    # `--control doc-under-share`, whose subject is where `doc` lives and not whether `/bin` works
    # — a control moving a clause it has no business moving is a declared set that cannot be read.
    binls = [w.rstrip("/") for w in (out["readings"].get("binLs") or "").split()]
    c["aProgramLoadedThroughTheBinSymlinkRuns"] = (
        bool(base) and sorted(binls) == base
        and (out["readings"].get("binEcho") or "").strip() == "m31-bin-link")
    c["theRootHoldsNoOpt"] = "opt" not in root

    # THE BASE. Six top-level directories, two of which the base's own comments record as
    # departures from a spec's PLACE while keeping its NAME. `skel` was a third and is `/etc/skel`
    # now, which is the spec's place and not merely the spec's name.
    c["theBaseHoldsSixTopLevelDirectories"] = base == [
        "bin", "doc", "icons", "include", "lib", "share"]
    c["theBaseHoldsADocDirectory"] = "doc" in base
    c["theBaseHoldsAnIconsDirectory"] = "icons" in base
    c["theBaseHoldsNoSkelDirectory"] = "skel" not in base
    c["theShareListingIsTheFourKnownNames"] = out["readings"]["shareNames"] == [
        "archives", "logo.png", "logo.rgba", "readme.txt"]

    # THE SESSION TREE. D40's writable copy, and the shape this survey is about: every directory of
    # the base, plus exactly one thing a reader would recognise as theirs.
    # S2. THE HOME IS NO LONGER A COPY OF THE BASE'S SYSTEM DIRECTORIES.
    #
    # `BASE_IN_HOME` in `src/kernel/seed.mjs` is the allowlist and it is EMPTY, so the right
    # reading is a DISJOINTNESS and not a count: no name of `/usr` is a name of `~`. A count would
    # pass over a home that happened to hold one of them under a different arrangement.
    c["theSessionTreeHoldsNoneOfTheBasesDirectories"] = bool(base) and not (
        set(base) & set(session))
    # THERE WAS A `theSessionCopyHoldsNoDocDirectory` HERE AND IT IS DELETED, BECAUSE
    # `--prove-failure` FALSIFIED ITS DECLARATION. It read `"doc" not in session`, which
    # `copy-the-whole-base` moves on its own — but served TOGETHER with `doc-under-share` the base
    # has no top-level `doc` for the copy to bring across, so the clause HELD and the run's union
    # was wrong by one. It said strictly less than `theBasesOwnDocIsNotCopiedIntoTheHome`, which
    # asserts the same absence AND that the base still holds the directory, so nothing is lost:
    # deleting the weaker half of a redundant pair removes the interaction instead of loosening a
    # clause to survive its own control.
    # S1'S FREE SIDE-EFFECT, MEASURED RATHER THAN ASSERTED IN PROSE. The seed copies the WHOLE of
    # `/usr` (D40), so install-media template data at the top of the base was copied into every new
    # reader's home — where nothing read it: `std.SKEL_DESKTOP_DIR` is its only reader and it names
    # the BASE's copy. Moving `skel` to `/etc` removed `~/skel` without the seed changing at all,
    # which is what `--control skel-in-usr` is pointed at.
    c["theSessionTreeHoldsNoCopyOfTheSkelTemplate"] = "skel" not in session
    # THE WHOLE OF WHAT A HOME HOLDS, AS A LIST AND NOT A SUBSET TEST. This is the owner's chosen
    # shape read back: `Desktop` (made and populated by `src/bin/desktop.mjs`), and `.config` and
    # `.local` (made by `ensureHome` from `HOME_DIRS`). `ls -la` here lists dotfiles — the parser
    # takes every row — so a `.` name is not invisible to this reading.
    c["theHomeHoldsExactlyDesktopAndTheXdgDirectories"] = session == [
        ".config", ".local", "Desktop"]
    c["theHomeIsUnderSlashHome"] = home.startswith("/home/")
    # AND THE SHORTCUTS STILL ARRIVED, WHICH IS THE ONE THING MOVING THE SKEL COULD BREAK AND THE
    # ONE A ROOT LISTING WOULD NOT SHOW. Two mechanisms, and this clause reads BOTH (constraint 328):
    # `Computer` and `Home` are symlinks `src/bin/desktop.mjs`'s `SKEL_LINKS` creates, the two
    # `.desktop` files are COPIED out of `std.SKEL_DESKTOP_DIR` — which is `/etc/skel/Desktop` now.
    # A copy whose source is absent is NOT a failure in that program ("ENOENT is a base carrying no
    # skel"), so a desktop missing its two launchers refuses nothing anywhere, which is exactly the
    # shape `--control etc-unmounted` serves.
    c["theDesktopHoldsBothKindsOfShortcut"] = names_of(tree, f"{home}/Desktop") == [
        "Computer", "Home", "programs.desktop", "recycle-bin.desktop"]
    # S2'S SUBJECT, AND IT IS THREE CLAUSES BECAUSE THE DUPLICATE WAS THREE DIRECTORIES.
    #
    # THIS IS WHAT THE SURVEY FOUND AND WHAT THE SLICE REMOVED. `/usr/bin` and `~/bin` held the same
    # 35 programs, `~/doc` the same 3 help files, `~/icons` the same 11 PNGs — and nothing read any
    # of the copies: `std.DOC_DIR` is `/usr/doc`, `std.ICON_ART_DIR` is `/usr/icons`, and
    # `src/bin/sh.mjs`'s `defaultPath` leaves `~/bin` off the search path on purpose.
    #
    # EACH CLAUSE ASSERTS BOTH HALVES: the base STILL HOLDS the directory and the home does not.
    # Asserting only the absence passes for a base that failed to mount, which is the one world in
    # which every one of these is trivially satisfied and nothing works.
    for leaf in ("bin", "doc", "icons"):
        c[f"theBasesOwn{leaf.capitalize()}IsNotCopiedIntoTheHome"] = (
            bool(names_of(tree, f"/usr/{leaf}")) and leaf not in session)

    # THE PATH, AND THE PREFIX THAT IS NOT THERE YET.
    #
    # `$PATH` IS EMPTY AT THE PROMPT AND THAT IS NOT A BUG IN THIS READING. `src/bin/sh.mjs:78`
    # resolves the search path into `sh.path`, an internal field, and only mirrors it into the
    # variable table when the ENVIRONMENT named one — so `echo $PATH` is empty on a shell started
    # with no `PATH` in its envp while the search still works. This probe therefore asserts the
    # emptiness rather than the value, and the value's one definition stays `defaultPath` at
    # `src/bin/sh.mjs:31-35`: `${session.dir}/usr/bin:/usr/bin`.
    c["thePromptsPathVariableIsUnset"] = out["readings"]["path"] == ""
    # `src/bin/pkg.mjs` installs under `<home>/usr`, which is this system's `/usr/local` by that
    # file's own words — and on a fresh volume that directory does not exist, so the FIRST entry of
    # the shell's search path names nothing. The seeded `bin` beside it is deliberately NOT on it.
    c["theInstallPrefixDoesNotExistYet"] = "usr" not in session
    c["thePkgDatabaseDirectoryDoesNotExistYet"] = "var" not in session

    # S3. XDG. The home holds the base directories the spec names, so a reader's settings have
    # somewhere to go that is not a dotfile at the top of the home — which is the pollution the
    # specification was written to stop (<http://specifications.freedesktop.org/basedir/latest/>).
    #
    # THE NAME IS READ OUT OF `src/libos/std.mjs` AND NEVER WRITTEN HERE, which is
    # `bench/m19-advance/probe.py`'s discipline for the font pair and is the whole gate on a pair of
    # constants the product cannot compare for itself: `HOME_DIRS` in `src/kernel/seed.mjs` CREATES
    # these and `CONFIG_HOME_REL` in `src/libos/std.mjs` is what a program WRITES under, and a
    # process may not import kernel code. A string comparison between the two would pass for a
    # directory that is named right and is not there; this fails.
    config_rel = _const_in("src/libos/std.mjs", "CONFIG_HOME_REL")
    out["readings"]["configRel"] = config_rel
    c["theHomesConfigDirectoryIsTheOneStdNames"] = bool(config_rel) and config_rel in session
    # AND `.local` HOLDS THE SPEC'S TWO DEFAULTS AND NOTHING ELSE. `$XDG_DATA_HOME` is
    # `$HOME/.local/share` and `$XDG_STATE_HOME` is `$HOME/.local/state`; `.local` itself is the
    # parent they share and the spec gives it no meaning, which is why it has no row in `HOME_DIRS`
    # and is created only as those two's ancestor.
    c["theLocalDirectoryHoldsTheSpecsTwoDefaults"] = names_of(tree, f"{home}/.local") == [
        "share", "state"]

    # SEVEN mounts on the product URL. `/bench` is the one this probe went looking for the
    # mountpoint of; `/etc` is S1's, and it is a mount rather than a directory on the writable root
    # because its two files are PROVIDER-SERVED — a writable `/etc` would need them copied into the
    # volume at boot, which is a second seed with constraint 28's question asked again.
    c["theMountTableIsTheSevenProductRows"] = mounted == {
        "/", "/proc", "/dev", "/tmp", "/usr", "/etc", "/bench"}

    present = set(tree)
    for path, what, src, verdict in SPEC:
        there = path in present or (path == "/home/nchafy" and home in present)
        out["verdicts"].append({
            "path": path, "spec": what, "source": SPEC_SOURCES[src],
            "declared": verdict, "present": there,
            "agrees": (verdict == "absent") != there,
        })
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--control", action="append", choices=CONTROLS, default=[])
    ap.add_argument("--prove-failure", action="store_true")
    ap.add_argument("--json", help="also write the whole reading here")
    args = ap.parse_args(argv)

    names = tuple(CONTROLS) if args.prove_failure else tuple(dict.fromkeys(args.control))
    out = run(args.headed, names)

    r = out["readings"]
    print(f"phase    {r.get('phase')!r}  dirs walked {r.get('dirCount')}")
    if r.get("why"):
        print(f"REFUSED  {r['why']}")
        return 1
    print(f"HOME     {r.get('home')!r}")
    print(f"PATH     {r.get('path')!r}")
    print(f"pwd      {r.get('pwd')!r}")
    print(f"mounts   {r.get('mountedAt')}")
    print(f"/        {r.get('rootNames')}")
    print(f"/usr     {r.get('baseDirs')}")
    print(f"/usr/share {r.get('shareNames')}")
    print(f"~        {r.get('sessionNames')}")
    if out.get("served"):
        print(f"served patched: {', '.join(out['served'])}")

    print("\nTHE WHOLE TREE, one line per directory:")
    for path in sorted(out["tree"]):
        row = out["tree"][path]
        if row["error"]:
            print(f"  {path:<34} {row['error']}")
            continue
        kids = ", ".join(
            e["name"] + ("/" if e["mode"].startswith("d") else "@" if e["mode"].startswith("l")
                         else "")
            for e in row["entries"])
        print(f"  {path:<34} {len(row['entries']):>3}  {kids}")

    print("\nVERDICT PER DIRECTORY (declared against the spec table, measured for presence):")
    for v in out["verdicts"]:
        mark = "ok " if v["agrees"] else "!! "
        print(f"  [{mark}] {v['path']:<16} {v['declared']:<10} "
              f"{'present' if v['present'] else 'absent ':<8} {v['spec']}")

    print("")
    failed = {k for k, ok in out["clauses"].items() if not ok}
    for clause, ok in out["clauses"].items():
        print(f"  [{'ok ' if ok else 'BAD'}] {clause}")
    print(f"\n{len(out['clauses']) - len(failed)} of {len(out['clauses'])} clause(s) ok")

    if args.json:
        pathlib.Path(args.json).write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
        print(f"wrote {args.json}")

    if not names:
        return 1 if failed else 0
    want: set[str] = set()
    for n in names:
        want |= MOVES[n]
    if failed != want:
        print(f"CONTROL DID NOT MOVE WHAT IT DECLARES.\n  declared: {sorted(want)}"
              f"\n  moved:    {sorted(failed)}")
        return 4
    print(f"the control moved exactly what it declares: {sorted(want)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
