# The ABI

**75 specified calls, and 65 realised.** §Two counts re-runs either one and carries the identity
that ties them together.

The **specified** set is the calls this document gives args, a return and an errno set, with the
address of each:

| group | address | calls |
|---|---|---|
| Process | `:175-183` | 12 |
| fd | `:187-199` | 14 |
| path | `:208-214` | 19 |
| IPC | `:235-241` | 7 |
| host | `:253-297` | 22 |
| the menu | `:639` | 1 |
| | | **75** |

`win_poll`, `clipboard_read` and `clipboard_write` are named in those sections as calls that **do
not exist**, and are not counted.

The **realised** surface is `SYS_NAME` in `src/abi.mjs`, **65** as of M27. `selfTest()` asserts
`SYS_NAME.length === NSYS`, that `INTS` declares exactly `NSYS` `SYS_` numbers, and that no two
share one, so the realised number cannot drift from the code.

The two sets are not nested, and the two difference sets are **data** rather than prose.

**Documented-but-absent — 14 calls**, each specified here and missing from `SYS_NAME`, by the
two-command criterion (`SYS_NAME.includes('<name>')` → `false` against a non-zero
`grep -c <name> docs/ABI.md`):

```
sigprocmask fcntl exec clock_gettime notify random
mount umount socketpair send recv shutdown shm_create shm_attach
```

**`clock_gettime` and `random` stay on this list by decision — `docs/DECISIONS.md` D45.**
`bench/m27-env/probe.py` measured a real process inside M6's stripped realm under its live CSP:
`Date.now`, `performance.now`, `crypto.getRandomValues` and `Math.random` are present and usable
there, the wall clock is this renderer's own, and `src/libos/syscall.mjs`'s `utimesNow` depends on
that. `mount`/`umount` are specified at `:214` as the design rather than a gap.

**Realised-but-unspecified — 4 calls.** `setsid`, `perform` and `chdir` this document never names;
`win_items` it names at `:649` and `:664` with no args/errno row, so it is described and not
specified.

```
setsid perform chdir win_items
```

## Two counts

```sh
node -e "import('./src/abi.mjs').then(m => console.log(m.NSYS, m.SYS_NAME.filter(Boolean).length))"
# → 65 65   the realised surface, and the assertion that the array is dense
```

**The identity is `specified = realised + documented-but-absent − realised-but-unspecified`.** A
call added to this document without a number, or given a number without a row here, breaks it. The
two sets above are the terms, so the command checks its own inputs.

```sh
node -e '
const A = ["sigprocmask","fcntl","exec","clock_gettime","notify","random",
           "mount","umount","socketpair","send","recv","shutdown","shm_create","shm_attach"];
const U = ["setsid","perform","chdir","win_items"];
const doc = require("fs").readFileSync("docs/ABI.md","utf8");
import("./src/abi.mjs").then(m => {
  const real = m.SYS_NAME.filter(Boolean);
  const bad = [ ...A.filter(n => real.includes(n) || !doc.includes(n)),
                ...U.filter(n => !real.includes(n)) ];
  console.log(real.length, "+", A.length, "-", U.length, "=", real.length + A.length - U.length,
              bad.length ? "MISCLASSIFIED: " + bad.join(" ") : "both sets hold");
});'
# → 65 + 14 - 4 = 75 both sets hold
```

**75 is not re-runnable from this document**: the calls are named in prose, so no grep recovers the
set, and the enumeration is done by hand against the six addresses above. The identity checks that
hand count.

Derived in `research/gap-03.md`, which carries the citation for every borrowed shape. This file is
normative and the research file is the evidence; where they disagree, this one is wrong and is
corrected here.

Option A does not implement all 75 in v1 — see `../MILESTONES.md` for the subset per milestone.

---

## The transport

Per process, handed over at spawn: **one 64 KiB `SharedArrayBuffer`** and **one `MessagePort`** to
the kernel worker.

```
i32[0]  SEQ       the only futex word. Only the kernel ever notifies it.
i32[1]  STATUS
i32[2]  RLEN
i32[3]  SIGPEND   pending-signal bits, checked at syscall entry
i32[4]  CALLID    per-call unique, monotonic per process, wrapping at 2^31
i32[5]  UID       so getuid() costs no syscall
i32[6]  NR        the syscall number
i32[8..15]        a0..a7. A 64-bit argument takes a (lo, hi) register pair.
i32[16],[17]      r0, r1, together an i64 return
byte 128          one variable-length argument: [u32 len][bytes]
                  so the length word is at byte 128 and the bytes start at 132
                  MAX_INLINE = 65404 B
```

**`CALLID` is a per-call identity, not the syscall number.** It lets the kernel drop a late reply
after a cancellation, which a syscall number cannot: interrupt a `read`, the caller retries `read`,
and a late reply to the first must not be mistaken for the second. The number lives in its own
word, `NR`. Packing the two into one i32 gives a 16-bit sequence that wraps about once a second
under saturation, and an aliased stale reply follows. `port.postMessage(callid)` carries the callid
as a bare number too, so the kernel compares it against the `CALLID` word and replies `-EINVAL` if
they disagree.

**The handshake.** The process does:

```js
const s = Atomics.load(ctl, SEQ)
port.postMessage(callid)
Atomics.wait(ctl, SEQ, s)
```

The kernel does the work, then `Atomics.store(ctl, SEQ, s+1)` and `Atomics.notify`.

Measured: **14–16 µs** mean, p50 10–15 µs, p95 25–30 µs. Faster than an async `postMessage` round
trip (17.3 µs), so no latency argument favours an async API.

Those figures are **one caller against an idle kernel**. M0 reproduced the mean — 15.8–16.0 µs at
N=1, on a later Chrome build — and measured what they never covered: **p99 is 200–255 µs at 16
concurrent callers and 3.06 ms at 128**, because one thread serialises every syscall.
`CONSTRAINTS.md` constraint 51 carries the curve. The p50 and p95 sit at or below the clock's 5 µs
quantum (constraint 52), so a 14 µs figure is a batch mean and never a percentile.

**The race is closed by spec, not by luck.** If the kernel replies before the process parks,
`Atomics.wait` returns `"not-equal"` immediately, on about 0.2% of calls. That fast path MUST be
handled explicitly — see constraint 7.

Shape borrowed from wanix's `CallBuffer.call`. Its CBOR body is rejected: encode/decode per
`read()` is not payable.

## Errors

**Linux single-register convention.** Error iff `r0 < 0 && r1 == -1`, and the value is `-errno`.
Not WASI's errno-plus-outparam.

**errno numbers are WASI preview1's, verbatim, 0–76.** Dense and contiguous, so they index a JS
array and a wasi-libc binary needs no translation. One extension: **`EHOSTGONE = 100`**, the DOM
object behind a host fd was destroyed. 77–99 are reserved for WASI.

**The numbers are not Linux's, so a check MUST assert the name.** `EEXIST` is **20** here (17 on
Linux), `ENOTDIR` 54, `EACCES` 2, `EROFS` 69. A clause written against a remembered number fails
over a correct refusal: M19a's first bench draft asserted 17 for EEXIST and went red on a
filesystem that had refused exactly as it owed. `errName(errno)` in `src/abi.mjs` is the one table;
`std.errnoName(r)` in `src/libos/std.mjs` is what a program calls, and it takes a negative return
directly, so there is no sign to get wrong at the call site. (constraint 306)

## No `*at` variants, no capability sandbox

Every path call takes its path in the byte region: UTF-8, no NUL, absolute or CWD-relative. WASI's
`path_open(dirfd, …)` shape is **dropped**.

**All path resolution and all permission enforcement therefore happen in the kernel**, with no
preopen-capability fallback. `ERRNO_NOTCAPABLE` is permanently unreachable and the kernel's own
check is the only gate.

---

## Process

| call | args | → | errno |
|---|---|---|---|
| `spawn` | byte region = SpawnSpec | pid | NOENT, NOEXEC, ACCES, NOMEM, MFILE, INVAL |
| `exec` | same; worker torn down, respawned | — | NOENT, NOEXEC, ACCES |
| `waitpid` | a0 pid (−1 = any), a1 flags (WNOHANG) | pid, status in r1 | CHILD, INTR, INVAL |
| `kill` | a0 pid/−pgid, a1 sig | 0 | SRCH, PERM, INVAL |
| `getpid` `getppid` `getpgid` `setpgid` | a0, a1 | pid/pgid/0 | SRCH, PERM |
| `exit` | a0 code | never returns | — |
| `sigaction` | a0 sig, a1 disp (DFL/IGN/HANDLE) | old disp | INVAL |
| `sigprocmask` | a0 how, a1 mask | old mask | INVAL |
| `sched_yield` | — | 0 (drains SIGPEND) | INTR |

