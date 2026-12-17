# The programs in `/usr/bin`, reviewed, 2026-12

A review of **every program a reader can run at a prompt**, triggered by a report that `yes`
crashes web-os. The question asked was which of them are worth keeping.

`REVIEW-CODE-2026-11.md` is the implementation pass and is not superseded by this.

## The answer, first

**Nothing is cut.** 35 files in `src/bin/`, 35 rows mounted into `/usr/bin` by
`src/kernel/providerfs.mjs`, and the two sets are equal — there is no program a reader cannot
reach and no mount row without a file:

```sh
# both halves empty, measured 2026-12-11
comm -13 <(grep -o 'name: "bin/[a-z]*"' src/kernel/providerfs.mjs | sed 's/.*bin\///;s/"//' | sort) \
         <(ls src/bin/*.mjs | xargs -n1 basename | sed 's/.mjs//' | sort)
```

So the review found no dead program. **What it found was a broken one**, and `yes` was not
useless — it was the only endless source in the system, which is what makes `yes | head -1`
expressible (`src/kernel/providerfs.mjs:85`), and it is PROOF 1 of `www/m4.html` and PROOF 9 of
`www/m5.html`. Deleting it would have deleted two committed proofs of the SIGPIPE disposition.

**The useful-or-not question turned out to be the wrong cut.** Every program here carries a
header stating its role and, where it departs from POSIX, why — `stat` defaulting to `lstat`,
`uniq` collapsing only ADJACENT lines, `mv` refusing rather than falling back to copy-then-delete.
The axis on which they differ is not usefulness but **whether anything had ever run them at a
prompt**, and that is the axis the reported crash lay on.

## F1. `yes` at a bare prompt took the whole session

- Severity: **high** (the product, reachable by typing three characters at the bare URL)
- Address: `src/bin/yes.mjs` as it was — `WRITE_CAP = 1000000` and `env.write(1, bytes)` per line
- Verdict: **CONFIRMED by measurement**, `bench/m31-bin/probe.py`
- Disposition: **FIXED**, with a control that reproduces it

### The failure

Typing `yes` at the landing desktop's prompt. No prompt ever returns, and the page stops
answering: measured Chrome headless 2026-12-11, **the page took 29.05 s to answer an 8 s poll
loop** and the terminal held 797 characters — its own 400-line cap, so the terminal was never the
problem. Lowering the cap to 10 writes brought the same prompt back **in 0.21 s**, which is what
located the cause in the loop rather than anywhere downstream of it.

### Why it is not a slow program

Every successful write to a pty calls the kernel's `#wakeMasters` (`writeOutput` in
`src/kernel/pty.mjs`), which wakes `term`'s relay; `term` turns ONE `read(master)` into ONE
display list posted to the main thread however few bytes it read (`src/bin/term.mjs:310-320`). A
two-byte write therefore costs one wake and up to one main-thread render, and a cap counted in
WRITES asked for a million of them.

The reader's only stop is Ctrl-C, and that is the trap: SIGINT is fatal by default so the kernel
applies the disposition itself, but the byte has to travel the main thread to get there. **A
program that starves the main thread has taken away the only thing that stops it.**

### Why no registered check saw it

`scripts/check.py` runs `yes` only inside `yes | head -1`, where `head` closes the read end and
the signal kills the writer in two writes. The check asserts the PIPELINE; the defect is in the
program alone. `bench/m4-fs/program.mjs` does not even use this file — it stages its own inline
`yesStage`, so the one harness named in the old header was never exercising it.

### The fix

`yes` writes a `MAX_INLINE` block of WHOLE lines instead of a line, which is what GNU `yes` does.
Measured after: **0.25 s and the prompt returns.**

The reduction is bounded by `PTY_OUTPUT_BYTES` and not by the block: `libos.write` is a
short-count loop and the ring is 16,384 bytes, so a 65,404-byte block is four syscalls and four
wakes rather than one — 8,192 lines per render where the old writer bought one.

Ignoring the write's return is UNCHANGED and is a separate fact from the block size: that is what
keeps the SIGPIPE disposition observable. A pipeline's reader closes during the first block, so
the signal still arrives on write 1 or 2 and the block cannot reach that path.
`src/kernel/pipe.mjs:178-185` gives every PARKED writer -EPIPE and SIGPIPE when the last reader
closes, which is what makes a block-writer die of the signal exactly as a line-writer did.

