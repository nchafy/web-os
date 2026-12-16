/**
 * Can a reader edit every file in the system, and is a reload still handed a pristine one?
 *
 * The gate for giving the provider-backed mounts — `/usr`, `/etc`, `/bench` — a mutable
 * in-memory
 * backing store in the ephemeral build. Plain node, no browser, no Chrome, no Firefox.
 *
 *   node bench/writable-base/probe.mjs
 *   node bench/writable-base/probe.mjs --controls
 *   node bench/writable-base/probe.mjs --control refuse-is-a-noop
 *   node bench/writable-base/probe.mjs --prove-failure
 *
 * Named by subject rather than by milestone, which `CLAUDE.md` §What is where allows for the same
 * reason `range-optional/` and `shell-landing/` are: this is not a milestone's proof, so a row in
 * `MILESTONES.md` would be a row `audit()` demands a registered check for and there is none.
 *
 * Why a node probe. Every clause here is a decision taken on the kernel's dispatch thread over a
 * mount table and a filesystem — which mount refuses, which errno it names, whether a mutation is
 * journalled — and all three of `src/kernel/calls.mjs`, `src/kernel/synth.mjs` and
 * `src/fs/mounts.mjs` reach those decisions with no OPFS, no Worker and no SAB beyond one this
 * file allocates. A browser-driven check could only photograph a window, and a file manager that
 * cannot save and one that saves into nothing draw the same picture.
 *
 * What is real and what is a double, declared, because constraint 98 is the rule this probe is
 * most exposed to. The subject IS a mutation, so a double that answers one stands in for
 * nothing.
 *
 *   REAL: the dispatch table, built by `buildCalls` from `src/kernel/calls.mjs`, so every clause
 *         goes through the handler a process reaches and through `KIND_OPS` in
 *         `src/kernel/files.mjs`. REAL: `MountTable` and `walkCrossings` from `src/fs/mounts.mjs`.
 *         REAL: `mountProvider` from `src/kernel/providerfs.mjs` over the shipped `USR_ENTRIES`,
 *         `ETC_ENTRIES` and `BENCH_ENTRIES`, so the `SynthFS` under test is built by the code that
 *         builds the reader's. REAL: `makeProcFS`, `makeDevFS`, `TmpFS`, `VFS`, `ProcTable` and its
 *         `FileTable`. REAL: a `SharedArrayBuffer` per process, so a write moves bytes the way a
 *         write moves bytes.
 *
 *   DOUBLE 1, `fetchImpl`. A 206 origin in nine lines, `bench/m3-provider/probe.mjs`'s shape. The
 *         bytes a provider serves are not this probe's subject; that they can be EDITED is.
 *
 *   DOUBLE 2, `k.store`. The kernel object a handler is given, carrying the three fields the paths
 *         under test read — `vfs`, `readOnly`, and the journal/blob entry points. It is STRICTER
 *         than a `Store` and not gentler: every entry point counts its calls and the count is
 *         asserted at zero, because the contract's last clause is that nothing persists. A real
 *         `Store` needs an I/O worker and an OPFS root.
 *
 * What it cannot see. `src/kernel/seed.mjs`'s `journalMeta` is reached through `k.later`, and no
 * provider mutation may get that far — so this probe asserts the ABSENCE of a journal append and
 * never its content. An OPFS write is outside node entirely; what stands in for it is that the
 * mount is not `durable` and that the store double was never asked for a blob.
 *
 * A PATH TRUNCATE IS ANSWERABLE ONLY ON A GENERATED MOUNT HERE, and that is the rig and not the
 * tree: `HANDLERS.truncate` sends everything that is not `decision.synth` through
 * `k.store.openFd`, which DOUBLE 2 refuses -EBADF. So the /tmp twin of that clause does not exist
 * and the note in `editsBeyondTheRoundTrip` carries the measurement.
 */

import {
  A0, A1, A2, A3, LEN_I32, DATA_OFF, SAB_BYTES,
  SYS_NAME, errName,
  EROFS, ENOSYS, EINVAL, EPERM, EBADF, EEXIST, ENOENT, EISDIR, ENOTEMPTY,
  O_RDONLY, O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_EXCL, O_APPEND,
  SEEK_CUR, SEEK_END, decodeFilestat,
  packI64,
} from "../../src/abi.mjs";
import { VFS } from "../../src/fs/vfs.mjs";
import {
  MountTable, MNT_RO, FS_OPFS, FS_TMPFS, FS_PROC, FS_DEV, FS_PROVIDER,
} from "../../src/fs/mounts.mjs";
import { ProcTable, RUNNING } from "../../src/kernel/table.mjs";
import { TraceRing } from "../../src/kernel/trace.mjs";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SYNTH = new URL("../../src/kernel/synth.mjs", import.meta.url);
const TMPFS = new URL("../../src/kernel/tmpfs.mjs", import.meta.url);
const PROVIDERFS = new URL("../../src/kernel/providerfs.mjs", import.meta.url);

/** Constraint 29: a credential is an argument on every path call, never instance state. */
const CRED = { uid: 0, gid: 0 };

const ENC = new TextEncoder();
const DEC = new TextDecoder();

