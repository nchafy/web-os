// `pkg`: install, list and remove packages. `dpkg`'s job, with `dpkg`'s format.
//
// The contract this program is written against is in src/bin/true.mjs.
//
//     pkg install FILE.deb     unpack it, set its modes, record it
//     pkg list                 what is installed
//     pkg files NAME           what a package put on disk
//     pkg remove NAME          take its files away and forget it
//
// WHY THE ROOT IS NOT `/`, WHICH IS THE ONE PLACE THIS PARTS FROM `dpkg`.
// `/usr` is a provider-backed READ-ONLY mount built at boot from a frozen manifest, and there is no
// `SYS_mount` — a write there answers EROFS and no process can change it. The writable tree is the
// one D40 seeds for the session, so that is the install root, and `dpkg --root=DIR` is the
// precedent rather than an excuse: installing somewhere other than `/` is a thing dpkg does.
//
// SO `<root>/usr` IS THIS SYSTEM'S `/usr/local`. The session tree's own `bin`, `lib`, `include` and
// `share` are the SEED's copy of the base — the distribution's files — and a package's land beside
// them under `usr/`, never mixed in. That is the same separation `/usr/local` exists for, and it is
// why `pkg remove` can be sure every path it unlinks is one a package put there.
//
// THE MODE IS THE PACKAGE'S AND NEVER THIS PROGRAM'S GUESS. `bench/m24-pkg/probe.mjs` measured that
// the filesystem needs an execute bit even for root — a 0o600 file is refused exec for uid 0 — so a
// program's mode is load-bearing, not advisory. Every payload file is chmod'ed to what the archive
// declared, including on a re-install, because `open`'s mode argument applies only on CREATE.

import { O_WRONLY, O_CREAT, O_TRUNC, EEXIST, ENOENT } from "/src/abi.mjs";

/* THE CODEC ARRIVES ON `env.deb` AND IS NOT IMPORTED. A program may import nothing but
 * `/src/abi.mjs` — the contract in `src/bin/true.mjs` — because any other specifier is a network
 * fetch per spawned process and does not resolve inside the locked-down realm at all. Importing
 * `/src/libos/deb.mjs` here made every `pkg` command answer ENOEXEC, with nothing else to say
 * which import had failed. `src/libos/process.mjs` hands it over frozen, as it does `std`. */

const NAME = "pkg";

/** Where the installed-package database lives, under the root. `dpkg` keeps its own at
 *  `/var/lib/dpkg/status` and this is the same file in the same format: RFC822 stanzas separated by
 *  a blank line. One reader for it and for a package's own control file, because they ARE one
 *  format (`src/libos/deb.mjs`). */
const STATUS_REL = "var/lib/pkg/status";

/** The fields `pkg` records for an installed package. `Files` is this database's own addition and
 *  is what makes `remove` possible: `dpkg` keeps the list in a separate `.list` file per package,
 *  and one stanza per package is the smaller thing that answers the same question. */
const STATUS_FIELDS = ["Package", "Version", "Architecture", "Maintainer", "Description", "Files"];

/** A path's parent, or "" at the top. Used to make the ancestors an unpack needs. */
const parentOf = (p) => {
  const cut = p.lastIndexOf("/");
  return cut <= 0 ? "" : p.slice(0, cut);
};

/** Make a directory and every ancestor it needs. EEXIST is not an error — that is what `-p` means
 *  (`src/bin/mkdir.mjs` holds the same rule for the program a reader runs). */
function mkdirp(env, dir) {
  const parts = dir.split("/").filter(Boolean);
  let at = "";
  for (const part of parts) {
    at += `/${part}`;
    const r = env.fs.mkdir(at, 0o755);
    if (r < 0 && r !== -EEXIST) return r;
  }
  return 0;
}

/** Read a whole file, or a negative errno. `std.readFileBytes` opens and closes the fd itself — a
 *  wrapper here that opened one first would leak a description per call for no gain. */
const slurp = (env, path) => env.std.readFileBytes(env, path);

/** Write bytes, creating parents, then set the mode the package declared. */
function install1(env, path, bytes, mode) {
  const parent = parentOf(path);
  if (parent) {
    const made = mkdirp(env, parent);
    if (made < 0) return made;
  }
  const fd = env.fs.open(path, O_WRONLY | O_CREAT | O_TRUNC, mode);
  if (fd < 0) return fd;
  const wrote = env.fs.write(fd, bytes);
  env.fs.close(fd);
  if (wrote < 0) return wrote;
  /* THE CHMOD IS NOT REDUNDANT WITH `open`'s MODE. `open` applies a mode only when it CREATES, so
   * a re-install over an existing file would keep the old file's bits and a package that had gained
   * an execute bit would install un-runnable. */
  const chmod = env.fs.chmod(path, mode);
  if (chmod < 0) return chmod;
  return 0;
}

