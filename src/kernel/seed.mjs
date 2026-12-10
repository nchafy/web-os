// THE SESSION'S TREE: a WRITABLE HOME made once per volume (D40), and the part of the read-only
// base that belongs in it.
//
// `/usr` is `FS_PROVIDER` with `MNT_RO` and `mutErrno: "EROFS"`, which is what it already
// resembles: install media. This module makes a WRITABLE tree beside it, so a session has a
// directory every verb can reach and nothing a reader meets is read-only. It runs on a FRESH volume
// and on no other.
//
// WHAT IS COPIED IS `BASE_IN_HOME` AND IT IS NOW EMPTY. The copy was the WHOLE base, which put
// `bin doc icons include lib share` in every reader's home — the same programs, help files and
// PNGs as `/usr`, read by nothing. The pair D40 turns on is untouched; what the copy holds is not.
// `BASE_IN_HOME`'s own header carries the measurement and the cost.
//
// CONSTRAINT 28 IS THE WHOLE DIFFICULTY. "A bad superblock mounts read-only and reports. It never
// reseeds. webxp reseeds; that is the defect being fixed, and it is silent data loss presented as
// success." Seeding a fresh volume is not reseeding — `Store.mount` already writes an initial
// superblock on one — but a SECOND copy over a reader's edited tree is that defect through a new
// door. So `maySeed` is three conjuncts, one per failure world it has to tell apart, and
// `bench/m19a-seed/probe.mjs` scores that expression against all six worlds under plain Node.
//
// THE COPY IS NOT VISIBLE UNTIL IT IS COMPLETE. Every file lands under `SEED_STAGING` and the last
// act is ONE rename onto `SEED_DEST`, which is one journal record: a reader's tree either is the
// whole base or does not exist. A copy that refuses part way is rolled back in the same boot, and a
// page killed mid-copy leaves the staging name — which the next boot finds, reports and does not
// touch, because that volume is no longer fresh and nothing here may write over it.

import { MAX_INLINE, EIO } from "../abi.mjs";
import { DIR, FILE } from "../fs/vfs.mjs";
import { MOUNT_FRESH, MOUNT_RW, errnoOfFsError } from "./store.mjs";

/**
 * WHERE THE SESSION'S COPY LIVES.
 *
 * `docs/PLAN-SHELL.md` §7.3 proposed `/desktop`, which predates D40: a home-shaped tree holds a
 * reader's own directories and a bare `/desktop` cannot.
 *
 * IT WAS `/Users/Default` AND THE OWNER CHANGED IT, and the reason is one a reader meets before any
 * of the arguments: `/usr` and `/Users` differ by two characters and sit beside each other at the
 * root, so the read-only base and the writable copy of it — the one distinction D40 turns on — are
 * told apart by a capital letter and an `e`. `/home/<name>` is Linux's answer and this is a
 * Linux-shaped runtime; `src/skel/` is already `/etc/skel`'s, so `/home` is the shape that was
 * already half shipped. The Windows 7 surface is the SKIN and not the filesystem (CONTEXT.md §2).
 *
 * THE LEAF IS A CONSTANT AND NOT AN ACCOUNT. Every process runs as uid 0 and `src/abi.mjs` has no
 * user table, so nothing here models who is logged in and a lookup would have nothing to look in.
 * `nchafy` is the owner's own login, written once, because a home directory named `Default` reads
 * as a Windows profile and the one thing this path is now trying not to look like is Windows.
 *
 * AN EXISTING VOLUME KEEPS ITS OLD TREE AND IS NOT MIGRATED. `MILESTONES.md` §M26 carries what that
 * costs a returning reader; nothing here moves a reader's files, because a move is the silent data
 * loss constraint 28 is about wearing a tidy-up's apron. IT IS REPORTED, WHICH IS THE HALF THAT WAS
 * MISSING: `legacyTree` below reads the old name at every writable boot and publishes what is in it,
 * so a returning reader is told rather than left to find it by reading the filesystem.
 *
 * ONE CONSTANT, and a program must not restate it. The kernel publishes it in the boot report
 * (`fsState().seed.dest`), which is the only route a process has to it: a process may not import
 * kernel code, so the shell reads the path it was told rather than carrying a second copy.
 *
 * THE SHELL STILL RESTATES THREE PATHS THAT ARE THIS ONE: `DEFAULT_DIR = "/usr/share"` in
 * `src/bin/files.mjs`, and `DESK_DIR = "/desktop"` plus the `["files", "/usr/share"]` launcher row
 * in `src/bin/desktop.mjs`. `/desktop` is §7.3's proposal and the desktop process `mkdir`s it for
 * itself, so until those three read the published destination the session's tree is seeded and
 * nothing points a reader at it. Nothing here creates a `Desktop` subdirectory: the seed copies the
 * base and invents nothing, and which directory the shell treats as the desktop is the shell's.
 */
