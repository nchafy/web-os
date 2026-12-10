// `oldhome`: what is still at the name the session's tree used to have, and the one command that
// moves it into the tree a reader has now.
//
// WHY THERE IS A PROGRAM FOR THIS AT ALL. `/Users/Default` was `SEED_DEST` until M26. The seed runs
// ONCE per volume and constraint 28 forbids installing over a tree a reader has edited, so an
// existing volume was never migrated: it still holds that directory, and the kernel now REPORTS it
// at every writable boot (`legacyTree` in src/kernel/seed.mjs, said by `www/shell.mjs`). Reporting
// is where a boot stops. The move is deliberate, it is the owner's, and it is this.
//
// `mv /Users/Default/* ~/` IS THE ADVICE THIS REPLACES, AND IT IS UNSAFE. Measured at a real prompt
// on 2026-12-10: with `mine` in `~/note.txt`, `mv /Users/Default/note.txt ~/` left `cat ~/note.txt`
// reading `old-note`. `vfs.rename` has no `RENAME_NOREPLACE` and over a plain file refuses NOTHING —
// it deletes the standing entry and frees its inode in one journal record (constraint 311) — so the
// reader's current file is destroyed silently, with no errno and nothing on screen. Every
// destination here is therefore PRE-CHECKED in userland and refused by name, which is
// `src/bin/files.mjs`'s restore rule at a second door.
//
// AND IT WOULD MOVE ALMOST NOTHING ANYWAY. The old tree is a copy of the read-only base (D40), so
// its top level is the base's own `bin include lib share skel` plus `Desktop` — every one of which
// the current tree has too. A top-level-only move refuses all of them and leaves the files a reader
// actually made, which are INSIDE them. So the walk is recursive: a directory whose destination is
// absent moves whole in ONE rename, a directory that exists on both sides is MERGED by descending
// into it, and only a FILE whose destination is occupied is refused.
//
// THE PLAN IS BUILT BEFORE ANYTHING MOVES, which is what makes the report and the merge the same
// decision rather than two descriptions of it: `plan()` reads and classifies, `apply()` renames.
// `oldhome` prints the plan and writes nothing; `oldhome --merge` prints it and carries it out.
//
// The contract this program is written against is in src/bin/true.mjs.

import { ENOENT, EEXIST, ENOTDIR, EPERM, S_IFMT, S_IFDIR } from "/src/abi.mjs";

const NAME = "oldhome";

/**
 * HOW DEEP THE WALK MAY GO. `src/bin/rm.mjs`'s number and its reason: not a performance limit but a
 * loop guard, because a `readdir` that answered with `.` would otherwise recurse until the stack
 * went. A real tree here is a handful deep, so exceeding it is a defect report rather than a knob.
 */
const MAX_DEPTH = 64;

/** `move`: one rename does it. `merge`: both sides have the directory, so descend. `refuse`: the
 *  destination is occupied, and the entry is left exactly where it is. */
const MOVE = "move";
const MERGE = "merge";
const REFUSE = "refuse";

function join(dir, name) {
  return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
}

/** The directory `path` is in, or `""` when that would be the root. `""` so a caller cannot be
 *  handed `/` to remove: the parent of `/Users/Default` is `/Users` and the parent of `/Users` is
 *  the root, which is a mount point and is nobody's to rmdir. */
function parentOf(path) {
  const cut = path.lastIndexOf("/");
  return cut > 0 ? path.slice(0, cut) : "";
}

function isDirStat(st) {
  return (st.mode & S_IFMT) === S_IFDIR;
}

/**
 * WHAT WOULD HAPPEN TO EVERY ENTRY UNDER `from`, AND NOTHING ELSE. Reads only: `lstat` and
 * `readdir`, no rename, no unlink.
 *
 * `rows` is appended in walk order, parents before children, which is the order `apply` needs — a
 * directory that merges is descended into, and its children's renames are only legal once its
 * destination is known to exist (it already does, which is what MERGE means).
 *
 * A DIRECTORY WHOSE DESTINATION IS ABSENT IS ONE ROW AND IS NOT WALKED. `rename` moves the name and
 * the subtree under it in one journal record (constraint 26), so descending would turn an O(1) move
 * into one op per file for no gain — and would leave the moved parent to be removed afterwards.
 */
