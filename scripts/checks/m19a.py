"""The m19a check, split out of check.py, which imports this module at its bottom."""

from typing import Any, Dict, Tuple

from check import (
    Control, Env, M19A_DOCUMENT, M19A_LABELS, M19A_READY, M19A_SHAPE, M19A_TIMEOUT, READ_M19A,
    Root, _M19A_PROOFS, _page_blame, check,
)


# m19a. The session is a writable copy of the read-only base, seeded once.


def _m19a_record(env: Env, got: Dict[str, Any], proof: str,
                 table: Tuple[Tuple[str, str, Tuple[str, ...]], ...]) -> None:
    """One expectation per clause the page publishes for one proof.

    ONE PER CLAUSE AND NOT ONE PER PROOF, because all three controls name SINGLE clauses inside a
    proof: `seed-moves-base` must turn the mountpoint reading of clause 3 and nothing else, and
    `reseed-always` must turn five of clause 4's seven and leave `a second copy over the tree
    refuses EEXIST` standing. A check recording "clause 3 passed" could not tell a seed that moved
    the base from one that let a write through, and a control satisfied by any failure verifies
    nothing.
    """
    evidence = (got[proof] or {}).get("evidence") or {}
    for label, clause, keys in table:
        env.expect_that(label, evidence.get(clause) is True,
                        {"proof": proof, "clause": clause,
                         **{key: evidence.get(key) for key in keys}})


