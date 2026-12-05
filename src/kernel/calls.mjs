// The syscall table: one HANDLERS entry per SYS_NAME, so the dispatch table is DERIVED from
// src/abi.mjs at boot. A handler returns a value or PENDING, and MUST NOT touch SEQ, STATUS, RLEN,
// the notify or G_INFLIGHT — reply() in kernel.mjs is the only writer of those.

import {
  A0, A1, A2, A3, A4, A5, LEN_I32, DATA_OFF, MAX_INLINE, NSYS, SYS_NAME,
  EBADF, EINVAL, ENOSYS, EIO, EAGAIN, EPERM, EINTR, ECHILD, ESRCH,
  ENOENT, ENOTDIR, EISDIR, EACCES, ENAMETOOLONG, EROFS, ESPIPE, EOVERFLOW, EMFILE,
  EHOSTGONE,
  ELIMIT_ERRNO, FD_INFLIGHT_CAP, OPEN_MAX, STAT_EXITED, STAT_KILLED, WNOHANG,
  SIGKILL, SIGSTOP, SIG_DFL, SIG_IGN, SIG_HANDLE, SIG_BIT,
  O_ACCMODE, O_RDONLY, O_WRONLY, O_RDWR, O_CREAT, O_EXCL, O_TRUNC, O_APPEND,
  O_DIRECTORY, O_NOFOLLOW, SEEK_SET, SEEK_CUR, SEEK_END,
  S_IFREG, S_IFDIR, S_IFLNK, FILESTAT_BYTES, DIRENT_HEADER, DT_DIR, DT_REG, DT_LNK, DT_UNKNOWN,
  F_FILE, F_SYNTH, F_TMP, F_PIPE_R, F_PIPE_W, F_TTY, F_PTY_M, F_WIN, F_DATA, EXDEV, ENOTTY,
  DOBJ_WHERE_CLIPBOARD, DOBJ_WHERE_DRAG, DOBJ_WHERE_DROP, DOBJ_F_APPEND,
  TERMIOS_BYTES, WINSIZE_BYTES, POLLFD_BYTES, PFD_FD, PFD_EVENTS, PFD_REVENTS,
  POLLIN, POLLOUT, POLLERR, POLLHUP, POLLNVAL, TIOCGPGRP, TIOCSPGRP, ST_RETURN,
  WIN_SET_TITLE, WIN_SET_BOX, WIN_SET_MODAL, WIN_SET_STATE, WIN_SET_ROLE, WIN_SET_CURSOR,
  WEV_BYTES, DLOP_BYTES, DL_MAX_OPS, DL_TEXT, DL_TEXT_DATA, DL_CLIP, DLC_RESET, DL_BLIT,
  decodeDrawOps, textOfOps, blitFdOf, decodeBitmap, DOBJ_BITMAP, EBADMSG,
  WMODAL_MAX, WMODE_MAX, decodeWinItems,
  encodeTermios, decodeTermios, encodeWinsize,
  encodeFilestat, encodeStatfs, direntSize, DE_INO, DE_TYPE, DE_NLEN, STATFS_BYTES,
  unpackI64, packI64,
  ENV_NAME_MAX, ENV_VALUE_MAX, ENV_MAX, ENV_REMOVE, E2BIG, ENOMEM,
  decodeEnvSet, envNameReason,
} from "../abi.mjs";
import { KIND_OPS, makeSink } from "./files.mjs";
import { Pipe } from "./pipe.mjs";
import { Pty } from "./pty.mjs";
import { errnoOfFsError } from "./store.mjs";
import {
  DIR, FILE, LINK, NAME_MAX, isAbsolute, joinPath, normalize,
} from "../fs/vfs.mjs";
import { FS_PROC, FS_DEV, FS_PROVIDER, walkCrossings } from "../fs/mounts.mjs";
import { ZOMBIE, RUNNING, dropCaps } from "./table.mjs";

/** A handler that will reply later, by calling k.reply() itself. */
export const PENDING = Symbol("PENDING");

/** An ops method MAY return a promise; the call then becomes PENDING and later() answers it. */
function settle(k, p, r) {
  if (r && typeof r.then === "function") {
    k.later(p, () => r);
    return PENDING;
  }
  return r;
}

/** The per-fd in-flight budget, charged BEFORE the handler runs and discharged at reply. It lives
 *  on the DESCRIPTION, not on the FileTable row, so one fd at ELIMIT does not stop the other handle
 *  of the same description. */
function chargeFd(d) {
  if ((d.inflight | 0) >= (d.cap | 0 || FD_INFLIGHT_CAP)) return -ELIMIT_ERRNO;
  d.inflight = (d.inflight | 0) + 1;
  return 0;
}

function dischargeFd(d) {
  if (!d) return;
  d.inflight = Math.max(0, (d.inflight | 0) - 1);
}

/** The one path-argument reader; returns the path, or -errno. `TextDecoder.decode` REFUSES a view
 *  backed by a SharedArrayBuffer, so the copy into a fresh buffer makes the decode legal. */
const DECODER = new TextDecoder("utf-8", { fatal: false });

function readPath(p) {
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length <= 0 || length > MAX_INLINE) return -EINVAL;
  const bytes = new Uint8Array(p.bytes.subarray(DATA_OFF, DATA_OFF + length));
  const text = DECODER.decode(bytes);
  if (text.includes("\0")) return -EINVAL;
  if (text.length > 4096) return -ENAMETOOLONG;
  return text;
}

/** Two paths, NUL-joined, as docs/ABI.md's `rename` specifies. */
function readTwoPaths(p) {
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length <= 0 || length > MAX_INLINE) return -EINVAL;
  const bytes = new Uint8Array(p.bytes.subarray(DATA_OFF, DATA_OFF + length));
  const text = DECODER.decode(bytes);
  const cut = text.indexOf("\0");
  if (cut <= 0 || cut === text.length - 1) return -EINVAL;
  const first = text.slice(0, cut);
  const second = text.slice(cut + 1);
  if (second.includes("\0")) return -EINVAL;
  return [first, second];
}

/** The credential, built per call and handed to the VFS as an argument (constraint 29). */
export function credOf(p) {
  return { uid: p.uid, gid: p.gid };
}

function replyBytes(p, bytes) {
  if (bytes.length > MAX_INLINE) return -EOVERFLOW;
  p.bytes.set(bytes, DATA_OFF);
  p.rlen = bytes.length;
  return bytes.length;
}

const TYPE_BITS = { [FILE]: S_IFREG, [DIR]: S_IFDIR, [LINK]: S_IFLNK };
const DIRENT_TYPE = { [FILE]: DT_REG, [DIR]: DT_DIR, [LINK]: DT_LNK };

/** A VFS stat object as a 64-byte Filestat in the caller's byte region. */
function writeStat(p, info, dev = 0) {
  const record = new Uint8Array(FILESTAT_BYTES);
  encodeFilestat(new DataView(record.buffer), 0, {
    // src/fs/mounts.mjs numbers devices from 1, so a zero here means nobody set it.
    dev: info.dev !== undefined ? info.dev : dev,
    ino: info.ino,
    mode: (TYPE_BITS[info.type] ?? 0) | (info.mode & 0o7777),
    nlink: info.nlink,
    uid: info.uid,
    gid: info.gid,
    size: info.size,
    atimeNs: BigInt(Math.trunc(info.atime)) * 1000000n,
    mtimeNs: BigInt(Math.trunc(info.mtime)) * 1000000n,
    ctimeNs: BigInt(Math.trunc(info.ctime)) * 1000000n,
  });
  return replyBytes(p, record);
}

/**
 * A metadata mutation: decide in the VFS, then journal. The append is NOT flushed — constraint 23's
 * flush points are fsync, snapshot and idle. `freed`, the inode whose last link went, is reclaimed
 * AFTER the op is journalled: a blob deleted ahead of the record that unlinks it reappears after
 * replay with nothing behind it.
 *
 * THE READ-ONLY TEST IS INSIDE THE WALK, which is what keeps a read-only mount read-only THROUGH A
 * LINK (constraint 329): the mount a crossing lands on is the one that may refuse, not the one the
 * link lives on. Tested before the walk, `mkdir ~/Desktop/Programs/x` would have been admitted by
 * the writable volume holding the link and then refused by the provider's own `mutErrno` — the
 * right answer by luck, and EROFS from the wrong authority.
 */
function metaOp(p, k, path, decide) {
  if (!k.store || !k.store.vfs) return -EIO;
  return atPath(p, k, path, (mount, rel) => mountOp(p, k, mount,
    () => decide(mount.fs, rel, credOf(p))));
}

/** A mutation at an ALREADY RESOLVED mount, which is what `twoPathOp` shares with `metaOp` and the
 *  reason this is a function rather than four lines inside one: two paths cannot be walked by a
 *  walk that restarts with one. */
function mountOp(p, k, mount, decide) {
  if (mountReadOnly(k, mount)) return -EROFS;
  const op = decide();
  // A mount with no durable state has nothing to journal: journaling a tmpfs mkdir would append a
  // record describing the OPFS volume, and replay would invent the directory there.
  if (!mount.durable) return 0;
  // `null` is a legal no-op: rename of a name onto itself. POSIX says that succeeds.
  if (op === null) return 0;
  const { freed, ...record } = op;
  k.later(p, async () => {
    const r = await k.store.journal(record);
    if (r < 0) return r;
    if (freed) await k.store.freeInode(freed);
    return 0;
  });
  return PENDING;
}

/** A metadata read: no journal, no await, so it answers on the dispatch thread. */
function metaRead(p, k, path, read) {
  if (!k.store || !k.store.vfs) return -EIO;
  return atPath(p, k, path, (mount, rel) => read(mount.fs, rel, credOf(p), mount));
}

/**
 * A process-supplied path to the filesystem that owns it; the one place the mount table is read.
 * The path is made absolute against the cwd FIRST, then the mount is resolved: the other order asks
 * which filesystem owns `../x`.
 *
 * IT PICKS THE MOUNT LEXICALLY AND FOLLOWS NO LINK. Resolution that crosses a mount point is
 * `atPath`; this is the half `rename` and `link` use, because those two must land on ONE mount and
 * a crossing is what tells them they do not (`twoPathOp`).
 */
export function resolveMount(p, k, path) {
  const table = k.mounts;
  if (!table) return -EIO;
  const abs = absoluteOf(p, path);
  let at;
  try {
    at = table.resolve(abs);
  } catch (error) {
    return errnoOfFsError(error);
  }
  return { mount: at.mount, rel: relFor(at, abs) };
}

/**
 * THE ROOT MOUNT GETS THE PATH AS GIVEN, with `..` intact, because it is the only filesystem that
 * resolves `..` against the real parent and follows symlinks first — which is what makes
 * `stat("/missing/../x")` an ENOENT. `MountTable.resolve` must normalize LEXICALLY to pick the
 * mount, and handing that string on pops `..` textually and loses both. The other mounts hold no
 * symlinks (`src/kernel/synth.mjs` throws EIO on a LINK node by design), so for them the lexical
 * answer IS the answer.
 */
function relFor(at, abs) {
  return at.mount.path === "/" ? abs : at.rel;
}

/**
 * Run `body(mount, rel)` at the mount that finally owns `path`, FOLLOWING SYMLINKS ACROSS MOUNT
 * POINTS (constraint 329). The walk is `walkCrossings` in src/fs/mounts.mjs; what is here is the
 * half that cannot be: the caller's cwd, the credential, and the errno a refusal becomes.
 *
 * A `CrossMount` that escapes — a path operation that reaches a filesystem without coming through
 * here — answers -EXDEV and not -EIO, so a missed call site names the path's device rather than
 * blaming the disk. `twoPathOp` is the one that escapes on purpose.
 */
export function atPath(p, k, path, body) {
  const table = k.mounts;
  if (!table) return -EIO;
  try {
    return walkCrossings(table, absoluteOf(p, path), (at, abs) => body(at.mount, relFor(at, abs)));
  } catch (error) {
    return errnoOfFsError(error);
  }
}

/** Absolute against the caller's cwd. NOT normalized: see `resolveMount`. */
function absoluteOf(p, path) {
  return isAbsolute(path) ? path : joinPath(p.cwd || "/", path);
}

