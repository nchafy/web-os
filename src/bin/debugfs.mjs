// `debugfs`: the filesystem's own structure, in a window — mounts, inodes, blobs, superblock,
// journal.
//
// Named for ext2's interactive debugger and not for `dumpe2fs`, which was the other candidate.
// debugfs(8) is "an interactive file system debugger" used "to examine and change the state of an
// ext2 file system" (<https://man7.org/linux/man-pages/man8/debugfs.8.html>), and its command set is
// this window's five views almost exactly: `ncheck` turns inode numbers into the names that reach
// them, `show_super_stats` prints the superblock, `logdump` prints the journal, `blocks` prints
// where a file's bytes are. `dumpe2fs` prints the same superblock once and exits, so it is the
// wrong shape for a window; `findmnt` and `lsof` each answer a fraction. The command-to-view
// mapping is in the man page, where it can be read beside a citation.
//
// It changes nothing, which is the one place the name overstates. debugfs(8) can write; this is
// read-only and has no route to anything else — `/proc` is mounted `MNT_RO` and the kernel refuses
// every mutation on it with EROFS (`src/kernel/synth.mjs`). The man page says so where a reader
// meets it.
//
// A userland client of `/proc` and `statfs` with no privilege of its own: `open`/`read`/`close`
// and `lstat`, the same calls `cat`, `ls` and `stat` make. `src/bin/top.mjs` is the same claim
// about the process table, and the reason it matters is the same — a view needing a capability is
// evidence the syscall boundary leaks.
//
// **What each view shows, what it refuses to show, and why a figure can be an em dash is in
// the man page**, at `/usr/doc/debugfs.txt` (`std.docPathFor`), for `top`'s stated reason: a
// legend that can only be written in the space left over is a legend that will be wrong.
//
// What stays here is what a reader of the code needs. Three facts are load-bearing and are
// commented where they bite:
//
//   The walk is a gesture and never a timer. It costs one `lstat` per entry and one `readdir` round
//   per directory, so nothing here refreshes on a clock — `top` samples because a rate needs two
//   readings, and nothing in this window is a rate. See `WALK_MAX`.
//
//   A name count is not a link count. `FOUND` is how many names this walk saw and `LINKS` is
//   the inode's own `nlink`; when they differ a name lives outside the walked subtree, and the
//   view says that rather than claiming the inode has `FOUND` names. See `nameRows`.
//
//   An inode number is only unique within its device. `/proc`'s numbers are a hash of the path
//   (`synthIno` in `src/kernel/synth.mjs`) and the root volume's are allocated, so the index is
//   keyed by `dev:ino` and the blob join is filtered to the durable volume's device. See `inoKey`.
//
// Usage
//
//   debugfs [-c MS] [-m MAX] [PATH]
//                           PATH is the subtree the inode index is built from, `/` by default.
//                           MS is how long an idle window stays open; MAX bounds the walk.
//   debugfs --no-walk       A negative control and nothing else: the inode index is built from the
//                           walk's root entry alone, so every blob row loses the names that reach
//                           it. It is the picture a reader gets when the walk could not reach the
//                           volume, held permanently, and it is what tells a drawn name from a
//                           name this program invented.
//   debugfs --assume-names  A negative control and nothing else: `FOUND` is reported as the
//                           inode's `nlink` instead of as the number of names the walk saw. That
//                           is the figure a reader would write by reflex, and it reads as a
//                           complete answer over a subtree that holds half the links.
//
// The contract this program is written against is in src/bin/true.mjs.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, WKEY_PAGE_UP, WKEY_PAGE_DOWN,
  keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, textOpCount, NAME_MAX,
  S_IFMT, S_IFDIR, S_IFREG, S_IFLNK,
  paletteFor, SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
} from "/src/abi.mjs";

const NAME = "debugfs";

const POLL_MS = 100;
const CEILING_MS = 600000;

/** Where the volume's own state is. `src/kernel/procfs.mjs`' row, and this program holds no other
 *  route to it: the superblock and the journal live in `src/fs/`, which is pure and publishes
 *  nothing, so the kernel edge is the only place either can be read from. */
const FSSTAT_PATH = "/proc/fsstat";
/** The mount table, as the file `cat` reads. */
const MOUNTS_PATH = "/proc/mounts";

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
const WALK_MAX = 2048;

/* ── the layout, in CSS pixels ──────────────────────────────────────────────────────────────────
 * `src/bin/top.mjs`' rule, for its reason: a table is read, so its metrics belong in the reader's
 * unit, and `px` below is the one place they become surface pixels. */
const TITLE_H = 22;
const TAB_H = 20;
const COLHEAD_H = 18;
const STEPS_TOP = TITLE_H + TAB_H + COLHEAD_H;
const ROW_H = 17;
const FOOT_H = 32;
const PAD = 8;
const TEXT_PX = 12;
const TEXT_DY = 3;
/** One tab's width. Wide enough for the longest view head plus its digit. */
const TAB_W = 96;

/** The grid's designed width and the floor it is laid out at: a narrower client area clips the
 *  right of the table rather than squeezing it, because the glyphs do not shrink with the box. */
