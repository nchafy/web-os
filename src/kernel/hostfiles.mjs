// A FILE FROM THE READER'S OWN COMPUTER, BECOMING A FILE IN THIS ONE.
//
// THE WHOLE PROBLEM IS CONSTRAINT 15: a process holds only integers, so it can never be handed a
// `File` or a `DataTransfer`. The page is the only side that holds those objects and the kernel is
// the only side that owns the filesystem, so the bytes have to cross exactly once, here.
//
// WHY THIS IS NOT A NEW SYSCALL, which is the first question a reader should ask. Nothing in this
// file is reachable from a process. It is driven by a PAGE message — the same channel that already
// carries `win-in`, `drag-at` and `drag-drop` — and it adds no call to `docs/ABI.md` and no
// capability to any program. A process's only route to a dropped file is the one it already had:
// `WEV_DROP`, then `dataobj_open(DOBJ_WHERE_DROP)` (constraints 240, 241).
//
// WHY THE BYTES ARE STAGED IN `/tmp` RATHER THAN CARRIED IN THE DATA OBJECT.
//
// `src/bin/files.mjs`'s `WEV_DROP` handler reads `DOBJ_PATHS` — a NUL-separated list of absolute
// paths — and copies each one in with `landOne`. That is the format the drop ABI already has, and a
// host file has no path until something gives it one. The two candidate designs were:
//
//   bytes in the object   a new `DOBJ_*` format for opaque bytes plus a name, a new branch in
//                         `files.mjs`, and `DOBJ_MAX_BYTES` (1 MiB) as the upload ceiling. It
//                         touches `src/abi.mjs` — a format id is a number both sides agree on and
//                         `DOBJ_FMT_MAX` is asserted dense — so it widens the trust boundary's own
//                         table for one gesture
//   a path to staged bytes  this. The object carries PATHS, which is the format a drop already
//                         speaks, so `files.mjs` is UNCHANGED: `landOne` copies the bytes, `lstat`
//                         refuses an occupied name by errno, and the destination is the PROCESS's
//                         own `dir` — which is the only side that knows what directory it has open
//
// The second needs no new format, no new syscall and no change to any program. The cost is that the
// bytes are written twice — once into the tmpfs here, once into the session tree by the process —
// and that cost is why the staging mount is `/tmp` and not the volume: a TmpFS is a kernel-side Map
// with no journal and no blob store (`src/kernel/tmpfs.mjs`), so staging costs no journal records
// and survives no reload, which is exactly the lifetime a staged copy should have.
//
// THE DESTINATION IS THE PROCESS'S AND THAT IS THE POINT. This file never writes to `~/Desktop`. It
// writes to `/tmp` and hands a path list to whichever window the pointer was over; `files --desktop`
// lands it in `${sessionDir}/Desktop` and a folder window lands it in the directory it has open,
// each using machinery it already had. A kernel that chose the destination would be a kernel
// deciding what a reader's window has open, which it cannot know.

import {
  EFBIG, ENOSPC, EINVAL, ENAMETOOLONG, EMFILE, ENOENT, EIO,
  NAME_MAX, errName,
} from "../abi.mjs";

/** Where staged bytes go. Dot-prefixed so it stays out of a reader's way in a `/tmp` listing, and
 *  under `/tmp` because a staged copy must not outlive the session that made it. */
export const STAGE_DIR = "/tmp/.upload";

/**
 * THE PER-FILE CEILING, DERIVED FROM THE STAGING MOUNT'S OWN LIMIT AND NEVER WRITTEN DOWN.
 *
 * A number here would be a second copy of a bound `src/kernel/tmpfs.mjs` already owns — change the
 * tmpfs limit and the two disagree, with the symptom that a file this module accepted cannot be
 * staged. A quarter leaves room for three more uploads of the largest accepted size before the
 * mount is full, so a reader who drops one big file has not spent the whole staging area on it.
 */
export const STAGE_FRACTION = 2;

/**
 * HOW MANY GESTURES' STAGED BYTES ARE KEPT, AND WHY A COUNT AND NOT A LIFETIME.
 *
 * THE FIRST DESIGN TIED THE STAGED BYTES TO THE DATA OBJECT AND IT WAS WRONG. `src/bin/files.mjs`
 * reads the path list and then closes the drop fd in a `finally` — BEFORE the loop that copies the
 * bytes, because for an ordinary drag the paths name the reader's own files and those do not depend
 * on the object at all. A reclaim on the object's last reference therefore deleted the staged file
 * between the read of its name and the read of its bytes: `lstat` answered ENOENT, the program
 * refused by name, and the symptom was a drop that staged, delivered and landed nothing, with no
 * error anywhere and the refusal only visible inside a process that never exits.
 * `bench/m28-upload/probe.py --diagnose desktop` is what found it.
 *
 * SO THE LIFETIME CANNOT BE THE OBJECT'S. A receiving program may be parked for an unbounded time
 * between taking the drop and copying the bytes, and nothing in the ABI reports "I have finished
 * copying" — so there is no event that means "now it is safe". A SPOOL answers it without one: the
 * last few gestures are kept, and a reader must perform this many more uploads before the oldest
 * goes. Each of those is a deliberate human action, so an in-flight copy is never racing a timer.
 */