/** Whether a mount refuses a write RIGHT NOW. The row's flag is a boot-time fact and WRONG for the
 *  OPFS volume, which `src/kernel/store.mjs` demotes at runtime after a failed snapshot
 *  (constraint 28), so a durable mount asks the store instead. */
function mountReadOnly(k, mount) {
  if (mount.durable) return !!(k.store && k.store.readOnly);
  return mount.readOnly;
}

/**
 * A PARKED call: `null` from an ops row means the kind holds a record and will reply when an event
 * unblocks it. It MUST be tested before the thenable check and before any numeric use, because
 * `null >= 0` is true and `null | 0` is 0 — a parked read would answer 0, which on a pipe is EOF.
 *
 * The per-fd budget is RELEASED at the park: a park is indefinite, and holding the charge would
 * refuse the 65th blocking reader on a shared pipe. Parked records are bounded instead by one
 * outstanding call per process, and processes by constraint 17.
 */
function isParked(r) {
  return r === null;
}

/** `metaRead`'s sibling for an fd: `readdir` never sees a path, so there is no mount to resolve. */
function dirRead(p, k, d, read) {
  if (!k.store || !k.store.vfs) return -EIO;
  try {
    return read();
  } catch (error) {
    return errnoOfFsError(error);
  }
}

/**
 * `rename` and `link`: two paths that must land on ONE mount, else EXDEV. The VFS's rename is a
 * metadata edit and could not express a cross-mount copy-plus-unlink.
 *
 * THESE TWO DO NOT FOLLOW A LINK ACROSS A MOUNT, AND THAT IS A REFUSAL RATHER THAN AN OVERSIGHT
 * (constraint 329). A walk restarts with ONE path; these hold two, and a restart that moved the
 * mount under `from` while `to` kept the rel it was resolved for would edit a directory nobody
 * named. So a crossing met inside `fs.rename` is left to fall out as its own code — -EXDEV, "a
 * path that left its device", which is already this call's answer for two paths on two mounts and
 * is true of the gesture: a path reached through a crossing link is on another filesystem unless
 * both ends cross to the same one. `mv ~/Desktop/Programs/a b` is therefore EXDEV where the
 * narrower EROFS would be the better reason; what it is NOT is a rename applied to the wrong tree.
 */
function twoPathOp(p, k, paths, decide) {
  if (!k.store || !k.store.vfs) return -EIO;
  const a = resolveMount(p, k, paths[0]);
  if (typeof a === "number") return a;
  const b = resolveMount(p, k, paths[1]);
  if (typeof b === "number") return b;
  if (a.mount !== b.mount) return -EXDEV;
  try {
    return mountOp(p, k, b.mount, () => decide(b.mount.fs, a.rel, b.rel, credOf(p)));
  } catch (error) {
    return errnoOfFsError(error);
  }
}

const HANDLERS = {};

HANDLERS.getpid = (p) => p.pid;
HANDLERS.getppid = (p) => p.ppid;
/** getpgid(pid) — THE TARGET's group, not the caller's. 0 means self. */
HANDLERS.getpgid = (p, k) => {
  const pid = p.ctl[A0] | 0;
  if (pid === 0 || pid === p.pid) return p.pgid;
  if (pid < 0) return -EINVAL;
  const target = k.table.get(pid);
  if (!target) return -ESRCH;
  return target.pgid;
};

HANDLERS.write = (p, k) => {
  const fd = p.ctl[A0];
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length < 0 || length > MAX_INLINE) return -EINVAL;
  const d = p.fds.get(fd);
  if (!d) return -EBADF;
  const ops = KIND_OPS[d.kind];
  if (!ops || !ops.write) return -ENOSYS;
  const charged = chargeFd(d);
  if (charged < 0) return charged;
  const r = ops.write(d, p.bytes, DATA_OFF, length, p);
  if (isParked(r)) {
    dischargeFd(d);
    return PENDING;
  }
  if (r && typeof r.then === "function") {
    k.later(p, () => r.finally(() => dischargeFd(d)));
    return PENDING;
  }
  dischargeFd(d);
  return r;
};

/** open(flags, mode), with the path in the byte region. Constraint 24 is satisfied here and nowhere
 *  else: the path is resolved to an inode ONCE, in the kernel, and the process gets back an fd. */
HANDLERS.open = (p, k) => {
  if (!k.store || !k.store.vfs) return -EIO;
  const path = readPath(p);
  if (typeof path === "number") return path;
  const flags = p.ctl[A0] | 0;
  const mode = p.ctl[A1] | 0;
  const access = flags & O_ACCMODE;
  if (access === 3) return -EINVAL;
  const wantW = access === O_WRONLY || access === O_RDWR;
  const wantR = access === O_RDONLY || access === O_RDWR;
  /* THE MOUNT AND THE DECISION ARE TAKEN TOGETHER, INSIDE THE CROSSING WALK, and only the two of
   * them come back out (constraint 329). `openDecision` is what follows the symlinks, so it is the
   * call that can land on another mount — and everything below reads `at.mount`, so resolving the
   * mount before the decision would describe the filesystem the link lives on while the decision
   * describes the one it points at. The read-only test is in here for the same reason. */
  const got = atPath(p, k, path, (mount, rel) => {
    /* A READ-ONLY MOUNT REFUSES A WRITE, WITH ONE DECLARED EXCEPTION THE FILESYSTEM NAMES. `/dev`
     * is read-only and `/dev/null` has to take a write anyway; the rule stays here and the exception
     * is the filesystem's to declare, because "which of my rows is a sink" is not something this
     * call site can know. See `SynthFS.isSink`. */
    const sinkRow = typeof mount.fs.isSink === "function" && mount.fs.isSink(rel);
    if (((flags & O_CREAT) || wantW) && !sinkRow && mountReadOnly(k, mount)) return -EROFS;
    return {
      mount,
      rel,
      decision: mount.fs.openDecision(credOf(p), rel, {
        create: (flags & O_CREAT) !== 0,
        excl: (flags & O_EXCL) !== 0,
        wantR, wantW,
        dirOk: (flags & O_DIRECTORY) !== 0,
        followFinal: (flags & O_NOFOLLOW) === 0,
        mode,
      }),
    };
  });
  if (typeof got === "number") return got;
  const at = { mount: got.mount, rel: got.rel };
  const { decision } = got;
  // A tmpfs description is answered on the dispatch thread: no journal, no blob, nothing to await.
  if (decision.tmpfs) {
    const d = {
      kind: F_TMP,
      refs: 1,
      flags,
      type: decision.type,
      ino: decision.ino,
      dev: decision.dev,
      pos: 0,
      fs: at.mount.fs,
      rel: decision.rel,
      info: decision.info,
      inflight: 0,
    };
    if ((flags & O_TRUNC) && wantW && d.type === FILE) {
      try {
        at.mount.fs.truncate(d.ino, 0);
      } catch (error) {
        return errnoOfFsError(error);
      }
    }
    // O_APPEND IS NOT A SEEK AT OPEN: the offset is resolved per write from `d.flags`. Setting
    // `d.pos` to the size here makes two `>>` descriptions share an end offset and both overwrite.
    return p.fds.add(d);
  }
  /* `/dev/null` OPENED FOR WRITING IS A SINK, and it is the one generated file that may be.
   *
   * `> /dev/null` is the most-used redirection in a shell and it did not work: `/dev` is a
   * generated mount with `mutErrno: "EROFS"`, so `openDecision` refuses `wantW` on every row of
   * it — which meant `yes > /dev/null` failed at the open and `yes` exited. Found while writing a
   * task-manager gate that needed a deliberately busy process.
   *
   * IT REUSES `makeSink` RATHER THAN REVIVING WHAT M7 DELETED. That was `/dev/console`: a name
   * that opened to a KERNEL OBJECT, with a lifetime and a window behind it, and it went because
   * `win_create` replaced its only caller (constraint 211). A sink has no object, no lifetime and
   * no capability — it is a counter and a checksum — so the exception here is "this one name
   * accepts bytes and forgets them", which is the whole semantics of the device.
   *
   * THE CHECKSUM IS WHY IT IS NOT A NO-OP: `F_SINK` hashes what it is given, so a sink that
   * ignored its buffer would be visible as one (`src/kernel/files.mjs`). */
  if (decision.synth && decision.sink && (flags & O_ACCMODE) !== O_RDONLY) {
    return p.fds.add(makeSink());
  }
  if (decision.synth) {
    const d = {
      kind: F_SYNTH,
      refs: 1,
      flags,
      type: decision.type,
      ino: decision.ino,
      dev: decision.dev,
      pos: 0,
      bytes: decision.bytes,
      info: decision.info,
      // So `readdir` can ask the right one; F_FILE leaves it undefined and falls back to the VFS.
      fs: at.mount.fs,
      rel: decision.rel,
      inflight: 0,
    };
    return p.fds.add(d);
  }
  k.later(p, async () => {
    if (decision.created) {
      const r = await k.store.journal(decision.created);
      if (r < 0) return r;
    }
    const d = await k.store.openFd(decision);
    if (typeof d === "number") return d;
    d.kind = F_FILE;
    d.refs = 1;
    d.flags = flags;
    if ((flags & O_TRUNC) && wantW && d.type === FILE) {
      // POSIX truncates as part of `open`, so the commit belongs here: left uncommitted, a
      // concurrent `stat` reports the old size of a file the caller was told was empty.
      const t = await k.store.truncateFd(d, 0);
      if (t < 0) {
        await k.store.closeFd(d);
        return t;
      }
      const c = await k.store.fsyncFd(d);
      if (c < 0) {
        // The staged truncation goes with the failed open and must be discarded EXPLICITLY:
        // `closeFd` commits whatever is staged.
        await k.store.dropStaging(d);
        await k.store.closeFd(d);
        return c;
      }
    }
    // O_APPEND is resolved per write (src/kernel/store.mjs `writeHeld`), so the offset here is 0.
    const fd = p.fds.add(d);
    if (fd < 0) {
      // The sync access handle goes with the failed open. `createSyncAccessHandle` is AN EXCLUSIVE
      // LOCK PER FILE, so not closing it leaves the file unopenable for the lifetime of the page.
      await k.store.closeFd(d);
      return fd;
    }
    return fd;
  });
  return PENDING;
};

/** fsync, a separate syscall from write (constraint 23), and the one the I/O worker exists for:
 *  `flush()` is SYNCHRONOUS, so inline it holds the kernel thread (constraint 58). */
HANDLERS.fsync = (p, k) => {
  const d = p.fds.get(p.ctl[A0]);
  if (!d) return -EBADF;
  const ops = KIND_OPS[d.kind];
  if (!ops || !ops.fsync) return -ENOSYS;
  const charged = chargeFd(d);
  if (charged < 0) return charged;
  const r = ops.fsync(d, p);
  if (r && typeof r.then === "function") {
    k.later(p, () => r.finally(() => dischargeFd(d)));
    return PENDING;
  }
  dischargeFd(d);
  return r;
};

/** close(fd). The last reference runs the kind's close op, which for F_FILE returns a promise. */
HANDLERS.close = (p, k) => {
  const fd = p.ctl[A0] | 0;
  if (!p.fds.get(fd)) return -EBADF;
  return settle(k, p, p.fds.close(fd));
};

HANDLERS.read = (p, k) => {
  const length = p.ctl[A1] | 0;
  if (length < 0 || length > MAX_INLINE) return -EINVAL;
  const d = p.fds.get(p.ctl[A0]);
  if (!d) return -EBADF;
  if (d.type === DIR) return -EISDIR;
  const ops = KIND_OPS[d.kind];
  if (!ops || !ops.read) return -ENOSYS;
  const charged = chargeFd(d);
  if (charged < 0) return charged;
  const r = ops.read(d, p, DATA_OFF, length);
  if (isParked(r)) {
    dischargeFd(d);
    return PENDING;
  }
  if (r && typeof r.then === "function") {
    k.later(p, () => r.then((n) => {
      dischargeFd(d);
      // The I/O worker read straight into the caller's SAB; RLEN is the count.
      if (n >= 0) p.rlen = n;
      return n;
    }, (e) => {
      dischargeFd(d);
      throw e;
    }));
    return PENDING;
  }
  dischargeFd(d);
  if (r >= 0) p.rlen = r;
  return r;
};

/** pread/pwrite: the same two ops at an explicit (lo, hi) offset, which the description's cursor
 *  never sees. The offset travels as an ARGUMENT all the way down, because every op here awaits and
 *  a saved-and-restored cursor would be interleaved by a concurrent call on the same fd. */
