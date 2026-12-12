# Learning mode — option D

A second purpose for the same artifact: an interactive drill-down into every operating-system
principle, against the *running* system rather than an animation of one.

Scoped as **option D** in `../PLAN.md`. It follows the spine and must not precede M0.

> ## AMENDMENT — M32 SHIPPED THIS ARM AS A PROCESS, NOT AS PAGES
>
> §7 below specifies a **page template** and §9 budgets 14 days for 35 **pages**. The first slice of
> this arm shipped instead as `/usr/bin/xray`, a program, and the reason is **§1's own second
> consequence turned on §7**:
>
> > "The views prove the boundary. Every view is an ordinary userland process using the same
> > syscalls as any app. If the debugger needs a privilege it cannot express as a normal syscall,
> > the boundary is fiction."
>
> **A page cannot be evidence for that sentence.** A page runs in the window agent beside the
> kernel's Worker, holds every window's frame already, and can be handed any structure the host
> chooses — so a page reading the process table proves nothing about what a *process* may reach.
> `xray` reads `/dev/trace` and `/proc` with `open`, `read` and `close`, which is what `cat` does,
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
> larger: `src/bin/taskmgr.mjs` is the `top` half (M15) and `src/bin/xray.mjs` is the `strace` half
> plus the lessons. The `/dev/trace` ring folded into M3 as §9 prescribed and has been there since.
>
> **Three of §3's figures were re-measured against the renderer rather than the ring**, and one of
> them corrects a claim this document implies. The ring affords tracing at 4 ns/record, as §3 says;
> what §3 does not say is that *reading* it is a 256-record window out of 524,288 — 0.049% — and
> that the reader's own calls land in the window it reads (measured: 93 of 130). `bench/m32-xray/`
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

Three categories, and each page states which it is:

| | |
| --- | --- |
| **Instrumented** | The view reads real kernel state. Nothing is modelled. |
| **Emulated** | The mechanism is real; a *timing* or a *device* is modelled. The model is declared on the page, and where possible it replays a measured distribution rather than an invented one. |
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
and good branch prediction. A real program with more instruction variety and more memory traffic
will be slower — plausibly 100–200 MIPS. Re-measure against the first real binary rather than
trusting this number for a workload it did not run.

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
I/O: the interrupt vectors through `mtvec`, saves `mepc`, runs a handler. Only the device is
synthetic. For DMA, implement one device twice — once copying through a data register, once writing
into a shared buffer — and the difference is real code with a real instruction count.

## 5. External devices

No WebSerial, no WebUSB — those require a dev board, so no visitor needs to own hardware.

Storage devices are providers behind one interface, declared as data rather than written as code:

```
{ id, url template, range strategy, max object, auth: 'none' }
```

Adding a provider is a row, not a driver.

**Measured 2026-11-12** — whether each host can actually serve a block device:

| Host | `Range` | CORS | |
| --- | --- | --- | --- |
| `raw.githubusercontent.com` | 206 + `Content-Range`, exact | yes | **works, free, no account** |
| `cdn.jsdelivr.net` | 206 + `Content-Range`, exact | yes | **works, free, CDN-backed** |
| `unpkg.com` | ignored it — 999 B for a 100 B request | yes | **unusable** |
| `storage.googleapis.com` | 206 + `Content-Range` | no ACAO on that public object | works with your own bucket + CORS |
| `s3.amazonaws.com` | 403 — the dataset I probed has moved | — | **inconclusive; my probe was wrong** |
| `ipfs.io` | empty response | — | **inconclusive**, likely rate-limited |

So the default external device is **free and account-less**. One owned bucket (R2, for zero egress)
supplies the latency distribution, the live comparison, and the hot-unplug demo.

A fixed 50 ms teaches the mechanism; a real bucket shows I/O latency as a distribution with a long
tail. So measure it, commit the distribution with its harness, and have the synthetic device replay
it — the model is then measured rather than invented.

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
skill and check ARCC. Three things to settle there — that public-read is scoped to exactly those
objects and nothing else shares the bucket, that CORS is restricted to the project's origins
rather than `*`, and that a budget alarm exists even with zero egress.

## 7. The page template

Every page, identical structure. Mockup: `../mockups/learning-mode.html`.

```
1  The principle      textbook-accurate, ~200 words, linked to the OSTEP chapter
                      and the Wikipedia section. OSTEP is linked, never copied.
2  Verdict            ● live  ◐ partial  ◑ inverted  ○ absent, plus one sentence of why,
                      and the honesty category from §2
3  Drill-down         the live view against the running system
                      — or, for ○, the essay on what is missing and what it costs
4  Try it             real commands, in a real shell
5  On real hardware   what Linux does differently, and why
6  The check          the assertion that fails if this page stops being true
```

Line 6 makes every page a CI check. A page claiming the journal reports its discarded tail runs
that scenario and asserts it, so a kernel change fails the build rather than leaving the lesson
quietly false.

## 8. Coverage

Full matrix in `../mockups/learning-mode.html` (Coverage matrix tab), indexed to Wikipedia's
[Operating system § Components](https://en.wikipedia.org/wiki/Operating_system#Components) and
drilled to [OSTEP](https://pages.cs.wisc.edu/~remzi/OSTEP/) chapter depth.

**22 live · 8 partial · 2 inverted · 3 absent — 35 pages.** Every component on the Wikipedia list
is live or partial; nothing on it is absent. The three absent pages are flash/SSD,
authentication and cryptography.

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

The milestones — D0 to D8, each with its proof and its negative control — are in `../MILESTONES.md`
under *Option D*. This file carries the rationale, the tracker carries the contract.

## 10. Sequencing

**Option D comes after the spine. It MUST NOT precede M0.** An emulator built before the syscall
channel is proven yields an excellent RISC-V machine and no operating system.

The 3 days that fold into M3 and M5 are the exception: for the first 30 days the views are the only
visible thing.

Within option D the order is risk-first:

| | | |
| --- | --- | --- |
| 1 | RV32I interpreter + one real binary | re-measure MIPS against a real workload, not the 5-instruction loop |
| 2 | Sv32 MMU | the single biggest coverage gain |
| 3 | Traps + timer + scheduler | unlocks preemption, which unlocks everything else |
| 4 | Device bus + providers | needs nothing above |
| 5 | Pages | last, because they assert against finished mechanisms |
