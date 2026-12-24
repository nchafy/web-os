"""Chrome DevTools Protocol client, driving the Chrome already on the machine.

Copied verbatim from the Show Up NYC project (`src/showup/cdp.py`), which is the
author's own, and unmodified below this docstring so a fix there can be re-copied.

Needs `websocket-client`; everything else is stdlib.

One exception to the verbatim rule: the browser lock (`BROWSER_LOCK_*`, `take_browser_lock`,
`release_browser_lock` and their two calls in `Browser`). Several agent sessions drive this
machine at once and Show Up NYC has exactly one driver, so there is nothing there to re-copy it
from.
"""

from __future__ import annotations

import contextlib
import fcntl
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from types import TracebackType
from typing import Any, ClassVar
from urllib.parse import urlsplit

from websocket import (
    ABNF,
    WebSocketConnectionClosedException,
    WebSocketException,
    create_connection,
)

#: Shared by every browser-driving script here, so there is one list to update.
CHROME_CANDIDATES = (
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    shutil.which("google-chrome") or "",
    shutil.which("google-chrome-stable") or "",
    shutil.which("chromium") or "",
    shutil.which("chromium-browser") or "",
)


#: One harness driving a browser at a time. MACHINE-wide and not repo-RELATIVE: each concurrent
#: agent session works in its own git worktree under `.claude/worktrees/`, so a path resolved from
#: the repo root is a different file per worktree and would serialize nothing. Measured without it:
#: load average 13.35 on 12 cores, and `scripts/check.py --list` — which launches no browser at
#: all and takes 0.24 s standalone — at a 7.5 s median inside those sessions.
BROWSER_LOCK_PATH = Path(tempfile.gettempdir()) / "webos-browser-launch.lock"

#: Long enough for a full suite ahead in the queue (3-7 min under load) plus its teardown. A
#: shorter wait would turn ordinary queueing into a failed run.
BROWSER_LOCK_TIMEOUT = 900.0

#: `WEBOS_BROWSER_LOCK=0` launches unserialized, for a human who deliberately wants two browsers
#: up at once. Anything else, including unset, locks.
BROWSER_LOCK_ENV = "WEBOS_BROWSER_LOCK"


#: The flag whose absence cost a session, named so `_launch` and the assertion after it cannot
#: disagree about the spelling. Its reason is the comment at the call site.
NO_EXTENSIONS = "--disable-extensions"


class CDPError(RuntimeError):
    """Chrome, or the channel to it, did something we cannot continue from."""


def find_chrome() -> str | None:
    """The first Chrome or Chromium on this machine, or None."""
    return next((path for path in CHROME_CANDIDATES if path and Path(path).exists()), None)


#: The lock is held Once per process, not once per `Browser`. the division: the flock bounds
#: concurrent harness PROCESSES — one agent's harness drives at a time — and a harness that opens
#: several browsers inside that one process (`scripts/check.py --jobs N`) bounds its own
#: parallelism, unlocked, behind the flock its process already holds. A lock per instance would
#: deadlock that mode outright: worker 2 would queue on a lock worker 1 does not release until the
#: run ends.
#: `_LOCK_MUTEX` guards the count because `--jobs` workers enter from separate threads.
_LOCK_MUTEX = threading.Lock()
_lock_fd: int | None = None
_lock_depth = 0


def _flock_exclusive() -> int:
    """Block for `BROWSER_LOCK_PATH`, and raise rather than return without it."""
    fd = os.open(BROWSER_LOCK_PATH, os.O_CREAT | os.O_RDWR, 0o644)
    started = time.monotonic()
    announced = False
    while True:
        try:
            # Polled rather than a plain blocking `LOCK_EX`, which takes no timeout: a holder that
            # hangs would hang every waiter behind it for ever and silently.
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            break
        except OSError:
            if not announced:
                print(
                    f"cdp: waiting for the browser lock {BROWSER_LOCK_PATH}, held by "
                    f"{_lock_holder(fd)} — a slow start here is the queue, not Chrome",
                    file=sys.stderr,
                    flush=True,
                )
                announced = True
            waited = time.monotonic() - started
            if waited >= BROWSER_LOCK_TIMEOUT:
                holder = _lock_holder(fd)
                os.close(fd)
                raise CDPError(
                    f"never obtained the browser lock {BROWSER_LOCK_PATH} "
                    f"(held by {holder}) after waiting {waited:.1f}s"
                ) from None
            time.sleep(0.25)
    # The holder's pid, so the waiting line above can name what a waiter is behind.
    os.ftruncate(fd, 0)
    os.pwrite(fd, f"{os.getpid()}\n".encode(), 0)
    return fd


