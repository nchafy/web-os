// `sh`: the shell. A userland client of the same ABI as everything else; the program contract it
// is written against is in src/bin/true.mjs.
//
// The front end `src/libos/shlex.mjs` is pure and host-testable. The executor below builds every
// stage from `pipe2` + `spawn` file actions + `setpgid`, which is what replaces `fork`
// (constraint 20). A builtin in any stage of a multi-stage pipeline is refused (constraint 135)
// and `( subshell )` is unsupported.

import {
  DT_DIR, ECHO, EINTR, ENOENT, ICANON, O_APPEND, O_CREAT, O_RDONLY, O_TRUNC, O_WRONLY,
  S_IFDIR, S_IFMT, SPAWN_CLOSE, SPAWN_DUP2, SIGNAL_NAME, VEOF, VERASE, VINTR, VKILL, WNOHANG,
  SIGINT, SIGQUIT, SIGTSTP, SIG_HANDLE, SIG_IGN,
  WKEY_UP, WKEY_DOWN,
} from "/src/abi.mjs";

const NAME = "sh";

/**
 * PATH WHEN THE ENVIRONMENT NAMES NONE, and it is TWO directories rather than one.
 *
 * `/usr/bin` is the base's, mounted read-only from a frozen manifest, and nothing can be installed
 * into it — a write answers EROFS and there is no `SYS_mount`. So a package installed by
 * `src/bin/dpkg.mjs` lands under the session tree, and a PATH holding only `/usr/bin` would make
 * every installed program unrunnable by name: a reader would have to type its whole path, which is
 * the one thing installing it was supposed to avoid.
 *
 * THE INSTALL PREFIX COMES FIRST, which is `/usr/local/bin:/usr/bin`'s order on any Linux and for
 * its reason: a locally installed program SHADOWS the base's, so an installed newer `ls` is the one
 * that runs. The session tree's own `bin` is NOT on the path — that is the seed's copy of the base
 * and the same programs `/usr/bin` already serves.
 */
const defaultPath = (env) => {
  const session = env.std.sessionDir(env);
  // A volume with no session tree gets the base alone, rather than a path entry that cannot exist.
  return session.home ? `${session.dir}/usr/bin:/usr/bin` : "/usr/bin";
};

/**
 * HOME WHEN THE ENVIRONMENT NAMES NONE — and it is NOT `/`.
 *
 * It was `/`, so `~` meant the root of the filesystem and a bare `cd` took a reader there. That is
 * wrong twice over: on any Unix `~` is a USER's directory, and here the root holds nothing a reader
 * owns — the mount points, a read-only `/usr`, `/proc`, `/dev`. The writable tree D40 seeds for the
 * session is what a reader actually has, which is what `~` has to mean.
 *
 * `std.sessionDir` IS THE ONE FUNCTION THAT CHOOSES IT, and this asks rather than naming
 * `HOME_DIR`: it answers the session tree when there is one and the read-only base when there is
 * not, and it says `why`. A shell that spelled `/home/nchafy` here would be a second definition
 * of where a session lives, and would hand a reader a `~` that does not exist on a volume whose
 * seed never ran.
 */
const defaultHome = (env) => env.std.sessionDir(env).dir;

/** A bound on the interactive read loop, so a terminal that stops answering ends the program
 *  rather than spinning. */
const MAX_LINES = 100000;

/**
 * Everything a shell session carries. No file description lives here: constraint 15 reaches
 * userland too, and a session caching an open fd would leak one per redirection.
 */
function makeSession(env) {
  const envp = env.envp || {};
  return {
    env,
    vars: { ...envp },
    status: 0,
    lastBg: 0,
    oldcwd: null,
    jobs: [],
    nextJob: 1,
    cwd: "/",
    /* THE KERNEL'S ENVIRONMENT FIRST, then this shell's own default. `envp` is the spawn
     * message's and is `{}` for every process — `encodeSpawnRequest` carries no such field — so it
     * is kept only as the page's override and the kernel is what a child actually inherits. A shell
     * started by a shell that `export`ed HOME lands in that HOME. */
    home: envp.HOME || env.std.envOr(env, "HOME", defaultHome(env)),
    // `$HOME` and `~` must agree; `run` writes this fallback into `vars`.
    path: envp.PATH || env.std.envOr(env, "PATH", defaultPath(env)),
    // The terminal this shell controls, or -1 — fd 0, whose foreground group is the one that matters.
    tty: -1,
    /* WHETHER THIS SHELL OWNS ITS OWN LINE: raw mode, its own echo, and Tab completion. False for
     * anything that is not a terminal, and cleared for the rest of the session if the terminal
     * refuses to hand itself over — so the diagnosis is printed once and not once per prompt. */
    edit: false,
    /* BYTES THAT ARRIVED AFTER THE NEWLINE THAT ENDED A LINE, held for the next prompt. A raw read
     * is not one line (`rawLine`'s `commit`), and the alternative to keeping them is losing the
     * commands a reader typed ahead. It is a Uint8Array and never a string: a multi-byte character
     * can straddle the cut. */
    pending: null,
    /* THE LINES THIS SHELL HAS RUN, oldest first, capped at `MAX_HISTORY`. The up arrow walks it.
     * IN THE SHELL AND NOT IN THE TERMINAL, which is where a terminal emulator would be tempted to
     * put it: the shell is the only process that knows where a line begins and ends, and a widget
     * recalling into a prompt it does not own would fight `cat` and `editor` for the keyboard. */
    history: [],
    pgid: 0,
    exiting: false,
    // A record of what ran, for the proofs: the page cannot see a pipeline from outside.
    trace: [],
  };
}

/** `/proc/<pid>/cwd` is the only way to read a working directory here: there is no `getcwd` call
 *  (constraint 128). */
function readCwd(sh) {
  const text = sh.env.std.readFileText(sh.env, `/proc/${sh.env.pid}/cwd`);
  if (typeof text === "number") return sh.cwd;
  return text.replace(/\n$/, "") || "/";
}

function lookupVar(sh, name) {
  if (name === "?") return String(sh.status);
  if (name === "$") return String(sh.env.pid);
  if (name === "!") return String(sh.lastBg);
  const v = sh.vars[name];
  if (v !== undefined) return String(v);
  /* A MISS FALLS THROUGH TO THE KERNEL'S ENVIRONMENT, which is what makes an INHERITED
   * variable expand in a child shell. `spawn` copies the parent's map, so a `sh` started by a `sh`
   * that exported `FOO` holds `FOO` in the kernel and nothing in `sh.vars` — without this, `$FOO`
   * would expand to the empty string in the child and the inheritance would be invisible to the
   * one reader that makes it worth having.
   *
   * ONE SYSCALL PER MISS AND NOT PER EXPANSION: a hit is served from the cache, and `export` is
   * what puts it there. Enumerating the whole environment at startup would need an `environ` call
   * the ABI does not have — `/proc/<pid>/environ` is the only route to all of it, and reading a
   * file to expand one name is the more expensive answer, not the cheaper one. */
  const got = sh.env.proc.envGet(name);
  return typeof got === "string" ? got : "";
}

/** A job spec — `%N`, `%%`, `%+` — to the job's process-group id, positive. `expandWords` negates
 *  it. An unknown job throws rather than expanding to nothing. */
function jobPgid(sh, spec) {
  const job = (spec === "%" || spec === "+")
    ? currentJob(sh)
    : sh.jobs.find((j) => j.id === Number(spec));
  if (!job) throw new ShellError(`%${spec}: no such job`);
  return job.pgid;
}

function currentJob(sh) {
  for (let i = sh.jobs.length - 1; i >= 0; i -= 1) if (!sh.jobs[i].done) return sh.jobs[i];
  return null;
}

class ShellError extends Error {}

function globOps(sh) {
  const env = sh.env;
  return {
    list: (dir) => {
      const entries = env.std.listDir(env, dir);
      return typeof entries === "number" ? null : entries.map((e) => e.name);
    },
    exists: (path) => typeof env.fs.lstat(path) === "object",
    isDirectory: (path) => {
      const st = env.fs.stat(path);
      return typeof st === "object" && (st.mode & S_IFMT) === S_IFDIR;
    },
  };
}

/**
 * One stage's words, expanded. Globbing is last and gated on `magic`, which `tokenize` computed
 * from the bare spans as typed: `ls '*'` looks for a file called `*`, and a `*` out of a variable's
 * value is not re-read as a pattern.
 */
