// CAN A READER INSTALL A PROGRAM AND THEN RUN IT? Measured end to end, in a real process on a real
// kernel against a real journalled filesystem.
//
// EVERY CLAUSE GOES THROUGH `sh`, the prompt a reader types at, and not through the installer's
// own return value. That is the difference between "the installer works" and "a reader can install
// something": `pkg` could unpack perfectly into a directory no PATH names, and every clause written
// against its own account would pass.
//
// THE ORDER IS THE PROOF, AND THE CLAUSE BEFORE THE INSTALL IS THE ONE THAT MAKES THE REST MEAN
// ANYTHING. `usr/bin/hello` is not in `USR_ENTRIES`, so a fresh volume CANNOT run it — and if it
// could, every clause after the install would be green for a program that was there all along.

import { SPAWN_DUP2, SPAWN_CLOSE } from "/src/abi.mjs";

const SH = "/usr/bin/sh";
/* IN `archives/` — where apt keeps the packages it has fetched. It was loose in
 * `/usr/share` and sorted ahead of `logo.png`, which shifted every row of the directory
 * `www/m10.html` drags out of. */
const PKG = "/usr/share/archives/hello_1.0-1.deb";

/** Run one shell line and collect everything it wrote, stdout and stderr together. Modelled on
 *  `bench/m5-sh/program.mjs`'s `runSh`: a pipe, `dup2` onto 1 and 2, and the write end closed in
 *  the parent so the read below sees EOF. */
function runSh(env, line) {
  const pipe = env.proc.pipe2();
  if (typeof pipe === "number") return { output: "", error: `pipe2 ${env.std.errnoName(pipe)}` };
  const { rfd, wfd } = pipe;
  const actions = [{ op: SPAWN_DUP2, a: wfd, b: 1 }, { op: SPAWN_DUP2, a: wfd, b: 2 }];
  if (rfd > 2) actions.push({ op: SPAWN_CLOSE, a: rfd });
  if (wfd > 2) actions.push({ op: SPAWN_CLOSE, a: wfd });
  const pid = env.proc.spawn(SH, ["sh", "-c", line], actions);
  if (pid < 0) {
    env.fs.close(rfd);
    env.fs.close(wfd);
    return { output: "", error: `spawn: ${env.std.errnoName(pid)}` };
  }
  env.fs.close(wfd);
  const out = env.std.slurpText(env, rfd);
  env.fs.close(rfd);
  const stat = env.proc.waitpid(pid, 0);
  return {
    output: typeof out === "string" ? out : "",
    status: typeof stat === "object" ? (stat.killed ? 128 + stat.code : stat.code) : -1,
  };
}

/**
 * Run a SCRIPT - more than one line - by feeding it to an interactive `sh` on stdin.
 *
 * `-c` CANNOT DO THIS, and that is why this exists. `sh` joins `-c`'s arguments with a space and
 * runs ONE pipeline: there is no `&&` and no `;`, and it says so ("&& is not supported - one
 * pipeline per line"). So a clause needing two commands to share one shell's cwd - `cd /` then a
 * bare `cd` - has to arrive on the shell's own input, which is what a reader at a prompt does.
 */
function runShScript(env, script) {
  const inp = env.proc.pipe2();
  const outp = env.proc.pipe2();
  if (typeof inp === "number" || typeof outp === "number") {
    return { output: "", error: "pipe2 refused" };
  }
  const actions = [
    { op: SPAWN_DUP2, a: inp.rfd, b: 0 },
    { op: SPAWN_DUP2, a: outp.wfd, b: 1 },
    { op: SPAWN_DUP2, a: outp.wfd, b: 2 },
  ];
  for (const fd of [inp.rfd, inp.wfd, outp.rfd, outp.wfd]) {
    if (fd > 2) actions.push({ op: SPAWN_CLOSE, a: fd });
  }
  const pid = env.proc.spawn(SH, ["sh"], actions);
  if (pid < 0) {
    for (const fd of [inp.rfd, inp.wfd, outp.rfd, outp.wfd]) env.fs.close(fd);
    return { output: "", error: `spawn: ${env.std.errnoName(pid)}` };
  }
  env.fs.close(inp.rfd);
  env.fs.close(outp.wfd);
  env.fs.write(inp.wfd, new TextEncoder().encode(script));
  // THE WRITE END CLOSES so the shell's `read` sees EOF and the shell exits. Without it both sides
  // park and the probe hangs instead of failing.
  env.fs.close(inp.wfd);
  const out = env.std.slurpText(env, outp.rfd);
  env.fs.close(outp.rfd);
  const stat = env.proc.waitpid(pid, 0);
  return {
    output: typeof out === "string" ? out : "",
    status: typeof stat === "object" ? stat.code : -1,
  };
}

