// `desktop`: the process behind the desktop and the start menu.
//
// The contract this program is written against is in src/bin/true.mjs.
//
// THE SHELL IS DATA FROM A PROCESS AND NOT A PAGE'S HARD-CODED LIST. This program opens one
// window, takes the `WROLE_DOCK` role, reads the filesystem, and publishes what it found as rows:
// the programs in `/usr/bin` flagged for the start menu, the jump lists, the tray and its pins. The
// page draws those rows as menu entries, and when one is activated the kernel queues a `WEV_ITEM`
// on this window's own fd — so this program decides what opening something means.
//
// WHY THAT DIVISION. A start-menu row needs a label and a picture the page can draw, and the page
// cannot read a filesystem. The row is the seam: `docs/DECISIONS.md` D39.
//
// THE DESKTOP'S ICONS ARE NOT THIS PROGRAM'S. `files --desktop` holds `WROLE_DESKTOP` and draws
// `${sessionDir}/Desktop` onto a kernel-owned surface with its own grid (D43). This process holds
// `WROLE_DOCK` — EWMH's `_NET_WM_WINDOW_TYPE_DOCK`, a window that exists to publish rows and
// renders nothing, which is why `src/wm/aero.mjs` gives `.is-dock` `display: none` rather than an
// opacity. They are DIFFERENT EWMH TYPES on different clients, and sharing one role makes the two
// a conflict.
//
// IT STILL PUBLISHES `WITEM_DESKTOP` ROWS AND THEY ARE DRAWN by `src/wm/taskbar.mjs`, as the start
// menu's right-hand places column. The flag names a PLACE a row may appear, and the icon grid is
// not one of them; the column is.
//
// **`raiseMenu` BELOW IS UNREACHABLE FROM THIS PROCESS, AND THE CODE IS KEPT DELIBERATELY.** A dock
// window is `display: none`, so it receives no browser event of any kind and `#wirePointer` is
// wired on a SURFACE only — this process gets no `WEV_POINTER`. The menu a reader meets over bare
// desktop is `files --desktop`'s, raised with `win_menu` from a real `WEV_POINTER` on its own
// surface. The rows, the dismissal handling and the kernel path here are correct and are exercised
// by `files` in `www/m20.html`; nothing in `src/bin/` can give a `display: none` window a pointer.

import {
  WITEM_LABEL_MAX, WIN_ITEM_CAP,
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE, ENOENT, EPERM,
  O_WRONLY, O_CREAT, O_TRUNC, O_EXCL,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_STATE, WEV_ITEM,
  WROLE_DOCK, WITEM_DESKTOP, WITEM_MENU, WITEM_JUMP, WITEM_CONTAINER, WITEM_SEPARATOR,
  WITEM_CONTEXT, WITEM_TRAY, WPTR_DOWN, pointerAt, itemAt,
  WICON_COMPUTER, WICON_FOLDER, WICON_TERMINAL, WICON_THEME, WICON_CONTROL,
  SCHEME_DARK, SCHEME_LIGHT, SCHEME_NAME,
  DT_DIR, DT_LNK, S_IFMT, S_IFDIR,
} from "/src/abi.mjs";

const NAME = "desktop";

/** The control panel, for the rows that open it. DECLARED HERE AND NOT BESIDE `TRAY_PROG`,
 *  because `OPENS_OWN_WINDOW` reads it at module scope and a `const` below that table leaves
 *  the read in its temporal dead zone — thrown at load, and invisible to `node --check`. */
const CONTROL_PROG = "control";

/**
 * The mode a copied shortcut gets. 0o644 AND NOT THE BASE'S 0o444: the copy is the READER'S file
 * from the moment it lands, and one they could not rename, edit or delete would be a shortcut the
 * desktop owned rather than one they put there.
 *
 * The SUFFIX is `std.DESKTOP_ENTRY_EXT`, because three readers test for it.
 */
const DESK_ENTRY_MODE = 0o644;

/** Where the programs are. The start menu is this directory filtered by `OPENS_OWN_WINDOW`, so a
 *  program added to `src/kernel/providerfs.mjs`'s manifest reaches the menu only once that set
 *  names it — which is `docs/PROCEDURES.md` §5 step 4, and is now load-bearing rather than
 *  cosmetic. A manifest row alone puts the program in `/usr/bin` and on a prompt, nowhere else. */
