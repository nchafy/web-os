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
   **It is not that the page explains nothing.** `FOUND` and `LINKS` get a section of their own —
   `src/doc/debugfs.txt:183`, under a heading naming the two and their asymmetry, and it is the
   best writing about any column in this system. The problem is that it is not where a reader
   looks a head up, which is also why those two are absent from the list above. Part of the fix
   for this page is a re-heading and not new prose.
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

### 6.4 Why `PROCESS` reads empty in the trace — measured, and neither candidate was it

**Superseded by §10.7.** The measurement was taken: the column is not clipped (it gets its full 16
characters at the real table width) and candidate 1 is only half of it. The cause is the history
outliving the `/proc` snapshot it resolves names against, and the fix is to resolve the name at
capture. The two candidates below are kept because ruling them out is part of the reading.

Two mechanisms, both plausible and either sufficient; the measurement said which:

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

Candidate 2 was ruled out by running the real `colFrame` over the real column table at the real
width — `PROCESS` fits 16 of 16 — which is cheaper than a driver and needed no browser. Candidate 1
is the symptom and not the cause; §10.7 carries the cause.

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

A second round moved three more things, and two of them are deletions rather than glosses:

4. **§10.2 and §10.3: five columns measure something this kernel does not record.** The exit record
   carries its call's entry time by a stated decision, so `LAT/ms`, `us/CALL`, `MAX/us` and `TIMED`
   never draw, and the trace's `us` draws `0.0` on every row.
5. **§10.7: `PROCESS` was measured, and it is a fix and not a gloss.** The history outlives the
   `/proc` snapshot; resolve the name at capture.
6. **§11 is the cross-view table the ask is for.** Five facts are drawn in two grids each and three
   are spelled differently in each; two heads cover two facts each.

**What still needs the owner.** Three decisions, in the order they should be taken:

1. **Deleting the five latency columns (§10.2, §10.3).** This is the largest change here and the
   only one that removes a feature. The alternative is to make the kernel stamp its exits, which
   `src/kernel/kernel.mjs:224` priced and refused — a clock read in `reply` costs more than the
   record. Changing that is a constraint decision and not a header decision, so it goes to the
   owner rather than being assumed either way.
2. **Deleting `GEN` and `JOURNAL` (§10.4).** Both are derived facts worth keeping on the wire and
   not worth a column; both deletions are reversible and neither blocks the rest.
3. **`PROG`→`COMMAND`** is the rename most likely to be refused on width (§6.3). If `top` must keep
   a short head there, `CMD` is `ps`'s own alias and costs nothing.

**And two premises in the second round do not hold, which is worth stating plainly rather than
building:** `TYPE` is the filesystem kind and `TARGET` is the mount point, so `TYPE` is not a mount
point under another name; and `FOUND` is this walk's count of names reaching one inode, not every
path in the filesystem, so renaming it `paths` would make a per-row count read as a total. Both are
§10.4, with the lines they were read off.

## 10. The second round of questions, answered against the code

Each answer names the line it was read off. Three of them are not glosses: they are defects the
question found, and §10.2, §10.3 and §10.7 carry their measurements.

### 10.1 The four meters

| Meter | What it divides | Why it behaves as it does |
| --- | --- | --- |
| `ring` | `available / capacity` of the kernel's trace ring | Saturates at 100% on the first lap and stays there. `src/views/syscount.mjs:250` |
| `sampled` | `records / ringWritten` | Records this window folded, over records the ring has ever written. `:284` |
| `in a call` | processes parked in a syscall, over all processes | A live quantity, taken from the open-enter map at report time. `:302` |
| `answered` | `/proc` replies, over `/proc` calls | Live processes only. `:327` |

**Renamed to "trace ring buffer", as asked.** It is the ring in `src/kernel/trace.mjs`, 16 MiB by
`TRACE_FLOOR_BYTES`, and the word "ring" alone names nothing a reader has met.

**`sampled` cannot be made to cover the whole run, and the reason is the ring and not the window.**
The ring has no reader cursor — `src/kernel/trace.mjs:75` states why: a cursor would make `stat` on
`/dev/trace` consume records, and two readers would see disjoint halves of one trace. So a record is
readable until it is overwritten, and overwritten is forever. A window opened an hour into a session
can read every record the ring still holds, which is the newest `capacity` of them; everything
before that is gone from the system, not merely from this reader.

So `sampled` answers one question and it is a real one: **has this window seen enough of the run to
be worth reading?** It is low for two unrelated reasons, which is the vagueness worth fixing rather
than the figure:

- the window opened late, and the records before it have been overwritten;
- the window is reading too slowly, and the ring laps between two samples.

The second is actionable and the first is not. They are already counted apart — `missed` against
`dropped`, `src/views/syscount.mjs:1434-1440` — so the meter can say which it is instead of
publishing one fraction that means either. **Recommended:** keep the figure, label it
`trace coverage`, and draw the cause beside it.

**`in a call` is not a wait time and "syscall wait time" would be wrong.** It is a count over a
count: how many processes are inside a syscall right now, of all of them. No duration is involved,
and none is available — §10.2. The real counterpart is the `D`/`S` share of `ps`' `STAT` column, and
Linux's own name for the quantity is the run-queue line in `/proc/stat`. **Recommended:**
`processes in a syscall`, drawn as `n of m`, which is what the cell already holds.

**`answered` can move in both directions, and no row disappears.** Numerator and denominator are
both over live processes, so when a process exits both drop. A process that had answered every call
leaves a ratio that was 100% and takes its own calls out of the denominator, so the figure moves by
whatever the remaining processes are doing. It is a **live ratio and not a tally**, which is the
thing the word `answered` does not say. **Recommended:** `/proc reads answered`, with the pair of
counts drawn, so a reader sees a ratio move because its denominator moved.

