# Learning mode — option D

A second purpose for the same artifact: an interactive drill-down into every operating-system
principle, against the *running* system rather than an animation of one.

Scoped as **option D** in `../PLAN.md`.

> ## AMENDMENT — M32 SHIPPED THIS ARM AS A PROCESS, NOT AS PAGES
>
> §7 below specifies a **page template** and §9 budgets 14 days for 35 **pages**. The first slice of
> this arm shipped instead as `/usr/bin/strace`, a program, and the reason is **§1's own second
> consequence turned on §7**:
>
> > "The views prove the boundary. Every view is an ordinary userland process using the same
> > syscalls as any app. If the debugger needs a privilege it cannot express as a normal syscall,
> > the boundary is fiction."
>
> **A page cannot be evidence for that sentence.** A page runs in the window agent beside the
> kernel's Worker, holds every window's frame already, and can be handed any structure the host
> chooses — so a page reading the process table proves nothing about what a *process* may reach.
> `strace` reads `/dev/trace` and `/proc` with `open`, `read` and `close`, which is what `cat` does,
> and `check_m32`'s PROOF 4 is that claim as six clauses.
>
> **What is kept, exactly.** §2's three honesty categories and §7's six sections are both
> implemented, field for field, as the fields of a lesson file — and §7's *verdict* line is kept as
> a **separate axis** from §2's category, because they are different claims: `verdict` is about the
> system (`live`/`partial`/`inverted`/`absent`) and `honesty` is about the view
> (`instrumented`/`emulated`/`simulated`). Both are drawn, so a view cannot present a model as a
> reading or a gap as a feature.
>
> **What is NOT kept.** The corpus covers the **65 syscalls** of this ABI across 12 lessons rather
> than §8's 35 subjects. Twelve is where the syscall table ran out, not where the teaching did —
> `../MILESTONES.md` §M32 carries that as owed, along with the absence of a Firefox gate.
>
> **§9's "`top`, `strace` as real programs — 2 d — into M5" is the line this delivers**, late and
> larger: `src/bin/top.mjs` is the `top` half (M15) and `src/bin/strace.mjs` is the `strace` half
> plus the lessons. The `/dev/trace` ring folded into M3 as §9 prescribed and has been there since.
>
> **Three of §3's figures were re-measured against the renderer rather than the ring**, and one of
> them corrects a claim this document implies. The ring affords tracing at 4 ns/record, as §3 says;
> what §3 does not say is that *reading* it is a 256-record window out of 524,288 — 0.049% — and
> that the reader's own calls land in the window it reads (measured: 93 of 130). `bench/m32-strace/`
> carries both. D7's scrubber is therefore still owed: this is the window, not the scrubber.

---

## 1. The thesis

web-os is a real kernel in a browser, so its views read actual state: the real process table, the
real fd tables, the real syscall stream, the real inode table. A `top` showing processes that
genuinely exist. An `strace` showing calls that genuinely happened, at their genuine 14 µs.

- The views are the debugger and the test harness. One mechanism, three uses.
- Every view MUST be an ordinary userland process using the same syscalls as any app. A debugger
  needing a privilege it cannot express as a normal syscall means the boundary is fiction.

## 2. Where the honesty line sits

Three categories; each page states which it is:

| | |
| --- | --- |
| **Instrumented** | The view reads real kernel state. Nothing is modelled. |
| **Emulated** | The mechanism is real; a *timing* or a *device* is modelled. The model is declared on the page, and where possible replays a measured distribution rather than an invented one. |
| **Simulated** | Nothing of this exists in web-os; the page runs a standalone model to show the algorithm. **Visibly fenced off** from the other two. |

Only the scheduling-policy comparison pages are simulated, and only in tier 1.

Three limits MUST be stated wherever they bite:

1. **Performance characteristics are not faithful.** Mechanism and policy are; a TLB miss on
   silicon costs ~100 cycles against an L1 hit's ~4, and in an interpreter both cost "some
   JavaScript". Synthetic cycle charges give the *shape* of a curve and are labelled synthetic.
2. **No real network protocols against real hosts.** The browser is the NIC and the TCP stack;
   this OS sits above it.
3. **No real hardware quirks.** Device errata, firmware bugs, timing races. Out of scope.

## 3. Feasibility — measured, 2026-11-12

Chrome 157.0.0.0 headless, macOS 26.7.2, Apple M2 Pro, dpr 2, `crossOriginIsolated` asserted true.
Harness: `../bench/feasibility/` (`bench.html`, `run.py`), raw output in `results.json`.

