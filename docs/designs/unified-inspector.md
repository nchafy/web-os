# The unified inspector: what is built, what is left, and what was measured on the way

`src/bin/inspect.mjs` does not exist yet. This file is what the next session needs so that the
remaining work is not re-derived, and what it must NOT redo.

The ask, in the owner's words: *"i feel like these views should all be unified into one single app.
that is, debugfs, arena, wchan, and strace."* With `arena` removed and `syscount` added, the app's
tabs are **syscount, debugfs, wchan, strace** — four, and the owner chose "keep them as commands,
add the unified window", so the four commands stay runnable and the app is a second front door.

## What is built

All four drawings are extracted. `src/views/<name>.mjs` exports `render(state)` — a total function
of a state record that returns a display list and issues no syscall — and `src/bin/<name>.mjs`
imports it and supplies the record. The picture has one definition, which is the half of the ask
that does not depend on the app existing.

`src/views/wchan.mjs` additionally exports `readSample(ctx, now)`. It is the only reader extracted,
and that is deliberate — see §What must not be redone.

The mechanism: `PROGRAM_IMPORTS` in `src/kernel/exec.mjs` names each view file, one entry per file
and never a `/src/views/` prefix, and `src/libos/process.mjs` imports each. Constraint 446 carries
why both halves are required.

## What is left

1. **Three of the four readers — DONE.** `debugfs.reread`, `syscount.sample` and
   `strace.readAnatomy` are all in their views, each handed its capability per call and holding
   none. `syscount.sample` returns and the caller runs `rebuild()`, which was already the control
   flow — an early errno skipped it.
2. **Each is gated, and none was before.** Every probe passed with its reader's write-back deleted:
   `fs-observe` 115 of 115, `syscount` 41 of 41, `m32-strace` 47 of 47, and `--only m36` in 1.55 s
   with no unclaimed console error. Every piece each reading composes was asserted; the composition
   was asserted nowhere. A frozen sentinel passed in as the state is what closes it — a caller
   still holding its own object is a window drawing the previous sample, which is a picture and not
   an error. Breaking a write-back now moves 3, 2 and 1 clause respectively, each verified by
   making the break. Counts: 120, 44, 50.
3. **One reader is left, and the tool refuses it.** `strace.snapshot` — §4 carries its seam.

   `write_reader.py` cleared `syscount.sample` at first. Its window test was a regex over four names
   (`setScroll|visible(|clamp(|paint(`) and `rebuild(` was not among them. It now DERIVES the set:
   a call is entangling when the thing called is a `run()` closure that assigns to something it did
   not declare. A hand-kept list of four names across four programs is the thing that cannot stay
   true.

   **The script REPORTS and does not write** — the move is by hand. It briefly carried an `--apply`
   flag with no writer behind it, which reported three extractions that had not happened and exited
   0; the flag is gone and the argument is now refused.
4. **`strace.snapshot`'s seam, worked out but not cut.** The six entangling sites are all one
   question — *where should the cursor go now that the reading changed* — and they answer it by
   CALLING the window. The seam is to return it instead, as a value the caller switches on. Read
   off `src/bin/strace.mjs` at body lines 61, 69, 158, 159, 162 and 166, the four cases are:

   | When | Today | As an intent |
   | --- | --- | --- |
   | the held step moved under a longer trace | `setScroll(clamp((atAfter - heldRow) * ROW_H))`, else `ensureVisible(atAfter)` | `{kind: "hold", atAfter, heldRow}` |
   | the cursor was trimmed off the front | `step = 0; setScroll(0)` | `{kind: "top"}` |
   | the first reading | last row, bottom scroll, `setLessonScroll(0)` | `{kind: "bottom", rows}` |
   | the list only got longer | `setScroll(clamp(scroll))` | `{kind: "reclamp"}` |

   `publish()` and `readAnatomy()` at body line 166 stay with the caller: the first writes the
   account's cursor fields and the second is already a view function the caller can call.

   **It is the expensive tab and it is not optional.** `inspect` cannot rebuild the composition out
   of the pieces the view already exports — `parseTrace`, `pairCalls`, `stateAt` — because that is a
   second answer to the question `snapshot` answers, which is the duplication this whole split
   exists to remove.

5. **`src/bin/inspect.mjs`.** One window, a tab strip, one event loop. Per tab: call that view's
   reader, then its `render`, then draw. It owns the window, the loop and the cursor; the views own
   the readings and the picture. The tab strip's ops come out of `reserve` — see §The op budget.
6. **A proof page, a registered check and a negative control.** A milestone without a
   failing-capable check is not done (`CLAUDE.md` §Scope), and `audit()` enforces it.
7. **A man page**, at `src/doc/inspect.txt`, with its `USR_ENTRIES` rows.

## The op budget decides the structure, and the obvious two designs both fail

Measured before `inspect.mjs` was written, because both failures are silent.