// =================================================================================================
// The controls. Each declares the clause subset it MUST move; `scripts/check.py`'s `audit()` rule,
// which `docs/PRACTICES.md` P16 records as absent from every gate written outside it.
//
// Those carrying a `patch` edit a module that ships, in a copy that is then imported, and the
// clauses below DO NOT KNOW WHICH WORLD THEY ARE IN. A patch that matched a number of times other
// than once is fatal: a control attached to nothing scores a healthy tree as the fault world, and a
// half-matched needle scores a half-fixed one. The count is not written here — three successive
// hand-kept figures elsewhere in this tree were wrong (`docs/PRACTICES.md` P9) — and `PATCHABLE`
// below refuses a patch no loader applies.
// =================================================================================================
const CONTROLS = {
  "refuse-is-a-noop": {
    why: "a generated filesystem stops refusing at ITS OWN layer: `SynthFS`'s `#refuse` returns "
       + "instead of throwing, which is the world where a store was wired to `/proc` and `/dev` "
       + "along with the provider mounts. The mount flag is untouched, so the shipped `/proc` and "
       + "`/dev` must go on refusing and only the rw-mounted fixtures may move — that split IS "
       + "the two layers",
    patch: {
      at: SYNTH,
      find: "    throw new FsError(this.#mutErrno, rel, "
          + "`${this.name} is generated and cannot be written`);",
      with: "    return null;",
    },
    moves: [
      "with its mount flag removed, /proc STILL refuses mkdir, by name",
      "with its mount flag removed, /proc STILL refuses unlink, by name",
      "with its mount flag removed, /proc STILL refuses rename, by name",
      "with its mount flag removed, /proc STILL refuses chmod, by name",
      "with its mount flag removed, /proc STILL refuses chown, by name",
      "with its mount flag removed, /proc STILL refuses utimes, by name",
      "with its mount flag removed, /dev STILL refuses unlink, by name",
      "with its mount flag removed, /dev STILL refuses mkdir, by name",
      /* The same eight questions asked again in the STORE-BEARING world. They are a separate set
       * and not a repetition: `generatedMountsRefuse` runs once per world, and the declaration was
       * one world short until the run said so (`docs/PRACTICES.md` P3: the run settles the
       * subset,
       * never a re-reading of the patch). That these move too is the informative half: a store on
       * the provider mounts changes nothing about which layer refuses a generated one. */
      "with a store, with its mount flag removed, /proc STILL refuses mkdir, by name",
      "with a store, with its mount flag removed, /proc STILL refuses unlink, by name",
      "with a store, with its mount flag removed, /proc STILL refuses rename, by name",
      "with a store, with its mount flag removed, /proc STILL refuses chmod, by name",
      "with a store, with its mount flag removed, /proc STILL refuses chown, by name",
      "with a store, with its mount flag removed, /proc STILL refuses utimes, by name",
      "with a store, with its mount flag removed, /dev STILL refuses unlink, by name",
      "with a store, with its mount flag removed, /dev STILL refuses mkdir, by name",
      "with its mount flag removed and no store, /usr STILL refuses mkdir, by name",
      "with its mount flag removed and no store, /usr STILL refuses rmdir, by name",
      "with its mount flag removed and no store, /usr STILL refuses unlink, by name",
      "with its mount flag removed and no store, /usr STILL refuses rename, by name",
      "with its mount flag removed and no store, /usr STILL refuses chmod, by name",
      "with its mount flag removed and no store, /usr STILL refuses chown, by name",
      "with its mount flag removed and no store, /usr STILL refuses utimes, by name",
      "with its mount flag removed and no store, /etc STILL refuses unlink, by name",
      "with its mount flag removed and no store, /bench STILL refuses unlink, by name",
    ],
  },

  "tmpfs-write-is-a-lie": {
    why: "a write returns its byte count and stores nothing. Patched into `TmpFS.write`, the one "
       + "mutable in-memory filesystem this tree already has, so the round-trip clauses must move "
       + "and the RETURN VALUE clauses must hold. A clause that stops at `write` answering 20 "
       + "passes over this world, which is the whole reason the round trip is asserted separately",
    patch: {
      at: TMPFS,
      find: "    this.#commit(ino, next);\n    return src.length;",
      with: "    return src.length;",
    },
    moves: [
      "/tmp: the bytes come back through a FRESH open",
      "/tmp: and a second write at an offset lands where it was aimed",
      "/tmp: stat reports the size the writes imply",
      /* The run put this one here and a reading of the patch would not have. `ftruncate` still
       * answers 0 and that clause HOLDS, but over a file nothing was written into, truncating
       * to 3
       * leaves three NUL bytes where the first three characters should be. So the shortening is a
       * round-trip reading too, and `ftruncate answers 0` is its return-value partner. */
      "/tmp: and the file is shorter afterwards",
      /* The folded-in clauses, and the split across them is the informative half: everything that
       * reads BYTES back moves, and everything about a NAME or a MODE holds, because the patch
       * stops at `TmpFS.write` and `mkdir`, `rename`'s listing, `chmod`, `chown` and `utimes` never
       * go near it. `O_TRUNC empties an EXISTING file at open` is the one that holds for a reason
       * worth naming: it expects "" and a file nothing was written into also reads "", so that
       * clause is about the truncate and this world cannot move it. */
      "/tmp: two writes land end to end and the cursor moved with them",
      "/tmp: pwrite lands at its own offset and leaves the cursor where it was",
      "/tmp: a second fd sees a write made through the first",
      "/tmp: O_APPEND resolves the end per write",
      "/tmp: truncate past the end zero-fills",
      "/tmp: fstat reports the size a write just made",
      "/tmp: SEEK_END lands on the current length",
      "/tmp: rename lists under the new name and under neither the old",
      "/tmp: rename carries a directory's whole subtree",
    ],
  },

  "synth-write-returns-without-storing": {
    why: "the provider mount's own write op returns its byte count and stores nothing — the same "
       + "defect as `tmpfs-write-is-a-lie`, aimed at the code that makes `/usr` writable. It "
       + "replaces `KIND_OPS[F_SYNTH].write` on the REAL table the real handler reads, and "
       + "REFUSES unless that op was already there: a control whose subject does not exist is "
       + "satisfied by the absence exactly as a correct world satisfies it (P16)",
    needsStore: true,
    overrideSynthWrite: true,
    moves: [
      "/usr: the bytes come back through a FRESH open",
      "/usr: and a second write at an offset lands where it was aimed",
      "/usr: stat reports the size the writes imply",
      "/usr: and the file is shorter afterwards",
      /* The override answers a byte count for EVERY caller, including the read-only world's fd,
       * where the shipped op answers -ENOSYS. The run put this row here; a reading of the override
       * would have stopped at the three above (P3). */
      "without a store, write on a /usr fd refuses with ENOSYS, by name",
      /* The folded-in clauses, and the split is `tmpfs-write-is-a-lie`'s split one mount over: the
       * BYTES clauses move and the NAME and MODE clauses hold. The reload clause moves too, which
       * is what makes it a reading — it compares a fresh mount, the shipped bytes and the edited
       * bytes, and a world that stored nothing leaves the last two equal. */
      "/usr: two writes land end to end and the cursor moved with them",
      "/usr: pwrite lands at its own offset and leaves the cursor where it was",
      "/usr: a second fd sees a write made through the first",
      "/usr: O_APPEND resolves the end per write",
      "/usr: truncate past the end zero-fills",
      "/usr: fstat reports the size a write just made",
      "/usr: SEEK_END lands on the current length",
      "/usr: rename lists under the new name and under neither the old",
      "/usr: rename carries a directory's whole subtree",
      "/usr: a path truncate shortens the file it names",
      "/usr: an EXISTING file from the manifest can be overwritten",
      "a FRESH mount over the same manifest is pristine",
    ],
  },

  "store-not-the-reader": {
    why: "the filesystem's store is a SECOND tree over the same manifest, so the store and the two "
       + "readers are different objects — the defect `SynthFS`'s own `mut` docstring names, and "
       + "the one neither an inversion nor a refused-errno clause can see. Every verb SUCCEEDS "
       + "and the "
       + "tree a reader is SHOWN never moves: a created name cannot be opened, a listing never "
       + "gains it, a rename lists under neither name. What it does NOT break is read-after-write "
       + "through ONE fd, because `openDecision` puts the store on the description — which is "
       + "why a clause that only wrote and read one fd back would pass over this whole world",
    needsStore: true,
    patch: {
      at: PROVIDERFS,
      find: "    mut: writable ? tree : null,",
      with: "    mut: writable ? new ProviderTree(entries.map((entry, i) => ({\n"
          + "      name: entry.name, bytes: bytesAt[i], mode: entry.mode ?? DEFAULT_MODE,\n"
          + "    })), { writable }) : null,",
    },
    /* The run settled this set and a reading of the patch would not have (P3). The shape of it is
     * the finding: every VERB still answers 0 — `mkdir`, `rmdir`, `chmod`, `chown`, `utimes`,
     * `rename` and the fixture's own `mkdir` all hold — and what moves is every clause that asks a
     * READER afterwards. `open(O_CREAT|O_WRONLY)` answers ENOENT rather than an fd, because the
     * create lands in the store and the `lookup` behind it reads the other tree, which is why the
     * ten clauses below go UNASKABLE instead of red. */
    moves: [
      "/usr: open(O_CREAT|O_WRONLY) answers an fd",
      "/usr: a path truncate answers 0 with a store",
      "/usr: a second create with O_EXCL is EEXIST",
      "/usr: two writes land end to end and the cursor moved with them",
      "/usr: pwrite lands at its own offset and leaves the cursor where it was",
      "/usr: a second fd sees a write made through the first",
      "/usr: O_APPEND resolves the end per write",
      "/usr: truncate past the end zero-fills",
      "/usr: fstat reports the size a write just made",
      "/usr: SEEK_END lands on the current length",
      "/usr: O_TRUNC empties an EXISTING file at open",
      "/usr: mkdir makes a directory that is EMPTY and still listed",
      "/usr: rename lists under the new name and under neither the old",
      "/usr: rename carries a directory's whole subtree",
      "/usr: chmod changes the mode stat publishes",
      "/usr: chown changes the owner stat publishes",
      "/usr: utimes changes the times stat publishes",
      "/usr: a path truncate shortens the file it names",
      "/usr: unlink of a MANIFEST file leaves stat answering ENOENT",
      "a FRESH mount over the same manifest is pristine",
    ],
    /* `roundTrip`'s ten, which stop being ANSWERABLE because its `open(O_CREAT|O_WRONLY)` answered
     * ENOENT and every clause under it needs the fd. Declared as the third state rather than left
     * to vanish into "it held" (P16). */
    unaskable: [
      "/usr: write answers the byte count it was given",
      "/usr: fsync answers 0",
      "/usr: the bytes come back through a FRESH open",
      "/usr: and a second write at an offset lands where it was aimed",
      "/usr: stat reports the size the writes imply",
      "/usr: ftruncate answers 0",
      "/usr: and the file is shorter afterwards",
      "/usr: mkdir answers 0",
      "/usr: unlink answers 0",
      "/usr: and the unlinked name is gone",
    ],
  },

  "journal-a-provider-write": {
    why: "a provider mutation IS journalled, which is what 'on reload it is pristine' is the "
       + "absence of. IT TAKES TWO PATCHES AND NOT ONE, and that is the finding: `mountOp` returns "
       + "0 unless the mount row says `durable` AND the filesystem hands back an op RECORD, so the "
       + "no-journal clause rests on two independent facts and a control on one of them cannot "
       + "move. The real mutation still runs underneath, so no success clause moves with it",
    needsStore: true,
    journalProvider: true,
    /* Measured: 19 records appended and 19 parks, every other clause intact — the mutations
     * themselves all still answer 0. And `...and the three provider mounts are still not durable`
     * HOLDS, which is the two-facts finding showing through: that clause reads `MountTable.at` and
     * this control moves only what `resolve` returns, so the mount row the product publishes is
     * untouched while the journal fills up. */
    moves: [
      "with a store, no edit under /usr appended a journal record",
      "...and no mutation parked, so none of them reached journalMeta",
    ],
  },

  "store-on-a-read-only-mount": {
    why: "the store is given to the provider mounts and the MNT_RO flag is left on, which is the "
       + "half of the change a reader cannot see: `mountOp` refuses before the filesystem is "
       + "asked, so every mutation answers the same EROFS it answers today and a store that works "
       + "perfectly reaches nothing. It moves every success clause on the three provider mounts "
       + "and nothing on /proc, /dev or /tmp",
    needsStore: true,
    providerFlags: MNT_RO,
    moves: [
      "/usr: mkdir answers 0 with a store",
      "/usr: rmdir answers 0 with a store",
      "/etc: mkdir answers 0 with a store",
      "/etc: rmdir answers 0 with a store",
      "/bench: mkdir answers 0 with a store",
      "/bench: rmdir answers 0 with a store",
      "/usr: open(O_CREAT|O_WRONLY) answers an fd",
      "/usr: mkdir of the fixture answers 0 with a store",
      "/usr: chmod answers 0 with a store",
      "/usr: chown answers 0 with a store",
      "/usr: utimes answers 0 with a store",
      "/usr: rename answers 0 with a store",
      "/usr: a path truncate answers 0 with a store",
      /* The run put this one here too, and it is the two layers showing through a third time: with
       * the flag on, symlink answers EROFS from `mountOp` instead of the EPERM the filesystem
       * answers, so the MOUNT masks the name the FILESYSTEM would have given. The refusal is
       * unchanged and only its reason moved, which is the kind of drift a clause asserting
       * "it refused" cannot see. */
      "with a store, /usr STILL refuses symlink, and the name is EPERM",
      /* ...and `link` the same way, for the same reason: with the flag on, `mountOp` answers EROFS
       * where the FILESYSTEM would have answered EPERM, so the refusal is unchanged and only its
       * reason moved. */
      "with a store, /usr STILL refuses link, and the name is EPERM",
      /* The folded-in clauses. Every one of them moves, because `mountOp` refuses before the
       * filesystem is asked — which is this control's whole point: a store that works perfectly
       * behind a mount that kept `MNT_RO` reaches nothing. The ones that do NOT move are the
       * informative half and are listed nowhere: the published write bit, the absent op record and
       * `statfs` are all readings of the TREE and never of the mount, so a flag cannot touch
       * them. */
      "/usr: rmdir of a non-empty directory is ENOTEMPTY and not 0",
      "/usr: a second create with O_EXCL is EEXIST",
      "/usr: O_CREAT under a parent that does not exist is ENOENT",
      "/usr: two writes land end to end and the cursor moved with them",
      "/usr: pwrite lands at its own offset and leaves the cursor where it was",
      "/usr: a second fd sees a write made through the first",
      "/usr: O_APPEND resolves the end per write",
      "/usr: truncate past the end zero-fills",
      "/usr: fstat reports the size a write just made",
      "/usr: SEEK_END lands on the current length",
      "/usr: O_TRUNC empties an EXISTING file at open",
      "/usr: mkdir makes a directory that is EMPTY and still listed",
      "/usr: rmdir takes the name back out of the listing",
      "/usr: unlink of a directory is EISDIR",
      "/usr: rename lists under the new name and under neither the old",
      "/usr: rename carries a directory's whole subtree",
      "/usr: chmod changes the mode stat publishes",
      "/usr: chown changes the owner stat publishes",
      "/usr: utimes changes the times stat publishes",
      "/usr: a path truncate shortens the file it names",
      "/usr: an EXISTING file from the manifest can be overwritten",
      "/usr: unlink of a MANIFEST file leaves stat answering ENOENT",
      "a FRESH mount over the same manifest is pristine",
    ],
    /* The ten clauses behind the open. They do not FAIL in this world; they stop being
     * ANSWERABLE,
     * which is a third state and is declared as one, because a control that let a clause quietly
     * vanish into "it held" would be P16's fifth instance. The split is the finding: a store on
     * a mount that keeps `MNT_RO` loses the round trip without a single refusal clause moving. */
    unaskable: [
      "/usr: write answers the byte count it was given",
      "/usr: fsync answers 0",
      "/usr: the bytes come back through a FRESH open",
      "/usr: and a second write at an offset lands where it was aimed",
      "/usr: stat reports the size the writes imply",
      "/usr: ftruncate answers 0",
      "/usr: and the file is shorter afterwards",
      "/usr: mkdir answers 0",
      "/usr: unlink answers 0",
      "/usr: and the unlinked name is gone",
    ],
  },
};

// =================================================================================================
// Arguments
// =================================================================================================
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);

if (flag("--controls")) {
  for (const [name, c] of Object.entries(CONTROLS)) {
    console.log(`--control ${name}`);
    console.log(`  ${c.why}`);
    console.log(`  moves ${c.moves.length} clause(s)`
      + (c.unaskable ? `, and leaves ${c.unaskable.length} unaskable` : "")
      + (c.needsStore ? "  [needs the store to have landed]" : ""));
  }
  process.exit(0);
}