const BIN_DIR = "/usr/bin";

/**
 * THE SHORTCUTS THAT ARE **LOCATIONS A SYMLINK CAN REACH**, AND WHY THEY ARE NOT FILES OF INI.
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
 * **TWO ROWS AND NOT THREE: `Programs` IS A LAUNCHER BY CHOICE AND NOT BY NECESSITY.** A symlink
 * whose target crosses a mount point DOES resolve — `CrossMount` in `src/fs/vfs.mjs`,
 * `walkCrossings` in `src/fs/mounts.mjs`, `atPath` in `src/kernel/calls.mjs` (constraint 329) — so
 * `-> BIN_DIR` would work, where it once answered ENOENT and drew a generic PAGE.
 * `programs.desktop` keeps its `Exec=files /usr/bin` because that is a launcher the spec is happy
 * with; making it a symlink moves the icon, `_landing_shortcuts` and the Firefox gate together.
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
   * survives the home being renamed. A symlink has no `Name` field, so the FILENAME is the label
   * (`src/bin/files.mjs`'s `makeRow`), and this is it. */
  Object.freeze({ name: "Home", target: (session) => session.dir }),
]);

/**
 * THE PROGRAMS THAT OPEN A WINDOW OF THEIR OWN, which is the same question as which ones the start
 * menu lists. Everything else in `/usr/bin` writes to stdout and owns nothing, and a row for one of
 * those is a row with nothing behind it: spawned bare it writes to a stdout nobody is showing and
 * exits, and wrapped in a terminal it is a prompt a reader could have opened themselves. Either way
 * `cat`, `ls`, `grep` and `wc` are not applications, and 30 of this directory's 45 programs are
 * exactly that — the menu was 44 rows and is 14 (constraint 290).
 *
 * So the set is the menu's membership test, which is what a Linux menu does by reading desktop
 * entries off disk: coreutils ships none, so no menu carries a row for `ls`
 * (<http://specifications.freedesktop.org/menu/latest/>). It stays an allowlist — a new program is
 * absent until someone says it draws a window, and the cost of that default being wrong is a
 * missing row rather than a row that silently does nothing.
 *
 * Opening a window is necessary and not sufficient. `fbtest` opens one and is deliberately absent,
 * because what it is for is the report it writes to stdout: a terminal beside its window is the
 * half a reader came for, and a benchmark is run from a prompt. `doom` is listed because its
 * window is the whole of it: its stdout is an account written at exit.
 */
/* `screensaver` is deliberately NOT in the set below, and the check is what settled it.
 *
 * The membership reads like "does this program draw its own window", and a screen saver does — so
 * it was added. `scripts/check.py`'s `landing` then clicked its menu row and waited, and the row
 * came back `opened: false`: the set's real contract is the one that check enforces, which is that
 * A MENU CLICK OPENS A WINDOW PROMPTLY. A saver's whole design is that it does not — it waits out
 * X11's own 600 s first — so it cannot satisfy that contract and must not claim to.
 *
 * SO IT HAS NO MENU ROW AT ALL, which is a change from what this paragraph said when it was
 * written: being outside the set used to mean a row reading `screensaver (in a terminal)`, and
 * constraint 290 now means no row (460 is the slice). The two reasons agree rather than conflict —
 * a program that cannot promise a window on a click is not an application, and a menu lists
 * applications — but the consequence moved, so the sentence about `term --run screensaver` is gone
 * rather than left to read as current.
 *
 * NOTHING IS LOST, because a click was never how a reader meets this one. It arms itself on an
 * idle timer, so the route a reader actually has is the one that matters: `screensaver -n` at a
 * prompt shows it at once, and `/usr/doc/screensaver.txt` leads with that.
 *
 * TWO SEPARATE BREAKAGES CAME OUT OF ONE ADDITION, and both were named precisely by the gate rather
 * than guessed at. The first was a comment written BETWEEN the elements of the literal below:
 * `landing` parses it to derive the program set and resolves string literals and a short list of
 * named constants and nothing else, so it reported `which is neither a string literal nor one of
 * the constants this parser resolves` and turned the whole check BROKEN — refusing rather than
 * quietly dropping the element it could not read.
 */
const OPENS_OWN_WINDOW = new Set([
  "term", "winopen", "files", "img", "paint", "editor", "top", "strace",
  "doom", "syscount", "debugfs", "wchan", "inspect", "pdfview", "mdview",
  CONTROL_PROG, NAME,
]);

