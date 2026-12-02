// M24's FIRST QUESTION, AND THE ONE THE WHOLE INSTALLER RESTS ON:
// CAN A PROGRAM CREATE A FILE THE KERNEL WILL EXECUTE, AND IS THE REFUSAL REAL?
//
//    node bench/m24-pkg/probe.mjs
//    node bench/m24-pkg/probe.mjs --control    # ...and the worlds that must refuse
//
// `bench/m24-install/` (parked, `~/claude/web-os-m24-parked/`) measured four facts about where an
// install can go, and recorded the execute bit as "THE HOLE": *"A program CAN create an executable
// file; NO SHIPPED PROGRAM DOES, and there is no `chmod` in `/usr/bin` — so from a prompt the bit
// has to be BORROWED from a program that already has one."*
//
// THAT IS TRUE OF THE PROGRAMS AND FALSE OF THE ABI, which is the distinction this file pins down
// before any installer is written. `SYS_chmod` is syscall 32, `src/libos/syscall.mjs` exports
// `chmod(path, mode)`, `src/kernel/calls.mjs` has `HANDLERS.chmod`, `src/fs/vfs.mjs` has
// `chmod(cred, path, mode)`, and `open(path, flags, mode)` takes a mode at CREATE time. So an
// installer does not borrow a bit from anybody: it sets the mode itself, which is what `dpkg` does
// from a package's own metadata.
//
// UNDER PLAIN NODE, because `src/fs/` is pure (CLAUDE.md) and this question is entirely the
// filesystem's. No browser, no kernel, no SAB — so it runs in milliseconds and can be fuzzed.
//
// THE NEGATIVE CONTROLS ARE THE POINT. An `openDecision` that said yes to everything would pass
// every positive clause here, so each refusal is asserted separately and BY NAME — the rule M3's
// `truncate` was caught by, when it answered ENOENT where it owed EROFS.

import { VFS, FsError } from "../../src/fs/vfs.mjs";

const ROOT = { uid: 0, gid: 0 };
const NOBODY = { uid: 1000, gid: 1000 };

/** An executable mode, and a plain one. `dpkg` takes these from the package; nothing guesses. */
const X_MODE = 0o755;
const PLAIN_MODE = 0o644;

const clauses = [];
const add = (tag, ok, why) => { clauses.push({ tag, ok: Boolean(ok), why: String(why) }); };

/** What `src/kernel/exec.mjs:196` asks of the filesystem, verbatim, so this probe cannot drift
 *  from the real exec path by paraphrasing it. */
const execDecision = (vfs, cred, path) =>
  vfs.openDecision(cred, path, { wantR: true, wantX: true });

/** A refusal's errno NAME, or "" if the call did not refuse. Each one is asserted separately: a
 *  single "it refused" passes for a filesystem that refused for the wrong reason. */
function refusal(fn) {
  try {
    fn();
    return "";
  } catch (e) {
    if (e instanceof FsError) return e.code;
    throw e;
  }
}

