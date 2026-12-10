// The program support library: what every program in `/usr/bin` would otherwise write out again.
// It lives in src/libos/ and not src/bin/lib/ so that `src/libos/process.mjs` has it in its own
// module graph: under src/bin/lib/ it would be fetched once per spawned process.
//
// EVERY FUNCTION HERE TAKES `env` AND HOLDS NOTHING — no module state, no cached fd, no capability
// closed over. Constraint 15's seam is that a process holds only integers, and a helper library
// caching a file description is the first thing that would break it.

import {
  E, MAX_INLINE, O_DIRECTORY, O_RDONLY, errName, S_IFMT, S_IFDIR,
  DOBJ_TEXT, DOBJ_PNG, DOBJ_BITMAP,
  WICON_GENERIC, WICON_FOLDER, WICON_TEXT, WICON_IMAGE, WICON_PROGRAM,
  WICON_TERMINAL, WICON_COMPUTER, WICON_TRASH, WICON_PAINT, WICON_EDITOR, WICON_FILES,
  WEV_CLIENT, clientBoxAt, pointerAt,
} from "../abi.mjs";

const ENC = new TextEncoder();
const DEC = new TextDecoder();

/**
 * WHERE A WINDOW OPENS IF ITS PROGRAM HAS NO OPINION, and why it is not the top-left corner.
 *
 * THE DESKTOP'S ICON COLUMN IS THE LEFT EDGE. `src/wm/desktop.mjs` fills cells down the first
 * column before starting the second (Windows 7's own order), so the icons occupy roughly x 8..94
 * from the top down — and `files`, `editor` and `paint` all asked for x:40, which lands squarely
 * on them. Measured in Firefox with `elementFromPoint`: after ONE launch, 3 of 4 icons answered
 * `window:files — /usr/bin` instead of their own icon, so a double-click on the next icon hit the
 * new window and did nothing. That is what "I'm unable to open anything" turned out to be.
 *
 * IT IS A USERLAND CONVENTION, which is why it lives here beside `FORMAT_BY_EXT` and
 * `iconForPath` rather than in the kernel or the shell: the kernel knows nothing about icons
 * (D39), and a program picks its own geometry. Three programs needed the same number, so it has
 * one definition. A program with a real opinion about where it belongs still states it —
 * `imgview` opens beside the file list on purpose.
 *
 * The KERNEL spreads what comes after: an exact corner collision steps down-right
 * (`WinMgr.#cascade`), so two windows from here do not land on the same pixel.
 */
export const WIN_ORIGIN_X = 160;
export const WIN_ORIGIN_Y = 48;

export function bytes(text) {
  return ENC.encode(text);
}

export function text(u8) {
  return DEC.decode(u8);
}

export function errnoName(r) {
  return errName(r < 0 ? -r : r);
}

/**
 * M27. An environment value, or `fallback` when the name is not set.
 *
 * THE SUGAR AND NOT A SECOND ROUTE. `env.proc.envGet` is the call; this collapses the one case most
 * callers have — "give me PATH or my own default" — so the `r < 0` test is written once instead of
 * at every reader. Anything that needs to tell -ENOENT from a value of `""` must use `envGet`
 * directly, which is why that distinction is not hidden here: it IS the distinction `export FOO=`
 * creates.
 *
 * EVERY negative errno takes the fallback, not only -ENOENT. A caller asking for a default has
 * nothing useful to do with -EINVAL over a malformed name either, and a branch that fell through on
 * one errno and threw on another would make a typo in a name a fault instead of a default.
 */
export function envOr(env, name, fallback) {
  const got = env.proc.envGet(name);
  return typeof got === "string" ? got : fallback;
}

/** Write a whole string to `fd`. Returns the byte count, or a NEGATIVE ERRNO, never a throw. */
export function out(env, fd, s) {
  return env.write(fd, ENC.encode(s));
}

export function say(env, s) {
  return out(env, 1, s);
}

/** stderr, which is never redirected into a pipeline, so a failing stage inside one still says so. */
export function warn(env, s) {
  return out(env, 2, s.endsWith("\n") ? s : `${s}\n`);
}

/** A program's own diagnostic: `name: subject: reason`, on stderr, with the exit code the caller
 *  should return. One renderer, so a reader can grep `grep:` across every program's output. */
export function complain(env, name, subject, reason, code = 1) {
  // `null` means "no subject"; `""` is a subject that happens to be empty. A truthiness test
  // treats `""` as absent and prints `sh: command not found` naming nothing at all.
  const has = subject !== null && subject !== undefined;
  warn(env, has ? `${name}: ${subject}: ${reason}` : `${name}: ${reason}`);
  return code;
}

export function complainErrno(env, name, subject, r, code = 1) {
  return complain(env, name, subject, errnoName(r), code);
}

/** Read `fd` to end of file. Returns bytes, or a NEGATIVE ERRNO. No size is asked for: a pipe and a
 *  terminal have none, and the short-count loop is what makes it correct over a slow writer —
 *  `read` returning 3 bytes is not end of file. `cap` stops a program's own input exhausting the
 *  renderer's heap, and hitting it is -EFBIG rather than a short read that looks like EOF. */