const wanted = opt("--control");
if (wanted && !CONTROLS[wanted]) {
  console.error(`no control named ${JSON.stringify(wanted)}. `
    + `Have: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}
const control = wanted ? CONTROLS[wanted] : null;
const PROVE = flag("--prove-failure");

// =================================================================================================
// Loading a module that ships, or a patched copy of it.
// =================================================================================================

const patch = control && control.patch ? control.patch : null;
const patchingSynth = Boolean(patch && patch.at.href === SYNTH.href);

const real = (rel) => new URL(rel, import.meta.url).href;
const spec = (rel) => `from ${JSON.stringify(real(rel))}`;

/**
 * Re-point a copy's relative imports at the real files. A copy that lands in a temp directory and
 * still imports `../abi.mjs` loads a SECOND instance of the ABI, and `KIND_OPS` is then registered
 * on a table nobody dispatches through. `bench/fs-observe/probe.mjs` is the precedent.
 *
 * ONE definition with four callers, because the three hand-written copies this replaced were how
 * two of them came to disagree about whether `./` was rewritten at all.
 */
function reaim(text) {
  return text
    .replace(/from "\.\.\/([^"]+)"/g, (_m, rel) => spec(`../../src/${rel}`))
    .replace(/from "\.\/([^"]+)"/g, (_m, rel) => spec(`../../src/kernel/${rel}`));
}

/** The patch applied, or a loud refusal. A needle that has moved is fatal: a control attached to
 *  nothing scores the healthy world as the fault world, and a half-matched one scores a
 *  half-fixed tree (`CLAUDE.md` §Verification). */
function applied(url, text) {
  const hits = text.split(patch.find).length - 1;
  if (hits !== 1) {
    console.error(`STALE AS A RIG: control ${wanted} needs its needle exactly once in `
      + `${url.pathname.split("/").slice(-2).join("/")} and found ${hits}.`);
    console.error(`  needle: ${JSON.stringify(patch.find)}`);
    process.exit(2);
  }
  return text.replace(patch.find, patch.with);
}

/** A temp file holding `text`, imported. */
async function importText(name, text, tag) {
  const at = join(mkdtempSync(join(tmpdir(), `writable-base-${tag}-`)), name);
  writeFileSync(at, text);
  return import(pathToFileURL(at).href);
}

/** The module that ships, or a patched copy of it. */
async function load(url, tag) {
  if (!patch || patch.at.href !== url.href) return import(url.href);
  const name = url.pathname.split("/").pop();
  return importText(name, reaim(applied(url, readFileSync(url, "utf8"))), tag);
}

/**
 * A kernel module whose own `SynthFS` must be the PATCHED one.
 *
 * `providerfs.mjs`, `procfs.mjs` and `devfs.mjs` each construct a `SynthFS` themselves, and
 * `reaim` points a copy's `./synth.mjs` back at the REAL file — which would leave
 * `refuse-is-a-noop` patching a module nothing under test imports, the `attached to nothing`
 * species exactly. So the synth copy is written first and the importer's one `./synth.mjs`
 * specifier is aimed at it. That the specifier appears exactly once is asserted, not assumed.
 */
async function loadOverPatchedSynth(url) {
  /* A control aimed at THIS module patches it directly. `store-not-the-reader` is the one, and it
   * has to be a patch of `src/kernel/providerfs.mjs` rather than a `SynthFS` this probe builds
   * itself: the clause set below is written against the contract, and a world assembled here out of
   * `ProviderTree` and `SynthFS` by hand would be a world this file designed rather than the one
   * `mountProvider` can produce. */
  if (patch && patch.at.href === url.href) return load(url, "self");
  if (!patchingSynth) return import(url.href);
  const dir = mkdtempSync(join(tmpdir(), "writable-base-chain-"));
  const synthCopy = join(dir, "synth.mjs");
  writeFileSync(synthCopy, reaim(applied(SYNTH, readFileSync(SYNTH, "utf8"))));
  const src = readFileSync(url, "utf8");
  const needle = 'from "./synth.mjs"';
  const name = url.pathname.split("/").pop();
  if (src.split(needle).length - 1 !== 1) {
    console.error(`STALE AS A RIG: src/kernel/${name} no longer imports ./synth.mjs exactly once`);
    process.exit(2);
  }
  /* The order is load-bearing, and it was wrong once. `reaim` rewrites `from "./synth.mjs"` into an
   * absolute URL of the REAL file, so re-aiming first leaves the needle gone and the substitution
   * matching nothing — the control then loads an UNPATCHED synth and reports its 25 clauses as
   * held. Measured: 25 of 25 `declared to MOVE and it HELD`. The needle goes in first, and the
   * result is asserted to carry the copy's address, because the needle count was taken over the
   * original text and so could not see this. */
  const want = pathToFileURL(synthCopy).href;
  const at = join(dir, name);
  const out = reaim(src.replace(needle, `from ${JSON.stringify(want)}`));
  if (!out.includes(want)) {
    console.error(`STALE AS A RIG: ${name}'s copy does not import the patched synth at all`);
    process.exit(2);
  }
  writeFileSync(at, out);
  return import(pathToFileURL(at).href);
}

/* Every patch must have a loader that applies it. A control aimed at a module this file imports
 * plainly would be a world nobody built, reported as a world that held. */
const PATCHABLE = [SYNTH, TMPFS, PROVIDERFS];
if (patch && !PATCHABLE.some((u) => u.href === patch.at.href)) {
  console.error(`STALE AS A RIG: control ${wanted} patches ${patch.at.pathname}, which no loader `
    + "in this probe applies a patch to.");
  process.exit(2);
}

const providerfsMod = await loadOverPatchedSynth(PROVIDERFS);
const { mountProvider, USR_ENTRIES, ETC_ENTRIES, BENCH_ENTRIES } = providerfsMod;

const { makeProcFS } = await loadOverPatchedSynth(
  new URL("../../src/kernel/procfs.mjs", import.meta.url));
const { makeDevFS } = await loadOverPatchedSynth(
  new URL("../../src/kernel/devfs.mjs", import.meta.url));
const { TmpFS } = await load(TMPFS, "tmpfs");
const { buildCalls, PENDING } = await import("../../src/kernel/calls.mjs");
const { KIND_OPS } = await import("../../src/kernel/files.mjs");
const { F_SYNTH } = await import("../../src/abi.mjs");

/* `synth-write-returns-without-storing` replaces one op on the real table the real handler reads,
 * rather than re-implementing a write locally: a control that asserts against its own copy would
 * pass over an implementation that had been DELETED.
 *
 * And it refuses if there was nothing to replace. A positive control that must move something is
 * indistinguishable from one whose input never arrived (`CLAUDE.md` §Verification, the fifth
 * species), so the op's prior existence is asserted and not assumed. */
if (control && control.overrideSynthWrite) {
  const had = KIND_OPS[F_SYNTH] && typeof KIND_OPS[F_SYNTH].write === "function";
  if (!had) {
    console.error(`control ${wanted}: SUBJECT ABSENT. KIND_OPS[F_SYNTH] carries no \`write\`, `
      + `so `
      + "there is no synth write path for this control to break.");
    console.error("  Nothing was provoked, so nothing was proved. This is not a pass.");
    process.exit(3);
  }
  KIND_OPS[F_SYNTH].write = (_d, _u8, _offset, length) => length;
}

// =================================================================================================
// The one thing this probe was not told: the SPELLING of the option that hands a mount its store.
//
// The contract pins the behaviour and not the name, and this file was written from the contract on
// purpose — a gate written from an implementation is a critique of that implementation and cannot
// fail it. So the knob is DISCOVERED from the two modules' own destructuring patterns rather than
// guessed: the option set each carried before the change is written down below with the revision it
// was read at, and anything the current file names that is not in that set is the new knob.
//
// Both files' new options are passed TOGETHER, because destructuring ignores a key it does not name
// and the two layers may spell it differently. `--store-opt NAME` overrides the discovery and
// `--store-value` chooses what is passed, for the case where the reading is wrong.
// =================================================================================================

/** `SynthFS`'s constructor options at 7a91471, read from that revision. */
const BASELINE_SYNTH_OPTS = ["name", "lookup", "list", "mutErrno", "sinks"];
/** `mountProvider`'s options at 7a91471, read from that revision. */
const BASELINE_MOUNT_OPTS = ["id", "entries", "fetchImpl", "build"];
/** `src/kernel/synth.mjs`'s exports at 7a91471. */
const BASELINE_SYNTH_EXPORTS = ["synthIno", "SynthFS", "relParts"];

/** The identifiers a `({ a, b = 1, c })` pattern destructures, in source order. */
function destructuredKeys(text, head) {
  const at = text.indexOf(head);
  if (at < 0) return null;
  const open = text.indexOf("{", at);
  if (open < 0) return null;
  let depth = 0;
  let end = -1;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  if (end < 0) return null;
  return [...text.slice(open + 1, end).matchAll(/(^|[,{]\s*)([A-Za-z_$][\w$]*)\s*(=|,|$|\})/g)]
    .map((m) => m[2]);
}

const synthText = readFileSync(SYNTH, "utf8");
const providerText = readFileSync(PROVIDERFS, "utf8");

const synthOpts = destructuredKeys(synthText, "  constructor({");
const mountOpts = destructuredKeys(providerText, "export async function mountProvider({");

const discovered = [];
for (const key of synthOpts || []) {
  if (!BASELINE_SYNTH_OPTS.includes(key)) discovered.push(key);
}
for (const key of mountOpts || []) {
  if (!BASELINE_MOUNT_OPTS.includes(key) && !discovered.includes(key)) discovered.push(key);
}

const EXPORTED = /^export (?:async )?(?:function|class|const) ([A-Za-z_$][\w$]*)/gm;
const newExports = [...synthText.matchAll(EXPORTED)]
  .map((m) => m[1])
  .filter((n) => !BASELINE_SYNTH_EXPORTS.includes(n));

const override = opt("--store-opt");
const knobs = override ? [override] : discovered;

/** What is passed for each knob. A factory the module newly exports, else `true` for a flag. */
const valueChoice = opt("--store-value");
let storeValue = true;
let storeValueWhy = "true (a flag: src/kernel/synth.mjs exports no new factory)";
if (valueChoice && valueChoice.startsWith("new:")) {
  const name = valueChoice.slice(4);
  storeValue = (await import(SYNTH.href))[name]();
  storeValueWhy = `${name}() (asked for with --store-value)`;
} else if (valueChoice === "true") {
  storeValueWhy = "true (asked for with --store-value)";
} else if (newExports.length === 1) {
  const made = (await import(SYNTH.href))[newExports[0]];
  if (typeof made === "function") {
    try {
      storeValue = made();
      storeValueWhy = `${newExports[0]}() — the one new export of src/kernel/synth.mjs`;
    } catch (error) {
      storeValueWhy = `true (${newExports[0]}() threw: ${(error && error.message) || error})`;
    }
  }
}

const storeArgs = {};
for (const key of knobs) storeArgs[key] = storeValue;
const STORE_LANDED = knobs.length > 0;

// =================================================================================================
// The clause ledger
// =================================================================================================
const clauses = [];
const absent = [];
const clause = (name, got, want) => {
  clauses.push({ name, got, want, ok: JSON.stringify(got) === JSON.stringify(want) });
};
const clauseThat = (name, ok, detail) => {
  clauses.push({ name, ok: !!ok, got: ok ? true : detail, want: true });
};
/** A clause whose subject has not landed. NOT a pass and NOT a failure (P16). */
const unaskable = (name, why) => absent.push({ name, why });

// =================================================================================================
// A world: a mount table, a process, and the real dispatch table over them.
// =================================================================================================

/** A 206 origin. The bytes are not the subject; that they can be edited is. */
const origin = async (_url, init) => {
  const m = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
  const want = m ? Number(m[2]) - Number(m[1]) + 1 : 64;
  const body = new Uint8Array(Math.min(want, 500)).fill(65);
  return {
    status: 206,
    headers: { get: (h) => (h === "Content-Range" ? `bytes 0-${body.length - 1}/500` : null) },
    arrayBuffer: async () => body.buffer,
  };
};

let clock = 1000;

/**
 * `store` names whether the provider mounts are given one. Both worlds are built from the same
 * function so no clause can be written against one of them by accident.
 *
 * The second mount of each generated filesystem is the point. `/proc`, `/dev`, `/usr`, `/etc` and
 * `/bench` ship with `MNT_RO`, and `mountOp` refuses on that flag BEFORE the filesystem is
 * asked,
 * so with only those mounts a filesystem that had stopped refusing would be indistinguishable from
 * one that still does. `/proc-rw`, `/dev-rw`, `/usr-rw`, `/etc-rw` and `/bench-rw` are the SAME
 * filesystem objects mounted without the flag, which is the only way to ask the second layer a
 * question. They are a fixture of this probe and not a mount the product has.
 */