### 10.2 `TIMED`, and why no call has a duration

**Measured.** The four latency columns never draw on a real kernel. `src/kernel/kernel.mjs:223-226`
is explicit, at the one place a call concludes:

> THE EXIT RECORD, written here because `reply` is the one place a call concludes. IT CARRIES ITS
> CALL'S ENTRY TIME, not the exit's: the dispatcher already holds `tIn`, and a clock read here
> would cost more than the record. CONSEQUENCE: SYSCALL DURATION IS NOT IN THE TRACE; order is,
> from the monotonic `seq`.

It is an identity over two call sites, not an inference: the enter record is written with `tIn`
(`:446`, and again at `:480` and `:510` — three dispatch paths), `p.inflight.t` is set from that
same `tIn` (`:445`), and the exit passes `p.inflight.t` (`:228`). So `exit.t === enter.t` exactly,
on every call, through every path.

`src/views/syscount.mjs:1546` tests for it — `if (r.t > had.t)` — and withholds the figure when the
stamp did not advance. The run, over the real `TraceRing` and the real `makeCounter`, with the
records stamped the way `reply` stamps them:

> world        : exit carries the ENTER's time -- the kernel
> calls        : 50 of 50
> timed        : 0
> untimed      : 50
> drawn        : CALL CALLS FAIL FAIL%
> dropped      : LAT/ms us/CALL MAX/us TIMED

and with the exit stamped 0.4 ms later, which is what a fixture does:

> world        : exit stamped LATER -- a fixture
> timed        : 50
> drawn        : CALL CALLS FAIL FAIL% LAT/ms us/CALL MAX/us TIMED

So the question of why `TIMED` needs a caveat has an answer: **it does not**. `TIMED` is
not a caveat on a figure some calls lack. It is a count that is always zero, in a column that is
always dropped, beside three latency columns that are always dropped with it. The only ways to see
any of the four are `--zero-untimed`, where they read `0.0`, and a fixture.

**Recommended.** Delete `LAT/ms`, `us/CALL`, `MAX/us` and `TIMED` from `COLUMNS`, and with them
`columnsFor`'s `timedOnly` branch and the `--zero-untimed` flag that exists to keep them. Four
columns, a column-dropping mechanism, a flag and its negative control all serve a measurement the
kernel does not take. What should replace them is a line saying so: the trace carries **order and
not duration**, which is a fact about this system a reader should be told once rather than left to
infer from four empty columns.

This is the one item here that is cheaper to delete than to document, and it is also the one that
makes the op budget easy: four columns back is most of a row.

### 10.3 `us` in the trace reads `0.0`, which `syscount` declares impossible

**Measured, and sharper than §10.2.** `src/views/strace.mjs:892` is the same subtraction without
the guard:

```javascript
tookAt[i] = (r.t - had.t) * 1000;
```

Over the same 20 calls, stamped as `reply` stamps them, against `syscount`'s counter on the same
records:

> world            : exit carries the ENTER's time -- the kernel
> strace  us cells : 20 paired, values 0.0
> syscount timed   : 0  untimed 20

`syscount` withholds the figure. `strace` prints `0.0`. And `src/views/syscount.mjs:1550-1553` says
what that figure means:

> Without this test the expression differences a value against itself and every latency cell reads
> `0.0`, which `fmtUs`'s docstring four hundred lines up declares impossible and therefore evidence
> of exactly this defect.

`pairCalls`' own `naive` arm is the negative control for an invented duration, and its docstring
says the probe measured it as producing `0.0 us` — *a call that reads as instantaneous*. **The
honest branch produces the same output as its own negative control**, which is why neither the probe
nor the suite can see it: a control that cannot be told from the subject verifies nothing
(`CLAUDE.md`, §Verification, the four species of dead lever).

**Recommended.** Drop the `us` column from the trace and put the same "order, not duration" line in
its place. A reader who sees `0.0 us` on every row of a syscall trace draws a conclusion about the
kernel that is false, and it is the only column here that is actively misleading rather than merely
unexplained.

### 10.4 The filesystem columns

Two of the four premises in the question do not hold, and saying so is worth more than implementing
them.

**`TYPE` is not the mount point.** `src/views/debugfs.mjs:1247` reads `/proc/mounts` as
`type: parts[0], path: parts[1]` — so `TYPE` is the filesystem kind (`opfs`, `tmpfs`, `proc`, `dev`,
`provider`) and **`TARGET` is the mount point**. Both heads are already `findmnt`'s own: `FSTYPE`
and `TARGET`. The fix is to spell `TYPE` as `FSTYPE`, which removes the collision with `T` in the
entries grid at the same time — §11.

**`FOUND` is not all the paths in the filesystem.** `src/views/debugfs.mjs:1225` and
`src/doc/debugfs.txt:186`: it is how many names **this walk** saw reaching **this inode**, per row.
`LINKS` is the inode's own `nlink` beside it. The pair is the reading — `:1199`:

> `LINKS` is the inode's and `FOUND` is this walk's, and the pair is the honest answer.

**The mismatch is already flagged, and the flag is already load-bearing.** A `FOUND` below what
should reach the inode is drawn `<n`, and `:1223` says the mark is the claim and not decoration.
There is also an account of it — `underLinkedIn`, `:1192`. So flagging a row whose `LINKS` and
`FOUND` disagree is already done, and the harder half is done too: the comparison is
against `pathNamesExpected` and not against `nlink`, because a directory's link count is not a count
of paths. `:1173-1176` records what getting that wrong cost — `<1` down the whole column, on a
healthy tree, with `underLinked` equal to the directory count.

**`LINKS` is hard links, not symlinks.** A symlink is `T` reading `l`, with its target drawn in
`NAMES` as `path -> target` (`:1216`).

