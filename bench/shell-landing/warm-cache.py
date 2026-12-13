#!/usr/bin/env python3
"""DOES THE DESKTOP COME UP IN A BROWSER THAT HAS THE SITE IN ITS HTTP CACHE ALREADY?

    python3 bench/shell-landing/warm-cache.py
    python3 bench/shell-landing/warm-cache.py --url https://nickchafy.com/
    python3 bench/shell-landing/warm-cache.py --prove-failure

IT EXISTS BECAUSE A READER REPORTED THE DEPLOYED SITE REFUSING TO BOOT IN NORMAL CHROME WHILE
WORKING IN INCOGNITO, with a mount refusal naming the capability probe:

    MOUNT: /usr not mounted - ENODEV ... provider local failed its capability probe:
    wrong-byte-count (asked for 64 B, got 0 B)

`wrong-byte-count` is reached ONLY on the 206 path (`src/kernel/providers.mjs`'s `probeProvider`):
status 206, a `Content-Range` present, and a body of the wrong length. The DEPLOYED ORIGIN NEVER
SENDS 206 - measured, it ignores `Range` and answers 200 with the whole object (constraint 347) -
so a 206 reaching that code did not come from the origin. It came from the browser's own HTTP cache
satisfying a range out of a stored whole-object entry. Incognito has no such cache, which is
exactly the reader's split.

WHY NO EXISTING RIG REACHES IT, which is the point of a new file rather than a flag on an old one:

  * `scripts/check.py` calls `cdp.Page.clear_cache`, which issues `Network.setCacheDisabled`, so
    every registered check runs with the HTTP cache OFF. The cache-interaction half of this
    product is unmeasured by the whole suite.
  * `bench/shell-landing/stale-volume.py` leaves the cache ON but drives N loads through ONE
    browser, and it passes against the deployment. One session's memory cache is not the world;
    the reader QUIT CHROME and came back, and the DISK cache is what survives that.
  * `cdp.Browser`'s profile is a `mkdtemp` removed on exit, so a second launch could never meet
    what the first left. `cdp.Browser(profile=...)` was added for this file.

So the subject is TWO SEPARATE BROWSER LAUNCHES OVER ONE PROFILE DIRECTORY. Launch 1 fills the disk
cache; launch 2 is the reader coming back. A clause that only ever reads launch 1 is measuring the
world that already worked.

WHAT A PASS HERE DOES NOT ESTABLISH: that no cache state breaks the mount. A cache is not a
function of the loads this rig performs - eviction, partial entries and an origin whose headers
changed between visits all produce states two loads cannot enumerate. What it establishes is that
the ONE state a returning reader reaches by ordinary use does not refuse the boot.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import shutil
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
sys.path.insert(0, str(REPO / "scripts"))

import cdp    # noqa: E402
import serve  # noqa: E402

#: THE TWO-BUILD-ONE-ORIGIN HELPERS ARE `stale-volume.py`'s AND ARE IMPORTED, not copied. Its
#: `free_port` docstring carries the reason the port is fixed, which is the same reason here for a
#: different resource: that file needs one ORIGIN so the OPFS volume is the same one, this file
#: needs one origin so the CACHE ENTRIES are the same ones. A second copy of the swap would be a
#: second place that knows why.
_sv = __import__("importlib").util.module_from_spec(
    __import__("importlib").util.spec_from_file_location(
        "stale_volume", HERE / "stale-volume.py"))
__import__("importlib").util.spec_from_file_location(
    "stale_volume", HERE / "stale-volume.py").loader.exec_module(_sv)
tree_at, free_port, serve_tree = _sv.tree_at, _sv.free_port, _sv.serve_tree

#: THIS RIG'S OWN ORIGIN MUST BE CACHEABLE OR IT HAS NO SUBJECT. Set on the CLASS because that is
#: where `serve.py` holds it and because `serve_tree` is `stale-volume.py`'s — reaching through a
#: constructor argument would mean changing a helper two files share for one file's need.
#: `refuse_an_uncacheable_origin` is the gate that makes this line load-bearing rather than
#: hopeful: forget it, and the run refuses instead of passing.
serve.Handler.cacheable = True

PAGE = "www/index.html"

#: WHAT THE PAGE PUBLISHES ABOUT ITS MOUNT, and the provider probe's own verdict inside it. The
#: `why` strings are the subject: `wrong-byte-count` is what the reader saw, and a clause asserting
#: only `state == 'done'` would pass over a desktop that came up with /usr missing.
STATE = r"""JSON.stringify((() => {
  const r = globalThis.INDEX || {}
  const notes = Array.isArray(r.notes) ? r.notes.map((n) => String(n).slice(0, 300)) : []
  const mount = (r.kernel && r.kernel.fs) || r.fs || null
  return {
    state: r.state || '',
    preflight: document.documentElement.dataset.preflight || '',
    why: typeof r.why === 'string' ? r.why.slice(0, 500) : '',
    notes,
    windows: document.querySelectorAll('.window').length,
    store: (r.seed && r.seed.store) || null,
    /* THE WHOLE LOG, because the mount refusal arrives as a line in the panel and not as a field:
     * `MOUNT: /usr not mounted` is what the reader pasted. Sliced, since it carries a desktop's
     * worth of chatter after it. */
    log: (document.getElementById('log') || {}).textContent
      ? document.getElementById('log').textContent.slice(0, 4000) : '',
    mountJson: mount ? JSON.stringify(mount).slice(0, 1200) : null,
  }
})())"""


#: AN ASSET THIS RIG'S SUBJECT DEPENDS ON BEING CACHEABLE. `/src/abi.mjs` is fetched by the page
#: AND range-probed by the provider mount, which is the pair the reported defect sits between.
CACHE_WITNESS = "src/abi.mjs"


def refuse_an_uncacheable_origin(target: str) -> None:
    """A HARNESS MUST FAIL WHEN IT CANNOT BUILD ITS OWN SUBJECT. `scripts/serve.py` sends
    `Cache-Control: no-store` by default, so a browser pointed at it stores NOTHING and every
    clause in this file passes over a cache that was never warm.

    THIS GUARD IS NOT A PRECAUTION, IT IS A CORRECTION. Measured on the first run of this rig:
    two launches over one profile against a local tree, and a two-build `--legacy-ref` arm, both
    reported `0 of 8 clause(s) failed` - green over a world the rig had not created. Use
    `scripts/serve.py --cacheable`, which sends what the deployed origin sends."""
    import urllib.error
    import urllib.request
    base = target.split("/www/")[0] if "/www/" in target else target.rstrip("/")
    url = base.rstrip("/") + "/" + CACHE_WITNESS
    req = urllib.request.Request(url, method="HEAD",
                                 headers={"User-Agent": "Mozilla/5.0 (webos warm-cache probe)"})
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            cc = (res.headers.get("Cache-Control") or "").lower()
    except (urllib.error.URLError, OSError) as error:
        raise SystemExit("STALE AS A RIG: %s could not be reached to check whether this origin "
                         "can be cached at all: %s" % (url, error))
    if "no-store" in cc or "no-cache" in cc:
        raise SystemExit(
            "STALE AS A RIG: %s answers `Cache-Control: %s`, so no browser will store it and this "
            "rig's whole subject - a WARM cache - cannot exist. Every clause would pass over a "
            "world that was never built.\n  Serve with `scripts/serve.py --cacheable`, which "
            "sends what the deployed origin sends." % (url, cc))
    print("  origin is cacheable: %s answers Cache-Control %r"
          % (url, cc or "(absent, as the deployment does)"))


def read_state(page, target: str, timeout: float = 90.0) -> dict:
    """Load and wait for the page's own TERMINAL state. A read that never settles says so."""
    page.navigate(target)
    deadline = time.time() + timeout
    last: dict = {}
    while time.time() < deadline:
        try:
            got = page.evaluate(STATE)
        except Exception as error:                      # the channel, not the page
            last = {"readFailed": "the channel failed: %s" % error}
            break
        if isinstance(got, str):
            try:
                got = json.loads(got)
            except ValueError:
                got = {}
        if isinstance(got, dict) and got:
            last = got
            if got.get("state") in ("done", "aborted", "error"):
                return got
        time.sleep(0.25)
    if not last.get("readFailed"):
        last["readFailed"] = "no terminal state within %.0fs" % timeout
    return last