async function world({ store = false, providerFlags = MNT_RO } = {}) {
  const table = new ProcTable(32);
  const mounts = new MountTable();
  const io = { journal: 0, openFd: 0, blob: 0, later: 0 };

  const rootVfs = new VFS({ owner: { uid: 0, gid: 0 }, now: () => (clock += 1) });
  mounts.add("/", { fs: rootVfs, type: FS_OPFS });

  const procFs = makeProcFS({ table: () => table, mounts: () => mounts });
  const devFs = makeDevFS({ trace: () => new TraceRing(64 * 1024, { enforce: false }) });
  procFs.setDev(mounts.add("/proc", { fs: procFs, type: FS_PROC, flags: MNT_RO }).dev);
  devFs.setDev(mounts.add("/dev", { fs: devFs, type: FS_DEV, flags: MNT_RO }).dev);
  mounts.add("/proc-rw", { fs: procFs, type: FS_PROC });
  mounts.add("/dev-rw", { fs: devFs, type: FS_DEV });

  const tmpFs = new TmpFS({ now: () => (clock += 1) });
  tmpFs.setDev(mounts.add("/tmp", { fs: tmpFs, type: FS_TMPFS }).dev);

  const extra = store ? storeArgs : {};
  const provider = {};
  let usrRow = null;
  const trees = [["usr", USR_ENTRIES], ["etc", ETC_ENTRIES], ["bench", BENCH_ENTRIES]];
  for (const [at, entries] of trees) {
    const mounted = await mountProvider({ id: "local", entries, fetchImpl: origin, ...extra });
    provider[at] = mounted;
    const row = mounts.add(`/${at}`, {
      fs: mounted.fs, type: FS_PROVIDER, flags: providerFlags,
    });
    if (at === "usr") usrRow = row;
    mounted.fs.setDev(row.dev);
    mounts.add(`/${at}-rw`, { fs: mounted.fs, type: FS_PROVIDER });
  }

  /* `journal-a-provider-write`, and it takes both halves at once because `mountOp` reads them in
   * series. The `durable` flag is the mount table's and the row is frozen, so the only way a caller
   * can move it is to resolve through a row that says so; and the filesystem has to hand back a
   * RECORD, which `SynthFS`'s mutators never do.
   *
   * ONE substitute row and not one per resolve: `twoPathOp` compares mount IDENTITY, so a fresh
   * object per call answers -EXDEV for every rename and the control would move clauses it does not
   * declare.
   *
   * The forwarding is a `Proxy` and not a hand-written method list, because a name missing from
   * such a list is a TypeError that takes the run down rather than reddening a clause — and the
   * seven recording verbs are asserted to BE functions first, since a control whose subject is
   * absent is satisfied exactly as a correct world satisfies it (P16). */
  if (control && control.journalProvider && usrRow) {
    const RECORD = Object.freeze(
      { k: "mkdir", ino: 4242, parent: 1, name: "x", mode: 0o755, t: 0 });
    const RECORDING = ["mkdir", "rmdir", "unlink", "rename", "chmod", "chown", "utimes"];
    const fs = usrRow.fs;
    const missing = RECORDING.filter((m) => typeof fs[m] !== "function");
    if (missing.length) {
      console.error(`control ${wanted}: SUBJECT ABSENT. the provider filesystem has no `
        + `${missing.join(", ")}, so there is no mutator for this control to make recording.`);
      process.exit(3);
    }
    const fsProxy = new Proxy(fs, {
      /* The receiver is the TARGET and never the proxy: `SynthFS` reads `#mut` and a private field
       * on a proxy receiver throws, so every call is made on the real object. */
      get(target, prop) {
        const v = Reflect.get(target, prop, target);
        if (typeof v !== "function") return v;
        if (RECORDING.includes(prop)) {
          return (...args) => { target[prop](...args); return RECORD; };
        }
        return (...args) => target[prop](...args);
      },
    });
    const durableRow = Object.freeze({ ...usrRow, durable: true, fs: fsProxy });
    const realResolve = mounts.resolve.bind(mounts);
    mounts.resolve = (abs) => {
      const at = realResolve(abs);
      return at.mount === usrRow ? { ...at, mount: durableRow } : at;
    };
  }

  /* DOUBLE 2, and it is stricter than a Store rather than gentler: every entry point a mutation
   * path could reach counts its calls, and the counts are asserted at zero. A real Store needs an
   * I/O worker and an OPFS root, neither of which exists under node. */
  const store_ = {
    vfs: rootVfs,
    readOnly: false,
    journal: () => { io.journal += 1; return 0; },
    openFd: () => { io.openFd += 1; return -EBADF; },
    closeFd: () => 0,
    truncateFd: () => { io.blob += 1; return 0; },
    fsyncFd: () => 0,
    statFd: () => -EBADF,
    dropStaging: () => 0,
    sizeOf: (info) => info,
  };

  const deferred = [];
  const k = {
    mounts,
    store: store_,
    later: (p, fn) => { io.later += 1; deferred.push(fn); },
  };
  const dispatch = buildCalls(k);

  const p = table.alloc();
  p.state = RUNNING;
  p.cwd = "/";
  p.sab = new SharedArrayBuffer(SAB_BYTES);
  p.ctl = new Int32Array(p.sab);
  p.bytes = new Uint8Array(p.sab);

  const nrOf = (name) => {
    const i = SYS_NAME.indexOf(name);
    if (i < 0) {
      console.error(`STALE AS A RIG: the ABI has no syscall named ${JSON.stringify(name)}`);
      process.exit(2);
    }
    return i;
  };

  /** One syscall. Args land in a0.., an inline string or buffer in the byte region. */
  async function sys(name, { args = [], text = null, data = null } = {}) {
    for (let i = A0; i <= A3 + 4; i += 1) p.ctl[i] = 0;
    Atomics.store(p.ctl, LEN_I32, 0);
    p.rlen = 0;
    p.r1 = 0;
    if (text !== null) {
      const b = ENC.encode(text);
      p.bytes.set(b, DATA_OFF);
      Atomics.store(p.ctl, LEN_I32, b.length);
    } else if (data !== null) {
      p.bytes.set(data, DATA_OFF);
      Atomics.store(p.ctl, LEN_I32, data.length);
    }
    args.forEach((v, i) => { p.ctl[A0 + i] = v | 0; });
    deferred.length = 0;
    const r = dispatch[nrOf(name)](p);
    if (r !== PENDING) return r;
    let out = -EINVAL;
    for (const fn of deferred.splice(0)) out = await fn();
    return out;
  }

  /** A -errno as its WASI name, through `errName`, so no clause spells a number. */
  const named = (r) => (typeof r === "number" && r < 0 ? errName(-r) : r);

  /** `stat(2)`'s own record, decoded with `decodeFilestat` — the ABI's declared inverse of what the
   *  handler wrote — so no clause here spells a field offset. An errno NAME where it refused. */
  const statPath = async (path) => {
    const r = await sys("stat", { text: path });
    if (typeof r !== "number" || r < 0) return named(r);
    return decodeFilestat(new DataView(p.sab, DATA_OFF), 0);
  };

  /** The same record for an OPEN fd, which is a different handler reading a different source: the
   *  description's own length rather than a fresh path walk. */
  const statFd = async (fd) => {
    const r = await sys("fstat", { args: [fd] });
    if (typeof r !== "number" || r < 0) return named(r);
    return decodeFilestat(new DataView(p.sab, DATA_OFF), 0);
  };

  /** What a directory LISTS, asked of the filesystem that owns it. One layer above the backing
   *  store, which is the layer `store-not-the-reader` separates: a name written into a store no
   *  `list` reads is a name that never appears here. */
  const listAt = (path) => {
    const at = mounts.resolve(path);
    try {
      return (at.mount.fs.listRel(at.rel) || []).map((e) => e.name).sort();
    } catch (error) {
      return error.code || String(error.message);
    }
  };

  return {
    table, mounts, provider, io, p, sys, named, statPath, statFd, listAt,
    tmpFs, procFs, devFs, rootVfs,
  };
}

// =================================================================================================
// 1. The world this run built, asserted before anything is measured over it. A rig that cannot
//    host its subject is indistinguishable from a subject that is correct (P16), and a measurement
//    taken over a world the rig never built is one of the six species `CLAUDE.md` names.
// =================================================================================================
/* The flag the writable world is mounted with. `mountOp` refuses on `MNT_RO` BEFORE the filesystem
 * is asked, so a store on a mount that keeps the flag reaches nothing — which is exactly what
 * `--control store-on-a-read-only-mount` builds. The plain world keeps the shipped flag. */
const PROVIDER_FLAGS = control && control.providerFlags !== undefined
  ? control.providerFlags : 0;

const plain = await world({ store: false });

clause("the shipped /usr mount is read-only", plain.mounts.at("/usr").readOnly, true);
clause("the shipped /etc mount is read-only", plain.mounts.at("/etc").readOnly, true);
clause("the shipped /bench mount is read-only", plain.mounts.at("/bench").readOnly, true);
clause("the shipped /proc mount is read-only", plain.mounts.at("/proc").readOnly, true);
clause("the shipped /dev mount is read-only", plain.mounts.at("/dev").readOnly, true);
clause("/tmp is NOT read-only, so the positive control has something to write",
  plain.mounts.at("/tmp").readOnly, false);
clauseThat("the rw fixtures really are rw, so the second layer can be asked at all",
  ["/proc-rw", "/dev-rw", "/usr-rw", "/etc-rw", "/bench-rw"]
    .every((at) => plain.mounts.at(at).readOnly === false),
  ["/proc-rw", "/dev-rw", "/usr-rw", "/etc-rw", "/bench-rw"]
    .map((at) => `${at}=${plain.mounts.at(at).readOnly}`).join(" "));
clauseThat("the provider mounts were built by the real mountProvider over the shipped manifests",
  plain.provider.usr.report.entries === USR_ENTRIES.length
  && plain.provider.etc.report.entries === ETC_ENTRIES.length
  && plain.provider.bench.report.entries === BENCH_ENTRIES.length,
  JSON.stringify([plain.provider.usr.report.entries, plain.provider.etc.report.entries,
    plain.provider.bench.report.entries]));
clauseThat("and a file under /usr has real bytes, so a write has something to overwrite",
  plain.provider.usr.fs.bytesAt(`/${USR_ENTRIES[0].name}`).length > 0,
  plain.provider.usr.fs.bytesAt(`/${USR_ENTRIES[0].name}`).length);

/* Nothing persists, structurally. `mountOp` journals only a `durable` mount, and
 * `src/fs/mounts.mjs`
 * makes `durable` mean `type === FS_OPFS`. A store that made a provider mount durable would have
 * every edit appended to the volume's journal and replayed into the OPFS tree on the next boot —
 * which is the opposite of the contract's last clause, and nothing about a working editor can see
 * it. The flag is therefore asserted in BOTH worlds and not only in the writable one. */
for (const at of ["/usr", "/etc", "/bench", "/usr-rw", "/tmp"]) {
  clause(`${at} is not a durable mount, so a mutation there is never journalled`,
    plain.mounts.at(at).durable, false);
}
clause("/ IS durable, so the flag is a reading and not a constant",
  plain.mounts.at("/").durable, true);

// =================================================================================================
// 2. The shipped world: without a store, every mutation under /usr, /etc and /bench refuses
//    EXACTLY as it does today. This is the state the registered suite runs in, and the ~20 EROFS
//    expectations in `scripts/check.py` rest on it, so it is not optional.
//
//    Each refusal is asserted SEPARATELY and BY NAME, through `errName`: the numbers are WASI
//    preview1's, so a clause written against a remembered Linux number fails over a CORRECT
//    refusal (`CLAUDE.md` §Verification, constraint 306).
// =================================================================================================
const EROFS_NAME = errName(EROFS);

/** The path mutations, as (syscall, argument shape). One row per verb the contract names. */
const PATH_MUTATIONS = (base) => [
  ["mkdir", { text: `${base}/newdir`, args: [0o755] }],
  ["rmdir", { text: `${base}/newdir` }],
  ["unlink", { text: `${base}/victim` }],
  ["rename", { text: `${base}/victim\0${base}/moved` }],
  ["chmod", { text: `${base}/victim`, args: [0o777] }],
  ["chown", { text: `${base}/victim`, args: [1, 1] }],
  ["utimes", { text: `${base}/victim`, args: [0, 0, 0, 0] }],
  ["symlink", { text: `target\0${base}/link` }],
  ["link", { text: `${base}/victim\0${base}/second` }],
];

for (const [at, label] of [["/usr", "/usr"], ["/etc", "/etc"], ["/bench", "/bench"]]) {
  for (const [verb, call] of PATH_MUTATIONS(at)) {
    clause(`without a store, ${label} refuses ${verb} with EROFS, by name`,
      plain.named(await plain.sys(verb, call)), EROFS_NAME);
  }
}

/* The second layer, asked with the mount flag out of the way. Same filesystem, mounted rw: the
 * refusal that answers here is `SynthFS`'s own `mutErrno` and nothing else, which is what
 * `--control refuse-is-a-noop` moves. */
