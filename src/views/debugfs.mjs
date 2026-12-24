// `debugfs`'s view: the readings, and the drawing made from them.
//
// WHAT LIVES HERE AND WHAT DOES NOT. This module parses the files the program reads, accounts what
// they say, and draws. It opens nothing and polls nothing of its own: it issues syscalls through an
// `env` it is HANDED and closes over none, which is the whole of a view's relationship to
// capability -- it receives one per call exactly as a program does, and holds nothing between
// calls. `src/bin/debugfs.mjs` is the process that drives it and `src/bin/inspect.mjs` is the
// unified window that drives it differently; both import this file, so the picture and the
// readings behind it have ONE definition and neither program owns it.
//
// It is NOT `src/libos/` and it is NOT kernel code. A view may import `/src/abi.mjs` and other
// views and nothing else, which is a reviewable property of a short import list and is the only
// reason `PROGRAM_IMPORTS` can name it -- `linkProgram` scans a program's own text and never its
// imports, so a view's import list is reviewed here or nowhere (446).
//
// ITS TOP LEVEL MUST STAY FROZEN TABLES. Every process preloads this module, and function bodies
// cost 0.16 ms a process against 5.60 ms for the same bytes executed at module scope.
//
// The subject, the columns and every refusal are in the man page at `/usr/doc/debugfs.txt`.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, WKEY_PAGE_UP, WKEY_PAGE_DOWN,
  keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, rowsCapFor, textOpCount, NAME_MAX, MONO_ADVANCE_PER_PX,
  S_IFMT, S_IFDIR, S_IFREG, S_IFLNK,
  paletteFor, SCHEME_DEFAULT,
  IDLE_CEILING_MS,
} from "/src/abi.mjs";
import {
  SEAM_OPS_EACH, applySeamVerb, seamFrame, seamOps, seamPressVerb,
} from "/src/views/seams.mjs";
import {
  COL_MIN_CHARS, COL_MIN_GAP, colCell, colFrame, colSeams,
} from "/src/views/columns.mjs";

export const NAME = "debugfs";

export const POLL_MS = 100;
/** The watchdog, as `src/abi.mjs` declares it for every windowed program. `-c` overrides it;
 *  see `IDLE_CEILING_MS` for why it bounds idle time and why a reader must never reach it. */
export const CEILING_MS = IDLE_CEILING_MS;

/** Where the volume's own state is. `src/kernel/procfs.mjs`' row, and this program holds no other
 *  route to it: the superblock and the journal live in `src/fs/`, which is pure and publishes
 *  nothing, so the kernel edge is the only place either can be read from. */
export const FSSTAT_PATH = "/proc/fsstat";
/** The mount table, as the file `cat` reads. */
export const MOUNTS_PATH = "/proc/mounts";

/**
 * How many directory entries one walk may visit, and this is a budget rather than a measurement —
 * `-m` raises it and the view reports whether it bit.
 *
 * Two syscalls per entry: an `lstat` for the row, plus a `readdir` round per directory. So the
 * bound is about how long one keypress may take, and the honest alternative to a bound is a window
 * that stops answering on a volume with ten thousand inodes. `truncated` in the account and the
 * `walked N of ...` line are what say it bit; a silently short index is the defect.
 *
 * There is no depth bound and none is needed. A hard link to a directory is refused EPERM
 * (`src/fs/vfs.mjs`'s `link`) and this walk does not follow symlinks, so the entries form a tree
 * and the breadth-first queue terminates on this bound alone.
 */
export const WALK_MAX = 2048;

/* ── the layout, in CSS pixels ──────────────────────────────────────────────────────────────────
 * `src/bin/top.mjs`' rule, for its reason: a table is read, so its metrics belong in the reader's
 * unit, and `px` below is the one place they become surface pixels. */
const TITLE_H = 22;
const TAB_H = 20;
const COLHEAD_H = 18;
export const STEPS_TOP = TITLE_H + TAB_H + COLHEAD_H;
/** Where a column head's text sits. It was spelled `STEPS_TOP - 15` inside `render` alone, which
 *  was enough while nothing else needed the band; a boundary is drawn and grabbed in the head's
 *  own row, so the figure now has two readers and must have one definition. */
const COLHEAD_Y = STEPS_TOP - 15;
export const ROW_H = 17;
const FOOT_H = 32;
const PAD = 8;
const TEXT_PX = 12;
const TEXT_DY = 3;

/**
 * The measure a fact view's prose is wrapped to, in characters.
 *
 * 92 and not the window's own width, which is the decision rather than a shortcut: the row list is
 * the thing `scroll` and the cursor index into, so wrapping at the live width would renumber every
 * row when the window is resized -- a reader's selection would move under them and a restored
 * scroll offset would land somewhere else. A fixed measure makes a wider window draw the same rows
 * with more paper beside them, which is what a man page does.
 *
 * 92 is under `TABLE_W`'s own capacity at this size (`820 - PROSE_X - PAD` is 130 characters), and
 * the slack is deliberate: a measure near 70-90 characters is the one typography has settled on
 * for continuous prose, and a 130-character line in a 12 px mono face is a line the eye loses its
 * place in on the way back.
 */
const PROSE_COLS = 92;
/** How far a description is indented under its term. A man page's `.TP` uses a tab; this is four
 *  monospace glyphs, which is what makes the term's own line read as the thing being defined. */
const PROSE_X = PAD + 20;
/** The grid's designed width and the floor it is laid out at: a narrower client area clips the
 *  right of the table rather than squeezing it, because the glyphs do not shrink with the box. */
export const TABLE_W = 820;
export const ROWS_WANTED = 18;
export const DEFAULT_H = STEPS_TOP + ROWS_WANTED * ROW_H + FOOT_H;

/* THE PALETTE, BOUND AND NOT OWNED — `PALETTE` in `src/abi.mjs`, which every program and the
 * chrome read. The local names are what keep each draw site reading as prose about its own
 * surfaces.
 *
 * The seed call below is module-scope work this file's header forbids, and it is permitted on the
 * measurement `src/views/syscount.mjs`' own palette comment carries. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, INK_DIM, HEAD_INK, RULE, BAND_PAPER, CURSOR_FILL, OUTLINE;
let MARK_INK, UNKNOWN_INK, PROSE_INK;

/**
 * BIND THIS MODULE'S COLOUR NAMES TO `scheme`'S PALETTE. THE ONE PLACE THE MAPPING IS WRITTEN.
 *
 * `let` AND NOT `const`, WHICH IS WHAT MAKES A SCHEME A SETTING RATHER THAN A DEFAULT: these were
 * read once at module load, so a reader who switched got it on the next program they opened and on
 * nothing already on screen. `src/bin/editor.mjs`'s own `bindPalette` carries the full argument.
 * A declaration split from its assignment is not a second copy -- each role is written here once.
 *
 * IT IS EXPORTED BECAUSE THE PROCESS OWNS THE SIGNAL AND THIS FILE OWNS THE COLOURS. A view issues
 * no syscall and reads no setting, so `src/bin/debugfs.mjs` and `src/bin/inspect.mjs` each read the
 * scheme and call this; the drawing stays one definition and neither program holds a colour.
 */
export function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  PAPER = pal.PAPER;
  INK = pal.INK;
  INK_DIM = pal.INK_DIM;
  HEAD_INK = pal.HEAD_INK;
  RULE = pal.RULE;
  BAND_PAPER = pal.PLATE;
  CURSOR_FILL = pal.SELECT_PLATE;
  OUTLINE = pal.FOCUS_RING;
  /** A row that carries the finding this view is about: an inode with more than one name, a journal
   *  that stopped mid-replay, a mount that is read-only when the volume is not. One warm colour, as
   *  `src/bin/top.mjs` gives a zombie, because the colour is the only way a table says so at a
   *  glance. */
  MARK_INK = pal.FAIL_INK;
  /** A figure that is not a reading. Dimmer than `INK_DIM`, so a column of em dashes reads as a
   *  column that is withholding rather than as a column that is broken. */
  UNKNOWN_INK = pal.SELF_INK;
  /** A description, in the two views that carry one. The same dim as a withheld figure, and the
   *  reuse is deliberate rather than a shortage of tokens: both are text a reader reads only when
   *  they have a question, and neither is a reading. A sentence at full `INK_DIM` beside its own
   *  term makes the term the quieter of the two, which inverts what the view is for. */
  PROSE_INK = UNKNOWN_INK;
}
bindPalette(SCHEME_DEFAULT);

/**
 * The mark for a figure this program has no reading for, and it is `src/bin/top.mjs`' and
 * `src/bin/files.mjs`' mark for the same question. An empty cell reads as a broken column and a `0`
 * reads as a measurement, so neither may stand in for "the kernel published no such key" or "the
 * walk never reached this inode".
 *
 * It is a third copy and `CLAUDE.md` §Known second copies carries the reason the first two are not
 * one: no program imports `src/libos/` statically — std arrives as `env.std` at run time — and this
 * copy is needed at module scope, inside `VIEWS`' frozen column table.
 *
 * It is outside the priced advance range. `advanceWidth` prices printable ascii only, so an em dash
 * answers `null` and its fit is argued rather than summed: one glyph in a column sized for a
 * 20-digit figure cannot overrun it, and `-` was the alternative — a minus sign in a column whose
 * defect would be a negative count is the worst available mark.
 */
export const UNKNOWN_CELL = "—";

/** `/proc/fsstat`'s own word for "replay reached the end of the journal". Read off the file rather
 *  than compared against a hard-coded dash: the kernel writes it, so the kernel owns it. */
const JOURNAL_RAN_CLEAN = "-";

/** The two tenses `/proc/fsstat` publishes, as the words the WHEN column draws. The kernel's rule
 *  is that a key beginning `boot` is what this boot found on disk and every other key is now; these
 *  are that rule rendered, and `superRows` is the one place the prefix is read. */
const NOW = "now";
const AT_MOUNT = "at mount";

/** A path's extension-free join that cannot produce `//`. `/` + `usr` is `/usr`, not `//usr`. */
const joinPath = (dir, name) => (dir === "/" ? `/${name}` : `${dir}/${name}`);

/** The index's key, and the reason it is a pair. An inode number is unique only within its device:
 *  `/proc` hashes a path into one (`synthIno`) and the durable volume allocates them from 1, so a
 *  single-integer key would make a `/proc` file and a real file share a row. */
const inoKey = (dev, ino) => `${dev}:${ino}`;

/** The one-letter type, as `ls -l` writes it. A type this ABI has no constant for prints `?` rather
 *  than being guessed at — `src/bin/stat.mjs`' rule. */
function typeLetter(mode) {
  const kind = mode & S_IFMT;
  if (kind === S_IFDIR) return "d";
  if (kind === S_IFREG) return "-";
  if (kind === S_IFLNK) return "l";
  return "?";
}

/** `key:\tvalue` lines into an object, which is the shape `/proc` is written in for exactly this
 *  reason: no parser. An absent key is `undefined` and never `0`, and every cell below tests
 *  for that. */