## fd

`close(a0)` → 0 · BADF
`read(a0, n)` → count · BADF, INTR, ISDIR, IO, AGAIN
`write(a0, byteregion)` → count · BADF, INTR, PIPE, NOSPC, FBIG
`pread` / `pwrite` — add a (lo, hi) offset, add SPIPE
`seek(a0, offlo, offhi, whence)` → newoff · BADF, SPIPE, INVAL, OVERFLOW
`fstat(a0)` → 64-byte Filestat in the byte region · BADF
`fsync(a0)` → 0 · BADF, IO
`ftruncate(a0, lo, hi)` → 0 · BADF, INVAL, IO
`dup(a0)` / `dup2(a0, a1)` → fd · BADF, MFILE
`fcntl(a0, cmd, arg)` — GETFL/SETFL only (O_NONBLOCK, O_APPEND) → val · BADF, INVAL
`ioctl(a0, req, arg)` → 0 or a value · BADF, NOTTY, INVAL, PERM, SRCH
`poll(nfds, byteregion = nfds × {i32 fd, u16 events, u16 revents}, timeout_ms)` → nready ·
  BADF, INTR, INVAL

**`ioctl` carries two requests.** `TIOCGPGRP` returns the foreground pgid and `TIOCSPGRP` takes it
in `arg`. Every other request answers INVAL. `arg` is a register and not a byte region: both
requests carry one integer, as `tty_winsize_set` does. A request needing a record would use the
byte region, and none exists yet.

## path

`open(flags, mode)` → fd · `mkdir(mode)` · `rmdir` · `unlink` ·
`rename` (two paths, NUL-joined) ·
`readdir(fd, cookie)` → packed `{u64 ino, u8 type, u8 nlen, char[]}` records, cookie in r1 ·
`symlink` (two paths) · `readlink` → len · `link` ·
`stat` / `lstat` → Filestat · `chmod(mode)` · `chown(uid, gid)` ·
`utimes(atime_ns, mtime_ns)` · `truncate(lo, hi)` · `statfs` · `realpath` ·
`mount(src, type, dst, optsB)` / `umount(dst)` — longest-prefix table, `/` always OPFS

**M3: neither mount call is implemented, and that is the design rather than a gap.** The table is
static at boot, so a process cannot mount at all — the narrowest form of the rule that `mount` must
never accept a caller-supplied URL (`docs/LEARNING-MODE.md` §6). When these land, `src` is a
**provider id** resolved against the committed table in `src/kernel/providers.mjs`, never a URL: a
URL gives every process an SSRF primitive aimed at the browser's network position, which M6 deletes
`fetch` from the process realm to prevent.

`statfs`'s path is **optional**: an empty byte region means the root mount, and a path names the
mount that owns it. Ignoring the path would make `statfs("/proc")` report the OPFS volume's numbers.
**The stub sent no path at all until `src/bin/debugfs.mjs` needed one**, so every mount but the root
was unaskable from userland and this paragraph described a capability no program could reach —
`src/libos/syscall.mjs`'s `statfs(path)` now forwards it. An empty string is the root deliberately:
the kernel's discriminator is the request's byte length, so inventing a refusal in the stub would be
one side disagreeing with the other about what was asked.

**`/proc/fsstat`** publishes the durable volume's own state: the superblock's generation and slot,
the journal's sequence span and what replay did with its tail at mount, the live inode counts, and a
table of blob-per-inode. Two tenses in one file, and the `boot` key prefix is the whole rule — a
`boot` key is what this boot found on disk, every other key is now, and `bootinodes`/`inodes` is the
pair fsck compares. The state lives in `src/fs/superblock.mjs` and `src/fs/journal.mjs`, which are
**pure**, so it is rendered at the kernel edge off `Store`'s fields rather than by a codec that
reaches for storage. The blob table's row cap is derived from `MAX_INLINE` and published as
`blobslimit`, `TRACE_RENDER_LIMIT`'s rule. It does not publish which **device** the volume is on
(constraint 364).

Longest prefix is taken on **component boundaries, not on the string**. `/usrlocal` is not inside
the `/usr` mount.

errno set: NOENT, NOTDIR, ISDIR, EXIST, NOTEMPTY, ACCES, PERM, NAMETOOLONG, LOOP, XDEV, ROFS,
NOSPC, INVAL, MFILE, IO, BUSY, NODEV

## IPC

`pipe2(flags)` → rfd in r0, wfd in r1 · NFILE, MFILE, INVAL
`socketpair(flags)` → same, bidirectional, datagram-framed
`send(fd, byteregion, flags)` → count · PIPE, BADF, NOTSOCK, MSGSIZE, INTR
`recv(fd, n, flags)` → count · BADF, NOTSOCK, INTR, AGAIN
`shutdown(fd, how)` → 0
`shm_create(bytes)` → shmid (a separate growable SAB, via `maxByteLength`)
`shm_attach(shmid)` → 0 · NOMEM, INVAL, SRCH

**A pipe holds 65536 B**, declared once as `PIPE_CAPACITY` in `src/abi.mjs`. The number is just
above `MAX_INLINE` (65404), so one maximal write fits in an empty pipe and a caller never splits a
write it was allowed to make.

**No write is atomic, at any size.** POSIX guarantees a write under `PIPE_BUF` is indivisible; this
implementation does not. A write exceeding the remaining space blocks until a reader drains it, and
a write larger than the capacity makes progress in pieces rather than deadlocking.

## host

`clock_gettime(clkid)` → ns i64 · INVAL
`clock_nanosleep(ns, flags)` → 0 · **INTR**
`random(n ≤ 65536)` → bytes; above 65536 returns INVAL, because `crypto.getRandomValues` throws
`QuotaExceededError` past that
`env_get(nameB)` → the value's length in r0, the value in the byte region · INVAL (a malformed name:
empty, a NUL, or an `=`), NAMETOOLONG, **ENOENT** (not set)
`env_set(flags, nameB NUL valueB)` → 0 · INVAL (a malformed name, an undecodable pair, or an unknown
bit in `flags`), NAMETOOLONG (the name), **E2BIG** (the value), **ENOMEM** (`ENV_MAX` entries
already, and this would be a new one), ENOENT (`ENV_REMOVE` on a name that is not set).
`flags` carries `ENV_REMOVE` and nothing else; with it set the byte region is the name alone.
The bounds are `ENV_NAME_MAX` 255, `ENV_VALUE_MAX` 4096 and `ENV_MAX` 64 in `src/abi.mjs`, and
**nothing is truncated** — a silently shortened `PATH` is the defect, not the protection.
**ENOENT and not an empty answer for an unset name**: `export FOO=` sets `FOO` to the empty string,
a different state from `FOO` being unset, so a zero-length reply must not stand for both.
**The environment is kernel-held, keyed by pid, and a child gets a copy taken at spawn** (POSIX's
contract), so `spawn`'s record carries no `envp` field. `teardown` releases it, and
`/proc/<pid>/environ` is the only route to the whole of it — there is no `environ` call.
`win_create(w, h, owner, flags, x, y, titleB)` → **fd** in r0, **winid** in r1 · MFILE, ENOENT,
INVAL, NAMETOOLONG
`win_destroy(fd)` → the number destroyed in r0, their winids as u32 in the byte region · BADF, INVAL
`win_set(fd, what, …)` → 0 · BADF, INVAL, **EHOSTGONE**
`win_surface(fd, w, h)` → 0 · BADF, INVAL, **ENOMEM**, **EHOSTGONE** — `w` × `h` device pixels,
allocated by the kernel
`win_draw(fd, nops, byteregion = nops × 32 B)` → 0 · BADF, INVAL, **EHOSTGONE** — and, for a
`DL_BLIT` in the list, **ENOTSUP**, **ENOENT**, **EBADMSG**; see §A `DL_BLIT` is validated five ways
`win_raise(fd)` → 0 · BADF, INVAL, **EPERM** (a modal blocks it), **EHOSTGONE**
`win_poll` does not exist, and that is the design: the fd `win_create` returns is read with
`read(2)` and waited on with `poll(2)`
`dataobj_create(offerMask)` → **fd** in r0, the offer the kernel settled on in r1 · INVAL, EMFILE
`dataobj_set(fd, format, flags)` → bytes written, payload in the byte region · BADF, INVAL,
**NOTSUP** (never offered), **PERM** (published, therefore sealed), **FBIG**, **NOMEM**
`dataobj_get(fd, format, offset)` → this chunk's count in r0, the format's **total** length in r1 ·
BADF, INVAL, **NOTSUP**, **ENOENT** (offered, not yet written)
`dataobj_offer(fd, where, winfd, effects)` → 0 · BADF, INVAL, **PERM** (no button down), **BUSY**
(one drag at a time), **EHOSTGONE**
`dataobj_open(where, winfd)` → **fd** in r0, the object's offer in r1 · INVAL, **ENOENT** (empty
clipboard, or no uncollected drop), EMFILE
`clipboard_read` / `clipboard_write` **do not exist**: they took bytes with no format tag, which is
the ABI defect `docs/designs/REVIEW-FINDINGS.md` §2 named (constraint 240)
`notify(specB)` → id · ACCES
`tty_get(fd)` / `tty_set(fd, termiosB)` — ICANON, ECHO, ISIG, VMIN, VTIME, VINTR, VQUIT, VSUSP ·
NOTTY, BADF, INVAL
`tty_winsize_get` / `tty_winsize_set(fd, rows, cols)` — a set on the master raises **SIGWINCH** on
the slave's foreground pgrp
`pty_open()` → master in r0, slave in r1

