#!/usr/bin/env python3
"""IS THE OLD SESSION TREE REPORTED, AND CAN IT BE CONSOLIDATED WITHOUT DESTROYING ANYTHING?

EVERY REFUSAL IS ASSERTED BY ERRNO NAME. The numbers here are WASI preview1's and not Linux's —
`EEXIST` is 20 — so a clause written against a remembered number fails over a correct refusal
(constraint 306). `oldhome` prints the name through `std.errnoName` and this reads the name.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve()
REPO = HERE.parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import cdp  # noqa: E402


def _load_m26():
    """`bench/m26-desktop/probe.py` as a module, by PATH and never by name.

    `sys.path[0]` is this file's own directory when this is run as a script, and that directory also
    holds a `probe.py` — so a plain `import probe` would import THIS file under a second name.
    """
    path = REPO / "bench" / "m26-desktop" / "probe.py"
    if not path.exists():
        raise SystemExit(
            f"bench/legacy-home/probe.py is STALE AS A RIG: {path} is gone, and this file imports "
            "its server, its prompt focus and its `typed` rather than carrying copies.")
    spec = importlib.util.spec_from_file_location("m26_desktop_probe", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


M26 = _load_m26()
serve_repo = M26.serve_repo
focus_prompt = M26.focus_prompt
typed = M26.typed
settle = M26.settle
SCREEN = M26.SCREEN
VIEW_W = M26.VIEW_W
VIEW_H = M26.VIEW_H

LOG = r"""(() => {
  const el = document.getElementById('log')
  return el ? el.textContent : ''
})()"""

SEED = r"""(() => {
  const s = globalThis.INDEX && globalThis.INDEX.seed
  if (!s) return { error: 'the page published no seed state' }
  const l = s.legacy || null
  return {
    home: String(s.home || ''),
    legacyHome: String(s.legacyHome || ''),
    legacyDrift: s.legacyDrift === true,
    legacyWhy: String(s.legacyWhy || ''),
    present: Boolean(l && l.present),
    dir: String((l && l.dir) || ''),
    entries: l ? (l.entries | 0) : -1,
    names: (l && l.names) || [],
    why: String((l && l.why) || ''),
    notes: (globalThis.INDEX.notes || []).map(String),
  }
})()"""

PATCHES: dict[str, tuple[tuple[str, str, str], ...]] = {
    "legacy-unseen": ((
        "src/kernel/kernel.mjs",
        "        legacyReport = legacyTree({ store: STORE });",
        "        legacyReport = legacyTree({ store: null });",
    ),),
    "silent-notice": ((
        "www/shell.mjs",
        "    say(`LEGACY: ${legacyWhy}`);",
        "    void legacyWhy;",
    ),),
    "notice-always": ((
        "www/shell.mjs",
        "  if (!legacy || legacy.present !== true) return \"\";",
        "  if (!legacy) return \"\";",
    ),),
    "merge-clobbers": (
        (
            "src/bin/oldhome.mjs",
            "      verb: REFUSE,\n",
            "      verb: isDirStat(st) ? REFUSE : MOVE,\n",
        ),
        (
            "src/bin/oldhome.mjs",
            "    const now = env.fs.lstat(row.to);",
            "    const now = -ENOENT;",
        ),
    ),
    "merge-stops": ((
        "src/bin/oldhome.mjs",
        "        : `${dst} is already there`,\n    });\n  }\n  return 0;",
        "        : `${dst} is already there`,\n    });\n    return 0;\n  }\n  return 0;",
    ),),
    "cleanup-unguarded": ((
        "src/bin/oldhome.mjs",
        "    const r = env.fs.rmdir(dir);",
        "    const left = env.std.listDir(env, dir);\n"
        "    if (Array.isArray(left)) for (const row of left) env.fs.unlink(`${dir}/${row.name}`);\n"
        "    const r = env.fs.rmdir(dir);",
    ),),
}

MOVES: dict[str, set[str]] = {
    "legacy-unseen": {
        "theBootNoticeNamesTheLegacyTree", "theNoticeCountsItsEntries",
        "theNoticeNamesWhatIsInIt", "theKernelReportedTheTree",
        "theSilenceIsAnAbsenceAndNotAnUnreadVolume",
    },
    "silent-notice": {
        "theBootNoticeNamesTheLegacyTree", "theNoticeCountsItsEntries",
        "theNoticeNamesWhatIsInIt",
    },
    "notice-always": {
        "theNoticeIsSilentWithNoLegacyTree", "theNoticeIsSilentAgainAfterTheMerge",
    },
    "merge-clobbers": {
        "theCollisionWasRefusedByName", "theReadersBytesSurvived", "theOriginalSurvivedToo",
        "theRefusalDidNotStopTheRest", "theTreeWasKeptWhileItHeldARefusedFile",
    },
    "merge-stops": {
        "theUniqueFileMoved", "theRefusalDidNotStopTheRest", "theColliderIsPlannedFirst",
    },
    "cleanup-unguarded": {
        "theOriginalSurvivedToo", "theTreeWasKeptWhileItHeldARefusedFile",
    },
}

ALL_CONTROLS = tuple(sorted(MOVES))

#: How long the bare URL gets to reach `phase: live`. A FRESH volume is seeded inside the first of
#: these loads (131-164 ms measured, `bench/m19a-seed/probe.py`) and three programs are staged; 120 s
#: is the same ceiling `bench/m26-desktop/probe.py` uses on the same page.
LIVE_TIMEOUT_S = 120.0


def served_tree(names: tuple[str, ...]) -> dict[str, bytes]:
    """Every path this run answers from memory, for the controls in `names`.

    THE EDITS COMPOSE OVER ONE TEXT PER FILE, because `merge-clobbers` lands twice in the same file
    and serving it twice would mean the second edit silently replaced the first.
    """
    texts: dict[str, str] = {}
    for name in names:
        for rel, find, replace in PATCHES[name]:
            text = texts.get(rel)
            if text is None:
                text = (REPO / rel).read_text()
            if find not in text:
                raise SystemExit(
                    f"bench/legacy-home/probe.py is STALE AS A RIG: {rel} no longer contains\n"
                    f"  {find!r}\n"
                    f"so --control {name} cannot be served. Fix the anchor rather than dropping "
                    "the clause.")
            texts[rel] = text.replace(find, replace, 1)
    return {f"/{rel}": text.encode() for rel, text in texts.items()}


def live(page, out: dict, which: str) -> bool:
    """Navigate nothing — wait for the document already loading to reach `phase: live`."""
    deadline = time.time() + LIVE_TIMEOUT_S
    phase = ""
    while time.time() < deadline:
        st = page.evaluate(
            "(() => ({ phase: String((globalThis.INDEX||{}).phase||''),"
            " state: String((globalThis.INDEX||{}).state||'') }))()") or {}
        phase = st.get("phase") or ""
        if phase == "live":
            break
        time.sleep(0.5)
    out["readings"][f"phase{which}"] = phase
    if phase != "live":
        out["fatal"] = f"load {which}: the bare URL never reached phase 'live' (phase={phase!r})"
        return False
    settle(page, 1200)
    return True


def said_legacy(log: str) -> list[str]:
    """Every `LEGACY:` line the page printed. The said channel, which is what a reader meets."""
    return [ln.strip() for ln in log.splitlines() if ln.strip().startswith("LEGACY:")]


def run(headed: bool, names: tuple[str, ...]) -> dict:
    override = served_tree(names)
    httpd, port = serve_repo(override)
    out: dict = {"controls": list(names), "served": sorted(override),
                 "clauses": {}, "readings": {}}
    args = () if headed else ("--headless=new",)
    url = f"http://127.0.0.1:{port}/www/"
    tag = f"{int(time.time()) % 100000}"
    both = f"legacy-both-{tag}.txt"
    uniq = f"legacy-uniq-{tag}.txt"
    try:
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=2, mobile=False)

            # ---- LOAD 1: A VOLUME WITH NO `/Users` ----------------------------------------
            page.navigate(url)
            if not live(page, out, "1"):
                return out
            seed1 = page.evaluate(SEED) or {}
            log1 = page.evaluate(LOG) or ""
            out["readings"]["seed1"] = seed1
            out["readings"]["said1"] = said_legacy(log1)
            if seed1.get("error"):
                out["fatal"] = f"load 1: {seed1['error']}"
                return out
            home = seed1.get("home") or ""
            legacy = seed1.get("legacyHome") or ""
            if not home or not legacy:
                out["fatal"] = ("the page published no home or no legacy path "
                                f"(home={home!r}, legacy={legacy!r}), so no path here can be built "
                                "without restating a constant")
                return out
            out["clauses"]["theNoticeIsSilentWithNoLegacyTree"] = (
                not out["readings"]["said1"]
                and not [n for n in (seed1.get("notes") or []) if n.startswith("legacy:")])
            out["clauses"]["theSilenceIsAnAbsenceAndNotAnUnreadVolume"] = (
                seed1.get("present") is False and seed1.get("why") == "")

            # ---- STAGE A REAL LEGACY TREE AT A REAL PROMPT --------------------------------
            at = focus_prompt(page)
            if at.get("error"):
                out["fatal"] = f"the prompt could not be focused: {at['error']}"
                return out
            staged = {}
            staged["mkdir"] = " ".join((typed(page, f"mkdir -p {legacy}") or "").split())
            # `-n` SO THERE IS NO TRAILING NEWLINE, which is what lets the bytes be compared exactly
            # rather than stripped — and the whole collision clause is a comparison of bytes.
            staged["old"] = " ".join(
                (typed(page, f"echo -n old-bytes > {legacy}/{both}") or "").split())
            staged["mine"] = " ".join(
                (typed(page, f"echo -n mine-bytes > {home}/{both}") or "").split())
            staged["uniq"] = " ".join(
                (typed(page, f"echo -n uniq-bytes > {legacy}/{uniq}") or "").split())
            staged["ls"] = " ".join((typed(page, f"ls {legacy}") or "").split())
            out["readings"]["staged"] = staged
            if both not in staged["ls"] or uniq not in staged["ls"]:
                out["fatal"] = ("the legacy tree could not be staged at the prompt: "
                                f"`ls {legacy}` said {staged['ls']!r}")
                return out

            # ---- LOAD 2: THE NOTICE, AND THEN THE COMMAND ---------------------------------
            page.navigate(url)
            if not live(page, out, "2"):
                return out
            seed2 = page.evaluate(SEED) or {}
            log2 = page.evaluate(LOG) or ""
            said2 = said_legacy(log2)
            out["readings"]["seed2"] = seed2
            out["readings"]["said2"] = said2
            one = " ".join(said2)
            out["clauses"]["theBootNoticeNamesTheLegacyTree"] = (
                f"{legacy} is still on this volume" in one and "Run `oldhome`" in one)
            out["clauses"]["theNoticeCountsItsEntries"] = "2 entries" in one
            out["clauses"]["theNoticeNamesWhatIsInIt"] = both in one and uniq in one
            out["clauses"]["theKernelReportedTheTree"] = (
                seed2.get("present") is True
                and seed2.get("entries") == 2
                and sorted(seed2.get("names") or []) == sorted([both, uniq])
                and seed2.get("legacyDrift") is False)

            at = focus_prompt(page)
            if at.get("error"):
                out["fatal"] = f"load 2: the prompt could not be focused: {at['error']}"
                return out
            report = typed(page, "oldhome", want=10.0) or ""
            out["readings"]["report"] = " ".join(report.split())
            after_report = " ".join((typed(page, f"cat {home}/{uniq}") or "").split())
            out["readings"]["afterReport"] = after_report
            out["clauses"]["theReportMovedNothing"] = "ENOENT" in after_report
            # THE PLAN'S ORDER, which `--control merge-stops` rests on: the collider is reached
            # first, so a walk that returns at a collision never reaches the file that would move.
            # The walk SORTS its names, so this is by construction — asserted anyway, because a
            # control whose precondition is a comment is a control that can go vacuous in silence.
            refuse_at = report.find(both)
            move_at = report.find(uniq)
            out["readings"]["planOrder"] = {"collider": refuse_at, "mover": move_at}
            out["clauses"]["theColliderIsPlannedFirst"] = (
                refuse_at >= 0 and move_at >= 0 and refuse_at < move_at)

            merged = typed(page, "oldhome --merge", want=15.0) or ""
            out["readings"]["merge"] = " ".join(merged.split())
            reads = {}
            for label, path in (("movedTo", f"{home}/{uniq}"),
                                ("readersFile", f"{home}/{both}"),
                                ("originalLeft", f"{legacy}/{both}"),
                                ("movedFrom", f"{legacy}/{uniq}")):
                reads[label] = " ".join((typed(page, f"cat {path}") or "").split())
            reads["lsRoot"] = " ".join((typed(page, "ls /") or "").split())
            reads["lsLegacy"] = " ".join((typed(page, f"ls {legacy}") or "").split())
            out["readings"]["afterMerge"] = reads
            out["clauses"]["theUniqueFileMoved"] = (
                "uniq-bytes" in reads["movedTo"] and "ENOENT" in reads["movedFrom"])
            # BY NAME AND NOT BY NUMBER: `EEXIST` is 20 in this ABI and not Linux's 17, so a clause
            # written against a remembered number fails over a correct refusal (constraint 306).
            out["clauses"]["theCollisionWasRefusedByName"] = (
                "EEXIST" in merged and f"{home}/{both}" in merged)
            out["clauses"]["theReadersBytesSurvived"] = "mine-bytes" in reads["readersFile"]
            out["clauses"]["theOriginalSurvivedToo"] = "old-bytes" in reads["originalLeft"]
            out["clauses"]["theRefusalDidNotStopTheRest"] = (
                "EEXIST" in merged and "uniq-bytes" in reads["movedTo"])
            # THE HUSK IS KEPT WHILE IT HOLDS WHAT WAS REFUSED. `rmdir` is the only guard and it
            # answers ENOTEMPTY; a recursive delete here would destroy what the run had just
            # refused to overwrite.
            out["clauses"]["theTreeWasKeptWhileItHeldARefusedFile"] = (
                both in reads["lsLegacy"] and "Users" in reads["lsRoot"])

            # ---- AND THEN THE READER MOVES THE REFUSED ONE BY HAND ------------------------
            second = {}
            second["rm"] = " ".join((typed(page, f"rm {legacy}/{both}") or "").split())
            second["merge"] = " ".join((typed(page, "oldhome --merge", want=15.0) or "").split())
            second["lsRoot"] = " ".join((typed(page, "ls /") or "").split())
            out["readings"]["second"] = second
            out["clauses"]["theEmptiedTreeIsRemoved"] = "Users" not in second["lsRoot"]

            # ---- LOAD 3: THE SILENCE, EARNED ----------------------------------------------
            page.navigate(url)
            if not live(page, out, "3"):
                return out
            seed3 = page.evaluate(SEED) or {}
            log3 = page.evaluate(LOG) or ""
            out["readings"]["seed3"] = seed3
            out["readings"]["said3"] = said_legacy(log3)
            out["clauses"]["theNoticeIsSilentAgainAfterTheMerge"] = (
                not out["readings"]["said3"] and seed3.get("present") is False)
            at = focus_prompt(page)
            if not at.get("error"):
                out["readings"]["cleanup"] = " ".join(
                    (typed(page, f"rm -f {home}/{both} {home}/{uniq}") or "").split())
    finally:
        httpd.shutdown()
    return out


def report(out: dict, names: tuple[str, ...]) -> tuple[int, set[str]]:
    """Print one run and return `(exit code, the clauses that failed)`."""
    print(f"url      /www/  (the BARE URL, which is the product — constraint 283)")
    print(f"control  {', '.join(names) or 'none'}")
    if out.get("fatal"):
        print(f"\nCANNOT MEASURE: {out['fatal']}")
        print(json.dumps(out["readings"], indent=2)[:3000])
        return 3, set()
    r = out["readings"]
    print(f"load 1   legacy={json.dumps(r['seed1'].get('present'))} "
          f"why={r['seed1'].get('why')!r}  said={r['said1']}")
    print(f"staged   {json.dumps(r.get('staged'))}")
    print(f"load 2   said={r['said2']}")
    fields = ("present", "entries", "names", "legacyDrift")
    print(f"         kernel={json.dumps({k: r['seed2'].get(k) for k in fields})}")
    print(f"report   {r.get('report', '')[:400]}")
    print(f"merge    {r.get('merge', '')[:500]}")
    print(f"         {json.dumps(r.get('afterMerge'))}")
    print(f"again    {json.dumps(r.get('second'))}")
    print(f"load 3   said={r.get('said3')}  legacy={json.dumps(r.get('seed3', {}).get('present'))}")
    if out.get("served"):
        print(f"served patched: {', '.join(out['served'])}")
    print("")
    failed = set()
    for clause, ok in out["clauses"].items():
        print(f"  [{'ok ' if ok else 'BAD'}] {clause}")
        if not ok:
            failed.add(clause)
    print(f"\n{len(out['clauses']) - len(failed)} of {len(out['clauses'])} clause(s) ok")
    return (1 if failed else 0), failed


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0],
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--control", action="append", default=[], choices=ALL_CONTROLS,
                   help="serve a patched copy of the tree; repeatable. WHAT EACH MOVES is `MOVES` "
                        "at the top of this file, and the docstring says why")
    ap.add_argument("--prove-failure", action="store_true",
                    help="every control, ONE AT A TIME; the run MUST report each one's own "
                         "failures. Exit 0 when the proof SUCCEEDED, which is scripts/check.py's "
                         "own convention")
    args = ap.parse_args(argv)

    if args.prove_failure:
        bad = []
        for name in ALL_CONTROLS:
            print(f"\n==== --control {name} " + "=" * 40)
            out = run(args.headed, (name,))
            code, failed = report(out, (name,))
            want = MOVES[name]
            if code == 3:
                bad.append((name, "CANNOT MEASURE"))
                continue
            if failed != want:
                print(f"CONTROL DID NOT MOVE WHAT IT DECLARES.\n  declared: {sorted(want)}"
                      f"\n  moved:    {sorted(failed)}")
                bad.append((name, f"moved {sorted(failed)}"))
                continue
            print(f"the control moved exactly what it declares: {sorted(want)}")
        print("\n==== verdict " + "=" * 47)
        for name, why in bad:
            print(f"  [BAD] {name}: {why}")
        if bad:
            return 4
        print(f"  all {len(ALL_CONTROLS)} controls moved exactly what they declare")
        return 0

    names = tuple(sorted(set(args.control)))
    if len(names) > 1:
        raise SystemExit(
            "--control takes ONE world per run here: two of these controls write over each other's "
            "reading. Use --prove-failure to score every control, one at a time.")
    out = run(args.headed, names)
    code, failed = report(out, names)
    if code == 3 or not names:
        return code
    want = MOVES[names[0]]
    if failed != want:
        print(f"CONTROL DID NOT MOVE WHAT IT DECLARES.\n  declared: {sorted(want)}"
              f"\n  moved:    {sorted(failed)}")
        return 4
    print(f"the control moved exactly what it declares: {sorted(want)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
