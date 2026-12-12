#!/usr/bin/env python3
"""A PAGE SERVED TWO BUILDS — does the reader get told, and does a healthy boot stay silent?

    python3 bench/mixed-deploy/probe.py                  # every world, each scored
    python3 bench/mixed-deploy/probe.py --world id-drift # one world
    python3 bench/mixed-deploy/probe.py --worlds          # what each world is, and what it moves
    python3 bench/mixed-deploy/probe.py --prove-failure   # the matrix's own gate, inverted
    python3 bench/mixed-deploy/probe.py --headed          # watch it

Clause and world COUNTS are not written here; the run prints both.

THE SUBJECT IS THE PAGE'S READING AND NOT THE PUBLISHER'S OUTPUT. `bench/m30-endpoint/probe.py`
already scores the assembled tree and the manifest written over it — every row's digest off the
wire, the id's derivation, the coverage both ways. What nothing asserted is the half a reader
meets: `src/kernel/providerfs.mjs` refusing a mount ESTALE, `www/shell.mjs`'s `mountState`
publishing `report.mounts`, and `www/index.html`'s `#alert` banner. Those were developed against
three worlds forced by a throwaway script in a scratch directory, so there was no reproduction
path for any of them (358, 359).

IT IS A WORLD MATRIX AND NOT A PRODUCT RUN PLUS CONTROLS, because the thing under test is a
DETECTOR. A detector has two failure directions and only one of them is a broken product: silence
on a mixed deploy, and a banner over a healthy one. Both are forced here, so the clean world IS the
negative control for the banner and the faulted worlds ARE the negative control for the silence.
`EXPECT` below declares every clause's value in every world, and the run scores against exactly
that.

THE MATRIX IS GATED FOR DEGENERACY, which is what replaces `--prove-failure`'s inversion here.
`audit_matrix` REFUSES to run a clause that is declared the same value in every world: an assertion
over a constant still inverts and still fires, so a clause nothing moves is removed rather than
counted. Every clause below is therefore declared True in at least one world and False in at least
one, and `--prove-failure` proves the scorer itself can report red.

WHAT IS REAL IN EVERY WORLD. A real `scripts/publish.py` tree, a real `scripts/serve.py` origin
answering genuine ranged GETs, a real kernel taking real sha256 digests, and a real disagreement
between bytes and manifest. Nothing is stubbed and no digest is faked into existence: a falsified
world rewrites a digest the publisher wrote and leaves the object alone, which is a row that
genuinely no longer describes what the origin serves.

THE ONE LEVER THAT IS THE RIG'S AND NOT THE SYSTEM'S is `id-drift`'s discriminator. The page reads
the manifest with a plain `fetch` (`www/index.html`'s classic block) and the kernel reads it through
`readRange` (`src/kernel/providers.mjs`'s `fetchBuildManifest`), so a ranged ask is the kernel's and
an unranged one is the page's. Serving the two a different document is how a deploy landing between
them is forced deterministically; WHICH side gets the newer build is arbitrary and no clause reads
it. `manifestServed` records both documents actually went out, and the run REFUSES if they did not.

NO CLAUSE READS THE BANNER'S PROSE. `www/index.html`'s `midUpdate` is being corrected where it tells
a reader to reload in a world a reload cannot fix, so every clause here scores the STRUCTURED fields
the page itself reads — `report.build`, `report.mounts`, and the `#alert` element's geometry.
"""

from __future__ import annotations

import argparse
import functools
import io
import json
import pathlib
import re
import sys
import threading
import time

HERE = pathlib.Path(__file__).resolve()
REPO = HERE.parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import cdp  # noqa: E402
import publish as publish_mod  # noqa: E402
import serve as serve_mod  # noqa: E402