### The window group (M7)

**Three calls, numbers 48, 49 and 50**, appended and never renumbered. Everything a window says
comes back through `read(2)` on the fd and everything it shows goes out through `write(2)`, so
there is no `win_read`, no `win_poll` and no `win_write`.

**`win_create` returns both an fd and a winid, and it needs both.** The fd is what the process
waits on: a process has one futex word and one outstanding call, so a bare winid would leave a
process holding two windows unable to be woken by either (constraint 42). The winid is what another
process names to parent a window onto this one. `owner` MAY name a window in another process, must
name a live one, and ENOENT says so.

**`win_destroy` returns the list of winids it destroyed**, oldest ancestor first, and closes the
caller's fd. Destroying a parent destroys its children, so one call closes several windows, and a
caller told only "ok" would keep fds for windows the kernel has forgotten.

**A window event is a 16-byte record**, `WEV_*` in `src/abi.mjs`, one codec shared by the kernel
that writes it and the libos that reads it. Fixed width, because a read that could split a record
would make one key press two readiness edges: the kernel floors every window read to a whole number
of records and answers **EINVAL** — never a short read — for a buffer too small for one.

| type | carries |
| --- | --- |
| `WEV_KEY` | two kinds, told apart by `a`. Bytes: `a` is the length 1–4, `b` the bytes, little-endian. A keysym: `a == 0` and a `WKEY_*` in `c` (M18, below). `mods` carries SHIFT/CTRL/ALT/META for a reader that wants them, never for deriving the byte |
| `WEV_RESIZE` | `a` = columns, `b` = rows. Cells and not pixels, because a terminal needs it for `tty_winsize_set`; the pixel box is published in `/proc/<pid>/win/<winid>` |
| `WEV_CLOSE` | the X button was pressed. M7 delivers it and the frame still goes; M9 lets the process refuse |
| `WEV_FOCUS` | `a` = 1 entering, 0 leaving |
| `WEV_DESTROYED` | `a` = the winid that went. The last record a destroyed window holds, so a process whose window another process destroyed learns why rather than reading a bare errno |
| `WEV_DRAG_ENTER` / `WEV_DROP` | M10. `a`, `b` = the position in the window's own unit — surface pixels for a surfaced window, cells for a text one (constraint 248) — and **`c` = the offer mask**, so a target can decide whether it accepts before any bytes exist |
| `WEV_DRAG_LEAVE` | the pointer left. No payload: a target that got a `WEV_DRAG_ENTER` must get this, or its highlight never goes away |
| `WEV_DRAG_DONE` | to the source's window: `a` = the effect that took place (0 for nothing), `b` = the target winid or 0. Without it a move source cannot know whether to delete the original |
| `WEV_CLIENT` | M16. `a`, `b` = the client content box in device pixels, the unit `win_surface` takes; `c` = the device-pixel ratio in `DPR_FIXED_ONE` units, a process having no other route to it. Not `WEV_RESIZE`: that one carries cells, and a reinterpretation would resize a terminal's grid to 640×440 columns |
| `WEV_WHEEL` | M17. `a` = the x delta, `b` = the y delta, both signed, `c` = the aim point packed by `packWheelPoint`. **Deltas and point are in the window's own unit**, never device px: surface pixels for a surfaced window, cells for a text one (constraint 248). **A positive `b` scrolls toward the end of a list**, the DOM's sign; `wheelAt` restores it with `\| 0`, because a scroll up read with `>>> 0` is four billion (constraint 225). `mods` carries `WWHEEL_PAGE` for a delta in pages and `WWHEEL_COALESCED` when the record sums more than one notch |

**The queue is bounded and the overflow is defined**: `WIN_EVENT_CAP` records per window, the
newest dropped and counted, published as `dropped` in `/proc/<pid>/win/<winid>`. That is M1's
per-fd event budget (constraint 42), charged against the fd that caused it, so a window nobody
reads does not starve the same process's pipe.

**Two event types coalesce into the tail record rather than lap the queue**, counted as `coalesced`
beside `dropped`. `WEV_CLIENT` replaces the tail; `WEV_WHEEL` sums into it, so a program MUST read a
`WWHEEL_COALESCED` record as a sum or lose the rest of the gesture. Only the kernel may claim a
merge, so `WinMgr.feed` masks `WWHEEL_COALESCED` out of anything the page posts. `queued` counts
events offered, so a merged notch does not raise it and a host MUST NOT read `offered - queued` as
notches lost.

**A kernel-authored event type posted by the page is refused and counted** (`forgedKernelEvents`):
`WEV_STATE`, `WEV_ITEM` and `WEV_CLIENT`. A wheel is absent from that list because the page is its
only honest source, so the bit the kernel owns there is masked instead.

**`/proc/<pid>/win/<winid>` is a file**, named by winid and not by fd: a window may be held on
several fds through `dup`, and an owner in another process has no fd for it at all. Each file
publishes the fds that do reach it.

**`EHOSTGONE` is the window's hangup** (constraint 159): a read after the destroy notice, and
every write, answer it. ENXIO is gone with `/dev/console`.

### The surface (M8)

**The kernel owns it and a process draws by sending commands.** `win_surface` asks for `w` × `h`
device pixels; the kernel allocates, accounts and may revoke them, and the process holds only
integers (constraint 15). `win_draw` carries a display list in the byte region it already has: one
syscall per batch, not one per operation.

**A transferred `OffscreenCanvas` was measured and rejected.** It arrives at neither a spinning
process nor one parked in `Atomics.wait`, the state a process is in during the very syscall that
would carry it. `bench/m8-surface/probe.py` is the measurement, constraint 219 the record and
`docs/DECISIONS.md` D31 the choice.

**A display-list op is 32 bytes**, `DL_*` in `src/abi.mjs`, one codec shared by the process that
writes it, the kernel that counts it and the page that replays it: a u16 op, a u16 flags, six i32
arguments and a reserved word. `DL_MAX_OPS`, how many fit in one call, derives from `MAX_INLINE`,
and the libos splits a longer list rather than refusing it.

