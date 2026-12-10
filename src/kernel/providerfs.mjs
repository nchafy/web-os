// `/usr`: a read-only filesystem whose bytes come from a provider. THE MOUNT IS ATOMIC — every
// object is read by range at boot and only then is the filesystem built, so a provider at a 404
// fails the mount loudly instead of serving an empty `/usr` (MILESTONES.md M3, control 2). So
// `/usr` costs its whole size in memory, which is not a design for a large read-only volume.

import { SynthFS, relParts } from "./synth.mjs";
import { DIR, FILE, FsError } from "../fs/vfs.mjs";
import { probeProvider, readRange, PROBE, PROVIDERS } from "./providers.mjs";

/**
 * The mode a row gets when it does not name one: read and EXECUTE, no write.
 *
 * THE X BIT IS WHAT MAKES `/usr/bin` RUNNABLE, and M10 is why the default is no longer the only
 * mode. `SYS_spawn` asks for execute permission (`src/kernel/exec.mjs`), so a row without it
 * cannot be run — which is exactly right for a data file and exactly wrong for a program. Until
 * M10 every row was a program and the distinction could not be observed; a critic pointed out that
 * `/usr/share/logo.png` had become spawnable, and that the comment on `USR_ENTRIES` claimed the
 * opposite.
 */
const DEFAULT_MODE = 0o555;

/** A data file: readable, NOT executable. `spawn` on one is -EACCES, which is the refusal
 *  `USR_ENTRIES` promises for a file that is not a program. */
export const DATA_MODE = 0o444;

/** The committed `/usr` layout: a name in the mount, and the provider path it comes from. A new
 *  file is a row here and nothing below. */