export function parseKeyed(text) {
  const out = Object.create(null);
  for (const line of text.split("\n")) {
    const at = line.indexOf(":");
    if (at < 0) continue;
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

/** A `/proc/fsstat` key as a cell: the value, or the unknown mark when the kernel published no such
 *  key. The one reader, so no view can accidentally print `undefined` or invent a zero. */
export const keyCell = (facts, key) => {
  const v = facts[key];
  return v === undefined || v === "" ? UNKNOWN_CELL : v;
};

/* ── the views, as data ─────────────────────────────────────────────────────────────────────────
 * A view is a head, a digit a reader presses, and a column list; a column is a head, a character
 * budget and a function of a row. `src/bin/top.mjs`' shape, for its reason — the header cannot
 * drift from the cell under it, because both read one entry.
 *
 * A grid view's column declares no position: `src/views/columns.mjs` sizes each box from its own
 * `max` and lays them out left to right. The two PROSE views are the exception and declare an `x`;
 * the block above `COL_BAND` carries why they get no boundaries and no budget.
 *
 * `mark` is a predicate and not a colour. A view declares which of its rows carries the finding it
 * is about, and `render` is the only place that becomes ink.
 *
 * A COLUMN may declare one too, over the same row, and then the mark is that cell's alone. The two
 * levels are kept apart because they are two findings: `names`' row mark is a hard link, which is
 * what the view exists to show, and `FOUND`'s cell mark is the walk disagreeing with the inode,
 * which is a fault. Folded into one predicate, amber would mean "hard link OR inconsistent" and a
 * reader would be back to comparing two figures to tell which -- the subtraction the mark removes.
 *
 * `max` is the characters a cell may draw AND the width of its box, and every column of a grid view
 * declares one. It was absent on all three tables while nothing clipped them, and absent is not a
 * neutral default once a box is derived from it: a column with no `max` is priced at its own head,
 * which is the shortest thing it can legibly draw. Each figure is the content's own need, floored
 * at the head's own length, because `colCell` clips a head exactly as it clips a cell and `LINKS`
 * cut to `L...` is a table whose labels are the first thing to go. */

/**
 * A view's columns that carry a reading, given its rows.
 *
 * A column marked `dropWhenUniform` is drawn only where two rows disagree about it. The flag is
 * declared per column and is NOT a rule over the table, because uniformity is a reading for most
 * columns and noise for only a few: `MODE` reading `ro` on every row says every filesystem here is
 * read-only, and that is a finding.
 *
 * A column uniformly holding the unknown mark is never dropped, whatever it declares. Every cell
 * reading the mark means every `statfs` was refused, which is the loudest thing this table can
 * say; dropping it there would hide the refusal and would also take its cells out of
 * `account.unknownCells`, so the figure a reader checks the table's own honesty with would fall
 * as the problem got worse.
 */
export const columnsFor = (v, list) => v.columns.filter((c) => {
  if (!c.dropWhenUniform || list.length < 2) return true;
  const first = c.of(list[0]);
  return first === UNKNOWN_CELL || list.some((r) => c.of(r) !== first);
});

const MOUNT_COLUMNS = [
  {
    head: "DEVICE", max: 6, of: (r) => r.dev,
    says: "the device number, which is what names a filesystem here",
  },
  {
    head: "FSTYPE", max: 12, of: (r) => r.type,
    says: "what kind of filesystem it is, not where it is mounted",
  },
  {
    head: "TARGET", max: 24, of: (r) => r.path,
    says: "the directory it is mounted on -- its mount point",
  },
  {
    head: "MODE", max: 8, of: (r) => r.mode,
    says: "whether this mount accepts writes",
  },
  /* There is NO `JOURNAL` column, and the row still carries the field. The owner: *"so this is
   * just a binary where for the vast majority will be no and only one or two will be yes? seems
   * kind of crazy to provide it in a dedicated row."* At most one mount can answer `yes` --
   * `MountTable.add` asserts the root is the one durable filesystem -- so the column was one
   * dedicated word per row to carry a fact about one of them.
   *
   * Where a reader reads it now: the title line names the durable volume as a path on every view,
   * including this one (`debugfs  volume /  mode rw`), and `TARGET` is the same path. The row whose
   * `TARGET` equals the title's volume is the journalled one and every other row is not, which is
   * the identical join `mountRows` performs on `facts.volume`. `/usr/doc/debugfs.txt` states it so
   * it is read rather than derived.
   *
   * `r.journal` stays on the row because the view's own `mark` predicate is the read-only durable
   * volume -- constraint 28's finding -- and that needs the field, not a column. */
  {
    head: "BLOCKSIZE", max: 9, of: (r) => r.bsize,
    says: "the block size in bytes, which BLOCKS is counted in",
  },
  /* `dropWhenUniform`: the only information this column can carry is a disagreement. `namemax` is
   * `NAME_MAX` from `src/abi.mjs`, published by every `statfs` and restated by none, so on a tree
   * whose filesystems all come from this ABI the column is one compile-time constant drawn once a
   * row — seven cells reading 255, next to the figures that do vary. Drawn the moment two mounts
   * disagree, which is the one state a reader would need it for, and `bsize` beside it is why the
   * flag is per column and not a rule over the table: it reads 4096 on five rows and 1 on two, and
   * that split is a reading. */
  {
    head: "NAMEMAX", max: 8, dropWhenUniform: true, of: (r) => r.namemax,
    says: "the longest one path component it will accept",
  },
  {
    head: "BLOCKS", max: 12, of: (r) => r.blocks,
    says: "how many blocks it holds, of BLOCKSIZE bytes each",
  },
  {
    head: "FILES", max: 12, of: (r) => r.files,
    says: "how many inodes it holds",
  },
];

const NAME_COLUMNS = [
  {
    head: "DEVICE", max: 6, of: (r) => r.dev,
    says: "which filesystem this inode is on",
  },
  {
    head: "INODE", max: 8, of: (r) => r.ino,
    says: "the inode number: the file itself, apart from its names",
  },
  {
    head: "TYPE", max: 4, of: (r) => r.t,
    says: "d directory, - file, l symlink, ? unknown -- ls -l's letter",
  },
  {
    head: "LINKS", max: 6, of: (r) => r.links,
    says: "hard links the filesystem counts, never symlinks",
  },
  /* The ONE column that declares a `mark` of its own, and the predicate is over the ROW exactly as
   * a view's is. `found` disagreeing with the names that should reach the inode is an inconsistent
   * filesystem, and the two figures sat side by side with no verdict on them. */
  {
    head: "FOUND", max: 6, of: (r) => r.found, mark: (r) => r.mismatch,
    says: "names this walk reached. < is a lower bound, > is more than LINKS",
  },
  {
    head: "BYTES", max: 12, of: (r) => r.size,
    says: "the file's length in bytes, not in blocks",
  },
  {
    head: "NAMES", max: NAME_MAX, of: (r) => r.names,
    says: "every path this walk found reaching the inode",
  },
];

/* There is NO `GEN` column. The owner: *"GEN i don't understand what a generation is."* -- and the
 * answer is that it was already on the row twice: `src/fs/vfs.mjs`' `blobName(ino, gen)` is
 * `` `${ino}.${gen}` `` and `parseBlobName` is its declared inverse, so `BLOB` IS `INODE` and the
 * generation joined by a dot. `src/kernel/procfs.mjs` builds all three from one `blobNames()` row,
 * whose `name` and `gen` come from the same `inode.gen`, so the composite and the part cannot
 * disagree. A reader who wants the generation reads the digits after the dot in `BLOB`.
 *
 * `INODE` stays: it is the join key into the other two tables, and a reader scanning for one should
 * not have to take a filename apart. `genCount` stays on the row, because the view's `mark` is a
 * generation past the first and that needs the number, not a column. */
const BLOB_COLUMNS = [
  {
    head: "INODE", max: 8, of: (r) => r.ino,
    says: "the inode whose bytes this blob holds",
  },
  {
    head: "BLOB", max: 20, of: (r) => r.blob,
    says: "the OPFS file the bytes are really stored in -- inode.generation",
  },
  {
    head: "BYTES", max: 12, of: (r) => r.size,
    says: "the file's length in bytes, not in blocks",
  },
  {
    head: "NAMES", max: NAME_MAX, of: (r) => r.names,
    says: "every path this walk found reaching the inode",
  },
];

/**
 * The superblock view's rows, as data: a `/proc/fsstat` key, the words that name it, and its tense.
 *
 * `inodes` and `bootinodes` are both here, adjacent, and that is the whole point of the view. They
 * are two independent records of one fact — the live tree's count and the count the superblock
 * carries — and `fsck` compares exactly this pair to find a torn commit (`src/fs/fsck.mjs`). A view
 * that showed one of them would have nothing to say about the other.
 */
export const SUPER_ROWS = Object.freeze([
  {
    key: "volume", fact: "the volume this is about", when: NOW,
    says: "Which mounted filesystem this reading is about. `debugfs` reads one volume at a time, "
      + "so a figure below is never ambiguous about its subject.",
  },
  {
    key: "mode", fact: "mount mode", when: NOW,
    says: "Whether the volume took writes when it was mounted. A superblock that fails its own "
      + "checks mounts read-only and reports, rather than reseeding (constraint 28).",
  },
  {
    key: "readonly", fact: "read-only", when: NOW,
    says: "The same fact as a flag, which is what a program branches on. The pair is drawn "
      + "because a reader looking for a refusal needs the word and a clause needs the bit.",
  },
  {
    key: "bootmountable", fact: "fsck's verdict", when: AT_MOUNT,
    says: "What fsck concluded about the superblock it found. `fresh` means the volume had never "
      + "been written, which is the one verdict that is not a judgement about damage.",
  },
  {
    key: "bootlock", fact: "the boot lock was taken", when: AT_MOUNT,
    says: "Whether this boot took the volume's exclusive lock. Without it two tabs of this OS "
      + "would be writing one tree, and the second gets the ramdisk instead (constraints 363, "
      + "364).",
  },
  {
    key: "bootproblems", fact: "problems fsck reported", when: AT_MOUNT,
    says: "How many separate things fsck found wrong. Zero is the whole story only when the "
      + "verdict above agrees with it.",
  },
  {
    key: "bootproblemkinds", fact: "...and what they were about", when: AT_MOUNT,
    says: "What those problems were about, rather than how many there were. Two problems of one "
      + "kind is a different repair from one of each.",
  },
  {
    key: "notes", fact: "refusals the volume has reported", when: NOW,
    says: "Refusals the volume has reported since it mounted. A volume that answered an error "
      + "and carried on is not a volume that is working.",
  },
  {
    key: "generation", fact: "superblock generation", when: NOW,
    says: "Which superblock write the live tree is at. It counts commits, so it only ever rises, "
      + "and the number alone means nothing without the one below.",
  },
  {
    key: "bootgeneration", fact: "superblock generation", when: AT_MOUNT,
    says: "What the generation read when the volume was mounted. The difference is how many "
      + "commits this session has made; equal numbers mean nothing has been written yet.",
  },
  {
    key: "slot", fact: "superblock slot in use", when: NOW,
    says: "Which of the superblock's slots the live tree writes. A commit alternates slots, so a "
      + "torn write always leaves the previous one intact.",
  },
  {
    key: "bootslots", fact: "superblock slots on the volume", when: AT_MOUNT,
    says: "How many superblock slots the volume carries. There are two by design: one being "
      + "overwritten and one known-good.",
  },
  {
    key: "bootslotsvalid", fact: "...of which valid", when: AT_MOUNT,
    says: "How many of those slots passed their checksum. One valid slot is enough to mount; "
      + "zero is the read-only path above.",
  },
  {
    key: "bootslotsdamaged", fact: "...of which damaged", when: AT_MOUNT,
    says: "How many carried bytes that failed their own checksum. This is a torn write caught, "
      + "which is the mechanism working and not a fault to repair by hand.",
  },
  {
    key: "bootslotsabsent", fact: "...of which never written", when: AT_MOUNT,
    says: "How many were never written at all. On a fresh volume this is both of them, which is "
      + "why `fresh` is not a damage verdict.",
  },
  {
    key: "bootslotsunreadable", fact: "...of which unreadable", when: AT_MOUNT,
    says: "How many could not be read from the device. Different from damaged: the bytes did not "
      + "arrive, so nothing could be checked.",
  },
  {
    key: "bootmajor", fact: "format major", when: AT_MOUNT,
    says: "The on-disk format this volume was written in. A major this build does not know is "
      + "refused rather than guessed at.",
  },
  {
    key: "bootminor", fact: "format minor", when: AT_MOUNT,
    says: "A revision within that format. A newer minor is readable by an older build by "
      + "construction, which is what separates it from a major.",
  },
  {
    key: "inodes", fact: "inodes", when: NOW,
    says: "How many inodes the live tree holds, counted by walking it. This is the measurement, "
      + "and the row below is the claim it is checked against.",
  },
  {
    key: "bootinodes", fact: "inodes the superblock counts", when: AT_MOUNT,
    says: "How many inodes the superblock says there are. fsck compares exactly this pair: a "
      + "disagreement is a commit torn between writing the tree and writing its count.",
  },
  {
    key: "dirs", fact: "...directories", when: NOW,
    says: "How many of those inodes are directories.",
  },
  {
    key: "files", fact: "...files", when: NOW,
    says: "How many hold bytes. A file's bytes live in a blob named by its inode, which is what "
      + "view 3 lists.",
  },
  {
    key: "links", fact: "...symlinks", when: NOW,
    says: "How many are symlinks. A symlink's target rides one journal record and is covered by "
      + "that record's checksum, which is why a deleted file's origin is stored as one "
      + "(constraint 309).",
  },
  {
    key: "bytes", fact: "bytes the metadata publishes", when: NOW,
    says: "How many bytes the metadata itself occupies. Not the size of the files: this is the "
      + "cost of knowing where they are.",
  },
  {
    key: "nextino", fact: "next inode number", when: NOW,
    says: "The next inode number the live tree will hand out. Inode numbers are never reused, so "
      + "this only rises.",
  },
  {
    key: "bootnextino", fact: "next inode the superblock names", when: AT_MOUNT,
    says: "What the superblock says that number is. The second half of the inode pair, and it "
      + "detects the same tear from the other end.",
  },
  {
    key: "blobs", fact: "committed blobs", when: NOW,
    says: "How many blobs are committed. A blob holds one inode's bytes and is named by that "
      + "inode, which is what makes rename O(1) and a hard link expressible (constraint 26).",
  },
]);

/**
 * The JOURNAL view's rows, as data.
 *
 * `records` is the answer to "what would a crash replay", and `dirty` is the answer to "would it
 * still be there". The kernel subtracts the two sequences itself (`/proc/fsstat`), so nothing here
 * does arithmetic over a pair of 64-bit counters.
 */
export const JOURNAL_ROWS = Object.freeze([
  {
    key: "journalfirstseq", fact: "first record the journal holds", when: NOW,
    says: "The oldest record the journal still holds. Everything before it has been applied and "
      + "freed.",
  },
  {
    key: "seq", fact: "next record sequence", when: NOW,
    says: "The sequence the next record will take. Sequences are never reused, so the gap "
      + "between this and the row above is the journal's depth.",
  },
  {
    key: "records", fact: "records a crash would replay", when: NOW,
    says: "How many records a crash right now would replay. This is the answer to what work is "
      + "in flight, and it is the kernel's own subtraction rather than this view's.",
  },
  {
    key: "dirty", fact: "records appended and not yet flushed", when: NOW,
    says: "How many of those have been appended but not yet flushed to the device. A crash loses "
      + "exactly these: appended is not durable, which is why fsync is a separate call from "
      + "write (constraint 23).",
  },
  {
    key: "appends", fact: "records appended this session", when: NOW,
    says: "Records appended this session. A counter, so it only rises; what it is for is "
      + "comparing against the flushes below.",
  },
  {
    key: "flushes", fact: "journal flushes this session", when: NOW,
    says: "How many times the journal has been pushed to the device this session. A flush is 260 "
      + "microseconds against a 5 microsecond write, which is why writes are buffered and only "
      + "fsync, a snapshot and idle flush (constraint 23).",
  },
  {
    key: "burns", fact: "sequences burned by a failed append", when: NOW,
    says: "Sequences thrown away by an append that failed. The sequence is spent before the "
      + "write is known to have worked, so a failure leaves a hole rather than reusing a "
      + "number.",
  },
  {
    key: "snapshots", fact: "snapshots written this session", when: NOW,
    says: "How many times the whole tree has been written out in one piece this session. A "
      + "snapshot is what lets the journal's tail be freed.",
  },
  {
    key: "blobwrites", fact: "blob writes this session", when: NOW,
    says: "How many times a file's bytes have been written this session, which is counted apart "
      + "from the metadata above.",
  },
  {
    key: "blobflushes", fact: "blob flushes this session", when: NOW,
    says: "How many of those were pushed to the device. The same buffered-against-durable split "
      + "as the journal's own pair.",
  },
  {
    key: "casrefusals", fact: "commits whose base had moved", when: NOW,
    says: "Commits refused because the superblock had moved since the commit read it. This is "
      + "the compare-and-swap catching two writers, and a refusal here is the protection "
      + "working.",
  },
  {
    key: "bootjournalbytes", fact: "journal bytes on disk", when: AT_MOUNT,
    says: "How many bytes of journal were on the device at mount. The replay below is what read "
      + "them.",
  },
  {
    key: "bootrecords", fact: "records replay accepted", when: AT_MOUNT,
    says: "How many records replay accepted as whole and checksummed. A record that failed its "
      + "checksum ends the replay rather than being skipped.",
  },
  {
    key: "bootapplied", fact: "...of which applied to the tree", when: AT_MOUNT,
    says: "How many of those were applied to the tree. Fewer than accepted means replay stopped "
      + "partway, and the row below says why.",
  },
  {
    key: "bootstopped", fact: "why replay stopped", when: AT_MOUNT,
    says: "Why replay stopped. Reaching the end is the ordinary answer; anything else names what "
      + "was wrong with the next record.",
  },
  {
    key: "bootstoppedat", fact: "...at which byte", when: AT_MOUNT,
    says: "The byte offset replay stopped at. With the figure below it, this is how much of the "
      + "journal was left unread.",
  },
  {
    key: "bootdiscarded", fact: "tail bytes DISCARDED, not applied", when: AT_MOUNT,
    says: "Tail bytes replay refused and did NOT apply. These are writes the reader has lost, "
      + "and a clean replay reported over a discarded tail is D7's defect on the filesystem.",
  },
  {
    key: "bootconsumed", fact: "bytes replay consumed", when: AT_MOUNT,
    says: "How many bytes replay read. Consumed plus discarded is the journal that was on the "
      + "device at mount.",
  },
]);

/**
 * The two fact views are not tables, and the columns below are what is left when the table is taken
 * away: a definition line, and the sentence under it.
 *
 * A heading and a rule are the chrome that makes a grid read as a grid, and both are suppressed for
 * these two by the view's own `prose` flag -- so the reader meets `mount mode (now)   rw` and a
 * paragraph, not a `TERM`/`VALUE`/`WHEN` grid with 92-character cells in it. The 18 px the heads
 * occupied is left as paper above the first term rather than reclaimed: `STEPS_TOP` is where every
 * view's rows begin, so moving it per view would shift the grid under a reader switching tabs.
 *
 * The figure's x is DERIVED from the longest definition line in either spec and is not the hand-set
 * 300 it was. It sits two glyphs past the widest line it could follow, which is the only measure
 * that cannot cut a term off: nothing clips a view's text (constraint 355), so a term running past
 * a fixed column draws straight through the figure beside it. `MONO_ADVANCE_PER_PX` is an upper
 * bound on a mono glyph, so the width is wide enough and never tight.
 *
 * The tense rides the term's own run as `(now)` or `(at mount)` and is NOT a third column. A column
 * at a fixed x was a third grid line down the middle of the paper; right-aligned against the live
 * width it floats a two-word note a thousand pixels from the paragraph it belongs to on a maximized
 * window. Inside the run it cannot do either, and `termLine` is the one place the form is spelled.
 *
 * An `id` per column, which the table views do not carry: `bench/fs-observe/probe.mjs` asserts
 * which kinds of row answer which column, and with the headings gone there is nothing else to
 * name one by. A column addressed by its label is a column a relabel silently unhooks.
 *
 * Every column asks `kind` rather than assuming: a `says` row answers `""` from `term` and `value`,
 * and a `term` row answers `""` from `says`. `says` is anchored INSIDE the term's own indent
 * deliberately -- a description is indented under the term it defines, and the two never share a
 * row.
 */
const termLine = (r) => `${r.fact} (${r.when})`;
const TERM_MAX = Math.max(...SUPER_ROWS.map((r) => termLine(r).length),
  ...JOURNAL_ROWS.map((r) => termLine(r).length));
const VALUE_X = PAD + Math.ceil((TERM_MAX + 2) * MONO_ADVANCE_PER_PX * (TEXT_PX - 1));
const FACT_COLUMNS = [
  { id: "term", head: "", x: PAD, bold: true,
    of: (r) => (r.kind === "term" ? termLine(r) : "") },
  { id: "value", head: "", x: VALUE_X,
    of: (r) => (r.kind === "term" ? r.value : "") },
  { id: "says", head: "", x: PROSE_X, prose: true,
    of: (r) => (r.kind === "says" ? r.says : "") },
];

export const VIEWS = Object.freeze([
  Object.freeze({
    id: "mounts", head: "Mount table", digit: "1", columns: MOUNT_COLUMNS,
    // A mount that is read-only. On this system `/proc`, `/dev`, `/usr`, `/etc` and `/bench` all
    // are by construction, so the mark is only a finding on the durable volume — which is exactly
    // the row a reader needs to notice, because constraint 28 makes a failed validation mount
    // read-only rather than reseed.
    mark: (r) => r.mode === "ro" && r.journal === "yes",
  }),
  Object.freeze({
    id: "names", head: "Directory entries", digit: "2", columns: NAME_COLUMNS,
    // One inode reached by more than one name: the hard link, which is the thing this view exists
    // to make visible.
    mark: (r) => r.foundCount > 1,
  }),
  Object.freeze({
    id: "blobs", head: "Data blob map", digit: "3", columns: BLOB_COLUMNS,
    // A generation past the first. The blob is named `ino.gen`, so a row with `gen` above 1 is a
    // file that has been rewritten — copy-on-write, visible as a number.
    mark: (r) => r.genCount > 1,
  }),
  Object.freeze({
    id: "super", head: "FS header block", digit: "4", columns: FACT_COLUMNS,
    prose: true, learn: true,
    mark: (r) => r.value === UNKNOWN_CELL,
  }),
  Object.freeze({
    id: "journal", head: "Write-ahead log", digit: "5", columns: FACT_COLUMNS,
    prose: true, learn: true,
    // Replay stopped somewhere other than the end of the journal, which is a discarded tail.
    mark: (r) => r.key === "bootstopped" && r.value !== JOURNAL_RAN_CLEAN
      && r.value !== UNKNOWN_CELL,
  }),
]);

/* ── the column boundaries ─────────────────────────────────────────────────────────────────────
 * The owner: *"there are no drag tabs in the fs metadata"*. Every other table in this window had
 * them and this one did not, so a reader who widened `WCHAN` next door found `TARGET` fixed.
 *
 * `src/views/columns.mjs` carries what a boundary IS and `src/views/seams.mjs` the drag; these rows
 * carry only which table each belongs to. They are declared HERE and not beside the column tables
 * because they are derived from `VIEWS`, and a `const` read above its own declaration is a temporal
 * dead zone that throws at module load (301).
 *
 * The band is the column head's own row and not the table's: a divider down every row turns a list
 * into a ruled grid, and the seam's `span` confines the drawn line and the grab zone together.
 *
 * ── Per TABLE, which is what this view has that the other three do not ────────────────────────
 *
 * Five tabs are five tables over one filesystem, so the rows are keyed by view id and `seamFrameOf`
 * resolves one table's at a time. The whole set in one frame would put `MODE`'s hairline across the
 * directory listing, where `seamAt` would answer it for a press on a row.
 *
 * The OFFSET a reader's drag is stored under is `src/views/columns.mjs`' and is keyed by head
 * alone, so two tabs that share a head share the displacement -- `INODE`, `SIZE` and `NAMES` in
 * both `names` and `blobs`, and `DEVICE` in `mounts` beside them. A drag on one moves the other,
 * clamped
 * to its own table's bounds. It is left that way rather than worked around: the heads name the same
 * fact in both tables, the key is that module's to widen, and a per-view key spelled here would
 * be a second answer to what a column offset is keyed by.
 *
 * ── The two prose tabs declare NONE, and the reason is a measurement ──────────────────────────
 *
 * `FACT_COLUMNS`' three columns have no heads, so there is no label to aim at and no header band to
 * draw a grip in. More than that, its anchors are deliberately NOT in left-to-right order: `says`
 * is indented UNDER its own term at `PROSE_X` while `value` sits far to the right of both, so
 * `colFrame`'s rule -- a column's room runs to the next column's anchor -- is not a statement about
 * that layout at all. Measured over the real table: `colFrame` gives `term` 46 characters and
 * `says` 118, and `value` `PROSE_X - VALUE_X` of room -- 28 minus 314, clamped to zero -- for a
 * budget of 0, so every figure the superblock and the journal publish draws as nothing. So a prose
 * view keeps its own `x` and gets no budget, which is the one place this file reads `v.prose` for
 * geometry rather than for ink.
 *
 * This is NOT the decision `CLAUDE.md` records about debugfs declaring no seam: that one is about a
 * SECTION divider, and it stands -- this window is one table with nothing to divide it from.
 */
/* Four terms and not two: the band a boundary is GRABBABLE in, then the sub-band its mark is
   DRAWN in. A boundary is a divider the full height of the header; it stops above the rule over the
   rows so the two marks do not overlap, and the grab zone reaches past it so a press on the rule
   still grabs the boundary. `src/views/seams.mjs` carries why the pair rides the span, and why a
   column boundary carries no grip. */
const COL_BAND = Object.freeze([
  COLHEAD_Y - 3, STEPS_TOP - 2, COLHEAD_Y - 3, STEPS_TOP - 3,
]);
/** The table's right edge, as the views' own `right` and never a second expression of it: `render`
 *  resolves `tableW - PAD` off a width already floored at `TABLE_W` by both hosts. */
const colRightOf = (box) => Math.max(TABLE_W, box.w) - PAD;
const SEAM_COLS = Object.freeze(Object.fromEntries(VIEWS.map((v) => [
  v.id,
  v.prose ? Object.freeze([]) : colSeams(v.columns, colRightOf, () => COL_BAND, TEXT_PX - 1, PAD),
])));

/** The widest table's boundaries, which is what the chrome is priced for. */
const SEAM_OPS = Math.max(...VIEWS.map((v) => SEAM_COLS[v.id].length)) * SEAM_OPS_EACH;

/**
 * One table's boundaries resolved against one box, filtered to the columns actually DRAWN.
 *
 * `cols` is `columnsFor`'s answer and is required. `NAMEMAX` is withheld whenever every mount
 * agrees about it -- the state on this tree -- and `SEAM_COLS` is built from the whole table at
 * scope, so its boundary would stay in the frame: drawn by `seamOps`, answered by `seamAt`, and
 * ignored by `colFrame`, which is given the dropped list. A reader could grab a hairline attached
 * to nothing. `src/views/syscount.mjs`' `seamFrameOf` carries the measurement for the same defect.
 */
function seamFrameOf(box, off, viewId, cols) {
  const drawn = new Set(cols.map((c) => c.head));
  /* `colHeads` is the drawn set, which the column rows resolve their own divisions over: a
     content-sized table closes up over a withheld column, so a row resolved against the whole table
     publishes a position the budget does not agree with (`src/views/columns.mjs`' `colSeams`). */
  const rows = seamFrame(SEAM_COLS[viewId].filter((r) => drawn.has(r.id.slice(4))),
    { ...box, colOff: off, colHeads: [...drawn] }, off);
  /* A boundary with NO legal position but its own rest is not drawn and not grabbable. The filter
     is here, after the bounds are resolved against the live box, because `lo` and `hi` are
     functions of it -- a `fromRight` column's room moves with the window and an `x`-anchored one's
     does not. It is no correction to `src/views/columns.mjs`' clamp, which is right: that module
     relaxes a bound to admit the resting position, so a table whose anchors are closer together
     than `COL_MIN_GAP` plus the neighbour's ink gets `lo === hi`. Those would be a hairline with a
     grip on it that moves nowhere -- the live-looking control this project treats as the defect.

     No boundary of this view is in that position today, and the figure is corrected rather than
     replaced. This comment read "three are structural rather than marginal", naming `names`' and
     `blobs`' left-anchored `NAMES` and a `GEN`@104 twelve px from `BLOB`@116. Measured 2026-12-18
     over the real `colSeamFrameFor` at 820, 960, 1280 and 1920 px: 16 boundaries declared and 15 in
     the frame at every one of them, the single absence being `col:NAMEMAX`, whose COLUMN is
     withheld and whose boundary therefore never reaches this test. Zero fail `hi > lo`. The three
     were a reading of the tree before the heads were renamed to the facts they name: `DEV` to
     `DEVICE`, `INO` to `INODE`, `T` to `TYPE`, `BSIZE` to `BLOCKSIZE`. Each `max` grew with its
     head and every anchor moved apart, and `GEN` -- one of the pair that was 12 px -- is gone.

     The filter stays, and it is not dead code waiting for a defect: `colFrame`'s own clamp can
     still produce `lo === hi` on any table whose anchors come close enough, and the cost of
     dropping it is a drawn grip that moves nothing. What is gone is the claim that this view is
     currently in that state. */
  return Object.freeze(rows.filter((s) => s.hi > s.lo));
}

/** Where each column sits now and how many characters of its cell survive, as
 *  `src/views/columns.mjs`' budget rows. One frame, read by the heads, the cells and the hit test
 *  alike -- a budget derived from a second resolution is a cell clipped to a width nothing drew at.
 *  `null` for a prose view, which has no budget; see the block above. */
function colFrameOf(box, off, viewId, cols) {
  if (!SEAM_COLS[viewId].length) return null;
  /* The view's DECLARED table goes in beside the drawn one, because `dropWhenUniform` makes them
     differ and the frame was resolved over the declared one. `src/views/columns.mjs`' `colLayout`
     carries what a budget packing the other table does to the figure column. */
  return colFrame(cols, seamFrameOf(box, off, viewId, cols), colRightOf(box), TEXT_PX - 1, PAD);
}

/** A view's whole column table, by id. A driver that names a view it does not have is a programming
 *  error and MUST NOT be answered with an empty table: an empty frame reads as a table with no
 *  boundaries, which is the state this change exists to remove. */
function columnsOf(viewId) {
  const v = VIEWS.find((row) => row.id === viewId);
  if (!v) throw new Error(`debugfs: no view ${JSON.stringify(viewId)}`);
  return v.columns;
}

/**
 * One tab's width, derived from the longest head and never chosen. It is the pitch, the hit test's
 * divisor and the drawn fill's width, so a tab too narrow for its own head draws a clipped name and
 * answers a press for the tab beside it. 96 was hand-set with a comment claiming it was wide enough
 * for the longest view head, which was true of `JOURNAL` and false the moment a head grew: a
 * reader pressing `Write-ahead log` would have selected the tab to its right.
 *
 * The heads are sentence case where every COLUMN head is caps, which is deliberate: a tab is a
 * control a reader presses and a column head is a label over figures, and shouting a five-word
 * control name reads as emphasis it does not have.
 *
 * `PAD * 2` is the text's own inset at each end -- the run is drawn at `x + 8` and the figure must
 * leave the same room on the right, or the last glyph sits against the next tab's fill.
 */
const TAB_W = Math.ceil(
  PAD * 2 + Math.max(...VIEWS.map((v) => `${v.digit} ${v.head}`.length))
    * MONO_ADVANCE_PER_PX * (TEXT_PX - 1),
);

/** The digit to view map, derived from `VIEWS` so a view cannot be addressable by a key no tab
 *  draws, or drawn with a key nothing answers. */
export const VIEW_BY_DIGIT = Object.freeze(Object.fromEntries(VIEWS.map((v) => [v.digit, v])));

/**
 * Which views a run SHOWS, as indices into `VIEWS` and never as a second list of views.
 *
 * Two of the five are prose about what the superblock and the journal SAID, which is a lesson about
 * how a filesystem is laid out rather than a reading a reader takes while using one. The owner
 * asked for them *"to only appear with --learn mode, or in the man page for the command"*, and both
 * were done: `/usr/doc/debugfs.txt` carries their content as prose, and `--learn` puts the tabs
 * back.
 *
 * `VIEWS` stays WHOLE and the filter is on reachability, which is the whole design. `TAB_W`, the
 * digit map, the widest-column census and `bench/fs-observe/probe.mjs`'s op accounting are all
 * derived from the full table, so a view that is merely unreachable still contributes its width and
 * still has to fit -- a shorter list would quietly re-derive the tab pitch from four heads and make
 * `--learn`'s fifth tab draw a clipped name. An index is also stable: `st.viewAt` indexes `VIEWS`
 * in both modes, so nothing shifts when the mode changes.
 */
const SHOWN = Object.freeze({
  all: Object.freeze(VIEWS.map((_, i) => i)),
  plain: Object.freeze(VIEWS.map((_, i) => i).filter((i) => !VIEWS[i].learn)),
});
export const shownViews = (learn) => (learn ? SHOWN.all : SHOWN.plain);

/* How many rows one draw can carry, derived rather than chosen — `src/bin/top.mjs`' arithmetic and
   its reason: `winDraw` splits a batch at `DL_MAX_OPS` and the kernel refuses a batch whose
   `DL_TEXT` header is parted from its data records (constraint 293), so a list over the limit does
   not scroll, it goes blank.

   The worst case is the widest view's widest row: one text run per column, with the names column
   holding a path at `NAME_MAX`, plus the cursor's fill and its outline. `CHROME_OPS` covers the
   clear, the title, the five tabs, the column heads, the rule, the clip and its reset, and the two
   footer lines. It is an over-estimate and the margin is a reading rather than a word:
   `bench/fs-observe/probe.mjs` rebuilds that census from `VIEWS`' own shape and `textOpCount` and
   gets 52, so 64 carries 12 spare, and the clause goes red when a view is added that spends them.
   The final `- 1` is the partial row a mid-row scroll offset exposes. */
const WIDEST_VIEW = VIEWS.reduce((w, v) => (v.columns.length > w.length ? v.columns : w), []);
const OPS_PER_ROW = (WIDEST_VIEW.length - 1) * textOpCount(24) + textOpCount(NAME_MAX) + 2;
/* The column boundaries are counted with the rest of the chrome and NOT left to that slack: a batch
   one op over `DL_MAX_OPS` draws nothing at all (constraint 293), so an uncounted hairline blanks
   the window at the widest row count rather than losing a line. `SEAM_OPS_EACH` is
   `src/views/seams.mjs`' own figure, derived from what it draws. */
const CHROME_OPS = 64 + SEAM_OPS;
/** This view's row cap, leaving `reserve` ops for whatever draws after the table. The unified
 *  window passes its tab strip's cost; a standalone command passes nothing. */
export const rowsCapWith = (reserve = 0) => rowsCapFor(CHROME_OPS, OPS_PER_ROW, reserve);
const ROWS_CAP = rowsCapWith(0);

/** How many rows a client box of `hCss` CSS px fits. The inverse of `DEFAULT_H`. */
const maxRowsFor = (hCss) =>
  Math.max(1, Math.min(ROWS_CAP, Math.floor((hCss - STEPS_TOP - FOOT_H) / ROW_H)));

/** The furthest the table MAY scroll, in CSS px: the rows that do not fit, and not one pixel more.
 *  One arithmetic with two callers — the live clamp and `DEBUGFS_METRICS.maxScroll` for a driver
 *  outside the process — because a clamp a driver computes differently aims past the end. */
export const maxScrollFor = (n, rowsFit) => Math.max(0, (n - rowsFit) * ROW_H);

/* ── what a key does here ──────────────────────────────────────────────────────────────────────
 * The binding as data and the effect as one pure reducer, so the standalone program and the unified
 * inspector answer a key identically. They did not: the inspector drew this view's tab row and its
 * key legend while routing none of it, so `2 NAMES` was a live-looking button that silently did
 * nothing, and a bare digit was taken by the window's own tab strip one layer out. A legend a
 * window draws and does not honour is the defect CLAUDE.md names, so the legend is derived from
 * `KEYS` below rather than written beside it.
 */

/** The keys this view answers. `verb` is what `applyVerb` switches on; `help` is the legend. */
export const KEYS = Object.freeze([
  Object.freeze({ sym: WKEY_DOWN, verb: "down" }),
  Object.freeze({ sym: WKEY_UP, verb: "up" }),
  Object.freeze({ sym: WKEY_PAGE_DOWN, verb: "pageDown" }),
  Object.freeze({ sym: WKEY_PAGE_UP, verb: "pageUp" }),
  Object.freeze({ sym: WKEY_HOME, verb: "first", help: "home/end ends" }),
  Object.freeze({ sym: WKEY_END, verb: "last" }),
  Object.freeze({ byte: "n", verb: "nextView", help: "n/p view" }),
  Object.freeze({ byte: "p", verb: "prevView" }),
  Object.freeze({ byte: "j", verb: "down" }),
  Object.freeze({ byte: "u", verb: "up", help: "up/down or j/u select" }),
  Object.freeze({ byte: "r", verb: "reread", help: "r re-read" }),
]);

/** Which verb an event asks for, or "". A keysym first, because a keysym and a key's bytes are
 *  disjoint and exhaustive (`keysymOf` in src/abi.mjs), so the byte branch never sees an arrow.
 *  A digit is resolved through `VIEW_BY_DIGIT`, which is derived from `VIEWS`, so a view cannot be
 *  addressable by a key no tab draws. */
export function verbOf(ev, learn = true) {
  const sym = keysymOf(ev);
  if (sym) {
    const row = KEYS.find((k) => k.sym === sym);
    return row ? row.verb : "";
  }
  const text = new TextDecoder().decode(keyBytesOf(ev));
  /* The digit is refused for a view this run does not show, and refused HERE rather than in the
     reducer: a verb that names an unreachable view would be counted as a view switch by every
     caller that keys off the verb's shape before applying it. `learn` defaults to true so a caller
     that has not been taught about the mode gets every view rather than silently losing two. */
  if (VIEW_BY_DIGIT[text]
    && shownViews(learn).includes(VIEWS.indexOf(VIEW_BY_DIGIT[text]))) return `view:${text}`;
  const row = KEYS.find((k) => k.byte === text);
  return row ? row.verb : "";
}

/** Which verb a press at `xCss`/`yCss` asks for, or "". The pointer's half of `verbOf`, and it is
 *  here for the same reason: a press on the tab row and a press on a table row produce the two
 *  effects a key already has, so a caller hit-testing for itself would be the second description of
 *  this view's own geometry. The row bounds are the VIEWPORT band and not the table -- a press on
 *  the tabs, on the column heads or below the last drawn row must find nothing. */
export function pressVerb(st, xCss, yCss, down = true) {
  /* The boundaries FIRST, for `src/views/syscount.mjs`' reason, and here the reason is the sticky
     grab rather than an overlap: once a reader is holding a hairline every later sample must answer
     `seamTo:`, including the ones whose pointer has wandered onto the tab strip or a row. A tab
     test running first would reselect a view mid-drag. The head band and the strip do not overlap,
     this costs an undragged press nothing. */
  const v = VIEWS[st.viewAt];
  const list = st.rowsByView[v.id] || [];
  const box = { w: st.tableW || TABLE_W, h: st.viewH || DEFAULT_H };
  /* The SAME column set the render drew, or the press answers a boundary that is not on screen. */
  const seam = seamPressVerb(st, seamFrameOf(box, st.seamOffset, v.id, columnsFor(v, list)),
    xCss, yCss, down);
  if (seam) return seam;
  /* `down` guards the view strip, for `src/views/wchan.mjs`'s reason: a tab is chosen by a press,
     and a drag crossing the strip on its way somewhere else must not reselect five times. */
  const tab = down ? DEBUGFS_METRICS.tabAt(xCss, yCss, st.learn) : -1;
  if (tab >= 0) return `viewAt:${tab}`;
  if (yCss < STEPS_TOP || yCss >= STEPS_TOP + st.maxRows * ROW_H) return "";
  const i = DEBUGFS_METRICS.rowAt(yCss, st.scroll);
  return i >= 0 && i < list.length ? `cursorTo:${i}` : "";
}

/** The verb a RELEASE asks for, which is the only thing that ends a seam drag. The host forwards a
 *  buttonless pointer record for this; see `seamPressVerb` in `src/views/seams.mjs` for why the
 *  drag is sticky. */
export function releaseVerb(st) {
  return st.seamHeld ? "seamDrop" : "";
}

/**
 * `verb` applied to `st`, which is the caller's own state object and the only thing mutated.
 *
 * `st` carries `{viewAt, cursorByView, rowsByView, scroll, maxRows, account}`. The reducer owns the
 * cursor, the view selection and the scroll that follows them; it issues no syscall and reads no
 * clock, so `reread` is returned for the caller to perform rather than done here -- a view that
 * read the filesystem would be holding a capability, which is the one thing `src/views/` may
 * not do.
 *
 * Returns `{changed, reread}`. `changed` is whether the picture moved, so an unmodified key at
 * either end of a list costs no repaint.
 */
export function applyVerb(st, verb) {
  /* The seam verbs are `src/views/seams.mjs`' and are answered there, so the four views do not
     carry four copies of what a drag is. It returns `null` for anything that is not one, and
     `rebuild`/`zero` fields belong to another view's reducer -- this one's return shape is two
     fields and every caller switches on them. */
  const seam = applySeamVerb(st, verb);
  if (seam) return { changed: seam.changed, reread: false };
  const idOf = () => VIEWS[st.viewAt].id;
  const rowsOf = () => st.rowsByView[idOf()] || [];
  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(rowsOf().length, st.maxRows));
  const setScroll = (v) => {
    st.scroll = v;
    if (st.account) {
      st.account.scrollCss = v;
      st.account.firstRow = DEBUGFS_METRICS.firstRowAt(v);
    }
  };
  /* The least scroll that puts row `i` wholly inside the viewport. */
  const ensureVisible = (i) => {
    const top = i * ROW_H;
    if (top < st.scroll) setScroll(clamp(top));
    else if (top + ROW_H > st.scroll + st.maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - st.maxRows * ROW_H));
    }
  };
  const publish = () => {
    if (!st.account) return;
    st.account.view = idOf();
    st.account.rows = rowsOf().length;
    st.account.cursorRow = rowsOf().length ? st.cursorByView[idOf()] : -1;
  };
  const moveCursor = (delta) => {
    const list = rowsOf();
    if (!list.length) return false;
    const at = st.cursorByView[idOf()] || 0;
    const to = Math.max(0, Math.min(list.length - 1, at + delta));
    if (to === at) return false;
    st.cursorByView[idOf()] = to;
    ensureVisible(to);
    publish();
    return true;
  };
  const selectView = (i) => {
    if (i === st.viewAt || i < 0 || i >= VIEWS.length) return false;
    /* ...and not a view this run does not show. The reducer is the last gate and keeps its own,
       because `viewAt:` carries a raw index and a caller is free to spell one. */
    if (!shownViews(st.learn).includes(i)) return false;
    st.viewAt = i;
    if (st.account) st.account.viewSwitches = (st.account.viewSwitches || 0) + 1;
    /* The offset is re-clamped against the new list, which is shorter in four of the five cases.
     * Left alone, switching from a 400-row index to an 18-row journal draws a viewport of
     * nothing. */
    setScroll(clamp(st.scroll));
    ensureVisible(st.cursorByView[idOf()] || 0);
    publish();
    return true;
  };
  /* One step through the shown list, in either direction. Derived from where the current view sits
     IN that list rather than from its index in `VIEWS`, because the two differ by two whenever the
     hidden views sit before the cursor. */
  const cycleView = (d) => {
    const shown = shownViews(st.learn);
    const k = shown.indexOf(st.viewAt);
    if (k < 0) return selectView(shown[0]);
    return selectView(shown[(k + d + shown.length) % shown.length]);
  };
  const page = Math.max(1, st.maxRows - 1);
  /* The three parameterised verbs. They exist so a POINTER goes through this reducer too: a press
   * on the tab row and a press on a table row are the same two effects a key has, and a caller
   * keeping its own `selectView` for the mouse is the second definition this file is here to
   * prevent. `view:` takes the digit a tab draws, `viewAt:` the index a hit test answers. */
  if (verb.startsWith("view:")) {
    const v = VIEW_BY_DIGIT[verb.slice(5)];
    return { changed: v ? selectView(VIEWS.indexOf(v)) : false, reread: false };
  }
  if (verb.startsWith("viewAt:")) {
    return { changed: selectView(Number(verb.slice(7))), reread: false };
  }
  if (verb.startsWith("cursorTo:")) {
    const to = Number(verb.slice(9));
    const list = rowsOf();
    if (!(to >= 0 && to < list.length)) return { changed: false, reread: false };
    return { changed: moveCursor(to - (st.cursorByView[idOf()] || 0)), reread: false };
  }
  switch (verb) {
    case "down": return { changed: moveCursor(1), reread: false };
    case "up": return { changed: moveCursor(-1), reread: false };
    case "pageDown": return { changed: moveCursor(page), reread: false };
    case "pageUp": return { changed: moveCursor(-page), reread: false };
    case "first": return { changed: moveCursor(-rowsOf().length), reread: false };
    case "last": return { changed: moveCursor(rowsOf().length), reread: false };
    /* The cycle walks the SHOWN list and wraps inside it, so Tab on the last visible tab returns to
       the first rather than stepping into a view with no tab and no way back. */
    case "nextView": return { changed: cycleView(1), reread: false };
    case "prevView": return { changed: cycleView(-1), reread: false };
    case "reread": return { changed: false, reread: true };
    default: return { changed: false, reread: false };
  }
}