@check(
    name="m19a",
    milestone="m19a",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.NO_SEED, Control.RESEED_ALWAYS,
              Control.SEED_MOVES_BASE),
    labels=M19A_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=M19A_DOCUMENT,
    ready_expr=M19A_READY,
    ready_what="globalThis.M19A reaching done/aborted/error (www/m19a.html?proofs=1)",
    ready_timeout=M19A_TIMEOUT,
    refusal_expr="globalThis.M19A && globalThis.M19A.state",
    refusal_want="aborted",
    note="THE SESSION IS A WRITABLE COPY OF THE READ-ONLY BASE, SEEDED ONCE (D40), and the whole "
         "difficulty is constraint 28. That constraint forbids RESEEDING — a bad superblock "
         "mounts read-only and reports, and never reseeds, because webxp reseeded and that is "
         "silent data loss presented as success. Seeding a FRESH volume is not reseeding, so the "
         "copy is gated on the same fresh-volume signal `src/kernel/store.mjs` already writes an "
         "initial superblock on, and the five clauses below are that gate from five sides.\n"
         "THE HARD PART OF THIS PAGE IS THE SECOND BOOT, and it is done the way www/m2.html does "
         "it: the OPFS is one per ORIGIN, so the page WIPES it once and then boots THREE kernels "
         "against the same volume in one load — fresh, populated, and one whose three superblock "
         "slots the page has corrupted in place. The wipe is done from the PAGE and never from a "
         "kernel, because a kernel that could wipe the volume would be a kernel with a reseed "
         "path in it. `the page wiped the volume before it measured anything` is the clause that "
         "says boot 1 really met an empty volume rather than whatever the previous check left.\n"
         "AND THE PERSISTENCE CLAUSE CANNOT PASS ON A VOLUME NOBODY WROTE, which is the trap in a "
         "two-boot proof. The edit is a DIFFERENT base file's bytes `cp`'d over a seeded one, so "
         "the surviving length is a number the seed never writes at that path: a fresh volume's "
         "copy of `share/readme.txt` is readme's length and the clause asserts logo.rgba's. A "
         "clause the seed itself could satisfy would prove nothing about the second boot.\n"
         "NO GESTURE IS ASKED FOR, unlike every page since M13, and that is not a gap: a seeded "
         "tree and an unseeded one are not the same picture — `ls` answers ENOENT — so there is "
         "nothing here a screenshot could be mistaken for. Every reading comes back through a "
         "PROCESS'S RESULT ROW: `ls` returns `listed`, `stat` returns `rows`, `wc` returns "
         "`total` read to end of file through a real `read(2)`, `rm` returns `files`, and "
         "bench/m19a-seed/program.mjs's `verify` returns a byte-for-byte comparison of all 39 "
         "files with its refusals' errnos BY NAME.\n"
         "ERRNO NAMES AND NOT NUMBERS. This ABI is not Linux's — EEXIST is 20 here and EROFS is "
         "69 — and this milestone's first bench draft asserted 17 for EEXIST and failed over a "
         "correct refusal. Both refusal clauses here read `errnoName`.\n"
         "WHAT THIS CHECK DOES NOT ASSERT AS A LITERAL, deliberately: the base's BYTE and CHUNK "
         "totals. The milestone's brief records 623,827 bytes from bench/m19a-seed/probe.py and "
         "this page measures 627,911, because M19a's own edits to src/bin/files.mjs and "
         "src/libos/std.mjs are rows of the base. A byte constant goes stale on the next edit to "
         "any program in /usr/bin, and a harness that fails for that reason teaches a reader to "
         "lower the number — so both totals are asserted against two INDEPENDENT readings (a walk "
         "of the base inside a process, and a stat of all 39 paths with the chunk count derived "
         "from those sizes and MAX_INLINE) and only the FILE COUNT is written down, because that "
         "is `USR_ENTRIES.length` rather than a measurement of content.\n"
         "negative controls: --negative no-seed is the declared boot key `cfg.noSeed` and is the "
         "world D40 removes — no session tree, so clause 1 goes entirely, four fifths of clause 2 "
         "with it, and clause 4 loses the four readings that need a tree; clause 3 and clause 5 "
         "survive, which is what says the base's read-only-ness and the refusing volume have "
         "nothing to do with the copy. --negative reseed-always restores constraint 28's defect "
         "and must turn clause 4 ALONE; it is TWO patches because dropping the gate alone loses "
         "no data — the staging rename answers ENOTEMPTY and rolls back, a second guard nobody "
         "wrote it to be, measured. --negative seed-moves-base removes the base's mountpoint from "
         "the volume beneath it and must turn ONE reading of clause 3; a WRITABLE base is not "
         "expressible at all, because /usr refuses at two independent layers and SynthFS has no "
         "write path, which is recorded on the control. --negative no-isolation must come out "
         "BROKEN: no SAB, no kernel, no volume, so there is nothing to copy and nothing to copy "
         "it to.\n"
         "MEASURED SUBSETS, one run each: 19 red / 25 intact for no-seed, 5 / 39 for "
         "reseed-always, 2 / 42 for seed-moves-base. Each count includes `the page's own verdict "
         "is ok`, which is `all five proofs passed` and so moves with any clause.\n"
         "RESEED-ALWAYS READS 5 AND NOT 6 BECAUSE `_m19a_labels` TAKES THE PROOF NAME FIRST: "
         "`_RESEED_ALWAYS_FAILS` spells `persists` as that argument, so the set is four clauses "
         "plus the verdict. A reader counting its arguments gets 6 and concludes a clause stopped "
         "being coupled, which is the reading this sentence exists to stop.",
)
def check_m19a(env: Env) -> None:
    got = env.read(READ_M19A, M19A_SHAPE)
    if got["state"] == "error":
        env.unmeasurable(
            "www/m19a.html reported state 'error' before producing proofs: %s. Nothing below was "
            "measured.%s" % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] == "aborted":
        env.unmeasurable(
            "www/m19a.html aborted: %s. Without cross-origin isolation the kernel's SAB is not "
            "constructible, so no kernel boots, no volume is mounted, the read-only base is never "
            "fetched and there is nothing to copy it into.%s"
            % (got["why"] or "no reason given", _page_blame(got)))
    if got["state"] != "done":
        env.unmeasurable("www/m19a.html never reached a terminal state (state=%r, phase=%r)%s"
                         % (got["state"], got["phase"], _page_blame(got)))

    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    env.expect_that("the kernel raised no error", not got["errors"],
                    {"errors": got["errors"][:4]})
    # ~20 PROGRAMS RUN TO COMPLETION ACROSS THREE BOOTS — ls, stat, touch, cp, wc, rm and the
    # bench program's walk/verify/copy. A process that faulted during its own init reads downstream
    # as "the call returned nothing", and a swallowed failure is a defect (CLAUDE.md, harness
    # honesty).
    env.expect_that("no process faulted", not got["faults"],
                    {"faults": got["faults"][:4]})
    # AND THE WORLD IS THE ONE ASKED FOR. Only `no-seed` travels as a query parameter; the other
    # two are served-bytes fixtures over src/kernel/seed.mjs, and `_patch_tree` is what verifies
    # those took — it raises unless it finds exactly one occurrence of its needle and the written
    # bytes differ at exactly that offset. A page handed a key for a world it cannot select would
    # be a page reporting a control it is not in.
    cfg = got["cfg"] or {}
    env.expect_that(
        "the controls the page reports are the ones asked for",
        bool(cfg.get("proofs"))
        and bool(cfg.get("noSeed")) == ("no_seed=1" in env.document),
        {"asked": cfg, "document": env.document})
    # THE ANTI-VACUITY FOR BOOT 1. A volume a previous check left seeded is not fresh, and clause
    # 1 against it would be measuring somebody else's copy. `wiped` is the entry count the page
    # removed — 0 is legitimate on the first page in a fresh profile, so what this asserts is that
    # the page REACHED the wipe and reported a number at all, which -1 says it did not.
    env.expect_that("the page wiped the volume before it measured anything",
                    got["wiped"] >= 0 and got["phase"] == "rendered",
                    {"wiped": got["wiped"], "phase": got["phase"]})

    for proof, table in _M19A_PROOFS:
        _m19a_record(env, got, proof, table)

    # THE PAGE'S OWN NOTES RIDE THIS FAILURE, M18's precedent: a diagnosis naming the one fact that
    # explains several red clauses at once, with its address, is cheaper than a reader
    # rediscovering it from five evidence blocks.
    env.expect_that("the page's own verdict is ok", got["verdict"] == "ok",
                    {"verdict": got["verdict"], "notes": got["notes"]})

    # AN ARTIFACT AND NOT AN ASSERTION. A seeded tree and an unseeded one are the same picture at a
    # glance — this page's log is the only thing on screen — and every clause above reads a
    # process's result row rather than this PNG (constraint 40).
    env.shoot("m19a-seed")

    served = env.request(env.document)
    env.expect("document COOP", served.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
    env.expect("document COEP", served.headers.get("Cross-Origin-Embedder-Policy"), "require-corp")
    env.expect_that("served m19a.html", env.served_matches_disk(env.document),
                    "the m19a.html served does not match www/m19a.html on disk")