const TABLE_W = 820;
const ROWS_WANTED = 18;
const DEFAULT_H = STEPS_TOP + ROWS_WANTED * ROW_H + FOOT_H;

/* THE PALETTE, BOUND AND NOT OWNED — `PALETTE` in `src/abi.mjs`, which every program and the
 * chrome read. The local names are what keep each draw site reading as prose about its own
 * surfaces. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, INK_DIM, HEAD_INK, RULE, BAND_PAPER, CURSOR_FILL, OUTLINE, MARK_INK, UNKNOWN_INK;

/**
 * BIND THIS MODULE'S COLOUR NAMES TO `scheme`'S PALETTE. THE ONE PLACE THE MAPPING IS WRITTEN.
 *
 * `let` AND NOT `const`, WHICH IS WHAT MAKES A SCHEME A SETTING RATHER THAN A DEFAULT: these were
 * read once at module load, so a reader who switched got it on the next program they opened and on
 * nothing already on screen. `src/bin/editor.mjs`'s own `bindPalette` carries the full argument.
 * A declaration split from its assignment is not a second copy -- each role is written here once.
 */
function bindPalette(scheme, prefersDark = false) {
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
const UNKNOWN_CELL = "—";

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
function parseKeyed(text) {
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
const keyCell = (facts, key) => {
  const v = facts[key];
  return v === undefined || v === "" ? UNKNOWN_CELL : v;
};

/* ── the views, as data ─────────────────────────────────────────────────────────────────────────
 * A view is a head, a digit a reader presses, and a column list; a column is a head, an anchor, an
 * alignment and a function of a row. `src/bin/top.mjs`' shape, for its reason — the header cannot
 * drift from the cell under it, because both read one entry.
 *
 * Two anchors. `x` is a distance from the table's left edge and `fromRight` from its right edge; a
 * column declares exactly one and `colX` resolves it. The identity columns are left-anchored and
 * the figure columns right-anchored, so a window made wider grows the one gap that benefits.
 *
 * `mark` is a predicate and not a colour. A view declares which of its rows carries the finding it
 * is about, and `paint` is the only place that becomes ink. */

/** A row's cell for a column, as a string. Every `of` here answers a string already. */
const colX = (col, right) => (col.fromRight === undefined ? col.x : right - col.fromRight);

const MOUNT_COLUMNS = [
  { head: "DEV", x: 30, right: true, of: (r) => r.dev },
  { head: "TYPE", x: 44, right: false, of: (r) => r.type },
  { head: "TARGET", x: 128, right: false, of: (r) => r.path },
  { head: "MODE", x: 300, right: false, of: (r) => r.mode },
  { head: "JOURNAL", x: 356, right: false, of: (r) => r.journal },
  { head: "BSIZE", fromRight: 250, right: true, of: (r) => r.bsize },
  { head: "NAMEMAX", fromRight: 180, right: true, of: (r) => r.namemax },
  { head: "BLOCKS", fromRight: 90, right: true, of: (r) => r.blocks },
  { head: "FILES", fromRight: 0, right: true, of: (r) => r.files },
];

const NAME_COLUMNS = [
  { head: "DEV", x: 30, right: true, of: (r) => r.dev },
  { head: "INO", x: 110, right: true, of: (r) => r.ino },
  { head: "T", x: 126, right: false, of: (r) => r.t },
  { head: "LINKS", x: 176, right: true, of: (r) => r.links },
  { head: "FOUND", x: 232, right: true, of: (r) => r.found },
  { head: "SIZE", x: 310, right: true, of: (r) => r.size },
  { head: "NAMES", x: 322, right: false, of: (r) => r.names },
];

const BLOB_COLUMNS = [
  { head: "INO", x: 60, right: true, of: (r) => r.ino },
  { head: "GEN", x: 104, right: true, of: (r) => r.gen },
  { head: "BLOB", x: 116, right: false, of: (r) => r.blob },
  { head: "SIZE", x: 270, right: true, of: (r) => r.size },
  { head: "NAMES", x: 282, right: false, of: (r) => r.names },
];

/** The two key/value views share one shape: a fact, its value, and which tense it is in. */
const FACT_COLUMNS = [
  { head: "FACT", x: 8, right: false, of: (r) => r.fact },
  { head: "VALUE", x: 300, right: false, of: (r) => r.value },
  { head: "WHEN", x: 500, right: false, of: (r) => r.when },
];

/**
 * The superblock view's rows, as data: a `/proc/fsstat` key, the words that name it, and its tense.
 *
 * `inodes` and `bootinodes` are both here, adjacent, and that is the whole point of the view. They
 * are two independent records of one fact — the live tree's count and the count the superblock
 * carries — and `fsck` compares exactly this pair to find a torn commit (`src/fs/fsck.mjs`). A view
 * that showed one of them would have nothing to say about the other.
 */
const SUPER_ROWS = Object.freeze([
  { key: "volume", fact: "the volume this is about", when: NOW },
  { key: "mode", fact: "mount mode", when: NOW },
  { key: "readonly", fact: "read-only", when: NOW },
  { key: "bootmountable", fact: "fsck's verdict", when: AT_MOUNT },
  { key: "bootlock", fact: "the boot lock was taken", when: AT_MOUNT },
  { key: "bootproblems", fact: "problems fsck reported", when: AT_MOUNT },
  { key: "bootproblemkinds", fact: "...and what they were about", when: AT_MOUNT },
  { key: "notes", fact: "refusals the volume has reported", when: NOW },
  { key: "generation", fact: "superblock generation", when: NOW },
  { key: "bootgeneration", fact: "superblock generation", when: AT_MOUNT },
  { key: "slot", fact: "superblock slot in use", when: NOW },
  { key: "bootslots", fact: "superblock slots on the volume", when: AT_MOUNT },
  { key: "bootslotsvalid", fact: "...of which valid", when: AT_MOUNT },
  { key: "bootslotsdamaged", fact: "...of which damaged", when: AT_MOUNT },
  { key: "bootslotsabsent", fact: "...of which never written", when: AT_MOUNT },
  { key: "bootslotsunreadable", fact: "...of which unreadable", when: AT_MOUNT },
  { key: "bootmajor", fact: "format major", when: AT_MOUNT },
  { key: "bootminor", fact: "format minor", when: AT_MOUNT },
  { key: "inodes", fact: "inodes", when: NOW },
  { key: "bootinodes", fact: "inodes the superblock counts", when: AT_MOUNT },
  { key: "dirs", fact: "...directories", when: NOW },
  { key: "files", fact: "...files", when: NOW },
  { key: "links", fact: "...symlinks", when: NOW },
  { key: "bytes", fact: "bytes the metadata publishes", when: NOW },
  { key: "nextino", fact: "next inode number", when: NOW },
  { key: "bootnextino", fact: "next inode the superblock names", when: AT_MOUNT },
  { key: "blobs", fact: "committed blobs", when: NOW },
]);

/**
 * The JOURNAL view's rows, as data.
 *
 * `records` is the answer to "what would a crash replay", and `dirty` is the answer to "would it
 * still be there". The kernel subtracts the two sequences itself (`/proc/fsstat`), so nothing here
 * does arithmetic over a pair of 64-bit counters.
 */
const JOURNAL_ROWS = Object.freeze([
  { key: "journalfirstseq", fact: "first record the journal holds", when: NOW },
  { key: "seq", fact: "next record sequence", when: NOW },
  { key: "records", fact: "records a crash would replay", when: NOW },
  { key: "dirty", fact: "records appended and not yet flushed", when: NOW },
  { key: "appends", fact: "records appended this session", when: NOW },
  { key: "flushes", fact: "journal flushes this session", when: NOW },
  { key: "burns", fact: "sequences burned by a failed append", when: NOW },
  { key: "snapshots", fact: "snapshots written this session", when: NOW },
  { key: "blobwrites", fact: "blob writes this session", when: NOW },
  { key: "blobflushes", fact: "blob flushes this session", when: NOW },
  { key: "casrefusals", fact: "commits whose base had moved", when: NOW },
  { key: "bootjournalbytes", fact: "journal bytes on disk", when: AT_MOUNT },
  { key: "bootrecords", fact: "records replay accepted", when: AT_MOUNT },
  { key: "bootapplied", fact: "...of which applied to the tree", when: AT_MOUNT },
  { key: "bootstopped", fact: "why replay stopped", when: AT_MOUNT },
  { key: "bootstoppedat", fact: "...at which byte", when: AT_MOUNT },
  { key: "bootdiscarded", fact: "tail bytes DISCARDED, not applied", when: AT_MOUNT },
  { key: "bootconsumed", fact: "bytes replay consumed", when: AT_MOUNT },
]);

const VIEWS = Object.freeze([
  Object.freeze({
    id: "mounts", head: "MOUNTS", digit: "1", columns: MOUNT_COLUMNS,
    // A mount that is read-only. On this system `/proc`, `/dev`, `/usr`, `/etc` and `/bench` all
    // are by construction, so the mark is only a finding on the durable volume — which is exactly
    // the row a reader needs to notice, because constraint 28 makes a failed validation mount
    // read-only rather than reseed.
    mark: (r) => r.mode === "ro" && r.journal === "yes",
  }),
  Object.freeze({
    id: "names", head: "NAMES", digit: "2", columns: NAME_COLUMNS,
    // One inode reached by more than one name: the hard link, which is the thing this view exists
    // to make visible.
    mark: (r) => r.foundCount > 1,
  }),
  Object.freeze({
    id: "blobs", head: "BLOBS", digit: "3", columns: BLOB_COLUMNS,
    // A generation past the first. The blob is named `ino.gen`, so a row with `gen` above 1 is a
    // file that has been rewritten — copy-on-write, visible as a number.
    mark: (r) => r.genCount > 1,
  }),
  Object.freeze({
    id: "super", head: "SUPER", digit: "4", columns: FACT_COLUMNS,
    mark: (r) => r.value === UNKNOWN_CELL,
  }),
  Object.freeze({
    id: "journal", head: "JOURNAL", digit: "5", columns: FACT_COLUMNS,
    // Replay stopped somewhere other than the end of the journal, which is a discarded tail.
    mark: (r) => r.key === "bootstopped" && r.value !== JOURNAL_RAN_CLEAN
      && r.value !== UNKNOWN_CELL,
  }),
]);

/** The digit to view map, derived from `VIEWS` so a view cannot be addressable by a key no tab
 *  draws, or drawn with a key nothing answers. */
const VIEW_BY_DIGIT = Object.freeze(Object.fromEntries(VIEWS.map((v) => [v.digit, v])));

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
const CHROME_OPS = 64;
const ROWS_CAP = Math.floor((DL_MAX_OPS - CHROME_OPS) / OPS_PER_ROW) - 1;

/** How many rows a client box of `hCss` CSS px fits. The inverse of `DEFAULT_H`. */
const maxRowsFor = (hCss) =>
  Math.max(1, Math.min(ROWS_CAP, Math.floor((hCss - STEPS_TOP - FOOT_H) / ROW_H)));

/** The furthest the table MAY scroll, in CSS px: the rows that do not fit, and not one pixel more.
 *  One arithmetic with two callers — the live clamp and `DEBUGFS_METRICS.maxScroll` for a driver
 *  outside the process — because a clamp a driver computes differently aims past the end. */
const maxScrollFor = (n, rowsFit) => Math.max(0, (n - rowsFit) * ROW_H);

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
  ROW_H, TITLE_H, TAB_H, TAB_W, COLHEAD_H, STEPS_TOP, FOOT_H, PAD, TABLE_W,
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
  tabLeft: (i) => PAD + i * TAB_W,
  tabMid: (i) => ({ x: PAD + i * TAB_W + TAB_W / 2, y: TITLE_H + TAB_H / 2 }),
  tabAt: (xCss, yCss) => {
    if (yCss < TITLE_H || yCss >= TITLE_H + TAB_H) return -1;
    const i = Math.floor((xCss - PAD) / TAB_W);
    return i >= 0 && i < VIEWS.length ? i : -1;
  },
  /* The mark and the kernel's own clean-replay word, here because a clause MUST NOT spell either.
     A driver that wrote `'—'` would pass against a program that had quietly changed its mark, and
     one that wrote `'-'` for a clean journal would be asserting its own belief about what the
     kernel publishes rather than what this program was told. */
  UNKNOWN_CELL, JOURNAL_RAN_CLEAN, NOW, AT_MOUNT,
  colX,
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
function walk(env, root, max) {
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
function indexByInode(entries) {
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
 * The NAMES view's rows, out of the index.
 *
 * `LINKS` is the inode's and `FOUND` is this walk's, and the pair is the honest answer. `nlink` is
 * how many names the filesystem says reach the inode; `found` is how many this subtree held. When
 * they differ a name lives outside the walk — which is a fact about the walk, not about the inode —
 * and the row says so with a `<` rather than claiming the inode has `found` names.
 *
 * `assumeNames` is the negative control and nothing else: it reports `nlink` in the `FOUND`
 * column, which is the figure a reader writes by reflex. Over a subtree holding one of two links
 * it reads as a complete answer, and no clause about the NAMES column being drawn can see it.
 */
function nameRows(index, { assumeNames = false } = {}) {
  const rows = [];
  for (const inode of index.values()) {
    const found = inode.names.length;
    const names = inode.names.map((n) => (n.t === "l" && n.target
      ? `${n.path} -> ${n.target}` : n.path)).join("  ");
    rows.push({
      key: inode.key,
      dev: inode.dev,
      ino: inode.ino,
      t: inode.t,
      links: String(inode.nlink),
      // The `<` is the claim and not decoration: it says this figure is a lower bound on the names
      // that reach the inode, which is the only thing a bounded walk can honestly report.
      found: assumeNames ? String(inode.nlink)
        : (found < inode.nlink ? `<${found}` : String(found)),
      foundCount: found,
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
function parseMounts(text) {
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
 * `JOURNAL` is derived from the kernel's own answer and not from the TYPE string. `/proc/fsstat`
 * publishes `volume` — the path of the mount it is about, which `MountTable` guarantees is the one
 * durable filesystem — so the join is on that field. A `type === "opfs"` test here would be a
 * second copy of `MountTable`'s own `durable` rule living in a program.
 *
 * A refused `statfs` leaves its four figures as the unknown mark and records the errno. A generated
 * filesystem answering `blocks: 0` is a different claim — it has no blocks and says so, which is
 * what stops `df` lying about it (`src/kernel/synth.mjs`) — so a measured zero prints `0`.
 */
function mountRows(env, mounts, volume) {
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
function blobRows(table, index, volumeDev) {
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
function parseBlobTable(text) {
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

/** The two fact views' rows: a declared table read against the published keys. */
function factRows(spec, facts) {
  return spec.map((row) => ({ key: row.key, fact: row.fact, when: row.when,
    value: keyCell(facts, row.key) }));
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
  walk, indexByInode, nameRows, blobRows, mountRows, factRows,
  parseKeyed, parseMounts, parseBlobTable, keyCell,
  SUPER_ROWS, JOURNAL_ROWS, VIEWS,
  inoKey, typeLetter, joinPath,
  UNKNOWN_CELL, JOURNAL_RAN_CLEAN, WALK_MAX,
});

export function run(env) {
  const std = env.std;
  /* The two controls come off argv before `getopt`, which knows single letters only — a long option
   * reaching it is refused as an unknown `-`. `src/bin/top.mjs` strips its two the same way. */
  let noWalk = false;
  let assumeNames = false;
  const rest = [];
  let endOfOptions = false;
  for (const arg of (env.argv || []).slice(1).map(String)) {
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--no-walk") { noWalk = true; continue; }
      if (arg === "--assume-names") { assumeNames = true; continue; }
    }
    rest.push(arg);
  }
  const { flags, operands, bad, why } = std.getopt(rest, "c:m:");
  if (bad) {
    return {
      exit: std.complain(env, NAME, null,
        `${why === "missing-argument" ? "option needs an argument" : "unknown option"} ${bad}`,
        std.EXIT_USAGE),
    };
  }
  let ceiling = CEILING_MS;
  if (flags.c !== undefined) {
    const ms = std.wholeNumber(flags.c);
    if (ms === null || ms === 0) {
      return { exit: std.complain(env, NAME, null, `bad ceiling: ${flags.c}`, std.EXIT_USAGE) };
    }
    ceiling = ms;
  }
  let walkMax = WALK_MAX;
  if (flags.m !== undefined) {
    const n = std.wholeNumber(flags.m);
    if (n === null || n === 0) {
      return { exit: std.complain(env, NAME, null, `bad walk bound: ${flags.m}`, std.EXIT_USAGE) };
    }
    walkMax = n;
  }
  if (operands.length > 1) {
    return {
      exit: std.complain(env, NAME, null, "takes at most one path", std.EXIT_USAGE),
    };
  }
  const root = operands.length ? operands[0] : "/";

  const account = {
    program: NAME, win: 0, fd: 0, why: "",
    // Which world this run is in, so a control that forgot to pass its flag cannot read as a pass.
    noWalk, assumeNames,
    root, walkMax,
    view: VIEWS[0].id, views: VIEWS.map((v) => v.id), viewSwitches: 0,
    reads: 0, refreshes: 0,
    // The walk, as figures. `truncated` is whether the bound bit; `walkRefusals` is how many
    // entries refused a call and were recorded rather than dropped silently.
    walked: 0, walkDirs: 0, truncated: false, walkRefusals: 0,
    // The structure the walk found. `multiNamed` is the count of inodes this walk reached by more
    // than one name, which is the hard-link reading; `devices` is how many filesystems it crossed.
    inodes: 0, multiNamed: 0, symlinks: 0, devices: 0, underLinked: 0,
    // The volume. `groups` is `/proc/fsstat`'s own census of which halves it published, so
    // "the kernel had no reading" is distinguishable from "this program failed to parse".
    groups: [], volume: "", volumeDev: "", fsstatKeys: 0,
    mounts: 0, statfsRefused: 0,
    blobs: UNKNOWN_CELL, blobsShown: 0, blobsLimit: UNKNOWN_CELL, blobsNamed: 0,
    // How many cells this window refused to invent, over the last paint. A figure and not a claim:
    // a build that printed `0` or an empty string where it has no reading drives this to zero with
    // every other count unchanged.
    unknownCells: 0,
    rows: 0, cursorRow: -1, scrollCss: 0, firstRow: 0, maxRows: ROWS_WANTED,
    wheels: 0, wheelsCoalesced: 0, wheelPages: 0, clampTop: 0, clampEnd: 0, scrolledPx: 0,
    presses: 0, tabPresses: 0,
    resurfaces: 0, refusedSurface: 0, clientW: 0, clientH: 0, dpr: 1,
  };

  /* ── the state a read produces ────────────────────────────────────────────────────────────────
     Five row lists and the facts behind them, all replaced together by `reread` — so no view can
     be drawn from one read's index and another read's table. */
  let facts = Object.create(null);
  let rowsByView = Object.create(null);
  let viewAt = 0;

  /**
   * One read, and it is the only writer of the state above.
   *
   * The order is load-bearing in one place: `/proc/fsstat` is read before the walk, because its
   * `volume` field is what the blob join and the MOUNTS view's `JOURNAL` column are filtered by,
   * and a walk whose device filter came from a later read could be filtered by a volume that was
   * not mounted when the walk ran.
   */
  const reread = () => {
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
    account.underLinked = [...index.values()].filter((i) => i.names.length < i.nlink).length;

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
  };

  reread();

  const made = env.win.create({
    title: `${NAME} ${root}`, w: TABLE_W + 20, h: DEFAULT_H + 40,
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  /* The first surface is asked for at scale 1 and it has to be: `win_surface` takes device pixels
   * and the only route to the ratio is a `WEV_CLIENT` this window has not had yet, so the opening
   * store is a CSS-px box read as device px. `S` stays 1 until the first client event, which makes
   * the opening display list self-consistent rather than merely small. */
  const surf = env.win.surface(made.fd, TABLE_W, DEFAULT_H);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  /* The live layout. `relayout` is the only writer, and it is called with what `std.resurface`
     returns — so these follow the client box and nothing else does arithmetic on it. */
  let tableW = TABLE_W;
  let viewH = DEFAULT_H;
  /** Surface px per CSS px. One factor, and it is the dpr only because `std.resurface` asks for
   *  exactly the client box in device px. */
  let S = 1;
  let maxRows = ROWS_WANTED;
  /** How far the table is scrolled, in CSS px, and it may be fractional: a notch is surface px
   *  divided by `S`, so at dpr 2 an odd delta is half a CSS pixel. Keeping the remainder is what
   *  makes a slow trackpad gesture move the list at all. `setScroll` is the only writer. */
  let scroll = 0;
  /** The cursor, per view, so switching away and back puts a reader where they were. An index and
   *  not a row identity: unlike `top`'s table these rows do not come and go under the reader —
   *  nothing here refreshes on a timer, so the list a cursor indexes is the list it was set on. */
  const cursorByView = Object.create(null);
  for (const v of VIEWS) cursorByView[v.id] = 0;

  const view = () => VIEWS[viewAt];
  const rows = () => rowsByView[view().id] || [];

  /** CSS px to surface px. The one place the factor is applied: a per-constant scaling is how two
   *  of them come to disagree. */
  const px = (v) => Math.round(v * S);

  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor(rows().length, maxRows));

  /** The one writer of `scroll`, so the account cannot disagree with the pixels. It takes an
   *  already-clamped offset — the clamp is separate because its two ends are counted. */
  const setScroll = (v) => {
    scroll = v;
    account.scrollCss = scroll;
    account.firstRow = DEBUGFS_METRICS.firstRowAt(scroll);
  };

  const publish = () => {
    account.view = view().id;
    account.rows = rows().length;
    account.cursorRow = rows().length ? cursorByView[view().id] : -1;
  };

  const relayout = (wCss, hCss, dpr) => {
    tableW = Math.max(wCss, TABLE_W);
    viewH = hCss;
    S = dpr;
    maxRows = DEBUGFS_METRICS.maxRows(hCss);
    account.maxRows = maxRows;
    // A taller box shortens the scroll range, so an offset that was legal is now past the end and
    // the table would be drawn against empty space below its last row.
    setScroll(clamp(scroll));
  };

  /** The inverse of `rowTopAt`, in CSS px, and the bounds are the viewport band and not the table:
   *  a press on the tabs, on the column heads or below the last drawn row must find nothing. */
  const rowAt = (y) => {
    if (y < STEPS_TOP || y >= STEPS_TOP + maxRows * ROW_H) return -1;
    const i = DEBUGFS_METRICS.rowAt(y, scroll);
    return i >= 0 && i < rows().length ? i : -1;
  };

  /** Scroll the least that puts row `i` wholly inside the viewport. */
  const ensureVisible = (i) => {
    const top = i * ROW_H;
    if (top < scroll) setScroll(clamp(top));
    else if (top + ROW_H > scroll + maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - maxRows * ROW_H));
    }
  };

  const moveCursor = (delta) => {
    const list = rows();
    if (!list.length) return false;
    const at = cursorByView[view().id];
    const to = Math.max(0, Math.min(list.length - 1, at + delta));
    if (to === at) return false;
    cursorByView[view().id] = to;
    ensureVisible(to);
    publish();
    return true;
  };

  const selectView = (i) => {
    if (i === viewAt || i < 0 || i >= VIEWS.length) return false;
    viewAt = i;
    account.viewSwitches += 1;
    // The offset is re-clamped against the new list, which is shorter in four of the five cases.
    // Left alone, switching from a 400-row index to an 18-row journal draws a viewport of nothing.
    setScroll(clamp(scroll));
    ensureVisible(cursorByView[view().id]);
    publish();
    return true;
  };

  const paint = () => {
    const v = view();
    const list = rows();
    const first = DEBUGFS_METRICS.firstRowAt(scroll);
    const shown = list.slice(first, first + maxRows + 1);
    const right = tableW - PAD;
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
    VIEWS.forEach((row, i) => {
      const x = DEBUGFS_METRICS.tabLeft(i);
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

    for (const col of v.columns) {
      ops.push(...encodeTextRun(col.head, {
        x: px(colX(col, right)), y: px(STEPS_TOP - 15), size: px(TEXT_PX - 1), rgba: HEAD_INK,
        flags: DLT_BOLD | DLT_MONO | (col.right ? DLT_RIGHT : 0),
      }));
    }
    ops.push({
      op: DL_FILL_RECT, a0: px(PAD), a1: px(STEPS_TOP - 3), a2: px(tableW - PAD * 2), a3: hair,
      a4: RULE,
    });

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
      for (const col of v.columns) {
        const cell = col.of(row);
        if (cell === UNKNOWN_CELL) unknown += 1;
        ops.push(...encodeTextRun(cell, {
          x: px(colX(col, right)), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
          rgba: cell === UNKNOWN_CELL ? UNKNOWN_INK : (marked ? MARK_INK : INK_DIM),
          flags: DLT_MONO | (col.right ? DLT_RIGHT : 0),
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

    account.unknownCells = unknown;
    return env.win.draw(made.fd, ops);
  };

  const refresh = () => {
    reread();
    account.refreshes += 1;
    // Every cursor is re-clamped, not just the live view's: a read that shortened a list a reader
    // is not looking at would leave that view's cursor past its end, and the defect would only
    // appear when they switched to it.
    for (const v of VIEWS) {
      const n = (rowsByView[v.id] || []).length;
      cursorByView[v.id] = Math.max(0, Math.min(cursorByView[v.id], n - 1));
    }
    publish();
    setScroll(clamp(scroll));
    paint();
  };

  publish();
  paint();
  std.say(env, `${NAME}: win ${made.win}, ${account.inodes} inode(s) under ${root}, `
    + `${account.multiNamed} reached by more than one name\n`);
  std.say(env, `keys and what each view refuses to show: ${std.docPathFor(NAME)}\n`);

  let lastWake = performance.now();
  let whyStop = "";

  /* ---- THE COLOUR SCHEME THIS PROCESS DRAWS IN ------------------------------------------------
   *
   * THE PATH IS RESOLVED ONCE AND THE VALUE IS RE-READ. `sessionDir` is a `stat`, so resolving it
   * per signal would charge a syscall for an answer that cannot change inside one process; the FILE
   * is what changes. `src/bin/editor.mjs` carries the full argument for all of this.
   *
   * `prefersDark` IS FALSE AND THAT IS STATED RATHER THAN DEFAULTED: `auto` means "follow the
   * browser" and `matchMedia` does not exist in a process realm, so a process resolves it to light
   * and the page's own chrome resolves it properly.
   */
  const schemePath = env.std.schemePathFor(env.std.sessionDir(env).dir);
  let scheme = SCHEME_DEFAULT;

  /** Re-read the setting and rebind. Answers whether the scheme actually CHANGED. */
  const applyScheme = () => {
    const got = env.std.readScheme(env, schemePath);
    if (got.scheme === scheme) return false;
    scheme = got.scheme;
    bindPalette(scheme, false);
    return true;
  };

  /* ARMED BEFORE THE FIRST READ, so a switch thrown between the two is not lost: `SIGUSR1` is
   * absent from `FATAL_DEFAULT`, so a process still on `SIG_DFL` DISCARDS it at the next syscall
   * entry and would stay on the old scheme until something else woke it. */
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();

  for (;;) {
    if (performance.now() - lastWake > ceiling) {
      whyStop = `idle for ${ceiling} ms`;
      break;
    }
    /* No refresh timer, and that is a decision. A walk is one `lstat` per entry, so a timer here
     * would spend thousands of syscalls a second on a window nobody is looking at — and nothing on
     * screen is a rate, so there is no figure that needs two readings. `r` is the gesture. */
    const got = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof got === "number") {
      if (got === -EINTR) {
        // A SIGNAL MEANS THE SETTING MAY HAVE MOVED. `applyScheme` answers whether it
        // DID, so an unrelated signal costs a file read and not a repaint.
        if (applyScheme()) paint();
        continue;
      }
      if (got < 0) { whyStop = `poll: ${std.errnoName(got)}`; break; }
      continue;
    }
    const rev = got.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) { whyStop = "the window went away"; break; }
    if (!(rev & POLLIN)) continue;
    const evs = env.win.read(made.fd);
    if (evs === -EHOSTGONE) { whyStop = "the window was destroyed"; break; }
    if (typeof evs === "number") {
      if (evs < 0 && evs !== -EINTR) { whyStop = `read(win): ${std.errnoName(evs)}`; break; }
      continue;
    }
    /* One re-surface per drained batch: `win_surface` destroys and rebuilds the canvas page-side,
     * so re-surfacing per event pays a rebuild for every intermediate size of a drag. */
    const client = std.lastClientEvent(evs);
    for (const ev of evs) {
      lastWake = performance.now();
      if (ev.type === WEV_KEY) {
        /* A keysym first, because a keysym and a key's bytes are disjoint and exhaustive
         * (`keysymOf` in src/abi.mjs), so the byte reader below never sees an arrow. */
        const sym = keysymOf(ev);
        if (sym) {
          const page = Math.max(1, maxRows - 1);
          if (sym === WKEY_DOWN) { if (moveCursor(1)) paint(); }
          else if (sym === WKEY_UP) { if (moveCursor(-1)) paint(); }
          else if (sym === WKEY_PAGE_DOWN) { if (moveCursor(page)) paint(); }
          else if (sym === WKEY_PAGE_UP) { if (moveCursor(-page)) paint(); }
          else if (sym === WKEY_HOME) { if (moveCursor(-rows().length)) paint(); }
          else if (sym === WKEY_END) { if (moveCursor(rows().length)) paint(); }
          continue;
        }
        const text = new TextDecoder().decode(keyBytesOf(ev));
        if (text === "q") { whyStop = "the reader asked to quit"; break; }
        if (VIEW_BY_DIGIT[text]) {
          if (selectView(VIEWS.indexOf(VIEW_BY_DIGIT[text]))) paint();
        } else if (text === "r") refresh();
        // `n`/`p` are the tabs' twins and not a second rule: both go through `selectView`. They
        // exist because a shifted digit is a different character, so there is no Shift+`1`.
        else if (text === "n") { if (selectView((viewAt + 1) % VIEWS.length)) paint(); }
        else if (text === "p") {
          if (selectView((viewAt + VIEWS.length - 1) % VIEWS.length)) paint();
        } else if (text === "j") { if (moveCursor(1)) paint(); }
        else if (text === "u") { if (moveCursor(-1)) paint(); }
      } else if (ev.type === WEV_WHEEL) {
        /* The wheel, in the record's own unit. `wheelAt` restores the sign — a scroll up is a
         * negative `dy` and an unsigned read turns it into four billion (constraint 225) — and the
         * deltas are surface px for a surfaced window, so `/ S` is the border `px` guards in the
         * other direction. A `WWHEEL_PAGE` delta is in pages and must not be divided. A
         * coalesced record is a sum and is added whole, which is what makes a fast gesture
         * follow the hand. */
        const w = wheelAt(ev);
        const paged = (ev.mods & WWHEEL_PAGE) !== 0;
        account.wheels += 1;
        if (ev.mods & WWHEEL_COALESCED) account.wheelsCoalesced += 1;
        if (paged) account.wheelPages += 1;
        const by = paged ? w.dy * maxRows * ROW_H : w.dy / S;
        if (!by) continue;
        const want = scroll + by;
        const next = clamp(want);
        // The two ends are counted separately, because they are two clauses: a run that only ever
        // reached the end has not shown that the top clamps, and vice versa.
        if (next !== want) {
          if (want < 0) account.clampTop += 1;
          else account.clampEnd += 1;
        }
        if (next === scroll) continue;
        account.scrolledPx += Math.abs(next - scroll);
        setScroll(next);
        paint();
      } else if (ev.type === WEV_POINTER) {
        /* The pointer left, and it is the one record with no position: `a`/`b` are whatever the
         * page reported for a point outside the surface, so this branch MUST NOT hit-test
         * (`WPTR_LEAVE` in src/abi.mjs). Tested before the press, because `mods` is exactly that
         * bit and matches neither of the other shapes. */
        if (ev.mods & WPTR_LEAVE) continue;
        if (!(ev.mods & WPTR_DOWN)) continue;
        /* CSS pixels, and `rowAt` and `tabAt` have no other unit. A `WEV_POINTER` carries surface
         * pixels (constraint 223) and this program's rows are CSS px, so an undivided y aims at the
         * wrong row by a margin that grows down the table. `std.cssPointAt` is the one converter
         * and it restores the sign too, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        const tab = DEBUGFS_METRICS.tabAt(at.x, at.y);
        if (tab >= 0) {
          account.tabPresses += 1;
          if (selectView(tab)) paint();
          continue;
        }
        const hit = rowAt(at.y);
        if (hit < 0) continue;
        account.presses += 1;
        cursorByView[view().id] = hit;
        publish();
        paint();
      } else if (ev.type === WEV_CLIENT) {
        if (ev !== client) continue;
        const gotSurface = std.resurface(env, made.fd, ev);
        if (!gotSurface.ok) {
          /* A refused surface does not close the window. `-ENOMEM` is the surface budget and
           * `-EINVAL` the ceiling, and both leave the previous surface in place — so the layout and
           * `S` are still correct for the canvas that is still there. Said once and then counted:
           * during a drag the page reports per animation frame. */
          if (account.refusedSurface === 0) {
            std.say(env, `${NAME}: win_surface ${std.errnoName(gotSurface.errno)} at `
              + `${gotSurface.w}x${gotSurface.h} device px — keeping the surface it has\n`);
          }
          account.refusedSurface += 1;
          continue;
        }
        account.resurfaces += 1;
        account.clientW = gotSurface.w;
        account.clientH = gotSurface.h;
        account.dpr = gotSurface.dpr;
        relayout(gotSurface.wCss, gotSurface.hCss, gotSurface.dpr);
        paint();
      } else if (ev.type === WEV_CLOSE) {
        whyStop = "the window asked to close";
      } else if (ev.type === WEV_DESTROYED) {
        whyStop = "the window was destroyed";
      } else if (ev.type === WEV_RESIZE) {
        /* Discarded. `WEV_RESIZE` carries cells and this program renders no cell grid;
         * `WEV_CLIENT` is the signal that the frame moved, in the unit a surface is measured in. */
        continue;
      } else if (ev.type === WEV_FOCUS) {
        paint();
      }
    }
    if (whyStop) break;
  }

  env.win.destroy(made.fd);
  return { exit: 0, ...account, why: whyStop || "done" };
}