function atOffset(p, k, which) {
  const d = p.fds.get(p.ctl[A0]);
  if (!d) return -EBADF;
  // LOAD-BEARING: unlike `HANDLERS.write` this never tests `ops.write` before calling it, so
  // without the kind guard `pwrite` on a /proc fd is a TypeError escaping the dispatcher.
  if (d.kind !== F_FILE && d.kind !== F_SYNTH && d.kind !== F_TMP) return -ESPIPE;
  if (d.kind === F_SYNTH && which === "write") return -EROFS;
  const length = p.ctl[A1] | 0;
  if (length < 0 || length > MAX_INLINE) return -EINVAL;
  const offset = Number(unpackI64(p.ctl[A2], p.ctl[A3]));
  if (!Number.isSafeInteger(offset) || offset < 0) return -EINVAL;
  const ops = KIND_OPS[d.kind];
  const charged = chargeFd(d);
  if (charged < 0) return charged;
  const r = which === "read"
    ? ops.read(d, p, DATA_OFF, length, offset)
    : ops.write(d, p.bytes, DATA_OFF, length, p, offset);
  if (isParked(r)) {
    // No kind parks on a positional call; named rather than left to fall through (see isParked).
    dischargeFd(d);
    return -EINVAL;
  }
  if (r && typeof r.then === "function") {
    k.later(p, () => r.then((n) => {
      dischargeFd(d);
      if (which === "read" && n >= 0) p.rlen = n;
      return n;
    }, (e) => {
      dischargeFd(d);
      throw e;
    }));
    return PENDING;
  }
  dischargeFd(d);
  if (which === "read" && r >= 0) p.rlen = r;
  return r;
}

HANDLERS.pread = (p, k) => atOffset(p, k, "read");
HANDLERS.pwrite = (p, k) => atOffset(p, k, "write");

/** seek. SEEK_SET and SEEK_CUR answer on the dispatch thread; SEEK_END needs the file's current
 *  extent, which a description does not hold. */
const seekTo = (p, d, next) => {
  if (!Number.isSafeInteger(next) || next < 0) return -EINVAL;
  d.pos = next;
  // r0 and r1 together are an i64 return; the error sentinel is r1 === -1 (docs/ABI.md).
  const [lo, hi] = packI64(next);
  p.r1 = hi;
  return lo;
};

HANDLERS.seek = (p, k) => {
  const d = p.fds.get(p.ctl[A0]);
  if (!d) return -EBADF;
  if (d.kind !== F_FILE && d.kind !== F_SYNTH && d.kind !== F_TMP) return -ESPIPE;
  const offset = Number(unpackI64(p.ctl[A1], p.ctl[A2]));
  const whence = p.ctl[A3] | 0;
  if (whence === SEEK_SET) return seekTo(p, d, offset);
  if (whence === SEEK_CUR) return seekTo(p, d, d.pos + offset);
  if (whence !== SEEK_END) return -EINVAL;
  // A generated file's extent is the snapshot it already holds, so SEEK_END needs no round trip.
  if (d.kind === F_SYNTH) return seekTo(p, d, d.bytes.length + offset);
  // A tmpfs extent is known synchronously, but ONLY for a file: a directory has no blob entry and
  // asking its size throws FsError out of a handler the dispatcher does not wrap.
  if (d.kind === F_TMP) {
    if (d.type !== FILE) return -EISDIR;
    try {
      return seekTo(p, d, d.fs.size(d.ino) + offset);
    } catch (error) {
      return errnoOfFsError(error);
    }
  }
  // `d` is captured, not re-resolved: the cursor belongs to the description, which dup/dup2 alias.
  k.later(p, async () => {
    const end = await k.store.endFd(d);
    if (end < 0) return end;
    return seekTo(p, d, end + offset);
  });
  return PENDING;
};

/** fstat on an fd. It reads the blob, so it answers through later(): the committed size alone — all
 *  a synchronous fstat could answer — reports 8 for a file a successful 4-byte `pwrite` at offset 8
 *  just made 12 bytes long. */
HANDLERS.fstat = (p, k) => {
  const d = p.fds.get(p.ctl[A0]);
  if (!d) return -EBADF;
  // A generated file's size is the snapshot's length, which is final.
  if (d.kind === F_SYNTH) return writeStat(p, { ...d.info, size: d.bytes.length }, d.dev);
  // A tmpfs answers from its own table; the CURRENT size, not the one recorded at open.
  if (d.kind === F_TMP) {
    try {
      return writeStat(p, { ...d.fs.vfs.fstat(d.ino), dev: d.dev }, d.dev);
    } catch (error) {
      return errnoOfFsError(error);
    }
  }
  if (d.kind !== F_FILE) return -EINVAL;
  if (!k.store || !k.store.vfs) return -EIO;
  k.later(p, async () => {
    const info = await k.store.statFd(d);
    if (typeof info === "number") return info;
    return writeStat(p, info);
  });
  return PENDING;
};

HANDLERS.ftruncate = (p, k) => {
  const d = p.fds.get(p.ctl[A0]);
  if (!d) return -EBADF;
  // The size is parsed BEFORE any kind branch, so a bad argument is EINVAL for every kind.
  const size = Number(unpackI64(p.ctl[A1], p.ctl[A2]));
  if (!Number.isSafeInteger(size) || size < 0) return -EINVAL;
  if (d.kind === F_TMP) {
    if (d.type !== FILE) return -EINVAL;
    // Synchronous, and the ops row has already turned any FsError into an errno.
    return KIND_OPS[F_TMP].truncate(d, size);
  }
  if (d.kind !== F_FILE || d.type !== FILE) return -EINVAL;
  const ops = KIND_OPS[d.kind];
  if (!ops.truncate) return -ENOSYS;
  return settle(k, p, ops.truncate(d, size));
};

HANDLERS.dup = (p) => {
  const d = p.fds.get(p.ctl[A0]);
  if (!d) return -EBADF;
  // THE REFERENCE IS TAKEN ONLY IF AN FD IS. Raised before `add`, a table at OPEN_MAX answers
  // -EMFILE with the count permanently one high, so the kind's `close` never fires and a pipe whose
  // writer count never drops leaves its reader parked on an EOF that cannot arrive (constraint 92).
  const fd = p.fds.add(d);
  if (fd < 0) return fd;
  d.refs += 1;
  return fd;
};

HANDLERS.dup2 = (p, k) => {
  const d = p.fds.get(p.ctl[A0]);
  const to = p.ctl[A1] | 0;
  if (!d) return -EBADF;
  if (to < 0) return -EBADF;
  // THE CEILING, CHECKED BEFORE THE CLOSE, so a rejected dup2 does not close the caller's existing
  // fd on the way out. See OPEN_MAX.
  if (to >= OPEN_MAX) return -EMFILE;
  if (to === (p.ctl[A0] | 0)) return to;
  // The close of the fd being replaced may commit a staged generation, so dup2 must WAIT for it:
  // returning first would let the caller write through the new fd while that commit was in flight.
  const closing = p.fds.close(to);
  const install = () => {
    d.refs += 1;
    p.fds.set(to, d);
    return to;
  };
  if (closing && typeof closing.then === "function") {
    k.later(p, () => closing.then(install));
    return PENDING;
  }
  return install();
};

HANDLERS.mkdir = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  return metaOp(p, k, path, (fs, rel, cred) => fs.mkdir(cred, rel, { mode: p.ctl[A0] | 0 }));
};

HANDLERS.rmdir = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  return metaOp(p, k, path, (fs, rel, cred) => fs.rmdir(cred, rel));
};

HANDLERS.unlink = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  return metaOp(p, k, path, (fs, rel, cred) => fs.unlink(cred, rel));
};

HANDLERS.rename = (p, k) => {
  const paths = readTwoPaths(p);
  if (typeof paths === "number") return paths;
  return twoPathOp(p, k, paths, (fs, a, b, cred) => fs.rename(cred, a, b));
};

HANDLERS.symlink = (p, k) => {
  const paths = readTwoPaths(p);
  if (typeof paths === "number") return paths;
  // (target, linkpath). ONLY THE LINKPATH IS RESOLVED: a target may not exist yet.
  return metaOp(p, k, paths[1], (fs, rel, cred) => fs.symlink(cred, paths[0], rel));
};

HANDLERS.link = (p, k) => {
  const paths = readTwoPaths(p);
  if (typeof paths === "number") return paths;
  return twoPathOp(p, k, paths, (fs, a, b, cred) => fs.link(cred, a, b));
};

HANDLERS.chmod = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  return metaOp(p, k, path, (fs, rel, cred) => fs.chmod(cred, rel, p.ctl[A0] | 0));
};

HANDLERS.chown = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  return metaOp(p, k, path, (fs, rel, cred) => fs.chown(
    cred, rel, p.ctl[A0] | 0, p.ctl[A1] | 0));
};

/** Nanoseconds in a (lo, hi) register pair to the MILLISECONDS an inode stores, or null for a time
 *  no `stat` could publish.
 *
 *  BIGINT THROUGHOUT, unlike `truncate`'s `Number(unpackI64(...))`: a current timestamp is about
 *  1.76e18 ns, `Number.isSafeInteger` is false of it, and that guard would refuse every real time.
 *  The division truncates, because `VFS.now()` is milliseconds and sub-millisecond precision has
 *  nowhere to be stored — so `stat` answers the truncated value, not the one that was set. */
function msOfNs(lo, hi) {
  const ns = unpackI64(lo, hi);
  // A pre-epoch time has no representation: `encodeFilestat` writes the time fields with
  // `setBigUint64`, so a negative would read back as ~1.8e19 ns rather than as the time asked for.
  if (ns < 0n) return null;
  const ms = Number(ns / 1000000n);
  return Number.isSafeInteger(ms) ? ms : null;
}

/**
 * utimes(path, atime_ns, mtime_ns) -> 0. The VFS has journalled and replayed `OP.UTIMES` since M2a;
 * this is the route to it.
 *
 * EACH REFUSAL, SEPARATELY: ENOENT a path with a missing component · EROFS a read-only mount, which
 * `metaOp` decides before the filesystem is asked, and `SynthFS` refuses a second time on its own
 * (constraint 28's two layers) · EACCES no write permission on the inode, which is what
 * `VFS.utimes` requires · EINVAL a time the inode cannot hold.
 *
 * There is no `UTIME_NOW` to interpret — see `SYS_utimes` in src/abi.mjs for why "now" is the
 * caller's value, and `utimesNow` in src/libos/syscall.mjs for the one place it is computed.
 */
HANDLERS.utimes = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  const atime = msOfNs(p.ctl[A0], p.ctl[A1]);
  const mtime = msOfNs(p.ctl[A2], p.ctl[A3]);
  if (atime === null || mtime === null) return -EINVAL;
  return metaOp(p, k, path, (fs, rel, cred) => fs.utimes(cred, rel, atime, mtime));
};

HANDLERS.truncate = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  const size = Number(unpackI64(p.ctl[A0], p.ctl[A1]));
  if (!Number.isSafeInteger(size) || size < 0) return -EINVAL;
  if (!k.store || !k.store.vfs) return -EIO;
  // `truncate` resolves its own path rather than going through metaOp, so the mount lookup is made
  // here by hand: without it `truncate("/proc/1/status")` answers ENOENT about a readable file.
  // `HANDLERS.open`'s rule applies — the decision is taken inside the crossing walk, because it is
  // the call that follows the link and so the call that chooses the mount (constraint 329).
  const decision = atPath(p, k, path, (mount, rel) => {
    if (mountReadOnly(k, mount)) return -EROFS;
    return mount.fs.openDecision(credOf(p), rel, { wantW: true });
  });
  if (typeof decision === "number") return decision;
  /* A GENERATED FILESYSTEM REACHES HERE FOR EXACTLY ONE ROW NOW. `openDecision` with `wantW` used
   * to throw on all of them, which made this guard unreachable and said so; `/dev/null` is a sink
   * and takes a write-open, so `truncate("/dev/null")` arrives here and is refused — correctly,
   * because the lines below hand the decision to the blob store and a synthetic decision has no
   * blob. The guard was right before it was reachable. */
  if (decision.synth) return -EROFS;
  // A path truncate is an open, a truncate and a close, so the COW rule has one implementation.
  k.later(p, async () => {
    const d = await k.store.openFd(decision);
    if (typeof d === "number") return d;
    const r = await k.store.truncateFd(d, size);
    if (r < 0) {
      await k.store.closeFd(d);
      return r;
    }
    return k.store.closeFd(d);
  });
  return PENDING;
};

