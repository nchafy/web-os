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

