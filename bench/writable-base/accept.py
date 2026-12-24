"""CAN A READER EDIT THE SYSTEM ITSELF, AND DOES A RELOAD PUT IT BACK? (397)

The owner's ask, in their words: *"i would prefer if the entire filesystem is editable by the
user"*, *"even if it breaks things. this allows the user to play around and see what happens when
things are changed"*, *"and then on reload it is fixed"*.

TWO ARMS, AND THE SECOND IS WHAT MAKES THE FIRST MEAN ANYTHING. The published bundle must ACCEPT a
write into `/usr` and lose it on reload; the developer tree, assembled from the same repository
with no generated flag, must still REFUSE with EROFS by name. One arm alone cannot tell "the base
is writable" from "nothing in this system is read-only" -- which is the anti-vacuity shape
`bench/shell-landing/firefox-session.py` already records for the seed, one level out.

It starts BOTH origins itself. Pointing it at a server someone else started is how a run measures
a tree nobody is working in: the two arms differ by ONE generated file, and a stale `build/publish`
makes the ephemeral arm a reading about a previous assembly.

`bench/writable-base/probe.mjs` is the node-only half, over the real dispatch table with no
browser. This half is the one that goes through a real prompt in a real process: the write is
`editor`'s own ctrl-S and the read-back is `cat`, so no reading here shares an expression with the
kernel it is measuring.

    python3 bench/writable-base/accept.py
    python3 bench/writable-base/accept.py --keep      # leave the bundle for a look
"""
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import cdp  # noqa: E402

DOC = "/usr/doc/doom.txt"
MARK = "WRITABLE-BASE-PROOF"
EPHEMERAL_PORT = 8891
DEVTREE_PORT = 8892

STATE = """(() => { const r = globalThis.INDEX || {}; return JSON.stringify({
  phase: String(r.phase || ''), ephemeral: r.ephemeral === true,
  writable: ((r.mounts && r.mounts.rows) || []).filter((x) => x.writable === true)
    .map((x) => x.where).sort(),
  titles: [...document.querySelectorAll('.window h2')].map((h) => h.textContent.trim()) }) })()"""

CLAUSES = []


def clause(name, ok, detail=""):
    CLAUSES.append({"name": name, "ok": bool(ok), "detail": str(detail)[:400]})
    print("  %-4s %s%s" % ("ok" if ok else "RED", name,
                           ("   <- " + str(detail)[:200]) if detail else ""))


def fatal(why):
    """A harness MUST fail when it cannot reach what it was pointed at, rather than score it."""
    print("\nFATAL: %s" % why)
    print("This run measured NOTHING. It is not a pass and not a failure of the subject.")
    sys.exit(3)


def focus_term(page):
    return page.evaluate(
        "(() => { const t = [...document.querySelectorAll('.window')]"
        ".find((w) => ((w.querySelector('h2')||{}).textContent||'').includes('Terminal'));"
        " const el = t && (t.querySelector('.terminal') || t.querySelector('canvas'));"
        " if (el) el.focus(); return !!el })()")


def transcript(page, tail=200000):
    """The terminal's own scrollback -- what a reader can see, not an internal count."""
    return page.evaluate(
        "(() => { const host = globalThis.INDEX && globalThis.INDEX.host;"
        " if (!host) return ''; const e = [...host.frames.values()].find((x) => x.term);"
        " return e ? e.term.transcript.slice(-%d) : '' })()" % tail)


def wait_live(page, url, why):
    page.navigate(url)
    st = {}
    deadline = time.time() + 90
    while time.time() < deadline:
        st = json.loads(page.evaluate(STATE))
        if st["phase"] == "live":
            return st
        time.sleep(0.5)
    fatal("%s never reached live: %s" % (why, st))


def run_cmd(page, cmd, settle=3):
    """Type a command and WAIT FOR THE PROMPT, rather than sleeping a guess.

    A fixed settle raced the shell and scored three clauses against output that had not arrived.
    The returned reading is the region AFTER this command's own echo: an offset into the
    transcript is wrong, because it is a ROLLING buffer and a prefix length stops addressing the
    same byte once it scrolls.
    """
    focus_term(page)
    before = transcript(page).count("~$")
    page.type_keys(cmd + "\n")
    deadline = time.time() + max(settle, 25)
    out = ""
    while time.time() < deadline:
        time.sleep(0.4)
        out = transcript(page)
        if out.count("~$") > before:
            time.sleep(0.5)
            out = transcript(page)
            break
    return out.rsplit(cmd, 1)[-1]


