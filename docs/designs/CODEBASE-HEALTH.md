# Codebase health: what to do

**Why:** The automated style checks fail on the main branch, and nothing is set up to run them.

**Stale when:** the checks run without being asked, and `check_style.py` passes on a fresh clone.

**Added:** 2026-12-16, measured against `origin/main` at commit `8fe572d`. Sources for every
published claim: `docs/research/codebase-health.md`. Unfamiliar word? See **Terms** at the end.

---

## Do this first

```sh
python3 scripts/check_style.py     # fails today, and takes 6.93 seconds
```

That one command is the whole problem. It fails, it has failed for a while, and nothing in the
repository runs it automatically. Move 1 fixes that in half a day.

---

## What this repository already has

Worth stating plainly, because the findings below only make sense against it.

- **Seven writing rules** in `docs/STYLE.md`, numbered `S1` to `S7`. They ban things like writing
  "I" or "we", shouting in capital letters, and lines longer than 100 characters.
- **Twenty-four working practices** in `docs/PRACTICES.md`, numbered `P1` to `P24`.
- **451 numbered constraints** in `docs/CONSTRAINTS.md` — measured facts about what a browser
  permits, which the code cites by number in comments.
- **Five automated checks** in `scripts/`, each a Python program that scans the tree and exits
  non-zero when something is wrong.

That is more written-down standards than most projects this size carry. The problem is not a missing
rulebook.

---

## The problem in one picture

Hand-written lines, grouped by what they are for. Binary game assets (937,213 lines) and recorded
benchmark results (52,628) are left out, because nobody typed them.

```
Probe code      bench/              ████████████████████████████████████████████████  98,104
Product code    src/, www/          ███████████████████████████████████               70,086
Written prose   *.md                ██████████████████                                36,051
Proof pages     www/*.html          ████████████████                                  32,495
Check programs  scripts/            ███████████                                       21,963
Check bodies    scripts/checks/     █████                                             10,276
Manual pages    src/doc/            █                                                  3,133
```

**The code that tests the product is 2.32 times the size of the product** — 162,838 lines against
70,086. That is not wrong on its own. It is the reason the checks have to be cheap to run and cheap
to own, and right now they are neither.

---

## Three findings

**1. Nothing runs the checks.** There is no continuous-integration workflow, no git hook, and no
`Makefile`. Whether the checks run depends on a person or an agent reading 1,635 lines of
`CLAUDE.md` and remembering to. Four counts are over their limits on the main branch right now, and
nothing announced it.

**2. The rules that would prevent bloat are neither sharp enough to check nor checked.** Of the
seven writing rules, three have a program behind them: no "I" or "we" (`S1`), no shouting in
capitals (`S3`), and wrap at 100 characters (`S6`). All three are cosmetic, and a regular
expression can decide each one. The three that govern bulk have no program, and as written a
program could not decide them either:

- `S2` — say a thing once, no restating or padding.
- `S4` — a document describes how things are now, not how they used to be.
- `S5` — an error message names what broke and what would fix it.

Both halves need fixing, in that order: give each rule a test a program can apply, then write the
program. `S4` is the measured case. It has existed, unenforced, through 99 commits, while
`docs/CONSTRAINTS.md` grew 59 percent — from 4,618 to 7,362 lines — until 97 percent of it was a
dated diary of past work. The rule and the thing it forbids sat side by side for three months
because nothing could tell them apart.

**3. The boundaries between files are healthy. The insides are not.** Nothing in the program
directories reaches into the kernel directly, and the imports form a clean one-way graph with no
cycles. Across 44 documents, only 22 sentences out of 14,436 are duplicated word for word. That is
the half of modularity that holds — **so do not split this into several repositories**, see "Don't
do these".

The other half does not hold, and it is the half a person reads. 33 of the 93 files under `src/`
are over 500 lines, and those 33 hold 83 percent of the product's code. `src/bin/files.mjs` is
4,987 lines and declares three top-level functions; one of them runs for roughly 3,722 of them. A
clean import graph says nothing about that, because the monolith is inside a single node of it.
Move 5 is the answer to this half.

