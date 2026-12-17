# Decisions

Every choice that shaped the project, what it rejected, and what settled it.

**Evidence column:** *measured* = a number from a harness in this project. *spec* = normative
specification text. *source* = read from someone else's code. *judgement* = a call made on the
reasoning given, with no measurement behind it.

---

## D1 · A new repository, not a refactor of webxp

**Decided:** new repo. **Rejected:** evolving webxp in place.

webxp's app contract is `mount(root)` — the app *is* its window — and its apps import
`../webxp/shared/fs/fs.mjs` directly. Both are load-bearing for all 42 apps, and "apps may not
import the kernel" is the thing being removed.

Carried across: `../webxp/shared/fs/vfs.mjs` (1,301 lines of inode logic), `../webxp/src/window.mjs`
(836), the terminal's parser (453), and the CDP harness. Not carried: the app contract, and the
assumption that file data is a JavaScript string.

*Evidence: source. See `../CONTEXT.md` §4.*

## D2 · The kernel is a dedicated Worker, never the main thread

**Decided:** kernel in a Worker. **Rejected:** kernel on the main thread.

`Atomics.wait` throws `TypeError` in a window agent — window agents are created with
`[[CanBlock]]` false — so the kernel must be the non-blocking side regardless. The deciding number
is latency under load: with the main thread 60% busy, **52 of 20,000 syscalls exceeded 10 ms**, max
400 ms during a deliberate 400 ms synchronous task. A worker kernel had **0 of 20,000 past
0.52 ms**. Window dragging, layout and raster all live on the main thread, so that is the normal
case.

*Evidence: measured + spec. Constraints 1–3.*

## D3 · Synchronous syscalls over a SharedArrayBuffer, not an async API

**Decided:** blocking. **Rejected:** async/promise-based syscalls.

The blocking channel measured **14.0 µs** mean against async `postMessage`'s **17.3 µs**. A
synchronous ABI also lets a process be written as straight-line code that calls `read()` and waits.

*Evidence: measured. Constraints 5–6.*

## D4 · Per-process bounce buffer, not the process heap mapped as the SAB

**Decided:** a separate per-process SAB carrying arguments, with offsets in the message.
**Rejected:** mapping the process's own memory as the shared buffer.

Browsix mapped the heap and it did not survive a WebAssembly target. Its replacement — a bounce
buffer — measured **0.2% average, 1.2% maximum** overhead on SPEC. The copy is noise; the
`postMessage` is the cost.

*Evidence: source + published measurement. Constraint 8.*

## D5 · `spawn` only. No `fork`

**Decided:** `posix_spawn`. **Rejected:** emulating fork.

Fork is **demonstrated working in Chrome 157**, twice: `sharrattj/dash` doing command substitution
and a subshell through real `__wasi_proc_fork` under `@wasmer/sdk` 0.19.1 (2–5 ms small heap, ~20 ms
at 32 MiB), and a from-scratch `wasm-opt --asyncify` build forking across a Worker boundary through
the `Atomics.wait` channel — child returned 0, parent the pid, locals restored, 10 ms at 16 MiB. So
"impossible" is the wrong word.

**Three grounds.** A JS process cannot be snapshotted at any price, and v1 runs JS. A stock
`wasm32-wasip1` binary cannot fork either — it needs wasix-libc, `wasm-opt --asyncify` and `shared`
memory, which contradicts Option B's "unmodified binaries" premise. And the cost is a whole-heap
memcpy that must run on the kernel worker's own thread (a `WebAssembly.Memory` buffer is neither
detachable nor cloneable): 16.6 ms at 64 MiB, 85.7 ms at 256 MiB, plus Asyncify's ~50% build-wide
tax.

**The casualty.** `( subshell )` costs almost nothing. The loss is concurrency between two
shell-internal commands in one pipeline, which deadlocks when the pipe buffer fills and which every
fork-free shell solves with a thread or a state-carrying re-exec. Budget a second shell worker.

*Evidence: measured + source + spec. Constraints 20 and 20a, `ABI.md` §3,
`research/gap-07-fork.md`.*

## D6 · First-party-only threat model for v1

**Decided:** all apps are written by the project author; isolation is for robustness and namespace
hygiene, not security. **Rejected:** a third-party app tier in v1.

A cross-origin iframe is in a different **agent cluster**, so the kernel's SharedArrayBuffer arrives
there as `messageerror`. Measured across seven iframe configurations. **Per-app-origin isolation and
a shared blocking syscall channel are mutually exclusive.** Secondary: per-origin costs 68–80 MiB
and ~80 ms cold start, 40× a Worker — n=1, and the conclusion does not depend on them.

Consequence: M6's realm lockdown is **hardening, not a security boundary**, and must be labelled
that way everywhere it appears.

*Evidence: measured + spec. Constraints 10–13, 41.*

## D7 · The window ABI is `win_*` calls, not a `/dev/wm` device file

**Decided:** `win_*`. **Rejected:** windows as a device file, which is how the minimal-kernel
candidate kept its syscall count at 34.

A window surface is a transferred `OffscreenCanvas`, and a file write cannot transfer a handle. The
cost: option A's ABI is **~40 calls, not 34**, once `poll`, `dup2`, a window surface and the data
objects are restored.

*Evidence: judgement, forced by spec on transferables. `PLAN.md` §5.*

## D8 · A window is a file descriptor

**Decided:** `win_create` returns an fd; `poll()` is the single wait primitive for every event
source. **Rejected:** a bare winid with its own `win_poll`.

A process has exactly one futex word, so it can be parked on exactly one thing. With a separate
per-window poll, a process with two windows cannot wait on both, and a process with one window plus
a pipe cannot wait on either without ignoring the other.

*Evidence: judgement, forced by the one-futex-word design. Constraint 42.*

## D9 · POSIX metadata in RAM, journalled; file data flat in OPFS by inode

**Decided:** authoritative in-memory inode table, persisted as alternating OPFS superblock
snapshots plus an append-only journal, with blobs in a flat directory named by inode number.
**Rejected:** an IndexedDB side index; a sidecar metadata file per inode.

OPFS has no mode bits, no uid/gid, no symlinks, and no settable mtime, so metadata has to live
elsewhere. In RAM it costs nothing to read: `stat` 27 ns, path walk 370 ns, boot 7.2 ms at 10k
inodes — so the store choice does not affect syscall latency.

Flat is forced: Chrome 157 has no `FileSystemDirectoryHandle.move()` and Safari 27.2 rejects the
one-argument rename, so the only portable primitive is `fileHandle.move(dirHandle, name)`. It is
also how ext4, APFS and ZFS work: rename becomes a metadata edit, renaming a directory of 10,000
files is O(1), hard links are expressible, and open-but-deleted files work.

**Known ceiling:** the whole table loads at boot, so this does not support paging metadata lazily
and needs rework past ~100k files.

*Evidence: measured + spec. Constraints 25–27, `../CONTEXT.md` §1.*

## D10 · Buffered writes; `fsync` is a separate call

**Decided:** write-behind, flushing on `fsync`, on snapshot, and when idle. **Rejected:** flush per
mutation.

`flush()` is 260 µs against a 5 µs 4 KiB write. Flushing per write makes the filesystem 50× slower.

Write ordering is **blob → flush → journal record → flush → apply in memory**: data before
metadata, because an orphaned blob is collectable garbage while a metadata record pointing at
absent data is corruption.

*Evidence: measured + spec. Constraint 23.*

## D11 · A bad filesystem image mounts read-only and reports. It never reseeds

**Decided:** refuse to proceed. **Rejected:** webxp's behaviour, which writes a fresh image.

Reseeding is silent data destruction presented as success: one bad byte in the superblock, 10,000
intact files, and the boot path overwrites the evidence and comes up clean.

Journal replay stops at the first bad CRC or torn length prefix and **reports the discarded tail**.
This is standard write-ahead-log recovery — Postgres, SQLite, Kafka and ext4's jbd2 all do it.

*Evidence: judgement, with precedent. Constraint 28.*

## D12 · A credential is an argument on every path call, not instance state

**Decided:** `{uid, gid, caps}` passed per call, read only from the process table and never from
process-controlled memory. **Rejected:** webxp's single global uid/gid.

Mode bits mean nothing without a caller identity. It touches nearly every method in `vfs.mjs` —
which is why the port is 4 days and not 1.

*Evidence: judgement. Constraint 29.*

## D13 · Frame-only glass, DOM `backdrop-filter`, not a canvas compositor

**Decided:** glass on the caption and border ring, opaque client area, via CSS. **Rejected:** a
Canvas/WebGL compositor rendering the true additive composite (option C).

Frame-only is *more* faithful: Windows 7's own rule allows glass only in "small regions touching the
window frame without text". It is also ~11× cheaper against a measured budget of 58–63 M blurred
device px per frame. (D35 narrows that factor to the ring geometry: 10.33× measured.)

The compositor would buy live thumbnails and genuine Aero Peek — the authentic highlight is a bitmap
anchored to the *monitor*, parallaxed at 0.1 — but it discards all of webxp's window code, and its
central assumption (that the Aero composite is reachable from CSS via a referenced SVG
`feColorMatrix`) is **the least verified claim in the research set**.

*Evidence: measured + source. Constraints 34–36, 49; `PLAN.md` §6.*

## D14 · `COEP: require-corp`, and no third-party iframes, ever

**Decided:** `require-corp`. **Rejected:** `credentialless`, which is Chrome 96 / Firefox 119 /
Safari never.

Consequences accepted deliberately: every font, icon and asset self-hosted; every remote image
carries `crossorigin="anonymous"`; GitHub Pages and bare S3 cannot host this.

**What this does not cost, measured:** data and tile services work fine. `bench/coep-tiles/` loads
OpenFreeMap vector tiles plus OSM, OpenTopoMap and Esri raster tiles under full isolation with zero
blocked requests, because `require-corp` accepts a resource fetched in CORS mode and they all send
`Access-Control-Allow-Origin: *`.

An in-OS web browser remains impossible — mostly because of the embedded sites' own
`X-Frame-Options`.

*Evidence: measured + documented. Constraints 30–33, `bench/coep-tiles/README.md`.*

## D15 · The real-Linux guest is an app, not part of the OS

**Decided:** demote it. **Rejected:** a v86 Linux guest as a load-bearing process with a shared 9P
filesystem (designed in full at `designs/hybrid-guest.md`, 133 days).

A full-system emulator is a black box behind a serial cable: the host cannot see guest processes or
route a window to a guest pid. Running real Linux does not buy a kernel boundary; writing the
syscall channel does.

The design also had two concrete protocol defects — Linux 2.6.34, the kernel in the measured v86
image, has **no 9P2000.L operations at all**, so the whole `.L` server was a dialect the guest
cannot speak; and `Tflush` was absent though virtio-9p sends it on every interrupted request, so
Ctrl-C wedges the guest. A newer image fixes the first.

As an app it costs weeks rather than months, because it needs no protocol work at all.

*Evidence: source + judgement. `PLAN.md` §7.*

## D16 · Risk order, not visibility order — with one exception

**Decided:** the riskiest assumption is tested first. M0 is one day and precedes everything.
**Exception:** M4a puts a real window on screen at day ~22.

The visibility argument for the exception does not survive the release record: **SkyOS** had the
most visible cadence in this family — numbered builds to 6947, a paying beta from 2003, compositing
demos in 2006 — and stopped in 2009, while **Haiku** went five years and eleven months with no
release at all and still ships. That reading is `inferred`, n=4, and no source was found that tests
it. The better-evidenced ground is the **AtheOS** record, whose author's farewell names tiredness, a
theory course, flying lessons, a plane and a dead PC. So the claim is narrower: **a solo author's
motivation is a load-bearing component with no redundancy.**
`research/09-hobbyist-os-actions.md`, D16.

M4a's window is special-cased rather than an ABI, and M7 deletes the special case. That has to be
said in the code or it becomes the architecture by accident.

*Evidence: judgement. `PLAN.md` §8.*

---

## D17 · File data is copy-on-write, not metadata-only durability

**Rejected: declaring the durability guarantee metadata-only.** That is what the journal plus
alternating superblocks already give for free. It is also ext4's `data=writeback`, which is not
ext4's default precisely because it leaves **intact metadata pointing at torn data**.

**Chosen: copy-on-write the blob.** An overwrite stages a new generation, writes it, flushes it,
and only then swings the inode's reference in the journal. This is cheap here in a way it is not in
a real filesystem: a blob is named `<ino>.<gen>`, so the swing is a reference change rather than a
copy, and freeing the old generation is removing one directory entry. The choice had to be made at
M2 because discovering it after a user has files is the bad outcome.

