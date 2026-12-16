// THE SESSION'S TREE: a WRITABLE HOME made once per volume (D40), and the part of the read-only
// base that belongs in it.

import {
  MAX_INLINE, EIO, ENOENT,
  SCHEME_DEFAULT, SCHEME_LEAF, SCHEME_MAX, parseSchemeText,
} from "../abi.mjs";
import { DIR, FILE } from "../fs/vfs.mjs";
import { MOUNT_FRESH, MOUNT_RW, errnoOfFsError } from "./store.mjs";

export const SEED_DEST = "/home/nchafy";

export const SEED_STAGING = (() => {
  const cut = SEED_DEST.lastIndexOf("/");
  return `${SEED_DEST.slice(0, cut)}/.${SEED_DEST.slice(cut + 1)}.partial`;
})();

/**
 * The I/O worker's view id for the seed's own buffer. NEGATIVE for the reason `EXEC_VIEW_ID` is
 * (`src/kernel/exec.mjs`): `src/kernel/iocore.mjs` keys registered SABs by pid and pids are
 * monotonic from 1, so no process can name this buffer and a seed write cannot land in a process's
 * byte region. -1 is the loader's.
 */
export const SEED_VIEW_ID = -2;

/** One write's payload. `MAX_INLINE` is the largest buffer this ABI agrees on, so the seed pays
 *  what a process's `write(2)` pays rather than inventing a chunk size of its own. */
export const SEED_CHUNK = MAX_INLINE;

/**
 * How deep a base may be. The manifest is a frozen table in this repository
 * (`USR_ENTRIES`), so the real depth is 2 — this is here because a walk with no floor under a
 * provider that grew a cycle is a boot that never finishes and says nothing.
 */
const MAX_DEPTH = 16;

/**
 * WHICH OF THE BASE'S TOP-LEVEL DIRECTORIES A HOME IS A COPY OF — AND IT IS NONE OF THEM.
 * IT IS EMPTY, AND EMPTY IS A DECISION RATHER THAN AN OMISSION. A row here would name a top-level
 * directory of `/usr` whose CONTENT belongs to a session rather than to the install — and there is
 * no such directory: every one of the six is either programs, libraries, headers, shared data or
 * documentation, which is what `/usr` means (hier(7),
 * <https://manpages.ubuntu.com/manpages/noble/man7/hier.7.html>).
 */
export const BASE_IN_HOME = Object.freeze([]);

/**
 * THE HOME'S OWN DIRECTORIES, AND THEY ARE THE XDG BASE DIRECTORY SPEC'S.
 * `$XDG_CONFIG_HOME` defaults to `$HOME/.config`, `$XDG_DATA_HOME` to `$HOME/.local/share` and
 * `$XDG_STATE_HOME` to `$HOME/.local/state` (XDG Base Directory Specification,
 * <http://specifications.freedesktop.org/basedir/latest/>). `.local` is therefore not itself an XDG
 * directory and is not listed as one: it is the parent the spec's two defaults share, and it
 * appears in `ls ~` because they are made under it.
 */
export const CONFIG_REL = ".config";
export const HOME_DIRS = Object.freeze([CONFIG_REL, ".local/share", ".local/state"]);

/** WHERE THE COLOUR SCHEME IS, as the kernel spells it. `src/libos/std.mjs`'s `schemePathFor` is the
 *  userland spelling of the same path, and the two are the `HOME_DIR`/`SEED_DEST` pair again — a
 *  process may not import kernel code, so they cannot be one constant and are gated by measurement
 *  rather than by a string comparison. `CONFIG_REL` is named rather than `HOME_DIRS[0]` so the path
 *  does not depend on the order of a list whose order means nothing. */
export const SCHEME_PATH = `${SEED_DEST}/${CONFIG_REL}/${SCHEME_LEAF}`;

/**
 * The I/O worker's view id for ONE SMALL SETTING READ. Negative for `SEED_VIEW_ID`'s reason, and
 * -3 because -1 is the exec loader's and -2 the seed's.
 */
export const SETTING_VIEW_ID = -3;