export const USR_ENTRIES = Object.freeze([
  Object.freeze({ name: "lib/syscall.mjs", path: "src/libos/syscall.mjs" }),
  Object.freeze({ name: "lib/process.mjs", path: "src/libos/process.mjs" }),
  Object.freeze({ name: "include/abi.mjs", path: "src/abi.mjs" }),
  // THE MOUNT NAME HAS NO EXTENSION and the provider path does: `ls` must not require knowing the
  // implementation language. Mode comes from the mount: 0o555 for a PROGRAM and 0o444 for a DATA
  // FILE, which is what makes `SYS_spawn`'s execute check (src/kernel/exec.mjs) pass here and fail
  // on the `share/` rows below. The per-row mode exists because M10 added the first data files and
  // a critic found `spawn /usr/share/logo.png` fetching 146 bytes of PNG to evaluate as a module.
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
  /* THE CORE UTILITIES, added when a reader found `mkdir: command not found` at a prompt on a
   * desktop that could already drag a window to a screen edge. Every one of them is a program over
   * the path group `src/abi.mjs` has had since M3 — `mkdir`, `rmdir`, `unlink`, `rename`, `link`,
   * `stat`, `chmod`, `truncate`, `statfs` — so nothing below the ABI changed to add them.
   *
   * WHAT IS NOT HERE AND WHY: `touch` cannot set a timestamp (there is no `utimes` call), and
   * `pwd` reads `/proc/<pid>/cwd` because there is no `getcwd`. Both say so in their own files
   * rather than pretending. */
  Object.freeze({ name: "bin/mkdir", path: "src/bin/mkdir.mjs" }),
  Object.freeze({ name: "bin/rmdir", path: "src/bin/rmdir.mjs" }),
  Object.freeze({ name: "bin/rm", path: "src/bin/rm.mjs" }),
  Object.freeze({ name: "bin/cp", path: "src/bin/cp.mjs" }),
  Object.freeze({ name: "bin/mv", path: "src/bin/mv.mjs" }),
  Object.freeze({ name: "bin/touch", path: "src/bin/touch.mjs" }),
  /* `oldhome` IS A MIGRATION TOOL AND IT IS IN THE BASE ON PURPOSE. `/Users/Default` was the session
   * tree's name until M26; the seed runs once per volume and constraint 28 forbids installing over
   * an edited tree, so a volume made before the rename still carries it — and a reader on such a
   * volume needs the command that moves it to be a program the base already has, not one they would
   * have to install into the tree they are trying to consolidate. It is the only program here that
   * refuses rather than overwrites by DESIGN (constraint 311) and the kernel's boot report is what
   * tells a reader to run it (`legacyTree` in src/kernel/seed.mjs). */
  Object.freeze({ name: "bin/oldhome", path: "src/bin/oldhome.mjs" }),
  /* `pkg` SHIPS WITH THE BASE AND CANNOT BE INSTALLED BY ITSELF, which is the same reason `dpkg`
   * is part of a Debian base system rather than a package a reader fetches: the thing that unpacks
   * packages has to exist before any package does. */
  Object.freeze({ name: "bin/pkg", path: "src/bin/pkg.mjs" }),
  Object.freeze({ name: "bin/pwd", path: "src/bin/pwd.mjs" }),
  Object.freeze({ name: "bin/stat", path: "src/bin/stat.mjs" }),
  Object.freeze({ name: "bin/df", path: "src/bin/df.mjs" }),
  Object.freeze({ name: "bin/tail", path: "src/bin/tail.mjs" }),
  Object.freeze({ name: "bin/sort", path: "src/bin/sort.mjs" }),
  Object.freeze({ name: "bin/uniq", path: "src/bin/uniq.mjs" }),
  /* M15: EVERY PROCESS, WHAT IT IS DOING, AND WHAT IT HAS COST. A userland client of `/proc`
   * with no privilege — the same files `ps` reads — which is the point of it being a program: a
   * task manager that needed a capability would be evidence the boundary leaks. It has no CPU
   * column and says why on its own face (there is no scheduler here). */
  Object.freeze({ name: "bin/taskmgr", path: "src/bin/taskmgr.mjs" }),
  // `yes` is the system's only endless source, so it is what makes `yes | head -1` expressible.
  Object.freeze({ name: "bin/yes", path: "src/bin/yes.mjs" }),
  Object.freeze({ name: "bin/term", path: "src/bin/term.mjs" }),
  Object.freeze({ name: "bin/winopen", path: "src/bin/winopen.mjs" }),
  Object.freeze({ name: "bin/paint", path: "src/bin/paint.mjs" }),
  Object.freeze({ name: "bin/editor", path: "src/bin/editor.mjs" }),
  // M10: the clipboard from a prompt, a drag SOURCE and a drop TARGET.
  Object.freeze({ name: "bin/clip", path: "src/bin/clip.mjs" }),
  Object.freeze({ name: "bin/files", path: "src/bin/files.mjs" }),
  Object.freeze({ name: "bin/imgview", path: "src/bin/imgview.mjs" }),
  // M14: the process behind the desktop and the start menu. It is in `/usr/bin` like everything
  // else because it IS like everything else — one window, the same syscalls, no privilege — and
  // because the start menu is a listing of this directory, so it has to be here to be startable
  // from a prompt at all.
  Object.freeze({ name: "bin/desktop", path: "src/bin/desktop.mjs" }),
  /* `/usr/share`: THE FIRST DATA FILES IN THIS FILESYSTEM, and M10 is why they exist. A typed
   * clipboard has nothing to prove against text a program made up — the claim is that bytes of a
   * format nothing here can decode (a PNG) cross two processes untouched, and that an image a
   * display list CAN draw arrives as pixels rather than as a path. Both need a real file.
   *
   * The mount name keeps its extension where `bin/` drops it, because an extension is how a
   * userland program picks a format (`std.formatForPath`) and `bin/ls` must not have to know a
   * language to run a program. */
  Object.freeze({ name: "share/logo.png", path: "src/share/logo.png", mode: DATA_MODE }),
  Object.freeze({ name: "share/logo.rgba", path: "src/share/logo.rgba", mode: DATA_MODE }),
  Object.freeze({ name: "share/readme.txt", path: "src/share/readme.txt", mode: DATA_MODE }),
  /* THE SAMPLE PACKAGE, AND IT IS `DATA_MODE` FOR THE REASON THAT MODE EXISTS: a `.deb` is bytes
   * `pkg` reads, never a program the kernel runs. It carries `usr/bin/hello`, which is NOT in
   * `USR_ENTRIES` — so `hello` cannot run on a fresh volume, and that is what makes installing it
   * a measurement rather than a demonstration. Install media, served read-only like the base.
   *
   * IN `share/archives/` AND NOT LOOSE IN `share/`, which is where apt keeps the packages it has
   * fetched (`/var/cache/apt/archives`) and is also what keeps this from breaking a check. A `.deb`
   * directly under `share/` sorts FIRST — ahead of `logo.png` — so it shifted every row of the
   * directory `www/m10.html` drags out of, and m10 then dragged the wrong file at the right
   * pixel. That is the drift CLAUDE.md's single-source-of-truth table warns about, arriving
   * through a new FILE rather than a new formula. */
  Object.freeze({
    name: "share/archives/hello_1.0-1.deb",
    path: "src/share/archives/hello_1.0-1.deb",
    mode: DATA_MODE,
  }),
  /* `skel/`: WHAT A NEW READER'S HOME STARTS WITH, which is `/etc/skel`'s job on Linux — files
   * copied into a home directory at the moment it is CREATED, and never again. `desktop`
   * copies `skel/Desktop` into `${sessionDir}/Desktop` only when its own `mkdir` made that
   * directory, so a reader who deleted a shortcut does not get it back (constraint 28).
   *
   * `DATA_MODE` FOR THE REASON THAT MODE EXISTS: a `.desktop` entry is bytes a program READS. Its
   * `Exec` names a program in `/usr/bin`, and the thing that must be executable is the program, not
   * the file that names it — a 0o555 entry would be spawnable, and spawning an INI file evaluates
   * it as a module.
   *
   * THERE IS NO `Terminal` ENTRY, and that is a refusal rather than an omission: the desktop's
   * terminal row carries the desktop's OWN park ceiling (`desktop -c`, which `www/shell.mjs` always
   * passes), and an `Exec` here could only hold a constant. It stays a published row.
   *
   * AND SINCE M26 TWO ENTRIES ARE LEFT, AND BOTH ARE REALLY LAUNCHER.
   * `computer.desktop`, `home.desktop` and `programs.desktop` named LOCATIONS — `/`, the session's
   * tree and `/usr/bin` — and freedesktop reserves `.desktop` for a launcher, an `Exec=` with
   * arguments, while a shortcut to a location is a plain symlink. They are symlinks now, created by
   * `src/bin/desktop.mjs`'s `linkSkelDesktop` under the same once-only `mkdir` gate this copy runs
   * under. **THEY COULD NOT BE ROWS HERE**, measured: `src/kernel/synth.mjs`'s `lstat` THROWS EIO
   * on a LINK node by design, and `src/kernel/seed.mjs`'s `walkBase` refuses the whole seed over
   * anything that is neither a directory nor a regular file — so a `skel/Desktop/Computer` row is
   * not expressible and userland creating them is the answer the brief for that slice named.
   *
   * `recycle-bin.desktop` STAYS, and it is the entry the extension exists for: `Exec=files --bin`
   * is a program and an argument. A symlink to the Bin would DANGLE on a fresh volume — the Bin is
   * created by the first delete and `src/bin/files.mjs` treats an absent one as empty — and its
   * path's one definition is in that program, which `src/bin/desktop.mjs` cannot import
   * (`PROGRAM_IMPORTS`). Both reasons are in `SKEL_LINKS`' own header.
   *
   * **AND `programs.desktop` STAYS TOO, THOUGH THE REASON IT STAYED HAS SINCE BEEN REMOVED.**
   * It was made a symlink to `/usr/bin` and the icon came out as a generic PAGE on the real
   * desktop. At a real prompt: the link existed (`lrwxrwxrwx ... 8 Programs`) and `ls
   * ~/Desktop/Programs` answered **ENOENT** while `ls /usr/bin` listed, because `src/fs/vfs.mjs`
   * spliced a target back into the path and kept resolving INSIDE ITS OWN TREE, where `/usr/bin`
   * does not exist. `Computer` -> `/` and `Home` -> the session tree both stay on dev 1 and both
   * resolved, which is why only this one was wrong — and why LOOKING at the desktop is what found
   * it (`docs/PRACTICES.md` P12).
   *
   * **RESOLUTION CROSSES MOUNTS NOW** (constraint 329, rewritten as a fixed defect): an absolute
   * target is handed to `walkCrossings` and re-routed through the mount table, so a symlink to
   * `/usr/bin` lists `/usr/bin`. **SO THIS ROW IS A LAUNCHER BY CHOICE AND NO LONGER BY
   * NECESSITY**, and making it a symlink is a separate change to what the desktop ships rather
   * than a consequence of the filesystem: it needs the icon, the Firefox gate and `check_landing`
   * looked at together, and this file's three remaining entries are not that slice's subject.
   *
   * A FIFTH TOP-LEVEL DIRECTORY AND NOT A ROW UNDER `share/`, AND THE REASON IS MEASURED. In
   * `share/` it costs `/usr/share` a listing row, and that directory is sampled by two registered
   * checks: `www/m10.html` drags a file out of it by name, and `www/m23.html` reads a THUMBNAIL'S
   * PIXELS out of it in Large icons, where the window shows one lane-row of three cells
   * (`viewBox` y 50..175, `itemBox` row 2 at y 190). `skel` sorts between `archives` and
   * `logo.png` — directories first — so `logo.rgba` moved from cell 2 to cell 3 and left the clip:
   * `check_m23` read 9 sampled pixels where the clause wants 12, measured. `skel` is install-media
   * template data rather than shared data, so `share/` was never its shelf; `/etc/skel` is Linux's
   * and there is no `/etc` here, which makes the top of the base the nearest analogue. The home is
   * meant to be a copy of the base (D40), so `~/skel` beside `~/share` is that design and not
   * clutter. */
  /* `doc/`: WHERE A PROGRAM'S KEYS ARE WRITTEN DOWN, as files a reader can open.
   *
   * `std.DOC_DIR`/`docPathFor` IS THE OTHER SIDE OF THESE PATHS, and the two cannot be one constant
   * for `HOME_DIR`'s reason: a process may not import kernel code. `check_landing` pairs the sets —
   * every `doc/*` row here against every `/usr/bin` program whose source calls `docPathFor` — so a
   * row with no caller, or a caller with no row, says which program is missing which half.
   *
   * `DATA_MODE` FOR THE REASON THAT MODE EXISTS: documentation is bytes a reader READS, never a
   * program the kernel runs. `spawn /usr/doc/editor.txt` must refuse rather than evaluate prose as
   * a module, which is the defect a critic found for `/usr/share/logo.png`.
   *
   * A FIFTH TOP-LEVEL DIRECTORY AND NOT A ROW UNDER `share/`, which is exactly the decision `skel/`
   * made two paragraphs down and for the measured reason recorded there: a row under `/usr/share`
   * shifts that directory's listing, and `www/m10.html` drags a file out of it BY NAME while
   * `www/m23.html` reads a thumbnail's PIXELS out of it in Large icons. `doc` sorts between
   * `archives` and `logo.png` — directories first — so a row here would move `logo.rgba` out of the
   * clip the same way `skel` did. */
  Object.freeze({ name: "doc/editor.txt", path: "src/doc/editor.txt", mode: DATA_MODE }),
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
  /* `icons/`: M26's ARTWORK, AND IT IS WHY A DESKTOP ICON IS A PICTURE RATHER THAN A RECTANGLE.
   *
   * A process draws by sending a display list and the display list has no path op, so
   * `src/wm/icons.mjs`'s SVG cannot be reached from inside `files` — and M25 made the desktop a
   * `files` process (D43), which is when every icon silently became `glyph()`'s notched page.
   * `DL_BLIT` names a data object made of a DECODED IMAGE (317, 319, D42), so the artwork has to be
   * a file in the base. `scripts/mkicons.py` is where the shapes live; the PNGs are its output and
   * `--check` is the drift gate, because a committed binary has no diff.
   *
   * A SIXTH TOP-LEVEL DIRECTORY AND NOT A ROW UNDER `share/`, WHICH IS THE `skel/` DECISION ABOVE
   * APPLIED AGAIN AND FOR ITS MEASURED REASON: a directory under `share/` shifts that listing, and
   * `www/m10.html` drags a file out of it BY NAME while `www/m23.html` reads a thumbnail's pixels
   * out of it BY CELL INDEX. The Icon Theme Specification's own directory is
   * `$XDG_DATA_DIRS/icons`, so this keeps the NAME and moves the PLACE — `src/libos/std.mjs`'s
   * `ICON_ART_DIR` carries that departure where a reader meets it.
   *
   * `DATA_MODE` FOR THE REASON THAT MODE EXISTS: a PNG is bytes a program READS, and a 0o555 image
   * is spawnable — which is the exact defect a critic found when `/usr/share/logo.png` became
   * executable. */
  Object.freeze({ name: "icons/generic.png", path: "src/icons/generic.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/folder.png", path: "src/icons/folder.png", mode: DATA_MODE }),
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
  Object.freeze({
    name: "icons/user-trash.png", path: "src/icons/user-trash.png", mode: DATA_MODE,
  }),
  /* `doc/`: WHAT A PROGRAM USED TO SAY ON ITS OWN FACE.
   *
   * `taskmgr` drew a legend of keybindings under its table and printed three more lines of
   * description at a prompt; `files` printed six. That is documentation, and documentation on a
   * view competes with the data for the room the data needs — so it is a FILE a reader opens, and
   * a program says only where the file is (`src/libos/std.mjs`'s `docPathFor`).
   *
   * `DATA_MODE` FOR THE REASON THAT MODE EXISTS: help text is bytes a program READS, and a 0o555
   * text file is spawnable — which is the exact defect a critic found when `/usr/share/logo.png`
   * became executable.
   *
   * A SEVENTH TOP-LEVEL DIRECTORY AND NOT A ROW UNDER `share/`, WHICH IS `skel/`'s AND `icons/`'
   * DECISION APPLIED A THIRD TIME AND FOR THEIR MEASURED REASON: a directory under `share/` sorts
   * ahead of the files and shifts that listing, which `www/m10.html` samples BY NAME and
   * `www/m23.html` BY CELL INDEX. FHS's own place is `/usr/share/doc` and its own name is `doc`;
   * `src/libos/std.mjs`'s `DOC_DIR` carries that departure where a reader meets it, as
   * `ICON_ART_DIR` does for the artwork. */
  Object.freeze({ name: "doc/files.txt", path: "src/doc/files.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/taskmgr.txt", path: "src/doc/taskmgr.txt", mode: DATA_MODE }),
]);