**One exception, and it is load-bearing.** A write entirely at or beyond the committed size appends
in place, because the committed size does not name those bytes and a torn append can therefore only
damage bytes nobody committed. Without it a sequential appender copies its whole file on every
`fsync`, which is quadratic; with it, 10,000 files cost 0 copy-ups.

**The exception's test must read the inode's *current* committed size.** Written first against a
per-description snapshot, it let a second fd overwrite committed data in place: fd1 appends past the
size and fsyncs, publishing a larger one, and fd2 still believes the size it saw at open, so its
write below the new size looks like an append. Found by attacking the built code with two real file
descriptions — not by review, and not by a mutation.

*Evidence: measurement and precedent. `docs/CONSTRAINTS.md` 60, `research/09-hobbyist-os-actions.md`
§5 (Phantom's three blocks per page, ext4's defaults), and the two-fd attack recorded in
`MILESTONES.md` §M2.*

---

## D18 · A generated filesystem is read-only, and there is one adapter for all of them

**Decided:** `/proc` and `/dev` are each a pair of pure functions — `lookup(rel)` and `list(rel)` —
behind one `SynthFS` adapter that renders every read method and refuses every mutation with one
configured errno. **Rejected:** a procfs and a devfs each implementing the VFS surface; a writable
`/proc`.

Fourteen methods implemented twice is fourteen chances for one of them to answer when the other
refuses: a `chmod` on `/proc/<pid>/status` that returns 0 and forgets, so a caller believes a
permission it does not have. One refusal site means one answer.

Adding a generated FILE is then a row in a table, and adding a generated FILESYSTEM is two
functions. `/usr` is the third user of the same adapter with a different content source.

**Known ceiling:** a `SynthFS` holds its whole content in memory per read, and `/usr` holds its
whole volume. That is the wrong trade for a large read-only volume, which wants the lazy ranged read
`providers.mjs` already implements. Constraint 78.

*Evidence: judgement, with one measurement. Constraints 74, 77–79.*

## D19 · A volatile generated file publishes no size

**Decided:** `stat` on a file whose content is computed per read reports size 0; `fstat` on an open
description reports the snapshot's exact length. **Rejected:** publishing a size from `stat`;
caching the content so the two agree.

Measured: `stat` on `/proc/<pid>/status` reported 147 bytes and the following `read` returned 145.
The file carries the process's syscall counters, so reading it advances them — any size this call
published would be stale before the caller used it. Linux's `/proc` reports 0 for the same reason.

Caching to make them agree is worse: it is what M3's first negative control breaks, because a cached
`/proc` keeps a killed process visible.

`fstat` CAN answer exactly, because `open` snapshotted the bytes and that length is stable for the
life of the fd — which is also why a process reading `/proc/<pid>/status` in two `read()` calls sees
one coherent process rather than half of each.

*Evidence: measured. Constraint 74.*

## D20 · A `poll` timeout rescans, and the wake control widens to match

**Decided:** a parked `poll` rescans its set before answering a timeout, and `--negative
no-poll-wake` removes re-evaluation in BOTH places — the wake hooked on `reply` and the timeout's
rescan. **Rejected:** keeping the timeout's stale publish so the control stays narrow; asserting
the wake's LATENCY instead.

A timeout republished the revents its last scan produced. Those are all zero by construction — a
scan finding anything ready answers instead of parking — so a readiness that arrived without a
`reply` was reported as "nothing became ready". Teardown's fd sweep was exactly that case
(constraint 115).

Rescanning fixes it and costs the control its subject: measured, `--negative no-poll-wake` went
from 3 red to **0 red in 9.30 s** — the poll was answered correctly, five seconds late, by the
timeout. A control that breaks nothing a check can see is not a control, and the harness refused
it rather than reporting green.

Asserting latency is worse: a timing assertion in a suite that has none, and it would flake on the
machine that runs it.

*Evidence: measured. Constraints 115, 116.*

## D21 · A program fetch is bounded and retried once; the m4b flake is exposure, not a defect

**Decided:** `programImage` fetches under a 5 s `AbortController` deadline and retries once.
**Rejected:** leaving it unbounded; racing a timer against the fetch; dropping `cache: "no-store"`
so Chrome's HTTP cache would serve twelve of thirteen loads.

`spawn` cannot answer until the program is loaded, so an unbounded fetch makes process creation
hang rather than fail: the caller waits on a reply that never comes, with no errno and nothing in
the trace.

