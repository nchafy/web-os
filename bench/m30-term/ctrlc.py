#!/usr/bin/env python3
"""DOES A CANCELLED COMMAND LEAVE THE NEXT PROMPT ON A FRESH LINE?

Reported from a real session as `~$ ;sl~$ ls~$ ls` -- three prompts and two dead fragments on ONE
line, which reads as a corrupted terminal rather than as a cancelled command.

WHY NO REGISTERED CHECK SAW IT: `www/m4a.html:386` sends the Ctrl-C byte at an EMPTY prompt, so
there is no abandoned text for a prompt to be appended to, and the clause it feeds
(`and the Ctrl-C byte was consumed, not echoed`) tests `echo.text.includes("\\u0003")` -- the raw
BYTE and not the rendering. Both were right about what they asserted. Neither could reach this.
This probe types first and THEN cancels, which is the reader's own gesture.

The cause was `src/kernel/pty.mjs`'s `ISIG` branch consuming the byte and echoing NOTHING. A real
tty writes the caret form; the letter is derived as `^` + (b + 64), so VINTR 3 is `^C`.

Measured, Chrome headless, 2026-12-10:
    fixed    'ls Desk^C\\n~$ '     -- bash's own picture
    control  'ls Desk~$ '          -- the defect, and the reader's screenshot

`--control no-intr-echo` serves `src/kernel/pty.mjs` with the echo line removed and REQUIRES all
three readings to move, because they are three readings of one echo; it exits 4 if any holds.

Reuses `bench/m26-desktop/probe.py`'s server, driver and screen reader, so neither the COOP/COEP
headers nor the CDP connect sequence is written a second time here.
"""
import re
import sys
import time
import pathlib

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import cdp  # noqa: E402


def screen(page) -> str:
    return page.evaluate(M26.SCREEN) or ""


ECHO_LINE = "        if (this.#on(ECHO)) this.#echo([94, b + 64, 13, 10]);\n"


def control_override():
    """THE DEFECT AS A WORLD: the discipline consumes the byte and echoes nothing, which is the
    tree as it shipped. Raises if the anchor is gone, so a patch that missed is not read as a pass.
    """
    p = REPO / "src/kernel/pty.mjs"
    s = p.read_text()
    if s.count(ECHO_LINE) != 1:
        raise SystemExit("STALE AS A RIG: the echo line is not in src/kernel/pty.mjs as written")
    return {"/src/kernel/pty.mjs": s.replace(ECHO_LINE, "").encode()}


def main() -> int:
    control = "--control" in sys.argv
    override = control_override() if control else M26.served_tree(())
    print("control:", "no-intr-echo" if control else "(none)")
    httpd, port = M26.serve_repo(override)
    try:
        with cdp.Browser(extra_args=("--headless=new",)) as browser:
            page = browser.page()
            page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H,
                                scale_factor=2, mobile=False)
            page.navigate(f"http://127.0.0.1:{port}/www/")
            deadline = time.time() + 120
            phase = ""
            while time.time() < deadline:
                st = page.evaluate(
                    "(() => ({ phase: String((globalThis.INDEX||{}).phase||'') }))()") or {}
                phase = st.get("phase") or ""
                if phase == "live":
                    break
                time.sleep(0.5)
            if phase != "live":
                print(f"FATAL the bare URL never reached 'live' (phase={phase!r})")
                return 4
            M26.settle(page, 1200)

            r = M26.focus_prompt(page)
            if r.get("error"):
                print("FATAL could not reach the prompt:", r)
                return 4

            M26.typed(page, "ls")
            before = screen(page)

            # TYPE WITHOUT COMMITTING, then cancel. This is the reader's gesture.
            page.type_keys("ls Desk")
            time.sleep(0.5)
            typed_line = screen(page)[len(before):]

            page.type_keys("\x03")
            time.sleep(0.8)
            tail = screen(page)[len(before):]

            print("after typing, before cancel:", repr(typed_line))
            print("after the cancel           :", repr(tail))

            caret = "^C" in tail
            prompt_own_line = bool(re.search(r"\n[^\n]*\$\s*$", tail))
            no_concat = not re.search(r"Desk[^\n]*\$", tail)

            print()
            print("  the caret form is shown     :", caret)
            print("  the prompt is on a new line :", prompt_own_line)
            print("  no prompt glued to the text :", no_concat)
            ok = caret and prompt_own_line and no_concat
            print()
            if control:
                # The control must move ALL THREE, because they are three readings of one echo.
                moved = [n for n, v in (("caret", caret), ("promptOwnLine", prompt_own_line),
                                        ("noConcat", no_concat)) if not v]
                print("moved:", moved)
                good = moved == ["caret", "promptOwnLine", "noConcat"]
                print("VERDICT:", "the proof SUCCEEDED" if good else "the control proved nothing")
                return 0 if good else 4
            print("VERDICT:", "ok" if ok else "BAD")
            return 0 if ok else 1
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
