#!/usr/bin/env python3
"""Starting a `scripts/serve.py` a probe can trust, and knowing when it did not start.

one definition for both probes in this directory. `probe.py` grew a port wait and a stderr tail;
`firefox-review.py` was written with `stderr=DEVNULL` and a flat `time.sleep(1.5)`, and a critic
found the asymmetry before a run did. The failure it leaves open is the worst kind available here:
if the server never binds — a stale one from an earlier run, or another branch folding to the same
label — the browser measures whoever already owns the port, and the clauses come back about someone
else's tree. A surviving isolated server keeps the kernel clauses green under `--prove-failure`; a
surviving `--no-isolation` one turns them red under the plain gate. Both misattribute, and neither
names the cause.

So a probe here starts its server through `Served`, which refuses to pretend: `wait()` returns the
reason it could not reach the port, and the reason includes what the server said.
"""
from __future__ import annotations

import pathlib
import socket
import subprocess
import sys
import tempfile

REPO = pathlib.Path(__file__).resolve().parents[2]


class Served:
    """A `scripts/serve.py` this probe started, killed only by the handle it holds.

    By PID and never by pattern: `pkill -f serve.py` reaches every other worktree's review server,
    which is `docs/PRACTICES.md` P14 and has cost this repository a day.

    Its stderr goes to a FILE and never to a PIPE, and the deadlock that taught this was measured:
    `serve.py` logs every request, loading the desktop is hundreds of them, and a 64 KiB pipe nobody
    drains blocks the SERVER mid-response. The probe then blocked too, in `read()` to EOF on a
    writer that was still alive — 13 minutes, no output, sampled with `/usr/bin/sample` and found in
    `_io_FileIO_readall_impl`. A file has no reader to wait for.

    `-u` because stderr to a file is block-buffered, not line-buffered: without it the banner —
    including the reason it could not bind — sits in the child's buffer and the tail reports
    `(nothing)` for a server that said plenty.
    """

    def __init__(self, args: list[str], *, module: str = "serve",
                 env: dict | None = None) -> None:
        self.args = list(args)
        self._dir = pathlib.Path(tempfile.mkdtemp(prefix="review-server-probe-"))
        self.log = self._dir / "serve.log"
        self._log_fp = open(self.log, "wb")
        self.proc = subprocess.Popen(
            [sys.executable, "-u", str(REPO / "scripts" / (module + ".py"))] + self.args,
            cwd=str(REPO), stdout=subprocess.DEVNULL, stderr=self._log_fp, env=env)

    def __enter__(self) -> "Served":
        return self

    def __exit__(self, *_exc) -> None:
        self.proc.terminate()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self._log_fp.close()
        import shutil
        shutil.rmtree(self._dir, ignore_errors=True)

    def said(self) -> str:
        """The last of what the server wrote, readable while it runs."""
        try:
            self._log_fp.flush()
            return self.log.read_bytes().decode("utf-8", "replace")[-400:].strip()
        except OSError:
            return ""

    def wait(self, port: int, timeout: float = 10.0) -> str | None:
        """None once `port` answers, or the REASON it never did.

        It reports an exited server as exited, with its code and its own words: `serve.py` answers a
        taken port with exit 2 and a diagnostic naming the holder, and discarding that is how a
        probe comes to measure another branch's tree.
        """
        import time
        deadline = time.time() + timeout
        while time.time() < deadline:
            code = self.proc.poll()
            if code is not None:
                return ("the server exited %d before answering 127.0.0.1:%d; it said: %s"
                        % (code, port, self.said() or "(nothing)"))
            with socket.socket() as s:
                s.settimeout(0.3)
                if s.connect_ex(("127.0.0.1", port)) == 0:
                    return None
            time.sleep(0.1)
        return ("nothing answered 127.0.0.1:%d within %.0f s; the server said: %s"
                % (port, timeout, self.said() or "(nothing)"))
