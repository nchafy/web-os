// `whoami` under plain Node, against the program and the status file that ship.
//
// node --experimental-loader ./bench/m20-verbs/loader.mjs bench/whoami/probe.mjs node
// --experimental-loader ./bench/m20-verbs/loader.mjs bench/whoami/probe.mjs --prove-failure
//
// The program is imported, not copied. `bench/m20-verbs/loader.mjs` makes `/src/abi.mjs` resolve to
// this repository's, which is the only reason `src/bin/whoami.mjs` can be imported outside a
// browser, and `src/libos/std.mjs` is the real module behind `env.std`. So `USER_BY_UID` is the
// shipping table and not a string written here.
//
// The status text is built by `src/kernel/procfs.mjs`' own `PID_FILES.status`, over a slot-shaped
// object, rather than being spelled out. A probe carrying its own `uid:\t0` line would go on
// passing after the kernel renamed the field, which is the one failure `uidFieldOf` exists to have.
//
// What the fake filesystem owes, and none of it is gentler than the real one (constraint 98):
//
// `open` without `O_DIRECTORY` on a directory answers EISDIR, which is constraint 82's divergence
// from Linux. `std.readFileText` opens without the flag, so a fake ignoring it would let that
// requirement be deleted. A status file that cannot be read answers EACCES. `ENOENT` and `EACCES`
// are different facts (docs/STYLE.md S5) and one "it refused" clause passes for either. A short
// `read` is not end of file. The fake answers at most 16 bytes a call, so `std.slurp`'s loop is
// exercised rather than satisfied by one read that happened to hold everything.
//
// `--prove-failure` does not invert. It installs one broken world — this pid's own status file
// answers with a `uid:` row of 1000 — and demands every clause named in `MUST_BREAK` go red. A
// clause that stays green under that world is a clause this probe cannot fail, so the proof exits
// non-zero. It exits 0 when the proof succeeded.
import { run as runWhoami, uidFieldOf } from "../../src/bin/whoami.mjs";
import * as std from "../../src/libos/std.mjs";
import { E, O_DIRECTORY, O_ACCMODE, O_RDONLY } from "../../src/abi.mjs";
import { makeProcFS } from "../../src/kernel/procfs.mjs";

const PROVE = process.argv.includes("--prove-failure");

const results = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ name, ok, got: ok ? undefined : got, want: ok ? undefined : want });
};

/**
 * The clauses the broken world below must turn red. Each is about the identity of the credential
 * this pid's status file carries, which is what a uid of 1000 destroys.
 *
 * Four at one point and three now: a fourth clause read the same broken file because it ran as the
 * same pid, and it went when the program started refusing an operand instead of discarding one.
 * Both movements were measured rather than reasoned about (docs/PRACTICES.md P3).
 *
 * Five clauses are deliberately absent and their silence is the informative half. An absent status
 * file, an unreadable one and one with no `uid:` row are all still refused in this world, because
 * `ProcFs.open`'s lever reaches one path — so the program's error paths are shown reached by
 * their own inputs and not by the control, and the two operand refusals never read a status at all.
 * The first form of the lever answered every `/proc` open and took the first three red as well,
 * 7 of 16, which is a control a reader cannot locate.
  */
const MUST_BREAK = [
  "whoami prints the account name of uid 0",
  "and it says nothing on stderr and exits 0",
  "the uid it reports is the one the status file carries",
];

const T_DIR = "dir";
const T_FILE = "file";

/** The pid the fake process runs as. Any number: the point is that the program asks for its own. */
const PID = 7;

/**
 * A `/proc/<pid>/status` text, rendered by the kernel's own `/proc`, read at the kernel's own path.
 *
 * `makeProcFS` over a slot-shaped table and `bytesAt` through the real `SynthFS`, which is
 * `bench/wchan/probe.mjs`' route to the same file. A text written out here would be this probe's
 * idea of a status file, and would pass after the kernel renamed the field — which is the
 * one failure `uidFieldOf` exists to have.
  */
function statusText(uid) {
  const slot = {
    pid: PID, ppid: 1, pgid: PID, sid: PID, state: 1, uid, gid: 0, caps: -1,
    fds: { fds: [null, {}, {}] }, calls: 3, replies: 3, serviceMs: 0.125,
    readBytes: 0, writeBytes: 0, inflight: null, errors: 0, exitKind: "-", exitValue: 0,
  };
  const proc = makeProcFS({
    table: () => ({ get: (pid) => (pid === PID ? slot : undefined), live: [slot] }),
    mounts: () => null,
    wins: () => null,
    data: () => null,
    cache: false,
  });
  const got = proc.bytesAt(`/${PID}/status`);
  return typeof got === "string" ? got : std.text(got);
}