/**
 * WHAT THE COLOUR-SCHEME FILE SAYS, READ BY THE KERNEL: `{scheme, fromFile, why, path}`.
 *
 * WHY THE KERNEL READS A USERLAND SETTING AT ALL, when `src/libos/std.mjs` says the kernel knows no
 * colours: the CHROME is not a process. The window frames, the Superbar and the wallpaper are drawn
 * by the page (D39), and a reader who chose dark last session must get dark chrome on the next load
 * — so somebody has to hand the page the stored value before the first frame. The kernel is the only
 * party with both the volume and a channel to the page, and it already carries what the MOUNT said
 * in the same `up` report. It reports and decides nothing: the bytes are parsed by `src/abi.mjs`'s
 * `parseSchemeText`, which both sides share, so there is no second grammar here.
 *
 * IT IS A READ AND NEVER A WRITE. The one writer is `std.writeScheme`, called by one program, so a
 * scheme is still chosen in userland and the kernel cannot have an opinion about one.
 *
 * ABSENT IS NOT AN ERROR — nobody has chosen — and every other refusal is a `why` rather than a
 * throw, because a boot must not fail over a setting.
 */
export async function readSchemeSetting({ store, view }) {
  const out = { scheme: SCHEME_DEFAULT, fromFile: false, why: "", path: SCHEME_PATH };
  if (!store || !store.vfs) {
    out.why = `${SCHEME_PATH}: no filesystem is mounted`;
    return out;
  }
  let decision = null;
  try {
    decision = store.vfs.openDecision(CRED, SCHEME_PATH, { wantR: true });
  } catch (e) {
    const errno = errnoOfFsError(e);
    // ENOENT IS THE SILENT ONE AND THE ONLY ONE. A fresh volume has no file here and that is a
    // reader who has not chosen, not a fault.
    if (errno !== -ENOENT) out.why = `${SCHEME_PATH}: errno ${-errno}`;
    return out;
  }
  const d = await store.openFd(decision);
  if (typeof d === "number") {
    out.why = `${SCHEME_PATH}: errno ${-d}`;
    return out;
  }
  // The fields `Store` expects on a description it did not finish building; no fd is installed.
  d.refs = 1;
  d.pos = 0;
  try {
    const n = await store.withInode(d.ino, () =>
      store.readHeld(d, SETTING_VIEW_ID, 0, SCHEME_MAX, 0));
    if (n < 0) {
      out.why = `${SCHEME_PATH}: errno ${-n}`;
      return out;
    }
    // ONE READ AND NOT A LOOP, because `SCHEME_MAX` is the cap: a file longer than this is not this
    // setting, and the first non-empty line is all `parseSchemeText` reads anyway.
    const text = new TextDecoder().decode(view.slice(0, n));
    return { ...parseSchemeText(text, SCHEME_PATH), path: SCHEME_PATH };
  } finally {
    /* `release`, NEVER `closeFd`, which is `src/kernel/exec.mjs`'s rule and for its reason:
     * `closeFd` commits any non-read-only description, and a sync access handle is an EXCLUSIVE
     * LOCK PER FILE, so leaking one makes this file unopenable by any process for the life of the
     * page. */
    if (d.type === "file") await store.withInode(d.ino, () => store.release(d.ino));
  }
}

/** The seed's credential, passed on every path call rather than held as state (constraint 29).
 *  Root, because this runs inside the kernel before any process exists — and it is also who the
 *  copy belongs to, which is what the mode note in the file loop is about. */
const CRED = { uid: 0, gid: 0 };

/**
 * THE GATE, and it is one expression because a second copy of it is constraint 28's defect.
 * `bench/m19a-seed/probe.mjs` drives the real `Store` through six worlds and scores this:
 *
 *   `report.mountable === MOUNT_FRESH` — the volume had NO bytes. Not implied by `mode`: after a
 *     successful fresh mount `mode` is `rw`, exactly as it is for a populated volume.
 *   `mode === MOUNT_RW` — the initial superblock landed. Not implied by `report.mountable`:
 *     `Store.mount` OVERWRITES that field to `MOUNT_RO` on two fresh-volume paths (an unreadable
 *     blob directory, so the staging floor is unknown; and a refused initial superblock write), and
 *     the measured `floor-unknown` world has `vfs` set with both fields `ro`.
 *   `vfs` — there is a tree to copy into. The boot-lock arm returns a report with no VFS at all.
 */
