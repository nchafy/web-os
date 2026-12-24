// The program support library: what every program in `/usr/bin` would otherwise write out again.
//
// EVERY FUNCTION HERE TAKES `env` AND HOLDS NOTHING — no module state, no cached fd, no capability
// closed over. Constraint 15's seam is that a process holds only integers, and a helper library
// caching a file description is the first thing that would break it.

import {
  E, MAX_INLINE, O_DIRECTORY, O_RDONLY, O_WRONLY, O_CREAT, O_TRUNC,
  errName, S_IFMT, S_IFDIR,
  SCHEME_DEFAULT, SCHEME_LEAF, SCHEME_MODE, SCHEME_MAX, parseSchemeText, formatSchemeText,
  SAVER_LEAF, SAVER_MODE, SAVER_MAX, SAVER_DEFAULTS, parseSaverText, formatSaverText,
  DOBJ_TEXT, DOBJ_PNG, DOBJ_BITMAP, DOBJ_JPEG, DOBJ_GIF, DOBJ_WEBP,
  WICON_GENERIC, WICON_FOLDER, WICON_TEXT, WICON_IMAGE, WICON_PROGRAM,
  WICON_TERMINAL, WICON_COMPUTER, WICON_TRASH, WICON_PAINT, WICON_EDITOR, WICON_FILES,
  WICON_DOOM, WICON_THEME, WICON_CONTROL, WICON_SEARCH,
  WEV_CLIENT, clientBoxAt, pointerAt,
  WKEY_UP, WKEY_DOWN,
} from "../abi.mjs";

const ENC = new TextEncoder();
const DEC = new TextDecoder();

/* ---- WHAT A KEY THAT IS NOT BYTES LOOKS LIKE ON A PTY
 *
 * A window delivers an arrow as a `WKEY_*` (constraint 299); a pty carries bytes and nothing else.
 * `src/bin/term.mjs` is the one writer of the translation and `src/bin/sh.mjs`'s line editor the
 * one reader, and they are two processes with no module in common — so the pair lives HERE, which
 * both get as `env.std` at run time, rather than in either of them. A program may not import the
 * other's table however it is published (`PROGRAM_IMPORTS` in `src/kernel/exec.mjs`).
 *
 * THE ENCODING IS ECMA-48'S AND NOT THIS PROJECT'S <https://www.ecma-international.org/wp-content/
 * uploads/ECMA-48_5th_edition_june_1991.pdf §8.3.22 CUU / §8.3.19 CUD>: CSI is ESC `[`, and the
 * final byte is `A` for up and `B` for down. It is spelled as the standard spells it so a reader
 * who knows a terminal is not surprised, and so these bytes mean the same thing to anything else
 * that ever reads this pty.
 *
 * TWO KEYS AND NO MORE. Every other keysym is dropped by `term`, because the shell's editor is
 * append-only — it has no cursor inside the line for Left, Home or Delete to move (`rawLine` in
 * `src/bin/sh.mjs`) — and a key translated into bytes nothing acts on is a keystroke the reader
 * cannot see arrive or fail.
 */

/** CSI, the two bytes every sequence here opens with. */
export const CSI = Object.freeze([0x1b, 0x5b]);

/** The final byte per keysym. The table is the fact; the two functions below are its directions. */
const CSI_FINAL = Object.freeze({ [WKEY_UP]: 0x41, [WKEY_DOWN]: 0x42 });

/** The bytes for a keysym, or `null` for one this convention does not carry. */
export function csiForKeysym(sym) {
  const final = CSI_FINAL[sym | 0];
  return final === undefined ? null : new Uint8Array([...CSI, final]);
}

/** `csiForKeysym`'s declared inverse, over the FINAL BYTE a sequence ended with: the keysym it
 *  stands for, or 0. Takes the final rather than the whole sequence because the reader is a byte
 *  machine that has already consumed CSI and any parameters by the time it has one. */
export function keysymForCsiFinal(final) {
  for (const [sym, f] of Object.entries(CSI_FINAL)) {
    if (f === (final | 0)) return Number(sym);
  }
  return 0;
}

/**
 * THE DESKTOP'S ICON COLUMN IS THE LEFT EDGE: cells fill down the first column before the second
 * starts (Windows 7's own order), so the icons occupy roughly x 8..94 from the top down. A window
 * on that column takes the double-click a reader aimed at an icon, which looks like nothing at all
 * (constraint 289).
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
 * An environment value, or `fallback` when the name is not set.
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

/** The default bound on a whole-input read: a program's own input must not exhaust the renderer's
 *  heap. Named because `src/bin/sort.mjs` cites it by this name. */
export const MAX_SLURP = 8 * 1024 * 1024;

/** Read `fd` to end of file. Returns bytes, or a NEGATIVE ERRNO. No size is asked for: a pipe and a
 *  terminal have none, and the short-count loop is what makes it correct over a slow writer —
 *  `read` returning 3 bytes is not end of file. `cap` stops a program's own input exhausting the
 *  renderer's heap, and hitting it is -EFBIG rather than a short read that looks like EOF. */