def one_launch(target: str, profile: pathlib.Path, *, headed: bool) -> dict:
    """ONE BROWSER, started and stopped. The profile outlives it, which is the whole mechanism."""
    with cdp.Browser(headless=not headed, profile=profile) as browser:
        page = browser.page()
        # THE CACHE IS NOT TOUCHED. `page.clear_cache()` is what the registered suite calls and is
        # precisely what makes this world unreachable there.
        return read_state(page, target)


#: THE REFUSAL'S OWN WORDS, as the reader pasted them. Matched as a SUBSTRING of the log rather
#: than against a field, because the mount refusal is a line the page says and not a value it
#: publishes — and the clause has to be about what a reader actually sees.
MOUNT_REFUSED = "/usr not mounted"
SHORT_READ = "wrong-byte-count"


def clause_rows(loads: list[dict]) -> list[tuple[str, bool, str]]:
    rows: list[tuple[str, bool, str]] = []
    for i, st in enumerate(loads, start=1):
        tag = "load%d" % i
        rows.append((
            "%sSettled" % tag, not st.get("readFailed"),
            st.get("readFailed") or "reached state %r" % st.get("state"),
        ))
        rows.append((
            "%sCameUp" % tag, st.get("state") == "done" and (st.get("windows") or 0) > 0,
            "state=%r windows=%s why=%r"
            % (st.get("state"), st.get("windows"), (st.get("why") or "")[:200]),
        ))
        #: THE MOUNT IS A SEPARATE CLAUSE FROM THE BOOT, and that is the lesson of the report: the
        #: reader's FIRST line was `/usr not mounted` and the thrown error came after it. A desktop
        #: that stages with no `/usr` has no programs, so `state: done` alone is not the subject.
        log = st.get("log") or ""
        rows.append((
            "%sMountedUsr" % tag, MOUNT_REFUSED not in log,
            "the page said %r" % MOUNT_REFUSED if MOUNT_REFUSED in log else "no mount refusal",
        ))
        rows.append((
            "%sProbeGotItsBytes" % tag, SHORT_READ not in log,
            "the provider probe reported %r - a 206 served out of the browser cache with the "
            "wrong body length" % SHORT_READ if SHORT_READ in log else "no short read",
        ))
    return rows


