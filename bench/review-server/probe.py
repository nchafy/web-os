#!/usr/bin/env python3
"""CAN A REVIEWER TELL WHICH TREE THEY ARE LOOKING AT, AND DOES THE RENAME COST THE KERNEL?

    python3 bench/review-server/probe.py                 # the gate
    python3 bench/review-server/probe.py --prove-failure  # every control at once; MUST report red
    python3 bench/review-server/probe.py --control <name> # one world
    python3 bench/review-server/probe.py --controls       # what each control moves

THE SUBJECT IS `scripts/serve.py --name`, and the defect it closes was measured rather than
imagined: on 2026-12-15 eight review servers were live across six worktrees of this repository, every
one of them answering `http://127.0.0.1:<port>/` with a page titled for the product. A reviewer with
three tabs open had three identical tabs and no way to tell which branch any of them held, so "the
change is on screen" and "the change is on screen IN THE TREE I AM REVIEWING" were the same
sentence. `--name` makes the host and the tab carry the branch.

WHY A BROWSER IS NEEDED AT ALL. The rename moves the page to `<branch>.localhost`, and this product
does not run on an origin that is not cross-origin isolated: `SharedArrayBuffer` is the syscall
channel, and it is only constructible in an isolated context (constraint 31). The Secure Contexts
algorithm says a host ending in `.localhost` is potentially trustworthy
(<https://w3c.github.io/webappsec-secure-contexts/#is-origin-trustworthy>) — but a specification is
not a reading, and an un-isolated origin would leave the desktop dead with every text clause here
green. So isolation is asserted in the engine, and the desktop is asserted to actually come up.

WHAT EACH CONTROL MOVES, DECLARED HERE AND SETTLED BY THE RUN (`docs/PRACTICES.md` P3):

  --control no-name       the same tree, the same port, served WITHOUT `--name`. The world this
                          branch found. MOVES `theTabNamesTheBranch`, `aListingTabNamesTheBranch`
                          and `theLoopbackSpellingRedirectsToTheName`; HOLDS both isolation clauses
                          and the port clauses, which is the control saying the naming is not what
                          boots the kernel.
  --control no-isolation  `--name` AND `--no-isolation`, so the host is named and the headers are
                          gone. MOVES `theNamedOriginIsCrossOriginIsolated` and
                          `theDesktopBootsOnTheNamedOrigin`; HOLDS every naming clause. The mirror
                          of the one above: together they say the two halves are independent, and
                          that a named tab over a dead kernel is a world this gate can see.
  --control port-from-hash
                          `review_port` derived with `hash()` instead of `zlib.crc32`, patched into
                          a copy of the real `scripts/serve.py`. MOVES
                          `theDerivedPortIsStableAcrossProcesses` AND every clause that needs the
                          server to be where the URL says it is — because that is the defect, not a
                          side effect: `PYTHONHASHSEED` is randomized per process, so the reader's
                          URL and the server's bind disagree and the review URL answers nothing.
  --prove-failure         all three worlds in sequence, each scored against its own declaration.

The port clauses are text, not browser, and that is deliberate: a port derived per process is a
defect a browser cannot show you, because the page it fails to load looks like a page that is not
there yet.
"""
from __future__ import annotations

import argparse
import http.client
import os
import pathlib
import re
import shutil
import subprocess
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))

import cdp  # noqa: E402
from serve import (  # noqa: E402
    REVIEW_HOST_SUFFIX, REVIEW_PORT_BASE, REVIEW_PORT_SPAN, review_host, review_port,
)

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from serverctl import Served  # noqa: E402

#: The branch this probe reviews under. A fixed name and not the live branch: the clauses compare a
#: served title against a string, and reading the branch here would compare the tree against itself.
NAME = "review-server-probe"

#: Where this probe looks for a port literal that would collide with the derived range.
PORT_SEARCH_DIRS = ("scripts", "bench", "www", "src")

