"""The m37 check, split out of check.py, which imports this module at its bottom."""

from check import (
    Control, Env, M37_DOCUMENT, M37_LABELS, M37_READY, M37_SHAPE, M37_TIMEOUT, READ_M37, Root,
    _M37_ACCOUNT_KEYS, _M37_CLAUSES, check,
)


@check(
    name="m37",
    milestone="m37",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.FRAME_ROW_OFFSET),
    labels=M37_LABELS,
    requires_isolation=True,
    # Root.REPO: this page imports `/src/bin/doom.mjs` and `/src/abi.mjs` by ROOT-RELATIVE url and
    # fetches `/src/share/webos1.wad` for itself, so a server rooted at `www/` 404s all three.
    root=Root.REPO,
    document=M37_DOCUMENT,
    ready_expr=M37_READY,
    ready_what="globalThis.M37 reaching done/failed/aborted/error (www/m37.html?proofs=1)",
    ready_timeout=M37_TIMEOUT,
    refusal_expr="globalThis.M37 && globalThis.M37.state",
    refusal_want="aborted",
    control_address="node --experimental-loader ./bench/m20-verbs/loader.mjs "
                    "bench/m37-doom/assets.mjs --control strip-row-offset",
    note="Can a process RENDER - not just blit - at a frame rate a reader would accept? M33 "
         "answered what the channel costs and said in its own note that its generator was "
         "deliberately the cheapest available, so the generator would not hide the channel behind "
         "itself. That leaves the other half open, and `src/bin/doom.mjs` is it: a Doom map walked "
         "one screen column at a time, following each two-sided linedef the ray crosses to the "
         "first solid wall, filling the floor and ceiling band each segment reveals. It reads a "
         "real WAD - the lump directory, THINGS, LINEDEFS, SIDEDEFS, VERTEXES and SECTORS - and it "
         "reaches the screen the only way a process's pixels can, as four bitmap payloads and one "
         "display list a frame.\n"
         "`bench/m37-doom/assets.mjs` is the measurement under node: 34 clauses over the real "
         "`renderFrame`, reporting about 3100 fps at a frame mean near 0.32 ms over 448.5 segments "
         "a frame. It says in its own output why that cannot be the answer - node has no "
         "`Atomics.wait` park, no `dataobj_set` across the shared buffer, no `putImageData` and no "
         "compositor - which is constraint 387 and the same shape as M33's note. This check is the "
         "browser, and the ratio between the two figures is what the four cost.\n"
         "Why the PICTURE can be asserted exactly, which is unusual for a renderer. The window "
         "event ABI carries no key release, so the program clears every direction at the top of "
         "each frame (constraint 389): a process nobody is typing at never moves, and every frame "
         "it draws is the same frame. So the page computes the expected picture once from the same "
         "`renderFrame` the program calls, and compares 25 lattice points read back off the real "
         "canvas, with no race over which frame is up. `renderFrame` is IMPORTED and never "
         "restated - a page with its own copy of the arithmetic would agree with the program about "
         "a picture neither draws correctly, which is the whole failure the four-strip addressing "
         "invites. The flat-colour clause is what stops 25 matches being vacuous.\n"
         "Four processes, because an account arrives on a process's death and `reapPid` takes its "
         "window with it. `paced` is the shipped default. `flat-out` is `-f 0`, the ceiling, and "
         "the phase the frame-time clauses read. `keyed` is spawned paced so there is time to type "
         "at it: eight left presses go in at the surface element `WinHost` listens on, and the "
         "account its exit files carries the eye's start and end - which is the only way to assert "
         "that a turn did NOT translate, a defect no picture clause would see. `live` is left "
         "running and is the window the pixels are read off.\n"
         "Two readings of one file, deliberately. The process reads the WAD through the "
         "filesystem - a provider mount, a stat, 64 KiB reads - and the page reads it over "
         "`fetch`. A figure that matches across both is a figure about the file; one taken once is "
         "a figure about whichever path was taken.\n"
         "What this does NOT do, stated because the program's own manual states it: no BSP walk, "
         "no textures, no sprites, no actors. Constraints 386 and 388 carry the generated map's "
         "empty node lumps and the sector line count at which the linear search stops being free.",
)
def check_m37(env: Env) -> None:
    got = env.read(READ_M37, M37_SHAPE)
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m37.html aborted: without cross-origin isolation the kernel's SAB is not "
            "constructible, so no `doom` process runs, there is no window for it to blit into "
            "and no frame to price. notes=%r" % (got["notes"][:3],))
    if got["state"] == "error":
        env.unmeasurable(
            "www/m37.html reported state 'error' in phase %r before producing proofs: %s. "
            "Nothing below was measured." % (got["phase"], got["errors"][:2]))
    if got["state"] not in ("done", "failed"):
        env.unmeasurable("www/m37.html never reached a terminal state (state=%r, phase=%r)"
                         % (got["state"], got["phase"]))

    env.expect("page isolated", got["isolated"], True)
    env.expect_that("the page raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # A process that faulted during its own init reads downstream as "the window never opened",
    # and this page runs four `doom` processes beside the shell's own. A swallowed failure is a
    # defect (CLAUDE.md, harness honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})

    proofs = got["proofs"]
    readings = got["readings"]
    phases = readings.get("phases") or {}
    detail = {
        "paced": {k: v for k, v in (phases.get("paced") or {}).items()
                  if k in _M37_ACCOUNT_KEYS},
        "flatOut": {k: v for k, v in (phases.get("flat-out") or {}).items()
                    if k in _M37_ACCOUNT_KEYS},
        "keyed": {k: v for k, v in (phases.get("keyed") or {}).items()
                  if k in _M37_ACCOUNT_KEYS},
        "map": readings.get("map"),
        "live": readings.get("live"),
        "gap": readings.get("gap"),
    }
    for proof, key, label in _M37_CLAUSES:
        table = proofs.get(proof)
        if not isinstance(table, dict):
            env.unmeasurable(
                "www/m37.html published no %r proof, so %r was never measured. Published: %r"
                % (proof, label, sorted(proofs)))
        if key not in table:
            # A label with no clause is a broken declaration and never a pass. The page's keys and
            # this table are two halves of one contract, so a key renamed on either side has to
            # stop the run rather than quietly record an expectation about nothing.
            env.unmeasurable(
                "www/m37.html's %r proof published no %r clause, so %r asserts nothing. "
                "Published: %r" % (proof, key, label, sorted(table)))
        env.expect_that(label, table[key] is True, {"proof": proof, "clause": key, **detail})

    env.expect_that("the page's own verdict is ok", got["verdict"] == "green",
                    {"verdict": got["verdict"], "state": got["state"],
                     "pass": readings.get("pass"), "fail": readings.get("fail"),
                     "notes": got["notes"][:3]})

    # The bytes that ran, against the file on disk. A harness must fail when it is not reading
    # what it was pointed at: a figure measured from a stale copy and reported clean is the worst
    # outcome available (CLAUDE.md, harness honesty).
    env.expect_that(
        "served m37.html", env.served_matches_disk(env.document),
        "the bytes served for %s differ from the file on disk, so this run measured something "
        "other than this tree" % env.document)
    # The headers on the wire. Every figure above needs a SharedArrayBuffer, and a SAB is not
    # constructible without these two.
    document = env.request(env.document)
    env.expect("document COOP", document.headers.get("Cross-Origin-Opener-Policy"),
               "same-origin")
    env.expect("document COEP", document.headers.get("Cross-Origin-Embedder-Policy"),
               "require-corp")
