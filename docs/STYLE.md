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

**Why:** emphasis that is everywhere marks nothing. `scripts/check_style.py --count` measures
12,066 shouted runs over 382 files, and they are not 12,066 things a reader must not miss. The
shouting is in the code and not the prose: 3,094 runs under `src/`, 3,017 under `scripts/`, 75 in
`docs/`. A whole clause goes up in capitals — `src/wm/surface.mjs:102` opens "THE CANVAS FILLS ITS
CLIENT AREA, AND THIS IS NOT A SKIN CHOICE", `src/bin/imgview.mjs:199` "THIS IS NOT A DECODER" —
where the sentence that follows it is the one carrying the reason.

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

## S7 — A manual page obeys the harness's shape, and the length budget is shared

A program's page is `src/doc/<program>.txt`, installed as `/usr/doc/<program>.txt`, and a reader
reads it with `man <program>` (`src/bin/man.mjs`). One page per invocation, which is why the page
length budget below is per page and not per session. A page has two parsers: `man` itself, and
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
`src/doc/taskmgr.txt`'s nine-row column table is invisible to the check, and the `SYNOPSIS` command
forms on 25 pages are invisible for the same reason, which is why they are not defects.

**A two-column row is exactly two spaces, the label, two or more spaces, then the gloss**, matching
`_DOC_KEY_ROW` in `scripts/check.py`. The label is `\S.*?` — non-greedy and **bounded by nothing**.
There is no label-length limit; a 15-character label parses. **One space before the gloss is the
defect**, because `_DOC_ROW_OPENER` admits the line as a row and `_DOC_KEY_ROW` then declines to
match it, so the page documents one more thing than the check asserts. `--negative
doc-row-dropped` is that world.

**The invariant is the separator: two or more spaces before the gloss.** A row whose gloss is one
space away from its label drops out of the expectation with no error. A label may be any length as
long as two spaces follow it, so a page that pads every gloss to one column is obeying a
convention, not the rule. Measured on this tree: a 12-character label matches when two spaces
follow, and 15-character labels in `src/doc/xray.txt` are asserted for the same reason.

**A page MUST wrap at 80 columns**, not S6's 100. 80 is the pty's default `cols`
(`src/kernel/pty.mjs:65`), and a page at 100 wraps on the reader's terminal.

**The length budget is cumulative across every page, not per page.** `src/wm/terminal.mjs:10` caps
the widget at 400 lines and `:122` splices to the last 400. The unit is LOGICAL lines: `:106`
pushes only on `"\n"`, and wrapping is CSS (`src/wm/aero.mjs:404`, `white-space: pre-wrap`), so a
long line costs one line. `scripts/check.py:19887` and `:19911` cat every installed page into ONE
terminal with no clear between, so all pages share the 400. The three existing pages are 221 lines,
about 240 with command echo and prompts, leaving roughly 160 lines for every page still unwritten.

**The last non-empty line is the harness's sentinel** (`scripts/check.py:19479`), so it MUST be a
distinctive full sentence and MUST NOT be a substring of `cat /usr/doc/<program>.txt`.

**Why:** every clause above is a silent failure already present or already reachable.
`src/doc/editor.txt:22` documents `ctrl-shift-S`, a 12-character label, so the page documents 14
keys and the check asserts 13 — measured, and unnoticed because `_landing_docs`' own docstring
records row counts for `files` and `taskmgr` and none for `editor`. The shared budget is the
sharper edge: 32 of this tree's 35 programs have no page, and 32 pages cannot fit in 160 lines. The
fix for a batch that will not fit is a `clear` between cats in `scripts/check.py`, never a page too
short to say what the program refuses.

**Stale when:** `scripts/check.py` clears the terminal between pages, which makes the budget
per-page; or a `man` program exists that pages a doc instead of catting it, which replaces this
whole shape.

**Added:** 2026-12-11.

## Retired

Nothing yet. A rule that stops being true moves here with the date and the reason, keeping its
number.