function main(control) {
  let t = 0;
  const vfs = new VFS({ now: () => (t += 1) });

  // The install destination. `/Users/Default` is D40's writable copy of the base; this probe only
  // needs A writable directory, so it makes one rather than seeding a whole base.
  vfs.mkdir(ROOT, "/opt", 0o755);

  /* 1. CREATE EXECUTABLE IN ONE CALL. `open(path, flags, mode)` carries the mode at create time,
   *    so an installer needs no second syscall for the common case. */
  const mode = control ? PLAIN_MODE : X_MODE;
  const fd = vfs.openDecision(ROOT, "/opt/hello", { wantW: true, create: true, mode });
  add("a program can create a file with an executable mode", Boolean(fd),
      `openDecision create mode=0o${mode.toString(8)} returned ${typeof fd}`);

  const st = vfs.stat(ROOT, "/opt/hello");
  add("and the mode it asked for is the mode on disk",
      (st.mode & 0o777) === mode,
      `stat mode = 0o${(st.mode & 0o777).toString(8)}, asked 0o${mode.toString(8)}`);

  /* 2. AND THE KERNEL'S OWN EXEC CHECK ACCEPTS IT. This is the clause the installer rests on: not
   *    "the bit is set" but "the call `exec` makes succeeds". */
  const execOk = refusal(() => execDecision(vfs, ROOT, "/opt/hello"));
  add("the exec check accepts it", execOk === "",
      execOk ? `exec decision refused ${execOk}` : "exec decision accepted");

  /* 3. A PLAIN FILE IS REFUSED, AND BY NAME. Without this the clause above is an assertion over a
   *    filesystem that might accept anything. */
  vfs.openDecision(ROOT, "/opt/data", { wantW: true, create: true, mode: PLAIN_MODE });
  const plainSaid = refusal(() => execDecision(vfs, ROOT, "/opt/data"));
  add("a file with no execute bit is refused EACCES", plainSaid === "EACCES",
      `exec decision on a 0o644 file said ${plainSaid || "nothing"}`);

  /* 4. AND A MISSING FILE IS ENOENT AND NOT EACCES — two different answers a reader acts on
   *    differently, and `vfs.mjs:562` is the line that keeps them apart. */
  const goneSaid = refusal(() => execDecision(vfs, ROOT, "/opt/not-there"));
  add("a file that is not there is refused ENOENT", goneSaid === "ENOENT",
      `exec decision on a missing path said ${goneSaid || "nothing"}`);

  /* 5. CHMOD IS THE OTHER ROUTE, for a file already written — `pkg` needs it when a payload's
   *    bytes and its mode arrive separately. */
  const chmodSaid = refusal(() => vfs.chmod(ROOT, "/opt/data", X_MODE));
  const afterChmod = refusal(() => execDecision(vfs, ROOT, "/opt/data"));
  add("chmod can add the execute bit afterwards",
      chmodSaid === "" && afterChmod === "",
      `chmod said ${chmodSaid || "ok"}, exec then said ${afterChmod || "ok"}`);

  /* 6. THE BIT IS NOT A ROOT BYPASS. `vfs.mjs`'s `#may` needs an execute bit EVEN FOR ROOT, which
   *    is this filesystem's deliberate departure from POSIX — where root may execute anything. A
   *    reader of the installer has to know that, because it means the mode in the package is
   *    load-bearing rather than advisory. */
  vfs.openDecision(ROOT, "/opt/rootplain", { wantW: true, create: true, mode: 0o600 });
  const rootSaid = refusal(() => execDecision(vfs, ROOT, "/opt/rootplain"));
  add("root is NOT exempt: a 0o600 file is refused even for uid 0", rootSaid === "EACCES",
      `exec decision as root on a 0o600 file said ${rootSaid || "nothing"}`);

  /* 7. AND AN ORDINARY USER CAN EXECUTE WHAT THE INSTALLER MADE, which is what "installed" has to
   *    mean: 0o755 is the mode `dpkg` ships a binary with for exactly this reason. */
  const userSaid = refusal(() => execDecision(vfs, NOBODY, "/opt/hello"));
  add("a non-root user can execute the installed file",
      control ? userSaid === "EACCES" : userSaid === "",
      `exec decision as uid 1000 said ${userSaid || "nothing"}`);

  return clauses;
}

const control = process.argv.includes("--control");
main(control);

const ok = clauses.filter((c) => c.ok).length;
for (const c of clauses) {
  console.log(`  ${c.ok ? "ok  " : "RED "} ${c.tag.padEnd(58)} ${c.why}`);
}
console.log(`\n  ${ok} of ${clauses.length} clauses`);

if (control) {
  /* THE CONTROL'S GATE. With a 0o644 payload, the two clauses about executing it MUST fall and the
   * refusal clauses MUST hold — that is what shows the positive run is reading the MODE and not a
   * filesystem that accepts everything. */
  const execClause = clauses.find((c) => c.tag === "the exec check accepts it");
  const userClause = clauses.find((c) => c.tag === "a non-root user can execute the installed file");
  if (execClause.ok) {
    console.error("CONTROL FAILED: a 0o644 payload was still executable, so the positive run "
      + "proves nothing about the mode");
    process.exit(4);
  }
  console.log("\nCONTROL SUCCEEDED: with a 0o644 payload the exec check refuses, so the positive "
    + "run is reading the mode the installer set.");
  process.exit(userClause.ok ? 0 : 4);
}

if (ok !== clauses.length) {
  console.error(`FAILED: ${clauses.length - ok} clause(s) red`);
  process.exit(1);
}
console.log("\nALL GREEN: an installer sets the mode itself; it borrows no bit from anybody.");
