#!/usr/bin/env python3
"""Static server that sends the two headers the kernel cannot exist without.

`SharedArrayBuffer` is only constructible in a cross-origin isolated context, and the whole
syscall channel is a SAB.

    Cross-Origin-Opener-Policy: same-origin
    Cross-Origin-Embedder-Policy: require-corp

`require-corp` and not `credentialless`: credentialless is Chrome 96 / Firefox 119 / Safari
never, so it is a relaxation and never a plan. See docs/CONSTRAINTS.md constraint 31.

Usage:
    scripts/serve.py                 # serve the REPOSITORY ROOT on 8000; preflight at /www/
    scripts/serve.py --port 8771 --root www
    scripts/serve.py --name feature-x  # a REVIEW server: http://feature-x.localhost:<derived>/www/
                                     # and every page it serves is titled `feature-x`, so the tab
                                     # names the tree. See `review_port` and `Handler.review_name`
    scripts/serve.py --no-isolation  # deliberately omit the headers, to prove a check fails
    scripts/serve.py --ignore-range  # answer a ranged GET with the whole object, as the deployed
                                     # Cloudflare origin does (RFC 9110 §14.2)
    scripts/serve.py --cacheable     # send no `Cache-Control`, so a rig measuring BROWSER-CACHE
                                     # behaviour has an origin that can fill one (385)
"""

from __future__ import annotations

import argparse
import os
import re
import sys
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

#: Sent on every response, including errors. A header set on only the document is not enough:
#: a worker script fetched without COEP is a worker that cannot hold a SAB.
ISOLATION_HEADERS = (
    ("Cross-Origin-Opener-Policy", "same-origin"),
    ("Cross-Origin-Embedder-Policy", "require-corp"),
)

#: Every response under this prefix carries the process realm's policy. A PREFIX and not the one
#: filename, because `src/libos/` IS the process realm in file form (CLAUDE.md) — and because the
#: worker's entry path is `src/kernel/kernel.mjs`'s business (`RUNTIME_URL`), so a server that
#: named the file would be a second copy of a constant the kernel owns.
PROCESS_REALM_PREFIX = "/src/libos/"

#: The ONE answer to "which files may edit mode write". Derived from `publish.py`'s `provider_rows`,
#: which parses every `path:` row out of `src/kernel/providerfs.mjs` and REFUSES an empty parse —
#: so this is the same list the published manifest is built from, and a file that is not part of
#: `/usr` is not writable here however it is spelled.
#:
#: Membership and not A traversal check, and that is the whole defence: `..`, a symlink, an absolute
#: path and a percent-encoded separator are all refused by not being in the list, so there is no
#: normalization bug to get right. `_edit_target` still resolves and re-checks containment, because
#: a row that is itself a symlink out of the tree would otherwise pass membership.
def edit_paths(root: str) -> frozenset[str]:
    """`provider_rows` over the manifest in the tree being SERVED, cached per root.

    Imported from `publish.py` rather than re-parsed. A second regex over the same manifest is the
    copy that goes stale, and the direction it goes stale in is the dangerous one: a stale list
    refuses a row the kernel will happily hold dirty bytes for, so a save reports success and the
    file on disk never changes.

    The served root and not `REPO`. `--root` can point at another tree, and the manifest that
    decides what `/usr` holds is that tree's — reading this file's own repository would allowlist
    rows the served tree does not have and refuse rows it does.
    """
    cache = getattr(edit_paths, "_cached", None)
    if cache is None:
        cache = {}
        edit_paths._cached = cache
    if root not in cache:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from publish import PROVIDER_MANIFESTS, provider_rows  # noqa: PLC0415
        # BOTH manifests, as `publish.py` parses both: a row this allowlist cannot see is a save
        # edit mode refuses on a file that is plainly part of the shipped desktop.
        text = []
        for rel in PROVIDER_MANIFESTS:
            with open(os.path.join(root, rel), encoding="utf-8") as fh:
                text.append(fh.read())
        cache[root] = frozenset(provider_rows("\n".join(text)))
    return cache[root]


def read_ceiling_cached() -> int:
    """`READ_CEILING`, via `publish.py`'s reader rather than a number repeated here.

    The bound a PUT is checked against must be the bound the MOUNT reads back with, or edit mode
    accepts a file the next boot refuses — a save that reports success and disappears.
    """
    cached = getattr(read_ceiling_cached, "_cached", None)
    if cached is None:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from publish import read_ceiling  # noqa: PLC0415
        cached = read_ceiling()
        read_ceiling_cached._cached = cached
    return cached

#: What this server sends on everything, and what the deployed `_headers` sends on the build
#: manifest alone. Named so the two cannot disagree about that one file: a cached manifest
#: describing a tree that has since been redeployed mismatches every object and would refuse every
#: mount, which is a worse failure than the mixed read it exists to catch (359).
NO_STORE = "no-store"

#: The repository root, resolved from this file rather than the caller's cwd.
ABI_MODULE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src", "abi.mjs")


def abi_const(name: str) -> str:
    """A string `export const` of `src/abi.mjs`, by name. Refuses rather than guessing a default.

    Here and NOT in `scripts/publish.py`, which is the only other caller, because `publish.py`
    imports this module and not the other way round. One parse of the ABI, in the file the import
    direction allows.
    """
    with open(ABI_MODULE, encoding="utf-8") as handle:
        text = handle.read()
    hit = re.search(r'export const %s = "([^"]*)";' % re.escape(name), text)
    if not hit:
        raise RuntimeError(
            "src/abi.mjs declares no `export const %s = \"...\"`, so the name both sides spell "
            "could not be derived. Fix this parse rather than writing a literal beside it." % name)
    return hit.group(1)


def abi_number(name: str) -> int:
    """A numeric `export const` of `src/abi.mjs`, by name. Refuses rather than guessing a default.

    BESIDE `abi_const` AND NOT INSIDE IT, because the return types differ and a caller that got
    either would have to test which it holds. The need is the same and the parse is the same file:
    one place where Python reads a figure the ABI owns, so a rig waiting out a timeout waits for the
    ABI's own and not for a copy of it (`bench/m38-screensaver/product.py`).

    INTEGERS ONLY, which every numeric constant this is wanted for is. A float would parse and then
    mean that some caller is reading a derived figure out of source text instead of asking the
    module, which is a different problem and should be loud rather than accommodated.
    """
    with open(ABI_MODULE, encoding="utf-8") as handle:
        text = handle.read()
    hit = re.search(r"export const %s = (-?\d+);" % re.escape(name), text)
    if not hit:
        raise RuntimeError(
            "src/abi.mjs declares no `export const %s = <integer>`, so the figure both sides spell "
            "could not be derived. Fix this parse rather than writing a literal beside it." % name)
    return int(hit.group(1))


#: The one path that keeps `no-store` even under `--cacheable`. DERIVED from the path the product
#: fetches, because a literal here is the copy that goes stale in silence: rename the ABI's
#: `BUILD_MANIFEST` and `publish.py`'s `BUILD_RULE` follows while this exemption quietly stops
#: matching, so a local origin serves the manifest cacheable and a cache rig reads a stale manifest
#: across two launches — constraint 359's mixed read with every clause green. Spelled relative, as
#: a request path arrives.
BUILD_MANIFEST_PATH = abi_const("BUILD_MANIFEST").lstrip("/")

