#!/usr/bin/env python3
"""The check harness. One entry point, one registry, one definition of inversion.

scripts/serve.py owns the server and the one definition of COOP/COEP. scripts/cdp.py owns
the only CDP driver. This file opens no socket of its own and writes no second driver.

Every phase binds its own server in-process on port 0, and there is no --port or --url. That
removes port collisions, someone-else's-server and a stale server left running from the set of
things this harness can be wrong about, rather than detecting them afterwards.

    scripts/check.py                       # the suite
    scripts/check.py --list
    scripts/check.py --controls
    scripts/check.py --only boot
    scripts/check.py --prove-failure       # invert every invertible expectation, and
                                           #   re-run the isolation-sensitive ones unisolated
    scripts/check.py --negative no-isolation
    scripts/check.py --negative kernel-stall
    scripts/check.py --bless               # record today's min_expectations as the floor

--prove-failure proves three things: that every inversion fires, that those failures reach the
report, and (gate I5) that the report would carry them to a non-zero exit status. It exits 0 when
the proof succeeded - non-zero is reserved for a proof that failed. It does not prove the
measurement is coupled to the subject: an assertion over a constant still inverts and still
fires. Only --negative closes that.
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import dataclasses
import datetime
import difflib
import functools
import http.server
import inspect
import io
import itertools
import json
import pathlib
import re
import shutil
import signal
import socket
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import (
    Any,
    Callable,
    Dict,
    Iterator,
    List,
    Mapping,
    NamedTuple,
    NoReturn,
    Optional,
    Tuple,
)

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent

#: The subject, resolved from this file and never from --root. matches_disk compares what the
#: server returned against THIS tree, so a run pointed at a stale or foreign copy of www/ cannot
#: report clean: comparing the server with its own document root compares it with itself
#: (CLAUDE.md, harness honesty). A phase serving a fixture-built tree carries its own canonical
#: root, because there the fixture's self-verification is the pin.
CANONICAL = REPO / "www"


class Root:
    """The document roots a check can declare. Two, because the trees genuinely differ.

    WWW is what a user's browser is pointed at, and is what --root may override.

    REPO exists because `www/m0.html` imports `/src/abi.mjs` and
    `/bench/syscall-contention/summarise.mjs`: the syscall numbers, the SAB offsets and the
    percentile rules have exactly one definition each, imported by the kernel, the process stub
    and the page alike (CLAUDE.md, code conventions), and `src/` sits outside the server root.
    Copying them into www/ is the hand-synced-copy defect this project names first, so the page
    is served from the repository root instead - the same choice
    bench/syscall-contention/probe.py:4-6 already made.

    REPO is resolved from this file, like CANONICAL, and no flag overrides it: there is no
    --root for it to be wrong about, which is why serving it and byte-comparing against it is
    not the server-compared-with-itself defect that _assert_serving's canonical= argument exists
    to prevent. The byte-compare still earns its keep - a partial read or a transforming proxy
    would fail it.
    """

    WWW = "www"
    REPO = "repo"


ROOTS = (Root.WWW, Root.REPO)

#: The committed ratchet for min_expectations. A declaration the eroding edit can also lower is
#: not a floor; a data file is a reviewable diff (docs/designs/REVIEW-FINDINGS.md:649, item (2)).
FLOORS = HERE / "check_floors.json"

if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import affected  # noqa: E402  - the one derivation of "which checks can a change reach"
import cdp  # noqa: E402  - scripts/ is sys.path[0] when this file is the entry point
from cdp import CDPError, Session  # noqa: E402
from serve import (  # noqa: E402
    EDIT_PREFIX, HOST_PREFIX, ISOLATION_HEADERS, PROCESS_REALM_CSP, PROCESS_REALM_PREFIX,
    Handler, Server,
    BUILD_MANIFEST_PATH as BUILD_MANIFEST_NAME,
    BUILDCONF_PATH as BUILDCONF_NAME,
)
# M11's pixel reader. A `backdrop-filter` is applied by the compositor and is unreachable from
# script — `getImageData` reads a canvas and a DOM rasteriser applies no filter at all — so the one
# honest source for "did the glass blur" is a screenshot. `bench/m11-glass/probe.py` imports the
# same three functions, so the threshold it chose and the assertion made here are one arithmetic.
from png import (  # noqa: E402
    Image as Png, band_profile, local_range, transition,
)

#: Pinned to the machine every figure in docs/CONSTRAINTS.md was measured on: dpr 2, desktop.
#: cdp.py's emulate_device defaults mobile=True (cdp.py:236-238), which is wrong for a desktop
#: OS, and constraint 36 states the blur budget "at dpr 2" - measuring at dpr 1 measures a
#: different machine from the one the constraints were written on (CLAUDE.md:184).
VIEWPORT_WIDTH = 1280
VIEWPORT_HEIGHT = 820
VIEWPORT_SCALE = 2.0

#: Chrome asks for this on every navigation and www/ does not contain it. Keyed on the exact
#: request path the server recorded, never on a substring of a console message. An entry nothing
#: requested is reported as a dead allowance in the trailer's notes, so the list cannot accrue
#: unnoticed; an entry that now answers 200 IS a failure, because it would pre-forgive a real 404.
#: A 404 the suite forgives, keyed on the path. M3's provider capability probe deliberately asks
#: for an object that is not there, because a probe that only ever saw a present object could not
#: show it refuses a missing one — so the 404 is the measurement, not an accident. One path, used
#: by both the probe and the usr-404 control, so there is one allowance rather than two.
PROBE_MISSING_PATH = "/src/does-not-exist.mjs"
#: `scripts/publish.py` GENERATES the build manifest and the repository carries none, so every
#: serving in this suite answers 404 for it and an absent manifest must not refuse a boot (359).
#: The path is `src/abi.mjs`'s `BUILD_MANIFEST`, DERIVED through `scripts/serve.py`'s `abi_const`
#: rather than typed: a literal here goes on matching a name the ABI no longer uses, so the 404 it
#: allows would be allowed for the wrong path and the real manifest's absence would go unnoticed.
BUILD_MANIFEST_PATH = "/" + BUILD_MANIFEST_NAME

#: THE STORAGE FLAG, WHOSE ABSENCE IS THE LOCAL ANSWER AND NOT A DEFECT (395). `scripts/publish.py`
#: WRITES it into a bundle and the repository has no copy, so every serving in this suite 404s it —
#: the same standing as `/build.json` above, and DERIVED through `scripts/serve.py` for the same
#: reason that one is: a literal here would pre-forgive a 404 for a path nothing requests.
#:
#: IT BELONGS IN THE FLAT LIST AND NOT IN `ALLOWED_404_BY_ROOT`, which is the test those three
#: entries fail: `/www/shell.mjs` answers 200 under the repository root and 404 under `www/`, so its
#: allowance has to be scoped or it forgives a real 404. This file is absent under EVERY root, so an
#: unscoped allowance keeps its teeth — there is no root where a 200 here would be correct.
BUILDCONF_404 = "/" + BUILDCONF_NAME

#: Edit mode's capability probe, whose 404 is the ANSWER and not a fault — the same standing as
#: `BUILDCONF_404` above and for the same reason. The kernel asks the origin whether it will take a
#: write (`probeEdit`), because `check_landing` forbids selecting a mode by query parameter and the
#: origin's own answer is the only channel left. No serving in this suite passes `--edit`, so every
#: boot asks and every ask 404s; without this entry that is 135 witnesses across 39 checks.
#:
#: Unscoped for `BUILDCONF_404`'S TEST: the prefix is not a real directory in any tree, so there is
#: no root under which a 200 here would be correct. DERIVED through `serve.py`'s `abi_const`, so a
#: renamed `EDIT_PREFIX` stops forgiving the old spelling instead of silently forgiving both.
EDIT_PROBE_404 = EDIT_PREFIX

#: The host mount's capability probe, whose 404 is the answer and not a fault — `EDIT_PROBE_404`'s
#: standing exactly. No serving in this suite passes `--host-dir`, so every boot asks and every ask
#: 404s; without this entry that is 131 witnesses across 39 checks. Unscoped for the same reason:
#: the prefix is not a real directory in any tree, so no root makes a 200 here correct.
HOST_PROBE_404 = HOST_PREFIX

ALLOWED_404 = (
    "/favicon.ico", PROBE_MISSING_PATH, BUILD_MANIFEST_PATH, BUILDCONF_404, EDIT_PROBE_404,
    HOST_PROBE_404)

#: A 404 THAT IS A PROPERTY OF THE DOCUMENT ROOT AND NOT OF THE TREE, which the flat list above
#: cannot express: its own rule is that a path answering 200 is a failure, because the allowance
#: would pre-forgive a genuine 404 — and `/www/shell.mjs` answers 404 under `www/` and 200 under
#: the repository root, so it belongs in neither column of that rule unqualified.
#:
#: SCOPING KEEPS THE RULE'S TEETH IN BOTH DIRECTIONS. Under `Root.WWW` the path must 404 or the
#: allowance is reported dead; under `Root.REPO` it is not allowed at all, so a shell this suite
#: could not fetch is still an unexpected non-200 there.
SHELL_MODULE_PATH = "/www/shell.mjs"
#: THE SECOND PATH WITH THAT PROPERTY, AND FOR THE SAME REASON. `www/index.html` reads the build
#: manifest in its classic block, and the path and the parse are `src/abi.mjs`'s (359) — so the
#: page asks for that module directly, which answers 404 under `www/` and 200 under the repository
#: root exactly as the shell does.
ABI_MODULE_PATH = "/src/abi.mjs"
#: THE SITE'S MARK, WITH THAT PROPERTY FOR THE THIRD TIME. `www/index.html` declares its icons at
#: absolute `/www/favicon-*.png`, which is the path the deployed origin serves — the page lands at
#: the root there and the mark does not — so under `www/` they 404 exactly as the shell does.
#:
#: ONE PATH, measured rather than reasoned. Chrome fetches the `rel="icon"` and does NOT fetch the
#: `apple-touch-icon`, which here is the same file — so this is one row even though the page
#: carries two, and a second entry would be an allowance nothing requests that `allowance_notes`
#: reports dead on every run.
ICON_PATHS = ("/www/favicon.png",)
#: THE BOOT SCREEN'S ARTWORK, WITH THAT PROPERTY FOR THE FOURTH TIME. `www/index.html` draws the
#: photograph at absolute `/www/splash.png` — constraint 459's screen, which is the page's first
#: paint and not something a boot reaches — so under `www/` it 404s exactly as the mark above does.
#:
#: IT IS NOT FOLDED INTO `ICON_PATHS`: one is the mark a browser puts in a tab and this is the
#: artwork the boot screen is made of, and a dead allowance is reported per path, so a merged tuple
#: would report one subject's absence under the other's name.
SPLASH_ART_PATH = "/www/splash.png"
ALLOWED_404_BY_ROOT: Dict[str, Tuple[str, ...]] = {
    Root.WWW: (SHELL_MODULE_PATH, ABI_MODULE_PATH, SPLASH_ART_PATH) + ICON_PATHS,
}

#: Every allowance, for the two readers that are already keyed on a status the server recorded and
#: so cannot pre-forgive anything: `_unclaimed` intersects with this serving's own non-200s, and
#: `allowance_notes` reports an entry nothing requested.
ALL_ALLOWED_404 = ALLOWED_404 + tuple(
    path for paths in ALLOWED_404_BY_ROOT.values() for path in paths)


def _allowed_404(root: str = "") -> Tuple[str, ...]:
    """The 404s one document root forgives: the universal ones, plus that root's own."""
    return ALLOWED_404 + ALLOWED_404_BY_ROOT.get(root, ())

#: Statuses that mean the server served what was asked for. 206 joined 200 when scripts/serve.py
#: learned single byte ranges: the `local` storage provider is this server, so a ranged block read
#: is a SUCCESS and counting it as "a file this tree does not serve" turned every /usr mount into
#: 14 witness failures. A 206 body is a FRAGMENT, so it is deliberately not byte-compared against
#: disk below — comparing a 64-byte range to a 36 kB file would fail for the wrong reason.
SERVED_OK = (200, 206)




class ServeError(RuntimeError):
    """The server is not serving the tree the harness was pointed at.

    `reason` is a code, not prose: --negative scores its gate expectation on it, so any
    ServeError at all must not satisfy a control that names one specific gate.
    """

    def __init__(self, message: str, *, reason: str = "") -> None:
        super().__init__(message)
        self.reason = reason


class Gate:
    NO_SUCH_ROOT = "no-such-root"
    #: One code per condition, never one code for three. --negative empty-root names the gate it
    #: expects, so a shared code would let a connection reset or a 404 satisfy a control whose
    #: whole subject is a root with no index.html.
    FETCH_FAILED = "fetch-failed"
    HTTP_STATUS = "http-status"
    NO_DOCUMENT = "no-document"
    WIRE_HEADERS = "wire-headers"
    NOT_THIS_TREE = "not-this-tree"
    UNREADABLE = "unreadable-canonical"
    FIXTURE = "fixture"


#: Set by every urllib fetch in this file and by nothing else, so a recorded response can say who
#: asked for it. Env.request reads only what the browser requested: a header assertion satisfied
#: by the harness's own fetch is an assertion about the harness.
HARNESS_REQUEST_HEADER = "X-Webos-Harness"
BROWSER = "browser"
HARNESS = "harness"


def _harness_get(url: str, timeout: float = 10.0):
    return urllib.request.urlopen(
        urllib.request.Request(url, headers={HARNESS_REQUEST_HEADER: "1"}), timeout=timeout)


class Served(NamedTuple):
    """One recorded response, as it went on the wire."""

    path: str
    status: int
    headers: Dict[str, str]
    requester: str


def _mapped(root: pathlib.Path, path: str) -> pathlib.Path:
    """The file a request target resolves to. "/" -> root/index.html, "/d/" -> root/d/index.html.

    Used by matches_disk and by the witness. Env.request matches on the path as requested
    instead, because a check asserting on response headers is asserting about a request.
    """
    target = urllib.parse.unquote(urllib.parse.urlsplit(path).path)
    if target.endswith("/"):
        target += "index.html"
    return root.joinpath(target.lstrip("/"))


class Serving:
    def __init__(self, base: str, root: pathlib.Path, canonical: pathlib.Path, isolated: bool,
                 log: List[Served], lock: threading.Lock) -> None:
        self.base = base
        self.root = root
        #: What the wire is compared against, independent of what this server was told to serve.
        self.canonical = canonical
        self.isolated = isolated
        self._log = log
        self._lock = lock

    def responses(self) -> Tuple[Served, ...]:
        with self._lock:
            return tuple(self._log)

    def last(self, path: str, requester: str = BROWSER) -> Served:
        for served in reversed(self.responses()):
            if served.path == path and served.requester == requester:
                return served
        raise ServeError(
            "the %s never requested %r, so there is no response to read that says anything "
            "about it. The server served: %s"
            % (requester, path, ", ".join(sorted(
                {"%s to the %s" % (s.path, s.requester) for s in self.responses()})) or "nothing"))

    def non_200(self) -> Tuple[Served, ...]:
        return tuple(s for s in self.responses() if s.status != 200)

    def matches_disk(self, path: str) -> bool:
        """Re-fetch and byte-compare against the mapped file under the CANONICAL root.

        Not under `self.root`: that is the directory this server was handed, so comparing
        against it compares the server with itself and the detector can never fire. Proves
        "what this server returns is the subject this harness claims to measure", not "these
        exact bytes reached the page". A server returning different bytes on a second read
        would defeat it; not a mode SimpleHTTPRequestHandler has.
        """
        on_disk = _mapped(self.canonical, path)
        if not on_disk.is_file():
            return False
        try:
            with _harness_get(self.base + path) as response:
                body = response.read()
        except (urllib.error.URLError, OSError):
            return False
        try:
            expected = on_disk.read_bytes()
        except OSError as error:
            # Not False: "the file does not match" and "the harness cannot read the file it
            # compares against" are different facts, and reporting the second as the first turns
            # a broken harness into a product failure at exit 1.
            raise ServeError(
                "the harness cannot read %s, which is what it compares the wire against, so this "
                "run is not evidence about this tree: %s" % (on_disk, error),
                reason=Gate.UNREADABLE) from error
        return body == expected


def _recording_handler(isolate: bool, log: List[Served], lock: threading.Lock,
                       csp: bool = True):
    """A per-server Handler subclass.

    Per-server and not Handler itself: Handler.isolate (serve.py:45) is a class attribute and
    os.chdir (serve.py:81) is process-global, so two servers in one process would share both.
    The root arrives through functools.partial(.., directory=..) instead.
    """

    class Recording(Handler):
        pass

    Recording.isolate = isolate
    # M6's second control, per server for the reason `isolate` is: both are class attributes on
    # serve.py's Handler, and two servers in one process would otherwise share them.
    Recording.csp = csp

    def send_response(self, code, message=None):
        self._recorded_status = int(code)
        self._recorded_headers = {}
        Handler.send_response(self, code, message)

    def send_header(self, keyword, value):
        # Accumulated here, reported in end_headers: the isolation headers are appended inside
        # Handler.end_headers (serve.py:47-53), so a recorder that only hooks send_response
        # sees the status and the path but never COOP/COEP.
        if getattr(self, "_recorded_headers", None) is None:
            self._recorded_headers = {}
        self._recorded_headers[str(keyword)] = str(value)
        Handler.send_header(self, keyword, value)

    def end_headers(self):
        Handler.end_headers(self)
        with lock:
            log.append(Served(
                path=self.path,
                status=int(getattr(self, "_recorded_status", 0)),
                headers=dict(getattr(self, "_recorded_headers", None) or {}),
                requester=HARNESS if self.headers.get(HARNESS_REQUEST_HEADER) else BROWSER,
            ))

    def log_message(self, fmt, *args):
        # serve.py:61-62 writes every request line to stderr, which would interleave with the
        # report. Dropped only because the structured record strictly dominates it: every
        # response's path, status and headers go into `log`, and the witness reports every
        # non-200 and every byte mismatch. Nothing observable is being swallowed.
        pass

    Recording.send_response = send_response
    Recording.send_header = send_header
    Recording.end_headers = end_headers
    Recording.log_message = log_message
    return Recording


@contextlib.contextmanager
def serve(root, *, canonical=None, port: int = 0, isolate: bool = True, csp: bool = True,
          documents: Tuple[str, ...] = ("/",)) -> Iterator[Serving]:
    """A ThreadingHTTPServer on a daemon thread, in this process, on an OS-chosen port.

    No subprocess, so nothing parses a child's stdout and port 0 is readable from
    server_address. Asserts its own isolation mode and EVERY document its checks will navigate
    to, on the wire, before yielding: a control that cannot fire is worse than no control, and a
    check whose page 404s must not get as far as reporting that it measured nothing interesting.
    """
    root = pathlib.Path(root).resolve()
    if not root.is_dir():
        raise ServeError("no such directory to serve: %s" % root, reason=Gate.NO_SUCH_ROOT)
    canonical = pathlib.Path(canonical or CANONICAL).resolve()

    log: List[Served] = []
    lock = threading.Lock()
    handler = functools.partial(
        _recording_handler(isolate, log, lock, csp), directory=str(root))
    # `serve.Server` AND NOT `ThreadingHTTPServer`: the listen backlog is the one thing these
    # pages outgrow, and a 5-deep queue refuses a connection that `fetch` reports as
    # `TypeError: Failed to fetch` (constraint 212). One definition, in serve.py.
    httpd = Server(("127.0.0.1", port), handler)
    bound = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    serving = Serving("http://127.0.0.1:%d" % bound, root, canonical, isolate, log, lock)
    try:
        for document in documents:
            _assert_serving(serving, document)
        _assert_policy(serving, csp)
        yield serving
    finally:
        httpd.shutdown()
        httpd.server_close()
        thread.join(timeout=10)


#: The one response M6's policy has to be on: the script that creates a process realm. Named here
#: so the gate below and `check_m6` cannot disagree about which response they mean.
PROCESS_REALM_SCRIPT = PROCESS_REALM_PREFIX + "process.mjs"


def _assert_policy(serving: Serving, csp: bool) -> None:
    """The second gate before Chrome exists: is M6's policy on the wire, or provably not?

    Both directions, and the second is the point. `--negative no-csp` is satisfied by a loader
    that reached a `data:` module — but a run where the switch silently failed to apply would
    report the policy as broken instead of reporting the control as unapplied, which is the
    harness lying about its own world. So the mode is asserted on the wire, exactly as
    `_assert_serving` asserts COOP/COEP.

    Skipped for a root that has no `src/libos/` — a www-only or fixture tree serves no process
    realm, so there is nothing to carry a policy and nothing to claim.
    """
    on_disk = serving.root / PROCESS_REALM_SCRIPT.strip("/")
    if not on_disk.is_file():
        return
    try:
        with _harness_get(serving.base + PROCESS_REALM_SCRIPT) as response:
            response.read()
            header = response.headers.get("Content-Security-Policy")
    except (urllib.error.URLError, OSError) as error:
        raise ServeError(
            "GET %s%s failed, so this run cannot say whether the process realm is bounded: %s"
            % (serving.base, PROCESS_REALM_SCRIPT, error), reason=Gate.FETCH_FAILED) from error
    if csp and header != PROCESS_REALM_CSP:
        raise ServeError(
            "serve(csp=True) did not put scripts/serve.py's process-realm policy on %s; saw %r, "
            "want %r. A process's module loader would be unbounded and M6's loader half would be "
            "measuring a different system."
            % (PROCESS_REALM_SCRIPT, header, PROCESS_REALM_CSP), reason=Gate.WIRE_HEADERS)
    if not csp and header is not None:
        raise ServeError(
            "serve(csp=False) still sent a policy on %s (%r). The negative control did not "
            "remove what it claims to remove."
            % (PROCESS_REALM_SCRIPT, header), reason=Gate.WIRE_HEADERS)

    dodge = "/%2f" + PROCESS_REALM_SCRIPT.lstrip("/")
    try:
        with _harness_get(serving.base + dodge) as response:
            body = response.read()
            dodged = response.headers.get("Content-Security-Policy")
    except (urllib.error.URLError, OSError):
        # A server that refuses the spelling outright is a server that cannot serve the realm by
        # it either, which is the safe answer and not a finding.
        return
    if not body:
        return
    if bool(dodged) != bool(csp):
        raise ServeError(
            "GET %s returned %d bytes of the process realm's own script with the policy %s, "
            "while %s got it %s. Two spellings of one file must not get two policies: the one "
            "without is a realm whose module loader is unbounded."
            % (dodge, len(body), "absent" if not dodged else "present",
               PROCESS_REALM_SCRIPT, "present" if csp else "absent"),
            reason=Gate.WIRE_HEADERS)


def _assert_serving(serving: Serving, document: str = "/") -> None:
    """The gate that runs before Chrome exists: mode on the wire, document against disk.

    Run once per document a check will navigate to, so a second root or a renamed page cannot
    reach the point where a check reports BROKEN on a blank page instead of the harness saying
    which file is not there.
    """
    try:
        with _harness_get(serving.base + document) as response:
            body = response.read()
            wire = {k.lower(): v for k, v in response.headers.items()}
    except urllib.error.HTTPError as error:
        raise ServeError("GET %s%s returned %s, so there is no document to check"
                         % (serving.base, document, error.code),
                         reason=Gate.HTTP_STATUS) from error
    except (urllib.error.URLError, OSError) as error:
        raise ServeError("GET %s%s failed, so nothing is listening where this run is about to "
                         "point Chrome: %s" % (serving.base, document, error),
                         reason=Gate.FETCH_FAILED) from error

    # The VALUE, not the name. `Cross-Origin-Opener-Policy: unsafe-none` satisfies a
    # presence test and isolates nothing, so the banner would read ISOLATED over a realm
    # where SharedArrayBuffer is undefined (docs/CONSTRAINTS.md constraints 1 and 31).
    # serve.ISOLATION_HEADERS is the one definition of the pair; it is imported, never restated.
    wrong = ["%s: %r (want %r)" % (name, wire.get(name.lower()), want)
             for name, want in ISOLATION_HEADERS if wire.get(name.lower()) != want]
    present = [name for name, _ in ISOLATION_HEADERS if name.lower() in wire]
    if serving.isolated and wrong:
        raise ServeError(
            "serve(isolate=True) did not put COOP and COEP on the wire with the values "
            "scripts/serve.py defines; saw %s. SharedArrayBuffer would be undefined and every "
            "check below would be measuring a different system." % "; ".join(wrong),
            reason=Gate.WIRE_HEADERS)
    if not serving.isolated and present:
        raise ServeError(
            "serve(isolate=False) still sent %s. The negative control did not remove what it "
            "claims to remove." % ", ".join(
                "%s: %r" % (name, wire.get(name.lower())) for name in present),
            reason=Gate.WIRE_HEADERS)

    index = _mapped(serving.root, document)
    if not index.is_file():
        raise ServeError(
            "GET %s%s returned %d bytes but %s does not exist. An empty or wrong root answers "
            "200 with a directory listing, so the status proves nothing. Nothing was measured."
            % (serving.base, document, len(body), index), reason=Gate.NO_DOCUMENT)
    if body != index.read_bytes():
        raise ServeError(
            "GET %s%s does not match %s byte for byte, so this run would be measuring a tree "
            "other than the one it was pointed at." % (serving.base, document, index),
            reason=Gate.NOT_THIS_TREE)


# Registry (§3)


class Control:
    INVERT = "invert"
    NO_ISOLATION = "no-isolation"
    EMPTY_ROOT = "empty-root"
    PATCHED = "patched"
    KERNEL_STALL = "kernel-stall"
    #: M0 (positive control). One reply per process is published with its `Atomics.notify`
    #: dropped, so only the stub's finite re-arm can find it (constraint 46). The check must
    #: still PASS: a re-armed park costs 50 ms of latency and loses nothing, which is what the
    #: re-arm counters measure and why they are not asserted at zero.
    REPLY_WITHOUT_NOTIFY = "reply-without-notify"
    #: M1 (negative control). Removes the SIGPEND check at the dispatcher's syscall entry so
    #: Ctrl-C-style signals cannot land; proof (e) in www/m1.html is the one that must fail.
    #: Installed at boot through the cfg.noSigpend hook, which refuses unless the page asked for
    #: a bench boot (src/kernel/kernel.mjs, same discipline as installStall).
    NO_SIGPEND = "no-sigpend"
    #: M2, stage 1. The commit's data-before-metadata ordering is dropped: the journal record and
    #: its flush land and the staged bytes are discarded, which is the state a crash between the
    #: two steps leaves. fsck must then report corruption. Installed through the cfg.noCowOrder
    #: hook, which refuses unless the page asked for a bench boot (src/kernel/kernel.mjs).
    NO_COW_ORDER = "no-cow-order"
    #: M2, stage 2, and the one that makes stage 1 worth reading. The journal's and the snapshot
    #: image's CRC checks are removed, so a torn tail is ACCEPTED. The torn-journal proof must
    #: start passing a bad image; if it passed either way it was testing nothing.
    NO_CRC = "no-crc"
    #: M3, proof 1's control. `/proc`'s pid listing is served from a cache taken on first read
    #: instead of regenerated, through the cfg.procCache hook (src/kernel/procfs.mjs), which the
    #: kernel refuses without a bench boot. A killed pid must then LINGER in the listing.
    PROC_CACHE = "proc-cache"
    #: M3, proof 2's control. `/usr`'s manifest is pointed at an object that is not there, so the
    #: provider answers 404. The MOUNT must fail and say so; an empty `/usr` that mounted
    #: successfully is the failure this control exists to forbid.
    USR_404 = "usr-404"
    #: M3, proof 3's control. The trace ring is built at 64 KiB instead of 16 MiB, below the floor
    #: trace.mjs enforces, through the cfg.traceBytes hook. At full syscall rate the ring is lapped
    #: and the dropped-record counter must go non-zero AND STILL BE DISPLAYED — which is why the
    #: "counter is displayed" label is in this control's HELD list and not its failed one.
    TRACE_TINY = "trace-tiny"
    #: M3's cross-mount control (constraint 329). `src/fs/vfs.mjs` is served with its pre-fix
    #: absolute-target branch back: a symlink's target resolved against the filesystem's OWN root,
    #: so a link to `/usr/bin` or `/dev` answers ENOENT on the volume holding it. A served-bytes
    #: fixture, because path resolution has no cfg hook and a flag that chose between two
    #: resolution rules would BE a second resolver.
    NO_CROSS_MOUNT = "no-cross-mount"
    #: M4's control. SIGPIPE stops being fatal under SIG_DFL, through the cfg.noSigpipe hook which
    #: deletes it from the kernel's fatal-default SET at boot — data, so the headline path carries
    #: one Set lookup either way and no control branch. `yes | head -1` must then HANG: head exits,
    #: the pipe loses its reader, and yes writes into a pipe nobody reads forever.
    NO_SIGPIPE = "no-sigpipe-signal"
    #: M4b. Every new pty comes up with ISIG cleared, through the cfg.noIsig hook, so the line
    #: discipline recognises no signal characters at all. MILESTONES.md M4's ONE specified
    #: behaviour, removed: Ctrl-C must then fail to reach the foreground group.
    NO_ISIG = "no-isig"
    #: M4b. Parked `poll` calls are never re-evaluated when anything replies, so a blocking poll
    #: can only ever answer from its own timeout. Constraint 42's wake, removed.
    NO_POLL_WAKE = "no-poll-wake"
    #: M4b. `finish` replies to a call whose handler's own side effect already answered it, so one
    #: call gets two replies. The double-reply class, restored.
    NO_FINISH_GUARD = "no-finish-guard"
    #: M4b. A resize still resizes but raises no SIGWINCH. Exists because the clause asserting the
    #: signal could not fail until the stage reported its own -EINTR.
    NO_WINCH = "no-winch"
    #: M5's own control, in MILESTONES.md's words: "make `spawn` return the parent's pid; `ps`
    #: must show one process and the check must fail." Nothing is created and the CALLER'S pid is
    #: the answer, through the cfg.spawnSelf hook. It subverts only a caller that was itself
    #: spawned by a process, so the page's orchestrator still starts the shell and the shell's own
    #: stages are the only thing that goes missing.
    SPAWN_SELF = "spawn-self"
    #: M4a's own control, in MILESTONES.md's words: "Detach the pty; the keystroke must not
    #: appear." A write to the pty master accepts its bytes and discards them, so the window, the
    #: device and the relay all keep working and the pty alone stops being the pty. It is what
    #: tells a real echo from a terminal widget echoing locally.
    PTY_DETACH = "pty-detach"
    #: M8's own control, in `PLAN.md` §5's words: "draw nothing; the pattern assertion must
    #: fail". `win_draw` accepts its batch, counts it and DISCARDS it, through the cfg.noDraw hook
    #: which the kernel refuses without a bench boot. Everything that CARRIES the ops keeps
    #: working — the process sends them, the kernel charges them to the window, the page is told a
    #: window has a surface — so what disappears is the PIXELS and nothing else.
    NO_DRAW = "no-draw"
    #: M9's first control, in `PLAN.md` §5's words: "remove the owner chain; the dialog must fall
    #: behind and the check must fail". A raise moves the window ALONE and leaves the dialogs that
    #: ride with it where they were, through the cfg.noOwnerChain hook.
    NO_OWNER_CHAIN = "no-owner-chain"
    #: M9's second: nothing is ever BLOCKING, so a raise is always granted and no input is
    #: suppressed. It cuts the ENFORCEMENT and leaves the close contract alone, which is how the
    #: two halves of M9 are told apart.
    NO_MODAL = "no-modal"
    #: M6, half one. The realm strip does not run, so a process keeps the whole platform — and
    #: `navigator.storage` over the kernel's own volume above all (constraints 41, 53). Through the
    #: cfg.noLockdown hook, which the kernel refuses without a bench boot and which travels to the
    #: process because that is where the strip lives. MILESTONES.md M6's own control: "Skip the
    #: stripping; the same program must succeed."
    NO_LOCKDOWN = "no-lockdown"
    #: M7's own control, in `PLAN.md` §5's words: "wake only on the first fd in the set; the
    #: two-window case must hang". A parked `poll` evaluates only the FIRST fd of its set, through
    #: the cfg.winFirstFd hook which the kernel refuses without a bench boot. A process has one
    #: futex word and one outstanding call, so that is fatal by construction: the poller's second
    #: window and its pipe can never wake it, and it runs to its own ceiling reporting exactly
    #: which fds did.
    WIN_FIRST_FD = "win-first-fd"
    #: M7. Destroying a parent destroys ONLY the parent, through the cfg.noCascade hook. The
    #: obvious implementation, and the one that leaves a dialog on screen over a window that is
    #: gone — and leaves the caller holding fds for windows the kernel has forgotten, which is the
    #: desynchronisation `win_destroy`'s returned list exists to prevent.
    NO_CASCADE = "no-cascade"
    #: M6, half two. The process realm's Content-Security-Policy is not served, so the module
    #: loader is unbounded again: a COMPUTED `import(expr)` and `eval` both work (constraint 139).
    #: A SERVER switch rather than a query parameter, because a policy is a response header — the
    #: same shape as `no-isolation`, and for the same reason.
    NO_CSP = "no-csp"
    #: M10's first control, in `PLAN.md` section 5's words: "offer only the text format; the
    #: image paste must fail cleanly, not silently paste a path". Every data object offers TEXT and
    #: nothing else, whatever its creator asked for, through the cfg.noTyped hook which the kernel
    #: refuses without a bench boot. The GESTURES still work - the clipboard still publishes, the
    #: drag still runs, the drop still lands - and what disappears is the TYPE, which is the whole
    #: claim of a typed clipboard (constraint 247).
    TEXT_ONLY = "text-only"
    #: M10's second: a drop is never delivered, through the cfg.noDrop hook. The drag half stops
    #: and the CLIPBOARD half must keep working, which is how the milestone's two gestures are told
    #: apart - the same split M9's pair makes between its two halves.
    NO_DROP = "no-drop"
    #: A MOUNTPOINT IS A REAL DIRECTORY ON THE VOLUME BENEATH IT, and it was not. Reported by a
    #: reader who typed `ls /` and got nothing; `cd /usr/..` answered ENOENT on the same cause
    #: (constraint 238).
    NO_MOUNTPOINTS = "no-mountpoints"
    #: M11's own control, and NOT the one `PLAN.md` §5 named. Every glass strip keeps its
    #: isolation, its brightness and its additive layers, and its standard deviation goes to zero:
    #: `blur(0px)`. Only the blur is cut.
    #:
    #: `PLAN.md` asks for `backdrop-filter: none`, which is `--negative no-glass` below and is the
    #: weaker cut. `docs/designs/REVIEW-FINDINGS.md` §8 measured why: removing the property also
    #: removes the isolated group the `plus-lighter` layers blend into, so it moves the pixel by a
    #: measured (31,46,71) for a reason that has nothing to do with blurring. Both are registered
    #: because the comparison IS the finding.
    NO_BLUR = "no-blur"
    #: `backdrop-filter: none` — the control `PLAN.md` §5 named for M11, kept so the record shows
    #: what it does and does not catch. It takes the filter away entirely, so the strips stop
    #: filtering at all and proof 1's "every strip filters" clause goes red with proof 3's pixels.
    NO_GLASS = "no-glass"
    #: A WRAPPER around every window carrying `opacity:.99`. The strips are untouched and still ask
    #: for blur(9px); an ancestor with opacity below 1 establishes a backdrop root and severs the
    #: chain, so the blur silently stops. THE FAILURE WITH NO SYMPTOM, and the one the usual
    #: window-manager instinct causes — fading a window wrapper on open and close.
    SEVER = "sever"
    #: The caption's text-shadow goes. Over a blurred backdrop of unknown luminance a glyph has no
    #: contrast ratio without a halo, and the white side of the seam is where that shows: measured,
    #: the local contrast collapses from 9.3:1 and 8.9:1 to 2.1:1 and 1.7:1.
    NO_HALO = "no-halo"
    #: CONSTRAINT 50 AS A RUNNABLE WORLD: the desktop's black/white step becomes one flat colour.
    #: `blur(flat) == flat`, so the sampled pixel is then identical with the filter on and off and
    #: every pixel clause would pass against a system with no blur at all. This is the control that
    #: shows those clauses are coupled to the SEAM rather than to a constant — which inversion
    #: cannot show, because an assertion over a constant still inverts and still fires.
    FLAT_DESK = "flat-desk"
    #: M12's own control, in `PLAN.md` §5's words: "disable the governor at the same geometry".
    #: Nothing is ever flattened. Every MEASUREMENT still works — the accounting is reported, the
    #: page renders what it is told, both edges still exist as numbers — so what goes is the
    #: acting, which is how this is told apart from the two below.
    NO_GOVERNOR = "no-governor"
    #: Degrade from the TOP of the stack instead of the bottom. The plausible implementation, and
    #: the one that takes the glass from the window the user is looking at. It moves the ORDER
    #: clauses and nothing else: the half of constraint 49 that is a judgement, not an arithmetic.
    TOP_FIRST = "top-first"
    #: The admission input becomes the CURRENT blurred total rather than the all-glass one — the
    #: first version of M12's governor, and the feedback loop it was built to remove. Flattening
    #: lowers the input, which re-admits, which raises it again: the degrade counter climbs on
    #: every run over a desktop nobody touched.
    STALE_COSTS = "stale-costs"
    #: M13's first, and the one a reader would notice: `Win.apply` writes the requested box
    #: straight onto the element, so nothing holds a window inside the desktop. A drag puts a
    #: caption past the edge and leaves it unreachable — and the MIN_W/MIN_H floor goes with it,
    #: because `clampBox` is where that floor lives. A PAGE-SIDE control, not gated on a bench
    #: boot: nothing in `src/wm/` is reachable from a process, and the page is the supervisor.
    NO_CLAMP = "no-clamp"
    #: M13's second: the host tells the kernel the box the process ASKED FOR instead of the one the
    #: clamp settled on. One post changes, the frames are laid out exactly as before, and the
    #: kernel's whole record becomes a geometry no frame ever had.
    STALE_GEOM = "stale-geom"
    #: M13's third: a desktop that changes size re-clamps nothing, which is the world this project
    #: was in until M13 — frames left hanging outside a shrunken desktop with their captions out of
    #: reach, and a kernel still accounting the boxes they used to have.
    NO_RELAYOUT = "no-relayout"
    #: M14's first, and `PLAN.md` §5's own: the snap release threshold collapses onto the arm, so
    #: there is one threshold instead of two and a snapped window will not stay snapped.
    NO_SNAP_HYSTERESIS = "no-snap-hysteresis"
    #: M14's second: a maximized window fills the DESKTOP rather than the work area, so it covers
    #: the taskbar — a window a user cannot get out from under.
    NO_WORKAREA = "no-workarea"
    #: M14's third: the Superbar draws one button per WINDOW instead of one per program, which is
    #: the pre-Windows-7 taskbar and loses the window list with the grouping.
    NO_GROUP = "no-group"
    #: M14's fourth: the kernel accepts a published item list and DISCARDS it, so a shell has
    #: nothing to draw — the desktop's icons, the start menu's programs and a jump list's commands
    #: are all one mechanism, and this is the world where that mechanism carries nothing.
    NO_ITEMS = "no-items"
    #: M15a. The taskbar's thumbnail flyout loses its grace period, so `pointerleave` on the
    #: button closes the panel at once — and the panel sits `TASKBAR_H + 6` px above the bar, so
    #: it closes in the gap the pointer has to cross. Constraint 295's defect, which a reader
    #: reported as "unable to scroll up to focus on a specific process".
    NO_HOVER_GRACE = "no-hover-grace"
    #: M15a. NOT A WORLD AT ALL: a registry control. `audit()` takes its registry and its
    #: milestone list as arguments, so this runs the new rule over a COMMITTED FIXTURE whose
    #: milestone table carries a row no check claims, and the run must raise RegistryError. A rule
    #: that cannot be shown to refuse is a rule nobody has seen work — and "delete a registration
    #: and watch the rule fire" is a source edit nobody re-runs, which certifies itself.
    MILESTONE_UNCHECKED = "milestone-unchecked"
    #: M16's first. `Surface` appends its canvas with no CSS box of its own, so it renders at the
    #: backing store's intrinsic size and stops being its client area. The extent contract (D40),
    #: removed.
    NO_SURFACE_FILL = "no-surface-fill"
    #: M16's second. `files` and `img` ignore `WEV_CLIENT` through their own declared
    #: `--no-resurface` flag: the pre-M16 programs exactly, with a backing store frozen at
    #: whatever the window opened at and CSS-stretched over the frame afterwards.
    CSS_PX_SURFACE = "css-px-surface"
    #: M16's third, and THE UNIT CONTROL. `files` passes its CSS-px constants to `win_surface`
    #: unscaled — today's behaviour — which is a no-op at dpr 1 and a half-size surface at dpr 2.
    FROZEN_SURFACE = "frozen-surface"
    #: M16's fourth: `top` tests `ev.b & WPTR_DOWN` again, which is the pointer's Y read as a
    #: flag word. The one control here whose subject is a defect ALREADY FIXED (`de8a68a`), which
    #: is what makes it a negative control rather than a source mutation — it puts committed code
    #: back into the state a reader hit.
    EV_B_POINTER = "ev-b-pointer"
    #: M16's fifth: `top` DROPS THE PREVIOUS SAMPLE after every `/proc` read, through its own
    #: declared `--forget-samples` flag. No pair is ever comparable, so every figure cell draws
    #: `UNKNOWN_CELL` — the FIRST-SAMPLE PICTURE held permanently. It is the only world that can say
    #: the rate clauses are coupled to the SAMPLING: an assertion over four columns of constants
    #: inverts and fires exactly as happily, so `--prove-failure` cannot answer this on its own.
    FORGET_SAMPLES = "forget-samples"
    #: M17's first, and the only one of its three that selects a world. `Surface` COUNTS the
    #: `DL_CLIP` op and does not apply it (the `setSurfaceControls({noClip})` hook in
    #: src/wm/surface.mjs), so a row scrolled under the header paints over it. The op reaching the
    #: renderer and the pixels being clipped are two facts and this moves only the second.
    NO_CLIP = "no-clip"
    #: M17's second, and NOT in `docs/PLAN-SHELL.md` §M17's list of three: `src/wm/winhost.mjs`
    #: posts the browser's `deltaY` with the surface scale dropped, which is M16's units defect in
    #: the one place M17 could repeat it. It is a no-op at dpr 1 by arithmetic, so it is scored
    #: against this suite's dpr-2 viewport and the ratio is a clause.
    RAW_WHEEL = "raw-wheel"
    #: M17's third, and DECLARED RATHER THAN SELECTED. `docs/PLAN-SHELL.md` §M17 asks for a world
    #: with no end clamp; the clamp is `scrollBy` in src/bin/files.mjs and that program ships no
    #: flag to remove it, so www/m17.html refuses the flag up front with the address. The control
    #: is registered as UNMEASURABLE: what it proves today is that the page will not run the
    #: shipped clamp and report it green.
    UNCLAMPED_SCROLL = "unclamped-scroll"
    #: M17's fourth, declared the same way and for the same reason. `setWheelCoalesce(false)` is
    #: exported from src/kernel/wins.mjs and no boot-cfg branch in src/kernel/kernel.mjs calls it,
    #: so the page asks for the world, MEASURES whether it got it, and throws when the kernel
    #: coalesced anyway. `node bench/m17-wheel/probe.mjs` is the only driver of that world.
    NO_WHEEL_COALESCE = "no-wheel-coalesce"
    #: THE LANDING DESKTOP'S OWN CONTROL, and the drift the page exists to remove, as a world: one
    #: program that draws its own window is added to `HIDDEN_FROM_MENU` in src/bin/desktop.mjs, so
    #: it is in `/usr/bin`, it is in `OPENS_OWN_WINDOW`, and the start menu has no row for it. A
    #: SERVED-BYTES control and not a query parameter, because the product parses no control
    #: parameter (`www/index.html` calls `applyControls({})`) and a page that could be put into a
    #: broken world by its own URL would be a page with a proof mode (constraint 283).
    LAUNCHER_STALE = "launcher-stale"
    #: THE LANDING DESKTOP'S MENU, AS IT STOOD BEFORE THE DECLUTTER: the `OPENS_OWN_WINDOW` guard is
    #: removed from the start-menu loop in src/bin/desktop.mjs, so all 45 programs get a row again
    #: and the 30 that own no window are labelled `<name> (in a terminal)`. A SERVED-BYTES control
    #: for `launcher-stale`'s reason (constraint 283, 290).
    MENU_CLUTTERED = "menu-cluttered"
    #: THE LANDING DESKTOP'S SECOND CONTROL. `ensureDeskDir` still makes the session's Desktop and
    #: no longer copies `/etc/skel/Desktop` into it, which is the state this tree was in before the
    #: skel slice landed — a folder a reader lands on with nothing on it. A SERVED-BYTES control
    #: for `launcher-stale`'s reason: the product parses no control parameter (constraint 283).
    NO_SKEL = "no-skel"
    #: M18's first. `clickBits` in src/wm/winhost.mjs answers a count of 2 for EVERY down record,
    #: so a single click activates a row. A SERVED-BYTES control, like the two below: all three
    #: worlds live in files www/m18.html does not own, and that page parses no control parameter.
    ONE_CLICK_OPENS = "one-click-opens"
    #: M18's second. `OPENS_FILES` in src/libos/std.mjs is emptied, so no extension has a program
    #: and `files` refuses every activation BY THE ROW'S OWN NAME.
    NO_HANDLER_TABLE = "no-handler-table"
    #: M18's third. The surface's `keydown` listener packs the keysym into the BYTE field, which is
    #: the world before `WKEY_*` existed as a separate channel: the arrows reach a program as bytes
    #: no program binds, and every real byte key still works.
    KEYSYM_AS_BYTE = "keysym-as-byte"
    #: M19's first. `compareRows`'s third term is multiplied by the direction — `dir * (byKey ||
    #: byName)`, the naive spelling — so the rows inside a tie group follow the sort instead of
    #: staying ascending. `src/bin/files.mjs`'s own `--stable-sort-off` flag, on argv where the
    #: fixture is spawned: the world lives inside the program, so no boot cfg could reach it.
    STABLE_SORT_OFF = "stable-sort-off"
    #: M19's second. `compareRows`'s FIRST term is inverted, so directories come after files. The
    #: primary and the stable term are untouched, which is what keeps this apart from the above.
    FOLDERS_LAST = "folders-last"
    #: M19's third. The `lstat` goes back inside `if (!isDir)`, which is where it was before M19 —
    #: so a folder has no modification time and the Date modified column is empty on every one of
    #: its directory rows. A column lying about half its rows, as a world.
    NO_DIR_STAT = "no-dir-stat"
    #: M19's fourth. The kernel APPENDS a buttonless move instead of replacing the tail one, so a
    #: hover stream enters the ring record by record. `setHoverCoalesce(false)` is exported from
    #: src/kernel/wins.mjs and NO boot-cfg branch in src/kernel/kernel.mjs consumes a
    #: `noHoverCoalesce` key, so the page asks for the world, MEASURES whether it got it, and
    #: refuses. Registered as UNMEASURABLE with that address, not as a green run over a kernel
    #: that coalesced.
    NO_HOVER_COALESCE = "no-hover-coalesce"
    #: M19's fifth. Every press arms a RUBBER BAND, a row's included, so the arbitration
    #: `src/bin/files.mjs` takes once is removed and no drag session ever begins.
    BAND_FROM_ROW = "band-from-row"
    #: M19a's first, and the ONE of its three that is a declared boot key rather than a patch.
    #: `cfg.noSeed` skips the copy of the read-only base (src/kernel/kernel.mjs), and it is
    #: deliberately NOT bench-gated: the world D40 removes - the file manager's own directory
    #: read-only again - is then re-runnable from a query string with no source edit. It is an
    #: OPT-OUT and not an opt-in, so the product keeps the seed by default.
    NO_SEED = "no-seed"
    #: M19a's second, and CONSTRAINT 28's DEFECT RESTORED: the seed's fresh-volume gate goes, so it
    #: runs on every boot, and the destination is moved aside and the base installed over it. The
    #: edit a reader made on the first boot is then at `/home/nchafy.replaced` and the tree they
    #: come back to is a pristine copy - silent data loss presented as success, which is webxp's
    #: behaviour and the thing D40 had to be gated against.
    RESEED_ALWAYS = "reseed-always"
    #: M19a's third: the seed MOVES the base instead of copying it. Having copied `/usr`, it
    #: removes the mountpoint directory the base sits on from the volume beneath - the plausible
    #: tidy-up once install media has been installed, and precisely the difference between a move
    #: and a copy. `/usr` still resolves through the mount table, so the base still reads and still
    #: refuses; what goes is constraint 238's rule, and `/usr/..` answers ENOENT again.
    SEED_MOVES_BASE = "seed-moves-base"
    #: M20's first: `src/wm/winhost.mjs`'s `contextmenu` handler no longer calls `preventDefault`,
    #: so the browser's own menu is NOT refused. A `win_menu` still reaches the kernel and the
    #: shell still draws the popup, so what moves is the one clause that reads `defaultPrevented`
    #: back off the event. `docs/PLAN-SHELL.md` §M20's first control.
    NO_MENU_GUARD = "no-menu-guard"
    #: M20's second: `WinHost.activateItem` returns before reporting a negative index from a
    #: context menu, which is the plausible mistake — a dismissal looks like nothing happened. The
    #: program is PARKED in `poll` on the fd it raised the menu on, so a swallowed dismissal is a
    #: window that never wakes, and the kernel is left holding a menu it will validate the next
    #: index against. `docs/PLAN-SHELL.md` §M20's second control.
    SILENT_DISMISS = "silent-dismiss"
    #: M20's third: `src/bin/files.mjs` DRAWS the context menu into its own surface instead of
    #: calling `win_menu`. `.window-body` is `overflow: hidden` (`src/wm/aero.mjs`), so a popup a
    #: process paints is clipped at the client edge and the clause reading how far the menu
    #: extends PAST that rectangle must fail. `docs/PLAN-SHELL.md` §M20's third control.
    MENU_IN_SURFACE = "menu-in-surface"
    #: M20's fourth, and the page's own rather than the plan's: a Paste REPLACES a name the
    #: destination already holds. It drops the move's destination pre-check AND the copy's
    #: `O_EXCL`, which is one control over one behaviour expressed at two layers — so the EEXIST
    #: the kernel owes a second paste never arrives and a reader's own file is overwritten by a
    #: paste that reports success.
    PASTE_CLOBBERS = "paste-clobbers"
    #: M21's first: `src/bin/files.mjs` drops the occupied-origin pre-check before a Restore's
    #: `rename`. `vfs.rename` has no `RENAME_NOREPLACE` and over a plain file refuses NOTHING — it
    #: deletes the standing entry, decrements nlink and FREES the inode in one journal record
    #: (`bench/m21-bin/probe.mjs`: `renameRefused: null`, `freedInode: 8`, `clobbered: true`) — so
    #: the `lstat` this control removes is the only test there is, and the world is a reader's own
    #: file destroyed by a restore that reports success. `docs/PLAN-SHELL.md` §M21's first control.
    RESTORE_OVERWRITES = "restore-overwrites"
    #: M21's second: the drag offers `DOBJ_EFFECT_COPY` whatever the modifier is and wherever the
    #: row is, so the EFFECT stops being a function of the gesture. `docs/PLAN-SHELL.md` §M21's
    #: second control, and it must move the MOVE half alone — the Ctrl half asks for a copy either
    #: way, which is what makes the pair of clauses a pair.
    MOVE_FORCED_COPY = "move-forced-copy"
    #: M21's third: F5 serves the rows already in hand instead of re-reading the directory. The
    #: keysym still arrives and `refreshes` still rises, which is the whole design of this world: a
    #: refresh that COUNTS and does not re-list is indistinguishable from a working one except by
    #: content. `docs/PLAN-SHELL.md` §M21's third control.
    STALE_LISTING = "stale-listing"
    #: M22's first: the shell REMEMBERS its tray rows instead of deriving them from `host.frames`
    #: every `sync`, so an icon outlives the process that published it — the classic tray defect.
    #: The shipped shell has no withdrawal step to skip (`trayRows()` is derived), so the world is
    #: built in `www/m22.html` at the one place it could live, which that page records.
    #: `docs/PLAN-SHELL.md` §M22's first control.
    TRAY_OUTLIVES = "tray-outlives"
    #: M22's second: `.taskbar-band` keeps `overflow: hidden`, which is what it had while its own
    #: comment claimed it scrolled. The world is NARROWER than it looks and that is measured: a
    #: programmatic `scrollLeft` still works under `hidden` in both engines, so the chevrons and
    #: `revealSlot` go on working and the clause that dies is the DRIVEN WHEEL.
    #: `docs/PLAN-SHELL.md` §M22's second control.
    BAND_CLIPS = "band-clips"
    #: M22's third: `src/bin/editor.mjs`'s save writes `[saved]` to the WINDOW fd and touches the
    #: filesystem not at all — the defect this milestone retires, restored through that program's
    #: own declared `--save-to-window-fd` flag. The BYTES clauses must fail and EVERY DRAWING clause
    #: must hold, which is exactly how the defect shipped. `docs/PLAN-SHELL.md` §M22's third.
    SAVE_TO_WINDOW_FD = "save-to-window-fd"
    #: M23's first: `www/m23.html` wraps `Surface.prototype.replay` to drop the payload map, so
    #: every `DL_BLIT` arrives with no pixels behind it. The RENDERER's world — the shape of every
    #: way the payload side-channel can fail — so the pixel clauses die and every errno clause
    #: holds, because the refusals are the kernel's. `docs/PLAN-SHELL.md` §M23.
    #: M24's one: `bench/m24-dpkg/page.html?no_install=1` tells the orchestrator to skip installing
    #: THE SAMPLE PACKAGE and nothing else, so every clause that depends on the install having
    #: happened must fall and every other clause must hold. It is the world a reader is in before
    #: they install anything, which is why it is the control: the proof's first clause is that
    #: `hello` CANNOT run, and without a world in which the later clauses also cannot pass, that
    #: first clause is the only thing separating this check from one that would be green for a
    #: program shipped in `/usr/bin` all along.
    NO_INSTALL = "no-install"
    NO_PAYLOADS = "no-payloads"
    #: M23's second: `m23blit --no-refusals` makes none of the six bad calls, which is what says the
    #: errno clauses are coupled to those calls and not to a constant. The PICTURE must still draw.
    NO_REFUSALS = "no-refusals"
    #: M23's third: `m23blit --whole-payload` writes a payload that IS a whole bitmap where the
    #: EBADMSG attempt wants a torn one, so the kernel has nothing to refuse and the batch it rode
    #: is drawn. The DEFECT seen from the program's side, as against `blit-unvalidated`, which is
    #: the same defect seen from the kernel's.
    WHOLE_PAYLOAD = "whole-payload"
    #: M23's fourth: `files --no-thumbs` decodes nothing. R26's FALLBACK is what must hold —
    #: `everyRowDrewAPictureOrItsTypeIcon` stays green, because a row with no picture keeps the icon
    #: it would have had and a blank cell is a different number.
    NO_THUMBS = "no-thumbs"
    #: M23's fifth, and the one `docs/PLAN-SHELL.md` §M23 names: the kernel FORWARDS a payload
    #: `decodeBitmap` refuses instead of answering -EBADMSG. `setBlitValidated` is exported from
    #: `src/kernel/calls.mjs` and nothing calls it, so the world is built out of the SERVED BYTES of
    #: that file (`repo_fixture`) rather than through a boot cfg key that does not exist. Scoped to
    #: the bytes: EBADF, EINVAL, ENOTSUP and ENOENT are unmoved and a well-formed blit still draws.
    BLIT_UNVALIDATED = "blit-unvalidated"
    #: M25's first: `files --arrange-loose` holds the raw PIXEL a drop landed on instead of a CELL,
    #: which is constraint 284's own defect restored through that program's declared flag. A pixel
    #: has no square to reserve, so the next re-flow lays an auto-laid-out item straight over it.
    ARRANGE_LOOSE = "arrange-holds-pixel"
    #: M25's second: the two gestures CONFLATED, so tidying an icon moves the file. A served-bytes
    #: fixture over `src/bin/files.mjs` and not a flag — a mode that conflates a picture with a
    #: filesystem operation is a defect rather than something to ship a switch for.
    TIDY_MOVES_FILE = "tidy-moves-file"
    #: M25's third, and the only one in this suite aimed at the HARNESS rather than at the product:
    #: `leave_tree=1` keeps the fixture tree and the loaded Bin in the session's shared copy instead
    #: of removing them. One browser, one origin, one OPFS — so a proof that keeps what it made
    #: hands the next check a directory the product opens with 15 files in it. Inversion cannot
    #: close that clause: it would fire over a page that never built a tree at all.
    LEAVES_ITS_TREE = "leaves-its-tree"
    #: M27's one control, and it is the KERNEL's rather than a program's or a served fixture's: with
    #: `envShared` the kernel's `spawn` hands a child its parent's OWN environment map instead of
    #: `new Map(parent.env)`. POSIX's contract broken, so a child's `export` edits the shell that
    #: started it — and, measured, a child's TEARDOWN then clears its parent's environment too,
    #: because `slot.env.clear()` is clearing the one map both of them hold.
    ENV_SHARED = "env-shared"
    #: M26's: `arrangeDrop` requires `dragged` again, and `dragged` is set only by a `startDrag`
    #: that PUBLISHED a data object — so moving an icon becomes conditional on the icon having bytes
    #: to offer. That is how it shipped, and it is why half a desktop's icons could not be dragged
    #: anywhere while every other clause in `check_m14` was green. A served-bytes fixture over
    #: `src/bin/files.mjs`, because `www/m14.html` parses no control parameter for it and a
    #: product flag for "arrangements only work for files" would be a switch for a defect.
    ARRANGE_NEEDS_BYTES = "arrange-needs-bytes"
    #: M27's, and it is a MEASURED defect restored rather than one imagined. The served
    #: `src/kernel/hostfiles.mjs` reclaims a gesture's staged bytes the instant the drop is
    #: delivered, which is how the first version worked: the staged file's lifetime was the data
    #: object's. `src/bin/files.mjs` closes the drop fd in a `finally` BEFORE the loop that copies
    #: the bytes — correct for an ordinary drag, whose paths name the reader's own files, which do
    #: not depend on the object — so the reclaim deleted the staged file between the read of its
    #: NAME and the read of its CONTENTS. The symptom was a drop that staged, delivered, queued its
    #: event and landed nothing, with no error anywhere and the refusal visible only inside a
    #: process that never exits. A served-bytes fixture because there is no product flag for it and
    #: there must not be: a lifetime that races the receiver is not a mode to ship a switch for.
    STAGE_FREED_EARLY = "stage-freed-early"
    #: M28's second, and it is THE DEFECT AS IT SHIPPED. `82f4e7c` split one refusal counter
    #: into four and typed `r` for `at`; a module is strict, `deliver`'s loop is not inside a
    #: `try`, and `handle()` turns a throw into `panic` — so reporting ONE refused file marked
    #: every live process ST_KDOWN. A served-bytes fixture for `STAGE_FREED_EARLY`'s reason:
    #: there is no product flag for a typo and there must not be one.
    REFUSAL_COUNTER_UNDECLARED = "refusal-counter-undeclared"
    #: M29's three, and they are THE OWNER'S OWN THREE SENTENCES restored one at a time — "i can't
    #: edit the existing text. i can only append. it also loads at bottom of file instead of top.
    #: also, we should introduce scrolling." Each is a FLAG `src/bin/editor.mjs` declares, on
    #: `--save-to-window-fd`'s precedent and `src/bin/files.mjs`'s `--no-drain`: the world lives
    #: inside the program, so a served fixture would be patching the thing the flag already names
    #: and a control nobody can re-run is a control nobody re-runs.
    APPEND_ONLY = "append-only"
    #: M29's second: the document opens with the caret on the LAST line and the viewport scrolled to
    #: it. The world is the OPENING POSITION and nothing else — every edit still lands at the caret
    #: and every wheel still clamps — which is what scopes it to proof 1.
    CARET_AT_END = "caret-at-end"
    #: M29's third: the scroll offset is not bounded ABOVE, so a wheel runs the document off the
    #: bottom of the window and the caret with it. The lower bound stays, which is what makes this
    #: the narrow world rather than "the scroll is broken": both edges are asserted separately, so a
    #: control that dropped both would not say which clause belongs to which edge.
    NO_CLAMP_SCROLL = "no-clamp-scroll"
    #: M29's fourth, and it is the owner's fourth sentence: "the scrolling works, but i think we
    #: should keep the scroll bars as well." The thumb is DRAWN AT ITS TRACK'S START whatever the
    #: offset is, so a reader sees two bars and still cannot tell where in the file they are — a
    #: control that looks live and is not, which is this program's own named defect. The DRAG still
    #: works under it, which is what scopes the world to the POSITION clauses.
    THUMB_AT_TOP = "thumb-at-top"
    #: The landing page's capability worker, STOPPED, and its one reason DISCARDED — the world a
    #: reader met in Firefox and reported as "3 required capabilities missing". Three capabilities
    #: are probed inside one dedicated worker (www/index.html:166), so a worker that never ran
    #: leaves all three UNMEASURED; the pre-fix failure paths resolved `{error: true}` and
    #: `{timeout: true}`, discarding the reason, and each row then fell back to its own "this
    #: capability is absent" string. ONE fault rendered as THREE MISSING capabilities, pointing a
    #: reader at OPFS and Atomics when neither had been asked (constraint 348).
    WORKER_UNMEASURED = "worker-unmeasured"
    #: M32's first, and it is D7's own negative control written as a flag: the census stops
    #: reporting `ring dropped` and `I missed`, which MILESTONES.md §D7 states in as many words —
    #: "a trace view that silently drops records shows a clean picture of a broken system". It is
    #: the NARROW world deliberately: the trace is still read, still paired and still drawn, so
    #: every clause except the two that read those two figures must hold.
    NO_CENSUS = "no-census"
    #: M32's second: an exit whose entry was overwritten is dated from the window's own start stamp
    #: instead of having its figure withheld. The invented duration is **0.0 us**, measured in
    #: `bench/m32-strace/probe.mjs` — a call that reads as having returned instantly, where a
    #: withheld figure reads as one the window cannot account for. Scored on `orphansDated`, which
    #: is 0 in every honest run: `orphanExits` moves in BOTH worlds and so cannot tell them apart.
    NAIVE_PAIRING = "naive-pairing"
    #: The framebuffer milestone's own control, forwarded to `src/bin/fbtest.mjs`'s argv as `-s 1`:
    #: ONE whole-frame data object instead of four strips. The frame is then written in four
    #: `DOBJ_F_APPEND` chunks and `DataMgr.set` recopies the whole held payload on each one -
    #: 392,424 bytes a frame, which `shapeOf(1).appendCopy` derives. It is still five syscalls a
    #: frame, so what must move is the shape and the blit count and nothing else: the call count,
    #: the frame rate, the pixels and the renderer's own cost are identical in both worlds, which
    #: is the finding rather than a weakness in the control.
    ONE_OBJECT_FRAME = "one-object-frame"
    #: M37. The SERVED copy of `src/bin/doom.mjs` addresses a strip payload by the FRAME row
    #: instead of the row within the strip, so rows 0..49 are written into all four payloads
    #: and rows 50..199 of every one of them are never touched -- a quarter of the frame,
    #: drawn four times. Every count the program reports is unmoved, because `paintSpan`
    #: writes the same number of pixels to the wrong places, so what must break is the
    #: picture and nothing else.
    FRAME_ROW_OFFSET = "frame-row-offset"
    #: M36. The four observability programs open their windows and draw NOTHING into them, because
    #: each is spawned with a flag it does not have and refuses its own argv.
    #:
    #: It is the control CLAUDE.md names: "an inert frame and a working one are the same picture",
    #: so a check that counted four frames, or diffed four screenshots against a dark desktop,
    #: would pass over four empty rectangles. What must move is the drawing and the windows; what
    #: must HOLD is the boundary - a program that refused a flag is still a program the kernel
    #: admitted, loaded into a stripped realm with a one-entry import allowlist. A control that
    #: moved both halves would prove neither, and that asymmetry is the whole design.
    #:
    #: A flag they do not have, rather than four served patches to four draw paths. All four
    #: answer `unknown option` with `exit: 2`, measured, so one query parameter produces the world
    #: for all four. Four separate patches would be four controls wearing one name, and a control
    #: that cannot say which of four things it moved verifies nothing about any of them.
    INERT = "inert"
    #: M38. `screensaver` spawned with `--draw-nothing`, a flag it does not have, so it refuses its
    #: own argv and exits and NO window takes the saver role. It is `INERT`'s shape over one program
    #: and it is a SEPARATE member rather than a second `expects` on that entry: sharing the name
    #: would couple m38's declared subset to m36's four programs, so a change to either control's
    #: world would move the other's expectations with nothing saying which.
    #:
    #: The asymmetry it exists for is the `boundary` half — a program that refused a flag still got
    #: a pid and still ran under the stripped realm — plus two clauses about the DESKTOP rather than
    #: the saver (the shell still reserved its strip, the taskbar is still in the document) and one
    #: about the idle counter still being readable with nothing to dismiss. A control that moved
    #: those would be saying only that it had broken something.
    SAVER_DRAWS_NOTHING = "saver-draws-nothing"
    #: M34. Not a world at all: a parser control, `milestone-unchecked`'s shape. `_doc_table_rows`
    #: takes its block as an ARGUMENT, so this runs it over `DOC_ROW_FIXTURE` — a committed page
    #: whose two-column table carries one row separated from its gloss by ONE space — and the run
    #: MUST raise `Unmeasurable` naming that line. A row the predicate skips is indistinguishable
    #: from a row nobody wrote, which is how `src/doc/editor.txt` documented 14 keys while this
    #: harness asserted 13 and nothing said so.
    DOC_ROW_DROPPED = "doc-row-dropped"
    ONCE = "once"


_CONTROL_NAMES = frozenset(
    value for key, value in vars(Control).items() if not key.startswith("_"))

#: registry tag -> the `--negative NAME` runs that tag commits the check to. One definition,
#: read by audit() to require an expectation for each, and by --list/--controls so the column
#: prints what a reader can actually run: `--negative patched` exits 2.
CONTROL_RUNS = {
    Control.NO_ISOLATION: ("no-isolation",),
    Control.EMPTY_ROOT: ("empty-root",),
    Control.PATCHED: ("patched-required", "patched-optional", "patched-no-opfs"),
    Control.KERNEL_STALL: ("kernel-stall",),
    Control.REPLY_WITHOUT_NOTIFY: ("reply-without-notify",),
    Control.NO_SIGPEND: ("no-sigpend",),
    Control.NO_COW_ORDER: ("no-cow-order",),
    Control.NO_CRC: ("no-crc",),
    Control.PROC_CACHE: ("proc-cache",),
    Control.USR_404: ("usr-404",),
    Control.TRACE_TINY: ("trace-tiny",),
    Control.NO_SIGPIPE: ("no-sigpipe-signal",),
    Control.NO_ISIG: ("no-isig",),
    Control.NO_POLL_WAKE: ("no-poll-wake",),
    Control.NO_FINISH_GUARD: ("no-finish-guard",),
    Control.NO_WINCH: ("no-winch",),
    Control.PTY_DETACH: ("pty-detach",),
    Control.WIN_FIRST_FD: ("win-first-fd",),
    Control.NO_DRAW: ("no-draw",),
    Control.NO_OWNER_CHAIN: ("no-owner-chain",),
    Control.NO_MODAL: ("no-modal",),
    Control.NO_CASCADE: ("no-cascade",),
    Control.NO_LOCKDOWN: ("no-lockdown",),
    Control.NO_CSP: ("no-csp",),
    Control.NO_MOUNTPOINTS: ("no-mountpoints",),
    Control.NO_BLUR: ("no-blur",),
    Control.NO_GLASS: ("no-glass",),
    Control.SEVER: ("sever",),
    Control.NO_HALO: ("no-halo",),
    Control.FLAT_DESK: ("flat-desk",),
    Control.NO_GOVERNOR: ("no-governor",),
    Control.TOP_FIRST: ("top-first",),
    Control.STALE_COSTS: ("stale-costs",),
    Control.NO_CLAMP: ("no-clamp",),
    Control.STALE_GEOM: ("stale-geom",),
    Control.NO_RELAYOUT: ("no-relayout",),
    Control.NO_SNAP_HYSTERESIS: ("no-snap-hysteresis",),
    Control.NO_WORKAREA: ("no-workarea",),
    Control.NO_GROUP: ("no-group",),
    Control.NO_ITEMS: ("no-items",),
    Control.NO_HOVER_GRACE: ("no-hover-grace",),
    Control.MILESTONE_UNCHECKED: ("milestone-unchecked",),
    Control.NO_SURFACE_FILL: ("no-surface-fill",),
    Control.FROZEN_SURFACE: ("frozen-surface",),
    Control.CSS_PX_SURFACE: ("css-px-surface",),
    Control.EV_B_POINTER: ("ev-b-pointer",),
    Control.FORGET_SAMPLES: ("forget-samples",),
    Control.NO_CLIP: ("no-clip",),
    Control.RAW_WHEEL: ("raw-wheel",),
    Control.UNCLAMPED_SCROLL: ("unclamped-scroll",),
    Control.NO_WHEEL_COALESCE: ("no-wheel-coalesce",),
    Control.LAUNCHER_STALE: ("launcher-stale",),
    Control.MENU_CLUTTERED: ("menu-cluttered",),
    Control.ONE_CLICK_OPENS: ("one-click-opens",),
    Control.NO_HANDLER_TABLE: ("no-handler-table",),
    Control.KEYSYM_AS_BYTE: ("keysym-as-byte",),
    Control.STABLE_SORT_OFF: ("stable-sort-off",),
    Control.FOLDERS_LAST: ("folders-last",),
    Control.NO_DIR_STAT: ("no-dir-stat",),
    Control.NO_HOVER_COALESCE: ("no-hover-coalesce",),
    Control.BAND_FROM_ROW: ("band-from-row",),
    Control.NO_SEED: ("no-seed",),
    Control.RESEED_ALWAYS: ("reseed-always",),
    Control.SEED_MOVES_BASE: ("seed-moves-base",),
    Control.NO_MENU_GUARD: ("no-menu-guard",),
    Control.SILENT_DISMISS: ("silent-dismiss",),
    Control.MENU_IN_SURFACE: ("menu-in-surface",),
    Control.PASTE_CLOBBERS: ("paste-clobbers",),
    Control.RESTORE_OVERWRITES: ("restore-overwrites",),
    Control.MOVE_FORCED_COPY: ("move-forced-copy",),
    Control.STALE_LISTING: ("stale-listing",),
    Control.TRAY_OUTLIVES: ("tray-outlives",),
    Control.BAND_CLIPS: ("band-clips",),
    Control.SAVE_TO_WINDOW_FD: ("save-to-window-fd",),
    Control.NO_INSTALL: ("no-install",),
    Control.NO_PAYLOADS: ("no-payloads",),
    Control.NO_REFUSALS: ("no-refusals",),
    Control.WHOLE_PAYLOAD: ("whole-payload",),
    Control.NO_THUMBS: ("no-thumbs",),
    Control.BLIT_UNVALIDATED: ("blit-unvalidated",),
    Control.ARRANGE_LOOSE: ("arrange-holds-pixel",),
    Control.TIDY_MOVES_FILE: ("tidy-moves-file",),
    Control.LEAVES_ITS_TREE: ("leaves-its-tree",),
    Control.ARRANGE_NEEDS_BYTES: ("arrange-needs-bytes",),
    Control.STAGE_FREED_EARLY: ("stage-freed-early",),
    Control.REFUSAL_COUNTER_UNDECLARED: ("refusal-counter-undeclared",),
    Control.WORKER_UNMEASURED: ("worker-unmeasured",),
    Control.NO_CENSUS: ("no-census",),
    Control.NAIVE_PAIRING: ("naive-pairing",),
    Control.ONE_OBJECT_FRAME: ("one-object-frame",),
    Control.FRAME_ROW_OFFSET: ("frame-row-offset",),
    Control.INERT: ("inert",),
    Control.SAVER_DRAWS_NOTHING: ("saver-draws-nothing",),
    Control.DOC_ROW_DROPPED: ("doc-row-dropped",),
}


class RegistryError(Exception):
    """The registry cannot be trusted to run what has been written."""


class UnknownCheck(Exception):
    """A name that is not in the registry."""


@dataclasses.dataclass(frozen=True)
class Check:
    name: str
    func: Callable[["Env"], None]
    milestone: str
    controls: Tuple[str, ...]
    #: EVERY expectation label this check records, as a declaration rather than as whatever the
    #: body happened to produce. run_one refuses a run whose recorded labels differ from it, and
    #: a negative control's `held` is derived from it, so a label added to a body reaches every
    #: control's declaration or the run says so. H5's defect was the other way round: a 24th
    #: expectation was added, min_expectations stayed a floor at 23, and the control scored 23 of
    #: 24 labels while reporting "1 red and 22 intact".
    labels: Tuple[str, ...]
    min_expectations: int
    requires_isolation: bool
    #: Non-empty only for a check that genuinely cannot be inverted. Audited, and printed by
    #: gate_invert, because a silent exemption is how a milestone disarms the mode.
    no_invert_reason: str
    note: str
    control_address: str
    #: A Root member: which tree this check's page is served from.
    root: str
    #: The request path Env.reload navigates to, query included. Asserted on the wire by serve()
    #: before Chrome starts, and the key env.request() reads the document's own response back by.
    document: str
    #: Query parameters that override `document`'s for the --prove-failure INVERT phase only.
    #:
    #: Audit rule 15 holds the line: every key here must already appear in `document`, so this can
    #: only re-point a parameter the page already reads and can never introduce a mode, a flag or
    #: a different page for the phase that is supposed to be checking the normal one.
    invert_query: Tuple[Tuple[str, str], ...]
    #: The readiness predicate, polled instead of slept on, and what to say when it never holds.
    #: Declared per check because "the page finished" is a different fact for every page.
    ready_expr: str
    ready_what: str
    ready_timeout: float
    #: What this page must report when COOP/COEP are taken away, read by gate N3. Required of
    #: every check carrying the no-isolation control (audit rule 12): a page that cannot be asked
    #: whether it refused leaves the refusal itself unchecked, and the refusal is the product.
    refusal_expr: str
    refusal_want: str


#: Every check body lives in scripts/checks/<name>.py, imported at the BOTTOM of this file. The
#: import order is the run order, and audit rules 1 and 2 are what keep a module on disk from
#: being a module nothing imports: a check written there and never reached would contribute
#: nothing and the run would still report clean.
_REGISTRY: List[Check] = []


def _check_modules() -> Dict[str, Any]:
    """Every scripts/checks/ module this file has imported, keyed by stem.

    audit() rules 1 and 2 read this. Rule 2's `globals()` walk sees only THIS file's namespace, so
    once the bodies moved out it could no longer see a `check_*` written in a module and never
    registered - which is the M15 defect it exists for: a subject with no check, reported clean.
    """
    return {name.split(".", 1)[1]: module for name, module in sorted(sys.modules.items())
            if name.startswith("checks.") and name.count(".") == 1}


def check(*, name: str, milestone: str, controls: Tuple[str, ...], labels: Tuple[str, ...],
          root: str, document: str, ready_expr: str, ready_what: str, ready_timeout: float,
          requires_isolation: bool = True, no_invert_reason: str = "", note: str = "",
          control_address: str = "", refusal_expr: str = "", refusal_want: str = "",
          invert_query: Tuple[Tuple[str, str], ...] = ()):
    def decorate(func: Callable[["Env"], None]) -> Callable[["Env"], None]:
        _REGISTRY.append(Check(
            name=name,
            func=func,
            milestone=milestone,
            controls=tuple(controls),
            labels=tuple(labels),
            # The count is the inventory's length and is never written twice: a declaration a
            # reader has to keep in step with a list beside it is two renderers of one fact. The
            # committed floor in scripts/check_floors.json is still what stops the inventory
            # being shortened to match a body that stopped asserting.
            min_expectations=len(labels),
            requires_isolation=requires_isolation,
            no_invert_reason=no_invert_reason,
            note=note,
            control_address=control_address,
            root=root,
            document=document,
            invert_query=tuple(invert_query),
            ready_expr=ready_expr,
            ready_what=ready_what,
            ready_timeout=ready_timeout,
            refusal_expr=refusal_expr,
            refusal_want=refusal_want,
        ))
        return func

    return decorate


def registered() -> Tuple[Check, ...]:
    """Run order: definition order."""
    return tuple(_REGISTRY)


def by_name(name: str) -> Check:
    for candidate in registered():
        if candidate.name == name:
            return candidate
    near = difflib.get_close_matches(name, [c.name for c in registered()], n=3, cutoff=0.4)
    raise UnknownCheck("no check named %r. Did you mean: %s" % (
        name, ", ".join(near) if near else "nothing close - try --list"))


def invertible() -> Tuple[Check, ...]:
    return tuple(c for c in registered() if Control.INVERT in c.controls)


def exempt() -> Tuple[Check, ...]:
    return tuple(c for c in registered() if c.no_invert_reason)


def floors() -> Dict[str, int]:
    """The committed min_expectations floor per check name. A missing file is not a soft start:
    audit() requires an entry for every registered check, so `--bless` has to have been run."""
    if not FLOORS.is_file():
        return {}
    try:
        data = json.loads(FLOORS.read_text(encoding="utf-8"))
    except ValueError as error:
        raise RegistryError("%s is not readable JSON, so there is no floor: %s"
                            % (_relative(FLOORS), error))
    if not isinstance(data, dict):
        raise RegistryError("%s must be an object of name -> int" % _relative(FLOORS))
    out: Dict[str, int] = {}
    for key, value in data.items():
        # No coercion: int("29") and int(True) both succeed and both mean the floor was written
        # by something other than --bless. A corrupt ratchet is a registry problem (exit 3), not
        # a product failure (exit 1), so it has to leave by the same door as every other one.
        if isinstance(value, bool) or not isinstance(value, int):
            raise RegistryError(
                "%s maps %r to %r (%s); a floor must be a JSON integer. Run check.py --bless "
                "rather than editing it to something that coerces"
                % (_relative(FLOORS), key, value, type(value).__name__))
        out[str(key)] = value
    return out


def bless() -> int:
    """Record today's min_expectations as the floor. Refuses to lower one: that is the whole
    point of the file, and lowering must be a deliberate, reviewable edit to the data."""
    recorded = floors()
    lowered = ["%s: floor %d, declaration %d"
               % (c.name, recorded[c.name], c.min_expectations)
               for c in registered()
               if c.name in recorded and c.min_expectations < recorded[c.name]]
    if lowered:
        print("check.py --bless refuses to lower a floor:", file=sys.stderr)
        for line in lowered:
            print("  " + line, file=sys.stderr)
        print("Edit %s by hand if the assertions really went away, so the diff is reviewable."
              % _relative(FLOORS), file=sys.stderr)
        return 4
    # An entry is never removed. Keying the refusal on the check's name means a rename matches no
    # floor and would be written unconditionally, so dropping the old entry would launder an
    # erosion through the rename and delete the only evidence of it. Kept, the orphan makes
    # audit() refuse the run until a human deletes it from the data file - which is the ratchet.
    fresh = dict(recorded)
    fresh.update({c.name: c.min_expectations for c in registered()})
    FLOORS.write_text(json.dumps(fresh, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    changed = sorted(n for n in fresh if fresh[n] != recorded.get(n))
    orphans = sorted(set(fresh) - {c.name for c in registered()})
    print("%s: %d floor(s), %d written: %s"
          % (_relative(FLOORS), len(fresh), len(changed), ", ".join(changed) or "none"))
    if orphans:
        print("%s: %d floor(s) kept for no registered check: %s. A check was renamed or deleted; "
              "audit refuses the run until that entry is removed by hand."
              % (_relative(FLOORS), len(orphans), ", ".join(orphans)))
    return 0


def isolation_sensitive() -> Tuple[Check, ...]:
    return tuple(c for c in registered() if Control.NO_ISOLATION in c.controls)


def resting_on_once() -> Tuple[Check, ...]:
    return tuple(c for c in registered() if Control.ONCE in c.controls)


def _expect_problems(run: str, name: str, expect: "Expect",
                     candidate: Optional[Check]) -> List[str]:
    """Audit rule 10: a negative control's declaration has to be scorable and specific."""
    where = "CONTROLS[%r].expects[%r]" % (run, name)
    out: List[str] = []
    # 14. COVERAGE, at startup rather than discovered on the run: for an outcome that records
    #     labels, failed and held together must account for every label the check declares. A
    #     label no control clause names is a label that control does not constrain, and the gate
    #     would still print "1 red and 22 intact" over a check that recorded 24.
    if candidate is not None and expect.outcome in (Outcome.FAIL, Outcome.PASS):
        inventory = set(candidate.labels)
        declared = set(expect.failed) | set(expect.held)
        unknown = sorted(declared - inventory)
        unscored = sorted(inventory - declared)
        if unknown:
            out.append("%s names %s, which %s does not record. Those could never be scored"
                       % (where, ", ".join(repr(label) for label in unknown), name))
        if unscored:
            out.append(
                "%s accounts for %d of %s's %d expectations and says nothing about %s. Every "
                "label the check records must be in failed or held, or this control does not "
                "constrain them"
                % (where, len(inventory) - len(unscored), name, len(inventory),
                   ", ".join(repr(label) for label in unscored)))
    if expect.outcome == UNMEASURABLE and not expect.why:
        out.append("%s declares the measurement unobtainable and gives no reason. An undeclared "
                   "or unexplained BROKEN is a stray, not a satisfied control" % where)
    if (expect.outcome.startswith("gate ") or expect.outcome == UNMEASURABLE) and (
            expect.failed or expect.held):
        out.append("%s declares outcome %r, where no expectation label is ever recorded, and "
                   "still names labels. Those could never be scored" % (where, expect.outcome))
    if expect.outcome == Outcome.FAIL and not expect.failed:
        out.append("%s expects a failure and does not say WHICH expectation must fail, so any "
                   "failure of %s would satisfy it" % (where, name))
    if expect.outcome == Outcome.PASS and expect.failed:
        out.append("%s expects a pass and also names failing labels" % where)
    overlap = sorted(set(expect.failed) & set(expect.held))
    if overlap:
        out.append("%s names %s in both failed and held" % (where, ", ".join(overlap)))
    return out


#: The tracker, read as data. `MILESTONES.md`'s status table is the one list of what this project
#: claims to have shipped, so it is also the one list a registry can be audited against.
MILESTONES_DOC = REPO / "MILESTONES.md"

#: A milestone id as the status table spells it: `M0`, `M4b`, `M15a`, `D0`. Deliberately strict —
#: the table also carries rows whose first cell is `—`, blank, or a total, and a loose pattern
#: would audit the registry against "Option A total".
_MILESTONE_ID = re.compile(r"^(?:M|D)\d+[a-z]?$")


def milestones_in_text(text: str) -> Tuple[str, ...]:
    """Every milestone id in a markdown table's first column, lowercased, in document order.

    A PARSER AND NOT A LIST, because a list beside the document is the second copy this rule
    exists to catch: M15 shipped with no registered check precisely because the only record of
    what exists is prose nothing reads.
    """
    out: List[str] = []
    for line in text.splitlines():
        if not line.lstrip().startswith("|"):
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if not cells or not _MILESTONE_ID.match(cells[0]):
            continue
        name = cells[0].lower()
        if name not in out:
            out.append(name)
    return tuple(out)


def milestones_in(path: pathlib.Path) -> Tuple[str, ...]:
    try:
        return milestones_in_text(path.read_text(encoding="utf-8"))
    except OSError as error:
        raise RegistryError(
            "%s cannot be read, so there is no list of what this project claims to have shipped "
            "to audit the registry against: %s" % (_relative(path), error))


#: A milestone with no registered check, and WHY that is honest. Audited: rule 16 accepts a
#: milestone that is claimed by a check or named here, and nothing else — so the only way to ship
#: an unchecked milestone is to write down the reason, which is what `no_invert_reason` already
#: does for an uninvertible check.
MILESTONE_EXEMPT: Dict[str, str] = {
    "m0a": "an addendum to M0's measurement rather than product behaviour: the same contention "
           "sweep with a real OPFS call in the mix. The figure is "
           "bench/syscall-contention/probe.py's and the registered check over M0's page is "
           "`syscall`, which asserts the channel the addendum re-measured.",
    "m0b": "the same: it MOVED the OPFS handles to a second kernel-side worker and re-ran M0's "
           "sweep. What a check can assert about it is the syscall channel's latency, which "
           "`syscall` does, and the filesystem reaching OPFS at all, which `m2` does.",
    "m15a": "THE REGISTRY GATE ITSELF, and it ships no product behaviour: what it added is "
            "`check_m15`, rule 16 above and `--negative milestone-unchecked`. Its subject is this "
            "file, so a page-driven check could not be about it — the control that scores it is "
            "the one that runs `audit()` over a fixture and requires a refusal.",
    "m26": "seven reader-reported defects, every one of them inside a subject another milestone "
           "already gates: a check_m26 would re-assert `m20`'s and `m25`'s clauses under a new "
           "name. bench/m26-desktop/probe.py looks at the bare URL (docs/PRACTICES.md P12).",
    "m30": "its subject is the PUBLISH DIRECTORY and a deployed origin's response headers, and "
           "scripts/serve.py cannot stand in for either — which is how two deployed boots failed "
           "with the whole suite green. bench/m30-endpoint/probe.py is the gate: 29 clauses and 14 "
           "controls, each moving its declared subset.",
    "m31": "the run is ~13 minutes, longer than the whole suite, because it is one page load per "
           "program for all 35 in /usr/bin. bench/m31-bin/probe.py is the gate, and it scores the "
           "PAGE'S LATENCY rather than a returned prompt (constraint 349).",
    "m34": "its subject is already inside `landing`'s expectations and a check_m34 would re-drive "
           "one page to re-assert them. `_landing_docs` derives the installed doc/* rows, the "
           "src/doc/*.txt stems on disk and the bin/* rows, and requires the installed set to "
           "equal what is on disk and to name a program -- so a page written and never installed "
           "is red there, which is the defect that actually happened. `_doc_table_rows` refuses a "
           "page whose table it cannot read, and `--negative doc-row-dropped` scores that refusal "
           "over a committed fixture. What those cannot reach is `man` itself, and its gate is "
           "bench/m34-man/probe.mjs: 28 clauses with 13 inverting, in plain node, because `man` "
           "is a program and not a page.",
    "m2a": "its gate is scripts/fsfuzz.py, which runs 10,000 torn journals in plain node in about "
           "three seconds BECAUSE nothing in src/fs/ touches OPFS, a SAB or a Worker (CLAUDE.md). "
           "A browser-driven check cannot reach that, and making one would be the second "
           "implementation that purity rule exists to forbid.",
    "m35": "its subject is A DEVICE, and this suite emulates exactly one -- a fine pointer at "
           "1280x820, mobile=False, set once per phase beside that phase's servers. Two checks "
           "re-emulate and both change only scale_factor; nothing here has ever changed `mobile`, "
           "and leaving a coarse pointer on would change the pointer type for every later check "
           "in the phase, which is the shared-state class docs/PRACTICES.md P11 records. The "
           "subject also needs TWO viewports -- a phone maximizes its windows, so "
           "`.is-maximized .window-grip` is display:none and the coarse-grip rule is unreachable "
           "from a phone. bench/m35-touch/probe.py is the gate: 31 clauses over a phone and a "
           "tablet with every gesture a real Input.dispatchTouchEvent, 12 controls each moving its "
           "declared subset, and each phase gating its own device and declaring FATAL otherwise. "
           "bench/m35-touch/probe.mjs carries the 57 clauses a browser cannot cheaply reach, in "
           "plain node over the real src/wm/touch.mjs -- including the one no browser could have "
           "shown at all, because a real host is always fast enough to run the timer (374).",
}
#: M36 is not started, for the reason option D's rows below are not: the row exists so the next
#: slice is visible beside the done ones. Its first proof is a check over the lesson corpus's own
#: `try:` and `check:` fields, which nothing reads today — see MILESTONES.md M36 and
#: docs/LEARNING-MODE.md §12. Delete this entry in the commit that registers `check_m36`; rule 16's
#: reverse direction refuses an exemption that outlives the check retiring it.
#: M36 is no longer exempt: `check_m36` claims the row, over `www/m36.html?proofs=1`, with
#: `--negative inert` as its control. The debt this entry recorded is paid and the entry is gone
#: rather than reworded — a stale exemption is how a milestone keeps an excuse it has outgrown.
#: Two items remain owed and they live in MILESTONES.md M36 §What is built, where a reader looking
#: for the state of the work will be: the programs have no Firefox run that reaches them.

#: Option D. A milestone with no code owes no check, and saying so once is better than nine
#: near-identical entries above.
for _d in range(9):
    MILESTONE_EXEMPT["d%d" % _d] = (
        "option D is not started (docs/LEARNING-MODE.md, PLAN.md §6). A milestone with no code "
        "owes no check; the row exists so the schedule is comparable.")

#: THE FIXTURE `--negative milestone-unchecked` RUNS RULE 16 OVER, committed as data rather than
#: as a file: two rows this registry really does claim, and one it does not. It goes through
#: `milestones_in_text`, so the control exercises the PARSER as well as the rule — a fixture that
#: handed `audit` a ready-made tuple would leave the thing that reads the tracker unproven.
MILESTONE_FIXTURE_TABLE = """
| | Milestone | Est | Actual | Status |
|---|---|---|---|---|
| M13 | The geometry harness | 5 | 0.5 | done |
| M14 | Snap, Superbar, jump lists, tray | 6 | 1 | done |
| M99 | A milestone no check in this registry claims | 1 | 1 | done |
"""


def audit(checks: Optional[Tuple[Check, ...]] = None,
          milestones: Optional[Tuple[str, ...]] = None) -> None:
    """Raised at import. Rules 1, 2 and 7 assert that a new `def check_*` reached the registry.

    THE REGISTRY AND THE MILESTONE LIST ARE ARGUMENTS, and that is rule 16's whole design: a rule
    whose inputs are module globals can only be shown to refuse by editing the module, which is a
    control nobody re-runs and which certifies itself. `--negative milestone-unchecked` calls this
    with `MILESTONE_FIXTURE_TABLE`'s list and requires a RegistryError.
    """
    problems: List[str] = []
    checks = tuple(_REGISTRY) if checks is None else tuple(checks)
    milestones = milestones_in(MILESTONES_DOC) if milestones is None else tuple(milestones)
    recorded = floors()

    # 1. A module in scripts/checks/ that the import block at the bottom of this file does not
    #    name would contribute no check and the report would still say every check passed. The
    #    directory on disk is compared with what was actually imported, and a module that
    #    registered nothing is as dead as one nobody imported.
    package = HERE / "checks"
    imported = _check_modules()
    if package.is_dir():
        registered_modules = {c.func.__module__.split(".", 1)[-1] for c in checks}
        for path in sorted(package.glob("*.py")):
            if path.stem.startswith("_"):
                continue
            if path.stem not in imported:
                problems.append(
                    "scripts/checks/%s.py exists and nothing in check.py imports it, so every "
                    "check in it would be skipped silently. Add it to the import block at the "
                    "bottom of check.py, in the position it should run in" % path.stem)
            elif path.stem not in registered_modules:
                problems.append(
                    "scripts/checks/%s.py is imported but registered no check, so the file is "
                    "read and nothing in it runs" % path.stem)

    # 2. A callable named check_* that never reached the registry. Every check module's namespace
    #    is walked as well as this file's: a check_* written in scripts/checks/<name>.py and never
    #    registered is invisible to globals() here, and is the same defect.
    registered_funcs = {id(c.func) for c in checks}
    namespaces = [("check.py", globals())]
    namespaces += [("scripts/checks/%s.py" % stem, vars(module))
                   for stem, module in sorted(imported.items())]
    for where, namespace in namespaces:
        for key, value in sorted(namespace.items()):
            if key.startswith("check_") and callable(value) and id(value) not in registered_funcs:
                problems.append(
                    "%s in %s is a check_* callable that is not registered: it was written and "
                    "would never run, and the report would still say every check passed"
                    % (key, where))

    seen: Dict[str, Check] = {}
    for candidate in checks:
        # 3.
        if candidate.name != candidate.name.strip() or " " in candidate.name:
            problems.append("check name %r contains whitespace" % candidate.name)
        if candidate.name in seen:
            problems.append(
                "two checks are named %r (--only could never address one of them)"
                % candidate.name)
        seen[candidate.name] = candidate
        # 4. Control.INVERT is mandatory: a check that cannot be inverted is a check nobody has
        #    shown capable of failing. The opt-out is explicit, carries a reason, and gate_invert
        #    prints it.
        if not candidate.controls:
            problems.append("%s declares no control, so nothing shows it capable of failing"
                            % candidate.name)
        if Control.INVERT in candidate.controls and candidate.no_invert_reason:
            problems.append(
                "%s carries both the %s control and no_invert_reason=%r. One of the two is wrong"
                % (candidate.name, Control.INVERT, candidate.no_invert_reason))
        if Control.INVERT not in candidate.controls and not candidate.no_invert_reason:
            problems.append(
                "%s does not carry the %s control and gives no no_invert_reason, so "
                "--prove-failure would skip it and still report that every inversion fired"
                % (candidate.name, Control.INVERT))
        # 15. invert_query may only RE-POINT a parameter the document already carries. Without
        #     this it would be a way to hand the inversion phase a different page, a different
        #     control flag or a mode the normal run never loads - and the phase that exists to
        #     show every check capable of failing would be checking something else.
        document_keys = set(dict(urllib.parse.parse_qsl(
            urllib.parse.urlsplit(candidate.document).query)))
        for key, value in candidate.invert_query:
            if key not in document_keys:
                problems.append(
                    "%s's invert_query sets %r=%r, which its document (%s) does not carry. "
                    "invert_query may only re-point a parameter the page already reads, never "
                    "introduce one for the inversion phase alone"
                    % (candidate.name, key, value, candidate.document))
        # 9. A declared negative control must have an expectation naming this check, or the
        #    control is decoration: --controls advertises it and no gate ever scores it.
        for tag, runs in sorted(CONTROL_RUNS.items()):
            if tag not in candidate.controls:
                continue
            for run in runs:
                if candidate.name not in CONTROLS[run].expects:
                    problems.append(
                        "%s declares the %r control but CONTROLS[%r].expects says nothing about "
                        "it, so running --negative %s would never score it"
                        % (candidate.name, tag, run, run))
        # 11. Inversion is necessary and not sufficient: an inverted assertion over a constant
        #     still fires, so a check whose only control is INVERT passes --prove-failure while
        #     never touching its subject (PROVE_LIMIT says so, and nothing enforced it). At least
        #     one control must be RE-RUNNABLE - a name in CONTROL_RUNS - which rule 9 then ties
        #     to a scored expectation.
        runnable = [tag for tag in candidate.controls if tag in CONTROL_RUNS]
        if not runnable:
            problems.append(
                "%s declares no re-runnable control (%s), so nothing re-runs it against a world "
                "where its subject is broken. Inversion alone cannot prove the measurement is "
                "coupled to the subject: an assertion over a constant still inverts and still "
                "fires" % (candidate.name, ", ".join(sorted(CONTROL_RUNS))))
        # 5b. The committed ratchet. An entry is required, so adding a check means running
        #     --bless, which is a reviewable diff.
        if candidate.name not in recorded:
            problems.append(
                "%s has no floor in %s. Run check.py --bless to record min_expectations=%d"
                % (candidate.name, _relative(FLOORS), candidate.min_expectations))
        elif candidate.min_expectations < recorded[candidate.name]:
            problems.append(
                "%s declares min_expectations=%d, below the committed floor of %d in %s. "
                "Assertions were deleted and the declaration was lowered to match"
                % (candidate.name, candidate.min_expectations, recorded[candidate.name],
                   _relative(FLOORS)))
        if Control.ONCE in candidate.controls and not (candidate.note and
                                                       candidate.control_address):
            problems.append(
                "%s rests on a once-only control and must carry note= and control_address=; a "
                "control recorded only in a comment is the predecessor's 76-of-83 problem"
                % candidate.name)
        # 5c. The inventory itself. A duplicate label cannot be scored - score() reads labels by
        #     name - and a count that disagrees with the inventory means one of the two is a
        #     second renderer of the other.
        duplicated = sorted({label for label in candidate.labels
                             if candidate.labels.count(label) > 1})
        if duplicated:
            problems.append(
                "%s declares %s twice in its label inventory; a control naming it could not say "
                "which one it meant" % (candidate.name, ", ".join(duplicated)))
        if candidate.min_expectations != len(candidate.labels):
            problems.append(
                "%s declares min_expectations=%d and a %d-label inventory"
                % (candidate.name, candidate.min_expectations, len(candidate.labels)))
        # 5.
        if candidate.min_expectations < 1:
            problems.append("%s declares min_expectations=%d; a check that can assert nothing "
                            "is not a check" % (candidate.name, candidate.min_expectations))
        # 7.
        if candidate.requires_isolation and Control.NO_ISOLATION not in candidate.controls:
            problems.append(
                "%s requires isolation but does not carry the %s control, so nobody has shown "
                "it fails without COOP/COEP" % (candidate.name, Control.NO_ISOLATION))
        # 8.
        for entry in candidate.controls:
            if entry not in _CONTROL_NAMES:
                problems.append("%s declares control %r, which is not a Control member"
                                % (candidate.name, entry))
        # 12. The page's own refusal. Gate N3 asserts it per document and reads the expression
        #     from here, so a check with no declaration would silently remove the one assertion
        #     that says the product refused rather than quietly measured a different system.
        if Control.NO_ISOLATION in candidate.controls and not (
                candidate.refusal_expr and candidate.refusal_want):
            problems.append(
                "%s carries the %s control and declares no refusal_expr/refusal_want, so gate "
                "N3 has nothing to read and the page's own refusal would go unasserted"
                % (candidate.name, Control.NO_ISOLATION))
        # 13. Where the check's page is and how it says it is ready. A document the server does
        #     not have, or a readiness predicate that is never true, both end in a BROKEN check;
        #     these are the declarations serve() and Env.reload are driven by, so they are
        #     checked before a browser is started.
        if candidate.root not in ROOTS:
            problems.append("%s declares root %r, which is not a Root member (%s)"
                            % (candidate.name, candidate.root, ", ".join(ROOTS)))
        if not candidate.document.startswith("/"):
            problems.append("%s declares document %r, which is not a request path"
                            % (candidate.name, candidate.document))
        if not (candidate.ready_expr and candidate.ready_what and candidate.ready_timeout > 0):
            problems.append(
                "%s declares no readiness predicate, so the runner would have nothing to poll "
                "and would read a half-built page" % candidate.name)

    # 6. The same two pins read the other way, so a rename or a deletion cannot leave either
    #    file pointing at a check that no longer exists.
    names = {candidate.name for candidate in checks}
    for run in sorted(CONTROLS):
        tags = sorted(tag for tag, runs in CONTROL_RUNS.items() if run in runs)
        # 10. The declaration itself. An Expect that declares no failing label is the defect B2
        #     names: `--negative patched-required` scored on Outcome.FAIL alone was satisfied by
        #     any failure of the check, including one that left the page's verdict green.
        for name, expect in sorted(CONTROLS[run].expects.items()):
            problems.extend(_expect_problems(run, name, expect, seen.get(name)))
        for name in sorted(CONTROLS[run].expects):
            if name not in names:
                problems.append(
                    "CONTROLS[%r].expects names %r, which is not a registered check, so that "
                    "expectation can never be scored" % (run, name))
            elif tags and not any(tag in seen[name].controls for tag in tags):
                problems.append(
                    "CONTROLS[%r] expects something of %s, but %s does not declare %s, so "
                    "--list and --controls understate what it rests on"
                    % (run, name, name, " or ".join(repr(tag) for tag in tags)))
    for name in sorted(set(recorded) - names):
        problems.append(
            "%s records a floor for %r, which is not a registered check. A check was renamed or "
            "deleted and its floor was left behind" % (_relative(FLOORS), name))

    # 16. EVERY MILESTONE THE TRACKER CLAIMS HAS A CHECK, OR A WRITTEN REASON. M15 shipped with
    #     zero registered checks and no floor — `grep -ci m15 scripts/check.py` was 0 — and
    #     nothing here could say so, which is how 1,000 lines of src/bin/ came to have no
    #     registered assertion over them at all. The exemption carries a reason and is read the
    #     way `no_invert_reason` is: a silent exemption is how a milestone disarms the gate.
    claimed = {candidate.milestone.lower() for candidate in checks}
    for milestone in milestones:
        if milestone in claimed or milestone in MILESTONE_EXEMPT:
            continue
        problems.append(
            "%s's status table claims %s and no registered check declares milestone=%r, nor does "
            "MILESTONE_EXEMPT give a reason. A milestone with no failing-capable check is not "
            "done, however much of it is written (CLAUDE.md §Scope)"
            % (_relative(MILESTONES_DOC), milestone.upper(), milestone))
    # And the other way, so an exemption cannot outlive the row it excuses or the check that
    # retired it: a reason for a milestone that now HAS a check is a stale claim about the gate.
    for milestone in sorted(MILESTONE_EXEMPT):
        if milestone in claimed:
            problems.append(
                "MILESTONE_EXEMPT excuses %s from having a check and %s declares it, so the "
                "reason recorded there is false" % (milestone.upper(), ", ".join(
                    sorted(c.name for c in checks if c.milestone.lower() == milestone))))
        elif milestone not in milestones:
            problems.append(
                "MILESTONE_EXEMPT excuses %s and %s's status table does not carry it. The "
                "exemption describes nothing and would pre-forgive a milestone named that later"
                % (milestone.upper(), _relative(MILESTONES_DOC)))

    if problems:
        raise RegistryError(
            "check.py: the registry is not trustworthy, so nothing was run:\n  - "
            + "\n  - ".join(problems))


# Env (§4)


class Unmeasurable(RuntimeError):
    """The measurement did not happen - as opposed to: what was measured is wrong.

    Never a pass. Never a skip. Not inverted: inverted mode is fail-closed on this.
    """


class ConsoleEntry(NamedTuple):
    text: str
    url: str
    kind: str


#: console.error and console.assert count; console.warn does not. A warning is not a failure,
#: and promoting one would make the sweep a style gate that checks would start suppressing.
CONSOLE_API_ERRORS = ("error", "assert")

#: How long the end-of-check sweep keeps listening after the body returns, and how often. The
#: sweep used to be time-boxed to the body's own duration (~0.17 s for boot), so an error logged
#: after the last expectation was read was never drained at all. Both numbers are judgements, not
#: measurements: 0.5 s covers a setTimeout or a worker message posted as the body returns, and a
#: fault logged later than that is still missed. Say so rather than implying a bound.
CONSOLE_QUIESCENCE_S = 0.5
CONSOLE_POLL_S = 0.1
#: How long a parallel run waits for a worker to close its Chrome and its servers before saying so
#: and moving on. Long enough to cover a headless Chrome's own shutdown under load; short enough
#: that a wedged worker does not hold the report.
TEARDOWN_JOIN_S = 30.0
#: Consecutive empty polls that end the sweep before the window above elapses, or 0 to always wait
#: the whole window. IT IS 0 BECAUSE THE MEASUREMENT SAID SO, and the number is kept here so the
#: next reader does not re-derive it: `bench/console-tail/probe.py --delay-ms 300` on Chrome 159
#: measured quiet_polls=1 finishing in 0.105 s and quiet_polls=2 in 0.212 s, both MISSING a log the
#: page emitted at 300 ms, while quiet_polls=3 caught it in 0.502 s against the full window's
#: 0.506 s - no time saved. Every policy fast enough to be worth having is one that stops listening
#: before the fault arrives, so the 18 s this would have taken off a 37-check sweep is bought with
#: detection and is not taken. Suite wall time is reduced by `--jobs` instead, which shortens
#: nothing it listens for.
CONSOLE_QUIET_POLLS = 0


def _console_api_text(params: Dict[str, Any]) -> str:
    """The rendered arguments of a console call. Chrome sends RemoteObjects, so a bare
    `str(args)` would report `[{'type': 'string', ...}]` instead of the message."""
    rendered = [str(arg["value"]) if "value" in arg
                else str(arg.get("description") or arg.get("type") or "?")
                for arg in params.get("args") or []]
    return " ".join(rendered) or "console.%s with no arguments" % params.get("type")


def _console_entries(events: List[Dict[str, Any]]) -> List[ConsoleEntry]:
    out: List[ConsoleEntry] = []
    for event in events:
        method = event.get("method")
        params = event.get("params") or {}
        if method == "Log.entryAdded":
            entry = params.get("entry") or {}
            if entry.get("level") == "error":
                out.append(ConsoleEntry(
                    text=str(entry.get("text") or ""), url=str(entry.get("url") or ""),
                    kind="console"))
        elif method == "Runtime.consoleAPICalled":
            # Chrome reports console.error on Runtime, not on Log, so a sweep that reads only
            # Log.entryAdded cannot see an error the page logged about itself. Measured: a
            # console.error in www/index.html arrives solely as this event.
            if params.get("type") in CONSOLE_API_ERRORS:
                frames = (params.get("stackTrace") or {}).get("callFrames") or [{}]
                out.append(ConsoleEntry(
                    text=_console_api_text(params), url=str(frames[0].get("url") or ""),
                    kind="console.%s" % params.get("type")))
        elif method == "Runtime.exceptionThrown":
            details = params.get("exceptionDetails") or {}
            description = (details.get("exception") or {}).get("description")
            out.append(ConsoleEntry(
                text=str(description or details.get("text") or "page exception"),
                url=str(details.get("url") or ""), kind="exception"))
    return out


class Env:
    """The only thing a check touches."""

    def __init__(self, *, page: Session, serving: Serving, out: pathlib.Path, check_name: str,
                 inverted: bool, epochs: Iterator[int], document: str, ready_expr: str,
                 ready_what: str, ready_timeout: float, artifact_prefix: str = "") -> None:
        self.page = page
        self.base = serving.base
        self.serving = serving
        self.out = out
        self.artifact_prefix = artifact_prefix
        self.ready_wait_s = 0.0
        self.check = check_name
        #: The request path this check's page was loaded from, query and all. Public, because a
        #: check asserting on its own document's response headers needs the key the server
        #: recorded, and a second copy of the query string in the check body is a copy to drift.
        self.document = document
        self._ready_expr = ready_expr
        self._ready_what = ready_what
        self._ready_timeout = ready_timeout
        self.count = 0
        #: Every label this check recorded, and the ones whose plain expectation did not hold.
        #: A negative control scores labels, not just the outcome, so it has to be able to say
        #: "this expectation was recorded and held" apart from "it was never recorded".
        self.labels: List[str] = []
        self.failed_labels: List[str] = []
        self.failures: List[str] = []
        self.inverted_fired: List[str] = []
        self.console_seen: List[ConsoleEntry] = []
        self.claimed: List[ConsoleEntry] = []
        self.artifacts: List[str] = []
        # Private with no accessor: a check that can read the flag can branch on it.
        self._inverted = inverted
        self._epochs = epochs
        self._pending_note = ""

    # ---- the four recorders -----------------------------------------------------------

    def _record(self, label: str, ok: bool, message: str) -> None:
        self.count += 1
        self.labels.append(label)
        if not ok:
            # The plain sense, in both modes: under inversion a non-holding expectation is still
            # a real failure of the subject, and that is what a control scores.
            self.failed_labels.append(label)
        note, self._pending_note = self._pending_note, ""
        if not self._inverted:
            if not ok:
                self.failures.append(message + (("\n         " + note) if note else ""))
            return
        if ok:
            # The expectation held, so its negation failed. That is what the flag is for.
            self.inverted_fired.append(
                "%s[inverted]: %s - held, so it can fail" % (self.check, label))
        else:
            # The expectation did NOT hold. The subject is broken and a normal run would also
            # have failed here. Reported as a real failure, never as a satisfied inversion.
            self.failures.append(
                "%s[inverted]: %s - the inverted expectation PASSED, which means the plain "
                "expectation is false: %s" % (self.check, label, message))

    def expect(self, label: str, got: Any, want: Any) -> None:
        self._record(label, got == want,
                     "%s: %s = %r, want %r" % (self.check, label, got, want))

    def expect_that(self, label: str, ok: bool, detail: str) -> None:
        self._record(label, bool(ok), "%s: %s - %s" % (self.check, label, detail))

    def expect_in(self, label: str, needle: str, haystack: str) -> None:
        self._record(label, needle in haystack,
                     "%s: %s does not contain %r; it reads %r"
                     % (self.check, label, needle, haystack[:200]))

    def expect_near(self, label: str, got: float, want: float, slack: float = 2.0) -> None:
        self._record(label, abs(got - want) <= slack,
                     "%s: %s = %.3f, want %.3f +/- %.3f (off by %.3f)"
                     % (self.check, label, got, want, slack, abs(got - want)))

    def note(self, message: str) -> None:
        """Prose attached to the next failure, and dropped if that expectation holds."""
        self._pending_note = message

    # ---- reads ------------------------------------------------------------------------

    def read(self, expr: str, shape: Mapping[str, Any], *, await_promise: bool = False) -> Any:
        value = self.page.evaluate(expr, await_promise=await_promise)
        if not isinstance(value, dict):
            raise Unmeasurable(
                "the page expression returned %s, not an object with keys %s"
                % (type(value).__name__, sorted(shape)))
        for key, declared in shape.items():
            if key not in value:
                raise Unmeasurable("the page returned no %r key, so it was never measured" % key)
            if not isinstance(value[key], declared):
                raise Unmeasurable(
                    "%r came back as %s (%r), not %s, so nothing read from it means anything"
                    % (key, type(value[key]).__name__, value[key], declared))
        return value

    def read_list(self, expr: str, *, await_promise: bool = True) -> List[str]:
        value = self.page.evaluate(expr, await_promise=await_promise)
        if not isinstance(value, list):
            raise Unmeasurable("expected a list from the page, got %s" % type(value).__name__)
        for item in value:
            if not isinstance(item, str):
                raise Unmeasurable("a list element came back as %s, not str"
                                   % type(item).__name__)
        return list(value)

    def settle(self, expr: str, *, timeout: float, what: str) -> Any:
        """Poll until expr is truthy. There is no time.sleep used as a readiness gate anywhere
        in this harness: at load-event time www/index.html has rendered only its first seven
        rows and has not set its verdict flag (measured 61 ms later on this machine), so any
        row-count or table-non-empty gate reads a half-rendered page."""
        deadline = time.monotonic() + timeout
        while True:
            value = self.page.evaluate(expr)
            if value:
                return value
            if time.monotonic() >= deadline:
                raise Unmeasurable("%s never became true within %.1fs (%s)"
                                   % (expr, timeout, what))
            time.sleep(0.02)

    def console(self) -> Tuple[str, ...]:
        return tuple(e.text for e in self.console_seen)

    def expect_console(self, needle: str, label: str) -> None:
        """For a deliberately provoked error: asserts it arrived and claims it, so the
        end-of-check sweep does not also report it as an error nobody looked at."""
        self._drain_console()
        hit = next((e for e in self.console_seen if needle in e.text), None)
        if hit is not None:
            self.claimed.append(hit)
        self.expect_that(label, hit is not None,
                         "no console error containing %r arrived, so the error path that was "
                         "supposed to fire did not" % needle)

    def claim_console(self, needle: str, why: str) -> int:
        """Claim a console entry a NEGATIVE CONTROL provokes, asserting nothing.

        WHY THIS IS NOT `expect_console`. That method records an expectation, and an expectation
        a check only sometimes records breaks the label inventory every control's `held` set is
        derived from. These messages are not a product expectation at all: in a normal run they
        cannot happen, because the binding that would produce them is gone.

        WHY IT IS NOT AN ALLOWANCE EITHER. It is reached only when the check has already read,
        from the page, that the control under which they are expected is in force — so the
        normal run stays strict and an unclaimed console error there is still a failure. `why` is
        required and goes nowhere: it exists so the call site has to say what it is excusing.

        Returns how many entries it claimed, so a caller can tell "excused" from "never arrived".
        """
        assert why, "claim_console needs a reason at the call site"
        self._drain_console()
        hits = [e for e in self.console_seen if needle in e.text and e not in self.claimed]
        self.claimed.extend(hits)
        return len(hits)

    def _drain_console(self, *, quiesce: float = 0.0,
                       quiet_polls: int = -1) -> None:
        # A round trip first: cdp.py only reads events off the socket during a call, so without
        # one a late console error is attributed to the next check or dropped by the next
        # navigate's drain_events (cdp.py:171).
        #
        # `quiesce` is a DETECTION window, not a settling delay: what it is listening for is a log
        # the page emits after the check body returned. Returning before it elapses therefore
        # narrows what this harness can see, which is why `quiet_polls` defaults to 0 here - the
        # full window - and why the suite's own value is a measured number and not a guess.
        # bench/console-tail/probe.py drives a page that logs at a known delay under both policies
        # and prints what each one caught.
        if quiet_polls < 0:
            quiet_polls = CONSOLE_QUIET_POLLS
        deadline = time.monotonic() + quiesce
        empty = 0
        while True:
            self.page.evaluate("1")
            entries = _console_entries(self.page.consume_events())
            self.console_seen.extend(entries)
            # One entry re-arms the window: a page that logged once at 300 ms is a page that may
            # log again at 400 ms, and the second log is the one that names the cause.
            empty = 0 if entries else empty + 1
            left = deadline - time.monotonic()
            if left <= 0:
                return
            if quiet_polls and empty >= quiet_polls:
                return
            time.sleep(min(CONSOLE_POLL_S, left))

    def request(self, path: str) -> Served:
        """The response the BROWSER got for this path, as the server recorded it on the wire.

        Not the mapped file: a check asserting on headers is asserting about a request. Not the
        harness's own urllib fetch either - this file fetches "/" in serve()'s preflight and
        whatever matches_disk compares, and a header assertion satisfied by one of those is an
        assertion about the harness, not about what the page received.
        """
        return self.serving.last(path, BROWSER)

    def served_matches_disk(self, path: str) -> bool:
        return self.serving.matches_disk(path)

    def shoot(self, name: str) -> pathlib.Path:
        """An artifact, never an assertion. No assertion is ever made about a PNG or its size:
        constraint 40 (docs/CONSTRAINTS.md:269) says an inert frame and a working one are the
        same picture, and constraint 50 (:253) requires an Aero pixel check to sample across a
        high-contrast backdrop edge and assert the gradient."""
        data = self.page.call("Page.captureScreenshot", format="png").get("data")
        if not data:
            raise Unmeasurable("Page.captureScreenshot returned no data for %r" % name)
        self.out.mkdir(parents=True, exist_ok=True)
        # Namespaced by phase: --prove-failure renders the same check twice, isolated and not, and
        # one filename for two renders means the report names a file that holds the other phase's
        # page.
        target = self.out / ("%s-%s.png" % (self.artifact_prefix or MODE_NORMAL, name))
        target.write_bytes(base64.b64decode(data))
        self.artifacts.append(target.name)
        return target

    def unmeasurable(self, why: str) -> NoReturn:
        raise Unmeasurable(why)

    # ---- lifecycle --------------------------------------------------------------------

    def reload(self) -> None:
        """Per-check epoch-stamped reset. One shared page would make position in the registry
        a precondition of every check body, which makes --only unsound and a per-check negative
        control un-re-runnable. Measured cost here: 21-70 ms to navigate plus ~61 ms to settle.

        Measured for www/index.html; a check whose readiness predicate IS its measurement - the
        m0 cell - waits for as long as the cell takes.
        """
        self.page.evaluate("window.__epoch = %d" % next(self._epochs))
        self.page.navigate(self.base + self.document)
        # Session.evaluate returns (result.get("result") or {}).get("value") (cdp.py:167), so an
        # undefined window.__epoch reads None and a navigate that did nothing is caught here.
        if self.page.evaluate("window.__epoch") is not None:
            raise Unmeasurable(
                "the reload was a no-op: window.__epoch survived, so this check would have "
                "measured the previous check's document")
        self.ready_wait_s = self._settle_ready()

    def _settle_ready(self) -> float:
        start = time.monotonic()
        self.settle(self._ready_expr, timeout=self._ready_timeout, what=self._ready_what)
        return time.monotonic() - start


# Report (§8)


class Outcome:
    PASS = "pass"
    FAIL = "fail"
    BROKEN = "broken"
    SKIP = "skip"
    #: Its own outcome, not PASS: every expectation it made was negated and every negation
    #: failed, so counting it as a pass makes the aggregate contradict the per-check line. It
    #: counts toward the failure total in status(), which is what gate I5 reads.
    INVERTED = "inverted"


#: The one legal skip reason. Enumerating skip reasons invites a new one per milestone; a
#: missing precondition is never a skip, it is BROKEN.
NOT_SELECTED = "not selected"

_MARK = {Outcome.PASS: "[  ok ]", Outcome.FAIL: "[FAIL ]", Outcome.BROKEN: "[BROKEN]",
         Outcome.SKIP: "[ skip ]", Outcome.INVERTED: "[inv  ]"}

_COUNTED = (Outcome.PASS, Outcome.FAIL, Outcome.BROKEN, Outcome.SKIP, Outcome.INVERTED)


@dataclasses.dataclass
class Result:
    check: Check
    outcome: str
    count: int = 0
    seconds: float = 0.0
    failures: Tuple[str, ...] = ()
    inverted_fired: Tuple[str, ...] = ()
    reason: str = ""
    artifacts: Tuple[str, ...] = ()
    console: Tuple[ConsoleEntry, ...] = ()
    #: Read by score(): which expectations this check recorded, and which did not hold.
    labels: Tuple[str, ...] = ()
    failed_labels: Tuple[str, ...] = ()
    #: The response that carried THIS check's document, as the server recorded it on the wire,
    #: and what the page's refusal_expr evaluated to after the body returned. Gates N2 and N3
    #: read these: the wire and the page, never a check's message text.
    document_headers: Dict[str, str] = dataclasses.field(default_factory=dict)
    refusal: Optional[str] = None


class Report:
    def __init__(self, *, out: pathlib.Path, mode: str) -> None:
        self.out = out
        self.mode = mode
        self.results: List[Result] = []
        self.witness_failures: List[str] = []
        self.witness_notes: List[str] = []
        #: ALLOWED_404 paths some serving in this run actually requested. ACROSS SERVINGS,
        #: because a phase binds two servers with different roots and a path only one of
        #: them serves is not a dead allowance. Deciding per-serving reported M3's
        #: deliberate 404 probe as deletable while the same run was forgiving its console
        #: error two lines further down — two statements about one path that contradicted
        #: each other.
        self.allowance_seen: set = set()
        self.witness_lines: List[str] = []
        self.console_allowed: List[str] = []

    def add(self, result: Result) -> None:
        self.results.append(result)
        inverted = result.outcome == Outcome.INVERTED
        print("  %-8s %-20s %-10s %s  %s%s" % (
            _MARK[result.outcome],
            result.check.name,
            result.check.milestone,
            ("%d inverted, all failed" % len(result.inverted_fired)) if inverted
            else ("%d expectations" % result.count) if result.outcome != Outcome.SKIP
            else "-            ",
            ("%.2fs" % result.seconds) if result.outcome != Outcome.SKIP else "-",
            ("   " + " ".join(result.artifacts)) if result.artifacts else ""))
        for line in result.inverted_fired:
            print("         " + line)
        for line in result.failures:
            print("         " + line)
        if result.reason:
            print("         " + result.reason)
        sys.stdout.flush()

    def witness(self, serving: Serving, label: str = "", root: str = "") -> List[str]:
        """Derived, never a hand-written list of paths: a listed witness shrinks every milestone
        while the report keeps printing "served == disk". Returns this phase's failures so a
        gate can scope strays to its own phase.

        `root` is the Root name this server was bound for, because one allowance is a property of
        the document root rather than of the tree — see `ALLOWED_404_BY_ROOT`.
        """
        found: List[str] = []
        allowed = _allowed_404(root)
        responses = serving.responses()
        paths = [s.path for s in responses]
        if not paths:
            found.append(
                "the server recorded no responses at all, so the page never loaded from it")
        unexpected = [s for s in responses
                      if s.status not in SERVED_OK and s.path not in allowed]
        for served in unexpected:
            found.append(
                "GET %s returned %d and is not in ALLOWED_404 - the page asked for a file this "
                "tree does not serve" % (served.path, served.status))
        mismatched = []
        for path in sorted({s.path for s in responses if s.status == 200}):
            if not serving.matches_disk(path):
                mismatched.append(path)
                found.append(
                    "GET %s does not byte-match %s, so this run measured something other than "
                    "this tree" % (path, _mapped(serving.canonical, path)))
        for path in allowed:
            statuses = sorted({s.status for s in responses if s.path == path})
            if not statuses:
                # Nothing to say yet: another serving in this phase may have requested it. The
                # dead-allowance note is emitted once, from `allowance_notes`, after every
                # serving has been witnessed.
                pass
            elif 404 not in statuses:
                # Keyed on the status, not on the request: an allowance for a path that now
                # answers 200 pre-forgives a genuine future 404 on it, and reporting it as
                # "allowed and seen" claims a 404 that did not happen.
                found.append(
                    "ALLOWED_404 allows a 404 on %s but this run recorded %s, so the allowance "
                    "no longer describes anything and would pre-forgive a real 404"
                    % (path, ", ".join(str(s) for s in statuses)))
            else:
                self.allowance_seen.add(path)
                if ("GET %s 404" % path) not in self.console_allowed:
                    self.console_allowed.append("GET %s 404" % path)
        distinct = len({s.path for s in responses if s.status == 200})
        ranged = len([s for s in responses if s.status == 206])
        self.witness_lines.append(
            "  served    %s%d responses, %d unexpected non-%s, %d of %d distinct 200 paths "
            "byte-identical to %s/%s"
            % (("[%s] " % label) if label else "", len(responses),
               len(unexpected), "/".join(str(c) for c in SERVED_OK),
               distinct - len(mismatched), distinct, _relative(serving.canonical),
               (", %d ranged (206, fragments, not byte-compared)" % ranged) if ranged else ""))
        self.witness_failures.extend(found)
        return found

    # ---- totals -----------------------------------------------------------------------

    def tally(self) -> Dict[str, int]:
        return _tally(self.results)

    def console_failures(self, results: Optional[List[Result]] = None) -> List[str]:
        """One line per unclaimed console error, each carrying an address or saying it has none.

        A url-less entry is a finding about the BROWSER and not about the tree, and the line used
        to stop at the message. An entry with no `url` came from a script evaluated as a string, so
        it is in no file here and in nothing this run served: a grep over the repo and a byte
        comparison of the serving both come back clean, which reads as "the suite fails and the
        cause is invisible". That cost a whole session over `ReferenceError: _0x44ac is not
        defined` -- a policy-forced browser extension injecting into the page, which is what
        `scripts/cdp.py`'s `--disable-extensions` is now there for.

        It names both causes and not just the interesting one. `Runtime.consoleAPICalled` takes its
        url from `stackTrace.callFrames[0]`, which is empty for ANY expression evaluated over the
        protocol -- including this suite's own, authored in this file and in `bench/`. A line
        saying only "look outside the tree" would send the next reader out of the repo for an
        in-repo cause, which is this hunk's own defect inverted.
        """
        out = []
        for result in (self.results if results is None else results):
            for entry in result.console:
                where = ((" (%s)" % entry.url) if entry.url
                         else " (no url: evaluated as a string, so it is in no file this run "
                              "served -- either one of THIS run's own `evaluate` expressions, "
                              "authored here and in bench/, or something else running in this "
                              "browser)")
                out.append("%s: an unclaimed %s nobody looked at: %s%s"
                           % (result.check.name, entry.kind, entry.text, where))
        return out

    def allowance_notes(self) -> None:
        """A note per ALLOWED_404 path no serving in this run requested.

        A note, not a failure. A page that supplies its own favicon, or a Chrome that stops
        probing for one, is a healthy tree; turning the suite red at exit 1 — the code for "a
        product expectation failed" — and then printing "see the lines marked FAIL" when there are
        none is the harness lying about its own subject.
        """
        for path in ALL_ALLOWED_404:
            if path not in self.allowance_seen:
                self.witness_notes.append(
                    "ALLOWED_404 allows %s and no serving requested it during this run, so the "
                    "allowance is dead and can be deleted" % path)

    def trailer(self) -> None:
        counts = self.tally()
        self.allowance_notes()
        for line in self.witness_lines:
            print(line)
        for line in self.witness_notes:
            print("  note:     " + line)
        for line in self.witness_failures:
            print("  witness: " + line)
        console = self.console_failures()
        for line in console:
            print("  console: " + line)
        print("  console: %d unclaimed errors   (allowed and seen: %s)"
              % (len(console), ", ".join(self.console_allowed) or "none"))
        print("  ran %d  passed %d  failed %d  inverted %d  broken %d  skipped %d  - of %d "
              "registered"
              % (_ran(counts), counts[Outcome.PASS], counts[Outcome.FAIL],
                 counts[Outcome.INVERTED], counts[Outcome.BROKEN], counts[Outcome.SKIP],
                 len(registered())))
        print("  artifacts: %s" % self.out)

    def finish(self) -> int:
        self.trailer()
        code, message = status(self.results, self.witness_failures, self.console_failures())
        print(message)
        return code


def _tally(results: List[Result]) -> Dict[str, int]:
    counts = {outcome: 0 for outcome in _COUNTED}
    for result in results:
        counts[result.outcome] += 1
    return counts


def _ran(counts: Dict[str, int]) -> int:
    return sum(counts[outcome] for outcome in _COUNTED if outcome != Outcome.SKIP)


def status(results: List[Result], witness_failures: List[str],
           console_failures: List[str]) -> Tuple[int, str]:
    """The exit code a set of results maps to, and the line that explains it.

    Pure, and separate from printing, because gate I5 has to ask what this would return for the
    inverted phase: in --prove-failure mode nothing calls Report.finish, so without I5 a dead
    FAIL-to-exit-code path is invisible to the mode whose job is proving failures propagate.
    """
    counts = _tally(results)
    failures = (counts[Outcome.FAIL] + counts[Outcome.INVERTED]
                + len(witness_failures) + len(console_failures))
    # BROKEN wins the tie with FAIL: a run that could not read part of the subject cannot
    # vouch for the part it did read, so exit 3 ("trust nothing here") outranks exit 1.
    if counts[Outcome.BROKEN]:
        return 3, ("%d check(s) could not be measured - nothing in this run is evidence of "
                   "anything. See the BROKEN lines." % counts[Outcome.BROKEN])
    if failures:
        return 1, "%d failure(s) - see the lines marked FAIL above." % failures
    if _ran(counts) == 0:
        return 2, "nothing ran, so this run is not evidence that anything works."
    return 0, "%d check(s) passed." % counts[Outcome.PASS]


def _relative(path: pathlib.Path) -> str:
    try:
        return str(path.relative_to(REPO))
    except ValueError:
        return str(path)


# Negative controls (§6)


#: A declared outcome that is not an Outcome member: without the capability this control removes
#: there is no measurement to take. An M0 kernel check reads a SharedArrayBuffer, and the
#: constructor does not exist outside a cross-origin isolated context, so BROKEN in that world is
#: the capability going away rather than a defect. It satisfies the control only because it was
#: DECLARED here with a reason; an undeclared BROKEN is still a stray (gate N5).
UNMEASURABLE = "unmeasurable-without-the-capability"


@dataclasses.dataclass(frozen=True)
class Expect:
    """What one negative control must produce for one check, as a declaration the gates score.

    `outcome` is an Outcome member, `gate_reason(..)` for a world that refuses before Chrome, or
    UNMEASURABLE. `failed` and `held` name expectation labels inside the check body, because a
    control scored on the outcome enum alone cannot tell the failure it is named for from any
    other failure: `patched-required` was satisfied by a page that booted without its filesystem
    backing store, on the strength of one row the harness noticed. Audited by rule 10.
    """

    outcome: str
    why: str = ""
    failed: Tuple[str, ...] = ()
    held: Tuple[str, ...] = ()


def gate_reason(reason: str) -> str:
    """A declared outcome for a world that refuses before Chrome, naming WHICH gate refused."""
    return "gate " + reason


@dataclasses.dataclass(frozen=True)
class NegativeControl:
    name: str
    why: str
    serve_kwargs: Dict[str, Any]
    fixture: Optional[Callable[[pathlib.Path], pathlib.Path]]
    expects: Dict[str, Expect]
    #: A fixture over the REPOSITORY root, for a check that declares `Root.REPO`. Separate from
    #: `fixture` because the two roots are genuinely different trees — `fixture` is handed the
    #: `--root` tree, which is `www/`, and a file under `src/` is not in it — and because
    #: `phase_roots` resolves `Root.REPO` from this file, never from a flag (see `Root`).
    repo_fixture: Optional[Callable[[pathlib.Path], pathlib.Path]] = None
    #: Query parameters merged into every check's document for this control's phase. The third
    #: way to build a broken world, beside the headers and the fixture: the subject is behind a
    #: switch the PAGE owns, so the control turns it on through the page's own interface rather
    #: than by hand-editing privileged code. src/kernel/kernel.mjs:513-516 refuses the stall hook
    #: unless the page asked for a bench boot, so the switch cannot be left armed by accident.
    query: Tuple[Tuple[str, str], ...] = ()


def score(expect: Expect, name: str, result: Optional[Result], gated: str) -> List[str]:
    """Every way an observed result fails to be what was declared for it.

    One scorer for `--negative` and for the `--prove-failure no-isolation` phase, so the two
    cannot disagree about what removing a capability is supposed to do to a check.
    """
    problems: List[str] = []
    observed = gated or (result.outcome if result is not None else "did not run")
    satisfied = (observed == Outcome.BROKEN if expect.outcome == UNMEASURABLE
                 else observed == expect.outcome)
    if not satisfied:
        problems.append(
            "%s came out %s, want %s%s - %s"
            % (name, observed, expect.outcome, (" (%s)" % expect.why) if expect.why else "",
               "the check is not measuring what it claims" if expect.outcome != Outcome.PASS
               else "the control broke something the check should not care about"))
    if gated or result is None:
        # A world that refused before Chrome recorded no labels. Rule 10 forbids declaring any
        # for such an outcome, so there is nothing further to score.
        return problems
    for label in expect.failed:
        if label not in result.labels:
            problems.append(
                "%s is declared to fail %r under this control and recorded no expectation by "
                "that name, so the control's own subject is not being asserted" % (name, label))
        elif label not in result.failed_labels:
            problems.append(
                "%s recorded %r and it HELD under this control, so whatever turned the check red "
                "is not the thing this control is named for" % (name, label))
    for label in expect.held:
        if label not in result.labels:
            problems.append(
                "%s is declared to keep %r under this control and recorded no expectation by "
                "that name" % (name, label))
        elif label in result.failed_labels:
            problems.append(
                "%s recorded %r and it FAILED under this control, which the control claims not "
                "to touch" % (name, label))
    return problems


def _empty_root(_source: pathlib.Path) -> pathlib.Path:
    return pathlib.Path(tempfile.mkdtemp(prefix="webos-check-empty-"))


def _patch_tree(source: pathlib.Path, relative: str, needle: str,
                replacement: str) -> pathlib.Path:
    """Copy the served tree to a tmpdir and replace ONE occurrence in ONE file.

    The fixture verifies its own patch: exactly one replacement, and the written bytes differ
    from the original at exactly that offset. A control that silently patched nothing is the
    worst case in this file. Patches never go into the repo.

    `relative` is a path under the served root, so one patcher serves both a capability probe in
    `www/index.html` and a userland constant under `src/`. Two patchers would be two sets of
    self-verification to keep in step, which is the defect the single-definition rule names.
    """
    where = "%s/%s" % (source, relative)
    try:
        original = (source / relative).read_text(encoding="utf-8")
    except OSError as error:
        # An OSError escaping here exits 1 - the code for "a product expectation failed" - with
        # a bare traceback, so a control that could not be built would read as a product defect.
        raise ServeError("the fixture could not read %s: %s" % (where, error),
                         reason=Gate.FIXTURE) from error
    if original.count(needle) != 1:
        raise ServeError(
            "the fixture expected exactly one occurrence of %r in %s and found %d, "
            "so it would have patched the wrong thing or nothing at all"
            % (needle, where, original.count(needle)), reason=Gate.FIXTURE)
    patched = original.replace(needle, replacement, 1)
    offset = original.index(needle)
    if patched == original:
        raise ServeError("the fixture changed nothing in %s" % where, reason=Gate.FIXTURE)
    if patched[:offset] != original[:offset]:
        raise ServeError("the fixture changed bytes before offset %d, not just the needle"
                         % offset, reason=Gate.FIXTURE)
    if patched[offset:offset + len(needle)] == original[offset:offset + len(needle)]:
        raise ServeError("the fixture left the needle at offset %d untouched" % offset,
                         reason=Gate.FIXTURE)

    root = pathlib.Path(tempfile.mkdtemp(prefix="webos-check-fixture-"))
    shutil.copytree(str(source), str(root), dirs_exist_ok=True)
    (root / relative).write_text(patched, encoding="utf-8")
    return root


def _patch_probe(source: pathlib.Path, needle: str) -> pathlib.Path:
    """Force one of `www/index.html`'s capability probes to return false."""
    return _patch_tree(source, "index.html", needle, "() => false")


#: THE REQUIRED ROW THIS CONTROL BREAKS, AND IT IS `OffscreenCanvas` RATHER THAN `OPFS`.
#: It was `OPFS` until constraint 364 made that row optional: the kernel now carries a RAM device
#: and a browser with no OPFS at all still gets a desktop, so forcing that probe false no longer
#: turns any verdict and the control would have been satisfied by a page that boots. The comment on
#: `patched-required` below predicted exactly this world and said to decide which side was right -
#: the page is, and the control moves.
#:
#: `OffscreenCanvas` is required and has no fallback: a window surface IS an OffscreenCanvas
#: (constraint 219), so there is nothing for the kernel to substitute. It is also a SYNCHRONOUS
#: page-side probe, which is what `_patch_probe` can reach.
_REQUIRED_PROBE = "() => typeof OffscreenCanvas === 'function'"
#: The four check_boot expectations a forced-false required probe turns red: the row itself, and
#: the page's verdict rendered three ways.
_PATCHED_REQUIRED_FAILS = ("OffscreenCanvas state", "verdict flag", "verdict class",
                           "verdict text")

#: www/index.html's optional rows, as PROBES rather than as a count, because there are now three
#: and each is optional for its own reason: `backdrop-filter` is cosmetic, and `OPFS` and the sync
#: handle are answered by the kernel's own device (constraint 364). A check that cannot tell an
#: optional row from a required one is not checking the split, it is checking that ten rows read
#: 'present'.
_BACKDROP_PROBE = "() => CSS.supports('backdrop-filter', 'blur(9px)')"
_OPFS_PROBE = "() => typeof navigator?.storage?.getDirectory === 'function'"

#: The page's rows, in the page's order, with whether the page treats each as fatal. Rows 1-7
#: are the synchronous probes (www/index.html:40-55); rows 8-10 are the three the page can only
#: get from a worker, because createSyncAccessHandle exists nowhere else (www/index.html:73-74,
#: :101-108). THREE ROWS ARE OPTIONAL and each for its own reason: backdrop-filter is cosmetic,
#: and OPFS and the sync handle are answered by the kernel's own RAM device (constraint 364). The
#: page holds the same flag as DATA on the row rather than as a test on its name, for the reason
#: this tuple exists: two reasons spelled in a predicate is where a third is forgotten.
#:
#: This tuple is the harness's own expectation and is deliberately NOT read back from the page.
#: An expectation derived from the subject is one the subject cannot fail. The cost is real and
#: points the right way: editing www/index.html fails check_boot until this tuple is edited
#: too. When the drift message fires, decide which side is right. Do not delete the assertion.
#:
#: It sits here, above the controls, because check_boot's label inventory and therefore every
#: control's `held` set are derived from it.
PREFLIGHT_ROWS = (
    ("crossOriginIsolated", True),
    ("SharedArrayBuffer", True),
    ("Atomics.wait", True),
    ("dedicated Worker", True),
    ("OPFS", False),
    ("OffscreenCanvas", True),
    ("backdrop-filter", False),
    ("worker is isolated", True),
    ("OPFS sync handle", False),
    ("worker can block", True),
)

#: The three rows the page can only get from INSIDE one dedicated worker — rows 8-10 above, named
#: rather than sliced, because a position is not a fact about what they have in common.
#:
#: WHAT THEY HAVE IN COMMON IS THE WORKER, AND THAT IS THE WHOLE SUBJECT: `createSyncAccessHandle`
#: exists nowhere else and `Atomics.wait` throws on this thread, so all three are measured by the
#: ONE blob worker at www/index.html:166. They therefore cannot fail independently of each other —
#: a worker that never started leaves all three UNMEASURED, and reporting that as three absent
#: capabilities sends a reader to OPFS and to Atomics when neither was ever asked.
#:
#: A SUBSET OF `PREFLIGHT_ROWS`, ASSERTED AT IMPORT. The two are the harness's own expectation and
#: are deliberately not read back from the page (see above), so a row renamed in www/index.html
#: must fail loudly here rather than leave `check_landing`'s clause asserting a name that is on
#: neither side.
WORKER_PROBE_ROWS = ("worker is isolated", "OPFS sync handle", "worker can block")
_unknown_worker_rows = sorted(set(WORKER_PROBE_ROWS) - {name for name, _ in PREFLIGHT_ROWS})
if _unknown_worker_rows:
    raise RegistryError(
        "WORKER_PROBE_ROWS names %s, which PREFLIGHT_ROWS does not carry. One of the two was "
        "renamed and the clause about one fault being named once would be about nothing"
        % ", ".join(repr(name) for name in _unknown_worker_rows))

#: state text -> the class the page paints it with (www/index.html:68-69 for the synchronous
#: rows, :113-114 for the worker rows). The pairing is the assertion: a green MISSING, or a
#: 'present' with no class, is a page telling the DOM one thing and the human reading it
#: another. ('absent', '') was measured under --negative patched-optional on Chrome 157: the
#: row reads state='absent', class='', why non-empty, and the verdict stays 'ok'. Note the
#: check passes under either state for that row, so the pass alone is not evidence the control
#: fired - the row had to be read directly.
STATE_CLASS = {"present": "ok", "MISSING": "bad", "absent": ""}

#: Every label check_boot records, in body order: the row-name set, then two per row, then the
#: painted-colour injectivity, the page's verdict three ways, two live re-probes, the two
#: response headers and the served-bytes witness. 1 + 20 + 1 + 3 + 2 + 2 + 1 = 30.
BOOT_LABELS = (
    ("row names",)
    + tuple(part for name, _ in PREFLIGHT_ROWS
            for part in ("%s state" % name, "%s cell" % name))
    + ("state colours distinguish states", "verdict flag", "verdict class", "verdict text",
       "live crossOriginIsolated", "live SharedArrayBuffer",
       "document COOP", "document COEP", "served index.html")
)


def mouse_drag(page, start, end, steps: int = 8) -> None:
    """A real press, several moves and a release, through `Input.dispatchMouseEvent`.

    SEVERAL MOVES AND NOT ONE: a program that draws a line from its last point to this one needs
    at least two points to draw anything, and one jump from press to release is what a synthesised
    drag looks like rather than what a hand does.

    The coordinates come from the page, which reads them off the canvas's own bounding rectangle: a
    surface is SCALED to its client area, so nothing outside the page knows where a surface pixel
    is on screen.
    """
    page.call("Input.dispatchMouseEvent", type="mousePressed", x=start["x"], y=start["y"],
              button="left", buttons=1, clickCount=1)
    for i in range(1, steps + 1):
        page.call("Input.dispatchMouseEvent", type="mouseMoved",
                  x=start["x"] + (end["x"] - start["x"]) * i // steps,
                  y=start["y"] + (end["y"] - start["y"]) * i // steps,
                  button="left", buttons=1)
    page.call("Input.dispatchMouseEvent", type="mouseReleased", x=end["x"], y=end["y"],
              button="left", buttons=0, clickCount=1)


#: One `Input.dispatchMouseEvent` button name and bitmask per button a gesture may ask for.
_BUTTONS = {"left": 1, "right": 2, "middle": 4}


def _perform_gesture(page, want: Dict[str, Any], *, held: bool) -> bool:
    """Perform ONE gesture a page asked for, with real input. Returns whether a button is now down.

    The page publishes what it needs and where (www/pagekernel.mjs `gestureAsker`); this is the
    other half. `press`/`move`/`release` are separate kinds so a page can MEASURE MID-GESTURE,
    which is what a snap threshold needs: arm at the edge, read the state, drag out 19 px, read it
    again. A single `drag` cannot answer a question about the middle of itself.
    """
    kind = str(want.get("kind") or "")
    at = want.get("at") or want.get("from") or {}
    # THE KIND IMPLIES THE BUTTON, and the first version made the spec carry it: a page asking for
    # a `rightclick` without also saying `button: "right"` got a LEFT click, which on a taskbar
    # button is a perfectly good gesture that does something else entirely. The jump-list proof
    # found a window list on screen and the shell's own counter said `jumpOpens: 0`.
    button = str(want.get("button") or ("right" if kind == "rightclick" else "left"))
    mask = _BUTTONS.get(button, 1)

    # Chrome's `modifiers` bitmask: Alt 1, Ctrl 2, Meta 4, Shift 8 — the same one `cdp.py` uses for
    # keys. A gesture asks for it by number because that is what the protocol takes, and a ctrl-click
    # is a real modifier-held click rather than a second kind of event.
    modifiers = int(want.get("modifiers") or 0)

    def mouse(event_type, point, *, buttons, clicks=0):
        # `button` is WHICH button this event is about and `buttons` is what is held. A move with
        # nothing held must say `none`, or Chrome reports a drag of a button that is not down.
        params = {"type": event_type, "x": int(point["x"]), "y": int(point["y"]),
                  "button": button if (buttons or event_type != "mouseMoved") else "none",
                  "buttons": buttons, "modifiers": modifiers}
        if clicks:
            params["clickCount"] = clicks
        page.call("Input.dispatchMouseEvent", **params)

    if kind == "drag":
        mouse_drag(page, want["from"], want["to"], int(want.get("steps") or 8))
        return False
    if kind == "press":
        mouse("mousePressed", at, buttons=mask, clicks=1)
        return True
    if kind == "move":
        # The button mask carries whether this is a drag or a hover, which is the one thing a
        # `mouseMoved` cannot be derived from: `src/wm/winhost.mjs` ignores a move with no button.
        mouse("mouseMoved", at, buttons=mask if held else 0)
        return held
    if kind == "release":
        mouse("mouseReleased", at, buttons=0, clicks=1)
        return False
    if kind in ("click", "rightclick"):
        mouse("mousePressed", at, buttons=mask, clicks=1)
        mouse("mouseReleased", at, buttons=0, clicks=1)
        return False
    if kind == "dblclick":
        # The SECOND press carries clickCount 2, which is what makes Blink synthesise `dblclick`;
        # two independent clicks do not.
        mouse("mousePressed", at, buttons=mask, clicks=1)
        mouse("mouseReleased", at, buttons=0, clicks=1)
        mouse("mousePressed", at, buttons=mask, clicks=2)
        mouse("mouseReleased", at, buttons=0, clicks=2)
        return False
    if kind == "hover":
        mouse("mouseMoved", at, buttons=0)
        return held
    if kind == "wheel":
        # `deltaX`/`deltaY` ARE DEVICE PIXELS, and the page is the side that scaled them: a
        # CDP-dispatched wheel delta is in device px and the `wheel` event delivers
        # `deltaY / devicePixelRatio` (constraint 297, fitted 12/12 across four deltas and three
        # ratios in bench/m17-wheel/probe.py). So a driver that dispatched a constant and a page
        # that asserted a constant would both be right at dpr 1 and wrong by the ratio at dpr 2.
        #
        # `gapMs` IS A MEASUREMENT AND NOT POLITENESS. A non-passive `wheel` listener makes the
        # compositor wait for the main thread's ack, and events that arrive unacked are coalesced
        # BEFORE script sees them: an unpaced 300-notch burst into a window whose program is not
        # draining arrived as 75 records, which would credit the transport for the kernel's
        # coalescing. At 10 ms, 300 of 300 arrive (www/m17.html's WHEEL_GAP_MS).
        dx = float(want.get("deltaX") or 0)
        dy = float(want.get("deltaY") or 0)
        gap = float(want.get("gapMs") or 0) / 1000.0
        for _ in range(max(1, int(want.get("times") or 1))):
            page.call("Input.dispatchMouseEvent", type="mouseWheel",
                      x=int(at["x"]), y=int(at["y"]), deltaX=dx, deltaY=dy,
                      button="none", buttons=0, modifiers=modifiers)
            if gap:
                time.sleep(gap)
        return held
    if kind == "key":
        for _ in range(max(1, int(want.get("times") or 1))):
            page.press(str(want["key"]), shift=bool(want.get("shift")), modifiers=modifiers)
        return held
    if kind == "type":
        page.type_keys(str(want.get("text") or ""))
        return held
    raise Unmeasurable("the page asked for a %r gesture, which no driver here performs" % kind)


def drive_gestures(env: Env, flag: str, *, timeout: float = 300.0) -> int:
    """Perform every gesture `globalThis.<flag>` asks for until the page reaches a terminal state.

    THE PAGE CANNOT DRIVE ITS OWN. A synthesised `PointerEvent` is `isTrusted === false` and
    `setPointerCapture` refuses a pointerId no live pointer owns (constraint 175) - so a window
    manager driven by the page under test is a window manager nobody has moved. A human reading
    the page performs the same asks by hand, which is what the bench shells are for.

    Returns how many gestures were performed, so a check can assert the page was really driven
    rather than having finished without asking for anything.
    """
    deadline = time.monotonic() + timeout
    read = ("(() => { const M = globalThis.%s || {}; return JSON.stringify({"
            "state: String(M.state || ''), phase: String(M.phase || ''),"
            "want: M.want || null, why: String(M.why || '') }) })()" % flag)
    performed = 0
    held = False
    last = ""
    while True:
        row = json.loads(env.page.evaluate(read) or "{}")
        want = row.get("want")
        # THE ID GUARD, and it is not optional: the page clears `want` only once its own poll sees
        # the receipt, so without this the same gesture is performed two or three times - which for
        # a `dblclick` or a `press` is a different gesture entirely.
        if want and want.get("id") != last:
            held = _perform_gesture(env.page, want, held=held)
            env.page.evaluate("globalThis.%s.driven = %s" % (flag, json.dumps(want["id"])))
            last = want["id"]
            performed += 1
            continue
        if row.get("state") in ("done", "aborted", "error"):
            return performed
        if time.monotonic() >= deadline:
            raise Unmeasurable(
                "globalThis.%s never reached a terminal state within %.0fs: state=%r phase=%r "
                "want=%r why=%r. %d gesture(s) were performed."
                % (flag, timeout, row.get("state"), row.get("phase"), want, row.get("why"),
                   performed))
        time.sleep(0.02)


def held_rest(labels: Tuple[str, ...], failed: Tuple[str, ...]) -> Tuple[str, ...]:
    """Every label a check records that this control does not turn red - DERIVED, never listed.

    A hand-written `held` is the H5 defect in miniature: it is a subset nobody has to extend,
    so an expectation added to a check body is scored by no control and the gate still reports
    "1 red and N intact". Deriving it means a new label is held by default and the control run
    says so the first time it is not.
    """
    unknown = sorted(set(failed) - set(labels))
    if unknown:
        # Raised, not returned: a declaration naming a label the check cannot record is a
        # registry defect, and audit rule 14 reports it beside the rest. This guard is for the
        # order of definition - CONTROLS is built before audit() runs.
        raise RegistryError(
            "a negative control declares %s as failing, and the check records no label by that "
            "name" % ", ".join(repr(label) for label in unknown))
    return tuple(label for label in labels if label not in failed)


#: The four required rows COOP/COEP removal turns red, measured on Chrome 157 and recorded the
#: same way in MILESTONES.md:54-57. NOT `OPFS sync handle`: a sync access handle does not need
#: cross-origin isolation, so a control that expected all ten rows red would be wrong about the
#: platform and would start passing for the wrong reason the day that changed.
_ISOLATION_ROWS = ("crossOriginIsolated", "SharedArrayBuffer", "worker is isolated",
                   "worker can block")

#: The eleven check_boot expectations removing COOP/COEP turns red: the four rows above, the
#: page's verdict rendered three ways, the two live re-probes and the two response headers.
_NO_ISOLATION_FAILS = (
    tuple("%s state" % row for row in _ISOLATION_ROWS)
    + ("verdict flag", "verdict class", "verdict text",
       "live crossOriginIsolated", "live SharedArrayBuffer", "document COOP", "document COEP")
)

#: Every label check_syscall records, in body order. This is the registry's inventory: the count
#: below is its length, each negative control's `held` is derived from it, and run_one refuses a
#: run whose body records anything else.
SYSCALL_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "abi fingerprint agrees",
    "kernel applied the cfg it was handed",
    "percentile known-answer vectors",
    "processes reporting",
    "getpid returns each process's own pid",
    "each process's self-reported pid",
    "every windowed call returned the right answer",
    "calls issued",
    "accounting identity",
    "no error or lost-reply path",
    "every park returned its reply",
    "re-arms under the ceiling",
    "histogram represents every sample",
    "not-equal fast path reached",
    "not-equal returned the reply, not an error",
    "not-equal counted on both sides",
    "kernel reached N outstanding calls",
    "depth instrument within bounds",
    "concurrency gates",
    "page and harness read the same accept bar",
    "page and harness read the same headline quantile",
    "clock fine enough to describe the channel",
    "p99 printable",
    "the headline p99 is the 99th percentile",
    "pooled p99 within the worst per-process p99",
    "p50 under the regression bar",
    "p99 under the tail ceiling",
    "document COOP",
    "document COEP",
    "served m0.html",
)

#: Every label check_m1 records, in body order. Fourteen; one more if the added expectation
#: lands on the ratchet in scripts/check_floors.json via --bless.
M1_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "abi fingerprint published",
    "proof_a ok",
    "proof_b ok",
    "proof_c ok",
    "proof_d ok",
    "proof_d within bound",
    "proof_e ok",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m1.html",
)

#: What the phases that are NOT about scale use instead: both negative controls, and the
#: inversion phase. ONE number, because it is one fact — the file count at which proof (a) still
#: exercises every clause and the run is seconds rather than a minute. Measured: the inversion
#: phase went from 73 s (and a 300 s page-level timeout one run in two) to under 10 s.
M2_CONTROL_FILES = 400

#: Every label check_m2 records, in body order. The registry's inventory: the count is its length,
#: each negative control's `held` is derived from it, and run_one refuses a run whose body records
#: anything else.
M2_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "abi fingerprint published",
    # THE NOTE CHANNEL AS A CLAUSE, page-wide. Zero is the measured normal (38 before one inode's
    # operations were serialized, none after at 60, 200 and 10,000 files), so a note that only
    # reaches a log is a failure nobody reads.
    "the storage edge raised no note in any section",
    # (a) 10,000 files survive a reload byte- and mode-intact. Split into clauses because the
    #     ordering control leaves the METADATA whole and destroys only the DATA, and a single
    #     "proof_a ok" could not have said that.
    "proof_a ok",
    "proof_a wrote every file",
    "proof_a every byte survived the reload",
    "proof_a every mode bit survived the reload",
    "proof_a mounted read-write both times",
    "proof_a boot lock taken inside its budget",
    "proof_a fsck clean after the reload",
    "proof_a fsck wrote nothing",
    "proof_a blob sweep accounts for every file",
    # (b) a journal truncated mid-record. Three tears, three guards.
    "proof_b ok",
    "proof_b1 truncated tail reported",
    "proof_b2 zero-padded tail reported",
    "proof_b3 flipped mode field reported",
    "proof_b nothing was reseeded",
    "proof_b a torn journal mounts read-only",
    "proof_b the user's file kept a mode somebody wrote",
    # (c) two concurrent opens of one file both succeed, and the swing under them.
    "proof_c ok",
    "proof_c two concurrent opens both succeeded",
    "proof_c both readers saw the committed bytes",
    "proof_c a later opener saw the new generation",
    # The HELD description, re-read after the swing. This replaced "the superseded blob outlived
    # its reader", which was the stale read in assertion form: the holder stayed pinned to the
    # generation it opened, which is how one fd came to report fstat 40 while pread on the same fd
    # returned 8. POSIX has two fds on one file sharing the FILE, so the holder must follow — and
    # with no reader left on the superseded generation its removal is immediate, which the clause
    # below reads off the directory. The DEFERRED arm moved to the `drop` section, where a
    # reference genuinely outlives the free.
    "proof_c the held fd followed the swing",
    "proof_c the holder outlived the other description's close",
    "proof_c the superseded generation left the directory",
    # (d) two concurrent WRITERS on one inode. Proof (c) has two readers and a third-process
    #     writer, and two live WRITE descriptions on one inode was the configuration in which
    #     copy-on-write was not atomic: the append-vs-copy-up test read a per-description
    #     snapshot of the committed size, so a write below a size the OTHER description had
    #     published took the append branch and overwrote committed bytes in place.
    "proof_d ok",
    "proof_d two write descriptions on one inode",
    "proof_d the second writer staged a new generation",
    "proof_d both writers' committed bytes survived",
    # An OUTSTANDING APPEND under another description's commit — the state proof (d) cannot
    #     reach, because both of its writers are clean when they write. One state, three
    #     separate failures: a write below another description's published size landing in the
    #     committed generation in place, a commit publishing a size BACKWARDS over fsynced
    #     bytes, and a commit record the writer's own VFS refused reaching the disk and bricking
    #     the next mount read-only. Split into clauses for the same reason proof (a) is: the
    #     final bytes alone came out RIGHT against the broken code, and the clause that moved
    #     was the mid-flight read.
    "pending ok",
    # "Held back" is a claim about the METADATA and is now measured as the metadata not moving —
    # no swing, no journal record. It used to be measured as a FRESH description still seeing the
    # old size, which asserted that the appended bytes were invisible to another description, and
    # that is the stale read rather than the guarantee: POSIX has two fds on one file sharing the
    # file, and `pwrite` had already returned a count for those bytes. The visibility half is now
    # its own clause and asserts the opposite of what the old one did.
    "pending the append was held back from the metadata",
    "pending the append is visible to every description",
    "pending the appending writer staged a new generation",
    "pending the committed generation was never written in place",
    "pending both writers' bytes survived",
    "pending the replay rejected nothing",
    "pending the volume still mounts read-write",
    "pending the bytes survived the remount",
    # WHAT `close()` REPORTS, AND WHAT IT LEAVES BEHIND. Three routes through one question, and
    # each was a separate silent loss that the round of attacks after the one which patched the
    # previous site found. Route 1 is the headline: an acknowledged append under another
    # description's swing, lost with `close()` returning 0 and an explicit fsck reporting the
    # volume clean, because the blob's length matched the size the metadata published.
    "drop ok",
    "drop the append was acknowledged twice",
    "drop close reported success",
    "drop the acknowledged bytes are in the file",
    "drop the volume is clean afterwards",
    "drop a superseded stage is re-based, not discarded",
    "drop a re-staged commit left no staged blob behind",
    "drop every call on an unlinked description refuses alike",
    "drop an unlinked file's blob outlived its last descriptor",
    # ROUTE 4, AND THE ONE CALLER THAT CANNOT READ A RETURN VALUE. A writer killed holding a staged
    # generation under contention: teardown commits and cannot await, so the note channel is the
    # only report there is. 3 of 12 acknowledged writes were destroyed before one inode's
    # operations were serialized, every one of them named in a note nothing asserted on — which is
    # why the second label here reads the kernel's note COUNT.
    "drop a killed writer's acknowledged bytes survive",
    "drop the note channel stayed silent under a killed writer",
    # THE COMMIT IS A COMPARE-AND-SWAP, and the five scenarios are five losses that reported
    # success. The copy a copy-up takes is speculative, and a speculative copy is only valid if
    # nothing moved underneath it — which the commit never checked. The slack pair is the other
    # half of the same sentence: the published size is the only authority on what a file contains,
    # so bytes above it are reclaimable slack, reportable by fsck and invisible to every reader.
    "cas ok",
    "cas base keeps every acknowledged byte",
    "cas twostage keeps every acknowledged byte",
    "cas m4 keeps every acknowledged byte",
    # THE SLACK PAIR AS A RACE, which is different from the slack pair as a plant below: a write
    # INSIDE the region an uncommitted append opened moves neither the generation nor the extent, so
    # a stamp made of those two numbers could not see it and the next staged commit reverted it.
    # `slackwide` is the same ordering one byte wider, where the extent does move — the boundary,
    # kept beside it so "the counter is bumped by an in-place write" is distinguishable from "the
    # extent happened to move".
    "cas slackin keeps every acknowledged byte",
    "cas slackwide keeps every acknowledged byte",
    # ONE DESCRIPTION'S read, fstat AND SEEK_END, after another description published a SHORTER
    # file. `read` clamped to the base its copy came from while the other two read the extent now.
    "cas dirtytrunc keeps every acknowledged byte",
    "cas uncommitted slack does not resurrect",
    "cas fsck reports a blob longer than its published size",
    "cas two overlapping opens of one name both succeed",
    "cas contention refuses only under EBUSY",
    # WHAT A CALLER WHO RETRIES -EBUSY IS TOLD, and what the journal looks like underneath the same
    # workload. Two different defects, one two-writer run: a retry was answered 0 over a stage the
    # refusal had discarded, and two concurrent appends took one sequence number, which makes replay
    # discard every record after it.
    "cas a retried fsync is never told a discarded write is durable",
    "cas the journal's sequences are strictly consecutive",
    # A STAGED GENERATION A CRASH LEFT BEHIND. The staging floor was seeded from the generations
    #     the METADATA names, which are the committed ones — so an orphan from a crash between a
    #     copy-up and its commit was invisible to it, the next write reused that generation
    #     number, and the orphan's bytes became the file's. fsck reported the volume clean,
    #     because the blob's length matched the size the metadata published.
    "orphan ok",
    "orphan the orphaned generation was on disk",
    "orphan a grown range reads as zeroes",
    "orphan the orphaned generation was not reused",
    # A refused mount, in the KERNEL rather than in fsck. src/fs/fsck.mjs returning 'refuse' is
    # checked under Node; the reseed lives in the caller, and the caller's refuse arm was
    # exercised by nothing — so webxp's defect could be reinstated there with every proof and
    # every host test still passing.
    "refuse all three slots were corrupted",
    "refuse the mount refused",
    "refuse the volume was not touched",
    "refuse no tree was invented",
    # A SLOT THAT CANNOT BE READ, which is the refused mount's error-path twin. A healthy volume's
    # journal is EMPTY because the last snapshot truncated it, so the slots are the only evidence
    # the volume exists — and an errno read as "absent" made all of it vanish at once and reached
    # the FRESH arm, the one arm allowed to write. Measured against the pre-fix reader: one
    # unreadable slot mounted READ-WRITE with `problems` empty, and three produced a tree of one
    # inode over a volume of 28 with its 10 blobs orphaned on disk.
    "unreadable the slot read refused with something other than absence",
    "unreadable the journal was empty, so only the slots said the volume existed",
    "unreadable one unreadable slot mounts read-only at the same generation",
    "unreadable one unreadable slot keeps its tree",
    "unreadable every unreadable slot refuses",
    "unreadable both verdicts name the slot that could not be read",
    "unreadable neither verdict wrote anything",
    # O_APPEND, WHICH WAS A SEEK AT OPEN. One process, four calls, no race: two appending
    # descriptions both get the end read once, and the second writes over the first with `write`
    # returning 4 and `fsync` returning 0 to each. M5's `>>` is the caller that will hit it.
    "append both O_APPEND writes were acknowledged",
    "append two O_APPEND writers both keep their bytes",
    "append the volume is clean afterwards",
    # EVERY ASYNC SYSCALL COMPLETION, ACROSS EVERY SECTION. `later()` is the completion path for
    # open, write, fsync, truncate and close, and its rejection arm used to answer a bare -EIO that
    # named nothing: a kernel-side exception was indistinguishable from a real storage error. The
    # count is summed over every kernel this page boots, and the second clause is its anti-vacuity
    # — a zero nobody could read is not a zero.
    "no async syscall completion was rejected in any section",
    "every kernel's counters were read before it was terminated",
    # Constraints 23 and 24, as traces off the storage edge rather than as readings of the code.
    "order the blob flush precedes the journal append",
    "order one directory handle for the module's life",
    # The rest of the ABI. Not a fourth proof — the milestone owes three — but a call the suite
    # never issues is a call nobody has shown works, and the three proofs reach twelve of the
    # thirty-nine.
    "every other syscall answers correctly",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m2.html",
)

#: What dropping the data-before-metadata ordering turns red, MEASURED under the control at
#: a_n=8 on Chrome 157.0.8103.52 (`bench/fs-core/probe.py --files 8 --no-cow-order`):
#: bytesOk 0 of 8, modesOk 8 of 8, fsck "8 blob(s) are SHORTER than the size the metadata
#: publishes", proof_c's three readers all summing 0.
_NO_COW_ORDER_FAILS = (
    "proof_a ok",
    "proof_a every byte survived the reload",
    "proof_a fsck clean after the reload",
    "proof_a blob sweep accounts for every file",
    "proof_c ok",
    "proof_c both readers saw the committed bytes",
    "proof_c a later opener saw the new generation",
    # The held fd still FOLLOWS the swing under the control — it resolves the new generation and
    # reports its size — and reads 0 bytes out of it, because the control emptied the blob. So the
    # byte clause moves and the directory clause beside it does not, which is the same split as
    # everywhere else in this list. Measured at a_n=400: re-read size 8, read 0, checksum 0
    # against the overwrite's 1308.
    "proof_c the held fd followed the swing",
    # Proof (d) splits the same way: both writers still OPEN the inode and the second still STAGES
    # a new generation — the copy-up decision is metadata and the control does not touch it — and
    # the bytes are what goes. The copy-up copies out of a blob the control emptied, so the
    # surviving-bytes clause is the one that moves.
    "proof_d ok",
    "proof_d both writers' committed bytes survived",
    # The pending proof splits the same way again, and the split is sharper because it has more
    # metadata clauses: the append is still held back from the metadata, the copy-up still
    # happens, the refused commit still leaves no record, and the volume still mounts
    # READ-WRITE — only the three byte clauses move. Measured at a_n=400 under the control: the
    # mid-flight read saw 0 rather than the first writer's 0xa1, pcheck read 0 of 104 bytes, and
    # the remount came up rw with problems: [].
    "pending ok",
    "pending the committed generation was never written in place",
    "pending both writers' bytes survived",
    "pending the bytes survived the remount",
    # The drop section splits the same way, and the split is worth reading because this section is
    # ABOUT a silent loss: the append is still acknowledged, both closes still return 0, the
    # refusal is still reported, the staged blob is still freed and the unlinked blob still
    # outlives its descriptor — every one of those is metadata. What moves is the bytes, and with
    # them the fsck clause, which under the control reports `ro` with 402 blobs SHORTER than the
    # size the metadata publishes. Measured at a_n=400: check size 12 of a wanted 12 with
    # belowOk=false and tailOk=false, over blobs that are all 0 bytes long.
    "drop ok",
    "drop the acknowledged bytes are in the file",
    "drop the volume is clean afterwards",
    # THE RE-BASE CLAUSE MOVES WITH THE BYTES, and its three ranges say why: under the control the
    # merge's head, middle and grown ranges all read as zeroes, because the blob every one of them
    # was copied from was emptied after its commit.
    "drop a superseded stage is re-based, not discarded",
    # THE KILLED-WRITER ROUTE MOVES AS A PAIR, and the pair is the control's whole point here.
    # Measured at a_n=400 under the control: all twelve writes still ACKNOWLEDGED (the control
    # touches no decision, only the bytes) and all twelve vanished, with the explicit fsck
    # reporting `ro` and `blobs`. The note channel then carries 2,400 of them — "staged generation
    # 22.2 is 4 byte(s) on disk and its commit would publish 8", which is the commit refusing to
    # name bytes that are not there — so the silence clause moves too. A control under which the
    # note count stayed at zero would mean the count was not reading the channel.
    "drop a killed writer's acknowledged bytes survive",
    "drop the note channel stayed silent under a killed writer",
    # AND THE PAGE-WIDE NOTE CLAUSE WITH IT: 2,587 notes across the run under the control against
    # none on a clean one, so the count is reading the channel rather than a constant.
    "the storage edge raised no note in any section",
    # TWO CLAUSES HERE ARE THE CONTROL'S OWN SUBJECT REACHING FURTHER THAN IT USED TO, and they are
    # the only entries in this list that are not byte clauses. The commit now compares the size it
    # is about to publish against the staged blob's OWN LENGTH, and the control's state — metadata
    # that names bytes which are not there — is exactly what that comparison refuses: the copy-up
    # copies 0 of 40 bytes out of an emptied blob, so the commit will not publish 40 over a 16-byte
    # generation and `fsync` answers -EIO. Measured at a_n=400: proof (d)'s second writer still
    # takes the copy-up branch (copyUps 0 -> 1) and its staged generation is then DISCARDED, so the
    # "new blob on disk" half of that clause is what moves. Refusing to publish a size the blob
    # does not have is the invariant; a control that left it unexercised would be the weaker report.
    "proof_d the second writer staged a new generation",
    # THE CAS SECTION, and its split is the sharpest in this list: six of its seven clauses are
    # about bytes or about the counters that prove a race happened, and all six move. The seventh —
    # two overlapping opens of one name — is pure metadata and HOLDS, which is what keeps the
    # section from reading as "everything fails under the control".
    "cas ok",
    "cas base keeps every acknowledged byte",
    "cas twostage keeps every acknowledged byte",
    "cas m4 keeps every acknowledged byte",
    # THE SLACK PAIR AND THE TWO-BASE READ SPLIT THE SAME WAY, and the halves that HOLD say which
    # clause is which. Measured at a_n=400 under the control: `slackin` and `slackwide` still make
    # the compare-and-swap fire (casFired true) and lose their bytes, because the generation every
    # commit published was emptied afterwards - final.read 0 of a published 12. `dirtytrunc`'s
    # THREE ANSWERS STILL AGREE (fdSize 4, readLen 4, seekEnd 4, threeAgree true): the renderer is
    # metadata and the control does not touch it, so what moves is the byte at offset 0.
    "cas slackin keeps every acknowledged byte",
    "cas slackwide keeps every acknowledged byte",
    "cas dirtytrunc keeps every acknowledged byte",
    # THE RETRY CLAUSE MOVES BECAUSE ITS SUBJECT IS A BYTE: it reads back what a 0 from `fsync`
    # claimed. Under the control every commit's generation is emptied, so the read-back finds
    # nothing — measured 192 of 200 rounds claiming durability over a file that reads 0 bytes, and
    # the refusals arrive as EIO from the staged-length assertion rather than as EBUSY. The journal
    # clause beside it is NOT in this list and must hold: the control leaves the sequences
    # perfectly consecutive and the blobs short.
    "cas a retried fsync is never told a discarded write is durable",
    "cas uncommitted slack does not resurrect",
    "cas fsck reports a blob longer than its published size",
    # THE CONTENTION CLAUSE IS "ONE KIND OF REFUSAL", and that is a property of a HEALTHY volume.
    # Under the control every staged generation is emptied after its commit, so the staged-length
    # assertion refuses each of the next commits and says why. Measured at a_n=400: errnos
    # [10, 29 x 15] - one EBUSY from the bounded retry running out, then fifteen EIO, each with its
    # own note naming the generation, its length and the size the commit would have published
    # ("staged generation 22.7 is 4 byte(s) on disk and its commit would publish 72"). Every one of
    # those is the control's corruption being refused rather than an unnamed failure, which is what
    # the clause is for on the headline path.
    "cas contention refuses only under EBUSY",
    # The orphan proof splits the same way a third time: the orphan is still on disk, the floor
    # still refuses to reuse its generation — both read off the DIRECTORY — and only the bytes in
    # the grown range go, because the control empties the blob the truncate staged.
    "orphan ok",
    "orphan a grown range reads as zeroes",
    # The O_APPEND section splits the way every data section does: both writes are still
    # ACKNOWLEDGED — the control touches no decision, only the bytes — and what moves is what a
    # fresh reader finds, with the fsck clause beside it, because the control empties each blob
    # after its commit and fsck then reports it SHORTER than the size the metadata publishes.
    "append two O_APPEND writers both keep their bytes",
    "append the volume is clean afterwards",
    # The ordering clause is this control's own subject, read off the trace rather than inferred:
    # with the data-before-metadata ordering dropped there is NO blob flush to precede the journal
    # append. The directory-handle clause beside it is untouched, which is what keeps the two
    # separate.
    "order the blob flush precedes the journal append",
    # Two of its fifty-four rows, and both are data rows: `pread reads from the offset` saw zeros,
    # and `ftruncate kept the bytes below it` saw zeros. Every one of its refusals and all its
    # metadata rows held, which is the same split as the rest of this list.
    "every other syscall answers correctly",
    "verdict is ok",
)

#: What removing the CRC turns red, measured the same way (`--files 8 --no-crc`): b2 and b3 come
#: back `stopped: null, accepted: true`, b3 APPLIES its corrupt record, the volume mounts
#: read-write with no problems at all, and `/d/0/modes/m9` reads 0o656 — a permission nobody wrote.
#:
#: b1 HOLDS, and that is the point. A plain truncation is caught by the record's LENGTH check, not
#: by its checksum, so a control that moved all three tears would not have said which guard it
#: removed. The holding clause is the evidence that the two guards are different guards.
_NO_CRC_FAILS = (
    "proof_b ok",
    "proof_b2 zero-padded tail reported",
    "proof_b3 flipped mode field reported",
    "proof_b a torn journal mounts read-only",
    "proof_b the user's file kept a mode somebody wrote",
    "verdict is ok",
)

#: The two labels the no-sigpend control turns red. `verdict is ok` goes with proof_e because the
#: aggregate verdict reads the all-ok of every proof; naming only proof_e would let a verdict
#: regression (e.g. a page that forgets to AND the five proofs) pass under this control.
_NO_SIGPEND_FAILS = ("proof_e ok", "verdict is ok")

#: The one expectation the kernel-stall control is named for; everything else it must leave
#: standing is derived. Named here because the control is scored on WHICH expectation fails: a
#: 2 ms stall that turned the check red by breaking the accounting identity, or by starving the
#: kernel until no cell was produced at all, would satisfy a control scored on Outcome.FAIL alone
#: while proving nothing about latency. Measured on this machine under the control (probe.py
#: --n 16 --window-ms 2600 --warmup 100 --stall-us 2000 --force-not-equal): p99 29,673.6 us
#: against the 500 us bar, 1,296 samples past the 1,000 the withholding rule needs, identity
#: 2967/2967/2967/2967, depth_p50 15 of 16, every anti-vacuity clause still ok, and 1 of 3 forced
#: not-equals.
#: A 2 ms stall drives EVERY percentile to ~29,673 us, so both latency clauses must go red. Naming
#: only one would let a stall that moved the tail but not the median satisfy this control.
_STALL_FAILS = ("p50 under the regression bar", "p99 under the tail ceiling")
_STALL_HOLDS = held_rest(SYSCALL_LABELS, _STALL_FAILS)

#: The one line `reply-without-notify` re-points, and what it re-points it to. `p.seq === 1000` is
#: a reply every process reaches once in a 400 ms window at N=16 and never twice, so the world is
#: one dropped notify per process rather than a channel with no wake protocol at all.
_NOTIFY_LINE = "  const woke = Atomics.notify(ctl, SEQ, 1);"
_NOTIFY_DROPPED = "  const woke = (p.seq === 1000) ? 0 : Atomics.notify(ctl, SEQ, 1);"


def _reply_without_notify(source: pathlib.Path) -> pathlib.Path:
    """ONE reply per process is published with its `Atomics.notify` DROPPED.

    THE POSITIVE CONTROL FOR THE RE-ARM PATH, and the reason the re-arm counters are no longer
    asserted at zero. The reply is stored and the waiter is never woken, so the only thing that can
    find it is the finite re-arm constraint 46 requires - which is the same stub path the
    timeout/notify race reaches, and the one `timedOutButReplied` is named for.

    THE SERVED BYTES AND NOT A BOOT CFG KEY, for `_m23_blit_unvalidated`'s reason: there is no key.
    `reply` is the kernel's single writer of SEQ and the notify beside it, and no bench hook
    reaches inside it.

    IT MOVES ONE LABEL AND THE REST IS THE READING. Measured here before it was registered:
    `timedOutButReplied` 16 of 16 processes, `timedOut` 0, parks of 50.1-54.9 ms on SYS_getpid and
    a pooled max of 55,060 us - so `re-arms under the ceiling` goes red at 16 against 8, and
    EVERYTHING ELSE HOLDS, because 16 replies that only the re-arm could find were still
    delivered, still correct and still counted once. `every park returned its reply` holding
    beside that one red is the whole argument for the split.
    """
    return _patch_tree(source, "src/kernel/kernel.mjs", _NOTIFY_LINE, _NOTIFY_DROPPED)


#: The one label a wake that never arrives may turn red: 16 re-arms against a ceiling of 8.
#: `every park returned its reply`, the accounting identity and `every windowed call returned the
#: right answer` are all in the DERIVED `held` beside it, and that is the control's whole point -
#: a missed wake costs latency, never a reply.
_NO_NOTIFY_FAILS = ("re-arms under the ceiling",)
_NO_NOTIFY_HOLDS = held_rest(SYSCALL_LABELS, _NO_NOTIFY_FAILS)


# M3 — /proc, /dev, mounts, the provider interface, /dev/trace

#: Clause-level, not one label per section, and for the reason M2's are: a control must be scored
#: on WHICH expectations move. "proc_vanish ok" alone could not distinguish a cached listing from
#: a /proc that never listed the pid at all.
M3_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # The mount table, which everything else sits on.
    "mount_table ok",
    "the table has a root, /proc and /dev",
    "every mount reports a distinct non-zero device",
    "only the OPFS root is durable",
    # PROOF 1.
    "proc_list ok",
    "proc_list enumerates the live pids",
    "proc_list shows the reading process itself",
    "proc_list reports every pid as a directory",
    "proc_vanish ok",
    "proc_vanish the killed pid left the listing",
    "proc_vanish stat refuses with ENOENT",
    "proc_vanish open refuses with ENOENT",
    "proc_vanish the survivor is still listed",
    "proc_files ok",
    "proc_files status reports the pid",
    "proc_files status reports the state",
    "proc_files cmdline is NUL-terminated",
    "proc_files cwd is readable",
    "proc_files the fd directory lists the open fds",
    "proc_files a volatile file publishes no size",
    "proc_files fstat reports the snapshot length",
    # PROOF 2.
    "provider_probe ok",
    "provider_probe a ranged GET returns the exact byte count",
    "provider_probe Content-Range is present",
    "provider_probe a missing object is refused",
    "provider_probe the missing object is refused as a bad status",
    "usr_mount ok",
    "usr_mount /usr is in the mount table",
    "usr_mount every manifest entry was read",
    # PROOF 3.
    "trace_seq ok",
    "trace_seq the known sequence is in the trace",
    "trace_seq entry and exit are both recorded",
    "trace_seq the record sequence is monotonic",
    "trace_dropped ok",
    "trace_dropped the counter is displayed",
    "trace_dropped the ring dropped nothing",
    "trace_dropped the ring meets the 16 MiB floor",
    # The table and the read-only rule, observed from userland rather than from the kernel.
    "devices ok",
    "devices stat reports three distinct devices",
    "readonly ok",
    "readonly every mutation on /proc is refused",
    "readonly every refusal is EROFS",
    # /tmp, the one writable mount besides the root.
    "tmpfs ok",
    "tmpfs /tmp is mounted writable and not durable",
    "tmpfs every call succeeded",
    # A symlink whose target is on another mount (constraint 329).
    "crossmount ok",
    "crossmount every call succeeded",
    "crossmount ls through a link lists the target",
    "crossmount the resolved target is on the TARGET's device",
    "crossmount ls through a link into /usr/bin lists its programs",
    # The review's findings, each as the syscalls that tripped it.
    "regress ok",
    "regress no finding reopened",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m3.html",
)

M3_DOCUMENT = "/www/m3.html"

#: `fill` is the syscall count the trace proof issues. 4,000 is far short of the 16 MiB ring's
#: 524,288 records and far past the 64 KiB control's 2,048, which is what makes one number serve
#: both phases.
M3_FILL = 4000

M3_READY = ("(() => { const s = globalThis.M3 && globalThis.M3.state; "
            "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M3 = """(() => {
  const M = globalThis.M3 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    fingerprint: Number(M.kernelFingerprint || 0),
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    // THE STATE A STALLED PROOF RECORDED. www/m4b.html has written this for two milestones and
    // nothing ever read it, so every BROKEN run reported a bare message and threw away the one
    // artifact that localises the stall: which proof, which handshake step, and every message the
    // kernel did send before it stopped.
    stuck: M.stuck ? JSON.stringify(M.stuck) : '',
    faults: (M.faults || []).map((f) => String(f && f.why)),
    notes: (M.notes || []).map(String),
    mount_table: one(P.mount_table),
    proc_list: one(P.proc_list),
    proc_vanish: one(P.proc_vanish),
    proc_files: one(P.proc_files),
    provider_probe: one(P.provider_probe),
    usr_mount: one(P.usr_mount),
    trace_seq: one(P.trace_seq),
    trace_dropped: one(P.trace_dropped),
    devices: one(P.devices),
    readonly: one(P.readonly),
    tmpfs: one(P.tmpfs),
    crossmount: one(P.crossmount),
    regress: one(P.regress),
  }
})()"""

M3_SHAPE = {
    "state": str, "why": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "fingerprint": int,
    "cfg": dict, "errors": list, "faults": list, "notes": list,
    "mount_table": (dict, type(None)),
    "proc_list": (dict, type(None)),
    "proc_vanish": (dict, type(None)),
    "proc_files": (dict, type(None)),
    "provider_probe": (dict, type(None)),
    "usr_mount": (dict, type(None)),
    "trace_seq": (dict, type(None)),
    "trace_dropped": (dict, type(None)),
    "devices": (dict, type(None)),
    "readonly": (dict, type(None)),
    "tmpfs": (dict, type(None)),
    "crossmount": (dict, type(None)),
    "regress": (dict, type(None)),
}

#: Which labels each M3 control must move. Hand-listed because the POINT of a control is that it
#: moves a NAMED subset; `held` is derived from these by held_rest, which refuses a label the
#: check cannot record.
_PROC_CACHE_FAILS = (
    "proc_vanish ok",
    "proc_vanish the killed pid left the listing",
    "verdict is ok",
)
_USR_404_FAILS = (
    "usr_mount ok",
    "usr_mount /usr is in the mount table",
    "usr_mount every manifest entry was read",
    # THREE CROSS-MOUNT LABELS, and they belong to this control honestly rather than by widening:
    # with the manifest replaced by one 404, `/usr` is not added to the mount table at all, so
    # there is no `/usr/bin` for a link to reach and the program's own sweep records the miss.
    # The cross-mount MECHANISM is measured against `/dev` for exactly this reason, so the three
    # labels naming `/dev` and the device number hold under this control (constraint 329).
    "crossmount ok",
    "crossmount every call succeeded",
    "crossmount ls through a link into /usr/bin lists its programs",
    "verdict is ok",
)
_TRACE_TINY_FAILS = (
    "trace_dropped ok",
    "trace_dropped the ring dropped nothing",
    "trace_dropped the ring meets the 16 MiB floor",
    "verdict is ok",
)


# M4 — pipes, process groups, and the dead-peer asymmetry

#: Clause-level, so the control can be scored on WHICH expectations move. Both SIGPIPE proofs
#: depend on the same fatal disposition, and nothing else does — which is what makes the control
#: specific rather than merely destructive.
M4_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # A pipe carries bytes between two processes at all.
    "pipe_basic ok",
    "pipe2 returns two distinct fds",
    "both pipeline stages were reaped",
    # PROOF: `yes | head -1` terminates.
    "yes_head ok",
    "the writer was killed by SIGPIPE",
    "and the reader exited cleanly",
    # PROOF: one signal kills every stage.
    "group_signal ok",
    "both stages share one process group, and the orchestrator is outside it",
    "one kill(-pgid) signalled the group",
    "both stages died of SIGINT",
    # PROOF: a killed writer gives its blocked reader EOF, not an errno.
    "killed_writer_eof ok",
    "the killed writer was reaped",
    "and its blocked reader exited cleanly",
    # PROOF: a blocked writer whose reader died gets SIGPIPE.
    "killed_reader_epipe ok",
    "the blocked writer was killed by SIGPIPE",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m4.html",
)

M4_DOCUMENT = "/www/m4.html"

M4_READY = ("(() => { const s = globalThis.M4 && globalThis.M4.state; "
            "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M4 = """(() => {
  const M = globalThis.M4 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    pipe_basic: one(P.pipe_basic),
    yes_head: one(P.yes_head),
    group_signal: one(P.group_signal),
    killed_writer_eof: one(P.killed_writer_eof),
    killed_reader_epipe: one(P.killed_reader_epipe),
  }
})()"""

M4_SHAPE = {
    "state": str, "why": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list,
    "pipe_basic": (dict, type(None)),
    "yes_head": (dict, type(None)),
    "group_signal": (dict, type(None)),
    "killed_writer_eof": (dict, type(None)),
    "killed_reader_epipe": (dict, type(None)),
}

#: The labels a non-fatal SIGPIPE must move, and only those. Both SIGPIPE proofs, their section
#: flags, and the verdict.
_NO_SIGPIPE_FAILS = (
    "yes_head ok",
    "the writer was killed by SIGPIPE",
    "killed_reader_epipe ok",
    "the blocked writer was killed by SIGPIPE",
    "verdict is ok",
)


# M4b — the pty, the line discipline, poll

#: Clause-level, so each control is scored on the labels it is about. The two Ctrl-C clauses and
#: the blocking-poll clause are the subjects; everything else must hold under both controls.
M4B_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # ECHO and ICANON, whose semantics no authored document specifies — POSIX defaults, assumed.
    "echo ok",
    "a typed line is echoed to the master as CR LF",
    "canonical ok",
    "a partial line leaves the reader parked",
    # THE ONE BEHAVIOUR MILESTONES.md SPECIFIES.
    "intr ok",
    "Ctrl-C killed the foreground group with SIGINT",
    "and the Ctrl-C byte was consumed, not echoed",
    "wedged_intr ok",
    "Ctrl-C reached a process spinning in a compute loop",
    # The other side of the same flag.
    "raw_isig_off ok",
    "with ISIG off the Ctrl-C arrives as data",
    # termios.
    "termios ok",
    "a fresh pty is canonical, echoing and signal-generating",
    "the reserved termios words survive a set",
    "an fd that is not a terminal is ENOTTY",
    "winsize ok",
    "a resize raises SIGWINCH on the foreground group",
    # A pty op whose signal reaches the CALLER, which every other proof here arranges not to do.
    "self_signal ok",
    "a fresh pty's foreground group is the opener's own",
    "a resize that signals the caller still resizes",
    "and the caller observes its own interruption",
    "the channel is not left one reply ahead",
    "exactly one call was answered by its own side effect",
    "the program loader never reached its deadline",
    # A negative timeout is infinite, and a refused `dup` leaks no reference.
    "empty_poll ok",
    "poll over an empty set with no timeout blocks",
    "and only a signal ends it",
    "fd_limit ok",
    "the fd table really reached its ceiling",
    "a refused dup leaks no reference, so the reader sees EOF",
    "and the read that follows returns 0",
    # Teardown's fd sweep moves readiness without replying; a refused open keeps no handle.
    "teardown_wake ok",
    "a process parked in poll with no timeout stays parked",
    "a dying writer's fd sweep wakes a peer parked in poll",
    "and the woken poll reported the pipe readable",
    "open_leak ok",
    "an open with no fd left is refused with EMFILE",
    "and keeps no sync access handle, so the file reopens",
    # poll, which constraint 42 requires and M4's build list omits.
    "poll_ready ok",
    "poll reports an idle set as nothing ready",
    "poll reports a ready pipe and a ready terminal",
    "poll reports a closed fd as POLLNVAL",
    "poll_wait ok",
    "a process parked in poll over two fds was woken by one",
    "fg_pgrp ok",
    "the foreground group moves, and a group that does not exist is refused",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m4b.html",
)

M4B_DOCUMENT = "/www/m4b.html"

M4B_READY = ("(() => { const s = globalThis.M4B && globalThis.M4B.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M4B = """(() => {
  const M = globalThis.M4B || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    echo: one(P.echo),
    canonical: one(P.canonical),
    intr: one(P.intr),
    wedged_intr: one(P.wedged_intr),
    raw_isig_off: one(P.raw_isig_off),
    termios: one(P.termios),
    winsize: one(P.winsize),
    self_signal: one(P.self_signal),
    empty_poll: one(P.empty_poll),
    fd_limit: one(P.fd_limit),
    teardown_wake: one(P.teardown_wake),
    open_leak: one(P.open_leak),
    poll_ready: one(P.poll_ready),
    poll_wait: one(P.poll_wait),
    fg_pgrp: one(P.fg_pgrp),
  }
})()"""

M4B_SHAPE = {
    "state": str, "why": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list,
    "echo": (dict, type(None)),
    "canonical": (dict, type(None)),
    "intr": (dict, type(None)),
    "wedged_intr": (dict, type(None)),
    "raw_isig_off": (dict, type(None)),
    "termios": (dict, type(None)),
    "winsize": (dict, type(None)),
    "self_signal": (dict, type(None)),
    "empty_poll": (dict, type(None)),
    "fd_limit": (dict, type(None)),
    "teardown_wake": (dict, type(None)),
    "open_leak": (dict, type(None)),
    "poll_ready": (dict, type(None)),
    "poll_wait": (dict, type(None)),
    "fg_pgrp": (dict, type(None)),
}


# M5 - the shell and ten programs

#: Clause-level, so the control is scored on the labels it is about. The builtins, the refusals and
#: the URL refusals are the HELD set under `spawn-self`: none of them creates a process.
M5_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "the mounts the programs live on are there",
    "every mountpoint exists as a directory on the volume beneath it",
    "no program crossed the wire for a process",
    # THE HEADLINE PROOF.
    "pipeline ok",
    "`ls /usr/bin | grep c | wc -l` printed the count this check worked out for itself",
    "and the trace shows four or more distinct pids doing it",
    "a two-stage pipeline counts every name",
    # `sleep 60 &`, `ps`, `kill %1`.
    "jobs ok",
    "ps listed the backgrounded sleep by pid",
    "and listed the shell that started it",
    "ps printed the argv the job was given",
    "kill %1 resolved a job spec and the job died of SIGTERM",
    # Redirection.
    "redirect ok",
    "every redirection row held",
    # The builtins, which spawn nothing.
    "builtins ok",
    "every builtin row held",
    # The exec path.
    "exec ok",
    "every exec row held",
    # The refusals.
    "refusals ok",
    "every refusal row held",
    # The shell on a terminal.
    "tty ok",
    "the shell painted a prompt on the terminal",
    "a typed line was echoed by the discipline and run by the shell",
    "the shell survived Ctrl-C and prompted again",
    "and ended the session on Ctrl-D",
    # Constraint 123, both halves.
    "no_url ok",
    "every URL spelling was refused by the filesystem",
    "and every import naming a host was refused by the linker",
    "while the one allowlisted specifier still loads",
    # M4's headline proof, said in shell for the first time.
    "endless ok",
    "`yes | head -1` terminated and printed one line",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m5.html",
)

M5_DOCUMENT = "/www/m5.html"

M5_READY = ("(() => { const s = globalThis.M5 && globalThis.M5.state; "
            "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M5 = """(() => {
  const M = globalThis.M5 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    mounts: M.mounts || {},
    pipeline: one(P.pipeline),
    jobs: one(P.jobs),
    redirect: one(P.redirect),
    builtins: one(P.builtins),
    exec: one(P.exec),
    refusals: one(P.refusals),
    tty: one(P.tty),
    no_url: one(P.no_url),
    endless: one(P.endless),
  }
})()"""

M5_SHAPE = {
    "state": str, "why": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list, "mounts": dict,
    "pipeline": (dict, type(None)),
    "jobs": (dict, type(None)),
    "redirect": (dict, type(None)),
    "builtins": (dict, type(None)),
    "exec": (dict, type(None)),
    "refusals": (dict, type(None)),
    "tty": (dict, type(None)),
    "no_url": (dict, type(None)),
    "endless": (dict, type(None)),
}

#: What a `spawn` that creates nothing must break, and ONLY this. Measured under the control on
#: Chrome 157.0.8103.52: exactly these 17 red, the other 14 intact - the builtins, the refusals and
#: the URL refusals all hold, because none of them creates a process. `exec` moves because two of
#: its six rows need a child; its four REFUSAL rows hold, which is what shows the control subverts
#: creation and not the error paths.
_SPAWN_SELF_FAILS = (
    "pipeline ok",
    "`ls /usr/bin | grep c | wc -l` printed the count this check worked out for itself",
    "and the trace shows four or more distinct pids doing it",
    "a two-stage pipeline counts every name",
    "jobs ok",
    "ps listed the backgrounded sleep by pid",
    "and listed the shell that started it",
    "ps printed the argv the job was given",
    "kill %1 resolved a job spec and the job died of SIGTERM",
    "redirect ok",
    "every redirection row held",
    "exec ok",
    "every exec row held",
    "tty ok",
    "a typed line was echoed by the discipline and run by the shell",
    # `yes | head -1` needs two children, so it goes with the pipelines. The import rows do NOT:
    # a refusal happens in the linker, before anything is created.
    "endless ok",
    "`yes | head -1` terminated and printed one line",
    "verdict is ok",
)


# M4a - the terminal gets a real window

#: Clause-level, as every section here is. The HELD set under `pty-detach` is everything that is
#: not the echo: the window still delivers the keystroke to the kernel, the relay is still parked
#: in `poll` over both sources, the frame still moves, and the detector still fires both ways.
M7_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # THE HEADLINE. `PLAN.md` §5 M7: "one process opens two windows and a pipe, and `poll()` wakes
    # it for each in turn". A process has ONE futex word and ONE outstanding call (constraint 42),
    # so with a per-window wait the program behind this section could not be written.
    "poll ok",
    "one process created two windows and the page built both frames",
    "and it waited on all three fds at once, parked in poll",
    "poll woke it for window A",
    "poll woke it for window B",
    "poll woke it for the pipe",
    "and each key arrived on the fd it was typed into",
    "the keys into window A were real browser keystrokes",
    "and the program exited because every fd had delivered, not at its ceiling",
    # The other half of what the milestone claims: a window is visible as a FILE.
    "procwin ok",
    "/proc/<pid>/win lists one entry per live window",
    "and each file names its window, its process and the fds that reach it",
    "and a winid nobody owns is ENOENT",
    "and another live process's directory does not carry this window",
    # The destroy cascade, which MILESTONES' ordering correction says M7 owes M9 and M10.
    "cascade ok",
    "destroying an owner destroys its children",
    "and win_destroy reports every id to the caller",
    "and the page takes every frame down",
    "and the program exits because its windows went, not at its ceiling",
    # Cross-process ownership, the second thing that correction names.
    "crossproc ok",
    "two processes, and one owns a window parented onto the other's",
    "one win_destroy reports both ids across the process boundary",
    "and the kernel has no live window left",
    "and the other process is told on its own fd",
    "and both frames went",
    # The X button, and the fix whose absence an independent critic found: the close request
    # was queued by the page and wiped by `destroy` two messages later.
    "close ok",
    "the X button delivers WEV_CLOSE to the process",
    "and the program is what acts on it, by destroying the window itself",
    "and only then does the frame go",
    # The not-responding detector, which moved here from `m4a` with the window ABI.
    "health ok",
    "the window worked before its process stopped reading",
    "the caption greys when events go uncollected",
    "End Process appears only at the second threshold",
    "and the kernel agrees the queue was waiting",
    "and the caption clears when the process drains the queue",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m7.html",
)

M7_DOCUMENT = "/www/m7.html"

#: TWO TERMINAL STATES, AND `await-keys` IS ONE OF THEM — M4a's arrangement, for its reason: the
#: page sets up the session, announces that it is waiting to be typed at, and stops, so the keys
#: that arrive went through Chrome's own focus and key translation and the widget sees `isTrusted`.
M7_READY = ("(() => { const M = globalThis.M7 || {}; const s = M.state; "
            "if (s === 'done' || s === 'aborted' || s === 'error') return s; "
            "return M.phase === 'await-keys' ? 'await-keys' : '' })()")

M7_DONE = ("(() => { const s = globalThis.M7 && globalThis.M7.state; "
           "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M7 = """(() => {
  const M = globalThis.M7 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    poll_many: one(P.poll_many),
    procwin: one(P.procwin),
    cascade: one(P.cascade),
    crossproc: one(P.crossproc),
    close: one(P.close),
    health: one(P.health),
  }
})()"""

M7_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list,
    "poll_many": (dict, type(None)),
    "procwin": (dict, type(None)),
    "cascade": (dict, type(None)),
    "crossproc": (dict, type(None)),
    "close": (dict, type(None)),
    "health": (dict, type(None)),
}

#: What EVALUATING ONLY THE FIRST FD OF A POLL SET must break, and only this.
#:
#: Measured under the control on Chrome 157: exactly these six red, the other thirty-six intact.
#: Window A still wakes the poller, the real keystroke still reaches it, `/proc/<pid>/win` still
#: lists both windows, the cascade still cascades, and the detector still greys and clears — the
#: wedge polls a ONE-fd set, so first-fd-only cannot touch it.
_WIN_FIRST_FD_FAILS = (
    "poll ok",
    "poll woke it for window B",
    "poll woke it for the pipe",
    "and each key arrived on the fd it was typed into",
    "and the program exited because every fd had delivered, not at its ceiling",
    "verdict is ok",
)

#: What A DESTROY THAT DOES NOT CASCADE must break.
#:
#: Eleven red, thirty-one intact. Both cascade sections go, including the cross-process one — a
#: child in another process is destroyed by the same walk — and so does the clause that asserts
#: each program exited BECAUSE ITS WINDOWS WENT: a program that ran to its own ceiling still exits
#: 0, so the exit status alone cannot tell the two apart.
#:
#: WHAT MUST HOLD: every poll label, every `/proc` label, and both edges of the detector. The
#: cascade is a property of `win_destroy` and has nothing to do with waiting on an fd.
_NO_CASCADE_FAILS = (
    "cascade ok",
    "destroying an owner destroys its children",
    "and win_destroy reports every id to the caller",
    "and the page takes every frame down",
    "and the program exits because its windows went, not at its ceiling",
    "crossproc ok",
    "one win_destroy reports both ids across the process boundary",
    "and the kernel has no live window left",
    "and the other process is told on its own fd",
    "and both frames went",
    "verdict is ok",
)


M8_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # THE MILESTONE'S OWN PROOF, in `MILESTONES.md`'s words: "a process draws a known 4x4 pattern;
    # screenshot and assert the pixels". The pattern is `src/bin/paint.mjs`'s, so the proof is
    # about the path a user runs, and the pixels are read back out of the canvas the browser
    # painted — an inert canvas and a working one are the same picture (constraint 40).
    "pattern ok",
    "the process got a surface and the page made a canvas for it",
    "the program reported the batch it sent",
    "and every pixel of the pattern is on the canvas",
    "while a pixel nothing drew on is still the paper colour",
    "and the page replayed exactly the ops the kernel forwarded",
    # A surface with no input is a frame around a picture. The drag is REAL mouse input through
    # Chrome's own hit testing, which is the only thing that exercises the canvas's own listeners.
    "pointer ok",
    "a real mouse drag reached the process as pointer events",
    "and the process drew in response",
    "and the pixels under the drag changed",
    "while a corner the drag never reached did not",
    "and the surface reported a focus change",
    # The accounting, which is the whole reason the surface is kernel-owned (D31).
    "budget ok",
    "a surface larger than the per-surface cap is EINVAL",
    "the budget refuses with ENOMEM, which is a ceiling and not a transient",
    "after granting several window-sized surfaces",
    "and destroying the windows gives the area back",
    "the kernel accounts no surface once they are gone",
    # One content mode per window.
    "textmode ok",
    "a surfaced window refuses cells with EINVAL",
    "while a draw on the same window still succeeds",
    "and a batch that lies about its own size is refused four ways",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m8.html",
)

M8_DOCUMENT = "/www/m8.html"

#: `await-pointer` is a terminal state for the ready expression, so the check can send the drag.
#: The page publishes the coordinates because the canvas is SCALED by CSS — its own bounding
#: rectangle is the only honest source for where a click lands in surface pixels.
M8_READY = ("(() => { const M = globalThis.M8 || {}; const s = M.state; "
            "if (s === 'done' || s === 'aborted' || s === 'error') return s; "
            "return M.phase === 'await-pointer' ? 'await-pointer' : '' })()")

M8_DONE = ("(() => { const s = globalThis.M8 && globalThis.M8.state; "
           "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M8 = """(() => {
  const M = globalThis.M8 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    pattern: one(P.pattern),
    pointer: one(P.pointer),
    budget: one(P.budget),
    textmode: one(P.textmode),
  }
})()"""

M8_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list,
    "pattern": (dict, type(None)),
    "pointer": (dict, type(None)),
    "budget": (dict, type(None)),
    "textmode": (dict, type(None)),
}

#: What A DRAW THAT NEVER REACHES THE PAGE must break, and only this.
#:
#: Measured under the control on Chrome 157: exactly these seven red, the other twenty-three intact.
#: The process still gets its surface, still sends its batch, still SEES the real pointer events
#: and still draws in response; the kernel still charges the ops to the window and still refuses
#: the budget and the cells. What disappears is the pixels.
_NO_DRAW_FAILS = (
    "pattern ok",
    "and every pixel of the pattern is on the canvas",
    "while a pixel nothing drew on is still the paper colour",
    "and the page replayed exactly the ops the kernel forwarded",
    "pointer ok",
    "and the pixels under the drag changed",
    "verdict is ok",
)


M9_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # THE DIALOG STAYS ON TOP AND THE OWNER CANNOT BE RAISED OVER IT. Constraint 44's defect in
    # one line: "without an owner chain a dialog sits behind the window that owns it".
    "stacking ok",
    "raising the owner brings its RENDER_ABOVE palette with it",
    "the X asked instead of acting, and the dialog appeared",
    "the dialog is BLOCKING at window scope",
    "and it sits above the window that owns it",
    "which the page rendered, so a reader sees it too",
    "the click point is on the owner and nothing else",
    "a REAL click on the owner was refused by the kernel",
    "and the blocker it named is the dialog",
    "so the order did not change at all",
    "while an unrelated process's window still raises",
    "a window created after a raise goes on top",
    "and the page rendered it above the window that was clicked",
    # INPUT SUPPRESSION, which is what makes a modal a modal rather than a stacking rule - and it
    # has to reach the FRAME, because a drag and an arrow-key move never reach the kernel at all.
    "suppress ok",
    "typing into the blocked window changed nothing on its screen",
    "because the kernel suppressed the keys, and counted them",
    "and nothing is left queued for it either",
    "the kernel named it blocked, and the frame carries that",
    "so arrow keys on its title bar do not move it",
    "and the same keys DO move a window that is not blocked",
    "and a REAL mouse drag on its title bar moves it nowhere",
    # THE CLOSE IS A REQUEST. Constraint 44's other half: "without a close-request event, unsaved
    # work is discarded silently".
    "refuse ok",
    "the X opened a dialog and closed nothing",
    "Esc refused the close and the editor is still there",
    "and it is editable again, so the suppression lifted with the modal",
    "the program counted the request and the refusal",
    "and answering it destroyed every owned window, through the cascade",
    # THE TWO AXES ARE TWO, which is the correction MILESTONES' ordering note makes to M9's plan.
    "scope ok",
    "the dialog is BLOCKING at APP scope",
    "raising a SIBLING window of the same process was refused",
    "and the sibling's input is suppressed as well",
    # SYSTEM SCOPE NEEDS NO PRIVILEGE, so what is asserted is the ESCAPE from it.
    "a system-modal window from another process blocks these too",
    "and End Process is offered on it at once, while it is still responsive",
    "the two page races are counted apart",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m9.html",
)

M9_DOCUMENT = "/www/m9.html"

#: `await-click` is a terminal state for the ready expression, so the check can send a REAL click
#: on the buried window. The page publishes the coordinates because only the page knows them: the
#: frame is positioned by the clamp.
M9_READY = ("(() => { const M = globalThis.M9 || {}; const s = M.state; "
            "if (s === 'done' || s === 'aborted' || s === 'error') return s; "
            "return M.phase === 'await-click' ? 'await-click' : '' })()")

M9_DONE = ("(() => { const s = globalThis.M9 && globalThis.M9.state; "
           "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M9 = """(() => {
  const M = globalThis.M9 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    stacking: one(P.stacking),
    suppress: one(P.suppress),
    refuse: one(P.refuse),
    scope: one(P.scope),
  }
})()"""

M9_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list,
    "stacking": (dict, type(None)),
    "suppress": (dict, type(None)),
    "refuse": (dict, type(None)),
    "scope": (dict, type(None)),
}

M10_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # AN IMAGE THROUGH THE CLIPBOARD, BETWEEN PROCESSES, WITH THE SOURCE KILLED. Constraint 45's
    # first half: "a single untyped byte blob cannot carry an image between two apps".
    "copy ok",
    "the copy offered a path list AND the image",
    "the clipboard holds one object, with both formats",
    "and the process that copied it was killed, payload intact",
    "a program reads the clipboard out of /proc/dataobj",
    "the paste drew the image",
    "and the pixels are the logo's own",
    # THE DRAG, WITH A REAL MOUSE, BETWEEN TWO PROCESSES' WINDOWS. Constraint 45's second half.
    "drag ok",
    "a press and a 1 px move start no drag",
    "the kernel ran exactly one drag session",
    "the target was entered once",
    "the drop was delivered",
    "and the source was told the effect",
    "the bytes arrived under the image format",
    "the receiver drew them",
    "and the pixels on its canvas are the logo's",
    "the payload was released once the receiver closed it",
    "driven by a REAL mouse",
    # AND THE REFUSAL, which is what "typed" MEANS: a path list is not an image.
    "refuse ok",
    "a text file is copied as text, with no image format",
    "the image view refused it as ENOTSUP",
    "and said what the object DID offer",
    "nothing was drawn as an image",
    # THE PAYLOAD IS ACCOUNTED, AND THE PAGE CANNOT FORGE A DROP.
    "account ok",
    "a PNG is copied as an opaque payload",
    "the kernel holds its bytes while anything references it",
    "the receiver decodes it and reports the size",
    "and it draws it, one blit per strip",
    "the page cannot feed a drag record",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m10.html",
)

M10_DOCUMENT = "/www/m10.html"

#: `await-pointer` is a terminal state for the ready expression, so the check can send a REAL drag
#: between two windows. The page publishes the coordinates because only the page knows them: a
#: surface is positioned by the clamp and scaled by CSS. It is the same phase name `www/m8.html`
#: uses, so one driver reads one vocabulary.
M10_READY = ("(() => { const M = globalThis.M10 || {}; const s = M.state; "
             "if (s === 'done' || s === 'aborted' || s === 'error') return s; "
             "return M.phase === 'await-pointer' ? 'await-pointer' : '' })()")

M10_DONE = ("(() => { const s = globalThis.M10 && globalThis.M10.state; "
            "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M10 = """(() => {
  const M = globalThis.M10 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    copy: one(P.copy),
    drag: one(P.drag),
    refuse: one(P.refuse),
    account: one(P.account),
  }
})()"""

M10_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list,
    "copy": (dict, type(None)),
    "drag": (dict, type(None)),
    "refuse": (dict, type(None)),
    "account": (dict, type(None)),
}

#: What AN OBJECT THAT OFFERS ONLY TEXT must break, and only this.
_TEXT_ONLY_FAILS = (
    "copy ok",
    # AND THE `/proc` CLAUSE, which is in this list because of what it now greps for: `paths,bitmap`
    # is in that file only if an object offering both formats is really on the clipboard, and under
    # this control none is. Grepping the label `clipboard:` instead passed here against an empty
    # slot, which is the mis-coupling a critic found.
    "a program reads the clipboard out of /proc/dataobj",
    "the copy offered a path list AND the image",
    "the clipboard holds one object, with both formats",
    "and the process that copied it was killed, payload intact",
    "the paste drew the image",
    "and the pixels are the logo's own",
    "drag ok",
    "the bytes arrived under the image format",
    "the receiver drew them",
    "and the pixels on its canvas are the logo's",
    "account ok",
    "a PNG is copied as an opaque payload",
    "the kernel holds its bytes while anything references it",
    "the receiver decodes it and reports the size",
    "and it draws it, one blit per strip",
    "verdict is ok",
)

#: What A WORLD WHERE NO DROP IS DELIVERED must break.
#:
#: The session still begins, the target is still entered and the page still renders the highlight -
#: all of which is the GESTURE - and the payload simply never reaches anybody. WHAT MUST HOLD is
#: the whole clipboard half and the whole refusal half, because neither has anything to do with a
#: drop. A control that broke both gestures could not say which one it removed.
_NO_DROP_FAILS = (
    "drag ok",
    "the drop was delivered",
    "and the source was told the effect",
    "the bytes arrived under the image format",
    "the receiver drew them",
    "and the pixels on its canvas are the logo's",
    "verdict is ok",
)

#: What REMOVING THE OWNER CHAIN from a raise must break, and only this.
#:
#: Measured on Chrome 157: the dialog is created on top, so it is still above its owner until
#: something raises the owner — and then it falls behind, which is the one thing this control is
#: about. The refusal still happens (the modal still blocks), so what moves is the ORDER after the
#: click and the page's rendering of it.
_NO_OWNER_CHAIN_FAILS = (
    "stacking ok",
    "raising the owner brings its RENDER_ABOVE palette with it",
    "verdict is ok",
)

#: What A WORLD WITH NO MODALITY must break.
#:
#: The raise is granted, so the order changes and no blocker is named; and the keys arrive, so the
#: blocked window's screen changes and nothing is suppressed. WHAT MUST HOLD is the whole close
#: contract — the X still asks, Esc still refuses, answering still cascades — because that half of
#: M9 has nothing to do with modality, and the sibling's SCOPE clauses still read the axes the
#: program set.
_NO_MODAL_FAILS = (
    "stacking ok",
    "the click point is on the owner and nothing else",
    "a REAL click on the owner was refused by the kernel",
    "and the blocker it named is the dialog",
    "so the order did not change at all",
    "suppress ok",
    "typing into the blocked window changed nothing on its screen",
    "because the kernel suppressed the keys, and counted them",
    "scope ok",
    "raising a SIBLING window of the same process was refused",
    "and the sibling's input is suppressed as well",
    # AND THE FRAME GOES WITH IT: with nothing blocking, the kernel's blocked set is empty, so the
    # frame is never marked and the drag and the arrow keys MOVE THE WINDOW - which is the clause
    # that says those two are coupled to the modality and not to a disabled handler.
    "the kernel named it blocked, and the frame carries that",
    "so arrow keys on its title bar do not move it",
    "and a REAL mouse drag on its title bar moves it nowhere",
    # A system-modal window blocks nothing either, so the ENFORCEMENT clause moves.
    "a system-modal window from another process blocks these too",
    # BUT THE ESCAPE HATCH IS DECLARED TO HOLD, and the control is what made that explicit. End
    # Process is offered because the window HOLDS system scope, which is a fact about what the
    # program asked for — not about whether the kernel is enforcing it. A hatch that disappeared
    # when the modality path broke would be a hatch that fails in the one world it is for.
    "verdict is ok",
)


# M11 — Aero glass, frame-only

M11_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "two windows, both framed",
    # PROOF 1. `backdrop-filter` filters the element's BORDER BOX, so a ring is only a ring if it
    # is several boxes that sum to one. One glass node with an opaque client child hides the blur
    # and saves none of it (constraint 49, `docs/designs/REVIEW-FINDINGS.md` §3).
    "ring ok",
    "the frame is FOUR separately filtered strips",
    "and their summed border boxes are what aero.ringArea says",
    "while the frame itself and the client area filter NOTHING",
    "so the ring is ~10x cheaper than the same window as one glass node",
    # PROOF 2. The failure with no symptom.
    "chain ok",
    "no ancestor of any strip severs the blur chain",
    "and both additive layers sit INSIDE a strip, on plus-lighter",
    # PROOF 3. The milestone's own proof, and the only clauses a screenshot can settle.
    "blur ok",
    "the caption straddles a hard black/white seam",
    "and the band sampled is clear of the title glyphs",
    "the BARE backdrop reads as a hard step, so the seam is real",
    "and the glass reads as a SPREAD ramp, which a step cannot fake",
    "while the band is not flat, which blur(flat) would be",
    # PROOF 4. The halo, measured as local contrast rather than as a declared colour pair.
    "legible ok",
    "the caption carries a halo, and its glyphs cross the seam",
    "the caption is legible over the BLACK side of the seam",
    "and over the WHITE side, which no single text colour manages",
    # PROOF 5. IT SAID THE OPPOSITE UNTIL M14, and the change is the milestone rather than a
    # correction: minimize and maximize were drawn and DISABLED while there was nothing to minimize
    # into, no snap state to maximize to and no state property in the window ABI. M14 added all
    # three, so what is asserted now is the WIRING and the round trip — `disabled === false` alone
    # is the live-looking-button-that-does-nothing defect the old clause existed to forbid.
    "caption ok",
    "minimize and maximize are live, drawn and labelled",
    "and a minimize round trip returns the window to the same box",
    "and a REAL mouse drag from either of them does not move the window",
    "while the close box is still live",
    "and End Process is not offered on a window that is responding",
    # PROOF 6.
    "focus ok",
    "an inactive window passes MORE backdrop through, not less",
    "and tints it LESS, which one opacity value cannot express",
    "and the remap is 0.4*b + 0.6, measured off the computed filter",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m11.html",
)

M11_DOCUMENT = "/www/m11.html"

M11_READY = ("(() => { const M = globalThis.M11 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

M11_DONE = M11_READY

READ_M11 = """(() => {
  const M = globalThis.M11 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    live: [...document.querySelectorAll('.window')].length,
    ring: one(P.ring),
    chain: one(P.chain),
    blur: one(P.blur),
    legible: one(P.legible),
    caption: one(P.caption),
    focus: one(P.focus),
  }
})()"""

#: The first window's placed box, straight off the dataset `src/wm/window.mjs` publishes — so
#: a drag's effect is read from what the frame actually did rather than from a page variable.
READ_M11_BOX = ("(() => { const w = document.querySelector('.window'); return w ? "
                "[w.dataset.x, w.dataset.y, w.dataset.w, w.dataset.h].join(',') : '' })()")

M11_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list, "live": int,
    "ring": (dict, type(None)),
    "chain": (dict, type(None)),
    "blur": (dict, type(None)),
    "legible": (dict, type(None)),
    "caption": (dict, type(None)),
    "focus": (dict, type(None)),
}

#: How far either side of the seam the band runs, in CSS px, and how many device rows it averages.
#:
#: 8 is inside one standard deviation of a 9 px blur, which is the steep part of the ramp; a wider
#: run reaches the flat tails where a one-LSB wobble is not a defect. 6 rows because the compositor
#: dithers, and averaging is honest when the seam is VERTICAL: every row sees the same horizontal
#: profile, so the mean is of repeated measurements rather than of different ones.
M11_REACH_CSS = 8
M11_BAND_ROWS = 6

#: THE THRESHOLD THAT SEPARATES A BLUR FROM A STEP, and the reason it is not "monotonic".
#:
#: `PLAN.md` §5 asks M11 for "a monotonic gradient". MEASURED, A HARD STEP IS MONOTONIC: the bare
#: seam, the `blur(0px)` control, the `backdrop-filter: none` control and a severed chain all report
#: a monotonic rise (`bench/m11-glass/probe.py`). What separates them is CONCENTRATION — the share
#: of the whole transition that falls between one adjacent pair of samples. A step puts all of it
#: there and reads 1.00; a blur spreads it.
#:
#: Measured on Chrome 157 at dpr 2, over `www/m11.html`'s own caption:
#:
#:     glass, headless      0.078      glass, headed        0.077
#:     blur(0px)            0.963      backdrop-filter:none 0.982
#:     severed chain        0.982      bare seam            1.000
#:
#: 0.35 sits in the empty middle with a factor of four either side, so neither a slower software
#: rasteriser nor a sharper GPU one moves the answer.
M11_SPREAD_MAX = 0.35
#: And the bare seam must read as a step, or "spread" could be satisfied by a FLAT backdrop — which
#: is constraint 50 exactly. This is the reference the threshold above is relative to.
M11_STEP_MIN = 0.80
#: A flat band has no transition to spread. Measured span of the real glass band: 30.8 luma.
M11_SPAN_MIN = 8.0
#: WCAG AA for text. Measured 9.3:1 over the black side and 8.9:1 over the white one; with the halo
#: removed, 2.1:1 and 1.7:1.
M11_CONTRAST_MIN = 4.5

#: What A WORLD WITH NO BLUR must break, and only this.
#:
#: MEASURED, AND THIS IS THE WHOLE POINT OF THE MILESTONE: under `--negative no-blur` the PAGE's own
#: six proofs all stay green. The geometry is unchanged, the chain is intact, the halo is there, the
#: buttons are still inert and the focus pair still moves. Nothing reachable from script can see
#: that the blur is gone — `getImageData` reads a canvas and a DOM rasteriser applies no filter — so
#: the screenshot clauses are the only thing in this suite that can catch it.
_NO_BLUR_FAILS = (
    "and the glass reads as a SPREAD ramp, which a step cannot fake",
)

#: What A FLAT BACKDROP breaks — CONSTRAINT 50 ITSELF, as a runnable world.
#:
#: `blur(flat) == flat`, so over a flat desktop the caption's band is flat whether or not anything
#: blurred: the sampled pixel is identical with the filter on and off. Every pixel clause here would
#: then pass against a system with no blur at all, which is "the same class of defect as constraint
#: 39" in constraint 50's own words.
#:
#: This control is what shows the pixel clauses are COUPLED TO THE SEAM rather than to a constant.
#: Inversion alone cannot: an assertion over a constant still inverts and still fires.
#:
#: So the SPAN clause is not redundant with the spread clause: it is the one that couples this check
#: to the seam, and without it `--negative flat-desk` would have reported a blurred desktop that
#: was not there. Both are asserted, and this tuple records which of them actually fires.
_FLAT_DESK_FAILS = (
    "the BARE backdrop reads as a hard step, so the seam is real",
    "while the band is not flat, which blur(flat) would be",
)

#: What `backdrop-filter: none` breaks — the control `PLAN.md` named. It is a SUPERSET of no-blur's
#: subset, which is the finding: it takes the filter away entirely, so the strips stop filtering and
#: proof 1's "nothing else filters" clause and the page's own ring verdict go with the pixels.
#: Measured, it moves SEVEN labels against no-blur's one, and the extra six are all collateral:
#: taking the property away stops the strips filtering (proof 1), and it necessarily takes the
#: active/inactive brightness remap with it, because the remap IS a term in the filter (proof 6).
#: no-blur can keep the remap and cut only the standard deviation; `none` cannot. That is the
#: precise sense in which it is the blunter instrument.
_NO_GLASS_FAILS = (
    "ring ok",
    "the frame is FOUR separately filtered strips",
    "and the glass reads as a SPREAD ramp, which a step cannot fake",
    "focus ok",
    "an inactive window passes MORE backdrop through, not less",
    "and the remap is 0.4*b + 0.6, measured off the computed filter",
    "verdict is ok",
)

#: What A SEVERED CHAIN breaks. The strips still ask for blur(9px) and the geometry is untouched —
#: the ring is still the ring — so what goes is the chain assertion and the pixels. That split is
#: what makes this control about the ANCESTOR and not about the filter.
#: The band is NOT flat under this control — the seam is still there and still shows through the
#: unfiltered translucent strip as a step with a span of 97 luma — so the flatness clause holds and
#: belongs to `--negative flat-desk`.
_SEVER_FAILS = (
    "chain ok",
    "no ancestor of any strip severs the blur chain",
    "and the glass reads as a SPREAD ramp, which a step cannot fake",
    "verdict is ok",
)

#: What REMOVING THE HALO breaks: the legibility clauses and nothing else. The glass still blurs,
#: the ring is still the ring, the chain is intact. A caption over an unknown backdrop is legible by
#: its glow or by nothing.
#: IT MOVES THE WHITE SIDE AND NOT THE BLACK ONE, measured — and that asymmetry is the argument
#: for the halo rather than an accident of this control.
#:
#: The caption's glyphs are white. Over the DARK side of the seam they have real contrast on their
#: own, so removing the glow leaves them legible there (6.0:1 measured, above AA). Over the BRIGHT
#: side they are white-on-white and have none (1.3:1), and the glow is the only thing that was
#: giving them an edge. So this control demonstrates the claim the label makes: no single text
#: colour manages both sides, which is why Windows 7 answers with DrawThemeTextEx and a glow.
_NO_HALO_FAILS = (
    "legible ok",
    "the caption carries a halo, and its glyphs cross the seam",
    "and over the WHITE side, which no single text colour manages",
    "verdict is ok",
)


# M12 — the blur governor

M12_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # PROOF 1. The accounting, against the ABI's formula AND against the rendered strips.
    "account ok",
    "the kernel's per-window cost is what the RENDERED strips cover",
    "and the page reported its device-pixel ratio, squared",
    # THE MILESTONE'S FINDING, as an assertion rather than as prose.
    "the SHIPPED budget is out of reach, so this desktop is all glass",
    # PROOF 2. The degrade branch.
    "degrade ok",
    "over the budget, glass comes off",
    "from the BOTTOM of the stack, in stack order",
    "while the window on top keeps its glass",
    "and the total lands back under the budget",
    "and the page rendered exactly the set the kernel decided",
    # PROOF 3. Idempotence, which is what an admission controller owes once its input no longer
    # responds to its own action — see the note on `_STALE_COSTS_FAILS`.
    "hysteresis ok",
    "the two edges exist and are ordered",
    "re-running the governor over an unchanged desktop changes nothing",
    "and closing windows gives the glass back",
    # PROOF 4. The pixels, because `is-flat` and a blur that is gone are different claims.
    "pixels ok",
    "a flat caption and a glass caption both cross a hard seam",
    "a flattened window carries NO backdrop-filter, not a zero-radius one",
    "the BARE backdrop reads as a hard step, so the seam is real",
    "the GLASS caption reads as a spread ramp",
    "while the FLAT caption reads as a step, so the blur really went",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m12.html",
)

M12_DOCUMENT = "/www/m12.html"

M12_READY = ("(() => { const M = globalThis.M12 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M12 = """(() => {
  const M = globalThis.M12 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    live: [...document.querySelectorAll('.window')].length,
    account: one(P.account),
    degrade: one(P.degrade),
    hysteresis: one(P.hysteresis),
    pixels: one(P.pixels),
  }
})()"""

M12_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list, "live": int,
    "account": (dict, type(None)),
    "degrade": (dict, type(None)),
    "hysteresis": (dict, type(None)),
    "pixels": (dict, type(None)),
}

#: What A WORLD WITH NO GOVERNOR must break. `PLAN.md` §5's own control for M12 — "disable the
#: governor at the same geometry".
#:
#: Everything that MEASURES still works: the accounting is still reported, the page still renders
#: what it is told, both edges still exist as numbers. What goes is the acting — nothing is ever
#: flattened, so the degrade half goes red and the pixel clauses go with it, because there is no
#: flat caption to sample.
_NO_GOVERNOR_FAILS = (
    "degrade ok",
    "over the budget, glass comes off",
    "from the BOTTOM of the stack, in stack order",
    "and the total lands back under the budget",
    "pixels ok",
    "a flat caption and a glass caption both cross a hard seam",
    "a flattened window carries NO backdrop-filter, not a zero-radius one",
    "while the FLAT caption reads as a step, so the blur really went",
    "verdict is ok",
)

#: What DEGRADING FROM THE TOP breaks: the ORDER, and only the order. Glass still comes off, the
#: total still lands under the budget, the hysteresis still has two edges and a flat caption is
#: still there to sample — so this control is about which window pays, which is the half of
#: constraint 49 that is a judgement rather than an arithmetic.
_TOP_FIRST_FAILS = (
    "degrade ok",
    "from the BOTTOM of the stack, in stack order",
    "while the window on top keeps its glass",
    "verdict is ok",
)

#: What READING THE POST-DEGRADE TOTAL breaks, which is the first version of this governor.
#:
#: Admission against the CURRENT blurred total makes the input respond to the action: flattening
#: lowers it, the next run re-admits everything, and the run after that flattens again. So the
#: degrade counter climbs over a desktop nobody touched, which is what oscillation looks like from
#: outside — and it is the reason the shipped governor sums the ALL-GLASS cost instead.
_STALE_COSTS_FAILS = (
    "hysteresis ok",
    "re-running the governor over an unchanged desktop changes nothing",
    "verdict is ok",
)


# M13 — the geometry harness

M13_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "the page was really driven",
    "the controls the page reports are the ones asked for",
    # PROOF 1. The clamp: a window cannot be put out of reach, by any of three real gestures.
    "clamp ok",
    "dragged past the bottom-right corner, the frame stops at the clamp",
    "dragged above the top, the frame stops at y = 0",
    "arrow-keyed off the left edge, the frame stops at MIN_VISIBLE - w",
    "and in every clamped state a grabbable strip of caption is still over the desktop",
    # PROOF 2. The gesture is faithful, and both ends of the keyboard step move.
    "gesture ok",
    "an unclamped drag moves the frame by exactly the pointer delta",
    "a drag after a clamped one starts from where the frame IS",
    "one arrow press is KEY_STEP px and a Shift arrow is one px",
    # PROOF 3. The kernel RECORDS geometry and never decides it.
    "record ok",
    "the kernel's box is the box the clamp settled on, for every live window",
    "the cell grid the kernel holds is what the rendered client area divides into",
    "and the cell was measured off a rendered glyph, not assumed",
    # PROOF 4. The ring and the chrome, which is what makes M12's accounting about the product.
    "ring ok",
    "the four glass strips do not overlap",
    "and their rendered areas sum to the ABI's ring formula",
    "the client area is inset by exactly the chrome the ABI declares",
    "the caption buttons sit inside the caption and clear of the title",
    # PROOF 5. The stack a reader can touch.
    "stack ok",
    "a real click on a buried window's sliver raises it to the top of the kernel's stack",
    "and the window under that same point afterwards is the one that came up",
    "no two live frames share a z-index",
    # PROOF 6. The desktop changing size.
    "relayout ok",
    "a desktop that shrinks pulls every frame back inside it",
    "and the kernel is told the box each frame settled on",
    "a desktop that grows back returns each window to the box it asked for",
    # PROOF 7. The floor.
    "limits ok",
    "a box under the minimum is floored on screen",
    "and the kernel records the floor rather than the request",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m13.html",
)

M13_DOCUMENT = "/www/m13.html"

M13_READY = ("(() => { const M = globalThis.M13 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

#: THE READY EXPRESSION IS SATISFIED BY A PENDING GESTURE as well as by a terminal state, because
#: this page BLOCKS on its first ask: it publishes a drag and waits, so a readiness predicate that
#: only accepted `done` would wait out its own timeout before anything had driven the page. The
#: check then drives every ask and settles on the terminal state itself.
READ_M13 = """(() => {
  const M = globalThis.M13 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    live: [...document.querySelectorAll('.window')].length,
    clamp: one(P.clamp),
    gesture: one(P.gesture),
    record: one(P.record),
    ring: one(P.ring),
    stack: one(P.stack),
    relayout: one(P.relayout),
    limits: one(P.limits),
  }
})()"""

M13_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list, "live": int,
    "clamp": (dict, type(None)),
    "gesture": (dict, type(None)),
    "record": (dict, type(None)),
    "ring": (dict, type(None)),
    "stack": (dict, type(None)),
    "relayout": (dict, type(None)),
    "limits": (dict, type(None)),
}

#: What A WORLD WITH NO CLAMP must break. `Win.apply` writes the requested box straight onto the
#: element, so nothing holds a window inside the desktop.
#:
#: The three clamped states stop being clamped, the caption-still-grabbable clause goes with them,
#: the shrink no longer pulls anything back inside, and the minimum size goes too — `clampBox` is
#: where the MIN_W/MIN_H floor lives, which is a thing this control makes visible rather than a
#: coincidence.
#:
#: WHAT MUST HOLD, and it is most of the check: every drag still moves the frame by the pointer's
#: delta, the kernel is still told what the page did, the ring is still the ring, the stack is still
#: reachable, and a desktop that grows back still holds each window where it was asked to be.
_NO_CLAMP_FAILS = (
    "clamp ok",
    "dragged past the bottom-right corner, the frame stops at the clamp",
    "dragged above the top, the frame stops at y = 0",
    "arrow-keyed off the left edge, the frame stops at MIN_VISIBLE - w",
    "and in every clamped state a grabbable strip of caption is still over the desktop",
    # AND THE KERNEL'S-RECORD CLAUSE, which the gate caught declared as held: that clause asserts
    # the clamp ABSORBED something and the kernel recorded the result, and the first half of it is
    # false in a world with no clamp. The fixture asks for a box far outside the desktop and
    # `fixtureIsClamped` is part of the clause — which is exactly what makes the clause capable of
    # failing at all (see `--negative stale-geom`, which came out green without it).
    "record ok",
    "the kernel's box is the box the clamp settled on, for every live window",
    "relayout ok",
    "a desktop that shrinks pulls every frame back inside it",
    "limits ok",
    "a box under the minimum is floored on screen",
    "and the kernel records the floor rather than the request",
    "verdict is ok",
)

#: What TELLING THE KERNEL THE BOX THAT WAS ASKED FOR breaks. The frames are laid out exactly as
#: before — this control changes one post — and what goes is the kernel's record: `/proc`, the blur
#: governor's area and a terminal's cell count are all arithmetic over a number the page supplied,
#: so a page that supplies the wrong one is simply believed.
#:
#: The cell clauses HOLD, which is the detail worth reading: cols and rows are computed from the
#: rendered client rect, not from the box, so they stay true while the box beside them is a fiction.
_STALE_GEOM_FAILS = (
    "record ok",
    "the kernel's box is the box the clamp settled on, for every live window",
    "relayout ok",
    "and the kernel is told the box each frame settled on",
    "limits ok",
    "and the kernel records the floor rather than the request",
    "verdict is ok",
)

#: What A DESKTOP THAT RE-CLAMPS NOTHING breaks, which is the world this file was in until M13.
#: Every gesture still clamps, so the first five proofs hold entirely; what fails is the resize,
#: and the window that was left hanging outside the desktop with its caption out of reach.
#:
#: AND THE GROW-BACK CLAUSE GOES TOO, which is worth stating because the POSITIONS would pass it:
#: a window that was never pulled in was never moved, so it is still where it was asked to be. The
#: clause asserts the re-clamp RAN as well as that the box came back, so it fails on the mechanism
#: rather than on a coincidence — the same reason M12's idempotence clause asserts the governor was
#: really re-entered.
_NO_RELAYOUT_FAILS = (
    "relayout ok",
    "a desktop that shrinks pulls every frame back inside it",
    "and the kernel is told the box each frame settled on",
    "a desktop that grows back returns each window to the box it asked for",
    "verdict is ok",
)


# M14 — Aero Snap, the Superbar, jump lists, the tray and the desktop

M14_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "the page was really driven",
    "the controls the page reports are the ones asked for",
    # PROOF 1. Snap, at both edges of BOTH thresholds — which is what constraint 39 asks of a
    # threshold on a continuous input, twice over, because a snap and a maximize release on
    # different measurements for a stated reason.
    "snap ok",
    "the ghost promised the box the window took",
    "a release at the edge snaps to the half of the work area",
    "a 19 px drag-out HOLDS the snap",
    "and a 21 px drag-out releases it",
    "and the window stays under the pointer rather than going back where it came from",
    "a drag to the top maximizes to the work area",
    "a 49 px side-move HOLDS the maximize",
    "and a 51 px side-move releases it",
    # PROOF 2. The work area, which is the whole reason a taskbar can be got back to.
    "workarea ok",
    "the strip the shell reserved is the strip the bar occupies",
    "a maximized frame stops at the bar rather than covering it",
    "and the kernel records the work area's height",
    # PROOF 3. M12's own open item, closed by a run rather than by the shape of the ABI.
    "minimize ok",
    "the frame left the screen",
    "a minimized window is charged no blurred area",
    "and the governor's input dropped by exactly that window's ring",
    "while its taskbar button stayed, so there is a way back",
    # PROOF 4. The Superbar.
    "superbar ok",
    "two windows of one program are one button",
    "a real click raises the group",
    "and a second click on the front group lists its windows",
    # PROOF 5. A jump list is the program's own rows.
    "jumplist ok",
    "the jump list shows the rows the program published, plus the shell's own Close",
    "and a real click on one reached the program, which spawned",
    # PROOF 6. The desktop's icons are the filesystem's — and since M25 that is the DIRECTORY'S
    # own entries, drawn by a process, rather than rows the page drew (D43). The clause names what
    # it asserts: the base's shortcuts on screen under the `Name` their `.desktop` entries carry.
    "icons ok",
    "the icons drawn are the desktop folder's own files",
    "the start menu lists programs read from the filesystem",
    "and a real double-click started the program a row names",
    # PROOF 7. Every mouse action on the desktop. EVERY CLAUSE SURVIVED THE MOVE and only the
    # READING changed: a cell is `cellBox`'s rectangle, a selection is the fill `cellItem` drew it
    # with, and the arrangement is keyed by name. `ctrl` became `modifier` because the gesture a
    # reader's hand makes on this platform is Command — on macOS a Ctrl-click IS the secondary
    # click — and `src/bin/files.mjs` accepts both bits.
    "mouse ok",
    "a real rubber band selects what it touches",
    "a modifier-click adds to the selection",
    "a drag moves an icon",
    "a dropped icon lands exactly on a grid cell",
    "and on the NEAREST cell to where it was let go",
    "and the drop it snapped from was itself off-grid",
    "and no two icons share a position",
    "and it stays there across a redraw",
    # THE SECOND OF THE TWO CHECKS §M25 item 6 OWED: an icon past the last cell used to be off
    # screen and unclickable, and bounding the grid by the listing is what removed it.
    "and every icon is reachable",
    # M26. AND THE HALF OF THE GESTURE THE CLAUSES ABOVE COULD NOT SEE: every clause above drags a
    # `.desktop` file, which is the only desktop row with bytes to offer, so an arrangement that
    # needed a published data object passed all of them while two of the four shipped icons could
    # not be moved at all. The precondition is its own clause.
    "a drag of an icon with no bytes to offer opens no drag session",
    "and it moves anyway, because an arrangement is a layout and not a transfer",
    "and it takes the NEAREST free cell to where it was let go",
    # PROOF 8. The tray.
    "tray ok",
    "the tray clock advances",
    "hovering Show desktop peeks, and changes no window's state",
    "a click minimizes every window while the desktop itself stays",
    "and a second click puts them all back",
    # PROOF 9. The glass, read out of the pixels.
    "pixels ok",
    "the taskbar is a glass strip and asks for a blur",
    "the BARE backdrop reads as a hard step, so the seam is real",
    "and the taskbar's own band reads as a spread ramp",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m14.html",
)

#: `?proofs=1` AND NOT THE BARE PAGE. The page's default is the LIVE desktop, because the obvious
#: URL has to be the product — a human who opened the bare page used to get the proof harness,
#: which stages fixture windows and then blocks waiting for a driver. The harness asks for the
#: harness explicitly; see the `proofs` note in `www/m14.html`.
M14_DOCUMENT = "/www/m14.html?proofs=1"

M14_READY = ("(() => { const M = globalThis.M14 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M14 = """(() => {
  const M = globalThis.M14 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    live: [...document.querySelectorAll('.window')].length,
    snap: one(P.snap),
    workarea: one(P.workarea),
    minimize: one(P.minimize),
    superbar: one(P.superbar),
    jumplist: one(P.jumplist),
    icons: one(P.icons),
    mouse: one(P.mouse),
    tray: one(P.tray),
    pixels: one(P.pixels),
  }
})()"""

M14_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list, "live": int,
    "snap": (dict, type(None)),
    "workarea": (dict, type(None)),
    "minimize": (dict, type(None)),
    "superbar": (dict, type(None)),
    "jumplist": (dict, type(None)),
    "icons": (dict, type(None)),
    "mouse": (dict, type(None)),
    "tray": (dict, type(None)),
    "pixels": (dict, type(None)),
}

#: What COLLAPSING THE SNAP RELEASE ONTO THE ARM must break. `PLAN.md` §5's own control for M14:
#: "remove the hysteresis band; the 19 px case must start failing."
#:
#: ONLY THE TWO HOLD CLAUSES GO, which is what makes this a control rather than a broken world: a
#: window still snaps, the ghost still promises the right box, a maximize still fills the work area,
#: and both RELEASES still release. What a reader sees is a window that will not stay snapped — the
#: oscillation constraint 39 is about, with the band removed.
_NO_SNAP_HYSTERESIS_FAILS = (
    "snap ok",
    "a 19 px drag-out HOLDS the snap",
    "a 49 px side-move HOLDS the maximize",
    "verdict is ok",
)

#: What MAXIMIZING TO THE DESKTOP rather than to the work area must break.
#:
#: The reservation still happens — the bar is still there and still 40 px — so what fails is the
#: LAYOUT: a maximized frame runs under the taskbar, the kernel records the full height, and the
#: snap proof's "maximizes to the work area" clause goes with it, because the page compares the
#: frame against the work area the SHELL reserved while the window was laid out against the whole
#: desktop. The two halves of the snap gesture are untouched.
_NO_WORKAREA_FAILS = (
    "snap ok",
    "a drag to the top maximizes to the work area",
    "workarea ok",
    "a maximized frame stops at the bar rather than covering it",
    "and the kernel records the work area's height",
    "verdict is ok",
)

#: What ONE BUTTON PER WINDOW must break: the Superbar's whole claim.
#:
#: This is the pre-Windows-7 taskbar and it is the plausible implementation — every window is a
#: button, which is simpler and is what a page with no program name could do. The grouping clause
#: goes, and the window list goes with it: "which of these three" is a question that only exists
#: once a button stands for several windows. THE RAISE STILL WORKS, which is the point of keeping
#: that clause separate.
_NO_GROUP_FAILS = (
    "superbar ok",
    "two windows of one program are one button",
    "and a second click on the front group lists its windows",
    "verdict is ok",
)


#: What DISCARDING EVERY PUBLISHED ROW must break, which is every rendering of a row THE SHELL DRAWS.
#:
#: The kernel accepts the list, counts it and drops it (the cfg.noItems hook, refused without a
#: bench boot). Everything that CARRIES the rows keeps working — the program encodes them, the call
#: succeeds, the page is told a list arrived — so what disappears is the rows, and with them the
#: start menu's programs and the jump list's commands.
#:
#: WHAT IS LEFT IS THE DIVISION D39 IS ABOUT — the start menu, the jump lists and the tray are a
#: process's rows rendered page-side, and this is the world where that mechanism carries nothing.
#: PROOF 6 KEEPS ONE CLAUSE IN THE SET, `the start menu lists programs read from the filesystem`, which is a
#: start-menu reading that happens to live there; so `icons ok` falls with it while the two clauses
#: about the DRAWING hold. That asymmetry is the measurement and not an oversight.
_NO_ITEMS_FAILS = (
    "jumplist ok",
    "the jump list shows the rows the program published, plus the shell's own Close",
    "and a real click on one reached the program, which spawned",
    "icons ok",
    "the start menu lists programs read from the filesystem",
    "verdict is ok",
)


M4A_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # THE HEADLINE. MILESTONES.md M4a: "Type into the window; assert the pty echoed it."
    "echo ok",
    "the shell painted a prompt on the terminal",
    "the keys were real browser keystrokes",
    "the window delivered the keystroke to the kernel",
    "and the pty echoed the typed line back onto the screen",
    "and the shell ran it",
    "the shell survived Ctrl-C and prompted again",
    "Ctrl-D ended the session and the relay exited cleanly",
    # REVIEW-FINDINGS finding 1's corrected scenario: idle, nothing flowing, two sources.
    "parked ok",
    "the relay was parked in poll, holding both a window fd and a pty master",
    # The frame. Constraint 40: an inert window and a working one are the same picture.
    "geometry ok",
    "arrow keys on the title bar move the window",
    "a pointer drag moves the window",
    "and the clamp keeps the title bar reachable at both extremes",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m4a.html",
)

M4A_DOCUMENT = "/www/m4a.html"

#: TWO TERMINAL STATES, AND `await-keys` IS ONE OF THEM.
#:
#: The page sets up the session, announces that it is waiting to be typed at, and stops. The check
#: then focuses the terminal and presses REAL keys through `Input.dispatchKeyEvent`, which is the
#: only way the widget receives an `isTrusted` event — `CLAUDE.md`: "Drive real input, read the
#: geometry back." A page that typed for itself would be asserting on its own `dispatchEvent`, and
#: `src/wm/terminal.mjs` counts the two separately so the difference cannot be hidden.
M4A_READY = ("(() => { const M = globalThis.M4A || {}; const s = M.state; "
             "if (s === 'done' || s === 'aborted' || s === 'error') return s; "
             "return M.phase === 'await-keys' ? 'await-keys' : '' })()")

M4A_DONE = ("(() => { const s = globalThis.M4A && globalThis.M4A.state; "
            "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M4A = """(() => {
  const M = globalThis.M4A || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.config || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    echo: one(P.echo),
    parked: one(P.parked),
    geometry: one(P.geometry),
  }
})()"""

M4A_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list,
    "echo": (dict, type(None)),
    "parked": (dict, type(None)),
    "geometry": (dict, type(None)),
}

#: What a DETACHED PTY must break, and only this.
#:
#: Measured under the control on Chrome 157.0.8103.52: exactly these six red, the other twenty
#: intact. The window still delivers the keystroke (the device's own byte counter moves), the relay
#: is still parked in `poll` over both sources, the frame still moves and clamps, and the detector
#: still greys and clears. Only the characters stop arriving.
_PTY_DETACH_FAILS = (
    "echo ok",
    "and the pty echoed the typed line back onto the screen",
    "and the shell ran it",
    # The discipline is what turns 0x03 into SIGINT, so a detached master raises no signal and the
    # shell never prints a second prompt. A consequence of the one removal, not collateral.
    "the shell survived Ctrl-C and prompted again",
    # And Ctrl-D never reaches VEOF, so the session does not end and the relay runs to its ceiling.
    "Ctrl-D ended the session and the relay exited cleanly",
    "verdict is ok",
)


# M6 - neuter the process realm

#: Clause-level, and split along the SEAM THE TWO HALVES SIT ON: the realm strip removes bindings
#: (`src/libos/lockdown.mjs`) and the policy bounds the module loader (`scripts/serve.py`). The
#: two controls below move disjoint subsets of this inventory, which is the measured claim that
#: neither half is doing the other's work.
#:
#: EACH REALM CLAUSE ASSERTS THE BINDING'S ABSENCE AND THE CALL'S FAILURE, both. A clause that
#: only asserted the call would hold under `no-lockdown`, because the policy refuses `fetch` at
#: the network while the process still HOLDS the binding - and constraint 41 is about what a
#: process can reach, not only about what the renderer will send.
#: What A WORLD WITH NO MOUNTPOINTS must break: exactly the report that names them, and nothing
#: else. Every program still RESOLVES — the mount table never needed the directory — so m5's whole
#: pipeline is a different subject and must hold.
_NO_MOUNTPOINTS_FAILS = (
    "every mountpoint exists as a directory on the volume beneath it",
)

M6_LABELS = (
    "cell reported",
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    # The policy, on the wire, read back by the page from the response that creates the realm.
    "policy ok",
    "the process realm's script carries a policy",
    "and the policy names script-src without 'unsafe-eval'",
    # The realm. Constraint 41's list, as calls and as bindings.
    "realm ok",
    "a uid-1000 process is refused the file by the syscall channel",
    "and its own syscalls still work",
    "the lockdown reports every target stripped and none surviving",
    "ambient OPFS is gone",
    "the network is gone",
    "the durable stores are gone",
    "a process cannot construct a worker",
    "a process cannot mint a blob URL",
    # THE HEADLINE. MILESTONES.md M6: the kernel's own volume, by inode, with no credential.
    "volume ok",
    "the tamper by inode was refused",
    "and the kernel's own bytes are unchanged",
    # The loader. Constraint 139's open half.
    "loader ok",
    "a computed data: import is refused",
    "and the realm's own violation event names script-src",
    "eval and new Function are refused",
    "while the one same-origin specifier still loads",
    # MILESTONES.md M6's own proof, in its words.
    "fault ok",
    "the bypass program faulted",
    "and /proc shows it killed by SIGABRT",
    "verdict is ok",
    "document COOP",
    "document COEP",
    "served m6.html",
)

M6_DOCUMENT = "/www/m6.html"

M6_READY = ("(() => { const s = globalThis.M6 && globalThis.M6.state; "
            "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

READ_M6 = """(() => {
  const M = globalThis.M6 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.kernelCfg || {},
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why).slice(0, 200)),
    realm: one(P.realm),
    volume: one(P.volume),
    loader: one(P.loader),
    fault: one(P.fault),
    policy: one(P.policy),
  }
})()"""

M6_SHAPE = {
    "state": str, "why": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool,
    "cfg": dict, "errors": list, "faults": list,
    "realm": (dict, type(None)),
    "volume": (dict, type(None)),
    "loader": (dict, type(None)),
    "fault": (dict, type(None)),
    "policy": (dict, type(None)),
}

#: What SKIPPING THE REALM STRIP must break, and only this. MILESTONES.md M6's own control:
#: "Skip the stripping; the same program must succeed. If it does not, the check is testing
#: nothing."
#:
#: Measured under the control on Chrome 157.0.8103.52: `tamper REACHED 2.1:
#: "KERNEL-OWNED-SECRET" -> "TAMPERED-BY-PROCESS"`, and the kernel then read the tampered bytes
#: back through its own syscall channel.
#:
#: THE LOADER CLAUSES ARE IN THE HELD SET, and that is this control's specificity: the policy is
#: still served, so a computed `data:` import and `eval` are still refused. A control that moved
#: those too could not distinguish the realm strip from the policy - and measuring where the
#: policy has to be delivered (constraint 187) is what showed they are different mechanisms.
_NO_LOCKDOWN_FAILS = (
    "realm ok",
    "the lockdown reports every target stripped and none surviving",
    "ambient OPFS is gone",
    "the network is gone",
    "the durable stores are gone",
    "a process cannot construct a worker",
    "a process cannot mint a blob URL",
    "volume ok",
    "the tamper by inode was refused",
    "and the kernel's own bytes are unchanged",
    # `p_fault` is MILESTONES.md's "same program": with the realm intact it RETURNS the volume's
    # root listing instead of dying, so both clauses move together.
    "fault ok",
    "the bypass program faulted",
    "and /proc shows it killed by SIGABRT",
    "verdict is ok",
)

#: What WITHHOLDING THE POLICY must break, and only this. The mirror of the control above.
#:
#: Measured under the control on Chrome 157.0.8103.52: `importData REACHED data: evaluated in a
#: process`, `eval REACHED 2`, `newFunction REACHED 4` - and every realm clause HELD, with the
#: volume intact and the bypass program still faulting.
#:
#: "the policy names script-src without 'unsafe-eval'" IS IN THE FAILED SET AND HAD TO BE WRITTEN
#: THAT WAY: a clause reading "the header does not contain 'unsafe-eval'" is satisfied by a
#: response carrying NO POLICY AT ALL, so it would have passed under this control while `eval`
#: worked. The clause asserts that `script-src` is present AND lacks the keyword.
_NO_CSP_FAILS = (
    "policy ok",
    "the process realm's script carries a policy",
    "and the policy names script-src without 'unsafe-eval'",
    "loader ok",
    "a computed data: import is refused",
    "and the realm's own violation event names script-src",
    "eval and new Function are refused",
    "verdict is ok",
)


#: A pty with no ISIG recognises no signal characters. Both Ctrl-C clauses go, and so does the
#: "a fresh pty is signal-generating" clause — the control changes the DEFAULT termios, and that
#: section asserts the default. Declared rather than excused: it is a consequence of the control's
#: own mechanism, not collateral from something unrelated.
_NO_ISIG_FAILS = (
    "intr ok",
    "Ctrl-C killed the foreground group with SIGINT",
    # The ^C is DATA with ISIG off, so it is echoed like any other byte — measured as
    # `echo: '\x03'`. The harness refused the control until this was declared, which is the
    # point of scoring on labels rather than on pass/fail.
    "and the Ctrl-C byte was consumed, not echoed",
    "wedged_intr ok",
    "Ctrl-C reached a process spinning in a compute loop",
    "termios ok",
    "a fresh pty is canonical, echoing and signal-generating",
    "verdict is ok",
)

#: A parked poll that is never re-evaluated can only time out. ONE section, which is what makes
#: this control specific: `poll` reporting readiness synchronously is untouched.
_NO_POLL_WAKE_FAILS = (
    "poll_wait ok",
    "a process parked in poll over two fds was woken by one",
    "verdict is ok",
)

_NO_FINISH_GUARD_FAILS = (
    "self_signal ok",
    # The caller's own call is answered TWICE. The first reply is the signal's -EINTR and the
    # second is the handler's 0, so the resize now looks like it SUCCEEDED from the caller's side
    # — the interruption it must observe is overwritten by the reply that should not exist.
    "and the caller observes its own interruption",
    "exactly one call was answered by its own side effect",
    "verdict is ok",
)

#: WHAT MUST HOLD under no-winch is the resize itself. `setWinsize` resizes and only then signals,
#: so removing the signal must leave `a resize that signals the caller still resizes` passing —
#: a control that moved both would not say which of the two it removed.
_NO_WINCH_FAILS = (
    "winsize ok",
    "a resize raises SIGWINCH on the foreground group",
    "self_signal ok",
    # No signal reaches the caller, so there is no interruption to observe and nothing for the
    # guard to drop. Both are consequences of the one removal rather than collateral.
    "and the caller observes its own interruption",
    "exactly one call was answered by its own side effect",
    "verdict is ok",
)


# M15a — the registration debt, and the rule that stops it recurring
#
# M15 shipped with zero registered checks and no floor. What is assertable from the page M15
# shipped into is its TWELVE CORE UTILITIES at a real prompt and the hover flyout's grace period
# (constraint 295); the text op's own registered reading is `check_m16`'s row clause, because that
# is where a display list is captured and decoded.

#: THE PROMPT, AND WHAT THE SHELL PRINTED. `bench/m14-shell/coreutils.py`'s cases, grouped one
#: group per expectation label so a failure names the PROGRAM rather than a line number — and
#: every group carries its own negative half, which is that bench's own rule: `mkdir` is checked by
#: `ls` seeing the directory AND by `mkdir` on the same name failing by errno name.
#:
#: (label, [(command, [must appear], [must not appear]), ..]).
M15_CASES = (
    ("mkdir makes a directory, and refuses the one that is there", (
        ("mkdir /tmp/one", [], ["not found", "mkdir:"]),
        ("ls /tmp", ["one"], []),
        ("mkdir /tmp/one", ["EEXIST"], []),
        ("mkdir /tmp/a/b/c", ["use -p"], []),
        ("mkdir -p /tmp/a/b/c", [], ["mkdir:"]),
    )),
    ("ls lists what was made", (
        ("ls /tmp/a/b", ["c"], []),
    )),
    ("touch makes a file that is a file", (
        ("touch /tmp/one/hello.txt", [], ["touch:"]),
        ("ls /tmp/one", ["hello.txt"], []),
    )),
    ("stat tells a file from a directory", (
        ("stat /tmp/one/hello.txt", ["regular file", "Size: 0"], []),
        ("stat /tmp/one", ["directory"], []),
    )),
    ("echo writes through a redirection and cat reads it back", (
        ("echo hello > /tmp/one/hello.txt", [], ["sh:"]),
        ("cat /tmp/one/hello.txt", ["hello"], []),
    )),
    ("wc counts the line that was written", (
        ("wc -l /tmp/one/hello.txt", ["1"], []),
    )),
    ("cp copies the bytes", (
        ("cp /tmp/one/hello.txt /tmp/one/copy.txt", [], ["cp:"]),
        ("cat /tmp/one/copy.txt", ["hello"], []),
    )),
    ("mv moves it, and the old name is gone by errno", (
        ("mv /tmp/one/copy.txt /tmp/one/moved.txt", [], ["mv:"]),
        ("ls /tmp/one", ["moved.txt"], ["copy.txt"]),
        ("cat /tmp/one/copy.txt", ["ENOENT"], []),
    )),
    ("rmdir refuses a full directory and rm needs -r", (
        ("rmdir /tmp/one", ["not empty"], []),
        ("rm /tmp/one", ["use -r"], []),
    )),
    ("rm -r takes the tree, and -f is quiet only about absence", (
        ("rm -r /tmp/one", [], ["rm:"]),
        ("ls /tmp", [], ["one"]),
        ("rm /tmp/nothing-here", ["ENOENT"], []),
        ("rm -f /tmp/nothing-here", [], ["rm:"]),
    )),
    ("cd moves the cwd and pwd follows it across a spawn", (
        ("cd /usr/bin", [], ["sh:"]),
        ("pwd", ["/usr/bin"], []),
        ("cd /", [], ["sh:"]),
        ("pwd", ["/"], []),
    )),
    ("sort, uniq and wc over a real pipeline", (
        ("echo b > /tmp/s.txt", [], []),
        ("echo a >> /tmp/s.txt", [], []),
        ("echo b >> /tmp/s.txt", [], []),
        ("sort /tmp/s.txt", ["a"], []),
        ("sort /tmp/s.txt | uniq -c", ["2 b", "1 a"], []),
        ("sort -u /tmp/s.txt | wc -l", ["2"], []),
    )),
    ("df reports the filesystem, and /dev/null is the one row that takes a write", (
        ("df -h", ["Filesystem", "Use%"], []),
        ("echo hi > /dev/null", [], ["EROFS", "sh:"]),
        ("echo $?", ["0"], []),
        ("echo x > /dev/trace", ["EROFS"], []),
    )),
)

M15_LABELS = (
    "page isolated",
    "kernel isolated",
    "the desktop process published rows and the shell drew a prompt",
) + tuple(label for label, _ in M15_CASES) + (
    # PROOF 2. Constraint 295: the flyout and its button are ONE hover target with a gap between
    # them, and the pointer has to cross pixels over neither element.
    "two windows of one program are one taskbar group",
    "hovering it opens a thumbnail panel",
    "the panel survives the pointer crossing the gap to it",
    "and the thumbnail is what the hit test finds at its own centre",
    "the hover-grace world is the one the run asked for",
    "document COOP",
    "document COEP",
    "served m14.html",
)

M15_DOCUMENT = "/www/m14.html"

#: THE LIVE DESKTOP'S READINESS, and not `state`: `www/m14.html` sets `state = 'done'` BEFORE it
#: starts building the live desktop, so a predicate over that reads a page with no shell on it.
#: `phase === 'live'` is set last, and the two terminal states are accepted so the no-isolation
#: phase does not wait out its own timeout.
M15_READY = ("(() => { const M = globalThis.M14 || {}; "
             "return (M.state === 'aborted' || M.state === 'error' "
             "|| (M.phase === 'live' && M.shell && document.querySelector('.terminal'))) "
             "? 1 : 0 })()")

#: What the shell has, for a reader of a failure and for the clause that asserts the prompt is a
#: prompt rather than a picture of one.
READ_M15 = """(() => {
  const M = globalThis.M14 || {}
  const shell = M.shell
  /* M25. THE DESKTOP'S ICONS ARE TEXT RUNS ON A SURFACE, read through the page's own published
     `deskText` (`www/shell.mjs`'s `deskLabels` over `Surface.runs`) and never through a decoder
     of this harness's. `M.view` was the page-side `IconView` instance and there is none. */
  const term = document.querySelector('.terminal')
  const r = term ? term.getBoundingClientRect() : null
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    errors: (M.errors || []).map(String),
    icons: typeof M.deskText === 'function' ? M.deskText().length : 0,
    buttons: shell ? shell.report().buttons : 0,
    terminal: r ? { x: Math.round(r.left + 30), y: Math.round(r.top + 20) } : null,
    screen: term ? String(term.textContent || '') : '',
  }
})()"""

M15_SHAPE = {
    "state": str, "why": str, "phase": str, "isolated": bool, "kernelIsolated": bool,
    "errors": list, "icons": int, "buttons": int,
    "terminal": (dict, type(None)), "screen": str,
}

#: The taskbar's buttons, and the panel with WHAT THE HIT TEST FINDS at each thumbnail's centre.
#: A panel present in the DOM but covered is a panel a hand cannot use —
#: `bench/m14-shell/firefox-hover.py`'s own reading, in the registered suite.
M15_BUTTONS = """(() => [...document.querySelectorAll('[data-task-btn]')].map((b) => {
  const r = b.getBoundingClientRect()
  return { key: b.dataset.taskBtn, wins: String(b.dataset.wins || '').split(',').length,
           cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2) }
}))()"""

M15_PANEL = """(() => {
  const p = document.querySelector('.shell-popup')
  if (!p || p.hidden) return { open: false, kind: '', thumbs: [] }
  return {
    open: true,
    kind: String(p.dataset.popup || ''),
    thumbs: [...p.querySelectorAll('[data-thumb-win]')].map((c) => {
      const r = c.getBoundingClientRect()
      const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2)
      const el = document.elementFromPoint(cx, cy)
      return { win: Number(c.dataset.thumbWin), cx, cy,
               reachable: Boolean(el && el.closest && el.closest('[data-thumb-win]') === c) }
    }),
  }
})()"""

#: THE CONTROL, AND IT IS APPLIED THROUGH THE PAGE'S OWN PUBLISHED HANDLE. `www/m14.html` is M14's
#: file and carries no `no_hover_grace` switch, so the alternative was editing it — and a control
#: that is a source edit is one nobody re-runs. This is `bench/m14-shell/firefox-hover.py`'s own
#: control, moved into the registered suite: a `pointerleave` that closes the panel at once, which
#: is what the Superbar did before constraint 295.
#:
#: AFTER THE SPAWN AND NOT BEFORE: `Taskbar.sync` REBUILDS the button band when a window appears,
#: so a listener attached earlier is on an element that no longer exists. The first version of that
#: bench's control did exactly that and broke nothing, and the gate said so rather than passing.
#: It returns how many buttons it rewired, which the check asserts — a control that rewired
#: nothing must not read as a pass.
M15_ARM_NO_GRACE = """(() => {
  const shell = globalThis.M14 && globalThis.M14.shell
  if (!shell) return 0
  let n = 0
  for (const btn of document.querySelectorAll('[data-task-btn]')) {
    btn.addEventListener('pointerleave', () => shell.closePopup())
    n += 1
  }
  return n
})()"""

#: What NO GRACE PERIOD must break: the crossing, and the clause that reads the thumbnail at its
#: own centre afterwards — because there is no panel left to read. The TWELVE CORE UTILITIES MUST
#: HOLD, which is what makes this control about the flyout: it rewires one listener on the taskbar
#: and touches nothing a program does.
_NO_HOVER_GRACE_FAILS = (
    "the panel survives the pointer crossing the gap to it",
    "and the thumbnail is what the hit test finds at its own centre",
)


# M16 — the client box IS the surface, in device pixels
#
# THE CLAUSES ARE PER DEVICE-PIXEL RATIO, because the defect is ratio-shaped: at dpr 1 a CSS-px box
# handed to `win_surface` is numerically right, so the unit error is invisible. The check loads the
# page once per ratio through `Emulation.setDeviceMetricsOverride` and records the same clauses
# against each, which is what lets `--negative css-px-surface` be declared as the pair it is —
# RED at dpr 2 and GREEN at dpr 1. M11 and M12 each cost a milestone to a figure taken at one
# ratio (constraint 264).

#: dpr 2 first, because that is the ratio every constraint in this project was measured at and the
#: one `run_phase` has already set when the body starts.
M16_RATIOS = (2.0, 1.0)

#: The clauses that are a statement about a ratio. Recorded once per ratio, prefixed.
_M16_PER_RATIO = (
    "the page rendered at the ratio the run asked for",
    "a real resize grip was driven and the frame moved",
    "the canvas fills its client content box at four frame sizes",
    "and nothing is clipped",
    "and one backing store is a different shape from its client area",
    "the surface changed size at four frame sizes",
    "and it is the content box in DEVICE pixels",
    "and the kernel's record agrees in the unit it publishes",
    "the row count the program drew GREW, read back through textOfOps",
    "and the overflow is stated rather than grown",
    "img's drawn extent differs at two client sizes",
    "and its blocks read back as the colours they asked for",
    "the page's own verdict is ok",
)


def _m16_label(dpr: float, name: str) -> str:
    """One per-ratio label. ONE SPELLING, because the inventory, the body and four controls'
    declarations all name these and a second format string is how they come to disagree."""
    return "dpr %g: %s" % (dpr, name)


def _m16(dpr: float, *names: str) -> Tuple[str, ...]:
    unknown = [name for name in names if name not in _M16_PER_RATIO]
    if unknown:
        # Raised rather than returned: a control naming a clause that is not in the per-ratio set
        # would be scored against a label the body never records, and audit rule 14 would report
        # it as unscorable without saying which side was wrong.
        raise RegistryError("not an M16 per-ratio clause: %s" % ", ".join(unknown))
    return tuple(_m16_label(dpr, name) for name in names)


M16_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "the page was really driven at both ratios",
    "the controls the page reports are the ones asked for",
) + tuple(_m16_label(dpr, name) for dpr in M16_RATIOS for name in _M16_PER_RATIO) + (
    # A2c and A2b: the new `/proc` lines, read MID-DRAG through a real process on a real path, and
    # the release landing outside the frame — the case where `setPointerCapture` throws and the
    # frame's own `pointerup` hook never runs (constraint 175).
    "mid-drag, /proc names the measured client box in device pixels",
    "and the ratio the page reported",
    "and a release outside the frame leaves the kernel's record correct",
    # R8.
    "a right-click inside a surface is refused, and counted",
    "and one on the bare page is not",
    # R10's registration.
    "a press selects the row a reader pointed at, at five heights",
    "and those five presses sweep the 0x10 bit of the pointer's y",
    "and the selection the program drew is in the pixels",
    # R11: the figure columns are RATES, read out of the drawn cells. Not per-ratio — the rates are
    # the same arithmetic at every ratio, and the clause that says so is the grid's fit, which
    # `bench/m26-rates/probe.mjs` prices in CSS px under plain node.
    "every figure cell is a measured rate or the unknown mark, and none is negative",
    "a rate is measured and non-zero, which one sample cannot produce",
    "the caption names the interval the rates were taken over",
    "and that interval is at least the refresh the program was told",
    "document COOP",
    "document COEP",
    "served m16.html",
)

M16_DOCUMENT = "/www/m16.html?proofs=1"

M16_READY = ("(() => { const M = globalThis.M16 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M16 = """(() => {
  const M = globalThis.M16 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    extent: one(P.extent),
    units: one(P.units),
    rows: one(P.rows),
    pixels: one(P.pixels),
    proc: one(P.proc),
    menu: one(P.menu),
    select: one(P.select),
    rates: one(P.rates),
  }
})()"""

M16_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list,
    "extent": (dict, type(None)),
    "units": (dict, type(None)),
    "rows": (dict, type(None)),
    "pixels": (dict, type(None)),
    "proc": (dict, type(None)),
    "menu": (dict, type(None)),
    "select": (dict, type(None)),
    "rates": (dict, type(None)),
}

#: What A CANVAS WITH NO CSS BOX OF ITS OWN must break, MEASURED at both ratios rather than argued:
#: the extent and the clipping, and nothing else.
#:
#: IT BITES ON THE PINNED WINDOW AND ON NO OTHER, which is the finding this control's declaration
#: rests on: a canvas is a replaced element, so when the backing store IS the client box a canvas
#: with no width still lands exactly on it — `files` and `img` fill their client areas under
#: this control, and `paint -w 900 -h 120` does not. Measured: 1 of 4 windows off by 1,142 CSS px,
#: `scrollWidth` 1,530 against a `clientWidth` of 388. Without that fixture window this control
#: HELD the clause it is named for.
_NO_SURFACE_FILL_FAILS = tuple(
    label for dpr in M16_RATIOS for label in _m16(
        dpr,
        "the canvas fills its client content box at four frame sizes",
        "and nothing is clipped",
        "the page's own verdict is ok",
    ))

#: What A PROGRAM THAT IGNORES `WEV_CLIENT` must break: the store stops following the frame, the
#: list stops gaining rows, and the image stops being re-rendered. The EXTENT holds, because the
#: fill is the renderer's — which is the whole reason these are two controls.
#:
#: `the row count ... GREW` CARRIES THE NAMES CLAUSE WITH IT, and the reason is worth reading: the
#: row count is read at the name column's x, converted with the scale the CLIENT AREA measures. A
#: frozen store is not at that scale, so the column is not where a reader of the client area looks
#: — the names are not found at all. That is the defect in the small, and it is why this clause is
#: declared failing rather than held.
_FROZEN_SURFACE_FAILS = tuple(
    label for dpr in M16_RATIOS for label in _m16(
        dpr,
        "the surface changed size at four frame sizes",
        "and it is the content box in DEVICE pixels",
        "the row count the program drew GREW, read back through textOfOps",
        "img's drawn extent differs at two client sizes",
        "the page's own verdict is ok",
    ))

#: THE UNIT CONTROL, AND THE PAIR IS THE POINT. `files` passes its CSS-px constants to
#: `win_surface` unscaled — today's behaviour — so at dpr 2 the surface is half the content box and
#: at dpr 1 it is exactly the content box. ONE clause goes red at dpr 2 and the whole page is green
#: at dpr 1: measured, and that pair is the only evidence that this suite can see a unit error at
#: all. Every other clause holds at both ratios, including the row count — the program still
#: refits to the measured height, it just draws into the wrong-sized store.
_CSS_PX_SURFACE_FAILS = _m16(
    2.0,
    "and it is the content box in DEVICE pixels",
    "the page's own verdict is ok",
)

#: What DROPPING THE PREVIOUS SAMPLE must break: two of the four rate clauses, and the page's own
#: verdict at both ratios because the verdict is the AND of every proof.
#:
#: THE PARTITION CLAUSE IS DELIBERATELY ABSENT. `every figure cell is a measured rate or the unknown
#: mark, and none is negative` is satisfied by a table of marks, and that is what it is for: it
#: asserts that there is no third state and no minus sign, which is true in both worlds. A control
#: that also moved it would be one that had broken the program rather than removed the measurement.
_FORGET_SAMPLES_FAILS = (
    "a rate is measured and non-zero, which one sample cannot produce",
    "the caption names the interval the rates were taken over",
    "and that interval is at least the refresh the program was told",
) + tuple(_m16_label(dpr, "the page's own verdict is ok") for dpr in M16_RATIOS)

#: What READING THE POINTER'S Y AS A FLAG WORD must break: the selection, at the four of five
#: heights whose y has bit 4 clear. The SWEEP clause holds — it is a statement about the inputs the
#: check chose, and a control that moved it would be hiding which presses the defect drops.
_EV_B_POINTER_FAILS = (
    "a press selects the row a reader pointed at, at five heights",
) + tuple(_m16_label(dpr, "the page's own verdict is ok") for dpr in M16_RATIOS)


# M17 — the wheel, the clip, and a list that scrolls
#
# EVERY CLAUSE IS ONE BOOLEAN THE PAGE PUBLISHES, paired here with the label this check records and
# the evidence keys a failure prints. The pairing is the one definition: a label spelled in a
# control's declaration and a boolean spelled in www/m17.html are the two sides, and a table is how
# they cannot drift apart. `--negative no-clip` names ONE of these clauses, which is only
# meaningful because each is a separate expectation.
#
# THE RATIO IS A CLAUSE HERE TOO, for `--negative raw-wheel`'s sake rather than for the geometry's:
# dropping the surface scale is arithmetically a no-op at dpr 1, so a run that silently rendered at
# ratio 1 would report that control as moving nothing. This suite's viewport is VIEWPORT_SCALE.

#: (label, the page's boolean, the evidence keys a failure prints). Proof 1.
_M17_CLIP = (
    ("files sends one DL_CLIP setter and no reset",
     "filesSendsOneSetterAndNoReset", ("files",)),
    ("top sends a setter and then a DLC_RESET",
     "topSendsASetterThenAReset", ("top",)),
    # THE OP REACHING THE RENDERER IS NOT THE PIXELS BEING CLIPPED, and `Surface.clips` counts
    # before the control is consulted — which is what makes `no-clip` a control over a named
    # subset rather than one that moves everything and separates nothing.
    ("and the renderer counted the ops",
     "theRendererCountedThem", ("files", "top", "controls")),
)

#: Proof 2. The three fixture clauses first: each of the readings below is vacuous without a
#: directory that overflows, a list that can scroll, and a wheel that reached the page.
_M17_SCROLL = (
    ("the directory the proofs scroll has forty entries",
     "theDirectoryHasFortyEntries", ("dir", "account")),
    ("the list can scroll", "theListCanScroll", ("account", "clientH", "scale")),
    ("the wheel reached the page", "theWheelReachedThePage", ("stages",)),
    ("the row at the viewport top changed", "theTopRowChanged", ("stages",)),
    # THE FIXTURE AND THE CLAUSE, SEPARATELY. Without a row above the clip's edge "the header
    # survived" is an assertion about an empty band and `no-clip` would hold the clause it is
    # named for — M16's `hasAspectFixture` is the same lesson, measured.
    ("a row overhangs the header", "aRowOverhangsTheHeader", ("sample", "nudges", "nudgeLimit")),
    ("and the header survived the scroll, as a pixel",
     "theHeaderSurvivedTheScroll", ("sample",)),
    ("it reached the end", "itReachedTheEnd", ("stages", "account")),
    ("it came back to the top", "itCameBackToTheTop", ("stages", "account")),
    ("it clamped at both ends", "itClampedAtBothEnds", ("account",)),
    # THE ONE CLAUSE NOT ASSERTED AGAINST WHAT THE HOST POSTED, and so the only one `raw-wheel`
    # can turn: every other reading here divides by the same conversion the host applied, which
    # proves it self-consistent and nothing more.
    ("and the scroll matched the wheel the page received",
     "theScrollMatchedTheWheel", ("known", "account", "dpr", "scale")),
)

#: Proof 3, over a 300-notch stream into `files --no-drain`. `docs/PLAN-SHELL.md` §M17's three
#: numbers are the `queued`/`coalesced`/`dropped` clauses; the five before them are the fixture,
#: and `theStreamExceedsTheQueueCap` is the one that says the ring could lap at all.
_M17_COALESCE = (
    ("the stream exceeds the queue cap", "theStreamExceedsTheQueueCap",
     ("notches", "queueCap")),
    ("the program held its loop", "theProgramHeldItsLoop", ("holdMs", "account")),
    ("the hold outlasted the stream", "theHoldOutlastedTheStream",
     ("preStreamMs", "streamMs", "holdMs")),
    # CONSTRAINT 298 AS AN ASSERTION. If the TRANSPORT coalesced, the kernel would be credited for
    # its work and no control could turn the three clauses below.
    ("the page routed every notch", "thePageRoutedEveryNotch",
     ("notches", "routed", "unknown", "gapMs", "lastWheel")),
    # Per-window `coalesced:` counts M16 client replacements AND M17 wheel merges in one number,
    # so a resize mid-stream would inflate it: this is the reading that says none happened.
    ("nothing resized mid-stream", "nothingResizedMidStream", ("delta", "frame")),
    ("queued rose by one", "queuedRoseByOne", ("before", "after", "delta")),
    ("coalesced rose by the rest", "coalescedRoseByTheRest",
     ("before", "after", "delta", "notches")),
    ("nothing was dropped", "nothingWasDropped", ("before", "after", "delta")),
    ("/proc publishes the same numbers", "procPublishesTheSameNumbers", ("greps",)),
    ("the program saw one summed record", "theProgramSawOneSummedRecord",
     ("account", "drainedMs")),
    # TWO CLAUSES, because an appending stream fails only the first: 256 records of a 300-notch
    # stream still scroll without clamping, so the offset-equals-delta clause would HOLD while the
    # reader lost 44 notches.
    ("every notch reached the program", "everyNotchReachedTheProgram",
     ("want", "account", "lastWheel")),
    ("the offset is the full summed delta", "theOffsetIsTheFullSummedDelta",
     ("want", "account")),
)

#: proof name -> its clause table. Read by the body and by the inventory, so a clause added to one
#: reaches the other.
_M17_PROOFS = (("clip", _M17_CLIP), ("scroll", _M17_SCROLL), ("coalesce", _M17_COALESCE))

M17_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "the page rendered at the ratio the run asked for",
    "the page was really driven",
    "the controls the page reports are the ones asked for",
) + tuple(label for _, table in _M17_PROOFS for label, _, _ in table) + (
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m17.html",
)

M17_DOCUMENT = "/www/m17.html?proofs=1"

M17_READY = ("(() => { const M = globalThis.M17 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M17 = """(() => {
  const M = globalThis.M17 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    clip: one(P.clip),
    scroll: one(P.scroll),
    coalesce: one(P.coalesce),
  }
})()"""

M17_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list,
    "clip": (dict, type(None)),
    "scroll": (dict, type(None)),
    "coalesce": (dict, type(None)),
}

#: What COUNTING THE `DL_CLIP` OP AND NOT APPLYING IT must break: the header pixel, and nothing
#: else. MEASURED at dpr 1 and dpr 2 — the op clauses hold because `Surface.clips` is incremented
#: before the control is consulted, and BOTH CLAMP CLAUSES HOLD, which is `docs/PLAN-SHELL.md`
#: §M17's requirement of this control in as many words.
_NO_CLIP_FAILS = (
    "and the header survived the scroll, as a pixel",
    "the page's own verdict is ok",
)

#: What DROPPING THE SURFACE SCALE OUT OF A POSTED WHEEL DELTA must break: the magnitude clause,
#: and nothing else. The aim and both clamps are converted by `#dropPointAt` whether or not the
#: delta is, so a reader still scrolls — just by half as much at dpr 2. Measured: deltaY 100 at a
#: scale of 2 posts `dy: 100` instead of `dy: 200`, with the position unchanged at (400,300).
#:
#: IT IS A NO-OP AT dpr 1 BY ARITHMETIC, which is why the ratio is a clause above.
_RAW_WHEEL_FAILS = (
    "and the scroll matched the wheel the page received",
    "the page's own verdict is ok",
)

#: What REMOVING THE END CLAMP must break: the two clauses about where the list STOPS AT THE
#: BOTTOM, and nothing else.
_UNCLAMPED_FAILS = (
    "it reached the end",
    "it clamped at both ends",
    "the page's own verdict is ok",
)

#: What APPENDING INSTEAD OF SUMMING must break. MEASURED: `queued` 3 -> 303, `coalesced` 0,
#: `dropped` 47, `pending` 256. The plan predicts 300/0/44; the extra three are notches already
#: queued before the stream started, so the DELTAS are 300 and 44 exactly as predicted and the
#: absolute figures are three higher.
#:
#: THE FULL-DELTA CLAUSE DOES NOT FAIL HERE, AND THAT CORRECTS `docs/PLAN-SHELL.md` §M17, which
#: names it as one of this control's casualties. It cannot be: `account.dyTotal` is summed inside
#: `scrollBy`, so it totals the deltas the program RECEIVED, and `scroll == dyTotal` survives any
#: number of records the kernel threw away. `src/bin/files.mjs` says so where it is accumulated —
#: "a notch the kernel dropped is not in either number" — so the clause measures CLAMPING, and
#: dropping is caught by `every notch reached the program`, which compares against what the PAGE
#: sent and does go red. One clause, one job, rather than one clause asked to carry two.
#:
#: `/proc publishes the same numbers` HOLDS, and that is the point of keeping it out of this tuple:
#: procfs agreeing with the kernel's own counters is true whatever those counters say.
_NO_WHEEL_COALESCE_FAILS = (
    "queued rose by one",
    "coalesced rose by the rest",
    "nothing was dropped",
    "the program saw one summed record",
    "every notch reached the program",
    "the page's own verdict is ok",
)

# The landing desktop. www/index.html at its BARE URL, which is the product.

#: THE PROGRAM THIS CHECK'S CONTROL HIDES FROM THE START MENU. Named once, because the fixture
#: builds the world and the control's prose names it, and the two disagreeing would be a control
#: described as breaking something else.
LANDING_STALE_PROG = "top"

#: `src/bin/desktop.mjs:64`'s one-member set, verbatim, and the same line with one program added.
#: The fixture asserts this needle occurs exactly once before it writes anything.
_HIDDEN_SET = "new Set([NAME]);"
_HIDDEN_SET_PLUS = 'new Set([NAME, "%s"]);' % LANDING_STALE_PROG


def _landing_launcher_stale(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "src/bin/desktop.mjs", _HIDDEN_SET, _HIDDEN_SET_PLUS)


#: `src/bin/desktop.mjs`'s start-menu loop, verbatim, and the same loop as it stood BEFORE
#: constraint 290 was rewritten: the `OPENS_OWN_WINDOW` guard gone, and a program that owns no
#: window given a row labelled `<name> (in a terminal)` that opens `term --run <name>`.
#:
#: IT IS THE OLD PRODUCT AND NOT AN INVENTED WORLD, which is what makes it a control over the
#: declutter rather than over an arbitrary edit. The clause it must break reads what is NOT in the
#: menu, and a clause of that shape passes a tree where the subject was never built — so without
#: this control "and no row for a program that owns no window" would be green on a desktop whose
#: menu process had been reverted, which is exactly the regression it exists to catch.
#: One line, And the one line is the declutter. The guard is what constraint 290 added; removing it
#: puts all 45 programs in `/usr/bin` back in the start menu, 30 of which own no window.
#:
#: IT IS A Single line because A Longer needle went stale and the fixture caught it. The first
#: version spanned the guard and the whole `rows.push`, and the pin-toggle slice (460) inserted a
#: comment and a `menuRowOf.set` between them — so it matched 0 and `--negative menu-cluttered`
#: exited 4 with "it would have patched the wrong thing or nothing at all" rather than scoring a
#: world it had not built. A one-line anchor has nothing to drift around.
_MENU_FILTER = "        if (!OPENS_OWN_WINDOW.has(name)) continue;\n"
#: The guard is DELETED and nothing is put in its place, so the loop draws every program in
#: `/usr/bin` with its bare name. That is not the pre-declutter product — that one wrapped a
#: windowless row as `<name> (in a terminal)` — and the control no longer claims to be: it is the
#: smallest edit that undoes constraint 290, which is what a control over the declutter owes.
#: `scripts/checks/landing.py`'s `intruders` reads BOTH shapes, the bare name and the suffix, so it
#: scores this world and the old one alike.
_MENU_FILTER_GONE = ""


def _landing_menu_cluttered(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "src/bin/desktop.mjs", _MENU_FILTER, _MENU_FILTER_GONE)


#: What a cluttered menu must break, and it is one clause. The positive half still holds — every
#: application keeps its row, and a click still opens its window — because the old menu listed the
#: applications too. Only the clause about what is absent can tell the two menus apart, which is
#: the property this control is here to prove it has.
_MENU_CLUTTERED_FAILS = (
    "and no row for a program that owns no window",
)


#: WHAT A STALE LAUNCHER MUST BREAK, and the whole reason this check derives its expectations
#: instead of listing them: the clauses that read the LAUNCHABLE SET go red while every clause
#: about the desktop being up and usable holds. A check carrying a hand-written list of programs
#: would pass this world, because the list and the page would be wrong together.
_LAUNCHER_STALE_FAILS = (
    "the start menu lists every program that draws its own window",
    "every program that draws its own window has a row of its own",
    "and a real click on each one opened its own window",
)

#: `src/bin/desktop.mjs`'s `ensureDeskDir`, verbatim at the point the copy hangs off the `mkdir`,
#: and the same two lines with the copy gone. The directory is still MADE, which is what makes the
#: world a forgotten copy rather than a missing folder.
#: BOTH INSTALLERS, AND IT WAS ONE UNTIL M26 — which the control itself caught.
#:
#: `~/Desktop` is populated by TWO mechanisms now: `copySkelDesktop` copies the base's `.desktop`
#: launchers and `linkSkelDesktop` creates the location SYMLINKS (constraint 328; a LINK node cannot
#: be a manifest row, so userland makes them). This patch removed only the copy, so the control's
#: world stopped being the EMPTY desktop folder it is named for: measured
#: `drawn: ['Computer', 'Home']`, `missing: ['Programs', 'Recycle Bin']`, `blits: 3 of 4`, and
#: `the desktop drew its own icons onto a surface` legitimately HELD over a desktop with two icons
#: on it. The gate said so — "1 expectation(s) about the control itself unmet".
_SKEL_CALL = ("    account.madeDeskDir = true;\n"
              "    copySkelDesktop(env, deskDir, account);")
_SKEL_CALL_GONE = "    account.madeDeskDir = true;"
_SKEL_LINK_CALL = "    linkSkelDesktop(env, deskDir, session, account);"
_SKEL_LINK_GONE = "    /* --negative no-skel: linkSkelDesktop removed */"


def _landing_no_skel(source: pathlib.Path) -> pathlib.Path:
    # TWO PATCHES OVER ONE FILE, CHAINED, because `~/Desktop` has two installers since M26 — see
    # `_SKEL_CALL`. `_patch_tree` returns the patched root, so the second call patches the first
    # call's output and both edits reach the served bytes. Each anchor is asserted by
    # `_patch_tree` itself, so a renamed call is a loud refusal and not a silently half-made world.
    once = _patch_tree(source, "src/bin/desktop.mjs", _SKEL_CALL, _SKEL_CALL_GONE)
    return _patch_tree(once, "src/bin/desktop.mjs", _SKEL_LINK_CALL, _SKEL_LINK_GONE)


#: WHAT A DESKTOP FOLDER NOBODY POPULATED MUST BREAK: TWO CLAUSES WITH ONE CAUSE — and the set was
#: DECLARED AS ONE AND WIDENED BY THE RUN, which is `docs/PRACTICES.md` P3 working.
#:
#: WHAT HOLDS AND IS WORTH NAMING: `the dock published the rows the shell's menus are made of`. The
#: start menu, the jump lists and the tray are `/usr/bin`'s rows and are untouched — so what a
#: reader sees is a working Windows 7 desktop with NOTHING ON IT, which is the state this control
#: exists to stop the suite calling healthy.
_NO_SKEL_FAILS = (
    "the desktop drew its own icons onto a surface",
    "and every shortcut the skel installs is drawn by its own Name",
    # M26. AND THE PICTURES GO WITH THE ICONS, because there is nothing to draw one FOR: with the
    # skel copy suppressed the desktop folder is empty, so no row wants a type icon and no payload
    # is decoded. The HOME clause is NOT here — this control does not touch where the home is, and
    # declaring it would be a control satisfied by a failure it is not about (P3).
    "and the desktop's icons are pictures rather than rectangles",
)

# ---- worker-unmeasured: ONE FAULT RENDERED AS THREE MISSING CAPABILITIES --------------------
#
# THE WORLD A READER MET (constraint 348), IN THREE PATCHES OVER `www/index.html`, each anchored
# on its own line and each verified by `_patch_tree`. A `repo_fixture` for `launcher-stale`'s
# reason: this page is the product and reads no control parameter at all (constraint 283), so the
# only lever it leaves is the bytes it is served.
#
# (a) THE WORKER CANNOT BE CONSTRUCTED. Thrown rather than served: a Content-Security-Policy that
#     forbids a `blob:` worker is what produced it in Firefox, and this page's policy is the
#     SERVER's — `scripts/serve.py --no-csp` reaches `/src/libos/` and not the document. The throw
#     is a `DOMException` with `name === 'SecurityError'`, which is what Chrome's own refusal
#     raises, and it goes through the page's REAL fault path (`catch` -> `finish`), so the control
#     exercises the reason-carrying code rather than faking its output. It is CAUGHT there, so it
#     logs no console error and `_unclaimed` has nothing to attribute to the product.
# (b) THE REASON IS DISCARDED. `if (workerProbe.fault)` becomes `if (false)`, which is the pre-fix
#     page exactly: `report.workerFault` is never set, no `capability worker` row is drawn, and all
#     three rows below fall back to their own "this capability is absent" string.
# (c) THE THREE ROWS ARE DRAWN AND NOT COUNTED, so the page is MEASURABLE. This one is the harness's
#     and not the reader's, and it is the narrowest patch that makes the world readable: `addRow` is
#     called for the worker rows and for nothing else (the seven synchronous rows have their own
#     inline counter), so no other row's fatality moves. Without it `fatal` is 3, the page refuses,
#     `INDEX.state` is 'aborted' and `check_landing` is UNMEASURABLE — and an UNMEASURABLE
#     declaration may name no labels at all (audit rule 10), so the control would be satisfied by
#     any breakage that aborts the page, which is the "control satisfied by any failure" this file
#     exists to forbid. THE REFUSAL ITSELF IS NOT UNASSERTED: `check_boot` reads the verdict three
#     ways and gate N3 reads `refusal_want='fail'`.
_WORKER_CONSTRUCT = "    w = new Worker(url, { type: 'module' })"
_WORKER_REFUSED = (
    "    /* --negative worker-unmeasured: a Content-Security-Policy that forbids a blob: worker\n"
    "     * makes this constructor throw SecurityError, which is constraint 206's world. */\n"
    "    w = (() => { throw new DOMException('blob: worker refused', 'SecurityError') })()")
_WORKER_FAULT_READ = "if (workerProbe.fault) {"
_WORKER_FAULT_IGNORED = "if (false) {  /* --negative worker-unmeasured: the reason, discarded */"
_WORKER_ROW_FATAL = "  if (!ok) fatal++"
_WORKER_ROW_NOT_FATAL = (
    "  if (!ok && false) fatal++  /* --negative worker-unmeasured: drawn, not counted */")


def _landing_worker_unmeasured(source: pathlib.Path) -> pathlib.Path:
    # THREE PATCHES OVER ONE FILE, CHAINED — `_patch_tree` returns the patched root, so each call
    # patches the previous one's output and all three reach the served bytes. `_landing_no_skel` is
    # the precedent. Each anchor is asserted to occur exactly once by `_patch_tree` itself, so an
    # edit that moves one is a loud refusal and never a half-made world.
    one = _patch_tree(source, "www/index.html", _WORKER_CONSTRUCT, _WORKER_REFUSED)
    two = _patch_tree(one, "www/index.html", _WORKER_FAULT_READ, _WORKER_FAULT_IGNORED)
    return _patch_tree(two, "www/index.html", _WORKER_ROW_FATAL, _WORKER_ROW_NOT_FATAL)


#: THE PRODUCT'S OWN LIST WITH THE SCREEN SAVER TAKEN OUT OF IT — the world as it shipped for a
#: whole milestone (constraint 473). It patches `DESKTOP_PROGRAMS` and nothing else, so the saver's
#: `PROGRAMS` row, its program, its setting and its two help pages are all still there and all still
#: correct: what goes is the one line that spawns it.
_SAVER_UNSTAGED = 'export const DESKTOP_PROGRAMS = Object.freeze(["screensaver", "term"]);'
_SAVER_UNSTAGED_WITH = 'export const DESKTOP_PROGRAMS = Object.freeze(["term"]);'


def _landing_saver_unstaged(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "www/shell.mjs", _SAVER_UNSTAGED, _SAVER_UNSTAGED_WITH)


#: AND IT MUST MOVE EXACTLY ONE CLAUSE, which is the measurement rather than a side effect. The
#: desktop still boots, the taskbar is there, the icons are drawn, every help file is readable and
#: the start menu is unchanged — a screen saver that never runs is INVISIBLE on a page nobody waits
#: twenty seconds in front of, which is precisely why no existing clause can see it and why this
#: control is worth having. `every staged program is given the live ceiling` HOLDS here too: it
#: iterates `PROGRAMS`, whose row this control does not touch.
_SAVER_UNSTAGED_FAILS = (
    "every program the product stages is running, the screen saver included",
)

#: WHAT ONE DISCARDED FAULT MUST BREAK: the pair, and only the pair. Everything else on this page
#: is untouched — the probe is a PROBE, and the kernel's own worker is a module URL and not a blob —
#: so what a reader sees is a working desktop over a preflight that reported three capabilities
#: absent after asking about none of them.
_WORKER_UNMEASURED_FAILS = (
    "a capability the preflight could not measure is named once",
    "and each capability that worker measures has a row reading present",
)

#: Every expectation `check_landing` records. THE COUNT IS NOT WRITTEN HERE: this line read
#: "Nineteen" while `scripts/check_floors.json`'s `landing` said 22, so the figure was stale and
#: the floor beside it was not — a number in a comment is a copy nobody raises. The three
#: `launcher-stale` moves are three of the derived ones; that control patches the launcher
#: allowlist, which neither the skel's shortcuts nor the help files come from, so the rest HOLD
#: under it.
LANDING_LABELS = (
    "the preflight passed",
    "page isolated",
    # ONE FAULT IS NAMED ONCE. Three capabilities are probed inside ONE worker, so a worker that
    # never ran leaves all three unmeasured — and the page used to report that as three MISSING
    # capabilities. The second clause is what couples the first to the rendered table.
    "a capability the preflight could not measure is named once",
    "and each capability that worker measures has a row reading present",
    "the kernel raised no error",
    "no process faulted",
    # CONSTRAINT 283, both halves: nothing on this page asks for a gesture, and the page carries
    # no proof harness to ask with. A product that blocks on a driver reads as a broken product.
    "the page asked for no gesture",
    "and no query parameter can select a mode",
    "verdict is live",
    "a taskbar is on the page",
    "the start orb is there and can be clicked",
    # M25: TWO PROCESSES MAKE THE SHELL, so what used to be one identity is two claims with two
    # owners — the dock's rows, and the desktop's own drawing.
    "the dock published the rows the shell's menus are made of",
    "the desktop drew its own icons onto a surface",
    "and every shortcut the skel installs is drawn by its own Name",
    # M26. TWO CLAUSES FOR TWO OF THE FIVE DEFECTS A READER REPORTED, and both are READINGS rather
    # than proofs, because this page carries no harness (constraint 283).
    "the home the kernel ensured is the one userland opens",
    "and the desktop's icons are pictures rather than rectangles",
    # THE CEILING, ASSERTED AS ARGV BECAUSE IT CANNOT BE ASSERTED AS TIME: 300 s is past every check
    # in this suite, so a desktop that vanished after five minutes was invisible to all of it.
    "every staged program is given the live ceiling",
    # 473: THE PRODUCT RAN NO SCREEN SAVER AND NOTHING SAID SO. Derived from `DESKTOP_PROGRAMS`
    # against `report.pids`, so a program added to the product's list without being spawned — or
    # spawned and refused — turns this red. The row the landing check never had.
    "every program the product stages is running, the screen saver included",
    # THE OTHER THREE DERIVED CLAUSES — the skel one and the ceiling one above make five. Each reads
    # a set out of the source of truth that moves when a feature lands, so none of them can go stale
    # by nobody remembering to edit this file.
    "the mount table carries every mount the kernel adds",
    # THE HELP A PROGRAM USED TO SAY ON ITS OWN FACE. The owner asked for the descriptions out of
    # the views; what is asserted is the ROUTE that replaced them, because a file nobody can open
    # is worse than the sentence it replaced. The route is `man <program>` typed at a real prompt.
    # Both clauses are DERIVED — the first from each help file's own rows, the second from
    # `USR_ENTRIES`' `doc/` rows paired against `src/doc/` and against `/usr/bin` — so neither can
    # be green over a doc nobody can reach.
    "every program's help file is readable at a real prompt, keys and all",
    "and every help file the tree carries is installed, and names a program",
    "the start menu lists every program that draws its own window",
    "and no row for a program that owns no window",
    "every program that draws its own window has a row of its own",
    "and a real click on each one opened its own window",
    "document COOP",
    "document COEP",
    "served index.html",
)

# M18 — keys that are not bytes, and a row that opens
#
# THE THREE CONTROLS ARRIVE AS SERVED BYTES AND NOT AS A QUERY PARAMETER, which is the one
# structural difference between this check and M17's. Each of the three worlds lives in a file the
# page does not own — `clickBits` and the `keydown` listener in src/wm/winhost.mjs, `OPENS_FILES`
# in src/libos/std.mjs — and www/m18.html deliberately parses no control parameter, because a flag
# nobody consumes is a GREEN RUN OVER AN UNMODIFIED WORLD (www/m17.html measured that twice). So
# all three are `repo_fixture` patches, the hook `launcher-stale` introduced, and `the page takes
# no control parameter` is the clause that keeps the design honest.

#: (label, the page's boolean, the evidence keys a failure prints). Proof 1: the activation verb.
_M18_OPEN = (
    # THE FIXTURE CLAUSES FIRST: every reading below is vacuous without the tree this page built,
    # and without a listing that does not scroll the cursor's ring is located at the wrong offset.
    ("the tree the proofs navigate is the fixture",
     "theTreeIsTheFixture", ("rootRows", "childRows")),
    ("and neither listing scrolls", "theListDoesNotScroll", ("account",)),
    # A SINGLE CLICK LANDED, AND THEN DID NO MORE THAN SELECT. Two clauses, because "it opened
    # nothing" alone is satisfied by a window receiving no input at all.
    ("a single click put the selection and the cursor on the row it hit",
     "theClickLanded", ("click",)),
    ("and it opened nothing", "aSingleClickOnlySelects", ("click", "rootRows", "titles")),
    ("a double-click on the directory re-listed the same window",
     "theDirectoryReListed", ("rootRows", "childRows")),
    ("and the title names the child", "theTitleNamesTheChild", ("titles",)),
    ("and the re-list reset the cursor and the selection",
     "theReListResetTheCursor", ("childRows",)),
    ("a double-click on a file row put a new pid in /proc",
     "aFileRowSpawnedANewPid", ("spawnedByPointer", "account")),
    # THE PROGRAM AND THE OPERAND, SEPARATELY: a grep that matched `editor` alone would pass for a
    # program opened on the wrong file.
    ("and that pid runs the program the association names, on that file",
     "theNewPidRunsTheOpener", ("grep",)),
    ("and the program's own record names the same spawn",
     "theAccountNamesTheSameSpawn", ("account", "spawnedByPointer")),
    ("the double-clicks reached the process as click counts",
     "theDoubleClicksWereCounted", ("account",)),
)

#: Proof 2, and `docs/PLAN-SHELL.md` §M18 is explicit that ENTER IS NOT THE A3 CLAUSE: `bytesForKey`
#: already returns byte 10 for Enter, so an Enter clause passes with A3 unimplemented. The pair is
#: what cannot — the cursor leaving the row the pointer touched, and Enter opening where it went.
_M18_CURSOR = (
    ("the keyboard was aimed at the list", "theKeyboardWasAimedAtTheList", ("before",)),
    ("and the header click cleared the selection without moving the cursor",
     "theHeaderClickKeptTheCursor", ("before",)),
    ("a driven Down arrow moved the cursor", "theArrowMovedTheCursor", ("before", "after")),
    ("and it selected nothing and scrolled nothing",
     "theArrowSelectedNothing", ("after", "names")),
    ("Enter put a new pid in /proc", "enterSpawnedANewPid", ("spawnedByEnter",)),
    # THE `notTheOther` GREP IS AS LOAD-BEARING AS THE MATCHING ONE: a dropped arrow leaves the
    # cursor on row 0, and this is the reading that names the wrong file rather than merely
    # reporting that something opened.
    ("and it opened the row the ARROW reached, not the row the pointer touched",
     "enterOpenedTheCursorsRow", ("grep",)),
    ("and the program's own record names the cursor's row",
     "theAccountNamesTheCursorsRow", ("account", "spawnedByEnter")),
    ("every key was trusted input", "theKeysWereTrusted", ("keys",)),
    ("and two of them reached the process as keysyms",
     "theProcessSawTwoKeysyms", ("keys", "account")),
)

#: Proof 3. The two routes are not one mechanism, which is the whole reason both are driven:
#: Alt+Left is a KEYSYM with a modifier riding the record and Backspace is a BYTE.
_M18_BACK = (
    ("Alt+Left went back, as a keysym with a modifier", "altLeftWentBack", ("byAlt",)),
    ("and the directory was entered again", "theDirectoryWasEnteredAgain", ("down",)),
    ("Backspace went back, as a byte", "backspaceWentBack", ("byByte",)),
    ("a third Back at the bottom changed nothing",
     "theWindowSurvivedTheRefusal", ("refused", "byByte")),
    # ASSERT THE REFUSAL'S OWN WORDS, not "it refused": a Back that did nothing because the key was
    # dropped and a Back that was refused at the bottom of the stack look identical on screen.
    ("and it was refused BY NAME, and counted", "theRefusalWasNamed", ("account",)),
    ("the program's back, re-list and history counts add up",
     "theCountsAddUp", ("account",)),
    ("and so do its activations", "theActivationsAddUp", ("account",)),
)

#: proof name -> its clause table. Read by the body and by the label inventory, so a clause added
#: to one reaches the other.
_M18_PROOFS = (("open", _M18_OPEN), ("cursor", _M18_CURSOR), ("back", _M18_BACK))

M18_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the page rendered at the ratio the run asked for",
    "the page was really driven",
    "the page takes no control parameter",
) + tuple(label for _, table in _M18_PROOFS for label, _, _ in table) + (
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m18.html",
)

M18_DOCUMENT = "/www/m18.html?proofs=1"

M18_READY = ("(() => { const M = globalThis.M18 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M18 = """(() => {
  const M = globalThis.M18 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    /* THE PAGE'S OWN DIAGNOSES, carried into this check's failure output. `diagnose` in
     * www/m18.html names the ONE fact that explains four red clauses at once, with the address —
     * a finding without an address is one a reader has to rediscover. */
    notes: (M.notes || []).map(String),
    tree: M.tree || {},
    open: one(P.open),
    cursor: one(P.cursor),
    back: one(P.back),
  }
})()"""

M18_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list, "notes": list, "tree": dict,
    "open": (dict, type(None)),
    "cursor": (dict, type(None)),
    "back": (dict, type(None)),
}

#: How many gestures www/m18.html asks for: a click, a double-click, a double-click, a header
#: click, Down, Enter, a header click, Alt+Left, a double-click, Backspace, Backspace. ELEVEN, and
#: asserted rather than counted loosely, because a page that finished without asking for one would
#: have measured a list nobody touched and still produced row names.
M18_GESTURES = 11

#: `src/wm/winhost.mjs`'s `clickBits`, verbatim, and the same line with the count pinned at 2. The
#: FIRST LINE OF THE FUNCTION and not its listener, deliberately: the needle then holds whichever
#: event the DOWN record's bits are read off, so the fixture does not quietly stop patching
#: anything the day that listener moves — and it has to move, because `bench/m18-keys/clickcount.py`
#: measures `pointerdown.detail` at 0 in both engines and `mousedown.detail` at 1 then 2.
_CLICK_BITS = 'const n = event && typeof event.detail === "number" ? event.detail : 0;'
_CLICK_BITS_ALWAYS = "const n = 2;"

#: `src/libos/std.mjs`'s `OPENS_FILES`, verbatim, and the same table with nothing in it.
_OPENS_FILES = """export const OPENS_FILES = Object.freeze({
  png: { prog: "img", argv: (path) => ["img", "-f", path] },
  rgba: { prog: "img", argv: (path) => ["img", "-f", path] },
  txt: { prog: "editor", argv: (path) => ["editor", path] },
  md: { prog: "editor", argv: (path) => ["editor", path] },
});"""
_OPENS_FILES_EMPTY = "export const OPENS_FILES = Object.freeze({});"

#: `src/wm/winhost.mjs`'s one call into `#keys` from the surface's `keydown` listener, and the same
#: call with the keysym packed as a BYTE instead. The world `docs/PLAN-SHELL.md` §M18 asks for in
#: as many words: "the page sends a keysym as a byte".
_KEYSYM_CALL = "this.#keys(entry.id, bytes, e, sym);"
_KEYSYM_AS_BYTE = "this.#keys(entry.id, bytes || (sym ? [sym] : null), e, 0);"


#: What A CLICK COUNT OF 2 ON EVERY DOWN RECORD must break. EIGHT, MEASURED, and the cascade is
#: the honest reading of the world rather than a check coupled too tightly: a double-click is four
#: mouse events, so every DOWN carrying `WPTR_CLICK2` turns the page's eleven gestures into
#: `dblclicks: 9, activations: 8` and SIX spawned editors against the correct run's 3, 4 and 2.
#: Everything past the first clause is a consequence of those extra activations — the re-list is
#: immediately followed by one, so the cursor it reset is set again; the file double-click opens
#: twice, so two pids appear where the clause names one.
#:
#: `docs/PLAN-SHELL.md` §M18 names ONE of these, `and it opened nothing`, and that one is this
#: control's subject. Its PAIR holds — `a single click put the selection and the cursor on the row
#: it hit` — which is the whole design: a clause reading only "it opened nothing" is satisfied by a
#: window receiving no input at all.
_ONE_CLICK_OPENS_FAILS = (
    "and it opened nothing",
    "and the re-list reset the cursor and the selection",
    "a double-click on a file row put a new pid in /proc",
    "and the program's own record names the same spawn",
    "the double-clicks reached the process as click counts",
    "and the program's own record names the cursor's row",
    "and so do its activations",
    "the page's own verdict is ok",
)

#: What AN EMPTY `OPENS_FILES` must break. NINE, MEASURED: every clause about a row OPENING a file,
#: by both routes, and the program's own record of each.
#:
#: THE REFUSAL IS THE POINT AND IT IS WHY `and it was refused BY NAME, and counted` IS IN THIS
#: TUPLE. `docs/PLAN-SHELL.md` §M18 asks for the spawn clause to fail "by name, with the refusal
#: counted rather than silent", and the measurement is `refusals: [{what: 'inner-0.txt', why: 'no
#: program in this system opens a file of that type'}, {what: 'inner-1.txt', why: ...}, {what:
#: '/tmp/m18', why: 'there is nowhere to go back to'}]` with `spawned: []`. So the clause that
#: asserts EXACTLY ONE refusal — the Back at the bottom of the stack — goes red because two more
#: arrived, each naming its own row. That is the control being visible in the account rather than
#: only in a pid that never appeared, which is what tells this world apart from a double-click
#: nobody delivered.
#:
#: THE DIRECTORY HALF HOLDS, ENTIRELY: a folder row is activated by `relist` and consults no
#: association, so the re-list, the title, the cursor reset, both Backs and `relists: 4` are
#: untouched. `activations` falls from 4 to 2, which is the one count that moves.
_NO_HANDLER_TABLE_FAILS = (
    "a double-click on a file row put a new pid in /proc",
    "and that pid runs the program the association names, on that file",
    "and the program's own record names the same spawn",
    "Enter put a new pid in /proc",
    "and it opened the row the ARROW reached, not the row the pointer touched",
    "and the program's own record names the cursor's row",
    "and it was refused BY NAME, and counted",
    "and so do its activations",
    "the page's own verdict is ok",
)

#: What PACKING A KEYSYM INTO THE BYTE FIELD must break. EIGHT, MEASURED, and the half that HOLDS
#: is the half `docs/PLAN-SHELL.md` §M18 requires in as many words: "the arrow clauses MUST fail
#: and the printable clauses MUST HOLD". Measured `keysyms: 0` against 2, and every BYTE key still
#: works — `Enter put a new pid in /proc`, `Backspace went back, as a byte`, `a third Back at the
#: bottom changed nothing`, `and it was refused BY NAME, and counted` and `the double-clicks
#: reached the process as click counts` all hold.
#:
#: TWO OF THE EIGHT ARE DOWNSTREAM OF THE DROPPED ALT+LEFT rather than of the arrow, and naming
#: them is cheaper than pretending the sequence is independent: with Back refused, the window is
#: still in the child directory when the page double-clicks row 0 again, so that gesture opens
#: `inner-0.txt` a THIRD time (`spawned` is 3 rows, not 2) and `backs` reaches 1 instead of 2.
_KEYSYM_AS_BYTE_FAILS = (
    "and the program's own record names the same spawn",
    "a driven Down arrow moved the cursor",
    "and it opened the row the ARROW reached, not the row the pointer touched",
    "and the program's own record names the cursor's row",
    "and two of them reached the process as keysyms",
    "Alt+Left went back, as a keysym with a modifier",
    "the program's back, re-list and history counts add up",
    "the page's own verdict is ok",
)


def _m18_one_click_opens(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "src/wm/winhost.mjs", _CLICK_BITS, _CLICK_BITS_ALWAYS)


def _m18_no_handler_table(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "src/libos/std.mjs", _OPENS_FILES, _OPENS_FILES_EMPTY)


def _m18_keysym_as_byte(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "src/wm/winhost.mjs", _KEYSYM_CALL, _KEYSYM_AS_BYTE)


# THE WORLD CONSTRAINT 329 RECORDS: a symlink resolved inside the filesystem that holds it.
#
# `VFS.#lookup`'s absolute-target branch, verbatim, and the pre-329 spelling put back — the target
# spliced into the path and resolution continued against THIS filesystem's own root. It is the code
# that was there, not an invention: `base = isAbsolute(target) ? this.rootIno : dirIno` followed by
# the same splice every relative target still takes.
#
# A SERVED-BYTES FIXTURE (`repo_fixture`) AND NOT A BOOT KEY, for M18's and M19's reason: path
# resolution has no `cfg` hook and must not grow one. A kernel flag that switched resolution between
# two rules is a second resolver to keep in step, and the thing being proved is that there is one.
#
# WHAT IT MUST MOVE is the five `crossmount` labels and the verdict, and NOTHING in `tmpfs`,
# `readonly` or `devices`: a link that stays inside its own tree still resolves, so a control that
# also broke those would be describing a filesystem that had stopped working rather than one that
# had stopped crossing.
_CROSS_MOUNT = """        if (isAbsolute(target)) {
          throw new CrossMount(joinPath(target, ...parts.slice(i + 1)), shown);
        }"""
_CROSS_MOUNT_INSIDE = """        if (isAbsolute(target)) {
          const inside = this.#lookup(cred, splitPath(target), this.rootIno, {
            depth: depth + 1, followFinal: true, shown: shown || target,
          });
          if (inside.ino === null) {
            if (last) return inside;
            throw new FsError("ENOENT", shown);
          }
          if (last) return { dirIno: inside.dirIno, name: inside.name, ino: inside.ino };
          dirIno = inside.ino;
          continue;
        }"""

_NO_CROSS_MOUNT_FAILS = (
    "crossmount ok",
    "crossmount every call succeeded",
    "crossmount ls through a link lists the target",
    "crossmount the resolved target is on the TARGET's device",
    "crossmount ls through a link into /usr/bin lists its programs",
    "verdict is ok",
)


def _m3_no_cross_mount(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "src/fs/vfs.mjs", _CROSS_MOUNT, _CROSS_MOUNT_INSIDE)


#: `src/kernel/wins.mjs`'s hover-coalescing switch, verbatim, and the same declaration started in
#: the OFF position — which is the whole of what `setHoverCoalesce(false)` would do at boot.
#:
#: IT IS A SERVED-BYTES FIXTURE BECAUSE THE BOOT LEVER DOES NOT EXIST. `setHoverCoalesce` is
#: exported and no `cfg.noHoverCoalesce` branch in src/kernel/kernel.mjs calls it, and that file is
#: not this slice's to edit — so the world is built out of the bytes the module that OWNS the
#: switch is served as, which is M18's three controls' shape. `www/m19.html` is still handed
#: `no_hover_coalesce=1`, so the page's own fail-closed guard runs and THROWS if the appending
#: kernel did not arrive: two independent readings of "the control took", one in the fixture's
#: occurrence count and one in the page's own measurement.
_HOVER_COALESCE = "let hoverCoalesce = true;"
_HOVER_COALESCE_OFF = "let hoverCoalesce = false;"


def _m19_no_hover_coalesce(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "src/kernel/wins.mjs", _HOVER_COALESCE, _HOVER_COALESCE_OFF)


# M19a's two served-bytes worlds, over src/kernel/seed.mjs.
#
# A SERVED-BYTES FIXTURE AND NOT A BOOT KEY, for the reason M18's three and M19's fifth are:
# `src/kernel/seed.mjs` owns both behaviours, neither has a `cfg` hook, and that file is not this
# check's to edit. The third control, `no-seed`, IS a declared boot key and travels as a query
# parameter - which is the cheaper shape and the one to prefer whenever the kernel already offers
# the lever.
#
# `www/m19a.html` is handed NO key for either of these, deliberately. Its clauses MEASURE the
# world - the edit's surviving length, and whether `/usr/..` still resolves - so there is nothing a
# page-side fail-closed guard could add, and a page that could select a seed world from its own URL
# would be a product with a reseed path in its query string (constraint 28, through the door
# constraint 283 opens).

#: `maySeed`'s three conjuncts, verbatim (src/kernel/seed.mjs), and the gate with the FRESHNESS
#: CONJUNCT GONE. What is left is `mode === MOUNT_RW && vfs`, which is true on a populated volume -
#: `bench/m19a-seed/probe.mjs --control` seeds one with the equivalent `!store.readOnly` and
#: reports the seed over `["populated"]`.
_MAY_SEED = """  return !!store && store.report !== null
    && store.report.mountable === MOUNT_FRESH
    && store.mode === MOUNT_RW
    && !!store.vfs;"""
_MAY_SEED_UNGATED = """  return !!store && store.mode === MOUNT_RW && !!store.vfs;"""

#: The seed's ONE visible act, verbatim: the rename that publishes the staged copy.
_SEED_PUBLISH = "    renamed = store.vfs.rename(CRED, SEED_STAGING, SEED_DEST);"

#: ...and the same act after the destination has been MOVED ASIDE, so the rename lands on a free
#: name and the reader's tree is replaced. Without this the ungated seed above dies at ENOTEMPTY
#: and rolls back, which loses no data - see `Control.RESEED_ALWAYS`.
_SEED_PUBLISH_REPLACING = """    if (store.vfs.exists(CRED, SEED_DEST)) {
      await journalMeta(store, store.vfs.rename(CRED, SEED_DEST, `${SEED_DEST}.replaced`));
    }
    renamed = store.vfs.rename(CRED, SEED_STAGING, SEED_DEST);"""

#: ...and the same act after the base's MOUNTPOINT has been removed from the volume beneath it,
#: which is a move rather than a copy. `rmdir` succeeds because a mountpoint directory is empty -
#: `src/kernel/kernel.mjs`'s `ensureMountpoint` creates it and nothing writes into it.
_SEED_PUBLISH_MOVING = """    await journalMeta(store, store.vfs.rmdir(CRED, "/usr"));
    renamed = store.vfs.rename(CRED, SEED_STAGING, SEED_DEST);"""


def _m19a_reseed_always(source: pathlib.Path) -> pathlib.Path:
    """The gate dropped AND the destination replaced: two patches, chained.

    `_patch_tree` copies the tree it is given, so the second call patches the first's output and
    each still self-verifies its own single occurrence. Two are needed because the behaviour this
    world is named for is not reachable with one - the staging rename refuses ENOTEMPTY and the
    reader's tree survives an ungated seed, which was measured and is recorded on
    `Control.RESEED_ALWAYS`.
    """
    return _patch_tree(
        _patch_tree(source, "src/kernel/seed.mjs", _MAY_SEED, _MAY_SEED_UNGATED),
        "src/kernel/seed.mjs", _SEED_PUBLISH, _SEED_PUBLISH_REPLACING)


def _m19a_seed_moves_base(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "src/kernel/seed.mjs", _SEED_PUBLISH, _SEED_PUBLISH_MOVING)


# M19 — details, sort, selection, hover
#
# ALL FIVE CONTROLS ARRIVE THROUGH THE PAGE'S OWN QUERY STRING, which is the structural difference
# from M18's three. Four of them are `src/bin/files.mjs`'s declared argv flags — the worlds live
# inside the PROGRAM, so a served-bytes patch would be editing a file that already ships the
# switch — and the fifth is a boot cfg key. The page applies the four to BOTH spawns and MEASURES
# the fifth, because a flag nobody consumes is a green run over an unmodified world (www/m17.html
# measured exactly that, twice).

#: (label, the page's boolean, the evidence keys a failure prints). Proof 1: the sort.
_M19_SORT = (
    # THE FIXTURE CLAUSES FIRST: every reading below is vacuous without the tree this page built,
    # a list that does not scroll (every rectangle is located at offset 0), and a batch in which
    # every cell was attributed to a column.
    ("the tree the proofs navigate is the fixture", "theTreeIsTheFixture", ("opening",)),
    ("and the listing does not scroll", "theListDoesNotScroll", ("opening", "account")),
    ("and every cell found a column", "everyCellFoundAColumn", ("opening",)),
    ("the file rows open in name order", "theFileRowsOpenInNameOrder", ("opening",)),
    ("and the opening caret is SORT_DEFAULT", "theOpeningCaretIsTheDefault", ("opening",)),
    # THE ORDER AND THE CARET ARE TWO FACTS. A caret on the wrong column over a correctly sorted
    # list is a window that lies about why it looks the way it does.
    ("a header click sorted by that column", "theHeaderClickSorted", ("ascending",)),
    ("and the caret names it", "theCaretNamesTheSortedColumn", ("ascending",)),
    ("a second click reversed it", "theSecondClickReversed", ("ascending", "descending")),
    ("and the caret turned over", "theCaretTurnedOver", ("descending",)),
    ("the names ascend inside each tie, both ways", "theNamesAscendInEachTie",
     ("ascending", "descending")),
    ("and the directories stay first in all three listings", "theDirectoriesComeFirst",
     ("opening", "ascending", "descending")),
    ("and the program's own record names the sort", "theAccountNamesTheSort", ("account",)),
)

#: Proof 2: the cells a directory `lstat` buys. BOTH HALVES OR NEITHER — "the Size cell is empty"
#: alone is satisfied by a program that draws no metadata at all.
_M19_CELLS = (
    ("a folder has no Size cell", "aFolderHasNoSizeCell", ("drawn",)),
    ("and it has a Date cell with a real stamp in it", "aFolderHasADateCell",
     ("drawn", "unknownMark")),
    ("and a Type cell reading DIR", "aFolderSaysItIsADirectory", ("drawn",)),
    ("a file has both cells", "aFileHasBothCells", ("drawn",)),
    ("the lstat was paid for every row, directories included", "everyRowWasStatted",
     ("stats", "dirStats", "account")),
    ("and the program's record agrees with the display list",
     "theAccountAgreesWithTheDisplayList", ("drawn", "account")),
)

#: Proof 3: hover. The LIGHT half is read off a draining window; the STREAM half needs a HELD one,
#: because against a draining program every record goes straight to a parked reader and there is
#: no tail to replace — a clause asserting a rise would be vacuous (slice 2's contract, M17's
#: lesson).
_M19_HOVER = (
    ("nothing was lit before the hover", "nothingWasLitBeforeTheHover", ("lit",)),
    ("a buttonless move lit the row", "aButtonlessMoveLitTheRow", ("lit",)),
    ("and a second move moved the light", "aSecondMoveMovedTheLight", ("lit",)),
    ("and the light is not a selection", "theLightIsNotASelection", ("lit",)),
    # `dragAts` IS THE ONE COUNTER A BUTTONLESS MOVE MUST NOT MOVE: `#dragMove` seeing a sample
    # with no button would be a hover posting a drag position for a gesture nobody started.
    ("and the page sent them as hovers and not as drag positions", "theHoversWereSentAsHovers",
     ("lit",)),
    ("a pointerleave cleared the light", "theLeaveClearedTheLight", ("lit",)),
    ("and the program counted the two kinds separately", "theProgramCountedThem", ("lit",)),
    # THE STREAM'S FIXTURE CLAUSES. Each reading below is vacuous without a program that really
    # held, a stream that really arrived, a window nothing resized, and a stream that did NOT lap
    # the ring — `dropped:` is deliberately not one of this proof's instruments.
    ("the held program held its loop", "theProgramHeldItsLoop", ("holdMs", "held")),
    ("and it held before its first read, so S is 1", "theProgramHeldBeforeItsFirstRead",
     ("held",)),
    ("and the hold outlasted the stream", "theHoldOutlastedTheStream",
     ("preStreamMs", "streamMs", "holdMs")),
    ("the page routed every sample", "thePageRoutedEverySample", ("samples", "delta")),
    ("and the stream stayed inside the queue", "theStreamStayedInsideTheQueue",
     ("samples", "queueCap", "delta")),
    ("and nothing resized mid-stream", "nothingResizedMidStream", ("delta", "quietMs")),
    ("and no leave split the stream", "noLeaveSplitTheStream", ("delta",)),
    # THE TWO NUMBERS THE PLAN NAMES, as two expectations: `queued` counts records that ENTERED
    # the ring and `coalesced` counts the offers that did not.
    ("queued stood still", "queuedStoodStill", ("before", "after", "delta")),
    ("and coalesced rose by the whole stream", "coalescedRoseByTheWholeStream",
     ("before", "after", "delta", "samples")),
    ("and /proc publishes the same numbers", "procPublishesTheSameNumbers", ("greps", "path")),
    ("and the resumed program read ONE record", "theProgramSawOneRecord", ("held", "drainedMs")),
)

#: Proof 4: the selection. The anchor is never read directly — nothing draws it — so its proof is
#: where the SECOND Shift+click ranges from.
_M19_SELECT = (
    ("a plain click selects one row and carries the cursor", "aPlainClickSelectsOneRow",
     ("plain", "want")),
    ("Shift ranges from the anchor in layout order", "shiftSelectsTheRange",
     ("ranged", "want", "layout")),
    ("Ctrl adds without replacing", "ctrlAddsWithoutReplacing", ("toggled", "want")),
    ("and the Ctrl press moved the anchor", "ctrlMovedTheAnchor",
     ("reranged", "want", "layout")),
    ("and the program agrees about its own set", "theProgramAgreesAboutItsOwnSet", ("account",)),
    ("and nothing was lit while the selection moved", "theSelectionIsNotTheLight",
     ("plain", "ranged")),
)

#: Proof 5: the arbitration. Each half is read as the thing the other must not have done, which is
#: the only shape in which "a band from empty space, a drag from a row" is an assertion at all.
_M19_BAND = (
    ("the band had a rectangle and it crossed rows", "theBandCrossedRows", ("rect", "want")),
    ("and it selected exactly the rows it crossed", "theBandSelectedWhatItCrossed",
     ("rect", "want", "got")),
    ("and it was already selecting while it was open",
     "theBandWasAlreadySelectingWhileOpen", ("want", "whileOpen")),
    ("and it started no drag", "theBandStartedNoDrag", ("dragsDuringTheBand",)),
    ("a press on a row replaced the selection with it", "thePressLandedOnTheRow",
     ("pressedSelection",)),
    ("and then started a drag offering the row's own formats", "aPressOnARowStartsADrag",
     ("dragsDuringTheRow", "session", "account")),
    ("and nothing was refused", "nothingWasRefused", ("account", "lastDrag")),
)

#: proof name -> its clause table, in the order the page runs them. Read by the body and by the
#: label inventory, so a clause added to one reaches the other.
_M19_PROOFS = (("sort", _M19_SORT), ("cells", _M19_CELLS), ("select", _M19_SELECT),
               ("band", _M19_BAND), ("hover", _M19_HOVER))

M19_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the page rendered at the ratio the run asked for",
    "the page was really driven",
    "the controls the page reports are the ones asked for",
) + tuple(label for _, table in _M19_PROOFS for label, _, _ in table) + (
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m19.html",
)

M19_DOCUMENT = "/www/m19.html?proofs=1"

M19_READY = ("(() => { const M = globalThis.M19 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M19 = """(() => {
  const M = globalThis.M19 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    notes: (M.notes || []).map(String),
    tree: M.tree || {},
    sort: one(P.sort),
    cells: one(P.cells),
    hover: one(P.hover),
    select: one(P.select),
    band: one(P.band),
  }
})()"""

M19_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list, "notes": list, "tree": dict,
    "sort": (dict, type(None)),
    "cells": (dict, type(None)),
    "hover": (dict, type(None)),
    "select": (dict, type(None)),
    "band": (dict, type(None)),
}

#: How many gestures www/m19.html asks for, and asserted rather than counted loosely: 2 header
#: clicks, 2 hovers, 1 leave, 4 selection clicks, 3 for the band, 3 for the drag — FIFTEEN in
#: `drive` — then the hover stream's warm-up and its 40 samples. A page that finished without
#: asking would have measured a list nobody touched and still produced row names.
M19_GESTURES = 56


# M19a — the session is a WRITABLE COPY of the read-only base, seeded once (D40).
#
# NO GESTURE IS ASKED FOR, unlike every page since M13: every clause here is a filesystem fact
# read back out of a PROCESS'S RESULT ROW, and a seeded tree and an unseeded one are not the same
# picture — `ls` answers ENOENT. So this page runs to completion on its own and the check never
# calls `drive_gestures`. What it does instead is drive THREE KERNELS against one volume, which is
# the shape `www/m2.html` established and the only way a "it was not copied again" clause exists.

#: How long the driver waits for www/m19a.html to reach a terminal state.
#:
#: WHAT IS IN IT: one OPFS wipe, three kernel boots, the 39-file copy inside the first of them
#: (measured 180-228 ms), three snapshots, ~20 programs run to completion across the three boots,
#: and a final wipe. MEASURED at 31 s headless on this machine for a run whose every clause holds.
#: The margin is ~13x and deliberately so: the one thing a smaller number buys is a BROKEN run on
#: a slower machine.
M19A_TIMEOUT = 420.0

#: Clause 1: A FRESH VOLUME IS SEEDED.
#:
#: THE BYTE AND CHUNK TOTALS ARE NOT LITERALS, and that is this table's one correction to the
#: milestone's brief. It records 623,827 bytes from `bench/m19a-seed/probe.py`; the page measures
#: 627,911, and the difference is M19a's own edits to `src/bin/files.mjs` and `src/libos/std.mjs` —
#: which ARE rows of the base (`USR_ENTRIES`). A byte constant here goes stale on the next edit to
#: any program in `/usr/bin`, and a harness that fails for that reason teaches a reader to lower
#: the number. So the totals are asserted against TWO INDEPENDENT READINGS instead — a walk of the
#: base inside a real process, and a `stat` of all 39 paths with the chunk count derived from those
#: sizes and `MAX_INLINE` — and only the FILE COUNT is written down, because that one is
#: `USR_ENTRIES.length` and not a measurement of content.
_M19A_SEEDED = (
    ("a fresh volume reported a seed that ran", "ran", ("volume", "seed")),
    ("and it landed where userland opens", "destAgrees", ("dest", "home", "seed")),
    ("and the kernel copied none of the base's files and named what it left", "counts", ("seed",)),
    ("and a walk of the base inside a process says there were files to copy", "agrees",
     ("walk", "seed")),
    ("and the chunk count a copy of the base would have cost was never paid", "chunksDerived",
     ("sizes", "seed")),
    ("and the landing directory holds the home's own directories", "topLevel",
     ("top", "dest")),
    ("and every one of them really is a directory", "topLevelAreDirs", ("dirStat",)),
    # THE NUMBER IS OUT OF THE LABEL. It read "39 entries", was 41 files and is now 42 ENTRIES
    # against 45 files — a one-level `ls` counts a nested directory as one row, which equalled the
    # file count only while every nested directory held one file (`www/m19a.html`
    # `BASE_TOP_ENTRIES`). A figure in a label is a third copy of a literal the page already owns.
    ("and not one of the base's directories is in the home", "entries", ("deep", "baseDeep")),
    ("and not one of the base's files is under the home", "identical", ("verify",)),
)

#: Clause 2: THE COPY IS WRITABLE. Create, read back THROUGH A REAL `read(2)`, delete, gone.
#: Five expectations and not one, because "the copy is writable" failing says nothing about which
#: verb a reader would find broken — and M20's verbs are exactly these.
_M19A_WRITABLE = (
    ("a file can be created in the copy", "created", ("made", "dest")),
    ("and it reads back as a regular file with the owner write bit set", "readsBack",
     ("probeStat",)),
    ("and bytes written into it read back at their own length", "bytesBack",
     ("wrote", "counted")),
    ("and it can be deleted", "deleted", ("removed",)),
    ("and after the delete it is gone", "gone", ("afterRm",)),
)

#: Clause 3: THE BASE IS UNCHANGED, which is what makes this a copy rather than a move.
#:
#: EACH REFUSAL SEPARATELY, because a single "it refused" passes for a filesystem that refused for
#: the wrong reason — M3's `truncate` answered ENOENT where it owed EROFS and only the per-call
#: assertion caught it. The mkdir's errno is asserted BY NAME out of `src/abi.mjs`'s own table:
#: EROFS is 69 here and EEXIST is 20, so a check written against Linux's numbers fails over a
#: correct refusal, and the first draft of this milestone's bench did exactly that.
_M19A_BASE = (
    ("the base's own file is unchanged after the copy was written in", "baseUnchanged",
     ("baseBefore", "baseAfter")),
    ("and the home carries an owner write bit the base does not", "writeBit", ("modes",)),
    ("and a mkdir in the base refused EROFS, by name", "mkdirErofs", ("intoBase",)),
    ("and a create in the base refused, having created nothing", "touchRefused", ("baseTouch",)),
    ("and a delete in the base refused, having removed nothing", "rmRefused", ("baseRm",)),
    ("and the base's mountpoint is still a directory on the volume beneath it", "mountpoint",
     ("mountpointStat",)),
)

#: Clause 4: A SECOND BOOT DOES NOT RE-COPY. Constraint 28's clause, and the one that matters: a
#: re-copy discards a reader's work and reports success.
_M19A_PERSISTS = (
    ("a second boot of the same volume did not copy again", "noReseed", ("volume", "seed")),
    ("and it says WHY: the volume is no longer a fresh read-write mount", "whyNotFresh",
     ("why", "seed")),
    ("and it copied nothing at all", "copiedNothing", ("seed",)),
    ("and the file made on the first boot SURVIVED", "editSurvived", ("counted",)),
    ("and the base is still not in the home", "restIntact", ("verify",)),
    ("and a second copy over the tree refuses EEXIST by name, having written nothing",
     "secondCopyRefused", ("secondCopy",)),
    ("and no half-copy was left on the volume", "noPartial", ("seed",)),
)

#: Clause 5: A VOLUME THAT FAILED TO MOUNT IS NOT SEEDED.
#:
#: `allThreeCorrupted` is the ANTI-VACUITY and is first for that reason: "it refused" says nothing
#: about a volume whose superblock slots were fine. One or two corrupt slots is the case
#: `src/fs/fsck.mjs` SURVIVES by falling back; three is the case constraint 28 is about.
_M19A_REFUSED = (
    ("all three superblock slots really were corrupted", "allThreeCorrupted", ("wrecked",)),
    ("and the volume reports read-only", "readOnly", ("volume",)),
    ("and it refused to mount at all", "refused", ("volume",)),
    ("and no seed ran, and it names no destination", "noSeed", ("seed",)),
    ("and the seed report says the volume did not mount", "saysWhy", ("seed",)),
    ("and nothing was copied", "copiedNothing", ("seed",)),
    ("and the volume itself was not written", "wroteNothing", ("wrecked", "after")),
)

#: proof name -> its clause table, in the order the page runs them.
_M19A_PROOFS = (("seeded", _M19A_SEEDED), ("writable", _M19A_WRITABLE), ("base", _M19A_BASE),
                ("persists", _M19A_PERSISTS), ("refused", _M19A_REFUSED))

M19A_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the controls the page reports are the ones asked for",
    "the page wiped the volume before it measured anything",
) + tuple(label for _, table in _M19A_PROOFS for label, _, _ in table) + (
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m19a.html",
)

M19A_DOCUMENT = "/www/m19a.html?proofs=1"

M19A_READY = ("(() => { const M = globalThis.M19A || {}; const s = M.state; "
              "return (s === 'done' || s === 'aborted' || s === 'error') ? 1 : 0 })()")

READ_M19A = """(() => {
  const M = globalThis.M19A || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    cfg: M.cfg || {},
    wiped: Number(M.wiped === undefined ? -1 : M.wiped),
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    notes: (M.notes || []).map(String),
    seeded: one(P.seeded),
    writable: one(P.writable),
    base: one(P.base),
    persists: one(P.persists),
    refused: one(P.refused),
  }
})()"""

M19A_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "cfg": dict, "wiped": (int, float),
    "errors": list, "faults": list, "notes": list,
    "seeded": (dict, type(None)),
    "writable": (dict, type(None)),
    "base": (dict, type(None)),
    "persists": (dict, type(None)),
    "refused": (dict, type(None)),
}


def _m19a_labels(proof: str, *clauses: str) -> Tuple[str, ...]:
    """The LABELS for named clauses of one proof, looked up in that proof's own table.

    A control's `failed` set is spelled as clause keys here and resolved to labels through the
    table, so a renamed label cannot drift out of a control's declaration silently: an unknown key
    raises at import, which `audit()` runs before anything is driven.
    """
    table = dict(_M19A_PROOFS)[proof]
    byKey = {key: label for label, key, _ in table}
    out = []
    for clause in clauses:
        if clause not in byKey:
            raise RegistryError(
                "m19a proof %r has no clause %r; it has %s"
                % (proof, clause, ", ".join(sorted(byKey))))
        out.append(byKey[clause])
    return tuple(out)


#: THE PAGE'S OWN VERDICT GOES IN EVERY ONE OF THE THREE SETS BELOW, M19's precedent: that label
#: is `all five proofs passed`, so any control that turns one clause turns it too. `held_rest`
#: derives the intact set and raises nothing on its own, so a control that omitted this would be
#: scored as having broken something it claims not to touch.
_M19A_VERDICT = ("the page's own verdict is ok",)

#: `--negative no-seed`. The copy is skipped, so there is no session tree: clause 1 goes entirely,
#: four fifths of clause 2 goes with it, the copy's write bit has nothing to read, and clause 4
#: loses the four readings that need a tree. MEASURED, not predicted - see the control's `why`.
_NO_SEED_FAILS = (
    _m19a_labels("seeded", "ran", "destAgrees", "counts", "agrees", "chunksDerived",
                 "topLevel", "topLevelAreDirs", "entries", "identical")
    + _m19a_labels("writable", "created", "readsBack", "bytesBack", "deleted")
    + _m19a_labels("base", "writeBit")
    + _m19a_labels("persists", "whyNotFresh", "editSurvived", "restIntact", "secondCopyRefused")
    + _M19A_VERDICT
)

#: `--negative reseed-always`. CONSTRAINT 28'S CLAUSE AND NOTHING ELSE: the first boot is identical
#: (a fresh volume is seeded either way, and there is no destination to move aside yet), so clauses
#: 1, 2 and 3 are untouched and clause 5 holds because the gate still needs a read-write mount.
#: `restIntact` LEFT THIS SET WHEN THE SEED STOPPED COPYING THE BASE (D40's amendment), and dropping
#: it is a reading rather than a loosening. `BASE_IN_HOME` is empty, so the home holds none of the
#: base in BOTH worlds and "nothing else moved" has no "else" to be about. What this world costs a
#: reader is their OWN file, and `editSurvived` is the clause that carries it. `copiedNothing` STAYED,
#: because `www/m19a.html` gave it `!seed.dirs` — a seed that RAN still makes its staging root,
#: measured 2 against 0, where zero bytes and zero chunks are now true of a re-seeding boot too.
_RESEED_ALWAYS_FAILS = _m19a_labels(
    "persists", "noReseed", "whyNotFresh", "copiedNothing", "editSurvived",
) + _M19A_VERDICT

#: `--negative seed-moves-base`. ONE reading, and it is the only part of the base a seed can
#: actually damage - see `Control.SEED_MOVES_BASE` for why a writable base is not expressible.
_SEED_MOVES_BASE_FAILS = _m19a_labels("base", "mountpoint") + _M19A_VERDICT

#: What MULTIPLYING THE STABLE TERM BY THE DIRECTION must break: the tie clause, alone.
#:
#: THE ASCENDING LISTING IS IDENTICAL IN THIS WORLD — `dir` is +1 there, so `dir * byName` IS
#: `byName` — which is why `a header click sorted by that column` holds and why the clause names
#: BOTH directions. A comparator that only reverses correctly is not stable.
#:
#: AND THE DIRECTORIES STAY AT THE FRONT, which is what keeps this control apart from
#: `folders-last`: they are a tie group under a `type` sort, so this world reverses them AMONG
#: THEMSELVES and leaves them first. The order inside the group belongs to the tie clause.
_STABLE_SORT_OFF_FAILS = (
    "the names ascend inside each tie, both ways",
    "the page's own verdict is ok",
)

#: What INVERTING THE DIRECTORIES-FIRST TERM must break: the position clause, alone. The primary
#: key and the stable term are untouched, so every order reading above holds — the file rows are
#: in the same relative order and the names still ascend inside each tie.
_FOLDERS_LAST_FAILS = (
    "and the directories stay first in all three listings",
    "the page's own verdict is ok",
)

#: What PUTTING THE `lstat` BACK INSIDE `if (!isDir)` must break: the folder's DATE cell, and the
#: count that says the call happened. TWO, and the second is not redundant — a date cell could
#: also be empty because the stamp came back zero, which is a provider mount rather than a skipped
#: call, and `cellOf` draws the UNKNOWN mark for that. The pair is what tells them apart.
#:
#: `and the program's record agrees with the display list` HOLDS, deliberately: an unstatted row
#: reports `''` and draws nothing, so the two sides agree about a cell that is not there.
_NO_DIR_STAT_FAILS = (
    "and it has a Date cell with a real stamp in it",
    "the lstat was paid for every row, directories included",
    "the page's own verdict is ok",
)

#: What APPENDING A BUTTONLESS MOVE INSTEAD OF REPLACING THE TAIL ONE must break: the two numbers
#: the plan names, and the record count the program reads on the other side of them.
#:
#: `dropped:` IS NOT IN HERE AND CANNOT BE. The stream is 40 against a `WIN_EVENT_CAP` of 256, so
#: an appending ring does not lap and `dropped` is 0 in BOTH worlds — which is `docs/PLAN-SHELL.md`
#: §M19's own instruction and M17's reason from the other side. `and the stream stayed inside the
#: queue` is the clause that says the ring was never the limit, and it HOLDS here, which is what
#: makes `queued stood still` a reading of the coalescing rather than of the cap.
#:
#: AND THE LIGHT HALF HOLDS, ENTIRELY. A DRAINING program's records go straight to a parked reader,
#: so there is no tail to replace and this world delivers a hover exactly as the shipped one does —
#: which is why the page needs two windows at all, and which this control is the proof of.
#:
#: `and /proc publishes the same numbers` HOLDS: the grep patterns are built from the counters the
#: kernel just reported, so procfs agreeing with them is true whatever those counters say.
#:
#: MEASURED, Chrome 158 headless at dpr 2: `queued` 4 -> 44 (delta +40), `coalesced +0`,
#: `dropped +0`, `pending: 44`, and the program resuming after its hold read `hovers: 41` — the
#: forty samples plus the warm-up — against `1` with the replacement in place.
_NO_HOVER_COALESCE_FAILS = (
    "queued stood still",
    "and coalesced rose by the whole stream",
    "and the resumed program read ONE record",
    "the page's own verdict is ok",
)

#: What ARMING A BAND FROM A ROW must break: the DRAG half of the arbitration, alone.
#:
#: THE PRESS STILL SELECTS. `src/bin/files.mjs` takes the arbitration at the press and then falls
#: through to the selection branch either way, so `a press on a row replaced the selection with
#: it` holds and the clause above it is the only one that moves — which is the whole point of
#: reading each half as the thing the other must not have done.
#:
#: `and nothing was refused` HOLDS, and it is kept out of this tuple for that reason: no drag is
#: ATTEMPTED in this world, so nothing is refused and `account.bands` reaches 2 rather than 1,
#: which is why that clause asserts `>= 1` and not a total.
_BAND_FROM_ROW_FAILS = (
    "and then started a drag offering the row's own formats",
    "the page's own verdict is ok",
)


# M20 — a menu a process raises, and the six mutating verbs
#
# ALL FOUR CONTROLS ARRIVE THROUGH THE PAGE'S OWN QUERY STRING and none of them is a served-bytes
# fixture, which is the structural difference from M18's three and M19's fifth. Two are
# `src/bin/files.mjs`'s declared argv flags (`--menu-in-surface`, `--paste-clobbers`) and two are
# `src/wm/winhost.mjs`'s `hostControls` keys, which the page sets through the module's own
# `setHostControls`. So every world here is re-runnable from the command line with no source edit
# at all.
#
# THE PAGE REPORTS `controlsInForce` AND THE CHECK READS IT BACK, because the two host keys are
# MODULE state: a page that set three of five would leave the other two holding whatever the last
# page in this realm asked for, and a control a check believed was on and was not is a green run
# over an unmodified world.

#: How long the driver waits for www/m20.html to reach a terminal state.
#:
#: WHAT IS IN IT: a kernel boot, the shell, a nine-row fixture built by seven real programs, two
#: `files` processes, THIRTY driven gestures — eight of which wait only on a 600 ms `settle`
#: because a refused verb repaints nothing — and nineteen `ls`/`stat`/`wc`/`grep` processes run to
#: completion for the filesystem readings. MEASURED by `scripts/check.py --only m20` at 12.67 s
#: headless at dpr 2 on Chrome 158, for a run whose every clause holds. The margin is ~24x and
#: deliberately so: the one thing a smaller number buys is a BROKEN run on a slower machine.
M20_TIMEOUT = 300.0

#: (label, the page's boolean, the evidence keys a failure prints). Proof 1: the menu itself.
#:
#: FOUR READINGS OF ONE GESTURE AND THEY ARE FOUR CLAUSES — the KERNEL's raise count, the WINDOW's
#: open-menu row count, the HOST's conversion and the LABELS the shell drew. A clause resting on
#: the host's count alone would pass for a page that posted nothing to the kernel, and a clause
#: resting on the kernel's would pass for a menu no reader can see.
_M20_MENU = (
    # THE FIXTURE CLAUSES FIRST: every reading below is vacuous without the tree this page built
    # and a list that does not scroll — every rectangle it aims at is located at offset 0.
    ("the tree the proofs mutate is the fixture", "theTreeIsTheFixture", ("account",)),
    ("and the listing does not scroll", "theListDoesNotScroll", ("account",)),
    ("the right press carried the secondary button", "thePressCarriedTheSecondaryButton",
     ("rightPresses", "contextmenus")),
    ("and the browser's own menu was refused", "theBrowsersOwnMenuWasRefused",
     ("lastContextMenu",)),
    # THE UNIT ROUND TRIP, and the one thing on this page a ratio error would break silently:
    # `Surface.pointAt` out, `Surface.clientAt` back, with the program's own CSS-px reasoning in
    # between. M16's bill was twenty times the tolerance this clause allows.
    ("and the menu opened under the pointer that asked for it", "theMenuOpenedUnderThePointer",
     ("pointDelta", "lastMenu")),
    ("a win_menu reached the kernel", "aWinMenuReachedTheKernel", ("emptyMenu",)),
    ("and the kernel is holding the rows", "theKernelHeldTheMenu", ("emptyMenu",)),
    ("and a row menu is a second, different list", "theRowMenuIsADifferentList", ("rowMenu",)),
    ("the shell drew the rows the program published", "theShellDrewTheProgramsRows",
     ("emptyMenu", "rowMenu")),
    ("and the program names the same rows", "theProgramNamedTheSameRows", ("rowMenu", "account")),
    # WINDOWS 7'S OWN RULE FOR AN INAPPLICABLE COMMAND, and this project's for a caption button: a
    # live-looking row that silently does nothing is the defect. Both edges, because `disabled`
    # asserted on its own is satisfied by a menu whose Paste is disabled forever.
    ("Paste is disabled with an empty clipboard", "pasteIsDisabledWithAnEmptyClipboard",
     ("pasteBefore",)),
    ("and enabled once something is copied", "pasteIsEnabledOnceSomethingIsCopied", ("account",)),
    ("and no menu went unrendered", "everyMenuWasDrawn", ("rowMenu",)),
)

#: Proof 2: the geometry that makes the popup the SHELL's. Read as a RECTANGLE and not as a
#: screenshot — an inert popup and a working one are the same picture (constraint 40).
_M20_PAST = (
    ("there is a popup over the window", "thereIsAPopupOverTheWindow",
     ("popupBox", "anchorBody")),
    ("and it extends past the client area, downwards", "theMenuExtendsPastTheClientArea",
     ("popupBox", "anchorBody", "pastBody")),
    ("and the process drew no popup of its own", "theProcessDrewNoPopup",
     ("inSurfaceAt", "menuInSurface")),
)

#: Proof 3: the answer, both ways. THE ACTIVATION IS READ FOUR TIMES and the four are not one
#: clause: the index the shell reported, the index the kernel ACCEPTED, the verb the program ran,
#: and the filesystem — which is proof 4's.
_M20_ITEM = (
    ("every aim named the row it looks like", "everyAimNamedTheRowItLooksLike",
     ("aims", "menuIndex")),
    ("and the last report named the row and the list", "theReportNamedTheRowAndTheList",
     ("lastMenuReport", "menuIndex")),
    ("the kernel accepted every choice and threw none out", "theKernelAcceptedEveryChoice",
     ("end",)),
    ("and the shell and the host agree about how many", "theShellAndTheHostAgree", ("end",)),
    ("and the program ran the verbs those rows name", "theProgramRanTheVerbsInOrder",
     ("chosen", "verbs")),
    ("Esc dismissed the menu", "escDismissedTheMenu", ("dismissal",)),
    # THE GESTURE AND THE REPORT ARE TWO NUMBERS, which is the whole of `silent-dismiss`: the
    # shell counts the Esc either way and only the report stops arriving.
    ("and the dismissal was reported, down to the program", "theDismissalWasReported",
     ("dismissal",)),
    ("and the kernel let go of the menu with it", "theKernelClosedTheMenu", ("dismissal",)),
    ("and nothing was chosen by accident", "theDismissalRanNoVerb", ("account",)),
)

#: Proof 4: the verbs, ASSERTED ON THE FILESYSTEM. Every reading comes out of a separate process —
#: `ls`, `stat`, `wc`, `grep` — so none of them is the program's belief about its own call.
_M20_VERBS = (
    ("the created folder is in a fresh readdir", "theCreatedFolderIsInAFreshReaddir",
     ("before", "afterCreate")),
    ("and stat says it is a directory", "theCreatedFolderIsADirectory", ("after",)),
    ("and the end listing is exactly what the verbs left", "theEndListingIsWhatTheVerbsLeft",
     ("before", "after")),
    ("and the program named the folder it made", "theProgramNamedTheFolderItMade",
     ("account", "stem")),
    # THE INODE IS THE WHOLE OF THE RENAME CLAUSE. Equal names after the call are satisfied by a
    # copy-and-delete, which is a different operation with a different cost on a large file.
    ("the rename moved the inode", "theRenameMovedTheInode", ("before", "after")),
    ("and the old name is gone", "theOldNameIsGone", ("after",)),
    ("and the program named the rename", "theProgramNamedTheRename", ("account",)),
    ("the pasted bytes count the same as the source's", "theByteCountsAgree", ("after",)),
    ("and every line of both is the marker", "everyLineOfBothIsTheMarker", ("after",)),
    # THE COMPARISON'S OWN NEGATIVE CONTROL, inside the page: the same three readings over a file
    # whose bytes are NOT the marker's. A grep that matched everything would satisfy the clause
    # above over any two files at all.
    ("and the comparison fails on different bytes", "theComparisonFailsOnDifferentBytes",
     ("after",)),
    ("and the program calls it a copy and not a move", "theProgramNamedThePasteAsACopy",
     ("account",)),
    ("the delete removed the file it named", "theDeleteRemovedTheFile", ("after", "account")),
    ("and the refused delete left the folder and its child", "theRefusedDeleteLeftTheFolder",
     ("after",)),
)

#: Proof 5: EACH REFUSAL'S ERRNO, SEPARATELY. Four refusals, three with an errno and one WITHOUT —
#: and the fourth is what makes the other three mean anything, because a clause that merely
#: checked for a truthy `errno` would pass for a program that defaulted it. A single "it refused"
#: passes for a filesystem that refused for the wrong reason: M3's `truncate` answered ENOENT
#: where it owed EROFS, and only the per-call assertion caught it.
_M20_REFUSALS = (
    ("a rename onto an occupied name says EEXIST", "theOccupiedNameSaysEEXIST",
     ("writable", "refusalWhy")),
    ("and the field held what was typed before it was committed", "theFieldHeldWhatWasTyped",
     ("writable",)),
    ("and the refused rename left the row under its old name", "theRefusedRenameLeftTheRow",
     ("writable",)),
    # THE TWO EEXISTs ARRIVE FROM OPPOSITE SIDES: a copy opens with `O_CREAT | O_EXCL` and the
    # KERNEL answers, a rename has no such flag and the program's `lstat` is the only test. Same
    # errno, two mechanisms, and `paste-clobbers` removes exactly one of them.
    ("a paste onto a name the destination holds says EEXIST",
     "thePasteOntoAnOccupiedNameSaysEEXIST", ("writable", "refusalWhy")),
    ("and the refused paste landed nothing and left the bytes alone",
     "theRefusedPasteLandedNothing", ("writable",)),
    ("a non-empty folder says ENOTEMPTY", "theFullFolderSaysENOTEMPTY",
     ("writable", "refusalWhy")),
    ("a read-only mount says EROFS", "theReadOnlyMountSaysEROFS",
     ("readOnly", "readOnlyWhy", "readOnlyDir")),
    ("and it still raised a menu, so the refusal is the verb's", "theReadOnlyMountStillRaisedAMenu",
     ("readOnly", "readOnlyMenus")),
    ("and nothing landed on it", "theReadOnlyMountIsUnchanged", ("readOnly",)),
    # `'errno' in entry` AND NOT `entry.errno`: a falsy value and an absent key are the two
    # readings this clause exists to separate.
    ("the program's own refusal carries no errno at all", "theProgramsOwnRefusalHasNoErrno",
     ("writable", "refusalWhy")),
    ("and the header raised no menu", "theHeaderRaisedNoMenu", ("writable",)),
    ("and the set of refusals is exactly these four and one", "nothingElseWasRefused",
     ("writable", "readOnly")),
)

#: proof name -> its clause table, in the order the page runs them. Read by the body and by the
#: label inventory, so a clause added to one reaches the other.
_M20_PROOFS = (("menu", _M20_MENU), ("past", _M20_PAST), ("item", _M20_ITEM),
               ("verbs", _M20_VERBS), ("refusals", _M20_REFUSALS))

M20_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the page rendered at the ratio the run asked for",
    "the page was really driven",
    "the controls the page reports are the ones asked for",
) + tuple(label for _, table in _M20_PROOFS for label, _, _ in table) + (
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m20.html",
)

M20_DOCUMENT = "/www/m20.html?proofs=1"

M20_READY = ("(() => { const M = globalThis.M20 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M20 = """(() => {
  const M = globalThis.M20 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    notes: (M.notes || []).map(String),
    tree: M.tree || {},
    notDriven: (M.notDriven || []).map(String),
    short: String((M.run && M.run.short) || ''),
    menu: one(P.menu),
    past: one(P.past),
    item: one(P.item),
    verbs: one(P.verbs),
    refusals: one(P.refusals),
  }
})()"""

M20_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list, "notes": list, "tree": dict,
    "notDriven": list, "short": str,
    "menu": (dict, type(None)),
    "past": (dict, type(None)),
    "item": (dict, type(None)),
    "verbs": (dict, type(None)),
    "refusals": (dict, type(None)),
}

#: How many gestures www/m20.html asks for, asserted rather than counted loosely. TWENTY-EIGHT in
#: `drive` — 10 right presses, 8 popup-row clicks, 1 left click to aim the keyboard, 1 double
#: click into `sub`, 2 Backspace-runs clearing the rename field, 2 typed names, 2 Enters, 1 Esc and
#: 1 Backspace for Back — then TWO more in `driveReadOnly`, which is a second `files` process on
#: `/usr/share` and the only reason this page opens a second window.
M20_GESTURES = 30

#: And how many it asks for under `menu-in-surface`, where the drive declares its own stopping
#: point: the two right presses whose raise clauses that control turns, and the Esc between them.
#: A SEPARATE CONSTANT AND NOT A FLOOR, so the one world where this page stops early still says
#: exactly how far it got — a `>=` here would be green for a drive that died at gesture 4.
M20_GESTURES_IN_SURFACE = 3


#: What REMOVING THE `contextmenu` GUARD must break: the clause that reads `defaultPrevented` back
#: off the event, and nothing else.
#:
#: THE RECORD IS KEPT EITHER WAY, which is what makes this a reading of the REFUSAL rather than of
#: an absence. `WinHost` counts every right press in `contextmenus` whether or not it called
#: `preventDefault`, so this world reports `defaultPrevented: false` on a real event — an event
#: that never fired and a refusal that did not happen are not the same world.
#:
#: AND EVERYTHING ELSE HOLDS, including all five proofs' verbs: the guard is the browser's menu and
#: not the system's, so a `win_menu` still reaches the kernel, the shell still draws the popup and
#: every row of it is still clickable. That is the whole point of the clause being separate from
#: `a win_menu reached the kernel` — M16/R8's reported defect was a foreign menu over pixels a
#: process drew, which is this world, and it is invisible to a check that only counts raises.
_NO_MENU_GUARD_FAILS = (
    "and the browser's own menu was refused",
    "the page's own verdict is ok",
)

#: What SWALLOWING THE DISMISSAL REPORT must break: the report, at every layer below the gesture.
#:
#: TWO CLAUSES AND NOT ONE, and the second is the informative half. `theDismissalWasReported` is
#: the host, the kernel and the PROGRAM's own count — the program is parked in `poll` on the fd it
#: raised the menu on, so its count going to 0 is the window that never wakes. And
#: `theKernelClosedTheMenu` moves with it because the kernel never hears the gesture at all: it is
#: left holding seven rows it will validate the NEXT index against, which is the stale-menu case
#: `badItems` exists for.
#:
#: `Esc dismissed the menu` HOLDS, deliberately, and it is the clause that says the gesture really
#: happened: the SHELL closes its own popup and counts the dismissal page-side, and only the report
#: crossing into the kernel stops. The gap between those two numbers IS this control.
_SILENT_DISMISS_FAILS = (
    "and the dismissal was reported, down to the program",
    "and the kernel let go of the menu with it",
    "the page's own verdict is ok",
)

#: What a PROCESS DRAWING ITS OWN POPUP must break: proof 2 entirely, and the raise clauses of
#: proof 1 — which is the subset `docs/PLAN-SHELL.md` §M20 names.
#:
#: `overflow: hidden` ON `.window-body` IS THE WHOLE MECHANISM (`src/wm/aero.mjs`). A popup a
#: process paints into its surface is CLIPPED at the client edge, so `pastBody` reads 0 — and the
#: ANCHOR clause is what stops that zero being mistaken for a popup that happened to fit, because
#: in this world there is no popup element at all.
#:
#: AND THE RUN STOPS AFTER PROOF 2, WHICH THE PAGE DECLARES. A popup a process paints HAS NO HIT
#: TEST — `src/bin/files.mjs` draws it in `paint` and reads it in no press branch — so no row of it
#: can be picked, and every verb below is driven by picking one. The keyboard route is undrivable
#: too: `scripts/cdp.py`'s `KEYS` table has no virtual key code for `F2`, `Delete` or a bare
#: letter, so Ctrl+N/X/C/V and the two keysyms cannot be sent. Running the whole sequence in this
#: world turned EVERY clause on the page, and a control satisfied by any failure verifies nothing
#: (CLAUDE.md) — so `www/m20.html` reports proofs 3, 4 and 5 as `not driven` with the reason, and
#: the clauses of those three are listed here one by one rather than as "the rest".
#:
#: `the page was really driven` HOLDS, and that is not slack: this check asserts
#: `M20_GESTURES_IN_SURFACE` exactly in this world, so a drive that stopped anywhere else is red.
_MENU_IN_SURFACE_FAILS = (
    # Proof 1's raise clauses. The press itself holds — it is a real right press either way — and
    # so does the browser-menu refusal, which is the guard and not the raise.
    "and the menu opened under the pointer that asked for it",
    "a win_menu reached the kernel",
    "and the kernel is holding the rows",
    "and a row menu is a second, different list",
    "the shell drew the rows the program published",
    "and the program names the same rows",
    "Paste is disabled with an empty clipboard",
    "and enabled once something is copied",
    # Proof 2, entirely: there is no popup, so there is no rectangle and nothing past the body.
    "there is a popup over the window",
    "and it extends past the client area, downwards",
    "and the process drew no popup of its own",
    # Proofs 3, 4 and 5: NOT DRIVEN, declared by the page with the reason above.
    "every aim named the row it looks like",
    "and the last report named the row and the list",
    "the kernel accepted every choice and threw none out",
    "and the shell and the host agree about how many",
    "and the program ran the verbs those rows name",
    "Esc dismissed the menu",
    "and the dismissal was reported, down to the program",
    "and the kernel let go of the menu with it",
    "and nothing was chosen by accident",
    "the created folder is in a fresh readdir",
    "and stat says it is a directory",
    "and the end listing is exactly what the verbs left",
    "and the program named the folder it made",
    "the rename moved the inode",
    "and the old name is gone",
    "and the program named the rename",
    "the pasted bytes count the same as the source's",
    "and every line of both is the marker",
    "and the comparison fails on different bytes",
    "and the program calls it a copy and not a move",
    "the delete removed the file it named",
    "and the refused delete left the folder and its child",
    "a rename onto an occupied name says EEXIST",
    "and the field held what was typed before it was committed",
    "and the refused rename left the row under its old name",
    "a paste onto a name the destination holds says EEXIST",
    "and the refused paste landed nothing and left the bytes alone",
    "a non-empty folder says ENOTEMPTY",
    "a read-only mount says EROFS",
    "and it still raised a menu, so the refusal is the verb's",
    "and nothing landed on it",
    "the program's own refusal carries no errno at all",
    "and the header raised no menu",
    "and the set of refusals is exactly these four and one",
    "the page's own verdict is ok",
)

#: What LETTING A PASTE REPLACE AN OCCUPIED NAME must break: the KERNEL's EEXIST, what the refused
#: paste left behind, and the count that says the refusal set is exactly the one the run provoked.
#:
#: IT NEEDED A SECOND PASTE TO HAVE A WORLD AT ALL, which the page records where it drives one. The
#: control drops the move's destination pre-check and the copy's `O_EXCL`, so it only shows in a
#: paste onto a name the destination ALREADY holds — a paste back into the directory the file came
#: from is refused one branch earlier by `to === from`, with no errno at all.
#:
#: `and the program calls it a copy and not a move` HOLDS. `account.pasted[0]` is still the FIRST
#: paste and `pastes` is still 2, so the Copy-against-Cut reading is untouched — which is why that
#: clause carries the intent and `theRefusedPasteLandedNothing` carries how many landed.
#:
#: AND SO DOES `the pasted bytes count the same as the source's`: the clobbering paste writes the
#: same source over the same destination, so the bytes are right for the wrong reason. That is
#: exactly why `theRefusedPasteLandedNothing` reads `account.pasted.length` and not only the size.
_PASTE_CLOBBERS_FAILS = (
    "a paste onto a name the destination holds says EEXIST",
    "and the refused paste landed nothing and left the bytes alone",
    "and the set of refusals is exactly these four and one",
    "the page's own verdict is ok",
)


# m21 (§M21). THE RECYCLE BIN, F5, AND A `files` WINDOW THAT IS A DROP TARGET.
#
# FOUR DRIVEN PROOFS over five `files` windows, 26 gestures, and every byte figure out of `wc` and
# `grep` in separate processes. `docs/PLAN-SHELL.md` §M21 is the specification.
#
# ALL FOUR WORLDS ARE ARGV FLAGS ON `src/bin/files.mjs` and none is a served-bytes fixture or a
# page-side switch: the behaviours they remove live INSIDE the program, so a boot cfg could not
# reach them. `www/m21.html`'s `programFlags()` passes whatever the query string asked for to every
# `files` spawn, which is why one parameter reaches five processes.
#
# AND THE PAGE SETS THE HOST'S AND THE SURFACE'S CONTROLS TO NOTHING, EXPLICITLY. They are MODULE
# state, so a page that set none without saying so would be running under whatever the last page in
# this realm asked for — `controlsInForce` is read BACK for that reason, as M20's check does it.

#: How long the driver waits for www/m21.html to reach a terminal state.
#:
#: WHAT IS IN IT: a kernel boot, the shell, a four-directory fixture built by real programs, FIVE
#: `files` processes, 26 driven gestures — twelve of which are the four steps of three drags and
#: wait only on a 400 ms `settle`, because a press and a move owe no repaint — and every filesystem
#: reading taken through its own `ls`/`stat`/`wc`/`grep` process, run to completion.
#: MEASURED by `scripts/check.py --only m21` at 15.43 s headless at dpr 2 on Chrome 158, for a run
#: whose every clause holds, and at 15.00-15.45 s in each of the four control worlds. The margin is
#: ~23x and deliberately so: the one thing a smaller number buys is a BROKEN run on a slower
#: machine.
M21_TIMEOUT = 360.0

#: (label, the page's boolean, the evidence keys a failure prints). Proof 1: the Bin itself.
#:
#: THE FOUR CONDITIONS `bench/m21-bin/probe.mjs` FORCES ARE FOUR SEPARATE CLAUSES, because the
#: measurement's verdict — a reserved directory plus a sidecar is enough, and the Bin needs no inode
#: flag — holds only under them. The decisive one is the record being a SYMLINK: a symlink target is
#: one journal record and a journal record carries a CRC-32 (`src/fs/journal.mjs`), while an OPFS
#: blob carries none (`src/kernel/store.mjs`), so a sidecar held as file data is neither
#: integrity-checked nor inside `scripts/fsfuzz.py`'s three-second gate.
#:
#: CONDITION 3 — restore's FORCED order — is deliberately not a clause here. It is a claim about a
#: torn half-state, which only the probe can produce; what this proof asserts is the outcome that
#: order buys, and the probe is named for the order itself.
_M21_BIN = (
    # THE FIXTURE CLAUSES FIRST: every reading below is vacuous without the tree this page built
    # and a list that does not scroll — every rectangle it aims at is located at offset 0.
    ("the tree the proofs mutate is the fixture", "theTreeIsTheFixture", ("openingRows",)),
    ("and the listing does not scroll", "theListDoesNotScroll", ("openingRows",)),
    # AND THE BIN IS THE PROGRAM'S OWN. The page spells it `FILES_METRICS.binDirIn(HOME_DIR)` once
    # and reads `account.bin.dir` as the other half, so a drift is visible rather than being two
    # copies agreeing about the wrong directory.
    ("and the Bin is the directory the program names", "theBinIsWhereTheProgramSaysItIs",
     ("binDir",)),
    # M20'S OWN CONSTANTS, UNMOVED. A milestone that prepended a row to EVERY row menu would have
    # shifted `check_m20`'s `ROW_MENU_ROWS` and its Delete index under it, silently.
    ("and the row menu outside the Bin is still M20's", "theRowMenuOutsideTheBinIsUnchanged",
     ("menu",)),
    ("every deleted row went to the Bin and none was unlinked", "everyRowWentToTheBin",
     ("binned", "permanent", "deleted")),
    ("and the payload kept its own name, under the path it came from", "thePayloadKeptItsOwnName",
     ("binned",)),
    # THE BYTES, AND NOT A ROW THAT MOVED. `wc` and `grep` in separate processes, so none of these
    # is the program's belief about its own call.
    ("the original is gone from the directory it was in", "theOriginalIsGoneFromItsDirectory",
     ("fs",)),
    ("and the bytes are in the Bin, read by wc and grep", "theBytesAreInTheBin", ("fs",)),
    # THE COMPARISON'S OWN NEGATIVE CONTROL, INSIDE THE PAGE: the same payload read for the WRONG
    # text. A `grep -c` matching everything would satisfy the clause above over any two files.
    ("and that byte comparison is capable of failing", "theByteComparisonCanFail", ("fs",)),
    ("the origin record is a symbolic link", "theOriginRecordIsASymlink", ("fs",)),
    ("and the payload beside it is a regular file", "thePayloadIsARegularFile", ("fs",)),
    ("and the record names where the row came from", "theRecordNamesTheOrigin", ("rows",)),
    ("and a restored row is no longer one of the Bin's", "theRestoredRowIsNoLongerInTheBin",
     ("rows",)),
    # CONDITION 4: THE JOIN DIRECTION. A record among the rows is a row naming nothing a reader can
    # act on, and the INVERTED join is the world the probe scores as `invisible: 1,125` — bytes a
    # reader can neither see nor reclaim.
    ("the Bin's listing is the payloads and not the records", "theBinListsPayloadsAndNotRecords",
     ("binRows",)),
    ("and the program says it paid the origin lookup per row", "theBinSaysItPaidTheLookup",
     ("rows",)),
    ("and no record was stranded without its payload", "nothingWasStranded",
     ("strandedRecords",)),
    # THE RESTORE. Three readings and all three are owed: the program's own pair, the bytes back at
    # the origin path, and BOTH Bin paths gone — a restore that copied would leave the payload, and
    # one that moved the payload and left the record would leave a row the listing calls stranded.
    ("the program named the restore, row and destination", "theProgramNamedTheRestore",
     ("restored",)),
    ("and the bytes came home, byte for byte", "theBytesCameHome", ("fs",)),
    ("and the Bin held neither the payload nor the record afterwards",
     "theBinHeldNeitherRecordAfterwards", ("fs",)),
    ("and the Bin's window lost the row", "theBinsListingLostTheRow", ("afterRestore",)),
)

#: Proof 2: THE REFUSAL, AND ITS ERRNO SEPARATELY. A single "it refused" passes for a refusal for
#: the wrong reason — M3's `truncate` answered ENOENT where it owed EROFS.
#:
#: THE REFUSAL IS USERLAND'S AND THAT IS THE SUBJECT. `vfs.rename` has no `RENAME_NOREPLACE`: over
#: a plain file it refuses nothing and frees the occupant's inode in one journal record
#: (`bench/m21-bin/probe.mjs`), so `restoreOne`'s `lstat` is the only test and
#: `--restore-overwrites` is that test gone. WHICH IS WHY THE OCCUPANT'S BYTES ARE THEIR OWN
#: CLAUSE: "it refused" and "the reader's file is still there" are two facts, and the control
#: destroys the second.
_M21_REFUSE = (
    ("a restore onto an occupied origin says EEXIST", "theOccupiedRestoreSaysEEXIST",
     ("refusals",)),
    ("and the refusal names the path it would have written", "theRefusalNamesTheOriginPath",
     ("refusalWhy",)),
    ("and the occupant's own bytes are intact", "theOccupantsBytesAreIntact", ("fs",)),
    ("and the refused payload is still recoverable, record and all",
     "thePayloadIsStillRecoverable", ("fs",)),
    ("and the Bin kept the row", "theBinKeptTheRow", ("refusals",)),
    # WINDOWS 7'S OWN RULE FOR AN INAPPLICABLE COMMAND, read off the SHELL's button rather than the
    # program's flag, with the live row's `disabled === false` beside it so the clause cannot pass
    # for a menu in which every row is dead.
    ("a payload with no record gets a disabled Restore", "theOrphansRestoreIsDisabled",
     ("orphanAim", "liveAim")),
    ("and that payload's origin reads as nothing", "theOrphanHasNoOrigin", ("orphanAim",)),
    ("and Esc over that menu was reported to the program", "theOrphansMenuWasDismissed",
     ("dismissals",)),
    # THE PAIR THAT MAKES EITHER HALF MEAN ANYTHING: a run in which BOTH restores refused would
    # satisfy the errno clause with a Bin that does not work at all.
    ("one restore landed and one did not", "oneRestoreLandedAndOneDidNot",
     ("chosen", "restored")),
    ("and the set of refusals is exactly that one", "nothingElseWasRefused", ("refusals",)),
)

#: Proof 3: THE DRAG, BOTH HALVES AND IN BOTH DIRECTIONS.
#:
#: THE SHIPPED RULE DIVERGES FROM THE PLAN ROW'S WORDING, and the divergence is asserted rather
#: than reconciled: "Ctrl → COPY; otherwise MOVE iff the row is inside the session tree, else
#: COPY". The reason is the Bin — the kernel reports an effect for a drop that QUEUED and not one
#: that was COLLECTED (constraint 245), so a MOVE source cannot verify the collection and its
#: original goes TO THE BIN rather than to `unlink`. No Bin, no safe move. `www/m10.html` drags out
#: of `/usr/share` with no modifier and its committed clause asserts COPY, which is the same rule
#: seen from outside the session tree.
#:
#: SO THE OFFER AND THE ANSWER ARE TWO CLAUSES PER HALF. `effectsOffered` is this program's ASK and
#: `effects` is the kernel's ANSWER — only the kernel decides the second — so a clause on one alone
#: cannot tell a program that asked for a move from a kernel that granted one.
_M21_DRAG = (
    ("two windows on two directories are the fixture", "theTwoWindowsAreTheFixture", ("drops",)),
    # M10'S OWN READING, and the one that once explained five clauses about a receiver at once: what
    # decides where a release lands is the DOM hit test, so a source frame grown over the point
    # takes the drop itself.
    ("and every release landed on the target's canvas", "everyDropLandedOnTheTarget", ("drops",)),
    ("and every gesture began a kernel drag session", "everyGestureBeganAKernelSession",
     ("drops",)),
    ("and the kernel delivered every drop and lost none", "theKernelDeliveredEveryDrop",
     ("drops",)),
    ("and the target was entered with an offer before any drop", "theTargetWasEnteredWithAnOffer",
     ("enters", "dragOffers")),
    ("Ctrl held offered a COPY", "ctrlOfferedACopy", ("offered", "effects")),
    ("and the kernel answered COPY to the source", "theKernelAnsweredCopy",
     ("answered", "effects")),
    ("and the copy's source is still present", "theCopysSourceIsStillPresent", ("fs",)),
    ("and the copy landed in the target, byte for byte", "theCopyLandedInTheTarget", ("dropped",)),
    ("and the copy binned nothing", "theCopyBinnedNothing", ("binned", "movedOut")),
    ("a second drop onto a name the target holds says EEXIST", "theSecondDropSaysEEXIST",
     ("refusals",)),
    ("and that drop landed nothing", "theSecondDropLandedNothing", ("dropWhere", "dropsIn")),
    # BOTH CONJUNCTS, AND THE SECOND IS WHY THE PAGE REWRITES THE SOURCE MID-RUN: without it,
    # `--paste-clobbers` replaced the target's file with an identical copy and this clause stayed
    # green over the world it is named for.
    ("and the target's own copy survived it, while the source's bytes had changed",
     "theTargetsCopySurvivedTheSecondDrop", ("fs",)),
    ("a plain drag inside the session tree offered a MOVE", "thePlainDragOfferedAMove",
     ("offered", "effects")),
    ("and the kernel answered MOVE to the source", "theKernelAnsweredMove",
     ("answered", "effects")),
    ("and the move's source is gone", "theMovesSourceIsGone", ("fs",)),
    ("and the move landed in the target, byte for byte", "theMoveLandedInTheTarget", ("dropped",)),
    ("and the moved original is in the Bin rather than unlinked", "theMovedOriginalIsInTheBin",
     ("binned", "movedOut")),
    ("and it kept its origin record", "theMovedOriginalKeptItsRecord", ("fs",)),
    ("and the source window lost that row and no other", "theSourceWindowLostTheRow", ("drops",)),
)

#: Proof 4: F5. THE SELECTION IS READ AS NAMES AND NEVER AS INDICES, which is a clause rather than a
#: convenience: index order is what a mutation moves, so a page comparing indices across the re-list
#: would be asserting the defect.
#:
#: AND THE KEY IS SYNTHESISED, WHICH THE PAGE MEASURES RATHER THAN CLAIMS. `scripts/cdp.py`'s `KEYS`
#: table has no row for `F5` — the same gap M20 records for `F2` and `Delete` — so what goes unproven
#: here is the BINDING and not the verb, and the SELECTION the refresh survives was made with two
#: real clicks. `"F5": (116, "")` in that table is the one line that would close it.
_M21_REFRESH = (
    ("two rows are the fixture", "theTwoRowsAreTheFixture", ("before",)),
    ("and the directory really changed under the window", "theDirectoryChangedUnderTheWindow",
     ("mutation",)),
    ("and the window had not noticed", "theWindowShowedTheStaleRows", ("stale",)),
    ("two rows were selected by real input", "twoRowsWereSelectedByRealInput", ("selects",)),
    ("and the F5 was synthetic, which the page measures rather than claims",
     "theF5WasSynthesisedAndSaysSo", ("keys",)),
    ("and it reached the program as a keysym, which refreshed once",
     "theKeysymReachedTheProgram", ("keysyms", "refreshes", "refreshedMs")),
    ("the listing came back fresh", "theListingCameBackFresh", ("stale", "after")),
    # TWO CLAUSES AND NOT ONE OVER THE SET: a single clause would pass for a program that selected
    # nothing at all.
    ("and the row that survived is still selected, by name", "theSurvivorIsStillSelected",
     ("selectedNames", "refreshKept")),
    ("and the row that went is not", "theLostRowWasNotReselected",
     ("selectedNames", "refreshKept")),
    # AND NOTHING WAS RESURRECTED. A selection restored by INDEX would highlight whatever landed in
    # the slot, which here is a row the reader never touched.
    ("and the row that arrived was not selected in its place", "theNewRowIsNotSelected",
     ("selectedNames", "after")),
    ("and the refresh refused nothing", "theRefreshRefusedNothing", ("refusals",)),
)

#: proof name -> its clause table, in the order the page runs them. Read by the body and by the
#: label inventory, so a clause added to one reaches the other.
_M21_PROOFS = (("bin", _M21_BIN), ("refuse", _M21_REFUSE), ("drag", _M21_DRAG),
               ("refresh", _M21_REFRESH))

M21_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the page rendered at the ratio the run asked for",
    "the page was really driven",
    "the controls the page reports are the ones asked for",
) + tuple(label for _, table in _M21_PROOFS for label, _, _ in table) + (
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m21.html",
)

M21_DOCUMENT = "/www/m21.html?proofs=1"

M21_READY = ("(() => { const M = globalThis.M21 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M21 = """(() => {
  const M = globalThis.M21 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    notes: (M.notes || []).map(String),
    tree: M.tree || {},
    paths: M.paths || {},
    notDriven: (M.notDriven || []).map(String),
    bin: one(P.bin),
    refuse: one(P.refuse),
    drag: one(P.drag),
    refresh: one(P.refresh),
  }
})()"""

M21_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list, "notes": list, "tree": dict, "paths": dict,
    "notDriven": list,
    "bin": (dict, type(None)),
    "refuse": (dict, type(None)),
    "drag": (dict, type(None)),
    "refresh": (dict, type(None)),
}

#: How many gestures www/m21.html asks for, asserted as a CONSTANT rather than a floor. Six in the
#: deletes (three right presses, three popup clicks), six in the Bin (three right presses, two
#: popup clicks, one Esc), TWELVE in the drags — press, move, move, release, three times, because
#: `mouse_drag` passes no `modifiers` and a Ctrl-drag therefore cannot be one `drag` gesture — and
#: two selection clicks before the F5.
M21_GESTURES = 26

#: What DROPPING THE OCCUPIED-ORIGIN PRE-CHECK must break: proof 2's refusal, the occupant's bytes,
#: and the two counts that say the refusal happened at all.
#:
#: SEVEN CLAUSES, AND THE SET IS SCOPED RATHER THAN CONVENIENT. The refusal's errno and its message
#: go because there is no refusal; `theOccupantsBytesAreIntact` goes because the clobber is the
#: harm, and it is the clause that separates "it refused" from "the reader's file is still there";
#: `thePayloadIsStillRecoverable` and `theBinKeptTheRow` go because the restore CONSUMED a row that
#: should have stayed; and `oneRestoreLandedAndOneDidNot` plus `nothingElseWasRefused` go because
#: two landed and none was refused.
#:
#: PROOF 1 HOLDS ENTIRELY, which is what keeps this control about the pre-check rather than about
#: the Bin. That took one fixture decision in the page and it is recorded there: `theRecordNamesTheOrigin`
#: reads its `readlink` answer off a THIRD deleted row that no world restores, because the account is
#: the program's state at EXIT and a row this control restores is not there to be read.
_RESTORE_OVERWRITES_FAILS = (
    "a restore onto an occupied origin says EEXIST",
    "and the refusal names the path it would have written",
    "and the occupant's own bytes are intact",
    "and the refused payload is still recoverable, record and all",
    "and the Bin kept the row",
    "one restore landed and one did not",
    "and the set of refusals is exactly that one",
    "the page's own verdict is ok",
)

#: What IGNORING THE MODIFIER must break: the MOVE half of proof 3, alone.
#:
#: THE CTRL HALF HOLDS BY CONSTRUCTION, and that is the point of the pair: this world offers COPY
#: for every row, which is what the Ctrl drag asked for anyway. So the five clauses about the copy
#: are untouched and the six about the move go — the offer, the kernel's answer, the source that
#: should have gone, the Bin entry it should have gone to, that entry's record, and the row the
#: source window should have lost.
#:
#: `and the move landed in the target, byte for byte` HOLDS, deliberately. A COPY lands the same
#: bytes under the same name, so the DESTINATION is right in this world and only the SOURCE's fate
#: is wrong — which is exactly why the landing and the source are separate clauses.
_MOVE_FORCED_COPY_FAILS = (
    "a plain drag inside the session tree offered a MOVE",
    "and the kernel answered MOVE to the source",
    "and the move's source is gone",
    "and the moved original is in the Bin rather than unlinked",
    "and it kept its origin record",
    "and the source window lost that row and no other",
    "the page's own verdict is ok",
)

#: What SERVING THE ROWS ALREADY IN HAND must break: the CONTENT of the refresh, and the selection
#: arithmetic that depends on it.
#:
#: THE KEY STILL ARRIVES AND `refreshes` STILL RISES, which is this world's whole design and the
#: reason three clauses move rather than six: `theF5WasSynthesisedAndSaysSo` and
#: `theKeysymReachedTheProgram` are about the KEY reaching the program and are untouched, so a
#: refresh that counts and does not re-list is told apart from one that never happened. A control
#: that stopped the keysym would have turned both and separated nothing.
#:
#: AND THE SELECTION CLAUSES MOVE WITH THE CONTENT, which is not double-counting: `refreshKept` is
#: how many of the selected rows the re-read FOUND, and over a stale listing the row that is gone is
#: still in hand — so the survivor is not the only one selected and the lost row is still highlighted.
#: `theNewRowIsNotSelected` HOLDS, because a row this world never read cannot be selected by it.
_STALE_LISTING_FAILS = (
    "the listing came back fresh",
    "and the row that survived is still selected, by name",
    "and the row that went is not",
    "the page's own verdict is ok",
)

#: What LETTING A PASTE CLOBBER must break IN M21: the EEXIST a DROP owes, what that drop landed,
#: and the target's bytes.
#:
#: THE SAME FLAG, A SECOND GESTURE. `--paste-clobbers` drops the destination pre-check and the
#: copy's `O_EXCL`, and M20 reaches it through the Paste verb; M21 reaches it through `landOne`,
#: which is the ONE function a Paste and a DROP share. So this control scores the same program
#: behaviour from the other entry point, and that is why it is declared on both checks rather than
#: being re-named here.
_M21_PASTE_CLOBBERS_FAILS = (
    "a second drop onto a name the target holds says EEXIST",
    "and that drop landed nothing",
    "and the target's own copy survived it, while the source's bytes had changed",
    "the page's own verdict is ok",
)


# m22. The shell's remainder: the band, the pins, the tray, the save and the chord.
#
# FIVE PROOFS ACROSS TWO LOADS OF ONE DOCUMENT, which is R24's own shape rather than a convenience:
# a pin that survives a reload cannot be asserted in the load that made it. `www/m22.html?proofs=1`
# makes the pin with a real click and `location.replace`s to `&phase=2`; only load 2 reaches
# `state === 'done'`. `drive_gestures` drives both, which is why every gesture id is prefixed
# `p1-`/`p2-`: that function skips a `want` whose id equals the last one performed and the serial
# restarts at 1 in a new document, so two loads asking for `click-orb#1` would have the second
# silently dropped.
#
# THE CHORD IS Alt+` / Alt+Shift+` AND THE CHOICE WAS MEASURED, NOT PREFERRED.
# `bench/m22-switch/probe.py` scored 25 candidates in Chrome over CDP and Firefox over BiDi on five
# clauses; 14 are free and preventable in BOTH engines, and the pair taken is the only qualifying
# one whose reverse is not Ctrl-based. The MENU LABELS IT — a menu advertising an accelerator the
# system cannot receive is the live-looking-button defect — and Alt+Tab, which is in `BLOCKED`,
# must appear in no rendered label at all.
#
# THE THREE WORLDS ARE QUERY PARAMETERS ON THE SAME DOCUMENT, so each is re-runnable from the
# command line with no source edit: `band_clips=1` and `tray_outlives=1` are page-side, and
# `save_to_window_fd=1` travels on ONE editor's argv (`src/bin/editor.mjs`'s own declared flag),
# which is what scopes it to the bytes clauses and leaves the EROFS refusal standing in a second
# process that never saw the flag.

#: How long the driver waits for www/m22.html to reach a terminal state.
#:
#: WHAT IS IN IT: TWO kernel boots (one per load), two shells, a pin gesture through a real start
#: menu, three `editor` processes, a `winopen -n 2`, a desktop-width search for the band's overflow
#: window, a kill of the desktop process and of its heirs, and every filesystem reading taken
#: through its own `wc`/`grep`/`stat` process. MEASURED by `scripts/check.py --only m22` at 15.80 s
#: headless at dpr 2 on Chrome 158, and at 15.80-20.70 s in each of the three control worlds. The
#: margin is ~20x and deliberately so: the one thing a smaller number buys is a BROKEN run on a
#: slower machine.
M22_TIMEOUT = 420.0

#: (label, the page's boolean, the evidence keys a failure prints). Proof 1: the pin.
#:
#: THE RELOAD IS A CLAUSE AND NOT INFRASTRUCTURE. `window.__m22mark` cannot survive a navigation and
#: the epoch pins load 1's stash to THIS run, so a page that never navigated — or one reading a
#: previous run's stash — is red here rather than publishing a pin clause over the still-live first
#: shell.
_M22_PINS = (
    ("the page really navigated between the two loads", "thePageReallyReloaded", ("reloaded",)),
    ("and the subject was not pinned to begin with", "theSubjectWasNotPinnedToBeginWith",
     ("subject", "load1")),
    ("the pin was made by a real click on the row that asked for it", "theGestureLandedOnTheRow",
     ("load1",)),
    ("and the band took it before any reload", "theBandTookThePinImmediately", ("load1",)),
    # THE BYTES, OUT OF `wc` AND `grep` PROCESSES: the shell showing a button is not the file
    # holding a name, and R24 is about the second.
    ("and the pin file holds the list, read by wc and grep", "thePinFileHoldsTheList",
     ("load1", "path")),
    ("and it is a regular file", "thePinFileIsAFile", ("load1", "path")),
    ("the same bytes are there after the reload", "theFileSurvivedTheReload", ("load2",)),
    # TWO CLAUSES AND NOT ONE: a desktop that read the file and dropped the name satisfies the
    # first alone, which is `pinnable`'s own failure mode.
    ("and the button came back", "theButtonCameBack", ("load2",)),
    ("and its slot had no window of its own", "thePinnedSlotHadNoWindow", ("load2",)),
    ("and a real click on it launched the program", "thePinnedButtonLaunchedTheProgram",
     ("load2",)),
    ("and the running program merged into that button", "theRunningProgramMergedIntoThePin",
     ("load2",)),
)

#: Proof 2: THE SAVE. The defect retired is `src/bin/editor.mjs`'s "save and close" writing
#: `[saved]` to the WINDOW fd: a reader was told their edit was saved and it was not.
#:
#: SO THE BYTE CLAUSES AND THE DRAWING CLAUSES ARE SEPARATE, which is what makes
#: `--save-to-window-fd` a control and not a blanket failure: the dialog, the title, the cascade,
#: the screen and the program's own reported COUNT are identical in that world and only the file is
#: empty. Every byte figure here comes out of a `wc` or `grep` process that was not alive when the
#: write happened.
_M22_SAVE = (
    ("the operand opened the file and the title took its path", "theOperandOpenedTheFile",
     ("docPath", "opening", "account")),
    ("and real typing reached the document", "theRealKeyboardReachedTheDocument", ("account",)),
    # THE TWO CTRL CHORDS ARE SYNTHESISED AND THE PAGE SAYS WHICH IS WHICH: `scripts/cdp.py`'s
    # `KEYS` has no virtual key code for a Ctrl letter, the same gap M20 records for F2 and M21 for
    # F5. Claiming all of it was real is the alternative.
    ("and the synthesised keys are counted apart from the real ones",
     "theSyntheticKeysAreCountedApart", ("keys",)),
    ("ctrl-S put the document in the file, read by wc and grep", "theSaveWroteTheBytes",
     ("afterCtrlS", "want")),
    ("and the program's own readback agrees with the page's", "theProgramReportedWhatIsInTheFile",
     ("account", "want")),
    ("and the editor said so on screen", "theScreenReportedTheSave", ("afterCtrlS",)),
    ("ctrl-shift-S opened the Save As dialog", "theSaveAsDialogOpened", ("saveAs", "account")),
    ("and Save As wrote the other path, byte for byte", "theSaveAsWroteTheOtherPath",
     ("afterSaveAs", "asPath", "want")),
    ("and the close dialog named the new destination", "theCloseDialogNamedTheDestination",
     ("asked", "account")),
    # THE RETIRED DEFECT'S OWN GESTURE, with no synthesised key in the route: a real click on the X
    # and a real `y`.
    ("and the y that closed it saved the longer document", "theCloseSavedBeforeItClosed",
     ("afterClose", "account", "want")),
    ("and nothing went to the window fd instead", "nothingWasWrittenToTheWindowFdInstead",
     ("account",)),
    # THE REFUSAL'S ERRNO SEPARATELY FROM THE ABSENCE OF BYTES. A single "it did not save" passes
    # for a save that failed for the wrong reason — M3's `truncate` answered ENOENT where it owed
    # EROFS.
    ("a save onto a read-only mount says EROFS", "theReadOnlySaveSaysEROFS", ("ro",)),
    ("and it wrote nothing and went out the clean door", "theReadOnlySaveWroteNothing", ("ro",)),
    ("and that editor said EROFS on screen", "theReadOnlyEditorSaidSoOnScreen", ("ro",)),
)

#: Proof 3: THE SWITCH. The chord switches, and the menu labels the accelerator the dispatcher
#: really binds.
#:
#: THE TWO READINGS THAT TELL A DISPATCHER FROM A WINDOW HANDLER. `prevented` is NECESSARY AND NOT
#: SUFFICIENT — the terminal and the surface handlers both cancel any key that produces bytes, and
#: `bytesForKey` answers one byte for Alt+` because Alt is not Ctrl — so the clauses that
#: discriminate are the taken chord NOT reaching the program and the wrong physical key reaching it
#: INSTEAD. Without that pair, a dispatcher matching on neither field and switching on every
#: Alt-held keydown satisfies everything above.
#:
#: AND THE BINDING IS ON `code`. Firefox delivers Shift+Backquote as `key: '~'` and Chrome as
#: `key: '\`'` (`bench/m22-switch/probe.py`, both engines), so a `key`-matching dispatcher passes
#: every other clause here and silently misses Alt+Shift+` in the second engine — the shape of all
#: five Chrome-only bills CLAUDE.md records.
_M22_SWITCH = (
    ("there is more than one window to switch between",
     "thereIsMoreThanOneWindowToSwitchBetween", ("windows", "stackBefore")),
    ("the menu labels the forward chord, read off the DOM", "theMenuLabelsTheForwardChord",
     ("menuRows", "menuAccels")),
    ("and the reverse chord beside it", "theMenuLabelsTheReverseChord",
     ("menuRows", "menuAccels")),
    ("and every band button carries its own slot accelerator",
     "theButtonsCarryTheirSlotAccelerator", ("slotAccels", "table")),
    ("and no blocked chord is labelled anywhere", "noBlockedChordIsLabelledAnywhere",
     ("menuAccels", "slotAccels", "table")),
    ("the forward chord switched, in the direction the kernel's stack owed",
     "theForwardChordSwitched", ("sends", "stackBefore")),
    ("and the reverse chord went the other way", "theReverseChordWentTheOtherWay",
     ("sends", "stackBefore")),
    ("and the dispatcher cancelled every chord", "theChordsWerePrevented", ("sends",)),
    ("and a taken chord never reached the program", "theTakenChordsNeverReachedTheProgram",
     ("sends",)),
    ("the binding is on code and not on key, which Firefox's own key is the reading of",
     "theChordIsBoundToTheCodeAndNotTheKey", ("sends",)),
    ("and the wrong physical key switched nothing", "theWrongPhysicalKeyDoesNothing", ("sends",)),
    ("and reached the program instead", "theWrongPhysicalKeyReachedTheProgramInstead",
     ("sends",)),
    ("and a superset of the modifiers fired nothing", "aSupersetOfTheModifiersDoesNotFire",
     ("sends",)),
    ("Alt+1 selected the first band button", "theSlotChordSelectedTheFirstButton",
     ("sends", "chords")),
    ("and it is the chord the table publishes for slot 1", "theSlotChordIsTheOneTheTablePublishes",
     ("table", "chords")),
    ("and every chord was synthetic, which the page measures rather than claims",
     "theChordsWereSyntheticAndSaidSo", ("keys",)),
)

#: Proof 4: THE BAND. Every button is reachable past the 42 CSS px shrink floor.
#:
#: DRIVEN AND NOT PHOTOGRAPHED. A clipped button is in the DOM, has a non-zero rect and cannot be
#: clicked, so every reading is a driven gesture or a hit test (constraint 40).
#:
#: THE WHEEL'S AXIS IS A CLAUSE OF ITS OWN. A `deltaY` over a horizontal-only scroller moves it
#: 0 px in both engines, measured, so `aVerticalWheelMovesItNothing` is the positive control that
#: stops `aDrivenHorizontalWheelScrollsIt` being an assertion over whichever axis happened to work.
_M22_BAND = (
    # THE FIXTURE IS SEARCHED RATHER THAN ASSERTED: the window in which the band overflows AND
    # still holds one whole button is about ten pixels wide and moves with the tray's width.
    ("the band overflows and still holds a button", "theBandOverflowsAndStillHoldsAButton",
     ("search", "narrow")),
    ("and the shrink floor is the one the skin publishes", "theFloorIsTheOneTheSkinPublishes",
     ("minBtnW", "narrow")),
    ("and the band really is a scroller", "theBandIsAScroller", ("narrow",)),
    ("and the last button starts out of view", "theLastButtonStartsOutOfView",
     ("slots", "last", "narrow")),
    ("both chevrons are shown while it overflows, and the one with nowhere to go is disabled",
     "theChevronsAppearWithTheOverflow", ("narrow",)),
    ("a real chevron click scrolls it on", "aRealChevronClickScrollsItOn", ("afterNext",)),
    ("and another scrolls it back", "aRealChevronClickScrollsItBack",
     ("afterPrev", "afterNext")),
    ("and both went through the shell's own scroll", "theChevronsWentThroughTheShell",
     ("scrolls",)),
    ("a vertical wheel moves it nothing", "aVerticalWheelMovesItNothing", ("afterDeltaY",)),
    ("and a driven horizontal wheel scrolls it", "aDrivenHorizontalWheelScrollsIt",
     ("afterDeltaX",)),
    ("the last button is reachable at its own centre", "theLastButtonIsReachable",
     ("revealed", "last")),
    ("and a real click on it is taken by the shell", "aRealClickOnItIsTakenByTheShell",
     ("clicked",)),
    ("and the desktop went back to its full width", "theDesktopWasRestored", ("restored",)),
)

#: Proof 5: THE TRAY. The icon is withdrawn when its process DIES, asserted by KILLING it.
#:
#: THE WITHDRAWAL IS TWO READINGS AND BOTH ARE REGISTERED: the publisher's death, and the death of
#: the last holder of the window DESCRIPTION. They were one red clause and one green one while
#: teardown trusted the last close — see `WinMgr.reapPid` in `src/kernel/wins.mjs` for what closed
#: the gap, and `tray-outlives` for the world in which both go red again.
_M22_TRAY = (
    # A STATUS ICON AND NOT A PIN, which is the one way this row can be published wrong: `isTrayRow`
    # and `isPinnedRow` are exclusive over all 256 flag words and the bit between them is
    # `WITEM_MENU`, so a status icon carrying it is drawn in the BAND. A different picture rather
    # than an error.
    ("the tray drew every status icon and no more", "theTrayDrewEveryStatusIconAndNoMore",
     ("trayRows", "icons")),
    ("and the row is the desktop process's own", "theRowIsTheDesktopProcesses",
     ("before", "desk")),
    ("and a real click on it ran the verb", "aRealClickOnTheIconStartedTheProgram",
     ("clicked", "opened")),
    ("the kill withdrew the icon", "theIconWentWhenItsOwnProcessDied",
     ("after", "saidOfOwner", "wentMs")),
    ("and the kernel destroyed its windows too", "theKernelDestroyedItsWindowsToo",
     ("saidOfOwner",)),
    ("and it went when the last holder of the description died",
     "theIconWentWhenTheLastHolderDied", ("after", "icons", "heirs")),
    ("and the desktop's window went with its process", "theDesktopWindowWentWithTheProcess",
     ("frames", "desk")),
    # THE KILLS WERE AIMED. A clause reading only the empty tray passes for a page that ended
    # everything.
    ("and the windows the page opened are still there",
     "theProcessesThePageStartedAreStillRunning", ("strangers", "frames")),
)

#: proof name -> its clause table, in the order the page runs them. Read by the body and by the
#: label inventory, so a clause added to one reaches the other.
_M22_PROOFS = (("pins", _M22_PINS), ("save", _M22_SAVE), ("switch", _M22_SWITCH),
               ("band", _M22_BAND), ("tray", _M22_TRAY))

M22_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the page rendered at the ratio the run asked for",
    "the page was really driven",
    "the controls the page reports are the ones asked for",
) + tuple(label for _, table in _M22_PROOFS for label, _, _ in table) + (
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m22.html",
)

#: THE PAGE'S WHOLE-RUN VERDICT, which EVERY M22 world turns red and no control is NAMED for.
#:
#: `globalThis.M22.verdict` is `ok` only when all five proofs are, so a control that breaks one
#: clause breaks this too — in its world and in every other control's. Declared as failing rather
#: than held for the reason audit rule 14 and `score` need: `held` requires a label to HOLD, so a
#: verdict left in `held` would report every control as having broken something it never touched.
#:
#: IT IS NOT AN EXEMPTION. In the plain phase the verdict is a registered expectation that must
#: PASS, and `--prove-failure` inverts it like any other.
_M22_VERDICT = ("the page's own verdict is ok",)


def _m22_fails(subject: Tuple[str, ...]) -> Tuple[str, ...]:
    """A control's own subject, PLUS the page's whole-run verdict.

    WHICH CLAUSES A CONTROL IS NAMED FOR IS THE `subject` ARGUMENT AT EACH CALL SITE, and each
    control's `why` states it. This function adds `_M22_VERDICT` and nothing else, because the
    verdict is the one label no control can leave green and every control would otherwise have to
    restate.
    """
    return tuple(subject) + _M22_VERDICT


def _m22_held(subject: Tuple[str, ...]) -> Tuple[str, ...]:
    """Every M22 label a control does not turn red.

    DERIVED FROM THE INVENTORY, as `held_rest` is and for its reason: a hand-written `held` is a
    subset nobody has to extend, so a clause added to the page would be scored by no control.
    """
    return held_rest(M22_LABELS, _m22_fails(subject))


M22_DOCUMENT = "/www/m22.html?proofs=1"

M22_READY = ("(() => { const M = globalThis.M22 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M22 = """(() => {
  const M = globalThis.M22 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    notes: (M.notes || []).map(String),
    reload: M.reload || {},
    paths: M.paths || {},
    chords: M.chords || {},
    notDriven: (M.notDriven || []).map(String),
    pins: one(P.pins),
    save: one(P.save),
    switch: one(P.switch),
    band: one(P.band),
    tray: one(P.tray),
  }
})()"""

M22_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list, "notes": list,
    "reload": dict, "paths": dict, "chords": dict, "notDriven": list,
    "pins": (dict, type(None)),
    "save": (dict, type(None)),
    "switch": (dict, type(None)),
    "band": (dict, type(None)),
    "tray": (dict, type(None)),
}

#: How many gestures www/m22.html asks for ACROSS BOTH LOADS, asserted as a constant rather than a
#: floor for M20's and M21's reason: a `>=` would be green for a drive that died halfway, which is
#: the failure a control world is otherwise indistinguishable from.
#:
#: Four in load 1 — the orb, the typed filter, the right-click on the program row, and the pin row
#: in the popup that opened — and the rest in load 2: the pinned button, six in the save (the text,
#: the Save As name, Enter, the text after it, the X, the `y`), the read-only editor's X, two for the
#: switch proof's menu (the orb, Escape), five in the band (two chevrons, two wheels, the last
#: button) and the tray icon's click. None of M22's three worlds stops the drive early, so one
#: constant serves all four phases.
#:
#: It was 19 and the right-click is the twentieth (constraint 460). A pin used to be one gesture on
#: a flat `Pin <program>` row; it is now two, because the toggle is an action ON the program's row
#: and the program has to be right-clicked to offer it.
M22_GESTURES = 20

#: How many of those happen in LOAD 1: the orb, the typed filter, the right-click on the program
#: row, and the pin row in the popup it opened. Declared because `M22.gestureLog` is per DOCUMENT —
#: a navigation starts a new one — so the page's own count is the total less these four, and the
#: subtraction is written once rather than as a second constant.
M22_LOAD1_GESTURES = 4

#: What A SHELL THAT REMEMBERS ITS TRAY ROWS must break: BOTH readings of the withdrawal.
#:
#: TWO CLAUSES, AND NEITHER IS THE KERNEL'S. The cache is over the SHELL's rows, so the kernel's
#: `win-destroy` still arrives and `and the kernel destroyed its windows too` HOLDS — which is what
#: keeps this control about the withdrawal rather than about the kill. What it takes is the two
#: clauses that read the shell's own report: the icon does not go when the publisher dies, and it
#: does not go when the last holder of the description dies either, because a remembered row is
#: never derived again. That is the classic tray defect written at the one place it can live.
_TRAY_OUTLIVES_FAILS = (
    "the kill withdrew the icon",
    "and it went when the last holder of the description died",
)

#: What RESTORING `overflow: hidden` must break: the DRIVEN WHEEL, and the computed value that says
#: the control is in force.
#:
#: NOT REACHABILITY, AND THAT IS MEASURED RATHER THAN ASSUMED. `overflow: hidden` still permits a
#: PROGRAMMATIC `scrollLeft` in both engines, so the chevrons go on working, `revealSlot` goes on
#: revealing and `the last button is reachable` HOLDS. A control scoped to reachability would turn
#: nothing — which must be rescoped rather than reported (CLAUDE.md). `the band really is a
#: scroller` is the control's own applied-ness reading: it asserts the COMPUTED `overflow-x` and not
#: the flag, so the two agreeing is what makes this a world at all.
_BAND_CLIPS_FAILS = (
    "and the band really is a scroller",
    "and a driven horizontal wheel scrolls it",
)

#: What `editor --save-to-window-fd` must break: the FOUR byte clauses, and every drawing clause
#: must hold.
#:
#: THAT ASYMMETRY IS THE CONTROL'S WHOLE POINT, because it is exactly how the defect shipped. Under
#: it `commitSave` writes `[saved]` to the WINDOW fd and returns the document's length, so the
#: program still reports three saves of the right size, the title still follows the Save As, the
#: close dialog still names the destination, the cascade still runs and the screen still carries
#: `[saved N byte(s) to P]` — and the file is empty. Only a reading taken by a separate `wc`/`grep`
#: process, plus the defect's own counter, can tell the two apart.
#:
#: AND THE EROFS CLAUSES HOLD, because the flag is PER-PROCESS ARGV: `www/m22.html` arms it on the
#: editor that carries the bytes clauses and spawns the `/usr` one without it. A boot-wide switch
#: would have turned the refusal too and separated nothing.
_SAVE_TO_WINDOW_FD_FAILS = (
    "ctrl-S put the document in the file, read by wc and grep",
    "and Save As wrote the other path, byte for byte",
    "and the y that closed it saved the longer document",
    "and nothing went to the window fd instead",
)

# m23. The blit, its five errnos, and the file manager's views.
#
# FOUR OF THE FIVE WORLDS ARE QUERY PARAMETERS ON THE SAME DOCUMENT and the fifth is served bytes.
# `no_refusals`, `whole_payload` and `no_thumbs` travel on a PROGRAM'S argv — `m23blit`'s and
# `files`'s own declared flags — `no_payloads` is the page's wrapper around the renderer it built,
# and `blit-unvalidated` is a `repo_fixture` over `src/kernel/calls.mjs` because the kernel has no
# cfg key to reach `setBlitValidated` with. Each is re-runnable from the command line with no
# source edit.

#: How long the driver waits for www/m23.html to reach a terminal state.
#:
#: WHAT IS IN IT: one kernel boot, a desktop process, THREE runs of `m23blit` (the `--once` run
#: that describes the picture, the run whose pixels are read, and the `resultOf` of each), one
#: `files` process driven through five real gestures, a 16x16 PNG and a 16x16 `.rgba` decoded
#: INSIDE that process, and one `fetch` of the ground-truth file over HTTP. MEASURED by
#: `scripts/check.py --only m23` at 10.54 s headless at dpr 2 on Chrome 158 — where every thumbnail
#: payload is resampled rather than 1:1 — and at 10.37-10.54 s in each of the five control worlds.
#: The margin is ~40x and deliberately so: the one thing a smaller number buys is a BROKEN run on a
#: slower machine.
M23_TIMEOUT = 420.0

#: (label, the page's boolean, the evidence keys a failure prints). Proof 1: the blit draws.
#:
#: THE PIXELS ARE READ BACK OUT OF THE CANVAS AND THE DESTINATION IS THE OP'S. A blit that drew and
#: one that did not are the same picture on a surface nobody sampled, and a page that restated
#: "where the payload is and what colour it should be" would assert the wrong pixel the first time
#: `thumbFit` changed — so both the destination and the clear colour come off ops the page tapped.
_M23_BLIT = (
    ("a known bitmap drew every colour it was asked for",
     "theKnownBitmapDrewEveryColourItAskedFor", ("samples",)),
    # CONSTRAINT 224 AS A CLAUSE OF ITS OWN. `pixelColor` and `cssColor` differ only in the alpha
    # field, so an assertion that held for both could not tell them apart.
    ("and the read is a byte alpha and not a CSS fraction",
     "theReadIsAByteAlphaAndNotACssFraction", ("samples",)),
    ("and the extent is the payload's own, so nothing was scaled",
     "theExtentIsThePayloadsOwn", ("outside",)),
    # THE ONE READING THAT TELLS A RENDERER THAT COMPOSITES FROM ONE THAT OVERWRITES, which is why
    # a blit goes through `drawImage` and never `putImageData`.
    ("and the translucent payload composited over its ground",
     "theTranslucentPayloadComposited", ("over",)),
    ("and the renderer counted two backed blits", "theRendererCountedTwoBackedBlits",
     ("surfaceAfter",)),
    # THE TRANSPORT, SEPARATELY FROM THE PICTURE: an empty payload map and no map are the same
    # screen, and `blitsUnbacked` plus this clause are the only readings that tell them apart.
    ("and both payloads rode the batch", "thePayloadsRodeTheBatch", ("payloads",)),
    ("and the op carried the destination and a signed fd",
     "theOpCarriedTheDestinationAndASignedFd", ("blits", "pattern")),
    ("and the clear colour came off an op the page saw", "theClearColourCameOffTheOpToo",
     ("clear", "pattern")),
    # AN ACCOUNT ARRIVES ON A PROCESS'S DEATH AND A WINDOW DIES WITH ITS PROCESS (constraint 14,
    # `WinMgr.reapPid`), so one run cannot hand the page both the points to read and the pixels at
    # them. This clause is what says the `--once` run described the run that was sampled.
    ("and the two runs drew the same picture", "theTwoRunsDrewTheSamePicture",
     ("account", "pattern")),
)

#: Proof 2: THE REFUSAL PATH. Six attempts, five distinct errnos, each its own expectation.
#:
#: ONE EXPECTATION PER REFUSAL, because a single "it refused" passes for a refusal for the wrong
#: reason — M3's `truncate` answered ENOENT where it owed EROFS and only the per-call assertion
#: caught it (CLAUDE.md). The two EBADF rows are two ways to name no fd, which is why six attempts
#: owe five errnos and not six.
_M23_REFUSE = (
    ("no such fd is EBADF", "noSuchFdIsEBADF", ("rows",)),
    ("and a negative fd is EBADF", "aNegativeFdIsEBADF", ("rows",)),
    ("an fd on a file is EINVAL", "anFdOnAFileIsEINVAL", ("rows",)),
    ("an object that never offered a bitmap is ENOTSUP",
     "anObjectThatNeverOfferedABitmapIsENOTSUP", ("rows",)),
    ("offered and never written is ENOENT", "offeredAndNeverWrittenIsENOENT", ("rows",)),
    ("a payload whose bytes contradict its own header is EBADMSG", "aTornPayloadIsEBADMSG",
     ("rows", "wholeBatch")),
    ("and the six attempts answered five distinct errnos",
     "theSixAttemptsAnsweredFiveDistinctErrnos", ("rows",)),
    # THE BATCH IS REFUSED WHOLE, read as FIVE POINTS of the fill's own rectangle: a fill that
    # landed and was covered by nothing is a rectangle, not a pixel.
    ("and the good fill in a bad batch was never drawn", "theGoodFillInABadBatchWasNeverDrawn",
     ("refusedPixels", "wholeBatch")),
    ("and the refused batches never reached the page", "theRefusedBatchesNeverReachedThePage",
     ("batchesSeen", "batchesSent")),
)

#: Proof 3: THE FILE MANAGER. R26 through R31, read back out of the display list the page replayed.
#:
#: THE THUMBNAIL CLAUSES ARE THE POINT OF THE BLIT, and they are the ones a ratio enters through:
#: a payload is produced at `cell * dpr` DEVICE px, so a clause right at dpr 1 and wrong by the
#: ratio everywhere else is the shape of defect that cost M11, M12 and M16 a milestone each
#: (constraint 264). The extent is recomputed from the program's own exported `thumbFit`.
_M23_SHELL = (
    # `viewFrom` AND THE OPENING FRAME'S LABEL, because an account is a reading AT EXIT and this
    # run steps the mode half way through. The first clause this page shipped read `account.view`
    # and was red against a run that had done everything right.
    ("the window opened in the mode argv named", "theWindowOpenedInTheModeArgvNamed",
     ("account", "opened")),
    ("and the account describes one row of the view table",
     "theAccountDescribesOneRowOfTheViewTable", ("account", "client")),
    ("and the mode's own strip was drawn", "theModesOwnStripWasDrawn", ("opened",)),
    ("and a real ctrl-wheel stepped the mode", "aRealCtrlWheelSteppedTheMode",
     ("account", "switched")),
    # THE STRIP'S TWO HALVES ARE DECLARED INVERSES, so this is the clause that says a reader
    # pressing a word reaches that word.
    ("every segment was drawn where the hit test looks",
     "everySegmentWasDrawnWhereTheHitTestLooks", ("crumbs",)),
    ("and a real click on one navigated", "aRealClickOnASegmentNavigated",
     ("account", "navigated")),
    ("a real click selected the cell the geometry names",
     "aRealClickSelectedTheCellTheGeometryNames", ("selected",)),
    # THE SEARCH IS READ OUT OF THE DISPLAY LIST AND NOT OUT OF THE ACCOUNT: the query is cleared
    # by the navigation that follows it, so the strip's own sentence is the only reading taken at
    # the moment a reader could have read it.
    ("the strip reported what the search looked at", "theStripReportedWhatTheSearchLookedAt",
     ("searchSaid", "searched")),
    ("and real keys filtered the list the reader can see",
     "realKeysFilteredTheListTheReaderCanSee", ("account", "searched")),
    # M26. THE SEPARATOR BETWEEN TRAIL SEGMENTS IS A `/`, AND THE BAND IS READ IN ORDER.
    #
    # It was two `DL_FILL_RECT`s running upper-LEFT to lower-RIGHT - a BACKSLASH, which the owner
    # reported as `/ \ usr \ bin`, under a comment claiming a chevron. No font was involved, so
    # this is a drawing defect and not a rendering one. The expected band is DERIVED from
    # `crumbSegments` on the page, and the ROOT SEGMENT'S OWN LABEL IS ALSO `/` - hence an ordered
    # comparison rather than a count, which would pass for a trail with nothing between the names.
    ("the separator between trail segments is a slash",
     "theSeparatorBetweenSegmentsIsASlash", ("crumbBand", "wantBand", "crumbs")),
    ("and the trail carries no backslash", "theTrailCarriesNoBackslash", ("crumbBand",)),
    # R26's FALLBACK AS ARITHMETIC: `drewPictures + drewIcons === shownRows`, so a blank cell is a
    # different number and not a missing one. It HOLDS under `no-thumbs`, which is the whole
    # difference between a fallback and a blank cell.
    ("every row drew a picture or its type icon", "everyRowDrewAPictureOrItsTypeIcon",
     ("account",)),
    ("and the process decoded the pictures", "theProcessDecodedThePictures", ("account",)),
    ("and every payload was released on exit", "everyPayloadWasReleasedOnExit", ("account",)),
    ("and every payload is the extent thumbFit names", "everyPayloadIsTheExtentThumbFitNames",
     ("account", "groundTruth")),
    # `sampled` RIDES BOTH PIXEL CLAUSES because the sample set is taken at MORE THAN ONE READING
    # and the failure is otherwise mute about which: a blit exists only for a row the window drew,
    # so a listing that gained a directory can push a picture past the clip and empty a floor. One
    # row per reading says which one was short - see www/m23.html's sampler header.
    ("and the drawn pixels are the payload's own", "theDrawnPixelsAreThePayloadsOwn",
     ("thumbPixels", "sampled")),
    # FOUR ENCODINGS AND ONE RAW PAYLOAD, all against the bytes `/usr/share/logo.rgba` holds —
    # which the provider mount serves, so the page is not comparing two copies of an image.
    # TWO CLAUSES AND NOT ONE, because `logo.jpg` is lossy by construction: the delta clause bounds
    # every sample and the exactness clause holds the four lossless encodings to equality, so
    # neither tolerates what the other asserts.
    ("and the payload is the file's own pixels", "thePayloadIsTheFilesOwnPixels",
     ("payloadVsFile", "worstPayloadDelta", "sampled")),
    ("and the lossless ones are exact", "andTheLosslessOnesAreExact",
     ("exactPayloadSamples", "payloadVsFile")),
)

#: proof name -> its clause table, in the order the page runs them. Read by the body and by the
#: label inventory, so a clause added to one reaches the other.
_M23_PROOFS = (("blit", _M23_BLIT), ("refuse", _M23_REFUSE), ("shell", _M23_SHELL))

M23_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the page rendered at the ratio the run asked for",
    "the page was really driven",
    "the controls the page reports are the ones asked for",
    "the ground truth is the file the mount serves",
) + tuple(label for _, table in _M23_PROOFS for label, _, _ in table) + (
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m23.html",
)

#: THE PAGE'S WHOLE-RUN VERDICT, which EVERY M23 world turns red and no control is NAMED for.
#:
#: M22's `_M22_VERDICT`, for its reason: `globalThis.M23.verdict` is `ok` only when all three
#: proofs are, so a control that breaks one clause breaks this too — in its world and in every
#: other control's. Declared as failing rather than held because `held` requires a label to HOLD,
#: and a verdict left there would report every control as having broken something it never touched.
#:
#: IT IS NOT AN EXEMPTION. In the plain phase it is a registered expectation that must PASS, and
#: `--prove-failure` inverts it like any other.
_M23_VERDICT = ("the page's own verdict is ok",)


def _m23_fails(subject: Tuple[str, ...]) -> Tuple[str, ...]:
    """A control's own subject, PLUS the page's whole-run verdict.

    WHICH CLAUSES A CONTROL IS NAMED FOR IS THE `subject` ARGUMENT AT EACH CALL SITE, and each
    control's `why` states it. This adds `_M23_VERDICT` and nothing else.
    """
    return tuple(subject) + _M23_VERDICT


def _m23_held(subject: Tuple[str, ...]) -> Tuple[str, ...]:
    """Every M23 label a control does not turn red, DERIVED from the inventory.

    `held_rest`'s reason: a hand-written `held` is a subset nobody has to extend, so a clause added
    to the page would be scored by no control.
    """
    return held_rest(M23_LABELS, _m23_fails(subject))


M23_DOCUMENT = "/www/m23.html?proofs=1"

M23_READY = ("(() => { const M = globalThis.M23 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M23 = """(() => {
  const M = globalThis.M23 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    notes: (M.notes || []).map(String),
    groundTruth: M.groundTruth || {},
    notDriven: (M.notDriven || []).map(String),
    blit: one(P.blit),
    refuse: one(P.refuse),
    shell: one(P.shell),
  }
})()"""

M23_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list, "notes": list,
    "groundTruth": dict, "notDriven": list,
    "blit": (dict, type(None)),
    "refuse": (dict, type(None)),
    "shell": (dict, type(None)),
}

#: How many gestures www/m23.html asks for, asserted as a CONSTANT rather than a floor for M20's,
#: M21's and M22's reason: a `>=` would be green for a drive that died halfway, which is the
#: failure a control world is otherwise indistinguishable from.
#:
#: FIVE, all in the file-manager proof and all REAL input: the click into the first cell, the click
#: into the search field, the typed query, the Ctrl+wheel that steps the mode, and the click on a
#: breadcrumb segment. None of M23's five worlds stops the drive early — `no_refusals` and
#: `whole_payload` move `m23blit`'s calls, which ask for nothing — so one constant serves all six
#: phases.
M23_GESTURES = 5

#: What `/src/share/logo.rgba` is, as the page's own `decodeBitmap` reads it off the wire. The
#: ground truth every thumbnail pixel clause rests on, so a 404 or a short file must be a RED
#: CLAUSE rather than a silently skipped comparison: `proofShell` goes on without it and
#: `payloadVsFile` is then empty, which `thePayloadIsTheFilesOwnPixels` would report as a length
#: failure with no reason attached.
M23_LOGO = {"w": 16, "h": 16, "bytes": 1032}

#: What DROPPING THE BLIT PAYLOAD MAP must break: every clause that reads a PIXEL a payload put
#: there, and the renderer's own backed-blit count.
#:
#: AND EVERY ERRNO CLAUSE MUST HOLD, which is the asymmetry that makes this world worth running:
#: the refusals are the KERNEL's and this world is the RENDERER's, so a page that confused the two
#: would be reported here rather than passing. `theExtentIsThePayloadsOwn` holds too — one pixel
#: past a payload that drew nothing is still the clear colour — and so does
#: `thePayloadsRodeTheBatch`, because the map reaches the page and the wrapper drops it one layer
#: below. Those two holding is what says this control is the renderer's and not the transport's.
#: THE CLAUSES, in the order `bench/m24-dpkg/program.mjs` reports them. Twelve of these depend on
#: the install having happened and are named again in `_M24_NO_INSTALL_FAILS`; the rest hold in
#: both worlds and are what stops the control being satisfied by any failure.
_M24_CLAUSES = (
    "the session tree is writable, so there is somewhere to install",
    "the .deb is on the read-only base",
    "and it is NOT executable, because a package is not a program",
    "`hello` CANNOT be run before it is installed",
    "dpkg install succeeds",
    "and THEN `hello` runs, by name, off PATH",
    "and it receives its arguments",
    "the installed program is on disk with the mode the PACKAGE declared",
    "and its .desktop entry landed too",
    "the installed .desktop entry is readable where the MENU looks for it",
    "and it parses as a launchable Application",
    "and the row it would publish names the program that was installed",
    "a NoDisplay entry parses but is marked not to be shown",
    "an entry that is not an Application is refused, saying which Type it was",
    "and a file with no [Desktop Entry] group is refused",
    "dpkg list reports it, with its version",
    "dpkg files names every path it put down",
    "installing it twice upgrades rather than recording it twice",
    "dpkg remove succeeds",
    "and the file is gone from disk",
    "and `hello` cannot be run any more",
    "and the database no longer lists it",
    "installing something that is not a package is refused, naming the format's own code",
    "installing a file that is not there is refused ENOENT",
    "an unknown verb is refused and never defaulted",
    "removing a package that is not installed is refused by name",
    "a shell starts in the user's home, not the root of the filesystem",
    "and $HOME agrees with it",
    "and a bare `cd` returns there from anywhere",
)

#: WHAT `--negative no-install` MOVES, and it is a NAMED SUBSET rather than "some clauses".
_M24_NO_INSTALL_FAILS = (
    "dpkg install succeeds",
    "and THEN `hello` runs, by name, off PATH",
    "and it receives its arguments",
    "the installed program is on disk with the mode the PACKAGE declared",
    "and its .desktop entry landed too",
    "the installed .desktop entry is readable where the MENU looks for it",
    "and it parses as a launchable Application",
    "and the row it would publish names the program that was installed",
    "dpkg list reports it, with its version",
    "dpkg files names every path it put down",
    "installing it twice upgrades rather than recording it twice",
    "dpkg remove succeeds",
    # AND THE PAGE'S OWN VERDICT, which the registry gate is what caught: the page reports `ok`
    # only when EVERY clause is green, so a world that turns twelve of them necessarily turns the
    # verdict too. Declaring it held made the gate say so — "m24 recorded 'the page's own verdict
    # is ok' and it FAILED under this control, which the control claims not to touch" — and a
    # control whose declaration disagrees with its run has not been shown capable of failing.
    "the page's own verdict is ok",
)

M24_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the page wiped the volume before it measured anything",
    "the control the page reports is the one asked for",
) + _M24_CLAUSES + (
    "the page's own verdict is ok",
)
# NO `document COOP` / `document COEP` / `served ...` ROWS. Several checks declare those and emit
# them from their own bodies; this one does not assert them, and the declared inventory must match
# what the body asserts rather than the reverse — `audit()` is what said so: "recorded 36, declared
# 39. The check stopped asserting most of what it claims, so neither a pass nor a fail from it
# means anything." The isolation requirement is carried instead by `requires_isolation=True` and by
# the `no-isolation` control, which takes the whole check away rather than one header at a time.

_NO_PAYLOADS_FAILS = (
    "a known bitmap drew every colour it was asked for",
    "and the read is a byte alpha and not a CSS fraction",
    "and the translucent payload composited over its ground",
    "and the renderer counted two backed blits",
    "and the drawn pixels are the payload's own",
)

#: What MAKING NONE OF THE SIX BAD CALLS must break: the six errnos, their distinctness, and the
#: whole-batch clause that rides the sixth attempt's fd.
#:
#: THIS IS THE CONTROL THAT SAYS THE ERRNO CLAUSES ARE COUPLED TO THOSE CALLS. An assertion over a
#: constant still inverts and still fires (CLAUDE.md), so `--prove-failure` cannot answer "is this
#: reading the kernel's refusals?" — only a world where the calls are not made can.
#: `theRefusedBatchesNeverReachedThePage` HOLDS: with no refusal attempted, the page still sees
#: exactly the two batches the program sent, which is the same number for the opposite reason and
#: is why that clause is not this control's.
_NO_REFUSALS_FAILS = (
    "no such fd is EBADF",
    "and a negative fd is EBADF",
    "an fd on a file is EINVAL",
    "an object that never offered a bitmap is ENOTSUP",
    "offered and never written is ENOENT",
    "a payload whose bytes contradict its own header is EBADMSG",
    "and the six attempts answered five distinct errnos",
    "and the good fill in a bad batch was never drawn",
)

#: What WRITING A WHOLE BITMAP WHERE THE TORN ONE GOES must break: the EBADMSG clause and the two
#: readings of the batch it rode, plus the renderer's blit count, which rises because a third blit
#: now draws.
#:
#: `theSixAttemptsAnsweredFiveDistinctErrnos` HOLDS AND THAT IS MEASURED RATHER THAN ASSUMED. The
#: sixth attempt answers `0` instead of `EBADMSG`, so the six rows still carry five distinct
#: answers — the clause counts distinctness and not which five. A control scoped to it would turn
#: nothing.
_WHOLE_PAYLOAD_FAILS = (
    "and the renderer counted two backed blits",
    "a payload whose bytes contradict its own header is EBADMSG",
    "and the good fill in a bad batch was never drawn",
    "and the refused batches never reached the page",
)

#: What `files --no-thumbs` must break: every clause about a decode, a payload or a drawn picture.
#:
#: AND R26's FALLBACK MUST HOLD. `every row drew a picture or its type icon` is the one clause this
#: world leaves green, and it is the whole difference between a fallback and a blank cell: a row
#: with no picture keeps the icon it would have had, so `drewPictures + drewIcons === shownRows`
#: either way. A control that turned it too would be a control about `files` drawing nothing.
_NO_THUMBS_FAILS = (
    "and the process decoded the pictures",
    "and every payload was released on exit",
    "and every payload is the extent thumbFit names",
    "and the drawn pixels are the payload's own",
    "and the payload is the file's own pixels",
    "and the lossless ones are exact",
)

#: `src/kernel/calls.mjs`'s own module-level switch, verbatim, and the same line with validation
#: off. The fixture asserts this needle occurs exactly once before it writes anything.
_BLIT_VALIDATED = "let blitValidated = true;"
_BLIT_UNVALIDATED = "let blitValidated = false;"


def _m23_blit_unvalidated(source: pathlib.Path) -> pathlib.Path:
    """`win_draw` FORWARDS a payload `decodeBitmap` refuses instead of answering -EBADMSG.

    THE SERVED BYTES AND NOT A BOOT CFG KEY, because there is no key: `setBlitValidated` is
    exported from `src/kernel/calls.mjs` and nothing calls it — `src/kernel/kernel.mjs` reads no
    `cfg.blitUnvalidated`, where every other bench-gated hook lives. Patching the module's own
    initial value is the same world the exported setter would build, reached through the one lever
    a check owns over a file it does not.
    """
    return _patch_tree(source, "src/kernel/calls.mjs", _BLIT_VALIDATED, _BLIT_UNVALIDATED)


#: What THE KERNEL SKIPPING `decodeBitmap` must break, and only this.
#:
#: SCOPED TO THE BYTES, which is `setBlitValidated`'s own docstring and what makes this a control
#: about validation alone: the fd is still resolved and the format still fetched, so EBADF, EINVAL,
#: ENOTSUP and ENOENT are UNMOVED, and the well-formed blit still draws every colour it asked for —
#: `a known bitmap drew every colour it was asked for` HOLDS. That asymmetry is the whole reading.
#:
#: FOUR CLAUSES, MEASURED. The EBADMSG attempt is answered 0, so its clause dies; the fill that
#: rode that batch is now DRAWN, so the whole-batch clause dies; the page sees three batches where
#: two were sent as refusals, so the never-reached clause dies; and the renderer meets a payload
#: its own `decodeBitmap` refuses and counts it UNBACKED, so the backed-blit count dies. The
#: renderer's second refusal is the second line of the same argument and must not be the first,
#: which is exactly what that last clause reads.
_BLIT_UNVALIDATED_FAILS = (
    "and the renderer counted two backed blits",
    "a payload whose bytes contradict its own header is EBADMSG",
    "and the good fill in a bad batch was never drawn",
    "and the refused batches never reached the page",
)


# m25. The desktop is a folder: the arranged grid, and the two gestures that are not one.
#
# WHAT IT DOES NOT ASSERT, AND THE PAGE SAYS SO IN ITS OWN HEADER: a drag onto the DESKTOP WINDOW.
# `src/bin/files.mjs` has no `win.setRole` call and no `WROLE_DESKTOP`, and
# `src/wm/winhost.mjs`'s `#surface` never retires `entry.icons` — so a surfaced desktop leaves TWO
# renderers in one window, which that method's own docstring forbids and which
# `bench/m25-role/probe.py` measures on a real kernel. Both files belong to other slices; a clause
# here over a window that cannot exist would be a clause about nothing.

#: How long the driver waits for www/m25.html to reach a terminal state.
#:
#: WHAT IS IN IT: one kernel boot, a tree built by `rm`/`mkdir`/`touch`/`echo`, one `files` process
#: driven through THREE real drags, two synthesised refreshes, one resize, sixteen reading
#: processes — four `fileIs` triples plus `stat` and `ls` — and four more that remove the tree again
#: and read back that it went. M21's figure, for M21's reason: a page
#: that spawns this many short-lived processes is bounded by the kernel's spawn path and not by its
#: own work.
M25_TIMEOUT = 360.0

#: PROOF 1: ONE GRID AND NOT TWO, read through the published geometry.
#:
#: THE CLAUSES ARE IDENTITIES OVER `FILES_METRICS`' OWN FUNCTIONS AND NEVER OVER A FORMULA THE PAGE
#: WROTE, which the slice contract requires in those words: "a clause that restates the formula
#: proves nothing". `cellBox(view, cell) === itemBox(view, slotOfCell(cell))` is what makes an
#: arranged layout and the auto layout ONE arithmetic with two entry points, and
#: `slotOfCell`/`cellOfSlot` being inverses over every slot is what makes a slot a cell's NAME
#: rather than a second numbering.
#:
#: AND THE QUANTIZER AND THE HIT TEST ARE SHOWN TO BE TWO QUESTIONS. M25's two-grid survey
#: (`git show 21ccf39:bench/m25-grid/probe.mjs`, deleted once its subject was) measured that the
#: page-side view's quantizer answers all of 19,947 sampled points while
#: `files`' hit test refuses 4,061 of them (20.4%) — and that the difference is not a defect: a DROP
#: owes an answer for every pixel (it rounds and clamps) and a PRESS must select nothing in a gutter
#: (it floors and refuses). A check that asserted only the first would be satisfied by deleting the
#: second and using the quantizer for both, which is the plausible-looking change this pair exists
#: to refuse.
_M25_GRID = (
    ("the window is an arranged grid that does not scroll, named on argv",
     "theWindowIsAnArrangedGridFromArgv",
     ("exit", "why", "dir", "view", "viewFlow", "viewFrom", "arranging", "scrollMax", "lanes",
      "pageLanes", "runs")),
    ("a cell's box is the auto layout's own box at that cell's slot",
     "aCellsBoxIsTheAutoLayoutsBoxAtItsSlot", ("boxesCompared", "boxesMismatched")),
    ("and a slot and a cell are declared inverses over the whole grid",
     "andASlotAndACellAreDeclaredInverses", ("cells", "roundTrips")),
    ("the drop quantizer answers for every point in the client box",
     "theQuantizerAnswersForEveryPoint", ("sampled", "answered")),
    ("and the hit test refuses some of them and names the right cell everywhere else",
     "andTheHitTestRefusesSomeOfThem",
     ("sampled", "refusedByHitTest", "inCells", "agreedInCells", "refusedInsideACell")),
    ("and every item is drawn in the box the program reported for it",
     "andEveryItemIsDrawnInTheBoxItReported", ("labelsRead", "drawnOutside", "reported")),
)

#: PROOF 2: AN ARRANGED ICON STAYS WHERE IT WAS PUT (constraint 284).
#:
#: THREE READINGS OF ONE DROP, AND THEY CANNOT STAND IN FOR EACH OTHER. That the entry IS a cell;
#: that the cell is the one the program's own `nearestFreeCell(cellAtPoint(...))` resolves the
#: release to; and that the item is DRAWN there. A single clause over the account would be green for
#: a program that recorded a cell and drew somewhere else.
#:
#: AND THE TWO SURVIVALS FAIL FOR DIFFERENT REASONS, which is why they are two. A re-list RENUMBERS
#: the listing — `mkdir bbb` inserts a directory above every arranged item, because directories sort
#: first — so an arrangement held by INDEX moves somebody else's icon. A resize RE-FLOWS the auto
#: layout, so an arrangement held in PIXELS ends up between two cells and on top of a neighbour.
#: `--arrange-loose` is the second world and it is the program's own declared flag.
_M25_ARRANGE = (
    ("two in-window drags arranged two items", "twoInWindowDragsArrangedTwoItems",
     ("arrangements", "under")),
    ("and the arrangement holds a CELL and not a pixel", "andItHoldsACellAndNotAPixel",
     ("entry", "layoutEntry", "arrangeLoose")),
    ("and the cell is the one the program's own quantizer resolves that release to",
     "andTheCellIsTheOneTheQuantizerResolves", ("asked", "entry", "layoutEntry")),
    ("and the item is drawn on that cell", "andTheItemIsDrawnOnThatCell", ("asked", "landed")),
    ("the arrangement survived a re-list that renumbered every row",
     "theArrangementSurvivedARelist", ("relist",)),
    ("and the resize re-laid the others out around it",
     "andTheResizeRelaidTheOthersOutAroundIt", ("resize",)),
    ("and no two items overlap after it", "andNoTwoItemsOverlapAfterIt", ("boxes", "overlaps")),
)

#: PROOF 3: THE TWO GESTURES STAY APART, BOTH ASSERTED ON THE FILESYSTEM.
#:
#: ONE IS A PICTURE MOVING AND THE OTHER IS A FILESYSTEM OPERATION, and the slice contract asks for
#: both because either alone is satisfied by a program that only does one thing. The arbitration is
#: one line in `src/bin/files.mjs` — `const into = i >= 0 && rows[i].dir ? rows[i].path : dir`, then
#: `if (dragged && into === dir)` — and both branches are driven through the same window: a release
#: over the paper arranges, a release on a FOLDER ROW lands.
#:
#: NEITHER HALF IS READ OFF THE DRAWING. Every figure comes out of `wc`, `grep`, `stat` or `ls` in a
#: SEPARATE PROCESS, taken at the moment it is true — a move leaves the original in the Bin, so what
#: is in the Bin has to be read while it is there.
#:
#: AND THE MOVE'S ORIGINAL GOES TO THE BIN RATHER THAN TO `unlink`, which is constraint 245 and not
#: a convenience: the kernel reports an effect for a drop that QUEUED and not one that was
#: COLLECTED, so a MOVE source cannot verify the collection. No Bin, no safe move.
#:
#: THE COUNTING CLAUSE ASSERTS A REFUSAL SET OF EXACTLY TWO, AND THAT IS A FINDING RATHER THAN A
#: TOLERANCE. `src/bin/files.mjs:6133` records a refusal for every self-drop — "was dropped on its
#: own window, so there is nothing to move" — and that line is M21's, written when a drop back into
#: a window's own listing could only mean a move that did nothing. With `--arrange` the same
#: gesture SUCCEEDS, and `refuse` is documented in that same file as being for something a reader
#: ASKED FOR and did not get. MEASURED: two per run, one per tidy drag, neither carrying an errno.
#: So the clause asserts the set exactly — rather than asserting zero and going red over a message,
#: or dropping the reading and letting a refusal the KERNEL named pass unnoticed. `www/m25.html`
#: pushes the finding to `M25.notes`, which rides any failure of the verdict clause, and the fix is
#: one condition in a file this slice does not own.
_M25_APART = (
    ("three drags were delivered to the window", "threeDragsWereDeliveredToTheWindow",
     ("drags", "dropsIn", "moveUnder", "tidyUnder")),
    ("the tidy drag moved no file", "theTidyDragMovedNoFile", ("fs",)),
    ("and it put nothing in the Bin", "andItPutNothingInTheBin", ("fs", "movedOut")),
    ("and the program recorded it as landing nothing in its own directory",
     "andTheProgramRecordedLandingNothing", ("dropWhere", "dropped")),
    ("the folder-row drag moved the file in", "theFolderRowDragMovedTheFileIn", ("fs", "dropped")),
    ("and the original left the directory it was in", "andTheOriginalLeftItsDirectory", ("fs",)),
    ("and the original is in the Bin rather than unlinked", "andTheOriginalIsInTheBin",
     ("fs", "movedOut", "effects")),
    ("and the three gestures are two arrangements and one move",
     "andTheyAreTwoArrangementsAndOneMove",
     ("arrangements", "movedOut", "dropped", "refusals")),
)

#: proof name -> its clause table, in the order the page scores them. Read by the body and by the
#: label inventory, so a clause added to one reaches the other.
_M25_PROOFS = (("grid", _M25_GRID), ("arrange", _M25_ARRANGE), ("apart", _M25_APART))

M25_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the page rendered at the ratio the run asked for",
    "the page was really driven",
    "the controls the page reports are the ones asked for",
) + tuple(label for _, table in _M25_PROOFS for label, _, _ in table) + (
    "the proofs left nothing in the shared session tree",
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m25.html",
)

M25_DOCUMENT = "/www/m25.html?proofs=1"

M25_READY = ("(() => { const M = globalThis.M25 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M25 = """(() => {
  const M = globalThis.M25 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    controls: M.controlsInForce || {},
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    notes: (M.notes || []).map(String),
    tree: M.tree || {},
    paths: M.paths || {},
    notDriven: (M.notDriven || []).map(String),
    cleaned: M.cleaned || {},
    grid: one(P.grid),
    arrange: one(P.arrange),
    apart: one(P.apart),
  }
})()"""

M25_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "controls": dict, "gestures": int,
    "errors": list, "faults": list, "notes": list, "tree": dict, "paths": dict,
    "notDriven": list, "cleaned": dict,
    "grid": (dict, type(None)),
    "arrange": (dict, type(None)),
    "apart": (dict, type(None)),
}

#: How many gestures www/m25.html asks for, asserted as a CONSTANT rather than a floor.
#:
#: THREE REAL DRAGS AND NOTHING ELSE: one onto a folder row and two over the window's own paper.
#: Each is one `kind: "drag"` — unlike M21's twelve, because none of these carries a MODIFIER and
#: `mouse_drag` is therefore enough (M21 needed press/move/move/release precisely because
#: `mouse_drag` passes no `modifiers`).
#:
#: THE TWO F5s AND THE `q` ARE NOT GESTURES AND ARE NOT COUNTED HERE. `scripts/cdp.py`'s `KEYS`
#: table has no row for `F5`, so the page dispatches a `KeyboardEvent` itself and says in its own
#: header that it did; what goes unproven is the BINDING and not the verb, which is M18's subject.
M25_GESTURES = 3


# ---- M29: a text editor you can edit the text in ------------------------------------------------
#
# EVERY LIVE CLAUSE READS `Surface.report()`, which is the RENDERER'S OWN record of what it put on
# the canvas: `runs` is pushed after `fillText`, `rects` after `fillRect`, `clip` is the batch's
# first clip. The program's `account` arrives on its DEATH — a window account is reported when a
# process is reaped — so a clause about what a reader can SEE has to be taken while they can see it,
# and the counters are collected afterwards.
#
# AND THE CARET'S CELL IS MEASURED AND NEVER RESTATED. A glyph's width comes from `/dev/advance`,
# indexed in SURFACE px (constraints 302, 303), and `src/bin/editor.mjs` is the device's first
# reader in `/usr/bin`. A page holding its own copy of the advance would be the second definition
# CLAUDE.md's table exists to stop, AND it would be wrong at the first ratio whose drawn size
# `TEXT_SIZES` does not price. So the page drives eight real Right arrows and differences the
# caret's own drawn rectangle: the cell is `(x2 - x1) / 8`, in the only unit that matters, and the
# arrows prove the keysym path in the same gesture.
M29_TIMEOUT = 300.0

#: PROOF 1: IT OPENS AT THE TOP, AND THE VIEWPORT IS CLIPPED.
#:
#: THE FIRST TWO CLAUSES ARE A PAIR AND NEITHER IS SUFFICIENT. "the first line is visible" is
#: satisfied by a document that fits the window; "the last line is not drawn" is satisfied by a
#: program that drew nothing at all. The third says the document really is longer than the window,
#: which is what makes the pair about a CHOICE.
#:
#: AND THE CLIP IS THREE FACTS, NOT ONE. Where it is bounds the document area. The status strip
#: being BELOW it is the second: a canvas clip only ever intersects, so a strip drawn after one and
#: outside it would be cut away entirely and a reader would have no status line and no error.
_M29_TOP = (
    ("the file opens with its FIRST line visible", "theFirstLineIsVisible"),
    ("and its last line is not drawn", "theLastLineIsNotDrawn"),
    ("and the document really is longer than the window", "theDocumentDoesNotFitTheWindow"),
    ("and the status strip says Ln 1, Col 1", "theStatusStripSaysLineOneColumnOne"),
    ("the viewport is clipped to the document area", "theViewportIsClipped"),
    ("and the status strip is below the clip", "theStatusStripIsBelowTheClip"),
    ("the clip is named once per batch and no reset of the program's own",
     "theClipIsNamedOncePerBatch"),
)

#: PROOF 2: THE CARET IS PLACED BY A CLICK, AND THE TEXT CHANGES IN THE MIDDLE.
#:
#: THE HEADLINE CLAUSE IS `theWordWentIntoTheMiddleOfTheLine` AND IT ASSERTS THE WHOLE LINE. A
#: clause on the caret's reported position alone passes for a program that moved a cursor and
#: appended anyway, which is precisely the defect: the status strip said one thing and the character
#: went somewhere else.
#:
#: `backspaceTookTheCharacterBeforeTheCaret` IS THE TRANSCRIPT'S ERASE AS ITS OWN CLAUSE. `\b` space
#: `\b` could only ever reach the end of what had been written, so a Backspace in the middle of a
#: loaded file took a character off the last line a reader had typed — or, with nothing typed, did
#: nothing at all.
#:
#: AND THE TWO DIRECTIONS OF THE INVERSE ARE TWO CLAUSES. The hit test answering the column
#: (`aRealClickPlacedTheCaret`) and the drawing putting the mark back at the point
#: (`theCaretIsDrawnWhereItWasAimed`) are `colAtX` and the caret's x — the declared pair this rests
#: on, and a program with one and not the other draws a caret a reader cannot aim at.
_M29_EDIT = (
    ("a real click placed the caret at the START of the line it was aimed at",
     "aRealClickPlacedTheCaretAtTheStart"),
    ("a real Right arrow moved the caret, which a text window could not deliver",
     "aRealArrowMovedTheCaret"),
    ("and the caret is drawn one measured cell further per column",
     "theCaretIsDrawnOneCellPerColumn"),
    ("a real click placed the caret on the line and column it was aimed at",
     "aRealClickPlacedTheCaret"),
    ("and the second click placed it at the x the aim named",
     "theCaretIsDrawnWhereItWasAimed"),
    ("a word typed there appears in the MIDDLE of an existing line",
     "theWordWentIntoTheMiddleOfTheLine"),
    ("and no other drawn line changed", "noOtherLineChanged"),
    ("and the status strip followed the insert", "theStatusStripFollowedTheInsert"),
    ("Backspace removed the character before the caret, not the last one in the file",
     "backspaceTookTheCharacterBeforeTheCaret"),
    ("and it touched no other line", "backspaceTouchedNoOtherLine"),
)

#: PROOF 3: THE WHEEL SCROLLS AND CLAMPS AT BOTH EDGES.
#:
#: THE FIRST CLAUSE IS AN EXACT LINE INDEX AND NOT A DIRECTION. A clause on the direction alone
#: passes for a program that scrolled by one notch's worth per record and lost the rest of the
#: gesture, which is what `WWHEEL_COALESCED` exists to prevent. The index is ratio-correct by
#: construction: the page asks for `WHEEL_CSS * dpr` device px because CDP's delta is DEVICE px and
#: the `wheel` event reports `deltaY / devicePixelRatio` (constraint 297) — a dispatched constant
#: asserted against a constant is right at dpr 1 and wrong by the ratio everywhere else with every
#: expectation green.
#:
#: BOTH EDGES ARE SEPARATE CLAUSES, because a clamp written once at one end is a clamp missing at
#: the other — and the top one reads the first line's drawn `y` against the viewport's own top edge,
#: which is what tells "the offset is 0" from "the offset is small".
_M29_SCROLL = (
    ("a driven wheel scrolled the document by the lines the ratio says",
     "aDrivenWheelScrolledTheDocument"),
    ("and it left the caret where it was", "theWheelLeftTheCaretWhereItWas"),
    ("the scroll clamps at the bottom", "theScrollClampsAtTheBottom"),
    ("and at the top", "theScrollClampsAtTheTop"),
)

#: PROOF 4: THE TWO SCROLL BARS.
#:
#: THE OWNER'S FOURTH REPORT IS TWO THINGS AND THE CLAUSES ARE IN TWO HALVES BECAUSE OF IT: "the
#: scrolling works, but i think we should keep the scroll bars as well. now i can scroll side to
#: side." A wheel moves the view and says NOTHING about where the view is, which on a document
#: longer than its window is the one thing a reader needs — and a bar that only reported would be a
#: control that looks live and is not, which this program draws minimize and maximize DISABLED to
#: avoid. So: the thumb SAYS where the view is, and the thumb can be GRABBED.
#:
#: THE THREE POSITION READINGS ARE PROOF 3'S OWN SEQUENCE, taken at the top, after one measured
#: notch and at the bottom, and handed to proof 4 to score. That is the page's one cross-proof
#: dependency and it is deliberate: proof 3 is what moved the view to those three places, and taking
#: them again would be three more gestures for a fact already measured.
#:
#: `aGrabThatMovedNothingScrolledNothing` IS THE CLAUSE A SINGLE `drag` COULD NOT ASSERT, which is
#: why the vertical thumb is driven as press/move/release. It is `offsetFor`'s whole design — the
#: conversion is a DELTA from the press and never an absolute position — and it is the property a
#: reader feels, because a view that lurched on a press that moved nothing would lose their place
#: every time they reached for the bar. Both halves are read, because either alone is weak: a thumb
#: that stayed put over a view that jumped is a thumb that lies, and the reverse is the same lie.
#:
#: `theVerticalThumbIsShorterThanItsTrack` AND ITS HORIZONTAL TWIN ARE NOT DECORATION CLAUSES. A
#: thumb that FILLS its track is the correct picture for a document that FITS — it is how this
#: program says "there is nowhere to go", which is the one answer an ABSENT bar cannot be told from
#: a program that forgot to draw one — so a clause that did not say which case it was in would pass
#: for either. The horizontal one is also the "side to side" half's precondition: the fixture holds
#: one 187-character line against a viewport near 490 CSS px, and without that the drag below would
#: be a drag of a thumb with nowhere to go.
_M29_BARS = (
    ("both scroll bars are drawn", "bothScrollBarsAreDrawn"),
    ("and the vertical thumb is shorter than its track, because the document is longer than "
     "the window", "theVerticalThumbIsShorterThanItsTrack"),
    ("and the horizontal one is too, because one line is wider than it",
     "theHorizontalThumbIsShorterThanItsTrack"),
    ("the thumb is at the top of its track when the view is", "theThumbIsAtTheTopWhenTheViewIs"),
    ("and at the bottom when the view is", "theThumbIsAtTheBottomWhenTheViewIs"),
    ("and one measured notch moves it strictly between the two", "theThumbMovedWithOneNotch"),
    ("a real grab that moved nothing scrolled nothing", "aGrabThatMovedNothingScrolledNothing"),
    ("and a real drag down the track scrolled the document",
     "aRealDragOfTheThumbScrolledTheDocument"),
    ("and the thumb came down with it", "andTheThumbCameDownWithTheDrag"),
    ("and a real press on the track above the thumb paged the view back",
     "aPressOnTheTrackPagedTheView"),
    ("and the thumb came back with it", "andTheThumbCameBackWithThePage"),
    ("and a real drag of the horizontal thumb scrolled the view sideways",
     "aRealDragOfTheHorizontalThumbScrolledSideways"),
    ("and the horizontal thumb came with it", "andTheHorizontalThumbCameWithIt"),
)

_M29_PROOFS = (("top", _M29_TOP), ("edit", _M29_EDIT), ("scroll", _M29_SCROLL),
               ("bars", _M29_BARS))

M29_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the page rendered at the ratio the run asked for",
    "the page was really driven",
    "the controls the program reports are the ones asked for",
) + tuple(label for _, table in _M29_PROOFS for label, _ in table) + (
    "the caret rests on a measured advance row and the program says which",
    "the edited line is in the FILE, read by a grep process",
    "and the line the edit was not on is untouched",
    "the program's own counters are the gestures that were performed",
    "the proof left nothing in the shared session tree",
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
    "served m29.html",
)

M29_DOCUMENT = "/www/m29.html?proofs=1"

M29_READY = ("(() => { const M = globalThis.M29 || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error' || M.want) ? 1 : 0 })()")

READ_M29 = """(() => {
  const M = globalThis.M29 || {}
  const P = M.proofs || {}
  const one = (x) => (x === null || x === undefined
    ? null : { ok: x.ok === true, evidence: x.evidence || {} })
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    phase: String(M.phase || ''),
    verdict: String(M.verdict || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    dpr: Number(window.devicePixelRatio || 0),
    cfg: M.config || {},
    argv: (M.argv || []).map(String),
    gestures: (M.gestureLog || []).length,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String(f && f.why)),
    notes: (M.notes || []).map(String),
    tree: M.tree || {},
    file: M.file || {},
    account: M.account || {},
    cleaned: M.cleaned || {},
    top: one(P.top),
    edit: one(P.edit),
    scroll: one(P.scroll),
    bars: one(P.bars),
  }
})()"""

M29_SHAPE = {
    "state": str, "why": str, "phase": str, "verdict": str,
    "isolated": bool, "kernelIsolated": bool, "dpr": (int, float),
    "cfg": dict, "argv": list, "gestures": int,
    "errors": list, "faults": list, "notes": list,
    "tree": dict, "file": dict, "account": dict, "cleaned": dict,
    "top": (dict, type(None)),
    "edit": (dict, type(None)),
    "scroll": (dict, type(None)),
    "bars": (dict, type(None)),
}

#: How many gestures www/m29.html asks for, asserted as a CONSTANT rather than a floor.
#:
#: FOURTEEN: a click at a line's left edge, eight Right arrows as ONE `kind: "key"` with
#: `times: 8`, a second click at a measured column boundary, a typed word, a Backspace, FOUR wheels,
#: and FIVE for the bars — a press, a move and a release of the vertical thumb, a click on its
#: track, and one `drag` of the horizontal thumb.
#:
#: THE VERTICAL THUMB IS THREE RECORDS AND THE HORIZONTAL ONE IS ONE, which is not an inconsistency.
#: `aGrabThatMovedNothingScrolledNothing` is a question about the MIDDLE of a gesture, and
#: `_perform_gesture` says in its own docstring that a single `drag` cannot answer one. The
#: horizontal bar is about the AXIS rather than about the interior, and that question has already
#: been asked once. `times` is one gesture because the page reads the state once at the
#: end of it — the cell is DIFFERENCED over the eight presses, so a per-press reading would be eight
#: readings of a quantity the page does not want.
#:
#: THE FIRST WHEEL TAKES THE VIEWPORT TO A KNOWN TOP and is not one of the three the proof is about.
#: It exists because a measured step has to start from a known offset, and `--negative caret-at-end`
#: opens the document at the BOTTOM: without it, the step clause would be measuring where the
#: document opened rather than how far a notch scrolls, which is proof 1's subject leaking into
#: proof 3's.
#:
#: AND THE FIRST CLICK IS THERE FOR THE SAME REASON AS THE FIRST WHEEL. The cell is measured by
#: differencing the caret's drawn rectangle over eight Right arrows, which needs the caret to have
#: ROOM to move right — and where it OPENS is proof 1's subject. `--negative caret-at-end` found it:
#: the caret opens on the document's empty LAST line, where a Right arrow is a legitimate no-op, so
#: `cell` came out 0 and TEN clauses of proof 2 fell over a world that changes none of the things
#: they are about. The click needs no cell (a run's own `x` is column 0's boundary), so it is the
#: one aim on the page independent of the advance.
M29_GESTURES = 14

#: What APPENDING INSTEAD OF INSERTING must break: the owner's first sentence, restored.
#:
#: FOUR CLAUSES, AND THE SET IS THE EDIT'S CONTENT AND NOT ITS GESTURES. The arrows still move the
#: caret, the click still places it, and the status strip still reports the position — which is
#: exactly how the defect looked from outside, and is why `aRealClickPlacedTheCaret` and
#: `theCaretIsDrawnWhereItWasAimed` MUST HOLD under it. What turns is the line that changed:
#: `theWordWentIntoTheMiddleOfTheLine` because the characters went to the end of the document,
#: `noOtherLineChanged` because the line they went to is a DIFFERENT drawn line, and
#: `backspaceTookTheCharacterBeforeTheCaret` because the caret never moved so the erase has nothing
#: of the word in front of it. `theStatusStripFollowedTheInsert` turns too: an append leaves the
#: caret where it was, so the column does not advance.
#:
#: AND THE FILE CLAUSE GOES WITH THEM, because the bytes are the drawing's other half: the edited
#: line is not in the file in the form the page is looking for.
#:
#: TWO CLAUSES THAT LOOK LIKE THEY SHOULD TURN AND MUST NOT, EACH FOR ITS OWN REASON.
#: `and no other drawn line changed` HOLDS: the append lands on the LAST line of the document,
#: which is not drawn at all while the viewport is at the top, so every drawn line still reads as
#: the fixture wrote it. And `and the line the edit was not on is untouched` HOLDS as well, because
#: `grep -F` is a SUBSTRING match and the last line with four characters appended still contains
#: itself — which is the honest reading rather than a weakened one: nothing was deleted, the bytes
#: went to the wrong place.
_APPEND_ONLY_FAILS = (
    "a word typed there appears in the MIDDLE of an existing line",
    "and the status strip followed the insert",
    "Backspace removed the character before the caret, not the last one in the file",
    "the edited line is in the FILE, read by a grep process",
    "the page's own verdict is ok",
)

#: What OPENING AT THE BOTTOM must break: the owner's second sentence, restored.
#:
#: WHAT MUST HOLD: the three CLIP clauses, because the viewport's geometry has nothing to do with
#: the offset; `and the document really is longer than the window`, which is about the fixture; all
#: of proof 2, because every edit still lands at the caret; and all of proof 3, because every clamp
#: still clamps.
_CARET_AT_END_FAILS = (
    "the file opens with its FIRST line visible",
    "and its last line is not drawn",
    "and the status strip says Ln 1, Col 1",
    "the page's own verdict is ok",
)

#: What DROPPING THE SCROLL'S UPPER BOUND must break: ONE clause, and the narrowness is the
#: declaration to check first.
#:
#: `theScrollClampsAtTheBottom` alone. The LOWER bound is untouched, so `theScrollClampsAtTheTop`
#: HOLDS — which is what makes the two clauses a pair rather than one assertion written twice — and
#: the first notch still scrolls exactly five lines, so `aDrivenWheelScrolledTheDocument` holds too.
#:
#: AND THE VERDICT GOES WITH IT, because a page's verdict is the AND of its proofs.
_NO_CLAMP_SCROLL_FAILS = (
    "the scroll clamps at the bottom",
    "the page's own verdict is ok",
)

#: What A THUMB THAT IGNORES THE OFFSET must break: the owner's fourth sentence, restored.
#:
#: THE THREE POSITION CLAUSES AND THE VERDICT. The thumb is drawn at its track's start whatever the
#: view is doing, so it is not at the bottom when the view is, and one notch does not move it — and
#: the "at the top" clause HOLDS, because a thumb pinned to the start is at the start, which is the
#: one place it is accidentally right. That is the sharpest reading in the set: a check whose only
#: bar clause was the top one would be GREEN over a bar that never moves.
#:
#: SIX IN ALL: the two position readings, the three "the thumb came with it" halves, and the
#: verdict. The SET WAS WIDENED ON THE MEASUREMENT and the clauses were SPLIT in the same change —
#: it was declared as three, the run turned six, and the gate named the three it had not claimed.
#: What the split bought is that every "the view moved" half HOLDS, which is the whole point:
#: `barDrag` converts a DELTA from the press and `barAt` is handed the axes the paint drew, so a
#: thumb drawn in the wrong place is still grabbed where it is drawn and still scrolls by what the
#: pointer moved. A reader in this world can drag the bar, watch the document move, and watch the
#: thumb stay at the top — which is precisely the half the owner was missing, and it is now
#: readable as three clauses holding beside three failing.
# ---------------------------------------------------------------------------------------------
# M32 - the teaching, traceability and observability arm, as a PROCESS
# ---------------------------------------------------------------------------------------------

M32_TIMEOUT = 240.0
M32_DOCUMENT = "/www/m32.html?proofs=1"

M32_READY = ("(() => { const M = globalThis.M32 || {}; const s = M.state; "
             "return (s === 'done' || s === 'failed' || s === 'aborted' || s === 'error') "
             "? 1 : 0 })()")

#: EVERY CLAUSE THE PAGE PUBLISHES, AS `(proof, key, label)`. ONE DECLARATION: the labels this
#: check records and the keys it reads come out of the same table, so a clause renamed in the page
#: cannot leave a label asserting nothing - the body REFUSES a key the page did not publish, which
#: is the harness-honesty rule (`CLAUDE.md` §Verification) applied to a page's own vocabulary.
_M32_CLAUSES = (
    # PROOF 1: the census, which is the one thing on that window that is never omitted.
    ("census", "theProgramGotAWindow", "the program got a window and a descriptor of its own"),
    ("census", "theProgramGotASurface", "and a surface, measured in device pixels"),
    ("census", "theSnapshotHasRecords", "the snapshot carries records and calls"),
    ("census", "oneReadingIsBoundedByTheRenderLimit",
     "one reading holds no more than the render limit has records"),
    ("census", "theObserverIsInItsOwnSnapshot",
     "the observer's own records are in the snapshot it took"),
    ("census", "theObserversShareIsReported", "and its share of that snapshot is reported"),
    ("census", "theCaptureCostIsCounted", "what the captures cost in syscalls is COUNTED"),
    ("census", "steppingCostsNoSyscalls", "and stepping through it costs none"),
    ("census", "theCensusIsDrawn", "the census is DRAWN and not merely accounted"),
    ("census", "theCensusNamesTheObserversShare", "the drawn census names the observer's share"),
    ("census", "theCensusNamesTheObserversCost", "the drawn census names what capturing cost"),
    ("census", "theCensusSaysSteppingIsFree", "and says that stepping costs nothing"),
    ("census", "theReadingWasNarrowedOnPurpose",
     "the reading really was narrowed to a window's edge"),
    ("census", "theReadingReallyLostRecords",
     "records really did go past between two captures"),
    ("census", "theLossLineSaysSoWhenRecordsWereLost",
     "and the loss line SAYS SO, in as many words"),
    ("census", "noOrphanIsEverGivenADuration", "no orphan exit is ever given a duration"),
    # PROOF 2: the steps — "human readable" and "step by step", as clauses.
    ("steps", "aStepIsARecordAndTheCursorIsOnOne", "a step is a record and the cursor is on one"),
    ("steps", "theCursorOpenedOnTheNewestRecordOfTheFirstReading",
     "the cursor opened on the newest record of the first reading"),
    ("steps", "laterCapturesDoNotMoveTheCursor",
     "and a later capture does not move it"),
    ("steps", "theCursorsRecordCarriesTheKernelsOwnNumber",
     "and the record under the cursor carries the kernel's own number"),
    ("steps", "theRowsReadAsCodeAndNotAsNumericColumns",
     "the rows read as CODE and not as numeric columns"),
    ("steps", "theListNamesAnArgumentItKnowsTheMeaningOf",
     "and a row names an argument whose meaning the ABI fixes"),
    ("steps", "theStepListIsHeaded",
     "the step list is headed RECORD and OPERATION, as whole runs"),
    ("steps", "theHistoryIsAtLeastOneReading",
     "the history holds at least a whole reading of the trace"),
    ("steps", "theHistoryGrowsByAppendingAndNotReplacing",
     "and a second capture APPENDS to it rather than replacing it"),
    ("steps", "theTimelineIsDrawnAndLabelled", "the timeline is drawn and carries its scale"),
    # PROOF 3: the processes at a step — "what is running in it at any given step".
    ("processes", "theProcessPaneNamesTheStepItDescribes",
     "the process pane names the step it describes"),
    ("processes", "theProcessPaneListsTheProcessesTheTraceSaw",
     "and lists the processes the trace had seen by then"),
    ("processes", "thePaneSaysWhetherAProcessIsIdle", "it says whether a process is idle"),
    ("processes", "theAccountPublishesWhatTheStepsProcessIsInside",
     "and publishes what the step's own process is inside"),
    ("processes", "theDrillDownIsOffered", "the drill-down into a process is offered on screen"),
    ("processes", "theWindowOpensInStepsModeAndNotInsideAProcess",
     "and the window opens on the steps and not inside one"),
    # PROOF 4: the corpus is in the OS, and the program holds no table of its own.
    ("lessons", "everyLessonIsMounted", "every lesson file is mounted in the base"),
    ("lessons", "noLessonFailedToParse", "and every one of them parsed"),
    ("lessons", "theCorpusIsReadFromTheBase", "the corpus is read from /usr/lessons"),
    ("lessons", "everySyscallInTheAbiHasALesson", "every syscall the ABI names has a lesson"),
    ("lessons", "aStepIsSelected", "a step is selected with no gesture"),
    ("lessons", "aSubjectIsResolvedForIt", "and a subject is resolved for it"),
    ("lessons", "aVerdictIsResolvedForIt", "with a verdict from the declared four"),
    ("lessons", "anHonestyCategoryIsResolvedForIt",
     "and an honesty category from the declared three"),
    ("lessons", "theVerdictIsDrawnAsAWord", "the verdict is DRAWN, as a word"),
    ("lessons", "theTryItSectionIsDrawn", "the lesson's `try it` command is drawn"),
    ("lessons", "theHonestyCategoryIsDrawn", "and the honesty category with it"),
    # PROOF 5: the structure under the step's call, read live through /proc.
    ("anatomy", "theAnatomyPaneNamesAProcPath", "the anatomy pane names a /proc path"),
    ("anatomy", "theAnatomyPaneIsDrawn", "and that path is drawn"),
    ("anatomy", "theAnatomyPaneReadAStructure", "it read a real structure, file or directory"),
    ("anatomy", "theAnatomyPaneReportsItsKind", "and says WHICH of the three it got"),
    ("anatomy", "theAnatomyPaneCarriesFields", "with fields in it"),
    # PROOF 6: the claim the milestone rests on.
    ("boundary", "theProgramExitedCleanly", "the program exited 0"),
    ("boundary", "theProgramStoppedBecauseItWasIdleAndNotBecauseACallRefused",
     "because it went idle and not because a call refused"),
    ("boundary", "theProgramNeededNoCapabilityItWasNotGiven",
     "it needed no capability it was not given"),
    ("boundary", "itReadTheTraceThroughOrdinaryFileIo",
     "it read the trace through ordinary file I/O"),
    ("boundary", "itsOwnCallsAppearInTheTraceItRead",
     "and its own records appear in the trace it read"),
    ("boundary", "itIsAnOrdinaryProgram", "it is an ordinary program in /usr/bin"),
)

M32_LABELS = (
    "page isolated",
    "the page raised no error",
    "no process faulted",
) + tuple(label for _, _, label in _M32_CLAUSES) + (
    "the page's own verdict is ok",
    "document COOP",
    "document COEP",
)

READ_M32 = """(() => {
  const M = globalThis.M32 || {}
  return {
    state: String(M.state || ''),
    verdict: String(M.verdict || ''),
    phase: String(M.phase || ''),
    isolated: M.isolated === true,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map(String),
    notes: (M.notes || []).map(String),
    proofs: M.proofs || {},
    readings: M.readings || {},
  }
})()"""

M32_SHAPE = {
    "state": str, "verdict": str, "phase": str, "isolated": bool,
    "errors": list, "faults": list, "notes": list, "proofs": dict, "readings": dict,
}

#: The account fields worth attaching to a failed clause. A whole account is ~60 keys and most of
#: them say nothing about why a clause turned; these are the ones a reader would ask for first.
_M32_ACCOUNT_KEYS = (
    "records", "enters", "mine", "minePct", "snapshots", "snapshotCalls", "stepCalls",
    "step", "steps", "seqAtStep", "pidAtStep", "insideAtStep", "mode", "intoPid", "procs",
    "history", "appended", "windowRecords", "windowRecordsOffered", "windowCap", "trimmed",
    "captureCalls", "scrubs", "learn",
    "openedAtStep",
    "lessonsErrno",
    "lessons", "lessonCalls", "lessonsBad", "lessonsDir",
    "anatomyPath", "anatomyKind", "anatomyFields",
    "subject", "verdict", "honesty", "exit", "why", "win", "fd", "clientW", "clientH",
    "orphanExits", "orphansDated",
)


#: WHAT `--negative no-census` MUST BREAK: the whole census line, which is four labels.
#:
#: **IT GREW FROM TWO TO FOUR WHEN THE CENSUS SPLIT, AND THE REASON IS WORTH THE WORDS.** The line
#: used to carry the losses AND the observer's figures together and always read
#: `N of M records are mine · ring dropped 0 · I missed 0 · ...`. The owner separated them: the
#: observer's figures are `--learn`'s and the LOSS half is now SILENT WHEN NOTHING IS LOST, which
#: is a better reading of D7's rule rather than a weakening of it — a warm sentence that was not
#: there a moment ago cannot be ignored, where a permanent `0` can.
#:
#: SO THIS CONTROL SUPPRESSES THE WHOLE LINE and is scored on the four labels that read it, all of
#: which the learn view draws on every run. **THE LOSS SEMANTICS ARE SCORED IN NODE INSTEAD**,
#: where they can be produced on demand: `bench/m32-strace/probe.mjs` drives a reader past its own
#: window (256 records missed while `dropped` reads 0) and an undersized ring (1,952 dropped). A
#: browser clause that waited for a busy desktop to drop a record would be a flake, not a gate.
#: **AND IT GREW TO FIVE WHEN THE PAGE STARTED READING AT AN EDGE.** `www/m32.html` now passes
#: `--window 120` in every world, so the reading always loses records and the loss line always has
#: something to say. Suppressing the census therefore hides a loss that DID happen, which is D7's
#: own sentence rather than an extra casualty, and the fifth label is the one that says so.
_NO_CENSUS_FAILS = (
    "the census is DRAWN and not merely accounted",
    "the drawn census names the observer's share",
    "the drawn census names what capturing cost",
    "and says that stepping costs nothing",
    "and the loss line SAYS SO, in as many words",
    "the page's own verdict is ok",
)

#: WHAT `--negative naive-pairing` MUST BREAK: one label, and it is the one that cannot be read off
#: `orphanExits`.
#:
#: An orphan EXISTS in both worlds — the window's edge makes them — and only one of the two worlds
#: DATES it. So the clause is about `orphansDated`, which is 0 in every honest run, and the control
#: is deliberately the narrowest in this check: a single misdated figure, with the census, the
#: corpus, the anatomy pane and every boundary clause untouched beside it.
_NAIVE_PAIRING_FAILS = (
    "no orphan exit is ever given a duration",
    "the page's own verdict is ok",
)

# M33: a frame of a process's own pixels, priced in a browser.
#
# `bench/m33-fb/probe.mjs` already measures the four-strip shape against the real stub, the real
# table, the real DataMgr, the real WinMgr and the real Surface - under node, where the probe's own
# header says its 0.675 ms frame is an upper bound and not a prediction: that harness answers every
# call inline on one thread, so it carries no structured clone of the payload map, no real
# putImageData, no real drawImage, no compositor and no real Atomics.wait park. This check is the
# same program in a browser, which is the only place those four exist.

M33_TIMEOUT = 240.0
M33_DOCUMENT = "/www/m33.html?proofs=1"

M33_READY = ("(() => { const M = globalThis.M33 || {}; const s = M.state; "
             "return (s === 'done' || s === 'failed' || s === 'aborted' || s === 'error') "
             "? 1 : 0 })()")

#: Every clause the page publishes, as `(proof, key, label)`, on `_M32_CLAUSES`' model: the labels
#: this check records and the keys it reads come out of one table, and the body REFUSES a key the
#: page did not publish rather than recording an expectation about nothing.
_M33_CLAUSES = (
    # PROOF 1: it ran as an ordinary process, twice, and got what it asked for.
    ("program", "theProgramRanAsAProcessAndExitedCleanly",
     "the program ran as an ordinary process and exited 0, twice"),
    ("program", "itGotAWindowAndADescriptorOfItsOwn",
     "it got a window and a descriptor of its own"),
    ("program", "theSurfaceIsTheFrameTheQuestionIsAbout",
     "and a surface of exactly the frame the question is about"),
    ("program", "itDrewEveryFrameItWasAskedFor",
     "it drew every frame it was asked for, in both runs"),
    ("program", "itRefusedNothing", "and refused nothing"),
    ("program", "thePacedRunIsTheShippedDefault",
     "the paced run is the program's own shipped default"),
    ("program", "theFlatOutRunReallyTurnedPacingOff",
     "and the flat-out run really did turn pacing off"),
    # PROOF 2: the four-strip shape and the call count it buys. The control lives here.
    ("shape", "theFrameIsFourStripsEachOneByteRegion",
     "the frame is four strips and each is one byte region"),
    ("shape", "soNothingIsEverAppendedTo", "so no payload is ever appended to"),
    ("shape", "fourLongLivedObjectsAreRewrittenInPlace",
     "four long-lived objects are rewritten in place"),
    ("shape", "theDerivedShapeIsFiveSyscallsAFrame",
     "the shape derives five syscalls a frame"),
    ("shape", "andTheHistogramCountedExactlyThat",
     "and the program's own histogram counted exactly that many"),
    ("shape", "theKernelCountedAtLeastTheLoopsCalls",
     "the kernel's own account carries at least the loop's calls"),
    ("shape", "theKernelsServiceTimeWasReadable",
     "and its service time was readable through /proc"),
    # PROOF 3: the pixels a reader would see, read back off the canvas the browser painted.
    ("pixels", "theLiveWindowHasASurfaceOfTheRightSize",
     "the live window's surface is the size the program asked for"),
    ("pixels", "everyBlitLandedAndNoneWasUnbacked",
     "every blit landed, none was unbacked and no op was unknown"),
    ("pixels", "fourBlitsLandInEveryBatch", "four blits land in every batch"),
    ("pixels", "theBatchIsOneOpPerStripAndNothingElse",
     "and a batch is one op per strip and nothing else"),
    ("pixels", "thePixelsAreTheProgramsOwnGenerator",
     "the pixels on the canvas are the program's own generator"),
    ("pixels", "theStripsOnScreenAreOneFrameAndNotAMixture",
     "and the strips on screen are one frame, not a mixture"),
    ("pixels", "theProcessCouldNotReadTheBlitCountersAndSaidSo",
     "the process could not read the blit counters and said so"),
    ("pixels", "andThePageSuppliesThemInstead", "and this page supplies them instead"),
    # PROOF 4: the four costs node could not price.
    ("browser", "thePaceWasKeptInABrowser",
     "the 28 ms budget covers the p95 frame in a browser"),
    ("browser", "flatOutTheChannelClearsThatPace", "flat out, the channel clears that pace"),
    ("browser", "aPacedRunNeverBeatsItsOwnPace", "and a paced run never beats its own pace"),
    ("browser", "theGeneratorAndTheHandoverAreReportedApart",
     "the generator and the handover are reported apart"),
    ("browser", "theParkIsRealAndItsTimeIsInsideTheCallTime",
     "the park is real and its time is inside the call time"),
    ("browser", "thePayloadCrossedTheBoundaryAsAMap",
     "the payload crossed the worker boundary as a map"),
    ("browser", "andItArrivedAsAWholeBitmapPerStrip",
     "and arrived as a whole bitmap per strip"),
    ("browser", "thePageRanTheRealRenderer", "the page ran the real renderer over every batch"),
    ("browser", "andOneBatchFitsTheFrameBudget",
     "and one batch's render fits the frame budget"),
    ("browser", "thePageKeptPresentingWhileTheProcessDrew",
     "the page kept presenting frames while the process drew"),
)

M33_LABELS = (
    "page isolated",
    "the page raised no error",
    "no process faulted",
) + tuple(label for _, _, label in _M33_CLAUSES) + (
    "the page's own verdict is ok",
    "served m33.html",
    "document COOP",
    "document COEP",
)

READ_M33 = """(() => {
  const M = globalThis.M33 || {}
  return {
    state: String(M.state || ''),
    verdict: String(M.verdict || ''),
    phase: String(M.phase || ''),
    isolated: M.isolated === true,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map(String),
    notes: (M.notes || []).map(String),
    proofs: M.proofs || {},
    readings: M.readings || {},
  }
})()"""

M33_SHAPE = {
    "state": str, "verdict": str, "phase": str, "isolated": bool,
    "errors": list, "faults": list, "notes": list, "proofs": dict, "readings": dict,
}

#: The readings worth attaching to a failed clause: the two accounts' headline figures, what the
#: canvas had on it, and the browser-only costs. The whole reading is the four costs plus two
#: forty-key accounts, and most of it says nothing about why a clause turned.
_M33_ACCOUNT_KEYS = (
    "exit", "why", "strips", "rows", "bytes", "chunks", "appendCopy", "frameBytes",
    "syscallsPerFrame", "frames", "want", "interval", "ms", "fps", "meanMs", "p95Ms", "maxMs",
    "fillMs", "callMs", "sleepMs", "lateFrames", "refusals", "syscalls", "syscallMs",
    "kernelMs", "kernelCalls", "kernelWhy", "blits", "blitsUnbacked", "win", "fd", "objs",
)

#: What `--negative one-object-frame` must break: the shape, and the blit count that follows from
#: it. Five labels, and the narrowness is the whole value of this control.
#:
#: `-s 1` asks the program for ONE whole-frame data object instead of four strips, which is the
#: shape `src/bin/fbtest.mjs`' own header argues against: `src/libos/syscall.mjs`'s `dataobjSet`
#: splits a payload above `MAX_INLINE` into a replacing chunk and `DOBJ_F_APPEND` chunks after it,
#: and `DataMgr.set` reallocates and recopies the whole held payload on every append - 0 + 65,404
#: + 130,808 + 196,212 = 392,424 bytes a frame, which `shapeOf(1).appendCopy` derives and
#: `bench/m33-fb/probe.mjs` §10 measures as real time.
#:
#: What must hold is the informative half, and it is why this control is worth having over a
#: payload-dropping one. One object is five syscalls a frame too - four append chunks and one draw
#: against four replacing sets and one draw - so `the shape derives five syscalls a frame` and `and
#: the program's own histogram counted exactly that many` are green in both worlds, and so are the
#: fps clauses, the pixel clauses and the renderer's own cost. The recopy is invisible in the call
#: count and visible only in the bytes, which is exactly the reading a check over syscalls alone
#: would miss: a reader who saw only the call count would conclude the strips buy nothing.
#:
#: It is a world the program is in and not a mutation of the page: `?one_object=1` is forwarded to
#: all three phases' argv through the page's one `argvFor`, so the measured subject is the program
#: running in the other shape rather than this page's arithmetic about it.
_ONE_OBJECT_FRAME_FAILS = (
    "the frame is four strips and each is one byte region",
    "so no payload is ever appended to",
    "four long-lived objects are rewritten in place",
    "four blits land in every batch",
    "the page's own verdict is ok",
)

# M37: a software renderer, in a browser, drawing through the syscall channel.
#
# M33 priced the CHANNEL and used the cheapest per-pixel generator there is, deliberately, so the
# generator would not hide the channel behind itself. This is the other half: a real renderer -- a
# Doom map walked one screen column at a time -- with all four of the browser's costs in the figure.
#
# `bench/m37-doom/assets.mjs` is the measurement under node, 34 clauses, and it says in its own
# output why it cannot be the answer: node has no `Atomics.wait` park, no `dataobj_set` across the
# shared buffer, no `putImageData` and no compositor. Only a served page prices those.

M37_TIMEOUT = 240.0
M37_DOCUMENT = "/www/m37.html?proofs=1"

M37_READY = ("(() => { const M = globalThis.M37 || {}; const s = M.state; "
             "return (s === 'done' || s === 'failed' || s === 'aborted' || s === 'error') "
             "? 1 : 0 })()")

#: Every clause the page publishes, as `(proof, key, label)`, on `_M33_CLAUSES`' model: the labels
#: this check records and the keys it reads come out of one table, and the body REFUSES a key the
#: page did not publish rather than recording an expectation about nothing. The page's keys are
#: sentences, so key and label coincide -- which is the page's own naming and not a shortcut here.
_M37_CLAUSES = (
    # PROOF 1: two readings of one file agree. The process came through the filesystem and the page
    # through `fetch`, so a figure that matches across both is a figure about the file.
    ("wad", "the program read the whole file",
     "the program read the whole WAD"),
    ("wad", "and found the lumps the page found",
     "and found the lumps the page found"),
    ("wad", "and the same line count", "and the same line count"),
    ("wad", "and the same sector count", "and the same sector count"),
    ("wad", "and the same thing count", "and the same thing count"),
    ("wad", "and the same BSP", "and the same BSP"),
    ("wad", "and started where the map says", "and the eye started where the map says"),
    # PROOF 2: a frame was drawn, and the shape of the work is a BSP walk's -- two drawing passes
    # over a tree, which is what makes it Doom's renderer rather than a ray caster.
    ("render", "it drew every frame it was asked for", "it drew every frame it was asked for"),
    ("render", "at a rate above zero", "at a rate above zero"),
    ("render", "it drew wall columns", "it drew wall columns"),
    ("render", "and filled visplanes", "and filled visplanes"),
    ("render", "and drew sprites", "and drew sprites"),
    ("render", "the BSP descent reached more than one subsector a frame",
     "the BSP descent reached more than one subsector a frame"),
    ("render", "segments a frame match the node figure",
     "segments a frame match the node figure"),
    ("render", "and the page renders the same count", "and the page renders the same count"),
    ("render", "no visplane span was written over another",
     "no visplane span was written over another"),
    ("render", "every flat the map names resolved", "every flat the map names resolved"),
    ("render", "nothing was refused", "nothing was refused"),
    # PROOF 3: the four costs node could not price, as a frame time in a real browser.
    ("browser", "a paced run met its pace", "a paced run met its pace"),
    ("browser", "an unpaced run is faster than a paced one",
     "an unpaced run is faster than a paced one"),
    ("browser", "render time is accounted separately from call time",
     "render time is accounted apart from call time"),
    ("browser", "the browser frame fits the shipped pace",
     "the browser frame fits the shipped pace"),
    ("browser", "and its p95 fits too", "and its p95 fits too"),
    # PROOF 4: a key reached the process, and a turn is a rotation about the eye.
    ("keys", "every press reached the process", "every press reached the process"),
    ("keys", "and none of them was unrecognised", "and none of them was unrecognised"),
    ("keys", "the eye turned", "the eye turned"),
    ("keys", "and it turned left", "and it turned left"),
    ("keys", "and turning did not move it", "and turning did not move the eye"),
    ("keys", "and nothing was walked", "and turning walked nothing"),
    # PROOF 5: the pixels a reader would see, read back off the canvas the browser painted.
    ("pixels", "the window opened and warmed up", "the live window opened and warmed up"),
    ("pixels", "every strip on screen carries written pixels",
     "every strip on screen carries written pixels"),
    ("pixels", "every sampled pixel is the one the page rendered",
     "every sampled pixel is the one the page rendered"),
    ("pixels", "and the sample is not one flat colour", "and the sample is not one flat colour"),
    ("pixels", "typing changed the picture", "typing changed the picture"),
)

M37_LABELS = (
    "page isolated",
    "the page raised no error",
    "no process faulted",
) + tuple(label for _, _, label in _M37_CLAUSES) + (
    "the page's own verdict is ok",
    "served m37.html",
    "document COOP",
    "document COEP",
)

READ_M37 = """(() => {
  const M = globalThis.M37 || {}
  return {
    state: String(M.state || ''),
    verdict: String(M.verdict || ''),
    phase: String(M.phase || ''),
    isolated: M.isolated === true,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map(String),
    notes: (M.notes || []).map(String),
    proofs: M.proofs || {},
    readings: M.readings || {},
  }
})()"""

M37_SHAPE = {
    "state": str, "verdict": str, "phase": str, "isolated": bool,
    "errors": list, "faults": list, "notes": list, "proofs": dict, "readings": dict,
}

#: The account fields worth attaching to a failed clause. An account carries forty-odd and most of
#: them say nothing about why a clause turned.
_M37_ACCOUNT_KEYS = (
    "exit", "why", "wad", "map", "bytes", "lumps", "lines", "sectors", "things", "nodes",
    "subsectors", "frames", "interval", "ms", "fps", "meanMs", "p95Ms", "maxMs",
    "renderMs", "callMs", "sleepMs", "lateFrames",
    "segs", "subsDrawn", "planes", "wallPixels", "planePixels", "spritePixels", "sprites",
    "missingFlats", "planeSpanClobbers",
    "keys", "unknownKeys", "moves", "slides", "refusedMoves", "uses", "usesFired", "refusals",
    "startX", "startY", "startAng", "camX", "camY", "camAng",
)

#: The needle is the whole line, because `const at = ` appears twice in that file -- once in
#: `parseWad`, reading the directory offset out of the header. `_patch_tree` refuses a needle with
#: more than one occurrence, so a shorter one would raise FIXTURE rather than patch the wrong line,
#: but the line is what carries the meaning anyway.
_STRIP_ROW = "const dst = BITMAP_HEADER + (y - top) * W * 4;"
_FRAME_ROW = "const dst = BITMAP_HEADER + y * W * 4;"


def _m37_frame_row_offset(source: pathlib.Path) -> pathlib.Path:
    return _patch_tree(source, "src/bin/doom.mjs", _STRIP_ROW, _FRAME_ROW)


#: What `--negative frame-row-offset` must break: the picture, and nothing else.
#:
#: A frame is four strips and each strip is its own bitmap payload, so a row's address inside a
#: payload is its position WITHIN its strip. Indexing by the frame row instead writes rows 0..49 of
#: the frame into all four payloads and never touches rows 50..199 of any of them -- a quarter of
#: the frame drawn four times over, measured by `bench/m37-doom/assets.mjs --control
#: strip-row-offset` as `16000,0,0,0 of 64000` against `16000,16000,16000,16000 of 64000`.
#:
#: What must hold is most of the check, and that is the value of this control over a
#: renderer-breaking one. The BSP walk and both drawing passes are untouched, so the segment count,
#: the subsector count, the visplane count, every pixel count, the frame rate and both frame times
#: are IDENTICAL in both worlds -- `renderFrame` fills `r.frame` correctly and only the conversion
#: into payloads is wrong. Keys still reach the process and the eye still turns without moving.
#:
#: Three labels, and the set was arrived at in two corrections rather than written down once.
#:
#: The clause that catches it is NOT the comparison, and the first declaration of this control had
#: that backwards. `www/m37.html` imports `renderFrame` from the
#: SERVED `src/bin/doom.mjs`, deliberately -- a page with its own copy of the arithmetic is the
#: duplication the single-definition rule forbids -- so a patch to that file moves the page's
#: expectation and the program's output TOGETHER and `every sampled pixel is the one the page
#: rendered` HOLDS. The registry gate reported exactly that: one declared label that held, one
#: undeclared label that failed.
#:
#: What fails is `every strip on screen carries written pixels`, which is the clause that names the
#: defect, and `and the sample is not one flat colour`, which catches it by consequence. The second
#: was the only red the first draft of this control had, and a critic pointed out that it is
#: load-bearing by accident: three quarters of the frame being unwritten makes the sample flat for
#: a reason that would evaporate if the lattice moved or the frame filled differently, leaving a
#: clause that passes while testing nothing. The suggested fix -- sample only the rows the strip
#: writes -- is wrong here and measuring says why: under this patch strip 0 is drawn CORRECTLY and
#: the other three are dropped, so a sample confined to strip 0 agrees in both worlds and the
#: control would move nothing but the verdict.
#:
#: So the clause added instead reads ALPHA, one point per strip at its middle row. `encodeBitmap`
#: zero-fills and `renderFrame` fills every column from ceiling to floor, measured at 16,000 of
#: 16,000 pixels per strip at alpha 255, so an alpha of 0 is a payload nothing was written into.
#: Under this patch every write for strips 1 to 3 goes past the end of a 50-row buffer, where an
#: out-of-bounds assignment is dropped. That is the defect named rather than inferred, and it does
#: not depend on which rows a lattice happens to hit.
#:
#: The THIRD correction removed the flat-colour clause from the declared set, and adding the alpha
#: clause is what caused it. Reading alpha meant sampling one point per strip, which puts
#: strip 0 -- the strip this patch draws CORRECTLY -- into the sample, so the broken world's
#: sample carries
#: that strip's real content: 6 distinct colours over 25 matches with 5 moved, measured
#: 2026-12-14. The clause therefore HOLDS under this control, the registry gate refused the run
#: for exactly that reason, and the critic's observation was right about the mechanism while being
#: wrong about which clause to change. An anti-vacuity guard is not a consequence of this defect
#: and MUST NOT be declared as one; it still earns its place in the check, where a flat frame
#: compared against a flat frame would otherwise satisfy 25 matches.
#:
#: So the browser's pixel comparison is a check on the CHANNEL -- a blit that did not land, a strip
#: the page drew at the wrong offset, a payload that did not cross -- and not on the program's
#: addressing. The addressing is gated where a reader with an INDEPENDENT reader exists:
#: `bench/m37-doom/assets.mjs --control strip-row-offset`, whose `pixelAt` is deliberately not the
#: writer's arithmetic. The two halves are not substitutes and this control is what showed it.
_FRAME_ROW_OFFSET_FAILS = (
    "every strip on screen carries written pixels",
    "the page's own verdict is ok",
)


# M36: the four observability programs, as programs, with a renderer between them and the reader.
#
# What this check adds, and it is the only reason it is registered. `bench/syscount/`,
# `bench/fs-observe/` and `bench/wchan/` hold every clause about these programs' logic, over
# real kernel objects in plain node, and every one asserts what a program COMPUTED. None can
# assert that a reader sees it: there is no canvas in node, so the display list, the kernel's
# validation of it and `Surface.replay` are absent from those runs. These clauses read
# `Surface.runs` - the renderer's own record of what it put on the canvas - and nothing else.

M36_TIMEOUT = 180.0
M36_DOCUMENT = "/www/m36.html?proofs=1"

M36_READY = ("(() => { const M = globalThis.M36 || {}; const s = M.state; "
             "return (s === 'done' || s === 'failed' || s === 'aborted' || s === 'error') "
             "? 1 : 0 })()")

#: The four, and the band each one alone draws. Stated here and asserted against the program's own
#: constant by `_m36_titles`, which is constraint 380: a title this table and the program disagree
#: about would make `entryTitled` match nothing, and "no window was found" is what a program that
#: never opened one looks like. So the two are compared rather than trusted.
_M36_PROGRAMS = (
    ("syscount", "Kernel activity"),
    ("debugfs", "debugfs /"),
    ("wchan", "Wait channels"),
)

#: One clause per program per claim, named per program. A single clause counting them would go red
#: by one and name none of them, and "which one" is the reader's next question every time.
_M36_CLAUSES = tuple(
    ("windows", "%sOpenedAWindow" % name, "%s opened a window of its own" % name)
    for name, _ in _M36_PROGRAMS
) + tuple(
    ("windows", "%sGotASurface" % name, "...and %s got a surface with a non-zero box" % name)
    for name, _ in _M36_PROGRAMS
) + tuple(
    ("drawn", "%sDrewItsOwnBand" % name, "%s drew a band only %s draws" % (name, name))
    for name, _ in _M36_PROGRAMS
) + (
    # The claim no per-program clause can make: windows drawing identical bytes would satisfy
    # every clause above while being one view rendered over.
    ("distinct", "theSurfacesAreDifferentReadings",
     "the surfaces are that many different readings"),
    ("distinct", "everyOneDrewSomething", "and every one of them drew something"),
    # The boundary half, which `--negative inert` must NOT move.
    ("boundary", "allRanAsProcesses", "all of them ran as processes with pids of their own"),
    ("boundary", "theyAreSeparateProcessesAndNotOne",
     "and they are that many processes and not one"),
    ("boundary", "noneFaulted", "and none of them faulted"),
    ("boundary", "theyAreOrdinaryProgramsInUsrBin",
     "and each is an ordinary program in /usr/bin"),
)

M36_LABELS = (
    "page isolated",
    "the page raised no error",
    "no process faulted",
    "the window titles are the programs' own",
) + tuple(label for _, _, label in _M36_CLAUSES) + (
    "the page's own verdict is ok",
    "served m36.html",
    "document COOP",
    "document COEP",
)

READ_M36 = """(() => {
  const M = globalThis.M36 || {}
  return {
    state: String(M.state || ''),
    verdict: String(M.verdict || ''),
    phase: String(M.phase || ''),
    isolated: M.isolated === true,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map(String),
    notes: (M.notes || []).map(String),
    proofs: M.proofs || {},
    readings: M.readings || {},
  }
})()"""

M36_SHAPE = {
    "state": str, "verdict": str, "phase": str, "isolated": bool,
    "errors": list, "faults": list, "notes": list, "proofs": dict, "readings": dict,
}

#: What `--negative inert` must break, and the narrowness is the whole value of this control.
#:
#: Fourteen labels, and two of the sixteen candidates are deliberately absent for two different
#: reasons. Both exclusions were found by running the control, not by reasoning about it.
#:
#: The four `boundary` clauses are out because the control is not supposed to move them: a program
#: that refused an unknown flag and exited still got a pid and still ran under the stripped realm,
#: so those stay green here and go red under `--no-isolation`. That is what separates "the
#: frame is empty" from "there is no kernel".
#:
#: `the surfaces are that many different readings` is out because it holds, and the control is
#: what found that. It is scored over the surfaces that drew ANYTHING, so that it is a clause
#: about distinctness and not a second clause about drawing — and when nothing drew, the set and
#: the list are both empty and `0 === 0` is true. Declaring it here produced exactly the gate this
#: suite has for the case: "it HELD under this control, so whatever turned the check red is not
#: the thing this control is named for." Its partner `and every one of them drew something` is
#: the clause
#: that moves, and leaving the vacuous one declared would have been a control that passed while
#: verifying one clause less than it claimed.
_INERT_FAILS = tuple(
    "%s opened a window of its own" % name for name, _ in _M36_PROGRAMS
) + tuple(
    "...and %s got a surface with a non-zero box" % name for name, _ in _M36_PROGRAMS
) + tuple(
    "%s drew a band only %s draws" % (name, name) for name, _ in _M36_PROGRAMS
) + (
    "and every one of them drew something",
    "the page's own verdict is ok",
)


def _m36_titles() -> Optional[str]:
    """Each program's `win_create` title, read out of its own source and compared with the table.

    CONSTRAINT 380: a string this harness uses to FIND something must be derived from, or asserted
    against, the thing it names. `entryTitled` matches on the title, so a program renaming its
    window makes the search return nothing - and "no window was found" is indistinguishable from a
    program that never opened one. Without this the whole check would go red and point at the
    kernel.

    Returns None when every title matches, or a sentence naming the first mismatch.
    """
    for name, want in _M36_PROGRAMS:
        path = REPO / "src" / "bin" / ("%s.mjs" % name)
        if not path.exists():
            return "src/bin/%s.mjs does not exist, so %r names nothing" % (name, want)
        text = path.read_text(encoding="utf-8")
        # The `title:` field of the program's own `win_create` spec. Both quote styles and a
        # template literal, because `debugfs` builds its title from an operand.
        found = re.search(r"""title:\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)""", text)
        if not found:
            return "src/bin/%s.mjs names no `title:` in a win_create spec" % name
        got = next(g for g in found.groups() if g is not None)
        # `debugfs` spells its own as a template: `${NAME} ${root}`, with root defaulting to "/".
        if "${" in got:
            got = got.replace("${NAME}", name).replace("${root}", "/")
        if got != want:
            return ("src/bin/%s.mjs opens its window as %r and this table says %r, so the page "
                    "would search for a window that does not exist" % (name, got, want))
    return None


# M38: the screen saver, as a process, and the half no node probe can reach.
#
# `bench/m38-screensaver/probe.mjs` holds 65 clauses over the real WinMgr with an injected clock, the
# real /proc/idle codec, the real `Win.boxForState` EXPRESSION and the real emitter. What it cannot
# have is a frame and a renderer, and `boxForState` being called on a prototype over a hand-built
# receiver is the sharpest version of that gap: it measures the expression and says nothing about
# whether a window took the box it returns.
#
# Running this page is what found four defects the probe could not: a saver box with no origin
# (`data-x="undefined"`, so every reader got NaN while the frame still LOOKED right), an inline
# z-index from the stack overriding the role's stylesheet rule so the saver painted UNDER the
# taskbar, `win-stack` arriving before `win-role` so the lift was applied against the old role, and
# a key dispatched at an element carrying no listener.

M38_TIMEOUT = 180.0
M38_DOCUMENT = "/www/m38.html?proofs=1"

M38_READY = ("(() => { const M = globalThis.M38 || {}; const s = M.state; "
             "return (s === 'done' || s === 'failed' || s === 'aborted' || s === 'error') "
             "? 1 : 0 })()")

#: Every clause the page publishes, as (proof, key, label). The page's keys and this table are two
#: halves of one contract, so a key renamed on either side turns the check BROKEN rather than
#: quietly recording an expectation about nothing.
_M38_CLAUSES = (
    ("blanked", "aWindowHoldsTheScreenSaverRole", "a window holds the screen-saver role"),
    ("blanked", "itGotASurface", "and it got a surface with a non-zero box"),
    ("covers", "itCoversTheWholeDesktopAndNotTheWorkArea",
     "the saver covers the whole desktop and not the work area"),
    #: The clause that makes the one above non-vacuous. With a zero strip the work area IS the
    #: desktop and the comparison says nothing at all.
    ("covers", "theShellReallyReservedAStrip", "and the shell really reserved a strip"),
    ("covers", "itPaintsAboveTheTaskbar", "and it paints above the taskbar"),
    #: Covered and REMOVED are different states, and a shell that deleted its own taskbar would
    #: satisfy every clause above.
    ("covers", "theTaskbarIsStillInTheDocument", "and the taskbar is still in the document"),
    #: Lines and not ops. 97 `DL_CLEAR`s have the same op count as one Mystify frame, which is
    #: CLAUDE.md's inert frame arriving as a number instead of a picture.
    ("drawn", "theSurfaceCarriesLines", "the surface carries lines the renderer recorded"),
    ("drawn", "itDrewMoreThanOneClosedShape", "and more than one closed shape"),
    ("drawn", "itRepainted", "and it repainted rather than drawing once"),
    ("dismissed", "thereWasAnotherWindowToAimAt", "there was another window to aim a key at"),
    ("dismissed", "aKeyAtAnotherWindowTookTheSaverDown",
     "a key at ANOTHER window took the saver down"),
    ("dismissed", "andTheKernelCountedTheKey", "and the kernel counted the key"),
    ("dismissed", "bothReadingsOfTheCountWereObtained",
     "and both readings of the count were obtained"),
    #: The boundary half, which `--negative saver-draws-nothing` must NOT move.
    ("boundary", "itRanAsAProcess", "the saver ran as a process with a pid of its own"),
    ("boundary", "itDidNotFault", "and it did not fault"),
    ("boundary", "itIsAnOrdinaryProgramInUsrBin", "and it is an ordinary program in /usr/bin"),
)

M38_LABELS = (
    "page isolated",
    "the page raised no error",
    "no process faulted",
) + tuple(label for _, _, label in _M38_CLAUSES) + (
    "the page's own verdict is ok",
    "served m38.html",
    "document COOP",
    "document COEP",
)

READ_M38 = """(() => {
  const M = globalThis.M38 || {}
  return {
    state: String(M.state || ''),
    verdict: String(M.verdict || ''),
    phase: String(M.phase || ''),
    isolated: M.isolated === true,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map(String),
    notes: (M.notes || []).map(String),
    proofs: M.proofs || {},
    readings: M.readings || {},
  }
})()"""

M38_SHAPE = {
    "state": str, "verdict": str, "phase": str, "isolated": bool,
    "errors": list, "faults": list, "notes": list, "proofs": dict, "readings": dict,
}

#: What `--negative saver-draws-nothing` must break, and the narrowness is the whole value of it.
#:
#: Nine of the sixteen clauses, and the seven that are absent are absent for three reasons, every
#: one of them established by RUNNING the control rather than by reasoning about it:
#:
#: The three `boundary` clauses are out because the control is not supposed to move them: a program
#: that refused an unknown flag and exited still got a pid and still ran under the stripped realm.
#: That is what separates "no saver appeared" from "there is no kernel", which is `--no-isolation`.
#:
#: `and the shell really reserved a strip` and `and the taskbar is still in the document` are out
#: because they are about the DESKTOP and not about the saver. A control that moved them would be
#: saying it had broken the shell, which is not what it is named for.
#:
#: `and both readings of the count were obtained` is out, and the first run of this control is what
#: found it: the page's `why` was carrying the "nothing to dismiss" skip as well as a real reading
#: failure, so the clause moved and the control could not tell "the counter cannot be read" from
#: "there was nothing to come down". The page now keeps those apart.
_SAVER_DRAWS_NOTHING_FAILS = (
    "a window holds the screen-saver role",
    "and it got a surface with a non-zero box",
    "the saver covers the whole desktop and not the work area",
    "and it paints above the taskbar",
    "the surface carries lines the renderer recorded",
    "and more than one closed shape",
    "and it repainted rather than drawing once",
    "a key at ANOTHER window took the saver down",
    "and the kernel counted the key",
    "the page's own verdict is ok",
)


_THUMB_AT_TOP_FAILS = (
    "and at the bottom when the view is",
    "and one measured notch moves it strictly between the two",
    "and the thumb came down with it",
    "and the thumb came back with it",
    "and the horizontal thumb came with it",
    "the page's own verdict is ok",
)

#: What HOLDING A PIXEL INSTEAD OF A CELL must break: constraint 284's own defect, restored.
#:
#: SIX CLAUSES, AND THE SET WAS RESCOPED ON A MEASUREMENT. The first declaration named four — the
#: entry is not a cell, it is not the cell the quantizer resolved, the item is not drawn on that
#: cell, and the resize leaves two items overlapping — on the reasoning that a PIXEL survives a
#: re-list and a resize by definition. The run disagreed, and the reason is the one that matters: a
#: loose entry is drawn at a point INSIDE NO CELL, so `cellOfItem` answers `null` and the arranged
#: item drops out of the layout reading entirely (measured: `indexBefore: -1`, `cellBefore: null`,
#: and a names list of 11 where the grid holds 13). A reader cannot say which square the icon is on
#: because it is not on one. So the two survival clauses go too, and the honest sentence is that
#: this control moves the whole WHERE-IS-IT half of proof 2.
#:
#: WHAT STILL HOLDS IS WHAT KEEPS IT ABOUT THE UNIT: proof 1 entirely, because the grid arithmetic
#: is untouched; `two in-window drags arranged two items`, because both drops reached `arrangeDrop`
#: and `arrangements` counts the GESTURES; `and every item is drawn in the box the program reported
#: for it`, because `boxOfCell` renders a loose point and a cell into the same rectangle and the
#: program drew where it said it would; and proof 3 entirely, because what a tidy drag does to the
#: FILESYSTEM is nothing in either world.
_ARRANGE_HOLDS_PIXEL_FAILS = (
    "and the arrangement holds a CELL and not a pixel",
    "and the cell is the one the program's own quantizer resolves that release to",
    "and the item is drawn on that cell",
    "the arrangement survived a re-list that renumbered every row",
    "and the resize re-laid the others out around it",
    "and no two items overlap after it",
    "the page's own verdict is ok",
)

#: What CONFLATING THE TWO GESTURES must break: the filesystem half of proof 3, and the arrangement
#: it takes with it.
#:
#: IT IS WIDER THAN THE CONTROL IT IS NAMED FOR AND THE REASON IS A CONSEQUENCE RATHER THAN A SCOPING
#: FAILURE. Conflating the gestures does not only move a file: the moved row LEAVES the listing, and
#: `commitRows` prunes an arrangement whose name has no row — so an arranged icon that a tidy gesture
#: moved is an arranged icon that no longer exists. That is the defect seen whole, and a control that
#: hid it would be understating what the conflation costs.
#:
#: TEN, AND THE TENTH WAS RESCOPED ON A MEASUREMENT. `and the original left the directory it was in`
#: was declared as holding, since the MOVE gesture's own half of this run is untouched — and it went
#: red, correctly: that clause carries a guard that the directory still holds `ITEMS` rows, which is
#: there precisely so it cannot pass for a directory that lost everything. Under this world the
#: directory lost two more rows than the move took (measured `listed: 11` against 13), and the guard
#: is what notices. The clause is doing the job it was written for, so it belongs in this set rather
#: than being loosened out of it.
_TIDY_MOVES_FILE_FAILS = (
    "and the arrangement holds a CELL and not a pixel",
    "and the cell is the one the program's own quantizer resolves that release to",
    "and the item is drawn on that cell",
    "the arrangement survived a re-list that renumbered every row",
    "and the resize re-laid the others out around it",
    "the tidy drag moved no file",
    "and it put nothing in the Bin",
    "and the original left the directory it was in",
    "and the three gestures are two arrangements and one move",
    "the page's own verdict is ok",
)

#: What A PROOF THAT KEEPS WHAT IT MADE must break, and it is exactly ONE clause.
#:
#: THE ONE CONTROL IN THIS SUITE AIMED AT THE HARNESS AND NOT AT THE PRODUCT, and the narrowest set
#: in it. Nothing this page asserts about the grid, the arrangement or the two gestures depends on
#: the removal — every one of those readings is taken before it — so a control that moved any of
#: them would mean the cleanup had been put in the wrong place.
#:
#: AND THE VERDICT HOLDS, which is the declaration a reader should check first: the cleanup is
#: deliberately NOT scored into a proof. A page's verdict is about the milestone, and whether the
#: harness tidied up is about the harness.
_LEAVES_ITS_TREE_FAILS = (
    "the proofs left nothing in the shared session tree",
)

_M27_CLAUSES = (
    "the parent starts without the names this proof writes",
    "the parent can set a variable",
    "and a second one it will later change",
    "two pipes",
    "the child program installed into the filesystem",
    "the child spawned",
    "the child announced that it had set its own variable",
    "the child is ALIVE and holds its own map, so no clause below can pass over an empty one",
    "CLAUSE 1 — the kernel's map for the child carries what the parent set BEFORE the spawn",
    "CLAUSE 2 — the child's own variable is NOT in its parent's map",
    "and the parent's own env_get for it is ENOENT",
    "while the CHILD does hold it, so clause 2 is not green over an absent write",
    "the parent can set a variable after the spawn",
    "and change one the child inherited",
    "the child is STILL alive after the parent's later set",
    "CLAUSE 3 — the parent's LATER variable is NOT in the child's kernel map",
    "CLAUSE 4 — the child's inherited value does not follow the parent CHANGING it",
    "the parent released the child",
    "the child's barrier read returned exactly the one byte the parent sent",
    "the child could set a variable of its own",
    "CLAUSE 1, from INSIDE the child — its own env_get answers the inherited value",
    "CLAUSE 3, from INSIDE the child — its own env_get for the parent's later name is ENOENT",
    "CLAUSE 4, from INSIDE the child — its own env_get still answers the inherited value",
    "the child exited cleanly",
    "the dead child's environment was RELEASED at teardown, not held for its quarantine",
)

M27_LABELS = (
    "page isolated",
    "kernel isolated",
    "the kernel raised no error",
    "no process faulted",
    "the control the page reports is the one asked for",
) + _M27_CLAUSES + (
    "the page's own verdict is ok",
)
# NO `document COOP` / `document COEP` ROWS, for `M24_LABELS`' reason: the declared inventory must
# match what the body asserts. Isolation is carried by `requires_isolation=True` and by the
# `no-isolation` control, which takes the whole check away rather than one header at a time.

#: WHAT A SHARED MAP MUST BREAK: every DIVERGENCE clause, from both sides, and nothing else.
#:
#: CLAUSE 1 IS NOT IN THIS SET AND THAT IS THE POINT. A share still inherits, so the child still
#: sees what its parent set before the spawn — which is why "the child saw it" cannot be the
#: evidence that the copy is right. Measured: 6 of 25 move, and both clause-1 readings stay green.
#:
#: `and the parent's own env_get for it is ENOENT` is in it because under a share the child's own
#: `export` really is in the parent, so the parent's `env_get` answers a value where it owed ENOENT.
_ENV_SHARED_FAILS = (
    "CLAUSE 2 — the child's own variable is NOT in its parent's map",
    "and the parent's own env_get for it is ENOENT",
    "CLAUSE 3 — the parent's LATER variable is NOT in the child's kernel map",
    "CLAUSE 4 — the child's inherited value does not follow the parent CHANGING it",
    "CLAUSE 3, from INSIDE the child — its own env_get for the parent's later name is ENOENT",
    "CLAUSE 4, from INSIDE the child — its own env_get still answers the inherited value",
    # THE PAGE'S OWN VERDICT GOES WITH THEM, and it is here because the control's GATE said so
    # rather than because it was predicted: `row.ok` is the AND over every clause, so six red
    # clauses make it false by construction. Declaring it held was simply wrong, and `--negative
    # env-shared` reported exactly that — "recorded `the page's own verdict is ok` and it FAILED
    # under this control, which the control claims not to touch" — then exited 4.
    "the page's own verdict is ok",
)


#: The ONE line in `src/bin/files.mjs`'s `WEV_DROP` self-drop branch that says a tidy gesture landed
#: nothing, and what the conflated world says instead.
#:
#: `into: "/"` IS WHAT MAKES THE SOURCE COMPLETE THE MOVE, and it is the smallest edit that produces
#: the world. `WEV_DRAG_DONE` reads `lastDrop` and bins the original only when the drop
#: `landed > 0` and `into !== dir` — the test is what the drop DID and not where it went, which is
#: that branch's own docstring — so one record claiming a landing elsewhere is a tidy gesture that
#: moves the file. The program has NO flag for this and must not grow one: a mode that conflates a
#: picture with a filesystem operation is not something anybody would ship.
_TIDY_LANDED_NOTHING = "lastDrop = { into, landed: 0 };"
_TIDY_LANDED_ELSEWHERE = 'lastDrop = { into: "/", landed: 1 };'


def _m25_tidy_moves_file(source: pathlib.Path) -> pathlib.Path:
    """A drag that tidies an icon MOVES the file, which is the two gestures conflated.

    THE SERVED BYTES AND NOT AN ARGV FLAG, because `src/bin/files.mjs` has none and must not: every
    other M20/M21/M25 world is a flag that program declares, and this one is a defect rather than a
    mode. Patching the one record that says "this drop landed nothing in its own directory" is the
    whole of it.
    """
    return _patch_tree(source, "src/bin/files.mjs", _TIDY_LANDED_NOTHING,
                       _TIDY_LANDED_ELSEWHERE)


UPLOAD_LABELS = (
    "page isolated",
    "the kernel raised no error",
    "no process faulted",
    "the dragover default is refused, so the browser cannot navigate to the file",
    "the drop's own default is refused too",
    "the page read the bytes off both files",
    "the kernel delivered the drop to the desktop window",
    "the kernel staged both files, including the zero-byte one",
    "nothing in the good selection was refused",
    "a second process lists both dropped files in the desktop folder",
    "and reads back the reader's own bytes",
    "the desktop DRAWS the file a reader dropped",
    "a file over the ceiling is refused EFBIG, by name and naming the file",
    "a name carrying a path separator is refused EINVAL, by name",
    "the oversized drop landed nothing at all",
    "it is STILL on the desktop after a reload",
    "and a second process still reads its bytes after the reload",
    "two files of one name: the first lands and the second is refused EINVAL",
    "...and the kernel survived reporting it",
    "the proof left nothing of its own in the shared session tree",
    "document COOP",
    "document COEP",
)


#: M28's control: the staged bytes get the data object's lifetime back.
#:
#: THE SMALLEST EDIT THAT PRODUCES THE WORLD is to reclaim at the moment of delivery rather than
#: when the spool pushes the gesture out. That is observationally the first design — the object is
#: handed to the target and its bytes are gone — without needing the `onFree` hook back.
_SPOOL_PUSH = "    this.spool.push({ dir, names });\n    this.stats.spooled = this.spool.length;"
_SPOOL_FREED = ("    this.#reclaim(fs, dir, names);\n"
                "    this.spool.push({ dir, names });\n"
                "    this.stats.spooled = this.spool.length;")

#: WHAT MUST FALL, NAMED. Everything downstream of the staged file still existing when the
#: receiving program reads it: the volume, the bytes, the drawn icon, and both halves of the
#: reload. WHAT MUST HOLD is the kernel's own half — the `dragover` guard, the page's read, the
#: delivery, the staging and both refusals — because none of it is changed.
_STAGE_FREED_FAILS = (
    "a second process lists both dropped files in the desktop folder",
    "and reads back the reader's own bytes",
    "the desktop DRAWS the file a reader dropped",
    "it is STILL on the desktop after a reload",
    "and a second process still reads its bytes after the reload",
)


#: M28's second control: the refusal counter reads an identifier no scope declares.
#:
#: THE NEEDLE IS THE LINE THE FIX INTRODUCED, so an edit to that arm makes `_patch_tree` refuse
#: rather than letting a control that patches nothing report a world it never produced.
_COUNTER_AT = "else if (at === -ENAMETOOLONG) this.stats.refusedLongName += 1;"
_COUNTER_R = "else if (r === -ENAMETOOLONG) this.stats.refusedLongName += 1;"
_COUNTER_UNDECLARED_FAILS = (
    "two files of one name: the first lands and the second is refused EINVAL",
    "...and the kernel survived reporting it",
)


def _upload_counter_undeclared(source: pathlib.Path) -> pathlib.Path:
    """The arm that counts a refused file tests `r`, which no scope declares — so reporting one
    refused file is a ReferenceError, and `handle()` turns that into a kernel `panic`."""
    return _patch_tree(source, "src/kernel/hostfiles.mjs", _COUNTER_AT, _COUNTER_R)


def _upload_stage_freed_early(source: pathlib.Path) -> pathlib.Path:
    """The staged bytes are reclaimed the moment the drop is delivered, which is the race the
    spool exists to remove. See `Control.STAGE_FREED_EARLY` for what it cost to find."""
    return _patch_tree(source, "src/kernel/hostfiles.mjs", _SPOOL_PUSH, _SPOOL_FREED)


#: M26. `arrangeDrop`'s own guard, and the guard with the DATA PATH put back in it.
#:
#: `dragged` IS SET ONLY BY A `startDrag` THAT PUBLISHED, so adding it to this test makes an
#: arrangement conditional on the dragged row having bytes to offer — which is exactly how it
#: shipped and exactly what a desktop cannot satisfy: every row in `~/Desktop` is a `SKEL_LINKS`
#: symlink (format 0 — `startDrag` refuses it by name, constraint 247) or a `.desktop` launcher.
#: One line, and it is the defect rather than an approximation of it.
_ARRANGE_GUARD = "    if (!arrangeable() || !name) return false;"
_ARRANGE_GUARD_NEEDS_BYTES = "    if (!arrangeable() || !name || !dragged) return false;"


def _m26_arrange_needs_bytes(source: pathlib.Path) -> pathlib.Path:
    """An arrangement rides the data path again, so an icon with no bytes cannot be moved.

    THE SERVED BYTES AND NOT A FLAG, for `_m25_tidy_moves_file`'s reason: `src/bin/files.mjs` has
    no switch for it and must not grow one — "you can only rearrange icons that happen to be files"
    is not a mode anybody would ship.
    """
    return _patch_tree(source, "src/bin/files.mjs", _ARRANGE_GUARD,
                       _ARRANGE_GUARD_NEEDS_BYTES)


#: What PUTTING THE ARRANGEMENT BACK ON THE DATA PATH must break, and the NARROWNESS is the whole
#: finding: of `check_m14`'s expectations only the three M26 added move, because every other drag
#: clause on that page drags a `.desktop` file — the one kind of desktop row with bytes to offer.
#: `verdict is ok` goes with them, as it does for every control that turns a clause on that page.
#:
#: `a drag of an icon with no bytes to offer opens no drag session` HOLDS, and it is the clause that
#: makes the other two readings rather than a restatement: the gesture still publishes nothing in
#: this world, so what the control removes is the ARRANGEMENT and not the refusal.
_ARRANGE_NEEDS_BYTES_FAILS = (
    "mouse ok",
    "and it moves anyway, because an arrangement is a layout and not a transfer",
    "and it takes the NEAREST free cell to where it was let go",
    "verdict is ok",
)


CONTROLS: Dict[str, NegativeControl] = {
    "no-isolation": NegativeControl(
        name="no-isolation",
        why="serve(isolate=False): no COOP/COEP, so no SharedArrayBuffer",
        serve_kwargs={"isolate": False},
        fixture=None,
        expects={"syscall": Expect(
            UNMEASURABLE,
            why="SharedArrayBuffer is not constructible outside a cross-origin isolated "
                "context, and the syscall channel IS a SharedArrayBuffer (docs/CONSTRAINTS.md "
                "constraints 1 and 31). There is no slower kernel to measure here and no "
                "degraded figure to report: www/m0.html:120-126 aborts before it boots one, so "
                "the measurement does not happen. BROKEN is the capability going away, which is "
                "why this is declared and not a FAIL - a FAIL would claim a number was taken "
                "and found wanting",
        ), "m1": Expect(
            UNMEASURABLE,
            why="same mechanism as syscall: the kernel's SAB is not constructible without "
                "COOP/COEP, so www/m1.html aborts before any proof runs. UNMEASURABLE rather "
                "than FAIL for the same reason - a FAIL would claim four verdicts were taken.",
        ), "m2": Expect(
            UNMEASURABLE,
            why="same mechanism as syscall and m1: the kernel's SAB is not constructible without "
                "COOP/COEP, so no filesystem is mounted and www/m2.html aborts before any proof "
                "runs. Measured: state 'aborted' in 0.0 s. UNMEASURABLE rather than FAIL, because "
                "a FAIL would claim three proofs were taken and found wanting.",
        ), "m4b": Expect(
            UNMEASURABLE,
            why="the same mechanism once more: without COOP/COEP there is no SAB, so no kernel "
                "boots and there is no process to give a terminal to. UNMEASURABLE rather than "
                "FAIL, because a FAIL would claim a line discipline ran and behaved wrongly.",
        ), "m5": Expect(
            UNMEASURABLE,
            why="the same mechanism once more: without COOP/COEP there is no SAB, so no kernel "
                "boots, no process exists and there is nothing to load a shell into. UNMEASURABLE "
                "rather than FAIL, because a FAIL would claim a pipeline of three processes was "
                "built and found wrong.",
        ), "m6": Expect(
            UNMEASURABLE,
            why="the same mechanism once more: without COOP/COEP there is no SAB, so no kernel "
                "boots and there is no process realm to strip. UNMEASURABLE rather than FAIL, "
                "because a FAIL would claim a program had tried to write the kernel's volume and "
                "been stopped — and nothing ran at all. Note that the POLICY is still on the wire "
                "in this phase (it is a header on src/libos/, independent of COOP/COEP) and still "
                "proves nothing here: a policy over a realm no process ever entered bounds "
                "nothing.",
        ), "m10": Expect(
            UNMEASURABLE,
            why="the same mechanism as every kernel check: without COOP/COEP there is no SAB, so "
                "no kernel boots, no process runs, no window is created and there is no clipboard "
                "to put anything on. UNMEASURABLE rather than FAIL, because a FAIL would claim "
                "bytes were offered under a format and arrived wrong - and nothing was offered at "
                "all.",
        ), "m9": Expect(
            UNMEASURABLE,
            why="the same mechanism as every kernel check: without COOP/COEP there is no SAB, so "
                "no kernel boots, no process runs and no window is created — and a modality over "
                "no windows is nothing. UNMEASURABLE rather than FAIL, because a FAIL would claim "
                "a raise was refused when nothing was ever raised.",
        ), "m12": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs and no window is framed — so there is no blurred area to account "
                "and nothing to govern. The GLASS could still be drawn, which is why the page "
                "refuses before it installs the skin. UNMEASURABLE rather than FAIL, because a "
                "FAIL would claim a desktop was accounted and degraded wrongly.",
        ), "m14": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs, no window is framed and no desktop process publishes a row — so "
                "there is nothing to snap, nothing to group and no icon to double-click. THE "
                "TASKBAR WOULD STILL BE DRAWN, which is this check's sharpest case of constraint "
                "40 and is why the page refuses before it builds a shell: a glass bar with a live "
                "clock over a convincing wallpaper is a picture of a desktop that no process is "
                "behind. UNMEASURABLE rather than FAIL, because a FAIL would claim a window was "
                "snapped and landed wrongly.",
        ), "m16": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs, no window is framed and no program ever asks for a surface — so "
                "there is no client box to measure and nothing to re-surface. A canvas could "
                "still be drawn by the page, which is why `www/m16.html` refuses before it builds "
                "a host. UNMEASURABLE rather than FAIL, because a FAIL would claim a program "
                "re-surfaced and got the unit wrong.",
        ), "m17": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs, no window is framed and no wheel record can be queued anywhere — "
                "and a list that cannot scroll clamps at nothing. A CANVAS AND A WHEEL LISTENER "
                "WOULD BOTH STILL WORK, which is this page's own case of constraint 40 and why it "
                "refuses before it builds a host: scrolling a picture of a file list is not a "
                "program receiving input. UNMEASURABLE rather than FAIL, because a FAIL would "
                "claim 300 notches were queued and counted wrongly.",
        ), "m18": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs, no window is framed and nothing receives a click or a key. There "
                "is also no FILESYSTEM, so `/tmp/m18` is never built and the fixture the three "
                "proofs navigate does not exist — the page refuses before it builds a host, for "
                "the reason www/m16.html and www/m17.html do. UNMEASURABLE rather than FAIL, "
                "because a FAIL would claim a row was double-clicked and opened the wrong thing.",
        ), "m19": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs, no window is framed and nothing receives a click, a band or a "
                "hover. There is also no FILESYSTEM, so `/tmp/m19` is never built and the "
                "eight-row tree the five proofs read does not exist — the page refuses before it "
                "builds a host. UNMEASURABLE rather than FAIL, because a FAIL would claim a "
                "40-sample hover stream was sent and the kernel counted it wrongly.",
        ), "m20": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs, no window is framed and nothing receives a right press. There is "
                "also no FILESYSTEM, so `/tmp/m20` is never built and the nine rows the verbs "
                "create, rename, paste and delete do not exist — the page refuses before it "
                "builds a host or a shell. THE SHELL IS THE SHARPEST CASE HERE: its popup is "
                "plain DOM, so a page with no kernel at all could draw a convincing context menu "
                "with the right labels in it and satisfy every geometry clause on proof 2 "
                "(constraint 40). UNMEASURABLE rather than FAIL, because a FAIL would claim a "
                "verb was run and the filesystem came back wrong.",
        ), "m21": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs, no window is framed and nothing receives a right press or a drag. "
                "There is also no FILESYSTEM and therefore no SESSION TREE — the writable copy of "
                "the read-only base is what the Bin lives in (D40) — so the Bin directory, the "
                "payloads, the origin symlinks and the four-directory fixture do not exist at "
                "all. THE SHELL IS THE SHARPEST CASE HERE, as it is for m20: its popup is plain "
                "DOM, so a page with no kernel could draw a Restore row and satisfy a clause that "
                "only read labels (constraint 40) — which is why every byte figure on this page "
                "comes out of `wc` and `grep` in separate processes. UNMEASURABLE rather than "
                "FAIL, because a FAIL would claim a row was deleted, found in the Bin and "
                "restored with the wrong bytes.",
        ), "m22": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs, no window is framed and no `desktop` process publishes a row — so "
                "there is no pinned button, no tray icon and no band to overflow. There is also no "
                "FILESYSTEM and therefore no SESSION TREE (D40), so the pin file and every path "
                "the saves write do not exist. THE SHELL IS THE SHARPEST CASE HERE, as it is for "
                "m20 and m21: the Superbar, its chevrons and the start menu are plain DOM, so a "
                "page with no kernel at all could draw a band with a pinned button in it and a "
                "menu labelled `Alt+\\``, and satisfy every clause that only read a label "
                "(constraint 40). UNMEASURABLE rather than FAIL, because a FAIL would claim a pin "
                "survived a reload and launched the wrong program.",
        ), "m23": Expect(
            UNMEASURABLE,
            why="the same mechanism, and this check's subject is the first casualty: without "
                "COOP/COEP there is no SAB, so no kernel boots, nothing holds a data object, no "
                "window has a surface and no process exists to decode a picture in. A blit is a "
                "fd into kernel-owned bytes (constraints 240, 241) and there are neither. The "
                "`files` process whose decodes every thumbnail clause reads never starts, and "
                "neither do the three `m23blit` runs. UNMEASURABLE rather than FAIL, because a "
                "FAIL would claim a payload was drawn and found to be the wrong pixels.",
        ), "m25": Expect(
            UNMEASURABLE,
            why="the same mechanism, and it takes both of this check's halves: without COOP/COEP "
                "there is no SAB, so no kernel boots, no `files` process runs, no window has a "
                "surface to drag inside and there is no session tree for a drop to land in. THE "
                "GRID ARITHMETIC WOULD STILL BE THERE, which is exactly why this must be "
                "UNMEASURABLE and not a FAIL: `FILES_METRICS`' pure functions are importable with "
                "no kernel at all, so a page could satisfy every identity clause in proof 1 over a "
                "window that does not exist (constraint 40) — and proofs 2 and 3 are about a real "
                "drag and a real file. A FAIL would claim an icon was dropped somewhere and found "
                "to have moved the wrong thing.",
        ), "upload": Expect(
            UNMEASURABLE,
            why="the same mechanism, and here it takes the gesture itself: without COOP/COEP there "
                "is no SAB, so no kernel boots, no `files --desktop` process runs and there is no "
                "window under the pointer for a drop to be delivered to. UNMEASURABLE rather than "
                "FAIL, because a FAIL would claim a reader's file was carried in and found to have "
                "landed in the wrong place — and nothing was carried at all. THE PAGE'S OWN "
                "REFUSAL is what gate N3 reads through `refusal_expr`: `www/index.html`'s "
                "preflight says which capability is missing and starts nothing (constraint 283).",
        ), "m24": Expect(
            UNMEASURABLE,
            why="the same mechanism, and it takes the installer's whole subject: without COOP/COEP "
                "there is no SAB, so no kernel boots, no volume is mounted, there is no filesystem "
                "to unpack a package into and no `sh` to run `dpkg` from. UNMEASURABLE rather than "
                "FAIL, and the distinction matters here more than most: a FAIL would claim a "
                "package was installed and the program it carried did not run, which is the exact "
                "defect this check exists to catch. The format codec WOULD still work — "
                "`src/libos/deb.mjs` is pure and `bench/m24-dpkg/codec.mjs` proves it under plain "
                "node with no browser at all — so a page could read a `.deb` perfectly and still "
                "be unable to install it, which is constraint 40's shape and why the whole check "
                "has to go away rather than half of it.",
        ), "m27": Expect(
            UNMEASURABLE,
            why="the same mechanism, and it takes the only thing this check is about: without "
                "COOP/COEP there is no SAB, so no kernel boots, no process holds an environment "
                "and there is no `spawn` to copy one into a child. UNMEASURABLE rather than FAIL, "
                "because a FAIL would claim an inheritance was performed and found to be a share "
                "— and nothing was spawned at all.\n"
                "THE TWO SYSCALLS WOULD STILL BE REACHABLE WITH NO BROWSER, which is constraint "
                "40's shape again and the reason the whole check goes away rather than half of "
                "it: `bench/m27-env/abi-probe.mjs` drives the real dispatch table under plain "
                "node and scores all 44 of its clauses with no SAB, no OPFS and no Worker. So "
                "every refusal and both bounds are provable in a world where this check cannot "
                "run — and the one fact that needs a kernel, the copy at spawn, is the one fact "
                "that goes with it.",
        ), "m29": Expect(
            UNMEASURABLE,
            why="the same mechanism, and here it takes everything: without COOP/COEP there is no "
                "SAB, so no kernel boots, no `editor` process runs, no window has a surface to "
                "draw a caret on, `/dev/advance` cannot be read and there is no volume for the "
                "fixture to live on. `www/m29.html` goes through `requireIsolation` and reports "
                "`aborted` before it boots anything. UNMEASURABLE rather than FAIL, because a "
                "FAIL would claim a caret was placed and found in the wrong column.\n"
                "AND THE EDIT MODEL IS STILL PROVABLE WITH NO BROWSER AT ALL, which is constraint "
                "40's shape and the reason the whole check goes away rather than half of it: "
                "`bench/m29-editor/probe.mjs` drives `EDITOR_METRICS`' real insert, Backspace, "
                "Delete, split, scroll-clamp and caret arithmetic under plain node — 19 clauses "
                "and five controls, no SAB, no OPFS, no Worker. What needs a kernel is the "
                "DELIVERY of a click, an arrow and a wheel, and that is exactly what goes with it.",
        ), "m19a": Expect(
            UNMEASURABLE,
            why="the same mechanism, and for this check it takes the whole subject away: without "
                "COOP/COEP there is no SAB, so no kernel boots, no volume is mounted, the "
                "read-only base is never fetched and there is nothing to copy it into. The three "
                "boots this page needs are three kernels that do not exist. UNMEASURABLE rather "
                "than FAIL, because a FAIL would claim a volume was seeded and then re-seeded "
                "over a reader's edit, which is the one thing this check is about and the one "
                "thing that cannot have happened here.",
        ), "landing": Expect(
            UNMEASURABLE,
            why="the same mechanism, at the page a reader actually opens: without COOP/COEP there "
                "is no SAB, so no kernel boots, no desktop process publishes a row and there is "
                "no start menu to click. THIS PAGE'S FIRST JOB IS THE REFUSAL ITSELF — it is a "
                "capability preflight that says which of ten rows is missing and starts nothing "
                "(www/index.html) — and that refusal is asserted by gate N3 through "
                "refusal_expr/refusal_want, not by a label here. UNMEASURABLE rather than FAIL, "
                "because a FAIL would claim the launchable programs were enumerated and found "
                "unreachable, when the desktop never existed.",
        ), "m32": Expect(
            UNMEASURABLE,
            why="the same mechanism, and it takes the whole subject: without COOP/COEP there is "
                "no SAB, so no kernel boots, no `strace` process runs, THERE IS NO TRACE RING TO "
                "READ and no surface to draw a census on. `www/m32.html` goes through "
                "`requireIsolation` and reports `aborted` before it boots anything; gate N3 "
                "asserts that refusal through refusal_expr/refusal_want.\n"
                "UNMEASURABLE RATHER THAN FAIL, because a FAIL would claim the trace was read and "
                "its census found wanting — and the census is this check's subject, so that would "
                "be the most misleading row the suite could print.\n"
                "AND THE ARITHMETIC IS STILL PROVABLE WITH NO BROWSER AT ALL, which is why this "
                "declaration is honest rather than a hole: `bench/m32-strace/probe.mjs` drives the "
                "real `TraceRing` and the real `renderTrace` under plain node — the window's size "
                "in records, the enter/exit pairing across a wrap, the orphan that must be given "
                "no duration, the gap `dropped` cannot see, and an audit of the whole lesson "
                "corpus against the ABI. 32 clauses, no isolation required.",
        ), "m37": Expect(
            UNMEASURABLE,
            why="the same mechanism, and it takes every figure: without COOP/COEP there is no "
                "SAB, so no kernel boots, no `doom` process runs, no WAD is read through the "
                "filesystem and there is no canvas to blit a frame onto. `www/m37.html` goes "
                "through `requireIsolation` and reports `aborted` before it boots anything; gate "
                "N3 asserts that refusal through refusal_expr/refusal_want.\n"
                "Unmeasurable rather than a failure, because a failure would claim a renderer was "
                "timed in a browser and found wanting. The browser's four costs are exactly what "
                "this check adds to the node figure, so reporting a frame time for a system with "
                "no syscall channel at all would be the most misleading row the suite could "
                "print.\n"
                "The renderer is still provable with no browser at all, which is what makes this "
                "declaration honest rather than a hole: `bench/m37-doom/assets.mjs` drives the "
                "real `renderFrame` over the real generated WAD under plain node — the lump "
                "directory, the map's geometry, the frame's coverage, the projection's own "
                "arithmetic at two known distances, the walk and the turn, the rate, and the cost "
                "of searching a sector twenty times longer. 34 clauses, no isolation required. "
                "What it CANNOT have is the park, the shared buffer, `putImageData` and the "
                "compositor, which is constraint 387 and why the two are not substitutes.",
        ), "m36": Expect(
            UNMEASURABLE,
            why="the same mechanism, and it takes every clause: without COOP/COEP there is no "
                "SAB, so no kernel boots, none of the four programs runs, no window is created "
                "and there is no surface for a renderer to put text on. `www/m36.html` goes "
                "through `requireIsolation` and reports `aborted` before it boots anything; gate "
                "N3 asserts that refusal through refusal_expr/refusal_want.\n"
                "Unmeasurable rather than a failure, because a failure would claim four windows "
                "were looked at and found empty — which is precisely the reading `--negative "
                "inert` exists to produce deliberately, and the one this check must never report "
                "by accident. An empty window and an absent kernel are the same picture to a "
                "screenshot and must not be the same row here.\n"
                "What survives with no browser at all, which is what makes this declaration "
                "honest rather than a hole: every one of these programs' logic is proved under "
                "plain node by `bench/syscount/probe.mjs`, `bench/fs-observe/probe.mjs` and "
                "`bench/wchan/probe.mjs`, over the real `TraceRing`, the real procfs, real pipes "
                "and ptys, a real journal and a real SAB. No clause or control total is written "
                "here, for the reason the comment on `_M36_CLAUSES` gives: a hand-kept figure "
                "read 254 in one place and 255 in another, four lines apart, for the same "
                "probes (`docs/PRACTICES.md` P9). Run them and read it. What they CANNOT have "
                "is a canvas, so the display list, the kernel's validation of it and "
                "`Surface.replay` are absent from those runs. That gap is the only thing this "
                "check adds, and it is exactly the thing isolation removes.",
        ), "m38": Expect(
            UNMEASURABLE,
            why="the same mechanism, and it takes every clause: without COOP/COEP there is no SAB, "
                "so no kernel boots, `screensaver` never runs, no window takes the saver role, "
                "`/proc` is not mounted for the idle count to be read out of, and there is no "
                "surface for a renderer to draw a line on. `www/m38.html` goes through "
                "`requireIsolation` and reports `aborted` before it boots anything; gate N3 "
                "asserts that refusal through refusal_expr/refusal_want.\n"
                "Unmeasurable rather than a failure, because a failure would claim a screen saver "
                "was looked at and found blank — which is precisely the reading `--negative "
                "saver-draws-nothing` exists to produce deliberately, and the one this check must "
                "never report by accident. A saver that drew nothing and a kernel that never "
                "started are the same black rectangle to a screenshot and must not be the same row "
                "here.\n"
                "What survives with no browser at all, which is what makes this declaration honest "
                "rather than a hole: `bench/m38-screensaver/probe.mjs` is 65 clauses and four "
                "controls over the real `src/kernel/wins.mjs` with an injected clock, the real "
                "`/proc/idle` codec, the real `Win.boxForState` expression and the real emitter — "
                "including both edges of a ten-minute timeout, which only an injected clock makes "
                "reachable at all. What it CANNOT have is a frame and a renderer, so the window's "
                "actual box, its place above the shell's chrome, and the pixels the display list "
                "became are absent from that run. That gap is the only thing this check adds, and "
                "running this page is what found four defects inside it: a saver box with no "
                "origin, an inline z-index overriding the role's layer, a stack post arriving "
                "before the role post, and a key aimed at an element with no listener.",
        ), "m33": Expect(
            UNMEASURABLE,
            why="the same mechanism, and it takes every figure: without COOP/COEP there is no "
                "SAB, so no kernel boots, no `fbtest` process runs, no payload crosses the worker "
                "boundary and there is no canvas to blit onto. `www/m33.html` goes through "
                "`requireIsolation` and reports `aborted` before it boots anything; gate N3 "
                "asserts that refusal through refusal_expr/refusal_want.\n"
                "Unmeasurable rather than a failure, because a failure would claim a frame rate "
                "was measured and found wanting. A frame rate is exactly what this check adds, "
                "so reporting one for a system with no syscall channel at all would be the "
                "most misleading row the suite could print.\n"
                "The arithmetic is still provable with no browser at all, which is what makes "
                "this declaration honest rather than a hole: `bench/m33-fb/probe.mjs` drives "
                "`src/bin/fbtest.mjs` against the real syscall stub, the real table, the real "
                "`DataMgr`, the real `WinMgr` and the real `Surface` under plain node — the "
                "four-strip arithmetic, five syscalls a frame, the append recopy the shape exists "
                "to make zero, the pixels on the surface and every option refusal by errno. 73 "
                "clauses, no isolation required. What it CANNOT have is the four costs this check "
                "is for, so the two are not substitutes.",
        ), "m15": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots and "
                "there is no shell, no pty and no prompt to type at — and `www/m14.html` aborts "
                "before it builds one. UNMEASURABLE rather than FAIL, because a FAIL would claim "
                "`mkdir` was run and misbehaved, and nothing ran at all.",
        ), "m13": Expect(
            UNMEASURABLE,
            why="the same mechanism: without COOP/COEP there is no SAB, so no kernel boots, no "
                "process runs and no window is framed — and a geometry harness with no frames in "
                "it measures nothing. The page refuses before it builds a host, so it never asks "
                "for a gesture either, which is what keeps the driver from waiting out its own "
                "timeout. UNMEASURABLE rather than FAIL, because a FAIL would claim a window was "
                "dragged and landed in the wrong place.",
        ), "m11": Expect(
            UNMEASURABLE,
            why="the same mechanism, and the sharpest case of it: without COOP/COEP there is no "
                "SAB, so no kernel boots, no process runs and no window is framed. The GLASS "
                "could still be drawn — it is plain CSS, and a page with no kernel at all would "
                "render a convincing Aero frame over a seam and satisfy every pixel clause here. "
                "That is exactly why www/m11.html refuses before it installs the skin. "
                "UNMEASURABLE rather than FAIL, because a FAIL would claim a window was framed by "
                "a process and found unblurred.",
        ), "m8": Expect(
            UNMEASURABLE,
            why="the same mechanism as every kernel check: without COOP/COEP there is no SAB, so "
                "no kernel boots, no process runs, no window is created and no surface is "
                "allocated. A canvas could still be DRAWN by the page, which is exactly why the "
                "page refuses before it makes one: pixels with no process behind them are the "
                "picture constraint 40 says cannot be told from a working surface. UNMEASURABLE "
                "rather than FAIL, because a FAIL would claim a process drew and was not seen.",
        ), "m7": Expect(
            UNMEASURABLE,
            why="the same mechanism, one milestone on: without COOP/COEP there is no SAB, so no "
                "kernel boots and no process runs - and a window is created BY A PROCESS now, so "
                "there is nothing to create one. The frames could still be DRAWN, which is "
                "exactly why the page refuses before it builds any: a frame with nothing behind "
                "it is the picture constraint 40 says cannot be told from a working window. "
                "UNMEASURABLE rather than FAIL, because a FAIL would claim a process waited on "
                "three fds and was woken by one.",
        ), "m4a": Expect(
            UNMEASURABLE,
            why="the same mechanism once more: without COOP/COEP there is no SAB, so no kernel "
                "boots, no console is attached and there is no process to hold a pty. The window "
                "could still be DRAWN — it is plain DOM — which is exactly why the page refuses "
                "before it builds one: a frame with nothing behind it is the picture constraint "
                "40 says cannot be distinguished from a working terminal. UNMEASURABLE rather "
                "than FAIL, because a FAIL would claim a keystroke was typed and not echoed.",
        ), "m4": Expect(
            UNMEASURABLE,
            why="the same mechanism again: without COOP/COEP there is no SAB, so no kernel boots, "
                "no process exists and nothing can be piped between two of them. UNMEASURABLE "
                "rather than FAIL, because a FAIL would claim a pipeline was built and behaved "
                "wrongly.",
        ), "m3": Expect(
            UNMEASURABLE,
            why="the same mechanism once more: without COOP/COEP there is no SAB, so the kernel "
                "never boots, there is no mount table to read and www/m3.html aborts before a "
                "process exists. UNMEASURABLE rather than FAIL, because a FAIL would claim /proc "
                "was enumerated and found wrong.",
        ), "boot": Expect(
            Outcome.FAIL,
            failed=_NO_ISOLATION_FAILS,
            # Everything else, derived from check_boot's inventory rather than listed: the ten
            # cell-coherence expectations, the six rows isolation does not touch, the row-name
            # set, the colour injectivity and the served-bytes witness. Measured under the
            # control on Chrome 157: exactly these 11 red, the other 19 intact.
            held=held_rest(BOOT_LABELS, _NO_ISOLATION_FAILS),
        )},
    ),
    "empty-root": NegativeControl(
        name="empty-root",
        why="serve(root=<fresh empty tmpdir>): the repo's own documented control, "
            "docs/designs/minimal-kernel.md:505",
        serve_kwargs={},
        fixture=_empty_root,
        # Which gate, not just "some ServeError": a missing --root, an unwritable tmpdir, a
        # connection reset, a 404 or the COOP/COEP wire assertion would otherwise satisfy this
        # control without the empty-root gate ever firing. Gate.NO_DOCUMENT is now that one
        # condition and nothing else.
        expects={"boot": Expect(gate_reason(Gate.NO_DOCUMENT),
                                why="the root has no index.html")},
    ),
    "patched-required": NegativeControl(
        name="patched-required",
        why="a copy of www/ whose OffscreenCanvas probe is forced false",
        serve_kwargs={},
        fixture=lambda source: _patch_probe(source, _REQUIRED_PROBE),
        # The REASON, not the outcome enum: the patched row must read MISSING and the page's own
        # verdict must flip with it. The row it patches must be one with NO FALLBACK ANYWHERE: the
        # control was pointed at OPFS and constraint 364 gave that row a kernel-side device, so the
        # patched world began booting and the control would have been satisfied by a page that
        # refuses nothing. `held` carries the other half: the row must be PAINTED as missing, in a
        # colour that differs from a present row's, which is what a human actually reads.
        expects={"boot": Expect(
            Outcome.FAIL,
            why="a required capability's absence must turn the page's verdict to 'fail'",
            failed=_PATCHED_REQUIRED_FAILS,
            # The other 26, derived. "OffscreenCanvas cell" is the one the comment above is
            # about and it is in here: the row must be PAINTED as missing, in a colour that
            # differs from a present row's. Measured under the control: exactly these 4 red.
            held=held_rest(BOOT_LABELS, _PATCHED_REQUIRED_FAILS),
        )},
    ),
    "patched-optional": NegativeControl(
        name="patched-optional",
        why="a copy of www/ whose backdrop-filter probe is forced false - an optional row, so "
            "the check must still pass",
        serve_kwargs={},
        fixture=lambda source: _patch_probe(source, _BACKDROP_PROBE),
        expects={"boot": Expect(
            Outcome.PASS,
            why="a cosmetic capability's absence must not block the boot",
            # All 30: a control that must leave the check passing is a control under which every
            # label holds, so there is nothing to choose between here.
            held=BOOT_LABELS,
        )},
    ),
    #: CONSTRAINT 364'S OWN CONTROL, AND IT IS A SECOND OPTIONAL-ROW WORLD RATHER THAN A COPY OF
    #: THE ONE ABOVE. `patched-optional` forces a COSMETIC row false; this forces a STORAGE row
    #: false, which is a different claim: the page must proceed on a row whose capability the
    #: kernel substitutes rather than one the kernel does not want. Before 364 this exact world
    #: was `patched-required` and scored a refusal, so the two controls are each other's history
    #: and keeping both is what makes the change visible as a diff rather than an edited constant.
    #:
    #: WHAT IT CANNOT SEE is which device the kernel then used: the boot check reads the preflight
    #: table, and `store` is the shell's report. `bench/shell-landing/firefox-storage-mode.py
    #: --control ram-forced` is the partner that asserts it, in the engine the bug was filed from.
    "patched-no-opfs": NegativeControl(
        name="patched-no-opfs",
        why="a copy of www/ whose OPFS probe is forced false - optional since constraint 364, "
            "because the kernel carries a RAM device, so the check must still pass",
        serve_kwargs={},
        fixture=lambda source: _patch_probe(source, _OPFS_PROBE),
        expects={"boot": Expect(
            Outcome.PASS,
            why="a capability the kernel can substitute must not block the boot (364)",
            held=BOOT_LABELS,
        )},
    ),
    "no-sigpend": NegativeControl(
        name="no-sigpend",
        why="noSigpend=1: the dispatcher's SIGPEND check at syscall entry is removed, so a "
            "signal raised while the process is between syscalls cannot land. The one "
            "www/m1.html proof the control is NAMED FOR is proof (e): the intr program's next "
            "clock_nanosleep returns -EINTR and the program exits(99); without the check, it "
            "sleeps forever and the harness times out. Everything else - the four headline "
            "proofs - is deliberately not affected, because the SIGKILL path reaps through "
            "terminate() regardless, the cap refusal is pure allocator arithmetic, and the "
            "kernel-dead liveness runs through the heartbeat.",
        serve_kwargs={},
        fixture=None,
        query=(("no_sigpend", "1"),),
        expects={"m1": Expect(
            Outcome.FAIL,
            why="without the SIGPEND check, proof (e) cannot fire -EINTR. The verdict row goes "
                "red because the aggregate is 'every proof ok', so naming only proof_e would let "
                "a check that quietly deleted the verdict pass. Both labels are the control's "
                "subject; nothing else is.",
            failed=_NO_SIGPEND_FAILS,
            # Everything else, derived from the inventory. An added expectation enters `held` on
            # the first run rather than being silently unscored.
            held=held_rest(M1_LABELS, _NO_SIGPEND_FAILS),
        )},
    ),
    "no-cow-order": NegativeControl(
        name="no-cow-order",
        why="no_cow_order=1: the commit's data-before-metadata ordering is dropped. The journal "
            "record and its flush land and the staged bytes are discarded, which is the state a "
            "crash between those two steps leaves — intact metadata pointing at data that was "
            "never written. src/kernel/kernel.mjs refuses the hook without a bench boot.\n"
            "It discards the bytes rather than only skipping flush() BECAUSE SKIPPING THE FLUSH "
            "ALONE CHANGED NOTHING OBSERVABLE: an unflushed FileSystemSyncAccessHandle write is "
            "still visible to a later read in the same agent (flush() buys durability past a "
            "process death, not visibility), and with blobFlushes at 0 fsck still came back "
            "clean. The only way to observe the ordering BY ITS EFFECTS from inside one session "
            "is to reproduce the post-crash state.\n"
            "THE ORDER ITSELF IS OBSERVED SEPARATELY, and that conclusion used to be drawn too "
            "wide: the storage edge records the sequence of operations it performed, so the "
            "`order` clause reads the blob flush's sequence number against the journal append's "
            "for one commit. Under this control there is no blob flush at all, which is why that "
            "clause is in the red list beside the data clauses.\n"
            "a_n is dropped to 400 for this phase: the control is about the ordering, not about "
            "scale, and the 10,000-file figure is the headline run's job.",
        serve_kwargs={},
        fixture=None,
        query=(("no_cow_order", "1"), ("a_n", str(M2_CONTROL_FILES))),
        expects={"m2": Expect(
            Outcome.FAIL,
            why="fsck must report the corruption, and the METADATA clauses must all hold: the "
                "files are there, the modes are right, the mount is read-write and fsck still "
                "wrote nothing. Only the data is gone, which is the failure copy-on-write exists "
                "to prevent",
            failed=_NO_COW_ORDER_FAILS,
            held=held_rest(M2_LABELS, _NO_COW_ORDER_FAILS),
        )},
    ),
    "no-crc": NegativeControl(
        name="no-crc",
        why="no_crc=1: the journal's and the snapshot image's CRC checks are removed, so a torn "
            "tail is ACCEPTED. The torn-journal proof must START PASSING a bad image — if it "
            "passed either way it was testing nothing. Measured at a_n=400: the zero-padded tail "
            "and the flipped mode digit both come back stopped=null accepted=true, the flipped "
            "record is APPLIED, the volume mounts read-write with no problems reported, and "
            "/d/0/modes/m9 reads 0o656 instead of the 0o600 it was created with.\n"
            "THE TRUNCATED TEAR HOLDS, and that is what makes this control specific: a plain "
            "truncation is caught by the record's LENGTH check and never reaches the checksum, so "
            "a control that moved all three tears would not say which guard it removed.",
        serve_kwargs={},
        fixture=None,
        query=(("no_crc", "1"), ("a_n", str(M2_CONTROL_FILES))),
        expects={"m2": Expect(
            Outcome.FAIL,
            why="without the CRC, two of the three tears are accepted and one of them silently "
                "changes a permission on a user's file. The truncated tear and everything about "
                "proofs (a) and (c) must be untouched",
            failed=_NO_CRC_FAILS,
            held=held_rest(M2_LABELS, _NO_CRC_FAILS),
        )},
    ),
    "proc-cache": NegativeControl(
        name="proc-cache",
        why="proc_cache=1: `/proc`'s pid listing is taken ONCE and served from a cache instead of "
            "regenerated per read (src/kernel/procfs.mjs, the cfg.procCache hook, which the "
            "kernel refuses without a bench boot). A killed pid must then LINGER in `ls /proc`, "
            "which is the one thing proof 1 is about.\n"
            "IT CACHES THE LISTING AND NOT THE PER-PID LOOKUP, deliberately. `ls /proc` reads the "
            "listing, so a cache there is the realistic mistake; leaving `stat` live means the "
            "`stat refuses with ENOENT` and `open refuses with ENOENT` labels HOLD, and that "
            "separation is what says which of the two routes the proof was testing. Measured on "
            "the host test first (bench/m3-synth/probe.mjs): the same cache moves exactly `a "
            "reaped pid is gone from the listing` and `the survivors are still there`.\n"
            "The vanish poll is bounded at 40 x 150 ms rather than spinning, because a tight "
            "15 s spin under this control issued enough syscalls to lap even the 16 MiB trace "
            "ring and ALSO failed trace_dropped — and a control that breaks a proof it is not "
            "about verifies nothing.",
        serve_kwargs={},
        fixture=None,
        query=(("proc_cache", "1"),),
        expects={"m3": Expect(
            Outcome.FAIL,
            why="the killed pid must still be in the listing, while every other section holds — "
                "including the two per-pid refusals, which this control does not touch",
            failed=_PROC_CACHE_FAILS,
            held=held_rest(M3_LABELS, _PROC_CACHE_FAILS),
        )},
    ),
    "usr-404": NegativeControl(
        name="usr-404",
        why="usr_404=1: `/usr`'s manifest is pointed at `src/does-not-exist.mjs`, a GENUINE "
            "404 from the harness's own server. The mount must FAIL and record why; an empty "
            "`/usr` that mounted successfully is what MILESTONES.md M3 forbids in as many words — "
            "'the mount must fail loudly, never silently serve an empty /usr'.\n"
            "A REAL 404 AND NOT AN UNKNOWN PROVIDER ID: pointing at a provider that does not "
            "exist would exercise the id lookup, which is a different refusal (ENODEV from "
            "urlFor) and not the one this control is about.\n"
            "The refusal leaves no `/usr` row in the mount table at all, so a path under it falls "
            "through to the root volume and answers ENOENT — the truth — rather than resolving "
            "into an empty directory that reads like a working but bare volume. The reason "
            "reaches the page on the note channel and is asserted there.",
        serve_kwargs={},
        fixture=None,
        query=(("usr_404", "1"),),
        expects={"m3": Expect(
            Outcome.FAIL,
            why="/usr must be absent from the table with a recorded reason, and the capability "
                "probe itself must still PASS: the probe is about the provider's Range support, "
                "which a missing object does not remove",
            failed=_USR_404_FAILS,
            held=held_rest(M3_LABELS, _USR_404_FAILS),
        )},
    ),
    "no-cross-mount": NegativeControl(
        name="no-cross-mount",
        why="The world constraint 329 recorded, put back as the bytes `src/fs/vfs.mjs` is served "
            "as: a symlink's ABSOLUTE target resolved against the filesystem's own root instead of "
            "being handed to whoever holds the mount table. It is the pre-fix code, not an "
            "invention — the same splice every relative target still takes, with `this.rootIno` "
            "as the base.\n"
            "A SERVED-BYTES FIXTURE AND NOT A BOOT KEY: path resolution has no cfg hook and must "
            "not grow one. A flag that switched resolution between two rules would BE a second "
            "resolver, which is the thing the fix exists to avoid.\n"
            "WHAT MUST BREAK: the five crossmount labels and the verdict. `ls` through a link to "
            "`/dev` answers ENOENT — the measured symptom, reported at a real prompt on 2026-12-04 "
            "as `ls: /home/nchafy/Desktop/Programs: ENOENT` — and the EROFS clauses go with it, "
            "because a path that cannot be resolved cannot be refused for the right reason either. "
            "WHAT MUST HOLD: `tmpfs`, `readonly`, `devices` and `mount_table`. A link that stays "
            "inside its own tree still resolves, so a control that also moved those would be "
            "describing a filesystem that had stopped working rather than one that had stopped "
            "crossing.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m3_no_cross_mount,
        expects={"m3": Expect(
            Outcome.FAIL,
            why="a link whose target is on another mount must answer ENOENT again, so the listing "
                "clauses and the device clause fall while every in-tree path holds",
            failed=_NO_CROSS_MOUNT_FAILS,
            held=held_rest(M3_LABELS, _NO_CROSS_MOUNT_FAILS),
        )},
    ),
    "trace-tiny": NegativeControl(
        name="trace-tiny",
        why="trace_bytes=65536: the trace ring is built at 64 KiB — 2,048 records — instead of "
            "the 16 MiB floor trace.mjs enforces, through the cfg.traceBytes hook with "
            "`enforce: false`, which is the only caller permitted below the floor. The proof then "
            "issues 4,000 syscalls, so the ring is lapped and the dropped-record counter must go "
            "NON-ZERO.\n"
            "AND IT MUST STILL BE DISPLAYED, which is why `trace_dropped the counter is "
            "displayed` is in this control's HELD list rather than its failed one. That split is "
            "the whole control: MILESTONES.md M3 requires the counter to go non-zero *and* be "
            "visible, and a ring that silently dropped records would show a clean picture of a "
            "broken system. The counter is read out of `/dev/trace`'s own header by a process, so "
            "a reader cannot obtain the records without also obtaining the count of the ones it "
            "is missing.",
        serve_kwargs={},
        fixture=None,
        query=(("trace_bytes", "65536"),),
        expects={"m3": Expect(
            Outcome.FAIL,
            why="dropped must be non-zero and the ring must report itself undersized, while the "
                "counter stays visible and the known-sequence proof still holds — the sequence is "
                "read from the newest records, which a lapped ring still has",
            failed=_TRACE_TINY_FAILS,
            held=held_rest(M3_LABELS, _TRACE_TINY_FAILS),
        )},
    ),
    "no-sigpipe-signal": NegativeControl(
        name="no-sigpipe-signal",
        why="no_sigpipe=1: SIGPIPE stops being fatal under SIG_DFL. The kernel keeps its "
            "fatal-default dispositions in a SET built at boot (src/kernel/kernel.mjs "
            "FATAL_DEFAULT), so the control DELETES a row rather than adding a branch — the "
            "headline path carries one Set lookup either way.\n"
            "WHAT MUST BREAK: `yes | head -1` must hang. head reads once and exits, the pipe "
            "loses its reader, and the writer's next write gets -EPIPE with a signal nothing acts "
            "on — `drainSignals` discards the bit at the next syscall entry — so it writes forever. "
            "The program caps that loop and reports `hitCap` instead of hanging, because a real "
            "hang gives the harness a timeout and no information about which loop stopped.\n"
            "BOTH SIGPIPE PROOFS MOVE and nothing else does, which is what makes this control "
            "specific: `yes | head -1` and the blocked writer whose reader died are the two "
            "clauses that turn on the disposition, while the pipe's bytes, the SIGINT sweep over a "
            "process group, and the reader's EOF are untouched. EOF is the OTHER half of "
            "docs/ABI.md decision 5 and has nothing to do with SIGPIPE — a control that moved it "
            "too would mean the two directions were sharing an implementation.",
        serve_kwargs={},
        fixture=None,
        query=(("no_sigpipe", "1"),),
        expects={"m4": Expect(
            Outcome.FAIL,
            why="the writer must survive its own failed writes, while the reader's EOF and the "
                "process-group signal still hold",
            failed=_NO_SIGPIPE_FAILS,
            held=held_rest(M4_LABELS, _NO_SIGPIPE_FAILS),
        )},
    ),
    "spawn-self": NegativeControl(
        name="spawn-self",
        why="spawn_self=1: `SYS_spawn` creates nothing and answers the CALLER'S OWN pid, through "
            "the cfg.spawnSelf hook the kernel refuses without a bench boot. MILESTONES.md M5's "
            "own control, in its words: 'make `spawn` return the parent's pid; `ps` must show one "
            "process and the check must fail.'\n"
            "IT SUBVERTS ONLY A CALLER THAT HAS A PARENT, and that narrowing is what makes it a "
            "control rather than a kernel with spawn removed. The page's orchestrator has no "
            "parent and still starts the shell; the shell has one, so none of its stages exist. "
            "Without the test every section went red together - measured, 7 of 8 - and a control "
            "satisfied by any failure verifies nothing about pipelines.\n"
            "IT IS PLACED AFTER THE PROGRAM LOADER, so every refusal still refuses: a program "
            "that is not there is still 127 and a file with no execute bit is still 126. Only the "
            "successful creation is subverted, which is why `exec`'s four refusal rows are in the "
            "HELD set while its two rows that need a child are not.\n"
            "WHAT MUST BREAK: the three-process pipeline (the count comes back empty and the "
            "trace shows two pids where four are needed), the job-control proof, redirection "
            "(nothing writes the file), the terminal's typed line, and the two exec rows above.\n"
            "WHAT MUST HOLD: every builtin - `pwd`, `cd`, `$$` via /proc, `$?` via the exit "
            "status, `complete` - every refusal, and every URL spelling refused by the "
            "filesystem. Those sections were written program-free FOR this control: a `$$` proved "
            "by `echo $$` would have gone red with the pipelines and taken the control's "
            "specificity with it.",
        serve_kwargs={},
        fixture=None,
        query=(("spawn_self", "1"),),
        expects={"m5": Expect(
            Outcome.FAIL,
            why="a shell whose stages do not exist must fail every proof about a process and no "
                "proof about itself",
            failed=_SPAWN_SELF_FAILS,
            held=held_rest(M5_LABELS, _SPAWN_SELF_FAILS),
        )},
    ),
    "no-isig": NegativeControl(
        name="no-isig",
        why="no_isig=1: every new pty comes up with ISIG cleared (src/kernel/pty.mjs's "
            "`setPtyDefaultIsig`, armed through the cfg.noIsig hook, which the kernel refuses "
            "without a bench boot). A flag on the DEFAULT rather than a branch in the discipline's "
            "hot path, so the headline path is the same single flag test either way.\n"
            "WHAT MUST BREAK: the one behaviour MILESTONES.md M4 actually specifies — Ctrl-C "
            "raising SIGINT on the foreground group, including against a process spinning in a "
            "compute loop. With ISIG off the ^C is DATA: it is buffered, echoed and delivered to "
            "the program, which then exits normally instead of dying.\n"
            "THE termios SECTION MOVES TOO, and that is the control's own mechanism rather than "
            "collateral: it changes the DEFAULT termios, and that section asserts a fresh pty is "
            "signal-generating. Declared in `failed` rather than excused.\n"
            "WHAT MUST HOLD: echo, canonical buffering, the reserved-word round trip, SIGWINCH, "
            "both poll sections and the foreground-group moves. In particular `raw_isig_off` holds, "
            "because it clears ISIG itself — so the control cannot be satisfied by the flag simply "
            "being unreadable.",
        serve_kwargs={},
        fixture=None,
        query=(("no_isig", "1"),),
        expects={"m4b": Expect(
            Outcome.FAIL,
            why="Ctrl-C must stop reaching the foreground group, while every other property of "
                "the terminal holds",
            failed=_NO_ISIG_FAILS,
            held=held_rest(M4B_LABELS, _NO_ISIG_FAILS),
        )},
    ),
    "no-finish-guard": NegativeControl(
        name="no-finish-guard",
        why="no_finish_guard=1: `finish` no longer drops a reply for a call whose handler's own "
            "side effect already answered it (the cfg.noFinishGuard hook clears the flag it "
            "tests). One call then gets TWO replies.\n"
            "WHY THE CASE IS REACHABLE AT ALL: `pty_open` sets the foreground group from the "
            "OPENER's pgid, so a resize issued before a shell has moved that group raises SIGWINCH "
            "on the process making the call. `raiseOne` interrupts the in-flight call, and the "
            "handler's return was then replied as well — two SEQ bumps and two G_INFLIGHT "
            "decrements for one call, which drives the kernel's depth gauge negative and breaks "
            "the issued == replied identity `check_syscall` asserts.\n"
            "WHAT MUST BREAK: the self_signal section. The second reply overwrites the "
            "interruption the caller has to observe, and the kernel's count of calls answered by "
            "their own side effect goes to 0.\n"
            "WHAT MUST HOLD: every other section. The guard is one branch in `finish` and touches "
            "no path where a signal does not reach the caller — in particular `winsize` holds, "
            "because it moves the foreground group to a child first, which is what made this "
            "unreachable from the nine sections that came before it.",
        serve_kwargs={},
        fixture=None,
        query=(("no_finish_guard", "1"),),
        expects={"m4b": Expect(
            Outcome.FAIL,
            why="a call whose signal answered it must not be answered a second time, while every "
                "proof that signals a CHILD rather than the caller is untouched",
            failed=_NO_FINISH_GUARD_FAILS,
            held=held_rest(M4B_LABELS, _NO_FINISH_GUARD_FAILS),
        )},
    ),
    "no-winch": NegativeControl(
        name="no-winch",
        why="no_winch=1: a resize still resizes and raises no SIGWINCH (the cfg.noWinch hook "
            "clears the flag `setWinsize` tests). The SIGNAL is removed; the SIDE EFFECT is "
            "not.\n"
            "WHY IT EXISTS: the clause asserting the signal could not fail. It read the stage's "
            "`exited` flag, which is equally true of a sleep that ran its full 8 seconds and "
            "returned 0 — so no mutation of the signal path moved it. The stage now exits 0 only "
            "when its own `clock_nanosleep` returned -EINTR, and this control is what shows that "
            "assertion is capable of failing.\n"
            "WHAT MUST BREAK: the SIGWINCH clause and the self_signal section, which both exist "
            "only because of the signal.\n"
            "WHAT MUST HOLD: `a resize that signals the caller still resizes`. The resize is "
            "applied before the signal is raised, so removing the signal must leave it — a "
            "control that moved both would not say which of the two it removed.",
        serve_kwargs={},
        fixture=None,
        query=(("no_winch", "1"),),
        expects={"m4b": Expect(
            Outcome.FAIL,
            why="the signal must stop being delivered while the resize it accompanies still "
                "happens",
            failed=_NO_WINCH_FAILS,
            held=held_rest(M4B_LABELS, _NO_WINCH_FAILS),
        )},
    ),
    "pty-detach": NegativeControl(
        name="pty-detach",
        why="pty_detach=1: a write to the pty MASTER accepts its bytes and discards them (the "
            "cfg.ptyDetach hook, read by `Pty.writeInput`). MILESTONES.md M4a's own control: "
            "\"Detach the pty; the keystroke must not appear.\"\n"
            "WHY THE CUT IS THERE AND NOT ELSEWHERE: every other link is left working. The key "
            "event reaches the widget, the widget writes /dev/console, the device wakes the relay "
            "out of `poll`, the relay writes the master and is told it succeeded. Only the pty "
            "stops being the pty, so what disappears is the ECHO and nothing else.\n"
            "WHAT IT IS ABOUT: a terminal widget that echoed its own keystrokes locally would "
            "satisfy `the pty echoed the typed line` with no pty behind it at all, and no other "
            "control in this suite can tell the two apart. Under this one a locally-echoing "
            "widget still paints the character and the control comes out GREEN - which is the "
            "whole reason src/wm/terminal.mjs draws nothing on a keypress.\n"
            "WHAT MUST HOLD: that the WINDOW still delivered the keystroke to the kernel (the "
            "device's own byte counter), that the relay is still parked in `poll` over a window "
            "fd and a pty master, and the frame's geometry and clamp. Sixteen of twenty-two "
            "labels; the detector's four went to `m7` with the window ABI.",
        serve_kwargs={},
        fixture=None,
        query=(("pty_detach", "1"),),
        expects={"m4a": Expect(
            Outcome.FAIL,
            why="the typed characters must stop appearing on the screen while everything that "
                "carried them to the pty keeps working",
            failed=_PTY_DETACH_FAILS,
            held=held_rest(M4A_LABELS, _PTY_DETACH_FAILS),
        )},
    ),
    "win-first-fd": NegativeControl(
        name="win-first-fd",
        why="win_first_fd=1: a parked `poll` evaluates only the FIRST fd of its set (the "
            "cfg.winFirstFd hook, refused without a bench boot). `PLAN.md` §5's control for M7 "
            "in its own words: 'wake only on the first fd in the set; the two-window case must "
            "hang.'\n"
            "WHAT MUST BREAK: window B and the pipe can never wake the poller, so the one process "
            "holding two windows and a pipe runs to its own ceiling with its second window's key "
            "and its child's bytes still queued. A process has ONE futex word and ONE outstanding "
            "call (constraint 42), which is what makes a single-fd wake fatal rather than slow.\n"
            "WHAT MUST HOLD, and this is what makes it a control rather than a broken world: "
            "window A still wakes it, the REAL keystroke still reaches it through Chrome's own "
            "key translation, `/proc/<pid>/win` still lists both windows with the fds that reach "
            "them, the destroy cascade still cascades across a process boundary, and both edges "
            "of the not-responding detector still fire — the wedge polls a ONE-fd set, so "
            "first-fd-only cannot touch it. Thirty-six of forty-two labels.",
        serve_kwargs={},
        fixture=None,
        query=(("win_first_fd", "1"),),
        expects={"m7": Expect(
            Outcome.FAIL,
            why="a process that waits on three fds must stop being woken by two of them, while "
                "everything that is not a wait keeps working",
            failed=_WIN_FIRST_FD_FAILS,
            held=held_rest(M7_LABELS, _WIN_FIRST_FD_FAILS),
        )},
    ),
    "no-cascade": NegativeControl(
        name="no-cascade",
        why="no_cascade=1: destroying a parent destroys ONLY the parent (the cfg.noCascade hook, "
            "refused without a bench boot). The obvious implementation, and the one SerenityOS's "
            "`destroy_window` return value exists to prevent.\n"
            "WHAT MUST BREAK: the owned window outlives the window it belongs to - measured, "
            "`one win_destroy reported [1], live after [2]` - so the page is left with a frame "
            "over a window that is gone, and the CALLER is told one id for an operation that "
            "should have closed two. The cross-process case breaks with it, because a child in "
            "another process is destroyed by the same walk. And so does each program's reason for "
            "exiting: a program that ran to its own ceiling still exits 0, so the exit status "
            "alone cannot tell the two apart.\n"
            "WHAT MUST HOLD: every poll label, including the real keystroke; every `/proc/<pid>/"
            "win` label; and both edges of the detector. The cascade is a property of "
            "`win_destroy` and has nothing to do with waiting on an fd. Thirty-one of forty-two.",
        serve_kwargs={},
        fixture=None,
        query=(("no_cascade", "1"),),
        expects={"m7": Expect(
            Outcome.FAIL,
            why="one win_destroy must stop reporting - and stop destroying - the windows owned by "
                "the one it was given",
            failed=_NO_CASCADE_FAILS,
            held=held_rest(M7_LABELS, _NO_CASCADE_FAILS),
        )},
    ),
    "no-mountpoints": NegativeControl(
        name="no-mountpoints",
        why="no_mountpoints=1: no mountpoint is created as a directory on the volume beneath it "
            "(the cfg.noMountpoints hook, refused without a bench boot). THE WORLD A READER "
            "REPORTED. The mount table resolves by longest component prefix, so every path call "
            "still works - and the volume underneath has no entry for `/usr`, `/proc`, `/dev` or "
            "`/tmp`.\n"
            "WHAT MUST BREAK: the mountpoint report, which is the only place this is visible "
            "without typing. The two symptoms a person meets are `ls /` printing NOTHING and `cd "
            "/usr/..` answering ENOENT, and `bench/shell-reports/repro.py` is where those are "
            "driven at a real prompt.\n"
            "WHAT MUST HOLD: everything else in m5 - the whole pipeline, the trace, and every "
            "program that resolves through the mount table. Nothing about EXECUTING a program "
            "depends on its mountpoint being visible from the directory above it, and a control "
            "that moved those too could not tell the two apart.",
        serve_kwargs={},
        fixture=None,
        query=(("no_mountpoints", "1"),),
        expects={"m5": Expect(
            Outcome.FAIL,
            why="the mountpoints must stop existing on the volume beneath them",
            failed=_NO_MOUNTPOINTS_FAILS,
            held=held_rest(M5_LABELS, _NO_MOUNTPOINTS_FAILS),
        )},
    ),
    "no-draw": NegativeControl(
        name="no-draw",
        why="no_draw=1: `win_draw` accepts its batch, counts it against the window, and DISCARDS "
            "it (the cfg.noDraw hook, refused without a bench boot). `PLAN.md` §5's control for "
            "M8 in its own words: 'draw nothing; the pattern assertion must fail.'\n"
            "WHAT MUST BREAK: every pixel. The pattern is not on the canvas, the drag leaves "
            "nothing behind it, and the page's own op counter stays at zero — measured, "
            "`{ops: 0, batches: 0}` against a program that reported sending seven ops.\n"
            "WHAT MUST HOLD, and this is what makes it a control rather than a broken world: the "
            "process still gets its surface and the page still makes a canvas for it, the program "
            "still reports the batch it sent, the REAL pointer events still reach the process and "
            "it still draws in response, the surface budget still refuses by name and still gives "
            "the area back, and a surfaced window still refuses cells. Twenty-three of thirty.\n"
            "WHAT IT IS ABOUT: a page that drew something of its own — a canvas it filled, a "
            "pattern it knew — would satisfy every pixel clause with no process behind it, and "
            "nothing else in this suite can tell the two apart.",
        serve_kwargs={},
        fixture=None,
        query=(("no_draw", "1"),),
        expects={"m8": Expect(
            Outcome.FAIL,
            why="the pixels must stop appearing while everything that carried the ops to the page "
                "keeps working",
            failed=_NO_DRAW_FAILS,
            held=held_rest(M8_LABELS, _NO_DRAW_FAILS),
        )},
    ),
    "no-blur": NegativeControl(
        name="no-blur",
        why="no_blur=1: every glass strip keeps its isolation, its brightness and its additive "
            "layers, and its standard deviation goes to zero — `blur(0px)`. A STYLE override, so "
            "no kernel code and no frame structure changes.\n"
            "WHAT MUST BREAK: the three screenshot clauses, and nothing else in the suite. The "
            "caption's transition concentration goes from 0.078 to 0.963 — measured — which is to "
            "say the hard seam stops being spread and reads as the step it is.\n"
            "WHAT MUST HOLD, AND THIS IS THE MILESTONE: THE PAGE'S OWN SIX PROOFS ALL STAY GREEN. "
            "The ring is still four filtered boxes summing to `aero.ringArea`, no ancestor severs "
            "the chain, the halo is still there and still legible both sides, minimize and "
            "maximize are still inert, and the active/inactive pair still moves in opposite "
            "directions. Nothing reachable from script can see that the blur is gone, because a "
            "`backdrop-filter` is applied by the compositor: `getImageData` reads a canvas and a "
            "DOM rasteriser applies no filter at all.\n"
            "WHAT IT IS ABOUT: `blur(flat) == flat`, so over a flat backdrop this control would "
            "change no pixel at all and the check would report Aero fidelity on a system with no "
            "blur (constraint 50). The seam is what makes it fire. It is ALSO the control "
            "`PLAN.md` §5 did not name — see `--negative no-glass`, which is the weaker one.",
        serve_kwargs={},
        fixture=None,
        query=(("no_blur", "1"),),
        expects={"m11": Expect(
            Outcome.FAIL,
            why="the glass must stop blurring while every structural property of the frame holds",
            failed=_NO_BLUR_FAILS,
            held=held_rest(M11_LABELS, _NO_BLUR_FAILS),
        )},
    ),
    "no-glass": NegativeControl(
        name="no-glass",
        why="no_glass=1: `backdrop-filter: none` on every strip. THE CONTROL `PLAN.md` §5 NAMED "
            "for M11 — 'set backdrop-filter: none; the gradient assertion must fail' — registered "
            "so the record shows what it does and does not catch.\n"
            "WHAT MUST BREAK: the pixels, and ALSO proof 1's 'nothing else filters' clause and the "
            "page's own ring verdict, because taking the property away stops the strips filtering "
            "at all. That is the difference between the two controls and it is why both exist: "
            "this one is a SUPERSET of no-blur's subset, so it cannot tell a missing blur from a "
            "missing filter.\n"
            "WHAT MUST HOLD: the chain, the halo and its contrast, the inert buttons, and the "
            "focus pair.\n"
            "WHY IT IS THE WEAKER CUT, measured: `docs/designs/REVIEW-FINDINGS.md` §8 found that "
            "removing the property also removes the isolated group the `plus-lighter` layers blend "
            "into, shifting the sampled pixel by (31,46,71) for a reason that has nothing to do "
            "with blurring. Over a flat backdrop it therefore passes a pixel-equality proof while "
            "catching none of blur(0px), a no-op filter, or a severed chain.",
        serve_kwargs={},
        fixture=None,
        query=(("no_glass", "1"),),
        expects={"m11": Expect(
            Outcome.FAIL,
            why="the strips must stop filtering, which takes the ring clause with the pixels",
            failed=_NO_GLASS_FAILS,
            held=held_rest(M11_LABELS, _NO_GLASS_FAILS),
        )},
    ),
    "sever": NegativeControl(
        name="sever",
        why="sever=1: each window is wrapped in an element carrying `opacity:.99`. The strips are "
            "UNTOUCHED and still ask for blur(9px); an ancestor with opacity below 1 establishes a "
            "backdrop root, which cuts every descendant's `backdrop-filter` off from the desktop.\n"
            "WHAT MUST BREAK: the chain assertion and the pixels. The concentration goes to 0.982 "
            "— measured — while the computed `backdrop-filter` on every strip still reads "
            "`blur(9px) brightness(0.49) saturate(1.25)`, which is the whole horror of it.\n"
            "WHAT MUST HOLD: the ring, because the GEOMETRY is untouched — four strips still sum "
            "to `aero.ringArea` — plus the halo, the inert buttons and the focus pair. That split "
            "is what makes this control about the ANCESTOR rather than about the filter.\n"
            "WHAT IT IS ABOUT: THE FAILURE WITH NO SYMPTOM. The usual window-manager instinct is "
            "to fade a window wrapper's opacity on open and close, and a per-window wrapper is "
            "exactly where that lands. The glass goes flat, every window reads as a grey film, and "
            "the frame-rate budget gets EASIER because there are no blurred pixels to pay for — so "
            "nothing else in this suite would report a thing.",
        serve_kwargs={},
        fixture=None,
        query=(("sever", "1"),),
        expects={"m11": Expect(
            Outcome.FAIL,
            why="an ancestor must sever the chain while the strips still ask for a blur",
            failed=_SEVER_FAILS,
            held=held_rest(M11_LABELS, _SEVER_FAILS),
        )},
    ),
    "no-halo": NegativeControl(
        name="no-halo",
        why="no_halo=1: the caption's `text-shadow` goes, and nothing else changes.\n"
            "WHAT MUST BREAK: the legibility pair. Measured, the local contrast inside the glyph "
            "band collapses from 9.3:1 to 2.1:1 over the black side of the seam and from 8.9:1 to "
            "1.7:1 over the white side — both under WCAG AA, and the white side is the one that "
            "shows why one text colour cannot answer for both.\n"
            "WHAT MUST HOLD: the glass still blurs, the ring is still the ring, the chain is "
            "intact, the buttons are still inert and the focus pair still moves.\n"
            "WHAT IT IS ABOUT: a caption crosses black and white in one drag, so no (colour, "
            "background) pair HAS a contrast ratio and a check that read a declared `color` "
            "against a declared `background` would pass on any stylesheet — webxp's own defect "
            "(constraint 39). Windows 7 answers with DrawThemeTextEx and a glow; this control is "
            "the world where that answer is absent.",
        serve_kwargs={},
        fixture=None,
        query=(("no_halo", "1"),),
        expects={"m11": Expect(
            Outcome.FAIL,
            why="the caption must stop being legible over the bright side of the seam",
            failed=_NO_HALO_FAILS,
            held=held_rest(M11_LABELS, _NO_HALO_FAILS),
        )},
    ),
    "no-governor": NegativeControl(
        name="no-governor",
        why="no_governor=1: `governBlur` accounts the desktop and then flattens NOTHING (the "
            "cfg.noGovernor hook, refused without a bench boot). `PLAN.md` §5's control for M12 in "
            "its own words: 'disable the governor at the same geometry'.\n"
            "WHAT MUST BREAK: the acting, and the pixels that follow from it. No window goes "
            "flat, so the degrade half goes red — and the pixel clauses go with it, because there "
            "is no flat caption to sample across the seam.\n"
            "WHAT MUST HOLD, and this is what makes it a control rather than a broken world: "
            "every MEASUREMENT. The per-window cost still matches the rendered strips, the dpr is "
            "still reported, the shipped budget is still 413 windows away, both edges still exist "
            "as numbers, and the governor still settles — because with nothing to flatten it "
            "trivially does.\n"
            "WHAT IT IS ABOUT: a governor that accounted correctly and never acted would satisfy "
            "every arithmetic clause in this check. The difference between accounting and "
            "admitting is the whole of constraint 49.",
        serve_kwargs={},
        fixture=None,
        query=(("no_governor", "1"),),
        expects={"m12": Expect(
            Outcome.FAIL,
            why="nothing may be flattened while every measurement still holds",
            failed=_NO_GOVERNOR_FAILS,
            held=held_rest(M12_LABELS, _NO_GOVERNOR_FAILS),
        )},
    ),
    "top-first": NegativeControl(
        name="top-first",
        why="blurTopFirst=1: the degrade walk takes the stack from the TOP instead of the bottom "
            "(the cfg.blurTopFirst hook, refused without a bench boot).\n"
            "WHAT MUST BREAK: the ORDER, and only the order. The flat set is no longer a prefix "
            "of the stack and the window on top is the first to lose its glass.\n"
            "WHAT MUST HOLD: everything else, which is the point of having this control as well "
            "as `no-governor`. Glass still comes off, the total still lands under the budget, both "
            "edges still work, and a flat caption is still there for the pixel clauses — so a "
            "reader can see that what moved is a JUDGEMENT and not an arithmetic.\n"
            "WHAT IT IS ABOUT: constraint 49 says 'MUST degrade by z-order from the bottom', and "
            "that half of it is the only half a correct-looking implementation can get backwards "
            "while every number stays right.",
        serve_kwargs={},
        fixture=None,
        query=(("top_first", "1"),),
        expects={"m12": Expect(
            Outcome.FAIL,
            why="the glass must come off the wrong end of the stack",
            failed=_TOP_FIRST_FAILS,
            held=held_rest(M12_LABELS, _TOP_FIRST_FAILS),
        )},
    ),
    "stale-costs": NegativeControl(
        name="stale-costs",
        why="blurStaleCosts=1: admission reads the CURRENT blurred total instead of the all-glass "
            "one (the cfg.blurStaleCosts hook, refused without a bench boot). This is the first "
            "version of M12's governor, restored.\n"
            "WHAT MUST BREAK: idempotence. The input now responds to the action — flattening "
            "lowers it, the next run re-admits everything, the one after flattens again — so the "
            "degrade counter climbs over a desktop nobody touched.\n"
            "WHAT MUST HOLD: the accounting, the degrade ORDER, and the pixels. A governor that "
            "oscillates still flattens and still saves the area on any single run, which is "
            "exactly why the defect is worth a control: nothing about one snapshot looks wrong.\n"
            "WHAT IT IS ABOUT, and why it replaced a `no-hysteresis` control: that one collapsed "
            "the two edges into one threshold and, against an all-glass input, broke NOTHING — the "
            "band between the edges cannot change which windows are flat when the input does not "
            "respond to the action. A control that cannot fail is worse than no control. This is "
            "the loop that was really there, and hysteresis is what would have been needed had the "
            "input stayed this way.",
        serve_kwargs={},
        fixture=None,
        query=(("stale_costs", "1"),),
        expects={"m12": Expect(
            Outcome.FAIL,
            why="the governor must stop settling over an unchanged desktop",
            failed=_STALE_COSTS_FAILS,
            held=held_rest(M12_LABELS, _STALE_COSTS_FAILS),
        )},
    ),
    "no-clamp": NegativeControl(
        name="no-clamp",
        why="no_clamp=1: `Win.apply` writes the requested box straight onto the element, so nothing "
            "holds a window inside the desktop (the `setGeometryControls` hook in "
            "src/wm/window.mjs).\n"
            "WHAT MUST BREAK: all three clamped states, the caption-still-grabbable clause that "
            "follows from them, the shrink that pulls frames back inside — and the MINIMUM SIZE, "
            "which is worth noticing rather than explaining away: `clampBox` is where the "
            "MIN_W/MIN_H floor lives, so a world with no clamp also has no floor.\n"
            "WHAT MUST HOLD, and it is most of the check: every drag still moves the frame by the "
            "pointer's delta, the kernel is still told what the page did, the ring is still the "
            "ring, the stack is still reachable by a click, and a desktop that grows back still "
            "holds each window where it was asked to be.\n"
            "WHAT IT IS ABOUT: a window a user cannot reach is a window a user has lost. The "
            "clamp is the only thing standing between a drag and that, and it is page-side from "
            "end to end — so no kernel assertion anywhere can see it.",
        serve_kwargs={},
        fixture=None,
        query=(("no_clamp", "1"),),
        expects={"m13": Expect(
            Outcome.FAIL,
            why="a frame must be draggable out of reach, and the floor must go with it",
            failed=_NO_CLAMP_FAILS,
            held=held_rest(M13_LABELS, _NO_CLAMP_FAILS),
        )},
    ),
    "stale-geom": NegativeControl(
        name="stale-geom",
        why="stale_geom=1: `WinHost.#report` posts the box the process ASKED FOR rather than the "
            "one the clamp settled on (the `setHostControls` hook in src/wm/winhost.mjs).\n"
            "WHAT MUST BREAK: the kernel's record, in all three places this check reads it — the "
            "per-window box, the box after a re-clamp, and the floored size.\n"
            "WHAT MUST HOLD: everything the page can see for itself. The frames are laid out "
            "exactly as before, so the clamp clauses, the drags, the ring and the stack are "
            "untouched — AND THE CELL GRID, which is the detail worth reading: cols and rows are "
            "computed from the rendered client rect rather than from the box, so they stay true "
            "while the box beside them is a fiction.\n"
            "WHAT IT IS ABOUT: `src/kernel/wins.mjs` says 'the kernel RECORDS geometry; it never "
            "decides it', and this one post is the only thing that makes it true. Everything "
            "downstream — `/proc`, the blur governor's area, a terminal's `stty size` — is "
            "arithmetic over a number the page supplied, so a page that supplies the wrong one is "
            "believed.",
        serve_kwargs={},
        fixture=None,
        query=(("stale_geom", "1"),),
        expects={"m13": Expect(
            Outcome.FAIL,
            why="the kernel must come to hold a geometry no frame ever had",
            failed=_STALE_GEOM_FAILS,
            held=held_rest(M13_LABELS, _STALE_GEOM_FAILS),
        )},
    ),
    "no-relayout": NegativeControl(
        name="no-relayout",
        why="no_relayout=1: the desktop changing size re-clamps nothing (the `setHostControls` "
            "hook). This is the world web-os was in until M13.\n"
            "WHAT MUST BREAK: the resize proof entirely — frames stay outside the desktop that "
            "shrank, the kernel is told nothing, and the grow-back clause goes with them because "
            "it asserts the re-clamp RAN and not merely that the boxes match. They would match: a "
            "window that was never pulled in was never moved.\n"
            "WHAT MUST HOLD: the first five proofs, unchanged. Every gesture still clamps against "
            "the desktop as it is at that moment, which is exactly why the gap was invisible.\n"
            "WHAT IT IS ABOUT: `Win.apply` clamps against the desktop's CURRENT rect, so the "
            "clamp was correct at every gesture and stale at every resize — and M14 needs the same "
            "callback for something that is not a resize at all, because the taskbar takes a strip "
            "off the bottom and the WORK AREA changes when the shell appears.",
        serve_kwargs={},
        fixture=None,
        query=(("no_relayout", "1"),),
        expects={"m13": Expect(
            Outcome.FAIL,
            why="a desktop that shrinks must leave its frames outside it",
            failed=_NO_RELAYOUT_FAILS,
            held=held_rest(M13_LABELS, _NO_RELAYOUT_FAILS),
        )},
    ),
    "no-snap-hysteresis": NegativeControl(
        name="no-snap-hysteresis",
        why="no_snap_hysteresis=1: the snap RELEASE threshold collapses onto the ARM threshold, so "
            "there is one number instead of two (the `setGeometryControls` hook in "
            "src/wm/window.mjs). `PLAN.md` §5's own control for M14 in its own words: 'remove the "
            "hysteresis band; the 19 px case must start failing'.\n"
            "WHAT MUST BREAK: the two HOLD clauses, and only those. A snapped window lets go after "
            "one pixel of travel, and so does a maximized one.\n"
            "WHAT MUST HOLD: the rest of the gesture. A drag to the edge still arms a ghost that "
            "promises the right box, a release still snaps to the half, a drag to the top still "
            "maximizes to the work area, and both RELEASES still release — so what moved is the "
            "band between the two edges and nothing else.\n"
            "WHAT IT IS ABOUT: constraint 39's rule applied to a pointer. With one threshold a "
            "window snapped at the edge un-snaps on the next motion sample, re-snaps on the one "
            "after, and flickers for as long as the button is held. The two numbers are also "
            "DIFFERENT numbers for a stated reason — 20 px out of a snap, 50 px SIDEWAYS out of a "
            "maximize, because a maximized window's caption is at the top of the work area and a "
            "user reaching for it drags downward constantly.",
        serve_kwargs={},
        fixture=None,
        query=(("no_snap_hysteresis", "1"),),
        expects={"m14": Expect(
            Outcome.FAIL,
            why="a snapped window must stop holding against a 19 px drag-out",
            failed=_NO_SNAP_HYSTERESIS_FAILS,
            held=held_rest(M14_LABELS, _NO_SNAP_HYSTERESIS_FAILS),
        )},
    ),
    "no-workarea": NegativeControl(
        name="no-workarea",
        why="no_workarea=1: a maximized or snapped window is laid out against the whole DESKTOP "
            "instead of the work area the shell reserved (the `setGeometryControls` hook).\n"
            "WHAT MUST BREAK: the layout, in both places it is read — the rendered frame runs "
            "under the taskbar, and the kernel records the full height. The snap proof's "
            "'maximizes to the work area' clause goes with them, because the page compares the "
            "frame against the strip the SHELL reserved while the window was laid out against the "
            "desktop.\n"
            "WHAT MUST HOLD: the reservation itself (the bar is still there and still 40 px), both "
            "snap thresholds, the Superbar, the desktop and the glass.\n"
            "WHAT IT IS ABOUT: a window covering the taskbar is a window a user cannot get out "
            "from under — there is no keyboard route to the Start orb in this system, so the bar "
            "being reachable is the only way back. It is also the reason `WinHost.reserve` "
            "re-clamps every existing frame rather than only new ones.",
        serve_kwargs={},
        fixture=None,
        query=(("no_workarea", "1"),),
        expects={"m14": Expect(
            Outcome.FAIL,
            why="a maximized window must cover the taskbar",
            failed=_NO_WORKAREA_FAILS,
            held=held_rest(M14_LABELS, _NO_WORKAREA_FAILS),
        )},
    ),
    "no-group": NegativeControl(
        name="no-group",
        why="no_group=1: the Superbar keys its buttons by WINDOW instead of by program (the "
            "`setShellControls` hook in src/wm/taskbar.mjs), which is the pre-Windows-7 taskbar.\n"
            "WHAT MUST BREAK: the grouping, and the window list that only exists because of it — "
            "'which of these three' is a question that arises only once a button stands for "
            "several windows.\n"
            "WHAT MUST HOLD: the raise. A click on a button still brings its window up, which is "
            "why that clause is separate: the control moves what a button MEANS and not whether "
            "clicking one works.\n"
            "WHAT IT IS ABOUT: the program name is the only thing that makes grouping possible, "
            "and the page cannot learn it — it sees a pid and a title, and a title is whatever a "
            "program says it is. `win-create` carries `prog` for exactly this, so this control is "
            "also the world where that field is unused.",
        serve_kwargs={},
        fixture=None,
        query=(("no_group", "1"),),
        expects={"m14": Expect(
            Outcome.FAIL,
            why="two windows of one program must become two buttons",
            failed=_NO_GROUP_FAILS,
            held=held_rest(M14_LABELS, _NO_GROUP_FAILS),
        )},
    ),
    "no-items": NegativeControl(
        name="no-items",
        why="noItems=1: `win_items` accepts a published list, counts it and DISCARDS it (the "
            "cfg.noItems hook, refused without a bench boot). `setDrawReaches`'s shape applied to "
            "the shell's own data path.\n"
            "WHAT MUST BREAK: every rendering of a row, which is the point — the desktop's icons, "
            "the start menu's programs and the jump list's commands are ONE mechanism, and this is "
            "the world where that mechanism carries nothing. The mouse proof goes too, and that is "
            "honest rather than collateral: every one of its gestures acts on an icon.\n"
            "WHAT MUST HOLD: everything about windows. Snap, the work area, minimize, the "
            "Superbar's grouping and its raise, the tray and the glass are all untouched — so the "
            "shell still works and only its CONTENTS are gone.\n"
            "WHAT IT IS ABOUT: `docs/DECISIONS.md` D39. The shell is page-side chrome, and the one "
            "thing keeping it honest is that what it SHOWS comes from a process reading the "
            "filesystem. A page that drew a hard-coded list of programs would look identical with "
            "this control on, which is exactly what this run rules out.",
        serve_kwargs={},
        fixture=None,
        query=(("no_items", "1"),),
        expects={"m14": Expect(
            Outcome.FAIL,
            why="a shell must have nothing to draw when the rows are dropped",
            failed=_NO_ITEMS_FAILS,
            held=held_rest(M14_LABELS, _NO_ITEMS_FAILS),
        )},
    ),
    "flat-desk": NegativeControl(
        name="flat-desk",
        why="flat_desk=1: the desktop's hard black/white step becomes ONE FLAT COLOUR. Nothing "
            "else changes — the glass still blurs, at the same sigma, over the same strips.\n"
            "WHAT MUST BREAK: the two clauses that are about the BACKDROP. The bare reference "
            "stops being a step, and the caption's band stops having a transition to spread — "
            "`blur(flat) == flat`, so the band is flat whether or not anything blurred.\n"
            "WHAT MUST HOLD, and one of these surprised me: all six of the page's own structural "
            "proofs and the verdict, because the geometry, the chain, the halo and the focus pair "
            "have nothing to do with the backdrop — AND BOTH LEGIBILITY CLAUSES, because the "
            "halo gives a glyph local contrast against whatever is behind it, so a flat grey "
            "desktop is still a desktop the caption is legible over. An earlier draft of this "
            "prose claimed the contrast collapses; it does not, and the declared set is what was "
            "measured.\n"
            "WHAT IT IS ABOUT: CONSTRAINT 50 ITSELF — 'an Aero pixel check MUST sample across a "
            "high-contrast backdrop edge and assert the gradient. Over a flat backdrop "
            "blur(flat) == flat, so the assertion passes identically with backdrop-filter: none — "
            "the same class of defect as constraint 39.' This is the only run that shows the pixel "
            "clauses are coupled to the SEAM rather than to a constant, and `--prove-failure` "
            "cannot show it: an assertion over a constant still inverts and still fires.",
        serve_kwargs={},
        fixture=None,
        query=(("flat_desk", "1"),),
        expects={"m11": Expect(
            Outcome.FAIL,
            why="with nothing to blur, every pixel clause must go red while the structure holds",
            failed=_FLAT_DESK_FAILS,
            held=held_rest(M11_LABELS, _FLAT_DESK_FAILS),
        )},
    ),
    "no-owner-chain": NegativeControl(
        name="no-owner-chain",
        why="no_owner_chain=1: a raise moves the window ALONE and leaves the dialogs that ride "
            "with it where they were (the cfg.noOwnerChain hook, refused without a bench boot). "
            "`PLAN.md` §5's control for M9 in its own words: 'remove the owner chain; the dialog "
            "must fall behind and the check must fail.'\n"
            "WHAT MUST BREAK: the order after the click. The dialog is created on top, so it is "
            "above its owner until something raises the owner — and then it falls behind, which is "
            "constraint 44's defect exactly: 'without an owner chain a dialog sits behind the "
            "window that owns it.'\n"
            "WHAT MUST HOLD: the refusal itself, because the modal still blocks — so the click is "
            "still refused and the blocker is still named. That split is what makes this control "
            "about the CHAIN and not about modality, which `--negative no-modal` is for.",
        serve_kwargs={},
        fixture=None,
        query=(("no_owner_chain", "1"),),
        expects={"m9": Expect(
            Outcome.FAIL,
            why="a dialog must stop coming up with the window that owns it",
            failed=_NO_OWNER_CHAIN_FAILS,
            held=held_rest(M9_LABELS, _NO_OWNER_CHAIN_FAILS),
        )},
    ),
    "no-modal": NegativeControl(
        name="no-modal",
        why="no_modal=1: nothing is ever BLOCKING (the cfg.noModal hook, refused without a bench "
            "boot), so `blockingFor` answers null for every window.\n"
            "WHAT MUST BREAK: the enforcement, in both of its halves. The raise is granted so the "
            "order changes and no blocker is named, and the keys ARRIVE so the blocked editor's "
            "screen changes and `suppressed` stays at zero. The sibling's clauses go with them.\n"
            "WHAT MUST HOLD, and this is the point of having two controls: THE WHOLE CLOSE "
            "CONTRACT. The X still asks instead of acting, Esc still refuses, the editor is still "
            "editable afterwards, and answering still destroys both windows through the cascade — "
            "because that half of M9 has nothing to do with modality. A control that broke both "
            "halves could not tell them apart.",
        serve_kwargs={},
        fixture=None,
        query=(("no_modal", "1"),),
        expects={"m9": Expect(
            Outcome.FAIL,
            why="a modal must stop refusing raises and stop suppressing input, while the close "
                "request keeps working",
            failed=_NO_MODAL_FAILS,
            held=held_rest(M9_LABELS, _NO_MODAL_FAILS),
        )},
    ),
    "no-lockdown": NegativeControl(
        name="no-lockdown",
        why="no_lockdown=1: a process worker's realm is NOT stripped before its program text is "
            "evaluated (the cfg.noLockdown hook, refused without a bench boot and carried to the "
            "process, because the strip lives in the process's own realm). MILESTONES.md M6's own "
            "control, in its words: 'Skip the stripping; the same program must succeed. If it does "
            "not, the check is testing nothing.'\n"
            "WHAT MUST BREAK, and it is the whole milestone: a uid-1000 process reaches "
            "`navigator.storage`, opens the kernel's blob for a 0600 root-owned file BY INODE, and "
            "writes it - measured, KERNEL-OWNED-SECRET becomes TAMPERED-BY-PROCESS - after "
            "which the kernel reads the tampered bytes back through its own syscall channel. "
            "`indexedDB`, `caches` and `URL.createObjectURL` come back with it, a blob module "
            "evaluates, and `p_fault` - the bypass snippet with no try/catch - RETURNS the "
            "volume's root listing instead of dying.\n"
            "WHAT MUST HOLD, and this is what makes it a control rather than a broken world: "
            "every LOADER clause. The policy is still served, so a computed `data:` import and "
            "`eval` are still refused and the one same-origin specifier still loads. The syscall "
            "channel also holds - the file is still EACCES to this process, which is what shows "
            "the bypass went around the credential rather than through a system with no "
            "permissions.",
        serve_kwargs={},
        fixture=None,
        query=(("no_lockdown", "1"),),
        expects={"m6": Expect(
            Outcome.FAIL,
            why="the realm must hand a process the platform again, including the kernel's own "
                "volume, while the module loader stays bounded",
            failed=_NO_LOCKDOWN_FAILS,
            held=held_rest(M6_LABELS, _NO_LOCKDOWN_FAILS),
        )},
    ),
    "text-only": NegativeControl(
        name="text-only",
        why="no_typed=1: every data object offers TEXT and nothing else, whatever its creator "
            "asked for (the cfg.noTyped hook, refused without a bench boot). `PLAN.md` section "
            "5's control for M10 in its own words: 'offer only the text format; the image paste "
            "must fail cleanly, not silently paste a path.'\n"
            "WHAT MUST BREAK: every IMAGE. The copy carries no bitmap, the paste draws no logo, "
            "the drop arrives with nothing an image view can use, and the PNG cannot be carried "
            "at all.\n"
            "WHAT MUST HOLD, and this is what makes it a control about TYPES rather than a broken "
            "world: both GESTURES run end to end. The clipboard still publishes and a program "
            "still reads it out of `/proc/dataobj`; the real mouse still opens exactly one drag "
            "session, the target is still entered once, the drop is still delivered and the source "
            "is still told the effect. And the whole REFUSAL proof holds - a clean ENOTSUP naming "
            "what the object did offer is precisely what this control's world should produce.\n"
            "WHAT IT IS ABOUT: an untyped clipboard would hand the receiver whatever bytes it had "
            "and let it guess, and a receiver that guessed would render a filename as a picture. "
            "Nothing else in this suite can tell the two apart.",
        serve_kwargs={},
        fixture=None,
        query=(("no_typed", "1"),),
        expects={"m10": Expect(
            Outcome.FAIL,
            why="the images must stop arriving while both gestures keep working",
            failed=_TEXT_ONLY_FAILS,
            held=held_rest(M10_LABELS, _TEXT_ONLY_FAILS),
        )},
    ),
    "no-drop": NegativeControl(
        name="no-drop",
        why="no_drop=1: a drop is never delivered (the cfg.noDrop hook, refused without a bench "
            "boot). The session runs, the target highlights, the gesture ends - and no `WEV_DROP` "
            "reaches anybody and no payload is left to collect.\n"
            "WHAT MUST BREAK: the drag's delivery. No drop, no effect reported to the source, no "
            "bytes under the image format and no pixels on the receiver's canvas.\n"
            "WHAT MUST HOLD: THE WHOLE CLIPBOARD HALF, and the refusal with it. Copying an image "
            "and pasting it in another process has nothing to do with a drop, so if this control "
            "moved those clauses it would not be telling the milestone's two gestures apart - "
            "which is the only reason there are two controls.",
        serve_kwargs={},
        fixture=None,
        query=(("no_drop", "1"),),
        expects={"m10": Expect(
            Outcome.FAIL,
            why="the drop must stop arriving while the clipboard keeps working",
            failed=_NO_DROP_FAILS,
            held=held_rest(M10_LABELS, _NO_DROP_FAILS),
        )},
    ),
    "no-csp": NegativeControl(
        name="no-csp",
        why="serve(csp=False): the process realm's Content-Security-Policy is not sent on "
            "`/src/libos/`. A SERVER switch and not a query parameter, because a policy is a "
            "response header - the same shape as `no-isolation`, and `_assert_policy` asserts its "
            "absence on the wire before Chrome starts, so a control that failed to apply reports "
            "itself rather than reporting the product.\n"
            "WHAT MUST BREAK: constraint 139's half. A COMPUTED `import(expr)` is the module "
            "loader, which no scanner over program text can catch and which deleting `fetch` does "
            "not touch - measured, `data: evaluated in a process` - and `eval` and `new Function` "
            "come back with it (`script-src` without `'unsafe-eval'` is what refused them).\n"
            "WHAT MUST HOLD: every REALM clause, the volume, and the fault. The strip is "
            "in-realm and owes nothing to a header: ambient OPFS is still gone, the kernel's bytes "
            "are still intact, and the bypass program still faults with SIGABRT. The two halves "
            "being disjoint is a measured claim (constraint 187), and these two controls are where "
            "it is asserted.",
        serve_kwargs={"csp": False},
        fixture=None,
        expects={"m6": Expect(
            Outcome.FAIL,
            why="the module loader must be unbounded again while the realm stays stripped",
            failed=_NO_CSP_FAILS,
            held=held_rest(M6_LABELS, _NO_CSP_FAILS),
        )},
    ),
    "no-poll-wake": NegativeControl(
        name="no-poll-wake",
        why="no_poll_wake=1: parked `poll` calls are no longer re-evaluated when anything replies "
            "(the cfg.noPollWake hook clears the flag `reply` tests). A blocking poll can then "
            "only ever answer from its own timeout.\n"
            "WHAT MUST BREAK: constraint 42's wake. A process parked in `poll` over a pipe and a "
            "terminal must be woken by whichever becomes ready first — that is the whole reason "
            "`poll` exists here, because a process has one futex word and one outstanding call. "
            "The stage reports what it saw down the pty and signals pass or fail in its EXIT CODE, "
            "so the failure is "
            "'it timed out having seen nothing' rather than a harness timeout.\n"
            "WHAT MUST HOLD: everything else, including `poll_ready` — reporting readiness "
            "synchronously does not go through the wake at all, and a control that moved both "
            "would not say which half it removed.",
        serve_kwargs={},
        fixture=None,
        query=(("no_poll_wake", "1"),),
        expects={"m4b": Expect(
            Outcome.FAIL,
            why="the parked poll must time out instead of waking, while synchronous readiness "
                "reporting is untouched",
            failed=_NO_POLL_WAKE_FAILS,
            held=held_rest(M4B_LABELS, _NO_POLL_WAKE_FAILS),
        )},
    ),
    "kernel-stall": NegativeControl(
        name="kernel-stall",
        why="stall_us=2000: every kernel handler busy-waits 2 ms before it replies "
            "(src/kernel/kernel.mjs:513-516 installs the hook, and refuses unless the page asked "
            "for a bench boot). M0's own negative control, MILESTONES.md - the author's hand run "
            "at N=16 gave p99 29,673.6 us and a KILL verdict, and this is that run made "
            "re-runnable. window_ms is widened WITH the stall and for one reason: 2 ms per call "
            "serialises the channel, so the check's own 400 ms window yields ~200 samples and "
            "summarise.mjs:112 withholds a p99 below 1,000 of them. Without the wider window the "
            "p99 expectation would fail for want of samples rather than on a number over the "
            "bar, and the control would be named for something it did not demonstrate",
        serve_kwargs={},
        fixture=None,
        query=(("stall_us", "2000"), ("window_ms", "2600")),
        expects={"syscall": Expect(
            Outcome.FAIL,
            why="a kernel that takes 2 ms in the handler must put the p99 over the accept bar "
                "read from bench/syscall-contention/bars.json, and must break nothing else",
            failed=_STALL_FAILS,
            held=_STALL_HOLDS,
        )},
    ),
    "reply-without-notify": NegativeControl(
        name="reply-without-notify",
        why="one reply per process is published with its Atomics.notify DROPPED "
            "(src/kernel/kernel.mjs, `reply`, as served bytes - there is no cfg key inside the "
            "single writer of SEQ), so the only thing that can find that reply is the stub's "
            "finite re-arm. ONE CLAUSE MAY GO RED AND IT IS THE LATENCY ONE: constraint 46's "
            "re-arm is what makes a missed wake cost 50 ms instead of a reply, and "
            "`timedOutButReplied` is the counter that says it happened. It exists because the "
            "suite asserted that counter at 0 and "
            "intermittently went red on its own inversion in a loaded browser - with the plain "
            "expectation FALSE, i.e. the race observed and handled. Measured under this control: "
            "timedOutButReplied 16, timedOut 0, parks of 50.1-54.9 ms on SYS_getpid, pooled max "
            "55,060 us. It is the re-runnable control for `re-arms under the ceiling`, and the "
            "LABELS IT LEAVES STANDING are the reading: a missed wake costs 50 ms, never a reply",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_reply_without_notify,
        expects={"syscall": Expect(
            Outcome.FAIL,
            why="a wake that never arrives must put 16 parks past REARM_MS and the ceiling clause "
                "red - and must leave every correctness clause standing, because the park "
                "re-arms, finds the reply already published, and returns it",
            failed=_NO_NOTIFY_FAILS,
            held=_NO_NOTIFY_HOLDS,
        )},
    ),
    "no-hover-grace": NegativeControl(
        name="no-hover-grace",
        why="no_hover_grace=1: the taskbar's thumbnail flyout loses its grace period, so "
            "`pointerleave` on the button closes the panel at once. Constraint 295's own defect.\n"
            "HOW IT IS APPLIED, because it is the only control here that is not a switch the page "
            "reads: `www/m14.html` is M14's file and carries no such switch, so `check_m15` "
            "installs the listener through the page's own published `M14.shell` handle — which is "
            "`bench/m14-shell/firefox-hover.py`'s control moved into the registered suite. AFTER "
            "THE SPAWN AND NOT BEFORE: `Taskbar.sync` rebuilds the button band when a window "
            "appears, so a listener attached earlier is on an element that no longer exists, and "
            "the check asserts how many buttons were rewired.\n"
            "WHAT MUST BREAK: the crossing, and the thumbnail read at its own centre afterwards — "
            "there is no panel left to read. The panel sits `TASKBAR_H + 6` px above the bar, so "
            "the pointer crosses pixels over NEITHER element.\n"
            "WHAT MUST HOLD: the twelve core utilities, every one of them, which is what makes "
            "this control about the flyout. It rewires one listener on the shell and touches "
            "nothing a program does.\n"
            "WHAT IT IS ABOUT: a reader reported being 'unable to scroll up to focus on a "
            "specific process'. There was nothing to scroll — the panel was being taken away "
            "mid-gesture.",
        serve_kwargs={},
        fixture=None,
        query=(("no_hover_grace", "1"),),
        expects={"m15": Expect(
            Outcome.FAIL,
            why="the panel must close in the gap the pointer has to cross, and the coreutils must "
                "be untouched",
            failed=_NO_HOVER_GRACE_FAILS,
            held=held_rest(M15_LABELS, _NO_HOVER_GRACE_FAILS),
        )},
    ),
    "milestone-unchecked": NegativeControl(
        name="milestone-unchecked",
        why="NOT A WORLD: a registry control, and the only one here that starts no browser. "
            "`audit()` takes its registry and its milestone list as ARGUMENTS, so this runs rule "
            "16 over `MILESTONE_FIXTURE_TABLE` — a committed markdown table carrying one row no "
            "check in this registry claims — and the run MUST raise RegistryError.\n"
            "WHY NOT 'DELETE A REGISTRATION AND WATCH IT FIRE': that is a source edit nobody "
            "re-runs, and a rule that certifies itself is a rule nobody has seen work. The "
            "fixture goes through `milestones_in_text`, so the PARSER that reads the tracker is "
            "exercised too — a fixture handing `audit` a ready-made tuple would leave it "
            "unproven.\n"
            "WHAT IT IS ABOUT: M15 shipped with zero registered checks and no floor, over 1,000 "
            "lines of src/bin/, and nothing in this file could say so.",
        serve_kwargs={},
        fixture=None,
        expects={"m15": Expect(
            gate_reason("milestone-unchecked"),
            why="rule 16 must refuse a milestone list carrying a row no check claims, before any "
                "phase starts. No check runs and no expectation is recorded.",
        )},
    ),
    "no-surface-fill": NegativeControl(
        name="no-surface-fill",
        why="no_surface_fill=1: `Surface` appends its canvas with no CSS box of its own, so it "
            "renders at the backing store's intrinsic size (the `setSurfaceControls` hook in "
            "src/wm/surface.mjs). The extent contract, unnumbered — removed.\n"
            "WHAT MUST BREAK: the extent and the clipping, at BOTH ratios, and nothing else.\n"
            "WHERE IT BITES, because the declaration rests on this: a canvas is a REPLACED "
            "element, so when the backing store IS the client box a canvas with no width still "
            "lands exactly on it — `files` and `img` fill their client areas even under this "
            "control. `paint -w 900 -h 120` does not, and that window is on the page precisely so "
            "this control has something to break: measured, 1 of 4 windows off by 1,142 CSS px "
            "with `scrollWidth` 1,530 against a `clientWidth` of 388. WITHOUT THAT FIXTURE THIS "
            "CONTROL HELD THE CLAUSE IT IS NAMED FOR.\n"
            "WHAT MUST HOLD: the unit, the row count, the pixel extent, `/proc`, the menu and the "
            "selection. The surface still follows the frame — what goes is the CSS box it is "
            "presented in, which is the renderer's half and not the program's.",
        serve_kwargs={},
        fixture=None,
        query=(("no_surface_fill", "1"),),
        expects={"m16": Expect(
            Outcome.FAIL,
            why="a canvas must stop being its client area while every program keeps re-surfacing",
            failed=_NO_SURFACE_FILL_FAILS,
            held=held_rest(M16_LABELS, _NO_SURFACE_FILL_FAILS),
        )},
    ),
    "frozen-surface": NegativeControl(
        name="frozen-surface",
        why="frozen_surface=1: `files` and `img` are spawned with their own declared "
            "`--no-resurface` flag, so they drain a `WEV_CLIENT` and ignore it. The pre-M16 "
            "programs exactly — a backing store frozen at whatever the window opened at, "
            "CSS-stretched over the frame for ever afterwards.\n"
            "WHAT MUST BREAK: the store stops following the frame, the list stops gaining rows, "
            "and the image stops being re-rendered. THE ROW-COUNT CLAUSE CARRIES ITS NAMES WITH "
            "IT: the count is read at the name column's x, converted with the scale the CLIENT "
            "AREA measures, and a frozen store is not at that scale — so the column is not where "
            "a reader of the client area looks and the names are not found at all, which is the "
            "defect in the small.\n"
            "WHAT MUST HOLD: the extent, because the fill is the RENDERER's — that split is why "
            "these are two controls and not one. `/proc` holds too: the kernel measures the client "
            "box whatever a program does with it.\n"
            "WHAT IT IS ABOUT: this is the reader's bug 4, as a world. A file manager made taller "
            "showed more background; an image made bigger got blurrier.",
        serve_kwargs={},
        fixture=None,
        query=(("frozen_surface", "1"),),
        expects={"m16": Expect(
            Outcome.FAIL,
            why="a program that ignores the client box must draw into a store that never changes",
            failed=_FROZEN_SURFACE_FAILS,
            held=held_rest(M16_LABELS, _FROZEN_SURFACE_FAILS),
        )},
    ),
    "css-px-surface": NegativeControl(
        name="css-px-surface",
        why="css_px_surface=1: `files` passes its CSS-px layout constants to `win_surface` "
            "unscaled, through its own declared flag. TODAY'S BEHAVIOUR, and the reader's bug 2.\n"
            "WHAT MUST BREAK, AND WHERE: ONE clause, at dpr 2 only — the surface is half the "
            "content box, so the text is half the size it says it is. At dpr 1 the page is GREEN, "
            "because a CSS pixel IS a device pixel there and the unit error is numerically "
            "invisible.\n"
            "THAT PAIR IS THE WHOLE POINT. It is the only evidence that this suite can see a unit "
            "error at all, and it is why `check_m16` loads its page once per ratio: every "
            "registered size clause in this project before M16 ran at one ratio, and M11 and M12 "
            "each cost a milestone to exactly that (constraint 264).\n"
            "WHAT MUST HOLD: everything else at both ratios, the ROW COUNT INCLUDED — the program "
            "still refits to the measured height, it just draws into a store half the size.",
        serve_kwargs={},
        fixture=None,
        query=(("css_px_surface", "1"),),
        expects={"m16": Expect(
            Outcome.FAIL,
            why="the unit error must be red at dpr 2 and invisible at dpr 1",
            failed=_CSS_PX_SURFACE_FAILS,
            held=held_rest(M16_LABELS, _CSS_PX_SURFACE_FAILS),
        )},
    ),
    "ev-b-pointer": NegativeControl(
        name="ev-b-pointer",
        why="ev_b_pointer=1: `top` is spawned with its own declared `--ev-b-pointer` flag, "
            "which restores `if (!(ev.b & WPTR_DOWN))`. `ev.b` is the pointer's Y and `WPTR_DOWN` "
            "is 0x10, so a press selects a row only where bit 4 of the y happens to be set.\n"
            "THE ONE CONTROL HERE WHOSE SUBJECT IS ALREADY FIXED, which is what makes it a "
            "negative control rather than a source mutation: `de8a68a` corrected the test, and "
            "this puts committed code back into the state a reader hit.\n"
            "WHAT MUST BREAK: the selection. Measured at dpr 2, four of the five presses land on "
            "a y with the bit CLEAR and are dropped; at dpr 1 two of five are. Either way the "
            "clause goes red — and the failure is PERIODIC IN Y, which is why the proof drives "
            "five rows and not one: a single press would have passed by luck.\n"
            "WHAT MUST HOLD: everything else, and THE SWEEP CLAUSE ABOVE ALL — that one is a "
            "statement about the inputs the check chose, and a control that moved it would be "
            "hiding which presses the defect drops rather than demonstrating them.",
        serve_kwargs={},
        fixture=None,
        query=(("ev_b_pointer", "1"),),
        expects={"m16": Expect(
            Outcome.FAIL,
            why="a press on a row whose y has bit 4 clear must select nothing",
            failed=_EV_B_POINTER_FAILS,
            held=held_rest(M16_LABELS, _EV_B_POINTER_FAILS),
        )},
    ),
    "forget-samples": NegativeControl(
        name="forget-samples",
        why="forget_samples=1: `top` is spawned with its own declared `--forget-samples` flag, "
            "which drops the PREVIOUS sample after every `/proc` read. No pair is ever comparable, "
            "so every rate divides by nothing and every figure cell draws the unknown mark.\n"
            "IT IS THE FIRST-SAMPLE PICTURE HELD PERMANENTLY, and that is the shape that makes it "
            "the right control. The first table any run of this program draws has no predecessor "
            "and is all marks BY CONSTRUCTION, so the normal world's green is evidence that a "
            "second read happened, was stamped and was divided. This world removes exactly the "
            "second read's usefulness and nothing else: the `/proc` walk still happens, the table "
            "still re-lists, the rows still sort, the selection still works.\n"
            "AND IT IS THE ONLY RUN THAT CAN SAY THE RATE CLAUSES ARE COUPLED TO THE SAMPLING. An "
            "assertion over four columns of constants inverts under `--prove-failure` and fires "
            "just as happily as one over a measurement, so inversion cannot answer this — which is "
            "the standing reason every check here owes a control as well.\n"
            "WHAT MUST BREAK: two of the four rate clauses — the measured non-zero, the caption's "
            "interval, and the interval against `REFRESH_MS` — plus the page's own verdict at BOTH "
            "ratios, because the verdict is the AND of every proof and this proof fails in both "
            "passes.\n"
            "WHAT MUST HOLD, AND IT IS THE DECLARATION'S LOAD-BEARING HALF: `every figure cell is "
            "a measured rate or the unknown mark, and none is negative`. A table of marks satisfies "
            "it, which is the point — that clause is about the PARTITION and the absent minus sign, "
            "not about anything being measured, and a control that moved it too would be a control "
            "that merely broke the program. Every other M16 clause holds: the ratios, the extents, "
            "the client boxes, the `/proc` lines, the right-click and all three selection clauses.",
        serve_kwargs={},
        fixture=None,
        query=(("forget_samples", "1"),),
        expects={"m16": Expect(
            Outcome.FAIL,
            why="a rate with no predecessor to difference against is not a rate, and the table "
                "must say so rather than print a zero",
            failed=_FORGET_SAMPLES_FAILS,
            held=held_rest(M16_LABELS, _FORGET_SAMPLES_FAILS),
        )},
    ),
    "no-clip": NegativeControl(
        name="no-clip",
        why="no_clip=1: `Surface` COUNTS the `DL_CLIP` op and does not apply it (the "
            "`setSurfaceControls({noClip})` hook in src/wm/surface.mjs), so a row scrolled under "
            "the header paints over it. `docs/PLAN-SHELL.md` §M17's first control.\n"
            "WHAT MUST BREAK: the header pixel, and nothing else. THE CLAMP CLAUSES MUST HOLD — "
            "the plan requires that in as many words, and a control that also moved them would be "
            "evidence about a page rather than about a clip.\n"
            "ONE WORLD AND ONE DEFINITION: the op is dropped by the RENDERER and not by the "
            "program. `src/bin/files.mjs` deliberately ships no flag that omits the op, because "
            "two ways to produce one world is how they come to disagree.\n"
            "WHERE IT BITES, because the declaration rests on it: proof 2 hunts for an offset at "
            "which a row really does overhang the clip's top edge before it reads the pixel. "
            "Without that fixture the clause is an assertion about an empty band and this control "
            "would hold the very clause it is named for — M16's `hasAspectFixture` is the same "
            "lesson, measured.",
        serve_kwargs={},
        fixture=None,
        query=(("no_clip", "1"),),
        expects={"m17": Expect(
            Outcome.FAIL,
            why="an unclipped row must paint over the header the batch drew before it",
            failed=_NO_CLIP_FAILS,
            held=held_rest(M17_LABELS, _NO_CLIP_FAILS),
        )},
    ),
    "raw-wheel": NegativeControl(
        name="raw-wheel",
        why="raw_wheel=1: `src/wm/winhost.mjs` posts the BROWSER's `deltaY` with the surface "
            "scale dropped, through `setHostControls` — M16's units defect in the one place M17 "
            "could repeat it. NOT one of the three controls `docs/PLAN-SHELL.md` §M17 names; it "
            "is the host slice's own, and it is registered because it is the only world that "
            "turns the magnitude clause.\n"
            "WHAT MUST BREAK: the scroll MAGNITUDE, and nothing else. Measured: a deltaY of 100 "
            "at a scale of 2 posts `dy: 100` instead of `dy: 200`, and the position stays "
            "(400,300) — so the aim and both clamps are untouched and a reader still scrolls, "
            "just by half as far.\n"
            "IT IS A NO-OP AT dpr 1 BY ARITHMETIC, so it is scored against this suite's dpr-2 "
            "viewport and the ratio the page rendered at is one of the check's own clauses. M11 "
            "and M12 each cost a milestone to a figure taken at one ratio (constraint 264); this "
            "is the same trap from the other side — a control that would prove nothing at the "
            "wrong one.\n"
            "WHAT IT SHOWS: that the nine clauses which read `host.lastWheel` back are "
            "self-consistency and not arithmetic. Measured — not one of them moves under this "
            "control, because every one of them divides by the conversion the host already got "
            "wrong.",
        serve_kwargs={},
        fixture=None,
        query=(("raw_wheel", "1"),),
        expects={"m17": Expect(
            Outcome.FAIL,
            why="a wheel posted in the browser's own unit must move the list by the wrong distance",
            failed=_RAW_WHEEL_FAILS,
            held=held_rest(M17_LABELS, _RAW_WHEEL_FAILS),
        )},
    ),
    "unclamped-scroll": NegativeControl(
        name="unclamped-scroll",
        why="unclamped_scroll=1: `docs/PLAN-SHELL.md` §M17's second control — `scrollBy` in "
            "src/bin/files.mjs accepts an offset outside [0, maxScroll], through that program's "
            "own declared `--unclamped-scroll` argv flag. The clamp clauses must fail alone.\n"
            "IT ARRIVES ON ARGV AND NOT IN A BOOT CFG, which is the one structural difference "
            "between this control and every other M17 one: the clamp is the PROGRAM's, so the "
            "world is selected where www/m17.html spawns `files` and not where it boots a kernel. "
            "bench/m17-wheel/probe.mjs cannot stand in for the same reason.\n"
            "THE PAGE MEASURES THAT THE FLAG WAS HONOURED and throws with an address if the "
            "program clamped anyway. A flag that silently fell through to the directory operand "
            "would let the clamp clauses report GREEN under the control whose whole job is to turn "
            "them red — which is 'a control a check believed was on and was not', the failure "
            "every control in this file is written against.\n"
            "NOTHING COUNTS A CLAMP IN THIS WORLD, deliberately: a clamp that did not happen must "
            "not be reported as one, or the program's own report would disagree with its "
            "behaviour and the check reads that report.",
        serve_kwargs={},
        fixture=None,
        query=(("unclamped_scroll", "1"),),
        expects={"m17": Expect(
            Outcome.FAIL,
            why="a list that accepts an offset past either end must fail the three clauses about "
                "where it stops, and hold the one about how far a notch moved it",
            failed=_UNCLAMPED_FAILS,
            held=held_rest(M17_LABELS, _UNCLAMPED_FAILS),
        )},
    ),
    "no-wheel-coalesce": NegativeControl(
        name="no-wheel-coalesce",
        why="no_wheel_coalesce=1: `docs/PLAN-SHELL.md` §M17's third control — the kernel APPENDS "
            "a notch instead of summing it into the tail, so against the same non-draining "
            "300-notch stream `queued:` must reach 300, `coalesced:` must stay 0, `dropped:` must "
            "reach 44 and the full-delta clause must fail.\n"
            "THE SWITCH IS `setWheelCoalesce(false)`, exported from src/kernel/wins.mjs and armed "
            "by a bench-gated `cfg.noWheelCoalesce` branch in src/kernel/kernel.mjs beside "
            "`cfg.noCascade`.\n"
            "THE PAGE MEASURES WHETHER IT GOT THE WORLD IT ASKED FOR and throws when the kernel "
            "coalesced anyway. FAIL-CLOSED IS THE WHOLE POINT: a page that merely passed the key "
            "would report green proofs over an unmodified kernel, with the kernel's own "
            "coalescing silently credited to the control. That is 'a control a check believed was "
            "on and was not', which every other control in this file is written against — and it "
            "is not hypothetical here: this control reported UNMEASURABLE until the boot branch "
            "existed, and the page's own measurement is what said so instead of a green run.\n"
            "WHAT THE DROPPED COUNT MEANS: `WIN_EVENT_CAP` is 256 and the stream is 300, so 44 "
            "records lap the ring — and `push` discards the NEWEST, which is the reader's latest "
            "notch. That is why the offset falls short rather than overshooting, and why the list "
            "moves the wrong way on a direction change.",
        serve_kwargs={},
        fixture=None,
        query=(("no_wheel_coalesce", "1"),),
        expects={"m17": Expect(
            Outcome.FAIL,
            why="an appended stream must lap the ring: queued rises by the stream length, "
                "coalesced stays 0, the newest records are dropped, and the program is told about "
                "fewer notches than the page sent it",
            failed=_NO_WHEEL_COALESCE_FAILS,
            held=held_rest(M17_LABELS, _NO_WHEEL_COALESCE_FAILS),
        )},
    ),
    "launcher-stale": NegativeControl(
        name="launcher-stale",
        why="`%s` is added to `HIDDEN_FROM_MENU` in the SERVED copy of src/bin/desktop.mjs, so a "
            "program that is in /usr/bin and in `OPENS_OWN_WINDOW` has no row in the start menu. "
            "A served-bytes fixture over the REPOSITORY root (`repo_fixture`), because "
            "www/index.html is the product and reads no control parameter: it calls "
            "`applyControls({})`, so the query route every other control here takes cannot reach "
            "it, and giving it one would be giving the product a proof mode (constraint 283).\n"
            "WHAT MUST BREAK: the three DERIVED clauses, and only those. The launchable set comes "
            "from `OPENS_OWN_WINDOW` in the repository's own copy of that file and the program "
            "list from `USR_ENTRIES`, so the expectation is unchanged while the page's menu is one "
            "row short — which is the whole point of deriving them.\n"
            "WHAT MUST HOLD: that the desktop is UP. The preflight, the kernel, the taskbar, the "
            "orb, the icons the desktop process published and the mount table are untouched, so "
            "what a reader sees is a working Windows 7 desktop with one program they cannot "
            "start.\n"
            "WHAT IT IS ABOUT: the ask this page answers, in the user's words — 'always up to "
            "date with the latest features'. A check carrying a hand-written list of programs "
            "comes out GREEN under this control, because the list and the menu are wrong "
            "together; that is the defect this control exists to tell apart from a check that "
            "reads the launcher's own allowlist. It is also the realistic mistake: the allowlist "
            "is an allowlist on purpose (src/bin/desktop.mjs:50), so a new program that draws its "
            "own window is unlisted until someone says otherwise."
            % LANDING_STALE_PROG,
        serve_kwargs={},
        fixture=None,
        repo_fixture=_landing_launcher_stale,
        expects={"landing": Expect(
            Outcome.FAIL,
            why="a program in /usr/bin that draws its own window must stop being reachable from "
                "the start menu, while the desktop around it keeps working",
            failed=_LAUNCHER_STALE_FAILS,
            held=held_rest(LANDING_LABELS, _LAUNCHER_STALE_FAILS),
        )},
    ),
    "menu-cluttered": NegativeControl(
        name="menu-cluttered",
        why="the one `OPENS_OWN_WINDOW` guard is DELETED from the start-menu loop in the SERVED "
            "copy of src/bin/desktop.mjs, so all 45 programs in /usr/bin get a row again and 30 of "
            "them own no window. Measured in that world: 47 rows shown against 14 applications. A "
            "served-bytes fixture over the REPOSITORY root (`repo_fixture`) for `launcher-stale`'s "
            "reason: www/index.html is the product and reads no control parameter (283).\n"
            "It is the smallest edit that undoes 290 and not a replay of the old product. The old "
            "one also wrapped a windowless row as `<name> (in a terminal)`; this leaves the bare "
            "name. `scripts/checks/landing.py`'s `intruders` reads both shapes, so it scores either "
            "world — and a one-line anchor cannot go stale around an inserted comment, which a "
            "longer needle did (the fixture refused with `found 0` rather than scoring an "
            "unbuilt world).\n"
            "WHAT MUST BREAK: one clause, and only one. The menu is a superset of the correct "
            "one, so every clause about an application HOLDS — the rows are all still there and a "
            "click still opens each window. Only `and no row for a program that owns no window` "
            "can tell a decluttered menu from the old one.\n"
            "WHAT MUST HOLD: that the desktop is UP, and that every application is reachable. "
            "This world is the shipped product of a fortnight ago; nothing about it is broken "
            "except that the menu is 44 rows to reach 14 applications.\n"
            "WHAT IT IS ABOUT: a clause that reads what is ABSENT passes a tree where its subject "
            "was never built, which is the failure mode docs/PRACTICES.md P16 is about. Reverting "
            "src/bin/desktop.mjs alone would otherwise leave the landing check green over a "
            "cluttered menu, because every other clause there is a positive one.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_landing_menu_cluttered,
        expects={"landing": Expect(
            Outcome.FAIL,
            why="a start menu that lists programs owning no window must be caught, while every "
                "application in it stays listed and launchable",
            failed=_MENU_CLUTTERED_FAILS,
            held=held_rest(LANDING_LABELS, _MENU_CLUTTERED_FAILS),
        )},
    ),
    "no-skel": NegativeControl(
        name="no-skel",
        why="`copySkelDesktop(env, deskDir, account)` is removed from `ensureDeskDir` in the "
            "SERVED copy of src/bin/desktop.mjs, so the session's Desktop is still CREATED and "
            "nothing is installed into it. A served-bytes fixture over the REPOSITORY root "
            "(`repo_fixture`) for `launcher-stale`'s reason: www/index.html is the product and "
            "reads no control parameter at all (constraint 283).\n"
            "WHAT MUST BREAK: two clauses with ONE cause — `the desktop drew its own icons onto a "
            "surface` and `and every shortcut the skel installs is drawn by its own Name`. With "
            "nothing installed `~/Desktop` is empty, so the desktop surfaces and draws no icon at "
            "all: measured `{'surfaced': True, 'runs': 0, 'labels': []}`. The expectation comes "
            "from `USR_ENTRIES`' own `skel/Desktop/*` rows in the repository's copy of "
            "src/kernel/providerfs.mjs and the `Name` field of each file they point at, so the "
            "four names are unchanged while the desktop has none of them. DECLARED AS ONE AND "
            "WIDENED BY THE RUN (docs/PRACTICES.md P3).\n"
            "WHAT MUST HOLD: `the dock published the rows the shell's menus are made of`. The "
            "start menu, the jump lists and the tray are `/usr/bin`'s rows and are untouched — so "
            "what a reader sees is a working Windows 7 desktop with NOTHING ON IT, which is the "
            "state this control exists to stop the suite calling healthy.\n"
            "IT FOUND A PRODUCT DEFECT ON ITS FIRST RUN: src/bin/files.mjs refused an EMPTY "
            "directory with exit 1 - a rule written for a typed operand - so an empty `~/Desktop` "
            "produced NO DESKTOP AT ALL (`state: error`, `no process took WROLE_DESKTOP within "
            "10000 ms`, account `exit 1, rows 0`). A reader who deleted every shortcut would have "
            "lost the desktop with them. `--desktop` is now the same exception `--bin` already "
            "was.\n"
            "WHAT IT IS ABOUT: `/etc/skel`'s job (docs/research/10-freedesktop-shell.md), which "
            "this tree gained in the slice before M25's switchover and which NO registered "
            "expectation covered — `grep -c skel` over this file was 0, and www/m19a.html knows "
            "`skel` only as one of the five base directories the SEED copies, which is the "
            "template arriving under the session tree and not its installation onto the desktop. "
            "It is also the realistic mistake: "
            "the copy hangs off the `mkdir` and off nothing else (constraint 28), so a slice that "
            "wires the folder and forgets the files leaves a reader a desktop with nothing on it "
            "and no error anywhere.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_landing_no_skel,
        expects={"landing": Expect(
            Outcome.FAIL,
            why="a reader's first desktop must carry the shortcuts the base installs, and the "
                "clause that counts rows cannot say so",
            failed=_NO_SKEL_FAILS,
            held=held_rest(LANDING_LABELS, _NO_SKEL_FAILS),
        )},
    ),
    "saver-unstaged": NegativeControl(
        name="saver-unstaged",
        why="THE WORLD AS IT SHIPPED FOR A WHOLE MILESTONE, and the reason this control exists is "
            "that nothing caught it (constraint 473). `DESKTOP_PROGRAMS` loses its `screensaver` "
            "entry and keeps `term`, which is `stageDesktop`'s own default and exactly what the "
            "product passed before this: M38 wrote the program, proved it, documented it in two help "
            "pages and gave it a setting and a control panel page, and `www/shell.mjs` never "
            "spawned it. The bare URL ran no saver.\n"
            "WHAT A READER GOT: nothing, at any timeout, for ever. They set `Sleep after` to twenty "
            "seconds in the Control Panel, the panel spawned the setter, the setter wrote "
            "`~/.config/screensaver` and signalled every process, the panel re-read the file and "
            "drew the new figure — and no process was listening, because none was running. Every "
            "part worked and the feature did not exist. That is the whole reason the clause reads "
            "the PIDS and not the list.\n"
            "A served-bytes fixture (`repo_fixture`) for `launcher-stale`'s reason: this page is the "
            "product and reads no control parameter at all (constraint 283).\n"
            "WHAT MUST BREAK: one clause, and only one. `every program the product stages is "
            "running, the screen saver included` goes red; `every staged program is given the live "
            "ceiling` HOLDS beside it, because that one iterates `PROGRAMS` and this control does "
            "not touch the row there — which is itself the finding, since a table row and a staged "
            "name are the two places this defect lived between.\n"
            "WHAT MUST HOLD: the entire rest of the page. The desktop boots, the taskbar is drawn, "
            "the icons are pictures, every help file is readable at a real prompt and every start "
            "menu row opens its window. A screen saver that never runs is INVISIBLE to anything "
            "that does not sit still in front of the product for twenty seconds, which is why no "
            "existing clause could see it and why a structural reading is the only cheap gate "
            "available.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_landing_saver_unstaged,
        expects={"landing": Expect(
            Outcome.FAIL,
            why="a program on the product's own staged list that never got a pid must be reported, "
                "because every other reading of a missing daemon is green",
            failed=_SAVER_UNSTAGED_FAILS,
            held=held_rest(LANDING_LABELS, _SAVER_UNSTAGED_FAILS),
        )},
    ),
    "worker-unmeasured": NegativeControl(
        name="worker-unmeasured",
        why="THE WORLD A READER MET, AND IT IS THE PAGE'S OWN WORDS: '3 required capabilities "
            "missing'. Three patches over the SERVED copy of www/index.html — the capability "
            "worker's constructor throws SecurityError (a policy forbidding a blob: worker, "
            "constraint 206), `if (workerProbe.fault)` becomes `if (false)` so the reason is "
            "DISCARDED, and `addRow`'s `fatal++` is suppressed so the three rows are drawn and not "
            "counted. A served-bytes fixture (`repo_fixture`) for `launcher-stale`'s reason: this "
            "page is the product and reads no control parameter at all (constraint 283).\n"
            "WHAT MUST BREAK: the pair, and only the pair. `a capability the preflight could not "
            "measure is named once` goes red because all three worker rows read MISSING and the "
            "page named no fault, which is ONE cause reported as THREE; `and each capability that "
            "worker measures has a row reading present` goes red beside it, and it is what makes "
            "the first clause non-vacuous rather than a count over an empty set.\n"
            "WHAT MUST HOLD: everything else on the page. The probe is a PROBE — the kernel's own "
            "worker is a module URL and not a blob — so the desktop, the dock, the shortcuts, the "
            "mount table and every launch are untouched. What a reader sees is a working Windows 7 "
            "desktop over a preflight that reported OPFS and Atomics absent after asking about "
            "neither.\n"
            "WHY THE THIRD PATCH, AND WHAT IT COSTS: without it `fatal` is 3, the page refuses, "
            "`INDEX.state` is 'aborted' and `check_landing` is UNMEASURABLE — and an UNMEASURABLE "
            "declaration may name no labels at all (audit rule 10), so this control would be "
            "satisfied by ANY breakage that aborts the page, which is the control-satisfied-by-any-"
            "failure this file exists to forbid. The refusal is correct and stays asserted "
            "elsewhere: `check_boot` reads the verdict three ways and gate N3 reads "
            "`refusal_want='fail'`. `addRow` draws the worker rows and nothing else, so the patch "
            "moves no other row's fatality.\n"
            "WHY IT IS THE REALISTIC MISTAKE: the three failure paths out of that worker are a "
            "timeout, an error event and a synchronous refusal, NONE of which the harness's Chrome "
            "ever takes — so the rendering of a fault was unexercised code reachable only by a "
            "reader in another engine, and the one that shipped named no cause at all.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_landing_worker_unmeasured,
        expects={"landing": Expect(
            Outcome.FAIL,
            why="a fault in the one worker three capabilities are probed inside must be named "
                "once, and must not be rendered as three absent capabilities",
            failed=_WORKER_UNMEASURED_FAILS,
            held=held_rest(LANDING_LABELS, _WORKER_UNMEASURED_FAILS),
        )},
    ),
    "doc-row-dropped": NegativeControl(
        name="doc-row-dropped",
        why="NOT A WORLD: a parser control, `milestone-unchecked`'s shape and the only other one "
            "here that starts no browser. `_doc_table_rows` takes its block as an ARGUMENT, so "
            "this runs it over `DOC_ROW_FIXTURE` — a committed page whose `OPTIONS` table carries "
            "one row separated from its gloss by ONE space — and the run MUST raise `Unmeasurable` "
            "NAMING that line.\n"
            "WHY A ROW AND NOT A MISSING TABLE: a row the predicate skips is indistinguishable "
            "from a row nobody wrote, and that is what shipped. `src/doc/editor.txt` documented "
            "`ctrl-shift-S` with one space, so the page documented 14 keys and `check_landing` "
            "asserted 13 — measured, and silent, because the only guard was `if not keys`, which "
            "tests for ZERO rows. Fourteen rows minus one raised nothing.\n"
            "WHY AN OPTION ROW AND NOT A CHORD: the predicate this replaced tested the LABEL'S "
            "SHAPE — `ctrl`, `alt`, `shift`, `F<digit>`, `esc`, `tab`, `enter` — and 25 of the 28 "
            "installed pages are prompt tools whose table is headed `OPTIONS` and whose labels are "
            "flags. Measured: that predicate matches 23 of the tree's 111 rows and none of the 88 "
            "on an `OPTIONS` page, so a single space on any of those 88 was still dropped in "
            "silence. The control is the case the old guard could not see.\n"
            "WHY NOT 'PUT THE SPACE BACK AND WATCH IT FIRE': that is a source edit nobody re-runs, "
            "and a guard that certifies itself is a guard nobody has seen work. The fixture also "
            "carries a `SYNOPSIS` line ABOVE its heading — two spaces of indent and legitimately "
            "not a row — so the run shows the opener does not reach past the delimiter rather than "
            "leaving that a thing to remember.\n"
            "WHY A GATE AND NOT AN INVERSION: the refusal happens in the expectation-DERIVATION "
            "pass, which holds no `Env` and can post no clause, so `--prove-failure` cannot reach "
            "it — inversion inverts expectations, and there is no expectation here to invert.",
        serve_kwargs={},
        fixture=None,
        expects={"landing": Expect(
            gate_reason("doc-row-dropped"),
            why="`_doc_table_rows` must refuse a two-column block holding a row its predicate "
                "cannot read, and must name the row, before any phase starts. No check runs and "
                "no expectation is recorded.",
        )},
    ),
    "one-click-opens": NegativeControl(
        name="one-click-opens",
        why="`clickBits` in the SERVED copy of src/wm/winhost.mjs answers a count of 2 for every "
            "DOWN record, so a single click is an activation. `docs/PLAN-SHELL.md` §M18's first "
            "control, in its own words.\n"
            "A SERVED-BYTES FIXTURE (`repo_fixture`) AND NOT A QUERY PARAMETER, and that is a "
            "property of the world rather than a preference: the bit is read in "
            "src/wm/winhost.mjs, which www/m18.html does not own, and that page deliberately "
            "parses no control parameter at all — a flag nobody consumes is a GREEN RUN OVER AN "
            "UNMODIFIED WORLD, which www/m17.html measured twice. `the page takes no control "
            "parameter` is the clause that holds it to that.\n"
            "WHAT MUST BREAK: `and it opened nothing`, which is the clause the plan names, AND "
            "SEVEN MORE — measured, declared, and a property of the world rather than of the "
            "check. A double-click is four mouse events, so this world turns the page's eleven "
            "gestures into `dblclicks: 9, activations: 8` and six spawned editors against 3, 4 "
            "and 2: the re-list is immediately followed by an activation, so the cursor it reset "
            "is set again, and the file double-click opens twice where the clause names one pid.\n"
            "WHAT MUST HOLD, AND IT IS THE PAIR THAT MATTERS: `a single click put the selection "
            "and the cursor on the row it hit`. A clause reading only 'it opened nothing' is "
            "satisfied by a window receiving no input at all, so the control has to turn the half "
            "about OPENING while the half about LANDING holds. It does.\n"
            "WHY THE PATCH IS ON THE FUNCTION AND NOT ITS LISTENER: `clickBits` is called from one "
            "place and the needle is its first line, so the fixture keeps patching the same fact "
            "whichever event the bits are read off — and a fixture that silently patched nothing "
            "is the worst case in this file, which is why `_patch_tree` verifies its own single "
            "replacement.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m18_one_click_opens,
        expects={"m18": Expect(
            Outcome.FAIL,
            why="a single click must come to open a row, which is the activation verb lost: a "
                "reader selecting a file would launch a program",
            failed=_ONE_CLICK_OPENS_FAILS,
            held=held_rest(M18_LABELS, _ONE_CLICK_OPENS_FAILS),
        )},
    ),
    "no-handler-table": NegativeControl(
        name="no-handler-table",
        why="`OPENS_FILES` in the SERVED copy of src/libos/std.mjs is emptied, so no extension "
            "names a program and `openerForPath` answers null for everything. "
            "`docs/PLAN-SHELL.md` §M18's second control.\n"
            "A SERVED-BYTES FIXTURE for `one-click-opens`'s reason: the table is src/libos/std.mjs's "
            "and the page parses no control parameter.\n"
            "WHAT MUST BREAK: the spawn clauses, BY NAME. The plan requires the refusal be "
            "'counted rather than silent', and it is: `activate` answers `refuse(row.name, \"no "
            "program in this system opens a file of that type\")`, so `account.refused` rises and "
            "`account.refusals` carries the ROW'S OWN NAME. That is what tells this world apart "
            "from a double-click nobody delivered, which looks identical in the pid list and says "
            "nothing in the account.\n"
            "WHAT MUST HOLD: the directory half, entirely. A folder row is activated by `relist` "
            "and consults no association, so the re-list, the title, the cursor reset, both Backs "
            "and the refusal at the bottom of the stack are untouched — which is the honest shape "
            "of 'the association is empty' as opposed to 'activation is broken'.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m18_no_handler_table,
        expects={"m18": Expect(
            Outcome.FAIL,
            why="a file row must open nothing and be refused by its own name, with the refusal in "
                "the program's account rather than only in a pid that never appeared",
            failed=_NO_HANDLER_TABLE_FAILS,
            held=held_rest(M18_LABELS, _NO_HANDLER_TABLE_FAILS),
        )},
    ),
    "keysym-as-byte": NegativeControl(
        name="keysym-as-byte",
        why="the surface's `keydown` listener in the SERVED copy of src/wm/winhost.mjs packs the "
            "keysym into the BYTE field — `#keys(id, bytes || [sym], e, 0)` — so an arrow reaches "
            "a process as a one-byte key no program binds. `docs/PLAN-SHELL.md` §M18's third "
            "control, in its own words: 'the page sends a keysym as a byte'.\n"
            "IT IS PATCHED IN THE HOST AND NOT POSTED BY THE PAGE, and www/m18.html says so where "
            "it declines to offer the flag: a page posting a `win-in` record of its own would "
            "bypass the trusted-input path every cursor clause rests on, so it would turn those "
            "clauses for the wrong reason. A double that cannot reach the real failure tests a "
            "world that does not exist (CLAUDE.md).\n"
            "WHAT MUST BREAK: the ARROW clause and the ALT+LEFT clause. WHAT MUST HOLD: every "
            "BYTE key, which the plan requires in as many words. `bytesForKey` already spells "
            "Enter 10 and Backspace 127, so the patch leaves them exactly as they were — Enter "
            "still activates, Backspace still goes back, the third Back is still refused by name, "
            "and the click counts never pass through this listener at all.\n"
            "WHAT IT IS ABOUT: `a == 0` is the discriminator between a keysym and a key's bytes "
            "(src/abi.mjs `keysymOf`), and this is that discriminator removed. It is the world "
            "before M18 with the keys no longer dropped — which is the one world in which an "
            "arrow arrives and still moves nothing.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m18_keysym_as_byte,
        expects={"m18": Expect(
            Outcome.FAIL,
            why="an arrow delivered as a byte must leave the cursor where the pointer put it, so "
                "Enter re-opens the pointer's row and the clause fails by naming the wrong file",
            failed=_KEYSYM_AS_BYTE_FAILS,
            held=held_rest(M18_LABELS, _KEYSYM_AS_BYTE_FAILS),
        )},
    ),
    "frame-row-offset": NegativeControl(
        name="frame-row-offset",
        why="the SERVED copy of src/bin/doom.mjs addresses a strip payload by the FRAME row "
            "instead of the row within the strip: `const at = BITMAP_HEADER + (y * W + sx) * 4` "
            "where the product writes `(y - top)`. A frame is four strips and each strip is its "
            "own bitmap, so rows 0..49 of the frame go into all four payloads and rows 50..199 of "
            "every one of them are never touched -- a quarter of the picture, drawn four times "
            "over. `bench/m37-doom/assets.mjs --control strip-row-offset` is the same break under "
            "node and measures it as 16,000 of 64,000 pixels covered.\n"
            "What must break: the strip-coverage clause and the page's own verdict. Two "
            "labels, and the set took THREE corrections to arrive at. "
            "The first declaration named the "
            "pixel comparison, on the reasoning that patching the program moves one side only. "
            "It does not: `www/m37.html` imports `renderFrame` from the SERVED copy of "
            "`src/bin/doom.mjs` on purpose, because a page carrying its own copy of that "
            "arithmetic is the duplication the single-definition rule forbids, so the patch "
            "moves the page's expectation and the program's output together and `every sampled "
            "pixel is the one the page rendered` holds. The gate said so in one run: a declared "
            "label that held, and an undeclared one that failed.\n"
            "What fails instead is `every strip on screen carries written pixels`, which names "
            "the defect, and `and the sample is not one flat colour`, which catches it by "
            "consequence. The SECOND correction is why the first of those exists. The flat-colour "
            "clause was written as an anti-vacuity guard -- without it, 25 matches would be "
            "satisfied by a flat frame compared against a flat frame -- and it was this control's "
            "only red until a critic observed that it is load-bearing by accident: three quarters "
            "of the frame being unwritten makes the sample flat for a reason that would evaporate "
            "if the lattice moved or the frame filled differently. Their suggested fix, sampling "
            "only the rows the strip writes, is wrong here and the measurement says why -- under "
            "this patch strip 0 is drawn CORRECTLY and the other three are dropped, so a sample "
            "confined to strip 0 agrees in both worlds and this control would move nothing but "
            "the verdict. The clause added instead reads ALPHA, one point per strip: "
            "`encodeBitmap` zero-fills and `renderFrame` fills every column from ceiling to "
            "floor, 16,000 of 16,000 pixels per strip at alpha 255, so an alpha of 0 is a payload "
            "nothing was written into.\n"
            "The THIRD correction dropped the flat-colour clause from the declared set, and "
            "adding the alpha clause is what caused it: one point per strip puts strip 0 -- "
            "the one this patch draws CORRECTLY -- into the sample, so the broken world still "
            "shows that strip's real content, 6 distinct colours over 25 matches with 5 "
            "moved. The clause holds here, so the critic was right about the mechanism and "
            "wrong about which clause to change. It stays in the check as an anti-vacuity "
            "guard and is no longer claimed as a consequence of this defect.\n"
            "What that means for the division of labour, stated rather than implied. The "
            "browser's pixel comparison is a check on the CHANNEL: a blit that did not land, a "
            "strip the page drew at the wrong offset, a payload that did not cross. It is NOT a "
            "check on the program's addressing, and cannot be while page and program share one "
            "`renderFrame`. The addressing is gated where an independent reader exists -- "
            "`bench/m37-doom/assets.mjs --control strip-row-offset`, whose `pixelAt` is "
            "deliberately not the writer's arithmetic, and which measures the break as 16,000 of "
            "64,000 pixels covered. The two halves are not substitutes.\n"
            "What must hold is every figure this check reports: the ray casting is untouched, so "
            "`paintSpan` returns the same `drawn` either way -- it writes the same number of "
            "pixels to the wrong places. Segments, portals, pixels, open columns, the frame rate "
            "and both frame times are IDENTICAL in both worlds, and so is every WAD reading and "
            "every key clause.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m37_frame_row_offset,
        expects={"m37": Expect(
            Outcome.FAIL,
            why="a renderer that writes every row into the wrong strip reports exactly the same "
                "counts and the same frame time as one that does not, so the only readings that "
                "can tell them apart are what is ON the canvas -- and with page and program "
                "sharing one `renderFrame`, that is the anti-vacuity clause and not the "
                "comparison",
            failed=_FRAME_ROW_OFFSET_FAILS,
            held=held_rest(M37_LABELS, _FRAME_ROW_OFFSET_FAILS),
        )},
    ),
    "stable-sort-off": NegativeControl(
        name="stable-sort-off",
        why="stable_sort_off=1: `compareRows`'s third term becomes `dir * (byKey || byName)` — the "
            "naive spelling — so the rows inside a tie group follow the sort's DIRECTION instead "
            "of staying ascending. `docs/PLAN-SHELL.md` §M19's first control.\n"
            "IT ARRIVES ON ARGV, like four of M19's five: the comparator is the PROGRAM's, so "
            "www/m19.html passes `--stable-sort-off` where it spawns `files` and not where it "
            "boots a kernel. The page applies it to BOTH spawns, because a control applied to one "
            "fixture and not the other is a page running two worlds at once.\n"
            "WHAT MUST BREAK: the tie clause, alone. THE ASCENDING LISTING IS IDENTICAL HERE — "
            "`dir` is +1, so `dir * byName` IS `byName` — which is why the clause reads BOTH "
            "directions and why `a header click sorted by that column` holds. A comparator that "
            "only reverses correctly is not stable.\n"
            "AND THE DIRECTORIES STAY FIRST, which is what keeps this apart from `folders-last`: "
            "they are a tie group under a `type` sort, so this world reverses them AMONG "
            "THEMSELVES and leaves them at the front. The position clause reads `slice(0, n)` "
            "sorted, so it is blind to the order inside the group — which belongs to the tie "
            "clause, and that is the one clause this control turns.\n"
            "WHERE THE FIXTURE BITES: the tree carries a THREE-ROW `.txt` tie on purpose. With no "
            "tie group there is nothing for a secondary key to order and this control would move "
            "nothing at all.",
        serve_kwargs={},
        fixture=None,
        query=(("stable_sort_off", "1"),),
        expects={"m19": Expect(
            Outcome.FAIL,
            why="a secondary key multiplied by the direction must shuffle the rows inside a tie "
                "group when the primary is reversed",
            failed=_STABLE_SORT_OFF_FAILS,
            held=held_rest(M19_LABELS, _STABLE_SORT_OFF_FAILS),
        )},
    ),
    "folders-last": NegativeControl(
        name="folders-last",
        why="folders_last=1: `compareRows`'s FIRST term is inverted, so directories come after "
            "files. `docs/PLAN-SHELL.md` §M19's second control, and its own `--folders-last` argv "
            "flag.\n"
            "WHAT MUST BREAK: the position clause, ALONE. The primary key and the stable term are "
            "untouched — the file rows keep the same relative order and the names still ascend "
            "inside each tie — so every other order reading holds. That is the whole reason the "
            "two sort clauses are separate expectations: a single `the list is sorted` clause "
            "would go red for this control and for `stable-sort-off` alike and separate "
            "nothing.\n"
            "IT MOVES THE SELECTION'S AIM AND NOT ITS CLAUSES. Every gesture on this page aims at "
            "a row by finding its NAME in the listing it just read, so a layout the control "
            "reordered is still aimed at correctly — which is the rule www/m19.html follows for "
            "the sort's sake and which this control is the test of.",
        serve_kwargs={},
        fixture=None,
        query=(("folders_last", "1"),),
        expects={"m19": Expect(
            Outcome.FAIL,
            why="directories after files must fail the clause that says they come first, in all "
                "three listings",
            failed=_FOLDERS_LAST_FAILS,
            held=held_rest(M19_LABELS, _FOLDERS_LAST_FAILS),
        )},
    ),
    "no-dir-stat": NegativeControl(
        name="no-dir-stat",
        why="no_dir_stat=1: the `lstat` goes back inside `if (!isDir)`, which is where it sat "
            "before M19 (src/bin/files.mjs, through its own `--no-dir-stat` flag). "
            "`docs/PLAN-SHELL.md` §M19's third control.\n"
            "WHAT MUST BREAK: the folder's DATE cell, and the count that says the call happened. "
            "TWO, and the second is not redundant — a date cell is ALSO empty when the stamp came "
            "back zero, which is a provider or synth inode rather than a skipped call, and "
            "`cellOf` draws the UNKNOWN mark for that case. The pair is what tells a call nobody "
            "paid from an answer nobody has.\n"
            "WHY THE FIXTURE IS UNDER /tmp AND NOT /usr. A provider mount publishes mtime 0 on "
            "every inode, so on `/usr` the folder date cell is the unknown mark with or without "
            "this control and the clause would be about the mount instead of the call. Measured, "
            "and www/m19.html says so where it builds the tree.\n"
            "WHAT MUST HOLD: `and the program's record agrees with the display list`. An "
            "unstatted row reports `''` and draws no op at all, so the two sides agree about a "
            "cell that is not there — a control that also moved that clause would be evidence "
            "about the program's bookkeeping rather than about the call.",
        serve_kwargs={},
        fixture=None,
        query=(("no_dir_stat", "1"),),
        expects={"m19": Expect(
            Outcome.FAIL,
            why="a directory nothing statted has no modification time, so its Date modified cell "
                "is empty and the count of directory stats is zero",
            failed=_NO_DIR_STAT_FAILS,
            held=held_rest(M19_LABELS, _NO_DIR_STAT_FAILS),
        )},
    ),
    "no-hover-coalesce": NegativeControl(
        name="no-hover-coalesce",
        why="no_hover_coalesce=1: `docs/PLAN-SHELL.md` §M19's fourth control — the kernel APPENDS "
            "a buttonless move instead of replacing the tail one, so against the same 40-sample "
            "stream into a held program `queued:` must rise by the sample count and `coalesced:` "
            "must stay 0.\n"
            "`dropped:` IS NOT ONE OF THIS CONTROL'S INSTRUMENTS, and the plan says so: the "
            "stream is 40 against a `WIN_EVENT_CAP` of 256, so an appending ring does not lap and "
            "`dropped` stays 0 in BOTH worlds. M17's reason, from the other side — a clause "
            "reading a counter that cannot move is a clause no control turns. `and the stream "
            "stayed inside the queue` is what says the ring was never the limit, and it HOLDS "
            "here, which is what makes `queued stood still` a reading of the coalescing rather "
            "than of the cap.\n"
            "IT IS A SERVED-BYTES FIXTURE, AND THE BOOT LEVER THIS CONTROL WANTS DOES NOT EXIST. "
            "`setHoverCoalesce(false)` is exported from src/kernel/wins.mjs and no boot-cfg branch "
            "in src/kernel/kernel.mjs consumes a `noHoverCoalesce` key — `cfg.noWheelCoalesce` has "
            "one at `:1705` and this has none, and that file is not this check's to edit. So the "
            "world is built out of the bytes the module that OWNS the switch is served as, which "
            "is M18's three controls' shape, rather than being reported as a control that turns "
            "nothing. When the branch lands this should be re-pointed at `cfg.noHoverCoalesce`: a "
            "query-only control is cheaper and reaches the kernel through its own interface.\n"
            "AND THE PAGE IS STILL HANDED `no_hover_coalesce=1`, which is not decoration. That "
            "key is what arms www/m19.html's own fail-closed guard, so the page MEASURES whether "
            "the appending kernel arrived and throws with the address if it did not — two "
            "independent readings of 'the control took', one in the fixture's occurrence count "
            "and one in the page's own measurement. A page that merely passed the key would "
            "report green proofs over an unmodified kernel with the kernel's own coalescing "
            "silently credited to the control, which is the failure every control in this file is "
            "written against.\n"
            "WHAT MUST HOLD: the LIGHT half, entirely. Appending delivers a hover to a DRAINING "
            "program exactly as replacing does, because every record goes straight to a parked "
            "reader and there is no tail to replace — which is why the page needs two windows at "
            "all, and which this control is the proof of.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m19_no_hover_coalesce,
        query=(("no_hover_coalesce", "1"),),
        expects={"m19": Expect(
            Outcome.FAIL,
            why="an appended stream must enter the ring record by record. Measured: queued 4 -> "
                "44 (+40), coalesced +0, dropped +0, pending 44, and the program resuming after "
                "its hold read 41 hover records — the stream plus the warm-up — against 1 with "
                "the replacement in place",
            failed=_NO_HOVER_COALESCE_FAILS,
            held=held_rest(M19_LABELS, _NO_HOVER_COALESCE_FAILS),
        )},
    ),
    "band-from-row": NegativeControl(
        name="band-from-row",
        why="band_from_row=1: every press arms a RUBBER BAND, a row's included, so the "
            "arbitration src/bin/files.mjs takes once at the press is removed and no drag session "
            "ever begins. `docs/PLAN-SHELL.md` §M19's fifth control, through that program's own "
            "`--band-from-row` flag.\n"
            "WHAT MUST BREAK: the DRAG half of the arbitration, alone. The band half is "
            "untouched — a band from empty space behaves in this world exactly as it does in the "
            "shipped one — which is why `the band had a rectangle and it crossed rows`, `and it "
            "selected exactly the rows it crossed` and `and it started no drag` all hold. A "
            "control that moved them too would be evidence about rubber bands rather than about "
            "the decision.\n"
            "AND THE PRESS STILL SELECTS. The arbitration is taken and then the press falls "
            "through to the selection branch either way, so `a press on a row replaced the "
            "selection with it` holds — which is what says the press landed on the row the page "
            "aimed at rather than in the gap between two, and keeps the clause above it the only "
            "one that moves.\n"
            "`and nothing was refused` HOLDS, and is kept out of the declaration for that reason: "
            "no drag is ATTEMPTED here, so nothing is refused, and `account.bands` reaches 2 "
            "rather than 1 — which is why that clause asserts `>= 1` and not a total.",
        serve_kwargs={},
        fixture=None,
        query=(("band_from_row", "1"),),
        expects={"m19": Expect(
            Outcome.FAIL,
            why="a press that arms a band cannot also start a drag, so the kernel has no live "
                "session to read between the move and the release",
            failed=_BAND_FROM_ROW_FAILS,
            held=held_rest(M19_LABELS, _BAND_FROM_ROW_FAILS),
        )},
    ),
    "no-seed": NegativeControl(
        name="no-seed",
        why="no_seed=1: `cfg.noSeed` skips the copy of the read-only base, so the volume carries "
            "no session tree at all. THE WORLD D40 REMOVES, as a run: `files` falls back to "
            "`/usr/share`, which is `MNT_RO` with `mutErrno: \"EROFS\"`, so every mutating verb "
            "M20 is about to add is unreachable from the one directory the file manager shows.\n"
            "A QUERY PARAMETER AND NOT A PATCH, because the kernel already offers the lever and "
            "it is deliberately NOT bench-gated (src/kernel/kernel.mjs). It is an OPT-OUT, so the "
            "product keeps the seed by default: a feature a page has to remember to request is a "
            "promise kept by hand.\n"
            "WHAT MUST BREAK: clause 1 ENTIRELY, four fifths of clause 2, the copy's write bit, "
            "and the four readings of clause 4 that need a tree to read. That is 18 labels, and "
            "they are named one by one rather than as 'the seed clauses' — a control satisfied by "
            "any failure verifies nothing.\n"
            "WHAT MUST HOLD, and this is the informative half. CLAUSE 3 SURVIVES ALMOST WHOLE: "
            "the base is unchanged, and it still refuses a mkdir with EROFS, a create and a "
            "delete — because the base's read-only-ness has nothing to do with the copy, which is "
            "exactly what clause 3 claims. CLAUSE 5 SURVIVES ENTIRELY: a volume that will not "
            "mount is not seeded whether or not the page asked for a seed. And `and after the "
            "delete it is gone` holds, because a file that was never created is also not there — "
            "which is why `a file can be created in the copy` is a separate expectation from it.",
        serve_kwargs={},
        fixture=None,
        query=(("no_seed", "1"),),
        expects={"m19a": Expect(
            Outcome.FAIL,
            why="a volume with no session tree has nothing to list, nothing to write in and "
                "nothing for a second boot to preserve",
            failed=_NO_SEED_FAILS,
            held=held_rest(M19A_LABELS, _NO_SEED_FAILS),
        )},
    ),
    "reseed-always": NegativeControl(
        name="reseed-always",
        why="CONSTRAINT 28'S DEFECT RESTORED, in the SERVED copy of src/kernel/seed.mjs: "
            "`maySeed`'s freshness conjunct goes, so the seed runs on every boot, and the "
            "destination is moved aside to `/home/nchafy.replaced` before the staged copy is "
            "renamed onto it. The second boot's reader comes back to a pristine base and their "
            "edit is under a name nothing points at — silent data loss presented as success, "
            "which is webxp's behaviour and the thing D40 had to be gated against.\n"
            "IT IS TWO PATCHES, AND THE SECOND IS NOT DECORATION. Measured: dropping the gate "
            "ALONE loses no data. The seed stages its copy under `SEED_STAGING` and publishes it "
            "with ONE rename, and `VFS.rename` answers ENOTEMPTY onto a non-empty directory "
            "(src/fs/vfs.mjs:663) — so an ungated second seed copies 39 files, fails the rename, "
            "rolls back and leaves the tree alone. The staging-and-rename design is a SECOND "
            "guard nobody wrote it to be, and a one-patch control would have turned only the two "
            "clauses that read the report while `and the edit made on the first boot SURVIVED` "
            "stayed coupled to nothing. That is the finding this control is built on.\n"
            "A SERVED-BYTES FIXTURE because src/kernel/seed.mjs owns the gate, has no `cfg` hook "
            "for it, and is not this check's to edit — M18's three controls' shape. The page is "
            "handed NO key: its clauses MEASURE the world, and a page that could select a seed "
            "world from its own URL would be a product with a reseed path in its query string.\n"
            "WHAT MUST BREAK: clause 4, and the five readings of it that a re-copy moves. WHAT "
            "MUST HOLD: clauses 1, 2 and 3 entirely, because the FIRST boot is identical in both "
            "worlds — a fresh volume is seeded either way and there is no destination to move "
            "aside yet. Clause 5 holds too: the ungated gate still demands a read-write mount, so "
            "a refusing volume is still not seeded. And `a second copy over the tree refuses "
            "EEXIST` holds, which is the honest shape of this world: the SEED lost the data, not "
            "the program's own O_EXCL.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m19a_reseed_always,
        expects={"m19a": Expect(
            Outcome.FAIL,
            why="a seed that runs on every boot and installs over the session's tree must lose "
                "the edit the first boot made, and must report that it ran",
            failed=_RESEED_ALWAYS_FAILS,
            held=held_rest(M19A_LABELS, _RESEED_ALWAYS_FAILS),
        )},
    ),
    "seed-moves-base": NegativeControl(
        name="seed-moves-base",
        why="THE SEED MOVES THE BASE INSTEAD OF COPYING IT, in the SERVED copy of "
            "src/kernel/seed.mjs: having copied `/usr`, it `rmdir`s the mountpoint directory the "
            "base sits on from the volume beneath. The plausible tidy-up once install media has "
            "been installed, and precisely the difference between a move and a copy.\n"
            "WHAT MUST BREAK: `and the base's mountpoint is still a directory on the volume "
            "beneath it`, ALONE. `/usr` still resolves through the mount table, so the base still "
            "reads and still refuses; what goes is constraint 238's rule — `ls /` loses `usr` and "
            "`cd /usr/..` answers ENOENT, which is the defect a reader reported and which the "
            "seed is now the only code positioned to cause, because it is the only thing that "
            "writes to the volume's root area.\n"
            "WHY NOT A WRITABLE BASE, which is the world this control's NAME suggests and which a "
            "reader would reach for first: IT IS NOT EXPRESSIBLE, and that was measured rather "
            "than assumed. `/usr` refuses at TWO independent layers — `mountReadOnly` at "
            "src/kernel/calls.mjs:297 and `SynthFS`'s own `mutErrno` at src/kernel/synth.mjs:192 "
            "— and the generated filesystem has NO write path at all, so no patch makes a write "
            "to the base land and no patch makes a write in the copy reach it. Clearing `MNT_RO` "
            "alone changes nothing a clause can see, because the second layer answers EROFS too. "
            "So clause 3's byte and mode readings rest on inversion, and that is stated here "
            "rather than left to be discovered: the world in which one tree answers to two names "
            "does not exist in this VFS.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m19a_seed_moves_base,
        expects={"m19a": Expect(
            Outcome.FAIL,
            why="a seed that removes the base's mountpoint leaves `/usr/..` unresolvable, so the "
                "one reading of clause 3 a control can move goes red and nothing else does",
            failed=_SEED_MOVES_BASE_FAILS,
            held=held_rest(M19A_LABELS, _SEED_MOVES_BASE_FAILS),
        )},
    ),
    "no-menu-guard": NegativeControl(
        name="no-menu-guard",
        why="no_menu_guard=1: `src/wm/winhost.mjs`'s `contextmenu` handler no longer calls "
            "`preventDefault`, so the BROWSER's own menu is not refused. "
            "`docs/PLAN-SHELL.md` §M20's first control.\n"
            "IT IS A HOST CONTROL AND NOT A PATCH, because `setHostControls` is the module's own "
            "declared interface and `www/m20.html` calls it on BOTH paths with all five keys "
            "spelled out. A page that set three of five would leave the other two holding "
            "whatever the last page in this realm asked for, which is why the check reads "
            "`controlsInForce` back.\n"
            "WHAT MUST BREAK: the `defaultPrevented` clause, ALONE. The record is kept either "
            "way — `contextmenus` counts every right press whether or not the guard fired — so "
            "this world reports `defaultPrevented: false` on a real event rather than an absence, "
            "and those are not the same world.\n"
            "WHAT MUST HOLD: everything else, including all five proofs. The guard is about the "
            "BROWSER's menu and not the system's, so a `win_menu` still reaches the kernel, the "
            "shell still draws the popup and every row of it is still clickable. That separation "
            "is the whole reason the clause is not folded into `a win_menu reached the kernel`: "
            "M16/R8's reported defect was a foreign menu over pixels a process drew, which is "
            "exactly this world, and a check that only counted raises could not see it.",
        serve_kwargs={},
        fixture=None,
        query=(("no_menu_guard", "1"),),
        expects={"m20": Expect(
            Outcome.FAIL,
            why="a right press whose default was not prevented leaves the browser's own menu "
                "licensed over a process's pixels, and `defaultPrevented` reads false on the "
                "event the host recorded",
            failed=_NO_MENU_GUARD_FAILS,
            held=held_rest(M20_LABELS, _NO_MENU_GUARD_FAILS),
        )},
    ),
    "silent-dismiss": NegativeControl(
        name="silent-dismiss",
        why="silent_dismiss=1: `WinHost.activateItem` returns before reporting a negative index "
            "from a context menu, so a dismissal reaches nothing. `docs/PLAN-SHELL.md` §M20's "
            "second control, and it sits in the ONE place both Esc and a click away go through — "
            "two gestures must not be two code paths that can disagree.\n"
            "WHAT MUST BREAK: the REPORT, at every layer below the gesture, and the menu the "
            "kernel is left holding. TWO clauses. `theDismissalWasReported` is the host, the "
            "kernel and the PROGRAM's own count, and the program's is the one that matters: it is "
            "parked in `poll` on the fd it raised the menu on, so a swallowed dismissal is a "
            "window that never wakes. `theKernelClosedTheMenu` moves with it because the kernel "
            "never hears the gesture at all — it keeps seven rows it will validate the NEXT index "
            "against, which is the stale-menu case `badItems` exists for.\n"
            "WHAT MUST HOLD, and this is the half that says the gesture really happened: `Esc "
            "dismissed the menu`. The SHELL closes its own popup and counts the dismissal "
            "page-side either way, and the GAP between that number and the host's report IS this "
            "control. A clause counting both would go red here AND for anything that stopped the "
            "Esc arriving, and would separate nothing — `the kernel accepted every choice and "
            "threw none out` is kept out of the choice count for the same reason, and holds.",
        serve_kwargs={},
        fixture=None,
        query=(("silent_dismiss", "1"),),
        expects={"m20": Expect(
            Outcome.FAIL,
            why="a dismissal nobody reports leaves the program parked on the fd it raised the "
                "menu on and the kernel holding a menu that is over",
            failed=_SILENT_DISMISS_FAILS,
            held=held_rest(M20_LABELS, _SILENT_DISMISS_FAILS),
        )},
    ),
    "menu-in-surface": NegativeControl(
        name="menu-in-surface",
        why="menu_in_surface=1: `src/bin/files.mjs` DRAWS the context menu into its own surface "
            "instead of calling `win_menu`, through that program's own declared "
            "`--menu-in-surface` flag. `docs/PLAN-SHELL.md` §M20's third control, and the reason "
            "a process may not draw one: `.window-body` is `overflow: hidden` "
            "(`src/wm/aero.mjs`), so the popup is CLIPPED at the client edge.\n"
            "WHAT MUST BREAK: proof 2 entirely, and proof 1's raise clauses. `pastBody` reads 0 — "
            "and the ANCHOR clause is what stops that zero being mistaken for a popup that "
            "happened to fit, because in this world there is no popup element at all.\n"
            "AND THE RUN STOPS AFTER PROOF 2, WHICH THE PAGE DECLARES WITH THE REASON. A popup a "
            "process paints HAS NO HIT TEST — it is drawn in `paint` and read in no press branch "
            "— so no row of it can be picked, and every verb below is driven by picking one. The "
            "keyboard route is undrivable too: `scripts/cdp.py`'s `KEYS` table carries no virtual "
            "key code for `F2`, `Delete` or a bare letter, so Ctrl+N/X/C/V and the two keysyms "
            "cannot be sent either. Running the whole sequence here turned EVERY clause on the "
            "page, and a control satisfied by any failure verifies nothing (CLAUDE.md) — so "
            "proofs 3, 4 and 5 come back `not driven` and their clauses are named in this "
            "control's declaration one by one rather than as 'the rest'.\n"
            "`the page was really driven` HOLDS, AND THAT IS NOT SLACK. This check asserts "
            "`M20_GESTURES_IN_SURFACE` EXACTLY in this world, so a drive that stopped at any "
            "other gesture is red — which is what keeps 'not driven' from being a world in which "
            "the page simply crashed.\n"
            "AND `and no menu went unrendered` HOLDS VACUOUSLY, recorded rather than worked "
            "around: no `win_menu` reaches the kernel here, so `menusUnrendered`, `host.menus` "
            "and `shell.contextOpens` are all 0 and the equality holds over nothing. That clause's "
            "own world is a host with NO SHELL — every page from M7 to M13 — and closing the "
            "vacuity needs a non-zero floor on `contextOpens` in www/m20.html, which this check "
            "does not own.",
        serve_kwargs={},
        fixture=None,
        query=(("menu_in_surface", "1"),),
        expects={"m20": Expect(
            Outcome.FAIL,
            why="a popup a process paints into its surface is clipped at the client edge, so no "
                "menu extends past `.window-body` and no row of one can be picked",
            failed=_MENU_IN_SURFACE_FAILS,
            held=held_rest(M20_LABELS, _MENU_IN_SURFACE_FAILS),
        )},
    ),
    "paste-clobbers": NegativeControl(
        name="paste-clobbers",
        why="paste_clobbers=1: a Paste REPLACES a name the destination already holds, through "
            "`src/bin/files.mjs`'s own declared `--paste-clobbers` flag. It drops the move's "
            "destination pre-check AND the copy's `O_EXCL` — one control over one behaviour "
            "expressed at two layers, because a reader's file is destroyed by either.\n"
            "THIS IS THE PAGE'S OWN CONTROL AND NOT THE PLAN'S, and it needed a SECOND PASTE to "
            "have a world at all. The flag only shows in a paste onto a name the destination "
            "already holds; a paste back into the directory the file came from is refused one "
            "branch earlier by `to === from`, with no errno. Before those two gestures existed "
            "the run's only EEXIST was the RENAME's, which this flag does not touch, and the "
            "control turned nothing — which must be rescoped rather than reported (CLAUDE.md).\n"
            "WHAT MUST BREAK: the KERNEL's EEXIST, what the refused paste left behind, and the "
            "count that says the refusal set is exactly the one the run provoked. The two EEXISTs "
            "on this page arrive from OPPOSITE SIDES — a copy opens `O_CREAT | O_EXCL` and the "
            "kernel answers; a rename has no such flag, because `rename(2)` replaces its "
            "destination by contract, so the program's own `lstat` is the only test — and this "
            "control removes exactly one of them. The RENAME's EEXIST holds, which is what says "
            "the two are really two.\n"
            "AND `the pasted bytes count the same as the source's` HOLDS: the clobbering paste "
            "writes the same source over the same destination, so the bytes are right for the "
            "wrong reason. That is precisely why `theRefusedPasteLandedNothing` reads "
            "`account.pasted.length` and not only the size.",
        serve_kwargs={},
        fixture=None,
        query=(("paste_clobbers", "1"),),
        expects={"m20": Expect(
            Outcome.FAIL,
            why="a paste that clobbers answers no EEXIST, lands a second file and shrinks the "
                "run's refusal set by one",
            failed=_PASTE_CLOBBERS_FAILS,
            held=held_rest(M20_LABELS, _PASTE_CLOBBERS_FAILS),
        ), "m21": Expect(
            Outcome.FAIL,
            why="the same flag reached through a DROP rather than through the Paste verb: "
                "`landOne` is the one function the two gestures share, so a drop onto a name the "
                "target already holds answers no EEXIST and overwrites the target's copy",
            failed=_M21_PASTE_CLOBBERS_FAILS,
            held=held_rest(M21_LABELS, _M21_PASTE_CLOBBERS_FAILS),
        )},
    ),
    "restore-overwrites": NegativeControl(
        name="restore-overwrites",
        why="restore_overwrites=1: `src/bin/files.mjs` drops the occupied-origin pre-check before "
            "a Restore's `rename`, through that program's own declared `--restore-overwrites` "
            "flag. `docs/PLAN-SHELL.md` §M21's first control.\n"
            "THE FILESYSTEM WILL NOT DO THIS FOR THE PROGRAM, measured rather than assumed. "
            "`vfs.rename` has no `RENAME_NOREPLACE`: it refuses a rename over a DIRECTORY, over a "
            "non-empty directory and over a type mismatch, and over a plain file it refuses "
            "NOTHING — `applyOp`'s RENAME arm deletes the standing entry, decrements nlink and "
            "FREES the inode, in one journal record (`bench/m21-bin/probe.mjs`: "
            "`renameRefused: null`, `freedInode: 8`, `clobbered: true`, with no tear needed at "
            "all). So the `lstat` this flag removes is the only test there is, and the probe "
            "asserts the clobber is still present — if the VFS ever grows a refusal, that run "
            "says to re-derive the pre-check.\n"
            "WHAT MUST BREAK: proof 2's refusal and the two things that make a refusal mean "
            "something. The errno and the message go because nothing refused; the OCCUPANT'S "
            "BYTES go because the clobber is the harm — a clause that only read the errno would "
            "stay green over a world in which the file a reader made after the delete is gone; "
            "and the payload's recoverability, the Bin's row, the landed/refused pair and the "
            "refusal count go with them.\n"
            "WHAT MUST HOLD: proof 1 entirely, which is what keeps this control about the "
            "pre-check and not about the Bin. One fixture decision in `www/m21.html` buys that "
            "and is recorded where it is made: the `readlink` reading is taken off a THIRD "
            "deleted row no world restores, because the account is the program's state at EXIT "
            "and a row this control restores is not there to be read.",
        serve_kwargs={},
        fixture=None,
        query=(("restore_overwrites", "1"),),
        expects={"m21": Expect(
            Outcome.FAIL,
            why="a restore with no pre-check answers no EEXIST, destroys the bytes a reader wrote "
                "at the origin path after the delete, and consumes a Bin row that should have "
                "stayed",
            failed=_RESTORE_OVERWRITES_FAILS,
            held=held_rest(M21_LABELS, _RESTORE_OVERWRITES_FAILS),
        )},
    ),
    "move-forced-copy": NegativeControl(
        name="move-forced-copy",
        why="move_forced_copy=1: `src/bin/files.mjs` offers `DOBJ_EFFECT_COPY` whatever the "
            "modifier is and wherever the row is, through that program's own declared "
            "`--move-forced-copy` flag. `docs/PLAN-SHELL.md` §M21's second control, and the plan "
            "requires it to move the effect clause ALONE.\n"
            "THE SHIPPED RULE IS NOT THE ROW'S WORDING, AND THE DIVERGENCE IS WHAT THIS CONTROL "
            "SCORES. The row says 'Ctrl held reports COPY; without it, a move'; what shipped is "
            "'Ctrl → COPY; otherwise MOVE iff the row is inside the session tree, else COPY', "
            "because a MOVE source cannot verify the COLLECTION — the kernel reports an effect for "
            "a drop that QUEUED and not one that was taken (constraint 245) — so the original goes "
            "TO THE BIN rather than to `unlink`. No Bin, no safe move, which is why this control "
            "belongs to the milestone that built one. Plain-drag-is-a-MOVE everywhere would also "
            "have turned `www/m10.html`'s committed COPY clause red, since that page drags out of "
            "`/usr/share` with no modifier.\n"
            "WHAT MUST BREAK: the MOVE half of proof 3, and nothing else. SIX clauses — the "
            "offer, the kernel's answer, the source that should have gone, the Bin entry it should "
            "have gone to, that entry's symlink, and the row the source window should have lost.\n"
            "WHAT MUST HOLD: the Ctrl half, BY CONSTRUCTION, which is the point of asserting the "
            "two as a pair — this world offers a copy for every row, which is what the Ctrl drag "
            "asked for anyway. And `and the move landed in the target, byte for byte` holds too: a "
            "COPY lands the same bytes under the same name, so the DESTINATION is right here and "
            "only the source's fate is wrong, which is exactly why the landing and the source are "
            "separate clauses.",
        serve_kwargs={},
        fixture=None,
        query=(("move_forced_copy", "1"),),
        expects={"m21": Expect(
            Outcome.FAIL,
            why="a drag whose effect is not a function of the gesture offers COPY for a plain "
                "drag inside the session tree, so the source stays, nothing is binned and the "
                "source window keeps the row",
            failed=_MOVE_FORCED_COPY_FAILS,
            held=held_rest(M21_LABELS, _MOVE_FORCED_COPY_FAILS),
        )},
    ),
    "stale-listing": NegativeControl(
        name="stale-listing",
        why="stale_listing=1: F5 serves the rows already in hand instead of re-reading the "
            "directory, through `src/bin/files.mjs`'s own declared `--stale-listing` flag. "
            "`docs/PLAN-SHELL.md` §M21's third control, and the plan requires it to move the F5 "
            "CONTENT clause alone.\n"
            "THE KEY STILL ARRIVES AND `refreshes` STILL RISES, which is the whole design of this "
            "world rather than a limitation of it: a refresh that COUNTS and does not re-list is "
            "indistinguishable from a working one except by CONTENT. So "
            "`theF5WasSynthesisedAndSaysSo` and `theKeysymReachedTheProgram` are untouched — a "
            "control that stopped the keysym would have turned both and separated nothing.\n"
            "WHAT MUST BREAK: the content, and the selection arithmetic that rests on it. THREE "
            "clauses, and the two selection ones are not double-counting: `refreshKept` is how "
            "many of the selected rows the re-read FOUND, and over a stale listing the row that "
            "is gone is still in hand — so the survivor is not the only row selected and the lost "
            "row is still highlighted. A reader is looking at a selection over a file that no "
            "longer exists.\n"
            "AND `and the row that arrived was not selected in its place` HOLDS, which is what "
            "says the selection is restored by NAME and not by index: a row this world never read "
            "cannot be selected by it, so that clause's own subject is the fresh path and is "
            "scored there.",
        serve_kwargs={},
        fixture=None,
        query=(("stale_listing", "1"),),
        expects={"m21": Expect(
            Outcome.FAIL,
            why="an F5 that re-draws the rows in hand shows neither the row that arrived nor the "
                "absence of the row that went, and keeps a selection over a file that is gone",
            failed=_STALE_LISTING_FAILS,
            held=held_rest(M21_LABELS, _STALE_LISTING_FAILS),
        )},
    ),
    "tray-outlives": NegativeControl(
        name="tray-outlives",
        why="tray_outlives=1: the shell REMEMBERS its tray rows instead of deriving them from "
            "`host.frames` on every `sync`, so an icon outlives the process that published it. "
            "`docs/PLAN-SHELL.md` §M22's first control, and the row calls it the classic tray "
            "defect.\n"
            "IT IS BUILT IN `www/m22.html` AND NOT IN `src/wm/taskbar.mjs`, which that page "
            "records as a finding rather than leaving as a surprise: the shipped shell has NO "
            "withdrawal step to skip — `trayRows()` is DERIVED from the host's frames every sync — "
            "so there is nothing there for a flag to remove. A control that turns nothing verifies "
            "nothing (CLAUDE.md), so the world is written at the one place it can live: the page "
            "wraps the shell's own `trayRows` in a cache. A `setShellControls({trayOutlives})` key "
            "would be the better home and is a change in a file this check does not own.\n"
            "WHAT MUST BREAK: BOTH READINGS OF THE WITHDRAWAL, and nothing else. `the kill "
            "withdrew the icon` is the plan's own sentence — the publisher dies and the icon goes "
            "with it — and `and it went when the last holder of the description died` is the "
            "second reading, which held even before `WinMgr.reapPid`. Under the cache neither goes "
            "at all, because a remembered row is never derived again.\n"
            "WHAT MUST HOLD: the published row and its flags, the click that runs its verb, the "
            "desktop WINDOW going with its process, and `and the kernel destroyed its windows "
            "too`. The cache is over the SHELL's rows, so the host's frame table and the kernel's "
            "`win-destroy` are untouched — which is what keeps this control about the withdrawal "
            "rather than about the kill, and what tells it apart from a world where teardown "
            "stopped destroying windows.",
        serve_kwargs={},
        fixture=None,
        query=(("tray_outlives", "1"),),
        expects={"m22": Expect(
            Outcome.FAIL,
            why="a shell that remembers its tray rows draws an icon for a process that is gone, "
                "which is a status icon reporting a program that cannot be running",
            failed=_m22_fails(_TRAY_OUTLIVES_FAILS),
            held=_m22_held(_TRAY_OUTLIVES_FAILS),
        )},
    ),
    "band-clips": NegativeControl(
        name="band-clips",
        why="band_clips=1: `.taskbar-band` keeps `overflow: hidden` — what it had while its own "
            "comment claimed it scrolled — through `src/wm/taskbar.mjs`'s declared "
            "`setShellControls({bandClips})`. `docs/PLAN-SHELL.md` §M22's second control.\n"
            "THE WORLD IS NARROWER THAN THE ROW'S WORDING AND THAT IS MEASURED. `overflow: hidden` "
            "still permits a PROGRAMMATIC `scrollLeft` — both engines — so the chevrons go on "
            "scrolling the band, `revealSlot` goes on revealing the last button and the "
            "REACHABILITY clauses HOLD. The row says the reachability clause must fail; a control "
            "scoped to it would turn nothing, and a control that turns nothing must be rescoped "
            "rather than reported (CLAUDE.md). So what is declared below is what the world really "
            "takes.\n"
            "WHAT MUST BREAK: the DRIVEN WHEEL, and the computed value that says the control is in "
            "force. TWO clauses. `and a driven horizontal wheel scrolls it` is the subject: a "
            "`hidden` scroller refuses a wheel outright, which is the gesture a hand actually makes "
            "at a taskbar. `and the band really is a scroller` asserts the COMPUTED `overflow-x` "
            "rather than the flag, so it is this control's applied-ness reading — a world the page "
            "asked for and the stylesheet did not deliver is a green run over an unmodified "
            "shell.\n"
            "WHAT MUST HOLD: everything else in the band proof, including `a vertical wheel moves "
            "it nothing` — which is 0 px in BOTH worlds and is the positive control that stops the "
            "horizontal clause being an assertion over whichever axis happened to work. A wheel "
            "over this band MUST carry deltaX: a deltaY moves it 0 px in both engines, measured.",
        serve_kwargs={},
        fixture=None,
        query=(("band_clips", "1"),),
        expects={"m22": Expect(
            Outcome.FAIL,
            why="a band that clips refuses a wheel, so the buttons past the 42 CSS px shrink floor "
                "are reachable by the shell's own chevrons and by no gesture a reader makes over "
                "the band itself",
            failed=_m22_fails(_BAND_CLIPS_FAILS),
            held=_m22_held(_BAND_CLIPS_FAILS),
        )},
    ),
    "save-to-window-fd": NegativeControl(
        name="save-to-window-fd",
        why="save_to_window_fd=1: `editor`'s save writes `[saved]` to the WINDOW fd and touches "
            "the filesystem not at all, through `src/bin/editor.mjs`'s own declared "
            "`--save-to-window-fd` flag. `docs/PLAN-SHELL.md` §M22's third control, and the "
            "behaviour it restores is the defect the milestone retires: a reader was told their "
            "edit was saved and it was not.\n"
            "THE ROW REQUIRES AN ASYMMETRY AND THE MEASUREMENT BORE IT OUT. `commitSave` returns "
            "the document's LENGTH under this flag, so the program still reports three saves of "
            "the right size, `savePath` still follows the Save As, the title still changes, the "
            "close dialog still names the destination, the cascade still runs and the screen still "
            "carries `[saved N byte(s) to P]` — with one extra `[saved]` line above it, which is "
            "why no clause here pins that screen verbatim. EVERY DRAWING CLAUSE HOLDS and the file "
            "is empty, which is exactly how the defect shipped.\n"
            "WHAT MUST BREAK: the FOUR byte clauses, each read by a `wc` or `grep` process that "
            "was not alive when the write happened, plus the defect's own counter. ctrl-S leaves "
            "the file at its opened length; Save As creates NO file at the second path, so `wc` "
            "answers a non-zero exit there; the `y` that closed the editor — the retired defect's "
            "own gesture, with no synthesised key in its route — leaves that path still absent; "
            "and `windowFdSaves` reads 3 with `toWindowFd` true, which is the one number that is "
            "not a reading of the bytes.\n"
            "AND THE EROFS CLAUSES HOLD, because the flag is PER-PROCESS ARGV. `www/m22.html` arms "
            "it on the editor that carries the byte clauses and spawns the `/usr` one without it, "
            "so the refusal is measured in a process that never saw the control. A boot-wide "
            "switch would have turned the refusal too — the same program cannot both refuse a write "
            "and skip it — and separated nothing.",
        serve_kwargs={},
        fixture=None,
        query=(("save_to_window_fd", "1"),),
        expects={"m22": Expect(
            Outcome.FAIL,
            why="a save that writes to the window fd reports three saves of the right size and "
                "leaves the file at its opened length, so every reading a reader can see is right "
                "and the bytes are not there",
            failed=_m22_fails(_SAVE_TO_WINDOW_FD_FAILS),
            held=_m22_held(_SAVE_TO_WINDOW_FD_FAILS),
        )},
    ),
    "no-payloads": NegativeControl(
        name="no-payloads",
        why="no_payloads=1: `Surface.prototype.replay` is wrapped so the blit payload map never "
            "reaches it, which is the shape of EVERY way the payload side-channel can fail — a "
            "kernel that posted none, a transport that dropped it, a host that did not forward "
            "it. Every `DL_BLIT` then counts as `blitsUnbacked` and draws nothing.\n"
            "IT IS BUILT IN `www/m23.html` AND NOT IN `src/wm/surface.mjs`, which that page "
            "records as a finding rather than leaving as a surprise: a `setSurfaceControls` key "
            "would be the better home and is a change in a file that slice did not own. The page "
            "is the supervisor and this is the renderer the page built, so the wrapper is at the "
            "one place it can live.\n"
            "WHAT MUST BREAK: the four clauses that read a PIXEL a payload put there, plus the "
            "renderer's own backed-blit count. `blitsUnbacked` is the one signal that tells 'the "
            "payload channel dropped it' from 'the program drew nothing', which are the same "
            "picture.\n"
            "WHAT MUST HOLD, AND THIS IS THE ASYMMETRY WORTH RUNNING IT FOR: every one of the six "
            "errno clauses. The refusals are the KERNEL's and this world is the RENDERER's, so a "
            "check that confused the two is reported here rather than passing. "
            "`and the extent is the payload's own` holds too — one pixel past a payload that drew "
            "nothing is still the clear colour — and so does `and both payloads rode the batch`, "
            "because the map DOES reach the page and the wrapper drops it one layer below. Those "
            "two holding is what says this control is the renderer's and not the transport's.",
        serve_kwargs={},
        fixture=None,
        query=(("no_payloads", "1"),),
        expects={"m23": Expect(
            Outcome.FAIL,
            why="a blit with no payload behind it draws nothing and raises no error anywhere, so "
                "a window is blank on its next repaint and every errno is still right",
            failed=_m23_fails(_NO_PAYLOADS_FAILS),
            held=_m23_held(_NO_PAYLOADS_FAILS),
        )},
    ),
    "no-refusals": NegativeControl(
        name="no-refusals",
        why="no_refusals=1: `m23blit` makes NONE of the six bad calls, through "
            "`bench/m23-page/program.mjs`'s own declared `--no-refusals` flag.\n"
            "THIS IS THE CONTROL THAT SAYS THE ERRNO CLAUSES ARE COUPLED TO THOSE CALLS. An "
            "assertion over a constant still inverts and still fires (CLAUDE.md), so "
            "`--prove-failure` cannot answer 'is this reading the kernel's refusals?'. Only a "
            "world where the calls are not made can, and the clauses go red because the rows they "
            "look for are absent rather than wrong.\n"
            "WHAT MUST BREAK: the six errnos, their distinctness, and the whole-batch clause that "
            "rides the sixth attempt's fd — eight clauses.\n"
            "WHAT MUST HOLD: the PICTURE, every clause of it, because the program still makes its "
            "two good blits. And `and the refused batches never reached the page`, which is this "
            "control's one measured surprise: with no refusal attempted the page still sees "
            "exactly the two batches the program sent — the same number for the opposite reason — "
            "so a control scoped to it would turn nothing and it is deliberately not named here.",
        serve_kwargs={},
        fixture=None,
        query=(("no_refusals", "1"),),
        expects={"m23": Expect(
            Outcome.FAIL,
            why="a program that asks for no refusal leaves every errno clause with no row to "
                "read, which is what tells those clauses apart from an assertion over a constant",
            failed=_m23_fails(_NO_REFUSALS_FAILS),
            held=_m23_held(_NO_REFUSALS_FAILS),
        )},
    ),
    "whole-payload": NegativeControl(
        name="whole-payload",
        why="whole_payload=1: the EBADMSG attempt's data object is written a payload that IS a "
            "whole bitmap, through `bench/m23-page/program.mjs`'s declared `--whole-payload` "
            "flag, so the kernel has nothing to refuse and the batch it rode is drawn.\n"
            "THE DEFECT FROM THE PROGRAM'S SIDE, where `blit-unvalidated` is the same defect from "
            "the KERNEL's. The two worlds turn the same four clauses by two different mechanisms, "
            "and both are worth running: this one says the clause is coupled to the BYTES the "
            "program wrote, that one says it is coupled to the kernel's `decodeBitmap`.\n"
            "WHAT MUST BREAK: the EBADMSG clause, the two readings of the batch it rode — the "
            "fill is now drawn and the page now sees three batches where two were sent — and the "
            "renderer's backed-blit count, which rises to three because a third blit draws.\n"
            "WHAT MUST HOLD, AND IT IS MEASURED RATHER THAN ASSUMED: `and the six attempts "
            "answered five distinct errnos`. The sixth attempt answers `0` instead of `EBADMSG`, "
            "so the six rows still carry five distinct answers — the clause counts distinctness "
            "and not which five. A control scoped to it would turn nothing, which must be "
            "rescoped rather than reported (CLAUDE.md).",
        serve_kwargs={},
        fixture=None,
        query=(("whole_payload", "1"),),
        expects={"m23": Expect(
            Outcome.FAIL,
            why="a payload the kernel can decode is a payload the kernel must draw, so the "
                "EBADMSG clause and both readings of the batch it rode are the program's bytes "
                "and not a constant",
            failed=_m23_fails(_WHOLE_PAYLOAD_FAILS),
            held=_m23_held(_WHOLE_PAYLOAD_FAILS),
        )},
    ),
    "no-thumbs": NegativeControl(
        name="no-thumbs",
        why="no_thumbs=1: `files` decodes nothing, through `src/bin/files.mjs`'s own declared "
            "`--no-thumbs` flag. `wanted` still counts the candidates and `decoded` goes to 0, "
            "which is what tells this world from a view mode that draws no pictures.\n"
            "WHAT MUST BREAK: every clause about a decode, a payload or a drawn picture — five.\n"
            "WHAT MUST HOLD: R26's FALLBACK, and that one clause is the whole difference between "
            "a fallback and a blank cell. `every row drew a picture or its type icon` is "
            "`drewPictures + drewIcons === shownRows`, so a row with no picture keeps the icon it "
            "would have had and the arithmetic is the same either way. A control that turned it "
            "too would be a control about `files` drawing nothing at all, which is a different "
            "world. The views, the address strip, the details pane and search are untouched: this "
            "is a file manager with no previews, which is what every reader had before R26.",
        serve_kwargs={},
        fixture=None,
        query=(("no_thumbs", "1"),),
        expects={"m23": Expect(
            Outcome.FAIL,
            why="a file manager that decodes nothing still marks every row, so the clause that "
                "reads the fallback holds and the five that read a payload do not",
            failed=_m23_fails(_NO_THUMBS_FAILS),
            held=_m23_held(_NO_THUMBS_FAILS),
        )},
    ),
    "blit-unvalidated": NegativeControl(
        name="blit-unvalidated",
        why="`let blitValidated = false` in the SERVED copy of src/kernel/calls.mjs, so `win_draw` "
            "FORWARDS a `DOBJ_BITMAP` payload `decodeBitmap` refuses instead of answering "
            "-EBADMSG. `docs/PLAN-SHELL.md` §M23's own control, in its own words.\n"
            "A SERVED-BYTES FIXTURE (`repo_fixture`) AND NOT A QUERY PARAMETER, because there is "
            "no parameter to take: `setBlitValidated` is exported from src/kernel/calls.mjs and "
            "NOTHING CALLS IT — src/kernel/kernel.mjs reads no `cfg.blitUnvalidated`, where every "
            "other bench-gated hook lives, and `www/m23.html` records that as a finding and "
            "refuses to report a green run over an unmodified world. Patching the module's own "
            "initial value is the world the exported setter would build, reached through the one "
            "lever a check owns over a file it does not. `?blit_unvalidated=1` rides with it so "
            "the page's own record names the world, and the page's measurement of whether the "
            "world arrived is this control's applied-ness reading: if the fixture did not take, "
            "the EBADMSG clause stays green and this run is scored as turning less than it "
            "declared.\n"
            "WHAT MUST BREAK: FOUR clauses. The EBADMSG attempt is answered 0; the good fill that "
            "rode that batch is now DRAWN; the page sees three batches where two were sent as "
            "refusals; and the renderer meets a payload its own `decodeBitmap` refuses and counts "
            "it UNBACKED, so the backed-blit count moves. That last one is the second line of the "
            "same argument arriving where it must not be the first.\n"
            "WHAT MUST HOLD: the DRAWN PIXELS, and that asymmetry is `setBlitValidated`'s own "
            "docstring. The control is scoped to the BYTES: the fd is still resolved and the "
            "format still fetched, so EBADF, EINVAL, ENOTSUP and ENOENT are unmoved and `a known "
            "bitmap drew every colour it was asked for` is green. A kernel that stopped resolving "
            "fds would turn all six errnos, which is a different world and is `no-refusals`'s "
            "opposite number.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m23_blit_unvalidated,
        query=(("blit_unvalidated", "1"),),
        expects={"m23": Expect(
            Outcome.FAIL,
            why="a kernel that forwards a payload whose bytes contradict its own header has moved "
                "an image-format decision to the renderer, where a blank window and a drawn one "
                "are the same picture",
            failed=_m23_fails(_BLIT_UNVALIDATED_FAILS),
            held=_m23_held(_BLIT_UNVALIDATED_FAILS),
        )},
    ),
    "arrange-holds-pixel": NegativeControl(
        name="arrange-holds-pixel",
        why="arrange_loose=1: `src/bin/files.mjs` holds the raw PIXEL a drop landed on instead of "
            "the CELL it resolved to, through that program's own declared `--arrange-loose` flag. "
            "Constraint 284's defect, restored — and the slice contract names it as M25's first "
            "control in those words.\n"
            "A PIXEL HAS NO SQUARE TO RESERVE, WHICH IS THE WHOLE MECHANISM. `arrangeCells` lays an "
            "arrangement out by RESERVING each held cell and then filling the remaining slots "
            "around it, so an auto-laid-out item can never be given a square a reader chose. A "
            "loose entry carries `x`/`y` and no `lane`/`run`, so there is nothing to reserve: the "
            "fill walks every slot, and the first re-flow after the window narrows puts an item on "
            "top of the one a reader placed. The reader's icon is still drawn — underneath "
            "somebody else's.\n"
            "WHAT MUST BREAK: SIX clauses — the whole WHERE-IS-IT half of proof 2 — AND THAT SET "
            "WAS RESCOPED ON A MEASUREMENT RATHER THAN PREDICTED. The first declaration named four, "
            "on the reasoning that a pixel survives a re-list and a resize by definition. The run "
            "disagreed and the reason is the one that matters: a loose entry is drawn at a point "
            "INSIDE NO CELL, so the page's `cellOfItem` answers `null` and the arranged item drops "
            "out of the layout reading altogether — measured `indexBefore: -1`, `cellBefore: null`, "
            "and a names list of 11 where the grid holds 13. A reader cannot say which square the "
            "icon is on because it is not on one, so the two survival clauses go with the four.\n"
            "WHAT MUST HOLD, AND IT IS WHAT SCOPES THIS CONTROL TO THE UNIT: proof 1 entirely, "
            "because the grid arithmetic is untouched; `two in-window drags arranged two items`, "
            "because both drops reached `arrangeDrop` and `arrangements` counts the GESTURES; `and "
            "every item is drawn in the box the program reported for it`, because `boxOfCell` "
            "renders a loose point and a cell into the same rectangle and the program drew where it "
            "said it would; and proof 3 entirely, because what a tidy drag does to the FILESYSTEM "
            "is nothing in either world. A control that turned those too would be about the "
            "arrangement rather than about what it holds.",
        serve_kwargs={},
        fixture=None,
        query=(("arrange_loose", "1"),),
        expects={"m25": Expect(
            Outcome.FAIL,
            why="an arrangement held in pixels is not on the grid it was dropped into, and the "
                "first re-flow lays another item over it — which is a reader's icon buried under "
                "somebody else's with nothing reported anywhere",
            failed=_ARRANGE_HOLDS_PIXEL_FAILS,
            held=held_rest(M25_LABELS, _ARRANGE_HOLDS_PIXEL_FAILS),
        )},
    ),
    "tidy-moves-file": NegativeControl(
        name="tidy-moves-file",
        why="the SERVED copy of `src/bin/files.mjs` reports a tidy drop as having landed "
            "ELSEWHERE, so `WEV_DRAG_DONE` completes the MOVE and the file a reader only meant to "
            "move the ICON of goes to the Bin. The slice contract's second control: "
            "\"the two gestures are CONFLATED, so tidying an icon moves the file\".\n"
            "A SERVED-BYTES FIXTURE (`repo_fixture`) AND NOT A FLAG, and the absence of a flag is "
            "the point rather than an inconvenience. Every other world in M20, M21 and M25 is a "
            "flag `src/bin/files.mjs` declares, because each is a plausible alternative "
            "implementation; this one is not — a mode that conflates a picture moving with a "
            "filesystem operation is a defect, and a switch for it in the shipped program would be "
            "a switch for destroying a reader's file. `_patch_tree` requires EXACTLY ONE "
            "occurrence of the record it replaces and verifies its own patch, so a control that "
            "silently patched nothing is a FIXTURE failure rather than a green run.\n"
            "WHAT MUST BREAK, AND IT IS WIDER THAN THE NAME AND HONESTLY SO: TEN clauses — the "
            "filesystem half of proof 3, and the arrangement it takes with it. FOUR are the gesture "
            "itself: the row is gone from the directory it was in, the Bin is holding it, the "
            "directory lost two rows more than the move took (`listed: 11` against 13, caught by "
            "the guard inside `and the original left the directory it was in` — which is that "
            "guard's whole purpose and why it belongs in this set rather than being loosened out of "
            "it), and the run is no longer two arrangements and one move. The other FIVE are a "
            "CONSEQUENCE and not a scoping failure: a moved row leaves the listing, and "
            "`commitRows` prunes an arrangement whose name has no row, so the icon a reader placed "
            "does not exist to be found at a cell, across a re-list or after a resize — measured "
            "`arranged: []` with `arrangements: 2`, which is the pair that says the gestures "
            "happened and left nothing behind. A control that hid that would be understating what "
            "the conflation costs.\n"
            "WHAT MUST HOLD: every clause of proof 1, because the grid arithmetic is untouched; "
            "`two in-window drags arranged two items`, because both drops still reached "
            "`arrangeDrop` and `arrangements` counts the GESTURES; `and no two items overlap`, "
            "because a shorter listing still lays out cleanly; `three drags were delivered to the "
            "window`; the move half, because the folder-row drag is the branch this does not touch; "
            "and `and the program recorded it as landing nothing in its own directory`, WHICH IS "
            "THE SHARPEST READING IN THE RUN — `dropWhere` is pushed with `landed: 0` and "
            "`self: true` on the line AFTER the one this patches, so the program still believes it "
            "landed nothing while the file has gone to the Bin.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m25_tidy_moves_file,
        query=(("tidy_moves_file", "1"),),
        expects={"m25": Expect(
            Outcome.FAIL,
            why="a program that cannot tell tidying an icon from moving a file deletes the file a "
                "reader was only rearranging, and prunes the arrangement in the same step",
            failed=_TIDY_MOVES_FILE_FAILS,
            held=held_rest(M25_LABELS, _TIDY_MOVES_FILE_FAILS),
        )},
    ),
    "arrange-needs-bytes": NegativeControl(
        name="arrange-needs-bytes",
        why="`arrangeDrop` in the SERVED copy of src/bin/files.mjs requires `dragged` again, and "
            "`dragged` is set only by a `startDrag` that PUBLISHED a data object — so moving an "
            "icon becomes conditional on the icon having bytes to offer.\n"
            "IT IS THE DEFECT AS IT SHIPPED AND NOT A MODEL OF IT. The arrangement was taken from "
            "the `WEV_DROP` the kernel delivers for a published drag, and a desktop is made of "
            "rows that publish nothing: a `SKEL_LINKS` symlink has no format, so `startDrag` "
            "refuses it by name (constraint 247 — a path offered under TEXT is the guess a typed "
            "clipboard exists to refuse), no session opens, no drop arrives, and `arrangeDrop` is "
            "never reached. MEASURED on the bare URL, one drag of each icon onto the same free "
            "square: `Computer {lane:0} -> {lane:0}  sessions +0`, `Home {lane:1} -> {lane:1}  "
            "sessions +0`, `Programs {lane:2} -> {lane:4}  sessions +1`, `Recycle Bin` moved. Two "
            "of the four shipped icons could not be moved anywhere.\n"
            "A SERVED-BYTES FIXTURE (`repo_fixture`) AND NOT A QUERY PARAMETER, for "
            "`tidy-moves-file`'s reason: the program has no flag for it and must not grow one — "
            "'arrangements work only for icons that happen to be files' is a defect rather than a "
            "mode, and a flag nobody consumes is a green run over an unmodified world.\n"
            "WHAT MUST BREAK, AND THE NARROWNESS IS THE FINDING: exactly the two M26 clauses, "
            "plus `mouse ok` and the verdict. Every other drag clause on that page drags "
            "`names[2]`, which is a `.desktop` file — `std.FORMAT_BY_EXT` maps the suffix to "
            "`DOBJ_TEXT` — so the rubber band, the modifier-click, the launcher's own drag, its "
            "snap to the nearest free cell, the no-two-stacked reading, the survival across a "
            "redraw and the reachability sweep are ALL GREEN in this world. That is the shape the "
            "defect shipped in and the reason no clause caught it.\n"
            "WHAT MUST HOLD, AND IT IS THE ONE THAT MATTERS: `a drag of an icon with no bytes to "
            "offer opens no drag session`. The gesture still publishes nothing here, so what this "
            "control removes is the ARRANGEMENT and not the refusal — without that clause holding, "
            "a world in which the icon merely became draggable-as-data would look the same.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_m26_arrange_needs_bytes,
        expects={"m14": Expect(
            Outcome.FAIL,
            why="a desktop whose icons cannot be moved is the gesture the owner reported as "
                "broken; an arrangement is a layout and must not need a data object",
            failed=_ARRANGE_NEEDS_BYTES_FAILS,
            held=held_rest(M14_LABELS, _ARRANGE_NEEDS_BYTES_FAILS),
        )},
    ),
    "stage-freed-early": NegativeControl(
        name="stage-freed-early",
        why="the SERVED copy of `src/kernel/hostfiles.mjs` reclaims a gesture's staged bytes the "
            "instant the drop is delivered, instead of holding them in the spool until a later "
            "gesture pushes them out.\n"
            "IT IS THE DEFECT AS IT WAS FIRST WRITTEN AND NOT A MODEL OF ONE. The staged file's "
            "lifetime WAS the data object's: a reclaim hook ran on the object's last reference. "
            "`src/bin/files.mjs` reads the `DOBJ_PATHS` list and then closes the drop fd in a "
            "`finally` BEFORE the loop that copies the bytes — which is correct for an ordinary "
            "drag, whose paths name the reader's own files and do not depend on the object at all "
            "— so the reclaim deleted the staged file between the read of its NAME and the read of "
            "its CONTENTS, and `landOne`'s `lstat` answered ENOENT.\n"
            "WHY IT WAS EXPENSIVE TO FIND, which is the argument for keeping it as a control: the "
            "bytes staged, the object was delivered, the event queued, the program collected it, "
            "and NOTHING LANDED — with no error anywhere and the refusal recorded only in the "
            "`account` of a desktop process that never exits, so it is unreachable from any page. "
            "Three browser runs reported 8 of 13 with the kernel's whole half green. "
            "`bench/m28-upload/probe.py --diagnose desktop` is the run that located it, by "
            "dropping on the TERMINAL instead — `sh` never collects a drop, so the staged bytes "
            "survive and a reader at a prompt can see them.\n"
            "A SERVED-BYTES FIXTURE (`repo_fixture`) AND NOT A FLAG, for `tidy-moves-file`'s "
            "reason: a lifetime that races its receiver is not a mode anybody would ship a switch "
            "for, and the kernel parses no control parameter for it.\n"
            "WHAT MUST BREAK: the five clauses downstream of the staged file still existing when "
            "the receiving program reads it — the listing, the bytes, the drawn icon, and both "
            "halves of the reload.\n"
            "WHAT MUST HOLD, AND IT IS WHAT MAKES THE CONTROL NARROW: the kernel's own half is "
            "untouched, so the `dragover` guard, the page's read of both files, the delivery, the "
            "staging of both including the zero-byte one, and BOTH refusals by errno name are all "
            "green in this world. A control that also moved those would mean the fixture had hit "
            "something other than the lifetime.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_upload_stage_freed_early,
        expects={"upload": Expect(
            Outcome.FAIL,
            why="a reader's file must still be there when the program that was offered it gets "
                "round to copying it; the gesture otherwise reports success and lands nothing",
            failed=_STAGE_FREED_FAILS,
            held=held_rest(UPLOAD_LABELS, _STAGE_FREED_FAILS),
        )},
    ),
    "refusal-counter-undeclared": NegativeControl(
        name="refusal-counter-undeclared",
        why="the SERVED copy of `src/kernel/hostfiles.mjs` tests `r` where it must test `at` in the "
            "arm that counts a refused file — an identifier no scope declares.\n"
            "IT IS THE DEFECT AS IT SHIPPED AND NOT A MODEL OF ONE. `82f4e7c` (2026-12-04) split "
            "one refusal counter into four and typed `r` for `at` in three of them; it sat in "
            "`main` for a week. A module is strict, so reading an undeclared identifier is a "
            "ReferenceError; `deliver`'s per-file loop is not inside a `try`; and "
            "`src/kernel/kernel.mjs`'s `handle()` turns a throw into `panic`, which stores K_PANIC "
            "and marks EVERY live process ST_KDOWN. So the branch that reports one refused file "
            "killed the whole kernel.\n"
            "WHY NOTHING SAW IT. -ENOSPC is the first arm and the only one that never evaluates "
            "`r`, and every other clause in this check drops files that LAND — so the registered "
            "suite, its inversion and both engines' gates were green over it. The one gesture that "
            "reaches another arm is two files of one name, which `#stageOne`'s own docstring names "
            "as reader-reachable (a Finder search view drags `a/x.txt` and `b/x.txt` as two "
            "`x.txt`) and which no check made until now.\n"
            "WHAT MUST BREAK: the duplicate-name clause and its liveness partner, and nothing "
            "else.\n"
            "WHAT MUST HOLD, AND IT IS WHAT MAKES THE CONTROL NARROW: every clause BEFORE the "
            "duplicate gesture, because the panic happens at the end of the run. A control that "
            "also moved those would mean the fixture had broken the page rather than this arm. "
            "`bench/m28-upload/probe.mjs --control broken-counter` is the same world under node, "
            "where the subset it moves is declared per clause.",
        serve_kwargs={},
        fixture=None,
        repo_fixture=_upload_counter_undeclared,
        expects={"upload": Expect(
            Outcome.FAIL,
            why="a refused file must be counted and reported; a kernel that dies reporting it "
                "takes every running program with it, and the gesture was a reader's own drag",
            failed=_COUNTER_UNDECLARED_FAILS,
            held=held_rest(UPLOAD_LABELS, _COUNTER_UNDECLARED_FAILS),
        )},
    ),
    "no-install": NegativeControl(
        name="no-install",
        why="no_install=1: `bench/m24-dpkg/program.mjs` skips installing THE SAMPLE PACKAGE and "
            "nothing else. It is the world a reader is in before they install anything.\n"
            "WHY THIS IS THE CONTROL M24 NEEDS. The proof's first clause is that `hello` CANNOT "
            "run; without a world in which the LATER clauses also cannot pass, that one clause is "
            "the only thing separating this check from one that would be green for a program "
            "shipped in `/usr/bin` all along. This world is the other half of that reading.\n"
            "IT TARGETS THE PACKAGE'S OWN PATH AND NOT EVERY `dpkg install` LINE, and the bench's "
            "gate is what settled that. A blanket suppression also swallowed the two REFUSAL "
            "clauses — which install a non-package and a missing file on purpose — and the gate "
            "printed `CONTROL TOO WIDE: it also moved ...`. An earlier draft suppressed only the "
            "FIRST install, so the install-twice clause performed a real one and everything "
            "downstream went green in a world declared to have no install in it.\n"
            "WHAT MUST BREAK: the twelve clauses that depend on an install having happened — the "
            "install itself, the program running by name and taking arguments, the file's mode on "
            "disk, its `.desktop` entry arriving and parsing into a row naming the program, the "
            "database listing it and naming its files, the upgrade-not-duplicate reading, and the "
            "remove.\n"
            "WHAT MUST HOLD, and this is where the subset was narrowed by the run rather than by "
            "re-reading: `and the file is gone from disk` HOLDS, because with nothing installed "
            "there is nothing to remove and its ENOENT is the file's ABSENCE — demanding it fall "
            "would make the gate pass for the wrong reason. The three PARSER clauses hold too "
            "(`NoDisplay`, a non-Application `Type`, a file with no group header): they parse "
            "strings and need no filesystem, which is a correction — the `NoDisplay` clause used "
            "to WRITE a file into a directory the installer creates and so failed ENOENT for a "
            "reason unrelated to the flag it tests. And every `~`/`$HOME` clause holds, because a "
            "shell's home has nothing to do with whether a package was installed.",
        serve_kwargs={},
        fixture=None,
        query=(("no_install", "1"),),
        expects={"m24": Expect(
            Outcome.FAIL,
            why="with no package installed there is nothing on PATH to run, nothing on disk to "
                "stat, no entry for the menu to read and nothing in the database to list or "
                "remove",
            failed=_M24_NO_INSTALL_FAILS,
            held=tuple(label for label in M24_LABELS if label not in _M24_NO_INSTALL_FAILS),
        )},
    ),
    "leaves-its-tree": NegativeControl(
        name="leaves-its-tree",
        why="the proof KEEPS the fixture tree and the loaded Bin in the session's shared writable "
            "copy instead of removing them. The one control in this suite aimed at the HARNESS "
            "rather than at the product, and the reason it exists is the rule about a check that "
            "reports success: one browser, one origin, one OPFS, and the checks navigate one page "
            "after another into it — so a proof that keeps what it made hands the next check a "
            "directory the product opens with fifteen files and a loaded Recycle Bin in it. "
            "`www/m21.html` is the precedent for the half that was already here: `makeTree` clears "
            "what a PREVIOUS run left, which protects this page's own clauses and protects nothing "
            "else.\n"
            "WHAT MUST BREAK: exactly ONE clause, and the narrowness is the declaration to check "
            "first. Every reading this page makes about the grid, the arrangement and the two "
            "gestures is taken BEFORE the removal, so a control that moved any of them would mean "
            "the cleanup had been put in the wrong place — after the state the driver waits on, or "
            "before the Bin reading that `apart` needs while the original is still in there.\n"
            "AND `the page's own verdict is ok` HOLDS, which no other control here can say. The "
            "cleanup is deliberately not scored into a proof: a page's verdict is about the "
            "milestone and whether the harness tidied up is about the harness.\n"
            "IT CANNOT BE REPLACED BY `--prove-failure`, which is the whole argument for it. An "
            "assertion over a constant inverts and fires exactly as one over a measurement does, so "
            "inversion would be satisfied by a page that never built a tree at all; only a run with "
            "`clearTree` switched off says the clause is coupled to the removal.",
        serve_kwargs={},
        fixture=None,
        query=(("leave_tree", "1"),),
        expects={"m25": Expect(
            Outcome.FAIL,
            why="a harness that changes the world it is measuring and leaves it changed is the "
                "stale-copy failure in its other direction: the next check's reader opens the "
                "session's own directory and finds this proof's fixture in it",
            failed=_LEAVES_ITS_TREE_FAILS,
            held=held_rest(M25_LABELS, _LEAVES_ITS_TREE_FAILS),
        )},
    ),
    "env-shared": NegativeControl(
        name="env-shared",
        why="boots the kernel with `envShared`, so `spawn` hands a child its parent's OWN "
            "environment map instead of `new Map(parent.env)`. POSIX's contract broken at the one "
            "line that implements it.\n"
            "WHY A SHARE IS NOT A SMALL THING: a child's `export` edits the shell that started it, "
            "so every spawned program becomes a way to rewrite its parent's environment. And "
            "measured in this very world it is worse than that — the child's TEARDOWN clears the "
            "parent's environment too, because `slot.env.clear()` is clearing the one map both of "
            "them hold. The parent's own map reads `{}` at the end of the control run.\n"
            "WHAT MUST BREAK: exactly SIX clauses, every divergence reading and from both sides — "
            "the kernel's map read by the parent, and the child's own `env_get`.\n"
            "AND WHAT MUST HOLD IS THE DECLARATION TO CHECK FIRST: BOTH CLAUSE 1 READINGS. A share "
            "still INHERITS, so the child still sees what its parent set before the spawn. That is "
            "the whole reason this is the right control — `--prove-failure` cannot tell a copy from "
            "a share, because an assertion over either still inverts and still fires, and a clause "
            "asserting only that the child saw the value would be green under both designs.",
        serve_kwargs={},
        fixture=None,
        query=(("shared", "1"),),
        expects={"m27": Expect(
            Outcome.FAIL,
            why="an environment shared rather than copied is not an inheritance: the two processes "
                "are one process as far as their variables go, and the kernel's own `spawn` is the "
                "only place that distinction is made",
            failed=_ENV_SHARED_FAILS,
            held=held_rest(M27_LABELS, _ENV_SHARED_FAILS),
        )},
    ),
    "append-only": NegativeControl(
        name="append-only",
        why="`editor --append-only`: an insert goes to the END of the document instead of to the "
            "caret, and the caret is left exactly where it was. THE OWNER'S FIRST SENTENCE AS A "
            "WORLD — \"i don't understand why i can't edit the existing text. i can only "
            "append\" — and the reason it is a flag rather than a served fixture is "
            "`--save-to-window-fd`'s: the world lives inside the program, so a control nobody can "
            "re-run is a control nobody re-runs.\n"
            "IT IS THE ONE CONTROL HERE THAT INVERSION COULD NOT REPLACE. Every live clause on "
            "`www/m29.html` reads the program's own status strip and its own drawn runs, and an "
            "assertion over those inverts and fires whatever the program does with a character — so "
            "the only run that can say \"the text changed WHERE THE CARET IS\" is a run where it "
            "does not.\n"
            "WHAT MUST BREAK: FIVE. The line that changed is not the line the caret was on; the "
            "status strip's column does not advance, because an append leaves the caret alone; "
            "Backspace has nothing of the typed word in front of it; the FILE does not hold the "
            "edited line in the form the page is looking for; and the page's verdict.\n"
            "WHAT MUST HOLD, AND IT IS WHAT SCOPES THIS CONTROL TO THE CONTENT RATHER THAN THE "
            "GESTURE: all of proof 1, all of proof 3, both CARET clauses of proof 2 — the arrows "
            "still move it, the click still places it, and the drawing still puts the mark at the "
            "point, which is exactly how the defect looked from outside — and `and no other drawn "
            "line changed`, because the append lands on the LAST line of the document and the "
            "viewport is at the top, so no drawn line moves at all. `and the line the edit was not "
            "on is untouched` holds too: `grep -F` is a substring match and the last line with four "
            "characters appended still contains itself, which is the honest reading — nothing was "
            "deleted, the bytes went to the wrong place.",
        serve_kwargs={},
        fixture=None,
        query=(("append_only", "1"),),
        expects={"m29": Expect(
            Outcome.FAIL,
            why="a program that appends where a reader put the caret is the defect this milestone "
                "exists to remove, and it is INVISIBLE to every clause about the caret: the cursor "
                "is reported in one place and the character goes to another",
            failed=_APPEND_ONLY_FAILS,
            held=held_rest(M29_LABELS, _APPEND_ONLY_FAILS),
        )},
    ),
    "caret-at-end": NegativeControl(
        name="caret-at-end",
        why="`editor --caret-at-end`: the document opens with the caret on the LAST line and the "
            "viewport scrolled to it. THE OWNER'S SECOND SENTENCE AS A WORLD — \"it also loads at "
            "bottom of file instead of top\" — which is what a transcript-shaped program had no "
            "choice about: there was nowhere else for a cursor to be.\n"
            "WHAT MUST BREAK: THREE AND THE VERDICT, and the narrowness cost two corrections to the "
            "page, which is the argument for declaring a control's subset before running it. The "
            "first draft aimed proof 2's click at a CONSTANT line index, and a document opened at "
            "line 60 does not draw line 2 at all — the page threw and the world came out "
            "UNMEASURABLE, which is a control nobody can score. The aim is derived from the DRAWN "
            "SET now, and the clause says the stronger thing anyway: the word went to the line that "
            "was CLICKED, whichever that was. The second draft measured proof 3's step from wherever "
            "the document opened, so a world that opens at the bottom had no room for a down-notch; "
            "the proof takes the viewport to a known top first and says so in its own comment.\n"
            "WHAT MUST HOLD: the three CLIP clauses, because a viewport's geometry has nothing to "
            "do with its offset; `and the document really is longer than the window`, which is "
            "about the fixture; all of proof 2, because every edit still lands at the caret; and "
            "all of proof 3, because every clamp still clamps.",
        serve_kwargs={},
        fixture=None,
        query=(("caret_at_end", "1"),),
        expects={"m29": Expect(
            Outcome.FAIL,
            why="a file that opens at its end is a file a reader has to scroll back through before "
                "they can read the first thing in it, and the status strip reports a position "
                "nobody chose",
            failed=_CARET_AT_END_FAILS,
            held=held_rest(M29_LABELS, _CARET_AT_END_FAILS),
        )},
    ),
    "no-clamp-scroll": NegativeControl(
        name="no-clamp-scroll",
        why="`editor --no-clamp-scroll`: the scroll offset is not bounded ABOVE, so a wheel runs the "
            "document off the bottom of the window and the caret with it. The owner's third "
            "sentence from the other end — a scroll that exists and does not stop.\n"
            "THE LOWER BOUND STAYS, AND THAT IS WHAT MAKES THIS A CONTROL RATHER THAN A BLANKET "
            "FAILURE. Both edges are asserted separately (constraint 273's rule applied to a bound "
            "rather than to a threshold), so a world that dropped both would not say which clause "
            "belongs to which edge.\n"
            "WHAT MUST BREAK: exactly ONE clause and the verdict. `the scroll clamps at the bottom` "
            "goes; `and at the top` HOLDS, which is the pair's whole purpose; and `a driven wheel "
            "scrolled the document by the lines the ratio says` holds too, because one notch from a "
            "known top is five lines in either world — the bound only matters once the gesture asks "
            "for more than there is.",
        serve_kwargs={},
        fixture=None,
        query=(("no_clamp_scroll", "1"),),
        expects={"m29": Expect(
            Outcome.FAIL,
            why="a scroll with no upper bound puts a reader's document, and the caret in it, past "
                "the bottom of the window with nothing to say so and no gesture that brings it "
                "back except guessing how far to go",
            failed=_NO_CLAMP_SCROLL_FAILS,
            held=held_rest(M29_LABELS, _NO_CLAMP_SCROLL_FAILS),
        )},
    ),
    "thumb-at-top": NegativeControl(
        name="thumb-at-top",
        why="`editor --thumb-at-top`: both thumbs are drawn at their tracks' START whatever the "
            "offset is. THE OWNER'S FOURTH SENTENCE AS A WORLD — \"the scrolling works, but i think "
            "we should keep the scroll bars as well\" — which is the state a reader was in before "
            "this slice: scrolling that works and nothing on screen saying where in the file they "
            "are. Here the bars are THERE and still say nothing, which is strictly worse than their "
            "absence: it is a control that looks live and is not, the defect this program draws "
            "minimize and maximize DISABLED to avoid.\n"
            "WHAT MUST BREAK: SIX — the two position readings, the three \"and the thumb came with "
            "it\" halves, and the verdict. THE SET WAS WIDENED ON THE MEASUREMENT AND THE PAGE WAS "
            "CORRECTED IN THE SAME CHANGE: it was declared as three, the run turned six, and the "
            "gate named the three it had not claimed. Each gesture clause had read BOTH halves — "
            "the view moved AND the thumb came with it — which made the VIEW half unreadable in the "
            "one world where it matters, so each is now two clauses.\n"
            "THE CLAUSE THAT HOLDS IS THE SHARPEST READING IN THE SET. `the thumb is at the top of "
            "its track when the view is` is GREEN under this control, because a thumb pinned to the "
            "start IS at the start — so a check whose only bar clause was that one would be green "
            "over a bar that never moves, which is exactly why the bottom and the in-between are "
            "separate clauses.\n"
            "WHAT MUST HOLD BESIDES: every GRAB and every VIEW-MOVED clause, and that is what "
            "scopes this world to the REPORT rather than to the bar. `barDrag` converts a DELTA from "
            "the press and `barAt` is handed the axes the paint drew, so a thumb drawn in the wrong "
            "place is still grabbed where it is drawn and still scrolls by what the pointer moved — "
            "a reader here can drag the bar, watch the document move, and watch the thumb stay at "
            "the top. Proofs 1, 2 and 3 hold entirely, because a wheel, a caret and a clamp have "
            "nothing to do with where a thumb is painted.",
        serve_kwargs={},
        fixture=None,
        query=(("thumb_at_top", "1"),),
        expects={"m29": Expect(
            Outcome.FAIL,
            why="a scroll bar that does not move is a scroll bar that answers the one question it "
                "exists for with a constant, and a reader has no way to tell it from a bar in a "
                "file they happen to be at the top of",
            failed=_THUMB_AT_TOP_FAILS,
            held=held_rest(M29_LABELS, _THUMB_AT_TOP_FAILS),
        )},
    ),
    "no-census": NegativeControl(
        name="no-census",
        why="no_census=1: the census stops reporting `ring dropped` and `I missed`, forwarded to "
            "the program as `--no-census`. THIS IS D7'S OWN NEGATIVE CONTROL, in its own words — "
            "\"the dropped-record counter must become non-zero AND BE DISPLAYED: a trace view that "
            "silently drops records shows a clean picture of a broken system\" "
            "(MILESTONES.md §D7).\n"
            "A QUERY PARAMETER FORWARDED TO ARGV, so the world is the PROGRAM's and not a "
            "mutation of the page: `www/m32.html` passes `--no-census` on the spawn and the "
            "clauses then read what the renderer actually drew. A page-side patch would have been "
            "a world in which the program was innocent.\n"
            "WHAT MUST BREAK: the whole census line, which the program does not draw at all "
            "under this flag — the observer's share, what the captures cost, and that stepping is "
            "free.\n"
            "**IT DECLARED THE TWO LOSS LABELS AND THAT DECLARATION WENT STALE, WHICH THE CONTROL "
            "ITSELF CAUGHT.** `RECORDS LOST` is now silent on a run that lost nothing, which is "
            "the correct picture rather than a missing figure, so a browser proof cannot assert it "
            "— the loss SEMANTICS are scored in `bench/m32-strace/probe.mjs`, which drives a "
            "reader "
            "past its own window (256 records missed while the ring's `dropped` reads 0) and an "
            "undersized ring (1,952 dropped). `bench/m32-strace/drive.py` reported BROKEN "
            "DECLARATION and exited 4; `bench/m32-strace/firefox-strace.py` reported PROVED "
            "NOTHING "
            "and exited 4. Neither was found by reading.\n"
            "WHAT MUST HOLD, and it is the informative half: EVERYTHING ELSE. The trace is still "
            "read, still paired, still drawn; the corpus still loads; the anatomy pane still "
            "reads `/proc`; the boundary clauses are untouched. Measured: 5 red and 53 intact. "
            "That narrowness is the declaration to check first — a control satisfied by "
            "any failure verifies nothing.",
        serve_kwargs={},
        fixture=None,
        query=(("no_census", "1"),),
        expects={"m32": Expect(
            Outcome.FAIL,
            why="a census that does not report what it lost is the one defect this window exists "
                "to refuse, and both losses are named separately because they are two different "
                "losses",
            failed=_NO_CENSUS_FAILS,
            held=held_rest(M32_LABELS, _NO_CENSUS_FAILS),
        )},
    ),
    "naive-pairing": NegativeControl(
        name="naive-pairing",
        why="naive=1: an exit whose ENTRY was overwritten before the window began is dated from "
            "the window's own start stamp instead of having its figure withheld. Forwarded to the "
            "program as `--naive-pairing`.\n"
            "THE INVENTED FIGURE IS **ZERO**, AND THAT IS WHY THE CONTROL IS WORTH HAVING. "
            "`bench/m32-strace/probe.mjs` measured it: the orphan is the oldest row the wrapped "
            "window has, so `exit.t - window.start.t` is its own stamp minus itself. A `0.0 us` "
            "cell reads as a call that returned instantly; a withheld one reads as a call the "
            "window cannot account for. The probe's clause asserted a POSITIVE invented duration "
            "first and was falsified by its own run, which is how the zero was found.\n"
            "SCORED ON `orphansDated` AND NOT ON `orphanExits`, which is the whole of why there "
            "are two counters: an orphan EXISTS in both worlds and only one of them dates it. A "
            "clause reading `orphanExits` could not tell the worlds apart.\n"
            "IT NEEDS A WRAPPED WINDOW TO HAVE ANYTHING TO MISDATE, AND THAT WINDOW IS NOW ASKED "
            "FOR RATHER THAN WAITED FOR. It used to rest on the desktop being busy: the page "
            "published the clause in every world and noted when no orphan turned up. Widening the "
            "render limit to 693 records (352) made the quiet case the normal one, and this "
            "control went from turning a clause to reporting `it HELD under this control` — "
            "proving nothing over a tree it had correctly altered. So `--window 24` is passed in "
            "BOTH worlds at 120 records and lands the reader on an exit, which makes the orphan "
            "structural; "
            "`the reading really was narrowed to a window's edge` is the clause that refuses to "
            "let the cap quietly do nothing.\n"
            "WHAT MUST HOLD: everything else. The census still reports both losses, the corpus "
            "still loads, the window still draws. Measured: 46 of 47.",
        serve_kwargs={},
        fixture=None,
        query=(("naive", "1"),),
        expects={"m32": Expect(
            Outcome.FAIL,
            why="a trace view that manufactures a duration for a call it cannot account for is "
                "reporting a measurement it did not take, and the figure it invents reads as the "
                "fastest syscall in the window",
            failed=_NAIVE_PAIRING_FAILS,
            held=held_rest(M32_LABELS, _NAIVE_PAIRING_FAILS),
        )},
    ),
    "one-object-frame": NegativeControl(
        name="one-object-frame",
        why="one_object=1: `fbtest` is asked for ONE whole-frame data object instead of four "
            "strips, on every one of the page's three phases. Forwarded to the program as `-s 1` "
            "through the page's one `argvFor`, so the world is one the PROGRAM is in rather than a "
            "mutation of the page's arithmetic about it.\n"
            "What it breaks. A 320x200 RGBA frame is 256,008 payload bytes and `MAX_INLINE` is "
            "65,404, so `src/libos/syscall.mjs`'s `dataobjSet` writes one whole-frame object as a "
            "replacing chunk and three `DOBJ_F_APPEND` chunks - and `DataMgr.set` reallocates and "
            "recopies the WHOLE held payload on each append: 0 + 65,404 + 130,808 + 196,212 = "
            "392,424 bytes a frame, derived by `shapeOf(1).appendCopy` and measured as real time "
            "by `bench/m33-fb/probe.mjs` §10. Four strips of 320x50 are 64,008 bytes each, under "
            "the ceiling, so each is one replacing write and the recopy is zero.\n"
            "What must hold, and it is why this control was chosen over a payload-dropping "
            "one. One object is five syscalls a frame too - four append chunks plus one draw "
            "against "
            "four replacing sets plus one draw - so the call-count clauses, the frame-rate "
            "clauses, the pixel clauses and the page's own render cost are green in BOTH worlds. "
            "The recopy is invisible in the call count and visible only in the bytes. A check "
            "over syscalls alone would report both shapes identical, and a reader would conclude "
            "the strips buy nothing.\n"
            "Five labels: the strip shape, the recopy, the four long-lived objects, four blits a "
            "batch, and the page's own verdict.",
        serve_kwargs={},
        fixture=None,
        query=(("one_object", "1"),),
        expects={"m33": Expect(
            Outcome.FAIL,
            why="the four-strip shape is the whole measurement: it is the one shape where the "
                "byte-region ceiling, the append recopy and the object cap stop fighting, and a "
                "check that could not tell it from the shape that recopies a frame and a half per "
                "frame would be asserting nothing about it",
            failed=_ONE_OBJECT_FRAME_FAILS,
            held=held_rest(M33_LABELS, _ONE_OBJECT_FRAME_FAILS),
        )},
    ),
    "inert": NegativeControl(
        name="inert",
        why="inert=1: all four observability programs are spawned with `--draw-nothing`, a flag "
            "none of them has, so each answers `unknown option`, exits 2, and never opens a "
            "window. Four frames that opened and drew nothing are what this check must be able to "
            "tell from four frames that work.\n"
            "The control CLAUDE.md asks for by name: an inert frame and a working one are the "
            "same picture. A clause counting windows, or a screenshot diffed against a dark "
            "desktop, is satisfied by four empty rectangles - so each program is instead scored "
            "on a band of its OWN text in its own surface's `Surface.runs`, and this is the world "
            "where those bands are absent while everything around them is intact.\n"
            "A flag they do not have, rather than four served patches to four draw paths. All "
            "four refuse an unknown option with `exit: 2`, measured, so one query parameter "
            "produces the world for all four at once. Four patches would be four controls wearing "
            "one name, and a control that cannot say which of four things it moved verifies "
            "nothing about any of them.\n"
            "What must HOLD is the asymmetry this exists for: the four `boundary` clauses. A "
            "program that refused an unknown flag still got a pid, was loaded into a stripped "
            "realm and resolved its imports against a one-entry allowlist. Those four stay green "
            "here and go red under `--no-isolation`, which is what separates `the frame is empty` "
            "from `there is no kernel`.\n"
            "Fourteen labels: four windows, four surfaces, four bands, `all four drew "
            "something`, and the page's own verdict. Distinctness is NOT among them, and running "
            "this control is what revealed why: it is scored over the surfaces that drew "
            "anything, so when none did, the set and the list are both empty and it holds "
            "vacuously. Its partner `every one of them drew something` is the clause that moves.",
        serve_kwargs={},
        fixture=None,
        query=(("inert", "1"),),
        expects={"m36": Expect(
            Outcome.FAIL,
            why="a window a program opened and drew nothing into is the one failure a frame count "
                "and a screenshot both report as success, so a check of four drawn windows that "
                "could not tell it apart would be asserting nothing about any of them",
            failed=_INERT_FAILS,
            held=held_rest(M36_LABELS, _INERT_FAILS),
        )},
    ),
    "saver-draws-nothing": NegativeControl(
        name="saver-draws-nothing",
        why="inert=1 on www/m38.html: `screensaver` is spawned with `--draw-nothing`, a flag it "
            "does not have, so it answers `unknown option`, exits 2, and NO window ever takes the "
            "saver role. A desktop with no screen saver on it and a desktop with a screen saver "
            "that drew nothing are the same black rectangle, which is CLAUDE.md's inert frame "
            "applied to the one window that is supposed to be blank.\n"
            "A flag it does not have, rather than a served patch to its draw path. The program must "
            "RUN as a process and produce no window, and refusing its own argv does exactly that: "
            "the boundary clauses stay satisfied and the drawing clauses have nothing to read. A "
            "patch would also have to choose between breaking `paintOps` and breaking the blank, "
            "which are two worlds wearing one name.\n"
            "It is a separate control from `inert` and not a second `expects` on it. Sharing the "
            "name would couple this subset to m36's four programs, so a change to either world "
            "would move the other's expectations with nothing saying which had moved.\n"
            "Nine labels. What must HOLD is three groups, and each was established by running this "
            "rather than by reasoning about it. The three `boundary` clauses, because a program "
            "that refused a flag still got a pid and still ran under the stripped realm - that is "
            "what separates `no saver appeared` from `there is no kernel`. The two clauses about "
            "the DESKTOP - the shell still reserved its strip, the taskbar is still in the "
            "document - because a control that moved those would be saying only that it had broken "
            "the shell. And `both readings of the count were obtained`, which moved on the first "
            "run: the page's `why` was carrying the `nothing to dismiss` skip as well as a real "
            "reading failure, so the control could not tell `the counter cannot be read` from "
            "`there was nothing to come down`. The page keeps those apart now, and the clause "
            "holding here is what says the counter is still readable with no saver in sight.",
        serve_kwargs={},
        fixture=None,
        query=(("inert", "1"),),
        expects={"m38": Expect(
            Outcome.FAIL,
            why="a screen saver that opened its window and drew nothing into it is the one failure "
                "a frame count and a screenshot both report as success - the window is full-screen "
                "and black either way - so a check that could not tell it apart would be asserting "
                "nothing about the picture at all",
            failed=_SAVER_DRAWS_NOTHING_FAILS,
            held=held_rest(M38_LABELS, _SAVER_DRAWS_NOTHING_FAILS),
        )},
    ),
}


# The boot gate: does this browser give the kernel what docs/CONSTRAINTS.md 1-13 and 30-33 say
# it cannot exist without, and does the page say so in a way a later milestone can rely on.
#
# www/index.html is not the kernel. It is the screen in front of it, and the whole reason it
# exists is to refuse. A harness that passes here on a page whose verdict reads 'fail' makes
# every number downstream a number about a different system (constraint 39).

READ_PREFLIGHT = """
(() => {
  const el = document.documentElement
  const verdict = document.getElementById('verdict')
  const span = verdict ? verdict.querySelector('span') : null
  return {
    verdict: 'preflight' in el.dataset ? el.dataset.preflight : null,
    rows: Array.from(document.querySelectorAll('#checks tr')).map((tr) => ({
      name:  tr.cells[0] ? tr.cells[0].textContent : null,
      state: tr.cells[1] ? tr.cells[1].textContent : null,
      cls:   tr.cells[1] ? tr.cells[1].className   : null,
      colour: tr.cells[1] ? getComputedStyle(tr.cells[1]).color : null,
      why:   tr.cells[2] ? tr.cells[2].textContent : '',
    })),
    note:      verdict ? verdict.textContent : '',
    noteClass: span ? span.className : null,
    noteColour: span ? getComputedStyle(span).color : null,
    liveIsolated: self.crossOriginIsolated === true,
    liveSAB: typeof SharedArrayBuffer === 'function',
  }
})()
"""

SHAPE = {"verdict": (str, type(None)), "rows": list, "note": str,
         "noteClass": (str, type(None)), "noteColour": (str, type(None)),
         "liveIsolated": bool, "liveSAB": bool}


# Phases, the loop and the gates (§5, §7, §9)

MODE_NORMAL = "normal"
MODE_INVERT = "invert"
MODE_NO_ISOLATION = "no-isolation"
MODE_NEGATIVE = "negative"

PROVE_LIMIT = (
    "--prove-failure proves that every inversion fires, that those failures reach the report, and "
    "(gate I5) that the report would carry them to a non-zero status. It exits 0 when the proof "
    "succeeded; non-zero is a proof that failed. It does not prove the measurement is coupled to "
    "the subject: an assertion over a constant still inverts and still fires. Only --negative "
    "closes that.")


@dataclasses.dataclass
class Phase:
    mode: str
    #: Root name -> (the directory this phase serves for it, what the served bytes are compared
    #: against). One server per entry, all of them bound before Chrome starts. The comparison
    #: tree is the repository's own for every phase that serves a real tree, and the fixture's
    #: root where a fixture built a deliberately different one and verified its own patch.
    roots: Dict[str, Tuple[pathlib.Path, pathlib.Path]]
    isolated: bool
    #: M6. False serves no process-realm policy. The third way a phase builds a broken world,
    #: beside the headers and the fixture, and a server-side one because a policy is a header.
    csp: bool
    checks: Tuple[Check, ...]
    #: Selected, and not run by this phase. Carried so the report can say so with a reason
    #: instead of leaving a gap for the reader to infer.
    filtered: Tuple[Tuple[Check, str], ...]
    inverted: bool
    label: str
    #: Query parameters a negative control merged into every document this phase loads.
    query: Tuple[Tuple[str, str], ...] = ()
    #: Temporary trees this phase owns and main() must remove.
    cleanup: Tuple[pathlib.Path, ...] = ()


def phase_document(candidate: Check, phase: "Phase") -> str:
    """The request path a check's page is loaded from, with this phase's parameters merged in.

    One definition, because serve() asserts this exact path on the wire before Chrome starts,
    Env.reload navigates it, and the check reads its own response headers back by it. Three
    copies of a query string is three chances for the assertion to be about a different URL
    than the one the browser fetched.

    Two sources merge, and the phase's own win: a negative control's `query`, and a check's
    `invert_query` in the inversion phase only.
    """
    query = phase.query
    if phase.mode == MODE_INVERT and candidate.invert_query:
        query = tuple(candidate.invert_query) + tuple(query)
    if not query:
        return candidate.document
    parts = urllib.parse.urlsplit(candidate.document)
    merged = dict(urllib.parse.parse_qsl(parts.query))
    merged.update(dict(query))
    return urllib.parse.urlunsplit(
        ("", "", parts.path, urllib.parse.urlencode(merged), ""))


def phase_roots(checks: Tuple[Check, ...], *, www: pathlib.Path,
                www_canonical: pathlib.Path, repo: Optional[pathlib.Path] = None,
                repo_canonical: Optional[pathlib.Path] = None,
                ) -> Dict[str, Tuple[pathlib.Path, pathlib.Path]]:
    """The servers a set of checks needs. Derived from what they declare, never listed: a root
    nothing declares is a server nothing loads from, and a check whose root is unserved would
    read a 404 instead of its page.

    --root overrides Root.WWW only, which is what it has always meant: the tree a user's browser
    is pointed at. Root.REPO is resolved from this file - see Root.

    `repo` is for a REPO-root fixture and nothing else: it defaults to REPO, so a phase that
    builds no fixture tree serves and byte-compares the repository, which is what every phase
    before `launcher-stale` did unconditionally.
    """
    out: Dict[str, Tuple[pathlib.Path, pathlib.Path]] = {}
    served = repo or REPO
    for candidate in checks:
        if candidate.root == Root.WWW:
            out[Root.WWW] = (www, www_canonical)
        else:
            out[Root.REPO] = (served, repo_canonical or served)
    return out


def run_one(candidate: Check, env: Env, *, inverted: bool) -> Result:
    started = time.monotonic()
    outcome = Outcome.PASS
    reason = ""
    try:
        env.reload()
        candidate.func(env)
    except Unmeasurable as error:
        outcome = Outcome.BROKEN
        reason = "%s: could not measure - %s Nothing was tested." % (candidate.name, error)
    except CDPError as error:
        outcome = Outcome.BROKEN
        reason = "%s: could not measure - the channel to the page failed: %s" % (
            candidate.name, error)
    except ServeError as error:
        outcome = Outcome.BROKEN
        reason = "%s: could not measure - %s" % (candidate.name, error)
    except Exception as error:
        # A KeyError in check #3 must not stop checks #4-21 from running: an uncaught exception
        # exits with no trailer and no line for any later check, which is the gap the report
        # promises never to leave. KeyboardInterrupt and SystemExit are BaseException and still
        # propagate, so the ExitStack unwinds and Chrome comes down.
        outcome = Outcome.BROKEN
        reason = "%s: could not measure - the check body raised %s: %s" % (
            candidate.name, type(error).__name__, error)
    # Read before the console drain and whatever the body did: the document's response as the
    # server recorded it, and what this page says about its own verdict. Gates N2 and N3 score
    # these, so they are collected for every check in every phase rather than only where a gate
    # happens to want them - a gate that can only read what the phase remembered to keep is a
    # gate the next phase disarms.
    document_headers: Dict[str, str] = {}
    try:
        document_headers = dict(env.serving.last(env.document).headers)
    except ServeError:
        # Not a failure here: a phase that gated before the navigate recorded no response, and
        # that check is already BROKEN above. An empty mapping carries no header to leak.
        pass
    refusal: Optional[str] = None
    if candidate.refusal_expr:
        try:
            value = env.page.evaluate(candidate.refusal_expr)
            refusal = None if value is None else str(value)
        except CDPError:
            refusal = None
    # Drained whatever happened: an error the page logged on its way down is evidence, and
    # erasing it would be the swallowed failure this harness exists to prevent. A channel that
    # died here is recorded, never suppressed: a renderer that went away after the body returned
    # took with it both whatever it was about to log and any reason to trust what it already said.
    try:
        env._drain_console(quiesce=CONSOLE_QUIESCENCE_S)
    except CDPError as error:
        died = ("%s: could not measure - the channel to the page died after the body returned, "
                "so anything it logged on its way down was lost: %s" % (candidate.name, error))
        reason = (reason + " " + died) if outcome == Outcome.BROKEN else died
        outcome = Outcome.BROKEN
    seconds = time.monotonic() - started

    unclaimed = _unclaimed(env)
    if outcome != Outcome.BROKEN:
        if env.count == 0:
            outcome = Outcome.BROKEN
            reason = ("%s: reported ok without asserting anything. A check that asserts nothing "
                      "cannot fail." % candidate.name)
        elif env.count < candidate.min_expectations:
            # Belt and braces with gate I2, which only runs under --prove-failure. A check that
            # quietly stopped asserting must not be able to pass a plain run either: 29
            # expectations becoming 3 is erosion, not a product verdict.
            outcome = Outcome.BROKEN
            reason = ("%s: recorded %d, declared %d. The check stopped asserting most of what "
                      "it claims, so neither a pass nor a fail from it means anything."
                      % (candidate.name, env.count, candidate.min_expectations))
        elif sorted(env.labels) != sorted(candidate.labels):
            # The inventory, read the other way round: a body that recorded a label the registry
            # does not declare, renamed one, or recorded one twice is not a product verdict
            # either. This is what keeps every negative control's derived `held` honest, because
            # that set is computed from the inventory - the count gate above cannot see a label
            # added and another dropped in the same edit.
            outcome = Outcome.BROKEN
            recorded = sorted(env.labels)
            declared = sorted(candidate.labels)
            reason = (
                "%s: recorded expectation labels its registry entry does not declare. Recorded "
                "and undeclared: %s. Declared and not recorded: %s. Until the two agree, no "
                "negative control can say which labels it left unscored."
                % (candidate.name,
                   [label for label in recorded if label not in declared] or "none",
                   [label for label in declared if label not in recorded] or "none"))
        elif env.failures:
            outcome = Outcome.FAIL
        elif unclaimed:
            outcome = Outcome.FAIL
        elif inverted:
            outcome = Outcome.INVERTED
    return Result(check=candidate, outcome=outcome, count=env.count, seconds=seconds,
                  failures=tuple(env.failures), inverted_fired=tuple(env.inverted_fired),
                  reason=reason, artifacts=tuple(env.artifacts), console=tuple(unclaimed),
                  labels=tuple(env.labels), failed_labels=tuple(env.failed_labels),
                  document_headers=document_headers, refusal=refusal)


def _unclaimed(env: Env) -> List[ConsoleEntry]:
    """Console errors nobody looked at, minus the ones the server's own record allows.

    Keyed on the entry's structured url field mapped to a path, intersected with ALLOWED_404
    and with a non-200 the server actually recorded for that exact path. Never on a substring
    of a console message.
    """
    non_200 = {s.path for s in env.serving.non_200()}
    out = []
    for entry in env.console_seen:
        if entry in env.claimed:
            continue
        path = urllib.parse.urlsplit(entry.url).path if entry.url else ""
        if path in ALL_ALLOWED_404 and path in non_200:
            continue
        out.append(entry)
    return out


def phases(args, selected: Tuple[Check, ...]) -> Tuple[List[Phase], Optional[int]]:
    """The phases to run, or an exit code if a gate refuses before anything runs."""
    root = pathlib.Path(args.root).resolve()
    if args.negative:
        control = CONTROLS[args.negative]
        fixture_root = control.fixture(root) if control.fixture else root
        # Built BEFORE `scored` is narrowed, so a fixture that cannot apply its patch refuses the
        # run rather than being skipped for a selection that happens to exclude its check.
        repo_root = control.repo_fixture(REPO) if control.repo_fixture else None
        isolated = bool(control.serve_kwargs.get("isolate", True))
        policy = bool(control.serve_kwargs.get("csp", True))
        # Only what this control scores. A check the control declares nothing about would be
        # dragged through a broken world, and gate_negative would neither score it nor be able
        # to say what its result meant: under --negative empty-root a kernel check would serve a
        # tree the fixture never touched and pass, which reads as the control having been
        # harmless when it was simply absent.
        scored = tuple(c for c in selected if c.name in control.expects)
        return [Phase(mode=MODE_NEGATIVE,
                      # A fixture tree is meant to differ from www/, and _patch_probe verifies
                      # its own single replacement, so the pin there is the fixture, not www/.
                      roots=phase_roots(scored, www=fixture_root,
                                        www_canonical=fixture_root if control.fixture
                                        else CANONICAL,
                                        repo=repo_root, repo_canonical=repo_root),
                      isolated=isolated, csp=policy, checks=scored,
                      filtered=tuple(
                          (c, "CONTROLS[%r] declares no expectation for it, so this phase would "
                              "run it against a broken world and score nothing"
                           % control.name)
                          for c in selected if c not in scored),
                      inverted=False, query=control.query,
                      label="negative %s (%s)" % (control.name, control.why),
                      cleanup=tuple(path for path in (
                          fixture_root if control.fixture else None, repo_root) if path))], None

    out: List[Phase] = []
    if args.prove_failure in (MODE_INVERT, "both"):
        if not [c for c in selected if Control.INVERT in c.controls]:
            print("check.py: the selection contains 0 invertible checks. Narrowing the run "
                  "cannot quietly disarm it.", file=sys.stderr)
            return [], 4
        out.append(Phase(mode=MODE_INVERT,
                         roots=phase_roots(selected, www=root, www_canonical=CANONICAL),
                         isolated=True, csp=True, checks=selected, filtered=(),
                         inverted=True, label="--prove-failure invert"))
    if args.prove_failure in (MODE_NO_ISOLATION, "both"):
        sensitive = tuple(c for c in selected if Control.NO_ISOLATION in c.controls)
        if not sensitive:
            print("check.py: the isolation-sensitive selection is empty, so --no-isolation "
                  "would prove nothing.", file=sys.stderr)
            return [], 4
        out.append(Phase(
            mode=MODE_NO_ISOLATION,
            roots=phase_roots(sensitive, www=root, www_canonical=CANONICAL),
            isolated=False, csp=True, checks=sensitive,
            filtered=tuple((c, "not isolation-sensitive (no %s control), so this phase does not "
                               "run it" % Control.NO_ISOLATION)
                           for c in selected if c not in sensitive),
            inverted=False, label="--prove-failure no-isolation"))
    if not out:
        out.append(Phase(mode=MODE_NORMAL,
                         roots=phase_roots(selected, www=root, www_canonical=CANONICAL),
                         isolated=True, csp=True, checks=selected, filtered=(),
                         inverted=False, label="normal"))
    return out, None


class PhaseRun(NamedTuple):
    phase: Phase
    results: List[Result]
    witness_failures: List[str]


def run_phase(phase: Phase, report: Report, header: Callable[[str], None]) -> PhaseRun:
    results: List[Result] = []
    documents = dict((c.name, phase_document(c, phase)) for c in phase.checks)
    with contextlib.ExitStack() as stack:
        # One server per declared root, every one of them asserting its own isolation mode and
        # every document the checks on it will navigate to, before Chrome exists. Two servers in
        # one process is safe because the root travels as functools.partial(.., directory=..)
        # and the isolation mode as a per-server Handler subclass; serve.py's os.chdir is in its
        # main() and is never reached from here.
        servings: Dict[str, Serving] = {}
        for name in phase.roots:
            served, canonical = phase.roots[name]
            servings[name] = stack.enter_context(serve(
                served, canonical=canonical, port=0, isolate=phase.isolated,
                csp=phase.csp,
                documents=tuple(dict.fromkeys(
                    documents[c.name] for c in phase.checks if c.root == name))))
        # Nesting order is load-bearing: ExitStack unwinds last-in-first-out, so Chrome closes
        # before the servers. A page mid-fetch against a dead server logs a console error the
        # sweep would otherwise attribute to the product.
        # cdp.Browser tears its own Chrome and temp profile down when __enter__ raises
        # (cdp.py:__enter__), so a failed launch here leaks neither.
        instance = stack.enter_context(cdp.Browser())
        page = instance.page()
        # Before any navigate, so an evaluate cannot hit an execution context Runtime never
        # announced.
        page.call("Runtime.enable")
        page.call("Log.enable")
        page.call("Page.enable")
        page.clear_cache()
        page.emulate_device(width=VIEWPORT_WIDTH, height=VIEWPORT_HEIGHT,
                            scale_factor=VIEWPORT_SCALE, mobile=False)
        page.call("Emulation.setFocusEmulationEnabled", enabled=True)
        # Recorded, not asserted: a Chrome upgrade must not fail the suite, but a silent bump
        # must not be invisible either. Browser.getVersion over a page-target session was
        # verified on Chrome 157.0.8103.38 on this machine.
        header(str(page.call("Browser.getVersion").get("product") or "?"))
        for name in phase.roots:
            serving = servings[name]
            print("  server    %s/  root=%s (%s)  %s" % (
                serving.base, _relative(serving.root), name,
                "ISOLATED (COOP+COEP verified on the wire)" if serving.isolated
                else "NOT ISOLATED (both headers verified absent on the wire)"))
        print("  viewport  %dx%d @ dpr %g, mobile=false, focus emulation on"
              % (VIEWPORT_WIDTH, VIEWPORT_HEIGHT, VIEWPORT_SCALE))
        if phase.query:
            print("  injected  %s, merged into every document this phase loads"
                  % "&".join("%s=%s" % pair for pair in phase.query))
        print("  phase     %s\n" % phase.label)
        sys.stdout.flush()

        epochs = itertools.count(1)
        for candidate in phase.checks:
            inverted = phase.inverted and Control.INVERT in candidate.controls
            env = Env(page=page, serving=servings[candidate.root], out=report.out,
                      check_name=candidate.name, inverted=inverted, epochs=epochs,
                      document=documents[candidate.name], ready_expr=candidate.ready_expr,
                      ready_what=candidate.ready_what, ready_timeout=candidate.ready_timeout,
                      artifact_prefix=phase.mode)
            result = run_one(candidate, env, inverted=inverted)
            results.append(result)
            report.add(result)
        # Not appended to `results`: a gate scores what this phase measured, and a check it
        # never ran is not a measurement. It still gets its line and its reason.
        for candidate, why in phase.filtered:
            report.add(Result(check=candidate, outcome=Outcome.SKIP,
                              reason="%s: %s" % (candidate.name, why)))
        witness_failures: List[str] = []
        for name in phase.roots:
            witness_failures.extend(report.witness(
                servings[name], "%s %s" % (phase.mode, name), root=name))
    return PhaseRun(phase, results, witness_failures)


def _shards(checks: Tuple[Check, ...], jobs: int) -> List[Tuple[Check, ...]]:
    """Round robin, not contiguous blocks. The registry groups a milestone's checks together and
    a milestone's checks take similar time, so a contiguous split lands every slow one in the same
    shard and the run is then as long as that shard rather than as long as the average."""
    buckets: List[List[Check]] = [[] for _ in range(max(1, jobs))]
    for index, candidate in enumerate(checks):
        buckets[index % len(buckets)].append(candidate)
    return [tuple(bucket) for bucket in buckets if bucket]


#: What a parallel run is NOT. Each worker gets its own servers and its own Chrome, so nothing is
#: shared that a check could read across shards - but the MACHINE is shared, and a check whose
#: expectation is a duration measures that machine. The banner is printed on every parallel run,
#: into the report rather than only to a terminal, because a wall-clock number read later without
#: knowing N workers were competing for the CPU is a number read wrong.
JOBS_CONTENTION = (
    "wall-clock expectations in this run were measured with %d browsers competing for this "
    "machine. A duration here is an upper bound under contention, not the serial figure; re-run "
    "the check with --jobs 1 before quoting one.")


def run_phase_jobs(phase: Phase, report: Report, header: Callable[[str], None],
                   *, jobs: int) -> PhaseRun:
    """`run_phase`, sharded across `jobs` workers, each with its own servers and its own Chrome.

    Nothing crosses a shard: `Env.request` reads the response THIS worker's server recorded, so two
    workers sharing one server would let one check read another's wire traffic. That is why the
    servers are per worker and not per phase.

    Teardown is deferred until every worker has finished measuring: `report.witness` reads a
    serving's log, and a serving whose ExitStack already unwound has no log to read.
    """
    shards = _shards(phase.checks, jobs)
    documents = dict((c.name, phase_document(c, phase)) for c in phase.checks)
    measured = [threading.Event() for _ in shards]
    release = threading.Event()
    collected: List[Optional[List[Result]]] = [None] * len(shards)
    servings_out: List[Optional[Dict[str, Serving]]] = [None] * len(shards)
    failures: List[Optional[BaseException]] = [None] * len(shards)
    versions: List[str] = []
    # Workers print nothing: `Report.add` is the only printer, and two threads calling it would
    # interleave one check's failure lines into another check's row.
    version_lock = threading.Lock()

    def work(index: int, mine: Tuple[Check, ...]) -> None:
        try:
            with contextlib.ExitStack() as stack:
                servings: Dict[str, Serving] = {}
                for name in phase.roots:
                    served, canonical = phase.roots[name]
                    servings[name] = stack.enter_context(serve(
                        served, canonical=canonical, port=0, isolate=phase.isolated,
                        csp=phase.csp,
                        documents=tuple(dict.fromkeys(
                            documents[c.name] for c in mine if c.root == name))))
                instance = stack.enter_context(cdp.Browser())
                page = instance.page()
                page.call("Runtime.enable")
                page.call("Log.enable")
                page.call("Page.enable")
                page.clear_cache()
                page.emulate_device(width=VIEWPORT_WIDTH, height=VIEWPORT_HEIGHT,
                                    scale_factor=VIEWPORT_SCALE, mobile=False)
                page.call("Emulation.setFocusEmulationEnabled", enabled=True)
                with version_lock:
                    versions.append(str(page.call("Browser.getVersion").get("product") or "?"))
                epochs = itertools.count(1)
                results: List[Result] = []
                for candidate in mine:
                    inverted = phase.inverted and Control.INVERT in candidate.controls
                    env = Env(page=page, serving=servings[candidate.root], out=report.out,
                              check_name=candidate.name, inverted=inverted, epochs=epochs,
                              document=documents[candidate.name], ready_expr=candidate.ready_expr,
                              ready_what=candidate.ready_what,
                              ready_timeout=candidate.ready_timeout,
                              artifact_prefix=phase.mode)
                    results.append(run_one(candidate, env, inverted=inverted))
                collected[index] = results
                servings_out[index] = servings
                measured[index].set()
                # Held open so the main thread can witness these servings. Without the wait the
                # ExitStack unwinds here and `report.witness` reads a closed server's log as an
                # empty one, which reports "no strays" over a run it never looked at.
                release.wait()
        except BaseException as error:  # noqa: BLE001 - re-raised in the caller, never discarded
            failures[index] = error
        finally:
            measured[index].set()

    threads = [threading.Thread(target=work, args=(index, mine), daemon=True,
                                name="check-worker-%d" % index)
               for index, mine in enumerate(shards)]
    for thread in threads:
        thread.start()
    for event in measured:
        event.wait()
    try:
        for error in failures:
            if error is not None:
                raise error
        header(versions[0] if versions else "?")
        print("  workers   %d, each with its own servers and its own Chrome" % len(shards))
        for index, shard in enumerate(shards):
            serving = (servings_out[index] or {})
            print("  shard %-3d %s  %s" % (
                index, " ".join(c.name for c in shard),
                " ".join("%s=%s" % (name, serving[name].base) for name in sorted(serving))))
        print("  phase     %s" % phase.label)
        print("  NOTE      " + JOBS_CONTENTION % len(shards))
        print("")
        sys.stdout.flush()
        # Registry order, not completion order: a report whose rows arrive in whatever order the
        # machine happened to finish them cannot be diffed against the serial run.
        by_name = {result.check.name: result
                   for results in collected if results for result in results}
        results = [by_name[c.name] for c in phase.checks if c.name in by_name]
        for result in results:
            report.add(result)
        for candidate, why in phase.filtered:
            report.add(Result(check=candidate, outcome=Outcome.SKIP,
                              reason="%s: %s" % (candidate.name, why)))
        missing = [c.name for c in phase.checks if c.name not in by_name]
        if missing:
            raise CDPError("%d check(s) in this phase produced no result and no error: %s. A "
                           "worker returned without measuring and without saying why."
                           % (len(missing), ", ".join(missing)))
        witness_failures: List[str] = []
        for index in range(len(shards)):
            for name in phase.roots:
                serving = (servings_out[index] or {}).get(name)
                if serving is None:
                    continue
                witness_failures.extend(report.witness(
                    serving, "%s %s shard %d" % (phase.mode, name, index), root=name))
    finally:
        release.set()
        for thread in threads:
            thread.join(timeout=TEARDOWN_JOIN_S)
        stuck = [thread.name for thread in threads if thread.is_alive()]
        if stuck:
            # Named, never ignored: a worker still alive here still holds a Chrome and a listening
            # socket, and the next run would meet both.
            print("  WARNING   %s did not tear down within %.0fs; a Chrome may be orphaned"
                  % (", ".join(stuck), TEARDOWN_JOIN_S), file=sys.stderr)
    return PhaseRun(phase, results, witness_failures)


#: Where `--daemon` listens and `--via-daemon` dials, when neither names a path. One path per
#: machine and not per worktree: a warm browser is a machine-wide resource, and the point of the
#: mode is that the second worktree to ask gets the browser that is already up.
DAEMON_SOCKET = pathlib.Path(tempfile.gettempdir()) / "webos-check-daemon.sock"
#: How long the daemon waits between requests before exiting. It holds the browser lock for its
#: whole life (cdp.py), so a daemon left behind is a daemon blocking every other harness process on
#: this machine. Exiting on idle is what keeps "I forgot to stop it" from being an outage.
#:
#: IT MUST STAY WELL UNDER cdp.BROWSER_LOCK_TIMEOUT (900 s). A process queued behind this daemon
#: raises CDPError when its own wait runs out, so an idle window as long as that timeout turns
#: "a daemon was left running" into "the next agent's run failed" instead of "the next agent's run
#: waited". 300 against 900 leaves two further queue slots.
DAEMON_IDLE_S = 300.0
DAEMON_RECV_S = 30.0


def _daemon_world(args) -> Tuple[Phase, Dict[str, str]]:
    """The normal phase over the WHOLE registry: any check may be asked for later, and a serving
    that was not told about a document refuses to yield rather than 404 at request time."""
    root = pathlib.Path(args.root).resolve()
    everything = registered()
    phase = Phase(mode=MODE_NORMAL,
                  roots=phase_roots(everything, www=root, www_canonical=CANONICAL),
                  isolated=True, csp=True, checks=everything, filtered=(),
                  inverted=False, label="daemon")
    return phase, dict((c.name, phase_document(c, phase)) for c in everything)


def run_daemon(args) -> int:
    """Hold one Chrome and one server set open, and run named checks against them on request.

    THE COST THIS REMOVES IS THE PROCESS, NOT THE CHECK, AND IT IS SMALLER THAN IT LOOKS. MEASURED
    on 2026-12-15, Chrome 159, load average 13: `--only m9` cold runs 7-8 s wall around a 5.5 s
    check body, and the same check over a warm daemon runs 5 s around a 5.3 s body. The launch, the
    profile, the bind and the preflight are therefore worth about 2 s per invocation - real for an
    edit-run loop that pays it dozens of times, and nowhere near the order of magnitude that the
    0.24 s-standalone-vs-7.5 s-in-session gap on `--list` suggested. That gap is machine
    contention, which this mode does not address and `cdp.BROWSER_LOCK_PATH` does.

    Isolation between requests is unchanged: `Env.reload()` stamps a fresh epoch and navigates,
    which is the same reset every check in a serial run already gets between neighbours, so a
    request is not reading the previous request's page.
    """
    path = pathlib.Path(args.socket) if args.socket else DAEMON_SOCKET
    if path.exists():
        # Never unlinked blind: a live daemon's socket and a crashed one's look identical on disk,
        # and removing the live one strands a browser nothing can reach.
        try:
            probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            probe.settimeout(2.0)
            probe.connect(str(path))
            probe.close()
            print("check.py: a daemon is already listening on %s. Use it with --via-daemon, or "
                  "stop it first." % path, file=sys.stderr)
            return 2
        except OSError:
            print("check.py  %s is stale (nothing answers it); replacing it" % path,
                  file=sys.stderr)
            with contextlib.suppress(OSError):
                path.unlink()
    phase, documents = _daemon_world(args)
    epochs = itertools.count(1)
    served = 0
    with contextlib.ExitStack() as stack:
        instance = stack.enter_context(cdp.Browser())
        page = instance.page()
        page.call("Runtime.enable")
        page.call("Log.enable")
        page.call("Page.enable")
        page.clear_cache()
        page.emulate_device(width=VIEWPORT_WIDTH, height=VIEWPORT_HEIGHT,
                            scale_factor=VIEWPORT_SCALE, mobile=False)
        page.call("Emulation.setFocusEmulationEnabled", enabled=True)
        listener = stack.enter_context(contextlib.closing(
            socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)))
        listener.bind(str(path))
        stack.callback(lambda: path.unlink(missing_ok=True))
        listener.listen(1)
        listener.settimeout(DAEMON_IDLE_S)
        print("check.py daemon  %s  socket %s  idle exit after %.0fs"
              % (page.call("Browser.getVersion").get("product") or "?", path, DAEMON_IDLE_S))
        print("  warm      the browser only. THE SERVERS ARE PER REQUEST: a Serving's log is "
              "append-only, and one held open for the daemon's life would let request 1's 404 be "
              "witnessed against request 2 and every request after it.")
        print("  THIS PROCESS HOLDS THE BROWSER LOCK until it exits. Every other harness process "
              "on this machine waits behind it.")
        sys.stdout.flush()
        while True:
            try:
                conn, _ = listener.accept()
            except socket.timeout:
                print("check.py daemon  idle %.0fs, exiting after %d request(s)"
                      % (DAEMON_IDLE_S, served))
                return 0
            with contextlib.closing(conn):
                conn.settimeout(DAEMON_RECV_S)
                try:
                    request = json.loads(_recv_line(conn))
                except (OSError, ValueError) as error:
                    # Answered, never dropped: a client that gets no reply cannot tell a refused
                    # request from a daemon that died mid-run.
                    with contextlib.suppress(OSError):
                        conn.sendall((json.dumps(
                            {"code": 2, "output": "check.py daemon: unreadable request: %s"
                                                  % error}) + "\n").encode("utf-8"))
                    continue
                served += 1
                code, output = _daemon_run(request, phase, documents, page, epochs,
                                           pathlib.Path(args.root).resolve())
                with contextlib.suppress(OSError):
                    conn.sendall((json.dumps({"code": code, "output": output}) + "\n")
                                 .encode("utf-8"))
            print("  request %d  %s  exit %d" % (served, " ".join(request.get("only") or ["all"]),
                                                 code))
            sys.stdout.flush()


def _recv_line(conn: socket.socket) -> str:
    chunks: List[bytes] = []
    while True:
        chunk = conn.recv(65536)
        if not chunk:
            break
        chunks.append(chunk)
        if chunk.endswith(b"\n"):
            break
    return b"".join(chunks).decode("utf-8")


def _daemon_run(request: Dict[str, Any], phase: Phase, documents: Dict[str, str],
                page: Session, epochs: Iterator[int],
                www_root: pathlib.Path) -> Tuple[int, str]:
    """One request, measured on the warm page, with the report captured rather than printed.

    THE SERVERS ARE BUILT HERE, per request, and not once for the daemon. `Serving`'s log is
    append-only and `Report.witness` reads the whole of it, so a server held open across requests
    would witness request 1's stray 404 against request 2 and every request after it - a clean
    selection reported red for traffic it never caused, with no way for the client to clear it.
    Rebuilding costs a bind and a preflight over this request's documents only; the browser, which
    is the expensive half, stays warm.
    """
    only = list(request.get("only") or [])
    try:
        selected, skipped = select(only)
    except UnknownCheck as error:
        return 2, "check.py: %s" % error
    if not selected:
        return 2, "check.py: the selection is empty, so nothing would be measured."
    out = pathlib.Path(request.get("out") or "") if request.get("out") else pathlib.Path(
        "/tmp/webos-check") / datetime.datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    report = Report(out=out, mode=MODE_NORMAL + " via-daemon")
    buffer = io.StringIO()
    results: List[Result] = []
    roots = phase_roots(selected, www=www_root, www_canonical=CANONICAL)
    with contextlib.redirect_stdout(buffer):
        try:
            with contextlib.ExitStack() as stack:
                servings: Dict[str, Serving] = {}
                for name in roots:
                    root_dir, canonical = roots[name]
                    servings[name] = stack.enter_context(serve(
                        root_dir, canonical=canonical, port=0, isolate=True, csp=True,
                        documents=tuple(dict.fromkeys(
                            documents[c.name] for c in selected if c.root == name))))
                header = _header_printer(report, len(selected))
                header("warm (daemon)")
                for candidate in selected:
                    env = Env(page=page, serving=servings[candidate.root], out=out,
                              check_name=candidate.name, inverted=False, epochs=epochs,
                              document=documents[candidate.name],
                              ready_expr=candidate.ready_expr,
                              ready_what=candidate.ready_what,
                              ready_timeout=candidate.ready_timeout,
                              artifact_prefix=phase.mode)
                    result = run_one(candidate, env, inverted=False)
                    results.append(result)
                    report.add(result)
                for candidate in skipped:
                    report.add(Result(check=candidate, outcome=Outcome.SKIP,
                                      reason="%s (--only %s)" % (NOT_SELECTED, " ".join(only))))
                for name in roots:
                    report.witness(servings[name], "%s %s" % (MODE_NORMAL, name), root=name)
                # The same trailer and the same exit code as a serial run, from the same method: a
                # daemon that scored its own results would be a second definition of "did this
                # pass".
                code = report.finish()
        except ServeError as error:
            # Named, never answered as a clean run: a request whose world could not be built
            # measured nothing, and the client has to be told that rather than shown a green
            # report over 0 checks.
            print("  gate: %s" % error)
            print("nothing was measured, so the absence of failure means nothing.")
            code = 3
    return code, buffer.getvalue()


def call_daemon(args) -> int:
    """`--via-daemon`: hand the selection to a warm daemon and print what it measured."""
    path = pathlib.Path(args.socket) if args.socket else DAEMON_SOCKET
    conn = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    conn.settimeout(args.daemon_timeout)
    try:
        conn.connect(str(path))
    except OSError as error:
        print("check.py: no daemon on %s (%s). Start one with --daemon, or drop --via-daemon to "
              "run this selection in its own process." % (path, error), file=sys.stderr)
        return 2
    with contextlib.closing(conn):
        conn.sendall((json.dumps({"only": args.only, "out": args.out}) + "\n").encode("utf-8"))
        try:
            raw = _recv_line(conn)
        except socket.timeout:
            print("check.py: the daemon accepted the request and did not answer within %.0fs. "
                  "Nothing here says whether it measured anything, so this run reports nothing."
                  % args.daemon_timeout, file=sys.stderr)
            return 3
    if not raw.strip():
        print("check.py: the daemon closed the connection without answering. It may have died "
              "mid-check; its own stdout is the only record of how far it got.", file=sys.stderr)
        return 3
    answer = json.loads(raw)
    sys.stdout.write(answer.get("output") or "")
    sys.stdout.flush()
    return int(answer.get("code", 3))


def _header_printer(report: Report, selected: int) -> Callable[[str], None]:
    """Prints the run header once, on the first thing that learns the Chrome version."""
    done = []

    def once(version: str) -> None:
        if done:
            return
        done.append(version)
        stamp = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
        print("check.py  %s  %s" % (stamp, version))
        print("  registry  %d check%s, %d invertible, %d exempt, %d resting on a once-only "
              "control" % (len(registered()), "" if len(registered()) == 1 else "s",
                           len(invertible()), len(exempt()), len(resting_on_once())))
        print("  selected  %d of %d    mode %s" % (selected, len(registered()), report.mode))

    return once


# ---- gates ---------------------------------------------------------------------------


def _strays(run: PhaseRun, report: Report, excused: Tuple[str, ...] = ()) -> List[str]:
    """Everything wrong with a phase that is not an expectation the phase expected to fail.

    One definition for all three gates. gate_invert swept these and the other two did not, so a
    byte mismatch, a page exception or an unmeasurable check turned a plain run red at exit 1
    and left --prove-failure and --negative at 0 on the same tree.

    `excused` names checks whose registry declaration says this phase cannot measure them at
    all. Scored elsewhere, by score(), against that declaration - so the excuse costs a reader
    nothing and an UNDECLARED BROKEN is still a stray here.
    """
    found = ["%s could not be measured: %s" % (r.check.name, r.reason)
             for r in run.results
             if r.outcome == Outcome.BROKEN and r.check.name not in excused]
    found.extend("unclaimed console error: %s" % line
                 for line in report.console_failures(run.results))
    found.extend("witness: %s" % line for line in run.witness_failures)
    return found


def gate_invert(run: PhaseRun, report: Report) -> int:
    results = run.results
    inverted = [r for r in results if Control.INVERT in r.check.controls]
    plain = [r for r in results if Control.INVERT not in r.check.controls]

    # I1. Every check this phase ran was either inverted or carries an audited reason it cannot
    # be. Derived from the registry, never from a hand-bumped constant: a constant only detects
    # erosion if someone remembers to raise it.
    #
    # audit() rule 4 is the LIVE gate for this: it refuses a check carrying neither
    # Control.INVERT nor a no_invert_reason before any phase starts, so `uninverted` below is
    # always empty and its branch cannot be made to fire without bypassing audit. It is kept as
    # the backstop for the day someone builds a phase that skips the audit - do not spend an
    # afternoon trying to reproduce it.
    for candidate in sorted(exempt(), key=lambda c: c.name):
        print("  gate I1: %s is never inverted: %s" % (candidate.name,
                                                       candidate.no_invert_reason))
    uninverted = [r.check.name for r in results
                  if not r.check.no_invert_reason and Control.INVERT not in r.check.controls]
    if uninverted:
        print("  gate I1: %s ran in the invert phase and was not inverted"
              % ", ".join(uninverted))
        print("--prove-failure: %d of %d checks in this phase were never inverted, so 'all "
              "failed as required' would describe a phase that did not test them."
              % (len(uninverted), len(results)))
        return 4

    # I2 before I3: a check that raised records no inversions and must trip the count gate.
    short = [r for r in inverted if r.count < r.check.min_expectations]
    if short:
        for result in short:
            print("  gate I2: %s recorded %d, declared %d"
                  % (result.check.name, result.count, result.check.min_expectations))
        print("--prove-failure: an invertible check asserted less than it declares, so the "
              "inversion proves nothing.")
        return 4

    already = [line for r in inverted for line in r.failures]
    if already:
        for line in already:
            print("  gate I3: " + line)
        print("%d inverted expectation(s) passed, so the plain expectations are false - these "
              "were already failing - run without --prove-failure." % len(already))
        return 1

    strays: List[str] = []
    for result in plain:
        strays.extend("a non-invertible check failed: %s" % line for line in result.failures)
    strays.extend(_strays(run, report))
    if strays:
        for line in strays:
            print("  gate I4: " + line)
        print("--prove-failure: %d stray failure(s) outside the inversion, so a clean exit "
              "would have been a lie." % len(strays))
        return 4

    fired = sum(len(r.inverted_fired) for r in inverted)
    print("--prove-failure invert: %d expectations across %d of %d registered checks all failed "
          "as required%s"
          % (fired, len(inverted), len(registered()),
             (" (%d never inverted, by audited exemption)" % len(exempt())) if exempt() else ""))
    return 0


def gate_no_isolation(run: PhaseRun, report: Report) -> int:
    results = run.results
    # Presence, not value, and per document: this control claims to omit the pair, so any value
    # for either name on any page this phase loaded is a leak. The value is printed so the reader
    # sees which. Read off the response the BROWSER got, as the server recorded it.
    leaked = ["%s's document (%s) carried %s: %r"
              % (r.check.name, phase_document(r.check, run.phase), name,
                 r.document_headers[name])
              for r in results for name, _ in ISOLATION_HEADERS if name in r.document_headers]
    if leaked:
        print("  gate N2: under --no-isolation %s. The control did not remove what it claims to."
              % "; ".join(leaked))
        return 3
    # N3. Each page's OWN refusal, read from the registry rather than hardcoded here: without
    # COOP/COEP www/index.html must set data-preflight='fail' and www/m0.html must reach state
    # 'aborted'. "The capability is gone" is not the product claim - "the page refused to
    # proceed and said why" is - and a gate that knew about one page would have left the other's
    # refusal unasserted. audit rule 12 is what keeps every isolation-sensitive check declaring
    # one.
    silent = ["%s: %s reads %r, want %r"
              % (r.check.name, r.check.refusal_expr, r.refusal, r.check.refusal_want)
              for r in results if r.check.refusal_expr and r.refusal != r.check.refusal_want]
    if silent:
        print("  gate N3: %s. Without COOP/COEP the page must refuse." % "; ".join(silent))
        return 1
    # Printed when it holds as well: a gate nobody can see run is a gate nobody has checked.
    print("  gate N3: %s" % "; ".join(
        "%s's page refused: %s reads %r" % (r.check.name, r.check.refusal_expr, r.refusal)
        for r in results if r.check.refusal_expr))
    # N4. Each check against the outcome CONTROLS['no-isolation'] declares for it - the same
    # declaration --negative no-isolation scores, so the two phases cannot disagree. A check that
    # DECLARES its measurement unobtainable without COOP/COEP (an M0 kernel check: there is no
    # SharedArrayBuffer to read) satisfies this control by coming out BROKEN, because being
    # unmeasurable IS the capability going away. A check with no declaration here is scored as
    # "did not declare", which nothing satisfies.
    declared = CONTROLS[MODE_NO_ISOLATION].expects
    problems: List[str] = []
    for result in results:
        expect = declared.get(result.check.name)
        if expect is None:
            problems.append(
                "%s ran in this phase and CONTROLS[%r] declares no outcome for it, so there is "
                "nothing to score it against" % (result.check.name, MODE_NO_ISOLATION))
            continue
        problems.extend(score(expect, result.check.name, result, ""))
    if problems:
        for line in problems:
            print("  gate N4: " + line)
        print("--prove-failure no-isolation: %d check(s) did not come out the way the registry "
              "says removing COOP/COEP must make them come out." % len(problems))
        return 1
    # N5. An UNDECLARED BROKEN is not a satisfied negative control. A check that could not be
    # measured, and never said this world would stop it being measurable, did not fail because
    # isolation was removed - it measured nothing, and this phase proved nothing about it. BROKEN
    # outranking FAIL is this file's own rule (see status()).
    excused = tuple(name for name, expect in declared.items()
                    if expect.outcome == UNMEASURABLE)
    strays = _strays(run, report, excused)
    if strays:
        for line in strays:
            print("  gate N5: " + line)
        print("--prove-failure no-isolation: %d stray failure(s) and unmeasurable check(s), so "
              "this phase is not evidence that removing isolation is what turned it red."
              % len(strays))
        return 4
    print("--prove-failure no-isolation: %s, as declared, without COOP/COEP."
          % ", ".join("%s came out %s" % (r.check.name, declared[r.check.name].outcome)
                      for r in results))
    return 0


def gate_milestone_unchecked(control: NegativeControl, selected: Tuple[str, ...]) -> int:
    """M15a's control, and the only one that starts no browser: run `audit()`'s rule 16 over a
    committed fixture whose milestone list carries a row no check claims.

    It goes through `score()` like every other control, so the declared outcome is read from
    CONTROLS rather than asserted here — and it runs before `phases()`, because a registry that
    refuses is the thing being demonstrated and there is nothing for a server or a page to do.
    """
    scored = {name: expect for name, expect in control.expects.items() if name in selected}
    if not scored:
        print("--negative %s: --only deselected every check this control scores, so the run is "
              "not evidence about the control." % control.name)
        return 4
    fixture = milestones_in_text(MILESTONE_FIXTURE_TABLE)
    unclaimed = [m for m in fixture
                 if m not in {c.milestone.lower() for c in registered()}
                 and m not in MILESTONE_EXEMPT]
    if not unclaimed:
        # THE FIXTURE ITSELF IS CHECKED FIRST: a fixture whose rows are all claimed would make
        # the rule look like it refused nothing, which is the control failing to apply rather
        # than the rule failing to fire.
        print("  gate: the fixture's milestone list (%s) contains no row this registry leaves "
              "unclaimed, so rule 16 has nothing to refuse and this run is not evidence about "
              "it." % ", ".join(fixture))
        return 4
    try:
        audit(checks=registered(), milestones=fixture)
    except RegistryError as error:
        refused = [line for line in str(error).splitlines() if "status table claims" in line]
        if not refused:
            print("  gate: audit() refused the fixture for a reason that is not rule 16:\n%s"
                  % error)
            return 4
        print("  gate: rule 16 refused the fixture, naming %s:%s"
              % (", ".join(m.upper() for m in unclaimed), "".join("\n    " + line.strip()
                                                                  for line in refused)))
        problems: List[str] = []
        for name, expect in sorted(scored.items()):
            problems.extend("negative control %r ran and %s" % (control.name, line)
                            for line in score(expect, name, None,
                                              gate_reason(control.name)))
        if problems:
            for line in problems:
                print("  gate: " + line)
            return 4
        print("--negative %s: %s came out %s as required, over a committed fixture rather than a "
              "source edit." % (control.name, ", ".join(sorted(scored)),
                                gate_reason(control.name)))
        return 0
    print("  gate: audit() ACCEPTED a milestone list carrying %s, which no registered check "
          "claims. Rule 16 cannot refuse, so nothing stops the next milestone shipping with no "
          "check at all — which is what M15 did." % ", ".join(m.upper() for m in unclaimed))
    print("--negative %s: the rule has not been shown capable of refusing." % control.name)
    return 4


def gate_doc_row_dropped(control: NegativeControl, selected: Tuple[str, ...]) -> int:
    """M34's control, and the second that starts no browser: run `_doc_table_rows` over a committed
    page whose two-column table carries a row the predicate cannot read, and require a refusal that
    NAMES it.

    IT GOES THROUGH `_doc_table_block` FIRST, so the control exercises the delimiter parser as well
    as the guard — a fixture handing `_doc_table_rows` a ready-made block would leave the thing that
    decides where the table starts unproven, and the `SYNOPSIS` line above the heading is the half
    of that which matters: it is indented two spaces and is not a row.

    THE SAME `score()` every other control goes through, so the declared outcome is read from
    CONTROLS rather than asserted here.
    """
    scored = {name: expect for name, expect in control.expects.items() if name in selected}
    if not scored:
        print("--negative %s: --only deselected every check this control scores, so the run is "
              "not evidence about the control." % control.name)
        return 4
    found = _doc_table_block(DOC_ROW_FIXTURE)
    if found is None:
        print("  gate: DOC_ROW_FIXTURE carries neither heading in `_DOC_TABLE_HEADINGS`, so there "
              "is no block to harvest and this run is not evidence about the guard.")
        return 4
    block, first = found
    # THE FIXTURE ITSELF IS CHECKED FIRST, `gate_milestone_unchecked`'s rule: a fixture whose rows
    # all parse would make the guard look like it refused nothing, which is the control failing to
    # apply rather than the guard failing to fire.
    opens = [line for line in block.splitlines() if _DOC_ROW_OPENER.match(line)]
    unreadable = [line for line in opens if _DOC_KEY_ROW.match(line) is None]
    if DOC_ROW_FIXTURE_DROPPED not in unreadable:
        print("  gate: DOC_ROW_FIXTURE's %r is not a line `_DOC_ROW_OPENER` opens and "
              "`_DOC_KEY_ROW` refuses (it opens %d row(s), %d unreadable), so the fixture does not "
              "carry the defect and this run is not evidence about the guard."
              % (DOC_ROW_FIXTURE_DROPPED, len(opens), len(unreadable)))
        return 4
    try:
        _doc_table_rows(block, first, "DOC_ROW_FIXTURE")
    except Unmeasurable as error:
        # THE REFUSAL MUST NAME THE ROW. "It refused" is satisfied by a refusal about the heading,
        # about the `SYNOPSIS`, or about nothing in particular, and none of those would have caught
        # `editor.txt`.
        if DOC_ROW_FIXTURE_DROPPED not in str(error):
            print("  gate: `_doc_table_rows` refused the fixture WITHOUT naming %r, so a reader is "
                  "told a row is unreadable and not which one:\n%s"
                  % (DOC_ROW_FIXTURE_DROPPED, error))
            return 4
        print("  gate: `_doc_table_rows` refused the fixture, naming the row:\n    %s"
              % str(error).strip())
        problems: List[str] = []
        for name, expect in sorted(scored.items()):
            problems.extend("negative control %r ran and %s" % (control.name, line)
                            for line in score(expect, name, None,
                                              gate_reason(control.name)))
        if problems:
            for line in problems:
                print("  gate: " + line)
            return 4
        print("--negative %s: %s came out %s as required, over a committed fixture rather than a "
              "source edit." % (control.name, ", ".join(sorted(scored)),
                                gate_reason(control.name)))
        return 0
    print("  gate: `_doc_table_rows` ACCEPTED a block whose row %r its own predicate cannot read, "
          "so it would assert %d rows over a table that documents %d. The guard cannot refuse, and "
          "a page's next single-space row is dropped in silence — which is what `src/doc/"
          "editor.txt` did." % (DOC_ROW_FIXTURE_DROPPED, len(opens) - len(unreadable), len(opens)))
    print("--negative %s: the guard has not been shown capable of refusing." % control.name)
    return 4


def gate_negative(control: NegativeControl, run: Optional[PhaseRun], report: Report,
                  gated: str, selected: Tuple[str, ...]) -> int:
    results = run.results if run else []
    by_check = {r.check.name: r for r in results}
    # Only what the selection ran. Scoring a check --only deselected reports it as "not measuring
    # what it claims" for having measured nothing, which is exactly what the user asked of it,
    # and buries the run's real result under a false line.
    deselected = sorted(name for name in control.expects if name not in selected)
    for name in deselected:
        print("  gate: %s is in this control's expectations and --only left it out of the run, "
              "so this phase does not score it." % name)
    scored = {name: expect for name, expect in control.expects.items() if name in selected}
    if not scored:
        print("--negative %s: --only deselected every check this control scores, so the run is "
              "not evidence about the control." % control.name)
        return 4
    problems: List[str] = []
    for name, expect in sorted(scored.items()):
        problems.extend("negative control %r ran and %s" % (control.name, line)
                        for line in score(expect, name, by_check.get(name), gated))
    if problems:
        for line in problems:
            print("  gate: " + line)
        print("--negative %s: %d expectation(s) about the control itself unmet. The harness has "
              "not been shown capable of failing here." % (control.name, len(problems)))
        return 4
    excused = tuple(name for name, expect in scored.items()
                    if expect.outcome == UNMEASURABLE)
    strays = _strays(run, report, excused) if run else []
    if strays:
        for line in strays:
            print("  gate: " + line)
        print("--negative %s: the declared outcomes held, but %d stray failure(s) in the same "
              "phase mean something other than the control was also broken."
              % (control.name, len(strays)))
        return 4
    print("--negative %s: %s" % (control.name, "; ".join(
        "%s came out %s as required%s"
        % (name, expect.outcome,
           (", with %s red and %s intact" % (len(expect.failed), len(expect.held)))
           if expect.failed or expect.held else "")
        for name, expect in sorted(scored.items()))))
    return 0


# ---- CLI -----------------------------------------------------------------------------


def parse(argv: Optional[List[str]]):
    ap = argparse.ArgumentParser(prog="check.py", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", action="append", default=[], metavar="NAME",
                    help="run exactly this check, repeatable. Exact names only: a substring "
                         "can widen or narrow a run silently.")
    ap.add_argument("--root", default=str(REPO / "www"),
                    help="the tree to serve for checks declaring Root.WWW. src/ sits outside "
                         "www/, so M0's kernel page is served from the repository root instead "
                         "(Root.REPO) - which is resolved from this file and not overridable, "
                         "because the one definition of a syscall number cannot be copied into "
                         "www/ to suit a server root.")
    ap.add_argument("--out", default="", metavar="DIR",
                    help="artifact directory. Defaults under /tmp, because a harness that "
                         "dirties the tree it is measuring is one more way to measure the "
                         "wrong thing.")
    ap.add_argument("--jobs", type=int, default=1, metavar="N",
                    help="shard the selection across N workers, each with its own servers and "
                         "its own Chrome. Defaults to 1, which is the serial run every recorded "
                         "duration in this file was measured under. A check whose expectation is "
                         "a duration measures the machine, and N browsers compete for it: "
                         "--jobs > 1 prints that caveat into the report and is not the mode to "
                         "quote a timing from.")
    ap.add_argument("--changed", nargs="?", const=" ", default="", metavar="REF",
                    help="narrow the run to the checks this working tree's edits can reach, as "
                         "scripts/affected.py derives them from what each check's page imports. "
                         "With REF, also count what is committed since REF. A changed path the "
                         "mapping cannot place selects EVERY check: unknown is never read as "
                         "unaffected, because a run narrowed by a stale mapping is the one "
                         "failure this harness must not have.")
    ap.add_argument("--daemon", action="store_true",
                    help="hold one Chrome and one server set open and run named checks against "
                         "them on request, until %.0fs pass with no request. Removes the launch, "
                         "the profile, the bind and the preflight from every run after the "
                         "first; removes nothing from the measuring. HOLDS THE BROWSER LOCK for "
                         "its whole life." % DAEMON_IDLE_S)
    ap.add_argument("--via-daemon", action="store_true",
                    help="run this selection on a daemon started with --daemon instead of in "
                         "this process. Refuses rather than falling back when no daemon answers: "
                         "a silent fallback would make one invocation mean two different runs.")
    ap.add_argument("--socket", default="", metavar="PATH",
                    help="the daemon socket --daemon binds and --via-daemon dials. Defaults to "
                         "%s." % DAEMON_SOCKET)
    ap.add_argument("--daemon-timeout", type=float, default=600.0, metavar="S",
                    help="how long --via-daemon waits for an answer before reporting that it "
                         "does not know what the daemon measured.")
    ap.add_argument("--where", action="append", default=[], metavar="NAME",
                    help="print where a check is defined - file, first line, last line - and "
                         "exit. This file is 24,000 lines and every agent that wants one "
                         "milestone greps all of them; the registry already knows the answer.")
    ap.add_argument("--list", action="store_true", help="print the registry and exit")
    ap.add_argument("--controls", action="store_true",
                    help="print the control audit and exit")
    ap.add_argument("--prove-failure", nargs="?", const="both", default="",
                    choices=["invert", "no-isolation", "both"],
                    help="invert every invertible expectation, and/or re-run the "
                         "isolation-sensitive ones unisolated. " + PROVE_LIMIT)
    ap.add_argument("--negative", default="", metavar="CONTROL",
                    help="run the selection against a deliberately broken world: %s"
                         % ", ".join(sorted(CONTROLS)))
    ap.add_argument("--bless", action="store_true",
                    help="record each check's min_expectations as the committed floor in "
                         "scripts/check_floors.json and exit. Refuses to lower one.")
    return ap.parse_args(argv)


def runnable_controls(candidate: Check) -> str:
    """The controls column as something a reader can run. `patched` is a registry tag and
    `--negative patched` exits 2; the runnable names are patched-required, patched-optional and
    patched-no-opfs."""
    out: List[str] = []
    for tag in candidate.controls:
        out.extend(CONTROL_RUNS.get(tag, (tag,)))
    return ",".join(out)


def select(only: List[str]) -> Tuple[Tuple[Check, ...], Tuple[Check, ...]]:
    if not only:
        return registered(), ()
    wanted = {by_name(name).name for name in only}
    return (tuple(c for c in registered() if c.name in wanted),
            tuple(c for c in registered() if c.name not in wanted))


def _where(names: List[str]) -> int:
    """Each named check's definition as an address a reader can open.

    Derived from the function object, never a recorded table: a table of line numbers in a file
    this size is wrong by the next commit, and a wrong address is worse than no address.
    """
    for name in names:
        try:
            candidate = by_name(name)
        except UnknownCheck as error:
            print("check.py: %s" % error, file=sys.stderr)
            return 2
        try:
            lines, first = inspect.getsourcelines(candidate.func)
        except (OSError, TypeError) as error:
            print("check.py: %s is registered but its source could not be read: %s"
                  % (name, error), file=sys.stderr)
            return 3
        source = inspect.getsourcefile(candidate.func) or "?"
        print("%s  %s:%d-%d  (%d lines, milestone %s, document %s)"
              % (name, _relative(pathlib.Path(source)), first, first + len(lines) - 1,
                 len(lines), candidate.milestone, candidate.document))
    return 0


def _list() -> None:
    print("name|milestone|root|document|controls|invertible|min_expectations|floor")
    recorded = floors()
    for candidate in registered():
        print("%s|%s|%s|%s|%s|%s|%d|%s" % (
            candidate.name, candidate.milestone, candidate.root, candidate.document,
            runnable_controls(candidate),
            "yes" if Control.INVERT in candidate.controls
            else "no: " + candidate.no_invert_reason,
            candidate.min_expectations, recorded.get(candidate.name, "-")))
    print("check.py --list measured nothing.", file=sys.stderr)


def _controls() -> None:
    print("name|milestone|controls|note|address")
    for candidate in registered():
        print("%s|%s|%s|%s|%s" % (
            candidate.name, candidate.milestone, runnable_controls(candidate),
            candidate.note.replace("\n", " "), candidate.control_address or "-"))
    print()
    print("re-runnable controls (--negative NAME):")
    for name in sorted(CONTROLS):
        control = CONTROLS[name]
        print("  %-18s %s" % (name, control.why))
        for check_name, expect in sorted(control.expects.items()):
            print("  %-18s expects %s -> %s%s" % (
                "", check_name, expect.outcome,
                ("; must fail: %s; must hold: %s"
                 % (", ".join(expect.failed) or "-", ", ".join(expect.held) or "-"))
                if (expect.failed or expect.held) else ""))
    print()
    print("%d of %d checks rest on a once-only control." % (len(resting_on_once()),
                                                            len(registered())))
    print(PROVE_LIMIT)
    print("check.py --controls measured nothing.", file=sys.stderr)


def _install_signal_handlers() -> None:
    """Raise, so the ExitStack unwinds and Chrome and the server come down with it. A failed
    launch is the driver's own business (cdp.Browser.__enter__)."""

    def raise_it(signum, _frame):
        raise KeyboardInterrupt("signal %d" % signum)

    for sig in (signal.SIGINT, signal.SIGTERM):
        with contextlib.suppress(ValueError, OSError):
            signal.signal(sig, raise_it)


def main(argv: Optional[List[str]] = None) -> int:
    args = parse(argv)
    # Before audit(): a new check has no floor yet, and --bless is how it gets one.
    if args.bless:
        try:
            return bless()
        except RegistryError as error:
            print(error, file=sys.stderr)
            return 3
    try:
        audit()
    except RegistryError as error:
        print(error, file=sys.stderr)
        return 3

    if args.where:
        return _where(args.where)
    if args.list:
        _list()
        return 0
    if args.controls:
        _controls()
        return 0
    if args.prove_failure and args.negative:
        print("check.py: --prove-failure and --negative are mutually exclusive. Inverting "
              "assertions in a world that is already broken proves nothing: the inversions "
              "'fire' because the subject is red.", file=sys.stderr)
        return 2
    if args.changed:
        if args.only:
            print("check.py: --changed derives the selection and --only states one. Two "
                  "selections cannot both be the run.", file=sys.stderr)
            return 2
        base = args.changed.strip()
        paths = affected.changed_paths(base)
        if not paths:
            print("check.py: nothing has changed in this tree, so --changed selects nothing. "
                  "Name a check with --only to run one anyway.", file=sys.stderr)
            return 2
        args.only, why, widened = affected.affected(paths)
        print("check.py  --changed  %d path(s) changed -> %d of %d check(s)"
              % (len(paths), len(args.only), len(registered())))
        if widened:
            print("  WIDENED to the whole suite: %s could not be placed in any page's import "
                  "graph, and unplaced is not unaffected." % ", ".join(sorted(widened)[:6]))
        else:
            for name in args.only:
                print("  %-10s %s" % (name, ", ".join(sorted(set(why.get(name, []))))))
        sys.stdout.flush()
    if args.daemon and args.via_daemon:
        print("check.py: --daemon serves requests and --via-daemon makes one. Asking for both "
              "names no run.", file=sys.stderr)
        return 2
    if args.daemon:
        if args.only or args.negative or args.prove_failure or args.jobs > 1:
            # The daemon's world is the normal phase over the whole registry, built once. A
            # selection, a broken world or a shard count belongs to a REQUEST, and honouring it
            # here would build a world that every later request then silently inherited.
            print("check.py: --daemon takes no selection and no world flags. Those belong to the "
                  "request: start the daemon bare, then pass --only to --via-daemon.",
                  file=sys.stderr)
            return 2
        return run_daemon(args)
    if args.via_daemon:
        if args.root != str(REPO / "www"):
            # The daemon serves the tree IT resolved at startup. Honouring a client's --root by
            # ignoring it would print an ordinary passing report over a tree the caller did not
            # name, which is the one way this mode could lie about its subject.
            print("check.py: --via-daemon cannot change the served tree: the daemon resolved its "
                  "--root when it started. Run this selection in its own process, or restart the "
                  "daemon with that root.", file=sys.stderr)
            return 2
        if args.negative or args.prove_failure or args.jobs > 1:
            print("check.py: --via-daemon runs the normal phase on a warm page. A control, an "
                  "inversion and a shard count each need their own world, so they are run in "
                  "their own process.", file=sys.stderr)
            return 2
        return call_daemon(args)
    if args.jobs < 1:
        print("check.py: --jobs %d would run no worker, so nothing would be measured."
              % args.jobs, file=sys.stderr)
        return 2
    if args.jobs > 1 and (args.negative or args.prove_failure):
        # A gate scores an exact set of labels against an exact world. Sharding does not change
        # which labels a check records, but it does change the machine every duration inside them
        # was read on, and a control that fires because four browsers were competing is a control
        # that proved nothing about the world it claims to be testing.
        print("check.py: --jobs is refused with --negative and --prove-failure. A control has to "
              "be scored on the machine its expectations were measured on; run those serially.",
              file=sys.stderr)
        return 2
    if args.negative and args.negative not in CONTROLS:
        near = ", ".join(sorted(CONTROLS))
        print("check.py: no negative control named %r. Known: %s" % (args.negative, near),
              file=sys.stderr)
        return 2

    try:
        selected, skipped = select(args.only)
    except UnknownCheck as error:
        print("check.py: %s" % error, file=sys.stderr)
        return 2
    if not selected:
        print("check.py: the selection is empty, so nothing would be measured.", file=sys.stderr)
        return 2

    # A REGISTRY CONTROL, BEFORE ANY SERVER OR BROWSER. Rule 16's subject is `audit()` itself, so
    # there is no world to build and nothing for a page to do; `gate_milestone_unchecked` scores
    # it through the same `score()` every other control goes through.
    if args.negative == Control.MILESTONE_UNCHECKED:
        print("check.py  %s  (no browser: this control's subject is the registry)"
              % datetime.datetime.now().astimezone().isoformat(timespec="seconds"))
        return gate_milestone_unchecked(CONTROLS[args.negative],
                                        tuple(c.name for c in selected))

    # AND A PARSER CONTROL, for the same reason: `_doc_table_rows`' subject is a block of text, so
    # there is no world to build and nothing for a page to do.
    if args.negative == Control.DOC_ROW_DROPPED:
        print("check.py  %s  (no browser: this control's subject is a doc page's own table)"
              % datetime.datetime.now().astimezone().isoformat(timespec="seconds"))
        return gate_doc_row_dropped(CONTROLS[args.negative],
                                    tuple(c.name for c in selected))

    out = pathlib.Path(args.out) if args.out else pathlib.Path(
        "/tmp/webos-check") / datetime.datetime.now().strftime("%Y-%m-%dT%H-%M-%S")
    mode = (MODE_NEGATIVE + " " + args.negative if args.negative
            else args.prove_failure or MODE_NORMAL)
    # In the mode itself, not only in the phase banner: the trailer and the artifact prefix are
    # what a later reader has, and "normal" over a four-way run names the wrong thing.
    if args.jobs > 1:
        mode = "%s jobs=%d" % (mode, args.jobs)
    report = Report(out=out, mode=mode)

    _install_signal_handlers()
    header = _header_printer(report, len(selected))
    try:
        plan, refusal = phases(args, selected)
    except ServeError as error:
        header("Chrome not started")
        print("  gate: the fixture could not build its broken world: %s" % error)
        print("--negative %s: the control has not been shown to break anything." % args.negative)
        return 4
    if refusal is not None:
        return refusal

    cleanup = [path for phase in plan for path in phase.cleanup]
    gated = ""
    runs: List[PhaseRun] = []
    try:
        for phase in plan:
            try:
                runs.append(run_phase(phase, report, header) if args.jobs <= 1
                            else run_phase_jobs(phase, report, header, jobs=args.jobs))
            except ServeError as error:
                header("Chrome not started")
                print("  gate: %s" % error)
                if args.negative:
                    gated = "gate %s" % (error.reason or "unnamed")
                    break
                print("nothing was measured, so the absence of failure means nothing.")
                return 3
            except CDPError as error:
                header("Chrome not started")
                print("  gate: Chrome could not be driven: %s" % error)
                print("nothing was measured, so the absence of failure means nothing.")
                return 3
    finally:
        for path in cleanup:
            shutil.rmtree(str(path), ignore_errors=True)

    # Every registered check gets a line in every report, with a reason when it did not run, so
    # a non-run is never inferred from a gap.
    for candidate in skipped:
        report.add(Result(check=candidate, outcome=Outcome.SKIP,
                          reason="%s (--only %s)" % (NOT_SELECTED, " ".join(args.only))))

    if args.negative:
        report.trailer()
        return gate_negative(CONTROLS[args.negative], runs[0] if runs else None, report, gated,
                             tuple(c.name for c in selected))

    if args.prove_failure:
        report.trailer()
        code = 0
        for run in runs:
            outcome = (gate_invert(run, report) if run.phase.mode == MODE_INVERT
                       else gate_no_isolation(run, report))
            code = code or outcome
            if run.phase.mode == MODE_INVERT:
                code = code or _gate_reporting_path(run, report)
        return code

    return report.finish()


#: The terminal widget's own text, which is what a reader sees. One expression, used by every
#: command below, so "what the shell printed" has one definition.
M15_SCREEN = "(document.querySelector('.terminal') || {}).textContent || ''"

#: A command's output is read until THE PROMPT COMES BACK, not for a fixed time: a command that
#: takes longer than a guess would have its output read as the next command's. `bench/m14-shell/
#: coreutils.py`'s own condition, and the `len(out) > len(cmd)` half matters — the echoed command
#: is already on screen before anything has run.
_M15_PROMPT = re.compile(r"\$ $|\$\s*$")


#: How much of the screen BEFORE a command is kept, to re-find where that command's output starts.
#: `src/wm/terminal.mjs` is a 400-line ring (`MAX_LINES`) and `splice(0, ...)` drops lines off the
#: FRONT, so a character OFFSET into the pre-command screen is stale the moment the ring laps — it
#: then points past the start of the new output and the slice silently loses the beginning of it.
#: The TAIL is what survives, because the ring only ever drops from the other end.
#:
#: `check_landing` types one `man` per installed page into ONE terminal, and `wc -l src/doc/*.txt`
#: totals 1,234 lines over 28 pages against a 400-line ring. 240 characters is three or four lines
#: of a page's own prose, which no two pages share.
#:
#: What is established, and what is not. The ring and the splice are read off
#: `src/wm/terminal.mjs:10` and `:122`. The tail-anchored read is verified against a simulated
#: lapping ring in both directions and on the `None` path. **The 28-page loop has NOT been driven
#: through a real terminal**, so "the old offset would have lost rows from page nine on" is an
#: inference from the code and not a measurement.
#:
#: And one measurement contradicts it. The session that owns `src/doc/strace.txt` reports that at
#: 429 total doc lines the clause lost exactly three rows and at 426 it lost none — a one-line-in,
#: one-row-out ratio. A ring lap does not produce that: at 426 the front has already dropped 26
#: lines and the stale offset should have been losing rows there too. A fixed rendered viewport
#: would produce it, and that is ruled out — `M15_SCREEN` reads the whole element's `textContent`,
#: so there is no window smaller than the ring. So there is a second effect in this region that is
#: not identified, and the four-page and 28-page failures may not be the same one. Do not cite this
#: anchor as the explanation for a lost row without re-measuring.
#:
#: The constraint on any explanation, from the same report: the failing run echoed `ofRows: 32`
#: against 29 found, the three missing rows were contiguous and at the START of that page's block,
#: and `printed` held only the page's LAST paragraph. If `printed` was the tail, the slice lost most
#: of a page and not three lines — the three rows are the visible edge of a much larger slice error,
#: and the rest of the block survived by luck. So an account that explains "three" is wrong by
#: construction. Explain the tail.
_M15_ANCHOR = 240


def _m15_since(before: str, screen: str) -> Optional[str]:
    """What `screen` gained after `before`, located by `before`'s own TAIL rather than its length.

    `None` when the anchor is gone, which is a ring that lapped the WHOLE previous screen inside one
    command: the caller must then say so, because a slice this cannot place is indistinguishable
    from a command that printed less than it did.
    """
    if screen.startswith(before):
        return screen[len(before):]
    anchor = before[-_M15_ANCHOR:]
    if not anchor:
        return screen
    at = screen.rfind(anchor)
    if at < 0:
        return None
    return screen[at + len(anchor):]


def _m15_type(env: Env, cmd: str, timeout: float = 25.0, *, until: str = "") -> str:
    """Type one command at the real prompt and return what the shell printed for it.

    `until` IS A SECOND CONDITION AND ITS ABSENCE IS THE OFF SWITCH, because the prompt rule above
    races a command whose output the shell does not wait for. MEASURED on the landing desktop:
    `cat /proc/mounts` came back as `cat /proc/mounts\\n~$ ` — the echo and a fresh prompt with no
    table between them — and the six mount rows arrived about 250 ms later, so a caller that must
    PARSE the output names a string it has to see first. The prompt still has to come back either
    way; this only stops the loop accepting the prompt alone.

    THE OUTPUT IS ANCHORED AND NOT OFFSET (`_m15_since`), because the widget is a ring that drops
    lines off the front.
    """
    before = env.page.evaluate(M15_SCREEN) or ""
    env.page.type_keys(cmd + "\n")
    deadline = time.monotonic() + timeout
    out = ""
    while True:
        screen = env.page.evaluate(M15_SCREEN) or ""
        fresh = _m15_since(before, screen)
        if fresh is None:
            # UNMEASURABLE AND NOT A SHORT READ. One command printed more than the whole 400-line
            # ring, so what is on screen cannot be told from what was already there.
            env.unmeasurable(
                "%r printed past src/wm/terminal.mjs's whole scrollback ring (`MAX_LINES`), so the "
                "screen no longer carries the %d characters this read was anchored to and the "
                "command's own output cannot be told from what preceded it"
                % (cmd, min(len(before), _M15_ANCHOR)))
        out = fresh
        if (_M15_PROMPT.search(out) and len(out.strip()) > len(cmd)
                and (not until or until in out)):
            return out
        if time.monotonic() >= deadline:
            # NAMED, never silently returned as empty: "the prompt never came back" and "the
            # command printed nothing" are different facts about this shell.
            return out + "\n[no prompt%s within %.0fs]" % (
                (" and no %r" % until) if until else "", timeout)
        time.sleep(0.12)


def _page_blame(got: Dict[str, Any]) -> str:
    """The kernel's own complaints, appended to a reason that cannot name them itself.

    A PAGE THAT CANNOT MEASURE NAMES THE WAIT; THE KERNEL NAMES THE CAUSE, and the two are
    different sentences. `spawnProgram` (www/pagekernel.mjs) reports a missing `ready` as the kinds
    the kernel had posted — so a process that FAULTED during its own init reads as "timed out
    waiting for ready" for the NEXT thing, while the faulting process's stack sits in
    `globalThis.M16.faults` where `READ_M16` already collects it. One such BROKEN run cost a full
    diagnosis session for exactly that reason: a swallowed failure is a defect (CLAUDE.md, harness
    honesty), and this is the swallow.

    SHOWN CAPABLE OF FIRING, and the staging is one line: `if (typeof document === "undefined")
    throw new Error("...")` at the top of src/bin/top.mjs faults pid 4 during its own init and
    nothing else. The GATE is load-bearing — www/m16.html imports that module for
    `TOP_METRICS`, so an unconditional throw breaks the PAGE and never reaches a process.
    """
    parts = []
    if got.get("faults"):
        parts.append("kernel faults: %s" % "; ".join(str(f) for f in got["faults"]))
    if got.get("errors"):
        parts.append("kernel errors: %s" % "; ".join(str(e) for e in got["errors"]))
    return (" " + " ".join(parts)) if parts else ""


# landing. THE PRODUCT, at the bare URL: www/index.html's preflight and then the desktop.

#: THE BARE URL, AND THAT IS THE WHOLE POINT. No query string, because the page at the obvious URL
#: is the product (constraint 283) and because this page reads no parameter at all — there is no
#: `?proofs=1` here, and `and ?proofs=1 is not a mode it has` is the clause that asserts it.
LANDING_DOCUMENT = "/www/index.html"

LANDING_READY = ("(() => { const I = globalThis.INDEX || {}; const s = I.state; "
                 "return (s === 'done' || s === 'aborted' || s === 'error') ? 1 : 0 })()")


#: One documented row of a doc file's two-column table: two spaces of indent, the label, two or
#: more spaces, and what it does. The shape is the file's own, so a doc that stops using it parses
#: to nothing and `_landing_docs` REFUSES rather than asserting about an empty set.
#:
#: THE SEPARATOR IS THE WHOLE INVARIANT. The label is `\S.*?` — non-greedy and bounded by nothing —
#: so its LENGTH decides nothing and a 15-character label matches as happily as a 3-character one.
#: What decides is `\s{2,}`: one space between label and gloss and the row is not a row.
_DOC_KEY_ROW = re.compile(r"^  (\S.*?)\s{2,}(\S.*)$")

#: A line that OPENS like a two-column row: the label starts at column 2. A gloss wrapped onto a
#: second line is indented past its label and is deliberately not one of these, which is what makes
#: the pair in `_doc_table_rows` a count of DROPPED rows rather than a count of wrapping.
#:
#: THE LABEL'S SHAPE IS NOT TESTED, AND THAT IS THE WHOLE DIFFERENCE between this and the
#: chord-shaped predicate it supersedes — `^  (ctrl|alt|shift|F\d|esc|tab|enter)[-+\w]*\s`, which
#: read a malformed row as prose unless its label was a key chord. Measured over the 38 pages
#: installed when this predicate replaced the chord-shaped one, and left at those figures because
#: it is a comparison between two predicates over one tree rather than a count of the tree now:
#: 214 rows below a delimiter, of which that predicate matches 24 — the key tables of
#: `editor`, `files`, `sh`, `top`, `winopen` and `strace` — and none of the 127 rows on the 34 pages
#: whose first delimiter is `OPTIONS`, whose labels are flags (`-r`, `-n COUNT`, `--`,
#: `copy FILE...`). A single space on any of those would have been dropped exactly as
#: `editor.txt`'s `ctrl-shift-S` was, which is the defect surviving inside the half of the format
#: it was closed for. `--negative doc-row-dropped` is an OPTION row for that reason.
#:
#: THE INDENTED NON-ROW IS THE PRICE, AND THE BLOCK'S START IS WHAT PAYS IT. A `SYNOPSIS` line is
#: indented two spaces and is legitimately not a row (`  man -k KEYWORD...` has one space, by the
#: same predicate `_DOC_KEY_ROW` reads rows with). Measured on this tree: `SYNOPSIS` is on 34 of
#: the 38 pages and sits ABOVE the first delimiter on all 34, so every one of them is outside the
#: harvested block; the four without it — `editor`, `files`, `top`, `strace` — carry none at all.
#:
#: THE FALSE-POSITIVE COUNT IS NOT ZERO AND AN EARLIER FORM OF THIS COMMENT SAID IT WAS. Below a
#: delimiter there are 251 indented lines and 214 parsed rows, so 37 are admitted here and declined
#: by `_DOC_KEY_ROW`. All 37 are in `src/doc/strace.txt`, which indents its post-table prose two
#: spaces where the other 37 pages put it at column 0. The two causes are not split here because
#: they are not separable by shape — see `_doc_table_rows`' refusal, which names both and counts
#: neither. The refusal NAMES the line, which is a loud false alarm a reader
#: resolves in one look — and the alternative is the silent drop this exists to end, which is the
#: shape it had: 32 rows asserted over a page documenting 69. An exemption would be a hole shaped
#: like the defect.
_DOC_ROW_OPENER = re.compile(r"^  \S")

#: The headings a two-column block opens on. `KEYS` for a program whose table is keys, `OPTIONS` for
#: one whose table is flags: most of this tree's programs are prompt tools, and a flag table headed
#: `KEYS` would be wrong for the reader the page is written for.
_DOC_TABLE_HEADINGS = ("KEYS", "OPTIONS")


def _doc_table_block(text: str) -> Optional[Tuple[str, int]]:
    """A page's two-column block and the file line its first line is, or None when it has neither
    heading.

    THE BLOCK RUNS TO END OF FILE and not to the next heading, which is the property `_landing_docs`
    is built on: a second two-column table below the first — `files`' pointer gestures are one — is
    covered without this parser learning what a heading is. A table ABOVE the heading is outside it
    and is asserted by nothing, which is why `src/doc/top.txt`'s column table is invisible here.

    THE EARLIER OF THE TWO HEADINGS, so a page carrying both is read from the first and neither
    table is dropped. Pages carrying both are what make `min` load-bearing rather than a
    precaution: `max` would drop whichever table comes first. The set is not listed here because it
    grows with every page documenting flags and keys, and a list that rots argues for `max` by
    looking complete — `[p.stem for p in pathlib.Path("src/doc").glob("*.txt")
    if sum(1 for h in _DOC_TABLE_HEADINGS if "\\n%s\\n" % h in p.read_text()) > 1]` names them.
    """
    cuts = [(text.index(mark), len(mark))
            for mark in ["\n%s\n" % head for head in _DOC_TABLE_HEADINGS] if mark in text]
    if not cuts:
        return None
    start, width = min(cuts)
    cut = start + width
    return text[cut:], text[:cut].count("\n") + 1


def _doc_table_rows(block: str, first: int, path: str) -> List[Any]:
    """Every matched row of `block`, REFUSING when the predicate skipped a line that opens like one.

    A ROW THE PARSER SKIPS IS INDISTINGUISHABLE FROM A ROW NOBODY WROTE, and that is the defect this
    guard exists for: `src/doc/editor.txt` documented `ctrl-shift-S` with ONE space before its
    gloss, so the page documented 14 keys and this harness asserted 13 — measured, and silent,
    because the only guard was `if not keys`, which tests for ZERO rows. One dropped row out of
    fourteen raised nothing, and adding the missing space without this guard would leave the next
    single-space row just as quiet.

    THE REFUSAL NAMES THE LINE, because "this page has a row the parser cannot read" is only
    actionable with the row in hand. `Unmeasurable` and not a failed expectation: this runs in the
    expectation-DERIVATION pass, which holds no `Env` and can post no clause, and every sibling
    refusal here is already an `Unmeasurable` for the same reason — a clause quietly scoped to the
    rows that parsed is a clause about whatever happened to parse.
    """
    rows: List[Any] = []
    dropped: List[Tuple[int, str]] = []
    for offset, line in enumerate(block.splitlines()):
        if not _DOC_ROW_OPENER.match(line):
            continue
        row = _DOC_KEY_ROW.match(line)
        if row is None:
            dropped.append((first + offset, line))
            continue
        rows.append(row)
    if dropped:
        # TWO CAUSES, AND THE MESSAGE NAMES BOTH WITHOUT COUNTING THEM. An earlier form blamed the
        # separator alone, which sent a reader looking for a missing space on lines that had none
        # to add. The form after it tried to count the two classes and got the split backwards:
        # `^  \S+ \S` matches `  Amber: the process is INSIDE...` as readily as a real one-space
        # row, because a prose line's first word IS a `\S+` followed by one space.
        #
        # The two are not separable by shape. Inserting a second space after the first token turns
        # EITHER into a valid row — label `Amber:`, gloss `the process is...` parses — so the only
        # thing telling a dropped row from dropped prose is what the author meant. A classifier
        # here would be a guess reported as a count, which is worse than the line itself.
        raise Unmeasurable(
            "%s opens %d line(s) indented two spaces below its delimiter that `_DOC_KEY_ROW` does "
            "not match, so the expectation below would carry %d rows over a page that documents "
            "%d. Either a label is one space from its gloss where two or more are the invariant, "
            "or prose is indented two spaces where it belongs at column 0 — the block runs to end "
            "of file, so both land here and the lines below say which. %s"
            % (path, len(dropped), len(rows), len(rows) + len(dropped),
               "; ".join("line %d: %r" % (at, line) for at, line in dropped[:4])))
    return rows


#: THE PAGE `--negative doc-row-dropped` RUNS `_doc_table_rows` OVER, committed as data rather than
#: as a file in `src/doc/`, because a page in there would be a page the suite also installs and
#: assert about. The defect is `src/doc/editor.txt`'s, in the half of the format the chord-shaped
#: predicate could not see: an OPTION row whose label is `-n COUNT` and whose gloss is one space
#: away. The `SYNOPSIS` line above the heading is here on purpose too — two spaces of indent and
#: NOT a row — so the control also shows the opener does not reach past the delimiter.
DOC_ROW_FIXTURE = """fixture -- a page whose table carries one row that cannot be read.

SYNOPSIS

  fixture -n COUNT [FILE...]

OPTIONS

  -n COUNT  stop after COUNT lines
  -r COUNT the same, from the end
  --  end the options, so a FILE beginning with a dash is a FILE

The last line of this fixture is its sentinel and is deliberately long and distinctive.
"""

#: WHICH LINE THE CONTROL REQUIRES NAMED, and it is one of the two single-space rows above. A gate
#: that only required "it refused" would be satisfied by a refusal about the other row, or about the
#: `SYNOPSIS`, or about no row at all.
DOC_ROW_FIXTURE_DROPPED = "  -r COUNT the same, from the end"


_STATUS_PROBE = Check(name="status-probe", func=lambda env: None, milestone="-", controls=(),
                      labels=("-",), min_expectations=1,
                      requires_isolation=False, no_invert_reason="",
                      note="", control_address="", root=Root.WWW, document="/",
                      invert_query=(),
                      ready_expr="true", ready_what="-", ready_timeout=1.0,
                      refusal_expr="", refusal_want="")


def _gate_reporting_path(run: PhaseRun, report: Report) -> int:
    """Gate I5: a FAIL must reach a non-zero exit code.

    Nothing calls Report.finish in --prove-failure mode, so the failure-to-exit-code mapping -
    the one path the mode exists to exercise - is never run by it.

    Asked of a CONSTRUCTED tally, not only of the phase that ran. The invert phase produces no
    FAIL at all: gates I3 and I4 return before this one if it does, so `counts[Outcome.FAIL]`
    is never on the measured path and deleting it from status()'s sum left a red suite exiting 0
    in normal mode while --prove-failure still printed I5 holding, on the strength of
    counts[Outcome.INVERTED] alone. A one-FAIL tally is the honest instrument because FAIL is the
    outcome a normal run reports and the inverted phase structurally cannot: I5 is a claim about
    status(), so status() is what it has to interrogate. The phase's own tally is checked too -
    an inversion that could not reach the exit code is just as dead.
    """
    asked = [
        ("this phase", status(run.results, run.witness_failures,
                              report.console_failures(run.results))),
        ("a tally of one FAIL and nothing else",
         status([Result(check=_STATUS_PROBE, outcome=Outcome.FAIL, count=1)], [], [])),
    ]
    for label, (code, message) in asked:
        if code == 0:
            print("  gate I5: the reporting path maps %s to exit 0 (%s). A failure cannot reach "
                  "the exit code." % (label, message))
            return 4
        # Printed on success too: a gate that is silent when it holds is a gate nobody can see run.
        print("  gate I5: the reporting path maps %s to exit %d (%s), so these failures would "
              "reach the exit code." % (label, code, message))
    return 0


#: This list is the run order. `registered()` returns definition order, so the order of the
#: names below is the order the suite runs in: moving one moves it in the report and in
#: --prove-failure.
#:
#: They sit at the BOTTOM because every module does `from check import ...`. By the time the first
#: one is read this file has finished defining everything, so the partially-initialised module
#: they import back already carries every name they ask for. Imported higher up, the cycle would
#: be real.
#:
#: Under `python3 scripts/check.py` this file is `__main__`, so `import check` would find no
#: entry in sys.modules and parse this file a second time - a second registry, a second set of 38
#: checks, and the ones `main()` runs would be the copy's. The alias is what makes `check` and
#: `__main__` one module; audit() rule 1 is what catches a module left out of the list.
sys.modules.setdefault("check", sys.modules[__name__])

from checks import (  # noqa: E402,F401  - imported for the registration side effect
    boot, syscall, m1, m2, m3, m4, m4b, m5, m4a, m7, m8, m9, m10, m11, m12, m6, m13, m14, m15,
    m16, m17, landing, m18, m19, m19a, m20, m21, m22, m23, m24, m27, m25, upload, m29, m32, m33,
    m37, m36, m38,
)

if __name__ == "__main__":
    raise SystemExit(main())