**The type letters are `ls -l`'s**, from `typeLetter` at `:193`: `d` a directory, `-` a regular
file, `l` a symlink, `?` a type this ABI has no constant for. Not `f` — `-`, which is what `ls -l`
prints.

**There are two `TYPE`s because there are two facts**, and the collision is the naming and not the
data: a filesystem's kind in the mount grid, a file's kind in the entries grid. §11 separates them.

**`BSIZE` is the block size in bytes**, from `statfs` (`:266`, `st.bsize`). **`SIZE` is in bytes and
not in blocks** — `st.size` at `:1108`, and `src/fs/vfs.mjs:484` states it: *a file's size is the
BYTE count of the blob generation the metadata points at*. So `SIZE` is not counted in `BSIZE`s, and
the two grids' `SIZE` columns are the same unit.

**`DEV` has one meaning, not two.** The mount grid's is `/proc/mounts`' `dev=` field (`:1247`) and
the entries grid's is `st.dev` (`:1104`); they are the same device number in the same space, which
is what lets `inoKey` key an inode by `dev:ino` across both (`:189`). So the answer to the
conditional is the second branch: **do not split it, call it the device number**.

**`JOURNAL` is yes on exactly one row, by construction.** `:1274` derives it by joining the mount's
path against `/proc/fsstat`'s `volume`, which `MountTable` guarantees is the one durable filesystem.
So the column is one `yes` and `n-1` `no`s, always, and the question is right that a dedicated
column for it is poor value. It is not redundant with `FSTYPE`, though: `:1256-1259` says a
`type === "opfs"` test here would be a second copy of `MountTable`'s `durable` rule living in a
program, which is the reason it is derived from the kernel's answer. **Recommended:** keep the
derivation, drop the column, and mark the volume's row instead — the fact is "which of these is the
one that survives a reload", which is a property of a row and not a field of it.

**`GEN` is the blob generation, and it is already inside `BLOB`.** `src/fs/vfs.mjs:1164`:
`blobName(ino, gen)` returns `` `${ino}.${gen}` ``. A generation is which **copy** of a file's bytes
the metadata currently points at: an overwrite below the committed size stages a new blob rather
than editing the old one (`src/kernel/store.mjs:6`), so the generation counts copy-ups, and exactly
one of them at a time is the one the metadata names (`vfs.mjs:1161`).

So the blobs grid draws `7`, `2`, `7.2` in three columns — the same two integers twice.
`src/kernel/procfs.mjs:490-494` justifies the redundancy, and the justification is about the
**wire** and not the drawing:

> `ino`, `gen` and `blob` together, and the redundancy is deliberate. `blob` is `src/fs/vfs.mjs`'s
> own `blobName` output — the name the flat directory really uses — and the two integers are
> published beside it so a program draws the parts without taking the composite apart.

That reason is sound and should stand: a program re-deriving `${ino}.${gen}` would be a second copy
of the format. It does not follow that a grid should draw all three. **Recommended:** keep all three
on the wire, draw `INO` and `BLOB`, drop `GEN` — a reader who wants the generation reads it off the
blob name, which is the point of publishing the name.

**`BLOB` is the level under the filesystem abstraction, yes.** It is the OPFS file the bytes are
actually in. Constraint 26 keeps that directory flat and named by inode, and `vfs.mjs:1159` says why
it is not a workaround: a flat inode-named directory is what makes rename O(1) and hard links
expressible. So the blobs grid is the one view in this system that shows storage rather than
structure, and `BLOB` is the right head for it.

**`INO` becomes `inode`, as asked.** No tool spells it `INO` — `stat(1)` prints `Inode`, `ls -i`
prints the number under no head, `find -inum` names it in full.

### 10.5 `WAITED/ms` is not a rate, and the suffix is the whole problem

`src/views/wchan.mjs:353` reads `r.waited`, a duration in milliseconds. The `/ms` is the unit.

But this app spells two different things with one suffix. `CALLS/s`, `READ/s` and `WRITE/s` in
`top` are rates — per second. `LAT/ms`, `MAX/us`, `us/CALL` and `WAITED/ms` are quantities in a
unit. A reader meeting `WAITED/ms` beside `CALLS/s` in the same application reads it as a rate,
which is what the question did.

**Recommended:** reserve `/` for rates. A quantity carries its unit in parentheses, which is
`top(1)`'s own convention (`TIME+`) and bcc `syscount`'s (`TIME (us)`). So `WAITED (ms)`, and
`LAT/ms` and `MAX/us` go with it — except that §10.2 deletes those two.

### 10.6 `STEP` and `SEQ` are both needed, and one of them is misnamed

They are not the same number. `SEQ` is the kernel's record number, `TR_SEQ`, monotonic and wrapping
at 2^32 (`src/kernel/trace.mjs:8`) — it survives the ring wrapping and is how a reader tells which
window they were given. `STEP` is this window's own index, `recordIndex + 1`
(`src/views/strace.mjs:1707`), and it is what the cursor, the keys and `stateAt` are expressed in.

Dropping `STEP` would cost the thing the view is for: a reader scrubs to step N, and `stateAt` says
what each process is inside at step N. A `SEQ` cannot do that job — it is not dense, it does not
start at 1, and after a wrap it is not ordered. Dropping `SEQ` instead would cost the reader the
ability to see that records went missing between two samples, which is the gap `missed` counts.

So: keep both, and name them for what they are. **Recommended:** `STEP` stays — it is this view's
unit and the word is right. `SEQ` becomes `RECORD`, because "sequence" names the ordering and the
cell holds the record's number in it.

### 10.7 `PROCESS` in the trace degrades to `?`, and the cause is the history outliving `/proc`

**Not a clip.** Measured at the real table width, `PROCESS` gets its full declared 16 characters in
the trace grid and 22 in the wait-channel grid, so nothing is being squeezed:

> === strace   table width 760 css px, mono 12 px
>     PROCESS    declared  16  fits  16

The cell is `` `${s.prog}(${s.pid})` `` (`src/views/strace.mjs:374`), so it is never literally
empty. What it reads when the program is unknown is `?`, from `progOf`
(`src/bin/strace.mjs:534-537`):

```javascript
const progOf = (pid) => {
  const row = procs.get(pid);
  return row ? row.prog : "?";
};
```

**The mechanism.** `procs` is a snapshot of `/proc`, refreshed per sample. `records` is a history —
the program keeps what it has already seen and appends what is new (`src/views/strace.mjs:1261`),
bounded by `HISTORY_MAX`. So the history outlives the snapshot: every record belonging to a process
that has since exited resolves through a `procs` that no longer has a row for it, and reads `?`.
The longer the window stays open, the larger that share, which is what *empty most of the time*
describes. `src/views/strace.mjs:1360` is the same gap on the processes pane, where a pid with no
row is fabricated as `{ prog: "?", state: "gone" }` — so the pane already names the condition and
the table does not.

This supersedes §6.4, whose two candidates were a clip mark and a missing status read. Neither is
it.

**Recommended, and it is a fix rather than a gloss.** Resolve the name at **capture** and not at
draw: when a record is first folded the process is usually still alive, so a `pid -> prog` map
populated in the fold keeps the name after the process is reaped. It costs one Map entry per pid
ever seen, against a history already bounded by `HISTORY_MAX`, and it needs no new syscall — the
snapshot is already being read. A row whose process was already gone when its first record arrived
still reads `?`, and should: that is an honest unknown, and it will be rare.

Until then the cell should say which `?` it is. `?` meaning "exited" and `?` meaning "never seen"
are two claims, and `state: "gone"` is the word the pane already uses for the first.

## 11. One name per fact, across the four views

The ask: *if there are columns that are referring to the same thing across views, they should use
the same column header*, and *for the metrics that have real world counterparts adopt the
counterpart, for the other one, use what i've talked about*.

Five facts are drawn in more than one grid today, and three of them are spelled differently in each.

| The fact | Drawn in | Today | One name | Where it comes from |
| --- | --- | --- | --- | --- |
| A process id | `top`, wait channels | `PID`, `PID` | `PID` | `ps(1)`, transcribed |
| The program behind a pid | `top`, wait channels, trace | `PROG`, `PROCESS`, `PROCESS` | `COMMAND` | `ps(1)`, `top(1)` |
| A device number | mounts, entries | `DEV`, `DEV` | `DEVICE` | one fact, §10.4 |
| An inode number | entries, blobs | `INO`, `INO` | `INODE` | `stat(1)` prints `Inode` |
| A size in bytes | entries, blobs | `SIZE`, `SIZE` | `SIZE` | `findmnt(8)`, transcribed |
| The names reaching a row | entries, blobs | `NAMES`, `NAMES` | `NAMES` | no counterpart; already consistent |

**`PROG` against `PROCESS` is the one that costs a reader something.** The same fact — which program
a pid is running — is `PROG` in `top` and `PROCESS` in two views, and in the trace it is drawn
`sh(412)` while `top` draws the pid in its own column. One name and one shape: `COMMAND`, with the
pid in `PID`. The trace has no `PID` column today and should gain one, which §10.2's four deleted
columns pay for several times over.

**Two collisions are the reverse problem** — one head over two facts — and §10.4 resolves both:

| Head | Fact A | Fact B | Resolution |
| --- | --- | --- | --- |
| `TYPE` / `T` | a filesystem's kind | a file's kind | `FSTYPE` and `TYPE`, both `findmnt`/`ls` |
| `SIZE` | a file's bytes | a blob's bytes | one fact, kept as `SIZE` |

### 11.1 The consolidated renames

Everything §3A admitted, plus this round. **Counterpart column cites the tool that prints the
name**; a blank means no tool prints the fact and the name is the owner's own wording.

| View | From | To | Counterpart |
| --- | --- | --- | --- |
| `top` | `PROG` | `COMMAND` | `ps(1)`, `top(1)` |
| `top` | `STAT` | `STAT` | `ps(1)` — kept, transcribed |
| `top` | `KRNL%` | `SYS%` | `top(1)`'s `%sy` |
| `top` | `WIN` | `WINDOWS` | — |
| `top` | `FD` | `FDS` | `lsof`, `ps -o nfds` |
| kernel activity | `CALLS` | `COUNT` | bcc `syscount` — free, same width |
| kernel activity | `CALL` | `SYSCALL` | bcc `syscount` |
| kernel activity | `LAT/ms` `us/CALL` `MAX/us` `TIMED` | deleted | §10.2 |
| kernel activity | `ring` | `trace ring buffer` | — |
| kernel activity | `sampled` | `trace coverage` | — |
| kernel activity | `in a call` | `processes in a syscall` | — |
| kernel activity | `answered` | `/proc reads answered` | — |
| mounts | `TYPE` | `FSTYPE` | `findmnt(8)` |
| mounts | `DEV` | `DEVICE` | — |
| mounts | `JOURNAL` | deleted, row marked | §10.4 |
| mounts | `BSIZE` | `BLOCKSIZE` | `statfs(2)`'s `f_bsize` |
| entries | `DEV` | `DEVICE` | — |
| entries | `INO` | `INODE` | `stat(1)` |
| entries | `T` | `TYPE` | `ls -l`'s first column |
| entries | `LINKS` | `LINKS` | `ls -l`, `stat` — kept |
| entries | `FOUND` | `FOUND` | — kept; it is this walk's count, §10.4 |
| blobs | `INO` | `INODE` | `stat(1)` |
| blobs | `GEN` | deleted | §10.4 — it is inside `BLOB` |
| wait channels | `PROCESS` | `COMMAND` | `ps(1)` |
| wait channels | `WCHAN` | `WCHAN` | `ps(1)` — kept, transcribed |
| wait channels | `WAITED/ms` | `WAITED (ms)` | — §10.5 |
| trace | `SEQ` | `RECORD` | — |
| trace | `PROCESS` | `COMMAND` + a new `PID` | `ps(1)` |
| trace | `RESULT` | `RETURN` | — the owner's "return value", at 6 |
| trace | `us` | deleted | §10.3 |

