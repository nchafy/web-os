// `man` under plain Node, against the program and the page that ship.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m34-man/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m34-man/probe.mjs --prove-failure
//
// THE PROGRAM IS IMPORTED, NOT COPIED. `bench/m20-verbs/loader.mjs` makes `/src/abi.mjs` resolve to
// this repository's, which is the only reason `src/bin/man.mjs` can be imported at all outside a
// browser — so what runs here is the file the kernel serves, and `src/libos/std.mjs` is the real
// one behind `env.std`. THE PAGE IS READ OFF DISK TOO: `src/doc/man.txt` is seeded into the fake
// `/usr/doc` byte for byte, so "the page prints" is an assertion about the shipping page and not
// about a string written here.
//
// WHAT THE FAKE FILESYSTEM OWES, and none of it is gentler than the real one (constraint 98):
//
//   `open` WITHOUT `O_DIRECTORY` ON A DIRECTORY ANSWERS EISDIR, and with it on a file ANSWERS
//   ENOTDIR. That is constraint 82's divergence from Linux and the reason `std.listDir` passes
//   `O_DIRECTORY`; a fake that ignored the flag would let that requirement be deleted.
//   `readdir` RETURNS `.` AND `..`, and an empty final batch marked `done`. `std.readdirAll` ends
//   on `done` and not on a short batch, and `man` has to filter the two dot entries itself — a
//   fake that hid them would make `-k` look correct while listing `.` as a page.
//   A PAGE THAT CANNOT BE READ ANSWERS EACCES. `no manual entry (ENOENT)` and
//   `no manual entry (EACCES)` are different facts (docs/STYLE.md S5), and one "it refused" clause
//   passes for either.
//
// `--prove-failure` DOES NOT INVERT. It installs one broken world — every `open` under `/usr/doc`
// succeeds and answers the same page's bytes, which is what a `docPathFor` that dropped its
// argument would do — and then demands that every clause named in `MUST_BREAK` go red. A clause
// that stays green under that world is a clause this probe cannot fail, so the proof exits
// non-zero. It exits 0 when the proof SUCCEEDED.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { run as runMan } from "../../src/bin/man.mjs";
import * as std from "../../src/libos/std.mjs";
import { E, O_DIRECTORY, O_ACCMODE, O_RDONLY } from "../../src/abi.mjs";

const PROVE = process.argv.includes("--prove-failure");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const results = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ name, ok, got: ok ? undefined : got, want: ok ? undefined : want });
};

/**
 * The clauses the broken world below MUST turn red. Each one is about the identity of the page a
 * name resolves to, which is exactly what that world destroys.
 *
 * Declared as five and widened by the run to thirteen (docs/PRACTICES.md P3). In a world where
 * every open under `/usr/doc` answers the same bytes there is no such thing as an absent page, so
 * the refusal clauses and the status that follows them go with the identity clauses, and `-k`
 * reports every page under `man`'s own description. The additions were measured, not guessed: a
 * clause that stops going red is a clause this probe cannot fail, and listing it as "also red"
 * rather than declaring it would leave that unnoticed.
 *
 * The three multi-keyword clauses are here because every page carries one description in that
 * world, so a union over two keywords returns all four pages and a page matching two of them is
 * returned once per page rather than once. Note which two are ABSENT: the joined-needle clause and
 * the one asserting the refusal names every keyword both stay green, because that world has no
 * page that matches nothing.
 */
const MUST_BREAK = [
  "a page prints, and it is the page that was asked for",
  "and nothing is printed on stdout, and the status is 1",
  "an absent page is refused BY ERRNO NAME",
  "and a page that cannot be read is refused by ITS errno, not by ENOENT",
  "a failing name does not stop the names after it",
  "-w refuses a page that does not exist",
  "-k finds a page by its description",
  "and it finds one by name as well",
  "an installed page whose description cannot be read is listed with its errno",
  "`--` makes a name beginning with a dash a name",
  "-k over several keywords is their union",
  "a page matching two keywords is listed once",
  "a keyword matching nothing does not veto one that does",
];

/** The page that ships, byte for byte. Read rather than quoted: a page this probe carried its own
 *  copy of would be a page the probe keeps green after the real one changes. */
const MAN_PAGE = readFileSync(join(ROOT, "src", "doc", "man.txt"), "utf8");

const T_DIR = "dir";
const T_FILE = "file";

/**
 * `env.fs` over a path map, with `/usr/doc` shaped the way `src/kernel/providerfs.mjs` mounts it:
 * data files at 0o444 and no writer anywhere.
 *
 * `breakPath` IS THE NEGATIVE CONTROL'S ONE LEVER. When it is set, every non-directory `open` under
 * `/usr/doc` answers that path's bytes — no ENOENT, no EACCES, no name honoured.
 */
