/**
 * Can the filesystem's own structure be observed honestly from inside the OS? The gate for
 * `/proc/fsstat` and `src/views/debugfs.mjs`, in plain node, with no browser.
 *
 * Named by subject and not by milestone, which `CLAUDE.md` §What is where allows for the same
 * reason `range-optional/` and `shell-landing/` are: this is not a milestone's proof, so a row in
 * `MILESTONES.md` would be a row `audit()` requires a registered check for and there is none.
 *
 * Why it is a node probe and not a page. Every honesty rule under test is a decision inside a pure
 * function over bytes — `fsck`'s verdict on a torn journal, a renderer's choice between an absent
 * key and a zero, a walk's choice between a lower bound and a claim — and the whole point of
 * `src/fs/` being pure is that those are reachable in milliseconds without a Worker
 * (`scripts/fsfuzz.py`'s standing premise). A browser-driven check could only photograph the
 * window, and an inert view and a working one draw the same picture.
 *
 * The volume is real. The superblock, the snapshot image and the journal records are built with
 * `src/fs/superblock.mjs`, `src/fs/image.mjs` and `src/fs/journal.mjs`, and the verdict comes from
 * the real `fsck`; the inode tree is a real `VFS` with real hard links and real symlinks; the
 * `/proc` mount is the real `makeProcFS`; the stat records the program reads are written and read
 * back with the real `encodeFilestat`/`decodeFilestat`. Constraint 98: a double must not be gentler
 * than the thing it stands for.
 *
 * The two doubles, declared. (1) `Store` itself: the probe hands `makeProcFS` an object carrying
 * exactly the fields `src/kernel/procfs.mjs` reads off a Store — `mode`, `readOnly`, `generation`,
 * `slot`, `journalFirstSeq`, `seq`, `dirty`, `stats`, `vfs`, `report` — with the `vfs` and the
 * `report` real. A real Store would need an I/O worker and an OPFS. (2) the path router: `walk` and
 * `mountRows` make syscalls through an `env`, and this file resolves a path through the real
 * `MountTable` and calls the filesystem's own method. It does not implement `atPath`'s symlink
 * crossing (`src/kernel/calls.mjs`), so a symlink whose target leaves its filesystem reaches the
 * walk as a recorded refusal rather than as a crossing — which no clause here turns on, because
 * `lstat` does not follow a final component at all.
 *
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/fs-observe/probe.mjs
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/fs-observe/probe.mjs \
 *        --control assume-names
 *
 * The loader is `bench/m20-verbs/loader.mjs`: `src/views/debugfs.mjs` imports `/src/abi.mjs`, a
 * root-relative URL node resolves against the filesystem root, so this imports the file that ships
 * rather than a rewritten copy of it.
 */
import { VFS, FsError, DIR, FILE, LINK, encodeOp } from "../../src/fs/vfs.mjs";
import { encodeRecord } from "../../src/fs/journal.mjs";
import { encodeSuperblock, SUPER_BYTES } from "../../src/fs/superblock.mjs";
import { encodeImage } from "../../src/fs/image.mjs";
import { fsck, jsonSafe, MOUNT_RW, MOUNT_RO } from "../../src/fs/fsck.mjs";
import { MountTable, MNT_RO, FS_OPFS, FS_PROC, FS_DEV } from "../../src/fs/mounts.mjs";
import { ProcTable, RUNNING } from "../../src/kernel/table.mjs";
import { makeDevFS } from "../../src/kernel/devfs.mjs";
import { TraceRing } from "../../src/kernel/trace.mjs";
import { synthIno } from "../../src/kernel/synth.mjs";
import {
  MAX_INLINE, NAME_MAX, ENOENT, EACCES, EPERM, errName, MONO_ADVANCE_PER_PX,
  paletteFor, SCHEME_DEFAULT,
  DL_MAX_OPS, textOpCount, DL_TEXT, DL_FILL_RECT, textOfOps,
  S_IFMT, S_IFREG, S_IFDIR, S_IFLNK,
  FILESTAT_BYTES, encodeFilestat, decodeFilestat,
  STATFS_BYTES, encodeStatfs, decodeStatfs,
} from "../../src/abi.mjs";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PROCFS = new URL("../../src/kernel/procfs.mjs", import.meta.url);
const DEBUGFS = new URL("../../src/views/debugfs.mjs", import.meta.url);

/** Constraint 29: a credential is an argument on every path call, never instance state. */
const CRED = { uid: 0, gid: 0 };

/**
 * The controls. Each names the subset it MUST move; a control satisfied by any failure verifies
 * nothing, and one that takes the whole file down proves nothing about the clause it claims.
 *
 * Three are source substitutions over the modules that ship, which is `scripts/check.py`'s
 * `_patch_tree` idiom and the only honest way to price a defect: a clause written against a
 * hand-copied reproduction tests the copy. The fourth is the program's own declared flag —
 * `--assume-names` — reached here through the same option `run` passes, so the world the control
 * builds is the world a reader can get to.
 */