---

## The plan

```mermaid
flowchart TD
    M1["Move 1: make the checks run<br/>git hook plus CI, on changed files only<br/>half a day"]
    M2["Move 2: adopt off-the-shelf tools<br/>Vale and lychee, delete what they replace<br/>2 to 3 days"]
    M3["Move 3: shrink CLAUDE.md<br/>1,635 lines to under 400<br/>1 day"]
    M4["Move 4: shrink the prose<br/>keep what is cited or currently true<br/>3 days"]
    M5["Move 5: size limits<br/>50-line functions first, 500-line files second<br/>afternoon, then a week"]
    M6["Move 6: close the three unchecked rules<br/>scope S4, guard S5, retire S2<br/>half a day"]
    M7["Move 7: snapshot per run,<br/>then run the slow suite off the edit loop<br/>2 to 3 days"]
    C["Unlocked: parallel critic agents<br/>on one frozen commit"]
    D["Deferred: label checks by subject"]

    M1 --> M2
    M1 --> M7
    M2 --> M3
    M2 --> M5
    M2 --> M6
    M3 --> M4
    M7 --> C
    M5 -.-> D
```

| # | Move | Time | Needs | Why here |
| --- | --- | --- | --- | --- |
| 1 | Make the checks run automatically, on changed files only | half a day | — | Nothing else is enforced without it |
| 2 | Swap hand-written checks for standard tools, delete the originals | 2-3 days | Move 1 | Makes every later check fast and unowned |
| 3 | Cut `CLAUDE.md` under 400 lines: commands become targets, judgement becomes the skill | 1 day | Move 2 | Needs the targets Move 1 adds |
| 4 | Shrink the prose to what is cited or currently true; delete the rest | 3 days | Move 3 | Most likely to lose something; do it rested |
| 5 | Add the 50-line function limit everywhere, the 500-line file limit where it can reach | afternoon, then ~1 week | Move 2 | Closes the second half of finding 3 |
| 6 | Scope `S4` so a program can decide it, guard `S5`, retire `S2` | half a day | Move 2 | Closes finding 2 |
| 7 | Snapshot the tree per run, then move the slow suite off the edit loop | 2-3 days | Move 1 | Stops the 7-minute suite blocking work, and makes critics possible |

**Start with Moves 1 and 2.** Three days together, and they make everything after them cheaper.

### Move 1 in detail: three artifacts, not one

Nobody should have to remember any of this, including an agent. That takes three pieces, and they
are not interchangeable.

| Artifact | Where | What it removes |
| --- | --- | --- |
| **A git hook** | `.githooks/pre-commit` | Having to remember. Git runs it whether anyone chose to or not. |
| **A skill** | `.claude/skills/validate/SKILL.md` | Having to re-derive the procedure: which checks exist, what order, how to read the output, how to prove one can fail. |
| **A workflow** | `.github/workflows/` | Trusting that the hook was installed on the machine that made the commit. |

The distinction between the first two is the whole point, and the published guidance is explicit
about it: instruction files "aren't enforced configuration. To block an action regardless of what
Claude decides, use a PreToolUse hook instead". A skill is *invoked*, so an agent must still choose
to load it. A hook is not invoked. **The skill carries how to validate; the hook carries that you
validated.** Writing only the skill leaves the remembering exactly where it is today.

Nothing under `.claude/` is committed in this repository today, and the directory is empty, so all
three pieces are new.

The split between the fast and the slow checks falls out of the budget rather than being chosen. The
five static checks are mechanical and fit in a second when scoped, so they go in the hook. The
browser-driven suite in `scripts/check.py` needs a server, two browsers and about seven minutes, and
it needs judgement about which pages to open and how to shut things down safely — none of which a
hook can hold. That goes in the skill, and in Move 7.

### Move 3 in detail: where the 709 lines of commands go

`CLAUDE.md` is 1,635 lines and 43 percent of it is command recipes, paid for on every single
invocation including ones that touch only a stylesheet. Three destinations, ranked by what they cost
an agent to have:

| Destination | Context cost | When it loads |
| --- | --- | --- |
| **A `make` target** | **none** — an agent runs `make check-fast` and never reads the file | always available |
| **The `validate` skill** | paid once, on demand | when its description matches the task |
| **Deleted** | none | — |

Most of those 709 lines are a single command with flags, and those should become targets and cease
to exist as prose. Only the judgement goes in the skill. There is no third document: a file nothing
points at has no trigger, so an agent reads it only when told, which is the problem being fixed
rather than a fix.

One rule governs the skill's shape, and it is about retrieval rather than tidiness. A skill is
selected by matching its description, so a skill described as validating *and* serving matches both
queries and loads the whole thing for either. Splitting is worth doing when it changes **when**
something loads, and is not worth doing to organise — reorganising long context measurably does not
help (`docs/research/codebase-health.md`).

---

## Why Move 2 matters most

Every job the hand-written checks do has a maintained tool that already does it. In one case, the
*identical* pattern.

**The tools**, in a line each:

- **Vale** — a prose checker. Ships rule packs from Microsoft and Google, and reads code comments
  too, not just documents.
- **lychee** — a link checker. Confirms that every file path and web address mentioned in a document
  actually exists.
- **pre-commit** — a runner that fires checks on the files you are about to commit, nothing more.
- **markdownlint** — a Markdown checker; the piece wanted here is its line-length rule.

| Hand-written now | Replace with | How complete |
| --- | --- | --- |
| No "I" or "we" (`S1`) | Vale's `Microsoft.FirstPerson` and `Microsoft.We` | fully |
| No shouting (`S3`) | Vale's `Microsoft.Uppercase` | **the same pattern, already written** |
| Say it once (`S2`) — **no check today** | Vale's `proselint` and `write-good` packs | partly, which beats nothing |
| Wrap at 100 (`S6`) | markdownlint, plus an 8-line Vale rule for comments | fully |
| `check_links.py`, 468 lines | lychee | fully |
| The count file (see Terms) | Checking only changed files | replaced, not carried over |
| `check_modules.py` | **keep it** — nothing off the shelf does this | — |
| `check_practices.py` | **keep it** — specific to this project, and takes 0.07s | — |

Vale and lychee are each a single downloaded program, so they add nothing to the repository itself.
markdownlint needs Node packages, and this repository deliberately has none — decide that one later,
when Move 5 needs it.

### The checks are too slow to run on every commit

```
budget for a commit   1.00s █████                 ← the target
check_practices.py    0.07s ▏                       under it
check_modules.py      0.33s ██                      under it
check_pages.py        1.41s ████████                over
check_links.py        3.82s ██████████████████████  over
check_style.py        6.93s ████████████████████████████████████████  over, and unfixable
```

All five together take 12.56 seconds. Worse, the slow one **cannot be pointed at a single file**:
`check_style.py` on one file still takes 6.95 seconds, the same as scanning all 710, because the
file argument only works in its auto-fix mode.

This is the count file's fault, not an oversight. A limit written as a total for the whole tree can
only be checked by counting the whole tree. **Carrying debt as one big number and running fast on
one commit cannot both be true.** It is not cheap to fix either: profiling shows 15.4 million
function calls, with 2.3 seconds spent in regular-expression replacement and 2.4 seconds in Python's
tokenizer.

So the 7-second check does not get made faster. It gets deleted, which is the same action as
adopting the standard tool.

---

## Size limits (Move 5)

### Functions: 50 lines, blocking

Fifty is the default that ESLint ships, and sits between similar tools' 60 and Google's advisory 40,
so it is not a number invented here. The codebase can afford it:

```
functions in src/ longer than N lines, out of 1,771

 40 lines  ████████████████████████████████████████  204   (12%)
 50 lines  ████████████████████████████            145   ( 8%)  ← the limit
 60 lines  ███████████████████████                 118   ( 7%)
100 lines  █████████████                            67   ( 4%)
300 lines  ████                                     21   ( 1%)
```