/** A stat record, with the size rendered by the ONE thing that renders it. An append in the
 *  committed generation is in the file before the metadata names it, so answering from the metadata
 *  alone makes `stat` and `fstat` disagree by those bytes. */
function statRecord(p, k, info, mount) {
  const dev = mount ? mount.dev : 0;
  // A generated filesystem's size is already final. `store.sizeOf` resolves an inode against the
  // blob store's handle rows, where a generated inode could collide with a real one's row.
  if (mount && mount.fs !== k.store.vfs) return writeStat(p, info, dev);
  const sized = k.store.sizeOf(info);
  if (sized && typeof sized.then === "function") {
    k.later(p, async () => {
      const r = await sized;
      return typeof r === "number" ? r : writeStat(p, r, dev);
    });
    return PENDING;
  }
  return writeStat(p, sized, dev);
}

HANDLERS.stat = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  return metaRead(p, k, path, (fs, rel, cred, mount) =>
    statRecord(p, k, fs.stat(cred, rel), mount));
};

HANDLERS.lstat = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  return metaRead(p, k, path, (fs, rel, cred, mount) =>
    statRecord(p, k, fs.lstat(cred, rel), mount));
};

HANDLERS.readlink = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  return metaRead(p, k, path, (fs, rel, cred) => {
    const target = fs.readlink(cred, rel);
    return replyBytes(p, new TextEncoder().encode(target));
  });
};

/** The mount types whose answer to `realpath` is a STRING TRANSFORM, because they cannot hold a
 *  symlink at all: `SynthFS.stat` throws EIO on a LINK rather than following one, and `procfs`
 *  publishes a plain file where Linux has a symlink. DATA, so a new generated filesystem is a row.
 *
 *  A MOUNT THAT IS NOT HERE AND HAS NO `realpath` OF ITS OWN IS REFUSED, not answered lexically:
 *  `TmpFS` forwards `symlink` to a real VFS, so a lexical answer for a path under `/tmp` would be
 *  the wrong path returned with no error — the one outcome worse than -ENOSYS. ENOSYS and not
 *  ENOTSUP, because that is already this file's answer for an operation a kind does not carry
 *  (`ftruncate`, `perform`). */
const LEXICAL_REALPATH = Object.freeze([FS_PROC, FS_DEV, FS_PROVIDER]);

/**
 * realpath(path) -> the canonical path in the byte region, length in r0. A byte region and not a
 * register, for the reason `readlink` uses one.
 *
 * EACH REFUSAL, SEPARATELY: ENOENT a missing component · EACCES no execute on a directory in the
 * walk · ELOOP more than `MAX_LINKS` hops · ENOSYS a mount that can hold a symlink and has no
 * canonicalizer · EOVERFLOW a canonical path past MAX_INLINE.
 *
 * A CROSSING IS CONTINUED HERE LIKE ANY OTHER, through `metaRead`'s walk (constraint 329): the
 * VFS hands back an absolute target rather than canonicalizing a path it does not own, and the
 * mount it lands on answers — which for a provider is the lexical branch below, so `realpath` and
 * `stat` agree about where a link goes instead of one crossing and the other refusing.
 *
 * WHAT IS NOT REACHED BY THAT IS A LINK UNDER `/tmp`. The ENOSYS below is taken BEFORE the
 * filesystem is called, so nothing is ever asked to cross, and that is correct rather than a gap:
 * a lexical answer for a path under `/tmp` is the wrong path with no error. Measured in
 * `bench/m3-fs/program.mjs`'s `crossmount`, which asserts the ENOSYS by name.
 */
HANDLERS.realpath = (p, k) => {
  const path = readPath(p);
  if (typeof path === "number") return path;
  return metaRead(p, k, path, (fs, rel, cred, mount) => {
    // `rel` is already absolute — `resolveMount` made the caller's path absolute against its cwd —
    // so the canonicalizer's own `cwd` default is never consulted.
    if (typeof fs.realpath === "function") {
      return replyBytes(p, new TextEncoder().encode(fs.realpath(cred, rel)));
    }
    if (!LEXICAL_REALPATH.includes(mount.type)) return -ENOSYS;
    /* THE `stat` CHECKS THE ASSUMPTION RATHER THAN TRUSTING IT. It follows the final component, so
     * a generated filesystem that ever grew a symlink answers EIO here instead of letting the
     * lexical path be quietly wrong — and it makes a missing component an ENOENT, which POSIX
     * requires of `realpath` and a string transform alone could not give. */
    fs.stat(cred, rel);
    // `rel` starts at the mount's own root, so the mountpoint goes back on; `normalize` collapses
    // the seam. `joinPath` cannot be used: `rel` is absolute, and joining would discard the prefix.
    return replyBytes(p, new TextEncoder().encode(normalize(`${mount.path}/${rel}`)));
  });
};

/**
 * readdir(fd, cookie) -> packed {u64 ino, u8 type, u8 nlen, u16 pad, char[]} records, next cookie
 * in r1 (docs/ABI.md), each record padded to a 4-byte boundary so the next u64 is aligned.
 *
 * The cookie is an INDEX into the directory's entry list, so a caller that concurrently unlinks
 * gets a shifted iteration.
 */
HANDLERS.readdir = (p, k) => {
  const d = p.fds.get(p.ctl[A0]);
  if (!d) return -EBADF;
  if (d.type !== DIR) return -ENOTDIR;
  const cookie = p.ctl[A1] | 0;
  return dirRead(p, k, d, () => {
    const entries = (d.kind === F_SYNTH || d.kind === F_TMP)
      ? d.fs.listRel(d.rel) : k.store.vfs.listIno(d.ino);
    const encoder = new TextEncoder();
    const out = [];
    let used = 0;
    let index = cookie;
    for (; index < entries.length; index += 1) {
      const entry = entries[index];
      const name = encoder.encode(entry.name);
      if (name.length > NAME_MAX) return -ENAMETOOLONG;
      const size = direntSize(name.length);
      if (used + size > MAX_INLINE) break;
      const record = new Uint8Array(size);
      const dv = new DataView(record.buffer);
      dv.setBigUint64(DE_INO, BigInt(entry.ino), true);
      record[DE_TYPE] = DIRENT_TYPE[entry.type] ?? DT_UNKNOWN;
      record[DE_NLEN] = name.length;
      record.set(name, DIRENT_HEADER);
      out.push(record);
      used += size;
    }
    // A single entry too large for the byte region would loop a caller forever on one cookie.
    // MAX_INLINE against NAME_MAX makes it impossible; asserted because the consequence is a hang.
    if (!out.length && index < entries.length) return -EOVERFLOW;
    const packed = new Uint8Array(used);
    let at = 0;
    for (const record of out) {
      packed.set(record, at);
      at += record.length;
    }
    p.r1 = index;
    return replyBytes(p, packed);
  });
};

/** pty_open() -> master fd in r0, slave fd in r1. The OPENER'S PROCESS GROUP becomes the pty's
 *  foreground group — where the line discipline sends SIGINT — not its pid, because a shell opens
 *  the pty and then puts each pipeline in its own group with `ioctl(TIOCSPGRP)`. */
HANDLERS.pty_open = (p) => {
  const pty = new Pty();
  const master = { kind: F_PTY_M, refs: 1, flags: O_RDWR, pty, inflight: 0 };
  const slave = { kind: F_TTY, refs: 1, flags: O_RDWR, pty, inflight: 0 };
  const mfd = p.fds.add(master);
  if (mfd < 0) return mfd;
  const sfd = p.fds.add(slave);
  if (sfd < 0) {
    // Undo, or the caller leaks an fd it was never told about.
    p.fds.close(mfd);
    return sfd;
  }
  pty.masters = 1;
  pty.slaves = 1;
  pty.fgPgid = p.pgid;
  p.r1 = sfd;
  return mfd;
};

/** The pty behind an fd, or a negative errno; ENOTTY is what makes `isatty()` expressible. */
function ptyOf(p, fd) {
  const d = p.fds.get(fd);
  if (!d) return -EBADF;
  if (d.kind !== F_TTY && d.kind !== F_PTY_M) return -ENOTTY;
  return d;
}

HANDLERS.tty_get = (p) => {
  const d = ptyOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  const record = new Uint8Array(TERMIOS_BYTES);
  encodeTermios(new DataView(record.buffer), 0, d.pty.getTermios());
  return replyBytes(p, record);
};

HANDLERS.tty_set = (p) => {
  const d = ptyOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  const length = Atomics.load(p.ctl, LEN_I32);
  // EXACTLY the record size: a short buffer would decode reserved words out of whatever the SAB
  // last held, and silently change flags the caller never set.
  if (length !== TERMIOS_BYTES) return -EINVAL;
  const view = new DataView(
    p.bytes.buffer, p.bytes.byteOffset + DATA_OFF, TERMIOS_BYTES);
  return d.pty.setTermios(decodeTermios(view, 0));
};

HANDLERS.tty_winsize_get = (p) => {
  const d = ptyOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  const record = new Uint8Array(WINSIZE_BYTES);
  encodeWinsize(new DataView(record.buffer), 0, d.pty.getWinsize());
  return replyBytes(p, record);
};

/** tty_winsize_set(fd, rows, cols) — docs/ABI.md: a set on the MASTER raises SIGWINCH on the
 *  slave's foreground pgrp. The pixel fields are not in that signature and are preserved. */
HANDLERS.tty_winsize_set = (p) => {
  const d = ptyOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  const rows = p.ctl[A1] | 0;
  const cols = p.ctl[A2] | 0;
  if (rows < 0 || cols < 0 || rows > 0xffff || cols > 0xffff) return -EINVAL;
  const had = d.pty.getWinsize();
  return d.pty.setWinsize({ rows, cols, xpixel: had.xpixel, ypixel: had.ypixel });
};

/** ioctl(fd, request, arg) — the two foreground-process-group requests only; docs/ABI.md. */
HANDLERS.ioctl = (p, k) => {
  const d = ptyOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  const request = p.ctl[A1] | 0;
  if (request === TIOCGPGRP) return d.pty.fgPgid;
  if (request !== TIOCSPGRP) return -EINVAL;
  const pgid = p.ctl[A2] | 0;
  if (pgid < 0) return -EINVAL;
  // THE GROUP MUST EXIST AND SHARE THIS SESSION, or a process could point a terminal's foreground
  // group at a group in another session and have Ctrl-C delivered across it.
  if (pgid !== 0) {
    const members = k.table.pgidMembers(pgid);
    if (!members.length) return -ESRCH;
    if (members.some((m) => m.sid !== p.sid)) return -EPERM;
  }
  d.pty.fgPgid = pgid;
  return 0;
};

/* ----------------------------------------------------------------------------------------------
   M7: the window calls. A WINDOW IS A FILE DESCRIPTION, so there are only three of them — creating
   one, destroying one, and changing a field. Everything a window SAYS travels back through
   `read(2)` on the fd, and everything it SHOWS goes out through `write(2)`.
   ---------------------------------------------------------------------------------------------- */

/** A title argument. Unlike `readPath` an EMPTY one is legal — an untitled window is a window —
 *  and a NUL is refused for the reason a path's is: the page would render the rest as text. */
function readTitle(p) {
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length < 0 || length > MAX_INLINE) return -EINVAL;
  if (length === 0) return "";
  const bytes = new Uint8Array(p.bytes.subarray(DATA_OFF, DATA_OFF + length));
  const text = DECODER.decode(bytes);
  if (text.includes("\0")) return -EINVAL;
  if (text.length > NAME_MAX) return -ENAMETOOLONG;
  return text;
}

/** The window behind an fd, or a negative errno. EBADF for no fd and EINVAL for an fd on something
 *  that is not a window — not ENOTTY, which `isatty` has taken to mean "not a terminal". */
function winOf(p, fd) {
  const d = p.fds.get(fd);
  if (!d) return -EBADF;
  if (d.kind !== F_WIN) return -EINVAL;
  return d;
}