| op | arguments |
| --- | --- |
| `DL_CLEAR` | `a0` = rgba. The whole surface, filled and not cleared, so a process that asked for opaque white gets no transparency |
| `DL_FILL_RECT` | `a0..a3` = x, y, w, h; `a4` = rgba |
| `DL_STROKE_RECT` | `a0..a3` = x, y, w, h; `a4` = rgba; `a5` = line width |
| `DL_LINE` | `a0..a3` = x0, y0, x1, y1; `a4` = rgba; `a5` = line width |
| `DL_TEXT` + `DL_TEXT_DATA` | M15. The header is `a0`, `a1` = x, y (top-left), `a2` = px size, `a3` = the byte length, `a4` = rgba, with `DLT_BOLD` / `DLT_MONO` / `DLT_RIGHT` / `DLT_CENTER` in flags; then `ceil(len / 24)` `DL_TEXT_DATA` records carrying the UTF-8 in `a0..a5` as little-endian words. A record is 32 bytes and a string is not, so the run is a header plus continuations. A header whose data is missing is refused whole, because half a filename reads as a filename (constraint 293) |
| `DL_BLIT` | M23. `a0`, `a1` = the destination's top-left in surface px, **signed** — a scrolled list draws a row at a negative y; `a2` = a **data-object fd** whose `DOBJ_BITMAP` payload holds the pixels; `a3..a5` unused and written zero. **There is no destination w/h**: the extent is the payload's own `BMP_W`/`BMP_H`, so a caller wanting a 32×32 thumbnail decodes at 32×32, and at `cell × dpr` for a dpr-2 surface using the ratio `WEV_CLIENT` handed it (constraint 319). `encodeBlit(fd, x, y)` and `blitFdOf(op)` are declared inverses and the only two places `a2` is spelled; the kernel's validator and `src/wm/surface.mjs` read them. Pixels MUST NOT travel inline: six i32 arguments is six pixels, worse than one `DL_FILL_RECT` each (constraint 317) |
| `DL_CLIP` | M17. `a0..a3` = x, y, w, h in surface px, like every other display-list coordinate. It intersects, as a canvas clip does, so two viewports in one batch need a `DLC_RESET` between them; `flags & DLC_RESET` drops the clip instead and ignores `a0..a3`. **It is the first op that outlives itself**, so `replay` resets the clip at the top of every batch: a clip left set by batch N would make batch N+1 draw nothing, which a reader sees as a window gone blank with no error |

**Every colour is `0xRRGGBBAA`**, and `src/abi.mjs` renders it for both consumers: `cssColor` for a
canvas (alpha 0–1) and `pixelColor` for a pixel read back with `getImageData` (alpha 0–255). The
two APIs disagree about alpha, and a check that rendered the colour itself reported four correct
pixels as four failures (constraint 224).

**The arguments are signed; the colour slot is read unsigned.** A rectangle may start off the left
edge of a surface, and `0xRRGGBBAA` with alpha set is negative as an i32.

**A `DL_CLIP` that names no reachable pixel is refused, whole batch, EINVAL**: `w <= 0`, `h <= 0`,
or a rectangle entirely outside `win_surface`'s extent. The check runs before anything is drawn and
before the batch is charged. A partially off-surface clip is accepted deliberately — a list view MAY
name a viewport that overhangs — so containment is not required and the far edge is exclusive. A
reset is not rect-validated. A window with no surface answers EINVAL without the clip rect being
inspected.

**A `DL_BLIT` is validated five ways and each answers its own errno**, whole batch, before anything
is drawn — the rule a malformed text run already gets (constraint 293), because a single "it
refused" passes for a refusal for the wrong reason:

| errno | when |
|---|---|
| **EBADF** | no such fd, and a negative fd |
| **EINVAL** | an fd on something that is not an `F_DATA` |
| **ENOTSUP** | the object never offered `DOBJ_BITMAP` |
| **ENOENT** | offered and never written |
| **EBADMSG** | present, and `decodeBitmap` refuses the bytes against their own header |

**`EBADMSG` is 9**, WASI preview1's number and not Linux's (constraint 306). Each fd is resolved
once per batch, so one sprite drawn N times costs one fetch, and the bytes handed to the page are a
view of the kernel-owned payload rather than a copy. The kernel validates with `decodeBitmap` and
never with an image decoder: a format parser over untrusted bytes in the only privileged realm is
the direction M6 exists to reverse (`docs/DECISIONS.md` D42).

**`WEV_POINTER` is how a surface is reached**: `a` and `b` are x and y in surface pixels, `c` is the
button mask, and `mods` carries `WPTR_DOWN` / `WPTR_UP` / `WPTR_MOVE` beside the keyboard
modifiers. A move is sent only while a button is down, because a hover would overflow the window's
256-record queue in about a second (constraint 223). **M18 added `WPTR_CLICK2` and `WPTR_CLICK3` to
the same field, on the down record only** — see below.

**One content mode per window**: `write(2)` on a surfaced window is EINVAL, because the page has
replaced the text widget with a canvas and cells have nowhere to go (constraint 221).

### Modality and the close (M9)

**`win_set(fd, WIN_SET_MODAL, scope, mode)` sets two axes**, because an owned window is two things
at once (constraint 227). `scope` says which windows are affected, `mode` what happens to them. A
window with no owner may not be window- or app-modal, and `win_set` answers EINVAL rather than
storing a modality no rule covers.

| scope | affects |
| --- | --- |
| `WMODAL_NONE` | nothing |
| `WMODAL_WINDOW` | its owner, and the owner's ancestors |
| `WMODAL_APP` | every window of the owner's process — not the dialog's |
| `WMODAL_SYSTEM` | everything outside the modal's own subtree |

| mode | behaviour |
| --- | --- |
| `WMODE_MODELESS` | ordinary; an owned window that happens to have an owner |
| `WMODE_PASSIVE` | rides up with its owner, blocks nothing — a tooltip |
| `WMODE_RENDER_ABOVE` | rides up with its owner, blocks nothing — a palette |
| `WMODE_BLOCKING` | rides up and refuses the raise, and its scope's windows get no input |

**`win_raise(fd)` is a syscall because the kernel owns the stack.** It answers **EPERM** when a
modal blocks the window — a rule, not a transient, so there is nothing to retry — and `win-blocked`
tells the page which window refused, so a click that does nothing can be explained. On a grant the
kernel posts `win-stack` with the whole order, bottom first: the page renders it and never decides
it (constraint 226, `docs/DECISIONS.md` D32).

**Input to a blocked window is suppressed** — keys, pointers and (since M17) wheels. A resize, a
focus change, a close request and a destroy notice still arrive; a window that missed them would be
wrong about the world once the modal went away. `/proc/<pid>/win/<winid>` publishes `scope`, `mode`
and `suppressed`.

**A close is advisory.** The X posts `WEV_CLOSE` and nothing else; the frame stands until the
process calls `win_destroy`. The not-responding detector catches a process that ignores it
(constraint 228).

### The data group (M10)

**Five calls, and the clipboard and a drag are one object published to two places.** `create` and
`set` fill it, `get` reads one format out, `offer` publishes it to `DOBJ_WHERE_CLIPBOARD` or
`DOBJ_WHERE_DRAG`, and `open` takes an fd onto whatever is at `DOBJ_WHERE_CLIPBOARD` or waiting at
`DOBJ_WHERE_DROP`. One enum serves both directions and each call refuses the other's value by name,
so a caller that confused them is told rather than answered 0 (constraint 240).

**A data object is a file description**, `F_DATA`: a kernel-owned thing a process must be able to
release, and `terminate()` runs no cleanup, so the fd table's existing refcount and teardown sweep
free it and a process still holds only integers (constraints 15, 241). **`read(2)` and `write(2)`
on one are -EINVAL.**

| format | carries |
| --- | --- |
| `DOBJ_TEXT` | UTF-8 |
| `DOBJ_PATHS` | Windows' CF_HDROP as this filesystem spells it: absolute paths, NUL-separated, no trailing NUL |
| `DOBJ_PNG` | opaque PNG bytes |
| `DOBJ_JPEG` | opaque JPEG bytes |
| `DOBJ_GIF` | opaque GIF bytes |
| `DOBJ_WEBP` | opaque WebP bytes |
| `DOBJ_BITMAP` | `[u32 w][u32 h]` then RGBA8 rows, top row first. The one image format a display list can draw — **by `DL_BLIT`, which names the object by fd**, since M23. Before that op existed the only route was one `DL_FILL_RECT` per pixel, which is 256 records for a 16×16 icon |

