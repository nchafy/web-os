#!/usr/bin/env python3
"""THE ASSEMBLED PRODUCT, BOOTED — is the root the operating system, and is it the ONLY thing
there?

    python3 bench/m30-endpoint/probe.py                     # exit 0 when every clause holds
    python3 bench/m30-endpoint/probe.py --control omit-providers
    python3 bench/m30-endpoint/probe.py --prove-failure     # every control, each scored
    python3 bench/m30-endpoint/probe.py --headed            # watch it

Clause and control COUNTS are not written here; the run prints both.

IT BOOTS A DIRECTORY AND NOT THE REPOSITORY. `scripts/publish.py` SELECTS files, and a selection's
failure mode is missing something the running system fetches. A static import scan from
`www/index.html` reaches `www/` and `src/` and stops; the kernel also fetches every `path:` row of
`USR_ENTRIES`, `ETC_ENTRIES` and `BENCH_ENTRIES` by URL at run time (`urlFor`,
src/kernel/providers.mjs), and FOUR of those rows are under `bench/`. A manifest without them still
BOOTS — `src/kernel/kernel.mjs` records `/bench not mounted` and carries on — so the symptom is a
desktop that looks right with one mount missing from `ls /`. `scripts/publish.py --omit providers`
is that world and `theKernelMountedEveryTreeItAdds` is the one clause that sees it.

`settle`, `focus_prompt`, `typed`, `SURFACE`, `ICON_NAMES`, `VIEW_W` and `VIEW_H` come from
`bench/m26-desktop/probe.py` (`typed` carries that file's `SCREEN` and `click`), so the viewport,
the prompt route and the read-backs have one definition. Its `serve_repo` could not: that binds
`functools.partial(Patched, directory=str(REPO))` and the subject here is a different directory.
`serve_dir` below is the same three lines over the same `serve_mod.Handler`, so COOP/COEP and the
realm's CSP still have one definition (`scripts/serve.py`).

THE MOUNT-TABLE PARSE IS THE `landing` CHECK'S OWN. `_landing_mount_paths` is imported rather than
rewritten: it locates a row's path RELATIVE TO ITS `dev=` field, because this shell prints its next
prompt before `cat` flushes and a fixed-column parse drops `/proc` — the one mount whose absence
would read as a kernel defect.

IT GATES M6'S POLICY, THE HALF THAT DOES NOT TRAVEL IN THE FILES. `src/libos/lockdown.mjs` strips a
process realm's bindings and ships with `src/`; the realm's Content-Security-Policy is a RESPONSE
HEADER, so it exists only where a server sends it. It was sent by `scripts/serve.py` and nothing
else, so every deployed process realm's module loader was unbounded — `eval`, `new Function`,
computed `import(expr)` — while every registered check served `serve.py` and stayed green. Four
clauses in two pairs, because the file and the wire are two artifacts and "it is there" and "it is
only there" are two facts: `theHeadersFileCarriesTheProcessRealmPolicy`,
`theHeadersPolicyIsScopedToTheRealmAlone`, `theProcessRealmPolicyIsOnTheWire`,
`nothingOutsideTheRealmCarriesThePolicy`.

IT GATES THE BUILD MANIFEST, AND THE DIGESTS ARE TAKEN OFF THE WIRE. A deploy is not atomic across
objects and a boot reads dozens, so one load can be served two builds at once (358); `build.json`
is the per-object check that detects it (359). `scripts/publish.py` already compared its own output
against the plan, so a disk comparison here would re-assert that — what this file can add is what a
reader actually receives. The acceptance test is the PRODUCT'S OWN `parseBuildManifest`, evaluated
in the page: a Python implementation of the format would be a second renderer of it.

THE CONTROLS AND WHAT EACH MOVES ARE DECLARED IN `MOVES`, below, not in this docstring.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request

HERE = pathlib.Path(__file__).resolve()
REPO = HERE.parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import cdp  # noqa: E402
import publish as publish_mod  # noqa: E402  (scripts/publish.py — the subject)
import serve as serve_mod  # noqa: E402
# `PROCESS_REALM_SCRIPT` is IMPORTED and not respelled: `scripts/check.py:441` names it so that
# its own wire gate and `check_m6` cannot disagree about which response M6's policy has to be on,
# and a third spelling here would be a third thing to go wrong on its own.
from check import PROCESS_REALM_SCRIPT  # noqa: E402
# `_landing_mount_paths` moved with the check bodies when they were split into
# `scripts/checks/`, one module per check, and this import was left naming the old home --
# so the whole probe died at import with an ImportError and measured nothing.
from checks.landing import _landing_mount_paths  # noqa: E402


def _m26():
    """`bench/m26-desktop/probe.py`, loaded BY PATH.

    BY PATH AND NOT BY `sys.path`, because this file is also called `probe.py`: a plain
    `import probe` resolves by search order, and the order depends on which directory the
    interpreter put first. An explicit spec cannot pick the wrong one.
    """
    import importlib.util

    path = REPO / "bench" / "m26-desktop" / "probe.py"
    spec = importlib.util.spec_from_file_location("m26_desktop_probe", path)
    if spec is None or spec.loader is None:
        raise SystemExit("bench/m30-endpoint/probe.py: cannot load %s" % path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_M26 = _m26()
ICON_NAMES = _M26.ICON_NAMES
SURFACE = _M26.SURFACE
VIEW_W = _M26.VIEW_W
VIEW_H = _M26.VIEW_H
focus_prompt = _M26.focus_prompt
settle = _M26.settle
typed = _M26.typed

#: WHERE EACH WORLD IS ASSEMBLED. Under `build/`, which `.gitignore` already ignores, and one
#: directory per world so a control run and the product run cannot be the same bytes. NOT under
#: `/tmp`: a directory a reader can look at afterwards is worth more than one that vanishes, and
#: `publish.py` replaces its output rather than merging into it.
OUT_ROOT = REPO / "build" / "publish-probe"

#: Paths that MUST NOT be fetchable from the product root. Each is a real file or directory of this
#: repository, so a 200 here means the publish directory is the repository (the design this
#: rejected) rather than the OS.
#:
#: `/bench/` IS DELIBERATELY NOT IN THIS LIST, and that is a finding rather than an omission.
#: `BENCH_ENTRIES` mounts four `bench/*/program.mjs` files INTO the OS at the product URL, so the
#: directory exists in the publish tree and `scripts/serve.py` lists it. What is assertable is that
#: nothing ELSE under it is published — `noBenchFileOutsideTheMountedRowsIsPublished` — plus the
#: 404 on a bench file that is not a mounted row, which is the row below.
MUST_404 = (
    "/docs/",
    "/docs/CONSTRAINTS.md",
    "/CLAUDE.md",
    "/MILESTONES.md",
    "/README.md",
    "/PLAN.md",
    "/mockups/",
    "/mockups/milestones.html",
    "/scripts/",
    "/scripts/check.py",
    "/bench/m26-desktop/probe.py",
    "/www/index.html",
    "/wrangler.toml",
    "/.gitignore",
    # edit mode's ENDPOINT, which the product MUST NOT answer on. `scripts/serve.py` answers `GET`
    # here with a capability document and `PUT` by writing the file, and that script is a LOCAL
    # development server which this tree never publishes. Measured against the real origin
    # 2026-12-17: `GET https://nickchafy.com/edit/` answered 404 with an empty body.
    serve_mod.EDIT_PREFIX,
    # The host mount's endpoint, which the product must not answer on either. `scripts/serve.py`
    # answers it only under `--host-dir`, and that script is a local development server this tree
    # never publishes.
    serve_mod.HOST_PREFIX,
)

#: The 404 rows grouped by the clause each belongs to, because "something 404'd" is not a finding.
FOUR_OH_FOUR_GROUPS = {
    "theDocsTreeIsNotPublished": ("/docs/", "/docs/CONSTRAINTS.md"),
    "theRepoMarkdownIsNotPublished": ("/CLAUDE.md", "/MILESTONES.md", "/README.md", "/PLAN.md"),
    "theMockupsAndScriptsAreNotPublished": (
        "/mockups/", "/mockups/milestones.html", "/scripts/", "/scripts/check.py"),
    "noBenchHarnessIsPublished": ("/bench/m26-desktop/probe.py",),
    "thePageHasOneAddressAndItIsTheRoot": ("/www/index.html",),
    # The host reads `wrangler.toml` out of the REPOSITORY, never out of the output directory, so a
    # copy at the publish root would be a fetchable config file serving nothing. `.gitignore` is in
    # the same clause for the same reason: both are repository tooling, and the product has neither.
    "noRepositoryToolingConfigIsPublished": ("/wrangler.toml", "/.gitignore"),
    # its own clause, because it is the only row here whose presence would be a WRITE endpoint
    # rather than a readable file. Grouped with the markdown it would read as one more fetchable
    # document; alone, a red here says the deployed site accepts writes.
    "noEditEndpointIsPublished": (serve_mod.EDIT_PREFIX,),
    # Its own clause for `noEditEndpointIsPublished`'s reason, and a sharper one: a published
    # host mount would be a write endpoint into a directory on whatever machine served it.
    "noHostMountIsPublished": (serve_mod.HOST_PREFIX,),
}

#: Responses that MUST NOT carry the process realm's policy, and `/src/kernel/kernel.mjs` is the
#: reason this is a clause rather than a remark. The policy's `connect-src 'none'` would stop the
#: kernel fetching a provider, so a rule wide enough to reach the kernel's own worker script breaks
#: `/usr` at boot; on the document it would stop the page loading at all. The product root and a
#: userland module are here too, so the reading is not one file's accident.
POLICY_FREE = ("/", "/src/kernel/kernel.mjs", "/src/abi.mjs", "/www/shell.mjs")

#: THE ANCHOR THE `panel-shown` CONTROL REWRITES, in the assembled copy of the page. Its absence is
#: a STALE RIG and not a passing control.
PANEL_RULE = "body.live #diag:not([open]) { display: none; }"
PANEL_RULE_SHOWN = "body.live #diag { display: block; }"

#: THE PUBLISHED FILE `--control stale-digest` REWRITES, after the manifest has been written over
#: it. It must be a file NO BOOT READS: the kernel refuses a provider row whose digest disagrees
#: (ESTALE, src/kernel/providerfs.mjs) and a rewritten module breaks the link, either of which takes
#: the desktop down and makes the control every clause wide instead of one. `assemble` checks it
#: against the run's own report, so wiring this path into a mount makes the rig complain.
STALE_TARGET = "src/share/packages/hello.control"

#: A MANIFEST KEY NOTHING SERVES, for `--control manifest-row-extra`. Checked absent from the
#: assembled tree before it is added, so the control cannot be satisfied by a file that exists.
ABSENT_KEY = "src/no-such-object.mjs"

#: A well-formed digest naming nothing. 64 hex, so `parseBuildManifest` still accepts the document
#: and the controls that add a row stay one clause wide.
FAKE_DIGEST = "ab" * 32

#: Bytes that are neither JSON nor a manifest, for `--control manifest-malformed`.
NOT_A_MANIFEST = "{ not a build manifest\n"

#: The build.json worlds, each an edit to the manifest itself rather than to the tree it describes.
MANIFEST_CONTROLS = (
    "manifest-row-missing", "manifest-row-extra", "manifest-self-row", "manifest-malformed",
    "build-id-unsorted")

#: WHAT EACH CONTROL MUST MOVE, as a NAMED subset. A control satisfied by any failure verifies
#: nothing (CLAUDE.md), so `--prove-failure` scores each world against exactly this.
MOVES = {
    # The manifest with the operating system taken out. The page's own preflight still passes —
    # every capability is the browser's — and then `/www/shell.mjs` cannot resolve
    # `/src/wm/winhost.mjs`, so `live()` throws, `state` is 'error' and the catch REOPENS the
    # panel. Six clauses, and the five that are about the OS are unmeasurable by construction once
    # there is no kernel: declared, not tolerated.
    # `theProcessRealmPolicyIsOnTheWire` IS NOT IN THIS SET, AND IT WAS PUT HERE AND TAKEN BACK OUT
    # BY RUNNING THE CONTROL. `src/libos/process.mjs` and `src/libos/syscall.mjs` are PROVIDER
    # MANIFEST ROWS (`src/kernel/providerfs.mjs:36-37`, mounted as `/usr/lib/...`), so the process
    # realm's own script is published by the `providers` root and survives `--omit src`: measured
    # 200 with the policy on it in this world. Predicted red, observed green.
    "omit-src": {
        "theRootServedTheOs",
        "theDesktopDrewItsIconsAsPictures",
        "theFourIconsAreOnTheDesktop",
        "theKernelRaisedNoError",
        "theKernelMountedEveryTreeItAdds",
        "theDiagnosticsPanelIsNotVisible",
        # DECLARED BECAUSE THE BRANCH DECLARES IT, not because the storage flag is the subject here:
        # a page that never reached `live` has no kernel to have chosen a device, so the clause is
        # scored False by the unmeasurable branch. Its own control is `omit-buildconf`.
        "theBootedProductForgetsItsVolume",
    },
    # THE HEADLINE CONTROL. The four `bench/*/program.mjs` rows are the only run-time-only paths in
    # the manifest, and they are the ones a static scan cannot see. Omitting them must move EXACTLY
    # ONE clause: the desktop comes up, draws its icons, shows no error, and `ls /` is one mount
    # short. `noBenchFileOutsideTheMountedRowsIsPublished` is a SUBSET test on purpose, so it holds
    # over an empty bench tree and this control stays one clause wide.
    "omit-providers": {"theKernelMountedEveryTreeItAdds"},
    # THE STORAGE FLAG LEFT OUT OF THE BUNDLE: a deployed site that keeps every file a visitor
    # saves, with nothing raised and the desktop identical. TWO clauses, and they are a division
    # rather than one assertion twice — one reads the file the origin serves, the other reads the
    # device the KERNEL chose. Everything else must hold: this world boots, mounts and draws, which
    # is the whole reason the defect would ship. There is deliberately no control that flips the
    # flag's VALUE: `buildconf_text` is a constant, so a world with `false` in it is the same
    # measurement as a world without the file, reached by editing the generator instead of the gate.
    "omit-buildconf": {"thePublishedBuildIsToldToForgetItsVolume",
                       "theBootedProductForgetsItsVolume"},
    # The product still showing the panel: the assembled page's hide rule rewritten to show a
    # closed `<details>`. EXACTLY ONE clause, and `thePanelIsStillInTheDomAndReadable` must hold
    # beside it — which is what makes the two a division rather than one assertion twice.
    "panel-shown": {"theDiagnosticsPanelIsNotVisible"},
    # One repository tree copied into the assembled directory after it was assembled: the publish
    # root as a browsable repo, which is the design `scripts/publish.py`'s header rejects. TWO
    # clauses, because a leaked tree is two different failures — a path that answers 200 and prose
    # shipped as product.
    "leaks-docs": {"theDocsTreeIsNotPublished", "theRepoMarkdownIsNotPublished"},
    # THE SHIPPED DEFECT, EXACTLY. `_headers` carried the COOP/COEP pair and nothing else, so every
    # deployed process realm had an unbounded module loader while `scripts/serve.py` — which every
    # registered check serves — sent the policy and every clause stayed green. The realm rule
    # is cut out of the assembled file and EXACTLY ONE clause must move: the pair is still there,
    # the file
    # is still at the root, and the wire clauses still hold because `serve.py` does not read this
    # file. That last fact is why the file and the wire are two clauses and not one.
    "headers-without-csp": {"theHeadersFileCarriesTheProcessRealmPolicy"},
    # ...and the other way the same file can be wrong: the policy on `/*`. A CSP line is ADDED to
    # the broad rule and the realm rule is left intact, so the "it is there" clause
    # holds beside it — which is what makes "it is there" and "it is only there" a division rather
    # than one assertion twice. In the deployed origin this world stops the kernel fetching a
    # provider and stops the document loading; here it is a file read, so the control stays one
    # clause wide instead of taking the whole page down with it.
    "headers-csp-everywhere": {"theHeadersPolicyIsScopedToTheRealmAlone"},
    # THE WIRE HALF'S OWN CONTROL, and it is `scripts/serve.py --no-csp` applied to the assembled
    # directory — the switch that file already carries for M6. EXACTLY ONE clause, and
    # `nothingOutsideTheRealmCarriesThePolicy` must hold beside it: a world with no policy anywhere
    # satisfies "not outside the realm", so the two clauses are not the same reading.
    #
    # `nothingOutsideTheRealmCarriesThePolicy` HAS NO NARROW CONTROL OF ITS OWN ON THE WIRE, and
    # that is declared rather than quietly missing. Every response this origin serves is
    # load-bearing — the document, the kernel's worker script, the ABI — so a world that puts
    # the policy on one of them does not fail one clause, it fails the boot, which is the
    # clause's own
    # argument and a control satisfied by any failure verifies nothing. Its narrow control is
    # `headers-csp-everywhere`, on the artifact the deployed origin actually reads.
    "no-realm-csp": {"theProcessRealmPolicyIsOnTheWire"},
    # ...and the same file's third rule cut out: the manifest served from a cache. A stale manifest
    # describes a tree that has since been redeployed, so it mismatches every object and refuses
    # every mount — a total outage where the mixed read it catches is intermittent (359). ONE
    # clause, and the COOP/COEP and realm clauses hold beside it.
    "headers-without-nostore": {"theHeadersFileTellsTheOriginNotToCacheTheManifest"},
    # THE MEASURED FAILURE, AS A WORLD: one published byte rewritten AFTER the manifest was written
    # over it, so a row is genuinely stale rather than absent (358). ONE clause. `STALE_TARGET` is
    # a file no boot reads, for the reason given at that constant, and it is declared `patched` so
    # `theServedBytesAreTheRepoBytes` cannot be the clause that catches this.
    "stale-digest": {"everyManifestRowMatchesTheBytesServed"},
    # A published object with no row: unverifiable, and invisible to every other clause. ONE
    # clause, and the digest clause holds beside it — which is what makes the two directions of
    # coverage two readings rather than one.
    "manifest-row-missing": {"everyPublishedFileExceptTheManifestHasARow"},
    # ...and the other direction: a row describing nothing. The digest clause scores only rows that
    # came back 200, so it holds here and this stays ONE clause.
    "manifest-row-extra": {"everyManifestRowNamesAFileTheOriginServes"},
    # A row for the manifest itself. TWO clauses, declared rather than tolerated: the digest a self
    # row names is unsatisfiable by construction — writing it changes the bytes it describes — so
    # the world that has one necessarily fails the digest it names.
    "manifest-self-row": {"theManifestCarriesNoRowForItself",
                          "everyManifestRowMatchesTheBytesServed"},
    # The manifest unreadable. EVERY MANIFEST CLAUSE AND NOTHING ELSE — the set below is the count:
    # the desktop still boots, because an absent or malformed manifest leaves a boot UNVERIFIED and
    # must not refuse it (359) — which is why the boot clauses holding here is the informative half.
    "manifest-malformed": {
        "theBuildManifestIsServedAndTheProductsParserAcceptsIt",
        "everyManifestRowMatchesTheBytesServed",
        "everyManifestRowNamesAFileTheOriginServes",
        "everyPublishedFileExceptTheManifestHasARow",
        "theManifestCarriesNoRowForItself",
        "theBuildIdIsDerivedFromTheRowsItPublishes",
    },
    # `build_id` WITH ITS SORT REMOVED, which is the determinism failure as a world: the rows are
    # untouched and every digest still matches, so the only thing wrong is that the label no longer
    # identifies the listing. ONE clause. An order-dependent derivation would publish a different
    # id for two identical trees and nothing else here would notice.
    "build-id-unsorted": {"theBuildIdIsDerivedFromTheRowsItPublishes"},
}
ALL_CONTROLS = tuple(sorted(MOVES))

#: How long the assembled root gets to reach `phase: live`. The landing desktop stages seven
#: programs; `scripts/check.py`'s own landing check allows 240 s.
LIVE_S = 150.0

#: The panel, as a reader meets it and as a harness reads it. TWO readings in one evaluation,
#: because "hidden" and "gone" are the pair this milestone turns on: `display` and the box say
#: whether a reader can see it, `log`/`rows` say whether the harness still has its channel.
PANEL = r"""(() => {
  const diag = document.getElementById('diag')
  if (!diag) return { present: false }
  const r = diag.getBoundingClientRect()
  const log = document.getElementById('log')
  const checks = document.getElementById('checks')
  return {
    present: true,
    open: diag.open === true,
    display: getComputedStyle(diag).display,
    box: { w: Math.round(r.width), h: Math.round(r.height) },
    logChars: log ? log.textContent.length : 0,
    rows: checks ? checks.rows.length : 0,
    liveClass: document.body.classList.contains('live'),
  }
})()"""

#: ...and the same element after a harness asks for it. `.open = true` is the one lever, and it is
#: the lever the page's own error path already pulls (www/index.html's catch).
PANEL_REOPENED = r"""(() => {
  const diag = document.getElementById('diag')
  if (!diag) return { present: false }
  diag.open = true
  const r = diag.getBoundingClientRect()
  return { present: true, display: getComputedStyle(diag).display,
           box: { w: Math.round(r.width), h: Math.round(r.height) } }
})()"""

#: THE MANIFEST THROUGH THE PRODUCT'S OWN PARSER. `src/abi.mjs` holds the one definition of the
#: format (359) and this imports it as a NAMESPACE, so a missing export is reported rather than
#: thrown — `www/index.html`'s own reason. `cache: 'no-store'` is that page's option too. A Python
#: parse would be a second renderer of the format and would accept what the product refuses.
MANIFEST_PARSE = r"""(async () => {
  try {
    const abi = await import('/src/abi.mjs')
    if (typeof abi.BUILD_MANIFEST !== 'string' || typeof abi.parseBuildManifest !== 'function') {
      return { error: 'the /src/abi.mjs this origin served names no build manifest' }
    }
    const res = await fetch(abi.BUILD_MANIFEST, { cache: 'no-store' })
    const text = await res.text()
    const doc = abi.parseBuildManifest(text)
    return { at: abi.BUILD_MANIFEST, status: res.status, accepted: doc !== null,
             id: doc ? doc.id : null, rows: doc ? Object.keys(doc.files).length : 0,
             head: text.slice(0, 80) }
  } catch (e) {
    return { error: String((e && e.message) || e) }
  }
})()"""

STATE = ("(() => ({ phase: String((globalThis.INDEX||{}).phase||''),"
         " state: String((globalThis.INDEX||{}).state||''),"
         " ephemeral: (globalThis.INDEX||{}).ephemeral,"
         " store: String((((globalThis.INDEX||{}).seed)||{}).store||''),"
         " errors: ((globalThis.INDEX||{}).errors||[]).map(String) }))()")


def serve_dir(root: pathlib.Path, csp: bool = True) -> tuple[object, int]:
    """`root` with COOP/COEP and the process realm's CSP, on a port the OS picks.

    `csp=False` IS `scripts/serve.py --no-csp` AND NOT A SECOND MECHANISM: the same class
    attribute that flag sets, which is what makes `--control no-realm-csp` a world this project
    already ships a switch for rather than a mutation invented here.

    `serve_mod.Handler` SUBCLASSED RATHER THAN REIMPLEMENTED, for `bench/m26-desktop/probe.py`'s
    stated reason: the headers and the CSP have one definition and a second copy here is a world
    that differs from the product invisibly. It also answers genuine ranged GETs, which `/usr`'s
    provider mount refuses to proceed without.
    """
    import functools

    serve_mod.Handler.isolate = True
    serve_mod.Handler.csp = csp
    # EXPLICIT, BECAUSE THE DOCSTRING ABOVE CLAIMS IT. `ranges` is a class attribute whose default
    # is `True` and `scripts/serve.py --ignore-range` clears it, so the ranged-GET claim would
    # otherwise hold only by the default's grace — and a `Handler` left in that mode by another
    # probe in one process would silently serve this one a different world.
    serve_mod.Handler.ranges = True
    handler = functools.partial(serve_mod.Handler, directory=str(root))
    httpd = serve_mod.Server(("127.0.0.1", 0), handler)
    import threading

    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def status_of(port: int, path: str) -> int | str:
    """The HTTP status a bare GET gets, or the exception's name. Never raises."""
    try:
        with urllib.request.urlopen(
                "http://127.0.0.1:%d%s" % (port, path), timeout=10) as res:
            return res.status
    except urllib.error.HTTPError as err:
        return err.code
    except Exception as err:  # noqa: BLE001 - reported, never swallowed
        return type(err).__name__