const CONTROLS = {
  "assume-names": {
    why: "`FOUND` reports the inode's `nlink` instead of the number of names the walk SAW, which "
       + "is the figure a reader writes by reflex. Over a subtree holding one of two links it "
       + "reads as a complete answer and nothing about the NAMES column being drawn can see it",
    readerOpts: { assumeNames: true },
    /* The `LINKS` column is not here, and that is the control being narrow rather than an
     * omission: `nlink` is the inode's own and this world reports it unchanged. A clause asserting
     * `LINKS` holding is what says the two columns are separate readings. */
    moves: [
      "a subtree holding one of two names reports FOUND as a lower bound",
      "a name count below the link count is marked as a bound and not as a total",
      /* Declared as two and widened by the run to three (`docs/PRACTICES.md` P3). A world that
       * prints `nlink` in `FOUND` prints it for a DIRECTORY too, where it is 2 plus the child
       * count — so the clause that a directory's found total is one goes with the other two. It
       * was measured by the run naming it, not foreseen. */
      "...and that total is one, because a second path to a directory cannot exist",
      /* And both DIRECTION marks, because this world prints `nlink` where the cell belongs and so
       * prints no glyph at all -- "3" for a walk that saw one name, "1" for a walk that saw two.
       * The PREDICATE clauses beside them are deliberately absent: `mismatch` is computed from the
       * names the walk really reached, so it is unmoved here, and that is what says the flag is a
       * reading of the walk rather than of the string the cell prints. */
      "...and the cell says which way, with a <",
      "...and the cell says which way, with a >",
    ],
  },
  "no-learning-gate": {
    why: "the two fact views are reachable without `--learn`, which is the tree as it shipped. On "
       + "its own that is only the owner's request unmet; what makes it a defect is the HALF of it "
       + "a tab strip cannot show -- the digits and the reducer answer a view the strip does not "
       + "draw, so a reader who presses 4 lands in a view with no tab to leave by",
    patch: {
      at: DEBUGFS,
      find: "export const shownViews = (learn) => (learn ? SHOWN.all : SHOWN.plain);",
      with: "export const shownViews = (learn) => (learn ? SHOWN.all : SHOWN.all);",
    },
    /* The press clauses are NOT here, and that is the measurement rather than an omission: the hit
     * test reads `shownViews` too, so in this world a press at the fourth slot answers the fourth
     * view -- correctly, for a strip that now draws five tabs. The gate is one expression and
     * every route reads it, so what moves is every clause about the view being unreachable and
     * nothing about the geometry. Two per fact view, plus the two set clauses. */
    moves: [
      "the two fact views exist and are marked as the learning ones",
      "a press on tab slot 3 answers no view without --learn",
      "a press on tab slot 4 answers no view without --learn",
      "...and the reducer refuses view 4 outright",
      "...and the reducer refuses view 5 outright",
    ],
    /* The wrap clause is deliberately NOT declared, and the control is what established that: it
       asserts the cycle stays inside whatever list is shown, so it holds in a world where that
       list is all five. It is a clause about the cycle and not about the gate, which is the
       distinction a declaration naming it would have blurred. */
  },
  "chrome-on-a-fact-view": {
    why: "the two fact views keep the grid's headings and the rule under them, which is the tree "
       + "before the man-page shape went in. A 92-character sentence under a `TERM` heading reads "
       + "as a cell that overflowed its column, and the reader is told the paragraph is data",
    patch: {
      at: DEBUGFS,
      find: "  if (!v.prose) {",
      with: "  if (true) {",
    },
    /* Four and not two: the headings survive the patch on their own -- they are suppressed by
     * `col.head` being empty, which this does not touch -- so only the RULE clauses move. The
     * heading clauses are named here as the half that must HOLD, which is what stops a reader of
     * a passing run reading this as a check on the headings. */
    moves: [
      "...and the super view draws no rule under them",
      "...and the journal view draws no rule under them",
    ],
  },
  "headings-on-a-fact-view": {
    why: "the fact views declare the grid's three headings again. Nothing clips a view's text "
       + "(constraint 355), so `VALUE`'s heading is drawn over the term column of a view whose "
       + "terms are 38 characters wide, and `WHEN` lands in the middle of the paragraph",
    patch: {
      at: DEBUGFS,
      /* The needle carried `right: false` and that field is gone from `FACT_COLUMNS`, so the
       * substitution matched 0 times and `load` exited 2: the control reached nothing and had been
       * doing so since the field was dropped. Found by running every control after an unrelated
       * change, and the refusal is the guard working -- a needle that must appear a KNOWN number of
       * times is what stops a control passing over a world it never built. */
      find: '  { id: "term", head: "", x: PAD, bold: true,',
      with: '  { id: "term", head: "TERM", x: PAD, bold: true,',
    },
    moves: [
      "the super view draws no column headings",
      "the journal view draws no column headings",
    ],
  },
  "dirs-by-nlink": {
    why: "`FOUND` is compared against a directory's `nlink`, which is ext2's count of the entries "
       + "pointing AT it — its own `.`, each child's `..`, and its parent's name — and not a count "
       + "of paths. A walk finds one name for a directory and can never find two, so the `<` mark "
       + "fired on EVERY directory row of a healthy tree and `underLinked` equalled the directory "
       + "count. A mark that fires on every row carries no reading",
    patch: {
      at: DEBUGFS,
      find: '  return inode.t === "d" ? 1 : inode.nlink;',
      with: "  return inode.nlink;",
    },
    /* The file-with-two-names clauses are NOT here, and that is the control being narrow: this
     * world leaves a real missing name correctly marked, which is what says the repair narrowed
     * the mark rather than removing it. */
    moves: [
      "...yet every directory reports FOUND as a TOTAL and not as a bound",
      "...and that total is one, because a second path to a directory cannot exist",
      "a whole-tree walk reports NO inode with names outside it",
      "...while a subtree that misses a name reports exactly that one",
      /* ...and the FOUND column's own mark, which is the same defect seen on the screen rather
       * than in a counter. Measured in this world: 3 of 6 rows marked on a healthy tree, and TWO
       * amber cells in a window where one is wanted. The ink clause moving is what makes
       * "a mark that fires on every row carries no reading" a reading and not a slogan. */
      "a whole-tree walk marks NO row, because every name an inode has was reached",
      "...and the account agrees with the column about that",
      "exactly one cell of the drawn table is in the mark's ink",
      "...and it is the FOUND cell that disagrees",
    ],
  },
  "zero-for-absent": {
    why: "an absent `/proc/fsstat` key is drawn as `0` instead of as the unknown mark — "
       + "constraints 353 and 354's defect, where a figure the kernel never published reads as a "
       + "measurement",
    patch: {
      at: DEBUGFS,
      find: 'return v === undefined || v === "" ? UNKNOWN_CELL : v;',
      with: 'return v === undefined || v === "" ? "0" : v;',
    },
    moves: [
      "a key the kernel did not publish draws the unknown mark",
      "...and never a zero",
      "a volume with no store publishes no figures rather than zeroes",
    ],
  },
  "clean-over-torn": {
    why: "`/proc/fsstat` reports a clean replay over a journal whose tail was DISCARDED — D7's own "
       + "shape applied to the filesystem: a view that silently drops records shows a clean "
       + "picture of a broken volume",
    patch: {
      at: PROCFS,
      find: 'put("bootstopped", jr.stopped === null ? "-" : jr.stopped);',
      with: 'put("bootstopped", "-");',
    },
    moves: [
      "a torn journal names the refusal that stopped replay",
      "a torn journal is marked in the JOURNAL view",
    ],
  },
  "device-published": {
    why: "`/proc/fsstat` publishes which device the volume is on, which constraint 364 forbids by "
       + "the owner's own instruction. The refusal was recorded in a docstring and asserted by a "
       + "clause that had no control, so it was an assertion over something that never happened "
       + "and could not be shown capable of failing",
    patch: {
      at: PROCFS,
      /* The substitute expression is wrong, and that is why it is the right one to inject. It
       * answers `"opfs"` on a ramdisk boot: `src/kernel/kernel.mjs` registers the root as
       * `type: FS_OPFS` with no `ramMode` branch, and `src/fs/mounts.mjs` sets
       * `durable: type === FS_OPFS`, so `durable` is true on the fallback device. Measured in
       * Firefox over four profiles at 7ef3131 — `permanent-private` and `reject-all-cookies` both
       * refuse the sync handle with `SecurityError` and boot `store: 'ram'` with a durable root.
       * `durable` means "a mutation here must be journalled", not "survives the tab".
       *
       * So this is the mistake a careless edit makes, which is what a control is for: injecting a
       * CORRECT implementation of a forbidden feature would test a world nobody would ship. If
       * this expression is ever promoted into real code on the strength of looking plausible,
       * `/proc/fsstat` reports `opfs` to every reader on the fallback, silently, because `put`
       * stringifies and nothing throws. The clause tests presence, so what moves it is the
       * `store:` line existing at all and not the value being right. */
      find: 'put("mode", store.mode);',
      with: 'put("mode", store.mode);\n      put("store", root && root.durable ? "opfs" : "ram");',
    },
    moves: [
      "the device the volume is on is NOT published (constraint 364)",
    ],
  },
  "field-renamed": {
    why: "one field this file names is no longer the one the kernel carries, which is what a "
       + "rename or a reshaped accessor leaves behind. `put` stringifies and 41 of its 44 call "
       + "sites are unguarded, so the row publishes the word `undefined` as a value — nothing "
       + "throws, no key goes missing, and a reader cats a word that looks like a reading",
    patch: {
      at: PROCFS,
      /* A rename and not a deleted accessor, because the loud failure is not the one that needs a
       * clause: wiring `fs` to `fsState()` makes `store` a STRING, and `store.stats.journalAppends`
       * throws a sentence later. The silent half is a single field, which is this. */
      find: 'put("mode", store.mode);',
      with: 'put("mode", store.modeName);',
    },
    moves: [
      "no published value is the word `undefined`",
      "the live mode is published",
    ],
  },
  "blob-join-unfiltered": {
    why: "the blob table's names are joined on the inode NUMBER alone, so a generated filesystem's "
       + "path hash can be shown as a name that reaches a blob on the durable volume",
    patch: {
      at: DEBUGFS,
      find: "const inode = volumeDev === undefined ? undefined "
          + ": index.get(inoKey(volumeDev, b.ino));",
      /* The union and not the first match, because `find` is rescued by insertion order: the real
       * file's row is built before the colliding one, so an unfiltered `find` happens to answer
       * the right names and the control would verify nothing. `undefined` is preserved when
       * nothing matches, so the clause about a blob the walk never reached stays untouched —
       * a control that also moved that one would be about two defects. */
      with: "const inode = ((ms) => (ms.length ? { names: ms.flatMap((i) => i.names) } "
          + ": undefined))([...index.values()].filter((i) => i.ino === String(b.ino)));",
    },
    moves: [
      "a /proc inode sharing a blob's number is not shown as one of its names",
    ],
  },
};