function plan(env, from, to, depth, out) {
  if (depth > MAX_DEPTH) {
    out.tooDeep.push(from);
    return -EPERM;
  }
  const rows = env.std.listDir(env, from);
  if (typeof rows === "number") return rows;
  // SORTED, because `readdir` is in insertion order and a reader comparing a report with the merge
  // that follows it should not have to match two orders.
  const names = rows.map((r) => r.name).filter((n) => n !== "." && n !== "..").sort();
  for (const name of names) {
    const src = join(from, name);
    const dst = join(to, name);
    const st = env.fs.lstat(src);
    if (typeof st === "number") {
      out.rows.push({ verb: REFUSE, from: src, to: dst, errno: st,
        why: `${src} could not be read` });
      continue;
    }
    const dstStat = env.fs.lstat(dst);
    const free = typeof dstStat === "number" && dstStat === -ENOENT;
    if (typeof dstStat === "number" && !free) {
      // NOT ENOENT AND NOT A STAT: the destination cannot even be ASKED about — a component above it
      // is a file, say. Refused with the filesystem's own errno rather than with EEXIST, which would
      // claim something that is not true.
      out.rows.push({ verb: REFUSE, from: src, to: dst, errno: dstStat,
        why: `${dst} could not be read` });
      continue;
    }
    if (free) {
      out.rows.push({ verb: MOVE, from: src, to: dst, errno: 0, why: "" });
      if (isDirStat(st)) out.dirsWhole += 1; else out.files += 1;
      continue;
    }
    // BOTH SIDES HAVE THE NAME. Two directories MERGE; anything else is a collision, and that
    // includes a directory onto a file and a file onto a directory — ENOTDIR and EEXIST are
    // different reasons and a reader needs the right one.
    if (isDirStat(st) && isDirStat(dstStat)) {
      out.rows.push({ verb: MERGE, from: src, to: dst, errno: 0, why: "" });
      const r = plan(env, src, dst, depth + 1, out);
      if (r < 0) return r;
      continue;
    }
    out.rows.push({
      verb: REFUSE,
      from: src,
      to: dst,
      errno: isDirStat(st) ? -ENOTDIR : -EEXIST,
      why: isDirStat(st)
        ? `${dst} is not a directory, so the directory ${src} cannot be merged into it`
        : `${dst} is already there`,
    });
  }
  return 0;
}

/**
 * THE PLAN, CARRIED OUT. Every `MOVE` is attempted; a refusal is reported and the loop CONTINUES,
 * because one collision stranding the rest is the whole reason a reader would not run this twice.
 *
 * THE PRE-CHECK IS REPEATED HERE AND THAT IS NOT A SECOND COPY OF THE DECISION. `plan`'s reading is
 * what a reader is SHOWN; this one is what the write is GATED on, immediately before the one call
 * that would clobber. The window `rename` leaves open is one syscall wide and cannot be closed from
 * userland — there is no `RENAME_NOREPLACE` here (constraint 311) — but a plan built seconds ago and
 * trusted at the rename is a window as wide as the report a reader was reading.
 *
 * `failed` rows carry the errno the filesystem answered. A rename that refused for a reason the plan
 * did not predict is a fact, not a thing to swallow.
 */
function apply(env, rows, account) {
  for (const row of rows) {
    if (row.verb !== MOVE) continue;
    const now = env.fs.lstat(row.to);
    if (!(typeof now === "number" && now === -ENOENT)) {
      account.failed.push({
        ...row,
        errno: typeof now === "number" ? now : -EEXIST,
        why: `${row.to} appeared after the plan was read`,
      });
      continue;
    }
    const r = env.fs.rename(row.from, row.to);
    if (r === 0) {
      account.moved.push(row);
      continue;
    }
    account.failed.push({ ...row, errno: r });
  }
  return account;
}

/**
 * EVERY DIRECTORY THE MERGE EMPTIED, REMOVED — AND ONLY WHILE IT IS GENUINELY EMPTY.
 *
 * `rmdir` IS THE GUARD AND THERE IS NO SECOND ONE. It answers ENOTEMPTY over a directory that still
 * holds anything (`src/fs/vfs.mjs`), so a userland emptiness test would be a redundant check over a
 * filesystem that already refuses — which is precisely the opposite of the `rename` pre-check above,
 * where the filesystem refuses NOTHING (constraint 311). A recursive delete here would destroy the
 * files this run just refused to overwrite, which is the one outcome worse than leaving a husk.
 *
 * DEEPEST FIRST, because a parent cannot go while it has children. `MERGE` rows are in parent-first
 * walk order, so the list is reversed.
 */
function cleanUp(env, rows, legacy, account) {
  const dirs = rows.filter((r) => r.verb === MERGE).map((r) => r.from).reverse();
  const parent = parentOf(legacy);
  for (const dir of [...dirs, legacy, ...(parent ? [parent] : [])]) {
    const r = env.fs.rmdir(dir);
    if (r === 0) {
      account.removed.push(dir);
      continue;
    }
    // ENOENT is not a refusal: a directory that moved WHOLE is already gone from under the old
    // name, and so is everything under it.
    if (r === -ENOENT) continue;
    account.kept.push({ dir, errno: r });
  }
  return account;
}