def _m30():
    """`bench/m30-endpoint/probe.py`, loaded BY PATH, for its `assemble`.

    BY PATH for that file's own stated reason: this file is also called `probe.py`, so a plain
    `import probe` resolves by search order. An explicit spec cannot pick the wrong one.

    ITS `assemble` IS REUSED RATHER THAN A SECOND PUBLISH CALL. "Assemble the product" has one
    definition and it is that function — it runs `scripts/publish.py` as the command a reader runs
    and refuses loudly when the publisher exits non-zero. `OUT_ROOT` is redirected below so a run
    here and a run there cannot be the same bytes.
    """
    import importlib.util

    path = REPO / "bench" / "m30-endpoint" / "probe.py"
    spec = importlib.util.spec_from_file_location("m30_endpoint_probe", path)
    if spec is None or spec.loader is None:
        raise SystemExit("bench/mixed-deploy/probe.py: cannot load %s" % path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_M30 = _m30()

#: WHERE THE TREE IS ASSEMBLED. Under `build/`, which `.gitignore` already ignores, and NOT
#: `bench/m30-endpoint/probe.py`'s own `OUT_ROOT`: that file's `--prove-failure` assembles fifteen
#: worlds under it, and two harnesses writing one directory is a run describing no tree (P13).
OUT_ROOT = REPO / "build" / "publish-mixed-deploy"
_M30.OUT_ROOT = OUT_ROOT

#: The viewport. `bench/m26-desktop/probe.py`'s, through `bench/m30-endpoint/probe.py`, so the
#: desktop this boots is the one every other driver measures.
VIEW_W = _M30.VIEW_W
VIEW_H = _M30.VIEW_H

#: How long a boot gets to settle. The poll below exits as soon as the page publishes a verdict, so
#: this is only reached by a world with no verdict to publish — and `usr-row-stale` is one: with
#: `/usr` refused every staged program times out in turn before `live()` throws.
SETTLE_S = 180.0

#: A WELL-FORMED DIGEST NAMING NOTHING: 64 hex, so `parseBuildManifest` still accepts the document
#: and a falsified world differs from the product in exactly one row's value.
FALSE_DIGEST = "cd" * 32

#: THE EXTRA ROW `id-drift`'s SECOND MANIFEST CARRIES, and the reason that world's id is DERIVED
#: rather than typed. Two builds with identical `files` maps have identical ids by construction
#: (`publish.build_id`), so a different id has to come from a different listing. The next deploy
#: adding one object is the smallest such listing, and `mountProvider` never consults a row no entry
#: names — so every object this boot reads still agrees with the manifest beside it, which is the
#: whole point of this world.
DRIFT_EXTRA_ROW = "src/not-in-this-build.mjs"


def build_verdict(name: str) -> str:
    """One `BUILD` verdict string of `src/kernel/providers.mjs`, by name.

    DERIVED AND NOT TYPED. These are the words the kernel puts in `buildFault` and the page sorts
    `purge` and `reloadable` by, so a literal here is a third spelling of a fact that already has
    one definition — and a clause comparing against a stale copy would go red over a CORRECT
    refusal. Refuses rather than guessing, which is `publish.abi_const`'s own rule.
    """
    text = (REPO / "src" / "kernel" / "providers.mjs").read_text()
    hit = re.search(r"\b%s:\s*\"([^\"]+)\"" % re.escape(name), text)
    if not hit:
        raise SystemExit(
            "bench/mixed-deploy/probe.py is STALE AS A RIG: src/kernel/providers.mjs declares no "
            "`%s: \"...\"` in its BUILD table, so the verdict the page sorts a refusal by could "
            "not be derived. Fix this parse rather than writing a literal beside it." % name)
    return hit.group(1)


#: The two digest-disagreement verdicts, which are the two REMEDIES. `ALL_MISMATCH` means the
#: manifest is the odd one out and a reload fetches the same one; `MISMATCH` means a deploy is in
#: flight and a reload lands inside one build.
MISMATCH = build_verdict("MISMATCH")
ALL_MISMATCH = build_verdict("ALL_MISMATCH")


# ---- the worlds -------------------------------------------------------------------------------

#: WHAT EACH WORLD IS, in one line each, and which mounts it must cost. `refused` is a RIG GATE and
#: not a clause: the clauses below are blind to which mount fell, so a falsified row that stopped
#: landing on the mount this file thinks it lands on would otherwise go unnoticed — and
#: `theDesktopCameUpLive`'s declared value depends on it, since the programs are in `/usr/bin`.
WORLDS = {
    "clean": ("the published tree exactly as `scripts/publish.py` assembled it", ()),
    "bench-row-stale": (
        "ONE real `bench/` row's digest falsified, so SOME checked rows disagree and the mount "
        "refuses ESTALE while the desktop still comes up", ("/bench",)),
    "bench-all-rows-stale": (
        "EVERY `bench/` row falsified, so the kernel's own tally reads `every-row-disagrees` — the "
        "world in which a reload fetches the same manifest and cannot help", ("/bench",)),
    "usr-row-stale": (
        "one real `/usr` row falsified, which is the severe shape: no `/usr` means no `/usr/bin`, "
        "so the banner has to be readable over a desktop that never arrives", ("/usr",)),
    "id-drift": (
        "the manifest's id differs between the page's read and the kernel's, with every row "
        "identical — nothing mismatches, every mount verifies, and the page is running another "
        "build's modules", ()),
    "no-manifest": (
        "the REPOSITORY root, which publishes no manifest at all: the boot is UNVERIFIED and must "
        "proceed, because a gate that refuses the development server is a gate nobody runs", ()),
    "bench-unreachable": (
        "a `bench/` object answers 503, so a mount is refused for a reason that is NOT a mixed "
        "build — the world that says the errno is load-bearing and not the refusal", ("/bench",)),
    "kernel-manifest-unreadable": (
        "the manifest answers 503 to the KERNEL's ranged read and the real document to the page's "
        "plain one, so every mount mounts cleanly having checked nothing while the page holds a "
        "manifest — the gate disarmed, with no refusal anywhere to say so", ()),
}
ALL_WORLDS = tuple(WORLDS)

#: EVERY CLAUSE'S VALUE IN EVERY WORLD. Read down a column for what a world asserts; read across a
#: row for the clause's negative control, which is any world declaring it False.
#:
#: `audit_matrix` refuses a row that is all True or all False, so nothing here can be satisfied by a
#: constant. The two banner rows are deliberately opposite polarities of one invariant — the banner
#: is shown exactly when there is a finding — split into two clauses so that each has the other's
#: worlds as its control. A page that always hid it passes one and fails the other.
#: THE TWO REMEDIES ARE A CLAUSE EACH, which is the fix for a defect a critic found in the banner:
#: a reload refetches the same stale manifest, so the world where EVERY row disagrees needs the
#: cache purged and the world where some do needs a reload. They were byte-identical refusals and
#: the banner gave both the wrong half. `www/shell.mjs` now sorts them into `purge` and `reloadable`
#: off the kernel's `buildFault` FIELD — so the classification that chooses the instruction is
#: assertable without reading one word of the instruction.
EXPECT = {
    #                                       clean  b-row  b-all  usr    drift  none   503    kman
    "thePageReadTheOriginsBuildManifest": (  True,  True,  True,  True,  True,  False, True,  True),
    "everyMountNamedTheBuildItCheckedAgainst": (
                                             True,  True,  True,  True,  True,  False, True,  False),
    "everyProviderMountMounted": (           True,  False, False, False, True,  True,  False, True),
    "everyMountThatMountedVerifiedEveryObjectItRead": (
                                             True,  True,  True,  True,  True,  False, True,  False),
    "noMountWasRefusedForAMixedBuild": (     True,  False, False, False, True,  True,  True,  True),
    "everyRefusedMountNamedEstale": (        True,  True,  True,  True,  True,  True,  False, True),
    "aSubsetDisagreementIsSortedAsReloadable": (
                                             False, True,  False, True,  False, False, False, False),
    "aWholeTreeDisagreementIsSortedAsAPurge": (
                                             False, False, True,  False, False, False, False, False),
    "aRefusalThatIsNoDigestFaultCarriesNoFaultOrCounts": (
                                             False, False, False, False, False, False, True,  False),
    "aMountThatCheckedNothingIsReportedUnverified": (
                                             False, False, False, False, False, False, False, True),
    "thePageAndItsMountsReadOneBuild": (     True,  True,  True,  True,  False, True,  True,  True),
    "theBannerIsHiddenAndCostsNoViewport": ( True,  False, False, False, False, True,  True,  True),
    "theBannerIsOnScreenWithoutScrollingOrExpanding": (
                                             False, True,  True,  True,  True,  False, False, False),
    "theDesktopCameUpLive": (                True,  True,  True,  False, True,  True,  True,  True),
}
CLAUSES = tuple(EXPECT)


def audit_matrix() -> None:
    """REFUSE A DEGENERATE MATRIX, before a browser is launched.

    A clause declared the same value in every world is an assertion over a constant: it inverts, it
    fires, and it verifies nothing (CLAUDE.md). This is the structural half of `--prove-failure` for
    a rig whose worlds are legitimate detections rather than broken products — there is no
    expectation to invert, so what has to be proved instead is that each clause is MOVED by some
    world.

    It also catches a row whose width stopped matching `WORLDS`, which a `zip` would swallow.
    """
    width = len(ALL_WORLDS)
    bad = []
    for name, row in EXPECT.items():
        if len(row) != width:
            bad.append("%s declares %d values for %d worlds" % (name, len(row), width))
        elif all(row) or not any(row):
            bad.append(
                "%s is declared %s in every world, so no world moves it and it asserts nothing"
                % (name, row[0]))
    unscored = [w for w in ALL_WORLDS if w not in WORLDS]
    if unscored:
        bad.append("no description for world(s) %s" % ", ".join(unscored))
    if bad:
        raise SystemExit(
            "bench/mixed-deploy/probe.py REFUSES ITS OWN MATRIX:\n  " + "\n  ".join(bad))


# ---- the manifest each world serves ------------------------------------------------------------

def provider_groups() -> tuple[tuple[str, ...], tuple[str, ...]]:
    """`(bench rows, /usr rows)` of the run-time provider manifests, DERIVED and never listed.

    `publish.provider_rows` is the one parse of `src/kernel/providerfs.mjs`'s `path:` rows and it
    refuses an empty result itself. The split is by prefix: `BENCH_ENTRIES` is the four `bench/`
    rows and `ETC_ENTRIES` is `src/skel/`, so what is left is `USR_ENTRIES`.

    THE CLASSIFICATION IS A RIG GATE AND NOT A CLAUSE. If a table moved and the prefix stopped
    naming it, the falsified row would land on a mount this file did not predict — which `refused`
    in `WORLDS` catches at the end of the run, loudly, rather than passing.
    """
    rows = publish_mod.provider_rows((REPO / publish_mod.PROVIDER_MANIFEST).read_text())
    bench = tuple(r for r in rows if r.startswith("bench/"))
    usr = tuple(r for r in rows if not r.startswith("bench/")
                and not r.startswith("src/skel/"))
    if not bench or not usr:
        raise SystemExit(
            "bench/mixed-deploy/probe.py is STALE AS A RIG: the provider manifests gave %d bench "
            "row(s) and %d /usr row(s), so a world cannot falsify one of each. Fix the split in "
            "`provider_groups` rather than dropping the clauses." % (len(bench), len(usr)))
    return bench, usr


def falsify(doc: dict, paths: tuple[str, ...]) -> dict:
    """`doc` with each of `paths` given `FALSE_DIGEST` and the id RE-DERIVED.

    THE ID IS RE-DERIVED THROUGH `publish.build_id`, which is the one derivation (359). Leaving the
    published id in place would be a second defect riding in the same world — the rows and the label
    disagreeing — and `bench/m30-endpoint/probe.py` already owns that clause. This world's subject
    is a row that does not describe its object, so the manifest is otherwise exactly what a
    publisher of these rows would have written.
    """
    files = dict(doc["files"])
    for path in paths:
        if path not in files:
            raise SystemExit(
                "bench/mixed-deploy/probe.py is STALE AS A RIG: the published %s carries no row "
                "for %s, so its digest cannot be falsified and the world would serve the product. "
                "Fix the anchor rather than dropping the clause."
                % (publish_mod.BUILD_AS, path))
        if files[path] == FALSE_DIGEST:
            raise SystemExit(
                "bench/mixed-deploy/probe.py is STALE AS A RIG: %s already digests to %s, so "
                "falsifying it changes nothing." % (path, FALSE_DIGEST))
        files[path] = FALSE_DIGEST
    return {"id": publish_mod.build_id(files), "files": files}


def drifted(doc: dict) -> dict:
    """`doc` with ONE ROW ADDED and the id re-derived: the next deploy, as a document.

    Every row the product already had is untouched, so every object a mount reads still agrees with
    the manifest it is checked against and no digest disagrees anywhere. The added row names nothing
    this origin serves and nothing consults it: `mountProvider` looks up
    `rows[buildKeyFor(entry.path)]` per ENTRY, so a row no entry names is never read.
    """
    files = dict(doc["files"])
    if DRIFT_EXTRA_ROW in files:
        raise SystemExit(
            "bench/mixed-deploy/probe.py is STALE AS A RIG: %s is a published row, so adding it "
            "cannot make a second build's id." % DRIFT_EXTRA_ROW)
    files[DRIFT_EXTRA_ROW] = FALSE_DIGEST
    out = {"id": publish_mod.build_id(files), "files": files}
    if out["id"] == doc["id"]:
        raise SystemExit(
            "bench/mixed-deploy/probe.py is STALE AS A RIG: `build_id` answered the published id "
            "%s over a listing with an extra row, so the two reads would agree and --world "
            "id-drift would assert nothing." % doc["id"])
    return out


# ---- the origin -------------------------------------------------------------------------------

class Plan:
    """What one world's origin does differently, and WHAT IT ACTUALLY DID.

    The second half is the point. A world forced by a response the server never sent is a world
    that did not happen, so every lever records its own hits and `run` refuses a world whose lever
    never fired. A harness that cannot reach what it was pointed at must fail rather than report
    clean.
    """

    def __init__(self, ranged_manifest: bytes | None = None, ranged_manifest_status: int = 0,
                 fail_path: str | None = None, fail_status: int = 503):
        self.ranged_manifest = ranged_manifest
        self.ranged_manifest_status = ranged_manifest_status
        self.fail_path = fail_path
        self.fail_status = fail_status
        self.plain_manifest_reads = 0
        self.ranged_manifest_reads = 0
        self.failed_reads = 0

    @property
    def splits_the_manifest(self) -> bool:
        """Whether this world answers the manifest's two readers differently at all."""
        return self.ranged_manifest is not None or self.ranged_manifest_status != 0

    def report(self) -> dict:
        return {"plainManifestReads": self.plain_manifest_reads,
                "rangedManifestReads": self.ranged_manifest_reads,
                "failedReads": self.failed_reads}


def serve_world(root: pathlib.Path, plan: Plan) -> tuple[object, int]:
    """`root` with COOP/COEP and the realm's CSP, plus `plan`'s levers.

    `serve_mod.Handler` SUBCLASSED AND NOT REIMPLEMENTED, which is `bench/m26-desktop/probe.py`'s
    and `bench/m30-endpoint/probe.py`'s stated reason: the isolation pair, the realm's policy and
    `Cache-Control: no-store` have ONE definition, and a second copy here is a world that differs
    from the product in a way no clause would see. `super().send_head()` carries every path no lever
    names, ranged reads included — which `/usr`'s capability probe refuses to mount without.
    """
    manifest_path = publish_mod.BUILD_RULE

    class Levered(serve_mod.Handler):
        def send_head(self):  # noqa: N802 - BaseHTTPRequestHandler's own name
            path = self.path.split("?")[0]
            asked = self.headers.get("Range")
            if path == manifest_path and plan.splits_the_manifest:
                # THE KERNEL IS THE RANGED READER AND THE PAGE IS THE PLAIN ONE, which is this
                # file's one rig lever and is documented at the module docstring. Measured, from
                # this server's own log in one `id-drift` run: `GET /build.json` 200 once and 206
                # once, in that order. Counted both ways, so a world where only one of them ever
                # read is reported rather than scored.
                if asked:
                    plan.ranged_manifest_reads += 1
                    if plan.ranged_manifest_status:
                        self.send_error(plan.ranged_manifest_status, "Service Unavailable")
                        return None
                    return self._bytes(plan.ranged_manifest, asked, "application/json")
                plan.plain_manifest_reads += 1
                return super().send_head()
            if plan.fail_path is not None and path == plan.fail_path:
                plan.failed_reads += 1
                self.send_error(plan.fail_status, "Service Unavailable")
                return None
            return super().send_head()

        def _bytes(self, body: bytes, asked: str | None, ctype: str):
            """`body` as a 206 for a ranged ask and a 200 otherwise.

            A GENUINE 206, because `fetchBuildManifest` reads the manifest through `readRange` and a
            200 for a ranged ask is a refusal shape of its own (347) — one this world must not be
            confused with.
            """
            start, end = 0, len(body) - 1
            partial = False
            if asked:
                m = re.fullmatch(r"bytes=(\d*)-(\d*)", asked.strip())
                if not m or (not m.group(1) and not m.group(2)):
                    self.send_error(416, "Requested Range Not Satisfiable")
                    return None
                if m.group(1):
                    start = int(m.group(1))
                    end = int(m.group(2)) if m.group(2) else len(body) - 1
                else:
                    start = max(0, len(body) - int(m.group(2)))
                if start >= len(body) or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", "bytes */%d" % len(body))
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return io.BytesIO(b"")
                end = min(end, len(body) - 1)
                partial = True
            chunk = body[start:end + 1]
            self.send_response(206 if partial else 200)
            self.send_header("Content-Type", ctype)
            if partial:
                self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, len(body)))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(len(chunk)))
            self.end_headers()
            return io.BytesIO(chunk)

    # EXPLICIT AND NOT LEFT TO THE DEFAULTS, for `bench/m30-endpoint/probe.py`'s stated reason:
    # these are CLASS attributes, so another probe in this process could otherwise hand this one a
    # different world silently.
    Levered.isolate = True
    Levered.csp = True
    Levered.ranges = True
    handler = functools.partial(Levered, directory=str(root))
    httpd = serve_mod.Server(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def stage(world: str) -> tuple[pathlib.Path, str, Plan]:
    """Build `world` and return `(served root, the page's path on it, the plan)`.

    `no-manifest` SERVES THE REPOSITORY and is not an edit to a published tree, because what it is
    about is the origin that publishes no manifest — every development server, this project's
    included. Its page is at `/www/` for the reason `scripts/serve.py` prints: `www/index.html`
    imports `/src/abi.mjs`, which sits outside `www/`.
    """
    if world == "no-manifest":
        manifest = REPO / publish_mod.BUILD_AS
        if manifest.exists():
            raise SystemExit(
                "bench/mixed-deploy/probe.py is STALE AS A RIG: %s exists in the repository, so "
                "--world no-manifest would serve one. It is generated into the publish tree and "
                "the repository carries none; remove it rather than dropping the clause."
                % manifest)
        return REPO, "/www/", Plan()

    out, _report, _patched = _M30.assemble(None)
    path = out / publish_mod.BUILD_AS
    doc = json.loads(path.read_text())
    bench_rows, usr_rows = provider_groups()

    if world == "clean":
        return out, "/", Plan()
    if world == "bench-row-stale":
        path.write_text(json.dumps(falsify(doc, bench_rows[:1]), indent=2, sort_keys=True) + "\n")
        return out, "/", Plan()
    if world == "bench-all-rows-stale":
        path.write_text(json.dumps(falsify(doc, bench_rows), indent=2, sort_keys=True) + "\n")
        return out, "/", Plan()
    if world == "usr-row-stale":
        path.write_text(json.dumps(falsify(doc, usr_rows[:1]), indent=2, sort_keys=True) + "\n")
        return out, "/", Plan()
    if world == "id-drift":
        body = (json.dumps(drifted(doc), indent=2, sort_keys=True) + "\n").encode()
        return out, "/", Plan(ranged_manifest=body)
    if world == "bench-unreachable":
        return out, "/", Plan(fail_path="/" + bench_rows[0])
    if world == "kernel-manifest-unreadable":
        # THE SAME LEVER, ONE STEP FURTHER: the kernel's ranged read is refused where the page's
        # plain one succeeds. 503 and not 404, because a 404 is the origin saying there is no
        # manifest (`statusMeansNoManifest`) — which is `no-manifest`'s world and must not be
        # confused with this one, where the page is holding the document the kernel could not get.
        return out, "/", Plan(ranged_manifest_status=503)
    raise SystemExit("bench/mixed-deploy/probe.py: no such world %r" % world)


# ---- what the page is asked -------------------------------------------------------------------

#: EVERY READING IN ONE EVALUATION, and all of them STRUCTURED. No clause reads the banner's words:
#: `www/index.html`'s `midUpdate` is under correction, so prose here would break on the fix.
#:
#: `estale` IS THE PRODUCT'S OWN NAME FOR THE ERRNO, taken through `src/abi.mjs`'s `errName` in the
#: page that is running. The numbers are WASI preview1's and not Linux's, so a literal here would be
#: a second spelling able to go wrong on its own (306).
#:
#: `insideDiag` IS WHY "WITHOUT EXPANDING" IS ASSERTABLE. The banner points at the diagnostics and
#: reopens them; a banner that was itself inside that `<details>` would be the defect it exists to
#: fix, and `display` alone cannot see it.
READINGS = r"""(async () => {
  const R = globalThis.INDEX || {}
  let estale = null
  try {
    const abi = await import('/src/abi.mjs')
    if (typeof abi.errName === 'function' && typeof abi.ESTALE === 'number') {
      estale = abi.errName(abi.ESTALE)
    }
  } catch (e) { estale = null }
  const el = document.getElementById('alert')
  const diag = document.getElementById('diag')
  const desk = document.getElementById('desktop')
  const boxOf = (n) => {
    if (!n) return null
    const r = n.getBoundingClientRect()
    return { x: Math.round(r.x), y: Math.round(r.y),
             w: Math.round(r.width), h: Math.round(r.height) }
  }
  const m = R.mounts || null
  /* ONE ROW SHAPE FOR ALL FIVE LISTS, so `rows`, `stale`, `purge`, `reloadable` and `unverified`
     cannot be read with four different ideas of what a row carries. `undefined` is mapped to null
     and never to a zero: a count that was never taken and a count of zero are two facts, and the
     null case is a clause of its own. */
  const rowOf = (r) => ({
    where: String(r.where), provider: r.provider === undefined ? null : String(r.provider),
    ok: r.ok === true, code: String(r.code || ''),
    build: String(r.build || ''), buildId: r.buildId === null ? null : String(r.buildId),
    buildFault: r.buildFault === undefined || r.buildFault === null ? null : String(r.buildFault),
    mismatched: r.mismatched === undefined || r.mismatched === null ? null : r.mismatched,
    checked: r.checked === undefined || r.checked === null ? null : r.checked,
    verified: r.verified === undefined ? null : r.verified,
    entries: r.entries === undefined ? null : r.entries,
  })
  return {
    estale,
    phase: String(R.phase || ''), state: String(R.state || ''),
    errors: (R.errors || []).map(String),
    build: R.build ? { manifest: R.build.manifest, id: R.build.id, files: R.build.files,
                       why: String(R.build.why || '') } : null,
    mounts: m === null ? null : {
      mixed: m.mixed === true, idDrift: m.idDrift === true,
      ids: (m.ids || []).map(String), pageId: m.pageId === null ? null : String(m.pageId),
      why: String(m.why || ''),
      stale: (m.stale || []).map(rowOf),
      /* ABSENT IS NOT EMPTY. `mountState` has an early return that publishes neither list, and a
         clause testing `purge == []` must not be satisfied by a page that published no `purge` at
         all — so a missing list arrives as null and fails the clause. */
      purge: m.purge === undefined ? null : m.purge.map(rowOf),
      reloadable: m.reloadable === undefined ? null : m.reloadable.map(rowOf),
      unverified: m.unverified === undefined ? null : m.unverified.map(rowOf),
      rows: (m.rows || []).map(rowOf),
    },
    alert: el === null ? null : {
      present: true, hidden: el.hidden === true,
      display: getComputedStyle(el).display, box: boxOf(el),
      textLen: el.textContent.length,
      insideDiag: diag !== null && diag.contains(el),
    },
    desktop: boxOf(desk),
    diagOpen: diag ? diag.open === true : null,
    liveClass: document.body.classList.contains('live'),
    innerHeight: window.innerHeight, innerWidth: window.innerWidth,
  }
})()"""

HEX64 = re.compile(r"^[0-9a-f]{64}$")


def px(box: dict, field: str):
    """One geometry field as an int, or `None` for a reading that is not there.

    EXPLICIT, BECAUSE `or` CANNOT CARRY A ZERO AND EVERY EDGE HERE IS AT ZERO. `int(box.get("y")
    or -1)` answers -1 for a banner at `y: 0`, so the first faulted world scored a banner that was
    measurably on screen — 60 px tall at the top of a 980 px viewport, 297 characters — as absent.
    A missing reading must be told apart from a reading of zero, which is this project's rule about
    a measured zero (333).
    """
    v = box.get(field)
    return None if v is None else int(v)


def score(r: dict) -> dict:
    """Every clause over one world's readings. A missing reading is False, never skipped."""
    build = r.get("build") or {}
    mounts = r.get("mounts")
    rows = (mounts or {}).get("rows") or []
    stale = (mounts or {}).get("stale") or []
    alert = r.get("alert") or {}
    box = alert.get("box") or {}
    desk = r.get("desktop") or {}
    estale = r.get("estale")
    refused = [row for row in rows if row.get("ok") is not True]
    mounted = [row for row in rows if row.get("ok") is True]
    vh = int(r.get("innerHeight") or 0)
    out = {}

    out["thePageReadTheOriginsBuildManifest"] = (
        build.get("manifest") == "present"
        and bool(HEX64.match(str(build.get("id") or "")))
        and int(build.get("files") or 0) > 0)

    # A REFUSED MOUNT CARRIES ITS BUILD ID TOO (`buildIdOf`, src/kernel/kernel.mjs), which is what
    # makes this a reading about the whole table rather than about the ones that worked.
    out["everyMountNamedTheBuildItCheckedAgainst"] = (
        bool(rows) and all(bool(HEX64.match(str(row.get("buildId") or ""))) for row in rows))

    out["everyProviderMountMounted"] = bool(rows) and not refused

    # SCORED OVER THE MOUNTS THAT MOUNTED, so a world that refuses one does not also move this: a
    # refused mount has no verification to report, and folding the two together would let one clause
    # pass over the other's failure.
    out["everyMountThatMountedVerifiedEveryObjectItRead"] = (
        bool(mounted)
        and all(row.get("build") == "verified"
                and row.get("verified") is not None
                and row.get("verified") == row.get("entries") for row in mounted))

    out["noMountWasRefusedForAMixedBuild"] = (
        mounts is not None and mounts.get("mixed") is False and not stale)

    # THE ERRNO BY NAME, THROUGH `errName`, AND THE TWO SETS COMPARED. "A mount was refused" and "a
    # mount was refused for a mixed build" are different facts: `bench-unreachable` refuses one with
    # no ESTALE anywhere, and that is the world that says the code is what the page keys on and not
    # the refusal.
    out["everyRefusedMountNamedEstale"] = (
        mounts is not None and isinstance(estale, str) and estale != ""
        and all(row.get("code") == estale for row in stale)
        and {row.get("where") for row in refused} == {row.get("where") for row in stale})

    # WHICH REMEDY THE PAGE SORTED THE REFUSAL INTO, read off `purge`/`reloadable` and the kernel's
    # `buildFault` field — never off the banner's words, which are under correction. The COUNTS are
    # asserted as the relation that defines each world and not as numbers: a subset is
    # `mismatched < checked` and a whole tree is `mismatched == checked`, so neither clause carries
    # a figure that would have to be edited when a provider table gains a row.
    purge = (mounts or {}).get("purge")
    reloadable = (mounts or {}).get("reloadable")

    def fault_rows(rows_in, want_fault):
        if not rows_in:
            return False
        for row in rows_in:
            got, bad, seen = row.get("buildFault"), row.get("mismatched"), row.get("checked")
            if got != want_fault or not isinstance(bad, int) or not isinstance(seen, int):
                return False
            if not 0 < bad <= seen:
                return False
            if want_fault == ALL_MISMATCH and bad != seen:
                return False
            if want_fault == MISMATCH and bad >= seen:
                return False
        return True

    out["aSubsetDisagreementIsSortedAsReloadable"] = (
        purge == [] and fault_rows(reloadable, MISMATCH)
        and {row.get("where") for row in (reloadable or ())} == {row.get("where")
                                                                 for row in stale})
    out["aWholeTreeDisagreementIsSortedAsAPurge"] = (
        reloadable == [] and fault_rows(purge, ALL_MISMATCH)
        and {row.get("where") for row in (purge or ())} == {row.get("where") for row in stale})

    # ...AND THE NULL CASE SAID EXPLICITLY. A refusal that is not a digest disagreement must carry
    # NO fault and NO counts: a zero in either would read as "nothing disagreed out of nothing
    # checked", which is a claim about builds that this refusal did not earn.
    not_digest = [row for row in refused
                  if row.get("where") not in {r.get("where") for r in stale}]
    out["aRefusalThatIsNoDigestFaultCarriesNoFaultOrCounts"] = (
        bool(not_digest)
        and all(row.get("buildFault") is None and row.get("mismatched") is None
                and row.get("checked") is None for row in not_digest))

    # A MOUNT THAT MOUNTED HAVING CHECKED NOTHING, while the page itself holds a manifest. No
    # refusal anywhere says so, which is why it needs a clause of its own: the digest gate is
    # disarmed and every other reading on this page is green.
    unverified = (mounts or {}).get("unverified")
    out["aMountThatCheckedNothingIsReportedUnverified"] = (
        bool(unverified) and bool(rows)
        and {row.get("where") for row in unverified} == {row.get("where") for row in rows}
        and all(row.get("ok") is True and (row.get("verified") or 0) == 0
                and (row.get("entries") or 0) > 0 for row in unverified)
        and build.get("manifest") == "present")

    ids = set((mounts or {}).get("ids") or ())
    page_id = (mounts or {}).get("pageId")
    # BOTH READINGS, AND THE EMPTY CASE SAID SEPARATELY. `no-manifest` has no id on either side, so
    # `ids` is empty and `pageId` is null — which is agreement and not a drift, and the page's own
    # `idDrift` says so. A subset test alone would also accept a page id the mounts never read.
    out["thePageAndItsMountsReadOneBuild"] = (
        mounts is not None and mounts.get("idDrift") is False
        and (not ids or (page_id is not None and ids == {page_id})))

    # "COSTS NO VIEWPORT" IS THE DESKTOP'S OWN HEIGHT AND NOT THE BANNER'S ZERO. `#alert` is a flex
    # item beside `#desktop`, so anything that left a box takes height off the element the taskbar
    # reserves its strip out of and every frame is clamped into — which is the same reading
    # `www/index.html`'s own comment gives for hiding the panel with `display`. Measured clean:
    # desktop 980 of a 980 px viewport.
    out["theBannerIsHiddenAndCostsNoViewport"] = (
        alert.get("present") is True and alert.get("hidden") is True
        and alert.get("display") == "none" and px(box, "h") == 0
        and vh > 0 and px(desk, "h") == vh)

    # ON SCREEN, IN THE VIEWPORT, AND NOT INSIDE THE COLLAPSED PANEL. Four readings, because
    # "visible" answers none of them on its own: a box with height can sit below the fold, and a
    # banner inside `#diag` is hidden by the product's own rule until something expands it.
    top, height = px(box, "y"), px(box, "h")
    out["theBannerIsOnScreenWithoutScrollingOrExpanding"] = (
        alert.get("present") is True and alert.get("hidden") is False
        and alert.get("display") != "none" and alert.get("insideDiag") is False
        and int(alert.get("textLen") or 0) > 0
        and height is not None and height > 0
        and top is not None and top >= 0
        and vh > 0 and top + height <= vh)

    out["theDesktopCameUpLive"] = (
        r.get("phase") == "live" and not r.get("errors")
        and (px(desk, "h") or 0) > 0)
    return out


def run(world: str, headed: bool) -> dict:
    root, page_path, plan = stage(world)
    httpd, port = serve_world(root, plan)
    result: dict = {"world": world, "root": str(root), "url": page_path, "readings": {}}
    try:
        args = () if headed else ("--headless=new",)
        with cdp.Browser(extra_args=args) as browser:
            page = browser.page()
            page.emulate_device(width=VIEW_W, height=VIEW_H, scale_factor=2, mobile=False)
            page.navigate("http://127.0.0.1:%d%s" % (port, page_path))
            # POLLED FOR A VERDICT AND NOT FOR A DURATION. `live()` sets `state` to 'done' and
            # `phase` to 'live' on the way out and the catch sets 'error', so a world with an
            # answer is read as soon as it has one; `usr-row-stale` has neither until every staged
            # program has timed out, which is what `SETTLE_S` is for.
            deadline = time.time() + SETTLE_S
            readings: dict = {}
            while time.time() < deadline:
                readings = page.evaluate(READINGS, await_promise=True) or {}
                if readings.get("phase") == "live":
                    break
                if readings.get("state") in ("done", "error", "aborted"):
                    break
                time.sleep(0.5)
            else:
                # A TIMEOUT CARRIES STATE. A stopped boot raises nothing anywhere, so the only way
                # to tell a slow one from a stuck one is to say what was being waited on.
                result["readings"]["timedOut"] = (
                    "no verdict within %.0fs: phase=%r state=%r mounts=%s"
                    % (SETTLE_S, readings.get("phase"), readings.get("state"),
                       "read" if readings.get("mounts") is not None else "not published"))
            # SETTLED AFTER THE VERDICT, because the banner is painted between `bootShell` and
            # `stageDesktop` and the layout it is read out of is the staged one.
            _M30.settle(page, 1200)
            readings = page.evaluate(READINGS, await_promise=True) or readings
            result["readings"].update(readings)
            result["readings"]["plan"] = plan.report()
            result["clauses"] = score(readings)
    finally:
        httpd.shutdown()
        httpd.server_close()

    # ---- the rig's own gates, after the measurement and before it is believed ------------------
    complaints = []
    if plan.splits_the_manifest:
        got = plan.report()
        if got["plainManifestReads"] < 1 or got["rangedManifestReads"] < 1:
            complaints.append(
                "the manifest's two readers were not both served (%s), so this world did not "
                "happen and its clauses scored something else. The page reads the manifest with a "
                "plain fetch and the kernel through `readRange`; if that stopped being true, fix "
                "the lever rather than dropping the clause." % got)
    if world == "bench-unreachable" and plan.report()["failedReads"] < 1:
        complaints.append(
            "nothing ever asked for %s, so no read was refused and the world did not happen"
            % plan.fail_path)
    want_refused = set(WORLDS[world][1])
    got_refused = {row.get("where") for row in
                   ((result["readings"].get("mounts") or {}).get("rows") or [])
                   if row.get("ok") is not True}
    if got_refused != want_refused:
        complaints.append(
            "this world declares that exactly %s is refused and the kernel refused %s. The clauses "
            "are blind to WHICH mount fell, so a falsified row landing on another mount would "
            "otherwise be scored as if it had landed here."
            % (sorted(want_refused) or ["nothing"], sorted(got_refused) or ["nothing"]))
    result["stale"] = complaints
    return result


def report(result: dict) -> int:
    world = result["world"]
    want = dict(zip(CLAUSES, (EXPECT[c][ALL_WORLDS.index(world)] for c in CLAUSES)))
    clauses = result["clauses"]
    print(json.dumps(result["readings"], indent=2, sort_keys=True, default=str))
    print("\n--world %s — %s" % (world, WORLDS[world][0]))
    wrong = 0
    for name in CLAUSES:
        got = clauses.get(name)
        agree = got == want[name]
        wrong += 0 if agree else 1
        print("  %-4s %-52s read %-5s declared %s"
              % ("ok" if agree else "RED", name, got, want[name]))
    if result["stale"]:
        print("\n  STALE AS A RIG:", file=sys.stderr)
        for line in result["stale"]:
            print("    %s" % line, file=sys.stderr)
    print("\n%d of %d clauses read what this world declares" % (len(CLAUSES) - wrong, len(CLAUSES)))
    return wrong


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--world", choices=ALL_WORLDS, help="one world instead of all of them")
    ap.add_argument("--worlds", action="store_true",
                    help="print what each world is and which clauses it moves, and exit")
    ap.add_argument("--prove-failure", action="store_true",
                    help="run every world against a DELIBERATELY WRONG matrix and require every "
                         "world to report red. Exit 0 when the proof SUCCEEDED, which is "
                         "scripts/check.py's convention")
    ap.add_argument("--headed", action="store_true")
    args = ap.parse_args(argv)
    audit_matrix()

    if args.worlds:
        for name in ALL_WORLDS:
            why, refused = WORLDS[name]
            i = ALL_WORLDS.index(name)
            false_here = [c for c in CLAUSES if not EXPECT[c][i]]
            print("--world %s\n  %s\n  refuses: %s\n  declares FALSE: %s\n"
                  % (name, why, ", ".join(refused) or "nothing",
                     ", ".join(false_here) or "nothing"))
        return 0

    if args.prove_failure:
        # THE SCORER PUT TO ITS OWN TEST. There is no expectation to invert here — a world's
        # declared values are already both polarities — so what has to be shown is that a wrong
        # declaration is REPORTED. Every value is flipped, so every world must come back with every
        # clause red; a world that comes back clean means the scorer is reading nothing.
        flipped = {c: tuple(not v for v in EXPECT[c]) for c in CLAUSES}
        saved = dict(EXPECT)
        EXPECT.update(flipped)
        try:
            quiet = []
            for name in ALL_WORLDS:
                got = run(name, args.headed)
                wrong = report(got)
                if wrong != len(CLAUSES):
                    quiet.append("%s reported %d of %d red under a fully inverted matrix"
                                 % (name, wrong, len(CLAUSES)))
        finally:
            EXPECT.update(saved)
        if quiet:
            print("\n" + "\n".join(quiet), file=sys.stderr)
            print("the proof FAILED: a world the scorer should have called red came back quiet",
                  file=sys.stderr)
            return 4
        print("\nevery world reported every clause red under an inverted matrix")
        return 0

    names = (args.world,) if args.world else ALL_WORLDS
    wrong = 0
    stale = 0
    for name in names:
        got = run(name, args.headed)
        wrong += report(got)
        stale += 1 if got["stale"] else 0
    print("\n%d world(s), %d clause(s) disagreeing with the matrix, %d stale"
          % (len(names), wrong, stale))
    if stale:
        return 3
    return 0 if not wrong else 1


if __name__ == "__main__":
    raise SystemExit(main())