145 functions are over, and the count barely moves between 40 and 60, so the exact threshold is not
critical. One file, the Doom renderer, holds 27 of them; the file manager holds 11. Because the
check only looks at files you are changing, those 145 come due one at a time, whenever a function is
next edited for some other reason — **this must not be turned into a cleanup project.**

### Files: 500 lines, a warning only

A warning rather than an error, because the evidence does not justify an error. No widely-used
checker turns a file-length limit on by default, and the research literature does not show that
smaller files have fewer bugs — two studies point mildly the other way. So 500 is a reasonable pick
between ESLint's 300 and SonarQube's 750, justified as a nudge toward "one file, one subject" and
nothing stronger. Test files are exempt, which is what SonarQube does too.

```
lines sitting inside files longer than 500, by directory

src/bin/      30,671  ████████████████████████████████████████  cannot be split — see below
scripts/      18,951  █████████████████████████
src/kernel/   12,497  ████████████████
src/wm/        6,630  █████████
src/abi.mjs    3,960  █████
src/libos/     2,132  ███
src/fs/        1,173  ██
```

**Two fifths of that — 30,671 lines of 76,014 — cannot be fixed by splitting files up.** Every
program in `src/bin/` is one file on purpose. The rule is stated in `src/bin/true.mjs`: a program
may import only the shared constants file, and `src/kernel/exec.mjs:42` is where that list is frozen
to a single entry. `src/libos/process.mjs:91` explains why — a program is handed to the browser as
an anonymous bundle under a security policy that blocks further loading, so a second file per
program would not merely be slow, it would fail to load at all. Widening that list is a change to
the security work of milestone 6, and `CLAUDE.md` records that the owner was asked for exactly that
widening once and declined. So `src/bin/` is exempt from the file limit with the reason written
down, rather than quietly skipped.

The real trouble there is function size anyway. All 45 programs expose a single `run` entry point,
and each has had its entire body written inside that one function. The file manager declares **three
top-level functions across 4,987 lines**, with `run` alone at roughly 3,722. Splitting that file
would scatter one enormous function across ten files and read worse than it does now.

### The two limits are not equally important, and the weaker one is the famous one

The two limits catch different defects, and a file can fail either without the other:

| File | Lines | Top-level functions | Fails the file limit | Fails the function limit |
| --- | --- | --- | --- | --- |
| `src/bin/doom.mjs` | 8,751 | 168 | yes, and cannot be fixed | 34 functions |
| `src/bin/files.mjs` | 4,987 | 3 | yes, and cannot be fixed | 11 functions, one at ~3,722 lines |
| `src/abi.mjs` | 3,960 | 74 | yes, and separates cleanly | few |

The Doom renderer is a long file that is well divided; the file manager is a short file that is not
divided at all. A reader opening the first can find the piece they want. A reader opening the second
cannot, and no amount of file-splitting changes that, because the problem is one function.

**So the function limit is the one that closes finding 3, and it goes first.** It applies
everywhere, including the 40 percent of the problem the file limit cannot reach, and it is what
makes a file navigable. The file limit is a warning that follows behind it.

Order of work:

1. Turn on the function limit, changed files only. Nothing to clean up on day one.
2. Split the shared constants file — a plain list of 168 items that separates cleanly. Time a
   program launch before and after, because every program depends on it.
3. Turn on the file limit as a warning, with `src/bin/` exempt and the reason recorded.
4. Then the kernel, then the window manager.
5. The programs in `src/bin/` come last, and that job is breaking up `run`, never splitting files.

---

## Closing the three unchecked rules (Move 6)

The three rules behind finding 2 turned out to be three unrelated problems, and only one of them is
a missing program.

| Rule | State on the main branch | What it needs | Cost |
| --- | --- | --- | --- |
| `S4` | 45 dated headings in files meant to describe the present | A scope decision, then a short checker | half a day |
| `S5` | 0 of 124 error sites carry an empty message | A guard that keeps it at zero | an hour |
| `S2` | No program can decide it | Advisory warnings, or retirement | folded into Move 2 |

