// `desktop`: the process behind the desktop and the start menu.
//
// The contract this program is written against is in src/bin/true.mjs.
//
// THIS IS M14's HEADLINE AS A PROGRAM YOU CAN RUN, and the thing it demonstrates is that the shell
// is DATA from a process rather than a page's hard-coded list. It opens one window, takes the
// `WROLE_DOCK` role, reads the filesystem, and publishes what it found as rows: the programs in
// `/usr/bin` flagged for the start menu, the jump lists, the tray and its pins. The page draws
// those rows as menu entries, and when one is activated the kernel queues a `WEV_ITEM` on this
// window's own fd — so this program decides what opening something means.
//
// WHY THAT DIVISION. A start-menu row needs a label and a picture the page can draw, and the page
// cannot read a filesystem. The row is the seam: `docs/DECISIONS.md` D39.
//
// M25: THE DESKTOP'S ICONS ARE NO LONGER THIS PROGRAM'S, AND THE ROLE MOVED WITH THEM.
// `files --desktop` holds `WROLE_DESKTOP` and draws `${sessionDir}/Desktop` onto a kernel-owned
// surface with its own grid (D43). This process keeps `WROLE_DOCK` — EWMH's
// `_NET_WM_WINDOW_TYPE_DOCK`, a window that exists to publish rows and renders nothing, which is
// why `src/wm/aero.mjs` gives `.is-dock` `display: none` rather than an opacity. The two are
// DIFFERENT EWMH TYPES on different clients and always were; sharing one role is what made the
// switchover a conflict (see `MILESTONES.md` §M25).
//
// IT STILL PUBLISHES `WITEM_DESKTOP` ROWS AND THEY ARE STILL DRAWN — by `src/wm/taskbar.mjs`, as
// the start menu's right-hand places column. The flag names a PLACE a row may appear, and the
// desktop's icon grid stopped being one of them; the column did not.
//
// M20: THE RIGHT-CLICK MENU OVER BARE DESKTOP IS THIS PROGRAM'S TOO, raised with `win_menu` and
// drawn by the shell. It is the same division one moment later — the rows are the item record
// `encodeWinItems` already defines, the page draws the popup because `.window-body` is
// `overflow: hidden` and a menu must extend past the frame, and the choice comes back as a
// `WEV_ITEM` carrying `WITEM_CONTEXT`. A DISMISSAL comes back too, as a negative index read by
// `itemAt`: a program that raised a menu and was never told it closed holds a mode for ever.
//
// THAT MENU IS STILL UNREACHABLE, AND M25 CHANGED THE REASON RATHER THAN REMOVING IT. A dock window
// is `display: none`, so it receives no browser event of any kind and `#wirePointer` is wired on a
// SURFACE only — this process gets no `WEV_POINTER` and `raiseMenu` below is never called. What
// moved is who owns the gesture: the menu over bare desktop is now `files --desktop`'s, raised with
// `win_menu` from a real `WEV_POINTER` on its own surface, which is the route M20 built and the
// page-side view used to stand in for. The rows, the dismissal handling and the kernel path here
// are correct and exercised by `files` in `www/m20.html`; nothing in `src/bin/` can give a
// `display: none` window a pointer. Stated rather than left to be rediscovered.
//
// WHAT IT DOES NOT DO, stated here rather than discovered: it does not watch the filesystem. There
// is no inotify in this ABI, so the desktop is re-read when a reader asks for it — the `Refresh`
// row in the start menu — and not when something changes underneath.
//
// M22: THE TASKBAR'S PINS AND THE TRAY'S ONE ICON ARE ROWS TOO, which is the same division at the
// one piece of chrome that had none. A pinned button is not a row of its own — it is `WITEM_TRAY`
// set on the program's existing start-menu row (see `PINS_LEAF`) — and the tray's icon is
// `WITEM_TRAY` alone. The shell cannot pin anything, because it renders rows it was published and
// decides nothing about what they are (D39), so the pin GESTURE is a start-menu row this process
// acts on by writing its own list.

import {
  WITEM_LABEL_MAX, WIN_ITEM_CAP,
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE, ENOENT, EPERM,
  O_WRONLY, O_CREAT, O_TRUNC, O_EXCL,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_STATE, WEV_ITEM,
  WROLE_DOCK, WITEM_DESKTOP, WITEM_MENU, WITEM_JUMP, WITEM_CONTAINER, WITEM_SEPARATOR,
  WITEM_CONTEXT, WITEM_TRAY, WPTR_DOWN, pointerAt, itemAt,
  WICON_COMPUTER, WICON_FOLDER, WICON_TERMINAL,
  DT_DIR, DT_LNK, S_IFMT, S_IFDIR,
} from "/src/abi.mjs";

const NAME = "desktop";

/**
 * Where a reader's own files live, UNDER THE SESSION'S TREE: `${std.sessionDir}/Desktop`. Created
 * if it is missing, and populated from the base's skel in THAT CASE ONLY — see `ensureDeskDir`,
 * which carries the once-only rule. A desktop that re-made its own icons would be a desktop that
 * disagreed with the filesystem.
 *
 * IT WAS A BARE `/desktop`, which was `docs/PLAN-SHELL.md` §7.3's proposal and predates D40. With
 * the whole base copied into the volume a home-shaped tree is expressible, and a directory at the
 * volume root beside it is a second place a reader's files could be. The seed creates no `Desktop`
 * — it copies the base and invents nothing — so this program still makes its own, which is why the
 * mkdir above is unchanged.
 *
 * ON A VOLUME WITH NO SESSION TREE it is under the read-only base, the mkdir is REFUSED by name in
 * `account.refusals`, and nothing is copied. That world now has ONE desktop row — the terminal,
 * which is the only shortcut still invented here — where it used to have five, because the other
 * four are files and there is nowhere to put them. The start menu, the jump lists and the tray are
 * unaffected: they are rows about `/usr/bin`, which is mounted either way.
 *
 * It is resolved inside `run` and not here, because the answer is a `stat` and a module body holds
 * no `env`.
 *
 * THE LEAF NAME MOVED TO `src/libos/std.mjs` IN M25 and is `std.DESK_LEAF`, with `std.desktopDir`
 * the one function that joins it. `files --desktop` draws this directory (D43), so it is the second
 * reader — and that is the condition `CLAUDE.md`'s table sets for a constant leaving a program.
 */

/**
 * The mode a copied shortcut gets. 0o644 AND NOT THE BASE'S 0o444: the copy is the READER'S file
 * from the moment it lands, and one they could not rename, edit or delete would be a shortcut the
 * desktop owned rather than one they put there.
 *
 * The SUFFIX is `std.DESKTOP_ENTRY_EXT`, because three readers test for it.
 */
const DESK_ENTRY_MODE = 0o644;

/** Where the programs are. The start menu is a listing of this directory, so a program added to
 *  `src/kernel/providerfs.mjs`'s manifest appears in the menu with no change here. */
const BIN_DIR = "/usr/bin";

