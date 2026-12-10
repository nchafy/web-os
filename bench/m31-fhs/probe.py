#!/usr/bin/env python3
"""WHAT SHAPE IS THIS FILESYSTEM, AND WHAT WOULD FHS CALL EACH DIRECTORY IN IT?

THE MEASUREMENT THAT COMES BEFORE THE CONSOLIDATION. The owner asked to "walk the entire file
system and consolidate everything down to what a basic linux file system is shaped like", and this
project's own rule is that a deduplication is SURVEYED before it is designed: `bench/m25-grid/` ran
before any source file was touched and found that the two icon grids disagreed on four axes nobody
could see from either file alone, one of them a live defect and one pair not a duplication at all
(constraint 320). A consolidation designed from a READING of the tree rather than a measurement of
it would reverse decisions that have recorded, measured reasons.

SO THIS PROBE ONLY LOOKS. It walks the whole guest filesystem at a REAL PROMPT on the BARE URL —
`ls -la` per directory, breadth first, through the same syscalls a reader's shell makes — and
prints the tree, the mount table, `$HOME`, `$PATH`, and a verdict per directory against a declared
spec table. It edits nothing and it recommends nothing: the recommendation is prose, and prose that
disagrees with this output is wrong.

WHY A DRIVEN WALK AND NOT A READ OF `USR_ENTRIES`. The manifest is what the base PROMISES; the tree
is what a reader GETS. Three of the directories this survey is about exist only because something
COPIED them — `src/kernel/seed.mjs` copies the whole base into `/home/nchafy` once (D40) — and the
copy is invisible from any source file. A survey of the manifest would not have found that a
reader's home holds `bin/ doc/ icons/ include/ lib/ share/ skel/`, which is the shape the owner is
reacting to.

WHAT THE CONTROLS MOVE, DECLARED HERE AND SCORED BY THE RUN (`docs/PRACTICES.md` P3). Neither is a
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

  --prove-failure  both at once; the run MUST report the union of the two declared sets.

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
     "debian-policy-skel", "misplaced"),
    ("/etc", "FHS required: host-specific system configuration", "hier7", "absent"),
    ("/var", "FHS required: variable data", "hier7", "absent"),
    ("/usr/local", "FHS: for locally installed software, not /usr", "fhs23", "absent"),
    ("/opt", "FHS required: add-on application packages", "fhs23", "absent"),
)

#: THE PATCHES EACH CONTROL SERVES. `(relative path, find, replace)`, applied to ONE text per file
#: so two controls touching one file cannot silently replace each other — `bench/m26-desktop/`'s
#: rule. A missing anchor is a STALE RIG and raises rather than quietly serving the tree unpatched.
PATCHES: dict[str, tuple[str, str, str]] = {
    "no-bench-mountpoint": (
        "src/kernel/kernel.mjs",
        'for (const where of ["/proc", "/dev", "/tmp", "/usr", "/bench"]) {',
        'for (const where of ["/proc", "/dev", "/tmp", "/usr"]) {',
    ),
    "doc-under-share": (
        "src/kernel/providerfs.mjs",
        'Object.freeze({ name: "doc/editor.txt", path: "src/doc/editor.txt", mode: DATA_MODE }),',
        'Object.freeze({ name: "share/doc/editor.txt", path: "src/doc/editor.txt",'
        " mode: DATA_MODE }),",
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
        "theRootHoldsTheSixKnownNames",
        "benchIsMountedAndListedOnTheProductUrl",
    },
    "doc-under-share": {
        "theBaseHoldsSevenTopLevelDirectories",
        "theBaseHoldsADocDirectory",
        "theSessionCopyHoldsADocDirectory",
        "theShareListingIsTheFourKnownNames",
        # The pairing clause goes with them and is not a surprise: it asserts the base HAS a `doc`
        # and that the copy matches it, and in this world neither directory exists. Declared rather
        # than loosened — a clause rewritten to survive its own control stops measuring.
        "theSeededDocIsTheSameListingAsTheBases",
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
            out["tree"] = walk(page, tuple(dict.fromkeys(seeds)))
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
    c["theRootHoldsTheSixKnownNames"] = root == ["bench", "dev", "home", "proc", "tmp", "usr"]
    c["benchIsMountedAndListedOnTheProductUrl"] = "bench" in root and "/bench" in mounted
    # THE POSITIVE CONTROL FOR THE ONE ABOVE: the mount is a row in the mount table and the
    # mountpoint is a directory on the root volume, and they are TWO facts. `no-bench-mountpoint`
    # takes the directory away and this clause must stay green, which is what says the reading is
    # about what a reader SEES and not about whether the tree resolves.
    c["theBenchMountServesFourProgramDirectories"] = names_of(tree, "/bench") == [
        "m4-fs", "m4b-fs", "m5-sh", "m6-realm"]
    c["theRootHoldsNoEtc"] = "etc" not in root
    c["theRootHoldsNoVar"] = "var" not in root
    c["theRootHoldsNoOpt"] = "opt" not in root

    # THE BASE. Seven top-level directories, three of which the base's own comments record as
    # departures from a spec's PLACE while keeping its NAME.
    c["theBaseHoldsSevenTopLevelDirectories"] = base == [
        "bin", "doc", "icons", "include", "lib", "share", "skel"]
    c["theBaseHoldsADocDirectory"] = "doc" in base
    c["theBaseHoldsAnIconsDirectory"] = "icons" in base
    c["theBaseHoldsASkelDirectory"] = "skel" in base
    c["theShareListingIsTheFourKnownNames"] = out["readings"]["shareNames"] == [
        "archives", "logo.png", "logo.rgba", "readme.txt"]

    # THE SESSION TREE. D40's writable copy, and the shape this survey is about: every directory of
    # the base, plus exactly one thing a reader would recognise as theirs.
    c["theSessionTreeHoldsEveryBaseDirectory"] = bool(base) and set(base) <= set(session)
    c["theSessionCopyHoldsADocDirectory"] = "doc" in session
    c["theOnlySessionNameThatIsNotTheBasesIsDesktop"] = (
        sorted(set(session) - set(base)) == ["Desktop"])
    c["theHomeIsUnderSlashHome"] = home.startswith("/home/")
    # THE COPY IS BYTE-FOR-BYTE THE SAME SET OF NAMES, which is the fact the consolidation question
    # turns on and the one no source file states: `/usr/bin` and `~/bin` are the same programs, and
    # `src/bin/sh.mjs:34` leaves the second off `PATH` on purpose.
    c["theSeededBinIsTheSameListingAsTheBases"] = (
        bool(names_of(tree, "/usr/bin"))
        and names_of(tree, "/usr/bin") == names_of(tree, f"{home}/bin"))
    c["theSeededDocIsTheSameListingAsTheBases"] = (
        bool(names_of(tree, "/usr/doc"))
        and names_of(tree, "/usr/doc") == names_of(tree, f"{home}/doc"))
    c["theSeededIconsAreTheSameListingAsTheBases"] = (
        bool(names_of(tree, "/usr/icons"))
        and names_of(tree, "/usr/icons") == names_of(tree, f"{home}/icons"))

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

    # XDG. Nothing in the home is an XDG base directory, so a reader's settings have nowhere the
    # spec names to go — `.taskbar-pins` is a bare dotfile at the top of the home.
    c["noXdgBaseDirectoryExistsInTheHome"] = not (
        {".config", ".cache", ".local"} & set(session))

    # SIX mounts on the product URL, and the sixth is the one this probe went looking for the
    # mountpoint of: the root, `/proc`, `/dev`, `/tmp`, `/usr`, `/bench`.
    c["theMountTableIsTheSixProductRows"] = mounted == {
        "/", "/proc", "/dev", "/tmp", "/usr", "/bench"}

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
