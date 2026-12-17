# Codebase health: the plan

**Why:** The automated style checks fail on the main branch, and nothing is set up to run them.

**Stale when:** the checks run without being asked, and `check_style.py` passes on a fresh clone.

**Added:** 2026-12-16, planned against `origin/main` at commit `8fe572d`.

Eight moves, in dependency order. Each one carries what proves it done and the control that proves
the proof can fail, because a check never shown failing establishes nothing.

**A control is owed only for what is written here.** A rule shipped by a maintained package is
already tested upstream, so re-proving it is work this repository pays for twice. What is never
tested upstream is the *configuration* and the *scoping* — which rules resolved, over which files —
and that is where every control below points. Two of the controls originally drafted for this plan
disappeared once the custom half they guarded was replaced by a package:

| Control that was needed | Why it is not needed now |
| --- | --- |
| Prove the git hook and the CI workflow agree | `pre-commit install` writes the hook and `pre-commit/action@v3.0.1` runs the same `.pre-commit-config.yaml` on the server. One definition cannot disagree with itself. |
| Prove a rule fires on bad input and stays quiet on good input | `vale test` does exactly this, and **rejects a case carrying no assertion** — the "attached to nothing" failure, guarded by the tool. `vale test --coverage` additionally requires every rule to fire in at least one case, which is the "inert lever" failure. |

Those two failure species are the ones `CLAUDE.md` already names from incidents here. Both have an
off-the-shelf guard, and neither needs writing.

Every measurement this plan rests on is in `docs/research/codebase-health.md`, with the published
sources for each practice it borrows. Unfamiliar word? See **Terms** at the end.

---

## Do this first

```sh
python3 scripts/check_style.py     # fails today, and takes 6.93 seconds
```

That one command is the whole problem. It fails, it has failed for a while, and nothing in the
repository runs it automatically. Move 1 fixes that in half a day.

---

## What this repository already has

Worth stating plainly, because none of the moves below make sense against a blank slate.

- **Seven writing rules** in `docs/STYLE.md`, numbered `S1` to `S7`. They ban things like writing
  "I" or "we", shouting in capital letters, and lines longer than 100 characters.
- **Twenty-four working practices** in `docs/PRACTICES.md`, numbered `P1` to `P24`.
- **451 numbered constraints** in `docs/CONSTRAINTS.md` — measured facts about what a browser
  permits, which the code cites by number in comments.
- **Five automated checks** in `scripts/`, each a Python program that scans the tree and exits
  non-zero when something is wrong.

That is more written-down standard than most projects this size carry. The problem is not a missing
rulebook. It is that nothing runs the rules, and the three rules that would prevent bulk are not
written in a form a program could run.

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
    M8["Move 8: deduplicate the test code<br/>jscpd, new clones only<br/>1 day"]
    C["Unlocked: parallel critic agents<br/>on one frozen commit"]

    M1 --> M2
    M1 --> M7
    M1 --> M8
    M2 --> M3
    M2 --> M5
    M2 --> M6
    M3 --> M4
    M7 --> C
