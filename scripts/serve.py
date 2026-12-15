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


#: The one path that keeps `no-store` even under `--cacheable`. DERIVED from the path the product
#: fetches, because a literal here is the copy that goes stale in silence: rename the ABI's
#: `BUILD_MANIFEST` and `publish.py`'s `BUILD_RULE` follows while this exemption quietly stops
#: matching, so a local origin serves the manifest cacheable and a cache rig reads a stale manifest
#: across two launches — constraint 359's mixed read with every clause green. Spelled relative, as
#: a request path arrives.
BUILD_MANIFEST_PATH = abi_const("BUILD_MANIFEST").lstrip("/")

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

    def send_head(self):
        # The default root is the repository root, which contains .git and .claude. Nothing
        # dot-prefixed is ever part of the OS being served, so refuse it rather than rely on
        # this only ever binding to loopback.
        from urllib.parse import unquote, urlparse
        path = unquote(urlparse(self.path).path)
        if any(seg.startswith(".") and seg not in ("", ".") for seg in path.split("/")):
            self.send_error(404, "Not Found")
            return None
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
        body = (
            "<!doctype html><meta charset=utf-8>"
            f"<title>{here}</title>"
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
    ap.add_argument("--port", type=int, default=8000)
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
    state = "ISOLATED" if Handler.isolate else "NOT ISOLATED (--no-isolation)"
    if not Handler.csp:
        state += ", NO PROCESS-REALM CSP (--no-csp)"
    if not Handler.ranges:
        state += ", RANGE IGNORED (--ignore-range)"
    if Handler.cacheable:
        state += ", CACHEABLE (--cacheable)"
    print(f"serve.py: {root}", file=sys.stderr)
    print(f"serve.py: http://127.0.0.1:{args.port}/  [{state}]", file=sys.stderr)
    if os.path.isdir(os.path.join(root, "www")):
        print(f"serve.py:   preflight  http://127.0.0.1:{args.port}/www/", file=sys.stderr)
    if os.path.isdir(os.path.join(root, "mockups")):
        print(f"serve.py:   mockups    http://127.0.0.1:{args.port}/mockups/", file=sys.stderr)
    if not Handler.isolate:
        print(
            "serve.py: SharedArrayBuffer will be undefined. The kernel cannot boot.",
            file=sys.stderr,
        )

    # Loopback only. Nothing here is meant to be reachable from another machine.
    try:
        Server(("127.0.0.1", args.port), Handler).serve_forever()
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
