# The order of work for a map, and where each step is gated

> **Scope.** This is the ORDER. `docs/designs/maps.md` is the design and carries every *why*; this
> file cites it rather than restating it, so a decision has one definition. Where the two disagree,
> the design is right and this file is stale.
>
> Nothing here is implemented. Paths that do not exist yet are named in that design's scope block.
>
> **Every step sits inside procedure 9** (`docs/PROCEDURES.md:454`). Its steps 2 and 7 are a
> person's by construction — no check can tell a requirement that was agreed from one that was
> assumed, or a review that happened from one that was declared.
>
> **Revised after the design's second critic round** (`maps.md` §13). Three of that round's eleven
> findings were numbers the design had published with a measurement beside them, and two of them
> moved this plan: step 1 grew a rig it thought it was inheriting, and step 2b's first task stopped
> being code.

## 1. Why this is five units and not two milestones

The design's §10 names M39 and M40. Sequencing them turned up three more units that cannot sit
inside either — and the third, 0b, was found by the critic round rather than by sequencing.

| # | unit | why it is separate |
| --- | --- | --- |
| 0 | **The kill switch** | One capability decides whether the renderer exists at all, and it is unmeasured. Everything downstream is wasted if it fails |
| 1 | **The measurements** | Three constants a reader meets — the window cap, the settle interval, the surface size — are derived from a browser frame figure that does not exist. Writing them first is committing to a cost nobody priced |
| 0b | **The object budget** | D-t. `DOBJ_BUDGET_BYTES` is 32× too small against `SURFACE_MAX_PX`, so no program can paint one eighth of its own legal surface. It is a defect in the ABI that predates the map, it blocks three of four screen sizes outright, and it is one derived constant plus a control |
| 2a | **The window cap** | D-p and D-r. Shared window-manager code every other program's windows pass through. A map milestone could go green while every other window mis-clamps |
| 2b | **M39, a tile reaches a process** | The delivery path. Independent of 2a |
| 3 | **M40, the map draws** | Depends on 0, 1, 2a and 2b |

0b is parallel with 0 and 1 and must land before 2a, since the cap's shape depends on which frames
are expressible. 2a and 2b are parallel. Everything else is a chain.

**The order is risk order, which is this repo's rule and not a preference** (`CLAUDE.md` §Scope:
"the riskiest assumption is tested first, which is why M0 is one day and comes before anything
else").

## 2. Step 0 — the kill switch, before anything else is built

**The question.** Can a process `ctx.fill()` a path, `ctx.fillText()` a string, and `getImageData`
the result, on an `OffscreenCanvas`, inside the M6-stripped realm, under the live CSP, in Chrome
**and** Firefox?

**Why it is first and alone.** The design's §5 has no fallback: the display list has no path op, so
in-process rasterization is the whole renderer. Constraint 318 proved `createImageBitmap` plus
`getImageData` and did **not** prove `fill` or `fillText`. P6 requires the second engine *before* a
design rests on a capability, not before the milestone is reported done.

**The shape.** The smallest page that spawns a real process which fills one path, draws one string,
reads the pixels back, and prints what it got — not a harness. Minutes to read, not a day to build.
The fuller probe in step 1 can absorb it afterwards.

**The gate.** It must be run in both engines. A green Chrome run alone has cost this project five
milestones (`CLAUDE.md` §Verification).

**If it fails.** `fill` reachable but `fillText` not → §5.4 becomes the only label path and M40
shrinks; proceed. Neither reachable → **the live-tile design is dead as designed**, and the fallback
is the arm D-a rejected: a tile archive shipped in the repo, which §12 deliberately keeps open as
"the cheaper milestone and the better fallback". Stop and re-decide with the owner rather than
inventing a third path.

## 3. Step 0b — the object budget, as its own change

**Lands:** `DOBJ_BUDGET_BYTES` in `src/abi.mjs` becomes `SURFACE_MAX_PX * 4`, derived rather than
written; its docstring stops borrowing the surface budget's argument and states the relation; a
`selfTest` row asserting the budget covers one maximum surface; a `docs/CONSTRAINTS.md` entry; and
whatever `THUMB_CAP` moving does to `src/bin/files.mjs`' committed expectations.

**The control is the floor itself.** Set the budget below one `SURFACE_MAX_PX` surface and a
program cannot paint its own legal surface — demonstrable with a frame, not an assertion over a
constant. `src/abi.mjs:4126` already asserts one object may not exceed the whole budget, so the
collision shape exists to copy.

**What it does not do.** It does not make a maximized 4K frame legal. That refusal is `-EFBIG` from
the per-object ceiling crossed with `DOBJ_CAP` and strips-divide-height, measured at 1.55× the
ceiling at the most favourable legal strip count, and no budget figure reaches it. Anyone reading
this plan as "raise the budget and the cap is unnecessary" has the arithmetic backwards.

