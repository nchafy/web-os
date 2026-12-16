#!/usr/bin/env python3
"""A WebDriver BiDi driver for Firefox: real trusted input in a second engine.

    python3 scripts/bidi.py            # a self-test: navigate, evaluate, and a REAL double-click

THE PROTOCOL, in the three facts that are not obvious:
  - the endpoint is `--remote-debugging-port`, but the path is `/session`, not `/`. The root
    answers 200 with httpd.js's own index page, so a handshake there fails confusingly.
  - the handshake must carry NO `Origin` header. Firefox refuses one from a non-browser client
    with "The handshake request has incorrect Origin header".
  - `session.new` comes first, then `browsingContext.getTree` for a context id. Every later call
    names that context.
"""
from __future__ import annotations

import base64
import contextlib
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import time

#: Where Firefox lives on this machine. A path and not a PATH lookup, because `firefox` is not on
#: PATH on macOS and the app bundle is where it is.
FIREFOX_CANDIDATES = (
    "/Applications/Firefox.app/Contents/MacOS/firefox",
    "/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox",
    "/usr/bin/firefox",
    "/snap/bin/firefox",
)


#: A NAMED KEY'S BiDi VALUE: the Private-Use code point WebDriver assigns it, which the engine
#: turns back into the UI Events `key` the page reads. `scripts/cdp.py`'s `KEYS` is the same table
#: for the other wire — there it is a Windows virtual key code, here it is a character — and the
#: two cannot be one map because neither protocol can carry the other's form.
KEYS = {
    "Backspace": "\ue003", "Tab": "\ue004", "Enter": "\ue007", "Escape": "\ue00c",
    "PageUp": "\ue00e", "PageDown": "\ue00f", "End": "\ue010", "Home": "\ue011",
    "ArrowLeft": "\ue012", "ArrowUp": "\ue013", "ArrowRight": "\ue014", "ArrowDown": "\ue015",
    "Insert": "\ue016", "Delete": "\ue017",
    "Alt": "\ue00a", "Control": "\ue009", "Shift": "\ue008", "Meta": "\ue03d",
    "F1": "\ue031", "F2": "\ue032", "F3": "\ue033", "F4": "\ue034", "F5": "\ue035",
    "F6": "\ue036", "F7": "\ue037", "F8": "\ue038", "F9": "\ue039", "F10": "\ue03a",
    "F11": "\ue03b", "F12": "\ue03c",
}


class BidiError(Exception):
    """The driver could not do what was asked, with the reason Firefox gave."""


def find_firefox() -> str | None:
    for path in FIREFOX_CANDIDATES:
        if pathlib.Path(path).exists():
            return path
    return shutil.which("firefox")