| Question | Result | Consequence |
| --- | --- | --- |
| Is a JS RV32I interpreter fast enough to be a teaching CPU? | **455 MIPS** (50 M instructions in 110 ms, decode-and-execute from memory) | Yes, by an order of magnitude. Roughly a 1990s workstation — a real tier, not a curiosity. |
| What does a `Proxy`-based software MMU cost? | **66× slower** (262 ms vs 4 ms for 2 M read+writes, checksums matching) | **Kills the cheap VM path.** There is no cheap virtual memory; it requires the interpreter. |
| Can an always-on trace ring be afforded? | **4 ns/record** — 0.03% of a 14 µs syscall, 0.06% at two records per syscall | Yes. Tracing is always on. A 1 MiB ring holds 32,768 records and wraps every 0.5 s at full rate, so the scrubber needs ≥16 MiB and a dropped-record counter. |
| Does the kernel-spawns-process futex handshake hold? | **p50 10 µs, p95 25, p99 30, max 840** over 20,000 round trips to a *nested* worker | Confirmed, and consistent with the 14–16 µs in `research/gap-04.md`. |

**Caveat on the 455 MIPS figure:** the benchmark is a 5-instruction loop with a hot dispatch path
and good branch prediction. A real program, with more instruction variety and more memory traffic,
will be slower — plausibly 100–200 MIPS. Re-measure against the first real binary; this number did
not run that workload.

## 4. The two tiers

```
Tier 1   the real kernel        Workers, real syscalls at 14 µs, OPFS.
                                Real — but no MMU, no preemption, no devices.

Tier 2   the emulated machine   RV32I + Sv32 paging + timer + trap handling + a device bus.
                                Synthetic devices attach here. Virtual memory, preemption,
                                fork, context switching — all genuine mechanisms.
```

Both tiers' processes get a pid, appear in the same `/proc`, and answer to `kill`. `ps` lists a
Worker-backed process beside an emulated one, with a page-fault count the first cannot have.

**Use RV32I**, not an invented ISA: ~40 instructions, clang targets it, the binaries are real, and
xv6 — the teaching kernel OSTEP's own labs use — has a RISC-V port. Sv32 paging, `mtime`/`mtimecmp`
timers and the `mtvec`/`mcause`/`mepc` trap registers are all specified.

With a real trap mechanism, a synthetic device raising a completion interrupt is interrupt-driven
IO: the interrupt vectors through `mtvec`, saves `mepc`, runs a handler. Only the device is
synthetic. For DMA, implement one device twice — once copying through a data register, once writing
into a shared buffer — and the difference is real code with a real instruction count.

## 5. External devices

No WebSerial, no WebUSB: those require a dev board, and no visitor needs to own hardware.

Storage devices are providers behind one interface, declared as data rather than written as code:

```
{ id, url template, range strategy, max object, auth: 'none' }
```

Adding a provider is a row, not a driver.

**Measured 2026-11-12** — whether each host can serve a block device:

| Host | `Range` | CORS | |
| --- | --- | --- | --- |
| `raw.githubusercontent.com` | 206 + `Content-Range`, exact | yes | **works, free, no account** |
| `cdn.jsdelivr.net` | 206 + `Content-Range`, exact | yes | **works, free, CDN-backed** |
| `unpkg.com` | ignored it — 999 B for a 100 B request | yes | **unusable** |
| `storage.googleapis.com` | 206 + `Content-Range` | no ACAO on that public object | works with your own bucket + CORS |
| `s3.amazonaws.com` | 403 — the probed dataset has moved | — | **inconclusive; the probe was wrong** |
| `ipfs.io` | empty response | — | **inconclusive**, likely rate-limited |

So the default external device is **free and account-less**. One owned bucket (R2, for zero egress)
supplies the latency distribution, the live comparison, and the hot-unplug demo.

A fixed 50 ms teaches the mechanism; a real bucket shows IO latency as a distribution with a long
tail. Measure it, commit the distribution with its harness, and have the synthetic device replay
it: the model is then measured rather than invented.

The bucket supplies hot-unplug: turn off wifi mid-read and watch a request in flight, a partially
filled buffer, a retry, a timeout, and `EIO` propagating up through the cache to the process. OPFS
cannot do that.

Every provider is an optional driver that degrades to the synthetic device, with the fallback
stated on the page.

## 6. Two hard constraints this introduces

**`mount` MUST NOT accept a caller-supplied URL.** A provider id plus a path, resolved against the
committed config, and nothing else. Otherwise every process gets an SSRF primitive, which is what
M6's deletion of `fetch` prevents.

**The provider table needs a CI capability probe.** A provider that silently stops supporting
`Range` or CORS would make a page show a clean picture of a broken device. The probe is the test
run by hand above; it belongs in the suite so the build fails instead.