export function slurp(env, fd, cap = MAX_SLURP) {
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

/** A whole file's BYTES by path, or a negative errno. `readFileText`'s sibling: a file's bytes under
 *  a format are what a typed clipboard and an image viewer are about, and decoding them as text
 *  would corrupt every image. */
export function readFileBytes(env, path, cap) {
  const fd = env.fs.open(path, O_RDONLY);
  if (fd < 0) return fd;
  try {
    return slurp(env, fd, cap);
  } finally {
    env.fs.close(fd);
  }
}

/** Split text into lines, without inventing a last empty one. `"a\nb\n".split("\n")` ends in `""`,
 *  which gives `wc -l` and `grep -c` one line too many: a trailing newline terminates the last line
 *  rather than starting another. Text with no trailing newline still has its last line. */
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
 * call*. A caller that reads it as the call's verdict is reading a verdict that was never reached —
 * and a FIRST syscall can be it, which is why `sessionDir` below retries (constraint 325).
 *
 * ONE RETRY AND NOT A LOOP: the second call answers. A bounded loop would be a different claim
 * about how many signals can be pending, and nothing here has measured that.
 */
export function unInterrupted(call) {
  const first = call();
  if (first !== -E.EINTR) return first;
  return call();
}

/**
 * WHICH DATA FORMAT A FILE'S BYTES ARE, by extension — the file association, as data.
 *
 * `/usr`'s own mount drops the extension from a PROGRAM's name and keeps it on a data file, which
 * is what makes this table usable at all (`src/kernel/providerfs.mjs`).
 */
export const FORMAT_BY_EXT = Object.freeze({
  txt: DOBJ_TEXT,
  md: DOBJ_TEXT,
  png: DOBJ_PNG,
  rgba: DOBJ_BITMAP,
  /* THE OTHER THREE ENCODINGS A PROCESS CAN DECODE, measured in both engines by
   * `bench/img-formats/`. `.jpg` and `.jpeg` are ONE format because they are one encoding — two
   * ids would make a receiver offer both to mean one thing.
   *
   * THERE IS NO `svg` ROW, which is why `/usr/share/logo.svg` opens in nothing: `createImageBitmap`
   * rejects an SVG blob in Chrome and in Firefox, a worker having no document to rasterize one
   * against, so a process cannot turn one into pixels at all. A row here would be an association
   * that promises a picture no program can draw. `formatForPath` answers 0 and `img` says so. */
  jpg: DOBJ_JPEG,
  jpeg: DOBJ_JPEG,
  gif: DOBJ_GIF,
  webp: DOBJ_WEBP,
  // A SHORTCUT IS TEXT, and saying so is what gives its row a Type cell and a drag: without this
  // row `formatForPath` answers 0, so `kindOf` prints `UNKNOWN_CELL` and `startDrag` has no format
  // to offer. `DESKTOP_ENTRY_EXT` is the mark and this is what the bytes ARE — two separate facts,
  // and a reader of entries wants the first. It does NOT make a shortcut open in an editor: that is
  // `OPENS_FILES`, which has no `.desktop` row because `src/bin/files.mjs` activates one by its
  // own `Exec`.
  desktop: DOBJ_TEXT,
});

/**
 * A PATH'S EXTENSION, lowercased, or "" — and the ONE place that split is written. Every table
 * keyed off an extension asks this, so a rule about leading dots or a trailing one is decided once.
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
 * WHICH PROGRAM OPENS A FILE, and with what argv. The third table keyed by extension, beside
 * `FORMAT_BY_EXT` and `ICON_BY_EXT`, and userland's for the same reason: the kernel knows nothing
 * about names and the shell draws rows it was published. Two programs read it — the desktop and
 * `files`, which activates a row on a double-click or Enter — and a copy in either is how a `.rgba`
 * comes to open in one program from the desktop and another from the file list.
 *
 * THE ARGV IS PART OF THE ASSOCIATION, not a caller's business: `img` wants `-f PATH` and
 * `editor` wants a bare path, and a caller that guessed would launch a program that reads its
 * operand as something else.
 *
 * AN EXTENSION ABSENT FROM THIS TABLE IS NOT UNOPENABLE. `openerForPath` falls back to the `txt`
 * row, so what this table says is which files need a program OTHER than the text editor.
 */
export const OPENS_FILES = Object.freeze({
  png: { prog: "img", argv: (path) => ["img", "-f", path] },
  rgba: { prog: "img", argv: (path) => ["img", "-f", path] },
  /* EVERY OTHER ENCODING `img` CAN DRAW, so a double-click on a photograph opens a picture rather
   * than falling through to the editor, which would refuse it in a sentence (`notTextFault`). The
   * rows are spelled out rather than derived from `FORMAT_BY_EXT`'s image half, because opening is
   * not the same fact as decoding: `.rgba` needs no decoder and is here, and a format `img` could
   * decode but nothing should open on a double-click would be here and not there. */
  jpg: { prog: "img", argv: (path) => ["img", "-f", path] },
  jpeg: { prog: "img", argv: (path) => ["img", "-f", path] },
  gif: { prog: "img", argv: (path) => ["img", "-f", path] },
  webp: { prog: "img", argv: (path) => ["img", "-f", path] },
  /* A PDF is not text and the editor would refuse it in a sentence (`notTextFault`), which is the
   * fallback working correctly and is still not a document a reader can read. `-f` rather than a
   * bare path for `img`'s reason: the argv is part of the association. */
  pdf: { prog: "pdfview", argv: (path) => ["pdfview", "-f", path] },
  txt: { prog: "editor", argv: (path) => ["editor", path] },
  /* A MARKDOWN FILE OPENS IN THE VIEWER AND NOT IN THE EDITOR, and that is a claim about the two
   * verbs rather than about the bytes. A document is a thing to be read; a file is a thing to be
   * changed. Opening `.md` in a text editor shows a reader the asterisks instead of the emphasis
   * they mark — the source, and not the document.
   *
   * THE EDITOR IS NOT OUT OF REACH, IT IS ONE ROW AWAY. `editorForPath` below derives the Edit verb
   * from this very row, and `src/bin/files.mjs` and `src/bin/mdview.mjs` both publish it, so a
   * reader who wants the source right-clicks for it. That is the arrangement the file manager
   * already uses for everything else: Open is the common verb and the rest are a secondary click.
   *
   * `-f` rather than a bare path, for `img`'s reason: the argv is part of the association. */
  md: { prog: "mdview", argv: (path) => ["mdview", "-f", path] },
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
 * THE DEFAULT IS SAFE ONLY BECAUSE THE EDITOR TESTS THE BYTES. Launching an arbitrary program on
 * unknown bytes is how a reader is shown a binary as text; `notTextFault` in `src/bin/editor.mjs`
 * refuses non-text in a sentence, so a `.log`, a `.conf` or a `README` with no dot opens and is
 * editable. A TABLE ENTRY STILL WINS — `.png` and `.rgba` open in `img`, which can show them.
 */
export function openerForPath(path) {
  const ext = extOf(path);
  if (Object.prototype.hasOwnProperty.call(OPENS_FILES, ext)) return OPENS_FILES[ext];
  return Object.prototype.hasOwnProperty.call(OPENS_FILES, DEFAULT_OPENER_EXT)
    ? OPENS_FILES[DEFAULT_OPENER_EXT]
    : null;
}

/**
 * THE **EDIT** VERB FOR A PATH: the text editor and its argv, or null when Edit would be a second
 * spelling of Open.
 *
 * WHY IT IS DERIVED AND NOT A FOURTH TABLE. Two facts already in this file answer it, and a table of
 * "which files may be edited" would be a third copy of both: a file may be edited when its BYTES ARE
 * TEXT (`FORMAT_BY_EXT`, through `formatForPath`) and when the program that OPENS it is not already
 * the editor (`OPENS_FILES`, through `openerForPath`). Adding `.md`'s viewer therefore gave `.md` an
 * Edit row with no edit here at all, and the day another text format gets a viewer it will get one
 * the same way.
 *
 * `null` FOR A `.txt` IS THE POINT, not a gap. Open on a `.txt` already launches the editor, so an
 * Edit row beside it would be the same command twice — and a menu that lists one command twice is a
 * menu a reader has to read carefully. Two readers rely on it: `src/bin/files.mjs` publishes the row
 * only where this answers non-null, and `src/bin/mdview.mjs` draws it DISABLED rather than absent,
 * because in a window already showing one document the command exists and cannot apply.
 *
 * `null` FOR A `.png` IS THE SAME TEST DOING ITS OTHER HALF: the bytes are not text, and the editor
 * would refuse them in a sentence (`notTextFault` in `src/bin/editor.mjs`). A row that refused after
 * being pressed is the live-looking control this project does not draw.
 *
 * THE EDITOR'S OWN ROW IS THE SOURCE OF THE ARGV, so what "edit" means is written once. A literal
 * `["editor", path]` here would be the second spelling `DEFAULT_OPENER_EXT`'s own docstring argues
 * against — and the one that goes stale the day the editor takes a flag.
 */
export function editorForPath(path) {
  const editor = OPENS_FILES[DEFAULT_OPENER_EXT];
  if (!editor) return null;
  if (formatForPath(path) !== DOBJ_TEXT) return null;
  const open = openerForPath(path);
  return open && open.prog === editor.prog ? null : editor;
}

/**
 * WHERE A PACKAGE ADVERTISES ITS PROGRAMS, relative to an install root.
 *
 * `$XDG_DATA_DIRS/applications` is where a `.desktop` entry goes on any Linux, and a menu is built
 * from the entries it finds there rather than from a running program — "Information about each
 * application (menu item) is stored in a desktop entry" (XDG Desktop Menu Specification,
 * `docs/research/10-freedesktop-shell.md`). `src/bin/dpkg.mjs` unpacks a package's entry here
 * because the package names the path; this constant is for the READER of them.
 */
export const APPLICATIONS_REL = "usr/share/applications";

/**
 * WHERE A PROGRAM'S HELP TEXT LIVES, and the one function that names a file in it.
 *
 * THE NAME IS THE SPEC'S AND THE PLACE IS NOT, WHICH IS A DEPARTURE WITH A MEASURED REASON. FHS
 * 3.0 §4.11.3 names `doc` — "Miscellaneous documentation" — as a directory of `/usr/share`
 * (<https://refspecs.linuxfoundation.org/FHS_3.0/fhs/ch04s11.html>), so `doc` is the spec's word
 * and `/usr/share/doc` would be the spec's place. A directory added under `/usr/share` SHIFTS
 * that directory's listing, and two registered checks sample it: `www/m10.html` drags a file out
 * of it BY NAME and `www/m23.html` reads a thumbnail's pixels out of it BY CELL INDEX, which cost
 * `check_m23` a thumbnail the one time a directory was added there.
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
 * WHERE THE TEACHING CORPUS IS — one file per subject, read by `src/bin/strace.mjs` (M32).
 *
 * **A TOP-LEVEL DIRECTORY AND NOT A ROW UNDER `doc/`, AND THE REASON IS A CHECKED CONTRACT RATHER
 * THAN TASTE.** `/usr/doc` means "one program's help file, named after the program, carrying a
 * `KEYS` block": `scripts/check.py`'s doc clause walks EVERY `doc/` row in the manifest, requires
 * each to carry that block, derives a program name from the filename and pairs the set against the
 * programs whose source calls `docPathFor`. A lesson is none of those things, so mounting the
 * corpus under `doc/` made that clause Unmeasurable — measured, on the first run after the rows
 * were added. `USR_ENTRIES`' own rule already prescribes the answer: a new subject is a top-level
 * directory, which is what `doc/` and `icons/` each are.
 *
 * `DOC_EXT` IS REUSED AND NOT RESPELLED, because the consequence is the same one it was chosen for:
 * a `.txt` lesson opens in `editor` on a double-click (`openerForPath`) and `cat`s at a prompt, so
 * the corpus is reachable without `strace` at all. Read-only like the rest of the base, so an
 * editor's save is refused EROFS rather than quietly rewriting a lesson.
 */
export const LESSON_DIR = "/usr/lessons";

/** Where `subject`'s lesson is. The ONE place a program spells a path under `LESSON_DIR`, and the
 *  partner of `docPathFor`. The leaf is the file's own stem and NOT the `subject:` field inside it
 *  — that field is prose ("the syscall boundary") and this is a filename. */
export function lessonPathFor(stem) {
  return `${LESSON_DIR}/${stem}${DOC_EXT}`;
}

/**
 * WHAT MARKS A FILE AS A SHORTCUT, and how much of one may be read.
 *
 * THE SUFFIX IS THE ONLY MARK. A desktop entry has no magic number and nothing in a `dirent`
 * carries its type, so `.desktop` is the whole test — which is why it is a constant and not a
 * literal in each reader: `src/bin/desktop.mjs` tests it twice (its desktop folder and its
 * applications directory) and `src/bin/files.mjs` once, and a further spelling is how one of them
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
 * entry to `parseControl` is refused, and `bench/m24-dpkg/codec.mjs` asserts that both ways round.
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
 * What is wrong with `name` as an entry's display name, or "" — and it is not `nameFault`.
 *
 * A display name is not a filename, and the two rule sets barely overlap. A filename may not hold a
 * slash and is bounded by `NAME_MAX`; `Name=` may hold a slash happily ("TCP/IP Settings") and is
 * bounded by the file's own 4 KiB. What it may NOT hold is a newline, because the format is one
 * key per line — a value carrying one would write a second key, which is the only way a rename of a
 * launcher could change anything but its name.
 *
 * A carriage return counts as a newline here. `parseDesktopEntry` splits on `\n` and trims, so a
 * lone `\r` survives into the value and comes back as part of the name; refusing it is cheaper than
 * a reader wondering why their launcher has an invisible character in it.
 */
export function desktopEntryNameFault(name) {
  const s = String(name);
  if (s.trim() === "") return "a name cannot be empty";
  if (/[\n\r]/.test(s)) return "a name cannot contain a line break";
  if (s.includes("\0")) return "a name cannot contain a NUL";
  return "";
}

/**
 * `text` with the `[Desktop Entry]` group's `Name` set to `name`, or `null` if there is no such
 * group to put it in.
 *
 * The declared partner of `parseDesktopEntry`, and it walks the lines the same way for a reason
 * that is not tidiness: the two have to agree about which group a key is in, or a rename writes
 * `Name` into `[Desktop Action Foo]` and the parser goes on reading the old one from the group
 * above it. The group test is the parser's own comparison against `DESKTOP_GROUP`.
 *
 * It edits one line and copies the rest, which is what makes this a rename rather than a rewrite:
 * comments, key order, other groups and every key this reader does not understand come through
 * byte for byte. A regenerate-from-`fields` writer would silently drop `Comment`, `Categories`,
 * `StartupNotify` and every localized key, because `parseDesktopEntry` keeps only the four it
 * needs — so the file a reader renamed would come back smaller than they left it.
 *
 * `Name[de]` is a different key and is left alone. The key is the text before the first `=`,
 * trimmed, and `Name[de]` is not `Name` — the spec's localized values are keyed by locale and
 * renaming in one locale has no business rewriting another's. The consequence is honest and worth
 * knowing: a reader whose session is localized would still see the localized name.
 *
 * The value is written canonically, `Name=value` with no spaces around the `=`, which is the
 * spec's own spelling. The line it replaces may have been spelled with spaces; `parseDesktopEntry`
 * trims both sides, so the two forms parse identically and the canonical one is what this writes.
 */
export function withDesktopEntryName(text, name) {
  const lines = String(text).split("\n");
  const written = `Name=${String(name)}`;
  let group = "";
  let header = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      group = line.slice(1, -1);
      if (group === DESKTOP_GROUP) header = i;
      continue;
    }
    if (group !== DESKTOP_GROUP) continue;
    const at = line.indexOf("=");
    if (at <= 0) continue;
    if (line.slice(0, at).trim() !== "Name") continue;
    const out = lines.slice();
    out[i] = written;
    return out.join("\n");
  }
  /* No `Name` key, which is legal and means the row was drawn by its `Exec`. `parseDesktopEntry`
   * answers `name: ""` there and `src/bin/files.mjs` falls back to `argv[0]`, so a reader renaming
   * such an entry is giving it a name it never had — the key is inserted directly under the group
   * header, where a hand-written entry would put it. */
  if (header < 0) return null;
  const out = lines.slice();
  out.splice(header + 1, 0, written);
  return out.join("\n");
}

/**
 * A DIRECTORY IS A FOLDER WHATEVER IT IS CALLED, which is why `isDir` is an argument rather than
 * another extension: `/usr/bin` has no extension and is not a generic file.
 */
export const ICON_BY_EXT = Object.freeze({
  txt: WICON_TEXT,
  md: WICON_TEXT,
  png: WICON_IMAGE,
  rgba: WICON_IMAGE,
  /* THE SAME PICTURE FOR EVERY ENCODING OF ONE, which is what `WICON_IMAGE` is: this ABI has one
   * image icon and a per-format picture would mean four more rows of artwork in
   * `scripts/mkicons.py` to say a thing the Type cell already says. `.svg` is here even though
   * nothing opens one -- the icon says what the bytes ARE, and they are an image whether or not a
   * process can rasterize it, which is the same split `.desktop` carries in `FORMAT_BY_EXT`. */
  jpg: WICON_IMAGE,
  jpeg: WICON_IMAGE,
  gif: WICON_IMAGE,
  webp: WICON_IMAGE,
  svg: WICON_IMAGE,
  /* A program is not a page. `row.exec` is read off `st.mode & 0o111` and is false for a row that
   * has not been statted, so a `/usr/bin` listing fell through `isProgram` to `WICON_GENERIC` --
   * the blank page -- and a reader met the game filed as a document. The extension answers without
   * a stat, so this row is what makes the picture right before the mode is known (442). */
  mjs: WICON_PROGRAM,
  /* A PDF is a document, so it gets the document icon and not the blank page `WICON_GENERIC`
   * would give it. It is deliberately the SAME picture as a `.txt`: this ABI has one document
   * icon, and inventing a second would mean artwork in `scripts/mkicons.py`, a `WICON_*` row and a
   * `selfTest` case -- an ABI change for a picture, where the extension is already in the name
   * under it. It carries no claim about the bytes: `FORMAT_BY_EXT` has no `pdf` row, so the Type
   * cell stays the mark for a type nothing in this ABI names. */
  pdf: WICON_TEXT,
});

/**
 * `/` is the machine and every desktop draws it as one — freedesktop's own name for that icon is
 * `computer`, which `ICON_BY_NAME` below already maps. The desktop's Computer shortcut is a
 * SYMLINK and a symlink has no `Icon` field, so the picture has to come from where it POINTS
 * (constraint 328).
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
  /* freedesktop's own name for a magnifying glass (Icon Naming Specification, Actions). The
   * Inspector's launcher names it, and the name describes the PICTURE rather than that program --
   * a second observability tool gets the same row rather than a second icon. */
  "system-search": WICON_SEARCH,
  doom: WICON_DOOM,
  // freedesktop's own name for the appearance settings icon.
  "preferences-desktop-theme": WICON_THEME,
  "preferences-system": WICON_CONTROL,
});

