// `/usr`: a read-only filesystem whose bytes come from a provider. THE MOUNT IS ATOMIC — every
// object is read by range at boot and only then is the filesystem built, so a provider at a 404
// fails the mount loudly instead of serving an empty `/usr` (MILESTONES.md M3, control 2). So
// `/usr` costs its whole size in memory, which is not a design for a large read-only volume.

import { SynthFS, relParts } from "./synth.mjs";
import { DIR, FILE, FsError } from "../fs/vfs.mjs";
import { probeProvider, readRange, PROBE, PROVIDERS } from "./providers.mjs";

/**
 * The mode a row gets when it does not name one: read and EXECUTE, no write.
 *
 * THE X BIT IS WHAT MAKES `/usr/bin` RUNNABLE. `SYS_spawn` asks for execute permission
 * (`src/kernel/exec.mjs`), so a row without it cannot be run — which is exactly right for a data
 * file and exactly wrong for a program. A 0o555 PNG or text file is spawnable, and spawning one
 * evaluates its bytes as a module.
 */
const DEFAULT_MODE = 0o555;

/** A data file: readable, NOT executable. `spawn` on one is -EACCES, which is the refusal
 *  `USR_ENTRIES` promises for a file that is not a program. */
export const DATA_MODE = 0o444;

/**
 * The committed `/usr` layout: a name in the mount, and the provider path it comes from. A new
 * file is a row here and nothing below.
 *
 * A NEW SUBJECT IS A TOP-LEVEL DIRECTORY AND NEVER A ROW UNDER `share/`, and the reason is
 * measured: a row added under `/usr/share` SHIFTS that directory's listing, `www/m10.html` drags a
 * file out of it BY NAME and `www/m23.html` reads a thumbnail's pixels out of it BY CELL INDEX
 * (docs/DECISIONS.md D44). Directories sort first, so one new directory moves every
 * file below it. `doc/` and `icons/` are the two departures from FHS this buys; `src/libos/std.mjs`'s
 * `DOC_DIR` and `ICON_ART_DIR` carry each one where a reader meets it.
 */