class DocFs {
  constructor({ breakPath = null } = {}) {
    this.breakPath = breakPath;
    this.nodes = new Map();
    this.fds = new Map();
    this.nextFd = 3;
    this.opened = [];
  }

  dir(path, names) {
    this.nodes.set(path, { type: T_DIR, names });
    return this;
  }

  file(path, text, { errno = 0 } = {}) {
    this.nodes.set(path, { type: T_FILE, bytes: std.bytes(text), errno });
    return this;
  }

  open(path, flags) {
    this.opened.push(path);
    const wantDir = (flags & O_DIRECTORY) !== 0;
    if ((flags & O_ACCMODE) !== O_RDONLY) return -E.EROFS;
    let node = this.nodes.get(path);
    if (!wantDir && this.breakPath !== null && path.startsWith(`${std.DOC_DIR}/`)) {
      node = this.nodes.get(this.breakPath);
    }
    if (node === undefined) return -E.ENOENT;
    // Constraint 82: the flag decides, and both halves of it are answered.
    if (wantDir && node.type !== T_DIR) return -E.ENOTDIR;
    if (!wantDir && node.type === T_DIR) return -E.EISDIR;
    if (node.type === T_FILE && node.errno !== 0) return -node.errno;
    const fd = this.nextFd;
    this.nextFd += 1;
    this.fds.set(fd, { node, at: 0 });
    return fd;
  }

  close(fd) {
    if (!this.fds.has(fd)) return -E.EBADF;
    this.fds.delete(fd);
    return 0;
  }

  read(fd, into, at = 0, want = into.length - at) {
    const h = this.fds.get(fd);
    if (!h) return -E.EBADF;
    if (h.node.type === T_DIR) return -E.EISDIR;
    const n = Math.max(0, Math.min(want, h.node.bytes.length - h.at));
    into.set(h.node.bytes.subarray(h.at, h.at + n), at);
    h.at += n;
    return n;
  }

  /** One name per batch, so `std.readdirAll`'s cookie loop is actually exercised rather than
   *  satisfied by a single batch that happens to hold everything. */
  readdir(fd, cookie = 0) {
    const h = this.fds.get(fd);
    if (!h) return -E.EBADF;
    if (h.node.type !== T_DIR) return -E.ENOTDIR;
    const names = h.node.names;
    if (cookie >= names.length) return { entries: [], cookie, done: true };
    // `type` is DT_REG for every entry on purpose: `man` filters by `DOC_EXT` and by the dot
    // names, never by the dirent's type, and a fake that typed them would hide that.
    return { entries: [{ name: names[cookie], ino: cookie + 1, type: 8 }],
      cookie: cookie + 1, done: false };
  }
}

/** `/usr/doc` as the base installs it, plus the three entries a lister must step over: the two dot
 *  entries `readdir` really returns, a file with no `DOC_EXT`, and a directory. */
const freshFs = (opts) => new DocFs(opts)
  .dir(std.DOC_DIR, [".", "..", "editor.txt", "ls.txt", "man.txt", "locked.txt", "notes", "extra"])
  .file(std.docPathFor("man"), MAN_PAGE)
  .file(std.docPathFor("ls"), "ls -- list directory contents.\n\nOne listing.\n")
  .file(std.docPathFor("editor"), "editor -- a barebones text editor.\n\nOne file.\n")
  .file(std.docPathFor("locked"), "locked -- unreadable.\n", { errno: E.EACCES })
  .file(`${std.DOC_DIR}/notes`, "notes -- not a page, no DOC_EXT.\n")
  .dir(`${std.DOC_DIR}/extra`, [".", ".."]);

/** Run `man` with these arguments and report what a reader would have on each stream. */
function drive(argv, { breakPath = null } = {}) {
  const fs = freshFs({ breakPath });
  const stdout = [];
  const stderr = [];
  const env = {
    argv: ["man", ...argv],
    fs,
    std,
    write: (fd, bytes) => {
      (fd === 1 ? stdout : stderr).push(std.text(bytes));
      return bytes.length;
    },
  };
  const data = runMan(env) || {};
  return {
    exit: data.exit === undefined ? 0 : data.exit,
    out: stdout.join(""),
    err: stderr.join(""),
    opened: fs.opened,
  };
}

const BREAK = PROVE ? { breakPath: std.docPathFor("man") } : {};
const run = (argv) => drive(argv, BREAK);

