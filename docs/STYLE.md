# Writing style

**Normative.** Cite by number in commit messages, review comments and code comments, the way
`docs/CONSTRAINTS.md` and `docs/PRACTICES.md` are cited. This file governs what the writing looks
like: documentation, code comments, commit subjects, and the strings the system shows a reader.
`docs/CONSTRAINTS.md` governs what the system must be, `docs/PRACTICES.md` how the work is done,
and `CLAUDE.md` what the code must look like.

The register is a Linux man page's: third person, present tense, one claim per sentence, and no
more words than the claim needs.

## How this file is used

- A rule MUST carry four things: the rule, **Why** (the measurement or incident, with an address),
  **Stale when** (the condition that retires it), and **Added**.
- `scripts/check_style.py` scores the tree against S1, S3 and S6, and lints this file's own shape.
  S2, S4 and S5 are judgement and are enforced in review, not by a script. **Four rules of seven
  are gated**, and a reader MUST NOT read a clean run as the whole file being met.
- **S4 was tried as a gate and the attempt failed, which is why it is still judgement.** A word
  list for revision-narrating prose — `used to be`, `formerly`, `no longer exists`, `the first
  draft` — found 58 candidates across the tree, and a sample showed most describe the *system's*
  history, which is legitimate and common here: "a desktop that no longer exists" and "a kernel
  still accounting the boxes they used to have" are both states, not revisions. One hit was a real
  violation (`docs/CONSTRAINTS.md:2633`). A gate at that false-positive rate forces wrong edits, as
  a brief demanding a zero S1 count already did by overriding S1's own quotation exemption. The
  English that narrates a document's history is the English that describes a system's.
- **No gate in this repository resolves a `:NNN` line anchor**, so a citation keeps a green run
  after the line moves. That is corpus-wide and not this file's: `scripts/check_links.py` resolves
  the path and stops. It is why four line numbers in S7's first draft were all stale with nothing
  reporting it, and why S7 now cites identifiers.
- The tree is not clean and cannot be made clean in one change. `scripts/check_style_budget.json`
  holds a ceiling per scored rule, and a ceiling may only fall. Raising one is a reviewable diff,
  the way `scripts/check_floors.json` makes a lowered floor reviewable.
- A count quoted in this file is `scripts/check_style.py --count` output, not a hand-maintained
  number. `--list S1` prints the addresses.
- S3 is repaired by `scripts/check_style.py --fix`, which writes nothing without `--apply`. It is
  the only scored rule a machine may touch: de-shouting is a case transform over a span the
  detector already found, while S1 needs the sentence rewritten to lose a pronoun and S6 needs it
  rewrapped. Both are judgement, so `--fix` refuses them rather than guessing.
- **What `--fix` may edit is narrower than what the gate scores, and the gap is the point.**
  `prose_lines` counts a string literal as prose, correctly — a drawn column header is text a
  reader sees — but rewriting one changes what the program puts on screen while every gate stays
  green and the count falls. So the fixer edits comments only, and inside them never a backtick or
  double-quoted span, because a quotation carries the cited thing's capitals and not this file's.
  The parity is computed file-wide: `src/bin/strace.mjs:159` opens a quotation of the program's own
  `STEP SEQ PROCESS / OPERATION RESULT us` header and closes it on the next line, so a per-line
  reader sees two unquoted fragments and silently misquotes the code beside it. Every run the
  fixer refuses is printed with its reason; a silent skip is how a refusal becomes a wrong total.
- Numbers are permanent. A retired rule's number is not reused; retired rules move to §Retired.

## Two departures from man-pages(7), on purpose