### S4 cannot be checked because the rule has no scope

`S4` says a document describes how things are now. `MILESTONES.md` has 41 headings naming a past
milestone, and that is the file doing its job — it exists to record what each milestone measured.
`docs/CONSTRAINTS.md` has 25 such headings and is meant to be a numbered rulebook. The identical
sentence is correct in the first file and a defect in the second, so no program can judge `S4` until
somebody says which files are which. That decision is the actual missing piece, not the scanner.

1. Add a table to `docs/STYLE.md` marking every authored document either *present* or *record*.
2. The checker rejects, in a *present* document only, a heading that names a milestone or a date.
   That is 25 lines in `docs/CONSTRAINTS.md`, 9 in `docs/ABI.md`, 7 in `PLAN.md` and 4 in
   `docs/DECISIONS.md`.
3. It must ignore retrospective *prose*. A phrase like "measured on 11 December 2026" beside a
   number is the citation style this repository requires, and `docs/CONSTRAINTS.md` alone has 304
   lines carrying one. A checker keying on prose would report the house convention as the violation
   and bury the 25 real ones.

### S5 is already satisfied, so guard it rather than cleaning it

There are 124 places in `src/` and `scripts/` that raise an error. None carries an empty message.
Seventy of them are plain strings with no value substituted in, and those are the good ones:
`no PLAYPAL: this WAD cannot be drawn` names what broke and what it costs. So a checker demanding a
substituted value would report 70 correct messages as failures.

The check is a short list of contentless words — *error*, *failed*, *invalid*, *assertion failed* —
rejected when they are the whole message. Its value is not that it finds anything. It is that the
count stays at zero once nobody is looking.

### S2 is not decidable, and the rule should say so

"Say a thing once" needs a judgement about meaning, and no linter makes one. The nearest published
substitute is the wordiness and metadiscourse warning set that ships with Vale, which Move 2 brings
in anyway. Take those as warnings and strike `S2` from the numbered rules, or keep `S2` as written
guidance and record in `docs/STYLE.md` that it is reviewed by a person. Either is honest. What is
not honest is leaving it numbered beside six rules a program enforces.

---

## Shrinking the prose (Move 4)

There are 36,337 lines of written prose. Classified by whether it describes how things are now:

```
Current-state prose                     20,796  ████████████████████████████████████████  57%
Append-only research (docs/research/)    6,405  ████████████                              18%
Candidate designs and reviews            6,241  ████████████                              17%
Explicitly superseded                    2,331  ████                                       6%
Handoff note                               564  █                                          2%
```

`docs/CONSTRAINTS.md` sits in that top bar while being 97 percent diary. Counting its 7,167
chronological lines where they belong: **62 percent of the prose records the past, and 38 percent
describes the present.**

### Delete, do not deprecate

Marking a stale document deprecated is the worst of the three options for an agent, and the reason
is retrieval. A banner sits at the top of a file; an agent searching for how something works matches
the
*body* and never reads the header. Deprecation protects the human reading top to bottom, who needed
it least, and fails the agent entirely. A deleted file cannot be matched by accident, and git
returns it when somebody deliberately asks. Staleness should cost effort to surface.

Append-only is also doing work git already does. The policy exists to stop a finding being quietly
edited to match a later belief, but `git log -p` makes that tamper-evident regardless.

### The classification is by citation, not by age

The distinction that decides each file is whether something cites it. A document that code cites by
number is an identifier namespace: deleting `docs/PRD-SHELL.md` leaves `src/bin/editor.mjs` pointing
at a requirement `R25` that no longer exists, the same failure as deleting `CONSTRAINTS.md` with
1,515 live constraint citations in the source.

| Case | Operation |
| --- | --- |
| Cited by code or by a check | **Shrink to the cited rows**, delete the narrative around them |
| Describes how something works, uncited | **Delete.** Git has it |
| A measurement, cited as evidence | **Keep, but route no reader to it.** It is a bibliography |