/** The icon id a `.desktop` entry's `Icon=` names, or `null` for a name this ABI cannot draw. */
export function iconForName(name) {
  const key = String(name || "");
  return Object.prototype.hasOwnProperty.call(ICON_BY_NAME, key) ? ICON_BY_NAME[key] : null;
}

/**
 * FIFTEEN ROWS AND THE COUNT IS THE ABI'S. `art_coverage` in `scripts/mkicons.py` reads this
 * table out of this file and requires `src/abi.mjs`' ids and its own `DRAWINGS` to name the same
 * set, both directions — an icon id with no artwork draws `glyph()`'s rectangle on the desktop,
 * and an artwork file no id names is a PNG the mount serves and nothing reads.
 *
 * The gate was cited by three files and implemented by none, as `scripts/check.py`'s `the icon
 * artwork covers every icon id` (451). No such check was ever registered, so a missing row was
 * silently a blank icon. The citation is corrected rather than removed, because the wrong reading
 * is the instructive half. It runs under `--check` only, and a leaf whose PNG comes from another
 * generator is exempted by name in `ELSEWHERE` rather than by silence.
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
  [WICON_SEARCH]: "system-search",
  /* Freedoom's own `M_DOOM` wordmark, derived by `scripts/mkdoomicon.mjs` rather than drawn.
   * id Software's Doom logo is not redistributable, which is the same reason this port ships
   * Freedoom's data; an icon is as much a redistribution as a sprite is. */
  [WICON_DOOM]: "doom",
  [WICON_THEME]: "theme",
  [WICON_CONTROL]: "control",
});