export const STAGE_KEEP = 4;

/**
 * The per-file ceiling, DERIVED so that a full spool cannot exceed its share of the mount.
 *
 * `STAGE_KEEP` gestures of one maximum-size file each is `limit / STAGE_FRACTION` — half the
 * staging mount — which leaves the other half for anything else on `/tmp`. Writing a number here
 * instead would be a second copy of a bound `src/kernel/tmpfs.mjs` owns, and the symptom of a
 * drift is a file this module accepted and then could not stage.
 */
export const hostFileMax = (limit) => Math.floor(limit / (STAGE_FRACTION * STAGE_KEEP));

/**
 * HOW MANY FILES ONE GESTURE MAY CARRY.
 *
 * A bound and not a format limit: dragging a folder of ten thousand files would stage them one
 * synchronous write at a time on the kernel's own thread, which is every syscall in the system
 * waiting on an upload (constraint 1's reason read from the other side). 64 is a selection a person
 * makes; the refusal says the number, so a reader is told rather than left with a partial drop.
 */
export const HOST_BATCH_MAX = 64;

/**
 * A HOST FILENAME IS UNTRUSTED DATA AND IS REFUSED RATHER THAN REWRITTEN.
 *
 * The name chosen here becomes the name the PROCESS lands in the reader's own directory, through
 * `baseNameOf` — so a name carrying a separator is the one input that could aim a landing somewhere
 * the reader was not pointing. A browser's `File.name` never contains one, which is precisely why
 * this refuses instead of sanitising: the only thing that can reach this branch is a forged page
 * message, and a silently-rewritten name would make that invisible.
 *
 * Returns a negative errno, or 0 for a name that may be used.
 */
export function checkName(name) {
  if (typeof name !== "string" || name === "") return -EINVAL;
  if (name === "." || name === "..") return -EINVAL;
  if (name.includes("/") || name.includes("\0")) return -EINVAL;
  // BYTES AND NOT CHARACTERS, because `NAME_MAX` bounds a `dirent`'s name field and an emoji is
  // four of those bytes and one of these characters.
  if (new TextEncoder().encode(name).length > NAME_MAX) return -ENAMETOOLONG;
  return 0;
}

/**
 * The host-file importer. One per kernel, built at boot beside the other managers.
 *
 * EVERY REFUSAL IS PER FILE AND CARRIES THE FILE'S NAME, which is the half of a refusal a reader
 * needs: "the upload failed" over a selection of twelve says nothing about which one, and a drop
 * that silently landed eleven of twelve is the worst of the available outcomes.
 */
export class HostFiles {
  constructor({ mounts, data, post, now }) {
    this.mountsOf = mounts;
    this.data = data;
    this.post = post;
    this.now = now;
    this.seq = 0;
    /** The spool: `{dir, names}` per delivered gesture, oldest first. Bounded by `STAGE_KEEP`. */
    this.spool = [];
    this.stats = {
      // Gestures seen, files staged, bytes staged, and staged files reclaimed when their data
      // object was freed.
      drops: 0, staged: 0, bytes: 0, reclaimed: 0, spooled: 0,
      // Refusals, one counter per reason, because "it refused" passes for a refusal for the wrong
      // reason (CLAUDE.md §Verification).
      refusedTarget: 0, refusedBig: 0, refusedSpace: 0, refusedName: 0, refusedBatch: 0,
      refusedMount: 0, refusedObject: 0, reclaimFailed: 0,
      // One per reason, split out of `refusedName` which had absorbed all three.
      refusedLongName: 0, stageFailed: 0,
    };
    /** The last gesture's outcome, for the page to render and a check to assert. */
    this.last = null;
  }