def _lock_holder(fd: int) -> str:
    """The pid the holder recorded — recorded, because the write lands just after the lock."""
    with contextlib.suppress(OSError):
        recorded = os.pread(fd, 32, 0).decode("utf-8", "replace").strip()
        if recorded:
            return f"recorded pid {recorded}"
    return "a process that recorded no pid"


def take_browser_lock() -> bool:
    """Count one more browser in this process, taking the flock if it is the first.

    False when `WEBOS_BROWSER_LOCK=0` opted out, so the caller knows it owes no release.
    """
    global _lock_fd, _lock_depth
    if os.environ.get(BROWSER_LOCK_ENV, "1") == "0":
        return False
    # The wait happens under the mutex. Releasing it to queue would let a second thread read
    # depth 0, queue too, and - whichever won - leave this process with a browser up that it does
    # not hold the flock for.
    with _LOCK_MUTEX:
        if _lock_depth == 0:
            _lock_fd = _flock_exclusive()
        _lock_depth += 1
    return True


def release_browser_lock() -> None:
    """Count one browser out, releasing the flock when the last one in this process leaves."""
    global _lock_fd, _lock_depth
    with _LOCK_MUTEX:
        if _lock_depth == 0:
            return
        _lock_depth -= 1
        if _lock_depth == 0 and _lock_fd is not None:
            # The close is the release. flock is held by the descriptor, so the kernel drops it
            # when this process exits however it exits, `kill -9` included — which is why there is
            # no stale lock to break here, and no breaker to race a holder that is merely slow.
            fd, _lock_fd = _lock_fd, None
            os.close(fd)


class WebSocket:
    """A CDP-shaped channel over `websocket-client`, which owns the RFC 6455 framing —
    frame headers, client masking, continuation reassembly and pings."""

    def __init__(self, url: str, timeout: float = 30.0) -> None:
        if urlsplit(url).scheme != "ws":
            raise CDPError(f"expected a ws:// url, got {url!r}")
        try:
            self._socket = create_connection(
                url,
                timeout=timeout,
                # Chrome's debugging endpoint rejects an upgrade carrying an Origin.
                suppress_origin=True,
                # The library's validator is a per-byte Python loop, ~0.1 s per megabyte,
                # and `recv_text` decodes strictly anyway (tests/unit/test_cdp.py).
                skip_utf8_validation=True,
                # One request is ever in flight, so the read lock buys nothing.
                enable_multithread=False,
            )
        except (WebSocketException, OSError) as error:
            raise CDPError(f"websocket upgrade refused: {error}") from error

    def send_text(self, text: str) -> None:
        try:
            self._socket.send(text)
        except (WebSocketException, OSError) as error:
            raise CDPError(f"lost the channel to Chrome while sending: {error}") from error

    def recv_text(self) -> str:
        """The next complete text message, with continuation frames already reassembled."""
        try:
            opcode, payload = self._socket.recv_data()
        except WebSocketConnectionClosedException as error:
            raise CDPError("connection closed mid-frame") from error
        except (WebSocketException, OSError) as error:
            raise CDPError(f"lost the channel to Chrome: {error}") from error
        if opcode == ABNF.OPCODE_CLOSE:
            raise CDPError("Chrome closed the connection")
        return payload.decode("utf-8") if isinstance(payload, bytes) else payload

    def close(self) -> None:
        """Close the socket, tolerating a Chrome that has already gone."""
        # Bounded, because a socket that accepts the close frame and never answers would
        # otherwise hold up `Browser.__exit__`.
        with contextlib.suppress(WebSocketException, OSError):
            self._socket.close(timeout=1)