export function slurp(env, fd, cap = 8 * 1024 * 1024) {
  const chunk = new Uint8Array(MAX_INLINE);
  const parts = [];
  let total = 0;
  for (;;) {
    const n = env.fs.read(fd, chunk, 0, chunk.length);
    if (n < 0) return n;
    if (n === 0) break;
    total += n;
    if (total > cap) return -E.EFBIG;
    parts.push(chunk.slice(0, n));
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/** `slurp` decoded. A negative errno passes through unchanged, so a caller tests for a number. */
export function slurpText(env, fd, cap) {
  const r = slurp(env, fd, cap);
  return typeof r === "number" ? r : DEC.decode(r);
}

/** One file's whole contents as text, by path. Returns a string or a NEGATIVE ERRNO. */
export function readFileText(env, path, cap) {
  const fd = env.fs.open(path, O_RDONLY);
  if (fd < 0) return fd;
  try {
    return slurpText(env, fd, cap);
  } finally {
    env.fs.close(fd);
  }
}

/** Split text into lines, without inventing a last empty one. `"a\nb\n".split("\n")` ends in `""`,
 *  which gives `wc -l` and `grep -c` one line too many: a trailing newline terminates the last line
 *  rather than starting another. Text with no trailing newline still has its last line. */
/**
 * A whole file's BYTES by path, or a negative errno. `readFileText`'s sibling, and the second
 * caller is what justifies it being here: `src/bin/clip.mjs` had its own copy, and M14's `imgview
 * -f` needs the same three lines — a file's bytes under a format are what a typed clipboard is
 * about, and decoding them as text would corrupt every image.
 */
export function readFileBytes(env, path, cap) {
  const fd = env.fs.open(path, O_RDONLY);
  if (fd < 0) return fd;
  try {
    return slurp(env, fd, cap);
  } finally {
    env.fs.close(fd);
  }
}

export function lines(s) {
  if (s === "") return [];
  const out2 = s.split("\n");
  if (out2[out2.length - 1] === "") out2.pop();
  return out2;
}

/** Call `onLine(text, number)` for each line of `fd`, STREAMING — not `slurp` then split, and the
 *  difference is a hang: a filter that reads its whole input first turns `yes | grep y | head -1`
 *  into a program that never prints (constraint 134). `onLine` returning `false` stops the read, so
 *  a caller can give up early and let its writer see EPIPE. `maxLine` answers -EFBIG. */
export function eachLine(env, fd, onLine, { maxLine = 1024 * 1024 } = {}) {
  // Its own decoder, not the module's: `{stream: true}` makes a TextDecoder STATEFUL across calls,
  // so a shared one would carry a split character into the next unrelated `text()` call.
  const dec = new TextDecoder();
  const buf = new Uint8Array(MAX_INLINE);
  let rest = "";
  let number = 0;
  for (;;) {
    const n = env.fs.read(fd, buf, 0, buf.length);
    if (n < 0) return n;
    if (n === 0) break;
    rest += dec.decode(buf.subarray(0, n), { stream: true });
    let cut = rest.indexOf("\n");
    while (cut >= 0) {
      number += 1;
      if (onLine(rest.slice(0, cut), number) === false) return 0;
      rest = rest.slice(cut + 1);
      cut = rest.indexOf("\n");
    }
    if (rest.length > maxLine) return -E.EFBIG;
  }
  // A truncated multi-byte character at end of input becomes a replacement character, not nothing.
  rest += dec.decode();
  if (rest !== "") {
    number += 1;
    onLine(rest, number);
  }
  return 0;
}

/** Every entry of a directory fd, through `readdir`'s cookie protocol. An empty batch is the end;
 *  `cookie === entries.length` is not, because a directory can run out exactly at a batch boundary.
 *  `rounds` bounds the loop, so a filesystem answering non-empty for ever reports, not hangs. */
export function readdirAll(env, fd, rounds = 4096) {
  const all = [];
  let cookie = 0;
  for (let i = 0; i < rounds; i += 1) {
    const r = env.fs.readdir(fd, cookie);
    if (typeof r === "number") return r;
    if (r.done) return all;
    all.push(...r.entries);
    cookie = r.cookie;
  }
  return -E.EOVERFLOW;
}

/** A directory's entries by path. Returns an array or a NEGATIVE ERRNO. */
export function listDir(env, path) {
  // O_DIRECTORY is required, not optional: both filesystems here answer EISDIR without it, which
  // is constraint 82's divergence from Linux.
  const fd = env.fs.open(path, O_RDONLY | O_DIRECTORY);
  if (fd < 0) return fd;
  try {
    return readdirAll(env, fd);
  } finally {
    env.fs.close(fd);
  }
}

/**
 * A tiny getopt: single-letter flags, with an optional argument. An unknown letter is reported, so
 * `head -5` — a real idiom this does not support — says so instead of treating 5 as a filename.
 *
 * @param {string[]} args  argv WITHOUT the program name.
 * @param {string} spec    letters that are flags; a letter followed by `:` takes an argument.
 * @returns {{flags: object, operands: string[], bad: string|null, why: string}} `why` separates
 *          "unknown" from "missing-argument", or `head -n` is told to type what it just typed.
 */
export function getopt(args, spec) {
  const takesArg = new Set();
  const known = new Set();
  for (let i = 0; i < spec.length; i += 1) {
    const letter = spec[i];
    if (letter === ":") continue;
    known.add(letter);
    if (spec[i + 1] === ":") takesArg.add(letter);
  }
  const flags = Object.create(null);
  const operands = [];
  let i = 0;
  for (; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--") { i += 1; break; }
    if (arg.length < 2 || arg[0] !== "-") { operands.push(arg); continue; }
    for (let c = 1; c < arg.length; c += 1) {
      const letter = arg[c];
      if (!known.has(letter)) return { flags, operands, bad: `-${letter}`, why: "unknown" };
      if (!takesArg.has(letter)) { flags[letter] = true; continue; }
      // The rest of this word, or the next word. `-n3` and `-n 3` are the same option.
      const inline = arg.slice(c + 1);
      if (inline) { flags[letter] = inline; c = arg.length; continue; }
      i += 1;
      if (i >= args.length) {
        return { flags, operands, bad: `-${letter}`, why: "missing-argument" };
      }
      flags[letter] = args[i];
      c = arg.length;
    }
  }
  for (; i < args.length; i += 1) operands.push(args[i]);
  return { flags, operands, bad: null, why: "" };
}

/** A non-negative integer option, or null. The refusal belongs to the program: `Number("banana")`
 *  is NaN, which compares false against every bound and so behaves like `-n 0`. */
export function wholeNumber(s) {
  if (typeof s !== "string" || !/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** A usage error. 127 is the shell's own "command not found" and is not a program's to return. */
export const EXIT_USAGE = 2;

/**
 * ONE RETRY ON -EINTR. Returns whatever `call` answered.
 *
 * `-EINTR` IS A NORMAL RETURN AND NOT A FAILURE (`src/libos/syscall.mjs`): the syscall entry check
 * INTERRUPTS rather than observes, so a pending signal bit answers -EINTR *without issuing the
 * call*. A caller that reads it as the call's verdict is reading a verdict that was never reached.
 *
 * IT WAS WRITTEN OUT IN SEVEN PROGRAMS, identically — `files`, `desktop`, `editor`, `imgview`,
 * `paint`, `winopen` and `term`, which between them held 14 call sites — and the first reading of
 * that number was THREE, from the three files that happened to turn up in one grep. `docs/
 * PRACTICES.md` P9's rule arriving again: a count of call sites is re-grepped and never cited.
 * `sessionDir` below is the eighth caller and the one that earned the move — and it earned it as a
 * DEFECT rather than as tidiness.
 *
 * **MEASURED, 2026-12-03, and it is the whole of why `~` was `/usr/share`.** `src/bin/sh.mjs`
 * resolves its home ONCE at startup through `sessionDir`, and that `stat` is among the first
 * syscalls a freshly spawned process makes. On the landing desktop it answered **-EINTR**, read as
 * "there is no home", so the shell fell back to the read-only base: `pwd` -> `/usr/share`,
 * `echo $HOME` -> `/usr/share`, while `files` — whose first syscall is elsewhere — had the session
 * tree and the window title said so. The same call twenty lines later answered the directory. No
 * errno reached a reader, no refusal was recorded, and the suite was green.
 *
 * ONE RETRY AND NOT A LOOP, which is the seven copies' own convention and is what the measurement
 * supports: the second call answered. A bounded loop would be a different claim about how many
 * signals can be pending, and nothing here has measured that.
 */
export function unInterrupted(call) {
  const first = call();
  if (first !== -E.EINTR) return first;
  return call();
}

/**
 * M10. WHICH DATA FORMAT A FILE'S BYTES ARE, by extension — the file association, as data.
 *
 * IT IS USERLAND AND IT IS ONE TABLE. The kernel knows a format id and nothing about names, so the
 * mapping is a convention programs share — and three programs need it (`clip` copies a file,
 * `files` offers one, `imgview` is told what arrived). A second copy is how `clip` and `files` come
 * to disagree about what a `.rgba` is, which is a drag that offers a format the receiver cannot
 * read (constraint 240).
 *
 * `/usr`'s own mount drops the extension from a PROGRAM's name and keeps it on a data file, which
 * is what makes this table usable at all (`src/kernel/providerfs.mjs`).
 */
export const FORMAT_BY_EXT = Object.freeze({
  txt: DOBJ_TEXT,
  md: DOBJ_TEXT,
  png: DOBJ_PNG,
  rgba: DOBJ_BITMAP,
  // A SHORTCUT IS TEXT, and saying so is what gives its row a Type cell and a drag.
  //
  // Without this row `formatForPath` answers 0, so `kindOf` prints `UNKNOWN_CELL` and
  // `startDrag` has no format to offer — a `.desktop` file was the only thing on the desktop a
  // reader could neither read the type of nor pick up. `DESKTOP_ENTRY_EXT` is the mark and this
  // is what the bytes ARE; the two are separate facts and a reader of entries wants the first.
  //
  // It does NOT make a shortcut open in an editor: that is `OPENS_FILES`, which has no row for
  // `.desktop` on purpose — `src/bin/files.mjs:2554` activates one by its own `Exec`.
  desktop: DOBJ_TEXT,
});

/**
 * A PATH'S EXTENSION, lowercased, or "" — and the ONE place that split is written.
 *
 * It existed four times: inside `formatForPath`, inside `iconForPath`, and as `extOf` in
 * `src/bin/desktop.mjs`, each spelling the same four lines. Every table that keys off an extension
 * now asks this, so a rule about leading dots or a trailing one is decided once.
 *
 * A LEADING DOT IS NOT AN EXTENSION, which is what `dot > 0` means: `.profile` is a name, not a
 * file of type `profile`. A trailing dot yields "" for the same reason.
 */
export function extOf(path) {
  const name = String(path).split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** The format a path's bytes are, or 0 for one no rule covers. 0 and not a guess: a program that
 *  offered TEXT for an unknown extension would put arbitrary bytes under a format a receiver will
 *  decode as UTF-8. */
export function formatForPath(path) {
  const ext = extOf(path);
  return Object.prototype.hasOwnProperty.call(FORMAT_BY_EXT, ext) ? FORMAT_BY_EXT[ext] : 0;
}

/**
 * M18. WHICH PROGRAM OPENS A FILE, and with what argv. The third table keyed by extension, beside
 * `FORMAT_BY_EXT` and `ICON_BY_EXT`, and userland's for the same reason: the kernel knows nothing
 * about names and the shell draws rows it was published.
 *
 * IT MOVED HERE FROM `src/bin/desktop.mjs`, where it was `OPENS_FILES` and the desktop was its only
 * reader. M18 gives `files` an activation verb — a double-click or Enter on a row — so the
 * association has a second reader, and the second caller is what justifies the move. A copy in
 * `files` is how a `.rgba` comes to open in one program from the desktop and another from the file
 * list.
 *
 * THE ARGV IS PART OF THE ASSOCIATION, not a caller's business: `imgview` wants `-f PATH` and
 * `editor` wants a bare path, and a caller that guessed would launch a program that reads its
 * operand as something else.
 *
 * AN EXTENSION ABSENT FROM THIS TABLE IS NOT UNOPENABLE. `openerForPath` falls back to the `txt`
 * row, so what this table says is which files need a program OTHER than the text editor — it is no
 * longer the whole set of files that can be opened.
 */
export const OPENS_FILES = Object.freeze({
  png: { prog: "imgview", argv: (path) => ["imgview", "-f", path] },
  rgba: { prog: "imgview", argv: (path) => ["imgview", "-f", path] },
  txt: { prog: "editor", argv: (path) => ["editor", path] },
  md: { prog: "editor", argv: (path) => ["editor", path] },
});

/**
 * THE EXTENSION THE DEFAULT OPENER IS TAKEN FROM, and the default is DERIVED from the table rather
 * than written beside it: the program that opens plain text IS the program an unrecognised file
 * opens in. A second spelling of `{ prog: "editor", argv: ... }` here is how a row comes to launch
 * one program for a `.txt` and a different one for a `.log`.
 *
 * IT IS ALSO WHAT KEEPS "NOTHING IN THIS SYSTEM OPENS THIS" REACHABLE. A table with no `txt` row
 * has no default either, so `openerForPath` answers null for every path and a file is refused by
 * name — which is the world `scripts/check.py --negative no-handler-table` measures, unchanged by
 * the fallback existing.
 */
const DEFAULT_OPENER_EXT = "txt";

/**
 * The opener for a path: the table's rule, else the default TEXT EDITOR, else null.
 *
 * IT ANSWERED NULL FOR AN UNRECOGNISED FILE UNTIL M24, and the reason it gave was the right one —
 * "launching an arbitrary program on unknown bytes is how a reader is shown a binary as text". What
 * changed is that the editor now TESTS the bytes and refuses them in a sentence (`notTextFault` in
 * `src/bin/editor.mjs`), so the default is safe where it was not: a `.log`, a `.conf` or a `README`
 * with no dot opens and is editable, and a file that is not text says so instead of arriving as
 * mojibake. A TABLE ENTRY STILL WINS — `.png` and `.rgba` open in `imgview`, which can show them.
 *
 * NULL REMAINS REACHABLE and still means "refuse by name": it is what an empty table answers, for
 * every path. A caller that stopped handling null would lose that refusal.
 */
export function openerForPath(path) {
  const ext = extOf(path);
  if (Object.prototype.hasOwnProperty.call(OPENS_FILES, ext)) return OPENS_FILES[ext];
  return Object.prototype.hasOwnProperty.call(OPENS_FILES, DEFAULT_OPENER_EXT)
    ? OPENS_FILES[DEFAULT_OPENER_EXT]
    : null;
}

/**
 * WHERE A PACKAGE ADVERTISES ITS PROGRAMS, relative to an install root.
 *
 * `$XDG_DATA_DIRS/applications` is where a `.desktop` entry goes on any Linux, and a menu is built
 * from the entries it finds there rather than from a running program — "Information about each
 * application (menu item) is stored in a desktop entry" (XDG Desktop Menu Specification,
 * `docs/research/10-freedesktop-shell.md`). `src/bin/pkg.mjs` unpacks a package's entry here
 * because the package names the path; this constant is for the READER of them.
 */
export const APPLICATIONS_REL = "usr/share/applications";

/**
 * WHERE A PROGRAM'S HELP TEXT LIVES, and the one function that names a file in it.
 *
 * A PROGRAM MUST NOT DESCRIBE ITSELF ON ITS OWN FACE. Keys, verbs and what a column means are
 * documentation, and documentation drawn into a window is a legend competing with the data for the
 * room the data needs — so it is a FILE a reader opens, and a program says only where that file
 * is. `docPathFor(NAME)` is that one sentence's one spelling, and it is derived from the program's
 * own name so a renamed program cannot point at a stale path.
 *
 * THE NAME IS THE SPEC'S AND THE PLACE IS NOT, WHICH IS A DEPARTURE WITH A MEASURED REASON. FHS
 * 3.0 §4.11.3 names `doc` — "Miscellaneous documentation" — as a directory of `/usr/share`
 * (<https://refspecs.linuxfoundation.org/FHS_3.0/fhs/ch04s11.html>), so `doc` is the spec's word
 * and `/usr/share/doc` would be the spec's place. A directory added under `/usr/share` SHIFTS
 * that directory's listing, and two registered checks sample it: `www/m10.html` drags a file out
 * of it BY NAME and `www/m23.html` reads a thumbnail's pixels out of it BY CELL INDEX, which is
 * what cost `check_m23` a thumbnail when `skel/` was first put there.
 * `src/kernel/providerfs.mjs`' `skel/` and `icons/` rows record that same decision twice over;
 * this is the third.
 *
 * A `.txt` IS WHAT MAKES IT OPENABLE AND NOT JUST READABLE. `FORMAT_BY_EXT` already routes the
 * extension and `openerForPath` already opens it in `editor`, so a reader reaches these from the
 * file manager with a double-click and from a prompt with `cat` — two routes, neither of them new
 * code. The files are mounted read-only like the rest of the base, so an editor's save is refused
 * EROFS rather than silently rewriting the documentation.
 */
export const DOC_DIR = "/usr/doc";
/** The extension `DOC_DIR`'s files carry, which is what decides the program a double-click opens
 *  one in. Not a format: a help file is text and `FORMAT_BY_EXT` already knows what that means. */
export const DOC_EXT = ".txt";
/** Where `name`'s help text is. The ONE place a program spells a path under `DOC_DIR`. */
export function docPathFor(name) {
  return `${DOC_DIR}/${name}${DOC_EXT}`;
}

/**
 * WHAT MARKS A FILE AS A SHORTCUT, and how much of one may be read.
 *
 * THE SUFFIX IS THE ONLY MARK. A desktop entry has no magic number and nothing in a `dirent`
 * carries its type, so `.desktop` is the whole test — which is why it is a constant and not a
 * literal in each reader: `src/bin/desktop.mjs` tests it twice (its desktop folder and its
 * applications directory) and `src/bin/files.mjs` once, and a third spelling is how one of them
 * comes to miss a `.DESKTOP`.
 *
 * 4 KiB IS A BOUND AND NOT A FORMAT LIMIT. A reader of these runs inside a process that holds only
 * integers, and a file bigger than this is refused (-EFBIG) rather than slurped — which lands in
 * the same branch as an unparseable entry, so the row keeps its filename.
 */
export const DESKTOP_ENTRY_EXT = ".desktop";
export const DESKTOP_ENTRY_MAX = 4096;

/** The one group a desktop entry must have. The spec allows others; a menu reads this one. */
const DESKTOP_GROUP = "Desktop Entry";

/**
 * Parse a `.desktop` entry.
 *
 * IT IS `Key=Value` UNDER `[Group]` HEADERS AND NOT RFC822, which is the distinction that earns
 * this its own function rather than reusing `deb.parseControl`. A control file is `Key: value`;
 * a desktop entry is INI-shaped. They look alike in a listing and share no parser — handing an
 * entry to `parseControl` is refused, and `bench/m24-pkg/codec.mjs` asserts that both ways round.
 * <http://specifications.freedesktop.org/desktop-entry/latest/>
 *
 * RETURNS `null` RATHER THAN THROWING, for the reason `openerForPath` answers `null`: a menu
 * reading a directory of entries must skip a bad one and keep going, and the spec says an entry of
 * an unknown `Type` "should be ignored". A caller that wants to say WHY gets `why` on the result.
 */
export function parseDesktopEntry(text) {
  const fields = {};
  let group = "";
  for (const raw of String(text).split("\n")) {
    const line = raw.trim();
    // A COMMENT IS `#` AND A BLANK LINE IS NOTHING. Neither may be read as a key.
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      group = line.slice(1, -1);
      continue;
    }
    if (group !== DESKTOP_GROUP) continue;      // another group's keys are not a menu's business
    const at = line.indexOf("=");
    if (at <= 0) continue;                      // not a key; the spec says ignore rather than fail
    fields[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  if (!Object.keys(fields).length) {
    return { ok: false, why: `no [${DESKTOP_GROUP}] group, or it holds no keys`, fields };
  }
  if (fields.Type !== "Application") {
    // ONLY `Application` IS LAUNCHABLE. `Link` and `Directory` are the other two the spec defines
    // and neither names a program, so a menu that ran them would have nothing to run.
    return { ok: false, why: `Type is ${fields.Type || "absent"}, not Application`, fields };
  }
  if (!fields.Exec) return { ok: false, why: "no Exec key", fields };
  /* `NoDisplay` MEANS "this application exists, but don't display it in the menus" and `Hidden`
   * means the user deleted it — the spec's own words. Both are read here so a caller does not have
   * to know which is which. */
  const hidden = fields.NoDisplay === "true" || fields.Hidden === "true";
  return {
    ok: true,
    why: "",
    fields,
    name: fields.Name || "",
    /* THE ARGV, SPLIT ON SPACES. The spec defines `%f`/`%u` field codes for a path or a URL; none
     * is substituted here and a row carrying one would pass it through literally, so this is the
     * honest limit of the reader and not a silent partial implementation. */
    argv: String(fields.Exec).split(/\s+/).filter(Boolean),
    icon: fields.Icon || "",
    hidden,
  };
}

/**
 * M14. WHICH ICON A FILE GETS, by extension and by what it is — the other half of the file
 * association, and userland's for `FORMAT_BY_EXT`'s reason: the kernel carries an icon ID and knows
 * nothing about names (`src/abi.mjs` WICON_*), and the shell draws an ID and knows nothing about
 * files. The convention in between belongs to the programs that publish rows.
 *
 * A DIRECTORY IS A FOLDER WHATEVER IT IS CALLED, which is why `isDir` is an argument rather than
 * another extension: `/usr/bin` has no extension and is not a generic file.
 */
export const ICON_BY_EXT = Object.freeze({
  txt: WICON_TEXT,
  md: WICON_TEXT,
  png: WICON_IMAGE,
  rgba: WICON_IMAGE,
});

/**
 * M26. THE ONE DIRECTORY THAT IS NOT A FOLDER.
 *
 * `/` is the machine and every desktop draws it as one — freedesktop's own name for that icon is
 * `computer`, which `ICON_BY_NAME` above already maps. It needed no table while the desktop's
 * Computer shortcut was a `.desktop` file carrying `Icon=computer`; it is a SYMLINK now, and a
 * symlink has no `Icon` field, so the picture has to come from where it POINTS (constraint 328).
 *
 * ONE ROW, and it is a table rather than a condition so the next such directory is data. There is
 * deliberately no row for the session's tree: `user-home` exists in the spec and GNOME draws it,
 * but the home here is an ordinary directory a reader can rename, and a path-keyed icon for it
 * would be a second definition of where the home is.
 */
const ICON_BY_DIR = Object.freeze({ "/": WICON_COMPUTER });

/** The icon id for a path. `WICON_FOLDER` for a directory — except the ONE row `ICON_BY_DIR` names
 *  — `WICON_PROGRAM` for something the caller says is executable, the table for a known extension,
 *  and the generic page otherwise, which is what a reader should see for a file nothing
 *  recognises. */
export function iconForPath(path, { isDir = false, isProgram = false } = {}) {
  if (isDir) {
    // THE TRAILING SLASH IS TRIMMED, so `/` and a path that merely ends in one are one directory
    // and `//` is not a third thing. The ROOT keeps its slash: `""` is not a path.
    const key = String(path).replace(/\/+$/, "") || "/";
    return Object.prototype.hasOwnProperty.call(ICON_BY_DIR, key)
      ? ICON_BY_DIR[key]
      : WICON_FOLDER;
  }
  const ext = extOf(path);
  if (Object.prototype.hasOwnProperty.call(ICON_BY_EXT, ext)) return ICON_BY_EXT[ext];
  if (isProgram) return WICON_PROGRAM;
  return WICON_GENERIC;
}

/**
 * A DESKTOP ENTRY'S `Icon=` NAME, ONTO THIS ABI'S INTEGER.
 *
 * THE KEYS ARE THE ICON NAMING SPECIFICATION'S STANDARD NAMES and not names invented here
 * (<http://specifications.freedesktop.org/icon-naming-spec/latest/>), because an entry is a file a
 * reader or a package wrote and it will carry the spec's spelling. The values are `WICON_*`, which
 * is the whole of what this ABI can draw: a row exists for every standard name one of the eleven
 * icons answers, and for no other. `WICON_PAINT`, `WICON_EDITOR` and `WICON_FILES` are this
 * shell's own programs and the spec names nothing for them, so they have no key.
 *
 * AN UNKNOWN NAME ANSWERS `null` AND NOT A GUESS, so the caller falls back to the one it would have
 * had — `iconForPath` — rather than this table owning a second default. The Icon Theme
 * Specification's real lookup (a theme, an inheritance chain, a size) is not here and an entry
 * naming a PATH gets the fallback too.
 */
export const ICON_BY_NAME = Object.freeze({
  computer: WICON_COMPUTER,
  folder: WICON_FOLDER,
  "user-home": WICON_FOLDER,
  "user-trash": WICON_TRASH,
  "utilities-terminal": WICON_TERMINAL,
  "text-x-generic": WICON_TEXT,
  "image-x-generic": WICON_IMAGE,
  "application-x-executable": WICON_PROGRAM,
});

/** The icon id a `.desktop` entry's `Icon=` names, or `null` for a name this ABI cannot draw. */
export function iconForName(name) {
  const key = String(name || "");
  return Object.prototype.hasOwnProperty.call(ICON_BY_NAME, key) ? ICON_BY_NAME[key] : null;
}

/**
 * M26. WHERE THE ICON ARTWORK IS, AS FILES A PROCESS CAN READ.
 *
 * WHY THERE IS ARTWORK AT ALL. A process draws by sending a display list, and the display list has
 * no path op — so `src/wm/icons.mjs`'s SVG is unreachable from inside a program. M25 made the
 * desktop a `files` process (D43) and the icons silently became `glyph()`'s two rectangles: a
 * folder or a NOTCHED PAGE, for everything, with every `row.icon` resolved correctly and then
 * dropped by the renderer. `DL_BLIT` is the route back (constraints 317, 319, D42), and a blit
 * names a data object made of a decoded image — so the artwork has to be a FILE.
 *
 * `/usr/icons` AND NOT `/usr/share/icons`, WHICH IS MEASURED AND NOT A PREFERENCE. The Icon Theme
 * Specification's directory is `$XDG_DATA_DIRS/icons`, so `share/icons` is the spec's answer and
 * this departs from it in LOCATION while keeping the NAME — as `/usr/skel` departed from
 * `/etc/skel` until `/etc` existed to hold it, and for the same recorded reason: a new row under `share/` SHIFTS that directory's
 * listing, and `www/m10.html` drags a file out of it BY NAME while `www/m23.html` reads a
 * thumbnail's pixels out of it BY CELL INDEX. `src/kernel/providerfs.mjs` carries what that cost
 * two registered checks the last time a directory was added there.
 *
 * IT IS USERLAND'S TABLE, beside `ICON_BY_NAME`, `ICON_BY_EXT` and `FORMAT_BY_EXT`, for the reason
 * all four are here: the kernel carries an icon ID and knows no names (D39), and which file holds
 * which picture is a convention the programs that draw rows share.
 *
 * THE LEAVES ARE THE SPEC'S NAMES WHERE THE SPEC HAS ONE, and `ICON_BY_NAME` above is the audit
 * rather than a second list: every leaf here that is also a key there is a standard icon name, and
 * the four that are not — `generic`, `paint`, `editor`, `files` — are exactly the ids the Icon
 * Naming Specification does not name, which is the same four `ICON_BY_NAME` has no row for. So
 * `Icon=computer` resolves to `WICON_COMPUTER` resolves to `computer.png`, and the round trip is
 * visible instead of needing a third table.
 *
 * ELEVEN ROWS AND THE COUNT IS THE ABI'S. `WICON_LIMIT + 1` is asserted by
 * `scripts/check.py`, which reads this table and `scripts/mkicons.py`'s drawings and requires the
 * three to agree — an icon id with no artwork draws `glyph()`'s rectangle, which is the defect this
 * removes, and an artwork file no id names is a file nothing reads.
 */
export const ICON_ART_DIR = "/usr/icons";

export const ICON_ART = Object.freeze({
  [WICON_GENERIC]: "generic",
  [WICON_FOLDER]: "folder",
  [WICON_TEXT]: "text-x-generic",
  [WICON_IMAGE]: "image-x-generic",
  [WICON_PROGRAM]: "application-x-executable",
  [WICON_TERMINAL]: "utilities-terminal",
  [WICON_PAINT]: "paint",
  [WICON_EDITOR]: "editor",
  [WICON_FILES]: "files",
  [WICON_COMPUTER]: "computer",
  [WICON_TRASH]: "user-trash",
});

/** The PNG for an icon id, or `null` for an id this table has no artwork for. `null` and not a
 *  guess, for `iconForName`'s reason: the caller falls back to the drawing it would have had, which
 *  is `glyph()`, rather than this table owning a default picture. */
export function iconArtPath(id) {
  return Object.prototype.hasOwnProperty.call(ICON_ART, id)
    ? `${ICON_ART_DIR}/${ICON_ART[id]}.png`
    : null;
}

/* ---- M19a: where a session's files are (D40) ------------------------------------------------ */

/**
 * THE SESSION'S OWN TREE: the writable copy of the read-only base, under userland's name for it.
 *
 * `/usr` is a provider mount with `MNT_RO` and `mutErrno: "EROFS"` — install media — so the kernel
 * copies it into the journaled volume ONCE, on a fresh volume and on no other, and a session works
 * on the copy (D40). Delete, rename and paste then need no read-only case, because nothing a reader
 * lands in is read-only.
 *
 * IT IS THE SAME PATH AS `SEED_DEST` IN `src/kernel/seed.mjs`, UNDER A NAME A PROCESS MAY IMPORT.
 * A process may not import kernel code, so these two cannot be one constant from here; they MUST
 * agree, and `www/shell.mjs` is where they are compared, because it is the one place that holds
 * both this and the kernel's published `fs.seed.dest`.
 *
 * ONE DEFINITION FOR THE PROGRAMS, which is what it buys: `files` opens it when nobody named a
 * directory and `desktop` hangs its icon folder off it. The same path written in two programs is
 * how the file manager and the desktop come to disagree about where a reader's files are.
 *
 * IT WAS `/Users/Default`. `src/kernel/seed.mjs`'s `SEED_DEST` carries why it is not, and the two
 * MUST be changed together — `www/shell.mjs`'s `seedState` publishes `drifted` when they disagree,
 * which is the check that catches this rename going half-done.
 */
export const HOME_DIR = "/home/nchafy";

/**
 * THE BASE'S DATA DIRECTORY, AND IT IS READ-ONLY. Where `files` opened before D40, and where it
 * opens again on a volume that carries no session tree — one booted with `cfg.noSeed`, or one whose
 * seed was refused and rolled back. A reader meets the pre-D40 world there: a mutating verb answers
 * EROFS. That is the state D40 removes, so it has to stay reachable rather than become unreachable.
 */
export const BASE_DIR = "/usr/share";

/**
 * WHERE THE SESSION'S TREE USED TO BE, ON A VOLUME THAT PREDATES M26 — and it is a name this
 * runtime READS and never writes.
 *
 * `HOME_DIR` was `/Users/Default` until M26. The seed runs ONCE per volume and constraint 28 forbids
 * installing over a tree a reader has edited, so an existing volume was never migrated: it still
 * carries that directory with whatever was in it, and no code here creates one. A fresh volume has
 * no `/Users` at all — measured at a real prompt, `ls /` answers
 * `bench/ dev/ home/ proc/ tmp/ usr/`.
 *
 * IT IS THE SAME PATH AS `LEGACY_DEST` IN `src/kernel/seed.mjs`, UNDER A NAME A PROCESS MAY IMPORT,
 * and the pair is `HOME_DIR`/`SEED_DEST`'s pair for the same reason: a process may not import kernel
 * code. `www/shell.mjs`'s `seedState` compares the two on every boot and publishes `legacyDrift`,
 * because the kernel reports the tree and `src/bin/oldhome.mjs` is what moves it — so a rename that
 * moved one and not the other would have the boot notice name a directory the program never looks
 * in.
 *
 * NOTHING MIGRATES IT AUTOMATICALLY, AND THAT IS NOT AN OMISSION. Constraint 28's rule is about
 * silent installs over a reader's tree; a silent MOVE into one is the same hazard facing the other
 * way — and `rename` here CLOBBERS a plain destination (constraint 311), so an automatic merge
 * would destroy, with no errno anywhere, the file the reader has now. The kernel REPORTS the tree
 * at boot and `oldhome` is the one deliberate command that moves it.
 */
export const LEGACY_HOME_DIR = "/Users/Default";

/**
 * WHAT A NEW READER'S DESKTOP FOLDER STARTS WITH: `/etc/skel`'s job, AT `/etc/skel`.
 *
 * IT WAS `/usr/skel/Desktop`, at the top of the base, under a comment saying there was no `/etc`
 * here. There is now: `/etc` is its own provider mount and `src/kernel/providerfs.mjs`'
 * `ETC_ENTRIES` is the manifest. Debian Policy §10.7.5 is the place's authority — "files and
 * directories which should be in the home directory of a new user" live in `/etc/skel`
 * (<https://www.debian.org/doc/debian-policy/ch-files.html>) — and hier(7) is `/etc`'s
 * (<https://manpages.ubuntu.com/manpages/noble/man7/hier.7.html>).
 *
 * IT IS READ-ONLY AND IT IS READ ONCE. `src/bin/desktop.mjs` copies it into
 * `${sessionDir}/Desktop` in the one case that directory did not exist a moment earlier, so a
 * reader who deleted a shortcut keeps it deleted — a second copy over an edited tree is
 * constraint 28's defect arriving through a new door.
 *
 * MOVING IT OUT OF `/usr` ALSO TOOK `~/skel` OFF A NEW READER'S HOME, as a consequence rather than
 * a second change: the seed copies the WHOLE base (D40), so install-media template data nothing
 * reads was appearing in the session's tree. This constant is its only reader and it names the
 * base's copy.
 *
 * THE OTHER SIDE OF THIS PATH IS `ETC_ENTRIES` IN `src/kernel/providerfs.mjs`, and the two cannot
 * be one constant for `HOME_DIR`'s reason: a process may not import kernel code. The mount
 * manifest names `skel/Desktop/*.desktop`; this is the same path under the mount point.
 */
export const SKEL_DESKTOP_DIR = "/etc/skel/Desktop";

/**
 * WHERE A PROGRAM'S OWN SETTINGS GO, relative to a session's tree, and the one function that names
 * a file in it.
 *
 * THE XDG BASE DIRECTORY SPECIFICATION'S OWN DEFAULTS.
 * "`$XDG_CONFIG_HOME` defines the base directory relative to which user-specific configuration
 * files should be stored. If `$XDG_CONFIG_HOME` is either not set or empty, a default equal to
 * `$HOME/.config` should be used" (<http://specifications.freedesktop.org/basedir/latest/>), with
 * `$XDG_DATA_HOME` defaulting to `$HOME/.local/share` and `$XDG_STATE_HOME` to
 * `$HOME/.local/state`. There are no environment variables to read here — `src/abi.mjs` has no
 * user table and nothing sets them — so the defaults are the whole of it, which is why these are
 * constants and not a lookup with a fallback.
 *
 * `.local` IS NOT ONE OF THEM. It is the parent the spec's two defaults share, which is why it
 * appears in `ls ~` and has no row here: a program writing to `~/.local` directly would be writing
 * to a directory the spec gives no meaning to.
 *
 * WHAT IT REPLACES: `src/bin/desktop.mjs` wrote the taskbar's pin list to a bare
 * `${session.dir}/.taskbar-pins`. That is the file this directory exists for, and a dotfile at the
 * top of a home is what the spec was written to stop — "it is desirable to limit the pollution of
 * the `$HOME` directory".
 *
 * THE OTHER SIDE OF THESE PATHS IS `HOME_DIRS` IN `src/kernel/seed.mjs`, which is what CREATES
 * them, and the two cannot be one constant for `HOME_DIR`'s reason: a process may not import kernel
 * code. They are gated by MEASUREMENT rather than by a string comparison —
 * `bench/m31-fhs/probe.py` reads these names and the home's real listing at a real prompt — because
 * a drift check over two strings passes for a directory that is named right and is not there.
 */
export const CONFIG_HOME_REL = ".config";
export const DATA_HOME_REL = ".local/share";
export const STATE_HOME_REL = ".local/state";

/** Where `leaf` belongs under a session's `$XDG_CONFIG_HOME`. `dir` is `sessionDir(env).dir`, which
 *  is the caller's to resolve: on a volume with no session tree that is the READ-ONLY base, and a
 *  write there is refused EROFS rather than silently landing somewhere else. */
export function configPathFor(dir, leaf) {
  return `${dir}/${CONFIG_HOME_REL}/${leaf}`;
}

/**
 * WHERE A PROGRAM OPENS WHEN NOBODY NAMED A DIRECTORY: `{dir, home, why}`.
 *
 * IT IS MEASURED WITH A `stat` AND NOT READ OFF THE KERNEL'S SEED REPORT, because `ran` in that
 * report answers a different question. A volume seeded on an earlier boot reports `ran: false` — it
 * is no longer fresh — and still holds the whole tree, so a program keying off the seed having RUN
 * would send every returning reader back to the read-only base. The report also cannot tell a
 * volume that predates D40 from one whose copy landed: both are "not fresh". A `stat` can.
 *
 * `why` is non-empty exactly when the fallback was taken, and it names the errno. A program that
 * quietly opened somewhere else is one a reader cannot tell from a seed that failed.
 */
export function sessionDir(env) {
  const st = unInterrupted(() => env.fs.stat(HOME_DIR));
  if (typeof st === "number") {
    return { dir: BASE_DIR, home: false, why: `${HOME_DIR}: ${errnoName(st)}` };
  }
  // A non-directory at that path takes the same fallback rather than being handed on as the
  // caller's ENOTDIR: only a volume with no session tree can have one, and what a reader needs to
  // be told is still which path is wrong.
  if ((st.mode & S_IFMT) !== S_IFDIR) {
    return { dir: BASE_DIR, home: false, why: `${HOME_DIR} is not a directory` };
  }
  return { dir: HOME_DIR, home: true, why: "" };
}

/**
 * THE DESKTOP FOLDER'S LEAF NAME. `Desktop`, and it is a CONSTANT because two programs need it.
 *
 * It lived in `src/bin/desktop.mjs` as `DESK_LEAF` while that program was the only one that could
 * name a desktop. `files --desktop` is the second reader (M25, D43): the icons on screen are the
 * entries of this directory, drawn by the file manager, and the directory is still CREATED and
 * populated by `desktop`. A copy in either program is how one comes to draw a folder the other did
 * not make — a desktop with nothing on it and no error anywhere, which is the exact symptom
 * `CLAUDE.md`'s single-source table records for `SEED_DEST` against `HOME_DIR`.
 */
export const DESK_LEAF = "Desktop";

/**
 * WHERE A READER'S DESKTOP IS: `{dir, home, why}`, resolved per call.
 *
 * `dir` IS ALWAYS UNDER WHATEVER `sessionDir` ANSWERED, fallback included. On a volume with no
 * session tree that is under the read-only base, where the directory does not exist and cannot be
 * made — so a caller gets a path and an ENOENT rather than a path that silently means somewhere
 * else. `why` is `sessionDir`'s own, non-empty exactly when the fallback was taken.
 *
 * THE SHAPE IS `sessionDir`'S, FIELD FOR FIELD, which is a requirement and not symmetry: a caller
 * picks between the two and then reads one object. `src/bin/files.mjs` chooses on `--desktop` and
 * then reads `.dir`, `.why` AND `.home` — so a `session` key here instead of `home` would have made
 * `dirFrom` report `fallback` for a desktop that resolved perfectly, with nothing refused anywhere.
 *
 * RESOLVED PER CALL AND NEVER CACHED, for `sessionDir`'s reason: the answer is a `stat`, and a
 * module body holds no `env`.
 */
export function desktopDir(env) {
  const base = sessionDir(env);
  return { dir: `${base.dir}/${DESK_LEAF}`, home: base.home, why: base.why };
}

/* ---- M16: a surfaced program's answer to WEV_CLIENT -----------------------------------------
 *
 * THREE FUNCTIONS AND ONE FACTOR. `lastClientEvent` collapses a drained batch, `resurface` asks
 * the kernel for the new backing store, and `cssPointAt` converts an input coordinate back. The
 * third is not an afterthought: fixing the OUTPUT side alone lands a press two rows off at dpr 2,
 * because `pointerAt` returns SURFACE pixels while a program's row heights are CSS pixels. Both
 * directions are the same unit error, so both live here.
 *
 * NO NEW CAPABILITY. `resurface` calls `env.win.surface`, which every windowed program already
 * holds; the other two are pure. This file runs inside a process (CLAUDE.md: the trust boundary in
 * file form), so a helper that reached for anything the kernel did not hand the caller would be
 * the breach.
 */

/**
 * The LAST `WEV_CLIENT` in a drained batch, or `null` — the one a caller should act on.
 *
 * ONE RE-SURFACE PER BATCH, NOT PER EVENT, and this is what makes that reachable. The kernel
 * replaces a TAIL client record rather than appending (`WinMgr.pushClient`), so a batch holds one
 * client event only while nothing else arrived between two reports; a resize that moves the
 * pointer interleaves `WEV_POINTER` records and the replacement no longer applies. A caller that
 * re-surfaced per event would then destroy and rebuild a canvas (`src/wm/winhost.mjs` `#surface`)
 * once per intermediate size and throw every one but the last away.
 *
 * The idiom, so five programs write the same three lines:
 *
 *     const client = env.std.lastClientEvent(evs);
 *     for (const ev of evs) {
 *       if (ev.type === WEV_CLIENT) { if (ev !== client) continue; ...resurface... }
 *
 * Identity and not an index, because `for (const ev of evs)` is what all five callers already
 * write and a record is the only handle that loop has.
 */
export function lastClientEvent(evs) {
  if (!Array.isArray(evs)) return null;
  for (let i = evs.length - 1; i >= 0; i -= 1) {
    if (evs[i] && evs[i].type === WEV_CLIENT) return evs[i];
  }
  return null;
}

/**
 * Re-ask for a surface at the client box a `WEV_CLIENT` reported, and return what the caller needs
 * to lay out. FIVE PROGRAMS NEED EXACTLY THIS — `files`, `editor`, `imgview`, `paint`, `taskmgr` —
 * so a second copy is how two of them come to disagree about whether a repaint is owed.
 *
 * TAKES THE EVENT AND THE WINDOW'S FD, AND NONE OF THE CALLER'S LAYOUT CONSTANTS. A program's
 * `ROW_H` is its own business and this function must not acquire an opinion about it; what it owns
 * is the unit boundary, which is the one thing all five share.
 *
 * RETURNS, on success (`ok: true`):
 *   `w`, `h`      the granted backing store, in DEVICE pixels — the unit `win_surface` takes and
 *                 `SURFACE_MAX_PX` bounds. The event's own `a`/`b`, passed through UNSCALED.
 *   `wCss`, `hCss` the same box in CSS pixels, which is the unit a caller's layout constants are
 *                 in. Derived here and not at five call sites, because `got.w / got.dpr` written
 *                 five times is five chances to write `*`.
 *   `dpr`         the device-pixel ratio, and ALSO this surface's scale. See below.
 *
 * ONE FACTOR SUFFICES, AND ONLY BECAUSE THIS FUNCTION CREATES THE COINCIDENCE. A surface pixel is
 * the process's own unit and a device pixel is the display's; they are equal only when the surface
 * IS the full client content box (PRD §2), and a surface smaller than its box is CSS-stretched to
 * it on purpose (`src/wm/surface.mjs`). This asks for exactly the box in device pixels, so
 * afterwards surface px = CSS px x dpr and `dpr` converts both directions. A program that wants a
 * backing store of some other size MUST NOT use these helpers: its scale is not the dpr and
 * `cssPointAt` would be wrong for it.
 *
 * AN UNCHANGED BOX NEVER ARRIVES HERE, so there is no early return for one. The kernel raises
 * `WEV_CLIENT` only when the measured box actually moved (`WinMgr.setBox`'s
 * `cw !== this.clientW` guard), and this file holds no state to compare against — every function
 * here holds nothing, which is constraint 15's seam. A caller that re-surfaces at the size it
 * already has pays a canvas rebuild for no pixels, and `lastClientEvent` is how it avoids that.
 *
 * A REFUSAL IS PERMANENT AND MUST BE SURFACED, NOT RETRIED. `-ENOMEM` is the surface budget, which
 * is a ceiling and not a transient (`WinMgr.surface`), and `-EINVAL` is a box no window may have;
 * a program that retried either would retry for ever. The kernel leaves the previous surface in
 * place on a refusal, so the caller's EXISTING layout and scale are still correct — it MUST keep
 * them and report, and MUST NOT lay out from a failed return. The derived CSS fields are zero
 * there for that reason: a layout built from them is wrong at a glance rather than subtly.
 *
 * THE CEILING IS NOT PRE-CHECKED HERE. `SURFACE_MAX_PX` is the kernel's to enforce and a copy of
 * the test inside a process is a second definition of a policy, which is worse than a round trip.
 *
 * THE POSITIVE-BOX GUARD IS THE PROGRAM'S OWN and does not rest on the kernel keeping its. A
 * zero-sized box is unactionable — `win_surface` answers `-EINVAL` for it — so a program told one
 * has nothing to do but say so, and the only route by which a box reaches here is a record the
 * page's `win-event` route can also carry. A library that trusted the far side for a number it
 * then spends a syscall on is the shape M6 removed.
 */
export function resurface(env, fd, ev) {
  const want = clientBoxAt(ev);
  if (!(want.w > 0) || !(want.h > 0) || !(want.dpr > 0)) {
    return { ok: false, errno: E.EINVAL, ...want, wCss: 0, hCss: 0 };
  }
  const rc = env.win.surface(fd, want.w, want.h);
  if (rc < 0) return { ok: false, errno: -rc, ...want, wCss: 0, hCss: 0 };
  // NOT ROUNDED. A 441-device-px box at dpr 2 is 220.5 CSS px, and rounding it here while
  // `cssPointAt` divides exactly would put the layout and the hit test on different grids — the
  // defect this pair exists to remove, reintroduced half a pixel at a time.
  return { ok: true, errno: 0, ...want, wCss: want.w / want.dpr, hCss: want.h / want.dpr };
}

/**
 * A `WEV_POINTER`'s coordinates in CSS pixels: the unit a program's layout constants are in.
 *
 * `scale` is the `dpr` a successful `resurface` returned, and the paragraph there says why one
 * factor is enough. Composed with `pointerAt` rather than left to the caller because the sign
 * extension and the division are both required and a program doing one without the other gets a
 * drag that leaves the surface as four billion CSS pixels.
 *
 * NOT FLOORED. A row test is a range test, so a fractional y resolves correctly, and flooring
 * would move the boundary by half a row at dpr 2 relative to the unfloored layout above.
 *
 * A NON-POSITIVE SCALE THROWS, for `dprFixed`'s reason rather than against it. `scale` is a number
 * the CALLER holds — 1 until its first `WEV_CLIENT` arrives, the `dpr` of the last SUCCESSFUL
 * `resurface` after that — and never a field read off this event, so a bad one is a program that
 * laid out from a failed return and not hostile input. Substituting 1 would answer a hit test in
 * the wrong unit with no error anywhere, which is the defect, and dividing by 0 would answer
 * `Infinity`, which a range test rejects everywhere and reads as a press that hit nothing.
 */
export function cssPointAt(ev, scale) {
  if (!(scale > 0)) throw new Error(`cssPointAt: ${scale} is not a surface scale`);
  const at = pointerAt(ev);
  return { x: at.x / scale, y: at.y / scale, buttons: at.buttons };
}