export const USR_ENTRIES = Object.freeze([
  Object.freeze({ name: "lib/syscall.mjs", path: "src/libos/syscall.mjs" }),
  Object.freeze({ name: "lib/process.mjs", path: "src/libos/process.mjs" }),
  Object.freeze({ name: "include/abi.mjs", path: "src/abi.mjs" }),
  // THE MOUNT NAME HAS NO EXTENSION and the provider path does: `ls` must not require knowing the
  // implementation language. Mode comes from the mount: 0o555 for a PROGRAM and 0o444 for a DATA
  // FILE, which is what makes `SYS_spawn`'s execute check (src/kernel/exec.mjs) pass here and fail
  // on the `share/` rows below.
  Object.freeze({ name: "bin/sh", path: "src/bin/sh.mjs" }),
  Object.freeze({ name: "bin/ls", path: "src/bin/ls.mjs" }),
  Object.freeze({ name: "bin/cat", path: "src/bin/cat.mjs" }),
  Object.freeze({ name: "bin/echo", path: "src/bin/echo.mjs" }),
  Object.freeze({ name: "bin/wc", path: "src/bin/wc.mjs" }),
  Object.freeze({ name: "bin/head", path: "src/bin/head.mjs" }),
  Object.freeze({ name: "bin/grep", path: "src/bin/grep.mjs" }),
  Object.freeze({ name: "bin/sleep", path: "src/bin/sleep.mjs" }),
  Object.freeze({ name: "bin/kill", path: "src/bin/kill.mjs" }),
  Object.freeze({ name: "bin/ps", path: "src/bin/ps.mjs" }),
  Object.freeze({ name: "bin/true", path: "src/bin/true.mjs" }),
  Object.freeze({ name: "bin/mkdir", path: "src/bin/mkdir.mjs" }),
  Object.freeze({ name: "bin/rmdir", path: "src/bin/rmdir.mjs" }),
  Object.freeze({ name: "bin/rm", path: "src/bin/rm.mjs" }),
  Object.freeze({ name: "bin/cp", path: "src/bin/cp.mjs" }),
  Object.freeze({ name: "bin/mv", path: "src/bin/mv.mjs" }),
  Object.freeze({ name: "bin/touch", path: "src/bin/touch.mjs" }),
  Object.freeze({ name: "bin/oldhome", path: "src/bin/oldhome.mjs" }),
  Object.freeze({ name: "bin/pkg", path: "src/bin/pkg.mjs" }),
  Object.freeze({ name: "bin/pwd", path: "src/bin/pwd.mjs" }),
  Object.freeze({ name: "bin/stat", path: "src/bin/stat.mjs" }),
  Object.freeze({ name: "bin/df", path: "src/bin/df.mjs" }),
  Object.freeze({ name: "bin/tail", path: "src/bin/tail.mjs" }),
  Object.freeze({ name: "bin/sort", path: "src/bin/sort.mjs" }),
  Object.freeze({ name: "bin/uniq", path: "src/bin/uniq.mjs" }),
  Object.freeze({ name: "bin/top", path: "src/bin/top.mjs" }),
  /* THE SYSCALL STREAM, THE STRUCTURE EACH CALL TOUCHED, AND THE PRINCIPLE IT IS AN INSTANCE OF.
   * A userland client of `/dev/trace` and `/proc` with no privilege — the same files `cat` reads —
   * and that is the point of it being a program rather than a page: `docs/LEARNING-MODE.md` §1
   * claims these views PROVE the boundary, and a page cannot, because a page is not a process and
   * can be handed anything the host chooses. See `src/bin/xray.mjs`' header. */
  Object.freeze({ name: "bin/xray", path: "src/bin/xray.mjs" }),
  Object.freeze({ name: "bin/yes", path: "src/bin/yes.mjs" }),
  Object.freeze({ name: "bin/term", path: "src/bin/term.mjs" }),
  Object.freeze({ name: "bin/winopen", path: "src/bin/winopen.mjs" }),
  Object.freeze({ name: "bin/paint", path: "src/bin/paint.mjs" }),
  Object.freeze({ name: "bin/editor", path: "src/bin/editor.mjs" }),
  Object.freeze({ name: "bin/clip", path: "src/bin/clip.mjs" }),
  Object.freeze({ name: "bin/files", path: "src/bin/files.mjs" }),
  Object.freeze({ name: "bin/imgview", path: "src/bin/imgview.mjs" }),
  Object.freeze({ name: "bin/desktop", path: "src/bin/desktop.mjs" }),
  Object.freeze({ name: "bin/fbtest", path: "src/bin/fbtest.mjs" }),
  Object.freeze({ name: "bin/man", path: "src/bin/man.mjs" }),
  Object.freeze({ name: "share/logo.png", path: "src/share/logo.png", mode: DATA_MODE }),
  Object.freeze({ name: "share/logo.rgba", path: "src/share/logo.rgba", mode: DATA_MODE }),
  Object.freeze({ name: "share/readme.txt", path: "src/share/readme.txt", mode: DATA_MODE }),
  Object.freeze({
    name: "share/archives/hello_1.0-1.deb",
    path: "src/share/archives/hello_1.0-1.deb",
    mode: DATA_MODE,
  }),
  /* `doc/`: where a program's keys are written down, as files a reader can open.
   *
   * `std.DOC_DIR`/`docPathFor` is the other side of these paths, and the two cannot be one constant
   * for `HOME_DIR`'s reason: a process may not import kernel code. A row here is what installs a
   * page and `bin/man` is what finds it, so a `.txt` in `src/doc/` with no row below is a page
   * `man` reports as ENOENT however finished it is. `check_landing` pairs these rows against
   * `src/doc/` in both directions and against the `bin/` rows above: a page nobody can reach, and
   * a page about no program, are both otherwise silent. */
  Object.freeze({ name: "doc/cat.txt", path: "src/doc/cat.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/clip.txt", path: "src/doc/clip.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/cp.txt", path: "src/doc/cp.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/df.txt", path: "src/doc/df.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/echo.txt", path: "src/doc/echo.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/editor.txt", path: "src/doc/editor.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/files.txt", path: "src/doc/files.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/top.txt", path: "src/doc/top.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/xray.txt", path: "src/doc/xray.txt", mode: DATA_MODE }),
  /* `lessons/`: THE TEACHING CORPUS. A TOP-LEVEL DIRECTORY, WHICH IS THIS BLOCK'S OWN RULE, AND THE
   * FIRST DRAFT PUT IT UNDER `doc/` AND BROKE A CHECK — measured. `scripts/check.py`'s doc clause
   * walks EVERY `doc/` row, requires each to carry a `KEYS` block, derives a program name from the
   * filename and pairs the set against the programs whose source calls `docPathFor`. A lesson has
   * no keys and is not a program's help file, so twelve rows under `doc/` made that clause
   * Unmeasurable. `std.LESSON_DIR` is the reader's side of this path.
   *
   * AND `src/bin/xray.mjs` BUILDS ITS SYSCALL MAP FROM THESE
   * FILES rather than carrying a table. Each one names the calls it covers in a `calls:` field, so
   * a subject cannot come to disagree with the calls it claims — the same rule freedesktop applies
   * to a menu, where "Information about each application (menu item) is stored in a desktop entry"
   * and the listing is built from files on disk
   * (<http://specifications.freedesktop.org/menu/latest/>).
   *
   * SO ADDING A LESSON IS A FILE AND A ROW HERE, and nothing in any program. A row with no file
   * fails the mount loudly (`mountProvider` refuses the whole mount on one 404), which is the
   * intended alarm: a half-installed corpus would otherwise read as a program with fewer lessons.
   *
   * THEY ARE `DATA_MODE` FOR THE REASON THAT MODE EXISTS — a lesson is bytes a program reads, and
   * a 0o555 text file is spawnable, which would evaluate prose as a module.
   *
   * THE COST OF A NEW TOP-LEVEL DIRECTORY IS ONE SHIFTED LISTING AND IT IS PAID HERE: `/usr`'s own
   * listing gains `lessons` between `include` and `lib`, which `www/m19a.html`'s `BASE_DIRS`
   * asserts by name. That file is updated in this change. `/usr/share`'s listing — the one read by
   * NAME and by CELL INDEX (docs/DECISIONS.md D44) — is untouched, which is the listing the rule
   * above `USR_ENTRIES` is really about. */
  Object.freeze({
    name: "lessons/syscall-boundary.txt",
    path: "src/lessons/syscall-boundary.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/process-lifecycle.txt",
    path: "src/lessons/process-lifecycle.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/no-fork.txt", path: "src/lessons/no-fork.txt", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/file-descriptors.txt",
    path: "src/lessons/file-descriptors.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/the-namespace.txt",
    path: "src/lessons/the-namespace.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/durability.txt", path: "src/lessons/durability.txt", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/pipes-and-tty.txt",
    path: "src/lessons/pipes-and-tty.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/windows-are-files.txt",
    path: "src/lessons/windows-are-files.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/typed-transfer.txt",
    path: "src/lessons/typed-transfer.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/scheduling.txt", path: "src/lessons/scheduling.txt", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/virtual-memory.txt",
    path: "src/lessons/virtual-memory.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "lessons/the-trace-window.txt",
    path: "src/lessons/the-trace-window.txt",
    mode: DATA_MODE,
  }),
  Object.freeze({ name: "doc/man.txt", path: "src/doc/man.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/grep.txt", path: "src/doc/grep.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/head.txt", path: "src/doc/head.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/kill.txt", path: "src/doc/kill.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/ls.txt", path: "src/doc/ls.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/mkdir.txt", path: "src/doc/mkdir.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/mv.txt", path: "src/doc/mv.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/ps.txt", path: "src/doc/ps.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/pwd.txt", path: "src/doc/pwd.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/rm.txt", path: "src/doc/rm.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/rmdir.txt", path: "src/doc/rmdir.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/sleep.txt", path: "src/doc/sleep.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/sort.txt", path: "src/doc/sort.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/stat.txt", path: "src/doc/stat.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/tail.txt", path: "src/doc/tail.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/touch.txt", path: "src/doc/touch.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/true.txt", path: "src/doc/true.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/uniq.txt", path: "src/doc/uniq.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/wc.txt", path: "src/doc/wc.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/yes.txt", path: "src/doc/yes.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/desktop.txt", path: "src/doc/desktop.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/fbtest.txt", path: "src/doc/fbtest.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/imgview.txt", path: "src/doc/imgview.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/oldhome.txt", path: "src/doc/oldhome.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/paint.txt", path: "src/doc/paint.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/pkg.txt", path: "src/doc/pkg.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/sh.txt", path: "src/doc/sh.txt", mode: DATA_MODE }),
  Object.freeze({ name: "doc/term.txt", path: "src/doc/term.txt", mode: DATA_MODE }),
  /* `icons/`: THE ARTWORK, AND IT IS WHY A DESKTOP ICON IS A PICTURE RATHER THAN A RECTANGLE.
   *
   * A process draws by sending a display list and the display list has no path op, so
   * `src/wm/icons.mjs`'s SVG cannot be reached from inside `files` — and the desktop IS a `files`
   * process (D43). `DL_BLIT` names a data object made of a DECODED IMAGE (317, 319, D42), so the
   * artwork has to be a file in the base. `scripts/mkicons.py` is where the shapes live; the PNGs
   * are its output and `--check` is the drift gate, because a committed binary has no diff. */
  Object.freeze({ name: "icons/generic.png", path: "src/icons/generic.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/folder.png", path: "src/icons/folder.png", mode: DATA_MODE }),
  Object.freeze({
    name: "icons/text-x-generic.png", path: "src/icons/text-x-generic.png", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "icons/image-x-generic.png", path: "src/icons/image-x-generic.png", mode: DATA_MODE,
  }),
  Object.freeze({
    name: "icons/application-x-executable.png",
    path: "src/icons/application-x-executable.png",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "icons/utilities-terminal.png",
    path: "src/icons/utilities-terminal.png",
    mode: DATA_MODE,
  }),
  Object.freeze({ name: "icons/paint.png", path: "src/icons/paint.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/editor.png", path: "src/icons/editor.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/files.png", path: "src/icons/files.png", mode: DATA_MODE }),
  Object.freeze({ name: "icons/computer.png", path: "src/icons/computer.png", mode: DATA_MODE }),
  Object.freeze({
    name: "icons/user-trash.png", path: "src/icons/user-trash.png", mode: DATA_MODE,
  }),
]);

