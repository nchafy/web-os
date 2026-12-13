// `ln`: give an existing inode a second name, or make a symlink.
//
// It exists because nothing could make a hard link. `SYS_link` has been in the ABI since M2 and
// `src/libos/syscall.mjs`'s `linkAt` has always been reachable — `env.fs.link` under its POSIX name
// — but no program called either, measured: `grep -rn "\.link(" src/bin` answered nothing. So every
// inode in a session tree had exactly one name, and "a name and an inode are separate" was a
// property of the code that a reader could not produce. `src/bin/debugfs.mjs`' NAMES view is a
// table of inodes and the names that reach them; this is what puts a second name in it.
//
// The default is a hard link, as POSIX's `ln` has it: "create a hard link to TARGET", with `-s` for
// a symbolic one (<https://man7.org/linux/man-pages/man1/ln.1.html>). The two are different objects
// here and the difference is the lesson — a hard link is a directory entry pointing at an inode
// that already has one, and a symlink is a new inode whose content is a path.
//
// The contract this program is written against is in src/bin/true.mjs.

import { S_IFMT, S_IFDIR, EEXIST, EPERM, EXDEV } from "/src/abi.mjs";

const NAME = "ln";

/** The last component of a path, which is the name a link takes when its destination is a
 *  directory. `src/bin/mv.mjs` does the same for the same reason. */
function baseName(path) {
  const parts = path.split("/").filter((p) => p.length > 0);
  return parts.length ? parts[parts.length - 1] : path;
}

function joinPath(dir, name) {
  return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
}

export function run(env) {
  const std = env.std;
  const { flags, operands, bad, why } = std.getopt((env.argv || []).slice(1), "s");
  if (bad) {
    return {
      exit: std.complain(env, NAME, null,
        `${why === "missing-argument" ? "option needs an argument" : "unknown option"} ${bad}`,
        std.EXIT_USAGE),
    };
  }
  if (operands.length !== 2) {
    return {
      exit: std.complain(env, NAME, null, "needs a target and a link name", std.EXIT_USAGE),
    };
  }
  const [target, named] = operands;

  /* A link named after a directory goes inside it, which is `ln`'s own rule and `mv`'s. `stat` and
   * not `lstat`: a symlink to a directory is a directory for this purpose, as it is for `cd`. */
  const st = env.fs.stat(named);
  const intoDir = typeof st !== "number" && (st.mode & S_IFMT) === S_IFDIR;
  const link = intoDir ? joinPath(named, baseName(target)) : named;

  if (flags.s) {
    /* A symlink's TARGET is not resolved and is not checked. `ln -s` stores the string, so a link
     * to a path that does not exist yet is legal and is how an install order is expressed. The
     * refusal belongs to whoever follows it. */
    const r = env.fs.symlink(target, link);
    if (r < 0) return { exit: std.complainErrno(env, NAME, link, r), errno: -r, link };
    return { exit: 0, link, target, kind: "symlink" };
  }

  // `env.fs.link` and not `linkAt`: `src/libos/process.mjs` binds the stub under its POSIX name.
  const r = env.fs.link(target, link);
  if (r === 0) return { exit: 0, link, target, kind: "hard" };
  /* Three refusals get a sentence instead of a bare errno, because each one is a reader meeting a
   * rule rather than a mistake, and the errno alone does not say which rule.
   *
   * The numbers are WASI preview1'S and not Linux's — `EEXIST` is 20 here and `ENOTDIR` 54 — so
   * every comparison goes through the ABI's own constant. A clause written against a remembered
   * Linux number fails over a correct refusal (constraint 306). */
  if (r === -EPERM) {
    return {
      exit: std.complain(env, NAME, target,
        "is a directory, and a directory may not have a second name: the tree would stop being a "
        + "tree. Use -s for a symlink"),
      errno: EPERM,
    };
  }
  if (r === -EEXIST) {
    /* not clobbered, and there is no `-f`. `src/fs/vfs.mjs`'s `link` refuses an occupied name and
     * this reports that refusal; POSIX's `-f` would unlink the occupant first, which is a delete a
     * reader did not ask for and which this system has a Bin for (constraint 311's shape). */
    return {
      exit: std.complain(env, NAME, link, "already exists, and this `ln` does not remove it"),
      errno: EEXIST,
    };
  }
  if (r === -EXDEV) {
    return {
      exit: std.complain(env, NAME, `${target} -> ${link}`,
        "crosses a mount boundary. A hard link is a directory entry pointing at an inode, and an "
        + "inode number means nothing on another filesystem. Use -s for a symlink"),
      errno: EXDEV,
    };
  }
  return { exit: std.complainErrno(env, NAME, link, r), errno: -r };
}