/**
 * `env.fs` over a path map, with `/proc` shaped the way `src/kernel/synth.mjs` mounts it:
 * regenerated per read and readable by anything that can read a file.
 *
 * `breakUid` is the negative control's one lever. When it is set, every non-directory open under
 * `/proc` answers a status carrying that uid, whatever path was asked for.
  */
class ProcFs {
  constructor({ breakUid = null } = {}) {
    this.breakUid = breakUid;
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
    // The lever reaches THIS pid's status and no other path, so the refusal worlds below — an
    // absent file, an unreadable one, one with no `uid:` row — are still the worlds the probe
    // built. A lever that answered every `/proc` open would take those three clauses red too, which
    // measured 7 of 16 and told a reader nothing about which half of the program the control is
    // attached to.
    if (!wantDir && this.breakUid !== null && path === `/proc/${PID}/status`) {
      node = { type: T_FILE, bytes: std.bytes(statusText(this.breakUid)), errno: 0 };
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

  /** At most `CHUNK` bytes a call, so a short read is not mistaken for end of file. */
  read(fd, into, at = 0, want = into.length - at) {
    const CHUNK = 16;
    const h = this.fds.get(fd);
    if (!h) return -E.EBADF;
    if (h.node.type === T_DIR) return -E.EISDIR;
    const n = Math.max(0, Math.min(want, CHUNK, h.node.bytes.length - h.at));
    into.set(h.node.bytes.subarray(h.at, h.at + n), at);
    h.at += n;
    return n;
  }
}

/** `/proc` as the kernel mounts it for one live pid, plus the two worlds a reader can be in: a pid
 * that is gone, and a status file that is there and cannot be read. */
const freshFs = (opts, { uid = 0 } = {}) => new ProcFs(opts)
  .dir("/proc", [".", "..", String(PID)])
  .dir(`/proc/${PID}`, [".", "..", "status"])
  .file(`/proc/${PID}/status`, statusText(uid))
  .file("/proc/99/status", "whatever", { errno: E.EACCES })
  .file("/proc/98/status", "pid:\t98\nstate:\trunning\n");

/** Run `whoami` as `pid` with these arguments, reporting what a reader has on each stream. */
function drive(argv, { pid = PID, uid = 0, breakUid = null } = {}) {
  const fs = freshFs({ breakUid }, { uid });
  const stdout = [];
  const stderr = [];
  const env = {
    argv: ["whoami", ...argv],
    pid,
    fs,
    std,
    write: (fd, bytes) => {
      (fd === 1 ? stdout : stderr).push(std.text(bytes));
      return bytes.length;
    },
  };
  const data = runWhoami(env) || {};
  return {
    exit: data.exit === undefined ? 0 : data.exit,
    uid: data.uid,
    name: data.name,
    out: stdout.join(""),
    err: stderr.join(""),
    opened: fs.opened,
  };
}

const BREAK = PROVE ? { breakUid: 1000 } : {};
const run = (argv, opts = {}) => drive(argv, { ...opts, ...BREAK });

// ---- the name, and where it came from ---------------------------------------------------------
{
  const got = run([]);
  check("whoami prints the account name of uid 0", got.out, "nchafy\n");
  check("and it says nothing on stderr and exits 0", [got.err, got.exit], ["", 0]);
  check("the uid it reports is the one the status file carries", got.uid, 0);

  // The file is the process's own, which is what makes this a credential and not a constant.
  check("and it read its own pid's status and nothing else",
    got.opened, [`/proc/${PID}/status`]);

  // The table is the shipping one. A row added for a second account turns this red rather than
  // quietly widening what `whoami` can print.
  check("the account table is the one `src/libos/std.mjs` ships",
    Object.keys(std.USER_BY_UID), ["0"]);
}

// ---- the key is matched whole -----------------------------------------------------------------
{
  // `gid:` sits directly under `uid:` in the real file, so a parser reading the first key that ENDS
  // in `uid:` or searching the text for the substring would be satisfied by the wrong row.
  const text = statusText(0);
  check("the shipping status file still carries a `uid:` row", uidFieldOf(text), "0");

  // The whole-key test, stated as its own measurement: a `euid:` row carrying a different number is
  // the world a substring search cannot tell from the right one.
  const shadowed = text.replace("uid:\t0", "euid:\t1000\nuid:\t0");
  check("a row whose key merely ENDS in `uid:` is not the uid row",
    uidFieldOf(shadowed), "0");
  check("and the shadowing row is really in the text it was asked about",
    shadowed.includes("euid:\t1000"), true);

  // A text with no such row at all. `null` and not `"0"`: absent and zero are different claims.
  check("a status with no `uid:` row answers null",
    uidFieldOf("pid:\t98\nstate:\trunning\n"), null);
}

// ---- the refusals, each by its own name -------------------------------------------------------
{
  // A pid that is gone. The errno is named, because a reader who sees ENOENT knows something a
  // reader told only "it failed" does not (docs/STYLE.md S5).
  const gone = run([], { pid: 404 });
  check("a pid with no status file is refused by errno name",
    [gone.out, gone.err, gone.exit],
    ["", "whoami: /proc/404/status: ENOENT\n", 1]);

  // And a file that is there and cannot be read is refused by ITS errno, not by ENOENT.
  const locked = run([], { pid: 99 });
  check("and one that cannot be read is refused by EACCES",
    [locked.out, locked.err, locked.exit],
    ["", "whoami: /proc/99/status: EACCES\n", 1]);

  // A status that parses and carries no credential. Not an errno — the read succeeded — so the
  // refusal names the field, which is a third fact and not a rewording of the first two.
  const fieldless = run([], { pid: 98 });
  check("a status with no readable `uid:` field is refused as that",
    [fieldless.out, fieldless.err, fieldless.exit],
    ["", "whoami: /proc/98/status: no readable `uid:` field\n", 1]);
}

// ---- a uid no account claims ------------------------------------------------------------------
{
  // Unreachable from a prompt today, and asserted because the table is what makes it unreachable.
  // The clause is what keeps a second row in `USER_BY_UID` from silently being a name nobody
  // checked.
  const stranger = drive([], { uid: 1000 });
  check("a uid no account claims is refused by number, not printed as a name",
    [stranger.out, stranger.err, stranger.exit],
    ["", "whoami: cannot find name for user ID 1000\n", 1]);
  check("and the uid is still reported to a caller that can read it", stranger.uid, 1000);
}

// ---- operands and flags -------------------------------------------------------------------------
{
  const bad = run(["-x"]);
  check("an unknown flag is named, with EXIT_USAGE",
    [bad.err, bad.exit], ["whoami: unknown option -x\n", std.EXIT_USAGE]);

  // An operand is refused and not discarded, which is `ps`' rule here and coreutils' own. The
  // operand is deliberately NOT the account's own name: `whoami nchafy` printing `nchafy` would be
  // right by coincidence, so a clause over it passes for a program that discards the word. The one
  // below asks a name the table does not carry, and the answer must still be a refusal.
  const operand = run(["somebody"]);
  check("an operand is refused and names itself",
    [operand.out, operand.err, operand.exit],
    ["", "whoami: somebody: whoami takes no operands\n", std.EXIT_USAGE]);

  // ...and the account's own name as an operand is refused too, which is the clause that would
  // have been vacuous on its own and is worth having beside the one above.
  const itsOwn = run(["nchafy"]);
  check("and the account's own name is an operand like any other",
    [itsOwn.out, itsOwn.err, itsOwn.exit],
    ["", "whoami: nchafy: whoami takes no operands\n", std.EXIT_USAGE]);

  // ...and `--` ends the options without making what follows an operand this program will take.
  const ended = run(["--", "-x"]);
  check("`--` ends the options and the word after it is still an operand",
    [ended.err, ended.exit],
    ["whoami: -x: whoami takes no operands\n", std.EXIT_USAGE]);
}

// ---- the report ---------------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
for (const r of results) {
  const line = `${r.ok ? "ok  " : "BAD "}${r.name}`;
  console.log(r.ok ? line : `${line}\n     got  ${JSON.stringify(r.got)}`
    + `\n     want ${JSON.stringify(r.want)}`);
}
console.log(`\n${results.length - failed.length}/${results.length} expectations`
  + `${PROVE ? " (broken world: this pid's status file says uid 1000)" : ""}`);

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