/**
 * M26. THE SHORTCUTS THAT ARE **LOCATIONS A SYMLINK CAN REACH**, AND WHY THEY ARE NOT FILES OF INI.
 *
 * The owner's words: *"these `.desktop` extensions should just be links to the actual
 * folder/process, not a different extension"*. The spec agrees — freedesktop reserves `.desktop`
 * for LAUNCHERS, an `Exec=` line with arguments, while a shortcut to a location is a plain symlink
 * — and this repository already prefers a symlink for exactly this reason: `vfs.symlink` stores its
 * target verbatim in ONE journal record under that record's CRC-32, where a file of bytes carries
 * no integrity field at all (constraint 309, the Recycle Bin's own origin record).
 *
 * THEY ARE CREATED HERE AND NOT SERVED BY THE BASE, AND THAT IS MEASURED. `src/kernel/synth.mjs`'s
 * `lstat` **throws EIO** on a LINK node by deliberate design — *"a generated filesystem grew a
 * symlink but resolution was never taught to follow one"* — and `src/kernel/seed.mjs`'s `walkBase`
 * puts anything that is neither a directory nor a regular file into `found.skipped`, which refuses
 * the WHOLE seed. So a `skel/Desktop/Computer` row in `USR_ENTRIES` is not expressible, and the
 * skel copy creating them is the answer: it already runs under the once-only `mkdir` gate, which is
 * the condition `/etc/skel` uses and the only one under which this program may write where a
 * reader's files go.
 *
 * `target` IS A FUNCTION OF THE SESSION and not a string, because one of the two IS the session's
 * own tree and `sessionDir` is a `stat` resolved per publish. `/` needs nothing.
 *
 * **TWO ROWS AND NOT THREE: `Programs` CANNOT BE A SYMLINK, AND THAT WAS MEASURED AFTER IT WAS.**
 * It was `-> BIN_DIR`, and the desktop drew it as a generic PAGE. At a real prompt the link was
 * there — `lrwxrwxrwx 1 0 0 8 Programs` — and `ls ~/Desktop/Programs` answered **ENOENT** while
 * `ls /usr/bin` listed. **A SYMLINK WHOSE TARGET CROSSES A MOUNT POINT DOES NOT RESOLVE IN THIS
 * ABI** (constraint 329): `/usr` is a separate filesystem (`provider /usr ro dev=5`), the link
 * lives on `opfs / rw dev=1`, and `src/fs/vfs.mjs` splices a target back into the path and goes on
 * resolving inside ITS OWN tree, which has no `/usr`. Both rows below stay on dev 1 and both
 * resolve. So `programs.desktop` keeps its `Exec=files /usr/bin`, which is a launcher the spec is
 * happy with, and teaching resolution to cross a mount is a change to the kernel's path walk that
 * this slice does not own.
 *
 * THE RECYCLE BIN IS NOT HERE EITHER, AND THAT IS A DECISION WITH TWO REASONS. It stays
 * `src/skel/Desktop/recycle-bin.desktop` — a real launcher by the spec's own definition, `Exec`
 * plus an argument — and a symlink to it would **DANGLE on a fresh volume**: the Bin directory is
 * created by the first delete, and `src/bin/files.mjs` deliberately treats an absent Bin as an
 * empty one. A shortcut whose target does not exist until the reader deletes something is worse
 * than a launcher. Windows 7's Recycle Bin is not a file either. **AND THE SECOND REASON IS THE
 * TRUST BOUNDARY**: a symlink needs a literal target, the Bin's path has one definition in
 * `src/bin/files.mjs`'s `FILES_METRICS`, and this program cannot import it — `PROGRAM_IMPORTS` in
 * `src/kernel/exec.mjs` is `["/src/abi.mjs"]` and nothing else, so moving that constant to
 * `src/libos/std.mjs` would need an entry in M6's allowlist. That was asked and the answer was NO:
 * the allowlist's value is that every addition is a reviewed decision, and a desktop shortcut's
 * target is not worth spending it on.
 */
const SKEL_LINKS = Object.freeze([
  Object.freeze({ name: "Computer", target: () => "/" }),
  /* `Home` AND NOT THE LEAF OF THE PATH, which is what every Linux desktop labels it and what
   * survives the home being renamed. It was `Default` — a Windows profile name read out of
   * `home.desktop`'s `Name=` — and after M26's rename to `/home/nchafy` that label described
   * nothing. A symlink has no `Name` field, so the FILENAME is the label (`src/bin/files.mjs`
   * `makeRow`), and this is it. */
  Object.freeze({ name: "Home", target: (session) => session.dir }),
]);

/**
 * THE PROGRAMS THAT OPEN A WINDOW OF THEIR OWN. Everything else in `/usr/bin` writes to stdout and
 * owns nothing, so a menu row that spawned one bare started a process that wrote to a stdout
 * nobody was showing and exited: clicking `cat`, `ls`, `grep` or `wc` in the start menu did
 * NOTHING VISIBLE, which is most of the menu, and is how it was reported.
 *
 * So the default is inverted. A row for a program not listed here runs it INSIDE a terminal —
 * `term --run <name>` — which is what Windows 7 does with a console program and what makes every
 * row in the menu open something a reader can see. `sh` was the only member of the old set, and it
 * was the same argument applied to one program instead of to the rule.
 *
 * IT IS AN ALLOWLIST AND NOT A DENYLIST on purpose: a new program in `/usr/bin` gets a terminal
 * until someone says it draws its own window, and the failure of that default is a spare terminal
 * rather than a row that silently does nothing.
 */
const OPENS_OWN_WINDOW = new Set([
  "term", "winopen", "files", "imgview", "paint", "editor", "taskmgr", NAME,
]);

/** Programs the menu does not list. ONE ENTRY AND A REASON: a second `desktop` is refused by the
 *  kernel with -EBUSY (there is one desktop, and `WinMgr.setRole` enforces it), so a row for it
 *  would be a row that always fails. Everything else in `/usr/bin` is listed, including the ones
 *  that do their work without a window — a menu that hid programs a reader can run would be a
 *  menu that disagreed with the filesystem. */
const HIDDEN_FROM_MENU = new Set([NAME]);

/**
 * M22. WHERE THE TASKBAR'S PIN LIST LIVES: a file in the session's own tree, beside `Desktop`.
 *
 * `docs/PRD-SHELL.md` §10.2 asks where persisted shell CONFIGURATION lives and leaves it open, and
 * this does not close it: the session's tree is the only writable place D40 gives a process, so it
 * is where the list can go today. There is still no `/etc` and this does not invent one — the
 * format is a name per line, so a reader can read it with `cat` and fix it with `editor`, and
 * nothing here parses a dialect.
 *
 * A PIN IS NOT A ROW OF ITS OWN. It is `WITEM_TRAY` set on the program's existing `WITEM_MENU` row,
 * which is what `isPinnedRow` tests for (`src/abi.mjs`). A second row carrying the same label would
 * put every pinned program in the start menu TWICE — the list is one list under three flags, and
 * that is the property being kept rather than a saving.
 *
 * SO ONLY A PROGRAM WITH A MENU ROW CAN BE PINNED, and only one that draws its own window: the
 * label is the Superbar's group key, and a row reading `wc (in a terminal)` could never merge with
 * the window `wc` does not open. `HIDDEN_FROM_MENU` therefore removes a program from the pinnable
 * set as well, and it is one test rather than two lists.
 */
/* IT WAS `.taskbar-pins` AT THE TOP OF THE HOME, AND THE SPEC THIS RUNTIME FOLLOWS SAYS NO.
 * `$XDG_CONFIG_HOME` — `~/.config` by default — is "the base directory relative to which
 * user-specific configuration files should be stored", and the specification's own stated purpose
 * is "to limit the pollution of the `$HOME` directory"
 * (<http://specifications.freedesktop.org/basedir/latest/>). `std.CONFIG_HOME_REL` is that
 * directory's one definition and `std.configPathFor` the one place a path under it is built, so the
 * leaf here is a NAME and no longer a dotfile.
 *
 * A READER WHO ALREADY PINNED SOMETHING GETS THE DEFAULT LIST BACK, and that is stated rather than
 * migrated. `readPins` treats an absent file as "nobody has pinned anything" and returns
 * `PINS_DEFAULT`, so the cost is two default buttons where there were a reader's own — and the
 * alternative is a program that moves a file at boot, which is the shape `src/bin/oldhome.mjs`
 * exists to keep OUT of a boot path. The old file is left exactly where it is. */
const PINS_LEAF = "taskbar-pins";

/** The file's mode, and the cap on how much of it is read. A name per line over 4 KiB is not a pin
 *  list, and reading it whole into a process that holds only integers needs a bound. */
const PINS_MODE = 0o644;
const PINS_MAX = 4096;

/** WHAT IS PINNED BEFORE A READER HAS PINNED ANYTHING. R24's complaint is that the bar is EMPTY on
 *  a fresh desktop, so the answer cannot be an empty default: these two are the file manager and a
 *  shell, which are the programs the rest of this desktop's rows lead to. Used when the file is
 *  ABSENT and in no other case — a file that exists and cannot be read is not a fresh desktop.
 *  Every member MUST be in `OPENS_OWN_WINDOW`, or `publish` drops it with a recorded refusal. */