/**
 * `/etc`: HOST-SPECIFIC CONFIGURATION, AND TODAY IT HOLDS EXACTLY ONE THING — `skel`.
 *
 * FHS 3.0 requires `/etc` at the root ("Host-specific system configuration", hier(7),
 * <https://manpages.ubuntu.com/manpages/noble/man7/hier.7.html>) and Debian Policy §10.7.5 puts
 * skeleton files for a new account in `/etc/skel`
 * (<https://www.debian.org/doc/debian-policy/ch-files.html>).
 *
 * THE ROW NAMES ARE `skel/Desktop/*` because they are relative to the mount, and that is what
 * `scripts/check.py`'s `_landing_shortcuts` matches: `name: "skel/Desktop/..."` against this file's
 * whole text, not against `USR_ENTRIES`. `std.SKEL_DESKTOP_DIR` is the reader's side of the path.
 *
 * TWO ENTRIES, AND BOTH ARE LAUNCHERS. freedesktop reserves `.desktop` for a launcher — an `Exec=`
 * with arguments — while a shortcut to a LOCATION is a plain symlink, so `Computer` and `Home` are
 * symlinks made by `src/bin/desktop.mjs`'s `linkSkelDesktop` under the once-only `mkdir` gate.
 * **A SYMLINK COULD NOT BE A ROW HERE**, measured: `src/kernel/synth.mjs`'s `lstat` THROWS EIO on a
 * LINK node by design, and `src/kernel/seed.mjs`'s `walkBase` refuses the whole seed over anything
 * that is neither a directory nor a regular file.
 */
