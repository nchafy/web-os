/**
 * WHAT DOES A DROP DO WHEN ONE OF ITS FILES IS REFUSED? M28's refusal arithmetic under plain node.
 *
 * `bench/m28-upload/probe.py` drives the gesture a reader makes and every file in it LANDS, so the
 * only refusal branch it reaches is the batch ceiling, which returns before a file is ever staged.
 * This reads the other side: `deliver`'s per-file loop, and the four negative errnos `#stageOne`
 * can answer with. That loop contained a ReferenceError for one week (`82f4e7c`, 2026-12-04) and
 * nothing could see it — see `--control broken-counter`.
 *
 * THE FILESYSTEM IS REAL AND THAT IS THE POINT (constraint 98). `src/kernel/tmpfs.mjs` imports
 * `src/abi.mjs` and the pure `src/fs/`, so the mount that refuses a name here is the mount that
 * refuses it in the product — a fake would have to be TRUSTED to refuse EEXIST on `excl: true`,
 * and EEXIST is the branch this file exists for. Only the data object is a stub, and only because
 * `DataObjects` wants a window manager: it is reached AFTER the loop, so no clause below depends
 * on it being gentle or strict.
 *
 * A FINDING THIS FILE RECORDS AND DOES NOT ASSERT: `stats.refusedLongName` is DEAD, and no clause
 * below can move it. `checkName` bounds a name in BYTES (`hostfiles.mjs:78`, deliberately — a
 * `dirent`'s name field is bytes) and the VFS bounds it in CHARACTERS (`src/fs/vfs.mjs:326`, `:596`,
 * `:609`). A string's byte length is never below its character length, so a name the VFS would
 * refuse ENAMETOOLONG was already refused before staging, and `#stageOne`'s ENAMETOOLONG arm has no
 * reachable caller. Asserting a counter that stays 0 forever would be asserting a tautology; the
 * clause that holds the reachable half is "...and NOT as a long-name staging refusal".
 *
 *   node bench/m28-upload/probe.mjs
 *   node bench/m28-upload/probe.mjs --control broken-counter
 *   node bench/m28-upload/probe.mjs --control space-counted-as-name
 */
import { MountTable, FS_TMPFS, FS_OPFS } from "../../src/fs/mounts.mjs";
import { VFS } from "../../src/fs/vfs.mjs";
import { TmpFS } from "../../src/kernel/tmpfs.mjs";
import { EINVAL, NAME_MAX, errName } from "../../src/abi.mjs";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const HOSTFILES = new URL("../../src/kernel/hostfiles.mjs", import.meta.url);

/**
 * THE CONTROLS, AS SOURCE SUBSTITUTIONS over the module that ships — `scripts/check.py`'s
 * `_patch_tree` idiom, which is the only honest way to measure what a defect costs: a clause
 * written against a hand-copied reproduction tests the copy.
 *
 * Each names the subset it MUST move. A control satisfied by any failure verifies nothing.
 */
const CONTROLS = {
  "broken-counter": {
    why: "the counter arms test `r`, an identifier no scope declares — the defect as it shipped",
    find: "else if (at === -ENAMETOOLONG) this.stats.refusedLongName += 1;",
    with: "else if (r === -ENAMETOOLONG) this.stats.refusedLongName += 1;",
    moves: [
      "a duplicate name in one drop does not throw",
      "the second is refused EINVAL",
      "the refusal names the file",
      "the refusal carries EINVAL",
      "the gesture was still delivered",
    ],
  },
  "space-counted-as-name": {
    why: "a full mount reported as the reader's filename, which is what 82f4e7c set out to stop: "
       + "a reader told the wrong fact renames a file to fix a disk that is full",
    find: "if (at === -ENOSPC) this.stats.refusedSpace += 1;",
    with: "if (at === -ENOSPC) this.stats.refusedName += 1;",
    moves: ["...and is counted as space", "...and never as a name"],
  },
};