/** Programs the menu does not list even though they draw a window. TWO ENTRIES AND A REASON EACH,
 *  and in both cases the reason is that the row could not do anything:
 *
 *  - a second `desktop` is refused by the kernel with -EBUSY (there is one desktop, and
 *    `WinMgr.setRole` enforces it), so a row for it would be a row that always fails.
 *  - `mdview` NEEDS A DOCUMENT. A menu row launches a program with argv `[name]` and nothing else,
 *    and this ABI gives a viewer no way to be handed a file afterwards, so the row would open a
 *    window that says `usage:` and exits. `src/bin/pdfview.mjs` answers the same problem the other
 *    way — it ships one sample document and keeps its row — and that choice is available only to a
 *    viewer of a format this tree HAS a sample of. A reader reaches `mdview` by opening a `.md`,
 *    which is what the association is for (`OPENS_FILES` in `src/libos/std.mjs`).
 *
 *  It is the spec's `NoDisplay` — *"this application exists, but don't display it in the menus"*
 *  (<http://specifications.freedesktop.org/desktop-entry/latest/recognized-keys.html>) — and so it
 *  subtracts from `OPENS_OWN_WINDOW` rather than from `/usr/bin`. A program that owns no window is
 *  not hidden, it simply has no entry to display; that test is `OPENS_OWN_WINDOW`'s. */
const HIDDEN_FROM_MENU = new Set([NAME, "mdview"]);

/**
 * WHERE THE TASKBAR'S PIN LIST LIVES: a file in the session's own tree, beside `Desktop`.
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
 */
/* THE LEAF IS A NAME AND NOT A DOTFILE, BECAUSE THE DIRECTORY IS ALREADY HIDDEN.
 * `$XDG_CONFIG_HOME` — `~/.config` by default — is "the base directory relative to which
 * user-specific configuration files should be stored", and the specification's own stated purpose
 * is "to limit the pollution of the `$HOME` directory"
 * (<http://specifications.freedesktop.org/basedir/latest/>). `std.CONFIG_HOME_REL` is that
 * directory's one definition and `std.configPathFor` the one place a path under it is built.
 *
 * THERE IS NO MIGRATION FROM AN OLDER LOCATION, AND THAT IS STATED RATHER THAN DONE. `readPins`
 * treats an absent file as "nobody has pinned anything" and returns `DEFAULT_PINS`, so a reader who
 * pinned something under an older leaf gets two default buttons back. The alternative is a program
 * that moves a file at boot, which constraint 28 forbids in the one direction and constraint 311's
 * clobber makes unsafe in the other. Any older file is left exactly where it is. */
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

/** The program the tray's status icon stands for. The icon stands for THIS process — the shell
 *  is running — and the one verb worth a status icon is show me what else is. */
const TRAY_PROG = "top";

/** The program a scheme is actually changed by, from every one of the three switches. A tray row
 *  that wrote the file itself would be a second writer and a second broadcaster of one fact. */
