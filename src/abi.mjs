// The ABI: every integer the kernel and a process must agree on, and four pure codecs.
//
// A departure from CLAUDE.md's src/kernel | src/libos | src/wm layout, recorded where the reader
// meets it: this module sits above all three because both sides of the trust boundary import it.
//
// STANDING RULE. Nothing here may close over a capability, read a global other than TypedArray and
// Atomics arithmetic, or perform I/O. That rule is why a process may import it at all.

const SAB_BYTES_ = 65536;
const BYTE_OFF_ = 128;

const INTS = {
  // i32 indices into the per-process control region, transcribed once from docs/ABI.md
  // "The transport". 7 is free; 18..31 are reserved.
  SEQ: 0,
  STATUS: 1,
  RLEN: 2,
  SIGPEND: 3,
  // i32[4], a PER-CALL UNIQUE value, monotonic per process, wrapping at 2^31 — not the syscall
  // number. A syscall number cannot tell two consecutive read()s apart, which is exactly what
  // cancellation creates: interrupt a read, the caller retries, and a late reply to the first must
  // not be taken for the second.
  CALLID: 4,
  UID: 5,
  // The syscall number in its own word; i32[6] and i32[7] are unused in the documented layout.
  NR: 6,
  A0: 8, A1: 9, A2: 10, A3: 11, A4: 12, A5: 13, A6: 14, A7: 15,
  R0: 16, R1: 17,
  // Two of the reserved words 18..31, for the one fact a process must be able to state after its
  // kernel has gone: that it noticed. The port is what died, so a process cannot report through
  // it. A supervisor reads these off the SAB it still holds; the kernel-dead control reads them to
  // assert N of N faulted inside REARM_MS x (HB_MISS_LIMIT + 1).
  KDOWN_SEEN: 18,
  KDOWN_MS: 19,
  // A third reserved word, for the one thing a process cannot otherwise do: idle without a
  // syscall. NOTHING EVER WRITES OR NOTIFIES IT, so an Atomics.wait on it always times out, which
  // is a genuinely idle sleep that releases the core.
  IDLE_PARK: 20,

  // A scratch word a PROGRAM may advance and the page may read, so a test can observe a phase
  // without asking for a syscall — a process reporting progress by syscall would be in a syscall
  // when a signal arrived. Kernel-neutral: nothing in src/kernel reads or writes it.
  P_PROGRESS: 21,

  // The SAB frame header: a MAGIC and a VERSION, four bytes each, written once by the kernel at
  // spawn and asserted once by the libos at init. Two reserved words, nothing else moves.
  H_MAGIC: 22,
  H_VERSION: 23,

  // The one variable-length argument: byte 128, laid out [u32 len][bytes].
  SAB_BYTES: SAB_BYTES_,
  BYTE_OFF: BYTE_OFF_,
  LEN_I32: BYTE_OFF_ >> 2,
  // The BYTES start after the length word, not at BYTE_OFF: writing them at BYTE_OFF puts the
  // payload's first four bytes on top of the length the kernel is about to read, and a maximal
  // write comes back -EINVAL because the kernel reads the payload as its own length.
  DATA_OFF: BYTE_OFF_ + 4,
  // Derived, never restated. The literal 65404 appears nowhere; selfTest() asserts the
  // derivation equals docs/ABI.md's published figure.
  MAX_INLINE: SAB_BYTES_ - BYTE_OFF_ - 4,

  // Syscall numbers. Dense from 0, append-only, NEVER renumbered: renumbering is an ABI break.
  // Allocation order is milestone order, not docs/ABI.md's group order.
  SYS_getpid: 0,
  SYS_write: 1,
  SYS_clock_nanosleep: 2,
  // The two halves of OPFS behave oppositely: createSyncAccessHandle returns a PROMISE, so its
  // 495 us (constraint 22) is awaited and the dispatch thread stays free, while the handle's own
  // write/flush are SYNCHRONOUS and flush is 260 us (constraint 23) of kernel thread.
  SYS_open: 3,
  SYS_fsync: 4,
  // 15 is the perform() escape hatch, reserved so a future ABI growth has one slot to route a new
  // call through without widening NSYS or shifting any number.
  SYS_spawn: 5,
  SYS_exit: 6,
  SYS_waitpid: 7,
  SYS_kill: 8,
  SYS_sigaction: 9,
  SYS_setpgid: 10,
  SYS_sched_yield: 11,
  SYS_getppid: 12,
  SYS_getpgid: 13,
  SYS_setsid: 14,
  SYS_perform: 15,
  // 16..21 are the fd group docs/ABI.md lists; 22..36 are the path group. SYS_open keeps number 3
  // and carries a0 = flags, a1 = mode, byte region = path.
  SYS_close: 16,
  SYS_read: 17,
  SYS_pread: 18,
  SYS_pwrite: 19,
  SYS_seek: 20,
  SYS_fstat: 21,
  SYS_ftruncate: 22,
  SYS_mkdir: 23,
  SYS_rmdir: 24,
  SYS_unlink: 25,
  SYS_rename: 26,
  SYS_symlink: 27,
  SYS_readlink: 28,
  SYS_link: 29,
  SYS_stat: 30,
  SYS_lstat: 31,
  SYS_chmod: 32,
  SYS_chown: 33,
  SYS_readdir: 34,
  SYS_truncate: 35,
  SYS_statfs: 36,
  SYS_dup: 37,
  SYS_dup2: 38,
  SYS_pipe2: 39,
  // `ioctl` is here for exactly two requests, the foreground process group: POSIX's own channel.
  SYS_pty_open: 40,
  SYS_tty_get: 41,
  SYS_tty_set: 42,
  SYS_tty_winsize_get: 43,
  SYS_tty_winsize_set: 44,
  SYS_poll: 45,
  SYS_ioctl: 46,
  // The write side of `/proc/<pid>/cwd`. There is no `getcwd`: that file already answers it.
  SYS_chdir: 47,
  // THREE CALLS AND NOT A `/dev/wm` DEVICE FILE: a window needs an identity, an owner and an fd,
  // and a path under `/dev` carries none of the three. A window's EVENTS travel the other way,
  // through `read(2)` on the fd these return, so `poll` needs no window-specific wait
  // (constraint 42).
  SYS_win_create: 48,
  SYS_win_destroy: 49,
  SYS_win_set: 50,
  // The surface is KERNEL-OWNED and a process draws by sending a DISPLAY LIST, which is one
  // syscall per batch rather than one per operation (constraint 219, `docs/DECISIONS.md` D31).
  SYS_win_surface: 51,
  SYS_win_draw: 52,
  // RAISING IS THE KERNEL'S, because modality has to be ENFORCED and not drawn: a page that
  // owned the stack could be asked to put a window above the modal that blocks it (constraint 226).
  SYS_win_raise: 53,
  // THE TYPED DATA OBJECT, which is the clipboard and drag-and-drop both: one kernel-owned,
  // refcounted, format-tagged payload, reached through an fd. THERE IS NO UNTYPED
  // `clipboard_read`/`clipboard_write` beside these, and adding one is the ABI defect
  // `docs/designs/REVIEW-FINDINGS.md` §2 names: a receiver cannot tell a pasted PNG from a pasted
  // UTF-8 string (constraint 240).
  SYS_dataobj_create: 54,
  SYS_dataobj_set: 55,
  SYS_dataobj_get: 56,
  SYS_dataobj_offer: 57,
  SYS_dataobj_open: 58,
  // A WINDOW'S ITEM LIST: the rows a shell renders ON THIS WINDOW'S BEHALF — desktop icons,
  // a start-menu entry, a jump-list command. ONE call and one list, because the three differ only
  // in WHERE the shell puts them, which is a flag on each row (`WITEM_*`).
  SYS_win_items: 59,
  // A CONTEXT MENU A PROCESS RAISED, at a point in ITS OWN unit: `x`/`y` are SURFACE px, the
  // unit the `WEV_POINTER` that asked for the menu already carries (constraint 223).
  SYS_win_menu: 60,
  // THE TIMES ARE NANOSECONDS, as (lo, hi) pairs: a0/a1 atime, a2/a3 mtime. That is the unit
  // `encodeFilestat` publishes, so a caller round-trips `stat`'s own field with no conversion. The
  // INODE's resolution is milliseconds (`VFS.now`), so the kernel truncates and `stat` answers the
  // truncated value; an ABI in milliseconds would be a second unit for one fact.
  SYS_utimes: 61,
  // `realpath` answers in the BYTE REGION with the length in r0, exactly as `readlink` does and for
  // the same reason: a path is not an integer, and a process may hold only integers (constraint
  // 15).
  SYS_realpath: 62,
  // THE ENVIRONMENT, and it is KERNEL-HELD because a process holds only integers (constraint 15).
  //
  // INHERITANCE IS A COPY TAKEN AT SPAWN, NOT A SHARE, which is POSIX's own contract.
  //
  // `env_get(name)` answers in the BYTE REGION with the length in r0, exactly as `readlink` and
  // `realpath` do and for their reason — a value is not an integer. `env_set` takes
  // `name\0value` there (`encodeEnvSet`, so the separator has one definition) and `a0` as flags,
  // whose only bit is `ENV_REMOVE`.
  SYS_env_get: 63,
  SYS_env_set: 64,
  NSYS: 65,

  // THE ENVIRONMENT'S BOUNDS. A name and a value are reader-supplied, so each limit is declared
  // here once and REFUSED BY ITS OWN ERRNO rather than truncated — a silently shortened PATH is
  // the defect, not the protection.
  //
  // THE THREE ARE A POLICY AND NOT A TRANSPORT LIMIT: 4096 is the same order as `readPath`'s own
  // ceiling, and `ENV_MAX * (ENV_NAME_MAX + ENV_VALUE_MAX)` is 278 KiB per process.
  ENV_NAME_MAX: 255,
  ENV_VALUE_MAX: 4096,
  ENV_MAX: 64,
  // The one flag bit on `env_set`'s a0.
  ENV_REMOVE: 1,

  // STATUS. 1 is a deliberate hole: docs/ABI.md decision 1 pins "sets STATUS=2" for the
  // interrupt case, and renumbering a published value is worse than a gap.
  ST_RETURN: 0,
  ST_INTR: 2,
  ST_KDOWN: 3,

  // File-description kinds. Each is a row in one ops table (src/kernel/files.mjs), which is the
  // property that makes `read(2)` identical for a generated file and a real one. F_SYNTH is
  // read-only kernel bytes, F_TMP the writable in-memory kind; F_TTY is the pty SLAVE and F_PTY_M
  // the MASTER, which behave oppositely (src/kernel/pty.mjs).
  F_SINK: 0, F_FILE: 1, F_PIPE_R: 2, F_PIPE_W: 3, F_TTY: 4, F_WIN: 5, F_SYNTH: 6, F_TMP: 7,
  F_PTY_M: 8,
  // A DATA OBJECT IS A FILE DESCRIPTION for the reason a window is one: it is a kernel-owned
  // thing a process must be able to release, and `terminate()` offers no chance to finish — so the
  // fd table's existing refcount and teardown sweep are what free it (constraints 15, 241). It is
  // the one kind whose `read` and `write` are -EINVAL: an untyped read of a typed object is the
  // defect the whole milestone exists to remove (constraint 240).
  F_DATA: 9,

  // Constraint 17: the process table carries a hard cap. 128 is M0's; 1,000 is the design limit.
  PROC_CAP: 128,

  // CALLID wraps here rather than going negative: the word is an i32, and a negative callid would
  // compare unequal to the posted copy once the Atomics round trip sign-extends differently from
  // a reader's `>>> 0`.
  CALLID_WRAP: 0x7fffffff,

  // The bulk-transfer flag bit in a7 (docs/ABI.md decision 4). Named, unimplemented, -ENOSYS.
  A_SHM: 1,

  // Constraint 46. The park is finite and re-arms; HB_MISS_LIMIT consecutive re-arms with no
  // heartbeat advance is what declares the kernel gone. Elapsed time alone never does.
  REARM_MS: 50,
  HB_PERIOD_MS: 10,
  HB_MISS_LIMIT: 3,

  // The globals SAB: one word per fact, shared by the kernel and every process. A per-process
  // heartbeat would be the O(N) per-tick sweep constraint 18 forbids.
  GLOBAL_BYTES: 64,
  G_HEARTBEAT: 0,
  G_HB_PERIOD_MS: 1,
  G_KSTATE: 2,
  G_EPOCH: 3,
  G_INFLIGHT: 4,
  G_THINK_US: 5,
  G_STALL_US: 6,
  G_READY: 7,
  // The measured window, in one word, so a process has one thing to park on and the dispatcher
  // one thing to test. Both edges matter: without W_PRE -> W_OPEN the windows are staggered and
  // the first dispatch of each genuinely sees depth 1; without W_OPEN -> W_CLOSED the ramp-down
  // puts depth-1 samples in a saturated window.
  G_WINDOW: 8,
  // Arrivals at the barrier. The kernel releases when this reaches the spawned count.
  G_BARRIER: 9,
  // ONE deadline for the whole cell, as a (lo, hi) i32 pair over Date.now() milliseconds.
  // performance.now() cannot be used: timeOrigin differs per agent, so only DURATIONS cross an
  // agent boundary. Date.now() is the same clock in every agent in the renderer.
  G_DEADLINE_LO: 10,
  G_DEADLINE_HI: 11,

  // W_CLOSED is set by the first process to reach the deadline, W_DONE by the kernel once every
  // process has left. The gap between them is the only place a process may issue a call outside
  // the measured window, so an out-of-window check — a 1 MiB write, a 5 ms spin — cannot land
  // inside another process's window and move its p99.
  W_PRE: 0, W_OPEN: 1, W_CLOSED: 2, W_DONE: 3,

  K_BOOT: 0, K_UP: 1, K_PANIC: 2,

  // docs/ABI.md: the DOM object behind a host fd was destroyed. 77..99 stay reserved for WASI.
  EHOSTGONE: 100,

  // Four ASCII bytes little-endian, 'wSBO': a value an accidental zero or an uninitialised memory
  // pattern cannot produce.
  SAB_MAGIC: 0x4f425377,
  SAB_VERSION: 1,

  // Signals the kernel delivers through SIGPEND. One bit each, so SIGPEND is 32 signals wide.
  // POSIX numbers, not WASI's: the former is what every existing program expects.
  SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGILL: 4, SIGABRT: 6,
  SIGKILL: 9, SIGUSR1: 10, SIGSEGV: 11, SIGUSR2: 12, SIGPIPE: 13,
  SIGALRM: 14, SIGTERM: 15, SIGCHLD: 17, SIGCONT: 18, SIGSTOP: 19,
  SIGTSTP: 20, SIGTTIN: 21, SIGTTOU: 22, SIGWINCH: 28,

  // SIG_DFL and SIG_IGN are handled by the kernel at delivery; SIG_HANDLE means "a handler exists
  // in the process, set the bit and let it drain at syscall entry".
  SIG_DFL: 0, SIG_IGN: 1, SIG_HANDLE: 2,

  // r1 carries the status, and the kernel is its only writer because terminate() leaves the dying
  // worker no way to report.
  WNOHANG: 1,
  // r1 = (kind << 8) | (0..255). Without the kind, waitpid cannot tell "ran to completion with
  // code 0" from "SIGKILL'd before it could run" — identical from a process already gone.
  STAT_EXITED: 0,
  STAT_KILLED: 1,

  // The capability bitmask. Only MONOTONICITY is asserted, so a widening after an initial
  // narrowing must fail.
  CAP_ALL: -1,  // every bit set, as a 32-bit signed value — i.e. 0xffffffff as an i32

  // open(2) flags, LINUX's numeric values rather than WASI's oflags. The errno space stays WASI's.
  O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_ACCMODE: 3,
  O_CREAT: 0x40, O_EXCL: 0x80, O_TRUNC: 0x200, O_APPEND: 0x400,
  O_DIRECTORY: 0x10000, O_NOFOLLOW: 0x20000,

  SEEK_SET: 0, SEEK_CUR: 1, SEEK_END: 2,

  // POSIX's own NAME_MAX. Here rather than in src/fs/vfs.mjs because it CROSSES the boundary: a
  // program refused with -ENAMETOOLONG has to know what length it was refused for, so there is one
  // declaration and vfs.mjs imports it.
  NAME_MAX: 255,

  // The POSIX file-type bits inside a mode word. The VFS stores the permission bits alone and
  // carries the type as a string; these are what fstat/stat publish, so `(mode & S_IFMT) ===
  // S_IFDIR` works the way it would anywhere else.
  S_IFMT: 0o170000, S_IFREG: 0o100000, S_IFDIR: 0o040000, S_IFLNK: 0o120000,

  // The Filestat record, 64 bytes as docs/ABI.md publishes. The FIELDS are not WASI's: WASI's
  // filestat has no mode, no uid and no gid, and constraint 29 turns on exactly those.
  FST_DEV: 0, FST_INO: 8, FST_MODE: 16, FST_NLINK: 20, FST_UID: 24, FST_GID: 28,
  FST_SIZE: 32, FST_ATIM: 40, FST_MTIM: 48, FST_CTIM: 56,
  FILESTAT_BYTES: 64,

  // statfs: [u64 blocks][u64 bfree][u64 files][u64 ffree][u32 bsize][u32 namemax].
  SFS_BLOCKS: 0, SFS_BFREE: 8, SFS_FILES: 16, SFS_FFREE: 24, SFS_BSIZE: 32, SFS_NAMEMAX: 36,
  STATFS_BYTES: 40,

  // A readdir record: [u64 ino][u8 type][u8 nlen][u16 pad][char[] name], padded to 4 bytes.
  // docs/ABI.md's shape with the pad made explicit, because an unaligned u64 read is the kind of
  // defect that only shows up on a name of the wrong length.
  DT_UNKNOWN: 0, DT_DIR: 4, DT_REG: 8, DT_LNK: 10,
  DE_INO: 0, DE_TYPE: 8, DE_NLEN: 9,
  DIRENT_HEADER: 12,

  // Constraint 48: the boot lock must retry for LONGER than the terminate abort grace before
  // declaring another tab. Constraint 55 measured that grace at ~2.0 s, so a 3 s budget is the
  // measured figure plus a margin — not a round number. Backoff doubles from BOOT_LOCK_FIRST_MS.
  BOOT_LOCK_BUDGET_MS: 3000,
  BOOT_LOCK_FIRST_MS: 25,

  // Constraint 23: the journal is flushed on fsync, on snapshot, and on idle. This is "idle".
  JOURNAL_IDLE_MS: 250,

  // Charged per fd — not per process, not per event source — because the fd is already the unit
  // `poll()` waits on (constraint 42) and the unit `close()` releases. 64 is a budget, not a
  // measurement: enough that no normal caller sees it, few enough that one pathological caller
  // cannot pin 64 KiB of kernel state per fd.
  FD_INFLIGHT_CAP: 64,

  /**
   * One pipe's buffer, in bytes. No document specified it: 65536 sits just above MAX_INLINE
   * (65404), so a single maximal write fits in an empty pipe.
   *
   * NO ATOMIC-WRITE GUARANTEE IS CLAIMED, at any size. POSIX guarantees a write under `PIPE_BUF`
   * is atomic against other writers; this does not, and the absence of `PIPE_BUF` is the answer.
   * A write past the remaining space blocks; one larger than the capacity progresses in pieces.
   */
  PIPE_CAPACITY: 65536,

  /**
   * The highest fd a process may hold, plus one. POSIX's `OPEN_MAX`, and load-bearing: the fd table
   * is a plain array indexed by fd, so a `dup2` naming fd 2^30 grows it to a billion entries that
   * `spawn`'s inheritance loop and `teardown`'s fd sweep then walk ON THE KERNEL THREAD —
   * constraint 56 gives that 200 ms before every parked process declares the kernel dead.
   */
  OPEN_MAX: 1024,

  /**
   * One line of input and a screenful of output, which is what a terminal actually holds.
   */
  PTY_INPUT_BYTES: 4096,
  PTY_OUTPUT_BYTES: 16384,

  // termios: 64 bytes, LINUX's field order and LINUX's flag and cc-index values. A program that
  // knows what ICANON is knows it as 0o2, and `docs/ABI.md` names the same flags.
  TERMIOS_BYTES: 64,
  TRM_IFLAG: 0, TRM_OFLAG: 4, TRM_CFLAG: 8, TRM_LFLAG: 12,
  //: 20 control characters at offset 16, which is Linux's NCCS.
  TRM_CC: 16, TRM_NCCS: 20,

  //: c_lflag bits. Only these three have behaviour; the rest of the word is reserved and MUST be
  //: preserved across a set so a future flag is not silently cleared by an old caller.
  ISIG: 0o1,
  ICANON: 0o2,
  ECHO: 0o10,

  //: c_cc indices, Linux's. VMIN and VTIME are carried because docs/ABI.md requires them in the
  //: struct; no behaviour reads them.
  VINTR: 0, VQUIT: 1, VERASE: 2, VKILL: 3, VEOF: 4, VTIME: 5, VMIN: 6, VSUSP: 10,

  //: The POSIX defaults a fresh pty comes up with: canonical, echoing, signal-generating.
  TRM_DEF_INTR: 3,      // ^C
  TRM_DEF_QUIT: 28,     // ^\
  TRM_DEF_ERASE: 127,   // DEL
  TRM_DEF_KILL: 21,     // ^U
  TRM_DEF_EOF: 4,       // ^D
  TRM_DEF_SUSP: 26,     // ^Z

  WINSIZE_BYTES: 8,
  WS_ROWS: 0, WS_COLS: 2, WS_XPIXEL: 4, WS_YPIXEL: 6,

  // docs/ABI.md: `poll(nfds, byteregion = nfds x {i32 fd, u16 events, u16 revents}, timeout_ms)`.
  POLLFD_BYTES: 8,
  PFD_FD: 0, PFD_EVENTS: 4, PFD_REVENTS: 6,
  POLLIN: 0x1,
  POLLOUT: 0x4,
  POLLERR: 0x8,
  POLLHUP: 0x10,
  POLLNVAL: 0x20,

  TIOCGPGRP: 0x540f,
  TIOCSPGRP: 0x5410,

  /**
   * M7's window event record. FIXED WIDTH, so a `read` that asks for fewer bytes than the ring
   * holds cannot split a record in half: the kernel floors every window read to a multiple of this
   * and refuses a shorter buffer.
   */
  WEV_BYTES: 16,
  WEV_TYPE: 0, WEV_MODS: 2, WEV_A: 4, WEV_B: 8, WEV_C: 12,

  //: Event types. 0 is not used, so a record read out of a zeroed buffer is not a valid KEY event.
  //: KEY carries its UTF-8 bytes INLINE: `a` is the length 1..4 and `b` the bytes, little-endian.
  WEV_KEY: 1,
  WEV_RESIZE: 2,
  WEV_CLOSE: 3,
  WEV_FOCUS: 4,
  //: The destroy cascade: destroying a parent destroys its children, so ONE `win_destroy` closes
  //: SEVERAL windows and a process whose window was a child learns of it here. Without this event
  //: that process's fd table silently disagrees with the kernel's (MILESTONES, ordering correction).
  WEV_DESTROYED: 5,
  //: A pointer inside the window's own surface, in SURFACE pixels — not CSS px and not page
  //: coordinates, because a process knows only its own surface. `a` and `b` are x and y, `c` is
  //: the button bitmask, and `mods` carries DOWN/UP/MOVE below beside the keyboard modifiers.
  WEV_POINTER: 6,
  //: The drag events. FOUR AND NOT FIVE: there is NO `DRAG_OVER` — enter, leave and drop are
  //: edges, at most three per target per gesture (constraint 243).
  //: ENTER and DROP carry the position in `a`,`b` and THE OFFER MASK in `c`, so a target can decide
  //: whether it can accept before any bytes exist — which is what a typed clipboard is for. The
  //: position's UNIT follows the window's content mode: surface pixels for a surfaced window, CELLS
  //: for a text one, which are the two units `WEV_POINTER` and `WEV_RESIZE` already use
  //: (constraint 248).
  WEV_DRAG_ENTER: 7,
  WEV_DRAG_LEAVE: 8,
  WEV_DROP: 9,
  //: To the SOURCE's window when the gesture ends: `a` is the effect that took place (0 for
  //: nothing), `b` the target winid or 0. Without it a MOVE source cannot know whether to delete
  //: what it moved.
  WEV_DRAG_DONE: 10,
  //: THE SHOW STATE CHANGED: `a` is the new state, `b` the one it came from.
  WEV_STATE: 11,
  //: ONE OF THIS WINDOW'S PUBLISHED ITEMS WAS ACTIVATED: `a` is its INDEX in the list the
  //: window last published, `b` its flags, and `c` the `WITEM_*` bit saying WHERE it was activated
  //: from — a desktop icon, a start-menu row or a jump-list command are the same row in three
  //: places, and a program that cares can tell them apart.
  WEV_ITEM: 12,
  //: THE CLIENT CONTENT BOX CHANGED, in DEVICE pixels — the unit `win_surface` takes and the
  //: unit `SURFACE_MAX_PX` is sized in. `a` = width, `b` = height, `c` = the device-pixel ratio in
  //: 16.16 fixed point. THE RATIO RIDES THE RECORD because a process has no other route to it:
  //: the only dpr channel runs page -> kernel (src/wm/winhost.mjs:95 -> kernel.mjs:2033) and the
  //: kernel kept only the square. A program's layout constants are CSS px; this is what converts
  //: them.
  //:
  //: IT IS NOT `WEV_RESIZE`, and the two must not be merged. `WEV_RESIZE` carries CELLS
  //: (src/kernel/wins.mjs:387) and `src/bin/term.mjs:277` feeds them to `winsizeSet` — a
  //: reinterpretation would resize a terminal's grid to 640x440 columns. It also fires for changes
  //: `WEV_RESIZE` suppresses: a resize that changed no cell count changed every pixel of a surface.
  WEV_CLIENT: 13,
  //: THE WHEEL TURNED. `a` = the x delta, `b` = the y delta, both SIGNED, and `c` = the
  //: pointer's position packed by `packWheelPoint`. The deltas and the position are in the SAME
  //: unit, and that unit is the one `WEV_POINTER` and `WEV_RESIZE` already use (constraint 248):
  //: SURFACE px for a surfaced window, CELLS for a text one. NOT device px — that is
  //: `win_surface`'s unit and nothing else's.
  WEV_WHEEL: 14,
  WEV_MAX: 14,

  //: The scale of `WEV_CLIENT`'s `c`: one unit is 1/65536 of a ratio. `dprFixed` encodes with it
  //: and `clientBoxAt` decodes with it, which are the kernel's side and a process's — so the
  //: factor is written once and neither side can halve the other's dpr.
  DPR_FIXED_ONE: 1 << 16,

  //: `mods` on a WEV_POINTER. A move with no button held is a hover, which is the zero case.
  WPTR_DOWN: 0x10,
  WPTR_UP: 0x20,
  WPTR_MOVE: 0x40,
  /** HOW MANY CLICKS THIS PRESS IS, on the DOWN record, from the browser's `event.detail`.
   *
   *  `detail` is 1, 2, 3 for the three presses of a triple-click.
   *
   *  ON THE DOWN RECORD ONLY, because that is where `detail` is meaningful: the UP of a
   *  double-click carries its own `detail` and a program reading both would open a row twice. */
  WPTR_CLICK2: 0x80,
  WPTR_CLICK3: 0x100,
  /** THE POINTER LEFT THIS WINDOW, and it is the only pointer record that carries no usable
   *  position: the event fires at a point outside the surface, so `a` and `b` are whatever the
   *  page reported and a program MUST clear its hover rather than hit-test them. Without it a lit
   *  row stays lit forever — the last hover a window ever gets is the one nearest the edge.
   *
   *  IT IS EXCLUSIVE OF THE OTHER THREE. A record is a press, a release, a move or a leave, never
   *  two, which is what lets `WinMgr`'s tail replacement compare the WHOLE `mods` word: a leave
   *  followed by a hover must not be swallowed by it (`bench/m19-hover/probe.py`). */
  WPTR_LEAVE: 0x200,

  //: Modifier bits on WEV_KEY, in `mods`. The widget translates Ctrl into a C0 byte, so these are
  //: for a reader that wants to know what was held, never for deriving the byte.
  WMOD_SHIFT: 0x1,
  WMOD_CTRL: 0x2,
  WMOD_ALT: 0x4,
  //: The fourth modifier, and the reason the wheel flags below sit at 0x400 rather than at 0x8.
  //: Named META and not CMD or WIN because `KeyboardEvent.metaKey` is what the page reads, and the
  //: key it names differs by platform while the bit does not.
  WMOD_META: 0x8,

  /**
   * A key record that is a release, not a press. Constraint 389's own stated closure.
   *
   * 389 recorded that the window ABI carries a press and no release, so a held direction cannot be
   * read, and deferred the fix: "a released key is a fact every program would then have to handle
   * and no other program needs it yet." `src/bin/doom.mjs` needs it now, and the deferral's reason
   * is what shapes this -- a release is OPT-IN per window (`WINF_KEY_RELEASE`), so a program that
   * does not ask cannot be handed one. `sh`, `files` and `editor` are unaffected by construction
   * rather than by review.
   *
   * It is a `mods` bit on an ordinary `WEV_KEY` and not a new event type, because a release
   * carries exactly what a press carries -- the same bytes or keysym, the same modifiers -- and
   * differs only in direction. A second type would duplicate `keyBytesOf` and `keysymOf`.
   */
  WMOD_RELEASE: 0x1000,

  /** `mods` on a WEV_WHEEL.
   *
   *  `WWHEEL_PAGE` says the delta is in PAGES rather than the record's normal unit — a reader's
   *  `deltaMode` is not always pixels and a viewport-sized jump is not a rounding of one.
   *  `WWHEEL_COALESCED` says this record is the SUM of more than one notch, which a program needs
   *  in order to report honestly and which `WinMgr.feed` masks out of anything the page posts: the
   *  kernel is the only thing that may claim it coalesced. */
  WWHEEL_PAGE: 0x400,
  WWHEEL_COALESCED: 0x800,

  /* A KEY THAT IS NOT BYTES, carried on a `WEV_KEY` whose byte length `a` is 0 and whose keysym
   * is in `c`.
   * DENSE AND FROM 1, because 0 is what `c` holds on a key that IS bytes, and a zeroed record
   * must not decode as a keysym. `keysymOf` returns 0 for anything that is not one.
   */
  WKEY_LEFT: 1,
  WKEY_RIGHT: 2,
  WKEY_UP: 3,
  WKEY_DOWN: 4,
  WKEY_HOME: 5,
  WKEY_END: 6,
  WKEY_PAGE_UP: 7,
  WKEY_PAGE_DOWN: 8,
  WKEY_DELETE: 9,
  WKEY_INSERT: 10,
  //: The context-menu key. It is a KEY and not a gesture, so a menu raised from it is raised at the
  //: selection rather than at a pointer — which is why `win_menu` takes coordinates from the
  //: caller and does not read the pointer itself.
  WKEY_MENU: 11,
  WKEY_F1: 12,
  WKEY_F2: 13,
  WKEY_F3: 14,
  WKEY_F4: 15,
  WKEY_F5: 16,
  WKEY_F6: 17,
  WKEY_F7: 18,
  WKEY_F8: 19,
  WKEY_F9: 20,
  WKEY_F10: 21,
  WKEY_F11: 22,
  WKEY_F12: 23,
  WKEY_MAX: 23,

  /** How many events one window queues before it drops them, counted and published in
   *  `/proc/<pid>/win/<winid>`. The per-fd bound constraint 42 requires — see src/kernel/wins.mjs.
   *  256 records is 4 KiB, the same order as the pty's input queue it sits beside. */
  WIN_EVENT_CAP: 256,

  //: `win_set`'s `what`. One call with a selector rather than four calls, because every one of them
  //: is "change a field of this window" and the kernel's answer is the same post to the page.
  WIN_SET_TITLE: 1,
  WIN_SET_BOX: 2,
  //: a2 = the SCOPE, a3 = the BEHAVIOUR. Two axes and not one: an owned window needs both
  //: (constraint 226).
  WIN_SET_MODAL: 3,
  //: a2 = the SHOW STATE.
  WIN_SET_STATE: 4,
  //: a2 = the ROLE. What a window IS to the shell, which is a different question from what it
  //: looks like: the desktop is a window at the bottom of the stack with no frame and no taskbar
  //: button, and nothing about that is expressible as geometry.
  WIN_SET_ROLE: 5,
  /** a2 = a `WCUR_*` value, applied to this window's CLIENT AREA.
   *
   *  A CLOSED ENUM AND NOT A STRING, for the reason `DL_TEXT` takes a family and not a font: a
   *  process naming its own CSS cursor would reach the page's stylesheet through a syscall
   *  argument, and `url(...)` is a fetch. The kernel refuses a value above `WCUR_MAX` with
   *  -EINVAL, so the page renders a name out of `WCUR_CSS` and never one it was handed.
   */
  WIN_SET_CURSOR: 6,

  /**
   * THE SHOW STATE. Win32 calls it that (`ShowWindow`'s `SW_*`) and the name is worth keeping,
   * because "state" alone collides with the modality axes above and with the process state.
   */
  WST_NORMAL: 0,
  //: Minimized: no frame on screen, no blurred area, and STILL A WINDOW — its fd is live, its
  //: events still queue, and its process is none the wiser except for the `WEV_STATE` it is told.
  WST_MIN: 1,
  //: Maximized to the WORK AREA. Not to the screen: a maximized window that covered the taskbar
  //: would be a window a user cannot get out from under.
  WST_MAX: 2,
  //: Aero Snap's two halves. A third and fourth value rather than a flag on MAX, because a snapped
  //: window restores to its own box and a maximized one does not stop being maximized when you
  //: drag it to an edge.
  WST_SNAP_L: 3,
  WST_SNAP_R: 4,
  WST_LIMIT: 4,

  /**
   * THE ROLE. What the shell does with this window, as a closed enum the kernel enforces.
   */
  WROLE_NORMAL: 0,
  //: The desktop surface: pinned to the bottom of the stack, no frame, no taskbar button, sized to
  //: the work area by the shell. Its `win_items` are the desktop's icons.
  //:
  //: MODELLED ON `_NET_WM_WINDOW_TYPE_DESKTOP`, which EWMH describes as "a single window
  //: containing desktop icons with the same dimensions as the screen", existing so a desktop
  //: environment can "have full control of the desktop, without the need for proxying root window
  //: clicks" (http://specifications.freedesktop.org/wm/latest/ar01s05.html).
  WROLE_DESKTOP: 1,
  /**
   * The SHELL'S DATA PROVIDER: a window that publishes rows and renders nothing. Frameless, absent
   * from the window list and from the taskbar's own buttons, never raised, never surfaced.
   *
   * MODELLED ON `_NET_WM_WINDOW_TYPE_DOCK` — EWMH's "dock or panel feature"
   * (`docs/research/10-freedesktop-shell.md`).
   */
  WROLE_DOCK: 2,
  /**
   * THE SCREEN SAVER: the one window that covers the WHOLE desktop, the shell's own strip
   * included, and that no other window may be raised over while it lives.
   *
   * MODELLED ON X11's screen saver, which is the SERVER's and not a client's: `XSetScreenSaver`
   * sets the timeout in the server, the server counts the idle time, and MIT-SCREEN-SAVER publishes
   * that count to a client through `XScreenSaverQueryInfo`'s `idle` field
   * (<https://www.x.org/releases/X11R7.7/doc/scrnsaverproto/saver.html>). The division is kept
   * here: the KERNEL counts idle because it is the one place a WINDOW'S input enters
   * (`WinMgr.feed`), it
   * publishes the count on `/proc/idle`, and the thing that DRAWS is an ordinary process holding an
   * ordinary window fd. The role is what the kernel enforces about that window, and nothing else.
   *
   * WHY IT IS A ROLE AND NOT A STATE: `WST_MAX` is the work area (`Win.boxForState`), which stops
   * at the taskbar. A screen saver a reader can see their taskbar through is not one. The two axes
   * are already separate — a role says what the shell DOES with a window, a state says how big the
   * reader asked for it — and a saver is a fact about the first.
   */
  WROLE_SCREENSAVER: 3,
  WROLE_LIMIT: 3,

  /**
   * THE CURSOR, as a closed enum DENSE FROM 0, because 0 is the value a window nobody has set
   * carries and that value has to mean "the ordinary arrow". `WCUR_CSS` below names each one for
   * the page, indexed by the number, so a value and its CSS keyword cannot drift.
   */
  WCUR_DEFAULT: 0,
  //: The I-beam. Over an editable field, and over a label a rename is in progress on.
  WCUR_TEXT: 1,
  //: The hand. Over something a SINGLE click activates, which a file row is not: its activation
  //: verb is the platform's click COUNT (constraint 300).
  WCUR_POINTER: 2,
  //: `paint`'s. The one cursor whose hotspot has to be a point rather than a corner.
  WCUR_CROSSHAIR: 3,
  //: Over something a press-and-drag MOVES, which is how a drag source says so before the button
  //: goes down. The drag itself is `src/kernel/dataobj.mjs`'s session and sets no cursor.
  WCUR_MOVE: 4,
  //: Busy AND STILL READING ITS QUEUE. There is deliberately no `wait`: "this program is not
  //: answering" is the page's own verdict from M7's not-responding detector, and a process that
  //: could claim it would be claiming something it cannot know about itself.
  WCUR_PROGRESS: 5,
  //: A column divider in a list header. The one splitter a program in this system draws.
  WCUR_COL_RESIZE: 6,
  //: Over a target that will refuse what is being dragged. The cursor half of a typed refusal
  //: (constraint 241).
  WCUR_NOT_ALLOWED: 7,
  WCUR_MAX: 7,

  /**
   * THE SCOPE: which windows a modal window affects. Computed by walking the owner chain, so a
   * window with no owner can be system-modal and nothing else.
   */
  WMODAL_NONE: 0,
  //: Its OWNER only. A save dialog over the document it belongs to.
  WMODAL_WINDOW: 1,
  //: Every window of the owner's PROCESS. The owner's pid and not the dialog's: a picker broker's
  //: dialog is owned by the requesting app's window and runs in the broker, and it is the APP that
  //: must be blocked.
  WMODAL_APP: 2,
  //: Everything but itself and its own descendants. There is no second user, so this is the
  //: honest spelling of "nothing else may be touched until this is answered".
  WMODAL_SYSTEM: 3,
  WMODAL_MAX: 3,

  /**
   * THE BEHAVIOUR, SerenityOS's four values, which is the axis M9's plan was missing.
   * `docs/research/08-hobbyist-os-survey.md` carries the reference and the file it lives in.
   */
  //: Ordinary. Stacks and raises like anything else.
  WMODE_MODELESS: 0,
  //: Never takes the stack from its owner: a tooltip or a status bubble. It is raised WITH its
  //: owner and never above a sibling.
  WMODE_PASSIVE: 1,
  //: Always above its owner and does not block it — a palette or a toolbox.
  WMODE_RENDER_ABOVE: 2,
  //: Above its owner AND the owner cannot be raised over it. The only mode that refuses a raise.
  WMODE_BLOCKING: 3,
  WMODE_MAX: 3,

  //: `win_create` flags. A window with no owner passes 0 for the owner winid, which is why winids
  //: start at 1.
  WIN_F_NONE: 0,

  /**
   * M8's DISPLAY LIST OP. One fixed-width record, for the reason the event record is one: a batch
   * that could split an op in half would make the kernel's count and the page's replay disagree
   * about where the next op starts.
   *
   * 32 bytes: a u16 op, a u16 flags, and six i32 arguments.
   */
  DLOP_BYTES: 32,
  DL_OP: 0, DL_FLAGS: 2, DL_A0: 4, DL_A1: 8, DL_A2: 12, DL_A3: 16, DL_A4: 20, DL_A5: 24,
  //: A RESERVED WORD, written zero and preserved. The encoder writes it; nothing reads it.
  DL_RESERVED: 28,

  //: The ops. 0 is not used, so a record read out of a zeroed buffer is not a valid op.
  //: EVERY COLOUR IS AN RGBA u32, 0xRRGGBBAA, which is the one place the colour encoding is
  //: declared — the page unpacks it in `src/wm/surface.mjs` and nowhere else.
  DL_CLEAR: 1,          // a0 = rgba. The whole surface.
  DL_FILL_RECT: 2,      // a0..a3 = x, y, w, h; a4 = rgba
  DL_STROKE_RECT: 3,    // a0..a3 = x, y, w, h; a4 = rgba; a5 = line width
  DL_LINE: 4,           // a0..a3 = x0, y0, x1, y1; a4 = rgba; a5 = line width

  /*
   * `DL_TEXT` declares the run and `DL_TEXT_DATA` carries its bytes, in a0..a5 as six little-endian
   * u32 words — 24 bytes per record, `ceil(len / 24)` of them, immediately after the header. A
   * header whose data records are missing or short is REFUSED by the kernel rather than drawn
   * partially (constraint 293): half a filename is a filename, and a reader cannot tell it from the
   * real one.
   */
  // a5 IS READ ONLY UNDER `DLT_ELLIPSIS`, where it is the run's maximum width in surface px.
  DL_TEXT: 5,           // a0,a1 = x,y (TOP-left); a2 = px size; a3 = byte length; a4 = rgba
  DL_TEXT_DATA: 6,      // a0..a5 = 24 bytes of UTF-8, little-endian words
  /*
   * a0..a3 = x, y, w, h in SURFACE px, like every other display-list coordinate.
   *
   * IT IS STATE: `replay` MUST reset the clip at the top of every batch, or batch N+1 draws
   * nothing — a window that went blank on its next repaint, with no error (`bench/m17-wheel/probe.mjs`).
   */
  DL_CLIP: 7,           // a0..a3 = x, y, w, h. flags & DLC_RESET drops the clip instead.

  /*
   * a0, a1 = destination x, y in SURFACE px, like every other display-list coordinate and NOT
   * device px — that is `win_surface`'s unit alone, and a surface is not obliged to be the client
   * box (constraint 248). a2 = the data-object fd, read through `blitFdOf` so the kernel's reader
   * and the renderer's are one function.
   * THERE IS NO DESTINATION SIZE: the extent is the payload's own `BMP_W`/`BMP_H`.
   */
  DL_BLIT: 8,           // a0,a1 = dest x,y (TOP-left); a2 = data-object fd
  DL_MAX: 8,

  /** `DL_CLIP`'s flags. ONE BIT, and it is bit 1 rather than bit 0 so that a zeroed flags word is
   *  not a reset: an op built by a caller that forgot to set `flags` sets the rectangle it named,
   *  which is the harmless reading. A reset takes no rectangle and a0..a3 are ignored.
   */
  DLC_RESET: 2,

  //: `DL_TEXT`'s flags. A FAMILY AND AN ALIGNMENT, which is everything a list needs and nothing
  //: more: a column of numbers has to be right-aligned to be comparable, and a monospace run is
  //: how a size or a pid lines up at all. Bold is the one weight a caption or a header needs.
  DLT_BOLD: 1,
  DLT_MONO: 2,
  DLT_RIGHT: 4,
  DLT_CENTER: 8,
  /**
   * `a5` IS A MAXIMUM WIDTH IN SURFACE PX, and a run wider than it is truncated with an
   * ellipsis by the renderer. Without the flag `a5` is ignored, which is what makes it additive:
   * `encodeTextRun` writes `a5: 0` unless asked.
   */
  DLT_ELLIPSIS: 16,

  /**
   * THE SURFACE BUDGET, in device pixels, across every window of every process. The blur
   * governor is an admission controller over area (constraint 49) and constraint 17's process cap
   * exists because one renderer is shared — so the kernel refuses a surface it cannot account
   * rather than discovering the ceiling as a dead tab.
   *
   * 64 M px is just above the 58–63 M device-px wall gap-04 measured for compositing, so a run
   * that hits this budget is a run that was about to hit the real one. It is NOT the governor:
   * that admits and degrades, and this only refuses.
   */
  SURFACE_BUDGET_PX: 64 * 1024 * 1024,

  /** The largest single surface, in device pixels. A maximized window at dpr 2 is 3.69 M
   *  (constraint 49), so 16 M leaves room for a 4× one and refuses a typo. */
  SURFACE_MAX_PX: 16 * 1024 * 1024,

  /** Windows per process. A process that could create them without limit would exhaust the page's
   *  DOM the way an unbounded worker count exhausts the renderer (constraint 17's shape). */
  WIN_CAP: 32,

  /* The record is `dirent`'s shape and for its reason: a fixed header, a variable name, and the
   * whole thing padded to 4 so the next header is aligned.
   */

  //: `[u16 icon][u16 flags][u16 label bytes][u16 owner]`, then the label, then padding to 4.
  WITEM_HEADER: 8,
  WIT_ICON: 0, WIT_FLAGS: 2, WIT_LEN: 4, WIT_OWNER: 6,

  /**
   * Which row this row is an action on — the fourth field, and 0 means none.
   *
   * STORED 1-Based because row 0 IS A Real row. An absent owner and an owner of the first row
   * cannot both be spelled `0`, so the field carries `index + 1` and `decodeWinItems` hands back a
   * 0-based `owner` or `null`.
   *
   * What it means: a row with an owner is NOT drawn inline in the surface its flags name. The
   * shell draws it when a reader asks that surface's owning row for its actions — a right-click —
   * which is what every desktop calls a context menu on an item, and where Windows 7 keeps "Pin to
   * Taskbar". `src/bin/desktop.mjs` publishes the pin toggles this way.
   *
   * The flags still name the list the index belongs to, which is why an owned row keeps
   * `WITEM_MENU` instead of taking `WITEM_CONTEXT`. `WEV_ITEM`'s `c` of `WITEM_CONTEXT` indexes the
   * rows of an OPEN `win_menu` and NOT the published list — two lists in the kernel
   * (`src/wm/taskbar.mjs`'s `openContextMenu` says so in as many words) — so an owned row that
   * reported `WITEM_CONTEXT` would be an index into the wrong one. The owner moves WHERE a row is
   * drawn; it never moves which list it is indexed in.
   *
   * Nesting is not interpreted, and that is a stated limit rather than a silent one: the codec
   * refuses a row that owns ITSELF, but a row owning a row that is itself owned is carried, and
   * the shell draws one level. `win_menu` rows may carry the field and nothing reads it — a menu
   * is already the popup.
   */
  WIT_OWNER_NONE: 0,

  /** Rows one window may publish. A list a shell has to draw is a list a reader has to read, and
   *  64 is already more than a Windows 7 jump list shows. A program with more has a window to put
   *  them in.
   *
   *  That argument is about ONE list, and what this bounds is the SUM. `src/bin/desktop.mjs`
   *  carries five surfaces through a single published list — desktop icons, the start menu, the pin
   *  toggles, the jump list and the tray — and no reader ever reads 64 rows at once. So the number
   *  a reader of the paragraph above would derive is not the number that binds: measured at 44
   *  programs in `/usr/bin`, that one window wants 65 to 68 rows, bounded by driving `check_m22` at
   *  caps of 64, 68, 72 and 256. It overflowed when one milestone added a program and another added
   *  four, neither of which approached 64 on any surface of its own.
   *
   *  The publisher's row ORDER is what carries the consequence, because the cut takes the tail —
   *  so `desktop.mjs` puts the pin toggles last, those being the only one of the five reachable
   *  another way. A per-surface budget is the shape this wants and is not built; raising the number
   *  would not fix a cap whose stated reason does not describe what it limits. */
  WIN_ITEM_CAP: 64,

  /** One label's bytes. Shorter than `NAME_MAX` on purpose: this is a caption on a 75-px icon,
   *  not a filename, and a 255-byte label is a label nothing can lay out. The publisher truncates
   *  — a refusal would make a long filename unpublishable. */
  WITEM_LABEL_MAX: 64,

  //: WHERE a row appears, as bits. A row may appear in more than one place, which is why these are
  //: bits and not an enum: `files` belongs on the desktop and in the start menu both.
  WITEM_DESKTOP: 0x1,
  WITEM_MENU: 0x2,
  WITEM_JUMP: 0x4,
  //: A rule, not a row: the label is ignored and the shell draws a separator. Windows 7's jump
  //: lists are grouped by them and a list without them reads as one undifferentiated column.
  WITEM_SEPARATOR: 0x8,
  //: This row is a CONTAINER — a directory. The shell may draw it differently; what it means is
  //: the publisher's business, because only the publisher knows what activating it does.
  WITEM_CONTAINER: 0x10,
  //: Drawn greyed and not activatable. Windows 7's own rule for an inapplicable command, which
  //: this project already follows for the caption buttons: a live-looking row that does nothing is
  //: the defect.
  WITEM_DISABLED: 0x20,
  //: This row was shown in a CONTEXT MENU — the fourth place, after the desktop, the start
  //: menu and a jump list. It is a `WITEM_*` bit for their reason: a row belongs in a context menu
  //: and in a jump list both, and `WEV_ITEM`'s `c` reports WHICH place it was picked from, so a
  //: publisher that shows one row in two places can still tell the two gestures apart.
  WITEM_CONTEXT: 0x40,
  /**
   * THE TASKBAR'S OWN STRIP — the fifth place, after the desktop, the start menu, a jump list
   * and a context menu. A row with this bit is drawn in the bar itself rather than in a popup, so
   * it is visible with nothing open and a click on it is the reader's first gesture, not their
   * second.
   *   `WITEM_TRAY` alone              a STATUS icon. Not a launcher: it stands for a process that
   *                                   is already running, and it goes when that process does.
   *   `WITEM_TRAY | WITEM_MENU`       a PINNED BUTTON. A launcher — which is exactly what a pinned
   *                                   Windows 7 program is, a start-menu program a reader moved
   *                                   into the bar — so it keeps the `WITEM_MENU` route that
   *                                   already runs one and adds no second way to start a program.
   */
  WITEM_TRAY: 0x80,
  WITEM_FLAGS_ALL: 0xff,

  /**
   * THE ICON SET, as a closed dense table the PAGE draws and a PROGRAM chooses from.
   *
   * WHY AN ID AND NOT A PATH OR BYTES. Windows 7's icons cannot be shipped (constraint 37), so
   * every icon here is redrawn as vector art in `src/wm/icons.mjs`.
   * 0 IS A VALID ICON here, unlike an event type: a row that names nothing gets the generic one,
   * which is what a reader should see for a file nothing recognises.
   */
  WICON_GENERIC: 0,
  WICON_FOLDER: 1,
  WICON_TEXT: 2,
  WICON_IMAGE: 3,
  WICON_PROGRAM: 4,
  WICON_TERMINAL: 5,
  WICON_PAINT: 6,
  WICON_EDITOR: 7,
  WICON_FILES: 8,
  WICON_COMPUTER: 9,
  WICON_TRASH: 10,
  WICON_DOOM: 11,
  /** The colour scheme itself, as a thing a reader can press. Drawn only by `src/wm/icons.mjs`
   *  and `scripts/mkicons.py` — the ABI carries an icon ID and knows no names (D39). */
  WICON_THEME: 12,
  /** THE CONTROL PANEL AS A PLACE, which is not the same subject as the scheme above and is why
   *  this is a second id rather than a reuse. freedesktop names them apart — `preferences-system`
   *  for the control centre, `preferences-desktop-theme` for appearance — and Windows 7 draws them
   *  apart: one is where settings live, the other is one setting. A row that pressed the theme's
   *  icon and opened a panel with a page for it would be telling a reader the two are one thing. */
  WICON_CONTROL: 13,
  /* A magnifying glass. The observability window's, and the id is named for the PICTURE and not
   * for that program: the ABI holds an icon set and knows no program names, which is the same
   * reason `src/libos/std.mjs` owns the `.desktop` `Icon=` mapping and this table does not.
   * 14 AND NOT 11: this branch claimed 11, then 12, and each was taken by a slot that had already
   * shipped on main -- `WICON_DOOM`, then `WICON_THEME`. Shipped ABI wins and the unmerged
   * claimant moves, every time. */
  WICON_SEARCH: 14,

  /**
   * `win_create`'s FLAGS word, which the ABI has always documented and nothing has ever set.
   *
   * `WINF_KEY_RELEASE` asks for `WMOD_RELEASE` records. A window that does not set it is never
   * sent one, which is what lets a release exist at all without auditing every program that reads
   * a key.
   */
  WINF_KEY_RELEASE: 0x1,
  WICON_LIMIT: 14,

  /* These two are here and not in `src/wm/aero.mjs` because they are a fact BOTH SIDES must
   * agree on: constraint 49 requires the blur governor to account each glass element's BORDER
   * BOX, and the governor is the kernel's (constraint 226). */

  /** The caption strip's height, in CSS px. 7.css's measured Win7 caption. */
  WIN_CAP_H: 29,
  /** The left, right and bottom frame inset, in CSS px. 7.css's 6 px. */
  WIN_INSET: 6,
  /* The two grip extents that are NOT `WIN_INSET`, here for the same reason the two above are: a
   * second reader derives from them. `src/wm/window.mjs` writes a grip's box INLINE and
   * `src/wm/aero.mjs` offsets it OUTWARD under a coarse pointer, and the offset is the GROWTH --
   * the target size minus the native extent -- so a skin that restated either number would place
   * the grown grip over the frame's own controls. That is not hypothetical: it is what shipped
   * once (376). */
  /** The top grip's height, in CSS px. SMALLER than `WIN_INSET` and deliberately so: it overlaps
   *  the caption's first few pixels, which is Windows 7's own geometry -- the top edge resizes and
   *  the rest of the caption drags. */
  GRIP_N_PX: 4,
  /** A corner grip's side, in CSS px. Bigger than any edge, because a corner must win over the two
   *  edges it sits between. */
  GRIP_CORNER_PX: 10,

  /**
   * The blur governor's two edges, in BLURRED DEVICE PIXELS PER FRAME.
   *
   * A threshold on a continuous input must have hysteresis and both edges must be checked, so this
   * is a pair and not a number: glass goes flat above `BLUR_OFF_AT` and comes back below
   * `BLUR_ON_AT`. One threshold would oscillate for any desktop sitting on it — open a window,
   * flatten, which lowers the area, unflatten, which raises it.
   *
   * SOURCED, NOT CHOSEN. gap-04 measured the wall at 58–63 M device px per frame (constraint 36):
   * 120 fps held at 58 M and halved to 62 fps at 63 M. 45 M off / 36 M on are
   * `docs/designs/fidelity-first.md`'s own figures, quoted in `docs/designs/REVIEW-FINDINGS.md`
   * §3's correction, and they sit far enough below 58 M that a degrade happens before the cliff
   * rather than on it.
   */
  BLUR_OFF_AT: 45 * 1000 * 1000,
  BLUR_ON_AT: 36 * 1000 * 1000,

  /**
   * THE FORMATS. A CLOSED, DENSE TABLE AND NOT A REGISTRY: the offer travels as ONE WORD in a
   * register and in an event record's `c` field (constraint 240).
   *
   * 0 IS NOT A FORMAT, so a zeroed register and an uninitialised event field are not one.
   */
  DOBJ_TEXT: 1,
  //: Windows' CF_HDROP, as this filesystem spells it: absolute paths, NUL-separated, no trailing
  //: NUL. The format that makes "drag a file" expressible at all.
  DOBJ_PATHS: 2,
  //: OPAQUE bytes of a PNG. The KERNEL does not decode it, and that has not changed: a process
  //: does, in an awaited turn, and hands the pixels back as `DOBJ_BITMAP` (`bench/m23-blit/`,
  //: `bench/img-formats/`). An unreadable format is still REFUSED by name rather than pasted as a
  //: path (constraint 247).
  DOBJ_PNG: 3,
  //: Windows' CF_BITMAP: a `[u32 w][u32 h]` header and then w x h RGBA8 rows, top row first. The
  //: one image format anything here can actually RENDER: `DL_BLIT` names a payload in this shape
  //: and the kernel validates it with `decodeBitmap` rather than with a decoder (constraint 317).
  DOBJ_BITMAP: 4,
  /*
   * THE OTHER THREE ENCODINGS A PROCESS CAN TURN INTO PIXELS, each opaque bytes like the PNG.
   *
   * MEASURED AND NOT ASSUMED. `bench/img-formats/` ran a real process in a stripped realm in both
   * engines: PNG, JPEG, GIF and WebP all decode through `createImageBitmap` in an awaited turn, and
   * the three lossless ones come back pixel-exact against `/usr/share/logo.rgba`. They are separate
   * ids rather than one `DOBJ_IMAGE` because the offer is a SET and a receiver that can take a GIF
   * and not a WebP must be able to say so — which is the whole of what a typed clipboard buys.
   *
   * THERE IS NO `DOBJ_SVG`, and that is a measurement and not an omission. `createImageBitmap`
   * REJECTS an SVG blob in Chrome and in Firefox — "The source image could not be decoded" — a
   * worker having no document to resolve an intrinsic size against, so a process cannot rasterize
   * one at all. `/usr/share/logo.svg` ships as that measurement's subject and nothing draws it.
   * `bench/img-formats/results-{headless,firefox}.json` carry both engines' rows.
   *
   * ONE FORMAT FOR `.jpg` AND `.jpeg`: the two extensions are one encoding, and a second id would
   * be a receiver having to offer both to mean one thing.
   */
  DOBJ_JPEG: 5,
  DOBJ_GIF: 6,
  DOBJ_WEBP: 7,
  DOBJ_FMT_MAX: 7,

  //: The bitmap payload's header, declared where the format is. A second reader computing `8 +
  //: w*h*4` for itself is the drift this table exists to stop.
  BMP_W: 0, BMP_H: 4, BITMAP_HEADER: 8,

  /**
   * WHERE an object is published, and where one is opened FROM. ONE ENUM for both because the
   * clipboard is a value of each; `offer` refuses DROP and `open` refuses DRAG, by name, rather
   * than each call carrying half a table.
   */
  DOBJ_WHERE_CLIPBOARD: 1,
  DOBJ_WHERE_DRAG: 2,
  DOBJ_WHERE_DROP: 3,
  DOBJ_WHERE_MAX: 3,

  //: `dataobj_set`'s flags. Absent, a set REPLACES that format's bytes; with it, it appends — which
  //: is how a payload larger than one byte region is written, the same short-count loop `write(2)`
  //: uses (docs/ABI.md decision 4).
  DOBJ_F_APPEND: 1,

  //: The drop effects a source allows and a drop reports, as bits. There is no NEGOTIATION — a
  //: target cannot answer "I would take a copy but not a move" — because nothing here has two
  //: answers yet; see MILESTONES' M10 "what is not done".
  DOBJ_EFFECT_COPY: 1,
  DOBJ_EFFECT_MOVE: 2,

  /** One object's payload ceiling, over all its formats. -EFBIG above it: an object nothing can
   *  carry is a refusal and not a short count, because the formats are a SET and a half-written
   *  image is not a smaller image. */
  DOBJ_MAX_BYTES: 1024 * 1024,

  /** Every live object's payload, together. -ENOMEM above it, which is the surface budget's
   *  argument applied
   *  to the other kernel-owned allocation: the kernel refuses what it cannot account rather than
   *  discovering the ceiling as a dead tab (constraint 246). */
  DOBJ_BUDGET_BYTES: 8 * 1024 * 1024,

  /** Live objects PER PROCESS, which is `WIN_CAP`'s shape and for its reason: a global cap would
   *  let one program's leak refuse every other program's copy, and a process that created them
   *  without limit would grow the kernel's own map the way an unbounded worker count grows the
   *  renderer (constraint 17's shape). */
  DOBJ_CAP: 32,

  /**
   * How long a drag session may go WITHOUT A POINTER REPORT before the kernel cancels it, releases
   * the payload and tells the source nothing happened.
   *
   * IT BOUNDS IDLE TIME AND NOT THE GESTURE (constraint 239): every motion sample re-arms this.
   */
  DRAG_IDLE_MS: 5000,

  // `spawn`'s file actions, posix_spawn-shaped. The two a shell needs and no more: a case that
  // does not exist yet must not get a parameter (CLAUDE.md, general enough and no further).
  SPAWN_DUP2: 1,
  SPAWN_CLOSE: 2,

};