**The four encoded formats are OPAQUE TO THE KERNEL and decoded by whichever process holds the fd.**
`DL_BLIT` validates with `decodeBitmap` and nothing else, so the kernel learns no image format
(constraint 293's rule for a text run, applied unchanged). A process turns one of them into pixels
with `createImageBitmap`, which is present in a locked-down realm and settles **only in an awaited
turn** — never while parked in a syscall and never while spinning (constraint 318, D42). It then
writes a `DOBJ_BITMAP` payload and blits that.

**There is no `DOBJ_SVG`, and the reason is a measurement rather than an omission.**
`createImageBitmap` refuses an SVG document in both engines — "The source image could not be
decoded" in Chrome 157, "The image could not be decoded" in Firefox — and naming the MIME type
changes no answer. Drawing one would need a path op the display list does not have. The runs are
`bench/img-formats/results-headless.json` and `results-firefox.json`; `src/share/logo.svg` ships as
the case a program must refuse out loud.

**The offer is a bitmask, declared at create and never widened**, travelling in a register and in
an event record's `c` field, because a drop target must decide whether it can accept during the
gesture, before any bytes exist. `fmtBit` / `fmtsOf` / `fmtName` in `src/abi.mjs` are the one
packing. The table is closed rather than registerable, a departure from the review that asked for
this and recorded as one (constraint 240).

**Publishing seals**, so `dataobj_set` afterwards is -EPERM: two processes reading one object must
not be shown different bytes (constraint 242).

**A payload larger than one byte region is written with `DOBJ_F_APPEND`** and read back by looping
on an offset against the total in r1 — `write(2)`'s short-count contract, both directions
(decision 4). `DOBJ_MAX_BYTES` is the object's ceiling (-EFBIG) and `DOBJ_BUDGET_BYTES` the
system's (-ENOMEM): two facts, two errnos (constraint 246).

**The drag session is the kernel's, and the page reports only where the pointer is.** `drag-at` and
`drag-drop` are page messages, not syscalls: the kernel resolves them to a target, refusing a window
a modal blocks, and posts `win-drag`, `win-drag-target` and `win-drag-end` so the page renders a
target it was handed. **There is no `DRAG_OVER`**, on queue arithmetic: 256 records is about a
second of motion samples and `push` drops the newest, which would be the drop itself (constraint
243). A drag needs a button the kernel saw go down (-EPERM otherwise), there is one at a time
(-EBUSY), and it is bounded by idle time rather than by its own age (constraint 244).

**The payload outlives its source.** The clipboard slot holds a reference, so
copy-then-quit-then-paste works; a live session holds one, so a source that dies mid-drag still
delivers. A drop is retained only if its event queued, and is collected exactly once
(constraints 241, 245).

**`/proc/dataobj`** publishes every live object, the clipboard, the session and the budget. Not
under a pid, because the clipboard outlives the process that filled it; the creator is a column
instead.

### Keys that are not bytes, and the click count (M18)

**No new syscall.** Three additions to records that already exist: a keysym space on `WEV_KEY`, a
fourth modifier bit, and two click-count bits on `WEV_POINTER`.

**A `WEV_KEY` is either bytes or a keysym, and `a` says which.** `a` in 1..4 is a byte length;
`a == 0` with `c` in 1..`WKEY_MAX` is a keysym. The two are **disjoint and exhaustive by
construction**, not by convention: `keyBytesOf` answers `[]` for a keysym record and `keysymOf`
answers 0 for a byte record, `selfTest` asserts both directions over the whole table, and
`keyBytesOf(ev).length === 0 && keysymOf(ev) === 0` therefore means a corrupt record rather than a
third kind of key. Constraint 299 carries why `a == 0` was safe to pick, measured before the pick.

| keysym | `WKEY_*` |
| --- | --- |
| arrows | `LEFT` 1, `RIGHT` 2, `UP` 3, `DOWN` 4 |
| navigation | `HOME` 5, `END` 6, `PAGE_UP` 7, `PAGE_DOWN` 8 |
| editing | `DELETE` 9, `INSERT` 10 |
| the context-menu key | `MENU` 11 |
| function keys | `F1` 12 … `F12` 23 |

**Dense and from 1, with `WKEY_MAX` 23.** Dense so a reader may switch on it and a table may be
indexed by it; from 1 because 0 is what `c` holds on a key that is bytes, and a zeroed record must
not decode as a keysym. **`keysymOf` validates the range** rather than returning whatever `c` held:
a sym past `WKEY_MAX` is a record this build cannot name, so 0 makes a program fall through to its
default. `packKeyBytes` has no counterpart.

**Enter, Tab and Backspace are bytes, not keysyms.** `bytesForKey` spells them 10, 9 and 127
(`src/wm/terminal.mjs` holds that mapping), so `keysymOf` answers **0** for all three. Windows 7
binds **Backspace to Back** in a file list and that arrives as a byte, while **Alt+Left** arrives as
a keysym with `WMOD_ALT` on the record — the same verb over two mechanisms, so `www/m18.html`
drives both.

**Enter therefore cannot prove the keysym path.** Enter reaches a process on a tree where the table
does not exist, so an Enter clause is green with M18 unimplemented. The assertable claim is an arrow
moving a cursor, then Enter opening the row the arrow reached (constraint 299).

**`WMOD_META: 0x8` is the fourth modifier**, beside `WMOD_SHIFT` 0x1, `WMOD_CTRL` 0x2 and
`WMOD_ALT` 0x4. Named META because `KeyboardEvent.metaKey` is what the page reads, and which
physical key sets it differs by platform while the bit does not. The `mods` namespace is asserted as
one table in `src/abi.mjs`'s `selfTest` — `WPTR_*`, `WMOD_*` and `WWHEEL_*` together — because three
separate pairwise assertions let a third sub-table collide with either, unseen.

**`WPTR_CLICK2: 0x80` and `WPTR_CLICK3: 0x100` ride the down record and nothing else.** The count is
the platform's, from the browser's `event.detail`: a program that timed two presses itself would
disagree with every other application on the machine. Down only, because `detail` is meaningful on a
double-click's up record too and a program reading both would open a row twice for one gesture.
There is no `WPTR_CLICK4`.

**The count must be read off the event that carries it.** `pointerdown.detail` is **0 in both
engines** and only `mousedown` carries the platform's count — measured, constraint 300 — so a host
that builds the down record from a pointer event delivers no click count to any program, with
nothing thrown anywhere.

### The hover, the cursor, the ellipsis and the advance table (M19)

**One new `win_set` selector and no new syscall.** Everything else is an addition to a record that
already exists, plus one generated `/dev` row.

**`WPTR_LEAVE: 0x200` is a `WEV_POINTER` whose `mods` is exactly that bit.** Exclusive of
`WPTR_DOWN`, `WPTR_UP` and `WPTR_MOVE`: `WinMgr.feed` refuses a record carrying a leave and any of
the three and counts it in `badPointer`, because the two readings of such a record differ and
neither is safe to pick. **`a` and `b` are not a usable position on a leave**: the event fires
outside the surface, so the page sends 0/0 and a program MUST clear its hover rather than hit-test.
`WMOD_*` bits are permitted on the record, so the merge test compares the full `mods` word
(constraint 304): masked equality would let a following hover swallow the leave.

**A hover is defined by what it is not.** A buttonless move is `mods = WPTR_MOVE` with `c = 0`,
where `c` carries `event.buttons`; the kernel's test is
`!(mods & (WPTR_DOWN | WPTR_UP)) && !(ev.c | 0)`, so a drag's move is excluded by the record's own
contents. A hover offered onto a tail hover replaces it and bumps `coalesced` without bumping
`queued`. 500 appended moves into a held program drop 247; tail-replaced they drop 0 — constraint
223 carries the table and the bench. `/proc/<pid>/win/<winid>` publishes `cursor:` and `leaves:`
lines beside `suppressed:`.

**`WIN_SET_CURSOR: 6`, with `a2` a `WCUR_*`.** The sixth selector, after `WIN_SET_TITLE` 1,
`WIN_SET_BOX` 2, `WIN_SET_MODAL` 3, `WIN_SET_STATE` 4 and `WIN_SET_ROLE` 5. The enum is dense,
0..`WCUR_MAX` = 7:

| `WCUR_*` | | |
| --- | --- | --- |
| `DEFAULT` 0 | `TEXT` 1 | `POINTER` 2 |
| `CROSSHAIR` 3 | `MOVE` 4 | `PROGRESS` 5 |
| `COL_RESIZE` 6 | `NOT_ALLOWED` 7 | |

**A number and never a keyword**, because `cursor` takes `url(...)` and a `url(...)` is a fetch; the
page indexes `WCUR_CSS[v]` in `src/abi.mjs` and renders no string a process handed it. The kernel
answers **-EINVAL** above `WCUR_MAX` or for a non-integer, **-EHOSTGONE** for a window whose host is
gone, and **0 with no message posted** when the value is already current, so a page-side driver must
not wait for a second message. There is deliberately no `wait`: constraint 305 carries why, and why
`DEFAULT` is 0. `src/libos/syscall.mjs` has no stub for the selector, so no program reaches it yet.

**`DLT_ELLIPSIS: 16` makes `DL_TEXT`'s `a5` a maximum run width, in surface px.** Read only under
the flag, 0 when absent. **The renderer truncates and a program MUST NOT pre-cut**: the renderer
has the real font, and a program's own cut would be taken on a summed width, high by up to 8.555%
(constraint 302), which truncates text that fits. `encodeTextRun(text, {…, maxWidth})` writes the
field. `src/bin/files.mjs` emits the limit on every cell; **`src/wm/surface.mjs` does not honour
it**, so a long name still overflows its column.

**`/dev/advance` publishes the advance table as data, not as a measuring capability.** 31,613 B of
text, mode `0o444`, **not volatile** — the table cannot change while the kernel runs, so it
publishes its real size and a `stat` then a `read` agree, letting a program size one buffer and
fill it. `ADVANCE_PATH` names it; `decodeAdvances(text)` answers a table or **null**;
`advanceWidth(table, str, {size, flags})` answers px or **null**. Exact under `DLT_MONO`, a strict
upper bound otherwise, null for an unpriced size or a non-ASCII character — constraint 302 carries
the measurement and what it permits. `advanceKey(flags)` names the four variants
(`ui`, `ui-bold`, `mono`, `mono-bold`); `ADV_CP_MIN`/`ADV_CP_MAX` are 0x20..0x7e. It adds no
capability to a process realm (constraint 41): a program reads numbers measured once and cannot ask
for one that was not.

**`TEXT_SIZES` is the declared set, in surface px: `(10, 11, 12, 13, 15, 17, 18, 20, 22, 24, 26)`.**
Surface px because that is the unit `a2` carries and the space `measureText` runs in. The renderer
accepts any positive size; **a size outside the set has no row, on purpose**, so a program drawing
at one lays out with `DLT_ELLIPSIS` alone rather than with a wrong advance. Constraint 303 carries
why the set must be declared at all, and the half-up/half-even rounding that cost one wrong set.

**These live beside `TEXT_SIZES` and not in `INTS`, so they are outside `ABI_FINGERPRINT`.** The
device's own header — family stacks, code-point range, size list — is the stale-copy gate, and
`encodeAdvances` throws rather than returning null on a table that disagrees with `TEXT_SIZES`,
because that input is the kernel's own data and a mismatch there is a defect rather than a bad read.
`UI_FAMILY` and `MONO_FAMILY` have their one definition in `src/abi.mjs`; `src/wm/surface.mjs` and
`src/wm/taskbar.mjs` still carry copies.

### The menu a process raises (M20)

| call | args | → | errno |
|---|---|---|---|
| `win_menu` | a0 window fd, a1 x, a2 y, byte region = `winItemSize(n)` of item records | rows the shell opened | BADF, INVAL, ENOENT, EHOSTGONE |

**`x` and `y` are surface px**, the unit the `WEV_POINTER` that asked for the menu carried
(constraint 223), so a right-click's own coordinates pass straight through. **Device px is
`win_surface`'s unit and `win_surface`'s alone**, and a program's own layout constants are CSS px.
They are **signed**: read with `p.ctl[A1] | 0` and `p.ctl[A2] | 0`, stored the same way, so a point
left of or above the origin arrives as a negative number. The page converts with `Surface.clientAt`,
the declared inverse of the `pointAt` that produced the point, and clamps the popup to the viewport.
Nothing here bounds them.

**The row record is `win_items`' record, reused verbatim.** `decodeWinItems` is the one definition
and the decode is the validation: a malformed region is refused whole rather than drawn as far as it
parsed.

**Four refusals, four errnos, each asserted separately** (M3's `truncate` answered ENOENT where it
owed EROFS):

| errno | when |
|---|---|
| **-EBADF** | the fd names nothing. `winOf`'s rule, unchanged |
| **-EINVAL** | the fd is not a window; or the region is longer than `MAX_INLINE`; or `decodeWinItems` refused it; or there are more rows than `WIN_ITEM_CAP` |
| **-ENOENT** | no rows |
| **-EHOSTGONE** | the window is destroyed or detached |

**A zero-length region is not a withdrawal here, which is the one place this call parts from
`win_items`.** A menu is transient and there is nothing to withdraw, so an empty list answers
**-ENOENT** and the caller can still tell it from malformed bytes. `calls.mjs` does not branch on
the empty case: `decodeWinItems` answers `[]` for a zero length and the refusal lives beside the cap
it belongs with (`src/kernel/wins.mjs`), so an in-process caller gets the same errno as a syscall.

**`WITEM_CONTEXT: 0x40` is the seventh item flag.** `selfTest` asserts `WITEM_FLAGS_ALL` is the OR
of the declared flags, so an eighth flag that forgot the mask fails under node. The bit is what
`WEV_ITEM`'s `c` carries, and it **selects which list the index is into**: `WITEM_CONTEXT` indexes
the open menu's rows and everything else indexes the published `items`. `Window.menu` holds the open
menu separately from `Window.items`.

**`itemAt(ev)` → `{ index: ev.a | 0, where: ev.c >>> 0 }`, and a dismissal is `index < 0`.**
`decodeWinEvent` takes `a` with `getUint32`, so the kernel's `a = -1` reads back as `4294967295`
without an accessor. `itemAt` is the one place that is undone (constraint 307, and constraint 225's
record). `where` is a flag word with no sign to restore, so only `index` is signed.
**`< 0` and not `=== -1`** so a second reason to close a menu with nothing chosen is another
negative value rather than a second comparison at every call site. A dismissal carries `b = 0`.

**A dismissal is reported and never swallowed**: the program is parked waiting for the answer, so
with no record it waits for a row that is never coming and Esc leaves a frozen window.
`WinMgr.activateItem` closes the menu on a choice or a dismissal and **refuses a second report
against a closed menu** — two dismissals for one menu would wake the program twice and the second
record names a gesture that did not happen. Stats: `menus`, `refusedMenus`, `menuDismissals`.

`src/libos/syscall.mjs` has the stub: `winMenu(fd, x, y, items = [])`, which encodes with
`encodeWinItems` and answers -EINVAL locally on a list the codec refuses.

### The two path calls that were implemented and unreachable (M21)

| call | args | → | errno |
|---|---|---|---|
| `utimes` | path in the byte region, a0/a1 atime ns (lo, hi), a2/a3 mtime ns (lo, hi) | 0 | NOENT, ROFS, ACCES, INVAL |
| `realpath` | path in the byte region | the canonical path in the byte region, its length in r0 | NOENT, ACCES, LOOP, NOSYS, OVERFLOW |

`SYS_utimes: 61` and `SYS_realpath: 62`, with `SYS_NAME[61] === "utimes"` and
`SYS_NAME[62] === "realpath"`. **Neither call is new behaviour; both were a missing route.**
`src/fs/vfs.mjs` has journalled and replayed `OP.UTIMES` since M2a and carries a full
symlink-resolving canonicalizer. What did not exist was a syscall number, so no process could reach
either.

**The times are nanoseconds, in two registers each, and a program MUST pass BigInt.** 2^53 ns is
104 days after the epoch, so a Number has already lost precision by the time any real clock reads it
— the i64 is not future-proofing. `msOfNs` divides to the millisecond the inode can hold and the
division **truncates toward zero**, so `stat` answers the truncated value and not the one that was
set: 1,500,999,999 ns reads back as 1500 ms. `ctime` moves to the VFS's own clock rather than to the
time that was set, which is POSIX's rule and what keeps a forged mtime detectable.

**There is no `UTIME_NOW` and none must be added.** A sentinel would give the kernel a clock the
caller cannot see and a value it can disagree with the caller about. The milliseconds-to-nanoseconds
factor is written **once on the process side**, in `utimesNow(path)` in `src/libos/syscall.mjs`,
which is what `src/bin/touch.mjs` calls. The raw `utimes(path, atimeNs, mtimeNs)` is beside it.

**Four refusals, four errnos, each asserted separately** in `bench/m21-abi/probe.mjs`:

| errno | when |
|---|---|
| **-ENOENT** | a path with a missing component |
| **-EROFS** | a read-only mount. `metaOp` decides it **before the filesystem is asked**, and `SynthFS` refuses a second time on its own — constraint 28's two layers, and both are asserted |
| **-EACCES** | no write permission on the inode, which is what `VFS.utimes` requires. The credential is **this call's argument**, never stored identity (constraint 29) |
| **-EINVAL** | a negative time. The filestat time fields are written with `setBigUint64`, so a pre-epoch time would read back as ~1.8e19 ns rather than as the time asked for. **Zero is legal** and is asserted legal |

A `utimes` on a mount with no durable state works and **journals nothing**: `/tmp` is a tmpfs,
so the time is set and no record is appended. That clause says the journal entry is the VFS's own
op and not something this handler invented.

**`realpath` returns bytes, for `readlink`'s reason.** A canonical path has no bound a register can
carry, so the answer goes in the byte region with its length in r0 under `replyBytes`'s standing
contract: a canonical path past `MAX_INLINE` is **-EOVERFLOW**, the refusal `readlink` gives. A
relative path is canonicalized against the **caller's** cwd, which `resolveMount` has applied by
the time the canonicalizer sees it, so the canonicalizer's own `cwd` default is never consulted.

**`LEXICAL_REALPATH` in `src/kernel/calls.mjs` is the one definition of which mounts get the string
transform**, held as data — `[FS_PROC, FS_DEV, FS_PROVIDER]` — so adding a generated filesystem is
adding a row. Those three cannot hold a symlink: `SynthFS.stat` throws EIO on a link rather than
following one, and `procfs` publishes a plain file where Linux has a symlink. The lexical arm still
pays a `stat`: a generated filesystem that ever grew a symlink answers EIO there instead of
returning a wrong path with no error, and a missing component becomes the ENOENT that POSIX
requires and a string transform cannot give.

**A mount that is not on that list and has no canonicalizer of its own is -ENOSYS, not answered
lexically.** Today that is `/tmp` alone. `TmpFS` forwards `symlink` to a real VFS, so a lexical
answer for a path under `/tmp` would be the wrong path returned with no error. ENOSYS and not
ENOTSUP, because ENOSYS is this file's answer for an operation a kind does not carry
(`ftruncate`, `perform`). Closing it is a two-line `realpath` forward on `TmpFS`, beside its
`readlink` forward.

**Cross-mount traversal is resolved** (constraint 329). A symlink's absolute target is a path in the
whole namespace and is not the holding filesystem's to resolve: `src/fs/vfs.mjs` hands it back as
`CrossMount` and `walkCrossings` in `src/fs/mounts.mjs` re-routes it through the mount table, so
`realpath` through a link to `/usr/bin` answers `/usr/bin` by the lexical branch above. **-ELOOP**
is past `MAX_LINKS` (40) — the VFS's own hop limit inside one filesystem, and the number of
crossings the walk makes, which bounds a cycle no single filesystem can see. `rename` and `link`
are the two calls that do not continue a crossing: they hold two paths where a walk restarts with
one, so a crossing met inside them answers **-EXDEV**.

`src/libos/syscall.mjs` has three stubs: `utimes(path, atimeNs, mtimeNs)` → 0 or -errno,
`utimesNow(path)` → 0 or -errno, and `realpath(path)` → the canonical path **as a string** or a
negative number, which is `readlink`'s shape. All three reach a program through the frozen `env.fs`
table in `src/libos/process.mjs`; a program MUST NOT import `syscall.mjs` itself.

### The eighth item flag, and the row that adds no call (M22)

**M22 adds no syscall, no errno and no record.** A pinned taskbar button and a tray status icon are
two more kinds of **published row**, and `win_items` has carried them since M14.
`WinMgr.activateItem` passes `where` through unvalidated, so
`activateItem(win, index, WITEM_TRAY)` already worked.

**`WITEM_TRAY: 0x80` is the eighth item flag and `WITEM_FLAGS_ALL` is `0xff`.** M20 took the
seventh (`WITEM_CONTEXT: 0x40`), so this is the last move the low byte can take. `selfTest` asserts
the mask is the OR of the declared flags **and** that the flag list is 8 rows, so a ninth flag that
forgot either fails under node.

**The bit is a place and not a kind, so it is read through two functions and never directly.**
`WITEM_TRAY` says *not in the start menu*; what the row is depends on `WITEM_MENU` beside it:

| flags | what the row is | where it is drawn |
|---|---|---|
| `WITEM_TRAY` alone | a **status icon**. Not a launcher: it stands for a process that is running | the notification area |
| `WITEM_TRAY \| WITEM_MENU` | a **pinned button**. A launcher, which is what a pin is | the Superbar's band |
| `WITEM_MENU` alone | a start-menu row, M14's meaning, unchanged | the start menu |

`isTrayRow(flags)` and `isPinnedRow(flags)` in `src/abi.mjs` are the only readers, and **they are
exclusive over all 256 flag words, asserted at module load** — a loop, not a fixture, because a
composed bit whose two readings overlap puts one row in two places. Both also reject
`WITEM_SEPARATOR`.

A tray status icon that carries `WITEM_MENU` is drawn in the band as a pin. A pinned row's **label
MUST be the program's name exactly** as the basename of `argv[0]`: that string is the Superbar's
group key, and the only thing that merges a pinned button with the window the program later opens.
Pinned rows MUST be published on the **desktop** window (`WROLE_DESKTOP`), the one window
that outlives every program; tray rows may be on **any** window and are withdrawn by that window
being destroyed.

**No new event: the activation arrives through `WEV_ITEM` with `where` carrying the bit.**
`itemAt(ev)` is unchanged: `{ index, where }`, dismissal `index < 0`. A tray icon's activation reads
`where & WITEM_TRAY`, and a **pin launch** arrives as `WITEM_MENU` because the gesture is a
start-menu row — so a publisher counting tray activations must count the event's `where` and not the
row's flags.

### The fourth header field: `WIT_OWNER`, and the row that is an action on another row

**The item header's fourth `u16` was `reserved` and is now `owner`.** It carries `index + 1` of the
row this row is an **action on**, so `0` means none — row 0 is a real row, and an absent owner and
an owner of the first row could not both be spelled zero. `encodeWinItems` takes `owner` as a
0-based index or `null`; `decodeWinItems` hands back the same. No byte moved: the field was already
in the record and was being written as a literal zero.

**It adds no syscall, no errno and no flag.** An owned row keeps `WITEM_MENU`, and that is the point
rather than an economy: `WEV_ITEM`'s `where` of `WITEM_CONTEXT` indexes the rows of an **open
`win_menu`** and not the published list — two lists in the kernel — so an owned row that reported
`WITEM_CONTEXT` would be an index into the wrong one. **The owner moves where a row is drawn; it
never moves which list it is indexed in.** The activation a pin toggle sends back is the same
`WITEM_MENU` index an inline row would have sent.

**What the shell does with it, and the scope is the Start menu.** An owned `WITEM_MENU` row is not
drawn inline in the start menu; `src/wm/taskbar.mjs`'s `openRowActions` draws it when the reader asks
the owning row for its actions — a right press, Shift+F10, the Menu key, or a long press, which are
the four spellings every context gesture in this shell already has. `src/bin/desktop.mjs` publishes
the Pin/Unpin toggles this way, which is where Windows 7 keeps "Pin to Taskbar".

**It is one surface and not five, stated rather than implied.** `openStart` is the only reader of
`owner`; `pinnedRows`, `trayRows`, `openJumpList` and the desktop grid filter on flags alone, and
extending them would be a filter for a case no publisher has. So the rule is not "an owned row is
never drawn inline" — it is that the start menu moves an owned row to its owner's actions.
`openRowActions` requires `WITEM_MENU` for the matching half of that: a row flagged for another
surface is drawn where its flags say and does not also appear as an action.

**Why it had to be a field and not a convention.** The alternative was ordering — toggle *n* follows
program *n* — or matching the label text back to a program name, which would make the row's label a
contract between the process and the page. The field states the association once, and both the
encoder and the decoder refuse a list whose owner is out of range or points at itself: a row the
shell filters out of its own surface and can then find under no owning row is a row no reader can
ever reach.

**Nesting is carried and not interpreted.** A row owning a row that is itself owned encodes and
decodes; the shell draws one level. `win_menu` rows may carry the field and nothing reads it — a
menu is already the popup.

**A14's chord table is not in this document and must not be.** `src/wm/chords.mjs` binds
`KeyboardEvent.code`, a browser string, and both of its readers are page-side. This file holds what
the kernel and a process must agree on. Constraints 312 and 313 and `DECISIONS.md` D41 carry it.

### The fourth role, and the file that needs no call (M38)

**`WROLE_SCREENSAVER: 3`, and `WROLE_LIMIT` becomes 3.** The fourth value of the role axis, which
stays dense from 0 with `WROLE_NORMAL` as the quiet value — `selfTest` asserts both, because the
role
is read out of a `win_set` argument and a gap would make an unset one mean something.

**NO NEW SYSCALL AND NO NEW EVENT.** The role is set through `win_set(fd, WIN_SET_ROLE, role)`,
which already exists, and the idle count a screen saver needs is a `read` of a `/proc` file. So the
whole feature is one enum value plus a generated row — the same shape M22's eighth item flag had,
and
for the same reason: a capability a program can already express needs no call of its own.

**What the kernel enforces about the role** (`WinMgr.setRole`, `setState`, `#pinScreensaver`):

| | |
| --- | --- |
| unique | a second answers **EBUSY**. Two savers are two full-screen opaque frames, so the upper one simply hides the lower and the lower repaints a surface nobody sees — a refusal that matters more than the desktop's because the defect has no symptom |
| un-owned | an owned window, or one that owns another, answers **EINVAL**. The desktop is the window nothing may ride above and the saver is the one nothing may ride below, so an owner chain is meaningless at both ends |
| one-way | a saver asking for any other role answers **EINVAL**, which is `WROLE_DESKTOP`'s rule over the whole role space rather than a list |
| never docked | `win_set(…, WIN_SET_STATE, …)` answers **EINVAL**. Its geometry is the role's, and `WST_MIN` would leave a full-screen window off screen with no way back |
| pinned on top | a window raised or created under a live saver is put back below it, before the order is posted. The raise is **granted** — the window is above every other window — and `stats.pinnedSaver` is the reading |

**The geometry is NOT in this document.** `Win.boxForState` answers the whole surface for the role
(constraint 458), and that is `src/wm/`'s: the kernel orders windows and the page lays them out
(constraint 226). The z-index that takes a saver over the taskbar is page-side for the same reason —
the taskbar is chrome the kernel does not order at all.

**`/proc/idle` is `key:\tvalue`, two keys, and its codec is `src/abi.mjs`'s.** `idlems` is
milliseconds since an input record reached `WinMgr.feed`; `inputs` is a monotonic count of those
records, never reset. The second key is what makes the first readable — a large `idlems` is either
"they stopped a while ago" or "nobody has touched this since the kernel came up", and only
`inputs: 0` says which. `formatIdleText`/`parseIdleText` are declared inverses asserted at module
load, and they live in the ABI for `parseSchemeText`'s reason: the kernel writes the file and a
program reads it, and this is the one module both may import. **The TIMEOUT is not in the file**:
when to blank is a reader's preference and lives in the program.

**What `WinMgr.feed` counts as an input record** is not an ABI fact and is deliberately not listed
here — it is the kernel's reading of records this document already defines, and constraints 456 and
456 carry it. What belongs here is the consequence: a program MUST NOT assume the count rises with
every `WEV_POINTER` it receives, because a leave and a buttonless move to an unchanged point are
both delivered and neither is counted.

---

## The five decisions that carry the design

**1. Everything blocking is cancellable, by construction.** A process blocks only on `SEQ` and the
kernel worker is its only waker. To interrupt: the kernel sets the SIGPEND bit, sets `STATUS=2`,
bumps `SEQ`, notifies, aborts the in-flight host work via `AbortController`, and drops the late
reply by CALLID. The process returns `-EINTR` and runs its handler.

**The degradation: a compute loop issuing no syscalls is uninterruptible.** SIGKILL is then
`Worker.terminate()`, which runs no cleanup, so every releasable resource lives in the kernel and a
process holds only integers.

**2. The fd table is inherited across `spawn`, then the action list rearranges it.** That is
`posix_spawn`'s own order, and it lets a shell say "dup the pipe onto 1, then close the pipe fd".
A child of a process with a redirected stdout gets the redirection.
`src/kernel/kernel.mjs`'s `spawnChild` walks the caller's whole fd table and raises a refcount per
description before applying any action; `docs/CONSTRAINTS.md` constraint 47 is the same rule.

The action list is `posix_spawn_file_actions`-shaped:

```
SpawnSpec = [u32 argc][u32 envc][u32 nact]
            [argv NUL-separated][env NUL-separated]
            [nact × {u32 op, i32 childfd, i32 parentfd, u32 flags}]   op ∈ {DUP2, CLOSE, OPEN}
```

`O_CLOEXEC` is therefore unnecessary and absent. The shell's children get
`DUP2(0←slave, 1←slave, 2←slave)` from `pty_open`; a pipeline gets `DUP2(1←wfd)` / `DUP2(0←rfd)`.
Fds are kernel-table integers — nothing is transferred.

**3. No `fork`. `posix_spawn` only.**

Fork was demonstrated working in Chrome 157 for this project, so "impossible" is the wrong word.
It is unavailable here because:

- a **JS** process cannot be snapshotted at all (closures, generators and Promises are
  un-cloneable; no realm-snapshot API exists), and v1 runs JS;
- a **stock `wasm32-wasip1`** binary cannot either — it needs rebuilding with `wasm-opt --asyncify`
  plus wasix-libc and `shared` memory;
- and where it does work the cost is a whole-heap memcpy on the kernel's own thread — 16.6 ms at
  64 MiB, 85.7 ms at 256 MiB — during which the kernel services nobody.

Browsix's own §6 says a `setcontext` equivalent plus SharedArrayBuffers would have let it support
fork *as a synchronous system call*, so the blocking channel was never the obstacle. Full account:
`research/gap-07-fork.md`, constraint 20.

*Survives:* pipelines, background jobs, job control, `$(…)` (which is `pipe2` + `spawn` + `read`),
and `( subshell )` — which in-process is *more* POSIX-conformant for `$$`, `$!` and `PPID`.
*Lost:* `fork()` without `exec` in third-party binaries, and **concurrency between two
shell-internal commands in one pipeline** (`f | g` with both functions). That last one needs a
second shell worker; see constraint 20a.

**4. Overflow is a short count, not an error.** Above `MAX_INLINE`, `write` returns a short count
and libc loops; POSIX permits this. For bulk transfer, `shm_create` plus the `A_SHM` flag bit in
`a7` passes `(shmid, off, len)` in registers and bypasses the inline region.

**5. A dead peer wakes its partner correctly, and the two directions differ.** No worker waits on
another worker's futex: the kernel owns every pipe. On reap it closes the dead process's fds and
decrements refcounts.

- A blocked **reader** whose last writer died completes with **0, meaning EOF**. Not an errno.
- A blocked **writer** whose last reader died gets **`-EPIPE` plus `SIGPIPE`**.

Getting this backwards makes `yes | head -1` either hang or report a spurious error. `read` never
returns `-EPIPE`; `write` does.

---

## The weakest point in the cancellation design, measured

**`Atomics.notify` cannot interrupt a thread inside a synchronous OPFS read.** It woke **0
workers**, against a baseline where the same notify woke 1 worker parked in `Atomics.wait` at a
0.15 ms wake latency. A thread inside a synchronous call is not in `Atomics.wait`, so there is
nothing to wake.

**`read()` is INTR-capable anyway, because of where the handles live.** The sync access handles
live in the kernel's IO worker, so the calling process parks in `Atomics.wait` and is fully
interruptible: the kernel replies `ST_INTR` and drops the late answer by CALLID. The IO worker's
read runs to completion and its result is discarded. A signal waits for the chunk in flight —
**10 µs p99** at the 64 KiB `MAX_INLINE` cap, 0.005 ms median.

Harness `bench/m4-intr/probe.py`; recorded as `docs/CONSTRAINTS.md` constraints 86–89.