function expandWords(sh, words) {
  const out = [];
  const shlex = sh.env.shlex;
  for (const word of words) {
    /* Negative, so one signal reaches every stage rather than the leader alone. `--` because
     * `kill` reads a leading `-<digits>` as a signal and pids start at 1, so a job's group is
     * routinely also a signal number: `kill %1` as `kill -3` would leave no target. */
    const spec = shlex.jobSpecOf(word);
    if (spec !== null) {
      out.push("--", String(-jobPgid(sh, spec)));
      continue;
    }
    const text = expandOneWord(sh, word);
    if (word.magic) out.push(...shlex.expandGlob(text, globOps(sh)));
    else out.push(text);
  }
  return out;
}

function expandOneWord(sh, word) {
  return sh.env.shlex.expandWord(word, {
    lookup: (n) => lookupVar(sh, n),
    home: sh.home,
  });
}

/**
 * A command name to a program path, or null; a name containing `/` is used as written. Existence
 * only: `SYS_spawn` checks the execute bit against the caller's credential (src/kernel/exec.mjs),
 * and a second check here would be a second permission model that could disagree with it.
 */
function resolveCommand(sh, name) {
  if (name.includes("/")) return name;
  for (const dir of sh.path.split(":")) {
    if (!dir) continue;
    const candidate = dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
    const st = sh.env.fs.stat(candidate);
    if (typeof st === "object" && (st.mode & S_IFMT) !== S_IFDIR) return candidate;
  }
  return null;
}

/** The label the builtin table's own group carries. A `$PATH` group is labelled by its directory,
 *  so this is the one row whose source is not a path. */
const BUILTIN_LABEL = "builtins";

/**
 * This session's commands, grouped by where each comes from: the builtin table first, then one
 * group per `$PATH` directory in the order the path names them.
 *
 * One walk for three callers — `commandNames` unions it for `complete` and for Tab, and `help`
 * prints the groups. A second walk in `help` is how a reader comes to be offered a command Tab does
 * not know, one level up from the defect `completionCtx` exists to prevent.
 *
 * A directory that cannot be listed carries its errno rather than being dropped, because `help`
 * printing a short list and `help` printing a complete one are the same picture (docs/STYLE.md S5).
 * `commandNames` reads `names` alone, so the field costs completion nothing.
 *
 * ENOENT is silent for the install prefix alone, which is `readSchemeSetting`'s rule in
 * `src/kernel/seed.mjs` narrowed to the one path it is true of. `defaultPath` above names
 * `<session>/usr/bin` for `pkg` to install in, so on a session that has installed nothing that
 * directory is absent — and a row saying so on every `help` would teach a reader to read past the
 * one row that means something.
 *
 * Every other absent directory keeps its row, and the narrowing is the point: suppressing it for
 * any entry means a reader whose `/usr/bin` is gone, or who has mistyped an `export PATH`, gets the
 * builtins and the footer with no row and no reason — no commands, and nothing said about why.
 * Constraint 238 is that failure one level down, where a missing `/usr` mountpoint made `ls /`
 * empty while every other path call reached `/usr`. A directory that exists and refuses keeps its
 * name too.
 *
 * The names are in the order they were found, not sorted. Sorting is a display decision and belongs
 * at the one place that displays — `shlex.complete` sorts its own matches, so a sort here is a
 * second opinion about an order it already owns.
 *
 * Exported with `commandNames` so `bench/help/probe.mjs` can assert the union of these groups IS
 * what completion offers (docs/PROGRAMS.md §11). A probe that rebuilt the union itself would agree
 * with a shell that had stopped calling this.
 */
/**
 * Whether `dir` is this session's own install prefix — the directory `pkg` installs into, which is
 * absent until it has.
 *
 * It reads `sh.home`, which `defaultPath` above builds the prefix out of, so the test costs no
 * syscall and cannot disagree with the path it is about. A reader who has exported a different
 * `$HOME` fails the test and gets the row, which is the safe direction: more is said, not less.
 */
function isInstallPrefix(sh, dir) {
  return sh.home !== "" && dir.startsWith(`${sh.home}/`);
}

export function commandGroups(sh) {
  const groups = [{ label: BUILTIN_LABEL, names: Object.keys(BUILTINS), why: "" }];
  for (const dir of sh.path.split(":")) {
    if (!dir) continue;
    const entries = sh.env.std.listDir(sh.env, dir);
    if (typeof entries === "number") {
      if (!(-entries === ENOENT && isInstallPrefix(sh, dir))) {
        groups.push({ label: dir, names: [], why: sh.env.std.errnoName(entries) });
      }
      continue;
    }
    // A directory is not a command, and `.` and `..` are directories, so one test covers both.
    groups.push({
      label: dir,
      names: entries.filter((e) => e.type !== DT_DIR).map((e) => e.name),
      why: "",
    });
  }
  return groups;
}

export function commandNames(sh) {
  const names = new Set();
  for (const group of commandGroups(sh)) for (const name of group.names) names.add(name);
  return [...names];
}

/**
 * Where a reader is sent for one command's detail, and it is TWO places because a builtin has no
 * page of its own.
 *
 * `/usr/doc` holds one page per program (`man` is the reader, src/bin/man.mjs) and the builtins are
 * documented inside `man sh`, under its BUILTINS table. A footer naming only `man NAME` sits
 * directly under a group of 15 names it cannot answer for: `man cd` is `no manual entry (ENOENT)`,
 * measured, and sending a reader there is the live-looking button this tree treats as a defect.
 */
const HELP_FOOTER = "man NAME for a program's page, man sh for a builtin.\n";

/**
 * What `help` prints for a set of groups: a label per group, its names indented two spaces and
 * sorted, and one line naming where detail lives.
 *
 * A pure function over the groups, so `bench/help/probe.mjs` scores the shape with no shell, no
 * filesystem and no terminal (docs/PROGRAMS.md §11). The decision — which commands exist — is
 * `commandGroups`'; this is only the rendering of it.
 *
 * It prints names and never descriptions. `man -k` already renders a page's own description line,
 * and a second renderer of that fact is what the builtin table in `src/doc/sh.txt` warns about. It
 * could not be complete either: a builtin has no page, so half the rows would carry a description
 * and half a blank, which reads as a missing description rather than as a page that does not exist.
 *
 * One name per line, which is `sayMatches`' shape for the same reader. A column layout would be a
 * second copy of `columnize` in `src/bin/ls.mjs`, and `PROGRAM_IMPORTS` makes sharing it impossible
 * — so the choice is one renderer here or two definitions of a column, and `ls /usr/bin` already
 * draws the columns for whoever wants them.
 *
 * A group with no names still prints its label, with the reason beside it when there is one. A
 * directory on `$PATH` that answers ENOENT is a fact about why a command is missing, and omitting
 * the row leaves a reader looking for the command instead of for the directory.
 */
export function helpText(groups) {
  const lines = [];
  for (const group of groups) {
    lines.push(group.why ? `${group.label}: ${group.why}\n` : `${group.label}\n`);
    for (const name of [...group.names].sort()) lines.push(`  ${name}\n`);
  }
  lines.push(HELP_FOOTER);
  return lines.join("");
}

/**
 * What `shlex.complete` needs to answer: this session's command table and a directory lister.
 *
 * ONE DEFINITION FOR TWO CALLERS — the `complete` builtin and the Tab key in `rawLine` below. A
 * second copy is how the two come to offer different candidates for the same typed word, which a
 * reader would meet as Tab completing to something `complete` says does not exist.
 */
function completionCtx(sh) {
  return {
    commands: () => commandNames(sh),
    home: sh.home,
    list: (dir) => {
      const entries = sh.env.std.listDir(sh.env, dir);
      return typeof entries === "number"
        ? null : entries.map((e) => ({ name: e.name, dir: e.type === DT_DIR }));
    },
  };
}

/** How a list of candidates is shown: one per line. ONE RENDERER for the `complete` builtin and
 *  for a second Tab, so what a reader is shown does not depend on how they asked. */
function sayMatches(sh, matches) {
  for (const match of matches) sh.env.std.say(sh.env, `${match}\n`);
}

/** The longest string every candidate starts with. `""` for an empty list, and the single
 *  candidate itself for a list of one — which is what makes a unique match complete in full. */
