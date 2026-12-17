// `whoami`: print the account name of this process's own credential.
//
// It reads `/proc/<pid>/status`, because there is no `getuid`. `src/kernel/procfs.mjs`'s
// `PID_FILES.status` publishes `uid:` from `slot.uid`, which is the field every path call is
// authorised against (constraint 29), and `src/bin/ps.mjs` reads the same file. One publisher,
// three readers. `src/bin/pwd.mjs` is the same shape for the same reason: a fact the kernel already
// publishes does not earn a syscall of its own.
//
// What it reports is the credential, and the name for it is `USER_BY_UID`'s in
// `src/libos/std.mjs` — not the home directory's leaf, even though the two agree. The distinction
// is not pedantry: the table is what makes a uid nothing claims refusable, and a program reading
// `std.HOME_DIR` instead would answer for a path rather than for an identity.
//
// The account is uid 0, which the name does not say. `VFS.#may` in `src/fs/vfs.mjs` lets uid 0
// ignore the read and write mode bits, so this account is the superuser; `src/doc/whoami.txt`
// states that where a reader meets it.
//
// The contract this program is written against is in src/bin/true.mjs.

const NAME = "whoami";

/** The key `/proc/<pid>/status` writes the credential's id under. */
const UID_KEY = "uid:";

/**
 * The `uid:` field of a `/proc/<pid>/status` text, as the string the file carries, or `null`.
 *
 * The key is matched whole and never as a substring. The file is `key:\tvalue` per line
 * (`PID_FILES.status`), so the tab is the field boundary and the text before it is the whole key:
 * an `indexOf("uid:")` would also match a future `euid:` or `ruid:` row and silently report a
 * different credential. Exported pure so `bench/whoami/probe.mjs` can score it over the real file's
 * shape with no process (docs/PROGRAMS.md §11).
 *
 * It answers the string and not a number, because `std.wholeNumber` is this tree's one numeric
 * parser and a second `Number()` here would be a second opinion about what `uid:\t-1` means.
  */
export function uidFieldOf(text) {
  for (const line of String(text).split("\n")) {
    const cut = line.indexOf("\t");
    if (cut < 0) continue;
    if (line.slice(0, cut) !== UID_KEY) continue;
    return line.slice(cut + 1).trim();
  }
  return null;
}

export function run(env) {
  const std = env.std;
  const { operands, bad } = std.getopt((env.argv || []).slice(1), "");
  if (bad) {
    return { exit: std.complain(env, NAME, null, `unknown option ${bad}`, std.EXIT_USAGE) };
  }
  // An operand is refused and not discarded, which is `ps`' rule here and coreutils' own: `whoami`
  // answers `extra operand` and exits non-zero. `whoami nchafy` printing `root` and exiting 0 would
  // read as an answer about the name that was typed. `df` and `pwd` discard what they cannot use;
  // this program will not, because its subject is a credential a reader may be asking to confirm.
  if (operands.length) {
    return {
      exit: std.complain(env, NAME, operands[0], "whoami takes no operands", std.EXIT_USAGE),
    };
  }
  const path = `/proc/${env.pid}/status`;
  const text = std.readFileText(env, path);
  if (typeof text === "number") {
    return { exit: std.complainErrno(env, NAME, path, text), errno: -text };
  }
  // A status file with no readable `uid:` row is reported, not guessed at. The read succeeded, so
  // there is no errno to name; the path and the absent field are the only honest answer, and a
  // fallback to uid 0 would print `root` on a kernel that had stopped publishing the field.
  const field = uidFieldOf(text);
  const uid = field === null ? null : std.wholeNumber(field);
  if (uid === null) {
    return { exit: std.complain(env, NAME, path, `no readable \`${UID_KEY}\` field`) };
  }
  const name = std.userName(uid);
  if (name === null) {
    // coreutils' own refusal, with the id it could not resolve. Printing the number as if it were a
    // name is what `std.userName` answers `null` rather than the uid to prevent.
    return { exit: std.complain(env, NAME, null, `cannot find name for user ID ${uid}`), uid };
  }
  std.say(env, `${name}\n`);
  return { exit: 0, uid, name };
}