  /**
   * The mount that owns the staging area, or null.
   *
   * `resolve` AND NOT `at`, AND THE DIFFERENCE WAS A DEFECT THIS PROBE CAUGHT. `MountTable.at` is
   * an EXACT mountpoint lookup — `at("/tmp/.upload")` is `undefined`, because the mountpoint is
   * `/tmp` — so the first version of this refused every upload with `-EIO` and the message "no
   * staging mount", which reads as a kernel booted without a tmpfs rather than as a wrong lookup.
   * `resolve` is the longest-prefix one and is what every path call already goes through.
   *
   * IT ALSO ANSWERS THE RELATIVE PATH, which is why nothing here does string arithmetic on the
   * mountpoint any more. A tmpfs's own VFS is rooted AT the mountpoint, so every call below needs
   * the path relative to it — and `"/tmp".length` written here would be a second copy of where the
   * mount is, stale the day it moves.
   */
  #stage(abs) {
    const mounts = this.mountsOf();
    if (!mounts) return null;
    let got;
    try {
      got = mounts.resolve(abs);
    } catch {
      return null;
    }
    const fs = got && got.mount ? got.mount.fs : null;
    if (!fs || typeof fs.openDecision !== "function" || typeof fs.limit !== "number") return null;
    return { fs, rel: got.rel };
  }

  /**
   * Stage one file's bytes and return its absolute path, or a negative errno.
   *
   * ONE SUBDIRECTORY PER GESTURE, so two files of one name dropped together do not collide WITH ANOTHER GESTURE'S. Two files of one name inside ONE selection still collide — `excl: true` refuses the second, which a Finder search view can produce (`a/x.txt` and `b/x.txt` in one drag) — and that refusal is reported rather than numbered, because numbering here would disagree with `landOne`'s own EEXIST rule one layer up and
   * neither has to be renamed before the reader's own program has had a chance to number it.
   */
  #stageOne(fs, dir, name, bytes) {
    const abs = `${dir}/${name}`;
    const at = this.#stage(abs);
    if (!at) return -EIO;
    try {
      const d = at.fs.openDecision({ uid: 0, gid: 0 }, at.rel, {
        create: true, excl: true, wantW: true, mode: 0o644,
      });
      // A ZERO-BYTE FILE IS CREATED AND NOT WRITTEN. `openDecision` seats an empty blob, so a
      // `write` of nothing would be a journal-free no-op that still has to grow a Uint8Array.
      if (bytes.length > 0) {
        try {
          at.fs.write(d.ino, 0, bytes);
        } catch (wrote) {
          /* THE DIRENT ALREADY EXISTS BY HERE, so a failed write leaves a zero-byte file nothing
           * will ever reclaim: the caller only records names it was GIVEN, so `#reclaim` never
           * unlinks this one and the gesture's own `rmdir` then fails ENOTEMPTY into a silent
           * catch. Reachable whenever the mount is near full, which is exactly when a write
           * fails — so the failure state accumulates the garbage that caused it. */
          try { at.fs.unlink({ uid: 0, gid: 0 }, at.rel); } catch { /* nothing left to undo */ }
          throw wrote;
        }
      }
      return abs;
    } catch (e) {
      /* NAMED AND NEVER SWALLOWED. `FsError` carries the errno's NAME, which is what this has to
       * turn back into a number — the alternative is one errno for every staging failure, and
       * "the disk is full" and "that name is impossible" are not the same fact. */
      const code = e && e.code ? String(e.code) : "EIO";
      if (code === "ENOSPC") return -ENOSPC;
      if (code === "ENAMETOOLONG") return -ENAMETOOLONG;
      if (code === "EEXIST" || code === "EINVAL") return -EINVAL;
      this.post({ t: "host-files-error", why: `staging ${name}: ${code}`, detail: String(e && e.message || e) });
      return -EIO;
    }
  }

  /** Reclaim one gesture's staged bytes. Called for a gesture that delivered NOTHING (nothing can
   *  want bytes nobody was offered) and for the oldest gesture pushed out of the spool. */
  #reclaim(fs, dir, names) {
    for (const name of names) {
      const at = this.#stage(`${dir}/${name}`);
      if (!at) { this.stats.reclaimFailed += 1; continue; }
      try {
        at.fs.unlink({ uid: 0, gid: 0 }, at.rel);
        this.stats.reclaimed += 1;
      } catch (e) {
        /* COUNTED AND REPORTED, never discarded: a staging mount that stopped reclaiming fills up
         * and the only symptom is an upload refused ENOSPC long afterwards. */
        this.stats.reclaimFailed += 1;
        this.post({
          t: "host-files-error",
          why: `reclaiming ${name}: ${e && e.code ? e.code : "EIO"}`,
          detail: String(e && e.message || e),
        });
      }
    }
    const at = this.#stage(dir);
    try {
      if (at) at.fs.rmdir({ uid: 0, gid: 0 }, at.rel);
    } catch {
      // A gesture whose files were all refused never made the directory, and one the reader still
      // has a file open on cannot lose it. Neither is a fault and neither needs a counter: the
      // per-file reclaim above is what the mount's occupancy depends on.
    }
  }

  /**
   * THE WHOLE GESTURE: stage what the page handed over, and offer it to the window it was dropped
   * on as a drop the process already knows how to take.
   *
   * `files` is `[{ name, bytes }]`, with `bytes` a `Uint8Array` the page read off a `File`. THE READ
   * HAPPENED ON THE PAGE AND THAT IS NOT AN ACCIDENT: `File.arrayBuffer()` is a promise, and
   * constraint 318 measured that a promise does not settle in a process that is parked or spinning.
   * The page is not a process — it has an event loop and no `Atomics.wait` — so it is the one side
   * that can await the read at all. By the time anything here runs the bytes are already bytes.
   *
   * Returns the data object's id, or a negative errno for a gesture that delivered nothing.
   */
  deliver({ win, x, y, files }) {
    this.stats.drops += 1;
    const asked = Array.isArray(files) ? files : [];
    const refusals = [];
    const record = (rc, extra = {}) => {
      this.last = { ok: false, why: errName(-rc), refusals, ...extra };
      this.post({ t: "host-files", ok: false, errno: rc, why: errName(-rc), refusals, ...extra });
      return rc;
    };
    if (asked.length === 0) {
      this.stats.refusedBatch += 1;
      return record(-EINVAL, { files: 0, detail: "the drop carried no files" });
    }
    if (asked.length > HOST_BATCH_MAX) {
      this.stats.refusedBatch += 1;
      return record(-EMFILE, {
        files: asked.length,
        detail: `${asked.length} files in one drop; ${HOST_BATCH_MAX} is the most one gesture carries`,
      });
    }
    const stage = this.#stage(STAGE_DIR);
    if (!stage) {
      this.stats.refusedMount += 1;
      return record(-EIO, { detail: `no writable mount owns ${STAGE_DIR}` });
    }
    const fs = stage.fs;
    /* THE TARGET IS CHECKED BEFORE ANYTHING IS WRITTEN. A drop over no window, or over one a modal
     * is blocking, lands nothing — so staging first would leave bytes in the mount for a gesture
     * that was never going to be delivered, reclaimable only by the object that is never built. */
    if (!this.data.mayDropOn(win)) {
      this.stats.refusedTarget += 1;
      return record(-ENOENT, {
        win: win | 0,
        detail: "no window under the pointer that may receive a drop",
      });
    }
    const max = hostFileMax(fs.limit);
    /* THE GESTURE'S OWN CEILING, and without it `hostFileMax`'s derivation was not true.
     *
     * That constant is `limit / (STAGE_FRACTION * STAGE_KEEP)` and its docstring justifies itself
     * on "STAGE_KEEP gestures of one maximum-size file each". But `HOST_BATCH_MAX` is a COUNT of
     * files, and the loop below checked each one against `max` alone — so one drop of 20 files at
     * the per-file ceiling asks for 20x what the arithmetic allowed. The first few stage, the rest
     * answer ENOSPC, the reader gets a partial landing, and the mount stays full for as long as
     * the spool holds that gesture: the next STAGE_KEEP drops of ANY size are refused too. A
     * ceiling that can be exceeded by obeying it is not a ceiling. */
    const gestureMax = Math.floor(fs.limit / STAGE_FRACTION);
    let asking = 0;
    this.seq += 1;
    const dir = `${STAGE_DIR}/${this.seq}`;
    try {
      // `/tmp/.upload` on the first upload of a session, then the gesture's own subdirectory. The
      // EEXIST a second gesture gets on the parent is the ordinary case, not a fault.
      /* 0755 AND NOT 0700, AND THE DIFFERENCE IS THE WHOLE GESTURE. These directories are created
       * by the KERNEL, so they are owned by uid 0 — and the process that has to read the staged
       * file is the reader's own `files`, running as the reader. At 0700 it cannot even traverse
       * the directory, so `landOne`'s `lstat` answers EACCES and the drop is refused BY NAME with
       * everything else about the gesture working: the bytes staged, the object delivered, the
       * event queued, and no file on the desktop. Measured — `bench/m28-upload/probe.py` was 8 of
       * 13 with 0700 here and 13 of 13 with this, nothing else changed.
       *
       * It is not a widening of anything: `/tmp` is 1777 already (`src/kernel/tmpfs.mjs`), the
       * staged bytes are the reader's own file, and they live only until the drop is collected. */
      try {
        fs.mkdir({ uid: 0, gid: 0 }, stage.rel, { mode: 0o755 });
      } catch (e) {
        if (!e || e.code !== "EEXIST") throw e;
      }
      const sub = this.#stage(dir);
      if (!sub) throw new Error(`${dir} is not under ${STAGE_DIR}'s mount`);
      fs.mkdir({ uid: 0, gid: 0 }, sub.rel, { mode: 0o755 });
    } catch (e) {
      this.stats.refusedMount += 1;
      return record(-EIO, { detail: `${dir}: ${e && e.code ? e.code : "EIO"}` });
    }
    const staged = [];
    const names = [];
    for (const f of asked) {
      const name = f && typeof f.name === "string" ? f.name : "";
      const bad = checkName(name);
      if (bad < 0) {
        this.stats.refusedName += 1;
        refusals.push({ name, errno: bad, why: errName(-bad) });
        continue;
      }
      const bytes = f && f.bytes instanceof Uint8Array
        ? f.bytes
        : new Uint8Array(f && f.bytes ? f.bytes : 0);
      /* THE PER-FILE CEILING IS CHECKED BEFORE THE WRITE, so the refusal names the ceiling rather
       * than reporting the mount full — two different facts, and a reader told the wrong one would
       * delete files to make room for a file no amount of room would accept. */
      if (bytes.length > max) {
        this.stats.refusedBig += 1;
        refusals.push({
          name, errno: -EFBIG, why: errName(EFBIG), bytes: bytes.length, max,
        });
        continue;
      }
      /* THE RUNNING TOTAL, refused as EFBIG with the GESTURE's ceiling beside the file's own, so a
       * reader can tell "this file is too big" from "this selection is". Counted on what was
       * ASKED and not on what landed: a refusal must not depend on which files happened to
       * succeed first, or the same selection would refuse different members run to run. */
      if (asking + bytes.length > gestureMax) {
        this.stats.refusedBig += 1;
        refusals.push({
          name, errno: -EFBIG, why: errName(EFBIG), bytes: bytes.length,
          max: gestureMax, asked: asking + bytes.length, scope: "gesture",
        });
        continue;
      }
      asking += bytes.length;
      const at = this.#stageOne(fs, dir, name, bytes);
      if (typeof at === "number") {
        if (at === -ENOSPC) this.stats.refusedSpace += 1;
        /* ONE COUNTER PER REASON, which is this file's own rule twenty lines up and which this
       * line broke: it absorbed -EINVAL (a name the tmpfs refused), -ENAMETOOLONG and -EIO, so
       * an I/O fault inside the staging mount was published in /proc as a bad filename. */
      else if (r === -ENAMETOOLONG) this.stats.refusedLongName += 1;
      else if (r === -EIO) this.stats.stageFailed += 1;
      else this.stats.refusedName += 1;
        refusals.push({ name, errno: at, why: errName(-at), bytes: bytes.length });
        continue;
      }
      staged.push(at);
      names.push(name);
      this.stats.staged += 1;
      this.stats.bytes += bytes.length;
    }
    if (staged.length === 0) {
      this.#reclaim(fs, dir, names);
      return record(-EINVAL, { files: asked.length, detail: "every file in the drop was refused" });
    }
    const id = this.data.hostDrop(win, x, y, staged);
    if (typeof id === "number" && id < 0) {
      // NOTHING WAS OFFERED, so nothing can want these bytes and they go at once. This is the one
      // immediate reclaim: every other one happens when the spool pushes a gesture out.
      this.stats.refusedObject += 1;
      this.#reclaim(fs, dir, names);
      return record(id, { files: asked.length, detail: "the drop could not be offered" });
    }
    /* THE SPOOL, TRIMMED AFTER THE DELIVERY AND NEVER BEFORE IT. Trimming first would reclaim the
     * gesture a program might still be mid-copy on in order to make room for one that may yet be
     * refused — so the order is: stage, deliver, then let the oldest go. */
    this.spool.push({ dir, names });
    this.stats.spooled = this.spool.length;
    while (this.spool.length > STAGE_KEEP) {
      const old = this.spool.shift();
      this.#reclaim(fs, old.dir, old.names);
      this.stats.spooled = this.spool.length;
    }
    this.last = { ok: true, obj: id, win: win | 0, staged: staged.length, names, refusals };
    this.post({
      t: "host-files", ok: true, obj: id, win: win | 0,
      staged: staged.length, names, refusals,
    });
    return id;
  }

  report() {
    return {
      ...this.stats, stage: STAGE_DIR, batchMax: HOST_BATCH_MAX, keep: STAGE_KEEP,
      spool: this.spool.map((g) => g.dir), last: this.last,
    };
  }
}