function commonPrefix(list) {
  if (!list.length) return "";
  let out = list[0];
  for (const s of list.slice(1)) {
    let i = 0;
    while (i < out.length && i < s.length && out[i] === s[i]) i += 1;
    out = out.slice(0, i);
  }
  return out;
}

/**
 * The builtins, as a table; each returns an exit status. The membership rule is that a builtin is a
 * command that cannot be a program. Everything else lives in `/usr/bin`, or one fact has two
 * renderers.
 */
const BUILTINS = {
  ":": () => 0,

  cd(sh, args) {
    const target = args[0] === undefined ? sh.home
      : args[0] === "-" ? (sh.oldcwd || sh.cwd) : args[0];
    const expanded = sh.env.shlex.expandTilde(target, sh.home);
    const r = sh.env.fs.chdir(expanded);
    if (r < 0) return sh.env.std.complainErrno(sh.env, "cd", expanded, r);
    // Asked where we landed, not assumed: a second lexical normalizer here would disagree with the
    // kernel's under symlinks.
    sh.oldcwd = sh.cwd;
    sh.cwd = readCwd(sh);
    sh.vars.PWD = sh.cwd;
    return 0;
  },

  pwd(sh) {
    sh.env.std.say(sh.env, `${sh.cwd}\n`);
    return 0;
  },

  exit(sh, args) {
    const code = args.length ? sh.env.std.wholeNumber(args[0]) : sh.status;
    if (code === null) {
      return sh.env.std.complain(sh.env, "exit", args[0], "numeric argument required", 2);
    }
    sh.exiting = true;
    return code & 0xff;
  },

  jobs(sh) {
    reapJobs(sh);
    for (const job of sh.jobs) {
      if (job.done && job.reported) continue;
      job.reported = true;
      sh.env.std.say(sh.env, `[${job.id}] ${job.done ? job.how : "Running"}\t${job.line}\n`);
    }
    // A job is forgotten once reported done, so `jobs` twice prints a finished job once.
    sh.jobs = sh.jobs.filter((j) => !j.done);
    return 0;
  },

  wait(sh, args) {
    reapJobs(sh);
    const targets = args.length
      ? args.map((a) => Number(a)).filter((n) => Number.isInteger(n))
      : sh.jobs.filter((j) => !j.done).map((j) => j.pgid);
    let status = 0;
    for (const target of targets) {
      /* A pid or a pgid: `$!` is the last stage's pid and `job.pgid` the first stage's, so a
       * pgid-only lookup makes `wait $!` a no-op that returns 0 while the pipeline runs. */
      const job = sh.jobs.find((j) => j.pgid === target || j.pids.includes(target));
      if (!job) continue;
      status = waitJob(sh, job);
    }
    sh.jobs = sh.jobs.filter((j) => !j.done);
    return status;
  },

  /**
   * `export NAME=VALUE`, AND IT REACHES A CHILD.
   *
   * It writes the KERNEL's environment and mirrors into `sh.vars`. Both, and the order matters:
   * the kernel is the one that a spawned child inherits a copy of (`spawn` copies the parent's
   * map), and `sh.vars` is this session's cache so `$FOO` costs no syscall per expansion. A write
   * the kernel REFUSED must not land in the cache — otherwise `$FOO` expands here to a value no
   * child will ever see, which is the two-renderers defect with a shell on one side.
   *
   * A REFUSAL IS REPORTED BY NAME AND THE STATUS IS NON-ZERO. The bounds are real
   * (`ENV_NAME_MAX`, `ENV_VALUE_MAX`, `ENV_MAX`) and each has its own errno, so a reader who hit
   * one is told which — a silent failure here is a variable that is set in the prompt and unset in
   * everything the prompt starts.
   */
  export(sh, args) {
    const env = sh.env;
    let status = 0;
    for (const arg of args) {
      const cut = arg.indexOf("=");
      if (cut < 0) continue;
      const name = arg.slice(0, cut);
      const value = arg.slice(cut + 1);
      const r = env.proc.envSet(name, value);
      if (r < 0) {
        env.std.complain(env, "export", name, env.std.errnoName(r), 1);
        status = 1;
        continue;
      }
      sh.vars[name] = value;
    }
    // PATH is re-read here and nowhere else, so `export PATH=/x` takes effect on the next command.
    if (sh.vars.PATH !== undefined) sh.path = String(sh.vars.PATH);
    if (sh.vars.HOME !== undefined) sh.home = String(sh.vars.HOME);
    return status;
  },

  /** `unset NAME`. Both stores, for `export`'s reason. A name the kernel did not hold is NOT an
   *  error: POSIX's `unset` on an unset name succeeds, so -ENOENT from `envUnset` is swallowed here
   *  deliberately and only an unexpected errno is reported. */
  unset(sh, args) {
    const env = sh.env;
    let status = 0;
    for (const arg of args) {
      delete sh.vars[arg];
      const r = env.proc.envUnset(arg);
      if (r < 0 && -r !== ENOENT) {
        env.std.complain(env, "unset", arg, env.std.errnoName(r), 1);
        status = 1;
      }
    }
    return status;
  },

  /**
   * `help`: every command this session can run, builtins and `$PATH` programs.
   *
   * A builtin for `complete`'s reason, and it is the membership rule above and not a preference:
   * the answer is the builtin table and this session's PATH, and `PROGRAM_IMPORTS` in
   * `src/kernel/exec.mjs` is one entry, so no program can read either. A `help` in `/usr/bin` could
   * list the directory and could not list a builtin, which would present a partial set as the whole
   * one — and `jobs` already shows what a program cannot see about its own shell.
   *
   * The cost is the one every builtin pays: `help | grep x` is refused by `pipelineBuiltin`
   * (constraint 20a), because there is no `fork`. `ls /usr/bin | grep x` is the filterable
   * half, and it is the half a program could have answered anyway.
   *
   * An operand is refused rather than discarded. `help cd` has nothing to show — a builtin has no
   * page, `/usr/doc` holds one per program, and `cd` is documented inside `man sh` — so accepting
   * the word and printing the whole list again would be a command that looks like it answered.
   *
   * The refusal names the page that CAN answer for the word it was given, which is not one page for
   * both cases: `man cd` is `no manual entry (ENOENT)`, measured, so pointing a reader there for a
   * builtin is a refusal that sends them to a second refusal.
   */
  help(sh, args) {
    if (args.length) {
      const where = Object.hasOwn(BUILTINS, args[0])
        ? `\`man sh\` documents ${args[0]}, which is a builtin`
        : "`man NAME` is one command's page";
      return sh.env.std.complain(sh.env, "help", args[0],
        `help takes no operand; ${where}`, sh.env.std.EXIT_USAGE);
    }
    sh.env.std.say(sh.env, helpText(commandGroups(sh)));
    return 0;
  },

  /** `complete <line>`: what Tab would offer. A builtin because the answer needs the builtin table
   *  and this session's PATH, neither of which a program can see. */
  complete(sh, args) {
    const r = sh.env.shlex.complete(args.join(" "), completionCtx(sh));
    sayMatches(sh, r.matches);
    return r.matches.length ? 0 : 1;
  },
};

function howDone(stat) {
  if (!stat) return "Done";
  if (stat.killed) return `Killed (SIG${SIGNAL_NAME[stat.code] || stat.code})`;
  return stat.code ? `Exit ${stat.code}` : "Done";
}

/** Reap whatever has finished, without blocking. An unreaped background command leaves a zombie
 *  holding a pid and a SAB for the ~2 s quarantine (constraint 14). */
function reapJobs(sh) {
  for (const job of sh.jobs) {
    if (job.done) continue;
    for (let i = 0; i < job.pids.length; i += 1) {
      if (job.reaped[i]) continue;
      const stat = sh.env.proc.waitpid(job.pids[i], WNOHANG);
      // `waitpid` answers pid 0 for "alive, nothing to report": not an error, and not done.
      if (typeof stat === "number" || !stat.pid) continue;
      job.reaped[i] = stat;
    }
    if (job.reaped.every((r) => r)) {
      job.done = true;
      job.how = howDone(job.reaped[job.reaped.length - 1]);
    }
  }
}

/** Wait for every process in a job and return the last stage's status, which is the pipeline's. */
function waitJob(sh, job) {
  let last = 0;
  for (let i = 0; i < job.pids.length; i += 1) {
    const stat = job.reaped[i] || sh.env.proc.waitpid(job.pids[i], 0);
    if (typeof stat === "number") {
      // -ECHILD means `reapJobs` already took it, and its status is the one to keep.
      continue;
    }
    job.reaped[i] = stat;
    if (i === job.pids.length - 1) last = statusOf(stat);
  }
  job.done = true;
  job.how = howDone(job.reaped[job.reaped.length - 1]);
  return last;
}