def header_of(port: int, path: str, name: str) -> tuple[int | str, str | None]:
    """`(status, header value)` for a bare GET, with `None` for a header that was not sent.

    The STATUS IS RETURNED BESIDE THE VALUE because the two together are the fact, measured:
    `GET /src/libos/nosuchfile.mjs` against this publish directory answers **404 WITH the policy
    on it**, because `scripts/serve.py` resolves the realm prefix before it knows whether the file
    exists. So "the policy is on the realm's script" scored on the header alone is satisfied by a
    realm whose script is not published at all.
    """
    try:
        with urllib.request.urlopen(
                "http://127.0.0.1:%d%s" % (port, path), timeout=10) as res:
            res.read()
            return res.status, res.headers.get(name)
    except urllib.error.HTTPError as err:
        err.read()
        return err.code, err.headers.get(name)
    except Exception as err:  # noqa: BLE001 - reported, never swallowed
        return type(err).__name__, None


def headers_rules(text: str) -> tuple[tuple[str, tuple[str, ...]], ...]:
    """`_headers` as `(rule, header lines)`, parsed out of the bytes that were written.

    PARSED AND NOT COMPARED TO `publish.headers_text()`, which would be the tautology: this file
    would then assert that a function equals itself and would hold over a `_headers` with no CSP
    in it at all. An unindented line opens a rule and an indented one is a header, which is the
    format a host reads.
    """
    out: list[tuple[str, list[str]]] = []
    for line in text.splitlines():
        if not line.strip():
            continue
        if line[:1].strip():
            out.append((line.strip(), []))
        elif out:
            out[-1][1].append(line.strip())
    return tuple((rule, tuple(lines)) for rule, lines in out)