const DEFAULT_PINS = Object.freeze(["files", "term"]);

/** The program the tray's one status icon stands for. The icon stands for THIS process — the shell
 *  is running — and the one verb worth a status icon is show me what else is. */
const TRAY_PROG = "taskmgr";

/**
 * The pin list as NAMES in the file's order: `{names, fromFile}`.
 *
 * ABSENT IS NOT UNREADABLE. ENOENT means nobody has pinned anything, which is the default; any
 * other errno means the list exists and this read failed, and rendering THAT as a fresh desktop
 * would silently re-pin what a reader unpinned. So it comes back empty, with the errno recorded.
 */
function readPins(env, path, account) {
  const got = env.std.readFileText(env, path, PINS_MAX);
  if (typeof got === "number") {
    if (got !== -ENOENT) account.refusals.push(`${path}: ${env.std.errnoName(got)}`);
    return { names: got === -ENOENT ? [...DEFAULT_PINS] : [], fromFile: false };
  }
  const names = [];
  for (const line of env.std.lines(got)) {
    // `#` COMMENTS AND BLANK LINES, so a reader can turn a pin off without losing the name, and
    // DEDUPED, because two rows for one program is one button and one orphan.
    const name = line.split("#")[0].trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return { names, fromFile: true };
}

/**
 * Write the pin list. Returns 0, or a negative errno.
 *
 * `fsync` IS WHAT MAKES IT SURVIVE A RELOAD (constraint 23). Writes are buffered and only `fsync`,
 * a snapshot or an idle flush pays for durability — and "a pin survives a reload" is the whole of
 * R24, so this is the one place in this program that asks for it.
 */
function writePins(env, path, names, account) {
  const fd = env.fs.open(path, O_WRONLY | O_CREAT | O_TRUNC, PINS_MODE);
  if (fd < 0) {
    account.refusals.push(`open ${path}: ${env.std.errnoName(fd)}`);
    return fd;
  }
  try {
    // NO TRAILING NEWLINE ON AN EMPTY LIST: a file holding one blank line and a file holding
    // nothing must both read back as nothing pinned, and the shorter one says it plainly.
    const buf = env.std.bytes(names.length ? `${names.join("\n")}\n` : "");
    const w = env.fs.write(fd, buf);
    if (w < 0) {
      account.refusals.push(`write ${path}: ${env.std.errnoName(w)}`);
      return w;
    }
    if (w !== buf.length) {
      // `env.fs.write` ALREADY CONSUMES SHORT COUNTS, so a short return is a sink that stopped
      // taking bytes rather than a partial call to finish. `src/bin/cp.mjs` answers EPERM for the
      // same condition, and a second errno for one failure is two names for one thing.
      account.refusals.push(`write ${path}: stalled at ${w} of ${buf.length} bytes`);
      return -EPERM;
    }
    const synced = env.fs.fsync(fd);
    if (synced < 0) {
      account.refusals.push(`fsync ${path}: ${env.std.errnoName(synced)}`);
      return synced;
    }
  } finally {
    env.fs.close(fd);
  }
  return 0;
}

/**
 * M26. THE LOCATION SHORTCUTS, AS SYMLINKS, IN A DESKTOP FOLDER CREATED A MOMENT AGO.
 *
 * SAME GATE AS THE SKEL COPY AND FOR ITS REASON: the caller's guard is `mkdir` having just
 * succeeded, so a reader who deletes `Computer` keeps it deleted — a second creation over an edited
 * tree is constraint 28's defect through a new door.
 *
 * `vfs.symlink` STORES ITS TARGET VERBATIM AND NEVER RESOLVES IT, so a link may be made before its
 * target exists and a dangling one is a legal state (`src/fs/vfs.mjs`). Both targets exist on any
 * booted volume and both are on the SAME filesystem as the link — `/` is the journaled volume's
 * own root and the session's tree is what `sessionDir` just answered — which is the condition
 * constraint 329 makes load-bearing, and is why `Programs` is a launcher instead.
 *
 * A REFUSED LINK IS NAMED AND THE REST STILL RUN, which is `copySkelDesktop`'s rule and `publish`'s
 * one layer up: one refusal must not cost a reader the others.
 *
 * NO `fsync`. There is nothing to flush — a symlink IS its journal record, and `vfs.symlink`'s
 * record is durable by the same path the Bin's origin records are (constraint 309). The skel COPY
 * fsyncs because it writes bytes into a blob, which is a different durability question.
 */
function linkSkelDesktop(env, deskDir, session, account) {
  for (const row of SKEL_LINKS) {
    const target = row.target(session);
    const at = `${deskDir}/${row.name}`;
    const r = env.fs.symlink(target, at);
    if (r < 0) {
      account.refusals.push(`symlink ${at} -> ${target}: ${env.std.errnoName(r)}`);
      continue;
    }
    account.skelLinked.push(row.name);
  }
}

/**
 * Copy `std.SKEL_DESKTOP_DIR` into a desktop folder that was CREATED A MOMENT AGO.
 *
 * `/etc/skel` IS THE PRECEDENT AND ITS CONDITION IS THE WHOLE RULE: files go into a home directory
 * at the moment that directory is created, and never again. The caller's guard is `mkdir` having
 * just succeeded, so a reader who deleted a shortcut keeps it deleted — a second copy over an
 * edited tree is constraint 28's defect arriving through a new door, which
 * `scripts/check.py --negative reseed-always` is the shape of.
 *
 * `O_EXCL` IS A SECOND GUARD AND NOT A REDUNDANT ONE. The directory is a moment old to THIS call,
 * and the only way a name could already be taken is a reader holding a file there — so the copy
 * must refuse rather than win, for the reason a restore pre-checks its destination (311).
 *
 * `fsync` PER FILE, because an icon that vanishes on reload is worse than no icon: writes are
 * buffered and only `fsync`, a snapshot or an idle flush pays for durability (constraint 23).
 *
 * A REFUSED COPY IS NAMED AND THE REST STILL RUN, which is `publish`'s rule for a bad entry one
 * layer up: one unreadable file must not cost a reader every shortcut.
 */
function copySkelDesktop(env, deskDir, account) {
  const from = env.std.SKEL_DESKTOP_DIR;
  const entries = env.std.listDir(env, from);
  if (typeof entries === "number") {
    // ENOENT is a base carrying no skel. There is nothing to copy, which is not a failure.
    if (entries !== -ENOENT) account.refusals.push(`${from}: ${env.std.errnoName(entries)}`);
    return;
  }
  for (const entry of entries) {
    if (entry.name === "." || entry.name === ".." || entry.type === DT_DIR) continue;
    const src = `${from}/${entry.name}`;
    const dst = `${deskDir}/${entry.name}`;
    const bytes = env.std.readFileBytes(env, src);
    if (typeof bytes === "number") {
      account.refusals.push(`${src}: ${env.std.errnoName(bytes)}`);
      continue;
    }
    const fd = env.fs.open(dst, O_WRONLY | O_CREAT | O_EXCL, DESK_ENTRY_MODE);
    if (fd < 0) {
      account.refusals.push(`open ${dst}: ${env.std.errnoName(fd)}`);
      continue;
    }
    let ok = false;
    try {
      const w = env.fs.write(fd, bytes);
      if (w < 0) {
        account.refusals.push(`write ${dst}: ${env.std.errnoName(w)}`);
      } else if (w !== bytes.length) {
        // `env.fs.write` ALREADY CONSUMES SHORT COUNTS, so a short return is a sink that stopped
        // taking bytes rather than a partial call to finish — `writePins`' reading of that case.
        account.refusals.push(`write ${dst}: stalled at ${w} of ${bytes.length} bytes`);
      } else {
        const synced = env.fs.fsync(fd);
        if (synced < 0) account.refusals.push(`fsync ${dst}: ${env.std.errnoName(synced)}`);
        else ok = true;
      }
    } finally {
      env.fs.close(fd);
    }
    if (ok) account.skelCopied.push(entry.name);
  }
}

/**
 * A `.desktop` FILE AS THE THREE FIELDS A ROW NEEDS: `{hidden, label, icon, argv}`, or `null`.
 *
 * `null` MEANS "FALL BACK TO THE FILE", and that is what makes a broken shortcut fixable: the row
 * keeps its filename and opens in the editor, so a reader can see what is wrong with it. Dropping
 * it would leave a file on disk reachable from nowhere.
 *
 * `hidden` IS `NoDisplay` OR `Hidden` AND THE READER CANNOT TELL THEM APART — `parseDesktopEntry`
 * collapses the pair — so the stricter of the two wins: `Hidden` is "equivalent to the file not
 * existing" in the spec's own words, and a row is not published for either.
 */
function desktopEntryAt(env, path, account) {
  const text = env.std.readFileText(env, path, env.std.DESKTOP_ENTRY_MAX);
  if (typeof text === "number") {
    account.refusals.push(`${path}: ${env.std.errnoName(text)}`);
    return null;
  }
  const entry = env.std.parseDesktopEntry(text);
  if (!entry.ok) {
    account.refusals.push(`${path}: ${entry.why}`);
    return null;
  }
  if (!entry.argv.length) {
    // `Exec` IS PRESENT AND NAMES NOTHING: a row for it would spawn `/usr/bin/undefined`.
    account.refusals.push(`${path}: Exec names no program`);
    return null;
  }
  return {
    hidden: entry.hidden,
    label: entry.name || entry.argv[0],
    /* THE ENTRY'S OWN `Icon` WHERE THIS ABI CAN DRAW IT, else the icon the FILE would have had.
     * `std.iconForName` answers null rather than guessing, so the fallback keeps one definition
     * (`src/libos/std.mjs`) instead of this program owning a second default. */
    icon: env.std.iconForName(entry.icon) ?? env.std.iconForPath(path),
    argv: entry.argv,
  };
}

/**
 * THE SECONDARY MOUSE BUTTON, as a `WEV_POINTER`'s `c` carries it.
 *
 * `c` is the browser's own `event.buttons` mask (`src/wm/winhost.mjs` puts it there verbatim) and
 * there is NO `WPTR_*` bit for a button — the record already carries the mask, and a second
 * spelling of it in `mods` would be two fields that can disagree. So the bit is the platform's
 * numbering rather than this ABI's, which is why it is named in the program that reads it.
 */
const PTR_SECONDARY = 0x2;

/** The last component of a path, for the one row and one menu row that are labelled with the
 *  session directory's own name. `/` for the root, which has no last component. */
const leafOf = (dir) => String(dir).split("/").filter((s) => s.length).pop() || "/";

/** How long one `poll` waits before the loop looks at its own clock. */
const POLL_MS = 250;

/** A desktop is meant to outlive everything else on screen, so its ceiling is an hour rather than
 *  the minute a demonstration program takes. `-c` overrides it. */
const CEILING_MS = 3600000;

/**
 * A LABEL THE ABI CAN CARRY: at most `WITEM_LABEL_MAX` bytes, cut on a character boundary.
 *
 * THE PUBLISHER TRUNCATES, which `src/abi.mjs` says in as many words — "a refusal would make a
 * long filename unpublishable" — and this program did not. A critic found what that cost: one file
 * in `/desktop` with a 65-byte name made `encodeWinItems` return null, `win_items` answer -EINVAL,
 * and EVERY row disappear — no icons, no start menu, no jump list — because the list is published
 * whole. An ellipsis is what a reader should see instead.
 */
function label(name) {
  const text = String(name);
  const bytes = (s2) => new TextEncoder().encode(s2).length;
  if (bytes(text) <= WITEM_LABEL_MAX) return text;
  let cut = [...text];
  while (cut.length > 1 && bytes(`${cut.join("")}…`) > WITEM_LABEL_MAX) cut.pop();
  return `${cut.join("")}…`;
}

/* M26. `unInterrupted` MOVED TO `src/libos/std.mjs`, which is its one definition and the one place
 * the callers are counted — this comment deliberately states no number, because the sentence it
 * replaced was pasted into three programs and named itself as one of the other two
 * (docs/PRACTICES.md P9). It moved as a DEFECT and not as tidiness: `std.sessionDir` read a
 * first-syscall -EINTR as "there is no home directory" and sent every shell to the read-only
 * base, with no errno reaching a reader and the whole suite green (constraint 333). */

export function run(env) {
  const argv = (env.argv || []).map(String);
  const { flags, bad, why: badWhy } = env.std.getopt(argv.slice(1), "c:");
  if (bad) return env.std.complain(env, NAME, bad, badWhy, env.std.EXIT_USAGE);
  const ceiling = flags.c === undefined ? CEILING_MS : env.std.wholeNumber(flags.c);
  if (ceiling === null || ceiling <= 0) {
    return env.std.complain(env, NAME, `-c ${flags.c}`, "wants a positive number of ms",
      env.std.EXIT_USAGE);
  }
  const t0 = performance.now();
  const account = {
    program: NAME, win: 0, fd: 0, role: 0, items: 0, publishes: 0,
    activations: 0, launched: [], refusals: [], states: [], why: "",
    /* M20. THE MENU'S THREE COUNTS, SEPARATE FROM `activations`. A context menu's rows are not the
     * published list (`win_menu` validates an index against its own), so one counter over both
     * would make a check unable to tell a row picked from a menu from an icon double-clicked —
     * which is the only difference between the two routes a reader has. `menuDismissals` is the
     * one that must be non-zero for Esc to be reported rather than swallowed. */
    menus: 0, menuChoices: 0, menuDismissals: 0,
    /* M19a. BOTH DIRECTORIES AND THE REASON, because a driver reading `deskDir` alone cannot tell a
     * desktop folder inside the session's tree from one under the read-only base (D40).
     * `sessionWhy` is "" exactly when the tree is there. */
    deskDir: "", madeDeskDir: false, sessionDir: "", sessionWhy: "",
    /* M26. WHICH LOCATION SHORTCUTS WERE LINKED, beside `skelCopied` which is what was COPIED.
     * Two lists because they are two mechanisms with two failure modes: a copy can fail on bytes
     * and a symlink cannot, and a reader whose desktop is short needs to know which half is
     * missing. */
    skelLinked: [],
    /* M22. THE PINS AS PUBLISHED, where the list came from, and how many times this process wrote
     * it. `pinsFromFile` is false on a fresh desktop and on an unreadable list alike, which is why
     * `pins` is reported beside it: the two together tell the default apart from the empty set.
     * `trayActivations` is separate from `activations` for the menu counters' reason — a tray click
     * and an icon double-click are two gestures, and one counter over both could not tell them
     * apart. */
    pins: [], pinsPath: "", pinsFromFile: false, pinsWritten: 0, trayActivations: 0,
    /* THE SKEL COPY, BY NAME, AND IT MUST BE EMPTY ON EVERY PUBLISH BUT THE FIRST OF A VOLUME'S
     * LIFE. `madeDeskDir` beside it is what tells a once-only copy from one that ran again: a
     * second non-empty reading here is constraint 28's defect, not a longer desktop. */
    skelCopied: [],
  };

  /* THE WINDOW FIRST, THEN THE ROLE. `win_create` carries no role — it has no spare register and
   * `win_set` is where a field of a window changes — so there is one frame's worth of time in
   * which this is an ordinary window. The alternative is a seventh argument to `win_create` for a
   * case that happens once per session. */
  /* THE BOX IS A FORMALITY NOW AND NOT A LAYOUT. A dock window is `display: none`, so these
   * numbers describe nothing a reader sees; `win_create` has no zero-size case and asking for one
   * would be asking the clamp to invent a minimum. It is kept at what it was so the frame's own
   * geometry reporting is unchanged. */
  const made = env.win.create({ title: "Desktop", w: 800, h: 600, x: 0, y: 0 });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${env.std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  /* `WROLE_DOCK` AND NOT `WROLE_DESKTOP` (M25, D43). The desktop's icons are a `files --desktop`
   * process's now, and one role cannot serve both: the moment `files` takes `WROLE_DESKTOP` for the
   * grid, every lookup that found THIS window by that role would find a window publishing no start
   * menu, no jump list and no tray. `src/wm/taskbar.mjs`'s `dockEntry()` is the lookup for rows and
   * `desktopEntry()` the lookup for the surface, which is the whole of why those two split.
   *
   * THE UNIQUENESS CHECK DOES NOT APPLY HERE, and that is deliberate in the kernel rather than
   * incidental: `WinMgr.setRole` refuses a SECOND desktop with -EBUSY because one desktop is a
   * z-order fact, and allows a second dock because a second row provider is merely another process
   * the shell can render (`src/kernel/wins.mjs`). So this process no longer races `files` for a
   * role, and the two orders of staging are both legal. */
  const role = env.win.setRole(made.fd, WROLE_DOCK);
  if (role < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_set ROLE: ${env.std.errnoName(role)}`, errno: -role };
  }
  account.role = WROLE_DOCK;

  /** The rows AS PUBLISHED, and what each one MEANS — this program's own array, never sent
   *  anywhere: `WEV_ITEM` reports an INDEX into it, so the shell never learns a path. It is
   *  replaced only when `win_items` has ACCEPTED the list, or the two sides disagree about what
   *  row 3 is. */
  let published = [];

  /**
   * Make the desktop folder if it is not there, and populate a NEW one from the base's skel.
   *
   * THE COPY HANGS OFF THE `mkdir` AND OFF NOTHING ELSE, which is the once-only condition
   * `/etc/skel` uses on Linux and the only condition under which this program may put a file where
   * a reader's files go. An existing directory is left as it is — EMPTY INCLUDED — because
   * a reader who deleted every shortcut deleted them (constraint 28).
   *
   * IT WROTE NOTHING AT ALL UNTIL THE SHORTCUTS BECAME FILES. This program's four fixed rows were
   * invented here, which is what the comment it replaced meant by "a program that wrote example
   * files would be a program that invented a reader's documents" — the files are the base's now,
   * so the desktop no longer holds an opinion the filesystem cannot show
   * (`docs/research/10-freedesktop-shell.md` §4).
   */
  const ensureDeskDir = (deskDir, session) => {
    const st = env.fs.stat(deskDir);
    if (typeof st !== "number") return 0;
    const r = env.fs.mkdir(deskDir, 0o755);
    if (r < 0) {
      account.refusals.push(`mkdir ${deskDir}: ${env.std.errnoName(r)}`);
      return r;
    }
    account.madeDeskDir = true;
    copySkelDesktop(env, deskDir, account);
    // M26. AND THE LOCATIONS, AS SYMLINKS. After the copy, so a name the skel ships wins a
    // collision rather than being overwritten by a link — `O_EXCL` guards the copy and `symlink`
    // answers EEXIST, so whichever runs second is the one that is refused BY NAME.
    linkSkelDesktop(env, deskDir, session, account);
    return 0;
  };

  /**
   * Read the filesystem and publish. Returns how many rows went out, or a negative errno.
   *
   * THE ORDER IS THE ORDER A READER SEES: the fixed rows first, then the desktop folder's
   * contents, then the programs. Every row carries its own `WITEM_*` flags, which is what lets ONE
   * list be a desktop, a start menu and a jump list at once (`src/abi.mjs`).
   */
  const publish = () => {
    /* M19a. RESOLVED PER PUBLISH AND NOT ONCE AT STARTUP. `Refresh` is this ABI's whole answer to
     * having no inotify, so a reader who asks for a re-read must get the filesystem as it is now —
     * and the session's tree is a `stat`, which is exactly the kind of fact a cached copy gets
     * wrong. */
    const session = env.std.sessionDir(env);
    /* `std.desktopDir` AND NOT A JOIN HERE (M25). `files --desktop` draws this directory's entries,
     * so where the desktop is became a fact two programs need and the leaf moved to
     * `src/libos/std.mjs` beside `sessionDir`/`HOME_DIR` — the precedent `CLAUDE.md`'s table names.
     * The directory is still THIS program's to create and populate. */
    const deskDir = env.std.desktopDir(env).dir;
    account.sessionDir = session.dir;
    account.sessionWhy = session.why;
    account.deskDir = deskDir;
    /* BUILT INTO A SEPARATE LIST AND COMMITTED ONLY ON SUCCESS, which a critic found this did not
     * do: `rows` was replaced before the publish was attempted, so a refused publish left the
     * KERNEL holding the previous list while this process held the new one — and a `WEV_ITEM`
     * index the kernel validated against the old list was then looked up in the new array and
     * launched the wrong row. */
    const next = [];
    const rows = next;
    /* FOUR OF THE FIVE SHORTCUTS ARE FILES NOW, and that is the whole of this slice.
     *
     * Computer, Programs, the session folder and the Recycle Bin were rows invented here — a
     * desktop whose icons the filesystem could not show, which is what stopped M25: `~/Desktop` is
     * measured EMPTY, so a `files` process pointed at it draws nothing. They are
     * `std.SKEL_DESKTOP_DIR`'s `.desktop` files now, copied into `~/Desktop` once, and `Exec` is
     * the argv-bearing object this file's own §What is NOT done said the ABI lacked
     * (`docs/research/10-freedesktop-shell.md` §4). The rows still go out under `WITEM_DESKTOP`,
     * because `src/wm/taskbar.mjs` reads that flag for the start menu's places column as well as
     * the desktop drawing them — two renderers, and this slice changes where the rows come from
     * not who draws them.
     *
     * THE TERMINAL IS THE ONE THAT STAYED, and it is a refusal rather than an oversight: its argv
     * carries THIS PROCESS'S park ceiling (`-c`, which `www/shell.mjs` always passes), and an
     * `Exec` in a file could only hold a constant. A shortcut that pinned the ceiling at this
     * module's default would be a terminal that outlived or died before the desktop that opened it,
     * so there is no entry for it. It is published LAST so the file rows keep the order a reader
     * already had. */
    ensureDeskDir(deskDir, session);
    const desk = env.std.listDir(env, deskDir);
    if (typeof desk === "number") {
      account.refusals.push(`${deskDir}: ${env.std.errnoName(desk)}`);
    } else {
      for (const entry of desk) {
        if (entry.name === "." || entry.name === "..") continue;
        const path = `${deskDir}/${entry.name}`;
        const isDir = entry.type === DT_DIR;
        /* M26. A SYMLINK IS RESOLVED, AND WITHOUT THIS THE START MENU OPENS THE EDITOR ON ONE.
         *
         * The location shortcuts are symlinks now (`SKEL_LINKS`), so `entry.type` is
         * `DT_LNK` and the ordinary branch below would ask `openerForPath("Computer")` — which
         * falls back to the text editor for a name with no extension — and draw
         * `WICON_GENERIC`'s page. `stat` FOLLOWS the link where `lstat` does not, so this is the
         * one call that says where it goes; `readlink` is the target a row then opens, because
         * navigating to `/usr/bin` is what the `.desktop` entry's `Exec=files /usr/bin` did and
         * what keeps the breadcrumb honest. A DANGLING link gets neither — `stat` refuses, `toDir`
         * is false, and the row keeps its filename and the icon its name implies. */
        const linked = !isDir && entry.type === DT_LNK
          ? env.fs.readlink(path)
          : -1;
        const link = typeof linked === "string" ? linked : "";
        const linkStat = link ? env.fs.stat(path) : -1;
        const toDir = typeof linkStat !== "number"
          && (linkStat.mode & S_IFMT) === S_IFDIR;
        if (link && toDir) {
          rows.push({
            icon: env.std.iconForPath(link, { isDir: true }),
            flags: WITEM_DESKTOP | WITEM_CONTAINER,
            label: entry.name,
            run: () => ["files", link],
          });
          continue;
        }
        /* A SHORTCUT IS A FILE, AND THIS IS WHERE IT STOPS BEING ITS FILENAME. The row's label is
         * the entry's `Name`, its picture is the entry's `Icon`, and activating it runs the entry's
         * `Exec` — "Program to execute, possibly with arguments". A file that ends in `.desktop`
         * and will not parse falls through to the ordinary row below, by filename, so a reader can
         * open it in the editor and fix it; `desktopEntryAt` records why. */
        const launcher = !isDir && entry.name.endsWith(env.std.DESKTOP_ENTRY_EXT)
          ? desktopEntryAt(env, path, account)
          : null;
        if (launcher) {
          // `Hidden`/`NoDisplay`: no row, and the file is still there. See `desktopEntryAt`.
          if (launcher.hidden) continue;
          rows.push({
            icon: launcher.icon,
            flags: WITEM_DESKTOP,
            label: launcher.label,
            run: () => launcher.argv,
          });
          continue;
        }
        // THE ASSOCIATION IS USERLAND'S AND IT HAS ONE DEFINITION, in `src/libos/std.mjs` beside
        // `FORMAT_BY_EXT` and `iconForPath`. It lived here while the desktop was its only reader;
        // M18 gives `files` an activation verb, and a second reader is what moved it.
        const open = env.std.openerForPath(entry.name);
        rows.push({
          icon: env.std.iconForPath(path, { isDir }),
          flags: WITEM_DESKTOP | (isDir ? WITEM_CONTAINER : 0),
          label: entry.name,
          /* A DIRECTORY OPENS IN THE FILE MANAGER, a known file in the program that can show it,
           * and ANYTHING ELSE OPENS ITS FOLDER — which is honest: nothing here can display an
           * arbitrary file, and `files` at least shows it beside its siblings and lets it be
           * dragged to something that can. */
          run: () => {
            if (isDir) return ["files", path];
            if (open) return open.argv(path);
            return ["files", deskDir];
          },
        });
      }
    }
    rows.push({
      icon: WICON_TERMINAL,
      flags: WITEM_DESKTOP | WITEM_MENU,
      label: "Terminal",
      run: () => ["term", "--ceiling", String(ceiling)],
    });

    /* M22. THE PIN LIST, RE-READ PER PUBLISH for `sessionDir`'s reason: it is a file a reader can
     * change — with this program's own menu, with `editor`, or with `rm` — and a cached copy is the
     * thing every one of those routes would have to remember to invalidate. */
    const pinsPath = env.std.configPathFor(session.dir, PINS_LEAF);
    const asked = readPins(env, pinsPath, account);
    account.pinsPath = pinsPath;
    account.pinsFromFile = asked.fromFile;
    account.pins = [];

    /** The programs a pin may name, for the toggle rows below. Empty when `/usr/bin` could not be
     *  listed, which is the one state in which this program knows of no program at all. */
    let pinnables = [];

    const bin = env.std.listDir(env, BIN_DIR);
    if (typeof bin === "number") {
      account.refusals.push(`${BIN_DIR}: ${env.std.errnoName(bin)}`);
    } else {
      const names = bin
        .filter((e) => e.name !== "." && e.name !== "..")
        .map((e) => e.name)
        .sort();
      /* A PIN IS HONOURED ONLY FOR A PROGRAM THAT CAN CARRY ONE, and the three tests are the three
       * reasons a name in the file might not be pinnable: it is not in `/usr/bin` any more, it
       * opens no window of its own so its label is not a group key, or it has no menu row for the
       * bit to sit on. A name that fails them is DROPPED AND RECORDED rather than published as a
       * button that could not merge with anything. */
      const pinnable = (name) => names.includes(name)
        && OPENS_OWN_WINDOW.has(name) && !HIDDEN_FROM_MENU.has(name);
      pinnables = names.filter(pinnable);
      account.pins = asked.names.filter(pinnable);
      for (const dropped of asked.names.filter((name) => !pinnable(name))) {
        account.refusals.push(`pin ${dropped}: not a program in ${BIN_DIR} that opens a window`);
      }
      const pinned = new Set(account.pins);
      /* AND THE PROGRAMS A PACKAGE INSTALLED, read from its `.desktop` entries.
       *
       * THIS IS HOW A PACKAGE REACHES A MENU ON ANY LINUX, and it is the half `pkg install` could
       * not do for itself: the installer puts `usr/share/applications/x.desktop` on disk because
       * the package names that path, and whoever draws the menu reads the directory. Nothing is
       * hard-coded about `hello` — a second package appears here for free, which is the whole
       * point of reading a directory rather than a list
       * (`docs/research/10-freedesktop-shell.md`).
       *
       * `/usr/bin` IS NOT WHERE THESE LIVE and cannot be: it is a read-only provider mount, so a
       * package installs under the session tree. That is why this is a SECOND source of rows and
       * not more entries in the loop above.
       *
       * A BAD ENTRY IS SKIPPED AND RECORDED, never fatal. `parseDesktopEntry` answers `null`-ish
       * rather than throwing for exactly this: one unreadable file in the directory must not cost
       * a reader their whole start menu. `NoDisplay` is honoured — the spec's "this application
       * exists, but don't display it in the menus".
       */
      const appsDir = `${env.std.sessionDir(env).dir}/${env.std.APPLICATIONS_REL}`;
      const apps = env.std.listDir(env, appsDir);
      account.installed = [];
      if (typeof apps === "number") {
        // ENOENT is the ordinary state of a system with nothing installed, and is not a refusal.
        if (apps !== -ENOENT) {
          account.refusals.push(`${appsDir}: ${env.std.errnoName(apps)}`);
        }
      } else {
        const entries = apps
          .filter((e) => e.name !== "." && e.name !== ".."
            && e.name.endsWith(env.std.DESKTOP_ENTRY_EXT))
          .map((e) => e.name)
          .sort();
        for (const file of entries) {
          const full = `${appsDir}/${file}`;
          const bytes = env.std.readFileBytes(env, full);
          if (typeof bytes === "number") {
            account.refusals.push(`${full}: ${env.std.errnoName(bytes)}`);
            continue;
          }
          const entry = env.std.parseDesktopEntry(new TextDecoder().decode(bytes));
          if (!entry.ok) {
            account.refusals.push(`${full}: ${entry.why}`);
            continue;
          }
          if (entry.hidden) {
            account.installed.push({ file, name: entry.name, shown: false });
            continue;
          }
          account.installed.push({ file, name: entry.name, shown: true, argv: entry.argv });
          rows.push({
            /* THE ENTRY'S OWN `Icon` IS A NAME AND THIS ABI CARRIES AN INTEGER, so the name is not
             * honoured yet and every installed program gets the program icon. Stated rather than
             * silently dropped: mapping `Icon=` onto `WICON_*` needs the Icon Theme Spec's lookup
             * and is its own slice. */
            icon: env.std.iconForPath(`/${entry.argv[0]}`, { isProgram: true }),
            flags: WITEM_MENU,
            label: entry.name || entry.argv[0],
            run: () => ["term", "--ceiling", String(ceiling), "--run", entry.argv[0]],
          });
        }
      }

      for (const name of names) {
        if (HIDDEN_FROM_MENU.has(name)) continue;
        const ownWindow = OPENS_OWN_WINDOW.has(name);
        rows.push({
          icon: env.std.iconForPath(`${BIN_DIR}/${name}`, { isProgram: true }),
          flags: WITEM_MENU | (pinned.has(name) ? WITEM_TRAY : 0),
          label: ownWindow ? name : `${name} (in a terminal)`,
          /* `sh` IS THE ONE PROGRAM A TERMINAL RUNS BY DEFAULT, so a row for it needs no --run:
           * asking the shell to run `sh` would nest a second one inside the first for nothing. */
          run: () => (ownWindow
            ? [name]
            : name === "sh"
              ? ["term", "--ceiling", String(ceiling)]
              : ["term", "--ceiling", String(ceiling), "--run", name]),
        });
      }
    }

    /* AND THE START MENU'S OWN TWO. A separator, because a Windows 7 menu groups with lines rather
     * than gaps, and Refresh — which is the answer to "this ABI has no inotify": the desktop is
     * re-read when a reader asks. */
    rows.push({ icon: 0, flags: WITEM_MENU | WITEM_SEPARATOR, label: "", run: null });
    rows.push({
      icon: WICON_FOLDER,
      flags: WITEM_MENU | WITEM_JUMP,
      label: "Refresh the desktop",
      run: null,
      refresh: true,
    });

    /**
     * M22. THE PIN GESTURE, AND IT IS A START MENU ROW BECAUSE THAT IS A ROUTE THAT EXISTS.
     *
     * IT WAS WRITTEN AS A `WITEM_CONTEXT` ROW FIRST AND THAT ROW COULD NEVER BE PRESSED.
     * `src/wm/winhost.mjs:1320-1325` says why in as many words: `#wirePointer` is wired on a
     * SURFACE, this window has none — the icons are drawn page-side from its rows — so the desktop
     * process receives no `WEV_POINTER` at all, `raiseMenu` below never fires on a real desktop,
     * and the menu over bare desktop is `src/wm/desktop.mjs`'s own. Do not move these rows there.
     *
     * The three routes that DO reach this process are the three renderings of its published list:
     * a start-menu row, a desktop icon, and now a tray icon. A pin is a program and not a file, so
     * the menu is the one it belongs in.
     *
     * ONE TOGGLE PER PINNABLE PROGRAM, AND NOT A SUBMENU ON EACH PROGRAM'S OWN ROW: `win_menu` has
     * no submenu, and nothing in this ABI can raise a menu over a start-menu row — that row is the
     * shell's DOM and a program never hears it was hovered. So a flat set is the reachable shape,
     * and every row names its program and says what pressing it will do.
     *
     * THE SHELL CANNOT DO THIS ITSELF. It renders rows it was published and decides nothing about
     * what they are (D39), so a pin has to be a verb of the process that owns the list.
     */
    if (pinnables.length) {
      rows.push({ icon: 0, flags: WITEM_MENU | WITEM_SEPARATOR, label: "", run: null });
      const pinned = new Set(account.pins);
      for (const name of pinnables) {
        rows.push({
          icon: env.std.iconForPath(`${BIN_DIR}/${name}`, { isProgram: true }),
          flags: WITEM_MENU,
          label: `${pinned.has(name) ? "Unpin" : "Pin"} ${name}`,
          run: null,
          pin: name,
        });
      }
    }

    /* A JUMP LIST FOR THIS WINDOW, so the taskbar has something to show for the desktop — and so
     * one list really does serve three renderings. `term` is the row a reader wants from a
     * right-click on the desktop's own button. */
    rows.push({
      icon: WICON_TERMINAL,
      flags: WITEM_JUMP,
      label: "Open a terminal",
      run: () => ["term", "--ceiling", String(ceiling)],
    });
    /* M22. THE NOTIFICATION AREA'S ONE ICON: `WITEM_TRAY` AND NOTHING ELSE. With `WITEM_MENU` it
     * would be a PIN and be drawn in the band instead — `isTrayRow` and `isPinnedRow` are
     * exclusive over the whole mask, and the bit that separates them is this one (`src/abi.mjs`).
     *
     * IT IS WITHDRAWN BY THE KERNEL AND NOT BY THIS PROGRAM, which is the whole of R23's hard half.
     * The row lives on THIS window, so `terminate()` destroys the window (constraint 14), the frame
     * leaves the page's table, and the tray is rebuilt from what is left — no withdraw call exists
     * to be skipped, and nothing is asked of a process that is already gone. The
     * `env.win.items(fd, [])` at the end of `run` is the graceful door, and it is not the one an
     * icon outliving its process would come through. */
    rows.push({
      icon: env.std.iconForPath(`${BIN_DIR}/${TRAY_PROG}`, { isProgram: true }),
      flags: WITEM_TRAY,
      label: "Task Manager",
      run: () => [TRAY_PROG],
    });

    /* AND CAPPED, for the same reason the labels are: the list is published whole, so the 65th
     * row would take the other 64 with it. The cut is RECORDED rather than silent — a desktop that
     * is showing less than the filesystem holds has to say so. */
    const capped = next.slice(0, WIN_ITEM_CAP);
    if (capped.length < next.length) {
      account.refusals.push(
        `${next.length} rows is over WIN_ITEM_CAP ${WIN_ITEM_CAP}; ${next.length - capped.length} `
        + "not published");
    }
    const sent = env.win.items(made.fd, capped.map((row) => ({
      icon: row.icon, flags: row.flags, label: label(row.label),
    })));
    if (sent < 0) {
      account.refusals.push(`win_items: ${env.std.errnoName(sent)}`);
      return sent;
    }
    // THE PROCESS'S ARRAY MATCHES THE KERNEL'S LIST FROM HERE, and not before: `WEV_ITEM` carries
    // an index into exactly this list.
    published = capped;
    account.publishes += 1;
    account.items = sent;
    return sent;
  };

  /**
   * M20. THE DESKTOP'S OWN CONTEXT MENU, as rows of exactly the shape `publish` builds — a label,
   * an icon, `WITEM_*` flags, and what the row MEANS as a function this process runs.
   *
   * IT IS RAISED AND NOT DRAWN (`win_menu`), and that is what decides the contents: an activation
   * comes back as a `WEV_ITEM` on this window's fd, so a row whose effect lived in the page could
   * not be carried out from the event at all. Every row here is one of this program's own verbs,
   * which is the rule the published rows already follow — a row that opened nothing would be the
   * live-looking-button defect with a label on it.
   *
   * ONE MENU AND NOT THE VIEW'S TWO. Windows 7 raises a second menu whose subject is the icon
   * under the pointer, and the ask this program receives cannot name one: a `WEV_POINTER` carries
   * x, y and the button mask, and WHERE an icon sits is the view's own fact — the positions are a
   * property of the display and not of this process (`src/wm/desktop.mjs`). So this is the menu
   * over bare desktop, and the icon's menu stays with the selection it acts on.
   *
   * THE SESSION DIRECTORY IS RESOLVED PER RAISE, for `publish`'s reason: it is a `stat`, and a
   * cached copy is the kind of fact that goes stale between two right-clicks.
   */
  const contextRows = () => {
    const session = env.std.sessionDir(env);
    return [
      {
        icon: WICON_TERMINAL,
        flags: WITEM_CONTEXT,
        label: "Open a terminal",
        run: () => ["term", "--ceiling", String(ceiling)],
      },
      {
        icon: WICON_FOLDER,
        flags: WITEM_CONTEXT,
        label: "Refresh the desktop",
        run: null,
        refresh: true,
      },
      { icon: 0, flags: WITEM_CONTEXT | WITEM_SEPARATOR, label: "", run: null },
      {
        icon: WICON_COMPUTER,
        flags: WITEM_CONTEXT,
        label: "Computer",
        run: () => ["files", "/"],
      },
      {
        icon: WICON_FOLDER,
        flags: WITEM_CONTEXT,
        label: "Programs",
        run: () => ["files", BIN_DIR],
      },
      {
        icon: WICON_FOLDER,
        flags: WITEM_CONTEXT,
        label: leafOf(session.dir),
        run: () => ["files", session.dir],
      },
    ];
  };

  /**
   * Pin or unpin one program: rewrite the list, then re-publish. Returns what to say about it.
   *
   * THE LIST IS RE-READ RATHER THAN TOGGLED IN MEMORY, so a change made from `editor` or `rm`
   * between two gestures is not silently reverted by the next pin — the file is the list, and this
   * program holds no second opinion about it.
   */
  const togglePin = (name) => {
    const path = env.std.configPathFor(env.std.sessionDir(env).dir, PINS_LEAF);
    const have = readPins(env, path, account).names;
    const next = have.includes(name) ? have.filter((n) => n !== name) : [...have, name];
    const r = writePins(env, path, next, account);
    /* RE-PUBLISHED EITHER WAY, AND `publish` RE-READS THE FILE — so a refused write leaves the band
     * showing what the list still says rather than what the gesture asked for. A pin a reader
     * cannot persist must not look pinned: that is the live-looking-button defect with a reload
     * between the two halves of it. */
    publish();
    if (r < 0) return `refused ${env.std.errnoName(r)}`;
    account.pinsWritten += 1;
    return next.includes(name) ? `pinned ${name}` : `unpinned ${name}`;
  };

  /** The rows of the menu the kernel is HOLDING, and this process's own array of what they mean.
   *  A `WEV_ITEM` carrying `WITEM_CONTEXT` reports an index into THIS list and not into
   *  `published` — they are two lists, and row 2 of one is not row 2 of the other. */
  let openMenu = [];

  /** Raise the menu at a point in the window's own unit. Returns the row count, or the errno. */
  const raiseMenu = (x, y) => {
    const rows = contextRows();
    const n = env.win.menu(made.fd, x, y, rows.map((row) => ({
      icon: row.icon, flags: row.flags, label: label(row.label),
    })));
    if (n < 0) {
      account.refusals.push(`win_menu at ${x},${y}: ${env.std.errnoName(n)}`);
      return n;
    }
    // COMMITTED ONLY ONCE THE KERNEL HOLDS THE LIST, which is `publish`'s rule at a second door: a
    // refused raise that had already replaced this array would leave the kernel validating an
    // index against the previous menu and this process looking it up in the new one.
    openMenu = rows;
    account.menus += 1;
    return n;
  };

  /** Run one row. `spawn` AND NOT A SHELL: the path is this program's, the argv is this program's,
   *  and there is no string for a shell to re-parse. */
  const launch = (row) => {
    // A PIN IS NOT A SPAWN: the row's effect is a write and a re-publish, so it is answered here
    // rather than falling through to a path built out of a label.
    if (row.pin) return togglePin(row.pin);
    if (row.refresh) {
      publish();
      return "refresh";
    }
    if (typeof row.run !== "function") return "inert";
    const argvOf = row.run();
    const path = `${BIN_DIR}/${argvOf[0]}`;
    const pid = env.proc.spawn(path, argvOf);
    if (pid < 0) {
      account.refusals.push(`spawn ${path}: ${env.std.errnoName(pid)}`);
      return `refused ${env.std.errnoName(pid)}`;
    }
    account.launched.push({ pid, argv: argvOf });
    env.std.say(env, `${NAME}: ${argvOf.join(" ")} -> pid ${pid}\n`);
    return `pid ${pid}`;
  };

  publish();
  const pinsFrom = account.pinsFromFile ? account.pinsPath : "the default";
  env.std.say(env, `${NAME}: win ${made.win} on fd ${made.fd}, ${account.items} rows published, `
    + `${account.pins.length} pinned from ${pinsFrom}\n`);
  env.std.say(env, "double-click an icon, or use the start menu. Ctrl-C here ends the session.\n");

  for (;;) {
    if (performance.now() - t0 > ceiling) {
      account.why = `ceiling ${ceiling} ms reached`;
      break;
    }
    const r = env.std.unInterrupted(() => env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS));
    if (typeof r === "number") {
      if (r === -EINTR) { account.why = "interrupted"; break; }
      account.why = `poll: ${env.std.errnoName(r)}`;
      break;
    }
    const rev = r.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) {
      account.why = "the window hung up";
      break;
    }
    if (!(rev & POLLIN)) continue;
    const evs = env.win.read(made.fd, 64);
    if (typeof evs === "number") {
      if (evs === -EHOSTGONE) { account.why = "the window was destroyed"; break; }
      if (evs !== -EINTR) { account.why = `read: ${env.std.errnoName(evs)}`; break; }
      continue;
    }
    let done = false;
    for (const ev of evs) {
      if (ev.type === WEV_RESIZE || ev.type === WEV_FOCUS) continue;
      if (ev.type === WEV_POINTER) {
        /* M20. A RIGHT PRESS IS THE ASK FOR THE MENU, and the only pointer record this program
         * acts on. `pointerAt` and not `ev.a`/`ev.b`: the coordinates are signed and the record
         * reads them unsigned, so one place undoes that (constraint 225).
         *
         * THE POINT GOES BACK OUT UNCHANGED. `win_menu` takes the unit the event arrived in, and
         * the page converts it with the declared inverse of the conversion that produced it — so
         * the menu opens under the pointer that asked for it and this program does no arithmetic
         * on a number whose unit it cannot see. */
        const at = pointerAt(ev);
        if ((ev.mods & WPTR_DOWN) && (at.buttons & PTR_SECONDARY)) raiseMenu(at.x, at.y);
        continue;
      }
      if (ev.type === WEV_STATE) {
        // THE DESKTOP HAS NO SHOW STATE — the kernel refuses one (`WinMgr.setState`) — so an event
        // here would mean the two sides disagree. Recorded rather than ignored.
        account.states.push({ a: ev.a, b: ev.b });
        continue;
      }
      if (ev.type === WEV_ITEM) {
        /* `itemAt` AND NOT `ev.a`, because a DISMISSAL is a negative index and the field is read
         * unsigned: `-1` arrives as 4,294,967,295, which `published[...]` answers undefined for
         * and would be recorded as a row nothing published rather than as Esc. */
        const { index, where } = itemAt(ev);
        if (where & WITEM_CONTEXT) {
          /* THE MENU IS GONE EITHER WAY. The kernel closes it on the first report, choice or
           * dismissal (`WinMgr.activateItem`), so holding the rows past this point would let a
           * second report launch a row out of a menu nothing is showing. */
          const rows = openMenu;
          openMenu = [];
          if (index < 0) {
            /* ESC, OR A CLICK AWAY. Counted and not acted on: the record exists so a program that
             * raised a menu is not left holding a mode for ever, and this program's mode is the
             * `openMenu` array it just dropped. */
            account.menuDismissals += 1;
            continue;
          }
          const picked = rows[index];
          if (!picked) {
            account.refusals.push(`menu item ${index} is not a row this process raised`);
            continue;
          }
          account.menuChoices += 1;
          env.std.say(env, `${NAME}: ${picked.label} (menu row ${index}) -> ${launch(picked)}\n`);
          continue;
        }
        account.activations += 1;
        /* M22. `where` AND NOT THE ROW'S FLAGS. A pinned row carries `WITEM_TRAY` too — that bit is
         * what makes it a pin — and the shell sends `WITEM_MENU` when it launches one
         * (`Taskbar.launchPin`), so reading the row would count a pinned launch as a tray click. */
        if (where & WITEM_TRAY) account.trayActivations += 1;
        const row = published[index];
        if (!row) {
          account.refusals.push(`item ${index} is not a row this process published`);
          continue;
        }
        env.std.say(env, `${NAME}: ${row.label} (row ${index}) -> ${launch(row)}\n`);
        continue;
      }
      if (ev.type === WEV_KEY) continue;
      if (ev.type === WEV_CLOSE) {
        /* A DESKTOP DOES NOT CLOSE ON A CLOSE REQUEST, and it has no X to send one — the frame has
         * no caption. If one arrives it is counted and refused, which is a program exercising the
         * close CONTRACT: the request is the page's and the answer is the program's
         * (constraint 44). */
        account.refusals.push("a close request: a desktop has nothing to close to");
        continue;
      }
      if (ev.type === WEV_DESTROYED) {
        account.why = `win ${ev.a} was destroyed`;
        done = true;
        break;
      }
    }
    if (done) break;
  }

  env.win.items(made.fd, []);
  env.win.destroy(made.fd);
  env.std.say(env, `${NAME}: ${account.why}. ${account.activations} activations, `
    + `${account.launched.length} launched, ${account.menus} menus `
    + `(${account.menuChoices} picked, ${account.menuDismissals} dismissed), `
    + `${account.pins.length} pinned, ${account.trayActivations} tray clicks\n`);
  return { exit: 0, ...account };
}