/** `/bench`, mounted ONLY under a bench boot (src/kernel/kernel.mjs). `SYS_spawn` loads from the
 *  filesystem, and M4's and M4b's orchestrators spawn their stages BY PATH. */
export const BENCH_ENTRIES = Object.freeze([
  Object.freeze({ name: "m4-fs/program.mjs", path: "bench/m4-fs/program.mjs" }),
  Object.freeze({ name: "m4b-fs/program.mjs", path: "bench/m4b-fs/program.mjs" }),
  Object.freeze({ name: "m5-sh/program.mjs", path: "bench/m5-sh/program.mjs" }),
  Object.freeze({ name: "m6-realm/program.mjs", path: "bench/m6-realm/program.mjs" }),
]);

/** The manifest declares no sizes, so each object is read up to this and the real length is
 *  whatever came back. */
const READ_CEILING = 1024 * 1024;

/**
 * `{ fs, report }`, or a THROW naming the reason — the caller (kernel boot) turns that into a
 * refused mount rather than an empty one. `id` is a key of PROVIDERS, never a URL.
 */
export async function mountProvider({ id, entries = USR_ENTRIES, fetchImpl = fetch } = {}) {
  if (!PROVIDERS[id]) throw new FsError("ENODEV", "", `no provider ${JSON.stringify(id)}`);
  if (!entries.length) {
    // A tree with no rows is indistinguishable from a provider that served nothing.
    throw new FsError("EINVAL", "", `provider ${id} has an empty manifest`);
  }

  // THE CAPABILITY PROBE FIRST, against a real object from the manifest, and never downgraded to a
  // warning: a provider that has stopped honouring `Range` must fail before anything is mounted.
  const probe = await probeProvider(id, entries[0].path, { want: 64, fetchImpl });
  if (!probe.ok) {
    throw new FsError(probe.why === PROBE.UNREACHABLE ? "EIO" : "ENODEV", entries[0].path,
      `provider ${id} failed its capability probe: ${probe.why} (${probe.detail})`);
  }

  // Then every object, in full. One failure refuses the whole mount.
  const files = new Map();
  for (const entry of entries) {
    let bytes;
    try {
      bytes = await readRange(id, entry.path, 0, READ_CEILING, { fetchImpl });
    } catch (error) {
      throw new FsError(error.code || "EIO", entry.path,
        `provider ${id} could not serve ${entry.name}: ${error.message}`);
    }
    // THE MODE IS THE ROW'S, defaulting to the executable one: see DEFAULT_MODE.
    files.set(`/${entry.name}`, { bytes, mode: entry.mode ?? DEFAULT_MODE });
  }

  // The directories the manifest implies: `/usr/lib/syscall.mjs` means `/usr/lib` exists, and a
  // mount serving the file without the directory breaks `ls` and every path walk.
  const dirs = new Set(["/"]);
  for (const rel of files.keys()) {
    const parts = relParts(rel);
    for (let i = 1; i < parts.length; i += 1) dirs.add(`/${parts.slice(0, i).join("/")}`);
  }

  const lookup = (rel) => {
    const key = rel === "/" ? "/" : rel.replace(/\/+$/, "");
    if (dirs.has(key)) return { type: DIR, mode: 0o555 };
    const row = files.get(key);
    if (!row) return null;
    // NO WRITE BIT EITHER WAY, so the bits agree with the MNT_RO mount rather than inviting a
    // write it refuses. The X bit is the row's.
    return { type: FILE, content: row.bytes, mode: row.mode };
  };

  const list = (rel) => {
    const key = rel === "/" ? "/" : rel.replace(/\/+$/, "");
    if (!dirs.has(key)) return null;
    const depth = relParts(key).length;
    const names = new Set();
    for (const path of [...files.keys(), ...dirs]) {
      if (path === key) continue;
      const parts = relParts(path);
      if (parts.length !== depth + 1) continue;
      if (depth > 0 && !path.startsWith(`${key}/`)) continue;
      names.add(parts[depth]);
    }
    return [...names].sort();
  };

  const fs = new SynthFS({ name: "provider", lookup, list, mutErrno: "EROFS" });
  return {
    fs,
    report: {
      provider: id,
      entries: entries.length,
      bytes: [...files.values()].reduce((n, row) => n + row.bytes.length, 0),
      probe: probe.why,
      contentRange: probe.contentRange,
    },
  };
}