def bytes_of(port: int, path: str) -> tuple[int | str, bytes]:
    """`(status, body)` for a bare GET, with the exception's name for a transport failure.

    THE BODY AND NOT A FILE, because the subject is the bytes a reader receives: `publish.py` has
    already compared its own output to the plan, and a digest taken off disk here would re-assert
    that run rather than read what the origin serves.
    """
    try:
        with urllib.request.urlopen(
                "http://127.0.0.1:%d%s" % (port, path), timeout=10) as res:
            return res.status, res.read()
    except urllib.error.HTTPError as err:
        return err.code, err.read()
    except Exception as err:  # noqa: BLE001 - reported, never swallowed
        return type(err).__name__, b""


def body_of(port: int, path: str) -> str:
    try:
        with urllib.request.urlopen(
                "http://127.0.0.1:%d%s" % (port, path), timeout=10) as res:
            return res.read().decode("utf-8", "replace")
    except Exception as err:  # noqa: BLE001
        return "ERROR: %s" % err


def headers_bytes(rules) -> str:
    """`(rule, header lines)` back to the `_headers` shape: a blank line between rules."""
    return "\n\n".join(
        "\n".join([rule, *("  %s" % line for line in lines)]) for rule, lines in rules) + "\n"


def assemble(control: str | None) -> tuple[pathlib.Path, dict, tuple[str, ...]]:
    """Build the world `control` names and return `(directory, publish report)`.

    THE PRODUCT BUILD IS `scripts/publish.py` RUN AS A SUBPROCESS, not a function call, so what is
    measured is the command a reader runs. The control mutations are applied AFTER it, on the
    assembled copy, which keeps `publish.py` free of a knob for `panel-shown` and `leaks-docs`.

    A WORLD THAT EDITS THE TREE RE-DIGESTS IT, and that is `remanifest` below. `build.json` is
    written over the tree `publish.py` produced, so a mutation applied afterwards leaves rows
    describing bytes nobody serves — which reddens the manifest clauses on top of the control's own
    subject and makes every such world several clauses wide. Re-writing the manifest is what a
    deploy of that broken world would have published. The `MANIFEST_CONTROLS` do NOT re-digest: the
    stale manifest is their subject.
    """
    out = OUT_ROOT / (control or "product")
    argv = ["--out", str(out), "--json"]
    if control == "omit-src":
        argv += ["--omit", "src"]
    if control == "omit-providers":
        argv += ["--omit", "providers"]
    if control == "omit-buildconf":
        argv += ["--omit", "buildconf"]
    run = subprocess.run(
        [sys.executable, str(REPO / "scripts" / "publish.py"), *argv],
        capture_output=True, text=True, cwd=str(REPO))
    if run.returncode != 0 and control not in ("omit-src", "omit-providers"):
        raise SystemExit(
            "bench/m30-endpoint/probe.py: scripts/publish.py exited %d, so nothing was "
            "assembled and nothing below was measured:\n%s" % (run.returncode, run.stderr))
    report = json.loads(run.stdout) if run.stdout.strip().startswith("{") else {}

    patched: tuple[str, ...] = ()
    remanifest = False

    if control == "panel-shown":
        page = out / publish_mod.PAGE_AS
        text = page.read_text()
        if PANEL_RULE not in text:
            raise SystemExit(
                "bench/m30-endpoint/probe.py is STALE AS A RIG: www/index.html no longer "
                "contains\n  %s\nso --control panel-shown cannot be served. Fix the anchor rather "
                "than dropping the clause." % PANEL_RULE)
        page.write_text(text.replace(PANEL_RULE, PANEL_RULE_SHOWN, 1))
        # DECLARED, SO `theServedBytesAreTheRepoBytes` CANNOT BE MOVED BY THE RIG. This control
        # edits a published file, which is precisely what that clause is about — so the edited file
        # is named here and excluded there. A control that also broke the byte-identity clause
        # would be two clauses wide and would say nothing about the panel.
        patched = (publish_mod.PAGE_AS,)
        remanifest = True
    if control in ("headers-without-csp", "headers-csp-everywhere"):
        path = out / publish_mod.HEADERS_AS
        rules = headers_rules(path.read_text())
        realm = [lines for rule, lines in rules if rule == publish_mod.PROCESS_REALM_RULE]
        if len(realm) != 1 or not any(
                line.lower().startswith("content-security-policy:") for line in realm[0]):
            raise SystemExit(
                "bench/m30-endpoint/probe.py is STALE AS A RIG: the assembled %s has no single "
                "%r rule carrying a Content-Security-Policy, so --control %s cannot be served. "
                "Fix the anchor rather than dropping the clause.\n%s"
                % (publish_mod.HEADERS_AS, publish_mod.PROCESS_REALM_RULE, control,
                   path.read_text()))
        kept = []
        for rule, lines in rules:
            if control == "headers-without-csp" and rule == publish_mod.PROCESS_REALM_RULE:
                # THE WORLD THAT SHIPPED: the pair, and no policy anywhere.
                continue
            if control == "headers-csp-everywhere" and rule == publish_mod.HEADERS_RULE:
                # ADDED to the broad rule and the realm rule left alone, so the "it is there"
                # clause holds and only the "it is only there" clause can move.
                lines = tuple(lines) + realm[0]
            kept.append((rule, tuple(lines)))
        path.write_text(headers_bytes(kept))
        # `_headers` IS ALREADY EXCLUDED BY NAME from `theServedBytesAreTheRepoBytes` — it is
        # generated and has no source to be identical to — so it is not returned as a patched path.
        # Returning it would be declaring an exclusion that is already declared.
        remanifest = True
    if control == "headers-without-nostore":
        path = out / publish_mod.HEADERS_AS
        rules = headers_rules(path.read_text())
        want = "Cache-Control: %s" % serve_mod.NO_STORE
        if not any(rule == publish_mod.BUILD_RULE and want in lines for rule, lines in rules):
            raise SystemExit(
                "bench/m30-endpoint/probe.py is STALE AS A RIG: the assembled %s has no %r rule "
                "carrying %r, so --control headers-without-nostore cannot be served. Fix the "
                "anchor rather than dropping the clause.\n%s"
                % (publish_mod.HEADERS_AS, publish_mod.BUILD_RULE, want, path.read_text()))
        path.write_text(headers_bytes(
            [(rule, lines) for rule, lines in rules if rule != publish_mod.BUILD_RULE]))
        remanifest = True
    if control == "stale-digest":
        target = out / STALE_TARGET
        rows = tuple(report.get("providerRows") or ()) + tuple(report.get("pageClosure") or ())
        if not target.is_file() or STALE_TARGET in rows:
            raise SystemExit(
                "bench/m30-endpoint/probe.py is STALE AS A RIG: %s is not a published file that no "
                "boot reads (published=%s, read at boot=%s), so --control stale-digest would take "
                "the desktop down instead of moving one clause. Pick another file rather than "
                "dropping the clause." % (STALE_TARGET, target.is_file(), STALE_TARGET in rows))
        # ONE BYTE, AFTER THE DIGEST. A trailing newline is enough: the subject is a row that no
        # longer describes what the origin serves, not the size of the difference.
        target.write_bytes(target.read_bytes() + b"\n")
        patched = (STALE_TARGET,)
    if control in MANIFEST_CONTROLS:
        path = out / publish_mod.BUILD_AS
        doc = json.loads(path.read_text())
        files = doc.get("files") or {}
        if (ABSENT_KEY in files or publish_mod.BUILD_AS in files or STALE_TARGET not in files
                or (out / ABSENT_KEY).exists()):
            raise SystemExit(
                "bench/m30-endpoint/probe.py is STALE AS A RIG: the assembled %s does not have the "
                "shape --control %s mutates — it must carry a row for %s, no row for itself, and "
                "none for %s, which must not be published. Fix the anchors rather than dropping "
                "the clauses." % (publish_mod.BUILD_AS, control, STALE_TARGET, ABSENT_KEY))
        if control == "manifest-malformed":
            path.write_text(NOT_A_MANIFEST)
            return out, report, patched
        if control == "manifest-row-missing":
            del files[STALE_TARGET]
        if control == "manifest-row-extra":
            files[ABSENT_KEY] = FAKE_DIGEST
        if control == "manifest-self-row":
            files[publish_mod.BUILD_AS] = FAKE_DIGEST
        if control == "build-id-unsorted":
            # THE REAL DERIVATION WITH ITS SORT TAKEN OUT, and never a second copy of the listing
            # format. A module global shadows a builtin, so `publish.build_id`'s own `sorted`
            # resolves to this stub for one call: the broken world is that function minus the line
            # that makes it order-stable. Restating the accumulation here would be the second
            # deriver the export exists to prevent, and it would go on passing if the format moved.
            was = doc["id"]
            publish_mod.sorted = lambda rows: list(rows)
            try:
                doc["id"] = publish_mod.build_id(dict(reversed(list(files.items()))))
            finally:
                del publish_mod.sorted
            if doc["id"] == was:
                raise SystemExit(
                    "bench/m30-endpoint/probe.py is STALE AS A RIG: `build_id` with its sort "
                    "removed answered the published id %s over the rows in reverse, so this world "
                    "IS the product and the control asserts nothing. Either the stub no longer "
                    "reaches the function or the derivation stopped reading order; fix that rather "
                    "than dropping the clause." % was)
        else:
            # THE ID A PUBLISHER WITH THIS BUG WOULD HAVE WRITTEN. These three worlds edit the row
            # list, so leaving the old id would also redden the id clause and make each control two
            # clauses wide — "a row is wrong" and "the id is wrong" are different defects and a
            # world should name one. Re-derived through the export, so no listing is restated.
            doc["id"] = publish_mod.build_id(files)
        path.write_text(json.dumps(doc, indent=2, sort_keys=True) + "\n")
    if control == "leaks-docs":
        shutil.copytree(REPO / "docs", out / "docs")
        remanifest = True
    if remanifest:
        publish_mod.write_build(out)
    return out, report, patched