export const ETC_ENTRIES = Object.freeze([
  Object.freeze({
    name: "skel/Desktop/programs.desktop",
    path: "src/skel/Desktop/programs.desktop",
    mode: DATA_MODE,
  }),
  Object.freeze({
    name: "skel/Desktop/recycle-bin.desktop",
    path: "src/skel/Desktop/recycle-bin.desktop",
    mode: DATA_MODE,
  }),
]);

/** `/bench`, mounted when `cfg.bench === 1` (src/kernel/kernel.mjs) — which `www/shell.mjs`'s
 *  `bootShell` passes, so the LANDING desktop has it too. `SYS_spawn` loads from the filesystem, and
 *  M4's and M4b's orchestrators spawn their stages BY PATH. */
export const BENCH_ENTRIES = Object.freeze([
  Object.freeze({ name: "m4-fs/program.mjs", path: "bench/m4-fs/program.mjs" }),
  Object.freeze({ name: "m4b-fs/program.mjs", path: "bench/m4b-fs/program.mjs" }),
  Object.freeze({ name: "m5-sh/program.mjs", path: "bench/m5-sh/program.mjs" }),
  Object.freeze({ name: "m6-realm/program.mjs", path: "bench/m6-realm/program.mjs" }),
]);

/** The manifest declares no sizes, so each object is read up to this and the real length is
 *  whatever came back. */