/**
 * win_create(w, h, owner, flags, x, y, title bytes) -> fd in r0, winid in r1.
 *
 * TWO RETURNS, because the fd is what the process waits on and the winid is what another process
 * names to parent a window onto this one. A winid alone would leave a process with two windows
 * unable to be woken by both (constraint 42); an fd alone would make cross-process ownership
 * inexpressible, which is the gap MILESTONES' ordering correction names.
 */
HANDLERS.win_create = (p, k) => {
  const title = readTitle(p);
  if (typeof title === "number") return title;
  const win = k.wins.create(p.pid, {
    title,
    w: p.ctl[A0] | 0,
    h: p.ctl[A1] | 0,
    owner: p.ctl[A2] | 0,
    x: p.ctl[A4] | 0,
    y: p.ctl[A5] | 0,
  });
  if (typeof win === "number") return win;
  const description = { kind: F_WIN, refs: 1, flags: O_RDWR, win, inflight: 0 };
  const fd = p.fds.add(description);
  if (fd < 0) {
    // Undo, or the caller is told -EMFILE and a frame appears on screen that nothing holds.
    k.wins.destroyTree(win.id);
    return fd;
  }
  p.r1 = win.id;
  return fd;
};

/**
 * win_destroy(fd) -> the number destroyed in r0, their winids as u32 in the byte region.
 *
 * THE LIST IS THE POINT. Destroying a parent destroys its children, so one call closes several
 * windows, and a caller that had to infer which ones would keep fds for windows the kernel has
 * forgotten. The caller's own fd is closed here too: a window is a file description, and destroying
 * the thing an fd describes while leaving the fd open is the desynchronisation this call exists to
 * avoid.
 */
HANDLERS.win_destroy = (p, k) => {
  const fd = p.ctl[A0] | 0;
  const d = winOf(p, fd);
  if (typeof d === "number") return d;
  const ids = k.wins.destroyTree(d.win.id);
  p.fds.close(fd);
  const record = new Uint8Array(ids.length * 4);
  const dv = new DataView(record.buffer);
  ids.forEach((id, i) => dv.setUint32(i * 4, id >>> 0, true));
  const wrote = replyBytes(p, record);
  if (wrote < 0) return wrote;
  // r0 is the COUNT and `rlen` the byte length: a caller reading r0 as "how many windows went"
  // must not have to divide by a record size it was never told.
  return ids.length;
};

/** win_set(fd, what, …) — WIN_SET_TITLE takes the title in the byte region, WIN_SET_BOX takes
 *  (x, y, w, h) in a2..a5. One call with a selector, because every case is "change a field of this
 *  window" and the kernel's answer is the same post to the page. */
HANDLERS.win_set = (p, k) => {
  const d = winOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  if (d.win.destroyed) return -EHOSTGONE;
  const what = p.ctl[A1] | 0;
  if (what === WIN_SET_TITLE) {
    const title = readTitle(p);
    if (typeof title === "number") return title;
    d.win.title = title;
    k.post({ t: "win-title", win: d.win.id, title });
    return 0;
  }
  if (what === WIN_SET_BOX) {
    const box = { x: p.ctl[A2] | 0, y: p.ctl[A3] | 0, w: p.ctl[A4] | 0, h: p.ctl[A5] | 0 };
    if (box.w < 0 || box.h < 0) return -EINVAL;
    // REQUESTED, not applied: the page owns the clamp (src/wm/window.mjs) and reports back what it
    // did, so the kernel's recorded box is never a geometry no frame ever had.
    k.post({ t: "win-box", win: d.win.id, ...box });
    return 0;
  }
  if (what === WIN_SET_MODAL) {
    const scope = p.ctl[A2] | 0;
    const mode = p.ctl[A3] | 0;
    // BOTH AXES OR NEITHER, and the rules live in `WinMgr.setModal` — the file that NAMES the
    // scopes. The bounds and the ownerless refusal were spelled out here as `scope === 1 || scope
    // === 2`, which is the enum's order copied into a second place (constraint 234).
    const set = k.wins.setModal(d.win, scope, mode);
    if (set < 0) return set;
    k.post({ t: "win-modal", win: d.win.id, scope, mode });
    return 0;
  }
  /* M14's two. THE RULES LIVE IN `WinMgr`, for the reason the modality rules do: this file reads
   * registers and that one owns the window table. Both answer the state or role they SETTLED ON
   * rather than 0, because neither is always the one asked for — restoring a minimized window
   * gives back what it was, which is `SW_RESTORE` and what a taskbar button needs. */
  if (what === WIN_SET_STATE) {
    return k.wins.setState(d.win, p.ctl[A2] | 0);
  }
  if (what === WIN_SET_ROLE) {
    return k.wins.setRole(d.win, p.ctl[A2] | 0);
  }
  /* M19's cursor, and the rules live in `WinMgr` for M14's two reasons again: the bound is
   * `WCUR_MAX`, which that file names, so a `want <= 7` written here would be the second copy of a
   * closed enum (constraint 234). 0 and not the value set — unlike the two above it, a cursor is
   * always the one asked for, because the kernel refuses every other value. */
  if (what === WIN_SET_CURSOR) {
    return k.wins.setCursor(d.win, p.ctl[A2] | 0);
  }
  // A selector nobody implements is -EINVAL, never 0: a caller checking the return would read a
  // no-op as a successful change.
  return -EINVAL;
};

/**
 * win_raise(fd) -> 0, or -EPERM with the blocker named to the page.
 *
 * THE KERNEL DECIDES, which is the whole of M9: a page that owned the stack could be asked to put
 * a window above the modal that blocks it, and would. The refusal is -EPERM and not -EBUSY: a
 * blocked raise is not a transient to retry, it is a rule — the window stays where it is until the
 * modal above it is answered.
 */
HANDLERS.win_raise = (p, k) => {
  const d = winOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  if (d.win.destroyed) return -EHOSTGONE;
  const blocker = k.wins.raise(d.win);
  if (blocker) return -EPERM;
  return 0;
};

/**
 * win_surface(fd, w, h) -> 0, or an errno. THE KERNEL ALLOCATES THE SURFACE, which is what lets it
 * account and revoke one (`docs/DECISIONS.md` D31). The process is handed nothing: it draws by
 * sending a display list, because a transferred `OffscreenCanvas` cannot reach a process that is
 * parked in the very call that would carry it (constraint 219).
 *
 * The size is in DEVICE PIXELS and the process chooses it. The page's frame is CSS pixels at some
 * device-pixel ratio, so a program that wants one surface pixel per device pixel asks `win_set`
 * for a box and reads the cell geometry back — it is not this call's business to guess.
 */
HANDLERS.win_surface = (p, k) => {
  const d = winOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  if (d.win.destroyed) return -EHOSTGONE;
  return k.wins.surface(d.win, p.ctl[A1] | 0, p.ctl[A2] | 0);
};

/**
 * M23's NEGATIVE CONTROL, boot-gated on bench=1: forward a `DOBJ_BITMAP` payload `decodeBitmap`
 * refuses, instead of answering -EBADMSG.
 *
 * SCOPED TO THE BYTES AND NOT TO THE FD. The fd is still resolved and the format still fetched, so
 * EBADF, EINVAL and ENOTSUP are unmoved and a WELL-FORMED blit still draws its pixels — which is
 * what makes this a control about validation alone (`CLAUDE.md`: a control moves a NAMED subset).
 * `src/wm/surface.mjs` then counts the corrupt payload as an unbacked blit, because the renderer's
 * own `decodeBitmap` is the second line of the same argument and must not be the first.
 */
let blitValidated = true;

export function setBlitValidated(on) {
  blitValidated = !!on;
}

/**
 * win_draw(fd, nops) -> 0, with the ops in the byte region. ONE SYSCALL PER BATCH: a call per
 * operation would make a 2,000-op frame 2,000 round trips, and M0 measured a round trip at ~100 µs.
 *
 * The ops are NOT interpreted here. The kernel counts them, charges them to the window and
 * forwards the bytes; `src/wm/surface.mjs` is the one renderer, so the colour encoding and the op
 * vocabulary have exactly one reading. A kernel that drew would be a kernel that owned a canvas.
 *
 * THREE OPS ARE THE EXCEPTION AND ALL THREE ARE VALIDATION, NOT RENDERING: a text run must be
 * whole, a clip must leave something to draw on, and a blit's fd must name a whole bitmap. Each is
 * a batch the page could not refuse without drawing something wrong first.
 */
HANDLERS.win_draw = (p, k) => {
  const d = winOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  const nops = p.ctl[A1] | 0;
  /* THE REGION IS THE BOUND, AND THIS WAS THE ONE HANDLER THAT DID NOT CHECK IT. Every sibling
   * refuses a length outside `0 < len <= MAX_INLINE`; this one checked only that the length
   * matched the declared op count, and `subarray` CLAMPS rather than throwing — so `nops = 3000`
   * with a matching length passed the equality, the kernel charged 2,043.875 ops, the page
   * replayed 2,043 ops of whatever the region last held, and the caller was told 0. Constraint 9
   * is the rule and `DL_MAX_OPS` is its arithmetic for this call. */
  if (nops <= 0 || nops > DL_MAX_OPS) return -EINVAL;
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length <= 0 || length > MAX_INLINE) return -EINVAL;
  // EXACTLY the ops the caller declared. A short buffer would have the page replay whatever the
  // region last held, and a long one would silently drop the tail — the same rule the window event
  // read applies in the other direction.
  if (length !== nops * DLOP_BYTES) return -EINVAL;
  const region = p.bytes.subarray(DATA_OFF, DATA_OFF + length);
  /* A TEXT RUN MUST BE WHOLE, and this is the one place that can say so before anything is drawn.
   *
   * `DL_TEXT` declares a byte length and `DL_TEXT_DATA` records carry it; a header whose data is
   * missing or short would reach the page as HALF A STRING, and half a filename reads as a
   * filename — there is nothing downstream that could tell it from the real one. So the batch is
   * refused whole rather than drawn partially (constraint 293). `textOfOps` is the same codec the
   * renderer uses, so the kernel is not forming a second opinion about the encoding.
   *
   * A CLIP MUST LEAVE SOMETHING TO DRAW ON, for the same reason and with the same shape of
   * failure. `DL_CLIP` is the one op that outlives itself, so every op after an empty clip draws
   * nowhere: the batch is charged, the caller is told 0, and the reader sees a window that went
   * blank. A canvas clipped to an empty region raises nothing, so there is no layer below this one
   * that could report it — the program cannot tell "I clipped to nothing" from "I drew and nothing
   * showed". Refused whole, like a half-written text run.
   *
   * It is the only interpretation the kernel does of a display list, and it is validation rather
   * than rendering: `src/wm/surface.mjs` is still the one renderer. */
  const decoded = decodeDrawOps(region, region.length);
  /* THE BLIT PAYLOADS THIS BATCH NAMES, fd -> a COPY of the data object's `DOBJ_BITMAP` bytes.
   *
   * BUILT DURING VALIDATION AND NOT AFTER IT, because resolving the fd IS the validation: there is
   * no cheaper way to learn that fd 7 holds a whole bitmap than to decode the bitmap fd 7 holds.
   * Null until the first blit, so a batch with no image allocates nothing — which is every batch
   * every program sent before M23.
   *
   * NOT A COPY, WHICH IS THE OPPOSITE OF `WinMgr.draw`'S RULE FOR THE REGION, and the difference is
   * where the bytes live. The region is the CALLER'S SAB, which the caller may overwrite the
   * instant its call is answered. A payload is kernel heap, and `DataMgr.set` allocates a fresh
   * array and REPLACES the map entry rather than writing into the held one — so a rewrite after
   * this call cannot reach a view taken before it, and a `slice` here would copy up to
   * `DOBJ_MAX_BYTES` per blit per repaint for nothing. If `set` ever came to write in place, this
   * is the line that breaks. */
  let blits = null;
  for (let i = 0; i < decoded.length; i += 1) {
    const op = decoded[i].op;
    /* A BLIT'S FD IS RESOLVED HERE, BEFORE ANYTHING IS DRAWN, and each way it can be wrong answers
     * its OWN errno — `objOf` for the fd (EBADF for none, EINVAL for an fd on something that is
     * not a data object), `DataMgr.fetch` for the format (ENOTSUP for an object that never offered
     * a bitmap, ENOENT for one that offered and never wrote it), and `decodeBitmap` for the bytes
     * (EBADMSG). A single "it refused" would pass for a program that blitted a FILE descriptor
     * (`CLAUDE.md`: assert each refusal's errno separately).
     *
     * `fetch` AND NOT A SECOND READER of the payload map: it is the one definition of "these bytes,
     * by format", it already owns those two errnos, and it charges the read to the object's own
     * `gets` — which is honest, because this is a read.
     *
     * THE KERNEL LEARNS NOTHING ABOUT IMAGE FORMATS HERE. `decodeBitmap` checks a header against a
     * length and nothing else; a PNG decoder in the only privileged realm in the system is the
     * direction M6 exists to reverse, and `bench/m23-blit/` is the measurement that a process can
     * do it instead. */
    if (op === DL_BLIT) {
      const fd = blitFdOf(decoded[i]);
      /* ONCE PER FD PER BATCH, and that is not only a saving. A payload cannot change mid-batch —
       * nothing in this loop yields — so a second resolution of the same fd could only ever reach
       * the same answer, while `DataMgr.fetch` charges each one to the object's `gets`. A sprite
       * drawn 2,000 times in one frame would otherwise read as 2,000 reads of its payload, and a
       * count that says that is a count nobody can use. */
      if (blits && blits.has(fd)) continue;
      const desc = objOf(p, fd);
      if (typeof desc === "number") return desc;
      const got = k.data.fetch(desc.obj, DOBJ_BITMAP);
      if (typeof got === "number") return got;
      /* `got.bytes` IS THE WHOLE PAYLOAD and not a window into it: `fetch`'s offset defaults to 0,
       * and `decodeBitmap` asserts the length EXACTLY, so a partial fetch would be refused rather
       * than blitted short. */
      if (blitValidated && !decodeBitmap(got.bytes)) return -EBADMSG;
      if (!blits) blits = new Map();
      blits.set(fd, got.bytes);
      continue;
    }
    if (op === DL_TEXT) {
      const got = textOfOps(decoded, i);
      if (!got) return -EINVAL;
      i += got.records - 1;
      continue;
    }
    // A DATA RECORD WITH NO HEADER is the same defect seen from the other end: a well-formed run
    // is skipped past above, so reaching one here means the header is missing.
    if (op === DL_TEXT_DATA) return -EINVAL;
    if (op === DL_CLIP) {
      /* A RESET CARRIES NO RECTANGLE and a0..a3 are ignored (`DLC_RESET`), so validating them as
       * one would refuse the only op whose arguments mean nothing — a program that resets with a
       * zeroed rect is the normal case.
       *
       * THE TEST IS INTERSECTION, NOT CONTAINMENT. A viewport flush against the bottom edge names
       * a rectangle that runs past it and still clips to a non-empty region, and a list scrolled
       * to a negative offset names a negative y; only a degenerate side or a rectangle wholly off
       * the surface clips to nothing. SURFACE px against the surface's own extent — the frame's
       * CSS box is a different unit and would refuse an honest clip (constraint 248).
       *
       * A WINDOW WITH NO SURFACE IS NOT CHECKED HERE. `WinMgr.draw` refuses that batch and counts
       * the refusal; deciding it twice is how the two come to disagree about `refusedDraws`. */
      const s = d.win.surface;
      if (s && (decoded[i].flags & DLC_RESET) === 0) {
        const { a0: x, a1: y, a2: w, a3: h } = decoded[i];
        if (w <= 0 || h <= 0) return -EINVAL;
        if (x >= s.w || y >= s.h || x + w <= 0 || y + h <= 0) return -EINVAL;
      }
    }
  }
  return k.wins.draw(d.win, region, blits);
};

