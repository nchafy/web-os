// `/usr`: a read-only filesystem whose bytes come from a provider. THE MOUNT IS ATOMIC — every
// object is read by range at boot and only then is the filesystem built, so a provider at a 404
// fails the mount loudly instead of serving an empty `/usr` (MILESTONES.md M3, control 2). So
// `/usr` costs its whole size in memory, which is not a design for a large read-only volume.
//
// AND ON AN EPHEMERAL BUILD IT IS WRITABLE, because the bytes are already resident: `ProviderTree`
// below is the one record behind `lookup`, `list` and every mutation, and nothing it holds is
// journalled or flushed, so a reader can break the system and get a pristine one back by reloading
// (397). `writable` is `mountProvider`'s option and `cfg.ephemeral` its only caller.

import { SynthFS, relParts } from "./synth.mjs";
import { DIR, FILE, FsError } from "../fs/vfs.mjs";
import {
  probeProvider, readRange, fetchBuildManifest, BUILD, MANIFEST_UNASKED, PROBE, PROVIDERS,
  READ_CEILING,
} from "./providers.mjs";
import { buildKeyFor, EIO, NAME_MAX } from "../abi.mjs";
import { SKEL_CONTENT } from "../skel/content.mjs";

/**
 * The mode a row gets when it does not name one: read and EXECUTE, no write.
 *
 * THE X BIT IS WHAT MAKES `/usr/bin` RUNNABLE. `SYS_spawn` asks for execute permission
 * (`src/kernel/exec.mjs`), so a row without it cannot be run — which is exactly right for a data
 * file and exactly wrong for a program. A 0o555 PNG or text file is spawnable, and spawning one
 * evaluates its bytes as a module.
 */
const DEFAULT_MODE = 0o555;

/** A data file: readable, NOT executable. `spawn` on one is -EACCES, which is the refusal
 *  `USR_ENTRIES` promises for a file that is not a program. */
export const DATA_MODE = 0o444;

/**
 * The committed `/usr` layout: a name in the mount, and the provider path it comes from. A new
 * file is a row here and nothing below.
 *
 * A NEW SUBJECT IS A TOP-LEVEL DIRECTORY AND NEVER A ROW UNDER `share/`, and the reason is
 * measured: a row added under `/usr/share` SHIFTS that directory's listing, `www/m10.html` drags a
 * file out of it BY NAME and `www/m23.html` reads a thumbnail's pixels out of it BY CELL INDEX
 * (docs/DECISIONS.md D44). Directories sort first, so one new directory moves every
 * file below it. `doc/` and `icons/` are the two departures from FHS this buys; `src/libos/std.mjs`'s
 * `DOC_DIR` and `ICON_ART_DIR` carry each one where a reader meets it.
 */