export function maySeed(store) {
  return !!store && store.report !== null
    && store.report.mountable === MOUNT_FRESH
    && store.mode === MOUNT_RW
    && !!store.vfs;
}

/**
 * Why this volume cannot be read or written, or "" for one that can. ONE SENTENCE, so a reader
 * comparing two volumes is never told the same refusal in two wordings.
 */
function notWritable(store) {
  if (store && store.vfs && store.mode === MOUNT_RW) return "";
  return "this is not a read-write mount "
    + `(mode=${store && store.mode}, vfs=${!!(store && store.vfs)})`;
}

/**
 * The tail of a metadata mutation: the op the VFS has already applied, journalled, and the inode
 * whose last link went reclaimed AFTER the record is durable — a blob deleted ahead of the record
 * that unlinks it reappears after replay with nothing behind it (constraint 60).
 */
export async function journalMeta(store, op) {
  // `null` is a legal no-op: rename of a name onto itself.
  if (op === null) return 0;
  // `freed` is an instruction to the store, not a field of the record; journalling it would write
  // a record no replay understands.
  const { freed, ...record } = op;
  const r = await store.journal(record);
  if (r < 0) return r;
  if (freed) await store.freeInode(freed);
  return 0;
}

/** Every ancestor of `path`, shallowest first: `/home/nchafy` needs `/home` to exist. */
function ancestorsOf(path) {
  const parts = path.split("/").filter((s) => s.length);
  const out = [];
  for (let i = 1; i < parts.length; i += 1) out.push(`/${parts.slice(0, i).join("/")}`);
  return out;
}

/**
 * THE HOME DIRECTORY EXISTS ON ANY WRITABLE VOLUME, BEFORE ANY PROCESS CAN ASK.
 * `MOUNT_RW` AND NOTHING WEAKER. A volume that mounted read-only mounted read-only because its
 * superblock is bad, and writing a directory into one is constraint 28's refusal ignored. The
 * report says which conjunct refused, for `maySeed`'s reason.
 *
 * Returns `{ dir, made, existed, why }`. It never throws: a boot must not be lost to it.
 */
export async function ensureHome({ store, note = () => {} }) {
  const report = { dir: SEED_DEST, made: false, existed: false, why: "", xdg: [] };
  const refused = notWritable(store);
  if (refused) {
    report.why = refused;
    return report;
  }
  const made = [];
  // `exists` RESOLVES, so a home that is a FILE answers true here and the `mkdir` below is never
  // attempted. That is the right order: the name is taken either way, and a kernel that unlinked a
  // reader's file to make room for a directory is the data loss this refuses. A home that is a
  // BROKEN SYMLINK answers false, and the `mkdir` then refuses EEXIST into `why` — which is the
  // same outcome said by the filesystem instead of by a second test here.
  if (store.vfs.exists(CRED, SEED_DEST)) {
    report.existed = true;
  } else {
    for (const dir of [...ancestorsOf(SEED_DEST), SEED_DEST]) {
      const r = await mkdirAt(store, dir, 0o755, made);
      if (r < 0) {
        report.why = `mkdir ${dir}: errno ${-r}`;
        note(`${SEED_DEST} could not be created, so every program will open the read-only base: `
          + report.why);
        return report;
      }
    }
    report.made = true;
  }
  /* AND THE XDG BASE DIRECTORIES, ON EVERY WRITABLE BOOT AND NOT ONLY ON THE ONE THAT MADE THE
   * HOME — which is why this is AFTER the `existed` branch rather than inside the `else`. A volume
   * seeded before these existed has a home and no `~/.config`, and the one setting this system
   * writes (`src/bin/desktop.mjs`'s pin list) would have nowhere the spec names to go on exactly
   * the volumes a returning reader has.
   *
   * REPORTED PER DIRECTORY AND NEVER FATAL. A refused `~/.config` costs the taskbar its pin list
   * and nothing else, so it must not take the home's report down with it — `fs.home.xdg` is what
   * says which one refused and why. */
  for (const rel of HOME_DIRS) {
    const path = `${SEED_DEST}/${rel}`;
    let r = 0;
    // The parents a nested row implies: `.local/share` needs `.local`. Derived rather than listed,
    // so `HOME_DIRS` stays the spec's own paths and not a tree spelled out.
    for (const dir of [...ancestorsOf(path).filter((d) => d.startsWith(`${SEED_DEST}/`)), path]) {
      r = await mkdirAt(store, dir, 0o755, made);
      if (r < 0) break;
    }
    // `ok` AND NOT `made`: `mkdirAt` returns 0 for a directory that was already there, so a `made`
    // field here would claim a creation on every boot after the first.
    report.xdg.push(r < 0 ? { rel, ok: false, why: `errno ${-r}` } : { rel, ok: true });
    if (r < 0) note(`${path} could not be created: errno ${-r}`);
  }
  return report;
}