/** How many pipeline rows the trace keeps. The trace is returned whole and `MAX_LINES` is 100,000,
 *  so an uncapped row per line is a message that grows without limit. */
const TRACE_KEEP = 256;

function pushTrace(sh, row) {
  sh.trace.push(row);
  if (sh.trace.length > TRACE_KEEP) sh.trace.shift();
}

/** A wait status as a shell status: 128 + signal for a death, the exit code otherwise. */
function statusOf(stat) {
  if (!stat) return 0;
  return stat.killed ? 128 + stat.code : stat.code;
}

/** Open one stage's redirections. Returns `{stdin, stdout, opened}` or an error. Every `>` target
 *  is opened and only the last receives output, so `echo a > f1 > f2` leaves `f1` there and empty. */
function openRedirections(sh, stage) {
  const env = sh.env;
  const opened = [];
  let stdin = -1;
  let stdout = -1;
  const closeAll = () => {
    for (const fd of opened) env.fs.close(fd);
  };
  const fail = (path, r) => {
    closeAll();
    return { error: `${path}: ${env.std.errnoName(r)}` };
  };
  /* Every throw out of `expandOne` becomes an error return, and the fds already opened go with it.
   * An escaped throw leaks one fd per occurrence, and 1,021 of them exhaust OPEN_MAX. */
  try {
    if (stage.in !== null) {
      const path = expandOne(sh, stage.in);
      const fd = env.fs.open(path, O_RDONLY);
      if (fd < 0) return fail(path, fd);
      opened.push(fd);
      stdin = fd;
    }
    for (let i = 0; i < stage.outs.length; i += 1) {
      const { word, append } = stage.outs[i];
      const target = expandOne(sh, word);
      const flags = O_WRONLY | O_CREAT | (append ? O_APPEND : O_TRUNC);
      const fd = env.fs.open(target, flags, 0o644);
      if (fd < 0) return fail(target, fd);
      opened.push(fd);
      if (i === stage.outs.length - 1) stdout = fd;
    }
  } catch (error) {
    closeAll();
    // A ShellError or UsageError from expansion is a message for the user, not a defect.
    if (error instanceof ShellError || error.name === "UsageError"
        || error.constructor.name === "UsageError") {
      return { error: error.message };
    }
    throw error;
  }
  return { stdin, stdout, opened };
}

/** A redirection target, expanded to one word. It takes the token, so quoting is honoured: `> '*'`
 *  is a file called `*`, and a glob matching several files is an ambiguous redirect. */
function expandOne(sh, word) {
  const text = expandOneWord(sh, word);
  if (!word.magic) return text;
  const matches = sh.env.shlex.expandGlob(text, globOps(sh));
  if (matches.length !== 1) throw new ShellError(`${word.text}: ambiguous redirect`);
  return matches[0];
}

/** Whether a multi-stage pipeline names a builtin. Constraints 20a and 135: with no `fork` this
 *  process cannot be two stages at once, and serialising them hangs once the 64 KiB pipe buffer
 *  fills with nobody reading. */
function pipelineBuiltin(stages, names) {
  if (stages.length < 2) return null;
  for (const name of names) if (Object.hasOwn(BUILTINS, name)) return name;
  return null;
}

/**
 * Run one parsed pipeline: a `pipe2` per boundary, one `spawn` per stage with file actions wiring
 * 0 and 1, every stage in one new process group led by the first so a Ctrl-C reaches the pipeline
 * and not the shell, and that group as the terminal's foreground group for the wait.
 *
 * A pipe end nobody needs must be closed in both the child and the shell: whoever still holds a
 * write end is the reason the reader never sees EOF.
 */
function runPipeline(sh, stages, background, line) {
  const env = sh.env;
  const std = env.std;

  // Expand first, so a failure costs no fd and no process.
  const expanded = [];
  for (const stage of stages) {
    const words = expandWords(sh, stage.words);
    if (!words.length) throw new ShellError("syntax error: command expanded to nothing");
    expanded.push(words);
  }

  const builtin = pipelineBuiltin(stages, expanded.map((w) => w[0]));
  if (builtin) {
    return std.complain(env, NAME, builtin,
      "a builtin cannot be a stage of a pipeline — there is no fork (constraint 20a)", 2);
  }

  // A single builtin runs in this process: `cd` in a child would change a directory and then exit.
  if (stages.length === 1 && Object.hasOwn(BUILTINS, expanded[0][0])) {
    if (!background) return runBuiltinStage(sh, stages[0], expanded[0]);
    // Refused here rather than falling through to the PATH search, which would answer
    // `cd: command not found` about a command this shell has.
    return std.complain(env, NAME, expanded[0][0],
      "a builtin cannot be backgrounded — there is no fork (constraint 20a)", 2);
  }

  const pipes = [];
  const children = [];
  const myOpened = [];
  let failed = null;
  let cleaned = false;

  /* Runs on every path, including a throw: a skipped cleanup leaves a stage parked in `write` or
   * `read` for ever. `cleaned` makes it idempotent, so the normal path can run it before the wait. */
  const closeMine = () => {
    if (cleaned) return;
    cleaned = true;
    for (const p of pipes) {
      env.fs.close(p.rfd);
      env.fs.close(p.wfd);
    }
    for (const fd of myOpened) env.fs.close(fd);
  };

  try {
    spawnStages(sh, stages, expanded, pipes, children, myOpened, (code) => { failed = code; });
  } finally {
    closeMine();
    /* A child this shell started is always reaped. On the throw path there is no job row, so
     * `reapJobs` never sees it and its pid and SAB leak into the quarantine (constraint 14). */
    if (children.length && failed !== null) {
      for (const pid of children) env.proc.waitpid(pid, 0);
    }
  }

  if (!children.length) return failed === null ? 1 : failed;
  if (failed !== null) return failed;

  const job = buildJob(sh, children, line);
  if (background) return startBackground(sh, job, children, line);
  return runForeground(sh, job, children, line);
}

/** The spawn loop. Extracted so `runPipeline`'s cleanup is a `finally` over the whole of it rather
 *  than a sequence a `break` or a throw can step past. */
function spawnStages(sh, stages, expanded, pipes, children, myOpened, fail) {
  const env = sh.env;
  const std = env.std;
  for (let i = 0; i < stages.length; i += 1) {
    const words = expanded[i];
    const program = resolveCommand(sh, words[0]);
    if (program === null) {
      // The name is printed even when it is empty, or `sh -c "''"` reports no subject at all.
      fail(std.complain(env, NAME, words[0] === "" ? "''" : words[0], "command not found", 127));
      return;
    }
    const red = openRedirections(sh, stages[i]);
    if (red.error) {
      fail(std.complain(env, NAME, null, red.error, 1));
      return;
    }
    myOpened.push(...red.opened);

    // The pipe to the next stage exists before this spawn, so its write end can be a file action.
    let toNext = null;
    if (i + 1 < stages.length) {
      toNext = env.proc.pipe2();
      if (typeof toNext === "number") {
        fail(std.complainErrno(env, NAME, "pipe2", toNext));
        return;
      }
      pipes.push(toNext);
    }

    const stdin = red.stdin >= 0 ? red.stdin : (i > 0 ? pipes[i - 1].rfd : -1);
    const stdout = red.stdout >= 0 ? red.stdout : (toNext ? toNext.wfd : -1);

    const actions = [];
    if (stdin >= 0) actions.push({ op: SPAWN_DUP2, a: stdin, b: 0 });
    if (stdout >= 0) actions.push({ op: SPAWN_DUP2, a: stdout, b: 1 });
    // Only fds above 2 are closed in the child: a pipe end that landed on 0 or 1 is still reachable
    // by its original number, so closing by value would undo the `dup2` just installed.
    for (const p of pipes) {
      if (p.rfd > 2) actions.push({ op: SPAWN_CLOSE, a: p.rfd });
      if (p.wfd > 2) actions.push({ op: SPAWN_CLOSE, a: p.wfd });
    }
    for (const fd of red.opened) if (fd > 2) actions.push({ op: SPAWN_CLOSE, a: fd });

    const pid = env.proc.spawn(program, words, actions);
    if (pid < 0) {
      // 127 for a program that is not there, 126 for one that could not be run. `-ENOENT`, never a
      // literal: this errno space is WASI's, where ENOENT is 44, so `-2` classifies everything 126.
      fail(std.complainErrno(env, words[0], null, pid, pid === -ENOENT ? 127 : 126));
      return;
    }
    children.push(pid);
    // The group is the first child's pid, set from the shell because the child may already be
    // running. A child left in the shell's own group would make the shell's group the terminal's
    // foreground group below, so the return is checked.
    const grouped = env.proc.setpgid(pid, children[0]);
    if (grouped < 0) {
      std.warn(env, `${NAME}: setpgid ${pid}: ${std.errnoName(grouped)}`);
    }
  }
}

