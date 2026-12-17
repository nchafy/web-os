# Writing a Program

What a program in `/usr/bin` may do, what it may not, and which of the limits bite only once the
program is large. The syscall table is `docs/ABI.md`; this is the view from inside a process.

Every rule below cost something. The address in each heading is the constraint or the measurement
that bought it, and several are mistakes made twice.

## 1. The contract

A program is one ES module exporting `run(env, go)`. `src/bin/true.mjs` states the contract and is
the smallest file that has it.

- `argv[0]` is the program name; arguments are `argv.slice(1)`.
- Returning `{exit: code}` sets the status. Returning nothing exits 0. `run` MAY be async; a
  rejection faults the process.
- fd 0 is input, fd 1 output, fd 2 errors. Nothing else is open at start.

## 2. One import, and what that costs (41, M6)

`PROGRAM_IMPORTS` in `src/kernel/exec.mjs` is `/src/abi.mjs` plus the named view modules under
`/src/views/`. A specifier outside that list is refused with `-ENOEXEC`, so **a program is one file
plus whatever that list names**. There is no library layer available to it and no second program's
exported table, however tempting the row.

**The list is read by equality on the exact specifier, and `/src/views/` is not a prefix in it.**
One entry per file, each a reviewed decision; "a view may be named there" does not make
`src/views/` a directory a program may import from. A view qualifies by holding no capability — it
imports `/src/abi.mjs` and other views, performs no I/O and closes over nothing — which is a
property of a reviewable file and not of a path.

Three consequences a large program meets in order:

1. **A shared constant is unreachable.** `src/libos/std.mjs` arrives at run time as `env.std`, not
   as an import, so anything a program needs at module scope — a frozen metrics object, a derived
   table — has to be spelled in the program's own file. `UNKNOWN_CELL` sits in four programs for
   exactly this reason (333), and the duplication is recorded rather than closed.
2. **A growing program does not get to split.** `src/bin/doom.mjs` is one file of about five
   thousand lines because the alternative is not available. Section banners and exported pure
   functions are what stand in for modules.
3. **An addition to the allowlist is a reviewed decision, and that is its value.** Asking is the
   right move; assuming is not.

`/src/abi.mjs` is importable because it holds integers and pure codecs and closes over no
capability. It MUST NOT gain behaviour.

## 3. `env` is the whole system

A process holds integers and reaches everything else through these handles. Nothing is ambient:
`src/libos/lockdown.mjs` has already removed the bindings a program might otherwise find.

| Handle | What it is | Read |
| --- | --- | --- |
| `env.fs` | the path and fd calls | `src/libos/syscall.mjs` |
| `env.proc` | spawn, wait, signals, `nanosleep`, `exit` | `src/libos/syscall.mjs` |
| `env.tty` | the pty, termios, `poll` | `src/libos/syscall.mjs` |
| `env.win` | windows, surfaces, display lists, events, menus | `src/libos/syscall.mjs` |
| `env.data` | typed data objects: the clipboard and drag payloads | `src/kernel/dataobj.mjs` |
| `env.std` | userland's conventions: paths, formats, icons, associations | `src/libos/std.mjs` |
| `env.pid`, `env.argv` | this process | — |

`env.std` is a convention layer, not a privilege. Anything it does, a program could do with the same
syscalls; it exists so two programs agree about what a `.txt` is.

## 4. A promise does not settle in a parked process (318, D42, 219)

The sharpest limit in the tree, and the one that looks like a bug in the browser rather than in the
design.

A process that is spinning, or parked in `Atomics.wait`, runs no microtask and no macrotask. So:

- An `await` on anything that is not a syscall reply MAY never settle. An image decode, a
  `postMessage` round trip, a transferred `OffscreenCanvas` — each arrives only at a process that
  has returned to its event loop.
- A capability cannot be the reply to the call that asked for it. This is why a window surface is
  kernel-owned and drawn into with a display list, rather than being an `OffscreenCanvas` handed
  over once.

The working shape: do the awaited work **before** entering the frame loop, or structure the loop so
it returns to the macrotask queue between frames. `src/bin/imgview.mjs` decodes up front for this
reason.

## 5. The event loop: poll, then read (never a bare read)

```js
const pr = std.unInterrupted(() => env.tty.poll([{ fd: winFd, events: POLLIN }], POLL_MS));
if (typeof pr === "number") { /* a negative errno */ }
else if (pr.fds[0].revents & POLLIN) {
  const evs = env.win.read(winFd, 64);
}
```

Four things that are not obvious:

- **A number return is an errno, an object is a result.** Every call in `src/libos/syscall.mjs`
  follows this, and `typeof r === "number"` is the test.
- **`-EINTR` is a normal return, not a verdict.** `std.unInterrupted` retries once. A first-syscall
  `-EINTR` read as a real failure once sent every shell to the read-only base.
- **The revents mask carries hangup separately.** `POLLHUP | POLLERR | POLLNVAL` means the window
  is gone; treating a hangup as "no events" spins forever.
- **Events are a ring with a cap.** `WIN_EVENT_CAP` bounds it and a full queue drops the newest, so
  a program that reads slowly loses the most recent event rather than the oldest (245).

## 6. Drawing (D31, 293, 319)