def kernel_mounts() -> tuple[str, ...]:
    """Every mount point `src/kernel/kernel.mjs` adds, read out of the kernel itself.

    DERIVED AND NEVER LISTED, which is `check_landing`'s own rule: a mount a later milestone adds
    is covered with this file unedited, and a hand-written list would go wrong together with the
    manifest and nothing would say so.
    """
    import re

    text = (REPO / "src" / "kernel" / "kernel.mjs").read_text()
    rows = tuple(dict.fromkeys(re.findall(r'mounts\.add\(\s*"([^"]+)"', text)))
    if not rows:
        raise SystemExit(
            "bench/m30-endpoint/probe.py is STALE AS A RIG: no `mounts.add(\"...\")` in "
            "src/kernel/kernel.mjs, so the mount expectation could not be derived.")
    return rows


def run(control: str | None, headed: bool) -> dict:
    out_dir, report, patched = assemble(control)
    httpd, port = serve_dir(out_dir, csp=control != "no-realm-csp")
    result: dict = {"control": control, "out": str(out_dir), "clauses": {}, "readings": {},
                    "patched": list(patched)}
    result["readings"]["publish"] = {
        k: report.get(k) for k in ("files", "documents", "markdown", "rows", "omitted",
                                   "unresolved", "generated")}
    try:
        # ---- the directory itself, before a browser is involved ---------------------------
        published = sorted(p.relative_to(out_dir).as_posix()
                           for p in out_dir.rglob("*") if p.is_file())
        docs = [rel for rel in published if rel.endswith(".html")]
        mds = [rel for rel in published if rel.endswith(".md")]
        result["readings"]["files"] = len(published)
        result["readings"]["documents"] = docs
        result["readings"]["markdown"] = mds
        result["clauses"]["onlyOneDocumentIsPublished"] = docs == [publish_mod.PAGE_AS]
        result["clauses"]["theRepoMarkdownIsNotPublished"] = not mds

        # EVERY PUBLISHED FILE AGAINST ITS SOURCE, BYTE FOR BYTE. This is the clause that says
        # "no build step": nothing was minified, bundled or path-rewritten. `_headers` and the build
        # manifest are GENERATED and have no source to be identical to, so both are excluded BY
        # NAME — a module constant each — and both are asserted separately below.
        rewritten = []
        for rel in published:
            if rel in publish_mod.GENERATED_AS or rel == publish_mod.BUILD_AS or rel in patched:
                continue
            src = REPO / (publish_mod.PAGE if rel == publish_mod.PAGE_AS else rel)
            if not src.is_file():
                rewritten.append({"path": rel, "why": "no source in the repository"})
            elif src.read_bytes() != (out_dir / rel).read_bytes():
                rewritten.append({"path": rel, "why": "bytes differ from the source"})
        result["readings"]["rewritten"] = rewritten[:8]
        result["clauses"]["theServedBytesAreTheRepoBytes"] = (
            bool(published) and not rewritten)

        # WHETHER THE PUBLISHED BUILD TELLS ITS READER TO FORGET. The flag is a GENERATED file for
        # the byte-identity clause above — the publisher may not rewrite a repository file — and that
        # makes its PRESENCE the whole signal: a bundle without it boots on the developer default and
        # keeps a visitor's files on their machine, with no error anywhere. So this is read off the
        # wire and not off the directory: the file existing and the origin answering for it are the
        # same requirement here, since `www/` in the publish tree is the page closure and a path that
        # 404s is exactly the world `--omit buildconf` builds.
        conf_status, conf_bytes = bytes_of(port, "/" + publish_mod.BUILDCONF_AS)
        conf_text = conf_bytes.decode("utf-8", "replace")
        result["readings"]["buildConf"] = {"status": conf_status, "text": conf_text[-60:]}
        result["clauses"]["thePublishedBuildIsToldToForgetItsVolume"] = (
            conf_status == 200 and "EPHEMERAL = true" in conf_text)

        # `_headers` AT THE DIRECTORY'S OWN ROOT, which is where Cloudflare Pages and Netlify read
        # it, and DERIVED from `scripts/serve.py`'s one definition of the pair (constraint 341).
        headers_file = out_dir / publish_mod.HEADERS_AS
        want_pairs = ["  %s: %s" % pair for pair in serve_mod.ISOLATION_HEADERS]
        headers_text = headers_file.read_text() if headers_file.is_file() else ""
        result["readings"]["headersFile"] = headers_text
        result["clauses"]["theHeadersFileIsAtTheRootAndDerived"] = (
            headers_file.is_file()
            and headers_text.splitlines()[:1] == [publish_mod.HEADERS_RULE]
            and all(line in headers_text.splitlines() for line in want_pairs))

        # M6'S SECOND HALF, IN THE ONE ARTIFACT THE DEPLOYED ORIGIN READS. The lockdown ships with
        # the files; the process realm's Content-Security-Policy is a RESPONSE HEADER and exists
        # only where a server sends it, so an `_headers` without it is a deployed realm whose
        # module loader is unbounded. DERIVED from `scripts/serve.py`'s own constants, both the
        # path and the policy — a literal here is the second copy that goes stale silently,
        # because a rule matching nothing sends no header and raises nothing.
        rules = headers_rules(headers_text)
        result["readings"]["headersRules"] = [
            {"rule": rule, "headers": list(lines)} for rule, lines in rules]
        want_csp = "Content-Security-Policy: %s" % serve_mod.PROCESS_REALM_CSP
        realm_rules = [lines for rule, lines in rules
                       if rule == publish_mod.PROCESS_REALM_RULE]
        result["clauses"]["theHeadersFileCarriesTheProcessRealmPolicy"] = (
            len(realm_rules) == 1 and want_csp in realm_rules[0])
        # ...AND NOWHERE ELSE IN THE FILE, which is a separate fact and the one that keeps the
        # system working: `connect-src 'none'` reaching `/src/kernel/kernel.mjs` stops the kernel
        # fetching a provider, and reaching the document stops the page loading.
        elsewhere = [{"rule": rule, "header": line}
                     for rule, lines in rules if rule != publish_mod.PROCESS_REALM_RULE
                     for line in lines
                     if line.lower().startswith("content-security-policy:")]
        result["readings"]["policyOnOtherRules"] = elsewhere
        result["clauses"]["theHeadersPolicyIsScopedToTheRealmAlone"] = not elsewhere

        # THE ONE FILE WHOSE STALENESS IS FATAL IS THE ONE FILE THE ORIGIN IS TOLD NOT TO STORE. A
        # cached manifest describes a tree that has since been redeployed, so it mismatches every
        # object and refuses every mount — a total outage where the mixed read it catches is
        # intermittent (359). The rule is `publish.py`'s and the value `serve.py`'s, so the deployed
        # origin and the local server cannot disagree about that one file (341).
        want_nostore = "Cache-Control: %s" % serve_mod.NO_STORE
        build_rules = [lines for rule, lines in rules if rule == publish_mod.BUILD_RULE]
        result["clauses"]["theHeadersFileTellsTheOriginNotToCacheTheManifest"] = (
            len(build_rules) == 1 and want_nostore in build_rules[0])

        # NO BENCH FILE OUTSIDE THE MOUNTED ROWS. A SUBSET TEST and not an equality: the rows are
        # DERIVED from `src/kernel/providerfs.mjs`, and `--omit providers` must leave this clause
        # green so that control stays one clause wide.
        rows = set(publish_mod.provider_rows(
            (REPO / publish_mod.PROVIDER_MANIFEST).read_text()))
        stray = [rel for rel in published
                 if rel.startswith("bench/") and rel not in rows]
        result["readings"]["benchPublished"] = [r for r in published if r.startswith("bench/")]
        result["readings"]["benchStray"] = stray
        result["clauses"]["noBenchFileOutsideTheMountedRowsIsPublished"] = not stray

        # ---- what the origin answers -------------------------------------------------------
        statuses = {path: status_of(port, path) for path in MUST_404}
        result["readings"]["statuses"] = statuses
        for clause, paths in FOUR_OH_FOUR_GROUPS.items():
            got = all(statuses.get(p) == 404 for p in paths)
            # `theRepoMarkdownIsNotPublished` is scored on the TREE above, which is the stronger
            # reading: a file absent from the directory cannot be served by any host. The 404 rows
            # for it are kept as evidence in `statuses` and folded in here.
            if clause == "theRepoMarkdownIsNotPublished":
                result["clauses"][clause] = result["clauses"][clause] and got
            else:
                result["clauses"][clause] = got

        # THE POLICY ON THE WIRE, over the assembled bytes. This is `scripts/serve.py`'s
        # resolved-file test applied to the publish directory, which is what says the realm is
        # STILL AT THE REALM'S PATH after assembly: a `src/libos/` relocated or flattened by a
        # manifest change would leave the `_headers` rule above matching nothing, and a rule that
        # matches nothing sends no header and reports no error.
        realm_status, realm_csp = header_of(port, PROCESS_REALM_SCRIPT,
                                           "Content-Security-Policy")
        result["readings"]["realmResponse"] = {
            "path": PROCESS_REALM_SCRIPT, "status": realm_status, "csp": realm_csp}
        result["clauses"]["theProcessRealmPolicyIsOnTheWire"] = (
            realm_status == 200 and realm_csp == serve_mod.PROCESS_REALM_CSP)
        policy_free = {path: header_of(port, path, "Content-Security-Policy")
                       for path in POLICY_FREE}
        result["readings"]["policyFree"] = {
            path: {"status": status, "csp": csp} for path, (status, csp) in policy_free.items()}
        result["clauses"]["nothingOutsideTheRealmCarriesThePolicy"] = all(
            csp is None for _, csp in policy_free.values())

        # ---- the build manifest, against the bytes this origin serves ----------------------
        # FETCHED AND NOT READ OFF DISK, at the path the product asks for (`BUILD_RULE`). Every
        # clause below is about what a reader receives, so the document they are scored against has
        # to arrive the same way.
        #
        # `json.loads` HERE INDEXES THE MAP AND VALIDATES NOTHING. The format's one definition is
        # `src/abi.mjs`'s and the acceptance test is the product's own `parseBuildManifest`, below,
        # so there is no second parser of it (359).
        manifest_file = out_dir / publish_mod.BUILD_AS
        manifest_rows: dict = {}
        manifest_id = None
        status, manifest_body = bytes_of(port, publish_mod.BUILD_RULE)
        try:
            doc = json.loads(manifest_body.decode("utf-8"))
            if isinstance(doc.get("files"), dict):
                manifest_rows = doc["files"]
            manifest_id = doc.get("id")
        except Exception as err:  # noqa: BLE001 - reported, never swallowed
            result["readings"]["manifestUnread"] = "HTTP %s, %s: %s" % (
                status, type(err).__name__, err)

        # EVERY ROW FETCHED, AND THE DIGEST TAKEN OFF WHAT CAME BACK. A row whose object the origin
        # does not serve is scored by the coverage clause below and not here: a digest that could
        # not be taken is not a digest that disagreed, and folding the two together would let one
        # pass over the other's failure.
        mismatched = []
        unserved = []
        for rel, want in sorted(manifest_rows.items()):
            status, body = bytes_of(port, "/" + rel)
            if status != 200:
                unserved.append({"path": rel, "status": status})
                continue
            got = hashlib.sha256(body).hexdigest()
            if got != want:
                mismatched.append({"path": rel, "names": want, "serves": got})
        uncovered = [rel for rel in published
                     if rel != publish_mod.BUILD_AS and rel not in manifest_rows]
        # THE ID IS A LABEL, AND THE ONE DERIVATION IS `publish.build_id`'s (359). It is IMPORTED
        # and the canonical listing is not restated: a second deriver here could only disagree, and
        # would agree with a broken publisher for exactly the reason it was written beside it. An id
        # that names another tree sends whoever quotes it off the page's own report to the wrong
        # bytes.
        #
        # DERIVED TWICE, FROM THE SAME ROWS IN OPPOSITE ORDERS, because one reading cannot see the
        # determinism failure: `publish.py` feeds `build_id` a map built in sorted path order and
        # the served document is written sorted too, so a derivation that had lost its sort would
        # agree with itself here and publish two ids for one tree with nothing to say so. The fact
        # is that the id answers to the ROWS and not to the order they arrive in.
        reversed_rows = dict(reversed(list(manifest_rows.items())))
        want_id = publish_mod.build_id(manifest_rows) if manifest_rows else None
        want_id_reversed = publish_mod.build_id(reversed_rows) if manifest_rows else None
        result["readings"]["manifest"] = {
            "at": publish_mod.BUILD_AS, "status": status, "rows": len(manifest_rows),
            "id": manifest_id, "derives": want_id, "derivesReversed": want_id_reversed,
            "mismatched": mismatched[:8], "unserved": unserved[:8], "uncovered": uncovered[:8]}
        result["clauses"]["theBuildIdIsDerivedFromTheRowsItPublishes"] = (
            bool(manifest_rows) and isinstance(manifest_id, str)
            and manifest_id == want_id == want_id_reversed)
        result["clauses"]["everyManifestRowMatchesTheBytesServed"] = (
            bool(manifest_rows) and not mismatched)
        result["clauses"]["everyManifestRowNamesAFileTheOriginServes"] = (
            bool(manifest_rows) and not unserved)
        # ...AND THE OTHER DIRECTION, which is a separate fact: a published object with no row is
        # unverifiable, and every clause above holds over it.
        result["clauses"]["everyPublishedFileExceptTheManifestHasARow"] = (
            bool(manifest_rows) and not uncovered)
        # A SELF ROW IS UNSATISFIABLE BY CONSTRUCTION — writing it changes the bytes it describes —
        # so its absence is what makes the other three answerable.
        result["clauses"]["theManifestCarriesNoRowForItself"] = (
            bool(manifest_rows) and publish_mod.BUILD_AS not in manifest_rows)

        root = body_of(port, "/")
        result["readings"]["rootHead"] = root[:120]
        result["clauses"]["theRootIsTheOsPageAndNotAListing"] = (
            '<div id="desktop"></div>' in root
            and "boot preflight" in root
            and "<h1>/</h1>" not in root)

        # ---- and then a kernel against those bytes -----------------------------------------
        args = () if headed else ("--headless=new",)
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=2, mobile=False)
            page.navigate("http://127.0.0.1:%d/" % port)
            deadline = time.time() + LIVE_S
            state: dict = {}
            while time.time() < deadline:
                state = page.evaluate(STATE) or {}
                if state.get("phase") == "live" or state.get("state") in ("aborted", "error"):
                    break
                time.sleep(0.5)
            result["readings"]["state"] = state
            live = state.get("phase") == "live"
            result["clauses"]["theRootServedTheOs"] = live
            result["clauses"]["theKernelRaisedNoError"] = live and not state.get("errors")

            # ...AND WHETHER THE FLAG REACHED THE DEVICE, which is a different reading from the one
            # above: that clause scores the file the origin serves, this one scores what the KERNEL
            # did with it. They can disagree in both directions — a flag the page read and did not
            # pass through leaves `store: 'opfs'` with a correct bundle, and the page can only
            # publish `ephemeral` for a build whose file it fetched. `store` is the kernel's own
            # answer (constraint 364), so this is a reading and not a restatement of the request.
            result["clauses"]["theBootedProductForgetsItsVolume"] = (
                live and state.get("ephemeral") is True and state.get("store") == "ram")

            if not live:
                # DECLARED UNMEASURABLE, never silently skipped: the five clauses below need a
                # kernel. `--control omit-src` is the world this branch exists for.
                for clause in ("theDesktopDrewItsIconsAsPictures", "theFourIconsAreOnTheDesktop",
                               "theKernelMountedEveryTreeItAdds",
                               "theBootedProductForgetsItsVolume"):
                    result["clauses"][clause] = False
                result["readings"]["unmeasurable"] = (
                    "the root never reached phase 'live' (state=%r), so nothing a kernel owns was "
                    "measured" % state)
            else:
                settle(page, 1200)
                surf = page.evaluate(SURFACE) or {}
                result["readings"]["surface"] = surf
                result["clauses"]["theDesktopDrewItsIconsAsPictures"] = (
                    int(surf.get("blits") or 0) >= len(ICON_NAMES)
                    and int(surf.get("blitsUnbacked") or 0) == 0)
                labels = page.evaluate("globalThis.INDEX.deskText()") or []
                result["readings"]["labels"] = labels
                result["clauses"]["theFourIconsAreOnTheDesktop"] = all(
                    n in labels for n in ICON_NAMES)

                # THE MOUNT TABLE AT A REAL PROMPT, which is the only route a page-side driver has
                # to the kernel's own table — and the clause that sees a run-time-only path left
                # out of the manifest.
                want = kernel_mounts()
                focused = focus_prompt(page)
                result["readings"]["prompt"] = focused
                printed = typed(page, "cat /proc/mounts", want=12.0)
                seen = _landing_mount_paths(printed)
                missing = [p for p in want if p not in seen]
                result["readings"]["mounts"] = {"wanted": list(want), "read": list(seen),
                                                "missing": missing,
                                                "printed": printed[-300:]}
                result["clauses"]["theKernelMountedEveryTreeItAdds"] = (
                    bool(seen) and not missing)

            # THE MANIFEST THROUGH THE PRODUCT'S OWN PARSER, and not through a Python one. It runs
            # whether or not the desktop came up, because an unreadable manifest must leave a boot
            # unverified rather than refuse it (359) — so the two readings are independent.
            parsed = page.evaluate(MANIFEST_PARSE, await_promise=True) or {}
            result["readings"]["manifestParse"] = parsed
            result["clauses"]["theBuildManifestIsServedAndTheProductsParserAcceptsIt"] = (
                manifest_file.is_file()
                and parsed.get("status") == 200
                and parsed.get("accepted") is True
                and int(parsed.get("rows") or 0) > 0)

            # ---- the panel, both halves --------------------------------------------------
            panel = page.evaluate(PANEL) or {}
            result["readings"]["panel"] = panel
            result["clauses"]["theDiagnosticsPanelIsNotVisible"] = (
                panel.get("present") is True
                and panel.get("display") == "none"
                and int((panel.get("box") or {}).get("h") or 0) == 0)
            reopened = page.evaluate(PANEL_REOPENED) or {}
            result["readings"]["panelReopened"] = reopened
            result["clauses"]["thePanelIsStillInTheDomAndReadable"] = (
                panel.get("present") is True
                and int(panel.get("logChars") or 0) > 0
                and int(panel.get("rows") or 0) > 0
                and reopened.get("display") != "none"
                and int((reopened.get("box") or {}).get("h") or 0) > 0)
    finally:
        httpd.shutdown()
        httpd.server_close()
    return result