`RESULT` to `RETURN` and not to `RETURN VALUE`: the column is 14 characters wide and its cells hold
things like `-2 ENOENT`, so a 12-character head would take most of the room the values need.
`RETURN` is the word and it fits. If the full phrase is wanted it belongs in the gloss, which is
what §4 builds.

### 11.2 What these renames cost in width

`COMMAND` is 7 against `PROG`'s 4, and §6.3 measured that `top`'s grid has the room. The three that
need re-measuring before they are built are `BLOCKSIZE` (9 against `BSIZE`'s 5, in a nine-column
grid), `SYSCALL` (7 against `CALL`'s 4) and the new `PID` column in the trace. All three are
cheaper than they look because §10.2 and §10.3 delete five columns between them.

**§10.2's deletion is what makes the rest affordable** and should land first: four columns out of
the kernel-activity grid is most of a row of op budget, and the longer heads are what the budget was
tight for.

## 13. The third round: what was built, and what `FOUND` should be

### 13.1 Latency, by instruction

The owner asked for latency and for time per call, which `src/kernel/kernel.mjs:224` had refused on
a priced argument. The price was re-measured and the argument does not reach the decision.

| What | ns | Against a 14 µs syscall |
| --- | --- | --- |
| `TraceRing.put`, stamp passed in | 2.96 net of loop | 0.02% |
| one `performance.now()` | 31.9, marginal onto a `put` | **0.23%** |
| the two records a syscall already writes | 38.8 (constraint 72) | 0.28% |

The rig reproduces constraint 72's own `put` figure — 8.93 ns gross against its 9.0 — so it agrees
with the measurement it is arguing against. **The comparison in that comment is against the record
and the decision is about the call.** A clock read really does cost 11× the record it stamps, and
0.23% of the call it prices, where the tracing that is already unconditional costs 0.28%.

**And constraint 72 describes a design this tree does not implement.** It states:

> The dispatcher already reads `performance.now()` twice per syscall for its own service
> accounting, so entry and exit hand those two values to the ring and the trace adds **no clock
> read at all**.

The second read exists — `kernel.mjs:451` — and the exit record never received it. So the trace
paid for two reads and spent one.

**The dispatcher's second read cannot be reused, and this is the load-bearing half.** For a
synchronous call it lands one line after `reply`, so reusing it would be free. For a PENDING call
`reply` fires from a promise long afterwards, while `:451` already ran at dispatch — so a reused
value dates every blocking call from the moment it was dispatched and reports it as instantaneous.
Blocking calls are what a latency view exists for. `spent` is kernel **service** time and the new
stamp is **wall** duration; they are two quantities and the parked case is where they diverge, which
is why both reads now exist and neither is the other.

So §10.2's recommendation to delete the four latency columns is **withdrawn**. They draw, they carry
figures, and `us/CALL` is the cell the ask names.

### 13.2 What `(2)` should be: the guard, not the column

§10.3 recommended deleting the trace's `us`. With the kernel stamping its exits that column now
works, so the question becomes what to do about the defect's shape rather than the column.

**The root cause is fixed in the kernel and the guard is added anyway**, at
`src/views/strace.mjs`' `pairCalls`. `src/views/syscount.mjs:1546` already had it — `if (r.t >
had.t)` — and `pairCalls` did not, which is why one view withheld the figure and the other drew
`0.0`. A guard that is only correct because the producer is correct is a guard that will be wrong
once.

What it buys, measured over the same 20 calls:

> world            : exit carries the ENTER's time
> strace  us cells : 0 paired     (was: 20 paired, every one `0.0`)
> syscount timed   : 0  untimed 20

Both views now report *not measured* in that world rather than one of them inventing a zero. The
count is `unstamped`, kept apart from `orphanExits`: one is a record the window never saw, the other
a record it saw and could not price.

### 13.3 `FOUND`: the discrepancy is worth drawing, the raw count is not

**Does anywhere else provide it?** Yes, and only inside a checker. `e2fsck` compares an inode's
link count against the directory entries it found during its own walk and reports the mismatch —
that is its pass 4, and the reading `FOUND` is a live version of
([e2fsck(8)](https://man7.org/linux/man-pages/man8/e2fsck.8.html)). `debugfs(8)` itself has
`ncheck`, which maps inodes to the names that reach them
([debugfs(8)](https://man7.org/linux/man-pages/man8/debugfs.8.html)), and `find -samefile`
enumerates the same set from userland
([find(1)](https://man7.org/linux/man-pages/man1/find.1.html)). What **no** browser prints is a
per-row count of names its own walk happened to see.

That is exactly why it reads as confusing: it is a property of **the walk** sitting in a row of
properties of **the inode**, and nothing in the column says so. `LINKS` is a fact about the
filesystem; `FOUND` is a fact about this program's traversal, and they are side by side in the same
visual grammar.

**Recommended.** Keep the information, drop the column.

- The **discrepancy** is the reading, and it is already drawn: a `FOUND` below what should reach the
  inode gets a `<`, and that mark is the claim (`src/views/debugfs.mjs:1223`). Keep the mark, move
  it onto `LINKS` as a flag on the row, where the fact it qualifies lives.
- The **count** goes in the header gloss and in `NAMES`, which already lists the names the walk
  found — so the number is recoverable by looking at the column that holds the things being counted.
- `underLinkedIn` stays as the account (`:1192`), because a view that draws a per-row mark owes a
  total.

This keeps the one thing `FOUND` was for — *a name lives outside this walk* — and removes the column
that made a traversal statistic look like a filesystem statistic.

### 13.4 The glosses are hover boxes, by instruction

§4's recommendation was a fields screen (option D), with hover rejected as option C. The owner chose
hover, so D is withdrawn and C is built — in a form C did not propose.

**C was rejected as a status-line gloss and that rejection stands.** What is built is a box that
opens under the head, which is a different mechanism: a status line explains a head somewhere else
on the screen, and a box explains it where the reader is pointing.

**It needs no kernel at all, and that is the whole design.** A process MUST NOT draw its own popup
— `.window-body` is `overflow: hidden`, so anything painted outside the client rectangle is cut
(constraint 308), which is why `win_menu` exists. **A column header sits at the top of the window
and this box opens downward over the table**, so it never reaches the edge it would be cut at. The
consequences:

- no `win_create`, no `WMODE_PASSIVE` window, no window fd, no surface budget;
- **no new syscall and no ABI change** — which is the test `CLAUDE.md` sets for input work;
- no second route from a hover into the kernel. The buttonless pointer record the views already
  receive for seam stickiness is the whole input.

`WMODE_PASSIVE` is documented in `src/abi.mjs:691` as *"a tooltip or a status bubble"*, so the ABI
anticipated this and it is deliberately not used: a passive window is the right answer for a bubble
that must leave its owner's rectangle, and this one does not.

**The ops are reserved and not spent.** `GLOSS_OPS` is 14, derived in `src/views/glosses.mjs` from
its own worst case through the renderer's `textOpCount`, and charged into `FIXED_CHROME_OPS`
unconditionally. A box paid for out of slack is a window that draws **nothing** at the moment a
reader points at a head (constraint 293) — on a full table at a mid-row scroll offset, which is the
`PANE_OPS_PER_ROW` incident's exact shape.

**The hit test is `colAtX` and it is a new function beside `colOfX`, not a reuse of it.** `colOfX`
matches a column's left edge within half a pixel, which is what a drag asks; over the head band
every x but eight has no anchor within 0.5 px, so it answers `null` for essentially every point a
pointer can occupy. This is constraint 320 again — a quantizer and a hit test must not be merged.

Measured over the real view at the real width:

> drawn columns : CALL CALLS FAIL FAIL% LAT/ms us/CALL MAX/us TIMED
> every one has a says: true
> head band     : 8 of 8 columns reachable, 871 of 886 px answered
> over the rows : all -1 (no box)
> ops, hovering : 110 against 105, delta 5, ceiling 14

**The two y values are the negative control and nothing is patched**: the same call answers a column
on the head band and `-1` one pixel below the rule, so a band that was not bounded would be visible
as a box over the rows. The 15 px of the 886 that answer nothing are the table's own padding at each
edge.

### 13.5 What is wired and what is not

| Piece | State |
| --- | --- |
| the kernel stamps its exits | done, `src/kernel/kernel.mjs` |
| `pairCalls` withholds an unadvanced stamp | done, `src/views/strace.mjs` |
| the program name survives a reap | done, one definition, both programs |
| `colAtX` | done, `src/views/columns.mjs` |
| `src/views/glosses.mjs` | done, with its own `selfTest` |
| kernel activity: `says` on all 8, hover wired end to end | done |
| the other three views' `says` and wiring | **not done** — 43 of 51 cells |
| `src/doc/debugfs.txt` and `inspect.txt` columns sections | **not done** |
| a registered check | **not done** — `bench/` probe and `scripts/check.py` row owed |
| a browser run | **not done** — two other worktrees held Chrome |

The remaining views are wiring against a module that is built and measured, not new design. The
`says` text for all 51 is already written, in §4.5.

## 14. The fifth round: every rename applied, every cell glossed, no hover wired

The ask, verbatim:

> alright, let's hold of on adding the text boxes yet, but let's put it in the code the short
> descriptions for all of them. but we should make sure all the column renames are done

So §4's hover box stays wired to `syscount` alone, `says` lands on all 51 cells, and §11.1's
renames are built.

### 14.1 What `says` covers now

`scripts/head_inventory.py` is the gate and it reads every cell, not every grid:

| grid | cells | unglossed | undocumented |
| --- | --- | --- | --- |
| `top` `COLUMNS` | 9 | 0 | 0 |
| kernel activity `COLUMNS` | 8 | 0 | 0 |
| `MOUNT_COLUMNS` | 9 | 0 | 0 |
| `NAME_COLUMNS` | 7 | 0 | 0 |
| `BLOB_COLUMNS` | 5 | 0 | 0 |
| wait channels `COLUMNS` | 7 | 0 | 0 |
| trace `COLUMNS` | 6 | 0 | 0 |

51 cells over 44 distinct strings, from 45 — `PROG` and `PROCESS` collapsed onto one `COMMAND`.

**The 21 undocumented were all `debugfs`, and all one absence**: `src/doc/debugfs.txt` had no
`THE COLUMNS` section. It has one now, three tables deep. The first draft of it failed the gate
while reading correctly to a human, because `columns_section` stops at the first unindented line
and the draft opened with a paragraph — so every row below it was outside the section the gate
scopes to. The section's own prose is indented for that reason and the two arguments that follow
it are their own headings.

### 14.2 What the renames cost, measured

`top` is the only grid whose columns are positioned rather than packed, and it is where the cost
landed. `WINDOWS` is four glyphs wider than `WIN` and sits at `fromRight: 0`, so it grows leftward
into `FDS`: **20.36 CSS px of overlap** at the old anchors, priced at size 11 against
`src/kernel/advance.mjs`' own table.

Two ways to pay for it, and the obvious one is wrong:

| | `COMMAND`'s room | tightest gap |
| --- | --- | --- |
| before | 188.0 CSS px | 4.66 |
| push `STAT` left by 27 px | **161.0** — under the declared 180 floor | 4.66 |
| even the right block's gaps | 188.0 — unchanged | 4.13 |

The right block already held **53.71 CSS px of slack across six gaps against 284.78 px of ink**,
distributed 4.66 to 16.89. Repacked to 4.13–4.89 it pays for `WINDOWS` with `STAT`, `PID` and the
program-name column not moving at all. `bench/m26-rates/probe.mjs` is the gate — its `WORST` table
is keyed by head, so a rename that forgot it would have priced a column that no longer exists —
and it reports 20 of 20 with `COMMAND keeps at least 180 CSS px of room  188.0 CSS px`.

`SYS%` gives back 6.62 px, which is why the repack fits at all. `FDS` is free: its worst cell is
`999`, three mono glyphs, exactly as wide as the head.

### 14.3 The five `max` values raised, and the one that stopped being a special case

A head longer than its own `max` clips, because `colInk` uses `max` when it is declared. Five
renames needed the budget raised first:

| table | rename | head | was | now |
| --- | --- | --- | --- | --- |
| mounts | `DEV` → `DEVICE` | 6 | 4 | 6 |
| mounts | `BSIZE` → `BLOCKSIZE` | 9 | 8 | 9 |
| entries | `DEV` → `DEVICE` | 6 | 4 | 6 |
| entries | `T` → `TYPE` | 4 | 2 | 4 |
| wait channels | `WAITED/ms` → `WAITED (ms)` | 11 | 10 | 11 |

**`T` at `max: 2` was the subject of two comments in `src/views/columns.mjs`, and both died with
the rename.** `legibleCharsOf`'s `min` was justified by a column that could never reach
`COL_MIN_CHARS`; `floorsOf`'s cap was justified by a resting box narrower than `colMinBox`. At
`max: 4` — which is `COL_MIN_CHARS` exactly — `TYPE` is neither. No table now declares fewer than
four characters or rests under the floor, which `bench/columns/probe.mjs` asserts per view. Both
guards stay and both comments now say the bound rather than citing a case that is gone: a guard
whose only example has been fixed is still the thing stopping the next one.

### 14.4 What the gates caught

Three renames would have shipped broken and one comment would have shipped false:

- **`bench/syscount/probe.mjs`** failed on `/KRNL%/.test(doc)` — the clause that makes the page
  name what a latency is *not*. The head is `SYS%` now and the needle was the old word, so the
  clause would have gone on passing only while the rename was incomplete.
- **`scripts/check_links.py`** found `MILESTONES.md:4801 -> src/bin/top.mjs:1092` stale: the
  `says` block pushed the cited comment to 1181.
- **`bench/seams/probe.mjs`** and **`bench/inspect/probe.py`** drive seams by id, and a boundary's
  id is `` col:${head} `` — so `col:CALLS`, `col:PROCESS` and `col:WAITED/ms` all moved. These were
  renamed by a script that declares a count per needle and refuses the run when one has drifted,
  which is how 61 prose citations and 23 help-file rows were changed without a silent miss.

### 14.5 What moved in the style ratchet

| rule | before | after |
| --- | --- | --- |
| S1 | 238 | 238 |
| S3 | 14090 | **14095** |
| S6 | 3346 | 3346 |

The +5 on S3 is four new comment lead-ins and one plain-text man-page heading, which is the voice
`CLAUDE.md` models and `src/doc/*.txt` already uses for every section. S6 went to +18 first — the
longer heads pushed eighteen comment lines past 100 characters — and came back to baseline by
reflowing them. The reflow was done by hand after an automated rewrapper refused its own
word-sequence guard twice: once because it was reflowing string literals whose bytes a clause
asserts, and once because the comment markers are tokens too, so any reflow changes the token
count and a naive comparison refuses every correct edit.

### 14.6 Still owed

| | |
| --- | --- |
| the hover box in the other three views | **held, by instruction** |
| a registered check for the gloss | **not done** — `bench/` probe and a `scripts/check.py` row |
| `src/doc/inspect.txt`'s columns section | **not done** — the four tabs are the four views' |
| a browser run of the renames | **done** — see below |

### 14.7 The browser run

Four tabs in a real headless Chrome at dpr 2, reached the way a reader reaches them: the bare URL,
the Inspector icon, then each tab clicked by its own drawn label. The reading is `Surface.runs`,
the renderer's own record, because these tables are painted into a process's surface and have no
elements to query.

**Two clauses per grid and not one.** "the new head is drawn" passes over a table drawing BOTH,
which is what a half-finished rename looks like; "no retired head is drawn" passes over a table
drawing NEITHER, which is what a broken view looks like. The retired set is read from
`git show HEAD~1` rather than written down, so it cannot drift from what was actually renamed, and
the probe refuses when that diff names no head at all.

> kernel activity  drew SYSCALL COUNT                 retired: none drawn
> filesystem metadata  drew DEVICE FSTYPE BLOCKSIZE   retired: none drawn
> wait channels    drew COMMAND WAITED (ms)           retired: none drawn
> syscall trace    drew COMMAND RECORD RETURN         retired: none drawn
>
> 8 of 8 clause(s)

`top` is not in that run: it is a second window with its own positioned grid, and
`scripts/check.py --only m16` already drives it with the heads read off `M.COLUMNS` — passed, as
did `--only m32` at 60 expectations and `bench/inspect/probe.py` at 21 of 21, which includes
`aDragOnAColumnBoundaryNarrowsThatColumn` driving `col:COUNT` by its renamed id.

## 15. The sixth round: the contents, the columns that were two facts, and no hover

The ask, verbatim:

> yes, but the other things are STILL not implemented. like the journal change, the no info boxes,
> removing the latency columns except for 1, go through our conversation history and pick up all
> the missed todo items

Every earlier round renamed heads or reworded prose. This one **removes columns**, which is the
part of §10 and §13 that was argued and then not done. Six columns go, and the hover box §4
designed goes with them.

### 15.1 What was removed, and where each fact went

| Column | View | Why it went | Where the fact is now |
| --- | --- | --- | --- |
| the hover box | `syscount` | the owner decided against it | the `says:` fields stay in the code, read by `scripts/head_inventory.py` |
| `LAT/ms` | `syscount` | "mostly i care about time per call" | `us/CALL`, which is the per-call figure |
| `MAX/us` | `syscount` | same | withheld; `maxUs` stays a row field with no column |
| `TIMED` | `syscount` | "i don't understand why we need the caveat" | the unknown mark in `us/CALL` itself, and `unstamped` on the footer |
| `JOURNAL` | `debugfs` | "crazy to provide it in a dedicated row" | the title's `volume` joined to `TARGET` |
| `GEN` | `debugfs` | "explain it to me" — it needed removing, not explaining | the digits after the dot in `BLOB` |
| `STEP` | `strace` | "do we really need STEP if we have SEQ?" | the title's `step N of M`, and the census loss line for a gap |

`SIZE` became `BYTES` in both `debugfs` tables, which answers "is SIZE in pieces of BSIZEs?" in the
head rather than in a gloss.

### 15.2 Three answers that are not renames

**`FOUND` was not renamed to `paths`.** The owner's instruction was conditional — "so FOUND is just
all the paths in the fs? if so, just call it paths" — and the premise is false. It is a per-inode
count of the names *this walk* reached, so `paths` would promise a complete list where the figure is
deliberately a lower bound. What was built instead is the other half of the same question,
"should we flag files that are present in LINKs and not in FOUND": a disagreeing cell is marked.

**The mark compares against `pathNamesExpected` and never raw `nlink`.** ext2 counts the entries
pointing *at* a directory — its own `.`, each child's `..`, and its parent's name — so a healthy
directory reads `LINKS 4` beside `FOUND 1`. Marking raw disagreement fires on every directory row,
which is the "a mark that fires on every row carries no reading" defect; `--control dirs-by-nlink`
is that world and reports `3 of 6 marked` with two cells inked where one is correct.

**`DEVICE` is one fact and was not split.** The owner asked "so there are two meanings of DEV? we
should split if so. if not, just call it device number." Both columns are the device number that
names a filesystem — one read through `stat`, one out of `/proc/mounts` — so the second branch
applies and both are spelled `DEVICE`.

### 15.3 What the removals cost, stated rather than hidden

- A reader can no longer read the step number of a row that is **not** the cursor's. §10.6 argued
  for keeping both columns on exactly that ground and was overruled; the cursor's own step survives
  in the title.
- `MAX/us` leaving means **every drawn figure is now additive and therefore subtractable**, so the
  two-tally counter's justification rests on `maxUs`, a field no column draws. Worth revisiting as
  its own question.
- `syscount`'s "no per-errno breakdown" note rested on "the grid is width-bound at eight columns".
  That argument is now false and **no replacement was invented** — the man page says the old reason
  no longer holds and that no measured one has replaced it.

### 15.4 Figures that were already wrong, corrected with their measurement

Two comments cited clearances taken from each seam row's `at` — the undragged anchor — where
`seamAt` tests `pos`. For a section seam those differ, so the figures described a geometry the
resolver never sees. Re-measured 2026-12-18 at 900x560 from `pos`, counting only seams whose span
can actually contend for a point:

| | cited | at HEAD | now |
| --- | --- | --- | --- |
| `syscount` last boundary to nearest section seam | 73 px | 94.8 px | 307.0 px |
| `strace` last boundary to nearest section seam | 58 px | 47.1 px | 46.8 px |

Both clear the 17 px two grab zones need in every column. A first reading of this compared `at`
against `at` and reported `strace` at **0.8 px**, which looked like a column boundary swallowed by
a section seam; asking the real `seamAt` over the shared x returned `col:us` for 18 px of y and
`pane` for none of it, so the collision did not exist.

`bench/columns/probe.mjs`' abutting-cells exemption also had no live instance: `0 of 120` pairs
exempt now, and `0 of 144` before these removals, so it guards against the next tight pair rather
than describing a current one. `strace`'s `OPERATION` reaches 505.5 where `RETURN` begins at 518.7;
before the removals they overlapped, 527.9 against 468.

### 15.5 The gates after the round

`bench/columns/probe.mjs` 93, `bench/seams/probe.mjs` 132, `bench/syscount/probe.mjs` 56 with all
seven controls, `bench/fs-observe/probe.mjs` 166 with all ten, `bench/m32-strace/probe.mjs` 52,
`bench/wchan/probe.mjs` 75 — every clause as wanted. `scripts/head_inventory.py` reads 45 cells over
38 distinct strings across all seven grids, 0 undocumented and 0 unglossed.
`scripts/head_provenance.py --strict` exits 0 with no stale row: `SIZE`'s `findmnt(8) --df` entry
was removed because it matched the *string* and not the fact — findmnt's SIZE is a filesystem's
capacity where this is one file's length — and `BYTES` and `us/CALL` are classified against
`stat(1)` and `strace(1) -c`'s own `usecs/call`.

One gate was found dead rather than failing: `bench/fs-observe/probe.mjs`' `--control
headings-on-a-fact-view` carried a needle with a `right: false` field that had already left
`FACT_COLUMNS`, so it exited 2 and had been reaching nothing. Repaired in this round, and it now
moves its two declared clauses.