```

| # | Move | Time | Needs | Why here |
| --- | --- | --- | --- | --- |
| 1 | Make the checks run automatically, on changed files only | half a day | — | Nothing else is enforced without it |
| 2 | Swap hand-written checks for standard tools, delete the originals | 2-3 days | 1 | Makes every later check fast and unowned |
| 3 | Cut `CLAUDE.md` under 400 lines: commands become targets, judgement becomes the skill | 1 day | 2 | Needs the targets Move 1 adds |
| 4 | Shrink the prose to what is cited or currently true; delete the rest | 3 days | 3 | Most likely to lose something; do it rested |
| 5 | Function limit everywhere, file limit where it can reach | afternoon, then ~1 week | 2 | Cheap to add, slow to clean up |
| 6 | Scope `S4` so a program can decide it, guard `S5`, retire `S2` | half a day | 2 | Three unrelated problems, one of them already solved |
| 7 | Snapshot the tree per run, then move the slow suite off the edit loop | 2-3 days | 1 | Stops the 7-minute suite blocking work, and makes critics possible |
| 8 | Close the duplicate definitions in the probes and proof pages | 1 day | 1 | 7 percent of the test code is a second copy of something |

**Start with Moves 1 and 2.** Three days together, and they make everything after them cheaper.

---

## Move 1: make the checks run automatically

Nobody should have to remember any of this, including an agent. That takes three pieces, and they
are not interchangeable.

| Artifact | Where | What it removes |
| --- | --- | --- |
| **A git hook** | written by `pre-commit install` | Having to remember. Git runs it whether anyone chose to or not. |
| **A skill** | `.claude/skills/validate/SKILL.md` | Having to re-derive the procedure: which checks exist, in what order, how to read the output, how to prove one can fail. |
| **A workflow** | `pre-commit/action@v3.0.1` | Trusting that the hook was installed on the machine that made the commit. |

**The hook is not hand-written.** `pre-commit install` generates it from
`.pre-commit-config.yaml`, and the same file drives the server, so there is one list of checks
rather than two that drift. The published action is in maintenance mode and points at the hosted
`pre-commit.ci` instead; either is fine, and both read the same committed config.

The distinction between the first two is the point, and the published guidance is explicit about it:
instruction files "aren't enforced configuration. To block an action regardless of what Claude
decides, use a PreToolUse hook instead". A skill is *invoked*, so an agent must still choose to load
it. A hook is not invoked. **The skill carries how to validate; the hook carries that you
validated.** Writing only the skill leaves the remembering exactly where it is today.

The split between fast and slow checks falls out of the time budget rather than being chosen. The
five static checks are mechanical and fit in a second when scoped, so they go in the hook. The
browser suite needs a server, two browsers and about seven minutes, and it needs judgement about
which pages to open and how to shut things down safely. That goes in the skill, and in Move 7.

### Steps

1. `pipx install pre-commit`, then write `.pre-commit-config.yaml` with the two checks that are
   already under a second: `check_practices.py` and `check_modules.py`.
2. `pre-commit install`. Nothing is hand-written and nothing under `.claude/` is committed in this
   repository today, so the config and the skill are the only new files.
3. Write `.claude/skills/validate/SKILL.md`: which checks exist, the order, how to read a failure,
   and how to run a negative control.
4. Add `pre-commit/action@v3.0.1` to a workflow, pointed at no config of its own.

**Done when:** a commit touching one document with a 101-column line is rejected without anyone
running a command, and the same commit, pushed from a machine where the hook was never installed, is
rejected by the workflow.

**Negative control:** make that commit again with `--no-verify`, push it, and confirm the workflow
still rejects it. This is the one control the package cannot supply, because `--no-verify` is git's
own escape hatch and the server is the only thing behind it.

---

## Move 2: swap the hand-written checks for standard tools

Every job the hand-written checks do has a maintained tool that already does it. In one case, the
*identical* pattern.

- **Vale** — a prose checker. Ships rule packs from Microsoft and Google, and reads code comments
  too, not just documents.
- **lychee** — a link checker. Confirms that every file path and web address in a document exists.
- **pre-commit** — a runner that fires checks on the files you are about to commit, nothing more.
- **markdownlint** — a Markdown checker; the piece wanted here is its line-length rule.

| Hand-written now | Replace with | How complete |
| --- | --- | --- |
| No "I" or "we" (`S1`) | Vale's `Microsoft.FirstPerson` and `Microsoft.We` | fully |
| No shouting (`S3`) | Vale's `Microsoft.Uppercase` | **the same pattern, already written** |
| Say it once (`S2`) — no check today | Vale's `proselint` and `write-good` packs | partly, which beats nothing |
| Wrap at 100 (`S6`) | markdownlint, plus an 8-line Vale rule for comments | fully |
| `check_links.py`, 468 lines | lychee | fully |
| The count file (see Terms) | Checking only changed files | replaced, not carried over |
| `check_modules.py` | **keep it** — nothing off the shelf does this | — |
| `check_practices.py` | **keep it** — specific to this project, and takes 0.07s | — |

Vale and lychee are each a single downloaded program, so they add nothing to the repository itself.
markdownlint needs Node packages, and this repository deliberately has none — decide that one when
Move 5 needs it.

**The 7-second check does not get made faster. It gets deleted**, which is the same action as
adopting the standard tool. It cannot be narrowed to one file, and that is a consequence of the
count file rather than an oversight: a limit written as a tree-wide total can only be checked by
reading the whole tree. Carrying debt as one number and checking one commit quickly cannot both be
true.

**The `S3` count also cannot reach zero, which is the deeper reason the file has to go.** Of the
13,659, the fixer repairs 10,599 and refuses 4,328: 2,566 inside a verbatim quotation, because a
quotation carries the cited thing's capitals, and 1,762 because they are text the program draws on
screen. Both are exempt from the rule and counted anyway, deliberately — `docs/STYLE.md` says a
lint cannot tell a drawn string from a shouted sentence, and nothing could without knowing what the
program emits. So the floor is about 4,328 and the ceiling is 12,528, and a reader adding a drawn
string has to de-shout something unrelated to afford it. `docs/STYLE.md` reached that conclusion
independently about `docs/CONSTRAINTS.md`'s shouted headlines: a convention whose canonical form is
unaffordable is not a convention any more. Scoping to changed files removes the toll; the exempt
4,328 then simply never come up.

### Steps

0. `python3 scripts/check_style.py --fix --apply`, as its own commit touching nothing else. That
   is 10,599 repairs across 377 files, and it drops the `S3` count to roughly its exempt floor
   before any tool is swapped, so the side-by-side in step 2 compares two readings of a small
   number rather than two readings of a backlog.
1. Write `.vale.ini` pulling the Microsoft, proselint and write-good packs.
2. Map `S1`, `S3` and `S6` onto Vale rules. Run Vale and `check_style.py` side by side over a
   20-file sample and diff the line numbers they report. Vale reads prose and code comments, so
   confirm it leaves the 1,762 rendered-text runs alone rather than reporting them.
3. Replace `check_links.py` with lychee once lychee reproduces its findings on the same sample.
4. Delete `check_style.py`, `check_links.py` and `scripts/check_style_budget.json`.

**Done when:** Vale reports the same `S1` and `S3` lines the old checker reported on the sample, and
both old programs and the count file are gone from the tree.

**Negative control:** `vale ls-config` resolves the configuration the way a lint run would and
prints it as JSON, so the control is asserting that the expected rules are in that output rather
than renaming the file and watching what happens. A configuration that is not found and a tree with
no violations produce the same green, and this repository has already shipped that failure under
the name "attached to nothing" — `ls-config` is the published way to tell the two apart.

---

## Move 3: cut `CLAUDE.md` under 400 lines

`CLAUDE.md` is 1,635 lines and 43 percent of it is command recipes, paid for on every invocation
including ones that touch only a stylesheet. Three destinations, ranked by what they cost an agent
to have:

| Destination | Context cost | When it loads |
| --- | --- | --- |
| **A `make` target** | **none** — an agent runs `make check-fast` and never reads the file | always available |
| **The `validate` skill** | paid once, on demand | when its description matches the task |
| **Deleted** | none | — |

Most of those 709 lines are a single command with flags, and those become targets and cease to exist
as prose. Only the judgement goes in the skill. There is no third document: a file nothing points at
has no trigger, so an agent reads it only when told, which is the problem being fixed rather than a
fix.

One rule governs the skill's shape, and it is about retrieval rather than tidiness. A skill is
selected by matching its description, so a skill described as validating *and* serving matches both
queries and loads the whole thing for either. Splitting is worth doing when it changes **when**
something loads, and is not worth doing to organise — reorganising long context measurably does not
help.

### Steps

1. Write a `Makefile` with a target per command recipe currently in `CLAUDE.md`, starting with
   `check-fast`.
2. Move the judgement — which pages to open, how to serialise a browser run, how to kill only what
   you started — into the `validate` skill.
3. Delete the recipes from `CLAUDE.md`.

**Done when:** `CLAUDE.md` is under 400 lines and contains no `python3 scripts/` invocation, and
`make check-fast` runs the static checks.

**Negative control:** plant a violation and run `make check-fast`; it must exit non-zero. A target
that silently succeeds is worse than the prose it replaced, because the prose at least had to be
read.

---

## Move 4: shrink the prose to what is cited or currently true

62 percent of the 36,337 lines of prose records the past rather than describing the present.

### Delete, do not deprecate

Marking a stale document deprecated is the worst of the three options for an agent, and the reason
is retrieval. A banner sits at the top of a file; an agent searching for how something works matches
the *body* and never reads the header. Deprecation protects the human reading top to bottom, who
needed it least, and fails the agent entirely. A deleted file cannot be matched by accident, and git
returns it when somebody deliberately asks. Staleness should cost effort to surface.

Append-only is also doing work git already does. The policy exists to stop a finding being quietly
edited to match a later belief, but `git log -p` makes that tamper-evident regardless.

### The classification is by citation, not by age

A document that code cites by number is an identifier namespace. Deleting `docs/PRD-SHELL.md` leaves
`src/bin/editor.mjs` pointing at a requirement `R25` that no longer exists, the same failure as
deleting `docs/CONSTRAINTS.md` with 1,515 live citations in the source.

| Case | Operation |
| --- | --- |
| Cited by code or by a check | **Shrink to the cited rows**, delete the narrative around them |
| Describes how something works, uncited | **Delete.** Git has it |
| A measurement, cited as evidence | **Keep, but route no reader to it.** It is a bibliography |

| File | Lines | Operation |
| --- | --- | --- |
| `docs/CONSTRAINTS.md` | 7,362 | shrink to the 451 numbered rows |
| `docs/PLAN-SHELL.md` | 1,467 | shrink to its numbered requirements |
| `docs/PRD-SHELL.md` | 864 | shrink to its numbered requirements |
| `docs/research/` | 6,405 | keep, drop from the onboarding path |
| Candidate architectures in `docs/designs/` | 3,492 | fold to one line each in `docs/DECISIONS.md` |
| `docs/handoff/CONTINUE-HERE.md` | 564 | delete |
| `bench/browser-lock/` | 246 | delete |

**One caveat on parity.** Parity is only real if something checks it. A link checker proves every
path reference resolves, which is parity for *references*. Nothing can verify that a paragraph
describing the window manager still matches `src/wm/`. That asymmetry is the argument for deleting
narrative prose rather than maintaining it: a deleted paragraph cannot drift, and a kept one has no
gate.

### Steps

1. Delete the two uncited items. They are the only ones safe to do on day one.
2. Prove the citation net works before deleting anything cited — see the control below.
3. Shrink `docs/CONSTRAINTS.md` to its 451 numbered rows.
4. Shrink the two shell documents to their numbered requirements.
5. Fold the candidate architectures into one line each in `docs/DECISIONS.md`.

**Done when:** all 1,515 constraint citations still resolve, and `docs/CONSTRAINTS.md` is under
1,000 lines.

**Negative control:** before step 3, delete a single numbered row that code cites and confirm the
link checker fails on it. If it passes, the citations are not actually checked and every deletion in
this move is unsafe to perform.

---

## Move 5: size limits, the function limit first

### Functions: 50 lines, blocking

Fifty is the default ESLint ships, and sits between similar tools' 60 and Google's advisory 40, so
it is not a number invented here. 145 functions of 1,771 are over it, and the count barely moves
between 40 and 60, so the exact threshold is not critical. One file, the Doom renderer, holds 27;
the file manager holds 11.

Because the check only looks at files being changed, those 145 come due one at a time, whenever a
function is next edited for another reason — **this must not become a cleanup project.**

### Files: 500 lines, a warning only

A warning rather than an error, because the evidence does not justify an error. No widely-used
checker turns a file-length limit on by default, and the research literature does not show smaller
files have fewer bugs — two studies point mildly the other way. So 500 is a reasonable pick between
ESLint's 300 and SonarQube's 750, justified as a nudge toward "one file, one subject" and nothing
stronger. Test files are exempt, which is what SonarQube does too.

**Two fifths of the oversized code — 30,671 lines of 76,014 — cannot be fixed by splitting files.**
Every program in `src/bin/` is one file on purpose. The rule is stated in `src/bin/true.mjs`: a
program may import only the shared constants file, and `src/kernel/exec.mjs:42` is where that list
is frozen to a single entry. `src/libos/process.mjs:91` explains why — a program is handed to the
browser as an anonymous bundle under a security policy that blocks further loading, so a second file
per program would not merely be slow, it would fail to load at all. Widening that list is a change
to the security work of milestone 6, and `CLAUDE.md` records that the owner was asked for exactly
that widening once and declined. So `src/bin/` is exempt from the file limit with the reason written
down, rather than quietly skipped.

### The weaker limit is the famous one

The two limits catch different defects, and a file can fail either without the other. The Doom
renderer is a long file that is well divided: 8,751 lines across 168 top-level functions. The file
manager is a shorter file that is not divided at all: 4,987 lines across **three**, one of them
running for roughly 3,722. A reader opening the first can find the piece they want. A reader opening
the second cannot, and no amount of file-splitting changes that, because the problem is one
function.

**So the function limit is the one that closes the readability finding, and it goes first.** It
applies everywhere, including the two fifths the file limit cannot reach.

### Steps

1. Turn on the function limit, changed files only. Nothing to clean up on day one.
2. Split `src/abi.mjs` — a plain list of 168 exports that separates cleanly. Time a program launch
   before and after, because every program depends on it.
3. Turn on the file limit as a warning, with `src/bin/` exempt and the reason recorded.
4. Then `src/kernel/`, then `src/wm/`.
5. The programs in `src/bin/` come last, and that job is breaking up `run`, never splitting files.

**Done when:** a commit adding a 51-line function is rejected, `src/abi.mjs` is under 500 lines, and
a program launch is no slower than the baseline recorded in step 2.

**Negative control:** add a 51-line function to a file the commit does not otherwise touch, and
confirm it is **not** reported. If it is, the limit is not scoped to changed files, and the 145
existing ones become a blocking cleanup on the first commit anybody makes. The scoping itself is
the runner's job — `pre-commit` passes the staged filenames to each hook — so this control is
checking that the limit was registered as a hook and not bolted on beside one.

---

## Move 6: close the three unchecked rules

They turned out to be three unrelated problems, and only one of them is a missing program.

| Rule | State on the main branch | What it needs | Cost |
| --- | --- | --- | --- |
| `S4` | 45 dated headings in documents meant to describe the present | A scope decision, expressed as Vale config | an hour |
| `S5` | 0 of 124 error sites carry an empty message | A guard that keeps it at zero | an hour |
| `S2` | No program can decide it | Advisory warnings, or retirement | folded into Move 2 |

**No new checker is written for any of these.** Vale takes a rule as a small YAML file and reads
code comments as well as documents, so all three are rules in a house style pack rather than Python
programs in `scripts/`.

### `S4` cannot be checked because the rule has no scope

`S4` says a document describes how things are now. `MILESTONES.md` has 41 headings naming a past
milestone, and that is the file doing its job — it exists to record what each milestone measured.
`docs/CONSTRAINTS.md` has 25 such headings and is meant to be a numbered rulebook. The identical
sentence is correct in the first file and a defect in the second, so no program can judge `S4` until
somebody says which files are which. **That decision is the missing piece, not the scanner.**

The decision is also the whole implementation, because `.vale.ini` takes a section per path and a
later section overrides an earlier one. *Present* and *record* are two sections, not a new table in
`docs/STYLE.md` that something would then have to read:

```ini
[*.md]
BasedOnStyles = Vale, House