export const {
  SEQ, STATUS, RLEN, SIGPEND, CALLID, UID, NR,
  A0, A1, A2, A3, A4, A5, A6, A7, R0, R1, KDOWN_SEEN, KDOWN_MS,
  IDLE_PARK, P_PROGRESS, H_MAGIC, H_VERSION,
  SAB_BYTES, BYTE_OFF, DATA_OFF, LEN_I32, MAX_INLINE,
  SYS_getpid, SYS_write, SYS_clock_nanosleep, SYS_open, SYS_fsync,
  SYS_spawn, SYS_exit, SYS_waitpid, SYS_kill, SYS_sigaction, SYS_setpgid,
  SYS_sched_yield, SYS_getppid, SYS_getpgid, SYS_setsid, SYS_perform,
  SYS_close, SYS_read, SYS_pread, SYS_pwrite, SYS_seek, SYS_fstat, SYS_ftruncate,
  SYS_mkdir, SYS_rmdir, SYS_unlink, SYS_rename, SYS_symlink, SYS_readlink, SYS_link,
  SYS_stat, SYS_lstat, SYS_chmod, SYS_chown, SYS_readdir, SYS_truncate, SYS_statfs,
  SYS_dup, SYS_dup2, SYS_pipe2,
  SYS_pty_open, SYS_tty_get, SYS_tty_set, SYS_tty_winsize_get, SYS_tty_winsize_set,
  SYS_poll, SYS_ioctl, SYS_chdir,
  SYS_win_create, SYS_win_destroy, SYS_win_set, SYS_win_surface, SYS_win_draw,
  SYS_win_raise,
  SYS_dataobj_create, SYS_dataobj_set, SYS_dataobj_get, SYS_dataobj_offer, SYS_dataobj_open,
  SYS_win_items, SYS_win_menu,
  SYS_utimes, SYS_realpath,
  SYS_env_get, SYS_env_set, ENV_NAME_MAX, ENV_VALUE_MAX, ENV_MAX, ENV_REMOVE,
  NSYS,
  O_RDONLY, O_WRONLY, O_RDWR, O_ACCMODE, O_CREAT, O_EXCL, O_TRUNC, O_APPEND,
  O_DIRECTORY, O_NOFOLLOW, SEEK_SET, SEEK_CUR, SEEK_END, NAME_MAX,
  S_IFMT, S_IFREG, S_IFDIR, S_IFLNK,
  FST_DEV, FST_INO, FST_MODE, FST_NLINK, FST_UID, FST_GID, FST_SIZE,
  FST_ATIM, FST_MTIM, FST_CTIM, FILESTAT_BYTES,
  SFS_BLOCKS, SFS_BFREE, SFS_FILES, SFS_FFREE, SFS_BSIZE, SFS_NAMEMAX, STATFS_BYTES,
  DT_UNKNOWN, DT_DIR, DT_REG, DT_LNK, DE_INO, DE_TYPE, DE_NLEN, DIRENT_HEADER,
  BOOT_LOCK_BUDGET_MS, BOOT_LOCK_FIRST_MS, JOURNAL_IDLE_MS,
  ST_RETURN, ST_INTR, ST_KDOWN,
  F_SINK, F_FILE, F_PIPE_R, F_PIPE_W, F_TTY, F_WIN, F_SYNTH, F_TMP, F_PTY_M, F_DATA,
  PROC_CAP, A_SHM, CALLID_WRAP,
  REARM_MS, HB_PERIOD_MS, HB_MISS_LIMIT,
  GLOBAL_BYTES, G_HEARTBEAT, G_HB_PERIOD_MS, G_KSTATE, G_EPOCH, G_INFLIGHT,
  G_THINK_US, G_STALL_US, G_READY, G_WINDOW, G_BARRIER, G_DEADLINE_LO, G_DEADLINE_HI,
  W_PRE, W_OPEN, W_CLOSED, W_DONE,
  K_BOOT, K_UP, K_PANIC,
  EHOSTGONE, SAB_MAGIC, SAB_VERSION,
  SIGHUP, SIGINT, SIGQUIT, SIGILL, SIGABRT, SIGKILL, SIGUSR1, SIGUSR2, SIGSEGV,
  SIGPIPE, SIGALRM, SIGTERM,
  SIGCHLD, SIGCONT, SIGSTOP, SIGTSTP, SIGTTIN, SIGTTOU, SIGWINCH,
  SIG_DFL, SIG_IGN, SIG_HANDLE,
  WNOHANG, STAT_EXITED, STAT_KILLED,
  CAP_ALL, FD_INFLIGHT_CAP,
  PIPE_CAPACITY, OPEN_MAX, SPAWN_DUP2, SPAWN_CLOSE,
  PTY_INPUT_BYTES, PTY_OUTPUT_BYTES,
  TERMIOS_BYTES, TRM_IFLAG, TRM_OFLAG, TRM_CFLAG, TRM_LFLAG, TRM_CC, TRM_NCCS,
  ISIG, ICANON, ECHO, VINTR, VQUIT, VERASE, VKILL, VEOF, VTIME, VMIN, VSUSP,
  TRM_DEF_INTR, TRM_DEF_QUIT, TRM_DEF_ERASE, TRM_DEF_KILL, TRM_DEF_EOF, TRM_DEF_SUSP,
  WINSIZE_BYTES, WS_ROWS, WS_COLS, WS_XPIXEL, WS_YPIXEL,
  POLLFD_BYTES, PFD_FD, PFD_EVENTS, PFD_REVENTS,
  POLLIN, POLLOUT, POLLERR, POLLHUP, POLLNVAL,
  TIOCGPGRP, TIOCSPGRP,
  WEV_BYTES, WEV_TYPE, WEV_MODS, WEV_A, WEV_B, WEV_C,
  WEV_KEY, WEV_RESIZE, WEV_CLOSE, WEV_FOCUS, WEV_DESTROYED, WEV_MAX,
  WMOD_RELEASE,
  WEV_DRAG_ENTER, WEV_DRAG_LEAVE, WEV_DROP, WEV_DRAG_DONE,
  WEV_STATE, WEV_ITEM, WEV_CLIENT, DPR_FIXED_ONE,
  WST_NORMAL, WST_MIN, WST_MAX, WST_SNAP_L, WST_SNAP_R, WST_LIMIT,
  WROLE_NORMAL, WROLE_DESKTOP, WROLE_DOCK, WROLE_SCREENSAVER, WROLE_LIMIT,
  WCUR_DEFAULT, WCUR_TEXT, WCUR_POINTER, WCUR_CROSSHAIR, WCUR_MOVE, WCUR_PROGRESS,
  WCUR_COL_RESIZE, WCUR_NOT_ALLOWED, WCUR_MAX,
  WITEM_HEADER, WIT_ICON, WIT_FLAGS, WIT_LEN, WIT_OWNER, WIT_OWNER_NONE,
  WIN_ITEM_CAP, WITEM_LABEL_MAX,
  WITEM_DESKTOP, WITEM_MENU, WITEM_JUMP, WITEM_SEPARATOR, WITEM_CONTAINER, WITEM_DISABLED,
  WITEM_CONTEXT, WITEM_TRAY, WITEM_FLAGS_ALL,
  WICON_GENERIC, WICON_FOLDER, WICON_TEXT, WICON_IMAGE, WICON_PROGRAM, WICON_TERMINAL,
  WICON_PAINT, WICON_EDITOR, WICON_FILES, WICON_COMPUTER, WICON_TRASH, WICON_DOOM,
  WICON_THEME, WICON_CONTROL, WICON_SEARCH, WICON_LIMIT,
  WINF_KEY_RELEASE,
  DOBJ_TEXT, DOBJ_PATHS, DOBJ_PNG, DOBJ_BITMAP, DOBJ_JPEG, DOBJ_GIF, DOBJ_WEBP, DOBJ_FMT_MAX,
  BMP_W, BMP_H, BITMAP_HEADER,
  DOBJ_WHERE_CLIPBOARD, DOBJ_WHERE_DRAG, DOBJ_WHERE_DROP, DOBJ_WHERE_MAX,
  DOBJ_F_APPEND, DOBJ_EFFECT_COPY, DOBJ_EFFECT_MOVE,
  DOBJ_MAX_BYTES, DOBJ_BUDGET_BYTES, DOBJ_CAP, DRAG_IDLE_MS,
  WMOD_SHIFT, WMOD_CTRL, WMOD_ALT, WMOD_META,
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END,
  WKEY_PAGE_UP, WKEY_PAGE_DOWN, WKEY_DELETE, WKEY_INSERT, WKEY_MENU,
  WKEY_F1, WKEY_F2, WKEY_F3, WKEY_F4, WKEY_F5, WKEY_F6,
  WKEY_F7, WKEY_F8, WKEY_F9, WKEY_F10, WKEY_F11, WKEY_F12, WKEY_MAX,
  WIN_EVENT_CAP, WIN_SET_TITLE, WIN_SET_BOX, WIN_SET_MODAL, WIN_SET_STATE, WIN_SET_ROLE,
  WIN_SET_CURSOR,
  WIN_F_NONE, WIN_CAP,
  WMODAL_NONE, WMODAL_WINDOW, WMODAL_APP, WMODAL_SYSTEM, WMODAL_MAX,
  WMODE_MODELESS, WMODE_PASSIVE, WMODE_RENDER_ABOVE, WMODE_BLOCKING, WMODE_MAX,
  WEV_POINTER, WPTR_DOWN, WPTR_UP, WPTR_MOVE, WPTR_CLICK2, WPTR_CLICK3, WPTR_LEAVE,
  WEV_WHEEL, WWHEEL_PAGE, WWHEEL_COALESCED,
  DLOP_BYTES, DL_OP, DL_FLAGS, DL_A0, DL_A1, DL_A2, DL_A3, DL_A4, DL_A5, DL_RESERVED,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_LINE, DL_TEXT, DL_TEXT_DATA, DL_CLIP, DL_BLIT,
  DL_MAX,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, DLT_CENTER, DLT_ELLIPSIS, DLC_RESET,
  SURFACE_BUDGET_PX, SURFACE_MAX_PX,
  WIN_CAP_H, WIN_INSET, GRIP_N_PX, GRIP_CORNER_PX, BLUR_OFF_AT, BLUR_ON_AT,
} = INTS;