**M5 narrowed what this covers.** `SYS_spawn` no longer fetches — `src/kernel/exec.mjs` resolves a
program through the mount table and reads the bytes from the mount (D22, constraint 123) — so a
process can no longer hang this way. What `programImage` still serves is the page's own `t:
"spawn"`, the supervisor path every bench page boots through, and that is where the stall was
measured.

Measured: `bench/kernel-churn/probe.py` boots kernels and does nothing else — **0 stalls in 360
boots idle, 3 in 540 under threefold contention — 0.56% per boot**, two of the three on exactly this
await. At 0.56% per boot a page booting thirteen kernels fails about 1 run in 14, and `www/m4b.html`
was failing at 1 in 12.

A racing timer is worse: the losing fetch stays outstanding, so the connection the stall is about is
still held. Dropping `no-store` would have removed twelve of the thirteen round trips and most of
the exposure, and a cached program is exactly the stale copy the harness forbids.

**The flake is not a defect in what m4b tests.** It is the only check that boots one kernel per
proof, so it meets the per-boot risk thirteen times; the stall is in the page-to-kernel bootstrap,
before any behaviour under test, and it fails closed — BROKEN, never a pass. The
fresh-kernel-per-proof design stays: a zombie sits in a ~2.2 s quarantine and sharing one kernel
would make each proof depend on how fast the last one finished.

*Evidence: measured. Constraints 123, 124.*

## D22 — a program is loaded from the filesystem, and the page's loader stays

**M5.** `SYS_spawn` resolves its path through the mount table and reads the bytes from the mount;
the page's own `t: "spawn"` keeps fetching a URL.

**Rejected: one loader for both**, which is what existed. It made a process-supplied string a
request origin — `new URL("https://elsewhere/x.mjs", base)` ignores the base — so any process could
have the kernel fetch from the browser's network position and evaluate the reply as a program.
`src/kernel/providers.mjs` is written around the opposite rule for storage, and `SYS_spawn` was the
hole in it.

**Rejected: making the page use the filesystem too.** The page would then have to write every bench
program into a mount before it could run one, which means a filesystem before a kernel. The
distinction kept is PRIVILEGE: the page is the supervisor, outside the process boundary, already
holding the kernel's whole surface. Two functions rather than one with a flag.

**What it costs.** A program's only linkable import is an absolute specifier, because a Blob image
has no base for a relative one (constraint 125). Program text on the durable volume is read into
one kernel-owned SAB under a lock (constraint 126). A program may not exceed 1 MiB.

*Evidence: measured — the hole was reproduced from an unprivileged process over six spellings,
and `www/m5.html`'s `no_url` section is that reproduction. Constraints 123, 125, 126, 127.*

## D23 — `cd` is a syscall; `getcwd` is `/proc`

**M5.** `SYS_chdir` is 47. There is no `getcwd`.

**Rejected: a `getcwd` call beside it**, which would be a second renderer of a fact
`/proc/<pid>/cwd` already publishes. `src/bin/sh.mjs` reads its own directory out of `/proc` after
every `cd`, so the shell cannot disagree with the kernel about where it is.

**Rejected: a shell-local cwd with no syscall.** Every path call resolves against `p.cwd` in the
kernel, so a shell that tracked its own directory would have had to rewrite every relative path
before passing it — and `spawn`'s children would have inherited the wrong one.

*Evidence: judgement, against a measured absence — `slot.cwd` had existed since M2 with nothing
able to move it. Constraint 128.*

## D24 — the two-EINTR delivery rule was left alone

**M5.** A signal interrupts the call in flight and leaves its SIGPEND bit set, so the next call is
interrupted too. The shell retries past it; the kernel was not changed.

**Rejected: clearing the bit when the kernel interrupts an in-flight call**, the correct fix by
POSIX — for a parked process the interruption is the delivery, and POSIX delivers once.
Rejected on cost: it moves a delivery rule that 332 existing expectations rest on, and
`drainSignals`'s `onsignal(bits)` hook would stop seeing a signal that reached a parked process,
which is M1's own mechanism.

**What that leaves.** A documented ABI property a program must tolerate: any call made immediately
after a signal may answer -EINTR. The retry is bounded at one because the entry check clears the
bits it reports. A milestone that changes the kernel instead owes M1's and M4b's signal proofs a
re-run.

*Evidence: measured — Ctrl-C at a prompt printed no new prompt while the shell was alive and still
read the next line. Constraint 131.*

## D25 — the window is a file description, and `/dev/console` is the special case

**M4a.** A terminal process waits on its window and its pty master in one `poll`, because the
window is an `F_WIN` file description with a row in the ops table and a row in `pollOne`. The
special case is narrow: there is exactly one console, the kernel creates it when the page attaches a
window, and `open("/dev/console")` is its only producer.

**Rejected, three alternatives.**

- **The page relays keystrokes straight into the pty master through the kernel's message port.**
  It makes the kernel the terminal emulator, and leaves `poll` with nothing to wait on, so
  `docs/designs/REVIEW-FINDINGS.md` finding 1 would be re-opened by the next windowed program.
- **`win_create` now, returning an fd and an `OffscreenCanvas`.** That is M7 and M8, and M4a's
  budget is two days.
- **A `winid` with `win_poll`, as `docs/designs/fidelity-first.md` originally specified.** Refused
  by finding 1: a process has one futex word, so a window that is not an fd needs a busy-poll loop
  to be serviced alongside a pty. Constraint 42 settled it.

**What it costs.** One errno pair to keep straight (ENXIO for a name with no device, EHOSTGONE for
a window that was destroyed, constraint 159) and one explicit `pollWake` the console must perform
itself, because a keystroke arrives by `postMessage` and passes through no reply (constraint 160).

*Evidence: measured — with the shell idle and nothing flowing, the relay's park state reads
`inflight: "poll"` holding kind 5 and kind 8. `scripts/check.py --only m4a`.*

## D26 — the not-responding detector measures uncollected input, not syscall silence

**M4a**, deferred from M1 for want of a UI to hook.

**Rejected: "has this process made a syscall recently"**, which is wrong in both directions: a
process in `sleep 60` is silent and healthy, and a process spinning in a syscall loop with a full
input queue is busy and unresponsive. What is measured instead is the age of the oldest keystroke
nobody has taken — the only condition this device can observe without asking the process anything.

**Rejected: a timer of its own.** It rides the kernel's existing heartbeat, O(1) and edge-triggered:
a message per window per tick is the fan-out constraint 18 forbids.

**What it leaves open.** A process wedged with NO input waiting is not detected: nothing is being
ignored, so there is nothing to report. M7 can afford a per-window event queue whose age is the same
measurement over a wider set of inputs.

*Evidence: measured — caption at 1,020 ms, End Process at 4,006 ms after the first transition,
cleared 26 ms after a relay drained the queue. Constraint 163.*

## D27 — the process realm's policy goes on the worker script, and M6 ships no document policy

Constraint 139 named the place: "a Content-Security-Policy on the document". Two candidate
deliveries were measured before anything was written (`bench/m6-realm/csp-probe.py`, four modes, one
page load each).

**Chosen: the policy is sent for every response under `src/libos/`.** A prefix rather than the one
filename, because that directory is the process realm in file form and the worker's entry path is
`src/kernel/kernel.mjs`'s `RUNTIME_URL` — a server naming the file would be a second copy of a
constant the kernel owns.

**Rejected: a policy on the document.** It does nothing. A document policy left a dedicated module
worker's loader completely unbounded — the `document` mode is behaviour-identical to `none`, with
zero violation events — so the computed `data:` import, the off-origin import and `eval` all still
worked. Constraint 187 carries the table and 188 records the correction to 139.

**Rejected: shipping a document policy anyway, for the page's own sake.** `www/m4a.html` holds the
kernel's own `MessagePort` and is the supervisor every bench boots through; every page carries
inline script; and `scripts/check.py` byte-compares served bytes against disk, so a nonce cannot be
injected and the policy would have to carry `'unsafe-inline'`. Page hardening is a separate change
with its own control. Constraint 200.

*Evidence: measured. Four deliveries against a stand-in module worker with its own second origin,
Chrome 157.0.8103.52. The off-origin row needs a cooperating origin — a module script is fetched
in CORS mode — so the probe starts a second loopback server sending
`Access-Control-Allow-Origin: *`; without it the row would read "refused" for a reason the policy
had nothing to do with.*

## D28 — `blob:` stays allowed and `URL.createObjectURL` is deleted instead

A program image is a blob URL (`src/kernel/exec.mjs`), so `script-src` must permit the scheme or no
program runs at all. With the scheme permitted, a process that can mint a blob URL can evaluate
text no linker ever saw — measured, `import("blob:…")` succeeds under every policy delivery.

**Chosen: delete `URL.createObjectURL` from the process realm**, and `revokeObjectURL` with it, so
the realm cannot produce the one scheme the policy has to trust. Constraint 190.

**Rejected: a nonce or hash on the program image.** CSP hashes cover inline script, not a module
fetched from a blob URL, and a nonce cannot be attached to a URL the kernel mints at run time.

**Rejected: evaluating the program some other way than `import(blob:)`.** `importScripts` is not
available in a module worker, and `eval` is refused by the same policy (191).

*Evidence: measured. `bench/m6-realm/csp-probe.py` rows `import blob` (reached under all four
deliveries) and `insideBlob` (a program's own computed imports, refused under the worker
delivery).*

## D29 — the lockdown fails closed, and is verified against a double rather than a browser

`lockdown()` throws when a binding it was asked to remove survives, and the caller evaluates
program text on the next line. The alternative — report it and continue — is worse than no lockdown
at all: the check would be green and the realm would still reach the kernel's volume.

**The branch has no caller in a browser.** Every target on Chrome 157 is configurable, so nothing a
page can do makes a deletion fail. That makes it unverified, so `lockdown(scope)` takes the global
as an argument and `bench/m6-realm/probe.mjs` reaches the refusal with a non-configurable double
under Node. `bench/m6-realm/controls.py` then proves the probe is coupled to its subject with three
mutations.

**Rejected: trusting `delete`'s return value.** `delete obj[name]` returns true when there was no
own property to remove, which is the case for every binding here — `fetch` lives on
`WorkerGlobalScope.prototype`. The shallow version reports success and removes nothing; it is the
`shallow` mutation, and it exists because it is the obvious way to write this.

*Evidence: measured. 25 host checks, three mutations each moving exactly its declared set.
Constraints 196 and 41.*

## D30 — a window is destroyed by its last fd, and an owner may be in another process

**Decided at M7.** Three questions, answered together.

**Who destroys a window?** The last description on it, through `close(2)`. A window that outlived
its fds would leave a frame on screen with nothing behind it, which is constraint 179's defect
reached by omission. `win_destroy` exists only to make the CASCADE reportable.

**What does `win_destroy` return?** The LIST of winids it destroyed, oldest ancestor first.
Destroying a parent destroys its children, so one call closes several windows, and a caller told
only "ok" keeps fds for windows the kernel has forgotten. SerenityOS's `destroy_window` returns the
same list. The rejected answer leaves the caller to infer it from the owner chain, which requires it
to model the kernel's table — and the chain may include windows it does not own.

**May an owner be in another process?** Yes. A picker broker parents its dialog onto the requesting
app's window. The authority is real: destroying your window may destroy a window belonging to
another process. It is accepted by the child when it names a parent, it travels in one direction
only — a child's destruction never reaches its parent — and the child is told on its own fd, through
the one `WEV_DESTROYED` record a destroyed window keeps.

**What was not decided here.** Whether a close can be refused. `WEV_CLOSE` is delivered and the
frame still goes; M9 owns the refusal. Said in `src/bin/term.mjs` where a reader meets it.

*Evidence: judgement, with two references. SerenityOS's returned id list and Haiku's owner chain
are in `docs/research/09-hobbyist-os-actions.md` §4. Constraints 213 and 216; the cascade's two
directions are `bench/m7-win/probe.mjs`'s own section and `--negative no-cascade` is the browser's.*

**D25 is now spent.** It recorded `/dev/console` as a special case with an expiry, and M7 is the
expiry: the device, the chardev mechanism under it and the ENXIO it answered are all deleted
(constraint 211).

## D31 — the window surface is kernel-owned, and a process draws by sending commands

**Decided at M8, on a measurement taken first.** The choice had to be made before M12's blur
governor, because the governor cannot account what it did not allocate. The two mature systems chose
opposite sides: Haiku's server allocates the bitmap and maps it to the client, SerenityOS has the
client allocate and hand over an fd.

**What was measured.** `bench/m8-surface/probe.py`, against a worker shaped like a process: a
transferred canvas does not arrive while the worker spins, and does not arrive while it is parked
in `Atomics.wait` — it arrives only after the worker awaits a macrotask, 594 ms after it was
posted, which is exactly the length of the park it sat through. Constraint 219 has the table.

**What that rules out.** A surface cannot be the reply to the syscall that asked for it: the
process is parked in that call, and parked is precisely when a transfer cannot land. It could be
made to work with an `await` after `win_surface` and a libos that correlates a port message with a
syscall reply — but then every drawing program is async by obligation, and a releasable resource
lives in a process worker (constraint 15).

**What was chosen.** The kernel owns the surface. A process draws by writing a display list into
the byte region it already has and calling `win_draw`, one syscall per batch. The page holds the
canvas and replays the batch.

- **Accounting and revocation come free**: the kernel knows every surface's size because it
  allocated it, so M12's admission controller has something to admit against and constraint 17's cap
  has something to count.
- **A process still holds only integers** (constraint 15).
- **The cost is the vocabulary.** M8 ships four ops — clear, fill, stroke and line. A program cannot
  reach for an arbitrary Canvas2D call.
- **The rejected alternative is not gone**, and is worth re-reading before M12: a transferred canvas
  is strictly faster for a program drawing thousands of operations per frame, because the ops never
  cross an agent boundary. A workload like that wants a second mechanism, declared as such.

*Evidence: measured. `bench/m8-surface/probe.py`, Chrome 157. Constraint 219, and the correction it
makes to `CLAUDE.md` and `PLAN.md` §5.*

## D32 — the kernel owns the z-order, and a close is advisory

**Decided at M9.** Modality is a rule about which window may be on top and which may receive input.
Both are the page's natural business — it has the DOM — and neither can be left there: a page asked
to raise a window above the modal that blocks it has no way to know better, and would. So the kernel
keeps the stack, `win_raise` is a syscall, and the page renders an order it is handed.

**What that costs.** A click makes a round trip before anything moves. M0 measured a round trip at
~100 µs against a 500 µs accept bar, so the cost is invisible beside the frame it lands in.

**What it buys.** The whole order is posted on every change rather than a "raise this one"
instruction, so the two sides cannot drift. A check reads the kernel's order and the DOM's `z-index`
and compares them, which is how an inert frame is told from a working one (constraint 40).

**The close is advisory.** The X button posts an event and does nothing else. The rejected answer is
the one every browser gives — the frame goes and the program is told afterwards — which is exactly
the defect constraint 44 names: unsaved work discarded silently. The cost is a window a program can
refuse to close for ever, and that is already paid for by M7's not-responding detector: an ignored
close request is an uncollected event, so the caption greys and End Process appears.

**What was not decided here.** Who may raise another process's window. The page asks on a user's
click, and a process may raise its own; a management interface that could raise anybody's is the
second, separately-gated interface `CLAUDE.md` describes for the taskbar, and M14 owns it.

*Evidence: judgement, with one reference and one measurement. SerenityOS's server owns the stack
and computes the blocker by walking the owner chain
(`docs/research/08-hobbyist-os-survey.md`); the round-trip figure is M0's constraint 51.
Constraints 226–228.*

## D33 — the clipboard's untyped calls are deleted, and a data object is a file description

**Decided at M10.** `docs/ABI.md`'s host group carried `clipboard_read` / `clipboard_write` →
bytes / 0 with no format argument, inherited from `docs/research/gap-03.md`. The review that asked
for drag-and-drop named that as the real defect: a receiver is "structurally unable to distinguish a
pasted PNG from pasted UTF-8". **Rejected:** keeping the untyped pair beside a typed one, which
would have left two ways to put bytes on the clipboard and one of them wrong. The pair is deleted.

**The clipboard and a drag are one object published to two destinations.** That is why there are
five calls and not eight: `offer(fd, where, …)` and `open(where, …)` differ by an argument. The
rejected shape is `clipboard_write(did)` plus `drag_begin(winid, did, effects)` — the review's own
sketch — which is two spellings of "publish this".

**A data object is an FD, which is the decision that carries the lifetimes.** The payload must
outlive its creator in both gestures: a clipboard whose bytes lived in the copying process is empty
the moment that process exits, and a drag must survive its source dying mid-gesture. **Rejected:** a
bare `did` integer with a per-process table beside the fd table, which is a second fd table with its
own teardown path to get wrong. With `F_DATA`, `close(2)`, `dup`, spawn inheritance and reap
teardown already release it, and a process still holds only integers (constraint 15). The cost is
that `read(2)` and `write(2)` on the fd have to be refused with -EINVAL.

**What was not decided here.** A registerable format table. The review asked for one; the offer is
a bitmask in a single register because a drop target must decide whether it can accept DURING the
gesture, before any bytes exist, and a registry needs a call to enumerate that nothing yet has a use
for. Four formats, closed, dense from 1.

*Evidence: judgement, over two sources. `docs/designs/REVIEW-FINDINGS.md` §2 for the defect, and
Windows' own shell clipboard for the shape — a data object with a format tag, and CF_HDROP as a
NUL-separated path list (https://learn.microsoft.com/en-us/windows/win32/shell/clipboard).
Constraints 240–242, 246, 247.*

## D34 — a drag has no `DRAG_OVER`, and the kernel owns the session

**Decided at M10, on arithmetic rather than taste.** Every drag-and-drop API this one borrows from
streams a position event while the pointer moves. A drag is a pointer with a button down, so an
event per motion sample arrives at full rate — and `WIN_EVENT_CAP` is 256 records, about a second of
moves (constraint 223). `push` drops the NEWEST event, so **the record discarded would be the drop
itself**. **Rejected:** a coalescing queue per window, which is a second queue discipline for one
event type; and a lower-rate OVER, which is a sample rate nobody can name a correct value for.
Enter, leave and drop are edges — at most three per target per gesture.

**The session is the kernel's, and the page reports only where the pointer is.** The page has the
DOM, so it is the only side that can hit-test a pointer against a frame; the kernel has the window
table, so it is the only side that knows a window is blocked, what the payload is and who may
receive it. **Rejected:** letting the page name the target outright, which is M9's mistake in a new
place. So `drag-at` and `drag-drop` are reports, the kernel resolves them, and `win-drag-target`
carries the answer back for the page to render.

**A drag needs a button the kernel saw go down.** There is one pointer and therefore one session, so
an ungated one is expensive: a program that could begin a drag unprompted would hold the session
until a pointerup that is never coming and refuse every other drag with -EBUSY until then. The gate
asks the kernel's own record of the pointer rather than trusting an argument, and the session is
bounded by IDLE time rather than by its own age (constraint 239's correction).

*Evidence: measured for the queue (constraint 223's 256 records against a pointer's sample rate),
judgement for the division, and one source: SerenityOS's server owns the equivalent state
(`docs/research/08-hobbyist-os-survey.md`). Constraints 243, 244.*

## D35 — the glass frame is four separately filtered strips, not one node with an opaque child

**Decided:** the caption and the three edges are four elements, each carrying its own
`backdrop-filter`. **Rejected:** one glass node at full window size with an opaque client area
painted over its middle.

The rejected form is what "frame-only glass" reads as in a stylesheet, and it is not frame-only in
the unit that costs. `backdrop-filter` filters the element's **border box**, so an opaque child
hides the blur and saves none of it. Measured at 640×440 before the skin was written
(`bench/m11-glass/probe.py`):

| geometry | filtered CSS px² | nodes | windows to the ~58 M wall |
| --- | --- | --- | --- |
| one box node | 281,600 | 1 | 51 |
| four strips | 27,260 | 4 | 531 |

The box figure reproduces gap-04's own measured "~51 windows of 640×440" exactly, which is what
licenses the ring figure: one accounting applied to two geometries, with the known case as its
control.

**This corrects D13's headline number.** D13's "~11× cheaper" is true of the ring (10.33× measured)
and false of the box, and D13 never said which geometry it meant. Constraint 49's requirement that a
governor account the border box is satisfiable *only* in the ring geometry.

**What it costs, and what is unmeasured.** Four offscreen buffers and four filter passes per window
instead of one. gap-04 measured *area* as the predictor and layer count as free up to 60 layers;
four strips at 52 windows is 208 layers, past anything measured. M12's gate must look at this
first, because the governor's own arithmetic is a sum over `ringArea` and a per-layer cost it does
not model would be invisible to it.

*Evidence: measured. Constraints 49, 255; `designs/REVIEW-FINDINGS.md` §3; `MILESTONES.md` M11.*

## D36 — a glass check asserts that the transition is spread, not that it is monotonic

**Decided:** the pixel proof asserts *concentration* — the share of a luminance transition falling
between one adjacent pair of samples — plus a span floor. **Rejected:** `PLAN.md` §5's "assert a
monotonic gradient", and its `backdrop-filter: none` negative control. Both were rejected on
measurement, and both would have produced a check that could not fail.

**A hard step is monotonic.** The bare seam, a `blur(0px)` control, a `backdrop-filter: none`
control and a severed blur chain all report a monotonic rise — so every one of the proof's own
negative controls satisfies it. Concentration separates them cleanly: 0.078 for real glass against
1.000 for the bare step, with the threshold at 0.35 and a factor of four of margin either side.

**`backdrop-filter: none` is the weaker control.** Removing the property also removes the isolated
group the `plus-lighter` layers blend into, so it moves the pixel for a reason unrelated to blurring
(`designs/REVIEW-FINDINGS.md` §8 measured (31,46,71)), and it cannot preserve the active/inactive
brightness remap because the remap is a term in the filter. `blur(0px)` cuts only the standard
deviation and moves **one** expectation where `none` moves seven. Both are registered.

**The span floor is not redundant with the spread test**, which only running the controls revealed.
Over a flat desktop the spread assertion HELD, because the viewport-anchored specular highlight is a
`background-attachment: fixed` gradient and supplies a ramp of its own across any band sampled
through it. The span is what couples the check to the seam. `--prove-failure` could not have found
that: an assertion over a constant still inverts and still fires.

*Evidence: measured. Constraints 50, 256, 257, 259; `MILESTONES.md` M11.*

## D37 — the chrome metrics are ABI, because the kernel accounts the border box

**Decided:** `WIN_CAP_H`, `WIN_INSET` and `blurRingArea` live in `src/abi.mjs`, imported by the
kernel's governor and by `src/wm/aero.mjs`'s stylesheet. **Rejected:** keeping them in the skin and
having the page report each window's blur cost to the kernel.

Constraint 49 requires the governor to account each glass element's **border box**, and the governor
has to be the kernel's: only the kernel owns the z-order it degrades by (constraint 226) and only
the kernel sees every area-changing call. But the ring's geometry is the skin's. So the area
function became a fact both sides must agree on.

**What the rejected option would have cost.** The page reporting a cost per window is the same shape
as the terminal cell count in `win-geom`. It fails on *admission*: the governor must decide before
the frame is shown, and a cost that arrives with the page's geometry report arrives after. The
kernel would be admitting on last frame's numbers.

**The consequence:** the kernel now knows a caption is 29 px tall. It draws nothing — `aero.mjs`
does, and imports these — but **a second skin with different chrome is a change to the ABI rather
than to a stylesheet.**

*Evidence: judgement, forced by a measurement. Constraints 49, 255, 264; `MILESTONES.md` M12.*

## D38 — M12's frame-rate gate is recorded as unmeasurable, not answered

**Decided:** the suite gates on the accounting, the degrade order, both hysteresis edges, and
whether the blur actually left the pixels. **Rejected:** `PLAN.md` §5's "assert that frame rate
holds ≥ 110 fps".

It cannot be measured in this environment. Headless pins to 60.0 fps on SwiftShader with
`--disable-gpu`, against the 120 Hz gap-04 measured; a headed window driven through CDP is throttled
to 8.9 fps because Chrome will not paint a window it believes occluded, and `Page.bringToFront`
hangs on a window nothing can focus.

So `bench/m12-governor/probe.py` exists, takes the measurement when a human runs it `--headed`, and
**refuses to draw a conclusion otherwise** — every row carries its engine and the verdict says "no
row here is a number about Aero" unless it ran headed. That it measures the right thing at all is
shown by its 20 ms main-thread stall control reading 49.2 fps against gap-04's 49.3.

**What this gives up:** the one assertion that would have caught a governor whose thresholds are
wrong for the machine it is running on. The budget is one machine's — 45 M off / 36 M on from a
58–63 M wall on one 120 Hz panel at dpr 2 — and nothing adapts it. Recorded in `MILESTONES.md` M12
under what is not done.

*Evidence: measured. Constraints 36, 267; `PLAN.md` §5.*

## D39 — the shell is page-side chrome, and its contents are a process's published rows

**Decided:** the taskbar, the start menu, a jump list and the desktop's icons are rendered by the
page, and what they show comes from a process through `win_items`. **Rejected:** a taskbar process
holding a second, separately gated management endpoint, which is what
`docs/research/09-hobbyist-os-actions.md` §4 recommends and what SerenityOS does.

**Why the endpoint is not needed here.** A taskbar needs cross-process window enumeration no
ordinary client may have — that is the research's point, and it stands. But in this architecture the
page ALREADY holds every window's frame: `win-create` built it, `win-stack` ordered it, `win-title`
named it. A taskbar rendered by the page reads facts the page was already told, so there is nothing
to gate. A taskbar as a process would need the endpoint, and if one is ever written that is the
design to follow.

**And a process could not draw one.** The display list has `DL_CLEAR`, `DL_FILL_RECT`,
`DL_STROKE_RECT` and `DL_LINE` — no text op and no image op — and `WEV_POINTER` is only delivered
while a button is down (`src/wm/winhost.mjs`, constraint 223's arithmetic). So a process-drawn
Superbar could have no labels and no hover, and a rubber band is not expressible as a stream of
filled rectangles.

**What keeps the division honest.** A shell that invented its own contents would be a page
pretending to be an operating system, and it would look identical. So the contents are a process's:
`src/bin/desktop.mjs` reads `/usr/bin` and `/desktop` through the filesystem and publishes rows,
each flagged for where it appears, and activation returns as `WEV_ITEM` with an INDEX the kernel
validates against the list it holds. **`--negative no-items` is the run that tells the two apart**:
the kernel accepts a published list and discards it, and thirteen expectations go red.

**What this gives up:** a third-party taskbar. Nothing outside the page can enumerate windows, so a
replacement shell is a change to `src/wm/` rather than a program somebody writes.

*Evidence: judgement, forced by two measurements. Constraints 223, 275; `MILESTONES.md` M14;
`docs/research/09-hobbyist-os-actions.md` §4.*

### Correction — M25 narrowed this a fifth time, and the taskbar half is untouched

The paragraph headed *"And a process could not draw one"* has been overtaken. **M15** gave the
display list `DL_TEXT`, so a process-drawn row can have a label. **M19** delivered hover as a
buttonless `WPTR_MOVE` with `c = 0`, so "`WEV_POINTER` is only delivered while a button is down" is
no longer true. **M20** gave any process `win_menu`, so a menu can outlive a button press without
the process drawing a popup `.window-body`'s `overflow: hidden` would clip (constraint 308). **M23**
gave it `DL_BLIT`, so a row can have a picture.

**M25 cashed that in for the desktop's icons and for nothing else.** A desktop icon is a directory
entry, and a directory entry needs no enumeration of anybody's windows — so the grid's arithmetic
moved into `src/bin/files.mjs` as `FILES_METRICS`' arranged-cell functions, measured by
`bench/m25-arrange/probe.mjs` (37 of 37) and driven by `scripts/check.py --only m25` (33
expectations).

**The conclusion about the taskbar is unchanged.** The Superbar needs cross-process window
enumeration no ordinary client may have. The desktop's icons never needed it.

**The start menu, the jump lists and the tray stay in `src/bin/desktop.mjs`, which is what keeps
this decision checkable at all.** `--negative no-items` is the run that tells "the shell's contents
are a process's" apart from a page drawing a hard-coded menu. Only `WITEM_DESKTOP` is a folder
visualized; `WITEM_MENU`, `WITEM_JUMP` and `WITEM_TRAY` are the shell's content.

**The "thirteen expectations go red" figure above is stale and the corrected one is larger.**
Measured on this tree: `python3 scripts/check.py --negative no-items` → **`m14 came out fail as
required, with 19 red and 38 intact`**, and `_NO_ITEMS_FAILS` declares 19 labels.

## Corrections on the record

**A 4× arithmetic error in a normative constraint.** An early draft asserted that five maximized
glass windows are 73.7 M device px and therefore past the blur wall. That applies the
device-pixel-ratio squared *twice*; the real figure is 18.4 M. The only Aero kill gate was sized
from it, so the gate predicted red, was structurally green, and **could not have failed**. Corrected
in constraint 49; the gate is now 52 glass terminals.

**A claim corrected twice, in opposite directions.** webxp's `check.py` was said to port "almost
unchanged"; a critic corrected that to "all 82 checks are geometry assertions, none of which exist
before M7". **59 of the 82 are not geometry assertions**, and several — `check_boot`, `check_mount`,
`check_filesystem`, `check_fs_persistence`, `check_terminal` — *are* the spine's own acceptance
criteria. Verified by reading the file. The harness is 2 days of work scheduled before M0.

A number that is not re-derived from its source is a number nobody checked, including when it comes
from a critic.

## D40 — the session is a writable copy of a read-only base, seeded once

**Evidence class: a product decision, taken by the owner.** What a reader may modify is not a
question a benchmark answers.

**The question it settles.** `docs/PLAN-SHELL.md` §10.1 left one thing to a human: what Delete does
when the volume is read-only. `/usr` is `FS_PROVIDER` with `MNT_RO`
(`src/kernel/kernel.mjs:1812`, where constraint 397 now makes the flag the ephemeral build's to
clear) and its filesystem refuses with EROFS (`src/kernel/providerfs.mjs`), and
`src/bin/files.mjs` opened `/usr/share` — so every mutating verb M20 adds was unreachable from the
one directory the file manager showed.

**The answer, in the owner's words:** *"i would like all operating systems to be a copy of the read
only base. then each session can be modified freely."*

The read-only mounts become install media. The base is copied ONCE into the writable journaled
volume, and the session works on the copy. Delete, rename, New folder and paste then need no
read-only case at all.

**What it rejects.** Refusing Delete by name on a read-only mount (the file manager's own default
directory stays unmodifiable); hiding the verb; and treating Delete as a copy into the Bin while
leaving the original, which reports a deletion that did not happen.

**The seed is once, and constraint 28 is the trap here.** That constraint forbids reseeding. Seeding
a FRESH volume is not reseeding — `store.mjs:246` already writes an initial superblock on one — so
the copy MUST be gated on the same fresh-volume signal and MUST NOT run against a volume that
exists, nor against one that failed to mount. A second copy over a reader's edited tree is exactly
the defect constraint 28 names, arriving through a new door.

**What it costs.** The base and the copy can diverge: a program added to `/usr/bin` after a reader's
volume was seeded is present in the base and absent from their copy. So the seeded set and the base
set are both readable rather than assumed equal.

### What was built, in M19a

`src/kernel/seed.mjs` is the whole of it, and it adds **no syscall, no errno and no record**, so
`docs/ABI.md` is unchanged.

**Where it lands: `/home/nchafy`** (`SEED_DEST`), with the copy built under
`/home/.nchafy.partial` (`SEED_STAGING`, DERIVED from `SEED_DEST` because the two are one fact).
`/usr` and `/Users` differ by two characters and sit beside each other at the root, so the earlier
`/Users/Default` told the read-only base and the writable copy apart by a capital letter and an `e`.
`/home/<name>` is Linux's answer and this is a Linux-shaped runtime (CONTEXT.md §2); `src/skel/` was
already `/etc/skel`'s. The leaf is a CONSTANT and not an account — nothing here models who is logged
in. **An existing volume keeps its tree at `/Users/Default` and is not migrated**; `MILESTONES.md`
§M26 §3 carries what that costs a returning reader.

Userland's own constant is `HOME_DIR` in `src/libos/std.mjs` and the two MUST agree;
`www/shell.mjs`'s `seedState` compares them on every boot and publishes `drifted` when they do not,
because a drift means every program opens a directory the seed did not create and the only symptom
is an empty window.

**What is copied: nothing of the base, since the FHS consolidation.** `BASE_IN_HOME` in
`src/kernel/seed.mjs` is the allowlist of the base's top-level directories a home is a copy of, and
it is empty. An allowlist and not a denylist, per constraint 290's rule: under a denylist a
directory added to the base later would land in every new reader's home until somebody noticed. What
a fresh home holds is `Desktop` — made and populated by `src/bin/desktop.mjs` from
`/etc/skel/Desktop`, once, under its own `mkdir` gate — and the XDG base directories `ensureHome`
makes (`HOME_DIRS`: `.config`, `.local/share`, `.local/state`,
<http://specifications.freedesktop.org/basedir/latest/>).

**The pair this decision is about is unchanged.** `/usr` is still `FS_PROVIDER` + `MNT_RO` +
`mutErrno: "EROFS"`; the session's tree is still a writable directory in which Delete, Rename, New
folder and paste are all reachable; `scripts/check.py --negative no-seed` is still the world with no
such tree, in which `std.sessionDir` falls back to `BASE_DIR` and every mutating verb answers EROFS
from the one directory a reader lands in.

**What the whole-base copy actually produced, measured before it was changed**
(`bench/m31-fhs/probe.py`, and its `tree-headless.json` is that tree, kept unrewritten for the
reason `bench/m21-bin/sidecar.mjs` is kept): a reader's `~` listed
`bin doc icons include lib share skel`. `~/bin` held the same 35 programs as `/usr/bin`, `~/doc` the
same 3 help files, `~/icons` the same 11 PNGs — and **nothing read any of the copies**:
`std.DOC_DIR` is `/usr/doc`, `std.ICON_ART_DIR` is `/usr/icons`, `std.SKEL_DESKTOP_DIR` is under
`/etc`, and `src/bin/sh.mjs`'s `defaultPath` leaves `~/bin` off the search path deliberately. So it
was ~600 KB a reader could rename and delete with nothing noticing.

**D40's content argument is spent.** It held that a file manager with three 150-byte rows is one
nothing can be measured on, and a fresh home now holds three directories and no bytes at all. Every
registered check that needs a tree builds its own under `HOME_DIR` (`www/m20.html`'s fixture,
`${HOME_DIR}/m21`, `${HOME_DIR}/m25`). `www/m19a.html`'s clauses were re-pointed at the new
invariant: the base has 56 files and the home holds none of them.

**A home whose only contents are dotdirs lists as empty under plain `ls`.** `ls ~` reports 0 rows
over a directory whose `stat` says 2.

**A volume that already has the copy keeps it.** The seed runs once per volume and constraint 28
forbids installing — or tidying — over a tree a reader has edited, so a returning reader's `~` still
holds `bin doc icons include lib share`, and one of those directories may hold a file the reader put
there. A migration is offered as a command the owner runs and never as a boot path. The program
that set that precedent, `oldhome`, was removed on 2026-12-14 by the owner's instruction;
`git show 0b08992:src/bin/oldhome.mjs` holds it, and constraint 339 records what the removal
costs.

**When it runs: once, after the mount, gated on `maySeed`** — three conjuncts, one per failure
world, and constraint 306 carries the arithmetic. `cfg.noSeed` is a declared opt-out so the world
D40 removes is re-runnable from a query string without a source edit; there is deliberately **no**
kernel hook for the ungated world. The staged copy is published by one rename, so a reader's tree
either is the whole base or does not exist, and a half-copy from a killed page is reported under
`SEED_STAGING` and never removed.

**The measured cost.** Three harnesses, and they do not measure the same thing, so each is named
beside its number.

| what | harness | figure |
| --- | --- | --- |
| the copy, in userland, per-file `fsync` | `bench/m19a-seed/probe.py`, headless Chrome 158, 3 runs | **208–248 ms** |
| the same copy, no per-file `fsync` | same, 3 runs | **131–164 ms** |
| the kernel's own seed, on a product boot | `bench/m19a-seed-firefox/firefox-session.py`, Firefox 156 at dpr 1 | **442 ms**, self-timed, in `seed.ms` |
| where the per-file cost is | `bench/m19a-seed/probe.py` over 39 files | open **0.21 ms** mean; FIRST write **2.72 ms** mean, 2.38 median, 8.39 max; later chunks **0.14 ms** |

**The per-file `fsync` was measured and not spent, and that is the one cost decision here.** It is
95 ms of the 247 and constraint 23 does not require it: the flush points are `fsync`, snapshot and
idle, and `closeFd` already publishes the generation. So each file is created `O_EXCL`, written and
closed, the rename is journalled, and the boot's only flush is one `writeSnapshot` — which is what
makes the next boot mount the tree from a slot rather than replaying the copy's whole journal.

**The plain reading of constraint 22 is wrong for a copy, measured.** `openFd` on a file the same
call just created resolves at generation 0, so `resolve` returns without an `IO_BLOB_OPEN` and no
`createSyncAccessHandle` is taken; the handle is created by `copyUp` on the first write. An
implementation that budgets 22's 495 µs to `open` mis-attributes its own slow path.

**`bytes` is not a constant and must not be asserted as one.** `USR_ENTRIES` maps mount names onto
this repository's own source files, so the base's byte total is the live size of the source tree:
623,827 at the commit the bench measured, 627,911 on the working tree an hour later, the 4,084-byte
gap being M19a's own edits to three files that are rows of the base. `check_m19a` therefore asserts
`files === 39` — a table LENGTH — and derives the byte and chunk totals from two independent
readings, writing neither down.

### Corrections this implementation makes to the decision, and to the plan

**`docs/PLAN-SHELL.md` §7.3's writable default location was `/desktop`, and it is not that.** §7.3
predates D40: with the base copied, a home-shaped tree is expressible and a bare `/desktop` is not
one.

**The copy adds the owner write bit.** The base's modes are `0o555` for a program and `0o444` for a
data file, so a copy that preserved them would be unmodifiable by its mode where the base was
unmodifiable by its mount. The X bit is the source's, so a copied program is still a program. **The
owner's bit is enough only because there is one identity:** the copy is owned by uid 0 and every
process is spawned as uid 0, so the day a process runs as anyone else this has to chown to the
session's uid rather than widen the mode.

**The staging-and-rename design turned out to be a second guard, and the measurement is why
`--negative reseed-always` needs two patches.** Dropping `maySeed`'s freshness conjunct alone loses
no data: `VFS.rename` answers ENOTEMPTY onto a non-empty directory (`src/fs/vfs.mjs:663`), so an
ungated second seed copies 39 files, fails its rename, rolls back and leaves the reader's tree
standing. That is a property nobody designed for, recorded so a later change does not spend it
without knowing it existed.

**The divergence D40 priced is readable.** `fsState().seed` publishes `base`, `dirs`, `files`,
`bytes` and `chunks`, the boot `up` message carries it, and `www/shell.mjs` republishes it at
`<GLOBALS>.seed`. A reader on a volume seeded before a program was added sees the base's listing in
the start menu and their own in the file manager, and both figures are available rather than assumed
equal.

*Evidence: a product decision for the WHAT; measured for every number above. Constraints 28, 306;
`MILESTONES.md` M19a; `bench/m19a-seed/`, `bench/m19a-seed-firefox/`.*

## D41 — the Alt+Tab substitute is Alt+\`, and the menu publishes the accelerator it listens for

**Evidence class: a product decision, taken by the owner, over a measured candidate set.** The
measurement priced the options and disqualified four of them; which of the fourteen survivors to
take is a question about a reader's hands.

**The question it settles.** `docs/PRD-SHELL.md` §10.3 left R22 to a human: Alt+Tab is the host's
switcher on every platform, so taking it has a cost.

**The owner's rule, which decides the method and not just the chord:** pick whichever candidate the
probe shows free in **both** engines, and **LABEL the real accelerator in the menu.** A menu showing
an accelerator the system cannot receive is the live-looking-button defect — the same rule that made
M11's minimize and maximize drawn and *disabled* rather than live and inert.

**What the measurement said.** `bench/m22-switch/probe.py` scored 25 candidates on five clauses in
Chrome 158 and Firefox 156. Freedom turned out to be two readings and not one, which is constraint
312: all 25 are *delivered* in both engines, and only a second run with the listener cancelling
nothing separates a free chord from a borrowed one. **14 qualify** — Alt+\`, Ctrl+\`, Ctrl+F6,
Alt+Shift+\`, Ctrl+Shift+\` and Alt+1..9.

**The chord: Alt+\` forward, Alt+Shift+\` backward, with Alt+1..9 as the Superbar's direct-select
set.** Ctrl+\` scores identically on every clause, so the choice between them is made on three facts
about the reader:

1. **Windows 7's switcher is Alt-based.**
2. **\` is the key physically next to Tab**, so the hand does not move.
3. **macOS's own "next window within this application" is Cmd+\`**, the exact semantic analogue.

It is also the only qualifying pair whose **reverse** is measured free without reaching for Ctrl.

**What it rejects.** **Alt+Tab itself**, which is delivered in both engines and which the host acts
on unless the page cancels (`host: "stopped"`), so taking it is borrowing a binding that belongs to
the window manager; it is in `BLOCKED` and MUST NOT be labelled anywhere. **F6 and Shift+F6**,
Windows' own "next pane", on the measurement: F6 moves the browser's focus out of the page and
Shift+F6 does so **even when the page cancels** (`free: false, host: "anyway"`). **Ctrl+Tab,
Ctrl+Shift+Tab, Ctrl+Alt+Tab, Meta+Tab, Alt+Escape, Ctrl+Escape and Alt+Space** on their documented
consumers — each is a gesture a reader already uses for something else. **And R22's one-engine
fallback is not reached**: fourteen are free in both, so that branch was not built.

### What was built, in M22

**`src/wm/chords.mjs` is the one table**, and it is in `src/wm/` and not in `src/abi.mjs` because a
chord is not a fact the kernel and a process must agree on. Both readers are page-side — the shell
draws the label, `src/wm/winhost.mjs` dispatches the key — and `KeyboardEvent.code` is a browser
string. The **modifier** side *is* an ABI fact and is imported from there, so the bits the table
compares are the bits `WinHost.modifierBits` produces.

**The binding is on `code`, which is constraint 313.** Firefox delivers Shift+Backquote as
`key: "~"` and Chrome as ``key: "`"``; both deliver `code: "Backquote"`. A dispatcher matching
`event.key` would have worked in Chrome, missed Alt+Shift+\` in Firefox, and left every Chrome
expectation green. The disagreement was found by the probe and then reproduced through the real
shell in Firefox (`bench/m22-switch/firefox-shell.py` → `keyDisagrees`).

**`takeChord(event, mods)` matches and cancels in one call.** Every chord in the table reads
`host: "never"`, so nothing leaks today — but F6's `stopped` is the demonstration of what a missed
`preventDefault` costs on a chord the host binds. The match is on an **exact** modifier word: a
superset match would make Alt+Shift+\` fire the forward chord and the reverse unreachable.

**`BLOCKED` is data and is asserted at module load.** `selfTest` refuses to load the module if a
bound row collides with a disqualified chord **or wears its label**, the second half being the one
that catches a hand-written string: a row bound to Backquote and labelled "Alt+Tab" passes every
other clause. `labelFor` is the only place a `code` becomes a printable name, so the shell's menus
and the band's buttons publish the accelerator the dispatcher listens for by construction. The
modifier order is Ctrl, Alt, Shift, Meta — Windows' own written order.

### The correction this implementation makes to the decision

**The dispatcher is on the capture phase, and the phase — not the call — is what this decision did
not anticipate.** The contract was written against `src/wm/winhost.mjs`'s `#keys`, the funnel both
window kinds reach, and by the time `#keys` runs `src/wm/terminal.mjs` has already turned the
keystroke into bytes — it listens on its own `pre`, deeper in the tree and therefore earlier in the
bubble. Measured with the dispatcher first written bubble-phase: `prevented: true`, `switches: 0`,
`where: 'terminal'`, `screenGrew: 1`. The chord was matched, it was cancelled, and the reader got a
backtick. **`preventDefault` stops the browser and not the page**, so the cancel this decision
rested on says nothing about a widget in the same document. The dispatcher is a capture-phase
listener on `src/wm/taskbar.mjs`'s own container with `stopPropagation` beside the match — capture
runs ancestor-first, so the shell sees the chord before any window can. Constraint **315** carries
it, with the corollary a capture listener owes: an unbound key MUST leave the event untouched, or
the shell has quietly become the system's keyboard.

