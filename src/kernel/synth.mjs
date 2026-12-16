// A generated filesystem: content computed on read, nothing stored. ONE adapter, so a new one is a
// pair of pure functions over a relative path, `lookup` and `list`, and a new generated FILE is a
// row in a table.
//
// THE DEFAULT IS READ-ONLY, and a mount that wants otherwise hands over a BACKING STORE. Every
// mutation is refused with a single configured errno unless `mut` is supplied, and `mut` is the
// mount's to pass: `/usr`, `/etc` and `/bench` are the same class as `/proc` and `/dev`, so
// writability cannot be a property of this file (397). Not in `src/fs/` because it reads live
// kernel state, so it is not a total function over its input and `fsfuzz.py`'s purity lint would
// reject it.

import { fnv1aString, NAME_MAX } from "../abi.mjs";
import { DIR, FILE, LINK, FsError, splitPath } from "../fs/vfs.mjs";

/**
 * A HASH OF THE PATH, not an allocation: there is no inode table, and the number must be stable
 * across reads so two `stat`s of `/proc/7/status` agree. IT IS NOT AN IDENTITY — a hash is not
 * unique, and nothing here has hard links, rename or an inode-keyed cache. The device is mixed in
 * so two generated mounts cannot collide, and the top bit is clear so the value stays a positive
 * safe integer through the u64 field.
 */
export function synthIno(dev, rel) {
  const h = fnv1aString(`${dev}:${rel}`);
  // Never 0 (which means "no inode") and never 1 (ROOT_INO on the OPFS volume).
  return (h % 0x7ffffffe) + 2;
}

/** Normalized here so a generator may omit the boring parts. */
function node(raw) {
  const type = raw.type || FILE;
  return {
    type,
    mode: raw.mode === undefined ? (type === DIR ? 0o555 : 0o444) : raw.mode,
    uid: raw.uid || 0,
    gid: raw.gid || 0,
    nlink: raw.nlink || (type === DIR ? 2 : 1),
    content: raw.content,
    target: raw.target,
    size: raw.size,
    // MILLISECONDS, as `writeStat` multiplies them to nanoseconds, and 0 where a generator names
    // none — which is every generator but a writable backing store, so `/proc` and `/dev` are
    // unchanged. Without them `utimes` on a writable mount succeeds and is unreadable, which is a
    // verb that silently does nothing.
    atime: raw.atime || 0,
    mtime: raw.mtime || 0,
    ctime: raw.ctime || 0,
    // Content changes between one read and the next. See `#info`.
    volatile: raw.volatile === true,
  };
}

const ENCODER = new TextEncoder();

/** UTF-8 bytes, which is what `bytesAt` encodes a string to: `text.length` would make `stat` and
 *  `read` disagree about the size of any non-ASCII file. */
function contentLength(content) {
  if (content === undefined) return 0;
  if (typeof content === "string") return ENCODER.encode(content).length;
  return content.length;
}

/**
 * `lookup(rel)` returns a node or null (null is ENOENT); `list(rel)` returns child names, or null
 * when `rel` is not a directory. Both take a path RELATIVE to the mountpoint and beginning with
 * "/", so a generator cannot depend on where it was mounted.
 */
export class SynthFS {
  /** `mutErrno` is the code every mutation is refused with.
   *
   *  `sinks` is the set of relative names that may be opened for WRITING, and it exists for one
   *  row: `/dev/null`. The bytes go nowhere — the description is `makeSink`, with no object and no
   *  lifetime behind it — which is why a sink is not a character device (constraint 211). Default
   *  empty, so every other generated mount refuses every write.
   *
   *  `mut` IS THE BACKING STORE, AND IT IS WHAT MAKES A MOUNT WRITABLE (397). Default null, so
   *  `/proc` and `/dev` pass nothing and refuse everything as before. The store owns the bytes and
   *  the names; this class owns the refusals and the record shape. The verbs it must answer are
   *  `bytesOf`, `writeAt`, `truncate`, `create`, `mkdir`, `rmdir`, `unlink`, `rename`, `chmod`,
   *  `chown` and `utimes`, each throwing `FsError` rather than returning a code: `calls.mjs` and
   *  the `F_SYNTH` ops row both run them inside `errnoOfFsError`.
   *
   *  THE STORE MUST BE THE SAME OBJECT `lookup` AND `list` READ, or a write lands somewhere no
   *  read can see it. Nothing here can check that — `lookup` is a closure — so it is the mount's
   *  obligation, which is why `src/kernel/providerfs.mjs` builds all three from one `ProviderTree`.
   */
  constructor({ name, lookup, list, mutErrno = "EROFS", sinks = [], mut = null }) {
    this.name = name;
    this.dev = 0;
    this.#lookup = lookup;
    this.#list = list;
    this.#mutErrno = mutErrno;
    this.#sinks = new Set(sinks);
    this.#mut = mut || null;
  }