const argv = process.argv.slice(2);
const wanted = argv.includes("--control") ? argv[argv.indexOf("--control") + 1] : null;
if (wanted && !CONTROLS[wanted]) {
  console.error(`no control named ${JSON.stringify(wanted)}. Have: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}

/** Import the module that ships, or a patched copy of it. The patch MUST match exactly once. */
async function loadHostFiles(control) {
  if (!control) return import(HOSTFILES.href);
  const src = readFileSync(HOSTFILES, "utf8");
  const hits = src.split(control.find).length - 1;
  if (hits !== 1) {
    console.error(`control patch matched ${hits} times, not once: ${JSON.stringify(control.find)}`);
    process.exit(2);
  }
  // The copy lands outside the tree, so its relative imports are re-pointed at the real files
  // rather than resolved against a temp directory that holds nothing.
  const patched = src.replace(control.find, control.with)
    .replace(/from "\.\.\/abi\.mjs"/g, `from ${JSON.stringify(new URL("../../src/abi.mjs", import.meta.url).href)}`);
  const at = join(mkdtempSync(join(tmpdir(), "m28-control-")), "hostfiles.mjs");
  writeFileSync(at, patched);
  return import(pathToFileURL(at).href);
}

const mod = await loadHostFiles(CONTROLS[wanted]);
const { HostFiles, STAGE_FRACTION, STAGE_KEEP } = mod;

const clauses = [];
const clause = (name, got, want) => clauses.push({ name, got, want, ok: got === want });

/** A gesture's world: a real TmpFS at `/tmp`, and a data object stub that accepts every drop. */
function world({ limit = 1024 * 1024 } = {}) {
  const posts = [];
  /* THE SHAPE THE PRODUCT HAS: an OPFS root with the staging mount under `/tmp`, because
   * `docs/ABI.md` makes `/` always OPFS and `MountTable.add` asserts it. The root is never
   * written here — `STAGE_DIR` is under `/tmp` — so it needs no blob store. */
  const mounts = new MountTable();
  const root = new VFS({ now: () => 1 });
  mounts.add("/", { fs: root, type: FS_OPFS });
  root.mkdir({ uid: 0, gid: 0 }, "tmp", { mode: 0o1777 });
  mounts.add("/tmp", { fs: new TmpFS({ limit }), type: FS_TMPFS });
  const data = {
    offered: [],
    mayDropOn: () => true,
    hostDrop(win, x, y, paths) { this.offered.push(paths); return { offer: 1, id: 7 }; },
  };
  const host = new HostFiles({
    mounts: () => mounts, data, post: (m) => posts.push(m), now: () => 1,
  });
  return { host, posts, data, mounts };
}

const bytes = (n, fill = 65) => new Uint8Array(n).fill(fill);

/** Call `deliver` and report what came back, including a THROW — which is the whole subject. */
function deliver(host, files) {
  try {
    return { rc: host.deliver({ win: 1, x: 0, y: 0, files }) };
  } catch (e) {
    return { threw: `${e && e.constructor ? e.constructor.name : "?"}: ${e && e.message}` };
  }
}

// ---------------------------------------------------------------------------------------------
// 1. TWO FILES OF ONE NAME IN ONE DROP. `#stageOne`'s docstring names this case as expected and
//    reader-reachable — a Finder search view drags `a/x.txt` and `b/x.txt` as two `x.txt` — and
//    says the second is "reported rather than numbered". `excl: true` makes the tmpfs answer
//    EEXIST, which `#stageOne` maps to -EINVAL.
{
  const { host, posts } = world();
  const out = deliver(host, [
    { name: "x.txt", bytes: bytes(8) },
    { name: "x.txt", bytes: bytes(8) },
  ]);
  clause("a duplicate name in one drop does not throw", out.threw || "no throw", "no throw");
  // THE POSITIVE CONTROL FOR THE READ: a throw on the FIRST file would move every clause above
  // and look like a well-reported refusal. This one holds under `broken-counter`.
  clause("the first file still landed", host.stats.staged, 1);
  clause("the second is refused EINVAL", host.stats.refusedName, 1);
  const last = host.last || {};
  const refusal = (last.refusals || [])[0] || {};
  clause("the refusal names the file", refusal.name || null, "x.txt");
  clause("the refusal carries EINVAL", refusal.errno === -EINVAL ? errName(EINVAL) : refusal.errno,
         errName(EINVAL));
  clause("the gesture was still delivered", last.ok === true, true);
  clause("no error was posted for it",
         posts.filter((m) => m.t === "host-files-error").length, 0);
}

// ---------------------------------------------------------------------------------------------
// 2. A NAME LONGER THAN `NAME_MAX`, which `checkName` refuses BEFORE staging — so this is the
//    counter that must NOT move, and it is here to keep clause 1's counter honest. Without it,
//    a fix that routed every refusal to `refusedName` would satisfy clause 1 and be wrong.
{
  const { host } = world();
  const out = deliver(host, [{ name: "y".repeat(NAME_MAX + 1), bytes: bytes(8) }]);
  clause("an over-long name does not throw", out.threw || "no throw", "no throw");
  clause("it is refused before staging", host.stats.staged, 0);
  clause("...and counted as a name refusal", host.stats.refusedName, 1);
  clause("...and NOT as a staging failure", host.stats.stageFailed, 0);
  clause("...and NOT as a long-name staging refusal", host.stats.refusedLongName, 0);
}

// ---------------------------------------------------------------------------------------------
// 3. THE MOUNT RUNS OUT. The one branch that was already reachable, kept so the fix is shown not
//    to have moved it: -ENOSPC is the only errno the broken line never evaluated `r` for, which
//    is why a reader could upload for a week without meeting the defect.
//
//    THE MOUNT IS FILLED FROM OUTSIDE THE GESTURE, and it has to be: both of `deliver`'s own
//    ceilings are DERIVED from `fs.limit`, so a drop that obeys them can never exhaust the mount
//    by itself. `/tmp` is 1777 (`src/kernel/tmpfs.mjs`), so another process's file is exactly
//    where the missing space comes from in the product.
{
  const limit = 64 * 1024;
  const { host, mounts } = world({ limit });
  const tmp = mounts.resolve("/tmp/hog");
  const hog = tmp.mount.fs;
  const d = hog.openDecision({ uid: 0, gid: 0 }, tmp.rel,
                              { create: true, excl: true, wantW: true, mode: 0o644 });
  hog.write(d.ino, 0, bytes(limit - 512, 90));
  const out = deliver(host, [{ name: "a.bin", bytes: bytes(4096) }]);
  clause("a full mount does not throw", out.threw || "no throw", "no throw");
  clause("...and is counted as space", host.stats.refusedSpace, 1);
  clause("...and never as a name", host.stats.refusedName, 0);
  clause("...and never as a staging failure", host.stats.stageFailed, 0);
}

// ---------------------------------------------------------------------------------------------
// 4. EVERY FILE REFUSED answers -EINVAL for the gesture and stages nothing, so a drop of two
//    identically-named files with no first-comer cannot leave bytes behind.
{
  const { host } = world();
  const bad = "z".repeat(NAME_MAX + 1);
  const out = deliver(host, [{ name: bad, bytes: bytes(4) }, { name: bad, bytes: bytes(4) }]);
  clause("a wholly-refused drop does not throw", out.threw || "no throw", "no throw");
  clause("...and answers EINVAL", out.rc === -EINVAL ? errName(EINVAL) : out.rc, errName(EINVAL));
  clause("...and staged nothing", host.stats.staged, 0);
}

// ---------------------------------------------------------------------------------------------
// 5. THE COUNTERS ARE DISJOINT, which is what `82f4e7c` set out to make true: the sum of the
//    per-reason counters equals the number of refusals reported, over one drop that trips two
//    different reasons at once.
{
  const { host } = world();
  deliver(host, [
    { name: "k.txt", bytes: bytes(8) },
    { name: "k.txt", bytes: bytes(8) },
    { name: "w".repeat(NAME_MAX + 1), bytes: bytes(8) },
  ]);
  const s = host.stats;
  const counted = s.refusedName + s.refusedLongName + s.refusedSpace + s.refusedBig + s.stageFailed;
  clause("one counter per refusal, and no refusal uncounted",
         counted, ((host.last || {}).refusals || []).length);
}

// ---------------------------------------------------------------------------------------------
// The score. Under a control, the declared subset MUST move and everything else MUST hold — both
// halves, because a control that takes the whole file down proves nothing about the clause it
// claims to be about.
const control = CONTROLS[wanted];
const byName = new Map(clauses.map((c) => [c.name, c]));
let problems = 0;

if (!control) {
  for (const c of clauses) {
    console.log(`  [${c.ok ? " ok " : "FAIL"}] ${c.name}` +
                (c.ok ? "" : `  got ${JSON.stringify(c.got)} want ${JSON.stringify(c.want)}`));
    if (!c.ok) problems += 1;
  }
  console.log(`${clauses.length - problems} of ${clauses.length} clause(s) as wanted`);
} else {
  const declared = new Set(control.moves);
  for (const name of declared) {
    if (!byName.has(name)) {
      console.log(`  [BAD ] ${name} — declared by the control and not a clause in this file`);
      problems += 1;
    }
  }
  for (const c of clauses) {
    const want = declared.has(c.name);
    const moved = !c.ok;
    const good = moved === want;
    console.log(`  [${good ? " ok " : "FAIL"}] ${moved ? "moved " : "held  "} ${c.name}` +
                (good ? "" : want ? "  — declared to MOVE and it held"
                                  : `  — not declared, got ${JSON.stringify(c.got)}`));
    if (!good) problems += 1;
  }
  console.log(`control ${wanted}: ${control.why}`);
  console.log(`  ${declared.size} clause(s) declared to move, of ${clauses.length}`);
}

if (problems) {
  console.log(`${problems} problem(s)`);
  process.exit(1);
}
console.log("ok");