**A taken chord cannot be counted by what reached a window.** `WinHost.keyCounts()` sums the keys
that reached a window's widget and a taken chord reaches none, so the shell counts its own
(`stats.trustedChords` / `syntheticChords`, published in `report()`) and the check asserts the
split — four bound chords taken by the shell, two unbound ones still reaching a window. A single
total cannot tell a working dispatcher from one that ate everything. `scripts/check.py --only m22`
is **73 expectations, all green**; `bench/m22-switch/firefox-shell.py`'s own five clauses go with
it.

**Forward-then-back does not return a reader to where they were.** A raise re-orders the kernel's
stack, so Alt+\` then Alt+Shift+\` walks `4 → 3 → 2` and not `4 → 3 → 4`. Each direction is asserted
against the stack **as it was at that press**; Windows 7's own held-Alt transient order is a
different design and would live in `src/wm/taskbar.mjs`.

*Evidence: a product decision for the CHOICE; measured for the candidate set and for every
engine-shaped fact above. Constraints 312, 313, 315; `docs/PRD-SHELL.md` R22/§10.3;
`MILESTONES.md` M22; `bench/m22-switch/`.*

---

## D42 — a picture is decoded in the process, and the kernel never learns an image format

**Evidence class: measured, and the measurement ran before `DL_BLIT` had a caller.**
`bench/m23-blit/` is the probe.

**The question it settles.** R26 makes an image file's icon the image, and **nothing in this system
decodes a PNG** — `src/bin/imgview.mjs` reads the signature and the IHDR and says so. The decode has
to happen somewhere, and there were three places it could: **(a)** the process, **(b)** the kernel,
**(c)** nowhere, with `.rgba` payloads only and a PNG falling back to its type icon.

**(a) is taken, and it is the only site the evidence needs.** `createImageBitmap` is **not among the
11 entries in `TARGETS`** in `src/libos/lockdown.mjs`, so a process realm is not stripped of it —
checked by importing the exported data in the measuring page rather than by grepping the file. A
decode promise settles inside a real program on a real kernel in the realm M6 ships, under M6's live
CSP, and the pixels come back **byte-exact** against this repo's own `/usr/share/logo.rgba`:
maxDelta 0, 256 of 256 opaque pixels identical, in Chrome and in Firefox.

**But only in an awaited turn, and that is a design constraint.** A present binding is not a usable
one — constraint 219 is the precedent. Not while parked in `nanosleep` (406.81 ms, nothing settled,
and not after one microtask either), not while spinning (400 ms), and a cold decode needs 7
macrotask turns in Chrome and 5 in Firefox. So a decode MUST NOT be folded into a syscall reply, a
thumbnail loop over a directory MUST be `await`s between syscalls, and `src/libos/syscall.mjs` needs
no change and MUST NOT get one. Constraint **318**.

**(b) the kernel is available and is the wrong place — rejected.** The kernel is a Worker that
awaits macrotasks, so it *could* decode. What that hands it is an **image-format parser over
untrusted bytes in the only privileged realm in the system**: the direction M6 exists to reverse,
and the direction `src/fs/`'s purity rule exists to keep a fuzz target out of. And `DL_BLIT` taking
a data-object fd makes it **unnecessary** — a payload is already kernel-owned and refcounted
(constraints 240, 241). It validates with `decodeBitmap`, which is constraint 293's rule for a text
run applied unchanged, and which is a header check and not a decoder.

**(c) survives as the error path, not as the design.** `createImageBitmap` **rejects** on a format
the platform will not take and on corrupt bytes, recorded as `rejected: <message>` rather than as a
fault. So "a picture falls back to its type icon" is still owed — for an **undecodable file**,
reached through a rejected promise — and R26 MUST NOT ship `.rgba`-only.
`files --thumb-no-fallback` is the world where that fallback is absent.

**The correction this decision makes to the plan.** `docs/PLAN-SHELL.md` §M23 states that *"a
locked-down realm has no `createImageBitmap` (src/libos/lockdown.mjs)"*. **That is FALSE, in both
engines.** `src/bin/imgview.mjs` is not a decoder, which is the part that is true.

**What the second engine is a gate on here is agreement and not the answer.**
`bench/m23-blit/firefox-decode.py` re-asks the whole thing over WebDriver BiDi at dpr 1 and exits 4
on **engine disagreement** rather than on a verdict, because a decode site that is only available in
Chrome is not a decode site. Both engines: present in the realm, refused `eval`, nothing settled
parked or spinning, settled awaited, pixels exact.

*Evidence: measured. `bench/m23-blit/results-headless.json`, `results-firefox.json`,
`results-control-headless.json`; constraints 317, 318, 319; `docs/PRD-SHELL.md` R26;
`docs/PLAN-SHELL.md` §M23; `MILESTONES.md` M23.*

## D43 — the desktop is a directory, drawn by the file manager's own grid

> *"shouldnt the desktop be essentialyl jsut another folder that is visualized?"* — the owner.

**Decided:** yes, and the answer is a deduplication rather than a feature. The desktop's icons are
`${std.sessionDir(env).dir}/Desktop` laid out by `src/bin/files.mjs`' own grid, in a window wearing
`WROLE_DESKTOP`, with an arranged mode so an icon stays where a reader put it.
**Rejected:** keeping `git show 21ccf39:bench/m25-grid/iconview.mjs`'s `IconView` as a second
renderer of the same directory, and also rejected: pointing the desktop at the existing
`VIEW_MEDIUM`.

**What was genuinely duplicated is the whole grid.** Both files answered "where does item `i` go"
and "which item is at this point" with declared-inverse pairs — `#boxFor`/`#cellAt` on one side,
`itemBox`/`itemAtPoint` on the other — and `CLAUDE.md` carried a single-source-of-truth row for
EACH. One fact, two definitions.