**It must land before 2a**, because which frames are expressible decides what the cap is for.

## 4. Step 1 — the measurements that produce the constants

Four probes. None writes product code. Each exists because a number a reader meets is currently a
guess.

| probe | the question | what it produces |
| --- | --- | --- |
| §9.2 | What does an MVT decode cost in-process, both engines? | Whether a pan is interactive or a slideshow |
| §9.3 | What does a real browser frame cost at 760×520, 1024×768 and 1520×1040 device px? | **D-p's window cap** and **§11.1's settle interval** |
| §9.4 | Do the hosts still answer as §3 measured? | A committed probe, per path and not per host |
| §9.5 | How many tiles does a real pan pull? | Whether D-i's budget numbers are right |

**§9.3 is the one with two constants hanging off it**, and it must measure the *chunked* rows and
not only the free one. D-o's whole claim is that a recopy paid once per gesture may be affordable
where the same recopy paid per frame is not, and nothing in the design separates those two.

**§9.3 also has to be run against the corrected shape table, not the published one.** The design's
first table priced a phone, a tablet and a 4K desktop in syscalls; all three are refusals. The
largest legal chunk-free surface near the default window is 842×576, and 789×540 honouring a
reserve of four objects. A probe aimed at a box the kernel answers `-ENOMEM` measures the refusal
path and reports a number for the render path.

**§9.4 owes its whole rig and does not extend `bench/coep-tiles/`.** An earlier version of this plan
said it does. That rig cannot start: its `probe.py` launches two scripts that are not in the
directory and the page it drives is in the missing `../webxp` sibling. So the host probe is a new
`bench/` directory with its own isolation assertion, its own fallback-stub control, and its own
second-engine arm — and **D14's citation moves to the commit that holds the old rig**, per this
repo's rule that a stale probe is deleted and its measurement cited by sha.

**The trap in this step is the control-that-cannot-move**, which this repo has documented in six
species (`CLAUDE.md` §Verification). A probe that reports a number over a world the rig never built
reads exactly like a probe that passed. Each of these four owes a control that is shown to fire.

## 5. Step 2 — two gates before a line of product code

### 4.1 The security reading

`builder-security` loaded and followed as policy, and ARCC queried, **before** the rows exist and
not after. The design states it: adding outbound origins to the one privileged realm that reaches
the network is the same question `docs/LEARNING-MODE.md` already names for a bucket policy.

Two origins, three rows (§4.2), and the distinction is load-bearing: `ofmrelief` shares
`ofmvector`'s host, so it is a reviewable row under D-j and not a new origin for this gate.

**No gate script. This one is a reading, and skipping it is invisible.**

### 4.2 Three answers owed by a person, and step 2a cannot start without the second

**Two of the three were answered on 2026-12-18**, and both answers changed what gets built rather
than only unblocking it.

| open question | answer | what it changed |
| --- | --- | --- |
| §11.2 — what a capped `WST_MAX` means on a small screen | **D-r and D-s** | The cap is an AREA with the aspect ratio preserved, so both phone orientations sit under it and the small-screen case stops existing. Where it binds, Maximize is drawn disabled |
| §11.3 — the map's share of the 8 MiB | **D-t** | The 8 MiB is itself the defect. Raised, derived from `SURFACE_MAX_PX`, as unit 0b. The map's 6 MiB is 9.4% of the derived figure against 75% of the shipped one |
| §11.1 — what a settle is | **still open** | Blocks step 3's detector, not 2a. Both candidate answers have a known failure in this tree |

**D-p was re-put at the same time and reaffirmed.** The alternative is the one `src/bin/doom.mjs`
demonstrates — a bounded surface inside a freely-growing window, stretched by the browser, needing
no window-manager code and deleting 2a entirely. The owner chose the cap with that cost stated, so
2a stays and its 64 committed expectations are accepted risk. **The recomputation then showed the
two are complementary**: raising the budget is what makes a phone, a tablet and a retina laptop
expressible at all, and the cap is what keeps a reader off the shapes that have none.

## 6. Step 2a — the window cap, as its own change

**Unblocked by D-r and D-s.** The cap is an **area** with the work area's aspect ratio preserved,
not a maximum width and height — which is the shape the underlying `w * h * 4` constraint actually
has, and which removes the phone carve-out rather than adding one. Where the cap binds, **Maximize
is drawn disabled** and the grips stay live.

**Lands:** a seventh `WIN_SET_*` in `src/abi.mjs` with its `selfTest` row; the field and its
enforcement in `src/kernel/wins.mjs`; the clamp, `boxForState`, the caption button and the grips in
`src/wm/window.mjs`; the snap arming test; a `docs/ABI.md` row.