for (const verb of ["mkdir", "rmdir", "unlink", "rename", "chmod", "chown", "utimes"]) {
  const call = PATH_MUTATIONS("/usr-rw").find(([v]) => v === verb)[1];
  clause(`with its mount flag removed and no store, /usr STILL refuses ${verb}, by name`,
    plain.named(await plain.sys(verb, call)), EROFS_NAME);
}
clause("with its mount flag removed and no store, /etc STILL refuses unlink, by name",
  plain.named(await plain.sys("unlink", { text: "/etc-rw/victim" })), EROFS_NAME);
clause("with its mount flag removed and no store, /bench STILL refuses unlink, by name",
  plain.named(await plain.sys("unlink", { text: "/bench-rw/victim" })), EROFS_NAME);

/* The fd verbs, whose refusals today are NOT all EROFS and must be named as they are. `atOffset`
 * answers -EROFS for a write on an F_SYNTH description; `HANDLERS.ftruncate` answers -EINVAL,
 * because a synth fd is neither F_FILE nor F_TMP; `HANDLERS.write` answers -ENOSYS, because
 * `KIND_OPS[F_SYNTH]` registers no `write`. Three different answers to "may I edit this", which is
 * why one "it refused" clause would pass for a filesystem that refused for the wrong reason. */
{
  const name = `/usr/${USR_ENTRIES[0].name}`;
  clause("without a store, a write-open under /usr refuses with EROFS, by name",
    plain.named(await plain.sys("open", { text: name, args: [O_WRONLY, 0] })), EROFS_NAME);
  clause("without a store, an O_CREAT open under /usr refuses with EROFS, by name",
    plain.named(await plain.sys("open",
      { text: `/usr/brand-new`, args: [O_WRONLY | O_CREAT, 0o644] })), EROFS_NAME);
  clause("without a store, a path truncate under /usr refuses with EROFS, by name",
    plain.named(await plain.sys("truncate", { text: name, args: [0, 0] })), EROFS_NAME);

  const rofd = await plain.sys("open", { text: name, args: [O_RDONLY, 0] });
  clauseThat("a READ-open under /usr still succeeds, so the refusals above are about writing",
    typeof rofd === "number" && rofd >= 0, rofd);
  clause("without a store, write on a /usr fd refuses with ENOSYS, by name",
    plain.named(await plain.sys("write", { args: [rofd], data: ENC.encode("x") })),
    errName(ENOSYS));
  clause("without a store, pwrite on a /usr fd refuses with EROFS, by name",
    plain.named(await plain.sys("pwrite", { args: [rofd, 1, 0, 0], data: ENC.encode("x") })),
    EROFS_NAME);
  clause("without a store, ftruncate on a /usr fd refuses with EINVAL, by name",
    plain.named(await plain.sys("ftruncate", { args: [rofd, 0, 0] })), errName(EINVAL));
  clause("without a store, fsync on a /usr fd refuses with ENOSYS, by name",
    plain.named(await plain.sys("fsync", { args: [rofd] })), errName(ENOSYS));
  await plain.sys("close", { args: [rofd] });
}

/* The refusal stays AHEAD of the lookup on a read-only mount: a write-open of a name that does not
 * exist is EROFS before it is ENOENT, because `mountOp`/`HANDLERS.open` ask the mount first. The
 * O_CREAT clause above cannot show this — a create of a missing name is what O_CREAT is for — so
 * the ORDER needs a name that is missing and no O_CREAT to excuse it. */
clause("without a store, a write-open of a MISSING name under /usr is EROFS and not ENOENT",
  plain.named(await plain.sys("open", { text: "/usr/no-such-file", args: [O_WRONLY, 0] })),
  EROFS_NAME);

/* The published metadata of a read-only provider mount, and the partner of the two clauses the
 * writable world asserts. A manifest row's own mode carries no write bit and `ProviderTree` ORs one
 * in only for a writable mount, so these two are what make those two a reading rather than a
 * constant. The epoch is `/proc`'s and `/dev`'s, so nothing in the suite sees a timestamp
 * appear. */
clause("without a store, /usr publishes NO owner write bit", await (async () => {
  const info = await plain.statPath(`/usr/${USR_ENTRIES[0].name}`);
  return typeof info === "string" ? info : (info.mode & 0o200) !== 0;
})(), false);
clause("without a store, /usr publishes the epoch and not a clock", await (async () => {
  const info = await plain.statPath(`/usr/${USR_ENTRIES[0].name}`);
  return typeof info === "string" ? info : [Number(info.atimeNs), Number(info.mtimeNs)];
})(), [0, 0]);

clause("no mutation refused under /usr, /etc or /bench appended a journal record",
  plain.io.journal, 0);
clause("...and none of them asked the store for a blob either", plain.io.blob, 0);

// =================================================================================================
// 3. /proc and /dev are unmoved. At both layers, in both worlds, and `/dev/null` still takes a
//    write — constraint 296's exactly-one writable row of a generated mount.
// =================================================================================================
async function generatedMountsRefuse(w, tag) {
  const pid = w.table.slots.find(Boolean).pid;
  for (const [verb, call] of [
    ["mkdir", { text: "/proc/newdir", args: [0o755] }],
    ["rmdir", { text: `/proc/${pid}`, }],
    ["unlink", { text: `/proc/${pid}/status` }],
    ["rename", { text: `/proc/${pid}\0/proc/x` }],
    ["chmod", { text: `/proc/${pid}/status`, args: [0o777] }],
    ["chown", { text: `/proc/${pid}/status`, args: [1, 1] }],
    ["utimes", { text: `/proc/${pid}/status`, args: [0, 0, 0, 0] }],
    ["symlink", { text: "t\0/proc/link" }],
  ]) {
    clause(`${tag}/proc refuses ${verb} with EROFS, by name`,
      w.named(await w.sys(verb, call)), EROFS_NAME);
  }
  for (const [verb, call] of [
    ["unlink", { text: "/dev/trace" }],
    ["mkdir", { text: "/dev/newdir", args: [0o755] }],
    ["rename", { text: "/dev/trace\0/dev/x" }],
  ]) {
    clause(`${tag}/dev refuses ${verb} with EROFS, by name`,
      w.named(await w.sys(verb, call)), EROFS_NAME);
  }
  clause(`${tag}a write-open of /dev/trace refuses with EROFS, by name`,
    w.named(await w.sys("open", { text: "/dev/trace", args: [O_WRONLY, 0] })), EROFS_NAME);
  clause(`${tag}a write-open of /proc refuses with EROFS, by name`,
    w.named(await w.sys("open", { text: `/proc/${pid}/status`, args: [O_WRONLY, 0] })),
    EROFS_NAME);

  /* /dev/null is the one declared sink (constraint 296). `cmd > /dev/null` is the most-used
   * redirection a shell has, and the shell's `>` passes O_CREAT, so both have to be taken. */
  const sink = await w.sys("open", { text: "/dev/null", args: [O_WRONLY | O_CREAT, 0o666] });
  clauseThat(`${tag}/dev/null still opens for writing, being the one declared sink`,
    typeof sink === "number" && sink >= 0, w.named(sink));
  clause(`${tag}/dev/null still TAKES the write`,
    await w.sys("write", { args: [sink], data: ENC.encode("thrown away") }), 11);
  await w.sys("close", { args: [sink] });

  /* And with the mount flag out of the way, the filesystem refuses on its own. This is the pair
   * that makes "both layers" a measurement rather than a sentence. */
  for (const [verb, call] of [
    ["mkdir", { text: "/proc-rw/newdir", args: [0o755] }],
    ["unlink", { text: `/proc-rw/${pid}/status` }],
    ["rename", { text: `/proc-rw/${pid}\0/proc-rw/x` }],
    ["chmod", { text: `/proc-rw/${pid}/status`, args: [0o777] }],
    ["chown", { text: `/proc-rw/${pid}/status`, args: [1, 1] }],
    ["utimes", { text: `/proc-rw/${pid}/status`, args: [0, 0, 0, 0] }],
  ]) {
    clause(`${tag}with its mount flag removed, /proc STILL refuses ${verb}, by name`,
      w.named(await w.sys(verb, call)), EROFS_NAME);
  }
  clause(`${tag}with its mount flag removed, /dev STILL refuses unlink, by name`,
    w.named(await w.sys("unlink", { text: "/dev-rw/trace" })), EROFS_NAME);
  clause(`${tag}with its mount flag removed, /dev STILL refuses mkdir, by name`,
    w.named(await w.sys("mkdir", { text: "/dev-rw/newdir", args: [0o755] })), EROFS_NAME);
}

await generatedMountsRefuse(plain, "");

// =================================================================================================
// 4. The positive control, and it runs every time. `/tmp` is the one mutable in-memory filesystem
//    this tree already has, and the round-trip clauses below are the same shape as `/usr`'s. It is
//    here so a red on `/usr` is about `/usr`: a clause set that can only fail is worth nothing,
//    and `--prove-failure` cannot tell the difference (P16).
// =================================================================================================
async function roundTrip(w, base, tag) {
  const path = `${base}/edited.txt`;
  const FIRST = "the quick brown fox";
  /* Four bytes at offset 4 replace `quic` and NOT `quick`, which is why the expectation below is
   * spelled out rather than built by a second copy of the splice: an expectation derived with the
   * same arithmetic as the thing under test agrees with it however wrong both are. */
  const SECOND = "LAZY";
  const SPLICED = "the LAZYk brown fox";

  const fd = await w.sys("open", { text: path, args: [O_WRONLY | O_CREAT | O_TRUNC, 0o644] });
  clauseThat(`${tag}: open(O_CREAT|O_WRONLY) answers an fd`,
    typeof fd === "number" && fd >= 0, w.named(fd));
  if (typeof fd !== "number" || fd < 0) {
    // Every clause below needs the fd. Recording them as unaskable rather than as failures of
    // their own subject keeps the diagnosis on the open.
    for (const name of [
      `${tag}: write answers the byte count it was given`,
      `${tag}: fsync answers 0`,
      `${tag}: the bytes come back through a FRESH open`,
      `${tag}: and a second write at an offset lands where it was aimed`,
      `${tag}: stat reports the size the writes imply`,
      `${tag}: ftruncate answers 0`,
      `${tag}: and the file is shorter afterwards`,
      `${tag}: mkdir answers 0`,
      `${tag}: unlink answers 0`,
      `${tag}: and the unlinked name is gone`,
    ]) unaskable(name, `the open answered ${w.named(fd)}`);
    return;
  }

  clause(`${tag}: write answers the byte count it was given`,
    await w.sys("write", { args: [fd], data: ENC.encode(FIRST) }), FIRST.length);
  clause(`${tag}: fsync answers 0`, await w.sys("fsync", { args: [fd] }), 0);
  await w.sys("close", { args: [fd] });

  /* The round trip, and the fresh open is the whole point. A write that returns a byte count and
   * stores nothing satisfies the clause above; and `KIND_OPS[F_SYNTH].read` reads `d.bytes`, which
   * is the snapshot taken at OPEN — so a reader holding the old description would see the old
   * bytes however well the write worked. */
  const back = async () => {
    const rfd = await w.sys("open", { text: path, args: [O_RDONLY, 0] });
    if (typeof rfd !== "number" || rfd < 0) return `open: ${w.named(rfd)}`;
    const n = await w.sys("read", { args: [rfd, 256] });
    if (typeof n !== "number" || n < 0) return `read: ${w.named(n)}`;
    const text = DEC.decode(w.p.bytes.subarray(DATA_OFF, DATA_OFF + n));
    await w.sys("close", { args: [rfd] });
    return text;
  };
  clause(`${tag}: the bytes come back through a FRESH open`, await back(), FIRST);

  // A second write at an offset, so the clause is about WHERE bytes land and not only that some
  // did. `pwrite` carries its own offset and never the description's cursor.
  const wfd = await w.sys("open", { text: path, args: [O_WRONLY, 0] });
  const [lo, hi] = packI64(4);
  await w.sys("pwrite", { args: [wfd, SECOND.length, lo, hi], data: ENC.encode(SECOND) });
  await w.sys("close", { args: [wfd] });
  clause(`${tag}: and a second write at an offset lands where it was aimed`,
    await back(), SPLICED);

  clause(`${tag}: stat reports the size the writes imply`,
    (() => {
      const r = w.mounts.resolve(path);
      try { return r.mount.fs.stat(CRED, r.rel).size; } catch (e) { return `${e.code}`; }
    })(), FIRST.length);

  const tfd = await w.sys("open", { text: path, args: [O_RDWR, 0] });
  clause(`${tag}: ftruncate answers 0`,
    await w.sys("ftruncate", { args: [tfd, ...packI64(3)] }), 0);
  await w.sys("close", { args: [tfd] });
  clause(`${tag}: and the file is shorter afterwards`, await back(), FIRST.slice(0, 3));

  clause(`${tag}: mkdir answers 0`,
    await w.sys("mkdir", { text: `${base}/a-new-directory`, args: [0o755] }), 0);
  clause(`${tag}: unlink answers 0`, await w.sys("unlink", { text: path }), 0);
  clause(`${tag}: and the unlinked name is gone`, w.named(await back()), "open: ENOENT");
}