/**
 * Kernel-internal message kinds for the I/O worker, NOT part of the process ABI: a process never
 * sends one and never receives one. Here so the dispatch kernel and the I/O worker cannot disagree
 * about a string.
 */
export const IO_OPEN = "io-open";
export const IO_WRITE = "io-write";
export const IO_FSYNC = "io-fsync";
export const IO_CLOSE = "io-close";
export const IO_READ = "io-read";
export const IO_BLOB_OPEN = "io-blob-open";
export const IO_TRUNCATE = "io-truncate";
export const IO_FREE = "io-free";
export const IO_LIST = "io-list";
export const IO_READ_ALL = "io-read-all";
export const IO_WRITE_ALL = "io-write-all";
export const IO_LOCK = "io-lock";
export const IO_JOURNAL = "io-journal";
export const IO_COPY = "io-copy";
/**
 * One blob's PHYSICAL length, from the handle that holds it. A file description holds no cached
 * size, and an uncommitted append lives above the size the metadata publishes, so this is asked of
 * the blob at the point of use.
 */
export const IO_SIZE = "io-size";
/** A MEASUREMENT request, performing no I/O: it makes constraint 23's write ordering and
 *  constraint 24's one-directory-handle budget observable from a check. */
export const IO_STATS = "io-stats";

/** A ring, whose sequence number survives eviction, so "this flush preceded that journal append"
 *  compares integers rather than positions in an array a 10,000-file run would overrun. */
export const IO_TRACE_KEEP = 512;

/** The flat blob directory (constraint 26): one subdirectory of the OPFS root, names
 *  `<ino>.<gen>`. */
export const BLOB_DIR = "blobs";

/** Its sync access handle IS the boot lock (constraint 48), so the name is agreed here rather than
 *  in the worker that holds it: a module assigning `self.onmessage` is an entry point and must not
 *  be imported for a constant. */
export const JOURNAL_NAME = "journal";

/** THREE, not two: against two alternating slots a bad write to the older one DURING a commit can
 *  leave zero valid copies. */
export const SUPER_SLOTS = Object.freeze(["sb.0", "sb.1", "sb.2"]);

/** Indexed by syscall number, so a number and its printed name cannot drift. The kernel's dispatch
 *  table is DERIVED from this at boot, not written separately. */
export const SYS_NAME = Object.freeze([
  "getpid", "write", "clock_nanosleep", "open", "fsync",
  "spawn", "exit", "waitpid", "kill", "sigaction", "setpgid",
  "sched_yield", "getppid", "getpgid", "setsid", "perform",
  "close", "read", "pread", "pwrite", "seek", "fstat", "ftruncate",
  "mkdir", "rmdir", "unlink", "rename", "symlink", "readlink", "link",
  "stat", "lstat", "chmod", "chown", "readdir", "truncate", "statfs",
  "dup", "dup2", "pipe2",
  "pty_open", "tty_get", "tty_set", "tty_winsize_get", "tty_winsize_set", "poll", "ioctl",
  "chdir",
  "win_create", "win_destroy", "win_set", "win_surface", "win_draw", "win_raise",
  "dataobj_create", "dataobj_set", "dataobj_get", "dataobj_offer", "dataobj_open",
  "win_items", "win_menu",
  "utimes", "realpath",
  "env_get", "env_set",
]);

// The WASI preview1 errno enum, dense 0..76, in its published order. Generated mechanically from
// the `__WASI_ERRNO_*` macros in wasi-libc's wasip1.h at
// https://github.com/WebAssembly/wasi-libc/blob/3fa18af12545a4bf21011c28d64911ee9cf36315/libc-bottom-half/headers/public/wasi/wasip1.h
// sorted by value, and asserted dense over 0..76.
export const ERRNO_NAMES = Object.freeze([
  "ESUCCESS", "E2BIG", "EACCES", "EADDRINUSE", "EADDRNOTAVAIL", "EAFNOSUPPORT", "EAGAIN",
  "EALREADY", "EBADF", "EBADMSG", "EBUSY", "ECANCELED", "ECHILD", "ECONNABORTED", "ECONNREFUSED",
  "ECONNRESET", "EDEADLK", "EDESTADDRREQ", "EDOM", "EDQUOT", "EEXIST", "EFAULT", "EFBIG",
  "EHOSTUNREACH", "EIDRM", "EILSEQ", "EINPROGRESS", "EINTR", "EINVAL", "EIO", "EISCONN",
  "EISDIR", "ELOOP", "EMFILE", "EMLINK", "EMSGSIZE", "EMULTIHOP", "ENAMETOOLONG", "ENETDOWN",
  "ENETRESET", "ENETUNREACH", "ENFILE", "ENOBUFS", "ENODEV", "ENOENT", "ENOEXEC", "ENOLCK",
  "ENOLINK", "ENOMEM", "ENOMSG", "ENOPROTOOPT", "ENOSPC", "ENOSYS", "ENOTCONN", "ENOTDIR",
  "ENOTEMPTY", "ENOTRECOVERABLE", "ENOTSOCK", "ENOTSUP", "ENOTTY", "ENXIO", "EOVERFLOW",
  "EOWNERDEAD", "EPERM", "EPIPE", "EPROTO", "EPROTONOSUPPORT", "EPROTOTYPE", "ERANGE", "EROFS",
  "ESPIPE", "ESRCH", "ESTALE", "ETIMEDOUT", "ETXTBSY", "EXDEV", "ENOTCAPABLE",
]);

/** Name -> number, for every WASI errno plus the one extension. */
export const E = Object.freeze(
  Object.assign(
    Object.fromEntries(ERRNO_NAMES.map((name, value) => [name, value])),
    { EHOSTGONE },
  ),
);

export const EAGAIN = E.EAGAIN;
export const EBADF = E.EBADF;
export const EINTR = E.EINTR;
export const EINVAL = E.EINVAL;
export const EIO = E.EIO;
export const ENOSYS = E.ENOSYS;
export const ENOTSUP = E.ENOTSUP;
export const EPERM = E.EPERM;
export const ESRCH = E.ESRCH;
export const ECHILD = E.ECHILD;
export const ECONNABORTED = E.ECONNABORTED;
export const ENOENT = E.ENOENT;
export const ENOTDIR = E.ENOTDIR;
export const EISDIR = E.EISDIR;
export const EEXIST = E.EEXIST;
export const ENOTEMPTY = E.ENOTEMPTY;
export const EACCES = E.EACCES;
export const ELOOP = E.ELOOP;
export const ENAMETOOLONG = E.ENAMETOOLONG;
export const ENOSPC = E.ENOSPC;
export const EROFS = E.EROFS;
export const EMFILE = E.EMFILE;
export const EMLINK = E.EMLINK;
export const EFBIG = E.EFBIG;
export const EBUSY = E.EBUSY;
export const EXDEV = E.EXDEV;
export const ESPIPE = E.ESPIPE;
/** The surface budget's refusal. A CEILING AND NOT A TRANSIENT, which is why it is not EAGAIN: a
 *  caller told to try again would try for ever (constraint 220). */
export const ENOMEM = E.ENOMEM;
/** What `tty_get`, `tty_set` and `ioctl` answer for an fd that is not a pty, which is what makes
 *  `isatty()` expressible without a second call. */
export const ENOTTY = E.ENOTTY;
/** A file that resolved and is not a program this kernel can run. Not EIO: the storage worked. */
export const ENOEXEC = E.ENOEXEC;
/** The writer's half of docs/ABI.md decision 5: a write whose last reader went gets this AND
 *  SIGPIPE. */
export const EPIPE = E.EPIPE;
export const EOVERFLOW = E.EOVERFLOW;
/** An environment VALUE past `ENV_VALUE_MAX`. POSIX's own errno for "argument list too long",
 *  and it must not be ENAMETOOLONG: that is the NAME's refusal, and a caller told only "too long"
 *  cannot see which half to shorten. EFBIG is a file's and ENOBUFS is the per-fd in-flight
 *  budget's, so neither is free to borrow. */
export const E2BIG = E.E2BIG;
/** `open` on a character device that is not there — `/dev/console` with no window attached. NOT
 *  ENOENT: the file exists and the device does not. Distinct from EHOSTGONE, a window that DID
 *  exist. */
export const ENXIO = E.ENXIO;
/** A character-device name with no driver behind it: a row added to `src/kernel/devfs.mjs`'s
 *  CHARDEVS without a kernel arm is refused rather than faulting the kernel on its first read. */
export const ENODEV = E.ENODEV;
/** Every operation on a file description whose inode is gone. POSIX has no errno for it because
 *  POSIX keeps an unlinked file alive until the last descriptor closes; one name refuses
 *  CONSISTENTLY instead (src/kernel/store.mjs `resolve`). */
export const ESTALE = E.ESTALE;
/**
 * A payload whose BYTES do not say what their own header says: a `DL_BLIT` naming a data object
 * whose `DOBJ_BITMAP` bytes `decodeBitmap` refuses.
 */
export const EBADMSG = E.EBADMSG;

/** DERIVED rather than written as an index: `ERRNO_NAMES` begins at ESUCCESS = 0 and has 77
 *  entries, and an index off by one is easy to write and hard to see. */
export const ELIMIT_ERRNO = E.ENOBUFS;
export const TEARDOWN_ERRNO = E.ECONNABORTED;

/** Signals 1..31 occupy one bit each in SIGPEND. */
export function SIG_BIT(sig) {
  return 1 << (sig - 1);
}

/** WRITTEN OUT, not derived from the `SIG*` keys of INTS: `SIGPEND` is in INTS and is a WORD INDEX
 *  rather than a signal. `selfTest()` asserts both directions, so adding a signal and forgetting
 *  this table makes the module refuse to load. */
export const SIGNALS = Object.freeze({
  HUP: SIGHUP, INT: SIGINT, QUIT: SIGQUIT, ILL: SIGILL, ABRT: SIGABRT,
  KILL: SIGKILL, USR1: SIGUSR1, SEGV: SIGSEGV, USR2: SIGUSR2, PIPE: SIGPIPE,
  ALRM: SIGALRM, TERM: SIGTERM, CHLD: SIGCHLD, CONT: SIGCONT, STOP: SIGSTOP,
  TSTP: SIGTSTP, TTIN: SIGTTIN, TTOU: SIGTTOU, WINCH: SIGWINCH,
});

/** Number -> name, for a one-line "killed by" that reads. Derived, so it cannot disagree. */
export const SIGNAL_NAME = Object.freeze(
  Object.fromEntries(Object.entries(SIGNALS).map(([name, n]) => [n, name])),
);

/** `kill`'s argument, as a number: `9`, `KILL` or `SIGKILL`. Null for anything else. */
export function signalOf(spec) {
  if (typeof spec === "number") return Object.hasOwn(SIGNAL_NAME, spec) ? spec : null;
  if (typeof spec !== "string" || spec === "") return null;
  if (/^\d+$/.test(spec)) {
    const n = Number(spec);
    return Object.hasOwn(SIGNAL_NAME, n) ? n : null;
  }
  const upper = spec.toUpperCase();
  const bare = upper.startsWith("SIG") ? upper.slice(3) : upper;
  return Object.hasOwn(SIGNALS, bare) ? SIGNALS[bare] : null;
}

// The four pure codecs. Total functions over integers, and nothing else.

/** docs/ABI.md "Errors": the Linux single-register convention, with one renderer of that fact. */
export function isErr(r0, r1) {
  return r0 < 0 && r1 === -1;
}


export function errName(errno) {
  return ERRNO_NAMES[errno] ?? (errno === EHOSTGONE ? "EHOSTGONE" : `E?${errno}`);
}

/** A 64-bit argument takes a (lo, hi) register pair. */
export function packI64(value) {
  const v = BigInt(value);
  return [Number(v & 0xffffffffn) | 0, Number((v >> 32n) & 0xffffffffn) | 0];
}

export function unpackI64(lo, hi) {
  return (BigInt(hi) << 32n) | (BigInt(lo >>> 0));
}

/**
 * ONE place, because the kernel writes the record and the process reads it. `mode` carries the
 * S_IF* type bits ORed with the permission bits, POSIX's own packing. Times are nanoseconds since
 * the epoch as BigInt: a u64 nanosecond field read as a double loses precision today.
 */
export function encodeFilestat(dv, off, st) {
  dv.setBigUint64(off + FST_DEV, BigInt(st.dev || 0), true);
  dv.setBigUint64(off + FST_INO, BigInt(st.ino), true);
  dv.setUint32(off + FST_MODE, st.mode >>> 0, true);
  dv.setUint32(off + FST_NLINK, st.nlink >>> 0, true);
  dv.setUint32(off + FST_UID, st.uid >>> 0, true);
  dv.setUint32(off + FST_GID, st.gid >>> 0, true);
  dv.setBigUint64(off + FST_SIZE, BigInt(st.size), true);
  dv.setBigUint64(off + FST_ATIM, BigInt(st.atimeNs), true);
  dv.setBigUint64(off + FST_MTIM, BigInt(st.mtimeNs), true);
  dv.setBigUint64(off + FST_CTIM, BigInt(st.ctimeNs), true);
}

/** statfs, both directions, so the kernel's writer and a process's reader cannot disagree.
 *  `bsize` is 1 on the durable volume, which makes `blocks` and `bfree` BYTES rather than blocks. */
export function encodeStatfs(dv, off, s) {
  dv.setBigUint64(off + SFS_BLOCKS, BigInt(s.blocks), true);
  dv.setBigUint64(off + SFS_BFREE, BigInt(s.bfree), true);
  dv.setBigUint64(off + SFS_FILES, BigInt(s.files), true);
  dv.setBigUint64(off + SFS_FFREE, BigInt(s.ffree), true);
  dv.setUint32(off + SFS_BSIZE, s.bsize >>> 0, true);
  dv.setUint32(off + SFS_NAMEMAX, s.namemax >>> 0, true);
}

export function decodeStatfs(dv, off) {
  return {
    blocks: dv.getBigUint64(off + SFS_BLOCKS, true),
    bfree: dv.getBigUint64(off + SFS_BFREE, true),
    files: dv.getBigUint64(off + SFS_FILES, true),
    ffree: dv.getBigUint64(off + SFS_FFREE, true),
    bsize: dv.getUint32(off + SFS_BSIZE, true),
    namemax: dv.getUint32(off + SFS_NAMEMAX, true),
  };
}

/** The byte length of one readdir record for a name of `nlen` bytes, padded to 4. Declared once
 *  because the writer walks forward by it and the reader walks forward by it. */
export function direntSize(nlen) {
  return (DIRENT_HEADER + nlen + 3) & ~3;
}

export function decodeFilestat(dv, off) {
  return {
    dev: dv.getBigUint64(off + FST_DEV, true),
    ino: dv.getBigUint64(off + FST_INO, true),
    mode: dv.getUint32(off + FST_MODE, true),
    nlink: dv.getUint32(off + FST_NLINK, true),
    uid: dv.getUint32(off + FST_UID, true),
    gid: dv.getUint32(off + FST_GID, true),
    size: dv.getBigUint64(off + FST_SIZE, true),
    atimeNs: dv.getBigUint64(off + FST_ATIM, true),
    mtimeNs: dv.getBigUint64(off + FST_MTIM, true),
    ctimeNs: dv.getBigUint64(off + FST_CTIM, true),
  };
}

/** The next per-call-unique CALLID. Monotonic per process, wrapping at 2^31, never negative. */
export function nextCallId(previous) {
  return previous >= CALLID_WRAP ? 1 : previous + 1;
}

// FNV-1a, 32-bit, in ONE place.
// Constants and vectors from Landon Curt Noll's FNV page,
// http://www.isthe.com/chongo/tech/comp/fnv/ (offset basis 2166136261, prime 16777619).
export const FNV1A_BASIS = 0x811c9dc5;
const FNV1A_PRIME = 0x01000193;

export function fnv1a(u8, offset, length, seed = FNV1A_BASIS) {
  let h = seed;
  for (let i = offset; i < offset + length; i += 1) {
    h ^= u8[i];
    h = Math.imul(h, FNV1A_PRIME) >>> 0;
  }
  return h >>> 0;
}

/** The same hash over a string's UTF-16 code units. Every caller's input is ASCII. */
export function fnv1aString(text, seed = FNV1A_BASIS) {
  let h = seed;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, FNV1A_PRIME) >>> 0;
  }
  return h >>> 0;
}

/**
 * FNV-1a over the sorted `name=value` list of every integer above, which makes the single-copy
 * claim a measurement: the page, the kernel and every process report this and the bench asserts
 * they are equal and non-zero, so a stale copy of this module is a mismatch at boot rather than a
 * wrong errno later.
 */
export const ABI_FINGERPRINT = (() => {
  const rows = Object.keys(INTS).sort().map((k) => `${k}=${INTS[k]}`);
  rows.push(`SYS_NAME=${SYS_NAME.join(",")}`, `ERRNO=${ERRNO_NAMES.join(",")}`);
  return fnv1aString(rows.join(";"));
})();

/**
 * IS THIS A LEGAL ENVIRONMENT VARIABLE NAME? The one rule, because two copies of it is how the
 * kernel comes to refuse a name the libos accepted.
 *
 * `""` on a legal name and the REASON on an illegal one, so a caller can say which bound it hit
 * rather than reporting "it refused". The kernel maps each reason to its own errno; this function
 * takes no view on which, because an errno is the ABI's business and a name's shape is not.
 */
export function envNameReason(name) {
  if (typeof name !== "string") return `a name must be a string, not ${typeof name}`;
  if (name.length === 0) return "a name may not be empty";
  if (name.length > INTS.ENV_NAME_MAX) {
    return `a name may be at most ${INTS.ENV_NAME_MAX} characters, not ${name.length}`;
  }
  if (name.includes("\0")) return "a name may not contain a NUL";
  if (name.includes("=")) return "a name may not contain an '=': POSIX forbids it, and a shell "
    + "splitting FOO=bar could not tell which '=' was the separator";
  return "";
}

/**
 * `env_set`'s byte region: `name` NUL `value`, UTF-8.
 *
 * AN EMPTY VALUE IS LEGAL AND AN ABSENT SEPARATOR IS NOT. `export FOO=` sets `FOO` to the empty
 * string, which is a different state from `FOO` being unset — so the NUL must be present even when
 * nothing follows it.
 *
 * `decodeEnvSet` returns null for ANY malformed input and never throws, for `decodeSpawnRequest`'s
 * reason: a kernel that threw over process-controlled bytes would be a process faulting the kernel.
 * The two are declared inverses and `selfTest` asserts the round trip.
 */
export function encodeEnvSet(name, value) {
  const enc = new TextEncoder();
  const n = enc.encode(String(name));
  const v = enc.encode(String(value));
  const out = new Uint8Array(n.length + 1 + v.length);
  out.set(n, 0);
  out[n.length] = 0;
  out.set(v, n.length + 1);
  return out;
}

export function decodeEnvSet(bytes) {
  if (!bytes || bytes.length === 0) return null;
  const cut = bytes.indexOf(0);
  // `cut === 0` is an empty name, which `envNameReason` would refuse anyway — but it is refused
  // here too, because a decoder that hands back a value nobody can address is a decoder that
  // succeeded at nothing.
  if (cut <= 0) return null;
  const dec = new TextDecoder("utf-8", { fatal: false });
  const value = dec.decode(bytes.subarray(cut + 1));
  // A second NUL is a malformed pair and not a value containing one: an environment value is a C
  // string everywhere it is consumed, so a NUL inside it could never survive the next hop.
  if (value.includes("\0")) return null;
  return { name: dec.decode(bytes.subarray(0, cut)), value };
}

/**
 * `spawn`'s request, as bytes. The process encodes it and the kernel decodes it, so the layout has
 * one definition.
 *
 * Layout, little-endian, every length a u32:
 *   [u32 pathLen][path UTF-8]
 *   [u32 argc]  then argc x ([u32 len][UTF-8])
 *   [u32 nActions] then nActions x [u32 op][i32 a][i32 b]
 */
export function encodeSpawnRequest({ path, argv = [], actions = [] }) {
  const enc = new TextEncoder();
  const pathBytes = enc.encode(path);
  const argvBytes = argv.map((a) => enc.encode(String(a)));
  let size = 4 + pathBytes.length + 4;
  for (const a of argvBytes) size += 4 + a.length;
  size += 4 + actions.length * 12;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  let at = 0;
  dv.setUint32(at, pathBytes.length, true); at += 4;
  out.set(pathBytes, at); at += pathBytes.length;
  dv.setUint32(at, argvBytes.length, true); at += 4;
  for (const a of argvBytes) {
    dv.setUint32(at, a.length, true); at += 4;
    out.set(a, at); at += a.length;
  }
  dv.setUint32(at, actions.length, true); at += 4;
  for (const act of actions) {
    dv.setUint32(at, act.op >>> 0, true); at += 4;
    dv.setInt32(at, act.a | 0, true); at += 4;
    dv.setInt32(at, act.b | 0, true); at += 4;
  }
  return out;
}

/** Null for ANY malformed input, and never a throw: see the codec's note. */
export function decodeSpawnRequest(bytes) {
  const dec = new TextDecoder("utf-8", { fatal: false });
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const need = (at, n) => at + n <= bytes.length;
  let at = 0;
  if (!need(at, 4)) return null;
  const pathLen = dv.getUint32(at, true); at += 4;
  if (pathLen === 0 || !need(at, pathLen)) return null;
  const path = dec.decode(bytes.subarray(at, at + pathLen)); at += pathLen;
  if (path.includes("\0")) return null;
  if (!need(at, 4)) return null;
  const argc = dv.getUint32(at, true); at += 4;
  // A bound, not a guess: argv is carried in one 64 KiB byte region, so an argc past what could
  // fit is a malformed request rather than a large one.
  if (argc > 4096) return null;
  const argv = [];
  for (let i = 0; i < argc; i += 1) {
    if (!need(at, 4)) return null;
    const n = dv.getUint32(at, true); at += 4;
    if (!need(at, n)) return null;
    argv.push(dec.decode(bytes.subarray(at, at + n))); at += n;
  }
  if (!need(at, 4)) return null;
  const nActions = dv.getUint32(at, true); at += 4;
  if (nActions > 1024) return null;
  const actions = [];
  for (let i = 0; i < nActions; i += 1) {
    if (!need(at, 12)) return null;
    const op = dv.getUint32(at, true); at += 4;
    const a = dv.getInt32(at, true); at += 4;
    const b = dv.getInt32(at, true); at += 4;
    if (op !== SPAWN_DUP2 && op !== SPAWN_CLOSE) return null;
    // A ceiling on both, not just a sign check: an unbounded target fd grows the child's fd array
    // without limit (see OPEN_MAX).
    if (a < 0 || a >= OPEN_MAX) return null;
    if (op === SPAWN_DUP2 && (b < 0 || b >= OPEN_MAX)) return null;
    actions.push({ op, a, b });
  }
  return { path, argv, actions };
}

/**
 * ONE place, because the kernel writes it and the process reads it.
 *
 * `cc` is a 20-byte array at `TRM_CC` (Linux's NCCS). The three reserved flag words and the unused
 * cc slots ARE PRESERVED across a round trip: a caller built against today's three `lflag` bits
 * must not silently clear a bit a later flag claims, so `tty_set` reads the whole word and the
 * whole array rather than the fields it understands.
 */
export function encodeTermios(dv, off, tm) {
  dv.setUint32(off + TRM_IFLAG, tm.iflag >>> 0, true);
  dv.setUint32(off + TRM_OFLAG, tm.oflag >>> 0, true);
  dv.setUint32(off + TRM_CFLAG, tm.cflag >>> 0, true);
  dv.setUint32(off + TRM_LFLAG, tm.lflag >>> 0, true);
  for (let i = 0; i < TRM_NCCS; i += 1) {
    dv.setUint8(off + TRM_CC + i, (tm.cc[i] || 0) & 0xff);
  }
}

export function decodeTermios(dv, off) {
  const cc = new Uint8Array(TRM_NCCS);
  for (let i = 0; i < TRM_NCCS; i += 1) cc[i] = dv.getUint8(off + TRM_CC + i);
  return {
    iflag: dv.getUint32(off + TRM_IFLAG, true),
    oflag: dv.getUint32(off + TRM_OFLAG, true),
    cflag: dv.getUint32(off + TRM_CFLAG, true),
    lflag: dv.getUint32(off + TRM_LFLAG, true),
    cc,
  };
}

/** A fresh pty's termios: canonical, echoing, signal-generating — POSIX's own defaults. */
export function defaultTermios() {
  const cc = new Uint8Array(TRM_NCCS);
  cc[VINTR] = TRM_DEF_INTR;
  cc[VQUIT] = TRM_DEF_QUIT;
  cc[VERASE] = TRM_DEF_ERASE;
  cc[VKILL] = TRM_DEF_KILL;
  cc[VEOF] = TRM_DEF_EOF;
  cc[VSUSP] = TRM_DEF_SUSP;
  // VMIN 1 / VTIME 0 is "return as soon as one byte is available", which is what the non-canonical
  // path here does. Carried because docs/ABI.md requires the fields; NO BEHAVIOUR READS THEM.
  cc[VMIN] = 1;
  cc[VTIME] = 0;
  return { iflag: 0, oflag: 0, cflag: 0, lflag: ISIG | ICANON | ECHO, cc };
}

export function encodeWinsize(dv, off, ws) {
  dv.setUint16(off + WS_ROWS, ws.rows & 0xffff, true);
  dv.setUint16(off + WS_COLS, ws.cols & 0xffff, true);
  dv.setUint16(off + WS_XPIXEL, (ws.xpixel || 0) & 0xffff, true);
  dv.setUint16(off + WS_YPIXEL, (ws.ypixel || 0) & 0xffff, true);
}

export function decodeWinsize(dv, off) {
  return {
    rows: dv.getUint16(off + WS_ROWS, true),
    cols: dv.getUint16(off + WS_COLS, true),
    xpixel: dv.getUint16(off + WS_XPIXEL, true),
    ypixel: dv.getUint16(off + WS_YPIXEL, true),
  };
}

/**
 * `a` carries a UTF-8 LENGTH for a KEY event and a COORDINATE for a RESIZE, so the field is
 * unsigned on both: a negative width is not expressible and a 4-byte key length cannot be read as
 * -1 by a decoder that chose the wrong signedness.
 */
export function encodeWinEvent(dv, off, ev) {
  dv.setUint16(off + WEV_TYPE, ev.type & 0xffff, true);
  dv.setUint16(off + WEV_MODS, (ev.mods || 0) & 0xffff, true);
  dv.setUint32(off + WEV_A, (ev.a || 0) >>> 0, true);
  dv.setUint32(off + WEV_B, (ev.b || 0) >>> 0, true);
  dv.setUint32(off + WEV_C, (ev.c || 0) >>> 0, true);
}

export function decodeWinEvent(dv, off) {
  return {
    type: dv.getUint16(off + WEV_TYPE, true),
    mods: dv.getUint16(off + WEV_MODS, true),
    a: dv.getUint32(off + WEV_A, true),
    b: dv.getUint32(off + WEV_B, true),
    c: dv.getUint32(off + WEV_C, true),
  };
}

/**
 * A POINTER event's coordinates, SIGN-EXTENDED. The record's fields are u32 because a key event's
 * inline bytes and a resize's cell counts are unsigned, and a pointer's coordinates are not: a
 * drag that leaves the surface delivers negative x and y, which `a >>> 0` turns into four billion.
 */
export function pointerAt(ev) {
  return { x: ev.a | 0, y: ev.b | 0, buttons: ev.c >>> 0 };
}

/**
 * An ITEM event's row index and the place it was picked from. The index is SIGN-EXTENDED, because a
 * DISMISSAL is index -1 — a reader closed the menu without choosing — and `decodeWinEvent` reads
 * `a` with `getUint32`, which turns that into 4,294,967,295.
 *
 * A DISMISSAL IS `index < 0` AND NOT `index === -1`, so a future second reason to close a menu with
 * nothing chosen is another negative value and not a second comparison at every call site.
 */
export function itemAt(ev) {
  return { index: ev.a | 0, where: ev.c >>> 0 };
}

/**
 * IS THIS ROW A TRAY STATUS ICON? `WITEM_TRAY` without `WITEM_MENU`.
 *
 * A SEPARATOR IS NEITHER. The bar is a strip and not a column, so there is no line to draw across
 * it, and a shell that drew one would draw an unlabelled gap a reader can click.
 */
export function isTrayRow(flags) {
  const f = flags >>> 0;
  if ((f & WITEM_TRAY) === 0 || (f & WITEM_SEPARATOR) !== 0) return false;
  return (f & WITEM_MENU) === 0;
}

/**
 * IS THIS ROW A PINNED TASKBAR BUTTON? `WITEM_TRAY | WITEM_MENU`.
 */
export function isPinnedRow(flags) {
  const f = flags >>> 0;
  if ((f & WITEM_SEPARATOR) !== 0) return false;
  return (f & (WITEM_TRAY | WITEM_MENU)) === (WITEM_TRAY | WITEM_MENU);
}

/**
 * A WHEEL event's deltas and the position it was aimed at. The unit is the record's own —
 * surface px for a surfaced window, cells for a text one — and both deltas and the position are in
 * it, so nothing here needs to know which kind of window it came from.
 *
 * THE SIGN IS RESTORED ON THE DELTAS AND NOT ON THE POSITION (constraint 225).
 */
export function wheelAt(ev) {
  const c = ev.c >>> 0;
  return { dx: ev.a | 0, dy: ev.b | 0, x: c & 0xffff, y: (c >>> 16) & 0xffff };
}

/**
 * A wheel's aim point as a WEV_WHEEL's `c`. THE DECLARED INVERSE of `wheelAt`'s `x`/`y`.
 *
 * IT CLAMPS RATHER THAN THROWS: a clamped position is the nearest point inside the surface.
 */
export function packWheelPoint(x, y) {
  const cx = Math.min(0xffff, Math.max(0, Math.round(x || 0)));
  const cy = Math.min(0xffff, Math.max(0, Math.round(y || 0)));
  return ((cy << 16) | cx) >>> 0;
}

/**
 * A CLIENT event's content box in DEVICE pixels, with the ratio that relates it to a program's own
 * CSS-px layout constants. Device px is the unit `win_surface` takes and `SURFACE_MAX_PX` bounds,
 * so what this returns may be handed to `win_surface` unscaled; a program's constants may not.
 *
 * NO SIGN IS RESTORED, which is the one way this differs from `pointerAt`: a box is positive by the
 * kernel's own `> 0` guard before it raises the event, and a ratio is positive by `dprFixed`, so
 * there is no negative value for an unsigned read to turn into four billion (constraint 225).
 */
export function clientBoxAt(ev) {
  return { w: ev.a >>> 0, h: ev.b >>> 0, dpr: (ev.c >>> 0) / DPR_FIXED_ONE };
}

/**
 * A dpr as a CLIENT event's `c`. THE DECLARED INVERSE of `clientBoxAt`'s `dpr` term.
 *
 * Fixed point rather than a float word, because every word of this record is a u32 and one word
 * reinterpreted as an f32 would ask both sides to agree about a representation the rest of the
 * record does not use. The cost is quantization: the ratio read back is within 1/131072 of the one
 * encoded, which is 0.001 % at dpr 1 and below the sub-pixel threshold of anything downstream.
 *
 * IT THROWS RATHER THAN WRAPS. A ratio of 65537 wraps to 1, and a program told dpr 1 on a dpr-2
 * display paints half-size into a correct surface — a wrong picture with no error anywhere.
 */