const SCHEME_PROG = "color-scheme";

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
 * THE LOCATION SHORTCUTS, AS SYMLINKS, IN A DESKTOP FOLDER CREATED A MOMENT AGO.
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
    /* THE MENU'S THREE COUNTS, SEPARATE FROM `activations`. A context menu's rows are not the
     * published list (`win_menu` validates an index against its own), so one counter over both
     * would make a check unable to tell a row picked from a menu from an icon double-clicked —
     * which is the only difference between the two routes a reader has. `menuDismissals` is the
     * one that must be non-zero for Esc to be reported rather than swallowed. */
    menus: 0, menuChoices: 0, menuDismissals: 0,
    /* BOTH DIRECTORIES AND THE REASON, because a driver reading `deskDir` alone cannot tell a
     * desktop folder inside the session's tree from one under the read-only base (D40).
     * `sessionWhy` is "" exactly when the tree is there. */
    deskDir: "", madeDeskDir: false, sessionDir: "", sessionWhy: "",
    /* WHICH LOCATION SHORTCUTS WERE LINKED, beside `skelCopied` which is what was COPIED.
     * Two lists because they are two mechanisms with two failure modes: a copy can fail on bytes
     * and a symlink cannot, and a reader whose desktop is short needs to know which half is
     * missing. */
    skelLinked: [],
    /* THE PINS AS PUBLISHED, where the list came from, and how many times this process wrote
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
    /* THE SCHEME AS THIS PROGRAM LAST READ IT, and how many times a signal made it re-publish.
     * `signalRepublishes` is the only evidence a check has that the broadcast reached THIS
     * process: it publishes rows rather than pixels, so a re-skin is invisible in its window. */
    scheme: "", schemeFromFile: false, schemeWhy: "", signalRepublishes: 0,
  };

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
  /* `WROLE_DOCK` AND NOT `WROLE_DESKTOP` (D43). The desktop's icons are a `files --desktop`
   * process's, and one role cannot serve both: `files` holds `WROLE_DESKTOP` for the grid, so a
   * lookup that found THIS window by that role would find a window publishing no start menu, no
   * jump list and no tray. `src/wm/taskbar.mjs`'s `dockEntry()` is the lookup for rows and
   * `desktopEntry()` the lookup for the surface, which is why those two are split.
   *
   * THE UNIQUENESS CHECK DOES NOT APPLY HERE, and that is deliberate in the kernel rather than
   * incidental: `WinMgr.setRole` refuses a SECOND desktop with -EBUSY because one desktop is a
   * z-order fact, and allows a second dock because a second row provider is merely another process
   * the shell can render (`src/kernel/wins.mjs`). So this process does not race `files` for a role,
   * and the two orders of staging are both legal. */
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
   * ON A VOLUME WITH NO SESSION TREE the directory is under the read-only base, the `mkdir` is
   * REFUSED by name in `account.refusals`, and nothing is copied — so the desktop has the one row
   * this program still invents, the terminal. The start menu, the jump lists and the tray are
   * unaffected: they are rows about `/usr/bin`, which is mounted either way.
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
    // AND THE LOCATIONS, AS SYMLINKS. After the copy, so a name the skel ships wins a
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
    /* RESOLVED PER PUBLISH AND NOT ONCE AT STARTUP. `Refresh` is this ABI's whole answer to
     * having no inotify, so a reader who asks for a re-read must get the filesystem as it is now —
     * and the session's tree is a `stat`, which is exactly the kind of fact a cached copy gets
     * wrong. */
    const session = env.std.sessionDir(env);
    /* `std.desktopDir` AND NOT A JOIN HERE. `files --desktop` draws this directory's entries, so
     * where the desktop is is a fact TWO programs need and the leaf lives in `src/libos/std.mjs`
     * beside `sessionDir`/`HOME_DIR`. The directory is still THIS program's to create and
     * populate. */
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
    /** Which published row each program's menu entry is, by name. The pin toggles are published as
     *  Actions on those rows (`WIT_OWNER` in `src/abi.mjs`), so each one needs its program's index
     *  and the index is only known while the row is being pushed. */
    const menuRowOf = new Map();
    /* FOUR OF THE FIVE SHORTCUTS ARE FILES, AND ONE IS A ROW THIS PROGRAM INVENTS.
     *
     * THE TERMINAL IS THE ONE THAT CANNOT BE A FILE. Its argv carries THIS PROCESS'S park ceiling
     * (`-c`, which `www/shell.mjs` always passes), and an `Exec` in a file could only hold a
     * constant — a shortcut pinning the ceiling at this module's default would be a terminal that
     * outlived or died before the desktop that opened it. It is published LAST, so the file rows
     * keep the order a reader already had. */
    ensureDeskDir(deskDir, session);
    const desk = env.std.listDir(env, deskDir);
    if (typeof desk === "number") {
      account.refusals.push(`${deskDir}: ${env.std.errnoName(desk)}`);
    } else {
      for (const entry of desk) {
        if (entry.name === "." || entry.name === "..") continue;
        const path = `${deskDir}/${entry.name}`;
        const isDir = entry.type === DT_DIR;
        /* A SYMLINK IS RESOLVED, AND WITHOUT THIS THE START MENU OPENS THE EDITOR ON ONE.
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
        // `FORMAT_BY_EXT` and `iconForPath`. Two programs read it: this one and `files`, whose
        // activation verb opens the same association.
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
    /* THE CONTROL PANEL, BESIDE THE TERMINAL AND FOR ITS REASON: Windows 7's right column is the
     * places a reader goes, and Control Panel is one of them. It is a FIXED row rather than a
     * `Desktop` directory entry because it is not a file — the same split the Recycle Bin is on
     * (328) — so a reader who empties their Desktop still has it.
     *
     * `WICON_CONTROL` AND NOT `WICON_THEME`: the panel is where settings live and the scheme is one
     * setting, which is the whole argument for the second icon id. The tray switch below keeps
     * `WICON_THEME`, so the two pictures say which is which. */
    rows.push({
      icon: WICON_CONTROL,
      flags: WITEM_DESKTOP | WITEM_MENU,
      label: "Control Panel",
      run: () => [CONTROL_PROG],
    });

    /* THE PIN LIST, RE-READ PER PUBLISH for `sessionDir`'s reason: it is a file a reader can
     * change — with this program's own menu, with `editor`, or with `rm` — and a cached copy is the
     * thing every one of those routes would have to remember to invalidate. */
    const pinsPath = env.std.configPathFor(session.dir, PINS_LEAF);
    const asked = readPins(env, pinsPath, account);
    /* THE SCHEME, RE-READ PER PUBLISH for the pin list's reason, and recorded. This program draws no
     * colours — the page draws every row it publishes — so the scheme is here only to LABEL the tray
     * switch with what pressing it will do. */
    const schemeRead = env.std.readScheme(env, env.std.schemePathFor(session.dir));
    const schemeNow = schemeRead.scheme;
    account.scheme = SCHEME_NAME[schemeNow] || String(schemeNow);
    account.schemeFromFile = schemeRead.fromFile;
    if (schemeRead.why) account.schemeWhy = schemeRead.why;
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
       * THIS IS HOW A PACKAGE REACHES A MENU ON ANY LINUX, and it is the half `dpkg install` could
       * not do for itself: the installer puts `usr/share/applications/x.desktop` on disk because
       * the package names that path, and whoever draws the menu reads the directory. Nothing is
       * hard-coded about `hello` — a second package appears here for free, which is the whole
       * point of reading a directory rather than a list
       * (`docs/research/10-freedesktop-shell.md`).
       *
       * `/usr/bin` IS NOT WHERE THESE LIVE and cannot be: it is a read-only provider mount, so a
       * package installs under the session tree. That is why this is a SECOND source of rows and
       * not more entries in the loop above.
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

      /* ONLY THE PROGRAMS THAT DRAW A WINDOW (constraint 290). The argument is at
       * `OPENS_OWN_WINDOW` and is not restated here; what matters at this line is that the two
       * `continue`s are different questions — `HIDDEN_FROM_MENU` is the spec's `NoDisplay` over an
       * application, and the second is whether there is an application at all. */
      for (const name of names) {
        if (HIDDEN_FROM_MENU.has(name)) continue;
        if (!OPENS_OWN_WINDOW.has(name)) continue;
        /* The index is taken before the push, because it is what the program's pin toggle carries
         * as its `owner` and the two must be the same number. `rows` IS `next` — one array under
         * two names — so this is the index the kernel will validate a `WEV_ITEM` against. */
        menuRowOf.set(name, rows.length);
        rows.push({
          icon: env.std.iconForPath(`${BIN_DIR}/${name}`, { isProgram: true }),
          flags: WITEM_MENU | (pinned.has(name) ? WITEM_TRAY : 0),
          label: name,
          run: () => [name],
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
     * The pin gesture: One toggle per pinnable program, Published as an action on that program'S
     * Own row.
     *
     * A pin is a program and not a file, so the start menu is the surface it belongs to — and
     * Windows 7 keeps "Pin to Taskbar" on the right-click of a Start-menu entry, not as a row of
     * its own. `WIT_OWNER` (`src/abi.mjs`) is what makes that expressible: the toggle keeps
     * `WITEM_MENU`, so its index still validates against the published list, and the owner tells
     * the shell to draw it on the owning row's context menu instead of inline.
     *
     * **A Flat set was the shape until 2026-12-16 And the reason it gave was real**: `win_menu` has
     * no submenu, and nothing in this ABI lets a PROCESS raise a menu over a start-menu row — that
     * row is the shell's DOM and a program never hears it was hovered. What that argument missed is
     * that the process does not have to raise it. The rows are already published and the page
     * already holds them, so the page can draw them on a right-click without learning anything new
     * and without a second way to start a program: the activation it sends back is the same
     * `WITEM_MENU` index it would have sent from an inline row. D39's seam is unmoved — the rows
     * are still the process's and the drawing is still the page's.
     */

    /* A JUMP LIST FOR THIS WINDOW, so the taskbar has something to show for the desktop — and so
     * one list really does serve three renderings. `term` is the row a reader wants from a
     * right-click on the desktop's own button. */
    rows.push({
      icon: WICON_TERMINAL,
      flags: WITEM_JUMP,
      label: "Open a terminal",
      run: () => ["term", "--ceiling", String(ceiling)],
    });
    /* THE NOTIFICATION AREA'S ONE ICON: `WITEM_TRAY` AND NOTHING ELSE. With `WITEM_MENU` it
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
    /* THE SCHEME SWITCH, IN THE NOTIFICATION AREA — the bottom right, which is where the reader
     * asked for one.
     *
     * THE LABEL NAMES WHAT THE PRESS WILL DO AND NOT WHAT IS TRUE NOW, which is what makes it a
     * switch rather than a readout: `Dark theme` under a light desktop. It is derived from the
     * scheme read above, per publish, so a change made at a prompt or in the control panel corrects
     * it — `run` is what `-EINTR` re-publishes for.
     *
     * TWO STATES AND NOT THREE. `auto` is a real scheme and it is NOT on this row: a reader cycling
     * light → dark → auto would pass through a state whose appearance depends on their browser, and
     * from `auto` the next press is unpredictable from the label. The control panel offers all
     * three, where a radio list can show which one is current.
     *
     * IT SPAWNS AND DOES NOT WRITE. `color-scheme` is the one writer and the one thing that signals
     * every process, so this row is the same gesture a reader could type. */
    rows.push({
      icon: WICON_THEME,
      flags: WITEM_TRAY,
      label: `${schemeNow === SCHEME_DARK ? "Light" : "Dark"} theme`,
      run: () => [SCHEME_PROG, SCHEME_NAME[schemeNow === SCHEME_DARK ? SCHEME_LIGHT : SCHEME_DARK]],
    });

    /* The pin toggles come last because the cap cuts the tail, and that makes the casualty a
     * choice rather than an accident. This list carries five surfaces — desktop icons, the start
     * menu, these toggles, the jump list and the tray — through one `WIN_ITEM_CAP`, so on a
     * system with enough programs the sum overflows while no single surface does. It was measured
     * overflowing at 44 menu rows: 65 to 68 rows against a cap of 64, bounded by driving
     * `check_m22` at 64, 68, 72 and 256. **That condition no longer obtains and the order is kept
     * anyway**: constraint 290 cut the menu to the 14 programs that draw a window, so the list
     * publishes 31 rows (measured by `check.py --only landing`, `menuRows`) and nothing is cut.
     * The order is what the cap costs WHEN it binds, and the next surface or the next dozen
     * programs bring it back. When the tray was pushed last it was the first row cut, so the
     * notification area emptied and `check_m22`'s three tray clauses went red while every menu
     * row still drew. A toggle is the only one of the five that is reachable another way — the
     * band's own context menu pins the same program — so it is the one that may go.
     */
    if (pinnables.length) {
      const pinned = new Set(account.pins);
      for (const name of pinnables) {
        /* No row without its program'S INDEX. `pinnables` is derived from the same `names` the menu
         * loop walked and `pinnable` already requires `OPENS_OWN_WINDOW`, so a miss here is not a
         * reachable state — but an owner guessed at would be an action on whatever row happened to
         * sit at that index, so it is recorded and dropped instead of defaulted. */
        const owner = menuRowOf.get(name);
        if (owner === undefined) {
          account.refusals.push(`pin ${name}: no menu row to hang the toggle on`);
          continue;
        }
        rows.push({
          icon: env.std.iconForPath(`${BIN_DIR}/${name}`, { isProgram: true }),
          flags: WITEM_MENU,
          label: `${pinned.has(name) ? "Unpin" : "Pin"} ${name}`,
          run: null,
          pin: name,
          owner,
        });
      }
    }

    /* AND CAPPED, for the same reason the labels are: the list is published whole, so the 65th
     * row would take the other 64 with it. The cut is RECORDED rather than silent — a desktop that
     * is showing less than the filesystem holds has to say so. */
    const capped = next.slice(0, WIN_ITEM_CAP);
    if (capped.length < next.length) {
      account.refusals.push(
        `${next.length} rows is over WIN_ITEM_CAP ${WIN_ITEM_CAP}; ${next.length - capped.length} `
        + "not published");
    }
    /* The owner survives the cap because it points backwards. A toggle's owner is its program's
     * menu row, pushed earlier into this same array, so a cut that takes the TAIL can drop a toggle
     * but never the row it names.
     *
     * It is recorded and not filtered, which is the opposite of what this block does for a long
     * label and is deliberate: removing a row here would shift every index after it away from the
     * list the kernel is about to validate against, which is this file's own `published = capped`
     * hazard one line down. So an owner past the end is left in, `encodeWinItems` refuses the list
     * whole, and the desktop loses every row loudly instead of launching the wrong one quietly. */
    const orphan = capped.find((row) => row.owner !== undefined && row.owner >= capped.length);
    if (orphan) {
      account.refusals.push(
        `row "${orphan.label}" owns row ${orphan.owner}, which the cap removed; win_items `
        + "will refuse the whole list");
    }
    const sent = env.win.items(made.fd, capped.map((row) => ({
      icon: row.icon, flags: row.flags, label: label(row.label), owner: row.owner,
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
   * THE DESKTOP'S OWN CONTEXT MENU, as rows of exactly the shape `publish` builds — a label,
   * an icon, `WITEM_*` flags, and what the row MEANS as a function this process runs.
   *
   * IT IS RAISED AND NOT DRAWN (`win_menu`), and that is what decides the contents: an activation
   * comes back as a `WEV_ITEM` on this window's fd, so a row whose effect lived in the page could
   * not be carried out from the event at all. Every row here is one of this program's own verbs,
   * which is the rule the published rows already follow — a row that opened nothing would be the
   * live-looking-button defect with a label on it.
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
      /* `Personalize` IS WINDOWS 7'S OWN LAST ROW on this menu, and it is the only row here that
       * leads anywhere but the file manager. Spelled `Appearance` because that is what the page is
       * titled and a menu that names a page the page does not is a menu a reader has to translate. */
      {
        icon: WICON_THEME,
        flags: WITEM_CONTEXT,
        label: "Appearance",
        run: () => [CONTROL_PROG],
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

  /* THE CLOCK THE WATCHDOG IS MEASURED AGAINST, set AFTER setup and not at `t0`: everything above
   * is this program STARTING and not this program idling, and none of it produces a wake
   * (constraints 239, 471). `t0` stays and is the whole lifetime, a different reading. */
  let lastWake = performance.now();

  for (;;) {
    // SINCE THE LAST WAKE, not since the start: see `lastWake` above.
    if (performance.now() - lastWake > ceiling) {
      account.why = `idle for ${ceiling} ms with the shell still up`;
      break;
    }
    /* NOT WRAPPED IN `unInterrupted`, AND THAT IS THE WHOLE OF HOW THIS PROCESS HEARS ABOUT A
     * SCHEME CHANGE. A pending signal answers -EINTR WITHOUT ISSUING THE CALL and clears the bit, so
     * the retry — correct for a FIRST syscall, which is what constraint 325 is about — makes the
     * second poll succeed and the loop never learns a signal arrived. The tray switch's label is
     * derived from the file, so a swallowed signal leaves it offering to switch to the scheme the
     * reader is already in.
     *
     * AND -EINTR IS A REFRESH AND NO LONGER THE END OF THE SESSION. It was `break` with
     * `why: "interrupted"`, which was safe only while the wrap made the case unreachable: every
     * signal that is fatal by disposition kills this process in the kernel and never returns here,
     * so a -EINTR that reaches this line is a signal somebody sent to be noticed. */
    const r = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof r === "number") {
      if (r === -EINTR) { account.signalRepublishes += 1; publish(); continue; }
      account.why = `poll: ${env.std.errnoName(r)}`;
      break;
    }
    /* THE WAKE. `nready` is the kernel's own count (`src/libos/syscall.mjs`), so this is not a
     * second definition of readiness derived from `revents` below. A timeout that expired with
     * nothing ready leaves it alone, which is what keeps the deadline reachable at all. A -EINTR is
     * NOT a wake: the signal is another process's, not a reader's. */
    if (r.nready > 0) lastWake = performance.now();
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
        /* A RIGHT PRESS IS THE ASK FOR THE MENU, and the only pointer record this program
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
        /* `where` AND NOT THE ROW'S FLAGS. A pinned row carries `WITEM_TRAY` too — that bit is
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