/**
 * The edits a round trip does not reach, asked of the same two mounts for the same reason: a red on
 * `/usr` has to be about `/usr`.
 *
 * Every clause here is a RELATION between what a call answered and what a later READ says, never a
 * return value on its own, because the defect this whole file exists to catch is a verb that
 * answers 0 over a tree no reader is shown. Three of them read a SECOND fd, a FRESH path or a
 * LISTING on purpose: the description carries the backing store, so a clause that wrote and read
 * one fd back passes over a store that is not the object `lookup` reads.
 */
async function editsBeyondTheRoundTrip(w, base, tag) {
  /** Open, read to EOF, close — what a FRESH reader sees, which is the acceptance standard. */
  const slurp = async (path) => {
    const fd = await w.sys("open", { text: path, args: [O_RDONLY, 0] });
    if (typeof fd !== "number" || fd < 0) return `open: ${w.named(fd)}`;
    const n = await w.sys("read", { args: [fd, 4096] });
    await w.sys("close", { args: [fd] });
    if (typeof n !== "number" || n < 0) return `read: ${w.named(n)}`;
    return DEC.decode(w.p.bytes.subarray(DATA_OFF, DATA_OFF + n));
  };
  /** A file with `text` in it, or the errno name that stopped it. `0` and not an fd: the fd is
   *  closed here, and a caller returning it would be returning a number a later clause could read
   *  as a length. */
  const make = async (path, text) => {
    const fd = await w.sys("open", { text: path, args: [O_WRONLY | O_CREAT | O_TRUNC, 0o644] });
    if (typeof fd !== "number" || fd < 0) return `open: ${w.named(fd)}`;
    if (text.length) await w.sys("write", { args: [fd], data: ENC.encode(text) });
    await w.sys("close", { args: [fd] });
    return 0;
  };

  // ---- creating a name, and the two refusals that bound it ----
  {
    const path = `${base}/excl.txt`;
    const made = await make(path, "first");
    clause(`${tag}: a second create with O_EXCL is EEXIST`, [made,
      w.named(await w.sys("open",
        { text: path, args: [O_WRONLY | O_CREAT | O_EXCL, 0o644] }))], [0, errName(EEXIST)]);
  }
  clause(`${tag}: O_CREAT under a parent that does not exist is ENOENT`,
    w.named(await w.sys("open",
      { text: `${base}/no-such-dir/deep.txt`, args: [O_WRONLY | O_CREAT, 0o644] })),
    errName(ENOENT));

  // ---- the cursor: two writes, and the one call that must NOT move it ----
  clause(`${tag}: two writes land end to end and the cursor moved with them`, await (async () => {
    const path = `${base}/cursor.txt`;
    const fd = await w.sys("open", { text: path, args: [O_RDWR | O_CREAT | O_TRUNC, 0o644] });
    if (typeof fd !== "number" || fd < 0) return `open: ${w.named(fd)}`;
    await w.sys("write", { args: [fd], data: ENC.encode("abc") });
    await w.sys("write", { args: [fd], data: ENC.encode("def") });
    const at = w.named(await w.sys("seek", { args: [fd, 0, 0, SEEK_CUR] }));
    await w.sys("close", { args: [fd] });
    return [await slurp(path), at];
  })(), ["abcdef", 6]);

  /* `pwrite` carries its own offset and must leave the description's cursor alone. The cursor is
   * read with SEEK_CUR and NOT with SEEK_END: this file does not grow, so SEEK_END answers 10
   * whether the cursor moved or not and the clause would be about nothing. */
  clause(`${tag}: pwrite lands at its own offset and leaves the cursor where it was`,
    await (async () => {
      const path = `${base}/pwrite.txt`;
      const fd = await w.sys("open", { text: path, args: [O_RDWR | O_CREAT | O_TRUNC, 0o644] });
      if (typeof fd !== "number" || fd < 0) return `open: ${w.named(fd)}`;
      await w.sys("write", { args: [fd], data: ENC.encode("0123456789") });
      const [lo, hi] = packI64(2);
      const n = w.named(await w.sys("pwrite", { args: [fd, 2, lo, hi], data: ENC.encode("XY") }));
      const at = w.named(await w.sys("seek", { args: [fd, 0, 0, SEEK_CUR] }));
      await w.sys("close", { args: [fd] });
      return [n, at, await slurp(path)];
    })(), [2, 10, "01XY456789"]);

  /* Two descriptions on one name see each other, which is the property that separates a writable
   * filesystem from a snapshot — the one `/proc` deliberately does not have. The reading fd is
   * opened BEFORE the write, so a filesystem that snapshotted at `open` fails here. */
  clause(`${tag}: a second fd sees a write made through the first`, await (async () => {
    const path = `${base}/shared.txt`;
    const a = await w.sys("open", { text: path, args: [O_WRONLY | O_CREAT | O_TRUNC, 0o644] });
    if (typeof a !== "number" || a < 0) return `open: ${w.named(a)}`;
    const b = await w.sys("open", { text: path, args: [O_RDONLY, 0] });
    if (typeof b !== "number" || b < 0) return `second open: ${w.named(b)}`;
    await w.sys("write", { args: [a], data: ENC.encode("written through a") });
    const n = await w.sys("read", { args: [b, 64] });
    const seen = typeof n === "number" && n >= 0
      ? DEC.decode(w.p.bytes.subarray(DATA_OFF, DATA_OFF + n))
      : `read: ${w.named(n)}`;
    await w.sys("close", { args: [a] });
    await w.sys("close", { args: [b] });
    return seen;
  })(), "written through a");

  clause(`${tag}: O_APPEND resolves the end per write`, await (async () => {
    const path = `${base}/log.txt`;
    const a = await w.sys("open",
      { text: path, args: [O_WRONLY | O_CREAT | O_TRUNC | O_APPEND, 0o644] });
    if (typeof a !== "number" || a < 0) return `open: ${w.named(a)}`;
    const b = await w.sys("open", { text: path, args: [O_WRONLY | O_APPEND, 0] });
    if (typeof b !== "number" || b < 0) return `second open: ${w.named(b)}`;
    await w.sys("write", { args: [a], data: ENC.encode("one\n") });
    await w.sys("write", { args: [b], data: ENC.encode("two\n") });
    await w.sys("close", { args: [a] });
    await w.sys("close", { args: [b] });
    return slurp(path);
  })(), "one\ntwo\n");

  // ---- the three calls that read or set a LENGTH ----
  /* Growing by truncation, which is the half `roundTrip`'s shortening does not reach: the gap has
   * to read as zeroes and not as whatever the old buffer held. The bytes are compared one by one
   * rather than by length, because a length is satisfied by five bytes of anything. */
  clause(`${tag}: truncate past the end zero-fills`, await (async () => {
    const path = `${base}/grow.txt`;
    const fd = await w.sys("open", { text: path, args: [O_RDWR | O_CREAT | O_TRUNC, 0o644] });
    if (typeof fd !== "number" || fd < 0) return `open: ${w.named(fd)}`;
    await w.sys("write", { args: [fd], data: ENC.encode("ab") });
    const r = w.named(await w.sys("ftruncate", { args: [fd, ...packI64(5)] }));
    await w.sys("close", { args: [fd] });
    const got = await slurp(path);
    return [r, got.length, [...ENC.encode(got)]];
  })(), [0, 5, [97, 98, 0, 0, 0]]);

  clause(`${tag}: fstat reports the size a write just made`, await (async () => {
    const path = `${base}/size.txt`;
    const fd = await w.sys("open", { text: path, args: [O_RDWR | O_CREAT | O_TRUNC, 0o644] });
    if (typeof fd !== "number" || fd < 0) return `open: ${w.named(fd)}`;
    await w.sys("write", { args: [fd], data: ENC.encode("12345") });
    const info = await w.statFd(fd);
    await w.sys("close", { args: [fd] });
    return typeof info === "string" ? info : Number(info.size);
  })(), 5);

  clause(`${tag}: SEEK_END lands on the current length`, await (async () => {
    const path = `${base}/seek.txt`;
    const fd = await w.sys("open", { text: path, args: [O_RDWR | O_CREAT | O_TRUNC, 0o644] });
    if (typeof fd !== "number" || fd < 0) return `open: ${w.named(fd)}`;
    await w.sys("write", { args: [fd], data: ENC.encode("seven!!") });
    const end = w.named(await w.sys("seek", { args: [fd, 0, 0, SEEK_END] }));
    await w.sys("close", { args: [fd] });
    return end;
  })(), 7);

  /* O_TRUNC over a file that ALREADY HAS BYTES, which `roundTrip` cannot ask: its open creates the
   * file in the same call, so there is nothing to empty. */
  clause(`${tag}: O_TRUNC empties an EXISTING file at open`, await (async () => {
    const path = `${base}/trunc.txt`;
    const made = await make(path, "not empty at all");
    if (made !== 0) return made;
    const fd = await w.sys("open", { text: path, args: [O_WRONLY | O_TRUNC, 0] });
    if (typeof fd !== "number" || fd < 0) return `reopen: ${w.named(fd)}`;
    await w.sys("close", { args: [fd] });
    return slurp(path);
  })(), "");

  /* A PATH truncate is deliberately not asked here, and the reason is the rig and not the tree.
   * `HANDLERS.truncate` has two branches: a generated mount is truncated through its own tree, and
   * everything else is an open-truncate-close through `k.store.openFd` — which DOUBLE 2 answers
   * -EBADF by declaration, there being no I/O worker under node. So on /tmp the call cannot reach a
   * length at all (measured: `["EBADF","0123456789"]`), and the clause lives in the provider block
   * below where the synth branch is the one taken. Its return-value partner,
   * `/usr: a path truncate answers 0 with a store`, was /usr-only for the same reason. */

  // ---- directories: a name a listing has to gain and lose ----
  /* An empty directory is implied by nothing, so a tree that still derived its directories from its
   * file rows would lose this name on the next read with nothing raised anywhere. */
  clause(`${tag}: mkdir makes a directory that is EMPTY and still listed`, await (async () => {
    const r = w.named(await w.sys("mkdir", { text: `${base}/newdir`, args: [0o755] }));
    return [r, w.listAt(base).includes("newdir"), w.listAt(`${base}/newdir`)];
  })(), [0, true, []]);

  clause(`${tag}: rmdir takes the name back out of the listing`, await (async () => {
    const r = w.named(await w.sys("rmdir", { text: `${base}/newdir` }));
    return [r, w.listAt(base).includes("newdir")];
  })(), [0, false]);

  clause(`${tag}: unlink of a directory is EISDIR`, await (async () => {
    const d = `${base}/doomed-dir`;
    const r = w.named(await w.sys("mkdir", { text: d, args: [0o755] }));
    if (r !== 0) return `mkdir: ${r}`;
    return w.named(await w.sys("unlink", { text: d }));
  })(), errName(EISDIR));

  clause(`${tag}: rename lists under the new name and under neither the old`, await (async () => {
    const from = `${base}/from.txt`;
    const made = await make(from, "moved");
    if (made !== 0) return made;
    const r = w.named(await w.sys("rename", { text: `${from}\0${base}/to.txt` }));
    const names = w.listAt(base);
    return [r, names.includes("to.txt"), names.includes("from.txt"),
      await slurp(`${base}/to.txt`)];
  })(), [0, true, false, "moved"]);

  /* A rename that moved only the directory's own entry would leave every file under it reachable
   * by the OLD name and listed by neither — which is what a tree keyed by path, rather than one
   * holding containers, gets wrong. */
  clause(`${tag}: rename carries a directory's whole subtree`, await (async () => {
    const r0 = w.named(await w.sys("mkdir", { text: `${base}/tree`, args: [0o755] }));
    if (r0 !== 0) return `mkdir: ${r0}`;
    const made = await make(`${base}/tree/leaf.txt`, "a leaf");
    if (made !== 0) return made;
    const r = w.named(await w.sys("rename", { text: `${base}/tree\0${base}/moved-tree` }));
    return [r, w.listAt(`${base}/moved-tree`), await slurp(`${base}/moved-tree/leaf.txt`),
      w.listAt(base).includes("tree")];
  })(), [0, ["leaf.txt"], "a leaf", false]);

  // ---- the metadata verbs, read back through stat(2) and not through a return value ----
  /* THE OWNER WRITE BIT IS MASKED OUT OF THIS COMPARISON, and that is not a weakening: a writable
   * provider mount ORs one in at publish time, so `chmod 0400` is published as `0600` there and as
   * `0400` on /tmp, and one shared expectation over the full word could only be right for one of
   * them. The bit gets its own pair of clauses below — one on a writable provider mount, one on a
   * read-only one — which is where it is actually the subject. */
  clause(`${tag}: chmod changes the mode stat publishes`, await (async () => {
    const path = `${base}/mode.txt`;
    const made = await make(path, "m");
    if (made !== 0) return made;
    const r = w.named(await w.sys("chmod", { text: path, args: [0o400] }));
    const info = await w.statPath(path);
    return [r, typeof info === "string" ? info : (info.mode & 0o577).toString(8)];
  })(), [0, "400"]);

  clause(`${tag}: chown changes the owner stat publishes`, await (async () => {
    const path = `${base}/owner.txt`;
    const made = await make(path, "o");
    if (made !== 0) return made;
    // chown(2)'s own argument order: a0 is the uid and a1 the gid.
    const r = w.named(await w.sys("chown", { text: path, args: [7, 9] }));
    const info = await w.statPath(path);
    return [r, typeof info === "string" ? info : [info.uid, info.gid]];
  })(), [0, [7, 9]]);

  clause(`${tag}: utimes changes the times stat publishes`, await (async () => {
    const path = `${base}/times.txt`;
    const made = await make(path, "t");
    if (made !== 0) return made;
    const [alo, ahi] = packI64(4_000_000_000);
    const [mlo, mhi] = packI64(5_000_000_000);
    const r = w.named(await w.sys("utimes", { text: path, args: [alo, ahi, mlo, mhi] }));
    const info = await w.statPath(path);
    return [r, typeof info === "string" ? info
      : [Number(info.atimeNs), Number(info.mtimeNs)]];
  })(), [0, [4_000_000_000, 5_000_000_000]]);
}

