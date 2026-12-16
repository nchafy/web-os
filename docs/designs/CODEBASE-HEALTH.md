# Codebase health: audit and remediation

**Why:** The governance prose and the verification harness have grown faster than the product, and
the style gate is red on `origin/main` with nothing configured to stop it.

**Stale when:** `python3 scripts/check_style.py` exits zero on a clean clone of mainline, a hook or
workflow runs it without being asked, and `docs/CONSTRAINTS.md` is under 1,000 lines.

**Added:** 2026-12-16, measured against `origin/main` at `8fe572d`.

Scope is style compliance and codebase health. Functional correctness is carried by the check
registry and is not revisited here.

## Summary

The repository does not lack standards. Seven style rules, 24 numbered practices, 451 numbered
constraints and five static gates is more governance than most projects its size carry. Three
findings explain why the code still drifts.

**Nothing runs the gates.** No workflow, no hook, no task runner. The bar depends on an agent
reading 1,635 lines of `CLAUDE.md` and remembering. Mainline currently fails its own style gate on
all four counters and nothing reported it.

**The enforced rules are the typographic ones.** Three of seven have a scanner: pronouns, shouted
capitals, column width. The three that govern bloat — no restatement, no revision-history
narration, strings that name what happened — have no check, which is how the normative constraints
file grew 59 percent in 99 commits and became 97 percent chronicle with no gate firing.

**The slop is in the prose and the harness, not the code.** `src/` has clean layering with zero
boundary violations, the 44 documents share 22 sentences out of 14,436, and the per-milestone pages
are not copy-paste. A repository split would damage the healthiest part of the tree to fix a problem
living elsewhere.

**The remedy is adoption, not more bespoke code.** Every job the harness does by hand has a
published tool behind it, and in one case the same regular expression: Vale ships
`Microsoft.Uppercase` with the construction S3 implements, plus first-person rules for S1 and
metadiscourse rules for S2, which has no scanner today. Adoption is also the performance fix — the
style gate takes 6.93 seconds and cannot be narrowed to one file, because a tree-wide ceiling needs
a tree-wide count, while every tool that would replace it takes file arguments and runs in
milliseconds.

Six moves follow in §4. The first two — bind the gates to a changed-files hook, then retire the
bespoke gates in favour of published tools — are about three days together and make the rest
cheaper.

---

## 1. What the literature says

The sourced survey is `docs/research/codebase-health.md`. Its findings, in brief:

- **Agent context has one published ceiling and it is a vendor recommendation**: "target under 200
  lines per CLAUDE.md file" (<https://code.claude.com/docs/en/memory>), against this repository's
  1,635. Imports do not reduce the cost; only lazily loaded subdirectory files and path-scoped rules
  do. Degradation with input length is measured across 18 models
  (<https://www.trychroma.com/research/context-rot>).
- **Reorganising a long file is not a sourced remedy** — shuffled contexts beat logically ordered
  ones in all 18 models. Shrinking is the remedy. Move 4 therefore claims only human navigation.
- **Enforcement beats instruction**: context files "aren't enforced configuration… use a PreToolUse
  hook instead" (<https://code.claude.com/docs/en/memory>).
- **Debt has a published shape and it is not a global counter.** "Clean as you code" gates new and
  changed code only (<https://www.sonarsource.com/blog/clean-as-you-code/>), and every shipped
  baseline keys on file and rule so a stale entry can be named. PHPStan documents regenerating a
  baseline to silence new errors as the anti-pattern (<https://phpstan.org/user-guide/baseline>).
- **No measured evidence supports splitting a repository** at any team size; the published positions
  oppose it for a project this size (<https://martinfowler.com/bliki/MicroservicePremium.html>), and
  the tooling answer is boundaries enforced inside one repository.
- **Function length is well sourced; file length is barely sourced at all.** No mainstream linter
  enables a file-length limit by default. 500 is a defensible choice bracketed by ESLint's 300 and
  Sonar's 750, not a citation — and the empirical literature does not support "smaller is safer"
  (<https://doi.org/10.1007/s10664-008-9080-x>).
- **A maintenance agent has prior art only in its governance**, from Google's Rosie
  (<https://abseil.io/resources/swe-book/html/ch22.html>) and TestGen-LLM's improvement filter
  (<https://arxiv.org/abs/2402.09171>). The architect-against-maintainer split itself has none.

---

## 2. What is measurably wrong

Each finding names the command that produced it.

### 2.1 Mainline fails its own style gate, and nothing is configured to notice

`python3 scripts/check_style.py` on `8fe572d` exits non-zero, four counters over ceiling:

| Rule | Counted | Allowed | First offender |
| --- | --- | --- | --- |
| S1 first person | 238 | 225 | `MILESTONES.md:71` |
| S3 shouted capitals | 13,659 | 12,528 | `CLAUDE.md:166` |
| S6 over 100 columns | 3,255 | 3,105 | `bench/coep-tiles/probe.py:14` |
| S6 in authored docs | 1,759 | 1,751 | `bench/syscall-contention/README.md:329` |

There is no `.github/workflows`, no `.pre-commit-config.yaml`, and no installed hook —
`ls $(git rev-parse --git-common-dir)/hooks` holds only samples. The gate runs only when someone
remembers, and `CLAUDE.md` is where that memory lives. A bar depending on recall is not a bar.

This outranks everything else here. The other four static gates (`check_practices`, `check_links`,
`check_modules`, `check_pages`) all exit zero, so the apparatus works. It is simply not wired up.

### 2.2 The ratchet has been released upward at least three times

`scripts/check_style_budget.json` opens by declaring ceilings that "may only FALL". Its own keys
record the opposite: `_ratcheted_when_the_tree_stopped_moving`,
`_raised_by_a_merge_and_not_by_a_pass`, `_raised_again_by_the_ramdisk_merge`. Three of fourteen
prose keys exist to explain a ceiling that rose. A ratchet re-baselined whenever a merge pushes it
over records the debt rather than constraining it, and it failed silently because of 2.1.

The mechanism is not sound either, and the published baselines say why (§1). Every shipped design
keys on file and rule so a stale entry can be named; PHPStan documents this exact failure as an
anti-pattern — do not regenerate the baseline "to silence new errors" — and holds that "The life
goal of a baseline file is to not exist" (<https://phpstan.org/user-guide/baseline>). A single
tree-wide total cannot tell "fixed one in `A`" from "added one in `B`", so the only signal it can
give is the one that was ignored three times.

### 2.3 Only the typographic rules have a scanner

`docs/STYLE.md` carries seven rules. `scan()` at `scripts/check_style.py:453` populates exactly
three: `{"S1": [], "S3": [], "S6": []}`. S7 has a separate man-page linter. That leaves three with
no machine check:

- **S2** — one claim per sentence, no restatement, hedging or preamble.
- **S4** — a document describes the present, not its own revision history.
- **S5** — the system's strings name what happened and what would fix it.

These three govern bloat. The three enforced govern pronouns, capitals and line width. The
repository measures what a regular expression can reach and leaves the substance to intent, which is
why counters stay near-green while the prose doubles. S2 and S4 are not cheaply regex-able, which is
the honest reason they are ungated, and makes them candidates for a reviewing agent over a linter.

### 2.4 The normative constraints file is 97 percent chronicle

`docs/CONSTRAINTS.md` is 7,362 lines and declared normative. Matching `constraint <n>` across the
493 tracked `.mjs`, `.js` and `.py` files finds 1,515 citations naming 195 distinct constraints,
against 451 numbered rows. Every citation resolves, so the discipline is sound — but 256
constraints, 57 percent of the file, are cited by nothing in the source.

Its first 195 lines are organised by subject: `## The kernel`, `## The syscall channel`,
`## Processes`, `## The filesystem`. Everything after line 196 is organised by time:

```
264  ## What M0 measured
419  ## What M2 left open, on the record
898  ## M5's adversarial review — what two critics found, and what it cost
1154 ## M4a's adversarial review — nine findings, eight fixed and one answered
```

Roughly 7,160 of 7,362 lines narrate what was found when. A project forbidding documents that
"narrate what it used to say, which milestone changed it, or what an earlier author got wrong" (S4)
has built its normative file almost entirely from that. S4 has no scanner, so nothing fired. The
cost is paid per read: a citation sends the reader into a 7,000-line file indexed chronologically,
to find a row that could have sat under the subject it governs.

It is also the most-edited file in the repository. Over `origin/main~99..origin/main`,
`git log --name-only` counts 59 commits touching it, against 53 for `src/bin/doom.mjs`, 25 for
`CLAUDE.md` and 13 for `scripts/check.py`. Over the same span it grew 59 percent, from 4,618 lines
to 7,362, while `MILESTONES.md` grew 2.6 percent. Governance edited more often than the 8,751-line
program that was the actual work of those commits is keeping a diary.

### 2.5 `CLAUDE.md` spends 43 percent of the context budget on recipes

1,635 lines, 173 KB. `## Running it` is 453 lines and `## Verification` 256 — together 43 percent,
predominantly invocations. 723 of 1,635 lines (44 percent) sit inside code fences. There is no
`Makefile`, no `justfile`, no `package.json`, no `scripts/checks` entry point. A command sequence a
task runner would hold in a named target is instead held in the one file every agent loads in full
before doing anything, paid for on every invocation including those touching only a stylesheet.

### 2.6 Time is the organising principle nearly everywhere

| Location | Milestone-indexed | Subject-indexed |
| --- | --- | --- |
| `bench/` | 63 dirs | 24 dirs |
| `scripts/checks/` | 34 modules (`m1.py`…`m37.py`) | 4 (`boot`, `landing`, `syscall`, `upload`) |
| `www/` | 30 pages (`m0.html`…`m37.html`) | 1 (`index.html`) |
| check registry | 38 checks, every one `name="mNN"` | 0 |

The last row is the expensive one. Every check names a milestone, so the only question the harness
answers is "which milestones touched this file", approximated by `scripts/affected.py`. It cannot
answer "which checks cover window geometry", because no check is indexed by subject. The split in
`8fe572d` moved 38 bodies out of `check.py`, cutting it from about 24,650 lines to 15,253 — real
progress that carried the milestone naming across intact. File size improved; the index did not.

### 2.7 Large files are a human-readability defect, and one pattern causes most of it

The agent-comprehension case for small source files is not sourced (§1), and is not claimed here.
The human-readability case needs no study: a 4,987-line file cannot be held in a reader's head.
Against a 500-line ceiling, `git ls-files` plus a line count gives:

| Zone | Files | Over 500 | Lines | Lines in over-500 files |
| --- | --- | --- | --- | --- |
| `src/bin/` (one file per program) | 45 | 13 | 34,872 | 30,671 |
| `src/kernel/` | 24 | 11 | 15,814 | 12,497 |
| `src/wm/` | 9 | 5 | 8,168 | 6,630 |
| `src/abi.mjs` | 1 | 1 | 3,960 | 3,960 |
| `src/libos/` | 6 | 2 | 3,350 | 2,132 |
| `src/fs/` | 8 | 1 | 2,089 | 1,173 |
| `scripts/` (harness) | 17 | 6 | 21,963 | 18,951 |
| `bench/` (probes, exempt) | 341 | 51 | 96,812 | 49,121 |
| `scripts/checks/` (bodies, exempt) | 38 | 3 | 10,276 | 2,498 |

Only 35 percent of `src/` files exceed 500 lines, but 84 percent of all product lines live in those
33 files. The ceiling governs most of the code rather than tidying its edges. Two findings change
what the rule can be.

**`src/bin/` cannot comply by splitting.** The program contract in `src/bin/true.mjs` states that a
program "may import nothing but `/src/abi.mjs`", and `src/libos/process.mjs:91` gives the reason:
any other specifier "is a network fetch per spawned process, and inside a locked-down realm under
`default-src 'none'` it does not resolve at all". A program is loaded as a kernel-issued blob, so a
second module per program is not slow — it does not work. That is 30,671 of the 57,063 over-ceiling
lines, 54 percent, which no file-splitting rule can reach.

**The real defect is function length, and it is one repeated pattern.** All 45 programs export
`run(env, go)`, and each has had its whole body written inside it. A brace-depth estimate over
`src/` puts the longest spans at `src/bin/files.mjs:1266 run` 3,722 lines,
`src/bin/editor.mjs:1144 run` 2,487 and `src/bin/xray.mjs:850 run` 1,356, with 28 spans over 300.
`src/bin/files.mjs` declares three top-level functions in 4,987 lines: the file is one function.
Splitting it, were the contract to allow it, would scatter one 3,722-line function across ten files
and read worse.

The remaining zones split freely — `src/kernel/`, `src/wm/`, `src/fs/`, `src/libos/` are ordinary ES
modules and `scripts/` is plain Python, together 26,392 lines or 46 percent of the overage.
`src/abi.mjs`, a catalogue of 168 exports and 74 functions, is the easiest split in the repository.

### 2.8 The harness cannot run on a commit, and the ratchet is why

Timed on this machine, each gate over the whole tree:

| Gate | Time | Exit |
| --- | --- | --- |
| `check_style.py` | 6.93s | 1 |
| `check_links.py` | 3.82s | 0 |
| `check_pages.py` | 1.41s | 0 |
| `check_modules.py` | 0.33s | 0 |
| `check_practices.py` | 0.07s | 0 |

12.56 seconds for the five, which is acceptable in a workflow and too slow for every commit. The
style gate dominates, and it cannot be narrowed: `check_style.py src/wm/aero.mjs` takes 6.95s,
indistinguishable from the whole-tree 6.98s, because the `paths` argument is documented as applying
only to `--fix` and the gate itself always calls `scan()` over everything.

That is a consequence of the ratchet, not an oversight. A ceiling expressed as a tree-wide total
requires a tree-wide count before it can say whether the total rose. The debt mechanism and the
ability to check one file are mutually exclusive by construction.

Nor is it a cheap fix. `cProfile` over `scan()` reports 15.4 million calls in 8.07s, 2.3s of it in
`re.sub` and 2.4s in Python's `tokenize`, which `_python_prose` uses to find prose inside Python
sources. It is a per-line regular-expression pipeline over 710 files in interpreted Python, doing
roughly what compiled prose and lint tools do in milliseconds.

---

## 3. What is right, and must not be broken while tidying

Three hypotheses that seemed obvious at the start of this audit are false. Acting on them would have
caused harm.

**The module boundaries are clean.** A layer-crossing import scan over `src/` finds `kernel → fs`
(22), `kernel → abi` (21), `wm → abi` (8), `libos → abi` (3), `fs → abi` (2), and zero imports from
`bin/` or `wm/` into `kernel/`. The stated invariant holds by construction. The import graph is an
acyclic layering with `abi.mjs` as the shared leaf. This is the healthiest part of the repository.

**The documents do not duplicate each other.** Across 44 authored `.md` files, 22 sentences of
14,436 appear verbatim in more than one file: 0.15 percent. The one-fact-one-definition discipline
is being followed. The problem is volume and index, not copies; a de-duplication pass would find
nothing.

**The per-milestone pages are not copy-paste.** Across 33 pages in `www/`, only 2 percent of 8-line
windows recur in three or more pages. Each proof page is substantially its own work.

**The citation discipline holds.** All 1,515 `constraint <n>` references resolve to a numbered row;
none dangle. The renumbering risk in Move 3 is therefore measurable rather than speculative.

Also worth preserving: `scripts/check.py:1543` audits its own package, failing when a module in
`scripts/checks/` is unimported or imported but registers nothing — the hard part of a plugin
registry, already solved. Every gate takes `--prove-failure` with declared mutants, which is the
discipline most repositories lack entirely. `scripts/affected.py` already derives which checks a
change can reach, the foundation for a fast pre-commit path. And 24 `bench/` directories are already
subject-named, so the target convention is not an invention but the one already in use in a quarter
of the tree.

---

## 4. The plan

Ordered by value per unit of effort. Each move names its gate, because a move with no gate is a
preference. The governing preference across all five: adopt a published tool and its conventions
over maintaining bespoke code that does the same job, and keep every gate fast enough that nobody
is tempted to switch it off.

### Move 1 — Bind the gates, scoped to changed files

The highest-value change here, and the smallest.

1. Adopt the `pre-commit` framework rather than a hand-rolled hook, for pinned tool versions by
   `rev` and a changed-files model that comes free. Hooks receive staged filenames by default.
2. Run the identical set in a workflow on push, with
   `pre-commit run --from-ref origin/HEAD --to-ref HEAD` as the documented changed-files form and
   `--all-files` reserved for a periodic full sweep.
3. Add a `Makefile` with `check-fast`, `check-full` and `fix` so the invocations in `CLAUDE.md` have
   a name, which Move 3 then deletes from the prose.

**The latency budget is the design constraint, not an afterthought.** Target under one second for a
commit touching a handful of files. That number is a heuristic, not published guidance: neither
`pre-commit` nor `lint-staged` states a threshold, and the familiar 0.1 and 1.0 second figures are
Nielsen's interface response limits (<https://www.nngroup.com/articles/response-times-3-important-limits/>),
which are about a person waiting on a screen rather than on a hook. It is the right order of
magnitude and it is reachable, because every tool in Move 2 takes file arguments.

The browser-driven checks in `scripts/check.py` stay manual and out of both hook and workflow. They
need a browser and a server, and a gate that needs those is not a commit gate.

**Gate:** a commit introducing a first-person sentence is rejected locally, and the same commit
pushed turns the workflow red. Prove it by committing one deliberately — the negative control the
repository already demands of every other gate.

**Effort:** half a day. **Risk:** low, reversible by deleting two files.

### Move 2 — Replace the bespoke gates with published tools, and delete what they replace

This is the move that serves every stated priority at once: it adopts community practice, it cuts
maintained code, and it is what makes Move 1's latency budget achievable. The 7-second style gate
does not get optimised — it gets retired.

| Bespoke | Replacement | Coverage |
| --- | --- | --- |
| `check_style.py` S1 (first person) | Vale, `Microsoft.FirstPerson` + `Microsoft.We` | full |
| `check_style.py` S3 (shouted capitals) | Vale, `Microsoft.Uppercase` | full |
| S2 (restatement, preamble) — currently ungated | Vale, `proselint.Metadiscourse`, `Hedging`, `write-good.Weasel` | partial, and more than zero |
| `check_style.py` S6 (100 columns) | markdownlint `MD013` for Markdown; an 8-line Vale rule for comments | full |
| `check_links.py` (468 lines) | lychee, `--offline` on commit, full run in CI | full |
| `check_style_budget.json` ratchet | changed-files gating; `eslint-suppressions.json` shape if ever needed | replaced, not ported |
| `check_pages.py` wrapper (106 lines) | `node --check` directly | full |
| `check_modules.py` (204 lines) | keep — see below | none |
| `check_practices.py` (192 lines) | keep — repo-specific, and 0.07s | none |

Two findings make this more than a preference. `Microsoft.Uppercase` matches
`'\b[A-Z]{2,}(?: [A-Z]{2,})+\b'` — the construction the bespoke S3 scanner implements, already
written and maintained by someone else
(<https://raw.githubusercontent.com/errata-ai/Microsoft/master/Microsoft/Uppercase.yml>). And Vale
lints code comments through tree-sitter grammars covering `.mjs`
(<https://docs.vale.sh/formats/code>), so one tool covers prose and comments — which is the job
`_python_prose` and its 2.4 seconds of `tokenize` exist to do.

Vale publishes a reproducible speed figure: 2,826 pages, 31.3 MB, 82 rules in 6.02 seconds, about
2 ms per page (<https://vale.sh/features/speed>), and its pre-commit hook passes filenames, so a
commit-time run is tens of milliseconds. lychee resolves local relative paths as well as URLs,
caches, and takes `--offline` to skip the network (<https://github.com/lycheeverse/lychee>), which
is what makes it viable on a commit where `check_links.py` at 3.82 seconds is not.

**Two things must not be replaced.** `check_modules.py` has no equivalent: `node --check` is
syntax-only (<https://nodejs.org/api/cli.html>) and exits zero on a module whose import cannot
resolve, so it cannot answer "does this still evaluate". Keep it; drop only the wrapper around
`node --check`. `check_practices.py` is repo-specific and costs 0.07 seconds.

**The cost to weigh is dependency footprint, not capability.** Vale and lychee are single static
binaries. markdownlint, ESLint and dependency-cruiser are npm packages, and this repository
deliberately has no `package.json`. Resolve it per tool: take Vale and lychee now, since they cost
nothing structurally, and decide on the npm tools when Move 5 needs them — where a short script over
the existing harness may be the cheaper answer for a line count.

**Gate:** each adopted tool runs in the hook and the workflow, config committed and version pinned,
and the bespoke file it replaces is deleted in the same commit. A replacement that leaves the old
gate in place has added a dependency and removed nothing.

**Effort:** two to three days, tool by tool. **Risk:** moderate, front-loaded. Vale will not
reproduce the bespoke counts exactly; §6 says what to do with the disagreement.

### Move 3 — Move the recipes out of the agent's context

The root file keeps only what an agent must hold before acting: the invariant, the layering, the
single-source-of-truth table, the decisions that look like bugs. Anthropic's target is 200 lines;
the honest interim goal is under 400, with 200 as the direction of travel. Three destinations, each
chosen because it loads lazily:

1. `## Running it` and `## Verification` become `docs/RUNNING.md`, referenced by one line. Most
   should cease to exist rather than move — a 12-line fenced invocation a `make` target can name
   becomes that target, cited by name.
2. Area conventions move to a `CLAUDE.md` beside the code (`src/kernel/`, `src/wm/`, `scripts/`),
   loading on demand when a file there is touched.
3. Conditional rules move to `.claude/rules/` with `paths:` frontmatter.

`@`-imports must not be used for this: imported files load with their importer, so the cost is
unchanged (§1). The split only pays if the destinations load lazily.

**Gate:** a line-count ceiling for `CLAUDE.md` in `check_style_budget.json`, enforced by the
pre-commit hook, set from the measured figure after the split rather than a guess.

**Effort:** one day. **Risk:** moderate. The recipe text encodes hard-won operational knowledge,
such as which process to kill on its own line. That must land in a target or in `docs/RUNNING.md`,
never be dropped.

### Move 4 — Cleave `CONSTRAINTS.md` into a normative list and a chronicle

Split at the subject/time seam already present at line 196.

- `docs/CONSTRAINTS.md` keeps the 451 numbered constraints under the subject headings already
  there, one per row, each naming the research file and the harness that measured it. Numbers are
  never reassigned, because 1,515 citations depend on them.
- `docs/CHRONICLE.md` takes "What M0 measured", "M5's adversarial review" and the rest, explicitly
  non-normative and explicitly exempt from S4.

The 256 uncited constraints are a separate later pass. Some are genuinely normative without needing
a code comment; others are findings filed as constraints because the file was where things got
filed. Triage after the split, and move the second kind to the chronicle rather than deleting them.

**Gate:** two regexes over one file. No numbered row may sit under a time-named heading, and every
`constraint <n>` in a source comment must resolve to a numbered row. The second passes today at
1,515 of 1,515, so it is a regression gate — and it is what makes the split safe to attempt.

**Effort:** two days of careful cutting. **Risk:** highest of the five for losing evidence. Do it as
a pure move with no rewording, verified by a script asserting every original line appears in exactly
one output.

### Move 5 — Bound function length as a gate, file length as a prompt

The evidence splits the rule in two (§1), and so does the code (2.7).

**Functions get the error-level gate**, where the numbers are sourced and the defect is. Set it at
**50 lines**, which is ESLint's shipped default and sits between detekt's 60 and Google's 40 rather
than inventing a figure. This is the only size rule touching `src/bin/`, and it is satisfied there
by `run` delegating to top-level functions in the same file.

The tree can afford it. Counting function definitions across `src/` while excluding control blocks,
145 of 1,771 functions exceed 50 lines, which is 8 percent; at 40 it would be 204 and at 60 it would
be 118, so the threshold is not near a cliff. `src/bin/doom.mjs` holds 27 of the 145 and
`src/bin/files.mjs` 11. Under changed-files gating the existing 145 block nothing — they come due
one at a time, when a function is next edited for another reason.

**Files get a warn-level ceiling of 500**, as a proxy for single responsibility and not as a claim
about defects, which Koru and Hatton rule out (§1). Configure it as d3plus does, with
`skipBlankLines` and `skipComments`: counting comments here would punish the documentation that
makes the kernel readable.

Scope, per zone:

| Zone | File ceiling | Function ceiling |
| --- | --- | --- |
| `src/kernel/`, `src/wm/`, `src/fs/`, `src/libos/`, `src/abi.mjs`, `www/` | 500, warn | 50, error |
| `src/bin/` | exempt — the program contract forbids a second module | 50, error |
| `scripts/` | 500, warn | 50, error |
| `bench/`, `scripts/checks/` | exempt as tests | exempt as tests |

The test exemption cites SonarQube's `"scope": "Main"` (§1). The `src/bin/` exemption is
architectural, not an indulgence, and must carry that reason beside it.

Sequence by difficulty, which the measurements already rank. `src/abi.mjs` first: it splits into
`src/abi/` behind a re-exporting index, but measure spawn cost before and after with an existing
`bench/` probe, because programs resolve `/src/abi.mjs` through the module map and its own imports
must already be loaded. Then `src/kernel/` (11 files, 12,497 lines) and `src/wm/` (5 files, 6,630).
The 13 `src/bin/` files come last and are a `run`-decomposition job, not a splitting job.

**Gate:** the linter in the hook and the workflow, with per-glob overrides for the exempt zones. No
ratchet is needed: the ceiling applies to changed files, so existing overage blocks nothing.

**Effort:** an afternoon for the gate; about a week for the 20 splittable files. The 145 over-length
functions are open-ended and must not be taken as a project — one at a time, as each is next touched
for another reason, is the whole point of gating changed code. **Risk:** low for the gate, moderate
for `abi.mjs` until spawn cost is measured. The one risk worth naming for the 50-line ceiling is
`src/bin/doom.mjs`, which holds 27 of the 145: it transcribes a known renderer, and a reviewer
should expect per-function exemptions there rather than a decomposition that departs from the
original's shape.

### Move 6 — Gate what can be gated, retire what cannot

- **S4 is machine-checkable** in its cheapest form: a heading naming a milestone or a date inside a
  file declared normative. That catches 2.4 outright. Write it.
- **S5 is machine-checkable** against a denylist over reader-facing strings matching
  `/sorry|something went wrong|unexpected error|oops/i`. Narrow, cheap, never falsely fires.
- **S2 is not machine-checkable.** Stop waiting for a linter. It belongs to the reviewing agent in
  §5, or to `docs/STYLE.md`'s existing `## Retired` section — not standing as a rule nothing tests.

**Gate:** each new scanner ships with its `--prove-failure` mutant, as every other gate does.

**Effort:** one day for S4 and S5. **Risk:** low.

### Deferred — re-indexing the harness by subject

Every registered check is named for a milestone, so the harness cannot answer "which checks cover
window geometry" (2.6). Adding a `subjects=(...)` field to `@check` from a fixed vocabulary, and
teaching `affected.py` to read it, would fix that in two or three days and fail cleanly through the
package audit `check.py` already runs.

It is deferred rather than dropped. The benefit is navigation and a sharper changed-files selection,
both real but both smaller than anything in Moves 1 through 5 — and the context argument that would
have justified it is not available, because reorganisation is not a sourced remedy for agent
comprehension (§1). Take it when `affected.py` becomes the thing standing between a commit and a
one-second gate, and not before.

---

## 5. Two agent roles, and the contract between them

The proposed split is sound and matches what the repository already does badly in one pass. Making
it work depends less on the prompts than on what each role is forbidden to do.

**The architect** closes a milestone: the feature, its check, its negative control, its man page. It
owns functional correctness, already governed by the registry. It may add prose.

**The maintainer** owns no feature. It runs on a schedule, not a request, and its entire output is
diffs that change no behaviour: wrapping a line, deleting a paragraph that narrates history, moving
a constraint under its subject, lowering a ceiling the tree has already fallen below. It may not add
a rule, may not raise a ceiling, and may not touch `src/kernel/`.

Three constraints separate this from theatre:

1. **The maintainer must not be able to raise a ceiling.** Every failure in 2.2 came from a ceiling
   rising. Given the ability, it will re-baseline the budget, because that is the shortest path to
   green. The budget should be writable only downward, asserted against the merge-base — the
   mechanism `docs/PRACTICES.md` P17 already describes for audits.
2. **The maintainer gets the artifact and the criteria, never the architect's reasoning.** This is
   `~/.claude/rules/adversarial-review.md` applied to style: an agent handed a conclusion returns it
   confirmed.
3. **Neither role may add a rule.** The corpus is 14,436 sentences and its normative file grew 59
   percent in 99 commits. A new constraint is a human act.

Two borrowed mechanisms make unattended running safe (§1). **A filter, as in TestGen-LLM:** every
maintainer diff must show measurable improvement against a counter that already exists — a violation
count that fell, a line count that fell. A diff moving no counter is discarded unreviewed, which is
what separates the role from "tidy things up", a task with no stopping condition. **A pattern-based
approver, as in Rosie:** the expected shape of a maintenance change is auto-approved on its pattern
and only anomalies are read. Rosie's preconditions were a monorepo, automated formatting and static
typing; the first holds, the second arrives with Move 2, and the third fails for JavaScript — which
argues for keeping the maintainer off `src/` semantics and on prose, formatting and counters, where
its edits cannot change behaviour.

Scoped that way it resembles the narrow case that works: dependency bots, bounded in change class
and verified by somebody else's suite. A maintainer told to "reduce a counter the linter already
computes, change no behaviour, prove it by the suite" is that shape. One told to "improve code
quality" is not, has no published prior art, and should not be built.

---

## 6. What this recommends against

**Do not split the repository.** The modularity being reached for is already present (§3): the
layering is clean and enforced by construction. Splitting `src/kernel`, `src/wm` and `src/bin` apart
would introduce version skew across `src/abi.mjs` — the file whose entire purpose is that both sides
agree on every integer — converting a compile-time boundary into a release-coordination problem.
Google's one-version rule exists to prevent that, and Fowler's premium sets the bar at a system too
complex to manage whole (§1); neither condition is met, and no measured evidence favouring a split
at any team size was found. The single-source-of-truth tenet argues against it, not for it. If the
layering ever needs enforcing beyond convention, `dependency-cruiser` turns the import graph
measured in §3 from an observation into a gate, at the cost of the npm footprint Move 2 flags
(<https://github.com/sverweij/dependency-cruiser>).

**Do not pay down the 13,659 S3 violations by hand.** They span 461 files and the ten worst account
for only 30 percent, led by `scripts/check.py` (1,145), `src/bin/editor.mjs` (567) and
`src/bin/files.mjs` (541). That distribution rules out the comfortable explanation: this is not
concentrated in the few files that must quote the rule to state it. Emphatic capitals are the house
dialect, used deliberately and everywhere. A rule broken 13,659 times across 461 files is not a
backlog but a rule the tree has rejected, and leaving a ceiling attached converts that disagreement
into a number nobody can move.

Move 2 settles this without a vote. Adopting `Microsoft.Uppercase` means adopting someone else's
judgement about what the rule is, and then living with its verdict on changed files only. Existing
capitals stay until the file is next touched for another reason, which is what "clean as you code"
means and is why it needs no ratchet. If the first Vale run disagrees with 13,659, the disagreement
is information about which definition was right, not a migration to reconcile. S3 is marked
`FIXABLE` at `check_style.py:696` with a `propose`/`apply_edits` path already written, so a
tree-wide sweep remains available if the diff is ever wanted — but it should be a deliberate,
separate commit, never a condition of getting the gate running. What must not continue is the third
option, where the count is carried forward and re-baselined at each merge.

**Do not reformat `src/` while changing nothing else.** It passes its gates, the boundaries are
clean, and a whitespace pass over 68,253 lines would bury every move above in diff noise.

---

## 7. How this will be known to have worked

| Signal | Now | Target |
| --- | --- | --- |
| Static gates on a clean clone of mainline | exit 1, four counters over | exit 0 |
| Gate runs without being asked | never | every commit and every push |
| Gate latency on a one-file commit | 6.95s, cannot be scoped | under 1s on staged files |
| Bespoke harness lines | 21,963 in `scripts/` | falls with every standard tool adopted |
| `CLAUDE.md` | 1,635 lines, 43 percent recipes | under 400, no recipes |
| `docs/CONSTRAINTS.md` | 7,362 lines, 97 percent chronicle | under 1,000, no time-named headings |
| Style rules with a scanner | 4 of 7 | 6 of 7, S2 retired or delegated |
| Splittable files over 500 lines | 20 files, 26,392 lines | 0 |
| Functions over 50 lines in `src/` | 145 of 1,771, longest 3,722 | falls with every file touched |
| Ceilings raised by a merge | 3 recorded | 0, or the ratchet replaced outright |

The first three rows are the ones that matter. A bar that runs without being asked is the only kind
that survives the next merge, and a bar slower than a commit will be switched off by whoever is in a
hurry — which is the same person, on a worse day.
