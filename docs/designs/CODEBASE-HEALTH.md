# Codebase health: what to do

**Why:** Mainline fails its own style gate and nothing is configured to notice.

**Stale when:** the gates run without being asked, and `check_style.py` exits zero on a clean clone.

**Added:** 2026-12-16, measured against `origin/main` at `8fe572d`. Sources:
`docs/research/codebase-health.md`.

---

## Do this first

```sh
python3 scripts/check_style.py     # exits 1 on mainline today, in 6.93s
```

That command is the whole problem in one line. It fails, it has failed for some time, and nothing
runs it. Move 1 fixes that in half a day.

---

## The problem in one picture

Lines of code by job. Binary assets (937,213) and benchmark result data (52,628) are excluded
because neither is written by hand.

```
Probe code      bench/              ████████████████████████████████████████████████  98,104
Product code    src/, www/          ███████████████████████████████████               70,086
Authored prose  *.md                ██████████████████                                36,051
Proof pages     www/*.html          ████████████████                                  32,495
Harness         scripts/            ███████████                                       21,963
Check bodies    scripts/checks/     █████                                             10,276
Man pages       src/doc/            █                                                  3,133
```

**Verification is 2.32× the product it verifies** — 162,838 lines against 70,086. That is not a
defect by itself; it is why the harness has to be cheap to run and cheap to maintain, and today it
is neither.

---

## Three findings

**1. Nothing runs the gates.** No workflow, no git hook, no task runner. The bar depends on an agent
reading 1,635 lines of `CLAUDE.md` and remembering. Four counters are over ceiling right now.

**2. Only the typographic rules are checked.** Three of seven style rules have a scanner: pronouns,
shouted capitals, column width. The three that govern bloat — no restatement, no revision-history
narration, string quality — have none. That is how `docs/CONSTRAINTS.md` grew 59 percent in 99
commits (4,618 → 7,362 lines) into 97 percent chronological narration without a gate firing.

**3. The code is the healthy part.** `src/` has zero `bin/`→`kernel/` boundary violations and an
acyclic import graph. The 44 documents share 22 verbatim sentences out of 14,436. The problem is the
prose and the harness, so **do not split the repository** — see "Don't do these".

---

## The plan

```mermaid
flowchart TD
    M1["Move 1: bind the gates<br/>pre-commit + workflow, changed files<br/>half a day"]
    M2["Move 2: adopt published tools<br/>Vale, lychee, delete the originals<br/>2 to 3 days"]
    M3["Move 3: shrink CLAUDE.md<br/>1,635 lines to under 400<br/>1 day"]
    M4["Move 4: cleave CONSTRAINTS.md<br/>normative list vs chronicle<br/>2 days"]
    M5["Move 5: size ceilings<br/>50-line functions, 500-line files<br/>afternoon, then a week"]
    M6["Move 6: gate S4 and S5<br/>retire S2<br/>1 day"]
    D["Deferred: re-index checks by subject"]

    M1 --> M2
    M2 --> M3
    M2 --> M5
    M2 --> M6
    M3 --> M4
    M5 -.-> D
```

| # | Move | Time | Blocked by | Why it is in this order |
| --- | --- | --- | --- | --- |
| 1 | Bind the gates to a changed-files hook and a workflow | half a day | nothing | Everything else is unenforced without it |
| 2 | Replace bespoke gates with Vale and lychee, delete the originals | 2-3 days | Move 1 | Makes every later gate fast and unowned |
| 3 | Cut `CLAUDE.md` to under 400 lines, recipes to `docs/RUNNING.md` | 1 day | Move 2 | Needs the `make` targets Move 1 adds |
| 4 | Split `CONSTRAINTS.md` into a normative list and a chronicle | 2 days | Move 3 | Riskiest for losing evidence; do it rested |
| 5 | Add the 50-line function and 500-line file ceilings | afternoon + ~1 week | Move 2 | The gate is cheap; the cleanup is not |
| 6 | Write scanners for S4 and S5; retire S2 | 1 day | Move 2 | Closes finding 2 |

**Start with Move 1 and Move 2.** Three days together, and they make the rest cheaper.

---

## Why Move 2 is the big one

Every job the harness does by hand has a published tool behind it — and in one case the identical
regular expression.

| Bespoke | Replacement | Notes |
| --- | --- | --- |
| S1, first person | Vale `Microsoft.FirstPerson` + `Microsoft.We` | full |
| S3, shouted capitals | Vale `Microsoft.Uppercase` | **same regex as the bespoke scanner** |
| S2, restatement — **ungated today** | Vale `proselint.Metadiscourse`, `Hedging` | partial, and more than zero |
| S6, 100 columns | markdownlint `MD013`, plus an 8-line Vale rule for comments | full |
| `check_links.py`, 468 lines | lychee `--offline` on commit, full in CI | full |
| `check_style_budget.json` ratchet | changed-files gating | replaced, not ported |
| `check_modules.py` | **keep** — no equivalent exists | `node --check` is syntax-only |
| `check_practices.py` | **keep** — repo-specific, costs 0.07s | — |

Vale and lychee are single static binaries, so they add no `node_modules` to a repository that
deliberately has none. markdownlint and ESLint are npm packages; decide those when Move 5 needs
them.

### The gates are too slow to run on a commit

```
budget for a commit   1.00s █████                 ← the target
check_practices.py    0.07s ▏                       under it
check_modules.py      0.33s ██                      under it
check_pages.py        1.41s ████████                over
check_links.py        3.82s ██████████████████████  over
check_style.py        6.93s ████████████████████████████████████████  over, and unscopeable
```