#: A four-digit number spelled as a PORT: after `port=`, `--port `, or a `:` in a URL. A bare
#: four-digit literal is not enough — the tree is full of pixel counts and byte sizes in the same
#: numeric range, and a clause that counted those would go red for a window width.
PORT_LITERAL_RE = re.compile(
    r"(?:\bports?\s*[=:(]\s*|--port[= ]|://(?P<host>[^\s'\"/]+?):)(?P<port>\d{4})\b",
    re.IGNORECASE)

#: A port under this host is a DERIVED review port and not an independently bound one, so it is not
#: a collision however often it is written down. Without this the clause reports every cited review
#: URL in this very directory — measured: `8575` in `firefox-review.py`'s own measurement note. The
#: exclusion is by HOST and not by directory, because a real collision in these files must still be
#: reachable by the clause.
DERIVED_HOST_SUFFIX = REVIEW_HOST_SUFFIX

#: The expression that must appear EXACTLY ONCE in `scripts/serve.py` for `--control port-from-hash`
#: to be patching the thing it claims to. A drifted needle makes a control that reaches nothing and
#: reports the same green as a passing gate (CLAUDE.md §Verification, the four species).
CRC_NEEDLE = 'zlib.crc32(name.encode("utf-8"))'

#: What the patch puts there. `hash()` is seeded per process, which is the whole defect.
HASH_PATCH = "hash(name)"

CONTROLS = {
    "no-name": (
        "the same tree on the same port, served without --name",
        ("theTabNamesTheBranch", "aListingTabNamesTheBranch",
         "theLoopbackSpellingRedirectsToTheName"),
    ),
    "no-isolation": (
        "named, but without COOP/COEP",
        ("theNamedOriginIsCrossOriginIsolated", "theDesktopBootsOnTheNamedOrigin"),
    ),
    "port-from-hash": (
        "review_port derived with hash() instead of zlib.crc32",
        ("theDerivedPortIsStableAcrossProcesses", "theTabNamesTheBranch",
         "aListingTabNamesTheBranch", "theLoopbackSpellingRedirectsToTheName",
         "theNamedOriginIsCrossOriginIsolated", "theDesktopBootsOnTheNamedOrigin"),
    ),
}


def ports_spelled_in_tree() -> dict[int, str]:
    """Every port literal in the tree that falls inside the derived range, and where it is.

    THE CLAUSE THIS FEEDS HAS TO BE CAPABLE OF FAILING, and its first version was not: it compared
    `review_port`'s output against a hand-written tuple of ports outside the range, which is an
    identity — `REVIEW_PORT_BASE + crc32 % REVIEW_PORT_SPAN` cannot leave `[8200, 8700)`, and 8000,
    8731, 8771 and 9333 are all outside it by construction. It reported green for a reason unrelated
    to what it claimed, over any corpus at all. A critic found that before a run could.

    So the subject moved from the derivation to the TREE: the range is only safe while nothing else
    in this repository binds inside it, and that is a fact about files, which changes. A harness
    added on 8300 turns this red.
    """
    found: dict[int, str] = {}
    for rel in PORT_SEARCH_DIRS:
        for path in sorted((REPO / rel).rglob("*")):
            if not path.is_file() or path.suffix not in (".py", ".mjs", ".js", ".html", ".json"):
                continue
            if path.name == pathlib.Path(__file__).name:
                continue  # this file names the range on purpose
            try:
                text = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            for m in PORT_LITERAL_RE.finditer(text):
                host = m.group("host") or ""
                if host.lower().endswith(DERIVED_HOST_SUFFIX):
                    continue
                port = int(m.group("port"))
                if REVIEW_PORT_BASE <= port < REVIEW_PORT_BASE + REVIEW_PORT_SPAN:
                    found.setdefault(port, "%s:%d" % (
                        path.relative_to(REPO), text[:m.start()].count("\n") + 1))
    return found


