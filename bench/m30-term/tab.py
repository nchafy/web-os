#!/usr/bin/env python3
"""DOES TAB COMPLETE A PATH AT A REAL PROMPT?

Reported from a real session as `~$ ls Desk` sitting there doing nothing. Measured, Chrome
headless, 2026-12-10, on the tree as it then stood:

    before   'ls Desk\\t'                      -- Tab was echoed as a literal tab
    before   'ls Desk\\t\\nls: Desk: ENOENT\\n~$ '  -- ...and ran as a word with a tab in it
    after    'ls Desktop/'                    -- and Enter lists the Desktop's own entries

WHY NO REGISTERED CHECK SAW IT: nothing in this project had ever typed a Tab at a prompt. The
cause was that `sh` has no line editor -- it read whole lines out of fd 0 and relied on the pty's
CANONICAL mode, and `src/kernel/pty.mjs` buffers byte 9 into the pending line as ordinary data. So
the shell was handed the Tab only after Enter, by which time completion is a command nobody can
run. The completion POLICY already existed and was already tested under node
(`shlex.complete`, `bench/m5-sh/probe.mjs`); what was missing was anything that could see a Tab as
it was typed, which means ICANON off, which means `sh` owning its own echo.

SEVEN CLAUSES AND FOUR CONTROLS, each naming its own subset. TWO OF THE CLAUSES ARE DEFECTS THIS
PROBE FOUND IN THE CHANGE IT WAS WRITTEN FOR, which is the only reason they are here:

    `theTypeAheadLinesAllRan`     a raw `read` is NOT one line. The first editor returned at the
                                  first newline and let the rest of the buffer fall on the floor,
                                  so `echo a1\\necho a2\\necho a3\\n` typed as one burst ran a1 and
                                  a2 and NEVER RAN a3 -- with every character of a3 on screen,
                                  which is the worst available picture.
    `theTypedLineCommitsOnEof`    the canonical discipline DELIVERS a typed line on ^D
                                  (`src/kernel/pty.mjs`'s VEOF branch calls `#commitLine`). The
                                  first editor ignored it, so `echo dee` ^D `echo after` ran
                                  `echo deeecho after`.

THE CONTROLS:

    --control no-raw-mode   `sh.edit` forced false, so the shell never takes the terminal. This is
                            the tree as it shipped. MUST move the three completion clauses AND
                            `theTypedLineCommitsOnEof` -- see that row's note; the cooked path
                            delivers a ^D-terminated line with no newline and the buffered loop
                            never runs it. MUST HOLD `theTypedTextIsOnScreen`, which is the
                            positive control for the whole rig: in that world the DISCIPLINE
                            echoes, so a run that lost the text lost the terminal and is not
                            measuring completion at all.
    --control no-restore    the `finally` that hands the terminal back is removed. MUST move
                            `theChildGetsACookedTerminal` and ONLY that one. It is the defect this
                            change had to be designed against rather than discover: a termios
                            belongs to the PTY, so a shell that spawned anything with ICANON off
                            would hand every program after it a terminal with no line discipline.
    --control drop-type-ahead        the buffer past the newline is discarded. MUST move
                                     `theTypeAheadLinesAllRan` and ONLY that one.
    --control eof-drops-a-typed-line ^D on a typed line does nothing. MUST move
                                     `theTypedLineCommitsOnEof` and ONLY that one.

HOW THE CHILD CLAUSE READS. `cat` echoes what it reads. In cooked mode the discipline echoes `hi`
as it is typed AND `cat` prints it back, so `hi` appears TWICE; with raw mode leaked, `cat` is fed
one byte per read and prints each once, so it appears ONCE. That is the whole distinction, and it
needs no `stty` -- which this ABI does not have.

`cat` IS THE LAST GESTURE DELIBERATELY. A `cat` started at this prompt cannot be ended: Ctrl-D
produces no screen change and no later command runs. MEASURED ON BOTH TREES -- HEAD's
`src/bin/sh.mjs`, served in place, wedges identically -- so it is a standing defect and not this
change's, and nothing after this step would be measuring anything.

Reuses `bench/m26-desktop/probe.py`'s server, driver and screen reader, so neither the COOP/COEP
headers nor the CDP connect sequence is written a second time here.
"""
import sys
import time
import pathlib

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import cdp  # noqa: E402

#: (the file, the line as written, what the control serves instead, the clauses it must move).
#: THE ANCHOR IS A WHOLE LINE WITH ITS INDENT, so a patch cannot land inside a comment that happens
#: to quote the same expression.
CONTROLS = {
    "no-raw-mode": (
        "src/bin/sh.mjs",
        "  sh.edit = sh.tty >= 0;\n",
        "  sh.edit = false;\n",
        # THE FOURTH ENTRY IS NOT COLLATERAL AND WAS NOT PREDICTED. In cooked mode the discipline's
        # VEOF branch DELIVERS a typed line, but it delivers it with NO TRAILING NEWLINE -- and the
        # buffered read loop runs a line only when it finds one, so the bytes sit in `rest` and
        # `echo dee` never runs. That is a standing defect of the cooked path, reachable through
        # this control and no longer reachable at a terminal. Declared rather than tolerated: a
        # control whose subset is guessed is a control that cannot fail.
        ("theLineCompleted", "theTabLeftNoLiteralTab", "theCompletedWordIsARealPath",
         "theTypedLineCommitsOnEof"),
    ),
    "no-restore": (
        "src/bin/sh.mjs",
        "    releaseTerminal(sh, had);\n",
        "    void had;\n",
        ("theChildGetsACookedTerminal",),
    ),
    # A RAW READ IS NOT ONE LINE, and this is the world where the rest of the buffer falls on the
    # floor. It is the shape the editor was FIRST WRITTEN IN and the defect this probe caught.
    "drop-type-ahead": (
        "src/bin/sh.mjs",
        "    sh.pending = from < bytes.length ? bytes.slice(from) : null;\n",
        "    sh.pending = null;\n",
        ("theTypeAheadLinesAllRan",),
    ),
    # ...and the world where ^D on a TYPED line does nothing, which is what the editor did until
    # the canonical discipline's own VEOF branch was read properly.
    "eof-drops-a-typed-line": (
        "src/bin/sh.mjs",
        "      if (!text) return { eof: true };\n",
        "      if (!text) return { eof: true };\n      return null;\n",
        ("theTypedLineCommitsOnEof",),
    ),
}


