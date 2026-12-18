# Clarifying the column headers — research, plan and design

The ask: make the column headers in the unified inspector understandable, and the ones in `top` with
them.

This file is the research and the design. No code is changed by it. Every figure in it names what
produced it, and the two numbers that would decide the layout are named as measurements still owed
rather than written down as if they had been taken.

## 1. What a reader can reach today

### 1.1 The inventory

Seven grids carry **51 header cells over 45 distinct strings**. Every figure in this section and the
next was produced by `python3 -I scripts/head_inventory.py`, which ships with this design, run
against this tree at `371445f`. It is a report rather than a gate for now; §7.1 carries why, and
what turns it into one.

| Program | Grid | Cells | Heads |
| --- | --- | --- | --- |
| `top` | `COLUMNS` | 9 | `PID`, `PROG`, `STAT`, `CALLS/s`, `KRNL%`, `READ/s`, `WRITE/s`, `FD`, `WIN` |
| `syscount` | `COLUMNS` | 8 | `CALL`, `CALLS`, `FAIL`, `FAIL%`, `LAT/ms`, `us/CALL`, `MAX/us`, `TIMED` |
| `debugfs` | `MOUNT_COLUMNS` | 9 | `DEV`, `TYPE`, `TARGET`, `MODE`, `JOURNAL`, `BSIZE`, `NAMEMAX`, `BLOCKS`, `FILES` |
| `debugfs` | `NAME_COLUMNS` | 7 | `DEV`, `INO`, `T`, `LINKS`, `FOUND`, `SIZE`, `NAMES` |
| `debugfs` | `BLOB_COLUMNS` | 5 | `INO`, `GEN`, `BLOB`, `SIZE`, `NAMES` |
| `wchan` | `COLUMNS` | 7 | `PID`, `PROCESS`, `PGID`, `SID`, `WCHAN`, `ON`, `WAITED/ms` |
| `strace` | `COLUMNS` | 6 | `STEP`, `SEQ`, `PROCESS`, `OPERATION`, `RESULT`, `us` |

`debugfs`' superblock and journal views are not in the table: they already draw
`term` / `value` / `says`, three columns with empty heads (`src/views/debugfs.mjs:583`). That shape
is the precedent §4 builds on.

### 1.2 The explanations are already written, and four of five programs have them

`src/doc/top.txt`, `syscount.txt`, `wchan.txt` and `strace.txt` each carry a columns section —
headed, in all four,

> THE COLUMNS

— with one clause per head. The wording is good, and several entries carry a refusal a one-line
gloss could not. From `src/doc/top.txt` and `src/doc/strace.txt`:

> KRNL% IS NOT CPU EITHER. It is the kernel's own service time: how much of the
> sample the kernel spent inside syscalls on this process's behalf.

> `us`        microseconds between enter and return. An em dash means NOT MEASURED, which is not
>            the same as zero.

**The authoring problem is mostly solved. The reachability problem is not.** Two gaps, both
measured:

1. **`src/doc/debugfs.txt` has no columns section at all**, so **all 21 of its column cells are
   undocumented** on the test that matters — can a reader look this head up where the heads are
   listed. On the weaker whole-page test, 10 of its 17 distinct heads are named *nowhere in the
   page*: `TYPE`, `TARGET`, `JOURNAL`, `BSIZE`, `NAMEMAX`, `BLOCKS`, `FILES`, `T`, `GEN`, `BLOB`.
   Both figures come from `scripts/head_inventory.py`, the second under its `--whole-page` flag.
   The match is word-bounded (`(?<![A-Za-z0-9_/])HEAD(?![A-Za-z0-9_/])`); a bare substring test
   reports `T` as present, because `T` occurs inside other words, and that false negative is why
   §7.1's clause must be word-bounded.
2. **`src/doc/inspect.txt` has no columns section either.** It documents the tabs and says which
   program each one is, so a reader is one hop from the right page — but the unified window is the
   front door the owner asked for, and its own man page answers nothing about its own columns.

### 1.3 The pointer is printed where a GUI reader cannot see it

Each program says its page on stdout at startup — `src/bin/top.mjs:990`,
`src/bin/syscount.mjs:347`, `src/bin/debugfs.mjs:310`, `src/bin/wchan.mjs:304`,
`src/bin/strace.mjs:571`. A reader who typed `top` at a prompt sees it.
A reader who opened `inspect` from its Desktop icon (`src/skel/Desktop/inspect.desktop`) never does.

**So the headers are not undocumented. They are unreachable from the surface a reader is looking
at.** That is what the design has to fix, and it is a smaller problem than rewriting 45 headers.

## 2. Four constraints any answer must hold

Each one is an address, not a preference.

**C1 — the display list is saturated by construction.** A batch may carry `DL_MAX_OPS` = 2043 ops,
and a batch one op over the limit draws **nothing at all** rather than clipping (constraint 293,
said where it bites at `src/views/syscount.mjs:677`, with the near-miss recorded at
`src/views/syscount.mjs:975` — a table at `ROWS_CAP + 1` came to 2077 ops against 2043). Every view
sizes its table to spend the whole budget. `inspect`'s tab strip is only affordable because it
declares its cost — `STRIP_OPS` = 14, `src/bin/inspect.mjs:169`, re-exported at 195 — and each view
is asked for `rowsCapWith(14)`.