#: Where edit mode answers: `GET` is the kernel's capability probe and `PUT <prefix><provider path>`
#: is the write. DERIVED through `abi_const` for `BUILD_MANIFEST_PATH`'s reason, and this pair goes
#: stale in the worst direction of all of them — a server answering a prefix the kernel does not
#: probe mounts `/usr` read-only and loses every save, with no error on either side.
EDIT_PREFIX = abi_const("EDIT_PREFIX")

#: Where a host directory mount answers. Derived for `EDIT_PREFIX`'s reason; the two are separate
#: prefixes because they rest on different safety properties — membership in a manifest there,
#: containment under a served root here — and one parse serving both would reach both guarantees.
HOST_PREFIX = abi_const("HOST_PREFIX")

#: WHERE THE STORAGE FLAG LIVES IN A PUBLISHED BUNDLE, and the one definition of that path.
#:
#: IT IS HERE AND NOT IN `scripts/publish.py` BECAUSE THREE READERS NEED IT AND ONLY THIS MODULE IS
#: IMPORTED BY ALL OF THEM: `publish.py` writes the file, `scripts/check.py` declares its 404 as
#: EXPECTED, and `www/index.html` fetches it. `publish.py` imports this module already — that is how
#: `_headers` is derived from `ISOLATION_HEADERS` — and `check.py` imports this module and not that
#: one. A literal in each would be three copies of one path, and the third would go stale silently:
#: an allowance for a name nothing requests is a 404 pre-forgiven for the wrong path (395).
#:
#: THE REPOSITORY HAS NO SUCH FILE, so this server 404s it and that is the LOCAL answer rather than a
#: defect — absence is what tells `www/index.html` it is in a developer's tree.
BUILDCONF_PATH = "www/buildconf.mjs"

#: M6's second half. A Content-Security-Policy on the response that CREATES the process realm.
#:
#: WHERE IT IS DELIVERED IS A MEASURED FACT, not a preference. `bench/m6-realm/csp-probe.py`
#: measured all four deliveries on Chrome 157.0.8103.52: a policy on the DOCUMENT changes nothing
#: for a dedicated module worker's loader — the `document` mode is behaviour-identical to `none`,
#: with zero violations reported — so it has to be on the worker script's own response.
#: `docs/CONSTRAINTS.md` 187 carries the table, and 188 records the correction to 139, which named
#: the document.
#:
#: WHAT EACH DIRECTIVE IS FOR:
#:   script-src 'self' blob:   `'self'` because the libos's own static imports are same-origin;
#:                             `blob:` because a program image IS a blob URL (src/kernel/exec.mjs).
#:                             Absent `'unsafe-eval'`, which is what refuses `eval` and
#:                             `new Function` — measured, in the program as well as in the worker.
#:   connect-src 'none'        the network, for the bindings the strip already removed. Belt and
#:                             braces on purpose: the strip is in-realm and this is not.
#:   default-src 'none'        everything not named above.
#:
#: `worker-src 'none'` WAS HERE AND HAD TO COME OUT, because Firefox applies a worker script's own
#: `worker-src` to THAT WORKER'S OWN CREATION: with it, Firefox refuses to start the very worker
#: the policy describes, and the process worker never runs. The failure is silent by nature — an
#: error event with an empty message, no filename and line 0 — so the kernel could only report
#: `process 1 runtime: error`. Chrome applies the directive to workers created BY the realm, which
#: is what M6 wanted it for. Measured on Firefox 156.0.1 / Chrome 157.0.8103.52, both directions
#: and against `child-src 'none'` too, which Firefox treats the same. Constraint 206.
PROCESS_REALM_CSP = (
    "default-src 'none'; script-src 'self' blob:; connect-src 'none'"
)

#: Extensions the stdlib guesses wrongly or not at all. `.mjs` as `text/plain` is a module that
#: never loads, and the browser's error names neither the file nor the reason.
EXTRA_TYPES = {
    ".mjs": "text/javascript",
    ".wasm": "application/wasm",
    ".json": "application/json",
    ".pbf": "application/x-protobuf",
}


#: `--name`: the loopback hostname a review server answers on. `<branch>.localhost` needs no
#: `/etc/hosts` entry — the Secure Contexts algorithm makes a host that is `localhost` or ends in
#: `.localhost` potentially trustworthy, and the resolver here answers it 127.0.0.1 — so the rename
#: must not cost cross-origin isolation. `bench/review-server/probe.py` is the gate that measures
#: that in both engines rather than trusting the spec, because a non-isolated origin leaves
#: `SharedArrayBuffer` undefined and nothing boots.
#: <https://w3c.github.io/webappsec-secure-contexts/#is-origin-trustworthy>
REVIEW_HOST_SUFFIX = ".localhost"

#: Derived and not chosen, so two branches reviewed at once cannot land on one port, and STABLE
#: across restarts, so a URL already handed to a reader keeps pointing at the same tree.
#: 8200-8699 is clear of every port this repository binds itself: 8000 (this file's default), 8731
#: and 8771 (`scripts/check.py`'s phases), 9333, and the hand-picked 80xx that parallel worktrees
#: use (eight were live on 8000-8100 when this was written).
REVIEW_PORT_BASE = 8200
REVIEW_PORT_SPAN = 500

#: What an unnamed server binds. Here rather than in two argparse strings and a banner.
DEFAULT_PORT = 8000

#: The directory index names `SimpleHTTPRequestHandler.send_head` looks for, restated because it
#: resolves them inside its own body and publishes no hook. Only `--name`'s title rewrite reads
#: this; a drift costs a tab its branch name and never serves a different page.
INDEX_PAGES = ("index.html", "index.htm")


#: The longest a single DNS label may be (RFC 1035 §2.3.4). A longer one is not a host a browser
#: will resolve, so it is refused rather than truncated into a different branch's name.
HOST_LABEL_MAX = 63

#: What is NOT allowed in a host label. A branch name is routinely `feature/foo` or `Feature-X`, and
#: neither is a label: DNS is case-insensitive and a `/` ends the host in a URL. Both are folded by
#: `review_host` rather than refused, because the command the procedure prescribes is
#: `git branch --show-current` and refusing its ordinary output would make the rule unusable.
_NOT_LABEL_RE = re.compile(r"[^a-z0-9-]+")


def review_host(name: str) -> str:
    """The host label a branch is reviewed under: lower-cased, non-label runs folded to `-`.

    LOWER-case is not cosmetic. A browser lower-cases the host before it sends it (the URL host
    parser does), so a server comparing the wire `Host` against a name as typed sees a mismatch for
    the very URL it printed, redirects to the capitalised form, and the browser lower-cases it
    again: `ERR_TOO_MANY_REDIRECTS`, measured with `--name Feature-X`, a page that never loads.
    The title keeps the name as typed — a tab naming `Feature-X` is right and a host spelling it is
    not — which is why these are two values and not one.

    Two branches that fold to one label (`a/b` and `a-b`) derive one port, so the second to start is
    refused by the bind with the message that names the holder. Loud, and preferable to two reviews
    sharing a URL.
    """
    folded = _NOT_LABEL_RE.sub("-", name.strip().lower()).strip("-")
    return folded