**What was kept because it is genuinely different, and there are two things.**

1. **Arranged cells.** `IconView` held `placed`, so an icon stayed where it was dropped and a resize
   re-laid the others out around it (constraint 284). `files`' grid was auto-layout by index and had
   no equivalent, so a straight merge would have been a regression a reader notices on the first
   drag. The arrangement landed on `FILES_METRICS` as `lanesIn`/`gridOf`/`cellKey`/`slotOfCell`/
   `cellOfSlot`/`cellBox`/`boxOfCell`/`cellAtPoint`/`nearestFreeCell`/`arrangeCells`/`focusInBox`,
   behind `--arrange`. **It is keyed by name and holds a cell**, which is two requirements and not
   one: `placed` was keyed by publisher index, so a `mkdir` that sorted a directory above an
   arranged item moved an icon nobody touched (constraint 322).
2. **The shell's own published rows.** `src/bin/desktop.mjs` publishes eight `WITEM_*` kinds and
   only `WITEM_DESKTOP` is a folder visualized. The start menu, the jump lists and the tray are the
   shell's content, they are what `--negative no-items` is pointed at, and they stay. D39's
   correction carries this.

**Amendment, 2026-12-03: the desktop is an eighth view row, and it is not in `VIEWS`.**

D43 rejected pointing the desktop at `VIEW_MEDIUM` and named no replacement, so the switchover
walked into the gap: `src/bin/files.mjs:1290`'s `--desktop` sets `desktop` and `arranging` and sets
**no view**, and `:2207` falls back to `VIEW_DEFAULT`, which is `VIEW_DETAILS`. Measured — a
chrome-less details list, and `cellAtPoint` answers `null` in `FLOW_ROWS`, so `--desktop`'s implied
`--arrange` arranges nothing and every grid clause the m14 `mouse` proof owns is unsatisfiable.