**C2 — one draw batch, or the checks go blind.** `Surface.replay` sets `this.runs = []` near the top
of every batch (`src/wm/surface.mjs:236`, inside `replay` at 229), so only the last batch's text is
readable by a harness. A help surface drawn as a second batch would look right and be invisible to
every driver (`docs/designs/unified-inspector.md`, the op budget section).

**C3 — a longer header does not widen its column; it clips.** A column's content width is
`colInk(col.max === undefined ? col.head.length : col.max, size)` — `src/views/columns.mjs:217`.
`max` wins wherever it is declared, which is everywhere in the four views. Renaming `T` (max 2) to
`TYPE` draws `T…`. And the tables are already at their limit: `bench/columns/probe.mjs:1344` records
`strace`'s `us` taking 7 characters of 8 at 900 and 1280 px and `wchan`'s `WAITED/ms` 9 of 10 at
1280 and 1600,

> with no error, no clip mark and nothing out of place

`src/doc/top.txt` prices the same wall for `top`: a tenth column was costed and refused at 46.4 px
out of `PROG`, which is 28 characters of program name down to 20.

**C4 — the header string is the drag seam's id.** A boundary is `col:${head}`
(`src/views/columns.mjs:455`, 354). Renaming a head renames its seam, discards any displacement
stored against the old id, and renames every seam `bench/columns/probe.mjs` addresses by name
(`col:FAIL`, `col:SID`, `col:SEQ`, `col:WAITED/ms`, `col:TIMED`).

### 2.1 What `top`'s legend refusal did and did not settle

`src/bin/top.mjs:930` reads:

> THERE IS NO LEGEND UNDER THE TABLE, AND THE REFUSAL IS LENGTH-BOUND RATHER THAN TASTE-BOUND.
> At the default width the room is `TABLE_W` less a `PAD` at each side, 544 CSS px; a terse
> wording of the keys measures 483.9 px of published advances and a fuller one 556.2 px. A
> legend that can only be written in the space left over is a legend that will be wrong.

**That refusal was about the keys, not the columns.** It is cited here because the width bound it
names applies to any always-drawn row, and because its reasoning — a surface that only fits when
terse will be wrong — is the argument against option B in §3. It is not a prior ruling on this ask.

## 3. The options, priced

### A. Rename the headers — **partly accepted, and the fidelity argument does not hold**

This section first rejected every rename on the grounds that the heads are transcriptions of Unix
tools. **That was checked and it is wrong for most of them.** Counted by
`scripts/head_provenance.py` against the four cited pages:

| | Count | Heads |
| --- | --- | --- |
| Transcribed exactly from a real tool | 7 | `PID` `STAT` `PGID` `SID` `WCHAN` (ps(1)); `TARGET` `SIZE` (findmnt(8)) |
| The real tool spells it **longer** | 7 | `PROG`→`COMMAND`, `FD`→`FDS` (ps(1)); `TYPE`→`FSTYPE`, `DEV`→`SOURCE` (findmnt(8)); `CALL`→`SYSCALL`, `CALLS`→`COUNT`, `LAT/ms`→`TIME (us)` (bcc syscount) |
| No tool prints this header at all | 31 | `KRNL%` `WIN` `CALLS/s` `READ/s` `WRITE/s` `FAIL` `FAIL%` `us/CALL` `MAX/us` `TIMED` `MODE` `JOURNAL` `BSIZE` `NAMEMAX` `BLOCKS` `FILES` `INO` `T` `LINKS` `FOUND` `NAMES` `GEN` `BLOB` `PROCESS` `ON` `WAITED/ms` `STEP` `SEQ` `OPERATION` `RESULT` `us` |

Sources, each read in full rather than from memory: `ps(1)`
<https://man7.org/linux/man-pages/man1/ps.1.html> (standard format specifiers — `comm` and `args`
both print `COMMAND`; there is no `fd` code, `fds` prints `FDS`); `top(1)` §3a
<https://man7.org/linux/man-pages/man1/top.1.html>; `findmnt(8)`
<https://man7.org/linux/man-pages/man8/findmnt.8.html>; bcc's `syscount`, the tool
`src/bin/syscount.mjs` is named for, which prints
<https://raw.githubusercontent.com/iovisor/bcc/v0.30.0/tools/syscount_example.txt>

> SYSCALL             COUNT

**So the argument reverses for the second row.** `syscount` is named for a tool that writes
`SYSCALL` and `COUNT` in full, and this project shortened them. There is no fidelity being
protected there; the abbreviation is a departure from the original, not a transcription of it.
And for the 31 in the third row there is no original at all — an invented abbreviation has nothing
to be faithful to, so the only question left is width.

**What stays, and why.** The 7 transcribed heads are not renamed: a reader who knows `ps` knows
`WCHAN` and `STAT`, and spelling `WCHAN` out as a wait channel explains nothing a reader did not
already not-know — the clause is what they need, not the expansion. **`STAT` is the answer to "why
is STAT shorthanded": because `ps(1)` prints `STAT`.** `PROG`, `KRNL%` and `WIN` have no such
answer.