[man-pages(7)](https://man7.org/linux/man-pages/man7/man-pages.7.html) is the upstream authority
for the sections of a manual page, and S7 follows it. Two of its rules are deliberately not
adopted here:

- **Semantic newlines are not adopted.** man-pages(7) says "new sentences should be started on new
  lines". This tree wraps at a fixed column instead (S6), measured at 100. Adopting semantic
  newlines would reflow every prose line in the repository, which buries the wording change this
  file exists to make in a whole-tree diff.
- **The 75-column source limit is not adopted.** man-pages(7) says "limit source code line length
  to no more than about 75 characters". The measured convention here is 100 (S6), and rewrapping is
  the same whole-tree diff.

man-pages(7) states no rule about grammatical person. **S1 is this project's own decision**, not a
quotation from upstream.

---

## S1 — Prose MUST NOT speak in the first person

`I`, `we`, `us`, `our`, `my` and `let's` MUST NOT appear in documentation, comments, commit
messages or reader-facing strings. A sentence about the author MUST be rewritten as a sentence
about the system, the reader, or the obligation.

A quotation keeps the words it was written with. A first-person pronoun inside a cited quotation,
or inside a research document's verbatim extract, is the source's and MUST NOT be edited.

**Why:** the voice was the author's and the subject is the system. "We chose a Worker because the
main thread threw" tells a reader who is not the author nothing they can act on; "The kernel runs
in a dedicated Worker: the main thread throws on a blocking wait" is the same fact addressed to
them. `scripts/check_style.py --count` prints the current totals.

**Stale when:** this repository acquires a document whose subject genuinely is its authors — a
CONTRIBUTORS narrative or a retrospective written in the first person by choice. Such a file MUST
be listed in `check_style.py`'s `EXEMPT` with the reason, and this rule narrows to the rest.

**Added:** 2026-12-11.

## S2 — One claim per sentence, and the claim is not restated

A sentence MUST carry one claim. A clause that restates the previous sentence MUST be deleted
rather than softened. Hedging, preamble and a summary of what the document is about to say MUST be
omitted.

A comment that restates the line below it is narration and MUST be deleted — the kernel's own rule,
which says "NEVER try to explain HOW your code works in a comment" and "you want your comments to
tell WHAT your code does, not HOW"
([coding-style §8](https://www.kernel.org/doc/html/latest/process/coding-style.html)).

**Why:** this is what "very little verbal description by default" costs to state as a rule. The
cost of the alternative is measurable: `CLAUDE.md` reached 1,676 lines, with single table cells
over 1,100 characters, and its own §Onboarding prices the reading at about 90 minutes. A document
nobody finishes is a document whose later rules are not in force.

**Stale when:** `scripts/check_style.py --count` reports a mean sentence length under 20 words
across `docs/` and the root documents for three consecutive milestone reviews, at which point the
habit is the default and the rule is restating it.

**Added:** 2026-12-11.

## S3 — Emphasis MUST NOT be shouted in capitals

A run of two or more consecutive all-capital words MUST NOT be used for emphasis. Emphasis MUST
come from sentence structure, from position, or from bold where the format has it.

An identifier keeps its own case: `WITEM_TRAY`, `DL_BLIT`, `MAX_INLINE`, `EEXIST`. An RFC 2119
keyword — MUST, MUST NOT, SHOULD, SHOULD NOT, MAY — is a keyword and not emphasis, and is exempt.
An acronym is exempt.

**A multi-word literal is exempt from the RULE and not from the COUNT, and the two must not be
confused.** A single-word identifier never forms a run, so it never reaches the lint. A string the
tooling draws or prints can be several words — `RECORDS LOST`, `SEQ PID NR NAME KIND`,
`BROKEN DECLARATION`, `PROVED NOTHING`, `STALE AS A RIG` — and `scripts/check_style.py` scores it,
deliberately: its own comment records that S3 and S6 go on scoring a backticked span, because a
shouted identifier is still shouting. The lint cannot tell a drawn string from a shouted sentence,
and nothing could without knowing what the program emits.

**A new `docs/CONSTRAINTS.md` entry MUST be written in sentence case, and the existing shouted ones
stay.** The file's convention through 364 is a shouted headline; everything from 380 on is sentence
case, and that is a deliberate split rather than drift. The argument is the ratchet's: S3's budget
can only fall, so a convention whose canonical form is shouted is a convention nothing new can join
— a reader adding an entry would have to de-shout something unrelated to pay for it. A string whose
canonical form is unaffordable is not a convention any more. The same reasoning retired
`STALE AS A RIG` for new rigs in favour of `Stale as a rig:`, with the ~25 existing ones left alone.
Three readers reached this independently on 2026-12-12 before it was written down once, which is the
cost of leaving it implicit.

So those runs MUST be left exactly as the program spells them, and the budget carries the residue.
Six sit in `MILESTONES.md` today, each verified against the line that emits it —
`src/views/strace.mjs:1270`, `:816`, `bench/m32-strace/drive.py:586`, `:524`,
`bench/mixed-deploy/probe.py:137`. A seventh, `WHAT HAPPENED`, is a renamed column header whose
only surviving occurrence is the rename sentence itself, so lowercasing one side of
`` `WHAT HAPPENED` -> `OPERATION` `` would make the pair incoherent. **Clearing a count by editing
a quotation is the failure this rule is most likely to cause**: a brief demanding zero S1 cost
three recorded data in `docs/CONSTRAINTS.md`, since restored
(`scripts/check_style_budget.json`, `_the_gate_was_once_stricter_than_the_rule`).

**Why:** emphasis that is everywhere marks nothing. `scripts/check_style.py --count` measures
12,181 shouted runs over 394 files, and they are not 12,181 things a reader must not miss. The
shouting is in the code and not the prose. A whole clause goes up in capitals — the comment above
`surfaceControls.noFill` in `src/wm/surface.mjs` opens "THE CANVAS FILLS ITS CLIENT AREA, AND THIS
IS NOT A SKIN CHOICE", and `pngSize`'s docstring in `src/bin/imgview.mjs` opens "THIS IS NOT A
DECODER" — where the sentence that follows it is the one carrying the reason.

**Cited by the identifier the comment sits on, and not by a line number, because this rule has
already lost that bet twice.** `src/wm/surface.mjs:102` was right when it was written and names a
different clause now: a clip field landed above it and pushed it to :138. `scripts/check_links.py`
caught it as a suspect — it times each citation against whether its target was rewritten after the
sentence — which is how a quoted string that rots gets found rather than believed. S7 states the
same rule for the same reason.

This rule's first citation was two `docs/PRACTICES.md` headings, and both had been rewritten to
sentence case before anyone read the rule again. Nothing caught it: `scripts/check_style.py` tests
a `**Why:**` for the presence of an address, never for whether the address still says what is
claimed. So a rule can keep a green lint over dead evidence, and a quoted string is the form of
address most likely to rot.

**Stale when:** the count reaches zero outside the exempt classes and stays there for three
milestone reviews.

**Added:** 2026-12-11.

## S4 — A document MUST describe the present, not its own revision history

A file MUST NOT narrate what it used to say, which milestone changed it, or what an earlier author
got wrong. A decision worth keeping is a fact about the present, stated once.

An incident recorded as a rule's or a constraint's **Why** is evidence for that rule and is
exempt — `docs/PRACTICES.md` and `docs/DECISIONS.md` exist to hold exactly that. The distinction is
whether a reader needs the history to act: a rule's incident justifies obeying it, a header's
changelog does not.

**Why:** the history is in `git log`, which is complete, dated and attributed, and prose is none of
those. `docs/research/` is append-only for the opposite reason and keeps its wording under S1 —
there the record of what was found when is the document's subject.

**Stale when:** this tree stops being version-controlled.

**Added:** 2026-12-11.

## S5 — The system's own strings MUST name what happened

A string a reader sees MUST name the thing that failed and the thing that would fix it. A message
MUST NOT apologize, MUST NOT say "something went wrong", and MUST NOT speak as the program's
author. The kernel's rule applies: "Make the messages concise, clear, and unambiguous"
([coding-style §13](https://www.kernel.org/doc/html/latest/process/coding-style.html)).

An errno MUST be reported by its name. `ENOENT` is a fact a reader can look up; "couldn't find it"
is not.

**Why:** the boot preflight is already written this way and is the precedent — it "refuses with the
name of the missing capability rather than a blank page" (`README.md`). A refusal that does not say
what it wanted is the swallowed-failure defect in a reader-facing coat.

**Stale when:** never, while the system talks to a reader.

**Added:** 2026-12-11.

## S6 — Prose MUST wrap at 100 columns

A prose line MUST be 100 characters or fewer. A markdown table row, a URL, a code fence and an
indented block quote are exempt — none can be wrapped without changing what it means.

**The unit is a character and not a byte, and the two disagree by about a factor of two here.**
`scripts/check_style.py` measures `len()` over decoded text, so it counts characters. `awk
'length>100'`, `wc -L` and anything else reading bytes count an em-dash as three, and this corpus
is full of them: over the authored docs, 474 lines exceed 100 characters and 932 exceed 100 bytes.
A terminal column is a character, which is why that is the unit. The committed ceilings in
`scripts/check_style_budget.json` are character counts, so a figure reproduced with a byte-based
tool reads as a prose regression that did not happen.

**Why:** measured, not chosen. The 95th-percentile line length is 100 in `docs/CONSTRAINTS.md` and
`docs/PRACTICES.md`, 101 in `README.md` and `docs/ABI.md`, and 100 across all comment lines in
`src/**/*.mjs` (972 lines sampled). Two files miss it and both are table-heavy, where the exemption
applies: `MILESTONES.md` at 106 and `CLAUDE.md` at 225. Most of the tree already obeys this; the
rule writes it down so a new file does not have to be guessed at.

**Stale when:** the tree adopts a formatter that owns line width.

**Added:** 2026-12-11.

## S7 — A manual page obeys the harness's shape, and its reader is a terminal that forgets

A program's page is `src/doc/<program>.txt`, installed as `/usr/doc/<program>.txt`, and a reader
reads it with `man <program>` (`src/bin/man.mjs`). A page has two parsers: `man` itself, and
`scripts/check.py`. A page MUST be written to the second one's shape, because it is the one that
can refuse.

Addresses below are identifiers and not line numbers. Four line numbers cited in an earlier draft
of this rule had all moved, and nothing caught it: `scripts/check_style.py` does not resolve a
cited line, so a stale `file:NNN` in this document is invisible to its own lint.

**Landing a page is two edits, both or neither.**

1. `src/doc/<program>.txt`.
2. a `doc/<program>.txt` row in `USR_ENTRIES`, `src/kernel/providerfs.mjs`.

`_landing_docs` in `scripts/check.py` derives three sets — the installed `doc/*` rows, the
`src/doc/*.txt` stems on disk, and the `bin/*` rows — and asserts the installed set equals what is
on disk and names a program. So a page written and never installed is red, which is the defect
that actually happened: 24 pages were committed against 4 rows, and `man cat` answered ENOENT over
a page sitting in the repository.

A `docPathFor(` call in the program is **not** a third edit and nothing asserts it. Four programs
print their own path as a courtesy. An earlier draft of this rule made the call load-bearing and
the check keyed its expected set on that literal; that coupled 25 programs to a harness string, so
it was dropped in favour of the glob.

**A delimiter heading MUST be present**, one of `KEYS` or `OPTIONS` — `_DOC_TABLE_HEADINGS` in
`scripts/check.py`. The earliest one in the file wins, and every two-column row from there to end
of file is harvested and asserted. A table **above** the delimiter is never asserted:
`src/doc/top.txt`'s column table is invisible to the check, and the `SYNOPSIS` command
forms on 25 pages are invisible for the same reason, which is why they are not defects.

**A two-column row is exactly two spaces, the label, two or more spaces, then the gloss**, matching
`_DOC_KEY_ROW` in `scripts/check.py`. The label is `\S.*?` — non-greedy and **bounded by nothing**.
There is no label-length limit; a 15-character label parses. **One space before the gloss is the
defect**, because `_DOC_ROW_OPENER` admits the line as a row and `_DOC_KEY_ROW` then declines to
match it, so the page documents one more thing than the check asserts. `--negative
doc-row-dropped` is that world.

**The invariant is the separator: two or more spaces before the gloss.** A label may be any length
as long as two spaces follow it, so a page that pads every gloss to one column is obeying a
convention, not the rule.

**The wider rule is that NOTHING below the delimiter may be indented two spaces unless it is a
row**, because `_DOC_ROW_OPENER` admits the indent and `_DOC_KEY_ROW` then declines the line, with
no error either way. A one-space separator is one way to reach that; indented continuation prose is
the other, and on this tree it is the only one that has happened at scale.

**Two counts, each with the predicate that produces it, because a bare figure here is a trap.**
Both re-measured 2026-12-12 after merging `origin/main`, over all 38 pages and 217 rows:

| Predicate | All 38 pages | Was, before the fix |
| --- | --- | --- |
| admitted **below the first delimiter**, then declined — what the check harvests | **0** | 37 |
| admitted **anywhere in the file**, then declined — the upper bound | **46** | 96 |

The scoped figure is the one `_landing_docs` acts on, and it is zero: every page now puts
post-table prose at column 0. The unconditional figure is not, and never will be — a `SYNOPSIS`
block is indented two spaces and legitimately is not a row, and it sits above the delimiter on all
34 pages that carry one, so all 46 cost the check nothing.

**That gap is the whole reason both numbers are written down.** Reporting either without its
predicate is what made two sessions disagree for two rounds, each holding a correct measurement of
a different thing. It bites hardest now: a reader measuring unconditionally today gets **46** on a
corpus the harness scores at **0**, and would report 46 silent drops that do not exist. Before the
fix the same confusion ran the other way, 96 against 37.

The figures the rule was written from are kept in the right-hand column rather than deleted,
because the incident is the evidence. All 37 scoped drops were in `src/doc/strace.txt`, whose
post-table prose was indented two spaces; `check_landing` asserted 32 rows over a page documenting
69 and was green. The fix was that page's own un-indent, landed on `origin/main`.

**The two causes are not separable by shape, so no count of each is offered here.** Inserting a
second space after a line's first token turns either into a valid row — `Amber:` as a label with
`the process is...` as its gloss parses exactly as a real one-space row does — so only the
author's intent distinguishes them. A first attempt to count them in `_doc_table_rows`' refusal
message got the split backwards for that reason, and `scripts/check.py` now names both causes and
prints the lines instead.

**A page that answers 0 under the scoped predicate is clean, and every page on this tree does.**
A page MUST keep every line it indents two spaces below a delimiter a row, so the two counts
cannot disagree about it. `src/doc/editor.txt`'s `ctrl-shift-S` was the first instance found and
now parses. `scripts/check.py`'s `DOC_ROW_FIXTURE` is a deliberate fixture of the defect and not a
page, which is why `--negative doc-row-dropped` still has a world to run in with the corpus clean.

**A figure written into a predicate's own comment is a measurement with no re-measurement path,
and it decays while the predicate goes on passing.** `_DOC_ROW_OPENER`'s comment read "111
indented lines and 111 parsed rows, so the count of false positives here is 0" — true when it was
written over 28 pages, false once a 38th page arrived, and read as a guarantee throughout. Three
more figures in the same docstrings were false rather than stale: the chord predicate's match
count, a "no two alike" claim about per-page row counts, and the number of programs that print
their own doc path. A comment MUST record the derivation beside the number — the predicate, the
corpus it ran over, and the date — so the next reader can re-run it instead of trusting it.

`_doc_table_block` runs to end of file on purpose, because `src/doc/files.txt` carries a second
table. So a page cannot end its asserted region, and the indent is the whole test.

**A page MUST wrap at 80 columns**, not S6's 100. 80 is the pty's default `cols`
(`src/kernel/pty.mjs`), and a page at 100 wraps on the reader's terminal.

`lint_man_pages` in `scripts/check_style.py` is the gate, and it did not exist for the first day
this rule did — which is why `src/doc/strace.txt` was written to S6's 100 and is 20 columns over on
81 lines. The bound is READ OUT OF `src/kernel/pty.mjs` rather than restated: a literal 80 in two
files is how the two come apart, and a `cols:` default the gate cannot find is a `SystemExit` and
never a fallback, because a page scored against a width the kernel does not use reports clean and
means nothing. `src/doc/top.txt`'s 11 lines were rewrapped with the words asserted identical, and
the page's sentinel moved from `are kill(2).` to `the verbs here are kill(2).` without breaking
anything, because `_landing_docs` DERIVES the sentinel from the page's own last non-empty line
rather than spelling it.

**The remaining debt is a NAMED page and not a count**, in `MAN_DEBT`. A count says the tree owes
81 lines and not which page owes them. Each row is a ceiling that may only fall and it EXPIRES: a
page that reaches zero overlong lines fails the gate until its row is deleted, which is
`scripts/publish.py`'s `UNFETCHED` shape and for the same reason. `strace.txt` is not reflowed here
because its KEYS and FIELDS tables indent continuations to column 21, so rewrapping the glosses
changes what `_doc_table_rows` parses and `check_landing` asserts — a browser check, owed with the
rewrap beside it.

**The expiry and the derived bound interact in one direction.** If the pty's `cols:` ever RISES,
every debt row reaches zero overlong lines in that same commit, and a satisfied row must be deleted
or the gate fails — so one kernel line turns the gate red on every row at once. That is the
mechanism working, and the reader meets it as "I broke the gate by editing the pty", so the failure
message names the cause rather than only the row.

**There is no cumulative length budget, and an earlier draft of this rule asserted one.** The
belief was that `src/wm/terminal.mjs`'s 400-line cap is shared by every page the harness cats into
one terminal, so each page owed a share of it. What actually loses rows is the harness's read:
`_m15_type` recorded `len(screen)` before typing and sliced `screen[before:]` after, while
`src/wm/terminal.mjs` splices lines off the **front** at `MAX_LINES`, so the screen shrinks as
output is appended and the slice starts past the beginning of the reply.

Measured on a real landing run with the screen length printed per command: 18 consecutive shrinks,
monotonic from 20,781 characters to 11,774, the largest single step 905 characters — about 9.6 rows
at 94 columns. So the loss is continuous and proportional to how much the page scrolls, with no
threshold anywhere, and "clean at 426 lines, three rows lost at 429" was two samples of one
function rather than two sides of an edge. Under a positional anchor no page can grow at all.

`_M15_ANCHOR` in `scripts/check.py` replaces the offset with a tail anchor and reports
`env.unmeasurable` when the anchor is gone. It is a fix to the harness, not scaffolding for a
budget. **A page is sized by what the program refuses, not by a line count.**

**The last non-empty line is the harness's sentinel**, so it MUST be a distinctive full sentence
and MUST NOT be a substring of `cat /usr/doc/<program>.txt`. The test is
`text.count(tail) == 1` over the page's own bytes: a sentinel that recurs makes the harness's wait
satisfiable by the wrong occurrence, and a page whose last line repeats an earlier one reads as
arrived before it is.

**Why:** every clause above is a silent failure already present or already reachable. The indent
is the sharpest: `src/doc/strace.txt` has 37 lines admitted and refused, so `check_landing` asserted
32 rows over a page documenting 69 and was green, measured 2026-12-12 by running
`_DOC_ROW_OPENER` and `_DOC_KEY_ROW` over all 38 pages. The withdrawn budget is the cost of the
opposite mistake: this document asserted a ceiling that does not exist, while `_m15_type`'s
positional slice went on dropping rows off the front of every read — 18 shrinks in one landing run
totalling 9,007 characters.

**Stale when:** `man` pages a doc rather than catting it, which replaces this whole shape; or
`_DOC_KEY_ROW` gains a label-width bound, which makes the separator a width rule.

**Added:** 2026-12-11. The budget clause was withdrawn 2026-12-12 against the measurement above.

## Retired

Nothing yet. A rule that stops being true moves here with the date and the reason, keeping its
number.
