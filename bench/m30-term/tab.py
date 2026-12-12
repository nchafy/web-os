#!/usr/bin/env python3
"""DOES TAB COMPLETE A PATH AT A REAL PROMPT?

HOW THE CHILD CLAUSE READS. `cat` echoes what it reads. In cooked mode the discipline echoes `hi`
as it is typed AND `cat` prints it back, so `hi` appears TWICE; with raw mode leaked, `cat` is fed
one byte per read and prints each once, so it appears ONCE. That is the whole distinction, and it
needs no `stty` -- which this ABI does not have.

`cat` IS THE LAST GESTURE DELIBERATELY. A `cat` started at this prompt cannot be ended: Ctrl-D
produces no screen change and no later command runs. MEASURED ON BOTH TREES -- HEAD's
`src/bin/sh.mjs`, served in place, wedges identically -- so it is a standing defect and not this
change's, and nothing after this step would be measuring anything.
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
        ("theLineCompleted", "theTabLeftNoLiteralTab", "theCompletedWordIsARealPath",
         "theTypedLineCommitsOnEof"),
    ),
    "no-restore": (
        "src/bin/sh.mjs",
        "    releaseTerminal(sh, had);\n",
        "    void had;\n",
        ("theChildGetsACookedTerminal",),
    ),
    "drop-type-ahead": (
        "src/bin/sh.mjs",
        "    sh.pending = from < bytes.length ? bytes.slice(from) : null;\n",
        "    sh.pending = null;\n",
        ("theTypeAheadLinesAllRan",),
    ),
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