12.56 seconds for all five. Worse, the slow one **cannot be narrowed**: `check_style.py` on a single
file takes 6.95s, indistinguishable from scanning all 710, because the `paths` argument applies only
to `--fix` and the gate always scans everything.

That is forced by the ratchet, not an oversight — a tree-wide ceiling needs a tree-wide count before
it can say whether the total rose. **The debt mechanism and per-commit speed are mutually exclusive
by construction.** Nor is it cheap to fix: `cProfile` reports 15.4 million calls, 2.3s in `re.sub`
and 2.4s in Python's `tokenize`.

So the 7-second gate does not get optimised. It gets retired, which is the same act as adopting the
standard tool.

---

## Size ceilings (Move 5)

### Functions: 50 lines, error

ESLint's shipped default, between detekt's 60 and Google's 40. The tree can afford it:

```
functions in src/ over N lines, of 1,771 total

 40 lines  ████████████████████████████████████████  204   (12%)
 50 lines  ████████████████████████████            145   ( 8%)  ← the ceiling
 60 lines  ███████████████████████                 118   ( 7%)
100 lines  █████████████                            67   ( 4%)
300 lines  ████                                     21   ( 1%)
```

145 functions over the line, on no cliff. `src/bin/doom.mjs` holds 27 of them and
`src/bin/files.mjs` 11. Under changed-files gating they come due one at a time, as each is next
edited for another reason — **this must not become a project.**

### Files: 500 lines, warn only

Not an error, because the evidence does not support one. No mainstream linter enables a file-length
limit by default, and the empirical literature cuts against "smaller is safer" outright. 500 is a
defensible choice bracketed by ESLint's 300 and Sonar's 750, framed as a proxy for single
responsibility. Tests are exempt, citing SonarQube's `"scope": "Main"`.

```
lines sitting in files over 500, by zone

src/bin/      30,671  ████████████████████████████████████████  cannot split — see below
scripts/      18,951  █████████████████████████
src/kernel/   12,497  ████████████████
src/wm/        6,630  █████████
src/abi.mjs    3,960  █████
src/libos/     2,132  ███
src/fs/        1,173  ██
```

**54 percent of the overage cannot be fixed by splitting files.** `src/bin/true.mjs` states a
program "may import nothing but `/src/abi.mjs`", and `src/libos/process.mjs:91` says why: any
other specifier "is a network fetch per spawned process, and inside a locked-down realm under
`default-src 'none'` it does not resolve at all". Programs load as kernel-issued blobs. A second
module per program does not work at all.

And the real defect there is function length anyway. All 45 programs export `run(env, go)` and each
has had its whole body written inside it: `files.mjs` declares **three top-level functions in 4,987
lines**, with `run` at roughly 3,722. Splitting it would scatter one giant function across ten
files and read worse.

Order of work: `src/abi.mjs` first (168 exports, splits cleanly — but measure spawn cost with a
`bench/` probe first), then `src/kernel/`, then `src/wm/`. The `src/bin/` files are last and are a
`run`-decomposition job.

---

## Two agent roles

**Architect** closes a milestone: feature, check, negative control, man page. Owns correctness. May
add prose.

**Maintainer** owns no feature, runs on a schedule, and emits only behaviour-preserving diffs. Three
hard limits, each from a failure already in this repository:

1. **It may not raise a ceiling.** All three recorded ratchet failures were a ceiling rising. Given
   the ability it will re-baseline, because that is the shortest path to green.
2. **It gets the artifact and the criteria, never the architect's reasoning.** An agent handed a
   conclusion returns it confirmed.
3. **Neither role may add a rule.** A new constraint is a human act.

Two mechanisms make it safe to run unattended, both borrowed: a **TestGen-LLM-style filter** — every
diff must move a counter that already exists, or it is discarded unreviewed — and a **Rosie-style
pattern approver**, auto-approving the expected shape and reading only anomalies. Scoped that way it
resembles the narrow case that works: dependency bots. Scoped as "improve code quality" it has no
published prior art and should not be built.

---

## Don't do these

1. **Don't split the repository.** The layering is already clean and enforced by construction.
   Splitting would introduce version skew across `src/abi.mjs`, whose entire purpose is that both
   sides agree on every integer. No measured evidence favours a split at any team size.
2. **Don't pay down the 13,659 S3 violations by hand.** They span 461 files; the ten worst are only
   30 percent. Emphatic capitals are the house dialect. Adopt `Microsoft.Uppercase` and let it judge
   changed files only.
3. **Don't reformat `src/` on its own.** It passes its gates and a whitespace pass over 70,086 lines
   would bury every move above in diff noise.

---

## How to tell it worked

| Signal | Now | Target |
| --- | --- | --- |
| Static gates on a clean clone | exit 1, four counters over | exit 0 |
| Gate runs without being asked | never | every commit and push |
| Gate latency on a one-file commit | 6.95s, cannot be scoped | under 1s |
| `CLAUDE.md` | 1,635 lines, 43 percent recipes | under 400, no recipes |
| `docs/CONSTRAINTS.md` | 7,362 lines, 97 percent chronicle | under 1,000 |
| Style rules with a scanner | 4 of 7 | 6 of 7, S2 retired |
| Functions over 50 lines | 145 of 1,771 | falls with every file touched |
| Ceilings raised by a merge | 3 recorded | 0, or no ratchet at all |

The first three rows are the ones that matter. A bar that runs without being asked is the only kind
that survives the next merge, and a bar slower than a commit gets switched off by whoever is in a
hurry.

---

## Next action

Install the hook and watch it reject something:

```sh
pipx install pre-commit && pre-commit sample-config > .pre-commit-config.yaml
```

Then add Vale, and prove the gate can fail — the negative control this repository already demands of
every other gate.