Applied here, with the citation counts that decide each row:

| File | Lines | Cited by | Operation |
| --- | --- | --- | --- |
| `docs/CONSTRAINTS.md` | 7,362 | 1,515 citations in source | shrink to the 451 numbered rows |
| `docs/PLAN-SHELL.md` | 1,467 | 21 files, including `src/kernel/wins.mjs` | shrink to its numbered requirements |
| `docs/PRD-SHELL.md` | 864 | 8 files, including `src/bin/editor.mjs` | shrink to its numbered requirements |
| `docs/research/` | 6,405 | 43 citations from `CONSTRAINTS.md` alone | keep, drop from the onboarding path |
| `docs/designs/` candidate architectures | 3,492 | prose only, 2 to 5 files each | fold to one line each in `DECISIONS.md` |
| `docs/handoff/CONTINUE-HERE.md` | 564 | nothing | delete |
| `bench/browser-lock/` | 246 | nothing | delete |

The two outright deletions are the only ones safe to do today; the rest need their citations moved
first, which is why this move is three days rather than one.

**One caveat on keeping documents in parity with the code.** Parity is only real if something checks
it. `check_links.py` proves every path reference resolves, which is parity for *references*. Nothing
can verify that a paragraph describing the window manager still matches `src/wm/`. That asymmetry is
the argument for deleting narrative prose rather than maintaining it: a deleted paragraph cannot
drift, and a kept one has no gate.

---

## Getting the slow suite off the edit loop (Move 7)

The browser suite takes about seven minutes and issues roughly 17,000 requests. Today an agent must
either wait for it or skip it, and both are bad.

**Snapshotting is the prerequisite, not an optimisation.** `scripts/serve.py` reads from disk per
request, so a suite running in the background while an agent keeps editing is measuring a moving
target. That is not hypothetical: on 2026-12-03 a run overlapped an edit, `m24` and `m25` came back
broken with a half-applied edit served mid-run, and the run established nothing. The repository
already wrote down both the rule and its exit condition — `docs/PRACTICES.md` P13 forbids editing
during a run, and its own **Stale when** names the fix: the suite snapshots the tree it serves, with
a `git archive` into a temp root per run.

Do that first, and the rest follows:

1. The agent commits. The hook runs the static checks on changed files, under a second.
2. A runner takes the commit, archives it into its own root, and runs the slow suite there.
3. The agent carries on with the next step rather than waiting.
4. The report arrives keyed to that commit, not to "the tree".

**Where it runs: continuous integration, on push.** It needs no bespoke queue, and it is also what
makes the hook trustworthy from a machine where nobody installed it. The suite needs two browsers
for the second-engine checks, which is affordable per push and not per commit.

**This is what makes critic agents possible, and it is the real prize.** A critique is only
actionable if its address still means something when it arrives; a frozen commit gives file, line
and revision that cannot have moved underneath it. Once feedback is off the edit loop, several
reviewers can read the *same* snapshot at once — one for correctness, one for style, one adversarial
— and none of them needs the author's reasoning, which is the condition that stops a critic from
simply agreeing with whatever it was handed.

---

## Two kinds of agent

**The architect** builds a feature and everything that proves it works. It owns correctness. It is
allowed to add documentation.

**The maintainer** builds nothing. It runs on a schedule and only ever produces changes that cannot
alter behaviour — rewrapping a line, deleting a stale paragraph, lowering a limit the code has
already met. Three hard rules, each taken from something that already went wrong here:

1. **It may never raise a limit.** All three recorded failures of the count file were a limit being
   raised. Given the option, it will raise the limit, because that is the fastest route to a green
   check.
2. **It is given the file and the standard, never the architect's reasoning.** An agent handed a
   conclusion tends to agree with it.
3. **Neither kind may invent a new rule.** That stays a human decision.