class Session:
    """A CDP session against one page target.

    Every `call` is synchronous and buffers events that arrive before its response, so
    one request is ever in flight and no reader thread or future registry is needed.
    """

    def __init__(self, websocket: WebSocket) -> None:
        self._websocket = websocket
        self._last_id = 0
        self._events: list[dict[str, Any]] = []

    def call(self, method: str, **params: Any) -> dict[str, Any]:
        self._last_id += 1
        request_id = self._last_id
        self._websocket.send_text(
            json.dumps({"id": request_id, "method": method, "params": params})
        )
        while True:
            message = json.loads(self._websocket.recv_text())
            if message.get("id") == request_id:
                if "error" in message:
                    raise CDPError(f"{method}: {message['error'].get('message')}")
                return message.get("result") or {}
            if "method" in message:
                self._events.append(message)

    def drain_events(self) -> None:
        """Forget buffered events, so a `wait_for` cannot match a stale one."""
        self._events.clear()

    def consume_events(self) -> list[dict[str, Any]]:
        """Take every buffered event, leaving the buffer empty."""
        events, self._events = self._events, []
        return events

    def wait_for(self, method: str, timeout: float = 30.0) -> dict[str, Any]:
        for index, message in enumerate(self._events):
            if message["method"] == method:
                return self._events.pop(index).get("params") or {}
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            message = json.loads(self._websocket.recv_text())
            if message.get("method") == method:
                return message.get("params") or {}
            if "method" in message:
                self._events.append(message)
        raise CDPError(f"timed out after {timeout}s waiting for {method}")

    def evaluate(self, expression: str, *, await_promise: bool = False) -> Any:
        """Run JavaScript in the page and return the value.

        A page exception raises rather than returning None, so a check that could not run
        cannot report clean.
        """
        result = self.call(
            "Runtime.evaluate",
            expression=expression,
            returnByValue=True,
            awaitPromise=await_promise,
        )
        if "exceptionDetails" in result:
            details = result["exceptionDetails"]
            description = (details.get("exception") or {}).get("description")
            raise CDPError(f"page script failed: {description or details.get('text')}")
        return (result.get("result") or {}).get("value")

    def navigate(self, url: str, timeout: float = 60.0) -> None:
        self.call("Page.enable")
        self.drain_events()
        self.call("Page.navigate", url=url)
        self.wait_for("Page.loadEventFired", timeout=timeout)

    #: Key name -> (virtual key code, the text the key inserts, if it inserts any).
    KEYS: ClassVar[dict[str, tuple[int, str]]] = {
        "Tab": (9, ""),
        "Enter": (13, "\r"),
        "Escape": (27, ""),
        "Space": (32, " "),
        # The combobox pattern is driven with these, so they have to be real keypresses
        # rather than synthesised events.
        "ArrowUp": (38, ""),
        "ArrowDown": (40, ""),
        # M13 drives a window's keyboard move with these, and asserts both ends of the step: a
        # plain arrow is KEY_STEP px and Shift one px (src/wm/window.mjs).
        "ArrowLeft": (37, ""),
        "ArrowRight": (39, ""),
        # M18 drives Back with this, and it MUST NOT carry inserted text: `bytesForKey`
        # (src/wm/terminal.mjs) produces byte 127 off `event.key` alone, and a `text`-carrying
        # keyDown would also put the character into whatever the focus is.
        "Backspace": (8, ""),
        # The rename gesture is driven with this, and it must not carry inserted text for
        # `Backspace`'s reason. `bytesForKey` (src/wm/terminal.mjs) encodes a key only when
        # `key.length === 1`, so "F2" produces no bytes and travels as `WKEY_F2` instead —
        # `keysymForKey` (src/wm/winhost.mjs) is the one table that maps it.
        "F2": (113, ""),
        # M32 steps a frozen trace with these: Left/Right walk one record and these walk to the
        # ends of the snapshot. They carry NO inserted text for `Backspace`'s reason — a
        # text-carrying keyDown would also put a character into whatever has the focus.
        "Home": (36, ""),
        "End": (35, ""),
    }

    #: A ROW'S `KeyboardEvent.key`, WHERE IT IS NOT ITS `code`. `KEYS` is named by `code`, and for
    #: every other row the two strings coincide ("Enter", "ArrowLeft", "Home"). Space is the one
    #: place they part, and getting it wrong is silent: `bytesForKey` (src/wm/terminal.mjs) encodes
    #: a key only when `key.length === 1`, so a space dispatched as `key: "Space"` yields no bytes,
    #: matches no keysym row either, and is DROPPED by `winhost`'s keydown handler before any
    #: process hears it — no error anywhere, the clause just never fires (360).
    KEY_FOR_CODE: ClassVar[dict[str, str]] = {"Space": " "}

    #: The inverse, so one clause reads the same in both drivers: `scripts/bidi.py`'s `press` takes
    #: a `KEYS` name OR a single character, and a clause that had to say `" "` for Firefox and
    #: `"Space"` for Chrome would be two gestures wearing one name.
    CODE_FOR_KEY: ClassVar[dict[str, str]] = {v: k for k, v in KEY_FOR_CODE.items()}

    @staticmethod
    def _event_type_for_key(inserted_text: str) -> str:
        """`keyDown` for a key that inserts text, `rawKeyDown` for one that does not.

        A text-less `keyDown` leaves Chrome waiting for a `char` event and Tab never moves
        focus; Enter as `rawKeyDown` skips Blink's implicit form submission.
        """
        return "keyDown" if inserted_text else "rawKeyDown"

    def press(self, key: str, *, shift: bool = False, modifiers: int = 0) -> None:
        """Dispatch a real keypress, optionally with modifiers held.

        `modifiers` is Chrome's own bitmask (`CTRL` below records it: Alt 1, Ctrl 2, Meta 4,
        Shift 8) and is ORed with `shift`, which predates it. A MODIFIER DROPPED HERE IS A
        DIFFERENT GESTURE, not a weaker one: M18 asks for Alt+Left, and a bare Left is a key
        `src/bin/files.mjs` ignores on purpose — so the clause would fail rather than pass on a
        gesture nobody made.
        """
        code = self.CODE_FOR_KEY.get(key, key)
        if code not in self.KEYS:
            raise CDPError(f"no virtual key code recorded for {key!r}")
        virtual_key_code, inserted_text = self.KEYS[code]
        held = int(modifiers) | (8 if shift else 0)
        for event_type in (self._event_type_for_key(inserted_text), "keyUp"):
            params = {
                "type": event_type,
                "key": self.KEY_FOR_CODE.get(code, code),
                "code": code,
                "windowsVirtualKeyCode": virtual_key_code,
                "nativeVirtualKeyCode": virtual_key_code,
                "modifiers": held,
            }
            if inserted_text and event_type == "keyDown":
                params["text"] = inserted_text
                params["unmodifiedText"] = inserted_text
            self.call("Input.dispatchKeyEvent", **params)

    def type_text(self, text: str) -> None:
        """Put text into the focused field in one `Input.insertText`.

        This does NOT produce key events. It is right for a form field, which reads `value`,
        and WRONG for anything that listens for keystrokes - M4a's terminal is the first such
        thing in this project, and `type_keys` below is what it needs.
        """
        self.call("Input.insertText", text=text)

    def type_keys(self, text: str) -> None:
        """Type `text` as real per-character key events.

        One `keyDown` carrying `text`, then `keyUp`, per character - so a `keydown` listener sees
        a trusted event with the right `key`, which `insertText` never delivers. `Enter` is sent
        as its own named key because its `key` is "Enter" and not "\\n", and a terminal's line
        discipline is driven by the byte that mapping produces.
        """
        for ch in text:
            if ch in ("\n", "\r"):
                self.press("Enter")
                continue
            for event_type in ("keyDown", "keyUp"):
                params = {"type": event_type, "key": ch, "code": "", "modifiers": 0}
                if event_type == "keyDown":
                    params["text"] = ch
                    params["unmodifiedText"] = ch
                self.call("Input.dispatchKeyEvent", **params)

    #: Chrome's `modifiers` bitmask: Alt 1, Ctrl 2, Meta 4, Shift 8.
    CTRL = 2

    def press_ctrl(self, letter: str) -> None:
        """Ctrl plus one letter, as a real keypress.

        NO `text`, deliberately. A real Ctrl-C delivers `key: "c"` with the control modifier set
        and inserts nothing; it is the LISTENER that turns that into byte 0x03 (see
        `src/wm/terminal.mjs` `bytesForKey`). Sending `text: "\\x03"` would test a translation
        Chrome does not perform and the widget would never see the modifier.
        """
        code = ord(letter.upper())
        for event_type in ("rawKeyDown", "keyUp"):
            self.call(
                "Input.dispatchKeyEvent",
                type=event_type,
                key=letter.lower(),
                code=f"Key{letter.upper()}",
                windowsVirtualKeyCode=code,
                nativeVirtualKeyCode=code,
                modifiers=self.CTRL,
            )

    def throttle(self, *, download_bps: float, upload_bps: float, latency_ms: float, cpu: float):
        """Shape the network and CPU to the reference profile.

        Both halves matter: an unthrottled developer CPU parses a document several times
        faster than the mid-tier Android the budget is written for.
        """
        self.call("Network.enable")
        self.call(
            "Network.emulateNetworkConditions",
            offline=False,
            latency=latency_ms,
            downloadThroughput=download_bps,
            uploadThroughput=upload_bps,
        )
        self.call("Emulation.setCPUThrottlingRate", rate=cpu)

    def emulate_device(
        self, *, width: int, height: int, scale_factor: float = 2.0, mobile: bool = True
    ) -> None:
        """Override the viewport, independent of the OS window.

        `--window-size` cannot go below ~500 px on macOS and crops silently instead of
        reporting it (docs/OBSERVATIONS.md, 2026-09-23), so a phone width can only be
        measured this way. Sets the initial containing block, which is what a reflow check
        needs: content that cannot fit widens the layout viewport past `width`, and
        `window.innerWidth` then reports the widened value rather than this one.
        """
        self.call(
            "Emulation.setDeviceMetricsOverride",
            width=width,
            height=height,
            deviceScaleFactor=scale_factor,
            mobile=mobile,
        )

    def clear_device_emulation(self) -> None:
        """Hand the viewport back to the window, so one session can mix widths."""
        self.call("Emulation.clearDeviceMetricsOverride")

    def clear_cache(self) -> None:
        """Make the next load genuinely cold."""
        self.call("Network.enable")
        self.call("Network.clearBrowserCache")
        self.call("Network.setCacheDisabled", cacheDisabled=True)


