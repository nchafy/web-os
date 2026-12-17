#!/usr/bin/env python3
"""WHICH PROGRAMS IN `/usr/bin` CAN A READER RUN AT A PROMPT WITHOUT LOSING THE SESSION?

Reported from a real session: `yes` crashes web-os. This probe runs every program in `/usr/bin`
at the REAL prompt on the landing desktop and measures THE PAGE'S OWN LATENCY afterwards.

THE SUBJECT IS A USABLE SESSION AND NOT A RETURNED PROMPT, and the first draft of this probe got
that wrong. Nine of these programs open a window or read fd 0 and then poll, so in the foreground
they hold the prompt for as long as they run -- which is what every shell does. Scoring on "did a
prompt come back" called nine working programs broken and would have buried the one that is not.
A program that holds the prompt leaves the desktop answering in single-digit ms; one that has
taken the session cannot answer at all. See `one()`.

WHY NO REGISTERED CHECK SAW IT. `scripts/check.py` runs `yes` only as `yes | head -1`
(`bench/m4-fs/program.mjs` is M4's SIGPIPE proof), where `head` closes the read end and the signal
kills the writer in two writes. A BARE `yes` has no peer to close anything, so nothing ever sends
SIGPIPE and the program's own cap is the only bound -- and as that cap counted WRITES of one line,
every one of a million of them was delivered to the terminal widget. The check asserts the PIPELINE
and the defect is in the program alone.

(The constant is `LINE_CAP` and the writes are blocks since the fix; this paragraph describes the
world the probe was BUILT for, which is why it is in the past tense. `WRITE_CAP` is gone.)

IT IS NOT AN EXIT CODE EITHER. A program that writes forever has not failed by any test the kernel
applies: the process is alive, the writes succeed, `/proc` is healthy. What is lost is the reader's
ability to do anything next, so that is what gets measured.

EVERY PROGRAM IS RUN IN ITS OWN PAGE LOAD, because the failure under test takes the terminal with
it and a second command typed into a flooded widget measures the flood rather than the program.
That is why this is slow and why it is not a registered check.

WHAT IT CANNOT SEE, STATED. The latency is read AFTER `PROMPT_WAIT`, so a program that starves the
main thread for less than that and then finishes reads as responsive. That is deliberate -- the
subject is a session a reader cannot get back, not a stutter -- but it means this probe is a floor
on the damage and not a measure of it. A program that freezes the desktop for seven seconds passes
here.

`--only NAME` runs one. `--prove-failure` serves the DEFECT and requires the run to report it, so
the clause is shown capable of firing and is shown to be coupled to the block size rather than to
anything downstream of it.

Reuses `bench/m26-desktop/probe.py`'s server, driver and screen reader, so neither the COOP/COEP
headers nor the CDP connect sequence is written a second time here.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "bench" / "m26-desktop"))
sys.path.insert(0, str(REPO / "scripts"))

import probe as M26  # noqa: E402
import cdp  # noqa: E402

#: How long a prompt is waited for. A program that has not answered in this long has not been
#: proved slow -- it has been proved to have taken the terminal, which is the subject.
PROMPT_WAIT = 8.0

#: The argv each program is run with. A BARE INVOCATION IS THE READER'S OWN GESTURE and is what the
#: report is about, so most rows are empty; a row carries arguments only where a bare run would
#: block on fd 0 forever and so measure the READ and not the program (`cat`, `grep`, `sort`,
#: `uniq`, `wc`, `head`, `tail` with no operand are stdin filters).
ARGV = {
    "cat": ["/usr/share/hello.txt"],
    "grep": ["hello", "/usr/share/hello.txt"],
    "sort": ["/usr/share/hello.txt"],
    "uniq": ["/usr/share/hello.txt"],
    "wc": ["/usr/share/hello.txt"],
    "head": ["/usr/share/hello.txt"],
    "tail": ["/usr/share/hello.txt"],
    "cp": ["/usr/share/hello.txt", "/tmp/m31-cp"],
    "mv": ["/tmp/m31-cp", "/tmp/m31-mv"],
    "rm": ["/tmp/m31-mv"],
    "mkdir": ["/tmp/m31-dir"],
    "rmdir": ["/tmp/m31-dir"],
    "touch": ["/tmp/m31-touch"],
    "stat": ["/usr/share/hello.txt"],
    "kill": ["-0", "1"],
    "sleep": ["0.1"],
    "echo": ["m31"],
    # `list` AND NOT `show`: `show` is not a verb this program has (`copy`, `paste`, `list` are its
    # three), so the row was measuring the usage-error path rather than the program. `list` is the
    # one verb that neither reads fd 0 nor writes anything, which is what this table needs.
    "xclip": ["list"],
    "dpkg": ["list"],
}

#: The program `--prove-failure` restores the defect in. It is the reported one.
CANARY = "yes"


def programs() -> list[str]:
    return sorted(p.stem for p in (REPO / "src" / "bin").glob("*.mjs"))


def lined_yes() -> dict[str, bytes]:
    """`yes` writing A LINE PER SYSCALL instead of a block -- THE DEFECT, AS A WORLD.

    This is the control and it is the reported bug's own shape: one `write` per line is one
    `#wakeMasters`, one `term` relay cycle and one main-thread display list per two bytes
    (src/bin/yes.mjs's header carries the measurement). The run MUST then report `yes` HUNG. If it
    comes back, the block size is not what fixed it and the diagnosis is wrong.
    """
    path = REPO / "src" / "bin" / "yes.mjs"
    src = path.read_text()
    # ONE PATCH POINT, AND IT IS THE BLOCK ITSELF -- a block of exactly one line. Every other
    # quantity in the program is DERIVED from `block`: `perBlock` becomes 1 so the cap counts
    # writes again, the write sends one line, and the short-write resume cannot fire because
    # `at === block.length` immediately. So the defect is restored by changing the one fact it is
    # about, and a half-world is not expressible.
    #
    # IT WAS TWO PATCH POINTS FIRST AND THAT VERSION PROVED NOTHING. Patching only the write left
    # the accounting advancing by a whole block, so the loop still ran its 31 times, wrote 62
    # bytes, and the control came back GREEN reporting the FIXED program's own total. A control
    # that patches a SUBSET of a derived quantity is indistinguishable from the fix, which is why
    # this one patches the thing the others are derived from.
    sites = {
        "  const block = blockOf(lineBytes);\n":
            "  const block = lineBytes;  // CONTROL: a block of one line\n",
    }
    missing = [k for k in sites if k not in src]
    if missing:
        raise SystemExit(
            f"STALE AS A RIG: {path} no longer carries {missing}, so this control patches "
            "nothing and would offer the UNCHANGED program as proof of the defect"
        )
    patched = src
    for needle, repl in sites.items():
        patched = patched.replace(needle, repl)
    return {"/src/bin/yes.mjs": patched.encode()}


#: How many trivial round trips the responsiveness reading averages, and the ceiling a RESPONSIVE
#: page must stay under. A `page.evaluate` of `1` is one CDP round trip plus one main-thread task,
#: so it measures exactly what a reader's keystroke has to get through.
#:
#: 150 ms is NOT a tuned threshold and does not need to be: the two populations are three orders of
#: magnitude apart, measured. A healthy page answers in single-digit ms; the reported defect could
#: not answer an 8 s poll loop in 29 s, which is >3,000 ms per round trip.
LATENCY_SAMPLES = 5
RESPONSIVE_MS = 150.0


def latency_ms(page) -> float:
    """Mean main-thread round trip. `inf` if the page cannot answer at all."""
    total = 0.0
    for _ in range(LATENCY_SAMPLES):
        t = time.time()
        try:
            page.evaluate("1")
        except Exception:
            return float("inf")
        total += (time.time() - t) * 1000.0
    return round(total / LATENCY_SAMPLES, 1)


def one(page, name: str) -> dict:
    """Run `name` at the prompt and report whether it LEFT THE SESSION USABLE.

    THE SUBJECT IS NOT WHETHER A PROMPT CAME BACK, and getting that wrong is a false positive on a
    third of this directory. `files`, `editor`, `paint`, `imgview`, `top`, `term`, `winopen`,
    `sh` and `desktop` open a window or read fd 0 and then poll; in the FOREGROUND they hold the
    prompt for as long as they run, which is what every shell does and is not a defect. A clause
    reading "no prompt" as "hung" would have reported nine working programs as broken and buried
    the one that is not.

    So the reading is the PAGE'S OWN LATENCY, which is what a reader loses and what the reported
    bug destroyed: a program that holds the prompt leaves the desktop answering in single-digit ms,
    and one that has taken the session cannot answer at all. `took_session` is the defect; `prompt`
    is kept as a second reading because the two together name which of the three states a program
    is in.
    """
    line = " ".join([name] + ARGV.get(name, []))
    started = time.time()
    page.type_keys(line + "\n")
    screen, prompt, channel = "", False, ""
    deadline = started + PROMPT_WAIT
    while time.time() < deadline:
        time.sleep(0.2)
        try:
            screen = page.evaluate(M26.SCREEN) or ""
        except Exception as exc:  # the page itself went away, which is a reading and not an error
            channel = f"{type(exc).__name__}: {exc}"[:120]
            break
        # THE TAIL OF THE CURRENT SCREEN, NEVER A SLICE FROM A PRE-RUN OFFSET. The terminal is a
        # SLIDING WINDOW of `MAX_LINES` 400 (`src/wm/terminal.mjs:123` splices the front off), so
        # its text SHRINKS once a program passes 400 lines -- and the fixed `yes` emits a million.
        # A `screen[before:]` slice is then empty, the regex cannot match, and a program whose
        # prompt DID come back is reported as having taken the session. `drew` was wrong for the
        # same reason: it measured an arbitrary offset into the window and not what the program
        # wrote, which is 2 MB for `yes` and was reported as 860 characters.
        if re.search(r"\$\s*$", screen) and line in screen:
            prompt = True
            break
    elapsed = round(time.time() - started, 2)
    ms = float("inf") if channel else latency_ms(page)
    return {
        "program": name,
        "line": line,
        "prompt": prompt,
        "latencyMs": None if ms == float("inf") else ms,
        "took_session": ms > RESPONSIVE_MS,
        "seconds": elapsed,
        # THE WINDOW'S SIZE AND NOT THE PROGRAM'S OUTPUT, named for what it is. A program that
        # wrote more than 400 lines reports the cap here, which is the terminal's figure.
        "screenChars": len(screen),
        "channel": channel,
        "tail": screen[-120:].replace("\n", "\\n"),
    }


def boot(browser, port: int):
    page = browser.page()
    page.emulate_device(width=M26.VIEW_W, height=M26.VIEW_H, scale_factor=2, mobile=False)
    page.navigate(f"http://127.0.0.1:{port}/www/")
    deadline = time.time() + 120
    while time.time() < deadline:
        st = page.evaluate(
            "(() => ({ phase: String((globalThis.INDEX||{}).phase||'') }))()") or {}
        if st.get("phase") == "live":
            break
        time.sleep(0.25)
    else:
        raise SystemExit("the desktop never reached `live`")
    M26.settle(page, 600)
    r = M26.focus_prompt(page)
    if r.get("error"):
        raise SystemExit(f"no prompt to type at: {r['error']}")
    return page


def run(names: list[str], override: dict[str, bytes], headed: bool) -> dict:
    httpd, port = M26.serve_repo(override)
    # ONE PAGE LOAD PER PROGRAM MEANS ~70 REQUESTS x 35 PROGRAMS, and a 2,500-line request log
    # buried the one line that said the run had died. The reading is the table, not the GETs.
    httpd.RequestHandlerClass.log_message = lambda *a, **k: None
    rows = []
    args = () if headed else ("--headless=new",)
    try:
        for name in names:
            # A FRESH BROWSER PER PROGRAM. A flooded terminal is not a prompt, so a second command
            # typed into the same page would measure the first program's damage.
            with cdp.Browser(extra_args=args) as browser:
                page = boot(browser, port)
                rows.append(one(page, name))
            r = rows[-1]
            verdict = ("TOOK SESSION" if r["took_session"]
                       else "ok         " if r["prompt"] else "holds prompt")
            print(f"  {verdict} {name:<9} {str(r['latencyMs']):>8} ms  "
                  f"{r['screenChars']:>7} on screen", flush=True)
    finally:
        httpd.shutdown()
    return {
        "wait": PROMPT_WAIT, "responsiveMs": RESPONSIVE_MS, "rows": rows,
        # THE DEFECT. A program that holds the prompt is not in this list.
        "tookSession": sorted(r["program"] for r in rows if r["took_session"]),
        # The second reading, for the record and not as a verdict.
        "heldPrompt": sorted(r["program"] for r in rows
                             if not r["prompt"] and not r["took_session"]),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--only", action="append", default=[],
                    help="run just this program; repeatable")
    ap.add_argument("--prove-failure", action="store_true",
                    help=f"serve `{CANARY}` writing a line per syscall; it MUST take the session")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--json", type=pathlib.Path)
    a = ap.parse_args(argv)

    if a.prove_failure:
        print(f"CONTROL: `{CANARY}` writing A LINE PER SYSCALL -- it MUST hang")
        out = run([CANARY], lined_yes(), a.headed)
        took = CANARY in out["tookSession"]
        print(json.dumps(out, indent=2))
        print(f"the control reproduced the defect: a line-at-a-time `{CANARY}` took the session"
              if took else
              f"THE CONTROL PROVED NOTHING: a line-at-a-time `{CANARY}` left the page responsive, "
              "so the block size is not what fixed it")
        return 0 if took else 4

    names = a.only or programs()
    print(f"{len(names)} programs, one page load each, {PROMPT_WAIT}s for a prompt, "
          f"then the page's own latency (responsive is under {RESPONSIVE_MS} ms)")
    out = run(names, {}, a.headed)
    if a.json:
        a.json.write_text(json.dumps(out, indent=2))
    print(json.dumps({"tookSession": out["tookSession"],
                      "heldPrompt": out["heldPrompt"]}, indent=2))
    return 1 if out["tookSession"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