function buildJob(sh, children, line) {
  return {
    id: sh.nextJob,
    pgid: children[0],
    pids: children,
    reaped: children.map(() => null),
    line,
    done: false,
    reported: false,
    how: "Running",
  };
}

/** A backgrounded pipeline: recorded, announced, not waited for. `$!` is the last stage's pid. */
function startBackground(sh, job, children, line) {
  sh.nextJob += 1;
  sh.jobs.push(job);
  sh.lastBg = children[children.length - 1];
  sh.env.std.say(sh.env, `[${job.id}] ${sh.lastBg}\n`);
  pushTrace(sh, { line, pids: children, pgid: job.pgid, background: true });
  return 0;
}

/** A foreground pipeline: the terminal's foreground group, the wait, and the terminal back on every
 *  path — a shell reading its next line without it is a background process on a terminal. */
function runForeground(sh, job, children, line) {
  const env = sh.env;
  if (sh.tty >= 0) env.tty.setPgrp(sh.tty, job.pgid);
  try {
    const status = waitJob(sh, job);
    pushTrace(sh, { line, pids: children, pgid: job.pgid, status, background: false });
    return status;
  } finally {
    if (sh.tty >= 0) env.tty.setPgrp(sh.tty, sh.pgid);
  }
}

/** A single builtin, with its redirections applied to this process and then undone in a `finally`:
 *  a builtin that threw with stdout still on a file would send every later prompt into that file. */
function runBuiltinStage(sh, stage, words) {
  const env = sh.env;
  const red = openRedirections(sh, stage);
  if (red.error) return env.std.complain(env, NAME, null, red.error, 1);
  const saved = [];
  /** Point `fd` at `to`, remembering what was there; false if the save failed. fd 0 is guaranteed by
   *  `ensureStdin` and 1 and 2 by `spawn`, so a negative return is a failed `dup`, never a closed
   *  fd — treating it as closed would leave the shell with no stdout at all. */
  const point = (fd, to) => {
    const copy = env.fs.dup(fd);
    if (copy < 0) return false;
    saved.push([fd, copy]);
    env.fs.dup2(to, fd);
    return true;
  };
  try {
    if (red.stdin >= 0 && !point(0, red.stdin)) {
      return env.std.complain(env, NAME, words[0], "cannot save fd 0 for a redirection", 1);
    }
    if (red.stdout >= 0 && !point(1, red.stdout)) {
      return env.std.complain(env, NAME, words[0], "cannot save fd 1 for a redirection", 1);
    }
    return BUILTINS[words[0]](sh, words.slice(1));
  } finally {
    for (const [fd, copy] of saved) {
      env.fs.dup2(copy, fd);
      env.fs.close(copy);
    }
    for (const fd of red.opened) env.fs.close(fd);
  }
}

/** Run one line of input. Returns the status, and never throws for anything a user can type. */
function runLine(sh, line) {
  const env = sh.env;
  if (!line.trim()) return sh.status;
  let parsed;
  try {
    parsed = env.shlex.parse(line);
  } catch (error) {
    env.std.warn(env, `${NAME}: ${error.message}`);
    sh.status = 2;
    return sh.status;
  }
  if (!parsed.stages.length) return sh.status;
  try {
    sh.status = runPipeline(sh, parsed.stages, parsed.background, line.trim());
  } catch (error) {
    if (error instanceof ShellError) {
      env.std.warn(env, `${NAME}: ${error.message}`);
      sh.status = 1;
    } else if (error && (error.name === "UsageError"
        || error.constructor.name === "UsageError")) {
      /* A UsageError from expansion rather than parsing: `echo ${}` is four characters a user can
       * type, and without this branch it is reported as a shell defect with exit 70. `instanceof`
       * is unusable: `shlex` arrives through `env`, so a second module instance makes it false. */
      env.std.warn(env, `${NAME}: ${error.message}`);
      sh.status = 2;
    } else {
      // A throw that is not a ShellError is a defect in this program, reported as one.
      env.std.warn(env, `${NAME}: internal error: ${(error && error.stack) || error}`);
      sh.status = 70;
    }
  }
  return sh.status;
}

function prompt(sh) {
  const cwd = sh.cwd === sh.home ? "~" : sh.cwd;
  return `${cwd}$ `;
}

/**
 * Write the prompt, retrying once past an -EINTR. One signal costs two -EINTRs on this ABI
 * (constraint 131): the second lands here, so without the retry Ctrl-C at a prompt prints no new
 * prompt at all. One retry is exactly enough, because the libos entry check clears what it reports.
 */
function writePrompt(sh) {
  const r = sh.env.std.say(sh.env, prompt(sh));
  if (r !== -EINTR) return r;
  return sh.env.std.say(sh.env, prompt(sh));
}

/* ------------------------------------------------------------------------------------------------
   THE LINE EDITOR. `sh` owns echo and editing while — and only while — it is reading a line.

   WHY IT HAS TO EXIST AT ALL. Tab is byte 9 (`bytesForKey` in `src/wm/terminal.mjs`) and in
   canonical mode `src/kernel/pty.mjs` buffers byte 9 into the pending line as ordinary data. So the
   shell is handed the Tab only after Enter, by which time completion is a command nobody can run:
   measured, `ls Desk` + Tab + Enter printed `ls: Desk: ENOENT` with a literal tab on the screen.
   Seeing a Tab AS IT IS TYPED means reading unbuffered, and reading unbuffered means ICANON off.

   ICANON AND ECHO, AND ISIG STAYS ON. Turning off ICANON takes VERASE, VKILL and VEOF away from the
   discipline, so this editor implements them — and reads the bytes OUT OF THE PTY'S OWN `cc` rather
   than restating 127, 21 and 4, so a caller that changed `cc` cannot find the shell disagreeing
   with the discipline about which key erases. ECHO goes off because the discipline would echo the
   Tab and the completion both. ISIG is deliberately LEFT ON: Ctrl-C must keep reaching
   `WinMgr.signalGroup` through the discipline, which is the one path that interrupts a parked
   read — and `src/kernel/pty.mjs`'s ISIG branch is also what puts `^C` and a fresh line on screen.

   THE DRAWING VOCABULARY IS FOUR BYTES. `src/wm/terminal.mjs` understands text, `\r`, `\n` and the
   destructive erase `\b` space `\b`, and parses no escape sequence — it would render one as glyphs.
   That is the whole reason there is no cursor movement within the line here: there is no sequence to
   move it with, and inventing one means a parser in the widget.
   ------------------------------------------------------------------------------------------------ */

/** Enter. `bytesForKey` sends LINE FEED for the key, because the discipline commits a canonical line
 *  on 10 and implements no ICRNL; CR is accepted as well, because a byte written into the master by
 *  something other than that widget may carry either and a prompt that ignored it would hang. */
const LF = 10;
const CR = 13;
/** Tab — the one byte this editor claims that the termios `cc` array has no slot for, because
 *  completion is a SHELL policy and not a line-discipline function. There is no `VTAB` to read. */
const TAB = 9;
/** The destructive erase, and the newline the discipline writes for the same reasons. */
const ERASE_SEQ = [8, 32, 8];
const CRLF = [CR, LF];

/**
 * The caret form of a control byte: `^` + (b + 64), so VINTR 3 is `^C`.
 *
 * A SECOND COPY OF THE EXPRESSION IN `src/kernel/pty.mjs`'s ISIG BRANCH, AND IT IS NOT AVOIDABLE
 * TODAY. With ECHO off that branch draws nothing, so in raw mode the cancel marker a reader was
 * just given has exactly one producer left and it is this one — leaving ECHO on instead would
 * double every character the editor draws. The one definition belongs in `src/abi.mjs`, which is
 * the only module both the kernel and a process may import; `PROGRAM_IMPORTS` in
 * `src/kernel/exec.mjs` is that allowlist and a program importing `src/kernel/pty.mjs` answers
 * -ENOEXEC. Until the row moves, `bench/m30-term/ctrlc.py`'s control patches BOTH sites, which is
 * what keeps a world with no caret from being half a world.
 */