/** The PNG for an icon id, or `null` for an id this table has no artwork for. `null` and not a
 *  guess, for `iconForName`'s reason: the caller falls back to the drawing it would have had, which
 *  is `glyph()`, rather than this table owning a default picture. */
export function iconArtPath(id) {
  return Object.prototype.hasOwnProperty.call(ICON_ART, id)
    ? `${ICON_ART_DIR}/${ICON_ART[id]}.png`
    : null;
}

/**
 * Who a credential is, by name. A userland convention, like `FORMAT_BY_EXT`: the kernel carries a
 * uid on every path call (constraint 29) and knows no names, so the mapping cannot live there.
 *
 * One row, because this system has one account, and it is the owner's rather than `root`'s. By
 * instruction: there is no login and no second identity, so the one account a reader can be is the
 * one whose home `HOME_DIR` names, and `whoami` answering `root` on a machine whose only home is
 * `/home/nchafy` names a user that owns nothing here. The name and the home agree deliberately.
 *
 * It is still uid 0, and that is the thing the name does not say. `VFS.#may` in `src/fs/vfs.mjs`
 * lets uid 0 ignore the read and write mode bits — it is the superuser, and the one check it does
 * not skip is needing an execute bit to run a file. So this account is privileged, and
 * `src/doc/whoami.txt` states that where a reader meets it rather than leaving the name to imply
 * otherwise. Giving the session a non-zero uid is a real account system and is not built (D40 is
 * the nearest thing: one writable copy of the base, no accounts over it).
 *
 * `src/kernel/table.mjs` starts every slot at uid 0, `spawn` copies the parent's, and the syscall
 * table has no `setuid`, so every process a reader starts is this account. A second row would name
 * an identity nothing here can reach.
 */