**Default 0 means no cap**, so every existing window is unchanged by construction — the discipline
`mut` and `sinks` already use in `src/kernel/synth.mjs`.

**The kernel owns the number and the page applies it.** An earlier draft of the design had this
backwards and concluded the cap must be enforced kernel-side. It cannot be:
`src/kernel/wins.mjs:179`-`:181` states that the page clamps and the kernel records geometry
without computing it, and `src/kernel/calls.mjs:1133` says the page owns the clamp and reports
back what it did. So the cap is a *bound the kernel publishes and the page enforces* — the same
authority that already owns `MIN_W`/`MIN_H`, not a second one. A kernel-side cap could only refuse
after the illegal frame was laid out, which is one rubber-band correction per grip sample.

**Four enforcement points, and three of them are not `clampBox`.** This is the finding that sizes
the change:

1. `clampBox` itself, for a floating box.
2. **`apply()` bypasses `clampBox` for every docked state** — `src/wm/window.mjs:411`-`:414` sets
   `placed` to the docked box directly. A cap enforced only in `clampBox` leaves `WST_MAX`
   uncapped, which is the one state the cap exists for.
3. **`WIN_SET_BOX` validates only that the extents are non-negative**, so a program asks for any
   box it likes.
4. **Five routes reach Maximize**: the caption double-click, the caption button, `Ctrl+ArrowUp`,
   the taskbar row and a Snap drag to the top edge. Under answer (c) each owes a disabled state.

**Two more obligations the first draft missed.** There is no `.title-box:disabled` or
`[disabled]` rule in `src/wm/aero.mjs`, and its `:hover` at `:525` carries no `:not(:disabled)`
where `.band-chev`, `.tray-icon` and `.shell-row` all do — so a disabled Maximize button would
still light up under the pointer, which is this repo's own named defect ("a live-looking button
that silently does nothing"). And `src/wm/window.mjs:384` states that `WST_MAX` means "as big as a
window may be"; under a cap that is no longer the same sentence as the work area, and it changes in
the same commit.

**Proof and controls.** A window driven past the cap by each of the eight grips, by a caption drag,
by Snap, by each of the five Maximize routes and by `win_set(WIN_SET_BOX)` from the program itself.
**Three committed sets are the gate**, and the first draft named one:

- `www/m16.html`'s 46 expectations, which drive a grip at a box deliberately bigger than the
  desktop — the exact shape constraint 372 says a per-window box test silently breaks.
- **M14's six `WST_MAX` clauses**, which are what a redefinition of `WST_MAX` actually moves.
- `bench/m4a-window/probe.mjs`'s 12 `clampBox` labels, if the clamp gains an argument.

**And `scripts/check.py`'s `no-workarea` control declares six labels by name**
(`_NO_WORKAREA_FAILS`, `:4953`-`:4960`), so a cap on any window that page opens makes that
declaration false and the failure reads as a work-area defect. Second engine via `scripts/bidi.py`,
because window geometry is where this project has been bitten five times.

**It MUST land and be gated before M40 depends on it.** §10 carries the reason.

## 7. Step 2b — M39, a tile reaches a process

Parallel with 2a. Contents are §10's; the order inside it is:

0. **Decide which object is the promise, because one of the two readings panics the kernel.** The
   design specified both at once and §4.3 now settles it: the **decision** is the promise, never
   `bytes`. A pending `bytes` leaves `decision.synth` truthy, so nothing parks, and then `fstat`
   reads `size` off `undefined` and `F_SYNTH`'s `read` calls `subarray` on a promise — in a row
   whose own comment says the dispatcher wraps no handler and a throw there panics the kernel.
   **This is a reading of two files, not a day's work, and it decides the shape of everything
   below it.**
1. **The mountpoints and the filesystem type.** `/net` and `/net/tiles` do not exist, so both are
   new manifest rows and `/net` is a new top level. `FS_TYPES` (`src/fs/mounts.mjs:20`) is a frozen
   five-member set answering `ENODEV` outside it, so `tilefs` is a sixth member — an edit to the
   pure half of the tree, inside `scripts/fsfuzz.py`'s gate. The mount registers in
   `src/kernel/kernel.mjs` beside the existing provider mounts.
2. `tilefs`'s integer grammar and `ENOENT` refusals — **no network, so it is testable next**.
   **A coordinate directory must not enumerate**: `SynthFS.listRel` calls `lookup` on every child
   (`src/kernel/synth.mjs:179`-`:186`), so a bare `ls` would issue one fetch per listed tile against
   a host whose terms forbid bulk downloading.
