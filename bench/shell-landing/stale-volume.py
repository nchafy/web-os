#!/usr/bin/env python3
"""DOES THE DESKTOP STILL COME UP ON A VOLUME A PREVIOUS BOOT LEFT BEHIND?

    python3 bench/shell-landing/stale-volume.py                 # the tree as it stands, 3 boots
    python3 bench/shell-landing/stale-volume.py --url https://nickchafy.com/   # the deployment
    python3 bench/shell-landing/stale-volume.py --boots 5
    python3 bench/shell-landing/stale-volume.py --prove-failure  # the two controls

IT EXISTS BECAUSE A READER REPORTED THE DESKTOP BOOTING IN AN INCOGNITO WINDOW AND NOT IN THEIR
NORMAL ONE, with `/src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms`. Incognito differs from
a normal profile in exactly one thing this product uses: an incognito OPFS is EMPTY EVERY TIME, and
a normal profile's is whatever the last boot left. Clearing cookies and cache does not reach it.

EVERY REGISTERED CHECK BOOTS A FRESH VOLUME, so the whole second-boot half of this product's
lifetime is unmeasured. `scripts/check.py` runs `cdp.Browser`, whose profile is a
`tempfile.mkdtemp(prefix="showup-chrome-")` removed on exit, and `www/m19a.html` WIPES the OPFS from
the page before it boots three kernels — deliberately, because a kernel that could wipe its own
volume is a kernel with a reseed path in it (constraint 28). So no gate here has ever loaded the
product twice over one volume, which is what a reader does every single time.

ONE BROWSER, ONE PROFILE, N CONSECUTIVE LOADS. That is the whole rig: load 2 meets the tree load 1
seeded, with the seed's once-only gate now closed against it (`maySeed`, constraint 306, D40).

THREE CONTROLS, EACH REACHABLE BY NAME (`--control NAME`) OR ALL AT ONCE (`--prove-failure`).
`term-refused` patches the SERVED src/bin/term.mjs so `win_create` short-circuits, and it is the
ONE that can go RED — it is the check for `www/shell.mjs`'s account collection, and it asserts the
thrown message carries the call and the errno rather than a bare window count. It cannot take a
`--url`, because a deployment cannot be patched.
`wipe-between` wipes the OPFS from the page between loads, so every load meets a fresh volume and
MUST come up clean. A rig that reported red on load 2 with this control too would be measuring the
second LOAD and not the volume — a reused renderer, a leaked worker, a cached module.
`fresh-profile` gives each load its own browser and profile, which is what the registered suite
already does, and must likewise be clean. The last two differ: one keeps the renderer and changes
the volume, the other changes both, and only the pair separates them.

WHAT IS NOT PROVEN HERE: that the reader's volume and a volume this rig made are the same volume.
Theirs was written by older builds over weeks. A clean run means this shape of staleness is not the
cause, not that no staleness is.

WHAT HAS BEEN RULED OUT FOR THAT REPORT, SO IT IS NOT MEASURED AGAIN. All against
https://nickchafy.com/ on 2026-12-12, headless Chrome 158, every one of them `state: done`:

  - a fresh volume, and 3 consecutive loads over ONE volume — this rig
  - a volume seeded by the PRE-M26 build (`--legacy-ref 4739cf6`, session tree at /Users/Default)
    and then booted by this tree on the same origin
  - deviceScaleFactor 1, 2, 3 and 4 at 1440x820 — a persisted per-site ZOOM is origin-scoped, is
    ignored in incognito and survives clearing cookies and cache, which is the reader's signature
    exactly. It boots at every ratio, including 18.9 Mpx of desktop, past `SURFACE_MAX_PX`
  - `Emulation.setCPUThrottlingRate` at 1x, 4x, 10x and 20x. The whole boot takes 2.1 s unthrottled
    and 3.9 s at 20x, against `STAGE_WAIT_MS` of 10000, so a loaded main thread has an order of
    magnitude of headroom and the budget is not marginal

WHAT IS LEFT is what none of those touches and incognito disables by default: EXTENSIONS. A content
script that blocks or delays one module fetch gives a process that booted, linked nothing and sits
there — no window, no exit, no error — which `accountSays` in www/shell.mjs now reports as an
account that could not be collected BECAUSE THE PROCESS HAD NOT EXITED. That reading is the
discrimination this bug needs and the reason the collection was added.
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

import cdp    # noqa: E402
import serve  # noqa: E402

PAGE = "www/index.html"

#: How long one load may take to publish a verdict. `stageDesktop`'s own waits are 10 s each and
#: there are four of them, so a page that is going to fail takes longer than one that works.
LOAD_TIMEOUT_S = 90.0

#: THE WORLD THE READER WAS IN, AS A PATCH: `term` cannot open its window. One line of the SERVED
#: copy of src/bin/term.mjs, so the product reads no control parameter (constraint 283).
#:
#: IT IS THE CHECK FOR THE FIX IN `www/shell.mjs`. Before it, that wait threw
#: `/src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms` and nothing else — the program had
#: already returned the call that refused it and the errno, and the staging loop discarded both,
#: while the `WROLE_DESKTOP` wait 26 lines above collected exactly that. So this control must turn
#: the boot clauses RED and `everyFailureNamedTheProgramsOwnAccount` must stay GREEN: a red boot is
#: the symptom, and the account is what tells the reader which of the two causes they have — a
#: refusal names its call, and a window the kernel DID create reports that the process never exited.
#: `(-EMFILE) ||` SHORT-CIRCUITS, so `win_create` is never reached and `made` is a negative number —
#: which is the shape term's own `typeof made === "number"` branch tests. A patch that CALLED create
#: and threw away the answer would leave a real window on screen and measure nothing.
#:
#: 33 IS `EMFILE` AND THE NUMBERS ARE WASI PREVIEW1'S, NOT LINUX'S. It is spelled here as a literal
#: because this is a served-bytes patch and cannot import the ABI; the clause below asserts the NAME
#: the page prints, so a drift in the table shows up as `EMFILE` not appearing rather than silently.
#: The first draft used 24 on the Linux value and the account came back `EIDRM`, which is the exact
#: mistake constraint 306 records for a clause written against a remembered errno.
TERM_REFUSED = (
    "  const made = env.win.create({",
    "  const made = (-33) || env.win.create({",
)

#: Wipe every entry in the OPFS root, from the page. `--control wipe-between` only.
#: `www/m19a.html` does the same thing for the same reason and says why it may: the page is not the
#: kernel, so a wipe here is not a reseed path inside the product.
WIPE = r"""(async () => {
  const root = await navigator.storage.getDirectory()
  const names = []
  for await (const name of root.keys()) names.push(name)
  for (const name of names) {
    try { await root.removeEntry(name, { recursive: true }) } catch (e) { return 'FAILED ' + name + ': ' + e }
  }
  return 'wiped ' + names.length + ' entr' + (names.length === 1 ? 'y' : 'ies')
})()"""

#: What the page says about itself. `why` is the whole point of the run: with the account collected
#: it names the call that refused and the errno, and without it it is a window count.
STATE = r"""JSON.stringify((() => {
  const r = globalThis.INDEX || {}
  const seed = r.seed || {}
  const log = document.getElementById('log')
  return {
    preflight: document.documentElement.dataset.preflight || '',
    state: r.state || '',
    verdict: r.verdict || '',
    why: typeof r.why === 'string' ? r.why : '',
    notes: Array.isArray(r.notes) ? r.notes.slice(0, 8) : [],
    errors: Array.isArray(r.errors) ? r.errors.slice(0, 8) : [],
    faults: Array.isArray(r.faults) ? r.faults.slice(0, 8) : [],
    seedRan: seed.seed ? seed.seed.ran === true : null,
    seedDest: seed.dest === undefined ? null : seed.dest,
    drifted: seed.drifted === null || seed.drifted === undefined ? null : seed.drifted,
    homeDrift: seed.homeDrift === null || seed.homeDrift === undefined ? null : seed.homeDrift,
    seedWhy: typeof seed.why === 'string' ? seed.why : '',
    log: log ? (log.textContent || '').slice(-1200) : '',
  }
})())"""


def read_state(page: cdp.Session, url: str, timeout: float = LOAD_TIMEOUT_S) -> dict:
    """Load the page and wait for a verdict. A read that never settles MUST say so, not return {}."""
    page.navigate(url)
    deadline = time.time() + timeout
    last: dict = {}
    while time.time() < deadline:
        got = page.evaluate(STATE)
        if isinstance(got, str):
            try:
                got = json.loads(got)
            except ValueError:
                got = {}
        if isinstance(got, dict) and got:
            last = got
            # `starting` is the value `newReport` publishes before `live()` returns, so a settled
            # read is one that has left it. `aborted` is the preflight's refusal and is settled too.
            if last.get("state") in ("done", "error", "aborted"):
                return last
        time.sleep(0.25)
    last["why"] = (last.get("why") or "") + (
        " [the page published no settled state within %.0fs; it was %r]"
        % (timeout, last.get("state")))
    return last


def clause_rows(loads: list[dict], *, shared_volume: bool = True) -> list[tuple[str, bool, str]]:
    """One tag per fact. A control must move a NAMED subset, so each load is its own clause."""
    rows: list[tuple[str, bool, str]] = []
    rows.append((
        "theFirstBootCameUp",
        bool(loads) and loads[0].get("state") == "done",
        "load 1 state %r, why %r" % (loads[0].get("state"), (loads[0].get("why") or "")[:200])
        if loads else "no load was performed",
    ))
    for i, st in enumerate(loads[1:], start=2):
        rows.append((
            "boot%dCameUpOnTheVolumeBoot%dLeft" % (i, i - 1),
            st.get("state") == "done",
            "load %d state %r, why %r" % (i, st.get("state"), (st.get("why") or "")[:300]),
        ))
    # THE SEED MUST RUN ONCE PER VOLUME — which is a different sentence in the two kinds of world,
    # and scoring it with one is what made this clause red in both clean controls on its first run.
    # Over ONE volume it must run on load 1 and never again: a second copy over an edited tree is
    # constraint 28 arriving through a new door. Over a volume that is cleared between loads it must
    # run EVERY time, and a `false` there would mean the seed's gate had latched onto something that
    # is not the volume. Both are assertions; neither is a relaxation of the other.
    later = loads[1:]
    if shared_volume:
        rows.append((
            "theSeedRanOnceAndNotAgain",
            bool(loads) and loads[0].get("seedRan") is True
            and all(st.get("seedRan") is False for st in later),
            "seed ran per load: %s" % [st.get("seedRan") for st in loads],
        ))
    else:
        rows.append((
            "theSeedRanOnEveryFreshVolume",
            bool(loads) and all(st.get("seedRan") is True for st in loads),
            "seed ran per load: %s (every load met a fresh volume, so every load owes a seed)"
            % [st.get("seedRan") for st in loads],
        ))
    rows.append((
        "noBootReportedADrift",
        all(not st.get("drifted") and not st.get("homeDrift") for st in loads),
        "drifted/homeDrift per load: %s"
        % [(st.get("drifted"), st.get("homeDrift")) for st in loads],
    ))
    # THE FAILURE MUST NAME ITSELF, which is this run's second subject. A staging wait that reports
    # only a window count is a timeout standing in for a refusal the program already described.
    broken = [st for st in loads if st.get("state") == "error"]
    rows.append((
        "everyFailureNamedTheProgramsOwnAccount",
        all("Its account:" in (st.get("why") or "") for st in broken),
        "no load failed, so there was no account to name" if not broken
        else "failing why: %s" % [(st.get("why") or "")[:300] for st in broken],
    ))
    return rows


def wipe_url(target: str) -> str:
    """A SAME-ORIGIN URL THAT IS NOT THE OS. The origin is what matters — an OPFS belongs to one —
    and the path deliberately does not exist, because the deployment publishes only the operating
    system and a 404 body is still a document on the right origin."""
    from urllib.parse import urlsplit
    parts = urlsplit(target)
    return "%s://%s/__wipe__" % (parts.scheme, parts.netloc)


def free_port() -> int:
    """A port to reuse across two servers. THE ORIGIN MUST NOT CHANGE between the two trees: an
    OPFS belongs to an origin, so serving the old build on another port would give the new build a
    fresh volume and the whole `--legacy-ref` experiment would measure nothing."""
    import socket
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def tree_at(ref: str) -> pathlib.Path:
    """A checkout of `ref` on disk, by `git archive`. Read-only use, so no worktree is created."""
    import subprocess
    tmp = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / ("webos-legacy-" + ref.replace("/", "_"))
    if tmp.exists():
        import shutil
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    tar = subprocess.run(["git", "-C", str(REPO), "archive", ref],
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if tar.returncode != 0:
        raise SystemExit("STALE AS A RIG: `git archive %s` failed: %s"
                         % (ref, tar.stderr.decode()[:400]))
    import tarfile, io
    with tarfile.open(fileobj=io.BytesIO(tar.stdout)) as tf:
        tf.extractall(tmp)
    if not (tmp / PAGE).exists():
        raise SystemExit("STALE AS A RIG: %s has no %s, so the old build cannot be served"
                         % (ref, PAGE))
    return tmp


def serve_tree(root: pathlib.Path, port: int):
    """One server on a FIXED port, rooted at `root`. Returns (httpd, thread)."""
    os.chdir(root)
    httpd = serve.Server(("127.0.0.1", port), serve.Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def run_legacy(*, ref: str, boots: int, headed: bool) -> list[dict]:
    """THE RETURNING READER: load 1 is an OLD build, loads 2..N are this tree, ONE origin and ONE
    profile. That is the only configuration a fresh-volume gate can never reach — the volume this
    build meets was written by a build that named things differently (M26 moved the session tree
    from /Users/Default to /home/nchafy and does NOT migrate an existing volume)."""
    old = tree_at(ref)
    port = free_port()
    target = "http://127.0.0.1:%d/%s" % (port, PAGE)
    cwd = os.getcwd()
    httpd = None
    try:
        httpd = serve_tree(old, port)
        print("  load 1 served from %s (%s)" % (old, ref), file=sys.stderr)
        loads: list[dict] = []
        with cdp.Browser(headless=not headed) as browser:
            page = browser.page()
            st = read_state(page, target)
            print("  load 1/%d on the OLD build (%s): %s" % (boots, ref, st.get("state")),
                  file=sys.stderr)
            loads.append(st)
            httpd.shutdown()
            httpd.server_close()
            httpd = serve_tree(REPO, port)
            print("  loads 2..%d served from %s (this tree)" % (boots, REPO), file=sys.stderr)
            for i in range(2, boots + 1):
                st = read_state(page, target)
                print("  load %d/%d on THIS build: %s" % (i, boots, st.get("state")),
                      file=sys.stderr)
                loads.append(st)
        return loads
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        os.chdir(cwd)


def refused_tree() -> pathlib.Path:
    """A COPY of the tree in which `term` cannot open its window. A needle that has moved is fatal:
    a control that patches nothing scores the healthy world as the fault world."""
    import shutil
    needle, replacement = TERM_REFUSED
    tmp = pathlib.Path(os.environ.get("TMPDIR", "/tmp")) / "webos-term-refused"
    if tmp.exists():
        shutil.rmtree(tmp)
    shutil.copytree(REPO, tmp, ignore=shutil.ignore_patterns(
        ".git", "node_modules", "build", ".venv", "__pycache__"))
    target = tmp / "src/bin/term.mjs"
    text = target.read_text()
    hits = text.count(needle)
    if hits != 1:
        shutil.rmtree(tmp, ignore_errors=True)
        raise SystemExit(
            "STALE AS A RIG: control `term-refused` needs its needle exactly once in "
            "src/bin/term.mjs and found %d.\n  needle: %s" % (hits, needle))
    target.write_text(text.replace(needle, replacement))
    return tmp


def run_refused(*, boots: int, headed: bool) -> list[dict]:
    """THE READER'S WORLD. `term` refuses its window on every load, so the boot clauses must go red
    and the account clause must hold."""
    tree = refused_tree()
    cwd = os.getcwd()
    httpd = None
    try:
        port = free_port()
        httpd = serve_tree(tree, port)
        target = "http://127.0.0.1:%d/%s" % (port, PAGE)
        print("  served %s from %s (term cannot open a window)" % (target, tree), file=sys.stderr)
        loads: list[dict] = []
        with cdp.Browser(headless=not headed) as browser:
            page = browser.page()
            for i in range(boots):
                st = read_state(page, target)
                print("  load %d/%d: %s" % (i + 1, boots, st.get("state")), file=sys.stderr)
                loads.append(st)
        return loads
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        os.chdir(cwd)


def run_world(*, control: str | None, url: str, boots: int, headed: bool) -> list[dict]:
    """One world: N loads, and the states they published."""
    httpd = None
    cwd = os.getcwd()
    base = url.rstrip("/")
    target = base if url else None
    try:
        if not url:
            os.chdir(REPO)
            httpd = serve.Server(("127.0.0.1", 0), serve.Handler)
            port = httpd.server_address[1]
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            target = "http://127.0.0.1:%d/%s" % (port, PAGE)
            print("  served %s from %s" % (target, REPO), file=sys.stderr)

        loads: list[dict] = []
        if control == "fresh-profile":
            # A BROWSER PER LOAD, which is what the registered suite already does. Every load meets
            # a fresh profile AND a fresh renderer.
            for i in range(boots):
                with cdp.Browser(headless=not headed) as browser:
                    st = read_state(browser.page(), target)
                print("  load %d/%d (own profile): %s" % (i + 1, boots, st.get("state")),
                      file=sys.stderr)
                loads.append(st)
            return loads

        with cdp.Browser(headless=not headed) as browser:
            page = browser.page()
            for i in range(boots):
                if control == "wipe-between" and i > 0:
                    # Wiped BETWEEN loads and never before load 1, so load 1 is the same load it is
                    # in the healthy world and `theFirstBootCameUp` is a real positive control.
                    #
                    # THE KERNEL MUST BE GONE BEFORE THE VOLUME CAN BE CLEARED, and the first draft
                    # of this control learned it the hard way: evaluated in the document that had
                    # just booted, `removeEntry('journal')` answered NoModificationAllowedError,
                    # because `createSyncAccessHandle` is AN EXCLUSIVE LOCK and the I/O worker still
                    # held it. The rig's own guard caught it and refused rather than scoring a world
                    # it had not built. So navigate AWAY first — any same-origin URL does, including
                    # one that 404s, which is what keeps this working against the deployment where
                    # only the OS is published — and wipe from that document, where no kernel is.
                    page.navigate(wipe_url(target))
                    said = page.evaluate(WIPE, await_promise=True)
                    print("  wipe before load %d: %s" % (i + 1, said), file=sys.stderr)
                    if isinstance(said, str) and said.startswith("FAILED"):
                        raise SystemExit(
                            "STALE AS A RIG: the wipe this control is made of failed (%s), so "
                            "every load after it met the volume it was supposed to clear and the "
                            "control scores the healthy world as its own." % said)
                st = read_state(page, target)
                print("  load %d/%d: %s" % (i + 1, boots, st.get("state")), file=sys.stderr)
                loads.append(st)
        return loads
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        os.chdir(cwd)


def report(title: str, loads: list[dict], *, shared_volume: bool = True) -> int:
    """Print the clauses and the evidence. Returns the number that failed."""
    print("\n== %s ==" % title)
    rows = clause_rows(loads, shared_volume=shared_volume)
    bad = 0
    for tag, ok, why in rows:
        if not ok:
            bad += 1
        print("  %-5s %-44s %s" % ("ok" if ok else "FAIL", tag, why))
    for i, st in enumerate(loads, start=1):
        print("  --- load %d: state=%r preflight=%r seedRan=%r" % (
            i, st.get("state"), st.get("preflight"), st.get("seedRan")))
        if st.get("why"):
            print("      why: %s" % st["why"][:600])
        for note in st.get("notes") or []:
            print("      note: %s" % str(note)[:300])
        for err in (st.get("errors") or []) + (st.get("faults") or []):
            print("      error: %s" % str(err)[:300])
        if st.get("state") != "done" and st.get("log"):
            print("      log tail: %s" % st["log"].replace("\n", " | ")[-500:])
    print("  %d of %d clause(s) failed" % (bad, len(rows)))
    return bad


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default="", help="an origin to point at instead of a served tree")
    ap.add_argument("--boots", type=int, default=3, help="consecutive loads over one volume")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--legacy-ref", default="",
                    help="a git ref to seed the volume with on load 1, before this tree boots on "
                         "it; the returning-reader path a fresh-volume gate cannot reach")
    ap.add_argument("--control", choices=("term-refused", "wipe-between", "fresh-profile"),
                    default="", help="run ONE control by name, which is what the docstring's "
                                     "worlds are reachable as")
    ap.add_argument("--prove-failure", action="store_true",
                    help="run all three controls: term-refused MUST go red, and wipe-between and "
                         "fresh-profile MUST come up clean")
    args = ap.parse_args(argv)
    if args.boots < 2:
        ap.error("--boots must be at least 2: one load over one volume measures nothing new")
    if args.legacy_ref and args.url:
        ap.error("--legacy-ref serves two trees itself, so it cannot be pointed at --url")
    # EVERY COMBINATION THAT WOULD SILENTLY IGNORE A FLAG IS REFUSED, because the earlier draft
    # short-circuited on `--legacy-ref` before the `--prove-failure` branch and dropped it without
    # a word, which is the quiet half of the harness-honesty rule.
    if args.legacy_ref and (args.prove_failure or args.control):
        ap.error("--legacy-ref builds its own two-tree world; it cannot be combined with "
                 "--control or --prove-failure")
    if args.control and args.prove_failure:
        ap.error("--prove-failure runs all three controls; --control runs one. Pick one.")
    # `term-refused` SERVES A PATCHED COPY OF THIS TREE, so there is no world in which it can be
    # pointed at someone else's origin. Refused rather than quietly ignored: the earlier draft ran
    # the red control locally and the two clean ones against --url, in one run, saying nothing.
    if args.url and (args.prove_failure or args.control == "term-refused"):
        ap.error("--url cannot be combined with the term-refused control: that world is a PATCH to "
                 "the served src/bin/term.mjs, and a deployment cannot be patched. Run "
                 "--control wipe-between or --control fresh-profile against a --url instead.")

    if args.control:
        if args.control == "term-refused":
            loads = run_refused(boots=args.boots, headed=args.headed)
            bad = report("control term-refused (`term` cannot open its window)", loads)
            return 1 if bad else 0
        loads = run_world(control=args.control, url=args.url, boots=args.boots,
                          headed=args.headed)
        bad = report("control %s (every load meets a fresh volume)" % args.control, loads,
                     shared_volume=False)
        return 1 if bad else 0

    if args.legacy_ref:
        loads = run_legacy(ref=args.legacy_ref, boots=args.boots, headed=args.headed)
        bad = report("load 1 on %s, then %d load(s) on this tree, ONE volume"
                     % (args.legacy_ref, args.boots - 1), loads)
        return 1 if bad else 0

    if args.prove_failure:
        worst = 0
        # THE RED WORLD FIRST, because it is the one that shows this run CAN fail. The two clean
        # controls after it are the positive controls for the volume; neither can report a red, so
        # a rig with only those has never been seen to fail (CLAUDE.md, Verification).
        loads = run_refused(boots=args.boots, headed=args.headed)
        print("\n== control term-refused (`term` cannot open its window) ==")
        rows = clause_rows(loads)
        named = dict((tag, (ok, why)) for tag, ok, why in rows)
        for tag, ok, why in rows:
            print("  %-5s %-44s %s" % ("ok" if ok else "FAIL", tag, why))
        boot_reds = [t for t, (ok, _w) in named.items() if t.startswith("boot") and not ok]
        wanted = [
            ("theBootWentRed", not named["theFirstBootCameUp"][0] or bool(boot_reds),
             "boot clauses that went red: %s" % (["theFirstBootCameUp"] if not
                                                 named["theFirstBootCameUp"][0] else boot_reds)),
            ("theAccountNamedTheRefusal", named["everyFailureNamedTheProgramsOwnAccount"][0],
             named["everyFailureNamedTheProgramsOwnAccount"][1]),
            ("theAccountNamedWinCreate",
             any("win_create" in (st.get("why") or "") for st in loads),
             "failing why: %s" % [(st.get("why") or "")[:260] for st in loads]),
        ]
        print("  -- what this control owes --")
        for tag, ok, why in wanted:
            if not ok:
                worst += 1
            print("  %-5s %-44s %s" % ("ok" if ok else "FAIL", tag, why))
        for control in ("wipe-between", "fresh-profile"):
            loads = run_world(control=control, url=args.url, boots=args.boots,
                              headed=args.headed)
            bad = report("control %s (every load meets a fresh volume)" % control, loads,
                         shared_volume=False)
            # A CONTROL THAT FAILS IS THE RIG FAILING, NOT THE PRODUCT. Both controls remove the
            # one difference the healthy run is about, so a red here says the run is measuring
            # something else and its verdict about the volume may not be believed.
            if bad:
                print("  THE RIG IS NOT TRUSTWORTHY: this control removes the stale volume, so it "
                      "must come up clean. A red here means the second load fails for a reason "
                      "that is not the volume.")
            worst = max(worst, bad)
        return 3 if worst else 0

    loads = run_world(control=None, url=args.url, boots=args.boots, headed=args.headed)
    bad = report("%d consecutive loads over ONE volume" % args.boots, loads)
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