/** The database, as stanzas. An absent file is an empty database and not an error: nothing has been
 *  installed yet. */
function readStatus(env, root) {
  const path = `${root}/${STATUS_REL}`;
  const bytes = slurp(env, path);
  if (typeof bytes === "number") {
    if (bytes === -ENOENT) return { stanzas: [], path };
    return { errno: bytes, path };
  }
  try {
    return { stanzas: env.deb.parseStanzas(new TextDecoder().decode(bytes)), path };
  } catch (e) {
    // A CORRUPT DATABASE IS NAMED AND NEVER REBUILT. Silently starting a fresh one would forget
    // every installed package's file list, which is exactly what `remove` needs — constraint 28's
    // rule (a bad superblock mounts read-only and reports) at a smaller scale.
    return { errno: 0, path, why: `${path}: ${e instanceof env.deb.DebError ? e.code : e.message}` };
  }
}

function writeStatus(env, root, stanzas) {
  const path = `${root}/${STATUS_REL}`;
  const text = `${stanzas.map((s) => env.deb.formatControl(s)).join("\n")}`;
  return install1(env, path, new TextEncoder().encode(text), 0o644);
}

/** The stanza order a reader expects, `Package` first, with unknown fields kept after the known
 *  ones rather than dropped: a database that silently forgot a field would lose information a
 *  later version of this program put there. */
function orderedStanza(fields) {
  const out = {};
  for (const k of STATUS_FIELDS) if (fields[k] !== undefined) out[k] = fields[k];
  for (const k of Object.keys(fields)) if (out[k] === undefined) out[k] = fields[k];
  return out;
}