def derived_port(module: str, name: str, seed: str) -> int | None:
    """Ask the serve module under test, in its own process, what port a branch derives.

    IN A SUBPROCESS AND WITH `PYTHONHASHSEED` SET, because that is the only way to see the defect
    `zlib.crc32` exists to avoid: `hash()` is stable within one process and moves between them, so a
    probe that called `review_port` twice in its own interpreter would score a broken derivation as
    correct. Two seeds, two processes, compared.
    """
    code = (
        "import sys; sys.path.insert(0, %r); import %s as m; print(m.review_port(%r))"
        % (str(REPO / "scripts"), module, name)
    )
    env = dict(os.environ, PYTHONHASHSEED=seed)
    out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, env=env)
    if out.returncode != 0:
        return None
    try:
        return int(out.stdout.strip())
    except ValueError:
        return None


def patched_serve_module() -> tuple[str, pathlib.Path]:
    """Write a copy of `scripts/serve.py` whose port derivation is `hash()`, and name its module.

    A COPY OF THE REAL FILE AND NOT A RE-IMPLEMENTATION. A control that spells the broken arithmetic
    out locally asserts against its own copy and passes over a subject that has been deleted
    (CLAUDE.md §Verification). The needle count is checked rather than assumed: a patch that matched
    nothing would leave the real derivation in place and report this world as broken-and-fine.

    It lands in `scripts/` because `serve.py` resolves `src/abi.mjs` and the repository root from
    its own `__file__`; a copy anywhere else parses no ABI and refuses to start.
    """
    source = (REPO / "scripts" / "serve.py").read_text()
    hits = source.count(CRC_NEEDLE)
    if hits != 1:
        raise SystemExit(
            "probe.py: --control port-from-hash patches %r, which appears %d times in "
            "scripts/serve.py and must appear exactly once. The control reaches nothing until "
            "CRC_NEEDLE is re-aimed." % (CRC_NEEDLE, hits)
        )
    name = "_serve_port_control_%d" % os.getpid()
    dest = REPO / "scripts" / (name + ".py")
    dest.write_text(source.replace(CRC_NEEDLE, HASH_PATCH))
    return name, dest


def head(port: int, path: str, host: str) -> tuple[int, dict]:
    """One GET, following nothing, with the Host header this probe chose.

    `http.client` and not `urllib.request`: a redirect followed automatically is a redirect this
    probe cannot assert, and the redirect IS one of the clauses.
    """
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        conn.request("GET", path, headers={"Host": host})
        resp = conn.getresponse()
        resp.read()
        return resp.status, dict(resp.getheaders())
    finally:
        conn.close()


def fetch_title(port: int, path: str, host: str) -> str | None:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        conn.request("GET", path, headers={"Host": host})
        resp = conn.getresponse()
        body = resp.read().decode("utf-8", "replace")
    finally:
        conn.close()
    m = re.search(r"<title\b[^>]*>(.*?)</title>", body, re.IGNORECASE | re.DOTALL)
    return m.group(1).strip() if m else None


def refusal_of(args: list[str], needle: str) -> tuple[bool, str]:
    """Did `serve.py` refuse these arguments, and SAY WHY? Returns (ok, detail).

    Both halves. An exit code alone would pass for a server that died for an unrelated reason, and
    `--name ""` falling back to an anonymous server on the default port was the measured defect —
    produced by the very command the procedure prescribes, since `git branch --show-current` prints
    nothing on a detached HEAD.
    """
    out = subprocess.run(
        [sys.executable, "-u", str(REPO / "scripts" / "serve.py")] + args,
        cwd=str(REPO), capture_output=True, text=True, timeout=30)
    said = (out.stderr or "").strip()
    ok = out.returncode == 2 and needle in said
    return ok, "exit %d, said %r" % (out.returncode, said[-160:])


