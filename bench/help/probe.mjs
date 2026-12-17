// `sh`'s `help` builtin under plain Node, against the shell and the std that ship.
//
// node --experimental-loader ./bench/m20-verbs/loader.mjs bench/help/probe.mjs node
// --experimental-loader ./bench/m20-verbs/loader.mjs bench/help/probe.mjs --prove-failure
//
// The shell is imported, not copied. `bench/m20-verbs/loader.mjs` makes `/src/abi.mjs` resolve to
// this repository's, which is the only reason `src/bin/sh.mjs` can be imported outside a browser,
// and `src/libos/std.mjs` is the real module behind `env.std`. So the builtin names below are the
// shipping table's and `listDir` is the real lister.
//
// The subject is the question `help` answers: what can this session run, and does the answer agree
// with what Tab offers. Three clauses carry it.
//
// The groups' union IS `commandNames`, which is what `complete` and the Tab key read. A probe that
// rebuilt the union itself would agree with a shell that had stopped calling `commandGroups`. A
// directory is not a command. `.` and `..` are directories, so one test covers both, and a lister
// that took the whole listing would offer a reader three things it cannot run. A `$PATH` directory
// that is there and refuses is named with its errno; one that is not there at all is silent.
// Dropping the first leaves a reader looking for the command instead of for the directory
// (docs/STYLE.md S5); printing the second is a line on every `help` that means only that `pkg` has
// installed nothing.
//
// What the fake filesystem owes, and none of it is gentler than the real one (constraint 98):
//
// `open` with `O_DIRECTORY` on a file answers ENOTDIR and without it on a directory answers EISDIR,
// which is constraint 82's divergence from Linux. `std.listDir` passes the flag, so a fake ignoring
// it would let that requirement be deleted. `readdir` returns `.` and `..`, one name per batch,
// with an empty final batch marked `done`. `std.readdirAll` ends on `done` and not on a short
// batch.
//
// `--prove-failure` does not invert. It installs one broken world — every `$PATH` entry is typed
// `DT_DIR`, which is what a `/usr/bin` whose dirents stopped carrying a type looks like — and
// demands that every clause named in `MUST_BREAK` go red. A clause that stays green under that
// world is a clause this probe cannot fail, so the proof exits non-zero. It exits 0 when the proof
// succeeded.
import { commandGroups, commandNames, helpText } from "../../src/bin/sh.mjs";
import * as std from "../../src/libos/std.mjs";
import { E, DT_DIR, DT_REG, O_DIRECTORY, O_ACCMODE, O_RDONLY } from "../../src/abi.mjs";

const PROVE = process.argv.includes("--prove-failure");

const results = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ name, ok, got: ok ? undefined : got, want: ok ? undefined : want });
};

/**
 * The clauses the broken world below must turn red. Each is about which names reach a reader from a
 * `$PATH` directory, which is what typing every entry as a directory destroys.
 *
 * Declared as three and corrected twice by the run, which is the measurement and not a guess
 * (docs/PRACTICES.md P3). Two of the three first declared cannot fail under this lever and were
 * removed rather than left as a passing declaration: the group labels come from `$PATH` and from
 * the builtin table, neither of which a dirent type can move, so "a second `$PATH` directory is its
 * own group" and "help prints every group's label" are about the labels and go on holding over a
 * `/usr/bin` that offers nothing. The two shadowing clauses were added after that, because `pwd` is
 * a program in this world too and a directory-typed listing takes it away.
 *
 * The builtin clauses are deliberately absent and their silence is the informative half: the
 * builtin table is not read through the filesystem at all, so a world that breaks the lister must
 * leave them standing. A control that moved them would mean the two halves of the answer were not
 * separate.
 *
 * The agreement clause is absent for a different reason and it is named where it is asserted: both
 * sides of it read one set of groups, so this lever shrinks both. Its own control is a reachable
 * input and runs on every pass — see the drifted-builtins clause.
  */
const MUST_BREAK = [
  "the programs group names what the directory carries",
  "which includes both a builtin and a program",
  "a command that is both a builtin and a program is listed under both",
  "and a shadowed name dropped from one group moves the count and not the set",
  "a program's name sits indented under its directory",
  "and the names are sorted where they are drawn",
];

const T_DIR = "dir";
const T_FILE = "file";

const BIN = "/usr/bin";
/** The session tree, which is what `defaultPath` builds the install prefix out of and what
 *  `isInstallPrefix` tests a directory against. */
