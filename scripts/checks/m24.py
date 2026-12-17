"""The m24 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M24_LABELS, Root, _M24_CLAUSES, check,
)


M24_TIMEOUT = 300.0

M24_DOCUMENT = "/bench/m24-dpkg/page.html"

M24_READY = ("(() => { const M = globalThis.M24DPKG || {}; const s = M.state; "
             "return (s === 'done' || s === 'aborted' || s === 'error') ? 1 : 0 })()")

READ_M24 = """(() => {
  const M = globalThis.M24DPKG || {}
  const R = M.results || {}
  const row = R.row || {}
  return {
    state: String(M.state || ''),
    why: String(M.why || ''),
    isolated: M.isolated === true,
    kernelIsolated: M.kernelIsolated === true,
    wiped: String(R.wiped || ''),
    controlNoInstall: R.controlNoInstall === true,
    errors: (M.errors || []).map(String),
    faults: (M.faults || []).map((f) => String((f && f.why) || f)),
    clauses: (row.clauses || []).map((c) => ({
      tag: String(c.tag || ''), ok: c.ok === true, why: String(c.why || ''),
    })),
    root: String(row.root || ''),
    ok: row.ok === true,
  }
})()"""

M24_SHAPE = {
    "state": str, "why": str,
    "isolated": bool, "kernelIsolated": bool,
    "wiped": str, "controlNoInstall": bool,
    "errors": list, "faults": list, "clauses": list,
    "root": str, "ok": bool,
}


@check(
    name="m24",
    milestone="m24",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_INSTALL),
    labels=M24_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M24_DOCUMENT,
    ready_expr=M24_READY,
    ready_what="globalThis.M24DPKG reaching done/aborted/error (bench/m24-dpkg/page.html)",
    ready_timeout=M24_TIMEOUT,
    refusal_expr="globalThis.M24DPKG && globalThis.M24DPKG.state",
    refusal_want="aborted",
    note="A READER INSTALLS A PACKAGE AND THE PROGRAM IT CARRIED RUNS. Every clause goes through "
         "`sh` — the prompt a reader types at — and not through the installer's own return value: "
         "`dpkg` could unpack perfectly into a directory no PATH names, and a clause written "
         "against its account would pass.\n"
         "THE CLAUSE BEFORE THE INSTALL IS WHAT MAKES THE REST EVIDENCE. `usr/bin/hello` is not in "
         "`USR_ENTRIES`, so a fresh volume CANNOT run it; if it could, every clause after the "
         "install would be green for a program that was there all along. The page WIPES the OPFS "
         "first for the same reason — a volume carrying a previous run's install would answer the "
         "same way — and a kernel that could wipe its own volume would be a kernel with a reseed "
         "path in it (constraint 28), so the page does it.\n"
         "THE FORMAT IS DEBIAN'S AND A READER THAT WAS NOT WRITTEN HERE SAYS SO. "
         "`src/libos/deb.mjs` "
         "writes `ar` wrapping `ustar`, and `bench/m24-dpkg/crosscheck.sh` hands the bytes to the "
         "system's own `ar` and `tar`. That script caught the one bug a round trip could not: "
         "`writeAr` appended GNU `ar`'s trailing-slash name terminator and `readAr` strips one, so "
         "the round trip passed while BSD `ar` read the member as named `debian-binary/`.\n"
         "THE MODE IS THE PACKAGE'S. `bench/m24-dpkg/probe.mjs` measured that this filesystem "
         "needs "
         "an execute bit EVEN FOR ROOT — a 0o600 file is refused exec for uid 0 — so a declared "
         "mode is load-bearing and not advisory, and the installer chmods every payload file to "
         "what the archive said even on a re-install, because `open`'s mode applies only on "
         "CREATE.\n"
         "WHAT THIS DOES NOT ASSERT, stated rather than implied: that the START MENU DREW the row. "
         "`src/bin/desktop.mjs` reads `usr/share/applications` when it STARTS and holds its window "
         "for its lifetime, so a row appears after an install only once a shell restarts. The "
         "clauses here call the same `std.parseDesktopEntry` the menu calls, on the same path, so "
         "what is asserted is the DATA the menu is built from. `Icon=` is not honoured either — an "
         "entry carries a name and this ABI an integer.\n"
         "negative controls: --negative no-install skips installing the sample package and nothing "
         "else, and turns exactly the twelve clauses that depend on an install. It was declared as "
         "ten and the bench's own gate moved it twice: the three `.desktop` clauses joined it, and "
         "`and the file is gone from disk` left it — with nothing installed there is nothing to "
         "remove, so its ENOENT is the file's absence. --negative no-isolation must come out "
         "BROKEN: no SAB, no kernel, no filesystem to install into.",
)
def check_m24(env: Env) -> None:
    got = env.read(READ_M24, M24_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "bench/m24-dpkg/page.html reported state 'error': %s. Nothing below was measured."
            % (got["why"] or "no reason given"))
    if got["state"] == "aborted":
        env.unmeasurable(
            "bench/m24-dpkg/page.html aborted: %s. Without cross-origin isolation the kernel's SAB "
            "is not constructible, so there is no filesystem to install into and no shell to "
            "install from." % (got["why"] or "no reason given"))
    if got["state"] != "done":
        env.unmeasurable("bench/m24-dpkg/page.html never reached a terminal state (state=%r)"
                         % got["state"])
    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # A PROCESS THAT FAULTED DURING ITS OWN INIT READS DOWNSTREAM AS 'THE INSTALL DID NOTHING'.
    env.expect_that("no process faulted", not got["faults"], {"faults": got["faults"][:4]})
    # THE WIPE IS THE PRECONDITION OF THE FIRST CLAUSE. A run that did not wipe may be reading a
    # previous run's install, and then "hello cannot run before the install" is the only thing
    # keeping this check honest -- so whether the wipe happened is its own expectation.
    env.expect_that("the page wiped the volume before it measured anything",
                    bool(got["wiped"]) and "wiped" in got["wiped"], {"wiped": got["wiped"]})
    # THE APPLIED-NESS READING every control in this suite owes: a world the run ASKED for and the
    # page did not apply is a green pass over an unmodified system. `env.document` carries the
    # query the page was actually served, so this compares the page's own report against the URL
    # rather than against a flag the check could get wrong in the same direction.
    asked = "no_install=1" in env.document
    env.expect_that("the control the page reports is the one asked for",
                    got["controlNoInstall"] == asked,
                    {"pageSays": got["controlNoInstall"], "servedWith": env.document})

    by = {c["tag"]: c for c in got["clauses"]}
    for tag in _M24_CLAUSES:
        row = by.get(tag)
        # A MISSING CLAUSE IS NOT A PASS. The orchestrator reports its clauses by name, so a
        # renamed or dropped one must read as a failure here rather than as a shorter run.
        env.expect_that(tag, bool(row) and row["ok"],
                        {"why": row["why"] if row else "the orchestrator reported no such clause",
                         "root": got["root"]})
    env.expect_that("the page's own verdict is ok", got["ok"],
                    {"ok": got["ok"], "red": [c["tag"] for c in got["clauses"] if not c["ok"]][:6]})