export function dprFixed(dpr) {
  const v = Math.round(dpr * DPR_FIXED_ONE);
  if (!Number.isFinite(v) || v <= 0 || v > 0xffffffff) {
    throw new Error(`dprFixed: ${dpr} is not a ratio a 16.16 field can carry`);
  }
  return v >>> 0;
}

/** A KEY event's own bytes, out of the inline `(a, b)` pair. Empty for any other type, and for a
 *  length outside 1..4 — a record claiming 7 bytes in a 4-byte field is corrupt, not clamped. */
export function keyBytesOf(ev) {
  if (ev.type !== WEV_KEY) return new Uint8Array(0);
  const n = ev.a | 0;
  if (n < 1 || n > 4) return new Uint8Array(0);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) out[i] = (ev.b >>> (8 * i)) & 0xff;
  return out;
}

/**
 * A KEY event's KEYSYM, or 0 when the key is bytes.
 */
export function keysymOf(ev) {
  if (ev.type !== WEV_KEY) return 0;
  if ((ev.a | 0) !== 0) return 0;
  const sym = ev.c >>> 0;
  return sym >= 1 && sym <= WKEY_MAX ? sym : 0;
}

/** The inline `(a, b)` pair for up to 4 UTF-8 bytes. The INVERSE of keyBytesOf, declared beside it
 *  so the packing order cannot be written twice and disagree. */
export function packKeyBytes(bytes) {
  const n = Math.min(bytes.length, 4);
  let b = 0;
  for (let i = 0; i < n; i += 1) b |= (bytes[i] & 0xff) << (8 * i);
  return { a: n, b: b >>> 0 };
}

/** Decode a whole read's worth of records. A trailing partial record is IMPOSSIBLE by the floor the
 *  kernel applies, so it is a kernel fault here rather than a silently dropped tail. */
export function decodeWinEvents(bytes, length = bytes.length) {
  if (length % WEV_BYTES !== 0) {
    throw new Error(`decodeWinEvents: ${length} bytes is not a whole number of records`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, length);
  const out = [];
  for (let off = 0; off < length; off += WEV_BYTES) out.push(decodeWinEvent(dv, off));
  return out;
}


/** One row's encoded length: the header plus its label, padded to 4 so the next header is aligned.
 *  `direntSize`'s arithmetic, declared again here because the two records are not the same record
 *  and sharing the function would tie this list's growth to the filesystem's. */
export function winItemSize(labelBytes) {
  const n = Math.max(0, labelBytes | 0);
  return WITEM_HEADER + n + ((4 - (n % 4)) % 4);
}

/**
 * Encode a list of `{icon, flags, label, owner}` rows. Returns the bytes, or null for a list this
 * ABI cannot carry — too many rows, a label too long, a flag outside the table, or an `owner` that
 * is not a row of this same list.
 *
 * `owner` IS OPTIONAL and `null`/absent is the ordinary case. See `WIT_OWNER_NONE` for what it
 * means and why it is stored 1-based.
 */
export function encodeWinItems(items) {
  if (!Array.isArray(items) || items.length > WIN_ITEM_CAP) return null;
  const enc = new TextEncoder();
  const rows = [];
  let total = 0;
  for (const item of items) {
    const label = enc.encode(String((item && item.label) || ""));
    if (label.length > WITEM_LABEL_MAX) return null;
    const icon = (item && item.icon) | 0;
    const flags = (item && item.flags) | 0;
    if (icon < 0 || icon > WICON_LIMIT) return null;
    if (flags < 0 || (flags & ~WITEM_FLAGS_ALL) !== 0) return null;
    /* The owner is checked against this list, because a row pointing outside it is a row the shell
     * could never draw: it would be filtered out of its own surface and then found by no owning
     * row. A row owning ITSELF is refused for the same reason and is the degenerate case of it.
     *
     * `raw` is validated before the shift and not after. Checking the stored form instead lets two
     * bad values through, both measured: `-1` becomes `(-1 | 0) + 1 === 0`, which is
     * `WIT_OWNER_NONE`, so a failed `findIndex` publishes the row UNOWNED and the shell draws it
     * inline — the one failure this field exists to prevent. And `0.9` is truncated by `| 0` to an
     * owner of row 0, so a row silently becomes an action on the first row of the list. A caller
     * that cannot name a row must say `null` and mean it. */
    const raw = item ? item.owner : null;
    let owner = WIT_OWNER_NONE;
    if (raw !== undefined && raw !== null) {
      if (!Number.isInteger(raw) || raw < 0 || raw >= items.length) return null;
      if (raw === rows.length) return null;
      owner = raw + 1;
    }
    rows.push({ icon, flags, label, owner });
    total += winItemSize(label.length);
  }
  if (total > MAX_INLINE) return null;
  const bytes = new Uint8Array(total);
  const dv = new DataView(bytes.buffer);
  let at = 0;
  for (const row of rows) {
    dv.setUint16(at + WIT_ICON, row.icon, true);
    dv.setUint16(at + WIT_FLAGS, row.flags, true);
    dv.setUint16(at + WIT_LEN, row.label.length, true);
    dv.setUint16(at + WIT_OWNER, row.owner, true);
    bytes.set(row.label, at + WITEM_HEADER);
    at += winItemSize(row.label.length);
  }
  return bytes;
}

/**
 * Decode a whole list. Returns the rows, or null for bytes that are not a list: a truncated row, a
 * label running past the end, a count over the cap, an icon outside the table, or an `owner` that
 * is not a row of the list it arrived in.
 *
 * `owner` Comes back 0-Based or `null`, which is the form a caller indexes with — the 1-based form
 * exists only on the wire, so no reader outside this file does that arithmetic.
 */
export function decodeWinItems(bytes, length = bytes.length) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, length);
  const dec = new TextDecoder("utf-8", { fatal: false });
  const out = [];
  let at = 0;
  while (at < length) {
    if (length - at < WITEM_HEADER) return null;
    const icon = dv.getUint16(at + WIT_ICON, true);
    const flags = dv.getUint16(at + WIT_FLAGS, true);
    const len = dv.getUint16(at + WIT_LEN, true);
    if (icon > WICON_LIMIT) return null;
    if ((flags & ~WITEM_FLAGS_ALL) !== 0) return null;
    if (len > WITEM_LABEL_MAX) return null;
    const size = winItemSize(len);
    if (at + size > length) return null;
    /* `slice` AND NOT `subarray`: `TextDecoder.decode` refuses a view onto a SharedArrayBuffer,
     * and the kernel's byte region is one. */
    const label = dec.decode(bytes.slice(at + WITEM_HEADER, at + WITEM_HEADER + len));
    // A NUL IN A LABEL IS REFUSED, for the reason a title's is: the page renders the rest as text
    // and a reader sees a row whose name stops in the middle.
    if (label.includes("\0")) return null;
    const owner = dv.getUint16(at + WIT_OWNER, true);
    out.push({ icon, flags, label, owner });
    if (out.length > WIN_ITEM_CAP) return null;
    at += size;
  }
  /* The owner is range-Checked in A Second pass, because the bound is the list's own length and
   * that is not known until the last row is read. Refused WHOLE, like every other defect here: a
   * list carrying one unresolvable owner is a list whose row indices cannot all be trusted. */
  for (let i = 0; i < out.length; i += 1) {
    const owner = out[i].owner;
    if (owner > out.length) return null;
    if (owner !== WIT_OWNER_NONE && owner - 1 === i) return null;
    out[i].owner = owner === WIT_OWNER_NONE ? null : owner - 1;
  }
  return out;
}

/** How many display-list ops one `win_draw` may carry. DERIVED, so the number is never written
 *  twice: a batch is bytes in the caller's own frame and the frame is MAX_INLINE. */
export const DL_MAX_OPS = Math.floor(MAX_INLINE / DLOP_BYTES);

/**
 * How many rows of a table fit one batch, given what the view's fixed chrome costs and what one row
 * costs. Four views derived this identically before it lived here, which is one piece of arithmetic
 * written four times.
 *
 * `reserve` is what the CALLER promises to draw after the table — the unified window's tab strip.
 * It exists because a batch one op over `DL_MAX_OPS` does not clip, it draws NOTHING (constraint
 * 293), so a second drawer appending to a table that already spends the whole budget is a blank
 * window and not a crowded one. A standalone command passes 0 and is unaffected.
 *
 * The `- 1` is the margin the four views already carried: `OPS_PER_ROW` is a worst-case row, and a
 * table drawn at exactly the computed cap came to 2077 ops against 2043 once already.
 */
export function rowsCapFor(chromeOps, opsPerRow, reserve = 0) {
  if (!(opsPerRow > 0)) throw new RangeError("rowsCapFor: opsPerRow must be positive");
  return Math.floor((DL_MAX_OPS - chromeOps - reserve) / opsPerRow) - 1;
}

/**
 * The arguments are SIGNED: a rectangle may legitimately start off the left edge of a surface, and
 * a clamp at zero would move a shape rather than clip it. The COLOUR is the exception — it is read
 * back unsigned, because 0xRRGGBBAA with the alpha set is negative as an i32 and a reader that
 * forgot would get a transparent black.
 */
export function encodeDrawOp(dv, off, op) {
  dv.setUint16(off + DL_OP, op.op & 0xffff, true);
  dv.setUint16(off + DL_FLAGS, (op.flags || 0) & 0xffff, true);
  dv.setInt32(off + DL_A0, op.a0 | 0, true);
  dv.setInt32(off + DL_A1, op.a1 | 0, true);
  dv.setInt32(off + DL_A2, op.a2 | 0, true);
  dv.setInt32(off + DL_A3, op.a3 | 0, true);
  dv.setInt32(off + DL_A4, op.a4 | 0, true);
  dv.setInt32(off + DL_A5, op.a5 | 0, true);
  // Zero, always: a future argument lands here and an old writer must not leave anything in it.
  dv.setUint32(off + DL_RESERVED, 0, true);
}

export function decodeDrawOp(dv, off) {
  return {
    op: dv.getUint16(off + DL_OP, true),
    flags: dv.getUint16(off + DL_FLAGS, true),
    a0: dv.getInt32(off + DL_A0, true),
    a1: dv.getInt32(off + DL_A1, true),
    a2: dv.getInt32(off + DL_A2, true),
    a3: dv.getInt32(off + DL_A3, true),
    // The colour slot, read UNSIGNED. See the note above.
    a4: dv.getUint32(off + DL_A4, true),
    a5: dv.getInt32(off + DL_A5, true),
  };
}

/** A whole batch. A length that is not a whole number of ops is a kernel fault here rather than a
 *  silently dropped tail — the same rule as `decodeWinEvents`. */
export function decodeDrawOps(bytes, length = bytes.length) {
  if (length % DLOP_BYTES !== 0) {
    throw new Error(`decodeDrawOps: ${length} bytes is not a whole number of ops`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, length);
  const out = [];
  for (let off = 0; off < length; off += DLOP_BYTES) out.push(decodeDrawOp(dv, off));
  return out;
}

/** How many bytes of text one `DL_TEXT_DATA` record carries: the six argument words. Derived, so
 *  a change to the record's shape moves the writer and the reader together. */
export const DL_TEXT_BYTES_PER_OP = 24;

/** How many records a run of `len` bytes needs, header included. The caller sizes a batch with
 *  this rather than guessing, and the kernel validates against it. */
export function textOpCount(len) {
  return 1 + Math.ceil((len | 0) / DL_TEXT_BYTES_PER_OP);
}

/**
 * Returns an array of op objects for `encodeDrawOp`. The byte length is the UTF-8 length and not
 * the string's, because a two-byte character in a filename would otherwise make the header
 * disagree with its own data.
 *
 * `maxWidth` is in SURFACE px and is only read by the renderer under `DLT_ELLIPSIS`; a caller
 * passing one without the flag gets a word in `a5` that nothing looks at.
 */
export function encodeTextRun(text, { x, y, size, rgba, flags = 0, maxWidth = 0 }) {
  const bytes = new TextEncoder().encode(String(text));
  const out = [{
    op: DL_TEXT, flags: flags & 0xffff,
    a0: x | 0, a1: y | 0, a2: size | 0, a3: bytes.length, a4: rgba | 0, a5: maxWidth | 0,
  }];
  for (let at = 0; at < bytes.length; at += DL_TEXT_BYTES_PER_OP) {
    const chunk = bytes.subarray(at, at + DL_TEXT_BYTES_PER_OP);
    const words = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < chunk.length; i += 1) {
      // LITTLE-ENDIAN WORDS, matching how `encodeDrawOp` writes every other argument. A reader
      // that assumed the other order would render the bytes of each word reversed, which is
      // legible enough to be missed.
      words[i >> 2] |= chunk[i] << ((i & 3) * 8);
    }
    out.push({
      op: DL_TEXT_DATA, flags: 0,
      a0: words[0] | 0, a1: words[1] | 0, a2: words[2] | 0,
      a3: words[3] | 0, a4: words[4] | 0, a5: words[5] | 0,
    });
  }
  return out;
}

/**
 * The declared INVERSE of `encodeTextRun`: the string a `DL_TEXT` header at `index` carries, read
 * out of the records that follow it.
 *
 * Returns `{ text, records }` — `records` counts the header and its data, so a renderer can skip
 * past them — or `null` when the data is missing or short. NULL AND NOT A PARTIAL STRING: half a
 * filename is a filename, and nothing downstream could tell it from the real one. The kernel
 * refuses such a batch (constraint 293); this returns null so a renderer that somehow sees one
 * draws nothing rather than a lie.
 */
export function textOfOps(ops, index) {
  const head = ops[index];
  if (!head || head.op !== DL_TEXT) return null;
  const len = head.a3 | 0;
  if (len < 0) return null;
  const need = Math.ceil(len / DL_TEXT_BYTES_PER_OP);
  // The data records are at index+1..index+need, so the last must be inside the array.
  if (index + need >= ops.length) return null;
  const bytes = new Uint8Array(len);
  let wrote = 0;
  for (let i = 1; i <= need; i += 1) {
    const rec = ops[index + i];
    if (!rec || rec.op !== DL_TEXT_DATA) return null;
    const words = [rec.a0, rec.a1, rec.a2, rec.a3, rec.a4, rec.a5];
    for (let b = 0; b < DL_TEXT_BYTES_PER_OP && wrote < len; b += 1) {
      bytes[wrote] = (words[b >> 2] >>> ((b & 3) * 8)) & 0xff;
      wrote += 1;
    }
  }
  if (wrote !== len) return null;
  return { text: new TextDecoder().decode(bytes), records: 1 + need };
}


/**
 * One CSS cursor keyword per `WCUR_*` value, INDEXED BY THE NUMBER, which is `SYS_NAME`'s shape
 * and its reason: a value and its rendering cannot drift when the array is the only map.
 *
 */
export const WCUR_CSS = Object.freeze([
  "default", "text", "pointer", "crosshair", "move", "progress", "col-resize", "not-allowed",
]);

/**
 * THE TWO FAMILY STACKS A `DL_TEXT` RUN CAN ASK FOR. A process names a family and not a font: it
 * cannot measure one and has no access to what is installed.
 * THESE ARE THE STRINGS THE TABLE WAS MEASURED THROUGH — `src/wm/surface.mjs:26-27`, which still
 * declares its own copy, as does `src/wm/taskbar.mjs:95`. Both are known second copies this slice
 * could not close: they are not its files. Until `surface.mjs` imports these,
 * `bench/m19-advance/probe.py` reads them out of the source with a regex and fails loudly if
 * either stops being a quoted const.
 */
export const UI_FAMILY = '"Segoe UI", system-ui, -apple-system, sans-serif';
export const MONO_FAMILY = 'ui-monospace, Menlo, Consolas, monospace';

/**
 * THE SIZES THE ADVANCE TABLE HAS A ROW FOR, in SURFACE px — the unit `DL_TEXT`'s `a2` carries,
 * because `measureText` runs in the canvas's own coordinate space and that space is the backing
 * store.
 *
 * DERIVED AND NOT CHOSEN: `Math.round(css * ratio)` over the CSS sizes programs draw at today
 * (`src/bin/files.mjs` TEXT_PX and TEXT_PX-1, `src/bin/top.mjs` TEXT_PX+1, TEXT_PX-1,
 * TEXT_PX-2) times the ratios {1, 1.5, 2}. **The rounding is half-UP, which is JavaScript's and
 * not Python's**: 11 CSS px at dpr 1.5 is 16.5, so the set contains 17 and not the 16 a
 * `round()`-derived list publishes. A Python-derived set publishes a row nothing draws at and
 * omits one two programs do, silently, because an undeclared size falls back by design.
 */
export const TEXT_SIZES = Object.freeze([10, 11, 12, 13, 15, 17, 18, 20, 22, 24, 26]);

/**
 * ONE MONOSPACE ADVANCE, AS A FRACTION OF THE TYPE SIZE — so a mono width can be computed in CSS px
 * with no table read at all. It sits beside `TEXT_SIZES` because it is the same subject from the
 * other end: that table is indexed in SURFACE px and prices a PROPORTIONAL face, and this is the
 * one number that does not need an index because a monospace face has a single advance.
 *
 * THAT IS WHY IT CAN BE A CSS-PX CONSTANT AND THE TABLE CANNOT. `advanceWidth` is indexed in surface
 * px, so a 12 CSS px run is 24 surface px at dpr 2 and a width derived from it MOVES WITH THE
 * DISPLAY — the ratio-shaped defect constraints 264, 297 and 302 each record once. A mono width is
 * `chars x size x this`, in whatever unit `size` is, and is ratio-free.
 *
 * 0.603 AND NOT 0.60205, BECAUSE IT IS AN UPPER BOUND. A caller uses it to decide what FITS, so
 * slack leaves a glyph short of its edge while a deficit lets the renderer cut text the caller
 * believed it had room for. The cross-engine worst disagreement in `src/kernel/advance.mjs`'s table
 * is 0.0208 px for anything but the space, so three thousandths covers Firefox too.
 *
 * IT MOVED HERE FROM `src/bin/files.mjs` IN M32, WHICH IS THE RULE AND NOT A TIDY-UP: `strace`
 * wraps prose to a pixel width and so became the second reader, and `src/abi.mjs` is the ONLY
 * module two programs may both import (`PROGRAM_IMPORTS` in `src/kernel/exec.mjs` is
 * `["/src/abi.mjs"]`), so it is the one place the constant can be shared at module scope.
 * `FILES_METRICS` re-exports it under the name its own callers already use.
 */
export const MONO_ADVANCE_PER_PX = 0.603;

/** How many characters of MONOSPACE text fit `wCss` px at `sizeCss`, in whatever unit both are.
 *  Ratio-free, for `MONO_ADVANCE_PER_PX`'s reason. */
export const monoFit = (wCss, sizeCss) =>
  Math.max(8, Math.floor(wCss / (sizeCss * MONO_ADVANCE_PER_PX)));

/**
 * `text` truncated to `cols` characters, with three dots where it was cut.
 *
 * IT EXISTS BECAUSE `DLT_ELLIPSIS` IS DECLARED ABOVE AND NOT IMPLEMENTED BY THE RENDERER, which
 * `src/views/strace.mjs` measured rather than assumed: the draw path in `src/wm/surface.mjs` is a
 * bare
 * `fillText(got.text, op.a0, op.a1)` and reads `op.a5` for no text op at all. So a run carrying the
 * flag and a `maxWidth` is bounded by NOTHING and overruns its room, its neighbour and the surface
 * edge in silence. Constraint 355 carries it with the addresses; `src/bin/files.mjs`,
 * `src/bin/editor.mjs` and `src/bin/img.mjs` all pass the flag and believe it today.
 *
 * It is HERE and not in a view because `src/views/syscount.mjs` became its second reader when the
 * census lines were bounded, and `src/abi.mjs` is the only module two of those may both import --
 * `MONO_ADVANCE_PER_PX`'s own rule, two paragraphs up. `src/views/strace.mjs` re-exports both under
 * the names its callers already use. If the renderer ever learns the flag, this clips to the same
 * width and nothing moves.
 *
 * THREE ASCII DOTS AND NOT `…`: `advanceWidth` prices printable ASCII, so an ellipsis character
 * has
 * no advance and cannot be priced by any caller measuring the result.
 */
export const CLIP_MARK = "...";

export const clipTo = (text, cols) => {
  const s = String(text);
  /* The mark's own length, and not a literal 3 in three places. It is the budget a marked cut
     needs, the width the content gives up, and the threshold under which a cut goes unmarked --
     one fact, and a reader widening the mark had three expressions to find. */
  if (cols <= CLIP_MARK.length) return s.slice(0, Math.max(0, cols));
  return s.length <= cols ? s : `${s.slice(0, cols - CLIP_MARK.length)}${CLIP_MARK}`;
};

/** The code points the table prices: printable ASCII. A character outside it makes `advanceWidth`
 *  answer null rather than guess, because a substituted advance would break the one property the
 *  sum has — see `advanceWidth`. */
export const ADV_CP_MIN = 0x20;
export const ADV_CP_MAX = 0x7e;
export const ADV_CP_COUNT = ADV_CP_MAX - ADV_CP_MIN + 1;

/** The key for one family-and-weight, derived from a `DL_TEXT` run's own flags so the table is
 *  indexed by what the renderer will actually use. Nothing else in `flags` selects a face. */
export function advanceKey(flags) {
  const f = flags | 0;
  return `${f & DLT_MONO ? "mono" : "ui"}${f & DLT_BOLD ? "-bold" : ""}`;
}

/** The four variants, DERIVED from the two bits that select one. A written-out list would be the
 *  copy that goes stale the day a third bit selects a face. */
export const ADV_FAMILIES = Object.freeze(
  [0, DLT_BOLD, DLT_MONO, DLT_MONO | DLT_BOLD].map(advanceKey),
);

/** The path the kernel publishes the table at, named once so neither side spells it. */
export const ADVANCE_PATH = "/dev/advance";

/** What the numbers are, printed in the file's own header so a reader of the bytes needs no doc. */
export const ADV_UNIT = "surface px";

const ADV_HEAD_UNIT = "unit";
const ADV_HEAD_MEASURED = "measured";
const ADV_HEAD_UI = "ui-family";
const ADV_HEAD_MONO = "mono-family";
const ADV_HEAD_CP = "cp";
const ADV_HEAD_SIZES = "sizes";
const ADV_HEAD_FAMILIES = "families";

/** A header value may not carry the field separator or a line break, or the file it is written
 *  into stops being parseable by the decoder below. */
function advClean(value, what) {
  const s = String(value);
  if (s.includes("\t") || s.includes("\n")) {
    throw new Error(`encodeAdvances: ${what} carries a tab or a newline`);
  }
  return s;
}

/**
 * THE ADVANCE TABLE AS THE BYTES `/dev/advance` SERVES: seven `key<TAB>value` header lines, then
 * one line per family-and-size carrying 95 advances in code-point order.
 * IT THROWS RATHER THAN RETURNING NULL, which is the opposite of `decodeAdvances`: the input is the
 * kernel's own measured data, so a table that does not match `TEXT_SIZES` is a defect that must
 * stop the module at load and not a stream to be refused politely.
 */