/**
 * win_items(fd) -> how many rows this window now publishes, with the rows in the byte region.
 *
 * THE LIST IS REPLACED WHOLE, and an EMPTY region withdraws it — which is the one thing a program
 * that is shutting down needs and the reason a zero length is not -EINVAL here as it is for a
 * draw. A jump list that outlived the window it describes would be a menu of commands nothing can
 * carry out.
 *
 * THE DECODE IS THE VALIDATION. `decodeWinItems` refuses a list whole rather than per row — a
 * shell that drew the rows it could parse would show a desktop missing an icon and say nothing —
 * so a malformed region is -EINVAL and the window keeps the list it had.
 */
HANDLERS.win_items = (p, k) => {
  const d = winOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  if (d.win.destroyed) return -EHOSTGONE;
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length < 0 || length > MAX_INLINE) return -EINVAL;
  if (length === 0) return k.wins.items(d.win, []);
  /* A COPY, AND `readTitle` MAKES ONE FOR THE SAME REASON: `TextDecoder.decode` REFUSES a view
   * onto a SharedArrayBuffer — "The provided ArrayBufferView value must not be shared" — and the
   * byte region is exactly that. Measured the first time this call carried a label: the throw
   * reached `handle()`, which turned it into a kernel PANIC, and every syscall after it answered
   * -EIO. The decoder also guards itself (`decodeWinItems` slices each label), so the copy here is
   * the cheap one: one allocation per call instead of one per row. */
  const region = new Uint8Array(p.bytes.subarray(DATA_OFF, DATA_OFF + length));
  const rows = decodeWinItems(region, length);
  if (rows === null) return -EINVAL;
  return k.wins.items(d.win, rows);
};

/**
 * win_menu(fd, x, y, item bytes) -> how many rows the menu the shell opened has.
 *
 * `x`/`y` ARE SURFACE px — the unit the `WEV_POINTER` that asked for the menu already carried
 * (constraint 223), which is what makes a right-click's own coordinates passable straight through.
 * NOT device px: that is `win_surface`'s unit and a surface is not obliged to be the client box.
 * The page converts with `Surface.clientAt`, the declared inverse of the `pointAt` that produced
 * the point, so neither side restates the ratio.
 *
 * THE SAME CODEC AS `win_items`, deliberately: `decodeWinItems` is the one definition of a row, so
 * a menu row and a jump-list row cannot come to disagree about the record, and the decode is again
 * the validation — a malformed region is refused WHOLE rather than drawn as far as it parsed.
 *
 * A ZERO-LENGTH REGION IS NOT A WITHDRAWAL HERE, which is the one place this call parts from
 * `win_items`: a menu is transient and there is nothing to withdraw, so `wins.menu` answers -ENOENT
 * and the distinction between "my list was empty" and "my bytes were wrong" survives to the caller.
 * The empty case is NOT branched on here — `decodeWinItems` answers `[]` for a zero length and the
 * one refusal lives beside the cap it belongs with (`src/kernel/wins.mjs`), so an in-process caller
 * gets the same errno as a syscall.
 */
HANDLERS.win_menu = (p, k) => {
  const d = winOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  if (d.win.destroyed) return -EHOSTGONE;
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length < 0 || length > MAX_INLINE) return -EINVAL;
  // A COPY, for `win_items`' measured reason: `TextDecoder.decode` REFUSES a view onto a
  // SharedArrayBuffer, and the throw reaches `handle()` as a kernel PANIC.
  const region = new Uint8Array(p.bytes.subarray(DATA_OFF, DATA_OFF + length));
  const rows = decodeWinItems(region, length);
  if (rows === null) return -EINVAL;
  return k.wins.menu(d.win, p.ctl[A1] | 0, p.ctl[A2] | 0, rows);
};

/* ----------------------------------------------------------------------------------------------
   M10: the typed data object. FIVE CALLS — create, set, get, offer, open — and the two gestures a
   desktop is made of are both built from them: the clipboard is `offer` to one destination and
   `open` from it, and a drag is `offer` to the other (`src/kernel/dataobj.mjs`, constraint 240).

   `clipboard_read` and `clipboard_write` are NOT here and are deleted from docs/ABI.md: a clipboard
   call taking bytes with no format tag is the ABI defect this milestone exists to fix.
   ---------------------------------------------------------------------------------------------- */

/** The object behind an fd, or a negative errno. EBADF for no fd and EINVAL for an fd on something
 *  that is not a data object — `winOf`'s rule, for the same reason. */
function objOf(p, fd) {
  const d = p.fds.get(fd);
  if (!d) return -EBADF;
  if (d.kind !== F_DATA) return -EINVAL;
  return d;
}

/** One F_DATA description, installed at the lowest free fd. The object's reference is already the
 *  caller's — `create` and `openFrom` each hand one over — so a failure to seat it RELEASES rather
 *  than leaking the payload for the life of the kernel. */
function seatObject(p, k, obj) {
  const fd = p.fds.add({ kind: F_DATA, refs: 1, flags: O_RDWR, obj, inflight: 0 });
  if (fd < 0) {
    k.data.stats.opensLost += 1;
    k.data.release(obj);
    return fd;
  }
  return fd;
}

/**
 * dataobj_create(offerMask) -> fd, with the mask the kernel settled on in r1.
 *
 * THE MASK COMES BACK because the kernel may narrow it: every bit outside the format table is
 * dropped, and M10's negative control forces TEXT alone. A program told only "ok" would believe it
 * had offered an image.
 */
HANDLERS.dataobj_create = (p, k) => {
  const obj = k.data.create(p.pid, p.ctl[A0] | 0);
  if (typeof obj === "number") return obj;
  const fd = seatObject(p, k, obj);
  if (fd < 0) return fd;
  p.r1 = obj.offer;
  return fd;
};

/**
 * dataobj_set(fd, format, flags) -> bytes written, with the payload in the byte region.
 *
 * AN EMPTY WRITE IS LEGAL and means "this format is present and empty", which is not the same as a
 * format that was offered and never written (-ENOENT on a get). A length outside the region is
 * -EINVAL, which is constraint 9 and the bound `win_draw` was missing.
 */
HANDLERS.dataobj_set = (p, k) => {
  const d = objOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length < 0 || length > MAX_INLINE) return -EINVAL;
  const flags = p.ctl[A2] | 0;
  // A flag nobody implements is -EINVAL, never ignored: a caller that passed a bit expecting
  // behaviour must not be told the write succeeded as if it had none.
  if (flags & ~DOBJ_F_APPEND) return -EINVAL;
  return k.data.set(d.obj, p.ctl[A1] | 0, p.bytes.subarray(DATA_OFF, DATA_OFF + length), flags);
};

/**
 * dataobj_get(fd, format, offset) -> the bytes in this chunk, with the format's TOTAL length in r1.
 *
 * THE TOTAL IS THE SECOND RETURN, so a payload larger than one byte region is read by looping on an
 * offset rather than by a program guessing. r0 is capped at MAX_INLINE and the libos does the loop.
 */
HANDLERS.dataobj_get = (p, k) => {
  const d = objOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  const got = k.data.fetch(d.obj, p.ctl[A1] | 0, p.ctl[A2] | 0);
  if (typeof got === "number") return got;
  const chunk = got.bytes.subarray(0, Math.min(got.bytes.length, MAX_INLINE));
  const wrote = replyBytes(p, chunk);
  if (wrote < 0) return wrote;
  p.r1 = got.total;
  return chunk.length;
};

/**
 * dataobj_offer(fd, where, winfd, effects) -> 0.
 *
 * PUBLISHING IS WHAT SEALS AN OBJECT. From here on `dataobj_set` answers -EPERM, because two
 * processes reading one object must not be shown different bytes (constraint 242).
 *
 * `DOBJ_WHERE_DROP` IS REFUSED BY NAME: a drop is where an object is opened FROM, never a place to
 * publish to, and one enum for both directions is what lets each call say which half it serves.
 */
HANDLERS.dataobj_offer = (p, k) => {
  const d = objOf(p, p.ctl[A0]);
  if (typeof d === "number") return d;
  const where = p.ctl[A1] | 0;
  if (where === DOBJ_WHERE_CLIPBOARD) return k.data.toClipboard(d.obj);
  if (where === DOBJ_WHERE_DRAG) {
    const w = winOf(p, p.ctl[A2]);
    if (typeof w === "number") return w;
    if (w.win.destroyed) return -EHOSTGONE;
    return k.data.beginDrag(d.obj, w.win, p.ctl[A3] | 0);
  }
  return -EINVAL;
};

/**
 * dataobj_open(where, winfd) -> fd, with the object's offer mask in r1.
 *
 * THE OFFER COMES BACK WITH THE FD, so a program that pasted can ask "is there an image in this?"
 * without a call per format — the same word a drop event carries in `c`.
 *
 * `DOBJ_WHERE_DRAG` is refused by name, for the reason `offer` refuses DROP.
 */