export const USER_BY_UID = Object.freeze({ 0: "nchafy" });

/**
 * `uid`'s account name, or `null` for a uid no account claims.
 *
 * Null and never the number, which is `iconForName`'s rule: a caller handed `1000` back as a name
 * would print a uid where a reader expects an account, and nothing downstream could tell the two
 * apart. The refusal belongs to the caller — `src/bin/whoami.mjs` reports it the way coreutils'
 * `whoami` does, naming the id it could not resolve.
 */
export function userName(uid) {
  return Object.prototype.hasOwnProperty.call(USER_BY_UID, uid) ? USER_BY_UID[uid] : null;
}

/**
 * THE SESSION'S OWN TREE: the writable copy of the read-only base, under userland's name for it.
 *
 * `/usr` is a provider mount with `MNT_RO` and `mutErrno: "EROFS"` — install media — so the kernel
 * copies it into the journaled volume ONCE, on a fresh volume and on no other, and a session works
 * on the copy (D40). Delete, rename and paste then need no read-only case, because nothing a reader
 * lands in is read-only.
 *
 * A RENAME MUST MOVE THIS AND `SEED_DEST` TOGETHER. `www/shell.mjs`'s `seedState` publishes
 * `drifted` when they disagree, which is the check that catches one going half-done.
 */