await roundTrip(plain, "/tmp", "/tmp");
await editsBeyondTheRoundTrip(plain, "/tmp", "/tmp");

/* The metadata verbs on the same mount, so the success half of §5 has a partner that passes
 * today. A verb that answers 0 over a filesystem that cannot do it is the defect; a verb that
 * answers 0 over one that can is the baseline it is read against. */
{
  const base = "/tmp/meta";
  clause("/tmp: mkdir of the fixture answers 0",
    await plain.sys("mkdir", { text: base, args: [0o755] }), 0);
  const fd = await plain.sys("open", { text: `${base}/f`, args: [O_WRONLY | O_CREAT, 0o644] });
  await plain.sys("close", { args: [fd] });
  clause("/tmp: chmod answers 0",
    await plain.sys("chmod", { text: `${base}/f`, args: [0o600] }), 0);
  clause("/tmp: chown answers 0",
    await plain.sys("chown", { text: `${base}/f`, args: [1, 1] }), 0);
  clause("/tmp: utimes answers 0",
    await plain.sys("utimes", { text: `${base}/f`, args: [0, 0, 0, 0] }), 0);
  clause("/tmp: rename answers 0",
    await plain.sys("rename", { text: `${base}/f\0${base}/g` }), 0);
  clause("/tmp: rmdir of a non-empty directory is ENOTEMPTY and not 0",
    plain.named(await plain.sys("rmdir", { text: base })), "ENOTEMPTY");
  clause("every /tmp mutation above left the journal alone too", plain.io.journal, 0);
}

// =================================================================================================
// 5. The writable world. Everything the contract says a store buys, and the one thing it does not.
//
//    If no store knob was discovered the clauses here are UNASKABLE, not failures: a world with
//    nothing to break satisfies "it held" exactly as a correct world does (P16), and reporting a
//    red for an unlanded change would point the diagnosis at the wrong place.
// =================================================================================================
let writable = null;
if (STORE_LANDED) {
  try {
    writable = await world({ store: true, providerFlags: PROVIDER_FLAGS });
  } catch (error) {
    console.error(`STALE AS A RIG: the provider mount refused the store this probe passed.`);
    console.error(`  passed: ${JSON.stringify(Object.keys(storeArgs))} = ${storeValueWhy}`);
    console.error(`  it said: ${(error && error.message) || error}`);
    console.error(`  --store-opt NAME and --store-value true|new:EXPORT override the discovery.`);
    process.exit(2);
  }
}