const argv = process.argv.slice(2);
const wanted = argv.includes("--control") ? argv[argv.indexOf("--control") + 1] : null;
if (argv.includes("--controls")) {
  for (const [name, c] of Object.entries(CONTROLS)) {
    console.log(`--control ${name}\n  ${c.why}\n  moves ${c.moves.length} clause(s)`);
  }
  process.exit(0);
}
if (wanted && !CONTROLS[wanted]) {
  console.error(`no control named ${JSON.stringify(wanted)}. `
    + `Have: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}
const control = CONTROLS[wanted] || null;

/**
 * Import a module that ships, or a patched copy of it. The patch MUST match exactly once — a
 * substitution that matched twice, or not at all, would be a control whose world nobody built.
 *
 * The copy lands outside the tree, so a relative import is re-pointed at the real file. A
 * root-relative `/src/...` specifier is left alone: `bench/m20-verbs/loader.mjs` is registered for
 * the whole process and resolves it wherever the importer sits.
 */
async function load(url, patch) {
  if (!patch || patch.at.href !== url.href) return import(url.href);
  const src = readFileSync(url, "utf8");
  const hits = src.split(patch.find).length - 1;
  if (hits !== 1) {
    console.error(`control patch matched ${hits} times, not once: ${JSON.stringify(patch.find)}`);
    process.exit(2);
  }
  const patched = src.replace(patch.find, patch.with)
    .replace(/from "\.\.\/([^"]+)"/g,
      (_m, rel) => `from ${JSON.stringify(new URL(`../../src/${rel}`, import.meta.url).href)}`)
    .replace(/from "\.\/([^"]+)"/g, (_m, rel) => {
      const abs = new URL(`../../src/kernel/${rel}`, import.meta.url).href;
      return `from ${JSON.stringify(abs)}`;
    });
  const at = join(mkdtempSync(join(tmpdir(), "fs-observe-")), url.pathname.split("/").pop());
  writeFileSync(at, patched);
  return import(pathToFileURL(at).href);
}

const procfsMod = await load(PROCFS, control && control.patch);
const debugfsMod = await load(DEBUGFS, control && control.patch);
const { makeProcFS } = procfsMod;
const R = debugfsMod.DEBUGFS_READERS;
const M = debugfsMod.DEBUGFS_METRICS;
/* The module itself, for the three exports that are not on either table: `VIEWS`, `shownViews` and
   the reducer. `R.VIEWS` is the readers' own copy of the same frozen rows. */
const D = debugfsMod;
/** The control's options, or none. Threaded through every `nameRows` call below. */
const OPTS = (control && control.readerOpts) || {};

const clauses = [];
const clause = (name, got, want) => clauses.push({ name, got, want, ok: got === want });
const clauseThat = (name, ok, detail) => clauses.push({
  name, ok: !!ok, got: ok ? true : detail, want: true,
});

// =================================================================================================
// The volume. A real inode tree, a real snapshot and a real journal.
// =================================================================================================

/**
 * A deterministic clock. `VFS` has no default on purpose: a parse path that reads the wall clock is
 * not a function of its input, so it is not fuzzable (`src/fs/vfs.mjs`).
 */
function clock() {
  let t = 1000;
  return () => (t += 1);
}

/**
 * The tree every clause below is about:
 *
 *   /a            a directory
 *   /a/f          a file, committed at generation 1
 *   /a/g          the same inode, by a hard link — one inode, two names
 *   /a/to-f       a symlink whose target is `/a/f` — a name whose content is a path
 *   /b            a second directory
 *   /b/rewritten  a file committed three times, so its blob is `ino.3`
 *
 * `files` names the inodes so a clause can ask for one rather than guessing at a number.
 */
function tree() {
  const vfs = new VFS({ now: clock() });
  vfs.mkdir(CRED, "/a");
  vfs.mkdir(CRED, "/b");
  const f = vfs.openDecision(CRED, "/a/f", { create: true });
  vfs.commit(f.ino, 1, 41);
  vfs.link(CRED, "/a/f", "/a/g");
  vfs.symlink(CRED, "/a/f", "/a/to-f");
  const rewritten = vfs.openDecision(CRED, "/b/rewritten", { create: true });
  for (let gen = 1; gen <= 3; gen += 1) vfs.commit(rewritten.ino, gen, gen * 100);
  return { vfs, files: { f: f.ino, rewritten: rewritten.ino } };
}

/**
 * One snapshot slot's bytes, built the way `Store.snapshotHeld` builds them: the 40-byte superblock
 * and then the image, in one buffer. The journal sequence the image names is the sequence the
 * journal's first record carries, which is what lets `replay` see a missing first record at all.
 */
function slotBytes(vfs, generation, firstSeq) {
  const counted = vfs.stats();
  const image = encodeImage({ ...vfs.serialize(), journalFirstSeq: String(firstSeq) });
  const sb = encodeSuperblock({
    generation, inodeCount: counted.inodes, nextIno: counted.nextIno,
  });
  const out = new Uint8Array(sb.length + image.length);
  out.set(sb, 0);
  out.set(image, sb.length);
  return out;
}

/** A journal file: the ops, each in a real record, from `firstSeq` upward. */
function journalBytes(ops, firstSeq) {
  const parts = ops.map((op, i) => encodeRecord(BigInt(firstSeq) + BigInt(i), encodeOp(op)));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/**
 * A mount of a real volume: the bytes, through the real `fsck`, into the double `makeProcFS` reads.
 *
 * `stats` is the only invented field and it is a counter block the renderer copies verbatim, so
 * every figure drawn from it is this file's own number and no clause asserts a value it did not
 * put there.
 */
function mountVolume({ snapshot, journal, firstSeq = 0, stats = {} } = {}) {
  const report = fsck({ slots: [snapshot, null, null], journal, blobs: null, now: () => 2000 });
  const counters = {
    journalAppends: 7, journalFlushes: 3, journalBurns: 0, snapshots: 1,
    blobWrites: 11, blobFlushes: 5, casRefusals: 0, ...stats,
  };
  const seq = BigInt(firstSeq) + BigInt((report.journal && report.journal.records) || 0);
  return {
    report,
    store: {
      mode: report.mountable,
      readOnly: report.mountable !== MOUNT_RW,
      generation: BigInt(1),
      slot: 0,
      journalFirstSeq: BigInt(firstSeq),
      seq,
      dirty: true,
      stats: counters,
      vfs: report.vfs,
      // jsonSafe as the real store does it: the report crosses a postMessage and a JSON boundary,
      // so every 64-bit field in it is a string by the time a renderer sees it. A probe handing
      // BigInts here would be testing a shape the kernel never produces.
      report: jsonSafe({ ...report, vfs: undefined, lock: { ok: true } }),
    },
  };
}

/** The real `/proc`, over a real mount table, with the volume as its `fs` source. */
function procOf(store, { withFs = true } = {}) {
  const table = new ProcTable(128);
  const p = table.alloc();
  p.state = RUNNING;
  p.cmdline = "/usr/bin/debugfs";
  p.cwd = "/";
  const mounts = new MountTable();
  mounts.add("/", { fs: store && store.vfs ? store.vfs : { tag: "opfs" }, type: FS_OPFS });
  const proc = makeProcFS({
    table: () => table,
    mounts: () => mounts,
    fs: withFs ? () => ({ store, notes: 2, why: "" }) : undefined,
  });
  proc.setDev(mounts.add("/proc", { fs: proc, type: FS_PROC, flags: MNT_RO }).dev);
  const dev = makeDevFS({ trace: () => new TraceRing(4096, { enforce: false }) });
  dev.setDev(mounts.add("/dev", { fs: dev, type: FS_DEV, flags: MNT_RO }).dev);
  return { proc, dev, mounts, table, pid: p.pid };
}

const textOf = (fs, rel) => new TextDecoder().decode(fs.bytesAt(rel));

// =================================================================================================
// 1. `/proc/fsstat` publishes the volume's state, in the two tenses, over a clean volume.
// =================================================================================================
const clean = (() => {
  const { vfs, files } = tree();
  const snapshot = slotBytes(vfs, 1, 0);
  // Two ops after the snapshot, so the journal holds records the image does not.
  const later = new VFS({ now: clock() });
  void later;
  const ops = [
    { k: "mkdir", ino: 900, dir: 1, name: "c", mode: 0o755, uid: 0, gid: 0, t: 1500 },
    { k: "commit", ino: files.f, gen: 2, size: 77, prevGen: 1, t: 1501 },
  ];
  return { ...mountVolume({ snapshot, journal: journalBytes(ops, 0), firstSeq: 0 }), files, vfs };
})();

{
  const { proc } = procOf(clean.store);
  const text = textOf(proc, "/fsstat");
  const facts = R.parseKeyed(text);

  clause("a clean volume mounts read-write", clean.report.mountable, MOUNT_RW);
  clause("/proc/fsstat names which halves it published", facts.groups,
    "volume journal tree boot blobs");
  clause("...and names the mount it is about", facts.volume, "/");
  clause("the live mode is published", facts.mode, MOUNT_RW);

  // The two tenses. `records` is the live journal's length and `bootrecords` is what replay
  // accepted at mount; both are present and neither stands in for the other.
  clause("the records a crash would replay are the kernel's own subtraction",
    facts.records, String(BigInt(clean.store.seq) - BigInt(clean.store.journalFirstSeq)));
  clause("...and that is the two records appended after the snapshot", facts.records, "2");
  clause("replay reached the end of the journal", facts.bootstopped, R.JOURNAL_RAN_CLEAN);
  clause("...so no tail was discarded", facts.bootdiscarded, "0");
  clause("...and every accepted record was applied", facts.bootapplied, facts.bootrecords);

  // The second independent record of one FACT, which is what fsck compares.
  const live = clean.store.vfs.stats();
  clause("the live inode count is published", facts.inodes, String(live.inodes));
  clause("the superblock's own inode count is published beside it", facts.bootinodes !== undefined,
    true);
  clauseThat("...and the two are separate keys, not one",
    facts.inodes !== undefined && facts.bootinodes !== undefined
      && Object.keys(facts).filter((k) => k === "inodes").length === 1,
    Object.keys(facts).join(","));

  // The refusals, asserted. A refusal nobody checks is a refusal that comes back.
  clauseThat("the device the volume is on is NOT published (constraint 364)",
    !/(^|\n)store:/.test(text) && !/(^|\n)storeWhy:/i.test(text), text.slice(0, 200));
  clauseThat("no fsck problem paragraph is published",
    !text.includes("constraint 28") && !text.includes("READ-ONLY:"), text.slice(0, 200));
  clause("...and the problem kinds are, instead", facts.bootproblemkinds, "-");
  clause("...with their count", facts.bootproblems, "0");

  // The format's own invariant: `key:\tvalue`, one line each.
  const head = text.split("\n\n")[0];
  clauseThat("every header line is exactly one key and one value",
    head.split("\n").filter(Boolean).every((l) => l.split("\t").length === 2),
    head.split("\n").find((l) => l && l.split("\t").length !== 2));

  /* No value is the word `undefined`, which is a CLASS and not one wiring. `put` stringifies, and
   * 41 of its 44 call sites are unguarded, so any field this file names that the kernel stops
   * carrying — a rename, a reshaped accessor, a key that moved — publishes `undefined` into a row
   * a reader cats, with nothing thrown and no key missing. Absent and unknown are the two honest
   * answers (353, 354) and this is a third that looks like a reading. Asserted over the whole text
   * rather than per key, because the next such field is not one this clause could name. */
  const undef = text.split("\n")
    .filter((l) => l.split("\t").slice(1).some((v) => v === "undefined"));
  clauseThat("no published value is the word `undefined`",
    undef.length === 0, undef[0] || "<none>");

  // Volatile: a stat then a read of this file disagree by construction, so it publishes no size.
  clause("the file publishes no size, as /proc's volatile files do",
    proc.stat({}, "/fsstat").size, 0);
  clause("...and /proc lists it",
    proc.listRel("/").some((e) => e.name === "fsstat"), true);
  clause("...and refuses a write-open with EROFS", (() => {
    try { proc.openDecision({}, "/fsstat", { wantW: true }); return "<no throw>"; } catch (e) {
      return e.code;
    }
  })(), "EROFS");
}

// =================================================================================================
// 2. It is regenerated per read. M3's own property, re-asserted for this row: a cached answer is
//    what makes a killed process linger in `ls /proc`, and here it would make a write invisible.
// =================================================================================================
{
  const { proc } = procOf(clean.store);
  const before = R.parseKeyed(textOf(proc, "/fsstat"));
  const added = clean.store.vfs.openDecision(CRED, "/a/new", { create: true });
  clean.store.vfs.commit(added.ino, 1, 9);
  const after = R.parseKeyed(textOf(proc, "/fsstat"));
  clause("a file created between two reads moves the live inode count",
    Number(after.inodes) - Number(before.inodes), 1);
  clause("...and the live blob count", Number(after.blobs) - Number(before.blobs), 1);
  clause("...and the superblock's count does NOT move, because the snapshot did not",
    after.bootinodes, before.bootinodes);
}

// =================================================================================================
// 3. The BLOB table: where a file's bytes are, and what a rewrite does to the name.
// =================================================================================================
{
  const { proc } = procOf(clean.store);
  const text = textOf(proc, "/fsstat");
  const facts = R.parseKeyed(text);
  const rows = R.parseBlobTable(text);

  clause("every committed generation has a row", rows.length, Number(facts.blobs));
  clause("...and the kernel says how many it showed", facts.blobsshown, String(rows.length));
  clauseThat("every row's blob name is the kernel's own, and is `ino.gen`",
    rows.every((r) => r.blob === `${r.ino}.${r.gen}`),
    JSON.stringify(rows.find((r) => r.blob !== `${r.ino}.${r.gen}`)));
  const rewritten = rows.find((r) => Number(r.ino) === clean.files.rewritten);
  clause("a file committed three times is at generation 3", rewritten && rewritten.gen, "3");
  clause("...and its blob name says so", rewritten && rewritten.blob,
    `${clean.files.rewritten}.3`);
  // The field order is read off the header and not assumed, so a column added to the kernel's row
  // shifts nothing in the reader.
  const reordered = R.parseBlobTable("x:\ty\n\ngen\tino\tsize\tblob\n4\t9\t12\t9.4\n");
  clause("the table's field order is read off its header", reordered[0].ino, "9");
  clause("...both ways", reordered[0].gen, "4");
}

// =================================================================================================
// 4. The BLOB table's limit is derived, published, and bites — constraint 352's shape. A smaller
//    window is a reader's loss and nothing else, so the loss is a reading rather than a silence.
// =================================================================================================
{
  const vfs = new VFS({ now: clock() });
  vfs.mkdir(CRED, "/many");
  // Enough committed generations that the derived cap is reached. The cap is about one inline
  // reply's room, so the figure is the kernel's and this loop only has to exceed it.
  for (let i = 0; i < 1200; i += 1) {
    const d = vfs.openDecision(CRED, `/many/f${i}`, { create: true });
    vfs.commit(d.ino, 1, i);
  }
  const snapshot = slotBytes(vfs, 1, 0);
  const { store } = mountVolume({ snapshot, journal: new Uint8Array(0), firstSeq: 0 });
  store.vfs = vfs;
  const { proc } = procOf(store);
  const text = textOf(proc, "/fsstat");
  const facts = R.parseKeyed(text);
  const rows = R.parseBlobTable(text);
  const limit = Number(facts.blobslimit);

  clauseThat("the published limit is below the blob count, so the bound bit",
    limit > 0 && limit < Number(facts.blobs), `${facts.blobslimit} of ${facts.blobs}`);
  clause("the rows shown are the limit and not the count", rows.length, limit);
  clause("...and the kernel's own census agrees", facts.blobsshown, String(limit));
  clauseThat("the whole file still fits one inline reply",
    proc.bytesAt("/fsstat").length <= MAX_INLINE, proc.bytesAt("/fsstat").length);
  // Sorted by inode, so two reads of a growing volume keep the same rows.
  clauseThat("the kept rows are the lowest inodes, so two reads agree",
    rows.every((r, i) => i === 0 || Number(r.ino) >= Number(rows[i - 1].ino)),
    "out of order");
}

// =================================================================================================
// 5. A torn JOURNAL is named, and the tail is reported as discarded. This is the half nothing in
//    the system published: `replay` has always stopped at the first record it will not accept
//    (`src/fs/journal.mjs`), and until `/proc/fsstat` no process could find out that it had.
// =================================================================================================
const torn = (() => {
  const { vfs, files } = tree();
  const snapshot = slotBytes(vfs, 1, 0);
  const ops = [
    { k: "commit", ino: files.f, gen: 2, size: 77, prevGen: 1, t: 1501 },
    { k: "commit", ino: files.f, gen: 3, size: 78, prevGen: 2, t: 1502 },
  ];
  const whole = journalBytes(ops, 0);
  // Torn mid-record, which is what a crash between a write and its flush leaves. Five bytes into
  // the second record's header, so the tear is in a header and `decodeRecord` refuses it on the
  // length or the CRC rather than on a short payload.
  const cut = whole.subarray(0, whole.length - 9);
  return { ...mountVolume({ snapshot, journal: cut, firstSeq: 0 }), files, whole, cut };
})();

{
  const { proc } = procOf(torn.store);
  const text = textOf(proc, "/fsstat");
  const facts = R.parseKeyed(text);

  clause("a torn journal mounts READ-ONLY and is not reseeded (constraint 28)",
    torn.report.mountable, MOUNT_RO);
  clause("a torn journal names the refusal that stopped replay",
    facts.bootstopped !== R.JOURNAL_RAN_CLEAN && facts.bootstopped !== M.UNKNOWN_CELL, true);
  clause("...and says at which byte", facts.bootstoppedat !== undefined, true);
  clauseThat("...and how many tail bytes were DISCARDED rather than applied",
    Number(facts.bootdiscarded) > 0, facts.bootdiscarded);
  clause("...and counts the problem", Number(facts.bootproblems) > 0, true);
  clauseThat("...and says it was about the journal",
    (facts.bootproblemkinds || "").split(",").includes("journal"), facts.bootproblemkinds);
  clause("the surviving prefix was still applied", facts.bootapplied, "1");
  clause("the live mount is read-only", facts.readonly, "1");

  const rows = R.factRows(R.JOURNAL_ROWS, facts);
  const view = R.VIEWS.find((v) => v.id === "journal");
  const stopped = rows.find((r) => r.key === "bootstopped");
  clauseThat("the JOURNAL view asks for the key that carries it",
    stopped !== undefined, R.JOURNAL_ROWS.map((r) => r.key).join(","));
  clauseThat("a torn journal is marked in the JOURNAL view", view.mark(stopped), stopped);
  clauseThat("...and a clean one is not",
    !view.mark(R.factRows(R.JOURNAL_ROWS, R.parseKeyed(textOf(procOf(clean.store).proc, "/fsstat")))
      .find((r) => r.key === "bootstopped")),
    "a clean journal was marked");
}

// =================================================================================================
// 6. No volume at all. Absent and zero are different claims, so a kernel with no Store publishes
//    no figures rather than a file full of zeroes.
// =================================================================================================
{
  const { proc } = procOf(null, { withFs: true });
  const facts = R.parseKeyed(textOf(proc, "/fsstat"));
  clause("an unmounted volume says so", facts.mounted, "0");
  clause("...and publishes only the volume group", facts.groups, "volume");
  clause("...and publishes no inode count at all, rather than a zero", facts.inodes, undefined);
  clause("...nor a journal sequence", facts.seq, undefined);

  const noSource = procOf(null, { withFs: false });
  const bare = R.parseKeyed(textOf(noSource.proc, "/fsstat"));
  clause("a kernel that published no filesystem state at all says that too", bare.mounted, "0");
  clauseThat("...with an empty group list rather than an absent one",
    bare.groups === "" && Object.prototype.hasOwnProperty.call(bare, "groups"),
    JSON.stringify(bare));
  clauseThat("...and a reason", (bare.why || "").length > 0, bare.why);
}

// =================================================================================================
// The program's derivation, over a real filesystem reached through a real mount table.
// =================================================================================================

/** The S_IF* bits for a VFS type string. `writeStat` in `src/kernel/calls.mjs` is the real one;
 *  this mirrors it so the record the program reads is the record the kernel writes. */
const TYPE_BITS = { [FILE]: S_IFREG, [DIR]: S_IFDIR, [LINK]: S_IFLNK };

/**
 * An `env` over a real mount table: `lstat`, `readlink`, `statfs` and `std.listDir`, each resolving
 * through `MountTable.resolve` and calling the filesystem's own method.
 *
 * Every stat goes through the real codec. `encodeFilestat` then `decodeFilestat`, so the program
 * reads BigInt `dev`/`ino`/`size` and an `S_IFMT`-carrying mode exactly as it does in the product —
 * and a type the ABI has no bit for arrives as 0, which is the `?` branch of `typeLetter`.
 *
 * `statfs` mirrors `HANDLERS.statfs`: a non-root mount answers out of its own `statfs()` and the
 * durable volume's figures are built from `vfs.stats()` with `bsize` 1, because OPFS has no block
 * device under it.
 */
function envOver(mounts, vfs) {
  const record = new Uint8Array(FILESTAT_BYTES);
  const sfs = new Uint8Array(STATFS_BYTES);
  const route = (path, fn) => {
    const at = mounts.resolve(path);
    try {
      return fn(at.mount, at.rel);
    } catch (e) {
      if (e instanceof FsError) return -(({ ENOENT, EACCES })[e.code] ?? ENOENT);
      throw e;
    }
  };
  const env = {
    pid: 1,
    fs: {
      lstat: (path) => route(path, (mount, rel) => {
        const info = mount.fs.lstat(CRED, rel);
        encodeFilestat(new DataView(record.buffer), 0, {
          dev: BigInt(info.dev !== undefined ? info.dev : mount.dev),
          ino: BigInt(info.ino),
          mode: (TYPE_BITS[info.type] ?? 0) | (info.mode & 0o7777),
          nlink: info.nlink,
          uid: info.uid,
          gid: info.gid,
          size: BigInt(info.size),
          atimeNs: 0n, mtimeNs: 0n, ctimeNs: 0n,
        });
        return decodeFilestat(new DataView(record.buffer), 0);
      }),
      readlink: (path) => route(path, (mount, rel) => mount.fs.readlink(CRED, rel)),
      statfs: (path) => route(path, (mount) => {
        if (mount.fs !== vfs) {
          encodeStatfs(new DataView(sfs.buffer), 0, mount.fs.statfs());
          return decodeStatfs(new DataView(sfs.buffer), 0);
        }
        const counted = vfs.stats();
        encodeStatfs(new DataView(sfs.buffer), 0, {
          blocks: 0, bfree: 0, files: counted.inodes, ffree: 0, bsize: 1, namemax: NAME_MAX,
        });
        return decodeStatfs(new DataView(sfs.buffer), 0);
      }),
    },
    std: {
      listDir: (_env, path) => route(path, (mount, rel) => {
        if (typeof mount.fs.listRel === "function") return mount.fs.listRel(rel);
        return mount.fs.list(CRED, rel);
      }),
    },
  };
  return env;
}

// =================================================================================================
// 7. The walk and the index: a name and an inode are separate, and a hard link is one inode with
//    two names.
// =================================================================================================
const built = tree();
{
  const mounts = new MountTable();
  mounts.add("/", { fs: built.vfs, type: FS_OPFS });
  const env = envOver(mounts, built.vfs);

  const walked = R.walk(env, "/", R.WALK_MAX);
  clause("the walk reached every entry in the tree", walked.entries.length, 7);
  clause("...and listed every directory", walked.dirs, 3);
  clause("...and refused nothing", walked.refusals.length, 0);
  clause("...and did not hit its bound", walked.truncated, false);

  const index = R.indexByInode(walked.entries);
  // 7 names over 6 inodes: `/a/f` and `/a/g` are one inode.
  clause("two names collapse onto one inode", index.size, 6);
  const rows = R.nameRows(index, OPTS);
  const linked = rows.find((r) => Number(r.ino) === built.files.f);
  clause("a hard link is one row", linked !== undefined, true);
  clause("...with the inode's own link count", linked.links, "2");
  clause("...and both names on it", linked.found, "2");
  clauseThat("...and the two names are the two paths",
    linked.names.includes("/a/f") && linked.names.includes("/a/g"), linked.names);
  const view = R.VIEWS.find((v) => v.id === "names");
  clauseThat("the NAMES view marks it", view.mark(linked), linked);

  // A symlink is a name whose content is a path, and the walk does not follow it.
  const link = rows.find((r) => r.t === "l");
  clause("a symlink is its own inode", link !== undefined, true);
  clauseThat("...and its row names the target it carries",
    link.names.includes("-> /a/f"), link.names);
  clauseThat("...and the target's inode is not reached through it",
    rows.filter((r) => Number(r.ino) === built.files.f).length === 1, rows.length);
}

// =================================================================================================
// 8. `FOUND` is a lower bound and `LINKS` is the inode's. The clause the `assume-names` control
//    moves, and the reason the two columns exist.
// =================================================================================================
{
  const mounts = new MountTable();
  mounts.add("/", { fs: built.vfs, type: FS_OPFS });
  const env = envOver(mounts, built.vfs);
  // `/b` holds neither of `/a/f`'s two names, so a walk rooted there sees the inode zero times;
  // a walk rooted at a directory holding one of them is the case that matters, so link one in.
  built.vfs.link(CRED, "/a/f", "/b/also-f");
  const walked = R.walk(env, "/b", R.WALK_MAX);
  const rows = R.nameRows(R.indexByInode(walked.entries), OPTS);
  const partial = rows.find((r) => Number(r.ino) === built.files.f);
  clause("a subtree holding one of two names reports FOUND as a lower bound",
    partial && partial.found, "<1");
  clause("...and still reports the inode's own LINKS", partial && partial.links, "3");
  clauseThat("a name count below the link count is marked as a bound and not as a total",
    partial && partial.found.startsWith("<"), partial && partial.found);
  // The whole tree agrees with itself: walked from `/`, all three names are found and the mark
  // goes away. This is the positive control for the clause above — without it, a program that
  // always wrote `<` would pass.
  const all = R.nameRows(R.indexByInode(R.walk(env, "/", R.WALK_MAX).entries), OPTS);
  const whole = all.find((r) => Number(r.ino) === built.files.f);
  clause("a walk that reaches every name reports a total and not a bound", whole && whole.found,
    "3");

  /* A directory's link count is not a count of paths, and comparing the two put a `<` on every
   * directory row. `src/fs/vfs.mjs:265` starts a directory at 2 — its own `.` and its parent's
   * entry — and `:835` adds one per child directory, while a walk over paths finds one name and
   * can never find two, `link` on a directory being -EPERM. So the mark fired on every row of a
   * healthy tree and `underLinked` equalled the directory count. */
  const dirs = all.filter((r) => r.t === "d");
  clauseThat("the tree really holds directories, so the clauses below are over a non-empty set",
    dirs.length > 1, dirs.length);
  clauseThat("every directory's LINKS exceeds the one path that reaches it, which is the trap",
    dirs.every((r) => Number(r.links) > 1), dirs.map((r) => `${r.ino}:${r.links}`).join(" "));
  clauseThat("...yet every directory reports FOUND as a TOTAL and not as a bound",
    dirs.every((r) => !r.found.startsWith("<")), dirs.map((r) => r.found).join(" "));
  clause("...and that total is one, because a second path to a directory cannot exist",
    [...new Set(dirs.map((r) => r.found))].sort().join(","), "1");
  /* Asserted and not assumed: "one is the ceiling" rests entirely on this refusal, so the clause
   * reads it out of the real `src/fs/vfs.mjs` rather than citing the line. The errno is named and
   * not numbered — these are WASI preview1's, so a remembered Linux number fails over a correct
   * refusal (constraint 306). */
  let dirLink = "no refusal";
  try { built.vfs.link(CRED, "/a", "/b/a-again"); } catch (e) { dirLink = e.code || String(e); }
  clause("a hard link to a directory really is refused, which is why one is the ceiling",
    dirLink, errName(EPERM));

  /* The account the status band draws, through the program's own function. A healthy tree walked
   * from its root has no inode with a name outside the walk, so the figure is zero — and against
   * `nlink` it was the directory count, a permanent non-zero reading of a problem nobody had. */
  const whole_index = R.indexByInode(R.walk(env, "/", R.WALK_MAX).entries);
  clause("a whole-tree walk reports NO inode with names outside it",
    R.underLinkedIn(whole_index), 0);
  clauseThat("...and the tree it says that about is not empty",
    whole_index.size > 4, whole_index.size);
  /* The positive control for the clause above: walked from `/b`, `/a/f`'s other name really is
   * outside, so the figure must be non-zero. Without this, a function returning 0 always passes. */
  clause("...while a subtree that misses a name reports exactly that one",
    R.underLinkedIn(R.indexByInode(R.walk(env, "/b", R.WALK_MAX).entries)), 1);
}

// =================================================================================================
// 8b. The disagreement is MARKED, and the mark is absent when the two agree. The owner, reading
//     the view and asking what LINKS was against FOUND:
//     *"should we flag files that are present in LINKs and not in FOUND and vice versa?"*
//     Two raw figures side by side, with no verdict on them.
//
//     The comparison the mark is drawn from is `found` against `pathNamesExpected` and NEVER
//     against raw `nlink`, which is the same trap section 8 measures: against `nlink` the mark
//     fires on every directory of a healthy tree.
//
//     Three clauses carry the shape and each fails on its own. Absent on agreement fails if the
//     mark were drawn on every row; present on each DIRECTION fails if it were drawn on none; and
//     the ink clause is both at once, over one render holding a marked row and unmarked ones.
// =================================================================================================
{
  const mounts = new MountTable();
  mounts.add("/", { fs: built.vfs, type: FS_OPFS });
  const env = envOver(mounts, built.vfs);
  /* The mark is the COLUMN's own predicate, read off the view's table and not re-expressed here: a
     clause that recomputed the comparison would score its own copy of it (constraint 98). */
  const namesView = R.VIEWS.find((v) => v.id === "names");
  const foundCol = namesView.columns.find((c) => c.head === "FOUND");
  clauseThat("the FOUND column declares a mark of its own, over the row",
    typeof foundCol.mark === "function", typeof foundCol.mark);
  /* And the ROW mark is still the hard link, which is what keeps the two readable apart: folded
     into one predicate, amber would mean "hard link OR inconsistent" and a reader would be back to
     comparing the two figures to tell which. */
  clauseThat("...and the view's own row mark is still the hard link and not this",
    namesView.mark({ foundCount: 2, mismatch: false })
      && !namesView.mark({ foundCount: 1, mismatch: true }),
    `multi-named ${namesView.mark({ foundCount: 2, mismatch: false })}, `
    + `mismatched-only ${namesView.mark({ foundCount: 1, mismatch: true })}`);

  const whole = R.nameRows(R.indexByInode(R.walk(env, "/", R.WALK_MAX).entries), OPTS);
  const markedWhole = whole.filter((r) => foundCol.mark(r));
  clauseThat("a whole-tree walk marks NO row, because every name an inode has was reached",
    markedWhole.length === 0,
    `${markedWhole.length} of ${whole.length} marked: `
    + markedWhole.map((r) => `${r.t}${r.ino} links ${r.links} found ${r.found}`).join("; "));
  clauseThat("...over a row set that is not empty, and holds directories as well as files",
    whole.length > 4 && whole.some((r) => r.t === "d") && whole.some((r) => r.t === "-"),
    `${whole.length} row(s): ${whole.map((r) => r.t).join("")}`);
  clause("...and the account agrees with the column about that", R.mismatchedIn(
    R.indexByInode(R.walk(env, "/", R.WALK_MAX).entries)), 0);

  /* UNDER: a bounded walk that reached fewer names than the inode counts. `/b` holds one of the
     three names section 8 left on `/a/f`. This is a fact about the WALK, which is why the cell says
     "at least" rather than claiming a total. */
  const sub = R.nameRows(R.indexByInode(R.walk(env, "/b", R.WALK_MAX).entries), OPTS);
  const under = sub.find((r) => Number(r.ino) === built.files.f);
  clauseThat("a row whose walk found FEWER names than the inode counts is marked",
    under && foundCol.mark(under), under && `links ${under.links} found ${under.found}`);
  clause("...and the cell says which way, with a <", under && under.found, "<1");

  /* OVER: more paths reached the inode than its own link count accounts for. No consistent
     filesystem can produce it, which is the whole reason the mark is worth drawing and the whole
     reason the fixture has to inject it: `src/fs/vfs.mjs` maintains `nlink` on every `link` and
     `unlink`, so a real walk over a real volume can only ever come in UNDER. The rows are the real
     walk's own, from a real `lstat` through the real `MountTable`; the two fields that encode the
     fault -- the key they collide on and the link count that does not account for them -- are the
     only things overridden, so what is scored is `indexByInode` and `nameRows` and not a hand-built
     reproduction of either. */
  const files = R.walk(env, "/", R.WALK_MAX).entries.filter((e) => e.t === "-");
  const forged = files.slice(0, 2).map((e) => ({ ...e, dev: files[0].dev, ino: files[0].ino,
    nlink: 1 }));
  const overRows = R.nameRows(R.indexByInode(forged), OPTS);
  clause("the forged fixture really is one inode reached by two names", overRows.length, 1);
  const over = overRows[0];
  clause("...whose own link count accounts for one of them", over && over.links, "1");
  clauseThat("a row whose walk found MORE names than the inode counts is marked too",
    over && foundCol.mark(over), over && `links ${over.links} found ${over.found}`);
  clause("...and the cell says which way, with a >", over && over.found, ">2");
  clause("...and the account counts it as the inconsistency it is",
    R.mismatchedIn(R.indexByInode(forged)), 1);
  /* `underLinkedIn` is the UNDER half alone and does not count this one, which is what keeps the
     two figures separate readings: a missing name is a short walk and a surplus name is a broken
     filesystem, and a single signed figure would report them as one thing. */
  clause("...while the under-linked figure does not, the two being different findings",
    R.underLinkedIn(R.indexByInode(forged)), 0);

  /* ── THE INK, over one render holding a marked row and unmarked ones ───────────────────────────
   * The clause above is about the predicate; this is about what is drawn, and the two come apart --
   * a column could declare a mark that `render` never reads, which is exactly the live-looking
   * control this project treats as the defect. `FAIL_INK` is read out of `paletteFor` and never
   * spelled, the palette being the one definition of every colour a program draws with.
   *
   * The `/b` subtree is the fixture because its marked row is NOT also multi-named: `f` is reached
   * there once, so the view's row mark is off and the only amber in the window is the one cell. A
   * fixture whose marked row was a hard link would have its whole row inked by the OTHER predicate
   * and the clause would pass over a `render` that ignored `col.mark` entirely.
   */
  {
    const px = (n) => Math.round(n);
    const account = {
      walked: sub.length, truncated: false, inodes: sub.length, devices: 1,
      groups: ["volume"], blobsShown: 0, blobs: 0, blobsLimit: 64, unknownCells: 0,
    };
    const ops = debugfsMod.render({
      account, cursorByView: {}, env: null, facts: Object.create(null), made: 0,
      maxRows: 10, px, root: "/b", rows: () => sub, scroll: 0,
      std: { docPathFor: () => "/usr/doc/debugfs.txt" },
      tableW: M.TABLE_W, view: () => namesView, viewAt: 1, viewH: M.DEFAULT_H, walkMax: 400,
    });
    const amber = paletteFor(SCHEME_DEFAULT).FAIL_INK | 0;
    const inked = [];
    for (let i = 0; i < ops.length; i += 1) {
      if (ops[i].op !== DL_TEXT || (ops[i].a4 | 0) !== amber) continue;
      const t = textOfOps(ops, i);
      if (t) inked.push(t.text);
    }
    clauseThat("exactly one cell of the drawn table is in the mark's ink",
      inked.length === 1, `${inked.length}: ${JSON.stringify(inked)}`);
    clauseThat("...and it is the FOUND cell that disagrees",
      inked.length === 1 && inked[0] === (under && under.found), JSON.stringify(inked));
    /* The negative half, in the same render: the row the amber cell sits on is otherwise dim, so
       the mark is the CELL's and not the row's. Without it a `render` that marked the whole row on
       `col.mark` would satisfy both clauses above and draw four amber cells where one is wanted. */
    const dim = ops.filter((o) => o.op === DL_TEXT && (o.a4 | 0) !== amber).length;
    clauseThat("...and every other run in the window is not", dim > 8, `${dim} run(s) not amber`);
  }
}

// =================================================================================================
// 9. The walk's bound. A short index must be a reading and never a silence.
// =================================================================================================
{
  const mounts = new MountTable();
  mounts.add("/", { fs: built.vfs, type: FS_OPFS });
  const env = envOver(mounts, built.vfs);
  const walked = R.walk(env, "/", 3);
  clause("the bound stops the walk", walked.entries.length, 3);
  clause("...and says it bit", walked.truncated, true);
  const full = R.walk(env, "/", R.WALK_MAX);
  clauseThat("...where an unbounded walk does not", full.truncated === false,
    `${full.entries.length} entries`);
}

// =================================================================================================
// 10. A mount is a boundary. Two filesystems, two inode spaces, two sets of statfs figures — and
//     the journal belongs to exactly one of them.
// =================================================================================================
{
  const { vfs } = tree();
  const { proc, mounts } = (() => {
    const store = { ...mountVolume({ snapshot: slotBytes(vfs, 1, 0),
      journal: new Uint8Array(0), firstSeq: 0 }).store, vfs };
    const made = procOf(store);
    // The real `/proc` built by `procOf` has its own mount table; re-point the root at the tree so
    // the walk and the statfs below describe the same volume `/proc/fsstat` is about.
    return made;
  })();
  const facts = R.parseKeyed(textOf(proc, "/fsstat"));
  const env = envOver(mounts, mounts.root.fs);
  const mountText = textOf(proc, "/mounts");
  const parsed = R.parseMounts(mountText);
  clause("the mount table has three rows", parsed.length, 3);
  const { rows, refused } = R.mountRows(env, parsed, facts.volume);
  clause("every mount answered statfs", refused, 0);
  const root = rows.find((r) => r.path === "/");
  const procRow = rows.find((r) => r.path === "/proc");
  clause("the durable volume is the one with a journal", root.journal, "yes");
  clause("...and a generated filesystem is not", procRow.journal, "no");
  clauseThat("every row has a distinct device number",
    new Set(rows.map((r) => r.dev)).size === rows.length, rows.map((r) => r.dev).join(","));
  clause("the durable volume reports a one-byte block, because OPFS has no block device",
    root.bsize, "1");
  clause("a generated filesystem declares it has no blocks, as a measured zero",
    procRow.blocks, "0");
  clauseThat("...which is not the unknown mark",
    procRow.blocks !== M.UNKNOWN_CELL, procRow.blocks);
  clause("every mount publishes the longest name it accepts", root.namemax, String(NAME_MAX));
  const view = R.VIEWS.find((v) => v.id === "mounts");
  clauseThat("a read-only generated mount is not marked, because it always is",
    !view.mark(procRow), procRow);

  // A refused statfs leaves its figures as the mark, never as a zero.
  const broken = R.mountRows({ fs: { statfs: () => -ENOENT } }, parsed, facts.volume);
  clause("a refused statfs is counted", broken.refused, parsed.length);
  clause("...and its figures are the unknown mark", broken.rows[0].blocks, M.UNKNOWN_CELL);
  clause("...and the errno is kept", errName(broken.rows[0].errno), errName(ENOENT));
}

// =================================================================================================
// 11. The BLOB join is filtered by device. `/proc` hashes a path into the same integer space the
//     volume allocates inode numbers from, so an unfiltered join shows a generated file as a name
//     that reaches a blob.
// =================================================================================================
{
  const { vfs, files } = tree();
  const store = { ...mountVolume({ snapshot: slotBytes(vfs, 1, 0),
    journal: new Uint8Array(0), firstSeq: 0 }).store, vfs };
  const { proc, mounts } = procOf(store);
  const env = envOver(mounts, vfs);
  const text = textOf(proc, "/fsstat");
  const table = R.parseBlobTable(text);
  const volumeDev = String(mounts.root.dev);

  const index = R.indexByInode(R.walk(env, "/", R.WALK_MAX).entries);
  const joined = R.blobRows(table, index, volumeDev);
  const row = joined.find((r) => Number(r.ino) === files.f);
  clauseThat("a blob's row names the file whose bytes it holds",
    row.names.includes("/a/f"), row.names);

  /* A generated file carrying the same inode number. `synthIno` is a hash and not an identity, so
   * a collision with the volume's low inode numbers is possible rather than hypothetical — and the
   * index is keyed by `dev:ino` precisely so one cannot be read as the other. The entry is forged
   * here with the colliding number because waiting for a hash collision is not a test. */
  const collision = [...index.values()]
    .flatMap((i) => i.names)
    .concat([{ path: "/proc/1/status", name: "status", dev: String(proc.dev),
      ino: String(files.f), t: "-", nlink: 1, size: "0", target: "" }]);
  const poisoned = R.indexByInode(collision);
  const again = R.blobRows(table, poisoned, volumeDev);
  const sameRow = again.find((r) => Number(r.ino) === files.f);
  clauseThat("a /proc inode sharing a blob's number is not shown as one of its names",
    !sameRow.names.includes("/proc/1/status"), sameRow.names);
  clauseThat("`synthIno` really is a hash and not an allocation, so the collision is reachable",
    synthIno(proc.dev, "/1/status") !== synthIno(proc.dev, "/1/cwd")
      && typeof synthIno(proc.dev, "/1/status") === "number",
    "synthIno is not a function of the path");

  // And a BLOB the walk never reached is the mark, not "unreachable": an inode no path can reach is
  // an orphan, which fsck reports and a bounded walk cannot tell from a short one.
  const narrow = R.indexByInode(R.walk(env, "/a", R.WALK_MAX).entries);
  const outside = R.blobRows(table, narrow, volumeDev)
    .find((r) => Number(r.ino) === files.rewritten);
  clause("a blob the walk never reached draws the unknown mark", outside.names, M.UNKNOWN_CELL);
  clauseThat("...which is not an empty cell", M.UNKNOWN_CELL.length > 0, M.UNKNOWN_CELL);
  clauseThat("...and not a zero", M.UNKNOWN_CELL !== "0" && M.UNKNOWN_CELL !== 0, M.UNKNOWN_CELL);
}

// =================================================================================================
// 12. An absent key is a mark and never a figure. The clause `zero-for-absent` moves.
// =================================================================================================
{
  const facts = R.parseKeyed("groups:\tvolume\nmounted:\t0\n");
  const rows = R.factRows(R.SUPER_ROWS, facts);
  const absent = rows.find((r) => r.key === "inodes");
  clause("a key the kernel did not publish draws the unknown mark", absent.value, M.UNKNOWN_CELL);
  clauseThat("...and never a zero", absent.value !== "0" && absent.value !== 0, absent.value);
  clause("a volume with no store publishes no figures rather than zeroes",
    R.keyCell(facts, "generation"), M.UNKNOWN_CELL);
  // A measured zero is still a zero. The pair is the whole point: `mounted: 0` is a reading.
  clause("a measured zero is drawn as a zero", R.keyCell(facts, "mounted"), "0");
  clauseThat("every FS header block row names a key and a tense",
    R.SUPER_ROWS.every((r) => r.key && r.fact && (r.when === M.NOW || r.when === M.AT_MOUNT)),
    JSON.stringify(R.SUPER_ROWS.find((r) => !r.key || !r.fact || !r.when)));
  clauseThat("the two tenses both appear in the SUPER view",
    R.SUPER_ROWS.some((r) => r.when === M.NOW) && R.SUPER_ROWS.some((r) => r.when === M.AT_MOUNT),
    R.SUPER_ROWS.map((r) => r.when).join(","));

  /* ── the man-page shape ───────────────────────────────────────────────────────────────────────
   * Both fact views were a three-column table of terse labels -- `...of which valid`, `format
   * major` -- each with a figure beside it and nothing saying what the figure was about. Every one
   * is a fact about an on-disk format, which a reader cannot infer from its own name, so the view
   * owes a sentence and the shape a sentence per term already has is `man`'s.
   *
   * Scored on the EXPANSION and on the prose being there, which are two clauses: a corpus with
   * every sentence written and an expander that dropped them draws the old table, and an expander
   * that works over entries with no prose draws a term and a blank line. */
  for (const [name, spec] of [["FS header block", R.SUPER_ROWS], ["write-ahead log",
    R.JOURNAL_ROWS]]) {
    const missing = spec.filter((r) => !r.says || r.says.length < 40);
    clauseThat(`every ${name} term carries a description`, missing.length === 0,
      `${missing.length} without one: ${missing.map((r) => r.key).join(",")}`);
    const built = R.factRows(spec, facts);
    const terms = built.filter((r) => r.kind === "term");
    const says = built.filter((r) => r.kind === "says");
    clauseThat(`...and every ${name} term is expanded into lines under itself`,
      terms.length === spec.length && says.length >= spec.length,
      `${terms.length} term(s) and ${says.length} description line(s) `
      + `from ${spec.length} entries`);
    /* A `term` row MUST be the only kind that answers the figure columns, or a description line
     * draws a second copy of the value in the middle of a sentence. Asserted through the view's own
     * columns rather than by reading `kind` here, because the columns are what the renderer calls
     * and a row shape the columns disagree with is the defect. Addressed by `id` and not by the
     * heading: these two views draw no headings at all, so a lookup by label finds `undefined` and
     * the probe dies inside a clause rather than reporting one. */
    const vid = spec === R.SUPER_ROWS ? "super" : "journal";
    const cols = R.VIEWS.find((v) => v.id === vid).columns;
    const valueCol = cols.find((c) => c.id === "value");
    const proseCol = cols.find((c) => c.prose);
    clauseThat(`...and a ${name} description line draws no figure of its own`,
      says.every((r) => valueCol.of(r) === "" && proseCol.of(r) !== ""),
      `${says.filter((r) => valueCol.of(r) !== "").length} line(s) drew a value`);
    clauseThat(`...and a ${name} term line draws no prose of its own`,
      terms.every((r) => proseCol.of(r) === "" && valueCol.of(r) !== ""),
      `${terms.filter((r) => proseCol.of(r) !== "").length} term(s) drew prose`);
  }
  /* A fact view is NOT a table, and this is the clause that says so about the PIXELS rather than
   * about the declaration: `render` is called for a fact view and for a table view over one state,
   * and the ops are read back. A clause over `v.prose` and `col.head` would be an assertion about
   * two constants -- it inverts, it fires, and it would pass over a `render` that drew the heads
   * anyway (CLAUDE.md, §Verification: inversion alone does not prove a check is coupled).
   *
   * Two halves, because each fails on its own: a view that keeps the headings reads as a grid, and
   * a view that drops the headings and keeps the rule under them reads as a grid whose headings
   * failed to render. The rule is a `DL_FILL_RECT` one surface pixel tall at `STEPS_TOP - 3`, which
   * is the only fill at that y.
   *
   * The table views are the positive half and are asserted in the same loop: a suppression that
   * reached every view would take the mount table's own headings with it, and the three tables are
   * where a column heading is the thing that makes a column readable. */
  {
    const px = (n) => Math.round(n);
    const ruleY = px(M.STEPS_TOP - 3);
    const headY = px(M.STEPS_TOP - 15);
    const textAt = (ops, y) => {
      const out = [];
      for (let i = 0; i < ops.length; i += 1) {
        if (ops[i].op !== DL_TEXT || (ops[i].a1 | 0) !== y) continue;
        const t = textOfOps(ops, i);
        if (t) out.push(t);
      }
      return out;
    };
    const ruleAt = (ops, y) => ops.some((o) => o.op === DL_FILL_RECT && (o.a1 | 0) === y
      && (o.a3 | 0) <= 2);
    for (const v of R.VIEWS) {
      const list = v.id === "super" ? R.factRows(R.SUPER_ROWS, facts)
        : v.id === "journal" ? R.factRows(R.JOURNAL_ROWS, facts) : [];
      /* The account is only read for the title and footer lines, which this clause does not look
         at, so a plausible one is enough -- but it is written back to (`unknownCells`), so it is
         rebuilt per view rather than shared. */
      const account = {
        walked: 12, truncated: false, inodes: 12, devices: 3, groups: ["super", "journal"],
        blobsShown: 4, blobs: 4, blobsLimit: 64, unknownCells: 0,
      };
      const ops = debugfsMod.render({
        account, cursorByView: {}, env: null, facts, made: 0,
        maxRows: 6, px, root: "/", rows: () => list, scroll: 0,
        std: { docPathFor: () => "/usr/doc/debugfs.txt" },
        tableW: M.TABLE_W, view: () => v, viewAt: 0, viewH: M.DEFAULT_H, walkMax: 400,
      });
      const heads = textAt(ops, headY);
      const rule = ruleAt(ops, ruleY);
      const want = !v.prose;
      clauseThat(`the ${v.id} view draws ${want ? "its column headings" : "no column headings"}`,
        (heads.length > 0) === want, `${heads.length} heading(s): ${heads.join("|")}`);
      clauseThat(`...and the ${v.id} view draws `
        + `${want ? "the rule under them" : "no rule under them"}`,
        rule === want, `rule at y=${ruleY}: ${rule}`);
    }
  }
  /* The wrap is a declared measure and not the window's, because the row list is what `scroll` and
   * the cursor index: a count that moved with the width would renumber a reader's selection under
   * them. Asserted as a bound on the longest line it produces. */
  const longest = R.wrapProse(R.SUPER_ROWS.map((r) => r.says).join(" "), 92)
    .reduce((n, l) => Math.max(n, l.length), 0);
  clauseThat("prose is wrapped to a measure the window cannot change", longest <= 92,
    `longest line ${longest} of 92`);
  clauseThat("...and a word longer than the measure is emitted whole, never cut",
    R.wrapProse("a".repeat(200), 92).length === 1,
    JSON.stringify(R.wrapProse("a".repeat(200), 92)));
}

// =================================================================================================
// 13. The geometry a driver outside the process reads. `rowAt` is the declared inverse of
//     `rowTopAt`, and `tabAt` of `tabMid` — a driver that restated either would aim at the wrong
//     row the next time a band changes height.
// =================================================================================================
{
  let worst = 0;
  for (const scroll of [0, 3, M.ROW_H, M.ROW_H * 7 + 5]) {
    for (let i = 0; i < 40; i += 1) {
      const back = M.rowAt(M.rowMidAt(i, scroll), scroll);
      if (back !== i) worst += 1;
    }
  }
  clause("rowAt is the declared inverse of rowMidAt, at four offsets", worst, 0);
  /* The inverse holds in BOTH modes, and the mode rides the call: a tab's box is asked for by the
     view index a caller holds, and the two fact views have no box without `--learn`. Asked in one
     mode only, this clause would pass over a hit test that answered the wrong index for every tab
     after a hidden one. */
  let tabs = 0;
  for (const learn of [false, true]) {
    for (const i of D.shownViews(learn)) {
      const mid = M.tabMid(i, learn);
      if (!mid || M.tabAt(mid.x, mid.y, learn) !== i) tabs += 1;
    }
  }
  clause("tabAt is the declared inverse of tabMid, in both modes", tabs, 0);
  clause("a point above the tab band finds no tab", M.tabAt(M.tabMid(0, false).x, 0, false), -1);
  clause("a point below it finds none either",
    M.tabAt(M.tabMid(0, false).x, M.TITLE_H + M.TAB_H + 1, false), -1);

  /* ── The two fact views are a LESSON, so they are behind `--learn` ─────────────────────────
   * The owner asked for them *"to only appear with --learn mode, or in the man page for the
   * command"*. Unreachable by all three routes a view can be selected through, because a tab that
   * is not drawn and a digit that still answers is the worse half of the defect: the reader sees
   * three tabs and lands in a fourth view with no tab to leave by.
   */
  const factIdx = M.VIEW_IDS.map((id, i) => [id, i])
    .filter(([id]) => id === "super" || id === "journal").map(([, i]) => i);
  clauseThat("the two fact views exist and are marked as the learning ones",
    factIdx.length === 2 && factIdx.every((i) => !D.shownViews(false).includes(i)),
    `indices ${factIdx.join(",")}; plain shows ${D.shownViews(false).join(",")}`);
  clauseThat("...and all five are reachable under --learn",
    D.shownViews(true).length === M.VIEW_IDS.length,
    D.shownViews(true).join(","));
  for (const i of factIdx) {
    const digit = M.VIEW_DIGITS[i];
    clause(`a press on tab slot ${i} answers no view without --learn`,
      M.tabAt(M.PAD + i * M.TAB_W + 4, M.TITLE_H + 2, false) === i, false);
    /* The REDUCER's own gate, asked with the raw index a `viewAt:` verb carries -- a caller is free
       to spell one, so the press test above is not the only door. */
    const st = {
      viewAt: 0, cursorByView: Object.create(null), rowsByView: Object.create(null),
      scroll: 0, maxRows: 10, learn: false,
    };
    clause(`...and the reducer refuses view ${digit} outright`,
      D.applyVerb(st, `viewAt:${i}`).changed, false);
    /* A FRESH state for this arm, not a spread of the one above. In `--control no-learning-gate`
       the plain arm succeeds and leaves `st.viewAt` AT this view, so the reducer then answers
       `changed: false` for the view it is already on -- the clause moves, for a reason that is
       nothing to do with the mode. Found by the control reporting it as undeclared. */
    clause(`...and view ${digit} is taken under --learn`,
      D.applyVerb({
        viewAt: 0, cursorByView: Object.create(null), rowsByView: Object.create(null),
        scroll: 0, maxRows: 10, learn: true,
      }, `viewAt:${i}`).changed, true);
  }
  /* And the cycle wraps INSIDE the shown list rather than stepping into a view with no tab. */
  {
    const st = {
      viewAt: D.shownViews(false)[D.shownViews(false).length - 1],
      cursorByView: Object.create(null), rowsByView: Object.create(null),
      scroll: 0, maxRows: 10, learn: false,
    };
    D.applyVerb(st, "nextView");
    clause("the next-view key wraps to the first tab and not into a hidden view",
      st.viewAt, D.shownViews(false)[0]);
  }
  /* The tab PITCH is still derived from all five heads, which is what makes the hidden pair cost
     nothing and `--learn`'s fifth tab fit. A filtered `VIEWS` would re-derive it from four. */
  {
    const longest = Math.max(...D.VIEWS.map((v) => `${v.digit} ${v.head}`.length));
    const plainLongest = Math.max(...D.shownViews(false)
      .map((i) => `${D.VIEWS[i].digit} ${D.VIEWS[i].head}`.length));
    /* The pitch fits the longest head of all FIVE views, the invariant `--learn`'s fifth tab
       rests on. It is NOT asserted that the five-head figure exceeds the three-head one: it does
       not. `2 Directory entries` is 19 characters and the longest learning head is 17, so both
       derivations give the same pitch today and this clause cannot fail by filtering `VIEWS`
       alone -- it fails when a learning head grows past the shown ones AND the pitch is derived
       from a filtered list, which is the pair that draws a clipped name. Both figures are printed
       so a reader sees which world they are in rather than inferring it from a pass. */
    clauseThat("the tab width fits the longest head of all five views",
      M.TAB_W >= M.PAD * 2 + longest * MONO_ADVANCE_PER_PX * (M.TEXT_PX - 1),
      `TAB_W ${M.TAB_W}; longest of five ${longest} chars, of the three shown ${plainLongest}`);
  }
  clauseThat("one digit per view, and no two the same",
    new Set(M.VIEW_DIGITS).size === M.VIEW_IDS.length, M.VIEW_DIGITS.join(","));
  clauseThat("the row cap leaves room for a display list the kernel will accept",
    M.ROWS_CAP > M.ROWS_WANTED, M.ROWS_CAP);
  /* The Chrome's own ops, priced here rather than trusted. `CHROME_OPS` is the one number in
     `ROWS_CAP` that is not derived, and the direction it can go wrong is a view being added: a
     sixth tab costs ops the census never counted, `ROWS_CAP` shrinks by nothing, and the batch
     that overruns `DL_MAX_OPS` does not scroll — it goes blank (constraint 293). So the census is
     rebuilt from `VIEWS`' own shape and `textOpCount`, and the clause is that the constant still
     covers it. A full window is priced too, because a cap that fits the chrome and not the rows
     is the same blank screen. */
  const tabOps = M.VIEW_IDS.length * (1 + textOpCount(12));
  const headOps = M.VIEW_IDS.length && textOpCount(20) * 8;
  const chromeCensus = 1 + 2 + textOpCount(80) + tabOps + headOps + 1 + 2 * textOpCount(120);
  clauseThat("the chrome's op census still fits the constant the row cap is derived from",
    chromeCensus <= M.CHROME_OPS, `${chromeCensus} of ${M.CHROME_OPS}`);
  clauseThat("and a full window of rows plus that chrome is a batch the kernel will take",
    M.CHROME_OPS + (M.ROWS_CAP + 1) * M.OPS_PER_ROW <= DL_MAX_OPS,
    `${M.CHROME_OPS + (M.ROWS_CAP + 1) * M.OPS_PER_ROW} of ${DL_MAX_OPS}`);
}


// =================================================================================================
// 13. THE WHOLE READING, and not only its parts. Every piece of `reread` was already reachable
//     through `DEBUGFS_READERS` and asserted here, and a tree with the composition's write-back
//     DELETED still passed 115 of 115 -- so the reader itself had no gate in this file, in
//     `--only m36` (23 expectations, 1.55 s, 0 unclaimed console errors), or anywhere else. The
//     sentinel is the whole point: a caller holding the object it passed in is a window drawing
//     the previous volume's figures, which is a picture and not an error.
// =================================================================================================
{
  const { vfs } = tree();
  const store = { ...mountVolume({ snapshot: slotBytes(vfs, 1, 0),
    journal: new Uint8Array(0), firstSeq: 0 }).store, vfs };
  const { proc, mounts } = procOf(store);
  const env = envOver(mounts, vfs);
  const warned = [];
  const std = {
    readFileText: (_env, path) => {
      if (path === "/proc/fsstat") return textOf(proc, "/fsstat");
      if (path === "/proc/mounts") return textOf(proc, "/mounts");
      return -1;
    },
    warn: (_env, msg) => warned.push(msg),
    errnoName: (n) => `errno ${n}`,
  };
  const SENTINEL = Object.freeze({ sentinel: true });
  /* `reads` is seeded because the reader INCREMENTS it, so an unseeded account makes every counter
   * NaN -- which is what this fixture did first, and is a real way for a window to draw "NaN" at a
   * reader rather than a figure. The program's own account declares it 0. */
  const account = { reads: 0 };
  const ctx = {
    env, std, account, root: "/", noWalk: false, walkMax: R.WALK_MAX,
    assumeNames: false, facts: SENTINEL, rowsByView: SENTINEL,
  };
  R.reread(ctx);

  clauseThat("the reading writes its facts back, rather than leaving the caller its own object",
    ctx.facts !== SENTINEL, ctx.facts === SENTINEL ? "still the sentinel" : "replaced");
  clauseThat("and its rows back too",
    ctx.rowsByView !== SENTINEL,
    ctx.rowsByView === SENTINEL ? "still the sentinel" : "replaced");
  clause("every view the strip offers has rows after one reading",
    R.VIEWS.map((v) => v.id).filter((id) => Array.isArray(ctx.rowsByView[id])).length,
    R.VIEWS.length);
  clauseThat("the volume the facts name is the volume the mount table mounted",
    account.volume === mounts.root.path,
    `${JSON.stringify(account.volume)} against ${JSON.stringify(mounts.root.path)}`);
  clauseThat("and the reading counted itself", account.reads === 1, String(account.reads));
}

// =================================================================================================
// The score. Under a control, the declared subset MUST move and everything else MUST hold.
// =================================================================================================
const byName = new Map(clauses.map((c) => [c.name, c]));
let problems = 0;

if (clauses.length !== byName.size) {
  console.log(`  [BAD ] two clauses share a name, so a control cannot name one of them`);
  problems += 1;
}

if (!control) {
  for (const c of clauses) {
    console.log(`  [${c.ok ? " ok " : "FAIL"}] ${c.name}`
      + (c.ok ? "" : `  got ${JSON.stringify(c.got)} want ${JSON.stringify(c.want)}`));
    if (!c.ok) problems += 1;
  }
  console.log(`${clauses.length - problems} of ${clauses.length} clause(s) as wanted`);
} else {
  const declared = new Set(control.moves);
  for (const name of declared) {
    if (!byName.has(name)) {
      console.log(`  [BAD ] ${name} — declared by the control and not a clause in this file`);
      problems += 1;
    }
  }
  for (const c of clauses) {
    const want = declared.has(c.name);
    const moved = !c.ok;
    const good = moved === want;
    console.log(`  [${good ? " ok " : "FAIL"}] ${moved ? "moved " : "held  "} ${c.name}`
      + (good ? "" : want ? "  — declared to MOVE and it held"
        : `  — not declared, got ${JSON.stringify(c.got)}`));
    if (!good) problems += 1;
  }
  console.log(`control ${wanted}: ${control.why}`);
  console.log(`  ${declared.size} clause(s) declared to move, of ${clauses.length}`);
}

if (problems) {
  console.log(`${problems} problem(s)`);
  process.exit(1);
}
console.log("ok");
