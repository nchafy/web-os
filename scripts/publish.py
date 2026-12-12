#!/usr/bin/env python3
"""Assemble the PRODUCT: one directory whose root is the operating system and which holds nothing
else.

    scripts/publish.py                      # -> build/publish
    scripts/publish.py --out /tmp/site      # ...somewhere else
    scripts/publish.py --omit src           # a control: the page must then fail to boot
    scripts/publish.py --json               # the manifest and the verdict, machine-readable
NOT A BUILD STEP. Nothing is compiled, bundled, minified or rewritten: every file is copied BYTE
FOR BYTE (`theServedBytesAreTheRepoBytes` in `bench/m30-endpoint/probe.py` asserts it) and no path
inside a file is edited. This script SELECTS, which is the one operation a static host does not
offer. `scripts/serve.py`'s `--root` default MUST stay `REPO`: `www/m0.html` imports `/src/abi.mjs`
and `/bench/...` and cannot be served from `./www` (341(a)).

Neither existing directory is the product. Rooted at the repository, `/` is a listing and `docs/`,
`bench/`, `mockups/`, `scripts/` and every `.md` are fetchable. Rooted at `www/`, `/src/abi.mjs`
404s because `src/` is above `www/`.

THE CLOSURE CANNOT BE DERIVED FROM IMPORTS. A static scan from `www/index.html` reaches `www/` and
`src/` and stops; the running kernel also fetches by URL at run time — `/src/kernel/kernel.mjs` as
a Worker (`www/pagekernel.mjs`), `/src/libos/process.mjs` as every process's Worker (`RUNTIME_URL`,
`src/kernel/kernel.mjs`), every `path:` row of `USR_ENTRIES`/`ETC_ENTRIES`/`BENCH_ENTRIES`
(`src/kernel/providerfs.mjs`) through `urlFor("local", path)` (`src/kernel/providers.mjs`), and
`/src/libos/` as a PREFIX, where the process realm's CSP is delivered (`serve.py`'s
`PROCESS_REALM_PREFIX`, `PROGRAM_IMPORTS` in `src/kernel/exec.mjs`).

Four `path:` rows are under `bench/`, and `www/shell.mjs`'s `bootShell` passes `bench: 1` for every
page including the landing desktop — so `/bench` is a mount of the product and `ls /` lists it. A
manifest without them still BOOTS: the kernel records `/bench not mounted` and carries on, the
silent half-product a static scan would have shipped. `--omit providers` is that world and
`theKernelMountedEveryTreeItAdds` is the clause that sees it. So the rows are DERIVED from
`providerfs.mjs`, and a row whose file is missing REFUSES the assembly rather than shrinking the
manifest.

`build.json` IS GENERATED AND IS NOT IN THE REPOSITORY. A deploy is not atomic across objects and a
boot reads dozens, so a page can link one build's module against another's and fail at link time
(358). The manifest digests every other published file, so a reader of the deployed bytes can tell
whether they belong to one build. The id is derived HERE and nowhere else: `src/abi.mjs`'s
`parseBuildManifest` reads it and never recomputes it.

`_headers` IS GENERATED, NEVER WRITTEN, from `serve.py`'s `ISOLATION_HEADERS` — a hand-written copy
beside it is what 341(b) is about. It sits at the publish root because that is where Cloudflare
Pages and Netlify read it. STILL OWED: `serve.py` does not READ it, so the two agree by derivation
and not by reading one artifact, and 341 is half closed.

TWO RULES, NOT ONE, because M6 is two halves and only one travels in the code.
`src/libos/lockdown.mjs` strips the bindings and ships with the files; the process realm's CSP is a
RESPONSE HEADER, so it existed only where `serve.py` sent it. Every deployed process realm's module
loader was therefore unbounded — `eval`, `new Function`, computed `import(expr)` — while every
registered check, which serves `serve.py`, stayed green. A WIDER RULE WOULD BREAK THE SYSTEM rather
than merely over-apply: `connect-src 'none'` on `/src/kernel/kernel.mjs` stops the kernel fetching
providers, and on the document stops it loading. Hence one rule carrying the policy and a `/*` rule
carrying none, asserted as two clauses with `--control headers-without-csp` and
`--control headers-csp-everywhere`.

RESIDUAL RISK, NOT A SETTLED FACT. `serve.py` tests the RESOLVED FILE and deliberately not the
request's spelling, because a review measured `GET /%2fsrc/libos/process.mjs` serving realm bytes
with no policy (`_in_process_realm`'s docstring carries it). A host's `_headers` matcher is a PATH
matcher, so the two agree only as far as the host normalizes before matching AND serves by the same
normalization. Cloudflare documents neither jointly
(https://developers.cloudflare.com/workers/static-assets/headers/) and it was not measured against
the deployed origin. If they disagree the failure is silent in the direction that matters: realm
bytes served without the policy.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import re
import shutil
import sys

HERE = pathlib.Path(__file__).resolve()
REPO = HERE.parent.parent
sys.path.insert(0, str(HERE.parent))

import serve as serve_mod  # noqa: E402  (scripts/ is on the path above)


#: The product's one document. Copied to the publish root as `index.html`, UNCHANGED: it names
#: exactly one absolute path of its own, `'/www/shell.mjs'` (www/index.html:230), which is present
#: under `www/` in the assembled tree — so serving it from `/` needs no path edit and no host
PAGE = "www/index.html"

#: WHERE THE PAGE LANDS. The root, and only the root: there is deliberately no `www/index.html` in
#: the publish tree, so the product has exactly ONE document and `/www/` is not a second address
#: for it. `onlyOneDocumentIsPublished` is the clause.
PAGE_AS = "index.html"

#: WHOLE TREES. `src/` is the operating system — the ABI, the filesystem codecs, the kernel, the
#: libos, the window manager, the programs in `/usr/bin` and the data `/usr` mounts — and all of it
#: is reached by URL at run time. `www/` is NOT a tree here: it is the closure of `PAGE` (below),
#: because the twenty-nine milestone proof pages under it are the harness and not the product.
TREES = ("src",)

#: Suffixes no tree copy publishes. Prose is not the product; `src/README.md` is the only hit today
#: and `noMarkdownIsPublished` is the clause.
TREE_SKIP_SUFFIXES = (".md",)

#: WHERE THE RUN-TIME-ONLY PATHS ARE DECLARED. Parsed for every `path:` row, which is the three
#: provider manifests at once: a fourth added later needs no edit here.
PROVIDER_MANIFEST = "src/kernel/providerfs.mjs"

#: The one module the kernel and a process share, and so the one place a name both sides spell is
#: declared. Parsed for `BUILD_MANIFEST` below.
ABI_MODULE = "src/abi.mjs"

#: The file the deployed origin reads for response headers, and the rule that matches every path.
HEADERS_AS = "_headers"
HEADERS_RULE = "/*"

#: ...and the SECOND rule: the process realm, and only the process realm. Derived from
#: `scripts/serve.py`'s `PROCESS_REALM_PREFIX`, which is the one definition of where the realm
#: lives — a literal `/src/libos/*` here would be the second copy, and the one that goes stale
#: silently because a rule matching nothing sends no header and raises nothing.
PROCESS_REALM_RULE = serve_mod.PROCESS_REALM_PREFIX + "*"

#: Roots `--omit` understands, each a control rather than an option.
OMITTABLE = ("page", "src", "providers", "headers")

#: Prefixes a published file must not reference. A reference here is a LEAK — the product naming a
#: file only the repository has — and is reported separately from a DANGLING one, because the two
#: are different mistakes: a leak means the manifest is too narrow for the code, a dangling
#: reference means the code names something nothing has.
NON_PRODUCT_PREFIXES = ("docs/", "scripts/", "mockups/")

#: WHAT A SCANNED REFERENCE LOOKS LIKE. A leading slash is required, which is what separates a URL
#: this server must answer from a path INSIDE the OS's own filesystem — `/usr/bin/ls` and
#: `/home/nchafy` are not files of this repository and must not be looked for.
REF = re.compile(
    r"/(?:www|src|bench|mockups|docs|scripts)/"
    r"[A-Za-z0-9_./-]+\.(?:mjs|js|html|png|rgba|txt|json|deb|desktop|wasm|css|py|md)")

#: Text this scan reads. A `.png` names nothing.
SCANNED_SUFFIXES = (".mjs", ".html")

#: THE ONE REFERENCE THE PRODUCT MAY CARRY TO A FILE IT DOES NOT PUBLISH, AND IT CARRIES A GUARD
#: SO IT CANNOT BECOME A STALE ALLOWANCE.
#:
#: `bench/m6-realm/program.mjs` is a mounted provider row (`BENCH_ENTRIES`), so it IS published —
#: and inside it the `sharedWorker` row is an ATTACK that must be refused: `src/libos/lockdown.mjs`
#: deletes `SharedWorker` from a process realm, so the constructor throws and the URL is never
#: fetched. Publishing the fixture would be publishing a target for a capability that does not
#: exist; leaving it out is correct and the dangling reference is the shape of the refusal.
#:
#: `guard` IS WHAT RETIRES THE ROW. If `SharedWorker` ever stops being stripped, the constructor
#: reaches the network, the 404 becomes a real defect, and this assembly REFUSES — which is the
#: difference between a reasoned exemption and `KNOWN_RED` left in a file nobody re-reads.
UNFETCHED = (
    {"ref": "/bench/m6-realm/csp-shared.mjs",
     "why": "an attack fixture for a SharedWorker a process realm cannot construct",
     "guard": ("src/libos/lockdown.mjs", '"SharedWorker"')},
    {"ref": "/bench/m6-realm/csp-classic.js",
     "why": "an attack fixture for an importScripts a process realm does not have",
     "guard": ("src/libos/lockdown.mjs", '"importScripts"')},
)


class Refused(SystemExit):
    """The assembly refused, naming what it could not resolve. Never a partial publish."""

    def __init__(self, why: str) -> None:
        super().__init__("publish.py: %s" % why)


def abi_const(name: str) -> str:
    """A string `export const` of `ABI_MODULE`, by name. Refuses rather than guessing a default."""
    text = (REPO / ABI_MODULE).read_text(encoding="utf-8")
    hit = re.search(r'export const %s = "([^"]*)";' % re.escape(name), text)
    if not hit:
        raise Refused(
            "%s declares no `export const %s = \"...\"`, so the name both sides spell could not be "
            "derived. Fix this parse rather than writing a literal beside it." % (ABI_MODULE, name))
    return hit.group(1)


#: WHERE THE BUILD MANIFEST LANDS, as a publish-root-relative name. DERIVED from the path the
#: product fetches, because a literal here is the copy that goes stale in silence: `publish.py`
#: would write a name nothing reads, `parseBuildManifest` answers `null` for an absent manifest by
#: design, and the boot would go unverified with no error anywhere.
BUILD_AS = abi_const("BUILD_MANIFEST").lstrip("/")

#: ...and the THIRD rule: the build manifest, and only it. A cached manifest describing a tree that
#: has since been redeployed mismatches every object and would refuse every mount — a total outage
#: where the mixed read it catches is intermittent. So the one file whose staleness is fatal is the
#: one file the deployed origin is told not to store (359).
BUILD_RULE = "/" + BUILD_AS


def digest_of(path: pathlib.Path) -> str:
    """A file's sha256, as hex."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build_id(files: dict[str, str]) -> str:
    """The build id for a `{path: digest}` listing: sha256 over `"<path>\\n<digest>\\n"` per row, in
    sorted path order, UTF-8.

    A CONTENT ID AND DELIBERATELY NOT A GIT SHA. `publish.py` copies the working tree, so a git sha
    would name a commit these bytes may not be. Identical input gives an identical id and any
    published byte changing changes it.

    THE ONE DERIVATION, in the one language that publishes. `src/abi.mjs` reads the id and never
    recomputes it, so a second implementation could only disagree. A Python reader of a published
    tree imports this rather than restating the format.
    """
    acc = hashlib.sha256()
    for path in sorted(files):
        acc.update(("%s\n%s\n" % (path, files[path])).encode("utf-8"))
    return acc.hexdigest()