def run(target: str, *, boots: int, headed: bool, keep: bool,
        clear_between: bool = False, fresh_profile: bool = False) -> list[dict]:
    root = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / "webos-warm-cache-profile"
    # EVERY DIRECTORY THIS RUN MAY TOUCH, REMOVED BEFORE IT IS TOUCHED. The `fresh-profile`
    # control's whole claim is that no launch ever meets a warm cache, and its per-launch
    # directories are at FIXED paths: removing only `root` left `-0` and `-1` on disk, so from the
    # SECOND invocation onward the control's launches met the cache they were built to prove
    # absent, the claim was false, and the run still reported clean. The cleanup below skipped them
    # for the same reason, which is what made it survive one run.
    for stale in (root, *(root.with_name(root.name + "-%d" % i) for i in range(boots))):
        if stale.exists():
            shutil.rmtree(stale, ignore_errors=True)
    loads: list[dict] = []
    for i in range(boots):
        # `fresh-profile` is the POSITIVE CONTROL: a new directory per launch, so no load ever
        # meets a warm cache and every load must be clean. It is what makes a red on load 2 of the
        # shared-profile run mean THE CACHE and not the second load.
        profile = (root.with_name(root.name + "-%d" % i) if fresh_profile else root)
        st = one_launch(target, profile, headed=headed)
        loads.append(st)
        print("  launch %d/%d: state=%r windows=%s store=%r%s"
              % (i + 1, boots, st.get("state"), st.get("windows"), st.get("store"),
                 "  READ FAILED: %s" % st["readFailed"] if st.get("readFailed") else ""))
        for note in (st.get("notes") or [])[:4]:
            print("      note: %s" % note)
        log = st.get("log") or ""
        for needle in (MOUNT_REFUSED, SHORT_READ):
            if needle in log:
                line = next((ln for ln in log.split("\n") if needle in ln), "")
                print("      SAW %r: %s" % (needle, line.strip()[:220]))
        if clear_between:
            # `clear-between` is the OTHER positive control: the cache is emptied between launches
            # while the profile (and its OPFS volume) stays, which separates the CACHE from
            # everything else a profile carries.
            with cdp.Browser(headless=not headed, profile=profile) as browser:
                page = browser.page()
                page.clear_cache()
    if not keep:
        for used in (root, *(root.with_name(root.name + "-%d" % i) for i in range(boots))):
            shutil.rmtree(used, ignore_errors=True)
    return loads