/**
 * This program's geometry, exported, in CSS pixels — for the reason `FILES_METRICS` and
 * `TOP_METRICS` are: a driver outside the process has to know where a row and a tab are, and a copy
 * of these numbers is a copy that drifts.
 *
 * `rowAt` is the declared inverse of `rowTopAt` and takes the same offset. `tabMid` is the point a
 * driver presses to change view, and `VIEW_IDS` is the order the tabs are in — a driver that
 * restated either would aim at the wrong tab the next time a view is added.
 */
export const DEBUGFS_METRICS = Object.freeze({
  ROW_H, TITLE_H, TAB_H, TAB_W, COLHEAD_H, STEPS_TOP, FOOT_H, PAD, TABLE_W, TEXT_PX,
  ROWS_WANTED, ROWS_CAP, DEFAULT_H, WALK_MAX,
  /* The two terms of `ROWS_CAP`, so a clause can re-derive the cap and price the chrome's own ops
     instead of trusting `CHROME_OPS`' census. A sixth view adds a tab and widens nothing, which
     moves the chrome and not `OPS_PER_ROW` — the direction the slack is there to absorb. */
  CHROME_OPS, OPS_PER_ROW,
  VIEW_IDS: Object.freeze(VIEWS.map((v) => v.id)),
  VIEW_DIGITS: Object.freeze(VIEWS.map((v) => v.digit)),
  rowTopAt: (i, scroll = 0) => STEPS_TOP + i * ROW_H - scroll,
  rowMidAt: (i, scroll = 0) => STEPS_TOP + i * ROW_H + ROW_H / 2 - scroll,
  rowAt: (yCss, scroll = 0) => Math.floor((yCss + scroll - STEPS_TOP) / ROW_H),
  firstRowAt: (scroll = 0) => Math.max(0, Math.floor(scroll / ROW_H)),
  maxRows: maxRowsFor,
  maxScroll: (n, hCss) => maxScrollFor(n, maxRowsFor(hCss)),
  /* A tab's geometry is addressed by the view INDEX a caller holds, and resolved through the shown
     list -- so a hidden view answers no box and the tabs after it close the gap. A driver outside
     the process asks for a view's tab and gets where that view's tab IS, which is the only reading
     that survives the mode changing under it. */
  tabSlot: (i, learn) => shownViews(learn).indexOf(i),
  tabLeft: (i, learn) => {
    const k = shownViews(learn).indexOf(i);
    return k < 0 ? -1 : PAD + k * TAB_W;
  },
  tabMid: (i, learn) => {
    const k = shownViews(learn).indexOf(i);
    return k < 0 ? null
      : { x: PAD + k * TAB_W + TAB_W / 2, y: TITLE_H + TAB_H / 2 };
  },
  tabAt: (xCss, yCss, learn) => {
    if (yCss < TITLE_H || yCss >= TITLE_H + TAB_H) return -1;
    const k = Math.floor((xCss - PAD) / TAB_W);
    const shown = shownViews(learn);
    return k >= 0 && k < shown.length ? shown[k] : -1;
  },
  /* The mark and the kernel's own clean-replay word, here because a clause MUST NOT spell either.
     A driver that wrote `'—'` would pass against a program that had quietly changed its mark, and
     one that wrote `'-'` for a clean journal would be asserting its own belief about what the
     kernel publishes rather than what this program was told. */
  UNKNOWN_CELL, JOURNAL_RAN_CLEAN, NOW, AT_MOUNT,
  /* The column boundaries and each column's character budget, published for a driver outside the
     process. Addressed by the view's id, because this window's five tabs are five tables and a
     driver
     holding only a box would be asking about whichever one happened to be in front.
     `colSeamsFor`/`colSeamFrameFor` where the other three views publish `seams`/`seamFrameFor`, and
     the departure is the truth rather than a shortage of names: those three publish SECTION
     dividers, with their column rows riding in the same frame. This window is one section and
     declares no section divider -- `CLAUDE.md` records that decision and it stands -- so a
     `seamFrameFor` here would answer a question about a division this view does not have.
     `bench/seams/probe.mjs` asserts that absence by the name, which is why it still holds. */
  COL_BAND, COL_MIN_GAP, COL_MIN_CHARS,
  colSeamsFor: (viewId) => SEAM_COLS[viewId] || Object.freeze([]),
  colSeamFrameFor: (viewId, wCss, hCss, off, cols) =>
    seamFrameOf({ w: wCss, h: hCss }, off, viewId, cols || columnsOf(viewId)),
  colBudgetFor: (viewId, wCss, hCss, off, cols) =>
    colFrameOf({ w: wCss, h: hCss }, off, viewId, cols || columnsOf(viewId)),
});