// ---- a page prints ---------------------------------------------------------------------------
{
  const got = run(["ls"]);
  check("a page prints, and it is the page that was asked for",
    got.out, "ls -- list directory contents.\n\nOne listing.\n");
  check("and it says nothing on stderr and exits 0", [got.err, got.exit], ["", 0]);

  // THE PAGE THAT SHIPS, which is what couples this probe to `src/doc/man.txt` rather than to a
  // string here. A page edited to drop its own OPTIONS table turns this red.
  const own = run(["man"]);
  check("`man man` prints the page the repository carries", own.out, MAN_PAGE);
  check("and the page it printed names the two flags it parses",
    [own.out.includes("\n  -k  "), own.out.includes("\n  -w  ")], [true, true]);
}

// ---- an absent page, and an unreadable one, are refused BY NAME ------------------------------
{
  const got = run(["nosuch"]);
  check("an absent page is refused BY ERRNO NAME",
    got.err, "man: nosuch: no manual entry (ENOENT)\n");
  check("and nothing is printed on stdout, and the status is 1", [got.out, got.exit], ["", 1]);

  // EACCES AND ENOENT ARE DIFFERENT FACTS (docs/STYLE.md S5). A clause reading "it refused" is
  // satisfied by a program that reports every refusal as ENOENT, which sends a reader looking for
  // a file that is in fact right there.
  const locked = run(["locked"]);
  check("and a page that cannot be read is refused by ITS errno, not by ENOENT",
    locked.err, "man: locked: no manual entry (EACCES)\n");

  // ONE FAILING NAME DOES NOT COST THE OTHERS THEIR OUTPUT, which is `cat`'s rule too.
  const both = run(["nosuch", "ls"]);
  check("a failing name does not stop the names after it",
    [both.out, both.err, both.exit],
    ["ls -- list directory contents.\n\nOne listing.\n",
      "man: nosuch: no manual entry (ENOENT)\n", 1]);
}

// ---- a name is a program, never a path -------------------------------------------------------
{
  const got = run(["/usr/doc/ls.txt"]);
  check("a name containing a slash is refused",
    got.err, "man: /usr/doc/ls.txt: a page is named by program, not by path\n");
  check("and nothing is printed, and the status is 1", [got.out, got.exit], ["", 1]);
  check("and no file was opened for it", got.opened, []);

  const relative = run(["../bin/sh"]);
  check("a relative path is refused the same way",
    relative.err, "man: ../bin/sh: a page is named by program, not by path\n");
}

// ---- `-w` ------------------------------------------------------------------------------------
{
  const got = run(["-w", "ls"]);
  check("-w prints where a page is, and not the page", [got.out, got.exit],
    [`${std.docPathFor("ls")}\n`, 0]);

  // A PATH PRINTED FOR AN ABSENT PAGE IS A PATH THAT ANSWERS ENOENT, so `-w` has to open too.
  const absent = run(["-w", "nosuch"]);
  check("-w refuses a page that does not exist",
    [absent.out, absent.err, absent.exit], ["", "man: nosuch: no manual entry\n", 1]);
}