def review_port(name: str) -> int:
    """The port a branch's review server binds, derived from its host label.

    Derived from the label `review_host` produced and never from the raw branch name, so the host
    and the port cannot disagree about which review they belong to.

    `zlib.crc32` and NOT `hash()`: `PYTHONHASHSEED` is randomized per process, so a port derived
    from `hash()` moves on every restart and every URL already reported points at nothing.
    """
    import zlib
    return REVIEW_PORT_BASE + zlib.crc32(name.encode("utf-8")) % REVIEW_PORT_SPAN


#: The sentinel `_send_range` returns when the request is not a range it serves AND it has sent
#: no response, so `send_head` may fall through to the whole-file path. A bare `None` cannot carry
#: that: `None` is also what `send_head` returns after it HAS answered (a 404 or a 416), and
#: conflating the two would send a second set of headers onto an answered request.
_RANGE_PASS = object()


class _Limited:
    """A file object that stops after `remaining` bytes.

    `SimpleHTTPRequestHandler.do_GET` hands whatever `send_head` returns to
    `shutil.copyfileobj`, which reads to EOF. A plain seek would therefore send the rest of the
    file after the requested range — a 206 carrying more bytes than it promised, which is the
    exact failure the capability probe in `src/kernel/providers.mjs` refuses a provider for.
    """

    def __init__(self, fp, remaining):
        self._fp = fp
        self._remaining = remaining

    def read(self, size=-1):
        if self._remaining <= 0:
            return b""
        if size is None or size < 0 or size > self._remaining:
            size = self._remaining
        chunk = self._fp.read(size)
        self._remaining -= len(chunk)
        return chunk

    def close(self):
        self._fp.close()


class Server(ThreadingHTTPServer):
    """`ThreadingHTTPServer` with a LISTEN BACKLOG THIS PROJECT'S PAGES ACTUALLY NEED.

    `socketserver`'s default is 5. One page here boots six kernels; a `/usr` mount is fifteen
    ranged GETs and Chrome opens up to six connections per origin at once, so a SYN arriving while
    five are already queued is refused — and `fetch` reports a refused connection as
    `TypeError: Failed to fetch`, with no status to tell it from anything else (constraint 212).

    128 is the conventional ceiling and costs nothing: a backlog is a queue length, not an
    allocation. `scripts/check.py` and `bench/kernel-churn/probe.py` build their own servers from
    this class, so they inherit it.
    """

    request_queue_size = 128