export const SEED_DEST = "/home/nchafy";

/**
 * The name the copy is built under. DERIVED from `SEED_DEST`, because the two are one fact: the
 * seed's last act renames this onto that, and a hand-written pair is how a staging directory comes
 * to be left behind under a name nothing looks for.
 */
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
 *
 * D40 IS UNCHANGED AND THE PAIR SURVIVES. `/usr` is still `FS_PROVIDER` + `MNT_RO` + `EROFS`, the
 * session's tree is still a WRITABLE directory every mutating verb can reach, and
 * `scripts/check.py --negative no-seed` is still the world where there is no such tree and every
 * verb answers EROFS from the one directory a reader lands in. What changed is WHAT the copy
 * holds.
 *
 * THE COPY WAS THE WHOLE BASE AND THAT MADE A HOME THAT IS NOT A HOME. A reader's `~` listed
 * `bin doc icons include lib share skel` — `~/bin` the same 35 programs as `/usr/bin`, `~/doc` the
 * same 3 help files, `~/icons` the same 11 PNGs — and **nothing read any of the copies**, measured:
 * `std.DOC_DIR` is `/usr/doc`, `std.ICON_ART_DIR` is `/usr/icons`, `std.SKEL_DESKTOP_DIR` is under
 * `/etc`, and `src/bin/sh.mjs`'s `defaultPath` leaves `~/bin` off the search path deliberately. So
 * the copy of every system directory was 600 KB of bytes a reader could rename and delete and
 * nothing would notice, sitting where their own files go. The owner's words for the shape they
 * asked for instead: `/home/nchafy` holds `Desktop/`, `.config/` and `.local/`.
 *
 * AN ALLOWLIST AND NOT A DENYLIST, which is `OPENS_OWN_WINDOW`'s rule (constraint 290) and matters
 * in exactly one direction: under a denylist a directory ADDED to the base later would be copied
 * into every new reader's home until somebody noticed, and the symptom is a home with somebody
 * else's files in it. Under this, a new base directory is not copied and a directory that SHOULD
 * be is one row.
 *
 * IT IS EMPTY, AND EMPTY IS A DECISION RATHER THAN AN OMISSION. A row here would name a top-level
 * directory of `/usr` whose CONTENT belongs to a session rather than to the install — and there is
 * no such directory: every one of the six is either programs, libraries, headers, shared data or
 * documentation, which is what `/usr` means (hier(7),
 * <https://manpages.ubuntu.com/manpages/noble/man7/hier.7.html>).
 *
 * WHAT IT COSTS, STATED. D40's second argument was CONTENT — "a file manager with three 150-byte
 * rows in it is a file manager nothing can be measured on" — and that argument is spent: a fresh
 * home holds `Desktop` and the two XDG directories and no bytes at all. Every registered check
 * that needs a tree already builds its own under `HOME_DIR` (`www/m20.html`, `www/m21.html`'s
 * `${HOME_DIR}/m21`, `www/m25.html`'s `${HOME_DIR}/m25`), and `www/m19a.html` is the one page whose
 * subject WAS the copy's content.
 */
export const BASE_IN_HOME = Object.freeze([]);

/**
 * THE HOME'S OWN DIRECTORIES, AND THEY ARE THE XDG BASE DIRECTORY SPEC'S.
 *
 * `$XDG_CONFIG_HOME` defaults to `$HOME/.config`, `$XDG_DATA_HOME` to `$HOME/.local/share` and
 * `$XDG_STATE_HOME` to `$HOME/.local/state` (XDG Base Directory Specification,
 * <http://specifications.freedesktop.org/basedir/latest/>). `.local` is therefore not itself an XDG
 * directory and is not listed as one: it is the parent the spec's two defaults share, and it
 * appears in `ls ~` because they are made under it.
 *
 * THERE WAS NOWHERE THE SPEC NAMES FOR A SETTING TO GO, and one setting already existed:
 * `src/bin/desktop.mjs` wrote the taskbar's pin list as a bare `~/.taskbar-pins`. `std`'s
 * `CONFIG_HOME_REL` is the other half of this path and the pair is `SEED_DEST`/`HOME_DIR`'s pair
 * for its reason — a process may not import kernel code.
 *
 * **THE TWO HALVES ARE GATED BY MEASUREMENT AND NOT BY A DRIFT CHECK.** `www/shell.mjs` is where
 * `SEED_DEST`/`HOME_DIR` are compared, and these cannot be added there by the change that
 * introduced them; `bench/m31-fhs/probe.py` reads `std`'s names and the home's real listing at a
 * real prompt and asserts they agree, which is a stronger reading than a string comparison because
 * it fails when the directory is named right and absent.
 *
 * CREATED BY `ensureHome` AND NOT BY THE SEED, which is what makes them exist on a volume that
 * predates them. The seed runs once per volume (constraint 28) and `ensureHome` runs on every
 * writable boot, so a returning reader gets `~/.config` and a seeded one does not get it twice.
 */
export const HOME_DIRS = Object.freeze([".config", ".local/share", ".local/state"]);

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
 *
 * `!store.readOnly` is the expression a reader reaches for first and it is TRUE on a populated
 * volume; `probe.mjs --control` seeds one with it.
 */
export function maySeed(store) {
  return !!store && store.report !== null
    && store.report.mountable === MOUNT_FRESH
    && store.mode === MOUNT_RW
    && !!store.vfs;
}

/**
 * WHERE THE SESSION'S TREE USED TO BE. `SEED_DEST` was this until M26, and an existing volume still
 * carries it.
 *
 * NOTHING HERE CREATES IT, MOVES IT OR REMOVES IT. The seed runs once per volume and constraint 28
 * forbids installing over a tree a reader has edited, so a volume seeded before the rename was never
 * migrated — and a boot that silently moved it would be that constraint facing the other way, with
 * `rename`'s clobber (311) destroying the file the reader has now. `legacyTree` below only LOOKS,
 * which is why it is synchronous: a function that takes no `store.journal` cannot write.
 *
 * ONE CONSTANT, and `src/libos/std.mjs`'s `LEGACY_HOME_DIR` is the other half of the pair for
 * `SEED_DEST`/`HOME_DIR`'s reason — a process may not import kernel code. `www/shell.mjs`'s
 * `seedState` compares them and publishes `legacyDrift`.
 */
export const LEGACY_DEST = "/Users/Default";

/**
 * How many of the tree's top-level names the boot report carries. A boot notice is read on a page
 * and a volume's old home can hold any number of entries; the COUNT is always exact and `more` says
 * how many names were not listed, so the notice is never a wall and never silently partial.
 */
export const LEGACY_NAMES_MAX = 24;

/**
 * IS THERE STILL A TREE AT THE OLD NAME, AND IS ANY OF IT WORTH KEEPING? `{dir, present, kind,
 * entries, names, more, why}`.
 *
 * IT READS AND NEVER WRITES, which is the whole of its safety argument and is why it is sync: the
 * only calls it makes are `lstat` and `list`, neither of which produces a journal record. The
 * decision of what to do about the answer is the OWNER'S — `src/bin/oldhome.mjs` is the command —
 * because the investigation has to happen on a volume nobody here can see.
 *
 * `present: false` WITH AN EMPTY `why` IS THE COMMON CASE AND MUST STAY SILENT. A fresh volume has
 * no `/Users` at all, so ENOENT is not a problem to report; `why` is set only when the question
 * could not be ASKED (no read-write mount) or when the answer was something other than a directory.
 *
 * `entries` AND `names` BOTH, because neither alone lets a reader judge. A count says how much is
 * there and the names say whether any of it is theirs — a tree holding only the base's own
 * `bin include lib share skel` is a seed nobody edited, and one holding `notes.txt` is not.
 *
 * IT DOES NOT CALL `note`. The kernel's note channel is asserted at zero on workloads where nothing
 * may be refused (`fsState().notes`), and a legacy tree is a fact rather than a refusal. The field
 * is the channel; the sentence a reader reads is `www/shell.mjs`'s.
 */
export function legacyTree({ store }) {
  const report = {
    dir: LEGACY_DEST, present: false, kind: "", entries: 0, names: [], more: 0, why: "",
  };
  if (!store || !store.vfs || store.mode !== MOUNT_RW) {
    report.why = "this is not a read-write mount "
      + `(mode=${store && store.mode}, vfs=${!!(store && store.vfs)})`;
    return report;
  }
  // `lstat` AND NOT `exists`. A `/Users/Default` that is a FILE or a BROKEN SYMLINK is still a name
  // in the way and still something a reader has to be told about; `exists` resolves, so it answers
  // false for the second of those and loses the one case where the old name is occupied by
  // something a merge cannot walk.
  let st;
  try {
    st = store.vfs.lstat(CRED, LEGACY_DEST);
  } catch (error) {
    const code = error && error.code;
    // ABSENCE IS NOT A PROBLEM. ENOTDIR means a component above it is a file, which is the same
    // answer: there is no tree at that name.
    if (code === "ENOENT" || code === "ENOTDIR") return report;
    report.why = `${LEGACY_DEST} could not be read: ${String((error && error.message) || error)}`;
    return report;
  }
  report.present = true;
  report.kind = st.modeString || "";
  if (st.type !== DIR) {
    report.why = `${LEGACY_DEST} is not a directory (${report.kind})`;
    return report;
  }
  let rows;
  try {
    rows = store.vfs.list(CRED, LEGACY_DEST);
  } catch (error) {
    report.why = `${LEGACY_DEST} could not be listed: ${String((error && error.message) || error)}`;
    return report;
  }
  // SORTED, because a listing is in insertion order (`VFS.list`) and a notice whose names change
  // position between two boots of the same volume reads as a tree that changed.
  const names = rows.map((r) => r.name).sort();
  report.entries = names.length;
  report.names = names.slice(0, LEGACY_NAMES_MAX);
  report.more = Math.max(0, names.length - report.names.length);
  return report;
}

/**
 * The tail of a metadata mutation: the op the VFS has already applied, journalled, and the inode
 * whose last link went reclaimed AFTER the record is durable — a blob deleted ahead of the record
 * that unlinks it reappears after replay with nothing behind it (constraint 60).
 *
 * Exported because the kernel's mountpoint creation is its other caller. `metaOp` in
 * `src/kernel/calls.mjs` is the third and still carries its own copy.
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
 *
 * WHAT IT FIXES, AND IT WAS MEASURED AT A REAL PROMPT. `~` read `/usr/share` while the file manager
 * and the desktop were in the session tree: `pwd` → `/usr/share`, `echo $HOME` → `/usr/share`, and
 * `ls /home` → `nchafy/`, so the directory EXISTED. `std.sessionDir` falls back to `BASE_DIR` when
 * `stat(HOME_DIR)` refuses, `src/bin/sh.mjs` resolves its home ONCE at startup, and on a volume
 * that is not fresh the seed correctly declines (constraint 28) — so the home was created LAZILY,
 * by `src/bin/desktop.mjs`'s `ensureDeskDir`, AFTER the shell had cached the fallback. The shell's
 * home was racing a userland program's `mkdir`, and nothing refused anywhere.
 *
 * AN EMPTY DIRECTORY IS NOT A RESEED AND CONSTRAINT 28 IS UNTOUCHED. That constraint forbids
 * installing the base over a tree a reader has edited; this installs NOTHING. It creates a name and
 * stops — no file is written, nothing existing is touched, and a home that is already there is left
 * exactly as it is, empty included, because a reader who emptied it emptied it.
 *
 * IT RUNS WHERE THE VOLUME IS PREPARED and not in the first program that happens to need it, which
 * is the whole of the fix: a lazy `mkdir` is correct for whoever runs after it and wrong for
 * whoever ran before. `src/bin/desktop.mjs` keeps its own guard — it creates `Desktop`, not the
 * home — and that guard is now belt-and-braces rather than the only creator.
 *
 * `MOUNT_RW` AND NOTHING WEAKER. A volume that mounted read-only mounted read-only because its
 * superblock is bad, and writing a directory into one is constraint 28's refusal ignored. The
 * report says which conjunct refused, for `maySeed`'s reason.
 *
 * Returns `{ dir, made, existed, why }`. It never throws: a boot must not be lost to it.
 */
export async function ensureHome({ store, note = () => {} }) {
  const report = { dir: SEED_DEST, made: false, existed: false, why: "", xdg: [] };
  if (!store || !store.vfs || store.mode !== MOUNT_RW) {
    report.why = "this is not a read-write mount "
      + `(mode=${store && store.mode}, vfs=${!!(store && store.vfs)})`;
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
        // NOT ROLLED BACK, unlike the seed's. What is left is an empty `/home` and nothing else —
        // no bytes, no tree, no claim to be a session — and removing a directory in order to report
        // that a directory could not be made is a second write on a volume that just refused one.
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
   * CONSTRAINT 28 IS UNTOUCHED FOR `ensureHome`'S OWN RECORDED REASON: this installs NOTHING. It
   * creates names and stops, and `mkdirAt` leaves a directory that is already there exactly as it
   * is. It DOES put back a `~/.config` a reader deleted, and that is deliberate and is the
   * opposite of the skel rule: a desktop shortcut is a reader's to curate and `$XDG_CONFIG_HOME`
   * is infrastructure, like the home itself. A reader who wants no settings empties the directory;
   * one who deletes it gets an empty one back and loses nothing.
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
 * NOT THE WHOLE BASE ANY MORE, and `BASE_IN_HOME` carries why. The filter is applied at the TOP
 * LEVEL ONLY — a row there names a directory of `/usr` and the whole of it comes across — because
 * what is being decided is which of `/usr`'s own subjects belong to a session, and that question
 * has no answer one level further down.
 *
 * WHAT IS LEFT BEHIND IS COUNTED AND REPORTED, NEVER SKIPPED SILENTLY, which is the same rule this
 * walk already followed for an entry that is neither a directory nor a file — and the two lists
 * are SEPARATE because they mean opposite things: `skipped` refuses the whole seed and `left` is
 * the design. A seed that reported `files: 0` with nothing saying what it declined to copy is
 * indistinguishable from a base that failed to mount.
 *
 * WHAT NOT COPYING `bin/` DOES NOT DO: it does not take a program away. `/usr` stays mounted and
 * `src/bin/sh.mjs`'s search path ends in `/usr/bin`, which is where every program was being run
 * from already — `~/bin` was never on it.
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
    // The field, not a description of it: a reader comparing two volumes needs to know WHICH
    // conjunct refused.
    const mountable = store && store.report ? store.report.mountable : null;
    // "not a fresh read-write mount" rather than "not fresh": one of the three worlds this refuses
    // IS fresh and could not come up read-write, and a message that called it populated would send
    // a reader looking for a tree that is not there.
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
    //
    // THE OWNER'S BIT IS ENOUGH ONLY BECAUSE THERE IS ONE IDENTITY. The copy is owned by uid 0
    // (`CRED`) and `www/pagekernel.mjs` spawns every process as uid 0, so owner-write is the bit
    // that answers. The day a process runs as anyone else, a 0o644 root-owned copy answers EACCES
    // to the reader it was made for — then this has to chown to the session's uid, not widen.
    const written = await copyFile(store, path, bytes, mode | 0o200, view, made);
    if (written < 0) return fail(`copy ${label}${source}: errno ${-written}`);
    report.bytes += bytes.length;
    report.chunks += written;
    report.files += 1;
  }
  report.dirs = made.filter((m) => m.dir).length;

  // THE ONE OP THAT MAKES THE COPY VISIBLE.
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
  // per-file `fsync` costs 95 ms of the measured 208-248 and buys no durability a `close` has not
  // already taken (`close` commits, and a commit flushes the blob it publishes).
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