const READ_CEILING = 1024 * 1024;

/** Objects read at once. Serial cost one round trip each and overran the staging ceiling (350).
 *  Six is HTTP/1.1's per-origin ceiling; more risks a refused connection, which has no status (212). */
const READ_CONCURRENCY = 6;

/** Attempts per object. The deployed origin fails about 1 request in 868 at the transport layer and
 *  a mount refuses on ANY failure, so one blip over 62 rows cost the whole filesystem (357). */
const READ_ATTEMPTS = 3;

/** Pause before a retry, doubling. A refused connection needs its backlog to drain (212), so zero
 *  would retry into the same refusal. */
const RETRY_BASE_MS = 50;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const backoffFor = (attempt) => RETRY_BASE_MS * (2 ** (attempt - 1));

/** Statuses worth a second ask. A 5xx, a 429 or a 408 is the origin saying "not now"; a 404 or a
 *  403 is it saying "not ever", and retrying that only delays a refusal that must be loud (347). */
const TRANSIENT_STATUS = Object.freeze(new Set([408, 429, 500, 502, 503, 504]));

/**
 * WHAT IS WORTH ASKING TWICE, as two predicates over ONE status table — because the probe RETURNS a
 * verdict and a read THROWS, and collapsing them onto a bare status is what made every verdict
 * carrying no status field look retryable (`REDIRECTED`, `OVERSIZE`, `SHORT` are configuration
 * facts and must refuse on the first ask).
 *
 * A TRANSPORT failure is the one actually measured against the deployed origin, and it is not an
 * `FsError` at all: `fetch` rejects with no status to read (212). Everything else must NAME a
 * transient status to earn a second attempt.
 */
const throwWorthRetrying = (error) => !(error instanceof FsError)
  || TRANSIENT_STATUS.has(error.status);

const probeWorthRetrying = (probe) => probe.why === PROBE.UNREACHABLE
  || (probe.why === PROBE.STATUS && TRANSIENT_STATUS.has(probe.status));

/** `readRange`, retried on a THROW. A row the provider genuinely lacks throws every attempt and
 *  still refuses the mount naming its own path, so nothing is masked — only delayed by two round
 *  trips. `onRetry` counts them, because a retry nothing can observe is a retry no check can
 *  assert. */
async function readRetrying(id, path, { fetchImpl, onRetry }) {
  let last = null;
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt += 1) {
    if (attempt) {
      onRetry();
      await pause(backoffFor(attempt));
    }
    try {
      return await readRange(id, path, 0, READ_CEILING, { fetchImpl });
    } catch (error) {
      last = error;
      if (!throwWorthRetrying(error)) break;
    }
  }
  throw last;
}

/**
 * `{ fs, report }`, or a THROW naming the reason — the caller (kernel boot) turns that into a
 * refused mount rather than an empty one. `id` is a key of PROVIDERS, never a URL.
 */