def write_build(out: pathlib.Path) -> dict:
    """Digest the published tree, write `BUILD_AS` into it, and return the manifest as written.

    THE TREE IS RE-READ AND THE PLAN IS NOT TRUSTED. The digest has to describe the bytes a host
    will serve: a copy that wrote short would otherwise be certified by the plan that asked for it.

    `_headers` IS IN IT. A `_headers` from another build drops COOP/COEP or the realm's policy, so
    it is exactly as dangerous as a module from one. Only `BUILD_AS` is left out, and only because
    it cannot carry its own digest.
    """
    files = {}
    for path in sorted(out.rglob("*")):
        if not path.is_file():
            continue
        rel = str(path.relative_to(out))
        if rel == BUILD_AS:
            continue
        files[rel] = digest_of(path)
    if not files:
        raise Refused(
            "the published tree holds no files, so %s would certify nothing. An empty `files` map "
            "tells a reader every object it holds belongs to this build, which is the opposite of "
            "what the manifest is for — fix the omissions rather than publishing an id over "
            "nothing." % BUILD_AS)

    doc = {"id": build_id(files), "files": files}
    (out / BUILD_AS).write_text(json.dumps(doc, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return doc


def provider_rows(text: str) -> tuple[str, ...]:
    """Every `path:` row of the provider manifests, in file order, de-duplicated.

    REFUSES AN EMPTY RESULT. A regex that stops matching because the manifest was rewritten would
    otherwise publish a tree with no programs in it and report success — `check_landing`'s
    `_landing_facts` refuses the same way, for the same reason.
    """
    rows = tuple(dict.fromkeys(re.findall(r'path:\s*"([^"]+)"', text)))
    if not rows:
        raise Refused(
            "%s holds no `path: \"...\"` rows, so the run-time manifest could not be derived. "
            "The provider manifests moved or were rewritten; fix this parse rather than "
            "publishing a tree with no /usr in it." % PROVIDER_MANIFEST)
    return rows


def page_closure(entry: str) -> tuple[str, ...]:
    """`entry` and every file under `www/` it transitively names, by absolute URL.

    The `/src/...` references it finds are deliberately NOT returned: `src/` is a whole tree in
    `TREES`, and a closure that also listed its own members would be two answers to one question.
    """
    seen: dict[str, None] = {}
    todo = [entry]
    while todo:
        rel = todo.pop()
        if rel in seen:
            continue
        seen[rel] = None
        path = REPO / rel
        if not path.is_file():
            raise Refused("%s is named by the product's page closure and is not a file" % rel)
        if path.suffix not in SCANNED_SUFFIXES:
            continue
        for hit in REF.findall(path.read_text(encoding="utf-8", errors="replace")):
            ref = hit.lstrip("/")
            if ref.startswith("www/") and ref not in seen:
                todo.append(ref)
    return tuple(sorted(seen))


def tree_files(root: str) -> tuple[str, ...]:
    """Every publishable file under `root`, relative to the repo. Dot-prefixed names and
    `TREE_SKIP_SUFFIXES` are left behind — `scripts/serve.py` 404s the first already, and the
    deployed host would not."""
    base = REPO / root
    if not base.is_dir():
        raise Refused("%s is in TREES and is not a directory" % root)
    out = []
    for path in sorted(base.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(REPO)
        if any(part.startswith(".") for part in rel.parts):
            continue
        if path.suffix in TREE_SKIP_SUFFIXES:
            continue
        out.append(str(rel))
    return tuple(out)


def headers_blocks() -> tuple[tuple[str, tuple[str, ...]], ...]:
    """`_headers` as `(rule, header lines)`, DERIVED from `scripts/serve.py` and never written out.

    THE BROAD RULE FIRST, THE NARROW ONES AFTER, AND THE ORDER IS NOT COSMETIC. A host applies the
    rules in file order and JOINS a repeated header name with a comma, so each narrow rule must
    carry a name `/*` does not. `Content-Security-Policy` appears exactly once across all three for
    that reason, and `Cache-Control` once; `bench/m30-endpoint/probe.py` asserts both.
    """
    return (
        (HEADERS_RULE, tuple("%s: %s" % pair for pair in serve_mod.ISOLATION_HEADERS)),
        (PROCESS_REALM_RULE,
         ("Content-Security-Policy: %s" % serve_mod.PROCESS_REALM_CSP,)),
        (BUILD_RULE, ("Cache-Control: %s" % serve_mod.NO_STORE,)),
    )


def headers_text() -> str:
    """The bytes of `_headers`. A blank line between rules, which is the documented shape."""
    out: list[str] = []
    for rule, lines in headers_blocks():
        if out:
            out.append("")
        out.append(rule)
        out += ["  %s" % line for line in lines]
    return "\n".join(out) + "\n"


def manifest(omit: tuple[str, ...]) -> dict:
    """What this run publishes: `{dest: source}` plus the generated files, with the omissions."""
    files: dict[str, str] = {}
    rows: dict[str, tuple[str, ...]] = {}

    if "page" not in omit:
        closure = page_closure(PAGE)
        rows["page"] = closure
        files[PAGE_AS] = PAGE
        for rel in closure:
            if rel != PAGE:
                files[rel] = rel

    for root in TREES:
        if root in omit:
            rows[root] = ()
            continue
        got = tree_files(root)
        rows[root] = got
        for rel in got:
            files[rel] = rel

    if "providers" not in omit:
        text = (REPO / PROVIDER_MANIFEST).read_text(encoding="utf-8")
        got = provider_rows(text)
        rows["providers"] = got
        missing = [rel for rel in got if not (REPO / rel).is_file()]
        if missing:
            raise Refused(
                "%d provider manifest row(s) name a file that is not in the tree: %s. The OS would "
                "fetch them at boot, so the manifest is wrong or the files are gone — this is not "
                "shrinkable to what resolved." % (len(missing), ", ".join(missing[:6])))
        for rel in got:
            files[rel] = rel
    else:
        rows["providers"] = ()

    generated: dict[str, str] = {}
    if "headers" not in omit:
        generated[HEADERS_AS] = headers_text()

    return {"files": files, "generated": generated, "rows": rows, "omitted": list(omit)}


def verify(out: pathlib.Path) -> list[dict]:
    """Every absolute reference in the published text, scored against the published tree.

    THE STATIC HALF ONLY, and saying so is the point. This cannot see a provider row, a Worker URL
    built from a constant, or anything the kernel fetches by a name it computes — which is why
    `bench/m30-endpoint/probe.py` BOOTS the assembled directory instead of trusting this.
    """
    allowed = set()
    for row in UNFETCHED:
        rel, needle = row["guard"]
        text = (REPO / rel).read_text(encoding="utf-8", errors="replace")
        if needle not in text:
            raise Refused(
                "%s no longer contains %s, so the UNFETCHED allowance for %s has expired: that "
                "reference would now be fetched and would 404. Publish the file or remove the "
                "reference — do not widen this allowance." % (rel, needle, row["ref"]))
        allowed.add(row["ref"])

    bad = []
    for path in sorted(out.rglob("*")):
        if not path.is_file() or path.suffix not in SCANNED_SUFFIXES:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        for num, line in enumerate(text.splitlines(), 1):
            for hit in REF.findall(line):
                ref = hit.lstrip("/")
                if hit in allowed:
                    continue
                if ref.startswith(NON_PRODUCT_PREFIXES):
                    bad.append({"kind": "leak", "ref": hit,
                                "in": str(path.relative_to(out)), "line": num})
                elif not (out / ref).is_file():
                    bad.append({"kind": "dangling", "ref": hit,
                                "in": str(path.relative_to(out)), "line": num})
    return bad


def reusable(out: pathlib.Path) -> bool:
    """May this script delete `out`? Only if it is empty, or is something this script wrote.

    A publish directory must be replaced and
    never merged (a file dropped from the manifest would otherwise still be served), and those two
    requirements meet exactly here: replace what this wrote, refuse everything else.
    """
    if not out.exists():
        return True
    if not out.is_dir():
        return False
    if not any(out.iterdir()):
        return True
    # EITHER MARKER AND NOT BOTH, because `--omit` can take one of them away: a second
    # `--omit headers` run would otherwise refuse the directory its own first run produced.
    return (out / PAGE_AS).is_file() or (out / HEADERS_AS).is_file()


def publish(out: pathlib.Path, omit: tuple[str, ...]) -> dict:
    plan = manifest(omit)
    if not reusable(out):
        raise Refused(
            "%s is not empty and does not look like a publish directory (no %s beside a %s), so "
            "it will not be replaced. Point --out at a new or previously published directory."
            % (out, PAGE_AS, HEADERS_AS))

    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for dest, src in sorted(plan["files"].items()):
        target = out / dest
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(REPO / src, target)
    for dest, text in sorted(plan["generated"].items()):
        (out / dest).write_text(text, encoding="utf-8")
    # LAST, because it digests what the lines above wrote.
    build = write_build(out)

    published = sorted(str(p.relative_to(out)) for p in out.rglob("*") if p.is_file())
    docs = [rel for rel in published if rel.endswith(".html")]
    report = {
        "out": str(out),
        "omitted": list(omit),
        "files": len(published),
        "bytes": sum((out / rel).stat().st_size for rel in published),
        "documents": docs,
        "markdown": [rel for rel in published if rel.endswith(".md")],
        "rows": {name: len(got) for name, got in plan["rows"].items()},
        "generated": sorted([*plan["generated"], BUILD_AS]),
        # THE ID, so a caller reads it off the run rather than re-parsing the file it just wrote.
        "build": {"at": BUILD_AS, "id": build["id"], "files": len(build["files"])},
        "page": {"from": PAGE, "to": PAGE_AS},
        "pageClosure": list(plan["rows"].get("page", ())),
        "providerRows": list(plan["rows"].get("providers", ())),
        "trees": {root: len(plan["rows"].get(root, ())) for root in TREES},
        "unresolved": verify(out),
    }
    return report


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument(
        "--out", default=str(REPO / "build" / "publish"),
        help="the publish directory. Replaced, never merged. The default is under `build/`, which "
             "`.gitignore` already ignores, so an assembled product is never committed.")
    ap.add_argument(
        "--omit", action="append", default=[], choices=OMITTABLE, metavar="ROOT",
        help="leave a manifest root out, to prove a gate fails without it. One of: %s. This is "
             "`serve.py --no-isolation`'s role, not an option a product build uses."
             % ", ".join(OMITTABLE))
    ap.add_argument("--json", action="store_true", help="print the report as JSON and nothing else")
    args = ap.parse_args(argv)

    out = pathlib.Path(args.out).resolve()
    if out == REPO or REPO in out.parents and out.name in ("src", "www", "bench", "docs",
                                                           "scripts", "mockups"):
        print("publish.py: refusing to write the product over %s" % out, file=sys.stderr)
        return 2
    report = publish(out, tuple(dict.fromkeys(args.omit)))

    if args.json:
        print(json.dumps(report, indent=2, sort_keys=True))
    else:
        print("publish.py: %s" % report["out"])
        print("publish.py: %d files, %.1f MiB, %d document(s): %s"
              % (report["files"], report["bytes"] / (1 << 20),
                 len(report["documents"]), ", ".join(report["documents"]) or "none"))
        print("publish.py:   page      %s -> /%s (%d file(s) under www/)"
              % (PAGE, PAGE_AS, len(report["pageClosure"])))
        for root, count in report["trees"].items():
            print("publish.py:   tree      %s/ (%d file(s))" % (root, count))
        print("publish.py:   providers %d row(s) derived from %s"
              % (len(report["providerRows"]), PROVIDER_MANIFEST))
        print("publish.py:   generated %s" % (", ".join(report["generated"]) or "none"))
        print("publish.py:   build     %d file(s) digested, id %s"
              % (report["build"]["files"], report["build"]["id"]))
        if report["omitted"]:
            print("publish.py: OMITTED %s — this is a control build, not a product"
                  % ", ".join(report["omitted"]))
        print("publish.py: serve it with   scripts/serve.py --root %s" % report["out"])
    if report["unresolved"] and not report["omitted"]:
        print("publish.py: %d unresolved reference(s) in the published text:"
              % len(report["unresolved"]), file=sys.stderr)
        for row in report["unresolved"][:20]:
            print("publish.py:   %s %s (%s:%d)"
                  % (row["kind"], row["ref"], row["in"], row["line"]), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