export const HOME_DIR = "/home/nchafy";

/**
 * THE BASE'S DATA DIRECTORY, AND IT IS READ-ONLY. Where `files` opens on a volume that carries no
 * session tree — one booted with `cfg.noSeed`, or one whose seed was refused and rolled back. Every
 * mutating verb answers EROFS there, which is the world D40 removes, so it stays reachable on
 * purpose rather than becoming unreachable.
 */
export const BASE_DIR = "/usr/share";

/**
 * WHAT A NEW READER'S DESKTOP FOLDER STARTS WITH: `/etc/skel`'s job, AT `/etc/skel`.
 *
 * `/etc` IS ITS OWN PROVIDER MOUNT and `src/kernel/providerfs.mjs`' `ETC_ENTRIES` is the manifest.
 * Debian Policy §10.7.5 is the place's authority — "files and directories which should be in the
 * home directory of a new user" live in `/etc/skel`
 * (<https://www.debian.org/doc/debian-policy/ch-files.html>) — and hier(7) is `/etc`'s
 * (<https://manpages.ubuntu.com/manpages/noble/man7/hier.7.html>).
 *
 * IT IS READ-ONLY AND IT IS READ ONCE. `src/bin/desktop.mjs` copies it into
 * `${sessionDir}/Desktop` in the one case that directory did not exist a moment earlier, so a
 * reader who deleted a shortcut keeps it deleted — a second copy over an edited tree is
 * constraint 28's defect arriving through a new door.
 *
 * IT MUST NOT SIT UNDER `/usr`: the seed copies the WHOLE base (D40), so install-media template
 * data placed there lands in every session's tree where nothing reads it.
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

/* ---- the colour scheme, as a setting ---------------------------------------------------------
 *
 * THE GRAMMAR AND THE LEAF LIVE IN `src/abi.mjs` — `SCHEME_LEAF`, `parseSchemeText` and
 * `formatSchemeText` — because the kernel reads this file at boot for the chrome's sake and may not
 * import this module. What is HERE is the half that needs syscalls, and nothing else. They are
 * re-exported rather than restated so a program that has `env.std` need not also know the ABI
 * carries them.
 *
 * WHY A FILE AND NOT A SYSCALL. A scheme is userland's convention, exactly as an icon name and a
 * file association are (`ICON_BY_NAME`, `FORMAT_BY_EXT`): the kernel knows no colours. Giving it a
 * syscall would make it kernel state, and the kernel would then owe every process an answer about
 * something no kernel here has an opinion on. The kernel's boot-time READ is not that: it reports
 * what a file said, in the report that already carries what the mount said, and decides nothing.
 *
 * IT IS READ AND NOT CACHED, which is `readPins`' rule in `src/bin/desktop.mjs` and for its reason:
 * it is a file a reader can change with `color-scheme`, with `editor`, or with `rm`, and a cached
 * copy is the thing every one of those routes would have to remember to invalidate.
 */