/**
 * The walk: every directory entry under `root`, breadth first, bounded by `max`.
 *
 * It does not follow symlinks, and that is the subject rather than a limitation: a symlink is a
 * name whose content is a path, so following it would list the target's names under the link's and
 * the two would stop being distinguishable. `lstat` and never `stat`, for the same reason.
 *
 * It crosses MOUNTS, because the namespace does. `/proc` and `/usr` are different filesystems with
 * their own inode spaces, and a walk that stopped at a mount point would hide exactly the boundary
 * the MOUNTS view is about. `dev` on every row is what keeps the two apart.
 *
 * A refused entry is recorded and the walk continues. `/proc/<pid>` can be reaped between the
 * `readdir` that listed it and the `lstat` that describes it, which is not an error — it is a
 * process that ended — and a walk that gave up there would report a smaller filesystem because
 * something else exited.
 */
export function walk(env, root, max) {
  const entries = [];
  const refusals = [];
  let dirs = 0;
  let truncated = false;

  const describe = (path, name) => {
    const st = env.fs.lstat(path);
    if (typeof st === "number") {
      refusals.push({ path, errno: -st });
      return null;
    }
    const mode = st.mode | 0;
    const row = {
      path,
      name,
      dev: String(st.dev),
      ino: String(st.ino),
      t: typeLetter(mode),
      nlink: st.nlink | 0,
      size: String(st.size),
      target: "",
    };
    if ((mode & S_IFMT) === S_IFLNK) {
      const got = env.fs.readlink(path);
      // A link whose TARGET cannot be read keeps its row. The name exists — that is what the
      // `readdir` proved — so dropping the row would lose a name over a second call's refusal.
      row.target = typeof got === "number" ? "" : got;
      if (typeof got === "number") refusals.push({ path, errno: -got });
    }
    entries.push(row);
    return row;
  };

  const first = describe(root, root);
  const queue = first && first.t === "d" ? [root] : [];
  while (queue.length) {
    const dir = queue.shift();
    const got = env.std.listDir(env, dir);
    if (typeof got === "number") {
      refusals.push({ path: dir, errno: -got });
      continue;
    }
    dirs += 1;
    for (const entry of got) {
      if (entries.length >= max) { truncated = true; break; }
      const child = describe(joinPath(dir, entry.name), entry.name);
      if (child && child.t === "d") queue.push(child.path);
    }
    if (truncated) break;
  }
  return { entries, refusals, dirs, truncated };
}