/**
 * The part of the base a HOME is a copy of: its directories (parent first) and its files.
 *
 * `fs` is the `SynthFS` a provider mount is made of (`src/kernel/providerfs.mjs`): its bytes were
 * read in full at mount, so a walk here reaches no network and no OPFS.
 */
function walkBase(fs, rel, depth, found) {
  if (depth > MAX_DEPTH) {
    found.tooDeep.push(rel);
    return;
  }
  for (const entry of fs.listRel(rel)) {
    const child = rel === "/" ? `/${entry.name}` : `${rel}/${entry.name}`;
    // THE FILTER, AND ONLY AT THE TOP. `depth` is 1 for the base's own root (the caller passes 1),
    // so this is the one level whose names are `/usr`'s subjects.
    if (depth === 1 && !BASE_IN_HOME.includes(entry.name)) {
      found.left.push(child);
      continue;
    }
    if (entry.type === DIR) {
      found.dirs.push(child);
      walkBase(fs, child, depth + 1, found);
    } else if (entry.type === FILE) {
      found.files.push(child);
    } else {
      found.skipped.push(child);
    }
  }
}

/**
 * THE COPY. `store` is the writable volume, `fs` the base's filesystem, `label` the base's
 * mountpoint for the report, `view` a `Uint8Array` over the SAB registered under `SEED_VIEW_ID`.
 *
 * Returns the report `fsState()` publishes. It never throws: a seed that failed is a fact a reader
 * must be told at boot, and a throw out of here would take the boot with it.
 *
 * `ran` is whether the copy landed and `why` is the one reason field. `ran: false` with a `why` is
 * a seed that did not happen; `ran: true` WITH a `why` is the one in-between state — the tree is
 * published and journalled and something after it refused, which is a different thing to be told.
 *
 * WHAT A REFUSAL COSTS, stated because nothing can undo it: freshness is spent by `Store.mount`
 * writing the initial superblock, not by this function, so a volume whose first boot found no base
 * to copy is never fresh again and never gets a session tree. The alternative — seeding whenever
 * `SEED_DEST` is absent — is constraint 28's defect exactly: it copies back over a reader who
 * deleted it.
 */