class Browser:
    """A headless Chrome on a throwaway profile, as a context manager.

    The profile is temporary and removed on exit, which is what makes `clear_cache`
    believable and keeps a run out of the developer's own Chrome state.
    """

    def __init__(self, *, extra_args: tuple[str, ...] = (), timeout: float = 30.0,
                 headless: bool = True, profile: Path | None = None) -> None:
        self.timeout = timeout
        self._extra_args = extra_args
        #: A profile the caller owns, which survives this browser. Given one, the directory is
        #: used as-is and is NOT removed on exit, so a second launch meets what the first left:
        #: the HTTP disk cache above all, which a throwaway profile makes unreachable. That world
        #: is a reader who quits Chrome and comes back, and no rig here could produce it — the
        #: cache survives the browser and `clear_cache` only reaches a live one. `None` keeps the
        #: throwaway behaviour every registered check depends on.
        self._kept_profile = Path(profile) if profile is not None else None
        #: Headless is the default and is what the suite runs. A HEADED window exists for the one
        #: question headless cannot answer honestly: `--disable-gpu` plus SwiftShader composites
        #: correctly but not at the speed a real GPU does, and gap-04's whole Aero budget was
        #: measured in a headed window at 120 Hz.
        self._headless = headless
        self._process: subprocess.Popen[bytes] | None = None
        self._profile: Path | None = None
        self._sockets: list[WebSocket] = []
        #: Whether this browser is counted in the process's lock, which keeps `__exit__` from
        #: releasing on behalf of a session that never took one or has already left.
        self._locked = False
        self.port = 0

    def __enter__(self) -> Browser:
        chrome = find_chrome()
        if not chrome:
            raise CDPError("no Chrome or Chromium found")
        # Taken before the launch and held until the browser is gone, headed runs included: a
        # headed Chrome costs the host what a headless one does.
        self._locked = take_browser_lock()
        try:
            self._launch(chrome)
        except BaseException as error:
            # _await_port raises when Chrome dies before listening or never writes
            # DevToolsActivePort. If that escapes __enter__, `with` never binds, __exit__ never
            # runs, and the Chrome started here plus its temp profile are orphaned - measured as
            # 12 showup-chrome processes at ppid 1 on this machine. Tear down what was already
            # started, then re-raise unchanged.
            self.__exit__(type(error), error, error.__traceback__)
            raise
        return self

    def _launch(self, chrome: str) -> None:
        if self._kept_profile is not None:
            self._kept_profile.mkdir(parents=True, exist_ok=True)
            # One file is removed, and the cache is NOT. `DevToolsActivePort` carries the
            # PREVIOUS launch's port, and `_await_port` reads it and connects to a dead socket.
            # MEASURED, both ways, over one kept profile: leaving it in place fails launch 2 with
            # `Chrome never offered a page target`, and removing it alone carries three sequential
            # launches with `SingletonLock`, `SingletonSocket` and `SingletonCookie` all left on
            # disk. So those three are NOT removed. They are the lock that stops two Chromes
            # sharing one profile, and a rig at a fixed profile path - which is what a warm cache
            # needs - would otherwise have its measurement silently invalidated by an orphan from
            # an interrupted run, a state CLAUDE.md records happening repeatedly here.
            with contextlib.suppress(OSError):
                (self._kept_profile / "DevToolsActivePort").unlink()
            self._profile = self._kept_profile
        else:
            self._profile = Path(tempfile.mkdtemp(prefix="showup-chrome-"))
        # The two flags a headed run must NOT carry.
        mode = ["--headless=new", "--disable-gpu"] if self._headless else []
        self._process = subprocess.Popen(
            [
                chrome,
                *mode,
                # Port 0 asks the OS for a free one; a fixed port collides across runs.
                "--remote-debugging-port=0",
                f"--user-data-dir={self._profile}",
                "--no-first-run",
                "--no-default-browser-check",
                "--hide-scrollbars",
                # Software WebGL2, which the map needs and `--disable-gpu` does not give.
                # Chrome no longer falls back to SwiftShader on its own, so without these
                # three MapLibre raises "WebGL2 is required" and every gate would report
                # clean over a map that drew nothing (measured 2026-10-21). A page that
                # creates no GL context is unaffected.
                "--enable-unsafe-swiftshader",
                "--use-gl=angle",
                "--use-angle=swiftshader",
                # Small /dev/shm on CI runners makes Chrome crash on navigation.
                "--disable-dev-shm-usage",
                # No extensions, and this is a correctness flag rather than tidiness. A throwaway
                # profile is not an empty browser: managed policy is read per-browser, so every
                # `ExtensionSettings` row marked `force_installed` is fetched into whatever
                # `--user-data-dir` this launch names. Measured here 2026-12-23: nine ids under
                # `<profile>/Default/Extensions` within a minute of launch, five of them forced by
                # policy. One is Island (`oedggboaecbkcpnmkmdglidmfblggplg`), which injects a
                # `scripting` `func` whose obfuscated body reads a string-array accessor that the
                # serialization to the page drops, so every page it reached raised
                # `ReferenceError: _0x44ac is not defined` from `<anonymous>`. That is an unclaimed
                # console error, which fails a check whose every clause passed: 35 of 39, with
                # nothing in this repo and nothing in the served bytes to attribute it to, and the
                # four that passed had raced the download. Whether a suite can be certified must
                # not depend on how fast a fleet-managed CRX arrives.
                NO_EXTENSIONS,
                *self._extra_args,
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if NO_EXTENSIONS not in self._process.args:
            raise CDPError(
                f"the browser was launched without {NO_EXTENSIONS}. That flag is what keeps this "
                f"machine's policy-forced extensions out of the throwaway profile; without it a "
                f"suite fails with every clause green and nothing in the tree to blame. See the "
                f"comment beside it in _launch.")
        self.port = self._await_port()

    def _await_port(self) -> int:
        """Read the debugging port Chrome writes to `DevToolsActivePort` once listening."""
        assert self._profile is not None
        port_file = self._profile / "DevToolsActivePort"
        deadline = time.monotonic() + self.timeout
        while time.monotonic() < deadline:
            if self._process is not None and self._process.poll() is not None:
                raise CDPError(f"Chrome exited with {self._process.returncode} before listening")
            if port_file.exists():
                lines = port_file.read_text(encoding="utf-8").splitlines()
                if lines and lines[0].strip().isdigit():
                    return int(lines[0].strip())
            time.sleep(0.05)
        raise CDPError("Chrome never reported a debugging port")

    def wait(self, timeout: float | None = None) -> int | None:
        """Block until the browser exits — a reader closing the window — and return its code.

        Returns None if `timeout` elapsed first, and
        None immediately if no browser was ever launched, so a caller cannot block for ever on a
        session that failed to start.
        """
        if self._process is None:
            return None
        try:
            return self._process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            return None
        except KeyboardInterrupt:
            # Ctrl-C ends the session rather than escaping as a traceback: __exit__ still runs and
            # still removes the profile, which is what keeps `showup-chrome-` directories from
            # accumulating (see __enter__).
            return None

    def page(self) -> Session:
        """A session against Chrome's initial `about:blank` page target."""
        deadline = time.monotonic() + self.timeout
        while time.monotonic() < deadline:
            try:
                with urllib.request.urlopen(
                    f"http://127.0.0.1:{self.port}/json/list", timeout=self.timeout
                ) as response:
                    targets = json.loads(response.read())
            except (urllib.error.URLError, OSError):
                time.sleep(0.05)
                continue
            for target in targets:
                if target.get("type") == "page" and target.get("webSocketDebuggerUrl"):
                    websocket = WebSocket(target["webSocketDebuggerUrl"], timeout=self.timeout)
                    self._sockets.append(websocket)
                    return Session(websocket)
            time.sleep(0.05)
        raise CDPError("Chrome never offered a page target")

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        # The lock is released in `finally` and after the teardown: `__enter__` routes a failed
        # `_launch` through here, so this is the only release on that path, and releasing before
        # Chrome is reaped would let the next harness launch against a host this one still loads.
        try:
            for websocket in self._sockets:
                websocket.close()
            if self._process is not None:
                self._process.terminate()
                try:
                    self._process.wait(timeout=10)
                except subprocess.TimeoutExpired:  # pragma: no cover - Chrome ignoring SIGTERM
                    self._process.kill()
            # WHAT ACTUALLY LANDED, read before the profile goes. The assertion in `_launch`
            # catches the flag being deleted; it cannot catch Chrome ceasing to honour it, and a
            # silent return to injected scripts is the expensive failure here rather than a loud
            # one. Said on stderr and not raised: a teardown that throws would replace a run's real
            # verdict with this one.
            if self._profile is not None:
                landed = self._profile / "Default" / "Extensions"
                try:
                    ids = sorted(child.name for child in landed.iterdir())
                except OSError:
                    ids = []
                if ids:
                    print(f"cdp: {len(ids)} extension(s) installed themselves into this run's "
                          f"profile despite {NO_EXTENSIONS}, so a script this repo never served "
                          f"may have run in its pages: {', '.join(ids)}", file=sys.stderr)
            # A kept profile is the caller's and is NOT removed. Deleting it would delete the one
            # thing it exists to carry across launches.
            if self._profile is not None and self._kept_profile is None:
                shutil.rmtree(self._profile, ignore_errors=True)
        finally:
            if self._locked:
                self._locked = False
                release_browser_lock()


def main(argv: list[str] | None = None) -> int:  # pragma: no cover - smoke test only
    """Load a URL and print its title, to prove the channel works end to end."""
    url = (argv or sys.argv[1:] or ["about:blank"])[0]
    with Browser() as browser:
        page = browser.page()
        page.navigate(url)
        print(page.evaluate("document.title"))
    return 0


if __name__ == "__main__":  # pragma: no cover - entry point
    raise SystemExit(main())