The cap is now counted in bytes OFFERED rather than written. Advancing by the write's return would
never advance against a sink that refuses every write, and a bound a failing sink turns into an
infinite loop is worse than the one it replaced.

### The control

`bench/m31-bin/probe.py --prove-failure` serves a `yes` that writes a line per syscall and
REQUIRES the run to report it took the session. Measured: **`latencyMs: null`** — the page could
not answer a `page.evaluate("1")` at all, against **1.3 ms** for the fixed program. That is the
reported bug's own shape.

**The control found a defect in itself first, and that is why it is scored rather than trusted.**
Its first version patched only the write and left the byte accounting advancing by a whole block,
so the loop still ran 31 times, wrote 62 bytes, and came back GREEN reporting the FIXED program's
own 2,027,524-byte total. A half-world was indistinguishable from the fix. It patches both sites
now, each behind a STALE AS A RIG guard.

## F2. Nothing had ever run most of these at a prompt

- Severity: **medium** (a coverage gap, and F1 is what was in it)
- Verdict: **CONFIRMED** — F1 is the existence proof
- Disposition: **FIXED** by `bench/m31-bin/probe.py`, which runs all 35

The gap F1 sat in is structural rather than specific to `yes`: the suite exercises programs
through the proofs that need them, so a program is covered in the shape some milestone wanted and
not in the shape a reader types. `bench/m31-bin/probe.py` closes it by running every program in
`/usr/bin` at the real prompt and measuring **the page's own latency afterwards**.

**It is not an exit code.** A program that writes forever has not failed by any test the kernel
applies: the process is alive, the writes succeed, `/proc` is healthy. What is lost is the
reader's ability to do anything next.

### The first clause was wrong, and it would have reported nine working programs as broken

The probe first scored on *did a prompt come back*. Eight programs — `desktop`, `editor`, `files`,
`imgview`, `paint`, `taskmgr`, `term`, `winopen` — open a window and then poll, so in the
FOREGROUND they hold the prompt for as long as they run. That is what every shell does. Scoring on
the prompt called all eight broken and would have buried the one that is not, in a table a reader
was being asked to cut programs from.

The discriminator is the one the reported bug actually destroyed: **the page's own latency.**

**The prediction was nine and the measurement was eight**, which is worth recording because the
ninth was reasoned about and not measured. `sh` was expected to hold the prompt — a nested shell
reads fd 0 forever — and it reads `ok`, because the nested shell prints a prompt OF ITS OWN and
the clause matches it. The clause is right either way; the prediction was not.

| | measured |
| --- | --- |
| all 35 programs, latency range | **0.3 – 2.8 ms** |
| the ceiling a responsive page must stay under | 150 ms |
| the defect (`--prove-failure`) | **could not answer at all** |

**The two populations are three orders of magnitude apart**, so the 150 ms ceiling is not a tuned
threshold and does not need to be.

`took_session` is the verdict and `prompt` is kept as a second reading, because the two together
name which of the three states a program is in.

### The result

```
python3 bench/m31-bin/probe.py      # 35 programs, one page load each, ~13 min
  tookSession: []
  heldPrompt:  desktop editor files imgview paint taskmgr term winopen
```

**No program in `/usr/bin` takes the session.** That is the sentence the review was asked for, and
before `yes` was fixed it was false.

**Every program gets its own page load**, because the failure under test takes the terminal with
it and a second command typed into a flooded widget measures the flood. That is why the probe is
slow and why it is not a registered check.

## F3. `oldhome` has no registered check, and is NOT a removal candidate

- Verdict: **REJECTED** as a cut
- Disposition: **OVERRULED and CLOSED 2026-12-14**

`oldhome` is the only program no registered check names. It is still live: `www/shell.mjs:259`
prints a boot notice that tells a returning reader to run it, so deleting it would leave the
product naming a command that does not exist. It is a one-time migration for a volume seeded when
`SEED_DEST` was `/Users/Default` (`src/kernel/providerfs.mjs:64` says it is in the base on
purpose).

It retires when no volume can still carry that tree, which is **not knowable from here** — a
reader's OPFS is not this project's to survey. So it stays, and the honest statement is that its expiry is
unobservable rather than unmet.

