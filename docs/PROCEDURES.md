# Procedures

The ordered steps for the things that get added to this repository, and the gate that rejects each
one when it is skipped.

`docs/CONSTRAINTS.md` says what is true. `docs/PRACTICES.md` says how the work is done, and why.
This file says **what to do, in what order**, and is the only one of the three that is a checklist.

Read the procedure you need. Do not read this file end to end.

**Every gate named here is a script someone chooses to run.** There is no git hook and no CI: `ls
$(git rev-parse --git-common-dir)/hooks` carries only `*.sample`, and there is no `.github/`. So a
step marked **no gate** is enforced by nothing at all, and a step with a gate is enforced only if
the command is run. Where a step has no gate, this file says so rather than implying one.

## Where the answer lives

`CLAUDE.md` is loaded into every session automatically. Every other document below is paid for only
by a session that opens it, so the cheapest way to answer a question is to know which file owns it
and grep that one.

**Grep these; do not read them end to end.** Each is long enough to crowd out the work.

| The question | Its owner |
| --- | --- |
| Is this true? What was the measured number? | `docs/CONSTRAINTS.md` — numbered. Cite the number; never restate the argument |
| Why this way, and what was rejected? | `docs/DECISIONS.md` — each decision carries its evidence class |
| Where is the ONE definition of this value? | `CLAUDE.md`, Single sources of truth. A second copy is a defect, not a convenience |
| What is the signature, the errno, the record layout? | `docs/ABI.md`, and `src/abi.mjs` as the thing it describes |
| What does this word mean here? | `docs/GLOSSARY.md` — lookup, not prose |
| What is done, what is next, what proof does it owe? | `MILESTONES.md` |
| How do I add one of these without breaking a gate? | this file |
| How is the work done, and what incident earned the rule? | `docs/PRACTICES.md` — numbered, each with its expiry |
| What has a critic already found here? | `docs/designs/REVIEW-FINDINGS.md` — several are traps walked into once |
| Where is the raw evidence behind a figure? | `docs/research/` — **append-only**. Correct `docs/CONSTRAINTS.md` and note it; never edit the research to match |

Two rules about the corpus itself, both of which have cost a session real work:

- **A number in a document is not evidence.** Every figure in `docs/CONSTRAINTS.md` names the
  harness that produced it. Re-run that harness rather than trusting the figure, and if your machine
  differs, write the new number beside the old one instead of replacing it.
- **An answer that disagrees with the code is the document's defect, not the code's.** Verify a
  named file, function or flag still exists before acting on a document that names it. `CLAUDE.md`
  carries a list of its own known-stale rows for this reason.

---