  #lookup;
  #list;
  #mutErrno;

  #sinks;

  #mut;

  setDev(dev) {
    this.dev = dev | 0;
  }

  /** The one place a miss becomes an error. */
  #need(rel) {
    const raw = this.#lookup(rel);
    if (!raw) throw new FsError("ENOENT", rel);
    return node(raw);
  }

  /** Computed on every call: a cached answer is what makes a killed process linger in `/proc`. */
  bytesAt(rel) {
    const n = this.#need(rel);
    if (n.type === DIR) throw new FsError("EISDIR", rel);
    if (n.content === undefined) return new Uint8Array(0);
    if (typeof n.content === "string") return ENCODER.encode(n.content);
    return n.content;
  }

  /** The VFS's `#info` shape. The size comes FROM THE NODE ALREADY IN HAND: routing it through
   *  `bytesAt` would run `/dev/trace`'s whole render twice for one `stat`. */
  #info(rel, n) {
    // A VOLATILE FILE PUBLISHES NO SIZE and reports 0, as Linux's own `/proc` does: reading
    // `/proc/<pid>/status` changes it, so a `stat` then a `read` publish 147 bytes and return 145,
    // the syscall counters having grown a digit in between (measured 2026-11-15, www/m3.html proof
    // `proc_files`). `fstat` on an OPEN description instead reports the exact length of the
    // snapshot taken at `open`. The two calls answer differently on purpose.
    const size = n.volatile
      ? 0
      : (n.size !== undefined
        ? n.size
        : (n.type === DIR
          ? (this.#list(rel) || []).length
          : (n.type === LINK
            ? ENCODER.encode(n.target || "").length
            : contentLength(n.content))));
    return {
      ino: synthIno(this.dev, rel),
      dev: this.dev,
      type: n.type,
      mode: n.mode,
      nlink: n.nlink,
      uid: n.uid,
      gid: n.gid,
      size,
      atime: n.atime,
      mtime: n.mtime,
      ctime: n.ctime,
      target: n.target,
    };
  }

  stat(cred, rel) {
    return this.#info(rel, this.#need(rel));
  }

  /** Nothing generated here has symlinks, so `lstat` and `stat` agree. A generator that added a
   *  LINK node would get a `stat` that does not follow it; the throw below catches that. */
  lstat(cred, rel) {
    const n = this.#need(rel);
    if (n.type === LINK) {
      throw new FsError("EIO", rel,
        "a generated filesystem grew a symlink but resolution was never taught to follow one");
    }
    return this.#info(rel, n);
  }

  readlink(cred, rel) {
    const n = this.#need(rel);
    if (n.type !== LINK) throw new FsError("EINVAL", rel);
    return n.target;
  }

  /** `readdir`'s rows, in the VFS's `{name, ino, type}` shape. */
  listRel(rel) {
    const n = this.#need(rel);
    if (n.type !== DIR) throw new FsError("ENOTDIR", rel);
    const names = this.#list(rel) || [];
    const base = rel === "/" ? "" : rel;
    return names.map((name) => {
      const childRel = `${base}/${name}`;
      const child = this.#lookup(childRel);
      return {
        name,
        ino: synthIno(this.dev, childRel),
        type: child ? (child.type || FILE) : FILE,
      };
    });
  }

  /**
   * A description-shaped object the kernel installs directly: no Store round trip and no OPFS
   * handle, because there is no blob. THE BYTES ARE SNAPSHOTTED HERE, at open, so a process
   * reading `/proc/<pid>/status` in two `read()` calls cannot see two different moments.
   */
  openDecision(cred, rel, opts = {}) {
    // EVERY GENERATED FILE IS READ-ONLY, and the refusal stays AHEAD OF THE LOOKUP:
    // `open("/proc/nope", O_WRONLY)` is EROFS before it and ENOENT after, and
    // `bench/m3-synth/probe.mjs` holds the former so a reorder is not silent.
    /* A SINK ROW TAKES A WRITE-OPEN, and nothing else about it changes: it is still looked up,
     * still refuses `create`, and still answers `stat` out of its node. `calls.mjs` turns this
     * flag into an `F_SINK` description. */
    const isSink = this.isSink(rel);
    /* `O_CREAT` IS ALLOWED ON A SINK ROW, and excusing only `wantW` is not enough: a shell's `>`
     * opens with O_WRONLY|O_CREAT|O_TRUNC, so `echo hi > /dev/null` would still answer EROFS. The
     * row EXISTS, so creating it is satisfied by finding it, and truncating something that keeps no
     * bytes is a no-op. */
    if (!isSink && !this.#mut && (opts.create || opts.wantW)) {
      throw new FsError(this.#mutErrno, rel);
    }
    /* A WRITABLE MOUNT CREATES THE ROW *BEFORE* THE LOOKUP, because `#need` is what turns a miss
     * into ENOENT and `O_CREAT` is the caller saying a miss is not an error. `dirOk` is excluded:
     * `O_CREAT|O_DIRECTORY` would otherwise leave a FILE row behind and then refuse it ENOTDIR. */
    if (this.#mut && opts.create && !opts.dirOk) {
      const had = !!this.#lookup(rel);
      if (had && opts.excl) throw new FsError("EEXIST", rel);
      if (!had) this.#mut.create(rel, opts.mode);
    }
    const n = this.#need(rel);
    if (n.type === DIR && !opts.dirOk) throw new FsError("EISDIR", rel);
    if (opts.dirOk && n.type !== DIR) throw new FsError("ENOTDIR", rel);
    // ANY execute bit, not the one belonging to `cred`'s shift: these nodes are generated and
    // `node()` defaults uid and gid to 0, so a shift checked against ownership nothing maintains
    // would read as enforcement without being it. Read and write are not checked here at all.
    if (opts.wantX && (n.mode & 0o111) === 0) throw new FsError("EACCES", rel);
    const info = this.#info(rel, n);
    return {
      synth: true,
      sink: isSink,
      // THE STORE RIDES THE DECISION, so `calls.mjs` puts it on the description and the `F_SYNTH`
      // ops row writes through it. Null on every read-only mount, which is what both of them test.
      mut: this.#mut,
      rel,
      type: n.type,
      ino: info.ino,
      dev: this.dev,
      bytes: n.type === DIR ? new Uint8Array(0) : this.bytesAt(rel),
      info,
    };
  }

  /**
   * Whether this relative path is a SINK row: one that accepts a write-open and forgets the bytes.
   *
   * THE MOUNT-LEVEL CHECK HAS TO ASK. `src/kernel/calls.mjs` refuses a write to a read-only mount
   * BEFORE it consults the filesystem — correctly, because that is a property of the mount — so a
   * filesystem with one writable row has to be able to say so, or the row is unreachable. That is
   * exactly what happened to the first two attempts at `/dev/null`: both were correct inside this
   * file and both still answered EROFS, because nothing had got this far.
   */
  isSink(rel) {
    return this.#sinks.has(relParts(rel).join("/"));
  }

  /** Every mutation with no backing store, refused in one place with one errno. */
  #refuse(rel) {
    throw new FsError(this.#mutErrno, rel, `${this.name} is generated and cannot be written`);
  }

  /** Every mutation WITH one, run in one place. `null` is `metaOp`'s no-op op record: a generated
   *  mount is never `durable`, so `mountOp` discards the record and answers 0 synchronously. */
  #apply(rel, run) {
    if (!this.#mut) return this.#refuse(rel);
    run(this.#mut);
    return null;
  }

  mkdir(cred, rel, opts = {}) {
    return this.#apply(rel, (mut) => mut.mkdir(rel, opts.mode));
  }

  rmdir(cred, rel) { return this.#apply(rel, (mut) => mut.rmdir(rel)); }

  unlink(cred, rel) { return this.#apply(rel, (mut) => mut.unlink(rel)); }

  rename(cred, from, to) { return this.#apply(from, (mut) => mut.rename(from, to)); }

  /** REFUSED EVEN WITH A BACKING STORE, and EPERM rather than `mutErrno`: the mount is writable, so
   *  EROFS would name a reason that is not the reason. `lstat` throws EIO on a LINK node by design
   *  (constraint 77), so a symlink created here would be a name nothing could stat — unreadable
   *  rather than unwritable. Teaching resolution to follow one is a separate change. */
  symlink(cred, target, rel) {
    if (!this.#mut) return this.#refuse(rel);
    throw new FsError("EPERM", rel,
      `${this.name} is writable but cannot hold a symlink: lstat answers EIO on a LINK node (77)`);
  }

  /** Also refused with a store, for a different reason: a generated mount is keyed by NAME and has
   *  no inode table (`synthIno` hashes the path), so two names cannot share one file. */
  link(cred, from, to) {
    if (!this.#mut) return this.#refuse(to);
    throw new FsError("EPERM", to,
      `${this.name} is keyed by name and has no inode table, so a second link is not expressible`);
  }

  chmod(cred, rel, mode) { return this.#apply(rel, (mut) => mut.chmod(rel, mode)); }

  chown(cred, rel, uid, gid) { return this.#apply(rel, (mut) => mut.chown(rel, uid, gid)); }

  utimes(cred, rel, atime, mtime) {
    return this.#apply(rel, (mut) => mut.utimes(rel, atime, mtime));
  }

  /** A generated filesystem has no blocks, so it reports none rather than making `df` lie. */
  statfs() {
    return { blocks: 0, bfree: 0, bavail: 0, files: 0, ffree: 0, bsize: 4096, namemax: NAME_MAX };
  }
}

/** Re-exported so a generator does not import the VFS for one helper. */
export function relParts(rel) {
  return splitPath(rel);
}