def folded_host_answers(label_as_typed: str) -> tuple[bool, str]:
    """A server named with capitals and a slash: does its FOLDED host answer, without a loop?

    THE LOOP IS THE DEFECT AND IT IS NOT HYPOTHETICAL. A browser lower-cases the host before it
    sends it, so a server comparing the wire `Host` against the name as typed answers 307 pointing
    at the capitalised spelling, which the browser lower-cases again: `ERR_TOO_MANY_REDIRECTS` on
    the URL the server itself printed. Measured with `--name Feature-X` before this was folded.
    """
    label = review_host(label_as_typed)
    port = review_port(label)
    with Served(["--name", label_as_typed]) as server:
        why = server.wait(port)
        if why is not None:
            return False, why
        status, _ = head(port, "/www/", "%s%s:%d" % (label, REVIEW_HOST_SUFFIX, port))
        return status == 200, "%r folds to %r, which answers %s" % (label_as_typed, label, status)


def run_world(control: str | None) -> list[tuple[str, bool, str]]:
    """Score every clause in one world. Returns (clause, ok, detail) per clause."""
    clauses: list[tuple[str, bool, str]] = []

    def claim(name: str, ok: bool, detail: str) -> None:
        clauses.append((name, bool(ok), detail))

    module, patched_path = "serve", None
    if control == "port-from-hash":
        module, patched_path = patched_serve_module()

    try:
        first = derived_port(module, NAME, "1")
        second = derived_port(module, NAME, "2")
        claim("theDerivedPortIsStableAcrossProcesses", first is not None and first == second,
              "PYTHONHASHSEED=1 -> %s, =2 -> %s" % (first, second))
        if first is None:
            return clauses

        # The RANGE clause reads the real module and the real TREE always: it is about whether
        # anything else in this repository binds inside the derived range, which no control here
        # moves.
        occupied = ports_spelled_in_tree()
        claim("noPortLiteralInTheTreeFallsInTheDerivedRange", not occupied,
              "range [%d, %d); collisions: %s"
              % (REVIEW_PORT_BASE, REVIEW_PORT_BASE + REVIEW_PORT_SPAN,
                 occupied or "none"))

        # The REFUSALS, each one a critic's finding turned into a clause (`docs/PRACTICES.md` and
        # CLAUDE.md §Verification: a fixed defect becomes the check that would have caught it).
        claim("anEmptyNameIsRefused", *refusal_of(["--name", ""], "is not a host label"))
        claim("anOverlongNameIsRefused",
              *refusal_of(["--name", "x" * 80], "a DNS label may carry"))
        folded = review_host("Feature/X")
        claim("aBranchNameFoldsToAHostLabel", folded == "feature-x",
              "review_host('Feature/X') is %r" % folded)
        claim("aFoldedHostAnswersWithoutALoop", *folded_host_answers("Feature/X"))

        port = first
        host = NAME + REVIEW_HOST_SUFFIX
        args = ["--name", NAME] if control != "no-name" else ["--port", str(port)]
        if control == "no-isolation":
            args = ["--name", NAME, "--no-isolation"]

        # UNDER `port-from-hash` THE SERVER IS SEEDED DIFFERENTLY ON PURPOSE. Left to chance the two
        # processes agree about 1 run in `REVIEW_PORT_SPAN`, and the control then reports
        # `declared but still green` for a control that is working — a flake in the direction of
        # claiming a defect. The seed makes the disagreement the control is about certain.
        env = dict(os.environ, PYTHONHASHSEED="2") if control == "port-from-hash" else None
        with Served(args, module=module, env=env) as server:
            why = server.wait(port)
            if why is not None:
                for clause in ("theTabNamesTheBranch", "aListingTabNamesTheBranch",
                               "theLoopbackSpellingRedirectsToTheName",
                               "theNamedOriginIsCrossOriginIsolated",
                               "theDesktopBootsOnTheNamedOrigin"):
                    claim(clause, False, why)
                return clauses

            # One read, scored and reported. Two reads could disagree, and the clause would then be
            # about a title neither request received.
            product = fetch_title(port, "/www/", host)
            claim("theTabNamesTheBranch", product == NAME, "title at /www/ is %r" % (product,))

            listing = fetch_title(port, "/bench/", host)
            claim("aListingTabNamesTheBranch", bool(listing) and listing.startswith(NAME),
                  "listing title at /bench/ is %r" % (listing,))

            status, headers = head(port, "/www/", "127.0.0.1:%d" % port)
            location = headers.get("Location", "")
            claim("theLoopbackSpellingRedirectsToTheName",
                  status == 307 and location == "http://%s:%d/www/" % (host, port),
                  "loopback Host answered %s -> %r" % (status, location))

            with cdp.Browser() as browser:
                page = browser.page()
                page.navigate("http://%s:%d/www/" % (host, port), timeout=60)
                isolated = page.evaluate("self.crossOriginIsolated === true")
                sab = page.evaluate("typeof SharedArrayBuffer")
                claim("theNamedOriginIsCrossOriginIsolated",
                      isolated is True and sab == "function",
                      "crossOriginIsolated=%s, SharedArrayBuffer=%s" % (isolated, sab))

                # The product and not the header: an isolated origin that never paints a window is
                # the failure a header assertion cannot see.
                windows = 0
                deadline = time.time() + 30
                while time.time() < deadline:
                    windows = page.evaluate(
                        "document.querySelectorAll('.window').length") or 0
                    if windows >= 1:
                        break
                    time.sleep(0.5)
                claim("theDesktopBootsOnTheNamedOrigin", windows >= 1,
                      "%d window(s) on the named origin" % windows)
    finally:
        if patched_path is not None:
            patched_path.unlink(missing_ok=True)
            shutil.rmtree(REPO / "scripts" / "__pycache__", ignore_errors=True)
    return clauses