def save_through_editor(page, doc, mark):
    """Open `doc`, type a mark, ctrl-S, and return the runs the editor DREW.

    BACKGROUNDED on purpose: in the foreground `editor` holds the shell until its window goes, so
    every later command queues behind it and a read-back reads nothing. The deadline is no way out
    of that — it bounds IDLE TIME and this rig keeps typing (constraint 471) — so the `&` is the
    whole mechanism and not an optimisation. ctrl-S still reaches it because the canvas is focused
    directly and not through the shell.
    """
    run_cmd(page, "editor -p %s &" % doc, settle=4)
    page.evaluate(
        "(() => { const t = [...document.querySelectorAll('.window')]"
        ".find((w) => ((w.querySelector('h2')||{}).textContent||'').includes('editor'));"
        " const el = t && t.querySelector('canvas'); if (el) el.focus(); return !!el })()")
    page.type_keys(mark)
    time.sleep(0.8)
    for kind in ("rawKeyDown", "keyUp"):
        page.call("Input.dispatchKeyEvent", type=kind, key="s", code="KeyS",
                  windowsVirtualKeyCode=83, nativeVirtualKeyCode=83, modifiers=2)
    time.sleep(2.0)
    return json.loads(page.evaluate(
        "(() => { const host = globalThis.INDEX && globalThis.INDEX.host;"
        " const w = [...document.querySelectorAll('.window')]"
        ".find((x) => ((x.querySelector('h2')||{}).textContent||'').includes('editor'));"
        " if (!w || !host) return '[]';"
        " const e = [...host.frames.values()].find((x) => x.win && x.win.el === w);"
        " return JSON.stringify((e && e.surface && e.surface.runs || []).map((r) => r.text)) })()"))