// ---- `-k` ------------------------------------------------------------------------------------
{
  // THE DESCRIPTION AND NOT THE NAME: `directory` appears in `ls`' title line and in no page's
  // name, so a `-k` that only matched names would turn this red.
  const got = run(["-k", "directory"]);
  check("-k finds a page by its description",
    [got.out, got.exit], ["ls -- list directory contents.\n", 0]);

  const byName = run(["-k", "edit"]);
  check("and it finds one by name as well",
    [byName.out, byName.exit], ["editor -- a barebones text editor.\n", 0]);

  const none = run(["-k", "zzzzz"]);
  check("-k reports nothing appropriate when no page matches",
    [none.out, none.err, none.exit], ["", "man: nothing appropriate for \"zzzzz\"\n", 1]);

  // THE DOT ENTRIES AND THE NON-PAGE FILES ARE NOT PAGES. `readdir` really returns `.` and `..`,
  // `notes` carries no `DOC_EXT`, and `extra` is a directory; a lister that took the whole
  // listing would offer a reader four things it cannot open.
  const every = run(["-k", ""]);
  check("and the listing it searches is the installed pages and nothing else",
    every.out.split("\n").filter((l) => l !== "").map((l) => l.split(" -- ")[0]),
    ["editor", "locked", "ls", "man"]);

  // AND AN INSTALLED PAGE IT CANNOT READ IS LISTED RATHER THAN SKIPPED, WHICH THIS PROBE FOUND.
  // `apropos` read each page to get its description and `continue`d on a negative errno, so
  // `locked` — mounted, present, EACCES — was absent from every `-k` result and `man -k locked`
  // answered `nothing appropriate` about a page that is right there. The name comes from the
  // listing and needs no read, so it is matched; the description is what is unavailable, and the
  // errno goes where it would have been (docs/STYLE.md S5).
  const unreadable = run(["-k", "locked"]);
  check("an installed page whose description cannot be read is listed with its errno",
    [unreadable.out, unreadable.exit], ["locked -- unreadable (EACCES)\n", 0]);

  // Several keywords are a union, and the joined needle is the defect this found. `apropos` was
  // handed `operands.join(" ")`, so `man -k directory edit` searched for the literal
  // "directory edit" — installed nowhere — and answered `nothing appropriate` about two pages that
  // are both mounted and each findable alone. `directory` is in `ls`' title only and `edit` in
  // `editor`'s name only, so neither keyword can satisfy this clause by itself.
  const union = run(["-k", "directory", "edit"]);
  check("-k over several keywords is their union",
    [union.out, union.exit],
    ["editor -- a barebones text editor.\nls -- list directory contents.\n", 0]);

  // The joined world, asserted rather than mutated. This is byte for byte what the pre-fix program
  // computed for the clause above, so it needs no lever: reverting the fix makes the clause above
  // produce exactly this. A control that is already a reachable input is stronger than one a flag
  // has to install.
  const joined = run(["-k", "directory edit"]);
  check("and the joined needle the defect searched for matches nothing",
    [joined.out, joined.err, joined.exit],
    ["", "man: nothing appropriate for \"directory edit\"\n", 1]);

  // One page matching two keywords is listed once. `list` and `directory` are both in `ls`' title,
  // so a loop testing per needle rather than per page would print it twice.
  const twice = run(["-k", "list", "directory"]);
  check("a page matching two keywords is listed once",
    [twice.out, twice.exit], ["ls -- list directory contents.\n", 0]);

  // A keyword that matches nothing does not veto one that does, which is what distinguishes a
  // union from an intersection. Under AND this would answer `nothing appropriate`.
  const orNot = run(["-k", "zzzzz", "edit"]);
  check("a keyword matching nothing does not veto one that does",
    [orNot.out, orNot.exit], ["editor -- a barebones text editor.\n", 0]);

  // And the refusal names every keyword it tried. One quoted string standing for two is the
  // swallowed failure docs/STYLE.md S5 is about: a reader cannot tell which word was wrong.
  const neither = run(["-k", "zzzzz", "qqqqq"]);
  check("nothing appropriate names every keyword, not a joined string",
    [neither.err, neither.exit], ["man: nothing appropriate for \"zzzzz\", \"qqqqq\"\n", 1]);
}

// ---- no operand, and a flag that is not a flag -----------------------------------------------
{
  const got = run([]);
  check("man with no operand asks its question",
    got.err, "What manual page do you want?\nFor example, try man man.\n");
  check("and it exits non-zero, having printed nothing", [got.out, got.exit !== 0], ["", true]);

  const bad = run(["-z", "ls"]);
  check("an unknown flag is named, with a usage line and EXIT_USAGE",
    [bad.err, bad.exit], ["man: unknown \"-z\"\nusage: man [-k] [-w] NAME...\n", std.EXIT_USAGE]);

  // `--` ENDS THE OPTIONS, which is the third row of the page's own OPTIONS table.
  const ended = run(["--", "-k"]);
  check("`--` makes a name beginning with a dash a name",
    ended.err, "man: -k: no manual entry (ENOENT)\n");
}

// ---- the report ------------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
for (const r of results) {
  const line = `${r.ok ? "ok  " : "BAD "}${r.name}`;
  console.log(r.ok ? line : `${line}\n     got  ${JSON.stringify(r.got)}`
    + `\n     want ${JSON.stringify(r.want)}`);
}
console.log(`\n${results.length - failed.length}/${results.length} expectations`
  + `${PROVE ? " (BROKEN WORLD: every /usr/doc open answers man.txt)" : ""}`);

if (PROVE) {
  const red = new Set(failed.map((r) => r.name));
  const survived = MUST_BREAK.filter((name) => !red.has(name));
  const extra = [...red].filter((name) => !MUST_BREAK.includes(name));
  console.log(`--prove-failure: ${MUST_BREAK.length} clause(s) had to go red, `
    + `${MUST_BREAK.length - survived.length} did`);
  for (const name of survived) console.log(`  SURVIVED (cannot fail): ${name}`);
  for (const name of extra) console.log(`  also red: ${name}`);
  // A PROOF THAT SUCCEEDED EXITS 0, which is `scripts/check.py --prove-failure`'s convention.
  process.exit(survived.length === 0 ? 0 : 1);
}
process.exit(failed.length === 0 ? 0 : 1);