export function run(env) {
  const std = env.std;
  const args = (env.argv || []).slice(1).map(String);
  let merge = false;
  const rest = [];
  for (const arg of args) {
    if (arg === "--merge") { merge = true; continue; }
    rest.push(arg);
  }
  if (rest.length) {
    return {
      exit: std.complain(env, NAME, null,
                         `takes no operands and only --merge (got ${rest.join(" ")})`,
                         std.EXIT_USAGE),
    };
  }

  const legacy = std.LEGACY_HOME_DIR;
  const session = std.sessionDir(env);
  const account = {
    legacy, dest: session.dir, merged: merge, rows: [], moved: [], failed: [],
    removed: [], kept: [], files: 0, dirsWhole: 0, tooDeep: [],
  };
  /** THE RESULT CARRIES THE PLAN'S SIZE AND NOT THE PLAN. A process's result crosses `postMessage`
   *  to the kernel and on to the page, and a merged tree can be any number of rows — `rows` is the
   *  walk's working list, so the count is what a reader of the result can use and the lines on
   *  stdout are where the rows themselves belong. */
  const result = (extra) => ({ ...account, ...extra, rows: account.rows.length });

  const st = env.fs.lstat(legacy);
  if (typeof st === "number") {
    // THE ANSWER A FRESH VOLUME GIVES, and it is a success: the question was asked and there is
    // nothing there. Named with its errno, so "there is no such tree" and "it could not be read"
    // are not the same sentence.
    std.say(env, st === -ENOENT
      ? `${NAME}: ${legacy}: there is no older session tree on this volume\n`
      : `${NAME}: ${legacy}: ${std.errnoName(st)}\n`);
    return result({ exit: 0, present: false, errno: st });
  }
  account.present = true;
  if (!isDirStat(st)) {
    return result({
      exit: std.complain(env, NAME, legacy,
                         "is not a directory, so there is nothing here to merge"),
    });
  }
  // NOTHING MOVES INTO THE READ-ONLY BASE. `sessionDir` falls back to `/usr/share` when the home is
  // absent (D40), and a merge into it would answer EROFS per file — or, worse, succeed into a tree
  // that is not a reader's. The refusal names the path it fell back to.
  if (!session.home) {
    return result({
      exit: std.complain(env, NAME, session.dir,
                         `is the read-only base and not a session tree (${session.why}), so there `
                         + "is nowhere to move anything"),
    });
  }

  const walked = plan(env, legacy, session.dir, 0, account);
  if (walked < 0) {
    return result({ exit: std.complainErrno(env, NAME, legacy, walked) });
  }
  if (account.tooDeep.length) {
    return result({
      exit: std.complain(env, NAME, account.tooDeep[0],
                         `is deeper than ${MAX_DEPTH}, so nothing was done`),
    });
  }

  const movable = account.rows.filter((r) => r.verb === MOVE);
  const refused = account.rows.filter((r) => r.verb === REFUSE);
  std.say(env, `${NAME}: ${legacy} -> ${session.dir}\n`);

  if (!merge) {
    for (const row of account.rows) {
      if (row.verb === MERGE) {
        std.say(env, `  merge  ${row.from} (both sides have it)\n`);
      } else if (row.verb === MOVE) {
        std.say(env, `  move   ${row.from} -> ${row.to}\n`);
      } else {
        std.say(env, `  refuse ${row.to}: ${std.errnoName(row.errno)} — ${row.why}; `
          + `${row.from} would be left alone\n`);
      }
    }
    std.say(env, `${NAME}: nothing has been moved. ${movable.length} would move, `
      + `${refused.length} would be refused. Run \`${NAME} --merge\` to do it\n`);
    return result({ exit: 0 });
  }

  apply(env, account.rows, account);
  for (const row of account.moved) std.say(env, `  moved  ${row.from} -> ${row.to}\n`);
  let status = 0;
  for (const row of refused) {
    status = std.complain(env, NAME, row.to,
                          `${std.errnoName(row.errno)} — ${row.why}; ${row.from} was left alone`);
  }
  for (const row of account.failed) {
    status = std.complain(env, NAME, `${row.from} -> ${row.to}`,
                          `${std.errnoName(row.errno)}${row.why ? ` — ${row.why}` : ""}`);
  }
  cleanUp(env, account.rows, legacy, account);
  std.say(env, `${NAME}: moved ${account.moved.length}, refused ${refused.length}, `
    + `failed ${account.failed.length}\n`);
  if (account.removed.includes(legacy)) {
    const also = account.removed.length - 1;
    std.say(env, `${NAME}: ${legacy} was empty and has been removed`
      + `${also > 0 ? `, and ${also} more empty director${also === 1 ? "y" : "ies"} with it` : ""}\n`);
  } else {
    // THE HUSK IS REPORTED AND KEPT. It still holds what was refused, and a reader who moves those
    // by hand can run this again — which is what makes the kept list worth printing.
    const kept = account.kept.find((k) => k.dir === legacy);
    const reason = kept ? std.errnoName(kept.errno) : "it is still there";
    std.say(env, `${NAME}: ${legacy} was kept (${reason}) — what was refused is still in it\n`);
  }
  return result({ exit: status });
}