/**
 * The index: `dev:ino` to the names that reach it, over the walk's entries.
 *
 * One row per inode and not per name, which is the whole claim. A directory entry is a name and an
 * inode number, and the inode is somewhere else — so a table keyed by path can show a hard link
 * only as two unrelated rows that happen to agree about a number.
 */
export function indexByInode(entries) {
  const by = new Map();
  for (const row of entries) {
    const key = inoKey(row.dev, row.ino);
    const seen = by.get(key);
    if (seen) {
      seen.names.push(row);
      continue;
    }
    by.set(key, { key, dev: row.dev, ino: row.ino, t: row.t, nlink: row.nlink,
      size: row.size, names: [row] });
  }
  return by;
}

/**
 * How many PATH names should reach an inode, given what the filesystem says about it.
 *
 * NOT `nlink`, for a directory. A directory's link count is ext2's and counts the entries that
 * point AT it from inside the tree: its own `.`, the `..` of every child directory, and the one
 * name in its parent. `src/fs/vfs.mjs:265` starts a directory at 2 — itself and its parent's entry
 * — and `:835` adds one per child directory created under it. None of `.` or `..` is a path a walk
 * can produce, so a walk over paths finds exactly ONE name for any directory.
 *
 * And exactly one is also the most it can ever find: `link` on a directory answers -EPERM, so a
 * second path to one cannot exist. Comparing a directory's found names against `nlink` therefore
 * reported `found < nlink` for EVERY directory on a healthy tree — `<1` down the whole column, with
 * `underLinked` equal to the directory count. A mark that fires on every row carries no reading.
 *
 * The figure is still drawn, in `LINKS`, where it is the inode's own answer and not a comparison.
 */