def serve(root, port):
    return subprocess.Popen(
        [sys.executable, str(ROOT / "scripts" / "serve.py"), "--root", str(root),
         "--port", str(port)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, cwd=str(ROOT))


def main():
    keep = "--keep" in sys.argv
    bundle = pathlib.Path(tempfile.mkdtemp(prefix="writable-base-")) / "publish"
    r = subprocess.run([sys.executable, str(ROOT / "scripts" / "publish.py"),
                        "--out", str(bundle)],
                       capture_output=True, text=True, cwd=str(ROOT))
    if r.returncode != 0:
        fatal("publish.py failed: %s" % (r.stderr or r.stdout)[-600:])

    # The two arms differ by exactly one generated file. Assert that BEFORE measuring, or a run
    # can report a difference it never built.
    flag = bundle / "www" / "buildconf.mjs"
    if not flag.exists():
        fatal("the assembled bundle has no www/buildconf.mjs, so there is no ephemeral arm to "
              "measure. publish.py --omit buildconf is the world without it, and this is not it.")
    if (ROOT / "www" / "buildconf.mjs").exists():
        fatal("the REPOSITORY carries www/buildconf.mjs, so the developer arm is not a developer "
              "tree. It is generated and the repository must have no copy (395).")

    servers = [serve(bundle, EPHEMERAL_PORT), serve(ROOT, DEVTREE_PORT)]
    time.sleep(3)
    try:
        eph_url = "http://127.0.0.1:%d/" % EPHEMERAL_PORT
        dev_url = "http://127.0.0.1:%d/www/" % DEVTREE_PORT

        print("=" * 72)
        print("ARM 1 -- THE PUBLISHED BUNDLE: the base must ACCEPT a write")
        print("=" * 72)
        with cdp.Browser(extra_args=("--headless=new",)) as browser:
            page = browser.page()
            page.emulate_device(width=1280, height=820, scale_factor=2, mobile=False)
            st = wait_live(page, eph_url, "the bundle")
            clause("the run really built the ephemeral world", st["ephemeral"] is True,
                   "report.ephemeral=%r" % st["ephemeral"])
            clause("...and all three provider mounts are published writable",
                   st["writable"] == ["/bench", "/etc", "/usr"], json.dumps(st["writable"]))

            before = run_cmd(page, "cat %s" % DOC)
            clause("the base file is readable before the write", len(before.strip()) > 40,
                   "%d B" % len(before))
            clause("...and does not already carry the mark", MARK not in before)

            runs = save_through_editor(page, DOC, MARK)
            note = [r for r in runs if "saved" in r or "NOT" in r or "EROFS" in r]
            clause("ctrl-S on a file in /usr SAVES",
                   any("saved" in r and "NOT" not in r for r in runs),
                   json.dumps(note or runs[-3:]))
            clause("...and the editor does not say EROFS",
                   not any("EROFS" in r for r in runs), json.dumps(note))

            cat_out = run_cmd(page, "cat %s" % DOC, settle=6)
            whole = transcript(page)
            clause("THE WRITTEN BYTES ARE READ BACK BY cat, A DIFFERENT PROCESS",
                   (MARK in cat_out) or (MARK in whole),
                   "in-region=%s in-window=%s" % (MARK in cat_out, MARK in whole))

            run_cmd(page, "mkdir /usr/freshdir")
            lsmk = run_cmd(page, "ls /usr")
            clause("a mkdir in the base lands, and the directory is listed", "freshdir" in lsmk,
                   "after-echo=%r" % lsmk.strip()[:180])

            run_cmd(page, "rm %s" % DOC)
            gone = run_cmd(page, "cat %s" % DOC)
            clause("a file in the base can be deleted, and is really gone",
                   "ENOENT" in gone or "No such" in gone, "after-echo=%r" % gone.strip()[:160])

            print("  --- RELOAD: the system must come back pristine ---")
            st2 = wait_live(page, eph_url, "the bundle, reloaded")
            clause("the desktop still boots after the base was edited and a file deleted",
                   st2["phase"] == "live", json.dumps(st2["titles"]))
            back = run_cmd(page, "cat %s" % DOC, settle=6)
            clause("THE DELETED FILE IS BACK", len(back.strip()) > 40, "%d B" % len(back))
            clause("...and the mark is gone", MARK not in back)
            lsback = run_cmd(page, "ls /usr")
            clause("...and the directory the reader made is gone", "freshdir" not in lsback,
                   "after-echo=%r" % lsback.strip()[:180])

        print()
        print("=" * 72)
        print("ARM 2 -- THE DEVELOPER TREE: the base must still REFUSE")
        print("=" * 72)
        with cdp.Browser(extra_args=("--headless=new",)) as browser:
            page = browser.page()
            page.emulate_device(width=1280, height=820, scale_factor=2, mobile=False)
            st = wait_live(page, dev_url, "the developer tree")
            clause("the run really built the NON-ephemeral world", st["ephemeral"] is False,
                   "report.ephemeral=%r" % st["ephemeral"])
            clause("...and no provider mount is published writable", st["writable"] == [],
                   json.dumps(st["writable"]))

            runs = save_through_editor(page, DOC, MARK)
            note = [r for r in runs if "saved" in r or "NOT" in r or "EROFS" in r]
            clause("ctrl-S on a file in /usr STILL REFUSES",
                   any("NOT saved" in r for r in runs), json.dumps(note or runs[-3:]))
            clause("...and it refuses BY NAME, with EROFS",
                   any("EROFS" in r for r in runs), json.dumps(note))

            mk = run_cmd(page, "mkdir /usr/freshdir")
            clause("a mkdir in the base STILL refuses with EROFS", "EROFS" in mk,
                   "after-echo=%r" % mk.strip()[:180])
    finally:
        for s in servers:
            s.terminate()
        if keep:
            print("\nbundle kept at %s" % bundle)
        else:
            shutil.rmtree(bundle.parent, ignore_errors=True)

    print()
    print("=" * 72)
    bad = [c for c in CLAUSES if not c["ok"]]
    print("%d of %d clause(s) failed" % (len(bad), len(CLAUSES)))
    for b in bad:
        print("  RED  %s   <- %s" % (b["name"], b["detail"]))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
