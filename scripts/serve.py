#!/usr/bin/env python3
"""Static server that sends the headers the kernel cannot exist without.

`SharedArrayBuffer` is only constructible in a cross-origin isolated context, and the whole
syscall channel is a SAB. Without those headers there is no kernel, so this file is not a
convenience — it is the first dependency.

The header values are not written here. They live in `_headers` at the root of the served tree,
which is also the file the deployed origin reads, so a local context and production cannot
disagree about isolation. `require-corp` and not `credentialless`, because credentialless is
Chrome 96 / Firefox 119 / Safari never — a relaxation and never a plan. See
docs/CONSTRAINTS.md constraint 31.

Usage:
    scripts/serve.py                 # serve ./www on 8000
    scripts/serve.py --port 8771 --root .
    scripts/serve.py --no-isolation  # deliberately omit the headers, to prove a check fails
"""

from __future__ import annotations

import argparse
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

#: Read from the root of the served tree, matching where the deployed origin reads it from.
HEADERS_FILENAME = "_headers"

#: COOP and COEP are not configuration. Without both, `SharedArrayBuffer` is undefined and there
#: is no syscall channel, so a missing one is a startup failure and never a warning.
REQUIRED_HEADERS = frozenset(
    {"cross-origin-opener-policy", "cross-origin-embedder-policy"}
)


def load_isolation_headers(path: str) -> tuple[tuple[str, str], ...]:
    """Parse a `_headers` file into the pairs to send on every response.

    Only a single `/*` block is understood, and anything else is refused rather than flattened:
    a parser that applied one block's headers to every path would report isolation it had not
    configured, which is the single failure this server exists to prevent.
    """
    try:
        with open(path, encoding="utf-8") as fh:
            lines = fh.read().splitlines()
    except OSError as exc:
        raise SystemExit(f"serve.py: cannot read {path}: {exc}")

    patterns: list[str] = []
    headers: list[tuple[str, str]] = []
    for line in lines:
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if not line[:1].isspace():
            patterns.append(line.strip())
        elif ":" in line:
            name, _, value = line.partition(":")
            headers.append((name.strip(), value.strip()))

    if patterns != ["/*"]:
        raise SystemExit(
            f"serve.py: {path} declares path blocks {patterns or '[]'}; this parser handles "
            "a single '/*' only. Teach it the rest before relying on it."
        )
    missing = REQUIRED_HEADERS - {name.lower() for name, _ in headers}
    if missing:
        raise SystemExit(
            f"serve.py: {path} is missing {', '.join(sorted(missing))}. "
            "The kernel cannot boot without it, here or in production."
        )
    return tuple(headers)

#: Extensions the stdlib guesses wrongly or not at all. `.mjs` as `text/plain` is a module that
#: never loads, and the browser's error names neither the file nor the reason.
EXTRA_TYPES = {
    ".mjs": "text/javascript",
    ".wasm": "application/wasm",
    ".json": "application/json",
    ".pbf": "application/x-protobuf",
}


class Handler(SimpleHTTPRequestHandler):
    isolate = True

    #: Populated by main() from the served tree's own `_headers`, never from a literal here.
    isolation_headers: tuple[tuple[str, str], ...] = ()

    def end_headers(self) -> None:
        # On every response, including errors. A header set on only the document is not enough:
        # a worker script fetched without COEP is a worker that cannot hold a SAB.
        if self.isolate:
            for name, value in self.isolation_headers:
                self.send_header(name, value)
        # No-store, because a cached pre-isolation response is a confusing half-hour. Local
        # only: production caches normally, and nothing here depends on it.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_head(self):
        # The deployed origin consumes `_headers` at build time and never serves it. Match that,
        # so a check asserting /_headers is 404 means the same thing in both places.
        if self.path.split("?", 1)[0].rstrip("/") == "/" + HEADERS_FILENAME:
            self.send_error(404, "File not found")
            return None
        return super().send_head()

    def guess_type(self, path):
        for ext, mime in EXTRA_TYPES.items():
            if str(path).endswith(ext):
                return mime
        return super().guess_type(path)

    def log_message(self, fmt, *args):
        sys.stderr.write("  %s\n" % (fmt % args))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--root", default="www")
    ap.add_argument(
        "--no-isolation",
        action="store_true",
        help="omit COOP/COEP. Only for proving that a check which requires isolation fails "
        "without it — a harness nobody has seen fail is a harness nobody has checked.",
    )
    args = ap.parse_args(argv)

    root = os.path.abspath(args.root)
    if not os.path.isdir(root):
        print(f"serve.py: no such directory: {root}", file=sys.stderr)
        return 2
    headers_path = os.path.join(root, HEADERS_FILENAME)

    Handler.isolate = not args.no_isolation
    if Handler.isolate:
        Handler.isolation_headers = load_isolation_headers(headers_path)

    os.chdir(root)

    state = "ISOLATED" if Handler.isolate else "NOT ISOLATED (--no-isolation)"
    print(f"serve.py: {root}", file=sys.stderr)
    print(f"serve.py: http://127.0.0.1:{args.port}/  [{state}]", file=sys.stderr)
    if Handler.isolate:
        # Name the source beside the values, so a stale file cannot look like a fresh one.
        print(f"serve.py: headers from {headers_path}", file=sys.stderr)
        for name, value in Handler.isolation_headers:
            print(f"serve.py:   {name}: {value}", file=sys.stderr)
    else:
        print(
            "serve.py: SharedArrayBuffer will be undefined. The kernel cannot boot.",
            file=sys.stderr,
        )

    # Loopback only. Nothing here is meant to be reachable from another machine.
    try:
        ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