export async function seedVolume({ store, fs, label, view, note = () => {} }) {
  const began = Date.now();
  const report = {
    ran: false, why: "", dest: SEED_DEST, staging: SEED_STAGING, base: label,
    dirs: 0, files: 0, bytes: 0, chunks: 0, ms: 0,
    rolledBack: null, partial: null,
    // WHAT THE BASE HELD THAT A HOME IS NOT A COPY OF (`BASE_IN_HOME`). Published because
    // `files: 0` on its own cannot be told from a base that mounted empty.
    left: [],
  };

  if (!maySeed(store)) {
    const mountable = store && store.report ? store.report.mountable : null;
    report.why = "this is not a fresh read-write mount "
      + `(mountable=${mountable}, mode=${store && store.mode}, vfs=${!!(store && store.vfs)})`;
    // A VOLUME THAT EXISTS MAY STILL CARRY A HALF-COPY, from a page killed mid-seed. It is
    // REPORTED and NOT touched: this volume is not fresh, and removing a tree the reader did not
    // ask to lose is the silent data loss constraint 28 is about, arriving as a tidy-up.
    if (store && store.vfs && store.vfs.exists(CRED, SEED_STAGING)) {
      report.partial = SEED_STAGING;
      note(`${SEED_STAGING} is a seed that did not finish; ${SEED_DEST} was never created. This `
        + "volume is not fresh, so nothing here will copy over it or remove it");
    }
    report.ms = Date.now() - began;
    return report;
  }
  if (!fs) {
    report.why = `there is no base to copy: ${label} is not mounted`;
    report.ms = Date.now() - began;
    return report;
  }

  const found = { dirs: [], files: [], skipped: [], tooDeep: [], left: [] };
  try {
    walkBase(fs, "/", 1, found);
  } catch (error) {
    report.why = `the base could not be walked: ${String((error && error.message) || error)}`;
    report.ms = Date.now() - began;
    note(report.why);
    return report;
  }
  report.left = [...found.left];
  if (found.tooDeep.length || found.skipped.length) {
    report.why = `the base holds ${found.skipped.length} entr(ies) that are neither a directory `
      + `nor a file and ${found.tooDeep.length} deeper than ${MAX_DEPTH}`;
    report.ms = Date.now() - began;
    note(report.why);
    return report;
  }

  /** What this run created, in order. The rollback walks it backwards. */
  const made = [];
  const fail = async (why) => {
    report.why = why;
    note(`the session's copy of ${label} failed and was rolled back: ${why}`);
    report.rolledBack = await rollBack(store, made, note);
    if (report.rolledBack.left.length) report.partial = SEED_STAGING;
    report.ms = Date.now() - began;
    return report;
  };

  // The destination's parents, then the staging root, then the base's own directories under it.
  // `SEED_DEST` itself is NOT created: the rename makes it, which is what makes its appearance the
  // signal that the copy is whole.
  for (const dir of [...ancestorsOf(SEED_DEST), SEED_STAGING]) {
    const r = await mkdirAt(store, dir, 0o755, made);
    if (r < 0) return fail(`mkdir ${dir}: errno ${-r}`);
  }
  for (const dir of found.dirs) {
    const r = await mkdirAt(store, `${SEED_STAGING}${dir}`, 0o755, made);
    if (r < 0) return fail(`mkdir ${SEED_STAGING}${dir}: errno ${-r}`);
  }

  for (const source of found.files) {
    let bytes;
    let mode;
    try {
      bytes = fs.bytesAt(source);
      mode = fs.lstat(CRED, source).mode;
    } catch (error) {
      return fail(`read ${label}${source}: ${String((error && error.message) || error)}`);
    }
    const path = `${SEED_STAGING}${source}`;
    // THE OWNER WRITE BIT IS ADDED. The base's modes are 0o555 for a program and 0o444 for a data
    // file, and a copy that kept them would be unmodifiable by its mode where the base was
    // unmodifiable by its mount — the same refusal through a different door, which is the whole
    // thing D40 removes. The X bit is the source's, so a copied program is still a program.
    const written = await copyFile(store, path, bytes, mode | 0o200, view, made);
    if (written < 0) return fail(`copy ${label}${source}: errno ${-written}`);
    report.bytes += bytes.length;
    report.chunks += written;
    report.files += 1;
  }
  report.dirs = made.filter((m) => m.dir).length;

  let renamed;
  try {
    renamed = store.vfs.rename(CRED, SEED_STAGING, SEED_DEST);
  } catch (error) {
    return fail(`rename ${SEED_STAGING} -> ${SEED_DEST}: errno ${-errnoOfFsError(error)}`);
  }
  const jr = await journalMeta(store, renamed);
  if (jr < 0) return fail(`journal the rename onto ${SEED_DEST}: errno ${-jr}`);

  // A snapshot, so the next boot mounts the seeded tree from a slot rather than replaying every
  // record of the copy. One of constraint 23's three flush points, and the only one taken here:
  // per-file `fsync` costs 95 ms of the measured 208-248 (`bench/m19a-seed/probe.py`) and buys no
  // durability a `close` has not already taken (`close` commits, and a commit flushes the blob it
  // publishes).
  const snap = await store.writeSnapshot();
  if (snap < 0) {
    // The tree is published and in the journal; only the slot is behind. Reported, not undone:
    // rolling back 39 journalled files to correct a superblock write would be a bigger write.
    note(`the session's copy of ${label} is journalled but its snapshot refused (errno ${-snap})`);
    report.why = `the snapshot after the copy refused: errno ${-snap}`;
  }

  report.ran = true;
  report.ms = Date.now() - began;
  return report;
}