def override_for(name: str) -> dict:
    rel, find, replace, _ = CONTROLS[name]
    text = (REPO / rel).read_text()
    if text.count(find) != 1:
        raise SystemExit(
            f"bench/m30-term/tab.py is STALE AS A RIG: {rel} does not contain exactly one\n"
            f"  {find!r}\n"
            f"so --control {name} cannot be served. Fix the anchor rather than dropping the clause.")
    return {f"/{rel}": text.replace(find, replace, 1).encode()}


def screen(page) -> str:
    return page.evaluate(M26.SCREEN) or ""


def main() -> int:
    control = ""
    if "--control" in sys.argv:
        i = sys.argv.index("--control")
        if i + 1 >= len(sys.argv) or sys.argv[i + 1] not in CONTROLS:
            print("usage: tab.py [--control %s]" % "|".join(CONTROLS))
            return 2
        control = sys.argv[i + 1]
    override = override_for(control) if control else {}
    print("control:", control or "(none)")
    httpd, port = M26.serve_repo(override)
    clauses: dict[str, bool] = {}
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

            # STAND IN THE HOME, so `Desk` is a prefix of something. A shell that landed elsewhere
            # would make every clause here a reading of the cwd and not of the Tab.
            M26.typed(page, "cd ~")
            before = screen(page)

            page.type_keys("ls Desk")
            time.sleep(0.5)
            typed_line = screen(page)[len(before):]

            page.press("Tab")
            time.sleep(1.0)
            line = screen(page)[len(before):]

            page.press("Enter")
            time.sleep(2.5)
            ran = screen(page)[len(before):]

            print("after typing, before Tab:", repr(typed_line))
            print("after the Tab           :", repr(line))
            print("after Enter             :", repr(ran))

            # The positive control for the rig: in BOTH worlds the characters reach the screen,
            # from the shell's echo here and from the discipline's under `no-raw-mode`.
            clauses["theTypedTextIsOnScreen"] = "ls Desk" in typed_line
            clauses["theLineCompleted"] = "ls Desktop/" in line
            clauses["theTabLeftNoLiteralTab"] = "\t" not in line
            # NOT THE SAME CLAUSE AS THE LINE'S TEXT: this is what makes the completion a PATH the
            # shell can resolve rather than a string that looks like one. `programs.desktop` is a
            # `skel/Desktop` row (`src/kernel/providerfs.mjs`), so it is the directory's own words.
            clauses["theCompletedWordIsARealPath"] = (
                "programs.desktop" in ran and "ENOENT" not in ran)

            # ---- TYPED AHEAD: three commands in one burst of keys ----
            #
            # THE COUNT AND NOT THE PRESENCE. `echo z3` puts `z3` on screen whether it ran or not,
            # so a membership test passes for a command that was echoed and dropped — which is the
            # exact picture the defect produced. Twice means the OUTPUT is there as well.
            mark = len(screen(page))
            page.type_keys("echo z1\necho z2\necho z3\n")
            time.sleep(6.0)
            burst = screen(page)[mark:]
            print("three commands in one burst:", repr(burst))
            clauses["theTypeAheadLinesAllRan"] = all(
                burst.count(f"z{n}") >= 2 for n in (1, 2, 3))

            # ---- ^D ON A TYPED LINE delivers it, which is the DISCIPLINE's rule and not
            # readline's. Ignoring it silently removes something the cooked prompt did. ----
            mark = len(screen(page))
            page.type_keys("echo dee")
            time.sleep(0.6)
            page.press_ctrl("D")
            time.sleep(3.0)
            dee = screen(page)[mark:]
            print("^D on a typed line         :", repr(dee))
            clauses["theTypedLineCommitsOnEof"] = dee.count("dee") >= 2

            # ---- and the child, last, for the reason in the docstring ----
            mark = len(screen(page))
            page.type_keys("cat\n")
            time.sleep(1.5)
            page.type_keys("hi\n")
            time.sleep(1.5)
            child = screen(page)[mark:]
            print("cat, with `hi` typed into it:", repr(child))
            clauses["theChildGetsACookedTerminal"] = child.count("hi") >= 2

            print()
            for name, value in clauses.items():
                print("  %-30s %s" % (name, value))
            print()

            if control:
                owed = set(CONTROLS[control][3])
                moved = {n for n, v in clauses.items() if not v}
                print("must move:", sorted(owed))
                print("moved    :", sorted(moved))
                if moved == owed:
                    print("VERDICT: the proof SUCCEEDED")
                    return 0
                print("VERDICT: the control proved nothing it was declared to prove"
                      f" (unexpected {sorted(moved - owed)}, held {sorted(owed - moved)})")
                return 4
            ok = all(clauses.values())
            print("VERDICT:", "ok" if ok else "BAD")
            return 0 if ok else 1
    finally:
        httpd.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