def report(result: dict) -> None:
    clauses = result["clauses"]
    ok = sum(1 for v in clauses.values() if v)
    print(json.dumps(result["readings"], indent=2, sort_keys=True, default=str))
    print()
    for name in sorted(clauses):
        print("  %-4s %s" % ("ok" if clauses[name] else "RED", name))
    print("\n%d of %d%s" % (ok, len(clauses),
                            "" if not result["control"] else
                            "   [--control %s]" % result["control"]))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--control", choices=ALL_CONTROLS,
                    help="assemble a declared broken world instead of the product")
    ap.add_argument("--prove-failure", action="store_true",
                    help="run every control and score each against the subset MOVES declares. "
                         "Exit 0 when the proof SUCCEEDED, which is scripts/check.py's convention")
    ap.add_argument("--headed", action="store_true")
    args = ap.parse_args(argv)

    if args.prove_failure:
        base = run(None, args.headed)
        report(base)
        green = {n for n, v in base["clauses"].items() if v}
        if len(green) != len(base["clauses"]):
            print("\nthe product run is not all green, so no control can be scored against it",
                  file=sys.stderr)
            return 3
        bad = 0
        for name in ALL_CONTROLS:
            got = run(name, args.headed)
            moved = {n for n, v in got["clauses"].items() if not v}
            want = MOVES[name]
            print("\n--control %s" % name)
            print("  moved   %s" % ", ".join(sorted(moved)) or "nothing")
            print("  wanted  %s" % ", ".join(sorted(want)))
            if moved != want:
                bad += 1
                print("  MISMATCH: unexpectedly moved %s; failed to move %s"
                      % (sorted(moved - want) or ["none"], sorted(want - moved) or ["none"]),
                      file=sys.stderr)
        if bad:
            print("\n%d control(s) did not move their declared subset" % bad, file=sys.stderr)
            return 4
        print("\nall %d controls moved exactly what they declared" % len(ALL_CONTROLS))
        return 0

    result = run(args.control, args.headed)
    report(result)
    clauses = result["clauses"]
    if args.control:
        moved = {n for n, v in clauses.items() if not v}
        want = MOVES[args.control]
        if moved != want:
            print("\nMISMATCH: unexpectedly moved %s; failed to move %s"
                  % (sorted(moved - want) or ["none"], sorted(want - moved) or ["none"]),
                  file=sys.stderr)
            return 4
        return 0
    return 0 if all(clauses.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