function doInstall(env, root, file) {
  const std = env.std;
  const bytes = slurp(env, file);
  if (typeof bytes === "number") return std.complainErrno(env, NAME, file, bytes);

  let deb;
  try {
    deb = env.deb.readDeb(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  } catch (e) {
    // THE FORMAT'S OWN CODE, not a generic "bad package": `src/libos/deb.mjs` refuses with a
    // distinct code per reason so a reader is told which part is wrong.
    const why = e instanceof env.deb.DebError ? `${e.code}: ${e.message}` : String(e.message || e);
    return std.complain(env, NAME, file, `not a usable package (${why})`);
  }

  const db = readStatus(env, root);
  if (db.why) return std.complain(env, NAME, null, db.why);
  if (db.errno) return std.complainErrno(env, NAME, db.path, db.errno);

  const name = deb.control.Package;
  const installed = [];
  for (const f of deb.files) {
    const target = `${root}/${f.name}`;
    const r = install1(env, target, f.bytes, f.mode);
    if (r < 0) {
      /* A HALF-INSTALL IS REPORTED WITH WHAT IT MANAGED, and the files already written are LEFT.
       * Rolling back would mean deleting paths that a previously installed version of the same
       * package may own, and this program cannot tell those apart from the ones it just made —
       * `dpkg` has the same failure mode and calls the result half-installed. The reader is told
       * which path refused and what it had done, which is what makes the state recoverable. */
      std.complainErrno(env, NAME, target, r);
      return std.complain(env, NAME, name,
        `half-installed: ${installed.length} of ${deb.files.length} file(s) written`);
    }
    installed.push(f.name);
  }

  const stanza = orderedStanza({
    ...deb.control,
    // ONE PATH PER CONTINUATION LINE, which is RFC822's own way of carrying a list and is what
    // `parseControl` reads back. A comma-separated line would need a second splitter.
    Files: installed.join("\n"),
  });
  const rest = db.stanzas.filter((s) => s.Package !== name);
  const wrote = writeStatus(env, root, [...rest, stanza]);
  if (wrote < 0) return std.complainErrno(env, NAME, db.path, wrote);

  const was = db.stanzas.find((s) => s.Package === name);
  std.say(env, `${was ? "upgraded" : "installed"} ${name} ${deb.control.Version} `
    + `(${installed.length} file(s)) under ${root}\n`);
  return 0;
}

function doList(env, root) {
  const db = readStatus(env, root);
  if (db.why) return env.std.complain(env, NAME, null, db.why);
  if (db.errno) return env.std.complainErrno(env, NAME, db.path, db.errno);
  for (const s of db.stanzas) {
    const files = s.Files ? String(s.Files).split("\n").filter(Boolean).length : 0;
    env.std.say(env, `${s.Package} ${s.Version} ${s.Architecture || "?"} ${files} file(s)\n`);
  }
  return 0;
}

function doFiles(env, root, name) {
  const db = readStatus(env, root);
  if (db.why) return env.std.complain(env, NAME, null, db.why);
  const s = db.stanzas.find((x) => x.Package === name);
  if (!s) return env.std.complain(env, NAME, name, "is not installed");
  for (const f of String(s.Files || "").split("\n").filter(Boolean)) {
    env.std.say(env, `${root}/${f}\n`);
  }
  return 0;
}

function doRemove(env, root, name) {
  const std = env.std;
  const db = readStatus(env, root);
  if (db.why) return std.complain(env, NAME, null, db.why);
  const s = db.stanzas.find((x) => x.Package === name);
  if (!s) return std.complain(env, NAME, name, "is not installed");

  let gone = 0;
  const kept = [];
  for (const rel of String(s.Files || "").split("\n").filter(Boolean)) {
    const r = env.fs.unlink(`${root}/${rel}`);
    /* A FILE A READER ALREADY DELETED IS NOT AN ERROR, and anything else is KEPT IN THE RECORD.
     * A remove that forgot a path it could not unlink would leave a file nothing owns and nothing
     * can find again — so the stanza survives with the paths that refused, and the reader is told. */
    if (r === -ENOENT) { gone += 1; continue; }
    if (r < 0) { std.complainErrno(env, NAME, `${root}/${rel}`, r); kept.push(rel); continue; }
    gone += 1;
  }
  // THE DIRECTORIES ARE LEFT. A package's parent may be shared with another's, and this program
  // keeps no reference count — removing an empty `usr/bin` would take the next package's with it.
  const rest = db.stanzas.filter((x) => x.Package !== name);
  const stanzas = kept.length ? [...rest, orderedStanza({ ...s, Files: kept.join("\n") })] : rest;
  const wrote = writeStatus(env, root, stanzas);
  if (wrote < 0) return std.complainErrno(env, NAME, db.path, wrote);
  std.say(env, kept.length
    ? `removed ${gone} file(s) of ${name}; ${kept.length} could not be removed and are still recorded\n`
    : `removed ${name} (${gone} file(s))\n`);
  return kept.length ? 1 : 0;
}

export function run(env) {
  const std = env.std;
  const { flags, operands, bad, why } = std.getopt((env.argv || []).slice(1), "r:");
  if (bad) {
    const message = why === "missing-argument"
      ? `option ${bad} needs a directory`
      : `unknown option ${bad}`;
    return { exit: std.complain(env, NAME, null, message, std.EXIT_USAGE) };
  }

  /* THE DEFAULT ROOT IS ASKED FOR AND NEVER SPELLED. `std.sessionDir` is the one function that
   * decides where a session's writable tree is and says why when there is none — a second copy of
   * `/Users/Default` here would disagree with every other program on a volume whose seed did not
   * run. `-r` is `dpkg --root`. */
  const session = std.sessionDir(env);
  const root = flags.r !== undefined ? String(flags.r).replace(/\/+$/, "") : session.dir;
  if (flags.r === undefined && !session.home) {
    // A READ-ONLY ROOT IS REFUSED BEFORE ANYTHING IS READ, because every write below would answer
    // EROFS one file at a time and leave a half-install behind.
    return {
      exit: std.complain(env, NAME, root,
        `is not a writable session tree (${session.why}); pass -r DIR`),
      program: NAME,
    };
  }

  const verb = operands[0];
  if (verb === undefined) {
    return {
      exit: std.complain(env, NAME, null,
        "needs a verb: install FILE, list, files NAME, remove NAME", std.EXIT_USAGE),
      program: NAME,
    };
  }

  const account = { program: NAME, root, verb };
  if (verb === "install") {
    if (!operands[1]) {
      return { exit: std.complain(env, NAME, "install", "needs a .deb file", std.EXIT_USAGE),
        ...account };
    }
    return { exit: doInstall(env, root, operands[1]), ...account, file: operands[1] };
  }
  if (verb === "list") return { exit: doList(env, root), ...account };
  if (verb === "files") {
    if (!operands[1]) {
      return { exit: std.complain(env, NAME, "files", "needs a package name", std.EXIT_USAGE),
        ...account };
    }
    return { exit: doFiles(env, root, operands[1]), ...account, pkg: operands[1] };
  }
  if (verb === "remove") {
    if (!operands[1]) {
      return { exit: std.complain(env, NAME, "remove", "needs a package name", std.EXIT_USAGE),
        ...account };
    }
    return { exit: doRemove(env, root, operands[1]), ...account, pkg: operands[1] };
  }
  // REFUSED BY NAME AND NEVER DEFAULTED: a misspelled verb that silently listed would be a reader
  // told nothing happened when nothing did.
  return {
    exit: std.complain(env, NAME, verb, "is not a pkg verb", std.EXIT_USAGE),
    ...account,
  };
}