export const USR_ENTRIES = Object.freeze([
  Object.freeze({ name: "lib/syscall.mjs", path: "src/libos/syscall.mjs" }),
  Object.freeze({ name: "lib/process.mjs", path: "src/libos/process.mjs" }),
  Object.freeze({ name: "include/abi.mjs", path: "src/abi.mjs" }),
  // THE MOUNT NAME HAS NO EXTENSION and the provider path does: `ls` must not require knowing the
  // implementation language. Mode comes from the mount: 0o555 for a PROGRAM and 0o444 for a DATA
  // FILE, which is what makes `SYS_spawn`'s execute check (src/kernel/exec.mjs) pass here and fail
  // on the `share/` rows below.
  Object.freeze({ name: "bin/sh", path: "src/bin/sh.mjs" }),
  Object.freeze({ name: "bin/ls", path: "src/bin/ls.mjs" }),
  Object.freeze({ name: "bin/cat", path: "src/bin/cat.mjs" }),
  Object.freeze({ name: "bin/echo", path: "src/bin/echo.mjs" }),
  Object.freeze({ name: "bin/wc", path: "src/bin/wc.mjs" }),
  Object.freeze({ name: "bin/head", path: "src/bin/head.mjs" }),
  Object.freeze({ name: "bin/grep", path: "src/bin/grep.mjs" }),
  Object.freeze({ name: "bin/sleep", path: "src/bin/sleep.mjs" }),
  Object.freeze({ name: "bin/kill", path: "src/bin/kill.mjs" }),
  Object.freeze({ name: "bin/ps", path: "src/bin/ps.mjs" }),
  Object.freeze({ name: "bin/true", path: "src/bin/true.mjs" }),
  Object.freeze({ name: "bin/mkdir", path: "src/bin/mkdir.mjs" }),
  Object.freeze({ name: "bin/rmdir", path: "src/bin/rmdir.mjs" }),
  Object.freeze({ name: "bin/rm", path: "src/bin/rm.mjs" }),
  Object.freeze({ name: "bin/cp", path: "src/bin/cp.mjs" }),
  Object.freeze({ name: "bin/mv", path: "src/bin/mv.mjs" }),
  /* A second name for an inode. `SYS_link` has been in the ABI since M2 and no program called it,
   * so every inode in a session tree had exactly one name and the separation of name from inode was
   * unreachable from a prompt. `bin/debugfs`' NAMES view is the table that shows the pair. */
  Object.freeze({ name: "bin/ln", path: "src/bin/ln.mjs" }),
  Object.freeze({ name: "bin/touch", path: "src/bin/touch.mjs" }),
  Object.freeze({ name: "bin/dpkg", path: "src/bin/dpkg.mjs" }),
  Object.freeze({ name: "bin/pwd", path: "src/bin/pwd.mjs" }),
  /* The credential a path call is authorised against, by name. Beside `pwd` because it is the same
   * shape: a field `src/kernel/procfs.mjs` already publishes, read by a program with no privilege
   * for it — `uid:` in `/proc/<pid>/status` is readable by anything that can read `/proc`, and
   * `bin/ps` reads the same row. */
  Object.freeze({ name: "bin/whoami", path: "src/bin/whoami.mjs" }),
  Object.freeze({ name: "bin/stat", path: "src/bin/stat.mjs" }),
  Object.freeze({ name: "bin/df", path: "src/bin/df.mjs" }),
  Object.freeze({ name: "bin/tail", path: "src/bin/tail.mjs" }),
  Object.freeze({ name: "bin/sort", path: "src/bin/sort.mjs" }),
  Object.freeze({ name: "bin/uniq", path: "src/bin/uniq.mjs" }),
  Object.freeze({ name: "bin/top", path: "src/bin/top.mjs" }),
  /* THE SYSCALL STREAM, THE STRUCTURE EACH CALL TOUCHED, AND THE PRINCIPLE IT IS AN INSTANCE OF.
   * A userland client of `/dev/trace` and `/proc` with no privilege — the same files `cat` reads —
   * and that is the point of it being a program rather than a page: `docs/LEARNING-MODE.md` §1
   * claims these views PROVE the boundary, and a page cannot, because a page is not a process and
   * can be handed anything the host chooses. See `src/bin/strace.mjs`' header. */
  Object.freeze({ name: "bin/strace", path: "src/bin/strace.mjs" }),
  /* The four observability windows as one window, with a tab strip. It reads nothing and draws
   * nothing of its own -- every tab is that view's own reader and that view's own renderer, so the
   * standalone command and the tab are one definition. See `src/bin/inspect.mjs`' header. */
  Object.freeze({ name: "bin/inspect", path: "src/bin/inspect.mjs" }),
  /* The kernel as the subject: the syscall mix, the trace ring's own health, and which processes
   * are sitting inside a call. A userland client of the same two files `bin/strace` reads, with no
   * privilege either — and `bin/top` is deliberately not what it duplicates: that one prices what
   * each process costs, and the one figure both could claim is kernel service time, which this
   * program does not draw. See `src/doc/syscount.txt` §LATENCY. */
  Object.freeze({ name: "bin/syscount", path: "src/bin/syscount.mjs" }),
  /* The filesystem's own structure, read from inside: which inode a name reaches, which names reach
   * one inode, which blob holds its bytes, what the superblock said at mount and what the journal
   * did with its tail. Named for ext2's `debugfs(8)`. Another userland client of `/proc` with no
   * privilege — the state it draws is published by `/proc/fsstat`, which `cat` can read too. */
  Object.freeze({ name: "bin/debugfs", path: "src/bin/debugfs.mjs" }),
  /* Who is parked, in which call, and on whom — the same two files `strace` reads, sampled live
   * instead of frozen. It joins two processes to one pipe or pty through the `pipe:`/`pty:` field
   * `src/kernel/procfs.mjs` publishes, which is Linux's `pipe:[inode]`; a process holds no
   * privilege for it, the field being readable by anything that can read `/proc`. */
  Object.freeze({ name: "bin/wchan", path: "src/bin/wchan.mjs" }),
  Object.freeze({ name: "bin/yes", path: "src/bin/yes.mjs" }),
  Object.freeze({ name: "bin/term", path: "src/bin/term.mjs" }),
  Object.freeze({ name: "bin/winopen", path: "src/bin/winopen.mjs" }),
  Object.freeze({ name: "bin/paint", path: "src/bin/paint.mjs" }),
  Object.freeze({ name: "bin/editor", path: "src/bin/editor.mjs" }),
  Object.freeze({ name: "bin/xclip", path: "src/bin/xclip.mjs" }),
  Object.freeze({ name: "bin/color-scheme", path: "src/bin/color-scheme.mjs" }),
  Object.freeze({ name: "bin/control", path: "src/bin/control.mjs" }),
  Object.freeze({ name: "bin/files", path: "src/bin/files.mjs" }),
  Object.freeze({ name: "bin/img", path: "src/bin/img.mjs" }),
  /* The PDF reader. Beside `img` because it is the same shape -- a window over a file the
   * shell's association opens (`OPENS_FILES` in `src/libos/std.mjs`) -- and the parse it draws is
   * `src/views/pdf.mjs`, named in `src/kernel/exec.mjs`'s allowlist rather than carried inside the
   * program, so `bench/pdf/probe.mjs` can score it under plain node. */
  Object.freeze({ name: "bin/pdfview", path: "src/bin/pdfview.mjs" }),
  /* The markdown reader, beside `pdfview` for its reason and for one of its own: it is the viewer
   * half of a VIEW/EDIT pair. `.md` opens here (`OPENS_FILES` in `src/libos/std.mjs`) and the
   * editor is a context-menu row away, so both programs must be installed or the association
   * points at a program that is not in `/usr/bin`. Its parse is `src/views/markdown.mjs`, named in
   * `src/kernel/exec.mjs`'s allowlist, so `bench/markdown/probe.mjs` can score it under node. */
  Object.freeze({ name: "bin/mdview", path: "src/bin/mdview.mjs" }),
  Object.freeze({ name: "bin/desktop", path: "src/bin/desktop.mjs" }),
  Object.freeze({ name: "bin/fbtest", path: "src/bin/fbtest.mjs" }),
  Object.freeze({ name: "bin/man", path: "src/bin/man.mjs" }),
  Object.freeze({ name: "bin/doom", path: "src/bin/doom.mjs" }),
  /* The screen saver, as the ordinary process X11 makes one: it polls `/proc/idle` — which is the
   * kernel's count, because `WinMgr.feed` is the one place a window's input arrives — and takes a
   * `WROLE_SCREENSAVER` window when the count crosses its timeout. It holds no privilege and asks
   * for no capability `winopen` does not, so it belongs here and not anywhere near the shell. */
  Object.freeze({ name: "bin/screensaver", path: "src/bin/screensaver.mjs" }),
  Object.freeze({ name: "share/logo.png", path: "src/share/logo.png", mode: DATA_MODE }),
  Object.freeze({ name: "share/logo.rgba", path: "src/share/logo.rgba", mode: DATA_MODE }),
  /* THE SAME PICTURE IN THE FOUR OTHER FORMATS `img` DRAWS, so every row of `FORMAT_BY_EXT`'s
   * image half has a file behind it and a reader can open one without making one first.
   *
   * THESE FOUR MOVE THE LISTING AND THAT IS PAID FOR RATHER THAN DENIED. Files sort by name, so
   * `logo.gif` and `logo.jpg` land ABOVE `logo.png` and push every file in `/usr/share` down by
   * two — which is the shift `share/sample.pdf`'s note above avoided by sorting last. There is no
   * name that both says "this is the logo as a GIF" and sorts after `readme.txt`, so the index
   * `www/m23.html` reads a thumbnail by is corrected in that page instead, and
   * `scripts/checks/m23.py` carries the figure.
   *
   * COMMITTED, NOT DERIVED, which is the departure `src/share/PROVENANCE-images.txt` argues: the
   * command that made them needs Pillow and `cwebp`, and this repository depends on the standard
   * library alone (docs/PROCEDURES.md §8). That file carries the command and the sha256 of each. */
  Object.freeze({ name: "share/logo.gif", path: "src/share/logo.gif", mode: DATA_MODE }),
  Object.freeze({ name: "share/logo.jpg", path: "src/share/logo.jpg", mode: DATA_MODE }),
  Object.freeze({ name: "share/logo.svg", path: "src/share/logo.svg", mode: DATA_MODE }),
  Object.freeze({ name: "share/logo.webp", path: "src/share/logo.webp", mode: DATA_MODE }),
  Object.freeze({ name: "share/readme.txt", path: "src/share/readme.txt", mode: DATA_MODE }),
  /* The one MARKDOWN document this tree ships, and the reason it ships one at all: with no `.md`
   * anywhere in `/usr`, `src/bin/mdview.mjs` and the `.md` association would both be unreachable
   * from a running system -- a feature a reader could only meet by first writing a file for it.
   *
   * IT SORTS AFTER `sample.pdf` AND SO MOVES NO INDEX, which is that row's own argument and has to
   * be made again here rather than assumed. Directories sort first and then files by name, so `w`
   * puts this LAST in `/usr/share`: `www/m23.html` reads a thumbnail by CELL INDEX and `www/m10.html`
   * drags a file out by NAME, and neither moves. A row sorting anywhere else would have shifted the
   * first.
   *
   * It is the tree's own prose and not a lorem fixture, and every construct in it is one the viewer
   * renders -- so what a reader sees is also the demonstration that it does.
   *
   * THE TWO SUFFIXES DIFFER AND THAT IS THE POINT OF HAVING TWO FIELDS. `name` is what the OS sees
   * and must be `.md`, since `formatForPath` keys the association off the extension. `path` is a
   * repo file and must NOT be, because `scripts/publish.py` publishes no `.md` from a tree -- prose
   * is not the product -- and `refuse_published_skips` refuses the whole assembly for a manifest row
   * naming one. The failure that refusal exists for is this: the tree copy leaves the file out, the
   * OS asks the origin for it at boot, and `/usr` is atomic, so the mount refuses and nothing
   * paints. Publishing it as `.txt` is the remedy that refusal names, and it leaves the refusal
   * armed for every other `.md` rather than carving this one an exemption. */
  Object.freeze({ name: "share/welcome.md", path: "src/share/welcome.md.txt", mode: DATA_MODE }),
  /* The one PDF this tree ships, and the document `pdfview` opens when it is given no operand.
   *
   * A FILE UNDER `share/` AND NOT A NEW TOP-LEVEL DIRECTORY, which is a departure from this
   * block's own rule above and is argued rather than assumed. The rule exists because a row added
   * under `/usr/share` SHIFTS that directory's listing, and two checks sample it by position --
   * `www/m10.html` drags a file out by NAME and `www/m23.html` reads a thumbnail by CELL INDEX.
   * Directories sort first and then files sort by name, so the four directories and `logo.png`,
   * `logo.rgba` and `readme.txt` all sort BEFORE `sample.pdf`: this row lands last and moves no
   * existing index. A new DIRECTORY would have sorted above all three files and moved every one of
   * them, which is exactly what `/usr/share/doom` did to `logo.rgba` (index 2 to 3, D44).
   *
   * `scripts/mkpdf.py` derives it and `--check` is the drift gate, for the reason the icons and
   * the WAD have one: a committed binary has no diff, and what this document CONTAINS is part of
   * what `bench/pdf/probe.mjs` asserts. */
  Object.freeze({ name: "share/sample.pdf", path: "src/share/sample.pdf", mode: DATA_MODE }),
  /* Maps, not pictures, so it is `share/` and not `icons/`: `scripts/trimwad.mjs` derives it from
   * the full Freedoom IWAD and `src/bin/doom.mjs` is its one reader. Freedoom and not id's data,
   * which was never freely licensed (386); `src/share/doom/PROVENANCE.txt` carries the sha256 of
   * both halves and what was kept.
   *
   * The largest object in the mount by two orders of magnitude, at 7.01 MB against the other 125
   * rows' 1.62 MB together. `/usr` is eager — every object is fetched before the desktop paints —
   * so this row IS the boot's weight, and that is why it is episode 1 and not the whole 27.46 MB
   * IWAD. Over 72 frames the derived WAD and the full one draw identical pixel counts. */
  Object.freeze({ name: "share/doom/doom1.wad", path: "src/share/doom/doom1.wad",
                  mode: DATA_MODE }),
  Object.freeze({
    name: "share/archives/hello_1.0-1.deb",
    path: "src/share/archives/hello_1.0-1.deb",
    mode: DATA_MODE,
  }),
  /* `doc/`: where a program's keys are written down, as files a reader can open.
   *
   * `std.DOC_DIR`/`docPathFor` is the other side of these paths, and the two cannot be one constant
   * for `HOME_DIR`'s reason: a process may not import kernel code. A row here is what installs a
   * page and `bin/man` is what finds it, so a `.txt` in `src/doc/` with no row below is a page
   * `man` reports as ENOENT however finished it is. `check_landing` pairs these rows against
   * `src/doc/` in both directions and against the `bin/` rows above: a page nobody can reach, and
   * a page about no program, are both otherwise silent. */
  Object.freeze({ name: "doc/cat.txt", path: "src/doc/cat.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/xclip.txt", path: "src/doc/xclip.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/control.txt", path: "src/doc/control.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/cp.txt", path: "src/doc/cp.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/df.txt", path: "src/doc/df.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/echo.txt", path: "src/doc/echo.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/editor.txt", path: "src/doc/editor.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/files.txt", path: "src/doc/files.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/top.txt", path: "src/doc/top.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/strace.txt", path: "src/doc/strace.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/inspect.txt", path: "src/doc/inspect.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/syscount.txt", path: "src/doc/syscount.txt", mode: DATA_MODE }),
  /* `lessons/`: THE TEACHING CORPUS. A TOP-LEVEL DIRECTORY, WHICH IS THIS BLOCK'S OWN RULE, AND THE
   * FIRST DRAFT PUT IT UNDER `doc/` AND BROKE A CHECK — measured. `scripts/check.py`'s doc clause
   * walks EVERY `doc/` row, requires each to carry a `KEYS` block, derives a program name from the
   * filename and pairs the set against the programs whose source calls `docPathFor`. A lesson has
   * no keys and is not a program's help file, so twelve rows under `doc/` made that clause
   * Unmeasurable. `std.LESSON_DIR` is the reader's side of this path.
   *
   * AND `src/bin/strace.mjs` BUILDS ITS SYSCALL MAP FROM THESE
   * FILES rather than carrying a table. Each one names the calls it covers in a `calls:` field, so
   * a subject cannot come to disagree with the calls it claims — the same rule freedesktop applies
   * to a menu, where "Information about each application (menu item) is stored in a desktop entry"
   * and the listing is built from files on disk
   * (<http://specifications.freedesktop.org/menu/latest/>).
   *
   * SO ADDING A LESSON IS A FILE AND A ROW HERE, and nothing in any program. A row with no file
   * fails the mount loudly (`mountProvider` refuses the whole mount on one 404), which is the
   * intended alarm: a half-installed corpus would otherwise read as a program with fewer lessons.
   *
   * THEY ARE `DATA_MODE` FOR THE REASON THAT MODE EXISTS — a lesson is bytes a program reads, and
   * a 0o555 text file is spawnable, which would evaluate prose as a module.
   *
   * THE COST OF A NEW TOP-LEVEL DIRECTORY IS ONE SHIFTED LISTING AND IT IS PAID HERE: `/usr`'s own
   * listing gains `lessons` between `include` and `lib`, which `www/m19a.html`'s `BASE_DIRS`
   * asserts by name. That file is updated in this change. `/usr/share`'s listing — the one read by
   * NAME and by CELL INDEX (docs/DECISIONS.md D44) — is untouched, which is the listing the rule
   * above `USR_ENTRIES` is really about. */
  Object.freeze({
    name: "lessons/syscall-boundary.txt",
    path: "src/lessons/syscall-boundary.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/process-lifecycle.txt",
    path: "src/lessons/process-lifecycle.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/no-fork.txt", path: "src/lessons/no-fork.txt", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/file-descriptors.txt",
    path: "src/lessons/file-descriptors.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/the-namespace.txt",
    path: "src/lessons/the-namespace.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/durability.txt", path: "src/lessons/durability.txt", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/pipes-and-tty.txt",
    path: "src/lessons/pipes-and-tty.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/windows-are-files.txt",
    path: "src/lessons/windows-are-files.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/typed-transfer.txt",
    path: "src/lessons/typed-transfer.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/scheduling.txt", path: "src/lessons/scheduling.txt", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/virtual-memory.txt",
    path: "src/lessons/virtual-memory.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/the-trace-window.txt",
    path: "src/lessons/the-trace-window.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({ name: "doc/man.txt", path: "src/doc/man.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/grep.txt", path: "src/doc/grep.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/head.txt", path: "src/doc/head.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/kill.txt", path: "src/doc/kill.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/debugfs.txt", path: "src/doc/debugfs.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/ln.txt", path: "src/doc/ln.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/ls.txt", path: "src/doc/ls.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/mkdir.txt", path: "src/doc/mkdir.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/mv.txt", path: "src/doc/mv.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/ps.txt", path: "src/doc/ps.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/pwd.txt", path: "src/doc/pwd.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/rm.txt", path: "src/doc/rm.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/rmdir.txt", path: "src/doc/rmdir.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/sleep.txt", path: "src/doc/sleep.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/sort.txt", path: "src/doc/sort.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/stat.txt", path: "src/doc/stat.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/tail.txt", path: "src/doc/tail.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/touch.txt", path: "src/doc/touch.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/true.txt", path: "src/doc/true.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/uniq.txt", path: "src/doc/uniq.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/wc.txt", path: "src/doc/wc.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/wchan.txt", path: "src/doc/wchan.txt", mode: DATA_MODE }),
  Object.freeze({
    name: "doc/screensaver.txt", path: "src/doc/screensaver.txt", mode: DATA_MODE,
  }),
  Object.freeze({ name: "doc/yes.txt", path: "src/doc/yes.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/desktop.txt", path: "src/doc/desktop.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/fbtest.txt", path: "src/doc/fbtest.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/doom.txt", path: "src/doc/doom.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/img.txt", path: "src/doc/img.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/pdfview.txt", path: "src/doc/pdfview.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/mdview.txt", path: "src/doc/mdview.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/paint.txt", path: "src/doc/paint.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/dpkg.txt", path: "src/doc/dpkg.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/sh.txt", path: "src/doc/sh.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/term.txt", path: "src/doc/term.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/whoami.txt", path: "src/doc/whoami.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/winopen.txt", path: "src/doc/winopen.txt", mode: DATA_MODE }),
  /* `icons/`: THE ARTWORK, AND IT IS WHY A DESKTOP ICON IS A PICTURE RATHER THAN A RECTANGLE.
   *
   * A process draws by sending a display list and the display list has no path op, so
   * `src/wm/icons.mjs`'s SVG cannot be reached from inside `files` — and the desktop IS a `files`
   * process (D43). `DL_BLIT` names a data object made of a DECODED IMAGE (317, 319, D42), so the
   * artwork has to be a file in the base. `scripts/mkicons.py` is where the shapes live; the PNGs
   * are its output and `--check` is the drift gate, because a committed binary has no diff. */
  Object.freeze({ name: "icons/generic.png", path: "src/icons/generic.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/folder.png", path: "src/icons/folder.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/doom.png", path: "src/icons/doom.png", mode: DATA_MODE }),
  Object.freeze({
    name: "icons/text-x-generic.png", path: "src/icons/text-x-generic.png", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "icons/image-x-generic.png", path: "src/icons/image-x-generic.png", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "icons/application-x-executable.png",
    path: "src/icons/application-x-executable.png",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "icons/utilities-terminal.png",
    path: "src/icons/utilities-terminal.png",
    mode: DATA_MODE,
  }),
  Object.freeze({ name: "icons/paint.png", path: "src/icons/paint.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/editor.png", path: "src/icons/editor.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/files.png", path: "src/icons/files.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/computer.png", path: "src/icons/computer.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/theme.png", path: "src/icons/theme.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/control.png", path: "src/icons/control.png", mode: DATA_MODE }),
  Object.freeze({
    name: "icons/user-trash.png", path: "src/icons/user-trash.png", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "icons/system-search.png", path: "src/icons/system-search.png", mode: DATA_MODE,
  }),
]);

/**
 * `/etc`: HOST-SPECIFIC CONFIGURATION, AND TODAY IT HOLDS EXACTLY ONE THING — `skel`.
 *
 * FHS 3.0 requires `/etc` at the root ("Host-specific system configuration", hier(7),
 * <https://manpages.ubuntu.com/manpages/noble/man7/hier.7.html>) and Debian Policy §10.7.5 puts
 * skeleton files for a new account in `/etc/skel`
 * (<https://www.debian.org/doc/debian-policy/ch-files.html>).
 *
 * THE ROW NAMES ARE `skel/Desktop/*` because they are relative to the mount, and that is what
 * `scripts/check.py`'s `_landing_shortcuts` matches: `name: "skel/Desktop/..."` against this file's
 * whole text, not against `USR_ENTRIES`. `std.SKEL_DESKTOP_DIR` is the reader's side of the path.
 *
 * TWO ENTRIES, AND BOTH ARE LAUNCHERS. freedesktop reserves `.desktop` for a launcher — an `Exec=`
 * with arguments — while a shortcut to a LOCATION is a plain symlink, so `Computer` and `Home` are
 * symlinks made by `src/bin/desktop.mjs`'s `linkSkelDesktop` under the once-only `mkdir` gate.
 * **A SYMLINK COULD NOT BE A ROW HERE**, measured: `src/kernel/synth.mjs`'s `lstat` THROWS EIO on a
 * LINK node by design, and `src/kernel/seed.mjs`'s `walkBase` refuses the whole seed over anything
 * that is neither a directory nor a regular file.
 */
export const ETC_ENTRIES = Object.freeze([
  Object.freeze({
    name: "skel/Desktop/programs.desktop",
    path: "src/skel/Desktop/programs.desktop",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "skel/Desktop/recycle-bin.desktop",
    path: "src/skel/Desktop/recycle-bin.desktop",
    mode: DATA_MODE,
  }),
  /* Doom is a launcher and not a symlink, which is constraint 328's split: an `Exec=` is what
   * freedesktop reserves `.desktop` for, and a symlink can only name a location. It is also in
   * `OPENS_OWN_WINDOW`, so the row opens a window rather than a terminal running a program. */
  Object.freeze({
    name: "skel/Desktop/doom.desktop",
    path: "src/skel/Desktop/doom.desktop",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "skel/Desktop/inspect.desktop",
    path: "src/skel/Desktop/inspect.desktop",
    mode: DATA_MODE,
  }),
  /* The content files, generated from the directory by `scripts/mkskel.py`.
   *
   * A row is what makes a file REACH A VISITOR: `scripts/publish.py` derives the provider manifest
   * from these `path:` rows, so a document added to `src/skel/Desktop/` and never rowed is present
   * in the repository, absent from the bundle, and reported by nothing. Deriving them removes the
   * one step that gets forgotten; `mkskel.py --check` is the gate that says so when it has been.
   *
   * Spread and not concatenated into a second manifest: `ETC_ENTRIES` is what `providerfs` mounts
   * and what `check.py`'s `_landing_shortcuts` reads, so a second list would be a second answer to
   * "what is on the shipped desktop".
   *
   * The mode is added HERE and not in the generated file: a content file is data and never
   * executable, and that is the mount's decision rather than the generator's (`DATA_MODE`).
   */
  ...SKEL_CONTENT.map((row) => Object.freeze({ ...row, mode: DATA_MODE })),
]);

/** `/bench`, mounted when `cfg.bench === 1` (src/kernel/kernel.mjs) — which `www/shell.mjs`'s
 *  `bootShell` passes, so the LANDING desktop has it too. `SYS_spawn` loads from the filesystem, and
 *  M4's and M4b's orchestrators spawn their stages BY PATH. */
export const BENCH_ENTRIES = Object.freeze([
  Object.freeze({ name: "m4-fs/program.mjs", path: "bench/m4-fs/program.mjs" }),
  Object.freeze({ name: "m4b-fs/program.mjs", path: "bench/m4b-fs/program.mjs" }),
  Object.freeze({ name: "m5-sh/program.mjs", path: "bench/m5-sh/program.mjs" }),
  Object.freeze({ name: "m6-realm/program.mjs", path: "bench/m6-realm/program.mjs" }),
]);

/** Re-exported, not redefined: `src/kernel/providers.mjs` owns the number and reads the manifest
 *  document with it too. A probe reading the ceiling's own branch asks here rather than restating
 *  1024 * 1024 a third time. */
export { READ_CEILING };

/** Objects read at once. Serial cost one round trip each and overran the staging ceiling (350).
 *  Six is HTTP/1.1's per-origin ceiling; more risks a refused connection, which has no status (212). */
const READ_CONCURRENCY = 6;

/** Attempts per object. The deployed origin fails about 1 request in 868 at the transport layer and
 *  a mount refuses on ANY failure, so one blip over 62 rows cost the whole filesystem (357). */
const READ_ATTEMPTS = 3;

/** Pause before a retry, doubling. A refused connection needs its backlog to drain (212), so zero
 *  would retry into the same refusal. */
const RETRY_BASE_MS = 50;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const backoffFor = (attempt) => RETRY_BASE_MS * (2 ** (attempt - 1));

/** Statuses worth a second ask. A 5xx, a 429 or a 408 is the origin saying "not now"; a 404 or a
 *  403 is it saying "not ever", and retrying that only delays a refusal that must be loud (347). */
const TRANSIENT_STATUS = Object.freeze(new Set([408, 429, 500, 502, 503, 504]));

/**
 * WHAT IS WORTH ASKING TWICE, as two predicates over ONE status table — because the probe RETURNS a
 * verdict and a read THROWS, and collapsing them onto a bare status is what made every verdict
 * carrying no status field look retryable (`REDIRECTED`, `OVERSIZE`, `SHORT` are configuration
 * facts and must refuse on the first ask).
 *
 * A TRANSPORT failure is the one actually measured against the deployed origin, and it is not an
 * `FsError` at all: `fetch` rejects with no status to read (212). Everything else must NAME a
 * transient status to earn a second attempt.
 */
const throwWorthRetrying = (error) => !(error instanceof FsError)
  || TRANSIENT_STATUS.has(error.status);

const probeWorthRetrying = (probe) => probe.why === PROBE.UNREACHABLE
  || (probe.why === PROBE.STATUS && TRANSIENT_STATUS.has(probe.status));

/**
 * ...AND A THIRD PREDICATE OVER THE SAME TABLE, for the manifest. It was once the only request in a
 * mount that was not retried, and the cost of that is not a slower boot: the manifest IS the gate,
 * so one transport blip left every object mounted unchecked — in the minutes after a deploy, which
 * is the one window 358 is about.
 *
 * `BUILD.ABSENT` IS NOT RETRYABLE. A 404 is the development server's answer and "not ever" (347).
 */
const buildWorthRetrying = (build) => build.why === BUILD.UNREACHABLE
  || (build.why === BUILD.UNREADABLE && TRANSIENT_STATUS.has(build.status));

/** `readRange`, retried on a THROW. A row the provider genuinely lacks throws every attempt and
 *  still refuses the mount naming its own path, so nothing is masked — only delayed by two round
 *  trips. `onRetry` counts them, because a retry nothing can observe is a retry no check can
 *  assert. `onMangled` is the same argument for a 206 recovered by refetching the whole object
 *  (385): it costs a second full transfer and no verdict would otherwise carry it. */
async function readRetrying(id, path, { fetchImpl, onRetry, onMangled }) {
  let last = null;
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    if (attempt) {
      onRetry();
      await pause(backoffFor(attempt));
    }
    try {
      /* `wantWhole`: a mount keeps what comes back as the file's ENTIRE contents, so a read
       * that stopped before the object's end is a truncated file and not a window. The flag
       * is the only thing that lets `readRange` tell this caller from `probeProvider`, which
       * legitimately reads 64 B of an object and wants the rest left alone. Without it the
       * 7,345,679 B WAD mounted as 1,048,576 B with `/usr` reporting `ok` (391). */
      return await readRange(id, path, 0, READ_CEILING,
        { fetchImpl, onMangled, wantWhole: true });
    } catch (error) {
      last = error;
      if (!throwWorthRetrying(error)) break;
    }
  }
  throw last;
}

/**
 * Whether this realm can take a digest at all. A boot without it is UNVERIFIED and not refused.
 *
 * ASKED PER MOUNT AND NOT AT MODULE LOAD, because the answer is not a property of this file: node
 * 18 installs no WebCrypto global in a file-based module while the kernel Worker, which is a
 * secure context, always has one. A constant captured at load would freeze a harness's answer
 * before it could set itself up.
 */
const canDigest = () => typeof globalThis.crypto?.subtle?.digest === "function";

/**
 * THE BUILD MANIFEST, READ ONCE PER BOOT AND NOT ONCE PER MOUNT, with the bounded retry.
 *
 * ONE READ IS THE CORRECTNESS REQUIREMENT AND THE SAVED REQUESTS ARE A SIDE EFFECT. Three mounts
 * reading three manifests could be served three builds, and each would compare its own objects to
 * its own read and report `verified` — two mounts claiming a clean read against DIFFERENT build ids
 * is a FALSE `verified`, which is 358's own failure landing inside the gate built to catch it.
 * With one read there is nothing to disagree, so no reconciliation guard is written.
 *
 * `retries` RIDES THE VERDICT rather than a mount's `report.retries`: the read is the boot's and
 * each mount's count must keep naming what that mount did.
 */
export async function readBuildManifest({ id, fetchImpl = fetch } = {}) {
  let retries = 0;
  let build = await fetchBuildManifest(id, { fetchImpl });
  for (let attempt = 1;
    attempt < READ_ATTEMPTS && !build.manifest && buildWorthRetrying(build);
    attempt += 1) {
    retries += 1;
    await pause(backoffFor(attempt));
    build = await fetchBuildManifest(id, { fetchImpl });
  }
  return { ...build, retries };
}

/** A sha256 as the lowercase hex `BUILD_MANIFEST` is written in. */
async function digestHex(bytes) {
  const sum = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  let out = "";
  for (const b of sum) out += b.toString(16).padStart(2, "0");
  return out;
}

/**
 * WHICH DIGEST FAULT A REFUSED MOUNT IS, as the fields a mount report publishes (358).
 *
 * `mixed-build` and `every-row-disagrees` have OPPOSITE remedies — reload, and purge the manifest —
 * and they are one code, one path and one sentence apart. So the discriminator is a FIELD: a page
 * that recovered it by substring-matching `why` would break on a reworded message, and the
 * rewording would look like prose.
 *
 * BOTH COUNTS TRAVEL, because `1 of 70` and `70 of 70` are different facts and the numerator is
 * what a reader weighs. `null` on every other refusal: a read that never compared a row has no
 * verdict to report, and a zero there would read as agreement.
 *
 * HERE AND NOT IN `kernel.mjs` so the thrower owns the shape, and so a probe outside the Worker can
 * assert it over a real throw.
 */
export function buildFaultOf(error) {
  const fault = error && typeof error.buildFault === "string" ? error.buildFault : null;
  return {
    buildFault: fault,
    mismatched: fault === null ? null : error.mismatched,
    checked: fault === null ? null : error.checked,
  };
}

/** The mode an implied directory gets. No write bit: a writable tree ORs one in, once, in
 *  `lookup` — see `#modeOf`. */
const DIR_MODE = 0o555;

/** The mode a directory a reader makes gets when `mkdir` names none, and the mode a file created
 *  through `O_CREAT` gets for the same reason. Both carry the write bit `DIR_MODE` and
 *  `DEFAULT_MODE` deliberately lack: a reader's own name is not install media. */
const MADE_DIR_MODE = 0o755;
const MADE_FILE_MODE = 0o644;

/**
 * THE MOUNT'S TREE: the one record of which names exist, what each one's bytes are, and the one
 * object `lookup`, `list` and — on an EPHEMERAL build — every mutation read and write (397).
 *
 * WHY IT IS A CLASS AND NOT THE TWO CLOSURES IT REPLACED. `lookup` and `list` closed over a `Map`
 * and a `Set` in `mountProvider`'s scope, which `SynthFS` cannot reach: `#lookup` and `#list` are
 * private, so a write had nowhere to land. Making the tree the object satisfies `SynthFS`'s own
 * requirement that the store and the two readers be the same thing — a second record of the same
 * names is how a write lands where no read can see it.
 *
 * A DIRECTORY IS A ROW AND NOT A DERIVATION, which is the one thing writability changed about the
 * shape. The manifest implies `/usr/lib` from `/usr/lib/syscall.mjs`, so the rows were derived
 * once at construction; an EMPTY directory a reader makes is implied by nothing, so it has to be
 * recorded. Deriving and recording cannot coexist — the derivation would delete it on the next
 * read — so the implied set is SEEDED here and MAINTAINED from then on.
 *
 * A FILE ROW LOSES TO AN IMPLIED DIRECTORY, because the closures this replaced tested `dirs`
 * first. A manifest naming both `a` and `a/b` therefore has `a` as a directory, and the second
 * pass below is what keeps that true.
 *
 * NO BYTE CEILING, which `src/kernel/tmpfs.mjs` has and this does not. The volume on an ephemeral
 * build is already a ramdisk with `STORE.quota === null` and nothing to refuse a runaway write
 * (constraint 395), so a ceiling here would refuse at one door and not the other.
 */
export class ProviderTree {
  /**
   * `rows` is `[{ name, bytes, mode }]` in manifest order. `writable` is the MOUNT's answer and
   * decides only two things: whether the published mode carries a write bit, and whether
   * `mountProvider` hands this object to `SynthFS` as its store at all.
   */
  constructor(rows, {
    writable = false, now = Date.now, writeThrough = null, onFlushFailed = null, pathFor = null,
  } = {}) {
    this.#writable = writable === true;
    this.#now = now;
    this.#pathFor = typeof pathFor === "function" ? pathFor : null;
    this.#writeThrough = typeof writeThrough === "function" ? writeThrough : null;
    this.#onFlushFailed = typeof onFlushFailed === "function" ? onFlushFailed : ((path, why) => {
      // eslint-disable-next-line no-console
      console.error(`provider: edit mode could not write ${path}: ${why}`);
    });
    this.#dirty = new Map();
    this.#rows = new Map();
    for (const row of rows) {
      const made = this.#make(FILE, row.mode, row.bytes);
      // Only a row that came from a provider path can go back to one. A file created in the tree
      // after boot has none, and `flush` answering 0 for it is the honest answer: nothing on the
      // origin corresponds to it, so there is nothing to write and no error to report.
      made.path = row.path ?? null;
      this.#rows.set(this.#key(`/${row.name}`), made);
    }
    // SECOND PASS, so an implied directory overwrites a file row of the same name: see the header.
    this.#rows.set("/", this.#make(DIR, DIR_MODE));
    for (const rel of [...this.#rows.keys()]) {
      const parts = relParts(rel);
      for (let i = 1; i < parts.length; i += 1) {
        const at = `/${parts.slice(0, i).join("/")}`;
        const had = this.#rows.get(at);
        if (!had || had.type !== DIR) this.#rows.set(at, this.#make(DIR, DIR_MODE));
      }
    }
  }

  #rows;

  #writable;

  #now;

  /** `({ path, bytes }) => Promise<{ ok, why }>`, or null where there is no edit mode. Held rather
   *  than imported so this class stays testable under plain Node with no network at all. */
  #writeThrough;

  /**
   * Keys whose bytes have changed since the last successful flush, each mapped to the edit number
   * of its most recent change.
   *
   * A MAP AND NOT A SET, because the number is what closes a lost update. `flush` awaits a PUT, and
   * a second write can land on the same row while it is in flight; clearing the mark on completion
   * then discards a mark that belongs to bytes which never left. `flush` captures the number before
   * the await and clears only if it is unchanged — measured: without it, fd A writing `AAA` and fd
   * B writing `BBB` during A's PUT sends ONE request and `BBB` is lost with `close` reporting 0.
   */
  #dirty;

  /** Monotonic, per tree. Only ever compared for equality, so it needs no meaning beyond "a
   *  different edit"; a per-key counter would be the same comparison with more bookkeeping. */
  #edits = 0;

  /** `(path, why) => void`. A constructor option and not A private method, so a check under plain
   *  Node can read the failure without a console and without the network: a swallowed flush
   *  failure is this feature's worst outcome, so the channel that reports it is the one thing that
   *  must itself be testable. */
  #onFlushFailed;

  /** `(key) => string | null`, or null where a mount's name-to-path mapping is a curated manifest
   *  rather than an arithmetic. `#add` carries the whole argument. */
  #pathFor;

  /** One normalization, so a trailing slash cannot make two rows out of one name. */
  #key(rel) {
    return rel === "/" ? "/" : rel.replace(/\/+$/, "");
  }

  #make(type, mode, bytes) {
    const t = this.#now();
    return {
      type,
      bytes: type === FILE ? (bytes || new Uint8Array(0)) : undefined,
      mode: (mode === undefined ? (type === DIR ? DIR_MODE : DEFAULT_MODE) : mode) & 0o7777,
      uid: 0,
      gid: 0,
      // ZERO AT MOUNT AND A CLOCK ONLY AFTER ONE, so a read-only tree publishes the epoch `/proc`
      // and `/dev` do and nothing in the suite sees a timestamp appear.
      atime: this.#writable ? t : 0,
      mtime: this.#writable ? t : 0,
    };
  }

  /** The write bit is the MOUNT's and the rest is the row's. One expression, because a mode
   *  published as read-only on a mount that accepts writes is a live-looking refusal. */
  #modeOf(row) {
    return this.#writable ? (row.mode | 0o200) : row.mode;
  }

  /** `SynthFS`'s `lookup`: a node or null. */
  lookup(rel) {
    const row = this.#rows.get(this.#key(rel));
    if (!row) return null;
    const shape = {
      type: row.type,
      mode: this.#modeOf(row),
      uid: row.uid,
      gid: row.gid,
      atime: row.atime,
      mtime: row.mtime,
      ctime: row.mtime,
    };
    if (row.type === FILE) shape.content = row.bytes;
    return shape;
  }

  /** `SynthFS`'s `list`: child names, or null when `rel` is not a directory. */
  list(rel) {
    const key = this.#key(rel);
    const row = this.#rows.get(key);
    if (!row || row.type !== DIR) return null;
    const depth = relParts(key).length;
    const names = new Set();
    for (const path of this.#rows.keys()) {
      if (path === key) continue;
      const parts = relParts(path);
      if (parts.length !== depth + 1) continue;
      if (depth > 0 && !path.startsWith(`${key}/`)) continue;
      names.add(parts[depth]);
    }
    return [...names].sort();
  }

  /** What `report.bytes` is: the sum at the moment it is asked, not a figure cached at mount. */
  byteCount() {
    let n = 0;
    for (const row of this.#rows.values()) if (row.type === FILE) n += row.bytes.length;
    return n;
  }

  // ---- the backing store `SynthFS` calls. Each throws FsError; none returns a code. ----

  /** The bytes at `rel`, or NULL where there is no file row. Null and not a throw: an fd whose
   *  name was unlinked or renamed under it falls back to the snapshot `open` took, which is what
   *  POSIX keeps an unlinked open file readable for. A throw would panic `HANDLERS.seek`, which
   *  the dispatcher does not wrap. */
  bytesOf(rel) {
    const row = this.#rows.get(this.#key(rel));
    return row && row.type === FILE ? row.bytes : null;
  }

  /** The row at `rel`, or ENOENT. `rel` rides along only so the error names what a caller asked
   *  for rather than the normalized key. */
  #need(rel, key) {
    const row = this.#rows.get(key);
    if (!row) throw new FsError("ENOENT", rel);
    return row;
  }

  /** The directory a new `key` would land in, checked the way the VFS checks it. */
  #parentOf(key) {
    const parts = relParts(key);
    if (!parts.length) throw new FsError("EBUSY", key, "the mount root cannot be replaced");
    if (parts[parts.length - 1].length > NAME_MAX) throw new FsError("ENAMETOOLONG", key);
    const at = parts.length === 1 ? "/" : `/${parts.slice(0, -1).join("/")}`;
    const row = this.#rows.get(at);
    if (!row) throw new FsError("ENOENT", key, `${at} does not exist`);
    if (row.type !== DIR) throw new FsError("ENOTDIR", key, `${at} is not a directory`);
    return at;
  }

  /**
   * WHERE `path: null` comes from, and where it stops coming from.
   *
   * A row made after boot has no manifest entry, so there is nothing to send its bytes back to and
   * `flush` answers 0 — which is correct for `/usr`, whose name-to-path mapping is a HAND-WRITTEN
   * table (`USR_ENTRIES`): a derived path there would be a path `scripts/publish.py` never
   * publishes and the server's allowlist refuses.
   *
   * `pathFor` is the mount saying its mapping is mechanical. A host directory mount derives
   * `notes/a.md` from `/notes/a.md` and from nothing else, so a file created a moment ago has a
   * path as good as one read at mount. Absent — every provider mount — this is the old behaviour
   * exactly, which is what keeps `/usr`'s existing expectations unedited.
   */
  #add(rel, type, mode) {
    const key = this.#key(rel);
    if (this.#rows.has(key)) throw new FsError("EEXIST", rel);
    this.#parentOf(key);
    const row = this.#make(type, mode);
    row.path = this.#pathFor ? this.#pathFor(key) : null;
    this.#rows.set(key, row);
  }

  create(rel, mode) {
    this.#add(rel, FILE, mode === undefined || mode === 0 ? MADE_FILE_MODE : mode);
  }

  mkdir(rel, mode) {
    this.#add(rel, DIR, mode === undefined || mode === 0 ? MADE_DIR_MODE : mode);
  }

  rmdir(rel) {
    const key = this.#key(rel);
    if (key === "/") throw new FsError("EBUSY", rel, "the mount root cannot be removed");
    const row = this.#need(rel, key);
    if (row.type !== DIR) throw new FsError("ENOTDIR", rel);
    if (this.list(key).length) throw new FsError("ENOTEMPTY", rel);
    this.#rows.delete(key);
  }

  unlink(rel) {
    const key = this.#key(rel);
    const row = this.#need(rel, key);
    // A host mount refuses rather than diverging. Removing the row would leave the file on the host
    // disk with nothing in the mount naming it, so the next mount brings it back — a delete that
    // looks like it worked and undoes itself. The server grew no `DELETE` in this change, so the
    // honest answer is a refusal a reader can see. See `docs/designs/HOSTFS.md`.
    if (this.#pathFor) {
      throw new FsError("EPERM", rel, "a host mount cannot delete yet; remove it on the host");
    }
    // EISDIR AND NOT EPERM, which is `src/fs/vfs.mjs`'s answer, so one `rm` reads the same refusal
    // on every mount.
    if (row.type === DIR) throw new FsError("EISDIR", rel);
    // BEFORE the row goes, so `#discard` can still read its `path` to name what was dropped. A
    // mark left behind here is a `dirtyCount()` that can never reach zero again.
    this.#discard(key, "the row was unlinked with a save still pending; the bytes were discarded");
    this.#rows.delete(key);
  }

  /**
   * A rename inside ONE mount. `calls.mjs` has already refused a crossing with -EXDEV, so both
   * paths are relative to this tree.
   *
   * IT MOVES EVERY DESCENDANT KEY, because a directory here is a key and not a container: renaming
   * `/lib` and leaving `/lib/syscall.mjs` behind would orphan every file under it, with `ls` still
   * listing the old name's children and nothing raised.
   */
  rename(from, to) {
    const a = this.#key(from);
    const b = this.#key(to);
    const row = this.#need(from, a);
    if (a === b) return;
    // `unlink`'s reason, in the other direction: the new name would be written and the old one left
    // on disk, so the next mount shows BOTH. A rename is a move and this change can only add.
    if (this.#pathFor) {
      throw new FsError("EPERM", from, "a host mount cannot rename yet; rename it on the host");
    }
    if (a === "/") throw new FsError("EBUSY", from, "the mount root cannot be renamed");
    if (b === `${a}` || b.startsWith(`${a}/`)) {
      throw new FsError("EINVAL", to, "a directory cannot be renamed into itself");
    }
    this.#parentOf(b);
    const onto = this.#rows.get(b);
    if (onto) {
      if (onto.type === DIR && row.type !== DIR) throw new FsError("EISDIR", to);
      if (onto.type !== DIR && row.type === DIR) throw new FsError("ENOTDIR", to);
      if (onto.type === DIR && this.list(b).length) throw new FsError("ENOTEMPTY", to);
    }
    const moved = [];
    for (const [key, at] of this.#rows) {
      if (key === a) moved.push([a, b, at]);
      else if (key.startsWith(`${a}/`)) moved.push([key, `${b}${key.slice(a.length)}`, at]);
    }
    /**
     * A renamed row loses its provider path, and that is the whole of the fix for A real hijack.
     *
     * `path` is where the row's bytes came from, not where the row now lives. Carried across a
     * rename it becomes a write aimed at a file the reader did not name: measured against this
     * module, `mv /usr/doc/editor.txt /usr/doc/copy.txt` then `echo HIJACK > /usr/doc/copy.txt`
     * PUT to `src/doc/editor.txt` — a source file silently overwritten, exit status 0, with
     * `mv` and `cp` both sitting in `/usr/bin` where a prompt can reach them.
     *
     * Null and not re-POINTED, because there is no honest new value. Nothing on the origin
     * corresponds to `copy.txt`, and inventing the path would mean edit mode CREATING files in the
     * working tree from a name typed in a shell. A renamed row is therefore exactly a row created
     * after boot: writable, RAM-only, and `flush` answers 0 for it.
     *
     * The file the row came from is left alone on disk. Edit mode writes content and never
     * deletes: a `rm` or `mv` inside the OS removing a reader's source file would be a far worse
     * surprise than a stale one, and the reload that rebuilds `/usr` restores the name anyway.
     */
    for (const [was] of moved) {
      this.#discard(was, "the row was renamed with a save still pending; the bytes were discarded");
    }
    // THE WHOLE SUBTREE IS LIFTED OUT BEFORE ANY OF IT IS PUT BACK. Deleting and setting in one
    // pass over a growing Map is how a move onto a deeper name under the same parent loses rows.
    for (const [was] of moved) this.#rows.delete(was);
    this.#discard(b, "the row was replaced by a rename with a save still pending");
    this.#rows.delete(b);
    for (const [, now, at] of moved) {
      at.path = null;
      this.#rows.set(now, at);
    }
  }

  chmod(rel, mode) {
    this.#need(rel, this.#key(rel)).mode = mode & 0o7777;
  }

  chown(rel, uid, gid) {
    const row = this.#need(rel, this.#key(rel));
    // -1 MEANS "LEAVE IT", as chown(2) does, so `chgrp` does not reset the owner to root.
    if (uid >= 0) row.uid = uid | 0;
    if (gid >= 0) row.gid = gid | 0;
  }

  utimes(rel, atime, mtime) {
    const row = this.#need(rel, this.#key(rel));
    row.atime = atime;
    row.mtime = mtime;
  }

  /**
   * Bytes at an offset, growing the row. The arithmetic is `TmpFS.write`'s and is a SECOND COPY of
   * it: that one is keyed by inode and commits a size through the VFS's own op record, and this
   * tree has neither an inode table nor a VFS. A hole reads as zeroes, which a fresh `Uint8Array`
   * already is.
   */
  writeAt(rel, at, src) {
    const row = this.#need(rel, this.#key(rel));
    if (row.type !== FILE) throw new FsError("EISDIR", rel);
    const end = at + src.length;
    const next = new Uint8Array(Math.max(end, row.bytes.length));
    next.set(row.bytes, 0);
    next.set(src, at);
    row.bytes = next;
    row.mtime = this.#now();
    this.#mark(this.#key(rel));
    return src.length;
  }

  truncate(rel, size) {
    const row = this.#need(rel, this.#key(rel));
    if (row.type !== FILE) throw new FsError("EISDIR", rel);
    if (size === row.bytes.length) return 0;
    const next = new Uint8Array(size);
    next.set(row.bytes.subarray(0, Math.min(size, row.bytes.length)), 0);
    row.bytes = next;
    row.mtime = this.#now();
    this.#mark(this.#key(rel));
    return 0;
  }

  /** Note that `key`'s bytes changed. One place, so the edit number cannot be bumped by one
   *  mutation path and not another. */
  #mark(key) {
    this.#edits += 1;
    this.#dirty.set(key, this.#edits);
  }

  /**
   * Drop `key`'s pending bytes because the row is going away, and SAY SO where there were any.
   *
   * A row can be unlinked or renamed with A save still pending, and edit mode cannot honour it: the
   * bytes were destined for a provider object the row no longer stands for. Clearing the mark
   * silently is the defect this exists to avoid — `dirtyCount()` would never return to zero and the
   * save would report success — so the discard goes through the same channel a failed flush does.
   */
  #discard(key, why) {
    if (!this.#dirty.has(key)) return;
    this.#dirty.delete(key);
    const row = this.#rows.get(key);
    if (this.#writeThrough && row && row.path) this.#onFlushFailed(row.path, why);
  }

  /** Whether `rel` has unflushed bytes. For a gate and for `/proc`: a reader asking "did my save
   *  land" needs the answer from the tree, not from the editor's own status strip. */
  isDirty(rel) {
    return this.#dirty.has(this.#key(rel));
  }

  /** Whether this tree has anywhere to flush TO. `flush` exists on every `ProviderTree` and is
   *  `async`, so it always answers a promise; `files.mjs` must not park a `close` on a mount that
   *  has no edit mode, which on the deployed ephemeral build is every provider mount. */
  get writesThrough() {
    return this.#writeThrough !== null;
  }

  /** How many rows are waiting. Reported beside `writable` so a check can tell a tree that flushed
   *  from one that never had anywhere to flush to. */
  dirtyCount() {
    return this.#dirty.size;
  }

  /**
   * Write `rel`'s current bytes back to the provider. Resolves 0 on success, or a negative errno —
   * the same shape every `KIND_OPS` row answers in, so `files.mjs` can return it unchanged.
   *
   * A clean row resolves 0 WITHOUT A REQUEST. `close` runs on every descriptor, including the ones
   * that only read, and a PUT per close would rewrite the whole of `/usr` on a `grep`.
   *
   * A row with no `path` RESOLVES 0 TOO, and that is the one quiet success here: a file created in
   * the tree after boot has no object on the origin, so there is nothing to write. It is reported
   * through `dirtyCount` rather than an errno because it is not a failure — but it IS the case
   * where a reader's new file lives only in RAM, which `/usr`'s own doc states.
   *
   * Every other failure is -eio and names itself. The row stays dirty on failure, so a second
   * `close` retries rather than reporting a success the disk never saw.
   */
  async flush(rel) {
    const key = this.#key(rel);
    if (!this.#dirty.has(key)) return 0;
    const row = this.#rows.get(key);
    if (!row || row.type !== FILE) return 0;
    if (!this.#writeThrough || !row.path) return 0;
    /* The edit number these bytes are, captured before the await. A second write can land on this
     * row while the PUT is in flight, and clearing the mark on completion would then discard a mark
     * belonging to bytes that never left — one request sent, `close` answering 0, the later write
     * lost. `bytes` is read here too, so the request carries the version this number names. */
    const sending = this.#dirty.get(key);
    const bytes = row.bytes;
    const result = await this.#writeThrough({ path: row.path, bytes });
    if (!result || result.ok !== true) {
      // NAMED, not swallowed. A save that reported success while the file on disk did not change
      // is the worst outcome this feature has; the kernel log is the channel a reader has.
      this.#onFlushFailed(row.path, (result && result.why) || "no reason given");
      return -EIO;
    }
    // cleared only if nothing else edited the row. A newer number means a write landed during the
    // request and the row is still dirty for it — leaving the mark is what makes the next `close`
    // resend rather than report a success those bytes never had.
    if (this.#dirty.get(key) === sending) this.#dirty.delete(key);
    return 0;
  }
}

/**
 * `{ fs, report }`, or a THROW naming the reason — the caller (kernel boot) turns that into a
 * refused mount rather than an empty one. `id` is a key of PROVIDERS, never a URL.
 *
 * `build` IS `readBuildManifest`'s VERDICT AND THE CALLER OWNS THE READ, one per boot. Omitting it
 * is not a quiet opt-out: the default is `MANIFEST_UNASKED`, which reports `manifest-not-read` and
 * verifies nothing, so a caller that forgot reads differently from an origin that has none.
 *
 * `writable` IS THE EPHEMERAL BUILD'S AND DEFAULTS TO FALSE (397). It makes the tree the
 * filesystem's backing store, so a reader can edit any file in the system and get a pristine one
 * back by reloading — the bytes are in memory and nothing is journalled. The DEFAULT is false
 * because a developer tree and the whole registered suite mount `MNT_RO` and assert EROFS; the
 * caller passing `true` is `src/kernel/kernel.mjs`, off `cfg.ephemeral` and off nothing else.
 * `ramMode` is NOT the flag: it is also true for a browser that refused the OPFS sync handle
 * (363), and `--negative patched-no-opfs` forces it inside the suite.
 *
 * `writeThrough` is edit mode, and it is the other polarity entirely. `writable` alone is the
 * EPHEMERAL build's RAM tree — edits that a reload throws away. `writeThrough` is a DEVELOPER
 * tree's: the bytes go back to the origin that served them, so a save lands in the working copy.
 * The two are independent on purpose and the combination that must never ship is
 * `ephemeral + writeThrough`, which would let a published page write to whatever served it;
 * `src/kernel/kernel.mjs` is the one caller and passes it only for a durable volume whose origin
 * answered the capability probe.
 */
export async function mountProvider({
  id, entries = USR_ENTRIES, fetchImpl = fetch, build = MANIFEST_UNASKED, writable = false,
  writeThrough = null,
} = {}) {
  if (!PROVIDERS[id]) throw new FsError("ENODEV", "", `no provider ${JSON.stringify(id)}`);
  if (!entries.length) {
    // A tree with no rows is indistinguishable from a provider that served nothing.
    throw new FsError("EINVAL", "", `provider ${id} has an empty manifest`);
  }

  // THE CAPABILITY PROBE FIRST, against a real object from the manifest, and never downgraded to a
  // warning: a provider that has stopped honouring `Range` must fail before anything is mounted.
  // IT IS RETRIED ON `worthRetrying` AND NOT ON `UNREACHABLE` ALONE. `PROBE.STATUS` covers a 503
  // and a 404 both, so an UNREACHABLE-only rule made object 0 the one row whose transient status
  // refused the mount while the same status on any other row was retried three times (357).
  let retries = 0;
  /* How many objects arrived as A 206 that contradicted itself and had to be refetched whole
   * (385). Separate from `probe.why`, because the probe reads ONE row: a mount whose `entries[0]`
   * was served honestly reports `probe: "ok"` while every other object pays a double transfer. */
  let mangled = 0;
  let probe = await probeProvider(id, entries[0].path, { want: 64, fetchImpl });
  for (let attempt = 1;
    attempt < READ_ATTEMPTS && !probe.ok && probeWorthRetrying(probe);
    attempt += 1) {
    retries += 1;
    await pause(backoffFor(attempt));
    probe = await probeProvider(id, entries[0].path, { want: 64, fetchImpl });
  }
  if (!probe.ok) {
    throw new FsError(probe.why === PROBE.UNREACHABLE ? "EIO" : "ENODEV", entries[0].path,
      `provider ${id} failed its capability probe: ${probe.why} (${probe.detail})`);
  }

  // WHICH BUILD THE BYTES ARE FROM, BEFORE ANY BYTES ARE ACCEPTED (358). An absent, unreadable or
  // unread manifest leaves every row unverified and mounts anyway — the repository has none.
  const rows = build.manifest ? build.manifest.files : null;

  /**
   * What row `i`'s digest says: `null` for a match or a row nothing could check, `{fatal, error}`
   * otherwise. `fatal` stops the sweep; a plain disagreement does NOT — see `mismatches` below.
   *
   * A MISMATCH IS NEVER RETRIED. Measured (358): asking twice during a mixed deploy returns the
   * same mixed state, and the manifest was read once — so an edge that converged on a second ask
   * would disagree with it just as much. It is a configuration fact, like `PROBE.REDIRECTED` (347).
   *
   * A ROW WITH NO MANIFEST ENTRY IS UNVERIFIED, NOT REFUSED. The alternative couples the mount to
   * `scripts/publish.py`'s manifest coverage, which the kernel cannot see; `report.verified` is
   * what makes the gap visible instead of silent.
   */
  const verified = new Array(entries.length).fill(false);
  const digests = canDigest();
  let checked = 0;
  const verifyRow = async (i, bytes) => {
    if (!rows || !digests) return null;
    const want = rows[buildKeyFor(entries[i].path)];
    if (want === undefined) return null;
    checked += 1;
    let got;
    try {
      got = await digestHex(bytes);
    } catch (error) {
      // NAMED, BECAUSE THIS IS THE ONE STEP IN THE LOOP OUTSIDE THE READ'S OWN WRAPPER. A rejecting
      // `crypto.subtle.digest` throws a `DOMException` whose `.code` is 0, so `kernel.mjs`'s
      // `error.code || "EIO"` would report a bare EIO with no path and no hint of a digest.
      return { fatal: true, error: new FsError("EIO", entries[i].path,
        `provider ${id} served ${entries[i].name} and its digest could not be taken: `
        + `${(error && error.message) || error}`) };
    }
    if (got === want) {
      verified[i] = true;
      return null;
    }
    // A read that stopped exactly at the ceiling may be a truncated object rather than a foreign
    // build, and "redeploy" is the wrong instruction for a file that outgrew READ_CEILING. FATAL
    // rather than counted: it is not a claim about builds, so it must not join the tally below.
    if (bytes.length === READ_CEILING) {
      return { fatal: true, error: new FsError("EFBIG", entries[i].path,
        `${BUILD.TRUNCATED}: ${entries[i].name} came back exactly ${READ_CEILING} B and its digest `
        + `disagrees with build ${build.manifest.id}, so it may be truncated rather than foreign`) };
    }
    return { fatal: false, got, want };
  };

  // Then every object, in full. One failure refuses the whole mount, and the LOWEST-INDEXED failure
  // is thrown: the path is in the message, so scheduling must not decide which row it names. Reads
  // already issued are discarded.
  const bytesAt = new Array(entries.length).fill(null);
  const failures = new Array(entries.length).fill(null);
  /**
   * DISAGREEING ROWS, COUNTED RATHER THAN THROWN ON SIGHT, because the count is the only thing that
   * separates two refusals with OPPOSITE remedies: one row straddling a deploy converges on a
   * RELOAD, and a stale or cached manifest makes EVERY row disagree and comes back identical on a
   * reload. Both were the same code, the same path and the same sentence. The sweep was going to
   * read these objects anyway, so finishing it costs nothing a mixed boot was not already paying.
   */
  const mismatches = new Array(entries.length).fill(null);
  let next = 0;
  let failed = false;
  const readWorker = async () => {
    while (!failed) {
      const i = next;
      next += 1;
      if (i >= entries.length) return;
      let bytes = null;
      try {
        bytes = await readRetrying(id, entries[i].path,
          { fetchImpl, onRetry: () => { retries += 1; }, onMangled: () => { mangled += 1; } });
      } catch (error) {
        failures[i] = new FsError(error.code || "EIO", entries[i].path,
          `provider ${id} could not serve ${entries[i].name}: ${error.message}`);
        failed = true;
        continue;
      }
      const verdict = await verifyRow(i, bytes);
      if (verdict && verdict.fatal) {
        failures[i] = verdict.error;
        failed = true;
        continue;
      }
      if (verdict) {
        mismatches[i] = verdict;
        continue;
      }
      bytesAt[i] = bytes;
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, entries.length) },
    () => readWorker()));
  // A READ FAILURE WINS OVER A TALLY. It stopped the sweep, so the mismatch count below would be
  // over however many rows happened to finish — a number that says nothing.
  const firstFailure = failures.find(Boolean);
  if (firstFailure) throw firstFailure;

  /* THE REFUSAL SAYS WHICH WORLD IT IS, because the remedies are opposite (see `mismatches`).
   * `checked` is the denominator and not `entries.length`: a row with no manifest entry was never
   * compared, so counting it would dilute "every row disagrees" into "most of them". */
  const firstMismatch = mismatches.findIndex(Boolean);
  if (firstMismatch !== -1) {
    const count = mismatches.reduce((n, m) => n + (m ? 1 : 0), 0);
    const all = count === checked;
    const row = mismatches[firstMismatch];
    // ONE DERIVATION FOR THE SENTENCE AND THE FIELD. Two would be two things able to disagree
    // about which world a reader is in, which is the defect this verdict exists to end.
    const fault = all ? BUILD.ALL_MISMATCH : BUILD.MISMATCH;
    const error = new FsError("ESTALE", entries[firstMismatch].path,
      `${fault}: ${count} of ${checked} checked row(s) `
      + `disagree with build ${build.manifest.id} — ${entries[firstMismatch].name} digests `
      + `${row.got} and the manifest names ${row.want}. `
      + (all
        ? "EVERY row disagrees, so the manifest is the odd one out and a reload fetches the same "
          + "one: the manifest is stale or cached, not the objects (358)"
        : "Some rows agree, so this mount read more than one build and a reload lands inside "
          + "one (358)"));
    // The verdict and the counts ride the error too: a reader deciding between reload and purge
    // must not have to parse the sentence (357's rule about a status). `buildFaultOf` is what
    // carries them past `kernel.mjs`'s catch.
    error.buildFault = fault;
    error.mismatched = count;
    error.checked = checked;
    throw error;
  }

  /* In manifest order: the reads landed in whatever order the network gave them.
   *
   * THE MODE IS THE ROW'S, defaulting to the executable one: see DEFAULT_MODE. The write bit is
   * the MOUNT's and is added by `ProviderTree`, once (397). */
  const tree = new ProviderTree(
    entries.map((entry, i) => ({
      name: entry.name, bytes: bytesAt[i], mode: entry.mode ?? DEFAULT_MODE,
      // the provider path, carried onto the row. Edit mode writes an object back by the path it
      // was read from, and `entries` is parallel to the tree only here — once `lookup` has
      // normalized a name there is no index left to recover it from.
      path: entry.path,
    })),
    { writable, writeThrough },
  );

  // WHICH WORLD THE VERIFICATION IS IN, and never a claim it did not earn: `VERIFIED` needs every
  // row, so one unmatched row reads `PARTIAL` and a manifest nobody could digest reads `NO_DIGEST`.
  const verifiedCount = verified.reduce((n, ok) => n + (ok ? 1 : 0), 0);
  let buildWhy = build.why;
  if (build.manifest) {
    if (!digests) buildWhy = BUILD.NO_DIGEST;
    else buildWhy = verifiedCount === entries.length ? BUILD.VERIFIED : BUILD.PARTIAL;
  }

  /* ONE OBJECT IN THREE PLACES, which `SynthFS`'s own `mut` docstring requires: the reader, the
   * lister and the store have to be the same tree or a write lands where no read can see it. */
  const fs = new SynthFS({
    name: "provider",
    lookup: (rel) => tree.lookup(rel),
    list: (rel) => tree.list(rel),
    mutErrno: "EROFS",
    mut: writable ? tree : null,
  });
  return {
    fs,
    report: {
      provider: id,
      entries: entries.length,
      bytes: tree.byteCount(),
      // DATA FOR A GATE, beside `store`/`storeWhy` (364): a writable `/usr` and a read-only one are
      // the same desktop, so a check has no other way to tell the two builds apart.
      writable,
      // and edit mode is A third world, not a shade of `writable`. A RAM-writable ephemeral build
      // and a write-through developer tree both report `writable: true` and behave oppositely on
      // reload, so a gate reading only that flag cannot tell them apart.
      writeThrough: writeThrough !== null,
      probe: probe.why,
      contentRange: probe.contentRange,
      // THIS MOUNT'S PROBE AND READS, AND NOT THE MANIFEST'S. The manifest is read once for the
      // boot, so its retries ride `readBuildManifest`'s verdict and are reported once beside it.
      retries,
      mangled,
      build: buildWhy,
      buildId: build.manifest ? build.manifest.id : null,
      buildDetail: build.detail,
      verified: verifiedCount,
    },
  };
}