Before writing the R2 bucket policy, CORS config or public-read ACL: load the `builder-security`
skill and check ARCC. Three things to settle there: public-read scoped to exactly those objects
with nothing else in the bucket, CORS restricted to the project's origins rather than `*`, and a
budget alarm even at zero egress.

## 7. The lesson template

Every lesson, identical structure. Mockup: `../mockups/learning-mode.html`.

```
1  The principle      textbook-accurate, ~200 words, linked to the OSTEP chapter
                      and the Wikipedia section. OSTEP is linked, never copied.
2  Verdict            ● live  ◐ partial  ◑ inverted  ○ absent, plus one sentence of why,
                      and the honesty category from §2
3  Drill-down         the live view against the running system
                      — or, for ○, the essay on what is missing and what it costs
4  Try it             real commands, in a real shell
5  On real hardware   what Linux does differently, and why
6  The check          the assertion that fails if this lesson stops being true
```

Line 6 makes every lesson a CI check. One claiming the journal reports its discarded tail runs that
scenario and asserts it, so a kernel change fails the build rather than leaving the lesson false.
**An ○ lesson MUST assert its own absence** — a check reading "there is no MMU" is what stops the
essay outliving D1.

### A lesson is a program and a file in the base, NEVER a page — and M32 built it

This section read "the page template" and specified 35 web pages, which **cannot be evidence for
§1's own thesis**: that file says the views prove the boundary because each is an ordinary userland
process using the same syscalls as any app, and a page is not a process — it holds the kernel's own
port and is exempt from the test by construction.

A page is also now the one shape that cannot ship. `scripts/publish.py` publishes the closure of
one document — `PAGE` is `www/index.html`, served at the root — plus `TREES`, which is `src` alone,
so `www/` is a closure and not a tree and a proof page is reachable only if something the product
loads imports it. `bench/m30-endpoint/probe.py`'s `MUST_404` asserts 14 paths 404, grouped by the
clause each belongs to; the only `www/` row among them is `/www/index.html`, under
`thePageHasOneAddressAndItIsTheRoot`. A lesson written as a new HTML page under `www` would pass
every local check, be absent from the product, and be unreachable by the reader it was written for.

**M32 settled it.** The vehicle is four things:

| Part | Where it lives | Address |
| --- | --- | --- |
| 1, 2, 5 — prose, verdict, on real hardware | a file in the read-only base | `/usr/lessons/<stem>.txt` — `std.LESSON_DIR`, reached only through `std.lessonPathFor` |
| 3 — the drill-down | **a program in `/usr/bin`** reading `/dev/trace` and `/proc` with `open`/`read`/`close`, holding no privilege | `src/bin/strace.mjs`, and `src/bin/top.mjs` for the live view |
| 4 — try it | commands at a real prompt, which is where a reader already is | `term` |
| 6 — the check | a registered check with its negative control | `check_m32`, `bench/m32-strace/` |

**`/usr/lessons` and NOT `/usr/share/lessons`**, which is D44's rule and is measured: a new row
under `share/` shifts that directory's listing, and `www/m10.html` drags a file out of it by NAME
while `www/m23.html` reads a thumbnail's pixels out of it by cell index. A new subject is a
top-level directory, beside `doc/` and `icons/`.

**A lesson file's head is validated and a bad one is skipped and COUNTED.** `subject`, `verdict` and
`honesty` are required — the last two being §7's axis and §2's, which is the pairing §2 forbids
collapsing — and `calls:` names the syscalls the lesson covers, **so `strace` holds no syscall table
at all**: the stream's annotation map is derived from the corpus, a name the ABI does not know is
counted as bad, and `lessons.bad` makes a half-installed corpus visible rather than silent.

## 8. Coverage