def report(title: str, clauses: list[tuple[str, bool, str]]) -> int:
    print("\n%s" % title)
    failed = 0
    for name, ok, detail in clauses:
        print("  %-4s %-40s %s" % ("ok" if ok else "RED", name, detail))
        failed += 0 if ok else 1
    print("  %d of %d clause(s) failed" % (failed, len(clauses)))
    return failed


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--control", choices=sorted(CONTROLS))
    ap.add_argument("--controls", action="store_true", help="list the controls and what each moves")
    ap.add_argument("--prove-failure", action="store_true", help="run every control in turn")
    args = ap.parse_args(argv)

    if args.controls:
        for name, (what, moves) in sorted(CONTROLS.items()):
            print("--control %-16s %s" % (name, what))
            for clause in moves:
                print("%22s moves %s" % ("", clause))
        return 0

    if args.control:
        declared = set(CONTROLS[args.control][1])
        clauses = run_world(args.control)
        report("--control %s: %s" % (args.control, CONTROLS[args.control][0]), clauses)
        return score_control(args.control, declared, clauses)

    if args.prove_failure:
        worst = 0
        for name in sorted(CONTROLS):
            declared = set(CONTROLS[name][1])
            clauses = run_world(name)
            report("--control %s: %s" % (name, CONTROLS[name][0]), clauses)
            worst = max(worst, score_control(name, declared, clauses))
        return worst

    failed = report("bench/review-server/probe.py", run_world(None))
    return 1 if failed else 0


def score_control(name: str, declared: set, clauses: list[tuple[str, bool, str]]) -> int:
    """A control passes when the clauses it declared moved AND no others did.

    Both halves, because each catches a different lie: an undeclared red means the control reaches
    further than it says, and a declared clause that stayed green means it reached nothing at all.
    """
    red = {clause for clause, ok, _ in clauses if not ok}
    green_but_declared = sorted(declared - red)
    red_but_undeclared = sorted(red - declared)
    if green_but_declared:
        print("  CONTROL FAILED: declared but still green: %s" % ", ".join(green_but_declared))
    if red_but_undeclared:
        print("  CONTROL FAILED: red but undeclared: %s" % ", ".join(red_but_undeclared))
    if green_but_declared or red_but_undeclared:
        return 4
    print("  control ok: moved exactly %d declared clause(s)" % len(declared))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