| I am going to… | Procedure |
| --- | --- |
| add a syscall | [1](#1-add-a-syscall) |
| register a check | [2](#2-register-a-check-and-its-negative-control) |
| add a numbered constraint | [3](#3-add-a-numbered-constraint) |
| add a numbered practice | [4](#4-add-a-numbered-practice) |
| add a program to `/usr/bin` | [5](#5-add-a-program-to-usrbin) |
| add a program's help page | [6](#6-add-a-help-page-under-usrdoc) |
| take a milestone to done | [7](#7-take-a-milestone-to-done) |
| run the suite with other agents present | [8](#8-run-the-suite-when-other-agents-are-working) |
| take any change from an ask to `origin/main` | [9](#9-take-a-change-from-an-ask-to-originmain) |

---

## 1 Add a syscall

A syscall number, errno or SAB offset MUST have exactly one definition, imported by both sides. The
kernel and a process are the two sides, which is why that definition lives in `src/abi.mjs` and not
under `src/kernel/` — a process MUST NOT import kernel code.

**Syscall numbers are dense from 0 and append-only. They are NEVER renumbered: renumbering is an ABI
break.** Steps 1-4 are one atomic edit, because `selfTest()` runs at module load and nothing can
import `src/abi.mjs` until they agree.

1. **Allocate the number** in `INTS` in `src/abi.mjs`, appended after the last `SYS_`.
2. **Bump `NSYS`** in the same object. *Gate:* `node -e "import('./src/abi.mjs')"` → `INTS declares
   N SYS_ numbers for M calls`.
3. **Add the name to `SYS_NAME`.** The kernel's dispatch table is derived from this array, so it is
   not optional. *Gate:* `SYS_NAME has N names for M calls`; a name and constant that disagree give
   `SYS_foo is 65, which SYS_NAME calls bar`; a reused number gives `two syscall numbers collide:
   one call would dispatch to the other's handler`.
4. **Re-export the constant** from the destructuring export block, then **raise the `NSYS` ratchet
   literal** in `selfTest`. *Gate on the export:* `node -e "import('./src/kernel/kernel.mjs')"` →
   *does not provide an export named 'SYS_foo'*. **No gate on the ratchet.** It is two hand-edited
   copies of the count in one expression. Its own comment invokes `scripts/check_floors.json`'s
   discipline, but that file is written by `--bless` and read by `audit()`, while this literal is
   maintained by hand and nothing detects a stale one. Leave it low and the new number is simply
   unprotected.
5. **Write the kernel handler** in `HANDLERS` in `src/kernel/calls.mjs`. A handler returns a value
   or `PENDING`, and MUST NOT touch `SEQ`, `STATUS`, `RLEN`, the notify word or `G_INFLIGHT`.
   *Gate:* the kernel panics **at boot**, not at first call — `buildCalls` throws `SYS_NAME[65]=foo
   has no handler`. The reverse, a handler with no `SYS_NAME` row, also throws.
6. **Import any new errno or flag** into `src/kernel/calls.mjs`. The errno names are **WASI
   preview1's, not Linux's** — `EEXIST` is 20, `ENOTDIR` 54, `EACCES` 2, `EROFS` 69 — so a clause
   written against a remembered number fails over a correct refusal.
7. **Write the in-process stub** in `src/libos/syscall.mjs`. **No gate:** nothing refuses a syscall
   that has a handler and no stub.
8. **Expose it to programs** in `src/libos/process.mjs`, in the right frozen group — `FS`, `PROC`,
   `TTY`, `WIN` or `DATA`. **No gate:** a program cannot reach the call without this, and nothing
   reports its absence.
9. **Claim the call in the lesson corpus** — add the name to a `calls:` field in
   `src/lessons/<subject>.txt`, or add a lesson plus its manifest row. *Gate:* `node
   --experimental-loader ./bench/m20-verbs/loader.mjs bench/m32-strace/probe.mjs` → `1 unclaimed:
   65:foo`, exit 1. Claiming it twice fails too. The same fact is a label in `scripts/check.py
   --only m32`.
10. **Specify it in `docs/ABI.md`**, in the right group section, with args, return and errnos. If
    the
    name was in the documented-but-absent list, delete it from there and from the identity array.
11. **Update the realised count in all four places** in `docs/ABI.md`, then re-run the two commands
    in §Two counts. **No gate:** nothing in `scripts/` runs either command, and
    `scripts/check_links.py` resolves paths only — not counts and not `:NNN` line anchors. That
    document says so itself: the specified total "is not re-runnable from this document."
12. **Run the gates, cheapest first:**

    ```sh
    node -e "import('./src/abi.mjs')"
    node -e "import('./src/kernel/kernel.mjs')"
    node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m32-strace/probe.mjs
    python3 scripts/check_links.py
    python3 scripts/check.py --only m32
    python3 scripts/check.py --only syscall
    ```

    `ABI_FINGERPRINT` is derived from `INTS` + `SYS_NAME` + `ERRNO_NAMES` and needs no edit; the
    `syscall` check catches a stale copy of the module at boot rather than a wrong errno later.

**The loader is load-bearing in step 9 and step 12, and omitting it reports a clean pass.** Measured
2026-12-12: plain `node bench/m32-strace/probe.mjs` prints `16 of 16 clauses` and exits 0, while the
loader run prints `40 of 40`. The 24 skipped clauses include the one that checks every syscall has a
lesson. `16 of 16` reads as complete, so **use the loader form** — the plain form cannot fail the
thing step 9 is about.

**Needs no edit, contrary to what a reader may assume.** The kernel dispatcher falls back to
`-ENOSYS` for an unknown number; `/dev/trace` renders `SYS_NAME[r.nr]` already; `src/doc/` holds one
page per *program*, not per syscall.

---

## 2 Register a check and its negative control

`audit()` raises `RegistryError` and the run exits **3** before any server or browser starts. One
guard fires even earlier, at module import, when a control names a label its check cannot record.

1. **Declare the control name** on `class Control`, with a `#:` comment stating what world it builds
   and why. *Gate:* `<check> declares control 'foo', which is not a Control member`.
2. **Map it to a `--negative` run** in `CONTROL_RUNS`. *Gate:* `<check> declares no re-runnable
   control, so nothing re-runs it against a world where its subject is broken`. `Control.INVERT` is
   deliberately absent from that table, so inversion alone cannot satisfy this.
3. **Declare the label inventory** as a module-level tuple, textually **before** `CONTROLS`.
   **`min_expectations` is `len(labels)`** and is never written twice. *Gate:* a duplicate label is
   refused by `audit()`; at run time a body whose recorded labels differ from the declaration turns
   the check BROKEN — *recorded expectation labels its registry entry does not declare*. Label
   **order is not enforced**; the comparison is `sorted`, despite the "in body order" comment.
4. **Declare the failing subset** as its own tuple, with a `#:` comment naming what the control must
   break.
5. **Build the broken world** by exactly one of four mechanisms: `serve_kwargs=` (a server switch),
   `fixture=` (a one-occurrence patch of the served tree, which verifies its own patch),
   `repo_fixture=` (the same over the repository root), or `query=` (a flag the page itself reads).
   Prefer `query=` where the subject is the program's: a page-side patch would be a world in which
   the program was innocent. *Gate:* a fixture that cannot build its world exits **4** with `gate:
   the fixture could not build its broken world`.
6. **Add the `CONTROLS` entry** with `name`, a `why` stating what must break **and what must hold**,
   and `expects={"<check>": Expect(Outcome.FAIL, why=…, failed=_X_FAILS, held=held_rest(X_LABELS,
   _X_FAILS))}`. **`held` MUST be derived through `held_rest`, never hand-listed.** *Gates:*
   `failed=()` with `FAIL` → *expects a failure and does not say WHICH expectation must fail, so any
   failure would satisfy it*; `failed | held` not covering the inventory → *accounts for N of M
   expectations and says nothing about …*; an `UNMEASURABLE` with no `why` → *declares the
   measurement unobtainable and gives no reason*; any overlap between `failed` and `held`.
7. **Add the `no-isolation` expectation** if the check sets `requires_isolation=True` — usually
   `Expect(UNMEASURABLE, why=…)` with no labels, because without COOP/COEP there is no SAB and no
   kernel. *Gates:* three separate audit rules — requiring the control, requiring
   `CONTROLS["no-isolation"]` to say something about this check, and requiring a
   `refusal_expr`/`refusal_want` for the gate to read.
8. **Register with `@check(...)`** immediately above `def check_<name>(env)`. `Control.INVERT` is
   **mandatory** — a check carrying neither it nor a `no_invert_reason` is refused, because
   *`--prove-failure` would skip it and still report that every inversion fired*. `ready_expr`,
   `ready_what` and `ready_timeout` are all three required; `document` must start with `/`. *Gate:*
   a `check_*` callable that is never decorated is refused — *it was written and would never run,
   and the report would still say every check passed*.
9. **Claim the milestone** by adding its row to `MILESTONES.md`'s status table. See procedure 7 for
   the hole in this gate. **No gate the other direction:** a check declaring a milestone with no
   table row is accepted, because the rule iterates the document's milestones, not the registry's.
10. **Record the floor:** `python3 scripts/check.py --bless`. It is handled **before** `audit()`
    deliberately — a new check has no floor yet and this is how it gets one, so every other
    invocation exits 3 until it has run. `--bless` only ever raises a floor; lowering one exits 4 and
    tells you to edit `scripts/check_floors.json` by hand **so the diff is reviewable**.
11. **Verify the registry:** `--list` (runs `audit()` first, so it is the cheapest way to see a
    refusal), `--controls`, then `--only <name>`.
12. **Prove the control and the inversion**, which are two different claims:

    ```sh
    python3 scripts/check.py --negative <control>
    python3 scripts/check.py --prove-failure
    ```

    `--negative` returns 4 on any unmet expectation or stray, and says e.g. *recorded 'X' and it HELD
    under this control, so whatever turned the check red is not the thing this control is named for*.
    `--prove-failure` exits 0 when the proof **succeeded**. The two flags are mutually exclusive.

**Inversion alone proves nothing about coupling.** An assertion over a constant still inverts and
still fires. Only a negative control closes that, which is why step 12 runs both.

---

## 2 Register a check and its negative control

1. Write the check with the `@check(...)` decorator in `scripts/check.py`. Set `milestone="m<n>"`
   lowercase — it is compared lowercased.
2. Set `labels=(...)`. **The length of `labels` IS `min_expectations`.** It is the inventory, not a
   description.
3. Set `controls=(Control.INVERT, …)`. `Control.INVERT` is **mandatory**: a check carrying neither
   it nor a `no_invert_reason` is refused by `audit()`.
4. Give every negative control a declared failing subset, `Expect(failed=[...])`, naming the labels
   it moves. A control satisfied by *any* failure verifies nothing, and `audit()` says so in those
   terms.
5. Record the floor: `python3 scripts/check.py --bless`. It runs before `audit()` deliberately.
   `--bless` refuses to lower an existing floor; lowering one is a reviewable diff in
   `scripts/check_floors.json`.
6. `python3 scripts/check.py --only <name>` — exact names only, substrings are rejected.
7. `python3 scripts/check.py --only <name> --prove-failure` — inverts the expectations. **Exit 0
   means the proof succeeded**; non-zero is reserved for a proof that failed.
8. `python3 scripts/check.py --negative <control>`, once per control. Confirm each moves **only**
   its declared subset.

**Inversion alone proves nothing about coupling.** An assertion over a constant still inverts and
still fires. Only a negative control closes that, which is why step 8 is separate from step 7.

**Gates.** `audit()` runs at import, before anything is driven, and raises `RegistryError` — the
suite then runs **not one check**. That is the intended behaviour: a registry that cannot be trusted
must not produce a green run.

---

## 3 Add a numbered constraint

1. Take the number as `max + 1` over the whole file, **not off the tail**. The sequence is not
   monotonic — it steps backwards in three places where a later entry was slotted into an earlier
   subject.

   ```sh
   grep -oE '^[0-9]+\.' docs/CONSTRAINTS.md | tr -d . | sort -n | tail -1
   ```

2. **Check every other branch and worktree for the same number before claiming it.** There is no
   allocator and no gate. Two branches both reached main with a constraint 348 on 2026-12-11 and one
   was renumbered by hand; five collisions happened across four sessions that day.

   ```sh
   git grep -n "^<n>\. " $(git branch -a --format='%(refname)')
   ```

3. Append at end of file. Match the house register of the highest-numbered entries: an all-caps bold
   claim **stated as what breaks**, then body lines indented exactly four spaces.
4. **Name the harness beside every number**, with the date and the machine. A number with no harness
   named is someone else's published figure and must say so. If the machine differs from the one
   `README.md` records, state the new machine beside the new number rather than replacing the old.
5. Backtick every path cited. `scripts/check_links.py` sees a path only inside backticks or
   parentheses, only under `docs/ src/ bench/ scripts/ www/ mockups/ ../`, and only with an
   extension — so a bare directory and a `research/`-prefixed path are invisible to it.
6. `python3 scripts/check_links.py`.
7. Cite the number at the call site in code. Do not restate the argument there.
8. Commit the constraint, the code and its check together.

**Gates.** Step 6 only, and it only sees a mistyped path. **No script reads `docs/CONSTRAINTS.md`**
— so nothing checks the numbering, the register, the harness, or whether a cited number still names
the constraint it meant. The citations are load-bearing anyway: roughly 2,000 of them across about
275 files, measured by

```sh
git grep -ohE 'constraint [0-9]{2,3}' -- src scripts bench www docs CLAUDE.md MILESTONES.md | wc -l
```

**Renumbering is therefore off the table.** It is undetectable by every committed tool.

---

## 4 Add a numbered practice

A practice MUST carry the incident that earned it. A rule with no incident is a preference, and a
rule with no staleness test cannot be retired, so it will not be.

1. Establish the incident first, with an address.
2. Take the number as `max + 1`. **Do not skip ahead**: the linter iterates `1..max` and reports
   every number missing from both the rules and §Retired, so a gap produces one complaint per hole.
3. Write the heading as `## P<n> — <title>`. The dash MUST be U+2014 with single spaces around it. A
   hyphen means the rule is not seen as a rule at all, and is then reported as a hole in the
   numbering — which reads as a different defect.
4. Place it **before** `## Retired`. A rule after that heading is invisible to the linter.
5. Write all four parts: the rule, then `**Why:**`, `**Stale when:**`, `**Added:** YYYY-MM-DD.`
6. Put an address token inside the `**Why:**` region. The accepted forms are a path under `src/ www/
   docs/ scripts/ bench/`, the literal `constraint <n>`, a `check_*` script name, an ISO date, or
   `--negative` / `--prove-failure`. **`CLAUDE.md`, `MILESTONES.md`, `README.md` and a bare
   `check.py` are not address tokens.**
7. `python3 scripts/check_practices.py`, then `python3 scripts/check_practices.py --prove-failure`.
   The second refuses to run if the file is not already clean, because mutants spliced into a dirty
   file prove nothing.

**Keep the asterisks on `**Why:**`.** The required-field test looks for the substring `Why:`, and
the address test splits on the literal `**Why:**`. An unbolded `Why:` yields an empty region and the
address check is skipped — measured 2026-12-12: a rule whose entire reason was "it is simply better
this way and everyone agrees" linted clean at exit 0, while the same rule with the asterisks
restored was caught. `**Added:**` does not share the hole, so the two fields disagree about whether
the bold is load-bearing.

**Gates.** Step 7. `scripts/check_links.py` does **not** read this file, so a broken path in a
practice is caught by nothing.

---

## 5 Add a program to `/usr/bin`

1. Write `src/bin/<name>.mjs` exporting `run(env, go)`. The contract is stated once, in
   `src/bin/true.mjs`: `env` carries `argv`, `fs`, `proc`, `tty`, `std`, `shlex`, `pid`; return
   `{exit: code}`; write fd 1, errors fd 2, read fd 0.
2. **Import nothing but what `PROGRAM_IMPORTS` names.** The allowlist in `src/kernel/exec.mjs` is
   matched by equality on the exact specifier, and it is `/src/abi.mjs` plus the view modules a
   window shares with the unified inspector (446). Do not read "a view may be named there" as "a
   program may import a view": a new entry is a reviewed decision, not a directory to add to. A miss answers
   **-ENOEXEC** at spawn, naming the specifier. A program therefore MUST NOT statically import
   `src/libos/std.mjs`; `std` arrives as `env.std` at run time.
3. Add the manifest row to `USR_ENTRIES` in `src/kernel/providerfs.mjs`: `{ name: "bin/<name>",
   path: "src/bin/<name>.mjs" }`. **The mount name carries no extension and the provider path
   does.** Mode defaults to `0o555` and the X bit is what makes it runnable; `DATA_MODE` (`0o444`)
   makes `spawn` answer -EACCES.
4. If it draws its own window, add the name to `OPENS_OWN_WINDOW` in `src/bin/desktop.mjs`. If it
   does not, add nothing — **it gets no start-menu row**, and a reader runs it from a prompt, which
   is what a Linux menu does with a program that ships no desktop entry (290). This step is
   load-bearing rather than cosmetic: skip it for a windowed program and the program is in
   `/usr/bin`, runnable at a prompt, and absent from the menu.
5. If a double-click on a file should open it, add a row to `OPENS_FILES` in `src/libos/std.mjs`.
   The argv is part of the association, not the caller's business.
6. `python3 scripts/check.py --only landing`. That check derives both sets from the repository —
   the program list from the `bin/` rows of `USR_ENTRIES`, the application list from
   `OPENS_OWN_WINDOW` — and asserts the menu lists every application **and no row for anything
   else**, so a windowed program missing from step 4 fails it **by name**.
7. `python3 bench/m31-bin/probe.py` — runs every program at a real prompt and scores **the page's
   latency**, never a returned prompt, because windowed programs legitimately hold the foreground.
   Its program set is a glob over `src/bin/*.mjs`, so a new file needs no edit here.

**A missing manifest row does not fail loudly.** The mount is built from the manifest alone, so the
file is simply never fetched. A row whose `path` is wrong is the opposite: `mountProvider` throws
the lowest-indexed failure, `/usr` does not mount, and the desktop is dead — the intended alarm.

**What a program may not do.** `TARGETS` in `src/libos/lockdown.mjs` is the list, each entry with
its reason: `fetch`, `XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket`,
`Worker`, `SharedWorker`, `navigator.storage`, `URL.createObjectURL`, `URL.revokeObjectURL`. The
strip walks the prototype chain and **throws if anything it was asked to remove is still callable**
— it fails closed. `Worker` is stripped as a correctness requirement and not only as hardening,
because the process cap is unenforceable otherwise. This is **hardening, not a security boundary**;
say so wherever it is described.

**Gates.** Step 6 fails by name. Step 7 is not a registered check and is run by hand. Nothing
asserts that `src/bin/*.mjs` and the manifest's `bin/` rows are the same set.

---

## 6 Add a help page under `/usr/doc`

**This is two edits and the gate fires only once both exist.** One of two is invisible.

1. Write `src/doc/<name>.txt` with a `KEYS` or an `OPTIONS` block. Each row is two spaces of indent,
   the label, **two or more spaces**, then the gloss. A row with a single space is dropped from the
   parse; a file with neither heading makes the clause unmeasurable rather than red. The rest of
   S7's shape — the 80-column bound and the distinctive last line the harness waits for — is
   `docs/STYLE.md`'s.
2. Add the manifest row to `USR_ENTRIES` in `src/kernel/providerfs.mjs`: `{ name: "doc/<name>.txt",
   path: "src/doc/<name>.txt", mode: DATA_MODE }`. `DATA_MODE` matters — a `0o555` text file is
   spawnable.

**A `docPathFor(` call in the program is not a third edit and nothing asserts it.** `man` is the
discovery mechanism (`src/bin/man.mjs`), so `_landing_docs` globs `src/doc/*.txt` and pairs it
against the manifest's `doc/` and `bin/` rows. The clause this replaced keyed its expected set on
that literal, which coupled every documented program to a harness string. Some programs still print
their own path as a courtesy, and the set is `grep -rl "docPathFor(" src/bin/` rather than a figure
written here — a count of them has already gone stale twice, in `scripts/checks/landing.py`'s
`_landing_docs` docstring and in the first draft of this paragraph. `docs/STYLE.md` S7 carries why.

A `.txt` file that is not a program's help text MUST NOT go under `doc/`. Twelve lesson files placed
there made this clause unmeasurable, measured on the first run after the rows were added; they live
under `/usr/lessons`.

**Gates.** The pairing clause asserts the documented set equals the citing set and names which
direction is missing. A second clause `cat`s each page at a real prompt and asserts every row's
words reach the screen.

---

## 7 Take a milestone to done

A milestone without a failing-capable check is not done, however much of it is written.

1. Write the milestone's section in `MILESTONES.md` with a `**Proof.**` paragraph and a `**Negative
   controls.**` list, one bullet per control naming the subset it moves. **No gate** — nothing
   parses these headings.
2. **Add the status-table row.** `| M<n> | … |`. This row is what the gate reads.
3. Register the check and its controls. Procedure 2.
4. Run the milestone's second-engine gate, `python3 bench/<milestone>/firefox-*.py`, with `pkill -9
   -f "showup-firefox-"` on its **own line** first. **No gate** — the suite drives Chrome only, and
   `CLAUDE.md` records five milestones this has cost.
5. Run the full suite with the tree frozen. Procedure 8.
6. Restart the local server and report the URL. Its root is resolved at startup and fixed for the
   life of the process, so an old URL points at a tree nobody is working in.
7. Review the practices in the same change, deleting the rules whose `Stale when:` has come true,
   and record what was deleted. **No gate** — `scripts/check_practices.py` lints the shape of a
   rule, never whether the review happened.

**The gate, and its hole.** `audit()` reads the status table — every markdown row whose first cell
matches `^(?:M|D)\d+[a-z]?$` — and demands a registered check claim each id or `MILESTONE_EXEMPT`
give a reason. It is audited in reverse too: an exemption for a milestone that now has a check is
itself a refusal.

**A milestone with a `done` section heading and no table row is invisible to it.** Measured
2026-12-12: M26, M30 and M31 each carry a `· done` heading, appear in zero table rows, are claimed
by no registered check, and `audit()` passes. Step 2 is the step that is actually load-bearing.

---

## 8 Run the suite when other agents are working

Only **one** full `scripts/check.py` runs at a time, machine-wide. Per-check `--only` runs get a
fresh browser each and survive what full sweeps do not, so `--only` is what to iterate with while
someone else holds the machine.

1. **Ask for the machine and say when you are done.** Serialising by agreement is the only thing
   that works, because no failure signature names its own cause.
2. Before believing a `BROKEN`, establish whether a sweep is actually running. **`pgrep -f` cannot
   tell a runner from a reader from a waiter**, and `lsof -p <pid> -a -d cwd` answers which worktree
   a process is in, never what it is doing. The instrument is `docs/PRACTICES.md` P14's and is not
   restated here.
3. Do not edit the tree while the suite runs, and discard any run that overlapped an edit. **No
   gate** — discarding is a human act.
4. **Kill only what you started.** `pkill -f "showup-chrome-"` means "a harness-started Chrome", not
   "mine", so it reaches another run's browser.

**A `BROKEN` run measured nothing, so it is never evidence about the tree.**

**The invocation is `python3 scripts/check.py`. `python3 -I` dies instantly and reads like a broken
harness.** `-I` is isolated mode, which drops site-packages, and `scripts/cdp.py:25` imports
`websocket-client`. It dies as `ModuleNotFoundError: No module named 'websocket'`, with a
traceback through `scripts/check.py:108`, before any check runs — so it names the import and never
the cause, which is why it reads as a broken harness. Two sessions hit it on 2026-12-12.

**There is no `.venv` in this repository.** A search for `pyvenv.cfg` finds none;
`websocket-client` is installed in the ambient interpreter's user site-packages, Python 3.8.19. So
the dependency rule holds — stdlib only, plus `websocket-client` for CDP — and an agent that
creates a `.venv` gets an interpreter without the module. **Python 3.8 also means no builtin
generics**: a `dict[str, str]` annotation at module scope raises `TypeError: 'type' object is not
subscriptable` at import. Use `-I` for the pure-text gates — `check_links.py`, `check_practices.py`,
`check_pages.py` — where it costs nothing, and not for anything that drives a browser.

**`check_links.py` is no longer sub-second.** It blames every line anchor to compare the citation's
age against its target's, which is about 8 s against 0.14 s before. Still cheap enough to run on
every doc edit, but long enough that a reader who expects instant output may think it has hung.

---

## 9 Take a change from an ask to `origin/main`

The outer loop every other procedure sits inside. Procedures 1 to 7 say how to add a *thing*; this
says how a change becomes a commit on `origin/main`, and where a human stands in the way.

**An agent working here is not the reviewer of its own work.** Steps 6 and 7 are a human's, and the
agent's job is to make them cheap: one URL, one tab that names the branch, one statement of what
was measured.

1. **Scope it.** Name the files the change touches and the acceptance criterion — what a correct
   result looks like, as something that can be read off a run. **No gate.**
2. **Define the design and the requirements, and ASK when the ask is ambiguous.** An ask with two
   readings MUST be put to the human before either is built; an ask with one reading MUST NOT be.
   `docs/PRACTICES.md` P23 carries the incident and the test for which it is. A requirement settled
   here is written down in the change's own commit message or design note, never only in a session.
   **No gate.**
3. **Cut a worktree off `origin/main`, never off local `main`.** `git fetch origin main` first.
   Local `main` is routinely far behind — measured 2026-12-15: 7 commits, and 142 on 2026-12-14 —
   because every worktree pushes its own branch and nothing pulls. A branch cut from a stale base
   rebases onto a tree it was never written against. **No gate.**
4. **Make the change**, to the conventions in `CLAUDE.md` and whichever of procedures 1 to 7 the
   change is an instance of. **Gated by those procedures' own gates.**
5. **Verify it.** The registered check and its negative control (procedure 2), then the four text
   gates — `scripts/check_links.py`, `scripts/check_pages.py`, `scripts/check_practices.py` and
   `scripts/check_style.py` — then the full suite under procedure 8 if the change can reach it.
   **A check that has not been seen to fail has not been checked**: run the control. **Gated** by
   `scripts/check.py`'s `audit()`.

   **A ratchet already over its ceiling on the base is not this change's to close, but this change
   MUST NOT raise it.** Score it by difference, not by colour: run the gate on `origin/main` in a
   throwaway worktree, and compare. Measured 2026-12-15 on this procedure's own branch — S3 was
   12717 against 12528 on `origin/main` alone, and 12760 with the branch on top, so 43 of the
   violations were the branch's and 189 were already there. Removing the 43 was the obligation;
   closing the 189 is a separate change. Attributing all 232 to whoever rebases last is how a
   ratchet stops being read at all.

   **`check_style.py` is the one most often forgotten, and it is a ratchet rather than a test**:
   every ceiling in `scripts/check_style_budget.json` may only FALL, so a single new first-person
   word in a docstring turns the tree red for a change that is otherwise clean. Measured on this
   procedure's own branch: one `my` in a usage example took S1 to 226 against 225, and the three
   gates listed before it all passed.
6. **Start the review server, named for the branch, and hand over the URL.**

   ```sh
   scripts/serve.py --name "$(git branch --show-current | sed 's/^worktree-//')"
   ```

   It prints `http://<branch>.localhost:<derived port>/www/`. The host and the tab both carry the
   branch, the port is derived from the branch so two reviews cannot collide, and
   `bench/review-server/probe.py` is the gate that the rename costs neither cross-origin isolation
   nor the boot. `docs/PRACTICES.md` P22 carries why an anonymous server is a defect.
   **Gated** by `bench/review-server/probe.py`.
7. **Iterate until the human passes it.** Each round: change, re-verify (step 5), tell the human
   what moved. The server does not need restarting for a code change — `scripts/serve.py` reads from
   disk per request and sends `no-store` — but **the reader's loaded page does need a hard reload**
   (P1, P2). An agent MUST NOT record a review as passed on its own reading. **No gate** — this is
   the one step in this file that is a person.
8. **Close the server and merge.** Kill it **by the PID this session started** and never by pattern:
   `pkill -f serve.py` reaches every other worktree's review server (P14). Then rebase onto
   `origin/main`, resolve conflicts, and re-take any audit the rebase invalidated — P17, because the
   merge-base moved — before merging. Push the branch; a fast-forward of `main` is the merge.
   **No gate.**

**Where the gates actually are.** Of the eight steps, two are gated by a script (5 and 6), three by
the procedure they delegate to (4), and the rest by nobody. Steps 2 and 7 are human by construction:
no check can tell a requirement that was agreed from one that was assumed, or a review that happened
from one that was declared.

---

## Where this file is silent

- **Nothing here is enforced by a hook or by CI.** Every gate is a command.
- The register and the house style of the prose are a separate concern from this file, and are owed
  a document of their own.
- The reason behind a rule is `docs/CONSTRAINTS.md`'s or `docs/PRACTICES.md`'s. This file carries
  the order and the gate, and cites rather than restates.
