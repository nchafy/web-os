#!/usr/bin/env python3
"""WHICH FIREFOX STORAGE MODE REFUSES THE OPFS SYNC ACCESS HANDLE, AND DOES THE PAGE SAY WHICH?

    python3 bench/shell-landing/firefox-storage-mode.py
    python3 bench/shell-landing/firefox-storage-mode.py --url https://nickchafy.com/
    python3 bench/shell-landing/firefox-storage-mode.py --prove-failure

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
refuses it" from "this machine cannot do it".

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
    isolated: by['worker is isolated'] || null,
    blocks: by['worker can block'] || null,
    opfs: by['OPFS'] || null,
    missing: rows.filter((x) => x[1] === 'MISSING').map((x) => x[0]),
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
            if got.get("preflight"):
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
    "        const h = await fh.createSyncAccessHandle()",
    "        const h = await (async () => { throw new DOMException("
    "'refused by control', 'SecurityError') })()",
)


def patched_tree() -> pathlib.Path:
    """A COPY of the tree whose capability worker refuses the handle. A needle that has moved is
    fatal: a control that patches nothing scores the healthy world as the fault world."""
    import shutil
    needle, replacement = REFUSE_CONTROL
    tmp = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / "webos-storage-mode-control"
    if tmp.exists():
        shutil.rmtree(tmp)
    shutil.copytree(REPO, tmp, ignore=shutil.ignore_patterns(
        ".git", "node_modules", "build", ".venv", "__pycache__"))
    target = tmp / PAGE
    text = target.read_text()
    hits = text.count(needle)
    if hits != 1:
        shutil.rmtree(tmp, ignore_errors=True)
        raise SystemExit(
            "STALE AS A RIG: the refusal control needs its needle exactly once in %s and found "
            "%d.\n  needle: %s" % (PAGE, hits, needle))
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


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="", help="an origin to point at instead of a served tree")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--prove-failure", action="store_true",
                    help="the negative control: a DEFAULT profile against a tree whose worker "
                         "throws SecurityError. Proves the verdict is read off the page and not "
                         "inferred from the pref that was set. Serves a patched copy, so no --url")
    args = ap.parse_args(argv)
    if args.prove_failure and args.url:
        ap.error("--prove-failure patches the served www/index.html, and a deployment cannot be "
                 "patched; run it against this tree")

    if args.prove_failure:
        tree = patched_tree()
        print("the capability worker refuses the handle, on a DEFAULT profile (%s)" % tree)
        st = run_mode({}, url="", headed=args.headed, root=tree)
        sync = (st.get("sync") or {}).get("value")
        rows = [
            ("theRefusalWasSeen", sync == "MISSING",
             "OPFS sync handle is %r (a rig inferring from prefs would say 'present')" % sync),
            ("itTookExactlyThatRow", (st.get("missing") or []) == ["OPFS sync handle"],
             "MISSING: %s" % (st.get("missing") or [])),
            ("theBootRefused", st.get("preflight") == "fail",
             "dataset.preflight is %r" % st.get("preflight")),
            ("theWorkerStillRan", st.get("workerFault") is None,
             "report.workerFault is %r — a fault here would mean the control broke the worker "
             "instead of the call" % st.get("workerFault")),
        ]
        bad = 0
        for tag, ok, why in rows:
            if not ok:
                bad += 1
            print("  %-5s %-28s %s" % ("ok" if ok else "FAIL", tag, why))
        print("\n  %s" % ("the read is coupled to the page" if not bad
                          else "THE RIG IS NOT TRUSTWORTHY: it did not see a refusal it served"))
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
    #: THE READER'S WORLD, AND IT IS ONE ROW AND NOT TEN. A mode that refuses the handle must refuse
    #: EXACTLY that capability: the nine others were present in the report, and a mode that took
    #: several would be a different bug than the one filed.
    for label, _prefs, _clicked in MODES[1:]:
        st = results.get(label) or {}
        value = ((st.get("sync") or {}).get("value") or "")
        missing = st.get("missing") or []
        if value == "MISSING":
            clauses.append((
                "%sRefusedOnlyTheSyncHandle" % label.replace("-", ""),
                missing == ["OPFS sync handle"],
                "MISSING: %s, detail %r" % (missing, (st.get("sync") or {}).get("why")),
            ))

    reproduced = [label for label, _p, _c in MODES[1:]
                  if ((results.get(label) or {}).get("sync") or {}).get("value") == "MISSING"]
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