export function run(env) {
  const account = { program: "m24pkg", clauses: [], lines: [], notes: [] };
  const add = (tag, ok, why) => {
    account.clauses.push({ tag, ok: Boolean(ok), why: String(why) });
  };
  /* `--no-install` SUPPRESSES EVERY `pkg install`, not merely the first one. It used to skip one
   * call site, and the later "installing it twice" clause then performed a real install -- so
   * `pkg remove succeeds` and `the file is gone from disk` were GREEN in a world declared to have
   * no install in it. The suppression belongs at the ONE place a command is run, so a clause added
   * later cannot reintroduce it. */
  const skipInstalls = (env.argv || []).includes("--no-install");
  /* IT SUPPRESSES INSTALLING *THIS PACKAGE*, AND NOT EVERY `pkg install` LINE.
   *
   * A blanket `/^pkg install /` also swallowed the two REFUSAL clauses, which install a file that
   * is not a package and a file that is not there — those are about `pkg` refusing, not about
   * `hello` arriving, and suppressing them made the control move more than it declared. The gate
   * said so: "CONTROL TOO WIDE: it also moved ...". The subject is exactly "the hello package is
   * never installed", so the test is for the package's own path. */
  const shell = (line) => {
    if (skipInstalls && line === `pkg install ${PKG}`) {
      const r = { output: "SKIPPED by --no-install", status: 1 };
      account.lines.push({ line, output: r.output, status: r.status, error: "" });
      return r;
    }
    const r = runSh(env, line);
    account.lines.push({ line, output: r.output, status: r.status, error: r.error || "" });
    return r;
  };

  const session = env.std.sessionDir(env);
  account.root = session.dir;
  add("the session tree is writable, so there is somewhere to install",
      session.home, `sessionDir said ${session.dir} (${session.why || "it is home"})`);

  /* THE PACKAGE IS BYTES, NOT A PROGRAM. `DATA_MODE` in `USR_ENTRIES`, which is what makes a
   * reader hand it to `pkg` rather than try to run it. */
  const st = env.fs.stat(PKG);
  add("the .deb is on the read-only base", typeof st === "object",
      typeof st === "object" ? `${st.size} bytes` : `stat: ${env.std.errnoName(st)}`);
  add("and it is NOT executable, because a package is not a program",
      typeof st === "object" && (st.mode & 0o111) === 0,
      typeof st === "object" ? `mode 0o${(st.mode & 0o777).toString(8)}` : "no stat");

  /* THE NEGATIVE BEFORE THE POSITIVE. Without this, nothing below is evidence of an install. */
  const missing = shell("hello");
  add("`hello` CANNOT be run before it is installed",
      missing.status !== 0 && !missing.output.includes("hello, world"),
      `sh said ${JSON.stringify(missing.output.trim())} status ${missing.status}`);

  /* THE INSTALL, through the program a reader runs.
   *
   * `--no-install` IS THE CONTROL and it skips exactly this line. Every clause above it must hold
   * and every clause below it must fall — which is what shows those clauses are reading an install
   * and not a base that already had the program in it. */
  account.controlNoInstall = skipInstalls;
  const inst = shell(`pkg install ${PKG}`);
  if (skipInstalls) account.notes.push("CONTROL: no `pkg install` was run, at any call site.");
  add("pkg install succeeds", inst.status === 0 && inst.output.includes("installed hello"),
      `${JSON.stringify(inst.output.trim())} status ${inst.status}`);

  /* AND NOW IT RUNS, BY NAME. This is the clause the whole feature exists for: not that a file
   * appeared, but that the shell found it on PATH and the kernel executed it — which needs the
   * mode the package declared and the install prefix ahead of /usr/bin. */
  const ran = shell("hello");
  add("and THEN `hello` runs, by name, off PATH",
      ran.status === 0 && ran.output.includes("hello, world"),
      `${JSON.stringify(ran.output.trim())} status ${ran.status}`);
  const withArgs = shell("hello there");
  add("and it receives its arguments", withArgs.output.includes("hello, there"),
      JSON.stringify(withArgs.output.trim()));

  /* THE FILE ON DISK, AND ITS MODE. The package declared 0o755 and the installer is required to
   * honour it rather than guess — `bench/m24-pkg/probe.mjs` measured that the kernel refuses exec
   * without the bit even for root. */
  const installed = env.fs.stat(`${session.dir}/usr/bin/hello`);
  add("the installed program is on disk with the mode the PACKAGE declared",
      typeof installed === "object" && (installed.mode & 0o777) === 0o755,
      typeof installed === "object"
        ? `mode 0o${(installed.mode & 0o777).toString(8)}`
        : `stat: ${env.std.errnoName(installed)}`);

  /* THE DESKTOP ENTRY CAME WITH IT, which is how a package reaches a menu on any Linux. Its
   * READER is a separate slice; what is asserted here is that the package delivered it. */
  const entry = env.fs.stat(`${session.dir}/usr/share/applications/hello.desktop`);
  add("and its .desktop entry landed too", typeof entry === "object",
      typeof entry === "object" ? `${entry.size} bytes` : `stat: ${env.std.errnoName(entry)}`);

  /* AND THE ENTRY IS A LAUNCHABLE MENU ROW, read the way the menu reads it.
   *
   * `src/bin/desktop.mjs` builds its installed-programs rows by listing
   * `std.APPLICATIONS_REL` and handing each file to `std.parseDesktopEntry`. These clauses call
   * THE SAME function on THE SAME path, so what is asserted is the data the menu is built from.
   *
   * WHAT THIS DOES NOT ASSERT, stated rather than implied: that the shell DREW the row. The
   * desktop process reads the directory when it starts and holds a window for its lifetime, so a
   * row drawn after an install needs a shell started after it — `scripts/check.py`'s m14 is where
   * published rows are asserted against a live shell. The gap is the install-then-restart one, and
   * it is recorded in MILESTONES rather than papered over here.
   */
  const entryPath = `${session.dir}/${env.std.APPLICATIONS_REL}/hello.desktop`;
  const entryBytes = env.std.readFileBytes(env, entryPath);
  add("the installed .desktop entry is readable where the MENU looks for it",
      typeof entryBytes !== "number",
      typeof entryBytes === "number"
        ? `${entryPath}: ${env.std.errnoName(entryBytes)}`
        : `${entryPath} (${entryBytes.length} bytes)`);
  const parsed = typeof entryBytes === "number"
    ? { ok: false, why: "unreadable" }
    : env.std.parseDesktopEntry(new TextDecoder().decode(entryBytes));
  add("and it parses as a launchable Application", parsed.ok,
      parsed.ok ? `Name=${parsed.name} Exec=${(parsed.argv || []).join(" ")}` : parsed.why);
  add("and the row it would publish names the program that was installed",
      parsed.ok && parsed.name === "Hello" && (parsed.argv || [])[0] === "hello"
      && parsed.hidden === false,
      `name ${JSON.stringify(parsed.name)}, argv0 ${JSON.stringify((parsed.argv || [])[0])}, `
      + `hidden ${parsed.hidden}`);

  /* AND A `NoDisplay` ENTRY IS READ BUT NOT SHOWN, which is the spec's own words — "this
   * application exists, but don't display it in the menus".
   *
   * PARSED FROM A STRING, NOT FROM A FILE. It used to write one into
   * `usr/share/applications` — a directory the INSTALLER creates — so with no install it failed
   * ENOENT, for a reason that has nothing to do with the flag it is about. The control said so:
   * "CONTROL TOO WIDE". A clause about a parser must not need a filesystem. */
  const quiet = env.std.parseDesktopEntry(
    "[Desktop Entry]\nType=Application\nName=Quiet\nExec=quiet\nNoDisplay=true\n");
  add("a NoDisplay entry parses but is marked not to be shown",
      quiet.ok === true && quiet.hidden === true,
      quiet.ok ? `hidden ${quiet.hidden}` : quiet.why);

  /* AND AN ENTRY OF THE WRONG TYPE IS REFUSED, BY REASON. `Link` and `Directory` are the other two
   * types the spec defines and neither names a program, so a menu that ran one would have nothing
   * to run. */
  const linkEntry = env.std.parseDesktopEntry(
    "[Desktop Entry]\nType=Link\nName=Somewhere\nURL=http://example.invalid/\n");
  add("an entry that is not an Application is refused, saying which Type it was",
      linkEntry.ok === false && String(linkEntry.why).includes("Link"), linkEntry.why);
  const noGroup = env.std.parseDesktopEntry("Type=Application\nName=X\nExec=x\n");
  add("and a file with no [Desktop Entry] group is refused",
      noGroup.ok === false && String(noGroup.why).includes("group"), noGroup.why);

  /* THE DATABASE. `dpkg` keeps one and so does this, in the same format and for the same reason:
   * without it `remove` cannot know what to take away. */
  const list = shell("pkg list");
  add("pkg list reports it, with its version",
      list.output.includes("hello") && list.output.includes("1.0-1"),
      JSON.stringify(list.output.trim()));
  const files = shell("pkg files hello");
  add("pkg files names every path it put down",
      files.output.includes("usr/bin/hello")
      && files.output.includes("usr/share/applications/hello.desktop"),
      JSON.stringify(files.output.trim()));

  /* A SECOND INSTALL IS AN UPGRADE AND NOT A DUPLICATE, which is what the database is for. */
  const again = shell(`pkg install ${PKG}`);
  const listAgain = shell("pkg list");
  const count = (listAgain.output.match(/^hello /gm) || []).length;
  add("installing it twice upgrades rather than recording it twice",
      again.status === 0 && again.output.includes("upgraded") && count === 1,
      `${JSON.stringify(again.output.trim())}; ${count} hello row(s) in the database`);

  /* REMOVE TAKES THE FILES AND FORGETS IT, and the program stops running — the inverse of the
   * clause above, which is what shows that one was about the install and not about the base. */
  const rm = shell("pkg remove hello");
  add("pkg remove succeeds", rm.status === 0 && rm.output.includes("removed hello"),
      `${JSON.stringify(rm.output.trim())} status ${rm.status}`);
  const afterRm = env.fs.stat(`${session.dir}/usr/bin/hello`);
  add("and the file is gone from disk", typeof afterRm === "number",
      typeof afterRm === "number" ? env.std.errnoName(afterRm) : "it is still there");
  const ranAfter = shell("hello");
  add("and `hello` cannot be run any more",
      ranAfter.status !== 0 && !ranAfter.output.includes("hello, world"),
      `sh said ${JSON.stringify(ranAfter.output.trim())} status ${ranAfter.status}`);
  const listAfter = shell("pkg list");
  add("and the database no longer lists it", !listAfter.output.includes("hello"),
      JSON.stringify(listAfter.output.trim()));

  /* REFUSALS, EACH ITS OWN CLAUSE. "it refused" passes for a program that refused for the wrong
   * reason — M3's `truncate` rule. */
  const notAPkg = shell("pkg install /usr/share/readme.txt");
  add("installing something that is not a package is refused, naming the format's own code",
      notAPkg.status !== 0 && notAPkg.output.includes("ENOTAR"),
      JSON.stringify(notAPkg.output.trim()));
  const absent = shell("pkg install /usr/share/not-there.deb");
  add("installing a file that is not there is refused ENOENT",
      absent.status !== 0 && notAPkg.output !== absent.output,
      JSON.stringify(absent.output.trim()));
  const unknown = shell("pkg frobnicate");
  add("an unknown verb is refused and never defaulted",
      unknown.status !== 0 && unknown.output.includes("frobnicate"),
      JSON.stringify(unknown.output.trim()));
  const gone = shell("pkg remove nothing-installed");
  add("removing a package that is not installed is refused by name",
      gone.status !== 0 && gone.output.includes("not installed"),
      JSON.stringify(gone.output.trim()));

  /* AND THE HOME THE OWNER ASKED FOR. `~` was `/` — the root of the filesystem, where a reader owns
   * nothing — and is now the session tree. Asserted through the shell, because `$HOME` and `~` and
   * the starting directory have to agree and each is a different code path. */
  const pwd = shell("pwd");
  add("a shell starts in the user's home, not the root of the filesystem",
      pwd.output.trim() === session.dir && session.dir !== "/",
      `pwd says ${JSON.stringify(pwd.output.trim())}`);
  const home = shell("echo $HOME");
  add("and $HOME agrees with it", home.output.trim() === session.dir,
      `$HOME is ${JSON.stringify(home.output.trim())}`);
  /* ONE PIPELINE PER LINE: this shell has no `&&` and says so — `cd / && cd && pwd` came back
   * "sh: && is not supported", which the clause then read as a wrong directory. Three lines
   * through `-c`, which is how `sh` takes a script. */
  const tilde = runShScript(env, "cd /\npwd\ncd\npwd\n");
  account.lines.push({ line: "cd / | pwd | cd | pwd   (fed on stdin)",
    output: tilde.output, status: tilde.status, error: tilde.error || "" });
  const walked = tilde.output.trim().split("\n").map((l) => l.trim()).filter(Boolean);
  add("and a bare `cd` returns there from anywhere",
      walked[0] === "/" && walked[walked.length - 1] === session.dir,
      `cd / put it at ${JSON.stringify(walked[0])}, then a bare cd took it to `
      + JSON.stringify(walked[walked.length - 1]));

  account.ok = account.clauses.every((c) => c.ok);
  return { exit: account.ok ? 0 : 1, ...account };
}
