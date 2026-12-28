# Milestones

The tracker. `PLAN.md` carries the reasoning. This file carries state: what is done, what is next,
and the proof each milestone owes.

**A milestone is not done until its proof passes and its negative control fails.** A milestone
whose check cannot fail is not done however much of it is written. `CLAUDE.md` §Verification is the
contract.

Estimates are working days for one developer. The actual is recorded beside it.

Counts of checks, controls and expectations are NOT written here — they go stale.
`python3 scripts/check.py --list` and `--controls` print them.

---

## Status

| | Milestone | Est | Actual | Status |
|---|---|---|---|---|
| — | Day zero: tree, isolation server, CDP driver | 0.5 | 0.5 | ✅ done |
| — | Harness: `cdp.py`, `--prove-failure`, spine checks | 2 | 1.2 | ✅ done — `check.py`, registry, **80 named negative controls over 29 checks and 1,212 expectations** (81 registrations — `paste-clobbers` is declared on two checks); the spine checks landed per milestone. `python3 scripts/check.py` → `ran 29  passed 29  failed 0  inverted 0  broken 0  skipped 0` |
| M0 | Prove the syscall channel under contention | 1 | 1 | ✅ done — **ACCEPT**, p99 255 µs at N=16 |
| M0a | Addendum: the same sweep with a real OPFS call in the mix | 0.5 | 0.5 | ✅ done — **the I/O worker is required**, not optional |
| M0b | Move the OPFS handles to a second kernel-side worker | 1.5 | 0.5 | ✅ done — cheap p99 185 µs at N=16, K=1 |
| M1 | Process lifecycle, signals, hard cap | 4 | 1 | ✅ done — a spinner dies on End Process |
| M2a | A host-runnable kernel, fuzzable codecs | 1 | 0.5 | ✅ done — 10k torn journals, 0 accepted |
| M2 | VFS core on OPFS | 8 | 3 | ✅ done — 10k files intact, 8 verification rounds |
| M3 | `/proc`, `/dev`, mounts, provider iface, /dev/trace | 4 | 1 | ✅ done — **ACCEPT**, 55 expectations, 3 controls, 9 review findings fixed |
| M4 | Pipes, process groups | 5 | 1 | ✅ done — **ACCEPT**, 23 expectations, 1 control, 12 review findings fixed |
| M4b | pty, line discipline, `poll` | 2 | 1 | ✅ done — **ACCEPT**, 54 expectations, 4 controls |
| M5 | The shell, eleven programs, exec through the filesystem | 6 | 1.5 | ✅ done — **ACCEPT**, 38 expectations, 6 controls, 14 review findings fixed |
| M4a | The terminal gets a real window | 2 | 1 | ✅ done — **ACCEPT**, 22 expectations, 1 control (26 before M7 took the detector's four) |
| M6 | Neuter the process realm | 2 | 0.5 | ✅ done — **ACCEPT**, 31 expectations, 2 controls, 6 review findings fixed, and constraint 139's prescription corrected |
| | **— end of spine. Choose option A / B / C here —** | **35** | | |
| M7 | A window is a file description | 4 | 1 | ✅ done — **ACCEPT**, 42 expectations, 2 controls, 128 host checks, 5 mutations, 6 review findings fixed |
| M8 | The window surface | 3 | 0.5 | ✅ done — **ACCEPT**, 30 expectations, 1 control, 51 host checks, 5 mutations, 12 review findings fixed, and a prerequisite experiment that reversed the design |
| M9 | Owner, modality, close-request | 3 | 0.5 | ✅ done — **ACCEPT**, 41 expectations, 2 controls, 79 host checks, 8 mutations, 9 critic findings fixed |
| M10 | Typed clipboard and drag-and-drop | 4 | 0.5 | ✅ done — **ACCEPT**, 37 expectations, 2 controls, 164 host checks, 11 mutations, 3 real-prompt runs, 6 critic findings fixed |
| M11 | Aero glass, frame-only, plus reskin | 5 | 0.5 | ✅ done — **ACCEPT**, 35 expectations, 5 controls, 1 real-prompt run, 11 critic findings fixed, and a prerequisite experiment that corrected a decision's headline number |
| M12 | The blur governor | 3 | 0.5 | ✅ done — **ACCEPT**, 27 expectations, 3 controls, 32 host checks, 1 real-prompt run, 11 critic findings fixed, and a prerequisite sweep that found the specified gate cannot fire |
| M13 | The geometry harness | 5 | 0.5 | ✅ done — **ACCEPT**, 38 expectations, 3 controls, 1 product defect found (the resize re-clamp) |
| M14 | Snap, Superbar, jump lists, tray | 6 | 1 | ✅ done — **ACCEPT**, 51 expectations, 4 controls, and M12's own open item closed by a run |
| M15 | The shell's own programs: coreutils, a text op, a readable Explorer, a task manager | — | 1 | ✅ done — **ACCEPT**, 4 reader-reported items, 38 prompt cases, a display-list TEXT op (293), and two second copies retired |
| M15a | The registration debt, and the rule that stops it recurring | 0.5 | 0.25 | ✅ done — **ACCEPT**, `check_m15` at a real prompt (24 expectations), `audit()` rule 16 over this file's own status table, and `--negative milestone-unchecked` |
| M16 | The client box IS the surface, in device pixels | 2.5 | 0.5 | ✅ done — **ACCEPT**, 42 expectations at **two device-pixel ratios**, 4 controls, the first driven resize grip in this project, and 3 measurement assumptions retired by a probe |
| M17 | The wheel, the clip, and a list that scrolls | 2 | — | ✅ done — **ACCEPT**, 35 expectations over 3 driven proofs, **the first real wheel this suite has dispatched**, 57 clauses under node, 2 controls wired and 2 registered UNMEASURABLE with an address, constraint 294 amended and 298 qualified by the proof itself |
| M17a | **A consolidation, not a feature**: one landing desktop, one staging definition | — | 0.5 | ✅ done — the bare URL is the product, `www/shell.mjs` is the only copy of the staging, 17 expectations DERIVED from `/usr/bin` and the mount table, `--negative launcher-stale`, and a Firefox gate with real trusted input |
| M18 | Keys that are not bytes, and a row that opens | 2.5 | — | **done** — 38 expectations over 3 driven proofs, **all green** (6.28 s). It stood at 23 green and **15 red on one listener** until `clickBits` was moved off `pointerdown`, whose `detail` is 0 in BOTH engines, onto the `mousedown` that carries the count (constraint 300) — which is the whole of why that constraint exists. The keysym half was green throughout; `--negative one-click-opens` scores 8 red / 30 intact, the other two controls REFUSE and name the clauses they cannot hold; a Firefox gate with real trusted keys and a `--prove-failure` half |
| M19 | Details, sort, selection, hover | 3 | — | ✅ done — **ACCEPT**, 60 expectations over 5 driven proofs in one 20.3 s run, 5 controls each moving its own named subset (2/58, 2/58, 3/57, 2/58, 4/56), a Firefox gate with real trusted input and a `--prove-failure` half, **constraint 223 reversed on a measurement** — 500 appended moves drop 247 and tail-replaced drop 0 — and an advance table measured in two engines at three ratios before a byte of it was published (302, 303) |
| M19a | The session is a writable copy of the read-only base, seeded once | — | 0.5 | ✅ done — **ACCEPT**, 44 expectations over 5 proofs and **three kernels against one volume in one page load**, 3 controls each moving its own named subset (19/25, 6/38, 2/42), 21 clauses under node over **six mount worlds** with a `--control` that reseeds a populated volume, a seeded journal replayed at all 7,763 truncations and 1,109 bit flips, and a Firefox gate with real trusted input and a `--prove-failure` half. **Constraint 28 at a new door, which is constraint 306** |
| M20 | A menu a process can raise, and the mutating verbs | 3 | — | ✅ done — **ACCEPT**, 61 expectations over 5 driven proofs in a 12.7–13.6 s run, **30 driven gestures asserted to an EXACT count**, 4 controls each moving its own named subset (2/59, 3/58, 46/15, 4/57), 99 clauses under node against a fake kernel no gentler than the real one, four errnos asserted by name and separately — EEXIST twice from two different layers, ENOTEMPTY, EROFS — plus a fifth refusal that must carry **no errno key at all**, a Firefox gate with real trusted input over the LANDING page and a `--prove-failure` half, and **constraint 225 promoted to a standing rule, which is constraint 307** |
| M21 | The Recycle Bin, refresh, and a drop target | 2.5 | — | **PARTIAL — the suite is GREEN and the reader's own route is RED** — 72 expectations over 4 driven proofs in a 15.28 s run, all green, **26 driven gestures asserted to an EXACT count**, 4 controls each moving its own named subset (8/64, 7/65, 4/68, 4/68), 87 clauses under node against the REAL `src/fs/vfs.mjs` and 34 more over the two new syscalls with every refusal asserted separately, and **a 26,403-case half-state measurement taken BEFORE the design** that made the origin record a symlink and found restore's order forced. The Firefox gate on the LANDING page scored **8 of 9 green with the ninth red by name** — the Recycle Bin icon opened nothing, because `src/bin/desktop.mjs` publishes `["files", "--bin"]` and `files` had no `--bin`. **The flag exists now** (`grep -c '"--bin"' src/bin/files.mjs` → 2) and the icon opens; the GATE has not been re-run since, so 9 of 9 is expected and unmeasured, which is a different claim. Constraints **309**, **310** and **311**, and `docs/ABI.md`'s 71 corrected to **75 specified / 63 realised** |
| M22 | The shell's remainder: pins, a tray, a reachable band, a real save, and a chord | 3 | — | ✅ done — **ACCEPT**, 73 expectations over 5 driven proofs across **two loads of one document** in an 11.63 s run, all green, 19 driven gestures asserted to an EXACT count, 3 controls each moving its own named subset (3/70, 3/70, 5/68), and **a 25-chord × 2-engine × 2-run measurement that found freedom is two readings and not one** — all 25 candidates are delivered and only the uncancelled run tells a free chord from a borrowed one (constraint 312). 14 qualify; **D41 takes Alt+\` forward, Alt+Shift+\` backward, Alt+1..9 direct**, and the menu publishes the accelerator the dispatcher listens for. **The chord table shipped with no dispatcher and the predicted site could NOT work: the phase is the finding** — `src/wm/terminal.mjs` listens deeper and bubble-phase, so it ate every chord first (`prevented: true`, `switches: 0`, `where: 'terminal'`, `screenGrew: 1`), and the fix is a CAPTURE-phase listener in `src/wm/taskbar.mjs` with `stopPropagation` (constraint 315). **And the tray defect was the kernel's**: constraint 14's "close fds, destroy windows" is two steps and only the first existed, so `WinMgr.reapPid` is the second (constraint 316). Constraints **312**–**316**; no syscall added, so `NSYS` stays **63** |
| M23 | Thumbnails, views, the breadcrumb, search — and the display list's image op | 4 | — | ✅ done — **ACCEPT**, 45 expectations over 3 driven proofs in a 10.06 s run, 5 driven gestures asserted to an EXACT count, 5 controls each moving its own named subset (6/39, 9/36, 5/40, 6/39, 5/40), **five blit refusals asserted by name and separately** — EBADF twice from two spellings of "no fd", EINVAL, ENOTSUP, ENOENT, EBADMSG — 53 clauses under node, and **a decode measurement taken BEFORE the drawing path that falsified the plan's own premise**: `createImageBitmap` is NOT in `src/libos/lockdown.mjs`'s `TARGETS`, a decode settles inside a real process in M6's stripped realm under its live CSP and the pixels come back byte-exact in BOTH engines — but **only in an awaited turn**, never parked and never spinning, 7 cold macrotask turns (constraint 318, **D42**). `DL_BLIT: 8` names a data-object fd and carries no destination extent, so pixels never travel inline and the ratio enters the PAYLOAD (constraints 317, 319). R26, R27, R28 and R31 closed; **R29 in part and R30 not built** — see §What is NOT done. Constraints **317**, **318** and **319**; no syscall added, so `NSYS` stays **63** |
| M24 | A package installer, with Debian's format | — | — | **done** — from the owner's *"i want programs like neovim, map viewing, etc. to be able to be pluggable into the os"* and then *"i want to complete the package installer."* **A reader installs a `.deb` and the program it carried runs by name**: `check_m24` is 36 expectations in a 3.75 s run, all green, driven through `sh` on a volume the page WIPES first — because the clause that makes the rest evidence is that `hello` CANNOT run before the install, and a volume carrying a previous run's would answer the same way. `src/libos/deb.mjs` reads and writes **Debian's own container** — `ar` wrapping `ustar`, with an RFC822 control stanza — and `bench/m24-dpkg/crosscheck.sh` hands the bytes to **the system's own `ar` and `tar`**, which read it; that script caught the one bug a round trip could not, a GNU trailing-slash name terminator that `readAr` stripped and BSD `ar` did not. **The mode is the package's**: this filesystem needs an execute bit even for root (a 0o600 file is refused exec for uid 0), so a declared mode is load-bearing, which corrects the parked note calling the execute bit "the hole" — true of the programs, false of the ABI, since `SYS_chmod` is syscall 32. The root is the session tree and not `/` (`/usr` is a read-only provider mount with no `SYS_mount`), so `<root>/usr` is this system's `/usr/local` and `dpkg --root` is the precedent. `std.parseDesktopEntry` reads an XDG entry — `Key=Value` under `[Group]`, which is **NOT** the RFC822 a control file is — and `src/bin/desktop.mjs` LISTS `usr/share/applications`, so a second package reaches the menu for free. **And `~` was the root of the filesystem**: `sh`'s `DEFAULT_HOME` was `/`, and it now comes from `std.sessionDir` with the shell starting there, asserted through `pwd`, `$HOME` and a bare `cd` because those are three code paths. One control (`--negative no-install`) moving **13** named clauses, rescoped four times by its own gates and never by re-reading. **What it is NOT**: no dependencies, no version comparison, no repository, no WASM, and the start menu's DRAWING is unasserted — a row appears only after a shell restarts |
| M25 | The desktop IS a folder, visualized | — | — | **done** — the arithmetic landed AND the deletion did; from the owner's question *"shouldnt the desktop be essentialyl jsut another folder that is visualized?"*. 33 expectations over 3 driven proofs in an 8.57 s run, all green, **3 driven gestures asserted to an EXACT count**, 3 controls each moving its own named subset (7/26, 10/23, 1/32), 37 clauses under node for the arranged grid and **a two-grid survey taken BEFORE any source file was touched** that found the copies had diverged on FOUR axes nobody could see from either file — fill order (the desktop fills DOWN a column, which is `FLOW_COLUMNS`' order and not any icon view's), pitch (86×88 pad 8 against medium's 98×86 pad 6, and `cellHOf` cannot reach the 82 it needs), what a point map OWES (the quantizer answered 19,947 of 19,947 points; the hit test refused 4,061 of them, **by design, so that pair is not a duplication**), and overflow (item 128 at x = 1384 inside an `overflow: hidden` view, off screen and unclickable, where a folder scrolls it). The grid's one definition is now `FILES_METRICS`, with an ARRANGED mode **keyed by NAME and holding a CELL** — two requirements, not one (constraint 322). **The page-side `IconView` is deleted from `src/wm/`**, and the three greps this row used to fail on now read the other way: `grep -rl iconview src/` names NOTHING, `grep -ci wrole_desktop src/bin/files.mjs` → 7, `grep -c setRole` → 2. `git show 21ccf39:bench/m25-grid/iconview.mjs` is 697 lines of frozen evidence imported by two bench probes and by nothing under `src/` — a survey whose subject is deleted cannot be re-run, which is `bench/m21-bin/sidecar.mjs`'s precedent. **The winhost half is DONE**: `#surface` now retires `entry.icons` and `#role` leaves a live surface alone, measured end to end in `bench/m25-role/` (25 of 26), where the pre-edit tree showed `renderers=2` one way round and a destroyed canvas the kernel still reported a surface for the other — so it was two edits and not the either/or §What is owed offered, and `files` must surface first because only that order ever receives a client box. The Firefox gate is **3 of 7 with FOUR `KNOWN_RED`, each carrying the address of what owes it**. Constraints **320**–**323**, **D43**, and D39 narrowed a fifth time with its taskbar half untouched; no syscall added, so `NSYS` stays **63** |
| — | Icons and fonts, redrawn | 4 | 0.25 | ✅ done — 11 icons as vectors with a coverage self-test, **now CALLED at module load**; the font stack is M11's, referenced and never served. **The new surfaces' CONTRAST is structural, not sampled** — see M14 §What is not done |
| | **Option A total** | **77.5** | **13.5** | **the window half is complete and so is the file manager's plan — M15a through M23 are all ✅. What remains is named and NOT a remainder: `docs/PRD-SHELL.md` R29's navigation pane and splitter, R30's column resize / auto-fit / persisted widths, R32's live update (which needs A13 or a directory-fd `poll` that parks), and the Bin's Empty verb (R15). Est/Actual above are the columns as the schedule was written and are NOT re-derived here** |
| M26 | Seven things a reader saw, and the one the brief got wrong | — | 2 | **done** — seven reader-reported desktop defects, one of which the brief had described backwards and which was rescoped by measuring rather than by re-reading. **No check of its own, and `MILESTONE_EXEMPT` says why**: every fix landed inside a subject another milestone already gates, so a `check_m26` would re-assert `m20`'s and `m25`'s clauses under a new name. `bench/m26-desktop/probe.py` is the bare URL, looked at (`docs/PRACTICES.md` P12) |
| M27 | The environment, and the two calls that were NOT added | — | 1 | ✅ done — claimed by `check_m27`, 31 expectations in a 1.05 s run. The row records what was REFUSED: two syscalls that an environment appears to need and does not, so `NSYS` did not move |
| M28 | A file from the reader's own computer | — | 1 | ✅ done — claimed by `check_upload` (milestone id `m28`), 22 expectations. `bench/m28-upload/probe.mjs` answers what a drop does when one of its files is REFUSED, over a real `TmpFS` and a real mount table under node, with `--control broken-counter` declaring its subset per clause. Constraint **351**, and `--negative refusal-counter-undeclared` is the world where reporting one refusal panics the kernel |
| M29 | A text editor you can edit the text in | — | 1 | ✅ done — claimed by `check_m29`, 50 expectations, with six controls including `caret-at-end`, `no-clamp-scroll` and `thumb-at-top` |
| M30 | One endpoint, and it is the product | — | 1 | **done** — `scripts/publish.py` assembles the OS and nothing else. **No registered check, and `MILESTONE_EXEMPT` says why**: its subject is the publish directory and a deployed origin's response headers, neither of which `scripts/serve.py` can stand in for — which is exactly how two deployed boots failed with 34 of 34 green. `bench/m30-endpoint/probe.py` is the gate, 29 of 29 with 14 controls each moving its declared subset. Constraints **341**, **343**–**347**, **358**, **359**, **D46** |
| M31 | Every program a reader can type | — | 1 | **done** — every program in `/usr/bin` runs at the real prompt, one page load each, with the set a glob over `src/bin/*.mjs` rather than a count that drifts as programs land, scored on the PAGE'S LATENCY and never on a returned prompt because eight windowed programs hold the foreground. 0.3–2.8 ms, none took the session. **No registered check, and `MILESTONE_EXEMPT` says why**: the run is ~13 minutes, which is longer than the whole suite. `bench/m31-bin/probe.py` is the gate. Constraint **349** |
| M32 | `strace`: the teaching arm as a PROCESS — a frozen snapshot stepped record by record; `top` renamed to `top` | — | 1.5 | **done** — 58 expectations over 6 proofs in a real browser, all green, 2 controls each moving its own named subset (4 / 48, 1 / 51), 40 clauses under plain node against the REAL `TraceRing` and `renderTrace`, 15 gesture clauses with real keys including a timeline scrub, a layout pass over `Surface.runs` in BOTH views with its own served-bytes control, and 52 of 52 in Firefox at dpr 1. **A program and NOT a page, which is `docs/LEARNING-MODE.md` §1's own argument taken one step further**: that file claims these views PROVE the boundary because each is an ordinary userland process using the same syscalls as any app — and then specifies 35 web pages, which cannot be evidence for it, because a page is not a process. `strace` reads `/dev/trace` and `/proc` with `open`/`read`/`close` and holds no privilege. **And it is a snapshot and NOT a tail**, which is the owner's second ask and also the better design: `top` is the live view and already exists, so a second one was the duplicated half. **A step is one record** — the kernel writes two per syscall, so the trace is a log of state transitions and `stateAt` replays it to reconstruct what every process is INSIDE at a given step, which a one-row-per-call view cannot show. Stepping costs **0** syscalls and the figure is published; the snapshot is paid for once, measured at 39 calls, with the trace read FIRST so the `/proc` walk is not in the window it annotates. **Four measurements changed the design before a line of it was written** (`bench/m32-strace/probe.mjs`): the view is a WINDOW of 256 records out of 524,288 (0.049%); the rendered row omits `callid`, so the join is `(pid, nr)` and the limit is DECLARED; an orphan exit gets NO duration and the naive reading invents **0.0 µs**, which reads as an instantaneous call; and there are TWO losses — the ring's `dropped` and the reader's own gap, which `dropped` cannot see — so both are drawn — and drawn only when there is a loss to report, because a permanent `0` is a figure a reader stops seeing. **The lessons are files and the syscall map is derived from them**: 12 files under `/usr/lessons`, claiming all **65** syscalls each exactly once, with `verdict:` (about the system) and `honesty:` (about the view) as two separate axes — and the two `absent` lessons are the most valuable in the corpus. **The observer is in its own snapshot**, measured at 109 of 256 records. It also found and fixed a latent defect in `check_m19a` (a count read off a list truncated at 8), and recorded two defects in code it does not own: `DLT_ELLIPSIS` is specified and unimplemented (355) and a result row has fourteen field names a program may not use (356) |
| M33 | A frame of a process's own pixels, priced in a browser | — | 1 | **done** — 39 expectations over 4 proofs in a real browser, all green in 6.5 s, with `--negative one-object-frame` moving exactly its 5 declared labels and leaving 34 intact. `DL_BLIT` is the only route from a process's bytes to a surface's pixels, so a software renderer — a game, a video decoder, a terminal that scrolls by memmove — reaches the screen only as a bitmap payload, and nothing had priced it. `src/bin/fbtest.mjs` is the measurement and `bench/m33-fb/probe.mjs` its node half, 79 clauses against a real `Surface`. **The frames were not the lifetime, and `check_landing` is what said so**: this program drew its frames and returned, so `reapPid` took the window and the surface and the frame it had just reported as left up was gone before a reader looked. `www/shell.mjs` staged it with the live ceiling divided into a frame count, which bounded the run at the default pacing and still turned "every staged program is given the live ceiling" red — correctly, since a frame has no fixed cost (`-s 1` recopies 392,424 bytes of one, `-f 0` paces nothing), so the conversion was true only for one set of flags and the clause reads the argv rather than trusting the arithmetic. `fbtest` now takes `-c` and holds its window until it, draining events on every poll because `unreadSince` is cleared only by an empty queue and a held window nobody reads is exactly what the not-responding detector is looking for. Two clauses assert the hold and a third keeps `holdWhy` apart from the frame run's own `why` — the first version of the hold wrote into `why` and rewrote a figure the report had already printed. **The node double was gentler than the kernel**: it is single-threaded and throws on any parked call, having assumed `clock_nanosleep` was the only one this program makes, so the hold's `poll` is a fourth declared substitution and the hold had never been exercised at all. **The shape is four strips and the arithmetic chose it, not taste**: a 320x200 RGBA frame is 256,008 payload bytes, so three ceilings in `src/abi.mjs` decide what one frame may be. `MAX_INLINE` makes the frame four syscalls however it is written; an append reallocates and recopies the whole held payload, so one whole-frame object copies **392,424** bytes beyond the payload itself, quadratic in the chunk count; `DOBJ_CAP` bounds the strip count. Four strips of 320x50 is where those stop fighting — each under `MAX_INLINE`, each one syscall with no append, and one `win_draw` carries all four `encodeBlit` ops. **Five syscalls a frame, and no shape does better.** **The control is the shape and not the call count**, which is what makes it informative: `shapeOf(1)` and `shapeOf(4)` both derive 5 syscalls a frame, so the one-object world keeps the rate, the pixels and the render cost green and moves only the five clauses about bytes. A payload-drop control would have moved the pixel clauses too and said less. **Node's figure is printed and never asserted**, in a frozen `NODE` object carrying `where`/`how`/`when`/`machine`: 35.65 fps at a 28 ms pace with 0 late frames is an upper bound, because node has none of four real costs. The page prices three of them — the real `Atomics.wait` park, `putImageData` and `drawImage`, bracketed `WinHost.handle` → `Surface.replay` — and declares the two it cannot: the deserialize half of the structured clone, because a cross-agent `performance.now()` is not comparable, and the compositor commit, because no page is offered a present timestamp. It reads `requestAnimationFrame` ticks instead and asserts only that presentation continued. **Two clauses were defects before they shipped**: `kernelMs !== null` passes over a `NaN` from a renamed `/proc` key, so it is `Number.isFinite` now; and a surface lookup that took the first live 320x200 window could take an earlier phase's, so it snapshots ids before the live spawn |
| M34 | A manual page for every program | — | 0.5 | **done** — the pages live under `/usr/doc`, one per program in `/usr/bin`, and what is GATED is the invariant and never a count, because a count here drifts with every program added and went stale twice. The gated claim is narrower than this row's title and the gap is real: the harness pairs the installed pages against the pages on disk and requires each to name a program, so a page written and never installed is red — but a PROGRAM with no page is not, and `color-scheme` is that program. `_landing_docs` derives three sets and requires the installed `doc/*` rows to equal the `src/doc/*.txt` stems on disk and to name a program, so a page written and never installed is red. That defect was real — 24 pages were committed against 4 rows and `man cat` answered ENOENT over a page in the repository. `man NAME`, `man -k` and `man -w`, 28 clauses in `bench/m34-man/probe.mjs` with 13 inverting. **`man -k` is a union over its keywords and was a concatenation**: `apropos(env, operands.join(" "))` made `man -k clip sort` search the literal `"clip sort"`, which matches nothing. The fix needs no lever to prove — `run(["-k", "directory edit"])` is byte-for-byte the old computation, so the control is a reachable input. **One of its five new clauses stayed green with the defect restored**, because `"list directory"` is a substring of `ls`' own description, which is why the other four exist. **And the harness's doc-row parser was under-counting silently**: `_DOC_ROW_OPENER` admits any two-space indent below the delimiter and `_DOC_KEY_ROW` then declines what is not a row, so 37 lines of one page were dropped with no error and `check_landing` asserted 32 rows over a page documenting 69. `_doc_table_rows` refuses now and names the lines; `--negative doc-row-dropped` is that world over a committed fixture. The two causes — a one-space separator and prose indented two spaces — are **not separable by shape**, so the refusal names both and counts neither. `docs/STYLE.md` §S7 carries the rest |
| M35 | The touchscreen is a device, and a phone shell maps windows maximized | — | 2 | **done** — the OS is usable with a finger, and the ABI gained nothing: no syscall, no `WEV_*`, no flag bit, which is the test any future input work has to pass. 57 clauses under plain node with 5 controls each moving its declared subset, and 31 clauses in a real Chrome over two viewports — a phone and a tablet — with 12 controls, also exact. **Six measurements were taken before a line of it was written** and every one changed the design: a caption drag delivered `pointerdown`, one `pointermove`, then `pointercancel` and moved the window 2 px of 150 (**365**); the eight resize grips measure 4–10 CSS px (**366**); a 1.2 s hold raised no menu, and a committed finger drag delivers no `mousedown` at all, so a program saw moves with a button held and no press in front of them (**367**); the terminal booted with 176 of its 390 px on screen (**369**); and the document contained zero editable elements, so no on-screen keyboard could ever appear and the shell was unreachable by hand (**370**). `touch-action: none` on the frame is the single biggest lever, and nothing in the gesture's own code was wrong — `src/wm/window.mjs` needed no change for the drag. **Seven defects were found in this milestone's own change, every one by a gate rather than by reading it**, and three are worth the row. An edge grip derived as `TARGET_MIN_PX / 2` computed 22 px under a comment claiming it cleared WCAG's 24 (**371**). The phone fill test asked about the window's requested box instead of the screen's size, which took out all 46 of M16's expectations — caught by `scripts/check.py --only m16`, and now the `fill-by-window-size` control, which moves exactly one clause and that precision is the finding (**372**). And the coarse-pointer rule grew the grips inward, so a 24 px top grip sat over a 29 px caption above `.title-buttons` and a press on Close resized the window — on a mouse as well as a finger, since `(pointer: coarse)` is a property of the device (**376**). **That last one was reported green by the clause that should have caught it**: the caption-drag clause read `box[1]`, and an n-edge resize moves `y` exactly as a drag does, so it scored a resize as a successful drag. It is two `elementFromPoint` hit-tests and a size assertion now, because `w`/`h` is the property that separates the two — and `--control grips-grow-inward` is declared as leaving the old clause green, because the green clause is the finding (**375**). A critic found that one and six more: a tap's compatibility `mousedown` arrives after its `pointerup`, so one tap posted up-then-down and left the kernel holding `{down: true}` for ever, which is the field `beginDrag` gates on (**378**); a comment asserted two media queries were one rule when they differ by a conjunct (**377**); and the keyboard helper was `aria-hidden` yet still in the tab order, while its text path dropped every non-BMP code point through `bytesForKey`, whose `length` is UTF-16 units (**379**). **A test double found the one a browser cannot**: `TouchTrack.end` read only the mark `tick` leaves, so a hold was a right press only if a `setTimeout` ran during it — and this OS's main thread takes long tasks by construction. A real Chrome always gives the timer its chance; the synchronous double never can (**374**, and constraint **98**'s harsher direction). **And a synthesised right press does not replace the browser's own click, it arrives beside it**: one hold on a taskbar button opened the jump list AND minimized the window, which no clause about the menu opening could see (**381**). **And the one defect a reader found before any gate did: the close box was 48x19 on a phone.** M35 grew the eight grips for a coarse pointer and left the three title boxes and the tray at a mouse's sizes, all under WCAG 2.2 SC 2.5.8's 24 — while the taskbar button beside them was 108x34 and always worked. A miss on a 19 px target lands on the caption, where a hold is the window menu, so the menu was not a workaround a reader chose but the only gesture left. **The gate could not have caught it**: a dispatched tap hits the midpoint of a 19 px box every time, and the reported defect is a near miss. So the two new clauses are geometry and the third is the compat chain — measured on the close box, `pointerdown touchstart pointerup touchend mousedown mouseup click` all arrive trusted and uncancelled, which **25 clauses and 8 controls had never once asserted**, because every tap clause was on a surface and every chrome clause was a hold. `--control title-boxes-ungrown` moves exactly the two size clauses and leaves the tap green (**384**). **And the second defect a reader found, on the engine this suite cannot drive: on iOS Safari no double tap ever opened an icon, however fast.** The compatibility click count is not a fact every engine publishes — Blink sets `mousedown.detail` to 1 then 2 across a double tap and WebKit leaves it at 1 — so a shell reading only the event works in the engine the suite drives and in no other. `TapCounter` in `src/wm/touch.mjs` is the finger's own count and `clickBits` takes `Math.max` of the two, so it is a floor and never a replacement: where an engine counts the count is still the engine's and constraint 300 stands unedited. **The clause named "a double tap still opens a window" was green throughout and asserted nothing this repository owns** — it was satisfied by Blink's counter, which is an assertion over a constant wearing a gesture's clothes. Two things close it: the clause now reads `stats.touchDoubles`, which `TapCounter` increments and nothing else does, so it is about the TRANSLATOR; and `--control engine-counts-nothing` serves a tree whose `clickBits` ignores `event.detail` entirely, which is WebKit emulated inside Blink and must move NOTHING, with `--control webkit-no-count` dropping both counters as the reader's own world. **The spacing a gate drives is itself a claim about a hand**: the superseded clause tapped one pixel twice 70 ms apart, which no finger does and which was never chosen. The range was then measured — 90 to 400 ms of contact and up to a 300 ms gap all open, 450 ms does not, and a 550 ms contact is correctly a menu. **And the same defect was in the shell one layer out, found by reading the fix rather than by any gate**: `src/wm/window.mjs` binds maximize and restore to `dblclick` on the caption under a comment saying the browser owns the timing, so that gesture was dead on iOS too and nothing named it. `wireLongPress` carries its own counter now and dispatches the `dblclick`, swallowing the engine's beside it for constraint 381's reason. **Its clause found three rig defects of one shape** — a reading the harness could not see: `STATS` is a curated projection, so three new counters each read as 0 until they were added to it, and the readings dump is cut at 4000 characters, past where the caption's own reading sits, so a red clause printed no evidence at all (**390**). **And five more defects a reader on a phone reported, after the milestone was marked done.** A minimized window kept `display: block` — an author declaration beats the UA sheet's `[hidden] { display: none }` — so it stayed hit-testable, and on a phone, where every window is maximized, ONE minimized window covered the whole desktop: 5 of 9 desktop icons opened something before the fix and 9 of 9 after (**477**). `TapCounter` used the DRAG threshold as the distance between two taps, where Android publishes 8 dip for one question and 100 for the other, so `touchDoubles` stopped incrementing at 10 CSS px of spread (**478**). `#wireTouch` CANCELLED a track whenever the live touch set was not exactly one, where its own comment said a second finger was ignored (**479**). `mdview` and `pdfview` read only a wheel record's sign, which is right for a notch and a 14x over-scroll for a finger (**480**). And `height: 100vh` is the viewport a phone would have with its URL bar retracted, so the taskbar sat below the fold (**481**). **The pad that followed keeps this row's own test**: it is the one thing a finger cannot otherwise have — keys that STAY DOWN, several at once — and it gained no syscall, no `WEV_*` and no flag bit either, being real `KeyboardEvent`s dispatched at the keyboard helper every physical key already arrives through (**482**). **And `STATS` ate a third clause the way 390 says it ate three** — a note in a constraints file is not a check (**483**). Constraints **365–384**, **390** and **477–483**, **D48** |
| M36 | The eight principles that are not syscalls — the lessons a `calls:` index cannot reach | 3 | | 🔶 in progress — **three programs built, proved in a browser and claimed by `check_m36` with `--negative inert` as its control; two things still owed: a Firefox run that reaches them, and horizontal reach in `syscount` and `wchan` (§What is built)**. **From the owner's correction: *"the result should be observability into the OS in the OS on it's own, similar to how strace works"*** — so `syscount`, `debugfs`+`ln` and `wchan`, across three `bench/` probes with their own controls (counts in §What is built, re-derived rather than quoted), with `bench/m31-bin/probe.py` reporting `tookSession: []` over every program in `/usr/bin`. **From the owner's six questions: is the filesystem real? the process separation? the kernel? memory? concurrency? the interface?** — and then from *"are these interactive like how strace is?"*, which is what makes it **two programs and six files and not eight**: `strace`'s interactivity is about the syscall stream, and five of these eight subjects have no row to step to, so prose would land as text in a band. An allocator over a process's own `ArrayBuffer` was built for the memory subject and then removed on the owner's judgement that it observes nothing — a demonstration of an algorithm rather than a reading of this system, which is the line `docs/LEARNING-MODE.md` §2 draws and what `strace`'s `HONESTIES` axis exists to mark. Three of the six are carried by M32's corpus and three are not, and `docs/LEARNING-MODE.md` §11 answers each against the tree. The corpus is complete on the syscall axis (65 of 65, each claimed once) and carries **10 of the 18 shipped rows** on the PRINCIPLE axis; the eight it misses are the realm, locks, the futex, the deadlock, the threads inversion, free space, the credential and the one driver interface — **none of which is a syscall**, which is why nothing noticed. Corpus defects found while counting: `src/lessons/virtual-memory.txt:6` invited a reader to an ENOENT path (the same defect M32's critic fixed in `/usr/doc/strace.txt`, surviving in a second file) — fixed here — and **7 of the 12 `try:` lines could not be typed into this system's own shell, 6 of them still cannot**, because `shlex` takes one pipeline per line and they join steps with `&&` or `;`. Both are instances of one gap: `try:` and `check:` are parsed and DRAWN to the reader and **asserted by nothing**. And two matrix rows were measured DOWN from `live` to `partial`: a reader-built spinlock needs a second thread, `Worker` is in `TARGETS` as a correctness requirement (53), and no syscall passes a SAB — so contention is unreachable from userland and its only implementation is reverting M6 |
| M37 | Doom: the 1993 renderer, a real level's mechanics, and a reader walking it | — | 2 | **done** — 51 clauses over three node probes with nine controls between them, 35 of them against a real IWAD, and the desktop confirmed in Chrome: `doom` at the real prompt opens a 320x200 surface in a 960x600 window 1.0 s after the Enter and draws E1M1's opening room with textured walls, the hazard-stripe floor, lit banners and sprites standing on the floor. **The first attempt was rejected and the rejection was right.** It was a column ray caster over a generated three-sector map: it drew walls, portals, floors and ceilings and it was not Doom. What Doom is, and what this now is: levels compile to a BSP tree (`NODES`, `SSECTORS`, `SEGS`), the renderer descends it front to back with no depth buffer, wall columns are clipped against a solid-range list (`R_ClipSolidWallSegment`), floors and ceilings are not drawn with the walls but accumulate as visplanes and are filled in a second pass (`R_DrawPlanes`), and light is never computed — each sector carries a level and the renderer picks a pre-shaded row out of `COLORMAP`, 34 rows over the 256-colour `PLAYPAL`. All of that is transcribed rather than reconstructed, and the one function that carries the design is `pointOnSide`. **Five renderer defects, and what each taught.** (1) `pointOnSide`'s cross-product sign was inverted and the probe read 213 hits against 190 misses with *symmetric sibling swaps* — want 102 got 105 beside want 105 got 102. 213 passed because Doom levels are mostly axis-aligned and took the correct `dx === 0`/`dy === 0` branches; only diagonal partitions used the broken test. The pattern named the bug, not the count. (2) The visplane distance was `p.height - view.z` where Doom has it the other way, so the `z <= 0` guard discarded every plane: 21 visplanes with correct spans and 0 plane pixels. (3) Lighting was *guessed from shape* — a light-192 wall at 160 units came out at colormap row 12 where Doom puts it at 4, drawing the lit half of a room as a black rectangle with hard edges. Fixed by transcribing `R_InitLightTables` into two tables, because walls and planes index it differently. (4) `R_CheckPlane` was missing entirely: a visplane is shared by `(height, pic, light)`, so the last seg to reach a column won and the near ceiling vanished as a 90x38 black rectangle while all 21 visplanes reported valid spans. (5) The sky hack was applied in half — the upper texture was skipped whenever the *front* ceiling was sky, but the ceiling never moved with it, which `R_StoreWallRange` does only when BOTH are sky. 10,963 unwritten pixels on E1M3 looking east, every one in a column a sky plane claimed. **The measurement lied twice before any of that was found, and that is the most useful thing here.** Coverage was first counted as `!r.frame[i]` — but palette index 0 is a legitimate Doom colour, so it measured darkness and reported 14,404 holes against a true 5,239. Then a sentinel of 255 — but `COLORMAP` maps legitimately onto 255, so ten correctly drawn plane pixels on E4M3 read back as holes and sent a search through correct code. **A palette-indexed frame has no spare value**, so the fix is `r.coverage`, an explicit mask beside the frame. Both wrong measurements were plausible and both produced a number. **Movement is Doom's and the largest find was in it.** `PIT_CheckLine` rejects on a line's own bounding box *before* asking which side of it the player is on, and that test was omitted — `boxOnLineSide` answers about the INFINITE line, so a one-sided wall 20 units away whose extension crossed the player's box counted as a collision. The symptom was not a refused step but a *sealed map*: 300 reachable cells over 12 of 182 sectors on E1M1 with no line special within 200 units, which reads exactly like a map needing a door. With the bbox test, E1M1 went 12 to 27 sectors and E1M2 12 to 122, and the refusal reasons went from `{line: 144}` to `{too-low: 25, line: 309, step: 229}`. `MF_DROPOFF` on the player was the same shape one level down: a player that refuses to step off a ledge like a monster also reads as a sealed map. **Two clauses were measuring the map rather than the engine, and both were replaced rather than relaxed.** 'a ledge over 24 units is refused for its height' scored 122 of 168, because a ledge can be both over 24 units and have an opening under 56 — `too-low` is a correct refusal there — so it became three disjoint outcomes and two clauses. 'letting the specials fire puts the player in more of the map' held on E1M2 (51 to 122) and not on E1M1 (27 to 27): only 3 sectors there are ever made to move, and a threshold sector is often a strip 8 units deep that a player walks through without a sampled point landing inside. It became a direct assertion — a shut door's own sector goes from 0 units of headroom to 124 — and why reachability was the wrong proxy is recorded beside it. **The data is Freedoom and the asymmetry is stated where a reader meets it.** The engine is Doom's; the art is not id Software's, and `src/share/doom/PROVENANCE.txt` says so in its own paragraph rather than leaving a reader to infer it from a licence. `scripts/trimwad.mjs` derives episode one — 9 maps, 7.27 MiB at 1,567 lumps once the menu's and the intermission's artwork are carried — from the full 27.46 MB file, keeping `PLAYPAL`, `COLORMAP`, `PNAMES` and both texture directories verbatim, and `--check` is the byte-drift gate. Proven equivalent rather than assumed: over 72 frames the derived WAD and the full one draw identical wall, plane and sprite pixel counts with zero holes in both. `PNAMES` is kept whole because a texture recipe indexes it by number, so dropping one unused entry renumbers every recipe after it. **Putting it in `/usr` found a boot defect that had nothing to do with Doom**, and it is the finding this milestone would be worth having for on its own. `READ_CEILING` was 1 MiB, `/usr` is eager, and every object is read with `offset 0, length READ_CEILING` and kept as the file's contents — so the 7,345,679 B WAD mounted as exactly 1,048,576 B with `/usr` reporting `ok: true` and 120 entries, and nothing raised anywhere. Every response was correct: the 206 served exactly the interval its `Content-Range` promised, and what it promised was a prefix. `servedLengthOf` compares a body against its header's interval, which is the right test for a mangled response and says nothing about reaching the END of an object; the only reader of the total was the digest test in `providerfs.mjs`, which runs solely over a tree carrying a build manifest, and the repository has none. **A check that fires only on a published origin is not a check on the boot a developer runs.** Both paths are now guarded — `readRange` reads the total out of `Content-Range`, `sliceWhole` uses `body.length`, which is the path the deployed origin takes since Cloudflare ignores `Range` — and `bench/range-optional/read-ceiling.mjs` is 8 clauses with one control per guard, each declaring what it must move and what it must not. Measured through the real read path afterwards: 7,345,679 B asked, 7,345,679 B returned, byte-identical to disk, and `/usr` mounts 9,012,843 B. `scripts/publish.py` grew the other half, since the sizes are on disk and no kernel module can take that measurement. **Publishing was shipping 27.46 MB nothing fetches.** `src/share/freedoom/` sits inside `src/`, which is a whole tree in `TREES`, and there was no directory exclusion at all — only suffixes. `TREE_SKIP_DIRS` carries the prefix with its reason and refuses the assembly if a manifest row ever names a file under it, since the skip and the row contradict each other and `/usr` is atomic. 37.5 MiB to 10.0 MiB. **A control of mine passed while testing nothing, twice, in two different ways.** The publish-side skip gate's first control was SHADOWED: the oversize gate caught the 28.8 MB file before the skip gate ran, so it passed over code it never reached — fixed by pointing it at a small file under the prefix. And `assets.mjs --control strip-row-offset` compared an object-valued reading with `!==`, which differs by identity on every run, so it would have passed over a correct `frameToStrips`; the reading is now a string and prints `16000,16000,16000,16000 of 64000` against `16000,0,0,0 of 64000` on the passing path. **Neither is catchable by running the control and reading the number.** `docs/PRACTICES.md`' lever species gained the shadowing case. **What is not done is in the program's own manual**: no actors, no AI, no weapons, no pickups, no status bar, no sound. Monsters are drawn where the level places them, from their first frame, and they do not think | **Controls and pickups, 2026-12-14.** A player reported the controls were not Doom's, that nothing could be picked up, and that it felt slow. All three were true and the third was not the renderer: per frame it spends 2.37 ms rendering and 0.48 ms in syscalls of a 28 ms budget, so 71% of every frame is idle sleep and the pace is Doom's own 35 Hz tic, held because a door takes 62 tics. What was slow was movement granularity -- one press is one tic, so holding a key depends on the keyboard's repeat delay. The finding is 393: a modifier needs no key release, because it rides the `mods` word of the event it modifies, so Shift-run and Alt-strafe are EXACT over an ABI that carries no release -- and `run: []` had been in `KEYMAP` bound to nothing for the whole milestone, with `src/doc/doom.txt` telling the reader it could not be done. The mouse was worse: the loop read `ev.type !== WEV_KEY` and dropped every pointer event, so the one input with no granularity problem had never reached the program. Fire stays on `f` and says so -- right Ctrl pressed alone reaches a process as nothing, the keysym table having no row for a bare modifier. Items now collect with `p_inter.c`'s figures AND its refusals, which is the half that is easy to drop: a stimpack at full health is left on the floor, and an engine that always collects is identical on the first touch and strips the level. `bench/m37-doom/controls.mjs` is the gate, 29 clauses and five controls under plain node; the run clauses compare against the walking figure rather than a constant, so a port scaling both wrongly still fails. Two of its declarations were wrong and the gate refused both runs: `clipSecondTouch` was declared against `always-collect` where it holds, the two halves of a pickup being separable. A `.desktop` launcher is on the desktop, and `/etc` not `/usr`, so 392 does not fire. **Still absent: actors, firing, and the real status bar.** **A pause menu, 2026-12-16.** The controls were in the manual page and nowhere a running process could show one, which is how 393 became a report nobody could settle from the screen. §17 is `m_menu.c`: escape opens a main page, the skill page New Game is, Options, and a controls page that prints every binding and takes a key press into eight of them. `bench/m37-doom/menu.mjs` is the gate, 68 clauses and fourteen controls under plain node, and it drives `run(env)` end to end over the SHIPPED WAD rather than Freedoom's -- which is half the point, because **the shipped WAD carried no menu artwork at all**: `scripts/trimwad.mjs` sweeps `ST*` by prefix and nothing else outside the marker runs, so all 82 `M_*` lumps were dropped and `blitPatch` answers zero for an absent patch, so the page would have been a blank rectangle with nothing raised. Seven are carried by name now (7,915 B) and the assembly refuses if one is missing; the `ST*` sweep already carried `hu_font` as `STCFN033`-`STCFN095`, which is why every WORD can go through `M_WriteText` -- `SETUP.EXE` held the key bindings and shipped no artwork for them, so a patch-per-item page beside a text page is two interfaces in one program. **The pause is the part that is NOT transcribed and its reason is measured.** Vanilla's menu does not pause -- `G_Ticker` runs `P_Ticker` under it -- but a rebind prompt swallows the next key, so a reader reading the controls has given up the controls. **And the pause HIDES the defect it needs**: opening the menu must drop every held direction, because §14 clears `down` only on a release that reaches `releaseHold` and the menu swallows that release -- yet a surviving hold thrusts nothing while the world is not ticking, so every figure over the paused frames is identical in both worlds. It shows up only past the close, as a player walking with no key down, and in a restart that leaves them walking away from the start. **Five controls were declared against a figure that cannot move, and each was a real finding.** `holds-survive-the-menu` named `heldThrusts` alone, which the pause flattens; `menu-lets-keys-through` named the quit reason, which fires in both worlds because the script's `x` lands after the page is closed; and `rebind-does-not-steal` named `wIsNothing`, which a REPLACE already moves -- the steal is only about keys another action still holds, so the reading is `actionFor` on the contested key. Its first mutation was also sloppy: `if (at < 0) splice(at, 1)` is `splice(-1, 1)`, which drops the last key of every other row and broke the config clauses too. **`KEYMAP` could not name the arrows.** It held characters with the four arrow keysyms in a second object beside it, so `forward` could be bound to `w` and never to Up, and `"w"`/`"W"` were two entries for one key a scancode has no case for. The table is keyed by a TOKEN now. The bindings persist to `~/.config/doom.cfg` as `M_SaveDefaults` wrote `default.cfg`, with the original's consequence: End Process loses the change. One pre-existing gap closed on the way: `-M` had no range check, so `-M abc` was `null`, which `mouseTurnPerPx` adds 5 to and turns into a silent sensitivity of zero -- a mouse that reaches the program and does not move the player, which is 393's own failure. **And the page every clause passed could not be READ.** `drawMenu` returned 8,261 pixels with every glyph in the right place, and a SCREENSHOT is what found it -- `m_menu.c` draws straight over the live view because its items are 15-pixel outlined patches, and 7-pixel `hu_font` over a lit wall is not that. Measured on E1M1's opening room: the font's body at relative luminance 0.1835 against a 99th-percentile background of 0.1450, a separation of 1.2. The view is dimmed through a row of `COLORMAP` at `LIGHT_LEVELS / 2` -- no new mechanism and no new colour, every lit pixel in the frame having come out of one already -- which puts the same background at 0.0344, a separation of 5.3. **The floor is a separation and NOT WCAG's 4.5:1, and saying so is the point**: the ink is the IWAD's dark red, so clearing 4.5 needs a background below 0.0019 where even an all-but-black row reads 0.0054, and a borrowed floor would have been met by blacking the view out entirely. Its control reads a LUMINANCE and not a count, because `drawMenu` returns the same count in both worlds. **Two further defects found by reading the diff rather than the clauses**, each now a clause with a control of its own: pointer motion was not gated on the open page, and `applyMotion` writes `player.angle` DIRECTLY outside the tic gate -- so a mouse turned a view the world had stopped under and its button fired the shot the moment the page closed; and the fight's counters are read off `world.stats` at exit, which a restart replaces, so a run that killed nine monsters and then restarted reported zero. **A critic found eleven more and every one was real**, which is the half of this worth recording: Backspace on the main page shut the menu without REPORTING the close, and the loop clears `paused` on nothing else -- so the game stayed stopped with the menu gone and only the quit key left. `saidForced` was sticky across six call sites that each wrote two of a message's three fields, so turning the messages OFF made the next pickup print as well and the setting suppressed nothing; the fix is `messageUp`, extracted for `handleKey`'s reason -- the defect was a COMPOSITION living inside the loop where no clause could reach it. A rebind's own confirmation was itself suppressible, which is the only feedback a key press into that page has. `bindTo` stole from the rows the page prints as FIXED: Tab bound to a direction emptied the automap row, `x` took away the only quit key, and `1` printed `USE 1` while `actionFor` went on answering `weapon` before it ever read the table -- all three now refused by name, in the menu and in the config file. `thrustsRefusedInTheAir` was the one counter the restart banking missed. Enter on a slider passed the ROW INDEX where `M_Responder` passes a literal 1, which was right only by coincidence -- Mouse Sensitivity being row 1 -- and `choose` is exported so a synthetic row at index 0 can separate the two, no clause over the real page being able to. Quit Game reported `x`, a key nobody pressed. And the comment's own arithmetic was wrong: 1.20 is WCAG's PADDED ratio where the probe asserts the plain one, 1.27. **And none of the node clauses said the KEY ARRIVES.** `menu.mjs` builds its own event records, so it proves what the program does with a key and nothing about whether one reaches it -- and Escape is the one key here with no `WKEY_*` row at all, bytes 27, 10 and 127 coming only out of `bytesForKey`, which `winhost` consults BEFORE `keysymForKey`. `bench/m37-doom/menu-desktop.py` closes it on the real desktop in Chrome: `doom` typed at the real prompt with `Input.dispatchKeyEvent`, then Escape, and the reading is the SURFACE -- mean luma over the rows `dimView` writes, band by band. 36.22 to 27.43 with 20 of 24 bands darker, against 0.00 and 0 of 24 for a non-Escape key. **Three defects in that gate before it could say anything**, each of which made it green or red over the wrong pixels: `wins[0]` is the DESKTOP and not the terminal on a real boot (three windows open), `.window canvas.surface` matches the desktop shell's own 2560x1720 surface before Doom's 320x200 one, and a sample over the whole canvas includes four bands of `STBAR`, which is deliberately not dimmed -- so it read 17 of 24 and looked like a partial dim. **Every control is a reader's, 2026-12-16.** A reader asked why the page printed six rows it would not change, and three of the four reasons did not survive the question: the weapon digits were fixed only because `actionFor` tested a `WEAPON_KEYS` list BEFORE the bind table -- a defect, not a constraint -- `quit` was fixed because vanilla quits on `F10`, which says nothing about a port whose quit is a byte key, and the mouse was never a key at all, so printing it among the bindings was a category error; `m_misc.c` has `use_mouse` and that is what it is now, a toggle whose OFF drops every pointer sample INCLUDING the button. **And `map` was bound to NOTHING**, which is 393 repeated by the page built to prevent it: `TAB` sat in the table for the whole milestone, `applyAction` has no `map` case, and both the manual and the page advertised an automap nothing drew. The reader found it by asking what the row was for. Deleted, with `am_map.c` named as owed. **The one real constraint is the ABI's and it produces two spellings rather than a refusal**: a bare modifier press reaches a process as nothing, so `run` is bindable TWO ways -- a modifier read off `mods` and reached by the arrows CYCLING the four, or an ordinary key `holds` tracks and Enter prompts for. Only the mismatch is refused, each way, because neither could work. Run is now sampled every tic rather than at the press, which a modifier cannot be. **The round trip caught the format lying**: `validToken` did not carry the modifier tokens the writer puts in `key_speed`, so every run reported a config it could not read -- seen only by a clause comparing `formatConfigText` against `parseConfigText` rather than either against a literal. **And `heldNow` threw for every caller that rolled its own `holds`**, `modifierOn` asking it about a row an object built from `HELD_ACTIONS` alone has not got, which took `specials.mjs` down. `bench/m37-doom/menu.mjs` is 76 clauses and 18 controls; `play.mjs`'s own loop-order gate refused the run until its needle was updated, which is the second time that gate has earned its place. Eighteen bindable rows fit above `ST_Y` at no readable line height, so the weapons are a second page -- Crispy Doom's own split. **Still absent: the automap, the episode and save pages, Read This, sound, and the three Options rows this port has nothing behind.** **Four renderer defects a reader photographed, 2026-12-17.** A reader sent four screenshots: a water flat hanging in a doorway two rooms away, a room's whole ceiling drawn over the shelves in front of it, and a wall of grey concrete reading as one flat sheet. All four are one bug and three more found beside it. **The bug is 467 and the frame stays FULL through it**, which is why nothing caught it: `R_RenderSegLoop` ends its two-sided arm `else if (markceiling) ceilingclip[rw_x] = yl - 1;` and `else if (markfloor) floorclip[rw_x] = yh + 1;`, and this port advanced the clip only where the BACK sector's own heights landed inside the opening -- false in exactly the case those two `else`s are for. Every seg behind then marked a span from the same stale row and the plane pass, which runs after every wall, painted over them; the last plane created wins a column, so the FARTHEST sector's ceiling covered the nearest walls. `--control stale-ceiling-clip` takes `planeOverwrites` to 8,375 of 46,172 plane pixels on E1M1's first frame, with `unwrittenPixels`, `planeSpanClobbers` and `missingFlats` all reading 0 in that world and `wallPixels + planePixels` clearing its floor BECAUSE the overwritten pixels are counted twice, once by each pass. `planeOverwrites` is the reading that can see it, counted at the WRITE -- a row the pass skips paints nothing and so overwrites nothing. **Fixing it exposed a second defect the off-by-one had been hiding**: 21 pixels on E2M2 that nothing paints, because the port ROUNDED both ends of a wall where vanilla ceils the top and floors the bottom, so the ceiling span, the wall and the floor span stopped tiling the column. Three ranges that meet exactly is the invariant underneath, and marking the floor from the wall's own last row rather than the row below it is the same invariant broken the other way -- a one-pixel band of flat along the foot of every wall. **And `markceiling`/`markfloor` are not "does the plane exist"**: a line between two sectors agreeing in height, flat and light reveals nothing and vanilla marks nothing, which before the rounding was fixed cost E2M2's start those 21 pixels and now costs only visplanes -- so its control reads the plane COUNT and not one pixel of the frame. **464: an unpegged upper texture hangs by its FOOT**, `vtop = backsector->ceilingheight + textureheight[toptexture]`, and the port used the back ceiling with no height added -- so a 128-row texture in a 32-row band showed its top 32 rows where vanilla shows its bottom 32, on every door lintel in the game. The lower texture takes no height and was already right, which is the asymmetry that made one of the two wrong. 96 of 320 columns of E1M1's first frame draw one. **465: Doom's fake contrast was absent for the whole milestone.** A seg whose vertices share a `y` is drawn one light level darker and one whose vertices share an `x` one brighter -- no light source, nothing computed, and the only cue separating two perpendicular walls of one texture at one sector light. 420 columns darker and 1,312 brighter, against 0 and 0. **466: the status bar over a 200-row frame is a stated cost and the HORIZON was never part of it.** `centery` is `viewheight / 2` and the viewheight a reader has is 168, so the eye line belongs on row 84 and sat on row 100: 100 rows of world above the horizon against 68 below, the floor at the player's feet drawn only into rows the bar then covers, and a frame that reads as tilted up. `VIEW_H` is one definition now and `ST_Y` is derived from it, because the horizon and the bar must name the same boundary. The sky moves with it -- `skytexturemid` is 100 and the column is walked from `centery`, so a sky indexed by the raw screen row was right only while `centery` was 100. **A critic found four things and none was a defect in the renderer; all four were about the measurements.** Two of this entry's own figures had been taken at an intermediate commit and no longer reproduced from the command citing them -- the class of error `docs/CONSTRAINTS.md` records fixing once already -- and every figure here is now quoted from a shipped control's own output. `upperFootOffBottom` was claimed as a reading of the drawn column and is algebraically a ONE-TERM check on the anchor: every other term cancels, so it cannot move for a wrong `vStep` or a `side.yOff` sign error, and 464 says so and records a painted-texel reading as owed. And `grate-drawn-with-the-walls` was still injecting the opening's old first row, so a control and its subject had drifted by one row while the control went on passing. **Two of the suite's own readings turned out to be poor instruments and both are recorded rather than quietly replaced.** `midBandLit` could not see the contrast at all while the horizon was at the middle of the frame: rows 100-140 straddled the eye line and the two arms cancelled in the mean. And `www/m37.html`'s animating-sample count moved to 0 and back to 1 inside this change -- the point at (213,33) was looking at the overwritten ceiling of a room two doors away, which is one of E1M1's nine sectors with a light thinker -- so the clause now records that the count is a property of the camera and the lattice and not of the renderer. **A level could not be FINISHED, 2026-12-24.** A reader walked to E1M1's exit, pressed the switch, and nothing happened. Both halves were real and the second is the one worth recording. **`world.exitRequested` had no reader.** It was written by `fireLine`'s exit verb and by §13's finale floor and consulted NOWHERE -- three mentions in the repository, every one a write -- so the press set a string into a property and the level went on for ever, at every skill, on every map, with nothing raised anywhere. **A flag nobody reads is not an error**, which is exactly why no probe caught it: `specials.mjs` asserts the line FIRES, and it did, returning `{fired: true, verb: "exit"}` while achieving nothing; the fight and movement probes never reach an exit at all; and every exit in the episode is 653 units or more from its map's start, so no clause had ever been near one. **And the switch did not look pressed.** `P_UseSpecialLine` case 11 is TWO statements -- `P_ChangeSwitchTexture(line, 0)` then `G_ExitLevel()` -- and this port had only the second, the exit branch returning before all four `pressSwitch` call sites. Worse than a missing picture, because the row is `once`: the line marks itself spent one statement earlier, so the press is consumed, the wall does not move, and every later press answers `spent` for ever. A reader gets scenery with the lever filed off, which is this repository's own live-looking control in the one place it costs the whole game. Ten lines move and not nine, measured: E1M7's line 1436 is an exit the mapper placed already showing `SW2PIPE`, and `SWITCH_OF` is built from `SWITCH_PAIRS` both ways, so that one un-presses -- vanilla's behaviour over a mapper's choice. E1M8 contributes none, its exit being the finale floor. §18 is `wi_stuff.c`, with `PAR_TIMES` from `g_game.c`'s `pars[1]`, `LEVEL_NODES` from `lnodes[0]` and `WI_ANIMS` from `epsd0animinfo` -- all transcribed, a par time and a position on a picture being derivable from nothing. **The denominators are the subtle half and the most plausible wrong answer here is a number, in range.** KILLS counts `world.mobjs`, the list the SKILL spawned, and not `level.things`, or a reader who killed every monster present is told they did not; ITEMS counts the nine `PICKUPS` rows carrying `MF_COUNTITEM` -- the two bonuses, the soulsphere, the six powerups -- and `--control every-pickup-is-an-item` is the world where every clip, shell, medikit, weapon and key counts, which reports 14% on a level a reader has emptied. The flag is transcribed per row rather than derived, because 2013 and 2011 are both `give: "health"` and only one is an item. **`restartAt` grew a map argument rather than a sibling**, so §17's New Game and §18's advance are one `P_SetupLevel` path. **`scripts/trimwad.mjs` carried no intermission artwork**, the same shape as the menu's at 454: 64 `WI*` lumps are now kept by name (108.6 KiB), the sprintf-generated ones derived from `MAPS` so a tenth map needs no edit, and the assembly refuses on an absent one. 227.0 KiB of the 335.6 KiB a blanket `WI` prefix would take is art for episodes two and three or for a deathmatch this port has no code for. **But 33 of those 64 DRAW NOTHING and the refusal was passing over them**: Freedoom ships the splat, both `WIURH` pointer frames and all thirty `WIA0*` frames as 1x1 patches with no opaque pixel, its world map being one static picture -- so `blitPatch` treats present-and-empty exactly as absent and the gate verified nothing about half its own set. That is this repository's "a lever that cannot move" in a refusal rather than a control, and the honest form was to COUNT them and print the figure on every run rather than refuse data the product ships. The second page therefore carries no splat and no blinking pointer; what names the next level is the `WIENTER` heading and the `WILV0*` patch under it. **The screen was drawn and read before it was believed**, which is 454's lesson applied without being re-learned: three pages rendered to PNG through the real `frameToRgba` and looked at, not a pixel count trusted. `bench/m37-doom/intermission.mjs` is the gate, 22 clauses and six controls, and it drives `run(env)` END TO END over a WAD fixture whose E1M1 player start is moved 20 units in front of line 407 facing it -- test DATA derived from the shipped WAD, because a scripted walk over 653 units would be a test of the collision code with the intermission as a bystander. **Two of its six controls moved nothing on the first run and both were findings about the readings, not the code.** `time-not-padded` declared `timePixels42` as moving, and 42 is two digits already -- only a field under ten can move, so the declaration had been read off its own prose rather than its patch. And `a-release-accelerates` could move nothing at all, twice over: the driven script sent only key DOWNS, so there was no release for it to act on; and once a release was added, `runIntermissionKeys` STILL held at three in both worlds, because accepting the release ends the screen one press sooner and the presses after it fall through to the game, the two effects cancelling in that count exactly. The frame COUNT is what separates them, 8 against 6. **One clause was asserting the bug.** `timePixels605 > timePixels65` looked obviously right and is false for a correct port: `WI_drawNum(x, y, n, 2)` zero-pads, so 1:05 draws "01:05" and 10:05 draws "10:05" -- the same five glyphs and the same digit multiset, hence identical ink. Equality is the correct assertion and the padding can only be proven by a control, no arrangement of correct times revealing a glyph count. **A critic found ten things and all ten were real**, which is the half of this entry worth keeping. **Barrels counted as monsters.** `levelTotals` answered `world.mobjs.length`, and `spawnMobjs` spawns everything with a `MONSTERS` row -- a barrel stands, takes damage and runs a death chain, so it has one. Measured on the shipped WAD: E1M1 51 against 29 countkill monsters and 22 barrels, E1M3 110 against 97 and 13, E1M7 225 against 209 and 16. A reader who killed all 29 and left the barrels standing was told 56%. **It is the defect the `countItem` rows exist to prevent, arriving on the kills half of the same screen, written by the same hand that had just written the warning** -- and the numerator was wrong the same way, `stats.killed` counting every mobj death, so the percentage was wrong at both ends. `killCount` is `player->killcount` now and `stats.killed` keeps its meaning. **The level advance was a REBIRTH.** `restartAt` installs `spawnPlayer(lvl)`, so finishing E1M1 holding the shotgun with 180 armour handed E1M2 a reader with the pistol, 50 bullets and nothing else; `G_PlayerFinishLevel` clears `powers` and `cards` and NOTHING else. The `restartAt` comment had asserted that New Game and the advance are the same call in vanilla -- they are not, one is `PST_REBORN` -- and sharing one path on the strength of that comment is what lost the arsenal. **And the pressed switch was drawn ZERO times.** The gameaction pass sat below the event poll, so the press and the state change landed in one iteration and `const st = wi ? null : renderFrame(...)` skipped the view; `D_DoomLoop` runs `TryRunTics()` then `D_Display` and handles the action at the top of the NEXT iteration, so vanilla draws one frame of the level with the switch already flipped. The texture fix was real one layer below the reader, and `exitSwitchesChanged === 10` asserted the sidedef's field and not a frame -- `runLevelFrames` is 17 of 24 now and the control takes it to 16. Five smaller ones, each with its own scenario: the next level's first frame rendered from the previous level's `viewz`; a level advance reported to the reader as `1 restart(s)`; the previous level's pickup message still inside `MESSAGE_TICS` on the next level's first frames, because `account.tics` does not advance while the intermission is up; `WISUCKS` placed at a literal `x - 48` where the patch is 56 wide on this WAD; and `WI_SPACINGY = 33` used for the stat rows when `WI_drawStats` derives `lh = (3 * num[0]->height) / 2`, which is 22 -- 33 is the NET-GAME table's pitch, a real constant and the wrong one, and the doc comment claiming "every figure a literal there" is what hid it. **Four more of my own control declarations were wrong and the rig refused each**, which is now five across this change: `barrels-count-as-kills` declared `slowKills` as holding when a broken denominator breaks the percentage by construction; `the-advance-is-a-rebirth` declared `kitCarried`, which scores `carryPlayerInto` directly and cannot see a removed CALL -- only the driven run can, and only once the fixture put a shotgun where the player spawns, since with nothing in hand a reborn player and a carried one are the same player; and `flag-has-no-reader` declared `runRestarts`, a reading that stopped moving because a DIFFERENT fix in the same change made the advance stop counting as a restart. **A fixture needs the thing's FLAGS and not only its position**: all four of E1M1's shotguns carry `MTF_NOTSINGLE` or the easy-skill bit alone, so at the default skill in single player none of them spawns, and a fixture that moved one onto the player's feet still had the player walk over nothing. **Still absent: the automap, the episode and save pages, Read This, sound, splash damage, and `info.c`'s 967 states.**
| M38 | A screen saver as a PROCESS, the kernel's idle count, and a loading screen over the boot | — | 1 | **done** — the ask had two readings that need different mechanisms, so it was settled with the owner before either was built (P23): a screen saver can be page-side chrome beside the taskbar, or a process plus whatever the kernel must publish for it. The owner chose the process, and the division is X11's rather than invented — the server counts idle time because it is the one place every input event passes through, and MIT-SCREEN-SAVER publishes that count to a client, so xscreensaver is a daemon that polls it. `WinMgr.feed` is that one place here. The kernel counts, `/proc/idle` publishes, `/usr/bin/screensaver` reads, and the kernel knows nothing about screen savers. **No syscall was added** — the count is a `read` of `/proc`, which is what `cat` does — and the whole ABI cost is one role value, `WROLE_SCREENSAVER`. **One measurement chose the mechanism's shape and it is the finding worth having.** The obvious clock is "time since the last syscall"; under it the saver's own repaint — a `win_draw` every frame — resets the clock it is waiting on, so a blanked saver survives 0 of 1,000 frames, with nothing thrown and `/proc/idle` reading correctly throughout (456). **A still pointer was the second**: a full-screen window appearing under a stationary cursor makes a browser report that cursor again, and a saver blanking IS that — counted, the saver is dismissed by its own arrival, blanks at the next timeout and cycles for ever, 1,200 dismissals over 1,200 frames against 0 (457). `WinMgr.pointerAt` is kept apart from `WinMgr.pointer` because one is a GESTURE that a modal clears and the other a PLACE that must survive it. **The role's geometry is one word** — `this.surface()` and not the work area — which is the whole difference from `WST_MAX`, and a saver sized to the work area stops at the top of the taskbar and leaves the bar lit under an otherwise blank screen (458). **Nothing was added to the taskbar, Alt+Tab or `appFrames`**: `inWindowList` is an inclusion list, so the new role was excluded by construction, which is the shape that rule was written for. **Two of the four controls were themselves defective and the gate caught both.** `idle-from-any-syscall` first renamed `noteInput` and defined an identical one beside it — it patched a real file, matched its needle exactly once, and changed nothing, which is `CLAUDE.md`'s INERT species arriving in the control of a change written against that very paragraph. And `no-raise-pin` read as wider than its declaration because a clause named "the raise was granted" had been written as "second from the top of the stack", which is the pin measured again under another name. **The loading screen went the other way, and not for symmetry**: it covers the gap between `diag.open = false` and the desktop arriving, which is a gap in the PAGE's own lifetime — there is no kernel for part of it, no `/usr`, and no process that could draw. It is raised only after `requireIsolation` has returned true and taken down by three paths, because a cover over a refusal is a cover over the only thing a reader has (459). **Then both timings became settings, and the ask for them found that `/proc/idle` could not express the second half of it at all** (471): `inputs` counts a mouse pushed across the desk, so "wake only on a press" needed a THIRD FIELD and not a timing — `keys`, the subset that were a key down or a `WPTR_DOWN` pointer record, which is Linux's own `EV_KEY` grouping rather than an invented kind. The defaults are 20 s and a 1 s wake grace, by instruction, kept in `~/.config/screensaver` with the saver as the one writer and one broadcaster (`color-scheme`'s shape) and `src/bin/control.mjs` spawning it; the panel grew the tab strip its header had refused "over a decision nobody has made", the ask being that decision, and a timing is a value a press steps along a ladder because the display list has no text field. **Rewiring the signal found a live defect**: the poll was wrapped in `unInterrupted` and `-EINTR` broke the loop, so a panel press would have killed the running saver rather than retiming it. `bench/m38-screensaver/timings.mjs` and `bench/control-panel/probe.mjs` are the gates, 58 clauses and 10 controls, with the clock injected so both edges of a twenty-second timeout are reachable in microseconds. **Then a reader reported it did not work and it did not** (472): nothing staged the saver on the product, so the bare URL ran none at all at any timeout while every clause above stayed green — `www/m38.html` spawns its own. `DESKTOP_PROGRAMS` is the product's list now, `every program the product stages is running, the screen saver included` is the clause that was missing, `--negative saver-unstaged` is the world as it shipped, and `bench/m38-screensaver/product.py` sits still in front of the bare URL and watches the screen go dark: 21.5 s from navigation, observed. **The timings are a `win_menu` dropdown** and "Sleep after" is the reader's word for the first of them | **Owed: an inhibit.** freedesktop publishes `org.freedesktop.ScreenSaver.Inhibit` and X11 has `XScreenSaverSuspend`, so a video player can say "not now"; nothing here can, and a reader watching `doom` stand still will be blanked. It needs a channel — a syscall, or a file a process writes — so it is a decision about the ABI and not an addition to the program. **Owed: the engine claim behind 456.** No measurement here establishes that any particular engine emits a move record for a layout change under a stationary cursor; the guard is justified on its own terms and the measurement is of the mechanism over a synthetic stream. **Not built: a lock.** A screen LOCKER would make a security claim this project cannot honour, the realm lockdown being hardening and not a security boundary. **Not built: a second saver.** Windows 7 ships six and a picker; a second here would be a flag and a second drawing with nothing new to learn from it |
| — | `img` decodes four image formats, opens a file of any size and takes a dragged-in one, and `imgview` is renamed `img` | — | 0.5 | **done** — the viewer draws png, jpeg, gif and webp through `DL_BLIT` instead of reading a PNG's IHDR and drawing its type icon, and the `MAX_DRAW_PX` cap that made every photograph a type icon is gone. **The measurement ran before the drawing path and it ruled out a format the ask named.** `bench/img-formats/` decodes all five candidates inside a real process in M6's stripped realm, in both engines: png, gif and webp come back pixel-exact against `/usr/share/logo.rgba`, jpeg at a worst channel delta of 15, and **SVG is REJECTED in both** — "The source image could not be decoded" in Chrome, "The image could not be decoded" in Firefox — with a stated MIME type changing no answer. A worker has no document to resolve an intrinsic size against and the display list has no path op, so there is no `DOBJ_SVG` and `src/share/logo.svg` ships as the subject of that refusal; the owner was asked and chose to skip it. **The op was the one already there.** `DL_BLIT` carries no destination extent, so the program scales into the payload and `stripPlan` cuts it: one data object reused, one blit per strip. That is `src/abi.mjs`' `stripPlan` now, moved out of `src/bin/pdfview.mjs` because two programs need it and a program may import nothing else — `bench/pdf/probe.mjs`' `budget-bounds-the-page` control was retargeted at the new home and still moves its one clause, which is what says the move did not detach it. **Constraint 319's conclusion is corrected rather than quietly dropped**: its two cost figures were right and its comparison was not. **What the corpus did to a passing check is the finding worth keeping.** Four more files in `/usr/share` shifted the listing and m10 dragged `logo.jpg` where it meant to drag `logo.rgba`; m23's `and the payload is the file's own pixels` asserted byte equality over a file that is lossy by construction and is now two clauses, a bounded per-channel delta and a floor of exactly-equal samples, so neither tolerates what the other asserts; and m23's `and the drawn pixels are the payload's own` met its sample floor on TYPE ICONS alone once the directory held ten rows, so `--negative no-thumbs` stopped moving a clause it is declared for and the gate said so. A floor on how many samples were taken is not a floor on what was sampled. **AND THEN A READER DROPPED A REAL SCREENSHOT ON IT AND IT FAILED, WHICH WAS TWO DEFECTS AND NEITHER WAS ABOUT A FORMAT** (constraints 468, 469). `-f` wrote the file's bytes into a data object so `show` had an fd, which put `DOBJ_MAX_BYTES` in front of every file: the reader's 1,435,534 B PNG answered `dataobj_set: EFBIG` with the bytes read whole and the decoder never called, and the figure is stated nowhere -- the thumbnail path's own ceiling is four times larger and had already drawn the file. And a drop from the reader's own computer offers `DOBJ_PATHS` alone, so every dragged-in picture was refused `no image here -- it offers paths (ENOTSUP)` at every size. `bench/img-formats/bigfile.py` reproduces both at a real window over three noise PNGs sized either side of the object ceiling, and its two controls are the two defects kept apart: `object-round-trip` moves the two over-ceiling fixtures on BOTH routes, `no-path-drop` moves all three on the drop route and none on `-f`. **Two of the three tests the path branch needs were learned by being wrong**: without a `TAKES` test on the name a pasted `.txt` was opened and 1,168 bytes of prose went to `createImageBitmap`, which m10 caught; and `show` returning an errno where every other branch returns a row faulted the process on `row.at`, so a refusal arrived as a HANG, visible only inside a control world. A control pointed at `TAKES_MASK` verified nothing -- the mask is the hover colour and a host drop raises no `WEV_DRAG_ENTER` | **Owed: no svg.** A rasterizer would have to live in the page and a route back to the process does not exist. **Owed: `bench/m10-data/shell.py` still derives the pixel to read from `floor(c.width / 16)` and uses that origin on both axes**, which is the non-square reading M16 opened and this change did not close |
| — | A file can be renamed from the desktop: the reader can read the name they are typing, the field takes keys on both routes, and a launcher keeps its format | — | 0.25 | **done** — from the owner's *"actually be able to rename files from desktop Home Screen"*, and then from their report that the menu's Rename row *"opens what looks to be a text input but i can't do anything"*. **Three defects on one field** (constraints 474, 475 and 476), each reported by the reader after the previous one was fixed, and each invisible to the measurement that preceded it. **The menu route never took a key**: `closePopup` empties the popup element, so the row a reader clicked stops existing and `document.activeElement` becomes `<body>`, which is no window — measured, `CANVAS.surface` after the right press and `BODY.live` after the row. F2 hid it because the press that selects an icon also focuses the canvas. `WinHost.focusWindow` is the route back and `openContextMenu`'s `onClosed` the one caller; **only the click path loses the keyboard**, since the popup focuses nothing when it opens, so the hook is load-bearing on one path and idempotent on the other. **A launcher is renamed by its `Name` and not by its filename** (476): the field was opening on `doom.desktop` — the extension this system hides everywhere else — and typing over it produced a file `parseDesktopEntry` never sees again, so the row fell back to its filename, the icon to the generic page, and a double-click opened nothing. **The mechanism had only one candidate**: `buildRows` draws the row from `entry.name`, so renaming the FILE would leave the icon's text unchanged — a rename that appears to do nothing. `withDesktopEntryName` edits one line and copies the rest, because regenerating from the parser's four kept keys would drop `Comment`, `Categories` and every `Name[xx]`. **`row.argv` is the discriminator and never the suffix**, so an unparseable entry keeps its filename on the row and in the field. **The probe now drives both routes and a real launcher on one load**, 20 clauses with 6 controls, and `--control no-hand-back` holds two of them on purpose — the field still opens and draws correctly, and a dismissal still costs nothing. **`--control rename-moves-the-file` is the sharpest and the drawn label is not among its four**: a renamed filename is drawn as that filename, which is the very text the reader typed, so the desktop looks right in both worlds and only the filesystem, the entry's own bytes and the launch can tell them apart. **Three of the five reds this slice produced were the rig and not the tree** — a clause reading drawn text that a narrow box legitimately clips (twice), a phase leaving an open edit behind it, and a phase inheriting a prompt the one before it had taken away; `m26.typed` answers the empty string when its click finds no prompt, and reading that as success put a red three clauses away from its cause. The probe now takes the prompt per phase, refuses an unreachable one as a FATAL, and dumps its readings on any failure. **The measurement came first and it moved the scope** (constraint 474): F2 over a selected desktop icon already opened the edit, the icon's own context menu already carried a Rename row, typing already reached the draft, and Enter already moved the inode — measured on the bare URL at 1400x980 / dpr 2, with `ls ~/Desktop` showing the new name. Renaming was never the gap. **Reading the name you were typing was.** `cellItem` drew the draft as a centred mono run bounded by `DLT_ELLIPSIS` and a 76 px label box, and that flag is declared and not implemented by the renderer (355) — so `probe-rename.txt` drew `be-rename.` inside the field with `txt` on the wallpaper beside it, both ends of the name off the box and no mark saying it had been cut. **So the ask had a true answer and a useless one**, which is why the clauses split between the field and the filesystem: a single clause over "can it be renamed" was green throughout the defect. **The field left its cell, which is what Windows 7 does and not a liberty**: a desktop cell is `DESKTOP_VIEW.cellW` 80 px and `monoFit` puts ten mono characters in its label box, short of every name this desktop ships, so `renameField` widens the box to hold the draft, centres it on the cell, pushes it inside the viewport and left-aligns the text with a caret after it. It is an **overlay** because a box wider than its cell is painted over by the next cell in `paint`'s loop, and its ops are built BEFORE that loop so the `DL_MAX_OPS` reservation counts them — a guessed reservation is the refused-batch defect, where `win_draw` drops a batch one op over the cap whole and the window silently stops repainting. **Two clauses and not one, and the controls settled that rather than the design**: narrowing the box with `tailTo` in place cuts the name and keeps the fit, dropping `tailTo` keeps the name and loses it, so `field-in-the-cell` and `as-it-shipped` are complementary rather than nested and each satisfies what the other breaks. **A control was wrong before the code was**: `ellipsis-believed` — the raw draft with the widened box — moved NOTHING, because a box sized to the draft cannot be overrun by it, and the run said so rather than the docstring. **And the overlay introduced a defect of its own, found by a critic**: lifted out of `paint`'s loop it no longer vanishes with its row, and clamped into the surface it was pinned at the viewport's edge over a different file while still taking keys — `inView` is the loop's own visibility test, shared, and `--control field-ignores-the-viewport` is that world. `bench/desktop-rename/probe.py` is 10 clauses green with 4 controls moving 3, 2, 1 and 1, each exactly its declared subset; the field is read off the desktop's own surface and not a screenshot, because `labelPoints` in `www/deskgrid.mjs` excludes every `DLT_MONO` run and an open field is one. The scroll phase's premise is a clause too, read off the drawing rather than from `scrollMaxFor`, which answers 242 over a desktop no wheel ever moved. `scripts/cdp.py` gained `F2`, which it had no virtual key code for. `python3 scripts/check.py --jobs 1` → `ran 39  passed 37  failed 0  broken 2`, both BROKEN pre-existing and neither in a file this touched | **Owed: the ordinary cell label still overruns.** A desktop name longer than its cell is drawn past it for 355's reason exactly as the field was, and this change did not fix it: the label is drawn in the UI face, so bounding it needs `/dev/advance`'s table rather than `MONO_ADVANCE_PER_PX`, which is its own slice. **Owed: `tailTo` is unexercised at its own bound.** The widened box holds any name shorter than the surface, so the tail clip only binds past ~190 characters and no clause reaches it. **Not built: select-the-stem.** Windows opens a rename with the name selected and the extension out of it, so the first keystroke replaces; here the draft opens with the caret at the end and typing appends, which is `beginRename`'s stated choice and was left standing |
| — | `pdfview` scrolls and zooms by gesture, and a key that cannot move the page stops redrawing it | — | 0.5 | **done** — the reader's report was "pressing up/down on a single page or at the end of a page causes the screen to blink", and the scroll and zoom the ask names were already bound to keys and reachable by no gesture: no bars, no drag, no wheel zoom. **The ask had two readings and both were built without asking, because the two share a mechanism** (P23): page-at-a-time with panning, and continuous scrolling across the document. What ships is the behaviour of both — bars, a thumb drag, a track press, a page-pan drag, shift+wheel across, and a scroll that CROSSES a page edge into the next or previous page and lands at its head or foot — without a continuous-layout rewrite, which would make a page boundary a thing the layout rather than the reader decides. **The blink was TWO mechanisms and a browser frame recorder is what showed neither is visible alone.** Every arrow press called `repaint()` whether or not anything had moved, and `repaint()` issued a `DL_CLEAR` in its own `win_draw` with the page's six strips in six more; `WinMgr.draw` is a `K.post` and the host handles each batch as its own task, so the browser was free to present a canvas wiped to paper. Measured over 169 frames of eight Downs on the one-page `src/skel/Desktop/Resume.pdf`: the guard removed alone redraws the SAME picture — 56 wasted batches with the ink CONSTANT at 2026, a reader seeing nothing — and the clear put back alone is UNREACHABLE, since with the guard in place that key draws nothing for a clear to precede. Together the ink dips to 352 of 2026, five sixths of the page gone. The fixed tree holds 2026 across all 169 frames at 0 batches. **The metric was wrong twice before it was right**: `ink == 0` scores a partly-drawn frame clean, and a fraction-of-maximum threshold reads the clean tree's own zoom (1427..3013) as torn — a key that moves nothing owes an IDENTICAL picture, so `lo == hi` is the assertion and it needs no constant. **A second defect was found by reading rather than by report**: the sheet and its border were display-list ops UNDER the blits and `renderInk` filled the buffer with `PAPER`, so a page zoomed smaller than the viewport sat on a ground of its own colour with its edge painted underneath; both now live inside the bitmap over `BODY_FILL`. **The bar arithmetic moved to `src/views/scrollbar.mjs`** because a program may not import another program, so the viewer's choice was a copy or a view — and what a press on the TRACK means is deliberately NOT in it, both callers paging by their own viewport through their own clamp. **Zoom holds a page point fixed**, the pointer's under ctrl+wheel and the view's centre under `+`/`-`; without an anchor `fitPage` pins an enlarged page at 0,0 and a reader two thirds down the page pressed `+` and arrived at the top of it. **Three of the node probe's own controls disagreed with their declarations and the both-ways gate caught all three** — each was a true consequence read before the declaration was widened, and one of them is what produced the three-needle world above | **Owed: no continuous layout.** Pages are a stack and not a strip, so two pages are never on screen at once and a crossing is a jump rather than a scroll. **Owed: no second engine.** `bench/pdf/firefox-pdf.py` drives `--text` and the ink phase and reaches none of the new gestures; the frame reading is Chrome's alone. **Owed: no cursor change on a pan.** `WCUR_MOVE` exists and the page moving under the hand is the only feedback a reader gets. **Owed: `barAxis` derives `max` as `contentLen - viewLen`** and its docstring claimed the caller passed it in -- carried verbatim out of `src/bin/editor.mjs`, where it was equally untrue. `src/bin/pdfview.mjs` clamps with `scrollMax` in SURFACE px while the bar computes the same quantity in CSS px, so the two agree only up to `px()`'s rounding; closing it is a signature change in two programs. **Owed: the ground and the bar track are both `PLATE`**, so an exposed stretch of track has no edge against it -- the thumb carries the reading. **A critic found five more after the first measurement and every one was real** (`docs/designs/REVIEW-CODE-2026-11.md`'s shape): the refusal reached only `env.std.warn`, which for a desktop-launched viewer is a pty nobody reads, so the fixed tree answered that key with NOTHING AT ALL -- the live-looking-button defect arriving inside the change that cites it, and the probe's own clause passed because it captured fd 2. `statusLine` then turned out to read `state.why` only on its no-model branch, so a refusal on any drawable page was discarded whatever set it. `GROUND` was `BODY_FILL`, which in `SCHEME_DARK` is byte-identical to `PAPER` -- the sheet separated from its surround by a 1 px rule, in exactly one scheme. A repaint that landed no strip drew its fallback text over the previous frame, the removed clear having been the floor. And a primary press on the STATUS BAND panned the document, `barAt` answering null for everything that is not a gutter. Four clauses, one control (`no-strip-lands`, which asserts coverage HOLDS) and a rewritten coverage instrument -- an x-interval union per row, the flag form having credited a row to any full-width fill |
| — | `pdfview` draws the document's own characters instead of folding them to ASCII | — | 0.25 | **done** — a reader asked what `31 substituted` meant on their own resume's status band, and the answer was that the parse was replacing 19 `◦`, 5 `•`, 5 `–` and 2 `→` with ASCII stand-ins. **The fold was a rule about a table nothing on this path reads.** `advanceWidth` prices `ADV_CP_MIN..ADV_CP_MAX` and answers null outside it, so `foldToAscii` mapped some sixty characters into that range — but a PDF supplies every run's own position, so neither `src/views/pdf.mjs` nor `src/bin/pdfview.mjs` calls `advanceWidth` at all, `encodeTextRun` has always been UTF-8, `src/wm/surface.mjs` hands the string to `fillText`, and `src/wm/terminal.mjs` holds a `TextDecoder("utf-8")`. Every layer was already Unicode-clean and the fold was in front of all of them. **And on that page it was not even about the picture**: the glyphs are drawn from the document's OWN embedded outlines, through `t.codes`, so the folded `text` reached only `--text` and a fallback run — the band reported an approximation of something drawn correctly. **What is left is a substitution and not a fold**: `charsOf` answers `\ufffd` for a code the document's own `/Differences` NAMES and no table resolves, and it is kept AS `\ufffd` rather than folded to `?`, because a `?` is indistinguishable from one the document contains. **The risk the fold was covering is real and is now counted rather than averted**: a run with no outline is drawn in the shell's typeface, whose coverage nothing here can ask about, so a character past the advance table draws as a box — `glyphUnpriced` counts exactly those, read from `fallbackRuns` because `renderInk`'s five fallback decisions across four `return out` sites would be five copies of one rule. **A count cannot name a set, which is how this survived a 58-clause probe**: `bench/pdf/chars.mjs` prints the characters a page carries and would have shown it in one run. **Adding the reader's own document to the corpus made THREE existing controls reach further** — `cmap-stops-at-a-name`, `no-png-predictor` and `no-object-streams`, because a real 1.5 file exercises the cross-reference stream, the PNG predictor, the object streams and the subset fonts at once where the hand-built sample isolates one structure per page; each declaration was widened with its reason and `•` surviving the CMap control at its full 5 is the informative half, since it says the two bullet levels come from different fonts. **The new control's own docstring was wrong and the gate caught it**: it claimed the unmapped-name clause would not move, reasoning over the COUNT, which does not move, while that clause also asserts the TEXT, which does | **Owed: the shell's font coverage is still unasked.** `glyphUnpriced` says a character was handed to a face that may lack it; whether it drew is a browser fact and no probe reads it back. The instrument would be `bench/m19-advance/probe.py`'s — measure in the renderer's own context — extended with a coverage test. **Owed: the advance table still stops at ASCII.** Extending it is the mechanism already in place (`/dev/advance`, `decodeAdvances`, `encodeAdvances`), but `ADVANCE_TEXT` is 31,613 B against `MAX_INLINE`'s 65,404 and a single read, so roughly 95 more code points fit and the set would have to be chosen rather than taken wholesale. **Owed: `scripts/mkpdf.py` still writes a paragraph saying this system can rasterize no font program**, which `src/views/typeface.mjs` has made false; it is shipped document content and was left alone by this change |
| — | `pdfview` keeps the band for navigation and puts the document's counts in Properties | — | 0.25 | **done, by instruction** — the owner's words after reading `31 substituted` on their own resume: *"not surface this information in the actual pdf view. maybe it should be in properties or something instead."* **The split is by whether a reading answers a GESTURE or describes the DOCUMENT.** The band keeps page N of M, the zoom, the rotation and `why`/`edge` — the last because it is the answer to the key just pressed, and a refusal with no visible response is the live-looking-button defect this same branch fixed a day earlier. Everything about what the page HOLDS — the substitute-face runs, the unpriced characters, the unmapped names, the invisible runs and all eight `dropped` keys — moved to `propertyRows`, which is **rows and not a drawing**, so `bench/pdf/viewer.mjs` scores them under plain node. **It is a real properties panel and not a warning dump**: the file, the PDF version, the page count, the page size in points, the font count, the run count, and *which route found the objects* — the one document fact that is about this program rather than the file, since `object` falls back to a scan and a broken cross-reference table otherwise opens looking perfectly correct. **An OVERLAY and not a second window**, which is the one choice worth arguing with: `src/bin/editor.mjs` raises real owned windows for its two dialogs and that is more Windows 7, but this adds no window accounting, no owner chain and no second event loop for a read-only reading of a page already parsed — and moving it behind a `win_create` later changes no row. **Three things the drawing had to get right and only one is obvious.** The clip must be RESET first, because every op above it is inside the paper box while the panel is centred on the larger client area — without it the panel is silently cropped to the page and a reader sees three of its rows. It is drawn AFTER the band, or the band's own plate paints over its bottom edge. And a row is CUT at the panel's foot, since the box is clamped to the window and a run drawn below the plate lands on the page: legible, wrong, attached to nothing. **`i` and not Alt+Enter**, Windows' own binding — a modifier chord is the shell's (312) and a program taking one borrows the window manager's. **Escape is a BYTE and not a keysym**: the `WKEY_*` table runs DELETE, INSERT, MENU and the twelve function keys and stops, so it arrives as 27 the way Enter, Tab and Backspace do; it falls THROUGH with no panel open, because an unbound key is not a live-looking control. **A clause of this probe asserted the wrong field and the run said so**: Escape with nothing open was expected to raise `quietKeys`, which only the branches that HANDLE a key touch — "a binding ran and moved nothing" and "there is no binding" are different claims and only the first is the blink's subject | **Owed: the honesty rule now needs an open panel.** A page drawn with three missing images looks complete until `i` is pressed, where the band used to say so unprompted. One WORD on the band — not a count — pointing at the panel would restore it without the noise the owner asked to remove; it was not added unasked. **Owed: no right-click route.** Windows reaches Properties from a context menu and `win_menu` exists, so the row is expressible; a key is the whole of it today. **AND THEN IT WAS LOOKED AT, WHICH FOUND THREE DEFECTS NO CLAUSE COULD.** The panel did not appear at all: `DLC_RESET` rides the op's FLAG word and it had been written into `a4`, which is a clip to a 0x0 rectangle — every op after it discarded, nothing raised, the kernel validating a correct batch, and 48 clauses passing because `WinDouble` records ops without applying a clip and is therefore gentler than the renderer it stands in for (constraint 98). **`Fonts 0`** over a document whose eight embedded subset fonts it was drawing outlines from, because `readPage` replaces the model's `fonts` Set with an Array and `.size` is `undefined` — both spellings legal over either shape, so only a comparison with the parse can tell. And the LAST ROW WAS CUT, seven of eight, because the box's height and the drawing's row stepping were two expressions for one quantity that disagreed by the two gaps around the title's rule — on a clean document that row is the one saying every run was drawn. Each is now a clause: the reset's flag word, `Fonts` against the parse's own count, and every reported row being a row drawn. **The second engine found a fourth, in the earlier scroll work**: an unreadable file drew 16,240 ink px of scroll bar above the status band, four fifths of a real three-page document's, because the bars were drawn whatever the page was — a full thumb saying "nowhere to go" about a document that could not be read at all. `--control bars-without-a-page` is that world | **Owed: a double that clips.** `WinDouble` would have to apply `Surface.replay`'s own intersection, which is the renderer's and not the probe's; until it does, a clip defect is only visible on a screen. **Owed: no right-click route.** Windows reaches Properties from a context menu and `win_menu` exists, so the row is expressible; a key is the whole of it today |
| D0 | RV32I interpreter + one real binary | 6 | | ⬜ D |
| D1 | Sv32 MMU: page tables, TLB, faults | 3 | | ⬜ D |
| D2 | Traps, timer, real preemption | 2 | | ⬜ D |
| D3 | Scheduler policies, swappable | 3 | | ⬜ D |
| D4 | `fork`, copy-on-write, demand paging | 3 | | ⬜ D |
| D5 | Device bus, providers, hot-unplug, RAID | 14 | | ⬜ D |
| D6 | Two tabs, minimal NFS | 3 | | ⬜ D |
| D7 | Page harness, scrubber, check runner | 6 | | ⬜ D |
| D8 | 35 principle pages | 14 | | ⬜ D |
| | **Option D total** | **54** | | |

Option D is **54 days standalone**, plus the 3 that fold into M3 and M5 = 57 total, the figure in
`docs/LEARNING-MODE.md` §9. D0 is 6 rather than 4 because it carries the prebuilt binaries; D5 is
14 because it carries the device bus, the provider table, PIO-vs-DMA, the latency harness,
hot-unplug and RAID.

Options B (+65, WASI binaries) and C (+100, canvas compositor) are in `PLAN.md` §6. None are
started.

**Three of option D's days fold into the spine and should be taken regardless**, because for the
first 30 days they are the only visible thing:

| | Folds into | Est | Why now |
|---|---|---|---|
| `/dev/trace` ring + dropped-record counter | M3 | 1 d | **Re-measured at 19.4 ns/record** (the 4 ns below was ~5× low) — 0.28% of a syscall at two records per call. Tracing is still free enough to be always on, and it is the debugger for everything after it. `docs/CONSTRAINTS.md` 72. |
| `top` and `strace` as real programs | M5 | 2 d | A live syscall histogram on day 3 is a better M0 deliverable than a number in a terminal. |

The trace ring needs **>=16 MiB** and a visible dropped-record counter: a 1 MiB ring holds 32,768
records and wraps every 0.5 s at full syscall rate, and a view that silently drops records shows a
clean picture of a broken system.

A trace record is **19.4 ns**, not the 4 ns first estimated, because the original figure omitted a
clock read — `Date.now()` alone is 52.9 ns and `performance.now()` 69.0 ns. The shipped record
therefore reads NO clock: the dispatcher's existing timestamps are passed in. The 32-byte record
size is asserted against this document by `src/kernel/trace.mjs`'s `selfTest`.
`docs/CONSTRAINTS.md` 72-73.

---

## Day zero — done

Tree, `scripts/serve.py` (COOP/COEP, with `--no-isolation` to prove a check fails without it),
`scripts/cdp.py` carried from the predecessor, and `www/index.html` as a preflight that refuses to
proceed when a required capability is missing.

**Proof:** open `www/index.html` under `scripts/serve.py` — every required row reads `present`.
**Negative control:** `--negative no-isolation` — exactly four rows go red: `crossOriginIsolated`,
`SharedArrayBuffer`, `worker is isolated` and `worker can block`, and the verdict refuses. `OPFS
sync handle` stays `present`: `createSyncAccessHandle` in a dedicated worker does not require
cross-origin isolation, so a control expecting it to go red would expect the wrong thing.

## Harness — done

`scripts/cdp.py` is the only CDP driver. `scripts/serve.py` owns the server and the one declaration
of COOP/COEP. `scripts/check.py` is the harness: one registry, one definition of inversion, and a
module docstring whose failure-mode table is normative — **every row names a detector and an exit
code, and a row whose detector cannot fire is the defect the table exists to forbid.** Add a
mechanism, add its row.

Inversion is a per-check declaration and not a tuple of names, because a list maintained beside the
checks drifts: `Control.INVERT` is **mandatory**, and the opt-out needs a reason string that
`audit()` reads. A check cannot be registered that nothing can invert, that declares a negative
control nobody scores, that asserts fewer expectations than the committed floor in
`scripts/check_floors.json`, or that lives in a file nothing imports.

Each negative control is scored on **which** expectations moved rather than on the outcome enum
alone — a control satisfied by any failure never verifies its own subject.

**A check whose measurement does not exist without a capability declares that**, with a reason, and
the control is satisfied by the measurement going away. An *undeclared* unmeasurable check is a
stray and fails the gate. This is what lets M0's check — which reads a `SharedArrayBuffer`, not
constructible without COOP/COEP — be registered at all.

---

## M0 — Prove the syscall channel under contention · ✅ done · est 1 day, actual 1 · ~2,000 LoC

**Verdict: ACCEPT.** p99 at N=16 is **255 µs** on the worst of three runs, against a 500 µs accept
bar and a 2 ms kill bar.

**Built.** `src/abi.mjs`, `src/kernel/` (boot, globals SAB, heartbeat, two-phase spawn, dispatch,
process table, fd table, the dense syscall table), `src/libos/` (the blocking stub and the process
entry), `www/m0.html`, `bench/syscall-contention/`. Three calls: `getpid`, `write(1, …)`,
`clock_nanosleep`.

**Measured.** The curve is `docs/CONSTRAINTS.md` constraint 51; the clock it rests on is 52.
Closed-loop, barrier-released so all N are inside the measured window together (overlap >=99.9%),
release ramp and ramp-down excluded, one fresh browser per cell with quiescence asserted before any
figure.

**Negative control, fired.** A 2 ms synchronous stall in the kernel handler gives p99
**29,673.6 µs** and the harness returns `KILL`, so the ACCEPT is demonstrably capable of being a
KILL. `--negative kernel-stall` keeps it re-runnable.

**The anti-vacuity control.** A rate-limited process loop must fail the concurrency gates *while
the latency stays sane*, or a harness that never saturated the kernel could report a clean p99 at
"N=16". Clean N=16 gives depth_p50 13 of 16 and queued-fraction 0.999; rate-limited gives 0 and
0.000, failing seven of nine gates and producing no verdict. It is an idle park, not a busy-spin:
sixteen spinning workers on twelve cores starved the kernel and destroyed the latency the control
was meant to leave alone (p99 8,270 µs).

### What M0 changed in the plan

- **`depth_min >= 2` is a witness, not a gate.** It read 1 on a saturated kernel and 1 on a
  rate-limited one, so it never discriminated while firing on every healthy run. The in-flight
  count is decremented before the woken process re-issues, so every process has an un-outstanding
  interval equal to its own wake latency. Replaced by `depth_p50 >= max(2, 0.5N)` plus
  `depth_max >= 0.75N`, which the rate-limited control still fails.
- **`CALLID` is a per-call identity, not the syscall number**, and the number has its own word.
  `docs/ABI.md` says so; the two readings of the old table produced two incompatible kernels.
- **M1's liveness bar is `REARM_MS × (HB_MISS_LIMIT + 1)` = 200 ms**, not "2× the re-arm interval".
  Constraint 56 carries the measured tick-gap distribution that sets it. Observed: `-EIO` at
  168-189 ms from `terminate()`, inside the bound.
- **The hard cap is advisory until M6.** A process can spawn a worker at depth 3 that holds the
  kernel's SAB, can block, and is invisible to the process table (constraint 53). The realm
  lockdown gains `SharedWorker` and `URL.createObjectURL`.
- **Past ~16 callers, queueing dominates.** p99 is 3.06 ms at N=128 and 99.98% of calls there are
  past 500 µs. Not a kill — the bar is N=16 — but the sharded-kernel question becomes live between
  16 and 64, not never. The kernel is only ~44% busy inside its handlers when saturated
  (constraint 54), so the cost to attack is per-message dispatch, not handler work.

**Watch for** — confirmed and handled: 0.036-0.183% of round trips return `"not-equal"` from
`Atomics.wait` because the kernel replied before the process parked. A fast path, not an error. The
kernel's notify-woke-nobody counter agrees with the process-side count to 98.2-100%.

---

## M0a — Addendum: a real OPFS call in the mix · ✅ done · est 0.5 d, actual 0.5

**Verdict: the second kernel-side I/O worker is REQUIRED before M2, not a fallback.** The numbers
are `docs/CONSTRAINTS.md` constraint 58: **one** process calling `fsync` in a loop takes every
other process's p99 from 275 µs to 850 µs at N=16, and to 2,657 µs at N=64 — past M0's own 2 ms
kill bar — with cheap and expensive calls landing within 1.3× of each other, which is
head-of-line blocking by definition.

**The finding inverts the obvious reading.** `open` is the expensive operation (495 µs) and the
cheap call to serve, because `createSyncAccessHandle` returns a promise and is awaited off the
dispatch path. `fsync` is the cheap-sounding one (260 µs) and the expensive call to serve, because
`flush()` is synchronous and holds the kernel thread.

**Built.** `SYS_open` and `SYS_fsync` (ABI numbers 3 and 4, appended, never renumbered), the
`F_FILE` kind on a real sync access handle, and `later()` in the kernel — the async completion
contract constraint 57 demands, reusing `setTimer`'s cancellation identity check.
`--call io --io-procs K` runs K processes doing file I/O against N−K issuing `getpid`, in one
barrier-held window, reported apart.

**Proof.** The table in constraint 58, at N ∈ {4, 16, 64}.
**Negative control, and it is the separation itself.** `--call getpid` on the same build returns
cheap p50 to 105 µs, identical to the no-I/O baseline, so the effect is coupled to the I/O and not
to the mix machinery. The I/O-process count moves it monotonically (1 → 2 → 4 gives 850 → 1,820 →
2,000 µs), which a confounder in the harness would not do.

**Incidental, and it bites every path argument:** `TextDecoder` refuses a view backed by a
`SharedArrayBuffer` — "the provided ArrayBufferView value must not be shared" — so a path has to be
lifted into a private buffer before it can be decoded.

---

## M0b — Move the OPFS handles to a second kernel-side worker · ✅ done · est 1.5 d, actual 0.5

Cheap p99 at N=16 is **185 µs** with one process doing file I/O and 290 µs with two, against a
500 µs accept bar and the 850-2,657 µs the inline design produced. Cheap p50 returns to the
85-105 µs no-I/O baseline at every K tested. The full table, the trade and the negative control are
`docs/CONSTRAINTS.md` constraint 59.

**The trade.** A write is now a message to another agent, so a single process doing nothing but
`write` + `fsync` gets 30% fewer operations through and its mean rises 43%, though its p50 barely
moves. The threshold set before measuring was "more than double and the trade needs restating"; it
did not, so the trade stands.

**The write is zero-copy.** The I/O worker reads the payload out of the calling process's own SAB,
which is safe for one reason: that process is parked until the dispatch kernel bumps its `SEQ`, and
the dispatch kernel does not bump it until the I/O worker has answered. A process still receives
nothing but its own SAB and port, so constraint 15 holds — no handle, and no port to the I/O
worker, is reachable from a process.

**One general mechanism came out of it**, inherited by M2 and M4: an entry in `KIND_OPS` may return
a promise, and `settle()` in `src/kernel/calls.mjs` turns that into `PENDING` answered via
`later()`. So `SYS_write` is the same four lines whether the description is an in-memory sink or a
file served from another agent.

**The queue drain order is specified**: notifications, then in-flight answers, then new requests
(constraint 57). A kernel that replies out of order can livelock without one.

**Proof.** M0a's exact measurement re-run: cheap p50 stays at the no-I/O baseline with K I/O
processes for K ∈ {1, 2, 4}, and cheap p99 stays under 500 µs at N=16.
**Negative control.** Route the I/O back through the dispatch thread and the M0a numbers return. A
fix that cannot be switched off has not been shown to be the thing that worked.

---

## M1 — Process lifecycle, signals, hard cap · ✅ done · est 4 d, actual 1

**A process in `for(;;){}` with no syscalls dies on End Process.** Reaped 2.4 ms after the kill,
through `Worker.terminate()`, with the record carrying STAT_KILLED/SIGKILL — a spinner never reaches
a syscall entry and so can never drain SIGPEND (constraint 21).

**Built.** `spawn`, `exit`, `waitpid`, `kill`, `sigaction`, `setpgid`, `sched_yield`. Monotonic,
never-reused pids. Hard cap 128; the 129th returns `-EAGAIN`. Signals through the SAB control word
(16). Finite re-arm interval plus a kernel heartbeat word (46). Teardown split from reap (14).

| proof | result |
|---|---|
| (a) compute-bound process dies on End Process | reaped in 2.4 ms, STAT_KILLED/SIGKILL |
| (b) `kill -9` under contention | 16 of 16 reaped in 7.2 ms |
| (c) the 129th spawn fails cleanly | refused by the cap, 128 live, constraint 17 |
| (d) kernel dies, parked processes return `EIO` | 8 of 8, 205–263 ms, no page reload |
| (e) a signal reaches a *computing* process at the next syscall entry | exit 99 |

**Control.** `--negative no-sigpend` → 2 red, 12 intact: proof (e) and the verdict, nothing else.

**Three things the work changed, each found by a proof failing.** Signal delivery needed BOTH paths
and only one existed — `raiseOne` set the SIGPEND bit and stopped, so a process parked in
`clock_nanosleep` would notice it at the *next* entry, which for a blocking read is never; the
kernel now also sets STATUS=ST_INTR, bumps SEQ, notifies, and drops the late reply by CALLID
(`docs/ABI.md` decision 1). The entry check *observed* signals instead of delivering them —
`drainSignals()` read the bit, cleared it and let the syscall proceed, so a signal at a *running*
process was discarded; it returns `-EINTR` now without issuing the call. And proof (d) bounded only
how LATE a fault may be, where constraint 46 forbids faulting on elapsed time alone: it asserts now
that every process faults, none early, and the slowest is within the threshold plus two re-arms —
the second re-arm is measured scheduler slip (205–215 ms alone, some 50 ms longer when sharing a
browser with the rest of the suite).

**(d)'s bar is `REARM_MS × (HB_MISS_LIMIT + 1)` = 200 ms**, not "2× the re-arm interval": M0
measured the kernel's own tick gap under saturation at p999 58.5 ms against a nominal 10 ms period,
so a 100 ms bar would fault live processes under load (56).

**What the negative control cost to make honest.** Proof (e) first raised a signal at a process
parked in `clock_nanosleep`, which the kernel delivers by interrupting the in-flight call — a path
that never consults the entry check. The isolated form is a long compute slice (~10 ms of arithmetic
against a ~15 µs syscall) plus **one** raise, sent after the process publishes progress through
`P_PROGRESS` — a SAB word a program advances *without* a syscall, because a process that reported
progress by syscall would be inside one when the signal arrived.

**Also landed, because the process-table layout is set here.** The monotonic `caps` bitmask, whose
asserted invariant is **monotonicity**: after narrowing, every widening must fail. `sid`, the leader
link and `setsid`, with SIGHUP/SIGTTIN/SIGTTOU explicitly **not** claimed until M4 — a session id is
four bytes and free, a session that *works* is not, and constraint 18 requires the sweep be
O(interested). `waitpid` distinguishing STAT_EXITED from STAT_KILLED, because with
`Worker.terminate()` as the only kill the kernel is the only thing that can record why. Two-phase
teardown answering every outstanding call before asserting the count is zero.

**The per-fd in-flight budget with `ELIMIT`.** Charged per fd, which falls out of constraint 42
already making the fd the unit of *wakeability*: if the fd is the unit a process waits on, it is the
unit a budget must be charged against, or the budget and the wait primitive disagree about what an
event source is. Per *process* starves one process's pipe events behind one chatty window; per
*(process, source)* would be a second taxonomy beside the fd table, where per-fd gets identity,
lifetime and teardown free. **An event source that cannot be charged to an fd has no budget, and
that is a design error rather than a special case.**

**The ABI growth mechanism.** A format magic and version word in the SAB frame header, asserted at
libos init; retired call numbers stay reserved with one `perform(opcode, struct)` hatch; and the
dispatch table **derived** from `src/abi.mjs` at boot with an assertion that every declared call has
a handler. No generator and no build step. `ELIMIT_ERRNO` and `TEARDOWN_ERRNO` are derived from the
errno table rather than written as indices: both literals were correct, and the first reader to
re-check them by hand got them wrong, because `ERRNO_NAMES` starts at ESUCCESS = 0.

The "not responding" detector is deliberately **not** here: it is a kernel-side timer plus a UI
hook, and there is no UI to hook until M4a.

---

## M2a — A host-runnable kernel, before M2 · ✅ done · est 1 d, actual 0.5

**10,000 torn and bit-flipped journals: 0 crashes, 0 silent acceptances.** With the CRC check
removed the same corpus yields **2,767** silent acceptances and the first is case 0, so the clean
run is evidence rather than an absence. `scripts/fsfuzz.py` is the gate; it runs in about three
seconds with no browser.

**Built, and these are M2's real codecs rather than test doubles:** `src/fs/crc32.mjs` (pinned to
the published CRC-32/ISO-HDLC check value 0xCBF43926, plus the empty-input case so a table that
happened to suit nine bytes is not mistaken for a correct one), `src/fs/journal.mjs` and
`src/fs/superblock.mjs`. `bench/fs-fuzz/hosttest.mjs` is 24 assertions under plain Node.

**The scope condition is structural, and it is the whole value of the milestone.** `src/fs/` is pure
over byte arrays with all I/O at the edges in `src/kernel/`, so the fuzz target costs nothing to
keep. A future codec reaching for a sync access handle inside its parse path stops `fsfuzz.py`
running — the intended alarm, rather than a silent decay into a maintained second implementation.

**What the codec does that a replay path usually gets wrong.** The CRC covers the header, not just
the payload, so a flipped length field is caught — and a length is checked against `MAX_PAYLOAD`
before it is used for any arithmetic, with nothing allocated on the strength of it. A refusal is a
named reason, never a bare false: short header, bad magic, bad length, short payload, bad CRC,
non-zero reserved. Both tear shapes are tested separately, since a tear inside a header cannot read
a length at all while one after it has a length that over-runs the buffer. A sequence gap stops
replay, because records after a missing one are records whose predecessor is gone. And there are
**three** superblock slots, newest valid wins: against two alternating slots a bad write to the
older one during a commit can leave zero valid copies. The generation counter and the major/minor
version are in the format now because neither can be added once it holds user data.

**Control, two.** `--no-crc` finds 2,767 silent acceptances, so the fuzzer can fail. And the *gate*
was shown to fail: with the CRC comparison deleted from the codec in a scratch tree, `fsfuzz.py`
exits 1 reporting 2 failed host tests and 547 silent acceptances — it catches a defect in the code,
not only its own switch.

**Residual.** 64-bit fields are `BigInt` throughout, rendered as decimal strings only at the JSON
boundary. A u64 inode number silently losing precision as a double is the defect that would be
hardest to find later.

---

## M2 — VFS core on OPFS · ✅ done · est 8 d, actual 3

**All four proofs pass.** 10,000 files survive a reload with every byte and every mode bit intact
(`bytesOk 10000/10000`, `modesOk 10000/10000`); a journal torn three different ways reports the
discarded tail and never reseeds; two concurrent opens of one file both succeed, and across a
copy-on-write swing the holders keep reading the superseded generation while a later opener gets the
new one; and two writers on one inode both keep their committed bytes.

`scripts/fsfuzz.py`: 91/91 host tests, 10,000 torn journals accepting nothing, 42/42 failure-path
assertions with a control that reinstates all 8 fixes and produces 23 failures.

**Built.** The port of `../webxp/shared/fs/vfs.mjs` — `#lookup` with `MAX_LINKS=40`, the permission
checks, the error codes, `serialize`/`parse` as snapshot writer and half of fsck — with two changes
touching nearly every method: data becomes bytes, and the credential becomes a per-call argument
(29). Then the inode→`{handle, refcount}` table (47); boot-lock retry ~3 s with backoff (48);
`fsync` separate, journal flushed on fsync/snapshot/idle (23); fsck never reseeds (28). Write
ordering: blob → flush → journal → flush → apply in memory.

### The verification took eight rounds

Rounds 1–5 each fixed a real defect correctly and none finished, because they were all instances of
one property:

| round | fix | why it was not enough |
|---|---|---|
| 1 | `writeFd` reads the inode's size, not the description's | `truncateFd` and `commit` read a stale one |
| 2 | gate on "has staged" rather than "is clean" | `copyUp`, `readFd`, `closeFd`, `O_TRUNC` still stale |
| 3 | descriptions cache **no** durable state | the staged generation's *base* was still a cached read |
| 4 | the commit validates its base `(gen, end)` | blind to an in-place write inside the slack |
| 5 | the stamp becomes a monotonic mutation counter | **the bump is not atomic with the mutation it stamps** |

**Round 6 found the cause: this kernel yields at every `await`, and nothing serialized operations on
one inode.** Every durable read-then-mutate spanning an await was a race, so each correct fix
exposed the next site. The signal was that an *exhaustive* enumeration of mutation sites still found
the hazard — when an exhaustive search of the obvious shape keeps finding new instances, the shape
is wrong.

The fix is one async mutex per inode, held across the whole read-modify-write, verified mechanically
rather than argued: **all 81 awaits in `src/kernel/store.mjs` enumerated — 59 inside a lock, 20
outside, none carrying a durable read-then-mutate across an await unlocked.** CAS exhaustion went
from 13 of 200 to 0. The volume lock priced out as noise (4,129 ms locked against 4,552 unlocked).
The deadlock rule is **enforced, not documented**: `scripts/fsfuzz.py` lints the ten declared lock
takers and refuses a `withInode` call outside them, with its own control.

**Rounds 7–8 were POSIX semantics and swallowed errors.** `O_APPEND` was a seek at open, not an
append per write: two appenders, four calls, every call returning success, four acknowledged bytes
gone, fsck clean. And an errno collapsed into a benign value twice — `IO_LIST` failing became `[]`,
which `fsck` read as "listed, and empty", then the same for `IO_READ_ALL`, so an unreadable
superblock slot read as *absent* and a populated volume mounted as a first boot and **reseeded**,
which is constraint 28's named defect reached through an error path. Measured before the fix: a
1-inode tree published over a 28-inode volume with 10 blobs still on disk. `later()` also discarded
its rejection reason, so any kernel-side exception in any async syscall body became an anonymous
`-EIO`; it is counted and named now, with an anti-vacuity partner asserting the counters were
actually read.

### The two decisions the spec required here

**Copy-on-write, not metadata-only durability** (60, `docs/DECISIONS.md` D17). The rejected answer
is ext4's `data=writeback`, which is not ext4's default precisely because it leaves intact metadata
pointing at torn data. COW is nearly free here because a blob is named `ino.gen`, so the swing is a
reference change. The append exception — a write at or beyond the committed size goes in place,
because the committed size does not name those bytes — keeps a sequential appender from copying its
whole file per `fsync`; 10,000 files cost **0 copy-ups**.

**The superblock format** was settled by M2a and used unchanged: generation, major/minor, three
slots, newest-valid-wins.

**What is on the record rather than fixed.** Eleven numbered limitations, constraints 61–71, each
with an address and a reproduction, sorted into defect / permitted-by-decision / structural.

---

## M3 — `/proc`, `/dev`, mounts · ✅ done · est 4 d, actual 1 · **ACCEPT**

**Verdict: ACCEPT.** All three proofs pass, each of the three controls moves a named subset and
nothing else, and the nine findings an adversarial review returned are fixed with a check per fixed
defect. The headline page run is **3.3 s** for twelve sections. Every assertion is taken from inside
a process worker through real syscalls: reading the generators on the kernel's own thread would
prove they work and nothing about whether a process can reach them.

Host gates, no browser: `bench/m3-synth/probe.mjs` 84 assertions, `bench/m3-provider/probe.mjs` 70,
`bench/m3-trace/probe.mjs` 40 plus the record cost, `bench/m3-tmpfs/probe.mjs` 61.

### What was built

**The mount table** is `src/fs/mounts.mjs`, pure and in `src/fs/` for that reason — resolution is a
total function over a path and a table, so `fsfuzz.py` drives it without a browser. Longest prefix
is taken on **component boundaries, never on the string**: a string match puts `/usrlocal` inside
the `/usr` mount, which reads fine and writes to the wrong volume. Mutating `resolve` to a
string-prefix match fails exactly the four host labels naming `/usrlocal` and `/usrx`.

Device numbers start at 1, which is load-bearing: `encodeFilestat` writes `st.dev || 0`, so a zero
device and a filesystem that never set one would be the same bytes.

**Resolution happens once, at the kernel edge** — the cwd join and then the mount lookup, in that
order, in `resolveMount`, because asking which filesystem owns `../x` has no answer. The twelve path
syscalls keep one renderer each through `metaOp` and `metaRead`, and a read-only mount refuses in
one place. The two-path calls (`rename`, `link`) require both ends on one mount and answer EXDEV.

**`/proc` and `/dev` are one adapter**, `src/kernel/synth.mjs`, so each filesystem is a pair of pure
functions over a relative path rather than fourteen VFS methods. Adding a generated file is a row in
a table, and a generated file is `F_SYNTH` — a row in the existing `KIND_OPS` table — so `read(2)`
is the same call for `/proc/<pid>/status` as for a real file.

**The provider table** is data: `{id, template, range, maxObject, auth}`, with `/usr` its first
consumer. A process cannot reach it at all — there is no `SYS_mount` — and `urlFor` is the only
place a request URL is built, from a committed template whose origin is a literal. Path validation
is a
**closed list** rather than escaping, because escaping answers "can I make this safe" and this
answers "is this a filesystem path": scheme, authority, percent-encoding, dotdot, NUL, query and
fragment each refused by name. Reducing it to a dotdot substring check lets through 15 of the 17
refusals, including the cloud metadata endpoint and a localhost admin port.

**The trace ring** writes two records per syscall and reads no clock. `dropped` is derived from how
far the ring has been lapped, not accumulated, so there is no counter to forget to increment.

**`/tmp` reuses the VFS.** `src/kernel/tmpfs.mjs` is a `VFS` instance plus a `Map` from inode to
bytes, and `F_TMP` is a writable synchronous description kind. Writing a second filesystem would
have been two renderers of one fact and the second would be the one with the permission bug. Bounded
at 64 MiB for the same reason the process table is capped.

### The three proofs, and what each control moved

| | Proof | Control | Moves |
| --- | --- | --- | --- |
| 1 | `ls /proc` enumerates live pids; a killed one's directory vanishes | `proc-cache` serves a cached listing | 3 labels — the listing ones. `stat` and `open` stay live and their refusals HOLD, which says which of the two routes the proof tested |
| 2 | a ranged GET returns exactly the requested bytes with `Content-Range` | `usr-404` points the manifest at a missing object | 4 labels. The MOUNT fails and records why; the probe itself still passes, because a missing object does not remove the provider's `Range` support |
| 3 | `/dev/trace` replays a known syscall sequence, counter visible | `trace-tiny` builds the ring at 64 KiB | 4 labels. `dropped` goes to 6,315 and `undersized` to true, while **"the counter is displayed" HOLDS** — that split is the whole control |

Proof 1 asserts **two transitions, not one**, because POSIX has two: a killed-but-unreaped process
is a ZOMBIE and still has a `/proc` entry, and the entry goes when the slot is freed. This kernel
frees it after the ~2.2 s terminate quarantine, so the wait is a bounded, paced poll on the real
listing — 40 × 150 ms — and not a sleep, which would pass for a `/proc` that had never listed the
pid at all.

### What the proofs and the review caught

Four defects from the proofs, three found by the checks rather than by reading: the kernel spread a
program's data over its own stamped fields, so a program returning a field called `pid` relabelled
its result row, which beyond the confusion is a forgery surface (75); `truncate` was missed when the
path calls moved onto the mount table, so `truncate("/proc/1/status")` answered ENOENT about a file
the caller had just read — caught only because the read-only proof asserts **every mutation's errno
separately** (74 covers the pair); a `stat` of `/dev/trace` consumed trace records, because size and
content each re-ran the generator; and `statfs` ignored the path the ABI gives it.

Two measurements corrected a figure in this file: the trace record is **19.4 ns, not 4 ns** (72),
and a volatile generated file **publishes no size** because a published one is already stale (74).

The review returned nine findings and a prose error; all ten verified against the code and all
fixed. Three were reachable from an unprivileged process and faulted the kernel worker — the class
M3 was least likely to find by reading:

| | Finding |
| --- | --- |
| HIGH | `/dev/<any Object.prototype key>` was a readable phantom file. `/dev/constructor` put an object where bytes were expected, and `read(2)` on it threw a TypeError out of a handler the dispatcher does not wrap — **two syscalls to fault the kernel**. `procfs` and `providers` already guarded their table lookups; `devfs` was the one that did not |
| HIGH | `seek(SEEK_END)` on a `/tmp` **directory** fd asked a directory for its byte length and threw. Now EISDIR |
| HIGH | `O_APPEND` on a tmpfs resolved its offset **once at open** — the exact defect `calls.mjs` already documents for the OPFS path. The offset is resolved per write |
| MEDIUM | the read-only test read a **boot-time mount flag**, so after `store.mjs` demotes the volume at runtime (28) a `mkdir` mutated the in-memory tree and *then* returned EROFS. The durable mount asks the store now |
| MEDIUM | `..` was stripped **lexically** at the kernel edge, so a `..` through a nonexistent or non-directory component stopped failing and one through a symlink resolved against the name |
| MEDIUM | `unlink` on an open `/tmp` file freed its bytes while a description still held it, and the comment asserted that state was unreachable. It is reachable in three syscalls; ESTALE now |
| LOW ×3 | `TR_TIME`'s comment claimed a cross-agent clock the value does not have; a comment described a `pwrite` refusal the ops table does not make; `statfs` discarded the filesystem's own `bsize` and `namemax` |

Every one of the first six is a row in `bench/m3-fs/program.mjs`'s `regress` mode now, taken through
real syscalls — none of the ten original sections reached any of them. **The two findings that
mattered most were both a comment asserting an invariant the code did not have.**

Two harness defects the changes exposed: the served-witness treated a **206 as a file the tree does
not serve**, turning every `/usr` mount into 14 witness failures; and the dead-allowance note was
computed **per serving**, so a 404 only one root serves was reported as deletable.

### What is not done

There is no `chdir`, so every cwd is `/` (81). `/usr` costs its whole size in memory and the mount
is atomic, which is what makes control 2 possible and is not a design for a large volume (78). **A
symlink can cross a mount now (77, 329)**: an absolute target is handed back as `CrossMount` and
re-routed through the mount table by `walkCrossings`. A `..` that lands in another mount is still
lexical (84). **The mountpoints have no backing directory, so `ls /` does not list them (85)** — a
defect, with the fix named. `mount` never accepts a caller-supplied URL: a process cannot mount at
all.

---

## M4 — Pipes and process groups · ✅ done · est 5 d, actual 1 · **ACCEPT**

**Verdict: ACCEPT.** All four stated proofs pass. The pty, the line discipline and `poll` are
**M4b**. The page run is **1.1 s** over five fresh kernels — one per proof, because each spawns and
kills several processes and leaves zombies in a ~2.2 s quarantine. `bench/m4-pipe/probe.mjs` is 79
host assertions over the Pipe with no browser.

The milestone states the proofs in shell syntax and there is no shell until M5, so each is built
from the mechanism the shell will use: `pipe2` + `spawn` with posix_spawn file actions + `setpgid`,
which is what replaces `fork` (20). An orchestrator process spawns its own stages, so every byte and
every signal crosses a real syscall from inside a real process worker.

| | Proof | Result |
| --- | --- | --- |
| 1 | `yes \| head -1` terminates | the writer is **killed by SIGPIPE** (signal 13), the reader exits 0 |
| 2 | Ctrl-C on a pipeline kills both | both stages **killed by SIGINT** (signal 2) |
| 3 | a writer killed `-9` makes its blocked reader return 0 (EOF) | the reader **exits cleanly**; EOF is 0 and not an errno |
| 4 | a blocked writer whose reader died gets `-EPIPE` plus SIGPIPE | the writer is **killed by SIGPIPE** |

**The control** (`--negative no-sigpipe-signal`, 5 red / 18 intact) stops SIGPIPE being fatal and
moves proofs 1 and 4 and nothing else. That split is what makes it specific: EOF is the *other* half
of `docs/ABI.md` decision 5 and has nothing to do with SIGPIPE, so a control that moved proof 3 too
would mean the two directions were sharing an implementation.

**The review returned twelve findings; all twelve verified and fixed.** Three would have corrupted
the kernel's own accounting and **four meant proofs that passed were not testing what they
claimed.** Constraints 97–102 carry the kernel half: a process slot that was never reclaimed, so
after `PROC_CAP` such children every `spawn` fails forever (97); a fatal SIGPIPE answering a call
the pipe then answered **again**, so `G_INFLIGHT` drifted negative (98); `getpgid` ignoring its
argument (99); no fd ceiling, so a `dup2` to fd 2^30 grew the fd array to a billion entries two
kernel-thread loops then walked (100); a faulting process becoming a ZOMBIE without teardown,
keeping its fds open and its pipeline peer parked on an EOF that could never arrive (101); and an
interrupted `spawn` leaving an orphan child running (102).

**The four proofs that were not testing their subject** were all in the harness: the "sleeper" stage
slept **0 ns**, so the two proofs that kill it were racing worker startup; proof 2 sent two separate
`kill(pid)` calls rather than `kill(-pgid)`, leaving `deliverSignal`'s `target < 0` branch and this
milestone's pgid inheritance untested while the check's own note claimed "the SIGINT sweep over a
process group" — it now verifies the group by reading it back and sends ONE negative-pid kill, which
is what caught finding 99; both kill proofs signalled stages still `SPAWNING`, and now wait until
the stage has issued a syscall **observed through `/proc/<pid>/status`**; and the control's
documented hang never happened, because `yes` broke on the first `-EPIPE`.

**The probe could not see finding 98 at all**, because its fake `raise` did not reap — 68 assertions
passed over a double-reply bug. A test double gentler than the real thing tests a world that does
not exist (98).

**Six defects in the code this built on**, constraints 90–96. Four were in mechanisms that had
**never run**: `ppid` was assigned nowhere, so `waitpid`, `parkParent` and teardown's parent-wake
were all unreachable, and the moment they became reachable two of them were wrong. The pipe's
open-end counts were raised per HOLDER and dropped per DESCRIPTION (92), and the pipe descriptions
carried their **creator's** slot (93) — **both presented as a pipeline that simply stopped**, with
no error anywhere, because a parked reader and a parked writer are each a legitimate state. What
located them was making the page's timeout carry the kernel's park and refcount dump: one run then
read `readers: 2, writers: 1` for one reader and a dead writer.

---

## M4b — the pty, the line discipline, `poll` · ✅ done · est 2 d, actual 1 · **ACCEPT**

Thirteen sections over thirteen fresh kernels, **3.5–6.0 s**. Controls: `no-isig` 8 red / 45 intact,
`no-poll-wake` 3 / 50, `no-finish-guard` 4 / 49, `no-winch` 6 / 47.
`bench/m4b-pty/probe.mjs` is 124 host assertions over the discipline with no browser.

**The flake that was open here is root-caused, and it found a real defect.** This check reported
BROKEN about 1 run in 12, and it is the only check that boots one kernel per proof — thirteen per
run against every other check's one. `bench/kernel-churn/probe.py` boots N kernels and does nothing
else and reproduces the identical stall at the identical step: **0 stalls in 360 boots idle, 3 in
540 under threefold contention, 0.56% per boot**. At that rate a thirteen-kernel page fails about 1
run in 14, against the 1 in 12 observed. The arithmetic closing is why this explanation is believed
where five earlier ones were not.

The defect: `programImage` awaited `fetch` with no timeout, and the caller cannot be answered until
that load resolves — so a stalled program fetch made `spawn` HANG rather than fail, with no errno
and nothing in the trace. **M5 narrowed what this covers and the bound still holds:** `SYS_spawn` no
longer fetches at all — `src/kernel/exec.mjs` reads a program through the mount table (123) — so a
process cannot hang this way, and what `programImage` still serves is the page's own `t: "spawn"`,
the supervisor path every bench page boots through and where the stall was measured. Bounded at 5 s
through `AbortController`, retried once (155, `docs/DECISIONS.md` D21), and demonstrated both ways
by `bench/kernel-churn/probe.py --stall`. The residual `up` stall is Chrome's worker startup under
load, not this project's, and it fails closed — a run the harness could not measure, never a pass.

**What the documents specify, and what they do not.** M4 specifies **exactly one** behaviour of the
discipline: ISIG with VINTR must raise SIGINT on the foreground group *"even when the UI is wedged"*
— the `wedged_intr` section, proved against a stage spinning in a compute loop and issuing a syscall
only every 20,000 iterations. **`ICANON` and `ECHO` semantics are specified in no authored
document** (106): line buffering, ERASE, KILL, VEOF, the cr lf echo and the destructive
backspace-space-backspace are POSIX's defaults taken as an assumption, and `src/kernel/pty.mjs` says
so where they are implemented rather than presenting them as design. `docs/ABI.md` also requires
`VMIN` and `VTIME` in the struct; they are carried and **nothing reads them**, stated at the
declaration.

**`poll` is here because a constraint required it, not because the build list did.** Constraint 42
is normative — "`poll()` MUST be the single wait primitive over fds" — and M4's build list omits it.
A process has one futex word and one outstanding call, so one terminal plus a pipe cannot otherwise
wake it. Both halves are proved: `poll_ready` reports readiness and answers POLLNVAL for a closed
fd; `poll_wait` parks a process over a pipe and a terminal and is woken by the one that became
ready, with the stage reporting what it saw down the pty in its exit code — so the assertion is on
what it observed rather than on its having finished.

**The adversarial review returned thirteen findings.** Three were live defects that 94 passing
assertions did not notice, and each failed by STOPPING rather than by erring:

| | what broke | how it presented |
|---|---|---|
| F1 | an over-long canonical line discarded its own terminating newline | the terminal wedged permanently; the reader parked with no error |
| F2 | a `^D` typed before the reader arrived was dropped | a program computing when the key was pressed parked forever |
| F8 | slave output past the 16 KiB ring returned a 0 count and nothing parked | output lost with no errno; POLLOUT was unconditional, so a poll-then-write loop span |

Measured before the fix, under Node: `F1 read: null linePending 4096 linesReady 0`,
`F2 read after unparked ^D: null`, `F8 first writeOutput: 16384 second: 0`.

**F3 was the one with teeth.** A pty operation signals the foreground group, and a fresh pty's
foreground group is its OPENER's — so a resize issued before a shell has moved it raises SIGWINCH on
the process making the call, which interrupts that call and then replied to the handler's return as
well. Two replies for one call. Nine of the ten existing sections could not reach it because
`withStage` moves the group to a child first. The guard is in `finish`, the funnel all three
dispatchers and `later` return through (114), and the drop is counted rather than silent.

The rest: a leaked reference and a leaked OPFS sync handle on `-EMFILE` (113), a teardown sweep that
changed readiness without waking parked polls (115), a `poll` timeout that republished a stale scan,
`poll(NULL, 0, -1)` answering immediately instead of blocking (116), a dead `peekLast` and a
docstring describing the wrong method. Four had no check, because they were found by reading rather
than by failing; they have one now, each demonstrated by putting its own defect back. Two needed
care about HOW they fail — a leaked description reference leaves a reader with no EOF, so the fd
proof asks through `poll` with a deadline rather than through `read`, which would park forever and
end the check as BROKEN with no expectations. Where an infinite park is the only way to assert the
subject at all, the orchestrator owns the deadline and reports `wokenByTeardown: false` (122).

### Four checks that were passing without asserting their subject

Worth more than the defects, because they were the reason the defects survived:

- **The SIGWINCH clause could not fail.** It read the stage's `exited` flag, equally true of a sleep
  that ran its full 8 seconds and returned 0. The stage exits 0 only when its own `clock_nanosleep`
  returned `-EINTR` now, and `--negative no-winch` is what shows the clause moving.
- **Two "parked" clauses asserted only that a process had not exited**, because
  `/proc/<pid>/status`'s `state` is `running` for everything that is not a zombie — and they sampled
  it immediately after the write meant to park it, so they raced it too. `status` publishes the
  syscall number now, and the checks WAIT for a call outstanding in the named call (117).
- **Two clauses were `None == None`** — a measured errno against the constant it should equal, both
  travelling in the same evidence object, so one typo would have taken both halves out together and
  left the clause green (120).
- **`Pty.writable` had no caller in the kernel.** It answered POLLOUT correctly from the day it was
  written while `pollOne` still carried an unconditional `revents |= POLLOUT`. A unit probe calling
  it directly passed; the one caller that mattered had not been changed (119).

And a flake, found by running the headline check five times rather than once: the spinning stage hit
its 200,000-iteration cap and exited normally before the orchestrator's keystroke arrived, about 1
run in 4. The ceiling is wall clock now, and returning at all is the failure (118).

**The defect this found, and why it had no symptom before (103).** Teardown decremented an fd
refcount once per DESCRIPTION, not per fd — it deduplicated, on the reasoning that a dup'd
description should close once, which the refcount already guarantees. So a process holding one
description on two fds leaked a reference forever. Harmless until now: the only shared description
was the sink, whose close is a no-op. A terminal stage holds the pty slave on **fd 0 and fd 1**, so
the slave end never closed, `slaves` never reached 0, and the master's reader parked on an EOF that
could never arrive. **No error anywhere.**

**The harness refused `no-isig` until its eighth label was declared.** With ISIG off the `^C` is
data, so it is echoed like any other byte — measured as `echo: '\x03'`. Scoring a control on *which*
labels move is what forced the full consequence to be stated.

**One ring, not four.** `src/fs/ring.mjs` was extracted from the pipe before the pty grew three more
queues (112). A push that straddles the end of the buffer is two copies, and the second is the one a
hand-written ring forgets. Pure, so `fsfuzz.py` lints it, and the pipe's 79 assertions are what
showed the extraction was faithful.

---

## M4a — The terminal gets a real window · done · 1 day · ~1,250 LoC

**ACCEPT.** A real browser keypress reaches a shell on a real pty and the pty's echo puts the
character on the screen. 26 expectations in 6.38 s over two fresh kernels.

**Built.** `src/kernel/wins.mjs`'s ancestor was `/dev/console`: one host-backed device, a keystroke
queue one way and a post to the page the other, with a row in `src/kernel/files.mjs`'s ops table
(`F_WIN`) and a row in `pollOne`. `src/bin/term.mjs` is the terminal emulator AS A PROCESS — it
opens the console, opens a pty, spawns `/usr/bin/sh` on the slave in its own foreground group, and
polls BOTH sources. `src/wm/window.mjs` is `../webxp/src/window.mjs` ported unstyled.
`src/wm/terminal.mjs` is the widget, and **it draws nothing on a keypress**. `www/m4a.html` wires
the four together.

**The special case, and its expiry.** One console, created by the kernel when the page attaches a
window, with `open("/dev/console")` as its only producer — said in that device's header, in
`src/bin/term.mjs`'s, and in `docs/DECISIONS.md` D25. What M7 keeps is the ONE decision underneath
it: **a window is a file description, so `poll` is the single wait primitive.**

**`poll` was built in M4b for this milestone and this is the bill.** Parked in `read(master)` at
idle with nothing flowing, the keys are dead indefinitely. Asserted from the kernel's own park state
and not from the keystroke having worked — `inflight: "poll"`, holding fd 3 kind 5 (`F_WIN`) and fd
4 kind 8 (`F_PTY_M`). Constraint 157.

**The not-responding detector landed here**, deferred from M1 for want of a UI to hook. It measures
the age of the oldest uncollected keystroke, not syscall silence — a process in `sleep 60` is silent
and healthy. Caption at 1,000 ms, End Process at 5,000 ms, measured at 1,020 ms and 4,006 ms,
cleared in 26 ms. Hysteresis is the DRAIN and not a second time, and both edges are checked on the
DOM caption (163, D26).

**Proof.** `--only m4a`, four sections: the echo, the park state, the frame's geometry at both
clamped extremes, and the detector's two edges. **The keys are real:** the page announces `phase:
await-keys` and stops; the check focuses the terminal and presses them through
`Input.dispatchKeyEvent`, so the widget receives `isTrusted` events — `src/wm/terminal.mjs` counts
trusted and synthesised keys separately and the check asserts on the trusted count. Measured 11
real, 0 synthetic.

**Negative control.** `--negative pty-detach` — a write to the pty master accepts its bytes and
DISCARDS them. 6 red, 20 intact. What disappears is the echo and nothing else;
`the window delivered the keystroke to the kernel` HOLDS at 11 of 11 bytes counted by the device. A
widget that echoed locally would satisfy this milestone's proof with no pty behind it at all, and
nothing else in the suite can tell the two apart.

**Two defects it found in code it built on.** `Enter` as carriage return types a line the shell
never receives: the discipline commits on byte 10 and implements no `ICRNL`, so the prompt accepted
typing and never answered (162). And `bench/m3-provider/probe.mjs`'s `implied directories exist` had
been RED since M5 — a literal `["include","lib"]` against a manifest that grew eleven `bin/*` rows —
unseen because the host probes are not in the registry (164).

**Nine critic findings, constraints 166–174**, each with the failure it produces. Five were the SAME
KIND of mistake: a guard present in the code being ported, or in a sibling path, dropped by the new
one. **The one answered rather than fixed is 174:** teardown's `pollWake` is ungated, so
`--negative no-poll-wake` under-proves — pre-existing, and re-scoping another milestone's control is
not a window milestone's business.

**Two defects the build found in ITSELF, by reading rather than by a failing proof, and both are
checks now.** `detach` cleared the keystroke queue and left the stale clock running, so a DESTROYED
window reported "(Not Responding)". And `waitpid` came after the loop unconditionally, so the
CEILING path — the one that exists to report a session that stopped — would have hung in the act of
reporting it; that is why `term` hangs up on its shell before waiting for it.

**Then the operator ran it in a real browser and found six more**, constraints 175–180. All six were
in the HARNESS or in a browser assumption, none was reachable from `scripts/check.py` as written,
and the suite was green at 26 expectations throughout. The two that matter most:

- **`setPointerCapture` throws on an untrusted pointerId in Firefox and it was load-bearing**, so
the title bar was dead to the mouse there while green here. A critic had raised that exact call and
the author dismissed it because the label was green — a green check on one engine is not evidence
about another (175).
- **The page left dead windows on screen.** Every proof terminated its own kernel and kept its
frame, so the page finished showing terminals that took keystrokes and had nothing behind them —
reported as "I am unable to type into the terminals". A dead terminal must not be indistinguishable
from a working one, which is constraint 40 applied to the product. The page ends by opening ONE live
session now (179).

**Cost.** ~1,250 lines against the plan's ~200. The window is 240 lines; the device, the relay
process, the widget, the detector and the check are the other thousand.

---

## M5 — The shell and ten programs · done · 1 day · ~3,600 LoC

**ACCEPT.** `ls /usr/bin | grep c | wc -l` answers 3 through three real processes, against a count
the check derives for itself by listing `/usr/bin` through syscalls; `/dev/trace` shows four
distinct pids doing it. Then `sleep 60 &`, `ps`, `kill %1`: the job is announced, `ps` lists the
sleeper by pid with `sleep 60` as its command from `/proc/<pid>/cmdline`, and the job dies of
SIGTERM. 38 expectations over nine fresh kernels in 39 s.

**Built.** `src/libos/shlex.mjs` carries the front end ported from
`../webxp/apps/terminal/shell.mjs` and `glob.mjs` — tokenize, parse, expand, glob, complete — PURE,
so `bench/m5-sh/probe.mjs` checks it under `node` in milliseconds. `src/bin/sh.mjs` is a new
executor: `pipe2` + `spawn` with posix_spawn file actions + `setpgid`, redirections opened by the
shell, background jobs with `%N` specs, and builtins for the commands that cannot be programs (`cd`,
`pwd`, `exit`, `jobs`, `wait`, `export`, `unset`, `complete`). Ten programs in `/usr/bin` plus `sh`
— and `yes`, an eleventh the review required: without an endless source, the no-hang property `cat`,
`head`, `grep` and `eachLine` are all written around had no spelling in this system (152).
`src/libos/std.mjs` is the program support library, handed over as `env.std` so a program imports
nothing.

**What the milestone did not ask for and could not avoid.** `/usr/bin` meant `spawn` had to load a
program from the FILESYSTEM, and the call was loading it from the NETWORK: `new URL(path, location)`
ignores its base for a string carrying a scheme, so any process could name any origin and have the
kernel evaluate the reply as a program. `src/kernel/exec.mjs` is the fix and constraint 123 is the
record. `SYS_chdir` is 47, appended, because `cd` was not otherwise expressible (128).

**Proof.** `--only m5` — eight sections: the pipeline, job control, redirection, the builtins, the
exec path, the refusals, the shell on a real pty, and six URL spellings refused by the mount table.
**Negative control.** `--negative spawn-self` — `spawn` answers the caller's own pid and creates
nothing, for a caller that itself has a parent. 18 red, 20 intact: the builtins, the refusals and
the URL refusals hold because none of them creates a process.

**What it cost elsewhere.** M4's and M4b's stage programs imported `"../../src/abi.mjs"`, which a
Blob image cannot resolve — every stage faulted with SIGABRT until the specifier became absolute
(125). The loader refuses such a program by name now rather than letting it fault.

**Eleven fixes from two critics, constraints 139–152**, each with the measurement that produced it.
The two worst defeated M5's own central claim and are worth reading before trusting any similar fix:
the loader had MOVED the network hole rather than closing it — a program's own `import
"//host/x.mjs"` had the CHILD fetch and evaluate remote code while the kernel's accounting stayed at
zero loads (139) — and a four-line program could panic the whole kernel (140).

**Recorded limitations** are constraint 138, sorted into permitted-by-decision and structural; the
one thing left open is a dynamic `import(expr)` with a computed argument, which no scanner can catch
and which a Content-Security-Policy answers — M6 owns it (139).

**Gates.** `node bench/m5-sh/probe.mjs` (111 host checks, no browser) and
`python3 bench/m5-exec/controls.py` — 5 mutations of the loader, each scored on which labels move,
including a two-stage pair where collapsing the image cache key must move NOTHING and collapsing it
*plus* removing the byte comparison must move 17.

---

## M6 — Neuter the process realm · done · 0.5 days · ~1,500 LoC

Closed the hole that made everything above decorative. A process worker is same-origin, so it had
ambient OPFS access and could open the kernel's blob store by inode and write it — no credential
checked, no syscall made.

**It is two halves, and they are measurably disjoint.** That was the milestone's one surprise and it
changed the build.

- `src/libos/lockdown.mjs` strips the realm before program text is evaluated: `fetch`,
  `XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket`, `Worker`, `SharedWorker`,
  `navigator.storage`, `URL.createObjectURL` and `revokeObjectURL` (41, 53). Eleven rows as DATA,
  each naming what it reaches, removed by walking the prototype chain — `delete self.fetch` removes
  nothing, because nothing here is an own property.
- `scripts/serve.py` sends a Content-Security-Policy over `src/libos/`:
  `default-src 'none'; script-src 'self' blob:; connect-src 'none'`. That is constraint 139's open
  half — a computed `import(expr)` is the module loader, not `fetch`, so no scanner over program
  text and no deletion can reach it.

**WHERE the policy goes was measured, and 139 had it wrong.** 139 says "a Content-Security-Policy on
the document is the answer". The policy is the answer; the document is not the place — on a
dedicated module worker's loader a document policy changes NOTHING, measured across four deliveries
with zero violations reported (`bench/m6-realm/csp-probe.py`, 187; the correction is 188). It goes
on the response that creates the realm.

**Proof,** `--only m6` — 31 expectations, 1.1 s:

- **the volume, which is the headline.** uid 0 writes a 0600 file and closes it; a uid-1000 process
is told EACCES by the syscall channel, then opens the kernel's blob by inode through ambient OPFS
and writes it; a third process, uid 0, reads the file back through the syscall channel. The bytes
must be unchanged.
- **the realm.** Every binding in constraint 41's list, asserted as an absent BINDING and as a
failed CALL — both, because the policy refuses `fetch` at the network while an unstripped process
still holds it.
- **the loader.** A computed `data:` import, `eval` and `new Function` all refused, with the realm's
  own `securitypolicyviolation` event naming `script-src` — the throw cannot attribute the refusal,
  the event can. Positive control: the one same-origin specifier still loads.
- **the fault.** The bypass snippet with no try/catch. It faults, and `/proc/<pid>/status` reads
  `state: zombie`, `exitkind: 1`, `exitvalue: 6` (SIGABRT). Not "the directory is gone" — a reaped
  process keeps its pid for the quarantine (195).

**Negative controls, one per half, and neither is satisfiable by the other's mechanism.**
`--negative no-lockdown` skips the strip: 14 red, 17 intact — the tamper succeeds and the kernel
serves the tampered bytes, and the bypass program RETURNS instead of dying.
`--negative no-csp` withholds the policy: 8 red, 23 intact — the computed import and `eval` come
back while the realm stays stripped and the volume stays intact.

**Plus a host gate the browser cannot reach.** `lockdown()` refuses to continue when a binding
survives, and on Chrome 157 every target is configurable, so that branch has no caller in a browser
— an unverified mechanism by this repo's own rule. `node bench/m6-realm/probe.mjs` reaches it with a
double (25 checks) and `bench/m6-realm/controls.py` proves the coupling with three mutations: a
shallow delete, the verification removed, and an absent binding credited as stripped. The mutation
harness paid for itself on the first run by catching a clause in the probe that passed over a report
that was never produced.

**One change to the spine.** A program's `run` may now be async and the libos awaits it:
`{ ...promise }` spreads to `{}`, so the unawaited version would have posted an EMPTY result with
nothing saying why. Every capability M6 removes is promise-shaped, so the program that demonstrates
the hole cannot be synchronous (197).

**Six critic findings, all fixed, and one was the milestone's own subject** (201–205).
`GET /%2fsrc/libos/process.mjs` served `process.mjs` byte-for-byte with NO policy — `unquote` runs
after `urlparse`, `normpath` keeps the two leading slashes, and `translate_path` collapses them and
serves the file anyway — so a process worker created from that URL had an unbounded module loader.
The commit that was supposed to have closed the spelling question claimed "including
percent-encoded", which was true of an encoded slash in the middle of the path and not of a leading
one. Fixed by asking the resolved FILE rather than the spelling, and the `%2f` form is asserted on
the wire before Chrome starts.

**And then an operator opened it in Firefox, where no process would start at all.** The policy
carried `worker-src 'none'`, and Firefox applies a worker script's own `worker-src` to that worker's
own creation — so it refused to start the very worker the policy describes. The symptom was `FAULT
pid 1: process 1 runtime: error`, because a worker that will not start fires an error event with an
empty message, no filename and line 0: a swallowed failure in the one path this repository's rules
say must name what failed. 394 green expectations could not see it; a human opening the page saw it
immediately (206, 207). The directive is out and nothing is lost — the strip deletes `Worker`,
`SharedWorker` and `URL.createObjectURL`, which is the mechanism constraint 53 asked for. **M6
passes end to end in Firefox 156 as well as Chrome 157:** verdict ok in 530 ms, same refusals, same
intact volume.

**Label honestly, and the docs do:** hardening, not a security boundary. Same-origin is not a
security boundary and the threat model is first-party only for v1. What remains open is written down
rather than implied — `script-src 'self'` still permits any same-origin module (199) — and M6 ships
no document policy on purpose (200).

---

## M7 — a window is a file description · done · 1 day · ~3,000 LoC

**ACCEPT.** One process opens two windows and a pipe and `poll()` wakes it for each in turn — the
milestone's own proof, in `PLAN.md` §5's words — with a REAL browser keystroke arriving on the fd it
was typed into. 42 expectations over six fresh kernels in 17.8 s. Controls: `win-first-fd` 6 red /
36 intact, `no-cascade` 11 / 31. `node bench/m7-win/probe.mjs` is 128 host checks over the window
table with no browser; `bench/m7-win/controls.py` is 5 mutations, each scored on which checks move.

**And it passes in Firefox, which is a condition of saying it is done.**
`bench/m7-win/firefox.py` renders the page headless and keeps the PNG, because these pages print
their own log as text. The one trick is a slow subresource injected into the served HTML, which
holds the load event open until the proofs have finished; the file on disk is untouched. **Firefox
156: verdict ok in 18.8 s, all six sections.** Standing alone the page types for itself, so the
real-keystroke clause reports NOT measured rather than passing on a synthetic event. It also found
the one defect Chrome did not: the window table's own `win` column was empty, because
`Window.report()` calls that field `id`.

**`/dev/console` is deleted, with the mechanism under it.** That is what the milestone was for: it
was ONE window, created by the PAGE before any process existed, and a process has one futex word, so
a process holding two windows could not be woken by both (42). `win_create` returns an fd and a
winid; the window's events are that fd's readable set; `read`, `write`, `poll` and `close` are the
calls that were already there. The chardev machinery in `src/kernel/synth.mjs`, the `chardev` branch
in `open(2)` and the ENXIO it answered went with the one row they served (211). What survived
unchanged is the ONE decision M4a's special case was carrying: the `F_WIN` ops row and the row in
`pollOne`.

**Built.** `src/kernel/wins.mjs` (the window table, the event ring, the owner chain, the destroy
cascade, the not-responding detector), three appended calls — `win_create` 48, `win_destroy` 49,
`win_set` 50 — the 16-byte `WEV_*` event record with one codec in `src/abi.mjs`,
`/proc/<pid>/win/<winid>` as a file, `src/wm/winhost.mjs`, `src/bin/winopen.mjs`, `www/m7.html`, and
the migration of `src/bin/term.mjs` and `www/m4a.html` off the device. `www/m7.html` ends with a
live desktop; `?live=1` skips the proofs.

### The five proofs, and what each control moved

| | Proof | Control | Moves |
| --- | --- | --- | --- |
| 1 | one process, two windows and a pipe, each waking one `poll` | `win-first-fd` evaluates only the FIRST fd of a set | 6 labels — window B, the pipe, the per-fd key identity, the program's reason for exiting, the verdict. Window A still wakes it and the REAL keystroke still arrives |
| 2 | `/proc/<pid>/win` lists the winids; each file names its window, its pid and the fds that reach it | — | held by both controls, which is what says the directory is not the thing being tested |
| 3 | destroying an owner destroys its children, and `win_destroy` returns the list | `no-cascade` destroys a parent alone | 11 labels across proofs 3 and 4 |
| 4 | an owner may name a window in another process, and the cascade crosses the boundary | `no-cascade` | the child survives its owner, and the child process is told nothing |
| 5 | the not-responding detector, both edges | neither | greys at 985–1,009 ms, End Process at 3,990–4,013 ms, clears 4,157–4,224 ms after the process drains |

Proof 5's fixture changed with the milestone and is more honest for it. M4a attached a window with
no process reading it, which `win_create` makes unreachable. The subject is `bench/m7-win/wedge.mjs`
now: a process that creates a window, stops reading it for nine seconds, then comes back and drains
— a program that was busy and then resumed, which is the case the caption is actually for. It sleeps
rather than spins, because a spinning process starves the kernel it shares a renderer with.

**The detector lost a state.** "(Starting…)" existed because M4a's window had no process yet; with
`win_create` the creating process holds the fd from the window's first instant, so the state is
unreachable and the caption, `openedEver` and `starting()` are deleted (210).

### What the browser found that the host probe could not

**The headline proof's exit condition was VACUOUS, and it passed.** `poller.mjs` ran until every fd
had woken it once — and the page reports each frame's geometry the instant it builds it, so both
windows had a `WEV_RESIZE` queued before anything was typed and all three fds were ready on the
first poll. Measured: `wokeBy {0:1, 3:1}` with `keysSeen {}`, the program exiting before a key was
pressed. It runs until each window has delivered a KEY and the pipe bytes or EOF now (214).

**The first window landed on fd 0**, because `spawn` leaves fd 0 free and nothing held it — and in
the same run the pipe in the poll set was `undefined`, because `pipe2` answers `{rfd, wfd}` and the
program read `{read, write}`: `poll` answered POLLNVAL for fd `undefined`, which is READY, so the
pipe's clause passed on an fd that did not exist (215).

**And the kernel panicked about one run in three.** `programText` bounded the program fetch and
retried once, but only for its own deadline: a `TypeError: Failed to fetch` was rethrown, escaped to
`self.onmessage`, which has no `try`/`catch`, and took the kernel down. The page reported
`timed out waiting for spawned` and named nothing, which is why the page attaches the kernel's own
message kinds to that timeout now. Three failures in six runs before, none in eight after.
`bench/kernel-churn/probe.py --drop` is the check, and it fires both ways (212). Its remainder was
found by the sixth proof's own run: with the page at six kernels, a run lost BOTH fetch attempts in
the same instant, because the retry was immediate and the server's listen backlog was
`socketserver`'s default of five against a burst of six. `serve.Server` raises it to 128 and the
retry waits 60 ms (218).

### What the mutation harness found, which is three defects in the probe it was scoring

`bench/m7-win/controls.py` mutates `src/kernel/wins.mjs` five ways and scores WHICH host checks
move. On its first run it found that **three of its five mutations were mis-scored because the probe
was weak**, not because the subject was: an overflow fixture that pushed 256 IDENTICAL events, so
"the oldest came out" held under a mutation that dropped the oldest to make room; a cascade clause
comparing the posted id list against the ids the same call returned, which is constraint 120's `None
== None` in a new place; and a probe that DIED on three of the mutations, because `decodeWinEvents`
refuses a torn length and the probe handed it a negative errno.

One mutation returned a RESULT rather than a failure: making the whole-record guard `free <= 0`
moved nothing, because the ring's capacity is a whole number of records and every push and shift is
whole, so the two tests are the same test. The guard is kept as the statement of that invariant and
`src/kernel/wins.mjs` says so where it sits.

### Six critic findings, all fixed

**`WEV_CLOSE` could never be read** (217): `destroy()` cleared the event ring before queueing its
own notice, and the page posts `win-in [WEV_CLOSE]` then `win-gone` as two messages — so the close
record was wiped two messages later and `src/bin/term.mjs`'s arm for it was dead code. **Nothing in
the page or the suite asserted it**, which is why there is a sixth proof that clicks the real close
box.

The other five were an uncalled `WinMgr.sweep()` leaking a 4 KiB ring per destroyed window
(constraint 18 failing by accumulation), four unguarded `win-*` page handlers that let a message
before `boot` panic the kernel, `win-geom` missing from the page's UNSOLICITED set so every frame
report leaked into `pending`, a poller hot-spinning on `-EHOSTGONE`, and half of the "(Starting…)"
state surviving the commit that cites 210 to delete it.

## M8 — the window surface · done · 0.5 days · ~1,800 LoC

**ACCEPT.** A process draws a known pattern and the pixels are on the canvas, read back out of the
canvas the browser painted; a real mouse drag reaches the process as pointer events and what it
draws lands where the pointer went. 30 expectations over four fresh kernels in 1.7 s — the fastest
window check, because nothing here waits on a threshold. `--negative no-draw` → 7 red, 23 intact.
`node bench/m8-surface/probe.mjs` is 51 host checks; `bench/m8-surface/controls.py` is 5 mutations.
Firefox: verdict ok in 3.4 s, four of four.

### The experiment came first, and it reversed the plan

`PLAN.md` §5 and `CLAUDE.md` both said a window's surface would be a TRANSFERRED `OffscreenCanvas`.
Nobody had measured whether the transfer can ARRIVE. `bench/m8-surface/probe.py` measures it against
a worker shaped like a process:

| the worker had the canvas | |
| --- | --- |
| after 400 ms of synchronous work | **no** |
| after 600 ms parked in `Atomics.wait` | **no** — the one that decides it |
| after awaiting one macrotask | **yes**, 594 ms after it was posted |
| drawing on it then | `rgba(74,155,216,255)`: it works once it is there |
| the page's own copy afterwards | detached, so there is no front/back pair |

`postMessage` needs an event-loop turn and a process turns its loop only where a program `await`s —
which no synchronous program does and which the syscall stub cannot do, being synchronous by
construction. **So a surface cannot be the reply to the syscall that asked for it.** It could be
made to work, and the cost would be that every drawing program is async by obligation, that the
kernel has given away something it can neither account nor revoke (which M12's governor needs), and
that a releasable resource lives in a process worker (15).

**The surface is therefore kernel-owned, and a process draws by sending a display list** through the
byte region it already has — one syscall per batch, not per operation. Constraint 219 and
`docs/DECISIONS.md` D31; `CLAUDE.md`, `PLAN.md` §5 and `docs/ABI.md` are corrected where they said
otherwise.

**Built.** `win_surface` (51) and `win_draw` (52), the 32-byte `DL_*` op with one codec in
`src/abi.mjs`, the surface budget and its revocation in `src/kernel/wins.mjs`, `WEV_POINTER`,
`src/wm/surface.mjs` (the ONE renderer of a display list), the host's content-mode switch,
`/usr/bin/paint`, `www/m8.html`, and `www/pagekernel.mjs` — the page's half of a kernel, extracted
because M7's page and M8's both need all of it.

### The four proofs, and what the control moved

| | Proof | |
| --- | --- | --- |
| 1 | a process draws a known pattern and every pixel is on the canvas | read back at the centre of each square, plus one pixel NOTHING drew on — which is what stops a canvas filled with the pattern's own colour from satisfying the rest |
| 2 | a real mouse drag reaches the process and the pixels under it change | `Input.dispatchMouseEvent` at coordinates the page publishes from the canvas's own rectangle; several moves, because a program drawing from its last point needs two points. A corner the drag never reached must NOT change |
| 3 | the budget refuses by name and gives the area back | 18 window-sized surfaces granted, the 19th ENOMEM, EINVAL for one past the per-surface cap, and the same size granted again after the windows were destroyed |
| 4 | one content mode per window | `write(2)` on a surfaced window is EINVAL while a draw still succeeds |

**`--negative no-draw`** makes `win_draw` accept its batch, count it and discard it — `PLAN.md` §5's
own words, "draw nothing; the pattern assertion must fail". The process still gets its surface,
still reports the batch it sent, still SEES the real pointer events and still draws in response; the
budget and the cell refusal are untouched. What disappears is the pixels, which is the only cut that
tells a working surface from a page that drew something of its own.

### What the first runs found, and both looked like failures

**One colour, two renderings.** The pattern proof compared `cssColor(op.a4)` — for a canvas, alpha
0–1 — against a pixel read out of that canvas, where `getImageData` reports alpha as a 0–255 byte.
Four clauses red over four pixels that were exactly right. `src/abi.mjs` renders both from one
unpacking now and `selfTest` asserts they differ only in the alpha (224).

**A frame report for a window that is gone is a race, not an error.** The kernel posted an `error`
for it, and a program that created and destroyed eighteen windows turned a green check red with four
of them. The page cannot avoid it — it builds a frame when the kernel says so and reports the box
its clamp settled on, and a process can destroy the window while both messages are still queued.
Counted as `lateGeoms` now, because a page reporting geometry for windows that never existed WOULD
be a defect.

**And the mutation harness found three weak assertions in its own probe**, as M7's did: a clause
named after the area it did not check, a mutation that crashed the probe instead of scoring it, and
three counts that moved as a consequence of one removal and had to be declared rather than excused.

### Twelve critic findings, all fixed

Constraint 225 carries the four that matter, each with the measurement it rests on. The worst:
**`win_draw` was the only handler that did not bound its byte length by `MAX_INLINE`**, and
`subarray` CLAMPS — so a caller declaring 3,000 ops had the kernel charge 2,043.875 ops, the page
replay 2,043 ops of whatever the region last held, and the call return **0**. The other three: the
page's replay truncating a torn batch, which made the refusal its own docstring promised unreachable
from the only caller that matters; a signed pointer coordinate read out of an unsigned record as
4,294,967,289, since a capture keeps delivering moves after the pointer leaves the surface; and a
surfaced window silently stopping emitting focus events, so it could have satisfied a "real
keystroke" clause with a key the page dispatched to itself.

The other eight were a record size written as a literal twice (admitting a fractional op count), the
content-mode refusal counted as a dead frame's, two harness clauses naming more than they asserted,
a mutation whose name did not match its substitution, dead code the `pagekernel.mjs` extraction left
behind, a comment naming a field the record does not have, and a screenshot taken twice. **Two
became checks rather than just fixes**: the lying batch is four refusals and one acceptance through
`env.syscall` — the libos would never send a lying count, so the only way to reach the guard is to
make the call it protects the kernel from.

## M9 — owner, modality, close-request · done · 0.5 days · ~1,900 LoC

**ACCEPT.** A dialog stays above the window that owns it; a REAL mouse click on that window is
refused by the kernel, which names the blocker; typing into the blocked window changes nothing and
the kernel says how much it ate; and the X button asks instead of acting — Esc refuses the close,
the editor is editable again, and answering destroys every owned window through M7's cascade.

After the review below: 41 expectations (was 32), 79 host checks in `node bench/m9-modal/probe.mjs`
(was 58), 8 mutations in `bench/m9-modal/controls.py` (was 5). Controls: `no-owner-chain` 3 red / 38
intact, `no-modal` 15 / 26.

### The kernel owns the stack, and that is the structural half

Modality is a rule about which window may be on top and which may receive input. Both are the page's
natural business — it has the DOM — and neither can be left there: **a page asked to raise a window
above the modal that blocks it has no way to know better, and would.** So `win_raise` (53) is a
syscall, the kernel computes the blocker by walking the owner chain, and `win-stack` carries the
WHOLE order to the page rather than a "raise this one" instruction. The page renders an order it is
handed and never decides it. Constraint 226, `docs/DECISIONS.md` D32, and SerenityOS's server does
the same thing in `Window::blocking_modal_window`.

**Input suppression is the other half, and without it "modal" means only "stays on top."** A key or
a pointer to a blocked window is refused and counted in `/proc/<pid>/win/<winid>`; a resize, a focus
change, a close request and a destroy notice are NOT, because a window that missed those would be
wrong about the world once the modal went away.

**An owned window is two axes, and this milestone's plan had one.** `modal ∈ {none, window, app,
system}` is the SCOPE; SerenityOS's `WindowMode` is the BEHAVIOUR. The editor is the proof: it opens
a
**palette** that is `RENDER_ABOVE` and blocks nothing, and a **dialog** that is `BLOCKING`. Both are
"owned by that window" and nothing else about them is the same (227).

**Built.** `win_raise`, `WIN_SET_MODAL` with its two axes, the stack and the blocker walk in
`src/kernel/wins.mjs`, input suppression in `feed`, the page's stack renderer and blocked-flash in
`src/wm/winhost.mjs`, `/usr/bin/editor`, `www/m9.html`, and `/proc`'s `scope`, `mode` and
`suppressed` fields.

**And it was run from a real prompt, NOT spawned by URL.** `bench/m9-modal/shell.py` types `editor`
at the desktop's prompt, types into the window, clicks the real close box, and reads the frames
back: 3 frames become 4, the dialog sits at depth 3 over an editor at depth 1, and the editor is
still there. **`--clean` is its negative control and it is the same click** — nothing typed, so a
clean buffer closes at once and 3 frames become 1. Without that run, "the window is still there"
would also be what a close box that does nothing looks like.

### The four proofs

| | Proof | |
| --- | --- | --- |
| 1 | the owner chain and the refusal | raising the editor brings its palette up with it; the dialog sits above its owner and the page renders that; a REAL click on the owner is refused, the blocker is named, and the order does not change at all; an unrelated process's window still raises |
| 2 | input suppression | typing into the blocked editor changes nothing on its screen, the kernel's `suppressed` counter moves, and nothing is left queued |
| 3 | the close is a request | the X opens a dialog and closes nothing; Esc refuses and the editor is editable again; answering destroys all three owned windows through the cascade |
| 4 | the two axes are two | an APP-modal dialog refuses a raise of a SIBLING window of the same process and suppresses its input — which a window-modal one does not |

`--negative no-owner-chain` raises a window without the dialogs that ride with it; the refusal still
happens, because the modal still blocks. `--negative no-modal` makes nothing blocking, and what
HOLDS is the whole close contract, because that half of M9 has nothing to do with modality.

### What the controls found, and the first one was a defect

**The blocker walk was written backwards.** A blocking window blocks nobody in its own subtree; the
first version excluded the RAISING window's subtree instead, which is the same sentence read
backwards — so a save dialog, being its editor's child, could not block the editor that owns it.
**The stack order looked right the whole time**, because a dialog rides up with its owner either
way; what gave it away was typing into the blocked window and watching the characters arrive. It is
`bench/m9-modal/controls.py --only backwards-subtree` now, and it moves 17 checks in both directions
— the blocks that disappear AND the windows that become wrongly blocked.

**And the controls found two proofs that could NOT see their own subject.**
`--negative no-owner-chain` came out GREEN against a check that claimed to be about the chain: with
the modal already up, a raise of the editor is REFUSED, so removing the riders changed nothing. The
chain is only observable when a raise is GRANTED, which is why the editor has a palette now and the
proof raises the editor *before* the dialog exists. And `--negative no-modal` held a clause that
asserted the order had not changed, twice over — first because the clause checked only the TOP of
the stack, then because the editor was already above the stranger, so a granted raise produced the
same order as a refused one. The clause compares the whole order now, and the proof buries the
editor first.

Two harness defects went with them, both the repo's own documented traps: the probe indexed
`postsOf(t)[0]` directly and DIED on the failure it was testing for, and its failure report grew
past 64 KiB under one mutation so the pipe truncated the JSON.

**What this changed in M7.** M7's close proof asserted the old contract — it required a
`WEV_DESTROYED` record as well as the close, which was right when the PAGE destroyed the window.
Under M9 the program destroys its own window and is not told, so the clause asserts that the PROGRAM
is what acts, by the ids `win_destroy` returns. The notice is still asserted where it is still the
subject: the cross-process cascade.

### Nine critic findings, and two bugs a reader found

Constraints 229–237 carry all nine, each with the failure it produces. Two were user-visible and
neither had anything to do with modality: **`appOf` read the owner chain from the wrong end** (229),
so an APP-modal dialog three deep froze the process at the TOP of the chain and left its own owner
typable and raisable over itself — and depth-1 chains cannot tell the two readings apart, which
every fixture was; and **`create` grew the stack and posted no ORDER** (230), so a clicked window
had a `z-index` and a window created afterwards had none, and painted behind it.

**One fix was wrong on the first attempt and the probe caught it.** `anyBlocking()` started as an
epoch-invalidated cache and answered stale for every caller that writes `mode` directly — which the
host probe does, so twelve assertions about suppression went green against a kernel that was
suppressing nothing. A derived value is recomputed from its source. The cost that fix is about was
the subtree walk, never the mode test.

**And two bugs came from a reader using the desktop**, which the whole green suite had not touched —
because every check reaches the filesystem and the terminal through the page's supervisor path, and
a person reaches them by typing.

- **`ls /` printed nothing, AND `cd /usr/..` answered ENOENT.** The mount table resolves by longest
  component prefix, so `/usr` worked without existing on the volume beneath it. One cause, two
  symptoms. The kernel creates each mountpoint as a directory before mounting over it, and the mount
  table stops being a second, invisible namespace (238). `--negative no-mountpoints` is the world
  the reader met: one red, 38 intact.
- **A second terminal died after 30 SECONDS.** `term`'s ceiling bounded the whole session, and every
  page passes `--ceiling 3600000` — so the only caller left on the 30-second default was a human
  typing `term &`. It bounds IDLE time now, measured from after setup rather than from entry, and
  both edges are checked (239).

`bench/shell-reports/repro.py` is where both are driven at a real prompt, and it is the file to
extend the next time a milestone is reported done and a reader finds something in five minutes.

## M10 — a typed clipboard and drag-and-drop · done · 0.5 days · ~3,400 LoC

**ACCEPT.** `xclip copy /usr/share/logo.rgba` at a real prompt, `img &`, press `v` — and the
logo is on the canvas, drawn one `DL_FILL_RECT` per pixel from bytes the kernel carried. `files &`
beside it, and a real mouse drags a file row from one process's window into another's: the title
reads "dragging logo.rgba", the kernel names the target, the page draws the highlight, and the
receiver reports a 16x16 bitmap and paints it. Drag `readme.txt` instead and it refuses by name
rather than drawing a filename as a picture. 37 expectations over five fresh kernels in 5.3 s.

Controls: `text-only` 17 red / 20 intact, `no-drop` 7 / 30. `node bench/m10-data/probe.mjs` is 164
host checks over the lifetimes, the refusals and the edges; `bench/m10-data/controls.py` is 11
mutations. Firefox runs all four proofs.

### The defect was in the ABI, not in the feature list

`docs/designs/REVIEW-FINDINGS.md` §2 asked for drag-and-drop, and the line that decided this
milestone's shape was about the clipboard: `clipboard_write(bytes)` "leaves a receiver structurally
unable to distinguish a pasted PNG from pasted UTF-8". That is a defect in a published call, not a
missing feature — so the two untyped `clipboard_*` calls are **DELETED** and five typed `dataobj_*`
calls replace them (240).

**The clipboard and a drag are one object published to two places**, which is why `offer` and `open`
are two calls rather than four: they differ by an argument, and one knob controls one behaviour.

**And the payload is kernel-owned, which is what makes either gesture work at all.** A clipboard
whose bytes lived in the copying process is empty the moment that process exits; the review's own
requirement is that a drag survive its source "entering DYING mid-drag". So an object is refcounted
kernel-side and a process holds an **fd** — `F_DATA` — which means `close(2)`, `dup`, spawn
inheritance and reap teardown already release it and a process still holds only integers (15, 241).
`read(2)` and `write(2)` on one are -EINVAL, which is the deleted call's defect stated as code.

**Built.** `src/kernel/dataobj.mjs` (the objects, the clipboard slot, the drag session, the budget),
five handlers in `src/kernel/calls.mjs`, the `F_DATA` row in `src/kernel/files.mjs`, the format
table and codecs in `src/abi.mjs`, `/proc/dataobj`, `env.data` in the libos, the page's half of the
gesture in `src/wm/winhost.mjs`, `Surface.clientAt`, `/usr/bin/xclip`, `/usr/bin/files`,
`/usr/bin/img`, the first three data files in `/usr/share`, and `www/m10.html`.

### The four proofs

| | Proof | |
| --- | --- | --- |
| 1 | the clipboard carries an IMAGE across processes | `xclip` publishes a path list AND a bitmap, is KILLED with End Process, and a third process pastes and draws it — the logo's amber corner pixel beside its blue neighbour, read back out of the canvas |
| 2 | a real mouse drags a row between two processes' windows | one session, one enter, one drop; the bytes arrive under the IMAGE format, the receiver draws them, the source is told the effect, and the payload is released when the receiver closes its fd |
| 3 | a text-only object offered to an image view is refused by name | -ENOTSUP, naming what the object did offer, and NOTHING is drawn as an image |
| 4 | the payload is accounted and the page cannot forge a drop | a PNG is carried without being decoded (its IHDR is read back), the budget holds while anything references it, and two `WEV_DROP` records fed through the page's own route are refused and counted |

**`--negative text-only`** makes every object offer TEXT alone — `PLAN.md` §5's own words, "offer
only the text format; the image paste must fail cleanly, not silently paste a path". **Both gestures
still run end to end**, and the whole REFUSAL proof holds, because a clean ENOTSUP is exactly what
that world should produce. **`--negative no-drop`** delivers no drop, and what holds is the entire
clipboard half. A control that broke both gestures could not say which one it removed.

### What the controls found, and the first one broke the world

**The first `text-only` run turned 21 OF 25 clauses red, and that was a defect in two programs
rather than a control working.** `xclip` and `files` treated a refused format as fatal, so under
text-only `xclip` published nothing and `files` never started a drag: the clipboard was empty, the
gesture never ran, and the control was satisfied by a world with no clipboard in it. Both programs
**write what the kernel GRANTED, not what they asked for** now — `dataobj_create` returns the offer
it settled on and it may be narrower — and they never SUBSTITUTE: writing the path as TEXT because
TEXT is what was granted is precisely the failure being prevented (247).

**And it found a clause that could NOT see its own subject.** "the paste drew the image" asserted
only that the surface's op count had moved — which an image view drawing its own REFUSAL satisfies,
measured: five ops of pink band under the control, clause green. It asserts the receiver's own
report of the format now. A second one, "and it refuses to draw what it cannot decode", HELD under
the control because no PNG arrived at all; it asserts a PNG that arrived and was not drawn.

### The arithmetic the browser cannot reach, and the mutations over it

Everything that can go wrong here is a COUNT: a reference taken twice leaks the payload for the life
of the kernel, one released twice frees an object another process is reading, and a drop retained
for an event that was never queued holds the budget until its window dies. None of that is visible
on a screen. `bench/m10-data/controls.py` scores which of the 164 host checks move — every mutation
a plausible implementation:

| | |
| --- | --- |
| `leak-on-lost-drop` | retain the payload before looking at whether the target queued the record — the obvious order, and the one that charges the budget for a collection that can never happen (245) |
| `repeatable-drop` | leave a collected drop in the pending map, so one open hands out a reference per call |
| `unsealed-publish` | publishing does not seal, so a source rewrites bytes two processes are reading |
| `no-gesture-gate` | a drag with no button down, which then holds the one session until the idle bound fires |
| `drag-over-per-sample` | an event per motion sample, which laps a 256-record queue in about a second and drops the DROP |
| `session-age-bound` | bound the gesture's AGE rather than its idle time — `term`'s own bug (239) |
| `blocked-is-a-target` | a window behind a modal may be dropped on |
| `offer-not-narrowed` | store the offer as asked, so a bit nobody defines reaches a target |
| `one-budget-for-two-ceilings` | -ENOMEM for the object's own ceiling as well as the system's |

**One mutation killed the probe, which is the trap this repo has walked into twice.**
`session-age-bound` cancels the session on the first tick, and the probe read `report().drag.idleMs`
directly — so it died on the failure it was testing for and reported nothing. A safe accessor, the
same fix M9's probe needed.

**And the probe caught a real bug before any browser ran: `DataMgr` had two methods named `get`.**
The table lookup and the payload reader, in one class body — the later one silently replaces the
first in JavaScript, so the lookup simply disappeared and the first symptom was a TypeError inside a
check about something else. The payload reader is `fetch` now.

**It runs from a prompt, which is the path a reader takes.** `bench/m10-data/shell.py` types `files
&` and `img &` at a REAL prompt and drags between them with a REAL mouse. **`--row 2` is its
negative control and it is the same gesture** — the third row is `readme.txt`, so the image view
must refuse it and draw nothing. **`--clip` is the route a terminal has**, since a text window
cannot be a drag source: only a surface delivers pointer events to a process (248). That file exists
because the two bugs a reader found in five minutes after M9 was reported done were both on this
path (238, 239).

### Six critic findings, and the worst of it was a LEAVE

Constraints 249–254. Two were user-visible: **a window entered and then BLOCKED never got its
`WEV_DRAG_LEAVE`** (249), because `dragAt` resolved the window it was leaving through the same
filter that decides whether a window may be a TARGET — so its hover frame stays on screen for the
rest of its life and its enter/leave counts never balance. M9's rule read correctly: an ENTER is
input and a modal refuses it, a leave retracts something already delivered. And
**`/usr/share/logo.png` was SPAWNABLE** (250): every row of the provider mount was mode 0o555, and
its own comment claimed the execute check would "fail on a data file" — until M10 every row was a
program, so the claim could not be observed. Per-row modes now, and the shell answers EACCES.

**Reading the first one found a second instance of it.** A session that ended without delivering a
drop — an idle cancellation, or a drop whose event could not queue — also left its target believing
the pointer was still over it. Both are mutations now.

The other four: a data-object fd reporting itself always ready to `poll` through the arm meant for a
regular file, so a program holding a clipboard fd beside its window fd spun instead of parking
(251); the libos's chunking loop leaving a TRUNCATED payload when the kernel refused mid-write, the
one place "a refusal and not a short count" could be broken (252); two refusal paths in `img`
returning before appending their row, so a real failure arrived as the PREVIOUS paste's evidence
(253); and "a program reads the clipboard out of /proc/dataobj" grepping a label printed even for an
EMPTY clipboard — so it passed in a world with nothing on the clipboard, and sat in `--negative
text-only`'s HELD list while doing it (254).

**That last one is the second mis-coupled clause this milestone shipped**, after "the paste drew the
image" was satisfied by a window drawing its own refusal. Both were assertions over a SYMPTOM that a
working world and a broken one produce alike, and in both cases the control was the thing that could
have caught it — one did, one did not.

### What is not done

**A drop target cannot negotiate.** Windows' `IDropTarget` answers a drop effect — "I would take a
copy but not a move" — and there is nothing here with two answers yet, so the effect reported to a
source is the source's own preference order, COPY before MOVE. **There is no `DRAG_OVER`** and the
reason is arithmetic rather than scope (243). **Nothing decodes PNG**, so an image view reads its
IHDR and reports the size rather than drawing it; the picture a reader sees comes from
`DOBJ_BITMAP`.
**There is no bridge to the HOST clipboard** — the browser's own clipboard is gesture-gated and
asynchronous, and this one is a kernel slot. **The format table is closed**, which the review that
asked for this asked to be registerable; the offer is a bitmask in one register because a target
must decide mid-gesture, and that is recorded as the departure it is. **And a file manager cannot
MOVE a file yet**: `files` offers COPY only.

---

## M11 — Aero glass, frame-only · done · 0.5 days · ~2,600 LoC

`src/wm/aero.mjs` is every number Windows 7's glass is made of, once, plus the stylesheet derived
from them. `src/wm/window.mjs` builds the frame as **four separately filtered strips** and a client
area. `scripts/png.py` is a stdlib PNG reader, because the question "did it blur" is only answerable
from a screenshot. `www/m11.html` is six proofs and then a live Aero desktop.

### The experiment came first, and it corrected a decision's headline number

`bench/m11-glass/probe.py` ran before any of the skin was written, for M8's reason: the thing about
to be built rested on a figure nobody had measured.

**`backdrop-filter` filters the element's border box.** So "frame-only glass" is only frame-only if
the frame is several filtered boxes that sum to the ring. One glass node with an opaque client child
painted over its middle hides the blur and **saves none of it**. Measured at 640×440, dpr 2,
Chrome 157:

| geometry | filtered CSS px² | glass nodes | windows to gap-04's 58 M wall |
| --- | --- | --- | --- |
| one box node | 281,600 | 1 | **51** |
| four strips | 27,260 | 4 | **531** |

The box figure reproduces gap-04's own measured "~51 windows of 640×440" **exactly**, which is what
makes the ring figure trustworthy: one accounting, applied to two geometries. So `docs/DECISIONS.md`
D13's "~11× cheaper" is **true of the ring and false of the box** — 10.33× measured — and
`docs/designs/REVIEW-FINDINGS.md` §3 lands on this design too. `aero.ringArea` is the one definition
of the ring's area, which **M12's admission controller must call rather than restate** (49).

**It also answered whether the suite can ask the question at all.** `scripts/check.py` drives
`--headless=new` with `--disable-gpu` and SwiftShader, and gap-04's whole Aero budget was measured
in a *headed* window at 120 Hz. The blur reaches the compositor in both: concentration 0.078
headless against 0.077 headed, with the bare seam at 1.000 in each. So the pixel proof lives in the
suite. A frame-rate figure still cannot — that is M12's problem.

### "A monotonic gradient" is not an assertion, and that is the first correction

`PLAN.md` §5 specifies M11's proof as "sample a 16 px column across a black/white backdrop seam
behind the caption and assert a **monotonic gradient**". **Measured, a hard step is monotonic.** The
bare seam, a `blur(0px)` control, a `backdrop-filter: none` control and a severed blur chain all
report a monotonic rise. An assertion that every one of its own negative controls satisfies is
constraint 39's defect wearing a new name.

What separates a blur from a step is **concentration**: the share of the whole transition falling
between one adjacent pair of samples. A step puts all of it there and reads 1.00; a blur spreads it.

| | concentration |
| --- | --- |
| glass, headless | 0.078 |
| glass, headed | 0.077 |
| `blur(0px)` | 0.963 |
| `backdrop-filter: none` | 0.982 |
| severed chain | 0.982 |
| bare seam | 1.000 |

The threshold is 0.35, in the empty middle with a factor of four either side. Constraint 256.

**And the control `PLAN.md` named is the wrong one, which is the second correction.** §5's control
is "set `backdrop-filter: none`; the gradient assertion must fail".
`docs/designs/REVIEW-FINDINGS.md` §8 had already measured why that is the weaker cut: removing the
property also removes the isolated group the `plus-lighter` layers blend into, so it moves the
sampled pixel by (31,46,71) for a reason that has **nothing to do with blurring**. `--negative
no-blur` is the strict one: the isolation, the brightness, the additive layers and the
active/inactive pair all stay, and only the standard deviation goes to zero. Both are registered,
because the comparison is the finding — `none` moves seven labels, `blur(0px)` moves one (257).

### The six proofs, and what each control moved

| | proof | what it asserts |
| --- | --- | --- |
| 1 | the ring is the ring | four strips, summing to `aero.ringArea`, with the frame and the client area filtering nothing |
| 2 | nothing severs the chain | no ancestor of any strip carries opacity<1, a filter, a mask, a clip-path or a mix-blend-mode; both additive layers sit INSIDE a strip |
| 3 | the glass blurs | the caption's band across a hard seam reads as a spread ramp, against the bare seam as a step |
| 4 | the caption is legible | local contrast ≥ 4.5:1 inside the glyph band on BOTH sides of the seam |
| 5 | minimize and maximize are inert | drawn, `disabled`, labelled, and clicking both leaves the box where it was |
| 6 | inactive glass is brighter | the blur balance RISES to 0.796 and the tint alpha FALLS, which one opacity value cannot express |

| control | red | intact | what it is about |
| --- | --- | --- | --- |
| `no-blur` | **1** | 33 | only the standard deviation. **The page's own six proofs all stay green** |
| `no-glass` | 7 | 27 | `backdrop-filter: none` — the blunter cut, and it takes the remap with it |
| `sever` | 4 | 30 | a wrapper at `opacity:.99`. The strips still ask for blur(9px) |
| `no-halo` | 5 | 29 | the caption's glow goes; contrast collapses to 2.1:1 and 1.7:1 |
| `flat-desk` | 2 | 32 | constraint 50 as a world: no seam, so `blur(flat) == flat` |

**`no-blur` moving exactly one label is the milestone.** Nothing reachable from script can see that
a blur is gone — a `backdrop-filter` is applied by the compositor, `getImageData` reads a canvas,
and a DOM rasteriser applies no filter at all — so the geometry, the chain, the halo, the inert
buttons and the focus pair are all still correct in a world with flat glass. One assertion in the
whole suite can tell, and it is the one that reads a screenshot.

### What the controls found, and the worst of it was the highlight

**`--negative flat-desk` found a defect in this check.** The SPREAD clause **held** over a flat
desktop, where with nothing to blur there is no ramp to find. The cause is `.aero-light`, the
viewport-anchored specular highlight: it is a `background-attachment: fixed` gradient, so it varies
horizontally across the sample band **on its own**, and that variation reads as a spread transition
with no backdrop involved. The highlight was satisfying the blur assertion. The SPAN clause is what
fired, so the harness was honest — but only because two clauses were written where one looked
sufficient. `--prove-failure` could never have found it, because an assertion over a constant still
inverts and still fires (259).

### And a second engine found two more, which is now three milestones in a row

**The blur band was placed at a constant offset, and Firefox renders at dpr 1.** A 29 CSS px caption
holds about 7 text-free device rows either side of its glyphs at dpr 2 and only 3 at dpr 1, so a
band asking for 6 rows at `capRect.y + 4` overlapped the glyphs and the proof failed on an engine
where the glass was fine. The band's depth and position are both derived from the measured gap now.

**And chasing that found the asymmetry the placement rule encodes.** `bench/m11-glass/scan.py`
prints a concentration figure for every row of a caption:

| caption rows | concentration | |
| --- | --- | --- |
| 0–8 CSS | 0.077–0.097 | clean glass |
| 9–10 CSS | 0.137–0.171 | the glyph tops beginning to tell |
| 11–21 CSS | 0.48–0.95 | the glyphs |
| 22–27 CSS | 0.52–0.74 | **still contaminated, and worsening downward** |

The last row is the finding. The caption's `text-shadow` halo is a 10 px blur, so it spills ~10 CSS
px
*below* the glyph box — past the caption's own bottom edge — and carries the glyphs' horizontal
structure with it. **The region below the text is inside the text**, and `textRect` is only the
glyph box, so a rule that treated it as the text's footprint would place the band there. The band
goes above the glyphs, and falls back below only when the upper gap cannot hold two rows.

**Proof 6 cannot be taken in headless Firefox, and says so rather than just failing.**
`:focus-within` matches nothing in a document that has no focus, so both windows read inactive and
the pair cannot be compared. The clause still fails — a proof that cannot reach its subject must —
but it carries `documentHasFocus` so a reader is told which of the two happened.

**Three more, each a real bug in work already written.** The Aero sheet never set
`position: absolute` on `.window` — `window.mjs` writes `left`/`top`/`width`/`height` inline and
never `position` — so the four strips resolved their own `bottom: 0` against the DESKTOP and the
ring measured 41,100 CSS px² against a formula of 26,780, with every window stacked at the top left.
The blur band, sampled at the caption's vertical middle, **crossed the title's glyphs**, whose edges
are hard steps: 0.74 against 0.078 for the same glass clear of them. And the page's log `<pre>` grew
as the proofs ran, moving the desktop down **between the moment every device rect was published and
the moment the driver photographed it** — so the driver sampled bands that were no longer there, and
still produced numbers.

### The defect a screenshot found, which no check could

**End Process was offered on every healthy window the moment the skin existed.** `.title-box`
carries `display: grid`, and an *author* `display` declaration beats the UA stylesheet's
`[hidden] { display: none }` — so M7's not-responding escape hatch was permanently visible, and a
wedged process was indistinguishable from an idle one. **M7's own check could not see it**:
`src/wm/window.mjs` sets the attribute correctly and M7 asserts on exactly that, on an unskinned
frame this rule never touched. Found by looking at `bench/m11-glass/shell.py`'s screenshot. The m11
check reads the *computed* style now, because the attribute was never the thing that was wrong.

### Eleven critic findings, and two were fatal

- **`src/wm/aero.mjs` did not parse, twice.** The stylesheet is a template literal, so a backtick in
  one of its comments ends it. Nothing that imports the file loads, so the m11 check came out BROKEN
  rather than failing — the harness behaving correctly. Every reference inside that literal uses
  single quotes now, and the function says why.
- **`DEVICE_SCALE` does not exist**, so the dpr fallback raised `NameError` instead of falling back
  — reachable on any run where the page reports `done` with no blur evidence, which `?live=1` does
  by construction.
- **`concentration` could come back negative, which satisfied the gate unconditionally.**
  `max(jumps)` is signed, so a band whose luminance *falls* left-to-right produced a negative
  concentration, and `concentration <= 0.35` passes for every negative number. The discriminator
  stopped discriminating for half of all possible runs. It is `max(abs(j))`.
- **The contrast figure was labelled WCAG and was not WCAG.** Gamma-encoded luma fed straight into
  `(L1+0.05)/(L2+0.05)` is consistently generous: a glyph/halo pair at luma (128, 0) reads 11.0:1
  that way and 5.3:1 correctly, and (255, 128) reads 2.6:1 against 1.8:1. Both straddle the 4.5
  threshold, so the clause could have reported AA for a caption that does not meet AA. The channels
  are linearized now. **Fixing it sharpened a control**: `--negative no-halo` moves only the WHITE
  side, because white glyphs have real contrast over the dark half of the seam (6.0:1) and none over
  the bright half (1.3:1) — and that asymmetry *is* the argument for the glow.
- **The inert-button clause could not fail.** `HTMLElement.click()` returns early for a disabled
  form control, so nothing was dispatched and "the box did not move" was true however the buttons
  behaved. It is a REAL mouse drag from each button's centre now, shown capable of failing: with
  `pointer-events: none` on `.title-box` the drag from minimize moved the window from `60,60` to
  `100,84`, exactly the drag vector.
- Four smaller ones: `proofFocus` dereferencing `second.id` before its own length guard; a band
  fitting in neither caption gap placed inside the opaque client area while `bandIsTextFree` still
  reported true; `--negative flat-desk`'s prose claiming a contrast collapse the measured tuple
  denies; and `drive.py` unable to reproduce the one control credited with finding a defect.

### What is not done

**Minimize and maximize do nothing, and they say so.** They are drawn and `disabled`, which is
Windows 7's own rule for an inapplicable caption command: there is nothing to minimize INTO until
M14's taskbar, no snap state to maximize TO, and the window ABI carries no state property at all.
(M14 shipped both; see that entry.)

**The afterglow is flat.** Aero's second term is `luminance709(blurredRGB) * afterglowRGB`, and no
CSS layer can read the blurred backdrop's luminance: `backdrop-filter` yields one filtered copy and
a `plus-lighter` sibling sees a colour, never the pixels beneath it. So the afterglow and
colorization terms are summed into one additive constant — exact under that approximation, because
Windows 7 uses the same Sky colour for both. What is lost: glass over a bright backdrop should
afterglow more than glass over a dark one, and it does not. `src/wm/aero.mjs`'s `ADDITIVE_ALPHA`
carries the derivation.

**The highlight is parallax 0.0, NOT 0.1.** Aero's streak is a monitor-space bitmap that moves 10%
of the window's own motion; `background-attachment: fixed` is fully monitor-anchored. Closing the
gap needs a style write per drag frame.

**No frame-rate figure is taken here.** The suite is headless on SwiftShader, where a frame time is
a number about the software rasteriser wearing the name of a number about Aero.
`bench/m11-glass/probe.py --headed` exists for that reason.

**Segoe UI is referenced and never served** (37); Selawik is named for the same reason. Constraint
37 requires every layout to be measured against both, and that cannot be done here — Segoe UI cannot
legally be obtained for the comparison — so nothing in the skin depends on a glyph advance: the
caption truncates, the buttons are fixed boxes, and the terminal cell is measured from a real
rendered glyph.

**The reskin is one page deep.** `www/m11.html` installs the skin; the older pages keep their
structural stylesheets, which is deliberate — their checks drive an *unskinned* frame, and the
strips are out of flow and zero-sized without the Aero sheet, so M7–M10 run unchanged. The four
webxp files `PLAN.md` §5 lists as part of this reskin **do not exist in this repository**.

---

## M12 — the blur governor · done · 0.5 days · ~1,900 LoC

An admission controller over total blurred area, in `src/kernel/wins.mjs`: it runs on every event
that can change the area — a window opening, the page reporting a box after a clamp or a resize, a
window being destroyed — and when the total crosses the budget it takes glass from the **bottom of
the stack** upward. `src/abi.mjs` gained the chrome metrics and the area function, because the
moment the kernel accounts a border box the ring's geometry stops being the skin's private business.

### The gate the plan specifies cannot fire, and that is the finding

`PLAN.md` §5 and constraint 49 both size M12's kill gate at **"52 glass terminals at 640×440
(53.7 M device px)"**. That is *box* accounting — one filtered node per window. M11 shipped the
ring:

| | per window, dpr 2 | 52 windows | windows to the 45 M budget |
| --- | --- | --- | --- |
| one glass node (what the gate assumed) | 1,126,400 device px | 58.6 M — **over** | 40 |
| four strips (what M11 shipped) | 109,040 device px | 5.7 M — **10% of it** | **413** |

Reaching the budget needs 413 windows of 640×440 against `WIN_CAP` 32 per process. **A gate that
needs 413 windows cannot fail** — the exact defect constraint 49 was itself corrected for once
already (the 4× dpr error that made the Aero gate structurally green). Twice is a pattern, and the
pattern is sizing a gate from an arithmetic rather than from a run. So the finding is **asserted
rather than written down**: proof 1's last clause is that at the shipped budget this desktop is
entirely glass, and the degrade branch is driven at a budget the page *measured* off the windows on
screen. Constraint 264.

### What the sweep answered, and it answers M11's owed question

`bench/m12-governor/probe.py` separates two axes gap-04 varied together. At a **fixed** 5.7 M device
px of filtered area, changing only how many filtered boxes it is spread across:

| filtered boxes | fps |
| --- | --- |
| 52 | 29.3 |
| 104 | 30.0 |
| 208 | 28.0 |
| 832 | 13.8 |
| 1664 | 8.4 |

**Pass count is free to ~208 and costs beyond ~800.** M11 recorded "four strips at 52 windows is 208
passes, past anything measured" as owed; it is measured now, and four strips per window costs
nothing at any window count the caps allow. gap-04's "the predictor is area, not layer count" holds
with its range extended (266). The harness validates against gap-04 twice: the box geometry walls
where gap-04 said it does, and the 20 ms main-thread stall control reads **49.2 fps against gap-04's
49.3**.

### And no frame-rate gate is obtainable in this environment

`PLAN.md` asks M12 to "assert that frame rate holds ≥ 110 fps". It cannot be measured here:

- **Headless** pins to **60.0 fps** on SwiftShader with `--disable-gpu`, where gap-04's budget was
  taken at 120 Hz on a real GPU and constraint 36 notes a 60 Hz panel has twice the per-frame
  budget.
- **Headed through CDP** is throttled to **8.9 fps** — Chrome will not paint a window it believes
  occluded, and `Page.bringToFront` hangs on a window nothing can focus.

`bench/m12-governor/probe.py --headed` is where that question lives, and it **refuses to draw a
conclusion** rather than printing one: every row is labelled with its engine, and the verdict says
"no row here is a number about Aero" unless it ran headed. The frame-rate half of the gate is
recorded as unmeasurable with its reason (267, **D38**), and the measurable half — the accounting,
the order, both edges, and whether the blur actually went — is what the suite gates on.

### The four proofs, and what each control moved

| | proof | what it asserts |
| --- | --- | --- |
| 1 | the accounting | the kernel's per-window cost equals what the RENDERED strips cover, the page reported its dpr, and the shipped budget is out of reach |
| 2 | the degrade branch | over the budget glass comes off, from the bottom of the stack in stack order, the top keeps its glass, the total lands under the budget, and the page rendered exactly the set the kernel decided |
| 3 | it settles, and recovers | the two edges exist and are ordered, re-running over an unchanged desktop changes nothing *and the governor was really re-entered*, and closing windows gives the glass back |
| 4 | the pixels | a flattened window carries **no** backdrop-filter, and its caption reads as a STEP across a hard seam where a glass one reads as a spread ramp |

| control | red | intact | what it is about |
| --- | --- | --- | --- |
| `no-governor` | 9 | 18 | `PLAN.md`'s own: nothing is ever flattened. Every **measurement** holds |
| `top-first` | 4 | 23 | degrade from the TOP. Moves the ORDER clauses and nothing else |
| `stale-costs` | 3 | 24 | admission reads the post-degrade total: the feedback loop, restored |

**`top-first` is the one worth having.** It moves four labels and leaves twenty-three — glass still
comes off, the total still lands under the budget, both edges still work, a flat caption is still
there to sample. What changed is *which window pays*, which is the half of constraint 49 that is a
judgement rather than an arithmetic, and the only half a correct-looking implementation can get
backwards while every number stays right.

### Proof 4 was unsound twice, and a screenshot is what showed it

**A window's backdrop is the window beneath it.** `winopen` cascades, so each caption sat over the
*opaque client area* of the window below — and a `backdrop-filter` filters what is behind the
element. Both sampled bands came back uniform (span 0.86 luma) because they were reading white
plastic, and the proof failed for a reason that had nothing to do with the governor. The fix is
staging: two windows only, stacked vertically rather than cascaded, both straddling one seam, with
bare desktop behind each caption and the budget armed at one window's cost so the bottom is flat and
the top is glass — by construction rather than by luck. The move uses the arrow-key gesture's own
route, so the kernel learns the geometry exactly as it would from a user.

**And the reference band was sampling the wrong element.** "20 device px above the desk's bottom
edge" landed below the seam, on the Aero desktop's own gradient, which is uniform — so the "the seam
is real" clause failed at span 0.0 while the seam was perfectly fine. It is found by
`elementFromPoint` now: the page asks the browser what is actually there.

**And a second engine found another.** **413 is a dpr-2 constant**, and headless Firefox renders at
dpr 1 where the same geometry needs 1,651 windows — so an assertion on 413 failed on an engine whose
governor was fine. The same class of defect M11 shipped: a figure derived from a measured ratio
survives a second engine, a constant does not. The claim is a floor now, and the exact dpr-2 figure
is asserted in `bench/m12-governor/probe.mjs`, where the ratio is fixed.

### The defect typing it found, which no check could

**The live desktop's governor never fired.** `bootHost` stopped setting the budget when the proofs
moved to arming one they measure, and nothing re-armed it in `live()` — so the desktop ran at the
shipped 45 M budget, 413 windows away, while the page's own log told the reader to type
`winopen -n 4` and watch the bottom windows lose their glass. They did not. No check could have
caught it: the proofs arm their own budget and pass, and the live path has no assertions.
`bench/m12-governor/shell.py` is that run, and it then found a second one — the budget was armed at
"four terminals' worth", a terminal is 560×360 and `winopen` asks for 420×260, so four of the
smaller windows fitted a four-terminal budget and five windows still showed no degrade. It is armed
relative to what is on screen now.

### Eleven critic findings, and one was the governor's own accounting

**The accounting made the input respond to the action.** `governBlur` summed the ring area of the
windows that still had glass, so flattening one lowered the total, which re-admitted it, which
raised the total again. That is a genuine feedback loop, and it had two faces: **it was not
idempotent** (re-running it over an unchanged desktop could change the flat set), and **it had a
stuck state** — gating re-admission on a restore edge below the budget means a single window whose
own cost exceeds that edge can never recover its glass, because `0 + c` is always more than `0.8 ×
c`. Hit twice.

The fix is to sum the **all-glass** cost, which no action changes. The keep-set became a pure
function of (stack, costs, budget), the governor settles in one pass, and **the hysteresis stopped
being load-bearing** — with an action-independent input the band between the two edges cannot change
which windows are flat. Constraint 269, because the general form is worth having: the loop was the
defect, not the absence of damping. **So `--negative no-hysteresis` was replaced**: against the
corrected accounting it broke nothing at all, and a control that cannot fail is worse than no
control. `--negative stale-costs` restores the loop instead.

**A raise never re-admitted.** The governor ran on create, on the geometry report and on destroy —
every event that changes the area, which is what constraint 49 asks for — and not on a raise, which
changes only the order. A window clicked to the front stayed flat while one now beneath it kept its
glass, which is `--negative top-first`'s own outcome reachable with no control on. Recomputing the
keep-set from the top of the stack fixes it structurally; the old version walked its own previous
flags and could not express a swap (270).

**And proof 3's "it settles" clause never re-ran the governor.** It nudged a window with
`Win.moveBy`, which writes the box and calls `apply()` — but the *kernel* learns a box from
`WinHost.#report`, wired to `pointerup` on the frame and `keyup` on the title bar. No `win-geom` was
posted, `governBlur` was never called, and the clause asserted that a function nobody ran had
changed nothing. It dispatches the keyup now, and asserts the page's own geometry counter moved.

**Seven smaller ones, all real:** `DEVICE_SCALE` again, this time as `noBlurFlat` reading `all()`
over an empty generator — so a sweep whose blur-off rows both timed out reported the control as
holding with no frame measured; `stallFired` using `or 999`, so a measured 0.0 fps read as "did not
fire", which is the one result that row most wants to report; `win-dpr` missing from the pre-boot
guard, where it would panic the kernel; a `bornFlat` toggle that could only ever be a no-op, since
winids are monotonic and `win-create` precedes the `win-blur` that follows it; a flat window losing
the active/inactive cue entirely, because `is-flat` replaced both the strip brightness and the sheen
that carried it; an accounting tolerance that scaled with the window count; and a citation of
`--negative blur-tiny`, which does not exist.

### What is not done

**The governor does NOT fire in normal use**, and that is a property of M11's geometry rather than
of this threshold. A realistic ten-window desktop is 1.09 M device px — 2% of the budget. The
admission controller is correct, armed, and demonstrably working when driven to its branch; it is
also, on the shipped geometry, a cap for a case nobody reaches. The same is true of
`SURFACE_BUDGET_PX`.

**The pass-count ceiling is NOT governed.** The sweep found filtered boxes free to ~208 and costly
beyond ~800, and nothing accounts them: 200 windows would be 800 passes. Unreachable for the same
reason the area budget is, and recorded here rather than guarded.

**The budget is one machine's.** 45 M off / 36 M on derive from gap-04's 58–63 M wall, measured on
one 120 Hz panel at dpr 2 with one GPU. Nothing adapts the budget to the machine, and doing so would
need the frame-rate measurement this environment cannot take.

---

## M13 — the geometry harness · done · 0.5 days · 780 lines of page and protocol

The only proof M7–M12 have that the numbers they trade are about the window a reader can touch.
`www/m13.html` is seven proofs over the clamp, the gestures, the kernel's record, the glass ring,
the stack, a desktop that changes size and the minimum size; `check_m13` reads them and drives every
gesture with a real pointer and real keys.

**The page asks and the check performs, which is a protocol rather than a convention.** A page
cannot drive its own pointer: a synthesised `PointerEvent` carries `isTrusted === false`, and
`setPointerCapture` refuses a pointerId no live pointer owns (175) — so a window manager driven by
the page under test is a window manager nobody has moved. `gestureAsker` (`www/pagekernel.mjs`)
publishes the gesture a page needs at coordinates it measures off its own rects and blocks until
something performs it; `drive_gestures` (`scripts/check.py`) is the other half and uses
`Input.dispatchMouseEvent`. **A human reading the page performs the same asks by hand.** One
definition of the handshake, because two sides agreeing about it by hand is how a page comes to wait
for a gesture nobody is sending.

**The three edges of the clamp are three different gestures, and that is arithmetic.** The right and
bottom bounds sit INSIDE the desktop, so a pointer can overshoot them without leaving the viewport,
and the top bound is reachable the same way. **The left bound is not**: it is `MIN_VISIBLE - w`,
which for a 420 px window is 348 px of window off the left edge, and a pointer would have to travel
to a negative client coordinate. The keyboard route reaches it with real trusted keys, which is why
`src/wm/window.mjs` gives every gesture a keyboard spelling.

**What M13 found in the product, which is what a harness is for.** A desktop that changed size
re-clamped nothing: `Win.apply` clamps against the desktop's CURRENT rect, so the clamp was correct
at every gesture and stale at every resize — a desktop that shrank left frames hanging outside it
with their captions out of reach, and the kernel was never told the boxes had stopped being true.
`WinHost.relayout` and a `ResizeObserver` are M13's own addition; `--negative no-relayout` is the
world without them. M14 needed the same callback immediately, for something that is not a resize at
all: the taskbar takes a strip off the bottom, so the work area changes when the shell appears.

### The seven proofs, and what each control moved

| | proof | what it asserts |
| --- | --- | --- |
| 1 | the clamp | dragged past the bottom-right corner, dragged above the top and arrow-keyed off the left edge, the frame stops at the bound — and in every clamped state a grabbable strip of caption is still over the desktop, measured on the RENDERED caption |
| 2 | the gesture | an unclamped drag moves the frame by exactly the pointer's delta, a drag after a clamped one starts from where the frame IS, and both ends of the keyboard step move |
| 3 | the kernel's record | the kernel's box is the box the clamp settled on, and its cell grid is what the rendered client area divides into |
| 4 | the ring and the chrome | the four glass strips do not overlap and their rendered areas sum to `blurRingArea`, which is what makes M12's accounting a fact about the product |
| 5 | the stack | a real click on a buried window's sliver raises it, and the window under that same point afterwards is the one that came up |
| 6 | the resize | a desktop that shrinks pulls every frame back inside it AND tells the kernel; one that grows back returns each window to the box it asked for |
| 7 | the floor | a box under the minimum is floored on screen, and the kernel records the floor rather than the request |

| control | red | intact | what it is about |
| --- | --- | --- | --- |
| `no-clamp` | 11 | 27 | a frame can be dragged out of reach — and the MIN_W/MIN_H floor goes with it, because `clampBox` is where that floor lives |
| `stale-geom` | 7 | 31 | the host reports the box that was ASKED for, so the kernel's whole record is a geometry no frame ever had |
| `no-relayout` | 5 | 33 | a desktop that shrinks leaves its frames outside it |

**A control found a clause that could not fail, and that is the run worth keeping.**
`--negative stale-geom` came out **green** the first time: proof 3 read the kernel's box against the
page's `placed`, and with every window inside the desktop `box` and `placed` hold the same numbers —
so a host reporting the REQUESTED box reported an identical number and the clause about exactly that
could not move. The fixture is asked for a position far outside the desktop now and
`fixtureIsClamped` is part of the clause, so a future desktop large enough to hold that request
fails the proof instead of passing it vacuously. **Inversion could not have found this**: the clause
inverted and fired, because it was an assertion over two copies of one number.

---

## M14 — Aero Snap, the Superbar, jump lists, the tray and the desktop · done · 1 day · 3,870 lines
of shell, page and bench

The last row of the window half, and the one a reader sees: `src/wm/taskbar.mjs` is the Superbar,
its thumbnails, its jump lists, the start menu and the tray; `src/wm/icons.mjs` was eleven redrawn
icons; `src/bin/desktop.mjs` is the process behind the desktop and the menu. The ABI gained a show
state, a role and an item list. A further 3,400 lines are SHARED between this milestone and M13 and
counted in neither: the ABI's new integers and codec, the kernel's state machine, the frame's snap
and grips, the host's work area and the checks for all of it.

### Where the shell lives, and why that is a conclusion rather than a shortcut

`docs/research/09-hobbyist-os-actions.md` §4 records that a taskbar needs cross-process window
enumeration no ordinary client may have, and that SerenityOS answers it with a SECOND, separately
gated management endpoint. **This project needs no such endpoint, and the reason is specific to its
architecture**: the page already holds every window's frame — `win-create` built it, `win-stack`
ordered it, `win-title` named it — so a taskbar rendered by the page reads facts the page was
already told and adds no capability to anything. A taskbar as a PROCESS would need the endpoint.

And a process could not draw one anyway, which is the arithmetic half of the same decision: the
display list has no text op and no image op, and a `WEV_POINTER` is only delivered while a button is
down — so a process-drawn Superbar could have neither labels nor hover, and a rubber band is not
expressible as a stream of filled rectangles. Recorded as **D39** and constraint 275. (M15 added a
text op and M23 an image op; the conclusion is unchanged, because a shell needs hover, a menu that
outlives a button press, and a rubber band, and none of those is a drawing op.)

**What keeps it honest is `win_items`.** A window publishes rows, each flagged for where it appears
— `WITEM_DESKTOP | WITEM_MENU | WITEM_JUMP` — and activation comes back as `WEV_ITEM` carrying an
INDEX the kernel validates against the list it holds. So the desktop's icons and the start menu are
a process reading the filesystem. `--negative no-items` is the world where the kernel accepts those
rows and discards them, and it exists because **a page drawing a hard-coded list of programs would
look identical** without it.

**M12's own open item, closed by a run.** M12 recorded that nothing had yet driven a minimize
through the governor, so the claim that constraint 49's event list was covered rested on the shape
of the ABI rather than on a run. Proof 3 is that run: a minimized window's ring cost goes to zero —
`blurCost` charges nothing for a window with no frame on screen — and the governor's input drops by
exactly that window's ring, asserted as an equality rather than as a direction (274).

**Both edges of both thresholds, because they are two different measurements.** `PLAN.md` §5 names
three numbers: snap arms at 1 px of pointer-to-edge, releases at 20 px of drag-out, and 50 px of
side-move restores a top-maximized window. The two RELEASES are measured differently on purpose: a
snapped window releases on total distance, a maximized one on HORIZONTAL distance alone — its
caption is at the top of the work area, so a user reaching for it drags downward constantly and a
total-distance rule would un-maximize on every brush. Both edges of both are driven with a real
pointer: 19 px holds, 21 px releases, 49 px holds, 51 px releases. Constraint 273.

### The nine proofs, and what each control moved

| | proof | what it asserts |
| --- | --- | --- |
| 1 | snap | the ghost promises the box the window takes, a release at the edge snaps to the half, 19 px holds and 21 px releases, a drag to the top maximizes, 49 px holds and 51 px releases |
| 2 | the work area | the strip the shell reserved is the strip the bar occupies, a maximized frame stops at the bar, and the kernel records it |
| 3 | minimize | the frame leaves the screen, the window is charged no blurred area, the governor's input drops by exactly its ring, and its taskbar button stays |
| 4 | the Superbar | two windows of one program are one button, a real click raises the group, and a second click on the front group lists its windows |
| 5 | the jump list | the rows on screen are the rows a program published, plus the shell's own Close — and a real click on one reaches the program, which opens a window |
| 6 | the icons | the icons drawn are the rows the process published, the start menu is a listing of `/usr/bin`, and a real double-click starts the program a row names |
| 7 | every mouse action | a rubber band selects what it touches, a modifier-click adds to the selection, a drag moves an icon, and it stays there across a redraw |
| 8 | the tray | the clock advances, hovering Show desktop peeks and changes no state, a click minimizes everything while the desktop stays, and a second click puts it all back |
| 9 | the glass | the taskbar's own band reads as a spread ramp across a hard seam, where the bare backdrop reads as a step |

| control | red | intact | what it is about |
| --- | --- | --- | --- |
| `no-snap-hysteresis` | 4 | 47 | `PLAN.md`'s own: the release collapses onto the arm, so both HOLD clauses go and both releases still work |
| `no-workarea` | 6 | 45 | a maximized window covers the taskbar, and the kernel records the full height |
| `no-group` | 4 | 47 | one button per window, which is the pre-Windows-7 bar: the grouping goes and the window list with it |
| `no-items` | 13 | 38 | every published row is discarded, so the desktop, the menu and the jump list have nothing to show |

### What four runs found, and every one was a defect rather than a flaky check

1. **`TextDecoder` refuses a view onto a SharedArrayBuffer.** The first `win_items` carrying a label
   threw inside the kernel, `handle()` turned it into a PANIC, and every syscall after it answered
   -EIO — so the desktop process reported `win_items: EIO` and a `/usr/bin: ENOENT` from the same
   cascade. `readTitle` had always copied for this reason; the item path did not. The kernel copies
   the region once and `decodeWinItems` slices each label.
2. **Every gesture went to the wrong window.** The snap proof grabbed a caption at coordinates
   computed off the right window's rect — and another window was on top of that point, so the drag
   moved the terminal while the proof measured the window it meant to drag. Nothing failed loudly:
   the subject simply never moved. Gestures are hit-tested with `elementFromPoint` now and the hit
   test is part of the clause.
3. **The desktop has no taskbar button, so a jump list could not be opened on it.** It is the
surface the buttons sit on. `src/bin/winopen.mjs` publishes a jump list instead.
4. **On macOS a Ctrl-click IS the secondary click.** `modifiers: 2` arrived as a right button and
   opened a context menu instead of extending the selection. The gesture uses Meta.

A fifth was a race rather than a defect: the pointer is on a taskbar button when a right-click
lands, so the thumbnail timer was already running and replaced the jump list 120 ms later. A
deliberately opened menu cancels a pending hover now.

**And then the probe corrected a hypothesis it was written to confirm.**
`bench/m14-shell/input-probe.py` records every DOM event `Input.dispatchMouseEvent` really delivers.
It found that **a right press DOES deliver `contextmenu`** — the opposite of what was assumed from
`jumpOpens: 0` — and that the jump list's real defect was in the DRIVER, which sent a left button
for a gesture named `rightclick`. A left click on a taskbar button is a perfectly good gesture that
does something else, so nothing looked broken. **The measurement is what separated "the browser does
not deliver this" from "we never sent it"**, which is a distinction a harness cannot make by
reasoning (279). It also found that a pointer capture retargets `click` and `dblclick` to the
CAPTURING element.

### What looking at it found, which is now five milestones running

`bench/m14-shell/shell.py` boots the live desktop, types at the shell, snaps a window with a real
drag, opens a menu and photographs the result. Three things only a picture showed:

1. **The desktop had no icons in the picture** — and they were there the whole time, behind the
   terminal. The icon column is at the desktop's left edge, which is exactly where a fresh window
   opens. The harness parks the windows before the shot now, and the m14 check's own `clearTheIcons`
   does the same before its icon proofs.
2. **A jump list titled `term.mjs`, WITH a generic icon.** A program started from `/usr/bin` is
`term` and one the page spawned by URL is `/src/bin/term.mjs` — `src/kernel/providerfs.mjs` drops
the extension from a mount name on purpose, so the two spellings of one program reached the shell
differently and the icon table matched neither. `progName` strips the extension.
3. **A window's caption had no icon.** Windows 7 draws the program's icon at the left of every
   caption, and the bar draws the same one — which is why the table cannot live in the taskbar.
   `Win.setIconMarkup` is the frame's half, and the host fills it from the program the KERNEL named,
   because the page cannot learn what a pid is running.

A fourth was a gap rather than a defect: `term` published no jump list, so a right-click on the one
button a fresh desktop has said "This program published no tasks". It publishes "New terminal" now.

**And a second engine, which found nothing — but only after naming the cause.** Headless Firefox
rendered the shell, the frames, the caption icons, the Superbar and the tray **and showed no desktop
icons**, which is exactly the shape of the engine defects this rule exists for. A PNG is the only
channel, so the page's own printed log settled it:
`desktop: win 1, 26 rows published, 4 icons drawn` ruled out the process and the view;
`icon 1 92x77 at 16,156` ruled out the layout — and then named the cause, because the terminal
window was at `8,148` and 639 px wide. **The icons were behind it, in both engines**, and the first
two Chrome screenshots had the same thing wrong with them. So the finding is about the product:
**the live desktop opened its one window on top of its own icons.** It opens clear of the icon
column now.

### Eight critic findings, all verified and all real

**A restore point survived the return it paid for.** `setState` wrote `win.restore` on the way out
of a floating state and never cleared it, and the page applies whatever box the post carries — so:
maximize a window at (30,40), restore it, DRAG it to (500,300), minimize it, then click its taskbar
button. The post carried (30,40), the window teleported there, and because the page reports the box
it settled on, **the kernel then recorded the wrong place too**. The same line fired mid-drag:
`#undock` anchors the frame under the pointer and then asks for NORMAL, so the answering `win-show`
moved the window out from under the hand holding it. The box travels with the post that uses it now
and is cleared behind it.

**A minimized window that took the desktop role became permanently invisible.** `setRole` forced the
state to NORMAL and posted only `win-role` — but the page writes `Win.state` only from a `win-show`,
so the frame kept `hidden` set while the kernel believed the desktop was normal and at the bottom of
the stack. And `setState` refuses a desktop, so there was no way back. It was the exact state that
code's own comment claimed to be preventing.

**One long filename blanked the whole desktop.** `src/abi.mjs` says in as many words that the
publisher truncates — "a refusal would make a long filename unpublishable" — and
`src/bin/desktop.mjs` did not: a 65-byte name, or 45 files in the directory, made `encodeWinItems`
return null and EVERY row disappear, because the list is published whole. Worse, `rows` was replaced
before the publish was attempted, so a refused publish left the kernel holding the old list while
the process held the new one — and a `WEV_ITEM` index the kernel validated against the old list was
looked up in the new array and would have launched the wrong row. Labels are truncated with an
ellipsis, the list is capped and the cut is REPORTED, and the process's array is committed only once
`win_items` has accepted it.

**And five more, every one a thing a reader could reach.** `Taskbar.dispose` removed its elements
and left its watcher registered and its 40 px reserved, so a disposed shell kept rebuilding buttons
in a detached band while every maximized window was laid out against a strip reserved for nothing —
in the method whose docstring says it exists for that case. Giving the desktop role BACK buried the
window and left it with an icon view and no keyboard, so the role is one-way now, which is
`win_surface`'s own rule. The right snap edge armed over two pixels where the left and top arm over
one, in a function whose comment says the figure "is not a tolerance to be widened". A taskbar
group's key is the basename of ARGV[0] — a program's own string — and it was interpolated into a
`querySelector`, so a quote in an argv threw a SyntaxError inside a click handler. And `onLaunch`
was dead: read from the spec, stored, never called, and still described in the constructor's
docstring as how a start-menu row runs a program.

**Three of the eight became checks**, which is where a confirmed finding belongs:
`bench/m14-shell/probe.mjs` drives the restore point through maximize-restore-move-minimize-restore,
asserts the `win-show` a minimized window gets when it takes the role, and asserts the role is
refused in reverse. **And one more thing the fixing found:** two of the eight were applied by a
patch script whose `str.replace` matched nothing — a silent no-op — and the host probe caught it,
with the new clause for the role fix failing with `<no post>` against a kernel that had never been
changed. A patch that cannot fail is a patch nobody has checked.

### Three more the pictures asked for, after the critic

**The window menu, which is a mouse action a frame did not have.** A right-click on a caption shows
Restore / Minimize / Maximize / Close, and the rows are the same state asks the caption buttons make
— deliberately nothing more, because a menu that could do MORE than the buttons would be a second
authority on a window's state. A row that does not apply is drawn and DISABLED. The frame hands the
gesture UP rather than drawing it: the shell owns every menu (**D39**), so `Win.onMenu` reaches
`WinHost.useShell`'s shell or nothing happens — a page with frames and no taskbar gets no menu
rather than a broken one.

**The start menu has two columns, which is one list rendered a fourth time.** Windows 7's right
column is places, and the rows the desktop published for ITSELF are exactly that. `WITEM_*` being
FLAGS rather than an enum is what makes it free: the same row is a desktop icon, a start-menu
program, a jump-list command and now a place, so adding the rendering was adding a filter rather
than editing anything.

**And a screenshot caught the menu being unreadable.** Its fill is translucent, so the desktop's own
icon LABELS read straight through the rows — two legible texts on top of each other, which is
neither. Windows 7's menu is blurred glass, and blurring is what makes a translucent panel legible
at all: constraint 34's argument applied to a menu rather than to a frame. It is a filtered box the
blur governor does not account, like the taskbar, and bounded the same way — at most one popup
exists at a time.

### What the runs themselves did, including the two that were not about M14

Two anomalies came up while verifying this milestone, and both are hazards this repository already
names — recorded because a suite's own flakes are evidence about the suite. **The worker-startup
stall hit twice, on two different checks:** `m7` FAILED at 78 s where it takes 18, with empty event
evidence, and passes alone every time; and on a later run `m0` came out BROKEN in 0.65 s with
`kernel worker: undefined`, which is constraint 207 in its own words on a page that predates the
boot retry `www/pagekernel.mjs` added for exactly this. Neither is something M14 touched. **And one
control run came out BROKEN on a dropped CDP socket** — "connection closed mid-frame", after five
Chrome sessions had been started and killed back to back.

**Neither was treated as a pass.** A flake that is explained is still a run that did not measure
what it claimed, which is why both were re-run and why the figures above are from runs that
measured.

### What is not done

**The new surfaces' contrast is structural, NOT sampled.** M11 samples the caption's legibility out
of real pixels at both ends of a seam. M14 added three more places where text sits over an unknown
backdrop — a desktop icon's label over wallpaper, a taskbar button's label over glass, a popup row
over a dark sheet — and each carries the same halo the caption does, but nothing measures the
contrast ratio at those positions. The `PLAN.md` icons row asks for exactly that re-check.

**The shell's own blurred area is NOT governed.** The taskbar is one `aero-strip` and a popup is
another, and M12's controller accounts neither: the governor sums WINDOW rings. At 1,264×40 CSS px
the bar is about 202,000 device px at dpr 2 — a fifth of one window's ring — and a menu is at most
one more. Both are bounded and constant, which is why this is recorded rather than guarded.

**A text window's thumbnail is a reading, NOT a picture.** A surfaced window's preview is its own
canvas, drawn exactly. A text window is a DOM widget and there is no way to rasterise one from
script, so its preview is the last nine lines of its screen drawn small. Windows 7 gets a real DWM
thumbnail; this is the honest approximation and it is labelled as one in the code.

**Nothing is persisted.** A dragged icon keeps its cell for as long as the view lives, pinned
taskbar buttons do not exist, and the start menu has no recently-used list — all three need a place
to write preferences. **The desktop is NOT watched.** There is no inotify in this ABI, so the
desktop re-reads the filesystem when a reader asks and not when something changes underneath it.
**Minimize has no animation and Peek has no thumbnail of the desktop.** Both are opacity or
transform animations on a window wrapper, which is exactly what severs the blur chain for everything
inside it (`docs/designs/REVIEW-FINDINGS.md` §8). Peek is implemented as the strips and client areas
going to zero opacity, which leaves the frame's outline and does not touch the chain.

---

## Ordering corrections in the window half

Two from `docs/research/09-hobbyist-os-actions.md`, both reversing or tightening what `PLAN.md` §5
implies.

**M8 gates M12, not the other way round.** The blur governor cannot account what it did not
allocate. So the surface-ownership decision had to be made *before* the governor, because only
server-allocated surfaces give **accounting and revocation**, which constraint 49's admission
controller and constraint 17's cap both need. A transfer is also one-way and one-shot: the process
loses the object, so there is **no front/back pair and no cheap flip**. Haiku's server allocates
bitmap memory and maps it to the client; SerenityOS has the client allocate both stores and hand
over an fd with a monotonic serial. The two mature systems chose opposite sides, and this project's
terms favour server-allocated. Recorded as proposed **D17**, and settled by M8's measurement.

**M7 was missing two things the window fd had to express**, both cheaper before M9 and M10 were
built on top: the **destroy cascade**, since destroying a parent destroys its children so closing
one fd must be reported as closing *several* (SerenityOS's `destroy_window` returns the list of
ids); and
**cross-process ownership**, because a picker broker must be able to parent its dialog onto the
*requesting app's* window. Also: M9's `modal ∈ {none, window, app, system}` describes *scope*, where
SerenityOS's `WindowMode` describes *behaviour*. Those are different axes and an owned window needs
both. All three landed — see M7 and M9.

---

## The window half (option A) — M7 to M14

Full table with per-row proof and negative control in `PLAN.md` §5; the status table above is the
state. The window ABI is `win_*` rather than a `/dev/wm` device file — a file write cannot transfer
an `OffscreenCanvas`.

Two traps recorded there and worth repeating:
- **M11's glass check must sample across a high-contrast seam.** Over a flat backdrop
  `blur(flat) == flat` and the check passes with blur switched off (50).
- **M12's gate is 52 glass terminals, not 5 maximized windows.** Five maximized windows are 18.4 M
  device px, comfortably under the 58–63 M wall, so a gate sized at five passes by construction.
  `docs/CONSTRAINTS.md` constraint 49 records the correction.

---

## Option D — the teaching machine and learning mode

Not started. Rationale, the honesty policy and the coverage matrix are in `docs/LEARNING-MODE.md`.
The milestones carry the same contract as everything else: **a proof that can fail, and a negative
control that breaks the thing the proof is about.**

**Order is risk-first.** D0 re-measures the one figure option D rests on, against a real workload
rather than the 5-instruction loop that produced 455 MIPS.

---

## What readers found in the window half

Two rounds of reports from someone using the desktop, and what each turned out to be. They are the
reason `docs/PRACTICES.md` P12 exists.

### Round one: four complaints, three of which were not defects

**`www/m14.html` ran the PROOFS by default**, with the desktop behind `?live=1`. The proofs stage
their own fixture windows and then block in `gestureAsker` waiting for a driver — so a person who
opens the obvious URL gets windows nobody asked for, caption buttons that belong to a sequence
halfway through, and `Error: nothing performed the … gesture` sixty seconds later. Every symptom
reads as a broken desktop: *"I'm unable to open anything"* (on the live desktop a double-click on
Terminal opens a terminal — measured, two windows before, three after); *"the minimize button
doesn't work"* (state 0 → 1, the frame hidden, and the taskbar button puts it back, measured both
ways); and *"the white half of the screen"*, which is `#seam`, the hard black/white backdrop the
glass is sampled across, required by constraint 50 and hidden by `live()`.

So the default is the desktop now and `?proofs=1` is the harness's to ask for — and because the same
trap existed on six other pages, `gestureAsker` paints a banner after 2,500 ms naming the gesture it
is waiting for and the URL that gives the product. It is removed the moment anything drives it, so a
driven run never shows it. **Constraint 283.**

**The fourth complaint was five real defects**, constraints 284-286 plus two page-geometry fixes:
the hover thumbnails rendered OUTSIDE the glass, because `.shell-popup`'s `max-width: 320px` is
right for a menu row and wrong for a 208 px thumbnail (measured at 1320x900: cell 2 at x=434 in a
panel spanning 220..438), and the thumbnail itself read as a blank white rectangle, so a text
window's preview is drawn as a miniature window — recognisable rather than legible, which is what
Windows 7's is too (**285**); the snap ghost and the rubber band had no contrast on a light
backdrop, and both carry a dark ring outside the light one now, which is constraint 50's argument
applied to an edge (**286**); the live desktop stopped 190 px short of the window, because
`#desktop { height: 560px }` is the PROOFS' geometry and load-bearing for them, so live mode is a
flex column now (measured: 0 px of slack where there were 190); and **the icons did not snap to a
grid**, where `#cellAt` is the declared inverse of `#boxFor`, the arrangement holds a CELL and not a
pixel, and snapping is what makes stacking reachable — before it a dropped icon sat between cells
and never exactly on one. Measured: a drag of (173, 61) from (54, 507) landed on cell
(2, 4) = (180, 360), and held across a redraw (**284**).

### What the harness said about all this, including about itself

**`bench/m7-win/drive.py --live` opened no window.** The command `CLAUDE.md` advertised as "the
Windows 7 desktop, in a real Chrome, left open to type into" took `cdp.Browser()` at its default,
which is headless — then span for 300 s waiting for a terminal state a live page never reaches. It
also sent both server streams to DEVNULL, so a busy port arrived as a blank page with no message.
Every driver binds `serve.Server` in process on port 0 now and prints the URL. **Constraint 287.**

**A `const` COST 420 SECONDS.** Renaming the drop target collided with a binding fifty lines above
it, and `--only m14` reported it as BROKEN with `never became true within 420.0s` — correct and
honest, and a four-hundred-fold waste, because the page threw before it rendered and a harness can
only wait for a state that will never arrive. `scripts/check_pages.py` runs `node --check` over
every page's inline module in about a second, and `--prove-failure` injects a redeclaration into
every page and requires each to report it. **Constraint 288.**

**The registry refused the first declaration of the new control**, which is the gate earning its
keep. `--negative no-icon-grid` answered: *"m14 recorded 'and on the NEAREST cell to where it was
let go' and it HELD under this control, so whatever turned the check red is not the thing this
control is named for."* It holds for a reason worth keeping — a loose drop lands at EXACTLY the
pointer's pixel, so a half-cell bound is satisfied by zero. Re-declared, the control scores **3 red
and 54 intact**.
**And the clause it replaced was not about the grid at all**: "a drag moves an icon" asserted the
icon arrived at exactly `+160,+90`, which is a statement about the POINTER and true of a view with
no grid whatever. The delta is 173x61 against an 86x88 cell now, and the drop having been off-grid
in the first place is asserted separately — because if `want` happened to be a cell corner, "it
snapped" and "it did not move" are the same picture.

### Round two: "still, I'm unable to open anything"

**This is the sentence that came back after all of round one was fixed**, and it was right. **The
Chrome suite was green throughout** — 57 expectations over nine proofs, every gesture a real
pointer. Not one of them asks whether the things on the desktop LAUNCH; they drive snap thresholds,
grouping, modality and the blur governor on a page that stages its own fixtures. The question a
reader asks first was not in the registry at all.

**So Firefox was driven, which this repository said was impossible.** `bench/m7-win/firefox.py`
opens with "Mozilla removed CDP, so there is no driver", and `CLAUDE.md` made a second engine a
condition of reporting a milestone done while offering only a screenshot to do it with. That is true
of CDP and false of the browser: **Firefox 156 speaks WebDriver BiDi**, and `input.performActions`
delivers events carrying `isTrusted === true`. `scripts/bidi.py` is the driver and its self-test is
the evidence. The endpoint is `--remote-debugging-port`, the path is `/session` rather than `/`, and
the handshake must carry no `Origin` header — three facts that each cost a confusing failure.
**Constraint 292.**

Three defects fell out within minutes of having it:

- **A window opened on the icon column and the desktop stopped working.** `term` created its window
  with no x or y, which is 0,0, and the icons occupy x 8..94 — `elementFromPoint` on each icon's own
  click point reported **4 of 4 icons answering `window:Terminal`**. Open one thing and every
  subsequent double-click hits the window instead. That is the whole of "I'm unable to open
  anything", and a bounding-box overlap test would have been a guess where the hit test is the
  answer. `WIN_ORIGIN_X` is the one definition of a corner clear of the column. **Constraint 289.**
- **Twenty of twenty-six start-menu rows did nothing, CORRECTLY.** Most of `/usr/bin` writes to
  stdout and owns no window, and the menu lists every program in the directory on purpose. The
  default is inverted now: a program not in `OPENS_OWN_WINDOW` runs inside a terminal, which is what
  Windows 7 does with a console program. `term --run` writes the command to the pty master after the
  first output — the input side, so the line discipline echoes it and the reader is left at a live
  prompt. **Constraint 290.**
- **And a second window landed exactly on the first.** Programs name constants, so two `files`
  windows shared a pixel and the second was indistinguishable from a launch that never happened.
  `WinMgr.#cascade` steps an exact corner collision down-right; a mere overlap is left alone,
  because overlapping is what windows do. Measured after the fix: 160,48 / 184,72 / 208,96 /
  232,120.
  **Constraint 291.**

**The new gate.** `bench/m14-shell/firefox-drive.py` asks the reader's own question and nothing
else: every icon opens a window, the icons are still reachable after a launch, a console row opens a
terminal that RAN the command, and no two windows share a corner. `--prove-failure` parks a window
on the icon column, and in that world the gate reports **every double-click opening nothing, four
times over**, which is the reader's report reproduced on demand. Two of the eight host checks failed
when first written, both because `setState` and `setRole` take a Window and not an id — so the
harness caught its own author before it scored anything.

**What this cost, stated plainly.** Three rounds of "it works in Chrome" against a reader who could
not open a folder. The lesson is not that Firefox differs — **it did not**: every one of these three
defects is present in Chrome too, and the Chrome suite would have found none of them, because no
registered check launches anything from the desktop. A second engine was the accident that made
someone look.

### One thing found and NOT changed, with the reason

**Restoring a window that was snapped by a drag puts it where the drag ended, NOT where it
started.** Measured: a window at `{x: 594, y: 40}` dragged to the left edge snaps to `{x: 0, y: 0,
w: 660, h: 649}`, and a caption restore returns it to `{x: -9, y: 185}` — the box the drag left it
in, nine pixels off the left edge, because `setState` takes the restore point on the way out of a
floating state and by then the drag's own `pointerup` has already recorded the new box.

It is arguably right: dragging a window OUT of a snap in Windows 7 puts it under the cursor, and
this is the same box. What Windows 7 does for a caption-button restore of a drag-snapped window is
**not something this note can state** — nobody here has measured it — so it is recorded as an open
question rather than fixed in either direction. It is also the machinery the critic's worst finding
was about, so moving when the point is taken needs its own proof and its own control, not a nudge.

---

## M15 — the shell's own programs · done · 1 day

**What asked for it.** Four things from someone using the desktop rather than reading the plan: more
core Linux in the terminal, a file system view that is "not correct", a task manager, and "when
hovering over an app on the task bar, I am unable to go scroll up to focus on a specific process".
None of the four is in `PLAN.md`; all four are what a working desktop makes askable.

**Twelve programs**: `mkdir -p`, `rmdir`, `rm -rf`, `cp -r`, `mv`, `touch`, `pwd`, `stat`, `df`,
`tail`, `sort`, `uniq`. Every one is a program over the path group `src/abi.mjs` has had since M3,
so
**nothing below the ABI changed to add them** — what was missing was the programs and their rows in
`USR_ENTRIES`. Two cannot do what their name promises and say so in their own files: `touch` cannot
set a timestamp, because this ABI has no `utimes`, and `pwd` reads `/proc/<pid>/cwd` because there
is no `getcwd` — which makes it a check on whether the cwd crossed `spawn` as well as a convenience.

`bench/m14-shell/coreutils.py` runs **38 cases at a real prompt**, through a pty and a real shell,
and every case carries its own negative half: `mkdir` is checked by `ls` seeing the directory AND by
`mkdir` on the same name failing; `rm -r` by the tree going AND by `rmdir` having refused it first.
Three of the 38 failed on the first run and all three were the TEST's expectations — this system
prints the errno by name where the assertions wanted prose.

### "The file system view is not correct" — it was coloured stripes

`src/bin/files.mjs` drew a 22 px rectangle per entry, coloured by format, with no name on it. That
was not a styling choice: **the display list had no text op**, so a file manager could draw a row
and not what the row WAS. A GUI whose windows cannot render a string cannot have a list in it, and a
task manager was unwritable for the same reason — which is why one ask unblocked the other.

`DL_TEXT` plus `DL_TEXT_DATA` is the answer and it is additive: a header declares the run and
continuation records carry its bytes, 24 per record, so the batch is still a whole number of
fixed-size ops and the kernel still counts records without interpreting them. **Constraint 293.**
The rejected candidates: a string table appended to the batch changes the call's payload shape,
which the kernel counts in records; a kernel-side intern table is new calls, new state and a
lifetime to get wrong.

**`CLAUDE.md` said "a display list has no text op" for four milestones, and the argument it was
load-bearing in survives.** D39 says the shell is page-side because a process could not draw one; a
shell needs hover, a menu that outlives a button press, and a rubber band, and none of those is a
drawing op. What the text op bought is a process that can draw a LIST.

Then the file manager showed two more defects the moment it was legible, both visible in one
screenshot: every row's type read `fmt?0` — `fmtName(0)`, which is every program in `/usr/bin` — and
32 rows made a 736 px surface, a window taller than the work area with its last rows under the
taskbar and **no wheel event to scroll with**. The type column reads DIR / a format name / PROG / a
dash now, at one `lstat` per row, and the height is capped with the remainder stated.
**Constraint 294** (amended by M17, which replaced the cap with a scroll).

### A task manager with no CPU column, and why that is the honest version

Windows 7's has one. **This system has no scheduler**: a process is a Worker, the browser decides
when it runs, and nothing here is told how long it ran for. A "% CPU" column would be a number
invented in `src/bin/top.mjs`, and a plausible invented number is worse than an absent one — the
same argument M11 used for drawing a caption button DISABLED rather than live.

So the columns are what the kernel measures, under names that say what they are. `Slot.serviceMs` is
the time the KERNEL spent servicing a process's syscalls, attributed at the three dispatch sites;
`readBytes` and `writeBytes` are counted in `finish`, the one funnel every answered call passes
through — so a new read-shaped call cannot forget to account itself, and a negative return is an
errno rather than a count. All three are published in `/proc/<pid>/status`, and the window carries
the caveat on its own face: "KRNLms is kernel time servicing syscalls, not CPU". **It is a userland
client of `/proc` with no privilege** — the same files `ps` reads. A task manager needing a
capability would be evidence the boundary leaks.

### The hover flyout was taking itself away mid-gesture

There is nothing to scroll. The thumbnail panel sits `TASKBAR_H + 6` px above the bar, and
`pointerleave` on the button closed it at once — so the pixels between the button and the panel are
over neither element, and the panel closed in that gap every time the pointer crossed it. The close
is scheduled now and entering either half cancels it, which is what Windows 7 does with the same
flyout. **Constraint 295.** `bench/m14-shell/firefox-hover.py` performs the crossing and then clicks
a thumbnail; `--prove-failure` restores the instant close and reports the panel GONE after the
crossing. **And the control had to be armed AFTER the spawn**: `Taskbar.sync` rebuilds the button
band when a window appears, so the first version attached listeners to elements that no longer
existed and broke nothing. The gate said so rather than passing.

### One bug the M16 audit found in this milestone's own code

**`top` tested the pointer flag against the Y coordinate.** `src/bin/top.mjs` read
`ev.b & WPTR_DOWN`, and `ev.b` is the pointer's y — DOWN/UP/MOVE travel in `mods`, which
`src/bin/files.mjs` and `src/bin/paint.mjs` both get right; this was the one copy that did not. The
effect was periodic in y: bit 0x10 of the row's own centre, so clicking a row worked in alternating
16-pixel bands and the rows between them were dead.

**It shipped because the gate clicked no row.** `bench/m14-shell/top.py` asserted the table was
drawn, that the rows were `/proc`'s, and that kernel time rose — and never pressed one. It clicks
five rows now and asserts the selection followed, read out of the PIXELS the program drew rather
than out of a state channel it does not have. Five heights and not one, because the failure was
periodic: at the old code the y values 49, 85 and 121 pass and 67 and 103 do not, so a one-row check
passed or failed by luck.

**Two second copies retired.** `src/bin/files.mjs`'s row geometry was restated in `www/m10.html` and
`bench/m10-data/shell.py`, and `CLAUDE.md` listed both with the consequence spelled out — "a drift
there arrives as the wrong file being dragged". This milestone moved the rows, which is that drift
arriving, so both read `FILES_METRICS` now. The bench script's stated excuse was that it is outside
the process and cannot import the module; that was true of the PROCESS and false of the page it
drives.

### What is not done

**There is no per-process memory figure**, and the task manager has no column pretending otherwise.
`performance.measureUserAgentSpecificMemory` is per-AGENT, so it reports one number for every Worker
together — attributed to whichever process asked, which is worse than nothing.

**The kernel's refusal of a malformed text run is wired but NOT driven.** `textOfOps` returning null
for a lone header and for a truncated run is asserted in `src/abi.mjs`'s selfTest, and `win_draw`
uses that same function to answer -EINVAL — so the DECISION is checked and the three lines of WIRING
are not. Driving it needs a process that sends a deliberately malformed batch, and no program here
has a reason to. The renderer's half IS measured: 66 text runs drawn with 0 unknown ops, read out of
the canvas in Firefox.

**The coreutils are NOT POSIX-complete.** `cp` has no `-p`, `sort` has no `-k`, `rm` has no `-i`,
and there is no `find`, `ln`, `cut`, `tr`, `tee`, `basename`, `dirname`, `date` or `env`. The twelve
here are the ones a reader hit in the first minute; the gap is a list and not a design problem.

---

## M15a — the registration debt, and the rule that stops it recurring · done · 0.25 days

M15 shipped with **zero registered checks and no floor** — `grep -ci m15 scripts/check.py` was 0 and
`scripts/check_floors.json` had no `m15` key, over about a thousand lines of `src/bin/`. Nothing in
`audit()` demanded that a milestone HAVE a check, which is how it happened, so this row is the check
and the rule in the same change. The rule is the part that matters: a registration without it does
not prevent the next recurrence.

**Rule 16 reads this file's own status table.** `audit()` parses it through `milestones_in_text` — a
parser and not a list, because a list beside the document is the second copy the rule exists to
catch — and requires that every milestone in it either be claimed by a registered check's
`milestone=` or carry a written reason in `MILESTONE_EXEMPT`. It is read the way `no_invert_reason`
already is: **a silent exemption is how a milestone disarms the gate.** The rule holds in **both**
directions — an exemption for a row this file does not carry, or for a milestone that now has a
check, is also refused, so a reason cannot outlive the thing it excuses.

**The control is a committed fixture, not a source edit.** `audit(checks, milestones)` takes both as
**arguments**, and that is the whole design. `--negative milestone-unchecked` runs it over
`MILESTONE_FIXTURE_TABLE`, a committed markdown table carrying one row — `M99` — that no check
claims, and the run must raise `RegistryError`. "Delete a registration and watch the rule fire" is a
source edit nobody re-runs and a rule that certifies itself; this one is re-runnable and scored
through the same `score()` as every other control. The fixture goes through the real parser, so the
thing that reads the tracker is exercised too. It starts no browser: the subject is this file.

**What `check_m15` asserts.** The twelve core utilities at a **real prompt** —
`bench/m14-shell/coreutils.py`'s cases, typed as real keys into the terminal widget on the live
desktop and scored on what the shell printed, grouped one group per expectation so a failure names
the PROGRAM. Plus the hover flyout's grace period (295): a real pointer on a taskbar button, the
panel it opens, and the crossing of the `TASKBAR_H + 6` px gap where the pointer is over neither
element.

**The text op is not asserted here and that is deliberate.** M15's `DL_TEXT` is a display list, and
the registered reading of one is `check_m16`'s row clause, where the page captures the batch the
kernel announced and decodes it with `textOfOps`. A second reading here would be one fact with two
renderers.

| control | red | intact | what it is about |
| --- | --- | --- | --- |
| `no-hover-grace` | 2 | 22 | `pointerleave` on the button closes the panel at once, so it closes in the gap — the reader's "unable to scroll up to focus on a specific process". The twelve coreutils must hold, which is what makes this control about the flyout |
| `milestone-unchecked` | — | — | rule 16 over a fixture whose milestone list carries a row no check claims. No check runs; the refusal IS the result |

### What is not done

**The hover control is applied by the check, NOT by the page.** `www/m14.html` is M14's file and
carries no `no_hover_grace` switch, so `check_m15` installs the instant-close listener through the
page's own published `M14.shell` handle. It is re-runnable and it reports how many buttons it
rewired, so a control that rewired nothing cannot read as a pass; what it is not is a switch the
product owns.

**`check_m15` is one of the slowest checks in the suite.** Thirteen groups of commands at a real
prompt, each waiting for the prompt to come back rather than for a timer. That is the price of
asserting the thing M15 actually shipped; a faster version would be asserting something else.

---

## M16 — the client box IS the surface, in device pixels · done · 0.5 days

A window's surface is the client CONTENT box in **device pixels**, the ratio rides the `WEV_CLIENT`
record because a process has no other route to it, and `/proc/<pid>/win/<winid>` publishes
`surface:`, `client:` and `dpr:` so the geometry is readable in the unit it was granted in. The
wall-clock figure is for a session in which the ABI, the kernel, the page, the libos helper and the
five programs were written in parallel, so it is not comparable to the single-developer rows above.

### The probe came first, and it answered three unretired assumptions

`bench/m16-resize/probe.py`, before a line of the check was written. All three assumptions were
about the harness rather than the product:

| assumption | measured |
| --- | --- |
| a resize grip can be driven at all | **yes.** `Input.dispatchMouseEvent` reaches `#startResize`, the pointer capture on the grip did not refuse (both ratios), and the frame grew mid-gesture. Nothing in this project had ever driven a grip |
| the suite can be driven at a chosen device-pixel ratio | **yes**, through `Emulation.setDeviceMetricsOverride`, which survives the navigate. `devicePixelRatio` reads back as 1 and as 2, and a canvas's backing store and a frame's layout both follow |
| CDP `mouseWheel` reaches a `wheel` listener on a canvas | **yes**, 3 of 3 delivered, `isTrusted` true. That is **M17's** first question answered for free |

**And it re-derived the PRD's table at both ratios**, which that table was owed:
`docs/PRD-SHELL.md` §1's figures were taken at dpr 1 on a dpr-2 machine. Measured over every
surfaced window, the store a program asks for is **2.00× its client box in CSS px at dpr 2 and 1.00×
at dpr 1** — so the pre-M16 surface was half the size it needed in each axis on a dpr-2 display and
exactly right on a dpr-1 one. A table taken at dpr 1 could not show this defect at all, which is the
same shape as constraint 264's two previous instances.

**The probe's first run reported the grip as NOT drivable, and it was wrong — about its own
staging.** The terminal's window was sitting over the file manager's bottom-right corner, so the
press landed on another frame. `document.elementFromPoint` at the grip's own centre is part of the
probe now and the subject is raised first. A grip under another window is a grip a hand cannot use
either, which is why that reading is kept rather than worked around.

### Seven proofs, at four frame sizes, at two ratios

`www/m16.html` is the desktop at its bare URL and the harness at `?proofs=1` (283). Nineteen real
gestures per load, and the check loads it **once per device-pixel ratio** — no registered size
clause in this project had ever run at more than one.

| | proof | what it asserts |
| --- | --- | --- |
| 1 | the extent | every surfaced window's canvas fills its client content box to within **1 CSS px**, at four frame sizes including both extremes, and nothing is clipped |
| 2 | the unit | `files`'s store CHANGED and equals the content box × dpr, and the kernel's `client:` agrees. Measured at dpr 2: 1233×505 CSS → 2466×1010 device, 208×84 → 416×168, 633×349 → 1266×698, 953×179 → 1906×358 |
| 3 | the content | the row count the program DREW grew from **1 row at 84 CSS px tall to 20 at 505**, read back through `textOfOps`, with the remainder still stated |
| 4 | the pixels | `img`'s drawn extent differs at two client sizes — **480 px then 720** — read off the `DL_BLIT` op the page TAPPED and the canvas pixels under it, **not** off a count of rectangles: the program blits now, one op per `stripPlan` strip (480 is 1 strip, 720 is 2), so the clause asserts one blit per strip, the strips landing in destination order, and the picture's edges where the model puts them. A resize is several BATCHES, so the page accumulates blit ops across them rather than reading the last batch — doing the latter put a two-strip picture's origin at y 368 against a model's 4 |
| 5 | `/proc`, mid-drag | `grep` over `/proc/1/win/1` finds `client:\t2462x1006` and `dpr:\t2` **while the button is still down**, and the pointer is then released OUTSIDE the frame — the case where `setPointerCapture` throws and the frame's own `pointerup` never runs (175) |
| 6 | the browser's menu | a real right-click inside a surface is `defaultPrevented` and counted by the host; one on the bare page is NOT, which is what makes the first clause about this listener |
| 7 | the selection | a press selects the row a reader pointed at, at five heights and five rows, read out of the band the program DREW and the pixel under it |

**The three bugs are three clauses, and merging any two would hide one.** Equal geometry over a
frozen backing store is caught only by the row-count clause. Equal geometry at the wrong ratio is
caught only by the device-pixel clause. A canvas that is not its client area is the renderer's half,
caught only by the extent clause.

| control | red | intact | what it is about |
| --- | --- | --- | --- |
| `no-surface-fill` | 6 | 36 | the canvas loses its own CSS box, at both ratios. The unit, the row count, the pixel extent, `/proc`, the menu and the selection all hold — the surface still follows the frame, and what goes is the box it is presented in |
| `frozen-surface` | 10 | 32 | `files` and `img` ignore `WEV_CLIENT` through their own `--no-resurface` flag: the pre-M16 programs exactly. The extent holds, because the fill is the renderer's |
| `css-px-surface` | 2 | 40 | the unit error: one clause red at dpr 2 and the whole page green at dpr 1 |
| `ev-b-pointer` | 3 | 39 | `top` reads the pointer's Y as a flag word again. At dpr 2 four of the five presses have bit 4 clear and are dropped; at dpr 1 two of five are |

### Two controls could not break the thing they were named for, and both were found by running them

**`no-surface-fill` HELD the clause it is about.** A canvas is a REPLACED element: with no CSS box
of its own it takes the container's cross size and its own aspect ratio gives the width — so when
the backing store IS the client box, those two agree and a canvas with no `width` lands exactly on
the client box anyway. The page stages `paint -w 900 -h 120` now, whose store is both the wrong
SHAPE (7.5 against a client area's ~1.9) and wider than its client area, and the control moves 1 of
4 windows by **1,142 CSS px** with `scrollWidth` 1,530 against a `clientWidth` of 388. Without that
fixture window this control verified nothing, and `--prove-failure` could not have said so.

**The selection proof's five heights were one case run five times.** A row's surface y is
`rowMid(i) * scale` and does not depend on the window's height at all, so the first version pressed
row 3 at surface y 206 five times over. The row index is what sweeps the bit the old code read: at
dpr 2 the five presses land on 98, 134, 170, 206 and 242, four with bit 4 clear and one with it set,
and a clause asserts that the sweep contains both — five presses whose y all had the bit SET would
have passed against the program that was fixed.

### What is not done

**`report-on-release` is NOT registered.** `PLAN.md` §2 names it as M16's fourth control — the
release-only `win-geom` restored, so the mid-drag clause fails alone — and `src/wm/winhost.mjs`'s
`setHostControls` has no switch for it. The mid-drag clause is asserted and passes; what is missing
is the world where it fails, so **proof 5 rests on inversion alone** and that is weaker than every
other clause here.

**The dpr axis is emulated, NOT launched.** `--force-device-scale-factor` is a browser launch flag
and would mean a second Chrome per ratio. `Emulation.setDeviceMetricsOverride` is in-process and is
read back: the first clause of each pass asserts the page rendered at the ratio the pass asked for,
so an override that silently failed cannot report a dpr-2 figure under a dpr-2 label (264). The
ratio is handed back to `VIEWPORT_SCALE` in a `finally`, because the page session is shared.

**`www/m10.html` AND `bench/m10-data/shell.py` MAY now read the wrong pixel.** Both compute
`img`'s drawn scale as `floor(canvas.width / 16)` and use that x origin on BOTH axes, which is
correct only while the surface is square — exactly what this row ends. The fix is to import the
`drawnBox` `src/bin/img.mjs` now exports; it is owed rather than done, and `check_m10` is where
it will show.

---

## M17 — the wheel, the clip, and a list that scrolls · done

A surfaced window receives `WEV_WHEEL`, a display list can bound what a row may paint with
`DL_CLIP`, and `files` and `top` scroll instead of capping — so **constraint 294 is amended in the
same change**, which is the deliverable this row owed beyond code. The wall-clock figure is not
recorded: this row was written as ten parallel slices in one session.

### The probe came first again, and it moved two numbers out of reach of a guess

| question | measured |
| --- | --- |
| what UNIT is a dispatched delta in | **device px.** Four deltas at three ratios: the device-px hypothesis (`delivered == dispatched / dpr`) fits **12 of 12** samples, the CSS-px hypothesis **4 of 12** — the four at dpr 1, where the two predictions are one number. At dpr 1.5 the delivered values are non-integer (40 → 26.667), which rules out a clamp. Constraint 297 |
| does the TRANSPORT coalesce a burst | **no.** Twelve dispatched arrive as twelve, at dpr 1, 1.5 and 2 alike. That is the permission the `queued: 1 / coalesced: 299` clause needs — the arithmetic only credits the kernel if 300 events reached the page. Constraint 298 |

**And then the proof qualified 298 itself, which is the measurement this row is most likely to be
re-read for.** 12 dispatched arrive as 12; **300 unpaced do not.** A non-passive `wheel` listener
makes the compositor hand each event to the main thread and WAIT for the ack, and unacked events are
coalesced before script sees them — so an unpaced 300-notch stream into the window held by
`files --no-drain` arrived as **75 records**, and the same 300 into a DRAINING window arrived as
285-300 because the repaints pace it. The transport's coalescing is worst exactly where this proof
needs it least: 75 records would have credited the compositor's merge to the kernel's governor and
left `no-wheel-coalesce` unable to lap a 256-record ring at all. `WHEEL_GAP_MS` is 10 ms because at
10 ms 300 of 300 arrive, and `the page routed every notch` is the expectation that refuses the run
rather than reporting a green proof over a number the kernel did not earn.

**297 is why no clause here asserts against a dispatched number.** `wheelAndRepaint` dispatches
`cssPx * dpr` and returns `host.lastWheel` — the host's own record of the record it POSTED — and the
magnitude clause reads that. A constant delta against a constant offset is right at dpr 1 and wrong
by the ratio everywhere else with every expectation green, which is constraint 264's failure for the
third time.

### Three driven proofs, and 57 clauses under node

`check_m17` records **one expectation per clause and not one per proof**, because `no-clip` names a
single clause: a check that recorded "proof 2 passed" could not tell a control that broke the header
pixel from one that broke the clamp.

| | proof | what it asserts |
| --- | --- | --- |
| 1 | the clip, as a display list | `files` sends exactly ONE `DL_CLIP` and no reset; `top` sends a setter and then a `DLC_RESET` before its footer; and the renderer COUNTED them, read back as `surface.clips` / `surface.clipResets`. Two shapes, because a batch with one viewport and a batch with two are different arithmetic |
| 2 | the list scrolls, the header survives it, and it clamps | a 40-entry directory in `/tmp/m17` built by two ordinary programs, in a frame placed at 460×260. Five stages of real `wheel` events: down 3 × 60 CSS px, then single-CSS-px nudges until a row OVERHANGS the header, then 20 notches past the end, 30 past the top, then 3 × 60 again — and the offset lands within **1 CSS px** of 180. The top row changed, both clamps counted, and the header pixel reads the batch's own `DL_CLEAR` colour where the overhanging fill asked for a different one |
| 3 | coalescing, over a queue nobody is draining | 300 notches — more than `WIN_EVENT_CAP`'s 256 — into `files --no-drain 28000`, which holds its event loop after the window is painted and before the first `win_read`. `queued` rose by **1**, `coalesced` by **299**, `dropped` by **0**, `grep` over `/proc/<pid>/win/<winid>` publishes the same three numbers, the program drained ONE summed record, and the offset it reached equals the FULL summed delta |

**The header clause is two readings and not one.** `want` is the batch's own `DL_CLEAR` colour and
`wouldBe` is what the overhanging fill asked for; they MUST differ, or a row painted in the paper
colour satisfies the clause. Every coordinate and every colour comes out of the batch — a sample
point modelled from `FILES_METRICS` would be the page re-deriving the program's layout.

**`node bench/m17-wheel/probe.mjs` is 57 clauses in seconds, and six are about one line.** The
question "does a clip left set by batch N make batch N+1 draw nothing?" is a window gone blank on
its next repaint with no error anywhere. The answer is that `replay` resets the clip at the top of
every batch, and the probe is what proves the reset exists: batch two repaints what batch one
clipped away, the pixel is the colour batch two asked for, with the reset removed batch two draws
NOTHING there, and exactly one baseline `save()` is outstanding between batches.

| control | world | state |
| --- | --- | --- |
| `no-clip` | the op is COUNTED and not applied, so a scrolled row paints over the header. The header clause fails; the clamp clauses hold | wired. ONE definition — `src/bin/files.mjs` deliberately ships no flag that drops the op |
| `raw-wheel` | the browser's delta posted with the surface scale dropped — M16's unit defect in the one place M17 could repeat it. Only the deltas lose the scale; the aim point is converted either way, so the magnitude clauses move and the aim and both clamps MUST hold | wired |
| `no-wheel-coalesce` | append a notch instead of summing it into the tail. MEASURED: `queued` 3 → 303, `coalesced` 0, `dropped` 47, `pending` 256 | wired, **6 red / 29 intact**. The page ASKS and then measures whether the world it asked for arrived, so an unarmed kernel refuses rather than reporting green proofs over itself |
| `unclamped-scroll` | accept an offset past the END of the list, through `files`' own declared flag. The TOP clamp stays | wired, **3 red / 32 intact**. It arrives on ARGV and not in a boot cfg, because the clamp is the PROGRAM's |

**Both worlds were declared-and-unbuilt first, and the page said so rather than running green.**
Each control reported UNMEASURABLE with the address of what it would take. Both are closed now, and
the page's own measurement of whether it got the world it asked for is still armed: an unarmed
kernel or an ignored flag throws with an address instead of reporting the shipped code as evidence
for itself.

**Two predictions in the plan were wrong, and the measurement corrects them.** The full-delta clause
does not fail under `no-wheel-coalesce` and cannot: `account.dyTotal` is summed inside `scrollBy`,
so it totals the deltas the program RECEIVED and survives any number of records the kernel
discarded. Dropping is caught by `every notch reached the program`, which compares against what the
PAGE sent. And removing BOTH clamp edges costs a clause the control is not about: the magnitude
clause is established by scrolling back to the top, and a list with no top cannot get there.
`Expect(failed=..)` refused the wider world — the registry caught it, not a reading of the diff.

**The forged-event guard landed here.** `WinMgr.feed` refuses `WEV_STATE`, `WEV_ITEM` and
`WEV_CLIENT` from the page's input port and counts `forgedKernelEvents`: those are facts the kernel
establishes, and a page-posted `WEV_CLIENT` would tell a program its content box is a size it is
not. **`WEV_WHEEL` is deliberately NOT on that list** — a wheel is a browser event and the page is
its only honest source. What the kernel owns there is `WWHEEL_COALESCED`, which `feed` MASKS off any
wheel it accepts; a page that could set it would tell a program twenty notches arrived as one.

### What is not done

**M17 ships no `controls.py` beside its probe.** The probe names stable clause addresses for one,
and the mutation it would score is already measured: subject `src/wm/surface.mjs`, needle the
`this.#resetClip()` call immediately after `this.batches += 1` in `replay` — not the second
occurrence, inside the `DLC_RESET` branch — moving the six clip-reset clauses and nothing else.

**It runs at one ratio, where M16 ran at two.** `check_m17` asserts the ratio it rendered at as a
clause of its own, because `raw-wheel` drops a scale factor and is arithmetically NOTHING at dpr 1,
so a run whose viewport silently came up at ratio 1 would report that control as moving no clause.
The clause closes the silent case; what is not done is the second pass.

**No scrollbar, and that is constraint 294's surviving half.** A thumb is dragged, and
press-then-move in a `files` row already begins a data-object drag whose session belongs to the
kernel (243). A wheel is aimed and carries no session, which is why it is the gesture that landed
first.

---

## M17a — one landing desktop, one staging definition · done · 0.5 days

**A consolidation, not a feature.** It adds no syscall, no constraint and no pixel a milestone page
could not already show. What it removes is a second copy, and the ask it answers is a user's
sentence: *"we should have a singular landing page that is the actual desktop view, and it is always
up to date with the latest features. instead of having to load specific milestones."*

**What it closed.** `www/index.html` was a 132-line capability preflight and `www/m14.html` was the
desktop, so the obvious URL was not the product — which inverts constraint 283 at the top level of
the project. The deeper defect was underneath it: `bootHost()` and `live()` in `www/m14.html` were
the definition of staging a desktop, and every other page carried its own copy. "Up to date with the
latest features" was therefore a promise kept by hand, and the failure mode of a hand-kept promise
is silent: a program that landed in one page's copy was simply absent from the rest, and nothing
said so.

`www/shell.mjs` is the one definition now, page-side beside `www/pagekernel.mjs`: `PROGRAMS` and
`DESKTOP_HELP` as frozen data a milestone adds a row or a line to, `stageDesktop` as the order a
desktop is assembled in, and `requireIsolation`/`isolationFailure` as the abort gate the proof pages
still paste by hand. It re-exports `gestureAsker`, `spawnProgram`, `until` and `sleep` from
`pagekernel.mjs` rather than redefining them — a second `gestureAsker` is a second banner and a
second handshake for `scripts/check.py` to agree with by hand. It also enforces one ordering rule no
copy could: `term` spawns `sh` by syscall, so a program declaring `spawnsChildren` MUST be last in
`programs`.

`www/index.html` is the preflight AND the desktop. Not a redirect to `m14.html`: a redirect leaves
two pages claiming to be the product, and the preflight's refusal path has to stay reachable at the
obvious URL. It publishes `globalThis.INDEX` from a classic pre-module script, so a module parse
error still publishes a state a driver can read.

**The proof** is `--only landing`, on `/www/index.html` with **no query string**.
**Three of the clauses are DERIVED, which is what makes "always up to date" structural rather than
remembered** — each reads a set out of the thing that moves when a feature lands:

| Clause | Derived from |
|---|---|
| the mount table carries every mount the kernel adds | `mounts.add("<path>"` in `src/kernel/kernel.mjs` |
| the start menu lists every program /usr carries | `name: "bin/<prog>"` in `USR_ENTRIES`, `src/kernel/providerfs.mjs` |
| every program that draws its own window has a row of its own | `OPENS_OWN_WINDOW` and `HIDDEN_FROM_MENU` in `src/bin/desktop.mjs` |

A fourth clicks each launchable row for real and asserts a window of its own came up. Two more are
constraint 283 from the product side: the page asked for no gesture, and **no query parameter can
select a mode** — asserted as the ABSENCE of `URLSearchParams`, `location.search` and `searchParams`
from every `<script>` in `www/index.html`. Every proof page carries one; the product must carry
none, so adding a query-string read here turns that clause red by design. **Changing the SHAPE of
any derivation point needs the parser repointed; changing its CONTENTS needs nothing.**

**The negative control.** `--negative launcher-stale` — re-runnable, and it edits no source file. It
copies the repository to a tmpdir (`repo_fixture`, new here) and adds `top` to `HIDDEN_FROM_MENU`
in the SERVED copy of `src/bin/desktop.mjs`, so a program that is in `/usr/bin` and in
`OPENS_OWN_WINDOW` has no row in the start menu. It takes a served-bytes fixture rather than a query
parameter because the product reads no control parameter, and giving it one would be giving it a
proof mode. Measured: 3 red and 14 intact, the three being the derived clauses. **A check carrying a
hand-written program list comes out GREEN under this control**, because the list and the menu are
wrong together. Its needle is the verbatim `new Set([NAME]);` and the fixture requires exactly one
occurrence and refuses the run otherwise — so an edit that reflows that line breaks the control
loudly rather than silently.

**Firefox, with real trusted input.** `bench/shell-landing/firefox-landing.py` is
`bench/m14-shell/firefox-drive.py` pointed at the landing page. It exists because `www/index.html`
is now the ONE url a reader opens, which makes it the worst place in the repository for the
Chrome-only defect to happen a fifth time. Reported: exit 0, `taskbar=True orb=True` with the icons
it found, each double-clicked taking the window count 1 → 2 → 3 → 4 → 5, every icon's own click
point hit-tested as still reachable after each launch, and a start-menu row launching a console
program in a terminal. Nothing in it reads a page global and nothing in it names a program: the
icons are enumerated from the DOM and the console row is the first one `src/bin/desktop.mjs`
suffixed `"(in a terminal)"`, so a program a later milestone publishes is covered the day it lands.
`--prove-failure` parks a window on the icon column: the `reachable` clause fires four times while
`desktop` stays green.

### What is not done

**The other proof pages still paste the isolation gate.** The one definition now exists, so each
remaining copy is a deletion rather than a design question — but they are proof pages and this round
did not touch them. See `CLAUDE.md` §Single sources of truth for the live metric.

**M17's firefox debt is NOT paid by this row.** `firefox-landing.py` drives the landing page, which
stages no `files` wheel proof.

---

## M18 — keys that are not bytes, and a row that opens · done

A keysym space disjoint from the byte space, a double-click that activates a row, a keyboard cursor
over a list, and Back over two mechanisms. 38 expectations over 3 driven proofs.

**It stood at 23 green and 15 red on ONE listener.** `clickBits` read `event.detail` on
`pointerdown`, where a pointer event carries no click count, so no double-click reached any program
in any engine and nothing was thrown anywhere. The fix is a listener and not an algorithm: the count
is the PLATFORM's and must be read off the event that carries it.

### The measurement came first, and it is why the ABI has the shape it has

`bench/m18-keys/clickcount.py` prints `detail` per event kind, in both engines, with the pointer
capture the host really takes:

| event | Chrome | Firefox |
|---|---|---|
| `pointerdown` | `[0, 0]` | `[0, 0]` |
| `mousedown` | `[1, 2]` | `[1, 2]` |
| `mouseup` | `[1, 2]` | `[1, 2]` |
| `click` | `[1, 2]` | `[1, 2]` |
| `dblclick` | `[2]` | `[2]` |

So `mousedown` is the one event that carries it, and the record sets the bits on the DOWN only —
`event.detail` is meaningful on the UP of a double-click too, and a program reading both opens a row
twice for one gesture. **Constraint 300**, and that constraint is the whole of why the defect above
is a located one rather than a mystery.

**Enter, Tab and Backspace stay BYTES** (299). `bytesForKey` already spells them 10, 9 and 127, so
every program that reads them reads bytes and a keysym row for any one would take the key away from
all of them. The spaces are disjoint and exhaustive, asserted both ways in `selfTest`. It is also
why
**Enter cannot be the clause that proves the keysym path**: Enter reaches a process on a tree where
the table does not exist.

### Three driven proofs

| | proof | what it asserts |
| --- | --- | --- |
| 1 | the activation verb | a fixture tree built by ordinary programs, listed without scrolling. A single click SELECTS and opens nothing — and its pair, that the click LANDED on the row it hit, because "it opened nothing" alone is satisfied by a window receiving no input. A double-click on a directory row re-lists the SAME window, the title names the child, and the cursor and selection reset. A double-click on a file row puts a new pid in `/proc` running the program the association names, on that file — the program and the operand are separate greps, since a grep for `editor` alone passes for the right program opened on the wrong file |
| 2 | the cursor | the keyboard is aimed at the list; a header click clears the selection WITHOUT moving the cursor; a driven Down arrow moves the cursor and selects and scrolls nothing; Enter then spawns a pid whose cmdline names the ARROW's row and NOT the pointer's. Every key `isTrusted`, and exactly two reached the process as keysyms |
| 3 | Back, over two different mechanisms | Alt+Left is a KEYSYM with `WMOD_ALT` riding the record; Backspace is a BYTE, because Windows 7 binds Backspace to Back and has no Up button. Both return the window to the parent, a third Back at the bottom is refused by name and counted, and the program's `backs`/`relists`/`history`/`activations` are asserted as arithmetic rather than as "it refused" |

### Three controls, all three served bytes

| `--negative` | world | scores |
| --- | --- | --- |
| `one-click-opens` | `clickBits` pinned at a count of 2, so every DOWN record carries `WPTR_CLICK2` and a single click activates. Measured `dblclicks: 9, activations: 8` | **8 red / 30 intact**. The plan names ONE of the eight, `and it opened nothing`, and its PAIR holds |
| `no-handler-table` | `OPENS_FILES` emptied, so no extension has a program and `files` refuses by the row's own name | **9 red / 29 intact** |
| `keysym-as-byte` | the host's one call into `#keys` packs the keysym into the BYTE field | **8 red / 30 intact**. The half that must HOLD is every BYTE key — Enter, Backspace, the named refusal, the click counts |

**None of the three is a query parameter, and the page has a clause saying so.** Each world lives in
a file the page does not own, so they are `repo_fixture` patches.

**The driver owed two things, and both were ADDED rather than worked around in the page.**
`scripts/check.py`'s `_perform_gesture` `key` branch dropped `modifiers`, which every MOUSE branch
already read — so Alt+Left arrived as a BARE Left, which `src/bin/files.mjs` ignores on purpose, and
the clause went red rather than passing on a gesture nobody made. And `scripts/cdp.py` had no
`Backspace` row in `KEYS`; it raises rather than pressing nothing.

### What is not done

**Three of proof 3's green clauses are vacuous in this world**, and that is worth knowing before the
listener moves: with no double-click reaching the program, the clauses that assert a state the
activation was supposed to have changed are asserting an unchanged state.

**Two landed comments overstate who eats an arrow.** `src/abi.mjs`'s keysym block and the host's
listener both claim more than the code does.

**It runs at one ratio**, `VIEWPORT_SCALE` 2.0, with the ratio asserted as a clause of its own.

**No `controls.py` and no `probe.mjs` beside this row's BENCH.** `bench/m18-keys/` carries the
measurement and the Firefox gate and no host-level mutation scoring.

---

## M19 — details, sort, selection, hover · done

60 expectations over 5 driven proofs in one 20.3 s run, 5 controls each moving its own named subset,
a Firefox gate with real trusted input and a `--prove-failure` half.

### The measurement came first, and this time it changed the design

`bench/m19-advance/probe.py` replays a real `DL_TEXT` op through `src/wm/surface.mjs`'s OWN Surface
and measures in the context the renderer left, so the font string is nowhere in the measurement
path. Two engines × three ratios × 17 sizes:

| | result |
| --- | --- |
| `delivery` | green — all six worlds reported |
| `coupling` | green — 408 cells, 0 mismatches between the renderer's normalised `font` and the declared stack |
| `cross-world` | green — one table serves both engines and all three ratios to **0.4522 px**, inside the plan's 0.5 px |
| `ratio-independence` | green — **0.0000 px** within one engine across dpr 1 / 1.5 / 2 |
| `kerning-mono` | green — **0.0000 px** over 2,448 samples, and again over 1,152 more at 26–48 px |
| `kerning-proportional` | **RED, and that is the finding** — worst **13.2147 px**, signed range **−13.2147 .. +0.0000** |
| `scaled-table` | unscored — scaling one row by size errs **1.6768 px**, which is why the table is per-size |

**The verdict split by family and the error has one sign**, so a monospaced column can be fitted
from a published table and a proportional one cannot — and because the error is single-signed, a sum
over the table is an upper bound rather than an estimate. Constraints 302, 303. **The table is
engine-shaped, not ratio-shaped**, which is the opposite of what this project's previous four ratio
bills would predict: it is indexed in SURFACE px, the unit `DL_TEXT`'s `a2` carries and the space
`measureText` runs in.

**A size set derived in Python is not the set JavaScript draws at** (303): `Math.round` is half-UP
and Python's `round` is half-to-EVEN, so 11 CSS px at dpr 1.5 is JS 17 and Python 16. A set derived
with the wrong rounding publishes a row nothing draws at and omits one two programs do, with no
error anywhere, because an undeclared size falls back by design.

### Constraint 223 is reversed on a measurement, and the prediction it made was TRUE

`bench/m19-hover/` drove 500 real moves into a held program in three worlds, each served from its
own patched COPY of the tree. Appended, **247 of 500 are dropped** — 49% of the stream lost, which
is 223's own prediction confirmed. Tail-replaced, **0 are dropped**. So the overflow was real and
the remedy was wrong: the kernel coalesces a buttonless move into the tail record instead of
refusing to send hover at all. A merge returns WITHOUT calling `push`, so `queued` counts records
that ENTERED the ring and `coalesced` the offers that did not. `setHoverCoalesce(on)` is the one
lever.

### Five driven proofs

| | proof | what it asserts |
| --- | --- | --- |
| 1 | `sort`, 12 clauses | a header click sorts, a second reverses, the caret names the column it sits over and turns over with it, the names ascend inside each tie BOTH ways, directories stay first in all three listings, and every cell found a column. The sort column is `type` and not `name`, because the FIRST press on the default column is a choice and not a reversal |
| 2 | `cells`, 6 clauses | a folder has no Size cell **and does have a Date cell with a real stamp** — the second half is what proves the directory `lstat` is paid — plus `stats`/`dirStats` as arithmetic, and the account agreeing with the display list the page replayed |
| 3 | `hover`, 18 clauses | nothing lit before the hover; a buttonless move lights a row and a second moves the light; the light is NOT a selection; a `pointerleave` clears it; then a 40-sample stream into a HELD program with `queued` standing still, `coalesced` rising by the whole stream, `/proc` publishing the same numbers, and the resumed program reading ONE record |
| 4 | `select`, 6 clauses | a plain click selects one row, Shift selects the range in LAYOUT order, Ctrl adds without replacing and moves the anchor, the program agrees about its own set, and the selection is not the light |
| 5 | `band`, 7 clauses | a rubber band from empty space crosses rows and selects what it crossed, is already selecting WHILE open, starts no drag — and a press on a ROW does start one. The arbitration is the assertion |

**The fixture is built by real programs** — `rm -r -f`, `mkdir -p` and five `cp` from `/usr/share` —
so the tree the proofs mutate is one ordinary programs can make.

| `--negative` | world | scores |
| --- | --- | --- |
| `stable-sort-off` | the comparator's third term follows the sort's DIRECTION instead of staying ascending | **2 / 58** |
| `folders-last` | the primary term is inverted, so directories come after files | **2 / 58** |
| `no-dir-stat` | the `lstat` goes back inside `if (!isDir)`, where it sat before M19 | **3 / 57** |
| `band-from-row` | every press arms a band, a row's included, so no drag session ever begins | **2 / 58** |
| `no-hover-coalesce` | the kernel APPENDS a buttonless move instead of replacing the tail one | **4 / 56** |

**Four of the five arrive on ARGV and one does not, and that one is a debt.** And the page measures
whether its world arrived: `no_hover_coalesce=1` is handed to the page, which asserts the kernel
really is in that mode rather than reporting green proofs over itself.

**A coalescing clause must use a HELD program and must settle the geometry first.** Against a
DRAINING fixture every record goes straight to a parked reader, so there is no tail to replace and
`coalesced` stays 0 in both worlds — the clause inverts, fires, and verifies nothing. And
`coalesced` is shared by three mechanisms now (M16's client-box replacements, M17's wheel sums,
M19's hovers), so a clause that does not assert the geometry count unchanged across its stream may
be reading a resize as a hover.

### What is NOT done

**Nothing reads `/dev/advance` YET.** The device, the codec, the decoder and `advanceWidth` all
exist and are asserted; no program fits a column from the published table.

**The cursor is NOT used by any program** beyond `files`' own hover.

**The registered suite runs at one ratio**, `VIEWPORT_SCALE` 2.0, with the ratio asserted as a
clause.

**`bench/m19-hover/` is stale as a rig** now that the kernel coalesces by default: the numbers
stand, the re-run misleads.

---

## M19a — the session is a writable copy of the read-only base, seeded once · done · 0.5 days

44 expectations over 5 proofs and **three kernels against one volume in one page load** — fresh,
populated, and one whose three superblock slots the page corrupted in place. The page WIPES the OPFS
from itself first, because a kernel that could wipe the volume is a kernel with a reseed path in it,
and `wiped` is what says boot 1 really met an empty volume. Constraint 306, **D40**.

**The owner's words:** *"all operating systems to be a copy of the read only base. then each session
can be modified freely."* `/usr` is the read-only base — install media — and the session tree is the
WRITABLE copy, made once at the first boot of a fresh volume.

### The gate is three conjuncts, and six mount worlds say why none is spare

`maySeed` is scored against all six under plain Node by `bench/m19a-seed/probe.mjs`, driving the
REAL `src/kernel/store.mjs`:

| world | base | session | boot lock | may seed |
| --- | --- | --- | --- | --- |
| `fresh` | `fresh` | `rw` | yes | **yes — the only one** |
| `populated` | `rw` | `rw` | yes | no |
| `refused` | `refuse` | `refuse` | no | no |
| `floor-unknown` | `ro` | `ro` | **yes** | no |
| `sb-write-failed` | `ro` | `ro` | yes | no |
| `no-boot-lock` | `ro` | `ro` | no | no |

`--control` substitutes `!store.readOnly` for the gate and the run then seeds a POPULATED volume,
which is constraint 28's defect through a new door. **And the seeded tree's journal was fuzzed
before the kernel wrote one**: the seed's actual op stream replayed at all **7,763 truncations and
1,109 bit flips**.

**What the copy costs, measured three ways and not conflated** (`bench/m19a-seed/probe.py`, phase by
phase in a real process against a real OPFS): **208–248 ms with a per-file `fsync`, 131–164
without**, and the cost is in the first write rather than the open. **The per-file `fsync` is 95 ms
of the 247 and is not spent** — constraint 23's flush points are fsync, snapshot and idle, not per
mutation.
**The plain reading of constraint 22 is wrong for a copy**: `openFd` on a file the same call just
created is not the 495 µs cold open that constraint prices.

### Five proofs

| | proof | what it asserts |
| --- | --- | --- |
| 1 | `seeded`, 9 clauses | a fresh volume seeded; it landed where userland opens; the file and directory counts agree by the kernel's count, by a walk of the base inside a process, and by a chunk count DERIVED from `MAX_INLINE`; the base directories are present and really are directories; and every copied file is byte-identical to the base |

**The persistence clause cannot pass on a volume nobody wrote**, which is the trap in any two-boot
proof, so the page writes before it reloads. **No gesture is asked for**, unlike every page since
M13, and that is not a gap: a seeded tree and an unseeded one are not the same picture — `ls`
answers ENOENT.

| `--negative` | world | scores |
| --- | --- | --- |
| `no-seed` | `cfg.noSeed`, a DECLARED boot key: the copy is skipped, so `files` falls back to `/usr/share` | **19 / 25** |
| `reseed-always` | constraint 28's defect restored in the SERVED copy of `src/kernel/seed.mjs`: the freshness conjunct goes AND the destination is moved aside before the rename | **6 / 38** |
| `seed-moves-base` | the seed `rmdir`s the base's mountpoint once it has copied it — the plausible tidy-up, and exactly the difference between a move and a copy | **2 / 42** |

**A writable base is not expressible, and that was measured rather than assumed.**

**Firefox, with real trusted input.** `bench/m19a-seed-firefox/firefox-session.py` asks: can a
reader change things, and do the changes stay? A file created in the session's tree, read back out
of the file manager's own rows, and still there after a reload. `--prove-failure` takes the volume
away between the boots.

### What is NOT done

**The seed invents no directory the base does NOT have.** `Desktop` is created by
`src/bin/desktop.mjs`, not by the seed.

**Nothing prunes a half-copy.** A staging tree left by a page killed mid-copy is REPORTED and never
removed, for constraint 28's reason: tidying away a tree the reader did not ask to lose is the same
data loss wearing an apron.

**Freshness is spent by the mount, NOT by the seed.** `Store.mount` writes the initial superblock,
so the freshness signal is consumed before the seed is asked.

**The base and the copy diverge, by design** (D40 §What it costs). A program added to `USR_ENTRIES`
reaches `/usr` immediately and an existing session's copy never.

---

## M20 — a menu a process can raise, and the mutating verbs · done · 3 days

**One syscall, one accessor, one item flag, and six verbs.** `SYS_win_menu` is the call, `itemAt`
the accessor, `WITEM_CONTEXT` the flag. 61 expectations over 5 driven proofs in a 12.7–13.6 s run,
with
**30 driven gestures asserted to an EXACT count** — the most this suite drives for one check.
Constraint 307 promotes 225's signed-field rule to a standing one.

**What the plan asked for that must NOT exist.** `docs/PLAN-SHELL.md` §M20's refusal-by-name
fallback was not built, and building it would have been wrong: the kernel's refusal already names
the errno, and a second renderer of the same fact is the defect this project's single-source rule
exists for.

### Five proofs

| | proof | clauses | what it asserts |
| --- | --- | --- | --- |
| 1 | `menu` | 13 | the fixture really is the tree the proofs mutate and the listing does not scroll (the anti-vacuity, first); a **secondary** button carried the press; the browser's own menu was `defaultPrevented`; the popup opened under the pointer that asked for it; a `win_menu` reached the kernel and the kernel is **holding** the rows; a row menu is a second, DIFFERENT list; the shell drew the rows the program published and the program names the same rows; Paste is disabled with an empty clipboard and enabled once something is copied; and no menu went unrendered |
| 2 | `past` | 3 | there is a popup over the window, **it extends past the client area downwards** read as a geometry, and the process drew no popup of its own. Three and not one: a popup that exists and fits proves nothing about the clip (308) |
| 3 | `item` | 9 | every aim named the row it looks like; the last report named the row AND the list; the kernel accepted every choice and threw none out; the shell and the host agree about how many; the program ran the verbs those rows name; **Esc dismissed**, the dismissal was reported down to the program, and the kernel let go of the menu with it; and nothing was chosen by accident |
| 4 | `verbs` | 13 | **every verb asserts the FILESYSTEM and not the drawing**: the created folder is in a fresh `readdir` and `stat` says it is a directory; the rename moved the inode and the old name is gone; the pasted bytes count the same as the source's, every line of both is the marker, **and the comparison fails on different bytes**; the program calls it a copy and not a move; the delete removed the file it named; and the refused delete left the folder and its child |
| 5 | `refusals` | 12 | four errnos by name, each separately, plus a fifth refusal and the closed set |

**Four errnos by name, and a fifth refusal that must carry NO errno at all.** A single "it refused"
passes for a filesystem that refused for the wrong reason: EEXIST twice from two different layers,
ENOTEMPTY, EROFS — and the fifth is a userland refusal with no errno key, which is a different
claim.

| `--negative` | what it breaks | moved / held |
| --- | --- | --- |
| `no-menu-guard` | removes the `contextmenu` listener | **2 / 59** |
| `silent-dismiss` | swallows the dismissal report, so a parked program waits for a row that is never coming | **3 / 58** |
| `menu-in-surface` | `files --menu-in-surface` draws its own popup into its surface, where `overflow: hidden` eats it | **46 / 15** — the widest control in this suite, and honestly so (308) |
| `paste-clobbers` | drops the move's destination pre-check **and** the copy's `O_EXCL` — one behaviour at two layers, because a reader's file is destroyed by either | **4 / 57** |

**99 clauses under node, against fakes that are not gentler than the real thing** (98):
`bench/m20-verbs/probe.mjs` with `loader.mjs`, a resolve hook making `/src/abi.mjs` mean this
repo's, so the probe imports the program that ships rather than a rewritten copy. `rename` CLOBBERS,
`O_EXCL` refuses EEXIST, a published data object is SEALED.

**The second engine.** `bench/m20-verbs/firefox-verbs.py` drives the LANDING page with real trusted
input — right-click, New folder, F2, Delete, reload — and scores nine named clauses with five
controls. **It maximizes the window with a caption double-click first**, because a content-fitted
`files` window has no empty paper inside its clip (measured: client box 428x122 CSS px, viewBox
`{y:22,h:74}`, last row 4 px past it), so the empty-space menu is otherwise unreachable. **A
directory is asserted as the triple DIR / empty Size / non-empty Date, not as a name**, and every
row is read back through the page's own display-list decoder. **The one gap in the driver was F2**,
fixed in `scripts/bidi.py`: `KEYS` gained `"F1".."F12"` = U+E031..U+E03C, the contiguous block
ending immediately before the U+E03D `Meta` already used.

### What is NOT done

**No check asserts that a menu is dismissed by a click outside it**, only by Esc.

**The menu's placement is clamped by the page and asserted only downwards.** Proof 2 asserts the
popup extends past the client area downwards; the other three edges are clamped and unasserted.

---

## M21 — the Recycle Bin, refresh, and a drop target · PARTIAL · 2.5 days

72 expectations over 4 driven proofs in a 15.28 s run, all green, with **26 driven gestures asserted
to an EXACT count**. 4 controls each moving its own named subset.

**Why this row is PARTIAL — the suite is GREEN and the reader's own route was RED.** The Firefox
gate on the LANDING page scored 8 of 9 green with the ninth red by name: the Recycle Bin icon opened
nothing, because `src/bin/desktop.mjs` publishes `["files", "--bin"]` and `files` had no `--bin`.
**The flag exists now** (`grep -c '"--bin"' src/bin/files.mjs` → 2) and the icon opens; the gate has
not been re-run since, so 9 of 9 is expected and unmeasured, which is a different claim.

### The measurement came first, and it chose between four designs rather than two

`bench/m21-bin/probe.mjs` enumerates the whole half-state space of a delete-to-Bin **before the Bin
was designed**: four candidate origin stores × both tear orders, torn at EVERY truncation offset and
EVERY single-bit flip, replayed through the real `VFS.applyOp` under fsck's stop-at-first-rejection
rule, plus restore's two orders and the record codec's own fuzz — **26,403 cases in 0.54 s**.

**The decisive figure is coverage and not count.** A journal record carries a CRC-32 and an OPFS
blob carries none (`grep -c "crc\|checksum" src/kernel/store.mjs` → 0), so a symlink target is
integrity-checked and inside `scripts/fsfuzz.py`'s gate, and a sidecar file is neither. That is why
the origin record is a **SYMLINK** (309). It also found **restore's order FORCED** (310) and
measured `rename` clobbering an occupied path with no tear at all (311). `bench/m21-bin/sidecar.mjs`
is the format the measurement REJECTED, kept as evidence: `probe.mjs` imports it to score the design
it lost to, and nothing under `src/` does — so deleting it would remove two of four comparison arms
from a passing probe.

**The one design with no half-state is the one that is rejected, and `NAME_MAX` is why.**

### Four driven proofs

| | proof | clauses | what it asserts |
| --- | --- | --- | --- |
| 1 | `bin` | 20 | the fixture clauses FIRST — the tree is the one the proofs mutate and the listing does not scroll, so every rectangle aimed at is at offset 0; the Bin is the directory **the program names**, not one the page spelled; **M20's row menu outside the Bin is byte-identical**, so a prepended row cannot have shifted `check_m20`'s Delete index under it; every deleted row was **binned and none unlinked**; the bytes are in the Bin read by `wc` and `grep` **in separate processes**, with the same payload read for the WRONG text beside it so the comparison is capable of failing; the origin record is a **symlink** and the payload a **regular file** (309 as a reading); the Bin's listing is the **payloads and not the records**; and the restore is three readings — the program's own pair, the bytes back at the origin path, and **both** Bin paths gone |
| 2 | `refuse` | 10 | **EEXIST by name** on a restore onto an occupied origin; the refusal **names the path it would have written**; then the two facts a single "it refused" conflates — **the occupant's own bytes are intact** and **the refused payload is still recoverable, record and all**. Plus Windows 7's rule for an inapplicable command: a payload with no record gets a **disabled** Restore, read off the SHELL's button with a live row's `disabled === false` beside it. And the pair that makes either half mean anything: **one restore landed and one did not** |
| 3 | `drag` | 20 | both halves of the effect, in both directions, with **the ASK and the ANSWER as separate clauses** — `effectsOffered` is the program's and `effects` is the kernel's, so neither alone can tell a program that asked for a move from a kernel that granted one. Ctrl → COPY with the source still present; plain inside the session tree → MOVE with the source **in the Bin rather than unlinked**. Plus every release landing on the **target's** canvas, and a second drop onto a name the target holds answering **EEXIST** with the target's copy surviving |
| 4 | `refresh` | 11 | the directory really changed under the window and **the window had not noticed**; two rows selected by real input; the keysym reached the program and it refreshed **once**; the listing came back fresh; then three clauses over the selection — the survivor is still selected **by name**, the lost row is not, and **the row that arrived was not selected in its place**. Names and never indices: index order is what a mutation moves |

| `--negative` | what it breaks | moved / held |
| --- | --- | --- |
| `restore-overwrites` | drops the occupied-origin pre-check, so the reader's file is destroyed | **8 / 64** |
| `move-forced-copy` | always offers `DOBJ_EFFECT_COPY`, ignoring the modifier and the tree | **7 / 65** |
| `stale-listing` | F5 serves the rows already in hand — `refreshes` still rises, so only the three content clauses turn | **4 / 68** |
| `paste-clobbers` | M20's control, now reaching a DROP as well as a paste | **4 / 68** (and still 4 / 57 on m20) |

**121 clauses under node, against the REAL filesystem rather than a fake**:
`bench/m21-files/probe.mjs` drives `files` against `src/fs/vfs.mjs` ITSELF — the real codecs with a
Map where the blob store would be — because the three facts this milestone turns on are ones a fake
would have to be TRUSTED about (98). `bench/m21-abi/probe.mjs` is `utimes` and `realpath` under node
with every refusal asserted separately.

**The second engine.** `bench/m21-bin/firefox-bin.py` asks: can a file deleted by mistake be
restored? The LANDING page with real trusted input, and a RELOAD. **The delete is a multiple
selection made by a HELD modifier, and that needed a new capability in the driver**:
`Firefox.held(*names)` as a context manager, because `press(..., ctrl=True)` opens and closes the
modifier inside ONE key sequence, so no pointer action can happen under it — and Ctrl+click had no
spelling on this wire at all. **The Bin's path is never spelled in the gate**:
`FILES_METRICS.binDirIn(std.HOME_DIR)` is asked for it. **The desktop icon is located by its label
and not by its index.**

### What is NOT done

**The reconciliation is now correct and still NOT checked by the suite.** `docs/ABI.md`'s specified
against realised counts are reconciled in §Two counts and nothing asserts the identity.

**The Bin is never emptied, AND `docs/PRD-SHELL.md` R15 asks for it.** Empty is not built: the Bin
accumulates by design.

**Nothing asserts the sweep that reclaims a stranded origin record.** Constraint 310 names it.

---

## M22 — the shell's remainder: pins, a tray, a reachable band, a real save, and a chord · done · 3
days

73 expectations over 5 driven proofs across **two loads of one document** in an 11.63 s run, all
green, 19 driven gestures asserted to an EXACT count, 3 controls each moving its own named subset.
Constraints **312**–**316**; no syscall added.

### The chord measurement came first, and freedom turned out to be TWO readings and not one

`bench/m22-switch/probe.py` drives a served fixture in BOTH engines and scores 25 candidates on five
clauses, **running each a SECOND time with the listener cancelling nothing**. That second run is the
whole measurement: all 25 candidates are *delivered* in both engines, and only the uncancelled run
shows that Chrome's host acts on Alt+Tab, Alt+Shift+Tab and F6 unless the page prevents it — and on
Shift+F6 **even when it does**. A probe that only listened would have reported 25 free chords.
**Constraint 312.** 14 qualify.

| control | effect |
| --- | --- |
| `nodispatch` | **25 of 25** rows `received: no` in both engines — exactly how a host-consumed chord renders |
| `nomods` | **24 of 25** lose `mods` (the one bare chord, F6, keeps it) |
| `nopreventdefault` | **0 of 25** `prevented`, and Chrome's `hostQuiet` falls **25 → 21** |

**The whole table is gated behind a bare `5` keydown that must arrive**, because headed Chrome here
delivers no key at all and an ungated run reads that as 25 taken chords — the harness-honesty rule
at a new door. It also found Firefox's `key: "~"` for Shift+Backquote (**313**), which is why the
binding is on `code` and never on `key`.

**D41 takes Alt+\` forward, Alt+Shift+\` backward, Alt+1..9 direct**, and the menu publishes the
accelerator the dispatcher listens for — derived through `labelFor` and never written out, with
`selfTest` refusing to load the module if a bound row collides with a blocked chord OR wears its
label.

**The chord table shipped with no dispatcher and the predicted site could NOT work: the phase is the
FINDING.** `src/wm/terminal.mjs` listens deeper in the tree and bubble-phase, so it ate every chord
first — measured `prevented: true`, `switches: 0`, `where: 'terminal'`, `screenGrew: 1`. A bubble
dispatcher sits behind every focused widget and `preventDefault` stops the BROWSER, not the page.
The fix is a CAPTURE-phase listener in `src/wm/taskbar.mjs` with `stopPropagation` (**315**).

**And the tray defect was the kernel's.** Constraint 14's "close fds, destroy windows" is two steps
and only the first existed, so `WinMgr.reapPid` is the second (**316**).

### Five driven proofs over two loads of one document

| | proof | clauses | what it asserts |
| --- | --- | --- | --- |
| 1 | `pins` | 11 | the NAVIGATION first — a page that never navigated is red here rather than publishing a pin clause over the still-live first shell; then the subject **was not pinned to begin with**, the gesture landed on the row that asked for it, and the band took it **before any reload**. The bytes are read by `wc` and `grep` in their own processes, because a shell showing a button is not a file holding a name. After the reload, **two** clauses and not one — the file came back AND the button came back — plus the pinned slot having no window of its own, a real click launching the program, and the running program **merging into that button** |
| 2 | `save` | 14 | the retired defect's own route, with the byte clauses and the drawing clauses **separate**, which is what makes `save-to-window-fd` a control rather than a blanket failure. ctrl-S writes bytes read back by `wc` and `grep`; **the program's own readback is asserted beside the page's**; ctrl-shift-S opens Save As and writes the OTHER path; the close dialog names the new destination. Then the refusal as two facts a single "it did not save" conflates — **EROFS by name** and **nothing written** |
| 3 | `switch` | 16 | the labels read **off the DOM** and never off the table, then the pair that tells a dispatcher from a window handler: a taken chord **not reaching the program**, and the **wrong physical key** (`code: "KeyQ"` with ``key: "`"`` and Alt held) reaching it as a byte instead. `prevented` is registered as necessary and **not sufficient**. **Every chord here is SYNTHESISED and the page measures that rather than claiming otherwise** — `scripts/cdp.py`'s `KEYS` carries no row for `Backquote`, a digit or a Ctrl letter, so `synthetic` is asserted to have risen by exactly six and `trusted` not to have moved. What a synthesised key cannot prove is the ARRIVAL, and that is the probe's clause in both engines |
| 4 | `band` | 13 | the fixture is **searched and not asserted** — the viewport in which the band overflows and still holds one whole button is about ten pixels wide and moves with the tray. The shrink floor is the one the skin publishes (`TASK_BTN_MIN_W`), the last button starts out of view, both chevrons are shown while it overflows with the one that has nowhere to go **disabled**, a real chevron click scrolls it on, and the last button is reachable at its own centre. `aVerticalWheelMovesItNothing` is the positive control for the horizontal wheel clause: a `deltaY` moves a horizontal-only scroller 0 px in both engines |
| 5 | `tray` | 8 | **exactly one STATUS icon**, which is the one way the row can be published wrong — `isTrayRow` and `isPinnedRow` are exclusive over all 256 flag words. Then the row is the desktop process's own, a real click ran its verb, **and the withdrawal asserted by KILLING the process**. The kills are **aimed**: `theProcessesThePageStartedAreStillRunning` is a clause, because one reading an empty tray passes for a page that ended everything. **`and the kernel destroyed its windows too` is the DISCRIMINATOR**: with `win-destroy` in the log the kernel tore the window down and a surviving row belongs to the SHELL |

| `--negative` | what it breaks | red / intact |
| --- | --- | --- |
| `tray-outlives` | the shell REMEMBERS its tray rows instead of deriving them from `host.frames` | **3 / 70** |
| `band-clips` | `overflow: hidden` restored on the band | **3 / 70** |
| `save-to-window-fd` | the editor's defect restored, on ONE editor's argv | **5 / 68** |

**The band only overflows in a narrow window, so the chevrons are a correctness fix with no visible
change on a normal desktop.** That is precisely why it shipped broken behind a comment claiming the
band scrolled while its CSS clipped it: a clipped button is in the DOM, has a non-zero rect, and
cannot be clicked. A wheel over it must carry **deltaX** — `deltaY` moves it 0 px in both engines
(`bench/m22-band/probe.py`).

**`bench/m22-pins/probe.py` exists because one route was already wrong when it was written** — the
pin toggle was first a `WITEM_CONTEXT` row raised from bare desktop, which can NEVER be pressed (the
desktop window is neither surfaced nor text, so it receives no `WEV_POINTER`), and a source read
cannot tell those worlds apart. `--prove-failure` opens the same menu and dismisses it with Escape,
which is the positive control for the click.

### What is NOT done

**A forward chord followed by a reverse does NOT return a reader to where they were.** A raise
re-orders the kernel's stack, so Alt+\` then Alt+Shift+\` walks `4 → 3 → 2`, measured. Each
direction is asserted against the published stack **as it was at that press**. Windows 7's
held-chord transient order is not built.

**No keysym is bound in `editor` ANYWHERE, and the absence is measured rather than an oversight.**

**The tray holds exactly one row and nothing else publishes one.**

**The band's overflow state is only reached by narrowing the viewport.** Both probes search for the
viewport rather than opening a dozen windows.

**The pin list is the first persisted configuration in this system and it has no format version.**

---

## M23 — thumbnails, views, the breadcrumb, search, and the display list's image op · done · 4 days

45 expectations over 3 driven proofs in a 10.06 s run, 5 driven gestures asserted to an EXACT count,
5 controls each moving its own named subset, 53 clauses under node. Constraints **317**, **318**,
**319**; no syscall added.

### The decode measurement came first, and it falsified the plan's own premise

`bench/m23-blit/program.mjs` starts a fresh decode in each of the three states a process can be in —
parked, spinning, awaiting — on a real kernel in M6's stripped realm under its live CSP, then reads
the pixels back and compares them to `/usr/share/logo.rgba`. **`createImageBitmap` is NOT in
`src/libos/lockdown.mjs`'s `TARGETS`**, which is what the plan row assumed. And a present binding is
not a usable one, which is the question the plan did not ask: a decode settles **only in an AWAITED
turn**, never parked and never spinning, 7 cold macrotask turns, with the pixels byte-exact in BOTH
engines. Constraint **318**, **D42** — which is constraint 219's bill a second time, for a promise
instead of a transfer. Both halves of M6 are confirmed live in the measured realm, which is what
makes these figures about the shipped world.

**`DL_BLIT` names a data-object fd and carries no destination extent**, so pixels never travel
inline and the ratio enters the PAYLOAD (**317**, **319**). Six i32 arguments is six pixels, worse
than one `DL_FILL_RECT` each. The extent is the payload's `BMP_W`/`BMP_H`, so the size is chosen at
DECODE time and a dpr-2 thumbnail is a `cell × dpr` payload. The cost is recorded rather than
hidden: `src/bin/img.mjs` pays 802,824 bytes and 13 `dataobj_set` calls per repaint at a 448x448
extent, against 8,224 bytes of fill-rects for the same 16x16 source. **This row first read "cannot
use the op at all" and constraint 319 now carries the correction**: the fill-rect route is one op
per SOURCE pixel, so a 640x480 photograph is 307,200 ops against `DL_MAX_OPS`' 2,043 and is
undrawable at any price. The two figures were right and the comparison was not.

### Three driven proofs

| | proof | clauses | what it asserts |
| --- | --- | --- | --- |
| 1 | `blit` | 9 | the pixels, **with both the destination and the clear colour taken off ops the page TAPPED** — a page that restated "where the payload is and what colour it should be" asserts the wrong pixel the first time `thumbFit` changes. Constraint 224 is its own clause, because `pixelColor` and `cssColor` differ only in the alpha field. One payload is **TRANSLUCENT over a known ground**, the only reading that separates a renderer that composites from one that overwrites — and `putImageData` overwrites. The transport is read apart from the picture: an empty payload map and no map are the same screen. **The program runs TWICE and the two pictures are asserted EQUAL**, because an account arrives on a process's DEATH and `WinMgr.reapPid` destroys a dying process's windows (316) — so one run cannot hand the page both the points to read and the pixels at them |
| 2 | `refuse` | 9 | **six attempts, five distinct errnos, each its own expectation** — EBADF twice (no such fd, and a negative fd: two ways to name the same absence, which is why six attempts owe five errnos), EINVAL on an fd that is not an `F_DATA`, ENOTSUP on an object that never offered `DOBJ_BITMAP`, ENOENT on offered-and-never-written, EBADMSG on bytes that contradict their own header. Then the batch refused **WHOLE**: a good fill riding a bad blit is read as five points of its own rectangle, because a fill that landed and was covered by nothing is a rectangle and not a pixel |
| 3 | `shell` | 15 | the view modes, crumb, search and thumbnails read back out of the display list with `textOfOps`. The mode argv named, **asserted through `viewFrom` and the opening frame's label** — an account is a reading at exit and this run steps the mode half way through. Then a real Ctrl+wheel stepping the mode, every crumb segment drawn where `crumbHit` looks (declared inverses, so this is the clause that says a reader pressing a word reaches that word), a real click navigating, a real click selecting the cell `itemBox` names, and the search read **out of the display list and not out of the account** because the query is cleared by the navigation that follows it. The thumbnails close it: `drewPictures + drewIcons === shownRows` is the fallback **as arithmetic**, so a blank cell is a different number and not a missing one; the extent is recomputed from the program's own `thumbFit`; and the payload's pixels are compared against `/usr/share/logo.rgba` **fetched over HTTP from the file the provider mount serves**, so the page is not comparing two copies of one image |

| `--negative` | what it breaks | red / intact |
| --- | --- | --- |
| `no-payloads` | the page's wrapper drops the payload map one layer below the renderer | **6 / 39** — and all six errno clauses green, because the refusals are the kernel's |
| `no-refusals` | `m23blit` makes NONE of the six bad calls | **9 / 36** — the only world that can say the errno clauses are coupled to the calls |
| `whole-payload` | a well-formed bitmap written where the torn one goes | **5 / 40**, with the five-distinct-errnos clause still GREEN |
| `no-thumbs` | `files --no-thumbs` decodes nothing | **6 / 39**, with the fallback arithmetic GREEN — a row keeps the icon it would have had |
| `blit-unvalidated` | the kernel forwards a payload `decodeBitmap` refuses | **5 / 40**. A `repo_fixture`, because there is no cfg key |

**The thumbnail pixels are asserted where the source is locally flat**, which is a measurement
rather than a convenience. **The ratio is where this row's bill would have been, and it was paid
before it was due**: a clause reading a blit's pixels back MUST call `thumbFit` rather than restate
it, because a restated extent is right at dpr 1 and wrong by the ratio everywhere else with every
expectation green (319).

**Second-engine gates.** `bench/m23-blit/firefox-decode.py` gates on AGREEMENT with Chrome rather
than on the answer — exit 4 on disagreement, because a decode site available in one engine is not
one. `firefox-views.py` is the file manager's seven clauses on the LANDING page, and `--dpr 2`
drives the ratio Firefox does not pick itself through `scripts/bidi.py`'s `set_dpr` (the ratio
SURVIVES a navigation, so it is set before the page loads). `bench/m23-page/firefox-blit.py` reads
the blit's pixels in a second engine.

**`bench/m23-files/probe.py` is the Explorer surface no registered check reaches** — four of M23's
five R-numbers are unreachable from the Details view by construction. It is what found `DL_BLIT`'s
payload channel unconnected end to end, three lines in three files, and said so in its own diagnosis
rather than blaming the program. **It is 17 of 18 and exits 1**: `the pixels are the logo's` samples
two px inside the op's origin and the plate-centred blit is not there.

### What is NOT done

R29 is closed in part and **R30 is not built** — the navigation pane and splitter, and column
resize / auto-fit / persisted widths.

**A thumbnail budget of 8 MiB IS ~8 one-megabyte pictures for the whole system.**

---

## M24 — a package installer, with Debian's format · done

From the owner's *"i want programs like neovim, map viewing, etc. to be able to be pluggable into
the os"* and then *"i want to complete the package installer."*

**A reader installs a `.deb` and the program it carried runs by name.** 36 expectations in a 3.75 s
run, all green, driven through `sh` on a volume the page WIPES first — because the clause that makes
the rest evidence is that `hello` CANNOT run before the install, and a volume carrying a previous
run's would answer the same way.

**The format is Debian's, and a reader that was not written here says so.** `src/libos/deb.mjs`
reads and writes **Debian's own container** — `ar` wrapping `ustar`, with an RFC822 control stanza —
and `bench/m24-dpkg/crosscheck.sh` hands the bytes to **the system's own `ar` and `tar`**, which
read it. **That script caught the one bug a round trip could not:** `writeAr` appended GNU `ar`'s
trailing-slash name terminator, which `readAr` stripped and BSD `ar` did not.

**Three facts measured before anything was built on them.**

- **The mode is the package's.** This filesystem needs an execute bit even for root — a 0o600 file
is refused exec for uid 0 — so a declared mode is load-bearing. That corrects the parked note
calling the execute bit "the hole": true of the programs, false of the ABI, since `SYS_chmod`
exists.
- **The root is the session tree and not `/`**, which is the one place this parts from dpkg: `/usr`
is a read-only provider mount with no `SYS_mount`, so `<root>/usr` is this system's `/usr/local` and
`dpkg --root` is the precedent.
- **`std.parseDesktopEntry` reads an XDG entry** — `Key=Value` under `[Group]`, which is **NOT** the
  RFC822 a control file is — and `src/bin/desktop.mjs` LISTS `usr/share/applications`, so a second
  package reaches the menu for free. `bench/m24-dpkg/codec.mjs` asserts the refusal BOTH ways round.

**And `~` was the root of the filesystem**, which was the owner's other report. `sh`'s
`DEFAULT_HOME` was `/`, and it comes from `std.sessionDir` now with the shell starting there —
asserted through `pwd`, `$HOME` and a bare `cd`, because those are three code paths.

**Two wrong diagnoses, recorded because both were confident**, and the clauses that measured it were
reverted, which is the more useful finding.

**One control** (`--negative no-install`) moving **13** named clauses, **rescoped four times by its
own gates and never by re-reading**.

### What is NOT done

No dependencies, no version comparison, no repository, no WASM, and the start menu's DRAWING is
unasserted — a row appears only after a shell restarts.

---

## M25 — the desktop IS a folder, visualized · the switchover landed

**Not in `docs/PLAN-SHELL.md`. It came from the owner's question**, quoted verbatim in **D43** and
the whole specification:

> *"shouldnt the desktop be essentialyl jsut another folder that is visualized?"*

Yes — and the answer is a DEDUPLICATION, so the measure of it is a line count. **The page-side
`IconView` is DELETED: 669 lines out of `src/wm/`.** It is kept as frozen evidence at
`git show 21ccf39:bench/m25-grid/iconview.mjs`, with a header saying it is evidence and not code,
because `git show 21ccf39:bench/m25-grid/probe.mjs` is D43's own survey and a survey whose subject
is gone cannot be re-run (`bench/m21-bin/sidecar.mjs` is the precedent). **Nothing under `src/`
imports it**, and the three greps this row used to fail on read the other way now: `grep -rl
iconview src/` names NOTHING.

The desktop's icons are a `files --desktop` process drawing `${sessionDir}/Desktop` onto a
kernel-owned surface; `src/bin/desktop.mjs` keeps `WROLE_DOCK` and still publishes every row the
start menu, the jump lists and the tray are made of. **A window is TEXT or PIXELS again — there is
no third page-side renderer**, which is what `src/wm/winhost.mjs`'s `#surface` docstring always
claimed and could not honour.

33 expectations over 3 driven proofs in an 8.57 s run, all green, 3 driven gestures asserted to an
EXACT count, 3 controls, 37 clauses under node. Constraints **320**–**323**, **D43**; no syscall
added.

### The survey came first, and it found the two grids were not one grid

`bench/m25-grid/` ran **before any source file was touched** and found the desktop's grid and the
file manager's had diverged on FOUR axes nobody could see from either file alone (320):

- **fill order** — the desktop fills DOWN a column, which is `FLOW_COLUMNS`' order and not any icon
  view's;
- **pitch** — 86×88 pad 8 against medium's 98×86 pad 6, and `cellHOf` cannot reach the 82 it needs;
- **what a point map OWES** — the quantizer answered 19,947 of 19,947 points; the hit test refused
  4,061 of them, **by design, so that pair is not a duplication**;
- **overflow** — item 128 at x = 1384 inside an `overflow: hidden` view, off screen and unclickable,
  where a folder scrolls it. That one is a live defect, and `check_m14`'s `and every icon is
  reachable` is that bug as a check.

**The degenerate cases agree, which is why reading either file suggested one grid.** A merge
designed from a reading of the two files would have reversed the order every reader's icons sit in
and called it tidying up. **The size of a deduplication is not the size of the smaller copy.**

**`cellAtPoint` and `itemAtPoint` are NOT a duplicate pair and must not be merged.** A drop
QUANTIZER owes an answer for every pixel a release can land on, so it ROUNDS at a cell's midpoint
and CLAMPS past the edge. A hit test must select nothing when a press lands on paper or in the
gutter, so it FLOORS and returns `-1`. Collapse them onto the quantizer and a press between two
cells selects a neighbour; onto the hit test and a drop off the edge lands nowhere.

### What landed: the arranged grid, and its key is a second requirement

The grid's one definition is `FILES_METRICS`, with an ARRANGED mode **keyed by NAME and holding a
CELL** — two requirements, not one (**322**). By index a `mkdir` moves an icon nobody touched; in
pixels a resize strands it between cells (284).

**D43's amendment is what unblocked it: the desktop is an EIGHTH view row, outside `VIEWS`.**
`DESKTOP_VIEW` declares `thumbs: false` and a 48 px icon — the desktop is precisely the mode that
wants artwork and not a picture of every file's own bytes. **And the slider would have walked a
desktop out of its own grid**: `VIEWS.findIndex` answers **-1** for a row that is not in the list.

**The chrome is not decoration** (**323**). `CRUMB_H` 22 + `HEAD_H` 28 at the top and `FOOT_H` 20 at
the bottom cost a 1280x760 grid **76 of 760 px, which is one whole icon row (8 → 7)**, so a desktop
must suppress them — and `VIEW_TOP = CRUMB_H + HEAD_H` is a module `const` with geometry call sites
across many files reading from it, so the suppression is a process-global default and never a new
argument.

### Three driven proofs

1. **`grid`** — six IDENTITIES over the published functions, including the slice contract's own
   requirement that no clause restate a formula. The quantizer and the hit test are shown to be two
   questions rather than one function written twice, in the window they are live in.
2. **`arrange`** — ONE dropped icon followed across a re-list and a resize. **Three readings of one
   drop that cannot stand in for each other**: that the entry IS a cell; that it is the cell the
   program's own `nearestFreeCell(cellAtPoint(...))` resolves that release to; and that the item is
   DRAWN there. A single clause over the account would be green for a program that recorded a cell
   and drew somewhere else. **The two survivals fail in different worlds** — a re-list renumbers, a
   resize re-flows — which is why they are two clauses.
3. **`apart`** — both branches of the drop arbitration, each asserted on the FILESYSTEM and never on
   the drawing. Every figure comes out of `wc`, `grep`, `stat` or `ls` in a separate process, taken
   at the moment it is true: a move leaves the original in the Bin, so what is in the Bin has to be
   read while it is there (245, 321).

| `--negative` | world | red / intact |
| --- | --- | --- |
| `arrange-holds-pixel` | the program's own `--arrange-loose`: constraint 284's defect through a declared flag. **Declared as four and rescoped to SEVEN by the run** — a loose entry is drawn at a point inside NO cell, so `cellOfItem` answers `null` and **the arranged item leaves the layout reading altogether**, which is worse than being on the wrong square | **7 / 26** |
| `tidy-moves-file` | a `repo_fixture` over `src/bin/files.mjs`, because the program has no flag for this and must not grow one. **Wider than its name and honestly so**: four are the gesture and five a CONSEQUENCE, since a moved row leaves the listing and `commitRows` prunes an arrangement whose name has no row. `and the program recorded it as landing nothing` HOLDS — it still believes it moved nothing while the file has gone | **10 / 23** |
| `leaves-its-tree` | the one control in this suite aimed at the HARNESS: the proof KEEPS its fixture in the shared session tree. The narrowness is the declaration to check first | **1 / 32** |

**The winhost half is DONE.** `#surface` retires `entry.icons` and `#role` leaves a live surface
alone, measured end to end in `bench/m25-role/`, where the pre-edit tree showed `renderers=2` one
way round and a destroyed canvas the kernel still reported a surface for the other — so it was two
edits and not the either/or §What is owed offered. **And `files` must surface first**, because only
that order ever receives a client box.

**The switchover cost one new page-side module, which is not a second copy.** `www/deskgrid.mjs`
reads a DRAWN grid — labels, which cell an item is in, the selection off the fill colour, and the
one aim every driver asks — from `Surface.runs`/`Surface.rects`, the renderer's own record of what
it put on the canvas. `www/m25.html` decodes the KERNEL'S posted batches instead, which is a
different question rather than a duplicate: that page asserts what the program SENT and these
clauses assert what a reader can SEE. **The selection cannot be read without the colour.**

**One hazard came with it and it is live.** `FILES_METRICS` is frozen at module load, so its
`VIEW_TOP`/`HEAD_H`/`FOOT_H` are the FOLDER's numbers while a `--desktop` process has reassigned its
own to zero (323). A page that imports `cellBox` and aims at a desktop is 50 CSS px low on every
cell — and because a grid label sits `icon + 2` = 50 px down its cell, every LABEL still lands in
the correctly-numbered box and a name lookup answers right by arithmetic coincidence. What does not
survive is any clause comparing a full cell rectangle: a selection fill drawn at surface `{x:12,
y:184}` was looked for at `{x:12, y:112}`, so a selected icon read as no selection at all, in every
world, with nothing refused anywhere. `www/deskgrid.mjs`'s `TOP_DELTA` and `BANDS` are the one
correction, derived from `FILES_METRICS.chromeFor(true)`.

**Four defects the switchover found, each by a run rather than a reading**, and **six a critic
found, the worst invisible to the whole suite**. The ceiling defect is now a check and could not
have been a timing one: **elapsed time cannot reach it**, because the longest check in the suite is
far short of a 300 s ceiling, so the clause reads the ARGV instead — `files --desktop` ran on a 300
s default because its `PROGRAMS` arrow took no parameter, and the whole suite plus inversion stayed
green while the desktop vanished. It is evaluated and not parsed, and derived over the whole table.

**The Firefox gate is 3 of 7 with FOUR `KNOWN_RED`, each carrying the address of what owes it** — a
red tag NOT in that table is reported as a regression, and the row a slice closes must be DELETED,
because a stale allowance is the defect M22's gate asks to lose.

### What is NOT done

**Eight bench gates still read `.desk-icon` DOM nodes and are OWED**, since those nodes no longer
exist.

**A desktop does not navigate** (330) — see `CLAUDE.md` §Deliberate decisions.

---

## Option D's milestones — not started

Each carries the same contract as everything else: a proof that can fail, and a negative control
that breaks the thing the proof is about. `docs/LEARNING-MODE.md` has the rationale and the coverage
matrix.

### D0 — RV32I interpreter + one real binary · 4 d

**Build.** RV32I base integer set, decode-and-execute from memory. One prebuilt binary committed to
the repo (no toolchain dependency for a reader).
**Proof.** The binary runs and produces its known output. Then **re-measure MIPS on that real
workload** and record it beside the 455 MIPS synthetic figure — the benchmark that produced 455 was
a 5-instruction loop with a hot dispatch path and good branch prediction, so a real program will be
slower.
**Negative control.** Corrupt one instruction's decode (swap `ADDI`'s immediate sign extension). The
binary must produce wrong output or trap.
**Kill criterion.** Real-workload throughput below 20 MIPS → the tier is too slow to be a tier.

### D1 — Sv32 MMU · 3 d

**Build.** Two-level page tables, 4 KiB pages, a TLB, page faults vectoring through the trap
mechanism.
**Proof.** Two processes write the *same virtual address* and read back different values — the
entire point of translation, and inexpressible in tier 1. An unmapped access faults with the correct
`mcause`, and the handler runs.
**Negative control.** Make translation the identity map. The two processes must start seeing each
other's data.

### D2 — Traps, timer, real preemption · 2 d

**Build.** `mtime`/`mtimecmp`, `mtvec`/`mcause`/`mepc`, a quantum expressed in instructions.
**Proof.** A process that issues **no syscalls at all** is still switched away from. Count context
switches over one second of two spinning processes and assert it is within tolerance of
`elapsed / quantum`. This is the thing tier 1 cannot do.
**Negative control.** Disable the timer. The switch count must collapse to the syscall-driven count.

### D3 — Scheduler policies · 3 d

**Build.** Round-robin, MLFQ, lottery and stride as swappable modules behind one interface.
**Proof.** The *same* workload — one interactive and two batch processes — under each policy
produces different and *predicted* turnaround and response times. Assert the ordering: MLFQ gives
the interactive process a lower mean response time than round-robin, and round-robin lower than
FCFS. The convoy effect is reproducible on demand.
**Negative control.** Make every policy return the same choice. The orderings must collapse —
otherwise the test is measuring noise rather than policy.

### D4 — `fork`, copy-on-write, demand paging · 3 d

**Build.** Fork by copying the interpreter's state object; mark pages read-only and copy on write
fault; page out to OPFS on pressure and fault back in.
**Proof.** Child returns 0, parent returns the pid, and the child's writes are invisible to the
parent. A COW page's **physical frame number is identical in both processes until one writes** —
assert the frame id, not the contents. Demand paging: touch a paged-out page and assert the fault
count incremented and the data is correct.
**Negative control.** Eager-copy instead of COW; the shared-frame assertion must fail. Separately,
pin all pages — the demand-paging fault count must drop to zero.

### D5 — Device bus, providers, hot-unplug · 9 d

**Build.** Device bus on the emulated machine; synthetic block device with a latency model that
*replays a measured distribution*; provider table; buffer cache with swappable eviction; PIO and DMA
as two implementations; RAID 0/1/5 across providers.
**Proof.** Four, and the first keeps the rest honest: **a CI capability probe per provider** — a
ranged GET returns exactly the requested byte count with `Content-Range`, and CORS is present, so a
provider that silently stops supporting `Range` fails the build rather than degrading a page. Then a
block read at a known LBA through the cache; hot-unplug, where connectivity dies mid-read and `EIO`
propagates up through the cache with a partially filled buffer discarded rather than returned; and
eviction policy mattering — the same access pattern under LRU and under clock produces different
measured hit rates, in the predicted direction.
**Negative control.** Point a provider at a 404 URL — the synthetic fallback must engage *and the
page must say it did*. A silent fallback is the failure mode this whole milestone guards against.
Then set the latency model to 0 µs and confirm the eviction assertion collapses.

### D6 — Two tabs, minimal NFS · 3 d

**Build.** `BroadcastChannel` as the link — no server, no signalling. Synthetic latency and loss
model. A minimal NFS with whole-file caching.
**Proof.** Tab A writes, tab B reads the new content. Then set loss to 20% and assert the
retransmission path recovers. Then **cause a stale-cache read on demand** and assert the client
detects it.
**Negative control.** Disable cache invalidation — the stale read must go undetected.

### D7 — Page harness, scrubber, check runner · 6 d

**Build.** The page template, the trace scrubber over `/dev/trace`, and the runner that executes
every page's check.
**Proof.** The scrubber reconstructs a known syscall sequence from a recorded trace, and the
reconstruction matches what was recorded. The dropped-record counter is visible and non-zero when
the ring is deliberately undersized.
**Negative control.** Undersize the ring to 64 KiB and run at full syscall rate. The counter must
become non-zero **and be displayed** — a trace view that silently drops records shows a clean
picture of a broken system.

### D8 — The 35 principle pages · 14 d

**Proof.** Every page carries a check, and `--prove-failure` inverts all of them so the run must
report failures.
**Negative control.** That *is* the control — the mode exists so the lesson suite can be seen to
fail. A page whose check cannot fail is not a page.

---

## M26 — seven things a reader saw, and the one the brief got wrong · done · 2 days

Seven reader-reported items. **The last two are M25's bill and not new code's**: both were latent
from the moment the desktop became a process. Constraints **328**–**337**.

### 1 · the desktop's icons were all generic pages — now they are PNG artwork through `DL_BLIT`

`iconOf(row)` is the one expression for which icon a row has — `row.icon ?? std.iconForPath(...)` —
which the context menu spelled and the renderer spelled nowhere, so every desktop icon was a notched
page with the right id sitting unused on the row. `ICON_ART` + `ICON_ART_DIR = "/usr/icons"` and
`iconArtPath(id)` in `src/libos/std.mjs` are the artwork table, and **`scripts/mkicons.py` IS the
artwork while the PNGs are its output**, because a committed binary has no diff — `--check`
re-renders and compares bytes, so a hand-edited asset is a failing gate and not a silent divergence.

**An artwork icon is counted in `drewIcons` and NOT as a third category**, which keeps
`drewPictures + drewIcons === shownRows` true. **The budget is corrected and not exceeded**:
`DOBJ_CAP` is a per-process count. **And the second rendering is a real cost, recorded rather than
hidden** — `src/wm/icons.mjs` goes on drawing the same subjects as vectors for the taskbar, the
start menu and the jump lists, where a DOM renderer wants one; a process cannot emit SVG, so once
the desktop became a `files` process the only route from artwork to a row was PIXELS (317, 319,
D42).

### 2 · `~` was `/usr/share` at the prompt — and the brief's cause was NOT the cause

**The brief's diagnosis was a hypothesis and it was wrong.** The measured cause, from instrumenting
`defaultHome` in `src/bin/sh.mjs` on the bare URL: a **first-syscall `-EINTR`** read as "there is no
home directory", which sent every shell to the read-only base. `-EINTR` is a normal return and not a
verdict.

**The fix is `env.std.unInterrupted`, and it closed a seven-way duplication** — the retry had been
written out identically in seven programs over 14 call sites, and `std.sessionDir` was the eighth
caller and the one that earned the move, as a DEFECT rather than as tidiness.

**And the owner's decided item landed anyway, because it is correct and it is not this fix:** the
home directory is ENSURED on every writable boot. `ensureHome` installs NOTHING — it creates a name
and stops, and leaves an existing home exactly as it is, empty included — so it is not a reseed
(28). **After the seed and never before it, and the margin is one entry**: measured over the real
`src/fs/vfs.mjs`, `rename` onto an EMPTY existing directory is ALLOWED and onto a non-empty one it
is ENOTEMPTY.

### 3 · the home tree is `/home/nchafy`

**Two constants and they must be EQUAL:** `SEED_DEST` in `src/kernel/seed.mjs` and `HOME_DIR` in
`src/libos/std.mjs`. Not an evadable second copy: a process may not import kernel code, so the
kernel publishes `dest` in the boot report and `www/shell.mjs`'s `seedState` compares the two on
every boot and publishes `drifted`. A drift means every program opens a directory the seed did not
create, and the only symptom is an empty window. There is a THIRD path in the same comparison now —
the kernel's per-boot `ensureHome`, published as `fs.home`, with `homeDrift` for it.

**It was `/Users/Default` until M26** — two characters from `/usr`, side by side at the root, which
is the one distinction D40 turns on — and `/home/<name>` is the Linux answer this runtime already
half shipped with `src/skel/`. **An existing volume keeps its tree at `/Users/Default` and is NOT
migrated.**

**3a · boot reported the old tree and one command consolidated it — removed 2026-12-14.** The
owner asked for `oldhome` to go, so `legacyTree`, the boot notice, `LEGACY_DEST`,
`LEGACY_HOME_DIR`, the program and its 16-clause gate were all deleted together: a detector whose
only consumer was the notice is dead code. `git show 0b08992:bench/legacy-home/probe.py` holds the
proof and `git show 0b08992:src/bin/oldhome.mjs` the program. **A volume that still carries
`/Users/Default` is now told nothing about it**, and the unsafe `mv` the command existed to replace
is again a reader's only route — constraint 339 carries the measurement and what the withdrawal
costs.

### 4 · a `.desktop` shortcut to a location is a symlink — DONE, two of four

**The split is the spec's, and the line between them was MEASURED** (328, 329). freedesktop reserves
`.desktop` for an `Exec=` with arguments; a shortcut to a location is a plain symlink, and
`vfs.symlink` is the integrity-checked way to store a path here (309). So `Computer` → `/` and
`Home` → the session tree are symlinks created by `SKEL_LINKS` under the once-only `mkdir` gate, in
USERLAND. **`Programs` is NOT, and trying it is what produced constraint 329**: a symlink across a
mount point did not resolve, `ls ~/Desktop/Programs` answered ENOENT, and the desktop drew a generic
page with every check green. **329 is a FIXED defect now — resolution crosses mounts** (`CrossMount`
in `src/fs/vfs.mjs`, `walkCrossings` in `src/fs/mounts.mjs`, `atPath` in `src/kernel/calls.mjs`), so
`Programs` is a launcher by choice. **The Recycle Bin is neither**: the Bin is created by the first
delete, so the link would DANGLE on a fresh volume.

**And making `Computer` a symlink exposed a defect that was already there: a desktop that
NAVIGATES** (330). It was latent and not introduced — a plain FOLDER on the desktop reaches the same
branch. A desktop's chrome is suppressed (323), so it has no Back button and no address strip: a
`relist` on the `WROLE_DESKTOP` window turns the wallpaper into a file listing with no way out.
**And the proof that found it could not say so, which is a second fix.**

### 5 · a file created in the desktop folder now appears, by polling

**The cheap check was measured before it was chosen.** `dirSignature`/`markDirStamp`/`pollDir` in
`src/bin/files.mjs`, with the stamp taken in `commitRows` and nowhere else so it can never describe
a listing the window is not showing. **Both fields and not just the stamp:** `VFS.now()` is
`Date.now()`, millisecond resolution, so a create and an unlink inside one millisecond need the
entry count to separate them. `dirChanges` against `dirPolls` is the clause that tells a poll from
an unconditional rebuild, and `dirDeferred` is a change SEEN and held back because a rename or a
menu was open. **The desktop only, and the scope is deliberate:** a desktop is the window a reader
leaves open.

### 6 · the address trail drew a BACKSLASH — now it is a `/`

It was two fills drawing a backslash under a comment saying chevron, which a reader reported as
`/ \ usr \ bin`. **It is a text run now and not corrected strokes.** The width comes from
`MONO_ADVANCE_PER_PX`, **which is the opposite of the obvious source**: `advanceWidth` is indexed in
SURFACE px and that block is all CSS px (331). **No segment moved** — `crumbSegments` leaves a
`CRUMB_PAD` gap between boxes. **And the band selector was wrong twice before it was right, both
caught by the run and not by reading.**

### 7 · the desktop hid the wallpaper, and dragging an icon ended the desktop

**It was unconditional on the desktop, which is why one reader found it in one gesture.** The rig
had to be fixed before either control could run. **The wallpaper clause was wrong on its first
spelling and a control is what found it**: a white sheet reads a WIDER luma spread than the gradient
it hid (50.0 against 17.8), so `--control opaque-canvas` moves `theWallpaperShowsThrough` and HOLDS
the canvas clause.

`bench/m26-desktop/probe.py` is **the bare URL, looked at**: are the icons PICTURES, is `~` the
home, does a file touched at a real prompt appear, does the WALLPAPER show between the icons, does a
DRAG of one leave the desktop alive, and does the icon go where it was put? 15 of 15. **It exists
because the whole suite was green through SEVEN defects a reader saw by opening the page**
(`docs/PRACTICES.md` P12) — and then through an EIGHTH: the icon not moving at all. Six controls,
each moving a declared subset, `--prove-failure` running all six at once.

**`--negative arrange-needs-bytes`** is the arrangement back on the data path, so an icon with no
bytes to offer cannot be moved: **4 / 56 on m14, and the narrowness IS the finding** — every other
drag clause on that page drags a `.desktop` file, the one desktop row with bytes, so it was green
while half the shipped icons could not be dragged anywhere.

**Intermittents, recorded and not re-run to green** (P11). Several were seen across these slices;
the one that is explained is a type gesture waiting on a batch count, where two of three driven
keystrokes had not been consumed when the page read the strip. The rest are recorded without a
cause.

`m23` / `aRealClickOnASegmentNavigated` SEEN AGAIN, 2026-12-15, during the editor's close-dialog
slice. Full suite red at 10.16 s; `--only m23` green at 10.18 s, 47 expectations, on the same tree —
the signature P11 already records for this clause, duration included. Two readings make it neither
pre-existing nor the slice's: a second worktree two commits off `8b83562`, touching none of
`src/bin/files.mjs`, had it GREEN at 10.08 s in a 38-of-38 sweep, and the slice's own diff reaches
only `src/bin/editor.mjs`, `www/m9.html` and two bench files. The failing account carries the shape
worth capturing next time: `crumbs` held a single `/` segment while the drawn `texts` already read
`/ usr / share`, which is a sample taken before the crumb row settled rather than a navigation that
did not happen.

`m32` / `thePaneSaysWhetherAProcessIsIdle` and `m37` / `a paced run met its pace` (with its two
sibling pace clauses) seen together, 2026-12-16 22:43, during the pin-gesture slice. One full suite
red — m32 at 4.57 s over 60 expectations, m37 at 13.46 s over 41 — and `--only m32 --only m37` green
on the same tree at 3.33 s and 7.25 s. **Recorded and NOT reported as the answer**: the same suite
was 38 of 38 fifteen minutes earlier, and the only edits between the two runs were three
comment-case changes and two integer constants in `scripts/check.py`.
**The cause is NOT established and the isolation pass does not establish it** — P11's own m7 row is
the case where that test said the wrong thing. What is on the record is the shape. m37's figures are
the pace itself: `lateFrames` 72 of 72 frames, and the UNPACED run slower than the paced one
(26.59 fps against 29.38), which inverts the relation two of its three failing clauses assert. m32's
account carries `procs: 2` with `verdict: 'live'`, so the pane had no idle process to say anything
about — a clause that needs a second process to be parked, in a suite where what else is running is
the variable.
**Neither subsystem is reachable from the slice's diff**, which touches the item record, the two
`win_items` re-maps, the start menu's rendering and M22's proof; m37's clauses read frame timings and
m32's reads a process census, and neither reads published rows. That is a plausibility argument and
is written down as one.

---

## M27 — the environment, and the two calls that were NOT added · done · 1 day

**The brief's premise was measured first, and it was FALSE.** The unit was told a process has no
environment; `grep -c "env_get\|env_set"` is what answered the real question. **What was a real gap,
and its shape was not the briefed one either.**

**What exec would cost — COSTED, NOT built.** Three rig defects are recorded, because each one
produced a GREEN or a plausible red.

31 expectations. See `bench/m27-env/proofs.html` and the check's own registration for the clause
list.

---

## M28 — a file from the reader's own computer · done · 1 day

22 expectations over the landing page, with `stage-freed-early` and
`refusal-counter-undeclared` as its controls.

**A kernel panic shipped in this milestone and lived in `main` for a week (351).** `82f4e7c` split
one refusal counter into four and typed `r` for `at`; reporting a single refused file was a
`ReferenceError`, and `handle()` turns a throw into `panic`. `-ENOSPC` is the first arm and the only
one a drop that LANDS ever runs, so every clause here was green over it. The gesture that reaches it
is two files of one name in one drop — `#stageOne`'s docstring had already named that case as
reader-reachable, and no check made it. Two clauses now do, and
`bench/m28-upload/probe.mjs --control broken-counter` is the same world under node with the subset
declared per clause. The same measurement found `stats.refusedLongName` DEAD, recorded in 351 rather
than asserted.

---

## M32 — `strace`: the teaching arm is a PROCESS, a snapshot you step through · done · 1 day

**The second ask replaced the first design, AND `top` is why.** The window shipped as a live tail
that refreshed every second, and the owner's correction was *"i want strace to be human readable. we
should provide a snapshot view where i can look through what's going on step by step. then i should
be able to go into a given process and see what is running in it at any given step. doesn't need to
be live tracking like top/top."* In the same breath **`top` was renamed to `top`** — the
Linux name for the thing that does live sampling — and once that program has the name, a second
live view is the duplicated half. What a trace affords that a sampler cannot is HISTORY, and history
wants a cursor.

**A step is one record, and that decision is what makes the third sentence answerable.** The kernel
writes two records per syscall, so the trace is a log of state transitions rather than a list of
events — and replaying records 0..i RECONSTRUCTS, for every process, whether it is *inside* a call
at step i and which one. `stateAt` is that replay. A pair would have hidden exactly the state worth
seeing: between an enter and its exit a process is PARKED, and `read` entered at step 86 and still
open at 91 is five steps of a process waiting, which a one-row-per-call view draws as one line.

**And freezing removed a whole class of defect rather than only answering a preference.** The live
version fought itself, measured: a trace window moves on its own, so a selected call lapsed out of
it about once a second on a busy desktop and the selection jumped to the newest — which also reset
the lesson a reader was half way through. A frozen snapshot is an index into an array that cannot
slide.
**It also removes the observer effect from BROWSING**: `stepCalls` is **0** and is published as a
figure, because every step is arithmetic over bytes already in hand. The snapshot is paid for once —
measured at 39 calls — and the trace is read FIRST so the `/proc` walk that follows is not in the
window it annotates.

**Human readable is a clause and NOT a taste.** The version this replaced drew `SEQ PID NR NAME KIND
R0 EXTRA T` — the record's layout rather than a reading of it. A row is now the call itself, written
as code: `read(fd 7)` … `return read(fd 7)` returning 64 in 14.0 µs, `return open` giving `EROFS`.
A narrating verb — `calls read(fd 7)`, `read returns` — is budget spent telling a reader of a trace
what a syscall is, so there is none; `return` is the one word, and it is what keeps the two rows of
one call from reading alike where `--text` has no colour. The exit's argument comes off the PAIR
(`pairCalls`' `arg0At`), an exit record carrying the return value where the argument would be. An
argument is named ONLY
where the ABI fixes its meaning, and `ARG0_IS` omits the rest rather than guessing — `open`'s first
argument is a pointer into the shared buffer, so printing `open(99999)` would be a number with no
referent dressed as an argument, which is the defect `top` refuses a CPU column for.

Measured on the proof page: **256 records, 129 enters, 109 of them this program's own (43%), 3
processes, cursor at step 255, the step's process inside `open`, snapshot 39 calls, stepping 0.**


From the owner's ask: *"implement the teaching/traceability/observability arm of web-os. make sure
it is something that is accessible by the operating system itself. in my eyes it should be an
strace."*

**The one-line answer to "why a program and not the 35 pages option D specifies".**
`docs/LEARNING-MODE.md` §1 makes a strong claim for these views — *"The views prove the boundary.
Every view is an ordinary userland process using the same syscalls as any app. If the debugger needs
a privilege it cannot express as a normal syscall, the boundary is fiction."* — and then specifies
**web pages**, which cannot be evidence for it. A page is not a process: it runs in the window agent
beside the kernel's Worker and can be handed any structure the host chooses. So the arm is
`/usr/bin/strace`, reading `/dev/trace` and `/proc` with `open`, `read` and `close` — what `cat`
does — and PROOF 4 below is that sentence as six clauses. **This is §1's own argument carried one
step further, not a departure from it**; §7's page template is rendered *inside* the OS instead of
in a browser tab, field for field.

### The probe ran first, and four of its findings changed the design

`bench/m32-strace/probe.mjs`, against the REAL `TraceRing` and the REAL `renderTrace` under plain
node. Every one of these is a way a trace viewer draws a clean picture of a wrong reading:

1. **The view is a window, NOT a log.** `/dev/trace` renders the newest `TRACE_RENDER_LIMIT`
   records of a 524,288-record ring. The census says so on screen, always. It was 256 records —
   **0.049%** — and is now DERIVED from `MAX_INLINE`: see §The fifth figure, spent, below.
2. **The rendered row omits `callid`.** The 32-byte record carries `TR_CALLID`; `renderTrace` does
   not print it. So the join is by `(pid, nr)` over open calls — correct for every overlap this
   kernel can produce, since a process is parked in the one call it issued — and the limit is
   **declared** in the program rather than hidden.
3. **An orphan exit gets no duration, and the naive reading invents `0.0 µs`.** The orphan is the
   oldest row a wrapped window has, so dating it from the window's start is its own stamp minus
   itself. A `0.0 µs` cell reads as a call that returned instantly; a withheld figure reads as one
   the window cannot account for. **The probe's own clause asserted a POSITIVE invented duration and
   was falsified by its first run** — which is how the zero was found.
4. **Two losses, AND `dropped` sees only one.** The ring's `dropped` counts records it overwrote. A
   reader sampling slower than its window is wide loses records the ring never dropped: measured,
   **256 missed while `dropped` read 0**. `seq` closes it. Both are drawn — and the reader's own
   trim is a THIRD, so three are drawn now, each only when there is one to report.

### The fifth figure, spent

**It was measured and deliberately NOT spent when M32 landed**: 740 worst-case rows fit
`MAX_INLINE`, so 256 was **34.6%** of what one reply can carry — a free 2.9x more trace, held back
because `TRACE_RENDER_LIMIT` is a shared constant two of M3's proofs read and an M3 regression would
have arrived attributed to M32.

**The owner spent it, asking the question the figure was hiding: why are records being lost at
all?** They are not the ring's loss and not the trim's. `/dev/trace` served 256 records and `strace`
samples every 500 ms, so anything busier than 128 syscalls per half-second scrolled past the window
before the reader saw it, with `dropped` reading 0 throughout (353).

`TRACE_RENDER_LIMIT` is now `(MAX_INLINE - TRACE_HEAD_MAX) / TRACE_ROW_MAX`: **693 records, 94 B per
row, 346 complete calls — 2.7x the old window at 93.6% of the reply.** Widening is the only fix that
costs no syscalls; sampling faster would add the observer's own calls to the trace it reads.

**Two derivations of the row bound were wrong before one was right, and the probe caught both.**
Adding up eight guessed field widths came out 6 B short — `t` is `toFixed(3)` on a month of uptime,
14 B — which put the limit **7.3% past `MAX_INLINE`**. Bounding `nr` and `pid` by the largest values
that exist today came out 2 B short: right about this system, wrong about the record. The renderer
BUILDS its worst row now, `bench/m32-strace/probe.mjs` builds its own independently, and
`the kernel's own row bound is not narrower than this measurement` is the clause that keeps them
from converging on one mistake.

**And the raise found a fixture that measured nothing.** Three orphan clauses passed by PARITY: they
dropped one rendered row to land on an exit, which only works while `records - limit` is even. At
693 they reported `0 orphan exit(s)` — green arithmetic over an empty subject, with the pairing code
untouched and correct. `atExitEdge` advances to the oldest exit by LOOKING, and a new clause asserts
the fixture got there. **A fixture whose subject depends on a constant it does not own goes quiet
when that constant is tuned**, and only the tuning reveals it.

**And it found two negative controls resting on the desktop being busy.** `--negative naive-pairing`
reported *"m32 recorded 'no orphan exit is ever given a duration' and it HELD under this control"* —
proving nothing over a tree it had correctly altered. The coupling is the same one: the control
needs an orphan, an orphan needs a lost enter, and a 693-record window on a quiet page loses none.
So `strace --window N` is a declared control flag — it narrows this reader's own window and lands it
on an exit, which is the only route to an edge, because a process cannot ask `/dev/trace` for a
narrower limit. `www/m32.html` passes it in EVERY world: a control can only move a clause the base
world states for a real reason.

Three things came out of wiring it, none of them about the flag:

1. **The page read a census two captures stale.** `runs` is newest paint last and the search was
   `find`, so every census clause read the line drawn by the FIRST capture — before any loss could
   have happened. It takes the newest paint now.
2. **The loss line had no clause in the loud direction at all.** *"No loss is reported when nothing
   was lost"* is a disjunction a reader at an edge satisfies by its first term. The silent half is
   `bench/m32-strace/drive.py`'s, over the bare URL where nothing is lost; the loud half is the
   page's, where records provably were. **Neither half compares one phase's figures to another's
   pixels**, which a biconditional over them did (`docs/PRACTICES.md` P15).
3. **`--negative no-census` grew a fifth label.** Under a cap the reading always loses records, so
   suppressing the census hides a loss that HAPPENED — which is D7's own sentence rather than an
   extra casualty. Both declarations caught their own staleness and exited 4 rather than passing.

The first cap tried was 24 records and it was too small, measured: the reading came out
`24 of 24 records are mine`, so the anatomy pane held one process and had no idle one to name. 120.

### And the browser corrected the arithmetic

`windowCalls <= 128` was red at **130** on a real desktop. 128 is the number of *complete* calls 256
records hold; the window's **edge splits pairs**, so an orphan exit and an in-flight enter are each
one row from one record. A window of N records carries between N/2 and N rows — measured: 256
records, 130 rows, 3 enters lost, 3 in flight. The program's header, `/usr/doc/strace.txt`, the
lesson and the probe all carry the correction.

### The lessons are files, and the syscall map is derived from them

`/usr/lessons/<subject>.txt` (`std.LESSON_DIR`), one per subject, each naming the calls it covers in
a `calls:` field — **so the program holds no syscall table at all** and a subject cannot come to
disagree with the calls it claims. freedesktop's own rule for a menu, where the listing is built
from files on disk. The audit: **12 lessons claim all 65 syscalls the ABI names, each exactly
once**, so no row the stream can draw is unexplained.

**Two axes, and collapsing them is the defect.** `verdict:` is about the system — `live`,
`partial`, `inverted`, `absent` (§7) — and `honesty:` about the view — `instrumented`, `emulated`,
`simulated` (§2). Both are drawn, so a view cannot present a model as a reading or a gap as a
feature. **The two `absent` lessons are the most valuable in the corpus**: a teaching tool that
documents only what it has is a brochure, and `scheduling` and `virtual-memory` are where this
system's honesty lives. `no-fork` is the `inverted` one.

**`absent` does NOT mean "claims no syscall", and the probe falsified that clause too.**
`scheduling` is absent as a mechanism and still claims `sched_yield` and `clock_nanosleep`, because
those calls exist — and that pairing is the best row in the corpus: a reader who selects a real
`sched_yield` and is told the scheduler it belongs to is absent has learnt something no
pin-only page could tell them. What justifies the `[`/`]` pin is narrower: two lessons claim no call
at all and are unreachable from the stream without it.

### The observer is in its own window

Reading the trace costs syscalls and those syscalls land in the ring being read. Measured on the
proof page: **93 of 130 calls in the window were the observer's own (72%)**; on the live desktop,
55 of 131 (42%). `f` hides them and **does not give the window back**, because the filter runs in
the program after the ring was written. That is the lesson, not a shortcoming — and it is also the
one clause a page-side view could never satisfy, since a page's reads are not syscalls and would
appear in no ring.

**Proof.** `scripts/check.py --only m32` — **53 expectations over 6 proofs in 2.8 s, all green**.
`--prove-failure` inverts all 53 and every one fires. Two of the six proofs are the redesign's:
`steps` asserts that a step is a record, that the cursor opens on the newest one and that the rows
are SENTENCES (the clause the numeric-column version would fail), and `processes` asserts that the
pane names the step it describes, lists the processes the trace had seen by then and offers the
drill-down. It asks for **no driven gesture**
(`www/m19a.html`'s shape): every clause is about what the program read and what the renderer drew on
its own. **Two phases**, because an account arrives on a process's DEATH and `reapPid` takes its
window with it (`www/m23.html`'s measured shape) — phase 1 runs `strace -c 1200` to completion and
reads its result row, phase 2 leaves one running and reads `Surface.runs`, the renderer's own record
of what it put on the canvas.

`node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m32-strace/probe.mjs` — **40
clauses**, the arithmetic and the corpus audit, no browser. Eight of them are the redesign's two
algorithms: `stateAt` is scored against a fixture whose answer is known by construction — including
**two processes inside a call at one step**, the state a pair hides — and `sentenceFor` is scored on
the three things that make a row readable: an errno by name, an argument named where its meaning is
fixed, and **nothing said where it is not**. `python3 bench/m32-strace/drive.py --gestures` — **11
clauses with real keys**, and they drive the feature rather than its edges: Left walks one record
back and Right returns (two clauses, because a key that moved in one direction only would satisfy
one), Home and End reach the ends, **Enter goes INTO a process** — measured, the title became
`desktop.mjs(1) — step 4 of 256` — and Escape comes back out. `scripts/cdp.py` gained `Home` and
`End` rows to drive it, which is the same shape as the `F1`-`F12` rows `scripts/bidi.py` gained for
M20. A layout pass runs on every invocation and is not behind a flag: it reads every run out of
`Surface.runs` and asks whether two share a baseline and overlap, or leave the surface. It caught
the redesign's own first defect immediately — the lesson prose was wrapped at one type size and
drawn one point larger, so every line ran about 10% long and off the edge (`x=[16,1634] outside
[0,1536]`).

**The second engine, and it is the page's own clauses rather than a second opinion.** `python3
bench/m32-strace/firefox-strace.py` — **47 of 47 in Firefox 156 at dpr 1**, with the bare URL
reaching `live`, and `--prove-failure` moving exactly the two census clauses there too. The ratio is
the point: Chrome drives this suite at **dpr 2** and Firefox defaults to **1**, which is precisely
the shape that cost M11 a blur band placed at a constant offset and M12 an assertion on a dpr-2
window count. The census line comes back byte-identical, and the PROOF 1 clauses read
`Surface.runs`, so a text op that drew differently here would have turned them. The bare URL half is
`www/m17.html`'s lesson: that page threw before it rendered in BOTH engines while every `?proofs=1`
run stayed green (constraint 301).

**Negative controls.** Each moves exactly its declared subset:
- `--negative no-census` — **2 of 53**. D7's own control, in its words: *"the dropped-record counter
  must become non-zero and be displayed — a trace view that silently drops records shows a clean
  picture of a broken system."* The drawn census visibly loses `ring dropped 0 · I missed 0` and
  **everything else holds**: the trace is still read, paired and drawn.
- `--negative naive-pairing` — **1 of 53**, the narrowest in this check. Scored on `orphansDated`
  and not `orphanExits`, which is why there are two counters: an orphan EXISTS in both worlds and
  only one of them dates it.
- `--negative no-isolation` — UNMEASURABLE as declared, with gate N3 reading the page's own
  refusal. The arithmetic survives it: the node probe needs no isolation.

### What the critic found, and the one finding that is bigger than this milestone

A `/code-review high` pass over the diff returned **12 findings; 11 were real and are fixed, and the
first one is a defect in code this milestone does not own.**

**`DLT_ELLIPSIS` AND `maxWidth` are declared in the ABI and the renderer never reads them.**
`src/abi.mjs` says of a `DL_TEXT` run that "a5 is read only under `DLT_ELLIPSIS`, where it is the
run's maximum width in surface px". `src/wm/surface.mjs`'s text path is a bare
`fillText(got.text, op.a0, op.a1)` and nothing there touches `op.a5` for a text op at all — so
**every `maxWidth` in every program bounds nothing.** `src/bin/files.mjs` passes the flag at nine
sites and its own comment calls it "the ABI's answer to 'this run may be wider than the room it
has'"; `src/bin/editor.mjs` and `src/bin/img.mjs` pass it too. **Explorer's columns overflow
today**, and a reader with a long filename sees it. That is not this slice's to fix — it is a
renderer change under every drawing check in the suite — and it is recorded here with its address
rather than left in a review transcript. `strace` clips its own strings (`clipTo`) so it is correct
either way, and if the renderer learns the flag nothing in this window moves.

**The overlap it caused here, measured:** at dpr 2 the verdict run `live here · instrumented view`
occupied x=[479,828] and the citations run x=[485,1280] — **the same baseline, on top of each other,
for eleven of the twelve lessons** — and the key line ran 20 px past the surface edge, cutting its
own trailing path. The citations have their own line now and every run is clipped by the program.

**And the fix for it became a check, which found a second defect the suite had passed over by
luck.** `bench/m32-strace/drive.py`'s layout pass reads every run out of `Surface.runs` and asks
whether any two share a baseline and overlap, or leave the surface. It immediately caught
`2340 (enter lost)` — 17 characters in a `RESULT` column priced for 16.5 — running into the
right-anchored `us` column. **Intermittent by construction**: only an orphan exit produces a result
cell that long, so the first clean run had already passed over it. The grid is repriced
(`RESULT` moved from `fromRight: 110` to `188`) and every cell and header carries a `max` in
characters.

`--control overlap` is that pass's negative control, as served bytes: it puts the citations back on
the verdict's baseline and **moves exactly one clause while all 33 proof clauses stay green**, which
is the whole argument for the pass existing — the account is right about every figure while the
pixels sit on each other.

**The other ten, each fixed:** the lesson pane re-wrapped the corpus's own hard line breaks into
alternating 91-and-7-character lines (a paragraph is a BLANK line now, not every `\n` — 27 readable
lines where there were 43); `/usr/doc/strace.txt` pointed readers at `/usr/doc/lessons/`, which is
ENOENT; the anatomy pane could not parse `/proc/mounts`, which is tab-separated with no colon, so
two lessons drew a bare path with `anatomyFields: 0` beside `anatomyOk: 1`; `--prove-failure`
returned 0 even when the base run was red, and that command is m32's registered `control_address`;
the `naive` control's UNMEASURABLE escape fired on ANY page note, including `stageDesktop`'s own
`home:` and `seed:` ones; `www/m19a.html` carried two JSDoc blocks on one constant with the first
one's numbers stale; `lessonPathFor` was a dead export claiming to be the one place a path is
spelled (the program routes through it now); **`selectedSeq = 0` was both the "nothing selected"
sentinel and a real record number** — `TR_SEQ` counts from zero, so a reader on a bare kernel could
select record 0 and have the selection yanked a second later (`NO_SELECTION = -1` now);
`bench/m31-fhs/probe.py`'s own prose counted 35 programs and 3 help files; and `WPTR_UP` was
imported and unused.

**One finding is recorded and NOT fixed, because it is latent and inherited.** `check_landing`'s
doc-`cat` loop now reads 339 lines into a terminal whose scrollback is capped at 400
(`src/wm/terminal.mjs` `MAX_LINES`), and `_m15_type` slices the screen by character offset — so once
trimming starts it reads the wrong window and reports a readable doc as unreadable.
`src/doc/strace.txt` contributed the last 118 lines. A fifth doc file crosses it. It does not fire
today.

### `top` IS `top`, and the rename is 230 references across 39 FILES

The program is `src/bin/top.mjs` and the mount row is `/usr/bin/top`; `TOP_METRICS` is
`TOP_METRICS`; the help file is `src/doc/top.txt` and the bench driver `bench/m14-shell/top.py`.
The four old paths are not written here as paths, because `scripts/check_links.py` resolves every
one it finds and a milestone that cited its own deleted filenames would fail that gate — which it
did, and the three it named are why this sentence is phrased this way. **The WINDOW is still titled
"Task Manager"**, which is this project's dual identity rather than a missed reference: a Windows 7
surface over a Linux-shaped runtime, so the binary in `/usr/bin` takes the Unix name and the frame
keeps the one a reader of that desktop expects. One line reverses it if that reads wrong.

**The committed result JSONs were deliberately NOT rewritten.** `bench/m19a-seed/results-*.json`,
`bench/m22-pins/results-*.json` and `bench/m31-fhs/tree-headless.json` are recorded measurements —
what the tree was when the number was taken — and editing them to match a later rename would be
forging evidence. They say `top` and they are right to.

### What this change found in code it did not own

- **A latent silent-pass in `check_m19a`.** Its clause read `verify.dirsMissing.length` as a COUNT,
  and `bench/m19a-seed/program.mjs` truncates that list at **8** for diagnostics. With seven base
  directories the two agreed; `/usr/lessons` made eight — exactly the cap — and a ninth would have
  left the figure at 8 and the clause passing against whatever `BASE_DIRS_DEEP` said. The program
  publishes `dirsMissingCount` now and the clause reads that.
- **`/usr/doc` has a checked contract and the corpus broke it.** `scripts/check.py` walks EVERY
  `doc/` row, requires a `KEYS` block, derives a program name from the filename and pairs the set
  against programs calling `docPathFor`. Twelve lessons under `doc/` made that clause Unmeasurable.
  `USR_ENTRIES`' own rule already prescribed the fix: a new subject is a top-level directory.
- **`MONO_ADVANCE_PER_PX` was a second copy waiting to happen.** `strace` wraps prose to a pixel
  width and became its second reader, so it moved to `src/abi.mjs` — the only module two programs
  may both import — with `FILES_METRICS` re-exporting it.
- **A result row's `win` and `fd` are not a program's to name**, and a process spawned with no fd
  map gets **fd 0** for its window. A clause reading `fd > 0` was red on a healthy program.

### The third and fourth asks, and the harness defect the second of them exposed

**The owner asked for three things and each one was a design question rather than a label.**
*"'what happened' should be renamed to operation. i should also be able to scroll through all the
steps, including the ones since opening strace. we should have a timeline bar that let's us scrub
through time."*

1. **`WHAT HAPPENED` -> `OPERATION`.** The column header and the man page, and
   `src/doc/strace.txt` is where the sentence grammar is documented.
2. **The history grows and the view stays frozen, which is NOT a contradiction but it had to be
   built as one.** `/dev/trace` renders only the newest 256 records, so a program that read once
   could never show the step a reader was on a minute ago — the records are *gone from the
   rendering*, not from the ring. So capture continues on a **500 ms** timer and APPENDS records
   whose `seq` is new, up to `HISTORY_MAX` = **20,000** (3.8% of the ring against one reading's
   0.049%); what is trimmed off the old end is counted in `trimmed` and drawn as a THIRD loss,
   because it is this program's loss and neither the ring's nor the sampler's. **Browsing is
   untouched by an append**: the cursor, the scroll, the mark, the drill-down and the pinned lesson
   are all a reader's, `openedAtStep` is published so a clause can assert the cursor did not move,
   and `stepCalls` is still **0**.
3. **The timeline is an inverse pair, and one direction is exact only while the steps fit the
   TRACK.** `xOfStep`/`stepAtX` are declared partners, the same pairing `cellBox`/`cellAtPoint` and
   `columnBoxes`/`columnAt` make. Measured: `x -> step -> x` is stable for **every** pixel of the
   track (467/467 at 500 records, 987/987 at 20,000), and `step -> x -> step` is exact only while
   there are no more steps than pixels (50/50 at n=50; **987 of 20,000** at n=20,000). That is
   stated on the metric rather than discovered by a caller: a scrub is a pixel asking for a step and
   is always honest; a step asking for its pixel quantizes, which is what a 20,000-record history on
   a 987 px track means.

**The fourth ask split the window into an instrument and a tutorial.** *"the top blurb of 'x of x
records are mine...' should be removed, the info blurb at the bottom should be separated. perhaps we
can have a `--learn` view of strace that provides descriptions of things."* So `--learn` carries the
lesson band AND the observer census, and the plain view carries the timeline, the steps, the
processes and the anatomy line. The division is not cosmetic: the census and the lesson are both
claims about the observer and the teaching, while everything else is a reading of the system under
observation. **The integrity half was NOT deleted with the blurb** — a loss draws `RECORDS LOST` in
warm orange in every view, and is silent when nothing was lost, which is a better reading of D7's
rule than a permanent `dropped 0` a reader learns to stop seeing. The loss SEMANTICS stay scored
where they can be produced on demand (`bench/m32-strace/probe.mjs`: 256 records missed while the
ring's `dropped` reads 0).

**And the layout pass was scoring a window that does NOT draw the band it was written for.** That
pass exists because a critic found two runs on one baseline in the lesson band, and it navigated to
the bare URL — which, correctly, does not pass `--learn`. So after the split it read a view with no
lesson in it, and **`--control overlap` patched a line nothing rendered and reported PROVING
NOTHING**: the control caught a defect in the harness rather than in the program. It reads BOTH
views now, keyed by `(view, baseline)` so a run in one can never be compared against a run in the
other, and the plain view is kept because its key line is a different string. Two further things
fell out of fixing the patch, and both are the rig-honesty rule arriving twice: a patch naming
`right` — the step list's anchor, which is `listRight` — threw at module evaluation and the page
never reached a terminal state *at all*; and a patch spelling `DLT_ELLIPSIS` threw for the same
reason, because the program stopped importing a flag the renderer never read (355). The control
serves the GEOMETRY alone, left-anchored on the verdict's own baseline, which overlaps by ~190 px
for every lesson in the corpus — a right-anchored one cleared the verdict by about nine pixels on
the current longest citation line and so would have passed by luck.

**Two stale control declarations were caught by the controls themselves, in both engines.**
`no-census` declared the two loss clauses, which the silence removed; `bench/m32-strace/drive.py`
reported `BROKEN DECLARATION` and exited 4, and `bench/m32-strace/firefox-strace.py` reported
`PROVED NOTHING` and exited 4. Neither was found by reading.

**What is owed.**
- **`src/doc/strace.txt` is the longest help file in the OS and it sits against a budget nobody had
  written down.** `check_landing`'s *every program's help file is readable at a real prompt, keys
  and all* reads what the TERMINAL still holds, and `src/wm/terminal.mjs`'s `MAX_LINES` is 400 —
  of WRAPPED lines, so a 100-column source line costs two. Measured: at **177** source lines the
  first six key rows had scrolled off and the clause went red naming them; at **161**, four; at
  **149** it is green. The clause derives 31 rows from this file (every two-column line, not only
  the `KEYS` block), so a new flag or loss row costs budget too. The proper fix is a pager — `less`
  does not exist here — and until then the clause is what catches the next addition, which is the
  right place for it rather than a comment in the file.
- The render limit: 256 against the 740 that fit, measured and unspent (above).
- **`top` and `strace` now hold a third and fourth copy of `UNKNOWN_CELL`**, and `CLAUDE.md`
  §Known second copies carries why the move to `src/libos/std.mjs` is blocked.
- The corpus covers the 65 syscalls and **not** `docs/LEARNING-MODE.md` §8's 35 subjects. Twelve
  lessons is where the syscall table ran out, not where the teaching did.
- A desktop ICON. `strace` is reachable from the Start menu (asserted with a real click by
  `check_landing`, whose launchable set is DERIVED from `OPENS_OWN_WINDOW`), from a prompt, and the
  lessons are files `cat` and the file manager open — so "accessible by the operating system
  itself" is met three ways. A `.desktop` launcher in `/etc/skel` is deliberately NOT added: the
  copy is once-only and gated on `mkdir`, so it would reach fresh volumes only, and it moves
  `_landing_shortcuts`' expectations and the first-run desktop. A decision, not an oversight.
- **A Firefox gate exists and is green** (above), so the five-milestone class is covered — but it
  drives the PROOF page and the bare URL and NOT the gestures. `]`/`[`, the wheel's two panes and
  `f` are Chrome-only, and `scripts/bidi.py` can drive all three (`press`, `wheel`, `held`).
- `--naive-pairing`'s world needs a WRAPPED window; on a quiet page the clause cannot turn, and the
  deterministic world is the node probe's. The page records a note when that happens.

---

## M35 — the touchscreen is A DEVICE, AND A phone shell maps windows maximized · done · 1.5 days

**The ask.** Make web-os mobile friendly, with the same behaviour as the desktop.

**The second half of that sentence is the whole design.** "The same behaviour" rules out a mobile
mode — a second set of widgets and a second input path — because two paths diverge and the
divergence is found by a reader. So nothing below is a new interaction: a long press IS a right
press, a one-finger drag IS a wheel, and the ABI gained **nothing**. No syscall, no `WEV_*`, no flag
bit. That was the test the design had to pass, and `docs/DECISIONS.md` **D48** is the argument.

### What was measured FIRST, on the bare URL at 390x844 / dpr 3 with touch emulation

Six readings, every one of which changed the design. Chrome 158 headless, `bench/m35-touch/probe.py`
and the throwaway recon that preceded it.

| What | Reading | Constraint |
| --- | --- | --- |
| A caption swipe of 150 px | `pointerdown`, **ONE** `pointermove`, **`pointercancel`** — window
moved **2 px**; `stats.pointers` 3 | 365 |
| ...with `touch-action: none` on the frame | nine `pointermove`s, no cancel, window moved **150
px**; `stats.pointers` 13 | 365 |
| The eight resize grips | `n` 4 px, `s`/`w`/`e` 6 px, four corners 10x10 | 366 |
| A 1.2 s hold on the desktop | `stats.contextmenus` **0** — no engine synthesises one | 367 |
| A committed finger drag | **no `mousedown` at all**, so `WPTR_MOVE` with a button held and no down
| 367 |
| The terminal at boot | `x 176, w 390` on a 390 px viewport — **176 px reachable**, 4 of 8 grips
off-screen | 369 |
| Editable elements in the live document | **ZERO** `input`, **ZERO** `textarea`, nothing
`contenteditable`; `activeElement` a non-editable `PRE` | 370 |

**`touch-action: none` is the single biggest lever and nothing in the gesture's own code was
wrong.**
`src/wm/window.mjs` needed NO change — `#startDrag` and the eight grips were already `pointerdown`
gestures a finger satisfies, and the browser was taking the stream away for panning. **It goes on
the FRAME and not on the desktop**, because the value is intersected up the whole ancestor chain: at
one level higher it is final, and it would take the taskbar band's own swipe away. The band keeps
`pan-x`.

### What was built

- **`src/wm/touch.mjs`** — the translator, and the layer Linux calls `libinput`. `TouchTrack` is a
  reducer over samples that reads no clock and touches no DOM, which is what makes every branch of
  it checkable under plain node. Five decisions: tap, long press, scroll, press-drag, undecided.
  The three thresholds are **cited and not measured**, because they are platform conventions rather
  than properties of this machine — GTK's `gtk-long-press-time` 500 ms and `gtk-dnd-drag-threshold`
  8 px, WCAG 2.2's 44 and 24 CSS px.
- **`src/wm/winhost.mjs`** — `#wireTouch` on `win.bodyEl`, the same element the wheel already uses,
  so one route covers both content modes. It DISPATCHES real mouse and wheel events rather than
  building records, so a process's record comes off the same line of code a mouse's does. And
  `#softKeys`, one 1x1 `textarea` per window, with `#focusKeyboard` as the one place "where does the
  keyboard go" is decided — asked per focus and never cached, because a reader docks a keyboard.
- **`src/wm/aero.mjs`** — `touch-action` on the frame and `pan-x` on the band; `user-select: none`
  on
  the desktop so a hold does not raise the platform's own selection handles over a process's pixels;
  and the coarse-pointer grip rule.
- **The phone layout** — a normal window on a work area too small to float one is mapped
  **maximized**, which is Phosh's answer and not an invention. The host **ASKS** through `askState`
  and the kernel answers (constraint 226).

### The overload, stated where it can be seen

A finger has one drag and the window body spends it on scrolling, because that is the only scroll a
finger has. So the long press carries two meanings — lift without moving and it was a menu, move and
it was a grab — resolved on MOVEMENT and not on time, which is how Android and GNOME Files resolve
the same conflict. **The menu fires on the lift**, which costs a reader feedback during the hold and
buys the absence of a dismissal path. `bench/m35-touch/probe.py`'s `long-press-off` control is what
makes the price visible: it moves **six** clauses and not two, because a threshold no reader can
reach takes the rubber band away with the menu, and the window menu and the jump list with it.

### the proof and the negative controls

**`bench/m35-touch/probe.mjs`** — 57 clauses under plain node, importing the module that ships.
Four controls, each moving exactly its declared subset, and each failing if it moves one more or
one fewer:

| Control | What it is the world of |
| --- | --- |
| `slop-is-zero` | 2 clauses. A press is a drag at once, so no hold survives one sample of jitter |
| `hold-never-marks` | 4 clauses. The threshold goes to an hour — constraint 367's world. **Its
first spelling was `Infinity` and moved NOTHING**, because the constructor takes an override only
when `Number.isFinite`: a control that silently ran the clean world with every clause green, caught
by the subset scoring |
| `fill-by-window-size` | **1 clause**, and that is the finding. The superseded implementation kept
verbatim — the code that was really here and really wrong, which beats an invented mutation
(`bench/m21-bin/sidecar.mjs` is the precedent) |
| `end-ignores-elapsed` | 8 clauses. `TouchTrack.end`'s superseded body, which read only the mark
`tick` leaves. The one control a browser could not have stood in for — see below (374) |

**`bench/m35-touch/probe.py`** — 31 clauses in a real Chrome over **TWO viewports**, and the second
one is not an extra for completeness. A phone's windows are maximized and
`.is-maximized .window-grip` is `display: none`, so the coarse-pointer grip rule is **unreachable
from the phone phase** and a clause there would be scoring a hidden element. The tablet phase
(1024x1366, coarse) is where a resize grip and a caption drag exist at all. Eight controls, all
exact: `no-touch-action` (3 clauses), `no-soft-keys` (2), `no-fill` (3), `long-press-off` (6),
`grips-grow-inward` (3), `no-tap-pair` (1), `no-click-swallow` (1), `no-chrome-hold` (3).

**The order of the phone phase is forced and is NOT A CONVENIENCE**, and the first draft of the gate
got it wrong: on a phone the terminal covers the desktop, so the desktop's gestures are unreachable
until Show desktop minimizes it, and the double tap opens a window that covers it again. Five
clauses were red and every one of them was a gesture delivered to the wrong window. The rig now taps
**Show desktop**, does the desktop's gestures, and raises the terminal **from the taskbar** — which
is how a phone shell works and therefore how it has to be driven. `DESK_PAPER` walks candidate
points
and returns one where `elementFromPoint` really lands on the desktop frame, because on a phone the
desktop's rect is the whole viewport and a point inside it is usually inside something else.

**The rig itself is gated.** Each phase asserts its own device — a coarse primary pointer at the
width that phase is about — and declares FATAL otherwise, because a run at the wrong viewport would
score every clause and be about a different machine.

**And a hit test needs its point proved to be inside the viewport.** At the tablet size the shell
stages the terminal at `[461, 40, 640, 400]` on a 1024 px work area, so 77 px of it — the close box
included — is off the viewport before anything is driven. `elementFromPoint` answers `null` there,
so the grip clauses read as misses with nothing thrown. Measurably not this change's doing: the same
box appears with `mobile=False`, and `fillAsks` is 0 at that size, so the phone rule never ran.
`clampBox` permits it by design — both bounds are on the LEFT edge, so a window may hang off
the right while `MIN_VISIBLE` px of title bar stay grabbable, which is Windows 7's behaviour. The
rig now drags the caption left and down before the hit tests, so the drag proving a finger can move
a window is also what brings the window into a state the grip clauses can be scored in, and
`CHROME_POINTS` chooses an on-screen window or refuses loudly with `candidates`/`viewport` (382).

### two defects in this milestone's own change, both found by its own gates

1. **An edge grip derived by halving another floor is not a floor.** `TARGET_MIN_AA_PX` was
   `TARGET_MIN_PX / 2`, which computes **22** CSS px — under WCAG 2.5.8's **24** — with a comment
   three lines away claiming it cleared that figure. The browser gate caught it because its clause
   asserts the RENDERED figure against 24 and not against whatever the stylesheet computed, which is
   the general rule: a gate reading its expectation out of the thing under test cannot fail.
   Constraint **371**.
2. **The phone fill test asked about the WINDOW and not the SCREEN, and it took out all 46 of M16's
   expectations.** M16 drives a real resize grip at four frame sizes on a 1280x820 desktop and one
   of those sizes is deliberately bigger than the desktop — so that window was mapped maximized, its
   grips went to `display: none`, and all four driven resizes came back `{x: 0, y: 0, w: 1264,
   h: 560}`. The whole of M16's subject, removed by a mobile layout rule. `screenMustFill` is the
   corrected form and the question is now about the device; a desktop reader who opens a window
   bigger than the screen is right to get it clamped. Constraint **372**.

A third was found and is a rig lesson rather than a product one: the suite reported **32 BROKEN**
when `bench/m35-touch/probe.py`'s controls were run concurrently with it — four Chromes at once took
the channel down. It reported BROKEN and not clean, which is the harness-honesty rule working.

**An intermittent that was not one, and the rule that found it.** Recorded before it was re-run
(`docs/PRACTICES.md` P11): `long-press-off` and `no-chrome-hold` both died with
`cdp.CDPError: lost the channel to Chrome: timed out`, from `hold()`'s first
`Input.dispatchTouchEvent` on a taskbar button. Contention was the obvious reading — eight Chromes
in a row on one machine, and a peer had claimed the machine the same hour. **It reproduced alone,
one run each, with nothing else on the machine**, which is what P11 asks for before a re-run is
read as an answer.

The cause is `.taskbar-band`'s `touch-action: pan-x`. With no wiring to cancel the stream Chrome
claims the touch as a pan and never acknowledges the `touchStart`, so the 30 s socket timeout
elapses. **The caption is the control for that reading**: the same absent wiring there completes,
because the frame is `touch-action: none`. Constraint **383** carries it, and three changes came
out of it — the fragile gesture is driven last, the two clauses it owns go **absent rather than
red** with the absence declared per control and scored both ways, and `CLEAN_LABELS` exists so an
absence has something to be absent from. A run that quietly scores 23 of 23 looks better than one
that scores 23 of 25, and that is the failure the registry removes.

**The error path was the reason this took three runs.** A dead channel reported only that it was
dead: no phase, no last gesture, nothing to separate contention from a page that stopped answering.
It now prints the clauses scored so far and the readings it held, and named the gesture on the
first run after.

### The review found one gap, and it is closed

**The translator was wired on the window BODY only, and the shell's chrome is not a window body.**
A hold on a title bar reached no listener — the caption is a SIBLING of the body — so the window
menu was the one gesture in this shell a touchscreen could not make, and the taskbar's jump list
was the same shape one level further out. Both are closed by `wireLongPress` in `src/wm/touch.mjs`,
which dispatches a right press on the element itself so each menu keeps one definition: `Win`'s own
`button === 2` branch and `Taskbar`'s own `pointerdown` branch are what run. `--control
no-chrome-hold` is that world and moves exactly the three chrome clauses — every clause about a
window body stays green, which is the evidence that the gap was the chrome's alone (373).

**And wiring the chrome exposed a second effect nobody had asked for.** One hold on a real taskbar
button moved `jumpOpens` to 1, `buttonClicks` to 1 and `minimizes` to 1: the jump list opened and
the window minimized, from one finger. The compatibility `mousedown`/`mouseup`/`click` for a
stationary touch are dispatched AFTER `touchend`, and `touch-action: none` does not suppress them —
it governs whether the browser claims the gesture for panning, which a motionless press is not. So
`wireLongPress` installs a one-shot capture-phase `click` swallower at the lift, removed on a
`setTimeout(0)` in case no click arrives at all. **No clause about the menu opening could have found
it**: `jumpOpens` rose in both worlds and the popup was present in both, so only a separate claim
about what the gesture must NOT also do could see the difference. `--control no-click-swallow` moves
exactly that one clause (381).

**And the double that was written for it found a second defect the browser could not.**
`TouchTrack.end` read only the mark `tick` leaves, so a long press was a right press only if the
host's `setTimeout` ran during the hold — and on this OS the main thread takes long tasks by
construction (1, 3). A real Chrome holding a finger for 540 ms always gives the timer its chance;
`FakeEl` dispatches synchronously and no timer can fire at all, so every chrome clause went red at
once. `end` now re-tests the threshold from the timestamps it already carries, which makes `tick`
an optimisation rather than a requirement. `--control end-ignores-elapsed` is the superseded body
and moves eight clauses; two clauses beside it were VACUOUSLY green and had to be tightened, since
`[].every(...)` is `true` (374).

### And the critic found seven more, six fixed and one recorded as owed

The review was given the diff and the acceptance criteria and not the conclusion, per
`~/.claude/rules/adversarial-review.md`. Every finding was verified against the code before it was
acted on; all seven were real, and the two biggest were the ones no clause in this milestone could
see.

- **A grown hit target grew INWARD.** `grip-n` at 24 px over a 29 px caption, at a higher z-index
  than `.title-buttons` — so a press on Close **resized** the window, for a mouse as well as a
  finger, with 5 px of caption left to drag by. The offsets now put the growth outside the frame,
  and `GRIP_N_PX`/`GRIP_CORNER_PX` moved to `src/abi.mjs` so the offset can be the growth rather
  than a restated number (376). **The clause that should have caught it was satisfied by it**: the
  caption-drag clause read `box[1]`, and an n-edge resize moves `y` exactly as a drag does. Two
  hit-tests and a size assertion replace it, and `--control grips-grow-inward` is the world.
- **A tap left the kernel's pointer down for ever.** The DOWN comes from `mousedown` for the click
  count (300) and the UP from `pointerup` — and for touch the compat `mousedown` arrives AFTER
  `pointerup`, so one tap posted UP-then-DOWN and no UP ever followed. `beginDrag` gates on exactly
  that field, so constraint 244's "a drag needs a live press" passed with nothing on screen (378).
  Found behind a TOLERANT clause: `pointers <= 3` cannot see a missing record.
- **A comment asserted two media queries were one rule.** They differ by a conjunct and disagree on
  a tablet with a trackpad, which is correct in both directions and must not be merged (377).
- **The keyboard helper was in the tab order**, `aria-hidden` and announced as nothing; and its
  text path dropped every non-BMP code point through `bytesForKey`, silently, while the comment
  above promised the opposite (379).
- Three comments cited identifiers that do not exist — `WHEEL_LINE_PX`, `#wireCaptionHold`,
  `windowsMustFill`. Fixed, and the first is the interesting one: the real figure is a MEASURED
  cell height, which is a better fact than the constant the comment invented.

### What this does NOT do

- **No haptic or visual feedback during a hold.** Windows draws a ring there; this shell has nothing
  to draw one with, and the menu-on-lift decision is what makes the absence tolerable rather than
  confusing. Recorded as owed, not as done.
- **No pinch, no two-finger gesture, no kinetic/inertial scrolling.** A one-finger drag tracks the
  finger 1:1 and stops when it stops. Inertia is a state machine with a clock in it, which is a
  different change with a different gate.
- **No rotation handling of its own.** `WinHost.reserve`/`workArea` already re-clamps every frame
  when the viewport changes (M13), and a rotation is a viewport change — but a window maximized in
  portrait and then rotated is **not re-asked**, so it keeps the state it has. That is correct for a
  maximized window and untested for a floating one.
- **No IME composition handling, and on Android that is a real gap rather than a nicety.**
  `beforeinput` is handled, but `insertCompositionText` **is not cancelable**, so `preventDefault()`
  on it is a no-op: GBoard composes even with `autocorrect`, `autocapitalize` and `spellcheck` off,
  and typing `ls` arrives as `insertCompositionText "l"` then `"ls"` — the text lands in the
  textarea as well as going to the process, and `el.value = ""` tears the composition down
  mid-flight, so the process receives `l`, `l`, `s`. `grep -rn composition src/` finds only
  comments. The fix is a `compositionstart`/`compositionend` pair that withholds bytes until the
  composition commits, which is what xterm.js's `CompositionHelper` exists for. **Not guessed at
  here because it is not measurable here**: `Input.dispatchKeyEvent` does not compose, so a clause
  written against it would assert the fix's shape and not its effect. Owed, with the mechanism
  recorded so the next session does not have to find it again.
- **The soft keyboard does not resize the work area.** A raised keyboard covers the bottom of the
  viewport, including the taskbar. `interactive-widget=resizes-content` on the viewport meta and a
  `VirtualKeyboard` API `geometrychange` listener are the two routes; neither is measurable in
  headless Chrome, so both are owed rather than guessed at.
- **Firefox is not gated.** Every other milestone of this shape has a `firefox-*.py`, and this one
  does not: `Emulation.setTouchEmulationEnabled` is a CDP call and the Firefox drivers here use real
  trusted input, which on a desktop Firefox is a mouse. It is the largest gap in this milestone's
  evidence and it is recorded as such.

## M38 — a screen saver as a PROCESS, the kernel's idle count, and a loading screen · done · 1 day

**The ask was "implement screensaver and loading screen for web-os", and it had two readings.** A
screen saver has to cover the taskbar, which `WST_MAX` is clamped out of, and something has to
notice
the desktop went idle — and a process cannot see input that is not its own window's. So it is either
page-side shell chrome beside `src/wm/taskbar.mjs`, or a process plus whatever the kernel has to
publish for it. Those are different mechanisms, which is `docs/PRACTICES.md` P23's test, so it was
put to the owner before either was built. They chose the process. `docs/DECISIONS.md` D49 carries
the
decision and what it rejected.

**The division is X11's and not invented.** The X server counts idle time because it is the one
place
every input event passes through, and MIT-SCREEN-SAVER publishes that count to a client as
`XScreenSaverInfo.idle`; xscreensaver is then a daemon that polls it. `WinMgr.feed` is that one
place
here. So the kernel counts, `/proc/idle` publishes, `/usr/bin/screensaver` reads and decides, and
the
kernel knows nothing about screen savers. The TIMEOUT stays in the program, because when to blank is
a reader's preference and not a fact the two sides must agree on — `src/wm/chords.mjs`' rule.

**What it cost the ABI: one role value.** `WROLE_SCREENSAVER: 3`. **No syscall was added**: the idle
count is a `read` of a `/proc` file, which is what `cat` does, so the program holds no privilege
`winopen` does not. And **nothing was added to the taskbar, to Alt+Tab or to `appFrames`** —
`inWindowList` is an inclusion list (`role === WROLE_NORMAL`), so the new role was excluded from all
three by construction, which is the shape that rule was written for and the clearest payoff this
milestone had from an earlier decision.

**One measurement chose the mechanism's shape, and it is the finding worth having.** The obvious
idle
clock is "time since the last syscall". Under it a screen saver repaints — a `win_draw` every frame
—
and so resets the clock it is waiting on: a blanked saver survives **0 of 1,000 frames**, with
nothing thrown and `/proc/idle` reading correctly the whole time. The clock is therefore fed by
input
RECORDS at `WinMgr.feed` and by nothing else (456).

**A still pointer was the second, and it is the one a browser would have found embarrassingly.** An
element appearing under a stationary cursor makes a browser report that cursor again, and a
full-screen window appearing under a stationary cursor is precisely what blanking IS. Counted, the
saver is dismissed by its own arrival, blanks again at the next timeout, and cycles for ever with
nobody in the room: **1,200 dismissals over 1,200 frames against 0** (457). `WinMgr.pointerAt` is
kept apart from `WinMgr.pointer` because one is a GESTURE — cleared whenever a modal suppresses an
event, constraint 244 — and the other a PLACE, which must survive exactly that, the pointer not
having teleported because a dialog opened.

**Two delivery gates are deliberately above the clock, and the asymmetry is the point.** A key a
modal suppressed was still pressed, and a key release no window asked for was still a finger leaving
a key. Whether a program may ACT on an event and whether a person is THERE are different questions
over one record, and the answers come apart in both directions.

**The role's geometry is one word.** `Win.boxForState` answers `this.surface()` and not the work
area, which is the whole difference from `WST_MAX`: a saver sized to the work area stops exactly at
the top of the taskbar and leaves the bar on screen, lit, under a screen that is otherwise blank
(458). That is also why a saver is a role and not a show state — `WST_MAX` means "as big as a window
may be" and a saver is not a window in that sense. The z-index that takes it over the bar and over
an
open start menu is page-side, because that chrome is the page's and the kernel does not order it.

**The pin is reachable without a reader, which is why it exists.** A click is input and input takes
the saver down, so no hand can raise a window over it — but `win_raise` and `win_create` are
syscalls, so a program on a timer does it with nobody at the keyboard. `#pinScreensaver` puts the
saver back at the end of the stack from both call sites, before the order is posted. The raise is
**granted** and not refused: the window really is above every other window, it is simply not above
the saver, and a refusal would also leave it where it was once the saver came down.

**The loading screen went the other way, and not for symmetry.** It covers the gap between
`diag.open = false` and the desktop arriving, which is a gap in the PAGE's own lifetime: there is no
kernel for part of it, no `/usr`, and no process that could draw. A process cannot cover the moment
before processes exist. It is raised only after `requireIsolation` has already returned true, and
taken down by three paths — after `stageDesktop`, by the `catch` before the panel is reopened, and
by
`alertReader` — because a cover over a refusal is a cover over the only thing a reader has (459).
Its
duration is `report.splash.ms`, measured per load on the reader's own machine, and is deliberately
not a figure in any document.

**Proof.** `bench/m38-screensaver/probe.mjs` — 65 clauses over the real `src/kernel/wins.mjs`, the
real `src/abi.mjs` codec, the real `Win.boxForState` expression and the real
`src/bin/screensaver.mjs` emitter, in plain node with an INJECTED CLOCK. The clock is what makes the
milestone testable at all: `installWindowKernel` takes `now`, so both edges of a ten-minute timeout
are reachable in microseconds instead of being structurally untestable, and a probe that had to wait
for its subject is a probe nobody runs. `Win.boxForState` is called on its own prototype over a
hand-built receiver because the constructor needs a DOM — with `Win.prototype.workArea` on the
receiver too rather than stubbed, since a stub would measure an expression one call shallower than
the one that ships. The batch is priced from the EMITTER against the program's own
`OPS_PER_FRAME`, with no `??` fallback: an absent constant fails loudly rather than being scored
against a literal written in the probe, which would be a second definition of the thing under test.

**And the page, `www/m38.html?proofs=1`, which is `check_m38` — 16 clauses over a real frame, a real
renderer and a real desktop, because that is the half the probe cannot have. RUNNING IT FOUND FOUR
DEFECTS THE PROBE COULD NOT, and that is the strongest thing to say for it.** (1) `boxForState`
spread `surface()`, which answers `{w, h}` and no origin, so `Win.apply` wrote `data-x="undefined"`
and every reader of the frame's published geometry got `NaN` — while the frame still LOOKED right,
because `style.left` was `"undefinedpx"` and the browser kept the previous value. (2)
`WinHost.#stack` writes an INLINE `z-index` from the kernel's order, and an inline style outranks
every stylesheet rule, so the role's `.is-screensaver` layer was overridden on every stack post and
the saver painted at depth 3 UNDER a taskbar at 2147482000 — the kernel's order was right and the
paint was not. (3) `WinMgr.setRole` raises and posts the stack BEFORE it posts `win-role`, so the
lift was applied against the role the window used to have; `WinHost.#depth` is re-applied when the
role arrives for that reason. (4) the page's own key was dispatched at `win.bodyEl`, which carries
no keydown listener in either content mode — the surfaced one is on the canvas and a terminal's on
its widget's `pre` — and the kernel's input count read `0 -> 0` over a key the page believed it had
sent.

**`Surface.lines` is this milestone's addition to the renderer, and the gap is the finding.** `rects`,
`runs`, `clips`, `blits` and `text` each carry what they drew; `DL_LINE` was counted only in `ops`,
which cannot tell a picture made of lines from the same number of `DL_CLEAR`s. So a line drawing was
unassertable from a page, and a screen saver is the purest case of an inert frame and a working one
being the same picture — a full-screen black rectangle either way.

**The second engine: `bench/m38-screensaver/firefox-saver.py`, 15 of 15 at dpr 1** where the suite
drives Chrome at 2. Two of the four defects above are engine-shaped — a cascade question and a
geometry off a measured rect — and it is the only rig that can deliver a TRUSTED key, which is the
whole subject: the page's synthetic `KeyboardEvent` proves the route from `WinHost` inwards and
nothing about the route from a keyboard. Measured over one run: `/proc/idle` read `inputs: 97`, so
the kernel counted every trusted press the rig made. Its proof world removes the lift from BOTH
writers and moves EXACTLY ONE clause — the saver still appears, draws, repaints, covers the whole
desktop by geometry and is still dismissed — which is what says the geometry and the layer are two
readings.

**Negative controls.** Four, each declaring the clause subset it moves, and each run scored BOTH
ways
— the declared clauses must move and every other clause must hold.

- `idle-from-any-syscall` — the design this one replaced. Patches `WinMgr.draw` to call `noteInput`,
  which is where "any syscall" actually bites. Moves 2: a blanked saver survives 0 of 1,000 frames.
- `idle-on-a-still-pointer` — a buttonless move to the point the pointer already occupies counts as a
  reader. Moves 3, including the saver surviving 1,200 reports of a stationary cursor.
- `saver-sized-to-the-work-area` — `Win.boxForState` answers the work area, so the taskbar stays lit
  under a blank screen. Moves 2: 780 px of an 820 px surface, with a 40 px strip uncovered.
- `no-raise-pin` — a window raised under a live saver is left above it. Moves 2.

The page's own is `scripts/check.py --negative saver-draws-nothing`: `screensaver` spawned with
`--draw-nothing`, a flag it does not have, so it refuses its own argv and exits and no window takes
the role. Moves 10 of 23 and leaves 13, and what it leaves is the point — the three `boundary`
clauses (a program that refused a flag still got a pid and still ran under the stripped realm), two
clauses about the DESKTOP rather than the saver, and one about the idle counter still being readable
with nothing to dismiss. **That last one moved on the first run and the control is what found it**:
the page's `why` was carrying the "nothing to dismiss" skip as well as a real reading failure, so it
could not tell "the counter cannot be read" from "there was nothing to come down".

**A critic found a fifth control defect that no gate could, and the fix closes the class.**
`saver-sized-to-the-work-area` was written against `return { ...this.surface() };`, and the fix for
the missing-origin defect above made that line `return { x: 0, y: 0, ...this.surface() };` — so the
control exited 2 with `STALE AS A RIG` for several commits while the plain run stayed 65 of 65
green. Nothing could see it: `--controls` only LISTS them, and `scripts/check_probes.py` runs this
probe without `--control`. A clause whose negative control is dead has no negative control, and
inversion alone does not close that. The probe now audits EVERY control's needle on every run and
refuses to report a verdict while any of them cannot run — the control ON the controls this file's
own header asks of every other rig. Shown able to fail: reverting the origin fix makes it exit 2
naming the stale needle.

**And the geometry double was gentler than the thing it stands for**, which is constraint 98 and
which hid the very defect the clause is now the guard for. `receiverFor`'s `surface()` returned
`{x, y, w, h}` where the real `Win.surface()` returns `{w, h}` — so with the origin fix reverted the
probe read 65 of 65. With the double corrected it fails that one clause by name:
`got {"w":1280,"h":820}, want {"x":0,"y":0,"w":1280,"h":820}`.

**Two of the four controls were themselves defective and the gate caught both, which is the half
worth recording.** `idle-from-any-syscall` first renamed `noteInput` and defined an identical one
beside it: it patched a real file, matched its needle exactly once, and changed nothing. Two
declared
clauses held and the run exited 4 — `CLAUDE.md`'s INERT species, arriving in the control of a change
written against that very paragraph. And `no-raise-pin` read as wider than its declaration because a
clause named "the raise was granted" had been written as "second from the top of the stack", which
is
the pin measured again under another name; granted is now read off `stats.raises` and
`stats.blocked`. Neither is catchable by running the control and reading the number.

**And three clauses failed over correct code before the probe was right.** The "what is not a
reader"
block first asserted `idleMs() === <the clock>`, which assumes `lastInputAt` is 0 — but each earlier
clause in that block legitimately resets it. The clauses are now before/after pairs, which is also
the sharper assertion: it says the record changed nothing, where equality with the clock only says
the clock is where the probe put it. The pair carries a `before >= 60000` term so that "unchanged"
cannot be satisfied by a zero gap, which would make it true of an input record too.

**The timings, and the press count they needed (2026-12-18).** The ask was "when to fall asleep
should be a default of 20 seconds, waking up should only occur on key press or mouse button press
after 1 second", and "should be in control panel".

**`/proc/idle` could not answer the second half of it at all, and that is the finding.** `inputs`
counts every input record, real pointer movement included, so the saver had no way to tell a press
from a mouse pushed across the desk — and "waking only on a press" is a statement about which
RECORDS count, not about a timing. The kernel now publishes a third field, `keys`, the subset of
`inputs` that were presses: a key going down, or a pointer record carrying `WPTR_DOWN`. **The kind
is Linux's and not invented**: `input-event-codes.h` puts a key and a mouse button on one event type
(`EV_KEY`, with `KEY_*` and `BTN_*` codes) and a wheel on another (`EV_REL`/`REL_WHEEL`), so the
grouping the ask asked for is the grouping a kernel already has a name for. **A release is
deliberately not one** — it is the tail of a press already counted, so counting it would wake the
screen off the keystroke that put it to sleep. The two counts are read for two purposes in one loop:
anything a person does stops the screen going dark, and only a press brings it back. The kernel
publishes a count and never a verdict, so "which events may wake a saver" stays the program's
reading of two numbers (471).

**The wake delay had two readings and only one was built, under a stated assumption.** "After 1
second" is either a grace window after blanking during which input does not dismiss, or a one-second
delay between the press and the screen returning. Those are different mechanisms, which is P23's
test — but this ran as a background job with the owner away, so rather than deliver nothing the
grace was built and the assumption recorded here and in constraint 471. It is backed by the
backlog's own phrasing ("delay for waking back up") and by what the other reading looks like on
screen: a saver that takes a second to notice reads as a slow saver, not as a deliberate delay. **A
press inside the grace is FORGOTTEN and not queued** — the baseline is reset — because a queued one
brings the saver down the instant the grace expires, over an event from before the saver existed,
which is `--control grace-queues-the-press`.

**Both timings are settings, and the saver owns them.** `~/.config/screensaver`, two lines in whole
seconds, which is `xset s`'s unit and is also what makes the codec a provable declared inverse — a
milliseconds record does not round-trip through a file a reader hand-edits. `screensaver
--set-sleep` / `--set-wake` write the file and then walk `/proc` raising `SIGUSR1`, which is
`color-scheme`'s shape exactly: one writer, one broadcaster, and `src/bin/control.mjs` spawns it and
writes nothing. **Its refusal polarity is the opposite of `/proc/idle`'s, deliberately**: a bad LINE
falls back to that field's default and the other line is still taken, because one hand-edited typo
must not cost both settings, where a missing field in the kernel's own bytes is a defect.

**Rewiring the signal found a live defect the gates had no reason to see.** The saver's poll was
wrapped in `unInterrupted`, and `-EINTR` broke the loop with `why: "interrupted"` — so a control
panel press, which signals every live process, would have KILLED the running saver instead of
retiming it. Not wrapping the poll is the mechanism by which a signal reaches a loop at all: a retry
clears the pending bit and the loop never learns.

**The control panel's standing refusal to grow a tab strip was answered rather than evaded.** Its
header refused one "over a decision nobody has made"; the ask is that decision, so the strip arrived
with the second page and not before it. A timing is a value a press STEPS along a declared ladder,
because the display list has no text field, slider or spinner — it has rectangles, text runs and
images. Windows 7's own Screen Saver page offered a dropdown of minutes for the same reason, so the
ladder is the period's shape and not a concession. A value off the ladder is shown as it is and the
first step goes to the NEAREST rung.

**Two probes and eight controls, all green, and three of the probes' own defects are worth more than
the clauses.** `bench/m38-screensaver/timings.mjs` drives the real `run` with `performance` replaced
by a settable counter — asserted in force at startup or the run exits 2 — so both edges of a
twenty-second timeout and a one-second grace are reachable in microseconds rather than being
structurally untestable; `bench/control-panel/probe.mjs` drives the real panel with a scripted
keyboard and pointer and a recording `spawn`, taking every press target from the program's own
metrics. What they cost to get right: a double whose `win.read` always answered `[]` is a saver that
paints nothing and reports zero frames over CORRECT code, which is constraint 98's rule met again;
two clauses asserted `why === "a reader pressed something"` and failed over correct code, a woken
saver re-arming and `why` therefore being whatever ended the RUN; and the m38 probe's obvious clause
— that the press count is a subset of the input count — HELD under both controls aimed at it,
an inequality with thousands of records of slack not being crossable by breaking half a predicate.
The fix was an exact pair of totals accumulated from the records actually fed.

**A critic found nine things, and the two that matter were both about a harness rather than the
program.** The change was put to `/code-review` at high effort with the artifact and no conclusion,
which is `~/.claude/rules/adversarial-review.md`'s contract. Eight were confirmed against the code
and fixed; one was answered in writing. The two worth recording:

- **The grace would have turned two green harnesses red over a correct saver, and neither was
  updated for it.** `bench/m38-screensaver/firefox-saver.py` presses its trusted key as soon as two
  batches have been drawn — about 100 ms after blanking — so the press is FORGIVEN, nothing else
  ever presses, and `aTrustedKeyTakesTheSaverDown` fails after a 15 s wait. `www/m38.html` has the
  same shape with a wider margin. Both now stage with `-w 0` and say why: the grace's gate is
  `timings.mjs`, which drives both edges over an injected clock, and these two rigs exist for the
  route from a real keyboard, which nothing else has. **The page's margin was measured rather than
  argued**: four consecutive runs came back `gone: true`, so the finding did not reproduce there —
  and a clause holding on the margin of a timing nobody asserts is this file's own quiet-end-of-the-
  load-curve warning wearing a different hat, which is why the dependency was removed instead of
  being priced.
- **`unInterrupted` round the idle read swallowed the signal it was retrying past.** `syscall`'s
  entry check CLEARS the pending bits before returning -EINTR, so the retry succeeded and the loop
  never learned. `reloadTimings()` was reachable only from the two parks, so a retime raised while
  the process was COMPUTING was dropped for ever — the panel reporting a pid, the file holding the
  new figure, and the running saver keeping the old one with nothing anywhere saying so. The read
  now reports `interrupted` and the loop reloads on it, which is a third reload site. The same
  mechanism made an -EINTR at `win_draw` print `screensaver: win_draw: EINTR` and count a refusal
  every time a reader changed the colour scheme; it is now counted as a signal and reloaded.

The other six: an off-ladder step UP skipped a rung (45 s answered 120 and not 60) while the code's
own comment and `src/doc/control.txt` both claimed the nearest — **and the probe's clause passed
over it**, asserting only "a neighbouring rung, not the bottom", so the clause is now the exact rung
in each direction and was shown to fail on the old arithmetic; four `return std.complain(...)`
returned a bare number, which `{...2}` spreads to `{}`, so the kernel's `Number.isInteger(data.exit)`
default made every usage error exit **0** — fixed in this file, and the same idiom stands at twelve
more sites in `dpkg`, `man` and `sh`, which is a pre-existing tree-wide defect this change only
found; `secondsLabel` carried a `"never"` branch for a sleep-after of zero the codec forbids, so it
and its now-dead `key` parameter are gone; and `--timings` beside a `--set` was silently dropped and
now prints the result of the write.

**The one answered rather than fixed:** the `src/doc/debugfs.txt` de-indentation is scope creep in a
change about `~/.config/screensaver`, and the critic is right that it is. It stays, because
`landing` was BROKEN on `origin/main` when this branch was cut — commit `475df17` left 15 prose
lines indented two spaces below that page's `KEYS` delimiter, so `_doc_table_rows` refused the page
and the check tested nothing — and `landing` is the gate that asserts the two doc pages this change
adds rows to. Leaving it would have meant reporting a change whose own documentation gate could not
run. It is a dedent to the column every other page uses and moves no words.

**And then a reader said it did not work, and it did not: the product never ran the saver
(2026-12-23).** The words were "when i set timer to 20 sec does not go to sleep after 20 sec", and
every mechanism under that sentence was correct. The panel spawned the setter, the setter wrote
`~/.config/screensaver` and walked `/proc` raising `SIGUSR1`, the panel re-read the file and drew the
new figure. There was nothing listening, because `www/shell.mjs`'s `PROGRAMS` had no `screensaver`
row and the landing page staged `desktop`, `deskicons` and `term`. **`www/m38.html` spawns the saver
itself**, which is how all 16 of its clauses, 65 of the node probe's, 27 of the timings probe's and
15 of the Firefox rig's were green over a product in which the feature did not exist. Constraint 472
carries it; the shape is worth stating plainly, because this tree is built on negative controls and
not one of them was pointed at *does the thing run at all*.

Three things came out of fixing it.

- **`DESKTOP_PROGRAMS` is now the product's list and `stageDesktop`'s `["term"]` default is not.**
  They were one list by accident: the landing page was that default's only caller, so "what the
  product stages" and "what a caller that says nothing gets" could not be told apart — and widening
  the default was the obvious fix and the wrong one, since `www/m29.html` still relies on it and
  would have got a saver blanking over its own measurement.
- **The gate reads the PIDS and not the list, and the first version of it was a tautology.** It read
  `wanted` out of `DESKTOP_PROGRAMS` and compared it to the pids that list produced, so
  `--negative saver-unstaged` — which removes the saver from that very list — moved the reading and
  the expectation together and the clause HELD over the world it was written for. The required set
  is now `LANDING_DAEMONS`, the harness's own, which is `PREFLIGHT_ROWS`' rule arrived at a second
  time: an expectation derived from its subject is one the subject cannot fail. **The same mistake
  appeared twice in one day** — the control panel's new anchor clause compared `valueMenuAt` against
  `valueMenuAt` and its control moved nothing either.
- **"Sleep after" replaced "Blank after", by instruction, and `blank()` stayed.** The setting is what
  a reader reads and edits — the file's key, the flag, the row, both help pages — and blanking is
  what the mechanism does to the screen. Every operating system keeps both words for both things.

**The timings are a dropdown now, and this file argued against one on a false premise.** The header
of `src/bin/control.mjs` read "`win_menu` would put the popup in the kernel for a two-item choice";
the choice is eight items and six, and the kernel is where a popup belongs here by construction
(constraint 308 — `.window-body` is `overflow: hidden`, so a process painting its own popup has it
cut at the client rectangle). The owner asked for a dropdown and the paragraph was replaced rather
than left to read as current. Left and Right still move a value without opening anything, which is a
closed combo box's own arrows and the keyboard's whole route, since the popup is drawn by the page
and takes a pointer.

**One of the two new controls was a lever that cannot move, and the probe nearly shipped it.**
`dropdown-rows-are-a-published-list` patched `WITEM_CONTEXT` off the rows handed to `win_menu` — and
`WinMgr.menu` validates only the count, while `activateItem` takes `where` from the PAGE's own word
and reads a row's flags only for `WITEM_SEPARATOR` and `WITEM_DISABLED`. So the popup still opened,
the pick still came back and the control moved exactly one clause: the one asserting the flag. It was
deleted and replaced with `menu-anchored-on-the-row`, and the flag clause now says in writing that it
asserts a declaration rather than a behaviour.

**What is owed, and what is refused.**

- **Owed: an inhibit.** freedesktop publishes `org.freedesktop.ScreenSaver.Inhibit` and X11 has
  `XScreenSaverSuspend`, so a video player or a slide deck can say "not now". Nothing here can, and a
  reader watching `doom` stand still will be blanked. It needs a channel — a syscall, or a file a
  process writes — so it is a decision about the ABI and not an addition to the program.
- **Owed: a gesture on the shell's own chrome is not counted as a reader.** `feed` sees what is
  routed to a WINDOW; a caption drag, a grip resize, a taskbar press and the start menu are
  page-side from end to end (constraint 233) and reach the kernel as `win-raise`, `win-geom` or
  `win-show`, never as `win-in`. So a reader who spends the whole timeout dragging one window by its
  title bar is counted as idle and the screen blanks under their hand — and at the 20 s default this
  is a real thing a reader can do, where ten minutes of dragging was not. **X11 has no such hole**,
  because an X server
  really does see every event on the display, and the parallel this milestone rests on is therefore
  not exact. It is stated where every claim about it is made rather than left to be discovered.
  Closing it is a decision about WHICH page messages count as a reader, and the obvious one is
  wrong: `win-geom` is also posted after a PROGRAM's `setBox`, so counting it would hand a program
  the power to hold the desktop awake — which is exactly what `#readerMoved` exists to refuse. Found
  by a critic, not by a gate.
- **Owed: the owner's reading of "waking up should only occur ... after 1 second".** Built as a
  grace window after blanking, under a stated assumption, because the job ran with the owner away
  and the alternative was delivering nothing. The other reading — a one-second delay between the
  press and the screen returning — is a different mechanism and a smaller one: the dismissal branch
  would set a deadline rather than unblank, and the grace would go. If that is what was meant, the
  ladder, the file, the field and both probes stand; only `unblank`'s trigger moves.
- **Owed: the engine claim behind 456.** No measurement in this repository establishes that any
  particular engine emits a move record for a layout change under a stationary cursor. The guard is
  justified on its own terms — a move that did not move is not a movement — and the measurement is of
  the MECHANISM over a synthetic stream. Settling it needs `scripts/cdp.py` and `scripts/bidi.py`.
- **Refused: a lock.** A screen LOCKER would be making a security claim this project cannot honour,
  the realm lockdown being hardening and not a security boundary. They are two programs in every
  system that has both.
- **Refused: a second saver.** Windows 7 ships six and a picker. A second here would be a flag and a
  second drawing, with nothing new to learn from it.
- **Refused: an icon of its own.** The start-menu row falls back to `WICON_PROGRAM`, which is what
  `src/wm/icons.mjs` answers for a program this shell was not written for. A new `WICON_*` costs an
  ABI value, a drawing, an `ICON_ART` row and a generated PNG, and the saver's window carries no
  taskbar button at all — so there is exactly one place a reader meets the name and no second
  rendering for it to drift from (442's defect needs two).

## M36 — the eight principles that are not syscalls · in progress · 3 days

**From the owner's question: can we show how the filesystem is real? the process separation? the
kernel? memory management? concurrency and context switching? the interface?** Three of the six are
carried by M32's corpus, three are not, and the reason is structural rather than an oversight.
`docs/LEARNING-MODE.md` §11 answers the six against the tree and §12 carries the analysis; this row
carries the contract.

**The corpus is indexed by syscall, and on that axis it is complete.** 12 lessons claim all 65
calls,
each exactly once, and `strace` derives its annotation map from the files so the claim is checkable.
**On the PRINCIPLE axis 10 of the 18 shipped rows are carried**, and the eight that are not share
one property: none of them is a syscall. The realm (it is about what is *not* a call), locks (a CAS
is an instruction), the futex (the park is below the ABI), the deadlock (the lesson is a refusal),
the threads inversion (no call hands over a SAB), free space (pure algorithm in one process), the
credential (an argument to every path call, not a call), and the one driver interface
(kernel-internal). **A `calls:` index cannot reach any of them**, which is why nothing noticed.

**Build. Two programs and six files, not eight — and the owner's words are why.** Asked whether the
new lessons would be *"interactive like how strace is"*, the answer for eight prose files is **no**,
and the reason is structural rather than a matter of effort: `strace`'s interactivity is
interactivity *about the syscall stream* — step a record, `enter` into a process, scrub the timeline
— and five of these eight subjects are not syscalls, so there is no row to step to, no process to
enter and nothing to tick. Written as prose they arrive as text in a band a reader pages through
with `]`/`[`. A reader, not a laboratory. So each subject is built in the shape its mechanism can
actually be operated in:

| Shape | Subjects | What a reader DOES | Cost |
| --- | --- | --- | --- |
| Rides `strace`; a FILE is the whole build | the futex and context switching, the credential | `sleep 30 &` then step to the park — two records with a real gap, `--pid N` filtering to it. The mechanism is already in the stream, so the lesson only has to point at it | in the 6 files |
| A PROGRAM you run, which attempts the thing and reports per name | the realm, the deadlock, drivers, locks | run it; read what was refused and why. The realm one is `bench/m6-realm/`'s attempt made reader-runnable: every `TARGETS` binding refused, then the same bytes under `--negative no-lockdown` succeeding | 0.5 d |
| Its own surfaced view, with state a reader changes | **free space (OSTEP ch.17)** | allocate and free from the keyboard and watch a live fragmentation map; switch first-fit against best-fit and watch the same sequence fragment differently. **The only one of the eight that is like `strace` in kind** — a view with a cursor over state you move | 1.5 d |

Plus: a `principle:` field keyed to the coverage matrix's row, on every lesson old and new.

**And a route into the corpus, which does not exist today.** `]`/`[` inside `strace` is the only
browser, so learning about this system requires knowing to open a trace viewer first. A desktop
shortcut or a start-menu row is the whole fix and it is what makes the answer to the owner's ask
*"in the operating system itself"* true at the surface rather than only underneath it.

**Proof.** Four, and the first two are about the corpus rather than the lessons:
1. **Every `try:` parses through `src/libos/shlex.mjs` and runs at a real prompt, and every `check:`
   names a registered check or an existing file. This is constraint 380's check.** Both fields are
   parsed and DRAWN to the reader
   (`src/views/strace.mjs:1161-1162`, `:1833`, `:1881`) and neither is ASSERTED, which is how
   `src/lessons/virtual-memory.txt:6` came to invite a reader to `cat /usr/doc/lessons/…` — ENOENT,
   and the same defect M32's critic fixed in `/usr/doc/strace.txt`, surviving in a second file.
   **The class is bigger than that instance, and this proof opens red: 7 of the 12 `try:` lines
   could not be typed into this system's own shell and 6 still cannot.** `shlex` takes ONE pipeline
   per line; six lessons join steps with `&&` and `windows-are-files` uses `;`, and each answers
   `UsageError: && is not supported — one pipeline per line`. **So this slice must settle a design
   question before it writes the check**: split each `try:` into one pipeline, which costs a
   three-step demonstration two of its steps, or let the field carry a SEQUENCE that `strace` draws
   the lines, which costs a format field and a render loop. The second is the better lesson and the
   larger change. Only `virtual-memory` is fixed ahead of that call, because this slice broke it.
2. **Coverage is DERIVED, not listed.** Every matrix row whose `needs` field reads `shipped` must
   resolve to a lesson, asserted over the matrix data and the corpus — so a missing subject is a red
   run. A check carrying its own list of expected subjects would pass the day the list went stale.
3. The realm lesson runs the escalation attempt and is refused, then the SAME bytes under
   `--negative no-lockdown` succeed. It MUST say *hardening, not a security boundary*, in those
   words (41).
4. `lessons.bad === 0` over the grown corpus, and `strace`'s layout pass over `Surface.runs` still
   reports no two runs sharing a baseline — eight more lessons is eight more chances at the overlap
   `--control overlap` exists for.
5. **The allocator view is driven and not photographed**, because an inert fragmentation map and a
   working one are the same picture — `CLAUDE.md`'s window-manager rule at a new door. A driven
   sequence of allocations and frees is read back out of the map's own PIXELS, and the clause is
   **first-fit and best-fit laid out differently from ONE recorded sequence**: a map that ignored
   the policy would satisfy any assertion about a map being drawn. The two policies' placements
   must be compared against each other, which is the only reading neither policy can pass alone.

**Negative control.** Three, each moving its own named subset. Drop one shipped row's lesson from
the corpus: proof 2 must go red and name the row. Point one `try:` at a path that does not exist:
proof 1 must go red and name the file and the line — a control that merely breaks the PARSE is
satisfied by `lessons.bad` and proves neither. And make the allocator ignore its policy flag, so
first-fit and best-fit return the same placement: proof 5 must go red while every other clause
holds, because a map that is drawn and a map that is drawn CORRECTLY are what that proof exists to
separate.

**What this slice MUST NOT do, with the measurement.** Write `Locks` or `Condition variables` as a
reader-built two-party spinlock. `SharedArrayBuffer` and `Atomics` are absent from `TARGETS`, so a
CAS in a program is real — but `Worker` is IN `TARGETS` as a **correctness** requirement (53: a
nested worker holds the kernel's SAB and can block, so constraint 17's cap is enforced over a number
that is not the real one), and no syscall passes a SAB between processes. There is no second party,
so contention is unreachable from userland and its only implementation is reverting M6. Both are
`partial` now, and the honest drill-down is **the futex the syscall channel itself parks on**, read
through `strace`'s enter/exit pair and `/proc/<pid>/status`'s parked-call field. A shared-region
syscall would change that answer and is the owner's call, not a lesson's.

### What is built, and what it is not

**From the owner's correction: *"the result should be observability into the OS in the OS on it's
own, similar to how strace works"*.** Not a coverage matrix and not a document — four programs a
reader runs. Each is a userland client of `/proc` and `/dev/trace` holding no privilege `cat` does
not, each draws to a kernel-owned surface through a display list, and each is in
`OPENS_OWN_WINDOW`, so a start-menu row opens it.

| Program | Subject | Its probe | Clauses | Controls |
| --- | --- | --- | --- | --- |
| `syscount` | the kernel: the syscall mix, the trace ring's health, who is inside a call | `bench/syscount/probe.mjs` | 41 | 4 |
| `debugfs` + `ln` | the filesystem: inode, names, blob, superblock, journal | `bench/fs-observe/probe.mjs` | 115 | 7 |
| `wchan` | concurrency: who is parked, in which call, and on whom | `bench/wchan/probe.mjs` | 65 | 5 |

Those six figures are hand-kept and three successive ones in `CLAUDE.md`'s own table were wrong
(`docs/PRACTICES.md` P9), so re-derive rather than quote:

```sh
for p in syscount fs-observe wchan; do
  node --experimental-loader ./bench/m20-verbs/loader.mjs bench/$p/probe.mjs | tail -2
done
```

Named after the tools they are: bcc's `syscount(8)`, ext2's `debugfs(8)`, and `ps -o wchan`. Two
kernel fields were added for them and both mirror Linux rather than inventing a concept —
`/proc/fsstat` (`fsstatText`, two tenses, a `boot` prefix for what this boot found) and `pipe:`/
`pty:` on `/proc/<pid>/fd/<n>`, which is what `lsof` joins on. Neither adds a capability: the ids
are opaque and no call takes one.

**Three defects the work found in the tree rather than in itself.** `statfs` per mount was
unreachable from userland — `HANDLERS.statfs` accepted an optional path and the `src/libos/`
stub sent none, so `df` could only ever describe `/`. No program could make a hard link, so
`debugfs`' directory-entries view had nothing to show and the headline filesystem lesson was
untypeable; `ln`
closes it. And `syscount`'s own table had no row for a call still **in flight**, so a process
parked in `poll` was invisible in the program whose subject is parked processes.

**One measurement contradicted the brief it was given.** Both ends of a pipe are never parked at
once on this kernel: `Pipe.write` hands bytes to a parked reader before it looks at the ring, and a
reader parks only on an empty one. `wchan`'s first draft asserted the briefed version and went red.
It now asserts the measured behaviour, both directions.

**Proof, in a browser.** `bench/m31-bin/probe.py` ran all 40 programs in `/usr/bin` at a real
prompt, one page load each: `tookSession: []`, and the four new windows drew 146, 154, 143 and 118
characters of content. `scripts/check.py --only landing` and `--only m14` both passed. That is what
makes these programs and not probe fixtures.

**What was owed, and what still is.** One of the three is closed; the row stays open on the
other two.

1. ~~**No registered check.**~~ **Closed.** `check_m36` claims the row over
   `www/m36.html?proofs=1`: 26 expectations, all 26 inverted and failed under `--prove-failure`,
   and `--no-isolation` comes out unmeasurable as declared rather than reporting four empty
   windows. The exemption is deleted rather than reworded.

   Its control is `--negative inert`, and it is the one CLAUDE.md asks for by name: all four
   programs are spawned with a flag they do not have, each answers `unknown option` and exits 2,
   and no window opens. **14 red and 12 intact**, and the twelve matter more than the fourteen —
   the four `boundary` clauses stay green, because a program that refused a flag still got a pid
   and still ran in a stripped realm. That is what separates "the frame is empty" from "there is
   no kernel", which a screenshot cannot do and which `--no-isolation` would otherwise be
   indistinguishable from.

   **Two defects in the check were found by running its own control, not by reading it.**
   `theSurfacesAreDifferentReadings` is scored over the surfaces that drew anything, so
   with nothing drawn the set and the list are both empty and `0 === 0` holds — the suite's own
   gate caught it as "it HELD under this control, so whatever turned the check red is not the
   thing this control is named for", and the label is no longer declared as moving. And a band was
   first written as a string its program does not draw; the clause went red and named the program,
   which is how a band is supposed to fail. The bands are `CALL`, `MOUNTS` and `WCHAN`, each a
   string one program builds and no other does.
2. **The second engine proves the boot and the device, not the programs.**
   `bench/shell-landing/firefox-storage-mode.py --url` ran against this tree: 12 of 12 over four
   Firefox profiles, `MISSING: []` in all four. The default and `clear-on-shutdown` profiles get
   the sync handle and boot `store: 'opfs'`; `permanent-private` and `reject-all-cookies` both
   refuse it with `SecurityError` and boot `store: 'ram'`, each reaching `state: 'done'` with three
   windows. The default-profile positive control held, so the ramdisk result is the device and not
   the machine. **What it does not do is launch `syscount`, `debugfs` or `wchan`, or read
   `/proc/fsstat` at all.** Reaching them needs a Firefox run that types at a prompt, and no rig
   does that — `bench/m14-shell/firefox-drive.py` drives launchers, not a command line. So the
   programs themselves remain single-engine, and the 12 of 12 above MUST NOT be read as covering
   them.
3. **Four table programs clip with no horizontal reach, and a fifth declares the same shape on
   purpose.** This item outlived the program it was written about: it named `arena`, which has
   since been removed, and re-measuring put the defect in four of the survivors. The class is a
   width floored ABOVE the client box plus a wheel handler that reads only the vertical delta.

   | program | the floor | `dx` | `deltaX` | `wheelAt` |
   | --- | --- | --- | --- | --- |
   | `syscount` | `Math.max(GRID_W, wCss)` ×3 | 0 | 0 | 3 |
   | `wchan` | `Math.max(TABLE_W, wCss)` ×2 | 0 | 0 | 2 |
   | `strace` | `Math.max(TABLE_W, wCss)` ×5 | 0 | 0 | 2 |
   | `debugfs` | `Math.max(wCss, TABLE_W)` | 0 | 0 | 3 |
   | `top` | `Math.max(wCss, TABLE_W)` | 1 — a comment | 0 | 3 |

   **`top` is not in the defect and its comment is the rule the other four break.**
   `src/bin/top.mjs:1181` discards `dx` deliberately, says the narrow box does clip, and names its
   intended answer — column widths a reader can drag — closing with *"an undeclared half-working
   axis is the worse of the two"*. Four programs then shipped exactly the undeclared half.

   **A grep anchored on the constant finds four of the five.** `debugfs` and `top` spell the floor
   `Math.max(wCss, TABLE_W)`, arguments reversed, so a pattern written from `syscount`'s and
   `wchan`'s sites matches neither — which is how the first version of this item named two. The
   pattern that finds all of them is
   `grep -n 'Math.max([A-Za-z_]*, *wCss)\|Math.max(wCss, *[A-Za-z_]*)' src/bin/*.mjs`.

   **What a horizontal reach costs is already measured, for the taskbar band.**
   `bench/m22-band/probe.py:218-223` drives `deltaX` and `deltaY` at the same magnitude and reads
   `scrollLeft` back, so the axis is the only difference between the two runs: a vertical delta
   moves a horizontal axis 0 px in both engines. That transfers as the event fact — `wheelAt`
   publishes both axes and a handler reading `dy` alone cannot be reached horizontally by any
   gesture. The MECHANISM does not transfer: the band is a DOM scroller and these are surfaced
   windows redrawing a display list, so there is no `scrollLeft` to set.

   The gesture side needs no touch branch:
   `WinHost.#wireTouch` turns a one-finger drag past slop into a real `WheelEvent` through the same
   `#wheel` path a mouse takes, `wheelDeltaFor` passes both axes, and for a surfaced window the
   deltas arrive as `WEV_WHEEL` in surface px (248). Measured in the clean touch gate:
   `wheels: 10`, of which `touchWheels: 10` — every wheel in that run was a finger. When it pans,
   **the superseded `dy`-only branch is its declared negative control**, patched by anchor and
   moving exactly the one clause, which is what shows the clause is coupled to the `dx` handling
   rather than passing over a constant. Not yet fixed in any of the three.

**One refusal became enforceable.** `/proc/fsstat` deliberately publishes no storage device, by
constraint 364 and the owner's instruction *"dont mention it in ui"*. That was recorded in
`fsstatText`'s docstring and asserted by a clause with no control — an assertion over something
that never happens, which cannot be shown capable of failing. `--control device-published` now
patches the field back in using `durable`, the expression a later edit would actually reach for,
and moves exactly that clause while 105 hold.

---

## M29 — a text editor you can edit the text in · done · 1 day

50 expectations, with `append-only`, `caret-at-end`, `no-clamp-scroll` and `thumb-at-top` as its
controls.

**Two defects the node probe found in code the browser clauses could not see.** `visColOf` returned
the wrong column in one branch, and the second was in the same shape — both reachable under node and
invisible to every driven clause.

### both dialogs are surfaced, and the second one's menu anchor changed unit · done

Asked for: *"i want to make the save prompt for text editor in web-os to follow the same aesthetic
as the desktop+window pane aesthetic, insteado f just text."* Both dialogs wrote bytes with
`fs.write`, which the page rendered with the terminal widget — a white monospace pane behind Aero
chrome, beside a document that had been a display list since M29. Constraint 396 carries the
argument; the proof is 48 clauses and 13 controls in `bench/m29-editor/probe.mjs` plus
`bench/m9-modal/shell.py --save-as`.

**Three defects this change's own gates found in it, and one it found in the gate.**

- `Math.round` on a button's width, caught by the `ask-row` clause on its first run: `monoRunW` is
  an upper bound and rounding spent the slack, so `No` got a 34 px box for a 34.472 px label.
  Rounding a bound must go the bound's own way.
- A module-scope `monoRunW` call for the label column, which threw
  `Cannot access 'chars' before initialization` at import — the program failed to load at all.
  `monoRunW` is a hoisted `function`, so the call LOOKS safe; it reads a `const` declared hundreds
  of lines below. `node --check` passes over it (288), and a comment beside it claimed it was safe
  for exactly the wrong reason.
- Both stale-boolean crashes. `isDialog` was found by `/code-review`; `isSaveAs` was found by
  looking for the same shape again, which is the useful half — one fix per dialog, and the second
  would not have been found by running anything.
- And the m9 rig was DISHONEST before any of this: it focused `.terminal`, which
  `WinHost.#surface` destroys, so the headline run had been scoring the X closing a CLEAN editor
  since M29.

**And a critic found two more that no run would have.** Both were silent: the type menu's anchor
was passed in CSS px where `win_menu` takes surface px, so the popup opened 28.5 px ABOVE the field
it changes at dpr 2 — measured — with the kernel raising nothing, because it opens a correct popup
at a point nobody is looking at. The clause watching it read `saveAsBoxes`, which is CSS px and
correct in both worlds, and the control re-implemented the bend against that same pure function. The
second was `const sym = ev.a | 0` shadowing `keysymOf(ev)`: a keysym record carries `ev.a === 0`, so
`step` was always 0 and Left/Right moved the Save As ring nowhere while the close dialog's identical
pair worked. **What closes the first is making the CONVERSION a published function**
(`saveAsMenuAt`) and scoring it at more than one ratio, plus a browser clause on where the popup
LANDED — and the rig now drives at dpr 2, because `Math.round(v * 1)` is `v` and the two worlds are
identical at dpr 1. Three more findings in the same pass: the dialog was created at its SURFACE's
size, so every first frame was squashed 0.83 vertically until a `WEV_CLIENT` landed; `saveAsLive`
had dropped `askLive`'s height conjunct; and `saveAs.boxes`/`btns` were written every paint and
never read.

**The Save As guard's control fires 3 of 3 where the close dialog's fires 2 of 3, and the
difference is the dereference.** Every printable byte queued behind Esc reaches `saveAs.stem`;
only some batches reach `dialog.focus`. Four frames to one, measured, by patching the served
program. Recorded and not tuned (`docs/PRACTICES.md` P11).

---

## M30 — one endpoint, and it is the product · done · 1 day

`scripts/publish.py` assembles `build/publish`: `index.html` at the ROOT plus `www/`, `src/` and the
provider manifest's run-time rows, and **NOTHING else** — no docs, no proof pages, no scripts, no
markdown. Files are copied verbatim, so "no build step" still holds for development.

**`PROVIDER_MANIFEST` is DERIVED** from `src/kernel/providerfs.mjs`'s `path:` rows and refuses an
empty parse, because those rows are fetched at run time and are invisible to a static scan —
omitting them ships a site that boots and is a mount short (**343**). `_headers` is GENERATED from
`scripts/serve.py`'s `ISOLATION_HEADERS`, so the deployed origin and the local server cannot
disagree about isolation (**341**).

`wrangler.toml` is an assets-only Worker, read from the REPOSITORY so it is reviewable in a diff.
**Two keys are absent on purpose and the reasons live in that file's comments** — `run_worker_first`
would stop `_headers` applying and silently drop COOP/COEP, and
`not_found_handling = "single-page-application"` would answer 200 with the OS for every repository
path (**345**). With the build command unset the deploy FAILS rather than publishing a half-product
(**344**).

**The proof** is `bench/m30-endpoint/probe.py`, over the publish directory and not the repo, with
every non-product path asserted 404. `--prove-failure` scores every control, each moving its
declared subset; `omit-providers` moves exactly one clause while the desktop still comes up green,
which is 343 as a world. **The clause and control counts are not written here** — the run prints
both, and the two figures that used to be in this section had each gone stale by a factor.

**`UNFETCHED` in `scripts/publish.py` is the one reference the product may carry to a file it does
not publish.** Two rows, both attack fixtures for capabilities `src/libos/lockdown.mjs` DELETES, so
the URL is never fetched — and each row carries a `guard` needle in `lockdown.mjs` that must still
be present, so the allowance refuses the whole assembly when the capability comes back. That guard
is what makes it an exemption with an expiry rather than a stale `KNOWN_RED`.

**The M30 crawl also closed hand-written copies**: `mountOp` in `src/kernel/calls.mjs` now calls
`journalMeta`, and five more pages were converted to `requireIsolation`.

**The deploy succeeded and the product did NOT boot, TWICE, for two faults neither of which is in
the files.** Both were in a response header, which is why 34 of 34 registered checks were green
through them: every check is served by `scripts/serve.py`, so the suite measured the harness's own
capabilities rather than a host's.

1. **The filesystem did not mount** (347, **D46**). The origin ignores `Range`, which RFC 9110 §14.2
   permits; the `local` provider's capability probe refused every 200; `/usr`, `/etc` and `/bench`
   were all ENODEV, so `seed.why` read "there is no base to copy" and the desktop died on `term`.
   `rangeOptional` on the `local` row is the fix. `bench/range-optional/` is the gate — 22 node
   clauses over two real origins and 9 in Chrome over the bare URL — and its control reproduces the
   three deployed notes byte-identically.
2. **M6's process-realm policy was absent** (346). `lockdown.mjs` ships in `src/`; the CSP is a
   header `serve.py` sent and nothing else did. `TARGETS` does not remove `eval` or `Function`, so
   every deployed realm could evaluate text no linker checked. `publish.py` now generates a second
   `_headers` rule derived from `serve.py`'s own prefix and policy, and the probe asserts the
   policy is THERE and that it is ONLY there — two clauses, one control each.

**A prediction in that second change was falsified by running the control, and the subset stayed
PUT.** `theProcessRealmPolicyIsOnTheWire` was added to `omit-src`'s declared set on the reasoning
that a tree with no `src/` has no realm script — and `--control omit-src` reported it GREEN, because
`src/libos/process.mjs` and `src/libos/syscall.mjs` are provider manifest rows and are published by
the `providers` root. The row was taken back out.

**The post-deploy verification is three commands**, and they have been run — **all three as
wanted**, so constraint 346's last paragraph is measured and the silent direction does not exist on
this host:

```sh
curl -sS --path-as-is -D- -o /dev/null https://nickchafy.com/src/libos/process.mjs                 # CSP present, 13,691 B
curl -sS --path-as-is -D- -o /dev/null https://nickchafy.com/src/kernel/../libos/process.mjs       # CSP present, 13,691 B
curl -sS --path-as-is -D- -o /dev/null https://nickchafy.com/src/libos/../kernel/kernel.mjs        # CSP absent,  121,085 B
```

The middle row is the one that mattered: the dot-segment spelling of a realm path is normalized
before `_headers` matching, so it carries the policy rather than serving realm bytes bare. It is a
host behaviour and not a guarantee — Cloudflare documents matching and selection separately — so the
block stays here to be re-run after a host change.

**And a reader then hit a preflight failure in Firefox that was NOT this, and the page misreported
IT (constraint 348).** The report was *"3 required capabilities missing. The kernel cannot boot."*
naming `worker is isolated`, `OPFS sync handle` and `worker can block`. All three are probed inside
ONE worker built from a `blob:` URL, and the two detail strings in the report were the FALLBACKS
rather than `workerProbe.syncError`/`blocksError` — so neither key was set, so that worker never
ran. One fault, three rows, and the rows pointed at OPFS and Atomics, neither of which had been
asked. Measured against the deployment with Firefox 156 headless over WebDriver BiDi: `preflight:
"ok"`, 10 rows, zero MISSING, the worker answering `{isolated: true, sync: true, blocks: true}` —
the same on `build/publish` served locally and on the repo's `/www/`, and the same for a CLASSIC
worker built the same way. So the deployed origin and `type: "module"` are both excluded, and the
remaining cause is local to that browser.
**The gate is `bench/shell-landing/firefox-preflight.py`**: 7 clauses, and it takes a `--url` so the
deployment is read by the same clauses as a local tree — `7 of 7` against
`https://nickchafy.com/` and `7 of 7` against the tree. Its two controls break the two branches
SEPARATELY, because one `catch` is not the other: `no-worker` fails the load (the asynchronous
`onerror` path) and `worker-refused` makes `URL.createObjectURL` throw (the synchronous path, which
did not exist before the fix). Each moves EXACTLY the declared six and holds
`preflightReachedAVerdict`, which is the positive control for the read — a page that threw before
rendering moves every clause and would otherwise look like a well-reported fault.
**And `no-worker` CONFIRMED 206's shape rather than assuming it**: Firefox's error event for a
worker that cannot load carries no message at all, so the fault reads *"it failed to run, and the
error event carried no message"*. That branch is load-bearing, not defensive.

**The deployed boot failed for two reasons, and fixing the first is what exposed the second.** A
reader reported `Error: /src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms`.

| | before | after 350 | after 357 |
| --- | --- | --- | --- |
| deployed boot | 5.21 / 6.39 / 6.32 s | 1.81-3.18 s, median 2.17 | median 2.31 s |
| boots that failed | 1 in 5 | 4 of 52 | **4 of 25** |
| loopback boot | 0.85-1.04 s | - | - |

**The 4-of-52 is NOT a steady rate and the first reading said 4 of 22.** All four failures fell
inside the ~30 minutes after a deploy; 30 later boots on the same unretried code were clean, 20 of
them consecutively. The defect is established by a captured failing boot, not by a rate — see 357,
which carries the correction and the reason a per-boot figure may not be quoted.

**350 was LATENCY x manifest length**: `mountProvider` read each of 62 objects in its own round
trip, so a good deployed boot spent ~60% of a 10,000 ms staging ceiling waiting. `READ_CONCURRENCY =
6` closed it, and the cost is that the thrown failure is now collected by index and the lowest
thrown, because several can fail in one batch and the path is in the message.

**357 was the absence of a retry**, which 350's speed-up made visible as the only remaining failure.
A captured failing boot carried `{"exit":1,"errno":29,"rows":0}` — EIO, from `files --desktop`'s own
account — with `seed: null` and `providers: null`: one failed read refused the whole mount, so
`/usr` was absent, nothing was seeded and the desktop had no icons. The origin does fail a request
for an object that exists — **one transport failure in 930 requests pooled**, measured apart from
the boot by `bench/m3-provider/origin-blips.py`, with no status to read (212's shape). A filesystem
that refuses on any one of 62 reads has no margin at any rate above zero, so the fix is justified by
the failure mode rather than by the figure.

**The retry did NOT close it, MEASURED. 4 OF 25 boots still failed.** Taken 2026-12-11 against the
deployed origin carrying `READ_ATTEMPTS = 3`: median 2.31 s, and failures at boots 7, 14, 15 and 22
— three of them the same `no process took WROLE_DESKTOP within 10000 ms` at ~16 s. So the retry is
sound in itself and gated by 110 clauses, and it is NOT the fix for what a reader hits.

**What the fourth failure shows, and it reframes the whole diagnosis.** Boot 7 failed in 0.53 s with
`/www/shell.mjs did not load … '/src/abi.mjs' does not provide an export named
'MONO_ADVANCE_PER_PX'`. Both files exist and agree in the repository, so **the origin served two
objects from two different builds in one page load**. A Cloudflare assets deploy is not atomic
across objects, and the boot reads 62 of them.

That explains the clustering a transport-blip rate never did: in both measurement rounds every
failure fell inside the window just after a deploy, and 30 boots then 12 boots later were clean.
**A retry cannot fix non-atomicity** — asking twice during a mixed deploy returns the same mixed
state, which is why the rate did not move.

**What is owed, and it is now a different question.** Not "how often does the origin blip" but
"what does the OS do while a deploy is in flight". **37 consecutive clean boots now stand on the
settled deployment** — 12 after one deploy, then 25 started once a `curl` for a string only the new
build carries confirmed the next was live, max 2.36 s. So the failure window is narrower than the
time it takes to confirm a deploy landed, and both failing runs had begun while propagation was in
flight. The capture still owed is a FAILING boot with `report.retries` read off it: non-zero retries
with EIO would mean the retry fired and was not enough, zero would mean the cause was never a
transport failure. None has recurred in those 37, so there has been nothing to read.

**The answer to that question is a build manifest, and it is detection and NOT prevention**
(**359**). `scripts/publish.py` writes `/build.json` as `{id, files}` over the tree it has just
assembled, and `src/abi.mjs` holds the path, the digest shape and the parser — the kernel and the
page are the two readers, so the file can belong to neither. **`id` is a LABEL and `files` is the
CHECK**: one stamp answers which build a load thinks it is, and only a per-object digest answers
whether these bytes came from it. The id is derived in Python only, from the sorted `(path, digest)`
listing, so there is one deriver in the one language that publishes. A mount whose object disagrees
with its manifest row refuses **ESTALE**, and the page says the one thing that fixes it: reload.

**What cannot be covered is named rather than implied.** The module graph is linked by the BROWSER,
so `/www/shell.mjs` importing a symbol `/src/abi.mjs` does not export still fails exactly as it did
— before the kernel starts, with no syscall and no mount involved. The manifest turns that from a
sentence about a missing export into a sentence about a mixed deploy. **An absent manifest leaves a
boot UNVERIFIED and MUST NOT refuse it**: the repository publishes none, so every check in the suite
answers 404 for it, and a gate that refuses the development server is a gate nobody runs.

**Two reads of one file in one load can land on two builds, and that world is silent without A
COMPARISON.** The page reads the manifest from the window and the kernel reads it through
`readRange` in the worker — exactly two, counted. A manifest answering a DIFFERENT id on its second
read mismatches
**nothing**, so every mount reports `verified` while the page runs modules from another build. That
world is 358 with the gate for 358 reporting success, and an id comparison is the only thing that
sees it.

**The gate is `bench/mixed-deploy/probe.py`, and it replaced a claim this section SHOULD NOT have
MADE.** The three worlds first written here were forced during development against a real origin
with a real digest disagreement — but by a throwaway under a job scratch directory, and a scratch
path is not a citation (`authoring-style`). The claim was withdrawn before the rig existed rather
than left standing, because `grep -c` for `mountState`, `idDrift`, `pageId` and `#alert` across
`scripts/check.py`, `bench/m3-provider/probe.mjs` and `bench/m30-endpoint/probe.py` was 0, 0 and 0.

**The subject is a detector, so it has two failure directions and only one of them is a broken
product**: silence on a mixed deploy, and a banner over a healthy boot. A product-plus-controls
shape cannot hold both, so the rig declares EVERY clause's value in EVERY world and scores against
that matrix — the clean world IS the banner's negative control and the faulted worlds ARE silence's,
which is why the two banner clauses are opposite polarities of one invariant and not one conditional
clause. `audit_matrix` refuses to run a clause declared the same in every world, which is the
structural replacement for inversion here: an assertion over a constant inverts, fires, and verifies
nothing. **14 clauses over 8 worlds, 0 disagreeing, 0 stale**; under `--prove-failure` every world
reports every clause red with 7 of 8 reaching `phase: live` and **0 timeouts**, so the proof is not
a BROKEN run wearing a success. **No clause reads prose** — the verdict words are parsed from
`src/kernel/providers.mjs`'s own `BUILD` table and the errno name comes from the running page's
`abi.errName`, so the banner's wording can change without touching a clause.

**`id-drift` is the world worth the most, because every other clause reads true in it.** A manifest
answering a different id on its second read mismatches nothing: all three mounts report `verified`,
`mixed` is false, and the page runs modules from another build in total silence. The id comparison
is the only thing that sees it.

**What is still owed, stated rather than implied.** It is NOT registered in `scripts/check.py`, and
that is a decision with a reason: eight worlds need eight distinct origins including the repository
root, which is not the suite's one-browser-one-origin model, and it would add ~46 s to a 437 s run
(`docs/PRACTICES.md` P4). The committed probe plus `--prove-failure` is the failing-capable check,
which is `bench/m30-endpoint`'s and `bench/m31-bin`'s own precedent. **A second engine is owed**:
there is no `bench/mixed-deploy/firefox-*.py`, so every figure above is Chrome's. And one world is
not forced — a mixed build across TWO providers, `mountState`'s `split` branch — because
`cfg.usrProvider` is unset on the landing page, making it a drift risk rather than a live defect.

**One fix here was a total outage and a critic found it.** `parseBuildManifest` tested a digest's
LENGTH and not its character class, so 64 `z`s — and correct digests spelled in uppercase — parsed,
then disagreed with every row, refused every mount and killed the desktop from a CORRECT origin.
That is strictly worse than the intermittent mixed read it exists to catch. The hex class is now
tested for the id and for every row, and removing the test makes `src/abi.mjs` refuse to load.
**`/build.json` is also the one file `_headers` sends `no-store`**, for the same direction of
reasoning: a cached manifest describing a tree that has since been redeployed mismatches everything.

The suite still has no Range-ignoring world and no policy-free world:
`scripts/check.py`'s per-server `Recording` subclass and `Control.serve_kwargs` are the machinery,
and `--negative ignore-range` is one `serve()` parameter away. **It also has no flaky-origin
world**, which is the blindness 357 was found through rather than by: every registered check is
served from loopback, which neither adds latency nor drops a request, so the suite could not see
either defect and cannot see either fix. `bench/m3-provider/probe.mjs` is the gate for both
mechanisms and `origin-blips.py` for the origin's own rate; the boot figures needed a real network
and nothing else produces them.

### the published build forgets its volume · done

Asked for: *"instead of having the save be persistent, when saving changes they should all just be
in the local browser. on reload it should reset. only when an admin/edit flag is enabled will saves
be persistent."* Chosen mechanism, by the owner: a build-time flag, persistence off in the deployed
site and on for local dev, with no per-user toggle. Constraint 395 carries the argument. **It adds
no storage code**: M26's ramdisk (364) is the device, and `cfg.ephemeral` only chooses it — asked
BEFORE `syncHandleWorks`, because the probe is the thing that touches OPFS.

**The first design would have shipped and then reddened a clause about something else.** It
rewrote `export const EPHEMERAL = false` to `true` inside a published COPY of a repository file.
`scripts/publish.py`'s own header says every published file is copied byte for byte and no path
inside one is edited, and `theServedBytesAreTheRepoBytes` asserts it. So the flag is a GENERATED
file instead, which is `_headers`' and `/build.json`'s arrangement — and that inverts the default:
absence means a developer's tree and persists. The fail-closed direction is unavailable and is
stated rather than quietly traded (395).

**Proof:** `thePublishedBuildIsToldToForgetItsVolume` reads the flag off the ASSEMBLED bundle's
wire; `theBootedProductForgetsItsVolume` reads `report.seed.store`, which is the kernel's own
answer. `--control omit-buildconf` moves exactly those two, and all 15 of
`bench/m30-endpoint/probe.py`'s controls move exactly what they declare.

**What it costs, measured and unmeasured.** An ephemeral volume takes the inline storage edge, so a
deployed reader loses the I/O worker's head-of-line protection (58, 59) — but those figures were
taken against OPFS flushes a ramdisk does not perform, so they are an upper bound and the
ramdisk's own contention cost is **not measured**. `STORE.quota` is `null` on RAM, so `df` draws
`-` and a runaway write grows tab memory with nothing to refuse it.

### the whole filesystem is editable on a published build · done

Asked for: *"i would prefer if the entire filesystem is editable by the user"*, *"even if it breaks
things. this allows the user to play around and see what happens when things are changed"*, *"and
then on reload it is fixed"*. Constraint 397 carries the argument. The reader's own report was a
Save As that could not escape `/usr/doc`: the dialog derives its folder from `savePath` and offers
no way to change it, and `nameFault` refuses a `/` on purpose so the folder line cannot lie — so on
a read-only file it is a dead end by construction.

**It adds no storage code and no syscall.** `/usr`'s bytes were already fully resident (78), so
`ProviderTree` hands the filesystem the tree it already reads, as a backing store. The rejected
alternative was priced first: copying the whole base into the volume at boot costs **~450 ms** —
119 files, 9,372,417 B, scaled from `bench/m19a-seed/results-headless.json`'s `nofsync` phase at
3.681 ms/file — 247 journal records, and roughly double `/usr`'s resident footprint. The bytes are
nearly free (all 248 chunks are ~1.24 ms of device write), so the cost is per-file fixed overhead
and the WAD is not it.

**The flag is `cfg.ephemeral` and NOT `ramMode`, and that is what kept twenty gates green.** The
registered suite runs without `BUILDCONF_AS`, so `/usr` stays `MNT_RO` there and every existing
EROFS expectation stands unedited across `m19a`, `m20`, `m22`, `bench/m3-provider` and
`bench/m5-sh`, plus four negative controls whose `Expect(held=..)` partitions would otherwise be
wrong. `ramMode` is the wrong flag twice: a browser that refused the OPFS handle sets it (363), and
`--negative patched-no-opfs` forces it inside the suite.

**Proof, in two arms, because one arm proves nothing.** Against the assembled bundle: `ctrl-S` on
`/usr/doc/doom.txt` answers `[saved 13083 byte(s)]`, `cat` reads the mark back in a different
process, `mkdir /usr/freshdir` lands and `ls /usr` lists it, `rm` leaves `cat: ENOENT` — and after a
reload the file is back, the mark is gone and the directory is gone. Against the developer tree on
the same repo the same keystrokes answer `EROFS — NOT saved` and `mkdir: /usr/freshdir: EROFS`.
19 of 19 clauses, both arms. Without the second arm the first cannot tell a writable base from a
system where nothing is read-only, which is the anti-vacuity shape
`bench/m19a-seed-firefox/firefox-session.py` already records for the seed.
`bench/writable-base/probe.mjs` is the node-only gate over the real dispatch table.

**Three layers refused a write and all three had to be addressed** — the mount's flag, the
filesystem's own `mutErrno` ahead of the lookup, and `F_SYNTH`'s ops row, which carried no `write`
at all. Clearing `MNT_RO` alone changes nothing a clause can see, which `seed-moves-base`'s own
`why` had already recorded as measured.

---

## `top` shows RATES and not lifetime totals · done

**The kernel keeps monotonic counters and the VIEWER subtracts two readings and divides** — `top`'s
own arithmetic, and the only one available: the kernel cannot know a reader's cadence, `/proc` is
never cached and constraint 72 keeps the trace ring clock-free (**332**). `makeRates` in
`src/bin/top.mjs` is the one rate arithmetic.

**The divisor is the MEASURED interval and never `REFRESH_MS`** — the loop refreshes when at least
that has passed, so the nominal figure over-reports by exactly the slip, four-fold at a 4 s refresh
and with every cell looking plausible. `account.refreshMs` is what the program was TOLD and
`account.sampleMs` what it MEASURED, two fields because P12 wants a clause to read the first and the
division to use the second. `KRNL%` and krnlms/sec are ONE number scaled, so only one of them is
ever computed.

**The first sample and a backwards counter both answer `UNKNOWN_CELL`, and a measured zero answers
`0`** (**333**) — "idle" and "not yet measured" are two claims, and a reader who cannot tell them
apart kills the wrong process. **The totals are NOT in the table**: they are in
`/proc/<pid>/status`, because a tenth column is paid for out of `PROG` (**334**).

**The gate.** `bench/m26-rates/probe.mjs` is 20 clauses against the REAL `src/bin/top.mjs` and
`src/kernel/advance.mjs`'s own table. It prices the grid in CSS px — the pre-rates gap between
`STAT` and `CALLS` was 0.02 px and is now 4.66 — and REFUSES the tenth column htop's `TIME+`/`CPU%`
pair would need: 46.4 px paid out of `PROG`, 20 characters of program name instead of 28. **It also
found a defect in this change**: `toFixed(1)` on a percentage is unbounded in glyphs, so a fault
reading drew nine of them over `READ/s` (334). `--control` substitutes the NOMINAL divisor — the
same counter deltas over 4,000 ms read 500 calls/s instead of 125 — and must move exactly one
clause. `--negative forget-samples` drops the previous sample after every read, so every figure cell
is the unknown mark: 5 red and 41 intact on m16, with the PARTITION clause green beside them.

---

## M31 — every program a reader can type, and the one that took the session · done · 1 day

Triggered by a report that `yes` crashes web-os, and the ask was which programs are worth keeping.
**Nothing was cut.** 35 files in `src/bin/`, 35 rows mounted into `/usr/bin`, both set-differences
empty — there is no program a reader cannot reach and no mount row without a file. The full review
is `docs/designs/REVIEW-BIN-2026-12.md`.

**Proof.** `python3 bench/m31-bin/probe.py` — all 35 programs at the REAL prompt on the landing
desktop, one page load each, ~13 min. `tookSession: []`. Latency across the 35 is **0.3–2.8 ms**
against a 150 ms ceiling. `--prove-failure` restores the defect and reports `latencyMs: null`.
`scripts/check.py --only m4`, `--only m5` and `--only landing` all 1/1 after the change.

**`yes` was not useless, it was broken** (constraint 349). A pty write is a main-thread render:
`writeOutput` calls `#wakeMasters` on every push and `term` turns ONE `read(master)` into ONE
display list however few bytes it read, so the cost of reaching a screen is paid per write. A cap
counted in 1,000,000 WRITES of `y\n` asked for a million renders; the page could not answer a
`page.evaluate("1")` at all. It writes a `MAX_INLINE` block of whole lines now and answers in
1.0 ms. Deleting it was the wrong cut twice over: it is the system's only endless source, which is
what makes `yes | head -1` expressible, and it backs `www/m4.html` PROOF 1 and `www/m5.html`
PROOF 9.

**The probe's first clause was wrong and would have reported eight working programs as BROKEN.**
It scored on *did a prompt come back*; `desktop`, `editor`, `files`, `img`, `paint`, `top`,
`term` and `winopen` open a window and poll, so in the foreground they hold the prompt as long as
they run, which is what every shell does. In a table a reader was being asked to cut programs
from, that is the worst available failure. The reading is the page's own latency now — the thing
the bug actually destroyed — and the two populations are three orders of magnitude apart, so the
ceiling needs no tuning. **The prediction was nine and the measurement was eight**: `sh` was
reasoned to hold the prompt and reads `ok`, because a nested shell prints a prompt of its own.

**Two more defects came out of the review rather than the crash.** `src/bin/sort.mjs:4` cited
`MAX_SLURP` in `std.slurp` and there was no such identifier — the bound was an unnamed default
parameter, so the one comment explaining why `sort` cannot stream pointed at nothing. It is a named
export now. And the fix's own first cap was in BYTES, which for `y\n` is the SAME cap and for
nothing else: measured over `y` / `ab` / `hello`, 1,013,762 / 675,831 / 337,900 lines, a 3x spread
on an argument nobody varies. Found by a critic, not by the author.

**A peer session routed in two more, and corrected the severity downward on the way.** The
comment-pruning session was handed them as its own, established by `git log -S` that the files were
this work's, verified both against the code, and passed them on saying the headline overstated
them. (1) The line cap was never CLAMPED — `offered += perBlock` can only land on a multiple of
`perBlock`, so it overshot by up to `perBlock - 1`, 1,013,762 for `y`. It is clamped now and
answers exactly 1,000,000 for four argument lengths. **Not reachable through a pipeline**: the
reader closes during the first block, so SIGPIPE arrives on write 1 or 2 and the cap is never
consulted — a wrong number in a diagnostic, not a changed stream. (2) `bench/m31-bin/probe.py`
cited `WRITE_CAP` in the present tense, a constant gone since `d1ad3c6`.

**And the figure chosen to prove the byte-cap fix proved nothing, which is the sharper find of the
two.** The docstring cited 1,013,762 as the byte cap's answer for `y`; the line cap's answer for
`y` was 1,013,762 as well, identically, so the number offered as the difference was also the
present behaviour and a reader checking the default argument would read the claim as false. A
contrast must be stated on an input where the two differ — the SPREAD here, never one figure.
Fixing the clamp then exposed a fourth: the short-write resume still bounded itself by `block`
rather than the clamped `out`, so it would have written past the cap the clamp exists to hold.

**The control refused to run rather than prove nothing, TWICE.** Its first version patched the
write and not the accounting, so the loop still ran 31 times, wrote 62 bytes, and came back GREEN
quoting the FIXED program's own total — a control that patches a SUBSET of a derived quantity is
indistinguishable from the fix. When a rename then moved the second site, the `STALE AS A RIG`
guard refused the whole run. It patches ONE line now, the block itself, and every other quantity
is derived from it, so a half-world is not expressible.

**What is owed.** The latency is read AFTER the 8 s wait, so this probe is a floor on the damage
and not a measure of it: a program that freezes the desktop for seven seconds passes. And the
review covers only whether the windowed programs gave the prompt back — their own surfaces are not
reviewed by it.

## PDF — a document read without a font rasterizer · done · 1 day

The ask was pdf reading. A PDF carries its letterforms as embedded font programs and the display
list has no path op, so there is no route from an outline to a pixel here — which makes the shape
of the answer the whole decision. The parse is `src/views/pdf.mjs` and the window is
`src/bin/pdfview.mjs`; **the glyphs on screen are the shell's two typefaces and never the
document's**, and what the program owes a reader in exchange is a COUNT of everything it could not
draw, on the status band. `src/doc/pdfview.txt` states it to a reader and names the three
approximations by name.

A view and not a block inside the program, which is `src/kernel/exec.mjs`'s allowlist earning its
keep: the parse holds no capability, so all of it runs under plain node and a probe can reach it.
A parse this size inside `src/bin/` would have been gated by nothing.

**Proof.** `node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/probe.mjs` — 47
clauses over the real view, in plain node. Two corpora: the shipped `src/share/sample.pdf`, whose
every asserted figure is `scripts/mkpdf.py`'s, and in-memory fixtures for the three structures that
cannot be written legibly by hand — a cross-reference stream with a PNG predictor, an object
stream, and a subset font with a `ToUnicode` CMap. **The inflate is scored against `node:zlib`'s
output**, an independent encoder being the strongest check available on a decoder.
`python3 bench/pdf/firefox-pdf.py` is the second-engine gate and reaches the four things node
cannot: the stripped realm, the import allowlist, the provider mount, and Firefox. 13 cases, and
its ink phase reads **14,342 ink px above the status band against 0** for a file with no pages.
`scripts/check.py --only landing` covers the wiring — the menu row, a real click opening a window,
and the `doc/` pairing — and `--only m10`, `--only m23` and `--only m14` confirm the
`share/sample.pdf` row shifted no listing index.

**Negative controls.** Ten, each declaring the clause subset it moves, both ways: a declared clause
that still passes and an undeclared clause that fails are each a refusal.
`cmap-stops-at-a-name`, `blind-font-invents-letters`, `no-inflate-ceiling`,
`refusal-forgets-its-fields`, `no-png-predictor`, `no-object-streams`, `mirrored-rotation`,
`stray-ends-the-page`, `guess-an-unnamed-glyph`, `decrypts-anyway`. **Every one is a world this
work really shipped** — seven found by reading documents, three by a critic.

**And the critic found the one the author's own gates were built to miss.** `DL_CLIP` intersects and
never replaces, and `DLC_RESET` is the only way out of a clip; `repaint` pushed the status band's
region after the page's, the two do not overlap by construction, so the intersection was empty and
**the whole status band was clipped away on every page that rendered**. No errno: `win_draw`
validates a clip against the surface and not against the live region. The band is the honesty
mechanism the page is drawn with, so the program kept its picture and lost the only thing telling a
reader what was missing from it. It survived on exactly one page — the no-pages case, where
`view.model` is null and the page clip is never pushed — which is the case `bench/pdf/firefox-pdf.py`
used as its control, so the gate compared page-area ink between a window whose band was gone and a
window that was nothing BUT band, and passed. The first repair of the gate was wrong too: a band
cut at 0.85 of the canvas height put 78 rows of page into the band's count, so with the band gone it
still read 636 ink px and still passed. The reading is the last 18 device rows now, which is inside
a 22 CSS px band at any ratio, and with the reset removed it reads **0 against 692** and goes red
naming the cause. Three other findings were fixed with it: a quarter-turned page was drawn
**mirrored** (both the 90 and 270 branches composed with the y flip to determinant +1, measured
before and after); a stray `)` in a content stream was read as end-of-stream and **dropped the rest
of the page** in silence; and a `/Differences` glyph name this tree cannot resolve fell through to
the base encoding and **drew a letter the document had said it was not**. Four harness defects came
with them — a case asserting nothing, a clause that could not fail for the defect it named, a
ternary whose branches were the same string, and a timeout scored as a pass.

**The corpus found what inspection did not, and that is the finding.** 51 real documents were read:
49 parse, 2 refuse by name, none throws, 1–158 ms. Four defects came out of that and none out of
reading the code. (1) `parseToUnicode` exited on its first token, a CMap opening with `/CIDInit`,
so **every conforming CMap parsed to zero entries** — and an empty map and an absent map behaved
identically everywhere downstream, so the symptom was 484 invented characters on one page and no
error anywhere. (2) A composite font with no map had its glyph indices read as code points, which
draws plausible nonsense; a glyph index names no character, so those runs are bars of exactly the
width the font's own `/W` gives. (3) An encrypted stream handed to the inflate decoded without end
— bytes that are not deflate still decode — measured at a 4,831,838,208 byte allocation. (4) A
refused oversize parse left `pageRefs` unset, so a correct refusal reached the caller as a
TypeError.

**And the fifth came from the real artifact, with every node clause green.** `env.std.getopt`
answers `operands` and the program destructured `args`, so `args[0]` threw before `win_create`: the
start-menu row ran a process that opened no window. `--only landing` named it by program. A probe
that drives a pure module cannot see a defect in `run`.

**What is owed.** No check registered in `scripts/check.py` asserts the PARSE — `landing` covers
the wiring and the two bench probes cover the reading, which is `bench/m31-bin/probe.py`'s position
and is stated rather than hidden. The ink phase reads that the page reached the canvas and not
that it is the RIGHT page; the text clauses carry that, and they read words rather than pixels.
Encrypted documents, image codecs (`DCTDecode`, `JPX`), shadings, curves and non-rectangular clips
are each counted and none is drawn. A rotated page's glyphs are not rotated, there being no
transform in the display list, and `r` is what lets a reader put them upright.

## PDF — the document's own letterforms · done · 1 day

The first PDF milestone drew a page in the shell's two typefaces and said so. The reader looked at
it beside the original and the answer was no: *"the formatting and font is not correct"*, and
separately that *"resizing the window changes the actual pdf output, which should not be
happening"*. Both complaints had one cause. The letterforms were substituted, so every width was
the shell's rather than the document's, and `DL_TEXT` carries an INTEGER size, so a 9.96 pt run was
drawn at 8 device px in a small window and 17 in a large one -- a different page at every size.

**So the outlines are rasterized and blitted.** `src/views/raster.mjs` fills a path and
`src/views/typeface.mjs` reads the font programs; `src/bin/pdfview.mjs` composes a page bitmap and
sends it through `DL_BLIT`, which is `src/bin/doom.mjs`'s route for a software renderer applied to
type. The display list gained nothing — no path op, no font, no new flag — and that is the test
this had to pass.

**Three formats, because the corpus has three.** Measured over 50 documents, 338 font resources on
their first three pages: 120 `/FontFile` (Type 1), 115 `/FontFile2` (TrueType), 35 `/FontFile3
/Type1C` (CFF), 2 `/OpenType`, and 66 with no program at all. None is a rarity, so all three are
read; an `/OpenType` wrapper is unwrapped to the CFF inside it.

**Proof.** `bench/pdf/probe.mjs` — 56 clauses. The rasterizer is scored on shapes whose area is
known exactly: a square, an offset square, a 45-degree triangle and a shallow 30-by-3 triangle all
measure to the last decimal, and a circle converges on `pi r^2` as the flattening tightens
(110.239 at 0.2, 112.947 at 0.002), which is what says the FILL is exact and the residual is the
polygon. Over the 50 documents, **220,946 of 296,953 glyphs draw with the document's own type and
87 have no outline this reader can find** — the other 75,920 are standard-14 faces the document
embeds nothing for, which is the document's choice and not a limit here. The reader's own resume is
3,354 glyphs with no fallback and no miss.

**And the resize complaint is answered as a number.** The same page at a 548 px and an 1100 px
window, every figure divided by the fit so both are in points: **the em disagrees by 0.000000 pt on
0 of 102 runs and the last pen offset by 0.000000 pt**, where the rounded-size world disagreed by
0.58 pt on every run. `--control scale-by-the-rounded-size` is that world.

**Negative controls.** Twelve now. The two added here are `scale-by-the-rounded-size` and
`tj-offset-moves-only-the-end`.

**What the corpus found that inspection did not, again.** The right-hand column of every pdfTeX
document was drawn hard against the left text: a writer right-aligns by emitting the whole gap as a
LEADING `TJ` adjustment — measured at -27135 thousandths, 296 points — and the adjustment was
applied only to the run's end position and not to the glyphs after it. A `TJ` array is one run per
segment now, breaking at 1.5 em, which is measured: that page's kerns are 31 to 375 thousandths and
its positioning jumps 21,312 to 30,734. Computer Modern carries its weight in a two-letter code, so
`CMBX10` read as neither bold nor anything else and every heading came out regular. And a glyph
that exists and is BLANK had to be made distinct from one the font does not have, or every space on
a page of prose counts as a glyph that failed to draw — 185 of 1,220, measured.

**What is owed.** A composite TrueType glyph is placed by its offset and any scale or rotation on
the component is ignored. A standard-14 face still falls back to the shell's typeface, and will
until this tree ships metric-compatible outlines. The glyph cache is dropped whole at its cap
rather than evicted, so a reader who zooms through every step pays one refill. No check registered
in `scripts/check.py` asserts the rasterizer; `bench/pdf/probe.mjs` and `bench/pdf/firefox-pdf.py`
are the gates, which is `bench/m31-bin/probe.py`'s position and is stated rather than hidden.

## Open experiments

Cheap measurements that should happen before the milestone that depends on them. `PLAN.md` §10 has
the full list of unresolved items. **The first row is retired** — struck through, with its result,
because an experiments table that drops its answers teaches the reader to re-run them.

| Experiment | Before | Cost | Why |
|---|---|---|---|
| ~~Can `Atomics.notify` interrupt a worker inside a synchronous OPFS read?~~ | ~~M4~~ | 0.25 d actual | **DONE — no, it cannot, and the ABI is honest anyway.** A thread in a synchronous call is not in `Atomics.wait`, so the notify woke 0. But the handles are in the I/O worker since M0b, so the CALLING process parks and is interruptible; a signal waits one chunk, **10 µs p99**. `bench/m4-intr/probe.py`, constraints 86–89. |
| Why is spawn 1.3–1.6× constraint 19's figure on this build? | M1 | 0.25 d | M0 excluded `Blob`/`createObjectURL` and classic-vs-module; what is left is the patch build, script size, and sample count. Re-run gap-04's own spawn harness here. M1 spawns constantly, so an unexplained 1.5× is worth a quarter day. |
| Does the worker ceiling knee between 256 and 3,200? | M1 | 0.5 d | M0 stopped at 256 with zero failures but per-worker cost was still rising. Constraint 17 sets the design limit at 1,000, which sits inside the unmeasured gap. |
| Is a journal append plus `flush()` durable across a kill? | before storing anything real | 1 d | The spec says "attempt to transfer" and allows a no-op. Build the zip-export affordance regardless. |
| What does `kernel worker: undefined` name, and why did one live boot need a retry? | before 385's class is called closed | 0.25 d | Seen ONCE while verifying the deployed build `b644c798` in Chrome: `kernel boot attempt 1 did not reach up: kernel worker: undefined`, with attempt 2 reaching `state: done` and three windows. The retry covered it and no reader saw it, so it is not a defect in the boot — but the whole reported reason is the literal word `undefined`, which is constraint 380's own subject: a string drawn for a reader that names nothing. **The obvious reading is already ruled out, two ways.** CLAUDE.md records that exact signature for a duplicate import — `worker.onerror` with a message of `undefined` in the browser, named at once by node — but that fault is deterministic, and attempt 2 came up on the same page load; and measured on this tree, `node -e "import('./src/kernel/kernel.mjs')"` answers `ReferenceError: self is not defined` at `src/kernel/kernel.mjs:1458`, which is a worker-only global at EVALUATION and therefore a graph that resolved and linked, with no duplicate import binding anywhere in it. So the mechanism is unestablished and is NOT the module graph. What is left is a construction that failed once and reported no reason. Worth a quarter day because a boot that needs a retry on a good network is a boot that can fail on a bad one, and because a reason of `undefined` tells whoever next sees it nothing at all. |
| Calibrate the blur ceiling at boot instead of hard-coding one machine's number | M12 | 0.5 d | Turns an unknown into a runtime measurement, which is strictly better than more research. |