**What is renamed.** The near-misses, to the spelling their own tool uses, where the width allows:
`CALL`→`SYSCALL`, `CALLS`→`COUNT`, `TYPE`→`FSTYPE`, `DEV`→`SOURCE`, `FD`→`FDS`,
`PROG`→`COMMAND`. Each is a `max` raise (C3) and a seam-id change (C4), and each needs its width
measured against the neighbour it takes room from at 900, 1280 and 1600 px — §6.3 carries that
measurement as owed. `top`'s grid is the tight one: `src/doc/top.txt` already prices a tenth column
at 46.4 px out of `PROG`, so `PROG`→`COMMAND` (four more glyphs, about 26 px) may not fit beside
the seven right-anchored figures and is the first candidate to fall.

**What cannot be renamed into clarity, and keeps a gloss instead.** `KRNL%` and `WIN` are invented
and would need to become a phrase, not a word, to explain themselves — "kernel service time, not
CPU" does not fit a head at any width. `T` is the sharpest case: two characters for a file type,
and `max: 2` means even `TYPE` clips (C3). These are what the fields screen in §4 is for.

**Renaming is therefore not the whole answer and never was.** A head is one word; several of these
questions need a sentence, and three of them need a change to something that is not a head at all
(§4.7).

### B. An always-drawn gloss row under the heads — **rejected**

Costs one text run per column in every paint, against C1, and at `MIN_W` = 220
(`src/wm/window.mjs:41`) there are about 30 monospace characters of room for nine glosses. This is
exactly the shape `src/bin/top.mjs:930` refused: writable only when terse, and wrong when terse.

### C. A gloss for the header under the pointer, in the status line — **rejected**

Attractive because `top` already tracks a hover (`HOVER_INSET`, `src/bin/top.mjs:110`) and because
four programs publish a `columnOfX` — `src/bin/top.mjs:309`, `src/views/strace.mjs:1099`,
`src/views/syscount.mjs:1767`, `src/views/wchan.mjs:1033`. Not `src/views/debugfs.mjs`, which owns
three of the seven grids and publishes no such lookup at all.

**The published lookup answers a different question.** `colOfX` matches a column whose *anchor* is
within 0.5 px of the x (`src/views/columns.mjs:594`); it is the driver's inverse for finding a
column's text run, not a containment test. A hover gloss needs "which column's box contains this x",
which is a short derivation over `colLayout`'s `div[]` but is **new code with its own gate**, not a
free reuse. Rejected for a second reason as well: the status line in `wchan` and `strace` already
carries load-bearing facts — the sample, the park count, the trace share, all visible in the shipped
parked view — and a gloss that displaces them trades one reading for another.

### D. A fields screen, opened on demand — **recommended**

This is what the real tools do, and the precedent is exact.