HANDLERS.dataobj_open = (p, k) => {
  const where = p.ctl[A0] | 0;
  let win = null;
  if (where === DOBJ_WHERE_DROP) {
    const w = winOf(p, p.ctl[A1]);
    if (typeof w === "number") return w;
    win = w.win;
  } else if (where !== DOBJ_WHERE_CLIPBOARD) {
    return -EINVAL;
  }
  const obj = k.data.openFrom(where, win);
  if (typeof obj === "number") return obj;
  const fd = seatObject(p, k, obj);
  if (fd < 0) return fd;
  p.r1 = obj.offer;
  return fd;
};

/**
 * The parked `poll` calls. Constraint 42: `poll()` is the single wait primitive over fds, because a
 * process has one futex word and one outstanding call.
 *
 * ONE LIST, re-evaluated when anything replies, rather than a waiter list per pollable object: at
 * most one entry per process, bounded by constraint 17, so a scan is O(interested) (constraint 18).
 */
const pollWaiters = [];
let inPollWake = false;

/** Whether one fd is ready for the events asked about, as a revents mask. */
function pollOne(p, fd, events) {
  const d = p.fds.get(fd);
  if (!d) return POLLNVAL;
  let revents = 0;
  if (d.kind === F_PIPE_R) {
    if (d.pipe.length > 0) revents |= POLLIN;
    // A pipe with no writer left is readable: the read returns 0, and EOF is a readable event.
    if (d.pipe.writers === 0) revents |= POLLIN | POLLHUP;
  } else if (d.kind === F_PIPE_W) {
    if (d.pipe.free > 0) revents |= POLLOUT;
    if (d.pipe.readers === 0) revents |= POLLERR;
  } else if (d.kind === F_TTY || d.kind === F_PTY_M) {
    const isMaster = d.kind === F_PTY_M;
    if (d.pty.readable(isMaster)) revents |= POLLIN;
    // ASK THE PTY: the SLAVE refuses a write once its output ring fills, so an unconditional
    // POLLOUT spins a poll-then-write loop. The master is always writable.
    if (d.pty.writable(isMaster)) revents |= POLLOUT;
    if (isMaster ? d.pty.slaves === 0 : d.pty.masters === 0) revents |= POLLHUP;
  } else if (d.kind === F_WIN) {
    // The row that makes a window waitable alongside a pty and a pipe (constraint 42). It survived
    // M4a's console being replaced by `win_create` unchanged, which is the one decision M4a's
    // special case was carrying.
    if (d.win.readable()) revents |= POLLIN;
    if (d.win.writable()) revents |= POLLOUT;
    if (d.win.hungUp()) revents |= POLLHUP;
  } else if (d.kind === F_DATA) {
    /* M10. A DATA OBJECT IS NOT POLLABLE, AND SAYING SO IS THE POINT. Its `read` and `write` are
     * -EINVAL by design (the bytes are reached by `dataobj_get`), so the fallback below — which
     * reports a file as always ready — told a program the fd was readable and then refused every
     * read: a poll-then-read loop spins instead of parking. A critic found it in the one case that
     * makes it reachable, a program holding a clipboard fd and its window fd in one set.
     *
     * POLLNVAL and not 0: 0 would make `poll` park on an fd nothing will ever make ready, and the
     * honest answer is "this fd cannot be waited on", which POSIX reports whether or not it was
     * asked for. */
    revents |= POLLNVAL;
  } else {
    // A regular, generated or tmpfs file and the sink never park, so a poller must not sleep here.
    revents |= POLLIN | POLLOUT;
  }
  // POLLERR, POLLHUP and POLLNVAL are reported whether or not they were asked for.
  return revents & (events | POLLERR | POLLHUP | POLLNVAL);
}

/**
 * M7's NEGATIVE CONTROL, boot-gated on bench=1: evaluate only the FIRST fd of a set.
 * `PLAN.md` §5's control for M7 in its own words — "wake only on the first fd in the set; the
 * two-window case must hang". A process with one futex word is exactly what makes this fatal, so a
 * control that removed the windows instead would have proved nothing about `poll`.
 */
let pollFirstOnly = false;

export function setPollFirstOnly(on) {
  pollFirstOnly = !!on;
}

/** Evaluate one waiter's whole set. Returns the ready count and fills `revents`. */
function pollScan(p, entries) {
  let ready = 0;
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    e.revents = (pollFirstOnly && i > 0) ? 0 : pollOne(p, e.fd, e.events);
    if (e.revents !== 0) ready += 1;
  }
  return ready;
}

/** Write the revents back into the caller's byte region, in place. */
function pollPublish(p, entries) {
  const dv = new DataView(p.bytes.buffer, p.bytes.byteOffset + DATA_OFF,
    entries.length * POLLFD_BYTES);
  for (let i = 0; i < entries.length; i += 1) {
    dv.setUint16(i * POLLFD_BYTES + PFD_REVENTS, entries[i].revents & 0xffff, true);
  }
  p.rlen = entries.length * POLLFD_BYTES;
}

/** Re-evaluate every parked `poll`. Called from `reply`, the one funnel every state change that
 *  could make an fd ready passes through. REENTRANCY IS GUARDED: this calls `reply` itself, and a
 *  woken poller would otherwise re-enter the scan from inside its own reply. */
export function pollWake(k) {
  if (inPollWake || pollWaiters.length === 0) return;
  inPollWake = true;
  try {
    for (let i = pollWaiters.length - 1; i >= 0; i -= 1) {
      const w = pollWaiters[i];
      // The sequence guard: a call already answered by an interrupt, a teardown or a panic must
      // not be answered again.
      if (!w.slot.ctl || w.slot.seq !== w.seq) {
        pollWaiters.splice(i, 1);
        continue;
      }
      const ready = pollScan(w.slot, w.entries);
      if (ready > 0) {
        pollWaiters.splice(i, 1);
        pollPublish(w.slot, w.entries);
        k.reply(w.slot, ready, 0, ST_RETURN, w.entries.length * POLLFD_BYTES);
      }
    }
  } finally {
    inPollWake = false;
  }
}

/** Drop any parked poll for a slot that is going away. Called from teardown. */
export function pollForget(slot) {
  for (let i = pollWaiters.length - 1; i >= 0; i -= 1) {
    if (pollWaiters[i].slot === slot) pollWaiters.splice(i, 1);
  }
}

export function pollPending() {
  return pollWaiters.length;
}

HANDLERS.poll = (p, k) => {
  const nfds = p.ctl[A0] | 0;
  const timeout = p.ctl[A1] | 0;
  if (nfds < 0 || nfds > OPEN_MAX) return -EINVAL;
  if (nfds === 0) {
    // A poll over no fds is a sleep. Honoured rather than refused, which is POSIX.
    if (timeout === 0) return 0;
    if (timeout < 0) {
      // INFINITE. Parked with an empty set: no fd can ever make it ready, so only a signal or a
      // teardown ends it.
      pollWaiters.push({ slot: p, seq: p.seq, entries: [] });
      return PENDING;
    }
    k.setTimer(p, timeout);
    return PENDING;
  }
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length !== nfds * POLLFD_BYTES) return -EINVAL;
  const dv = new DataView(p.bytes.buffer, p.bytes.byteOffset + DATA_OFF, length);
  const entries = [];
  for (let i = 0; i < nfds; i += 1) {
    entries.push({
      fd: dv.getInt32(i * POLLFD_BYTES + PFD_FD, true),
      events: dv.getUint16(i * POLLFD_BYTES + PFD_EVENTS, true),
      revents: 0,
    });
  }
  const ready = pollScan(p, entries);
  if (ready > 0) {
    pollPublish(p, entries);
    return ready;
  }
  // Nothing ready. timeout 0 is a poll, not a wait.
  if (timeout === 0) {
    pollPublish(p, entries);
    return 0;
  }
  // PARK. The record carries the whole set, so whichever fd becomes ready first answers the one
  // call (constraint 42).
  const waiter = { slot: p, seq: p.seq, entries };
  pollWaiters.push(waiter);
  if (timeout > 0) {
    // A deadline, as its own timer. On expiry the call answers 0: POSIX's "nothing became ready".
    const seqAtDispatch = p.seq;
    k.setPollTimeout(p, timeout, () => {
      const at = pollWaiters.indexOf(waiter);
      if (at < 0) return;                       // already answered by a wake
      if (!p.ctl || p.seq !== seqAtDispatch) { pollWaiters.splice(at, 1); return; }
      pollWaiters.splice(at, 1);
      // RESCAN BEFORE ANSWERING, rather than republishing the last scan's revents. The wake is
      // hooked on `reply` (constraint 109), so readiness arriving WITHOUT a reply — teardown's fd
      // sweep — is invisible until something rescans. `k.pollReevaluates` is false only under the
      // `no-poll-wake` control (src/kernel/kernel.mjs).
      const ready = k.pollReevaluates ? pollScan(p, entries) : 0;
      pollPublish(p, entries);
      k.reply(p, ready, 0, ST_RETURN, entries.length * POLLFD_BYTES);
    });
  }
  return PENDING;
};

/** pipe2(flags) -> read fd in r0, write fd in r1 (docs/ABI.md). The two descriptions share one
 *  `Pipe` and each counts itself on it. */
HANDLERS.pipe2 = (p, k) => {
  const flags = p.ctl[A0] | 0;
  // No flags are implemented; refusing them keeps a caller from assuming O_NONBLOCK semantics.
  if (flags !== 0) return -EINVAL;
  const pipe = new Pipe();
  // No slot on the description: `dup` aliases it and a child inherits it, so no one process owns
  // it. The ops rows are handed the CALLING process on every call.
  const rd = { kind: F_PIPE_R, refs: 1, flags: O_RDONLY, pipe, inflight: 0 };
  const wr = { kind: F_PIPE_W, refs: 1, flags: O_WRONLY, pipe, inflight: 0 };
  const rfd = p.fds.add(rd);
  if (rfd < 0) return rfd;
  const wfd = p.fds.add(wr);
  if (wfd < 0) {
    // The read end is already installed, so a failure here must undo it.
    p.fds.close(rfd);
    return wfd;
  }
  pipe.readers = 1;
  pipe.writers = 1;
  p.r1 = wfd;
  return rfd;
};

/**
 * statfs: [u64 blocks][u64 bfree][u64 files][u64 ffree][u32 bsize][u32 namemax], 40 bytes.
 *
 * The block size is 1 — OPFS has no block device under it — so `blocks` and `bfree` are BYTES.
 */
HANDLERS.statfs = (p, k) => {
  if (!k.store || !k.store.vfs) return -EIO;
  // THE PATH IS OPTIONAL (docs/ABI.md): an absent one is the root mount, and a path names the
  // mount that owns it.
  const supplied = Atomics.load(p.ctl, LEN_I32) > 0;
  let mount;
  if (supplied) {
    const path = readPath(p);
    if (typeof path === "number") return path;
    /* THROUGH THE CROSSING WALK, so `df` through a shortcut names the filesystem `stat` names.
     * `resolveMount` follows no link, so this reported the ROOT volume's block counts and
     * `NAME_MAX` for a path whose `stat` reports the provider's device — the exact disagreement
     * constraint 329's fix exists to remove, left behind in the one call that reports the
     * filesystem itself. */
    let found = null;
    const walked = atPath(p, k, path, (m) => { found = m; return 0; });
    if (walked < 0) return walked;
    if (!found) return -EIO;
    mount = found;
  } else {
    if (!k.mounts) return -EIO;
    mount = k.mounts.root;
  }
  const record = new Uint8Array(STATFS_BYTES);
  const dv = new DataView(record.buffer);
  if (mount.fs !== k.store.vfs) {
    // EVERY FIELD COMES FROM THE FILESYSTEM, including `bsize` and `namemax`: hardcoding those
    // here means a filesystem that declares a block size cannot publish it.
    encodeStatfs(dv, 0, mount.fs.statfs());
    return replyBytes(p, record);
  }
  const counted = k.store.vfs.stats();
  const quota = k.store.quota || { usage: counted.bytes, quota: 0 };
  // bsize 1, so `blocks` and `bfree` are BYTES on the durable volume.
  encodeStatfs(dv, 0, {
    blocks: quota.quota || 0,
    bfree: Math.max(0, (quota.quota || 0) - (quota.usage || 0)),
    files: counted.inodes,
    ffree: 0,
    bsize: 1,
    namemax: NAME_MAX,
  });
  return replyBytes(p, record);
};