const caretOf = (b) => [94, (b + 64) & 0xff];

/** A bound on one typed line, so input with no newline in it cannot make this process allocate
 *  without limit. Read by BOTH input paths, because they are one rule about one shell. */
const MAX_LINE = 1024 * 1024;

/**
 * HOW MANY LINES THE UP ARROW CAN REACH BACK THROUGH.
 *
 * A bound and not a tuning: history lives in this process's memory and a shell left open all day
 * would otherwise grow one entry per command for ever. 200 is bash's own `HISTSIZE` default
 * <https://www.gnu.org/software/bash/manual/bash.html#index-HISTSIZE>, cited rather than chosen —
 * a figure measured on this machine would be this machine's typing, not a reader's.
 *
 * IT IS NOT WRITTEN TO A FILE. There is no `.bash_history` here: the session tree would have to be
 * opened, written and fsynced per command, and the one reader of that file would be the shell that
 * wrote it. A reader who wants a command kept puts it in a script.
 */
export const MAX_HISTORY = 200;

const ENC = new TextEncoder();

/** Bytes straight at the terminal, retrying once past an -EINTR for `writePrompt`'s reason
 *  (constraint 131). */
function echoBytes(sh, bytes) {
  const buf = new Uint8Array(bytes);
  return sh.env.std.unInterrupted(() => sh.env.write(1, buf));
}

/**
 * Take ICANON and ECHO off fd 0 and answer the termios that was there, or a negative errno.
 */
function ownTerminal(sh) {
  const had = sh.env.tty.get(sh.tty);
  if (typeof had !== "object") return had;
  const next = { ...had, cc: had.cc.slice() };
  next.lflag = had.lflag & ~(ICANON | ECHO);
  const set = sh.env.tty.set(sh.tty, next);
  if (set < 0) return set;
  return had;
}

/**
 * Hand the terminal back exactly as it was found.
 *
 * THIS IS WHAT KEEPS A CHILD OUT OF RAW MODE, and it is the defect to design against rather than to
 * discover: a termios belongs to the PTY and not to the process, so a shell that spawned anything
 * while ICANON was off would hand every program after it a terminal with no line discipline and no
 * echo — `cat` with an invisible prompt, `editor` reading one byte at a time. `rawLine` restores in
 * a `finally`, so a throw on the completion path cannot leave it off either.
 */
function releaseTerminal(sh, had) {
  if (typeof had !== "object") return 0;
  const r = sh.env.tty.set(sh.tty, had);
  /* A FAILED RESTORE IS SAID OUT LOUD, because its only other symptom is the NEXT program behaving
   * strangely — `cat` reading one byte at a time with nothing on screen — which names neither this
   * call nor this shell. A swallowed failure here is the defect `releaseTerminal` exists to stop. */
  if (r < 0) {
    sh.env.std.warn(sh.env,
      `${NAME}: could not restore the terminal: ${sh.env.std.errnoName(r)}`);
  }
  return r;
}

/**
 * Tab: replace the word under the cursor with as much as the candidates agree on.
 *
 * THE WORD IS REPLACED WHOLE, INCLUDING AN EXPANDED `~`, and that is the narrow choice rather than
 * an oversight: `shlex.complete` answers candidates against the EXPANDED path, so `ls ~/Desk`
 * completes to `ls /home/nchafy/Desktop/`. Keeping the `~` would mean re-folding the home prefix
 * back into the answer here — a second place that knows what `~` means, which `sh.home` already is.
 */
function completeWord(sh, text) {
  const r = sh.env.shlex.complete(text, completionCtx(sh));
  const common = commonPrefix(r.matches);
  // `shlex.complete` derives `prefix` as the trailing run after the last separator, so it is always
  // a suffix of `text` and this arithmetic cannot cut into the word before it.
  const kept = text.slice(0, text.length - r.prefix.length);
  if (!r.matches.length || kept + common === text) {
    return { text, moved: false, matches: r.matches };
  }
  return { text: kept + common, moved: true, matches: r.matches };
}

/**
 * KEEP A LINE FOR THE UP ARROW.
 *
 * TWO LINES ARE REFUSED AND BOTH REFUSALS ARE BASH'S. A blank line is nothing to recall, and a
 * repeat of the line already at the end would make the arrow walk through a reader's own
 * repetitions one press at a time (`HISTCONTROL=ignoredups`
 * <https://www.gnu.org/software/bash/manual/bash.html#index-HISTCONTROL>).
 *
 * THE DROP IS FROM THE FRONT. The oldest line is the one a reader is least likely to want, and the
 * alternative — refusing to record once full — makes a long session's history frozen at its start.
 */
export function remember(sh, line) {
  const kept = String(line);
  if (!kept.trim()) return;
  if (sh.history.length && sh.history[sh.history.length - 1] === kept) return;
  sh.history.push(kept);
  if (sh.history.length > MAX_HISTORY) sh.history.splice(0, sh.history.length - MAX_HISTORY);
}

/**
 * ONE STEP THROUGH THE HISTORY, as arithmetic: `{at, text, draft}`, or `null` for a step that goes
 * nowhere.
 *
 * `at` IS AN INDEX THAT MAY REACH `history.length`, and that slot is the LIVE LINE rather than a
 * command — which is what makes the last Down give a reader their half-typed line back instead of
 * the oldest command or an empty prompt. Past either end is a no-op and NOT a wrap: a reader
 * holding Up at the top of the list would otherwise be dropped at the bottom of it.
 *
 * `draft` IS CARRIED THROUGH rather than written by this function, because the caller's copy is the
 * one the next step reads and a pure function cannot assign it. It is captured on the step that
 * LEAVES the live slot and on no other, so walking up three and back down three returns the
 * original text and not the first command walked past.
 *
 * AN EMPTY DRAFT IS A DRAFT. `null` means "none was ever taken", which is why the fallback is `""`
 * rather than the caller's text: a reader who pressed Up at an empty prompt must come back to an
 * empty prompt.
 */
export function historyStep(history, at, draft, step, typed) {
  const next = (at | 0) + (step | 0);
  if (next < 0 || next > history.length) return null;
  const keep = at === history.length ? String(typed) : draft;
  return {
    at: next,
    text: next === history.length ? (keep === null || keep === undefined ? "" : keep) : history[next],
    draft: keep,
  };
}

/**
 * One line, typed. Answers `{line}`, or `{eof: true}`, or `{intr: true}` for a signal.
 *
 * -EINTR IS A NORMAL RETURN AND NOT AN ERROR (constraint 131): `unInterrupted` absorbs the second
 * of the two a single signal costs, and a third means the signal arrived while this call was being
 * entered — the half-typed line is discarded and the caller re-prompts, which is what the canonical
 * path already does. Without this a Ctrl-C would end the editor instead of the line.
 */