Full matrix in `../mockups/learning-mode.html` (Coverage matrix tab), indexed to Wikipedia's
[Operating system § Components](https://en.wikipedia.org/wiki/Operating_system#Components) and
drilled to [OSTEP](https://pages.cs.wisc.edu/~remzi/OSTEP/) chapter depth.

**18 live · 11 partial · 2 inverted · 3 absent — 34 lessons**, and **18 of the 34 wait on nothing
that is not already in the tree**: 6 wait on D5's device bus, 3 on D6's inter-tab link, 4 on tier 2,
and 3 are absent. Every component on the Wikipedia list is live or partial; nothing on it is absent.
The three absent lessons are flash/SSD, authentication and cryptography.

**Locks and condition variables were `live` and are now `partial`, measured.** `SharedArrayBuffer`
and `Atomics` survive the realm lockdown — they are not in `TARGETS` — so a CAS in a program is
real. `Worker` does NOT survive it (53), and no syscall passes a SAB between processes, so there is
no second party: "build a spinlock, show contention" was not reachable from userland and never will
be without reverting M6. The primitives are real and the SYSTEM runs on them; a reader observes
them through `strace` rather than building a two-party lock. §12 carries it.

**These figures are DERIVED from the matrix and MUST NOT be hand-kept here.** The five that were —
22 live, 8 partial, 2 inverted, 3 absent, 35 pages — had three wrong, because they were a prose copy
of data. The matrix carries a sixth field per row saying what the row waits on, and renders both
tallies from it. To re-read them without a browser:

```sh
python3 - <<'PY'
import re, collections
# The escaped apostrophe in one note must go FIRST: a naive field split reads it as a field
# boundary and the shipped count comes out 17 with a stray bucket of one.
s = open('mockups/learning-mode.html').read().replace("\\'", "\u0001")
i = s.index('const MX = [')
rows = [re.findall(r"'([^']*)'", l.strip())
        for l in s[i:s.index("\n]", i)].splitlines() if l.strip().startswith('[')]
t = [r for r in rows if r[0] != 'grp']
c = collections.Counter
print(len(t), dict(c(r[1] for r in t)), dict(c(r[5] for r in t)))
PY
```

Three topics absent from the original list:

- **Trap vs interrupt.** A syscall on x86 is a software interrupt trapping into ring 0; here it is
  `postMessage` plus a futex park — one privilege transition, one thread handoff.
- **Free-space management is separable from virtual memory.** OSTEP ch.17 is pure algorithm, so a
  real in-process allocator — first-fit vs best-fit, live fragmentation map — is faithful with no
  MMU. Eleven VM chapters collapse to one essay; ch.17 survives intact.
- **Event-based concurrency** (ch.33), where web-os is the reference implementation rather than a
  degraded case. Leads the Concurrency section.

## 9. Cost

| | |
| --- | --- |
| **Fold into the spine** | |
| `/dev/trace` ring + dropped-record counter | 1 d — into **M3** |
| `top`, `strace` as real programs | 2 d — into **M5** |
| **Tier 2: the teaching machine** | |
| RV32I interpreter | 4 d |
| Sv32 MMU, page tables, TLB, faults | 3 d |
| Traps, interrupts, timer | 2 d |
| Scheduler + 4 swappable policies | 3 d |
| `fork`, COW, demand paging to OPFS | 3 d |
| Device bus + 5 synthetic devices | 4 d |
| PIO vs DMA as two implementations | 1 d |
| Prebuilt RV32I lesson binaries | 2 d |
| **Devices and distribution** | |
| `blockdev` interface + provider table + 2 free providers | 2.5 d |
| Latency harness, committed distributions, replay | 2.5 d |
| Hot-unplug page; multi-provider comparison | 2 d |
| Cross-provider RAID | 1.5 d |
| Two tabs over `BroadcastChannel` + minimal NFS | 3 d |
| R2 bucket + CORS + policy (after the security pass) | 0.5 d |
| **The layer itself** | |
| Page harness, scrubber, check runner | 6 d |
| 35 pages | 14 d |

**Spine additions: 3 d. Option D standalone: 54 d. Total: 57 d.**

**Two of those rows are spent and the figures above are the estimate, not the bill.** The
`/dev/trace` ring landed in M3; `top` and the scrubber landed in **M32** as `top` and `strace`,
with 12 lessons, in 1.5 d — against the 2 d estimated for the programs alone and the 6 d D7
estimated for a page harness that is not being built. What is left of "the layer itself" is
**subjects**, not machinery: §12 names the eight the shipped corpus does not reach and why its own
index could not reach them.

The milestones are in `../MILESTONES.md`, each with its proof and its negative control: **M36** for
the eight subjects, and D0 to D8 under *Option D* for the machine. This file carries the rationale,
the tracker carries the contract.

## 10. Sequencing

**Option D comes after the spine. It MUST NOT precede M0.** An emulator built before the syscall
channel is proven yields an excellent RISC-V machine and no operating system.

Both folds were taken. `/dev/trace` landed in M3 — `src/kernel/trace.mjs`, a 32-byte record, a
16 MiB floor, a dropped-record counter — and the reader landed in M32 rather than M5, as `top` and
`strace`.

**The lessons and the machine are two sequences, and only the machine's is risk-first.** The
lessons' order is coverage-first, because nothing in it carries a kill criterion.

| | | |
| --- | --- | --- |
| ✅ | the trace ring, `top`, `strace`, the corpus vehicle | M3 and M32 |
| next | the eight principles the corpus's index cannot reach | §12, **M36**; every one waits on nothing |
| then | the lessons D5 and D6 unlock | 9 rows, and they arrive with the mechanism |

| | | |
| --- | --- | --- |
| 1 | RV32I interpreter + one real binary | re-measure MIPS against a real workload, not the 5-instruction loop |
| 2 | Sv32 MMU | the single biggest coverage gain |
| 3 | Traps + timer + scheduler | unlocks preemption, which unlocks everything else |
| 4 | Device bus + providers | needs nothing above |
| 5 | The remaining 9 lessons | last, because they assert against mechanisms 1-4 build |

**A lesson whose mechanism is shipped MUST NOT wait on D0.** The argument for risk-first ordering is
that an emulator built before the syscall channel is proven yields no operating system; it says
nothing about a lesson whose mechanism landed eleven milestones ago. M32 is the precedent and it is
the whole argument: it was not on this file's critical path at all, and it is the only part of
option D a reader has ever been able to open.

## 11. The six questions, answered against the tree as it stands

What a reader asks is *show me it is real*, one subsystem at a time: the filesystem, process
separation, the kernel, memory, concurrency, the interface. Each section below names the state a
drill-down reads, **the lesson that already carries it** or the absence of one, and **what it cannot
show** — the last is what keeps this honest.

Three of the six are carried today. **Process separation has no lesson at all, memory has only its
absence written, and concurrency is the weakest of the six** — §12 is why, and it is a property of
the corpus's index rather than an oversight.

### The filesystem is real — carried

**Lessons:** `the-namespace` (17 calls, constraints 24, 26, 329), `durability` (`fsync`, 23, 28),
`file-descriptors` (11 calls, 22, 24, 15).
**Reads:** `/proc/mounts`; `stat` on two names of one inode; the journal; the blob directory.
**Shows:** the name/inode split, with `nlink` moving as a hard link is made and unmade. The journal
as the write path — one record per operation, each carrying a CRC-32, replay stopping at the first
rejection and **reporting the discarded tail** rather than reseeding (constraint 28). A symlink
target as a path in the whole namespace, continued across a mount (329). The blob directory flat and
named by inode, which is what makes `rename` O(1) (26). `scripts/fsfuzz.py` replays 10,000 torn
journals in about three seconds, and `bench/m21-bin/probe.mjs` 26,403 half-states — so the integrity
claim is not a demonstration, it is a sweep.
**Cannot show:** block allocation. OPFS hands out blobs, not blocks, so there is no free-block
bitmap, no extent tree and no on-disk layout to teach. The lesson stops at the inode layer and must
say so. Flash is absent entirely.

### Process separation is real, and no lesson carries it

**Lessons:** none. `process-lifecycle` covers the lifecycle and `no-fork` the inversion; the realm,
which is what makes separation a fact rather than a convention, is taught nowhere.
**Reads:** `/proc/<pid>/fd`, `/proc/<pid>/status`, and `TARGETS` in `src/libos/lockdown.mjs`.
**Shows:** that a process holds only integers (15) — every fd, OPFS handle, pipe buffer and window
lives kernel-side, which is why `terminate()` mid-write loses nothing. The realm enumerated: a
program tries each binding in `TARGETS` and is refused, and the lesson then runs **the same bytes
with the lockdown off** — `scripts/check.py` already carries that world as a negative control — and
the attempt succeeds. Two processes with one `files` window each, neither able to name the other's.
**Cannot show:** a privilege ring. This is **hardening and not a security boundary**, and the lesson
MUST say so where a reader meets it, in those words (41, 53, 187, 199).

### The kernel is real — carried

**Lessons:** `syscall-boundary` (`getpid`, `getppid`, `perform`, `env_get`, `env_set`; constraints
1, 3, 15, 16) and `the-trace-window` (72), which is the one lesson about the cost of looking.
**Reads:** `/dev/trace`.
**Shows:** that there is exactly one privileged agent and it is a Worker, for two recorded reasons —
`Atomics.wait` throws in a window agent, and a main-thread kernel inherits every long task as
syscall latency (1, 3). That a syscall is a futex handshake and not a function call: the ring holds
two records per call, joined by `TR_CALLID`, so a lesson can show the park, the kernel's service
and the unpark **with the duration between them**, at the 14–16 µs the channel measures and the
p99 255 µs at N=16 that M0 accepted on. A histogram over 524,288 records, which is what the 16 MiB
floor buys.
**Cannot show:** a trap into a more privileged mode. The inversion is the lesson — `postMessage`
plus a futex park against x86's software interrupt — and it is the most illuminating row in the
matrix precisely because the two are the same idea with different hardware under them.

### Memory management is half real, and only the absence is written

**Lessons:** `virtual-memory`, verdict `absent` — and it is one of the two best files in the corpus,
because it is specific about what eleven OSTEP chapters take away and names the 66× measurement that
decided it. **What it does not have is a companion.** Its own closing paragraph says "one chapter
survives intact", names free-space management (ch.17), and there is no `free-space` lesson and no
allocator for it to read. The surviving chapter is advertised and not delivered.
**Could show, and is M36's to build as a VIEW rather than a file:** free-space management, which
OSTEP ch.17 makes pure algorithm — an allocator over a fixed arena inside a process, allocated and
freed from the keyboard, with a live fragmentation map and first-fit against best-fit switchable
over one recorded sequence. No MMU is required and nothing would be modelled, which is why it is
the one chapter the absence does not take. **It does not exist today, and it was built once and
removed.** `arena` drew exactly that — four placement policies over one recorded workload, with a
live fragmentation map — and the owner's judgement on it was that it observes nothing: the
arena is
an `ArrayBuffer` the program allocated for the purpose, so the window is a demonstration of an
algorithm and not a reading of this system. That is the line §2 draws and the distinction
`src/bin/strace.mjs`' `HONESTIES` axis exists to mark, applied to a whole program rather than to a
band. A view of free space that read THIS system would have to read something this system does, and
there is no allocator here to read — which is the same absence `virtual-memory`'s verdict records,
one level down.
**Shows today:** a group this matrix does not list, which is this system's own and is fully
instrumented: **what an OS does when a resource runs out.** The
surface budget with a hard ceiling (`SURFACE_BUDGET_PX`, `SURFACE_MAX_PX`); the blur governor, which
is an admission controller with hysteresis that degrades by z-order from the bottom
(`WinMgr.governBlur`, 49, 269); the data-object byte budget; the window event queue that **drops its
newest record** and counts the drop; the process table's cap, which is advisory because the renderer
dies somewhere between 3,200 and 4,800 workers (17). Every one is accounted, capped and measured.
**One is reachable from a prompt today** — `winopen -n 4` arms the blur governor and the glass goes
flat from the bottom of the stack — and the rest are driven from proof pages and benches, so a
lesson owes them a route a reader has. The queue's drop needs a HELD program (`--no-drain`), which
is not a gesture and must be said rather than implied.
**Cannot show:** translation, and that is the real gap. No page table, no TLB, no fault, no COW, no
demand paging — D1 and D4. The reason is itself a measured lesson: a `Proxy`-based software MMU
costs **66×** (262 ms against 4 ms for 2 M read+writes, `bench/feasibility/`), which is why the
cheap path was abandoned and the honest one is an interpreter.

### Concurrency is real; context switching is cooperative, and it is the weakest of the six

**Lessons:** `scheduling`, verdict `absent` (`clock_nanosleep`, `sched_yield`), and
`pipes-and-tty` for blocking and `poll`. **Four matrix rows have no lesson** — locks, condition
variables and semaphores, concurrency bugs, and the threads inversion — and they are the rows where
this system's claim is strongest rather than weakest: the primitives are not imitations.
**Reads:** `/dev/trace`, `/proc/<pid>/status`'s parked-call field, and the SAB control words.
**Shows:** that `Atomics.wait`/`notify` **is** the futex the syscall channel itself parks on, and
`Atomics.compareExchange` **is** a CAS — the primitives rather than imitations. **A park/unpark pair
IS a context switch between two agents**, and the ring brackets it: two records joined by
`TR_CALLID`, with the process inside the call for everything between them, which is what
`/proc/<pid>/status`'s parked-call field says from the other side. The deadlock lesson is a
**refusal**: `f | g` with a builtin on either side is refused and names the stage and the reason,
because one Worker cannot be two stages and sequencing them hangs the moment the first fills the
64 KiB pipe buffer (20a, 135). A refusal where another system deadlocks is the better teaching
artifact, because it can be run.
**Cannot show, first:** preemption. There is no quantum and no timer: a process yields at a syscall
boundary or not at all, so "CPU scheduling" in tier 1 is dispatch order and nothing more. The matrix
row is marked `tier2` for that reason, and a lesson claiming a scheduling policy comparison before
D2 and D3 would be the cartoon §2 refuses.
**Cannot show, second:** a two-party lock. `SharedArrayBuffer` and `Atomics` survive the lockdown,
so a CAS in a program is real — but `Worker` does not (53) and no syscall passes a SAB between
processes, so there is no second party to contend with and a reader cannot be handed one. §12 has
the measurement and what it means for two matrix rows.

### The user interface is real — carried

**Lessons:** `windows-are-files` (8 `win_*` calls; constraints 219, 226, 15) and `typed-transfer`
(5 `dataobj_*` calls; 240, 241, 242, 245), which is a subject the matrix does not list and should.
**Reads:** `/proc/<pid>/fd/<n>` and `/proc/<pid>/win/<winid>`.
**Shows:** that a window **is** a file description, with the fd line naming the winid so the two
namespaces can be read against each other, and the window's own queue stats beside it — `queued`,
`delivered`, `dropped`, `coalesced`, `suppressed`. That the window manager is userland on the same
syscalls, with one stated exception and one recorded resolution (the taskbar's cross-process
enumeration; D39). That the display list is the only route from a process to a pixel, and that the
shell's contents are a process's — `scripts/check.py --negative no-items` is the world that tells
that apart from a page drawing a hard-coded menu, and it moves **6 of `check_m14`'s 60** —
`_NO_ITEMS_FAILS` is six clause names and `scripts/check.py --list | grep '^m14|'` prints the floor,
which is where that pair MUST be read from rather than from any prose carrying it.
**Cannot show:** a compositor. The page composites; this OS does not own the pixels below its own
display list. That is option C, and the layering is the lesson rather than a gap to paper over.

## 12. The eight subjects the corpus cannot reach, and why its index could not reach them

**The corpus is indexed by syscall and it is complete on that axis.** 12 lessons claim all 65 calls
the ABI names, each exactly once, so no row the trace can draw is unannotated, and the claim is
checkable because `strace` derives its map from the files rather than holding a table (M32).

**This matrix is indexed by principle, and on that axis 10 of the 18 shipped rows are carried.** The
eight that are not share one property, and it is the index's rather than anyone's oversight:
**none of them is a syscall.**

| Subject | Matrix row | What a drill-down reads | Why a `calls:` index cannot reach it |
| --- | --- | --- | --- |
| the realm | Protection and isolation | `TARGETS` in `src/libos/lockdown.mjs`; `--negative no-lockdown`, `--negative no-csp` | it is about what is NOT a call (41) |
| locks | Locks | SAB words under `Atomics.compareExchange` | a CAS is an instruction |
| the futex | Condition variables, semaphores | the SAB control word under `Atomics.wait`/`notify` | the park is BELOW the ABI |
| the deadlock | Concurrency bugs | the refusal `f \| g` earns (20a, 135) | the lesson is a refusal |
| threads, inverted | Threads | a handed-over `SharedArrayBuffer` | no call hands it over |
| free space | Memory management | an in-process allocator, OSTEP ch.17 | pure algorithm in one process |
| the credential | Access control | the credential every path call carries as an ARGUMENT (29) | an argument, not a call |
| one driver interface | Drivers | `src/kernel/synth.mjs`, `/proc/mounts` | kernel-internal; the calls belong to the namespace |

**The credential row is the subtlest of the eight and the easiest to mistake for covered.** `chmod`
and `chown` ARE claimed, by `the-namespace`, whose subject is paths and mounts — so the calls are
annotated while the rule they enforce is taught nowhere. A reader can watch a mode change and never
learn that the credential is an argument to every path call, which is the whole of constraint 29.

Four of those eight are the concurrency rows, which is why §11 calls concurrency the weakest of the
six — and the irony is worth stating plainly: **`Atomics.wait` is a futex and
`Atomics.compareExchange` is a CAS, the primitives rather than imitations, which is this system's
strongest honest claim about any OSTEP chapter, and nothing in the product teaches it.**

### And two of those four promised something unreachable, which the counting found

`Locks` and `Condition variables` read `live`, and their drill-downs read *"build a spinlock, show
contention"* and *"the primitive, not an imitation"*. **The first half is reachable and the second
is not.** `SharedArrayBuffer` and `Atomics` are absent from `TARGETS` in `src/libos/lockdown.mjs`,
so a program may construct a SAB and run a real `compareExchange` on it — but `Worker` IS in
`TARGETS`, removed as a **correctness** requirement and not merely a hardening one (53: a nested
worker holds the kernel's SAB and can block, so constraint 17's cap is enforced over a number that
is not the real one), and no syscall passes a SAB from one process to another. A reader therefore
has no second party to contend with.

Writing those two lessons as `live` would have specified a demonstration whose only implementation
is reverting M6. Both rows are `partial` now, and the honest drill-down is the one this system
actually has: **the futex the syscall channel itself parks on**, read through `strace`'s enter/exit
pair and `/proc/<pid>/status`'s parked-call field. That is instrumented, not emulated, and it is a
better lesson than a toy spinlock — it is the lock the whole OS is running on.

A third option exists and is NOT taken here: a syscall that hands a process a shared region, which
would give real threads, real races and real contention. It would also put mutable memory outside
the kernel's accounting and reopen what 53 closed, so it is a design question for the owner and not
a lesson's to assume.

### A lesson is interactive only where its mechanism is, and five of these eight are not syscalls

**The shipped lessons ARE interactive, and not because a lesson file is.** They ride `strace`: a
reader steps one record at a time, `enter`s INTO a process so the list becomes its records alone,
drags the timeline bar to scrub the whole history, presses `r` to capture now, `space` to stop the
history growing behind them, and `]`/`[` to walk the corpus including the two lessons no call can
select. The interactivity belongs to the VIEW; the file supplies what the view says.

**That is interactivity about the syscall stream, so it does not extend to a subject that is not a
syscall.** For the realm, locks, the futex, the deadlock, the threads inversion, free space, the
credential and the driver interface there is no row to step to, no process to `enter`, nothing to
tick on the timeline. Written as eight prose files they arrive as text in a band — a reader, not a
laboratory, which is the whole difference the owner asked about.

So each subject MUST be built in the shape its mechanism can be operated in:

| Shape | Subjects | What a reader does |
| --- | --- | --- |
| Rides `strace`; a file is the whole build | the futex and context switching, the credential | `sleep 30 &`, then step to the park: two records with a real gap. Already interactive, because the mechanism is already in the stream |
| A program you RUN | the realm, the deadlock, drivers, locks | run it; it attempts the thing and reports per name. The realm's is `bench/m6-realm/`'s attempt made reader-runnable, with `--negative no-lockdown` as the world where it succeeds |
| ITS OWN surfaced view | **free space (ch.17)** | allocate and free from the keyboard; watch a live fragmentation map; switch first-fit against best-fit and watch one recorded sequence fragment two ways. **The only one that is like `strace` in kind** |

**And the corpus has no route into it except opening a trace viewer.** `]`/`[` is the browser, so a
reader learns about this system only after knowing to run `strace --learn` first. A desktop shortcut
or a start-menu row is the fix, and it is what makes *in the operating system itself* true at the
surface and not only underneath it.

### The fix is a second index, not a bigger corpus

A lesson head carries `calls:`, so coverage of the ABI is derivable and asserted. Nothing carries
the principle, so coverage of the 34 rows is derivable from nothing and was invisible until it was
counted by hand. **A `principle:` field MUST be added**, keyed to the matrix row, and a check MUST
assert that every row whose sixth field reads `shipped` has a lesson. Then a missing subject is a
red run rather than a thing nobody noticed, which is this repository's own discipline applied to its
teaching layer.

### Two defects found while counting, both in the corpus and both with addresses

**`src/lessons/virtual-memory.txt:6` pointed a reader at a path that does not exist.** `try:` read
`cat /usr/doc/lessons/virtual-memory.txt`; `LESSON_DIR` is `/usr/lessons` and `/usr/doc/lessons/`
has no rows in `USR_ENTRIES`, so the one command that lesson invited a reader to type answered
ENOENT. It is **the same defect M32's critic found and fixed in `/usr/doc/strace.txt`**, surviving
in a second file. Fixed here: the field reads `ls /proc/$$`, which names six things and no `maps`.

**And it is one instance of a class: 7 of the 12 `try:` lines could not be typed into this system's
own shell, and 6 still cannot.** Measured by handing each field to the real lexer:

```sh
node -e "import('./src/libos/shlex.mjs').then(m=>m.parse('df && echo hi > ~/note.txt'))"
#   UsageError: && is not supported — one pipeline per line
```

`src/libos/shlex.mjs` accepts ONE pipeline per line, and six lessons join their steps with `&&`
(`durability`, `file-descriptors`, `pipes-and-tty`, `process-lifecycle`, `the-namespace`, and
`virtual-memory` until this slice) while `windows-are-files` uses `;`. **`strace` renders the field
to the reader** — `src/views/strace.mjs:1881` draws `try it: <try>` — so the teaching arm is
inviting a reader to type something the shell refuses, in seven of twelve lessons.

**Two fixes exist and the choice is the owner's**, because one of them costs the lessons something:
split each into a single pipeline, which turns a three-step demonstration into one step; or let
`try:` carry a SEQUENCE of lines and have `strace` draw them, which keeps the demonstrations and
costs a format field and a render loop. This slice fixes only the file it broke and records the
other six, rather than quietly degrading six lessons to fit a limit nobody chose to accept.

**No check ASSERTS `try:` or `check:`, which is why the ENOENT survived a critic pass.** The head's
other fields are all validated — `subject`, `verdict` and `honesty` are required and checked against
the two tables, and a `calls:` name the ABI does not know is counted bad. These two are **parsed and
drawn and never checked** (`src/views/strace.mjs:1161-1162`, `:1833`, `:1881`), which is worse than
dormant data: a wrong one is shown to the reader in the shipped product. **This is constraint 380**,
which these two defects and a third in the man pages earned between them. The check is M36's first
proof: every `try:` parses through `shlex` and runs at a real prompt, and every `check:` names a
registered check or an existing file.