**The owner overruled this finding and asked for the program to be removed.** The cut was taken on
2026-12-14: the program, its page, the boot notice, the kernel's `legacyTree` read and the
`bench/legacy-home/probe.py` gate went together, so the product no longer names a command that
does not exist. The retirement condition above was **not** met and was not claimed to be — the
expiry is still unobservable, and the tree a reader may carry is now unreported rather than
reported. Constraint 339 records the withdrawal beside the measurement that motivated the program.

## F4. `sort`'s one explanatory comment cited an identifier that did not exist

- Severity: **low** (a comment, but the one comment that answers "why can `sort` not stream?")
- Address: `src/bin/sort.mjs:4` — "the bound is `MAX_SLURP` in `std.slurp`"
- Verdict: **CONFIRMED.** `grep -rn MAX_SLURP src/` answered ONE line, that comment.
  `std.slurp`'s bound was an unnamed default parameter, `cap = 8 * 1024 * 1024`
- Disposition: **FIXED** — `MAX_SLURP` is now a named export in `src/libos/std.mjs` and `slurp`
  defaults to it, so the citation resolves

A reader following that comment to find the limit found nothing by that name and a bare literal in
a signature. `STD` is `Object.freeze({ ...std })` (`src/libos/process.mjs:98`), so the export
reaches `env.std.MAX_SLURP` with no registration.

The comment was not wrong about the BEHAVIOUR — `slurp` does cap and does answer -EFBIG — only
about there being a name for the figure. That is the cheapest shape a stale citation has, and the
reason to fix it in the direction of the comment rather than the other way: the name is what the
one explanation of `sort`'s design already assumed.

**Found by verifying the addresses in this document rather than by reading the program.** The row
in the table below was written first, citing `MAX_SLURP`, and the check that every address here
resolves is what failed.

## What the critic found in the fix

A second agent was given the diff, the files and the acceptance criteria, and **not** this
document's conclusion. Six findings; four were in this change and all four held.

| # | Address | Verdict | Disposition |
| --- | --- | --- | --- |
| 1 | `bench/m31-bin/probe.py` — the screen slice | **CONFIRMED** | FIXED |
| 2 | `bench/m31-bin/probe.py` — `--help` text | **CONFIRMED** | FIXED |
| 3 | `src/bin/yes.mjs` — the cap was in BYTES | **CONFIRMED** | FIXED |
| 4 | `src/bin/yes.mjs` — a short write cuts a line | **CONFIRMED**, latent | FIXED |
| 5 | `bench/m30-endpoint/probe.py:557` | not read | **out of scope** |
| 6 | `bench/range-optional/drive.py:283` | not read | **out of scope** |

**3 is the one that mattered and it was a behaviour change nobody had asked for.** The first cap
was 2,000,000 BYTES, which for `y` is the same cap — 2,000,000 bytes is 1,000,000 two-byte lines —
and for nothing else. Measured over `y` / `ab` / `hello`: 1,013,762 / 675,831 / **337,900** lines,
a 3x spread on an argument nobody varies. The cap counts LINES now, and with F7's clamp it answers
**exactly 1,000,000 for every argument**.

## F5–F8. A second pass, routed in by a peer session

The comment-pruning session was handed two findings as its own, established by `git log -S` that
they were mine, verified them against the code, and passed them on with the severity corrected
DOWNWARD. Both held. Two more came out of fixing them.

| # | Address | Verdict | Disposition |
| --- | --- | --- | --- |
| 5 | `src/bin/yes.mjs` — the line cap was never clamped | **CONFIRMED** | FIXED |
| 6 | `bench/m31-bin/probe.py` — `WRITE_CAP` cited in the present tense | **CONFIRMED** | FIXED |
| 7 | `src/bin/yes.mjs` — the docstring's contrast figure showed no contrast | **CONFIRMED** | FIXED |
| 8 | `src/bin/yes.mjs` — the short-write resume was bounded by `block`, not `out` | **CONFIRMED** | FIXED |

**5.** `while (offered < LINE_CAP)` with `offered += perBlock` can only land on a multiple of
`perBlock`, so it overshot by up to `perBlock - 1`: **1,013,762 for `y` (+1.38%)**, 1,002,800 for
`yes hello` (+0.28%). Clamped now; measured exactly 1,000,000 for four argument lengths.