3. The provider rows, `range: "whole"` and `readWhole`, with the module-load assertion scoped to
   mountable rows. Both proposed `maxObject` values are under `READ_CEILING`, so the current loop
   makes `src/kernel/providers.mjs` **refuse to load at all**.
4. The parking `open`: the `SynthFS` declared source, the branch ahead of the synchronous
   destructure, and the errno mapping inside the parked body.
5. The cache and the two budget limits, whose numbers come from §11.3.

**Proof:** `cat /net/tiles/liberty/10/301/385.pbf | wc -c` answers 179,750 at a real prompt, and
`/proc` shows the process parked in `open` while it is in flight. No window, no renderer.

**The control that matters most here** is the HTML-fallback stub of §4.5 — a 200 carrying a
document must be refused by name. It is the control constraint 347 says the mount path cannot have,
and it is available only because a tile has a known shape. **A second control is owed by task 0**: a
world where `bytes` is the promise, which must panic the kernel rather than merely failing a clause.

## 8. Step 3 — M40, the map draws

Everything else in §10, plus the two-tier render and its settle detector.

**Order inside it:** the derived paint table and its drift gate first, because it is a script and a
committed artifact and fails loudly; then the MVT reader; then the relief raster path, which is the
*cheaper* half since PNG decode is the one capability already proven; then the strip renderer; then
pan, zoom, the switcher and the credit.

**The nine icon edits and the two that fail quietly.** `WICON_LIMIT` is not one of them — an
unraised limit throws from `src/abi.mjs`' own `selfTest` at module load and nothing boots, which is
the loudest failure available. The quiet two are `ICON_BY_NAME` in `src/libos/std.mjs`, which
answers `null` for an unknown `Icon=` by design, and `ICON_BY_PROG` in `src/wm/icons.mjs:27`, which
gives an unlisted program's taskbar button a generic mark with no error anywhere. `art_coverage`
gates neither.

**And `www/shell.mjs`'s `PROGRAMS` and `DESKTOP_HELP`**, which a program list does not mention and
both cited precedents touched (+7 in `69d7b5e`, +8 in `be253fc`). A program absent from `PROGRAMS`
is simply not staged, so M40's own page would open a desktop the map is missing from, with nothing
raised.

**Two proof clauses cannot be taken at the default camera**, and the design says so: the relief
layer's `maxzoom` is 7, so it must be sampled at zoom 6 or below; and the surface derivation needs
two window sizes on one load, since a ceiling never reached is a constant nothing reads.

**The control this step will want to skip** is the one that deletes the settle detector. A sharp
tier that never fires and a bounded-only renderer are the same screenshot.

## 9. Where a person stands

| step | what only a person can do |
| --- | --- |
| 0, if it fails | Choose between the shrunken milestone and D-a's archive fallback |
| 1 → 2a | Approve the cap's number once §9.3 produces it. **It is now a frame-cost figure, not a budget share** — 241 syscalls a frame against the default window's 27 is what has to be defensible |
| step 3 | **Answer §11.1**, the last open one: what counts as a settle, and what a reader sees before it |
| 2 | Read the security guidance. No script substitutes |
| any | Pass the review. Procedure 9 step 7, and an agent does not pass its own |

Still owed to a person beyond the table: the M39/M40 numbering, whether `REMOTE_PROVIDERS` keeps its
enumerated form as rows accumulate, and §11.1's settle semantics once measured.

## 10. What this plan still owes before it is trusted

**§11.4's unverified findings.** The second critic round reported more than the eleven that were
verified, and the rest are recorded as open rather than folded in — among them that re-surfacing
destroys the canvas, that every blit structured-clones its payload, and that `source.maxZoom` is
specified 18 in one place and 14 in another, which if 14 is the data's real ceiling is a permanently
blank map above z14. **Each owes an address and a reading before any step rests on it.** Three of
the eleven that *were* verified turned out to be this document's own numbers, which is the reason
the rest are not being taken on trust.

## 11. What would stop this

In the order they would bite, not in the order they are comfortable:

1. **`ctx.fill` unreachable in a stripped realm.** Step 0. The renderer has no fallback.
2. **`THUMB_CAP` moving breaks `files`' committed expectations.** Unit 0b derives the thumbnail cap
   from the budget it raises, so a figure `src/bin/files.mjs` has blessed changes with it. It is a
   one-constant change with a blast radius in another program's checks.
3. **MVT decode too slow to pan.** §9.2. Mitigated by whole-tile panning and a lower default zoom,
   not removed.
4. **The window cap breaks other windows.** Step 2a, and M16's 46 plus M14's six are the instrument.
5. **A host changes its answer.** §9.4 as a committed probe with the fallback stub as its control —
   and it is a new rig, not an inherited one.