def run_legacy(ref: str, *, headed: bool, keep: bool) -> list[dict]:
    """THE READER WHO VISITED EARLIER TODAY. Launch 1 fills the HTTP cache from the PREVIOUS build;
    launch 2 is a SEPARATE browser over the SAME profile against THIS build, on ONE origin. Two
    launches and not two loads: the disk cache is what survives quitting Chrome, and a single
    session's memory cache is not the thing a returning reader meets.

    ONE ORIGIN, for the cache's sake. A cache entry is keyed by URL, so serving the old build on
    another port would leave the new build a cold cache and the run would measure nothing — the
    same trap `stale-volume.py` documents for the OPFS volume, one resource over."""
    old = tree_at(ref)
    port = free_port()
    target = "http://127.0.0.1:%d/%s" % (port, PAGE)
    profile = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / "webos-warm-cache-legacy"
    if profile.exists():
        shutil.rmtree(profile, ignore_errors=True)
    cwd = os.getcwd()
    httpd = None
    loads: list[dict] = []
    try:
        httpd = serve_tree(old, port)
        print("  launch 1 served from %s (%s)" % (old, ref))
        refuse_an_uncacheable_origin(target)
        st = one_launch(target, profile, headed=headed)
        print("  launch 1/2 on the OLD build (%s): state=%r windows=%s"
              % (ref, st.get("state"), st.get("windows")))
        loads.append(st)
        httpd.shutdown()
        httpd.server_close()
        httpd = serve_tree(REPO, port)
        print("  launch 2 served from %s (this tree), SAME origin, SAME profile" % REPO)
        st = one_launch(target, profile, headed=headed)
        print("  launch 2/2 on THIS build: state=%r windows=%s"
              % (st.get("state"), st.get("windows")))
        log = st.get("log") or ""
        for needle in (MOUNT_REFUSED, SHORT_READ):
            if needle in log:
                line = next((ln for ln in log.split("\n") if needle in ln), "")
                print("      SAW %r: %s" % (needle, line.strip()[:260]))
        loads.append(st)
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        os.chdir(cwd)
        if not keep:
            shutil.rmtree(profile, ignore_errors=True)
    return loads


CONTROLS = {
    "fresh-profile": "every launch gets its own profile, so no cache is ever warm - a POSITIVE "
                     "control that must stay clean",
    "clear-between": "the profile is kept but its cache is emptied between launches - a POSITIVE "
                     "control that isolates the CACHE from the rest of a profile",
}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="", help="an origin to point at instead of a served tree")
    ap.add_argument("--boots", type=int, default=2,
                    help="browser launches over ONE profile. 2 is the subject: fill, then return")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--keep", action="store_true", help="leave the profile on disk afterwards")
    ap.add_argument("--legacy-ref", default="",
                    help="fill the cache from THIS git ref's build, then load this tree over it, "
                         "on ONE origin and ONE profile. Serves two trees itself, so no --url")
    ap.add_argument("--prove-failure", action="store_true", help="run every control")
    ap.add_argument("--control", default="", choices=sorted(CONTROLS))
    args = ap.parse_args(argv)
    if args.prove_failure and args.control:
        ap.error("--prove-failure runs every control; --control names one")
    if args.legacy_ref and args.url:
        ap.error("--legacy-ref serves two trees itself, so it cannot be pointed at --url")
    if args.legacy_ref and (args.prove_failure or args.control):
        ap.error("--legacy-ref builds its own two-build world; it cannot be combined with a "
                 "control, which builds its own")
    if args.legacy_ref:
        print("\n== the cache filled by %s, then this build, ONE origin ==" % args.legacy_ref)
        loads = run_legacy(args.legacy_ref, headed=args.headed, keep=args.keep)
        rows = clause_rows(loads)
        for tag, ok, why in rows:
            print("  %-5s %-26s %s" % ("ok" if ok else "FAIL", tag, why))
        red = sum(1 for _t, o, _w in rows if not o)
        print("  %d of %d clause(s) failed" % (red, len(rows)))
        return 1 if red else 0
    if args.boots < 2:
        ap.error("--boots must be at least 2: one launch cannot leave a cache for another to meet")

    cwd = os.getcwd()
    httpd = None
    try:
        if args.url:
            target = args.url.rstrip("/") + "/"
        else:
            os.chdir(REPO)
            httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
            port = httpd.server_address[1]
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            target = "http://127.0.0.1:%d/%s" % (port, PAGE)

        refuse_an_uncacheable_origin(target)
        worlds = sorted(CONTROLS) if args.prove_failure else ([args.control] if args.control
                                                             else [""])
        bad = 0
        for world in worlds:
            label = world or "%d launches over ONE profile, cache NOT cleared" % args.boots
            print("\n== %s ==" % label)
            if world:
                print("  proves: %s" % CONTROLS[world])
            loads = run(target, boots=args.boots, headed=args.headed, keep=args.keep,
                        clear_between=(world == "clear-between"),
                        fresh_profile=(world == "fresh-profile"))
            rows = clause_rows(loads)
            for tag, ok, why in rows:
                if not ok:
                    bad += 1
                print("  %-5s %-26s %s" % ("ok" if ok else "FAIL", tag, why))
            print("  %d of %d clause(s) failed" % (sum(1 for _t, o, _w in rows if not o),
                                                   len(rows)))
        return 1 if bad else 0
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        os.chdir(cwd)


if __name__ == "__main__":
    raise SystemExit(main())