**Decided:** a row `VIEW_DESKTOP` — `flow: FLOW_COLUMNS`, `icon: 48`, `below: true`, `lines: 2`,
`cellW: 80` — reachable by id and **not a member of `VIEWS`**, with `VIEW_BY_ID` built from `VIEWS`
plus it.
**Rejected:** adding it to `VIEWS` (that array's declared order is the Ctrl+wheel slider's and the
View menu's, so a desktop row would offer every folder window a mode that means nothing there);
reversing the fill order onto an existing `FLOW_GRID` row (the survey found the desktop fills down a
column and `MILESTONES.md` §Verification warns that a merge read off the two files "would have
reversed the order every reader's icons sit in and called it tidying up"); and declaring a `cellH`
on the row.

**It is data and not logic.** `flow` and `below` are orthogonal in the code, read not assumed:
`cellHOf` (`:995-1001`) branches on `FLOW_ROWS` and then on `below`; every `FLOW_COLUMNS` branch
(`:1021`, `:1031`, `:1049-1052`, `:1073-1083`, `:1175`, `:6474`) is lane/run transposition and reads
`below` nowhere; the drawing (`:3819-3851`) reads `below` and reads `flow` nowhere.

**The height stays derived and the desktop's pitch changes by 2 px.** `cellW` is declared, so
`80 + CELL_GAP` is the 86 of `ICON_CELL_W` exactly. `cellH` is not declared —
`src/bin/files.mjs:487` states why, the height being a function of the icon and the label lines
while the width is a judgement — so the pitch is `cellHOf + CELL_GAP` = `48 + 2*16 + 6` = **86**,
against `ICON_CELL_H`'s **88**. The derivation cannot reach 88 at any line count (1 -> 70, 2 -> 86,
3 -> 102). Overriding it with a declared `cellH` would buy two pixels and reintroduce the second
definition this decision removes.

*Evidence: measured. `node --experimental-loader ./bench/m20-verbs/loader.mjs` over `FILES_METRICS`
on 2026-12-03 — `VIEW_DEFAULT` is `details`, `flow: rows`, `cellAtPoint(...) -> null`, and no row in
`VIEWS` is a 48 px icon with the label below. `src/wm/aero.mjs:257-259` carries the 48/86/88 the
page-side view used (`ICON_PX`, `ICON_CELL_W`, `ICON_CELL_H`).*

**The two grids were not one grid, which is why a survey ran before any source file was touched.**
`git show 21ccf39:bench/m25-grid/probe.mjs` found they disagree on fill order (the desktop fills
down a column, which is `FLOW_COLUMNS`' order and not any icon view's), on pitch (86×88 pad 8
against medium's 98×86 pad 6, and `cellHOf` cannot reach the 82 the desktop needs), on what a point
map owes (the quantizer answered 19,947 of 19,947 points; the hit test refused 4,061 of them, by
design), and on overflow (the desktop clips item 128 off screen at x = 1384; a folder scrolls it).
Constraint 320 carries all four. **The point maps are the one pair that must not be merged**: a drop
quantizer owes an answer for every pixel, and a hit test must select nothing on paper.

**What this buys by deletion.** Drop-on-desktop becomes the same `WEV_DROP` branch a drop on any
directory row already runs (M21); Ctrl+wheel between icon sizes and `WEV_CLIENT` come with the
surface; and `src/bin/desktop.mjs`'s already-written `raiseMenu` becomes reachable.

**What it costs, and the cost is in the harness rather than in `src/`.** `--negative no-items` loses
its grip on the desktop's icons once a process draws them from the filesystem, so that control is
rescoped to the start menu and the jump lists, not deleted. `check_m14`'s `icons` and `mouse` proofs
read `.desk-icon` DOM nodes and become display-list clauses. Two clauses are implementation and are
owed deletion rather than re-pointing: `hasView`, which asserts that `host.frames.get(desk).icons`
is a truthy `IconView` and has no behavioural content, and the `.desk-label` halo, which asserts a
CSS `text-shadow`.

**What is not yet decided.** Five of the desktop's live icons are synthetic shortcuts that are not
files, `ensureDeskDir` forbids inventing files, and the ABI has no argv-bearing shortcut object.
Deleting them, reversing the no-invented-files rule, and adding a shortcut to userland's association
table are materially different options.

*Evidence: measured, and the measurement came first. `git show 21ccf39:bench/m25-grid/probe.mjs` 17
of 18 (the one red is the probe's own staleness — see `MILESTONES.md` §M25),
`bench/m25-arrange/probe.mjs` 37 of 37, `git show 21ccf39:bench/m25-grid/probe.py`,
`scripts/check.py --only m25` 33 expectations in 8.57 s; constraints 320, 321, 322, 323; D39's
correction; `MILESTONES.md` M25.*

## D44 — a desktop icon is a PNG in the base, decoded in the process

> *"these icons are all generic pages"* — the owner, opening the bare URL after M25 landed.

**Decided:** real PNG artwork, served inside the read-only base at `/usr/icons`, decoded in the
`files` process through the path R26 already built and drawn with `DL_BLIT`.
**Rejected:** fill-rect art inside the process, and letting the shell draw icons over the process's
canvas.

**The question it settles is a bill M25 left.** D43 made the desktop a `files` process. A process
draws by sending a display list, and the display list has `DL_FILL_RECT`, `DL_TEXT` and `DL_BLIT`
and **no path op** — so `src/wm/icons.mjs`' eleven SVG drawings became unreachable from the thing
that draws the desktop. `src/bin/files.mjs`'s `glyph()` is what was left: a folder when `row.dir`, a
notched page otherwise, and it **never read `row.icon`** — which `makeRow` resolves correctly from a
`.desktop` entry's `Icon=` and handed to nothing. Measured on the landing page: four icons, correct
labels, four identical notched pages. The deleted `IconView` had drawn the real art
(`git show 21ccf39:bench/m25-grid/iconview.mjs:53,297`), so this is a regression the switchover paid
for in silence.

**(a) pixels in the base is taken.** `DL_BLIT` names a data-object fd whose payload is already
kernel-owned and refcounted, a decode settles inside a process in an awaited turn (constraint 318,
D42), and `files` already does all of it for thumbnails — so the artwork needs **no new op, no new
syscall and no second decode path**. `scripts/mkicons.py` is the artwork's one definition and the
PNGs are its output, because a committed binary has no diff; `--check` re-renders and compares
bytes, so a hand-edited asset is a failing gate. It is stdlib-only, which keeps "no dependencies,
no build step" true.

**(b) fill-rect art in the process — rejected on arithmetic.** A 16x16 image is 256
`DL_FILL_RECT`s against one blit (PRD R26's own figure), `DL_MAX_OPS` is derived from `MAX_INLINE`,
and the result at 48 px would be blockier than the glyph it replaced.

**(c) the shell draws the icons over the process's canvas — rejected, and it partly reverts D43.**
`src/wm/winhost.mjs`'s `#surface` docstring forbids a second page-side renderer inside one window,
and M25's whole measure was deleting the one that existed. It would also put the shell back in the
business of knowing what a row is.

**What it costs: one subject now has two renderings in two media.** `src/wm/icons.mjs` goes on
drawing the same eleven for the taskbar, the start menu and the jump lists, where a DOM renderer
wants a vector. `CLAUDE.md`'s "one fact MUST NOT have two renderers" is the rule this bends; it
replaces a worse duplicate (`glyph()` was already a second, cruder folder and page, and is still the
fallback below `ICON_ART_MIN`), and the generator transcribes `icons.mjs`' own 48-unit viewBox
coordinates, so the two are one design by construction. **The condition that closes it** is a
display list with a path op, or a shell that renders from the PNGs — neither is priced.

**Where it is drawn is derived from the view table.** `ICON_ART_MIN` is 48 because `view.icon` is 16
in Details, Small icons and List, and a `files` window in the DEFAULT mode creating **no data
object** is load-bearing: `www/m10.html` reads the kernel's GLOBAL `DataMgr.bytes` as its proxy for
"the drop's payload was released", so artwork in Details would turn that clause red over a program
behaving correctly. It is a separate test from `view.thumbs` because `DESKTOP_VIEW` declares
`thumbs: false` and has a 48 px icon — the desktop is precisely the mode that wants artwork and does
not want a picture of every file's own bytes.

**And it is counted as a type icon, not as a third kind.** R26's fallback clause is the arithmetic
`drewPictures + drewIcons === shownRows`, asserted by `www/m23.html` and `bench/m23-files/probe.py`;
an artwork mark is the type icon, so it counts in `drewIcons` and `account.iconArt.drew` is the
second reading.

**`/usr/icons` and not `/usr/share/icons`, which is measured and not a preference.** The Icon Theme
Specification's directory is `$XDG_DATA_DIRS/icons`; this keeps the name and moves the place for
`skel/`'s own recorded reason — a new directory under `share/` shifts that listing, and
`www/m10.html` drags a file out of it by name while `www/m23.html` reads a thumbnail's pixels out of
it by cell index.

*Evidence: measured. `python3 bench/m26-desktop/probe.py` (7 of 7, `blits: 4`, `blitsUnbacked: 0`,
three distinct icon hashes over four cells) and its `--control no-icon-art`;
`python3 scripts/mkicons.py --check`; `scripts/check.py --only landing` (22 expectations);
constraints 317, 319, 326; D42, D43; `MILESTONES.md` M26.*

## D45 — the environment is a syscall; the clock and the entropy source are not

> *"add `clock_gettime`, `env_get`/`env_set`, `random` and `exec`"* — the owner, naming four of
> `docs/ABI.md`'s documented-but-absent calls.

**Decided:** `env_get` and `env_set` are realised (63 and 64). `clock_gettime` and `random` are
**not added**, and stay on the documented-but-absent list with this entry as the reason.
**Rejected:** adding all four for POSIX conformance; adding the clock and the random call "for one
definition".

**The premise the unit was given was false, and measuring it is what changed the answer.** The brief
said a process has no clock and no entropy. `src/libos/lockdown.mjs`'s `TARGETS` — the one
definition of what a program's realm loses — names only IO and storage, so the premise is already
doubtful from a read. **But a read is not the measurement**, and M23 is the precedent:
`createImageBitmap` is also absent from `TARGETS` and is still unusable in two of the three states a
process can be in (constraint 318).

`bench/m27-env/probe.py` put the question to a real program on a real kernel, in the realm
`lockdown` had already stripped (10 bindings removed, 0 remaining) and under the process realm's
live policy (`eval` refused, measured from inside). Every subject was scored on a CALL:

| binding | usable | what the call did |
| --- | --- | --- |
| `Date.now` | YES | advanced 2 ms over a spin; `1796430996343`, a plausible wall clock |
| `performance.now` | YES | 1,000 reads, 44 distinct, span 0.2150 ms, **0 went backwards** |
| `crypto.getRandomValues` | YES | filled 32 bytes, 0 zero, **0 equal across two calls** |
| `Math.random` | YES | 1,000 draws, **1,000 distinct**, 0 outside [0, 1) |

The positive control is the other half of the same table: `fetch`, `indexedDB` and
`navigator.storage` — three names derived FROM `TARGETS` by the page, since a program may import
nothing but `/src/abi.mjs` — all read `undefined` through the same code path. Without them a run
that reported "present and usable" for every name would have measured its own optimism.

**And it is the same wall clock, not merely a wall clock.** The page bracketed the process's reading
between two of its own: `[1796430995550, 1796430996347]`, 797 ms wide, process read
`1796430996343` — inside it, with 4 ms of headroom on the upper edge. That is the claim
`src/abi.mjs`'s `SYS_utimes` comment already makes and that `src/libos/syscall.mjs`'s `utimesNow` is
already built on.

**(a) `clock_gettime` for one definition — rejected, and it is the argument inverted.** A syscall
would be a second way to ask a question a process can already answer, more slowly, **with the first
way still present**. Removing the first way means putting `Date` and `performance` into `TARGETS`,
which breaks `utimesNow` and every ceiling loop in `top`, `files`, `desktop`, `term`, `imgview`
and `winopen`. So the call CREATES a second renderer of one fact rather than removing one.

**There is also no kernel clock for a process's clock to disagree with.** Constraint 72 is a COST
finding and not a policy: the dispatcher already reads `performance.now()` twice per syscall for its
own accounting, and the trace ring is handed those two values rather than reading a third. Those
stamps are the kernel agent's `performance.now()` and `src/kernel/trace.mjs:14` says they are **not
comparable across agents** — so a `clock_gettime` returning the kernel's monotonic clock would hand
a process a value in a *different* time base from its own `performance.now()`.

**(b) `random` — rejected on the same shape, plus an arithmetic one.** `crypto.getRandomValues` is
synchronous, so constraint 318's await-only hazard does not apply and there is nothing a syscall
would fix. And the call as `docs/ABI.md` specifies it **cannot be implemented as written**: the row
says `random(n <= 65536)`, the platform ceiling was measured at exactly that (65536 filled, 65537
refused `QuotaExceededError`), but a call answering in the byte region is bounded by `MAX_INLINE` =
**65404**. The specified ceiling is 132 bytes above the transport.

**(c) POSIX conformance as its own reason — rejected, against this project's own precedent.** There
is no `fork` (constraint 20), `win_poll` does not exist by design, and `clipboard_read`/
`clipboard_write` were DELETED from the ABI rather than kept beside a better pair (constraint 240).
The architecture rule is that *a capability a userland program needs arrives as a syscall*. These
are capabilities a program already has. A syscall nobody needs is surface the trust boundary carries
for ever.

**What was a real gap.** `grep -c "env_get\|env_set" src/abi.mjs src/kernel/calls.mjs` was 0 and 0.
The brief read that as "`export FOO=bar` cannot work", and that is wrong: `src/bin/sh.mjs`'s
`export` wrote a plain object in its own realm, so `$FOO` expanded correctly **inside that one
shell**. What it could not do is reach a child — `encodeSpawnRequest` carries no `envp` field and
`src/libos/process.mjs` hands every program `envp: m.envp || {}`, which nothing anywhere sets. So
the gap was the inheritance, and the symptom was a variable that worked at the prompt and was absent
from everything the prompt started.

**The environment is kernel-held and the copy is taken at spawn**, which is POSIX's contract and
also why the spawn record needed no new field: the kernel already knows the parent, so
`slot.env = new Map(parent.env)` is the whole of it. A shared map would make a child's `export` edit
its parent — and, measured in the `env-shared` control world, worse: the child's teardown clears the
parent's environment too, because `slot.env.clear()` is clearing the one map both hold.

**It is on `env.proc` and not on `env.fs`.** The environment lives in the process table, touches no
storage, and `spawn` is what copies it; POSIX puts `getenv` in stdlib rather than among the file
calls for the same reason. `/proc/<pid>/environ` is a READER of it and does not make it a file — and
it is the only route to the whole of it, because `env_get` answers one name and there is
deliberately no `environ` call to enumerate.

**Evidence class:** MEASURED for (a)'s premise and (b)'s two ceilings
(`python3 bench/m27-env/probe.py`, with `--no-csp` and `--prove-failure` as its controls);
JUDGEMENT for (c). The environment's own behaviour is `node bench/m27-env/abi-probe.mjs` (44
clauses, three controls) and `scripts/check.py --only m27` (31 expectations, 25 driven clauses).

## D46 — range-optionality is a declared per-provider capability

> *"make the `local` provider work against an origin that ignores HTTP `Range`, WITHOUT weakening the
> verdict for the remote CDN providers"* — after the deployed OS booted with no filesystem.

**Decided:** `rangeOptional` is a field on a `PROVIDERS` row, set only on `local`. A 200 from a row
that declares it is `PROBE.SLICED` — a separate verdict, never `PROBE.OK` — and `readRange` slices
the window out of the whole object. For every other row a 200 is `PROBE.NO_RANGE` and `EIO`,
unchanged.

**Rejected:** a global fallback that trims any 200 (it turns `unpkg` into a working provider and
hides the cost); dropping the probe (a mount that comes up empty is constraint 28's shape); a
`Content-Length`-based identity check (self-consistent for the wrong body too).

**Evidence class: measured.** The deployed origin's behaviour by `curl`; the cost at the socket by
`bench/range-optional/probe.mjs`; the restored product by `bench/range-optional/drive.py` in Chrome.
The control is the declaration removed, which reproduces the three deployed notes byte-identically.

**What it gives up is written on the row**: a 206's `Content-Range` is identity evidence and a 200
has none. See constraint 347's last paragraphs — including the one case that stays undetectable.

## D47 — the teaching arm is a PROCESS, and the lessons are FILES

**The question.** `LEARNING-MODE.md` scopes the learning layer as 35 web **pages** (§7's template,
§9's 14-day line). The owner asked for "the teaching/traceability/observability arm… accessible by
the operating system itself… an strace". Pages, or a program?

**The decision.** A program: `/usr/bin/strace`, with the lesson corpus as files under
`/usr/lessons`.

**Why, and it is `LEARNING-MODE.md` §1's own argument rather than a departure from it.** That
section makes the strongest claim in the document — *"The views prove the boundary. Every view is an
ordinary userland process using the same syscalls as any app. If the debugger needs a privilege it
cannot express as a normal syscall, the boundary is fiction."* — and then specifies pages. **A page
cannot be evidence for that sentence.** It runs in the window agent beside the kernel's Worker, it
already holds every window's frame (D39), and it can be handed any structure the host chooses. So a
page showing the process table demonstrates that *the host* can see the process table, which was
never in doubt. A process showing it demonstrates what the ABI actually affords.

`strace` therefore holds no privilege: `/dev/trace` and `/proc` through `open`, `read` and `close`,
which is what `cat` does. `check_m32`'s PROOF 4 is the claim as six clauses — it exited 0 because it
went idle and not because a call refused, it needed no capability it was not given, and **its own
calls appear in the trace it read**, which is the one clause a page-side view could never satisfy
because a page's reads are not syscalls.

**And the lessons are files for the reason a menu is files.** Each names the syscalls it covers in a
`calls:` field and the syscall-to-lesson map is built from those fields at startup, so the program
carries no table and a subject cannot come to disagree with the calls it claims. That is
freedesktop's rule, which this project already follows for the start menu: *"Information about each
application (menu item) is stored in a desktop entry"* — the listing is built from files on disk,
not from a table in a program
(<http://specifications.freedesktop.org/menu/latest/>). Adding a lesson is a file plus a manifest
row and nothing in any program. The corpus is also readable with `cat` and openable in the file
manager, because the lessons are ordinary files.

**Rejected: the page template, as pages.** It would have been cheaper — no process, no display
list, no window — and it would have cost the one property the whole arm is for. §7's six sections
are kept, field for field, as the fields of a lesson file.

**Rejected: a kernel-side "debug" endpoint.** Faster to write and it is the thing §1 names as the
failure: a view needing a privilege it cannot express as a normal syscall means the boundary is
fiction. Nothing here needed one.

**Kept from §7 and made two axes rather than one.** `verdict:` is a claim about the system —
`live`, `partial`, `inverted`, `absent` — and `honesty:` a claim about the view — `instrumented`,
`emulated`, `simulated` (§2). Collapsing them is the defect: a page can be an honest INSTRUMENTED
reading of a mechanism that is ABSENT, and that page is the essay on what is missing and what it
costs. Both are drawn, so a view cannot present a model as a reading or a gap as a feature, and the
two `absent` lessons — no scheduler, no virtual memory — are the most valuable in the corpus,
because a teaching tool that documents only what it has is a brochure.

**Evidence class:** JUDGEMENT for the page-versus-process choice, which rests on an argument about
what a page can be evidence for rather than on a number. MEASURED for everything the design turns
on: `bench/m32-strace/probe.mjs` (32 clauses) took the window's size, the pairing across a wrap, the
orphan's invented `0 µs`, and the gap `dropped` cannot see, all before the program was written;
`scripts/check.py --only m32` is 39 expectations in a real browser with two controls each moving its
own declared subset. Constraints **352**, **353** and **354**.

## D48 — the touchscreen is a DEVICE, translated below the window manager; the phone layout is the
## phone shell's

**Status:** accepted, M35. **Evidence class:** measurement (constraints 365–372), plus cited
platform convention for the three thresholds.

**The question.** A reader on a phone gets the whole operating system — it boots, the desktop draws,
the icons are there — and can do almost nothing with it. Measured at 390x844 / dpr 3: a window drag
dies after one sample, a long press raises no menu, a swipe scrolls nothing, no keyboard can appear,
and the terminal sits with 176 of its 390 px on the screen. Four mechanisms are missing and one
layout is wrong. What shape does the fix take?

**What was rejected.** *A mobile mode.* A second set of widgets, a second stylesheet, a second input
path, selected at boot off a user-agent test. It is how most web applications answer this and it is
the wrong answer here for a reason this project has already paid for once: `../webxp` failed because
each app *was* its window, so nothing was isolated. A mobile mode is the same failure in the input
layer — two code paths for one gesture, and the second one is the one nobody checks. It also cannot
be honest about "the same behaviour as the desktop": two paths diverge, and the divergence is
discovered by a reader.

*A new event kind in the ABI.* A `WEV_TOUCH`, or a `WPTR_LONG` bit. It is the obvious move and it is
wrong twice: it makes every program choose whether to handle touch, so a program that does not is
broken by hand rather than by construction, and it puts a browser's input model into a file whose
whole job is the integers the kernel and a process agree on. **The ABI gained nothing in M35** — no
syscall, no `WEV_*`, no flag bit — and that is the test the design had to pass.

**What was decided.**

**1. The translation is a device layer, and it sits where Linux puts it.** `libinput` does not
*invent
a touch event for the toolkit: it translates a tap into `BTN_LEFT` and a two-finger drag into
`REL_WHEEL`, and hands the stack pointer events it cannot tell from a mouse's
(<https://wayland.freedesktop.org/libinput/doc/latest/gestures.html>). `src/wm/touch.mjs` is that
layer. A long press IS a right press; a one-finger drag IS a wheel. `src/wm/winhost.mjs` executes
the decision by DISPATCHING a real `MouseEvent` or `WheelEvent` on the element a hand would have
hit,
so the record a process receives comes off the same line of code a mouse's does. "The same behaviour
as the desktop" is therefore structural rather than promised, and the gesture vocabulary on top —
the
long press, the slop, the drag threshold — is GTK's, with GTK's numbers.

**2. The decision is pure and the execution is not.** `TouchTrack` is a reducer over samples that
reads no clock and touches no DOM, so `bench/m35-touch/probe.mjs` scores every branch of it under
plain node in milliseconds — including the edges a browser cannot cheaply reach: that a 7 px wander
is still a hold and an 8 px one is a drag, that a scroll can NEVER become a grab however long the
finger stays down, and that the synthesised press is at the LANDING point rather than at the first
sample past the slop. This is `src/fs/`'s arrangement applied to input, and for the same reason.

**3. The long press is OVERLOADED, and the overload is resolved on MOVEMENT.** A finger has one
drag, and the window body has to spend it on scrolling — it is the only scroll a finger has. That
takes the press-drag away, and a press-drag is not optional: it is the rubber band, a row dragged
between two windows, and every stroke in `paint`. So a hold that lifts without moving is a menu and
a
hold that moves is a grab. Android resolves the same conflict the same way round and so does GNOME
Files. **The menu fires on the LIFT and not at the threshold**, which costs a reader feedback during
the hold — real, and this shell has nothing to draw a ring with — and buys the absence of a
dismissal path, a second state bit, and a popup that flickers up under a finger reaching for a drag.
`bench/m35-touch/probe.py`'s `long-press-off` control is what makes the cost visible: it moves three
clauses and not two, because a threshold no reader can reach takes the rubber band with the menu.

**4. The phone LAYOUT is the phone shell's answer, and it is an ASK.** Phosh maximizes every
toplevel and makes the window list the way between them. The host asks for `WST_MAX` through
`askState`, the kernel answers, `Win.setState` renders it — constraint 226's rule, and the reason
`onState` exists: a page that set the state itself would be a second authority on it. **The test is
about the SCREEN and never about one window's request**, which is constraint 372 and was learned the
expensive way: the per-window form took out M16's entire subject, and a desktop reader who opens a
window bigger than the screen is right to get it clamped rather than maximized.

**5. The on-screen keyboard is a separate client, as it is on Linux.** `squeekboard` and `maliit`
are processes that inject through the compositor, not features of the toolkit. Here it is page-side
by D39's division, and it is one 1x1 `textarea` per window whose value is cleared on every event and
never read as text — xterm.js's helper textarea, which is the only arrangement a browser offers. It
is NOT gated on `isCoarsePrimary`: a reader docks a keyboard or rotates a tablet, and `matchMedia`
answers at construction time, which is the one moment that says nothing about the rest of the
session. The gate is on where focus goes, asked per focus in `#focusKeyboard`, and it is asked live.

**6. Input and layout are INDEPENDENT questions, asked separately.** `isCoarsePrimary` is about the
pointer and `screenMustFill` is about the work area, and conflating them is a defect in both
directions: a tablet wide enough to float windows still needs the long press and the touch scroll,
and a narrow browser window on a desktop should get the phone layout and keep its mouse. That second
case is correct rather than a side effect, and it is what makes the layout half testable without a
touchscreen.

**What it cost.** Four new counters on `WinHost.stats` that exist only so a run can tell a finger
from a mouse — because the whole design is that nothing downstream can. A clause about a MOUSE must
read `rightPresses` minus `touchMenus`, which is stated at the counters and in constraint 367. And
one `!important` in the Aero sheet, for the grips, because `src/wm/window.mjs` writes their extent
inline so a host without the skin is still resizable.

## D49 — the screen saver is a PROCESS and the idle count is the KERNEL's; the loading screen is the page's

**The question.** The ask was "implement screensaver and loading screen for web-os". A screen saver
has to cover the taskbar, which `WST_MAX` is clamped out of, and something has to notice the desktop
went idle — and a process cannot see input that is not its own window's. So: page-side shell chrome
beside `src/wm/taskbar.mjs`, or a process plus whatever the kernel has to publish for it?

**The decision.** A process. `/usr/bin/screensaver` polls `/proc/idle`, which the kernel writes from
`WinMgr.feed`, and takes a `WROLE_SCREENSAVER` window when the count crosses its own timeout. The
LOADING screen is the opposite call and goes page-side, in `www/index.html`.

*Evidence: judgement, on this repository's own stated rule, plus one measurement that chose the
mechanism's shape.* The ask had two readings that lead to different mechanisms, so it was put to the
owner before either was built (`docs/PRACTICES.md` P23), and they chose the process.

**Why a process, and it is `CLAUDE.md`'s architecture rule rather than a preference.** *"The shell
is
a userland client of the same ABI — with one stated exception."* That exception is the taskbar, and
it exists because cross-process window ENUMERATION is a privilege no ordinary client may have. A
saver needs no such thing: it needs to know the desktop is idle, and to cover it. D43 is the
precedent pointing the same way — the desktop's icons were page-side chrome and became a
`files --desktop` process once nothing required them to be chrome.

**The split between the two halves is X11's, not invented.** The X server counts idle time because
it
is the one place every input event passes through, and MIT-SCREEN-SAVER publishes that count to a
client as `XScreenSaverInfo.idle`
(<https://www.x.org/releases/X11R7.7/doc/scrnsaverproto/saver.html>); xscreensaver is then a daemon
that polls it (xscreensaver(1)). `WinMgr.feed` is that one place here. So the kernel counts and
knows
nothing about screen savers, and the TIMEOUT stays in the program — `src/wm/chords.mjs`' rule, that
not every number is a fact the two sides must agree on.

**What that cost the ABI, and what it did not.** One role, `WROLE_SCREENSAVER`, which the kernel
enforces: unique, un-owned, un-minimizable, the whole surface rather than the work area, and pinned
to the end of the stack. **No syscall was added.** The idle count is a read of `/proc`, which is
what
`cat` does, so the program holds no privilege `winopen` does not — and `inWindowList` being an
inclusion list (`role === WROLE_NORMAL`) meant the taskbar, Alt+Tab and `appFrames` excluded the new
role with no edit at all, which is the shape that rule was written for.

**Rejected: page-side chrome.** Faster and smaller — one more module under `src/wm/` beside the
taskbar, no ABI change, no kernel edit, idle measured in `WinHost` where browser events already
arrive. (The path is written as a directory on purpose: `scripts/check_links.py` resolves every
backticked path under `src/`, and a rejected design has no file to resolve to.) It was rejected
because
it widens the taskbar's stated exception for a thing that does not need it, and because a saver
drawn
by the page would be the one full-screen surface in this system that is not evidence for the
boundary.

**One measurement chose the mechanism's SHAPE, and it is the entry worth keeping.** The obvious idle
clock is "time since the last syscall". Under that design the saver's own repaint — a `win_draw`
every frame — resets the clock it is waiting on, so a blanked saver survives **0 of 1,000 frames**
(`bench/m38-screensaver/probe.mjs --control idle-from-any-syscall`, constraint 456). Nothing throws
and `/proc/idle` reads correctly throughout. The clock is therefore fed by input RECORDS at
`WinMgr.feed` and by nothing else.

**And the loading screen went the other way for a reason that is not symmetry.** It covers the gap
between `diag.open = false` and the desktop arriving, which is a gap in the PAGE's own lifetime:
there is no kernel for part of it, no `/usr`, and no process that could draw. A process cannot cover
the moment before processes exist. Constraint 458 carries the placement rules, of which the
load-bearing one is that it is raised only after `requireIsolation` has already returned true — a
cover over a refusal is a cover over the only thing a reader has.

**What is owed rather than guessed at.** There is no inhibit: freedesktop publishes
`org.freedesktop.ScreenSaver.Inhibit` and X11 has `XScreenSaverSuspend`, so a video player can say
"not now", and nothing here can — a reader watching `doom` stand still will be blanked. Adding one is
a decision about the ABI (a syscall, or a file a process writes) and not an addition to the program,
so `MILESTONES.md` M38 records it as owed. There is also no lock: a screen LOCKER would be making a
security claim this project cannot honour, the realm lockdown being hardening and not a security
boundary.