[MILESTONES.md]
House.DatedHeading = NO
```

The checker must ignore retrospective *prose*. A phrase like "measured on 11 December 2026" beside a
number is the citation style this repository requires, and `docs/CONSTRAINTS.md` alone has 304 lines
carrying one. A checker keying on prose would report the house convention as the violation and bury
the 45 real ones.

### `S5` is already satisfied, so guard it rather than cleaning it

There are 124 places in `src/` and `scripts/` that raise an error. None carries an empty message.
Seventy are plain strings with no value substituted in, and those are the good ones:
`no PLAYPAL: this WAD cannot be drawn` names what broke and what it costs. A checker demanding a
substituted value would report 70 correct messages as failures.

The check is a short list of contentless words — *error*, *failed*, *invalid*, *assertion failed* —
rejected when they are the whole message. Its value is not that it finds anything. It is that the
count stays at zero once nobody is looking.

### `S2` is not decidable, and the rule should say so

"Say a thing once" needs a judgement about meaning, and no linter makes one. The nearest published
substitute is the wordiness and metadiscourse warning set that ships with Vale, which Move 2 brings
in anyway. Take those as warnings and strike `S2` from the numbered rules, or keep it as written
guidance and record in `docs/STYLE.md` that a person reviews it. Either is honest. What is not
honest is leaving it numbered beside six rules a program enforces.

### Steps

1. Write `House.DatedHeading` as a Vale rule matching a heading that names a milestone or a date,
   and switch it off for the *record* documents with one `.vale.ini` section each.
2. Write `House.EmptyErrorMessage` as a Vale rule over the contentless words, scoped to comments
   and strings in `src/` and `scripts/`.
3. Give both rules their test cases, including one `want: ''` case per rule.
4. Retire `S2` from the numbered rules, or record in `docs/STYLE.md` that a person reviews it.

**Done when:** `vale` reports the 45 dated headings in *present* documents and none of the 41 in
`MILESTONES.md`, and `vale test --coverage` passes over the house pack.

**Negative control:** two test cases on `House.DatedHeading` — a milestone-named heading under the
default section with `want` naming the alert, and the same heading under the `MILESTONES.md` section
with `want: ''`. A rule that flags both has no scope, which is `S4`'s original defect rewritten as
code. Vale refuses a case with no assertion, so the control cannot itself be inert, and
`--coverage` refuses a rule with no case at all.

---

## Move 7: get the slow suite off the edit loop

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
agreeing with whatever it was handed.

**Done when:** a suite run is started, the tree is edited while it runs, and the run reports the
same
result as a run with no edit.

**Negative control:** reproduce the 2026-12-03 incident with the snapshot disabled — edit a served
file mid-run and confirm the run breaks. If it still passes, the suite is not reading the snapshot
and is serving the live tree regardless. **This is the one move with no package behind it**, and so
the only one whose control is written here: nothing off the shelf knows that `scripts/serve.py`
reads from disk per request.

---

## Move 8: deduplicate the test code

The probes and proof pages are not bloat in the sense of being unused: every one of the 32 proof
pages is named by a check, and 85 of 86 probe directories are cited from outside `bench/`. What they
do carry is duplicate *definitions*, which is a different defect with a different remedy. Deleting a
cited probe loses a measurement; deleting a second copy of one loses nothing.

Counting lines over 25 characters, excluding comments:

| Where | Repeated in 3+ files | Repeated in 10+ files | Share of that tree |
| --- | --- | --- | --- |
| `bench/` | 6,944 of 96,808 | 3,264 | 7 percent |
| `www/*.html` | 1,777 of 32,495 | 418 | 5 percent |

Seven percent is worth recovering and is not the "so much code" the brief started from. The sharpest
case is a one-source-of-truth violation in this repository's own terms: **`newReport` is
defined once
in `www/shell.mjs`, and only 16 of the 32 proof pages import that module.** The other half carry
their own copy of the report object, which is why 20 pages share a `fetches:` line and 18 share a
`state: 'starting'` line. The equivalent in `bench/` is much smaller than `CLAUDE.md` implies — 82
probes already use `scripts/cdp.py` and only three hand-roll the connect sequence.

**jscpd** is the tool: a copy-paste detector covering 224 formats, shipped as a self-contained Rust
binary, so it needs no Node and settles the open question Move 2 left. It ships a
`.pre-commit-hooks.yaml`, and `--baseline-from-ref` with `--fail-on-new-clones` gives duplication
the same changed-files scoping every other limit in this plan has.

### Steps

1. `curl -fsSL https://jscpd.dev/install.sh | bash`, run it over `bench/` and `www/`, and record
   the baseline.
2. Point the 16 pages that do not import `www/shell.mjs` at its `newReport`.
3. Add jscpd to `.pre-commit-config.yaml` with `--fail-on-new-clones`, so the baseline can only
   fall.
4. Leave the rest. A clone inside a probe that a passing check still reads is removed when that
   file is next edited, never as a sweep.

**Done when:** all 32 proof pages share one definition of the report object, and a commit
introducing a new clone is rejected.

**Negative control:** two halves, because the tool can fail in both directions. Plant a clone and
confirm jscpd at threshold 0 rejects it. Then confirm `--baseline-from-ref` does **not** report the
existing clones — if it does, the move has silently become the cleanup project step 4 forbids.

---

## Don't do these

1. **Don't split the repository up.** The separation you want already exists and is enforced by how
   the code loads. Splitting would mean several copies of the shared constants file drifting apart —
   and that file exists precisely so both sides agree on every number. No study supports splitting
   at this size.
2. **Don't build a maintenance agent that crawls the tree and improves it.** If the harness holds
   the bar at the moment code is written, there is nothing left for a crawler to find. Every
   backlog in this plan is drained by checking changed files, not by a sweep: the 145 long
   functions come due one at a time as each is next edited, the shouting is repaired by a fixer
   that already exists, and the count file — the one artifact a cleaner would have existed to
   service — is deleted outright in Move 2. A scheduled agent with a mandate to
   "improve quality" has no finish line and no published precedent. The scoped version that
   demonstrably works is narrower than anything wanted here: the bots that open pull requests to
   update dependencies.

   What survives from the idea is a property of the harness rather than a second kind of agent.
   **A limit may never be raised to make a check pass** — all three recorded failures of the count
   file were exactly that — and Move 2 settles it structurally, because a tree with no limit file
   has no limit to raise. **A critic is handed the file and the standard, never the author's
   reasoning**, which Move 7 already states as the condition that stops a reviewer agreeing with
   whatever it was given. **Neither kind of agent invents a rule**; that stays a human decision.
3. **Don't hand-fix the 13,659 shouting violations, and don't retire the rule either. Run the
   fixer.** `scripts/check_style.py --fix` already reports 10,599 repairs across 377 files and
   writes nothing until `--apply`. `docs/STYLE.md` sanctions exactly this: `S3` is the only scored
   rule a machine may touch, because de-shouting is a case transform over a span the detector
   already found, while `S1` needs a sentence rewritten and `S6` needs it rewrapped. This is not
   the reflow forbidden in the next entry — the fixer refuses every run where judgement is
   required, and names which. Do it as one commit, alone, before Move 2, so it buries nothing.
4. **Don't *reflow* `src/` as its own task — but do restructure it, which is Move 5.** The two are
   different operations and only one of them is forbidden here. `src/` is not clean: it holds 23
   `S1`, 4,279 `S3` and 200 `S6` violations, roughly a third of the tree's shouting. Fixing those
   as a project means a diff touching 70,086 lines that changes no behaviour, which buries every
   move above it in noise, and the standard rule judges them for free as files are changed anyway.
   Breaking up a 3,722-line function is not that. It changes what a reader can find, it lands one
   function at a time, and it is the point of Move 5.
5. **Don't delete the probes or the proof pages — deduplicate them, which is Move 8.** Every one of
   the 32 proof pages is named by a check, and 85 of 86 probe directories are cited from outside
   `bench/`, so deleting any of them loses a measurement. The single orphan is
   `bench/browser-lock/`, and Move 4 removes it. The recoverable part is the 7 percent that is a
   second copy of something, which is a different operation with a different tool.

---

## How to tell it worked

| Signal | Now | Target |
| --- | --- | --- |
| The checks, on a fresh clone of the main branch | fail, four counts over | pass |
| Do they run without being asked | never | every commit and push |
| Time to check a one-file commit | 6.95s, cannot be narrowed | under 1s |
| `CLAUDE.md` | 1,635 lines, 43 percent of it commands | under 400, no commands |
| `docs/CONSTRAINTS.md` | 7,362 lines, 97 percent diary | under 1,000 |
| Writing rules with a check behind them | 4 of 7 | 6 of 6, `S2` retired rather than left ungated |
| Functions over 50 lines | 145 of 1,771 | drops as files are touched |
| Shouting violations | 13,659, of which 4,328 are exempt and counted anyway | about 4,328, and not counted |
| Proof pages sharing one report definition | 16 of 32 | 32 of 32 |
| Lines repeated across 3+ test files | 8,721 | falls only; a new clone is rejected |
| Limits raised by a merge | 3 times | never, or no limit file at all |

The first three rows are the ones that matter. A check that runs unasked is the only kind that
survives the next merge, and a check slower than a commit gets switched off by whoever is in a
hurry.

**Every row is a number something already prints.** None is a hand-kept figure, which matters
because three successive hand-kept counts in `CLAUDE.md` were wrong, and `docs/PRACTICES.md` P9
exists because of it. The commands behind these rows are `check_style.py --count`, `wc -l`, `vale
ls-config`, and `jscpd`.

---

## Executing this with parallel agents

The dependency graph admits four waves. Nothing inside a wave depends on anything else inside it.

| Wave | Moves | Why they are together |
| --- | --- | --- |
| 1 | 1 | Alone, and blocking. Every other move needs the runner. |
| 2 | 2, 7, 8 | Each needs only Move 1. They touch `scripts/`, the suite, and `bench/` + `www/` — three disjoint trees. |
| 3 | 3, 5, 6 | Each needs Move 2's tools. They touch `CLAUDE.md`, `src/`, and the Vale pack. |
| 4 | 4 | Needs Move 3, because the prose shrink depends on where the commands went. |

**One file is contended and it is the whole merge risk.** `.pre-commit-config.yaml` is written by
Move 1 and appended by Moves 2, 5, 6 and 8. Move 1 therefore creates it with one commented section
per later move, in move order, and each later agent fills only its own section. Two agents editing
adjacent lines of a list is the conflict this avoids.

**A move is not a unit of work.** Move 5 is an afternoon plus a week and Move 4 is three days, so
each splits further: Move 4 by file, since the operations table already names one per row, and Move
5 by step, since step 1 is a configuration change and step 2 is a refactor of `src/abi.mjs`. A whole
move handed to one agent serialises that move's internals and makes a single timeout cost all of it.

**Only one full `scripts/check.py` runs at a time, machine-wide.** The lead owns it. A worker
proving its own change uses `--only <name>`, which gets a fresh browser and survives what a sweep
does not. A worker wanting a clean machine asks for it and waits. `pkill -f "showup-chrome-"` is a
shared weapon that reaches another agent's browser, so no worker runs it;
`bench/m35-touch/probe.py` and `bench/surface-pin/probe.py` hold the machine like a full sweep and
are the lead's to schedule. `docs/PRACTICES.md` P14 carries why a pattern must never decide whether
a run is live.

**Three rules no agent may relax**, because each is an incident here rather than a precaution:

1. **A limit may never be raised to make a check pass.** All three recorded failures of the count
   file were exactly that.
2. **Every control must be shown to fire.** A control that reports a clean run having reached
   nothing is the failure species this repository has shipped six distinct times; `CLAUDE.md`
   §Verification names all six.
3. **A number reported is a number a command printed.** No hand-kept figure, per
   `docs/PRACTICES.md` P9.

---

## Owed: a plan for a health dashboard inside the operating system

**This is a task to produce a plan, not a plan.** Nothing below is scheduled, and no move above
depends on it. It is written down because the moment the eight moves land, every number in the
scoreboard is produced by a command and nothing keeps a history of them — so the question "is this
getting better or worse" has no answer on any particular day.

The ask: the status of the codebase over time, as a dashboard a reader opens in the operating
system itself, beside `top` and `xray`.

### What the plan must resolve

1. **Where the history comes from.** A browser has no git. A time series therefore has to be a file
   somebody generated, and the only honest generator is the harness that already prints each
   number. One line per commit is the obvious shape. **This is the one place in this document where
   append-only is right**, and the reason Move 4 rejects it for prose does not transfer: a metrics
   row has a schema, is never re-read as an explanation of how something works, and cannot be
   matched by an agent searching for behaviour.
2. **How the file reaches `/usr`.** `USR_ENTRIES` in `src/kernel/providerfs.mjs` takes a
   `{ name, path }` row and mounts a repository file into the filesystem, which is the mechanism and
   needs no new capability. The alternative precedent is `buildconf_text()` in `scripts/publish.py`,
   which generates a file at assembly time that the repository does not contain. **The plan must
   choose, and the choice is about whether a developer's tree shows history or only a published
   build does.**
3. **Whether it is one program or a page.** A program in `src/bin/` is one file that may import
   only `/src/abi.mjs`, reaches the system only by syscall, and draws by sending a display list. A
   proof page under `www/` has none of those limits and is also not the product. The ask says
   inside the operating system, so it is a program, and the plan inherits every constraint in
   `docs/PROGRAMS.md`.
4. **What it draws.** `DL_LINE` exists — `a0..a3` are two endpoints, `a4` the colour, `a5` the
   width — so a time series is drawable as a run of segments and the dashboard is not forced into
bars. `DL_TEXT`, `DL_FILL_RECT`, `DL_STROKE_RECT` and `DL_CLIP` cover the rest. What the plan
must price is the op
   budget: a batch is bounded by `DL_MAX_OPS`, derived from `MAX_INLINE`, so the number of points
   on screen has a ceiling that must be measured rather than assumed. `src/bin/top.mjs` already
   prices a live sampler and `src/bin/xray.mjs` a frozen history stepped one record at a time;
   **this is shaped like `xray`, not like `top`** — the subject is a past that does not change, not
   a present that does.
5. **How it avoids becoming a second source of truth.** The scoreboard in this document and the
   dashboard would otherwise be two renderers of one fact, which is the failure this repository
   names first. The dashboard reads the generated file; so does anything quoting a number. Neither
   derives from the other.

### What would make the resulting plan acceptable

The same bar as the eight moves: steps, a **done when**, and a negative control. The control is the
hard part and the plan must name it, because a dashboard is the exact artifact that cannot be
checked by looking at it — an inert chart and a live one are the same picture, which is the rule
`CLAUDE.md` already states about a window manager. A plausible shape is a fixture history with a
known inflection, asserted through `Surface.report()`'s own record of what was drawn rather than
through a screenshot.

**Not in scope for that plan:** making any of these numbers a gate. A gate blocks a commit; this
answers a question about a trend. Conflating them turns a trend line into a limit, and a limit that
can be raised is the artifact Move 2 deletes.

---

## Next action

Half an hour, and it ends in a commit being refused. `pre-commit sample-config` is deliberately not
used: it writes hooks for trailing whitespace and large files, none of which is a rule this
repository has.

```sh
pipx install pre-commit
```

Then write `.pre-commit-config.yaml` with the two checks already under a second — `check_practices`
at 0.07s and `check_modules` at 0.33s — as `repo: local` entries, and run:

```sh
pre-commit install
```

**Then prove it can refuse.** Stage a document with a 101-column line and commit it. The commit must
fail, and the output must name `S6` and the line. A hook that accepts that commit is installed and
inert, which looks identical to one that works.

That is Move 1 steps 1 and 2. The rest of Move 1 is the skill and the workflow; Move 2 opens by
running `check_style.py --fix --apply` for the 10,599 repairs, as its own commit.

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
| **`--fix`** | `scripts/check_style.py --fix` lists the repairs it would make and writes nothing; `--apply` writes them. `S3` is the only rule it may touch, because de-shouting is a case transform and the other two need a sentence rewritten. |
| **clone** | jscpd's word for a block of code that appears in more than one file. Not a copied *file* — a repeated passage inside otherwise different files. |
| **baseline** | A recorded list of the violations that already exist, so a check can pass on them and fail on anything new. The modern replacement for a tree-wide total, because it is keyed by file and rule. |
| **present / record document** | The split Move 6 introduces. A *present* document describes how things are now and may not carry dated headings; a *record* — `MILESTONES.md`, `docs/research/` — exists to say what happened and may. |
| **display list** | How a program draws. It sends the kernel a batch of numbered operations — `DL_LINE`, `DL_FILL_RECT`, `DL_TEXT` — rather than touching the page, because a process holds only integers. |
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
