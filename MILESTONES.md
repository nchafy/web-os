# Milestones

The tracker. `PLAN.md` carries the reasoning — why this order, what each option gives up, and what
the critics changed. This file carries only state: what is done, what is next, and the proof each
milestone owes.

**A milestone is not done until its proof passes and its negative control fails.** A milestone
whose check cannot fail is not done however much of it is written. `CLAUDE.md` §Verification is the
contract.

Estimates are working days for one developer. Record the actual beside it — an estimate nobody
checks is a wish.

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
| M17 | The wheel, the clip, and a list that scrolls | 2 | — | ✅ done — **ACCEPT**, 35 expectations over 3 driven proofs, **the first REAL WHEEL this suite has dispatched**, 57 clauses under node, 2 controls wired and 2 registered UNMEASURABLE with an address, constraint 294 amended and 298 qualified by the proof itself |
| M17a | **A consolidation, not a feature**: one landing desktop, one staging definition | — | 0.5 | ✅ done — the bare URL is the product, `www/shell.mjs` is the only copy of the staging, 17 expectations DERIVED from `/usr/bin` and the mount table, `--negative launcher-stale`, and a Firefox gate with real trusted input |
| M18 | Keys that are not bytes, and a row that opens | 2.5 | — | **done** — 38 expectations over 3 driven proofs, **all green** (6.28 s). It stood at 23 green and **15 red on one listener** until `clickBits` was moved off `pointerdown`, whose `detail` is 0 in BOTH engines, onto the `mousedown` that carries the count (constraint 300) — which is the whole of why that constraint exists. The keysym half was green throughout; `--negative one-click-opens` scores 8 red / 30 intact, the other two controls REFUSE and name the clauses they cannot hold; a Firefox gate with real trusted keys and a `--prove-failure` half |
| M19 | Details, sort, selection, hover | 3 | — | ✅ done — **ACCEPT**, 60 expectations over 5 driven proofs in one 20.3 s run, 5 controls each moving its own named subset (2/58, 2/58, 3/57, 2/58, 4/56), a Firefox gate with real trusted input and a `--prove-failure` half, **constraint 223 reversed on a measurement** — 500 appended moves drop 247 and tail-replaced drop 0 — and an advance table measured in two engines at three ratios before a byte of it was published (302, 303) |
| M19a | The session is a WRITABLE COPY of the read-only base, seeded once | — | 0.5 | ✅ done — **ACCEPT**, 44 expectations over 5 proofs and **three kernels against one volume in one page load**, 3 controls each moving its own named subset (19/25, 6/38, 2/42), 21 clauses under node over **six mount worlds** with a `--control` that reseeds a populated volume, a seeded journal replayed at all 7,763 truncations and 1,109 bit flips, and a Firefox gate with real trusted input and a `--prove-failure` half. **Constraint 28 at a new door, which is constraint 306** |
| M20 | A menu a process can raise, and the mutating verbs | 3 | — | ✅ done — **ACCEPT**, 61 expectations over 5 driven proofs in a 12.7–13.6 s run, **30 driven gestures asserted to an EXACT count**, 4 controls each moving its own named subset (2/59, 3/58, 46/15, 4/57), 99 clauses under node against a fake kernel no gentler than the real one, four errnos asserted BY NAME and separately — EEXIST twice from two different layers, ENOTEMPTY, EROFS — plus a fifth refusal that must carry **no errno key at all**, a Firefox gate with real trusted input over the LANDING page and a `--prove-failure` half, and **constraint 225 promoted to a standing rule, which is constraint 307** |
| M21 | The Recycle Bin, refresh, and a drop target | 2.5 | — | **PARTIAL — the suite is GREEN and the reader's own route is RED** — 72 expectations over 4 driven proofs in a 15.28 s run, all green, **26 driven gestures asserted to an EXACT count**, 4 controls each moving its own named subset (8/64, 7/65, 4/68, 4/68), 87 clauses under node against the REAL `src/fs/vfs.mjs` and 34 more over the two new syscalls with every refusal asserted separately, and **a 26,403-case half-state measurement taken BEFORE the design** that made the origin record a symlink and found restore's order forced. The Firefox gate on the LANDING page scored **8 of 9 green with the ninth RED BY NAME** — the Recycle Bin icon opened nothing, because `src/bin/desktop.mjs` publishes `["files", "--bin"]` and `files` had no `--bin`. **THE FLAG EXISTS NOW** (`grep -c '"--bin"' src/bin/files.mjs` → 2) and the icon opens; the GATE has not been re-run since, so 9 of 9 is expected and unmeasured, which is a different claim. Constraints **309**, **310** and **311**, and `docs/ABI.md`'s 71 corrected to **75 specified / 63 realised** |
| M22 | The shell's remainder: pins, a tray, a reachable band, a real save, and a chord | 3 | — | ✅ done — **ACCEPT**, 73 expectations over 5 driven proofs across **TWO LOADS of one document** in an 11.63 s run, all green, 19 driven gestures asserted to an EXACT count, 3 controls each moving its own named subset (3/70, 3/70, 5/68), and **a 25-chord × 2-engine × 2-run measurement that found freedom is two readings and not one** — all 25 candidates are delivered and only the uncancelled run tells a free chord from a borrowed one (constraint 312). 14 qualify; **D41 takes Alt+\` forward, Alt+Shift+\` backward, Alt+1..9 direct**, and the menu publishes the accelerator the dispatcher listens for. **THE CHORD TABLE SHIPPED WITH NO DISPATCHER AND THE PREDICTED SITE COULD NOT WORK: THE PHASE IS THE FINDING** — `src/wm/terminal.mjs` listens deeper and bubble-phase, so it ate every chord first (`prevented: true`, `switches: 0`, `where: 'terminal'`, `screenGrew: 1`), and the fix is a CAPTURE-phase listener in `src/wm/taskbar.mjs` with `stopPropagation` (constraint 315). **AND THE TRAY DEFECT WAS THE KERNEL'S**: constraint 14's "close fds, destroy windows" is two steps and only the first existed, so `WinMgr.reapPid` is the second (constraint 316). Constraints **312**–**316**; no syscall added, so `NSYS` stays **63** |
| M23 | Thumbnails, views, the breadcrumb, search — and the display list's image op | 4 | — | ✅ done — **ACCEPT**, 45 expectations over 3 driven proofs in a 10.06 s run, 5 driven gestures asserted to an EXACT count, 5 controls each moving its own named subset (6/39, 9/36, 5/40, 6/39, 5/40), **five blit refusals asserted BY NAME and separately** — EBADF twice from two spellings of "no fd", EINVAL, ENOTSUP, ENOENT, EBADMSG — 53 clauses under node, and **a decode measurement taken BEFORE the drawing path that falsified the plan's own premise**: `createImageBitmap` is NOT in `src/libos/lockdown.mjs`'s `TARGETS`, a decode settles inside a real process in M6's stripped realm under its live CSP and the pixels come back byte-exact in BOTH engines — but **only in an awaited turn**, never parked and never spinning, 7 cold macrotask turns (constraint 318, **D42**). `DL_BLIT: 8` names a data-object fd and carries no destination extent, so pixels never travel inline and the ratio enters the PAYLOAD (constraints 317, 319). R26, R27, R28 and R31 closed; **R29 in part and R30 not built** — see §What is NOT done. Constraints **317**, **318** and **319**; no syscall added, so `NSYS` stays **63** |
| M24 | A package installer, with Debian's format | — | — | **done** — from the owner's *"i want programs like neovim, map viewing, etc. to be able to be pluggable into the os"* and then *"i want to complete the package installer."* **A reader installs a `.deb` and the program it carried runs BY NAME**: `check_m24` is 36 expectations in a 3.75 s run, all green, driven through `sh` on a volume the page WIPES first — because the clause that makes the rest evidence is that `hello` CANNOT run before the install, and a volume carrying a previous run's would answer the same way. `src/libos/deb.mjs` reads and writes **Debian's own container** — `ar` wrapping `ustar`, with an RFC822 control stanza — and `bench/m24-pkg/crosscheck.sh` hands the bytes to **the system's own `ar` and `tar`**, which read it; that script caught the one bug a round trip could not, a GNU trailing-slash name terminator that `readAr` stripped and BSD `ar` did not. **The mode is the package's**: this filesystem needs an execute bit EVEN FOR ROOT (a 0o600 file is refused exec for uid 0), so a declared mode is load-bearing, which corrects the parked note calling the execute bit "the hole" — true of the programs, false of the ABI, since `SYS_chmod` is syscall 32. The root is the session tree and not `/` (`/usr` is a read-only provider mount with no `SYS_mount`), so `<root>/usr` is this system's `/usr/local` and `dpkg --root` is the precedent. `std.parseDesktopEntry` reads an XDG entry — `Key=Value` under `[Group]`, which is **NOT** the RFC822 a control file is — and `src/bin/desktop.mjs` LISTS `usr/share/applications`, so a second package reaches the menu for free. **AND `~` WAS THE ROOT OF THE FILESYSTEM**: `sh`'s `DEFAULT_HOME` was `/`, and it now comes from `std.sessionDir` with the shell starting there, asserted through `pwd`, `$HOME` and a bare `cd` because those are three code paths. One control (`--negative no-install`) moving **13** named clauses, rescoped four times by its own gates and never by re-reading. **What it is NOT**: no dependencies, no version comparison, no repository, no WASM, and the start menu's DRAWING is unasserted — a row appears only after a shell restarts |
| M25 | The desktop IS a folder, visualized | — | — | **done** — the arithmetic landed AND the deletion did; from the owner's question *"shouldnt the desktop be essentialyl jsut another folder that is visualized?"*. 33 expectations over 3 driven proofs in an 8.57 s run, all green, **3 driven gestures asserted to an EXACT count**, 3 controls each moving its own named subset (7/26, 10/23, 1/32), 37 clauses under node for the arranged grid and **a two-grid survey taken BEFORE any source file was touched** that found the copies had diverged on FOUR axes nobody could see from either file — fill order (the desktop fills DOWN a column, which is `FLOW_COLUMNS`' order and not any icon view's), pitch (86×88 pad 8 against medium's 98×86 pad 6, and `cellHOf` cannot reach the 82 it needs), what a point map OWES (the quantizer answered 19,947 of 19,947 points; the hit test refused 4,061 of them, **by design, so that pair is not a duplication**), and overflow (item 128 at x = 1384 inside an `overflow: hidden` view, off screen and unclickable, where a folder scrolls it). The grid's one definition is now `FILES_METRICS`, with an ARRANGED mode **keyed by NAME and holding a CELL** — two requirements, not one (constraint 322). **THE PAGE-SIDE `IconView` IS DELETED FROM `src/wm/`**, and the three greps this row used to fail on now read the other way: `grep -rl iconview src/` names NOTHING, `grep -ci wrole_desktop src/bin/files.mjs` → 7, `grep -c setRole` → 2. `git show 21ccf39:bench/m25-grid/iconview.mjs` is 697 lines of FROZEN EVIDENCE imported by two bench probes and by nothing under `src/` — a survey whose subject is deleted cannot be re-run, which is `bench/m21-bin/sidecar.mjs`'s precedent. **The winhost half is DONE**: `#surface` now retires `entry.icons` and `#role` leaves a live surface alone, measured end to end in `bench/m25-role/` (25 of 26), where the pre-edit tree showed `renderers=2` one way round and a destroyed canvas the kernel still reported a surface for the other — so it was two edits and not the either/or §What is owed offered, and `files` must SURFACE FIRST because only that order ever receives a client box. The Firefox gate is **3 of 7 with FOUR `KNOWN_RED`, each carrying the address of what owes it**. Constraints **320**–**323**, **D43**, and D39 narrowed a fifth time with its taskbar half untouched; no syscall added, so `NSYS` stays **63** |
| — | Icons and fonts, redrawn | 4 | 0.25 | ✅ done — 11 icons as vectors with a coverage self-test, **now CALLED at module load**; the font stack is M11's, referenced and never served. **The new surfaces' CONTRAST is structural, not sampled** — see M14 §What is not done |
| | **Option A total** | **77.5** | **13.5** | **the window half is complete and so is the file manager's plan — M15a through M23 are all ✅. WHAT REMAINS IS NAMED AND NOT A REMAINDER: `docs/PRD-SHELL.md` R29's navigation pane and splitter, R30's column resize / auto-fit / persisted widths, R32's live update (which needs A13 or a directory-fd `poll` that parks), and the Bin's Empty verb (R15). Est/Actual above are the columns as the schedule was written and are NOT re-derived here** |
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

Option D is **54 days standalone**, plus the 3 that fold into M3 and M5 above = 57 total, which is
the figure in `docs/LEARNING-MODE.md` §9. D0 is 6 rather than 4 because it carries the prebuilt
binaries; D5 is 14 because it carries the device bus, the provider table, PIO-vs-DMA, the latency
harness, hot-unplug and RAID.

Options B (+65, WASI binaries) and C (+100, canvas compositor) are in `PLAN.md` §6. Option D
(+57, the teaching machine and learning mode) is in `docs/LEARNING-MODE.md`. None are started and
none should be until the spine is done.

**Three of option D's days fold into the spine and should be taken regardless**, because for the
first 30 days they are the only visible thing:

| | Folds into | Est | Why now |
|---|---|---|---|
| `/dev/trace` ring + dropped-record counter | M3 | 1 d | **Re-measured at 19.4 ns/record** (the 4 ns below was ~5× low) — 0.28% of a syscall at two records per call. Tracing is still free enough to be always on, and it is the debugger for everything after it. `docs/CONSTRAINTS.md` 72. |
| `top` and `strace` as real programs | M5 | 2 d | A live syscall histogram on day 3 is a better M0 deliverable than a number in a terminal. |

The trace ring needs **≥16 MiB** and a visible dropped-record counter: a 1 MiB ring holds 32,768
records and wraps every 0.5 s at full syscall rate, and a view that silently drops records shows a
clean picture of a broken system.

**Both figures above were re-measured in M3 and one of them was wrong.** A record is 19.4 ns, not
4 ns, because the original estimate did not include a clock read — `Date.now()` alone is 52.9 ns and
`performance.now()` 69.0 ns, which is 85% of a self-timing record. The fix was to pass the
dispatcher's existing timestamps in rather than to accept the cost, so the shipped record reads no
clock. The 32-byte record size is confirmed and is now asserted against this document by
`src/kernel/trace.mjs`'s `selfTest`. `docs/CONSTRAINTS.md` 72–73.

---

## Day zero — done

Tree, `scripts/serve.py` (COOP/COEP, with `--no-isolation` to prove a check fails without it),
`scripts/cdp.py` carried from the predecessor, and `www/index.html` as a preflight that refuses to
proceed when a required capability is missing.

**Proof:** open `www/index.html` under `scripts/serve.py` — every required row reads `present`.
**Negative control:** `scripts/check.py --negative no-isolation` — exactly four rows go red:
`crossOriginIsolated`, `SharedArrayBuffer`, `worker is isolated` and `worker can block`, and the
verdict refuses. `OPFS sync handle` stays `present`: `createSyncAccessHandle` in a dedicated worker
does not require cross-origin isolation, so a control that expected it to go red would be expecting
the wrong thing.

## Harness — done

`scripts/cdp.py` is the only CDP driver (392 lines). `scripts/serve.py` owns the server and the one
declaration of COOP/COEP. `scripts/check.py` is the harness: one registry, one definition of
inversion, and a module docstring whose failure-mode table is normative — **every row names a
detector and an exit code, and a row whose detector cannot fire is the defect the table exists to
forbid.** Add a mechanism, add its row.

Inversion is not a tuple of names but a per-check declaration, because a list maintained beside the
checks is a list that drifts: `Control.INVERT` is **mandatory**, and the opt-out needs a reason
string that `audit()` reads. A check cannot be registered that nothing can invert, that declares a
negative control nobody scores, that asserts fewer expectations than the committed floor in
`scripts/check_floors.json`, or that lives in a file nothing imports.

Four negative controls, each scored on **which** expectations moved rather than on the outcome enum
alone — a control satisfied by any failure is a control that never verifies its own subject:
`--negative no-isolation`, `empty-root`, `patched-required`, `patched-optional`.

**A check whose measurement does not exist without a capability declares that**, with a reason, and
the control is satisfied by the measurement going away. An *undeclared* unmeasurable check is still
a stray and still fails the gate. This is what lets a kernel check — M0's reads a
`SharedArrayBuffer`, which is not constructible without COOP/COEP — be registered at all.

**Still owed:** the spine checks themselves, which land with the milestone that earns them —
`check_mount`, `check_mount_index`, `check_filesystem`, `check_fs_persistence`, `check_terminal`.
The predecessor's versions are a starting point, not a port: its filesystem was imported directly by
its apps, so every check that reached the VFS reached it without a syscall.

---

## M0 — Prove the syscall channel under contention · ✅ done · est 1 day, actual 1 · ~2,000 LoC

**Verdict: ACCEPT.** p99 at N=16 is **255 µs** on the worst of three runs, against a 500 µs accept
bar and a 2 ms kill bar. The plan stands and M1 is cleared to start.

The LoC estimate was wrong by 8×: ~250 was budgeted and ~2,000 written. Almost none of the overrun
is kernel — `src/` is ~1,500 lines including the ABI table and the libos stub, and the rest is the
bench. The estimate priced the mechanism and forgot that a measurement nobody can impeach costs
more than the thing it measures.

**Built.** `src/abi.mjs` (every integer both sides agree on, in one place), `src/kernel/` (boot,
globals SAB, heartbeat, two-phase spawn, dispatch, process table, fd table, the dense syscall
table), `src/libos/` (the blocking stub and the process entry), `www/m0.html`,
`bench/syscall-contention/`. Three calls: `getpid`, `write(1, …)`, `clock_nanosleep`.

**Measured.** The curve is `docs/CONSTRAINTS.md` constraint 51; the clock it rests on is constraint
52. Closed-loop, barrier-released so all N are inside the measured window together (overlap
≥99.9%), release ramp and ramp-down excluded, one fresh browser per cell with quiescence asserted
before any figure.

**Negative control, fired.** A 2 ms synchronous stall in the kernel handler gives p99 **29,673.6 µs**
and the harness returns `KILL`. So the ACCEPT above is demonstrably capable of being a KILL, which
is the only thing that makes it worth reading. `--negative kernel-stall` keeps it re-runnable.

**The anti-vacuity control, which is the one that matters.** A rate-limited process loop must make
the concurrency gates fail *while the latency stays sane* — otherwise a harness that never saturated
the kernel could report a clean p99 at "N=16". It does: clean N=16 gives depth_p50 13 of 16 and
queued-fraction 0.999; the rate-limited control gives 0 and 0.000, failing seven of nine gates and
producing NO VERDICT. The first attempt at this control was itself broken — it used a busy-spin, so
sixteen spinning workers on twelve cores starved the kernel and destroyed the latency it was meant
to leave alone (p99 8,270 µs). It is an idle park now.

### What M0 changed in the plan

- **`depth_min >= 2` was the wrong gate and is now a witness.** It read 1 on a saturated kernel and
  1 on a rate-limited one, so it never discriminated, while firing on every healthy run. The cause
  is real and unavoidable: the in-flight count is decremented before the woken process re-issues, so
  every process has an un-outstanding interval equal to its own wake latency, and over 500,000
  dispatches those coincide. Replaced by `depth_p50 >= max(2, 0.5N)` plus `depth_max >= 0.75N`,
  which the rate-limited control still fails. A gate that fires on every good run is a gate on its
  way to being ignored.
- **`CALLID` is a per-call identity, not the syscall number**, and the number moved to its own word.
  `docs/ABI.md` now says so; the two readings of the old table produced two incompatible kernels.
- **M1's liveness bar is restated.** M1 asked for a parked process to return `EIO` "within 2× the
  re-arm interval" (100 ms), which was written before anyone measured how long a saturated kernel
  goes without servicing its own timer. The bar is now
  `REARM_MS × (HB_MISS_LIMIT + 1)` = **200 ms**, and constraint 56 carries the measured tick-gap
  distribution that sets it. Observed: `-EIO` at 168–189 ms from `terminate()`, inside the bound.
- **The hard cap is advisory until M6.** A process can spawn a worker at depth 3 that holds the
  kernel's SAB, can block, and is invisible to the process table — so the cap counts a number that
  is not the real one. Constraint 53; the realm lockdown gains `SharedWorker` and
  `URL.createObjectURL`, and M6 stops being only about the filesystem.
- **Past ~16 callers, queueing dominates.** p99 is 3.06 ms at N=128 and 99.98% of calls there are
  past 500 µs. Not a kill — the bar is N=16 — but the sharded-kernel question M0 deferred becomes
  live somewhere between 16 and 64, not never. The kernel is also only ~44% busy inside its handlers
  when saturated (constraint 54), so the cost to attack is per-message dispatch, not handler work.

**Two harness defects the sweep itself exposed**, both fixed: the bench mislabelled a spawn the hard
cap had correctly refused as "kernel-starved-children" (the cell asked for 129 processes against a
cap of 128, because `--hb` adds an observer), and `probe.py` discarded a completed measurement with
a traceback when `--out` named a directory that did not exist.

**Watch for** — confirmed, and handled from the first line: 0.036–0.183% of round trips return
`"not-equal"` from `Atomics.wait` because the kernel replied before the process parked. A fast path,
not an error. The kernel's own notify-woke-nobody counter agrees with the process-side count to
98.2–100%.

---

## M0a — Addendum: a real OPFS call in the mix · ✅ done · est 0.5 d, actual 0.5

**Verdict: the second kernel-side I/O worker is REQUIRED before M2, not a fallback.** The numbers
and the asymmetry behind them are `docs/CONSTRAINTS.md` constraint 58; the short version is that
**one** process calling `fsync` in a loop takes every other process's p99 from 275 µs to 850 µs at
N=16, and to 2,657 µs at N=64 — past M0's own 2 ms kill bar — with cheap and expensive calls
landing within 1.3× of each other, which is head-of-line blocking by definition.

**The finding that changes the design, and it inverts the obvious reading.** `open` is the
expensive operation (495 µs) and the cheap call to serve, because `createSyncAccessHandle` returns
a promise and is awaited off the dispatch path. `fsync` is the cheap-sounding one (260 µs) and the
expensive call to serve, because `flush()` is synchronous and holds the kernel thread. The review
that prompted this milestone predicted "one slow `open` is head-of-line blocking for every
process"; the mechanism was right and the call was wrong, and only measuring told the difference.

**Built.** `SYS_open` and `SYS_fsync` (ABI numbers 3 and 4, appended, never renumbered), the
`F_FILE` kind on a real sync access handle, and `later()` in the kernel — the async completion
contract constraint 57 demands, reusing `setTimer`'s cancellation identity check rather than
writing a second one. `--call io --io-procs K` runs K processes doing file I/O against N−K issuing
`getpid`, in one barrier-held window, reported apart.

**Proof.** The table in constraint 58, at N ∈ {4, 16, 64}.
**Negative control, and it is the separation itself.** `--call getpid` on the same build returns
cheap p50 to 105 µs, identical to the no-I/O baseline, so the effect is coupled to the I/O and not
to the mix machinery. The I/O-process count also moves it monotonically (1 → 2 → 4 gives 850 →
1,820 → 2,000 µs), which a confounder in the harness would not do.

**Incidental, and it will bite M2 on every path argument:** `TextDecoder` refuses a view backed by
a `SharedArrayBuffer` — "the provided ArrayBufferView value must not be shared" — so a path has to
be lifted into a private buffer before it can be decoded. Found by the first run of this milestone
crashing on it.

---

## M0b — Move the OPFS handles to a second kernel-side worker · ✅ done · est 1.5 d, actual 0.5

**It works.** Cheap p99 at N=16 is 185 µs with one process doing file I/O and 290 µs with two,
against a 500 µs accept bar and the 850–2,657 µs the inline design produced. Cheap p50 returns to
the 85–105 µs no-I/O baseline at every K tested. The full table, the trade and the negative control
are `docs/CONSTRAINTS.md` constraint 59.

**The trade, stated rather than buried:** a write is now a message to another agent, so a single
process doing nothing but `write` + `fsync` gets 30% fewer operations through and its mean rises
43%, though its p50 barely moves. The threshold set before measuring was "more than double and the
trade needs restating"; it did not, so the trade stands.

**The write is zero-copy.** The I/O worker reads the payload out of the calling process's own SAB,
which is safe for one specific reason: that process is parked until the dispatch kernel bumps its
`SEQ`, and the dispatch kernel does not bump it until the I/O worker has answered. A process still
receives nothing but its own SAB and port, so constraint 15 holds — no handle, and no port to the
I/O worker, is reachable from a process.

**One general mechanism came out of it**, and M2 and M4 inherit it: an entry in `KIND_OPS` may
return a promise, and `settle()` in `src/kernel/calls.mjs` turns that into `PENDING` answered via
`later()`. So `SYS_write` is the same four lines whether the description is an in-memory sink or a
file served from another agent, and constraint 57's rule is available to every kind rather than
re-derived per handler.

Scheduled by M0a's measurement, not by preference. Constraint 58.

**Build.** A second kernel-side worker owning the OPFS sync access handles. The dispatch kernel
forwards `write`/`fsync`/`read` to it and answers via `later()`, which already exists and already
drops a reply whose call is gone. Constraint 15 is satisfied because an I/O worker is kernel-side:
the handles never enter a process. Constraint 47's per-inode refcount goes with the handles.

**Specify the queue drain order while here** — notifications, then in-flight answers, then new
requests (constraint 57). A kernel that replies out of order can livelock without one.

**Proof.** Re-run M0a's exact measurement. Cheap p50 must stay at the no-I/O baseline (~105 µs at
N=16) with K I/O processes running, for K ∈ {1, 2, 4}, and cheap p99 must stay under the 500 µs
accept bar at N=16. The table in constraint 58 is the before; this is the after, in the same shape.

**Negative control.** Route the I/O back through the dispatch thread and the M0a numbers must
return. A fix that cannot be switched off has not been shown to be the thing that worked.

**Watch for.** The handles are now in another agent, so a write is a message plus a copy. Measure
the single-process cost too: if uncontended `write` latency more than doubles, the trade needs
restating rather than assuming the contention win pays for it.

---

---

## M1 — Process lifecycle, signals, hard cap · ✅ done · est 4 d, actual 1

**The headline holds: a process in `for(;;){}` with no syscalls dies on End Process.** Reaped 2.4 ms
after the kill, through `Worker.terminate()`, with the record carrying STAT_KILLED/SIGKILL — because
a spinner never reaches a syscall entry and so can never drain SIGPEND (constraint 21). That is the
thing webxp could not do and the reason this project exists.

All five proofs pass and the negative control is exact: `--negative no-sigpend` turns **2 of 14
expectations red and leaves 12 intact** — proof (e) and the verdict, nothing else.

| proof | result |
|---|---|
| (a) compute-bound process dies on End Process | reaped in 2.4 ms, STAT_KILLED/SIGKILL |
| (b) `kill -9` under contention | 16 of 16 reaped in 7.2 ms |
| (c) the 129th spawn fails cleanly | refused by the cap, 128 live, constraint 17 |
| (d) kernel dies, parked processes return `EIO` | 8 of 8, 205–263 ms, no page reload |
| (e) a signal reaches a *computing* process at the next syscall entry | exit 99 |

### Three things the work changed, each found by a proof failing

**Signal delivery needed BOTH paths, and only one existed.** `raiseOne` set the SIGPEND bit and
stopped. A process parked in `clock_nanosleep` would sleep out its full duration and notice the bit
at the *next* entry — which for a blocking read is never. `docs/ABI.md` decision 1 already specified
the other half: the kernel sets STATUS=ST_INTR, bumps SEQ, notifies, and drops the late reply by
CALLID. That is now wired, reusing `setTimer`'s identity check.

**The entry check observed signals instead of delivering them.** `drainSignals()` read the bit,
cleared it, recorded it — and let the syscall proceed. So a signal raised at a *running* process was
seen and discarded. It returns `-EINTR` now, without issuing the call. Any bit present means
interrupt, because the kernel never sets SIGPEND for a signal it is dropping (`SIG_IGN` returns
before the store) or one that is fatal by default (those reap instead), so the disposition is
already applied kernel-side.

**Proof (d) was asserting the wrong direction.** It bounded how LATE a fault may be and said nothing
about how early. Constraint 46 forbids faulting a process on elapsed time alone, so a process that
declared a live kernel dead *before* the threshold is the real defect — and nothing was checking it.
It now asserts all three: every process faults, none faults early, and the slowest is within the
threshold plus two re-arms. The second re-arm is scheduler slip, measured: alone on the machine every
process lands at 205–215 ms, but sharing a browser with the rest of the suite some slip a whole
extra 50 ms (257, 256, 263 against 212–214 for their siblings in the same run).

### What the negative control cost to make honest

The control passed at first while proving nothing, twice, and both times the gate caught it.

Proof (e) originally raised a signal at a process parked in `clock_nanosleep`, so the kernel
delivered it by interrupting the in-flight call — a path that never consults the entry check. With
`no_sigpend=1` the process still exited 99. Pointing the proof at a *computing* process fixed that,
and then raising repeatedly broke it again: a raise that lands while a call is in flight takes the
ST_INTR path, so with enough raises one always got through.

The isolated form is a long compute slice (~10 ms of arithmetic against a ~15 µs syscall, so the
in-flight fraction is near 0.15%) plus **one** raise, sent after the process publishes progress
through `P_PROGRESS` — a new SAB word a program advances *without* a syscall, because a process that
reported progress by syscall would be inside one when the signal arrived.

### Also landed

Items (a)–(f) from the preamble: the monotonic `caps` bitmask; `sid`, the leader link and `setsid`,
with SIGHUP/SIGTTIN/SIGTTOU explicitly **not** claimed until M4; `waitpid` distinguishing
STAT_EXITED from STAT_KILLED; two-phase teardown answering every outstanding call before asserting
the count is zero; the per-fd in-flight budget with `ELIMIT`; and the ABI growth mechanism — SAB
magic and version asserted at libos init, reserved numbers, a `perform()` hatch, and a dispatch
table **derived** from `src/abi.mjs` at boot with an assertion that every declared call has a
handler. No generator and no build step.

`ELIMIT_ERRNO` and `TEARDOWN_ERRNO` are derived from the errno table rather than written as
indices. Both literals were correct; the first reader to re-check them by hand got them wrong,
because `ERRNO_NAMES` starts at ESUCCESS = 0 and has 77 entries. Deriving removes the thing that
has to be counted.

> **Four additions from `docs/research/09-hobbyist-os-actions.md`, all because the process-table
> layout is set here and reworking it later is the expensive version.** Sources are in that file;
> each is a dependency, not a preference.
>
> **(a) The capability bitmask goes in the table now, even though the narrowing call lands at M6.**
> Otherwise M6 reworks the table. The credential already carries `caps` with nothing reading it.
> SerenityOS's shape: a service acquires its handles, then drops the promise that would let it
> acquire more — kernel state, checked at dispatch, and **monotonic**. The asserted invariant is
> monotonicity, not a symptom: after narrowing, every widening must fail.
>
> **(b) `sid` goes in the table now**, because M4's line discipline hangs SIGTTIN, SIGTTOU and
> SIGHUP off the session. The ABI has `setpgid` and no session concept at all, so M4 would
> otherwise have to add a field to a live table.
>
> **M1 lands the field, the leader link and `setsid` — and explicitly does not claim SIGHUP,
> SIGTTIN or SIGTTOU work.** A session id is four bytes and free; a session that *works* is not:
> SIGHUP on leader death means the kernel has to know which pid leads, keep that link correct
> across teardown, and deliver to every process in every process group in the session — and
> constraint 18 requires that sweep be O(interested), not O(N). Recorded as a field plus an
> invariant rather than a feature, so M4 inherits something true instead of something that looks
> done. *(web-os-builder's caution, taken.)*
>
> **(c) `waitpid` must distinguish "exited with code N" from "killed for reason R".** With
> `Worker.terminate()` as the only kill and no exit path in the dying worker, **the kernel is the
> only thing that can record why** — so it is written at teardown or it is lost forever.
>
> **(d) Teardown is two-phase**: answer every outstanding call with a defined errno, then assert
> the count is zero. HelenOS's `EHANGUP` cleanup. Cheap here, and it is the only point where the
> outstanding-call count is still knowable.
>
> **(e) The per-process event backlog gets a bound and a defined overflow.** Promoted out of
> `PLAN.md` §9b on web-os-builder's argument, which corrected mine. I had filed it as "constraint
> 9's unnamed sibling". It is **strictly worse than constraint 9**: constraint 9's overflow is
> bounded by one 64 KiB SAB and visible at the call site, while this one grows without limit **on
> the kernel's own heap**, and the process that caused it is asleep in `Atomics.wait` and cannot
> drain. Constraint 17 caps processes at 128 precisely because the renderer dies between 3,200 and
> 4,800 workers; an unbounded per-process backlog reintroduces that same failure mode with no cap
> on it at all.
>
> HelenOS's answer is the cheap one and belongs in the **ABI contract** rather than the
> implementation: a fixed in-flight budget with a synchronous `ELIMIT` when it is exhausted. Which
> is why it lands here with the other table fields rather than at the milestone that first needs it.
>
> **The budget is charged per fd — not per process, and not per event source.** This is not a new
> concept; it falls out of constraint 42, which already made the fd the unit of *wakeability*:
> "`poll()` MUST be the single wait primitive over fds." If the fd is the unit a process waits on,
> it is the unit a budget must be charged against — otherwise the budget and the wait primitive
> disagree about what an event source is.
>
> Per *process* is wrong for the reason the OPFS finding was wrong: one chatty window consumes the
> whole budget and starves the same process's pipe events. That is head-of-line blocking across
> unrelated event classes, which is the same shape as one queue serving things with no reason to
> share a queue.
>
> Per *(process, source)* is wrong because "source" would be a second taxonomy beside the fd table,
> needing its own identity, lifetime and teardown. Per-fd gets all three free: the fd table already
> has them, `close(fd)` already releases the budget, and the two-phase teardown in (d) already walks
> the fds, so it drains the budgets in the same pass rather than needing a second sweep.
>
> It also gives the property the promotion was for: a process that floods one window's queue gets
> `ELIMIT` on **that fd** and keeps servicing its pipe. HelenOS's per-phone budget is consistent
> with this rather than against it — a phone is its connection handle, so it is the fd-equivalent
> once the handle types are lined up.
>
> **The invariant, stated so the next reader meets it: an event source that cannot be charged to an
> fd has no budget, and that is a design error rather than a special case.** True trivially at M1
> (no event sources yet — the budget is a field and an errno), still true at M4 (pipes and the pty
> are fds) and at M7 (`win_create` returns an fd). If a future event source is not an fd, the move
> is to make it an fd, not to add a second budget taxonomy.
>
> *(web-os-builder's answer to a question I left open rather than guessed at. I had offered
> per-process or per-(process, source); both were wrong, and constraint 42 already contained the
> answer. To be confirmed against the dispatch code at M1.)*
>
> **(f) The ABI needs a growth mechanism, and it is cheapest now.** AROS's ABI v1 break — a
> one-year estimate still producing forks a decade later — was *entirely* representation
> decisions: where a handle lives, what unit a pointer counts in, how state is partitioned. The
> analogues here are the SAB layout, the futex word's position, the `(lo, hi)` pairing and the
> `r0 < 0 && r1 == -1` convention. Three parts:
>
> - **A format magic and a version word in the SAB frame header.** Four bytes, impossible to
>   retrofit, and the harness is a second consumer of that format. Haiku reads four message
>   dialects through one dispatcher on exactly this.
> - **Retired call numbers stay reserved**, and one `perform(opcode, struct)` escape hatch exists.
>   Haiku added eight `BView` methods without touching the BeOS R5 vtable using reserved slots
>   plus one `Perform()`. The CALLID/NR split M0 already made is the class of change this makes
>   survivable.
> - **One declaration, derived at runtime — not generated.** `src/abi.mjs` is already that single
>   declaration, and a grep for duplicate SAB offsets or syscall numbers across `src`, `bench`,
>   `www` and `scripts` comes back clean. So the kernel dispatch table is **derived from it at
>   boot**, with an assertion that every declared call has a handler.
>
>   *An earlier version of this item asked for a generator emitting the stubs and the dispatch
>   table. That was wrong: a generator is a build step, and `CLAUDE.md` forbids one. It would also
>   be the project's first. The runtime-derived form gets the same single-source-of-truth property
>   with no build step and no generated file to drift — correction from web-os-builder.*
>
> One thing deliberately *not* added: the "not responding" detector. It depends on nothing in the
> window half — it is a kernel-side timer plus a UI hook — and with no preemption a wedged app is
> the normal case. But there is no UI to hook until M4a, so it lands there. Noted so it is not
> discovered at M9.

Delivers the headline: a process in `for(;;){}` with no syscalls dies on End Process.

**Build.** `spawn`, `exit`, `waitpid`, `kill`, `sigaction`, `setpgid`, `sched_yield`. Monotonic,
never-reused pids. Hard cap 128; the 129th returns `-EAGAIN`. Signals through the SAB control word
(16). Finite re-arm interval plus a kernel heartbeat word (46). Teardown split from reap (14).

**Proof.** (a) compute-bound process dies on End Process; (b) `kill -9` under contention;
(c) the 129th spawn fails cleanly; (d) kill the kernel worker and every parked process returns
`EIO` within **`REARM_MS × (HB_MISS_LIMIT + 1)` = 200 ms** — **without reloading the page**.

(d)'s bar was "2× the re-arm interval" until M0 measured the kernel's own tick gap under
saturation: p999 reaches 58.5 ms at N=128 against a nominal 10 ms period, so a 100 ms bar would
fault live processes under load. Constraint 56 carries the distribution. M0 already observes
`-EIO` at 168–189 ms from `terminate()`, so (d) is close to free; what M1 owes is the *cap* case
and the teardown, not the mechanism. Note (c) is now partly measured too — M0's cap correctly
refused a 129th spawn, and the bench's mislabelling of that refusal is what exposed it.

**Negative control.** Remove the SIGPEND check at syscall entry; Ctrl-C must stop working.

---

## M2a — A host-runnable kernel, before M2 · ✅ done · est 1 d, actual 0.5

**10,000 torn and bit-flipped journals: 0 crashes, 0 silent acceptances.** With the CRC check
removed, the same corpus yields **2,767** silent acceptances and the first one is case 0 — so the
clean run is evidence rather than an absence. `scripts/fsfuzz.py` is the gate; it runs in about
three seconds with no browser.

**Built, and these are M2's real codecs rather than test doubles:** `src/fs/crc32.mjs` (pinned to
the published CRC-32/ISO-HDLC check value 0xCBF43926, plus the empty-input case so a table that
happened to suit nine bytes is not mistaken for a correct one), `src/fs/journal.mjs` (record codec
and replay) and `src/fs/superblock.mjs`. `bench/fs-fuzz/hosttest.mjs` is 24 assertions under plain
Node: every refusal reason named, both tear shapes, and the superblock slot logic.

**The scope condition held and is now structural.** `src/fs/` is pure over byte arrays with all I/O
at the edges in `src/kernel/`, so the fuzz target costs nothing to keep. If a future codec reaches
for a sync access handle inside its parse path, `fsfuzz.py` stops running — which is the intended
alarm rather than a silent decay into a second implementation.

### What the codec does that a replay path usually gets wrong

- **The CRC covers the header, not just the payload.** A flipped length field is therefore caught.
  Covering only the payload would let a corrupt length through, and a length is the field a parser
  is most dangerous about trusting — it is checked against `MAX_PAYLOAD` before it is used for any
  arithmetic, and nothing is allocated on the strength of it.
- **A refusal is a named reason, never a bare false**: short header, bad magic, bad length, short
  payload, bad CRC, non-zero reserved. Replay reports *which* tear it found and how many bytes it
  discarded, because constraint 28 requires surfacing a bad image rather than reseeding.
- **Both tear shapes are tested separately**, since they take different branches: a tear inside a
  header cannot read a length at all, while one after it has a length that over-runs the buffer.
- **A sequence gap stops replay.** Records after a missing one are not later records; they are
  records whose predecessor is gone, and applying them would build state nobody wrote.
- **Three superblock slots, newest valid wins.** Against two alternating slots a bad write to the
  older one during a commit can leave zero valid copies (Phantom's argument). A corrupt newest slot
  falls back and *says so*; no valid slot is a refusal, not a reseed. The generation counter and the
  major/minor version are in the format now because neither can be added once it holds user data —
  a reader one step ahead refuses rather than guesses.

**Proof.** `scripts/fsfuzz.py` — host tests 24/24, fuzz 10,000 cases clean.
**Negative control, two of them.** `--no-crc` finds 2,767 silent acceptances, so the fuzzer can
fail. And the *gate* was shown to fail: with the CRC comparison deleted from the codec in a scratch
tree, `fsfuzz.py` exits 1 reporting 2 failed host tests and 547 silent acceptances — it catches a
defect in the code, not only its own switch.

**Residual, stated:** 64-bit fields are `BigInt` throughout, rendered as decimal strings only at the
JSON boundary. A u64 inode number silently losing precision as a double is the defect that would be
hardest to find later.

Ordering finding, not a preference: this is cheaper before M2 than after it.

The inode table, the superblock and journal codecs, path resolution and the dispatch table should
run in **plain Node** — no Worker, no SAB, no OPFS. SerenityOS builds its libraries a second time
for the host ("Lagom") precisely so unit tests and 81 fuzz targets run in milliseconds while the
OS target gets only UBSAN.

The reason it must precede M2: **journal replay is a parser over torn bytes, which is exactly a
fuzz target.** M2's negative control tests *one* hand-truncated journal. A fuzzer tests ten
thousand, and finds the tear that the one hand-written case does not.

Costs no dependency and no build step — the same `.mjs` files, imported by a script. This is why
`src/abi.mjs` holding only integers and pure codecs matters: it is importable from Node.

**Scope condition, and it is the whole value of the milestone: the host-runnable path must be the
same code, not a port.** The risk is M2's codecs reaching for OPFS or a SAB *inside* the parse path
and quietly becoming unfuzzable. So the inode table, the superblock codec and the journal codec stay
**pure over byte arrays, with all I/O at the edges**. Hold that and the fuzz target is free forever;
lose it and M2a decays into a maintained second implementation, which is the exact thing it exists
to avoid. *(web-os-builder's addition, from M0's experience with `src/abi.mjs`.)*

**Proof.** The journal codec round-trips under Node; a fuzz run over truncated and bit-flipped
journals terminates with no crash and no silent acceptance of a bad record.
**Negative control.** Remove the CRC check — the fuzzer must immediately find an accepted bad
record.

---

## M2 — VFS core on OPFS · ✅ done · est 8 d, actual 3

**All four proofs pass.** 10,000 files survive a reload with every byte and every mode bit intact
(`bytesOk 10000/10000`, `modesOk 10000/10000`); a journal torn three different ways reports the
discarded tail and never reseeds; two concurrent opens of one file both succeed, and across a
copy-on-write swing the holders keep reading the superseded generation while a later opener gets the
new one; and two writers on one inode both keep their committed bytes.

Suite: **4 checks, 167 expectations** (boot 30, syscall 31, m1 14, m2 92). `--prove-failure` 51–52 s,
stable. `scripts/fsfuzz.py`: 91/91 host tests, 10,000 torn journals accepting nothing, **42/42
failure-path assertions with a control that reinstates all 8 fixes and produces 23 failures**. Seven
of seven mutations caught. Six negative controls behave.

### The verification took eight rounds, and that is the record worth keeping

Rounds 1–5 each fixed a real defect correctly and none of them finished, because they were all
instances of one property:

| round | fix | why it was not enough |
|---|---|---|
| 1 | `writeFd` reads the inode's size, not the description's | `truncateFd` and `commit` read a stale one |
| 2 | gate on "has staged" rather than "is clean" | `copyUp`, `readFd`, `closeFd`, `O_TRUNC` still stale |
| 3 | descriptions cache **no** durable state | the staged generation's *base* was still a cached read |
| 4 | the commit validates its base `(gen, end)` | blind to an in-place write inside the slack |
| 5 | the stamp becomes a monotonic mutation counter | **the bump is not atomic with the mutation it stamps** |

**Round 6 found the actual cause: this kernel yields at every `await`, and nothing serialized
operations on one inode.** Every durable read-then-mutate spanning an await was a race, so each
correct fix exposed the next site. The signal was that the attacker's *complete* enumeration of
mutation sites still found the hazard — when an exhaustive search of the obvious shape keeps
finding new instances, the shape is wrong.

The fix is one async mutex per inode, held across the whole read-modify-write. It is verified
mechanically rather than argued: **all 81 awaits in `src/kernel/store.mjs` enumerated — 59 inside a
lock, 20 outside, none carrying a durable read-then-mutate across an await unlocked.** Deadlock
attempts failed. CAS exhaustion went from 13 of 200 to 0, because a re-stage now runs under the same
lock as the refusal. proof (a) got marginally *faster*, and the volume lock priced out as noise
(4129 ms locked against 4552 unlocked).

The deadlock rule is **enforced, not documented**: `scripts/fsfuzz.py` lints the ten declared lock
takers and refuses a `withInode` call outside them or a taker called from inside the module, with
its own control, shown catching a taker that stops taking.

**Rounds 7–8 were a different class entirely** — POSIX semantics and swallowed errors, neither
needing concurrency:

- **`O_APPEND` was a seek at open, not an append per write.** Two appenders, four calls, every call
  returning success, four acknowledged bytes gone, fsck clean. A shell's `>>` would have hit it at M5.
- **An errno collapsed into a benign value, twice.** `IO_LIST` failing became `[]`, which `fsck`
  read as "listed, and empty". Then the same bug for `IO_READ_ALL`: an unreadable superblock slot
  read as *absent*, so a populated volume mounted as a first boot and **reseeded** — constraint 28's
  named defect, reached through an error path. Measured before the fix: a 1-inode tree published
  over a 28-inode volume with 10 blobs still on disk.
- **`later()` discarded its rejection reason**, so any kernel-side exception in any async syscall
  body became an anonymous `-EIO`. It is counted and named now, and the suite asserts the count is
  zero — with an anti-vacuity partner asserting the counters were actually read, because a
  page-wide zero that nobody summed is a number no clause can defend.

### The two decisions the spec required here

**Copy-on-write, not metadata-only durability** (constraint 60, `DECISIONS.md` D17). The rejected
answer is ext4's `data=writeback`, which is not ext4's default precisely because it leaves intact
metadata pointing at torn data. COW is nearly free here because a blob is named `ino.gen`, so the
swing is a reference change. The append exception — a write at or beyond the committed size goes in
place, because the committed size does not name those bytes — is what keeps a sequential appender
from copying its whole file per `fsync`; 10,000 files cost **0 copy-ups**.

**The superblock format** was settled by M2a and used unchanged: generation, major/minor, three
slots, newest-valid-wins. Three because against two alternating slots a bad write to the *older*
one during a commit can leave zero valid copies.

### What is on the record rather than fixed

Eleven numbered limitations, constraints 61–71, each with an address and a reproduction, sorted into
defect / permitted-by-decision / structural. The spec warns that discovering a data-consistency
property after a user has files is the bad outcome; a recorded limitation with an address is not
that, and an unrecorded one is.

**Build.** Days 1–4: port `../webxp/shared/fs/vfs.mjs` (1,301 lines) — `#lookup` with
`MAX_LINKS=40`, the permission checks, the error codes, `serialize`/`parse` as snapshot writer and
half of fsck. Two changes touch nearly every method: data becomes bytes, and the credential becomes
a per-call argument (29).

Days 5–8: the inode→`{handle, refcount}` table (47); boot-lock retry ~3 s with backoff (48);
`fsync` separate, journal flushed on fsync/snapshot/idle (23); fsck never reseeds (28). Write
ordering: blob → flush → journal → flush → apply in memory.

**Decide the data-consistency question in days 5-8.** File data is **not journalled — only
metadata is.** Blobs live flat in OPFS named by inode (26), so overwriting an existing file
mutates its blob *in place*. The journal and the alternating superblocks give consistency for
metadata; a blob half-overwritten when the tab dies leaves **intact metadata pointing at torn
data**. M2's ordering protects *new* data and does not make an overwrite atomic.

That is POSIX-permissible without `fsync`, and it is exactly ext4's `data=writeback` — which is
not ext4's default, precisely to avoid it. Phantom, the only shipped orthogonally-persistent OS,
gives every page three blocks under the rule "if a page is to be written, it goes to curr ONLY".

Two acceptable answers, and the choice must be made here rather than discovered later:
1. **Copy-on-write the blob** — write a new one, swing the reference at commit. Cheap, because the
   name is just an integer.
2. **Declare the guarantee metadata-only**, in `docs/CONSTRAINTS.md` and wherever a reader meets
   it.

Discovering this after a user has files is the bad outcome. `docs/research/09-hobbyist-os-actions.md` §5.

**Also decide the superblock's version field here**, because it is unavailable later: a generation
counter plus major/minor, with "minor newer than me ⇒ refuse". Phantom holds three superblock
copies, not two — against two alternating slots, a bad write to the older slot *during* a commit
can leave zero valid copies. With three, constraint 28's "mounts read-only and reports" can become
"mounts the previous generation read-write and reports" for the same honesty.

**Proof.** (a) 10k files, reload, every byte and every mode bit intact; (b) truncate the journal
mid-record — fsck reports the discarded tail rather than reseeding; (c) two concurrent opens of one
file both succeed.

**Negative control, two stages.** Drop the data-before-metadata ordering — fsck must report
corruption. Then break the CRC check and confirm the torn-journal test *starts passing*; if it
passes either way it was testing nothing.

---

## M3 — `/proc`, `/dev`, mounts · ✅ done · est 4 d, actual 1 · **ACCEPT**

**Verdict: ACCEPT.** All five build items are done and verified. All three proofs pass, each of the
three negative controls moves a named subset of expectations and nothing else, and the nine findings
an adversarial review returned are fixed with a check per fixed defect.

```
scripts/check.py                      5 checks, 222 expectations (m3: 55)
scripts/check.py --prove-failure      exit 0 — all 217 invert and fire
scripts/check.py --negative proc-cache   m3 fail: 3 red, 47 intact
scripts/check.py --negative usr-404      m3 fail: 4 red, 46 intact
scripts/check.py --negative trace-tiny   m3 fail: 4 red, 46 intact
bench/m3-synth/probe.mjs              84 host assertions (/proc, /dev, no browser)
bench/m3-provider/probe.mjs           70 host assertions (the table, SSRF, /usr)
bench/m3-trace/probe.mjs              40 host assertions + the record cost
bench/m3-tmpfs/probe.mjs              61 host assertions (/tmp, no browser)
scripts/fsfuzz.py                     129 fs host tests (was 91), src/fs/ still pure
```

The headline page run is **3.3 s** for twelve sections. Every assertion is taken from inside a process
worker through real syscalls: reading the generators on the kernel's own thread would prove they
work and nothing about whether a process can reach them, which is the whole of what this milestone
builds.

### What was built

**The mount table** is `src/fs/mounts.mjs`, pure and in `src/fs/` for that reason — resolution is a
total function over a path and a table, so `fsfuzz.py` drives it without a browser. Longest prefix
is taken on **component boundaries, never on the string**: a string match puts `/usrlocal` inside
the `/usr` mount, which reads fine and writes to the wrong volume. Mutating `resolve` to a
string-prefix match fails exactly the four host labels naming `/usrlocal` and `/usrx`.

Device numbers start at 1, which is load-bearing: `encodeFilestat` writes `st.dev || 0`, so a zero
device and a filesystem that never set one would be the same bytes. `FST_DEV` stops being a literal
zero, and that is what makes the table observable from userland — `stat` on `/`, `/proc` and
`/dev/trace` reports three distinct devices.

**Resolution happens once, at the kernel edge.** The cwd join and then the mount lookup, in that
order, in `resolveMount` — asking which filesystem owns `../x` has no answer. The twelve path
syscalls keep one renderer each through `metaOp` and `metaRead`, and a read-only mount refuses in
one place. The two-path calls (`rename`, `link`) require both ends on one mount and answer EXDEV
otherwise, which is POSIX's own answer and what `mv` expects.

**`/proc` and `/dev` are one adapter**, `src/kernel/synth.mjs`, so each filesystem is a pair of pure
functions over a relative path rather than fourteen VFS methods. Adding a generated file is a row in
a table. A generated file is `F_SYNTH` — a row in the existing `KIND_OPS` table — so `read(2)` is
the same call for `/proc/<pid>/status` as for a real file, and answers with no round trip.

**The provider table** is data: `{id, template, range, maxObject, auth}`. `/usr` is its first
consumer. A process cannot reach it at all — there is no `SYS_mount` — and `urlFor` is the only
place a request URL is built, from a committed template whose origin is a literal. Path validation
is a **closed list** rather than escaping, because escaping answers "can I make this safe" and this
answers "is this a filesystem path": scheme, authority, percent-encoding, dotdot, NUL, query and
fragment each refused by name. Reducing it to a dotdot substring check lets through 15 of the 17
refusals, including the cloud metadata endpoint and a localhost admin port.

**The trace ring** writes two records per syscall and reads no clock — see the corrections below.
`dropped` is derived from how far the ring has been lapped, not accumulated, so there is no counter
to forget to increment and no way for it to disagree with the ring's contents.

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

### What the proofs caught, and the corrections on the record

Four defects, three of them found by the checks rather than by reading.

1. **The kernel spread a program's data over its own stamped fields**, so a program returning a
   field called `pid` relabelled its result row: a `go` dispatched to pid 1 came back as pid 2 and
   the page could not find its row. The dispatch log said `to=1` while the result said `pid: 2`.
   Beyond the confusion it is a forgery surface. Constraint 75.
2. **`truncate` was missed when the path calls moved onto the mount table.** It resolves its own
   path, so `truncate("/proc/1/status")` answered ENOENT about a file the caller had just read.
   Caught only because the read-only proof asserts **every mutation's errno separately** — a single
   "it refused" would have passed.
3. **A `stat` of `/dev/trace` consumed trace records**, because size and content each re-ran the
   generator. The ring's reader cursor was the cause and is gone. Constraint 74.
4. **`statfs` ignored the path the ABI gives it**, so `statfs("/proc")` would have reported the OPFS
   volume's numbers. The path is now optional — absent means the root mount — which keeps every
   existing caller working.

Two measurements corrected a figure in this file: the trace record is **19.4 ns, not 4 ns**
(constraint 72), and a volatile generated file **publishes no size** because a published one is
already stale (constraint 74).

Two harness defects my own changes exposed, both fixed in the harness rather than worked around:
the served-witness treated a **206 as a file the tree does not serve**, which turned every `/usr`
mount into 14 witness failures; and the dead-allowance note was computed **per serving**, so a 404
only one root serves was reported as deletable while the same run forgave its console error two
lines later.

### `/tmp` reuses the VFS

A tmpfs needs the whole POSIX surface the VFS already implements over an in-memory inode table, so
`src/kernel/tmpfs.mjs` is a `VFS` instance plus a `Map` from inode to bytes, and `F_TMP` is a
writable synchronous description kind. Writing a second filesystem would have been two renderers of
one fact and the second would be the one with the permission bug. It is bounded at 64 MiB for the
same reason the process table is capped: one process must not be able to exhaust the renderer's heap
and take every other process with it.

### What the review found

The change went to an independent critic with the artifact and the acceptance criteria and not the
conclusion, as the method above prescribes. It returned **nine findings and a prose error; all ten
verified against the code and all are fixed.** Three were reachable from an unprivileged process and
faulted the kernel worker, which is the class M3 was least likely to find by reading:

| | Finding |
| --- | --- |
| HIGH | `/dev/<any Object.prototype key>` was a readable phantom file. `/dev/constructor` put an object where bytes were expected, and `read(2)` on it threw a TypeError out of a handler the dispatcher does not wrap — **two syscalls to fault the kernel**. `procfs` and `providers` already guarded their table lookups; `devfs` was the one that did not |
| HIGH | `seek(SEEK_END)` on a `/tmp` **directory** fd asked a directory for its byte length and threw. Now EISDIR |
| HIGH | `O_APPEND` on a tmpfs resolved its offset **once at open** — the exact defect `calls.mjs` already documents for the OPFS path, where it was measured losing a writer's four bytes. The offset is now resolved per write |
| MEDIUM | the read-only test moved from the live volume to a **boot-time mount flag**, so after `store.mjs` demotes the volume at runtime (constraint 28) a `mkdir` mutated the in-memory tree and *then* returned EROFS. The durable mount asks the store now |
| MEDIUM | `..` was stripped **lexically** at the kernel edge, so a `..` through a nonexistent or non-directory component stopped failing and one through a symlink resolved against the name. The root mount gets the path with `..` intact |
| MEDIUM | `unlink` on an open `/tmp` file freed its bytes while a description still held it, and the comment asserted that state was unreachable. It is reachable in three syscalls; ESTALE now, matching the OPFS volume |
| LOW ×3 | `TR_TIME`'s comment claimed a cross-agent clock the value does not have; a comment described a `pwrite` refusal the ops table does not make while calling the real guard redundant; `statfs` discarded the filesystem's own `bsize` and `namemax` |

Every one of the first six is now a row in `bench/m3-fs/program.mjs`'s `regress` mode, taken through
real syscalls — none of the ten original sections reached any of them.

**The lesson worth keeping:** the two findings that mattered most were both *a comment asserting an
invariant the code did not have*. A confident comment is not evidence, and the critic read the code
instead.

### What is not done

There is no `chdir`, so every cwd is `/` — constraint 81. `/usr` costs its whole size in memory and
the mount is atomic, which is what makes control 2 possible and is not a design for a large volume —
constraint 78. **A SYMLINK CAN CROSS A MOUNT NOW (77, 329)** — that half of the gap is closed: an
absolute target is handed back as `CrossMount` and re-routed through the mount table by
`walkCrossings`, so the walk consults the table once per crossing. A `..` that lands in another
mount is still lexical (84), which is the half that remains. **The mountpoints
have no backing directory, so `ls /` does not list them (85)** — a defect, with the fix named.

`mount` never accepts a caller-supplied URL, and the narrowest form of that rule is what shipped: a
process cannot mount at all.

---

## M4 — Pipes and process groups · ✅ done · est 5 d, actual 1 · **ACCEPT**

**Verdict: ACCEPT.** All four of the milestone's stated proofs pass, the negative control moves
exactly the expectations that depend on it, and the prerequisite experiment is retired. The pty,
the line discipline and `poll` are **M4b**, recorded below.

```
scripts/check.py                       6 checks, 245 expectations (m4: 23)
scripts/check.py --prove-failure       exit 0 — all 243 invert and fire
scripts/check.py --negative no-sigpipe-signal   m4 fail: 5 red, 18 intact
bench/m4-pipe/probe.mjs                79 host assertions (the Pipe, no browser)
bench/m4-intr/probe.py                 the prerequisite experiment, retired
```

The page run is **1.1 s** over five fresh kernels — one per proof, because each spawns and kills
several processes and leaves zombies in a ~2.2 s quarantine, so sharing a kernel would make every
proof depend on how fast the last one finished.

### The four proofs

The milestone states them in shell syntax and there is no shell until M5, so each is built from
the mechanism the shell will use: `pipe2` + `spawn` with posix_spawn file actions + `setpgid`,
which is what replaces `fork` (constraint 20). An orchestrator process spawns its own stages, so
every byte and every signal crosses a real syscall from inside a real process worker.

| | Proof | Result |
| --- | --- | --- |
| 1 | `yes \| head -1` terminates | the writer is **killed by SIGPIPE** (signal 13), the reader exits 0 |
| 2 | Ctrl-C on a pipeline kills both | both stages **killed by SIGINT** (signal 2) |
| 3 | a writer killed `-9` makes its blocked reader return 0 (EOF) | the reader **exits cleanly**; EOF is 0 and not an errno |
| 4 | a blocked writer whose reader died gets `-EPIPE` plus SIGPIPE | the writer is **killed by SIGPIPE** |

**The control** (`--negative no-sigpipe-signal`) stops SIGPIPE being fatal and moves proofs 1 and 4
and nothing else. That split is what makes it specific: EOF is the *other* half of `docs/ABI.md`
decision 5 and has nothing to do with SIGPIPE, so a control that moved proof 3 too would mean the
two directions were sharing an implementation. The writer's runaway loop is capped and reports
`hitCap` rather than hanging, because a real hang gives the harness a timeout and no information.

### What the review changed

The change went to an independent critic. It returned **twelve findings; all twelve verified
against the code and all are fixed.** Three would have corrupted the kernel's own accounting, and
**four meant proofs that passed were not testing what they claimed** — which is the more
uncomfortable half.

| | Finding |
| --- | --- |
| 97 | `detachChild` ran before `scheduleFree`, whose timer keyed its free on the entry just removed — so a process slot was **never reclaimed**, and after `PROC_CAP` such children every `spawn` fails forever |
| 98 | a fatal SIGPIPE had already answered the call, and the pipe answered it **again** — two replies for one call, so `G_INFLIGHT` drifted negative and the issued == replied identity broke |
| 99 | `getpgid` **ignored its argument** and returned the caller's group |
| 100 | no fd ceiling, so a `dup2` to fd 2^30 grew the fd array to a billion entries that two kernel-thread loops then walked — one process wedging the kernel |
| 101 | a faulting process became a ZOMBIE **without teardown**, so it kept its fds open and its pipeline peer parked on an EOF that could never arrive |
| 102 | an interrupted `spawn` left an **orphan child** running, and the comment claimed a reap that did not exist |

**The four proofs that were not testing their subject**, all in the harness rather than the kernel:

- the "sleeper" stage slept **0 ns** — `clock_nanosleep` was passed `(0, 0)` — so it exited on its
  own and the two proofs that kill it were racing worker startup.
- proof 2 sent **two separate `kill(pid)` calls**, not `kill(-pgid)`. `deliverSignal`'s
  `target < 0` branch and the pgid inheritance this milestone added were untested, while the
  check's own note claimed "the SIGINT sweep over a process group". It now puts the stages in their
  own group, verifies the group by reading it back, and sends ONE negative-pid kill — and finding
  99 is what that assertion caught.
- both kill proofs signalled stages that were still `SPAWNING`. They now wait until the stage has
  issued a syscall, **observed through `/proc/<pid>/status`** rather than slept for.
- the control's documented hang never happened: `yes` broke on the first `-EPIPE`, so `hitCap` was
  dead instrumentation. `yes` now ignores the error, which is both the documented failure mode and
  the naive program every pipeline actually contains.

**And the probe could not see findings 98 at all**, because its fake `raise` did not reap — 68
assertions passed over a double-reply bug. A test double that is gentler than the real thing tests
a world that does not exist (constraint 98).

### Six defects in the code this built on

Four were in mechanisms that had **never run**. That is the finding worth keeping: `ppid` was
assigned nowhere, so `waitpid`, `parkParent` and teardown's parent-wake were all unreachable, and
the moment they became reachable two of them were wrong.

| | Defect |
| --- | --- |
| 90 | `spawn` assigned `ppid` nowhere; nothing inherited `pgid` or `sid`, so `kill(-pgid)` could not reach a pipeline |
| 91 | teardown's parent-wake replied **without detaching the child**, so a parent waiting on two children was answered with the first one's pid twice |
| 92 | a pipe's open-end counts were raised per HOLDER and dropped per DESCRIPTION, so a pipeline left `writers` at 1 after its only writer exited and the reader parked on an EOF that could never arrive |
| 93 | the pipe descriptions carried their **creator's** slot, so a child's read parked a record against its parent and replied to the parent |
| 94 | `pipe2` can return **fd 0** as the read end, because `spawn` leaves fd 0 free — a stage dup'd fd 0 onto fd 0 and then closed it as "the pipe fd" |
| 96 | `null` from an ops row means "parked", and `null >= 0` is true — a parked read left to fall through answered the caller 0, which on a pipe means EOF |

**92 and 93 both presented as a pipeline that simply stopped**, with no error anywhere, because a
parked reader and a parked writer are each a legitimate state. What located them was making the
page's timeout carry the kernel's park and refcount dump: one run then read
`readers: 2, writers: 1` for one reader and a dead writer, and the cause was arithmetic.

---

## M4b — the pty, the line discipline, `poll` · ✅ done · est 2 d, actual 1 · **ACCEPT**

```
scripts/check.py                     7 checks, 299 expectations (m4b: 54) — 7/7, exit 0
scripts/check.py --prove-failure both  exit 0 — every expectation inverts and fires
bench/kernel-churn/probe.py          900 kernel boots; --stall proves the fetch deadline
scripts/check.py --negative no-isig           m4b fail: 8 red, 45 intact
scripts/check.py --negative no-poll-wake      m4b fail: 3 red, 50 intact
scripts/check.py --negative no-finish-guard   m4b fail: 4 red, 49 intact
scripts/check.py --negative no-winch          m4b fail: 6 red, 47 intact
bench/m4b-pty/probe.mjs              124 host assertions (the discipline, no browser)
bench/m4b-pty/controls.py            5 controls, each scored on which labels move
scripts/fsfuzz.py                    129 host tests, 10k torn journals, no browser
```

**The flake that was open here is root-caused, and it found a real defect.** This check reported
BROKEN about 1 run in 12 on a page-level `timed out waiting for spawned`, and it is the only check
that boots one kernel per proof — thirteen per run against every other check's one.

`bench/kernel-churn/probe.py` boots N kernels and does nothing else: no pty, no pipes, no signals,
one trivial process each. It reproduces the identical stall at the identical step — **0 stalls in
360 boots idle, 3 in 540 under threefold contention, 0.56% per boot**. At that rate a
thirteen-kernel page fails about 1 run in 14, against the 1 in 12 observed. The arithmetic closing
is why this explanation is believed where five earlier ones were not.

THE DEFECT: `programImage` awaited `fetch` with no timeout, and the caller cannot be answered
until that load resolves — so a stalled program fetch made `spawn` HANG rather than fail, with no
errno and nothing in the trace. **M5 narrowed what this covers and the bound still holds:** `SYS_spawn` no longer fetches at all — `src/kernel/exec.mjs` reads a program through the mount table (constraint 123) — so a process cannot hang this way, and what `programImage` still serves is the page's own `t: "spawn"`, the supervisor path every bench page boots through and where the stall was measured. Bounded now at 5 s through `AbortController`, retried once
(constraint 155, `docs/DECISIONS.md` D21), and demonstrated both ways by
`bench/kernel-churn/probe.py --stall`. The residual `up` stall is Chrome's worker startup under
load, it is not ours, and it fails closed — a run the harness could not measure, never a pass.

Thirteen sections over thirteen fresh kernels, **3.5–6.0 s** across the runs that measured it. Every byte and every signal crosses a real
syscall from inside a real process worker.

The expectation count went 33 → 53 and the host assertions 94 → 124 **after** the milestone was
first called done, which is the adversarial review below. Four of the original clauses were
passing without asserting their subject, and four of the review's own fixes had no check until
they were given one — a fixed bug becomes a check, including when the bug was found by reading.

### What the documents specify, and what they do not

`MILESTONES.md` M4 specifies **exactly one** behaviour of the discipline: ISIG with VINTR must
raise SIGINT on the foreground group *"even when the UI is wedged"*. That is the `wedged_intr`
section, proved against a stage spinning in a compute loop and issuing a syscall only every 20,000
iterations.

**`ICANON` and `ECHO` semantics are specified in no authored document** (constraint 106). Line
buffering, ERASE, KILL, VEOF, the CR LF echo and the destructive backspace-space-backspace are
POSIX's defaults taken as an assumption, and `src/kernel/pty.mjs` says so where they are
implemented rather than presenting them as design. `docs/ABI.md` also requires `VMIN` and `VTIME`
in the struct; they are carried and **nothing reads them**, which is stated at the declaration.

### `poll` is here because a constraint required it, not because the build list did

Constraint 42 is normative — "`poll()` MUST be the single wait primitive over fds" — and M4's build
list omits it. A process has one futex word and one outstanding call, so one terminal plus a pipe
cannot otherwise wake it. The case that hits it first is `docs/designs/REVIEW-FINDINGS.md`
finding 1's **corrected** scenario: parked in `read(master)` at idle with no output, keys dead
indefinitely. That is M4a's terminal, not M7's window.

Both halves are proved. `poll_ready` shows it reporting readiness and answering POLLNVAL for a
closed fd; `poll_wait` shows a process **parked** over a pipe and a terminal, woken by the one that
became ready — and the stage reports what it saw down the pty and its verdict in its exit code, so
the assertion is on what it observed rather than on its having finished.

### The adversarial review, and the thirteen findings it returned

A critic was given `src/kernel/pty.mjs`, `src/kernel/calls.mjs` and the milestone's acceptance
criteria, and not the author's account of them (`~/.claude/rules/adversarial-review.md`). Every
finding was reproduced against the code before being acted on. **Three of them were live defects
that 94 passing assertions did not notice**, and each failed by STOPPING rather than by erring:

| | what broke | how it presented |
|---|---|---|
| F1 | an over-long canonical line discarded its own terminating newline | the terminal wedged permanently; the reader parked with no error |
| F2 | a `^D` typed before the reader arrived was dropped | a program computing when the key was pressed parked forever |
| F8 | slave output past the 16 KiB ring returned a 0 count and nothing parked | output lost with no errno; POLLOUT was unconditional, so a poll-then-write loop span |

Measured before the fix, under Node: `F1 read: null linePending 4096 linesReady 0`,
`F2 read after unparked ^D: null`, `F8 first writeOutput: 16384 second: 0`.

**F3 was the one with teeth.** A pty operation signals the foreground group, and a fresh pty's
foreground group is its OPENER's — so a resize issued before a shell has moved it raises SIGWINCH
on the process making the call, which interrupts that call and then replied to the handler's return
as well. Two replies for one call. Nine of the ten existing sections could not reach it because
`withStage` moves the group to a child first, which is what a shell does per pipeline. The guard
is in `finish`, the funnel all three dispatchers and `later` return through (constraint 114), and
the `self_signal` section is the proof. The drop is counted rather than silent.

The rest were a leaked reference and a leaked OPFS sync handle on `-EMFILE` (constraint 113), a
teardown sweep that changed readiness without waking parked polls (115), a `poll` timeout that
republished a stale scan, `poll(NULL, 0, -1)` answering immediately instead of blocking (116), a
dead `peekLast` and a docstring describing the wrong method.

Four of those had no check, because they were found by reading rather than by failing. They have
one now — `fd_limit`, `open_leak`, `teardown_wake` and `empty_poll`, each demonstrated by putting
its own defect back. Two needed care about HOW they fail: a leaked description reference leaves a
reader with no EOF, so the fd proof asks through `poll` with a deadline rather than through `read`,
which would park forever and end the check as BROKEN with no expectations. Where an infinite park
is the only way to assert the subject at all — teardown's wake, which a finite timeout's own
rescan would answer — the orchestrator owns the deadline and reports `wokenByTeardown: false`
(constraint 122).

### Four checks that were passing without asserting their subject

Worth more than the defects, because they were the reason the defects survived:

- **The SIGWINCH clause could not fail.** It read the stage's `exited` flag, which is equally true
  of a sleep that ran its full 8 seconds and returned 0. The stage now exits 0 only when its own
  `clock_nanosleep` returned `-EINTR`, and `--negative no-winch` is what shows the clause moving.
- **Two "parked" clauses asserted only that a process had not exited**, because
  `/proc/<pid>/status`'s `state` is `running` for everything that is not a zombie — and they
  sampled it immediately after the write meant to park it, so they raced it too. `status` now
  publishes the syscall number, and the checks WAIT for a call outstanding in the named call
  (constraint 117).
- **Two clauses were `None == None`** — a measured errno against the constant it should equal, both
  travelling in the same evidence object, so one typo would have taken both halves out together
  and left the clause green (constraint 120).
- **`Pty.writable` had no caller in the kernel.** It answered POLLOUT correctly from the day it was
  written while `pollOne` still carried an unconditional `revents |= POLLOUT`. A unit probe calling
  it directly passed; the one caller that mattered had not been changed (constraint 119).

And a flake, found by running the headline check five times rather than once: the spinning stage
hit its 200,000-iteration cap and exited normally before the orchestrator's keystroke arrived,
about 1 run in 4. The ceiling is wall clock now, and returning at all is the failure
(constraint 118).

### The defect this found, and why it had no symptom before

**Constraint 103.** Teardown decremented an fd refcount once per DESCRIPTION, not per fd — it
deduplicated, on the reasoning that a dup'd description should close once, which the refcount
already guarantees. So a process holding one description on two fds leaked a reference forever.

Harmless until now: the only shared description was the sink, whose close is a no-op. A terminal
stage holds the pty slave on **fd 0 and fd 1**, so the slave end never closed, `slaves` never
reached 0, and the master's reader parked on an EOF that could never arrive. **No error anywhere** —
the symptom was a process stuck in `read`, and what located it was the page attaching the kernel's
park dump to its own timeout.

### The controls

| | Control | Moves |
| --- | --- | --- |
| `no-isig` | every pty comes up with ISIG cleared | 8 labels: both Ctrl-C sections, the echoed-byte clause, and the "a fresh pty is signal-generating" clause — the control changes the DEFAULT termios, so that is its own mechanism rather than collateral. Echo, canonical buffering, both poll sections and the pgrp moves hold |
| `no-poll-wake` | parked polls are never re-evaluated | 3 labels: the blocking-poll section alone. Synchronous readiness reporting does not go through the wake, and a control that moved both would not say which half it removed |

**The harness refused `no-isig` until its eighth label was declared.** With ISIG off the `^C` is
data, so it is echoed like any other byte — measured as `echo: '\x03'`. Scoring a control on
*which* labels move is what forced the full consequence to be stated.

### One ring, not four

`src/fs/ring.mjs` was extracted from the pipe before the pty grew three more queues (constraint
112). A push that straddles the end of the buffer is two copies, and the second is the one a
hand-written ring forgets. Pure, so `fsfuzz.py` lints it, and the pipe's 79 assertions are what
showed the extraction was faithful.

---

## M4a — The terminal gets a real window · done · 1 day · ~1,250 LoC

**ACCEPT.** A real browser keypress reaches a shell on a real pty and the PTY's echo puts the
character on the screen. 26 expectations in 6.38 s over two fresh kernels.

**Built.** `src/kernel/wins.mjs`'s ancestor was `/dev/console`: one host-backed device, a keystroke queue
one way and a post to the page the other, with a row in `src/kernel/files.mjs`'s ops table
(`F_WIN`, the kind the ABI reserved by name) and a row in `pollOne`. `src/bin/term.mjs` is the
terminal emulator AS A PROCESS — it opens the console, opens a pty, spawns `/usr/bin/sh` on the
slave in its own foreground group, and polls BOTH sources. `src/wm/window.mjs` is
`../webxp/src/window.mjs` ported unstyled: the two-box geometry, the clamp, the pointer drag and
the keyboard equivalent of it. `src/wm/terminal.mjs` is the widget, and **it draws nothing on a
keypress**. `www/m4a.html` wires the four together.

**The special case, and its expiry.** One console, created by the kernel when the page attaches a
window, with `open("/dev/console")` as its only producer. Said in that device's
header, in `src/bin/term.mjs`'s, and in `docs/DECISIONS.md` D25. What M7 keeps is the ONE decision
underneath it: **a window is a file description, so `poll` is the single wait primitive** — the ops
row and the poll row survive `win_create` unchanged. Everything else goes.

**`poll` was built in M4b for this milestone and this is the bill.**
`docs/designs/REVIEW-FINDINGS.md` finding 1's *corrected* scenario is the one M4a walks into:
parked in `read(master)` at idle with nothing flowing, the keys are dead indefinitely. Asserted
from the kernel's own park state and not from the keystroke having worked — `inflight: "poll"`,
holding fd 3 kind 5 (`F_WIN`) and fd 4 kind 8 (`F_PTY_M`). Constraint 157.

**The not-responding detector landed here**, deferred from M1 for want of a UI to hook. It measures
the AGE OF THE OLDEST UNCOLLECTED KEYSTROKE, not syscall silence — a process in `sleep 60` is
silent and healthy. Caption at 1,000 ms, End Process at 5,000 ms (`docs/designs/fidelity-first.md`'s
thresholds), measured at 1,020 ms and 4,006 ms, cleared in 26 ms. Hysteresis is the DRAIN and not a
second time, and both edges are checked on the DOM caption. Constraint 163, decision D26.

**Two defects it found in code it built on.** `Enter` as carriage return types a line the shell
never receives: the discipline commits on byte 10 and implements no `ICRNL`, so the prompt accepted
typing and never answered (constraint 162). And `bench/m3-provider/probe.mjs`'s `implied
directories exist` had been RED since M5 — a literal `["include","lib"]` against a manifest that
grew eleven `bin/*` rows — unseen because the host probes are not in the registry (constraint 164).

**Proof.** `scripts/check.py --only m4a` — four sections: the echo (prompt, real keys, the window's
own delivery count, the echo, the shell running the line, Ctrl-C survived, Ctrl-D ending the
session), the park state, the frame's geometry at both clamped extremes, and the detector's two
edges. **THE KEYS ARE REAL:** the page announces `phase: await-keys` and stops; the check focuses
the terminal and presses them through `Input.dispatchKeyEvent`, so the widget receives `isTrusted`
events — `src/wm/terminal.mjs` counts trusted and synthesised keys separately and the check asserts
on the trusted count. Measured 11 real, 0 synthetic.

**Negative control.** `scripts/check.py --negative pty-detach` — a write to the pty master accepts
its bytes and DISCARDS them. 6 red, 20 intact. Every other link keeps working, so what disappears
is the echo and nothing else; `the window delivered the keystroke to the kernel` HOLDS at 11 of 11
bytes counted by the device. **That is the control's whole point:** a widget that echoed locally
would satisfy this milestone's proof with no pty behind it at all, and nothing else in the suite
can tell the two apart.

**One critic, then nine fixes.** M4a went build → independent attack → fix, as every milestone
here has. All nine findings were real and five were the SAME KIND of mistake: a guard present in
the code being ported, or in a sibling path, dropped by the new one — `term` discarding returns
`sh` checks, the chardev arm not undoing a count `pipe2` undoes, and two guards missing from the
ported clamp. The full record is constraints 166–174, each with the failure it produces. **The one
answered rather than fixed is 174:** teardown's `pollWake` is ungated, so `--negative
no-poll-wake` under-proves — pre-existing, and re-scoping another milestone's control is not a
window milestone's business.

**Gates.** `scripts/check.py --only m4a` (26 expectations, 6.4 s),
`scripts/check.py --negative pty-detach` (6 red, 20 intact),
`scripts/check.py --only m4a --negative no-isolation` (BROKEN: no SAB, so no kernel and no pty),
65 host checks over the console device, no browser — M7 retired that probe with the
device, and `bench/m7-win/probe.mjs` carries its two regressions forward —
`node bench/m4a-window/probe.mjs` (29 host checks over the clamp; two mutations move 10 and 2
labels and leave the rest) and
`node bench/m3-synth/probe.mjs` (98 host checks, 13 of them `/dev/console`'s in the mount table).

**Two defects the build found in ITSELF, by reading rather than by a failing proof, and both are
checks now.** `detach` cleared the keystroke queue and left the stale clock running, so a
DESTROYED window reported "(Not Responding)" — a caption on a frame that is gone. And `waitpid`
came after the loop unconditionally, so the CEILING path — the one that exists to report a session
that stopped — would have hung in the act of reporting it. The first is two labels in
that probe, shown capable of failing by removing the one line that fixes it; the
second is why `term` hangs up on its shell before waiting for it.

**Then the operator ran it in a real browser and found six more.** All six were in the HARNESS or
in a browser assumption, none was reachable from `scripts/check.py` as written, and the suite was
green at 26 expectations throughout. Constraints 175–180. The two that matter most:

- **`setPointerCapture` throws on an untrusted pointerId in Firefox and it was load-bearing**, so
  the title bar was dead to the mouse there while green here. A critic had raised that exact call
  and the author dismissed it because the label was green — a green check on one engine is not
  evidence about another (175).
- **The page left dead windows on screen.** Every proof terminated its own kernel and kept its
  frame, so the page finished showing terminals that took keystrokes and had nothing behind them —
  reported as "I am unable to type into the terminals". A dead terminal must not be
  indistinguishable from a working one, which is constraint 40 applied to the product. The page now
  ends by opening ONE live session, which is what this milestone exists for and had stopped doing
  (179).

The rest were a fixture that depended on the operator's window width (176), a fixture only one
driver could satisfy (177), a conjunction that could not name which clause failed (178), and a
timer that made the page look hung for a minute (180).

**Cost.** ~1,250 lines against the plan's ~200. The estimate assumed the window was the work. The
window is 240 lines; the device, the relay process, the widget, the detector and the check are the
other thousand — and three of those five are things `MILESTONES.md` and the handoff asked for in
the same breath as the window without counting them.

---

## M5 — The shell and ten programs · done · 1 day · ~3,600 LoC

**ACCEPT.** `ls /usr/bin | grep c | wc -l` answers 3 through three real processes, against a count
the check derives for itself by listing `/usr/bin` through syscalls; `/dev/trace` shows four
distinct pids doing it. Then `sleep 60 &`, `ps`, `kill %1`: the job is announced, `ps` lists the
sleeper by pid with `sleep 60` as its command from `/proc/<pid>/cmdline`, and the job dies of
SIGTERM. 34 expectations over nine fresh kernels in 38.1 s.

**Built.** `src/libos/shlex.mjs` carries the front end ported from
`../webxp/apps/terminal/shell.mjs` and `glob.mjs` — tokenize, parse, expand, glob, complete —
PURE, so `bench/m5-sh/probe.mjs` checks 91 properties of it under `node` in milliseconds.
`src/bin/sh.mjs` is a new executor: `pipe2` + `spawn` with posix_spawn file actions + `setpgid`,
redirections opened by the shell, background jobs with `%N` specs, and builtins for the commands
that cannot be programs (`cd`, `pwd`, `exit`, `jobs`, `wait`, `export`, `unset`, `complete`). Ten
programs in `/usr/bin`: `ls cat echo wc head grep sleep kill ps true`, plus `sh` — and `yes`, an
eleventh the review required: without an endless source, the no-hang property `cat`, `head`, `grep`
and `eachLine` are all written around had no spelling in this system (constraint 152). `src/libos/std.mjs`
is the program support library, handed over as `env.std` so a program imports nothing.

**What the milestone did not ask for and could not avoid.** `/usr/bin` meant `spawn` had to load a
program from the FILESYSTEM, and the call was loading it from the NETWORK: `new URL(path,
location)` ignores its base for a string carrying a scheme, so any process could name any origin
and have the kernel evaluate the reply as a program. `src/kernel/exec.mjs` is the fix and
constraint 123 is the record. `SYS_chdir` is 47, appended, because `cd` was not otherwise
expressible (constraint 128); `sigaction` and `nanosleep` gained libos stubs, the first of which
had had no caller anywhere since M1.

**Proof.** `scripts/check.py --only m5` — eight sections: the pipeline, job control, redirection,
the builtins, the exec path, the refusals, the shell on a real pty (a typed line echoed by the
discipline, Ctrl-C survived, Ctrl-D ending the session), and six URL spellings refused by the
mount table.
**Negative control.** `scripts/check.py --negative spawn-self` — `spawn` answers the caller's own
pid and creates nothing, for a caller that itself has a parent. 16 expectations red, 18 intact:
the builtins, the refusals and the URL refusals hold because none of them creates a process.

**What it cost elsewhere.** M4's and M4b's stage programs imported `"../../src/abi.mjs"`, which a
Blob image cannot resolve — every stage faulted with SIGABRT until the specifier became absolute
(constraint 125). The loader now refuses such a program by name rather than letting it fault.

**Two critics, then eleven fixes.** M5 went build → independent attack → fix → re-attack, as every
milestone here has. The two worst findings defeated M5's own central claim and are worth reading
before trusting any similar fix: the loader had MOVED the network hole rather than closing it (a
program's own `import "//host/x.mjs"` had the CHILD fetch and evaluate remote code while the
kernel's accounting stayed at zero loads, constraint 139), and a four-line program could panic the
whole kernel (constraint 140). The full record is constraints 139–152, each with the measurement
that produced it.

**Recorded limitations** are constraint 138, sorted into permitted-by-decision and structural; the
one thing left open is a dynamic `import(expr)` with a computed argument, which no scanner can
catch and which a Content-Security-Policy answers — M6 owns it (constraint 139).

**Gates.** `scripts/check.py --only m5` (38 expectations, 39 s),
`scripts/check.py --negative spawn-self` (18 red, 20 intact),
`node bench/m5-sh/probe.mjs` (111 host checks, no browser), and
`python3 bench/m5-exec/controls.py` (5 mutations of the loader, each scored on which labels move —
including a two-stage pair where collapsing the image cache key must move NOTHING and collapsing it
*plus* removing the byte comparison must move 17).

---

## M6 — Neuter the process realm · done · 0.5 days · ~1,500 LoC

Closed the hole that made everything above decorative. A process worker is same-origin, so it had
ambient OPFS access and could open the kernel's blob store by inode and write it — no credential
checked, no syscall made.

**It is two halves, and they are measurably disjoint.** That was the milestone's one surprise and
it changed the build.

- `src/libos/lockdown.mjs` strips the realm before program text is evaluated: `fetch`,
  `XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket`, `Worker`, `SharedWorker`,
  `navigator.storage`, `URL.createObjectURL` and `revokeObjectURL` (41, 53). Eleven rows as DATA,
  each naming what it reaches, removed by walking the prototype chain — `delete self.fetch` removes
  nothing, because nothing here is an own property.
- `scripts/serve.py` sends a Content-Security-Policy over `src/libos/`:
  `default-src 'none'; script-src 'self' blob:; connect-src 'none'`. That is
  constraint 139's open half — a computed `import(expr)` is the module loader, not `fetch`, so no
  scanner over program text and no deletion can reach it.

**`WHERE` THE POLICY GOES WAS MEASURED, AND 139 HAD IT WRONG.** 139 says "a Content-Security-Policy
on the document is the answer". The policy is the answer; the document is not the place — on a
dedicated module worker's loader a document policy changes NOTHING, measured across four
deliveries with zero violations reported (`bench/m6-realm/csp-probe.py`, constraint 187; the
correction is 188). It goes on the response that creates the realm.

**Proof,** `scripts/check.py --only m6` — 31 expectations, 1.1 s, `www/m6.html`:

- **the volume, which is the headline.** uid 0 writes a 0600 file and closes it; a uid-1000
  process is told EACCES by the syscall channel, then opens the kernel's blob BY INODE through
  ambient OPFS and writes it; a third process, uid 0, reads the file back through the syscall
  channel. The bytes must be unchanged.
- **the realm.** Every binding in constraint 41's list, asserted as an absent BINDING and as a
  failed CALL — both, because the policy refuses `fetch` at the network while an unstripped
  process still holds it.
- **the loader.** A computed `data:` import, `eval` and `new Function` all refused, with the
  realm's own `securitypolicyviolation` event naming `script-src` — the throw cannot attribute the
  refusal, the event can. Positive control: the one same-origin specifier still loads.
- **the fault.** MILESTONES' own words: the bypass snippet with no try/catch. It faults, and
  `/proc/<pid>/status` reads `state: zombie`, `exitkind: 1`, `exitvalue: 6` (SIGABRT). Not "the
  directory is gone" — a reaped process keeps its pid for the quarantine (195).

**Negative controls, one per half, and neither is satisfiable by the other's mechanism.**
`--negative no-lockdown` skips the strip: 14 red, 17 intact — the tamper succeeds
(KERNEL-OWNED-SECRET becomes TAMPERED-BY-PROCESS, and the kernel serves the tampered bytes), and
the bypass program RETURNS instead of dying, which is MILESTONES' "the same program must succeed".
`--negative no-csp` withholds the policy: 8 red, 23 intact — the computed import and `eval` come
back while the realm stays stripped and the volume stays intact.

**Plus a host gate the browser cannot reach.** `lockdown()` refuses to continue when a binding
survives, and on Chrome 157 every target is configurable, so that branch has no caller in a
browser — an unverified mechanism by this repo's own rule. `node bench/m6-realm/probe.mjs` reaches
it with a double (25 checks) and `bench/m6-realm/controls.py` proves the coupling with three
mutations: a shallow delete, the verification removed, and an absent binding credited as stripped.
The mutation harness paid for itself on the first run by catching a clause in the probe that
passed over a report that was never produced.

**One change to the spine.** A program's `run` may now be async and the libos awaits it:
`{ ...promise }` spreads to `{}`, so the unawaited version would have posted an EMPTY result with
nothing saying why. Every capability M6 removes is promise-shaped, so the program that
demonstrates the hole cannot be synchronous (197).

**Six findings from an independent critic, all six fixed, and one was the milestone's own
subject.** `GET /%2fsrc/libos/process.mjs` served `process.mjs` byte-for-byte with NO policy —
`unquote` runs after `urlparse`, `normpath` keeps the two leading slashes, and `translate_path`
collapses them and serves the file anyway — so a process worker created from that URL had an
unbounded module loader. The commit that was supposed to have closed the spelling question had
claimed "including percent-encoded", which was true of an encoded slash in the middle of the path
and not of a leading one. Fixed by asking the resolved FILE rather than the spelling, and the
`%2f` form is now asserted on the wire before Chrome starts. Also fixed: the `/proc` read racing
the 2.2 s quarantine, an abandoned waiter's timer retiring a later waiter, the serialization the
async `run` removed, and two documentation defects. Constraints 201–205.

**AND THEN AN OPERATOR OPENED IT IN FIREFOX, where no process would start at all.** The policy
carried `worker-src 'none'`, and Firefox applies a worker script's own `worker-src` to that
worker's own creation — so it refused to start the very worker the policy describes. The symptom
was `FAULT pid 1: process 1 runtime: error`, because a worker that will not start fires an error
event with an empty message, no filename and line 0: a swallowed failure in the one path this
repository's rules say must name what failed. 394 green expectations could not see it; a human
opening the page saw it immediately (constraints 206, 207).
The directive is out and nothing is lost — the strip deletes `Worker`, `SharedWorker` and
`URL.createObjectURL`, which is the mechanism constraint 53 asked for. **M6 now passes end to end
in Firefox 156 as well as Chrome 157:** verdict ok in 530 ms, same refusals, same intact volume,
same `state: zombie, exitkind: 1, exitvalue: 6`.

**Label honestly, and the docs do:** hardening, not a security boundary. Same-origin is not a
security boundary and the threat model is first-party only for v1. What remains open is written
down rather than implied — `script-src 'self'` still permits any same-origin module (199) — and
M6 ships no document policy on purpose (200).

---

## M7 — a window is a file description · done · 1 day · ~3,000 LoC

**ACCEPT.** One process opens two windows and a pipe and `poll()` wakes it for each in turn — the
milestone's own proof, in `PLAN.md` §5's words — with a REAL browser keystroke arriving on the fd
it was typed into. 42 expectations over six fresh kernels in 17.8 s. The suite is 11 checks and
432 expectations, all green.

```
scripts/check.py                       11 checks, 432 expectations (m7: 42)
scripts/check.py --only m7 --prove-failure   42 inverted, all failed
scripts/check.py --negative win-first-fd     m7 fail:  6 red, 36 intact
scripts/check.py --negative no-cascade       m7 fail: 11 red, 31 intact
node bench/m7-win/probe.mjs            128 host checks (the window table, no browser)
bench/m7-win/controls.py               5 mutations, each scored on which checks move
bench/kernel-churn/probe.py --drop     the program fetch, dropped at the transport
bench/m7-win/drive.py                  the page in a real Chrome, with its evidence printed
bench/m7-win/firefox.py                A SECOND ENGINE: verdict ok in 18.8 s, six of six
```

**AND IT PASSES IN FIREFOX, which is a condition of saying it is done** (`CLAUDE.md`: the suite
drives Chrome only, and that gap has cost two milestones). `bench/m7-win/firefox.py` renders the
page headless and keeps the PNG, because these pages print their own log as text — Mozilla removed
CDP, so there is no driver. The one trick is a slow subresource injected into the served HTML,
which holds the load event open until the proofs have finished; the file on disk is untouched.
**Firefox 156: verdict ok in 18.8 s, all six sections, a live shell at a prompt** — and standing
alone the page types for itself, so the real-keystroke clause reports NOT MEASURED rather than
passing on a synthetic event. It also found the one defect Chrome did not: the window table's own
`win` column was empty, because `Window.report()` calls that field `id`.

**`/dev/console` IS DELETED, WITH THE MECHANISM UNDER IT.** That is what the milestone was for: it
was ONE window, created by the PAGE before any process existed, and a process has one futex word,
so a process holding two windows could not be woken by both (constraint 42). `win_create` returns
an fd and a winid; the window's events are that fd's readable set; `read`, `write`, `poll` and
`close` are the calls that were already there. The chardev machinery in `src/kernel/synth.mjs`, the
`chardev` branch in `open(2)` and the ENXIO it answered went with the one row they served
(constraint 211). What survived unchanged is the ONE decision M4a's special case was carrying: the
`F_WIN` ops row and the row in `pollOne`.

**Built.** `src/kernel/wins.mjs` (the window table, the event ring, the owner chain, the destroy
cascade, the not-responding detector), three appended calls — `win_create` 48, `win_destroy` 49,
`win_set` 50 — the 16-byte `WEV_*` event record with one codec in `src/abi.mjs`,
`/proc/<pid>/win/<winid>` as a file, `src/wm/winhost.mjs` (the page's half: one frame per kernel
window), `src/bin/winopen.mjs` (N windows from the shell, with `-o` for an owned one and `-O` for
an owner in another process), `www/m7.html`, and the migration of `src/bin/term.mjs` and
`www/m4a.html` off the device.

**THE MILESTONE IS A PROGRAM YOU CAN RUN, and that is the point of the page.** `www/m7.html` ends
with a live desktop: a real shell on a real pty in a window a process created, and the kernel's own
window table rendered beside it. From that prompt, `winopen -n 2 -o` opens two more windows and
prints which fd each event arrived on; `q` closes one and the cascade takes the other; `ls
/proc/$$/win` lists the shell's windows as files. `?live=1` skips the proofs.

### The five proofs, and what each control moved

| | Proof | Control | Moves |
| --- | --- | --- | --- |
| 1 | one process, two windows and a pipe, each waking one `poll` | `win-first-fd` evaluates only the FIRST fd of a set | 6 labels — window B, the pipe, the per-fd key identity, the program's reason for exiting, the verdict. Window A still wakes it and the REAL keystroke still arrives |
| 2 | `/proc/<pid>/win` lists the winids; each file names its window, its pid and the fds that reach it | — | held by both controls, which is what says the directory is not the thing being tested |
| 3 | destroying an owner destroys its children, and `win_destroy` returns the list | `no-cascade` destroys a parent alone | 11 labels across proofs 3 and 4 |
| 4 | an owner may name a window in ANOTHER PROCESS, and the cascade crosses the boundary | `no-cascade` | the child survives its owner, and the child process is told nothing |
| 5 | the not-responding detector, both edges | neither | greys at 985–1,009 ms, End Process at 3,990–4,013 ms, clears 4,157–4,224 ms after the process drains |

Proof 5's FIXTURE CHANGED WITH THE MILESTONE and is more honest for it. M4a attached a window with
NO PROCESS READING IT, which `win_create` makes unreachable. The subject now is
`bench/m7-win/wedge.mjs`: a process that creates a window, stops reading it for nine seconds, and
then comes back and drains — a program that was busy and then resumed, which is the case the
caption is actually for. It sleeps rather than spins, because a spinning process starves the kernel
it shares a renderer with (M0's own anti-vacuity control walked into that).

**The detector lost a state.** "(Starting…)" existed because M4a's window had no process yet; with
`win_create` the creating process holds the fd from the window's first instant, so the state is
unreachable and the caption, `openedEver` and `starting()` are deleted (constraint 210).

### What the browser found that the host probe could not

**The headline proof's exit condition was VACUOUS, and it passed.** `poller.mjs` ran until every fd
had woken it once — and the page reports each frame's geometry the instant it builds it, so both
windows had a `WEV_RESIZE` queued before anything was typed and all three fds were ready on the
first poll. Measured: `wokeBy {0:1, 3:1}` with `keysSeen {}`, the program exiting before a key was
pressed. It now runs until each window has delivered a KEY and the pipe bytes or EOF (constraint
214).

**The first window landed on fd 0**, because `spawn` leaves fd 0 free and nothing held it — and in
the same run the pipe in the poll set was `undefined`, because `pipe2` answers `{rfd, wfd}` and the
program read `{read, write}`: `poll` answered POLLNVAL for fd `undefined`, which is READY, so the
pipe's clause passed on an fd that did not exist (constraint 215).

**And the kernel panicked about one run in three.** `programText` bounded the program fetch and
retried once, but only for its own deadline: a `TypeError: Failed to fetch` — the transport, which
is what a page taking ~75 ranged GETs plus four program fetches through one local server
intermittently gets — was rethrown, escaped to `self.onmessage`, which has no `try`/`catch`, and
took the kernel down. The page reported `timed out waiting for spawned` and named nothing, which is
why the page now attaches the kernel's own message kinds to that timeout. Three failures in six
runs before, none in eight after. `bench/kernel-churn/probe.py --drop` is the check, and it fires
both ways. Constraint 212, and it corrects a claim that probe itself was carrying.

### What the mutation harness found, which is three defects in the probe it was scoring

`bench/m7-win/controls.py` mutates `src/kernel/wins.mjs` five ways and scores WHICH host checks
move. On its first run it found that **three of its five mutations were mis-scored because the
probe was weak**, not because the subject was:

- an overflow fixture that pushed 256 IDENTICAL events, so "the oldest came out" held under a
  mutation that dropped the oldest to make room;
- a cascade clause comparing the posted id list against the ids the same call returned — both out
  of the run under test, which is constraint 120's `None == None` in a new place;
- and a probe that DIED on three of the mutations, because `decodeWinEvents` refuses a torn length
  and the probe handed it a negative errno. A harness that cannot report the defect it is pointed
  at is the worst outcome available.

One mutation also returned a RESULT rather than a failure: making the whole-record guard
`free <= 0` moved nothing, because the ring's capacity is a whole number of records and every push
and shift is whole, so the two tests are the same test. The guard is kept as the statement of that
invariant and `src/kernel/wins.mjs` says so where it sits.

### One critic, then six fixes, and the worst was the milestone's own event

M7 went build → independent attack → fix, as every milestone here has. The critic was given the
diff and the acceptance criteria and not the author's account of them. **All six findings were
reproduced against the code before being acted on, and all six are fixed.** The first is the one
that mattered:

| | what it was |
|---|---|
| 217 | **`WEV_CLOSE` could never be read.** `destroy()` cleared the event ring before queueing its own notice, and the page posts `win-in [WEV_CLOSE]` then `win-gone` as two messages — so the close record was wiped two messages later and `src/bin/term.mjs`'s arm for it was dead code. **Nothing in the page or the suite asserted it**, which is why there is now a sixth proof that clicks the real close box |
| — | **`WinMgr.sweep()` had no caller**, so `byId` grew without bound: every created-and-destroyed window kept its 4 KiB ring for ever and the per-heartbeat `sample()` walked all of it — constraint 18 failing by accumulation. `destroyTree` and `F_WIN.close` sweep now, which covers both orders |
| — | **The four `win-*` page handlers dereferenced the window table with no guard**, and `handle()` turns a throw into a panic — so a page message before `boot` killed the kernel. The console they replaced guarded explicitly, and `windowSample()` still did |
| — | **`win-geom` was not in the page's UNSOLICITED set**, so every frame report — on create, on every pointerup, on every title-bar keyup — sat in `pending` for ever. Exactly the leak the comment beside it warns about |
| — | **`bench/m7-win/poller.mjs` hot-spun on `-EHOSTGONE`**: a destroyed window is readable for ever, so an fd left in the poll set made `poll` answer immediately on every turn and the loop span at renderer speed with no pacing — the defect `wedge.mjs` chose `nanosleep` to avoid |
| 210 | **Half of the "(Starting…)" state was still here** — the parameter, the field, the caption branch, the class, the dataset flag and the CSS rule — in a commit that cites a constraint to delete it |

**Then the sixth proof's own run found the rest of constraint 212.** With the page at six kernels,
a run lost BOTH attempts at a program fetch in the same instant: the retry was immediate, and the
server's listen backlog was `socketserver`'s default of five against a burst of six. `serve.Server`
raises it to 128 and the retry waits 60 ms; `scripts/check.py` and `bench/kernel-churn/probe.py`
build their servers from that one class now. What remains is Chrome's own worker startup, and the
page retries that once and says so (constraint 218).

### What is not done

`WEV_CLOSE` is DELIVERED and the frame still goes: M9 owns the refusal, and a relay that pretended
to refuse would be lying to the user. There is no surface — a window shows what a process `write`s
to it as text, and M8 is the transferred `OffscreenCanvas`. `modal` does not exist. A window's
position is recorded and raises no event, because nothing acts on it. The taskbar's cross-process
enumeration is still the second, separately-gated interface `CLAUDE.md` describes and no part of it
is built.

---

## M8 — the window surface · done · 0.5 days · ~1,800 LoC

**ACCEPT.** A process draws a known pattern and the pixels are on the canvas, read back out of the
canvas the browser painted; a REAL MOUSE DRAG reaches the process as pointer events and what it
draws lands where the pointer went. 28 expectations over four fresh kernels in 1.7 s — the fastest
window check, because nothing here waits on a threshold. The suite is 12 checks and 460
expectations, all green.

```
scripts/check.py                       12 checks, 462 expectations (m8: 30)
scripts/check.py --only m8 --prove-failure   30 inverted, all failed
scripts/check.py --negative no-draw          m8 fail: 7 red, 23 intact
node bench/m8-surface/probe.mjs        51 host checks (the accounting and the codec, no browser)
bench/m8-surface/shell.py              `paint` TYPED AT A PROMPT, which no check does
bench/m8-surface/controls.py           5 mutations, each scored on which checks move
bench/m8-surface/probe.py              THE PREREQUISITE EXPERIMENT, which reversed the design
bench/m7-win/firefox.py --page m8      A SECOND ENGINE: verdict ok in 3.4 s, four of four
```

### The experiment came first, and it reversed the plan

`PLAN.md` §5 and `CLAUDE.md` both said a window's surface would be a TRANSFERRED `OffscreenCanvas`
— "which is why the window ABI is `win_*` calls and not a `/dev/wm` device file: a file write
cannot transfer a handle". Nobody had measured whether the transfer can ARRIVE.
`bench/m8-surface/probe.py` measures it against a worker shaped like a process:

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
that a releasable resource lives in a process worker (constraint 15).

**The surface is therefore kernel-owned, and a process draws by sending a DISPLAY LIST** through
the byte region it already has — one syscall per batch, not per operation. Constraint 219 and
`docs/DECISIONS.md` D31; `CLAUDE.md`, `PLAN.md` §5 and `docs/ABI.md` are corrected where they said
otherwise.

**Built.** `win_surface` (51) and `win_draw` (52), the 32-byte `DL_*` op with one codec in
`src/abi.mjs`, the surface budget and its revocation in `src/kernel/wins.mjs`, `WEV_POINTER`,
`src/wm/surface.mjs` (the ONE renderer of a display list), the host's content-mode switch,
`/usr/bin/paint`, `www/m8.html`, and `www/pagekernel.mjs` — the page's half of a kernel, extracted
because M7's page and M8's both need all of it.

**THE MILESTONE IS A PROGRAM YOU CAN RUN.** From the live desktop at the bottom of `www/m8.html`:
`paint` opens a window you draw in with the mouse — 1–6 pick a colour, `c` clears, `q` quits — and
every pixel is a display list through a syscall. `paint -t` draws the pattern this page asserts on
and leaves it on screen. `cat /proc/$$/win/*` shows every window as a file, surface size included.

### The four proofs, and what the control moved

| | Proof | |
| --- | --- | --- |
| 1 | a process draws a known pattern and EVERY PIXEL IS ON THE CANVAS | read back at the centre of each square, plus one pixel NOTHING drew on — which is what stops a canvas filled with the pattern's own colour from satisfying the rest |
| 2 | a REAL MOUSE DRAG reaches the process and the pixels under it change | `Input.dispatchMouseEvent` at coordinates the page publishes from the canvas's own rectangle; several moves, because a program drawing from its last point needs two points. A corner the drag never reached must NOT change |
| 3 | the budget refuses by name and gives the area back | 18 window-sized surfaces granted, the 19th ENOMEM, EINVAL for one past the per-surface cap, and the same size granted again after the windows were destroyed |
| 4 | one content mode per window | `write(2)` on a surfaced window is EINVAL while a draw still succeeds |

**`--negative no-draw`** makes `win_draw` accept its batch, count it and discard it — `PLAN.md`
§5's own words, "draw nothing; the pattern assertion must fail". **7 red, 21 intact**: the process
still gets its surface, still reports the batch it sent, still SEES the real pointer events and
still draws in response; the budget and the cell refusal are untouched. What disappears is the
pixels, which is the only cut that tells a working surface from a page that drew something of its
own.

### What the first runs found, and both looked like failures

**One colour, two renderings.** The pattern proof compared `cssColor(op.a4)` — for a canvas, alpha
0–1 — against a pixel read out of that canvas, where `getImageData` reports alpha as a 0–255 byte.
Four clauses red over four pixels that were exactly right. `src/abi.mjs` renders both from one
unpacking now and `selfTest` asserts they differ only in the alpha (constraint 224).

**A frame report for a window that is gone is a race, not an error.** The kernel posted an `error`
for it, and a program that created and destroyed eighteen windows turned a green check red with
four of them. The page cannot avoid it — it builds a frame when the kernel says so and reports the
box its clamp settled on, and a process can destroy the window while both messages are still
queued. Counted as `lateGeoms` now, because a page reporting geometry for windows that never
existed WOULD be a defect.

**And the mutation harness found three weak assertions in its own probe**, as M7's did: a clause
named after the area it did not check, a mutation that crashed the probe instead of scoring it, and
three counts that moved as a consequence of one removal and had to be declared rather than excused.

### One critic, then twelve fixes, and the first one accepted a lie

M8 went build → independent attack → fix. **All twelve findings were reproduced against the code
before being acted on, and all twelve are fixed.** Four are worth reading before trusting anything
similar; constraint 225 carries them with the measurement each rests on.

| | what it was |
|---|---|
| 225 | **`win_draw` was the only handler that did not bound its byte length by `MAX_INLINE`.** It checked the length against the declared op count and nothing else, and `subarray` CLAMPS — so a caller declaring 3,000 ops had the kernel charge 2,043.875 ops, the page replay 2,043 ops of whatever the region last held, and the call return **0** |
| 225 | **The page's replay truncated a torn batch**, which made the refusal its own docstring promised unreachable from the only caller that matters |
| 225 | **A pointer coordinate is signed and the event record is not.** A capture keeps delivering moves after the pointer leaves the surface, so a negative x is the normal case — and it read back as 4,294,967,289. `pointerAt` is the one place that is undone |
| 225 | **A surfaced window stopped emitting focus events, and its keys stopped being counted.** Both belonged to the text widget the surface replaces, so a surfaced window could have satisfied a "real keystroke" clause with a key the page dispatched to itself |

The other eight: the record size written as a literal twice (which admitted a fractional op count),
the content-mode refusal counted as a dead frame's, two harness clauses that named more than they
asserted, a mutation whose name did not match its substitution, dead code the `pagekernel.mjs`
extraction left behind, a comment naming a field the record does not have, and a screenshot taken
twice.

**Two of them became checks rather than just fixes**, because a fixed bug is a check: the lying
batch is four refusals and one acceptance through `env.syscall` — the libos would never send a
lying count, so the only way to reach the guard is to make the call it protects the kernel from —
and the focus event is a clause on `paint`'s own counter.

### And it runs from the shell, which is the path a person takes

`bench/m8-surface/shell.py` opens the live desktop in a real Chrome, types `paint -w 160 -h 120` at
the prompt, and asserts a surface appeared AND that something was drawn on it: 19,200 painted
pixels, none of which the page put there. **No check did this**: they spawn programs by URL, which
is the page's supervisor path (`docs/DECISIONS.md` D18), and M6's own history is the reason to care
— a program that ran from the page was refused from the filesystem, and only running it from the
shell found that (constraint 208).

### What is not done

There is no text op, so a surface cannot draw a string: M8's vocabulary is clear, fill, stroke and
line. A hover is not sent, because one event per `pointermove` would overflow a window's 256-record
queue in about a second (constraint 223) — a program that needs hover can ask when there is one.
The surface does not follow the frame: it is the process's own choice of resolution and the page
scales it, so a program that wants to match its window asks for a new surface. And the budget only
REFUSES: M12's governor is the thing that admits and degrades, and it now has a number to do it
against.

---

## M9 — owner, modality, close-request · done · 0.5 days · ~1,900 LoC

**ACCEPT.** A dialog stays above the window that owns it; a REAL mouse click on that window is
refused by the kernel, which names the blocker; typing into the blocked window changes nothing and
the kernel says how much it ate; and the X button asks instead of acting — Esc refuses the close,
the editor is editable again, and answering destroys every owned window through M7's cascade. 32
expectations over three fresh kernels in 3.4 s. The suite is 13 checks and 494 expectations, all
green.

```
scripts/check.py                       13 checks, 494 expectations (m9: 32)
scripts/check.py --only m9 --prove-failure   32 inverted, all failed
scripts/check.py --negative no-owner-chain   m9 fail:  3 red, 29 intact
scripts/check.py --negative no-modal         m9 fail: 11 red, 21 intact
node bench/m9-modal/probe.mjs          58 host checks (the stack, the chain, the walk)
bench/m9-modal/controls.py             5 mutations, each scored on which checks move
bench/m9-modal/shell.py                `editor` typed at a REAL prompt, its X clicked
bench/m9-modal/shell.py --clean        ...and the SAME click on a clean buffer, which closes
```

### The kernel owns the stack, and that is the structural half

Modality is a rule about which window may be on top and which may receive input. Both are the
page's natural business — it has the DOM — and neither can be left there: **a page asked to raise a
window above the modal that blocks it has no way to know better, and would.** So `win_raise` (53)
is a syscall, the kernel computes the blocker by walking the owner chain, and `win-stack` carries
the WHOLE order to the page rather than a "raise this one" instruction. The page renders an order
it is handed and never decides it. Constraint 226, `docs/DECISIONS.md` D32, and SerenityOS's server
does the same thing in `Window::blocking_modal_window`.

**INPUT SUPPRESSION IS THE OTHER HALF, and without it "modal" means only "stays on top."** A key or
a pointer to a blocked window is refused and counted in `/proc/<pid>/win/<winid>`; a resize, a
focus change, a close request and a destroy notice are NOT, because a window that missed those
would be wrong about the world once the modal went away.

**Built.** `win_raise`, `WIN_SET_MODAL` with its two axes, the stack and the blocker walk in
`src/kernel/wins.mjs`, input suppression in `feed`, the page's stack renderer and blocked-flash in
`src/wm/winhost.mjs`, `/usr/bin/editor`, `www/m9.html`, and `/proc`'s `scope`, `mode` and
`suppressed` fields.

**AN OWNED WINDOW IS TWO AXES, AND THIS MILESTONE'S PLAN HAD ONE.** `modal ∈ {none, window, app,
system}` is the SCOPE; SerenityOS's `WindowMode` is the BEHAVIOUR. `MILESTONES.md`'s own ordering
correction said both were needed, and the editor is the proof: it opens a **palette** that is
`RENDER_ABOVE` and blocks nothing, and a **dialog** that is `BLOCKING`. Both are "owned by that
window" and nothing else about them is the same (constraint 227).

**AND IT WAS RUN FROM A REAL PROMPT, NOT SPAWNED BY URL.** `bench/m9-modal/shell.py` types
`editor` at the desktop's prompt, types into the window, clicks the real close box, and reads the
frames back: 3 frames become 4, the dialog sits at depth 3 over an editor at depth 1, and the editor
is still there. **`--clean` is its negative control and it is the SAME CLICK** — nothing typed, so a
clean buffer closes at once and 3 frames become 1. Without that run, "the window is still there"
would also be what a close box that does nothing looks like.

**THE MILESTONE IS A PROGRAM YOU CAN RUN.** From the live desktop at the bottom of `www/m9.html`:
`editor` opens a window you type in, with its tool palette above it. Press the X and **it does not
close** — a dialog appears, the editor is still there behind it, clicking the editor's title bar
will not raise it and the dialog flashes, and typing into the editor arrives nowhere. Esc keeps
editing; y or n closes both. `editor -a` makes the dialog APP-modal, which blocks the editor's
second window too; `winopen -n 1` opens an unrelated process's window, which a window-modal dialog
does NOT block.

### The four proofs, and what each control moved

| | Proof | |
| --- | --- | --- |
| 1 | the owner chain and the refusal | raising the editor brings its palette up with it; the dialog sits above its owner and the page renders that; a REAL click on the owner is refused, the blocker is named, and the order does not change at all; an unrelated process's window still raises |
| 2 | input suppression | typing into the blocked editor changes nothing on its screen, the kernel's `suppressed` counter moves, and nothing is left queued |
| 3 | the close is a request | the X opens a dialog and closes nothing; Esc refuses and the editor is editable again; answering destroys all three owned windows through the cascade |
| 4 | the two axes are two | an APP-modal dialog refuses a raise of a SIBLING window of the same process and suppresses its input — which a window-modal one does not |

**`--negative no-owner-chain`** raises a window without the dialogs that ride with it — `PLAN.md`
§5's own words, "the dialog must fall behind". 3 red, 29 intact: the refusal still happens, because
the modal still blocks. **`--negative no-modal`** makes nothing blocking: 11 red, 21 intact, and
what HOLDS is the whole close contract, because that half of M9 has nothing to do with modality. A
control that broke both halves could not tell them apart.

### What the controls found, and the first one was a defect

**THE BLOCKER WALK WAS WRITTEN BACKWARDS.** A blocking window blocks nobody in ITS OWN subtree;
the first version excluded the RAISING window's subtree instead, which is the same sentence read
backwards — so a save dialog, being its editor's child, could not block the editor that owns it.
**The stack order looked right the whole time**, because a dialog rides up with its owner either
way; what gave it away was typing into the blocked window and watching the characters arrive. It is
`bench/m9-modal/controls.py --only backwards-subtree` now, and it moves 17 checks in both
directions — the blocks that disappear AND the windows that become wrongly blocked.

**AND THE CONTROLS FOUND TWO PROOFS THAT COULD NOT SEE THEIR OWN SUBJECT:**

- **`--negative no-owner-chain` came out GREEN** against a check that claimed to be about the
  chain. With the modal already up, a raise of the editor is REFUSED — so removing the riders
  changed nothing. The chain is only observable when a raise is GRANTED, which is why the editor
  now has a palette and the proof raises the editor *before* the dialog exists.
- **`--negative no-modal` held a clause that asserted the order had not changed**, twice over:
  first because the clause checked only the TOP of the stack, and a `BLOCKING` dialog rides up with
  its owner either way; then because the editor was already above the stranger, so a granted raise
  produced the same order as a refused one. The clause compares the whole order now, and the proof
  buries the editor first.

**Two harness defects went with them**, both the repo's own documented traps: the probe indexed
`postsOf(t)[0]` directly and DIED on the failure it was testing for, and its failure report grew
past 64 KiB under one mutation so the pipe truncated the JSON and the control could not parse the
result it had asked for.

### What this changed in M7

**M7's close proof asserted the old contract.** It required a `WEV_DESTROYED` record to arrive as
well as the close, which was right when the PAGE destroyed the window: the program learned by
event. Under M9 the program destroys its own window and is not told — it does not need to be — so
the clause now asserts that the PROGRAM is what acts, by the ids `win_destroy` returns. The notice
is still asserted where it is still the subject: the cross-process cascade, where another process's
call takes your window down. `winopen` honours a close request now, which is what a program with
nothing to save should do.

### What is not done

Nobody may raise another process's window except on a user's click: a management interface that
could is the second, separately-gated interface `CLAUDE.md` describes for the taskbar, and M14 owns
it. `WMODE_PASSIVE` rides up exactly as `RENDER_ABOVE` does — the two differ in SerenityOS by
whether they take focus, and nothing here has focus to take yet. There is no keyboard route to a
modal (no Tab, no Escape handling in the host), so a dialog is answered by typing into it. And the
flash that marks a refused raise is one frame of a CSS class; M11's skin is where that becomes
something designed.

---

### What the critic changed, and two bugs a reader found

**M9 WENT TO AN INDEPENDENT CRITIC WITH NONE OF THE AUTHOR'S CONTEXT, and it returned nine
findings.** Every one was verified against the code before it was acted on; every one became a
check. Two were user-visible and neither had anything to do with modality:

| | |
| --- | --- |
| `appOf` read the owner chain FROM THE WRONG END | `ancestors()` is nearest-first, so an APP-modal dialog three deep froze the process at the TOP of the chain and left its own owner typable and raisable over itself. Depth-1 chains cannot tell the two readings apart, and every fixture was depth 1 (229) |
| `create` grew the stack and posted no ORDER | the kernel was right and the screen was wrong: the page assigns a `z-index` only when it renders an order, so a clicked window had one and a window created afterwards had none — and painted behind it. Click a window, then `winopen` (230) |

The other seven: `blockingFor` ran the whole table walk per pointer sample (231); a PASSIVE window
raised directly took the global stack (232); suppression covered the client area and not the frame,
so a blocked window could still be DRAGGED under its own modal (233); the ownerless-modal guard
tested `scope === 1 || scope === 2`, the enum's order copied into a second file (234); one counter
carried two different page races (235); `WMODAL_SYSTEM` needs no privilege and the escape hatch
constraint 228 promised did not exist for it (236); and `bench/m9-modal/controls.py` scored an
empty `moves` tuple as a PASS, which is how a control that broke the APP-scope rule and moved zero
checks was reported as verified (237).

**ONE FIX WAS WRONG ON THE FIRST ATTEMPT AND THE PROBE CAUGHT IT.** `anyBlocking()` started as an
epoch-invalidated cache, and it answered stale for every caller that writes `mode` directly — which
the host probe does, so twelve assertions about suppression went green against a kernel that was
suppressing nothing. A derived value is recomputed from its source. The cost that fix is about was
the subtree walk, never the mode test.

```
scripts/check.py --only m9              41 expectations (was 32)
node bench/m9-modal/probe.mjs           79 host checks (was 58)
bench/m9-modal/controls.py              8 mutations (was 5), each scored on which checks move
scripts/check.py --negative no-owner-chain   m9 fail:  3 red, 38 intact
scripts/check.py --negative no-modal         m9 fail: 15 red, 26 intact
```

**AND TWO BUGS CAME FROM A READER USING THE DESKTOP**, which 494 passing expectations had not
touched — because every check reaches the filesystem and the terminal through the page's supervisor
path, and a person reaches them by typing.

- **`ls /` PRINTED NOTHING, AND `cd /usr/..` ANSWERED ENOENT.** The mount table resolves by longest
  component prefix, so `/usr` worked without existing on the volume beneath it. One cause, two
  symptoms. The kernel creates each mountpoint as a directory before mounting over it, and the
  mount table stops being a second, invisible namespace (238). `--negative no-mountpoints` is the
  world the reader met: one red, 38 intact.
- **A SECOND TERMINAL DIED AFTER 30 SECONDS.** `term`'s ceiling bounded the whole session, and
  every page passes `--ceiling 3600000` — so the only caller left on the 30-second default was a
  human typing `term &`. It bounds IDLE time now, measured from after setup rather than from entry,
  and both edges are checked (239). `term &` is in every live page's hint block, because the
  complaint was also that nothing said it existed.

`bench/shell-reports/repro.py` is where both are driven at a real prompt, and it is the file to
extend the next time a milestone is reported done and a reader finds something in five minutes.

---

## M10 — a typed clipboard and drag-and-drop · done · 0.5 days · ~3,400 LoC

**ACCEPT.** `clip copy /usr/share/logo.rgba` at a real prompt, `imgview &`, press `v` — and the
logo is on the canvas, drawn one `DL_FILL_RECT` per pixel from bytes the kernel carried. `files &`
beside it, and a REAL MOUSE drags a file row from one process's window into another's: the title
reads "dragging logo.rgba", the kernel names the target, the page draws the highlight, and the
receiver reports a 16x16 bitmap and paints it. Drag `readme.txt` instead and it refuses BY NAME
rather than drawing a filename as a picture. 37 expectations over five fresh kernels in 5.3 s. The
suite is 14 checks and 542 expectations, all green.

```
scripts/check.py                       14 checks, 542 expectations (m10: 37)
scripts/check.py --only m10 --prove-failure   37 inverted, all failed
scripts/check.py --negative text-only  m10 fail: 17 red, 20 intact
scripts/check.py --negative no-drop    m10 fail:  7 red, 30 intact
node bench/m10-data/probe.mjs          164 host checks (the lifetimes, the refusals, the edges)
bench/m10-data/controls.py             11 mutations, each scored on which checks move
bench/m10-data/shell.py                `files &` and `imgview &` at a REAL prompt, a REAL drag
bench/m10-data/shell.py --row 2        ...and the SAME gesture with a text file, which is refused
bench/m10-data/shell.py --clip         `clip copy` then `v`, which is the route a terminal has
bench/m7-win/firefox.py --page m10     all four proofs in a second engine
```

### The defect was in the ABI, not in the feature list

`docs/designs/REVIEW-FINDINGS.md` §2 asked for drag-and-drop, and the line that actually decided
this milestone's shape was about the clipboard: `clipboard_write(bytes)` "leaves a receiver
structurally unable to distinguish a pasted PNG from pasted UTF-8". That is a defect in a published
call, not a missing feature — so the two untyped `clipboard_*` calls are **DELETED** and five typed
`dataobj_*` calls replace them (constraint 240). The ABI is 71 calls now and says so.

**THE CLIPBOARD AND A DRAG ARE ONE OBJECT PUBLISHED TO TWO PLACES**, which is why `offer` and `open`
are two calls rather than four: they differ by an argument, and one knob controls one behaviour.

**AND THE PAYLOAD IS KERNEL-OWNED, which is what makes either gesture work at all.** A clipboard
whose bytes lived in the copying process is empty the moment that process exits; the review's own
requirement is that a drag survive its source "entering DYING mid-drag". So an object is refcounted
kernel-side and a process holds an **fd** — `F_DATA` — which means `close(2)`, `dup`, spawn
inheritance and reap teardown already release it and a process still holds only integers
(constraints 15, 241). `read(2)` and `write(2)` on one are -EINVAL, which is the deleted call's
defect stated as code.

**Built.** `src/kernel/dataobj.mjs` (the objects, the clipboard slot, the drag session, the budget),
five handlers in `src/kernel/calls.mjs`, the `F_DATA` row in `src/kernel/files.mjs`, the format
table and codecs in `src/abi.mjs`, `/proc/dataobj`, `env.data` in the libos, the page's half of the
gesture in `src/wm/winhost.mjs`, `Surface.clientAt`, `/usr/bin/clip`, `/usr/bin/files`,
`/usr/bin/imgview`, the first three data files in `/usr/share`, and `www/m10.html`.

### The four proofs, and what each control moved

| | Proof | |
| --- | --- | --- |
| 1 | the clipboard carries an IMAGE across processes | `clip` publishes a path list AND a bitmap, is KILLED with End Process, and a third process pastes and draws it — the logo's amber corner pixel beside its blue neighbour, read back out of the canvas |
| 2 | a REAL MOUSE drags a row between two processes' windows | one session, one enter, one drop; the bytes arrive under the IMAGE format, the receiver draws them, the source is told the effect, and the payload is released when the receiver closes its fd |
| 3 | a text-only object offered to an image view is refused BY NAME | -ENOTSUP, naming what the object did offer, and NOTHING is drawn as an image |
| 4 | the payload is accounted and the page cannot forge a drop | a PNG is carried without being decoded (its IHDR is read back), the budget holds while anything references it, and two `WEV_DROP` records fed through the page's own route are refused and counted |

**`--negative text-only`** makes every object offer TEXT alone — `PLAN.md` §5's own words, "offer
only the text format; the image paste must fail cleanly, not silently paste a path". 16 red, 21
intact: **both gestures still run end to end** — the clipboard publishes, a program reads it out of
`/proc/dataobj`, the real mouse opens one session, the target is entered once, the drop is delivered
and the source is told the effect — and the whole REFUSAL proof holds, because a clean ENOTSUP is
exactly what that world should produce. **`--negative no-drop`** delivers no drop: 7 red, 30 intact,
and what holds is the entire clipboard half. A control that broke both gestures could not say which
one it removed.

### What the controls found, and the first one broke the world

**THE FIRST `text-only` RUN TURNED 21 OF 25 CLAUSES RED, and that was a defect in two programs
rather than a control working.** `clip` and `files` treated a refused format as fatal, so under
text-only `clip` published nothing and `files` never started a drag: the clipboard was empty, the
gesture never ran, and the control was satisfied by a world with no clipboard in it. A control
satisfied by that verifies nothing about TYPES.

Both programs **write what the kernel GRANTED, not what they asked for** now — `dataobj_create`
returns the offer it settled on and it may be narrower — and they never SUBSTITUTE: writing the path
as TEXT because TEXT is what was granted is precisely the failure being prevented (constraint 247).

**AND IT FOUND A CLAUSE THAT COULD NOT SEE ITS OWN SUBJECT.** "the paste drew the image" asserted
only that the surface's op count had moved — which an image view drawing its own REFUSAL satisfies,
measured: five ops of pink band under the control, clause green. It asserts the receiver's own
report of the format now. A second one, "and it refuses to draw what it cannot decode", HELD under
the control because no PNG arrived at all; it asserts a PNG that arrived and was not drawn.

### The arithmetic the browser cannot reach, and the nine mutations over it

Everything that can go wrong here is a COUNT: a reference taken twice leaks the payload for the
life of the kernel, one released twice frees an object another process is reading, and a drop
retained for an event that was never queued holds the budget until its window dies. None of that is
visible on a screen. `bench/m10-data/probe.mjs` is 164 checks under plain node and
`bench/m10-data/controls.py` is eleven mutations scored on which of them move — every one a plausible
implementation:

| | |
| --- | --- |
| `leak-on-lost-drop` | retain the payload before looking at whether the target queued the record — the obvious order, and the one that charges the budget for a collection that can never happen (constraint 245) |
| `repeatable-drop` | leave a collected drop in the pending map, so one open hands out a reference per call |
| `unsealed-publish` | publishing does not seal, so a source rewrites bytes two processes are reading |
| `no-gesture-gate` | a drag with no button down, which then holds the one session until the idle bound fires |
| `drag-over-per-sample` | an event per motion sample, which laps a 256-record queue in about a second and drops the DROP |
| `session-age-bound` | bound the gesture's AGE rather than its idle time — `term`'s own bug (constraint 239) |
| `blocked-is-a-target` | a window behind a modal may be dropped on |
| `offer-not-narrowed` | store the offer as asked, so a bit nobody defines reaches a target |
| `one-budget-for-two-ceilings` | -ENOMEM for the object's own ceiling as well as the system's |

**ONE MUTATION KILLED THE PROBE, which is the trap this repo has walked into twice.**
`session-age-bound` cancels the session on the first tick, and the probe read `report().drag.idleMs`
directly — so it died on the failure it was testing for and reported nothing. A safe accessor, the
same fix m9's probe needed.

**AND THE PROBE CAUGHT A REAL BUG BEFORE ANY BROWSER RAN: `DataMgr` had TWO METHODS NAMED `get`.**
The table lookup and the payload reader, in one class body — the later one silently replaces the
first in JavaScript, so the lookup simply disappeared and the first symptom was a TypeError inside a
check about something else. The payload reader is `fetch` now, and the note is in the file.

### It runs from a prompt, which is the path a reader takes

`bench/m10-data/shell.py` types `files &` and `imgview &` at a REAL prompt and drags between them
with a REAL mouse, and reads the receiver's canvas back. **`--row 2` is its negative control and it
is the SAME GESTURE** — the third row is `readme.txt`, so the image view must refuse it and draw
nothing. **`--clip` is the route a terminal has**, since a text window cannot be a drag source: only
a surface delivers pointer events to a process (constraint 248).

That file exists because the two bugs a reader found in five minutes after M9 was reported done were
both on this path and not on the page's supervisor path (constraints 238, 239). It is the discipline
applied before the report rather than after it.

### What the critic changed, and the worst of it was a LEAVE

**M10 WENT TO AN INDEPENDENT CRITIC WITH NONE OF THE AUTHOR'S CONTEXT, and it returned six
findings.** Every one was verified against the code before it was acted on; every one became a
check. Two were user-visible:

| | |
| --- | --- |
| a window entered and then BLOCKED never got its `WEV_DRAG_LEAVE` | `dragAt` resolved the window it was leaving through the same filter that decides whether a window may be a TARGET. Its hover frame then stays on screen for the rest of its life and its enter/leave counts never balance. M9's rule read correctly: an ENTER is input and a modal refuses it, a LEAVE RETRACTS something already delivered (249) |
| `/usr/share/logo.png` was SPAWNABLE | every row of the provider mount was mode 0o555, and its own comment claimed the execute check would "fail on a data file". Until M10 every row was a program, so the claim could not be observed; the first three data files falsified it. Per-row modes now, and the shell answers EACCES (250) |

**AND READING THE FIRST ONE FOUND A SECOND INSTANCE OF IT.** A session that ended without
delivering a drop — an idle cancellation, or a drop whose event could not queue — also left its
target believing the pointer was still over it. Both are mutations now
(`--only leave-through-targetof`, `--only no-leave-on-end`), and the eleven mutations in this
milestone are nine plus those two.

The other four: a data-object fd reported itself ALWAYS READY to `poll`, through the arm meant for
a regular file, so a program holding a clipboard fd beside its window fd spun instead of parking
(251); the libos's chunking loop left a TRUNCATED payload when the kernel refused mid-write, which
is the one place `src/abi.mjs`'s "a refusal and not a short count" could be broken (252); two
refusal paths in `imgview` returned before appending their row, so a real failure arrived as the
PREVIOUS paste's evidence (253); and "a program reads the clipboard out of /proc/dataobj" grepped a
label that is printed even for an EMPTY clipboard — so it passed in a world with nothing on the
clipboard, and sat in `--negative text-only`'s HELD list while doing it (254).

**THAT LAST ONE IS THE SECOND MIS-COUPLED CLAUSE THIS MILESTONE SHIPPED**, after "the paste drew
the image" was satisfied by a window drawing its own refusal. Both were assertions over a SYMPTOM
that a working world and a broken one produce alike, and in both cases the control was the thing
that could have caught it — one did, one did not.

### What is not done

**A DROP TARGET CANNOT NEGOTIATE.** Windows' `IDropTarget` answers a drop effect — "I would take a
copy but not a move" — and there is nothing here with two answers yet, so the effect reported to a
source is the source's own preference order, COPY before MOVE. **There is no `DRAG_OVER`** and the
reason is arithmetic rather than scope (constraint 243); a target that needs continuous feedback can
have it when a program needs it. **Nothing decodes PNG**, so an image view reads its IHDR and
reports the size rather than drawing it; the picture a reader sees comes from `DOBJ_BITMAP`, which
is the one image format fill-rects can draw. **There is no bridge to the HOST clipboard** — the
browser's own clipboard is gesture-gated and asynchronous, and this one is a kernel slot. **The
format table is closed**, which the review that asked for this asked to be registerable; the offer
is a bitmask in one register because a target must decide mid-gesture, and that is recorded as the
departure it is. **And a file manager cannot MOVE a file yet**: `files` offers COPY only, so nothing
exercises the effect a `DOBJ_EFFECT_MOVE` source would have to act on.

---

## M11 — Aero glass, frame-only · done · 0.5 days · ~2,600 LoC

`src/wm/aero.mjs` is every number Windows 7's glass is made of, once, plus the stylesheet derived
from them. `src/wm/window.mjs` builds the frame as **four separately filtered strips** and a client
area. `scripts/png.py` is a stdlib PNG reader, because the question "did it blur" is only answerable
from a screenshot. `www/m11.html` is six proofs and then a live Aero desktop.

### The experiment came first, and it corrected a decision's headline number

`bench/m11-glass/probe.py` ran before any of the skin was written, for M8's reason: the thing about
to be built rested on a figure nobody had measured.

**`backdrop-filter` filters the element's BORDER BOX.** So "frame-only glass" is only frame-only if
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
`docs/designs/REVIEW-FINDINGS.md` §3, which raised this against a sibling design, lands on this one
too. The four-strip geometry is what was built, and `aero.ringArea` is the one definition of its
area, which **M12's admission controller must call rather than restate** (constraint 49).

**It also answered whether the suite can ask the question at all.** `scripts/check.py` drives
`--headless=new` with `--disable-gpu` and SwiftShader, and gap-04's whole Aero budget was measured
in a *headed* window at 120 Hz. The blur reaches the compositor in both: concentration 0.078
headless against 0.077 headed, with the bare seam at 1.000 in each. So the pixel proof lives in the
suite. A frame-rate figure still cannot — that is M12's problem and is recorded below.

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

The threshold is 0.35, in the empty middle with a factor of four either side.

### And the control `PLAN.md` named is the wrong one — which is the second correction

§5's negative control is "set `backdrop-filter: none`; the gradient assertion must fail".
`docs/designs/REVIEW-FINDINGS.md` §8 had already measured why that is the weaker cut: removing the
property also removes the isolated group the `plus-lighter` layers blend into, so it moves the
sampled pixel by (31,46,71) for a reason that has **nothing to do with blurring**.

`--negative no-blur` is the strict one: the isolation, the brightness, the additive layers and the
active/inactive brightness pair all stay, and only the standard deviation goes to zero. Both are
registered, because the comparison is the finding — `none` moves seven labels, `blur(0px)` moves
one.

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

### What the controls found, and the worst of it was my own highlight

**`--negative flat-desk` found a defect in this check.** The SPREAD clause **held** over a flat
desktop, where with nothing to blur there is no ramp to find. The cause is `.aero-light`, the
viewport-anchored specular highlight: it is a `background-attachment: fixed` gradient, so it varies
horizontally across the sample band **on its own**, and that variation reads as a spread transition
with no backdrop involved. The highlight was satisfying the blur assertion.

The SPAN clause is what fired, so the harness was honest — but only because two clauses were written
where one looked sufficient. That is the whole case for the control: `--prove-failure` could never
have found it, because an assertion over a constant still inverts and still fires.

### And a second engine found two more, which is now three milestones in a row

`bench/m7-win/firefox.py --page m11`. CLAUDE.md says to do this before reporting a milestone done
because the Chrome-only suite has already cost M4a and M6; it cost M11 as well.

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
px *below* the glyph box — past the caption's own bottom edge — and carries the glyphs' horizontal
structure with it. **The region below the text is inside the text**, and `textRect` is only the
glyph box, so a rule that treated it as the text's footprint would place the band there. The band
goes above the glyphs, and falls back below only when the upper gap cannot hold two rows.

**Proof 6 cannot be taken in headless Firefox, and now says so rather than just failing.**
`:focus-within` matches nothing in a document that has no focus, so both windows read inactive and
the pair cannot be compared. The clause still fails — a proof that cannot reach its subject must —
but it carries `documentHasFocus` so a reader is told which of the two happened. The suite drives
Chrome with focus emulation on and takes the measurement.

**Three more, each a real bug in work already written.** The Aero sheet never set
`position: absolute` on `.window` — `window.mjs` writes `left`/`top`/`width`/`height` inline and
never `position` — so the four strips resolved their own `bottom: 0` against the DESKTOP and the
ring measured 41,100 CSS px² against a formula of 26,780, with every window stacked at the top left.
The blur band, sampled at the caption's vertical middle, **crossed the title's glyphs**, whose edges
are hard steps: 0.74 against 0.078 for the same glass clear of them, which would have put the
threshold on the wrong side of the answer. And the page's log `<pre>` grew as the proofs ran, moving
the desktop down **between the moment every device rect was published and the moment the driver
photographed it** — so the driver sampled bands that were no longer there, and still produced
numbers.

### The defect a screenshot found, which no check could

**End Process was offered on every healthy window the moment the skin existed.** `.title-box`
carries `display: grid`, and an *author* `display` declaration beats the UA stylesheet's
`[hidden] { display: none }` — so M7's not-responding escape hatch was permanently visible, and a
wedged process was indistinguishable from an idle one.

**M7's own check could not see it.** `src/wm/window.mjs` sets the attribute correctly and M7
asserts on exactly that; M7's page is unskinned, so it asserts on a frame this rule never touched.
Found by looking at `bench/m11-glass/shell.py`'s screenshot of the real desktop. The m11 check reads
the *computed* style now, because the attribute was never the thing that was wrong.

### What the critic changed, and two of its eleven were fatal

**`src/wm/aero.mjs` did not parse, twice.** The stylesheet is a template literal, so a backtick in
one of its comments ends it — and the comment explaining the `[hidden]` fix above was written with
backticks around `hidden`. Nothing that imports the file loads, so the m11 check came out BROKEN
rather than failing, which is the harness behaving correctly. Every reference inside that literal
uses single quotes now, and the function says why.

**`DEVICE_SCALE` does not exist**, so `dpr = b.get("dpr") or DEVICE_SCALE` raised `NameError`
instead of falling back — reachable on any run where the page reports `done` with no blur evidence,
which `?live=1` does by construction. It is `VIEWPORT_SCALE`.

**`concentration` could come back negative, which satisfied the gate unconditionally.**
`max(jumps)` is signed, so a band whose luminance *falls* left-to-right produced a negative largest
jump and a negative concentration — and `concentration <= 0.35` passes for every negative number.
The discriminator stopped discriminating for half of all possible runs. It is `max(abs(j))`.

**The contrast figure was labelled WCAG and was not WCAG.** It fed gamma-encoded luma straight into
`(L1+0.05)/(L2+0.05)`, which is consistently generous: a glyph/halo pair at luma (128, 0) reads
11.0:1 that way and 5.3:1 correctly, and (255, 128) reads 2.6:1 against 1.8:1. Both straddle the 4.5
threshold, so the clause could have reported AA for a caption that does not meet AA. The channels
are linearized now, with the weight-then-linearize approximation named where it is made.

**And fixing it sharpened a control.** `--negative no-halo` used to move both legibility clauses;
with the correct arithmetic it moves only the WHITE side. White glyphs over the dark half of the
seam have real contrast on their own (6.0:1); over the bright half they have none (1.3:1). That
asymmetry *is* the argument for the glow, and the control now demonstrates the claim its label
makes rather than a stronger one.

**The inert-button clause could not fail.** `HTMLElement.click()` returns early for a disabled form
control, so `btn.click()` dispatched nothing and "the box did not move" was true however the buttons
behaved. It is a REAL mouse drag from each button's centre now — the gesture that can actually move
a window, and the one that tests whether the press falls through to the caption. Shown capable of
failing: with `pointer-events: none` on `.title-box` the drag from minimize moved the window from
`60,60` to `100,84`, exactly the drag vector.

**Four smaller ones, all real:** `proofFocus` dereferenced `second.id` before its own length guard,
so an empty window table arrived as a stack trace instead of the proof's evidence; a band that fitted
in neither caption gap fell through and could be placed inside the opaque client area while
`bandIsTextFree` still reported true, because the client area has no glyphs in it; `--negative
flat-desk`'s prose claimed the contrast collapses, which the measured tuple says it does not; and
`drive.py` could not reproduce the one control credited with finding a defect in the check.

### What is not done

**MINIMIZE AND MAXIMIZE DO NOTHING, and they say so.** They are drawn and `disabled`, which is
Windows 7's own rule for an inapplicable caption command: there is nothing to minimize INTO until
M14's taskbar, no snap state to maximize TO until M14's Aero Snap, and the window ABI carries no
state property at all — `WIN_SET_TITLE`, `WIN_SET_BOX`, `WIN_SET_MODAL` and nothing else. A check
clicks both and asserts the box did not move.

**THE AFTERGLOW IS FLAT.** Aero's second term is `luminance709(blurredRGB) * afterglowRGB`, and no
CSS layer can read the blurred backdrop's luminance: `backdrop-filter` yields one filtered copy and
a `plus-lighter` sibling sees a colour, never the pixels beneath it. So the afterglow and
colorization terms are summed into one additive constant — exact under that approximation, because
Windows 7 uses the same Sky colour for both. What is lost: glass over a bright backdrop should
afterglow more than glass over a dark one, and it does not. `src/wm/aero.mjs`'s `ADDITIVE_ALPHA`
carries the derivation.

**THE HIGHLIGHT IS PARALLAX 0.0, NOT 0.1.** Aero's streak is a monitor-space bitmap that moves 10%
of the window's own motion; `background-attachment: fixed` is fully monitor-anchored. Closing the
gap needs a style write per drag frame, which is not worth 10% of a highlight.

**FOUR FILTER PASSES PER WINDOW, UNMEASURED AT SCALE.** The ring's area saving costs four offscreen
buffers and four filter passes per window instead of one. gap-04 measured *area* as the predictor
and layer count as free up to 60 layers; four strips at 52 windows is 208, past anything measured.
**M12 owns this**, and it is the first thing its gate should look at — the governor's own arithmetic
is a sum over `aero.ringArea`, so a per-layer cost it does not model would be invisible to it.

**NO FRAME-RATE FIGURE IS TAKEN HERE.** The suite is headless on SwiftShader, where a frame time is
a number about the software rasteriser wearing the name of a number about Aero.
`bench/m11-glass/probe.py --headed` exists for that reason and M12's gate must use it.

**NO TASKBAR, NO START ORB, NO SNAP, AND NO ICONS.** All M14, and the icon and font redraw is its
own line. Segoe UI is referenced and never served (constraint 37); Selawik is named for the same
reason. **Constraint 37 requires every layout to be measured against both, and that cannot be done
here** — Segoe UI cannot legally be obtained for the comparison — so nothing in the skin depends on
a glyph advance: the caption truncates, the buttons are fixed boxes, and the terminal cell is still
measured from a real rendered glyph.

**THE RESKIN IS ONE PAGE DEEP.** `www/m11.html` installs the skin; the eight older `www/*.html`
pages keep their structural stylesheets, which is deliberate — their checks drive an *unskinned*
frame, and the strips are out of flow and zero-sized without the Aero sheet, so M7–M10 run
unchanged. `desktop.mjs`, `dialogs.mjs`, `widgets.mjs` and `contextmenu.mjs`, which `PLAN.md` §5
lists as part of this reskin, **do not exist in this repository** — they are webxp files, and there
is nothing here yet for them to be a skin of.

---

## M12 — the blur governor · done · 0.5 days · ~1,900 LoC

An admission controller over total blurred area, in `src/kernel/wins.mjs`: it runs on every event
that can change the area — a window opening, the page reporting a box after a clamp or a resize, a
window being destroyed — and when the total crosses the budget it takes glass from the **bottom of
the stack** upward. `src/abi.mjs` gained the chrome metrics and the area function, because the
moment the kernel accounts a border box the ring's geometry stops being the skin's private
business. `www/m12.html` is four proofs and a live desktop; `bench/m12-governor/` is the sweep and
the host probe.

### The gate the plan specifies cannot fire, and that is the finding

`PLAN.md` §5 and constraint 49 both size M12's kill gate at **"52 glass terminals at 640×440
(53.7 M device px)"**. That is *box* accounting — one filtered node per window. M11 shipped the
ring, four filtered strips summing to 27,260 CSS px² per window, so:

| | per window, dpr 2 | 52 windows | windows to the 45 M budget |
| --- | --- | --- | --- |
| one glass node (what the gate assumed) | 1,126,400 device px | 58.6 M — **over** | 40 |
| four strips (what M11 shipped) | 109,040 device px | 5.7 M — **10% of it** | **413** |

Reaching the budget needs 413 windows of 640×440 against `WIN_CAP` 32 per process. **A gate that
needs 413 windows cannot fail** — which is the exact defect constraint 49 was itself corrected for
once already (`docs/DECISIONS.md` §Corrections: the 4× dpr error that made the Aero gate
structurally green). Twice is a pattern, and the pattern is sizing a gate from an arithmetic rather
than from a run.

So the finding is **asserted rather than written down**: proof 1's last clause is that at the
shipped budget this desktop is entirely glass, and the degrade branch is driven at a budget the
page *measured* off the windows on screen.

### What the sweep answered, and it answers M11's owed question

`bench/m12-governor/probe.py` separates two axes gap-04 varied together. At a **fixed** 5.7 M
device px of filtered area, changing only how many filtered boxes it is spread across:

| filtered boxes | fps |
| --- | --- |
| 52 | 29.3 |
| 104 | 30.0 |
| 208 | 28.0 |
| 832 | 13.8 |
| 1664 | 8.4 |

**Pass count is free to ~208 and costs beyond ~800.** M11 recorded "four strips at 52 windows is
208 passes, past anything measured" as owed; it is measured now, and four strips per window costs
nothing at any window count the caps allow. gap-04's "the predictor is area, not layer count" holds
with its range extended.

The harness validates against gap-04 twice: the box geometry walls where gap-04 said it does, and
the 20 ms main-thread stall control reads **49.2 fps against gap-04's 49.3**.

### And no frame-rate gate is obtainable in this environment

`PLAN.md` asks M12 to "assert that frame rate holds ≥ 110 fps". It cannot be measured here, and the
honest thing is to say so rather than print a number:

- **Headless** pins to **60.0 fps** on SwiftShader with `--disable-gpu`. gap-04's whole Aero budget
  was taken at 120 Hz on a real GPU, and constraint 36 itself notes a 60 Hz panel has twice the
  per-frame budget. A frame time from here is a number about a software rasteriser wearing the name
  of a number about Aero.
- **Headed through CDP** is throttled to **8.9 fps** — Chrome will not paint a window it believes
  occluded, and `Page.bringToFront` hangs on a window nothing can focus. The flags that keep a
  background window live get frames but not representative ones.

`bench/m12-governor/probe.py --headed` is where that question lives, and it **refuses to draw a
conclusion** rather than printing one: every row is labelled with its engine, and the verdict says
"no row here is a number about Aero" unless it ran headed. The frame-rate half of M12's gate is
recorded as unmeasurable with its reason, and the measurable half — the accounting, the order, both
edges, and whether the blur actually went — is what the suite gates on.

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

**A window's backdrop is the window beneath it.** `winopen` cascades, so each caption sits over the
*opaque client area* of the window below — and a `backdrop-filter` filters what is behind the
element. Both sampled bands came back uniform (span 0.86 luma) because they were reading white
plastic, and the proof failed for a reason that had nothing to do with the governor. The fix is
staging: two windows only, stacked vertically rather than cascaded, both straddling one seam, with
bare desktop behind each caption and the budget armed at one window's cost so the bottom is flat and
the top is glass — by construction rather than by luck. The move is the arrow-key gesture's own
route, so the kernel learns the geometry exactly as it would from a user.

**And the reference band was sampling the wrong element.** "20 device px above the desk's bottom
edge" landed below the seam, on the Aero desktop's own gradient, which is uniform — so the
"the seam is real" clause failed at span 0.0 while the seam was perfectly fine. It is found by
`elementFromPoint` now: the page asks the browser what is actually there.

### What a second engine found, which is now four milestones running

`bench/m7-win/firefox.py --page m12`. **413 is a dpr-2 constant**, and headless Firefox renders at
dpr 1 where the same geometry needs 1,651 windows — so an assertion on 413 failed on an engine whose
governor was fine. The same class of defect M11 shipped and the same lesson: a figure derived from a
measured ratio survives a second engine, a constant does not. The claim is now a floor — more
windows than `PROC_CAP` allows one each, so no desktop gets there — and the exact dpr-2 figure is
asserted in `bench/m12-governor/probe.mjs`, where the ratio is fixed.

### The defect typing it found, which no check could

**The live desktop's governor never fired.** `bootHost` stopped setting the budget when the proofs
moved to arming one they measure, and nothing re-armed it in `live()` — so the desktop ran at the
shipped 45 M budget, 413 windows away, while the page's own log told the reader to type
`winopen -n 4` and watch the bottom windows lose their glass. They did not.

No check could have caught it: the proofs arm their own budget and pass, and the live path has no
assertions. What caught it was typing the command. `bench/m12-governor/shell.py` is that run, and it
then found a second one — the budget was armed at "four terminals' worth", a terminal is 560×360
and `winopen` asks for 420×260, so four of the smaller windows fitted a four-terminal budget and
five windows still showed no degrade. It is armed relative to what is on screen now.

### What the critic changed, and one of eleven was the governor's own accounting

**The accounting made the input respond to the action.** `governBlur` summed the ring area of the
windows that still had glass, so flattening one lowered the total, which re-admitted it, which
raised the total again. That is a genuine feedback loop, and it had two faces:

- **It was not idempotent.** Re-running it over an unchanged desktop could change the flat set.
- **And it had a stuck state.** Gating re-admission on a restore edge below the budget means a
  single window whose own cost exceeds that edge can never recover its glass, because `0 + c` is
  always more than `0.8 × c`. Hit twice — three captions staying flat after four windows closed,
  then both staged windows flat because neither fitted under the lower edge.

The fix is to sum the **all-glass** cost, which no action changes. The keep-set became a pure
function of (stack, costs, budget), the governor settles in one pass, and **the hysteresis stopped
being load-bearing** — with an action-independent input the band between the two edges cannot change
which windows are flat. Recorded as constraint 269, because the general form is worth having: the
loop was the defect, not the absence of damping.

**So `--negative no-hysteresis` was replaced.** Against the corrected accounting it broke nothing at
all, and a control that cannot fail is worse than no control. `--negative stale-costs` restores the
loop instead and is the defect that is really there: the degrade counter climbs over a desktop
nobody touched.

**A RAISE NEVER RE-ADMITTED.** The governor ran on create, on the geometry report and on destroy —
every event that changes the area, which is what constraint 49 asks for — and not on a raise, which
changes only the order. A window clicked to the front stayed flat while one now beneath it kept its
glass, which is `--negative top-first`'s own outcome reachable with no control on. Recomputing the
keep-set from the top of the stack fixes it structurally; the old version walked its own previous
flags and could not express a swap. Constraint 270.

**And proof 3's "it settles" clause never re-ran the governor.** It nudged a window with
`Win.moveBy`, which writes the box and calls `apply()` — but the *kernel* learns a box from
`WinHost.#report`, wired to `pointerup` on the frame and `keyup` on the title bar. No `win-geom`
was posted, `governBlur` was never called, and the clause asserted that a function nobody ran had
changed nothing. It dispatches the keyup now, and asserts the page's own geometry counter moved, so
a run where the keystrokes reach nothing fails instead of passing.

**Seven smaller ones, all real:** `DEVICE_SCALE` again, this time as `noBlurFlat` reading `all()`
over an empty generator — so a sweep whose blur-off rows both timed out reported the control as
holding with no frame measured; `stallFired` using `or 999`, so a measured 0.0 fps read as "did not
fire", which is the one result that row most wants to report; `win-dpr` missing from the pre-boot
guard, where it would panic the kernel instead of being told what it did wrong; a `bornFlat` toggle
that could only ever be a no-op, since winids are monotonic and `win-create` precedes the
`win-blur` that follows it; a flat window losing the active/inactive cue entirely, because
`is-flat` replaced both the strip brightness and the sheen that carried it; an accounting tolerance
that scaled with the window count, so one window's cost could be wrong by 48 device px once six
were open; and a citation of `--negative blur-tiny`, which does not exist.

### What is not done

**THE GOVERNOR DOES NOT FIRE IN NORMAL USE**, and that is a property of M11's geometry rather than
of this threshold. A realistic ten-window desktop is 1.09 M device px — 2% of the budget. The
admission controller is correct, armed, and demonstrably working when driven to its branch; it is
also, on the shipped geometry, a cap for a case nobody reaches. The same is true of
`SURFACE_BUDGET_PX`, which is why that is the shape it was built in.

**MINIMIZE, SNAP AND PEEK ARE NOT AMONG THE EVENTS IT SEES**, because they do not exist yet.
Constraint 49 lists "open, maximize, snap, restore, un-minimize, peek"; in this codebase every one
of those is either a create, a destroy, or the page reporting a box, and the governor hangs off all
three. M14 adds the gestures, and they arrive as box reports — but **nothing has yet driven a
minimize through it**, so the claim that the list is covered rests on the shape of the ABI rather
than on a run.

**THE PASS-COUNT CEILING IS NOT GOVERNED.** The sweep found filtered boxes free to ~208 and costly
beyond ~800, and nothing accounts them: 200 windows would be 800 passes. It is unreachable for the
same reason the area budget is, and it is recorded here rather than guarded.

**THE BUDGET IS ONE MACHINE'S.** 45 M off / 36 M on derive from gap-04's 58–63 M wall, measured on
one 120 Hz panel at dpr 2 with one GPU. An integrated GPU has far less and a 60 Hz panel twice the
per-frame budget. Nothing adapts the budget to the machine, and doing so would need the frame-rate
measurement this environment cannot take.

---

## M13 — the geometry harness · done · 0.5 days · 780 lines of page and protocol

The only proof M7–M12 have that the numbers they trade are about the window a reader can touch.
`www/m13.html` is seven proofs over the clamp, the gestures, the kernel's record, the glass ring,
the stack, a desktop that changes size and the minimum size; `scripts/check.py`'s `check_m13` reads
them and drives every gesture with a real pointer and real keys.

### The page asks and the check performs, which is a protocol rather than a convention

A page cannot drive its own pointer. A synthesised `PointerEvent` carries `isTrusted === false`,
and `setPointerCapture` refuses a pointerId no live pointer owns (constraint 175) — so a window
manager driven by the page under test is a window manager nobody has moved. `gestureAsker`
(`www/pagekernel.mjs`) publishes the gesture a page needs at coordinates it measures off its own
rects and blocks until something performs it; `drive_gestures` (`scripts/check.py`) is the other
half and uses `Input.dispatchMouseEvent`. **A human reading the page performs the same asks by
hand**, which is what the bench shells have always done. One definition of the handshake, because
two sides agreeing about it by hand is how a page comes to wait for a gesture nobody is sending.

### The three edges of the clamp are three different gestures, and that is arithmetic

The right and bottom bounds sit INSIDE the desktop, so a pointer can overshoot them without leaving
the viewport. The top bound is reachable the same way. **The left bound is not**: it is
`MIN_VISIBLE - w`, which for a 420 px window is 348 px of window off the left edge, and a pointer
would have to travel to a negative client coordinate. The keyboard route — `#barKey`, `moveBy`,
`apply`, the host's `keyup` report — reaches it with real trusted keys, which is why
`src/wm/window.mjs` gives every gesture a keyboard spelling.

### What M13 found in the product, which is what a harness is for

**A desktop that changed size re-clamped nothing.** `Win.apply` clamps against the desktop's
CURRENT rect, so the clamp was correct at every gesture and stale at every resize: a desktop that
shrank left frames hanging outside it with their captions out of reach, and the kernel was never
told the boxes had stopped being true. `WinHost.relayout` and a `ResizeObserver` are M13's own
addition; `--negative no-relayout` is the world without them. M14 needed the same callback
immediately, for something that is not a resize at all — the taskbar takes a strip off the bottom,
so the WORK AREA changes when the shell appears.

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

### A control found a clause that could not fail, and that is the run worth keeping

`--negative stale-geom` came out **green** the first time: proof 3 read the kernel's box against the
page's `placed`, and with every window inside the desktop `box` and `placed` hold the same numbers
— so a host reporting the REQUESTED box reported an identical number and the clause about exactly
that could not move. The fixture is now asked for a position far outside the desktop and
`fixtureIsClamped` is part of the clause, so a future desktop large enough to hold that request
fails the proof instead of passing it vacuously. **Inversion could not have found this**: the
clause inverted and fired, because it was an assertion over two copies of one number.

---

## M14 — Aero Snap, the Superbar, jump lists, the tray and the desktop · done · 1 day · 3,870 lines of shell, page and bench

The last row of the window half, and the one a reader sees: `src/wm/taskbar.mjs` is the Superbar,
its thumbnails, its jump lists, the start menu and the tray; `git show 21ccf39:bench/m25-grid/iconview.mjs` is the icon view
and every mouse action on it; `src/wm/icons.mjs` is eleven redrawn icons; `src/bin/desktop.mjs` is
the process behind the desktop and the menu. The ABI gained a show state, a role and an item list.

A further 3,400 lines are SHARED between the two milestones and are counted in neither: the ABI's
new integers and codec, the kernel's state machine, the frame's snap and grips, the host's work
area and the checks for all of it. The split is where the files are rather than where the work was.

### Where the shell lives, and why that is a conclusion rather than a shortcut

`docs/research/09-hobbyist-os-actions.md` §4 records that a taskbar needs cross-process window
enumeration no ordinary client may have, and that SerenityOS answers it with a SECOND, separately
gated management endpoint. **This project needs no such endpoint, and the reason is specific to its
architecture**: the page already holds every window's frame — `win-create` built it, `win-stack`
ordered it, `win-title` named it — so a taskbar rendered by the page reads facts the page was
already told and adds no capability to anything. A taskbar as a PROCESS would need the endpoint.

And a process could not draw one anyway, which is the arithmetic half of the same decision: the
display list has no text op and no image op (`src/abi.mjs` `DL_*`), and a `WEV_POINTER` is only
delivered while a button is down — so a process-drawn Superbar could have neither labels nor hover,
and a rubber band is not expressible as a stream of filled rectangles. Recorded as **D39** and
constraint 275.

**What keeps it honest is `win_items`.** A window publishes rows, each flagged for where it appears
— `WITEM_DESKTOP | WITEM_MENU | WITEM_JUMP` — and activation comes back as `WEV_ITEM` carrying an
INDEX the kernel validates against the list it holds. So the desktop's icons and the start menu are
a process reading the filesystem: `src/bin/desktop.mjs` lists `/usr/bin` and `/desktop` and
publishes what it found. `--negative no-items` is the world where the kernel accepts those rows and
discards them, and it exists because **a page drawing a hard-coded list of programs would look
identical** without it.

### M12's own open item, closed by a run

M12 recorded: "MINIMIZE, SNAP AND PEEK ARE NOT AMONG THE EVENTS IT SEES, because they do not exist
yet… **nothing has yet driven a minimize through it**, so the claim that the list is covered rests
on the shape of the ABI rather than on a run." Proof 3 is that run. A minimized window's ring cost
goes to zero — `blurCost` charges nothing for a window with no frame on screen, which is also true
of the desktop — and the governor's input drops by exactly that window's ring, asserted as an
equality rather than as a direction (constraint 274).

### Both edges of both thresholds, because they are two different measurements

`PLAN.md` §5 names three numbers: snap arms at 1 px of pointer-to-edge, releases at 20 px of
drag-out, and 50 px of side-move restores a top-maximized window. All three are here, and the two
RELEASES are measured differently on purpose: a snapped window releases on total distance, a
maximized one on HORIZONTAL distance alone — its caption is at the top of the work area, so a user
reaching for it drags downward constantly and a total-distance rule would un-maximize on every
brush. Both edges of both are driven with a real pointer: 19 px holds, 21 px releases, 49 px holds,
51 px releases. Constraint 273.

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

### What four runs found, and every one of them was a defect rather than a flaky check

1. **`TextDecoder` refuses a view onto a SharedArrayBuffer.** The first `win_items` carrying a
   label threw inside the kernel, `handle()` turned it into a PANIC, and every syscall after it
   answered -EIO — so the desktop process reported `win_items: EIO` and a `/usr/bin: ENOENT` from
   the same cascade. `readTitle` had always copied for this reason; the item path did not. The
   kernel copies the region once and `decodeWinItems` slices each label, so the codec is safe on
   either side of the channel.
2. **Every gesture went to the wrong window.** The snap proof grabbed a caption at coordinates
   computed off the right window's rect — and another window was ON TOP of that point, so the drag
   moved the terminal while the proof measured the window it meant to drag. Nothing failed loudly:
   the subject simply never moved. Gestures are hit-tested with `elementFromPoint` now and the hit
   test is part of the clause.
3. **The desktop has no taskbar button, so a jump list could not be opened on it.** It is the
   surface the buttons sit on. `src/bin/winopen.mjs` publishes a jump list instead — "New window"
   really opens one — which is both what the feature is for and the only way to reach one.
4. **On macOS a Ctrl-click IS the secondary click.** `modifiers: 2` arrived as a right button and
   opened a context menu instead of extending the selection, and the selection came back empty.
   The gesture uses Meta, which `git show 21ccf39:bench/m25-grid/iconview.mjs` already accepts beside Ctrl and which is what
   a Mac user's hand does.

A fifth was a race rather than a defect: the pointer is on a taskbar button when a right-click
lands, so the thumbnail timer was already running and replaced the jump list 120 ms later. A
deliberately opened menu cancels a pending hover now, and the proof hovers first on purpose so the
precedence is what is being asserted.

### And then the probe corrected a hypothesis it was written to confirm

Two of those cost a run each because a DRIVEN gesture is not the gesture a hand makes, so
`bench/m14-shell/input-probe.py` records every DOM event `Input.dispatchMouseEvent` really
delivers. It found that **a right press DOES deliver `contextmenu`** — the opposite of what was
assumed from `jumpOpens: 0` — and that the jump list's real defect was in the DRIVER, which sent a
left button for a gesture named `rightclick`. A left click on a taskbar button is a perfectly good
gesture that does something else, so nothing looked broken. **The measurement is what separated
"the browser does not deliver this" from "we never sent it"**, which is a distinction a harness
cannot make by reasoning (constraint 279).

It also found the two that were already fixed by then, and both for better reasons than the guesses
they replaced: a pointer capture retargets `click` and `dblclick` to the CAPTURING element, and on
macOS a Ctrl-click is the secondary click — it delivers `contextmenu` and no `click` at all.

### What LOOKING AT IT found, which is now five milestones running

`bench/m14-shell/shell.py` boots the live desktop, types at the shell, snaps a window with a real
drag, opens a menu and photographs the result. Three things only a picture showed:

1. **THE DESKTOP HAD NO ICONS IN THE PICTURE** — and they were there the whole time, behind the
   terminal. The icon column is at the desktop's left edge, which is exactly where a fresh window
   opens. The harness parks the windows before the shot now, which is what a reader does with their
   hand, and the m14 check's own `clearTheIcons` does the same before its icon proofs.
2. **A JUMP LIST TITLED `term.mjs`, WITH A GENERIC ICON.** A program started from `/usr/bin` is
   `term` and one the page spawned by URL is `/src/bin/term.mjs` — `src/kernel/providerfs.mjs`
   drops the extension from a mount name on purpose, so the two spellings of one program reached
   the shell differently and the icon table matched neither. `progName` strips the extension, and
   it and the icon table moved into `src/wm/icons.mjs` for a second reason:
3. **A WINDOW'S CAPTION HAD NO ICON.** Windows 7 draws the program's icon at the left of every
   caption, and the bar draws the same one — which is why the table cannot live in the taskbar.
   `Win.setIconMarkup` is the frame's half, and the host fills it from the program the KERNEL
   named, because the page cannot learn what a pid is running.

A fourth was a gap rather than a defect: `term` published no jump list, so a right-click on the one
button a fresh desktop has said "This program published no tasks". It publishes "New terminal" now
— Windows 7's own first row for most programs, and a thing the program that owns a window, a pty
and a shell can really do.

### And a second engine, which is the fifth milestone running — but this time it found nothing

`bench/m7-win/firefox.py --page m14 --live`. Headless Firefox rendered the shell, the frames, the
caption icons, the Superbar and the tray **and showed no desktop icons** — which is exactly the
shape of the four engine defects this rule exists for, and it was not one.

Mozilla removed CDP, so a PNG is the only channel: the page prints its own log for that reason, and
what it printed settled it. `desktop: win 1, 26 rows published, 4 icons drawn` ruled out the
process and the view; `icon 1 92x77 at 16,156` and `icon svg: 48x48 at 38,161, 6 children, 2
gradient(s)` ruled out the layout and the gradients — and then named the cause, because the
terminal window was at `8,148` and 639 px wide. **The icons were behind it, in both engines**, and
the first two Chrome screenshots had the same thing wrong with them.

So the finding is about the product rather than about Firefox: **the live desktop opened its one
window on top of its own icons**. It opens clear of the icon column now, which is what a first-run
desktop owes a reader — and the diagnostic lines stayed in the page, because they are what turned
an invisible desktop into a located one in a single run.

### What the critic changed, and the worst of it was a restore point that outlived its use

Eight findings, all eight verified against the code before anything was touched, all eight real.

**A RESTORE POINT SURVIVED THE RETURN IT PAID FOR.** `setState` wrote `win.restore` on the way out
of a floating state and never cleared it, and the page applies whatever box the post carries — so:
maximize a window at (30,40), restore it, DRAG it to (500,300), minimize it, then click its taskbar
button. The post carried (30,40), the window teleported there, and because the page reports the box
it settled on, **the kernel then recorded the wrong place too**. The same line fired mid-drag:
`#undock` anchors the frame under the pointer and then asks for NORMAL, so the answering `win-show`
moved the window out from under the hand holding it. The box now travels with the post that uses it
and is cleared behind it, and a drag that placed the frame itself says so (`pendingUndock`).

**A MINIMIZED WINDOW THAT TOOK THE DESKTOP ROLE BECAME PERMANENTLY INVISIBLE.** `setRole` forced
the state to NORMAL and posted only `win-role` — but the page writes `Win.state` only from a
`win-show`, so the frame kept `hidden` set while the kernel believed the desktop was normal and at
the bottom of the stack. And `setState` refuses a desktop, so there was no way back. It was the
exact state that code's own comment claimed to be preventing.

**ONE LONG FILENAME BLANKED THE WHOLE DESKTOP.** `src/abi.mjs` says in as many words that the
publisher truncates — "a refusal would make a long filename unpublishable" — and
`src/bin/desktop.mjs` did not: a 65-byte name in `/desktop`, or 45 files in it, made
`encodeWinItems` return null and EVERY row disappear, because the list is published whole. Worse,
`rows` was replaced before the publish was attempted, so a refused publish left the kernel holding
the old list while the process held the new one — and a `WEV_ITEM` index the kernel validated
against the old list was looked up in the new array and would have launched the wrong row. Labels
are truncated with an ellipsis, the list is capped and the cut is REPORTED, and the process's array
is committed only once `win_items` has accepted it.

**AND FIVE MORE, every one of them a thing a reader could reach.** `Taskbar.dispose` removed its
elements and left its watcher registered and its 40 px reserved, so a disposed shell kept rebuilding
buttons in a detached band while every maximized window was laid out against a strip reserved for
nothing — in the method whose docstring says it exists for that case. Giving the desktop role BACK
buried the window and left it with an icon view and no keyboard, so the role is one-way now, which
is `win_surface`'s own rule rather than a new one. The right snap edge armed over two pixels where
the left and top arm over one, in a function whose comment says the figure "is not a tolerance to be
widened". A taskbar group's key is the basename of ARGV[0] — a program's own string — and it was
interpolated into a `querySelector`, so a quote in an argv threw a SyntaxError inside a click
handler. And `onLaunch` was dead: read from the spec, stored, never called, and still described in
the constructor's docstring as how a start-menu row runs a program.

**Three of the eight became checks**, which is where a confirmed finding belongs:
`bench/m14-shell/probe.mjs` is 60 host checks now, and the new ones drive the restore point through
maximize-restore-move-minimize-restore, assert the `win-show` a minimized window gets when it takes
the role, and assert the role is refused in reverse. The other five are page-side (a pointer, a DOM,
a disposed shell) and are recorded here rather than asserted.

**AND ONE MORE THING THE FIXING FOUND, which is not in the critic's list.** Two of the eight were
applied by a patch script whose `str.replace` matched nothing — a silent no-op — and the host probe
caught it: the new clause for the role fix failed with `<no post>` against a kernel that had never
been changed. A patch that cannot fail is a patch nobody has checked, which is this project's own
rule about harnesses pointed at itself.

### What the runs themselves did, including the two that were not about M14

Two anomalies came up while verifying this milestone, and both are hazards this repository already
names — recorded because a suite's own flakes are evidence about the suite.

**The worker-startup stall hit twice, on two different checks.** `m7` FAILED at 78 s where it takes 18, with empty event evidence:
both windows created, the banner printed, the process parked in `poll` and then sitting in
`waitpid`, and no result ever delivered. It passes alone, immediately, every time. And on a later
run `m0` came out BROKEN in 0.65 s with `kernel worker: undefined`, which is constraint 207 in its
own words — "a Worker that will not start fires an error event with an EMPTY message" — on a page
that predates the boot retry `www/pagekernel.mjs` added for exactly this. Neither is something M14
touched: `m7`'s page has no shell, no items and no show state, and `m0` does not load `src/wm` at
all. Both are about a machine that has been starting and killing Chrome for an hour. Re-run alone,
`m0` reports its 31 expectations in 1.79 s.

**And one control run came out BROKEN on a dropped CDP socket**: "connection closed mid-frame",
after five Chrome sessions had been started and killed back to back. `CLAUDE.md` names this one
too — "kill stray Chrome between control runs… a twelve-control sweep without it reported
`patched-optional` BROKEN, and the same control passed alone". It scored 15 red and 38 intact on a
clean run, exactly as declared.

**Neither was treated as a pass.** A flake that is explained is still a run that did not measure
what it claimed, which is why both were re-run rather than argued away — and why the figures quoted
above are from runs that measured.

### Three more the pictures asked for, after the critic

**THE WINDOW MENU, which is a mouse action a frame did not have.** A right-click on a caption shows
Restore / Minimize / Maximize / Close in Windows 7, and the rows here are the same state asks the
caption buttons make — deliberately nothing more, because a menu that could do MORE than the
buttons would be a second authority on a window's state. A row that does not apply is drawn and
DISABLED, which is this project's own rule for an inapplicable command. The frame hands the gesture
UP rather than drawing it: the shell owns every menu (**D39**), so `Win.onMenu` reaches
`WinHost.useShell`'s shell or nothing happens — a page with frames and no taskbar gets no menu
rather than a broken one, which is M7 through M13.

**THE START MENU HAS TWO COLUMNS, which is one list rendered a fourth time.** Windows 7's right
column is places, and the rows the desktop published for ITSELF — Computer, the folders, a terminal
— are exactly that. `WITEM_*` being FLAGS rather than an enum is what makes it free: the same row
is a desktop icon, a start-menu program, a jump-list command and now a place, and adding the
rendering was adding a filter rather than editing anything.

**AND A SCREENSHOT CAUGHT THE MENU BEING UNREADABLE.** Its fill is translucent, so the desktop's
own icon LABELS read straight through the rows — two legible texts on top of each other, which is
neither. Windows 7's menu is blurred glass, and blurring is what makes a translucent panel legible
at all: constraint 34's argument applied to a menu rather than to a frame. It is a filtered box the
blur governor does not account, like the taskbar, and bounded the same way — at most one popup
exists at a time.

### What is not done

**THE NEW SURFACES' CONTRAST IS STRUCTURAL, NOT SAMPLED.** M11 samples the caption's legibility out
of real pixels at both ends of a seam. M14 added three more places where text sits over an unknown
backdrop — a desktop icon's label over wallpaper, a taskbar button's label over glass, a popup row
over a dark sheet — and each carries the same halo the caption does, but nothing measures the
contrast ratio at those positions. The `PLAN.md` icons row asks for exactly that re-check.

**THE SHELL'S OWN BLURRED AREA IS NOT GOVERNED.** The taskbar is one `aero-strip` and a popup is
another, and M12's admission controller accounts neither: the governor sums WINDOW rings. At
1,264×40 CSS px the bar is about 202,000 device px at dpr 2 — a fifth of one window's ring — and a
menu is at most one more. Both are bounded and constant, which is why this is recorded rather than
guarded; a shell that grew a panel per window would not be.

**A TEXT WINDOW'S THUMBNAIL IS A READING, NOT A PICTURE.** A surfaced window's preview is its own
canvas, drawn exactly. A text window is a DOM widget and there is no way to rasterise one from
script, so its preview is the last nine lines of its screen drawn small. Windows 7 gets a real DWM
thumbnail; this is the honest approximation and it is labelled as one in the code.

**NOTHING IS PERSISTED.** A dragged icon keeps its cell for as long as the view lives, pinned
taskbar buttons do not exist, and the start menu has no recently-used list — all three need a place
to write preferences, which is a decision about where user state lives rather than a shell feature.

**THE DESKTOP IS NOT WATCHED.** There is no inotify in this ABI, so the desktop re-reads the
filesystem when a reader asks — the start menu's "Refresh the desktop" row — and not when something
changes underneath it.

**MINIMIZE HAS NO ANIMATION AND PEEK HAS NO THUMBNAIL OF THE DESKTOP.** Windows 7 animates a window
into its button and Aero Peek fades the frames out; both are opacity or transform animations on a
window wrapper, which is exactly what severs the blur chain for everything inside it
(`docs/designs/REVIEW-FINDINGS.md` §8). Peek is implemented as the strips and client areas going to
zero opacity, which leaves the frame's outline and does not touch the chain — the animation is not
worth the risk and is recorded here instead.

---

## Ordering corrections in the window half

Two from `docs/research/09-hobbyist-os-actions.md`, both of which reverse or tighten what
`PLAN.md` §5 currently implies.

**M8 gates M12, not the other way round.** The blur governor cannot account what it did not
allocate. So the surface-ownership decision — kernel-allocated retained surfaces versus M8's
transferred `OffscreenCanvas` — has to be made *before* the governor, because only
server-allocated surfaces give **accounting and revocation**, which constraint 49's admission
controller and constraint 17's cap both need and neither currently has.

A transfer is also one-way and one-shot: the process loses the object, so there is **no front/back
pair and no cheap flip**. Haiku's server allocates bitmap memory and maps it to the client;
SerenityOS has the client allocate both stores and hand over an fd with a monotonic serial, so a
steady-state flip re-sends a known serial and the server maps nothing. The two mature systems chose
opposite sides — so decide it on this project's terms, and those terms favour server-allocated.
Recorded as proposed **D17**.

**M7 is missing two things the window fd will have to express**, and both are cheaper before M9 and
M10 are built on top:
1. **The destroy cascade.** Destroying a parent destroys its children, so closing one fd must be
   reported as closing *several*. SerenityOS's `destroy_window` returns the list of ids destroyed.
   M7 has no such event, so the process's fd table silently desynchronises from the kernel's.
2. **Cross-process ownership.** A picker broker must be able to parent its dialog onto the
   *requesting app's* window — that is the whole point of a broker — and M9's owner chain has no
   way to name a window in another process.

Also: M9's `modal ∈ {none, window, app, system}` describes *scope*, where SerenityOS's enforced
`WindowMode` describes *behaviour* — `Modeless | Passive | RenderAbove | Blocking`, with the blocker
computed by walking the chain. Those are different axes and an owned window needs both.

---

## The window half (option A) — M7 to M14

Full table with per-row proof and negative control in `PLAN.md` §5. Summarised here only as status
above. The ABI is ~40 calls, not 34, and the window ABI is `win_*` rather than a `/dev/wm` device
file — a file write cannot transfer an `OffscreenCanvas`.

Two traps recorded there and worth repeating:
- **M11's glass check must sample across a high-contrast seam.** Over a flat backdrop
  `blur(flat) == flat` and the check passes with blur switched off (50).
- **M12's gate is 52 glass terminals, not 5 maximized windows.** Five maximized windows are 18.4 M
  device px, comfortably under the 58–63 M wall, so a gate sized at five passes by construction.
  That error was in the first draft of the plan and `docs/CONSTRAINTS.md` constraint 49 records the
  correction.

---

## Option D — the teaching machine and learning mode

Rationale, the honesty policy and the coverage matrix are in `docs/LEARNING-MODE.md`. The
milestones live here, with the same contract as everything else: **a proof that can fail, and a
negative control that breaks the thing the proof is about.**

**Order is risk-first.** D0 re-measures the one figure option D rests on, against a real workload
rather than the 5-instruction loop that produced 455 MIPS.

### What a reader found by opening the page, and what it was actually about

Four complaints arrived from someone using the desktop in Firefox. **Three of them were not
defects, and the fourth was five.** The single cause of the three is worth more than the fixes.

**`www/m14.html` ran the PROOFS by default**, with the desktop behind `?live=1`. The proofs stage
their own fixture windows and then block in `gestureAsker` waiting for a driver to perform a
gesture — so a person who opens the obvious URL gets windows nobody asked for, caption buttons that
belong to a sequence halfway through, and `Error: nothing performed the … gesture` sixty seconds
later. Every symptom reads as a broken desktop:

- *"I'm unable to open anything."* On the live desktop a double-click on Terminal opens a terminal.
  Measured, in Chrome: two windows before, three after.
- *"The minimize button doesn't work."* On the live desktop it does: state 0 → 1, the frame hidden,
  and the taskbar button puts it back. Measured both ways.
- *"The white half of the screen."* That is `#seam`, the hard black/white backdrop the glass is
  sampled across, which constraint 50 requires and which `live()` hides. It is a proof fixture doing
  its job on a page a reader should not have been on.

So the default is the desktop now and `?proofs=1` is the harness's to ask for — and because the
same trap exists on six other pages, `gestureAsker` paints a banner after 2,500 ms naming the
gesture it is waiting for and the URL that gives the product. It is removed the moment anything
drives it, so a driven run never shows it. **Constraint 283.**

### And five real defects behind the fourth complaint

**THE HOVER THUMBNAILS RENDERED OUTSIDE THE GLASS.** `.shell-popup`'s `max-width: 320px` is right
for a menu row and wrong for a 208 px thumbnail, so a group of two laid out 422 px of content
inside a 218 px panel and `overflow: visible` painted the second one on the bare desktop. Measured
at 1320x900: cell 2 at x=434 in a panel spanning 220..438; 432 px wide with both inside after. The
cap is derived from `THUMB_W` and `THUMBS_PER_ROW` now and the strip wraps. **And the thumbnail
itself read as a blank white rectangle** — nine lines of 9 px text on a near-white fill — so a text
window's preview is drawn as a miniature window: a caption strip in the same blue, its title, and
the text below as the texture it becomes at that scale. A preview at 196x120 cannot be legible and
Windows 7's is not either; what it has to be is recognisable. **Constraint 285.**

**THE OUTLINES HAD NO CONTRAST ON A LIGHT BACKDROP.** A near-white 2 px border is crisp over a dark
desktop and invisible over a pale one, which is the snap ghost and the rubber band over any light
wallpaper. Both carry a dark ring outside the light one now: whichever tone the backdrop swallows,
the other shows. Constraint 50's argument about glass, applied to an edge. **Constraint 286.**

**THE LIVE DESKTOP STOPPED 190 px SHORT OF THE WINDOW.** `#desktop { height: 560px }` is the
PROOFS' geometry and it is load-bearing for them — the pixel proof reads device rects out of a
screenshot and a growing log would move the desktop out from under them — but applied to the live
page it left page background below a Windows 7 taskbar. Live mode is a flex column now: the log
capped at 22vh, the desktop taking the rest. Measured: 0 px of slack where there were 190.

**AND THE ICONS DID NOT SNAP TO A GRID**, which is what was asked for. `#cellAt` is the declared
inverse of `#boxFor` — the relationship `src/wm/surface.mjs` states between `clientAt` and
`pointAt` — so a drop lands exactly where the auto-layout would have put it. The arrangement holds
a CELL and not a pixel, so a resized desktop re-lays it out rather than stranding an icon. Snapping
MAKES STACKING REACHABLE, because before it a dropped icon sat between cells and never exactly on
one — so the dragged cells are reserved before anything is laid out and a drop takes the nearest
FREE cell. Measured: a drag of (173, 61) from (54, 507) landed on cell (2, 4) = (180, 360), and
held across a redraw. **Constraint 284.**

### What the harness said about all this, including about itself

**`bench/m7-win/drive.py --live` OPENED NO WINDOW.** The command `CLAUDE.md` advertises as "the
Windows 7 desktop, in a real Chrome, left open to type into" took `cdp.Browser()` at its default,
which is headless — then span for 300 s waiting for a terminal state a live page never reaches. It
also spawned `scripts/serve.py --port 8711` with both streams sent to DEVNULL, so a busy port
arrived as a blank page with no message, and 8711 appeared in no document while `scripts/serve.py`
alone serves 8000. A reader reported that as the contradiction it is. Every driver binds
`serve.Server` in process on port 0 now and prints the URL; `bench/m10-data/shell.py` and
`bench/shell-reports/repro.py` had both claimed 8717. **Constraint 287.**

**A `const` COST 420 SECONDS.** Renaming the drop target collided with a binding fifty lines above
it, and `scripts/check.py --only m14` reported it as BROKEN with `never became true within 420.0s`
— correct and honest, and a four-hundred-fold waste, because the page threw before it rendered and
a harness can only wait for a state that will never arrive. `scripts/check_pages.py` runs
`node --check` over every page's inline module in about a second, and `--prove-failure` injects a
redeclaration into all eighteen and requires every one to report it. **Constraint 288.**

**THE REGISTRY REFUSED THE FIRST DECLARATION OF THE NEW CONTROL**, which is the gate earning its
keep. `--negative no-icon-grid` answered: *"m14 recorded 'and on the NEAREST cell to where it was
let go' and it HELD under this control, so whatever turned the check red is not the thing this
control is named for."* It holds for a reason worth keeping — a loose drop lands at EXACTLY the
pointer's pixel, so a half-cell bound is satisfied by zero. That clause cannot stand alone; what it
is for is telling a view that snaps to the nearest cell apart from one that snaps everything to a
fixed cell. Re-declared, the control scores **3 red and 54 intact**.

**AND THE CLAUSE IT REPLACED WAS NOT ABOUT THE GRID AT ALL.** "A drag moves an icon" asserted the
icon arrived at exactly `+160,+90`, which is a statement about the POINTER and true of a view with
no grid whatever. The delta is 173x61 against an 86x88 cell now, and the drop having been off-grid
in the first place is asserted separately — because if `want` happened to be a cell corner, "it
snapped" and "it did not move" are the same picture.

### "Still, I'm unable to open anything" — the second report, and what it really was

The first report had three symptoms that were not defects and one that was five. **This is the
sentence that came back after all of them were fixed**, and it was right: the desktop still did not
work, for reasons none of the first round touched. What found it was not another Chrome run.

**THE CHROME SUITE WAS GREEN THROUGHOUT.** 57 expectations over nine proofs, every gesture a real
pointer. Not one of them asks whether the things on the desktop LAUNCH — they drive snap
thresholds, grouping, modality and the blur governor on a page that stages its own fixtures. The
question a reader asks first was not in the registry at all.

**SO FIREFOX WAS DRIVEN, WHICH THIS REPOSITORY SAID WAS IMPOSSIBLE.** `bench/m7-win/firefox.py`
opens with "Mozilla removed CDP, so there is no driver", and `CLAUDE.md` makes a second engine a
condition of reporting a milestone done while offering only a screenshot to do it with. That is
true of CDP and false of the browser: **Firefox 156 speaks WebDriver BiDi**, and
`input.performActions` delivers events carrying `isTrusted === true`. `scripts/bidi.py` is the
driver and its self-test is the evidence. The endpoint is `--remote-debugging-port`, the path is
`/session` rather than `/`, and the handshake must carry no `Origin` header — three facts that each
cost a confusing failure. **Constraint 292.**

Three defects fell out within minutes of having it:

**A WINDOW OPENED ON THE ICON COLUMN AND THE DESKTOP STOPPED WORKING.** `term` created its window
with no x or y, which is 0,0; `files`, `editor` and `paint` each asked for x:40. The icons fill the
first column down the left edge, so they occupy x 8..94 — and `elementFromPoint` on each icon's own
click point reported **4 of 4 icons answering `window:Terminal`**. Open one thing and every
subsequent double-click hits the window instead. That is the whole of "I'm unable to open
anything", and a bounding-box overlap test would have been a guess where the hit test is the
answer. `WIN_ORIGIN_X` is now the one definition of a corner clear of the column, in
`src/libos/std.mjs` beside `iconForPath` — userland's, because the kernel knows nothing about
icons. **Constraint 289.**

**TWENTY OF TWENTY-SIX START-MENU ROWS DID NOTHING, CORRECTLY.** Most of `/usr/bin` writes to
stdout and owns no window, and the menu lists every program in the directory on purpose. Spawned
bare, `cat` and `ls` and `grep` started a process that wrote to a stdout nobody was showing and
exited. The default is inverted now: a program not in `OPENS_OWN_WINDOW` runs inside a terminal,
which is what Windows 7 does with a console program. `term --run` writes the command to the PTY
MASTER after the first output — the input side, so the line discipline echoes it and the reader is
left at a live prompt rather than looking at a dead window. Measured: `ls` shows
`~$ ls / bench/ desktop/ dev/ proc/ tmp/ usr/ / ~$`. **Constraint 290.**

**AND A SECOND WINDOW LANDED EXACTLY ON THE FIRST.** Programs name constants, so two `files`
windows shared a pixel and the second was indistinguishable from a launch that never happened —
which is how it was first read here, as "a double-click on a folder does nothing". `WinMgr.#cascade`
steps an exact corner collision down-right; a mere overlap is left alone, because overlapping is
what windows do. Measured after the fix: 160,48 / 184,72 / 208,96 / 232,120. **Constraint 291.**

### What the new gate does, and the proof it can fail

`bench/m14-shell/firefox-drive.py` asks the reader's own question and nothing else: every icon
opens a window, the icons are still reachable after a launch, a console row opens a terminal that
RAN the command, and no two windows share a corner. Eight host checks went into
`bench/m14-shell/probe.mjs` for the cascade rule itself — including that a MAXIMIZED window's stale
corner pushes nothing and that the desktop never does — and the probe is 80 now.

`--prove-failure` parks a window on the icon column through the frame's own geometry route. In that
world the gate reports **every double-click opening nothing, four times over**, which is the
reader's report reproduced on demand. Two of the eight host checks failed when first written, both
because `setState` and `setRole` take a Window and not an id — so the harness caught its own
author before it scored anything.

### What this cost, stated plainly

Three rounds of "it works in Chrome" against a reader who could not open a folder. The lesson is
not that Firefox differs — **it did not**: every one of these three defects is present in Chrome
too, and the Chrome suite would have found none of them, because no registered check launches
anything from the desktop. A second engine was the accident that made someone look.

### One thing found and NOT changed, with the reason

**RESTORING A WINDOW THAT WAS SNAPPED BY A DRAG PUTS IT WHERE THE DRAG ENDED, NOT WHERE IT
STARTED.** Measured: a window at `{x: 594, y: 40}` dragged to the left edge snaps to
`{x: 0, y: 0, w: 660, h: 649}`, and a caption restore returns it to `{x: -9, y: 185}` — the box the
drag left it in, nine pixels off the left edge, because `setState` takes the restore point on the
way out of a floating state and by then the drag's own `pointerup` has already recorded the new
box.

It is arguably right: dragging a window OUT of a snap in Windows 7 puts it under the cursor, and
this is the same box. What Windows 7 does for a caption-button restore of a drag-snapped window is
**not something this note can state** — nobody here has measured it — so it is recorded as an open
question rather than fixed in either direction. It is also the machinery the critic's worst finding
was about (the restore point that outlived the return it paid for), so moving when the point is
taken needs its own proof and its own control, not a nudge. Nothing reported it; it was found while
checking why a harness printed a box that disagreed with its own state.

## M15 — the shell's own programs · done · 1 day

### One bug the M16 audit found in this milestone's own code

**`taskmgr` TESTED THE POINTER FLAG AGAINST THE Y COORDINATE.** `src/bin/taskmgr.mjs` read
`ev.b & WPTR_DOWN`, and `ev.b` is the pointer's y — `pointerAt` is `{x: ev.a, y: ev.b,
buttons: ev.c}` (`src/abi.mjs:1424`). DOWN/UP/MOVE travel in `mods` (`src/abi.mjs:418`, 463), which
`src/bin/files.mjs:443` and `src/bin/paint.mjs:184` both get right; this was the one copy that did
not. The effect was periodic in y: bit 0x10 of the row's own centre, so clicking a row worked in
alternating 16-pixel bands and the rows between them were dead.

**IT SHIPPED BECAUSE THE GATE CLICKED NO ROW.** `bench/m14-shell/taskmgr.py` asserted the table was
drawn, that the rows were `/proc`'s, and that kernel time rose — and never pressed one. It now
clicks five rows and asserts the selection followed, read out of the PIXELS the program drew
(the selected band's fill colour) rather than out of a state channel it does not have. Five
heights and not one, because the failure was periodic: at the old code the y values 49, 85 and 121
pass and 67 and 103 do not, so a one-row check passed or failed by luck.


**WHAT ASKED FOR IT.** Four things, from someone using the desktop rather than reading the plan:
more core Linux in the terminal, a file system view that is "not correct", a task manager, and
"when hovering over an app on the task bar, I am unable to go scroll up to focus on a specific
process". None of the four is in `PLAN.md`; all four are what a working desktop makes askable.

### The hover flyout was taking itself away mid-gesture

There is nothing to scroll. The thumbnail panel sits `TASKBAR_H + 6` px above the bar, and
`pointerleave` on the button closed it AT ONCE — so the pixels between the button and the panel are
over neither element, and the panel closed in that gap every time the pointer crossed it. The close
is scheduled now and entering either half cancels it, which is what Windows 7 does with the same
flyout. **Constraint 295.**

`bench/m14-shell/firefox-hover.py` performs the crossing and then clicks a thumbnail, asserting the
window it names came to the front. `--prove-failure` restores the instant close and reports the
panel GONE after the crossing — the report reproduced on demand. **And the control had to be armed
AFTER the spawn**: `Taskbar.sync` rebuilds the button band when a window appears, so the first
version attached listeners to elements that no longer existed and broke nothing. The gate said so
rather than passing, which is the second time in two days that a control's own declaration was the
thing that was wrong.

### `mkdir: command not found`

Twelve programs: `mkdir -p`, `rmdir`, `rm -rf`, `cp -r`, `mv`, `touch`, `pwd`, `stat`, `df`,
`tail`, `sort`, `uniq`. Every one is a program over the path group `src/abi.mjs` has had since M3 —
`mkdir`, `rmdir`, `unlink`, `rename`, `link`, `stat`, `chmod`, `truncate`, `statfs` — so **nothing
below the ABI changed to add them**. What was missing was the programs and their rows in
`USR_ENTRIES`.

TWO OF THEM CANNOT DO WHAT THEIR NAME PROMISES, and say so in their own files rather than pretending:
`touch` cannot set a timestamp, because this ABI has no `utimes`, and `pwd` reads `/proc/<pid>/cwd`
because there is no `getcwd` — which makes it a check on whether the cwd crossed `spawn` as well as
a convenience.

`bench/m14-shell/coreutils.py` runs **38 cases at a real prompt**, through a pty and a real shell,
and every case carries its own negative half: `mkdir` is checked by `ls` seeing the directory AND by
`mkdir` on the same name failing; `rm -r` by the tree going AND by `rmdir` having refused it first.
Three of the 38 failed on the first run and all three were the TEST's expectations — this system
prints the errno by name (`EEXIST`, `ENOENT`) where the assertions wanted prose, which is both this
project's convention and the more precise claim.

### "The file system view is not correct" — it was coloured stripes

`src/bin/files.mjs` drew a 22 px rectangle per entry, coloured by format, with no name on it. That
was not a styling choice: **the display list had no text op**, so a file manager could draw a row
and not what the row WAS. A GUI whose windows cannot render a string cannot have a list in it, and
a task manager was unwritable for the same reason — which is why one ask unblocked the other.

`DL_TEXT` plus `DL_TEXT_DATA` is the answer and it is additive: a header declares the run and
continuation records carry its bytes, 24 per record, so the batch is still a whole number of
fixed-size ops and the kernel still counts records without interpreting them. **Constraint 293.**
The three candidates and why this one: a string table appended to the batch changes the call's
payload shape, which the kernel counts in records; a kernel-side intern table is new calls, new
state and a lifetime to get wrong.

**CLAUDE.md SAID "A DISPLAY LIST HAS NO TEXT OP" FOR FOUR MILESTONES, and the argument it was
load-bearing in survives.** D39 says the shell is page-side because a process could not draw one; a
shell needs hover, a menu that outlives a button press, and a rubber band, and none of those is a
drawing op. What the text op bought is a process that can draw a LIST.

Then the file manager showed two more defects the moment it was legible, both visible in one
screenshot: every row's type read `fmt?0` — `fmtName(0)`, which is every program in `/usr/bin` —
and 32 rows made a 736 px surface, a window taller than the work area with its last rows under the
taskbar and **no wheel event to scroll with**. The type column reads DIR / a format name / PROG /
a dash now, at one `lstat` per row, and the height is capped with the remainder stated:
"+8 more — run `ls /usr/bin` to see them all". **Constraint 294.**

### A task manager with no CPU column, and why that is the honest version

Windows 7's has one. **This system has no scheduler**: a process is a Worker, the browser decides
when it runs, and nothing here is told how long it ran for. A "% CPU" column would be a number
invented in `src/bin/taskmgr.mjs`, and a plausible invented number is worse than an absent one —
the same argument M11 used for drawing a caption button DISABLED rather than live.

So the columns are what the kernel measures, under names that say what they are. `Slot.serviceMs`
is the time the KERNEL spent servicing a process's syscalls, attributed at the three dispatch sites
from the clock `kServiceMs` already used globally; `readBytes` and `writeBytes` are counted in
`finish`, which is the one funnel every answered call passes through — so a new read-shaped call
cannot forget to account itself, and a negative return is an errno rather than a count. All three
are published in `/proc/<pid>/status`, and the window carries the caveat on its own face: "KRNLms
is kernel time servicing syscalls, not CPU".

IT IS A USERLAND CLIENT OF `/proc` WITH NO PRIVILEGE — the same files `ps` reads. That is the point
of it being a program: a task manager needing a capability would be evidence the boundary leaks.

### Two second copies retired, and one retired by arriving

`src/bin/files.mjs`'s row geometry was restated in `www/m10.html` and `bench/m10-data/shell.py`,
and CLAUDE.md listed both with the consequence spelled out — "a drift there arrives as the WRONG
FILE being dragged, which the run prints". **This milestone moved the rows**, which is that drift
arriving, so both read `FILES_METRICS` now. The bench script's stated excuse was that it is outside
the process and cannot import the module; that was true of the PROCESS and false of the page it
drives.

### What is not done

**THERE IS NO PER-PROCESS MEMORY FIGURE**, and the task manager has no column pretending otherwise.
`performance.measureUserAgentSpecificMemory` is per-AGENT, so it reports one number for every
Worker together — attributed to whichever process asked, which is worse than nothing. The surface
area the kernel accounts (`SURFACE_BUDGET_PX`) is the one memory-shaped figure it genuinely owns.

**NO LIST IN THIS SYSTEM SCROLLS.** `files` and `taskmgr` both cap and state their overflow because
`WPTR_DOWN`/`UP`/`MOVE` is the whole pointer vocabulary — there is no wheel record in `WEV_*`. That
is an ABI gap and the honest fix is a wheel event, not a scrollbar drawn in a program that cannot
receive input for it.

**THE KERNEL'S REFUSAL OF A MALFORMED TEXT RUN IS WIRED BUT NOT DRIVEN.** `textOfOps` returning
null for a lone header and for a truncated run is asserted in `src/abi.mjs`'s selfTest, and
`win_draw` uses that same function to answer -EINVAL — so the DECISION is checked and the three
lines of WIRING are not. Driving it needs a process that sends a deliberately malformed batch, and
no program here has a reason to; the honest shape is a bench program whose whole job is to send
one, which is owed rather than done. The renderer's half IS measured: 66 text runs drawn with 0
unknown ops, read out of the canvas in Firefox.

**THE COREUTILS ARE NOT POSIX-COMPLETE.** `cp` has no `-p`, `sort` has no `-k`, `rm` has no `-i`,
and there is no `find`, `ln`, `cut`, `tr`, `tee`, `basename`, `dirname`, `date` or `env`. The twelve
here are the ones a reader hit in the first minute; the gap is a list and not a design problem.

---

## M15a — the registration debt, and the rule that stops it recurring · done · 0.25 days

M15 shipped with **zero registered checks and no floor**. `grep -ci m15 scripts/check.py` was 0 and
`scripts/check_floors.json` had no `m15` key, over about a thousand lines of `src/bin/` — and every
row of the file-manager plan lands on top of those lines. Nothing in `audit()` demanded that a
milestone HAVE a check, which is how it happened, so this row is the check and the rule in the same
change. The rule is the part that matters: a registration without it does not prevent the next
recurrence.

### Rule 16 reads this file's own status table

`audit()` now parses `MILESTONES.md`'s status table — `milestones_in_text`, a parser and not a list,
because a list beside the document is the second copy the rule exists to catch — and requires that
every milestone in it either be claimed by a registered check's `milestone=` or carry a written
reason in `MILESTONE_EXEMPT`. It is read the way `no_invert_reason` already is: **a silent exemption
is how a milestone disarms the gate.** Four reasons are recorded: M0a and M0b are addenda to M0's
measurement, M2a's gate is `scripts/fsfuzz.py` and could not be a browser check without becoming
the second filesystem implementation that purity rule forbids, M15a is the registry gate itself, and
option D's nine rows have no code. The rule holds in **both** directions — an exemption for a row
this file does not carry, or for a milestone that now has a check, is also refused, so a reason
cannot outlive the thing it excuses.

### The control is a committed fixture, not a source edit

`audit(checks, milestones)` takes both as **arguments**, and that is the whole design.
`--negative milestone-unchecked` runs it over `MILESTONE_FIXTURE_TABLE`, a committed markdown table
carrying one row — `M99` — that no check claims, and the run must raise `RegistryError`. "Delete a
registration and watch the rule fire" is a source edit nobody re-runs and a rule that certifies
itself; this one is re-runnable and scored through the same `score()` as every other control. The
fixture goes through the real parser, so the thing that reads the tracker is exercised too — a
fixture handing `audit` a ready-made tuple would leave it unproven. It starts no browser: the
subject is this file.

### What `check_m15` asserts, and what it deliberately does not

The twelve core utilities at a **real prompt** — `bench/m14-shell/coreutils.py`'s cases, typed as
real keys into the terminal widget on `www/m14.html`'s live desktop and scored on what the shell
printed, grouped one group per expectation so a failure names the PROGRAM. Every group carries its
own negative half, which is that bench's rule: `mkdir` is checked by `ls` seeing the directory AND by
`mkdir` on the same name answering `EEXIST`; `rm -r` by the tree going AND by `rmdir` having refused
it first. Plus the hover flyout's grace period (constraint 295): a real pointer on a taskbar button,
the panel it opens, and the crossing of the `TASKBAR_H + 6` px gap where the pointer is over neither
element.

**THE TEXT OP IS NOT ASSERTED HERE AND THAT IS DELIBERATE.** M15's `DL_TEXT` is a display list, and
the registered reading of one is `check_m16`'s row clause, where the page captures the batch the
kernel announced and decodes it with `textOfOps` — the first registered assertion over the text op
in this project. A second reading here would be one fact with two renderers.

| control | red | intact | what it is about |
| --- | --- | --- | --- |
| `no-hover-grace` | 2 | 22 | `pointerleave` on the button closes the panel at once, so it closes in the gap — the reader's "unable to scroll up to focus on a specific process". The twelve coreutils must hold, which is what makes this control about the flyout |
| `milestone-unchecked` | — | — | rule 16 over a fixture whose milestone list carries a row no check claims. No check runs; the refusal IS the result |

### What is not done

**THE HOVER CONTROL IS APPLIED BY THE CHECK, NOT BY THE PAGE.** `www/m14.html` is M14's file and
carries no `no_hover_grace` switch, so `check_m15` installs the instant-close listener through the
page's own published `M14.shell` handle — which is `bench/m14-shell/firefox-hover.py`'s control moved
into the registered suite. It is re-runnable and it reports how many buttons it rewired, so a control
that rewired nothing cannot read as a pass; what it is not is a switch the product owns. If
`src/wm/taskbar.mjs` ever gains a `setShellControls({ noHoverGrace })`, this becomes a query
parameter like every other and the check drops four lines.

**`check_m15` IS THE SLOWEST CHECK IN THE SUITE.** Thirteen groups of commands at a real prompt, each
waiting for the prompt to come back rather than for a timer. That is the price of asserting the
thing M15 actually shipped; a faster version would be asserting something else.

---

## M16 — the client box IS the surface, in device pixels · done · 0.5 days

The reader's bugs 2 and 4, and all three of bug 4's causes. A window's surface is now the client
CONTENT box in **device pixels**, the ratio rides the `WEV_CLIENT` record because a process has no
other route to it, and `/proc/<pid>/win/<winid>` publishes `surface:`, `client:` and `dpr:` so the
geometry is readable in the unit it was granted in. **The figure is wall-clock for a session in
which the ABI, the kernel, the page, the libos helper and the five programs were written in
parallel**, so it is not comparable to the single-developer rows above; the estimate is.

### The probe came first, and it answered three unretired assumptions

`bench/m16-resize/probe.py`, before a line of the check was written. `PLAN.md` §1 is explicit that
M16's risk is in the PROOF and not in the product, and all three of its assumptions were about the
harness:

| assumption | measured |
| --- | --- |
| a resize grip can be driven at all | **yes.** `Input.dispatchMouseEvent` reaches `#startResize`, the pointer capture on the grip did not refuse (`captureError` empty, both ratios), and the frame grew MID-GESTURE — which is what A2b's mid-drag report needs. Nothing in this project had ever driven a grip: `grep -rn grip scripts bench www` returned nothing |
| the suite can be driven at a chosen device-pixel ratio | **yes**, through `Emulation.setDeviceMetricsOverride`, which survives the navigate. `devicePixelRatio` reads back as 1 and as 2, and a canvas's backing store and a frame's layout both follow |
| CDP `mouseWheel` reaches a `wheel` listener on a canvas | **yes**, 3 of 3 delivered, `isTrusted` true. That is **M17's** A1 answered for free, which is why `PLAN.md` §5 put it in this probe |

**AND IT RE-DERIVED THE PRD's TABLE AT BOTH RATIOS**, which that table was owed: `docs/PRD-SHELL.md`
§1's figures were taken at dpr 1 on a dpr-2 machine. Measured over every surfaced window, the store
a program now asks for is **2.00× its client box in CSS px at dpr 2 and 1.00× at dpr 1** — so the
pre-M16 surface was half the size it needed in each axis on a dpr-2 display and exactly right on a
dpr-1 one. That is why a table taken at dpr 1 could not show this defect at all, and it is the same
shape as constraint 264's two previous instances.

**The probe's first run reported the grip as NOT DRIVABLE, and it was wrong — about its own
staging.** The terminal's window was sitting over the file manager's bottom-right corner, so the
press landed on another frame; `document.elementFromPoint` at the grip's own centre is now part of
the probe (`firefox-hover.py`'s `reachable`, applied to a grip) and the subject is raised first. A
grip under another window is a grip a hand cannot use either, which is why that reading is kept
rather than worked around.

### Seven proofs, at four frame sizes, at two ratios

`www/m16.html` is the desktop at its bare URL and the harness at `?proofs=1` (constraint 283). Nineteen
real gestures per load, and the check loads it **once per device-pixel ratio** — no registered size
clause in this project had ever run at more than one.

| | proof | what it asserts |
| --- | --- | --- |
| 1 | the extent | every surfaced window's canvas fills its client content box to within **1 CSS px**, at four frame sizes including both extremes, and nothing is clipped |
| 2 | the unit | `files`'s store CHANGED and equals the content box × dpr, and the kernel's `client:` agrees. Measured at dpr 2: 1233×505 CSS → 2466×1010 device, 208×84 → 416×168, 633×349 → 1266×698, 953×179 → 1906×358 |
| 3 | the content | the row count the program DREW grew from **1 row at 84 CSS px tall to 20 at 505**, read back through `textOfOps`, with the remainder still stated — which is the half of constraint 294 M17 then replaced with a scroll |
| 4 | the pixels (R34) | `imgview`'s drawn extent differs at two client sizes — **480 px at scale 30 then 720 at scale 45**, 256 fill-rects either way — and every sampled block reads back as the colour its own op asked for |
| 5 | `/proc`, mid-drag | `grep` over `/proc/1/win/1` finds `client:\t2462x1006` and `dpr:\t2` **while the button is still down**, and the pointer is then released OUTSIDE the frame — the case where `setPointerCapture` throws and the frame's own `pointerup` never runs (constraint 175) |
| 6 | the browser's menu (R8) | a real right-click inside a surface is `defaultPrevented` and counted by the host; one on the bare page is NOT, which is what makes the first clause about this listener |
| 7 | the selection (R10) | a press selects the row a reader pointed at, at five heights and five rows, read out of the band the program DREW and the pixel under it |

### The three bugs are three clauses, and merging any two would hide one

Equal geometry over a frozen backing store is bug 4, and only the row-count clause catches it. Equal
geometry at the wrong ratio is bug 2, and only the device-pixel clause catches it. A canvas that is
not its client area is the renderer's half, and only the extent clause catches it. The controls are
scoped the same way, and every row below was **measured** by running it rather than argued:

| control | red | intact | what it is about |
| --- | --- | --- | --- |
| `no-surface-fill` | 6 | 36 | the canvas loses its own CSS box, at both ratios. The unit, the row count, the pixel extent, `/proc`, the menu and the selection all hold — the surface still follows the frame, and what goes is the box it is presented in |
| `frozen-surface` | 10 | 32 | `files` and `imgview` ignore `WEV_CLIENT` through their own `--no-resurface` flag: the pre-M16 programs exactly. The extent holds, because the fill is the renderer's |
| `css-px-surface` | 2 | 40 | THE UNIT ERROR: one clause red at dpr 2 and the whole page green at dpr 1 |
| `ev-b-pointer` | 3 | 39 | `taskmgr` reads the pointer's Y as a flag word again (the pre-`de8a68a` test). At dpr 2 four of the five presses have bit 4 clear and are dropped; at dpr 1 two of five are |

### Two controls could not break the thing they were named for, and both were found by running them

**`no-surface-fill` HELD the clause it is about.** A canvas is a REPLACED element: with no CSS box of
its own it takes the container's cross size and its own aspect ratio gives the width — so when the
backing store IS the client box, those two agree and a canvas with no `width` lands exactly on the
client box anyway. `files` and `imgview` fill their client areas under that control. The page now
stages `paint -w 900 -h 120`, whose store is both the wrong SHAPE (7.5 against a client area's ~1.9)
and wider than its client area, and the control moves 1 of 4 windows by **1,142 CSS px** with
`scrollWidth` 1,530 against a `clientWidth` of 388. Without that fixture window this control
verified nothing, and `--prove-failure` could not have said so: an assertion over two copies of one
number still inverts and still fires.

**R10's five heights were one case run five times.** A row's surface y is `rowMid(i) * scale` and does
not depend on the window's height at all, so the first version pressed row 3 at surface y 206 five
times over. The ROW INDEX is what sweeps the bit the old code read: at dpr 2 the five presses land on
98, 134, 170, 206 and 242, four with bit 4 clear and one with it set, and a clause asserts that the
sweep contains both — five presses whose y all had the bit SET would have passed against the program
`de8a68a` fixed.

### What is not done

**`report-on-release` IS NOT REGISTERED.** `PLAN.md` §2 names it as M16's fourth control — the
release-only `win-geom` restored, so the mid-drag clause fails alone — and `src/wm/winhost.mjs`'s
`setHostControls` has no switch for it. Adding one is three lines in a file this row did not own.
The mid-drag clause is asserted and passes; what is missing is the world where it fails, so **proof
5 rests on inversion alone** and that is weaker than every other clause here.

**THE dpr AXIS IS EMULATED, NOT LAUNCHED.** `PLAN.md` §4.10 asks for
`--force-device-scale-factor=1` and `=2`, which is a browser launch flag and would mean a second
Chrome per ratio. `Emulation.setDeviceMetricsOverride` is in-process, is what `run_phase` already
uses for the viewport, and is READ BACK: the first clause of each pass asserts the page rendered at
the ratio the pass asked for, so an override that silently failed cannot report a dpr-2 figure under
a dpr-2 label (constraint 264). The ratio is handed back to `VIEWPORT_SCALE` in a `finally`, because
the page session is shared with every check after this one.

**`www/m10.html` AND `bench/m10-data/shell.py` MAY NOW READ THE WRONG PIXEL.** Both compute
`imgview`'s drawn scale as `floor(canvas.width / 16)` and use that x origin on BOTH axes, which is
correct only while the surface is square — which is exactly what this row ends. With the page now
posting a measured client box, `imgview` on `www/m10.html` re-surfaces to a non-square store and
those readers sample `PAPER` where the logo's amber used to be. The fix is to import the `drawnBox`
`src/bin/imgview.mjs` now exports; it was reported by the agent that wrote that export and is owed
rather than done. **`check_m10` is where it will show.**

**THE SUITE IS CHROME-DRIVEN AND THIS ROW HAS NOT BEEN OPENED IN FIREFOX.** That has cost this
project four milestones (175, 206, M11's constant-offset blur band, M12's dpr-2 budget figure), and
M16 is the most dpr-shaped row yet: Firefox renders at dpr 1 on the reference machine, which is the
ratio at which the unit error is invisible. `www/m16.html` prints its own log and
`scripts/bidi.py` can drive real trusted input, so the gate exists — it has not been run.

## M17 — the wheel, the clip, and a list that scrolls · done

R3, R20, A1 and A6, and the normative cap that stood in for all four. A surfaced window now receives
`WEV_WHEEL`, a display list can bound what a row may paint with `DL_CLIP`, and `files` and `taskmgr`
scroll instead of capping — so **constraint 294 is amended in the same change**, which is the
deliverable this row owed beyond code. The wall-clock figure is not recorded: this row was written
as ten parallel slices in one session, each owning a disjoint set of files, so it is not comparable
to the single-developer rows above and a number invented for the column would be worse than the
dash.

### The probe came first again, and it moved two of M17's numbers out of reach of a guess

`bench/m17-wheel/probe.py`, before the check was written, for M16's reason: the risk is in the
proof. M16 had already answered the delivery assumption — CDP `mouseWheel` reaches a `wheel`
listener on a canvas, 3 of 3, `isTrusted` true — so this probe asked the two questions that answer
could not.

| question | measured |
| --- | --- |
| what UNIT is a dispatched delta in | **device px.** Four deltas at three ratios: the device-px hypothesis (`delivered == dispatched / dpr`) fits **12 of 12** samples, the CSS-px hypothesis **4 of 12** — the four at dpr 1, where the two predictions are one number. At dpr 1.5 the delivered values are non-integer (40 → 26.667), which is what rules out a clamp. Constraint 297 |
| does the TRANSPORT coalesce a burst | **no.** Twelve dispatched arrive as twelve, at dpr 1, 1.5 and 2 alike. That is the permission the `queued: 1 / coalesced: 299` clause needs — the arithmetic only credits the kernel if 300 events reached the page. Constraint 298 |

**AND THEN THE PROOF QUALIFIED 298 ITSELF, which is the measurement this row is most likely to be
re-read for.** 12 dispatched arrive as 12; **300 unpaced do not.** A non-passive `wheel` listener
makes the compositor hand each event to the main thread and WAIT for the ack, and unacked events are
coalesced before script sees them — so an unpaced 300-notch stream into the window held by `files
--no-drain` arrived as **75 records**, and the same 300 into a DRAINING window arrived as 285-300
because the repaints pace it. The transport's coalescing is therefore worst exactly where this proof
needs it least: 75 records would have credited the compositor's merge to the kernel's governor and
left `no-wheel-coalesce` unable to lap a 256-record ring at all. `WHEEL_GAP_MS` is 10 ms because at
10 ms 300 of 300 arrive, and `the page routed every notch` is the expectation that refuses the run
rather than the alternative, which is a green proof over a number the kernel did not earn.

**297 IS WHY NO CLAUSE HERE ASSERTS AGAINST A DISPATCHED NUMBER.** `wheelAndRepaint` dispatches
`cssPx * dpr` and returns `host.lastWheel` — the host's own record of the record it POSTED — and the
magnitude clause reads that. A constant delta against a constant offset is right at dpr 1 and wrong
by the ratio everywhere else with every expectation green, which is constraint 264's failure for the
third time.

### Three driven proofs, 35 expectations, and 57 clauses under node

`www/m17.html` is the desktop at its bare URL and the harness at `?proofs=1` (constraint 283).
`check_m17` records **one expectation per clause and not one per proof**, because `no-clip` names a
single clause: a check that recorded "proof 2 passed" could not tell a control that broke the header
pixel from one that broke the clamp, and a control satisfied by any failure verifies nothing.

| | proof | what it asserts |
| --- | --- | --- |
| 1 | the clip, as a display list | `files` sends exactly ONE `DL_CLIP` and no reset; `taskmgr` sends a setter and then a `DLC_RESET` before its footer; and the renderer COUNTED them, read back as `surface.clips` / `surface.clipResets`. Two shapes, because a batch with one viewport and a batch with two are different arithmetic |
| 2 | the list scrolls, the header survives it, and it clamps | a 40-entry directory in `/tmp/m17` built by two ordinary programs, in a frame placed at 460×260 so there is more to scroll than proof 3's summed delta. Five stages of real `wheel` events: down 3 × 60 CSS px, then single-CSS-px nudges until a row OVERHANGS the header, then 20 notches past the end, 30 past the top, then 3 × 60 again — and the offset lands within **1 CSS px** of 180. The top row changed, both clamps counted, and the header pixel reads the batch's own `DL_CLEAR` colour where the overhanging fill asked for a different one |
| 3 | coalescing, over a queue nobody is draining | 300 notches — more than `WIN_EVENT_CAP`'s 256 — into `files --no-drain 28000`, which holds its event loop after the window is painted and before the first `win_read`. `queued` rose by **1**, `coalesced` by **299**, `dropped` by **0**, `grep` over `/proc/<pid>/win/<winid>` publishes the same three numbers, the program drained ONE summed record, and the offset it reached equals the FULL summed delta |

**THE HEADER CLAUSE IS TWO READINGS AND NOT ONE.** `want` is the batch's own `DL_CLEAR` colour and
`wouldBe` is what the overhanging fill asked for; they MUST differ, or a row painted in the paper
colour satisfies the clause. Every coordinate and every colour comes out of the batch — a sample
point modelled from `FILES_METRICS` would be the page re-deriving the program's layout, which is the
second copy CLAUDE.md's `FILES_METRICS` row already records a drift for.

**`node bench/m17-wheel/probe.mjs` is 57 clauses in seconds, and six of them are about one line.**
`docs/PLAN-SHELL.md` §5 scheduled the question "does a clip left set by batch N make batch N+1 draw
nothing?", because that is a window gone blank on its next repaint with no error anywhere. The
answer is that `replay` resets the clip at the top of every batch, and the probe is what proves the
reset exists: batch two repaints what batch one clipped away, the pixel is the colour batch two
asked for, with the reset removed batch two draws NOTHING there, and exactly one baseline `save()`
is outstanding between batches. The verdict line is printed BEFORE the JSON report deliberately —
`bench/m8-surface/controls.py` parses from the first `{` to the end of stdout.

### Four controls named, two wired, and the two gaps are stated rather than papered over

| control | world | state |
| --- | --- | --- |
| `no-clip` | `setSurfaceControls({noClip})` in `src/wm/surface.mjs`: the op is COUNTED and not applied, so a scrolled row paints over the header. The header clause fails; the clamp clauses hold | **wired**, `?no_clip=1`. ONE definition — `src/bin/files.mjs` deliberately ships no flag that drops the op |
| `raw-wheel` | `setHostControls({rawWheel})` in `src/wm/winhost.mjs`: the browser's delta posted with the surface scale dropped — M16's unit defect in the one place M17 could repeat it. Only the deltas lose the scale; the aim point is converted either way, so the magnitude clauses move and the aim and both clamps MUST hold | **wired**, `?raw_wheel=1` |
| `no-wheel-coalesce` | append a notch instead of summing it into the tail. MEASURED: `queued` 3 -> 303, `coalesced` 0, `dropped` 47, `pending` 256 — the deltas are the plan's 300 and 44 exactly, three higher in absolute terms because three notches were queued before the stream | **wired**, `?no_wheel_coalesce=1`, via a bench-gated `cfg.noWheelCoalesce` branch in `src/kernel/kernel.mjs` beside `cfg.noCascade`. Scores **6 red / 29 intact**. The page ASKS and then measures whether the world it asked for arrived, so an unarmed kernel refuses rather than reporting green proofs over itself |
| `unclamped-scroll` | accept an offset past the END of the list, through `files`' own declared `--unclamped-scroll`. The TOP clamp stays: removing both also turned the magnitude clause, because the page establishes it by scrolling back to the top | **wired**, `?unclamped_scroll=1`. Scores **3 red / 32 intact**. It arrives on ARGV and not in a boot cfg, because the clamp is the PROGRAM's — the one M17 control that does |

**BOTH WORLDS WERE DECLARED-AND-UNBUILT FIRST, AND THE PAGE SAID SO RATHER THAN RUNNING GREEN.**
`src/kernel/kernel.mjs` consumed no `cfg.noWheelCoalesce` and `src/bin/files.mjs` shipped no clamp
flag, so each control reported UNMEASURABLE with the address of what it would take. Both are closed
now — a bench-gated branch beside `cfg.noCascade`, and one argv flag — and every M17 control scores
a named subset. **The page's own measurement of whether it got the world it asked for is what kept
the gap visible**, and it is still armed: an unarmed kernel or an ignored flag throws with an
address instead of reporting the shipped code as evidence for itself.

**TWO PREDICTIONS IN THIS PLAN WERE WRONG, AND THE MEASUREMENT CORRECTS THEM.**

1. **The full-delta clause does not fail under `no-wheel-coalesce`.** `docs/PLAN-SHELL.md` §M17
   names it as a casualty; it cannot be one. `account.dyTotal` is summed inside `scrollBy`, so it
   totals the deltas the program RECEIVED and `scroll == dyTotal` survives any number of records
   the kernel discarded — which `src/bin/files.mjs` states where it accumulates them. Dropping is
   caught by `every notch reached the program`, which compares against what the PAGE sent and does
   go red. One clause, one job.
2. **Removing BOTH clamp edges costs a clause the control is not about.** The first
   `unclamped-scroll` dropped the top clamp too, and the magnitude clause went red with it: the
   page establishes that clause by scrolling back to the top and measuring a known delta from
   there, and a list with no top cannot get there. §M17 asks for "the END clamp" in those words,
   and the narrower world is the one under which the clamp clauses fail alone. `Expect(failed=..)`
   refused the wider one — the registry caught it, not a reading of the diff.

### The forged-event guard landed here, and it covers M16's event too

`WinMgr.feed` refuses `WEV_STATE`, `WEV_ITEM` and `WEV_CLIENT` from the page's input port and counts
`forgedKernelEvents`: those are facts the kernel establishes, and a page-posted `WEV_CLIENT` would
tell a program its content box is a size it is not. **`WEV_WHEEL` is deliberately NOT on that list**
— a wheel is a browser event and the page is its only honest source, so refusing one refuses the
thing itself. What the kernel owns there is `WWHEEL_COALESCED`, which `feed` MASKS off any wheel it
accepts; a page that could set it would tell a program twenty notches arrived as one, and the
program would scroll by one notch's delta.

### What is not done

**M17 SHIPS NO `controls.py` BESIDE ITS PROBE**, which M4b, M5, M6, M7, M8, M9 and M10 each do. The
probe names stable clause addresses for one, and the mutation it would score is already measured:
subject `src/wm/surface.mjs`, needle the `this.#resetClip()` call immediately after `this.batches +=
1` in `replay` — not the second occurrence, inside the `DLC_RESET` branch — moving the six
clip-reset clauses and nothing else.

**IT RUNS AT ONE RATIO, WHERE M16 RAN AT TWO.** `check_m17` loads the page once, at `VIEWPORT_SCALE`
(2.0), and asserts the ratio it rendered at as a clause of its own — because `raw-wheel` drops a
scale factor and is arithmetically NOTHING at dpr 1, so a run whose viewport silently came up at
ratio 1 would report that control as moving no clause and call it a held expectation. The clause
closes the silent case; what is not done is the second pass.

**NO SCROLLBAR, AND THAT IS CONSTRAINT 294's SURVIVING HALF.** A thumb is dragged, and
press-then-move in a `files` row already begins a data-object drag whose session belongs to the
kernel (constraint 243). A wheel is aimed and carries no session, which is why it is the gesture
that landed first.

**THIS ROW HAS NOT BEEN OPENED IN FIREFOX.** The standing debt: four milestones have cost this
project a defect found by a human opening the page (175, 206, M11's constant-offset blur band, M12's
dpr-2 budget figure), and a wheel is the second input path after a resize grip whose delivery
differs by engine. `scripts/bidi.py` drives real trusted input and `www/m17.html` prints its own
log, so the gate exists — it has not been run.

---

## M17a — one landing desktop, one staging definition · done · 0.5 days

**IT IS M17a AND NOT M18, and the number matters.** `docs/PLAN-SHELL.md` §2 M18 is "keys that are
not bytes, and a row that opens" — a different row, with its own ABI and its own proof. This work
has no number of its own in that plan because it is not in it: it came out of a reader asking for
one landing page instead of a milestone to pick. The `a` suffix is this repo's existing spelling
for work that lands beside a numbered row rather than after it (M4a, M4b, M15a).

**A CONSOLIDATION, NOT A FEATURE.** It adds no syscall, no constraint and no pixel a milestone page
could not already show. What it removes is a second copy, and the ask it answers is a user's
sentence: *"we should have a singular landing page that is the actual desktop view, and it is always
up to date with the latest features. instead of having to load specific milestones."*

### What it closed

`www/index.html` was a 132-line capability preflight and `www/m14.html` was the desktop, so the
obvious URL was not the product — which inverts constraint 283 at the top level of the project. The
deeper defect was underneath it: `bootHost()` and `live()` in `www/m14.html` were the definition of
staging a desktop, and every other page carried its own copy. "Up to date with the latest features"
was therefore a promise kept by hand, and the failure mode of a hand-kept promise is silent: a
program that landed in one page's copy was simply absent from the rest, and nothing said so.

`www/shell.mjs` (405 lines) is the one definition now, page-side beside `www/pagekernel.mjs`:
`PROGRAMS` and `DESKTOP_HELP` as frozen data a milestone adds a row or a line to, `stageDesktop` as
the order a desktop is assembled in, and `requireIsolation`/`isolationFailure` as the abort gate
nineteen proof pages still paste by hand. It re-exports `gestureAsker`, `spawnProgram`, `until` and
`sleep` from `pagekernel.mjs` rather than redefining them — a second `gestureAsker` is a second
banner and a second handshake for `scripts/check.py` to agree with by hand, which is the same defect
one level down. It also enforces one ordering rule no copy could: `term` spawns `sh` by syscall, so
a program declaring `spawnsChildren` MUST be last in `programs`, and a bad list throws before the
kernel boots rather than racing.

`www/index.html` is 260 lines and is the preflight AND the desktop. Not a redirect to `m14.html`: a
redirect leaves two pages claiming to be the product, and the preflight's refusal path has to stay
reachable at the obvious URL. It publishes `globalThis.INDEX` from a classic pre-module script, so a
module parse error still publishes a state a driver can read. `www/m14.html` and `www/m17.html`
import `stageDesktop` for their live modes; `git diff --numstat 96dcf50 -- www/m14.html` is
`26 81`, which is the shape of the change — staging deleted, an import added.

### The proof

`scripts/check.py --only landing`, on `/www/index.html` with **no query string**, floor 17 in
`scripts/check_floors.json`. Measured: `[ ok ] landing m18 17 expectations 3.00s`, Chrome
158.0.8127.37 — one minor version ahead of the 157 every figure in `docs/CONSTRAINTS.md` was taken
on, which matters for nothing here because this check asserts no timing.

**THREE OF THE SEVENTEEN ARE DERIVED, which is what makes "always up to date" structural rather
than remembered.** Each reads a set out of the thing that moves when a feature lands:

| Clause | Derived from |
|---|---|
| the mount table carries every mount the kernel adds | `mounts.add("<path>"` in `src/kernel/kernel.mjs` — 6 today |
| the start menu lists every program /usr carries | `name: "bin/<prog>"` in `USR_ENTRIES`, `src/kernel/providerfs.mjs` — 33 today |
| every program that draws its own window has a row of its own | `OPENS_OWN_WINDOW` and `HIDDEN_FROM_MENU` in `src/bin/desktop.mjs` — 7 launchable today |

A fourth clicks each launchable row for real and asserts a window of its own came up. Two more are
constraint 283 from the product side: the page asked for no gesture, and **no query parameter can
select a mode** — asserted as the ABSENCE of `URLSearchParams`, `location.search` and `searchParams`
from every `<script>` in `www/index.html`. Every proof page carries one; the product must carry
none, so adding a query-string read here turns that clause red by design.

**Changing the SHAPE of any derivation point needs `_landing_facts`'s parser repointed; changing its
CONTENTS needs nothing.** That is the whole trade: a parser over the source of truth, instead of a
list in the check.

### The negative control

`scripts/check.py --negative launcher-stale` — re-runnable, and it edits no source file. It copies
the repository to a tmpdir (`repo_fixture`, new) and adds `taskmgr` to `HIDDEN_FROM_MENU` in the
SERVED copy of `src/bin/desktop.mjs`, so a program that is in `/usr/bin` and in `OPENS_OWN_WINDOW`
has no row in the start menu. It takes a served-bytes fixture rather than a query parameter for the
reason above: the product reads no control parameter, and giving it one would be giving it a proof
mode.

Measured: `landing came out fail as required, with 3 red and 14 intact`. The three are the derived
clauses, reporting `{'absent': ['taskmgr'], 'wanted': 32, 'shown': 34, 'published': 35}`. The
fourteen that held are the desktop still working — the preflight, the kernel, the taskbar, the orb,
the published icons, the mount table. **A check carrying a hand-written program list comes out GREEN
under this control**, because the list and the menu are wrong together, and that is the defect this
control exists to tell apart from a check that reads the launcher's own allowlist.

Its needle is the verbatim `new Set([NAME]);` in `src/bin/desktop.mjs`, and the fixture requires
EXACTLY ONE occurrence and refuses the run otherwise — so an edit that reflows that line breaks the
control loudly rather than silently.

### Firefox, with real trusted input

`python3 bench/shell-landing/firefox-landing.py` — `bench/m14-shell/firefox-drive.py` pointed at the
landing page, over `scripts/bidi.py`. It exists because `www/index.html` is now the ONE url a reader
opens, which makes it the worst place in the repository for the Chrome-only defect to happen a fifth
time (175, 206, M11's constant-offset blur band, M12's dpr-2 budget figure — every one shipped with
every Chrome expectation green and was found by a person opening the page).

Reported: exit 0, `taskbar=True orb=True icons=['Computer','Programs','Shared files','Terminal']`,
each icon double-clicked taking the window count 1 → 2 → 3 → 4 → 5, every icon's own click point
hit-tested as still reachable after each launch, and a start-menu row launching `cat` in a terminal.
Nothing in it reads a page global and nothing in it names a program: the icons are enumerated from
the DOM and the console row is the first one `src/bin/desktop.mjs` suffixed `"(in a terminal)"`, so
a program a later milestone publishes is covered the day it lands.

`--prove-failure` exits 0 and parks a window on the icon column: the `reachable` clause fires four
times while `desktop` stays green — a control that moves a NAMED subset, not one satisfied by any
failure. A second control is written down rather than wired: served `--no-isolation`, the run exits 1
with `preflight='fail'`, no taskbar, no orb, no icons and clauses 2-4 not run, which is the
preflight refusing and is the behaviour `www/index.html` must keep.

### What is not done

**THE OTHER NINETEEN PAGES STILL PASTE THE ISOLATION GATE.** `grep -ln crossOriginIsolated
www/*.html` names 20 files and only `www/index.html` reaches it through `requireIsolation`. The one
definition now exists, so each remaining copy is a deletion rather than a design question — but they
are proof pages and this round did not touch them.

**TWO `ALLOWED_404` ALLOWANCES ARE REPORTED DEAD** by both runs above: `/src/does-not-exist.mjs` and
`/www/shell.mjs`. The second is live only under `check_boot`'s `www/` root, where the landing page's
dynamic `import('/www/shell.mjs')` 404s, so a `--only landing` run cannot exercise it and the note
is the harness being honest rather than a defect. A full-suite run is what settles it.

**M17'S FIREFOX DEBT IS NOT PAID BY THIS ROW.** `www/m17.html` has still not been opened in a second
engine; `firefox-landing.py` drives the landing page, which stages no `files` wheel proof.

---

## M18 — keys that are not bytes, and a row that opens · code landed, proof RED

R4, R5, R6, R9, A3 and A4. A `WEV_KEY` may now carry a KEYSYM instead of bytes, a DOWN record may
carry a click count, and `files` has navigation and an activation verb — so a row opens and a list
can be walked with the keyboard. **No new syscall**: three additions to records that already exist.
**R5, R6, R9 and A3 are closed; R4 and A4 are closed in the KEYBOARD half only**, because R4 asks
for "double-click, **or** Enter on the focused row" and the double-click cannot arrive — which is
what the status table's **PARTIAL** is about and what the next paragraph names.
`docs/ABI.md` §Keys that are not bytes carries the shape and `docs/CONSTRAINTS.md` 299-301 the three
things it established. The wall-clock figure is not recorded for M17's reason: this row was written
as parallel slices in one session, so a single-developer number invented for the column would be
worse than the dash.

**IT IS NOT ✅ AND THE REASON IS ONE LINE OF A FILE NO M18 SLICE OWNED.** `scripts/check.py --only
m18` reports **38 expectations, 15 red**, and the cause is measured rather than argued — see §The
proof found a defect below. Everything the ABI, the program and the driver owed is landed and green;
the gesture that carries half the clauses cannot arrive.

### The measurement came first, and it is why the ABI has the shape it has

`docs/PLAN-SHELL.md` §M18 scheduled one measurement before any code: `a == 0` is the discriminator
between a key that is bytes and a key that is a keysym, and the hazard is a program that treats
`keyBytesOf`'s empty array as a printable key. `grep -rn keyBytesOf src/bin/` was run first.

| | measured |
| --- | --- |
| how many readers | **eight call sites across seven programs** — `files`, `term`, `editor`, `imgview`, `paint`, `taskmgr` and `winopen` (twice) |
| how many would misread an empty array | **none.** `imgview` and `paint` guard `length !== 1`; `winopen` and `files` on `length === 1`; `term` and `editor` on `length === 0`; `taskmgr` decodes to a string and compares against letters, where `[]` decodes to `""` and matches nothing; `winopen`'s `describe` spreads it into a display string and renders `''` |

So the discriminator was free and the plan's `mods`-bit fallback was never needed. Constraint 299
records it, including the half that is a DESIGN rule rather than a measurement: Enter, Tab and
Backspace stay BYTES, because `bytesForKey` already spells them 10, 9 and 127 and a keysym row for
any of them would take the key away from every program reading them today.

**WHICH IS ALSO WHY ENTER IS NOT THIS ROW'S A3 CLAUSE**, and the plan said so in advance. Enter
reaches a process on a tree where the keysym table does not exist, so an Enter assertion is green
with M18 unimplemented. The assertable pair is a driven **Down arrow moving the cursor off the row
the pointer last touched**, and Enter then opening **the row the arrow reached** — with the arrow
dropped, Enter re-opens the pointer's row and the clause fails by NAMING THE WRONG FILE. The
`notTheOther` grep over `/proc/<pid>/cmdline` is the reading that does it.

### Three driven proofs, 27 clauses, 38 expectations

`www/m18.html` is the desktop at its bare URL and the harness at `?proofs=1` (constraint 283), and
it asks for exactly **eleven gestures** — a click, two double-clicks, a header click, Down, Enter, a
header click, Alt+Left, a double-click, Backspace, Backspace. `check_m18` records **one expectation
per clause**, because the three controls name three overlapping subsets and a check recording "proof
1 passed" could not tell any of them apart.

| | proof | what it asserts |
| --- | --- | --- |
| 1 | the activation verb | a fixture tree `/tmp/m18` built by ordinary programs, listed without scrolling. A single click SELECTS and opens nothing — and its pair, that the click LANDED on the row it hit, because "it opened nothing" alone is satisfied by a window receiving no input. A double-click on the directory row re-lists the SAME window, the title names the child, and the cursor and selection reset. A double-click on a file row puts a new pid in `/proc` running the program the association names, ON THAT FILE — the program and the operand are separate greps, since a grep for `editor` alone passes for the right program opened on the wrong file |
| 2 | the cursor, which is A3 | the keyboard is aimed at the list; a header click clears the selection WITHOUT moving the cursor; a driven Down arrow moves the cursor and selects and scrolls nothing; Enter then spawns a pid whose cmdline names the ARROW's row and NOT the pointer's. Every key `isTrusted`, and exactly two of them reached the process as keysyms |
| 3 | Back, over two different mechanisms | Alt+Left is a KEYSYM with `WMOD_ALT` riding the record; Backspace is a BYTE, because Windows 7 binds Backspace to Back and has no Up button. Both return the window to the parent, a third Back at the bottom is REFUSED BY NAME and counted, and the program's `backs`/`relists`/`history`/`activations` are asserted as arithmetic rather than as "it refused" |

### The proof found a defect, in a file no M18 slice owned, and reported RED rather than green

**`WPTR_CLICK2` NEVER ARRIVES, IN EITHER ENGINE, FOR ANY DRIVER OR BY HAND.** `src/wm/winhost.mjs`
builds the DOWN record inside a `pointerdown` listener and reads the click count from that event's
`detail` (`src/wm/winhost.mjs:754`), where a pointer event carries no click count
([Pointer Events Level 3](https://www.w3.org/TR/pointerevents3/); constraint 300 records which half
of that was measured here and which was read).
`bench/m18-keys/clickcount.py` takes a pointer capture exactly as `#wirePointer` takes one and
prints `detail` per event kind for both presses of a driven double-click:

| event | Firefox 156 | Chrome |
| --- | --- | --- |
| `pointerdown` | `[0, 0]` | `[0, 0]` |
| `mousedown` | `[1, 2]` | `[1, 2]` |
| `mouseup` | `[1, 2]` | `[1, 2]` |
| `click` | `[1, 2]` | `[1, 2]` |
| `dblclick` | `[2]` | `[2]` |

So the count exists and the record cannot reach it. The cost, measured:

- `scripts/check.py --only m18` → **`[FAIL] m18 38 expectations 13.98s`**, 15 red. `files`' own exit
  account reads `presses: 7, dblclicks: 0, relists: 0, backs: 0, activations: 1`.
- `bench/m18-keys/firefox-keys.py` → **4 ok, 1 BAD**, the BAD naming the file, the line and the
  measurement. It falls back to Enter so the three clauses behind the double-click still run.
- Two of the three negative controls **REFUSE TO SCORE** rather than report a number, because they
  are declared against the world the fix produces: `--negative no-handler-table` reports **7
  expectation(s) about the control itself unmet** and `--negative keysym-as-byte` **9**, each naming
  the clauses it claims to hold and cannot. That is `Expect(held=..)` doing its job.

**THE KEYSYM HALF IS GREEN END TO END**, which is what makes the red half a located defect rather
than a milestone that does not work: the driven Down arrow moves the cursor, `keysyms: 2` reaches
the process, every key is trusted, Enter spawns, Backspace goes back, the refusal is named and
counted, and a single click selects without opening. 23 of 38 pass.

**THE FIX IS A LISTENER AND NOT AN ALGORITHM**, verified in both engines: keep `pointerdown` for
`setPointerCapture` and `el.focus()`, and send `send(WPTR_DOWN | clickBits(e), e)` from a
`mousedown` listener on the same element. `send` reads only `clientX/clientY/buttons/modifiers`, all
present on a MouseEvent, and `pointerdown` fires before `mousedown`, so the DOWN-then-UP record
order is unchanged. Over a patched copy of the tree all 38 pass and all three controls score.

### Three controls, all three SERVED BYTES, and that is a property of the worlds

| control | world | state |
| --- | --- | --- |
| `one-click-opens` | `clickBits` pinned at a count of 2, so every DOWN record carries `WPTR_CLICK2` and a single click activates. Measured `dblclicks: 9, activations: 8`, six spawned editors against the correct run's 3, 4 and 2 | **wired**, `repo_fixture`. Scores **8 red / 30 intact**, verbatim from the run: `m18 came out fail as required, with 8 red and 30 intact`. The plan names ONE of the eight, `and it opened nothing`, and its PAIR holds |
| `no-handler-table` | `OPENS_FILES` emptied, so no extension has a program and `files` refuses BY THE ROW'S OWN NAME into `account.refusals` | **wired**, `repo_fixture`. Declared at **9 red / 29 intact**; REFUSES on the landed tree, naming 7 held clauses it cannot have |
| `keysym-as-byte` | the host's one call into `#keys` packs the keysym into the BYTE field. The plan's third world, in its words | **wired**, `repo_fixture`. Declared at **8 red / 30 intact**; REFUSES on the landed tree, naming 9. The half that must HOLD is the plan's own: every BYTE key — Enter, Backspace, the named refusal, the click counts |

**NONE OF THE THREE IS A QUERY PARAMETER, AND THE PAGE HAS A CLAUSE SAYING SO.** Each world lives in
a file `www/m18.html` does not own — `clickBits` and the `keydown` listener in `src/wm/winhost.mjs`,
`OPENS_FILES` in `src/libos/std.mjs` — so all three are `repo_fixture` patches, the hook
`launcher-stale` introduced. `the page takes no control parameter` is a registered expectation,
because a flag nobody consumes is a GREEN RUN OVER AN UNMODIFIED WORLD and `www/m17.html` measured
exactly that twice. Each fixture's needle is verified to occur **exactly once** before it is applied,
so a slice editing those files gets a loud gate failure rather than a silent no-op.

### The driver owed two things, and both were ADDED rather than worked around in the page

| | what was missing | how it failed |
| --- | --- | --- |
| `scripts/check.py` | `_perform_gesture`'s `key` branch dropped `modifiers`, which every MOUSE branch already read | Alt+Left arrives as a BARE Left, which `src/bin/files.mjs` ignores on purpose — so the clause goes red rather than passing on a gesture nobody made |
| `scripts/cdp.py` | no `Backspace` row in `KEYS`; `press` had only `shift` | `CDPError: no virtual key code recorded for 'Backspace'` — it raises rather than pressing nothing |

`Session.press(key, *, shift=False, modifiers=0)` now takes Chrome's own bitmask (Alt 1, Ctrl 2,
Meta 4, Shift 8), and the `Backspace` row carries **no inserted text** deliberately, so
`_event_type_for_key` sends `rawKeyDown` and `bytesForKey` makes byte 127 off `event.key` alone. No
Home/End/Page rows were added: nothing drives them, and a row for a case that does not exist is the
parameter `CLAUDE.md` forbids.

### Firefox was driven with real keys, and `scripts/bidi.py` can press one now

`bench/m18-keys/firefox-keys.py` is the second-engine gate, and it exists because driving Chrome
only has cost this project five milestones. Run on the landing desktop at **dpr 1**:

```
ok   a single click on 'note.txt' opened nothing and selected it (cursor 'note.txt')
ok   Backspace went back to 'files — /tmp/m18ff', rows ['sub', 'note.txt']
ok   a real Down arrow moved the cursor 'inner.txt' -> 'other.txt'
ok   Enter opened the row the ARROW reached: ['editor — /tmp/m18ff/sub/other.txt', 'editor — tools']
BAD  [relist] a DOUBLE click on the `sub` row did not re-list the window
```

`--prove-failure` substitutes `j` for the Down arrow and reports `the proof succeeded: 'j' in place
of the Down arrow fired 2 of the arrow, enter clause(s), and one-click, back stayed green` — so the
gate has been seen to fail, and to fail on the clauses it is about and not on its neighbours.

**`scripts/bidi.py` GAINED A KEYBOARD**: `KEYS` (18 named keys → the WebDriver private-use code
points), `Firefox.keys(actions)` and `Firefox.press(name, *, alt, ctrl, shift, meta, times)`.
`python3 scripts/bidi.py` asserts the `key` each of the 14 non-modifier rows delivers, that each is
`isTrusted`, and that `alt=True` arrives as `altKey` — verified by running it, because a wrong code
point is a working press of a DIFFERENT key with no error anywhere. `type_keys` is unchanged in
behaviour and now delegates to `keys()`.

### What is not done

**ONE LISTENER MOVE, AND THE ROW IS ✅.** `src/wm/winhost.mjs:754`, `pointerdown` → `mousedown` for
the DOWN record's click bits. Until it lands: 15 red of 38, two controls refusing, one BAD clause in
Firefox, and `bench/m18-keys/firefox-keys.py` carries `"relist"` OUT of its `KEPT_TAGS` with the
reason written at the declaration — **putting it back is the edit that run owes** when the fix
lands.

**THREE OF PROOF 3'S GREEN CLAUSES ARE VACUOUS IN THIS WORLD, AND THAT IS WORTH KNOWING BEFORE THE
FIX IS READ AS A NO-OP.** `altLeftWentBack`, `backspaceWentBack` and `theWindowSurvivedTheRefusal`
each assert that the row set after a Back equals the ROOT's, and the window never left the root — so
they are satisfied by a Back that was refused. Their pair, `theDirectoryWasEnteredAgain`, is the
clause that goes red, which is the same two-clause discipline the single-click pair uses. The
control that turns `altLeftWentBack` on its own is `keysym-as-byte`, and it can only be scored on
the fixed tree.

**TWO LANDED COMMENTS OVERSTATE WHO EATS AN ARROW.** `src/abi.mjs`'s keysym block and
`src/bin/taskmgr.mjs:578` both say a process never sees an arrow because `src/wm/window.mjs` binds
it to move and snap the window. That binding is on the **title bar** —
`src/wm/window.mjs:286`, `bar.addEventListener("keydown", …)` — so a window whose SURFACE has focus
does receive arrows, which is exactly what both this row's proofs measure. The comments are a later
slice's to amend; the ABI is unaffected.

**`editor` AND `taskmgr` DID NOT INHERIT ARROW KEYS, ONLY THE DELIVERY OF THEM.** `grep -rn
keysymOf src/bin/` names `src/bin/files.mjs` and nothing else, so no other program reacts to one
yet. `docs/PLAN-SHELL.md` §M18 predicted otherwise and now carries the correction.

**IT RUNS AT ONE RATIO**, `VIEWPORT_SCALE` 2.0, with the ratio asserted as a clause of its own —
every row and ring reading on the page is a CSS-px box converted by a scale measured off the canvas,
and a figure labelled with a ratio it was not taken at is what cost M11 and M12 a milestone each
(constraint 264). Firefox covers dpr 1, but by its own five clauses and not by the registered suite.

**NO `controls.py` AND NO `probe.mjs` BESIDE THIS ROW'S BENCH.** `bench/m18-keys/` carries the
second-engine gate and the click-count measurement; the keysym codec's own coverage is
`src/abi.mjs`'s `selfTest`, which asserts the table's density, both directions of the disjointness
and the out-of-range case at module load.

**`README.md` STILL SAYS 298 CONSTRAINTS.** `CLAUDE.md` is updated in all three places it carries
the count; `README.md:59` is outside this slice's files and is owed 301.

## M19 — details, sort, selection, hover · done

R7, R11, R12, R13, R20's measured half, A5, A8 and A12. `files` is a Details view: four columns, a
header click that sorts, an anchor-based selection, a rubber band, and an `lstat` paid for **every**
row including a directory. `taskmgr` has the same selection rules and a lit row. A buttonless move
now REACHES a program, a `pointerleave` clears it, a process may ask for a cursor, and `/dev/advance`
publishes the glyph widths a column could be fitted from. **One new `win_set` selector and no new
syscall.** `docs/ABI.md` §The hover, the cursor, the ellipsis and the advance table carries the
shape; `docs/CONSTRAINTS.md` 302-305 what it established, and 223 is the constraint it reversed. The
wall-clock figure is not recorded for M17's and M18's reason: this row was written as parallel
slices in one session, so a single-developer number invented for the column would be worse than the
dash.

### The measurement came first, and this time it changed the design

`docs/PLAN-SHELL.md` §M19 scheduled one question before the code: is a published advance table close
enough to the renderer's real font to lay out a column? `bench/m19-advance/` answered it by replaying
a real `DL_TEXT` op through `src/wm/surface.mjs`'s own `Surface` and measuring **in the context the
renderer left** — the font string appears nowhere in the measurement path, so a table that agreed
with a font the renderer does not use could not pass. 95 code points × 4 variants × 17 sizes, Chrome
158 and Firefox 156, each at dpr 1 / 1.5 / 2.

| clause | verdict |
| --- | --- |
| `delivery` | green — all six worlds reported |
| `coupling` | green — 408 cells, 0 mismatches between the renderer's normalised `font` and the declared stack |
| `cross-world` | green — one table serves both engines and all three ratios to **0.4522 px**, inside the plan's 0.5 px |
| `ratio-independence` | green — **0.0000 px** within one engine across dpr 1 / 1.5 / 2 |
| `kerning-mono` | green — **0.0000 px** over 2,448 samples, and again over 1,152 more in a second sweep at 26–48 px |
| `kerning-proportional` | **RED, and that is the finding** — worst **13.2147 px**, signed range **−13.2147 .. +0.0000** |
| `scaled-table` | unscored — scaling one row by size errs **1.6768 px**, which is why the table is per-size |

**THE VERDICT SPLIT BY FAMILY AND THE ERROR HAS ONE SIGN.** A monospaced column can be fitted
EXACTLY; a proportional one cannot be fitted to 0.5 px, because the renderer kerns — but `sum >=
measured` always, so a summed width is a strict UPPER bound. That permits "will this definitely
fit?" and forbids "exactly how wide is this?", and it is why a program must not pre-cut a run: its
own cut would be taken on a figure up to **8.555%** too wide and would truncate text that fits.
`DLT_ELLIPSIS` therefore puts the truncation in the RENDERER, which has the real font. Constraint
302 carries the whole table.

**AND THE TABLE IS ENGINE-SHAPED, NOT RATIO-SHAPED, WHICH IS THE OPPOSITE OF WHAT THIS PROJECT'S
BILLS PREDICTED.** Constraints 264 and 297 and M11's blur band are each a figure that was right at
one ratio and wrong at another; indexing this table in SURFACE px — the unit `DL_TEXT`'s `a2` already
carries, and the space `measureText` runs in — makes the ratio dimension vanish. Exactly one of the
95 code points disagrees between engines by more than 0.05 px: the SPACE, worst 0.4522 px at 20 px.
The largest of the other 94 is **0.0208 px**.

**`TEXT_SIZES` HAD TO BE DECLARED BECAUSE THE RENDERER HAS NO CLOSED SET**, and deriving it cost one
wrong answer: `Math.round` is half-UP, Python's `round` is half-to-EVEN, so 11 CSS px at dpr 1.5 is
JS 17 and Python 16. The set contains **17, not 16**. A Python-derived set would publish a row
nothing draws at and omit one two programs do, silently, because an undeclared size falls back by
design (constraint 303).

### Constraint 223 is reversed on a measurement, and the prediction it made was TRUE

223 said "A HOVER IS NOT SENT" on the argument that a second of hovering would overflow a 256-record
queue. `bench/m19-hover/` drove 500 buttonless moves into one `files` window in three worlds, each
served from its own patched COPY of the tree, against a draining program AND a held one — because
223's sentence is about "a queue the process is being asked to drain" and only a held program can
reach the cap.

| 500 moves into a program that is NOT draining | `queued` | `coalesced` | `dropped` | ring |
| --- | --- | --- | --- | --- |
| appended, one record per move | +501 | +0 | **+247** | 256 of 256 |
| tail-replaced | +2 | **+499** | +0 | 4 of 256 |

**SO THE OVERFLOW WAS REAL AND THE REMEDY WAS WRONG.** 49% of the stream lost, which is 223's
arithmetic confirmed; tail replacement loses none of it. A DRAINING program loses nothing either way
and coalesces nothing, because every record goes to a parked reader and there is no tail — which is
why a clause about the coalescing MUST use `files --no-drain`, M17's lesson a second time. Confirmed
in Firefox 156 with real trusted input at **2.7× the stream rate** and identical counts (`dropped
+246`, `coalesced +499`), so the figure is a COUNT and not a rate. The old text is kept in 223 rather
than deleted, the way `docs/DECISIONS.md` §Corrections keeps its two.

### Five driven proofs, 49 clauses, 60 expectations, one 20.3 s run

`www/m19.html` is the desktop at its bare URL and the harness at `?proofs=1` (constraint 283). It
asks for **exactly 56 gestures** — fifteen in `drive`, a warm-up, and a 40-sample hover stream — and
the count is asserted EXACTLY rather than as a floor, because the stream is 41 of the 56 and a stream
cut short is the one way the page could publish a coalescing figure over fewer samples than it
claims. **No new gesture kind is owed**, unlike M17 and M18: `click`, `hover`, `press`, `move` and
`release` are all already in `scripts/check.py`'s `_perform_gesture`.

| | proof | what it asserts |
| --- | --- | --- |
| 1 | `sort`, 12 clauses | a header click sorts, a second reverses, the caret names the column it sits over and turns over with it, the names ascend inside each tie BOTH ways, directories stay first in all three listings, and every cell found a column. The sort column is `type` and not `name`, because the FIRST press on the default column is a choice and not a reversal |
| 2 | `cells`, 6 clauses | a folder has no Size cell **and does have a Date cell with a real stamp** — the second half is what proves the directory `lstat` is paid — plus `stats`/`dirStats` as arithmetic, and the account agreeing with the display list the page replayed |
| 3 | `hover`, 18 clauses | nothing lit before the hover; a buttonless move lights a row and a second moves the light; the light is NOT a selection; a `pointerleave` clears it; then a 40-sample stream into a HELD program with `queued` standing still, `coalesced` rising by the whole stream, `/proc` publishing the same numbers, and the resumed program reading ONE record |
| 4 | `select`, 6 clauses | a plain click selects one row, Shift selects the range in LAYOUT order, Ctrl adds without replacing and moves the anchor, the program agrees about its own set, and the selection is not the light |
| 5 | `band`, 7 clauses | a rubber band from empty space crosses rows and selects what it crossed, is already selecting WHILE open, starts no drag — and a press on a ROW does start one. The arbitration is the assertion |

The other eleven expectations are the preamble and the envelope: isolation on the page and in the
kernel, no kernel error, no process faulted, **the ratio the run asked for** (constraint 264), the
exact gesture count, the controls in force matching the document, the page's own verdict, and
COOP/COEP plus the document actually served.

**THE FIXTURE IS BUILT BY REAL PROGRAMS** — `rm -r -f`, `mkdir -p`, five `cp` from `/usr/share` and
a `touch` — into `/tmp/m19`: 2 directories and 6 files over 4 distinct type cells with a 3-row
`.txt` tie, which is what gives `--stable-sort-off` something to disturb. **It is under `/tmp` and
not `/usr` deliberately**: a provider or synth inode publishes mtime 0, so on `/usr` the folder's
Date cell reads the unknown mark with or without the control and the clause would be about the mount
rather than about the call. Measured.

### Five controls, each moving its own named subset, all five re-run

| control | world | measured |
| --- | --- | --- |
| `stable-sort-off` | the comparator's third term follows the sort's DIRECTION instead of staying ascending | **2 red / 58 intact** |
| `folders-last` | the primary term is inverted, so directories come after files | **2 red / 58 intact** |
| `no-dir-stat` | the `lstat` goes back inside `if (!isDir)`, where it sat before M19 | **3 red / 57 intact** |
| `band-from-row` | every press arms a band, a row's included, so no drag session ever begins | **2 red / 58 intact** |
| `no-hover-coalesce` | the kernel APPENDS a buttonless move instead of replacing the tail one | **4 red / 56 intact** |

Verbatim from the five runs: `m19 came out fail as required, with 2 and 58`, `2 and 58`, `3 and 57`,
`2 and 58`, `4 and 56`. `held` is DERIVED by `held_rest` and never listed, so a clause added to the
check is held by default and the first control run says so if it is not.

**FOUR OF THE FIVE ARRIVE ON ARGV AND ONE DOES NOT, AND THAT ONE IS A DEBT.** The comparator, the
folder order, the directory `stat` and the band arbitration are the PROGRAM's, so the page passes
`--stable-sort-off`, `--folders-last`, `--no-dir-stat` and `--band-from-row` to BOTH `files` spawns —
a control applied to one fixture and not the other is a page running two worlds at once.
`no-hover-coalesce` is a KERNEL world and `src/kernel/wins.mjs` exports `setHoverCoalesce`, but no
`cfg.noHoverCoalesce` branch in `src/kernel/kernel.mjs` calls it, so the control is a `repo_fixture`
that patches `let hoverCoalesce = true;` in a SERVED COPY. The needle is a single exact occurrence,
so a rename makes the fixture refuse loudly rather than patch nothing. **It should be re-pointed at
`query=(("no_hover_coalesce","1"),)` with `repo_fixture=None` when that branch lands** — see §What is
owed.

**AND THE PAGE MEASURES WHETHER ITS WORLD ARRIVED.** `no_hover_coalesce=1` is handed to the page as
well as to the fixture, which arms a fail-closed guard: the page throws with the address if the
appending kernel did not arrive. Two independent readings of "the control took" — the fixture's
occurrence count and the page's own measurement — because a page that merely passed the key would
report green proofs over an unmodified kernel with the kernel's coalescing silently credited to the
control.

### The second engine, and what it is a gate on

`bench/m19-details/firefox-details.py` drives Firefox 156 over `scripts/bidi.py` with real trusted
input on the LANDING page — not the proof page — so it is a gate on the path a reader takes
(constraint 301). Six clauses: `sort`, `reverse`, `range`, `hover`, `hover-moved`, `leave`. Its two
controls name their own subsets and the run prints them: `held-button` fires the three hover clauses
and keeps the three order ones; `stable-sort-off` fires `reverse` alone, keeps the rest, and declares
`range` UNSCOPED — the gesture works, the names it selects are the control's.

**IT NEEDED NO NEW `scripts/bidi.py` METHOD, and the one thing worth carrying forward is how a
modified click is delivered**: Shift+click is ONE `input.performActions` with a `key` source and a
`pointer` source in lockstep, not two calls. Verified delivering the modifier.

**AND FIREFOX AT A CHOSEN RATIO IS AVAILABLE NOW.**
`browsingContext.setViewport` with `devicePixelRatio` is honoured by Firefox 156, verified by reading
`devicePixelRatio` back off the page at 1, 1.5 and 2 — which is how `bench/m19-advance/probe.py`
covered three ratios in a second engine. `CLAUDE.md`'s "Firefox renders at dpr 1 on this machine" is
true of its DEFAULT and is no longer a limit. `scripts/bidi.py` does not wrap it; a later slice may.

### What is owed, in files no M19 slice owned

Each of these is landed-adjacent rather than broken: the suite is green with all of them
outstanding, and each has an address.

1. **`src/libos/syscall.mjs` has no `winSetCursor` stub**, so `WIN_SET_CURSOR` is reachable from the
   kernel and from the page and from **no program**. The kernel's half is complete
   (`WinMgr.setCursor`, -EINVAL above `WCUR_MAX`, -EHOSTGONE for a dead host, 0-and-silent on a
   repeat) and `src/wm/winhost.mjs` renders `WCUR_CSS[v]`, so what is missing is the three-line
   stub beside `winSetRole`.
2. **`src/kernel/kernel.mjs` has no `cfg.noHoverCoalesce` branch**, beside `cfg.noWheelCoalesce` at
   `:1705`. Until it lands, `--negative no-hover-coalesce` reaches its world by served bytes rather
   than through the kernel's own declared interface.
3. **`src/wm/surface.mjs` does not honour `a5`**, so `DLT_ELLIPSIS` is emitted by every `files` cell
   and ignored by the renderer: a long name still overflows into the Date column. The ABI half is
   complete and the program must not work around it — a program-side cut is exactly what constraint
   302 forbids.
4. **`UI_FAMILY` and `MONO_FAMILY` have their one definition in `src/abi.mjs` and two copies
   remain**: `src/wm/surface.mjs:26-27` and `src/wm/taskbar.mjs:95`. `bench/m19-advance/probe.py`
   reads the pair out of `src/wm/surface.mjs` BY REGEX at run time and fails loudly if either stops
   being a quoted const, which is the measurement waiting for the import.
5. **`bench/m19-hover/probe.py` IS STALE AS A CONTROL RIG, though its published measurement stands.**
   Its `append` world removes only winhost's `if (!e.buttons) return;` — and the kernel coalesces by
   default now, so that world no longer appends and its own overflow clause cannot turn. Its
   `coalesce` world inserts a second `pushPointer` whose later real definition wins, so the inserted
   copy is dead. Both worlds should be produced by `setHoverCoalesce(false)` once item 2 lands. It is
   the RE-RUN that would mislead, not the numbers in `results.json`.
6. **`bench/m3-synth/probe.mjs:154` expects `/dev` to list three devices** and it now lists four. It
   is an unregistered node probe that was **already failing two other clauses before M19** —
   `/proc` has carried `dataobj` since M10 and the `O_CREAT` refusal no longer throws — so M19 adds
   a third stale line to a probe nothing gates on.
7. **`README.md:59` says 298 constraints** and is owed 305. It was owed 301 by M18 and is still not
   in a slice's file list.
8. **`bench/m19-page/__pycache__/` is a committed-adjacent build artifact** from importing
   `probe.py` as a module. Nothing reads it.

### What is NOT done

**NOTHING READS `/dev/advance` YET.** The device, the codec, the decoder and `advanceWidth` all
exist and no program calls them: `src/bin/files.mjs` cites the measurement in three comments and
reads the table nowhere, deliberately — a content-fitted column would be surface-px-indexed and so
ratio-shaped, which is the defect class that cost M11, M12 and M16. The first reader is a later
row's, and R30 is what it buys.

**THE CURSOR IS NOT USED BY ANY PROGRAM**, for item 1's reason. `taskmgr`'s and `files`' hover does
not change the pointer.

**THE REGISTERED SUITE RUNS AT ONE RATIO**, `VIEWPORT_SCALE` 2.0, with the ratio asserted as a clause
of its own. Firefox covers dpr 1, by its own six clauses and not by the suite — except in
`bench/m19-advance/`, which is the first gate in this project to drive a second engine at three
chosen ratios.

## M19a — the session is a writable copy of the read-only base · done · 0.5 days

`docs/DECISIONS.md` D40, in the owner's words: *"i would like all operating systems to be a copy of
the read only base. then each session can be modified freely."* `/usr` and `/bench` are
`FS_PROVIDER` with `MNT_RO` and `mutErrno: "EROFS"` — the read-only BASE, which is what they already
resemble: install media. `src/kernel/seed.mjs` copies that base into the writable journaled volume
**once**, under `/Users/Default`, and the session works on the copy. **No syscall, no errno and no
record**, so `docs/ABI.md` is unchanged.

### What it closed, and what stops being true

`docs/PRD-SHELL.md` §10.1 asked what Delete does when the volume is mounted read-only and left it to
a human. **It is answered by removing the case rather than handling it**: nothing a reader reaches is
read-only any more, so M20's New folder, rename, Delete and paste need no read-only branch at all.
`src/bin/files.mjs` opened `/usr/share` — `EROFS` — so every mutating verb M20 is about to add was
unreachable from the one directory the file manager showed. The desktop's third icon was labelled
`Shared files` on that same mount: the row a reader was most likely to press was the one where
nothing could be deleted.

Three paths that each restated a landing directory now read one: `src/bin/files.mjs` with no operand
and `src/bin/desktop.mjs`'s folder row both go through `std.sessionDir(env)`, and `www/shell.mjs`
passes no path at all. `DEFAULT_DIR = "/usr/share"` and `DESK_DIR = "/desktop"` are gone, and the
desktop folder is `${sessionDir}/Desktop` resolved **per publish**, because `Refresh` is this ABI's
whole answer to having no inotify and a cached `stat` is exactly the fact that goes stale.

### The gate is three conjuncts, and six mount worlds say why none is spare

`bench/m19a-seed/probe.mjs` drives the **real** `src/kernel/store.mjs` through a mount-only I/O
surface over a `Map`, under plain Node, and scores one expression against six worlds — 21 clauses,
all green:

    store.report.mountable === MOUNT_FRESH && store.mode === MOUNT_RW && !!store.vfs

| world | `mountable` | `mode` | `vfs` | seeds |
| --- | --- | --- | --- | --- |
| `fresh` | `fresh` | `rw` | yes | **yes — the only one** |
| `populated` | `rw` | `rw` | yes | no |
| `refused` | `refuse` | `refuse` | no | no |
| `floor-unknown` | `ro` | `ro` | **yes** | no |
| `sb-write-failed` | `ro` | `ro` | yes | no |
| `no-boot-lock` | `ro` | `ro` | no | no |

**`floor-unknown` IS THE ROW THAT EARNS THE SECOND CONJUNCT.** It is a FRESH volume whose
blob-directory listing refused, so `Store.mount` overwrites `report.mountable` to `MOUNT_RO`
(`store.mjs:221-224`; `:254` is the same for a refused initial superblock) — a gate written on
`fsck()`'s own answer admits it. And after a successful fresh mount `mode` is `rw` **exactly as it is
for a populated volume** (`:258`, `:276`), so `mode` alone admits the volume constraint 28 is about.
`no-boot-lock` returns a report with no VFS at all (`:184-192`).

**`node bench/m19a-seed/probe.mjs --control` substitutes `!store.readOnly`** — the expression a
reader reaches for first — and the run reports `control: the naive gate seeds ["populated"] as well
as fresh`, 19 of 21 clauses. That is constraint 28's defect through a new door, as a run. Constraint
306 carries the whole of it.

**AND THE SEEDED TREE'S JOURNAL WAS FUZZED BEFORE THE KERNEL WROTE ONE.** The seed's actual op stream
is 82 records / 7,762 bytes; replayed at **every one of 7,763 truncations** (7,763 ok, 0 crashes, 0
divergent — every prefix builds a PREFIX of the tree and never a different one) and **1,109 bit
flips** (1,109 refused, 0 indistinguishable), with the tree compared against the writer's 43 paths.
`scripts/fsfuzz.py` was re-run beside it.

### What the copy costs, measured three ways and not conflated

| what | harness | figure |
| --- | --- | --- |
| the copy in userland, per-file `fsync` | `bench/m19a-seed/probe.py`, headless Chrome 158, 3 runs | **208–248 ms** |
| the same copy, no per-file `fsync` | same | **131–164 ms** |
| the kernel's own seed, on a product boot | `bench/m19a-seed-firefox/firefox-session.py`, Firefox 156, dpr 1 | **442 ms**, self-timed in `seed.ms` |
| the base | `USR_ENTRIES` + a walk inside a process | **39 files, 4 directories, 42 chunks at `MAX_INLINE`**, largest 177,933 B (`include/abi.mjs`) |

**THE PER-FILE `fsync` IS 95 ms OF THE 247 AND IS NOT SPENT.** Constraint 23's flush points are
`fsync`, snapshot and idle, and `closeFd` already publishes the generation — so each file is created
`O_EXCL`, written, closed, and the boot's only flush is ONE `writeSnapshot`, which is what makes the
next boot mount from a slot instead of replaying the copy's whole journal. The seed is still plainly visible at
boot; that is the cost and it is stated rather than smoothed.

**THE PLAIN READING OF CONSTRAINT 22 IS WRONG FOR A COPY.** `openFd` on a file the same call just
created resolves at generation 0, so no `IO_BLOB_OPEN` is taken and no `createSyncAccessHandle` with
it; `copyUp` creates the handle on the FIRST WRITE. Measured over 39 files: open **0.21 ms** mean,
first write **2.72 ms** mean (2.38 median, 8.39 max), later chunks **0.14 ms**. An implementation
that budgets 22's 495 µs to `open` mis-attributes its own slow path.

**`bytes` IS NOT A CONSTANT AND IS NOT ASSERTED AS ONE.** `USR_ENTRIES` maps mount names onto this
repository's own source files, so the total is the live size of the source tree: **623,827** at the
commit the bench measured and **627,911** on the working tree, the 4,084-byte gap being M19a's own
edits to three files that are themselves rows of the base. `check_m19a` asserts `files === 39` — a
table LENGTH — and derives the byte and chunk totals from two independent readings.

### Five proofs, 34 clauses, 44 expectations, and three kernels against one volume in one load

`www/m19a.html` is a live desktop at its bare URL and the harness at `?proofs=1` (constraint 283).
The OPFS is one per ORIGIN, so the page **wipes it from the page** and then boots three kernels
against the same volume in one load — fresh, populated, and one whose three superblock slots it has
corrupted in place. The wipe is never done by a kernel: a kernel that could wipe the volume is a
kernel with a reseed path in it. `the page wiped the volume before it measured anything` is the
anti-vacuity for boot 1.

| | proof | what it asserts |
| --- | --- | --- |
| 1 | `seeded`, 9 clauses | a fresh volume seeded; it landed where userland opens; 39 files and 6 directories by the kernel's count, by a walk of the base inside a process, and by a chunk count DERIVED from `MAX_INLINE`; the four base directories are present and really are directories; and every copied file is byte-identical to the base |
| 2 | `writable`, 5 clauses | a file can be created in the copy, reads back as a regular file **with the owner write bit set**, holds its bytes through a real `read(2)`, can be deleted, and is then gone. Five and not one, because "the copy is writable" failing says nothing about which verb M20 would find broken |
| 3 | `base`, 6 clauses | the base's bytes are unchanged, the copy carries a write bit the base does not, and a `mkdir`, a create and a delete in the base each refuse **separately** with the errno asserted BY NAME — plus the base's mountpoint is still a directory on the volume beneath it |
| 4 | `persists`, 7 clauses | a second boot did not copy again, says WHY, copied nothing, **the edit the first boot made survived**, the other 38 files are still the base's bytes, a second copy over the tree refuses EEXIST by name having written nothing, and no half-copy was left |
| 5 | `refused`, 7 clauses | all three superblock slots really were corrupted (the anti-vacuity, and it is first for that reason), the volume refuses to mount, no seed ran, it names no destination, the report says the volume did not mount, and the volume itself was not written |

**THE PERSISTENCE CLAUSE CANNOT PASS ON A VOLUME NOBODY WROTE**, which is the trap in any two-boot
proof. The edit is a DIFFERENT base file's bytes `cp`'d over a seeded one, so the surviving length is
a number the seed never writes at that path. A clause the seed itself could satisfy proves nothing
about the second boot.

**NO GESTURE IS ASKED FOR**, unlike every page since M13, and that is not a gap: a seeded tree and an
unseeded one are not the same picture — `ls` answers ENOENT — so there is nothing here a screenshot
could be mistaken for. Every reading comes back through a PROCESS's result row: `ls` returns
`listed`, `stat` returns `rows`, `wc` returns a `total` read to end of file through a real `read(2)`,
`rm` returns `files`, and `bench/m19a-seed/program.mjs`'s `verify` returns a byte-for-byte comparison
of all 39 files.

The other ten expectations are the preamble and the envelope: isolation on the page and in the
kernel, no kernel error, **no process faulted** (about 20 programs run to completion across the three
boots, and a process that faulted during its own init reads downstream as "the call returned
nothing"), the controls in force matching the document, the wipe, the page's own verdict, and
COOP/COEP plus the document actually served.

### Three controls, each moving its own named subset, all three re-run

| control | world | measured |
| --- | --- | --- |
| `no-seed` | `cfg.noSeed`, a DECLARED boot key on a query string: the copy is skipped, so `files` falls back to `/usr/share` | **19 red / 25 intact** |
| `reseed-always` | constraint 28's defect restored in the SERVED copy of `src/kernel/seed.mjs`: the freshness conjunct goes AND the destination is moved aside before the rename | **6 red / 38 intact** |
| `seed-moves-base` | the seed `rmdir`s the base's mountpoint once it has copied it — the plausible tidy-up, and exactly the difference between a move and a copy | **2 red / 42 intact** |

**`no-seed` IS AN OPT-OUT AND IS DELIBERATELY NOT BENCH-GATED**, so the world D40 removes is
re-runnable from a URL without a source edit, and the product keeps the seed by default — a feature a
page has to remember to request is a promise kept by hand. **What it leaves standing is the
informative half:** clause 3 survives almost whole (the base's read-only-ness has nothing to do with
the copy, which is what clause 3 claims) and clause 5 survives entirely.

**`reseed-always` NEEDED TWO PATCHES, AND THAT IS A FINDING RATHER THAN BELT-AND-BRACES.** Measured:
dropping the gate ALONE loses no data. The seed stages its copy under `SEED_STAGING` and publishes it
with ONE rename, and `VFS.rename` answers ENOTEMPTY onto a non-empty directory (`src/fs/vfs.mjs:663`)
— so an ungated second seed copies 39 files, fails the rename, rolls back and leaves the tree alone.
The staging-and-rename design is a **second guard nobody wrote it to be**, and a one-patch control
would have turned only the two clauses that read the report while `the edit made on the first boot
SURVIVED` stayed coupled to nothing.

**A WRITABLE BASE IS NOT EXPRESSIBLE, AND THAT WAS MEASURED RATHER THAN ASSUMED** — which is why
`seed-moves-base` moves ONE reading and not clause 3's byte and mode readings. `/usr` refuses at two
independent layers, `mountReadOnly` in `src/kernel/calls.mjs:297` and `SynthFS`'s own `mutErrno` in
`src/kernel/synth.mjs:192`, and the generated filesystem has no write path at all. Clearing `MNT_RO`
changes nothing a clause can see. So those readings rest on inversion, and the control says so on
itself rather than leaving it to be discovered.

**`--negative no-isolation` comes out BROKEN by declaration**: no SAB, no kernel, no volume, so there
is nothing to copy and nothing to copy it into. The measurement going away IS the control.

The two repo fixtures patch **verbatim spans** — `maySeed`'s three conjuncts, and the
`renamed = store.vfs.rename(CRED, SEED_STAGING, SEED_DEST);` line — and `_patch_tree` raises unless
it finds exactly one occurrence. Any edit to either span breaks both controls loudly rather than
patching nothing.

### The second engine, and what it is a gate on

`bench/m19a-seed-firefox/firefox-session.py` drives Firefox 156 over `scripts/bidi.py` with real
trusted input on the **landing page**, not the proof page, so it is a gate on the path a reader takes
(constraint 301). The question it asks is the reader's: **can a reader change things, and do the
changes stay?** Verbatim from the run:

    desktop  taskbar=True orb=True icons=['Computer', 'Programs', 'Default', 'Terminal']
    seed     {'dest': '/Users/Default', ..., 'ran': True, 'dirs': 6, 'files': 39,
              'bytes': 627911, 'chunks': 42, 'ms': 442, 'rolledBack': None, 'partial': None}
    $ echo PERSISTED-11e16ad7 > /Users/Default/m19a-a1d717.txt | ~$
    $ echo PERSISTED-11e16ad7 > /usr/m19a-a1d717.txt | sh: /usr/m19a-a1d717.txt: EROFS ~$
    $ ls /Users/Default  | Desktop/ include/ m19a-a1d717.txt bin/ lib/ share/ ~$
    reload   ...
    seed     {'ran': False, 'why': 'this is not a fresh read-write mount
              (mountable=rw, mode=rw, vfs=true)', 'files': 0, 'bytes': 0, 'ms': 0}

The rows are read back out of the file manager by tapping `CanvasRenderingContext2D.fillText`, so a
`DL_TEXT` run drawn by any other call reports "the file manager drew no text at all" rather than
passing silently. **Its `--prove-failure` half takes the volume away between the two boots**, the
second boot then re-seeds, and the run reports `['no-reseed', 'persists']` fired while the six
`KEPT_TAGS` — `desktop`, `session`, `writable`, `created`, `reloaded`, `bare-url` — stayed green:
*"the kernel SEEDED AGAIN on the second boot — 39 file(s), 627911 bytes copied over a volume that
already had a tree. That is constraint 28's silent data loss."*

### What is owed, in files no M19a slice owned

1. **`README.md:59` says 298 constraints** and is owed **306**. It was owed 301 by M18 and 305 by
   M19, and is still not in a slice's file list.
2. **`journalMeta`'s tail has three callers and one is still a copy.** `src/kernel/seed.mjs` exports
   it and the kernel's mountpoint creation imports it; `metaOp` in `src/kernel/calls.mjs` carries its
   own. The fix is an import, not a rewrite.
3. **`src/wm/surface.mjs` still does not honour `a5`**, so M19's `DLT_ELLIPSIS` debt is now also
   M19a's: a long name in the session's tree overflows the Date column exactly as one in `/usr/share`
   did.

### What is NOT done

**THE SEED INVENTS NO DIRECTORY THE BASE DOES NOT HAVE.** `Desktop` is created by
`src/bin/desktop.mjs` inside `publish()`, not by the seed — which is the right division (which
directory the shell treats as a desktop is the shell's) but it means **on the fallback there is no
desktop folder**: `ensureDeskDir("/usr/share/Desktop")` refuses, and the refusal is counted in the
program's `account.refusals` rather than swallowed. A reader on a volume that never got a seed sees a
desktop with its four shortcuts and no files.

**NOTHING PRUNES A HALF-COPY.** `SEED_STAGING` left by a page killed mid-copy is reported in
`seed.partial` and never removed, deliberately: that volume is no longer fresh and removing a tree
the reader did not ask to lose is constraint 28's defect arriving as a tidy-up. There is no command
that cleans it up, and a reader who hits it has a `.Default.partial` directory for ever.

**FRESHNESS IS SPENT BY THE MOUNT, NOT BY THE SEED.** `Store.mount` writes the initial superblock, so
a volume whose first boot found no base to copy is never fresh again and never gets a session tree.
The alternative — seeding whenever `SEED_DEST` is absent — is constraint 28's defect exactly: it
copies back over a reader who deleted it. The cost is real and it is the right trade.

**THE BASE AND THE COPY DIVERGE, BY DESIGN** (D40 §What it costs). A program added to `USR_ENTRIES`
after a volume was seeded is in the start menu's listing of `/usr/bin` and absent from the reader's
copy. Both sets are readable — `fsState().seed` publishes `base`, `files` and `bytes` — rather than
assumed equal, but nothing reconciles them and no upgrade path exists.

## M20 — a menu a process can raise, and the mutating verbs · done · 3 days

**One syscall, one accessor, one item flag, and six verbs.** `SYS_win_menu: 60` makes `NSYS` **61**
and `SYS_NAME[60] === "win_menu"`. `win_menu(fd, x, y, byteregion)` — fd in A0, `x` in A1, `y` in A2,
**surface px and signed** — reuses `decodeWinItems` verbatim, so a menu row and a jump-list row keep
one definition. `WITEM_CONTEXT: 0x40` is the seventh item flag and `WITEM_FLAGS_ALL` went `0x3f` →
`0x7f`. `itemAt(ev)` joins `pointerAt` and `wheelAt` as the third and last place a signed field in an
unsigned record is undone. `docs/ABI.md` §The menu a process raises carries the call; constraints
**307** and **308** carry the two rules it established.

### What it closed, and the one thing the plan asked for that must NOT exist

`docs/PRD-SHELL.md` R14, R16, R17 and A9. `src/bin/files.mjs` gained New folder, F2 rename in place,
Delete, and Cut/Copy/Paste, with two context menus — one for a row, a different one for empty paper.
`src/bin/desktop.mjs`'s own menus moved onto `win_menu` rather than keeping the shell's hard-coded
path, which is what makes the new call load-bearing rather than decorative.

**THE REFUSAL-BY-NAME FALLBACK `docs/PLAN-SHELL.md` §M20 PROMISED WAS NOT BUILT, AND BUILDING IT
WOULD BE A DEFECT.** That row said that if the PRD's §10.1 were unresolved when the work started,
"Delete ships refusing by name." §10.1 was answered instead — `docs/DECISIONS.md` **D40**, in the
owner's own words, and M19a implemented it — so nothing a reader reaches is read-only and there is no
case to refuse. A branch for a world the product no longer has is a branch no check can reach. The
obsolete paragraph is kept in `docs/PLAN-SHELL.md` with a correction beside it, which is this repo's
rule for a falsified claim.

**WHAT M20 DOES ASSERT IS THE READ-ONLY MOUNTS, WHICH §10.1 NEVER WAS.** `/usr` is still `MNT_RO`
with `mutErrno: "EROFS"`, still reachable through `Computer` and `Programs`, and still refuses at two
independent layers. `check_m20`'s `readOnly` proof navigates there deliberately, asserts **EROFS by
name**, and then asserts the window **still raised a menu** — so the refusal is the verb's and not
the menu's. A proof that only showed the menu missing could not tell those apart.

### Five proofs, 61 expectations, and 30 driven gestures counted exactly

`www/m20.html` is a live desktop at its bare URL and the harness at `?proofs=1` (constraint 283).
`scripts/check.py --only m20` reports **61 expectations**, all green, in **12.72 s / 13.12 s /
13.60 s** over three runs on this machine.

| | proof | clauses | what it asserts |
| --- | --- | --- | --- |
| 1 | `menu` | 13 | the fixture really is the tree the proofs mutate and the listing does not scroll (the anti-vacuity, first); a **secondary** button carried the press; the browser's own menu was `defaultPrevented`; the popup opened under the pointer that asked for it; a `win_menu` reached the kernel and the kernel is **holding** the rows; a row menu is a second, DIFFERENT list; the shell drew the rows the program published and the program names the same rows; Paste is disabled with an empty clipboard and enabled once something is copied; and no menu went unrendered |
| 2 | `past` | 3 | there is a popup over the window, **it extends past the client area downwards** read as a geometry, and the process drew no popup of its own. Three and not one: a popup that exists and fits proves nothing about the clip (constraint 308) |
| 3 | `item` | 9 | every aim named the row it looks like; the last report named the row AND the list; the kernel accepted every choice and threw none out; the shell and the host agree about how many; the program ran the verbs those rows name; **Esc dismissed**, the dismissal was reported down to the program, and the kernel let go of the menu with it; and nothing was chosen by accident |
| 4 | `verbs` | 13 | **every verb asserts the FILESYSTEM and not the drawing**: the created folder is in a fresh `readdir` and `stat` says it is a directory; the rename moved the inode and the old name is gone; the pasted bytes count the same as the source's, every line of both is the marker, **and the comparison fails on different bytes**; the program calls it a copy and not a move; the delete removed the file it named; and the refused delete left the folder and its child |
| 5 | `refusals` | 12 | the four errnos below, each separately, plus the fifth refusal and the closed set |

The other **11** are the preamble and the envelope: isolation on the page and in the kernel, no
kernel error, no process faulted, the ratio the run asked for, **the page was really driven**, the
controls the page reports being the ones asked for, the page's own verdict, and COOP/COEP plus the
document actually served.

**`drive_gestures(env, "M20")` PERFORMS 30 GESTURES AND ASSERTS THE COUNT EXACTLY** — 28 in `drive`
and 2 in `driveReadOnly`, falling to 3 under `menu-in-surface`, where the page says so and stops
early. An exact count and not a floor, because a drive that silently skipped half the gestures and
left half the clauses unset is the shape of a harness reporting on a page it never touched.
`_perform_gesture` already handled `kind == "rightclick"`, so no new gesture kind was needed.

**FOUR ERRNOS BY NAME, AND A FIFTH REFUSAL THAT MUST CARRY NO ERRNO AT ALL.** A single "it refused"
passes for a filesystem that refused for the wrong reason — M3's `truncate` answered ENOENT where it
owed EROFS.

| refusal | errno | layer |
| --- | --- | --- |
| a rename onto an occupied name | **EEXIST** | the PROGRAM's own `lstat`, because `rename(2)` replaces its destination by contract |
| a paste onto a name the destination holds | **EEXIST** | the KERNEL's, through `open(O_CREAT \| O_EXCL)` |
| deleting a non-empty folder | **ENOTEMPTY** | `src/fs/vfs.mjs` |
| any mutating verb on a read-only mount | **EROFS** | the mount table's `mutErrno` |
| a rename whose new name contains a path separator | **none — and that is the assertion** | userland's own rule, which the kernel has no errno for |

The fifth is its own expectation precisely because it must have **no errno key**. A refusal that
acquired one would mean a userland naming rule had been pushed down into a kernel that does not know
about it, and a clause asserting "it refused" would never notice.

### Four controls, each moving its own named subset, and the widest control in this suite

All four are **query-parameter worlds on `www/m20.html?proofs=1`** — no `repo_fixture`, so none needs
a patched tree, and each is re-runnable from the command line with no source edit. `held_rest`
derives every control's held set from `M20_LABELS`, so a label added later is held by default and the
first control run that moves it says so.

| `--negative` | what it breaks | moved / held |
| --- | --- | --- |
| `no-menu-guard` | removes the `contextmenu` listener | **2 / 59** |
| `silent-dismiss` | swallows the dismissal report | **3 / 58** |
| `menu-in-surface` | `src/bin/files.mjs --menu-in-surface` draws its own popup into its surface | **46 / 15** |
| `paste-clobbers` | drops the move's destination pre-check **and** the copy's `O_EXCL` — one behaviour at two layers, because a reader's file is destroyed by either | **4 / 57** |

**`menu-in-surface` MOVES 46 OF 61 AND THAT WIDTH IS HONEST RATHER THAN SLOPPY.** A program drawing
its own menu raises no `win_menu` at all, so every clause downstream of the call has nothing to read.
It is the one world where the drive stops early, and the 46 are named one by one in
`_MENU_IN_SURFACE_FAILS` rather than left as "most of them" — a control satisfied by any failure
verifies nothing.

`controlsInForce` is read back from the host, so the two module-state host keys cannot be
believed-on-but-off, and M16's and M17's three page-side keys are required entirely off. Two controls
are `src/bin/files.mjs`'s own declared argv flags and two are `src/wm/winhost.mjs`'s `hostControls`
set through that module's `setHostControls` — a page that set three of five would leave the other two
holding whatever the last page in this realm asked for, which is the whole reason the check reads
`controlsInForce` back rather than trusting the URL.

**`paste-clobbers` TURNED NOTHING AT FIRST AND WAS RESCOPED, NOT ACCEPTED.** It is the page's own
control rather than the plan's, and the first version moved zero expectations: the drive never
pasted onto an occupied name, so dropping the guard had nothing to guard. It moves 4 only because
the run now drives a **second** paste into `sub`. A control that turns nothing verifies nothing, and
this is the third time this project has had to find that out on a run rather than by reading.

**`menu-in-surface` ALSO MAKES ONE CLAUSE HOLD VACUOUSLY, AND THAT IS RECORDED RATHER THAN WORKED
AROUND.** In that world no `win_menu` reaches the kernel, so `menusUnrendered`, `host.menus` and
`shell.contextOpens` are all 0 and `and no menu went unrendered` is an equality over nothing. Its
real world is a host with NO shell — every page from M7 to M13 — and closing the vacuity needs a
non-zero floor on `contextOpens` inside `www/m20.html`, which `check_m20` does not own.

### 99 clauses under node, against fakes that are not gentler than the real thing

    node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m20-verbs/probe.mjs
    → 99/99 expectations
    … --prove-failure → 0/99 expectations INVERTED / 99 inverted, 0 were already failing

`loader.mjs` is a resolve hook that makes `/src/abi.mjs` mean this repository's `src/abi.mjs`, so the
probe imports **the program that ships** rather than a rewritten copy — the stale-copy dishonesty
`CLAUDE.md` names. Three fakes carry constraint 98's rule: `rename` **clobbers** its destination
exactly as `src/fs/vfs.mjs` does, which is the whole reason `files` pre-checks and a fake that
refused on its own would let the pre-check be deleted with every clause still green;
`open(O_CREAT | O_EXCL)` refuses EEXIST, so the copy half of Paste is refused by the fake kernel and
not by the program; and a published data object is SEALED (constraint 242), so a Cut that wrote its
intent back into what it had already published would fail here.

What the probe **cannot** cover is the menu a reader can see: `win_menu` is asserted as a CALL — its
arguments, its unit and its refusals — and the popup is a DOM node, which is the browser-driven
page's. Under `--menu-in-surface` it asserts the half that is reachable from node: **no `win_menu`
reaches the kernel and the labels appear in the DISPLAY LIST instead**, which is the program's own
admission that it drew its own popup.

### The second engine, and the one gap it found in the driver

`bench/m20-verbs/firefox-verbs.py` drives Firefox 156 over `scripts/bidi.py` with real trusted input
on the **landing page** (`www/index.html`, the bare URL), not the proof page — a gate on the path a
reader takes (constraint 301). Nine named clauses, all green; verbatim from the run:

    reader   {'ok': True, 'rowH': 20, 'headH': 22, 'cols': ['name','date','type','size'], 'context': 64}
    files    title='files — /Users/Default/m20ff-f1d23e' scale=1 wCss=1330 clientH=822
    empty    aim 671,820  ({'afterLast': 72, 'emptyY': 790, 'box': {'x':0,'y':22,'w':1330,'h':774}})
    menu     open=True kind='context' labels=['New folder', 'Paste'] pastBody=38
    host     {'menus': 1, 'rows': 3, ..., 'lastContext': {'win': 3, 'defaultPrevented': True,
              'button': 2, 'trusted': True}}
    report   {'win': 3, 'index': 0, 'where': 64} choices=1
    cells    [{'date': '2026-11-26 16:14', 'type': 'DIR', 'size': ''}, …]

**A DIRECTORY IS ASSERTED AS THE TRIPLE `DIR` / EMPTY SIZE / NON-EMPTY DATE, NOT AS A NAME.** A row
called `New folder` proves a string was drawn; that triple proves a directory was created and its
`stat` was paid.

**EVERY ROW IS READ BACK THROUGH THE PAGE'S OWN DISPLAY-LIST DECODER** — a `Surface.prototype.replay`
tap plus `src/abi.mjs`'s `decodeDrawOps`/`textOfOps`, located with `src/bin/files.mjs`'s exported
`FILES_METRICS` — so no row geometry, column box or cell format is restated in the gate.

**A FRESHLY OPENED `files` WINDOW HAS NO EMPTY PAPER, AND THAT IS WHY THE GATE DOUBLE-CLICKS THE
CAPTION FIRST.** Measured in Firefox 156 at **dpr 1**: client box **428×122 CSS px**, viewBox
`{y: 22, h: 74}`, bottom 96, and `rowTop(n)` for the last row lands **4 px past it** —
`clientHeightFor` fits content exactly. **So the empty-space menu (New folder, Paste) is UNREACHABLE
on an unmaximized window**, because the only press that raises it has nowhere to land. A caption
double-click (`Win`'s dblclick → `toggleMaximize`) takes the frame to **1330×822** with viewBox
`{y: 22, h: 774}`. Any future driver that wants that menu needs that gesture or an equivalent resize.

**THE ONE GAP IN THE DRIVER WAS F2, AND IT IS FIXED IN `scripts/bidi.py`.** `KEYS` gained
`"F1".."F12"` = **U+E031..U+E03C**, WebDriver's own contiguous block ending immediately before the
U+E03D that `Meta` already carried. No new method and no signature change; `ff.press("F2")` raised
`BidiError` before. **`button: 2` needed nothing added** — `Firefox.click(x, y, button=2)` already
existed, and it was verified by RUNNING rather than assumed: `host.lastContextMenu` reports
`{button: 2, trusted: True, defaultPrevented: True}`.

**Five controls, each re-runnable from the command line and each moving a disjoint named subset**:
`left-button`, `menu-in-surface`, `esc-not-enter`, `insert-not-delete`, `wipe`. `--help` lists the
names `--control` takes; **what each MOVES is `CONTROLS` at the top of the file and is not in the
usage** — a reader has to open the file, which is a gap a `--controls` flag would close.
The `--prove-failure` half runs
`left-button` and the run reports

    the proof succeeded: `left-button` fired ['chosen', 'created', 'menu', 'persists-new'] …
    and desktop, renamed, deleted, persists, persists-gone stayed green.

The popup a process raised is `[data-popup="context"]`, rows `.shell-row` / `.shell-label`, the index
in `dataset.contextIndex`. It reached **38 CSS px** past `.window-body`'s bottom in that run, printed
and not scored — `www/m20.html`'s `past` proof owns the budget, and a Firefox gate must not reuse
`check_m20`'s Chrome/dpr-2 constants.

**`pkill -9 -f firefox` KILLS THE SHELL THAT IS RUNNING IT** whenever the shell's own command line
contains the string `firefox` — e.g. `pkill -9 -f firefox; python3 bench/m20-verbs/firefox-verbs.py`
dies silently with exit 1 and no output. Use `pkill -9 -f "showup-firefox-"` in a **separate** command.
`CLAUDE.md`'s §Running it says so now.

### What is owed, in files no M20 slice owned

1. **`README.md:59` says 298 constraints** and is owed **308**. It was owed 301 by M18, 305 by M19
   and 306 by M19a, and is still not in a slice's file list. The shortest fix in this repository and
   the longest-standing.
2. **The `docs/ABI.md` ↔ `SYS_NAME` reconciliation is now WRITTEN but not CHECKED.** §The ABI's
   opening paragraphs state both numbers — 71 designed, **61** realised — and name the ten
   documented-but-absent calls, each with a re-runnable test. Nothing asserts it. **M21 owes the
   check**, and `docs/PLAN-SHELL.md` §M21 still says "the document claims 71 calls and `SYS_NAME` is
   60": the 60 is stale by one as of this row.
   **M21 FOUND BOTH FIGURES IN THAT SENTENCE WRONG AND THE CHECK IS STILL OWED.** The document's 71
   was an arithmetic over `research/gap-03.md` rather than a count of itself; it is **75 specified /
   63 realised** now, the two difference sets are DATA, and the ten documented-but-absent names were
   **16**. §M21 §What is NOT done carries what remains unasserted.
3. **`src/wm/surface.mjs` still does not honour `a5`**, so M19's `DLT_ELLIPSIS` debt is also M20's: a
   long name a reader just typed into a rename field overflows the Date column.

### What is NOT done

**NO CHECK ASSERTS THAT A MENU IS DISMISSED BY A CLICK OUTSIDE IT**, only by Esc. The dismissal path
is one — `activateItem` with a negative index — so the kernel half is covered by proof 3 and by the
node probe, but the page's own outside-press route to it is unasserted and `silent-dismiss` moves
only the Esc clauses.

**THE MENU'S PLACEMENT IS CLAMPED BY THE PAGE AND ASSERTED ONLY DOWNWARDS.** Proof 2 asserts the
popup extends past the client area in one direction, which is the direction `overflow: hidden` eats.
A popup raised near the right edge or the top is clamped by the same page code and nothing reads it
back, so a clamp defect on either of those edges is invisible to this suite.

**`x` AND `y` ARE NOT BOUNDED BY THE KERNEL, DELIBERATELY, AND NOTHING CHECKS THE CONSEQUENCE.** Only
the page knows where the frame is, so only the page can clamp — but that means a program passing a
wild point gets a popup somewhere rather than an errno, and no clause asserts where it lands.

## M21 — the Recycle Bin, refresh, and a drop target · PARTIAL · 2.5 days

**Two syscalls, a reserved directory, and a measurement that chose the design.** `SYS_utimes: 61`
and `SYS_realpath: 62` make `NSYS` **63**; neither is new behaviour — both were **implemented and
unreachable**, since `src/fs/vfs.mjs` has journalled and replayed `OP.UTIMES` since M2a and carries
a full symlink-resolving canonicalizer. What was missing was a number. The Bin is
`/Users/Default/$Recycle.Bin`, a payload keeps its own name, and the origin is a **symlink beside
it** — which is the measurement's answer and not the plan's. Constraints **309**, **310** and **311**
carry the three rules it established.

**WHY THIS ROW IS PARTIAL.** `scripts/check.py --only m21` is **72 expectations, all green, 15.28 s**
and the Firefox gate on the LANDING page is **8 of 9**. The ninth is the one a reader meets first:
the desktop's **Recycle Bin icon opens nothing**. `src/bin/desktop.mjs:269` publishes the row as
`["files", "--bin"]` and `src/bin/files.mjs` has no `--bin` — `grep -c '"--bin"' src/bin/files.mjs`
→ **0** — so the argument falls through to `std.getopt(rest, "")`, which answers `bad: "-" + letter`
for any long option. Verbatim from the gate, which asked at a real prompt rather than inferring:

    BAD   [binIcon] a real double-click on the desktop's 'Recycle Bin' icon opened no `files` window
          looking at /Users/Default/$Recycle.Bin … `files` windows on screen:
          ['files — /Users/Default/m21ff-d64f34']
    BAD   [binIcon] and the row's own argv at a real prompt says why: `files --bin` ->
          'files: --: unknown ~$'

**IT IS ONE LINE IN ONE FILE AND NEITHER THE GATE NOR THIS SECTION NEEDS EDITING WHEN IT LANDS.** The
long-option loop at `src/bin/files.mjs:1041-1054` needs a `--bin` row that calls `ensureBin` and
opens at `binRoot`; a plain path operand is **not** enough, because `ensureBin` is reached only from
the delete path, so `files /Users/Default/$Recycle.Bin` before any delete answers ENOENT. The gate
aims the desktop icon FIRST and falls back to typing the path only after scoring the failure, so
re-running it is the verification. **The alternative reconciliation is this project's own rule rather
than a preference**: `BIN_NAME` and `binDirIn` are now a fact TWO programs need, `src/bin/files.mjs`
holds both, and that file's own comment already says the one definition "would have to be in
`src/libos/std.mjs`" — the precedent being `std.sessionDir`/`HOME_DIR`, moved there for exactly this.
Moved, the desktop row becomes `["files", env.std.binDirIn(env.std.HOME_DIR)]` with no flag at all.

### The measurement came first, and this time it chose between four designs rather than two

`bench/m21-bin/probe.mjs` ran **BEFORE** the Bin was designed: four candidate origin stores —
a symlink, a regular-file sidecar, a shared index, and the origin percent-escaped into the entry's
filename — × both tear orders, torn at **every** truncation offset and **every** single-bit flip,
replayed through the real `VFS.applyOp` under fsck's own stop-at-first-rejection rule, plus restore's
two orders and the record codec's own fuzz. **26,403 cases in 0.54 s**, re-runnable as
`node bench/m21-bin/probe.mjs`.

| design | records per delete | origin lives in | CRC-covered | inside `fsfuzz.py` | half-states |
| --- | --- | --- | --- | --- | --- |
| **symlink** | **2** | the SYMLINK record's `target` | **yes** | **yes** | `dangling` 1,260 |
| file sidecar | 3 | an OPFS blob | no | no | `dangling` 1,260 **+ `empty-origin` 765** |
| shared index | 2 | an OPFS blob | no | no | `dangling` 1,260 |
| origin-in-the-name | 1 | the RENAME record's `toName` | yes | yes | **none** |

**THE DECISIVE FIGURE IS COVERAGE AND NOT COUNT.** A journal record, the superblock and the image
each carry a CRC-32 (`src/fs/journal.mjs:10`, `src/fs/superblock.mjs:56`, `src/fs/image.mjs:53`) and
**a blob carries none** — `blobName` is `${ino}.${gen}` and `grep -c "crc\|checksum"
src/kernel/store.mjs` is **0**. So an origin path held as file data is neither detectably corrupt nor
reachable by the three-second fuzz gate this plan row named as the arbiter, and the gate would never
have been asked. `vfs.symlink` stores its target **verbatim in one record** and applies no `NAME_MAX`
to it, and the delete's time is the record's own `t` — so **a delete is two records and needs no
sidecar FORMAT at all**.

**THE ONE DESIGN WITH NO HALF-STATE IS THE ONE THAT IS REJECTED, AND `NAME_MAX` IS WHY.** 1,504 cases
and nothing reachable but `complete` and `nothing` — and `NAME_MAX = 255` kills it anyway. An escaped
byte costs three, so the longest path **guaranteed** to fit is 85 bytes; under `/Users/Default/` the
encoded prefix is 21, leaving 234 for a filename. **A filename of 235..255 bytes is legal today and
could not be deleted**: `/Users/Default/<255 n's>` is 270 path bytes, encodes to 276, `fits: false`.
A verb that refuses on a name the filesystem accepts is a worse bill than a stranded record a sweep
reclaims.

**TWO FINDINGS LANDED THAT `docs/PLAN-SHELL.md` §M21 DID NOT ANTICIPATE**, and the row carries both
as a correction beside it rather than being rewritten:

1. **RESTORE'S ORDER IS FORCED WHERE DELETE'S IS A JUDGEMENT.** Both halves of a torn delete are
   recoverable — `origin-first` gives `shownUnrestorable: 0 / strandedOrigin: 1260`, `payload-first`
   gives `1125 / 0` — so the order is chosen on what a reader is *shown*, and origin-first's
   half-state shows them nothing wrong. A restore is not a judgement: the bytes MUST go home first,
   because the other order left **1,260 of 2,017** cases with bytes in the Bin that nothing names
   and the one fact needed to repair that is the fact that was lost. **The only irreversible
   half-state in the whole sweep, and it is in restore.** Constraint 310.
2. **`vfs.rename` CLOBBERS AN OCCUPIED PLAIN PATH AND FREES THE OCCUPANT'S INODE, WITH NO TEAR
   NEEDED AT ALL.** It refuses over a directory, a non-empty directory and a type mismatch
   (`src/fs/vfs.mjs:658-667`) and over a plain file refuses nothing: `renameRefused: null`,
   `freedInode: 8`, `clobbered: true`, in one record. So "a restore onto an occupied path refuses by
   name" is a **userland pre-check** in `src/bin/files.mjs`, and the probe asserts the clobber is
   **still present** — if the VFS ever grows a refusal, the run says to re-derive the pre-check
   rather than leaving a dead branch. Constraint 311.

`node bench/m21-bin/probe.mjs --control` carries three control families, all three firing:
`index-driven` inverts the listing join and turns `invisible` from 0 to **1,125** — bytes a reader
can neither see nor reclaim, which is condition 4 as a world; `no-crc` and `no-magic` mutate the
record codec. **`no-magic` WAS RESCOPED RATHER THAN ACCEPTED**: it turned 0 of 6,153 cases of
`wrongPath`, because the time field and the CRC already reject a zeroed sidecar, so the magic is not
load-bearing for rejection and the run says so in `rescopedFrom`.

### Four driven proofs, 72 expectations, and 26 gestures counted exactly

`www/m21.html` is a live desktop at its bare URL and the harness at `?proofs=1` (constraint 283).
`scripts/check.py --only m21` reports **72 expectations**, all green, in **15.28 s** headless at
dpr 2.

| | proof | clauses | what it asserts |
| --- | --- | --- | --- |
| 1 | `bin` | 20 | the fixture clauses FIRST — the tree is the one the proofs mutate and the listing does not scroll, so every rectangle aimed at is at offset 0; the Bin is the directory **the program names**, not one the page spelled; **M20's row menu outside the Bin is byte-identical**, so a prepended row cannot have shifted `check_m20`'s Delete index under it; every deleted row was **binned and none unlinked**; the bytes are in the Bin read by `wc` and `grep` **in separate processes**, with the same payload read for the WRONG text beside it so the comparison is capable of failing; the origin record is a **symlink** and the payload a **regular file**, which is constraint 309 as a reading; the Bin's listing is the **payloads and not the records** (condition 4, the join direction); and the restore is three readings — the program's own pair, the bytes back at the origin path, and **both** Bin paths gone |
| 2 | `refuse` | 10 | **EEXIST by name** on a restore onto an occupied origin; the refusal **names the path it would have written**; and then the two facts a single "it refused" conflates — **the occupant's own bytes are intact** and **the refused payload is still recoverable, record and all**. Plus Windows 7's own rule for an inapplicable command: a payload with no record gets a **disabled** Restore, read off the SHELL's button with a live row's `disabled === false` beside it, so the clause cannot pass for a menu in which every row is dead. And the pair that makes either half mean anything: **one restore landed and one did not** — a run in which both refused would satisfy the errno clause over a Bin that does not work at all |
| 3 | `drag` | 20 | both halves of the effect, in both directions, with **the ASK and the ANSWER as separate clauses** — `effectsOffered` is the program's and `effects` is the kernel's, so neither alone can tell a program that asked for a move from a kernel that granted one. Ctrl → COPY with the source still present; plain inside the session tree → MOVE with the source **in the Bin rather than unlinked** and its origin record kept. Plus M10's own reading, that every release landed on the **target's** canvas, and a second drop onto a name the target holds answering **EEXIST** with the target's copy surviving it |
| 4 | `refresh` | 11 | the directory really changed under the window and **the window had not noticed**; two rows selected by real input; the keysym reached the program and it refreshed **once**; the listing came back fresh; and then three clauses over the selection rather than one — the survivor is still selected **by name**, the lost row is not, and **the row that arrived was not selected in its place**. Names and never indices: index order is what a mutation moves, so a page comparing indices across the re-list would be asserting the defect |

The other **11** are the preamble and the envelope: isolation on the page and in the kernel, no
kernel error, no process faulted, the ratio the run asked for, the page was really driven, the
controls the page reports being the ones asked for, the page's own verdict, and COOP/COEP plus the
document actually served.

**`drive_gestures(env, "M21")` PERFORMS 26 GESTURES AND ASSERTS THE COUNT EXACTLY** — a constant and
not a floor, because no M21 world stops the drive early. It asks for **no `kind: "drag"`**:
`mouse_drag` does not pass `modifiers`, so a Ctrl-drag has to be spelled press/move/move/release with
the modifier on each record. An exact count, because a drive that silently skipped half the gestures
and left half the clauses unset is the shape of a harness reporting on a page it never touched.

### Four controls, each moving its own named subset, and all four are argv flags

All four are **query-parameter worlds on `www/m21.html?proofs=1`** that the page forwards to **every**
`files` spawn on argv (`programFlags()`), so none is a served-bytes fixture and each is re-runnable
from the command line with no source edit. `held_rest` derives every held set from `M21_LABELS`, so a
label added later is held by default and the first control run that moves it says so.

| `--negative` | what it breaks | moved / held |
| --- | --- | --- |
| `restore-overwrites` | drops the occupied-origin pre-check, so the reader's file is destroyed | **8 / 64** |
| `move-forced-copy` | always offers `DOBJ_EFFECT_COPY`, ignoring the modifier and the tree | **7 / 65** |
| `stale-listing` | F5 serves the rows already in hand — `refreshes` still rises | **4 / 68** |
| `paste-clobbers` | M20's control, now reaching a DROP as well as a paste | **4 / 68** (and still 4 / 57 on m20) |

**`stale-listing` IS THE SHARPEST OF THE FOUR AND THAT IS DELIBERATE.** `refreshes` still rises in
that world, so the clause that the key reached the program holds; only the three content-and-selection
clauses turn. A control that also killed the key would have proven nothing about the re-list.

### 121 clauses under node, against the REAL filesystem rather than a fake

    node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m21-files/probe.mjs
    → 87/87 expectations
    node bench/m21-abi/probe.mjs
    → 34/34 expectations
    python3 bench/m21-abi/mutate.py
    → 2/2 mutant(s) fired the clause they target

**`bench/m21-files/probe.mjs` DRIVES `files` AGAINST `src/fs/vfs.mjs` ITSELF**, with a Map of blob
bytes where `src/kernel/store.mjs` would be — not tidiness, but constraint 98's rule applied to the
three things this milestone turns on, each of which a fake would have to be *trusted* about and the
real thing can be *asked*: that `rename` clobbers a plain destination, that `symlink` stores its
target verbatim in one op with no `NAME_MAX`, and that `rmdir` answers ENOTEMPTY in its own words. A
fake that refused on its own would let the restore pre-check be **deleted with every clause still
green**.

**`bench/m21-abi/probe.mjs` ASSERTS EACH REFUSAL SEPARATELY** — ENOENT, EROFS **at both layers**
(the kernel's `metaOp` and `SynthFS`'s own, which is constraint 28's two layers), EACCES, and EINVAL
on a negative time scored once for `atime` and once for `mtime`. **Zero is asserted LEGAL.** It also
asserts the things a prose contract cannot carry: that a ns timestamp really is outside `Number`'s
safe range, that sub-millisecond precision truncates toward zero, that `ctime` moves to the op's own
clock and not to the time that was set, that the journal record is the VFS's **own** `utimes` op and
replays through `encodeOp`/`decodeOp` to the same times, and that on a tmpfs the call works and
**journals nothing**.

### The second engine, and the one thing it found that nine green clauses could not

`bench/m21-bin/firefox-bin.py` drives Firefox 156 over `scripts/bidi.py` with real trusted input on
`www/index.html`, the **bare URL** (constraint 283). It reads only `INDEX`,
`Surface.prototype.replay`, `FILES_METRICS` and `std.HOME_DIR` — **no `M21.*` global** — so it is
independent of `www/m21.html` and runs on the product. Nine named clauses: `desktop`, `deleted`,
`binIcon`, `shown`, `restored`, `bytes`, `keptInBin`, `persists`, `persists-bin`.

**THE QUESTION IT ASKS IS NOT M20'S.** M20 asked whether a reader can change the disk by pointing.
M21 asks whether a change they did not mean can be **undone**, which is four readings and not one:
the row leaves the list, the Bin shows it, a Restore puts it back **with its bytes**, and after a
RELOAD it is still there. Reading three is the one a reader actually trusts, and a name coming back
is cheap — the restore is a `rename`, so a path that exists again says nothing about whether the bytes
followed. Each fixture file is written with a **distinct nonce** at a real prompt and the restored
path is `cat`-ed back with the **other** file's nonce asserted absent, which is what makes the byte
comparison capable of failing rather than a `length > 0` test wearing its clothes.

**THE DELETE IS A MULTIPLE SELECTION MADE BY A HELD MODIFIER, AND THAT NEEDED A NEW CAPABILITY IN THE
DRIVER.** `scripts/bidi.py`'s `press(..., ctrl=True)` opens and closes the modifier inside one KEY
sequence, so no pointer action could happen under it, and Ctrl+press — the gesture that EXTENDS a
selection instead of replacing it — had **no spelling on this wire at all**. `Firefox.held(*names)`
is that capability: a context manager that puts the keys down before the block and up in a `finally`,
measured by `python3 scripts/bidi.py`'s own self-test to deliver `ctrlKey === true` with
`isTrusted === true`. Additive — nothing existing changed. **Two rows go to the Bin and ONE comes
back**, which is the shape a Bin is for: a restore that emptied it would pass a one-file gate and be
wrong.

**THE BIN'S PATH IS NEVER SPELLED IN THE GATE.** `FILES_METRICS.binDirIn(std.HOME_DIR)` is asked for
it in the page — the program's own arithmetic — because `$Recycle.Bin` written in a driver is the
second copy `CLAUDE.md`'s `FILES_METRICS` row exists to prevent, and the copy that breaks is always
the driver's. Exactly two program strings are restated, both as assertions: `RESTORE = "Restore"`
(the Bin's first menu row, the word a reader looks for) and
`BINNED_TWO = "deleted 2 of 2: 2 to the Bin"`.

**THE DESKTOP ICON IS LOCATED BY ITS LABEL AND NOT BY ITS INDEX**, because `src/bin/desktop.mjs`
inserted the Bin row between the session folder and Terminal: every positional index past 2 moved,
and a driver indexing rows is exactly what that shift breaks. `contextRows()` is unchanged — Windows 7
has no Bin row in the desktop's right-click menu — so `check_m20`'s menu indices are untouched.

Three controls, each moving a named subset and each in neither-set clauses printed as **unscoped**
rather than letting silence read as a claim: `esc-not-restore`, `no-ctrl`, `wipe`. `binIcon` is
deliberately in none of them, and the gate's header says why.

### What is owed, in files no M21 slice owned

1. **`src/bin/files.mjs` NEEDS ONE `--bin` LINE, OR `BIN_NAME`/`binDirIn` NEED TO MOVE TO
   `src/libos/std.mjs`.** Either closes `binIcon`. Until one lands, the product's Recycle Bin icon
   opens nothing — §Why this row is PARTIAL above carries the measurement and the two options.
2. **`src/kernel/tmpfs.mjs` OWES A TWO-LINE `realpath` FORWARD**, beside its existing `readlink`
   forward. `/tmp` is the only mount that can hold a symlink and has no canonicalizer, so it is the
   only mount answering `realpath` with **-ENOSYS**, and the refusal is deliberately not a lexical
   guess — a lexical answer there is the wrong path returned with no error.
3. **`scripts/cdp.py`'s `KEYS` TABLE HAS NO `F5` ROW**, which is the same gap M20 records for `F2`
   and `Delete`. `www/m21.html` synthesises the key and **the page measures that rather than
   claiming it** — `theF5WasSynthesisedAndSaysSo` is a clause — so what is unproven in Chrome is the
   BINDING and not the verb, and the SELECTION the refresh survives was made with two real clicks.
   `"F5": (116, "")` in that table is the one line that would close it. Firefox has no such gap.
4. **`README.md:59` SAYS 298 CONSTRAINTS** and is owed **311**. It was owed 301 by M18, 305 by M19,
   306 by M19a and 308 by M20, and is still not in any slice's file list. The shortest fix in this
   repository and the longest-standing.

### What is NOT done

**THE RECONCILIATION IS NOW CORRECT AND STILL NOT CHECKED BY THE SUITE.** `docs/ABI.md` §The ABI
states **75 specified / 63 realised**, names the 16 documented-but-absent and 4
realised-but-unspecified calls as DATA, and carries a command that validates both sets and the
identity `specified = realised + documented-but-absent − realised-but-unspecified` → `63 + 16 - 4 =
75 both sets hold`. **Nothing in `scripts/check.py` runs it.** The 75 is a hand enumeration over six
addresses, because this document names its calls in prose rather than in one table, so the identity
is the only part a machine can own — and it is owned by a copy-paste command rather than a registered
check. **The `--bin` gap is what that is: a cross-file claim no gate held.**

**`realpath` IS REACHABLE AND NO PROGRAM CALLS IT.** `env.fs.realpath` is on the frozen `FS` table
and `bench/m21-abi/probe.mjs` asserts the call, but no program in `/usr/bin` uses it, so nothing
exercises it on the path a reader takes. The breadcrumb M23 owes is its first real caller.

**THE BIN IS NEVER EMPTIED, AND `docs/PRD-SHELL.md` R15 ASKS FOR IT.** Empty is not built: the Bin
accumulates by design, the proofs clear it as a fixture step, and `src/bin/files.mjs`'s `freeFrom`
numbers a second payload `bin-me (2).txt` rather than refusing. A run over a dirty Bin is therefore a
run with different names in it, which is why `www/m21.html` clears the directory before it starts.
**Date Deleted is on the record and not on a column**: the symlink's own `t` carries it, A11's
`utimes` makes it settable, and no view shows it.

**NOTHING ASSERTS THE SWEEP THAT RECLAIMS A STRANDED ORIGIN RECORD.** Constraint 310 says
origin-first's half-state is "swept by the same readdir join that lists the Bin", and
`nothingWasStranded` asserts the count is zero on a run that never tore — which is an equality over
nothing. The world it is about is a reload after a crash mid-delete, and this suite has no way to
produce one in the browser: the probe produces it under node and the page cannot.

## M22 — the shell's remainder: pins, a tray, a reachable band, a real save, and a chord · done · 3 days

**One flag bit, one new page-side table, no syscall.** `WITEM_TRAY: 0x80` is the **eighth** item
flag and `WITEM_FLAGS_ALL` goes `0x7f` → `0xff`; `NSYS` stays **63** and `docs/ABI.md` §Two counts
still closes at `63 + 16 - 4 = 75`. A pinned button and a tray icon are not a capability, they are
two more kinds of **published row**, and `WinMgr.activateItem` already passed `where` through
unvalidated — so the kernel needed no edit at all. A14's chord table is `src/wm/chords.mjs`, in
`src/wm/` and not in `src/abi.mjs` because `KeyboardEvent.code` is a browser string and both readers
are page-side. Constraints **312** through **316** carry what the measurements established, and
**D41** is the owner's decision on the chord.

**THIS ROW SHIPPED PARTIAL AND IS NOW CLOSED. `scripts/check.py --only m22` is 73 expectations, ALL
GREEN, 11.63 s** headless at dpr 2 on Chrome 158. The two defects that held it back were in files no
M22 slice owned, and both are recorded here because **each one's fix is a different thing from the
one that was predicted**:

1. **THE CHORD TABLE LANDED WITH NO DISPATCHER, AND THE PREDICTED SITE COULD NOT WORK. THE PHASE IS
   THE WHOLE FINDING.** The contract written here named one call at the top of
   `src/wm/winhost.mjs`'s `#keys(id, bytes, event, sym)` — the funnel BOTH window kinds reach, the
   terminal's `onKeys` and the surface's keydown. It is the wrong place: by the time `#keys` runs,
   `src/wm/terminal.mjs` has already turned the keystroke into bytes, because it listens on its own
   `pre`, which is deeper in the tree and therefore **earlier in the bubble**. Measured with the
   dispatcher first written bubble-phase: `prevented: true`, `switches: 0`, `where: 'terminal'`,
   `screenGrew: 1` — the chord was matched, it was cancelled, and the reader got a backtick anyway.
   **`preventDefault` STOPS THE BROWSER AND NOT THE PAGE**, which is the sentence the whole design
   had been resting on without saying. The dispatcher is a **CAPTURE-phase** listener on
   `src/wm/taskbar.mjs`'s own container — capture runs ancestor-first, so the shell sees the chord
   before any window can — with `stopPropagation` beside the match and an unbound key left
   untouched, because a capture listener sits above every keystroke in the page.
   `modifierBits` is exported from `src/wm/winhost.mjs` for it, since `takeChord` takes the mods
   from its caller. Constraint **315**.
   **AND THE COUNT CAME FROM THE WRONG SIDE TOO.** `WinHost.keyCounts()` sums what reached a
   WINDOW's widget and a taken chord reaches none, so the shell counts its own —
   `stats.trustedChords` / `syntheticChords`, published in `report()` — and the page's clause asserts
   the **SPLIT**: four bound chords taken by the shell, two unbound ones still reaching a window. One
   total cannot tell a working dispatcher from one that ate everything.
2. **A TRAY ICON OUTLIVED ITS PROCESS, THE CAUSE WAS FD INHERITANCE, AND THE PROOF WAS RIGHT ALL
   ALONG.** `theRowIsTheDesktopProcesses` and `theTrayDrewExactlyOneStatusIcon` were already GREEN,
   so the icon was present before the kill and the kill was aimed at the pid that published the row
   on its own window; `wentMs: -1` said the withdrawal was never observed and `saidOfOwner` held
   `reaped` with **no `win-destroy`**. **Constraint 14's "close fds, DESTROY WINDOWS" is two steps
   and only the first was implemented**: `F_WIN.close` fires on the last close of a DESCRIPTION, and
   `spawnChild` inherits every fd into every child — window fds included — so a process with one
   living child is reaped with `refs` above zero and `WinMgr.destroyTree` is never reached. Since
   `src/bin/desktop.mjs` spawns every program a reader starts, **ANY running program kept the
   desktop's frame, its published rows and its tray icon.**
   The second step is `WinMgr.reapPid(pid)` in `src/kernel/wins.mjs`: every live window whose
   `Window.pid` is that pid, one `destroyTree` per root so the documented owner cascade still reaches
   another process's child windows, idempotent, surface area released, `governBlur` and `sweep` run,
   counted apart as `stats.reapedWindows` because `destroyed` cannot tell a window a program closed
   from one a death took. **Keyed on the CREATOR and not on the holders** — an heir keeps its
   inherited fd, gets a `WEV_DESTROYED` record and -EHOSTGONE thereafter, which is the path an heir
   already owes for a frame the reader closed. The call site is one line in `teardown()` in
   `src/kernel/kernel.mjs`, after the fd walk and before the parent wake, so the code reads in
   constraint 14's own order; there is no other route, because nothing else in the kernel tells the
   window table that a process died. `Window.destroy()` also gained a **`#prune()` before its
   -EHOSTGONE replies**: teardown answers the dying process's inflight `read` FIRST, so that park is
   stale and a second `reply` would double-bump SEQ and G_INFLIGHT and break the `issued == replied`
   identity `check_syscall` asserts — a defect that arrived WITH the fix, since nothing could reach
   that path before. Constraint **316**. `src/bin/desktop.mjs` needed no change.
   **`_M22_PRE_RED` IS DELETED RATHER THAN EMPTIED, AND THE REASON IS WORTH KEEPING.** Emptying it
   was not enough: `the page's own verdict is ok` was riding in it, and every control turns that one.
   `_M23_VERDICT`'s pattern replaced it — `_m23_fails`/`_m22_fails` add the whole-run verdict to
   every control's `failed` set, so each control's `subject` is only what it is named for.

### The chord measurement came first, and freedom turned out to be TWO readings and not one

`bench/m22-switch/probe.py` ran **BEFORE** the table was written: a served fixture (`chords.html`)
logging `keydown` with `code`, the modifier word, `isTrusted`, `cancelable`, `defaultPrevented` plus
`blur`/`visibilitychange` counters, driven in Chrome 158 over `scripts/cdp.py` and Firefox 156 over
`scripts/bidi.py`. **25 candidates × 2 engines × 2 runs**, re-runnable as
`python3 bench/m22-switch/probe.py`.

**THE SECOND RUN IS THE WHOLE MEASUREMENT.** All 25 candidates are *delivered* in both engines with
the right `code` and the right modifiers, so a probe that only listened would have reported 25 free
chords and chosen Alt+Tab. Running each chord again **with the listener cancelling nothing** is a
per-chord positive control for the host-quiet clause, and it reports `never` / `stopped` / `anyway`:

| chord | Chrome, uncancelled | verdict |
| --- | --- | --- |
| **Alt+Tab**, **Alt+Shift+Tab** | `host: "stopped"` — the host acts unless the page cancels | **borrowed, not free** |
| **F6** | `host: "stopped"`, focus leaves the page | **borrowed** |
| **Shift+F6** | `free: false`, `host: "anyway"` — the host acts **even when cancelled** | **not free at all** |
| **Alt+\`**, **Ctrl+\`**, **Alt+Shift+\`**, **Ctrl+Shift+\`**, **Ctrl+F6**, **Alt+1..9** | `host: "never"` | **free, 14 of them** |

The other 7 — Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Alt+Tab, Meta+Tab, Alt+Escape, Ctrl+Escape, Alt+Space —
are rejected on their **documented consumers** and not on a measurement, each carrying its `os`
string in the table. Firefox's blur half is unreadable (it reports no focus even before a chord) and
the run says so in its own `notes` rather than scoring a figure it cannot read; the
`visibilitychange` half is tab-level and is still read.

**THE WHOLE TABLE IS GATED BEHIND A BARE `5` KEYDOWN THAT MUST ARRIVE, and that gate earned itself
on the first run.** A channel delivering nothing reads exactly like a host that took all 25 chords —
and **headed Chrome on this machine delivers no key at all**. The gate catches it and the run
refuses; an ungated probe would have reported 25 taken chords and killed R22 on a driver defect.
`results-headed.json` therefore carries Firefox alone, which is the honest artifact.

**TWO FINDINGS FELL OUT THAT THE PLAN DID NOT ASK FOR**, and the second is the one that would have
cost a milestone:

1. **Firefox delivers Shift+Backquote as `key: "~"` where Chrome over CDP delivers ``key: "`"``** —
   both agree on `code: "Backquote"`. So **a dispatcher MUST bind on `code`**, and one matching
   `event.key` would have passed every Chrome expectation and silently missed Alt+Shift+\` in the
   second engine. Constraint **313**. Reproduced through the real shell by
   `bench/m22-switch/firefox-shell.py` → ``keyDisagrees: {forward: "`", reverse: "~",
   codeForward: "Backquote", codeReverse: "Backquote"}``, which is where it bites.
2. **A chord received but not preventable is NOT free**, which is constraint **312** and is why the
   candidate set is five clauses wide rather than one. The day a browser makes a borrowed binding
   uncancellable, a shell resting on it stops working with nothing thrown.

Three scored negative controls, each moving ONE named column, all three firing
(`--prove-failure` runs all three and exits 0 on success):

| control | what it does | moved |
| --- | --- | --- |
| `nodispatch` | sends nothing | **25 of 25** rows `received: no` in both engines — "exactly how a host-consumed chord renders" |
| `nomods` | drops the modifiers | **24 of 25** lose `mods` (the one bare chord, F6, keeps it) |
| `nopreventdefault` | cancels nothing | **0 of 25** `prevented`, and Chrome's `hostQuiet` falls **25 → 21** |

**THE CHORD D41 TOOK IS Alt+\` FORWARD, Alt+Shift+\` BACKWARD, Alt+1..9 DIRECT.** Ctrl+\` scores
identically on all five clauses, so that part is a judgement and it is made on the reader: Windows 7's
switcher is Alt-based, \` is the key physically next to Tab, and macOS's own "next window within this
app" is Cmd+\`. It is the only qualifying pair whose **reverse** is measured free without reaching for
Ctrl. **R22's one-engine fallback is NOT reached and was not built.**

### Five driven proofs over TWO LOADS of one document, 73 expectations, 19 gestures counted exactly

`www/m22.html` is a live desktop at its bare URL and the harness at `?proofs=1` (constraint 283).
**The document is loaded TWICE and that is R24's own shape, not a convenience**: a pin that survives
a reload cannot be asserted in the load that made it. Load 1 makes the pin with a real click on a
real start-menu row and `location.replace`s to `&phase=2`; only load 2 reaches `done`. Every gesture
id is prefixed `p1-`/`p2-`, because `drive_gestures` skips a `want` whose id equals the last one
performed and the serial restarts at 1 in a new document — so two loads asking for `click-orb#1`
would have the second silently dropped.

| | proof | clauses | what it asserts |
| --- | --- | --- | --- |
| 1 | `pins` | 11 | the NAVIGATION first — `window.__m22mark` cannot survive a reload and the epoch pins load 1's stash to this run, so a page that never navigated is red here rather than publishing a pin clause over the still-live first shell; then the subject **was not pinned to begin with**, the gesture landed on the row that asked for it, and the band took it **before any reload**. The bytes are read by `wc` and `grep` **in their own processes**, because a shell showing a button is not a file holding a name and R24 is about the second. After the reload, **two** clauses and not one — the file came back AND the button came back, since a desktop that read the file and dropped the name satisfies only the first — plus the pinned slot having **no window of its own**, a real click launching the program, and the running program **merging into that button** rather than opening a second one |
| 2 | `save` | 14 | the retired defect's own route, with the byte clauses and the drawing clauses **separate**, which is what makes `save-to-window-fd` a control rather than a blanket failure. ctrl-S writes bytes read back by `wc` and `grep`; **the program's own readback is asserted beside the page's**, so neither alone can pass; ctrl-shift-S opens Save As and writes the OTHER path; the close dialog names the new destination; and the real click on the X plus a real `y` saves the longer document. Then the refusal, as two facts a single "it did not save" conflates — **EROFS by name** and **nothing written** — and `nothingWasWrittenToTheWindowFdInstead` |
| 3 | `switch` | 16 | the labels read **off the DOM** and never off the table, `noBlockedChordIsLabelledAnywhere` over both the menu and the band, then the pair that tells a dispatcher from a window handler: a taken chord **not reaching the program**, and the **wrong physical key** (`code: "KeyQ"` with ``key: "`"`` and Alt held) reaching it as a byte instead. `prevented` is registered as necessary and **not sufficient** — both handlers cancel any key that produces bytes. A superset of the modifiers must fire nothing. **Every chord here is SYNTHESISED and the page measures that rather than claiming otherwise**: `scripts/cdp.py`'s `KEYS` carries no row for `Backquote`, a digit or a Ctrl letter, the same gap M20 records for F2 and M21 for F5, so `synthetic` is asserted to have risen by exactly six and `trusted` not to have moved. What a synthesised key cannot prove is the ARRIVAL, and that is `bench/m22-switch/probe.py`'s clause in both engines |
| 4 | `band` | 13 | the fixture is **searched and not asserted** — the viewport in which the band overflows and still holds one whole button is about ten pixels wide and moves with the tray. Then the shrink floor is **the one the skin publishes** (`TASK_BTN_MIN_W`), the last button starts **out of view**, both chevrons are shown while it overflows with the one that has nowhere to go **disabled** (Windows 7's own rule), a real chevron click scrolls it on and another scrolls it back **through the shell's own `scrollBand`**, and the last button is reachable **at its own centre** with a real click taken by the shell. `aVerticalWheelMovesItNothing` is the positive control for `aDrivenHorizontalWheelScrollsIt`: a `deltaY` moves a horizontal-only scroller 0 px in both engines, so without it the wheel clause asserts whichever axis happened to work |
| 5 | `tray` | 8 | **exactly one STATUS icon**, which is the one way the row can be published wrong — `isTrayRow` and `isPinnedRow` are exclusive over all 256 flag words and the bit between them is `WITEM_MENU`, so a status icon carrying it is drawn in the BAND: a different picture rather than an error. Then the row is the desktop process's own, a real click ran its verb, **and the withdrawal asserted by KILLING the process** — which is the pair of clauses the kernel's two-step teardown was owed for. The kills are **aimed**: `theProcessesThePageStartedAreStillRunning` is a clause, because one reading an empty tray passes for a page that ended everything. **`and the kernel destroyed its windows too` is the DISCRIMINATOR a reader should key on**: with `win-destroy` in the log the kernel tore the window down and a surviving row belongs to the SHELL; without it, teardown never reached a window the dying process created |

The other **11** are the preamble and the envelope: isolation on the page and in the kernel, no
kernel error, no process faulted, the ratio the run asked for, the page was really driven, the
controls the page reports being the ones asked for, the page's own verdict, and COOP/COEP plus the
document actually served.

**`drive_gestures(env, "M22")` PERFORMS 19 GESTURES AND ASSERTS THE COUNT EXACTLY** — `M22_GESTURES
= 19` with `M22_LOAD1_GESTURES = 3`, so `M22.gestureLog` in load 2 must hold **16**. A constant and
not a floor: a drive that silently skipped half the gestures and left half the clauses unset is the
shape of a harness reporting on a page it never touched.

### Three controls, each a query parameter on the same document, each moving its own named subset

| `--negative` | what it breaks | red / intact |
| --- | --- | --- |
| `tray-outlives` | the shell REMEMBERS its tray rows instead of deriving them from `host.frames` | **3 / 70** |
| `band-clips` | `overflow: hidden` restored on the band | **3 / 70** |
| `save-to-window-fd` | the editor's defect restored, on ONE editor's argv | **5 / 68** |

Against **0 red** in the plain phase. Each figure includes `the page's own verdict is ok`, which
EVERY world turns and no control is named for — `_m22_fails` adds it, so each control's `subject` is
only what it is named for and the three worlds turn **2, 2 and 4** clauses of their own.

**`tray-outlives` IS NAMED FOR THE SHELL'S HALF OF THE WITHDRAWAL AND NOT THE KERNEL'S, AND THAT IS
A SCOPING AND NOT A WEAKENING.** `docs/PLAN-SHELL.md` §M22 asks it to turn "the withdrawal clause".
With the kernel fixed it turns **both readings** of the withdrawal — `the kill withdrew the icon`,
the plan's own sentence, and `and it went when the last holder of the description died` — and leaves
the kernel's `and the kernel destroyed its windows too` **green**, because the world is a cache over
the SHELL's rows and the host's frame table is untouched. That asymmetry is the whole reading: it is
what tells this control apart from a world where teardown stopped destroying windows.
**AND THE WORLD IS BUILT IN THE PAGE, WHICH THE PAGE RECORDS AS A FINDING.** The shipped shell has
no withdrawal step to skip — `trayRows()` is DERIVED from the host's frames on every sync — so there
is nothing a flag could remove, and `www/m22.html` wraps the shell's own `trayRows` in a cache
instead. A `setShellControls({trayOutlives})` key would be the better home and is a change in a file
that check does not own.

**`band-clips` WAS RESCOPED ON A MEASUREMENT AND THE MEASUREMENT CAME FIRST.** The plan row asks it
to turn "the reachability clause". It cannot: `overflow: hidden` still permits a programmatic
`scrollLeft` in **both** engines, measured — `inView: true, scrollLeft: 38` under the control — so
the chevrons and `revealSlot` go on working and the reachability clause **HOLDS**. What the world
really takes is the **driven wheel** and the computed `overflow-x` that says the control is in force,
and that is what its `Expect(failed=)` names. A control scoped to reachability would have turned
nothing (`bench/m22-band/probe.py`, clause 3 of the `--prove-failure` half, which prints the
conclusion in its own words).

**`save-to-window-fd` IS THE ASYMMETRY THE PLAN ROW ASKED FOR AND THE MEASUREMENT BORE IT OUT.**
`commitSave` returns the document's length, so three saves of the right size are reported, the title
follows, the dialog names the destination and the screen says `[saved N byte(s) to P]` — **and the
file is empty.** Every drawing clause holds; only the four byte clauses turn. The flag is **per-process
argv**, which is what leaves the EROFS refusal standing in a second editor that never saw it. In
Firefox it turns **exactly one of 32**. Constraint **314**.

`--negative no-isolation` must come out BROKEN: no SAB, no kernel, no desktop process, so nothing
publishes a pin, a tray row or a band.

### The publisher and the band, measured against the product before the check was written

    python3 bench/m22-pins/probe.py          →  8 of 8 clause(s) ok
    python3 bench/m22-band/probe.py          →  13 of 13 clause(s) ok

**`bench/m22-pins/probe.py` EXISTS BECAUSE ONE ROUTE WAS ALREADY WRONG WHEN IT WAS WRITTEN.** The pin
toggle was first published as a `WITEM_CONTEXT` row raised with `win_menu` from a right press on bare
desktop — **a row that can never be pressed**: the desktop window is neither surfaced nor text,
`#wirePointer` is wired on a SURFACE only, so the desktop process receives no `WEV_POINTER` at all
and `raiseMenu` never fires. A source read cannot tell those two worlds apart; this probe can, and it
drives `www/index.html` at its bare URL and nothing else. The pin list is
`/Users/Default/.taskbar-pins`, read fresh as **ENOENT**, `files\nterm\neditor` after the gesture,
the same after a reload, `files\nterm` after an unpin. `--prove-failure` **opens the same menu and
dismisses it with Escape**, which is the positive control for the gesture: a run in which the button
or the line appears anyway is measuring something other than the click.

**`bench/m22-band/probe.py` MEASURED THREE FACTS, EACH OF WHICH DECIDES A CLAUSE**, and it ran because
`src/wm/aero.mjs` carried a comment saying the band "SCROLLS RATHER THAN SHRINKS past its width"
while its CSS was `overflow: hidden` — both cannot be true, and the clipped half was the one that
shipped. At a **234 CSS px** viewport in Chrome the band reads `clientW 49, scrollW 87, over 38,
minBtnW 42`:

1. **`deltaX` moves it 38 px and `deltaY` moves it 0.** A check dispatching `deltaY` would assert a
   constant against a scroller that never moved — the shape of constraints 264 and 297.
2. **`overflow: hidden` does NOT stop a programmatic scroll**, which is what rescoped `band-clips`.
3. **The real bar, with the real stylesheet and the real `Taskbar`, reaches its last button.** A
   synthetic flex row proves the CSS; only the product proves the shell.

### The second engine, and the asymmetry only it could price

`bench/m22-switch/firefox-shell.py` drives Firefox 156 over `scripts/bidi.py` with real trusted
input on `www/index.html`, the **bare URL** — **32 named clauses, 29 green**. It scored 25 against
the two standing defects; with both fixed, **the three remaining reds are all the gate's own** and
§What is owed item 1 carries each address: two stale `KNOWN_RED` allowances the run itself asks to
delete, and one `defaultPrevented` read downstream of the dispatcher's `stopPropagation`. It reads
the chord table out of the page (`M22.chords` / `src/wm/chords.mjs`) so a
bench script never spells "Alt+\`": a label written twice is the drift `CLAUDE.md`'s own table exists
to prevent, and the copy that breaks is always the driver's.

**THE CHORD MEASUREMENT IS CONFIRMED THROUGH THE REAL SHELL AND NOT ONLY IN A FIXTURE.** Alt+\`
arrives `code: "Backquote"`, ``key: "`"``; Alt+Shift+\` arrives `code: "Backquote"`, `key: "~"` — the
engine disagreement the probe found, reproduced where it bites. Both `isTrusted: true`, both
`defaultPrevented: true`, both free of the host. **Alt+Tab appears nowhere** in the bar's or the
popup's text, `title` or `aria-keyshortcuts`; the start menu publishes **Alt+\`** and **Alt+Shift+\`**
verbatim and every band button announces a chord label.

**ONE CAPABILITY WAS ADDED TO THE DRIVER AND NOTHING ELSE IN THAT FILE CHANGED.**
`Firefox.set_viewport(width, height)` — CSS px, forcing the viewport, because `--width`/`--height`
are capped by the display and a launched size is not reproducible across machines. `scripts/bidi.py`'s
own self-test asserts it. The band overflows at a **340 CSS px** viewport with 4 slots there
(`clientW 135, scrollW 177, over 42`) against `www/m14.html`'s 232 px in Chrome — **the two pages do
not share a width**, so those figures are floors for a check and never constants (constraint 264's
rule).

**`--prove-failure` IS THE `save-to-window-fd` WORLD AND IT MOVES EXACTLY ONE CLAUSE**:
`theBytesAreInTheFileWhenItIsReopened`, one clause of the gate's count, with all five drawing clauses
still green and the editor's screen carrying one extra `[saved]` line above an identical `[saved 11
byte(s) to /Users/Default/untitled.txt]`. That is the asymmetry an `Expect(failed=)` should name, and
it is why the gate does not pin the editor's screen verbatim.

**`type_command` IN THE GATE CLEARS THE LINE WITH ctrl-U FIRST** (`TRM_DEF_KILL` = 21), so a chord
defect cannot also fail the save clause — the first run typed `` `~`1editor & `` at the shell and read
back `command not found`. With the dispatcher landed the chord no longer reaches the line at all, so
the helper now guards against a REGRESSION rather than against a known defect, which is the only
reason to keep it.

### What is owed, in files no M22 slice owned

1. **`bench/m22-switch/firefox-shell.py` HOLDS TWO STALE ALLOWANCES AND READS A CANCEL WHERE IT
   CANNOT SEE ONE. 29 of 32 green, 3 BAD, and all three are the gate's and not the product's.** Two
   are the gate refusing to pass on an allowance that is no longer true, which is the discipline
   working: `theTrayIconWentWhenItsOwnProcessDied` and `theKernelDestroyedItsWindowsToo` are GREEN
   and are listed in `KNOWN_RED` — "the defect is fixed, so PROMOTE the clause and delete the
   allowance", in the run's own words. The third is a measurement artefact of the capture phase:
   `RECORDER` reads `defaultPrevented` in a **bubble-phase** listener on `window`, and the
   dispatcher's `stopPropagation` means that listener is never called for a taken chord, so
   `prevented` keeps its initialised `false` in a run whose `switches` moved 0 → 1 and whose topmost
   window went 2 → 5. The event object is retained in the recorder's own `Map` and is still readable
   after the dispatch returns, which is where the fact lives. Constraint **315**.
2. **`scripts/cdp.py`'s `KEYS` TABLE HAS NO ROW FOR `Backquote`, A DIGIT OR A Ctrl LETTER**, which
   is the same gap M20 records for F2 and M21 for F5. `www/m22.html` synthesises six keys and
   **measures that rather than claiming it** — `theChordsWereSyntheticAndSaidSo` and
   `theSyntheticKeysAreCountedApart` are clauses — so what is unproven in Chrome is the ARRIVAL and
   not the binding, and Firefox has no such gap.
3. **`docs/PRD-SHELL.md` §10 STILL LISTS TWO QUESTIONS THIS MILESTONE ANSWERED**, and no M22 slice
   owned that file. §10.3's chord is settled by **D41**; §10.2's "where persisted shell
   configuration lives" is answered by `${std.sessionDir(env).dir}/.taskbar-pins` — one name per
   line, `#` comments, deduped, `PINS_LEAF` the one definition of the leaf. Its R25 row also still
   states `src/bin/editor.mjs:247` writes `[saved]` to the window fd as **present tense**; that is
   now false outside `--save-to-window-fd`.
4. **`README.md:59` SAYS 298 CONSTRAINTS** and is owed **319**. It was owed 301 by M18, 305 by M19,
   306 by M19a, 308 by M20, 311 by M21 and 314 by M22's docs round, and is still not in any slice's
   file list.

### What is NOT done

**A FORWARD CHORD FOLLOWED BY A REVERSE DOES NOT RETURN A READER TO WHERE THEY WERE.** A raise
re-orders the kernel's stack, so Alt+\` then Alt+Shift+\` walks `4 → 3 → 2` — measured. The page
asserts each direction against the published stack **as it was at that press** (one modulo over
`win-state`'s `wins.stack`, desktop excluded), which is honest about what was built. Windows 7's own
answer is a **held-chord transient order** that only commits when the modifier is released; it would
live in `src/wm/taskbar.mjs` and would move `theReverseChordWentTheOtherWay`. Not built, and the
clause is written against the behaviour that exists rather than the one that is wanted.

**NO KEYSYM IS BOUND IN `editor` ANYWHERE, AND THE ABSENCE IS MEASURED RATHER THAN AN OVERSIGHT.** A
**TEXT** window delivers no keysym at all: `Terminal.#key` returns early when `bytesForKey` gave no
bytes (`src/wm/terminal.mjs:80-81`) and `keysymForKey` is consulted only in the SURFACE handler
(`src/wm/winhost.mjs:923`). A real F4 into the Save As dialog left `WinHost.stats.menus` at **0**. So
F4, F2 and the arrow keys are unavailable in that dialog, and nothing labels them — ctrl-T raises the
type menu instead, and ctrl-S / ctrl-shift-S are told apart by `ev.mods & WMOD_SHIFT` on the **same**
byte 19. **A keysym for a text window is a change in `src/wm/terminal.mjs`**, not in the program.

**THE TRAY HOLDS EXACTLY ONE ROW AND NOTHING ELSE PUBLISHES ONE.** `src/bin/desktop.mjs` publishes
`Task Manager` unconditionally; no other program in `/usr/bin` has a tray row, so the
withdrawal-on-death path has one publisher and the "withdrawn when its process dies" clause has one
subject. A second publisher is the next real test of it.

**THE BAND'S OVERFLOW STATE IS ONLY REACHED BY NARROWING THE VIEWPORT.** Both probes search for the
window in which the band overflows rather than opening a dozen programs, because the subject is a
band narrower than its content and the viewport is the one input that produces that without depending
on how many programs a desktop happens to stage. A reader on a 1,280 px desktop does not meet the
chevrons until they open roughly thirty windows, so **this is a correctness fix with no visible
change on a normal desktop** — which is also why it had shipped broken behind a comment that said
otherwise.

**THE PIN LIST IS THE FIRST PERSISTED CONFIGURATION IN THIS SYSTEM AND IT HAS NO FORMAT VERSION.**
One name per line is deliberate — it is `grep`-able, hand-editable and diffable at a real prompt —
but a second setting would want a second file or a format, and `docs/PRD-SHELL.md` R27's per-folder
view state is that second setting. Nothing here decides it.

## M23 — thumbnails, views, the breadcrumb, search, and the display list's image op · done · 4 days

**One display-list op, one new errno, no syscall.** `DL_BLIT: 8` takes `DL_MAX` from 7 to 8 and
`EBADMSG` (**9**, WASI preview1's number) is newly exported; `NSYS` stays **63** and `docs/ABI.md`
§Two counts still closes at `63 + 16 - 4 = 75`. The op names a **data-object fd** and carries **no
destination extent**, which is the decision the whole row turns on: a payload is already
kernel-owned and refcounted (constraints 240, 241), so the lifetime problem was already solved, the
kernel validates with `decodeBitmap` and never learns a format, and the size is chosen where the
decode happens rather than where the draw does. `encodeBlit(fd, x, y)` and `blitFdOf(op)` are
declared inverses and the only two places `a2` is spelled. Constraints **317**, **318** and **319**
carry what the measurements established, and **D42** is the decision on the decode site.

`scripts/check.py --only m23` is **45 expectations, all green, 10.06 s** headless at dpr 2 on
Chrome 158, and all four Firefox gates are green. `node bench/m23-blit/probe.mjs` is **53 of 53**.

### The decode measurement came first, and it falsified the plan's own premise

`bench/m23-blit/` ran **BEFORE** `DL_BLIT` had a caller, because R26 is unbuildable without an
answer to "where does a PNG become pixels". `docs/PLAN-SHELL.md` §M23 asserted that *"a locked-down
realm has no `createImageBitmap`"*. **It is FALSE, in both engines.** `createImageBitmap` is not
among the 11 entries in `TARGETS` in `src/libos/lockdown.mjs` — checked by **importing the exported
data in the measuring page** rather than by grepping the file, which is this repository's own rule
for that table.

**AND A PRESENT BINDING IS NOT A USABLE ONE, WHICH IS THE QUESTION THE PLAN ROW DID NOT ASK.**
Constraint 219 is the precedent: an `OffscreenCanvas` transfer does not arrive at a process that is
spinning or parked, only at one awaiting a macrotask. `program.mjs` runs a real program on a real
kernel and starts a **fresh** decode of `/usr/share/logo.png` in each of the three states a process
can be in:

| state | result |
| --- | --- |
| parked in `nanosleep` | **nothing settled** — 406.81 ms park, and not after one microtask either |
| spinning synchronously | **nothing settled** — 400 ms |
| awaited | **settled**, 0.30 ms in Chrome and 0.12–0.18 ms across Firefox runs |
| cold, from scratch | **7** macrotask turns in Chrome, **5** in Firefox |

Then it closes the gap between "a promise settled" and "a thumbnail exists" by reading the pixels
back through `OffscreenCanvas` + `getImageData` and comparing them to `/usr/share/logo.rgba` — the
same image this repo already stores as a `DOBJ_BITMAP` payload. **maxDelta 0, 256 of 256 opaque
pixels identical, in both engines.**

**BOTH HALVES OF M6 ARE CONFIRMED LIVE IN THE MEASURED REALM, which is what makes these figures
about the realm M6 ships and not about an unprotected one**: 10 bindings stripped with 0 remaining,
and `eval` refused by the CSP. `scripts/serve.py --no-csp` flips that second reading to
`no: eval returned 2`, which is the difference between a measurement and an assumption.
`bench/m23-blit/firefox-decode.py` re-asks the whole thing over WebDriver BiDi at dpr 1 and **gates
on AGREEMENT with Chrome rather than on the answer** (exit 4 on disagreement), because a decode site
available in one engine is not a decode site.

**THE VERDICT IS (a), THE PROCESS — WITH A CLAUSE THAT CONSTRAINS THE DRAWING PATH — AND (b) IS
RECORDED AS REJECTED.** The kernel awaits macrotasks so it *could* decode; what that hands it is an
image-format parser over untrusted bytes in the only privileged realm in the system, which is the
direction M6 exists to reverse and the direction `src/fs/`'s purity rule exists to keep a fuzz target
out of. **(c), the `.rgba`-only fallback, survives as the ERROR PATH and not as the design**:
`createImageBitmap` rejects on a format the platform will not take and on corrupt bytes, recorded as
`rejected: <message>` rather than as a fault. D42 carries all three.

**SO `run` IN `src/bin/files.mjs` IS `async`, AND THAT IS A CONSEQUENCE AND NOT A STYLE.** A
synchronous thumbnail loop over a directory cannot exist; `src/libos/syscall.mjs` needs no change and
MUST NOT get one, because nothing here asks a parked process to observe anything. The only suspension
points are `fillThumbs`'s and they are all before the poll; `paint` never decodes and never evicts.
Constraint **318**.

### Three driven proofs, 45 expectations, and five gestures counted exactly

`www/m23.html` is a live desktop at its bare URL and the harness at `?proofs=1` (constraint 283).

| | proof | clauses | what it asserts |
| --- | --- | --- | --- |
| 1 | `blit` | 9 | the pixels, **with both the destination and the clear colour taken off ops the page TAPPED** — a page that restated "where the payload is and what colour it should be" asserts the wrong pixel the first time `thumbFit` changes. Constraint 224 is its own clause, because `pixelColor` and `cssColor` differ only in the alpha field and an assertion that held for both could not tell them apart. One payload is **TRANSLUCENT over a known ground**, which is the only reading that separates a renderer that composites from one that overwrites — and `putImageData` overwrites. The transport is read apart from the picture: an empty payload map and no map are the same screen, so `blitsUnbacked` and `thePayloadsRodeTheBatch` are the two clauses that tell them apart. **The program runs TWICE and the two pictures are asserted EQUAL**, because an account arrives on a process's DEATH and `WinMgr.reapPid` destroys a dying process's windows (constraint 316) — so one run cannot hand the page both the points to read and the pixels at them |
| 2 | `refuse` | 9 | **six attempts, five distinct errnos, each its own expectation** — EBADF twice (no such fd, and a negative fd: two ways to name the same absence, which is why six attempts owe five errnos), EINVAL on an fd that is not an `F_DATA`, ENOTSUP on an object that never offered `DOBJ_BITMAP`, ENOENT on offered-and-never-written, EBADMSG on bytes that contradict their own header. Then the batch refused **WHOLE**: a good fill riding a bad blit is read as **five points of its own rectangle**, because a fill that landed and was covered by nothing is a rectangle and not a pixel, and the page's tap never saw the batch |
| 3 | `shell` | 15 | R26 through R31 read back out of the display list with `textOfOps`. The mode argv named, **asserted through `viewFrom` and the opening frame's label** — an account is a reading AT EXIT and this run steps the mode half way through, which the first draft of this clause got wrong and went red against a run that had done everything right. Then a real Ctrl+wheel stepping the mode, every crumb segment drawn where `crumbHit` looks (the two halves are **declared inverses**, so this is the clause that says a reader pressing a word reaches that word), a real click navigating, a real click selecting the cell `itemBox` names, and the search read **out of the display list and not out of the account** because the query is cleared by the navigation that follows it. The thumbnails close it: `drewPictures + drewIcons === shownRows` is R26's fallback **as arithmetic**, so a blank cell is a different number and not a missing one; the extent is recomputed from the program's own `thumbFit`; and the payload's pixels are compared against `/usr/share/logo.rgba` **fetched over HTTP from the file the provider mount serves**, so the page is not comparing two copies of one image |

The other **12** are the preamble and the envelope: isolation on the page and in the kernel, no
kernel error, no process faulted, the ratio the run asked for, the page was really driven, the
controls the page reports being the ones asked for, **the ground truth being the file the mount
serves** — a 404 or a short file is a RED CLAUSE and not a silently skipped comparison — the page's
own verdict, and COOP/COEP plus the document actually served.

**`M23_GESTURES = 5`, A CONSTANT AND NOT A FLOOR**, and none of the five worlds stops the drive
early, so one constant serves all six phases.

**THE THUMBNAIL PIXELS ARE ASSERTED WHERE THE SOURCE IS LOCALLY FLAT, AND THAT IS A MEASUREMENT
RATHER THAN A HEDGE.** A payload is produced by `drawImage` into a scratch canvas, so a 16×16 logo
in a 96 CSS px cell at dpr 2 is RESAMPLED to 32×32 and an interpolated pixel is not any source
pixel. The clause therefore samples only destination pixels whose whole 3×3 SOURCE neighbourhood is
one colour — where no interpolation kernel can change the answer — and it reports how many points
qualified. At dpr 1 the payload is 1:1 and every point qualifies.

### Five controls, each moving its own named subset, and the asymmetries are the readings

| `--negative` | what it breaks | red / intact |
| --- | --- | --- |
| `no-payloads` | the page's wrapper drops the payload map one layer below the renderer | **6 / 39** |
| `no-refusals` | `m23blit` makes NONE of the six bad calls | **9 / 36** |
| `whole-payload` | a well-formed bitmap written where the torn one goes | **5 / 40** |
| `no-thumbs` | `files --no-thumbs` decodes nothing | **6 / 39** |
| `blit-unvalidated` | the kernel forwards a payload `decodeBitmap` refuses | **5 / 40** |

Against **0 red** in the plain phase. Each figure includes `the page's own verdict is ok`, which
every world turns and no control is named for — `_m23_fails` adds it, so each control's `subject` is
only what it is named for. **`_M22_PRE_RED` was the pattern's first draft and is deleted**: emptying
it was not enough, because that verdict label was riding in it.

**WHAT EACH ONE LEAVES GREEN IS WHY IT IS WORTH RUNNING.**

- **`no-payloads` LEAVES ALL SIX ERRNO CLAUSES GREEN.** The refusals are the KERNEL's and this world
  is the RENDERER's, so a check that confused the two is reported here rather than passing. `and the
  extent is the payload's own` holds too — one pixel past a payload that drew nothing is still the
  clear colour — and so does `and both payloads rode the batch`, because the map DOES reach the page
  and the wrapper drops it one layer below. Those two holding is what says this control is the
  renderer's and not the transport's.
- **`no-refusals` IS THE ONLY WORLD THAT CAN ANSWER "ARE THE ERRNO CLAUSES COUPLED TO THOSE CALLS?"**
  An assertion over a constant still inverts and still fires, so `--prove-failure` cannot.
  `theRefusedBatchesNeverReachedThePage` **HOLDS**: with no refusal attempted the page still sees
  exactly the two batches the program sent — the same number for the opposite reason — so a control
  scoped to it would turn nothing, and it is deliberately not named here.
- **`whole-payload` LEAVES `theSixAttemptsAnsweredFiveDistinctErrnos` GREEN, measured rather than
  assumed.** The sixth attempt answers `0` instead of EBADMSG, so the six rows still carry five
  distinct answers — the clause counts distinctness and not which five.
- **`no-thumbs` LEAVES `every row drew a picture or its type icon` GREEN, and that is the whole
  difference between a fallback and a blank cell.** A row with no picture keeps the icon it would
  have had, so the arithmetic holds either way. `wanted` still counts the candidates while `decoded`
  goes to 0, which is what tells this world from a mode that has no pictures to find.
- **`blit-unvalidated` IS SCOPED TO THE BYTES AND NOTHING ELSE.** The fd is still resolved and the
  format still fetched, so EBADF, EINVAL, ENOTSUP and ENOENT are **unmoved** and the well-formed
  blit still draws every colour it asked for. The renderer then meets a payload its own
  `decodeBitmap` refuses and counts it UNBACKED — the renderer's refusal is the second line of the
  same argument and must not be the first, which is exactly what that fourth clause reads.

**`blit-unvalidated` IS THE FIRST M23 CONTROL WITH NO BOOT CFG KEY, AND IT IS A `repo_fixture` FOR
THAT REASON.** `setBlitValidated` is exported from `src/kernel/calls.mjs` and nothing calls it —
`src/kernel/kernel.mjs` reads no `cfg.blitUnvalidated`, where every other bench-gated hook lives. The
fixture needles that module's own initial value in the **served bytes**, asserting the needle occurs
exactly once before it writes anything, and `_patch_tree` refuses the control with `Gate.FIXTURE`
rather than running a green world if the line is reworded or a second copy appears. `www/m23.html`
measures whether the world was built at all: if the EBADMSG attempt is still refused it says the hook
is missing and refuses, rather than reporting a control that turned nothing.

`--negative no-isolation` must come out BROKEN: no SAB, no kernel, no process, so nothing decodes and
nothing draws.

### The geometry that moved, and the trap it set

`HEAD_H` went **22 → 28** and `VIEW_TOP` **22 → 50**, because the address strip is a band that did not
exist. **`rowTop` was reading `HEAD_H` and had to be changed to read `VIEW_TOP`** — they were the same
number until the strip arrived, so nothing in the code looked wrong, and leaving it put the rows 22 px
above the viewport that bounds them and turned **fourteen of `www/m18.html`'s clauses**. Every reader
outside the program computes from the exported metrics, which is why nothing else needed changing:
`itemBox` calls `rowTop` in the rows flow, `itemAtPoint` calls `rowAt` and is its declared inverse,
`scrollMaxFor` calls `scrollMax`, `pageStepFor` calls `rowsThatFit`, `focusBoxFor` calls `focusBox`
and `bandItems` calls `bandRows` — **so a driver that already aims with the old Details names is
aiming at the same pixels.**

**AND `scroll` IS AN OFFSET ALONG `axisOf(view)`, NOT A `y`.** List is the one mode that flows in
columns and scrolls sideways (`"x"`; every other mode is `"y"`), which is the whole distinction
between List and Small Icons and is why the axis is a function of the mode rather than a constant.

**THE PLATE IS THE READABLE ADDRESS OF THE ICON BOX, and it exists so a driver outside the process
need not re-derive `cellItem`'s private `iconX`/`iconY`.** A letterboxed thumbnail gets a square fill
of side `px(view.icon)` under it, so a second engine can locate the box without a copy of the
program's arithmetic. `M23.blitReadback(title)` is the page's function a driver asserts with, and
`M23.aimAt(what, key)` finds the search field and the view button **by scanning `crumbHit`** rather
than by restating `wCss - VIEWBTN_W`; it returns `{error}` rather than throwing, because a throw
arrives at a driver as `null`.

### What the second engine found, and what it is a gate on

Four gates, all green, all with real trusted input over WebDriver BiDi on Firefox 156 at dpr 1:

    python3 bench/m23-blit/firefox-decode.py   →  exit 0, and it gates on AGREEMENT not on the answer
    python3 bench/m23-blit/firefox-views.py    →  7 of 7 clause(s), on the LANDING page
    python3 bench/m23-page/firefox-blit.py     →  5 of 5 clause(s), on the BARE URL
    python3 bench/m23-files/firefox-files.py   →  8 of 8 clause(s)

**THE RATIO IS WHERE THIS ROW'S BILL WOULD HAVE BEEN, AND IT WAS PAID BEFORE IT WAS DUE.** A 16×16
source produces a 16×16 / 24×24 / 32×32 payload at dpr 1 / 1.5 / 2 and the blit lands at
`plate.{x,y} + round((plateSide − fit)/2)` in all three — so `thumbFit`'s ratio multiplication and
the blit's device-px centring agree across both engines and three ratios. `scripts/bidi.py` gained
`Firefox.set_dpr(ratio)` for it: measured on Firefox 156, **2 and 1.5 both arrive UNROUNDED, the
ratio SURVIVES a navigation** (so it is set before the page under test loads), and `None` puts 1
back. `Firefox.held(*names)` now carries TWO readings, pointer AND wheel — a `wheel` delivered inside
the block carries `ctrlKey === true`, `isTrusted === true`, `deltaMode === 0`, and the delta is CSS
px and not CDP's device px (constraint 297).

**THE TWO DECODE ROUTES PRODUCE THE SAME EXTENT, AND THE GATE ASSERTS THAT AGREEMENT RATHER THAN
EACH ROUTE.** A `.png` through the platform decoder and a `.rgba` through `decodeBitmap` each draw
ONE `DL_BLIT` at the extent `thumbFit` owes at the measured ratio. The view BUTTON cycles `details`
→ `tiles` (the next `VIEWS` row, wrapping) and Ctrl+wheel **CLAMPS at the end of the table and steps
back with a negative delta — both edges hold**, with `devicePixelRatio` asserted unchanged, so the
window cancelled the browser's own zoom. A file nothing can decode draws **2 `DL_FILL_RECT`s of its
type icon inside its own cell** and `--thumb-no-fallback` takes exactly those two away and nothing
else.

### What is owed, in files no M23 slice owned

1. **`bench/m23-files/probe.py` IS 17 OF 18 AND EXITS 1, AND THE RED IS THE PROBE'S AIM AND NOT THE
   PRODUCT.** `the pixels are the logo's` fails at **dpr 2 and at dpr 1 alike** — both sample points
   read `rgba(242,244,248,255)`, the paper colour — in a run where the op reached the renderer and
   drew: `blits 2 op(s)/2 drawn/0 unbacked`. The pixels themselves are right where they are sampled
   through the program's own geometry: `theDrawnPixelsAreThePayloadsOwn` is green in the registered
   check and `bench/m23-page/firefox-blit.py` reads `files` **18 of 18 pixels exact**. The probe
   samples "two pixels inside the op's own origin" and the plate-centred blit is not there; the fix
   is `M23.blitReadback`'s own arithmetic, or `thumbFit` plus the plate. **It reports rather than
   passing, which is the harness behaving correctly.**
   **ITS OTHER TWO REDS CLOSED BY BEING FOUND.** The committed artifact predates the wiring and
   carries three: this probe is what located `DL_BLIT`'s payload channel being unconnected end to
   end — three lines in three files, `src/kernel/calls.mjs` passing three arguments,
   `src/kernel/wins.mjs` declaring two, `src/wm/winhost.mjs` calling `replay` with one — and said so
   in its own diagnosis rather than reporting a program defect. All three agree now.
2. **`docs/PRD-SHELL.md` R26 STILL SAYS A DECODE MUST HAPPEN "not inside a locked-down realm"**, and
   no M23 slice owned that file. D42 is the answer: inside the realm is exactly where it happens, and
   the constraint is the TURN and not the realm.
3. **`src/kernel/kernel.mjs` OWES A `cfg.blitUnvalidated` KEY** if `blit-unvalidated` is to stop being
   a served-bytes fixture. Every other bench-gated hook lives there; `setBlitValidated` is exported
   and has no caller.
4. **`scripts/cdp.py`'s `KEYS` TABLE CARRIES NO PRINTABLE LETTERS**, which is the same gap M20
   records for F2, M21 for F5 and M22 for Backquote. `www/m23.html` synthesises the `q` that collects
   an account and says so; every POINTER gesture and the typed query are REAL input, so what is
   unproven in Chrome is a key's ARRIVAL, which is M18's subject and not this one.
5. **`README.md:59` SAYS 298 CONSTRAINTS** and is owed **319** — see M22 §What is owed item 4, where
   it has now been owed by six consecutive rows.

### What is NOT done

**R29 LANDED IN PART AND R30 DID NOT LAND AT ALL, SO THE ROW'S "CLOSES R26–R31" IS OVERSTATED.**
R29's Details-pane *content* is there — the selection's count and its summed size, in the status
strip that already existed rather than in a fourth band, and the sum is over **FILES** because a
directory's `st_size` is the size of its own entry table and not of what is in it, which the sentence
says: `3 selected · 2 files, 5 KB`. **R29's navigation pane and its splitter do not exist**
(`grep -c 'splitter' src/bin/files.mjs` → 0), and **R30's column resize, its double-click auto-fit
and its per-folder persisted widths do not exist either.** R26, R27, R28 and R31 are closed.

**A10 IS ANSWERED AS A COST AND NOT AS A FIX, AND THAT IS ALL THIS ROW COULD ANSWER IT WITH.**
`account.statMs` beside `account.stats` prices the call that would go away; A10's actual fix is a
`readdir` that returns the stat beside the dirent, which is `src/abi.mjs` and a different row.

**R27's "REMEMBERED PER FOLDER" IS THIS PROCESS'S MEMORY AND SAYS SO.** `viewsRemembered` is a count
of folders, so a check can tell a remembered mode from a defaulted one — but it dies with the
process. M22's §What is NOT done named per-folder view state as the second persisted setting the pin
list's format would have to answer for, and **nothing here decides it**: there is no file, no format
and no version.

**`src/bin/imgview.mjs` CANNOT MOVE TO `DL_BLIT`, AND THE REASON IS THE OP'S OWN SHAPE.** The op
carries no destination extent, so the only way to choose a size is to produce a payload at that size
— and this window's whole picture is `drawnBox`'s integer upscale. At the 496×448 client `drawnBox`
works through (scale 28, extent 448×448) that is **802,824 payload bytes per repaint against 8,224
bytes of fill-rects** for the same picture. The op `imgview` wants is a blit WITH a destination
extent, which is an ABI change and not a call site. So the program keeps its fill-rects and gains
`iconBox(extent)` instead — the type-icon glyph for a PNG, derived from ratios so a clause reading
its pixels back calls the function rather than restating it, which is the trap `drawnBox`'s own
comment records three drivers falling into. `row.drawn` is UNCHANGED and stays absent for a PNG,
which is what keeps m10 PROOF 4 green. Constraint **319**.

**A THUMBNAIL BUDGET OF 8 MiB IS ~8 ONE-MEGABYTE PICTURES FOR THE WHOLE SYSTEM.**
`DOBJ_BUDGET_BYTES` is shared with the clipboard and the drag, which is why `THUMB_CAP` is DERIVED
from `DOBJ_CAP` less a four-object reserve rather than spending what is there. `THUMB_MAX_SIDE` is
**511**, derived from `DOBJ_MAX_BYTES` and `BITMAP_HEADER`; one `dataobj_set` call carries **16,349
pixels**, so **127×127** is the largest square that fits one call and above it the write is a
short-count loop with `DOBJ_F_APPEND`. None of those four numbers is written down — every one is
derived from `src/abi.mjs`. **What is not built is eviction under pressure by anything but the cap**:
`evicted` and `released` are counted and `released === decoded` is asserted on exit, but no run in
this repository opens a directory holding more picture files than `THUMB_CAP`, so the cap's own edge
has never been crossed by a gate.

## M24 — a package installer, with Debian's format · done

The owner asked for it twice: *"i want programs like neovim, map viewing, etc. to be able to be
pluggable into the os. we should be able to use them easily and provide the same interface that
other operating systes do"*, and later *"i want to complete the package installer."*

**A reader installs a `.deb` and the program it carried runs by name.** `bench/m24-pkg/drive.py` is
**29 of 29**, driven through `sh` on a real kernel against a real journalled filesystem, on a volume
the page wipes first. Every clause goes through the prompt a reader types at rather than through the
installer's own return value — `pkg` could unpack perfectly into a directory no PATH names, and a
clause written against its account would pass.

```
$ hello                    sh: hello: command not found   (127)   <- BEFORE, and it is the clause
$ pkg install /usr/share/archives/hello_1.0-1.deb                 that makes the rest evidence
                           installed hello 1.0-1 (2 file(s)) under /Users/Default
$ hello                    hello, world                   (0)
$ pkg list                 hello 1.0-1 all 2 file(s)
$ pkg remove hello         removed hello (2 file(s))
$ hello                    sh: hello: command not found   (127)
```

### The format is Debian's, and a reader that was not written here says so

`src/libos/deb.mjs` reads and writes the real container: `ar` (8-byte magic, 60-byte member
headers, even padding) wrapping `ustar` members (512-byte headers, octal modes, checksums), with an
RFC822 `control` stanza. `bench/m24-pkg/codec.mjs` is **29 clauses**; `crosscheck.sh` hands the
bytes to the system's own `ar` and `tar` and they read it — **"AGREED: every reader present on this
machine read it as a .deb."** `dpkg-deb` is absent on macOS and the script SAYS so rather than
skipping it.

**THE CROSS-CHECK EARNED ITS KEEP ON THE FIRST RUN.** `writeAr` appended GNU `ar`'s trailing-slash
name terminator and `readAr` strips one — it must, to read GNU's output — so the round trip passed
while BSD `ar` read the member as literally named `debian-binary/` and `ar x` failed on every
member. **A codec wrong in the same way twice round-trips perfectly**, which is the whole argument
for a reader nobody here wrote.

### Three facts measured before anything was built on them

- **THE EXECUTE BIT IS NOT "THE HOLE"**, which is what the parked `bench/m24-install/` note called
  it. That is true of the PROGRAMS and false of the ABI: `SYS_chmod` is syscall 32 with a kernel
  handler and a VFS implementation, and `open(path, flags, mode)` takes a mode at CREATE time. So
  an installer sets the mode itself and borrows no bit from anybody (`bench/m24-pkg/probe.mjs`,
  8 of 8).
- **ROOT IS NOT EXEMPT.** A `0o600` file is refused exec even for uid 0 — this filesystem's
  deliberate departure from POSIX — which makes a package's declared mode **load-bearing rather
  than advisory**. The installer chmods every payload file to what the archive declared, including
  on a re-install, because `open`'s mode applies only on CREATE.
- **A `.desktop` ENTRY IS NOT AN RFC822 STANZA.** `src/libos/deb.mjs`'s header claimed control
  files and desktop entries were one format sharing one parser. They are not: an entry is
  `Key=Value` under `[Group]` headers. `bench/m24-pkg/codec.mjs` caught it by handing one to
  `parseControl` and being refused, and the clause now asserts the refusal both ways round.

### Why the root is not `/`, which is the one place this parts from dpkg

`/usr` is a provider-backed read-only mount built from a frozen manifest and there is no
`SYS_mount`: a write answers EROFS and no process can change it. So the root is the session tree
D40 seeds, and **`dpkg --root=DIR` is the precedent rather than an excuse**. `<root>/usr` is this
system's `/usr/local`: the session tree's own `bin`/`lib`/`share` are the SEED's copy of the base,
and a package's land beside them under `usr/`, never mixed in — which is also what lets `pkg
remove` be sure every path it unlinks is one a package put there. `PATH` is
`<session>/usr/bin:/usr/bin`, the install prefix FIRST, which is `/usr/local/bin:/usr/bin`'s order
and reason.

### `~` WAS THE ROOT OF THE FILESYSTEM, and that was the owner's other report

> *"the default ~ path should not be the root path. should be the usr's path."*

`src/bin/sh.mjs` had `const DEFAULT_HOME = "/"`, so `~` meant the root — where a reader owns
nothing: the mount points, a read-only `/usr`, `/proc`, `/dev`. It now comes from
`std.sessionDir`, the ONE function that decides where a session lives and says `why` when there is
none, and the shell chdirs there at startup as every terminal on every Unix does. Asserted through
three separate code paths, because `$HOME`, `~` and the starting directory are three: `pwd` says
the session tree, `echo $HOME` agrees, and `cd /` then a bare `cd` returns there.

### A package reaches the menu the way it does on Linux

`std.parseDesktopEntry` reads an entry and `src/bin/desktop.mjs` LISTS
`usr/share/applications`, publishing a row per entry. **Nothing is hard-coded about `hello`** — a
second package appears for free, which is the point of reading a directory rather than a list
(`docs/research/10-freedesktop-shell.md` §3).

### WHERE `~` IS, AND WHERE THE DESKTOP DIRECTORY IS — measured, after a reader reported neither

The owner asked *"where is the desktop directory?"* and then reported seeing no `~/Desktop`. Both
answers are measurements and the second one cost two wrong diagnoses first.

**`ls ~` on a live system, with a desktop running:**

```
Desktop/  bin/  include/  lib/  share/  usr/  var/
```

- **`~` is `/Users/Default`**, D40's writable copy of the base, chosen by `std.sessionDir`.
- **`~/Desktop` is created by the DESKTOP PROCESS and not by the seed.** `ensureDeskDir` lives
  inside `src/bin/desktop.mjs`'s `publish()`, which runs at startup and on Refresh — measured
  `absent before the desktop ran: true`, present after. So a kernel with no desktop has no
  `~/Desktop`, which is correct and is why a bench page that never spawns one sees ENOENT.
- **`usr/` and `var/` are M24's**: `usr/bin` is where a package installs and `var/lib/pkg/status`
  is the database. They appear in a reader's home because the install prefix is `<root>/usr`.
- **A tilde works in an ARGUMENT**, not only in `cd`'s builtin. `shlex.expandWord` expands it per
  word with `home` passed (`src/bin/sh.mjs:157`).

**TWO WRONG DIAGNOSES, recorded because both were confident.** First: that `i === 0` in
`src/libos/shlex.mjs` meant "only the command word" — it indexes SPANS WITHIN ONE WORD, which is
correct POSIX, so `echo a~b` stays literal. Second: that the shell did not pass `home` for
arguments — it does. Reading the source produced both; only running it produced the answer.

**AND THE CLAUSES THAT MEASURED IT WERE REVERTED, which is the more useful finding.** They were
added to `check_m24` and spawned `src/bin/desktop.mjs` to make the question askable. That page
already runs about twenty `sh` processes in one kernel, and a desktop on top of it answered
`spawn desktop: EIO` — after which every shell spawn returned `undefined`. **The plain run survived
and the NEGATIVE CONTROL was the run that tipped over**, which is the worst shape available: a check
whose control is the thing that destabilises it has lost the half that proves it can fail. The
inversion went BROKEN with 0 expectations in the same run.

It was also the wrong check. Whether a desktop process creates its own directory is `check_m14`'s
and the landing page's subject; `check_m24` is about installing a package. **A clause worth having
in the wrong check is still worth removing**, and the measurement lives here instead — where it
costs no registered check its stability. If it is ever wanted as a check, it belongs on a page that
boots ONE desktop and nothing else.

### What is NOT done, and the limits as they stand

- **THE MENU'S DRAWING IS NOT ASSERTED, only the data it is built from.** The desktop process reads
  the directory when it STARTS and holds a window for its lifetime, so a row appears after an
  install only once a shell restarts. The clauses call the same `std` function the menu calls, on
  the same path. **The install-then-restart gap is real**: a reader who installs something must
  reload to see it in the start menu. Closing it needs the desktop to re-read on a signal or a
  filesystem watch, and neither exists.
- **`Icon=` IS NOT HONOURED.** An entry carries a NAME and this ABI carries an integer, so every
  installed program gets the program icon. Mapping names onto `WICON_*` needs the Icon Theme
  Specification's lookup.
- **`Exec` FIELD CODES ARE NOT SUBSTITUTED.** `%f` and `%u` pass through literally. Stated in the
  reader rather than left for a caller to discover.
- **NO DEPENDENCIES, NO VERSIONS COMPARED, NO REPOSITORY.** `Depends` is parsed and ignored;
  installing twice is an upgrade by name and never by version order; there is no `pkg update` and
  nothing fetches. A `.deb` is a file a reader already has.
- **A HALF-INSTALL IS REPORTED AND LEFT.** Rolling back would mean deleting paths a previous
  version of the same package may own, and this program cannot tell those from the ones it just
  wrote — `dpkg` has the same failure mode and calls the result half-installed. The reader is told
  which path refused and how many files had been written.
- **WASM IS NOT PART OF THIS.** The owner's original ask named neovim, which needs the parked WASI
  runtime; that work is at `~/claude/web-os-m24-parked/` with its own README, and this milestone is
  the half a WASM program would also need — something has to install it.

### Two checks asserted the base's contents and had to follow it

Adding `bin/pkg` and `share/archives/hello_1.0-1.deb` to `USR_ENTRIES` broke two checks, and both
now assert the right thing rather than being loosened.

- **`m19a`'s 39 files and 6 directories are DELIBERATE LITERALS** — its own docstring argues that
  deriving them from `USR_ENTRIES` would let the subject define the expectation, so the clause
  could not fail. They are the measured **41 and 7**.
- **`m10` DRAGGED THE WRONG FILE.** It aimed at `/usr/share` row INDEX 1 (`logo.rgba`); `archives/`
  sorts first, so row 1 became `logo.png` — a 16x16 PNG `imgview` has no decoder for — and three
  clauses went red. **That file's own comment predicted it and this is the THIRD time it has come
  true in the same place**: first the restated row geometry, then the CSS-to-surface scale, now the
  index. It looks the row up by NAME now. The package also moved into `share/archives/` (where apt
  keeps fetched archives), though that alone did not help — adding a DIRECTORY shifts a listing
  just as a file does.

### The control was rescoped twice, both times by the gate rather than by reading

`--control-no-install` skips the sample package's install and nothing else. It began at ten
declared clauses and is now **twelve**, and the run — not a re-reading — moved it each time:

- It first skipped only the FIRST install, so the "installing it twice" clause performed a real one
  and everything downstream went green in a world declared to have no install in it.
- Then a blanket `pkg install` suppression also swallowed the two REFUSAL clauses, which install a
  non-package and a missing file on purpose. The gate printed **"CONTROL TOO WIDE: it also
  moved ..."**.
- `and the file is gone from disk` **HOLDS** under the control and should: with nothing installed
  there is nothing to remove, so its ENOENT is the file's ABSENCE rather than its removal. Recorded
  in `CONTROL_HOLDS_BY_DESIGN` rather than demanded.
- The `NoDisplay` clause WROTE a file into a directory the installer creates, so it failed ENOENT
  for a reason unrelated to the flag it tests. A clause about a parser must not need a filesystem;
  it parses a string now, like its two siblings.

## M25 — the desktop IS a folder, visualized · THE SWITCHOVER LANDED

**This milestone is not in `docs/PLAN-SHELL.md`. It came from the owner's question**, which is
quoted verbatim in **D43** and is the whole specification:

> *"shouldnt the desktop be essentialyl jsut another folder that is visualized?"*

Yes — and the answer is a DEDUPLICATION, so the measure of it is a line count. **The page-side
`IconView` is DELETED: 669 lines out of `src/wm/`.** It is kept as frozen evidence at
`git show 21ccf39:bench/m25-grid/iconview.mjs`, with a header saying it is evidence and not code, because
`git show 21ccf39:bench/m25-grid/probe.mjs` is D43's own survey and a survey whose subject is gone cannot be re-run
(`bench/m21-bin/sidecar.mjs` is the precedent). **Nothing under `src/` imports it.**

The desktop's icons are a `files --desktop` process drawing `${sessionDir}/Desktop` onto a
kernel-owned surface; `src/bin/desktop.mjs` keeps `WROLE_DOCK` and still publishes every row the
start menu, the jump lists and the tray are made of. **A window is TEXT or PIXELS again — there is
no third page-side renderer**, which is what `src/wm/winhost.mjs`'s `#surface` docstring always
claimed and could not honour.

`scripts/check.py --only m25` is **33 expectations, all green**, and the switchover left it
untouched. **`--only m14` is 57 and `--only landing` is 20**, which is the 17 the landing page had
plus the two the skel copy earned and the one the ceiling check added. Floors in
`scripts/check_floors.json` now sum to **1284** over **31 registered checks** — the **1281** at
`f140ce2` plus landing's three, with `m14`'s floor
UNCHANGED at 57 because the halo clause that left and the reachability clause that arrived are one
each. Both figures measured with
`python3 -c "import json;print(sum(json.load(open('scripts/check_floors.json')).values()))"`, and
the pre-slice one off `git show f140ce2:scripts/check_floors.json`.
`node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m25-arrange/probe.mjs` is **37 of
37** and `python3 bench/m25-role/probe.py` was **30 of 30** at the end of this slice — down from 35
clauses because one of its
three worlds lost its subject and up one because its silent readiness note became a clause, both of
which §The role probe below carries. **It is 34 of 34 now**: the slice after this one gave its
control a new subject and that cost two clauses per fixture world — §The role probe's control has a
subject again. Constraints **320**, **321**,
**322** and **323**; no syscall added, so `NSYS` stays **63**.

### The role probe: one world deleted, one re-staged, and its CONTROL now owes a new subject

`bench/m25-role/probe.py` was 35 of 35 and is **30 of 30**, and every change is the switchover
arriving in a bench rather than numbers moving: four clauses lost their subject, one silent note
became a clause, and the sampled window had to be named by pid.

- **`role-only` IS DELETED, SUBJECT AND ALL (4 clauses).** It asserted that a window taking
  `WROLE_DESKTOP` WITHOUT a surface is given the page's `IconView` — `canvas=0 icon-view=1` — which
  was the regression guard on that renderer. The renderer is gone, so the world is not a world:
  a roleless-but-surfaceless desktop now has NOTHING inside it, which is what two content modes
  mean. Keeping the clauses as `EXPECTED_RED` would claim something is owed; nothing is.
- **`files-desktop` NEEDED THE DOCK IN FRONT OF IT, and that is the rig (P7).** `--desktop` opens
  `std.desktopDir` and `src/bin/desktop.mjs` is the only program that CREATES that directory, so a
  page spawning the icons process alone — which no product path does — got ENOENT and nine red
  clauses reading `window NonexNone at None,None`. The page stages the dock first now, in the order
  `www/shell.mjs` stages it.
- **AND THEN IT SAMPLED THE WRONG WINDOW, which the dock caused and the pid fixed.** The page took
  `[...host.frames.values()][0]`, right while a phase made exactly one window; with the dock in
  front there are two and the first is the dock's — measured `frames=2 role=2 surface=false`. A
  ROLE test would not separate them either, because `WROLE_DOCK` is a role. The subject is named by
  PID now.
- **ITS CONTROL AND ITS `--prove-failure` BOTH REFUSED, AND THAT WAS THE HONEST STATE RATHER THAN A
  REPAIR.** Both gates tested `"role-only's one renderer is the icon view the page owes it" in
  reds`, and an ABSENT clause is not red — so `--control-no-role` printed CONTROL FAILED and
  `--prove-failure` printed PROOF SUCCEEDED, each over a subject that does not exist. A gate
  claiming success over a missing subject is the worst outcome available, so both exited **4** with
  the reason named. **The question itself is answered by the architecture now**: a role no longer
  decides what is inside a window, so with `setRole` never called the fixture still surfaces, still
  has one renderer, and nothing falls.

### THE ROLE PROBE'S CONTROL HAS A SUBJECT AGAIN, AND IT IS THE BOX RATHER THAN THE RENDERER

The replacement is the candidate the paragraph above named, **verified rather than assumed**:
`Win.boxForState` (`src/wm/window.mjs:385`) returns the work area when `role === WROLE_DESKTOP`,
**ahead of every state test**, and returns `null` for a `WST_NORMAL` window of any other role — so
`apply()` clamps the box the program asked for instead. `setRole` calls `apply()` and then
`WinHost.#role` calls `#report`, which posts `win.placed` to the kernel, so the fact is readable off
the kernel's own `win-state` row and not only off the frame. `python3 bench/m25-role/probe.py` is
**34 of 34**, up four: per fixture world, the subject itself plus the PRECONDITION that makes it
able to discriminate.

- **`--prove-failure` SCORES AGAIN AND REPORTS THE PROOF FIRED** — `PROOF SUCCEEDED`, exit 0, both
  subjects green in the plain run where the gate demands them red.
- **THE CONTROL MOVES EXACTLY THE TWO IT DECLARES**: 30 of 32, `CONTROL SUCCEEDED`. The surface, the
  draw, the client box and the renderer count all HOLD beside it, which is what says the reading is
  about the ROLE and not about the window. The gate now scores its declaration **both ways** — a
  subject that held is a control that does not discriminate, a red outside `SUBJECTS` is a control
  that widened — because a control satisfied by any failure verifies nothing.
- **THE FIXTURE'S CREATE BOX HAD TO MOVE, AND THE MEASUREMENT IS WHY.** At `800x600 at 40,40` the
  control was two of four terms by accident of the viewport: measured with `setRole` never called,
  the kernel settled on `756x469 at 40,40`, because `clampBox` caps w and h at the surface — so both
  **coincided** with this page's `756x469` work area and only the origin still discriminated. It is
  `420x300 at 48,48` now, which fits inside the desktop and keeps all four terms distinct.
- **AND THAT NEAR-MISS IS A CLAUSE NOW, NOT A CHOSEN CONSTANT.** `the asked-for box differs from the
  work area in all four terms` is the subject's own precondition, scored per world: a viewport too
  small for the fixture re-clamps the box onto the work area and the control narrows to the origin
  or disappears, with every other clause green. It goes RED and names which terms coincided instead,
  because a harness must fail when it is not measuring what it was pointed at.
- **`files-desktop` IS OUTSIDE THE CONTROL BY CONSTRUCTION AND ITS WORK-AREA CLAUSE STAYS GREEN.**
  The control is a flag on the FIXTURE's argv and `files --desktop` takes the role itself. That green
  is the control staying inside its declared scope, not a failure to discriminate — two readings
  that look alike in a run and are opposites, so `SUBJECTS` says which one it is.
- **AND THE REFUSAL SURVIVED THE REPOINTING, which is the part worth keeping.** A subject not
  present in the run is still a refusal to score and never a verdict, now over the whole list. That
  guard is what caught this control's staleness in the first place; a repointing that deleted it
  would have removed the only thing that noticed.

**THE 1245 THIS SECTION USED TO CLAIM WAS NEVER TRUE OF THE TREE IT WAS WRITTEN ON** — measured
**1281** at `f140ce2`. That is the fourth hand-kept count in this repo to drift, after the two in
`CLAUDE.md` and the `VIEW_TOP` call-site figure. **AND THIS SLICE GOT IT WRONG TWICE BEFORE GETTING
IT RIGHT**: 1282 was written here first, which was the sum measured AFTER one of this slice's own
blessings rather than before any of them, and 1284 followed from it. The lesson is the one
`docs/PRACTICES.md` P9 already states — re-run the sum, never cite it:
`python3 -c "import json;print(sum(json.load(open('scripts/check_floors.json')).values()))"`.

### D43's AMENDMENT IS WHAT UNBLOCKED IT: the desktop is an EIGHTH view row, outside `VIEWS`

The previous slice stopped here with no files changed, and the blocker was real: `--desktop` set the
role and the chrome and **set no view**, so `files` fell back to `VIEW_DEFAULT` — Details — and drew
a chrome-less LIST OF ROWS. `cellAtPoint` answers `null` in `FLOW_ROWS`, so `--desktop`'s implied
`--arrange` arranged nothing and every grid clause was unsatisfiable. D43 had rejected `VIEW_MEDIUM`
and named no replacement.

`DESKTOP_VIEW` is the answer: `flow: FLOW_COLUMNS`, `icon: 48`, `below: true`, `lines: 2`,
`cellW: 80`, `thumbs: false` — reachable through `VIEW_BY_ID` and **not a member of `VIEWS`**, because
that array's declared order IS the Ctrl+wheel slider's and the View menu's. Measured:
`VIEWS.length` 7, `desktop in VIEWS? false`, `cellH` **80** derived, pitch **86 x 86** against
`ICON_CELL_*`'s 86 x 88, fill order DOWN a column (item 0 at y 56, item 1 at y 142), and
`cellBox === itemBox` over every cell of a live grid with **0 mismatches**.

**AND THE SLIDER WOULD HAVE WALKED A DESKTOP OUT OF ITS OWN GRID.** `VIEWS.findIndex` answers **-1**
for a row outside the array, so `stepView(by)` clamps to index 0 and `cycleView` computes
`(-1 + 1) % 7` — **both land on Extra large icons**, a `FLOW_GRID` mode, from one Ctrl+wheel notch
over the desktop. `setView` now refuses while the process is a desktop, keyed on the MODE and not on
the row, so `--view desktop` in an ordinary window is still switchable. Windows 7 does step desktop
icon sizes; offering that here means offering `FLOW_GRID`, which is the option D43 rejected.

### Four defects the switchover found, each by a run rather than a reading

1. **THE DESKTOP DREW ITS OWN CHROME AT ZERO HEIGHT.** `useDesktopChrome` sets `CRUMB_H`/`HEAD_H`/
   `FOOT_H` to 0 so the viewport gets the whole client box (constraint 323) — and every chrome run
   was still EMITTED, at a band with no height. Measured on the landing desktop: **15 text runs
   where there are 4 icons** — `4 items`, `/`, `Users`, `Default`, `Desktop`, `Search` and
   `Desktop · sorted by Name`, the last three drawn ON TOP of the first icon row because `CRUMB_TOP`
   and the header's `y: PAD` are now inside the grid, and `footY` is `clientH + 4`, off the surface.
   One gate at the one place the chrome is emitted: **8 runs for 4 icons** after it.
2. **AN EMPTY DESKTOP WAS NO DESKTOP AT ALL, and `--negative no-skel` is what found it.**
   `src/bin/files.mjs` refuses an EMPTY directory with exit 1 — a rule written for a typed operand,
   with `--bin` already its stated exception — so a `~/Desktop` with nothing in it produced
   `state: error`, `no process took WROLE_DESKTOP within 10000 ms`, account
   `{"exit":1,"why":"","dir":"/Users/Default/Desktop","rows":0}`. **A reader who deleted every
   shortcut would have lost the desktop with them** (constraint 28's own neighbourhood).
   `--desktop` is the same exception `--bin` was, for the reason that comment already gives: a
   desktop is a PLACE a reader is looking at and an empty one is its ordinary state.
3. **A PAGE READING A DESKTOP'S GEOMETRY THROUGH `FILES_METRICS` IS 50 CSS px LOW, AND IT IS A FALSE
   GREEN.** The exported fields are frozen at module load and carry the FOLDER's chrome, while a
   `--desktop` process reassigns its own to zero. Because a grid label sits `icon + 2` = **50** px
   down its cell, every LABEL still landed in the correctly-numbered box and a name lookup answered
   RIGHT BY ARITHMETIC COINCIDENCE. What did not survive was any clause comparing a full cell
   rectangle: the selection fill drawn at surface `{x:12, y:184}` was looked for at `{x:12, y:112}`,
   so **a selected icon read as no selection at all, in every world, with nothing refused anywhere**.
   `www/deskgrid.mjs`'s `TOP_DELTA`/`BANDS` are the one correction, derived from
   `FILES_METRICS.chromeFor(true)`.
4. **A BAND UP A COLUMN SELECTS NOTHING, BY DESIGN.** `DESKTOP_VIEW` is `FLOW_COLUMNS`, so every icon
   in a lane shares one `x`: a band from one cell's centre to another's is a VERTICAL LINE, `bandBox`
   gives it `w: 0`, and `bandItems` returns an empty set because that is a press that never moved.
   Measured `band {paper: {x:54,y:538}, to: {x:54,y:194}}`, `selected: []`, against a program
   selecting correctly — a FIXTURE defect, and the clause now drags diagonally over one cell. The
   band over the whole column then took all four icons and the modifier-click after it had nothing
   left to ADD (Ctrl and Meta TOGGLE): `before: 4, after: 3`, again the fixture and not the program.

### What the page-side half became, and the one new module

`www/deskgrid.mjs` is the ONE reader of a drawn `files` grid: the labels, which cell an item is in,
the selection, and the aim every driver asks. It reads `Surface.runs` and `Surface.rects` — the
renderer's own record of what it put on the canvas, added for this — so a page that captured the
kernel's batches and decoded them itself would be a second reader of `textOfOps` able to disagree
with the renderer about what is on screen. **`www/m25.html` still decodes the kernel's posts, and
that is a different question rather than a duplicate**: that page asserts what the program SENT and
these clauses assert what a reader can SEE, with the renderer the only thing between them.

**THE SELECTION CANNOT BE READ WITHOUT THE COLOUR.** In the `rows` flow a selected row is STROKED
and a lit one FILLED, which is why `www/m19.html` tells them apart by op alone. `cellItem` fills the
WHOLE CELL for both, at the same rectangle — so `SELECT_FILL`, `SELECT_FILL_DIR` and `LIT_FILL` are
exported from `src/bin/files.mjs` and a driver asks rather than restating them. Exporting them hit
constraint 301 at a new door: declared down in the palette they are in their temporal dead zone when
the `FILES_METRICS` object literal is evaluated, and the module threw
`Cannot access 'SELECT_FILL' before initialization` on import. They are declared above the export.

### What the harness lost, what it gained, and what it owes

- **`--negative no-icon-grid` IS RETIRED.** It flipped `snapToGrid` in the page-side view through
  `setViewControls`, and there is no view: no hook, no page parameter, nothing to turn off. The world
  it built is reached through the PROGRAM instead — `--negative arrange-holds-pixel` on `check_m25`,
  which is `files --arrange-loose`. Keeping a dead switch alive would be a control over an
  unmodified world (`docs/PRACTICES.md` P3).
- **`--negative no-items` IS RESCOPED FROM 19 LABELS TO 6, measured 6 red / 51 intact.** It lost its
  grip on the desktop's ICONS exactly as D43 predicted: a kernel that drops every published row
  leaves the desktop untouched, because the icons are the filesystem's now. What is left is D39's
  division — the start menu, the jump lists and the tray. `icons ok` stays in the set because
  `the start menu is a listing of /usr/bin` lives in that proof, so the proof falls while its two
  DRAWING clauses hold; that asymmetry is the measurement.
- **`--negative no-skel` IS NEW**, and it is the first registered assertion this project has ever
  had about the skel copy: `grep -c skel scripts/check.py` was **0**. It removes the
  `copySkelDesktop` call from `ensureDeskDir` in the SERVED tree, so the session's Desktop is MADE
  and nothing is installed into it. **Declared as one clause and widened to two by the run** (P3),
  and it found defect 2 above on its first execution.
- **TWO CLAUSES WERE DELETED RATHER THAN RE-POINTED**, which is what D43 asked for: `hasView`, an
  evidence key asserting `host.frames.get(desk).icons` is a truthy `IconView`, and the halo, which
  asserted a CSS `text-shadow` on `.desk-label`. Both are implementation rather than behaviour.
- **THE HALO IS OWED.** A desktop label is a `DL_TEXT` run and the op carries no shadow flag, so a
  process cannot ask for one — the labels sit over a wallpaper of unknown luminance with no local
  contrast (constraint 39's neighbourhood). `--negative no-halo` on `check_m11` is the form that
  measures a halo as local contrast; this is the first surface in the project with text and no halo.
- **ONE OF THE TWO CHECKS §What is owed ITEM 6 RECORDED IS NOW REGISTERED.** `and every icon is
  reachable` on `check_m14`: every drawn name is inside the grid and its cell's centre is a point
  inside the viewport. The page-side view bounded its grid by the VIEWPORT, so item 128 sat at
  x = 1384 in a 1280 px box — drawn nowhere and clickable nowhere; `gridOf` bounds the runs by the
  LISTING. Item 6(b) — one renderer per window — needs no check: there is no second renderer to
  build, and `bench/m25-role/probe.py` asserts it on a real kernel at 35 of 35.
- **THE SEAM HAD TO BE RAISED OVER THE DESKTOP, which is a fixture repair and not a weakening.**
  `#seam` sits at `z-index: 0` and that was enough while the desktop window rendered nothing. It is
  an opaque canvas now, so the taskbar filtered the canvas: measured 17 sampled rows all at luma
  18.9, `span: 0.0`, `under: 'surface'` — a FLAT backdrop, which is the world constraint 50 forbids
  sampling glass over, and the clause correctly went red rather than passing. `proofPixels` raises
  it for the one moment nothing is being pointed at.

### SIX DEFECTS A CRITIC FOUND IN THE SWITCHOVER, and the worst was invisible to the whole suite

Every one verified against the code before it was touched. **The first is the one that matters, and
nothing in this project could see it.**

1. **THE DESKTOP'S ICONS VANISHED AFTER FIVE MINUTES, AND THE SUITE AND ITS INVERSION BOTH STAYED
   GREEN.** `www/shell.mjs`'s `deskicons` row read `argv: () => ["files", "--desktop"]` — an arrow
   taking NO parameter, so the `ceilingMs` its caller passes was silently dropped — while
   `src/bin/files.mjs` hard-coded `CEILING_MS = 300000` with no flag to override it and breaks out
   of `for(;;)` unconditionally at the ceiling. The process exits, `reapPid` takes the window and the
   surface, and a reader is left with bare wallpaper and no error anywhere. **`files` now takes
   `-c`** with `--no-drain`'s refusal shape, and the arrow takes `ms`.
   **AND TWO MORE ROWS WERE WRONG THE SAME WAY, found by designing the check rather than by
   reading**: `PROGRAMS.files` (`() => ["files"]`, so a reader's file manager died at `files`' own
   300 s) and `PROGRAMS.taskmgr` (`() => ["taskmgr"]`, dead at `taskmgr`'s 600 s). Both staged with
   no ceiling at all; nobody had looked because the desktop's disappearance was the louder symptom.
2. **`www/m14.html`'s `tookNearestCell` computed in the FOLDER'S coordinate space.** It called
   `FILES_METRICS.cellAtPoint` directly, bypassing `www/deskgrid.mjs` — which exists for exactly
   this — passing `geom.hCss` where the grid is built from `geom.h` (`hCss + 70`) and a `y` with no
   `TOP_DELTA`. Measured: the two spaces give **different lane counts at every height tested** —
   3/4 at 402, 4/5 at 469, 6/7 at 620, 7/8 at 760 — and at the last lane the uncorrected quantizer
   answers lane **5** where the program's is lane **6**. It survived only because four skel
   shortcuts leave the first free cell mid-column; a fifth icon turns a registered clause red. The
   quantizer and `nearestFreeCell` are `deskgrid` exports now, so no caller can pair a corrected
   grid with an uncorrected point.
3. **`bench/m25-role/page.html`'s readiness gate could NEVER be satisfied.** It read
   `st.itemLists` off the KERNEL's `win-state`; `itemLists` is a PAGE-side `WinHost` stat and the
   kernel's counter is `itemPublishes`. `undefined | 0` is 0 and `st.windows` is not a field of
   `wins` either, so the predicate was permanently false: the world burned the full 10 s on EVERY
   run, recorded "the dock published nothing" even when it had, and then carried on — passing by
   having waited long enough rather than by reading anything. Nothing scored it, so nothing said so.
   Fixed, **measured 53 ms with `itemPublishes=1`**, and it is a CLAUSE now (30 of 30).
4. **`dockEntry()`'s fallback had reached its own stated retirement condition.** Its docstring said
   "when the split lands the fallback stops being reached"; the split landed, so
   `desktopEntry()` returns the `files --desktop` window, which publishes nothing. `openStart()`
   would have rendered an EMPTY start menu rather than reporting a missing dock, and an activation
   against a window that published no list is refused as `badItems` with the click doing nothing.
   Fallback deleted; a missing dock is now one disabled row saying so.
   **One leg of that report was wrong and is corrected here**: `trayRows()` never consulted
   `dockEntry()` at all — it walks every frame — and `pinnedRows()` already guarded null.
5. **`git show 21ccf39:bench/m25-grid/probe.py` is STALE AS A RIG and now says so instead of throwing.** Its import
   was re-pointed at the frozen copy but `shell.desktopEntry().icons` remained at five sites, and
   `entry.icons` no longer exists — so `view.report()` threw from inside a page script, which reads
   as a harness fault rather than as the deletion it is. A preflight ASKS THE PAGE whether a
   page-side icon view is there and exits **3** with the reason named: measured
   `icons=False surface=True` with `0` `.desk-icon` nodes. `bench/m19-hover/` is the precedent —
   the numbers stand, the re-run cannot. Its own evidence header's "no page loads it" is corrected
   too: `PREDICT` names it in a dynamic import that is now never evaluated.
6. **Three statements that had become false.** `check_m25`'s note — the one `audit()` reads — still
   said the page-side `IconView` "has not been" deleted and that the two grids still disagree;
   `www/m25.html`'s item 2 said the same, and its item 3 said the chrome suppression "has no
   reader". All three were true the morning of the switchover. Corrected, with what replaced each.

### THE CEILING DEFECT AS A CHECK, AND WHY IT COULD NOT BE A TIMING ONE

`check_landing` carries `every staged program is given the live ceiling` — **20 expectations now**,
floor 20, `scripts/check_floors.json` summing to **1284**.

**ELAPSED TIME CANNOT REACH THIS.** The longest check in the suite runs ~93 s, so a 300 s ceiling is
past every one of them; the desktop lost its icons in the product and 1283 expectations plus their
inversion stayed green. So the clause asserts the ARGV.

**IT IS EVALUATED AND NOT PARSED, AND IT IS DERIVED OVER THE WHOLE TABLE.** `READ_LANDING` imports
`www/shell.mjs` in the page that already loaded it and CALLS every `PROGRAMS` row's `argv` with
`LIVE_CEILING_MS`; the ceiling must appear in what comes back. Both defect shapes were injected and
caught: the original `argv: () => [...]` reported
`dropped: [{name: 'deskicons', argv: ['files','--desktop'], params: 0}]`, and the harder
`argv: (ms) => [..., "-c", "300000"]` — a declared parameter ignored, which a text search for `-c`
passes straight over — reported the same clause with `params: 1`. One clause moved in both runs.

A row added by a later milestone is covered with this file unedited. Every row here is a long-lived
window program; a future row that genuinely is not will turn this red, which is the right
conversation to be forced into rather than a per-row judgement spent now.

### Eight bench gates still read `.desk-icon` DOM nodes and are OWED

`bench/shell-landing/firefox-landing.py`, `bench/m14-shell/firefox-drive.py`,
`bench/m14-shell/firefox-hover.py`, `bench/m14-shell/shell.py`,
`bench/m19a-seed-firefox/firefox-session.py`, `bench/m20-verbs/firefox-verbs.py`,
`bench/m21-bin/firefox-bin.py`, `bench/m22-pins/firefox-pins.py` and
`bench/m23-blit/firefox-views.py` find a desktop icon with `querySelectorAll('.desk-icon')` and take
its rect. A surfaced desktop has no such node. **`www/index.html` now publishes the one decoder they
need** — `INDEX.deskText()`, `INDEX.deskAimAt(name)` and `INDEX.deskSelected()`, the shape
`M19.aimAt`/`M23.aimAt` set — so each is a re-point and not a rewrite, and none of them has been
re-pointed or re-run. `bench/m25-grid/firefox-desk.py` is excluded by decision: it detects this
milestone and says so instead of scoring it.

### The survey came first, and it found the two grids were not one grid

`git show 21ccf39:bench/m25-grid/probe.mjs` ran **BEFORE** any source file was touched, because "collapse the two
grids" is not an instruction until somebody has asked whether they are the same shape. They are not.
Four answers differ, and **not one of them is visible from either file alone**:

| question | `git show 21ccf39:bench/m25-grid/iconview.mjs` | `FILES_METRICS` `FLOW_GRID` | kept |
| --- | --- | --- | --- |
| fill order | DOWN a column: item 0 → `(0,0)`, item 1 → `(0,1)`, 14 × 8 | ACROSS a row: item 1 → `(1,0)`, 13 lanes | **the desktop's** — and it is `FLOW_COLUMNS`' order, the LIST's, so the desktop is the List's flow with no scroll and is **none of the four icon views** |
| cell pitch | 86 × 88, PAD 8 | medium 98 × 86, PAD 6 | **the desktop's**; `ICON_CELL_*` are the shell's metrics and `reserve` reads them |
| expressible as a `VIEWS` row | — | `cellHOf` derives 64 / 80 / 96 from `48 + lines × 16` | **neither** — the desktop wants `cellH` 82 and 82 is unreachable at any line count |
| point → position | `cellAtPoint` ROUNDS, CLAMPS, answered **19,947 of 19,947** | `itemAtPoint` FLOORS, refused **4,061 (20.4%)** | **BOTH. NOT A DUPLICATION** |
| declared inverse round-trip | 112 of 112 cells clean | medium and list both clean | — |
| overflow past the last cell | CLIPPED: item 128 at **x = 1384** in a 1280 px box, inside `overflow: hidden` | SCROLLS: `scrollMax` **176** over content 860 | **the folder's** — the desktop's is a live defect |
| nearest free cell | `nearestFreeCell`, deterministic, a full grid keeps the ask | absent at survey time | **ported** |

**THE POINT MAPS ARE THE FINDING THAT CHANGED THE DESIGN.** They take the same arguments and return
a position, so they are the first pair a reader deduplicating a grid reaches for. They answer
different questions: a drop QUANTIZER owes an answer for every pixel a release can land on, and a
HIT TEST must select nothing when a press lands on paper. Merging onto the quantizer makes the
gutter select a neighbour; merging onto the hit test makes a drop off the edge land nowhere.
Constraint 320 carries all four rows, and `--negative no-icon-grid`'s declared failure — *"a dropped
icon lands exactly on a grid cell"* — survives the move verbatim.

**THE DEGENERATE CASES AGREE, WHICH IS WHY READING EITHER FILE SUGGESTED ONE GRID.** A box too narrow
for one cell clamps to a single lane in both; a zero box survives in both; an empty list is empty in
both — and the desktop has no `n` in its arithmetic at all.

**AND ONE FACT NO EXPORT CARRIES WAS MEASURED IN A REAL BROWSER.** `git show 21ccf39:bench/m25-grid/probe.py` found a
`.desk-icon`'s box is **92 × 77 against its 86 × 88 cell** in Chrome, so neighbouring hit boxes
**overlap by 6 px** and a rubber band is not predictable from the grid: a band in the strip below the
box and inside the cell takes nothing while the cell says it takes icon 0. The Firefox gate found the
same defect **on the opposite axis** — box 92 × 92 against a derived pitch of 92 × 88, 4 px of
VERTICAL overlap, identical at dpr 1 and dpr 2. **So the hit box is wrong in both engines and in
different directions**, which is why both drivers aim at a measured centre and ask the document what
is there rather than deriving a point from the pitch. **This is a defect in `src/wm/aero.mjs` that
exists today and is independent of M25** — nothing here caused it and nothing here has fixed it.

### What landed: the arranged grid, and its key is a second requirement

Constraint 284 said an arrangement holds a CELL and never a pixel. M25 found the **KEY** is an
independent requirement that 284 does not cover. `IconView`'s `placed` was keyed by **publisher
index**, so a `mkdir bbb` — directories sort first — inserts a row above every arranged item and
moves an icon the reader never touched. The landed arrangement is keyed by **name**.

On `FILES_METRICS`, all pure: `lanesIn`, `gridOf`, `cellKey`, `slotOfCell`/`cellOfSlot` (declared
inverses), `cellBox`, `boxOfCell`, `cellAtPoint`, `nearestFreeCell`, `arrangeCells`, `focusInBox`.
A CELL is `{lane, run}` — `lane` the axis that fills first, `run` the scroll axis.
`cellBox(view, cell)` **is** `itemBox(view, slotOfCell(cell))` by construction rather than by a
second spelling, and proof 1 asserts that identity over every cell of the live grid rather than
restating a formula. `gridOf` bounds `runs` by `ceil(n / lanes)`, which makes an arrangement a
PERMUTATION of the auto layout's own cells — so `contentLength` and `scrollMaxFor` answer for an
arranged view without being told anything about arrangements. `--arrange` is the MODE (off by
default, a no-op in the `rows` flow, because Details has no cell to arrange) and `--arrange-loose`
is the CONTROL that holds the raw pixel.

### Three driven proofs, 33 expectations, three gestures counted exactly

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
   the drawing. Every figure comes out of `wc`, `grep`, `stat` or `ls` in a SEPARATE PROCESS, taken
   at the moment it is true: a move leaves the original in the Bin, so what is in the Bin has to be
   read while it is there (constraints 245, 321).

### Three controls, each moving its own named subset, and one was rescoped on a measurement

- **`--negative arrange-holds-pixel` → 7 red / 26 intact.** The program's own `--arrange-loose`:
  constraint 284's defect through a declared flag. **DECLARED AS FOUR AND RESCOPED TO SEVEN BY THE
  RUN**, on the reasoning that a pixel survives a re-list and a resize by definition. It does — and
  a loose entry is drawn at a point inside NO cell, so `cellOfItem` answers `null`, `indexBefore` is
  `-1`, and a names list of 11 stands against a grid holding 13. **The arranged item leaves the
  layout reading altogether**, which is worse than being on the wrong square: a reader cannot say
  which cell the icon is on because it is not on one. `two in-window drags arranged two items` and
  `and every item is drawn in the box the program reported for it` HOLD, which scopes the control to
  the UNIT — the drops happened, and `boxOfCell` renders a loose point and a cell into the same
  rectangle, so the program drew where it said it would.
- **`--negative tidy-moves-file` → 10 red / 23 intact.** A `repo_fixture` over `src/bin/files.mjs`,
  because the program has no flag for this and must not grow one. **Wider than its name and honestly
  so**: FOUR are the gesture and FIVE are a CONSEQUENCE, since a moved row leaves the listing and
  `commitRows` prunes an arrangement whose name has no row — measured `arranged: []` beside
  `arrangements: 2`. **`and the program recorded it as landing nothing in its own directory` HOLDS
  under it**, which is the sharpest reading in the run: the program still believes it landed nothing
  while the file has gone. That is the whole argument for asking the filesystem in a separate process
  instead of believing the account.
- **`--negative leaves-its-tree` → 1 red / 32 intact.** The only control in this suite aimed at the
  HARNESS rather than at the product: the proof KEEPS its fixture tree and its loaded Bin in the
  session's shared writable copy instead of removing them. One browser, one origin, one OPFS, and
  the checks navigate one page after another into it — so a proof that keeps what it made hands the
  next check a directory the product opens with a fixture tree and a loaded Recycle Bin in it.
  **The narrowness is the declaration to check first**: every reading about the grid, the
  arrangement and the two gestures is taken BEFORE the removal, so a control that moved any of them
  would mean the cleanup sat in the wrong place. `the page's own verdict is ok` HOLDS under it, which
  no other control here can say — a page's verdict is about the milestone, and whether the harness
  tidied up is about the harness. **AND IT CANNOT BE REPLACED BY `--prove-failure`**: an assertion
  over a constant inverts and fires exactly as one over a measurement does, so inversion would be
  satisfied by a page that never built a tree at all.

`--negative no-isolation` must come out **BROKEN and UNMEASURABLE rather than FAIL**, for constraint
40's reason: `FILES_METRICS`' pure functions import with no kernel at all, so proof 1's identities
would be green over a window that does not exist.

### What the second engine is a gate on, and the four reds that carry their address

`python3 bench/m25-grid/firefox-desk.py` drives the LANDING desktop in Firefox with real trusted
input over seven tags — `desktop`, `dropDesk`, `dropFolder`, `openFile`, `tidyIcon`,
`persistsFile`, `persistsArrange` — with three controls, each moving exactly one clause.
**FOUR tags are in `KNOWN_RED` and each carries the address of what owes it** rather than reporting
"the drop did not work": `dropDesk` (nothing in `src/bin/desktop.mjs` reads `WEV_DROP`, and the
desktop window has no surface), `dropFolder` (the same cause plus one more — nothing maps a point to
a row, because the window receives no pointer event at all), `persistsFile` (red for `dropDesk`'s
reason and not a second one), and `persistsArrange` (`placed` is the VIEW's, keyed by publisher
index). **A red tag NOT in `KNOWN_RED` is reported as a regression in something that worked**, and
**the row a landing slice closes must be DELETED** — a stale allowance is exactly the defect
`bench/m22-switch/firefox-shell.py` already asks to have removed.

**The gate also detects the milestone that would break it and says so instead of scoring it.** Its
icon reader is `.desk-icon`/`.desk-label` DOM nodes through `host.frames.get(deskWin).icons`, so a
surfaced `WROLE_DESKTOP` window has nothing for it to read. It prints *"the desktop window (N) has
no IconView: surfaced=[…]. If M25 surfaced it, THIS GATE needs re-pointing at the display list and
the red above is mine, not the shell's"* and returns 1. Re-pointing means a page-published decoder
in the shape `M19.listState`/`M23.blitReadback` set — **not a display-list reader of its own**.

### What is owed, in files no M25 slice has owned, IN THE ORDER IT MUST LAND

The deletion is blocked, and it is a real dependency rather than a deferral. `src/wm/winhost.mjs:31`
imports `IconView`, so deleting `git show 21ccf39:bench/m25-grid/iconview.mjs`'s view first takes **every page in the repo**
down. And a `files` process cannot replace it yet: `grep -ci wrole_desktop src/bin/files.mjs` → **0**.

1. **`src/bin/files.mjs` — the role half.** No `WROLE_DESKTOP`, no `setRole`, no `--desktop`.
   Suppression must be BY THE ROLE, and `VIEW_TOP = CRUMB_H + HEAD_H` is a module `const` read from
   **41 places across 15 files, 12 of them code** (`grep -rn VIEW_TOP --exclude-dir=.git . | wc -l`;
   MILESTONES.md, CLAUDE.md and docs/CONSTRAINTS.md are the other three) — so it must be a
   process-global default and never a new argument (constraint 323). **This row read "123 geometry
   call sites across 21 files" for three milestones and the figure was never true**; it is the third
   hand-kept count in this repo to drift, after the two CLAUDE.md records, and the ARGUMENT is
   unaffected: 41 sites across 12 files is far too many to thread a new argument through.
   **THE ORDER DOES NOT MATTER, which is not what this row used to say.** `files` surfaces
   immediately after `win_create` and takes the role after, because that is the order it already
   had; item 2 records the slice in which an apparent order requirement was measured, written down,
   and then withdrawn as a defect in the measuring rig.
2. **`src/wm/winhost.mjs` — one renderer per window. DONE, and the measurement moved it.**
   `bench/m25-role/` ran BEFORE the edit: a real process on a real kernel, both orders, each its own
   process AND its own kernel. **It was TWO edits and not a choice between them.** This row offered
   *"`files` must `setRole` BEFORE `win_surface` **or** `#role` must test `entry.surface`"*; measured,
   **neither order worked**, so ordering alone could not have fixed it:
   - `role -> surface` left `canvas=1 icon-view=1`, **renderers=2** — `#surface` retired
     `entry.term` and `entry.surface` and never `entry.icons`, contradicting its own docstring.
   - `surface -> role` left `canvas=0 icon-view=1` **while the kernel still reported
     `surface: {w:320,h:200}`**. So `win_draw` was ACCEPTED into a canvas that had gone, nothing was
     refused anywhere, and the kernel went on charging `SURFACE_BUDGET_PX` for pixels nothing could
     draw. **Two sides disagreeing about whether a window is surfaced is worse than two renderers,
     because no reading anywhere says so.** Not predicted by this row, which stopped at "by
     destroying the surface".

   `#surface` now retires `entry.icons`; `#role`'s condition is `!entry.icons && !entry.surface`, so
   the PROCESS's choice wins and `src/bin/desktop.mjs` — which never surfaces — is unchanged.
   `#clientPointAt`'s docstring is corrected: the test for the cell path is **`entry.icons`, not the
   role**. **25 of 26 clauses**, up from 15 of 20.

   **AND A WEV_CLIENT REACHES IT IN EITHER ORDER**, which answers §What is NOT done's
   *"Whether a `WEV_CLIENT` currently reaches the desktop window's ring"*: it does, with the full
   work area — 756 x 469 device px, both orders.

   **THIS ENTRY CLAIMED THE OPPOSITE FOR ONE SLICE, AND THE CORRECTION IS THE MORE USEFUL RECORD.**
   It read: role-first leaves `clientW`/`clientH` at -1 for ever, so `files` MUST surface first or
   never learn its size. That was measured, written into this file, cited in a code comment in
   `src/bin/files.mjs`, and **wrong** — an artifact of the probe, not a fact about the product.
   `bench/m25-role/page.html` did not install the shell's stylesheet, so
   `.window.is-desktop .window-body`'s `position: absolute; inset: 0` was absent, a desktop
   window's body WRAPPED its canvas instead of filling its frame, and `WinHost.#report` — which
   reads `bodyEl.clientHeight` — handed the kernel back the surface size the program had just
   asked for. **Circular: the program chose 176, so it was told 176.** With `aero.install` added to
   the rig, both orders read 756 x 469 and `EXPECTED_RED` is empty.
   `bench/m19-hover` is the precedent and the rule is the same one: a probe can go wrong AS A RIG
   while every number it reads is read correctly. The order in `files` is unchanged — it surfaces
   first because that is what it already did, not because the other order fails.
3. **Then the three record/wiring files** — `src/bin/desktop.mjs` (drop `WITEM_DESKTOP` and the
   Desktop-folder listing loop; **keep** `WITEM_MENU`/`WITEM_JUMP`/`WITEM_TRAY`; do **not** reflow
   `const HIDDEN_FROM_MENU = new Set([NAME]);`, which `--negative launcher-stale` patches verbatim
   and requires exactly once), `git show 21ccf39:bench/m25-grid/iconview.mjs` (`IconView` and the five now-duplicated pure
   functions go; `setViewControls` moves with the view), and `www/shell.mjs` (`PROGRAMS.desktop`'s
   argv; `sayState` reads `.desk-icon` DOM nodes and must read the display list).
4. **`src/wm/aero.mjs`** — the `.desk-icon`/`.icon-view`/`.rubber` styles go with the
   removed feature, and the 92-px box against an 86-px pitch is a defect to fix on the way out.
   **`.shell-popup` WAS LISTED HERE AND MUST NOT BE DELETED**: it is the jump list, the start menu
   and the window list, live at 5 uses in `src/wm/taskbar.mjs` and 3 rules in `src/wm/aero.mjs`. It
   was swept into this line because it sits beside the icon-view rules, and the line then read as
   owed work — a reader finishing M25 from this list would have deleted a working panel. The icon
   styles were correctly removed; this one was correctly left, and the list is what was wrong.
5. **`scripts/check.py`** — `--negative no-items` **loses its grip on the desktop's icons** once a
   process draws them from the filesystem: dropping the published rows no longer empties the desktop.
   `_NO_ITEMS_FAILS` is **19 labels** and measured **19 red / 38 intact** on `check_m14`'s 57 today;
   the jump-list and start-menu clauses survive, so the control is **RESCOPED, not deleted**, and
   `setDrawReaches` is the hook shape the registry already names. `check_m14`'s `icons` and
   `mouse` proofs read `.desk-icon` nodes and become display-list clauses — the largest single piece.
   **TWO clauses are implementation and are owed DELETION rather than re-pointing**: `hasView`, which
   asserts `host.frames.get(desk).icons` is a truthy `IconView` and has no behavioural content at
   all, and the `.desk-label` halo, which asserts a CSS `text-shadow`. Every other M14 clause — the
   band, the ctrl-click, the drag, the grid snap, the nearest cell, the no-overlap, the survival
   across a redraw — is BEHAVIOUR and survives, with its reading moving from `view.report().placed`
   to `files`' `account.arranged`/`account.cells`, which is what the arranged mode was built for.
   **No clause was weakened and none was touched.**
6. **TWO CHECKS THIS MILESTONE OWES, per the fixed-bug-becomes-a-check rule.** (a) An icon past the
   last cell must be REACHABLE — it is not today. (b) A `win-surface` on a `WROLE_DESKTOP` window
   must leave exactly ONE renderer in the body — it does not today; measured through
   `WinHost.handle`, the body then holds `canvases=1, icon-views=1, icons=5`.
   `git show 21ccf39:bench/m25-grid/probe.py`'s last two clauses are those checks in probe form, and both are named
   verbatim in `www/m25.html`'s *"WHAT THIS PAGE DOES NOT PROVE"* list and in `check_m25`'s note.

### The conflict that stopped the deletion, and the standard that settled it

§What is owed item 3 says to keep `WITEM_MENU`/`WITEM_JUMP`/`WITEM_TRAY` in `src/bin/desktop.mjs`
and give the icons to `files`. **It cannot be done as written, and the reason is not in this file.**
All four row kinds are published on ONE window, and `src/wm/taskbar.mjs` found that window by
`entry.role === WROLE_DESKTOP` — so the moment a `files` process takes that role for the icons, the
start menu, the jump lists and the tray read a window that publishes none of them. Four more sites
used the same test to keep the desktop out of taskbar buttons, previews, Show Desktop and the
switch chord, so a roleless `desktop.mjs` would also have grown a frame and a button: the hiding is
`is-desktop` CSS keyed on the role.

**THE OWNER'S ANSWER WAS TO GO AND READ WHAT LINUX DOES** — *"investigate how linux os's typically
do this and follow that. remember. this should essentially be a linux os on web."*
`docs/research/10-freedesktop-shell.md` is that investigation and **the gap it found is the
finding**: `docs/research/01-09` cover webOS clones, hobbyist kernels and browser runtimes, and a
grep for `ewmh`, `xdg`, `freedesktop` or `_NET_WM` across `docs/` returned **0 hits**. The
standards governing exactly this question had never been read.

- EWMH's `_NET_WM_WINDOW_TYPE` has **14 values**; this ABI had **2**. The desktop and the panel are
  **different types on different clients**: `_NET_WM_WINDOW_TYPE_DESKTOP` is "a single window
  containing desktop icons with the same dimensions as the screen",
  `_NET_WM_WINDOW_TYPE_DOCK` is "a dock or panel feature"
  (<http://specifications.freedesktop.org/wm/latest/ar01s05.html>). The conflict above is the
  direct consequence of two EWMH types sharing one role.
- **A file manager drawing the desktop is the Linux norm** — `nautilus --force-desktop`,
  `pcmanfm --desktop` — so **D43 is independently corroborated** and M25's direction is mainstream
  rather than experimental.
- A menu is built from **files on disk**: "Information about each application (menu item) is stored
  in a desktop entry" (<http://specifications.freedesktop.org/menu/latest/>).

**`WROLE_DOCK: 2` is therefore in the ABI, and the name is the spec's rather than this repo's.** An
invented `WROLE_SHELL` was the alternative and names the same thing in a word no other system uses.
`WROLE_LIMIT` is 2 and `selfTest`'s density check covers it. The kernel's one-way guard now tests
the ROLE SPACE (`win.role !== WROLE_NORMAL`) instead of naming the desktop, so a fifteenth type
inherits the rule; the **uniqueness** check stays the desktop's alone, because one desktop is a
z-order fact and a second dock is merely a second row provider. `taskbar.dockEntry()` reads the rows
and `desktopEntry()` the surface, and `inWindowList()` replaces `role === WROLE_DESKTOP` written out
at **four** sites — it tests FOR `WROLE_NORMAL`, so a new window type cannot appear in a reader's
taskbar by default.

**ONE PLACE THE ANALOGY DOES NOT CARRY, and it is why this is a role and not a second disk reader.**
A Linux panel reads `.desktop` files itself. **D39 draws this shell PAGE-SIDE and a page holds no
syscalls**, so a process must read the filesystem and hand rows over — which is what `win_items`
is. The dock window is that process's handle and never a picture: `.is-dock` is `display: none`,
not transparency, because a zero-opacity frame still takes pointer events.

**`dockEntry()` FALLS BACK TO THE DESKTOP WINDOW ON PURPOSE.** `src/bin/desktop.mjs` still holds
`WROLE_DESKTOP` and publishes every row, so this slice adds the mechanism and switches NOTHING
over; every menu still works through one lookup that knows about both. The switchover, the deletion
of `git show 21ccf39:bench/m25-grid/iconview.mjs`'s 669 lines, and `--negative no-items`' rescoping must land together.

### AND THE SPEC ANSWERED A QUESTION THIS FILE RECORDED AS UNDETERMINED

§What is NOT done asks what the five synthetic shortcuts become, and offers three options: delete
them, reverse the no-invented-files rule, or add a shortcut to userland's association table.
**There is a fourth and it is the standard one: a shortcut IS A FILE.** A `.desktop` entry carries
`Exec` — "Program to execute, possibly with arguments" — which is exactly the argv-bearing object
that section says the ABI lacks, plus `Type` (Application/Link/Directory), `Name`, `Icon`,
`Categories` and `NoDisplay` ("this application exists, but don't display it in the menus", which is
what `HIDDEN_FROM_MENU` spells)
(<http://specifications.freedesktop.org/desktop-entry/latest/recognized-keys.html>). Because it is a
file, **`ensureDeskDir`'s rule against inventing files is untouched** — the desktop folder holds
real files whose content is a desktop entry. Owed, not done.

### AND A THIRD INTERMITTENT, THIS ONE ON A PRISTINE HEAD

**`m16` went red on `bad: select` in a full suite over an untouched `git archive` of HEAD, and
passed under `--only m16` on that same copy** (measured 2026-12-02 by the delegate that built the
skel slice, on a tree with no local changes at all). So **"the suite is 31/31" is not true of every
run on this machine**, and a gate stated as 31/31 is really "31/31 with a known flake".

That is the THIRD intermittent in two days — `m7`'s `resultOf` race (found and fixed), `m23`'s
breadcrumb clause (unexplained), and now `m16` — and all three pass in `--only` isolation at the
same wall-clock speed as their full-suite failure. **The variable is ORDER or shared state and not
duration**, which is why the contention test said the wrong thing each time. `docs/PRACTICES.md`
P11 is the rule that came out of it: an intermittent is recorded with its signature before the run
is repeated, because `m7`'s race was only found because somebody wrote the signature down instead
of re-running until green.

### AN INTERMITTENT IN `m23`, SEEN TWICE IN ONE DAY AND NOT EXPLAINED

**`m23` fails in a FULL SUITE and passes ALONE, at the same speed, about one run in four.** Measured
2026-12-01: four full suites with the dock change in came out 30/30, 30/30, 30/30 and **29/30 with
`m23` red at 10.10 s**, where `--only m23` passes at 10.39 s. Same speed both ways, so the standard
contention test says the wrong thing — **the variable is the shared session tree's state, not
duration**, which is the same shape as the `resultOf` death-order race recorded above.

The red clause was `aRealClickOnASegmentNavigated` — a breadcrumb click, which depends on which
directory the window opened in. **Earlier the same day the same check failed on two different
clauses**, its search ones, reading `searchSaid {query: l, matched: 2, of: 3}` because `m25`'s proof
had left its fixture in the shared tree; that is what `--negative leaves-its-tree` exists for. One
browser, one origin, one OPFS, and thirty checks navigating one page after another into it.

**It is NOT the dock change**, which is inert on this tree: no window holds `WROLE_DOCK`,
`dockEntry()` falls back, and the `const`→`let` chrome conversion is a no-op while `--desktop` is
off. But it is a real flake and it is written down rather than re-run until green: a check that
passes three times in four is a check whose green carries less than it appears to.

### AND THE SEARCH HALF OF THAT INTERMITTENT IS NOW EXPLAINED, AND IT IS NOT THE SHARED TREE

**The record above attributes `searchSaid {query: l, …}` to `m25`'s fixture in the shared tree, and
that explains the `of` and not the `query`.** Recorded 2026-12-03 over two full suites run on one
tree: the first came out **30/31 with `m23` red at 9.83 s** and `--only m23` green at 10.26 s on
that same tree — the same same-speed shape — and the second came out **31/31 with `m23` green at
9.99 s**, which is the one-run-in-four rate above and is NOT the answer. The reading was
`searchSaid {query: 'l', matched: 2, of: 4}`. **`of: 4` is CORRECT**: `/usr/share` carries
`archives/`, `logo.png`, `logo.rgba` and `readme.txt` (`grep -c 'name: "share/'
src/kernel/providerfs.mjs` → 4), and `matched: 2` is right for `l`. So nothing had polluted the
tree, and the only wrong value was the QUERY: `l` where `QUERY` is `log`.

**TWO OF THE THREE DRIVEN KEYSTROKES HAD NOT BEEN CONSUMED WHEN THE PAGE READ THE STRIP, and the
wait is why.** `scripts/cdp.py`'s `type_keys` sends one `keyDown`/`keyUp` pair PER CHARACTER, so
`log` is three `WEV_KEY` records and three repaints. `www/m23.html:912-913` waits for **one** more
batch — `(BATCHES.get(entry.id) || 0) > typed` — and then calls `read()`, so the read is ordered
against the FIRST key's repaint and not against the last. Both red clauses have that one cause:
`theStripReportedWhatTheSearchLookedAt` tests `said[1] === QUERY` and
`realKeysFilteredTheListTheReaderCanSee` tests `QUERY_RE`, which is `"log"`.

**AND IT RECURRED A THIRD TIME ON 2026-12-03, IN THE INVERSION PHASE AND ON A DIFFERENT CLAUSE.**
`scripts/check.py --prove-failure` exited 1 with gate I3 naming `m23[inverted]: and a real click on
one navigated` and `the page's own verdict is ok` — inverted expectations that PASSED, which means
the plain ones were already false, `verdict: 'bad: shell'`. The clause is
`aRealClickOnASegmentNavigated`, the breadcrumb one recorded above, and the account read
`crumbNav: 1` with `crumbs: [{label: '/', path: '/', x: 4, w: 16}]` — a trail of ONE segment, so the
window was in `/` and not in the directory the clause was written against. Isolated on the same tree
the same minute: `--only m23` **ok, 45 expectations, 10.16 s** and `--prove-failure --only m23`
**45 of 45 inverted as required**. Same shape, same speed, third occurrence; the diagnosis below
covers the SEARCH clauses and does not explain this one.

**IT IS THE ONLY TYPE GESTURE IN THIS PROJECT WAITING ON A BATCH COUNT.** `www/m22.html:592`,
`:710` and `www/m20.html:1026` all wait on a CONTENT predicate — the typed text appearing — which is
the shape this one owes (`() => read().runs.some((t) => QUERY_RE.test(t.text))`). **Not applied**,
because a 1-in-4 flake is not shown fixed by one green run and the fix belongs with the evidence
that it is.

### Three false greens the role measurement produced before it was believed

Recorded because each one returned a confident wrong reading, and two were in the measuring rig
rather than in the subject. `bench/m25-role/` is the probe.

- **ONE PROCESS CANNOT MEASURE BOTH ORDERS, AND THE CLAUSE THAT COULD NOT WENT GREEN.**
  `WinMgr.setRole` permits exactly ONE desktop per kernel and answers -EBUSY to a second
  (`src/kernel/wins.mjs:1290`). The first draft made both windows in one process, so the second
  `setRole` was refused — which left that order **unexercised while its renderer-count clause read
  OK**, because a window that never became a desktop never grows the second renderer. A kernel per
  world fixed it. The slot is freed when the holding process is reaped.
- **`until` RETURNS -1 ON TIMEOUT AND DOES NOT THROW** (`www/pagekernel.mjs`). The phase guard was
  awaited bare, so the wait expired, the phase carried on, sampled a window belonging to a
  DIFFERENT process and reported `sampled: YES` over it — the program had made win 2 and the kernel
  knew only win 1. A harness must fail when it is not reading what it was pointed at, so the wait is
  tested now. **Every bare `await until(...)` in this repo is this defect waiting to happen.**
- **`resultOf` TOOK THE FIRST `results` BATCH AND GAVE UP IF ITS PID WAS NOT IN IT, AND IT MADE THE
  SUITE NON-DETERMINISTIC.** The kernel posts `results` as soon as
  `results.length >= (goCount || live.size)` and the rows ACCUMULATE, so two processes dying in
  sequence produce `[A]` and then `[A, B]`. `www/m7.html`'s `pCrossproc` asks for the OWNER's row
  first; under suite load the CHILD died first — its window went in the owner's own destroy cascade
  — so the owner's query ate `[child]`, answered `no row for pid 1`, and the clause *"one
  win_destroy reported both ids, across the process boundary"* read FAIL over a cascade that had
  happened correctly. **The variable is DEATH ORDER, not duration**, which is why the standard
  contention test said the wrong thing: one full suite failed it at **18.15 s** and
  `--only m7` passed at **18.36 s**, the same speed. `www/m7.html:439`'s note that *"a single
  conjunction here reported FAIL once in five runs"* is this race from the other end. `resultOf`
  drains batches by pid now, with `RESULT_GRACE_MS` bounding a row that is never coming so a
  faulted process stays an instant diagnostic. **A deterministic check is OWED** — the existing
  clause only fails when the race goes the wrong way.

### What is NOT done, and what could not be determined

- **The deletion. 0 lines removed.** Everything above in §What is owed.
- **A `files` process taking `WROLE_DESKTOP` and surfacing is MEASURED now** —
  `bench/m25-role/`, §What is owed item 2. No kernel change was needed, as predicted:
  `win_create`, `win_set ROLE`, `win_surface` and `win_draw` are all accepted.
  **What is still unmeasured is a `files` process doing it** — the probe's program is a fixture that
  draws one rect, not the file manager, so nothing yet says `files` can suppress its chrome by role
  and draw a grid in the work area.
- **Whether a surfaced desktop receives a POINTER, and in which unit.** The client box arrives
  (756 x 469 device px, in EITHER order), but `#wirePointer` attaches to a SURFACE, and a desktop that
  now keeps its surface should therefore receive `WEV_POINTER` where the old icon-view desktop
  received none. That is the half `#clientPointAt`'s corrected docstring describes and NO clause
  drives it: drop-on-desktop depends on it, so it is the next thing to measure, not assume.
- **What the five synthetic shortcuts become.** All five live desktop icons are non-files,
  `ensureDeskDir` forbids inventing files, and no argv-bearing shortcut object exists in the ABI.
  Delete them, reverse the no-invented-files rule, or add a shortcut to userland's association
  table — materially different options, not settled here.
- **The keyboard comparison is READ, not measured.** `IconView.#key` and `files`' lane/page stepping
  were compared by source. No keys were driven in either, so "the folder view's is better" is a
  reading.
- **`git show 21ccf39:bench/m25-grid/probe.mjs` is now STALE AS A RIG.** It is 17 of 18 and the one red asserts the
  nearest-free-cell rule has no counterpart in `FILES_METRICS` — true when the survey ran, false
  since, and the probe's own diagnostic now LISTS `nearestFreeCell` among the candidates it scores
  BAD. `bench/m19-hover/` is the precedent: the numbers stand, the re-run misleads.
- **ONE FLAKE, OBSERVED ONCE AND NOT EXPLAINED.** The first `--negative leaves-its-tree` run of this
  session came out **BROKEN with 0 expectations**: `www/m25.html` reported `state 'error'` —
  *"timed out waiting for ready after spawning /src/bin/rm.mjs"* with `kernel faults: process 2
  runtime: error`, inside `makeTree`. The immediate re-run was correct (1 red / 32 intact). A control
  must be re-runnable, so this is worth a second look before M25 is called done; it may be the
  interaction between `makeTree`'s clear-what-a-previous-run-left step and a tree a previous
  `leave_tree=1` run deliberately kept.
- **The full suite was NOT run by this slice.** Measured here: `m25` 33 green, `m14` 57 green,
  `--negative no-items` 19/38, `--negative leaves-its-tree` 1/32. The other 28 checks were not
  exercised, so no claim is made that the +500 lines in `src/bin/files.mjs` left `m19`, `m20`, `m21`
  and `m23` — all of which drive `files` windows — untouched.

### D0 — RV32I interpreter + one real binary · 4 d

**Build.** RV32I base integer set, decode-and-execute from memory. One prebuilt binary committed
to the repo (no toolchain dependency for a reader).

**Proof.** The binary runs and produces its known output. Then **re-measure MIPS on that real
workload** and record it beside the 455 MIPS synthetic figure — the benchmark that produced 455 was
a 5-instruction loop with a hot dispatch path and good branch prediction, so a real program will be
slower.

**Negative control.** Corrupt one instruction's decode (swap `ADDI`'s immediate sign extension).
The binary must produce wrong output or trap — if it still passes, the proof is not reading the
interpreter.

**Kill criterion.** Real-workload throughput below 20 MIPS → the tier is too slow to be a tier.
Reconsider before D1.

### D1 — Sv32 MMU · 3 d

**Build.** Two-level page tables, 4 KiB pages, a TLB, page faults vectoring through the trap
mechanism.

**Proof.** Two processes write the *same virtual address* and read back different values — which is
the entire point of translation and is inexpressible in tier 1. An unmapped access faults with the
correct `mcause`, and the handler runs.

**Negative control.** Make translation the identity map. The two processes must start seeing each
other's data, and the first assertion must fail.

### D2 — Traps, timer, real preemption · 2 d

**Build.** `mtime`/`mtimecmp`, `mtvec`/`mcause`/`mepc`, a quantum expressed in instructions.

**Proof.** A process that issues **no syscalls at all** is still switched away from. Count context
switches over one second of two spinning processes and assert it is within tolerance of
`elapsed / quantum`. This is the thing tier 1 cannot do.

**Negative control.** Disable the timer. The switch count must collapse to the syscall-driven count
(zero, for two spinning processes), and the check must fail.

### D3 — Scheduler policies · 3 d

**Build.** Round-robin, MLFQ, lottery and stride as swappable modules behind one interface.

**Proof.** The *same* workload — one interactive and two batch processes — run under each policy
produces different and *predicted* turnaround and response times. Assert the ordering: MLFQ gives
the interactive process a lower mean response time than round-robin, and round-robin lower than
FCFS. The convoy effect is reproducible on demand.

**Negative control.** Make every policy return the same choice. The orderings must collapse and the
assertion must fail — otherwise the test is measuring noise rather than policy.

### D4 — `fork`, copy-on-write, demand paging · 3 d

**Build.** Fork by copying the interpreter's state object; mark pages read-only and copy on write
fault; page out to OPFS on pressure and fault back in.

**Proof.** Child returns 0, parent returns the pid, and the child's writes are invisible to the
parent. A COW page's **physical frame number is identical in both processes until one writes** —
assert the frame id, not the contents. Demand paging: touch a paged-out page and assert the fault
count incremented and the data is correct.

**Negative control.** Eager-copy instead of COW. The shared-frame assertion must fail. Separately,
pin all pages — the demand-paging fault count must drop to zero and that check must fail.

### D5 — Device bus, providers, hot-unplug · 9 d

**Build.** Device bus on the emulated machine; synthetic block device with a latency model that
*replays a measured distribution*; provider table (`raw.githubusercontent.com`, `cdn.jsdelivr.net`
free; one owned R2 bucket); buffer cache with swappable eviction; PIO and DMA as two
implementations; RAID 0/1/5 across providers.

**Proof.** Four, and the first is the one that keeps the rest honest:
1. **A CI capability probe per provider** — ranged GET returns exactly the requested byte count with
   `Content-Range`, and CORS is present. A provider that silently stops supporting `Range` must fail
   the build, not degrade a page.
2. A block read at a known LBA returns known bytes through the cache.
3. Hot-unplug: kill connectivity mid-read and assert `EIO` propagates up through the cache to the
   process, with a partially filled buffer discarded rather than returned.
4. Eviction policy matters: the same access pattern under LRU and under clock produces different
   measured hit rates, in the predicted direction.

**Negative control.** Point a provider at a 404 URL — the synthetic fallback must engage *and the
page must say it did*. A silent fallback is the failure mode this whole milestone is guarding
against. Then set the latency model to 0 µs and confirm the eviction-policy assertion collapses,
proving it was measuring cache behaviour and not scheduling noise.

### D6 — Two tabs, minimal NFS · 3 d

**Build.** `BroadcastChannel` as the link — no server, no signalling. Synthetic latency and loss
model. A minimal NFS with whole-file caching.

**Proof.** Tab A writes, tab B reads the new content. Then set loss to 20% and assert the
retransmission path recovers. Then **cause a stale-cache read on demand** and assert the client
detects it.

**Negative control.** Disable cache invalidation — the stale read must go undetected and the check
must fail.

### D7 — Page harness, scrubber, check runner · 6 d

**Build.** The page template, the trace scrubber over `/dev/trace`, and the runner that executes
every page's check.

**Proof.** The scrubber reconstructs a known syscall sequence from a recorded trace, and the
reconstruction matches the sequence that was recorded. The dropped-record counter is visible and
non-zero when the ring is deliberately undersized.

**Negative control.** Undersize the ring to 64 KiB and run at full syscall rate. The dropped-record
counter must become non-zero **and be displayed** — a trace view that silently drops records shows
a clean picture of a broken system.

### D8 — The 35 principle pages · 14 d

**Proof.** Every page carries a check, and `--prove-failure` inverts all of them so the run must
report failures.

**Negative control.** That *is* the control — the mode exists so the lesson suite can be seen to
fail. A page whose check cannot fail is not a page.

## M26 — seven things a reader saw, and the one the brief got wrong · done · 2 days

**Not in `docs/PLAN-SHELL.md`.** The owner opened `http://127.0.0.1:8000/www/`, looked at it, and
reported five defects; then opened it again after they landed and reported two more (§7). **The whole
registered suite was green through every one of the seven** — 31 of 31 checks, every expectation
inverted and fired — which is `docs/PRACTICES.md` P12's rule arriving again from a different
direction: P12 is about a defect SLOWER than the suite, and these are defects the suite never had a
clause for.

**All seven landed.** One stopped first on a question only the owner could settle — may
`/src/libos/std.mjs` join `PROGRAM_IMPORTS`? — which was answered **NO**, and the answer plus a
measurement taken afterwards decided the shape of item 4. §4 and §The symlink question carry it.

**THE LAST TWO ARE M25'S BILL AND NOT NEW CODE'S.** Both §7a and §7b were latent from the moment
D43 made the desktop a surfaced process: one is a CSS rule written for every window meeting a window
that is the whole screen, the other a diagnostic field meeting a loop that reads it as "stop". A
reader found both in one sitting and the suite could see neither.

### 1 · the desktop's icons were all generic pages — now they are PNG artwork through `DL_BLIT`

**The defect.** `src/bin/files.mjs`'s `glyph()` drew exactly two shapes — a folder when `row.dir`,
a notched page otherwise — and **never read `row.icon`**, which `makeRow` had resolved correctly at
`:2701` and handed to nothing. **An M25 regression and not a pre-existing gap:** the deleted
page-side `IconView` drew real art via `iconMarkup` from `src/wm/icons.mjs`
(`git show 21ccf39:bench/m25-grid/iconview.mjs:53,297` is the frozen evidence), and a process cannot emit SVG, so
D43's switchover fell back silently.

**What replaced it.** Eleven PNGs in the read-only base at **`/usr/icons`**, decoded in the process
and blitted — **the thumbnail path reused and not a second one**: `bitmapFor` → `makeThumb` →
`dataobj_create`/`set` → `encodeBlit`, unchanged. Measured on the bare URL:
`{"blits": 4, "blitsUnbacked": 0}` on the desktop's own surface, and the four cells hash to **three
distinct values** — `Icon=user-home` and `Icon=folder` both resolve to `WICON_FOLDER` through
`std.ICON_BY_NAME`, which is the spec's own many-to-one, so three is the right number and four would
be asserting something false.

**`scripts/mkicons.py` IS THE ARTWORK AND THE PNGs ARE ITS OUTPUT**, because a committed binary has
no diff: `--check` re-renders and compares bytes, and a hand-edited asset is a failing gate. It is
stdlib-only — a scanline polygon fill at 3× downsampled by a box filter, and `zlib` for the IDAT —
because a vector library would be a dependency to justify for eleven flat drawings. **The shapes
are `src/wm/icons.mjs`'s own 48-unit viewBox coordinates**, so the taskbar's SVG and the desktop's
pixels are one design by construction. Total **24,196 bytes** over 11 files, against the 1.6 MB the
same art would have cost as `.rgba`, which the seed copies on every fresh volume.

**`/usr/icons` AND NOT `/usr/share/icons`, WHICH IS MEASURED AND NOT A PREFERENCE.** The Icon Theme
Specification's directory is `$XDG_DATA_DIRS/icons`, so this keeps the NAME and moves the PLACE —
exactly as `/usr/skel` departs from `/etc/skel`, and for the same recorded reason: a new directory
under `share/` SHIFTS that listing, `www/m10.html` drags a file out of it BY NAME and
`www/m23.html` reads a thumbnail's pixels out of it BY CELL INDEX, and
`src/kernel/providerfs.mjs` carries what that cost two registered checks the last time.

**`ICON_ART_MIN = 48` IS DERIVED FROM THE VIEW TABLE AND NOT CHOSEN.** `view.icon` is 16 in Details,
Small icons and List, and a `files` window in the DEFAULT mode creating **no data object** is
load-bearing — `www/m10.html` reads the kernel's global `DataMgr.bytes` as its proxy for "the
drop's payload was released", so artwork in Details would turn that clause red over a program
behaving correctly. 48 is the smallest `view.icon` above that set. It is a SEPARATE test from
`view.thumbs`, because `DESKTOP_VIEW` declares `thumbs: false` and has a 48 px icon: the desktop is
precisely the mode that wants artwork and does not want a picture of every file's own bytes.

**AN ARTWORK ICON IS COUNTED IN `drewIcons` AND NOT AS A THIRD CATEGORY**, which is a fix rather than
a filing choice. R26's fallback clause is the arithmetic `drewPictures + drewIcons === shownRows`,
asserted by `www/m23.html:1102` and `bench/m23-files/probe.py` — so a third kind would have broken a
clause about blank cells. An artwork icon IS the type icon: it is the picture a row gets when its own
bytes are not the picture. `account.iconArt.drew` is the second reading, and the one
`--no-icon-art` moves to 0.

**THE BUDGET IS CORRECTED AND NOT EXCEEDED.** `DOBJ_CAP` is a per-process count, so eleven icon
payloads plus twenty-eight thumbnails is thirty-nine objects against a cap of thirty-two — and the
symptom would be the next Copy answering `-EMFILE` because a reader scrolled. `fillThumbs`'
eviction test now subtracts `artLive()`, so `THUMB_CAP` keeps its published value and its meaning
and what gives way is a THUMBNAIL: an icon a reader can see is wanted by every frame and a
thumbnail is wanted by this one. Measured on a stock desktop: four live artwork objects.

**AND THE SECOND RENDERING IS A REAL COST, RECORDED RATHER THAN HIDDEN.** `src/wm/icons.mjs` goes on
drawing the same eleven subjects as SVG for the taskbar, the start menu and the jump lists, where a
DOM renderer wants a vector. One subject, two renderings, two media — the thing `CLAUDE.md`'s "one
fact, one renderer" rule is about. It **replaces a worse duplicate rather than adding one**:
`glyph()` was already a second, cruder drawing of the folder and the page, and it is still there as
the fallback below `ICON_ART_MIN`. **Rejected:** fill-rect art in the process (blocky, and 256
`DL_FILL_RECT`s where a blit is one op), and letting the shell draw icons over the process's canvas,
which `WinHost.#surface`'s own docstring forbids and which partly reverts D43.

**One thing in this slice was NOT in the brief and a reader reported it in the same breath: the
labels read `text · 1 KB`.** That subtitle was gated on `view.lines > 1`, and `lines` is also how
many label lines the CELL IS TALL — D43's amendment derives the desktop's 86 px pitch from
`icon + 2 * LABEL_H + CELL_GAP`. **One knob, two behaviours**, which is what `CLAUDE.md` forbids. It
is `sub` now, false on the desktop and true in the five modes Explorer draws it in.
`src/libos/std.mjs`'s `FORMAT_BY_EXT` KEEPS its `desktop: DOBJ_TEXT` row, and that is the decision
the brief asked for: that row is what gives a `.desktop` file a Type cell in Details and a format to
be DRAGGED under, both of which are right for a launcher sitting in a folder. What was wrong was
drawing it on a desktop, which is this flag and not that table.

### 2 · `~` was `/usr/share` at the prompt — and THE BRIEF'S CAUSE WAS NOT THE CAUSE

**The defect, as the owner measured it:** `pwd` → `/usr/share`, `echo ~` → `/usr/share`,
`echo $HOME` → `/usr/share`, while `files` and the desktop were correctly in the session tree and
`ls /Users` showed `Default/`. Split-brain.

**THE BRIEF'S DIAGNOSIS WAS A HYPOTHESIS AND IT WAS WRONG.** It read: the volume is not fresh, so
`maySeed` correctly declined (constraint 28), `HOME_DIR` did not exist yet, the directory is created
LAZILY by `src/bin/desktop.mjs`'s `ensureDeskDir` after `sh` has cached the fallback — "the shell's
home is racing a userland program's `mkdir`". Plausible, read out of the code, and **not what
happens**. `docs/PRACTICES.md` P5 is the rule it broke, and P5 now carries it.

**THE MEASURED CAUSE.** Instrumenting `defaultHome` in `src/bin/sh.mjs` on the bare URL, on a
**fresh** volume whose seed RAN (`ran: true`, `dest: /home/nchafy`, so the home existed before any
process):

```
DBG defaultHome raw=obj mode=16877 got={"dir":"/usr/share","home":false,"why":"/home/nchafy: EINTR"}
DBG envp={}
DBG sessionDir={"dir":"/home/nchafy","home":true,...} statType=object home=/usr/share
```

`std.sessionDir`'s `stat` answered **-EINTR** — and `sessionDir` read any negative as "there is no
home". `-EINTR` is a NORMAL RETURN and not a verdict: `src/libos/syscall.mjs:200` says the entry
check "INTERRUPTS rather than observes", so a pending signal bit returns -EINTR **without issuing
the call**. That `stat` is among the first syscalls a freshly spawned process makes. The same call
twenty lines later answered the directory. **No errno reached a reader, no refusal was recorded, and
the suite was green.** `files` was right because its first syscall is elsewhere.

**THE FIX IS `env.std.unInterrupted`, AND IT CLOSED A SEVEN-WAY DUPLICATION.** That helper was
written out identically in `files`, `desktop`, `editor`, `imgview`, `paint`, `winopen` and `term` —
**14 call sites** — and `sessionDir` is the eighth caller. The first reading of that number was
THREE, from the three files that turned up in one grep, which is P9's own rule arriving again: a
count of call sites is re-grepped and never cited. One retry and not a loop, which is the seven
copies' own convention and what the measurement supports.

**AND THE OWNER'S DECIDED ITEM LANDED ANYWAY, BECAUSE IT IS CORRECT AND IT IS NOT THIS FIX.**
`ensureHome` in `src/kernel/seed.mjs` makes `HOME_DIR` exist on any mounted read-write volume,
before any process can ask, reported in the boot report beside the seed as `fs.home`. **It is not a
reseed and constraint 28 is untouched** — it installs nothing, touches nothing existing, and leaves
a home that is already there exactly as it is, empty included. It runs **inside the `cfg.noSeed`
branch's `else`** and not behind a test of its own, because `--negative no-seed` is the declared
world with NO SESSION TREE and an empty home created there would make `std.sessionDir` answer
`home: true` over a tree with nothing in it.

**AFTER THE SEED AND NEVER BEFORE IT, and the margin is one entry.** Measured over the real
`src/fs/vfs.mjs`: `rename` onto an EMPTY existing directory is **allowed**, and onto a NON-EMPTY one
it is **ENOTEMPTY**. So a home made first survives only while it is empty — and the first thing
`src/bin/desktop.mjs` does is `mkdir` a `Desktop` inside it. Running the seed first makes the
question unaskable rather than answered by luck.

### 3 · the home tree is `/home/nchafy`

The owner objected that `/usr` and `/Users` are too similar — two characters apart, side by side at
the root, and the one distinction D40 turns on — and chose the Linux answer with the leaf as a real
username. `src/skel/` was already `/etc/skel`'s, so `/home` is the shape that was half shipped.

**TWO CONSTANTS AND THEY MUST BE EQUAL:** `SEED_DEST` in `src/kernel/seed.mjs` and `HOME_DIR` in
`src/libos/std.mjs`. `www/shell.mjs`'s `seedState` compares them on every boot and publishes
`drifted`, and M26 adds a THIRD path to that check — `homeDrift`, the directory the kernel says it
ENSURED against the same constant — so a rename that moved one of the three and not the others is
caught whichever one was missed. **The leaf is a constant and not an account:** every process runs as
uid 0 and `src/abi.mjs` has no user table, so nothing here models who is logged in.

**WHAT HAPPENS TO AN EXISTING VOLUME, which is the question the brief flagged and the answer is NO
MIGRATION.** A reader whose browser already holds a seeded volume has their tree at
`/Users/Default`. After this change:

- **Nothing is moved and nothing is deleted.** The old tree is still there, still writable, still
  reachable by typing the path — `cd /Users/Default`, `files /Users/Default`.
- `maySeed` declines (the volume is not fresh), so the base is **not** copied again. Constraint 28
  holds.
- `ensureHome` creates an **empty** `/home/nchafy`, and every program opens that. So the desktop is
  empty, `~` is empty, and `src/bin/desktop.mjs`'s `mkdir` of `~/Desktop` succeeds and therefore
  copies the skel into it — the reader gets the four shortcuts back and an otherwise bare home.
- **A migration was considered and is NOT written.** Moving a reader's files is the silent data loss
  constraint 28 is about wearing a tidy-up's apron: the kernel cannot tell a pre-M26 session tree
  from a directory a reader made called `/Users/Default`, and a `rename` of one onto the other is
  unrecoverable. If a migration is wanted it is a REQUEST a reader makes, not a thing a boot does,
  and it has no design here.
- **AND BOOT SAID NOTHING, WHICH IS THE HALF THIS GOT WRONG.** The four bullets above are the
  design and they still hold; what was missing is that the only way to learn you had two trees was
  to read the filesystem, which is how the owner found it. §3a is the slice that closes it.

### 3a · boot reports the old tree, and one command consolidates it — **DONE**

The owner's words after reading the filesystem: *"investigate what's in it, if there's nothing
relevant, delete; if not, consolidate"*. The investigation has to happen on THEIR volume, which
nobody here can see, so what landed is the two things that let them look and then act.

**THE NOTICE IS A READ AND IT MOVES NOTHING.** `legacyTree` in `src/kernel/seed.mjs` is SYNCHRONOUS —
a function that takes no `store.journal` cannot write — and publishes
`{dir, present, kind, entries, names, more, why}` as `fsState().legacy`, a THIRD field beside `seed`
and `home` because it is a third act: the seed copies once per volume, the home is ensured on every
writable boot, and this reports a tree neither of them made. `www/shell.mjs`'s `seedState` says the
sentence and publishes `legacyDrift`, which is `drifted`/`homeDrift`'s pattern at a fourth path:
`LEGACY_DEST` in the kernel against `LEGACY_HOME_DIR` in `src/libos/std.mjs`, because a process may
not import kernel code. **It says nothing at all when there is no old tree**, which is every fresh
volume — `ls /` answers `bench/ dev/ home/ proc/ tmp/ usr/`, measured.

**THE COMMAND IS `/usr/bin/oldhome`, AND `mv /Users/Default/* ~/` IS THE ADVICE IT REPLACES BECAUSE
THAT ADVICE IS UNSAFE.** Measured at a real prompt on 2026-12-10, before any of this was written:
with `mine` in `~/note.txt`, `mv /Users/Default/note.txt ~/` left `cat ~/note.txt` reading
`old-note`. `vfs.rename` has no `RENAME_NOREPLACE` and over a plain file refuses NOTHING
(constraint 311) — so every destination is PRE-CHECKED in userland and refused by name, which is
`src/bin/files.mjs`'s restore rule at a second door. Three further facts decided the shape:

- **A move from `/Users` to `/home` does NOT answer EXDEV** — same mount, so constraint 329's
  cross-mount refusal does not apply and a rename really is the move.
- **The walk is RECURSIVE and a directory that exists on both sides is MERGED.** The old tree is a
  copy of the base (D40), so its top level is `bin include lib share skel` plus `Desktop` — every
  one of which the current tree has too. A top-level-only move refuses all of them and leaves the
  files a reader actually made, which are INSIDE them. A directory whose destination is ABSENT still
  moves whole, in one rename (constraint 26).
- **`rmdir` IS THE ONLY CLEANUP GUARD AND THERE IS NO SECOND ONE.** It answers ENOTEMPTY, so the
  husk survives exactly as long as it holds something — and a recursive delete here would destroy
  the files the same run had just refused to overwrite. `oldhome` with no flag prints the plan and
  writes nothing; `oldhome --merge` carries that same plan out.

**THE PROOF IS `bench/legacy-home/probe.py`: 16 clauses over THREE LOADS of the bare URL, all
green**, and the shape is the subject's — a volume with no `/Users` (the silence), the tree staged at
a real prompt and the page reloaded (the notice, the report, the merge, the husk, the second merge
that empties it), then the silence again, earned. **The collision clause reads the destination's
BYTES back** (`mine-bytes`), because a clause that only checked a refusal was REPORTED passes for a
program that reports one and clobbers anyway — `--control merge-clobbers` is that world and it turns
five clauses. **Six controls, each scored against its own declared set** (`MOVES` in that file):
`legacy-unseen` 5, `silent-notice` 3, `notice-always` 2, `merge-clobbers` 5, `merge-stops` 3,
`cleanup-unguarded` 2. `--prove-failure` runs them ONE AT A TIME, which is
`bench/m26-dragname/probe.py`'s rule and is forced here: `notice-always` writes a sentence over
`silent-notice`'s absence of one.

**TWO CONTROLS CORRECTED THE CLAUSES THEY WERE AIMED AT, which is the argument for running them
before believing the clause.** `legacy-unseen` moved a clause it did not declare, because a kernel
handed no store reports `present: false` WITH a reason and the page then correctly says nothing —
so "the notice is silent" and "the silence is an absence rather than an unread volume" are two
claims and are two clauses now. `merge-stops` moved its own precondition, because
`theColliderIsPlannedFirst` reads the order of the rows the REPORT printed and a truncated walk
prints no later row; that is declared rather than tolerated.

**What it cost elsewhere:** one row in `USR_ENTRIES` (`bin/oldhome`), so `www/m19a.html`'s
`BASE_FILES` is 58 and `BASE_TOP_ENTRIES` 57 — both literals that file's own docstring says a
milestone follows. `--only m19a`, `--only landing`, `--only m14` and `--only m5` all pass.

### 4 · a `.desktop` shortcut to a location is a symlink — **DONE, two of four, and the line between them was measured**

The owner's words: *"these `.desktop` extensions should just be links to the actual folder/process,
not a different extension"*. The spec agrees — freedesktop reserves `.desktop` for LAUNCHERS, an
`Exec=` with arguments, while a shortcut to a location is a plain symlink — and this repository
already prefers a symlink for a stored path (constraint 309, the Bin's origin record).

| shown | what it is | why |
| --- | --- | --- |
| `Computer` | **symlink** -> `/` | a location, same filesystem |
| `Home` | **symlink** -> the session's tree | a location, same filesystem |
| `Programs` | `.desktop`, `Exec=files /usr/bin` | a symlink across a mount point did not resolve (329). **IT DOES NOW** — this row is a launcher by choice, not by necessity |
| `Recycle Bin` | `.desktop`, `Exec=files --bin` | a symlink would DANGLE on a fresh volume |

**THE SYMLINKS ARE CREATED IN USERLAND, WHICH THE BRIEF ANTICIPATED AND THE MEASUREMENT CONFIRMED.**
A LINK NODE CANNOT BE A MANIFEST ROW: `src/kernel/synth.mjs:138-145`'s `lstat` **throws EIO** on one
by deliberate design — *"a generated filesystem grew a symlink but resolution was never taught to
follow one"* — and `src/kernel/seed.mjs`'s `walkBase` puts anything that is neither a directory nor
a regular file into `found.skipped`, which refuses the WHOLE seed. So `SKEL_LINKS` in
`src/bin/desktop.mjs` creates them, under the same once-only `mkdir` gate the skel copy runs under:
a reader who deletes `Computer` keeps it deleted (constraint 28).

**`Programs` WAS A SYMLINK FOR ABOUT TEN MINUTES AND LOOKING AT THE DESKTOP IS WHAT UNDID IT.** The
icon came out as a generic PAGE. Measured at a real prompt:

```
$ ls -l ~/Desktop        lrwxrwxrwx 1 0 0 1 Computer   lrwxrwxrwx 1 0 0 12 Home
                         lrwxrwxrwx 1 0 0 8 Programs   -rw-r--r-- 1 0 0 83 recycle-bin.desktop
$ ls ~/Desktop/Programs  ls: /home/nchafy/Desktop/Programs: ENOENT
$ ls /usr/bin            cat clip ...
$ cat /proc/mounts       provider /usr ro dev=5 ... opfs / rw dev=1
```

The link is there and its target lists; the link does not resolve. `src/fs/vfs.mjs` spliced a
target back into the path and kept resolving **inside its own tree**, and `/usr` is another
filesystem in the kernel's mount table — so the spliced `/usr/bin` was ENOENT on the journaled
volume. `/` and the session's tree are both dev 1, which is why only that one was wrong. **That is
constraint 329.**

**AND THE PATH WALK HAS SINCE BEEN TAUGHT TO CROSS A MOUNT, SO THE DESIGN RULE THIS PARAGRAPH
ANNOUNCED IS GONE.** "A shortcut whose target is on another mount is a launcher" was a consequence
of the defect, not a decision, and constraint 328's own rule says a shortcut to a LOCATION is a
symlink. An absolute symlink target is now handed back as `CrossMount` and re-routed through the
mount table (`walkCrossings` in `src/fs/mounts.mjs`), measured by `scripts/check.py --only m3`'s
`crossmount` section and by 22 clauses in `bench/fs-fuzz/hosttest.mjs`. **MAKING `Programs` A
SYMLINK IS NOW A SEPARATE SLICE** — it needs the icon, `check_landing`'s `_landing_shortcuts`
derivation and the Firefox gate moved together, which is more than a filesystem change — and the
estimate in this paragraph was wrong in the way estimates of unpriced work usually are: the walk
consults the mount table once per CROSSING, not once per component, because only an ABSOLUTE target
can leave a tree.

**AND MAKING `Computer` A SYMLINK EXPOSED A DEFECT THAT WAS ALREADY THERE: A DESKTOP THAT
NAVIGATES.** `activate` sends a directory row to `relist`, and the desktop window is a `files`
window — so a double-click on `Computer` turned the wallpaper into a listing of `/`. Measured,
because `check_m14` went BROKEN and its own evidence said so: the desktop drawing
`['bench', 'dev', 'home', 'proc', 'tmp', 'usr']` beside a window titled `files — /`. A desktop has
no Back button and no address strip — the chrome is suppressed (323) — so there is no way out of it.
**IT WAS LATENT AND NOT INTRODUCED**: a plain FOLDER on the desktop reaches the same branch, and was
unreachable only because the default desktop ships none. The `.desktop` launchers did the right
thing by accident, since `Exec=files /` SPAWNS. `activate` now spawns for a directory OR a symlink
to one whenever the process is the desktop — one branch, because one test covers both
(constraint 330).

**AND THE PROOF THAT FOUND IT COULD NOT SAY SO, WHICH IS A SECOND FIX.** `www/m14.html`'s `mouse`
proof called `cellMid` on a null cell, so `FILES_METRICS.slotOfCell(null)` read `.run` of null and
the PAGE DIED — the check reported BROKEN with a stack instead of a clause with evidence, and the
page's own diagnosis channel (`evidence.resolved`, `evidence.grid`) never got out. The proof already
guarded the same null forty lines up for `names[1]`; it guards this one now. That is harness honesty
and not a weakened clause: the clause still fails, it just says what it saw.

**WHAT A SYMLINK ROW LOOKS LIKE (constraint 328).** `makeRow` reads `S_IFLNK` off the `lstat` it
already pays for, then spends one `readlink` and one following `stat` — for a link row and for no
other row. The LABEL is the filename, because a symlink has no `Name`. The PICTURE is the target's,
through `std.iconForPath(row.link, { isDir: row.linkDir })`, so `/` draws a computer via the one-row
`ICON_BY_DIR` and the session tree draws a folder. The TYPE cell says **`LINK`** and not the
target's kind: a reader deleting one needs to know it is a link, since `unlink` takes the link where
`rmdir` would take the directory — which is also why **`row.dir` is deliberately NOT set for a
symlink** and activation is a second branch rather than one widened condition.

**THE `.desktop` MACHINERY IS UNTOUCHED, as the brief required.** `parseDesktopEntry`,
`DESKTOP_ENTRY_EXT`, `ICON_BY_NAME`/`iconForName` and `src/bin/pkg.mjs`'s install into
`usr/share/applications` all stay, and two real launchers still exercise the reader path.
`FORMAT_BY_EXT`'s `desktop: DOBJ_TEXT` row stays too — §1 carries that decision.

**THE QUESTION THAT BLOCKED THIS WAS ANSWERED `NO`, AND THE ANSWER IS RECORDED RATHER THAN OBEYED.**
May `/src/libos/std.mjs` join `PROGRAM_IMPORTS`? No. The allowlist's value is not any single
entry's safety — `std.mjs` takes `env` everywhere and closes over nothing, so no capability would
have crossed — but that it has ONE entry and every addition is a reviewed decision, and a desktop
shortcut's icon target is not worth spending that on. So `BIN_NAME`/`binDirIn` stay in
`src/bin/files.mjs`, and `CLAUDE.md`'s known-second-copies note now carries **the reason** the move
is not made instead of leaving it as a "not yet".

### 5 · a file created in the desktop folder now appears, by polling

**The defect, measured:** `touch <desktopdir>/hello-from-prompt.txt` at the prompt, then
`INDEX.deskText()` at +5 s and +13 s — unchanged both times. Only F5 re-listed.

**POLLING, because there is no watch syscall in this ABI** and adding one is an ABI change nobody
has priced. `files` already has a `POLL_MS` loop, so the cost is one `lstat` per 200 ms against a
`readdir` plus a rebuild.

**THE CHEAP CHECK WAS MEASURED BEFORE IT WAS CHOSEN**, which is what the brief asked for. Over the
real `src/fs/vfs.mjs` under plain node: a directory's `mtime` **MOVES** on every op that adds or
removes a name — `applyOp`'s `stamp(dir)` is called by MKDIR, CREATE, SYMLINK, LINK, RMDIR, UNLINK
and both sides of RENAME — and a directory's `size` **IS its entry count** (`VFS.#info`:
`inode.type === DIR ? inode.entries.size : inode.size`). So one `lstat` answers it:

```
after mkdir   mtime 1000  entries 0
after create  mtime 2000  entries 1
after symlink mtime 3000  entries 2
after unlink  mtime 4000  entries 1
```

**BOTH FIELDS AND NOT JUST THE STAMP:** `VFS.now()` is `Date.now()`, millisecond resolution, so a
create and an unlink inside one millisecond leave the mtime where it was and the count separates
them. **What neither catches is a rename WITHIN the directory in the same millisecond as nothing
else**, said out loud rather than papered over: F5 is still there, and the honest fallback the brief
names — compare the listing itself — costs a `readdir` per tick for a case a reader cannot produce
by hand.

**IT RE-READS ONLY WHEN THE STAMP MOVED.** `account.dirChanges` against `account.dirPolls` is the
reading that tells a poll from a rebuild: a desktop that re-listed on every tick would rebuild its
display list five times a second, which is the regression the brief names explicitly. **A GESTURE IN
FLIGHT WINS AND THE STAMP IS NOT CONSUMED** — `reread` sets `editing = null` and calls `forgetMenu`,
both of which it must, so firing mid-rename would take a reader's half-typed name away for something
another process did. `account.dirDeferred` counts that, and the change arrives on the next quiet tick
instead of being swallowed. **The stamp is taken where the ROWS ARE INSTALLED** (`commitRows`) and
nowhere else, so it can never describe a listing the window is not showing.

**THE DESKTOP ONLY, and the scope is deliberate.** A desktop is the window a reader leaves open while
working somewhere else, which is the reported case. A folder window wants the same thing — Explorer
does it — and the remaining cost is a behaviour change under twenty-odd registered checks that create
files and then assert a listing. **Owed, not refused.**

### 6 · the address trail drew a BACKSLASH — now it is a `/`

The owner reported the trail reading `/ \ usr \ bin` and asked that the filesystem always use `/`,
the explorer included. **It is a two-line drawing defect and no font was involved:**

```js
// THE SEPARATOR IS A CHEVRON OUT OF TWO FILLS ...
fill(ops, seg.x + seg.w + 1, CRUMB_MID - 3, 1, 3, INK_DIM);   // upper stroke, x + 1
fill(ops, seg.x + seg.w + 2, CRUMB_MID,     1, 3, INK_DIM);   // lower stroke, x + 2
```

Upper-LEFT to lower-RIGHT is a backslash. The comment said chevron; the arithmetic disagreed with
it, and nothing asserted which character a reader saw.

**IT IS A TEXT RUN NOW AND NOT CORRECTED STROKES**, for three reasons: `/` is the separator the
PATHS use, so the trail and the typed path field — the same rectangle in two states — stop
disagreeing; one glyph needs no hand-rolled geometry that can be wrong in a new way; and it is the
character that was asked for.

**THE WIDTH COMES FROM `MONO_ADVANCE_PER_PX`, WHICH IS THE OPPOSITE OF THE OBVIOUS SOURCE, AND THE
FILE ALREADY ARGUES IT.** M19's advance table is the measured truth about glyph widths and is the
wrong tool here: it is **indexed in SURFACE px**, and `MONO_ADVANCE_PER_PX`'s own docstring says a
12 CSS px run is 24 surface px at dpr 2 and that "a MONO width does not move, so it can be a CSS-px
constant". Every number in that block is CSS px, so asking the surface-indexed table there is the
ratio-shaped error that cost M11, M12 and M16. `crumbSegments` sizes the segment boxes with the
same constant one function away, so the separator and the boxes are one arithmetic (constraint 331).

**NO SEGMENT MOVED.** `crumbSegments` leaves a `CRUMB_PAD` gap between boxes and the glyph is
centred in it, so `crumbHit` — its declared inverse — needed no edit, and a separator is NOT a row
of `account.crumbs`, which is the list a press indexes and which five drivers read.

**WHERE IT IS ASSERTED, AND IT MOVED ONCE DURING THE WORK.** `check_m23`'s `shell` proof, which
already opens a real `files` window and already reads its crumb runs against `crumbSegments`: two
clauses, `the separator between trail segments is a slash` and `and the trail carries no backslash`.
The expected band is DERIVED — each label with a `/` between consecutive pairs — and the comparison
is ORDERED, because the root segment's own label is also `/` and a count would pass for a trail with
nothing between the names. It was first written on `bench/m26-desktop/probe.py`; reading it there
cost a tenth window on a nine-window desktop and the renderer was lost part way through it twice,
so it went where the strip was already being read.

**AND THE BAND SELECTOR WAS WRONG TWICE BEFORE IT WAS RIGHT, both caught by the run and not by
argument.** Picking the smallest `y` returned `['Large icons · sorted by Name']` — the mode strip —
and bounding by `CRUMB_TOP`..`CRUMB_TOP + CRUMB_H` alone returned
`['/', '/', 'usr', '/', 'share', 'Search']`, because the search field's placeholder shares that
baseline by design. The selector now also bounds x by `wCss - SEARCH_W - VIEWBTN_W`, which is the
bound `crumbSegments` lays the trail out inside — the program's own number, not this page's.

### 7 · the desktop hid the wallpaper, and dragging an icon ended the desktop

**Reported together, by the owner, on the bare URL:** *"seems to be something wrong with background
loading. it is black screen, and then when i try to drag an icon it breaks."* **Two independent
defects, both landed by M25's switchover, both invisible to the whole suite** — which is §1's
sentence a second time and the third reading of P12 on this milestone.

**7a · THE DESKTOP'S SURFACE WAS AN OPAQUE SHEET OVER THE WALLPAPER, AND IT TOOK TWO FIXES BECAUSE
IT WAS TWO CAUSES.** Since D43 the desktop is a surfaced process, so its canvas covers the whole
work area — and `src/wm/aero.mjs`'s `.aero-desktop .window-body canvas { background: #fff }` gave
that canvas an opaque CSS background while `src/bin/files.mjs`'s `paint` cleared it to `PAPER`
(`0x12161cff`). Measured on the bare URL at 1400x980 / dpr 2: `canvasBg rgb(255, 255, 255)`,
`canvasRect {0, 0, 1400, 746}` — the whole work area — and the canvas's own pixels
`rgba(18, 22, 28, 255)` at four icon-free points. **The `#fff` is why "black" and not "white" is the
honest report**: the program's paper is on top of it.

**Fixed in three places and the third one is the one that makes the other two possible.**
`.aero-desktop .window.is-desktop .window-body canvas` is `background: transparent`;
`src/bin/files.mjs` has `DESKTOP_PAPER = 0x00000000` and one `surfacePaper()` read by `paint`'s
`DL_CLEAR` and by the notch `glyph` cuts out of a page; and **`src/wm/surface.mjs`'s `DL_CLEAR` now
CLEARS and then fills**. That last one is not a tidy: `DL_CLEAR` was a fill and nothing else, and a
fill is `source-over` — so an alpha-0 clear composited NOTHING and left the previous batch's pixels
on the surface for ever. A process could not ask for a transparent surface at all. **Every existing
caller passes an opaque colour** (`grep -rn "op: DL_CLEAR" src/ bench/`: `PAPER`, `BLACK`, `WHITE`,
`0xff`), so the new path is byte-identical for all of them; what it also removes is a
semi-transparent clear darkening a little per frame with no error anywhere.

**`PAPER` IS STILL RIGHT WHERE IT IS STILL USED, and that is not an inconsistency.** `detailRow` and
`cellItem` fill an open rename's FIELD with it, and a text field on the wallpaper needs a background
exactly as it needs one in a folder. What follows the mode is the SURFACE's clear and the page
glyph's notch — a fill of the backdrop by construction, which has no other way to say "nothing
here".

**7b · `startDrag` REPORTED A REFUSAL BY WRITING `account.why`, WHICH IS THE MAIN LOOP'S EXIT
CONDITION.** `src/bin/files.mjs:7399` is `if (account.why) break;` at the bottom of the event loop —
`why` is the program's TERMINATION reason, and `startDrag` used it for "this row has no bytes to
offer". So a drag past the threshold ENDED the process. Measured off the kernel's own result row:
`{"exit": 0, "program": "files", "why": "Home: an unknown format has no bytes to offer", "drags": 0,
"refusedDrags": 1, "pointers": 2}`, with the `WROLE_DESKTOP` window gone from `host.state()` and
**nothing thrown anywhere** — no page error, no fault, no console line.

**IT WAS UNCONDITIONAL ON THE DESKTOP, which is why one reader found it in one gesture.** Every row
in `~/Desktop` is either a SYMLINK — `Computer` and `Home`, `format: "LINK"`, which `formatForPath`
does not know — or a `.desktop` launcher. A symlink has no bytes to offer, so `startDrag` refused
every icon a reader could reach. The refusal now goes through `refuse`, the channel every other
refusal in that program already uses, and the call site no longer breaks its batch either: it read
`if (began < 0 && account.why) break`, so the remaining events in the drained batch were discarded
as well.

**AND THE RIG HAD TO BE FIXED BEFORE EITHER CONTROL COULD RUN — `bench/m26-desktop/probe.py`
IGNORED `Range`.** The two new source controls serve a patched `/src/bin/files.mjs`, and `/usr` is
mounted over the `local` provider with `USR_ENTRIES` mapping `bin/files` to that path
(`src/kernel/providerfs.mjs`), so every program in `/usr/bin` is read by genuine ranged GETs and
`mountProvider`'s capability probe refuses to mount at all when a server answers 200 with the whole
file. **The symptom named nothing about ranges**: `Error: /src/bin/term.mjs opened 0 of 1 window(s)
within 10000 ms`, and it was IDENTICAL for a patched file and for a BYTE-IDENTICAL copy of it —
which is what said the rig and not the patch was wrong. Overriding `/www/shell.mjs` had never shown
it, because nothing block-reads the page's own modules. The handler answers 206 now, and it stopped
sending a second copy of the COOP/COEP headers `serve_mod.Handler.end_headers` already sends.

**THE WALLPAPER CLAUSE WAS WRONG ON ITS FIRST SPELLING AND A CONTROL IS WHAT FOUND IT, which is the
only thing on this slice worth more than the fix.** It asserted the luma SPREAD across an icon-free
strip — constraint 50's own arithmetic, `scripts/png.py`'s `local_range` — on the reasoning that an
opaque desktop is exactly a flat backdrop. `--control opaque-canvas` falsified it: a WHITE sheet over
the wallpaper reads a spread of **50.0** across that strip, WIDER than the wallpaper's own **17.8**,
because a live desktop's window shadows fall on whatever is underneath. The clause passed for a world
with no wallpaper at all. It is AGREEMENT now — two screenshots of one load, the product and the same
page with the desktop frame `visibility: hidden`, compared per pixel — and the spread is kept as the
PRECONDITION, which is what constraint 50 actually asks for here: agreement with a flat backdrop
would pass for a flat fill of the same colour. Measured worst per-pixel luma delta over 5,536
samples: **1.000** clean (Chrome dithers a radial gradient, so two paints of one gradient are not the
same bytes), **65.249** under `opaque-paper`, **184.458** under `opaque-canvas`.

**M11 AND M12 ARE UNTOUCHED AND THAT IS STRUCTURAL, NOT LUCK.** `www/m11.html` carries its own
`#desktop` with one hard black/white step and stages NO `files --desktop` process, so
`--negative flat-desk` acts on that page's own `flat_desk=1` and was never weakened by this defect.
Measured after the fix: `--only m11` 36 expectations ok, `--only m12` 27 ok. **What has no clause at
all is the LANDING page's glass** — `check_landing` asserts nothing about a backdrop or a
`backdrop-filter` (`grep -n "backdrop\|blur\|aero-strip" scripts/check.py` inside `check_landing`
→ nothing) — so from M25 until now the shipped desktop's glass was blurring an opaque flat sheet and
no gate could have said so. That is owed, below.

### What is proved, and where

| Reading | Where | Result |
|---|---|---|
| every registered check, PER CHECK | `scripts/check.py --only <name>` x31 | **31 of 31 ok, 1288 expectations, every count = its floor** |
| every registered check, INVERTED | `--only <name> --prove-failure invert` x31 | **31 of 31 inverted, 1288 fired, every count = its floor** |
| **the WHOLE SUITE in one browser, after §7** | `python3 scripts/check.py` | **31 of 31 ok, 0 broken, every count = its floor** (2026-12-04T15:46) |
| **the whole suite INVERTED, after §7** | `python3 scripts/check.py --prove-failure` | **1294 expectations across 31 of 31 all failed as required**, exit 0 |
| sixteen negative controls, each alone | `scripts/check.py --negative <c>` | every one "as required", each moving its declared subset |
| the bare URL: icons, `~`, a touched file, the WALLPAPER, a DRAG | `python3 bench/m26-desktop/probe.py` | **13 of 13** |
| ...and `--control no-icon-art` | same | moves exactly `iconsArePictures`, `iconsDiffer` |
| ...and `--control no-dir-poll` | same | moves exactly `touchedFileAppears` |
| ...and `--control opaque-paper` | same | moves exactly `theDesktopPaintsNoPaper`, `theWallpaperShowsThrough` |
| ...and `--control opaque-canvas` | same | moves exactly `theWallpaperShowsThrough` — the skin's half alone |
| ...and `--control fatal-refusal` | same | moves exactly `theDesktopSurvivesARefusedDrag`, `theDesktopStillTakesInput` |
| ...and `--prove-failure` (all five) | same | moves exactly those seven; exit 0 |
| the trail's separator, registered | `scripts/check.py --only m23` | 47 expectations; band `['/', '/', 'usr', '/', 'share']` |
| the artwork matches its generator | `python3 scripts/mkicons.py --check` | 11 of 11; a flipped byte exits 1 |
| the home report and the desktop's blits | `scripts/check.py --only landing` | 22 expectations (was 20) |
| the desktop's role and its one renderer | `bench/m25-role/probe.py` | 30 of 30; `--prove-failure` exits 4, refusal intact |
| the arranged grid under node | `bench/m25-arrange/probe.mjs` | 37 of 37 |
| four icons opened in a second engine | `bench/shell-landing/firefox-landing.py` | green, all four, `Computer` opening a NEW window |

**THE SWEEP WAS PER CHECK AND A WHOLE-SUITE RUN WAS OWED. §7 PAID IT: 31 of 31 ok and 0 broken in
one browser, and the inversion the same way.** The paragraph below is kept because the failure it
describes happened TWICE MORE on the way there, and the second shape was new.

Four attempts at `scripts/check.py` with no `--only` were killed part way through, and a killed
harness ORPHANS — it goes on driving Chrome, so the runs after it report *"the channel to the page
failed"* at ever shorter times (9 s, 4 s, 0.41 s) and read exactly like a page defect getting worse.
Killing the orphan freed 48,000 pages and the same check came out ok in 8 s; `CLAUDE.md`
§Verification carries the rule that came out of it. **What a per-check sweep cannot see is P11's own
variable — ORDER and shared state**, one browser and one OPFS with thirty-one checks navigating into
it in sequence.

**AND `nohup python3 scripts/check.py &` IS NOT HOW TO RUN IT IN THE BACKGROUND: 28 of 31 BROKEN at
once.** The detached shell exited, Chrome went with it, and the run reported `m2` onwards as *"lost
the channel to Chrome while sending: socket is already closed"* — 0 expectations each, 28 broken, and
the harness correctly said *"nothing in this run is evidence of anything"*. The run that worked was
the same command with no `nohup` and no `&`.

**ONE INTERMITTENT, RECORDED AND NOT RE-RUN TO GREEN (P11).** On the attempt before the clean sweep,
`scripts/check.py --only m22 --only m23 --only m24 --only m25` came out **m23 FAIL** on `shell`'s
`aRealClickOnASegmentNavigated` — with `crumbNav: 1` in the account, so the navigation the clause is
about HAD happened and the page's own verdict read `bad: shell`. `--only m23` alone was ok in 10.21 s
immediately afterwards, and the full 31-check sweep was ok. It is recorded as an intermittent with
its address and NOT as a defect in the clause: the three runs around it differ only in how much else
was contending for the renderer, and the failing one came directly after a run that had lost it.

**`bench/m26-desktop/probe.py` IS THE GATE THE BRIEF ASKED FOR AND THE REGISTERED SUITE CANNOT BE.**
`www/index.html` reads no query string by design (constraint 283), so a control there cannot be a
parameter: the two controls are served as a **patched `/www/shell.mjs`**, which is
`bench/m19-hover/`'s pattern. **Item 5's owed clause and its negative control live here and not in
`scripts/check.py`**, because the clause needs a file created by another process at a real prompt and
the landing page carries no harness to drive one — a registered version is owed.

**AND THE FIRST SPELLING OF THE ICON CLAUSE WAS WRONG IN A WAY ONLY THE CONTROL COULD SHOW.** It
hashed the whole CELL, and a cell holds the LABEL — so four cells hash to four distinct values
whatever is drawn above them, and with `--no-icon-art`, where all four marks are the same notched
page, the clause still passed. It samples the picture's own region now, and `Default` and `Programs`
hash IDENTICALLY, which is the design.

### What this slice cost two existing checks, and neither was a defect in them

**`check_m19a`: six clauses, all COUNTS.** `USR_ENTRIES` went from 45 rows to **56** (eleven PNGs),
so `BASE_FILES` 45 → 56, `BASE_DIRS` gained `icons` (six top-level directories),
`BASE_TOP_ENTRIES` 42 → **53** (bin 34, icons 11, include 1, lib 2, share 4, skel 1, derived with
`node --experimental-loader ./bench/m20-verbs/loader.mjs` over the manifest) and `SEED_DIRS` 9 →
**10**. Measured seed report on a fresh volume: `dirs: 10, files: 56, bytes: 1079343, chunks: 65,
ms: 169`. Three labels in `scripts/check.py` carried numbers that had already gone stale once and are
now phrased without them.

**`check_m23`: one clause, and it was an ASSUMPTION the artwork falsified.** `www/m23.html`'s
thumbnail loop iterated **every blit** in the batch and compared it against `logo.rgba` — true while
the only blits were thumbnails. In Large icons (`icon: 96`) the type icons are blitted too, so it
reported `got: 0, want: 1251727615` at `dx: 36`, an offset no 32-px thumbnail even has. The
discriminator is the extent `FILES_METRICS.thumbFit` names for the ground-truth file — the program's
own exported function over a reading the page already had, so it is not a new constant: the logo is
16×16 and its payload at a 96 CSS px cell and dpr 2 is 32×32 (only shrinking is a fit), while the
artwork's 192×192 source comes out 192×192. `run.artBlits` counts the ones skipped, because "the
icons were also drawn" is a fact a reader of that proof needs.

### Two findings the CONTROLS produced, which is what they are for

**1 · `--negative no-skel` STOPPED BEING ABOUT AN EMPTY DESKTOP, and the gate said so rather than
passing.** `~/Desktop` has two installers since this milestone — `copySkelDesktop` for the
`.desktop` launchers and `linkSkelDesktop` for the location symlinks — and the control patched only
the first. Measured: `drawn: ['Computer', 'Home']`, `missing: ['Programs', 'Recycle Bin']`,
`blits: 3 of 4`, and `the desktop drew its own icons onto a surface` **legitimately held** over a
desktop with two icons on it. The harness reported *"1 expectation(s) about the control itself
unmet. The harness has not been shown capable of failing here."*

**THE WORLD WAS RESTORED RATHER THAN THE DECLARATION NARROWED**, which is the choice P3 leaves open
and the one that keeps the control's subject: `/etc/skel`'s job is *what a new reader's desktop
starts with*, and a control that suppressed half of it would be about half a question. The patch is
two chained `_patch_tree` calls over one file now, each with its own asserted anchor, and the
`failed`/`held` sets are **unchanged from before M26** — 3 red and 19 intact.

**2 · THE `/usr` MOUNT IS ATOMIC OVER 25% MORE OBJECTS, AND THAT SHOWED UP AS A FLAKE.** `m5` came
out FAIL once with `{'why': '/usr/bin: ENOENT'}` and its INVERSION hit the same thing; both passed
on a re-run. `mountProvider` reads EVERY manifest object by range at boot and **one failure refuses
the whole mount** — which is M3's control 2 working as designed — and `USR_ENTRIES` went from 45
rows to **54**, so there are nine more fetches that must all succeed before `/usr` exists. On a
loaded machine that is a real increase in exposure. **It is recorded and not fixed here**: the
alternatives are a lazy per-object fetch, which gives up the atomicity the mount is built on, or a
retry inside `readRange`, and neither is this milestone's to choose.

### TWO MORE INTERMITTENTS, RECORDED BY THE LEAD BEFORE EITHER WAS RE-RUN (P11)

Both on the integrated tree of 2026-12-04, both green on later runs, neither chased. The point of
writing them down is that `m7`'s `resultOf` race was found ONLY because somebody wrote the
signature instead of re-running until green.

**`m14`, and it is the one with a mechanism.** Full suite, artifacts
`/tmp/webos-check/2026-12-04T16-07-46`: `[FAIL] m14  57 expectations  7.54s`, three red, one cause —

```
a drag moves an icon
  icon {name: Programs, from {lane:2,run:0}, grab {x:54,y:366}, dropAt {x:54,y:538},
        asked {lane:4,run:0}, owed {lane:4,run:0}, to {lane:2,run:0}}
  dragMovedIt false   iconStillDrawn true   dropOnGrid true   dropWasOffGrid true
verdict is ok = 'bad: mouse'
```

`asked` and `owed` both resolved to the destination and the icon stayed where it was. Minutes later,
on the SAME tree, `--only m14` came out ok at 57 in 7.94 s, and a driver that dragged each icon in
turn measured `Programs` moving with `host.stats.drags` +1. **So the drag of a `.desktop` row
depended on a kernel drag session that did not always open**, which is exactly the coupling §7b
removed: an arrangement is decided from the pointer gesture now and needs no session at all. The
clause cannot express this flake any more — but *the session not opening* is unexplained and is not
the same thing as fixed.

**`m18`, with no mechanism.** Full suite, artifacts `/tmp/webos-check/2026-12-04T16-22-20`: five red
on one cause, the double-click never entering the fixture's child directory —

```
the tree the proofs navigate is the fixture
  rootRows ['sub','alpha.txt','beta.txt']   childRows ['sub','alpha.txt','beta.txt']
and the title names the child
  titles {start: 'files — /tmp/m18', entered: 'files — /tmp/m18'}
the page's own verdict is ok = 'bad: open'
```

`childRows == rootRows` and an unchanged title. Green in four later full runs with nothing in its
path changed. Note `CLAUDE.md` recorded m18 as "15 are RED on this tree" for several milestones; it
was 5 here and is 0 now, so that figure was already stale and the count is not the signature — the
clause names are.

**The variable in both is ORDER or shared state and not duration**, which is P11's own reading: one
browser, one origin, one OPFS, thirty-one checks navigating in sequence, and in this session several
agents driving Chrome at once.

### An intermittent, RECORDED and not re-run to green (`docs/PRACTICES.md` P11)

**`syscall` (m0), clause `no error or lost-reply path`, in the INVERT phase of a full
`--prove-failure` run.** The inverted form PASSED, which means the plain expectation was false:

```
timedOutButReplied: 1     (badCallId 0, lateReply 0, dropped 0, rlenFault 0,
                           hostGone 0, timedOut 0, seqSkip 0)
```

The signature, written down before the run was repeated:

| reading | result |
|---|---|
| plain full suite, same tree, minutes earlier | **31 of 31**, `syscall` ok at 1.75 s |
| `--prove-failure`, full, same tree | `inverted 30` — `syscall` FAIL at **3.21 s** |
| `--only syscall --prove-failure` | **31 inverted, all failed** at 1.87 s — DOES NOT REPRODUCE |
| `--prove-failure`, full, tree differing by four comment/guard edits | `inverted 31`, all 31 inverted |

**It is not this slice's subject.** `timedOutButReplied` is the syscall channel's park and re-arm
accounting (`src/libos/syscall.mjs`), and nothing in M26 touches that file, the kernel's reply path
or `www/m0.html`. **The variable is ORDER or shared state and not duration**, which is the shape
P11 already records for `m7`, `m23` and `m16`: the invert phase runs `syscall` second, after `boot`,
in a Chrome that has been serving this suite for hours. It is a FOURTH entry under that rule and the
honest statement is that **HEAD plus this slice is not 31-of-31-inverted on every run of this
machine** — which P11's `m16` row already says about HEAD alone.

### A pre-existing finding, verified against pristine HEAD

**`bench/m20-verbs/probe.mjs` and `bench/m21-files/probe.mjs` do not run, at `b043b3d`, and have not
since M23.** Both throw `TypeError: Cannot read properties of undefined (reading 'findIndex')`.
Reproduced on a `git archive` of HEAD into a clean directory, so it is not this slice's:

```
DRIVE RETURNED: {"account":{}, ...}
```

`bench/m20-verbs/probe.mjs:412` is `const account = runFiles(env);` and `files`' `run` became
**async** in M23 ("M23 MADE THIS ASYNC, AND THE REASON IS A MEASUREMENT"), so `account` is a
**Promise** and every clause reads a field off it. `docs/PRACTICES.md` P7: stale as a RIG, numbers
good. Both are listed in `CLAUDE.md`'s §Running it block as things to run. Not fixed here — the
callers are ~100 synchronous clauses in each — and recorded where a reader meets it.

### What is owed

1. **The symlink question below.** Item 4 is unbuilt.
2. **A registered clause and control for the directory poll.** `bench/m26-desktop/probe.py` has both;
   `scripts/check.py` has neither, because the landing page carries no harness and `www/m25.html`
   would need a second process (P4's hazard).
3. **The folder window does not poll.** Only `--desktop` does. Explorer refreshes a folder too.
4. **The two stale bench rigs above.**
5. **An existing volume's old tree at `/Users/Default` is reachable and unlisted.** Nothing points a
   returning reader at it.
6. **THE LANDING PAGE'S GLASS HAS NO PIXEL CLAUSE, AND §7a IS WHAT THAT COST.** `check_landing`
   asserts nothing about a backdrop or a `backdrop-filter`, and `--negative flat-desk` acts on
   `www/m11.html`'s own `flat_desk=1` — a page that stages no `files --desktop` process. So from M25
   until §7 the SHIPPED desktop's glass was blurring an opaque flat sheet and the only gate that
   could have noticed was pointed at a different page. The clause is constraint 50's: sample a
   window's caption strip across the WALLPAPER's gradient on the bare URL and assert the spread,
   with the desktop surface in place. `bench/m26-desktop/probe.py`'s two-screenshot reading and its
   bare-strip finder are most of the machinery already.
7. **A DESKTOP ICON STILL CANNOT BE DRAGGED ANYWHERE, and §7b only stopped that from being fatal.**
   Every row in `~/Desktop` is a symlink or a launcher, so `startDrag` refuses all four by name —
   `theDraggedIconHasNoBytesToOffer` asserts that precondition rather than hiding it. Dragging an
   icon to a NEW CELL is the gesture `--arrange` exists for and it is reached through `WEV_DROP`,
   which needs a drag session, which needs bytes to offer. **Item 1's symlink work and this are the
   same question seen from two ends**: a `.desktop` launcher has `format: text` and drags today, a
   symlink has no format at all. Until then the desktop's arranged grid is reachable only for a file
   a reader drops ON it, which `check_m25` drives.

### The symlink question, as it was handed back (kept because the answer is only legible beside it)

The owner's words: *"these `.desktop` extensions should just be links to the actual folder/process,
not a different extension"*. **They are right and the spec agrees** — freedesktop reserves
`.desktop` for LAUNCHERS and a shortcut to a location is a plain symlink — and this repo already
prefers symlinks for exactly this reason (constraint 309).

**THE BLOCKER IS NOT "CAN THE BASE SERVE A SYMLINK". That part is measured and answered: it cannot,
and the brief's own fallback applies.** `src/kernel/synth.mjs:138-145`'s `lstat` **throws EIO** on a
LINK node by deliberate design — *"a generated filesystem grew a symlink but resolution was never
taught to follow one"* — and `src/kernel/seed.mjs`'s `walkBase` puts anything that is neither DIR nor
FILE into `found.skipped`, which **refuses the whole seed**. So the skel copy would create the
symlinks, which `copySkelDesktop` already runs under the `mkdir` gate, and that is fine.

**THE BLOCKER IS THE RECYCLE BIN'S TARGET, AND IT IS ONE QUESTION:**

> **May `/src/libos/std.mjs` be added to `PROGRAM_IMPORTS` in `src/kernel/exec.mjs`?**

Why that is the whole of it:

- The four targets are `/`, the home dir, `/usr/bin`, and **the Bin**. The brief says of the fourth:
  *"via `binDirIn` — ASK, never spell `$Recycle.Bin`"*. `CLAUDE.md`'s own table says the same, and
  says the one definition "would have to be in `src/libos/std.mjs`".
- A symlink needs a **literal** target, so `src/bin/desktop.mjs` — which creates the skel's files —
  needs the Bin's PATH. Today it publishes `["files", "--bin"]` and names a LOCATION, which is why it
  needs no copy.
- Moving `BIN_NAME`/`ORIGIN_SUFFIX`/`binDirIn`/`originRecordOf` to `src/libos/std.mjs` is the move
  `CLAUDE.md` prescribes, and it would close a known-second-copy row. **But `FILES_METRICS` must go
  on exporting them** — `www/m21.html`, `www/m25.html`, `bench/m21-bin/firefox-bin.py`,
  `bench/m25-grid/firefox-desk.py` and `bench/m21-files/probe.mjs` all ask `FILES_METRICS.binDirIn`
  — and `FILES_METRICS` is frozen at MODULE scope, where `env.std` does not exist.
- **So `src/bin/files.mjs` would have to import `/src/libos/std.mjs` statically, and it may not.**
  `src/kernel/exec.mjs:42` is `PROGRAM_IMPORTS = Object.freeze(["/src/abi.mjs"])`, matched by
  EQUALITY, and `linkProgram` returns `{code: null, unlinkable: <specifier>}` for anything else —
  so the program would answer **-ENOEXEC and not start**. That is M6's trust-boundary allowlist, and
  changing it is the owner's call and not a delegate's (`docs/PRACTICES.md` P10).

**What the answer buys, either way:**

- **YES** → the move happens, item 4 lands whole, and the three `BIN_DIR = "/usr/bin"` copies in
  `sh`, `desktop` and `files` become closable too. It grants a program **no new capability**: every
  function in `std.mjs` takes `env` and closes over nothing (that file's own header), and a program
  already receives the entire namespace as `env.std`. `src/libos/process.mjs` already imports it, so
  the entry satisfies `PROGRAM_IMPORTS`' own stated requirement and costs no extra fetch.
- **NO** → three of the four become symlinks and the **Recycle Bin stays a published
  `WITEM_DESKTOP` row with `["files", "--bin"]`**, which is what it is today. There is a real
  argument for that on the merits rather than as a consolation: a symlink to the Bin on a fresh
  volume is **dangling** — the Bin is created by the first delete — and `files` deliberately treats
  an absent Bin as an empty one (`src/bin/files.mjs:2750`, found by
  `bench/shell-landing/firefox-landing.py` reporting `Recycle Bin 4->4 NOTHING`). Windows 7's Recycle Bin
  is a shell namespace object and not a file either. The cost is that it is not renameable or
  deletable, and that the skel ships three symlinks and one `.desktop` file.

**ANSWERED `NO`, 2026-12-04.** Three symlinks became TWO once constraint 329 was measured, and the
Bin kept its launcher for the dangling reason above. Nothing was guessed and nothing was half-built:
the stop produced an answer, the answer produced a measurement, and the measurement moved one more
shortcut back to a launcher than the answer had asked for — which is recorded in §4 rather than
quietly absorbed.

---

## M28 — a file from the reader's own computer · done · 1 day

**What a reader can do.** Drag a file out of Finder or Explorer onto the desktop, or onto a folder
window, and it lands there — and it is still there after a reload, because the destination is on the
volume. `INDEX.host.pickHostFiles()` is the same path for a reader who cannot drag; **a clickable
button for it is still owed**, because every honest home for one is a row a PROCESS publishes and a
process has no way to ask the page to open a dialog. That would be a new syscall and was refused
rather than invented.

**The drop half of M10 was reusable verbatim; the drag SESSION was not.** `beginDrag` gates on a
button the kernel saw go down on a source window (constraint 244), and a host drop has neither a
source window nor a process. So `src/kernel/hostfiles.mjs` stages the page's bytes on the `/tmp`
TmpFS and offers them as the `DOBJ_PATHS` drop a program already takes. **`src/bin/files.mjs` is
unchanged** — its own `WEV_DROP` handler lands the file, so the destination stays the process's and
the kernel never writes to a reader's desktop.

**The page reads the bytes, and that is constraint 318's answer.** `File.arrayBuffer()` is a promise
and a promise does not settle in a process that is parked or spinning. The page is not a process —
event loop, no `Atomics.wait`, nothing to park — so it is the only side that can await one.

**Proof.** `scripts/check.py --only upload`, 20 expectations, driven at dpr 2; `bench/m28-upload/probe.py`
13 clauses in Chrome at dpr 1; `bench/m28-upload/firefox-upload.py` 8 clauses in Firefox.
**Negative control.** `--negative stage-freed-early`, 5 red and 15 intact: the staged bytes' lifetime
tied to the data object, which RACES THE RECEIVER — `files` closes the drop fd before copying, so
the reclaim deleted the staged file between the read of its name and the read of its contents.
Bytes staged, object delivered, event queued, program collected it, nothing landed, **no error
anywhere**. That was a real defect found by measurement and it became the control.

**What is NOT proven.** The real OS-level drag is undrivable in both engines — CDP has no
`Input.dispatchDragEvent` and WebDriver BiDi has no HTML5 drag action at all — so every run
constructs the `drop` on the page. The one clause that does read the real browser path is *the
dragover default is refused*, which matters because without it the browser navigates to the file and
takes the desktop with it.

**What is owed.** The button above; a cumulative-bytes clause for the gesture ceiling added after
review; and `src/kernel/hostfiles.mjs` plus `bench/m28-upload/` have no row in `CLAUDE.md`'s
§What is where or §Running it.

## M30 — ONE ENDPOINT, AND IT IS THE PRODUCT · done · 1 day

**Proof.** `python3 bench/m30-endpoint/probe.py` — 17 clauses over the ASSEMBLED directory rather
than the repo, ~45 s, all green. Four controls, each moving exactly its declared subset under
`--prove-failure`: `omit-providers` (1), `panel-shown` (1), `leaks-docs` (2), `omit-src` (6). The two
clauses this milestone owed are `theRootIsTheOsPageAndNotAListing` with `theRootServedTheOs`, and
`theDiagnosticsPanelIsNotVisible` with `thePanelIsStillInTheDomAndReadable`; the two controls it owed
are `leaks-docs` (a root that lists the repository) and `panel-shown` (a product still showing the
panel). Suite 34 of 34 after the change.

**The diagnostics panel is HIDDEN BY ONE CSS RULE and still in the DOM**:
`body.live #diag:not([open]) { display: none }`. The page already sets `diag.open = false` before the
kernel boots and `true` in its catch, so this needed no new script and the ERROR PATH RECOVERS FOR
FREE — a boot that fails reopens the panel and says why. `#log`, `#checks` and `#verdict` stay
readable, which is what keeps `scripts/check.py --only landing` and every page's `out`/`say` working.
A query parameter was REFUSED rather than chosen: `check_landing` asserts "no query parameter can
select a mode" by counting this page's `URLSearchParams`, and that count must stay zero (283).

**`/` serves the page with no rewrite and no path edit**, because `www/index.html` names exactly one
absolute path and it is still present under `www/` in the output. A host rewrite was rejected as a
second place that has to know where the page is, living in config this repo cannot check.

**WHAT THE DEPLOYED ORIGIN ACTUALLY SERVED, MEASURED AFTER THIS LANDED — constraint 344.** The host
was publishing `www/` as its root, so `/src/` and `/www/shell.mjs` both answered 404 and no
isolation header was on the wire. Three independently fatal faults, a 200 at the root, and **every
registered check green**, because `scripts/serve.py` serves the repository and the host served a
subdirectory of it. `wrangler.toml` now declares an ASSETS-ONLY WORKER —
`[assets] directory = "./build/publish"`, no `main` — so the served directory is a reviewable diff
rather than a dashboard field. The build command `python3 scripts/publish.py` and the deploy command
`npx wrangler deploy` are what the host's build configuration still owns.

**The second attempt failed too, and the build log is the whole diagnosis.** `publish.py` ran clean
on Cloudflare's image — 113 files in 0.7 s, *"Success: Build command completed"* — and
`npx wrangler deploy` then answered *"Missing entry-point to Worker script or to assets directory"*,
because the config declared neither. The error printed the fix verbatim, so the `[assets]` block is
confirmed by wrangler 4.173.1 itself; no local dry run was possible, this machine's Node being
18.20.2 against wrangler 4's floor of 22.19.0.

**THE DEPLOY SUCCEEDED AND THE PRODUCT DID NOT BOOT, TWICE, FOR TWO FAULTS NEITHER OF WHICH IS IN
THE FILES.** Both were in a RESPONSE HEADER, which is why 34 of 34 registered checks were green
through them: every check is served by `scripts/serve.py`, so the suite measured the harness's own
capabilities rather than a host's.

1. **The filesystem did not mount** (347, **D46**). The origin ignores `Range`, which RFC 9110 §14.2
   permits; the `local` provider's capability probe refused every 200; `/usr`, `/etc` and `/bench`
   were all ENODEV, so `seed.why` read "there is no base to copy" and the desktop died on `term`.
   `rangeOptional` on the `local` row is the fix. `bench/range-optional/` is the gate — 22 node
   clauses over two real origins and 9 in Chrome over the bare URL — and its control reproduces the
   three deployed notes BYTE-IDENTICALLY.
2. **M6's process-realm policy was absent** (346). `lockdown.mjs` ships in `src/`; the CSP is a
   header `serve.py` sent and nothing else did. `TARGETS` does not remove `eval` or `Function`, so
   every deployed realm could evaluate text no linker checked. `publish.py` now generates a second
   `_headers` rule derived from `serve.py`'s own prefix and policy, and the probe is 22 clauses with
   seven controls.

**A PREDICTION IN THAT SECOND CHANGE WAS FALSIFIED BY RUNNING THE CONTROL, AND THE SUBSET STAYED
PUT.** `theProcessRealmPolicyIsOnTheWire` was added to `omit-src`'s declared set on the reasoning
that a tree with no `src/` has no realm script — and `--control omit-src` reported it GREEN, because
`src/libos/process.mjs` and `src/libos/syscall.mjs` are PROVIDER MANIFEST ROWS and are published by
the `providers` root. The row was taken back out.

**THE POST-DEPLOY VERIFICATION IS THREE COMMANDS**, and constraint 346's last paragraph is not
measured until they run:

```sh
curl -sS --path-as-is -D- -o /dev/null https://nickchafy.com/src/libos/process.mjs                 # want: CSP present
curl -sS --path-as-is -D- -o /dev/null https://nickchafy.com/src/kernel/../libos/process.mjs       # want: CSP present
curl -sS --path-as-is -D- -o /dev/null https://nickchafy.com/src/libos/../kernel/kernel.mjs        # want: CSP ABSENT
```

**What is owed.** The suite has no Range-ignoring world and no policy-free world:
`scripts/check.py`'s per-server `Recording` subclass and `Control.serve_kwargs` are the machinery,
and `--negative ignore-range` is one `serve()` parameter away. Neither new gate is registered, so
the blindness recurs for the next edit to `providers.mjs`.

**What is owed.** `bench/m30-endpoint/probe.py` boots the assembled directory under
`scripts/serve.py`, which is not the host. Unmeasured: a real static host's behaviour for the three
directory listings `serve.py` generates (`/www/`, `/src/`, `/bench/`) — nothing in the product
fetches a listing, so they are expected to be 404s that cost nothing, and that is an expectation and
not a reading. Also unmeasured: Firefox against the assembled directory.



**The owner's words:** *"the final result of this package is that there should be one singular
endpoint served. it should be the root, and it should just serve the web os. currently, that is in
www, and the root has multiple other things. i don't want that. i want ONLY the web-os page. and we
should get rid of the diagnostics at the bottom as well for the final product. in that way, we need
to devise a way where by default the served path is the one that only shows the final product."*

**What is wrong today, measured.** `http://127.0.0.1:8000/` is a DIRECTORY LISTING of the repository
— `bench/`, `docs/`, `mockups/`, `scripts/`, `src/`, `www/` — and the operating system is one click
down at `/www/`. The landing page also ends in a `diagnostics` panel carrying the boot preflight,
the kernel's log and what the shell has on it.

**What makes this harder than moving a file, and it is the whole of the milestone.** `serve.py`
serves the REPO ROOT deliberately: `www/m0.html` imports `/src/abi.mjs` and `/bench/...`, every
harness under `bench/` assumes that root, and `/mockups/` is reachable from the same server. So the
product cannot simply be served out of `www/`. **Two things are being conflated and the fix is to
separate them:**

- a DEVELOPMENT server, which must reach `/src/`, `/bench/`, `/mockups/` and every proof page;
- a PRODUCT endpoint, which is one page at `/` and nothing else.

**The shape this should take** (design, not built): `/` serves the desktop itself rather than a
listing, `/src/` stays reachable because the running system fetches its own modules from there, and
the proof pages stay where they are for the harness. A reader who opens the root gets the operating
system; a listing of the repository is not a thing the product has.

**The diagnostics panel is a HARNESS SURFACE and must not simply be deleted.** `out`/`say` write
into `#log`, and registered checks read it; `scripts/check.py --only landing` is its gate. So the
product hides it and the harness keeps it — the same division `?proofs=1` already makes for
`www/m14.html` (constraint 283). Deleting the element outright would take the suite's own channel
away, which is the defect this note exists to prevent.

**Prerequisite.** Constraint 341. A single endpoint is also where the `_headers` work lands: a
deployed origin publishing ONE directory is exactly what makes the header file unambiguous, and the
placement argument in 341(a) disappears once the product root and the served root are the same
directory.

**What it owes:** a clause that the bare root serves the desktop and not a listing; a clause that
the diagnostics panel is absent from the product and present for the harness; and a negative control
for each — a root that lists the repository, and a product still showing the panel.

## M29 — a text editor you can edit the text in · done · 1 day

**Not in `docs/PLAN-SHELL.md`.** The owner reported three things and then a fourth: *"for text editor
i don't understand why i can't edit the existing text. i can only append. it also loads at bottom of
file instead of top. also, we should introduce scrolling."* Then, after the rewrite: *"the scrolling
works, but i think we should keep the scroll bars as well. now i can scroll side to side."*

**The first three are ONE defect and not three, which is what made this a rewrite.**
`src/bin/editor.mjs` was TERMINAL-SHAPED: it wrote CRLF into a TEXT window with
`env.fs.write(made.fd, …)` and erased with `\b` space `\b`. That is a TRANSCRIPT — it has no cursor
to put anywhere but the end, no geometry to invert a click into, and no viewport to scroll. So
append-only, loading at the bottom and the absence of scrolling are three readings of the same
missing thing, and a SURFACED program answers all three at once. 1,008 lines in, 2,255 out.

**It needed NO ABI change, and that is the headline.** Every call existed: `win_surface`, `win_draw`,
`DL_TEXT` + `encodeTextRun`, `DL_CLIP`, `WEV_CLIENT` + `clientBoxAt`/`dprFixed`, `WEV_WHEEL` +
`wheelAt`, `WEV_POINTER` with `WPTR_DOWN`/`WPTR_MOVE`/`WPTR_UP`, and `WKEY_*` + `keysymOf` for the
arrows. `src/abi.mjs` is untouched. **The arrows are the thing a text window could never deliver**:
`Terminal.#key` returns early when `bytesForKey` produced no bytes, so an arrow never became a
`WEV_KEY` at all — which is why the old program's header recorded a real F4 leaving
`WinHost.stats.menus` at 0.

**The caret is the first reader of `/dev/advance` in `/usr/bin`.** A program cannot measure a string,
so the caret's x is a sum of published advances, indexed in SURFACE px (302, 303). MONOSPACED, which
is what makes the sum EXACT rather than a bound: measured out of `src/kernel/advance.mjs`, every mono
row has exactly ONE distinct advance — 6.6226 at 11, 7.2246 at 12, 15.6533 at 26 — against 67
distinct widths in the UI row at 12 px. `src/bin/files.mjs` is right to price its address strip with
a CSS-px constant instead: a column's width is a BOUND and slack costs nothing, while a caret is a
POSITION and slack is in the wrong place. A size outside `TEXT_SIZES` has no row, so `monoCell` falls
back to a LINEAR derivation from the nearest priced one and `advanceDerived` says it did — at dpr
1.75 the drawn size is 21 and nothing prices it.

**The scroll bars are DRAGGABLE, and refusing to hide them is the design decision.** Showing a bar
only when its axis overflows makes the viewport smaller, which can make the other axis overflow,
which shows the other bar: the input to the decision is the decision's own output, which is the shape
M12's blur governor settled into a stuck state over. Both gutters are reserved, the input is
independent of the action, and "there is nowhere to go" is said by a THUMB THAT FILLS ITS TRACK —
which is a picture, where an absent bar is the one answer a reader cannot tell from a program that
forgot to draw. `barAxis` is one function for both axes; `offsetFor` is its partner and converts a
DELTA from the press, so **a grab that moves nothing scrolls nothing, exactly**; `barBoxes`/`barAt`
are declared inverses and `barAt` is handed the axes the paint drew. A press on the TRACK pages,
because a track a reader can press and which does nothing is the live-looking-control defect this
program draws minimize and maximize DISABLED to avoid. **No arrow buttons**: two more hit targets and
a repeat timer for no new capability.

**The three help blocks are gone and one address line replaced them.** A program must not describe
itself in its own window. `std.DOC_DIR`/`DOC_EXT`/`docPathFor` are `/usr/doc/<program>.txt`, mounted
`DATA_MODE` from `USR_ENTRIES`, and `editor` prints the address in its status strip only when there
is nothing else to report. **The three constants are a DELIBERATE DUPLICATE** of a parallel change in
another worktree, on the lead's instruction, with that recorded where they are declared. What a
reader learns from the TITLE instead: which file, and a `*` while it is unsaved.

**Proof.** `scripts/check.py --only m29`, **50 expectations over four driven proofs and 14 gestures
asserted to an exact count**, 14.0 s at dpr 2. `bench/m29-editor/probe.mjs` is **33 clauses and 7
controls under plain Node** against the program's own `EDITOR_METRICS` — the edit model, both clamp
edges, the declared inverses and the whole bar arithmetic, with no kernel, no SAB and no browser.
Every live clause on the page reads `Surface.report()` — `runs` after `fillText`, `rects` after
`fillRect`, `clip` as the batch's first — and the bytes are read by a `grep` process holding no fd
of the editor's.

**Negative controls, each the owner's own words as a world, each `src/bin/editor.mjs`'s OWN declared
flag.** `--negative append-only` 5 red / 45 intact, and it is the one INVERSION COULD NOT REPLACE:
every live clause reads the program's status strip and its drawn runs, and an assertion over those
inverts and fires whatever the program does with a character — so the only run that can say "the text
changed WHERE THE CARET IS" is a run where it does not. Both CARET clauses stay GREEN under it, which
is exactly how the defect looked from outside: the cursor reported in one place and the character
going to another. `--negative caret-at-end` 4 / 46. `--negative no-clamp-scroll` 2 / 48, dropping the
UPPER bound on both axes only — the lower one stays, which is what makes the two clamp clauses a pair.
`--negative thumb-at-top` 6 / 44.

**TWO DEFECTS THE NODE PROBE FOUND IN CODE THE BROWSER CLAUSES COULD NOT SEE.** `visColOf` returned
`expand(…).length` and `expand` computed its tab stop from `out.length` — **CODE UNITS, not
characters**. A line holding an astral character priced every later column one cell too far right,
the caret was drawn to the right of the glyph it should sit before, a tab after one was 6 cells wide
instead of 7, and `cxOfVisCol` — which walks characters — disagreed with both about every column past
the first surrogate pair. Found by scoring `visWidthOf` against `visColOf` over a sample with a pair
in it, and then by the inverse sweep on `"\u{1f600}\t\u{1f600}"`. Both fixed; both are regression
clauses now.

**Two corrections the controls forced, recorded because declaring a subset BEFORE running it is what
produced them.** `--negative caret-at-end` first came out UNMEASURABLE: proof 2 aimed its click at a
CONSTANT line index and a document opened at line 41 does not draw line 2, so the page threw. The aim
is derived from the DRAWN SET now, which says the stronger thing anyway — the word went to the line
that was CLICKED — and proof 3 takes the viewport to a known top before it measures a notch, so a
proof about scrolling no longer reads differently depending on proof 1's subject.
`--negative thumb-at-top` then turned three clauses it had not claimed, because each gesture clause
read BOTH halves (the view moved AND the thumb came with it) — which makes the VIEW half unreadable
in the one world where it matters. Each is two clauses now, and every "the view moved" half HOLDS
under that control: a reader there can grab the bar, watch the document move, and watch the thumb
stay at the top.

**What the rewrite cost elsewhere.** `editor`'s main window has no `entry.term` any more
(`WinHost.#surface` removes the widget), so `www/m9.html` and `www/m22.html` each grew ONE
`screenOf`/`keyTarget` pair reading whichever renderer a window has, and m22's `slice(before)` reads
went with it — a surfaced window's screen is its LAST BATCH and not a transcript. `www/m19a.html`
needed four constants moved, because `doc` is the base's seventh top-level directory and that page
asserts the seed against four separate readings of `USR_ENTRIES` (`BASE_DIRS`, `BASE_FILES` 54→55,
`SEED_DIRS` 10→11, `BASE_TOP_ENTRIES` 53→54). `check_m18`, `check_m2`, `check_m25` and
`check_landing` needed nothing: they use `editor` as a process that stays alive and grep
`/proc/<pid>/cmdline`, which a surfaced process does just as well.

**What is NOT driven, stated rather than skipped.** `Delete`, `Home`, `End`, `PageUp` and `PageDown`
— `scripts/cdp.py`'s `KEYS` carries Tab, Enter, Escape, Space, the four arrows and Backspace and no
virtual key code for any of them, so a gesture asking for one raises `CDPError`. They are asserted
against the program's own model under Node, and what goes unproven is the DELIVERY and not the verb;
adding a row to that table is M18's subject. The two Ctrl chords are SYNTHESISED and a clause says
so, the same gap M20 records for `F2` and M21 for `F5`; `check_m22` owns the save path end to end, so
this page uses ctrl-S only to get the edited bytes onto the volume and asserts the BYTES.

**What is owed.** Selection, copy/paste, undo, find and word wrap are out of scope and out of the
program — nothing advertises them. A horizontal WHEEL is out: `scrollX` is moved by the caret and by
the horizontal bar alone. Up and Down do not remember a goal column across a short line, which
Notepad does. `src/bin/editor.mjs`'s four palette constants are a known second copy of
`src/bin/files.mjs`' — the condition that closes the row is a palette in `src/libos/std.mjs`, which
two programs now earn. `src/doc/` and `bench/m29-editor/` have no row in `CLAUDE.md`'s §What is where
or §Running it, and `www/m29.html` has none either.

## M27 — the environment, and the two calls that were NOT added · done · 1 day

**Not in `docs/PLAN-SHELL.md`.** The owner named four of `docs/ABI.md`'s documented-but-absent
calls — `clock_gettime`, `env_get`/`env_set`, `random` and `exec`. This is the first three; `exec`
was costed and not built (§What exec would cost).

**THE BRIEF'S PREMISE WAS MEASURED FIRST, AND IT WAS FALSE.** The unit was told a process has no
clock and no entropy, so two of the four were capability gaps. `src/libos/lockdown.mjs`'s `TARGETS`
is the one definition of what a realm loses and it names only I/O and storage — but a read is not a
measurement, and M23 is the precedent: `createImageBitmap` is also absent from `TARGETS` and is
still unusable in two of a process's three states (constraint 318).

`bench/m27-env/probe.py` asked a real program on a real kernel, in the realm `lockdown` had already
stripped (10 bindings removed, 0 remaining) under the live process-realm policy (`eval` refused,
measured from inside). Every subject scored on a CALL:

| binding | usable | the call |
| --- | --- | --- |
| `Date.now` | YES | advanced 2 ms over a spin; `1796430996343` |
| `performance.now` | YES | 1,000 reads, 44 distinct, span 0.2150 ms, **0 backwards** |
| `crypto.getRandomValues` | YES | 32 bytes filled, 0 zero, **0 equal across two calls** |
| `Math.random` | YES | 1,000 draws, **1,000 distinct**, 0 outside [0, 1) |

The positive control is the same table's other half: `fetch`, `indexedDB` and `navigator.storage`,
derived FROM `TARGETS` by the page and passed on argv, all `undefined` through the same code path.
And the wall clock is **this renderer's own**, bracketed `[1796430995550, 1796430996347]` with the
process reading `1796430996343` — inside, 4 ms from the upper edge.

**So `clock_gettime` and `random` were NOT added**, and `docs/DECISIONS.md` **D45** is the written
answer. The short form: a syscall for either would be a second way to ask a question a process can
already answer, *with the first way still present* — so it CREATES the second renderer of one fact
instead of removing it, since removing the first way means putting `Date` and `performance` into
`TARGETS` and breaking `utimesNow` plus every ceiling loop in six programs. Two side findings came
out of the same run: **`crypto.subtle` is present** (`digest` and `randomUUID` both functions,
`isSecureContext` true) and nothing here had ever looked; and `docs/ABI.md`'s `random(n <= 65536)`
row **cannot be implemented as written** — the platform ceiling is exactly 65536 (65537 refused
`QuotaExceededError`, so the row's number and reason are both right) but `MAX_INLINE` is **65404**,
so the specified ceiling is 132 bytes above the transport.

**WHAT WAS A REAL GAP, AND ITS SHAPE WAS NOT THE BRIEFED ONE EITHER.** `grep -c "env_get\|env_set"`
over `src/abi.mjs` and `src/kernel/calls.mjs` was 0 and 0. The brief read that as "`export FOO=bar`
cannot work" — wrong: `src/bin/sh.mjs`'s `export` wrote a plain object in its own realm, so `$FOO`
expanded correctly **inside that one shell**. What it could not do is reach a CHILD, because
`encodeSpawnRequest` carries no `envp` field and `src/libos/process.mjs` hands every program
`envp: m.envp || {}`, which nothing anywhere sets. The gap was the INHERITANCE, and the symptom was
a variable that worked at the prompt and was absent from everything the prompt started.

`SYS_env_get: 63` and `SYS_env_set: 64` realise it. The map is **kernel-side, keyed by pid**
(constraint 15), the copy is `new Map(parent.env)` in `spawn` — which is why the spawn record needed
no new field, the kernel already knows the parent — and `teardown` clears it. Five refusals, five
distinct errnos: EINVAL, ENAMETOOLONG, E2BIG, ENOMEM, ENOENT. `/proc/<pid>/environ` is the only
route to the whole of it. The calls are on **`env.proc`** and not `env.fs`: the environment touches
no storage and `spawn` is what copies it.

### What it owes, and what each run said

| gate | number |
| --- | --- |
| `node bench/m27-env/abi-probe.mjs` | **44 / 44**, through the REAL dispatch table under plain Node |
| ...its three controls | each moved **exactly** its declared set |
| ...`--prove-failure` | 44 inverted, 0 already failing |
| `scripts/check.py --only m27` | **31 expectations**, 25 driven clauses, 1.12 s |
| `scripts/check.py` | **32 / 32 passed, 0 broken** |
| `scripts/check.py --negative env-shared` | m27 **fail as required, 7 red and 24 intact** |
| `scripts/check.py --negative no-isolation` | m27 unmeasurable-without-the-capability, as declared |
| `python3 bench/shell-landing/firefox-landing.py` | green, every icon opened a window |
| `scripts/fsfuzz.py`, `check_links`, `check_pages`, `check_practices` | clean |

**`no-bounds` WAS TOO BROAD ON ITS FIRST RUN AND THE SCOPE WAS MEASURED, NOT GUESSED.** It routed
every `env_set` around the handler, so the three *shape* clauses moved too — six of 44 against three
declared, which makes it a control any refusal-shaped failure satisfies. It is scoped to SIZE alone
now and a malformed name still takes the real path. The other two controls each gained a declared
clause for the same reason: the cascade was real and belongs in the set rather than tolerated.

**AND THE `env-shared` CONTROL'S OWN GATE CAUGHT A BAD DECLARATION.** I declared `the page's own
verdict is ok` as HELD; `row.ok` is the AND over every clause, so six red clauses make it false by
construction, and the run exited 4 saying so. `m25`'s `leaves-its-tree` is the opposite case worth
keeping beside it: there the verdict holds, because that control is aimed at the harness.

### Three rig defects worth recording, because each one produced a GREEN or a plausible red

1. **A clause passed VACUOUSLY over a dead child.** `teardown` clears the map, so a child that had
   already exited reads as an EMPTY environ — and "the parent's later name is not in `{}`" is green
   for a proof that measured a corpse. Two liveness clauses now gate the rest.
2. **`pipe2` RETURNED FD 0, and a `SPAWN_CLOSE` then shut the child's own barrier.** A bench process
   is spawned by the page and has no stdin, so fd 0 is free; the file actions run in order, so
   `DUP2 inn.rfd -> 0` followed by `CLOSE out.rfd` (which *was* 0) closed what had just been
   created. Measured: the child's `read(0)` answered -EBADF. The closes are DERIVED from the dup2
   targets now. **Any `spawn` caller here can fall into this.**
3. **`read` hands -EINTR straight back** (`src/libos/syscall.mjs`), and a parked process is re-armed
   on a finite interval (constraint 46) — so a reader that treats EINTR as "no byte" exits before
   its parent releases it. Both sides of the pipe retry it.

### What exec would cost — COSTED, NOT BUILT

Carried to the lead rather than decided here. The summary: it **must** create a new Worker (a reused
realm cannot be cleaned — a module instance cannot be unloaded and the old program's closures and
timers outlive it, so `lockdown`'s fail-closed strip says nothing about residue); the CSP survives
either way because it rides the `src/libos/process.mjs` response and so is a property of the realm's
whole lifetime; fds, windows and the environment survive **for free**, because a process holds only
integers and all three are already kernel-side on the slot. The work is therefore a refactor of
`spawn` into "allocate a slot" + "attach a worker to a slot", plus a new `MessageChannel`, a SAB
reset, `terminate()` on the old worker and `answerInflight(slot, TEARDOWN_ERRNO)` for anything in
flight. **What `sh` gains is close to nothing**: `spawn` is already `posix_spawn`-shaped with file
actions, so running a command needs no exec. The cheapest honest version is `exec` as an **sh
builtin** — spawn, `waitpid`, exit with the status — needing no ABI change at all; what it would NOT
do is preserve the pid, which means a job table, `$$`, a parent's `waitpid` and any window owned by
the old pid all see a different process. There is also no `FD_CLOEXEC` and no `fcntl`, so a true
exec would leak every fd unless it took `spawn`'s file-actions list too.


## `taskmgr` shows RATES and not lifetime totals · done

The owner's ask: *"taskmgr should not show cumulative stats over time, but instead show rates. such
as calls/sec, krnlms/sec (or krnl%), read/sec, write/sec. look at existing task managers to
compare."*

**What the real ones do, which decided the shape.** `top`'s %CPU is "the task's share of the elapsed
CPU time **since the last screen update**"
(<https://man7.org/linux/man-pages/man1/top.1.html>); macOS `top` makes it an explicit mode, `-d`,
"count events relative to the previous sample" (top(1), macOS 26.7.2). **Not one of them asks the
kernel for a rate** — the kernel keeps monotonic counters and the viewer subtracts two readings. So
no kernel file changed: `/proc/<pid>/status` still publishes `calls`, `kernelms`, `readbytes` and
`writebytes` as lifetime totals, and `makeRates` in `src/bin/taskmgr.mjs` does the differencing
(constraint 324). `htop` keeps `CPU%` and `TIME+` together (htop(1) 3.5.3,
<https://github.com/htop-dev/htop/blob/3.5.3/htop.1.in>) and this cannot: **a tenth column is paid
for out of `PROG`** — 46.4 CSS px plus a gap, leaving 137 px of 188, which is 20 characters of
program name instead of 28 (constraint 326). The totals stay one `cat /proc/<pid>/status` away.

**And the closest analogue to `KRNLms` is not %CPU at all.** It is htop's `STIME`, "the amount of
time the kernel has spent executing system calls on behalf of the process" — `Slot.serviceMs`'s
definition almost word for word. htop prices it cumulatively and offers no per-second form, so
`KRNL%` is the one column here with nothing to copy: `top`'s arithmetic on htop's quantity.

| | |
|---|---|
| columns | `CALLS` `KRNLms` `READ` `WRITE` → `CALLS/s` `KRNL%` `READ/s` `WRITE/s`. Still NINE, so `OPS_PER_ROW` and `ROWS_CAP` (65) are untouched — the derivation from `COLUMNS.length` did the work |
| what did NOT become a rate | `FD` and `WIN`. A level, not a flow: the question about an fd count is how many are open, and a derivative hides a leak that has stopped growing |
| the measurement, taken BEFORE the design | `bench/m26-rates/probe.mjs`, 20 clauses under plain node against the REAL program and `src/kernel/advance.mjs`'s own table |
| the grid | the pre-rates gap between `STAT`'s longest value and `CALLS`' head was **0.02 CSS px** — touching. A right-anchored head grows LEFTWARD, so `CALLS/s` would have been drawn over a `spawning`. Four anchors moved together; the new tightest gap is **4.66 px** and `PROG` keeps all 188 px |
| what the probe FOUND | `toFixed(1)` on a percentage is unbounded in glyphs — a fault reading drew nine of them over `READ/s`. `KRNL%` now reads `>999` off scale, which is a GLYPH bound and deliberately not a clamp: a clamp to `100.0` asserts saturation, and above 100 on a one-threaded kernel is a measurement fault |

**The four decisions that are not cosmetic.** The divisor is the **measured** interval and never
`REFRESH_MS` — the loop fires when at least that has passed, so the nominal figure over-reports by
exactly the slip: the same counter deltas over 4,000 ms read **125 calls/s** against the nominal
divisor's **500**, measured by `probe.mjs --control`, which moves that one clause and no other. The
first sample has no predecessor and draws `UNKNOWN_CELL` rather than `0`, because "idle" and "not
yet measured" are two claims and a reader who cannot tell them apart kills the wrong process — and
a **measured** zero still draws `0`. A backwards counter is an incomparable sample, not a negative
rate; **it is not a pid-reuse guard**, pids here being monotonic and never reused
(`src/kernel/table.mjs:98`) with the counters monotonic by construction
(`src/kernel/kernel.mjs:254`) — the live route is `readTable`'s own absent-field-reads-zero rule
(constraint 325). And the window **names the interval on its own face**, measured, so this program's
own polling is visible where totals hid it.

**Proof.** `check_m16` grew four clauses — PROOF 8, reading the DRAWN CELLS out of the display list
through `textOfOps`, not the program's account, which arrives only on a process's death. 42 → **46
expectations**, floor raised to match, all 46 inverted and fired.

**Negative control.** `--negative forget-samples`: `taskmgr`'s own declared flag drops the previous
sample after every `/proc` read, so no pair is ever comparable — **the first-sample picture held
permanently**. Measured: **5 red and 41 intact**, with all **24** figure cells reading `—` and
`measured: 0`. The partition clause (`every figure cell is a measured rate or the unknown mark, and
none is negative`) is deliberately NOT in the declared set and stays GREEN beside them: a table of
marks still has no third state and no minus sign, which is what scopes the control to the
MEASUREMENT rather than to the program working at all. Inversion alone could not have said this —
an assertion over four columns of constants inverts and fires just as happily.

---

## M31 — EVERY PROGRAM A READER CAN TYPE, AND THE ONE THAT TOOK THE SESSION · done · 1 day

Triggered by a report that `yes` crashes web-os, and the ask was which programs are worth keeping.
**Nothing was cut.** 35 files in `src/bin/`, 35 rows mounted into `/usr/bin`, both set-differences
empty — there is no program a reader cannot reach and no mount row without a file. The full review
is `docs/designs/REVIEW-BIN-2026-12.md`.

**Proof.** `python3 bench/m31-bin/probe.py` — all 35 programs at the REAL prompt on the landing
desktop, one page load each, ~13 min. `tookSession: []`. Latency across the 35 is **0.3–1.9 ms**
against a 150 ms ceiling. `--prove-failure` restores the defect and reports `latencyMs: null`.
`scripts/check.py --only m4`, `--only m5` and `--only landing` all 1/1 after the change.

**`yes` was not useless, it was broken** (constraint 348). A pty write is a main-thread render:
`writeOutput` calls `#wakeMasters` on every push and `term` turns ONE `read(master)` into ONE
display list however few bytes it read, so the cost of reaching a screen is paid PER WRITE. A cap
counted in 1,000,000 WRITES of `y\n` asked for a million renders; the page could not answer a
`page.evaluate("1")` at all. It writes a `MAX_INLINE` block of whole lines now and answers in
1.0 ms. Deleting it was the wrong cut twice over: it is the system's only endless source, which is
what makes `yes | head -1` expressible, and it backs `www/m4.html` PROOF 1 and `www/m5.html`
PROOF 9.

**THE PROBE'S FIRST CLAUSE WAS WRONG AND WOULD HAVE REPORTED EIGHT WORKING PROGRAMS AS BROKEN.**
It scored on *did a prompt come back*; `desktop`, `editor`, `files`, `imgview`, `paint`, `taskmgr`,
`term` and `winopen` open a window and poll, so in the foreground they hold the prompt as long as
they run, which is what every shell does. In a table a reader was being asked to cut programs
from, that is the worst available failure. The reading is the PAGE'S OWN LATENCY now — the thing
the bug actually destroyed — and the two populations are three orders of magnitude apart, so the
ceiling needs no tuning. **The prediction was nine and the measurement was eight**: `sh` was
reasoned to hold the prompt and reads `ok`, because a nested shell prints a prompt of its own.

**TWO MORE DEFECTS CAME OUT OF THE REVIEW RATHER THAN THE CRASH.** `src/bin/sort.mjs:4` cited
`MAX_SLURP` in `std.slurp` and there was no such identifier — the bound was an unnamed default
parameter, so the one comment explaining why `sort` cannot stream pointed at nothing. It is a named
export now. And the fix's own first cap was in BYTES, which equals 1,000,000 lines for `y\n` and
for no other argument: `yes hello` would have emitted 337,900 lines, changing `yes hello | wc -l`
silently. Found by a critic, not by the author.

**THE CONTROL REFUSED TO RUN RATHER THAN PROVE NOTHING, TWICE.** Its first version patched the
write and not the accounting, so the loop still ran 31 times, wrote 62 bytes, and came back GREEN
quoting the FIXED program's own total — a control that patches a SUBSET of a derived quantity is
indistinguishable from the fix. When a rename then moved the second site, the `STALE AS A RIG`
guard refused the whole run. It patches ONE line now, the block itself, and every other quantity
is derived from it, so a half-world is not expressible.

**What is owed.** The latency is read AFTER the 8 s wait, so this probe is a floor on the damage
and not a measure of it: a program that freezes the desktop for seven seconds passes. And the
review covers only whether the windowed programs gave the prompt back — their own surfaces are not
reviewed by it.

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
| Calibrate the blur ceiling at boot instead of hard-coding one machine's number | M12 | 0.5 d | Turns an unknown into a runtime measurement, which is strictly better than more research. |