The surface is the kernel's. A program sends a display list and the page renders the order it was
sent.

- `DL_MAX_OPS` is derived from `MAX_INLINE`. **The kernel refuses an oversize batch whole**, so a
  program that under-counts its own ops by one draws nothing at all, not a truncated frame. Price
  the widest batch against `textOpCount` rather than estimating it.
- **A text run is a header plus continuation records**, so the cheapest run is two ops and not one.
- `DL_TEXT`'s `y` is a baseline, not a top edge. Descenders sit below it.
- `DL_CLIP` MUST be reset at the top of every batch.
- **`DL_BLIT` carries no destination extent.** The payload's own `BMP_W` and `BMP_H` fix the size,
  and the op names a data-object fd rather than carrying pixels.
- A patch drawn from a real asset carries offsets. Subtracting them is the drawing's job — a
  centred thing drawn at its own origin lands off-centre by exactly those offsets.

A frame of a program's own pixels goes through `fbShape(w, h, strips)` in `src/abi.mjs`: strips,
rows, bytes and the syscalls a frame, all derived from `MAX_INLINE`. **A row's address inside a
strip payload is `y - top`**, the row's position within its strip and never its position in the
frame. Indexing by the frame row writes strip 0 correctly and drops the rest, which looks like a
rendering bug and is an addressing one.

## 7. Input (299, 300, 304, 313, 394)

The ABI carries less than a browser does, on purpose, and the gaps are where ported behaviour
breaks.

- **A key is either bytes or a keysym, never both.** Enter, Tab and Backspace are bytes — 10, 9 and
  127. Adding a keysym row for one takes the key away from every program that reads bytes.
- **A modifier rides the `mods` word of the event it modifies.** There is no modifier press and no
  modifier release, so a binding on a bare modifier cannot be expressed.
- **A key release exists but is opt-in.** A window asks with `WINF_KEY_RELEASE` at create time and
  the kernel drops releases for a window that did not. Without it a platform repeats only the last
  key pressed, so two held directions are impossible by construction — not a timing problem, a
  missing event.
- **A click count comes from the platform and rides the down record only.** Reading it on the up as
  well opens a row twice for one gesture.
- **A leave is a `mods` word equal to exactly `WPTR_LEAVE`.** A masked test lets a following hover
  swallow it.
- A touchscreen is translated below the window manager. A program receives the mouse and wheel
  events a hand would have produced and knows nothing of fingers (365, D48).

## 8. Time, and the absence of a clock

`performance.now()` is available; a program's own rate arithmetic is its own. Two rules:

- **The divisor is the measured interval, never the nominal one.** A loop refreshes when at least
  the interval has passed, so dividing by the nominal figure over-reports by exactly the slip, with
  every cell plausible (333).
- **A first sample and a backwards counter are not zero.** "Idle" and "not yet measured" are two
  claims, and a reader who cannot tell them apart acts on the wrong one.

`nanosleep` truncates to whole milliseconds.

## 9. Errno numbers are WASI preview1's, not Linux's

`EEXIST` is 20, `ENOTDIR` 54, `EACCES` 2, `EROFS` 69. A clause written against a remembered Linux
number fails over a correct refusal. Name it through `errName` in `src/abi.mjs`, or
`std.errnoName` inside a program (306).

Assert each refusal separately and by name. A single "it refused" passes for a program that refused
for the wrong reason.

## 10. What a syscall costs (22, 23, 24)

- `open` is rare and expensive — `createSyncAccessHandle` is 495 microseconds, about 100 syscalls.
  Resolve once, keep the fd.
- A read or a write on an open fd is about 5 microseconds. `fsync` is 260 and is a separate call.
- Processes get fds, never paths. A path is resolved to an inode once, in the kernel.

So the shape of a hot loop is: open everything up front, then read and write; and a frame of pixels
is sized to cost a known number of calls rather than however many a naive split produces.

## 11. Exporting for a probe

A program's numbers are unreachable from outside unless the program exports them. Two patterns in
use:

- **A frozen metrics object.** `FILES_METRICS` and `STRACE_METRICS` carry the geometry and the
  arithmetic a driver needs, so a probe asks rather than restating a figure.
- **Exported pure functions.** The decision a loop makes — which cell a point is in, whether a hold
  is a drag, what one key press asked for — is a total function over its inputs and lives beside the
  loop that calls it. That is what lets a rig score thousands of cases under plain node with no
  browser, and it is the only reason the edges get checked at all.

A rig runs the program's own file:

```sh
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/<subject>/probe.mjs
```

The loader exists because a program imports `/src/abi.mjs` by a server-absolute path, which node
cannot resolve on its own.

## 12. Before reporting a program done

- `node -e "import('./src/bin/<name>.mjs')"` names a syntax error in about a second. A missing
  import surfaces in the browser as a worker error with the message `undefined`.
- **An identifier read without being imported fails at module load, and every program fails with
  it.** `scripts/check_pages.py` cannot catch it: `node --check` parses and does not execute (288).
  One such omission took a suite check 420 seconds to report as broken with zero expectations.
- Open it in a second engine. Five milestones have shipped a defect the Chrome-driven suite could
  not see.
- The negative control is the work. An assertion over a constant still inverts and still fires;
  only a control that breaks the subject shows the check is attached to it.