**A tab strip appended to a view's batch draws nothing.** Each view sets
`ROWS_CAP = floor((DL_MAX_OPS - CHROME_OPS) / OPS_PER_ROW) - 1`, which spends the whole budget of
`DL_MAX_OPS` = 2043 by construction. A batch one op over the limit does not clip — it draws
**nothing** (constraint 293, and `src/views/syscount.mjs:402` says so where it bites). So appending
even a 20-op strip to a saturated batch is a blank window, and `src/views/syscount.mjs` already
records the near-miss: a table at `ROWS_CAP + 1` came to 2077 ops against 2043.

**Two draw batches hide the view's text from every harness.** `Surface.replay` sets `this.runs = []`
at the top of every batch (`src/wm/surface.mjs:176`), so whichever batch is drawn last is the only
one whose text runs a harness can read. `bench/m32-strace/drive.py`'s layout pass reads `Surface.runs`,
and the strip has to be drawn after the view or the view's own `DL_CLEAR` erases it — which leaves
`runs` holding the strip and nothing else. The pixels would be right and the check would go blind.

**So the budget is split, not shared.** The formula above is identical in all four views and is a
fourth copy of one piece of arithmetic. It belongs in `src/abi.mjs` as `rowsCapFor(chromeOps,
opsPerRow, reserve)` — the one module both the kernel and a process may import — with each view
exporting a `rowsCapWith(reserve)` over its own two inputs and keeping `ROWS_CAP = rowsCapWith(0)`
for the standalone command. `render` then takes the cap as a state field rather than reading the
module-scope const, so `inspect` reserves its strip's ops and the standalone path is unchanged.

A reserve passed but not honoured is the inert-lever shape, so the gate is a clause asserting that
a render given a reserve returns a batch at least that many ops shorter, not merely that it returns.

## What must not be redone

**Do not extract the three readers before `inspect` imports them.** A reader with no second caller
is speculative generality, which `docs/CONSTRAINTS.md` and `CLAUDE.md` §Code design both forbid —
"the second caller justifies an abstraction". They are cheap and the tool clears them; extract each
as `inspect` reaches for it.

**Do not give a view an `env` to hold.** A view receives a capability per call and closes over none.
Two renders read `env.pid` and now take a `selfPid` field instead; a reader takes `ctx.env` per
call. A view that stored an env at module scope would be holding one, and that is the line.

**Do not do work at a view's top level.** Every process preloads all four. Measured under node
workers, 31 reps, median, empty module as the baseline: 331 KB of view code inside function bodies
costs **0.16 ms** per worker, and the same 331 KB executed at module scope costs **5.60 ms**. The
rig was shown able to see the cost before the cheap figure was believed. Frozen tables are free.

**Do not route tabs through child processes.** It was priced and rejected, not overlooked. A window
fd IS inherited across `spawn` (`docs/ABI.md` §2) and `winOf` in `src/kernel/calls.mjs` checks only
that the fd is in the caller's table and is `F_WIN` — no owner test — so a child really can draw
into its parent's window. What kills it is the event queue: parent and child would both read one
queue and race for the tab-switch keys, and there is no route from a window event to a child except
a pipe, which means rewriting every program's loop. The extraction is more work and a far simpler
runtime contract.

**Do not merge `run()` wholesale into the view.** It is much less work and it puts the view's event
loop and the tab strip on the same queue, needing a cooperation protocol. One loop, in `inspect`.

## What the extraction cost, so the next one is cheaper

The state record a closure reads off `run`'s scope is the whole risk. A name missed is not a parse
error — both files parse and `node --check` is silent — it is a `ReferenceError` inside a process,
so the window never paints and the program faults with no row filed anywhere.

Three analyses were wrong, in both directions, within an hour:

- Subtracting every name that appears after a dot lost `edges` from `wchan`, which is read both
  bare and as `account.edges`. A dead `wchan` shipped behind 68 green clauses and two passing
  `node --check`s. **A browser found it** — the slowest instrument available and the only one
  looking.
- Dropping template literals whole lost `excludeSelf` from `syscount` and `blobs` from `debugfs`.
- Keeping template literals whole reported `relationships`, `ago` and `ms` as state fields.

No regular expression pairs nested backticks: `` `(?:[^`]|\\.)*` `` stops at the inner opening
backtick and every pairing after it is shifted by one. `code_only` in `scripts/extract_view.py` is a
hand-written scanner for that reason — the same shape as `specifiersIn` in `src/kernel/exec.mjs`,
and for the same reason — and it carries a self-test over all five cases above.

§9 of `bench/wchan/probe.mjs` is the gate that would have caught `edges`: it calls the real `render`
over the real world and asserts the call site passes exactly the fields the drawing reads. The two
clauses have different subjects and both are needed — removing `edges` from the call site fails the
contract clause and NOT the ReferenceError clause, because the probe supplies its own state.

## Two things found on the way that are not this design's

- `bench/syscount/probe.mjs` said `--no-census` was "owed a browser run" because "`paint` is inside
  `run`". Splitting the view made that false: `render` is callable under node, so the limit is now a
  choice. The note says the clause is owed and unwritten.
- `www/m32.html` imported `STRACE_METRICS` from `/src/bin/strace.mjs`. When it moved, m32 did
  not fail — it went **BROKEN after 240 s with `0 expectations`**, with one unclaimed console error
  as the only trace. A reader skimming for red would have seen none.
