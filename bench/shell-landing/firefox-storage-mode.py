#!/usr/bin/env python3
"""WHICH FIREFOX STORAGE MODE REFUSES THE OPFS SYNC ACCESS HANDLE, AND DOES A READER IN THAT MODE
STILL GET A DESKTOP?

    python3 bench/shell-landing/firefox-storage-mode.py
    python3 bench/shell-landing/firefox-storage-mode.py --url https://nickchafy.com/
    python3 bench/shell-landing/firefox-storage-mode.py --prove-failure
    python3 bench/shell-landing/firefox-storage-mode.py --control ram-forced

TWO QUESTIONS, AND THE SECOND IS THE ONE THAT MATTERS TO A READER. The first is the diagnosis
(constraint 363): which browser state produces the reported row. The second is the fix (constraint
364): the kernel probes the handle itself and falls back to `src/kernel/ramdisk.mjs`, so a mode that
refuses storage must still reach `state: done` with real windows — and must reach it ON THE RAMDISK,
which is a separate clause because a desktop on OPFS would satisfy the first one while proving
nothing about the fallback.

MEASURED 2026-12-12, FIREFOX 156, THIS TREE: default and clear-on-shutdown get the handle and run
on `store: 'opfs'`; `browser.privatebrowsing.autostart` and `network.cookie.cookieBehavior = 2`
refuse it with `SecurityError` and run on `store: 'ram'`. Three windows in all four. 12 of 12.

IT EXISTS BECAUSE A READER REPORTED THE DEPLOYED SITE REFUSING TO BOOT IN FIREFOX — in a private
window AND in a normal one — with nine preflight rows present and exactly one missing:

    OPFS sync handle    MISSING    SecurityError

`bench/shell-landing/firefox-preflight.py --url https://nickchafy.com/` scores 7 of 7 against the
same deployment on a THROWAWAY profile, so the page, the headers and the build are not the cause and
the browser's own storage state is. That probe answers "did the capability worker run" (constraint
348); this one answers "under which browser state does the handle it probes get refused", which is a
different question and needs a differently configured browser rather than a differently patched page.

ONE PROFILE PER MODE, each a `user.js` on a throwaway profile. `scripts/bidi.py` grew a `prefs`
argument for this: a storage mode is not reachable from a page, a query parameter or a served
fixture, so a page-side control could not produce the reader's world at all.

THE BASELINE IS THE POSITIVE CONTROL AND IT RUNS EVERY TIME. A rig in which no mode produced a
handle would report every mode as the cause; the default-profile row is what separates "this mode
refuses it" from "this machine cannot do it". It carries the device's positive control too: with
the fallback in place, a machine that could never get a handle would come up on the ramdisk in all
four modes and every "still got a desktop" clause would pass having measured nothing.

WHAT THIS DOES NOT ESTABLISH: which of the refusing modes the reader is actually in. Several Firefox
settings land in the same storage mode — "Never remember history" sets
`browser.privatebrowsing.autostart`, and so does choosing permanent private browsing — so the
measurement names the MECHANISM and the settings that reach it, not the one the reader picked.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import bidi   # noqa: E402
import serve  # noqa: E402

PAGE = "www/index.html"

#: THE MODES, as (label, prefs, what a reader would have clicked). `None` prefs is the baseline.
#: Each is a real setting in Firefox's own Settings pane, not an internal knob: a mode only earns a
#: row here if a reader could be in it without knowing what a pref is.
MODES: tuple[tuple[str, dict[str, object], str], ...] = (
    ("default-profile", {},
     "a throwaway profile with nothing changed — the positive control"),
    ("permanent-private", {"browser.privatebrowsing.autostart": True},
     "Settings > Privacy > History > 'Never remember history', which puts EVERY window in private "
     "browsing — the one setting that makes a normal window behave like a private one, which is "
     "what the reader reported"),
    ("reject-all-cookies", {"network.cookie.cookieBehavior": 2},
     "Settings > Privacy > Enhanced Tracking Protection > Custom > Cookies: 'All cookies'"),
    ("clear-on-shutdown", {"privacy.sanitize.sanitizeOnShutdown": True,
                           "privacy.clearOnShutdown_v2.cookiesAndStorage": True},
     "Settings > Privacy > 'Delete cookies and site data when Firefox is closed'"),
)

#: The row the reader's report named, and the detail cell beside it — which is where the page puts
#: the exception. Reading the DETAIL and not only `MISSING` is the point: `SecurityError` is the
#: whole content of the reader's bug report.
STATE = r"""JSON.stringify((() => {
  const rows = [...document.querySelectorAll('#checks tr')]
    .map((tr) => [...tr.cells].map((c) => (c.textContent || '').trim()))
    .filter((r) => r.length >= 2)
  const by = {}
  for (const r of rows) by[r[0]] = { value: r[1], why: (r[2] || '').slice(0, 400) }
  const r = globalThis.INDEX || {}
  return {
    preflight: document.documentElement.dataset.preflight || '',
    state: r.state || '',
    workerFault: typeof r.workerFault === 'string' ? r.workerFault : null,
    sync: by['OPFS sync handle'] || null,
    storageRefused: typeof r.storageRefused === 'string' ? r.storageRefused : null,
    store: (r.seed && r.seed.store) || null,
    ephemeral: r.ephemeral === true,
    storeWhy: (r.seed && r.seed.storeWhy) || '',
    windows: document.querySelectorAll('.window').length,
    why: typeof r.why === 'string' ? r.why.slice(0, 400) : '',
    isolated: by['worker is isolated'] || null,
    blocks: by['worker can block'] || null,
    opfs: by['OPFS'] || null,
    missing: rows.filter((x) => x[1] === 'MISSING').map((x) => x[0]),
    //: EVERY ROW THAT IS NOT `present`, AND `missing` CANNOT STAND IN FOR IT SINCE CONSTRAINT 364.
    //: An optional row renders `absent` and is excluded from `missing`, so a world that refused a
    //: SECOND optional capability would leave `missing` empty and a clause reading it green — the
    //: 'a mode that took several' world this probe exists to separate from the one that was filed.
    notPresent: rows.filter((x) => x[1] !== 'present').map((x) => x[0]),
  }
})())"""


def read_state(ff: bidi.Firefox, target: str, timeout: float = 45.0) -> dict:
    """Load and wait for a verdict. A read that never settles MUST say so, not return {}."""
    ff.navigate(target, wait="complete")
    deadline = time.time() + timeout
    last: dict = {}
    while time.time() < deadline:
        got = ff.evaluate(STATE)
        if isinstance(got, str):
            try:
                got = json.loads(got)
            except ValueError:
                got = {}
        if isinstance(got, dict) and got:
            last = got
            #: `preflight` IS NO LONGER THE END OF THE LOAD. Constraint 364 made the sync-handle
            #: row optional, so the verdict settles and the desktop then stages for seconds after
            #: it — and a read taken at `preflight` would score every mode as having no windows.
            #: TERMINAL AND NOT MERELY NON-EMPTY: `report.state` is initialised to 'starting' by
            #: the page's classic stub, which runs before the preflight table exists, so a test
            #: for truthiness returns on the first poll and reads an empty document. Measured —
            #: it scored `preflight=''` and `windows=0` in a world that boots.
            if got.get("state") in ("done", "aborted", "error"):
                return got
        time.sleep(0.2)
    last["readFailed"] = "no verdict within %.0fs" % timeout
    return last


#: THE NEGATIVE CONTROL, and it is pointed at the one thing a pref sweep cannot check about itself:
#: that the verdict is READ OFF THE PAGE and not inferred from the pref that was set. The worker's
#: own call is replaced by a throw of the SAME exception class, and the run uses the DEFAULT profile
#: — so a rig that was really reporting "I set a pref, therefore it refused" would call this world
#: `present` and score every clause green.
REFUSE_CONTROL = (
    PAGE,
    "        const h = await fh.createSyncAccessHandle()",
    "        const h = await (async () => { throw new DOMException("
    "'refused by control', 'SecurityError') })()",
)

#: THE OTHER CONTROL, AND IT IS A DIFFERENT SUBJECT: the KERNEL's own capability probe refuses, on
#: a DEFAULT profile, so RAM mode is exercised with no browser state involved. It is what separates
#: "a desktop came up in a mode that refuses storage" from "a desktop came up ON THE RAMDISK" —
#: a run of the pref modes alone cannot tell those apart on a machine where OPFS is simply absent.
RAM_CONTROL = (
    "src/kernel/ramdisk.mjs",
    'export async function syncHandleWorks(root, name = ".ramdisk-probe") {',
    'export async function syncHandleWorks(root, name = ".ramdisk-probe") {\n'
    '  if (true) return { ok: false, why: "forced by a control" };',
)

CONTROLS = {"refuse-page": REFUSE_CONTROL, "ram-forced": RAM_CONTROL}


def patched_tree(control: tuple[str, str, str], tag: str) -> pathlib.Path:
    """A COPY of the tree with one needle replaced. A needle that has moved is fatal: a control
    that patches nothing scores the healthy world as the fault world."""
    import shutil
    rel, needle, replacement = control
    tmp = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / ("webos-storage-mode-%s" % tag)
    if tmp.exists():
        shutil.rmtree(tmp)
    shutil.copytree(REPO, tmp, ignore=shutil.ignore_patterns(
        ".git", "node_modules", "build", ".venv", "__pycache__"))
    target = tmp / rel
    text = target.read_text()
    hits = text.count(needle)
    if hits != 1:
        shutil.rmtree(tmp, ignore_errors=True)
        raise SystemExit(
            "STALE AS A RIG: this control needs its needle exactly once in %s and found "
            "%d.\n  needle: %s" % (rel, hits, needle))
    target.write_text(text.replace(needle, replacement))
    return tmp


def run_mode(prefs: dict[str, object], *, url: str, headed: bool,
             root: pathlib.Path | None = None) -> dict:
    """One browser in one storage mode, one read."""
    if url:
        with bidi.Firefox(headless=not headed, prefs=prefs) as ff:
            return read_state(ff, url.rstrip("/"))
    cwd = os.getcwd()
    httpd = None
    try:
        os.chdir(root or REPO)
        httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
        port = httpd.server_address[1]
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        target = "http://127.0.0.1:%d/%s" % (port, PAGE)
        with bidi.Firefox(headless=not headed, prefs=prefs) as ff:
            return read_state(ff, target)
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        os.chdir(cwd)


def cell(row: dict | None) -> str:
    if not isinstance(row, dict):
        return "(no such row)"
    value = row.get("value") or ""
    why = (row.get("why") or "").strip()
    return value if not why else "%s — %s" % (value, why[:120])


#: WHAT EACH CONTROL OWES, AS DATA. A control is only worth running if it names the subset it
#: moves, so each row carries the clauses that MUST go red in its world and the ones that MUST stay
#: green beside them — a control satisfied by any failure verifies nothing. `None` means the clause
#: is not scored in that world, with the reason beside it in the clause's own text.
CONTROL_EXPECT: dict[str, dict[str, bool | None]] = {
    # The page's worker throws: the ROW must read `absent`, and nothing else may move. The device
    # is not scored — the kernel probes the handle itself and legitimately gets one here.
    "refuse-page": {"theRefusalWasSeen": True, "itVetoedNothing": True,
                    "theBootPROCEEDED": True, "theDesktopCameUpAnyway": True,
                    "theWorkerStillRan": True, "itRanOnTheRamdisk": None},
    # The kernel's probe refuses: the DEVICE must move and the page's own row must NOT, because
    # the two probes are independent and a page that reported `absent` here would mean the control
    # had reached further than it names.
    "ram-forced": {"theRefusalWasSeen": False, "itVetoedNothing": True,
                   "theBootPROCEEDED": True, "theDesktopCameUpAnyway": True,
                   "theWorkerStillRan": True, "itRanOnTheRamdisk": True},
}

#: WHICH ROWS EACH CONTROL MAY LEAVE NOT-`present`, as data. A control that reached a row it does
#: not name has done something its declaration does not cover, and `itVetoedNothing` reads this
#: rather than merely checking that nothing went MISSING.
CONTROL_TOUCHES = {
    # The page's own probe throws, so the row it feeds is the only one that moves.
    "refuse-page": ["OPFS sync handle"],
    # The KERNEL's probe is patched and the page's is untouched, so no row moves at all.
    "ram-forced": [],
}

#: What each control is FOR, printed with its run so a reader does not have to infer the subject.
CONTROL_PROVES = {
    "refuse-page": "the verdict is READ OFF THE PAGE and not inferred from the pref that was set",
    "ram-forced": "the desktop comes up ON THE RAMDISK, with no browser state involved (364)",
}


def run_control(name: str, *, headed: bool) -> int:
    """One control's world, scored against `CONTROL_EXPECT[name]`. Returns the number of clauses
    that did not land where the control says they must."""
    tree = patched_tree(CONTROLS[name], name)
    print("\n== control %s ==\n  proves: %s\n  tree: %s"
          % (name, CONTROL_PROVES[name], tree))
    st = run_mode({}, url="", headed=headed, root=tree)
    sync = (st.get("sync") or {}).get("value")
    got: dict[str, tuple[bool, str]] = {
        "theRefusalWasSeen": (
            sync == "absent",
            "OPFS sync handle is %r (a rig inferring from prefs would say 'present')" % sync),
        #: TWO TERMS, BECAUSE `missing == []` ALONE IS TRUE OF EVERY OPTIONAL ROW. The first says
        #: the control vetoed nothing; the second says it REACHED only the row it names. A clause
        #: on `missing` alone would be green in a world where the control had knocked out a second
        #: optional capability as collateral, which is the one thing a control must not do unseen.
        "itVetoedNothing": (
            (st.get("missing") or []) == []
            and (st.get("notPresent") or []) == CONTROL_TOUCHES[name],
            "MISSING: %s, not present: %s (want %s)"
            % (st.get("missing") or [], st.get("notPresent"), CONTROL_TOUCHES[name])),
        "theBootPROCEEDED": (
            st.get("preflight") == "ok",
            "dataset.preflight is %r. THE REGRESSION GATE for constraint 364: before it, this "
            "same world scored 'fail' and nothing started" % st.get("preflight")),
        "theDesktopCameUpAnyway": (
            st.get("state") == "done" and (st.get("windows") or 0) > 0,
            "state=%r windows=%s why=%r"
            % (st.get("state"), st.get("windows"), (st.get("why") or "")[:160])),
        "theWorkerStillRan": (
            st.get("workerFault") is None,
            "report.workerFault is %r — a fault here would mean the control broke the worker "
            "instead of the call" % st.get("workerFault")),
        "itRanOnTheRamdisk": (
            (st.get("store") or "") == "ram",
            "store=%r storeWhy=%r" % (st.get("store"), st.get("storeWhy"))),
    }
    expect = CONTROL_EXPECT[name]
    if sorted(expect) != sorted(got):
        raise SystemExit("STALE AS A RIG: control %r declares %s and the run scored %s"
                         % (name, sorted(expect), sorted(got)))
    bad = 0
    for tag in got:
        ok, why = got[tag]
        want = expect[tag]
        if want is None:
            print("  %-5s %-24s %s" % ("--", tag, "not scored here. " + why))
            continue
        landed = ok is want
        if not landed:
            bad += 1
        print("  %-5s %-24s %s%s" % ("ok" if landed else "FAIL", tag,
                                     "" if want else "[must be red] ", why))
    print("  %s" % ("the control moved exactly what it names" if not bad
                    else "THE RIG IS NOT TRUSTWORTHY: %d clause(s) did not land" % bad))
    return bad


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="", help="an origin to point at instead of a served tree")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--prove-failure", action="store_true",
                    help="run every control in CONTROLS, each on a DEFAULT profile against a "
                         "patched copy of the tree. Serves that copy, so no --url")
    ap.add_argument("--control", default="", choices=sorted(CONTROLS),
                    help="one control's world: refuse-page (the PAGE's worker throws "
                         "SecurityError — proves the verdict is read off the page and not "
                         "inferred from the pref that was set) or ram-forced (the KERNEL's probe "
                         "refuses — proves the desktop runs on the ramdisk)")
    args = ap.parse_args(argv)
    wanted = sorted(CONTROLS) if args.prove_failure else ([args.control] if args.control else [])
    if args.prove_failure and args.control:
        ap.error("--prove-failure runs every control; --control names one. Pass one or the other")
    if wanted and args.url:
        ap.error("a control patches the served tree, and a deployment cannot be patched; run it "
                 "against this tree")

    if wanted:
        bad = 0
        for name in wanted:
            bad += run_control(name, headed=args.headed)
        return 3 if bad else 0

    results: dict[str, dict] = {}
    print(args.url or "this tree")
    for label, prefs, clicked in MODES:
        st = run_mode(prefs, url=args.url, headed=args.headed)
        results[label] = st
        print("\n== %s ==" % label)
        print("  reader setting: %s" % clicked)
        print("  prefs: %s" % (prefs or "(none)"))
        print("  preflight=%r state=%r workerFault=%r"
              % (st.get("preflight"), st.get("state"), st.get("workerFault")))
        print("  OPFS (page)         %s" % cell(st.get("opfs")))
        print("  OPFS sync handle    %s" % cell(st.get("sync")))
        print("  worker is isolated  %s" % cell(st.get("isolated")))
        print("  worker can block    %s" % cell(st.get("blocks")))
        print("  MISSING: %s" % (st.get("missing") or []))
        print("  device: store=%r storeWhy=%r windows=%s"
              % (st.get("store"), st.get("storeWhy"), st.get("windows")))
        if st.get("readFailed"):
            print("  READ FAILED: %s" % st["readFailed"])

    base = results.get("default-profile") or {}
    base_sync = ((base.get("sync") or {}).get("value") or "")
    clauses: list[tuple[str, bool, str]] = [
        ("aDefaultProfileGetsTheHandle", base_sync == "present",
         "default-profile OPFS sync handle is %r" % base_sync),
    ]
    #: EVERY MODE MUST HAVE BEEN READ, AND AN UNREAD MODE IS NOT A CLEAN MODE. `read_state` marks
    #: `readFailed` when no verdict arrives, and printing that without scoring it let a run exit 0
    #: having silently not measured one of the four profiles — a harness must fail when it is not
    #: reading what it was pointed at, which is the rule this file's own subject is an instance of.
    unread = [label for label, _p, _c in MODES if (results.get(label) or {}).get("readFailed")]
    clauses.append((
        "everyModePublishedAVerdict", not unread,
        "modes that never settled: %s" % (unread or "none"),
    ))
    #: AND THE RIG REFUSES A SUBJECT IT CANNOT HOST, BEFORE SCORING THE DEVICE. A PUBLISHED build
    #: carries `www/buildconf.mjs` and so forces the ramdisk by construction (395), which makes
    #: `aDefaultProfileIsOnOpfs` — this file's own declared positive control — red for a reason that
    #: has nothing to do with a storage mode, while the two refusing-mode clauses below pass HAVING
    #: MEASURED NOTHING: `ram` is the answer in every profile there. That is the "positive control
    #: that reached nothing" species `CLAUDE.md` names, and it arrives through this file's own
    #: documented `--url` invocation. So it is a FATAL refusal and not a clause: a run that cannot
    #: reach the device it is about must say so rather than report a verdict about it.
    if (base.get("ephemeral") is True) or any(
            (results.get(label) or {}).get("ephemeral") is True for label, _p, _c in MODES):
        print("FATAL: this build forgets its volume by construction (report.ephemeral is true, "
              "constraint 395), so every profile reads store='ram' and the OPFS device this probe "
              "is about is unreachable. Point --url at a tree served by scripts/serve.py, where the "
              "generated www/buildconf.mjs is absent and the volume is durable.")
        return 3
    clauses.append((
        "aDefaultProfileIsOnOpfs", (base.get("store") or "") == "opfs",
        "default-profile store=%r — the POSITIVE CONTROL for the device: without it a machine that "
        "never gets a handle would report the fallback as working everywhere and prove nothing"
        % base.get("store"),
    ))
    #: THE READER'S WORLD, AND IT IS ONE ROW AND NOT TEN. A mode that refuses the handle must refuse
    #: EXACTLY that capability: the nine others were present in the report, and a mode that took
    #: several would be a different bug than the one filed.
    #: `absent` AND NOT `MISSING`, SINCE CONSTRAINT 364. The row still measures and still prints
    #: the exception; what changed is that it no longer vetoes the boot, so the page renders it the
    #: way it renders `backdrop-filter`. A clause left testing `MISSING` would go red over the fix
    #: — and one testing it the other way, `missing == []`, is true of every optional row and
    #: therefore asserts nothing. `notPresent` is what carries the claim.
    for label, _prefs, _clicked in MODES[1:]:
        st = results.get(label) or {}
        value = ((st.get("sync") or {}).get("value") or "")
        missing = st.get("missing") or []
        if value != "absent":
            continue
        tag = label.replace("-", "")
        clauses.append((
            "%sRefusedOnlyTheSyncHandle" % tag,
            (st.get("notPresent") or []) == ["OPFS sync handle"] and missing == [],
            "not present: %s (want exactly the sync handle), MISSING: %s, detail %r"
            % (st.get("notPresent"), missing, (st.get("sync") or {}).get("why")),
        ))
        #: THE WHOLE POINT, AND THE CLAUSE THE READER'S BUG REPORT IS ABOUT: the browser state that
        #: refused the handle must still get a DESKTOP. `state == 'done'` is the page's own terminal
        #: field and `windows` counts real frames, because a page that aborted and a page that
        #: staged nothing both leave an empty desktop and the two are different failures.
        clauses.append((
            "%sStillGotADesktop" % tag,
            st.get("state") == "done" and (st.get("windows") or 0) > 0,
            "state=%r windows=%s why=%r"
            % (st.get("state"), st.get("windows"), (st.get("why") or "")[:160]),
        ))
        #: AND IT GOT THERE ON THE OTHER DEVICE. Without this the clause above is satisfied by a
        #: desktop on OPFS, which is the world where nothing was refused at all — so the fallback
        #: would be unverified by a run reporting it verified.
        clauses.append((
            "%sRanOnTheRamdisk" % tag,
            (st.get("store") or "") == "ram",
            "store=%r storeWhy=%r" % (st.get("store"), st.get("storeWhy")),
        ))
        #: THE REFUSAL IS STILL RECORDED AS DATA. Constraint 364 forbids mentioning the fallback in
        #: the interface, which is exactly the condition under which a silent fallback becomes
        #: undetectable — so the exception name has to survive somewhere a check can read it.
        clauses.append((
            "%sPublishedWhyAsData" % tag,
            st.get("storageRefused") == "SecurityError",
            "report.storageRefused=%r" % st.get("storageRefused"),
        ))

    reproduced = [label for label, _p, _c in MODES[1:]
                  if ((results.get(label) or {}).get("sync") or {}).get("value") == "absent"]
    clauses.append((
        "theReadersSymptomWasReproduced", bool(reproduced),
        "modes that refused the handle: %s" % (reproduced or "NONE"),
    ))

    print("\n== clauses ==")
    bad = 0
    for tag, ok, why in clauses:
        if not ok:
            bad += 1
        print("  %-5s %-42s %s" % ("ok" if ok else "FAIL", tag, why))
    if not reproduced:
        print("\n  NOT REPRODUCED. No mode measured here refuses the handle, so the reader's "
              "Firefox is in a state none of these prefs produces — an extension, an enterprise "
              "policy, or a profile whose storage for the origin is already broken. The page's "
              "`SecurityError` row is still the honest report; what is unknown is the mode.")
    else:
        print("\n  REPRODUCED by: %s" % ", ".join(reproduced))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
