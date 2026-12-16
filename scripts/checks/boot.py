"""The boot check, split out of check.py, which imports this module at its bottom."""

from typing import Dict, Optional

from check import (
    BOOT_LABELS, Control, Env, PREFLIGHT_ROWS, READ_PREFLIGHT, Root, SHAPE, STATE_CLASS, check,
)


@check(
    name="boot",
    milestone="day-zero",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.EMPTY_ROOT, Control.PATCHED),
    # Every term of the inventory is fixed by PREFLIGHT_ROWS, not by what the page rendered, so a
    # page that renders no rows still records 30 - 21 of them failing - rather than passing on an
    # empty table. The floor in scripts/check_floors.json is what stops the inventory being
    # shortened to whatever the run produced.
    labels=BOOT_LABELS,
    requires_isolation=True,
    root=Root.WWW,
    document="/",
    ready_expr="'preflight' in document.documentElement.dataset",
    ready_what="the preflight flag (document.documentElement.dataset.preflight, "
               "www/index.html:129)",
    ready_timeout=15.0,
    refusal_expr="document.documentElement.dataset.preflight",
    refusal_want="fail",
    note="negative controls: --negative no-isolation turns four required rows red (measured: "
         "crossOriginIsolated, SharedArrayBuffer, worker is isolated, worker can block - NOT "
         "OPFS sync handle, which stays 'present' because a sync access handle does not need "
         "cross-origin isolation; MILESTONES.md:54-57 records the same four) and the verdict to "
         "'fail'; --negative patched-required forces OffscreenCanvas false and must turn four "
         "labels - it was pointed at OPFS until constraint 364 gave that row a kernel-side RAM "
         "device and the patched world started booting; --negative patched-optional (cosmetic) "
         "and --negative patched-no-opfs (substitutable, 364) must still PASS, and they are two "
         "controls because they are two reasons; --negative empty-root must gate before Chrome "
         "is pointed at the page",
)
def check_boot(env: Env) -> None:
    got = env.read(READ_PREFLIGHT, SHAPE)

    if got["verdict"] is None:
        # The runner already settled on this flag, so its absence here is not slowness.
        # Measured readiness is ~61 ms on this machine; the gate allows 15 s.
        env.unmeasurable(
            "www/index.html never set data-preflight (www/index.html:129) though the load event "
            "fired and the runner waited %.1fs. The page did not finish its own probe, so "
            "nothing below was measured." % env.ready_wait_s)

    # Anti-vacuity, and it must come first: nine rows reading 'present' prove nothing if there
    # were meant to be ten. Assert the whole set in order before any row's value.
    got_names = tuple(row["name"] for row in got["rows"])
    want_names = tuple(name for name, _ in PREFLIGHT_ROWS)
    if got_names != want_names:
        env.note("www/index.html and PREFLIGHT_ROWS disagree. Expected and absent: %s. Present "
                 "and unexpected: %s. One of the two is out of date - decide which."
                 % (sorted(set(want_names) - set(got_names)) or ["none"],
                    sorted(set(got_names) - set(want_names)) or ["none"]))
    env.expect("row names", got_names, want_names)

    rows = {row["name"]: row for row in got["rows"]}
    for name, required in PREFLIGHT_ROWS:
        row = rows.get(name)
        if row is None:
            # An absent row is a failure, never a skip. Two expectations, so the declared floor
            # still holds when a row vanishes.
            env.expect("%s state" % name, None, "present")
            env.expect_that("%s cell" % name, False,
                            "the page rendered no row for %s, so nothing is checking it" % name)
            continue
        if required:
            env.expect("%s state" % name, row["state"], "present")
        else:
            env.expect_that(
                "%s state" % name, row["state"] in ("present", "absent"),
                "reads %r - an optional row must never read MISSING, or a cosmetic capability "
                "has been promoted to a boot blocker" % row["state"])
        # One expectation per row, pairing the painted class with the state and asserting that
        # the why cell is filled exactly when the row is not present. An error naming nothing is
        # a defect in its own right, and a row reading 'present' while still rendering a reason
        # is a page contradicting itself. (www/index.html:70 and :115: `pass ? '' : why`.)
        env.expect(
            "%s cell" % name,
            (row["cls"], bool(row["why"])),
            (STATE_CLASS.get(row["state"], "<unknown state>"), row["state"] != "present"))

    # The class pairing above is a DOM fact; a colour is what a human reads, and the stylesheet is
    # the half of the pairing nothing crossed: `.bad` repainted green leaves every class
    # assertion intact over a screen that reads as an all-clear (docs/CONSTRAINTS.md constraint
    # 39). One colour per distinct class covers both directions - two classes painting the same
    # colour, and one class painting two - and it is non-vacuous in any world that renders more
    # than one state, which is every negative control (constraint 50's discipline: sample across
    # the seam rather than assert a property that holds with the feature switched off).
    painted: Dict[Optional[str], set] = {}
    for row in got["rows"]:
        painted.setdefault(row["cls"], set()).add(row["colour"])
    painted.setdefault(got["noteClass"], set()).add(got["noteColour"])
    env.note("classes and the colours they painted: %s"
             % sorted([cls, sorted(colours)] for cls, colours in painted.items()))
    env.expect("state colours distinguish states",
               len({colour for colours in painted.values() for colour in colours}), len(painted))

    # www/index.html renders `fatal === 0` twice - the dataset flag at :129 and the prose at
    # :119-128 - so asserting both turns that duplication into a checked invariant. Asserting
    # one would let the other drift.
    env.expect("verdict flag", got["verdict"], "ok")
    env.expect("verdict class", got["noteClass"], "ok")
    env.expect_in("verdict text", "Environment is sufficient.", got["note"])

    # Read from the realm, not from the table. The table is the page's self-report, and a page
    # served without the headers is also a page that cannot tell you so. These two are the facts
    # the kernel needs (constraints 1 and 31).
    env.expect("live crossOriginIsolated", got["liveIsolated"], True)
    env.expect("live SharedArrayBuffer", got["liveSAB"], True)

    # And from outside the page entirely: the response that carried the document, as the server
    # recorded it on the wire. Three independent sources for one fact; the first two share a
    # failure mode.
    document = env.request("/")
    env.expect("document COOP", document.headers.get("Cross-Origin-Opener-Policy"),
               "same-origin")
    env.expect("document COEP", document.headers.get("Cross-Origin-Embedder-Policy"),
               "require-corp")
    env.expect_that(
        "served index.html", env.served_matches_disk("/index.html"),
        "the bytes served differ from www/index.html on disk, so this run measured something "
        "other than this tree")

    env.shoot("boot")