- `top(1)` binds `f` to Fields Management, whose screen shows, per §3b
  (<https://man7.org/linux/man-pages/man1/top.1.html>),

  > all fields in their current order along with descriptions

  So top's own answer to "what does this column mean" is a screen, not a legend.
- `top(1)` also binds `h` to help: "There are two help levels available. The first will provide a
  reminder of all the basic interactive commands."
- `htop(1)` binds `F1` to its help screen, which names the meters and the colours
  (<https://github.com/htop-dev/htop/blob/3.5.3/htop.1.in>, already cited by `src/doc/top.txt`).
- `ps(1)` carries the other half in its man page
  (<https://man7.org/linux/man-pages/man1/ps.1.html>).
  Its standard-format-specifier table is a code / header / description triple — `pid` / `PID` /
  "a number representing the process ID (alias tgid)." — which is the exact mapping a reader of an
  abbreviated head wants.

It holds every constraint. Nothing is drawn while the screen is shut, so C1 is untouched. With it
open **the rows are not drawn**, so the batch is bounded by the column count (nine at most) rather
than by `ROWS_CAP`, and it is drawn in the view's own single batch, so C2 holds. No head changes, so
C3 and C4 do not apply.

### E. The man page alone — **kept, as the layer under D**

Status quo. It is where the refusals belong, it has no width, and §1.2's two gaps are repairs to it
regardless of which option above is taken.

## 4. The design

### 4.1 Three layers, plus the renames §3A admits

1. **A fields screen in the window**, opened by a key and by a button. One screen per grid, listing
   the columns **and the meters** that view actually drew (§4.6), each with a one-clause `says`.
2. **The man pages**, repaired: `debugfs.txt` gains a columns section covering all 17 of its heads,
   `inspect.txt` gains one that names each tab's columns and points at the tab's own page.
3. **`man <program>`**, unchanged, carrying the refusals and the derivations that do not fit a
   clause.

Beside those three, two things that are not layers: the six renames §3A admits, each priced
separately in §6.3, and the four corrections in §4.7, which are independent of everything above and
can land first.

### 4.2 Where the text lives: one definition

A column entry grows one field:

```js
{ head: "WCHAN", max: 17, of: (r) => r.wchan,
  says: "the call it is parked in" }
```

`says` is the name `src/views/debugfs.mjs`' fact rows already use for this exact job
(`src/views/debugfs.mjs:424`), so this is the project's own word and not a new one. The field sits
on the column entry for the reason `src/bin/top.mjs:112` gives for the column table existing at all:

> the header cannot drift from the cell under it because both read the same entry

A gloss kept anywhere else is a third thing that can disagree with the other two.

**The man page is not generated from `says`, and that is deliberate.** The page says more than a
clause can — the note that `KRNL%` is not CPU runs to a paragraph with a citation — and deriving the
page from the field would delete the refusals. The two are reconciled by a check over the **head
set** and not over the wording (§7.1): every head in a grid must appear in its program's columns
section, and that section must name no head the grid does not draw. That is the invariant; identical
prose is not.

### 4.3 How it draws

A new `src/views/fields.mjs`, which is to a fields screen what `src/views/columns.mjs` is to a grid:
one definition for every view that has one. It exports

```js
renderFields({ columns, title, box, ink, size, scroll })
```

and depends on **`head` and `says` only** — not on `max`, `of`, `x` or `fromRight`. That is what
lets `top` use it: `top` declares its own columns against its own anchors and "reaches no part of"
`columns.mjs` (`src/views/columns.mjs:591`), but it can supply a `{head, says}` pair as easily as
the four views can.

**Stacked pairs, not two columns.** Each entry draws the head on one line and its `says` indented on
the next, and the screen scrolls with the view's existing scroll. A two-column layout reads better
at 1600 px and needs a width threshold to survive `MIN_W` = 220 — and
`~/.claude/rules/verification.md` requires a threshold on a continuous input to carry hysteresis and
to have both edges checked, which is machinery bought for a cosmetic gain. One layout, no threshold,
no edges to check. The cost is admitted: at a wide window the screen is a narrow strip of text.

**Only the columns the view drew.** `debugfs` withholds `NAMEMAX` when every mount agrees
(`dropWhenUniform`, `src/views/debugfs.mjs:274`) and `syscount` withholds its last four when no call
is timed (`src/doc/syscount.txt:28`). The screen must be built from `columnsFor(v, list)` —
`src/views/debugfs.mjs:254` — and never from the whole table, or it explains a column that is not on
screen. This is the same subset rule `colSeams` already holds (`src/views/columns.mjs:339`).

### 4.4 How it opens

- **`?`** on every view. Free: no `KEYS` table in `src/views/*.mjs` or `src/bin/top.mjs` binds it.
- **`F1`** as a second binding, which is htop's. `WKEY_F1` is specified in the ABI
  (`src/abi.mjs:542`) and **already carried end to end**: `src/wm/winhost.mjs:85` maps `["F1",
  WKEY_F1]` into `KEYSYM_BY_KEY`, and `keysymForKey` (`src/wm/winhost.mjs:92`) is exported so a
  check can assert the mapping without dispatching a key. No program binds the verb, so the work is
  a `KEYS` row and not a transport. What is **unmeasured** is whether the browser delivers the press
  or claims it for its own help; §7.2 clause 6 settles that, and if it does not arrive the binding
  is dropped rather than shipped dead.
- **A `?` button on the title row**, hit-tested beside the existing live/paused box. The button is
  what makes the key discoverable; without it, `?` is a feature nobody is told about. It follows
  `wchan`'s declared pair exactly — `transportBoxFor` and `inTransport`
  (`src/views/wchan.mjs:1035`) — for the reason stated there:

  > a control drawn in one place and hit-tested in another is a live-looking button that does
  > nothing, which this project treats as the defect

In `inspect`, the key belongs to the **strip**, beside Tab and `q` (`src/doc/inspect.txt`, the
section on which key belongs to whom), so one press explains whichever tab is up and the four views
do not each answer it. The four standalone commands bind it in their own `KEYS` tables.

### 4.5 The glosses

Transcribed from the man pages where a man page has them, so the shipped clause and the page cannot
start out disagreeing. The `debugfs` rows marked new have no page to transcribe from and are derived
from the code, cited per row; those are the ones to check hardest.

`top` — from `src/doc/top.txt`:

| Head | `says` |
| --- | --- |
| `PID` | the process id |
| `PROG` | the program it is running |
| `STAT` | spawning, running, zombie or dead |
| `CALLS/s` | syscalls per second |
| `KRNL%` | the kernel's own service time, not CPU |
| `READ/s` | bytes read per second |
| `WRITE/s` | bytes written per second |
| `FD` | open file descriptors |
| `WIN` | windows it owns |

`syscount` — from `src/doc/syscount.txt:19`:

| Head | `says` |
| --- | --- |
| `CALL` | the syscall, by the kernel's own trace name |
| `CALLS` | completed calls, counted at the exit record |
| `FAIL` | completed calls that returned -errno |
| `FAIL%` | `FAIL` over `CALLS` |
| `LAT/ms` | total wall time inside the call, timed calls only |
| `us/CALL` | the mean, in microseconds |
| `MAX/us` | the slowest single call that was timed |
| `TIMED` | how many of `CALLS` had a measurable duration |

`wchan` — from `src/doc/wchan.txt:28`:

| Head | `says` |
| --- | --- |
| `PID` | the process id |
| `PROCESS` | the program, indented under its parent |
| `PGID` | its process group, set with setpgid |
| `SID` | its session |
| `WCHAN` | the call it is parked in |
| `ON` | the resource it waits on: a pipe, a pty, a window, a pid |
| `WAITED/ms` | how long it has been in that call |

`strace` — from `src/doc/strace.txt:49`:

| Head | `says` |
| --- | --- |
| `STEP` | which record this is, counting from 1 |
| `SEQ` | the kernel's record number; survives the ring wrapping |
| `PROCESS` | the program and its pid when the snapshot was taken |
| `OPERATION` | the call as a sentence: an enter, or its exit |
| `RESULT` | what came back; a refusal is by errno name |
| `us` | microseconds between enter and return |

`debugfs` — every row new, derived from the code at the line cited. **One row per drawn column,
not per distinct head**, because four heads appear in two grids and mean different things in each:

| Grid | Head | `says` | From |
| --- | --- | --- | --- |
| mounts | `DEV` | the device number this mount answers to | `src/views/debugfs.mjs:1247` |
| mounts | `TYPE` | what is mounted: opfs, tmpfs, proc, dev, provider | `src/views/debugfs.mjs:1247` |
| mounts | `TARGET` | the path it is mounted at | `src/views/debugfs.mjs:1247` |
| mounts | `MODE` | rw or ro | `src/views/debugfs.mjs:1247` |
| mounts | `JOURNAL` | whether this mount is the journalled volume | `src/views/debugfs.mjs:1274` |
| mounts | `BSIZE` | the block size statfs publishes | `src/views/debugfs.mjs:1275` |
| mounts | `NAMEMAX` | the longest name allowed; shown when mounts disagree | `src/views/debugfs.mjs:274` |
| mounts | `BLOCKS` | blocks the filesystem reports | `src/views/debugfs.mjs:1277` |
| mounts | `FILES` | files the filesystem reports | `src/views/debugfs.mjs:1278` |
| names | `DEV` | the device the inode lives on | `src/views/debugfs.mjs:1219` |
| names | `INO` | the inode number | `src/views/debugfs.mjs:1220` |
| names | `T` | the type letter: d, f or l | `typeLetter`, `src/views/debugfs.mjs:1106` |
| names | `LINKS` | names the filesystem says reach this inode | `src/doc/debugfs.txt:185` |
| names | `FOUND` | names this walk saw; a lower bound, marked `<` | `src/doc/debugfs.txt:186` |
| names | `SIZE` | the inode's size in bytes | `src/views/debugfs.mjs:1228` |
| names | `NAMES` | the paths that reach it | `src/views/debugfs.mjs:1306` |
| blobs | `INO` | the inode these bytes belong to | `src/views/debugfs.mjs:1301` |
| blobs | `GEN` | the blob's generation | `src/views/debugfs.mjs:1302` |
| blobs | `BLOB` | the file its bytes live in, named by inode | `src/views/debugfs.mjs:1304` |
| blobs | `SIZE` | the blob's own size on the volume | `src/views/debugfs.mjs:1305` |
| blobs | `NAMES` | the paths reaching that inode, or a dash if the walk missed it | `src/views/debugfs.mjs:1306` |

**The four repeats are the argument for §4.2, not an inconvenience.** `DEV` in the mount table is
the device a mount answers to (`src/views/debugfs.mjs:1247`); in the directory listing it is the
device the inode lives on (`:1219`). `SIZE` is the inode's in one grid (`:1228`) and the blob's own
in the other (`:1305`). A gloss keyed by head string would have to pick one and be wrong in the
other grid — which is exactly why §4.2 puts `says` on the **column entry**. Counting that way, the
work is **51 glosses, one per drawn column**, not 45 per distinct head.

`LINKS` and `FOUND` are the two that already have prose, and it is load-bearing:
`src/doc/debugfs.txt:183` heads three paragraphs with

> FOUND IS A LOWER BOUND AND LINKS IS NOT

which the clause above only points at. That asymmetry is the argument in §4.2 for not generating the
page.

### 4.6 Four of the questions are not about columns at all

`ring`, `sampled`, `in a call` and `answered` are **meters**, not heads — the census bars in
`src/views/syscount.mjs`' `METERS` (`:244`), each with an `id`, a `label`, a `frac` and a figure.
The fields screen must therefore cover a view's meters as well as its columns, which makes
`renderFields` take two lists rather than one. They are the hardest labels in the window, because
each names a ratio and the label names only its numerator.

| Label | What the bar is | What it is not | From |
| --- | --- | --- | --- |
| `ring` | how full the kernel's trace ring is: `available / capacity` | not how much this window read. **It saturates on the first lap and stays full**, so what moves is `overwritten` beside it | `syscount.mjs:246` |
| `sampled` | what this window read of what the ring has ever written | not clamped to 100%: a window opened an hour after boot can never cover what came before it | `syscount.mjs:279` |
| `in a call` | processes parked inside a syscall, over all processes | a state, not a coverage — which is why it is the one meter in a different ink | `syscount.mjs:302` |
| `answered` | `/proc`'s replies over its calls, **live processes only** | not the system's lifetime total: an exited process's counters are reaped with it | `syscount.mjs:327` |

`TIMED` is a column and does belong in §4.5: how many of `CALLS` had a measurable duration.

**A unit belongs in the gloss wherever the question was "measured in what".** `BSIZE`, `SIZE` (both
grids) and `BLOCKS` are bytes and blocks respectively, and none of the three says so today. The
glosses in §4.5 are amended: `BSIZE` "the filesystem's block size, in bytes", names-grid `SIZE`
"the inode's size in bytes", blobs-grid `SIZE` "the blob's size on the volume, in bytes", `BLOCKS`
"blocks the filesystem reports, of `BSIZE` bytes each".

### 4.7 Four items are defects or wordings, and a gloss would not fix any of them

A fields screen explains a label. It cannot rescue a line that should not be drawn, a question that
leads, or a sentence in the wrong register. These are separable changes and each is cheap.

**1. The futex line goes.** `src/views/wchan.mjs:1351` draws

> every park is Atomics.wait on the SAB: re-arms every 50 ms, gives up after 3 missed heartbeats
> at 10 ms

on every paint. It is true, it is derived from the ABI's own constants, and **it is the same
sentence whatever the window shows** — it does not vary with the sample, so it carries no reading.
That is this project's own test for a permanent zero (`src/views/syscount.mjs:266`: "a permanent
`dropped: 0` trains a reader to stop reading the line"), applied to prose instead of a figure. It
belongs in `src/doc/wchan.txt`, which already explains the park. Removing it returns a whole row to
the table and takes `FUTEX_Y` with it.

**2. `% of the trace is mine` needs saying in words.** `account.minePct` is
`records with this window's own pid / all records` (`src/views/wchan.mjs:1088`) — the observer's own
share of what it is observing, which is the honest disclosure `src/doc/top.txt` already makes in
prose, in the paragraph telling a reader that the window appears in its own table and measures
itself. The figure should stay and the phrasing
should not: `12% of these records are this window's own` says the same thing without a first person
or a possessive pronoun, and matches the de-first-person pass already in the backlog.

**3. `Blocked on what` is a leading question and no shipped tool asks one.**
`src/views/wchan.mjs:1499` heads the relationship pane with `Blocked on what — …`. A heading in the
interrogative tells a reader what to wonder rather than what they are looking at. `lsof` heads the
same relation `NODE`, `ps` heads it `WCHAN`, `findmnt` heads a relation `SOURCE` / `TARGET` — all
nouns. The row is a pair of ends, so the noun is the relation: **`Waiting on`**, with the same
two tails (`4 of 7 with both ends named`, `nothing is waiting on a named resource`). One word,
no behaviour change.

**4. `OPERATION` should read as a call, not as a narration.** `sentenceFor`
(`src/views/strace.mjs:956`) builds `calls readdir(fd 8)` on an enter and `readdir returns` on an
exit. `strace(1)` itself writes `readdir(8) = 0`, and the verb form is this project's invention.
Proposed: the enter row reads `readdir(fd 8)` and the exit row `readdir(fd 8) returns`, dropping
`calls` entirely — `OPERATION` is already the column saying that this is an operation.

**The exit row is the work.** An exit record carries `r0` and **not** the arguments
(`src/views/strace.mjs:968`), so `readdir(fd 8) returns` needs the enter's `arg0`, which means
reading it off the pair. That route already exists and is already used — `took` on the same row is
derived from `tookAt[recordIndex]`, which is `pairCalls`' output — so this is reusing the pairing,
not building one. Two consequences to hold: an exit whose enter is outside the window has no
argument to print and must fall back to `readdir returns` rather than inventing one, and
`ARG0_IS` only knows the first argument of some calls (`:958`), so the bare `readdir()` form has to
stay legal.

## 5. What this costs

| Piece | Size |
| --- | --- |
| `says` on 51 column entries | one line each, five files |
| `says` on `syscount`'s 4 meters (§4.6) | one line each, one file |
| the four corrections in §4.7 | a deleted line, two rewordings, one `sentenceFor` change |
| the six renames in §3A | a `max` raise and a width measurement each (§6.3) |
| `scripts/head_provenance.py` | **written, shipped with this design** |
| `src/views/fields.mjs` | one renderer, about 120 lines with its docstring |
| the key, the button, the state flag, per view | five programs |
| `debugfs.txt` and `inspect.txt` columns sections | two man-page sections |
| `scripts/head_inventory.py` | written, shipped with this design |
| the gates in §7.2, and registering the inventory in `scripts/check.py` | §7 |

A day's work, most of it the glosses and the gates, if the measurements in §6 come back where §4.3
assumes. Longer if the `MIN_W` reading forces a layout other than stacked pairs.

## 6. The measurements this design is still owed

Neither is written down above as if it had been taken.

1. **The stacked screen at `MIN_W`.** At 220 px the client box is 220 less two pads. The longest
   `says` in §4.5 is `NAMEMAX`'s at 57 characters, with `ON`'s at 56 behind it; at size 11 the
   monospace advance is about 6.63 px (derived from `colInk(8, 10) = 48.24`,
   `src/views/columns.mjs:190`), so that clause wants about 378 px and must clip at any width this
   screen will see. What is owed is the measurement of how many characters survive at 220 px and
   whether a clipped `says` is still a reading or is noise — and, if it is noise, whether the screen
   refuses to draw below a width rather than drawing a wrong one.
2. **The op count with the screen open.** Asserted to be far under `DL_MAX_OPS` because the rows
   are not drawn, but a run is not one op. `textOpCount(len) = 1 + Math.ceil(len /
   DL_TEXT_BYTES_PER_OP)` with `DL_TEXT_BYTES_PER_OP = 24` (`src/abi.mjs:1993`, 1997) — a header
   record plus data records — so the 57-character `says` is **4 records**, not 3, and a stacked
   entry is its head run plus that. Nine entries are not free. Measure before the `rowsCapWith`
   reserve is assumed untouched.

**`src/bin/inspect.mjs:91` says "a text run packs 20 code points per record" and the ABI says 24.**
The ABI is what `textOpCount` divides by and what `STRIP_OPS` = 14 reconciles against (`2 + 4 * (1 +
textOpCount(19))` with `LABEL_MAX` = 19), so the comment is the stale one. It is out of this
design's scope and is recorded here rather than left for the next reader to re-derive.

### 6.3 What each admitted rename costs in width

Six renames in §3A, each lengthening a head. **A longer head does not widen its column** (C3), so
each needs its `max` raised and the room taken from a neighbour, measured at 900, 1280 and 1600 px
the way `bench/columns/probe.mjs` already measures the tables. Owed per rename, not as one figure:

| Rename | Extra glyphs | The neighbour it takes room from |
| --- | --- | --- |
| `CALL`→`SYSCALL` | 3 | `syscount`'s table, which already clips `CALL` to 15 of 16 at 900 and 1280 px |
| `CALLS`→`COUNT` | 0 | none — same length, so this one is free |
| `TYPE`→`FSTYPE` | 2 | `debugfs` mounts, `max: 12`, so it fits inside the declared width |
| `DEV`→`SOURCE` | 3 | `debugfs` mounts, `max: 4` — needs a raise to 6 |
| `FD`→`FDS` | 1 | `top`, right-anchored at `fromRight: 26` beside `WIN` |
| `PROG`→`COMMAND` | 3 | `top`, the one left-anchored column that absorbs the slack |

`CALLS`→`COUNT` costs nothing and should land first. `PROG`→`COMMAND` is the one most likely to be
refused: `src/doc/top.txt` records a tenth column costing 46.4 px out of `PROG` and taking the
program name from 28 characters to 20, so this grid has the least to give.

### 6.4 Why `PROCESS` reads empty in the trace — unmeasured, two candidates

Reported by the owner and **not yet reproduced**, so no fix is proposed. Two mechanisms, both real
and either sufficient; the measurement must say which:

1. **The cell says `?`, not nothing.** `progOf` answers `"?"` for a pid absent from the snapshot's
   process list (`src/bin/strace.mjs:536`), and `procListAt` fabricates a row with `prog: "?"` and
   `state: "gone"` for a pid seen only in the trace (`src/views/strace.mjs:1360`). A trace holds
   records from processes that have since exited, so `?(4)` is the expected cell for those — which
   is what `src/doc/strace.txt:51` already documents. If most records in a snapshot are from exited
   processes, most of the column is `?`.
2. **The cell is clipped away.** `PROCESS` declares `max: 16` and draws
   `` `${s.prog}(${s.pid})` ``, and `bench/columns/probe.mjs` records that `strace` declares more
   characters than its width holds — `SEQ` draws 8 of its declared 10 at every width. A `PROCESS`
   squeezed under `OPERATION`'s 44 would show the clip mark and little else.

The two are told apart by reading the cell text rather than looking at it: `Surface.runs` carries
what was drawn, so a driver can say whether the column holds `?(4)`, a clip mark, or nothing.
**Candidate 1 is a documentation and gloss problem; candidate 2 is a width defect.** They have
different fixes, which is why this is a measurement and not a repair.

## 7. The gates

A milestone without a failing-capable check is not done (`CLAUDE.md`, the scope section). Each
clause below names how it is made to fail.

### 7.1 The inventory check — written, and red today

`scripts/head_inventory.py` ships with this design. It scans every `*COLUMNS` grid in
`src/bin/top.mjs` and `src/views/*.mjs` and checks each head against its program's man page.

**It exits 0 as a report and 1 under `--strict`, and `--strict` is red at `371445f`** — all 21
`debugfs` column cells outside any columns section, and no `says` field on any of the 51. It ships
as a report, not yet registered in `scripts/check.py`, because a script that failed the tree on
arrival is pressure to weaken the script rather than to write the missing section. Registering it is
the last step of the work, not the first, and this design is what commits to it.

Four clauses, each with the lever that makes it fail. Every control below was run.

1. **Every column entry has a non-empty `says`** — per column, not per grid. Red now for all 51.
   **Control:** glossing exactly one of `top`'s nine leaves 8 reported; a per-grid test reports 0,
   which is the first version of this script and the reason the clause is spelled per entry. An
   empty `says: ""` does not count as glossed.
2. **Every head appears in its program's columns section**, matched **word-bounded** —
   `(?<![A-Za-z0-9_/])HEAD(?![A-Za-z0-9_/])`, and scoped to the indented run under the heading
   rather than to the whole page. Two controls, both run:
   - Replacing `documented` with a plain `head in text` makes `T` report as documented and changes
     **only** `T`, while `LINKS` stays true under both. The boundary is load-bearing and the clause
     is not vacuous.
   - Deleting each page's columns section turns **every** head of that program red under the scoped
     test — 9/9 for `top`, 8/8 `syscount`, 7/7 `wchan`, 6/6 `strace` — against 5/9, 1/8, 4/7 and 2/6
     under a whole-page match. A whole-page clause would have survived the exact deletion it exists
     to catch, which is why the scoping is the correctness of this check and not a refinement.
3. **A grid the scanner cannot read refuses rather than passing.** `GRIDS` is hand-kept and
   `GRID_RE` is anchored, so a new module or an `export const` would otherwise yield no grids and
   every clause over them would pass by never running. **Controls:** rewriting one declaration to
   `export const` is refused by name; a grid parsing to zero headed entries is refused; a partial
   parse is refused by reconciling the entry count against the head count. That last one is not
   hypothetical — a `\{[^{}]*\}` entry scanner silently lost `wchan`'s and `strace`'s `PROCESS`
   columns, the two whose `of` holds a template literal, and reported 49 cells of 51 with no error.
4. That man page names no head its grid does not draw, so a section cannot outlive the column it
   describes. **Not yet written** — it needs the columns sections to parse against, which §4.1
   layer 2 supplies.

### 7.2 The screen

5. `?` on every tab and in every standalone command draws the screen, and the batch carries one text
   run per drawn column — read off `Surface.runs`, which proves it is in the last batch (C2).
   **Negative control:** draw it as a second batch; the run count falls to the screen's alone.
6. `F1` either arrives at the process or the binding is dropped. `keysymForKey`
   (`src/wm/winhost.mjs:92`) already maps it and is exported so the mapping can be asserted without
   dispatching a key, so the clause is about the browser and not the transport: it must report which
   keysym was delivered, so a dead binding cannot ship green.
7. The screen lists exactly `columnsFor(v, list)` and not the whole table. **Negative control:**
   pass the full table on a uniform `NAMEMAX`; a row appears for a column no grid drew.
8. With the screen open the rows band is not drawn and the op count is under the cap with
   `rowsCapWith`'s reserve honoured. **Negative control:** draw the rows as well.
9. The screen is checked at `MIN_W` = 220 and at 1600 px, both edges, per the layout rule.
10. The `?` button's draw and its hit test are one declared pair, asserted by pressing the drawn
    box; `wchan`'s `transportBoxFor` / `inTransport` clause is the model. **Negative control:** move
    the box and leave the test.

### 7.3 The ratchet

`scripts/check_floors.json` is a flat map of page name to a minimum expectation count — `"m18": 38`
and so on — read by `floors()` at `scripts/check.py:1311`. The clause counts above are additions to
whichever page gates the screen; lowering a floor is a reviewable diff and none is needed here.

## 8. What must not be redone

- **Do not restore the claim that the heads are Unix transcriptions.** It was in the first draft of
  §3A and it is false for 38 of 45: `scripts/head_provenance.py` is the count, and for
  `CALL`/`CALLS`/`LAT/ms` the tool `syscount` is named for spells the same thing LONGER. A rename
  is priced by width (C3) and by its seam id (C4), and by nothing else.
- **Do not rename one of the 7 transcribed heads.** `PID`, `STAT`, `PGID`, `SID`, `WCHAN`, `TARGET`
  and `SIZE` are what `ps(1)` and `findmnt(8)` print, and a reader who knows those tools reads them
  already.
- **Do not fix §4.7's four items with a gloss.** A line that carries no reading, a leading heading
  and a narrated call are not explained by explaining them.
- **Do not add an always-drawn gloss row.** `src/bin/top.mjs:930` refused the same shape for the
  keys on a measurement, and the width has not changed.
- **Do not reuse `columnOfX` as a containment test.** It matches an anchor within 0.5 px
  (`src/views/columns.mjs:594`) and answers `null` for a pointer between anchors. Three views each
  held a wrong copy of that lookup once already, which is why it is a function rather than three
  repairs.
- **Do not generate the man page from `says`.** It deletes the refusals, which are the part of the
  documentation a clause cannot carry (§4.2).
- **Do not put the fields renderer in each view.** One subject, one module, per
  `src/views/columns.mjs`' own argument: a column boundary and a pane divider cannot be allowed to
  behave differently, and neither can two fields screens.
- **Do not do work at `src/views/fields.mjs`' top level.** Every process preloads every view: 331 KB
  inside function bodies costs 0.16 ms per worker and the same bytes at module scope cost 5.60 ms
  (`docs/designs/unified-inspector.md`, the section on what must not be redone). Frozen tables are
  free.

## 9. Open for the owner

The owner's own list of questions is what this design is now built from, and it moved three things:

1. **§3A reversed in part.** The claim that the heads are Unix transcriptions was checked and is
   false for 38 of 45. Six renames are admitted, priced in §6.3; `CALLS`→`COUNT` costs nothing.
2. **§4.6 exists because four of the questions were not about columns.** `ring`, `sampled`,
   `in a call` and `answered` are meters, so the fields screen covers both lists.
3. **§4.7 exists because four items are not missing glosses.** The futex line should go, two
   wordings should change, and `OPERATION` should read as a call rather than a narration.

**What still needs the owner.** `PROCESS` reading empty (§6.4) is unreproduced here and has two
candidate mechanisms with different fixes — whether the cell shows `?`, a clip mark or nothing is
the one thing a screenshot of the actual window would settle in a second, and it is worth asking
for before any of §6.4 is built.

And `PROG`→`COMMAND` is the rename most likely to be refused on width (§6.3). If `top` must keep a
short head there, `CMD` is `ps`'s own alias and costs nothing.