const HOME = "/home/nchafy";
const LOCAL_BIN = `${HOME}/usr/bin`;
/** An absent install prefix — under the session tree, so `isInstallPrefix` holds for it. This is
 * the common case on every session where `pkg` has installed nothing, and the one absent directory
 * `help` says nothing about. */
const LOCAL_BIN_GONE = `${HOME}/usr/local/bin`;
/** An absent directory that is NOT under the session tree, so the suppression must not reach it. A
 * mistyped `export PATH`, and a `/usr/bin` that has gone, are both this. */
const GONE_BIN = "/opt/bin";
/** A `$PATH` entry that is there and refuses. A third fact, and it keeps its row wherever it is. */
const SHUT_BIN = "/srv/bin";

/**
 * `env.fs` over a path map, with `$PATH` directories shaped the way `src/kernel/providerfs.mjs`
 * mounts `/usr/bin`: executables at 0o555 and the two dot entries a real `readdir` returns.
 *
 * `allDirs` is the negative control's one lever. When it is set, every entry in every listing is
 * typed `DT_DIR`, whatever it is.
  */
class BinFs {
  constructor({ allDirs = false } = {}) {
    this.allDirs = allDirs;
    this.nodes = new Map();
    this.fds = new Map();
    this.nextFd = 3;
  }

  dir(path, entries) {
    this.nodes.set(path, { type: T_DIR, entries });
    return this;
  }

  file(path) {
    this.nodes.set(path, { type: T_FILE });
    return this;
  }

  /** A directory that is there and refuses. `errno` is what `open` answers for it. */
  shut(path, errno) {
    this.nodes.set(path, { type: T_DIR, entries: [], errno });
    return this;
  }

  open(path, flags) {
    const wantDir = (flags & O_DIRECTORY) !== 0;
    if ((flags & O_ACCMODE) !== O_RDONLY) return -E.EROFS;
    const node = this.nodes.get(path);
    if (node === undefined) return -E.ENOENT;
    if (node.errno) return -node.errno;
    // Constraint 82: the flag decides, and both halves of it are answered.
    if (wantDir && node.type !== T_DIR) return -E.ENOTDIR;
    if (!wantDir && node.type === T_DIR) return -E.EISDIR;
    const fd = this.nextFd;
    this.nextFd += 1;
    this.fds.set(fd, { node });
    return fd;
  }

  close(fd) {
    if (!this.fds.has(fd)) return -E.EBADF;
    this.fds.delete(fd);
    return 0;
  }

  /** One entry per batch, so `std.readdirAll`'s cookie loop is exercised rather than satisfied by a
   * single batch that happens to hold everything. */
  readdir(fd, cookie = 0) {
    const h = this.fds.get(fd);
    if (!h) return -E.EBADF;
    if (h.node.type !== T_DIR) return -E.ENOTDIR;
    const entries = h.node.entries;
    if (cookie >= entries.length) return { entries: [], cookie, done: true };
    const e = entries[cookie];
    return {
      entries: [{ name: e.name, ino: cookie + 1, type: this.allDirs ? DT_DIR : e.type }],
      cookie: cookie + 1,
      done: false,
    };
  }
}

/** The command names out of what `help` printed: the indented rows, sorted, with no labels and no
 * footer. It reads the drawn text rather than the groups, so a renderer that dropped a group is
 * visible to a clause comparing this against `commandNames`. */
function namesIn(text) {
  return text.split("\n").filter((l) => l.startsWith("  ")).map((l) => l.slice(2)).sort();
}

const reg = (name) => ({ name, type: DT_REG });
const sub = (name) => ({ name, type: DT_DIR });

/** The base's `/usr/bin` with four programs, a package prefix with one, and the two dot entries a
 * real `readdir` returns — plus a real subdirectory, the one entry a lister must refuse on
 * grounds other than its name.
 *
 * `pwd` is here because it is also a builtin, and that overlap is the real `/usr/bin`'s: the fake
 * carried no shadowed name at first and a clause comparing help's output to `commandNames` as
 * ARRAYS passed here and failed at a real prompt over a correct shell, 56 rows against 55 names
 * (`bench/m5-sh/program.mjs`). */
const freshFs = (opts) => new BinFs(opts)
  .dir(BIN, [sub("."), sub(".."), reg("ls"), reg("cat"), reg("whoami"), reg("pwd"), sub("holder")])
  .file(`${BIN}/ls`).file(`${BIN}/cat`).file(`${BIN}/whoami`).file(`${BIN}/pwd`)
  .dir(`${BIN}/holder`, [sub("."), sub("..")])
  .dir(LOCAL_BIN, [sub("."), sub(".."), reg("hello")])
  .file(`${LOCAL_BIN}/hello`)
  .shut(SHUT_BIN, E.EACCES);