**The peer corrected the severity and was right to.** It had been passed along as "a live
behaviour change"; it is not reachable through a pipeline, because the reader closes the read end
during the first block, so SIGPIPE arrives on write 1 or 2 and the cap is never consulted.
`offered` escapes only on the never-stopped path, which is the report the cap exists to print. **A
wrong number in a diagnostic, not a changed stream** — worth fixing, not worth rushing.

**7 is the one I would not have found, and it is the sharper lesson.** The docstring cited
1,013,762 as what the rejected BYTE cap gave `y`. The LINE cap gave `y` 1,013,762 too —
identically, by block granularity — so the figure offered as the difference *was* the present
behaviour, and a reader checking the default argument would conclude nothing had changed. **A
contrast must be stated on an input where the two actually differ.** Here that is the spread across
arguments, not any single figure.

**8 came out of writing 5's fix.** The clamp makes `out` a prefix of `block`, and the short-write
resume loop still bounded itself by `block.length` — so on the clamped last block it would have
finished the full block and written past the very cap the clamp exists to hold. Found by re-reading
the loop after the edit rather than by a probe, and it is the same unreachable path finding 4 is on.

**4 is latent and was fixed anyway, because the invariant moved house.** `libos.write` is a
short-count loop that returns a partial offset when a sink makes no progress, so a count below
`block.length` is in its contract. The loop advanced past the whole block regardless, which would
splice a half line into the stream — exactly what `blockOf`'s WHOLE LINES note forbids, and
something the old 2-byte writer could not do. Today's pipe and pty both answer `n > 0` or park, so
it is unreachable; it is fixed because the invariant should be kept in this loop rather than
borrowed from two kinds' internals.

**1 would have made the probe lie in the other direction.** The terminal is a sliding window of
400 lines, so its text SHRINKS once a program passes that — and the fixed `yes` emits a million. A
slice from a pre-run byte offset is then empty, the prompt regex cannot match, and a program whose
prompt DID return reads as having taken the session. The same offset is why the old `drew` field
reported `yes` as drawing 860 characters when it wrote 2 MB; it is `screenChars` now, named for
what it measures.

**5 and 6 are in files this change does not touch** and belong to work in flight elsewhere. They
are recorded here and not acted on: each needs its own author.

### The control refused to run rather than prove nothing, twice

Both times the rig was patched, `--prove-failure` caught itself:

1. Its first version patched the write and not the accounting, so the loop still ran 31 times,
   wrote 62 bytes, and came back **GREEN quoting the FIXED program's own total**. A control that
   patches a SUBSET of a derived quantity is indistinguishable from the fix.
2. After finding 3 renamed the accounting line, the control's `STALE AS A RIG` guard **refused the
   whole run** rather than patching a subset silently.

It now patches ONE line — `const block = blockOf(lineBytes)` becomes a block of one line — and
every other quantity is derived from it, so a half-world is not expressible. Measured:
`latencyMs: null`, TOOK SESSION.

## What was checked and found sound

Read in full, with no finding: the departures from POSIX are deliberate and each says so where a
reader meets it.

| Program | The departure, and where its reason is |
| --- | --- |
| `stat` | defaults to `lstat`, the OPPOSITE of GNU — this is the tool for finding out whether a thing is a link at all |
| `uniq` | ADJACENT lines only, which is what keeps it streamable |
| `mv` | `SYS_rename` and never copy-then-delete; refuses across a mount rather than silently copying |
| `sort` | slurps, because sorting cannot emit its first line until it has seen its last; the bound is `MAX_SLURP` |
| `tail` | holds a ring of `want` lines, bounded by the ANSWER and not the input |
| `df` | calls `statfs` and publishes no figure of its own |
| `pwd` | reads `/proc/<pid>/cwd` because there is no `getcwd` — which makes it a CHECK that the cwd crossed `spawn` |
| `grep` | fixed string by default, `-E` for a JS regexp, because POSIX BRE is not JavaScript's syntax |
| `echo` | `-n` only as the first word |
| `kill` | no `%1`; a job spec is the shell's table, so `sh` expands it to a pid first |
| `true` | carries the program contract, being the smallest program that has one |

## What this review does not cover

The windowed programs — `files`, `editor`, `taskmgr`, `desktop`, `paint`, `imgview`, `term`,
`winopen`, `xclip`, `dpkg`, `sh` — were run at a prompt here and asked only whether they gave the
prompt back. **Their own surfaces are not reviewed by this.** `files` alone is 7,619 lines and has
its own milestones; nothing here is evidence about what it draws.