class Firefox:
    """A Firefox on a throwaway profile, driven over BiDi, as a context manager."""

    def __init__(self, *, headless: bool = True, width: int = 1320, height: int = 900,
                 timeout: float = 60.0, prefs: dict[str, object] | None = None) -> None:
        self.timeout = timeout
        self._headless = headless
        self._size = (width, height)
        #: PREFS ON THE THROWAWAY PROFILE, written as `user.js` before the process starts. Some
        #: browser states cannot be reached any other way — a reader's Firefox that refuses the OPFS
        #: sync access handle is in a STORAGE MODE, and `browser.privatebrowsing.autostart` is the
        #: only way to put a driven Firefox in one. A pref is not a page-side control: it is the
        #: browser the reader has, which is the thing being measured.
        self._prefs = dict(prefs or {})
        self.profile: pathlib.Path | None = None
        self.proc: subprocess.Popen[str] | None = None
        self.ws = None
        self.ctx = ""
        self._n = 0

    def __enter__(self) -> "Firefox":
        try:
            self._launch()
        except BaseException as error:
            # Same contract as `cdp.Browser`: if this escapes __enter__, `with` never binds and
            # __exit__ never runs, so the process and its profile would be orphaned.
            self.__exit__(type(error), error, error.__traceback__)
            raise
        return self

    def _launch(self) -> None:
        binary = find_firefox()
        if not binary:
            raise BidiError("no Firefox found; looked at %s" % ", ".join(FIREFOX_CANDIDATES))
        from websocket import create_connection  # imported here: only this path needs it

        self.profile = pathlib.Path(tempfile.mkdtemp(prefix="showup-firefox-"))
        if self._prefs:
            # `user.js` and not `prefs.js`: Firefox rewrites `prefs.js` at shutdown and reads
            # `user.js` on every start, so a value written here is the value the run gets.
            lines = []
            for name, value in self._prefs.items():
                if isinstance(value, bool):
                    spelled = "true" if value else "false"
                elif isinstance(value, (int, float)):
                    spelled = str(value)
                else:
                    spelled = json.dumps(str(value))
                lines.append('user_pref(%s, %s);' % (json.dumps(name), spelled))
            (self.profile / "user.js").write_text("\n".join(lines) + "\n")
        width, height = self._size
        args = [binary, "--remote-debugging-port=0", "--profile", str(self.profile),
                "--no-remote", "--width", str(width), "--height", str(height), "about:blank"]
        if self._headless:
            args.insert(1, "--headless")
        self.proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                     text=True, bufsize=1)
        url = None
        deadline = time.monotonic() + self.timeout
        while time.monotonic() < deadline:
            line = self.proc.stdout.readline() if self.proc.stdout else ""
            if not line:
                if self.proc.poll() is not None:
                    raise BidiError("Firefox exited with %s before announcing an endpoint"
                                    % self.proc.returncode)
                continue
            found = re.search(r"(ws://[^\s]+)", line)
            if found:
                url = found.group(1)
                break
        if not url:
            raise BidiError("Firefox announced no BiDi endpoint within %.0fs" % self.timeout)
        # `/session`, and no Origin: see the module docstring.
        self.ws = create_connection(url.rstrip("/") + "/session", timeout=self.timeout,
                                    suppress_origin=True)
        self.call("session.new", {"capabilities": {}})
        tree = self.call("browsingContext.getTree", {})
        self.ctx = tree["contexts"][0]["context"]

    def __exit__(self, *_exc) -> None:
        if self.ws is not None:
            try:
                self.ws.close()
            except Exception:
                pass
            self.ws = None
        if self.proc is not None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
            self.proc = None
        if self.profile is not None:
            shutil.rmtree(self.profile, ignore_errors=True)
            self.profile = None


    def call(self, method: str, params: dict) -> dict:
        """One command, and its reply. Events arriving in between are discarded by id."""
        if self.ws is None:
            raise BidiError("not connected")
        self._n += 1
        mine = self._n
        self.ws.send(json.dumps({"id": mine, "method": method, "params": params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") != mine:
                continue
            if "error" in msg:
                raise BidiError("%s -> %s: %s" % (method, msg["error"], msg.get("message")))
            return msg.get("result") or {}

    def navigate(self, url: str, *, wait: str = "complete") -> None:
        self.call("browsingContext.navigate",
                  {"context": self.ctx, "url": url, "wait": wait})

    def set_viewport(self, width: int, height: int) -> None:
        """Resize the VIEWPORT, which is not the same thing as the window `--width` launched with.

        CSS PIXELS, like everything else BiDi takes. Firefox renders at dpr 1 on this machine, so a
        caller must not reach for a device-px figure measured in Chrome (constraints 264, 297).
        """
        self.call("browsingContext.setViewport",
                  {"context": self.ctx,
                   "viewport": {"width": int(width), "height": int(height)}})

    def set_dpr(self, ratio: float | None) -> None:
        """Set this context's DEVICE PIXEL RATIO, or `None` to put the engine's own back.

        `None` IS THE OFF SWITCH and it is not decoration: a ratio outlives a navigation, so a run
        that set one and did not put it back would hand every later gate in the same session a
        viewport nobody asked for.
        """
        self.call("browsingContext.setViewport",
                  {"context": self.ctx,
                   "devicePixelRatio": None if ratio is None else float(ratio)})

    def evaluate(self, expression: str, *, raw: bool = False):
        """Evaluate in the page. A JSON string comes back parsed, which is how the pages report.

        THE EXPRESSION SHOULD RETURN A STRING for anything structured. BiDi serialises an object
        as a typed tree rather than a value, so `JSON.stringify(...)` on the page side is the
        cheap way to get a shape back — the same thing `scripts/cdp.py`'s callers do.
        """
        out = self.call("script.evaluate", {"expression": expression,
                                            "target": {"context": self.ctx},
                                            "awaitPromise": True})
        if out.get("type") != "success":
            raise BidiError("page script failed: %s" % json.dumps(out)[:600])
        value = out.get("result") or {}
        if value.get("type") == "string":
            text = value.get("value", "")
            if raw:
                return text
            try:
                return json.loads(text)
            except (ValueError, TypeError):
                return text
        return value.get("value")


    def pointer(self, actions: list) -> None:
        """A pointer action sequence. The events it produces carry `isTrusted === true`."""
        self.call("input.performActions", {"context": self.ctx, "actions": [{
            "type": "pointer", "id": "mouse1", "parameters": {"pointerType": "mouse"},
            "actions": actions}]})

    def move(self, x: float, y: float) -> None:
        self.pointer([{"type": "pointerMove", "x": int(x), "y": int(y)}])

    def click(self, x: float, y: float, *, button: int = 0) -> None:
        self.pointer([{"type": "pointerMove", "x": int(x), "y": int(y)},
                      {"type": "pointerDown", "button": button},
                      {"type": "pointerUp", "button": button}])

    def dblclick(self, x: float, y: float) -> None:
        # THE PAUSE IS NOT DECORATION: two down/up pairs with no gap can be coalesced, and a
        # double-click the engine did not recognise is a gesture that silently did not happen.
        self.pointer([{"type": "pointerMove", "x": int(x), "y": int(y)},
                      {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0},
                      {"type": "pause", "duration": 40},
                      {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}])

    def drag(self, start: dict, end: dict, steps: int = 10) -> None:
        actions = [{"type": "pointerMove", "x": int(start["x"]), "y": int(start["y"])},
                   {"type": "pointerDown", "button": 0}]
        for i in range(1, steps + 1):
            actions.append({
                "type": "pointerMove",
                "x": int(start["x"] + (end["x"] - start["x"]) * i / steps),
                "y": int(start["y"] + (end["y"] - start["y"]) * i / steps)})
        actions.append({"type": "pointerUp", "button": 0})
        self.pointer(actions)

    def wheel(self, x: float, y: float, dy: float, *, dx: float = 0, times: int = 1,
              pause_ms: int = 0) -> None:
        """Turn the wheel over (x, y). A `wheel` source, which is its own BiDi input type.

        THE DELTA'S UNIT IS NOT CDP'S. `Input.dispatchMouseEvent` takes DEVICE pixels and the
        `wheel` event reports `deltaY / devicePixelRatio` (constraint 297); BiDi's `scroll` takes
        CSS pixels, so the page receives what was asked for. A driver that reuses a CDP figure here
        scrolls by the ratio too far — which is the M11/M12/M16 trap from the other side, so the
        unit is stated at the one place a caller passes it.

        `pause_ms` separates the notches. A burst with no gap is still delivered one event per
        notch (constraint 298 measured that in Chrome), but a kernel that coalesces into its tail
        will merge them, and a gate about scroll DISTANCE does not care while one about record
        COUNTS does.
        """
        actions: list = [{"type": "scroll", "x": int(x), "y": int(y),
                          "deltaX": int(dx), "deltaY": int(dy)}]
        for _ in range(max(0, times - 1)):
            if pause_ms:
                actions.append({"type": "pause", "duration": int(pause_ms)})
            actions.append({"type": "scroll", "x": int(x), "y": int(y),
                            "deltaX": int(dx), "deltaY": int(dy)})
        self.call("input.performActions", {"context": self.ctx, "actions": [{
            "type": "wheel", "id": "wheel1", "actions": actions}]})

    def keys(self, actions: list) -> None:
        """One key action sequence, verbatim. The ONE place a key source is named.

        BiDi's `keyDown.value` IS EXACTLY ONE CODE POINT, which is why a named key cannot be sent
        as the string `"ArrowDown"`: the protocol would refuse it. The code points are `KEYS`.
        """
        self.call("input.performActions", {"context": self.ctx, "actions": [{
            "type": "key", "id": "keyboard1", "actions": actions}]})

    def type_keys(self, text: str) -> None:
        self.keys([a for ch in text for a in
                   ({"type": "keyDown", "value": ch}, {"type": "keyUp", "value": ch})])

    @contextlib.contextmanager
    def held(self, *names: str):
        """Hold modifier keys DOWN across whatever the block does, POINTER AND WHEEL ACTIONS INCLUDED.

        THE RELEASE IS IN A `finally` BECAUSE A STUCK MODIFIER POISONS THE REST OF THE SESSION, not
        just the block: every later keystroke would arrive as Ctrl+key, and `input.releaseActions`
        is the only other thing that would undo it.
        """
        unknown = [n for n in names if n not in KEYS]
        if unknown:
            raise BidiError("no BiDi key value recorded for %s; KEYS has %s"
                            % (", ".join(map(repr, unknown)), ", ".join(sorted(KEYS))))
        self.keys([{"type": "keyDown", "value": KEYS[n]} for n in names])
        try:
            yield self
        finally:
            self.keys([{"type": "keyUp", "value": KEYS[n]} for n in reversed(names)])

    def press(self, name: str, *, alt: bool = False, ctrl: bool = False, shift: bool = False,
              meta: bool = False, times: int = 1) -> None:
        """Press a NAMED key, optionally under modifiers held down across it.

        `name` is a `KEYS` key or a single character. An unknown name RAISES rather than being
        typed as text: a gate that silently sent the eleven letters of `"ArrowDown"` would report
        a cursor that did not move and blame the program (`cdp.Page.press` refuses the same way).

        A modifier is a keyDown before and a keyUp after, because the page reads it off the key
        event's own `altKey`/`ctrlKey` — `src/wm/winhost.mjs`'s `modifierBits`. A dropped modifier
        is a DIFFERENT key, not a weaker one: Alt+Left is Back and a bare Left is bound to nothing.
        """
        if name not in KEYS and len(name) != 1:
            raise BidiError("no BiDi key value recorded for %r; KEYS has %s"
                            % (name, ", ".join(sorted(KEYS))))
        value = KEYS.get(name, name)
        held = [KEYS[m] for m, on in (("Alt", alt), ("Control", ctrl), ("Shift", shift),
                                      ("Meta", meta)) if on]
        actions = [{"type": "keyDown", "value": v} for v in held]
        for _ in range(max(1, times)):
            actions.append({"type": "keyDown", "value": value})
            actions.append({"type": "keyUp", "value": value})
        actions.extend({"type": "keyUp", "value": v} for v in reversed(held))
        self.keys(actions)

    def hold_key(self, name: str, ms: int) -> None:
        """Hold a key DOWN for a measured duration, then release it — one atomic action list.

        `press` puts the keyDown and the keyUp in one `performActions` with nothing between them,
        so a page that reads key STATE once a frame can see both records in a single poll and
        conclude the key was never held. That is not a bug in the page: Doom's own
        `G_BuildTiccmd` reads the current key state at tic time and drops a tap that spans no tic
        boundary, so a gate pressing that way asks for something the original does not guarantee
        either. It fails INTERMITTENTLY, because whether the two records land in one task turn is a
        race — measured against `src/bin/doom.mjs`, which turns once per tic held: 20 presses
        produced 0 of 25 changed lattice points in one run and 20 of 25 in the next, same tree.

        The pause is INSIDE the action list rather than a `time.sleep` between two calls, so the
        driver owns the timing and no other input can interleave. The keyUp is in the same list for
        `held`'s reason: a stuck key poisons every later keystroke in the session.
        """
        if name not in KEYS and len(name) != 1:
            raise BidiError("no BiDi key value recorded for %r; KEYS has %s"
                            % (name, ", ".join(sorted(KEYS))))
        value = KEYS.get(name, name)
        self.keys([
            {"type": "keyDown", "value": value},
            {"type": "pause", "duration": max(1, int(ms))},
            {"type": "keyUp", "value": value},
        ])

    def screenshot(self, path: str | pathlib.Path) -> None:
        out = self.call("browsingContext.captureScreenshot", {"context": self.ctx})
        pathlib.Path(path).write_bytes(base64.b64decode(out["data"]))


def main(argv: list[str] | None = None) -> int:  # pragma: no cover - smoke test only
    """The self-test, which is also the evidence the claim in the docstring rests on."""
    bad = []
    with Firefox() as ff:
        ff.navigate("data:text/html,<h1 id=x>hello</h1>")
        if ff.evaluate("document.getElementById('x').textContent") != "hello":
            bad.append("evaluate did not read the page")
        ff.evaluate("(() => { window.__hits = [];"
                    " document.body.addEventListener('dblclick',"
                    "   (e) => window.__hits.push(e.isTrusted)); return 1 })()")
        ff.dblclick(20, 20)
        hits = ff.evaluate("JSON.stringify(window.__hits)")
        print("dblclick isTrusted: %s" % hits)
        if hits != [True]:
            bad.append("a real double-click did not arrive trusted: %r" % (hits,))

        ff.evaluate("(() => { window.__keys = []; document.addEventListener('keydown',"
                    " (e) => window.__keys.push([e.key, e.isTrusted, e.altKey]));"
                    " document.body.tabIndex = 0; document.body.focus(); return 1 })()")
        for name in sorted(KEYS):
            if name in ("Alt", "Control", "Shift", "Meta"):
                continue
            ff.press(name, alt=True)
        got = ff.evaluate("JSON.stringify(window.__keys)") or []
        # The held Alt is a keydown of its own, so the modifier's own records are filtered out.
        seen = [row for row in got if row[0] != "Alt"]
        want = [name for name in sorted(KEYS) if name not in ("Alt", "Control", "Shift", "Meta")]
        print("keys     %s" % [row[0] for row in seen])
        if [row[0] for row in seen] != want:
            bad.append("KEYS does not deliver what it names: wanted %s, got %s"
                       % (want, [row[0] for row in seen]))
        if not all(row[1] for row in seen):
            bad.append("a pressed key did not arrive trusted: %r" % (seen,))
        if not all(row[2] for row in seen):
            bad.append("`alt=True` did not reach the page as `altKey`, so Alt+Left is a bare "
                       "Left and the verb is lost: %r" % (seen,))
        ff.evaluate("(() => { window.__mods = []; document.body.addEventListener('mousedown',"
                    " (e) => window.__mods.push([e.ctrlKey, e.isTrusted])); return 1 })()")
        with ff.held("Control"):
            ff.click(30, 30)
        ff.click(30, 30)
        mods = ff.evaluate("JSON.stringify(window.__mods)")
        print("held     mousedown [ctrlKey, isTrusted] %s" % (mods,))
        if mods != [[True, True], [False, True]]:
            bad.append("`held('Control')` did not hold a modifier over a trusted pointer press "
                       "and release it afterwards: wanted [[true,true],[false,true]], got %r"
                       % (mods,))

        ff.evaluate("(() => { window.__wheel = []; document.addEventListener('wheel',"
                    " (e) => { e.preventDefault();"
                    "   window.__wheel.push([e.ctrlKey, e.isTrusted, e.deltaY, e.deltaMode]) },"
                    " { passive: false }); return 1 })()")
        with ff.held("Control"):
            ff.wheel(40, 40, 120)
        ff.wheel(40, 40, 120)
        wheels = ff.evaluate("JSON.stringify(window.__wheel)")
        print("held     wheel [ctrlKey, isTrusted, deltaY, deltaMode] %s" % (wheels,))
        if wheels != [[True, True, 120, 0], [False, True, 120, 0]]:
            bad.append("`held('Control')` did not hold a modifier over a trusted WHEEL and release "
                       "it afterwards, or the delta did not arrive in CSS px: wanted "
                       "[[true,true,120,0],[false,true,120,0]], got %r" % (wheels,))

        ff.set_viewport(420, 500)
        narrow = ff.evaluate("JSON.stringify([innerWidth, innerHeight, devicePixelRatio])")
        print("viewport %s after set_viewport(420, 500)" % (narrow,))
        if narrow[:2] != [420, 500]:
            bad.append("set_viewport did not resize the viewport: wanted [420, 500], got %r"
                       % (narrow[:2],))

        ratios = []
        for ask in (2, 1.5):
            ff.set_dpr(ask)
            ratios.append(ff.evaluate("devicePixelRatio"))
        ff.navigate("data:text/html,<h3 id=y>after</h3>")
        ratios.append(ff.evaluate("devicePixelRatio"))
        ff.set_dpr(None)
        ratios.append(ff.evaluate("devicePixelRatio"))
        print("dpr      %s after set_dpr(2), set_dpr(1.5), a navigation, and set_dpr(None)"
              % (ratios,))
        if ratios != [2, 1.5, 1.5, 1]:
            bad.append("set_dpr did not choose the context's ratio, keep it across a navigation "
                       "and release it: wanted [2, 1.5, 1.5, 1], got %r" % (ratios,))

        print("firefox %s" % ff.evaluate("navigator.userAgent"))
    if bad:
        for line in bad:
            print("BAD  %s" % line)
        return 1
    print("ok: Firefox can be navigated, evaluated and given REAL trusted input")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