/**
 * chdir(path). THE STORED VALUE IS LEXICALLY NORMALIZED AND ABSOLUTE, which is `cd -L`.
 *
 * NOTHING IS PINNED: a later `rmdir` of the cwd succeeds and the next relative path answers ENOENT,
 * because a held reference would be state outside the process table (constraint 15).
 */
HANDLERS.chdir = (p, k) => {
  if (!k.store || !k.store.vfs) return -EIO;
  const path = readPath(p);
  if (typeof path === "number") return path;
  /* THROUGH `atPath`, WHICH IS WHAT `ls` ALREADY USES. This call was the one path handler left on
   * `resolveMount`, which follows no link — and constraint 329's fix made `VFS.#lookup` throw
   * `CrossMount` for ANY absolute symlink target, including one that never leaves the volume. So
   * `cd` answered -EXDEV on a path `ls` listed happily. Measured at the prompt on the landing
   * desktop, 2026-12-04:
   *
   *     ~$ ls ~/Desktop/Home       Desktop/  bin/  icons/  include/  lib/  share/  skel/
   *     ~$ cd ~/Desktop/Home       cd: /home/nchafy/Desktop/Home: EXDEV
   *
   * `Home` and `Computer` are `SKEL_LINKS` symlinks whose targets are both on dev 1, so NOTHING
   * about this was a cross-device gesture. */
  const walked = atPath(p, k, path, (mount, rel) => {
    /* THE TYPE FIRST, THEN THE PERMISSION. Asking for `wantX` in one call makes the VFS check the
     * execute bit on whatever is there, so `chdir("/tmp/notes.txt")` answers EACCES and the
     * -ENOTDIR below goes dead — while `/proc/1/status` answers ENOTDIR (constraint 82). */
    const typed = mount.fs.openDecision(credOf(p), rel, { dirOk: true });
    if (typed.type !== DIR) return -ENOTDIR;
    // The search permission: second call, same path, so ENOTDIR can answer first.
    mount.fs.openDecision(credOf(p), rel, { dirOk: true, wantX: true });
    return 0;
  });
  if (walked < 0) return walked;
  /* THE LOGICAL CWD, which is POSIX's default `cd`: the reader keeps the path they typed, links
   * included, so `pwd` says where they think they are and every later lookup crosses again. */
  p.cwd = normalize(absoluteOf(p, path));
  return 0;
};

/** The byte region as a fresh copy, or -errno. `TextDecoder` refuses a view backed by a
 *  SharedArrayBuffer, which is why every reader here copies first (see `readPath`). */
function envRegion(p) {
  const length = Atomics.load(p.ctl, LEN_I32);
  if (length <= 0 || length > MAX_INLINE) return -EINVAL;
  return new Uint8Array(p.bytes.subarray(DATA_OFF, DATA_OFF + length));
}

/** A name's refusal as an ERRNO. `envNameReason` owns the rule and this owns the mapping, which is
 *  the split that keeps `src/abi.mjs` free of kernel policy: a length is the ABI's fact and
 *  ENAMETOOLONG is the kernel's answer to it. 0 when the name is legal. */
function envNameErrno(name) {
  const why = envNameReason(name);
  if (!why) return 0;
  // ENAMETOOLONG only for the LENGTH. An empty name, a NUL and an `=` are malformed rather than
  // oversized, and a caller shortening a name on an ENAMETOOLONG it got for an `=` would loop.
  return name.length > ENV_NAME_MAX ? -ENAMETOOLONG : -EINVAL;
}

/**
 * env_get(name) -> the value's length in r0, the value in the BYTE REGION. M27.
 *
 * A byte region and not a register, for `readlink`'s reason: a value is not an integer, and a
 * process may hold only integers plus whatever it copies out of its own region (constraint 15).
 *
 * EACH REFUSAL, SEPARATELY: EINVAL a malformed name (empty, a NUL, an `=`) · ENAMETOOLONG a name
 * past `ENV_NAME_MAX` · ENOENT the name is not set.
 *
 * ENOENT AND NOT AN EMPTY ANSWER. `export FOO=` sets `FOO` to the empty string, and that is a
 * different state from `FOO` being unset — a zero-length reply would collapse the two, and a shell
 * could then not tell "set to nothing" from "never set". The distinction is the whole reason
 * `encodeEnvSet` keeps its NUL when nothing follows it.
 */
HANDLERS.env_get = (p) => {
  const bytes = envRegion(p);
  if (typeof bytes === "number") return bytes;
  const name = DECODER.decode(bytes);
  const bad = envNameErrno(name);
  if (bad) return bad;
  if (!p.env.has(name)) return -ENOENT;
  return replyBytes(p, new TextEncoder().encode(p.env.get(name)));
};

/**
 * env_set(flags, name NUL value) -> 0. M27.
 *
 * `a0` carries `ENV_REMOVE` and nothing else: with the bit set the name is removed and the value is
 * ignored, without it the pair is stored. A flag rather than a third call, because the two differ
 * only in whether a value is kept — and without a removal path a bounded table can only grow into
 * its own cap with no way back, which `unset` in every shell exists to prevent.
 *
 * EACH REFUSAL, SEPARATELY, and each is a different thing for a caller to do about it:
 *   EINVAL        a malformed name, an undecodable pair, or an unknown bit in `a0`
 *   ENAMETOOLONG  the NAME is past `ENV_NAME_MAX`
 *   E2BIG         the VALUE is past `ENV_VALUE_MAX`
 *   ENOMEM        `ENV_MAX` entries already, and this would be a NEW one
 *   ENOENT        `ENV_REMOVE` on a name that is not set
 *
 * NOTHING IS TRUNCATED. A silently shortened PATH is the defect this bound exists to prevent, not
 * the protection — a caller that gets E2BIG knows its value did not land, and one handed back a
 * 4096-byte prefix does not.
 *
 * REPLACING AN EXISTING NAME AT THE CAP IS ALLOWED, which is why the ENOMEM test is `!has(name)`:
 * an `export PATH=...` that refused because the table was full would make the cap unescapable —
 * the one state a reader could not get out of, since `unset` would be the only way and a shell
 * reaching for it would already be stuck.
 */
HANDLERS.env_set = (p) => {
  const flags = p.ctl[A0] | 0;
  if (flags & ~ENV_REMOVE) return -EINVAL;
  const bytes = envRegion(p);
  if (typeof bytes === "number") return bytes;

  if (flags & ENV_REMOVE) {
    /* A REMOVAL TAKES THE NAME ALONE, with no separator: there is no value to carry, and requiring
     * a NUL would make `unset FOO` encode a pair whose other half is meaningless. */
    const name = DECODER.decode(bytes);
    const bad = envNameErrno(name);
    if (bad) return bad;
    if (!p.env.delete(name)) return -ENOENT;
    return 0;
  }

  const pair = decodeEnvSet(bytes);
  if (!pair) return -EINVAL;
  const bad = envNameErrno(pair.name);
  if (bad) return bad;
  if (pair.value.length > ENV_VALUE_MAX) return -E2BIG;
  if (!p.env.has(pair.name) && p.env.size >= ENV_MAX) return -ENOMEM;
  p.env.set(pair.name, pair.value);
  return 0;
};

HANDLERS.clock_nanosleep = (p, k) => {
  const ns = unpackI64(p.ctl[A0], p.ctl[A1]);
  if (ns < 0n) return -EINVAL;
  if (p.ctl[A2] !== 0) return -ENOSYS;   // no TIMER_ABSTIME
  k.setTimer(p, Number(ns / 1000000n));
  return PENDING;
};

/** The process-lifecycle handlers run on the kernel's thread and return a value directly. The one
 *  exception is waitpid, which parks on a child that has not exited. */
HANDLERS.exit = (p, k) => {
  // Only the kernel records WHY a process left: STAT_EXITED here, STAT_KILLED from the kill path.
  k.reap(p, STAT_EXITED, p.ctl[A0] & 0xff);
  // The reply is produced by reap() answering any outstanding waitpid parent; the caller is gone.
  return PENDING;
};

HANDLERS.kill = (p, k) => {
  const target = p.ctl[A0] | 0;
  const sig = p.ctl[A1] | 0;
  if (sig < 1 || sig > 31) return -EINVAL;
  return k.deliverSignal(p, target, sig);
};

HANDLERS.sigaction = (p) => {
  const sig = p.ctl[A0] | 0;
  const disp = p.ctl[A1] | 0;
  if (sig < 1 || sig > 31 || sig === SIGKILL || sig === SIGSTOP) return -EINVAL;
  if (disp !== SIG_DFL && disp !== SIG_IGN && disp !== SIG_HANDLE) return -EINVAL;
  const old = p.sigDisp.get(sig) ?? SIG_DFL;
  p.sigDisp.set(sig, disp);
  return old;
};

HANDLERS.setpgid = (p, k) => {
  const pid = (p.ctl[A0] | 0) || p.pid;
  const pgid = (p.ctl[A1] | 0) || pid;
  const target = k.table.get(pid);
  if (!target) return -ESRCH;
  if (target.pid !== p.pid && target.ppid !== p.pid) return -EPERM;
  if (target.sid !== p.sid) return -EPERM;
  target.pgid = pgid;
  return 0;
};

HANDLERS.setsid = (p) => {
  // A session leader cannot lead a second session. Everything else is an identity reshuffle, and
  // the slot records itself as the leader so a SIGHUP sweep can find it in O(interested).
  if (p.sidLeader) return -EPERM;
  p.sid = p.pid;
  p.pgid = p.pid;
  p.sidLeader = true;
  return p.sid;
};

HANDLERS.sched_yield = () => 0;

HANDLERS.waitpid = (p, k) => {
  const askedPid = p.ctl[A0] | 0;
  const flags = p.ctl[A1] | 0;
  const found = k.firstZombieChild(p, askedPid);
  if (found) return k.reapForParent(p, found);
  // -ECHILD when no matching child exists at all; 0 under WNOHANG when matching children exist but
  // none has exited. That split lets a shell's wait loop tell the two apart.
  const hasChild = k.hasChild(p, askedPid);
  if (!hasChild) return -ECHILD;
  if (flags & WNOHANG) return 0;
  // Park. reap() wakes the parent with the right (pid, status) through later/reply.
  k.parkParent(p, askedPid);
  return PENDING;
};

HANDLERS.spawn = (p, k) => {
  // The program path resolves through the mount table and the bytes come out of the mount: a
  // process-supplied string never becomes a request origin (constraint 123).
  const r = k.spawnChild(p);
  return r;
};

HANDLERS.perform = (p) => {
  // The reserved escape hatch: -ENOSYS until an opcode is added, so a syscall number does not churn
  // to get one. Answering 0 would make a program's `if (r == 0)` think the call did something.
  return -ENOSYS;
};

/** Derive the dispatch table at boot and assert every declared call has a handler: a SYS_NAME entry
 *  without one panics at boot rather than answering -ENOSYS at runtime, and a handler with no
 *  SYS_NAME entry is a dead branch. */
export function buildCalls(k) {
  const table = new Array(NSYS);
  for (let nr = 0; nr < NSYS; nr += 1) {
    const name = SYS_NAME[nr];
    const h = HANDLERS[name];
    if (!h) throw new Error(`calls.mjs: SYS_NAME[${nr}]=${name} has no handler`);
    table[nr] = (p) => h(p, k);
  }
  for (const name of Object.keys(HANDLERS)) {
    if (!SYS_NAME.includes(name)) {
      throw new Error(`calls.mjs: HANDLERS.${name} has no SYS_NAME entry`);
    }
  }
  return table;
}

/** performance.now() busy-spin, in microseconds. */
function spinUs(us) {
  const until = performance.now() + us / 1000;
  while (performance.now() < until) { /* occupying the kernel thread is the point */ }
}

/** The kernel-stall control (M0's negative control). A boot-time wrapper per row, so the headline
 *  path contains no control branch. */
export function installStall(table, us) {
  for (let nr = 0; nr < table.length; nr += 1) {
    const inner = table[nr];
    if (!inner) continue;
    table[nr] = (p) => {
      spinUs(us);
      return inner(p);
    };
  }
}