/** A shell-shaped object carrying only what `commandGroups` reads: a `$PATH` and an `env`. */
function shellOn(path, opts = {}) {
  const fs = freshFs(opts);
  return { path, home: HOME, env: { fs, std, write: () => 0 } };
}

const BREAK = PROVE ? { allDirs: true } : {};
const shell = (path) => shellOn(path, BREAK);

/** The one shell every clause below is about: the default two-directory path, plus one gone.
 * `defaultPath` in `src/bin/sh.mjs` is where the first two come from. */
const PATH = `${LOCAL_BIN}:${LOCAL_BIN_GONE}:${BIN}:${GONE_BIN}:${SHUT_BIN}`;

// ---- the groups, and where each comes from ------------------------------------------------------
{
  const groups = commandGroups(shell(PATH));

  check("the builtin table is the first group, under its own label",
    [groups[0].label, groups[0].names.includes("help"), groups[0].names.includes("cd")],
    ["builtins", true, true]);

  // `help` is in the table it prints, which is what a reader checking the command they just typed
  // needs. A builtin absent from its own listing is the shape `jobs` would have had.
  check("and `help` and `complete` are both in it",
    [groups[0].names.includes("help"), groups[0].names.includes("complete")], [true, true]);

  check("a second `$PATH` directory is its own group, in the path's order",
    groups.slice(1).map((g) => g.label), [LOCAL_BIN, BIN, GONE_BIN, SHUT_BIN]);

  // The directory entry and the two dot entries are all refused, and the four programs are not.
  const bin = groups.find((g) => g.label === BIN);
  check("the programs group names what the directory carries",
    [...bin.names].sort(), ["cat", "ls", "pwd", "whoami"]);
  check("and a subdirectory of it is not a command",
    [bin.names.includes("holder"), bin.names.includes("."), bin.names.includes("..")],
    [false, false, false]);

  // A directory that is there and refuses keeps its name, with the errno where its names would be:
  // a reader whose command is missing because a directory refused is told which.
  const shut = groups.find((g) => g.label === SHUT_BIN);
  check("a `$PATH` directory that refuses carries its errno",
    [shut.names, shut.why], [[], "EACCES"]);

  // The install prefix is the one absent directory that is silent, which is `readSchemeSetting`'s
  // rule in `src/kernel/seed.mjs` narrowed to the one path it is true of: it is absent on every
  // session that has installed nothing, so a row for it would be a line on every `help` that means
  // only "pkg has not run".
  check("the install prefix, absent, is no row",
    groups.some((g) => g.label === LOCAL_BIN_GONE), false);

  // ...and any OTHER absent directory keeps its row. These two clauses are a pair and the pair is
  // the finding: suppressing ENOENT for every entry means a reader whose `/usr/bin` is gone, or who
  // mistyped an `export PATH`, gets the builtins and the footer with no row and no reason.
  const gone = groups.find((g) => g.label === GONE_BIN);
  check("and an absent directory that is NOT the install prefix carries its errno",
    [gone.names, gone.why], [[], "ENOENT"]);

  // One walk, one answer: what `help` PRINTS is what the Tab key offers. The comparison is against
  // the rendered text and not against the groups, because the groups are what both sides already
  // read — a clause comparing `commandNames` to `[...groups]` agrees whatever they are, which is
  // an assertion over a constant and is why it is absent from `MUST_BREAK`.
  //
  // The comparison is over SETS, because a command that is both a builtin and a program is drawn
  // under both labels. `pwd` is that command on the real tree and in this fake, and collapsing the
  // two rows would hide that a reader typing `pwd` runs the builtin and not the program.
  const union = commandNames(shell(PATH)).sort();
  const printed = namesIn(helpText(groups));
  check("and what help prints is what completion offers",
    [...new Set(printed)].sort(), union);
  check("which includes both a builtin and a program",
    [union.includes("help"), union.includes("ls"), union.includes("hello")],
    [true, true, true]);

  // The shadowed name is drawn twice, once per label, and is one name in the union.
  check("a command that is both a builtin and a program is listed under both",
    [printed.filter((n) => n === "pwd").length, union.filter((n) => n === "pwd").length], [2, 1]);

  // The world that comparison exists to refuse, asserted rather than installed: a shell keeping its
  // own copy of the builtin names with one of them stale. A reachable input is a stronger control
  // than one a flag has to install, and the `DT_DIR` lever cannot reach this — it shrinks the
  // groups both sides read, so both shrink together.
  const drifted = groups.map((g) => (g.label === "builtins"
    ? { ...g, names: g.names.filter((n) => n !== "help") } : g));
  check("and the comparison refuses a builtin list that has drifted",
    [namesIn(helpText(drifted)).includes("help"), union.includes("help")], [false, true]);

  // And it refuses one the set comparison could otherwise swallow: a name dropped from a group
  // where another group still carries it. `pwd` is shadowed, so losing the builtin row leaves the
  // set intact and only the count moves — which is why the clause above keeps both readings.
  const lostShadow = groups.map((g) => (g.label === "builtins"
    ? { ...g, names: g.names.filter((n) => n !== "pwd") } : g));
  check("and a shadowed name dropped from one group moves the count and not the set",
    [namesIn(helpText(lostShadow)).filter((n) => n === "pwd").length,
      [...new Set(namesIn(helpText(lostShadow)))].sort().join(",") === union.join(",")],
    [1, true]);
}