function rawLine(sh) {
  const env = sh.env;
  const had = ownTerminal(sh);
  if (typeof had !== "object") {
    /* THE SHELL COULD NOT TAKE THE TERMINAL, said once and with the errno by name. The cooked path
     * below still works — it is what every non-interactive shell uses — so this degrades to a
     * prompt with no completion rather than to a shell that will not read. */
    env.std.warn(env, `${NAME}: cannot take the terminal: ${env.std.errnoName(had)}`
      + "; Tab completion is off");
    sh.edit = false;
    return { intr: true };
  }
  const erase = had.cc[VERASE];
  const kill = had.cc[VKILL];
  const eofByte = had.cc[VEOF];
  const buf = new Uint8Array(64);
  const dec = new TextDecoder();
  let text = "";
  let tabs = 0;
  /* WHERE THE UP ARROW HAS WALKED TO, as an index into `sh.history`. It starts PAST THE END, which
   * is the position meaning "the line being typed" — so the first Up lands on the last command and
   * the walk needs no separate "have we started" flag. Per call and not per shell: a reader who
   * abandons a line and gets a new prompt starts from the end again, as bash does. */
  let histAt = sh.history.length;
  /* The half-typed line the first Up replaced, so the last Down can put it back. `null` until
   * there is one, which is distinguishable from an empty draft — a reader who pressed Up at an
   * empty prompt and walked back down must be given the empty line and not the last command. */
  let draft = null;
  /* THE ESCAPE SEQUENCE BEING READ: 0 for none, 1 after ESC, 2 after CSI. A byte machine and not
   * a regexp, because a sequence can be split across two reads of the master — 64-byte reads and
   * a three-byte sequence, so the seam is reachable. */
  let esc = 0;
  const [ESC_B, CSI_OPEN] = env.std.CSI;

  /**
   * REDRAW THE LINE AS `next`, erasing what is on screen first.
   *
   * ONE ERASE PER CHARACTER AND NOT PER BYTE, which is `VERASE`'s rule above: the terminal advances
   * its column once per character, so a multi-byte character costs exactly one `ERASE_SEQ`.
   */
  const redraw = (next) => {
    for (let k = 0; k < text.length; k += 1) echoBytes(sh, ERASE_SEQ);
    text = next;
    if (text) echoBytes(sh, ENC.encode(text));
  };

  /** Up (-1) or Down (+1) through the history. Answers nothing; it redraws or it does not. The
   *  ARITHMETIC is `historyStep`'s, which is pure and asserted; this is the I/O around it. */
  const recall = (step) => {
    const got = historyStep(sh.history, histAt, draft, step, text);
    if (!got) return;
    histAt = got.at;
    draft = got.draft;
    redraw(got.text);
  };

  /**
   * ONE LINE OUT OF A BUFFER, AND WHATEVER CAME AFTER IT IS KEPT FOR THE NEXT PROMPT.
   *
   * MEASURED: returning at the first newline and letting the rest of the buffer fall on the floor
   * LOSES THOSE COMMANDS SILENTLY. `echo a1\necho a2\necho a3\n` as one burst ran a1, ran a2, and
   * never ran a3 — with every character of a3 on screen, which is the worst available picture: the
   * reader can see the command they typed and no sign that it did not run.
   */
  const commit = (bytes, from) => {
    sh.pending = from < bytes.length ? bytes.slice(from) : null;
    return { line: text };
  };

  /** One byte of input. A result ends the line; `null` means keep reading. */
  const feed = (bytes, i) => {
    const b = bytes[i];
    /* ---- AN ESCAPE SEQUENCE, CONSUMED WHOLE -------------------------------------------------
     *
     * BEFORE EVERY OTHER TEST, because the bytes inside one are ORDINARY CHARACTERS: the `[` and
     * the `A` of an up arrow are printable, so a parser that ran after the printable branch would
     * type `[A` into the line it was meant to recall.
     *
     * A BYTE THAT IS NOT `[` AFTER ESC FALLS THROUGH RATHER THAN BEING EATEN. Escape is a real key
     * on this keyboard (`bytesForKey` sends 27 for it), so a reader who presses it and then types
     * would otherwise lose the character after it — the sequence is abandoned and the byte is
     * offered to the rest of this function, which is where a lone ESC was already dropped.
     *
     * THE PARAMETER BYTES ARE CONSUMED AND NOT READ. `term` sends no parameters, and a sequence
     * from anything else that does is still swallowed rather than typed, which is the whole of what
     * this reader owes it. */
    if (esc === 1) {
      esc = 0;
      if (b === CSI_OPEN) { esc = 2; return null; }
    } else if (esc === 2) {
      // 0x30..0x3f are ECMA-48's parameter bytes; anything from 0x40 up is the final byte.
      if (b >= 0x30 && b <= 0x3f) return null;
      esc = 0;
      const sym = env.std.keysymForCsiFinal(b);
      if (sym === WKEY_UP) recall(-1);
      else if (sym === WKEY_DOWN) recall(1);
      return null;
    }
    if (b === ESC_B) { esc = 1; return null; }
    if (b !== TAB) tabs = 0;
    if (b === LF || b === CR) {
      echoBytes(sh, CRLF);
      return commit(bytes, i + 1);
    }
    if (b === erase) {
      /* A WHOLE CHARACTER AND NOT A BYTE. `text` is decoded, so one slice drops the code point a
       * reader sees; the terminal advances its column once per character too, so exactly one erase
       * sequence puts the cursor back where it was. */
      if (text) {
        text = text.slice(0, -1);
        echoBytes(sh, ERASE_SEQ);
      }
      return null;
    }
    if (b === kill) {
      for (let k = 0; k < text.length; k += 1) echoBytes(sh, ERASE_SEQ);
      text = "";
      return null;
    }
    if (b === eofByte) {
      /* ^D. AN EMPTY LINE IS END OF INPUT AND A TYPED ONE IS DELIVERED AS IT STANDS, which is the
       * discipline's own rule (`src/kernel/pty.mjs`'s VEOF branch calls `#commitLine`) and not
       * readline's — readline makes ^D a forward delete, and this editor has no cursor to delete
       * at. Ignoring it instead would REMOVE something the cooked prompt did: measured, `echo dee`
       * then ^D then `echo after` ran `echo deeecho after`. The CR LF is this editor's addition:
       * the discipline echoed nothing here, so a command's output began in the middle of the line
       * a reader had just typed. */
      if (!text) return { eof: true };
      echoBytes(sh, CRLF);
      return commit(bytes, i + 1);
    }
    if (b === TAB) {
      tabs += 1;
      const got = completeWord(sh, text);
      if (got.moved) {
        /* REDRAWN FROM WHERE THE TWO LINES DIVERGE, and that is not the same as appending.
         * A completion usually only ADDS — `ls Desk` to `ls Desktop/` shares the whole typed
         * line — but an expanded `~` REPLACES: `ls ~/Desk` becomes `ls /home/nchafy/Desktop/`,
         * which shares only `ls `. Appending there would draw `ls ~/Desk/home/nchafy/Desktop/`,
         * a path that is not what the shell would run. */
        const shared = commonPrefix([text, got.text]).length;
        for (let k = text.length; k > shared; k -= 1) echoBytes(sh, ERASE_SEQ);
        echoBytes(sh, ENC.encode(got.text.slice(shared)));
        text = got.text;
        tabs = 0;
      } else if (tabs > 1 && got.matches.length > 1) {
        // The SECOND Tab on an ambiguous word: list, then put the reader back where they were.
        echoBytes(sh, CRLF);
        sayMatches(sh, got.matches);
        writePrompt(sh);
        echoBytes(sh, ENC.encode(text));
      }
      return null;
    }
    // Any other control byte is dropped rather than echoed: the widget renders no escape
    // sequence, so an Escape or a stray C0 byte on screen is a glyph the reader cannot erase.
    if (b < 32) return null;
    /* THE BOUND IS UNREACHABLE THROUGH A KEYBOARD AND IS NOT A DIAGNOSTIC, which is why it is
     * silent where the cooked path below warns. That path reads a FILE and an unterminated one is
     * a real input; here the only writer is a terminal whose input ring is `PTY_INPUT_BYTES`, so
     * this exists only so a master writing a megabyte with no newline in it cannot grow this
     * string without limit. A message per dropped byte would be the flood. */
    if (text.length >= MAX_LINE) return null;
    // A multi-byte character yields "" until its last byte, and the terminal's own decoder is
    // streaming as well, so echoing the raw byte is right either way.
    text += dec.decode(bytes.subarray(i, i + 1), { stream: true });
    echoBytes(sh, [b]);
    return null;
  };

  try {
    for (let guard = 0; guard < MAX_LINE; guard += 1) {
      /* TYPED-AHEAD BYTES FIRST AND ONLY THEN A READ, or a line already in hand would sit waiting
       * behind a keystroke that may never come. */
      let bytes = sh.pending;
      if (bytes && bytes.length) {
        sh.pending = null;
      } else {
        const n = env.std.unInterrupted(() => env.fs.read(sh.tty, buf, 0, buf.length));
        // 0 is the master closing. A half-typed line is still a line, as the cooked path treats it.
        if (n === 0) return text ? { line: text } : { eof: true };
        if (n === -EINTR) {
          /* THE CANCEL MARKER IS THIS EDITOR'S IN RAW MODE. `src/kernel/pty.mjs`'s ISIG branch
           * draws `^C` and a fresh line, and it is gated on ECHO — which this function has just
           * turned off, so without these two bytes a cancelled line keeps the abandoned text on
           * screen with the next prompt glued to it: the picture `bench/m30-term/ctrlc.py` refuses.
           *
           * VINTR IS THE ONLY SIGNAL THAT CAN LAND HERE, so the letter is derivable. SIGQUIT and
           * SIGTSTP are both `SIG_IGN` for this shell (see `run`), and an ignored signal does not
           * interrupt a parked read — the same fact constraint 130's comment rests on.
           *
           * TYPED-AHEAD LINES ARE DROPPED WITH THE SIGNAL, as the discipline drops its pending
           * line: a reader who cancels does not mean "and then run the three I queued". */
          sh.pending = null;
          echoBytes(sh, [...caretOf(had.cc[VINTR]), ...CRLF]);
          return { intr: true };
        }
        if (n < 0) {
          env.std.warn(env, `${NAME}: read: ${env.std.errnoName(n)}`);
          return { eof: true };
        }
        bytes = buf.subarray(0, n);
      }
      for (let i = 0; i < bytes.length; i += 1) {
        const got = feed(bytes, i);
        if (got) return got;
      }
    }
    return { line: text };
  } finally {
    releaseTerminal(sh, had);
  }
}

