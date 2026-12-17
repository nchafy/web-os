# Codebase health: the published evidence

Cited evidence behind `docs/designs/CODEBASE-HEALTH.md`. Collected 2026-12-16. Every claim carries
its source at the point it is made; a claim that could not be sourced says so.

Two questions dominate and neither has a measured answer: how large an agent context file may be,
and how long a source file may be. What the literature does supply is an enforcement mechanism, a
debt-carrying convention, and a governance model for a maintenance agent.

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
  sourced remedy for agent comprehension. Shrinking it is. Move 4 reorganises `CONSTRAINTS.md`, and
  claims only a human-navigation benefit for doing so; the context argument rests on Move 3, which
  shrinks what loads.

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
- **Carrying debt has a published shape, and it is not a global counter.** SonarSource's "Clean as
  You Code" focuses "quality efforts exclusively on new and changed code", enabling improvement
  "without large-scale legacy refactoring"; the built-in Sonar way quality gate "defines conditions
  applying to new code only" (<https://www.sonarsource.com/blog/clean-as-you-code/>,
  <https://docs.sonarsource.com/sonarqube-server/latest/core-concepts/clean-as-you-code/introduction/>).
- Where a rule cannot be scoped to changed files, every shipped baseline keys on file and rule, not
  on a total. ESLint's bulk suppressions (v9.24.0) record a per-file, per-rule count in
  `eslint-suppressions.json` and fail when "There are suppressions left that do not occur anymore"
  (<https://raw.githubusercontent.com/eslint/eslint/main/docs/src/use/suppressions.md>); detekt's
  baseline keys per finding (<https://detekt.dev/docs/introduction/baseline/>); PHPStan's keys on
  message, count and path, calls itself "a necessary evil", warns against regenerating "to silence
  new errors", and states that "The life goal of a baseline file is to not exist"
  (<https://phpstan.org/user-guide/baseline>). That design exists so a stale entry can be named. A
  single total cannot distinguish "fixed one in A" from "added one in B", which is finding 2.2.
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

### File and function size

The two are not equally supported, and the gap decides the rule in Move 5.

**Function length is well sourced and enforced by default nearly everywhere.** ESLint's
`max-lines-per-function` is 50 (<https://eslint.org/docs/latest/rules/max-lines-per-function>),
detekt's `LongMethod` 60 and active, golangci-lint's `funlen` 60
(<https://golangci-lint.run/docs/linters/configuration/>), SonarQube's S138 75, Checkstyle's
`MethodLength` 150, Clippy's `too_many_lines` 100, RuboCop's `Metrics/MethodLength` 10 and on
(<https://raw.githubusercontent.com/rubocop/rubocop/master/config/default.yml>). Google adds the soft
form — past "about 40 lines, think about whether it can be broken up"
(<https://google.github.io/styleguide/cppguide.html>) — and the Linux kernel asks that a function
"fit on one or two screenfuls"
(<https://www.kernel.org/doc/html/latest/process/coding-style.html>).

**File length is barely supported.** No mainstream linter enables a file-length limit by default:
ESLint's `max-lines` is 300 but ships off (<https://eslint.org/docs/latest/rules/max-lines>),
SonarQube's S104 is 750 and absent from the Sonar way profile, Checkstyle's `FileLength` is 2000 and
PMD's 1000 is deprecated (<https://checkstyle.sourceforge.io/checks/sizes/filelength.html>). Only
pylint's `max-module-lines` at 1000 is both set and on. Google's C++, Python, Java, TypeScript and
Swift guides, Airbnb, Chromium, Mozilla and the kernel name no number at all. The nearest published
figure is Angular's retired Style 01-01, "Consider limiting files to 400 lines of code"
(<https://raw.githubusercontent.com/angular/angular/17.3.x/aio/content/guide/styleguide.md>), which
current Angular replaced with "Prefer focusing source files on a single concept"
(<https://angular.dev/style-guide>).

**500 is a choice, not a citation** — no guide's and no linter's default, though it sits inside the
published 300-to-750 range and has precedent: d3plus sets
`"max-lines": ["error", {max: 500, skipBlankLines: true, skipComments: true}]`
(<https://github.com/d3plus/d3plus/blob/3d8b6f3cab1f0cee5bab7a5a8e2ee4f0698941fd/eslint.config.js#L52>).
Those options matter — counting comments would punish documentation. Cutting the other way, popular
shared configs decline to set it at all, and RuboCop's own `default.yml` annotates its length cops
as "rejected by a third of projects".

**The empirical literature does not support "smaller is safer", and partly contradicts it.** Size
confounds the validity of metrics as defect predictors (<https://doi.org/10.1109/32.935855>); Koru
et al. report "smaller modules will be proportionally more defect-prone compared to larger ones"
(<https://doi.org/10.1007/s10664-008-9080-x>); Hatton found medium-sized components proportionately
more reliable than small or large (<https://doi.org/10.1109/52.582978>). No study was found linking a
file-line threshold to comprehension time or review quality.

Hence Move 5's shape: gate **function** length, where the numbers are sourced and where the defect
actually is (2.7); make the 500-line **file** ceiling a warn-level proxy for single responsibility,
bracketed rather than claimed as evidence-based; exempt tests, citing SonarQube's size rules which
carry `"scope": "Main"` so the exemption is a property of the rule
(<https://raw.githubusercontent.com/SonarSource/sonar-java/master/sonar-java-plugin/src/main/resources/org/sonar/l10n/java/rules/java/S104.json>).
A ceiling defended as "fewer bugs" would not survive Koru; one defended as "a reader can hold it"
needs no study. The agent-comprehension case is not available and is not used.


---

## What was measured in this repository

Every figure below was taken against `origin/main` at commit `8fe572d` on 16 December 2026. The
plan that acts on them is `docs/designs/CODEBASE-HEALTH.md`.

### What the repository already carries

Seven writing rules in `docs/STYLE.md`, numbered `S1` to `S7`. Twenty-four working practices in
`docs/PRACTICES.md`. 451 numbered constraints in `docs/CONSTRAINTS.md`, cited by number from code
comments. Five static checks in `scripts/`. That is more written-down standard than most projects
of this size carry, so a missing rulebook is not the problem.

### Finding 1: nothing runs the checks

No continuous-integration workflow, no `.pre-commit-config.yaml`, no installed git hook, no
`Makefile`, and nothing committed under `.claude/`. Whether a check runs depends on a person or an
agent reading 1,635 lines of `CLAUDE.md` and remembering to.

Four counts are over their recorded limits on the main branch: `S1` 238 against 225, `S3` 13,659
against 12,528, `S6` 3,255 against 3,105, and the documents-only `S6` 1,759 against 1,751.

### Finding 2: the rules that govern bulk are neither sharp nor checked

Three of the seven rules have a scanner: `S1`, `S3` and `S6`. All three are decidable by a regular
expression. The three that govern bulk have none, and as written a program could not decide them.

`S4` has no scope, which is why it cannot be checked. `MILESTONES.md` carries 41 headings naming a
past milestone and that is the file working correctly. `docs/CONSTRAINTS.md` carries 25 and is
meant to be a numbered rulebook. Dated headings in documents meant to describe the present:
`docs/CONSTRAINTS.md` 25, `docs/ABI.md` 9, `PLAN.md` 7, `docs/DECISIONS.md` 4 — 45 in total.

Retrospective prose is not the signal. `docs/CONSTRAINTS.md` alone carries 304 lines with a phrase
such as "measured" beside a number, which is the citation convention this repository requires. A
checker keying on prose would report the convention as the violation.

`S5` is already satisfied. Of 124 sites in `src/` and `scripts/` that raise an error, zero carry a
contentless message. Seventy are plain string literals with no value substituted, and those are the
good ones — `no PLAYPAL: this WAD cannot be drawn` names what broke and what it costs. A checker
demanding a substituted value would report 70 correct messages as failures.

`S2` is not decidable by any program, because "say a thing once" is a judgement about meaning.

### Finding 3: the boundaries between files hold, the insides do not

Zero imports from the program directories into the kernel. The import graph is acyclic and
one-way. Of 14,436 sentences across 44 documents, 22 are duplicated word for word. That is the
structural half of modularity, and it is the reason not to split the repository.

The other half fails. 33 of the 93 files under `src/` are over 500 lines, holding 83 percent of the
product's 68,253 lines. Lines sitting inside files longer than 500, by directory:

| Directory | Lines | Files | Can splitting reach it |
| --- | --- | --- | --- |
| `src/bin/` | 30,671 | 13 | no — `src/kernel/exec.mjs:42` freezes a program's imports to one entry |
| `scripts/` | 18,951 | 6 | yes |
| `src/kernel/` | 12,497 | 11 | yes |
| `src/wm/` | 6,630 | 5 | yes |
| `src/abi.mjs` | 3,960 | 1 | yes — 168 exports, a catalogue |
| `scripts/checks/` | 2,498 | 3 | yes |
| `src/libos/` | 2,132 | 2 | yes |
| `src/fs/` | 1,173 | 1 | yes |
| `www/` | 1,119 | 1 | yes |

30,671 of 76,014 — two fifths — cannot be reached by splitting files.

File length and function length catch different defects:

| File | Lines | Top-level functions | Functions over 50 lines |
| --- | --- | --- | --- |
| `src/bin/doom.mjs` | 8,751 | 168 | 34 |
| `src/bin/files.mjs` | 4,987 | 3 | 11, one of them at roughly 3,722 lines |
| `src/bin/editor.mjs` | 3,630 | 35 | 10 |
| `src/abi.mjs` | 3,960 | 74 | few |

Functions in `src/` longer than N lines, out of 1,771: 40 lines, 204 (12 percent); 50 lines, 145
(8 percent); 60 lines, 118 (7 percent); 100 lines, 67 (4 percent); 300 lines, 21 (1 percent).

### Hand-written lines, by purpose

Binary game assets (937,213 lines) and recorded benchmark results (52,628) are excluded, because
nobody typed them.

| Purpose | Where | Lines |
| --- | --- | --- |
| Probe code | `bench/` | 98,104 |
| Product code | `src/`, `www/` | 70,086 |
| Written prose | `*.md` | 36,051 |
| Proof pages | `www/*.html` | 32,495 |
| Check programs | `scripts/` | 21,963 |
| Check bodies | `scripts/checks/` | 10,276 |
| Manual pages | `src/doc/` | 3,133 |

The code that tests the product is 2.32 times the size of the product, 162,838 lines against
70,086. That is not wrong on its own. It is the reason the checks have to be cheap to run and
cheap to own.

Proof pages and probes are not dead weight: all 32 `www/m*.html` pages are named by a check in
`scripts/`, and 85 of 86 `bench/` directories are referenced from outside `bench/`. The single
orphan is `bench/browser-lock/`, at 246 lines.

### What the five static checks cost

| Check | Seconds |
| --- | --- |
| `check_practices.py` | 0.07 |
| `check_modules.py` | 0.33 |
| `check_pages.py` | 1.41 |
| `check_links.py` | 3.82 |
| `check_style.py` | 6.93 |

All five total 12.56 seconds. `check_style.py` cannot be narrowed: one file takes 6.95 seconds
against 6.98 for the whole tree, because its path argument only applies in auto-fix mode. Profiling
records 15.4 million function calls, 2.3 seconds in regular-expression replacement and 2.4 seconds
in Python's tokenizer. A limit written as a tree-wide total can only be checked by reading the
whole tree, so carrying debt as one number and checking one commit quickly cannot both be true.

### Prose, classified by tense

| Class | Lines | Share |
| --- | --- | --- |
| Current-state prose | 20,796 | 57 percent |
| Append-only research | 6,405 | 18 percent |
| Candidate designs and reviews | 6,241 | 17 percent |
| Explicitly superseded | 2,331 | 6 percent |
| Handoff note | 564 | 2 percent |

`docs/CONSTRAINTS.md` sits in the first row while being 97 percent chronological. Counting its
7,167 chronological lines where they belong, 62 percent of the prose records the past and 38
percent describes the present. It grew from 4,618 to 7,362 lines across 99 commits, and was touched
in 59 of them — more than any source file.

### Citations, which decide what may be deleted

| File | Lines | Cited by |
| --- | --- | --- |
| `docs/CONSTRAINTS.md` | 7,362 | 1,515 citations naming 195 distinct constraints, across 493 files, none dangling |
| `docs/PLAN-SHELL.md` | 1,467 | 21 files, including `src/kernel/wins.mjs` and four check modules |
| `docs/PRD-SHELL.md` | 864 | 8 files, including `src/bin/editor.mjs` citing `R25` |
| `docs/research/` | 6,405 | 43 citations from `docs/CONSTRAINTS.md` alone |
| Candidate architectures in `docs/designs/` | 3,492 | prose only, 2 to 5 files each |
| `docs/handoff/CONTINUE-HERE.md` | 564 | nothing |
| `bench/browser-lock/` | 246 | nothing |

### Hypotheses that measurement killed

Three plausible-sounding problems do not exist here, and are recorded so nobody re-opens them.

- Copied proof pages. Only 2 percent of eight-line windows recur across three or more
  `www/m*.html` pages.
- Documents repeating each other. 22 verbatim sentences out of 14,436.
- Broken module boundaries. Zero imports from `src/bin/` into `src/kernel/`, and no cycles.