// ---- what a reader is shown ---------------------------------------------------------------------
{
  const groups = commandGroups(shell(PATH));
  const text = helpText(groups);
  const lines = text.split("\n").slice(0, -1);

  check("help prints every group's label and every name under it",
    lines.filter((l) => !l.startsWith("  ")),
    ["builtins", LOCAL_BIN, BIN, `${GONE_BIN}: ENOENT`, `${SHUT_BIN}: EACCES`,
      "man NAME for a program's page, man sh for a builtin."]);

  // Two spaces of indent under the label, so a name cannot be read as a label of its own.
  const under = (label) => {
    const at = lines.indexOf(label);
    const out = [];
    for (let i = at + 1; i < lines.length && lines[i].startsWith("  "); i += 1) {
      out.push(lines[i].slice(2));
    }
    return out;
  };
  check("a program's name sits indented under its directory",
    under(BIN), ["cat", "ls", "pwd", "whoami"]);

  // Sorted at the display, which is the only place that displays. The groups themselves are in the
  // order they were found, so a sort asserted here is a sort this function did.
  check("and the names are sorted where they are drawn",
    [under(BIN).join(","), [...groups.find((g) => g.label === BIN).names].join(",")].map(
      (s) => s === "cat,ls,pwd,whoami"),
    [true, false]);

  // The last line is where detail lives, and it is a command rather than a sentence about one.
  check("the last line names `man`", lines[lines.length - 1],
    "man NAME for a program's page, man sh for a builtin.");

  // A group with no names keeps its label, with the reason beside it. Omitting the row is what
  // makes a missing directory look like a missing command.
  check("a refused directory is a labelled row and not an omission",
    lines.includes(`${SHUT_BIN}: EACCES`), true);
}

// ---- the pure renderer, over groups nothing had to list -----------------------------------------
{
  // `helpText` is a total function over its argument, so the edges are reachable with no
  // filesystem.
  check("an empty group list is still the footer and nothing else",
    helpText([]), "man NAME for a program's page, man sh for a builtin.\n");
  check("a group with no names and no reason is its bare label",
    helpText([{ label: "builtins", names: [], why: "" }]),
    "builtins\nman NAME for a program's page, man sh for a builtin.\n");
  check("and the reason is drawn beside the label when there is one",
    helpText([{ label: "/opt/bin", names: [], why: "EACCES" }]),
    "/opt/bin: EACCES\nman NAME for a program's page, man sh for a builtin.\n");
}

// ---- the report ---------------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
for (const r of results) {
  const line = `${r.ok ? "ok  " : "BAD "}${r.name}`;
  console.log(r.ok ? line : `${line}\n     got  ${JSON.stringify(r.got)}`
    + `\n     want ${JSON.stringify(r.want)}`);
}
console.log(`\n${results.length - failed.length}/${results.length} expectations`
  + `${PROVE ? " (broken world: every $PATH entry is typed DT_DIR)" : ""}`);

if (PROVE) {
  const red = new Set(failed.map((r) => r.name));
  const survived = MUST_BREAK.filter((name) => !red.has(name));
  const extra = [...red].filter((name) => !MUST_BREAK.includes(name));
  console.log(`--prove-failure: ${MUST_BREAK.length} clause(s) had to go red, `
    + `${MUST_BREAK.length - survived.length} did`);
  for (const name of survived) console.log(`  SURVIVED (cannot fail): ${name}`);
  for (const name of extra) console.log(`  also red: ${name}`);
  // A proof that succeeded exits 0, which is `scripts/check.py --prove-failure`'s convention.
  process.exit(survived.length === 0 ? 0 : 1);
}
process.exit(failed.length === 0 ? 0 : 1);