export async function mountProvider({ id, entries = USR_ENTRIES, fetchImpl = fetch } = {}) {
  if (!PROVIDERS[id]) throw new FsError("ENODEV", "", `no provider ${JSON.stringify(id)}`);
  if (!entries.length) {
    // A tree with no rows is indistinguishable from a provider that served nothing.
    throw new FsError("EINVAL", "", `provider ${id} has an empty manifest`);
  }

  // THE CAPABILITY PROBE FIRST, against a real object from the manifest, and never downgraded to a
  // warning: a provider that has stopped honouring `Range` must fail before anything is mounted.
  // IT IS RETRIED ON `worthRetrying` AND NOT ON `UNREACHABLE` ALONE. `PROBE.STATUS` covers a 503
  // and a 404 both, so an UNREACHABLE-only rule made object 0 the one row whose transient status
  // refused the mount while the same status on any other row was retried three times (357).
  let retries = 0;
  let probe = await probeProvider(id, entries[0].path, { want: 64, fetchImpl });
  for (let attempt = 1;
    attempt < READ_ATTEMPTS && !probe.ok && probeWorthRetrying(probe);
    attempt += 1) {
    retries += 1;
    await pause(backoffFor(attempt));
    probe = await probeProvider(id, entries[0].path, { want: 64, fetchImpl });
  }
  if (!probe.ok) {
    throw new FsError(probe.why === PROBE.UNREACHABLE ? "EIO" : "ENODEV", entries[0].path,
      `provider ${id} failed its capability probe: ${probe.why} (${probe.detail})`);
  }

  // Then every object, in full. One failure refuses the whole mount, and the LOWEST-INDEXED failure
  // is thrown: the path is in the message, so scheduling must not decide which row it names. Reads
  // already issued are discarded.
  const bytesAt = new Array(entries.length).fill(null);
  const failures = new Array(entries.length).fill(null);
  let next = 0;
  let failed = false;
  const readWorker = async () => {
    while (!failed) {
      const i = next;
      next += 1;
      if (i >= entries.length) return;
      try {
        bytesAt[i] = await readRetrying(id, entries[i].path,
          { fetchImpl, onRetry: () => { retries += 1; } });
      } catch (error) {
        failures[i] = new FsError(error.code || "EIO", entries[i].path,
          `provider ${id} could not serve ${entries[i].name}: ${error.message}`);
        failed = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, entries.length) },
    () => readWorker()));
  const firstFailure = failures.find(Boolean);
  if (firstFailure) throw firstFailure;

  // In manifest order: the reads landed in whatever order the network gave them.
  const files = new Map();
  for (let i = 0; i < entries.length; i += 1) {
    // THE MODE IS THE ROW'S, defaulting to the executable one: see DEFAULT_MODE.
    files.set(`/${entries[i].name}`, { bytes: bytesAt[i], mode: entries[i].mode ?? DEFAULT_MODE });
  }

  // The directories the manifest implies: `/usr/lib/syscall.mjs` means `/usr/lib` exists, and a
  // mount serving the file without the directory breaks `ls` and every path walk.
  const dirs = new Set(["/"]);
  for (const rel of files.keys()) {
    const parts = relParts(rel);
    for (let i = 1; i < parts.length; i += 1) dirs.add(`/${parts.slice(0, i).join("/")}`);
  }

  const lookup = (rel) => {
    const key = rel === "/" ? "/" : rel.replace(/\/+$/, "");
    if (dirs.has(key)) return { type: DIR, mode: 0o555 };
    const row = files.get(key);
    if (!row) return null;
    // NO WRITE BIT EITHER WAY, so the bits agree with the MNT_RO mount rather than inviting a
    // write it refuses. The X bit is the row's.
    return { type: FILE, content: row.bytes, mode: row.mode };
  };

  const list = (rel) => {
    const key = rel === "/" ? "/" : rel.replace(/\/+$/, "");
    if (!dirs.has(key)) return null;
    const depth = relParts(key).length;
    const names = new Set();
    for (const path of [...files.keys(), ...dirs]) {
      if (path === key) continue;
      const parts = relParts(path);
      if (parts.length !== depth + 1) continue;
      if (depth > 0 && !path.startsWith(`${key}/`)) continue;
      names.add(parts[depth]);
    }
    return [...names].sort();
  };

  const fs = new SynthFS({ name: "provider", lookup, list, mutErrno: "EROFS" });
  return {
    fs,
    report: {
      provider: id,
      entries: entries.length,
      bytes: [...files.values()].reduce((n, row) => n + row.bytes.length, 0),
      probe: probe.why,
      contentRange: probe.contentRange,
      retries,
    },
  };
}