class Handler(SimpleHTTPRequestHandler):
    isolate = True
    #: `--cacheable`: send no `Cache-Control` on assets, as the deployed
    #: origin does, so a rig measuring browser-cache behaviour has an origin that can
    #: produce one. OFF for every other caller.
    cacheable = False
    #: M6. False omits the process realm's policy, to prove a check that needs it fails without
    #: it.
    csp = True
    #: False IGNORES `Range` and answers the whole object with a plain 200, which is what the
    #: deployed Cloudflare origin does (measured 2026-12-11: `HTTP/2 200`, `content-length: 46729`,
    #: no `Content-Range`, no `Accept-Ranges`) and what RFC 9110 §14.2 permits. The third world this
    #: server can build, beside the headers and the policy, and a server-side one for their reason:
    #: a range is a response, not something a page can choose. `src/kernel/providers.mjs`'s `local`
    #: row declares `rangeOptional` so a mount survives it; with that declaration removed, `/usr`,
    #: `/etc` and `/bench` are all refused ENODEV `range-ignored` and the desktop dies with
    #: `Error: /src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms`.
    #: `bench/range-optional/drive.py` is the gate that drives this mode.
    ranges = True
    #: `--name <branch>`: the feature branch this tree holds. A review server titles every page it
    #: serves with it and redirects a request aimed at any other host to the named one. None for
    #: every other caller, where none of that runs — the harnesses bind their own ports and assert
    #: against 127.0.0.1, and a server that renamed a page under them would be editing the subject.
    review_name = None
    #: The host label that name is reviewed under — `review_host`'s output, lower-case. Separate
    #: from `review_name` because a tab is named as the branch is spelled and a host cannot be.
    review_host_name = None
    #: The port `review_host_name`'s redirect must name. Set beside it or the redirect sends a
    #: reader to the default port, where a different branch is answering.
    review_port_num = None
    #: `--edit`: accept `PUT /edit/<provider path>` and write those bytes to the file in this tree.
    #: Off by default, and that polarity is the feature's only safety property that does not depend
    #: on getting a check right: a reader who did not ask for edit mode is served by a process that
    #: cannot write, so a page's bug cannot reach their working tree at all. `--edit` is also the
    #: negative control — with it absent the capability probe 404s and `/usr` mounts read-only,
    #: which is the world every existing check already asserts.
    edit = False
    #: `--host-dir <path>`: the one directory a host mount answers for, as an absolute real path, or
    #: None for a server that offers no mount. Off by default for `edit`'s reason, and the stakes
    #: are higher: edit mode can write only the `path:` rows of a manifest, while this writes
    #: anything under the directory a reader named. The choice is the server's and never the page's
    #: — `docs/LEARNING-MODE.md` §6's rule that a mount must never take a caller-supplied path.
    host_dir = None

    #: First `<title>` element, however it is spelled. `DOTALL` because a title may wrap.
    _TITLE_RE = re.compile(rb"<title\b[^>]*>.*?</title>", re.IGNORECASE | re.DOTALL)
    #: Where a title is INSERTED when a document carries none. These pages open
    #: `<!doctype html><meta charset=utf-8><title>`, so the charset declaration is the anchor —
    #: and it must stay the first thing in the document, since a late one restarts the parse.
    _CHARSET_RE = re.compile(rb"<meta\s+charset=[^>]*>", re.IGNORECASE)

    def _review_redirect(self):
        """Answer a request aimed at a host other than `<branch>.localhost`, or return False.

        the tab is the only place A reviewer sees which tree they are looking at. Three worktrees
        of this repository open at once give three tabs reading `web-os` and three URLs reading
        `127.0.0.1`, with nothing on the page or in the chrome telling them apart — measured
        2026-12-15: eight review servers were live across six worktrees, every one of them
        anonymous. So the loopback spelling is not refused for being wrong about the bytes (it
        serves the same tree, on the same port) but for producing a tab that names no branch.
        A 307 and not a 421: a reader who typed the old URL wants the page, not a lecture.
        """
        if not self.review_name:
            return False
        # LOWER-cased on both sides. The wire Host arrives lower-cased from a browser and as typed
        # from `curl -H`, and a comparison that fails for the capitalised form redirects to it,
        # which the browser lower-cases again: an infinite loop on the URL this server printed.
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]").lower()
        if host == self.review_host_name + REVIEW_HOST_SUFFIX:
            return False
        self.send_response(307, "Temporary Redirect")
        self.send_header(
            "Location",
            "http://%s%s:%d%s" % (
                self.review_host_name, REVIEW_HOST_SUFFIX, self.review_port_num, self.path))
        self.send_header("Content-Length", "0")
        self.end_headers()
        return True

    def _review_file(self, local):
        """The HTML document this request will serve, or None if it will serve something else.

        A directory is the case that matters, and testing `isfile` alone is the measured mistake:
        `/www/` is the URL a reviewer is handed, and the stdlib resolves it to `index.html` inside
        its own `send_head` rather than by re-entering this one — so a hook that only looked at
        files left the one page anyone opens titled `Nick Chafy`. Measured in Chrome before this
        branch had a gate.

        `INDEX_PAGES` must agree with `SimpleHTTPRequestHandler.send_head`'s own tuple. A
        disagreement costs a title, never a wrong page: the stdlib still serves whatever it finds.
        """
        if os.path.isdir(local):
            if not self.path.split("?", 1)[0].endswith("/"):
                # The stdlib answers this with a 301 to the slashed form. Let it.
                return None
            for index in INDEX_PAGES:
                candidate = os.path.join(local, index)
                if os.path.isfile(candidate):
                    local = candidate
                    break
            else:
                return None
        if not os.path.isfile(local):
            return None
        return local if self.guess_type(local).startswith("text/html") else None

    def _send_review_page(self, path):
        """Serve one HTML document with its `<title>` replaced by the branch name.

        The rewrite is this server's and never an edit to `www/`: `scripts/publish.py` copies the
        page verbatim (there is no build step), so a branch name written into the file would ship
        to the deployed product as its title. It is also why `--name` is opt-in — the harnesses
        assert over served bytes, and a server rewriting the page under them is a server editing
        the subject.

        A document carrying NEITHER a title nor a charset declaration is served unchanged and SAYS
        SO. Silently serving an untitled page is the one outcome this flag exists to prevent.
        """
        import html
        import io
        try:
            with open(path, "rb") as fp:
                body = fp.read()
        except OSError:
            self.send_error(404, "File not found")
            return None
        tag = b"<title>%s</title>" % html.escape(self.review_name).encode("utf-8")
        # A callable and not A template string, in both calls. `re.subn`'s replacement is a template
        # where `\1` is a group reference, so a branch name containing a backslash raises
        # `re.error: invalid group reference` inside the handler and the request dies with no page
        # and no reason. A callable's return value is used verbatim. The charset branch below was
        # already immune for this reason, and that asymmetry is what gave the defect away.
        titled, hits = self._TITLE_RE.subn(lambda _m: tag, body, count=1)
        if not hits:
            titled, hits = self._CHARSET_RE.subn(lambda m: m.group(0) + tag, body, count=1)
        if not hits:
            sys.stderr.write(
                "  serve.py: %s carries no <title> and no <meta charset>, so its tab cannot be "
                "named for the branch\n" % self.path)
            titled = body
        self.send_response(200)
        self.send_header("Content-type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(titled)))
        self.end_headers()
        return io.BytesIO(titled)

    def _in_process_realm(self) -> bool:
        """Does this response create, or sit inside, the process realm?

        ASKED OF THE RESOLVED FILE, never of the request's spelling, and that is the whole point
        of this function. Two spellings of one file must not get two different policies, in either
        direction: `/src/libos/../kernel/kernel.mjs` is the KERNEL, which fetches providers and
        mints program images, so handing it `connect-src 'none'` would break the system with no
        visible cause — and anything that resolves to `src/libos/` is a process realm and must
        carry the policy however it was asked for.

        A NORMALIZED PREFIX TEST WAS NOT ENOUGH, and an adversarial review measured it:
        `GET /%2fsrc/libos/process.mjs` served the real `process.mjs` — byte-identical, 13,675
        bytes — with NO policy, because `unquote` runs after `urlparse` and `normpath` keeps the
        two leading slashes that `%2f` produces, while `translate_path` collapses them and serves
        the file anyway. A process worker created from that URL would have had an unbounded module
        loader: `eval` and a computed `import(expr)` both work. Deferring to `translate_path` —
        the same resolution that decides which bytes are sent — closes the whole class rather than
        the spelling that was found.
        """
        try:
            resolved = os.path.realpath(self.translate_path(self.path))
            realm = os.path.realpath(os.path.join(
                getattr(self, "directory", os.getcwd()),
                *PROCESS_REALM_PREFIX.strip("/").split("/")))
        except (OSError, ValueError):
            # A path the resolver cannot make sense of is not a response this server will serve
            # from the process realm either. Fail closed in the direction that matters: no claim.
            return False
        return resolved == realm or resolved.startswith(realm + os.sep)

    def send_error(self, code, message=None, explain=None):
        # THE CODE AS AN INT, ALWAYS, BECAUSE IT IS INTERPOLATED INTO THE BODY. The stdlib's own
        # `send_head` refuses a missing file with `HTTPStatus.NOT_FOUND`, which renders as that
        # enum's repr, while this server's call sites pass `404` — two bodies 17 bytes apart for
        # one missing file, and which one a reader gets depends on whether `Range` was honoured.
        # `bench/range-optional/probe.mjs` differences two origins byte for byte and read those 17
        # bytes as a cost of the mount.
        super().send_error(int(code), message, explain)

    def _edit_root(self):
        return os.path.realpath(getattr(self, "directory", os.getcwd()))

    def _edit_target(self, raw):
        """The absolute file `raw` names, or None if edit mode must refuse it.

        Two gates and they answer different questions. Membership in `edit_paths` answers "is this
        part of `/usr`", which is what makes traversal a non-question — no spelling of `..` is a
        `path:` row. `realpath` containment answers "does the row still land inside the served
        tree", which membership CANNOT answer: a `path:` row that is a symlink pointing out of the
        repository is a legitimate member whose bytes live somewhere else.
        """
        from urllib.parse import unquote
        rel = unquote(raw)
        if rel not in edit_paths(self._edit_root()):
            return None
        target = os.path.realpath(os.path.join(self._edit_root(), rel))
        if target != self._edit_root() and not target.startswith(self._edit_root() + os.sep):
            return None
        return target

    def _edit_forged(self):
        """True when a request must not be treated as coming from this server's own page.

        Two tests, AND THE `Host` one is the load-bearing one.

        The `Origin`-equals-`Host` test alone is defeated by dns rebinding, and binding to
        127.0.0.1 does not help — rebinding is what defeats a loopback bind. A page on
        `evil.example` whose DNS re-resolves to 127.0.0.1 is SAME-ORIGIN in the browser's view, so
        no preflight is sent, `Origin: http://evil.example:8771` equals `http://{Host}`, and the PUT
        lands in the developer's working tree. `src/libos/*` is in `provider_rows`, so that is
        arbitrary code in the files the next boot executes.

        So `Host` itself is allowlisted to the names this server actually answers to: loopback,
        `localhost`, and `<branch>.localhost` for a review server (`REVIEW_HOST_SUFFIX`, which the
        resolver sends to 127.0.0.1 too). Anything else is a name that arrived through someone
        else's DNS.

        A PUT is also not a simple request, so a genuinely cross-origin page must preflight it and
        this server answers no `Access-Control-*` header on any method. That stops the ordinary
        case; these two tests stop the rebinding case and a replayed request.
        """
        host = (self.headers.get("Host") or "").strip()
        bare = host.rsplit(":", 1)[0] if ":" in host and not host.endswith("]") else host
        bare = bare.strip("[]").lower()
        # The suffix keeps its dot. `REVIEW_HOST_SUFFIX` is `.localhost`, and stripping the dot to
        # compare would admit `evillocalhost` — a name an attacker can register, which is exactly
        # the DNS this test exists to refuse.
        allowed = (
            bare in ("127.0.0.1", "::1", "localhost")
            or bare.endswith(REVIEW_HOST_SUFFIX)
        )
        if not allowed:
            return True
        origin = self.headers.get("Origin")
        if not origin:
            return False
        return origin not in (f"http://{host}", f"https://{host}")

    def do_PUT(self):
        """`PUT /edit/<provider path>` or `PUT /host/f/<rel>` — one file's bytes.

        404 AND NOT 405 when the mode is off, so a tree serving without the flag is byte-for-byte
        the origin every existing check already describes: the kernel's probe cannot tell this
        server from the deployed one, which is what makes the flag's absence a real negative
        control rather than a different error code.
        """
        from urllib.parse import urlparse
        path = urlparse(self.path).path
        # The forgery test is before either route and covers both. A host mount writes anything
        # under the served directory, so a rebound page reaching it is worse than reaching edit
        # mode, and a guard applied per route is one a new route forgets.
        if path.startswith(HOST_PREFIX):
            if not self.host_dir:
                self.send_error(404, "Not Found")
                return
            if self._edit_forged():
                self.send_error(403, "Forbidden")
                return
            rest = path[len(HOST_PREFIX):]
            if not rest.startswith("f/"):
                self.send_error(404, "Not Found")
                return
            self._host_write(rest[2:])
            return
        if not self.edit:
            self.send_error(404, "Not Found")
            return
        if not path.startswith(EDIT_PREFIX):
            self.send_error(404, "Not Found")
            return
        if self._edit_forged():
            self.send_error(403, "Forbidden")
            return
        target = self._edit_target(path[len(EDIT_PREFIX):])
        if target is None:
            # Names which gate refused. A reader who added a row to the manifest and restarted
            # nothing gets a 403 on a path that is plainly in the file they just edited, and the
            # cause is this process's cached parse.
            self.send_error(403, "not a /usr row this server may write")
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self.send_error(411, "Length Required")
            return
        # A negative length is not an oversize one. Sharing the branch answered
        # `413 over READ_CEILING` for `Content-Length: -5`, which refuses correctly and names the
        # wrong thing — and this file's own rule is that an error path names what failed.
        if length < 0:
            self.send_error(400, "negative Content-Length")
            return
        ceiling = read_ceiling_cached()
        if length > ceiling:
            # The mount's own ceiling, not a second number: a file this server accepted and the
            # kernel then refused to read back would be a save that vanished on the next boot.
            self.send_error(413, f"over READ_CEILING ({ceiling} B)")
            return
        body = self.rfile.read(length) if length else b""
        if len(body) != length:
            self.send_error(400, "short body")
            return
        # Atomic, and the temp file is a sibling. A half-written source file is worse than a
        # refused write: the kernel would mount a truncated object next boot and the row's digest
        # would disagree with the manifest. `os.replace` is atomic within one filesystem, which a
        # sibling guarantees and `/tmp` does not.
        #
        # `mkstemp` and not a pid-derived name. `Server` is a `ThreadingHTTPServer`, so a
        # per-process name is the same name in every thread: two tabs saving one row both opened
        # it `"wb"`, interleaved their writes, and the second `os.replace` raised
        # `FileNotFoundError` — the half-written file this comment claims to prevent, produced by
        # the mechanism meant to prevent it. `mkstemp` is per request and never collides.
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(target), suffix=".edit.tmp")
        try:
            with os.fdopen(fd, "wb") as fh:
                fh.write(body)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp, target)
        except OSError as e:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            # The errno, named. A read-only checkout and a full disk are different instructions.
            where = os.path.relpath(target, self._edit_root())
            self.send_error(500, f"could not write {where}: {e}")
            return
        print(f"serve.py: edit wrote {len(body)} B to "
              f"{os.path.relpath(target, self._edit_root())}", file=sys.stderr)
        self.send_response(204)
        for name, value in ISOLATION_HEADERS if self.isolate else ():
            self.send_header(name, value)
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ---- the host directory mount -------------------------------------------------------------
    #
    # Every path goes through `_host_target`, and that is the whole safety property. Edit mode could
    # rest on membership — no spelling of `..` is a `path:` row — and this cannot: a reader names a
    # directory and every file under it is writable. So containment is re-derived per request with
    # `realpath`, after decoding, rather than being inferred from the spelling of the request.

    def _host_target(self, raw, *, must_exist=False):
        """The absolute path `raw` names under the served directory, or None if it must be refused.

        `realpath` AND NOT A string test. `..`, a percent-encoded separator, an absolute path and a
        symlink inside the directory pointing out of it are all refused by the same comparison,
        because the question asked is where the path actually lands and not how it was written. A
        prefix test over the raw text answers the second question and is the one that gets this
        wrong.
        """
        from urllib.parse import unquote
        # Resolved here and not trusted from the caller. `main` normalises `--host-dir`, but a
        # harness sets `Handler.host_dir` directly (`bench/m26-desktop/probe.py`'s own pattern) and
        # `tempfile.mkdtemp` answers `/var/folders/...`, which is a symlink to `/private/var/...` on
        # macOS. The comparison below is against a `realpath`, so an unnormalised root matches
        # NOTHING: every path is refused, the listing comes back empty, and the mount looks present
        # and empty rather than broken. Measured — `bench/hostfs/drive.py` failed exactly that way.
        root = os.path.realpath(self.host_dir) if self.host_dir else None
        if not root:
            return None
        rel = unquote(raw).strip("/")
        if rel in ("", "."):
            return root
        # A NUL cannot reach a syscall, and `os.path` raises on one rather than refusing.
        if "\x00" in rel:
            return None
        target = os.path.realpath(os.path.join(root, rel))
        if target != root and not target.startswith(root + os.sep):
            return None
        if must_exist and not os.path.exists(target):
            return None
        return target

    def _host_probe(self):
        """`GET /host/` — the capability, and the name of the directory being offered.

        The name is published so a reader can SEE which directory the OS has mounted; the kernel
        uses it for the mount's label and nothing else. The absolute path is deliberately NOT sent:
        it is the server's business, and a page that could read it could display a reader's home
        directory layout to anything sharing the origin.
        """
        import json
        if not self.host_dir:
            return False
        body = json.dumps({
            "host": True,
            "prefix": HOST_PREFIX,
            "name": os.path.basename(self.host_dir) or "host",
        }).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in ISOLATION_HEADERS if self.isolate else ():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        return True

    def _host_tree(self):
        """`GET /host/tree` — every file and directory under the root, read once at mount.

        Flat rows and not A nested document: `ProviderTree` takes `{name, bytes, mode}` rows and
        derives its directories, so a nested shape would be built here and taken apart there.

        A symlink is reported and not followed. `os.walk` with `followlinks=False` cannot loop, and
        a link pointing outside the root would otherwise be read as a file inside it — the same
        refusal `_host_target` makes, taken at listing time so the tree never holds the row.
        """
        import json
        if not self.host_dir:
            return False
        root = os.path.realpath(self.host_dir)
        rows = []
        truncated = False
        ceiling = read_ceiling_cached()
        for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
            dirnames[:] = [d for d in dirnames if not d.startswith(".")]
            for fn in filenames:
                if fn.startswith("."):
                    continue
                full = os.path.join(dirpath, fn)
                if os.path.islink(full) or not os.path.isfile(full):
                    continue
                if self._host_target(os.path.relpath(full, root)) is None:
                    continue
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                if st.st_size > ceiling:
                    # Named rather than dropped. A file silently missing from the mount is a reader
                    # asking why their document is not there; `READ_CEILING` is the mount's own
                    # bound and the row says which file hit it.
                    truncated = True
                    print(f"serve.py: host mount skips {fn}: {st.st_size} B is over "
                          f"READ_CEILING ({ceiling} B)", file=sys.stderr)
                    continue
                rows.append({
                    "name": os.path.relpath(full, root).replace(os.sep, "/"),
                    "size": st.st_size,
                    "mtime": int(st.st_mtime * 1000),
                })
        body = json.dumps({"root": os.path.basename(root), "files": rows,
                           "truncated": truncated}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in ISOLATION_HEADERS if self.isolate else ():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        return True

    def _send_host_file(self, target):
        """One host file's bytes, honouring `Range`.

        A 206 is sent where one is asked for, even though `local` declares `rangeOptional` and the
        mount would accept a 200: `probeProvider` reports `PROBE.SLICED` for that and `readRange`
        pays a whole transfer per read, so a mount of a large directory would silently cost its
        total size per object read. Answering the range is what keeps the cheap path cheap (347).
        """
        import io
        try:
            data = open(target, "rb").read()
        except OSError as e:
            self.send_error(500, f"could not read: {e}")
            return None
        start, end, partial = 0, len(data) - 1, False
        asked = self.headers.get("Range") if self.ranges else None
        if asked:
            m = re.fullmatch(r"bytes=(\d*)-(\d*)", asked.strip())
            if not m or (not m.group(1) and not m.group(2)):
                self.send_error(416, "Requested Range Not Satisfiable")
                return None
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else len(data) - 1
            else:
                start = max(0, len(data) - int(m.group(2)))
            if start >= len(data) or start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{len(data)}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None
            end = min(end, len(data) - 1)
            partial = True
        chunk = data[start:end + 1]
        self.send_response(206 if partial else 200)
        self.send_header("Content-Type", "application/octet-stream")
        if partial:
            self.send_header("Content-Range", f"bytes {start}-{end}/{len(data)}")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(len(chunk)))
        self.send_header("Cache-Control", "no-store")
        for name, value in ISOLATION_HEADERS if self.isolate else ():
            self.send_header(name, value)
        self.end_headers()
        return io.BytesIO(chunk)

    def _host_write(self, raw):
        """`PUT /host/f/<rel>` — the bytes of one file, created if it does not exist.

        The parent is created with it, because a reader making `notes/a.md` in the OS has made a
        directory too, and refusing the write would be refusing the gesture rather than the path.
        """
        target = self._host_target(raw)
        if target is None or target == self.host_dir:
            self.send_error(403, "not a path under the served directory")
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self.send_error(411, "Length Required")
            return
        if length < 0:
            self.send_error(400, "negative Content-Length")
            return
        ceiling = read_ceiling_cached()
        if length > ceiling:
            self.send_error(413, f"over READ_CEILING ({ceiling} B)")
            return
        body = self.rfile.read(length) if length else b""
        if len(body) != length:
            self.send_error(400, "short body")
            return
        try:
            os.makedirs(os.path.dirname(target), exist_ok=True)
            # `mkstemp` per request, as edit mode's does: `Server` is threading, so a per-process
            # name is one name in every thread and two saves of one file interleave.
            fd, tmp = tempfile.mkstemp(dir=os.path.dirname(target), suffix=".host.tmp")
            try:
                with os.fdopen(fd, "wb") as fh:
                    fh.write(body)
                    fh.flush()
                    os.fsync(fh.fileno())
                os.replace(tmp, target)
            except OSError:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
                raise
        except OSError as e:
            where = os.path.relpath(target, self.host_dir)
            self.send_error(500, f"could not write {where}: {e}")
            return
        print(f"serve.py: host wrote {len(body)} B to "
              f"{os.path.relpath(target, self.host_dir)}", file=sys.stderr)
        self.send_response(204)
        for name, value in ISOLATION_HEADERS if self.isolate else ():
            self.send_header(name, value)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _edit_probe(self):
        """`GET /edit/` — what the kernel reads to decide whether write-through exists.

        The capability is the ORIGIN'S ANSWER and never the reader's choice: `check_landing`
        asserts the landing page carries no query parameter, so a mode cannot be selected by URL,
        and a published bundle has no `--edit` to pass. A 404 here is the only other answer, and it
        is the answer the deployed origin gives for free.
        """
        import json
        if not self.edit:
            return False
        body = json.dumps({
            "edit": True,
            "prefix": EDIT_PREFIX,
            "paths": sorted(edit_paths(self._edit_root())),
        }).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in ISOLATION_HEADERS if self.isolate else ():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)
        return True

    def send_head(self):
        # The default root is the repository root, which contains .git and .claude. Nothing
        # dot-prefixed is ever part of the OS being served, so refuse it rather than rely on
        # this only ever binding to loopback.
        from urllib.parse import unquote, urlparse
        if self._review_redirect():
            return None
        path = unquote(urlparse(self.path).path)
        if any(seg.startswith(".") and seg not in ("", ".") for seg in path.split("/")):
            self.send_error(404, "Not Found")
            return None
        # Edit mode owns its whole prefix. The probe is the one readable thing under it; every
        # other path 404s whether or not `--edit` was passed, so the prefix can never serve a file
        # out of a tree that happens to hold an `edit/` directory.
        if path == EDIT_PREFIX or path.startswith(EDIT_PREFIX):
            if path == EDIT_PREFIX and self._edit_probe():
                return None
            self.send_error(404, "Not Found")
            return None
        # The host mount owns its whole prefix for the same reason, and answers three readable
        # things under it: the probe, the listing, and one file's bytes. Anything else 404s.
        if path == HOST_PREFIX or path.startswith(HOST_PREFIX):
            rest = path[len(HOST_PREFIX):] if path != HOST_PREFIX else ""
            if rest == "" and self._host_probe():
                return None
            if rest == "tree" and self._host_tree():
                return None
            if rest.startswith("f/") and self.host_dir:
                target = self._host_target(rest[2:], must_exist=True)
                # Served through `translate_path`'s own machinery rather than read here, so a host
                # file gets the same range handling every provider object does — `mountProvider`
                # issues ranged reads and refuses an origin that answers 200 for all of them.
                if target is not None and os.path.isfile(target):
                    return self._send_host_file(target)
            self.send_error(404, "Not Found")
            return None
        # BEFORE the range path, so a named server cannot serve an HTML document whose title was
        # not rewritten. The cost is that a ranged GET of an HTML file is answered whole, and that
        # is reachable from nothing: a provider's objects are `.mjs`, `.txt` and `.wad`, never a
        # page, and `--name` is a review server that no harness binds.
        if self.review_name:
            local = self._review_file(self.translate_path(self.path))
            if local is not None:
                return self._send_review_page(local)
        if self.ranges and self.headers.get("Range"):
            handled = self._send_range(self.headers["Range"])
            # None means "not a range this server serves" AND no response sent, so fall through
            # to the whole-file path. A range that WAS handled, or refused with 416, has already
            # answered and must not be answered twice.
            if handled is not _RANGE_PASS:
                return handled
        return super().send_head()

    def _send_range(self, header):
        """Serve one byte range, or refuse.

        THIS EXISTS BECAUSE THE HARNESS IS A STORAGE PROVIDER. `src/kernel/providers.mjs` mounts
        `/usr` over a provider that must serve genuine ranged block reads, and the `local`
        provider is this server — so a check of the provider interface against a server that
        ignored `Range` would be testing nothing, and `mountProvider`'s capability probe correctly
        refused to mount at all (docs/LEARNING-MODE.md §5).

        Single range only, which is all a block device needs. A multipart range is refused rather
        than silently answered with the first part.
        """
        import os as _os
        import re as _re
        path = self.translate_path(self.path)
        if _os.path.isdir(path):
            return _RANGE_PASS
        m = _re.fullmatch(r"bytes=(\d*)-(\d*)", header.strip())
        if not m or (not m.group(1) and not m.group(2)):
            # Not a form this server handles. Answering the whole file would be a 200 for a
            # ranged request, so refuse explicitly instead.
            self.send_error(416, "Requested Range Not Satisfiable")
            return None
        try:
            fp = open(path, "rb")
        except OSError:
            self.send_error(404, "File not found")
            return None
        try:
            size = _os.fstat(fp.fileno()).st_size
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            else:
                # A suffix range: the last N bytes.
                start = max(0, size - int(m.group(2)))
                end = size - 1
            if start >= size or start > end:
                fp.close()
                self.send_response(416, "Requested Range Not Satisfiable")
                self.send_header("Content-Range", "bytes */%d" % size)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None
            end = min(end, size - 1)
            length = end - start + 1
            fp.seek(start)
            self.send_response(206, "Partial Content")
            self.send_header("Content-Type", self.guess_type(path))
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            self.end_headers()
            return _Limited(fp, length)
        except Exception:
            fp.close()
            raise

    def list_directory(self, path):
        # Hide what send_head already refuses: a listing that advertises .git and then 404s
        # every link is a worse version of the same answer. Written out rather than monkey-
        # patching os.listdir, because this is a ThreadingHTTPServer and that would race.
        import html
        import io
        from urllib.parse import quote, unquote, urlparse
        try:
            names = sorted(n for n in os.listdir(path) if not n.startswith("."))
        except OSError:
            self.send_error(404, "No permission to list directory")
            return None
        here = html.escape(unquote(urlparse(self.path).path), quote=False)
        rows = []
        for name in names:
            disp = name + ("/" if os.path.isdir(os.path.join(path, name)) else "")
            rows.append(f'<li><a href="{quote(disp)}">{html.escape(disp)}</a></li>')
        # A listing's tab is named for the branch too, with the path after it: `--name` exists so
        # that no tab this server opens is anonymous, and a listing reading `/www/` names six
        # worktrees equally well.
        titled = f"{html.escape(self.review_name)} {here}" if self.review_name else here
        body = (
            "<!doctype html><meta charset=utf-8>"
            f"<title>{titled}</title>"
            "<style>body{font:14px/1.6 ui-monospace,Menlo,monospace;margin:2rem;color:#1a2430}"
            "a{color:#2f7fd4}h1{font-size:15px}ul{list-style:none;padding:0}</style>"
            f"<h1>{here}</h1><ul>{''.join(rows)}</ul>"
        ).encode("utf-8", "surrogateescape")
        self.send_response(200)
        self.send_header("Content-type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        return io.BytesIO(body)

    def end_headers(self) -> None:
        if self.isolate:
            for name, value in ISOLATION_HEADERS:
                self.send_header(name, value)
        if self.csp and self._in_process_realm():
            self.send_header("Content-Security-Policy", PROCESS_REALM_CSP)
        # NO-store by default, because a cached pre-isolation response is a confusing half-hour.
        #
        # `--cacheable` Drops it, and exists because no-store makes a whole class of defect
        # unreachable from this server: a browser cache cannot hold what it is told not to store,
        # so a rig pointed here to measure cache behaviour measures nothing and reports it green.
        # The deployed origin sends NO `Cache-Control` at all on assets (measured: only an ETag),
        # which leaves a browser free to cache heuristically — so faithfulness here means SAYING
        # NOTHING, not saying `max-age`. `/build.json` keeps no-store in both modes: constraint
        # 359's manifest must never be answered from a cache, and the comment on `NO_STORE` above
        # carries why.
        if self.cacheable and self.path.lstrip("/") != BUILD_MANIFEST_PATH:
            pass
        else:
            self.send_header("Cache-Control", NO_STORE)
        super().end_headers()

    def guess_type(self, path):
        for ext, mime in EXTRA_TYPES.items():
            if str(path).endswith(ext):
                return mime
        return super().guess_type(path)

    def log_message(self, fmt, *args):
        sys.stderr.write("  %s\n" % (fmt % args))


#: Resolved from this file's own location, not the caller's cwd, so it works from anywhere.
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--port",
        type=int,
        default=None,
        help="port to bind. Defaults to %d, or to the port `--name` derives from the branch."
        % DEFAULT_PORT,
    )
    ap.add_argument(
        "--edit",
        action="store_true",
        help="Edit mode. Answer `GET %s` with a capability document and `PUT %s<provider path>` by "
        "writing those bytes to the file in this tree, so a save in the OS's own editor lands in "
        "the working copy. Only the `path:` rows of %s may be written. Off by default: without it "
        "this process cannot write, and `/usr` mounts read-only as it does today."
        % (EDIT_PREFIX, EDIT_PREFIX, "src/kernel/providerfs.mjs"),
    )
    ap.add_argument(
        "--host-dir",
        default=None,
        metavar="PATH",
        help="Mount this host directory inside the OS at /mnt/host. The OS lists it, reads it, and "
        "writes files back to it, so a document authored in there lands on real disk under this "
        "path. Off by default, and the directory is this process's choice: a page cannot name one. "
        "Anything under it is writable by the OS, so point it at a working directory and not at a "
        "home directory.",
    )
    ap.add_argument(
        "--name",
        default=None,
        help="the feature branch this tree holds. Serves it at http://<name>"
        + REVIEW_HOST_SUFFIX
        + ":<derived port>/, titles every page with <name> so the tab names the tree, and "
        "redirects any other host there. This is what a human review server is started as; the "
        "branch is `git branch --show-current` with any `worktree-` prefix removed.",
    )
    ap.add_argument(
        "--root",
        default=REPO,
        help="directory to serve. Defaults to the repository root, so /, /mockups/ and /bench/ "
        "are all reachable from one server — the harnesses in bench/ already assume that.",
    )
    ap.add_argument(
        "--no-isolation",
        action="store_true",
        help="omit COOP/COEP. Only for proving that a check which requires isolation fails "
        "without it — a harness nobody has seen fail is a harness nobody has checked.",
    )
    ap.add_argument(
        "--no-csp",
        action="store_true",
        help="omit the process realm's Content-Security-Policy on %s. M6's second negative "
        "control: a program's computed `import(expr)` and its `eval` must then SUCCEED."
        % PROCESS_REALM_PREFIX,
    )
    ap.add_argument(
        "--ignore-range",
        action="store_true",
        help="answer a ranged GET with the whole object and a plain 200, which RFC 9110 §14.2 "
        "permits and the deployed Cloudflare origin does. The world the `local` provider's "
        "`rangeOptional` declaration exists for; without it nothing mounts.",
    )
    ap.add_argument(
        "--cacheable",
        action="store_true",
        help="send no `Cache-Control` on assets, as the deployed origin does, so a rig measuring "
        "BROWSER-CACHE behaviour has an origin that can produce one. The default `no-store` makes "
        "that whole class of defect unreachable from here (385). /%s keeps `no-store` either way."
        % BUILD_MANIFEST_PATH,
    )
    args = ap.parse_args(argv)

    root = os.path.abspath(args.root)
    if not os.path.isdir(root):
        print(f"serve.py: no such directory: {root}", file=sys.stderr)
        print(f"serve.py: the default is the repository root, {REPO}", file=sys.stderr)
        return 2
    os.chdir(root)

    Handler.isolate = not args.no_isolation
    Handler.csp = not args.no_csp
    Handler.ranges = not args.ignore_range
    Handler.cacheable = args.cacheable
    # `--name` refuses an empty value rather than falling back, and the defect that earned this was
    # produced by the command the procedure itself prescribes: `git branch --show-current` prints
    # NOTHING on a detached HEAD or mid-rebase, so `--name "$(…)"` arrives as `""`, which is falsy —
    # no title rewrite, no redirect, and the port silently back to DEFAULT_PORT. That is exactly the
    # anonymous review server `--name` exists to prevent, served from `--name`'s own invocation.
    label = None
    if args.name is not None:
        label = review_host(args.name)
        if not label:
            print(
                "serve.py: --name %r is not a host label and nothing survived folding it. "
                "`git branch --show-current` prints nothing on a detached HEAD or mid-rebase — "
                "pass the branch explicitly." % args.name, file=sys.stderr)
            return 2
        if len(label) > HOST_LABEL_MAX:
            print(
                "serve.py: --name folds to %d characters and a DNS label may carry %d. Pass a "
                "shorter --name; truncating here would answer to a different branch's URL."
                % (len(label), HOST_LABEL_MAX), file=sys.stderr)
            return 2

    # An explicit --port wins over a derived one, so a reviewer can be moved off a collision
    # without renaming the branch.
    port = args.port if args.port is not None else (
        review_port(label) if label else DEFAULT_PORT)
    Handler.edit = args.edit
    if args.host_dir:
        # Resolved and checked at startup, not at the first request. A directory that does not
        # exist, or a file passed where a directory was meant, is an error a reader can act on; met
        # at mount time it is an empty filesystem with no reason given.
        host_dir = os.path.realpath(os.path.expanduser(args.host_dir))
        if not os.path.isdir(host_dir):
            print(f"serve.py: --host-dir {args.host_dir} is not a directory", file=sys.stderr)
            return 2
        # Refused at or above the served root. The OS may write anything under the mount, so a root
        # that contains the repository would let a page rewrite `src/libos/*` — which the next boot
        # evaluates — through a mount that carries none of edit mode's manifest allowlist.
        served = os.path.realpath(root)
        if served == host_dir or served.startswith(host_dir + os.sep):
            print(f"serve.py: --host-dir {host_dir} contains the served tree {served}. "
                  "The OS would be able to rewrite the code it is running. Point it at a "
                  "directory outside this repository.", file=sys.stderr)
            return 2
        Handler.host_dir = host_dir
    Handler.review_name = args.name
    Handler.review_host_name = label
    Handler.review_port_num = port
    host = (label + REVIEW_HOST_SUFFIX) if label else "127.0.0.1"
    state = "ISOLATED" if Handler.isolate else "NOT ISOLATED (--no-isolation)"
    if not Handler.csp:
        state += ", NO PROCESS-REALM CSP (--no-csp)"
    if not Handler.ranges:
        state += ", RANGE IGNORED (--ignore-range)"
    if Handler.cacheable:
        state += ", CACHEABLE (--cacheable)"
    if Handler.edit:
        # The parse is forced here, not left to the first save. A manifest this process cannot read
        # is a startup error a reader can act on; discovered on `PUT` it is a 403 on a path they can
        # see in the file, with the real cause two layers down.
        try:
            writable = edit_paths(os.path.realpath(root))
        except Exception as e:  # noqa: BLE001 - reported, then fatal; see the print below
            print(f"serve.py: --edit cannot read the provider manifest under {root}: {e}",
                  file=sys.stderr)
            return 2
        # One word, as every sibling label in this string is (`ISOLATED`, `CACHEABLE`). A two-word
        # label here would also be a shouted span, which S3 scores and this file is held to.
        state += f", EDITABLE ({len(writable)} writable rows)"
    if Handler.host_dir:
        state += ", HOSTMOUNT"
    print(f"serve.py: {root}", file=sys.stderr)
    if label:
        print(f"serve.py: review server for branch {args.name}", file=sys.stderr)
        if label != args.name:
            # Said out loud. A folded name is a different URL from the one the reader asked for,
            # and a transform nobody is told about is how two branches quietly share a port.
            print(f"serve.py:   host label folded to {label} (DNS has no case and no `/`)",
                  file=sys.stderr)
    print(f"serve.py: http://{host}:{port}/  [{state}]", file=sys.stderr)
    if os.path.isdir(os.path.join(root, "www")):
        print(f"serve.py:   preflight  http://{host}:{port}/www/", file=sys.stderr)
    if os.path.isdir(os.path.join(root, "mockups")):
        print(f"serve.py:   mockups    http://{host}:{port}/mockups/", file=sys.stderr)
    if Handler.edit:
        # Said out loud, because it is the one mode of this server that changes files on disk. A
        # reader who passed `--edit` to try the feature and left the process up has a browser tab
        # that can rewrite their working copy.
        print(f"serve.py:   edit mode  PUT http://{host}:{port}{EDIT_PREFIX}<provider path> "
              f"writes into {root}", file=sys.stderr)
    if Handler.host_dir:
        # Said out loud for edit mode's reason, and louder: this one writes ANY path under the
        # directory, with none of the manifest allowlist that bounds edit mode.
        print(f"serve.py:   host mount /mnt/host is {Handler.host_dir}", file=sys.stderr)
        print("serve.py:              the OS can create and overwrite any file under it",
              file=sys.stderr)
    if not Handler.isolate:
        print(
            "serve.py: SharedArrayBuffer will be undefined. The kernel cannot boot.",
            file=sys.stderr,
        )

    # Loopback only. Nothing here is meant to be reachable from another machine, and
    # `<branch>.localhost` resolves here too, so the named host costs no exposure.
    try:
        server = Server(("127.0.0.1", port), Handler)
    except OSError as e:
        # Name the port, the branch and the way out. A derived port is taken by exactly two things
        # — this branch's own earlier server, or another branch that derived the same number — and
        # a reader who cannot tell those apart will kill a peer's review server to free it.
        print(f"serve.py: cannot bind 127.0.0.1:{port}: {e}", file=sys.stderr)
        print(
            f"serve.py: `lsof -nP -iTCP:{port} -sTCP:LISTEN` names the holder, and "
            "`lsof -p <pid> -a -d cwd` names the worktree it is serving. Kill it only if it is "
            "this branch's; otherwise pass --port.",
            file=sys.stderr,
        )
        return 2
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