/**
 * The read loop: a prompt, a line, a pipeline.
 *
 * It must buffer a partial line, because this loop also reads a script and `cat script | sh` has a
 * pipe on fd 0 with no line discipline: splitting each 4096-byte read on newlines tears a line at
 * the seam and runs both halves. The decoder is per-loop with `{stream: true}`, so a character
 * split across two reads decodes once. `MAX_LINE` bounds `rest` rather than the file, so input with
 * no newline in it cannot make this process allocate without limit.
 */
function interactive(sh) {
  const env = sh.env;
  const buf = new Uint8Array(4096);
  const dec = new TextDecoder();
  let rest = "";
  for (let i = 0; i < MAX_LINES && !sh.exiting; i += 1) {
    reapJobs(sh);
    // Finished jobs are announced before the prompt is painted, not after.
    for (const job of sh.jobs) {
      if (!job.done || job.reported) continue;
      job.reported = true;
      env.std.say(env, `[${job.id}] ${job.how}\t${job.line}\n`);
    }
    sh.jobs = sh.jobs.filter((j) => !j.done);
    // A prompt only when somebody is there to read it (constraint 132). `sh.tty` is `isatty(0)`,
    // asked once at startup.
    if (sh.tty >= 0) writePrompt(sh);
    if (sh.edit) {
      const got = rawLine(sh);
      if (got.eof) break;
      // A signal discarded the half-typed line; `rawLine` has already drawn the caret and the
      // newline, so the next prompt starts clean.
      if (got.intr) continue;
      /* REMEMBERED BEFORE IT RUNS, so a command that hangs or kills this shell is still the one
       * the next prompt's Up arrow offers. Only the EDITED path records: the cooked path is a
       * pipe or a script, where there is no arrow key and nothing to recall into. */
      remember(sh, got.line);
      if (!sh.exiting) runLine(sh, got.line);
      continue;
    }
    const n = env.fs.read(0, buf, 0, buf.length);
    // 0 is end of input — the terminal closed, or Ctrl-D — and is not an error.
    if (n === 0) {
      rest += dec.decode();
      if (rest.trim() && !sh.exiting) runLine(sh, rest);
      break;
    }
    if (n < 0) {
      if (n === -EINTR) {
        // A signal discards the half-typed line.
        rest = "";
        continue;
      }
      env.std.warn(env, `${NAME}: read: ${env.std.errnoName(n)}`);
      break;
    }
    rest += dec.decode(buf.subarray(0, n), { stream: true });
    if (rest.length > MAX_LINE) {
      env.std.warn(env, `${NAME}: a line longer than ${MAX_LINE} bytes was discarded`);
      rest = "";
      continue;
    }
    let cut = rest.indexOf("\n");
    while (cut >= 0 && !sh.exiting) {
      const line = rest.slice(0, cut);
      rest = rest.slice(cut + 1);
      runLine(sh, line);
      cut = rest.indexOf("\n");
    }
  }
  return sh.status;
}

/**
 * This process must hold fd 0 before it calls `pipe2`. Constraint 94: `spawn` leaves 0 unopened and
 * `fds.add` hands out the lowest free fd, so `pipe2` would return 0 as its read end and a pipeline
 * wired on the convention that 0 is stdin runs backwards. A `-c` shell with no stdin lands here.
 */
function ensureStdin(env) {
  const probe = env.fs.fstat(0);
  if (typeof probe === "object") return 0;
  /* `/dev/null`, not `/dev/zero`: `/dev/zero` is a finite 256-byte file here
   * (src/kernel/devfs.mjs), so `sh -c "wc -c"` would print 256 where it must print 0. */
  const fd = env.fs.open("/dev/null", O_RDONLY);
  // Fatal to the shell: with fd 0 free the first pipeline is wired backwards, which surfaces as a
  // hang somewhere else entirely.
  if (fd < 0) return fd;
  if (fd > 0) env.fs.close(fd);
  return fd;
}

export function run(env) {
  const sh = makeSession(env);
  const stdin = ensureStdin(env);
  if (stdin < 0) {
    return {
      exit: env.std.complain(env, NAME, "/dev/null",
        `cannot hold fd 0: ${env.std.errnoName(stdin)}`, 1),
    };
  }
  /* AN INTERACTIVE SHELL STARTS IN ITS HOME, which is what every terminal on every Unix does and
   * what makes the `~` in the prompt mean something. The process inherits its parent's cwd — the
   * root of the tree — so without this a reader opens a terminal standing in a directory holding
   * only mount points, a read-only `/usr`, `/proc` and `/dev`.
   *
   * A FAILURE IS NOT FATAL AND IS NOT SILENT. On a volume whose seed never ran, `sessionDir`
   * already answered the read-only base, and if even that is unreachable the shell stays where it
   * started rather than refusing to open: a terminal that will not start is worse than one in the
   * wrong directory. `cwd` is then read back from the kernel, so the prompt shows where the shell
   * actually is and never where it meant to be.
   *
   * `-c` SHELLS ARE INCLUDED DELIBERATELY. `$HOME` is theirs too, and a `-c` shell that ran in a
   * different directory from an interactive one would make a script's relative path depend on how
   * it was invoked. */
  const landed = env.fs.chdir(sh.home);
  if (landed < 0) sh.homeWhy = `chdir ${sh.home}: ${env.std.errnoName(landed)}`;
  sh.cwd = readCwd(sh);
  sh.vars.PWD = sh.cwd;
  if (sh.vars.HOME === undefined) sh.vars.HOME = sh.home;
  sh.pgid = env.proc.getpgid(0);

  /* Constraint 130: a shell must not die of the keystroke it exists to forward. SIGINT is handled
   * rather than ignored, because an ignored signal does not interrupt the parked `read` and the
   * half-typed line stays in the buffer. ^Z is ignored because there is no job suspension here, so
   * SIG_DFL would stop a shell nothing can resume. */
  sh.dispositions = {
    SIGINT: env.proc.sigaction(SIGINT, SIG_HANDLE),
    SIGQUIT: env.proc.sigaction(SIGQUIT, SIG_IGN),
    SIGTSTP: env.proc.sigaction(SIGTSTP, SIG_IGN),
  };
  // `tty_get` answering ENOTTY is `isatty()`: a `-c` shell on a pipe must not call `tcsetpgrp`.
  sh.tty = typeof env.tty.get(0) === "object" ? 0 : -1;
  /* A TERMINAL IS WHAT MAKES A LINE EDITOR POSSIBLE, and `tty_get` having just answered a record is
   * the whole test: ICANON and ECHO are pty state, so there is nothing to turn off on a pipe. */
  sh.edit = sh.tty >= 0;

  const args = (env.argv || []).slice(1);
  if (args[0] === "-c") {
    if (args.length < 2) {
      return { exit: env.std.complain(env, NAME, "-c", "needs a line to run", 2) };
    }
    const line = args.slice(1).join(" ");
    const status = runLine(sh, line);
    return { exit: status & 0xff, status, trace: sh.trace, cwd: sh.cwd };
  }
  if (args.length) {
    return {
      exit: env.std.complain(env, NAME, null, "usage: sh [-c line]", 2),
    };
  }
  const status = interactive(sh);
  return { exit: status & 0xff, status, trace: sh.trace, cwd: sh.cwd };
}