function pathNamesExpected(inode) {
  return inode.t === "d" ? 1 : inode.nlink;
}

/**
 * How many inodes this walk found fewer names for than should reach them.
 *
 * A function and not an expression inside `run`, because the `FOUND` column makes the same
 * comparison and two spellings of one rule are how a count and a column come apart. It is also the
 * only way a clause can reach the figure: `run` needs an env and a window, and the account was
 * unasserted by anything for exactly that reason.
 */
export function underLinkedIn(index) {
  return [...index.values()].filter((i) => i.names.length < pathNamesExpected(i)).length;
}

/**
 * How many inodes this walk reached by a number of names the inode itself does not account for.
 *
 * `underLinkedIn`'s superset, and the two are separate readings rather than one with a sign: a
 * missing name is a fact about the WALK -- a bounded walk of a subtree cannot see a name outside it
 * -- while a surplus name is a fact about the FILESYSTEM, since no bound can invent a directory
 * entry. Only the second is a fault on its own.
 *
 * The comparison is `pathNamesExpected` and never raw `nlink`, which is the whole trap: a
 * directory's link count is ext2's count of the entries pointing AT it, so against `nlink` every
 * directory on a healthy tree reads as a mismatch and the figure becomes the directory count. See
 * `pathNamesExpected` for what that cost.
 */
export function mismatchedIn(index) {
  return [...index.values()].filter((i) => i.names.length !== pathNamesExpected(i)).length;
}

/**
 * The `FOUND` cell: the count, and which way it disagrees with what should reach the inode.
 *
 * `<` was already here and is documented as the claim rather than decoration -- it says the figure
 * is a lower bound, which is the only thing a bounded walk can honestly report. `>` is its missing
 * half: more paths reached the inode than its own link count accounts for, which no bound can
 * produce and which is therefore an inconsistent filesystem rather than a short walk.
 *
 * The mark is ABSENT when the two agree, which is every row of a healthy tree. A glyph on every row
 * carries no reading -- `pathNamesExpected` is the measurement that says so.
 */
export function foundCell(found, expected) {
  if (found < expected) return `<${found}`;
  if (found > expected) return `>${found}`;
  return String(found);
}

/**
 * The NAMES view's rows, out of the index.
 *
 * `LINKS` is the inode's and `FOUND` is this walk's, and the pair is the honest answer. `nlink` is
 * how many names the filesystem says reach the inode; `found` is how many this subtree held. When
 * they differ a name lives outside the walk — which is a fact about the walk, not about the inode —
 * and the row says so with a `<` rather than claiming the inode has `found` names.
 *
 * The comparison is against `pathNamesExpected` and not against `nlink`: a directory's link count
 * is not a count of paths. See that function for what it costs to get this wrong.
 *
 * `mismatch` is that comparison as a flag, which is what the `FOUND` column's own mark reads. The
 * cell carries the DIRECTION (`foundCell`) and the ink carries the fact that there is one, so a
 * reader sees the disagreement without subtracting one column from the other -- the owner's ask:
 * *"should we flag files that are present in LINKs and not in FOUND and vice versa?"*
 *
 * `assumeNames` is the negative control and nothing else: it reports `nlink` in the `FOUND`
 * column, which is the figure a reader writes by reflex. Over a subtree holding one of two links
 * it reads as a complete answer, and no clause about the NAMES column being drawn can see it.
 */