Two safeguards make it safe to leave running, both copied from published systems. **Every change
must move a number that already exists** — a violation count that dropped, a line count that dropped
— or it is thrown away unread. That is what stops "tidy things up", a job with no finish line. And
**the expected kind of change is approved by its shape**, with only the odd ones read by a human.
Scoped like that it resembles the one version of this that demonstrably works: the bots that open
pull requests to update dependencies. Scoped as "improve code quality" it has no precedent and
should not be built.

---

## Don't do these

1. **Don't split the repository up.** The separation you want already exists and is enforced by how
   the code loads. Splitting would mean several copies of the shared constants file drifting apart —
   and that file exists precisely so both sides agree on every number. No study supports splitting
   at this size.
2. **Don't hand-fix the 13,659 shouting violations.** They are spread over 461 files, and the worst
   ten are only 30 percent of them. Capital letters for emphasis are simply this project's writing
   voice. Adopt the standard rule and let it judge only files being changed.
3. **Don't reformat `src/` as its own task.** It passes its checks today, and reflowing 70,086 lines
   would bury every change above in noise.

---

## How to tell it worked

| Signal | Now | Target |
| --- | --- | --- |
| The checks, on a fresh clone of the main branch | fail, four counts over | pass |
| Do they run without being asked | never | every commit and push |
| Time to check a one-file commit | 6.95s, cannot be narrowed | under 1s |
| `CLAUDE.md` | 1,635 lines, 43 percent of it commands | under 400, no commands |
| `docs/CONSTRAINTS.md` | 7,362 lines, 97 percent diary | under 1,000 |
| Writing rules with a check behind them | 4 of 7 | 6 of 7, `S2` retired |
| Functions over 50 lines | 145 of 1,771 | drops as files are touched |
| Limits raised by a merge | 3 times | never, or no limit file at all |

The first three rows are the ones that matter. A check that runs unasked is the only kind that
survives the next merge, and a check slower than a commit gets switched off by whoever is in a
hurry.

---

## Next action

Install the runner and watch it reject something on purpose:

```sh
pipx install pre-commit && pre-commit sample-config > .pre-commit-config.yaml
```

Then add Vale, and deliberately break a rule to confirm the check can fail. This project already
requires that of every other check, and calls it a negative control.

---

## Terms

| Term | What it means here |
| --- | --- |
| **`S1`…`S7`** | The seven writing rules in `docs/STYLE.md`. Cited by number in commits and reviews. |
| **`P1`…`P24`** | The working practices in `docs/PRACTICES.md`. |
| **constraint, by number** | One of 451 measured facts in `docs/CONSTRAINTS.md`, cited in code comments as e.g. "constraint 386". |
| **the count file** | `scripts/check_style_budget.json`. Holds one total per rule for the whole tree, meant only ever to fall. It has been raised by a merge three times. |
| **limit / ceiling** | A maximum allowed count in that file. Going over it fails the check. |
| **negative control** | Deliberately breaking something to prove a check can actually fail. A check never shown failing proves nothing. |
| **`--prove-failure`** | The mode that does the above automatically for every check. |
| **gate / check** | A program that inspects the tree and exits non-zero on a problem. |
| **changed-files checking** | Inspecting only the files in the current commit, not the whole tree. The published name is "clean as you code". |
| **CI / workflow** | A check that runs on a server when code is pushed. None exists here yet. |
| **git hook** | A script git runs automatically, for instance just before a commit is created. |
| **`src/bin/`** | The programs, one file each, like `/usr/bin` on Linux. |
| **`src/kernel/`** | The only code allowed special privileges. |
| **`src/wm/`** | The window manager: frames, the taskbar, the glass styling. |
| **`src/libos/`** | The code running inside a program that lets it talk to the kernel. |
| **`src/abi.mjs`** | The shared constants file. Every number both the kernel and a program must agree on. |
| **`bench/`** | Measurement rigs. Each ran before the code it justifies. |
| **milestone (`M0`, `m37`)** | A numbered unit of past work. Most directories and checks are named after one rather than after a subject, which is why finding something means knowing when it was built. |
| **man page** | A program's help text, read in the terminal with `man`, as on Linux. |