export function encodeAdvances(table) {
  if (!table || typeof table !== "object") {
    throw new Error("encodeAdvances: no table");
  }
  const fams = table.families || {};
  if (fams.ui !== UI_FAMILY || fams.mono !== MONO_FAMILY) {
    throw new Error("encodeAdvances: the table was measured in a family stack this ABI does not "
      + "declare, so its advances describe a face the renderer will not use");
  }
  // A HEADER LINE'S KEY ENDS IN A COLON and a data line's does not, which is how the decoder tells
  // them apart without counting lines — the same shape `/dev/trace` and `/proc` already use.
  const lines = [
    `${ADV_HEAD_UNIT}:\t${ADV_UNIT}`,
    `${ADV_HEAD_MEASURED}:\t${advClean(table.measured, "measured")}`,
    `${ADV_HEAD_UI}:\t${advClean(fams.ui, "the ui family")}`,
    `${ADV_HEAD_MONO}:\t${advClean(fams.mono, "the mono family")}`,
    `${ADV_HEAD_CP}:\t${ADV_CP_MIN}\t${ADV_CP_MAX}`,
    `${ADV_HEAD_SIZES}:\t${TEXT_SIZES.join("\t")}`,
    `${ADV_HEAD_FAMILIES}:\t${ADV_FAMILIES.join("\t")}`,
  ];
  for (const key of ADV_FAMILIES) {
    const rows = (table.adv || {})[key];
    if (!rows) throw new Error(`encodeAdvances: no rows for ${key}`);
    const published = Object.keys(rows).map(Number).sort((a, b) => a - b);
    if (published.join(",") !== TEXT_SIZES.join(",")) {
      throw new Error(`encodeAdvances: ${key} publishes sizes ${published.join(",")}, `
        + `TEXT_SIZES declares ${TEXT_SIZES.join(",")}`);
    }
    for (const size of TEXT_SIZES) {
      const row = rows[size];
      if (!row || row.length !== ADV_CP_COUNT) {
        throw new Error(`encodeAdvances: ${key} at ${size} has `
          + `${row ? row.length : "no"} advances, not ${ADV_CP_COUNT}`);
      }
      for (let i = 0; i < row.length; i += 1) {
        // A ZERO OR NEGATIVE ADVANCE IS A FAILED MEASUREMENT, not a narrow glyph: every code point
        // in this range paints something, the space included.
        if (!(Number.isFinite(row[i]) && row[i] > 0)) {
          throw new Error(`encodeAdvances: ${key} at ${size} prices `
            + `U+${(ADV_CP_MIN + i).toString(16)} at ${row[i]}`);
        }
      }
      lines.push(`${key}\t${size}\t${row.join("\t")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * The declared INVERSE of `encodeAdvances`, and the gate between the device and a program.
 *
 * Returns null — never a partial table — for anything that is not the table this ABI declares:
 * a missing header, a size set that is not `TEXT_SIZES`, a code-point range that is not
 * `ADV_CP_MIN..ADV_CP_MAX`, a short row, a duplicate row, or an advance that is not a positive
 * finite number.
 *
 * AN UNKNOWN HEADER LINE IS IGNORED, deliberately: a later kernel may publish a line this reader
 * does not know, and the required ones are checked by name. An unknown DATA line is refused, since
 * a row for a family the ABI has no key for is a row nothing could ever read.
 */
export function decodeAdvances(text) {
  if (typeof text !== "string") return null;
  const head = new Map();
  const adv = {};
  for (const key of ADV_FAMILIES) adv[key] = {};
  let rows = 0;
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const f = line.split("\t");
    if (f[0].endsWith(":")) {
      head.set(f[0].slice(0, -1), f.slice(1));
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(adv, f[0])) return null;
    const size = Number(f[1]);
    if (!TEXT_SIZES.includes(size)) return null;
    if (adv[f[0]][size]) return null;
    if (f.length !== 2 + ADV_CP_COUNT) return null;
    const row = new Array(ADV_CP_COUNT);
    for (let i = 0; i < ADV_CP_COUNT; i += 1) {
      const v = Number(f[2 + i]);
      if (!(Number.isFinite(v) && v > 0)) return null;
      row[i] = v;
    }
    adv[f[0]][size] = row;
    rows += 1;
  }
  if (rows !== ADV_FAMILIES.length * TEXT_SIZES.length) return null;
  const one = (k) => (head.get(k) || []).join("\t");
  if (one(ADV_HEAD_UNIT) !== ADV_UNIT) return null;
  if (!head.has(ADV_HEAD_MEASURED)) return null;
  const cp = head.get(ADV_HEAD_CP) || [];
  if (Number(cp[0]) !== ADV_CP_MIN || Number(cp[1]) !== ADV_CP_MAX) return null;
  const sizes = (head.get(ADV_HEAD_SIZES) || []).map(Number);
  if (sizes.join(",") !== TEXT_SIZES.join(",")) return null;
  if ((head.get(ADV_HEAD_FAMILIES) || []).join(",") !== ADV_FAMILIES.join(",")) return null;
  return {
    unit: ADV_UNIT,
    measured: one(ADV_HEAD_MEASURED),
    families: { ui: one(ADV_HEAD_UI), mono: one(ADV_HEAD_MONO) },
    cpMin: ADV_CP_MIN,
    cpMax: ADV_CP_MAX,
    sizes,
    adv,
  };
}

/**
 * The width of one run, as the SUM of its published advances, or null when the table cannot price
 * it. `size` is in surface px and `flags` is the run's own `DL_TEXT` flags.
 *
 * WHAT THE NUMBER IS WORTH, measured over the whole 95-code-point × 4-variant × 17-size grid in
 * Chrome 158 and Firefox 156 at dpr 1, 1.5 and 2 (`bench/m19-advance/results-headless.json`):
 *
 * - With `DLT_MONO` it is EXACT. The rendered string width equals the sum over 2,448 samples,
 *   0.0000 px, both engines, every ratio — to this table's own 1e-4 px per-advance rounding.
 * - Without it, it is a STRICT UPPER BOUND and never a narrow one. The renderer kerns, so the sum
 *   is high by 0.0000..13.2147 px — 8.55% of a real filename — and the error has ONE SIGN. So
 *   "will this definitely fit?" is answerable and "exactly how wide is this?" is not. An ellipsis
 *   decision taken on this number truncates slightly EARLY and never overflows, which is why
 *   `DLT_ELLIPSIS` hands the limit to the renderer instead.
 *
 * NULL FOR AN UNPRICED SIZE OR CHARACTER, and the character case is why a substitute is not used:
 * the widest advance in the row is not an upper bound for a code point outside the row, so a
 * guess would cost the sum the only property it has.
 */
export function advanceWidth(table, text, { size, flags = 0 }) {
  const rows = table && table.adv && table.adv[advanceKey(flags)];
  // `| 0` TRUNCATES THE SAME WAY THE RENDERER DOES (`Math.max(1, op.a2 | 0)`), so a caller holding
  // a fractional size is priced at the size the surface will actually draw at.
  const row = rows && rows[size | 0];
  if (!row) return null;
  let width = 0;
  // BY CODE POINT, not by UTF-16 unit: a surrogate pair is one unpriced character and not two.
  for (const ch of String(text)) {
    const cp = ch.codePointAt(0);
    if (cp < ADV_CP_MIN || cp > ADV_CP_MAX) return null;
    width += row[cp - ADV_CP_MIN];
  }
  return width;
}

/* The format table, as the three functions every side needs. THE OFFER IS A BITMASK and the bit
   for a format is computed HERE: the kernel builds a mask from a process's request, the event record
   carries it to a target, and the target tests it — three readers of one packing (constraint 240). */

/** The offer bit for one format id, or 0 for an id outside the table. 0 for an unknown format is
 *  deliberate: a mask ORed from unknown ids is EMPTY rather than wrong, so a refusal names the
 *  format instead of a plausible-looking mask reaching a target. */
export function fmtBit(format) {
  const f = format | 0;
  if (f < 1 || f > DOBJ_FMT_MAX) return 0;
  return 1 << (f - 1);
}

/** Every format id in the table, ascending. DERIVED from `DOBJ_FMT_MAX`, so adding a format is one
 *  edit and this list cannot be the copy that goes stale. */
export const DOBJ_FORMATS = Object.freeze(
  Array.from({ length: DOBJ_FMT_MAX }, (_, i) => i + 1),
);

/** Every bit set, for a program that offers the lot. Derived, never written as 0b1111. */
export const DOBJ_FMT_ALL = DOBJ_FORMATS.reduce((m, f) => m | fmtBit(f), 0);

/** A format's printed name. One renderer, so `/proc`, a program's output and a check's message
 *  cannot disagree about what format 2 is called. */
export const DOBJ_FMT_NAME = Object.freeze({
  [DOBJ_TEXT]: "text",
  [DOBJ_PATHS]: "paths",
  [DOBJ_PNG]: "png",
  [DOBJ_BITMAP]: "bitmap",
  [DOBJ_JPEG]: "jpeg",
  [DOBJ_GIF]: "gif",
  [DOBJ_WEBP]: "webp",
});

export function fmtName(format) {
  return DOBJ_FMT_NAME[format | 0] || `fmt?${format | 0}`;
}

/** The format ids a mask carries, ascending. The inverse of ORing `fmtBit`, declared beside it. */
export function fmtsOf(mask) {
  return DOBJ_FORMATS.filter((f) => (mask & fmtBit(f)) !== 0);
}

/** A `DOBJ_BITMAP` payload's header. ONE PLACE, because the program that writes a bitmap, the one
 *  that draws it and the check that measures it each need the same arithmetic — and `8 + w*h*4`
 *  written three times is the drift this exists to stop. Null for anything that is not a whole
 *  bitmap: a payload claiming 4096x4096 in 40 bytes is corrupt, not clamped (keyBytesOf's rule). */
export function decodeBitmap(bytes) {
  if (!bytes || bytes.length < BITMAP_HEADER) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const w = dv.getUint32(BMP_W, true);
  const h = dv.getUint32(BMP_H, true);
  if (w <= 0 || h <= 0) return null;
  if (bytes.length !== BITMAP_HEADER + w * h * 4) return null;
  return { w, h, pixels: bytes.subarray(BITMAP_HEADER) };
}

/** The inverse. `pixels` is RGBA8, top row first, and a length that does not match (w, h) is a
 *  throw here rather than a short bitmap on somebody's screen. */
export function encodeBitmap(w, h, pixels) {
  const want = w * h * 4;
  if (pixels.length !== want) {
    throw new Error(`encodeBitmap: ${pixels.length} bytes for ${w}x${h}, want ${want}`);
  }
  const out = new Uint8Array(BITMAP_HEADER + want);
  const dv = new DataView(out.buffer);
  dv.setUint32(BMP_W, w >>> 0, true);
  dv.setUint32(BMP_H, h >>> 0, true);
  out.set(pixels, BITMAP_HEADER);
  return out;
}

/**
 * How a `w` by `h` RGBA frame is split into `strips` bitmap payloads, and what that costs per
 * frame. Pure arithmetic over `MAX_INLINE` and `BITMAP_HEADER`, which is why it is here: the
 * numbers are the ABI's, not a program's taste.
 *
 * It lives in this file because it has two callers that cannot share it any other way.
 * `src/bin/fbtest.mjs` measured the shape and `src/bin/doom.mjs` draws through it, and
 * `PROGRAM_IMPORTS` in `src/kernel/exec.mjs` names this file and the view modules (446) -- so a
 * program may not import
 * another program, and the alternative to one definition here is the same arithmetic written twice
 * with nothing holding the copies together.
 *
 * `appendCopy` is what a strip over `MAX_INLINE` costs beyond its own bytes: `DOBJ_F_APPEND`
 * reallocates and recopies the whole held payload per chunk, so the total is quadratic in the chunk
 * count and is the term that makes one whole-frame object the expensive shape.
 */
export function fbShape(w, h, strips) {
  const rows = h / strips;
  const bytes = BITMAP_HEADER + w * rows * 4;
  const chunks = Math.ceil(bytes / MAX_INLINE);
  let appendCopy = 0;
  for (let i = 1; i < chunks; i += 1) appendCopy += i * MAX_INLINE;
  return {
    strips,
    rows,
    bytes,
    chunks,
    appendCopy: appendCopy * strips,
    frameBytes: bytes * strips,
    // One `dataobj_set` per chunk per strip, and one `win_draw` carrying every blit op.
    syscallsPerFrame: chunks * strips + 1,
  };
}

/**
 * HOW A PICTURE TOO BIG FOR ONE DATA OBJECT IS CUT INTO BLITS, derived from the kernel's own two
 * limits and never written down beside them.
 *
 * A data object holds at most `DOBJ_MAX_BYTES`, so a window-sized bitmap is not one blit however
 * much simpler that would be. Each strip is as many whole rows as fit one object and the last strip
 * is short — `fbShape` above divides the height EXACTLY, which `src/bin/doom.mjs` can do because it
 * chose its own 200-row frame, and a window cannot because it is whatever height a reader dragged
 * it to.
 *
 * ONE STRIP IS LIVE AT A TIME, so the ceiling is one object and never the picture. The first form
 * of this bounded the WHOLE page against `DOBJ_BUDGET_BYTES`, which is 8 MiB, and any sensible
 * window on a 2x display passed it: 800x1000 CSS is 1600x2000 device px and 12.21 MiB, so a reader
 * who made the window a reasonable size silently got no rasterizer at all. A `win_draw` batch
 * accumulates on the canvas, so one object can be filled, blitted, and filled again.
 *
 * `fits` is false only when a SINGLE ROW is past one object, which needs a picture over 262,000 px
 * wide. The caller then draws nothing and says why, rather than issuing a `dataobj_set` the kernel
 * will refuse.
 *
 * IT LIVES HERE AND NOT IN A PROGRAM because two programs need it and a program may import nothing
 * but this file (`PROGRAM_IMPORTS` in `src/kernel/exec.mjs`): `src/bin/pdfview.mjs` cuts a rendered
 * page with it and `src/bin/img.mjs` cuts a decoded image. A copy in the second one is the drift
 * that arrives as a picture with a missing band across it.
 */
export function stripPlan(w, h) {
  const rowBytes = Math.max(1, w * 4);
  const rows = Math.max(1, Math.floor((DOBJ_MAX_BYTES - BITMAP_HEADER) / rowBytes));
  const strips = Math.ceil(h / rows);
  const stripBytes = BITMAP_HEADER + rows * rowBytes;
  return {
    rows,
    strips,
    stripBytes,
    fits: w > 0 && h > 0 && stripBytes <= DOBJ_MAX_BYTES,
    why: stripBytes > DOBJ_MAX_BYTES
      ? `one row of a ${w}px picture is ${rowBytes} bytes, past a ${DOBJ_MAX_BYTES} byte object`
      : "",
  };
}

/**
 * One `DL_BLIT` op: draw the bitmap `fd`'s payload holds with its top-left at `x`, `y`.
 *
 * `x` and `y` are SURFACE px (the op's own docstring says why), and the extent is the payload's.
 */
export function encodeBlit(fd, x, y) {
  return {
    op: DL_BLIT, flags: 0, a0: x | 0, a1: y | 0, a2: fd | 0, a3: 0, a4: 0, a5: 0,
  };
}

/**
 * The data-object fd a decoded `DL_BLIT` names, and the declared INVERSE of `encodeBlit`'s `fd`.
 *
 * SIGNED, because `decodeDrawOp` reads a2 with `getInt32` and a negative fd must stay negative:
 * the kernel refuses it as EBADF, where an unsigned read would turn -1 into 4,294,967,295 and
 * refuse it as a plausible-looking fd number instead (constraint 225).
 */
export function blitFdOf(op) {
  return op.a2 | 0;
}

/**
 * The CSS px² a window's frame actually asks the compositor to filter: the sum of the four glass
 * strips' own border boxes.
 *
 * THE ONE DEFINITION: the kernel's governor, the skin and every check call it. `backdrop-filter`
 * filters the element's border box, so a frame is only cheap if it is several boxes that sum to the
 * ring — one glass node with an opaque client child painted over its middle hides the blur and
 * saves none of it. A second copy of this arithmetic is how a governor comes to account a frame
 * nobody renders, which is the ~17× under-read constraint 49 exists to forbid.
 *
 * Measured against the rendered strips at 640×440: 27,260, byte-identical to this function
 * (`bench/m11-glass/probe.py`, constraint 255).
 */
export function blurRingArea(w, h) {
  const width = Math.max(0, w | 0);
  const height = Math.max(0, h | 0);
  const cap = width * Math.min(WIN_CAP_H, height);
  const sides = 2 * WIN_INSET * Math.max(0, height - WIN_CAP_H);
  const bottom = Math.max(0, width - 2 * WIN_INSET)
    * Math.min(WIN_INSET, Math.max(0, height - WIN_CAP_H));
  return cap + sides + bottom;
}

/** The same window as ONE glass node, which is what the ring is cheaper THAN. Kept beside
 *  `blurRingArea` so the ratio is never quoted without both halves of it. */
export function blurBoxArea(w, h) {
  return Math.max(0, w | 0) * Math.max(0, h | 0);
}

/** `0xRRGGBBAA` unpacked. THE ONE PLACE THOSE BYTES ARE TAKEN APART, so a process's idea of a
 *  colour, the canvas's and a check's cannot drift. */
export function unpackColor(rgba) {
  const v = rgba >>> 0;
  return { r: (v >>> 24) & 0xff, g: (v >>> 16) & 0xff, b: (v >>> 8) & 0xff, a: v & 0xff };
}

/** For a canvas: CSS wants alpha as 0–1. */
export function cssColor(rgba) {
  const c = unpackColor(rgba);
  return `rgba(${c.r},${c.g},${c.b},${c.a / 255})`;
}

/**
 * For a PIXEL READ BACK: `getImageData` gives alpha as a 0–255 byte.
 *
 * TWO RENDERINGS OF ONE COLOUR IS WHAT THIS EXISTS TO STOP. The alpha convention differs between
 * the two APIs — `cssColor` answers `rgba(74,155,216,1)` where `getImageData` reads
 * `rgba(74,155,216,255)` for the same pixel.
 */
export function pixelColor(rgba) {
  const c = unpackColor(rgba);
  return `rgba(${c.r},${c.g},${c.b},${c.a})`;
}

/* ---- THE COLOUR SCHEME, AND THE ONE PALETTE EVERY SURFACE DRAWS FROM --------------------------
 *
 * WHY THIS IS IN `src/abi.mjs` AND NOT IN `src/libos/std.mjs`, which is where a userland convention
 * belongs: `PROGRAM_IMPORTS` in `src/kernel/exec.mjs` is `["/src/abi.mjs"]`, so this is the only
 * module a program may import, and std arrives as `env.std` at RUN time. A palette read at module
 * scope — which is what every one of these programs does, because its metrics object is frozen at
 * load — cannot come from std without being read a syscall at a time before the first draw. The
 * caret-form row in `CLAUDE.md`'s known-copies list makes the same argument for the same reason.
 *
 * It is integers and a pure accessor, so it does not give this module behaviour: no read, no write,
 * no capability. `src/wm/aero.mjs` imports it page-side and `cssColor`s what it needs, which is how
 * the chrome and the programs stop being two statements of one colour.
 *
 * THE VALUES ARE THE NUMBERS THE SCHEME IS MADE OF AND THEY ARE NOT INTERCHANGEABLE WITH TASTE.
 * Each one clears the WCAG 2.2 floor its ROLE owes against the surface it sits on — 4.5 for text
 * (SC 1.4.3), 3.0 for a graphical object a reader must be able to see (SC 1.4.11) — and
 * `mockups/theme.html` is where every pair is computed and shown.
 *
 * THREE VALUES CHANGED RATHER THAN BEING PORTED, each because the arithmetic refused the original:
 *   - `BAND_UNKNOWN` was 0x3a3f48, which is 1.71 against the paper where its role owes 3.0. A row's
 *     band IS its format (`src/bin/files.mjs`), so it is not decoration. One value now, clearing
 *     both papers, because a mid grey can.
 *   - `MARK_INK` is black BY INSTRUCTION and stays black in the LIGHT scheme, where it reads 20.60.
 *     On the dark paper it is 1.16 — which `src/bin/editor.mjs`'s own docstring states as "a weak
 *     mark, and that is worth saying" — so the dark scheme inverts it. Light being the default is
 *     what makes the instruction's value the one a reader meets.
 *   - Every band and selection hue PASSES on dark paper and FAILS on light: the green 0x9fd4a8 is
 *     10.76 against 0x12161c and 1.65 against the light paper. Inverting only the ink would have
 *     left a selected row invisible to a reader who cannot separate it by hue, so the light column
 *     darkens each hue and keeps the near-black ink on it.
 */

/** The three values of `org.freedesktop.appearance color-scheme`, which is the name this setting
 *  has — org.freedesktop.portal.Settings, <https://flatpak.github.io/xdg-desktop-portal/>. The
 *  interface page's own URL MUST NOT be spelled here: its path contains
 *  `/docs/<name>.html`, which `REF` in `scripts/publish.py` matches as a site-absolute reference
 *  and `NON_PRODUCT_PREFIXES` then scores as a leak, failing the deploy of a correct tree.
 *  `NO_PREFERENCE` is not a palette: it RESOLVES to one, against the browser's own preference. */
export const SCHEME_NO_PREFERENCE = 0;
export const SCHEME_DARK = 1;
export const SCHEME_LIGHT = 2;

/** WHAT A READER WHO HAS NEVER CHOSEN GETS. Light, by instruction. */
export const SCHEME_DEFAULT = SCHEME_LIGHT;

/** The spelling a human writes and reads, in both directions. `auto` and not `no-preference`: it is
 *  what the one command takes, and the portal's own word is a value of a D-Bus variant rather than
 *  anything a person types. */
export const SCHEME_NAME = Object.freeze({
  [SCHEME_NO_PREFERENCE]: "auto",
  [SCHEME_DARK]: "dark",
  [SCHEME_LIGHT]: "light",
});
export const SCHEME_BY_NAME = Object.freeze({
  auto: SCHEME_NO_PREFERENCE, dark: SCHEME_DARK, light: SCHEME_LIGHT,
});

/* ---- the setting's own file format -----------------------------------------------------------
 *
 * THE LEAF IS THE SPEC'S OWN KEY NAME, and the file IS the interface: xdg-desktop-portal publishes
 * `color-scheme` in the `org.freedesktop.appearance` namespace and there is no D-Bus here, so the
 * name is the key's and not the namespace's — `appearance` would name a group with one member.
 *
 * THE FORMAT IS IN THE ABI AND THE SYSCALLS ARE NOT, because this file has THREE readers on two
 * sides of the boundary and only one of them is a process. A program reads it through
 * `std.readScheme`; the KERNEL reads it once at boot so the `up` report can carry what the chrome
 * must start in; and `www/shell.mjs` reads that report. `src/abi.mjs` is the one module all three
 * may import — `src/libos/std.mjs` arrives as `env.std` at run time and the kernel is code a
 * process may not import at all — so putting the grammar anywhere else is three parsers of one
 * grammar, which is how a file a reader hand-edits comes to mean two different things depending on
 * who read it.
 *
 * It is a PURE CODEC over a string, like `parseBuildManifest` beside it, and closes over no
 * capability.
 */

/** The file's name under `$XDG_CONFIG_HOME`, its mode, and the cap on how much of it is read. One
 *  word on one line is the whole grammar, so 256 bytes is already generous — a larger file is not
 *  this setting and is refused as such rather than scanned. */
export const SCHEME_LEAF = "color-scheme";
export const SCHEME_MODE = 0o644;
export const SCHEME_MAX = 256;

/**
 * WHAT THE FILE SAYS: `{scheme, fromFile, why}`, the declared inverse of `formatSchemeText`.
 *
 * `scheme` IS ALWAYS ONE OF THE THREE `SCHEME_*` INTEGERS, and `why` is non-empty exactly when
 * something was wrong and names it. AN UNREADABLE VALUE IS A `why` AND NOT A THROW: the file is a
 * reader's to edit by hand, so a typo in it must leave them with a desktop they can still reach the
 * switch from, and the word is reported back verbatim so the message names what they actually typed.
 *
 * `label` is what prefixes the message — a path from a process, and the kernel's own path from the
 * kernel. It is an argument and not a constant because the parser has no way to know which.
 *
 * `#` COMMENTS AND BLANK LINES are taken, as `readPins` takes them, so a reader can leave themselves
 * a note beside the word. The FIRST non-empty line wins and the rest are ignored: a second word
 * would be a second setting, and this file holds one.
 */
export function parseSchemeText(text, label = "color-scheme") {
  let word = "";
  for (const line of String(text).split("\n")) {
    const bare = line.split("#")[0].trim();
    if (bare) { word = bare; break; }
  }
  if (!word) return { scheme: SCHEME_DEFAULT, fromFile: false, why: `${label}: holds no value` };
  const scheme = SCHEME_BY_NAME[word.toLowerCase()];
  if (scheme === undefined) {
    return {
      scheme: SCHEME_DEFAULT,
      fromFile: false,
      why: `${label}: ${JSON.stringify(word.slice(0, 32))} is not one of `
        + `${Object.keys(SCHEME_BY_NAME).join(", ")}`,
    };
  }
  return { scheme, fromFile: true, why: "" };
}

/** The bytes a chosen scheme is stored as, or `null` for a number that is not a scheme. THE NAME IS
 *  WRITTEN AND NOT THE NUMBER: the integers are an ABI and the file is a reader's, so a file holding
 *  `1` is one nobody can edit without this table. */
export function formatSchemeText(scheme) {
  const name = SCHEME_NAME[scheme];
  return name === undefined ? null : `${name}\n`;
}

/**
 * `/proc/idle`: HOW LONG SINCE A READER DID ANYTHING, and how many times they have.
 *
 * X11's MIT-SCREEN-SAVER publishes the same number as `XScreenSaverInfo.idle`, in milliseconds,
 * because the SERVER is the one place every input event passes through
 * (<https://www.x.org/releases/X11R7.7/doc/scrnsaverproto/saver.html>). `WinMgr.feed` is that place
 * here, so the kernel counts and `/usr/bin/screensaver` reads. Nothing in the kernel decides when to
 * blank: a timeout is a reader's preference and lives in the program, which is `src/wm/chords.mjs`'
 * rule — not every number is a fact the two sides must agree on.
 *
 * THE GRAMMAR IS IN THE ABI AND NOT IN EITHER SIDE, for `parseSchemeText`'s reason: it has readers
 * on both sides of the boundary — `src/kernel/procfs.mjs` writes it and `src/bin/screensaver.mjs`
 * reads it — and this is the one module both may import. Pure: no read, no write, no clock.
 * `src/bin/debugfs.mjs` carries a `parseKeyed` of its own for `/proc/fsstat`, which is the copy this
 * avoids being a third of.
 *
 * TWO KEYS, AND THE SECOND IS WHAT MAKES THE FIRST READABLE. `idlems` alone cannot tell "they
 * stopped two minutes ago" from "nobody has touched this since the kernel came up" — both are a
 * large number. `inputs` is monotonic and never reset, so `inputs: 0` is the second case stated
 * rather than inferred. Constraints 353 and 354's rule about an absent key never being drawn as a
 * zero, applied to a clock.
 *
 * THREE NOW, AND THE THIRD IS A KIND AND NOT A SECOND CLOCK. `inputs` counts every record a reader
 * produced, a moving pointer included; `keys` counts only the ones Linux's input subsystem calls
 * `EV_KEY` — a key going down and a mouse button going down, which `input-event-codes.h` spells in
 * ONE space, `KEY_*` and `BTN_*` sharing a type. The saver needs the distinction and cannot derive
 * it: `inputs` moving says a reader did something and not WHAT, so a saver dismissed by `inputs` is
 * dismissed by a mouse nudged on a desk. Two counts and never a kind field, because a count is
 * monotonic and a reader asking "has one happened since?" compares two readings of it with no
 * threshold to sit near — `#readerMoved`'s own rule, one level up (constraint 472).
 */
export const IDLE_PATH = "/proc/idle";

/**
 * HOW LONG A WINDOWED PROGRAM MAY SIT IDLE BEFORE IT GIVES UP — ONE DEFAULT, NOT THIRTEEN.
 *
 * **A deadline here is a WATCHDOG and not a lifetime, and the suite already says so**: `scripts/
 * check.py` asserts "and the program exits because its windows went, not at its ceiling", and
 * constraint 118 puts it plainly — the ceiling is the error path, so *returning at all* is the
 * failure. Every reader-facing windowed program answers `WEV_CLOSE` and `WEV_DESTROYED`, and
 * `/usr/bin/kill` exists, so a reader already has two ways to end one. What the deadline catches is
 * the third case neither reaches: a program that has lost its own window loop and would otherwise
 * park in `poll` for ever, raising nothing, because a parked `poll` and a waiting program are the
 * same reading from outside.
 *
 * **So a reader must never meet it, and for a long time they met it constantly** (constraint 471).
 * It was thirteen separately chosen constants across `src/bin/` with six distinct values from 60 s
 * up, most of them measured from the program's START rather than from its last wake — and
 * `std.OPENS_FILES` spawns `img`, `pdfview` and `editor` with **no ceiling argument at all**, so a
 * double-clicked picture got the program's own 300,000 ms and nothing reset it. Thirteen numbers are
 * thirteen chances to pick one a reader can reach; this is one.
 *
 * **Thirty minutes, and the figure is `src/bin/term.mjs`' rather than new.** It is the one value in
 * that set a reader demonstrably could not reach, having shipped on the relay since constraint 239
 * without a report. A deliberately longer deadline is still expressible — `src/bin/desktop.mjs`
 * keeps an hour, with its reason in its own docstring — and a FIXTURE keeps whatever its rig needs.
 *
 * **In `src/abi.mjs` for `PALETTE`'s reason, not for tidiness.** `PROGRAM_IMPORTS` is
 * `["/src/abi.mjs"]`, so this is the only module every program may import; `src/libos/std.mjs`
 * arrives as `env.std` at run time and cannot be read at module scope, which is what blocks
 * `UNKNOWN_CELL` from being shared the same way. It is an integer and gives the module no behaviour.
 */
export const IDLE_CEILING_MS = 1800000;

/** The bytes `/proc/idle` carries. `key:\tvalue`, which is `/proc/fsstat`'s own format, so a
 *  reader meets one shape across `/proc` and `cut -f2` works on either. */
export function formatIdleText({ idleMs, inputs, keys }) {
  return `idlems:\t${Math.max(0, Math.round(idleMs))}\ninputs:\t${Math.max(0, inputs | 0)}\n`
    + `keys:\t${Math.max(0, keys | 0)}\n`;
}

/**
 * `formatIdleText`'s declared inverse. `{idleMs, inputs, keys, why}`, with `why` non-empty for bytes
 * that are not this file.
 *
 * A MISSING KEY IS A REFUSAL AND NOT A ZERO. A reader that defaulted `idlems` to 0 would hold a
 * desktop awake for ever over a file it failed to parse, which is the quietest way this feature can
 * fail — the screen simply never blanks and nothing anywhere says why. `keys` is refused on the same
 * terms and for the sharper version of it: a reader that defaulted `keys` to 0 would see the count
 * never move and hold a BLANKED screen over a reader hammering the keyboard.
 */
export function parseIdleText(text) {
  const fields = new Map();
  for (const line of String(text).split("\n")) {
    const at = line.indexOf(":");
    if (at < 0) continue;
    fields.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
  const out = { idleMs: 0, inputs: 0, keys: 0, why: "" };
  for (const [key, into] of [["idlems", "idleMs"], ["inputs", "inputs"], ["keys", "keys"]]) {
    const raw = fields.get(key);
    if (raw === undefined) return { ...out, why: `${IDLE_PATH}: no ${key} field` };
    if (!/^(0|[1-9][0-9]*)$/.test(raw)) {
      return { ...out, why: `${IDLE_PATH}: ${key} is ${JSON.stringify(raw.slice(0, 24))}` };
    }
    out[into] = Number(raw);
  }
  return out;
}

/* ---- the screen saver's timings, as a setting ------------------------------------------------
 *
 * WHY A SECOND SETTING FILE AND NOT A SECOND KEY IN THE FIRST. `color-scheme` is freedesktop's own
 * key in its own namespace (`org.freedesktop.appearance`); a blanking timeout is `org.gnome.desktop
 * .session`'s `idle-delay` in another. One file per setting is what a `$XDG_CONFIG_HOME` holds, and
 * a reader editing a timeout by hand must not be able to lose their colour scheme to a typo.
 *
 * THE UNIT IS SECONDS, which is `xset(1)`'s — `xset s 600` — and not this program's milliseconds.
 * The file is a reader's to edit, and a reader who means twenty seconds writes 20. The codec is
 * therefore a codec over WHOLE SECONDS and the conversion is the program's: a record in ms would not
 * round-trip, so the declared inverse below would be a claim no test could hold.
 */

/** Where the timings live, under `$XDG_CONFIG_HOME`. Named for the program that owns them, which is
 *  `SCHEME_LEAF`'s rule — that leaf is `color-scheme` because `color-scheme` is the one writer. */
export const SAVER_LEAF = "screensaver";
export const SAVER_MODE = 0o644;
export const SAVER_MAX = 256;

/**
 * HOW LONG A DESKTOP WAITS, by default, in seconds. TWENTY, by instruction.
 *
 * X11's own default is `s 600` and this is deliberately not it. Ten minutes of stillness is a figure
 * for a workstation nobody is near; this is a browser tab a reader comes back to, and the owner asked
 * for twenty seconds. It is a PREFERENCE and so it is a default and not a constant — `screensaver`
 * takes `-t`, the file overrides this, and the control panel writes the file.
 *
 * `sleep` AND NOT `blank`, BY INSTRUCTION, AND THE PROGRAM STILL SAYS `blank` — which is not drift.
 * "Sleep after" is what a reader asks for and so it names the SETTING: the file's key, the flag, the
 * row and the words in both help pages. `blank()`, `blankedAt` and `account.blanks` inside
 * `src/bin/screensaver.mjs` name the ACT the mechanism performs on the screen, which is still
 * blanking it. Every operating system keeps the same two words for the same two things.
 */
export const SAVER_SLEEP_AFTER_S = 20;

/**
 * HOW LONG THE SAVER IGNORES A READER AFTER IT BLANKS, in seconds. ONE, by instruction.
 *
 * IT IS A GRACE AND NOT A FADE. The saver comes up, and for this long a press does not take it down;
 * a press after it does. What it buys is the blanking itself: a full-screen window arriving under a
 * reader's hand is an event stream the saver did not ask for, and `#readerMoved` in
 * `src/kernel/wins.mjs` closes only the stationary-pointer half of that (constraint 457). A trailing
 * key RELEASE from the very keystroke that was the reader's last — or a pointer leaving the window
 * the saver covered — is the other half, and it arrives milliseconds after the blank.
 *
 * ZERO IS LEGAL AND MEANS NO GRACE, which is the off switch a knob owes (`CLAUDE.md`, one knob one
 * behaviour). It is not the default because the measured hazard above is real at 0.
 */
export const SAVER_WAKE_AFTER_S = 1;

/** The bounds a hand-edited file is held to, in seconds. The blank floor is 1 — `screensaver -t`'s
 *  own floor, a timeout of 0 meaning a desktop that is never usable — and the ceiling is a day,
 *  past which a number is a typo rather than a preference. The wake grace floors at 0 (no grace)
 *  and is ceilinged well under the blank floor's companion: a grace longer than a reader will hold
 *  a key down is a saver nothing can dismiss. */
export const SAVER_SLEEP_MIN_S = 1;
export const SAVER_SLEEP_MAX_S = 86400;
export const SAVER_WAKE_MIN_S = 0;
export const SAVER_WAKE_MAX_S = 60;

/** The defaults, as the record both halves of the codec speak. Frozen: a caller that mutated what
 *  `parseSaverText` answered for an absent file would edit every later caller's default. */
export const SAVER_DEFAULTS = Object.freeze({
  sleepAfterS: SAVER_SLEEP_AFTER_S, wakeAfterS: SAVER_WAKE_AFTER_S,
});

/** The keys, in the order a reader reads them: when it goes, then when it comes back. */
const SAVER_FIELDS = Object.freeze([
  Object.freeze({ key: "sleep-after", into: "sleepAfterS",
    min: SAVER_SLEEP_MIN_S, max: SAVER_SLEEP_MAX_S }),
  Object.freeze({ key: "wake-after", into: "wakeAfterS",
    min: SAVER_WAKE_MIN_S, max: SAVER_WAKE_MAX_S }),
]);

/** The bytes a pair of timings is stored as, `formatIdleText`'s shape over a reader's file. `null`
 *  for a record outside the bounds, so a writer cannot store what the parser would refuse. */
export function formatSaverText({ sleepAfterS, wakeAfterS }) {
  const rec = { sleepAfterS, wakeAfterS };
  for (const f of SAVER_FIELDS) {
    const v = rec[f.into];
    if (!Number.isInteger(v) || v < f.min || v > f.max) return null;
  }
  return `${SAVER_FIELDS[0].key}:\t${sleepAfterS}\n${SAVER_FIELDS[1].key}:\t${wakeAfterS}\n`;
}

/**
 * `formatSaverText`'s declared inverse. `{sleepAfterS, wakeAfterS, fromFile, why}`.
 *
 * A BAD FIELD FALLS BACK TO ITS OWN DEFAULT AND SAYS SO, and the other field is still taken. This is
 * the opposite polarity to `parseIdleText` one block up, and the difference is who wrote the bytes:
 * `/proc/idle` is the KERNEL's and a field it cannot render is a defect, while this is a reader's
 * file and a typo in one line must not cost them the other. `parseSchemeText` is the precedent —
 * it reports the word verbatim and leaves the reader a working desktop.
 *
 * `fromFile` is false when NOTHING was taken, so a caller can tell "nobody has chosen" from "both
 * lines were refused" by reading `why` beside it.
 */
export function parseSaverText(text, label = SAVER_LEAF) {
  const fields = new Map();
  for (const line of String(text).split("\n")) {
    const bare = line.split("#")[0];
    const at = bare.indexOf(":");
    if (at < 0) continue;
    fields.set(bare.slice(0, at).trim().toLowerCase(), bare.slice(at + 1).trim());
  }
  const out = { ...SAVER_DEFAULTS, fromFile: false, why: "" };
  const whys = [];
  let took = 0;
  for (const f of SAVER_FIELDS) {
    const raw = fields.get(f.key);
    if (raw === undefined) continue;
    if (!/^(0|[1-9][0-9]*)$/.test(raw)) {
      whys.push(`${label}: ${f.key} is ${JSON.stringify(raw.slice(0, 24))}`);
      continue;
    }
    const v = Number(raw);
    if (v < f.min || v > f.max) {
      whys.push(`${label}: ${f.key} is ${v}, outside ${f.min}..${f.max}`);
      continue;
    }
    out[f.into] = v;
    took += 1;
  }
  out.fromFile = took > 0;
  out.why = whys.join("; ");
  return out;
}

/**
 * ONE PALETTE, TWO SCHEMES, ONE KEY SET. Every role below is drawn by at least two surfaces; a role
 * drawn by one is still here, because the alternative is a program holding a colour nothing else can
 * see and the next scheme forgetting it exists.
 *
 * A KEY MISSING FROM EITHER SCHEME IS A DRAWING NOBODY SEES — `fill(ops, x, y, w, h, undefined)`
 * encodes as 0 and paints transparent black — so the two key sets are asserted equal at module load
 * rather than at a draw. The assertion is below the tables.
 */
const LIGHT = {
  /* The paper, and it is ONE paper for all four programs. The tree graded it — editor and files
   * 0x12161c, top 0x10151b, strace 0x0e1217, denser views on deeper paper — and that ladder is what
   * "the same palette across apps" removes: four near-whites are one white, so the grade had
   * nothing left to say on this side. */
  PAPER: 0xfbfdffff,
  /** A DESKTOP'S PAPER, AND IT IS NO PAPER AT ALL: transparent in both schemes, so the WALLPAPER is
   *  what a reader sees between the icons. */
  DESKTOP_PAPER: 0x00000000,
  /** A DESKTOP ICON'S LABEL, AND IT IS THE SAME IN BOTH SCHEMES — because its backdrop is. The
   *  wallpaper is `.aero-desktop`'s own gradient and no scheme changes it, so an ink derived from
   *  `INK` is the defect: a light scheme's near-black label measures 3.33 at the top of the icon
   *  column and 1.11 at the bottom, against SC 1.4.3's 4.5. White clears it the whole way down
   *  (4.83 / 8.97 / 14.53 over `#3a74ab` / `#1b4a78` / `#0d2944`, the gradient's own three stops),
   *  and so is a floor the near-white this replaced never met (4.18 at the top). No shadow:
   *  Windows 7 draws one, and a second offset `DL_TEXT` run per label would put two runs of the
   *  same text under every icon, which is what `www/deskgrid.mjs` looks a name up by. */
  DESKTOP_INK: 0xfbfdffff,
  /** The window body behind a program's canvas, and the canvas's own ground. Chrome rather than
   *  paper: `.window-body` carries a border-top and an inset shadow, so it is a surface of its own. */
  BODY_FILL: 0xf4f7fbff,
  CANVAS_FILL: 0xffffffff,

  INK: 0x10212fff,
  INK_DIM: 0x5a6a7aff,
  HEAD_INK: 0x35485aff,
  /** A separator and a plate: no contrast floor, because neither carries anything on its own. */
  RULE: 0xccd8e5ff,
  PLATE: 0xe9eff6ff,
  PLATE_LIT: 0xdde7f2ff,
  LIT_FILL: 0xe8eef6ff,
  HOVER_WASH: 0x1a73c724,

  /** The caret and the selection, which are two facts with one decision behind them. */
  MARK_INK: 0x000000ff,
  /** The glyph over a filled mark: the paper, in both schemes. The terminal already inverts its
   *  glyphs; a LIGHT editor's ink is 1.28 against black, so it inverts here too. */
  MARK_GLYPH: 0xfbfdffff,

  FOCUS_RING: 0x1a73c7ff,
  OUTLINE: 0x5a6a7aff,
  SELECT_FILL: 0x3f8f55ff,
  SELECT_FILL_DIR: 0xb4781aff,
  INK_SELECTED: 0x0b1118ff,
  /** `top`'s selected row, which is a PLATE and not a hue: the state is carried by `OUTLINE` over
   *  it, which is why this one owes no floor and that one does. */
  SELECT_PLATE: 0xcfe0f2ff,

  BAND_IMAGE: 0x2b7fbeff,
  BAND_BITMAP: 0x3f8f55ff,
  BAND_TEXT: 0x6f7a88ff,
  BAND_DIR: 0xb4781aff,
  BAND_UNKNOWN: 0x7b8694ff,
  /** The rubber band: a translucent wash inside a solid edge. The alpha is the low byte. */
  BAND_WASH: 0x2b7fbe3c,
  BAND_EDGE: 0x1a73c7ff,
  BAR_THUMB: 0x7b8694ff,
  BAR_THUMB_EDGE: 0x5a6a7aff,

  /** A zombie in `top` and a failed call in `strace` are one ink, and were one value in the tree
   *  before they were one name. */
  FAIL_INK: 0xa8431aff,
  SELF_INK: 0x5a6a7aff,
  INSIDE_INK: 0x846312ff,
  VERDICT_LIVE: 0x2f7a46ff,
  VERDICT_PARTIAL: 0x8a6610ff,
  VERDICT_INVERTED: 0x8156b8ff,
  VERDICT_ABSENT: 0x5a6a7aff,

  /** A JOINED PAIR in `src/bin/wchan.mjs` — one end parked on the other. The same green
   *  `VERDICT_LIVE` carries and deliberately NOT that role: a verdict is a claim about a mechanism
   *  and a join is a reading of two processes, so the day one of them needs its own hue, it has
   *  one to change. */
  JOIN_INK: 0x2f7a46ff,
  /**
   * SIX MARKS THAT MUST BE TOLD APART, for a view that colours items by identity rather than by
   * kind — `src/bin/arena.mjs` colours a block by `id % length` so a reader can watch one MOVE
   * between two policies' maps.
   *
   * AN ARRAY ROLE AND NOT SIX ROLES: nothing names an individual one, the index is arithmetic over
   * the length, and a seventh would be a seventh row here rather than an edit anywhere else. All
   * six clear SC 1.4.11's 3.0 against both papers, which the tree's six did not: against the light
   * paper they measured 1.57 to 2.91, so a map of blocks would have been six washes of white.
   */
  CATEGORY_INKS: Object.freeze([
    0x2b7fbeff, 0x2f7a46ff, 0x8156b8ff, 0x8a6610ff, 0x136f73ff, 0xa8433fff,
  ]),
  /** A REFUSAL, in `src/bin/img.mjs`: a picture this program will not decode. Its own hue
   *  because a refusal is neither a failure in flight (`FAIL_INK`) nor a verdict. */
  REFUSED_INK: 0xb02255ff,
  /** WHAT THE POINTER IS OVER, as a mark rather than a wash — `img`'s hovered region. */
  HOVER_INK: 0x6f6a00ff,

  TERM_PAPER: 0xfbfdffff,
  TERM_INK: 0x17242fff,
  TERM_PROMPT: 0x1a5fa8ff,
};

const DARK = {
  PAPER: 0x12161cff,
  DESKTOP_PAPER: 0x00000000,
  DESKTOP_INK: 0xfbfdffff,
  BODY_FILL: 0x12161cff,
  CANVAS_FILL: 0x12161cff,

  INK: 0xe8edf4ff,
  INK_DIM: 0x97a1afff,
  HEAD_INK: 0xbcc8d6ff,
  RULE: 0x2a313bff,
  PLATE: 0x1a2027ff,
  PLATE_LIT: 0x27313cff,
  LIT_FILL: 0x1e2630ff,
  HOVER_WASH: 0x9fc6f024,

  /** INVERTED, and this is the one role whose dark value is NOT the tree's. See the block above. */
  MARK_INK: 0xe8edf4ff,
  MARK_GLYPH: 0x12161cff,

  FOCUS_RING: 0x8fd0ffff,
  OUTLINE: 0xdde3ebff,
  SELECT_FILL: 0x9fd4a8ff,
  SELECT_FILL_DIR: 0xe8aa3cff,
  INK_SELECTED: 0x0b1118ff,
  SELECT_PLATE: 0x2d4a6bff,

  BAND_IMAGE: 0x4a9bd8ff,
  BAND_BITMAP: 0x9fd4a8ff,
  BAND_TEXT: 0x8a8f98ff,
  BAND_DIR: 0xe8aa3cff,
  /** 0x3a3f48 in the tree, which is 1.71 against this paper. See the block above. */
  BAND_UNKNOWN: 0x7b8694ff,
  BAND_WASH: 0x4a9bd83c,
  BAND_EDGE: 0x8fd0ffff,
  BAR_THUMB: 0x7b8694ff,
  BAR_THUMB_EDGE: 0x97a1afff,

  FAIL_INK: 0xe8946cff,
  SELF_INK: 0x6b7684ff,
  INSIDE_INK: 0xc8b06cff,
  VERDICT_LIVE: 0x8fd49bff,
  VERDICT_PARTIAL: 0xe3cc74ff,
  VERDICT_INVERTED: 0xd99adeff,
  VERDICT_ABSENT: 0x8f9aa8ff,

  JOIN_INK: 0x8fd49bff,
  CATEGORY_INKS: Object.freeze([
    0x5e9ad6ff, 0x8fd49bff, 0xd9a0deff, 0xe3cc74ff, 0x7fd2d2ff, 0xd98f8fff,
  ]),
  REFUSED_INK: 0xd84a7aff,
  HOVER_INK: 0xd8d14aff,

  TERM_PAPER: 0x12161cff,
  TERM_INK: 0xe8edf4ff,
  TERM_PROMPT: 0x8fd0ffff,
};

/* THE TWO KEY SETS ARE ASSERTED EQUAL AT MODULE LOAD, both ways, which is the same shape
 * `WITEM_TRAY`'s exclusivity assertion has and for the same reason: a role present in one scheme
 * and absent from the other is an `undefined` that encodes as 0 and paints TRANSPARENT BLACK. It
 * draws, it throws nothing, and it is invisible in exactly one of the two schemes — so the check
 * that would catch it is the one nobody runs in both. */
{
  const l = Object.keys(LIGHT).sort(), d = Object.keys(DARK).sort();
  const missing = (a, b) => a.filter((k) => !b.includes(k));
  const lackedByDark = missing(l, d), lackedByLight = missing(d, l);
  if (lackedByDark.length || lackedByLight.length) {
    throw new Error(
      `PALETTE: the schemes disagree about roles — dark lacks [${lackedByDark}], ` +
      `light lacks [${lackedByLight}]`);
  }
  /* AND AN ARRAY ROLE'S LENGTHS, because a key set says nothing about them: a six-colour light set
   * beside a five-colour dark one indexes `undefined` on the sixth item in exactly one scheme, and
   * `undefined` encodes as 0 and paints transparent black. Same failure as a missing key, one level
   * in. */
  for (const k of l) {
    const a = LIGHT[k], b = DARK[k];
    if (Array.isArray(a) !== Array.isArray(b)) {
      throw new Error(`PALETTE: ${k} is an array in one scheme and not the other`);
    }
    if (Array.isArray(a) && a.length !== b.length) {
      throw new Error(`PALETTE: ${k} is ${a.length} long in light and ${b.length} in dark`);
    }
  }
}

/** Every role, per scheme. Frozen, because a program that could edit the palette would be a program
 *  that edits every OTHER program's palette — one module instance is shared across a realm. */
export const PALETTE = Object.freeze({
  [SCHEME_LIGHT]: Object.freeze({ ...LIGHT }),
  [SCHEME_DARK]: Object.freeze({ ...DARK }),
});

/** Every role name, as data, so a check can enumerate the palette rather than restate it. */
export const PALETTE_ROLES = Object.freeze(Object.keys(LIGHT).sort());

/**
 * THE PALETTE FOR A SCHEME, and the one place `NO_PREFERENCE` is resolved.
 *
 * `prefersDark` is the CALLER's reading of the browser, passed in rather than measured: `matchMedia`
 * does not exist in a process realm (`src/libos/lockdown.mjs` strips it, and a Worker has no
 * `window` anyway), so a program that tried to answer this itself would get `undefined` and resolve
 * every `auto` to light. The page reads the media query and the setting carries the answer.
 *
 * AN UNKNOWN SCHEME RESOLVES TO THE DEFAULT RATHER THAN THROWING, because the value arrives from a
 * file a reader can edit: a settings file with `color-scheme=purple` in it is a reader's typo and
 * not a reason to leave a program with no colours at all.
 */
export function paletteFor(scheme, prefersDark = false) {
  if (scheme === SCHEME_LIGHT) return PALETTE[SCHEME_LIGHT];
  if (scheme === SCHEME_DARK) return PALETTE[SCHEME_DARK];
  if (scheme === SCHEME_NO_PREFERENCE) {
    return prefersDark ? PALETTE[SCHEME_DARK] : PALETTE[SCHEME_LIGHT];
  }
  return PALETTE[SCHEME_DEFAULT];
}

/** Which scheme a resolved palette IS, for a reader that has one and needs to say so. Identity and
 *  not a colour comparison: two schemes could legitimately agree about any single role. */
export function schemeOfPalette(pal) {
  if (pal === PALETTE[SCHEME_LIGHT]) return SCHEME_LIGHT;
  if (pal === PALETTE[SCHEME_DARK]) return SCHEME_DARK;
  return -1;
}

/**
 * THE BUILD MANIFEST: which bytes belong to one build.
 *
 * A deploy is not atomic across objects and a boot reads dozens, so a page can link one build's
 * module against another's and fail with a missing export (358). The manifest is how a reader of
 * those bytes can tell. It is GENERATED by `scripts/publish.py` and is not in the repository, so
 * a local tree has none.
 *
 * `id` IS A LABEL AND `files` IS THE CHECK. The id is derived in Python, from the sorted
 * (path, digest) listing, and is never re-derived here — one deriver, in the one language that
 * publishes.
 */
export const BUILD_MANIFEST = "/build.json";

/**
 * Where edit mode answers: `GET` is the capability probe the kernel reads at boot, `PUT <prefix> +
 * <provider path>` is the write that lands in the served working copy.
 *
 * IN THE ABI FOR `BUILD_MANIFEST`'S REASON — two readers on two sides of a language boundary, and
 * this is the one module both may parse (`scripts/serve.py`'s `abi_const`). Two literals, one per
 * language, is the pair that goes stale, and this pair goes stale SILENTLY: a server answering
 * `/edit/` while the kernel probes `/write/` logs nothing, mounts `/usr` read-only, and loses every
 * save with no error on either side.
 *
 * A prefix that is not A real directory, so no tree the server is pointed at can shadow it.
 */
export const EDIT_PREFIX = "/edit/";

/**
 * Where a host directory mount answers. `GET <prefix>` is the capability probe, `GET <prefix>tree`
 * the listing read once at mount, and `<prefix>f/<relative path>` one file — `GET` its bytes, `PUT`
 * them back, `DELETE` to unlink.
 *
 * In the ABI for `EDIT_PREFIX`'s reason and derived by `scripts/serve.py` through the same
 * `abi_const`: two readers on two sides of a language boundary, and a mismatch is silent in the
 * same way — a server answering a prefix the kernel does not probe simply never mounts, with no
 * error on either side.
 *
 * Separate from `EDIT_PREFIX` AND NOT A verb under it. The two rest on different safety properties:
 * edit mode writes only the `path:` rows of a manifest, so traversal is unreachable by membership,
 * while this one writes anything under a served root and so rests on containment. One prefix for
 * both would make a single parse bug reach both guarantees.
 */
export const HOST_PREFIX = "/host/";

/** A sha256 as hex. A digest of any other length is not one, and is refused rather than compared. */
export const DIGEST_HEX = 64;

/**
 * LOWERCASE HEX, AND THE CASE IS NOT COSMETIC. The comparison in `providerfs.mjs` is `===` over
 * strings, so a manifest of 64 `z`s — or of CORRECT digests spelled in uppercase — parsed, then
 * disagreed with every row, refused every mount and killed the desktop from a correct origin. That
 * is the total outage `scripts/publish.py`'s `BUILD_RULE` comment warns about, reached through the
 * parser instead of through a cache.
 *
 * Lowercase is what both producers emit — `hexdigest()` in Python, `toString(16)` in `digestHex` —
 * so this turns an undeclared contract held in two places into one that is checked once.
 */
const DIGEST_RE = /^[0-9a-f]+$/;

/** Is this a sha256 as this system spells one? The ONE test, for a row's digest and for the id. */
function isDigest(value) {
  return typeof value === "string" && value.length === DIGEST_HEX && DIGEST_RE.test(value);
}

/** A manifest key from a request path: root-relative, no leading slash, as `publish.py` writes it. */
export function buildKeyFor(path) {
  return String(path).replace(/^\/+/, "");
}

/**
 * Does this HTTP status mean the origin publishes no build manifest?
 *
 * HERE BECAUSE THE KERNEL AND THE PAGE BOTH ASK IT, which is why `BUILD_MANIFEST` and
 * `parseBuildManifest` are here. The page tested 404 alone, so a 410 read as unreadable there told
 * a reader a reload was worth a try where the true sentence is that there is no manifest to read.
 *
 * NOT 403 AND NOT A 5xx. A 503 is `buildWorthRetrying`'s transient blip in `providerfs.mjs`, so
 * swallowing it here would turn one retryable moment into "this origin has no manifest" for good.
 */
export function statusMeansNoManifest(status) {
  return status === 404 || status === 410;
}

/**
 * The manifest's bytes as `{id, files}`, or `null` for anything that is not one.
 *
 * `null` AND NEVER A THROW. A local tree publishes no manifest, so an absent or malformed one must
 * leave a boot unverified rather than refuse it — a gate that refuses the development server is a
 * gate nobody runs.
 */
export function parseBuildManifest(text) {
  let doc = null;
  try {
    doc = JSON.parse(String(text));
  } catch {
    return null;
  }
  if (!doc || typeof doc !== "object") return null;
  if (!isDigest(doc.id)) return null;
  if (!doc.files || typeof doc.files !== "object" || Array.isArray(doc.files)) return null;
  const files = Object.create(null);
  for (const [key, digest] of Object.entries(doc.files)) {
    if (!isDigest(digest)) return null;
    files[key] = digest;
  }
  return Object.freeze({ id: doc.id, files: Object.freeze(files) });
}

/**
 * Derivation and shape assertions, run at module load in both agents.
 */
export function selfTest() {
  const fail = (why) => {
    throw new Error(`abi.mjs selfTest: ${why}`);
  };
  // docs/ABI.md publishes MAX_INLINE = 65404 B. If this fires, the derivation and the document
  // have parted company and one of them is wrong.
  if (MAX_INLINE !== 65404) fail(`MAX_INLINE derived ${MAX_INLINE}, docs/ABI.md says 65404`);
  if (LEN_I32 * 4 !== BYTE_OFF) fail("the length word is not at BYTE_OFF");
  if (DATA_OFF !== BYTE_OFF + 4) fail("the byte payload does not start after the length word");
  if (DATA_OFF + MAX_INLINE !== SAB_BYTES) fail("a MAX_INLINE payload does not fit the SAB");
  if (R1 >= LEN_I32 || KDOWN_MS >= LEN_I32 || IDLE_PARK >= LEN_I32
      || H_VERSION >= LEN_I32) {
    fail("the register file overlaps the byte region");
  }
  if (IDLE_PARK === KDOWN_SEEN || IDLE_PARK === KDOWN_MS) fail("IDLE_PARK aliases a live word");
  if (H_MAGIC === IDLE_PARK || H_VERSION === IDLE_PARK || H_MAGIC === H_VERSION
      || H_MAGIC === KDOWN_SEEN || H_MAGIC === KDOWN_MS
      || H_VERSION === KDOWN_SEEN || H_VERSION === KDOWN_MS) {
    fail("H_MAGIC/H_VERSION alias a live word");
  }
  if ((SAB_MAGIC | 0) === 0) fail("SAB_MAGIC must be non-zero so a fresh SAB fails the check");
  if (SAB_VERSION < 1) fail("SAB_VERSION must be at least 1");
  if (G_DEADLINE_HI * 4 >= GLOBAL_BYTES) fail("a globals word is past the end of the globals SAB");
  if (W_PRE !== 0) fail("W_PRE must be 0: a fresh globals SAB is all zeroes and that is pre-window");
  if (new Set([W_PRE, W_OPEN, W_CLOSED, W_DONE]).size !== 4) {
    fail("the window states are not distinct");
  }
  if (A7 - A0 !== 7) fail("a0..a7 is not eight contiguous words");
  if (NR === CALLID || NR === UID || NR >= A0) fail("NR collides with a documented word");
  if (nextCallId(CALLID_WRAP) !== 1 || nextCallId(0) !== 1) fail("CALLID does not wrap to 1");
  if (SAB_BYTES % 4 !== 0 || GLOBAL_BYTES % 4 !== 0) fail("a SAB size is not i32-aligned");
  if (SYS_NAME.length !== NSYS) fail(`SYS_NAME has ${SYS_NAME.length} names for ${NSYS} calls`);
  /* THE SYSCALL NUMBERS ARE ONE DENSE NAMESPACE: two names on one number means one call
   * dispatches to the other's handler, and `SYS_NAME.length === NSYS` above cannot catch it.
   * DERIVED FROM `INTS` BY PREFIX, so adding the next call is adding data. 15 is a documented hole
   * (`SYS_perform`'s slot is 15 and is named), so the range is asserted rather than the density. */
  const sysNums = Object.keys(INTS)
    .filter((k) => k.startsWith("SYS_"))
    .map((k) => [k, INTS[k]]);
  if (sysNums.length !== NSYS) {
    fail(`INTS declares ${sysNums.length} SYS_ numbers for ${NSYS} calls`);
  }
  for (const [name, nr] of sysNums) {
    if (!Number.isInteger(nr) || nr < 0 || nr >= NSYS) fail(`${name} is ${nr}, outside 0..NSYS-1`);
    if (!SYS_NAME[nr]) fail(`${name} is ${nr}, which SYS_NAME does not name`);
    if (`SYS_${SYS_NAME[nr]}` !== name) {
      fail(`${name} is ${nr}, which SYS_NAME calls ${SYS_NAME[nr]}`);
    }
  }
  if (new Set(sysNums.map(([, nr]) => nr)).size !== sysNums.length) {
    fail("two syscall numbers collide: one call would dispatch to the other's handler");
  }
  if (SYS_win_menu !== SYS_NAME.indexOf("win_menu")) fail("SYS_win_menu is not win_menu's number");
  /* THE NAME ITSELF, which the loop above cannot pin. That loop asserts the two sides AGREE, so a
   * call renamed on both sides passes it — and a name is published: `/dev/trace` and
   * `/proc/<pid>/status` render `SYS_NAME[nr]`, and docs/ABI.md names its calls in prose. */
  if (SYS_utimes !== SYS_NAME.indexOf("utimes")) fail("SYS_utimes is not utimes's number");
  if (SYS_realpath !== SYS_NAME.indexOf("realpath")) fail("SYS_realpath is not realpath's number");
  if (SYS_env_get !== SYS_NAME.indexOf("env_get")) fail("SYS_env_get is not env_get's number");
  if (SYS_env_set !== SYS_NAME.indexOf("env_set")) fail("SYS_env_set is not env_set's number");

  /* THE ENVIRONMENT'S POLICY MUST FIT ITS TRANSPORT. The bounds are a policy and the byte region is
   * a transport, so nothing derives one from the other — but a policy permitting a pair the region
   * cannot hold would make the kernel refuse -EINVAL for a size this file calls legal, which is
   * the two-renderers defect arriving as a size. `+ 1` is `encodeEnvSet`'s NUL.
   *
   * THE TWO SIDES OF THIS COMPARISON ARE NOT THE SAME UNIT, and saying so is the point of this
   * paragraph. `ENV_NAME_MAX` and `ENV_VALUE_MAX` bound a JS string's LENGTH — UTF-16 code units,
   * because that is what a caller counts — while `MAX_INLINE` bounds BYTES, and `encodeEnvSet`
   * emits UTF-8. The clause is therefore a floor and not a proof: 4,352 code units at worst ~3
   * UTF-8 bytes each is ~13 KiB against 65,404, so there is ~15x of headroom and no legal pair can
   * overflow today. RAISING EITHER BOUND MUST RE-DO THAT ARITHMETIC — this assertion would still
   * pass at `ENV_VALUE_MAX = 30000`, where a 3-byte-per-unit value is 90 KiB and past the region.
   * `src/libos/syscall.mjs`'s `envSet` carries the byte-exact guard for that reason. */
  if (ENV_NAME_MAX + 1 + ENV_VALUE_MAX > MAX_INLINE) {
    fail(`a legal env_set is ${ENV_NAME_MAX + 1 + ENV_VALUE_MAX} bytes, past MAX_INLINE `
      + `${MAX_INLINE}: the policy permits a pair the byte region cannot carry`);
  }
  // `env_get` answers in the byte region, so a legal value must fit there on the way back too.
  if (ENV_VALUE_MAX > MAX_INLINE) fail("ENV_VALUE_MAX is past MAX_INLINE: a legal value could be "
    + "set and then not read back");
  if (ENV_MAX < 1 || ENV_NAME_MAX < 1 || ENV_VALUE_MAX < 1) fail("an env bound is below 1");
  // One bit, so `a0 = ENV_REMOVE` cannot alias a count or a length some later flag adds.
  if (ENV_REMOVE === 0 || (ENV_REMOVE & (ENV_REMOVE - 1)) !== 0) {
    fail(`ENV_REMOVE is ${ENV_REMOVE}, which is not a single bit`);
  }

  /* `encodeEnvSet`/`decodeEnvSet` ARE DECLARED INVERSES, and the empty value is the clause that
   * matters: `export FOO=` is a different state from `FOO` unset, so a codec that dropped the
   * trailing NUL would turn a set-to-empty into a malformed pair. */
  for (const [name, value] of [["FOO", "bar"], ["FOO", ""], ["A", "="], ["P", "aéb"]]) {
    const round = decodeEnvSet(encodeEnvSet(name, value));
    if (!round) fail(`a well-formed env pair (${name}=${value}) did not decode`);
    if (round.name !== name || round.value !== value) {
      fail(`env pair ${name}=${value} round-tripped as ${round.name}=${round.value}`);
    }
  }
  if (decodeEnvSet(new Uint8Array(0)) !== null) fail("an empty env pair decoded");
  if (decodeEnvSet(new TextEncoder().encode("FOO")) !== null) {
    fail("an env pair with no NUL separator decoded: the value would be unaddressable");
  }
  if (decodeEnvSet(new Uint8Array([0, 65])) !== null) fail("an env pair with an empty name decoded");
  if (decodeEnvSet(new Uint8Array([65, 0, 66, 0, 67])) !== null) {
    fail("an env pair with a second NUL decoded: a value carrying one cannot survive the next hop");
  }

  /* THE NAME RULE, both ways round. A validator that accepted everything would pass a test that
   * only fed it legal names, so each refusal is asserted separately and the legal cases with it. */
  for (const ok of ["A", "PATH", "x".repeat(ENV_NAME_MAX)]) {
    if (envNameReason(ok) !== "") fail(`envNameReason refused the legal name ${ok}`);
  }
  for (const bad of ["", "x".repeat(ENV_NAME_MAX + 1), "A=B", "A\0B"]) {
    if (envNameReason(bad) === "") fail(`envNameReason accepted ${JSON.stringify(bad)}`);
  }
  if (envNameReason(7) === "") fail("envNameReason accepted a number");

  /* A RATCHET, NOT A SECOND COPY OF THE COUNT. Syscall numbers are append-only (see INTS), so NSYS
   * may only grow; a run where it shrank means a published number is about to be reused for a
   * different call (`scripts/check_floors.json`'s discipline). */
  if (NSYS < 65) fail(`NSYS is ${NSYS}, below the 65 calls already published: a number was reused`);
  if (ERRNO_NAMES.length !== 77) fail(`errno table has ${ERRNO_NAMES.length} rows, not 77`);
  if (new Set(ERRNO_NAMES).size !== 77) fail("errno names are not unique");
  if (ERRNO_NAMES.some((n) => !n)) fail("errno table has a hole");
  if (E.ESUCCESS !== 0 || E.ENOTCAPABLE !== 76) fail("errno table endpoints moved");
  if (E.EHOSTGONE !== 100) fail("EHOSTGONE is not 100");

  if (ELIMIT_ERRNO !== E.ENOBUFS) fail("ELIMIT_ERRNO is not ENOBUFS");
  if (TEARDOWN_ERRNO !== E.ECONNABORTED) fail("TEARDOWN_ERRNO is not ECONNABORTED");
  if (ERRNO_NAMES[ELIMIT_ERRNO] !== "ENOBUFS") {
    fail(`errno ${ELIMIT_ERRNO} is ${ERRNO_NAMES[ELIMIT_ERRNO]}, not ENOBUFS`);
  }
  if (ERRNO_NAMES[TEARDOWN_ERRNO] !== "ECONNABORTED") {
    fail(`errno ${TEARDOWN_ERRNO} is ${ERRNO_NAMES[TEARDOWN_ERRNO]}, not ECONNABORTED`);
  }
  for (const [name, value] of Object.entries({
    EAGAIN, EBADF, EINTR, EINVAL, EIO, ENOSYS, ENOTSUP, EPERM, ESRCH, EPIPE,
  })) {
    if (ERRNO_NAMES[value] !== name) fail(`${name} does not index back to itself`);
  }
  // KNOWN-ANSWER VECTORS for the shared hash, from http://www.isthe.com/chongo/tech/comp/fnv/.
  if (fnv1aString("") !== 0x811c9dc5) fail(`FNV-1a("") is ${fnv1aString("")}, not the offset basis`);
  if (fnv1aString("a") !== 0xe40c292c) fail(`FNV-1a("a") is ${fnv1aString("a")}, not 0xe40c292c`);
  if (fnv1aString("foobar") !== 0xbf9cf968) {
    fail(`FNV-1a("foobar") is ${fnv1aString("foobar")}, not 0xbf9cf968`);
  }
  const bytes = new Uint8Array([0x66, 0x6f, 0x6f, 0x62, 0x61, 0x72]);
  if (fnv1a(bytes, 0, 6) !== 0xbf9cf968) fail("fnv1a over bytes disagrees with fnv1aString");
  if (fnv1a(bytes, 3, 3, fnv1a(bytes, 0, 3)) !== 0xbf9cf968) fail("fnv1a does not chain by seed");

  // The Filestat record must fit its published size with no field overlapping another, and must
  // round-trip: a mode bit lost in the codec is one the 10k-file proof cannot observe, and the
  // proof would pass by comparing two copies of the same mistake.
  const fields = [
    [FST_DEV, 8], [FST_INO, 8], [FST_MODE, 4], [FST_NLINK, 4], [FST_UID, 4], [FST_GID, 4],
    [FST_SIZE, 8], [FST_ATIM, 8], [FST_MTIM, 8], [FST_CTIM, 8],
  ];
  let covered = 0;
  for (const [at, width] of fields) {
    if (at % width !== 0) fail(`Filestat field at ${at} is not ${width}-byte aligned`);
    if (at + width > FILESTAT_BYTES) fail(`Filestat field at ${at} runs past the record`);
    covered += width;
  }
  if (covered !== FILESTAT_BYTES) fail(`Filestat fields cover ${covered} of ${FILESTAT_BYTES} B`);
  const probe = new DataView(new ArrayBuffer(FILESTAT_BYTES));
  const want = {
    dev: 0n, ino: 0x1_0000_0003n, mode: S_IFREG | 0o754, nlink: 2, uid: 1000, gid: 1001,
    size: 0x1_0000_0007n, atimeNs: 1n, mtimeNs: 0x7fff_ffff_ffffn, ctimeNs: 3n,
  };
  encodeFilestat(probe, 0, want);
  const round = decodeFilestat(probe, 0);
  for (const key of Object.keys(want)) {
    if (round[key] !== want[key]) fail(`Filestat ${key} round-trips as ${round[key]}`);
  }
  if ((round.mode & S_IFMT) !== S_IFREG) fail("Filestat loses the S_IFMT type bits");
  if ((round.mode & 0o7777) !== 0o754) fail("Filestat loses the permission bits");
  if (new Set([S_IFREG, S_IFDIR, S_IFLNK]).size !== 3) fail("the S_IF* type bits are not distinct");
  for (const bit of [S_IFREG, S_IFDIR, S_IFLNK]) {
    if ((bit & S_IFMT) !== bit) fail("an S_IF* bit is outside S_IFMT");
  }
  if ((O_RDONLY & O_ACCMODE) !== 0 || (O_WRONLY & O_ACCMODE) !== O_WRONLY
      || (O_RDWR & O_ACCMODE) !== O_RDWR) {
    fail("O_ACCMODE does not mask the three access modes");
  }
  if (new Set([SEEK_SET, SEEK_CUR, SEEK_END]).size !== 3) fail("the seek whences are not distinct");
  // Constraint 48 is a comparison, not a number: the budget must exceed constraint 55's measured
  // ~2.0 s terminate abort grace, or a normal reload comes up read-only at random.
  if (BOOT_LOCK_BUDGET_MS <= 2051) {
    fail(`the boot-lock budget ${BOOT_LOCK_BUDGET_MS} ms does not exceed the 2,051 ms worst `
      + "terminate abort grace measured in constraint 55");
  }
  if (BOOT_LOCK_FIRST_MS <= 0 || BOOT_LOCK_FIRST_MS >= BOOT_LOCK_BUDGET_MS) {
    fail("the boot-lock backoff must start inside its budget");
  }
  if (DIRENT_HEADER % 4 !== 0) fail("a dirent header that is not 4-byte aligned unaligns its u64");

  // statfs, pinned to LITERAL byte positions and to a known-answer vector.
  if (SFS_BLOCKS !== 0 || SFS_BFREE !== 8 || SFS_FILES !== 16 || SFS_FFREE !== 24
      || SFS_BSIZE !== 32 || SFS_NAMEMAX !== 36 || STATFS_BYTES !== 40) {
    fail("a statfs offset moved away from the layout docs/ABI.md publishes");
  }
  {
    const buf = new DataView(new ArrayBuffer(STATFS_BYTES));
    encodeStatfs(buf, 0, { blocks: 1n, bfree: 2n, files: 3n, ffree: 4n, bsize: 5, namemax: 6 });
    const bytes = new Uint8Array(buf.buffer);
    // One distinct value per field, each little-endian at its own offset: byte 0 is blocks, byte 8
    // is bfree, and so on. Any pair swapped moves a 1..6 to the wrong index and this fires.
    const wantAt = [[0, 1], [8, 2], [16, 3], [24, 4], [32, 5], [36, 6]];
    for (const [at, v] of wantAt) {
      if (bytes[at] !== v) fail(`statfs byte ${at} is ${bytes[at]}, not the ${v} its field holds`);
    }
    const got = decodeStatfs(buf, 0);
    if (String(got.blocks) !== "1" || String(got.ffree) !== "4" || got.namemax !== 6) {
      fail("statfs does not read back what it wrote");
    }
  }

  // The dirent offsets and the padding are one declaration each, because the kernel writes a
  // record and a process walks forward by the same arithmetic. A name whose length is not a
  // multiple of 4 is the only input that catches a wrong pad.
  if (DE_INO !== 0 || DE_TYPE !== 8 || DE_NLEN !== 9) fail("dirent offsets moved under their u64");
  if (direntSize(0) !== DIRENT_HEADER) fail("an empty name must occupy exactly the header");
  for (const [nlen, want] of [[1, 16], [3, 16], [4, 16], [5, 20], [8, 20]]) {
    if (direntSize(nlen) !== want) {
      fail(`direntSize(${nlen}) is ${direntSize(nlen)}, not the 4-byte-padded ${want}`);
    }
  }

  // The spawn codec round-trips, and REFUSES rather than throws. The refusal half is the
  // load-bearing one: this decodes process-controlled bytes in the kernel, and a throw there is a
  // process faulting the kernel.
  const spawnWant = {
    path: "/usr/bin/sh",
    argv: ["sh", "-c", "yes | head -1"],
    actions: [{ op: SPAWN_DUP2, a: 3, b: 1 }, { op: SPAWN_CLOSE, a: 3, b: 0 }],
  };
  const spawnRound = decodeSpawnRequest(encodeSpawnRequest(spawnWant));
  if (!spawnRound) fail("a well-formed spawn request did not decode");
  if (spawnRound.path !== spawnWant.path) fail("spawn path did not round-trip");
  if (spawnRound.argv.join("\u0000") !== spawnWant.argv.join("\u0000")) {
    fail("spawn argv did not round-trip");
  }
  if (spawnRound.actions.length !== 2 || spawnRound.actions[0].a !== 3
      || spawnRound.actions[0].b !== 1 || spawnRound.actions[1].op !== SPAWN_CLOSE) {
    fail("spawn file actions did not round-trip");
  }
  if (decodeSpawnRequest(new Uint8Array(0)) !== null) fail("an empty spawn request decoded");
  if (decodeSpawnRequest(new Uint8Array(3)) !== null) fail("a 3-byte spawn request decoded");
  const liar = new Uint8Array(8);
  new DataView(liar.buffer).setUint32(0, 999, true);
  if (decodeSpawnRequest(liar) !== null) fail("a spawn request with an over-long path decoded");
  const noPath = new Uint8Array(12);
  if (decodeSpawnRequest(noPath) !== null) fail("a spawn request with no path decoded");
  const badOp = encodeSpawnRequest({ path: "/x", argv: [], actions: [{ op: 99, a: 0, b: 0 }] });
  if (decodeSpawnRequest(badOp) !== null) fail("a spawn request with an unknown action decoded");
  const badFd = encodeSpawnRequest({ path: "/x", argv: [], actions: [{ op: SPAWN_DUP2, a: -1, b: 1 }] });
  if (decodeSpawnRequest(badFd) !== null) fail("a spawn request with a negative fd decoded");
  // The ceiling at both ends: an unbounded target fd grows a child's fd array to a billion entries
  // that the kernel then sweeps twice.
  const hugeTo = encodeSpawnRequest({
    path: "/x", argv: [], actions: [{ op: SPAWN_DUP2, a: 1, b: 1 << 30 }],
  });
  if (decodeSpawnRequest(hugeTo) !== null) fail("a spawn action past OPEN_MAX decoded");
  const hugeFrom = encodeSpawnRequest({
    path: "/x", argv: [], actions: [{ op: SPAWN_CLOSE, a: OPEN_MAX, b: 0 }],
  });
  if (decodeSpawnRequest(hugeFrom) !== null) fail("a spawn close at OPEN_MAX decoded");
  // The termios record must fit its published size with no field overlapping another, and must
  // round-trip EVERY byte — including the three reserved flag words and the unused cc slots,
  // because `tty_set` preserving them is what stops an old caller clearing a new flag.
  if (TRM_CC + TRM_NCCS > TERMIOS_BYTES) fail("the termios cc array runs past the record");
  if (new Set([TRM_IFLAG, TRM_OFLAG, TRM_CFLAG, TRM_LFLAG]).size !== 4) {
    fail("two termios flag words share an offset");
  }
  if (TRM_LFLAG + 4 > TRM_CC) fail("the lflag word overlaps the cc array");
  const tprobe = new DataView(new ArrayBuffer(TERMIOS_BYTES));
  const twant = defaultTermios();
  twant.iflag = 0xdeadbeef; twant.oflag = 0x12345678; twant.cflag = 0xfeedface;
  twant.cc[19] = 0xab;
  encodeTermios(tprobe, 0, twant);
  const tround = decodeTermios(tprobe, 0);
  for (const key of ["iflag", "oflag", "cflag", "lflag"]) {
    if (tround[key] !== twant[key] >>> 0) fail(`termios ${key} round-trips as ${tround[key]}`);
  }
  for (let i = 0; i < TRM_NCCS; i += 1) {
    if (tround.cc[i] !== twant.cc[i]) fail(`termios cc[${i}] round-trips as ${tround.cc[i]}`);
  }
  const tdef = defaultTermios();
  if (!(tdef.lflag & ISIG) || !(tdef.lflag & ICANON) || !(tdef.lflag & ECHO)) {
    fail("a fresh pty must come up canonical, echoing and signal-generating");
  }
  if (tdef.cc[VINTR] !== 3) fail("VINTR must default to ^C");
  if (new Set([VINTR, VQUIT, VERASE, VKILL, VEOF, VTIME, VMIN, VSUSP]).size !== 8) {
    fail("two cc indices collide");
  }
  if (new Set([ISIG, ICANON, ECHO]).size !== 3) fail("two lflag bits collide");
  if ((ISIG & ICANON) || (ISIG & ECHO) || (ICANON & ECHO)) fail("the lflag bits are not disjoint");

  const wprobe = new DataView(new ArrayBuffer(WINSIZE_BYTES));
  encodeWinsize(wprobe, 0, { rows: 24, cols: 80, xpixel: 640, ypixel: 480 });
  const wround = decodeWinsize(wprobe, 0);
  if (wround.rows !== 24 || wround.cols !== 80 || wround.xpixel !== 640 || wround.ypixel !== 480) {
    fail(`winsize round-trips as ${JSON.stringify(wround)}`);
  }
  if (WS_YPIXEL + 2 !== WINSIZE_BYTES) fail("winsize fields do not fill the record");

  // The window event record. The offsets are asserted CONTIGUOUS and FILLING, because a gap would
  // be read as part of the next field by the side that computed its own offsets.
  if (WEV_TYPE + 2 !== WEV_MODS || WEV_MODS + 2 !== WEV_A
    || WEV_A + 4 !== WEV_B || WEV_B + 4 !== WEV_C) {
    fail("the window event fields are not contiguous");
  }
  if (WEV_C + 4 !== WEV_BYTES) fail(`a window event is not ${WEV_BYTES} bytes`);
  const eprobe = new DataView(new ArrayBuffer(WEV_BYTES));
  const packed = packKeyBytes(new TextEncoder().encode("é"));   // 2 UTF-8 bytes, so n > 1 is tested
  encodeWinEvent(eprobe, 0, { type: WEV_KEY, mods: WMOD_CTRL, ...packed, c: 0 });
  const eround = decodeWinEvent(eprobe, 0);
  if (eround.type !== WEV_KEY || eround.mods !== WMOD_CTRL || eround.a !== 2) {
    fail(`a key event round-trips as ${JSON.stringify(eround)}`);
  }
  // A POINTER COORDINATE SURVIVES A ROUND TRIP THROUGH THE u32 FIELDS, which it does not without
  // `pointerAt`: -7 reads back as 4,294,967,289 (constraint 225).
  const pprobe = new DataView(new ArrayBuffer(WEV_BYTES));
  encodeWinEvent(pprobe, 0, { type: WEV_POINTER, mods: WPTR_MOVE, a: -7, b: 3, c: 1 });
  const pround = decodeWinEvent(pprobe, 0);
  if (pround.a === -7) fail("the event record's `a` is signed; pointerAt would be pointless");
  const at = pointerAt(pround);
  if (at.x !== -7 || at.y !== 3 || at.buttons !== 1) {
    fail(`pointerAt gave ${JSON.stringify(at)}`);
  }
  /* A DISMISSAL SURVIVES THE u32 FIELD, which it does not without `itemAt`: the kernel writes
   * index -1 and the record reads back as 4,294,967,295, which every `index < rows.length` test
   * passes. The raw read is asserted to BE the wrong number first, so this clause cannot pass by
   * the field having quietly become signed — that would make `itemAt` dead code tested green. */
  const iprobe = new DataView(new ArrayBuffer(WEV_BYTES));
  encodeWinEvent(iprobe, 0, { type: WEV_ITEM, mods: 0, a: -1, b: 0, c: WITEM_CONTEXT });
  const iround = decodeWinEvent(iprobe, 0);
  if (iround.a !== 4294967295) fail(`a dismissal's \`a\` reads back as ${iround.a}, not u32 -1`);
  const dismissal = itemAt(iround);
  if (dismissal.index !== -1) fail(`itemAt gave index ${dismissal.index} for a dismissal`);
  if (dismissal.index >= 0) fail("a dismissal is not negative: `index < 0` would miss it");
  if (dismissal.where !== WITEM_CONTEXT) fail(`itemAt gave where ${dismissal.where}`);
  // AND A REAL ACTIVATION IS UNTOUCHED BY THE SIGN RESTORE: row 0 is the one an `| 0` could not
  // distinguish from a dismissal if the sentinel were 0 instead of -1.
  encodeWinEvent(iprobe, 0, { type: WEV_ITEM, mods: 0, a: 0, b: WITEM_DISABLED, c: WITEM_MENU });
  const act = itemAt(decodeWinEvent(iprobe, 0));
  if (act.index !== 0 || act.where !== WITEM_MENU) {
    fail(`itemAt gave ${JSON.stringify(act)} for row 0 of a start-menu list`);
  }

  const kb = keyBytesOf(eround);
  if (new TextDecoder().decode(kb) !== "é") fail(`the inline key bytes decode as ${kb}`);
  // The two guards that make a corrupt record refuse rather than clamp.
  if (keyBytesOf({ ...eround, a: 7 }).length !== 0) fail("a 7-byte key length was accepted");
  if (keyBytesOf({ ...eround, type: WEV_RESIZE }).length !== 0) {
    fail("a resize event yielded key bytes");
  }

  /* THE KEYSYM TABLE, and the one property that makes `a == 0` safe to discriminate on: bytes
   * and keysyms are DISJOINT and EXHAUSTIVE over a `WEV_KEY`. Asserted both ways round, because a
   * record that answered to both would make every reader's `if` order matter. */
  const keysyms = Object.keys(INTS)
    .filter((k) => k.startsWith("WKEY_") && k !== "WKEY_MAX")
    .map((k) => [k, INTS[k]]);
  if (keysyms.length !== 23) fail(`the keysym table has ${keysyms.length} rows, expected 23`);
  const symVals = keysyms.map(([, v]) => v);
  if (new Set(symVals).size !== symVals.length) fail("two keysyms collide");
  if (symVals.includes(0)) fail("0 is a keysym: a zeroed record would decode as one");
  if (Math.max(...symVals) !== WKEY_MAX) fail("WKEY_MAX is not the largest keysym");
  // DENSE, so a reader may switch on it and a table may be indexed by it.
  for (let i = 1; i <= WKEY_MAX; i += 1) {
    if (!symVals.includes(i)) fail(`the keysym table has a hole at ${i}`);
  }
  const kprobe = new DataView(new ArrayBuffer(WEV_BYTES));
  for (const [name, sym] of keysyms) {
    encodeWinEvent(kprobe, 0, { type: WEV_KEY, mods: WMOD_CTRL, a: 0, b: 0, c: sym });
    const ev = decodeWinEvent(kprobe, 0);
    if (keysymOf(ev) !== sym) fail(`keysymOf lost ${name}`);
    if (keyBytesOf(ev).length !== 0) fail(`${name} also yielded key bytes`);
  }
  // A key that IS bytes is NOT a keysym, which is the other half of the discriminator.
  const bprobe = new DataView(new ArrayBuffer(WEV_BYTES));
  const keyPacked = packKeyBytes(new TextEncoder().encode("a"));
  encodeWinEvent(bprobe, 0, { type: WEV_KEY, mods: 0, ...keyPacked, c: WKEY_DOWN });
  const bev = decodeWinEvent(bprobe, 0);
  if (keysymOf(bev) !== 0) fail("a key carrying bytes was also read as a keysym");
  if (keyBytesOf(bev).length !== 1) fail("a key carrying bytes lost them");
  // AND A SYM THIS BUILD CANNOT NAME READS AS 0, rather than as a number a program would act on.
  encodeWinEvent(kprobe, 0, { type: WEV_KEY, mods: 0, a: 0, b: 0, c: WKEY_MAX + 1 });
  if (keysymOf(decodeWinEvent(kprobe, 0)) !== 0) fail("an out-of-range keysym was accepted");
  if (keysymOf({ type: WEV_POINTER, a: 0, b: 0, c: WKEY_UP }) !== 0) {
    fail("a pointer event yielded a keysym");
  }
  // The CLIENT event, BOTH WAYS and at THREE ratios. dpr 1 and dpr 2 are the two the reference
  // machines render at (Firefox at 1, Chrome at 2, constraint 264) and 1.5 is the fractional case
  // a zoomed Chrome produces.
  const cprobe = new DataView(new ArrayBuffer(WEV_BYTES));
  for (const [w, h, dpr] of [[640, 440, 1], [1280, 880, 2], [852, 586, 1.5], [1, 1, 1]]) {
    encodeWinEvent(cprobe, 0, { type: WEV_CLIENT, a: w, b: h, c: dprFixed(dpr) });
    const box = clientBoxAt(decodeWinEvent(cprobe, 0));
    if (box.w !== w || box.h !== h || box.dpr !== dpr) {
      fail(`a ${w}x${h} client box at dpr ${dpr} round-trips as ${JSON.stringify(box)}`);
    }
  }
  if (decodeWinEvent(cprobe, 0).c === 1) fail("`c` is the ratio itself; clientBoxAt is pointless");
  // KNOWN-ANSWER VECTORS, which a round trip cannot replace: the scale cancels, so encoder and
  // decoder agree at ANY factor and a 15.17 field would round-trip every ratio above exactly.
  // These pin the encoding docs/ABI.md publishes, so a page or a kernel written to the document
  // cannot be silently re-scaled under it.
  if (dprFixed(1) !== 65536 || dprFixed(2) !== 131072 || dprFixed(1.5) !== 98304) {
    fail(`the 16.16 scale moved: dpr 1 encodes as ${dprFixed(1)}`);
  }
  // A RATIO THAT IS NOT DYADIC, where the encoding is lossy and the claim is a BOUND. 1.1 is a
  // Chrome at 110 % zoom on a dpr-1 display, and `1.1 * 65536` is 72089.6 — so an equality clause
  // here would assert something false, and half a unit is what rounding can cost.
  const QUANTUM = 1 / DPR_FIXED_ONE;
  for (const dpr of [1.1, 1.2, 1 / 3, 3.1415926]) {
    const back = clientBoxAt({ a: 0, b: 0, c: dprFixed(dpr) }).dpr;
    if (Math.abs(back - dpr) > QUANTUM / 2) {
      fail(`dpr ${dpr} survives its own inverse as ${back}`);
    }
    // Each input above is NON-DYADIC, so an exact round trip means the arithmetic is not the 16.16
    // one claimed and the bound clause is passing vacuously.
    if (back === dpr) fail(`dpr ${dpr} round-trips exactly; the scale is not 1/${DPR_FIXED_ONE}`);
  }
  // THE REFUSALS. A wrapped ratio is a half-size picture with no error anywhere, so the encoder
  // must not produce one: 65537 is representable as a double and not in 16.16.
  for (const bad of [0, -1, 65537, NaN, Infinity]) {
    let threw = false;
    try { dprFixed(bad); } catch { threw = true; }
    if (!threw) fail(`dprFixed accepted ${bad}`);
  }
  const evTypes = [WEV_KEY, WEV_RESIZE, WEV_CLOSE, WEV_FOCUS, WEV_DESTROYED, WEV_POINTER,
    WEV_DRAG_ENTER, WEV_DRAG_LEAVE, WEV_DROP, WEV_DRAG_DONE, WEV_STATE, WEV_ITEM, WEV_CLIENT,
    WEV_WHEEL];
  if (new Set(evTypes).size !== evTypes.length) fail("two window event types collide");
  if (evTypes.includes(0)) fail("0 is a window event type: a zeroed buffer would decode as one");
  if (Math.max(...evTypes) !== WEV_MAX) fail("WEV_MAX is not the largest event type");
  // THE LIST ITSELF IS CHECKED AGAINST INTS, for the reason the signal table is checked both ways
  // below: the hazard is an event type added to INTS and not to this list.
  const NOT_EV_TYPES = new Set(["WEV_BYTES", "WEV_TYPE", "WEV_MODS", "WEV_A", "WEV_B", "WEV_C",
    "WEV_MAX"]);
  for (const key of Object.keys(INTS)) {
    if (!key.startsWith("WEV_") || NOT_EV_TYPES.has(key)) continue;
    if (!evTypes.includes(INTS[key])) fail(`${key} is an event type the collision list omits`);
  }
  // THE RING AND THE MODELLED COMPLEMENT PARTITION THE BORDER BOX, which checks `blurRingArea`
  // from both ends: an error in the cap, the sides or the bottom term breaks the sum. All CSS px.
  //
  // WIDTH >= 2*WIN_INSET IS A PRECONDITION AND NOT A CHOICE OF INPUTS. The `sides` term does not
  // depend on width, so for w < 2*WIN_INSET the ring is non-zero where the complement has already
  // clamped to zero and the sum exceeds the box — w=0,h=100 gives 852 against 0. That is not a
  // defect in the governor: `clampBox` floors a width at MIN_W = 220 (src/wm/window.mjs:40, :109).
  for (const [w, h] of [[12, 0], [12, WIN_CAP_H], [12, 35], [12, 120], [220, 120],
    [440, 138], [640, 440], [900, 138], [1280, 800], [2560, 1440], [13, 31], [220, 29]]) {
    const complement = Math.max(0, w - 2 * WIN_INSET) * Math.max(0, h - WIN_CAP_H - WIN_INSET);
    if (blurRingArea(w, h) + complement !== blurBoxArea(w, h)) {
      fail(`the ring and its complement do not partition ${w}x${h}`);
    }
  }
  // The display-list op: contiguous, filling, and its colour slot unsigned on the way back.
  if (DL_OP + 2 !== DL_FLAGS || DL_FLAGS + 2 !== DL_A0 || DL_A0 + 4 !== DL_A1
    || DL_A1 + 4 !== DL_A2 || DL_A2 + 4 !== DL_A3 || DL_A3 + 4 !== DL_A4
    || DL_A4 + 4 !== DL_A5) {
    fail("the display-list op fields are not contiguous");
  }
  if (DL_A5 + 4 !== DL_RESERVED) fail("the display-list op's reserved word is misplaced");
  if (DL_RESERVED + 4 !== DLOP_BYTES) fail(`a display-list op is not ${DLOP_BYTES} bytes`);
  const dprobe = new DataView(new ArrayBuffer(DLOP_BYTES));
  // 0x4a9bd8ff is the project's own blue at full alpha, and it is NEGATIVE as an i32 — which is
  // the mistake this assertion exists for.
  encodeDrawOp(dprobe, 0, { op: DL_LINE, a0: -5, a1: 2, a2: 300, a3: 4, a4: 0x4a9bd8ff, a5: 3 });
  const dround = decodeDrawOp(dprobe, 0);
  if (dround.op !== DL_LINE || dround.a0 !== -5 || dround.a2 !== 300 || dround.a5 !== 3) {
    fail(`a draw op round-trips as ${JSON.stringify(dround)}`);
  }
  if (dround.a4 !== 0x4a9bd8ff) fail(`the colour slot read back as ${dround.a4}`);
  if (dprobe.getUint32(DL_RESERVED, true) !== 0) fail("the reserved word was not written zero");
  if (cssColor(dround.a4) !== "rgba(74,155,216,1)") fail(`cssColor gave ${cssColor(dround.a4)}`);
  if (cssColor(0x00000000) !== "rgba(0,0,0,0)") fail("a transparent colour did not round-trip");
  if (pixelColor(dround.a4) !== "rgba(74,155,216,255)") {
    fail(`pixelColor gave ${pixelColor(dround.a4)}`);
  }
  if (pixelColor(0x0b0d11ff) === cssColor(0x0b0d11ff)) {
    fail("pixelColor and cssColor agree, so one of them is wrong about alpha");
  }
  const dlOps = [DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_LINE, DL_TEXT, DL_TEXT_DATA,
    DL_CLIP, DL_BLIT];
  if (new Set(dlOps).size !== dlOps.length) fail("two display-list ops collide");
  if (dlOps.includes(0)) fail("0 is a display-list op: a zeroed buffer would decode as one");
  if (Math.max(...dlOps) !== DL_MAX) fail("DL_MAX is not the largest op");
  if (DL_MAX_OPS < 1024) fail(`a batch holds only ${DL_MAX_OPS} ops`);
  const dlt = [DLT_BOLD, DLT_MONO, DLT_RIGHT, DLT_CENTER, DLT_ELLIPSIS];
  if (new Set(dlt).size !== dlt.length) fail("two text flags collide");
  for (const b of dlt) {
    if (b === 0 || (b & (b - 1)) !== 0) fail(`text flag ${b} is not a single bit`);
  }
  if ((0 & DLC_RESET) !== 0) fail("a zeroed flags word reads as a clip reset");
  if (DLC_RESET === 0 || (DLC_RESET & (DLC_RESET - 1)) !== 0) {
    fail(`DLC_RESET is ${DLC_RESET}, which is not a single bit`);
  }

  /* THE WHEEL RECORD, BOTH WAYS. `packWheelPoint` is declared the inverse of `wheelAt`'s x/y, so
   * the round trip is asserted and not trusted — the NEGATIVE deltas are the point: a scroll up
   * is negative, and an unsigned read turns -40 into 4,294,967,256 (constraint 225). */
  const wheelProbe = new DataView(new ArrayBuffer(WEV_BYTES));
  for (const [dx, dy, x, y] of [[0, 120, 10, 20], [0, -120, 0, 0], [-40, 40, 65535, 1],
    [7, -3, 1, 65535], [0, 0, 437, 219]]) {
    encodeWinEvent(wheelProbe, 0, {
      type: WEV_WHEEL, mods: WWHEEL_COALESCED, a: dx, b: dy, c: packWheelPoint(x, y),
    });
    const got = wheelAt(decodeWinEvent(wheelProbe, 0));
    if (got.dx !== dx || got.dy !== dy) {
      fail(`wheelAt gave deltas ${got.dx},${got.dy} for ${dx},${dy}`);
    }
    if (got.x !== x || got.y !== y) {
      fail(`wheelAt gave the point ${got.x},${got.y} for ${x},${y}`);
    }
  }
  // THE HALVES ARE NOT INTERCHANGEABLE, which a square probe cannot see.
  if (wheelAt({ a: 0, b: 0, c: packWheelPoint(1, 2) }).x !== 1) fail("packWheelPoint swapped x/y");
  // IT CLAMPS AND DOES NOT WRAP: 70000 & 0xffff is 4464, a point near the left edge of a surface
  // the gesture was aimed at the right of.
  if (wheelAt({ a: 0, b: 0, c: packWheelPoint(70000, -5) }).x !== 0xffff) {
    fail("packWheelPoint wrapped an out-of-range x instead of clamping it");
  }
  if (wheelAt({ a: 0, b: 0, c: packWheelPoint(70000, -5) }).y !== 0) {
    fail("packWheelPoint did not clamp a negative y to 0");
  }

  /* THE TEXT RUN, THROUGH THE RECORDS AND BACK. `textOfOps` is declared the inverse of
   * `encodeTextRun`, so the round trip is asserted here rather than trusted — including the two
   * cases the arithmetic gets wrong first: a run that exactly fills its last record, and a
   * multi-byte character, whose UTF-8 length is not its string length. */
  for (const sample of ["", "a", "hello.txt", "x".repeat(DL_TEXT_BYTES_PER_OP),
                        "x".repeat(DL_TEXT_BYTES_PER_OP + 1), "naïve — ünïcødé ✓",
                        "y".repeat(200)]) {
    const run = encodeTextRun(sample, { x: 3, y: 4, size: 11, rgba: 0x102030ff, flags: DLT_MONO });
    const bytes = new TextEncoder().encode(sample);
    if (run.length !== textOpCount(bytes.length)) {
      fail(`encodeTextRun made ${run.length} records for ${bytes.length} bytes, `
        + `textOpCount says ${textOpCount(bytes.length)}`);
    }
    // THROUGH THE WIRE AND NOT THE OBJECTS: the records are encoded and decoded the way a real
    // batch is, or this would assert over a structure that never crossed the boundary.
    const buf = new Uint8Array(run.length * DLOP_BYTES);
    const bdv = new DataView(buf.buffer);
    run.forEach((op, i) => encodeDrawOp(bdv, i * DLOP_BYTES, op));
    const back = decodeDrawOps(buf, buf.length);
    const got = textOfOps(back, 0);
    if (!got) fail(`textOfOps refused a run it encoded: ${JSON.stringify(sample)}`);
    else if (got.text !== sample) fail(`text round trip gave ${JSON.stringify(got.text)}`);
    else if (got.records !== run.length) fail(`textOfOps counted ${got.records} records`);
    if (back[0].a2 !== 11 || back[0].flags !== DLT_MONO) fail("a text header lost its own fields");
  }
  // A HEADER WITH ITS DATA MISSING IS REFUSED, which is what makes the kernel's refusal
  // (constraint 293) a statement about this codec and not a separate opinion.
  const lone = [{ op: DL_TEXT, flags: 0, a0: 0, a1: 0, a2: 10, a3: 9, a4: 0, a5: 0 }];
  if (textOfOps(lone, 0) !== null) fail("textOfOps accepted a header with no data records");
  const short = encodeTextRun("hello.txt", { x: 0, y: 0, size: 10, rgba: 0 }).slice(0, 1);
  if (textOfOps(short, 0) !== null) fail("textOfOps accepted a truncated run");
  // `maxWidth` RIDES a5, which `DLT_ELLIPSIS` is the licence to read. A run that asks for neither
  // must still write a5 zero, or an older renderer would clip at a width nobody set.
  {
    const ell = encodeTextRun("report.txt", {
      x: 0, y: 0, size: 12, rgba: 0, flags: DLT_ELLIPSIS, maxWidth: 140,
    });
    if (ell[0].a5 !== 140) fail(`a maxWidth of 140 reached a5 as ${ell[0].a5}`);
    if ((ell[0].flags & DLT_ELLIPSIS) === 0) fail("DLT_ELLIPSIS did not survive the header");
    if (encodeTextRun("x", { x: 0, y: 0, size: 12, rgba: 0 })[0].a5 !== 0) {
      fail("a run that named no maxWidth wrote something into a5");
    }
  }


  /* THE CURSOR ENUM IS DENSE FROM 0 AND ITS CSS NAMES ARE INDEXED BY IT. Dense from 0 for the
   * reason the modality and state axes are: it is read out of a `win_set` argument, so a gap
   * would make an unset argument mean something, and the quiet value must be the ordinary arrow.
   * The name table
   * is asserted to be exactly as long, because a value with no keyword renders as `undefined` in a
   * style property — which a browser ignores, so the cursor silently does not change. */
  const cursors = [WCUR_DEFAULT, WCUR_TEXT, WCUR_POINTER, WCUR_CROSSHAIR, WCUR_MOVE,
    WCUR_PROGRESS, WCUR_COL_RESIZE, WCUR_NOT_ALLOWED];
  if (new Set(cursors).size !== cursors.length) fail("two cursor ids collide");
  if (Math.min(...cursors) !== 0) fail("the cursor enum does not start at 0");
  if (Math.max(...cursors) !== WCUR_MAX) fail("WCUR_MAX is not the largest cursor id");
  if (cursors.length !== WCUR_MAX + 1) fail(`the cursor enum is not dense over 0..${WCUR_MAX}`);
  if (WCUR_DEFAULT !== 0) fail("the quiet cursor must be 0, so an unset window shows an arrow");
  if (WCUR_CSS.length !== WCUR_MAX + 1) {
    fail(`WCUR_CSS names ${WCUR_CSS.length} cursors for ${WCUR_MAX + 1} ids`);
  }
  if (new Set(WCUR_CSS).size !== WCUR_CSS.length) fail("two cursor ids share a CSS keyword");
  for (const name of WCUR_CSS) {
    if (typeof name !== "string" || name === "") fail("a cursor id has no CSS keyword");
  }

  if (TEXT_SIZES.length === 0) fail("no text size has an advance row");
  for (let i = 1; i < TEXT_SIZES.length; i += 1) {
    if (TEXT_SIZES[i] <= TEXT_SIZES[i - 1]) fail("TEXT_SIZES is not strictly ascending");
  }
  for (const s of TEXT_SIZES) {
    if (!Number.isInteger(s) || s < 1) fail(`${s} is not a size the renderer can be asked for`);
  }
  if (!TEXT_SIZES.includes(Math.round(11 * 1.5))) {
    fail(`TEXT_SIZES omits Math.round(11 * 1.5) = ${Math.round(11 * 1.5)}, so it was derived with `
      + "half-to-even rounding and a size two programs draw at has no row");
  }
  if (ADV_CP_COUNT !== 95) fail(`the advance table prices ${ADV_CP_COUNT} code points, not 95`);
  if (ADV_FAMILIES.length !== 4 || new Set(ADV_FAMILIES).size !== 4) {
    fail(`the family keys are ${ADV_FAMILIES.join(",")}`);
  }
  if (advanceKey(DLT_MONO | DLT_BOLD) !== "mono-bold" || advanceKey(0) !== "ui") {
    fail(`advanceKey gave ${advanceKey(DLT_MONO | DLT_BOLD)} and ${advanceKey(0)}`);
  }
  // THE ALIGNMENT FLAGS MUST NOT SELECT A FACE: a right-aligned column and a left-aligned one are
  // the same typeface, and a key that varied with them would need four more rows per size.
  if (advanceKey(DLT_RIGHT | DLT_CENTER | DLT_ELLIPSIS) !== "ui") {
    fail("an alignment flag changes which advance row is read");
  }

  /* THE DEVICE'S FORMAT, BOTH WAYS. `decodeAdvances` is the declared inverse of `encodeAdvances`,
   * and it is also the gate a program's layout rests on — so the round trip is asserted over a
   * fixture whose values are all distinct, and every refusal is asserted separately. A single "it
   * refused" passes for a decoder that refused the whole file for the wrong reason. */
  {
    const fixture = { measured: "selfTest fixture", families: { ui: UI_FAMILY, mono: MONO_FAMILY },
      adv: {} };
    let seed = 0;
    for (const key of ADV_FAMILIES) {
      fixture.adv[key] = {};
      for (const size of TEXT_SIZES) {
        // DISTINCT PER ROW AND PER COLUMN, so a decoder that transposed the table, dropped a row
        // or reused one would read back a different number rather than a plausible one.
        fixture.adv[key][size] = Array.from({ length: ADV_CP_COUNT }, () => {
          seed += 1;
          return 1 + (seed % 977) / 16;
        });
      }
    }
    const text = encodeAdvances(fixture);
    const round = decodeAdvances(text);
    if (!round) fail("decodeAdvances refused a table encodeAdvances produced");
    else {
      if (round.unit !== ADV_UNIT) fail(`the table's unit decoded as ${round.unit}`);
      if (round.measured !== "selfTest fixture") fail("the provenance line did not survive");
      if (round.families.ui !== UI_FAMILY || round.families.mono !== MONO_FAMILY) {
        fail("the measured family stacks did not survive the round trip");
      }
      if (round.sizes.join(",") !== TEXT_SIZES.join(",")) {
        fail(`the table published sizes ${round.sizes.join(",")}`);
      }
      for (const key of ADV_FAMILIES) {
        for (const size of TEXT_SIZES) {
          const was = fixture.adv[key][size];
          const now = round.adv[key][size];
          if (!now || now.length !== was.length || now.some((v, i) => v !== was[i])) {
            fail(`${key} at ${size} did not round-trip through the device's text`);
          }
        }
      }
      // THE SUM, AGAINST THE ROW IT CAME FROM. Arithmetic over the table and not over a constant:
      // an assertion that only checked a type would pass for a function returning a row's first
      // advance for every string.
      const row = round.adv.mono[TEXT_SIZES[0]];
      const want = row[0] + row["A".codePointAt(0) - ADV_CP_MIN] + row[0];
      const got = advanceWidth(round, " A ", { size: TEXT_SIZES[0], flags: DLT_MONO });
      if (Math.abs(got - want) > 1e-9) fail(`advanceWidth summed ${got}, the row says ${want}`);
      if (advanceWidth(round, "", { size: TEXT_SIZES[0], flags: 0 }) !== 0) {
        fail("an empty run is not zero wide");
      }
      // IT READS THE ROW THE FLAGS NAME. The fixture's variants differ, so a function that ignored
      // `flags` would return the ui width for a mono run.
      if (advanceWidth(round, "A", { size: TEXT_SIZES[0], flags: DLT_MONO })
        === advanceWidth(round, "A", { size: TEXT_SIZES[0], flags: 0 })) {
        fail("advanceWidth read the same row for a mono run and a proportional one");
      }
      // A SIZE WITH NO ROW AND A CHARACTER WITH NO ADVANCE ARE BOTH null, which is what sends a
      // program to `DLT_ELLIPSIS` instead of to a wrong column width.
      const unpriced = Math.max(...TEXT_SIZES) + 1;
      if (advanceWidth(round, "A", { size: unpriced, flags: 0 }) !== null) {
        fail(`advanceWidth priced size ${unpriced}, which has no row`);
      }
      if (advanceWidth(round, "naïve", { size: TEXT_SIZES[0], flags: 0 }) !== null) {
        fail("advanceWidth priced a character outside the table");
      }
      if (advanceWidth(round, "\u{1f600}", { size: TEXT_SIZES[0], flags: 0 }) !== null) {
        fail("advanceWidth priced an astral character");
      }
    }
    // AND THE REFUSALS, each named. The first is the one that makes the device's size set and
    // `TEXT_SIZES` ONE FACT: the encoder cannot publish any other set, so the kernel fails at
    // module load rather than serving a table a program indexes by a size that is not there.
    const bent = { ...fixture, adv: { ...fixture.adv } };
    bent.adv.ui = { ...fixture.adv.ui };
    delete bent.adv.ui[TEXT_SIZES[0]];
    bent.adv.ui[Math.max(...TEXT_SIZES) + 1] = fixture.adv.ui[TEXT_SIZES[0]];
    let threw = "";
    try { encodeAdvances(bent); } catch (e) { threw = e.message; }
    if (!threw.includes("TEXT_SIZES declares")) {
      fail(`a table whose size set is not TEXT_SIZES encoded, or threw ${threw || "nothing"}`);
    }
    const shortRow = { ...fixture, adv: { ...fixture.adv } };
    shortRow.adv["mono-bold"] = { ...fixture.adv["mono-bold"] };
    shortRow.adv["mono-bold"][TEXT_SIZES[0]] = fixture.adv["mono-bold"][TEXT_SIZES[0]].slice(0, 4);
    threw = "";
    try { encodeAdvances(shortRow); } catch (e) { threw = e.message; }
    if (!threw.includes("advances, not")) fail("a row with four advances encoded");
    const zeroed = { ...fixture, adv: { ...fixture.adv } };
    zeroed.adv.ui = { ...fixture.adv.ui };
    zeroed.adv.ui[TEXT_SIZES[0]] = fixture.adv.ui[TEXT_SIZES[0]].slice();
    zeroed.adv.ui[TEXT_SIZES[0]][0] = 0;
    threw = "";
    try { encodeAdvances(zeroed); } catch (e) { threw = e.message; }
    if (!threw.includes("prices U+20")) fail("a zero advance for the space encoded");
    threw = "";
    try { encodeAdvances({ ...fixture, measured: "two\tfields" }); } catch (e) { threw = e.message; }
    if (!threw.includes("carries a tab")) fail("a provenance line with a tab in it encoded");
    threw = "";
    try {
      encodeAdvances({ ...fixture, families: { ui: "Comic Sans", mono: MONO_FAMILY } });
    } catch (e) { threw = e.message; }
    if (!threw.includes("family stack this ABI does not declare")) {
      fail("a table measured in an undeclared family stack encoded");
    }
    // The decoder's own refusals, over the real text. Each mutation breaks one thing.
    const lines = text.trimEnd().split("\n");
    const bendLine = (i, f) => {
      const copy = lines.slice();
      copy[i] = f(copy[i]);
      return `${copy.join("\n")}\n`;
    };
    if (decodeAdvances(bendLine(5, (l) => l.replace("\t10", "\t9"))) !== null) {
      fail("a table publishing a size set that is not TEXT_SIZES decoded");
    }
    if (decodeAdvances(bendLine(4, (l) => l.replace("\t32\t", "\t33\t"))) !== null) {
      fail("a table publishing a different code-point range decoded");
    }
    if (decodeAdvances(bendLine(0, () => "unit:\tcss px")) !== null) {
      fail("a table publishing a different unit decoded");
    }
    if (decodeAdvances(bendLine(7, (l) => l.split("\t").slice(0, 40).join("\t"))) !== null) {
      fail("a short advance row decoded");
    }
    /* AND A ROW WITH ONE ADVANCE TOO MANY, which is the only mutation the LENGTH test alone
     * catches: a short row is already refused by the per-value test above it, so a control that
     * deleted the length test moved nothing until this clause existed. A 96th advance means the
     * table prices a code point the ABI does not declare, and a reader indexing by
     * `cp - ADV_CP_MIN` would silently read the wrong column for none of them. */
    if (decodeAdvances(bendLine(7, (l) => `${l}\t9.5`)) !== null) {
      fail("an advance row with a 96th column decoded");
    }
    // FIELD 2 AND NOT THE FIRST MATCH: field 1 is the row's SIZE, and a mutation there is refused
    // for a different reason — a clause that moved it would pass for a decoder that never looks at
    // an advance at all.
    const bendAdvance = (value) => bendLine(7, (l) => {
      const f = l.split("\t");
      f[2] = value;
      return f.join("\t");
    });
    if (decodeAdvances(bendAdvance("-3")) !== null) fail("a negative advance decoded");
    if (decodeAdvances(bendAdvance("0")) !== null) fail("a zero advance decoded");
    if (decodeAdvances(bendAdvance("nope")) !== null) {
      fail("an advance that is not a number decoded");
    }
    if (decodeAdvances(bendAdvance("")) !== null) fail("an empty advance field decoded");
    if (decodeAdvances(`${lines.slice(0, lines.length - 1).join("\n")}\n`) !== null) {
      fail("a table missing a whole row decoded");
    }
    if (decodeAdvances(bendLine(7, (l) => l.replace(/^ui\t/, "serif\t"))) !== null) {
      fail("a row for a family the ABI does not declare decoded");
    }
    /* A ROW'S OWN SIZE, which is NOT covered by the `sizes:` header clause above — and a control
     * that removed the per-row test proved it: the header mutation was refused by the header
     * check, so the row check was asserting nothing. Both mutations below leave the row COUNT at
     * 44, which is what makes them reach the per-row tests at all. */
    const bendRowSize = (line, value) => bendLine(line, (l) => {
      const f = l.split("\t");
      f[1] = value;
      return f.join("\t");
    });
    if (decodeAdvances(bendRowSize(7, "9")) !== null) {
      fail("a row at a size TEXT_SIZES does not declare decoded");
    }
    if (decodeAdvances(bendRowSize(8, String(TEXT_SIZES[0]))) !== null) {
      fail("two rows for one family and size decoded, so one row was silently dropped");
    }
    if (decodeAdvances(`${lines.slice(1).join("\n")}\n`) !== null) {
      fail("a table with no unit header decoded");
    }
    if (decodeAdvances("") !== null || decodeAdvances(null) !== null) {
      fail("an empty table decoded");
    }
  }
  // `mods` IS ONE NAMESPACE, AND IT IS CHECKED AS ONE. Every event type shares this 16-bit word
  // and a reader that tests a bit does not first switch on `type`, so a pointer flag, a modifier
  // and a wheel flag may not overlap even though no single event carries all three.
  //
  // THE TABLE IS DERIVED FROM `INTS` BY PREFIX. `WITEM_*` is deliberately NOT a prefix here:
  // those are an item record's flags, a different word.
  const MODS_PREFIXES = ["WPTR_", "WMOD_", "WWHEEL_"];
  const modsBits = Object.keys(INTS)
    .filter((k) => MODS_PREFIXES.some((p) => k.startsWith(p)))
    .map((k) => [k, INTS[k]]);
  if (modsBits.length < 8) {
    fail(`the mods namespace lists only ${modsBits.length} bits; the prefixes have gone stale`);
  }
  for (const [name, b] of modsBits) {
    if (b === 0 || (b & (b - 1)) !== 0) fail(`${name} is ${b}, which is not a single bit`);
    if (b > 0xffff) fail(`${name} is ${b}, which does not fit the 16-bit mods word`);
  }
  for (let i = 0; i < modsBits.length; i += 1) {
    for (let j = i + 1; j < modsBits.length; j += 1) {
      if (modsBits[i][1] === modsBits[j][1]) {
        fail(`${modsBits[i][0]} and ${modsBits[j][0]} are the same bit in one mods namespace`);
      }
    }
  }
  /* AND EVERY ONE OF THEM IS ACTUALLY EXPORTED. A bit added to `INTS` and not to the destructuring
   * at the bottom of the table is `undefined` at every import site — the kernel ORs it in and
   * reads `NaN`, or a program tests `mods & undefined` and gets 0, with nothing thrown anywhere. */
  const MODS_EXPORTED = {
    WPTR_DOWN, WPTR_UP, WPTR_MOVE, WPTR_CLICK2, WPTR_CLICK3, WPTR_LEAVE,
    WMOD_SHIFT, WMOD_CTRL, WMOD_ALT, WMOD_META, WMOD_RELEASE,
    WWHEEL_PAGE, WWHEEL_COALESCED,
  };
  for (const [name, bit] of modsBits) {
    if (MODS_EXPORTED[name] !== bit) {
      fail(`${name} is in INTS but is not destructured for export, so it imports as undefined`);
    }
  }
  if (SURFACE_MAX_PX > SURFACE_BUDGET_PX) fail("one surface may exceed the whole budget");

  // The modality axes. DENSE AND DISTINCT, each from 0, because they are read out of the same
  // call's
  // arguments and a gap would make an unset argument mean something.
  const scopes = [WMODAL_NONE, WMODAL_WINDOW, WMODAL_APP, WMODAL_SYSTEM];
  const modes = [WMODE_MODELESS, WMODE_PASSIVE, WMODE_RENDER_ABOVE, WMODE_BLOCKING];
  for (const [name, set, max] of [["modal scope", scopes, WMODAL_MAX],
    ["window mode", modes, WMODE_MAX]]) {
    if (new Set(set).size !== set.length) fail(`two ${name} values collide`);
    if (Math.min(...set) !== 0) fail(`${name} does not start at 0`);
    if (Math.max(...set) !== max) fail(`${name}'s MAX is not its largest value`);
    if (set.length !== max + 1) fail(`${name} is not dense over 0..${max}`);
  }
  // THE TWO AXES ARE INDEPENDENT, and the selector numbering must not imply otherwise: NONE and
  // MODELESS are both 0, so a window nobody set up is modeless and affects nothing.
  if (WMODAL_NONE !== 0 || WMODE_MODELESS !== 0) {
    fail("the quiet value of each axis must be 0, so an unset window is ordinary");
  }
  const selectors = [WIN_SET_TITLE, WIN_SET_BOX, WIN_SET_MODAL, WIN_SET_STATE, WIN_SET_ROLE,
    WIN_SET_CURSOR];
  if (new Set(selectors).size !== selectors.length) fail("two win_set selectors collide");
  // 0 IS NOT A SELECTOR, so a `win_set` with an unset a1 is refused rather than meaning the first
  // case. `calls.mjs` answers -EINVAL for an unknown one, which is what makes that true.
  if (selectors.includes(0)) fail("0 is a win_set selector: an unset argument would select it");

  /* The SHOW STATE and ROLE. Dense from 0 and distinct, for the reason the modality axes are: they
   * are read out of the same call's arguments, so a gap would make an unset argument mean
   * something, and the quiet value must be 0 — a window nobody has minimized is normal. */
  const states = [WST_NORMAL, WST_MIN, WST_MAX, WST_SNAP_L, WST_SNAP_R];
  const roles = [WROLE_NORMAL, WROLE_DESKTOP, WROLE_DOCK, WROLE_SCREENSAVER];
  for (const [name, set, max] of [["show state", states, WST_LIMIT],
    ["window role", roles, WROLE_LIMIT]]) {
    if (new Set(set).size !== set.length) fail(`two ${name} values collide`);
    if (Math.min(...set) !== 0) fail(`${name} does not start at 0`);
    if (Math.max(...set) !== max) fail(`${name}'s LIMIT is not its largest value`);
    if (set.length !== max + 1) fail(`${name} is not dense over 0..${max}`);
  }
  if (WST_NORMAL !== 0 || WROLE_NORMAL !== 0) {
    fail("the quiet value of each M14 axis must be 0, so an unset window is an ordinary one");
  }

  /* `/proc/idle`'S CODEC, ASSERTED AS INVERSES AT MODULE LOAD, because the kernel writes it and a
   * program reads it and neither can see the other's half. A refusal is asserted too: a parser that
   * answered `{idleMs: 0}` for bytes it could not read would hold a desktop awake for ever and
   * nothing anywhere would say why — the screen simply never blanks. */
  for (const pair of [
    { idleMs: 0, inputs: 0, keys: 0 },
    { idleMs: 300000, inputs: 41, keys: 7 },
    /* `keys` BELOW `inputs` AND NOT EQUAL TO IT in the pair above, because the two counts are a
     * subset relation and a codec tested only where they agree would pass while writing one field
     * into both. The saver compares readings of `keys` alone, so a swap is a saver dismissed by a
     * mouse moved across a desk — the defect this field exists to remove, arriving inside it. */
    { idleMs: 1, inputs: 2, keys: 1 },
  ]) {
    const back = parseIdleText(formatIdleText(pair));
    if (back.why || back.idleMs !== pair.idleMs || back.inputs !== pair.inputs
        || back.keys !== pair.keys) {
      fail(`${IDLE_PATH}'s codec is not its own inverse at `
        + `${pair.idleMs}/${pair.inputs}/${pair.keys}: ${JSON.stringify(back)}`);
    }
  }
  for (const bad of ["", "idlems:\t5\n", "idlems:\t-1\ninputs:\t0\nkeys:\t0\n",
    "idlems:\tx\ninputs:\t0\nkeys:\t0\n", "idlems:\t5\ninputs:\t0\n"]) {
    if (!parseIdleText(bad).why) fail(`${IDLE_PATH}'s parser accepted ${JSON.stringify(bad)}`);
  }

  /* THE SAVER'S TIMINGS, THE SAME WAY AND WITH THE OPPOSITE POLARITY ASSERTED. The round trip is a
   * codec claim; the two clauses after it are the POLARITY claim, which is the one a reader meets —
   * an absent file leaves the stated defaults and says nothing, and a file with one bad line keeps
   * the other line. A parser that refused the whole file over one typo would answer a reader's
   * mistyped `wake-after` by silently restoring a ten-minute blank. */
  for (const rec of [
    SAVER_DEFAULTS,
    { sleepAfterS: SAVER_SLEEP_MIN_S, wakeAfterS: SAVER_WAKE_MIN_S },
    { sleepAfterS: SAVER_SLEEP_MAX_S, wakeAfterS: SAVER_WAKE_MAX_S },
  ]) {
    const text = formatSaverText(rec);
    if (text === null) fail(`${SAVER_LEAF}'s formatter refused ${JSON.stringify(rec)}`);
    const back = parseSaverText(text);
    if (back.why || !back.fromFile || back.sleepAfterS !== rec.sleepAfterS
        || back.wakeAfterS !== rec.wakeAfterS) {
      fail(`${SAVER_LEAF}'s codec is not its own inverse at `
        + `${rec.sleepAfterS}/${rec.wakeAfterS}: ${JSON.stringify(back)}`);
    }
  }
  for (const bad of [
    { sleepAfterS: 0, wakeAfterS: 1 },
    { sleepAfterS: 20, wakeAfterS: -1 },
    { sleepAfterS: 20.5, wakeAfterS: 1 },
    { sleepAfterS: SAVER_SLEEP_MAX_S + 1, wakeAfterS: 1 },
  ]) {
    if (formatSaverText(bad) !== null) {
      fail(`${SAVER_LEAF}'s formatter stored ${JSON.stringify(bad)}, which its parser refuses`);
    }
  }
  {
    const absent = parseSaverText("# nothing chosen\n");
    if (absent.why || absent.fromFile
        || absent.sleepAfterS !== SAVER_SLEEP_AFTER_S || absent.wakeAfterS !== SAVER_WAKE_AFTER_S) {
      fail(`${SAVER_LEAF}'s parser does not leave an unset file on the defaults: `
        + JSON.stringify(absent));
    }
    const half = parseSaverText("sleep-after:\t45\nwake-after:\tsoon\n");
    if (!half.why || !half.fromFile
        || half.sleepAfterS !== 45 || half.wakeAfterS !== SAVER_WAKE_AFTER_S) {
      fail(`${SAVER_LEAF}'s parser does not keep the good line beside a bad one: `
        + JSON.stringify(half));
    }
  }

  /* THE ITEM RECORD. The header is contiguous and filling, every `WITEM_*` flag is a single bit
   * inside `WITEM_FLAGS_ALL`, the icon table is dense from 0, and the codec round-trips — including
   * the padding, which is where a list of rows comes apart one row in. */
  if (WIT_ICON + 2 !== WIT_FLAGS || WIT_FLAGS + 2 !== WIT_LEN || WIT_LEN + 2 !== WIT_OWNER) {
    fail("the item header's fields are not contiguous");
  }
  if (WIT_OWNER + 2 !== WITEM_HEADER) fail(`an item header is not ${WITEM_HEADER} bytes`);
  if (WITEM_HEADER % 4 !== 0) fail("an item header that is not 4-byte aligned unaligns the next");
  const itemFlags = [WITEM_DESKTOP, WITEM_MENU, WITEM_JUMP, WITEM_SEPARATOR, WITEM_CONTAINER,
    WITEM_DISABLED, WITEM_CONTEXT, WITEM_TRAY];
  if (new Set(itemFlags).size !== itemFlags.length) fail("two item flags collide");
  for (const bit of itemFlags) {
    if (bit === 0 || (bit & (bit - 1)) !== 0) fail(`item flag ${bit} is not a single bit`);
    if ((bit & WITEM_FLAGS_ALL) !== bit) fail(`item flag ${bit} is outside WITEM_FLAGS_ALL`);
  }
  if (itemFlags.reduce((m, b) => m | b, 0) !== WITEM_FLAGS_ALL) {
    fail("WITEM_FLAGS_ALL is not the OR of the flags: an unknown bit would be accepted");
  }
  /* THE ONE WORLD THE THREE CLAUSES ABOVE MISS, measured rather than assumed: a flag dropped from
   * the list AND from `WITEM_FLAGS_ALL` together, with the constant left exported. The OR still
   * matches, every listed bit is still inside the mask, and `encodeWinItems` then refuses every row
   * carrying that flag — which is a feature that stops working with nothing thrown. A control that
   * narrows the mask to 0x3f and drops `WITEM_CONTEXT` fires this clause and only this clause. */
  if (itemFlags.length !== 8) {
    fail(`the item-flag list has ${itemFlags.length} rows, expected 8`);
  }
  /* THE TRAY PAIR, OVER THE WHOLE MASK SPACE AND NOT A FIXTURE. `WITEM_TRAY` is a place bit composed
   * with `WITEM_MENU` to tell a pinned launcher from a status icon, so the two readings MUST be
   * exclusive for every flag word a publisher can legally send — 256 of them, which is cheap enough
   * to enumerate and is the only way to catch a predicate that agrees on the fixtures and overlaps
   * three bits away. A row that read as both would be drawn twice, in the band and in the tray, and
   * clicking the tray copy would start a second process. */
  for (let f = 0; f <= WITEM_FLAGS_ALL; f += 1) {
    if (isTrayRow(f) && isPinnedRow(f)) fail(`flags ${f} reads as both a tray icon and a pin`);
    if ((f & WITEM_TRAY) === 0 && (isTrayRow(f) || isPinnedRow(f))) {
      fail(`flags ${f} has no WITEM_TRAY and still reads as a taskbar-strip row`);
    }
    if ((f & WITEM_SEPARATOR) !== 0 && (isTrayRow(f) || isPinnedRow(f))) {
      fail(`flags ${f} is a separator and still reads as a taskbar-strip row`);
    }
  }
  if (!isTrayRow(WITEM_TRAY) || isPinnedRow(WITEM_TRAY)) fail("WITEM_TRAY alone is not a status icon");
  if (!isPinnedRow(WITEM_TRAY | WITEM_MENU) || isTrayRow(WITEM_TRAY | WITEM_MENU)) {
    fail("WITEM_TRAY|WITEM_MENU is not a pinned button");
  }
  if ((WMOD_RELEASE & (WMOD_SHIFT | WMOD_CTRL | WMOD_ALT | WMOD_META)) !== 0) {
    fail("WMOD_RELEASE collides with a modifier bit");
  }
  const icons = [WICON_GENERIC, WICON_FOLDER, WICON_TEXT, WICON_IMAGE, WICON_PROGRAM,
    WICON_TERMINAL, WICON_PAINT, WICON_EDITOR, WICON_FILES, WICON_COMPUTER, WICON_TRASH,
    WICON_DOOM, WICON_THEME, WICON_CONTROL, WICON_SEARCH];
  /* The list above is written out by hand, so a new `WICON_*` added to `INTS` and NOT added here
     leaves every clause below passing over a SHORTER table than the one that exists -- dense,
     collision-free and correct about every id but the missing one. Counting the constants is what
     closes it, and it is derived from `INTS` by prefix for the reason the `mods` namespace is. */
  const iconKeys = Object.keys(INTS).filter((k) => k.startsWith("WICON_") && k !== "WICON_LIMIT");
  if (iconKeys.length !== icons.length) {
    fail(`the icon list has ${icons.length} rows against ${iconKeys.length} WICON_* constants`);
  }
  if (new Set(icons).size !== icons.length) fail("two icon ids collide");
  if (Math.min(...icons) !== 0 || Math.max(...icons) !== WICON_LIMIT
    || icons.length !== WICON_LIMIT + 1) {
    fail("the icon table is not dense over 0..WICON_LIMIT");
  }
  // A LABEL WHOSE LENGTH IS NOT A MULTIPLE OF 4 is the case the padding exists for, so the fixture
  // uses one: "é" is two bytes, so row 1 is 10 bytes of content in a 12-byte record.
  const itemsIn = [
    { icon: WICON_FOLDER, flags: WITEM_DESKTOP | WITEM_CONTAINER, label: "Sharé" },
    { icon: WICON_GENERIC, flags: WITEM_SEPARATOR, label: "" },
    { icon: WICON_TERMINAL, flags: WITEM_MENU | WITEM_JUMP, label: "term" },
    // An owned row, pointing at row 2 — the one surface bit that is not a flag.
    { icon: WICON_GENERIC, flags: WITEM_MENU, label: "Pin term", owner: 2 },
  ];
  const itemBytes = encodeWinItems(itemsIn);
  if (itemBytes === null) fail("a legal item list was refused by the encoder");
  const itemsOut = decodeWinItems(itemBytes, itemBytes.length);
  if (itemsOut === null || itemsOut.length !== itemsIn.length) {
    fail(`an item list round-trips as ${JSON.stringify(itemsOut)}`);
  }
  for (let i = 0; i < itemsIn.length; i += 1) {
    const wantOwner = itemsIn[i].owner === undefined ? null : itemsIn[i].owner;
    if (itemsOut[i].icon !== itemsIn[i].icon || itemsOut[i].flags !== itemsIn[i].flags
      || itemsOut[i].label !== itemsIn[i].label || itemsOut[i].owner !== wantOwner) {
      fail(`item ${i} round-trips as ${JSON.stringify(itemsOut[i])}`);
    }
  }
  /* The owner'S Own refusals. Row 0 is a real row, so an absent owner and an owner OF row 0 must
   * decode differently — a field that conflated them would silently make every pin toggle an action
   * on the first program in the menu. The out-of-range and self-owning cases are refused because a
   * row the shell filters out of its surface and can then find under no owning row is a row no
   * reader can ever reach. */
  if (itemsOut[0].owner !== null) fail("an unowned row decoded as owning row 0");
  const ownsZero = encodeWinItems([
    { icon: 0, flags: WITEM_MENU, label: "a" },
    { icon: 0, flags: WITEM_MENU, label: "b", owner: 0 },
  ]);
  if (ownsZero === null) fail("a row owning row 0 was refused");
  if ((decodeWinItems(ownsZero, ownsZero.length) || [])[1].owner !== 0) {
    fail("a row owning row 0 did not decode as owning row 0");
  }
  if (encodeWinItems([{ icon: 0, flags: WITEM_MENU, label: "a", owner: 1 }]) !== null) {
    fail("an owner past the end of the list was accepted");
  }
  if (encodeWinItems([{ icon: 0, flags: WITEM_MENU, label: "a", owner: 0 }]) !== null) {
    fail("a row owning itself was accepted");
  }
  if (encodeWinItems([{ icon: 0, flags: WITEM_MENU, label: "a", owner: -1 }]) !== null) {
    fail("a negative owner was accepted, which encodes as WIT_OWNER_NONE");
  }
  if (encodeWinItems([
    { icon: 0, flags: WITEM_MENU, label: "a" },
    { icon: 0, flags: WITEM_MENU, label: "b", owner: 0.9 },
  ]) !== null) {
    fail("a fractional owner was accepted, which truncates onto another row");
  }
  /* And the decoder'S Own guards, Over crafted bytes. `src/kernel/calls.mjs` says the decode IS the
   * validation and nothing forces a publisher through `src/libos/syscall.mjs`, so the refusals above
   * — all of them the ENCODER's — leave the decoder's second pass unexercised. These two patch
   * `WIT_OWNER` directly, which is the only way to reach it: a list the encoder would refuse cannot
   * be produced by asking the encoder for one. */
  const craft = (ownerAt, at = winItemSize(1)) => {
    const bytes = encodeWinItems([
      { icon: 0, flags: WITEM_MENU, label: "a" },
      { icon: 0, flags: WITEM_MENU, label: "b" },
    ]);
    new DataView(bytes.buffer).setUint16(at + WIT_OWNER, ownerAt, true);
    return bytes;
  };
  const past = craft(3);
  if (decodeWinItems(past, past.length) !== null) {
    fail("a decoded owner past the end of the list was accepted");
  }
  const itself = craft(2);
  if (decodeWinItems(itself, itself.length) !== null) {
    fail("a decoded row owning itself was accepted");
  }
  // And the same bytes with A Legal owner decode, so the two clauses above are refusing the owner
  // and not the patching.
  const fine = craft(1);
  const fineOut = decodeWinItems(fine, fine.length);
  if (fineOut === null || fineOut[1].owner !== 0) {
    fail(`a crafted legal owner did not decode: ${JSON.stringify(fineOut)}`);
  }
  // AND THE REFUSALS, each for a reason a shell could not recover from: a row too long to lay out,
  // an icon nothing can draw, a flag nothing knows, and a list longer than the cap.
  if (encodeWinItems([{ icon: 0, flags: 0, label: "x".repeat(WITEM_LABEL_MAX + 1) }]) !== null) {
    fail("an over-long label was accepted");
  }
  if (encodeWinItems([{ icon: WICON_LIMIT + 1, flags: 0, label: "x" }]) !== null) {
    fail("an icon id outside the table was accepted");
  }
  if (encodeWinItems([{ icon: 0, flags: WITEM_FLAGS_ALL + 1, label: "x" }]) !== null) {
    fail("an unknown item flag was accepted");
  }
  if (encodeWinItems(new Array(WIN_ITEM_CAP + 1).fill({ icon: 0, flags: 0, label: "x" })) !== null) {
    fail("a list over WIN_ITEM_CAP was accepted");
  }
  // A TRUNCATED LIST IS REFUSED WHOLE. A shell that drew the rows it could parse would show a
  // desktop missing an icon and say nothing.
  if (decodeWinItems(itemBytes, itemBytes.length - 1) !== null) {
    fail("a truncated item list was decoded");
  }

  /* THE FORMAT TABLE. The offer is a bitmask in ONE word, so the table must be dense from 1 and
   * must fit: the derivation is what is asserted, never a written-out 0b1111. */
  if (DOBJ_FORMATS.length !== DOBJ_FMT_MAX) fail("the format table is not dense from 1");
  if (DOBJ_FORMATS[0] !== 1) fail("format 0 exists: a zeroed register would name a format");
  if (fmtBit(0) !== 0 || fmtBit(DOBJ_FMT_MAX + 1) !== 0 || fmtBit(-1) !== 0) {
    fail("fmtBit answered a bit for a format outside the table");
  }
  for (const f of DOBJ_FORMATS) {
    const b = fmtBit(f);
    if (b === 0 || (b & (b - 1)) !== 0) fail(`the offer bit for format ${f} is not a single bit`);
    if ((DOBJ_FMT_ALL & b) === 0) fail(`DOBJ_FMT_ALL is missing format ${f}`);
    if (!DOBJ_FMT_NAME[f]) fail(`format ${f} has no name`);
  }
  if (DOBJ_FMT_ALL >>> 0 >= 2 ** 31) fail("the offer mask does not fit an i32 register");
  if (fmtsOf(DOBJ_FMT_ALL).join(",") !== DOBJ_FORMATS.join(",")) {
    fail("fmtsOf does not invert the mask fmtBit builds");
  }
  if (fmtsOf(fmtBit(DOBJ_PNG)).join(",") !== String(DOBJ_PNG)) fail("a one-format mask is not one");
  if (fmtsOf(0).length !== 0) fail("an empty offer carries a format");
  if (fmtName(DOBJ_BITMAP) !== "bitmap" || fmtName(99) === "bitmap") fail("fmtName is wrong");
  /* DERIVED FROM THE TABLE, NEVER LISTED. The four ids spelled out here asserted that four
   * formats were distinct, which stayed green when three more were added and said nothing about
   * them — a clause that cannot see the thing it is about. `DOBJ_FORMATS` is dense from 1 by
   * construction, so what is left to assert is that every id in it is distinct, in range, and has
   * a printed name: an id `fmtName` cannot name is one `/proc` and a program disagree about. */
  if (new Set(DOBJ_FORMATS).size !== DOBJ_FMT_MAX) fail("two formats collide");
  for (const f of DOBJ_FORMATS) {
    if (fmtBit(f) === 0) fail(`format ${f} has no bit`);
    if (fmtName(f).startsWith("fmt?")) fail(`format ${f} has no name`);
  }
  const wheres = [DOBJ_WHERE_CLIPBOARD, DOBJ_WHERE_DRAG, DOBJ_WHERE_DROP];
  if (new Set(wheres).size !== 3 || Math.min(...wheres) !== 1
      || Math.max(...wheres) !== DOBJ_WHERE_MAX) {
    fail("the publish/open destinations are not dense from 1");
  }
  for (const b of [DOBJ_EFFECT_COPY, DOBJ_EFFECT_MOVE, DOBJ_F_APPEND]) {
    if (b === 0 || (b & (b - 1)) !== 0) fail(`${b} is not a single bit`);
  }
  if (DOBJ_EFFECT_COPY === DOBJ_EFFECT_MOVE) fail("the two drop effects are one bit");
  if (DOBJ_MAX_BYTES > DOBJ_BUDGET_BYTES) fail("one object may exceed the whole budget");
  if (DOBJ_MAX_BYTES <= MAX_INLINE) {
    fail("an object cannot hold more than one byte region, so DOBJ_F_APPEND is pointless");
  }
  if (DRAG_IDLE_MS <= 0) fail("a drag session with no idle bound can never be cancelled");
  // The bitmap header, pinned to LITERAL offsets and round-tripped. A round trip alone cannot
  // catch a swapped w/h — both sides read the same constants — so the bytes are asserted too.
  if (BMP_W !== 0 || BMP_H !== 4 || BITMAP_HEADER !== 8) fail("the bitmap header layout moved");
  {
    const px = new Uint8Array(2 * 1 * 4);
    px[0] = 0x11; px[4] = 0x22;
    const bmp = encodeBitmap(2, 1, px);
    if (bmp[BMP_W] !== 2 || bmp[BMP_H] !== 1) fail("the bitmap header bytes are in the wrong order");
    const round = decodeBitmap(bmp);
    if (!round || round.w !== 2 || round.h !== 1 || round.pixels.length !== 8) {
      fail(`a bitmap round-trips as ${JSON.stringify(round && { w: round.w, h: round.h })}`);
    }
    if (round.pixels[0] !== 0x11 || round.pixels[4] !== 0x22) fail("bitmap pixels moved");
    // THE REFUSALS, which are the half that matters: these bytes come from another process.
    if (decodeBitmap(new Uint8Array(0)) !== null) fail("an empty bitmap decoded");
    if (decodeBitmap(bmp.subarray(0, BITMAP_HEADER + 4)) !== null) fail("a short bitmap decoded");
    const liar = new Uint8Array(BITMAP_HEADER + 4);
    new DataView(liar.buffer).setUint32(BMP_W, 64, true);
    new DataView(liar.buffer).setUint32(BMP_H, 64, true);
    if (decodeBitmap(liar) !== null) fail("a bitmap that lies about its size decoded");
    let threw = false;
    try { encodeBitmap(2, 2, px); } catch { threw = true; }
    if (!threw) fail("encodeBitmap accepted a pixel count that is not w*h*4");

    /* THE HEADER THROUGH A BLIT OP. A blit is the op and the payload TOGETHER — neither says
     * what gets drawn on its own — so the two are asserted as one statement here, through the wire
     * a real batch crosses rather than over the objects.
     */
    const bprobe = new DataView(new ArrayBuffer(DLOP_BYTES));
    encodeDrawOp(bprobe, 0, encodeBlit(7, -3, -120));
    const bback = decodeDrawOps(new Uint8Array(bprobe.buffer), DLOP_BYTES)[0];
    if (bback.op !== DL_BLIT) fail(`a blit op read back as op ${bback.op}`);
    if (blitFdOf(bback) !== 7) fail(`blitFdOf gave ${blitFdOf(bback)} for fd 7`);
    if (bback.a0 !== -3 || bback.a1 !== -120) {
      fail(`a blit's surface-px destination read back as ${bback.a0},${bback.a1}`);
    }
    // A NEGATIVE FD STAYS NEGATIVE, so the kernel refuses it as EBADF rather than as fd 4294967295.
    encodeDrawOp(bprobe, 0, encodeBlit(-1, 0, 0));
    if (blitFdOf(decodeDrawOp(bprobe, 0)) !== -1) fail("a blit's fd came back unsigned");
    // AND THE PAYLOAD THAT FD NAMES IS STILL THE PICTURE. The op carries no extent, so a reader
    // that lost the header would have nothing left to size the blit from.
    const blitted = decodeBitmap(bmp);
    if (!blitted || blitted.w !== 2 || blitted.h !== 1) fail("a blit's payload lost its header");
    if (encodeBlit(7, -3, -120).a3 !== 0 || encodeBlit(7, -3, -120).a5 !== 0) {
      fail("encodeBlit wrote an argument the op does not define");
    }
  }

  const wmods = [WMOD_SHIFT, WMOD_CTRL, WMOD_ALT];
  if (new Set(wmods).size !== 3) fail("two window modifier bits collide");
  for (const b of wmods) {
    if (b === 0 || (b & (b - 1)) !== 0) fail(`window modifier ${b} is not a single bit`);
  }

  // poll's pollfd, whose shape docs/ABI.md publishes.
  if (PFD_FD + 4 !== PFD_EVENTS || PFD_EVENTS + 2 !== PFD_REVENTS) {
    fail("the pollfd fields are not contiguous");
  }
  if (PFD_REVENTS + 2 !== POLLFD_BYTES) fail("a pollfd is not 8 bytes");
  const pollBits = [POLLIN, POLLOUT, POLLERR, POLLHUP, POLLNVAL];
  if (new Set(pollBits).size !== 5) fail("two poll bits collide");
  for (const b of pollBits) {
    if ((b & (b - 1)) !== 0) fail(`poll bit ${b} is not a single bit`);
  }
  if (TIOCGPGRP === TIOCSPGRP) fail("the two ioctl requests are not distinct");

  if (PIPE_CAPACITY <= MAX_INLINE) {
    fail(`a pipe capacity of ${PIPE_CAPACITY} cannot hold one maximal ${MAX_INLINE} B write`);
  }

  // The signal table, BOTH WAYS, because the hazard is a signal added to INTS and not to it.
  for (const [name, n] of Object.entries(SIGNALS)) {
    if (INTS[`SIG${name}`] !== n) fail(`SIGNALS.${name} is ${n}, not INTS.SIG${name}`);
    if (SIGNAL_NAME[n] !== name) fail(`signal ${n} does not name itself back`);
  }
  // `SIGPEND` is a WORD INDEX and `SIG_BIT`/`SIG_DFL`/`SIG_IGN`/`SIG_HANDLE` are not signals.
  // Every other SIG-prefixed integer must be in the table.
  const NOT_SIGNALS = new Set(["SIGPEND", "SIG_DFL", "SIG_IGN", "SIG_HANDLE"]);
  for (const key of Object.keys(INTS)) {
    if (!key.startsWith("SIG") || NOT_SIGNALS.has(key)) continue;
    if (SIGNAL_NAME[INTS[key]] === undefined) {
      fail(`${key} is a signal INTS declares and SIGNALS does not carry`);
    }
  }
  if (signalOf("9") !== SIGKILL || signalOf("KILL") !== SIGKILL
      || signalOf("sigkill") !== SIGKILL || signalOf(SIGKILL) !== SIGKILL) {
    fail("signalOf does not accept a number, a name and a SIG-prefixed name alike");
  }
  if (signalOf("NOPE") !== null || signalOf("") !== null || signalOf("0") !== null
      || signalOf(99) !== null || signalOf(null) !== null) {
    fail("signalOf accepted something that is not a signal");
  }

  // A SHORT DIGEST MUST NOT PARSE. A manifest half-written by a failed publish would otherwise be
  // compared against, and every truncated digest would mismatch every object.
  const hex = "a".repeat(DIGEST_HEX);
  const good = parseBuildManifest(`{"id":"${hex}","files":{"src/abi.mjs":"${hex}"}}`);
  if (!good || good.files["src/abi.mjs"] !== hex) fail("a well-formed manifest did not parse");
  // A 64-CHARACTER NON-DIGEST AND AN UPPERCASE ONE BOTH BELONG HERE. Testing only `"short"` left
  // the length as the whole test, so a manifest of 64 `z`s parsed and then disagreed with every
  // row — refusing every mount from a correct origin, which is the one outcome worse than the
  // mixed read this exists to catch.
  const zed = "z".repeat(DIGEST_HEX);
  const upper = hex.toUpperCase();
  for (const bad of [
    "", "null", "[]", '{"files":{}}', `{"id":"abc","files":{}}`,
    `{"id":"${hex}"}`, `{"id":"${hex}","files":[]}`, `{"id":"${hex}","files":{"a":"short"}}`,
    `{"id":"${hex}","files":{"a":"${zed}"}}`, `{"id":"${zed}","files":{"a":"${hex}"}}`,
    `{"id":"${hex}","files":{"a":"${upper}"}}`, `{"id":"${upper}","files":{"a":"${hex}"}}`,
  ]) {
    if (parseBuildManifest(bad) !== null) fail(`parseBuildManifest accepted ${bad}`);
  }
  if (buildKeyFor("/src/abi.mjs") !== "src/abi.mjs" || buildKeyFor("src/abi.mjs") !== "src/abi.mjs") {
    fail("buildKeyFor does not answer one key for both path forms");
  }
  for (const status of [404, 410]) {
    if (!statusMeansNoManifest(status)) fail(`${status} must mean there is no manifest`);
  }
  // 503 IS THE ONE THAT MATTERS BELOW: it is the transient blip `providerfs.mjs` retries, so a
  // predicate that swallowed it would disarm the digest gate for good on one bad moment.
  for (const status of [200, 206, 301, 403, 500, 503, 0]) {
    if (statusMeansNoManifest(status)) fail(`${status} must not mean there is no manifest`);
  }

  if (!ABI_FINGERPRINT) fail("fingerprint is zero");
  return ABI_FINGERPRINT;
}

selfTest();