export function nameRows(index, { assumeNames = false } = {}) {
  const rows = [];
  for (const inode of index.values()) {
    const found = inode.names.length;
    const expected = pathNamesExpected(inode);
    const names = inode.names.map((n) => (n.t === "l" && n.target
      ? `${n.path} -> ${n.target}` : n.path)).join("  ");
    rows.push({
      key: inode.key,
      dev: inode.dev,
      ino: inode.ino,
      t: inode.t,
      links: String(inode.nlink),
      found: assumeNames ? String(inode.nlink) : foundCell(found, expected),
      foundCount: found,
      /* What the `FOUND` column's own mark is drawn from, and it is a reading of the WALK rather
         than of the cell: `--assume-names` changes what the cell prints and changes nothing about
         whether the walk agreed with the inode, so the flag is computed from `found` either way.
         A flag derived from the printed string would go quiet in exactly the world the control
         exists to make visible. */
      mismatch: found !== expected,
      size: inode.size,
      names,
    });
  }
  // By device then by inode, as a number and not as a string: `"10" < "9"` lexically, which would
  // interleave the volume's inodes and make a hard link's two names hard to find.
  rows.sort((a, b) => (a.dev === b.dev ? Number(a.ino) - Number(b.ino)
    : Number(a.dev) - Number(b.dev)));
  return rows;
}

/** The mount table's rows, out of `/proc/mounts` — `type \t path \t ro|rw \t dev=N` per line. */
export function parseMounts(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length < 4) continue;
    rows.push({
      type: parts[0], path: parts[1], mode: parts[2], dev: parts[3].replace(/^dev=/, ""),
    });
  }
  return rows;
}

/**
 * The MOUNTS view's rows: the mount table, joined with one `statfs` per mount.
 *
 * `journal` is derived from the kernel's own answer and not from the TYPE string. `/proc/fsstat`
 * publishes `volume` — the path of the mount it is about, which `MountTable` guarantees is the one
 * durable filesystem — so the join is on that field. A `type === "opfs"` test here would be a
 * second copy of `MountTable`'s own `durable` rule living in a program.
 *
 * It is a FIELD and no longer a column: at most one mount can answer `yes`, so a dedicated word per
 * row carried a fact about one of them. The view's `mark` is its only reader; `MOUNT_COLUMNS`
 * carries where a reader reads the same join off the screen.
 *
 * A refused `statfs` leaves its four figures as the unknown mark and records the errno. A generated
 * filesystem answering `blocks: 0` is a different claim — it has no blocks and says so, which is
 * what stops `df` lying about it (`src/kernel/synth.mjs`) — so a measured zero prints `0`.
 */
export function mountRows(env, mounts, volume) {
  const rows = [];
  let refused = 0;
  for (const m of mounts) {
    const st = env.fs.statfs(m.path);
    const bad = typeof st === "number";
    if (bad) refused += 1;
    rows.push({
      ...m,
      journal: volume !== undefined && m.path === volume ? "yes" : "no",
      bsize: bad ? UNKNOWN_CELL : String(st.bsize),
      namemax: bad ? UNKNOWN_CELL : String(st.namemax),
      blocks: bad ? UNKNOWN_CELL : String(st.blocks),
      files: bad ? UNKNOWN_CELL : String(st.files),
      errno: bad ? -st : 0,
    });
  }
  return { rows, refused };
}

/**
 * The BLOBS view's rows: `/proc/fsstat`'s blob table, joined with the index.
 *
 * The join is filtered to the durable volume's device. The table's `ino` is the root volume's
 * inode space; `/proc` hashes a path into the same integer space, so an unfiltered join would show
 * `/proc/7/status` as a name that reaches a blob.
 *
 * A BLOB with no name in the index is the unknown mark and not "UNREACHABLE". The walk is bounded
 * and may have been pointed at a subtree, so "this walk saw no name for it" is the only thing that
 * can be said — and an inode that genuinely no path can reach is an orphan, which fsck reports and
 * this cannot tell apart from a short walk.
 */
export function blobRows(table, index, volumeDev) {
  return table.map((b) => {
    const inode = volumeDev === undefined ? undefined : index.get(inoKey(volumeDev, b.ino));
    return {
      ino: b.ino,
      gen: b.gen,
      genCount: Number(b.gen),
      blob: b.blob,
      size: b.size,
      names: inode ? inode.names.map((n) => n.path).join("  ") : UNKNOWN_CELL,
    };
  });
}

/**
 * `/proc/fsstat`'s blob table: the lines after the blank line, as objects keyed by its own header.
 *
 * The table is FOUND by the separator and not by its first column's name, which is what makes the
 * next sentence true. `/proc/dataobj` uses the same shape — `key:\tvalue` lines, a blank line, then
 * a header row and its rows — so the blank line is the format's own boundary.
 *
 * The field order is read off the header rather than assumed, so a column added to the kernel's row
 * shifts nothing here. A row shorter than its header leaves the missing cells as the unknown mark,
 * because a truncated row is not a row of zeroes.
 */
export function parseBlobTable(text) {
  const at = text.indexOf("\n\n");
  if (at < 0) return [];
  const lines = text.slice(at + 2).split("\n");
  const head = lines[0].split("\t");
  const out = [];
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const parts = line.split("\t");
    const row = {};
    head.forEach((k, i) => { row[k] = parts[i] === undefined ? UNKNOWN_CELL : parts[i]; });
    out.push(row);
  }
  return out;
}


/**
 * A sentence cut into lines of at most `cols` characters, breaking at spaces.
 *
 * A total function of a string and a number, which is why it is here and not in a program: nothing
 * clips a view's text (constraint 355), so a view that draws prose has to do its own wrapping, and
 * a word longer than the measure is emitted whole rather than cut mid-word -- an over-long line is
 * legible and a severed one is not.
 */