export { SCHEME_LEAF, SCHEME_MODE, SCHEME_MAX };

/** Where this session's colour scheme is. `dir` is `sessionDir(env).dir`, the caller's to resolve —
 *  `configPathFor`'s rule, so the read-only base answers EROFS on a write rather than landing
 *  somewhere else. */
export function schemePathFor(dir) {
  return configPathFor(dir, SCHEME_LEAF);
}

/**
 * THE SCHEME THIS SESSION ASKED FOR: `{scheme, fromFile, why}`, from `parseSchemeText` over the
 * bytes this reads.
 *
 * AN ABSENT FILE IS NOT AN ERROR — nobody has chosen, so the answer is `SCHEME_DEFAULT` with
 * `fromFile: false` and an empty `why`. Every other errno IS a `why`: `sessionDir`'s rule, because a
 * program that quietly drew the default is one a reader cannot tell from a setting that failed to
 * load.
 */
export function readScheme(env, path) {
  /* `unInterrupted` IS LOAD-BEARING HERE AND THE REASON IS THE SIGNAL THAT ASKED FOR THIS READ.
   * The bit that woke a program's poll is STILL PENDING when this call issues — the entry check
   * interrupts rather than observes — so the first `stat` inside `readFileText` answers -EINTR
   * without reading anything. Measured: a `color-scheme dark` reached an open editor, which called
   * this and got `-EINTR`, reported the scheme as unchanged, and stayed light. That is constraint
   * 325 exactly — a FIRST syscall can be the interrupted one — arriving through a new door. */
  const got = unInterrupted(() => readFileText(env, path, SCHEME_MAX));
  if (typeof got === "number") {
    if (got === -E.ENOENT) return { scheme: SCHEME_DEFAULT, fromFile: false, why: "" };
    return { scheme: SCHEME_DEFAULT, fromFile: false, why: `${path}: ${errnoName(got)}` };
  }
  return parseSchemeText(got, path);
}

/**
 * Write the colour scheme. Returns 0, or a negative errno.
 *
 * `fsync` IS WHAT MAKES IT SURVIVE A RELOAD (constraint 23), which is `writePins`' reason: writes
 * are buffered and only `fsync`, a snapshot or an idle flush pays for durability, and a scheme a
 * reader chose and lost on reload is the whole of what this setting is for.
 *
 * The bytes are `formatSchemeText`'s, which is `parseSchemeText`'s declared inverse.
 */
export function writeScheme(env, path, scheme) {
  const text = formatSchemeText(scheme);
  if (text === null) return -E.EINVAL;
  // THE OPEN RETRIES FOR `readScheme`'S REASON: a switch pressed in one window signals every
  // process, so this program's own first syscall can be the interrupted one.
  const fd = unInterrupted(() => env.fs.open(path, O_WRONLY | O_CREAT | O_TRUNC, SCHEME_MODE));
  if (fd < 0) return fd;
  try {
    const buf = bytes(text);
    const w = env.fs.write(fd, buf);
    if (w < 0) return w;
    // `env.fs.write` ALREADY CONSUMES SHORT COUNTS, so a short return is a sink that stopped taking
    // bytes rather than a partial call to finish — `writePins`' EPERM, for the same condition.
    if (w !== buf.length) return -E.EPERM;
    const synced = env.fs.fsync(fd);
    if (synced < 0) return synced;
  } finally {
    env.fs.close(fd);
  }
  return 0;
}

/* ---- the screen saver's timings, as a setting -------------------------------------------------
 *
 * THE SAME THREE FUNCTIONS AS THE SCHEME ABOVE, AND DELIBERATELY NOT A GENERALISATION OF THEM. A
 * `readSetting(leaf, codec)` would need a parameter telling a scheme's one-value grammar from this
 * file's two keyed lines, and `CLAUDE.md`'s rule is that an abstraction needing a flag to tell its
 * callers apart is two functions. What IS shared is the thing worth sharing: both pay
 * `unInterrupted` for constraint 449's reason, and the grammar of both lives in `src/abi.mjs`.
 *
 * THERE IS NO KERNEL READER OF THIS ONE, which is the one structural difference from the scheme. The
 * kernel reads `color-scheme` at boot because the CHROME is coloured before any process exists; a
 * blanking timeout is read only by `/usr/bin/screensaver`, so no `seed.mjs` half is owed here and
 * adding one would be the kernel holding a userland convention it has no use for.
 */