/** One directory, applied then journalled, recorded for the rollback. */
async function mkdirAt(store, path, mode, made) {
  if (store.vfs.exists(CRED, path)) return 0;
  let op;
  try {
    op = store.vfs.mkdir(CRED, path, { mode });
  } catch (error) {
    return errnoOfFsError(error);
  }
  made.push({ dir: true, path });
  return journalMeta(store, op);
}

/**
 * One file: created O_EXCL, written in `SEED_CHUNK` chunks through the registered buffer, closed.
 * Returns the chunk count, or a negative errno.
 *
 * EXCL AND NEVER TRUNC. A seed that silently overwrote an existing file is the second copy
 * constraint 28 forbids; EEXIST here must stop the run, and `O_TRUNC` would hide it.
 *
 * THE PER-FILE COST IS IN THE FIRST WRITE, NOT THE OPEN, and the plain reading of constraint 22
 * gets that backwards for a copy: `openFd` on a file this call just created resolves at generation
 * 0, so no `IO_BLOB_OPEN` is taken and `copyUp` creates the handle on the first write instead.
 * Measured over the base: open 0.21 ms mean, first write 2.72 ms mean (max 8.39), later chunks
 * 0.14 ms (`bench/m19a-seed/probe.py`).
 */
async function copyFile(store, path, bytes, mode, view, made) {
  let decision;
  try {
    decision = store.vfs.openDecision(CRED, path, {
      create: true, excl: true, wantW: true, mode,
    });
  } catch (error) {
    return errnoOfFsError(error);
  }
  // The CREATE is already applied in memory, so the file counts as made whether or not its record
  // or its bytes land: the rollback has to be able to remove it.
  made.push({ dir: false, path });
  const created = await journalMeta(store, decision.created);
  if (created < 0) return created;

  const d = await store.openFd(decision);
  if (typeof d === "number") return d;
  // The fields `Store` expects on a description it did not finish building; no fd is installed.
  d.refs = 1;
  d.pos = 0;
  d.flags = 0;
  let chunks = 0;
  let failed = 0;
  for (let at = 0; at < bytes.length; at += SEED_CHUNK) {
    const n = Math.min(SEED_CHUNK, bytes.length - at);
    view.set(bytes.subarray(at, at + n), 0);
    // POSITIONAL, so the description's cursor is never consulted.
    const w = await store.writeFd(d, SEED_VIEW_ID, 0, n, at);
    chunks += 1;
    if (w < 0) { failed = w; break; }
    if (w !== n) {
      // A short write is not an errno and must not pass as one: the file would be published at a
      // size its bytes do not reach. `EIO` comes from `src/abi.mjs`'s table — this ABI's numbers
      // are not Linux's, so a literal here would be wrong about this system.
      failed = -EIO;
      break;
    }
  }
  // CLOSED ON BOTH PATHS. `closeFd` publishes the generation — which is why there is no `fsync`
  // here — and a leaked sync access handle is an EXCLUSIVE LOCK that makes the file unopenable by
  // any process for the life of the page.
  const closed = await store.closeFd(d);
  if (failed < 0) return failed;
  if (closed < 0) return closed;
  return chunks;
}

/**
 * Everything this run created, removed newest first, so a refused copy leaves no half-tree claiming
 * to be a session. `left` is what could not be removed — reported rather than swallowed, because an
 * error path that names nothing is a defect.
 */
async function rollBack(store, made, note) {
  const out = { files: 0, dirs: 0, left: [] };
  for (let i = made.length - 1; i >= 0; i -= 1) {
    const { dir, path } = made[i];
    try {
      const op = dir ? store.vfs.rmdir(CRED, path) : store.vfs.unlink(CRED, path);
      const r = await journalMeta(store, op);
      if (r < 0) {
        out.left.push({ path, why: `journal errno ${-r}` });
        continue;
      }
      if (dir) out.dirs += 1; else out.files += 1;
    } catch (error) {
      out.left.push({ path, why: String((error && error.message) || error) });
    }
  }
  if (out.left.length) {
    note(`${out.left.length} path(s) of a failed seed could not be removed, so ${SEED_STAGING} `
      + `is still on the volume: ${out.left.map((e) => e.path).join(", ")}`);
  }
  return out;
}
