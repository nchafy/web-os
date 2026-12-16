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

Five moves follow in §4. The first — bind the gates to a hook and a workflow — is half a day and
outranks the other four combined.

---

## 1. What the literature says

Of the three things this repository wants a number for — agent context size, when to split a repo,
and maximum file length — only the first has a published figure, and it is a vendor recommendation
rather than a measured threshold. What the literature does supply is an enforcement mechanism and a
governance model for a maintenance agent.

### Agent context files

- The one sourced ceiling: "target under 200 lines per CLAUDE.md file. Longer files consume more
  context and reduce adherence" (<https://code.claude.com/docs/en/memory>). This repository's is
  1,635 lines, eight times that.
- The same page closes the obvious escape: imports "help you organize a long file but don't reduce
  its context cost, because imported files load together with the CLAUDE.md that imports them".
  Splitting with `@`-imports changes nothing.
- Two mechanisms do, because both load lazily: subdirectory files load on demand when a file there
  is touched, and path-scoped rules in `.claude/rules/` with `paths:` globs load only on a match
  (<https://code.claude.com/docs/en/memory#path-specific-rules>).
- Anthropic names this failure in general terms — a single root file "tends to either grow to cover
  every subsystem's conventions, costing context on instructions unrelated to the current task, or
  stay too generic to be useful" — and recommends universal rules at the root, area conventions
  beside the code (<https://code.claude.com/docs/en/large-codebases>).
- The convention is `AGENTS.md`, stewarded under the Linux Foundation: no size limit, but nesting is
  the answer and the nearest file wins. The main OpenAI repository carries 88 (<https://agents.md/>).
- Degradation with length is measured, not folklore: 18 models over 194,480 calls degraded with
  input length in every experiment, with roughly 300-token prompts beating the same task posed over
  roughly 113,000 (<https://www.trychroma.com/research/context-rot>). Liu et al. add that
  mid-context information is used far less well than information at either end
  (<https://arxiv.org/abs/2307.03172>).
- **The result that cuts against this document**, recorded rather than buried: shuffled haystacks
  outperformed logically ordered ones in all 18 models. Reorganising a long file by subject is not a
  sourced remedy for agent comprehension. Shrinking it is. Move 4 therefore claims only a tooling
  benefit.

### Enforcement, not instruction

- Context files "aren't enforced configuration. To block an action regardless of what Claude
  decides, use a PreToolUse hook instead" (<https://code.claude.com/docs/en/memory>). Hooks give
  "deterministic control: certain actions always happen rather than relying on the LLM to choose to
  run them" (<https://code.claude.com/docs/en/hooks-guide>). A rule in prose is a request; a rule in
  a hook is a gate. That is the whole of finding 2.1.
- `pre-commit` pins hooks by `rev` and advises running the identical set in continuous integration
  (<https://pre-commit.com/>). Aider runs lint and test after each edit and feeds a non-zero exit
  back to the model to fix — the closest published analogue to an agent held to a bar by its own
  harness (<https://aider.chat/docs/usage/lint-test.html>). Danger automates the review chores
  linters miss (<https://danger.systems/js/>).
- The framing concept is the fitness function: "an objective test that measures how close an
  architecture is to a specific architectural aim", run continuously rather than audited
  (<https://www.thoughtworks.com/insights/articles/fitness-function-driven-development>).
- On decay: across 211 million changed lines from 2020 to 2024, refactoring's share fell from 25
  percent to under 10 while copy-pasted lines rose from 8.3 to 12.3 percent
  (<https://www.gitclear.com/ai_assistant_code_quality_2025_research>). The caveat belongs beside
  the headline — a time trend over a period when adoption rose, not a controlled comparison, with
  the methodology behind a form. It supports gating duplication; it does not prove agents cause it.

### Splitting the repository

- No measured study of when splitting helps or hurts was found, at any team size. Every source is a
  position paper or an experience report, and they point one way for a project this size.
- Fowler is most direct: splitting "adds a premium to a project's cost and risk", and should not be
  considered "unless you have a system that's too complex to manage as a monolith"
  (<https://martinfowler.com/bliki/MicroservicePremium.html>). Google's one-version rule exists to
  prevent the version skew a split introduces
  (<https://abseil.io/resources/swe-book/html/ch16.html>). Dan Luu's survey is the honest summary:
  "Monorepos aren't strictly superior to manyrepos. They're not strictly worse, either"
  (<https://danluu.com/monorepo/>). Material arguing otherwise deserves a source check;
  monorepo.tools is published by Nx and lists no monorepo disadvantages at all
  (<https://monorepo.tools/>).
- The tooling answer is modularity enforced inside one repository: Nx fails lint when a declared
  dependency constraint is crossed (<https://nx.dev/features/enforce-module-boundaries>),
  `eslint-plugin-boundaries` lints element types against policies
  (<https://github.com/javierbrea/eslint-plugin-boundaries>), `dependency-cruiser` validates
  dependency rules including cycles and orphans (<https://github.com/sverweij/dependency-cruiser>),
  and ArchUnit expresses layering as ordinary unit tests (<https://www.archunit.org/>). All four buy
  the guarantee a split is being asked for, without the skew.

### A maintenance agent, and its governance

- The best-documented prior art for a maintainer distinct from a feature author is Google's Rosie,
  and it predates language models. It shards a large change by project and ownership, then runs each
  shard through an independent test, mail and submit pipeline. Changes needing more than 500 edits
  are better done with generation tooling; 10 to 20 percent of a project's changes are often
  generated this way; the `scoped_ptr` migration touched more than 500,000 references at a peak of
  700 changes and 15,000 files per day (<https://abseil.io/resources/swe-book/html/ch22.html>).
- The governance is the transferable part: an authorization document, and a global approver using
  pattern-based tooling to auto-approve the expected shape while inspecting only anomalies. Stated
  preconditions are a monorepo, automated formatting and static typing.
- Meta's TestGen-LLM contributes the other half — a filter in which every generated artifact must
  demonstrate measurable improvement over what it replaces before being recommended, yielding 73
  percent acceptance (<https://arxiv.org/abs/2402.09171>).
- Dependency bots are the narrow case that works in the wild, and the measured literature is
  academic: Rombaut et al. analysed 579,206 Dependabot pull requests
  (<https://arxiv.org/abs/2403.09012>).
- **No published prior art was found for the architect-against-maintainer split specifically.** An
  arXiv search over language-model refactoring returned benchmarks, replications and a systematic
  review, but no deployed continuous repository-wide maintenance agent. Section 5 is a design
  argument on Rosie's governance and TestGen-LLM's filter, not a citation.
- Two results temper the expected benefit. METR's randomised trial of 16 experienced maintainers on
  246 real issues in large mature repositories found they took 19 percent longer with early-2025
  tooling while believing they were 20 percent faster; the authors note the small sample, and a
  February 2026 follow-up exists and was not read
  (<https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/>). DORA's 2025 position
  is that agents amplify, "magnifying an organization's existing strengths and weaknesses", with the
  largest returns from the surrounding system rather than the tool
  (<https://dora.dev/research/2025/dora-report/>). Both argue gates first, agents second.

### File size

No defensible published maximum exists, for a human or a model. Google's C++ guide places "no hard
limit on functions length", suggesting only that a function past roughly 40 lines prompts a question
(<https://google.github.io/styleguide/cppguide.html>). The Linux kernel asks that a function "fit on
one or two screenfuls" and gives no file-length guidance at all
(<https://www.kernel.org/doc/html/latest/process/coding-style.html>). The academic result concerns
size as a confound rather than a threshold (<https://doi.org/10.1109/32.935855>), implying raw size
is a weak quality signal because larger artifacts hold more code. Nothing was found measuring model
comprehension against source file length, so extending context-rot results to "a 15,000-line file is
too large for an agent" is reasoning by analogy. Finding 2.7 accordingly carries no gate.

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
over records the debt rather than constraining it. The mechanism is sound; the discipline failed,
and it failed silently because of 2.1.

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

### 2.7 Twenty-three source files exceed 1,000 lines

Led by `src/bin/doom.mjs` at 8,751, `src/bin/files.mjs` at 4,987, `src/bin/editor.mjs` at 3,630. For
`doom.mjs` the size has a defence: it transcribes a known renderer, and splitting would scatter a
BSP descent across files that only make sense together. For the other two no defence is recorded.
Per §1 this carries no gate, because no published number supports one.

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
preference.

### Move 1 — Bind the gates to something that is not memory

The highest-value change here, and the smallest.

1. Add a `Makefile` with `check-style`, `check-fast`, `check-full` and `fix-style`, each wrapping
   what `CLAUDE.md` currently spells out in prose.
2. Add `.githooks/pre-commit` running the static gates over changed files via `affected.py`, with
   `git config core.hooksPath .githooks` as a documented one-line setup step.
3. Add a workflow running the five static gates on push. They need no browser and finish in
   seconds; browser-driven checks stay manual.

**Gate:** a commit introducing a first-person sentence is rejected locally, and the same commit
pushed turns the workflow red. Prove it by committing one deliberately.

**Effort:** half a day. **Risk:** low, reversible by deleting three files.

### Move 2 — Move the recipes out of the agent's context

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

### Move 3 — Cleave `CONSTRAINTS.md` into a normative list and a chronicle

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

### Move 4 — Re-index the harness by subject

A rename plus a second index, not a rewrite. The justification is tooling and navigation, and
deliberately not agent comprehension: Chroma's shuffled-haystack result (§1) means reorganisation
cannot be sold as a context remedy. What a subject index buys is a question the harness currently
cannot ask at all, and a sharper input to `affected.py`.

1. Add `subjects=(...)` to `@check`, from a fixed vocabulary: `kernel`, `fs`, `wm`, `shell`,
   `surface`, `boot`, `deploy`, `touch`, `text`.
2. Populate it for all 38 checks. The milestone field stays; `MILESTONES.md` legitimately indexes by
   it.
3. Teach `affected.py` `--subject wm`, and rename `scripts/checks/mNN.py` to its subject where one
   dominates, extending the convention 24 `bench/` directories already use.

**Gate:** `check.py`'s package audit extends naturally — a check with no subject, or one outside the
vocabulary, fails. Same mechanism, one more field.

**Effort:** two to three days. **Risk:** low; additive, and the milestone index keeps working.

### Move 5 — Gate what can be gated, retire what cannot

- **S4 is machine-checkable** in its cheapest form: a heading naming a milestone or a date inside a
  file declared normative. That catches 2.4 outright. Write it.
- **S5 is machine-checkable** against a denylist over reader-facing strings matching
  `/sorry|something went wrong|unexpected error|oops/i`. Narrow, cheap, never falsely fires.
- **S2 is not machine-checkable.** Stop waiting for a linter. It belongs to the reviewing agent in
  §5, or to `docs/STYLE.md`'s existing `## Retired` section — not standing as a rule nothing tests.

**Gate:** each new scanner ships with its `--prove-failure` mutant, as every other gate does.

**Effort:** one day for S4 and S5. **Risk:** low.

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

Two borrowed mechanisms make unattended running safe, both from §1. **A filter, as in
TestGen-LLM:** every maintainer diff must show measurable improvement against a counter that already
exists before being offered — an S-rule count that fell, a line count that fell, a ceiling that can
now be lowered. A diff moving no counter is discarded unreviewed. This is what separates the role
from "tidy things up", which has no stopping condition. **A pattern-based approver, as in Rosie:**
the expected shape of a maintenance change is auto-approved on the pattern, and only anomalies are
read. Rosie's preconditions were a monorepo, automated formatting and static typing. The first
holds, the second is what `check_style.py --fix` already is, and the third does not hold for
JavaScript — which is the argument for keeping the maintainer away from `src/` semantics and on
prose, formatting and counters, where its edits cannot change behaviour.

Scoped that way the role resembles the narrow case that demonstrably works: dependency bots, bounded
in change class and verified by somebody else's suite. A maintainer scoped to "reduce a counter
`check_style.py` already computes, change no behaviour, prove it by the suite" is that shape. One
scoped to "improve code quality" is not, has no published prior art, and should not be built.

---

## 6. What this recommends against

**Do not split the repository.** The modularity being reached for is already present (§3): the
layering is clean and enforced by construction. Splitting `src/kernel`, `src/wm` and `src/bin` apart
would introduce version skew across `src/abi.mjs` — the file whose entire purpose is that both sides
agree on every integer — converting a compile-time boundary into a release-coordination problem.
Google's one-version rule exists to prevent exactly that, and Fowler's premium sets the bar for
paying it at a system too complex to manage whole (§1). Neither condition is met, and no measured
evidence favouring a split at any team size was found. The single-source-of-truth tenet argues
against the split, not for it. If the layering ever needs enforcing beyond convention,
`dependency-cruiser` in the hook and the workflow costs a day and converts the clean import graph
measured in §3 from an observation into a gate.

**Do not pay down the 13,659 S3 violations by hand.** They span 461 files and the ten worst account
for only 30 percent, led by `scripts/check.py` (1,145), `src/bin/editor.mjs` (567) and
`src/bin/files.mjs` (541). That distribution rules out the comfortable explanation: this is not
concentrated in the few files that must quote the rule to state it. Emphatic capitals are the house
dialect, used deliberately and everywhere. A rule broken 13,659 times across 461 files is not a
backlog but a rule the tree has rejected, and leaving a ceiling attached converts that disagreement
into a number nobody can move. S3 is marked `FIXABLE` at `check_style.py:696` with a
`propose`/`apply_edits` path already written, so there are two honest options: run the fixer
tree-wide and accept the diff, or narrow S3 to where emphasis actually misleads — reader-facing
strings and headings — and retire it elsewhere. Pick one. What must not continue is the third
option, where the count is carried forward and re-baselined at each merge.

**Do not reformat `src/` while changing nothing else.** It passes its gates, the boundaries are
clean, and a whitespace pass over 68,253 lines would bury every move above in diff noise.

---

## 7. How this will be known to have worked

| Signal | Now | Target |
| --- | --- | --- |
| `check_style.py` on a clean clone of mainline | exit 1, four counters over | exit 0 |
| Gate runs without being asked | never | every commit and every push |
| `CLAUDE.md` | 1,635 lines, 43 percent recipes | under 400, no recipes |
| `docs/CONSTRAINTS.md` | 7,362 lines, 97 percent chronicle | under 1,000, no time-named headings |
| Style rules with a scanner | 4 of 7 | 6 of 7, S2 retired or delegated |
| Checks answering "what covers this subject" | 0 of 38 | 38 of 38 |
| Ceilings raised by a merge | 3 recorded | 0, asserted against the merge-base |

The first two rows are the ones that matter. The rest follow from them, because a bar that runs
without being asked is the only kind that survives the next merge.