if (writable) {
  clauseThat("the provider mount accepts a mutable store",
    (() => {
      try {
        writable.provider.usr.fs.mkdir(CRED, "/canary-dir");
        return true;
      } catch {
        return false;
      }
    })(),
    `a direct mkdir on the store-bearing SynthFS still threw; passed `
    + `${JSON.stringify(Object.keys(storeArgs))} = ${storeValueWhy}`);

  for (const at of ["/usr", "/etc", "/bench"]) {
    clause(`${at}: mkdir answers 0 with a store`,
      await writable.sys("mkdir", { text: `${at}/fresh`, args: [0o755] }), 0);
    clause(`${at}: rmdir answers 0 with a store`,
      await writable.sys("rmdir", { text: `${at}/fresh` }), 0);
  }

  await roundTrip(writable, "/usr", "/usr");

  {
    const base = "/usr/meta";
    clause("/usr: mkdir of the fixture answers 0 with a store",
      await writable.sys("mkdir", { text: base, args: [0o755] }), 0);
    const fd = await writable.sys("open", { text: `${base}/f`, args: [O_WRONLY | O_CREAT, 0o644] });
    await writable.sys("close", { args: [fd] });
    clause("/usr: chmod answers 0 with a store",
      await writable.sys("chmod", { text: `${base}/f`, args: [0o600] }), 0);
    clause("/usr: chown answers 0 with a store",
      await writable.sys("chown", { text: `${base}/f`, args: [1, 1] }), 0);
    clause("/usr: utimes answers 0 with a store",
      await writable.sys("utimes", { text: `${base}/f`, args: [0, 0, 0, 0] }), 0);
    clause("/usr: rename answers 0 with a store",
      await writable.sys("rename", { text: `${base}/f\0${base}/g` }), 0);
    clause("/usr: a path truncate answers 0 with a store",
      await writable.sys("truncate", { text: `${base}/g`, args: [0, 0] }), 0);
    clause("/usr: rmdir of a non-empty directory is ENOTEMPTY and not 0",
      writable.named(await writable.sys("rmdir", { text: base })), "ENOTEMPTY");
  }

  await editsBeyondTheRoundTrip(writable, "/usr", "/usr");

  /* The path truncate's round-trip half, which only a generated mount can be asked for in this rig
   * — see the note in `editsBeyondTheRoundTrip`. `HANDLERS.truncate`'s synth branch is the one
   * taken here, and it is a different expression from `ftruncate`'s. */
  clause("/usr: a path truncate shortens the file it names", await (async () => {
    const path = "/usr/ptrunc.txt";
    const fd = await writable.sys("open",
      { text: path, args: [O_WRONLY | O_CREAT | O_TRUNC, 0o644] });
    if (typeof fd !== "number" || fd < 0) return `open: ${writable.named(fd)}`;
    await writable.sys("write", { args: [fd], data: ENC.encode("0123456789") });
    await writable.sys("close", { args: [fd] });
    const r = writable.named(await writable.sys("truncate", { text: path, args: [...packI64(3)] }));
    const rfd = await writable.sys("open", { text: path, args: [O_RDONLY, 0] });
    if (typeof rfd !== "number" || rfd < 0) return `reopen: ${writable.named(rfd)}`;
    const n = await writable.sys("read", { args: [rfd, 256] });
    await writable.sys("close", { args: [rfd] });
    return [r, DEC.decode(writable.p.bytes.subarray(DATA_OFF, DATA_OFF + n))];
  })(), [0, "012"]);

  /* THE SYSTEM'S OWN FILES AND NOT ONLY NEW ONES, which is what this change is for. A probe that
   * only created files would pass over a tree whose MANIFEST rows were immutable, and the whole
   * promise is that a reader may edit any file in the system and get a pristine one back on
   * reload. The row is index 1 so clause `with a store, a file from the provider's own manifest is
   * still readable` goes on reading an untouched one. */
  const OVERWRITTEN = `/usr/${USR_ENTRIES[1].name}`;
  const BROKEN_BY_A_READER = "// BROKEN BY A READER\n";
  clause("/usr: an EXISTING file from the manifest can be overwritten", await (async () => {
    const fd = await writable.sys("open", { text: OVERWRITTEN, args: [O_WRONLY | O_TRUNC, 0] });
    if (typeof fd !== "number" || fd < 0) return `open: ${writable.named(fd)}`;
    await writable.sys("write", { args: [fd], data: ENC.encode(BROKEN_BY_A_READER) });
    await writable.sys("close", { args: [fd] });
    const rfd = await writable.sys("open", { text: OVERWRITTEN, args: [O_RDONLY, 0] });
    if (typeof rfd !== "number" || rfd < 0) return `reopen: ${writable.named(rfd)}`;
    const n = await writable.sys("read", { args: [rfd, 4096] });
    await writable.sys("close", { args: [rfd] });
    return DEC.decode(writable.p.bytes.subarray(DATA_OFF, DATA_OFF + n));
  })(), BROKEN_BY_A_READER);

  clause("/usr: unlink of a MANIFEST file leaves stat answering ENOENT", await (async () => {
    const path = `/usr/${USR_ENTRIES[2].name}`;
    const r = writable.named(await writable.sys("unlink", { text: path }));
    const info = await writable.statPath(path);
    return [r, typeof info === "string" ? info : "it still stats"];
  })(), [0, "ENOENT"]);

  /* The published mode, in the world where the mount accepts writes. A manifest row carries no
   * write bit — `DEFAULT_MODE` is 0o555 — so the bit on a readable stat can only have come from the
   * MOUNT. A mode of `r-xr-xr-x` on a file that takes a write is a live-looking refusal, which is
   * the inverse of the defect `CLAUDE.md` names; its read-only partner is asserted in the plain
   * world below, so neither clause is about a constant. */
  clause("with a store, /usr publishes the owner write bit", await (async () => {
    const info = await writable.statPath(`/usr/${USR_ENTRIES[0].name}`);
    return typeof info === "string" ? info : (info.mode & 0o200) !== 0;
  })(), true);
  clause("with a store, /usr publishes a clock and not the epoch", await (async () => {
    const info = await writable.statPath(`/usr/${USR_ENTRIES[0].name}`);
    return typeof info === "string" ? info
      : [Number(info.atimeNs) > 0, Number(info.mtimeNs) > 0];
  })(), [true, true]);

  /* `link` keeps refusing beside `symlink`, and for the OTHER reason: a generated tree has no
   * inode to give a second name to. Asserted by name, and then asserted to have left no row —
   * a refusal that still created the name is the worse of the two failures. */
  clause("with a store, /usr STILL refuses link, and the name is EPERM",
    writable.named(await writable.sys("link",
      { text: `/usr/${USR_ENTRIES[0].name}\0/usr/second-name` })), errName(EPERM));
  clauseThat("...and neither symlink nor link left a name behind",
    !writable.listAt("/usr").includes("link")
    && !writable.listAt("/usr").includes("second-name"),
    JSON.stringify(writable.listAt("/usr")));

  /* The second of the two independent facts the no-journal clause rests on, asserted directly
   * because `io.journal === 0` holds over a tree with no mount mechanism at all: the filesystem's
   * own mutators hand back NO op record, which `mountOp` reads as a legal no-op. */
  clause("a provider mutation produces NO op record",
    (() => {
      try { return writable.provider.usr.fs.mkdir(CRED, "/norecord", {}); } catch (error) {
        return error.code || String(error.message);
      }
    })(), null);

  /* THE RELOAD, as the only thing a node probe can ask for it: a SECOND mount of the same manifest
   * through the same `mountProvider`, which is what the next boot does. The baseline is the PLAIN
   * world's bytes for the same name and never a literal, and the edited world is asserted to differ
   * from both — a "pristine" clause whose two sides were never made different is satisfied by a
   * mount that forgot how to write. */
  {
    const rel = `/${USR_ENTRIES[1].name}`;
    const fresh = await mountProvider(
      { id: "local", entries: USR_ENTRIES, fetchImpl: origin, ...storeArgs });
    const asFresh = DEC.decode(fresh.fs.bytesAt(rel));
    const asShipped = DEC.decode(plain.provider.usr.fs.bytesAt(rel));
    const asEdited = DEC.decode(writable.provider.usr.fs.bytesAt(rel));
    clause("a FRESH mount over the same manifest is pristine", [asFresh === asShipped,
      asEdited === BROKEN_BY_A_READER, asFresh === asEdited], [true, true, false]);
    clauseThat("...and the fresh mount never gained the names the edited one did",
      !fresh.fs.listRel("/").map((e) => e.name).includes("ptrunc.txt"),
      JSON.stringify(fresh.fs.listRel("/").map((e) => e.name)));
  }

  /* A generated filesystem reports no blocks whether or not it is writable, which is honest about
   * having none and is what `df` draws a dash from. Asserted so a future capacity is a reviewed
   * change, and asked through the DISPATCHER as well, because a `statfs` that refuses a path under
   * a writable mount is a `df` with nothing in it. */
  clause("a provider statfs reports no blocks, writable or not",
    [writable.provider.usr.fs.statfs().blocks, plain.provider.usr.fs.statfs().blocks], [0, 0]);
  clauseThat("...and statfs answers through the dispatcher for a path under a writable mount",
    (await writable.sys("statfs", { text: `/usr/${USR_ENTRIES[0].name}` })) >= 0,
    writable.named(await writable.sys("statfs", { text: `/usr/${USR_ENTRIES[0].name}` })));

  /* Symlink keeps refusing, and it is not an oversight. `SynthFS.lstat` throws EIO on a LINK node,
   * so a link a store accepted would be a name no `lstat` could describe and `src/kernel/synth.mjs`
   * would answer EIO for a file the reader had just made. The errno is asserted by name rather than
   * as "it refused": a symlink that refuses for the wrong reason is indistinguishable otherwise. */
  const symErr = writable.named(await writable.sys("symlink", { text: "target\0/usr/link" }));
  /* EPERM is PINNED and the contract left the name open, which is the one place this file asserts
   * a choice rather than a requirement. Pinned rather than written as a disjunction of plausible
   * names, because "it refused with one of three" passes for a filesystem that refused for the
   * wrong reason — and a measured name makes a future change of it a reviewable diff instead of a
   * silent drift. EPERM is also the answer POSIX gives for an operation a filesystem does not
   * support, which is what this is. */
  clause("with a store, /usr STILL refuses symlink, and the name is EPERM",
    symErr, errName(EPERM));
  /* The separate clause above it, because a success is not a wrong name: a store that ACCEPTED a
   * symlink would leave a name `SynthFS.lstat` answers EIO for, and the diagnosis for that is not
   * "the errno moved". */
  clauseThat("...and symlink did not SUCCEED", symErr !== 0, `symlink answered ${symErr}`);

  /* The existing base is still there. A store that replaced the mount rather than overlaying it
   * would answer every write and serve an empty /usr, which looks like a working editor on a
   * system with no programs in it. */
  clauseThat("with a store, a file from the provider's own manifest is still readable",
    writable.provider.usr.fs.bytesAt(`/${USR_ENTRIES[0].name}`).length > 0,
    "the manifest's own bytes went missing when the store arrived");
  clauseThat("...and /usr still lists what the manifest implied",
    writable.provider.usr.fs.listRel("/").length >= 1,
    JSON.stringify(writable.provider.usr.fs.listRel("/")));

  // Nothing persists. The only two channels a provider mutation could reach durable state through
  // under this kernel are the journal and the blob store, and both are counted.
  clause("with a store, no edit under /usr appended a journal record", writable.io.journal, 0);
  clause("...and none of them asked the store for a blob", writable.io.blob, 0);
  clause("...and the three provider mounts are still not durable",
    ["/usr", "/etc", "/bench"].map((at) => writable.mounts.at(at).durable), [false, false, false]);
  clause("...and no mutation parked, so none of them reached journalMeta", writable.io.later, 0);

  // /proc and /dev are unmoved in THIS world too, which is the clause the brief's first control is
  // about: a store wired to a generated mount must not follow the provider mounts.
  await generatedMountsRefuse(writable, "with a store, ");

} else {
  for (const name of [
    "the provider mount accepts a mutable store",
    "/usr: mkdir answers 0 with a store",
    "/usr: the bytes come back through a FRESH open",
    "with a store, /usr STILL refuses symlink, and the name is EPERM",
    "with a store, no edit under /usr appended a journal record",
  ]) {
    unaskable(name, "no new option was found on SynthFS's constructor or on mountProvider, "
      + "so this tree has no store to give a mount");
  }
}

// =================================================================================================
// The score.
// =================================================================================================
const byName = new Map(clauses.map((c) => [c.name, c]));
let problems = 0;

console.log(`\nwritable base — over the REAL src/kernel/calls.mjs, src/kernel/synth.mjs and `
  + `src/kernel/providerfs.mjs`);
console.log(`  store knob: ${STORE_LANDED ? `${JSON.stringify(knobs)} = ${storeValueWhy}`
  : "NONE FOUND — the change has not landed in this tree"}`);
console.log(`  provider mount flags this run: ${PROVIDER_FLAGS === MNT_RO ? "MNT_RO" : "rw"}`);
console.log(`  control: ${wanted || "(none)"}${PROVE ? "   --prove-failure" : ""}`);

if (clauses.length !== byName.size) {
  const seen = new Set();
  const dup = clauses.map((c) => c.name).find((n) => (seen.has(n) ? true : (seen.add(n), false)));
  console.log(`  [BAD ] two clauses share the name ${JSON.stringify(dup)}, so a control cannot `
    + "name one of them");
  problems += 1;
}
if (clauses.length === 0) {
  console.log("  [BAD ] no clause was asked at all");
  problems += 1;
}

if (PROVE) {
  /* EVERY expectation inverted, so the run MUST report a failure for each. A `--prove-failure`
   * that reaches one expression and prints `failed: 0` in every world is the INERT species
   * `CLAUDE.md` names; this one is scored per clause and names any that did not fire. */
  let fired = 0;
  let unread = 0;
  for (const c of clauses) {
    /* The expectation becomes its own negation, so a clause that PASSED now reports a failure.
     * A clause that was already failing is reported as that, and not counted: an inversion of a
     * broken clause proves nothing about the clause. */
    if (c.ok) fired += 1;
    else console.log(`  [INERT] ${c.name} — it was ALREADY failing, so inverting proves nothing`);
    /* And the reading must exist. `undefined === undefined` inverts and fires exactly as a live
     * measurement does, which is the shape a clause over a field nobody wrote takes — P16's
     * eighth instance, one level up. */
    if (c.got === undefined) {
      unread += 1;
      console.log(`  [UNREAD] ${c.name} — its reading is \`undefined\`, so the clause is about `
        + "nothing");
    }
  }
  console.log(`${fired} of ${clauses.length} inverted clause(s) fired`
    + (unread ? `, ${unread} with no reading at all` : ""));
  if (unread) process.exit(1);
  if (absent.length) console.log(`  ${absent.length} clause(s) were unaskable and not inverted`);
  if (fired !== clauses.length || clauses.length === 0) {
    console.log("the proof FAILED: an expectation with no error path verifies nothing");
    process.exit(1);
  }
  console.log("ok — every expectation was shown capable of failing");
  process.exit(0);
}

if (!control) {
  for (const c of clauses) {
    console.log(`  [${c.ok ? " ok " : "FAIL"}] ${c.name}`
      + (c.ok ? "" : `  got ${JSON.stringify(c.got)} want ${JSON.stringify(c.want)}`));
    if (!c.ok) problems += 1;
  }
  for (const a of absent) console.log(`  [ -- ] ${a.name} — UNASKABLE: ${a.why}`);
  console.log(`${clauses.length - (problems)} of ${clauses.length} clause(s) as wanted`
    + (absent.length ? `, ${absent.length} unaskable` : ""));
} else {
  if (control.needsStore && !writable) {
    console.log(`control ${wanted}: SUBJECT ABSENT. It needs the store, and this tree has none.`);
    console.log("  Nothing was provoked, so nothing was proved. This is not a pass.");
    process.exit(3);
  }
  const declared = new Set(control.moves);
  const declaredAbsent = new Set(control.unaskable || []);
  const absentNames = new Set(absent.map((a) => a.name));
  for (const name of declared) {
    if (!byName.has(name)) {
      console.log(`  [BAD ] ${name} — declared to MOVE and not a clause in this run`
        + (absentNames.has(name) ? "; it went UNASKABLE, which is the other declaration" : ""));
      problems += 1;
    }
  }
  /* A clause that stopped being answerable is a third state, and it is scored in both directions:
   * one the control did not declare is a world it did not mean to build, and one it declared that
   * is still answerable is a declaration that has gone stale. */
  for (const name of declaredAbsent) {
    if (!absentNames.has(name)) {
      console.log(`  [BAD ] ${name} — declared to go UNASKABLE and it was still asked`);
      problems += 1;
    }
  }
  for (const a of absent) {
    const good = declaredAbsent.has(a.name);
    console.log(`  [${good ? " ok " : "BAD "}] absent ${a.name} — ${a.why}`);
    if (!good) problems += 1;
  }
  for (const c of clauses) {
    const want = declared.has(c.name);
    const moved = !c.ok;
    const good = moved === want;
    console.log(`  [${good ? " ok " : "FAIL"}] ${moved ? "moved " : "held  "} ${c.name}`
      + (good ? "" : want ? "  — declared to MOVE and it HELD"
        : `  — not declared, got ${JSON.stringify(c.got)} want ${JSON.stringify(c.want)}`));
    if (!good) problems += 1;
  }
  console.log(`control ${wanted}: ${control.why}`);
  console.log(`  ${declared.size} clause(s) declared to move, of ${clauses.length}`);
  if (declared.size === 0) {
    console.log("  [BAD ] a control that declares no clause is satisfied by any failure");
    problems += 1;
  }
}

if (problems) {
  console.log(`${problems} problem(s)`);
  process.exit(1);
}
if (!STORE_LANDED && !control) {
  console.log("SUBJECT PARTLY ABSENT: no mount in this tree can be given a store, so the writable "
    + "half was not measured. Every clause that could be asked was asked and held.");
  process.exit(3);
}
console.log("ok");