/** Where this session's saver timings are. `dir` is `sessionDir(env).dir`, the caller's to resolve —
 *  `schemePathFor`'s rule, so the read-only base answers EROFS on a write. */
export function saverPathFor(dir) {
  return configPathFor(dir, SAVER_LEAF);
}

export { SAVER_LEAF, SAVER_MODE, SAVER_MAX, SAVER_DEFAULTS };

/**
 * THE TIMINGS THIS SESSION ASKED FOR: `{sleepAfterS, wakeAfterS, fromFile, why}`, from
 * `parseSaverText` over the bytes this reads.
 *
 * AN ABSENT FILE IS NOT AN ERROR — nobody has chosen, so the answer is `SAVER_DEFAULTS` with
 * `fromFile: false` and an empty `why`, which is `readScheme`'s polarity. Every other errno IS a
 * `why`, for its reason: a program that quietly used the default is one a reader cannot tell from a
 * setting that failed to load, and here the default and a reader's chosen value differ only in how
 * long they wait — so the quiet version of this defect is a screen that blanks at the wrong time and
 * says nothing about why.
 */
export function readSaver(env, path) {
  /* `unInterrupted` FOR `readScheme`'S MEASURED REASON (constraint 449), and it bites harder here:
   * this read is made from inside a SIGUSR1 handler's wake, so the bit that woke the program is
   * still pending when the first `stat` issues. A saver that read -EINTR as "there is no setting"
   * would answer a reader's new timeout by reverting to the default — and then blank at the old
   * time, with the file on disk saying otherwise. */
  const got = unInterrupted(() => readFileText(env, path, SAVER_MAX));
  if (typeof got === "number") {
    if (got === -E.ENOENT) return { ...SAVER_DEFAULTS, fromFile: false, why: "" };
    return { ...SAVER_DEFAULTS, fromFile: false, why: `${path}: ${errnoName(got)}` };
  }
  return parseSaverText(got, path);
}

/**
 * Write the saver timings. Returns 0, or a negative errno.
 *
 * -EINVAL FOR A RECORD THE PARSER WOULD REFUSE, decided by `formatSaverText` answering `null` rather
 * than by a second bounds test here. A writer with its own copy of the bounds is the drift that puts
 * a number on disk nothing will read back.
 *
 * `fsync` IS WHAT MAKES IT SURVIVE A RELOAD (constraint 23), which is `writeScheme`'s reason.
 */
export function writeSaver(env, path, rec) {
  const text = formatSaverText(rec);
  if (text === null) return -E.EINVAL;
  // THE OPEN RETRIES FOR `writeScheme`'S REASON: this program's own first syscall can be the
  // interrupted one.
  const fd = unInterrupted(() => env.fs.open(path, O_WRONLY | O_CREAT | O_TRUNC, SAVER_MODE));
  if (fd < 0) return fd;
  try {
    const buf = bytes(text);
    const w = env.fs.write(fd, buf);
    if (w < 0) return w;
    // A SHORT COUNT IS A SINK THAT STOPPED TAKING BYTES, `writeScheme`'s own branch: `env.fs.write`
    // already consumes short counts, so there is no partial call left to finish.
    if (w !== buf.length) return -E.EPERM;
    const synced = env.fs.fsync(fd);
    if (synced < 0) return synced;
  } finally {
    env.fs.close(fd);
  }
  return 0;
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
 * `src/bin/desktop.mjs` CREATES and populates the directory; `files --desktop` DRAWS its entries,
 * which are the icons on screen (D43). A copy in either program is how one comes to draw a folder
 * the other did not make — a desktop with nothing on it and no error anywhere.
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
 * then reads `.dir`, `.why` AND `.home`, so a differently-named key here makes `dirFrom` report
 * `fallback` for a desktop that resolved perfectly, with nothing refused anywhere.
 */
export function desktopDir(env) {
  const base = sessionDir(env);
  return { dir: `${base.dir}/${DESK_LEAF}`, home: base.home, why: base.why };
}

/* ---- a surfaced program's answer to WEV_CLIENT ----------------------------------------------
 *
 * THREE FUNCTIONS AND ONE FACTOR. `lastClientEvent` collapses a drained batch, `resurface` asks
 * the kernel for the new backing store, and `cssPointAt` converts an input coordinate back. The
 * third is not an afterthought: fixing the OUTPUT side alone lands a press two rows off at dpr 2,
 * because `pointerAt` returns SURFACE pixels while a program's row heights are CSS pixels. Both
 * directions are the same unit error, so both live here.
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
 * to lay out. FIVE PROGRAMS NEED EXACTLY THIS — `files`, `editor`, `img`, `paint`, `top` —
 * so a second copy is how two of them come to disagree about whether a repaint is owed.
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
 * THE POSITIVE-BOX GUARD IS THE PROGRAM'S OWN and does not rest on the kernel keeping its. A
 * zero-sized box is unactionable — `win_surface` answers `-EINVAL` for it — so a program told one
 * has nothing to do but say so, and the only route by which a box reaches here is a record the
 * page's `win-event` route can also carry. A library that trusted the far side for a number it
 * then spends a syscall on is the shape M6's lockdown exists to refuse.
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