export function wrapProse(text, cols) {
  const out = [];
  let cur = "";
  for (const word of String(text || "").split(/\s+/)) {
    if (!word) continue;
    if (cur && cur.length + 1 + word.length > cols) {
      out.push(cur);
      cur = word;
    } else {
      cur = cur ? `${cur} ${word}` : word;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * The two fact views' rows: a declared table read against the published keys, expanded into a man
 * page -- a term line carrying the name, its value and its tense, then the description wrapped
 * under it, then a blank line.
 *
 * It was one row an entry: a three-column table of 27 terse labels like `...of which valid` and
 * `format major`, each with a figure beside it and nothing anywhere saying what the figure was
 * about. Every one of those rows is a fact about an on-disk format, which is the kind of fact a
 * reader cannot infer from its own name -- so the view that carries them owes the sentence, and the
 * shape a sentence per term already has is `man`'s.
 *
 * **The expansion happens HERE and not in `render`**, and that is the load-bearing half: `scroll`,
 * the cursor and `rowAt` all index this list, so a view whose row count depended on its width
 * would renumber under a resize. The rows are the model and the width is not an input to them.
 *
 * A `kind` per row and no second table: `term` draws the definition line, `says` one wrapped line
 * of the description, `gap` the blank between entries. The columns read `kind` and answer `""` for
 * a row they are not about, so one column table serves all three and a prose line cannot be drawn
 * into the `VALUE` column by accident.
 */
export function factRows(spec, facts) {
  const out = [];
  for (const row of spec) {
    const value = keyCell(facts, row.key);
    out.push({ kind: "term", key: row.key, fact: row.fact, when: row.when, value });
    for (const line of wrapProse(row.says, PROSE_COLS)) {
      /* `key` and `value` ride every row of an entry, so the view's `mark` predicate and any
         clause that filters by key can find a description without walking back to its term. */
      out.push({ kind: "says", key: row.key, fact: "", when: "", value, says: line });
    }
    out.push({ kind: "gap", key: row.key, fact: "", when: "", value, says: "" });
  }
  /* The last entry's blank line is dropped: a gap is what separates two entries, so one below the
     final term is a row of nothing at the end of the list, counted in `rows N-M of T`. */
  if (out.length && out[out.length - 1].kind === "gap") out.pop();
  return out;
}

/**
 * This program's derivation, exported, so it can be exercised without a window.
 *
 * Every function here is a total function of its input except `walk` and `mountRows`, which take an
 * `env` and make syscalls through it — so a probe can hand them a real filesystem and a real mount
 * table and get the rows this window draws, with no browser, no kernel Worker and no surface. That
 * is the only honest way to score the honesty rules: `FOUND` being a lower bound, an absent
 * `/proc/fsstat` key being a mark rather than a zero, and the blob join being filtered by device
 * are all decisions inside these functions, and a probe that re-implemented them would be scoring
 * its own copy (constraint 98).
 *
 * `SUPER_ROWS` and `JOURNAL_ROWS` travel with them, so a clause asserts against the keys this
 * program really asks `/proc/fsstat` for. One that listed the keys itself would pass against a
 * window that had quietly stopped reading one of them.
 */
export const DEBUGFS_READERS = Object.freeze({
  /* The whole reading, which the four below are the parts of. On the table so a probe can call the
   * composition and not only its pieces: every piece was already reachable here and a run with the
   * composition's write-back deleted still passed 115 of 115. */
  reread,
  walk, indexByInode, nameRows, underLinkedIn, mismatchedIn, foundCell,
  blobRows, mountRows, factRows, wrapProse,
  parseKeyed, parseMounts, parseBlobTable, keyCell,
  SUPER_ROWS, JOURNAL_ROWS, VIEWS,
  inoKey, typeLetter, joinPath,
  UNKNOWN_CELL, JOURNAL_RAN_CLEAN, WALK_MAX,
});

/**
 * THE DRAWING, AS A TOTAL FUNCTION OF A STATE RECORD. It returns a display list and performs no
 * syscall, so the standalone program and the unified window draw the same picture from the same
 * expression and neither owns it. THE CALLER DRAWS: `render` must not know which window it is for.
 *
 * EVERY FIELD IS REQUIRED and there are no defaults. A missing one is a throw at the first read
 * rather than a panel drawn from `undefined` -- and a missing one is exactly what shipped when
 * `wchan` was split, so this is not a hypothetical (446).
 */
  /**
   * One read, and it is the only writer of the state above.
   *
   * The order is load-bearing in one place: `/proc/fsstat` is read before the walk, because its
   * `volume` field is what the blob join and the MOUNTS view's `JOURNAL` column are filtered by,
   * and a walk whose device filter came from a later read could be filtered by a volume that was
   * not mounted when the walk ran.
   */
export function reread(ctx) {
  const { env, std, account, root, noWalk, walkMax, assumeNames } = ctx;
  let { facts, rowsByView } = ctx;
  /* One write-back, on the single exit. `facts` is reassigned on the refusal path above, so a
   * caller holding the old object would draw the previous volume's figures as this one's. */
    account.reads += 1;
    const fsstat = std.readFileText(env, FSSTAT_PATH);
    if (typeof fsstat === "number") {
      // The file is the only route to the volume's state, so a refusal here is reported and the
      // three views that do not need it still work: the mount table and the inode index are
      // readable without it. An empty `facts` makes every fact cell the unknown mark by
      // construction, which is the honest picture rather than a blank window.
      facts = Object.create(null);
      std.warn(env, `${NAME}: ${FSSTAT_PATH}: ${std.errnoName(fsstat)}\n`);
    } else {
      facts = parseKeyed(fsstat);
    }
    account.fsstatKeys = Object.keys(facts).length;
    account.groups = (facts.groups || "").split(" ").filter(Boolean);
    account.volume = facts.volume === undefined ? "" : facts.volume;

    const mountsText = std.readFileText(env, MOUNTS_PATH);
    const mounts = typeof mountsText === "number" ? [] : parseMounts(mountsText);
    if (typeof mountsText === "number") {
      std.warn(env, `${NAME}: ${MOUNTS_PATH}: ${std.errnoName(mountsText)}\n`);
    }
    account.mounts = mounts.length;
    const volumeRow = mounts.find((m) => m.path === account.volume);
    // The durable volume's device number, from the mount table and never from a row's own `dev`:
    // the blob join needs the device of the filesystem the blob table is about, which is a fact
    // about the mount and not about whichever file the walk happened to see first.
    const volumeDev = volumeRow ? volumeRow.dev : undefined;
    account.volumeDev = volumeDev === undefined ? UNKNOWN_CELL : volumeDev;

    const mounted = mountRows(env, mounts, facts.volume);
    account.statfsRefused = mounted.refused;

    /* `--no-walk` builds the index from the root entry alone, which is the control. It is not
     * "skip the walk": an empty index would leave the NAMES view with no rows at all, and a view
     * with nothing in it is a world almost any defect satisfies. One row keeps the view drawn and
     * takes every name away from the blob table, which is the narrow thing the control is about. */
    const walked = walk(env, root, noWalk ? 1 : walkMax);
    account.walked = walked.entries.length;
    account.walkDirs = walked.dirs;
    account.truncated = walked.truncated;
    account.walkRefusals = walked.refusals.length;
    account.symlinks = walked.entries.filter((e) => e.t === "l").length;
    account.devices = new Set(walked.entries.map((e) => e.dev)).size;

    const index = indexByInode(walked.entries);
    account.inodes = index.size;
    const names = nameRows(index, { assumeNames });
    account.multiNamed = names.filter((r) => r.foundCount > 1).length;
    account.underLinked = underLinkedIn(index);
    /* The `FOUND` mark's own figure, counted from the index and not from the rows: both are the
       same comparison and a count taken off a printed cell would read 0 under `--assume-names`. */
    account.mismatched = mismatchedIn(index);

    const table = parseBlobTable(typeof fsstat === "number" ? "" : fsstat);
    const blobs = blobRows(table, index, volumeDev);
    account.blobs = keyCell(facts, "blobs");
    account.blobsShown = blobs.length;
    account.blobsLimit = keyCell(facts, "blobslimit");
    account.blobsNamed = blobs.filter((b) => b.names !== UNKNOWN_CELL).length;

    rowsByView = {
      mounts: mounted.rows,
      names,
      blobs,
      super: factRows(SUPER_ROWS, facts),
      journal: factRows(JOURNAL_ROWS, facts),
    };
  Object.assign(ctx, { facts, rowsByView });
}


export function render(state) {
  const {
    account, cursorByView, env, facts, learn, made,
    maxRows, px, root, rows, scroll, seamHeld, seamOffset,
    std, tableW, view, viewAt, viewH,
    walkMax,
  } = state;
  const v = view();
  const list = rows();
  const first = DEBUGFS_METRICS.firstRowAt(scroll);
  const shown = list.slice(first, first + maxRows + 1);
  const right = tableW - PAD;
  const box = { w: tableW, h: viewH };
  /** A rule stays a rule at every ratio and floors at one surface pixel: `px(1)` rounds to 0
   *  below dpr 0.5, and an invisible rule reads as a missing header. */
  const hair = Math.max(1, px(1));
  const ops = [{ op: DL_CLEAR, a0: PAPER }];
  let unknown = 0;

  /* The title says what the window is about and what it is reading. The volume and the walk's
   * root are two different paths — the index may be built from a subtree, and the superblock is
   * always the durable volume's — so both are named rather than one standing for the other. */
  ops.push(...encodeTextRun(`${NAME}  volume ${keyCell(facts, "volume")}`
    + `  mode ${keyCell(facts, "mode")}`, {
    x: px(PAD), y: px(3), size: px(TEXT_PX + 1), rgba: INK, flags: DLT_BOLD,
  }));
  /* The walk's own census, and it names the bound whether or not the bound bit. A line that
   * appeared only on truncation would make a reader of an untruncated window unable to tell a
   * complete index from one they had not noticed was short. */
  ops.push(...encodeTextRun(`${account.walked}${account.truncated ? " (bound reached)" : ""}`
    + ` of at most ${walkMax} entries under ${root}`
    + `, ${account.inodes} inode(s), ${account.devices} filesystem(s)`, {
    x: px(right), y: px(5), size: px(TEXT_PX - 2), rgba: account.truncated ? MARK_INK : INK_DIM,
    flags: DLT_RIGHT,
  }));

  /* The tabs. The selected one is filled and bold; the digit is drawn beside the head because it
   * is the key that selects it, and a reader with no legend on screen has no other route to it.
   * `/usr/doc/debugfs.txt` carries the rest of the keys. */
  shownViews(learn).forEach((i, k) => {
    const row = VIEWS[i];
    const x = PAD + k * TAB_W;
    const on = i === viewAt;
    if (on) {
      ops.push({
        op: DL_FILL_RECT, a0: px(x), a1: px(TITLE_H), a2: px(TAB_W - 4),
        a3: px(TAB_H - 2), a4: CURSOR_FILL,
      });
    }
    ops.push(...encodeTextRun(`${row.digit} ${row.head}`, {
      x: px(x + 8), y: px(TITLE_H + 3), size: px(TEXT_PX - 1),
      rgba: on ? INK : INK_DIM, flags: DLT_MONO | (on ? DLT_BOLD : 0),
    }));
  });

  /* The columns that carry a reading, read once by the heads and once by the cells, so a head
   * cannot be drawn over a column the rows do not fill. */
  const tableCols = columnsFor(v, list);
  /* Where each column sits NOW and how much of its cell survives, resolved ONCE and read by the
     heads, by the cells and -- through the same frame -- by the hit test. A prose view has no
     budget and keeps its own anchors; the block above `COL_BAND` carries why. */
  const frame = seamFrameOf(box, seamOffset, v.id, tableCols);
  const budget = colFrameOf(box, seamOffset, v.id, tableCols);
  const budgetBy = new Map((budget || []).map((b) => [b.head, b]));
  /* A prose view has no budget and keeps its own `x`; the block above `COL_BAND` carries why. */
  const xOf = (col) => {
    const b = budgetBy.get(col.head);
    return b ? b.at : col.x;
  };
  /* A cell clipped to the budget a reader left it, and a clipped cell says so (`CLIP_MARK`). An
     unbudgeted prose cell is drawn whole -- a sentence cut at a boundary nobody can drag would be a
     truncation with no control to undo it. */
  const cellOf = (col, text) => {
    const b = budgetBy.get(col.head);
    return b ? colCell(text, b) : text;
  };
  for (const col of tableCols) {
    /* A column MAY declare an empty head, and every column of a `prose` view does. Skipped rather
       than drawn empty, because an empty run still costs an op. */
    if (!col.head) continue;
    ops.push(...encodeTextRun(cellOf(col, col.head), {
      x: px(xOf(col)), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
      flags: DLT_BOLD | DLT_MONO,
    }));
  }
  /* The rule under the heads is the table's own bottom edge, so a `prose` view does not draw one:
     a rule with nothing above it reads as a grid whose headings failed to render. */
  if (!v.prose) {
    ops.push({
      op: DL_FILL_RECT, a0: px(PAD), a1: px(STEPS_TOP - 3), a2: px(tableW - PAD * 2), a3: hair,
      a4: RULE,
    });
  }

  /* The viewport, and the rows MAY only paint inside it. It starts at `STEPS_TOP` so a row
   * scrolled up cannot touch the column heads or the rule. Both extents floor at one surface
   * pixel: the kernel refuses a degenerate clip and the refusal takes the whole batch, so the
   * window would go blank with no error anywhere. */
  ops.push({
    op: DL_CLIP,
    a0: 0, a1: px(STEPS_TOP), a2: Math.max(1, px(tableW)),
    a3: Math.max(1, px(maxRows * ROW_H)),
  });

  const cursor = cursorByView[v.id];
  shown.forEach((row, n) => {
    const i = first + n;
    const top = DEBUGFS_METRICS.rowTopAt(i, scroll);
    if (i === cursor) {
      ops.push({
        op: DL_STROKE_RECT, a0: px(PAD), a1: px(top), a2: px(tableW - PAD * 2), a3: px(ROW_H),
        a4: OUTLINE, a5: hair,
      });
    }
    // The mark is the view's own predicate, resolved here and nowhere else.
    const marked = v.mark(row);
    for (const col of tableCols) {
      const cell = col.of(row);
      /* ...and a COLUMN may mark one cell of a row the view did not mark. Resolved per cell for the
         same reason the row's is resolved per row: `mark` is a predicate and this is the one place
         either becomes ink. The row's mark wins where both fire -- they are one colour, so there is
         nothing to lose, and an `||` keeps the two tests from needing an order. */
      const cellMarked = marked || (col.mark ? col.mark(row) : false);
      if (cell === UNKNOWN_CELL) unknown += 1;
      /* An empty cell is not drawn. The two prose views answer `""` from three of four columns on
         every description line, so skipping them is what keeps a 106-row man page costing what a
         27-row table did -- and an empty run is an op either way. */
      if (!cell) continue;
      ops.push(...encodeTextRun(cellOf(col, cell), {
        x: px(xOf(col)), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
        /* A description is drawn dimmer than the term it defines and never in the mark ink: the
           mark is about the VALUE -- an absent key, a discarded tail -- and a sentence that turned
           amber beside it would read as the prose being the finding. */
        rgba: cell === UNKNOWN_CELL ? UNKNOWN_INK
          : col.prose ? PROSE_INK : (cellMarked ? MARK_INK : INK_DIM),
        flags: DLT_MONO | (col.bold ? DLT_BOLD : 0),
      }));
    }
  });

  /* The clip is dropped before the footer, because the footer sits below the rows band and a clip
   * only ever intersects — it would be clipped away entirely. */
  ops.push({ op: DL_CLIP, flags: DLC_RESET });

  const footTop = viewH - FOOT_H;
  ops.push({
    op: DL_FILL_RECT, a0: 0, a1: px(footTop), a2: Math.max(1, px(tableW)),
    a3: Math.max(1, px(FOOT_H)), a4: BAND_PAPER,
  });
  /* Where the reader is in the list, and which halves the kernel published. `groups` is the one
   * thing on screen that says "this file carried no such half", which is what keeps an em dash
   * from reading as a defect in this program. */
  ops.push(...encodeTextRun(`rows ${list.length ? first + 1 : 0}`
    + `-${Math.min(list.length, first + maxRows)} of ${list.length}`
    + `   fsstat groups: ${account.groups.join(" ") || UNKNOWN_CELL}`
    + `   blobs ${account.blobsShown} of ${account.blobs} (limit ${account.blobsLimit})`, {
    x: px(PAD), y: px(footTop + 4), size: px(TEXT_PX - 2), rgba: INK_DIM,
  }));
  /* The address and not the DESCRIPTION — `src/bin/top.mjs`' rule. The path is derived from this
   * program's own name, so a rename cannot leave it pointing at nothing. */
  ops.push(...encodeTextRun(`keys and what each view refuses to show: ${std.docPathFor(NAME)}`, {
    x: px(PAD), y: px(footTop + 17), size: px(TEXT_PX - 2), rgba: UNKNOWN_INK,
  }));

  /* The boundaries, LAST and after the clip reset: the head band sits above the viewport the clip
     describes, and a clip only ever intersects -- drawn inside it they would be clipped away
     entirely, leaving a table that re-prices itself on an invisible grip. */
  ops.push(...seamOps(frame, box, px, seamHeld));

  account.unknownCells = unknown;
  return ops;
}
