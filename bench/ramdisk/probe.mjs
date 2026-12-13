// DOES THE KERNEL'S REAL STORAGE EDGE WORK OVER THE RAMDISK? Under plain node, no browser.
//
//     node bench/ramdisk/probe.mjs
//     node bench/ramdisk/probe.mjs --control no-lock      # the device turns gentler
//     node bench/ramdisk/probe.mjs --control no-sparse    # a gap stops reading as zeros
//
// IT DRIVES `makeIoCore` ITSELF and never a copy of it. That is the whole point of the fallback's
// shape: the refcount table, the exclusive-lock arbitration (constraint 47), the copy-on-write
// swing and the journal's sequence rule are `src/kernel/iocore.mjs`'s ONE implementation, and the
// ramdisk is handed to it where an OPFS root would go. A probe written against a second storage
// edge would be testing the second edge.
//
// WHY IT CAN RUN UNDER NODE AT ALL: `src/kernel/iocore.mjs` imports only `src/abi.mjs`,
// `src/fs/vfs.mjs` and `src/fs/journal.mjs`, all of which are pure by standing constraint, and the
// ramdisk needs no platform at all. So the fallback's correctness is gated in milliseconds rather
// than behind a browser — which is what `scripts/fsfuzz.py` already buys for the codecs.
//
// THE PROCESS SAB IS REAL. `IO_WRITE` and `IO_READ` move bytes through the CALLING PROCESS'S OWN
// SharedArrayBuffer, zero-copy, while that process is parked. node has `SharedArrayBuffer`, so the
// probe registers one and the zero-copy path is the one exercised rather than a buffer stand-in.

import {
  IO_OPEN, IO_WRITE, IO_FSYNC, IO_CLOSE, IO_READ, IO_BLOB_OPEN, IO_TRUNCATE, IO_FREE,
  IO_LIST, IO_READ_ALL, IO_WRITE_ALL, IO_JOURNAL, IO_SIZE, IO_STATS, IO_LOCK,
  BOOT_LOCK_BUDGET_MS, BOOT_LOCK_FIRST_MS, EBADF,
} from "../../src/abi.mjs";
import { encodeRecord } from "../../src/fs/journal.mjs";
import { makeIoCore } from "../../src/kernel/iocore.mjs";

const control = (() => {
  const i = process.argv.indexOf("--control");
  return i < 0 ? "" : String(process.argv[i + 1] || "");
})();

/**
 * WHAT EACH CONTROL REPLACES IN THE REAL DEVICE, as (needle, replacement).
 *
 * THE PATCH IS TO `src/kernel/ramdisk.mjs` ITSELF, in a copy that is then imported, and the
 * expectations below DO NOT KNOW WHICH WORLD THEY ARE IN. The first draft of this probe branched
 * its lock clause on `control === "no-lock"` and expected no error in that world, so the control
 * moved nothing and verified nothing — a check weakened until it passed, which is the one thing a
 * control exists to catch. A needle that has moved is fatal: a control that patches nothing scores
 * the healthy world as the fault world.
 */
const CONTROLS = {
  // Constraint 47's arbitration is the CORE's, but a device that never refuses a second handle
  // makes the core's table unfalsifiable from here — and OPFS does refuse, so a device that does
  // not is gentler than the thing it stands for.
  "no-lock": [
    "    if (file.locked) {",
    "    if (false) {",
  ],
  // A gap must read as zeros, or a torn journal record replays as garbage rather than as a record
  // that fails its CRC — which is what `scripts/fsfuzz.py` is pointed at.
  "no-sparse": [
    "    if (at > file.size) file.bytes.fill(0, file.size, at);",
    "    if (false) file.bytes.fill(0, file.size, at);",
  ],
};

/** The device module for this run: the real one, or a patched copy imported from a temp file. */
async function loadDevice() {
  if (!control) return import("../../src/kernel/ramdisk.mjs");
  const pair = CONTROLS[control];
  if (!pair) {
    console.error(`no such control ${control}; have ${Object.keys(CONTROLS).join(", ")}`);
    process.exit(2);
  }
  const [needle, replacement] = pair;
  const { readFileSync, writeFileSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const src = new URL("../../src/kernel/ramdisk.mjs", import.meta.url);
  const text = readFileSync(src, "utf8");
  const hits = text.split(needle).length - 1;
  if (hits !== 1) {
    console.error(`STALE AS A RIG: control ${control} needs its needle exactly once in `
      + `src/kernel/ramdisk.mjs and found ${hits}.\n  needle: ${needle}`);
    process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), "webos-ramdisk-control-"));
  const out = join(dir, "ramdisk.mjs");
  writeFileSync(out, text.replace(needle, replacement));
  return import(`file://${out}`);
}

const { makeRamRoot, selfTest } = await loadDevice();

/** A fresh device. In a control world this is the PATCHED device, and nothing below branches. */
function device() {
  return makeRamRoot();
}

const notes = [];
const core = makeIoCore({ note: (why) => notes.push(why) });

const failures = [];
let checked = 0;
const is = (what, got, want) => {
  checked += 1;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) failures.push(`${what}: got ${a}, want ${b}`);
};
const ok = (what, cond, saw) => {
  checked += 1;
  if (!cond) failures.push(`${what}: ${saw}`);
};

const PID = 7;
const SAB_BYTES = 1 << 16;
const sab = new SharedArrayBuffer(SAB_BYTES);
const view = new Uint8Array(sab);

const started = await core.start(device());
ok("the core started on the ramdisk", started === true, `start() answered ${started}`);
core.register(PID, sab);

// ---- a named file, through the fd path a process really uses -----------------------------------

const id = await core.request(IO_OPEN, { name: "hello", create: true });
ok("an open answers a handle id", typeof id === "object" && id && id.id > 0,
  `open answered ${JSON.stringify(id)}`);

const PAYLOAD = new TextEncoder().encode("the quick brown fox");
view.set(PAYLOAD, 0);
is("a write through the process SAB returns its length",
  await core.request(IO_WRITE, { id: id.id, pid: PID, srcOff: 0, length: PAYLOAD.length, at: 0 }),
  PAYLOAD.length);
is("fsync answers 0", await core.request(IO_FSYNC, { id: id.id }), 0);
is("the size is what was written", await core.request(IO_SIZE, { id: id.id }), PAYLOAD.length);

view.fill(0, 0, 256);
is("a read returns its count",
  await core.request(IO_READ, { id: id.id, pid: PID, dstOff: 0, length: PAYLOAD.length, at: 0 }),
  PAYLOAD.length);
is("the bytes came back through the SAB",
  new TextDecoder().decode(view.subarray(0, PAYLOAD.length)), "the quick brown fox");

// A READ AT AN OFFSET IS THE CALLER'S OFFSET AND NEVER A CURSOR ON THE HANDLE (constraint 47): two
// descriptions share one handle, so a shared cursor would make one reader's seek the other's.
view.fill(0, 0, 256);
is("a read at an offset is the caller's offset",
  await core.request(IO_READ, { id: id.id, pid: PID, dstOff: 0, length: 5, at: 4 }),
  5);
is("...and it read from there", new TextDecoder().decode(view.subarray(0, 5)), "quick");

// ---- the per-name refcount: a second open of one NAME is a reference ---------------------------

const second = await core.request(IO_OPEN, { name: "hello", create: false });
ok("a second open of one name answers a handle",
  typeof second === "object" && second && second.id > 0,
  `the second open answered ${JSON.stringify(second)}`);
is("...and it is the SAME handle, by id", second.id, id.id);
is("closing one description leaves the handle open",
  await core.request(IO_CLOSE, { id: id.id }), 1);
is("the handle still answers a size", await core.request(IO_SIZE, { id: id.id }),
  PAYLOAD.length);
is("closing the last description releases it",
  await core.request(IO_CLOSE, { id: second.id }), 0);
is("a released handle is EBADF", await core.request(IO_SIZE, { id: id.id }), -EBADF);

// ---- truncate, and the whole-file paths the superblock uses ------------------------------------

const again = await core.request(IO_OPEN, { name: "hello", create: false });
is("truncate answers 0", await core.request(IO_TRUNCATE, { id: again.id, size: 3 }), 0);
is("...and the size followed", await core.request(IO_SIZE, { id: again.id }), 3);
await core.request(IO_CLOSE, { id: again.id });

const SLOT = new Uint8Array([1, 2, 3, 4, 5]);
is("write_all answers 0",
  await core.request(IO_WRITE_ALL, { name: "super.0", bytes: SLOT }), 0);
const readBack = await core.request(IO_READ_ALL, { name: "super.0" });
is("read_all reports the size", readBack && readBack.size, 5);
is("read_all returns the bytes",
  [...new Uint8Array(readBack.bytes)].join(","), "1,2,3,4,5");

// ABSENT IS NOT CORRUPT (constraint 28). This is the distinction a reseed would destroy, and it
// reaches the core as `NotFoundError` from the device.
const missing = await core.request(IO_READ_ALL, { name: "super.absent" });
is("an absent slot says so rather than failing", missing && missing.absent, true);
is("...and its size is -1, not 0", missing && missing.size, -1);

// ---- the journal, whose handle IS the boot lock (constraint 48) --------------------------------
//
// THE HANDLE COMES FROM `IO_LOCK` AND THERE IS NO "open" OP, which this probe had wrong at first
// and which the core said plainly: `journalOp` answers -EACCES while `journal` is null, so every
// journal clause read -2 and the device was not involved at all. Holding this handle IS the boot
// lock, so taking it is the same act as mounting.
const locked = await core.request(IO_LOCK, {
  budgetMs: BOOT_LOCK_BUDGET_MS, firstMs: BOOT_LOCK_FIRST_MS,
});
is("the boot lock is taken on the ramdisk", locked && locked.ok, true);
is("...on a fresh device the journal is empty", locked && locked.size, 0);
ok("...and it did not have to wait for it", locked && locked.attempts === 1,
  `it took ${locked && locked.attempts} attempt(s), waiting ${locked && locked.waitedMs} ms`);

// THE SEQUENCE MUST BE RESUMED BEFORE AN APPEND IS ACCEPTED, and that refusal is deliberate:
// `journalSeq` starts null and the core answers -ENOTRECOVERABLE with "appended before the expected
// sequence was set", because a resume that did not happen must not read as an invariant that holds.
// This probe appended without it at first and the core said exactly that, in `note`, which is the
// out-of-band path existing so a -errno is not the only evidence.
is("the journal resumes at a sequence",
  await core.request(IO_JOURNAL, { op: "resume", nextSeq: 1 }), 0);

// A REAL RECORD AND NOT FOUR BYTES. `append` decodes the header before the bytes land and checks
// the sequence invariant, so an arbitrary payload is refused by design — the journal's own encoder
// is the only thing that produces an acceptable one.
const REC = encodeRecord(1, new TextEncoder().encode("op"));
const appended = await core.request(IO_JOURNAL, { op: "append", bytes: REC });
ok("an append answers a non-negative result",
  typeof appended === "number" && appended >= 0, `append answered ${appended}`);
is("the journal reports the record's size",
  await core.request(IO_JOURNAL, { op: "size" }), REC.length);

// THE SEQUENCE INVARIANT SURVIVES THIS DEVICE: replay stops at the first record that is not its
// predecessor's plus one, so an out-of-order append must be refused here rather than at the next
// mount. A gap is the failure the writer side exists to prevent.
const gap = await core.request(IO_JOURNAL, {
  op: "append", bytes: encodeRecord(9, new TextEncoder().encode("gap")),
});
ok("an out-of-sequence append is refused", typeof gap === "number" && gap < 0,
  `the append answered ${gap}`);
is("...and the journal did not grow",
  await core.request(IO_JOURNAL, { op: "size" }), REC.length);

is("the journal truncates", await core.request(IO_JOURNAL, { op: "truncate" }), 0);
is("...and is empty after it", await core.request(IO_JOURNAL, { op: "size" }), 0);

// ---- a blob, named by inode and generation, in the FLAT blob directory (constraint 26) ---------

const blob = await core.request(IO_BLOB_OPEN, { ino: 42, gen: 1, create: true });
ok("a blob opens by ino and gen", typeof blob === "object" && blob && blob.id > 0,
  `blob open answered ${JSON.stringify(blob)}`);
view.set(new TextEncoder().encode("blobby"), 0);
is("a blob takes a write",
  await core.request(IO_WRITE, { id: blob.id, pid: PID, srcOff: 0, length: 6, at: 0 }), 6);
await core.request(IO_CLOSE, { id: blob.id });

const listed = await core.request(IO_LIST, { dir: "blobs" });
ok("the blob directory lists the blob",
  Array.isArray(listed) && listed.some((r) => r.size === 6),
  `listing was ${JSON.stringify(listed)}`);
const names = await core.request(IO_LIST, { dir: "blobs", namesOnly: true });
ok("a namesOnly listing skips the sizes",
  Array.isArray(names) && names.length > 0 && names.every((r) => r.size === undefined),
  `namesOnly listing was ${JSON.stringify(names)}`);

// `IO_FREE` ANSWERS A RECORD AND NOT 0, and the three fields are the copy-on-write swing: a blob
// nobody is resting on is freed now, and one with a live reader is DEFERRED to the close that drops
// its last reference (constraint 47). This probe had it as 0 and the core's own answer corrected it.
const freed = await core.request(IO_FREE, { ino: 42, gen: 1 });
is("a blob with no reader is freed now", freed && freed.freed, true);
is("...and nothing was deferred", freed && freed.deferred, false);
is("...and no reference remained", freed && freed.refs, 0);

// ---- the exclusive lock reaches the core as EBUSY ----------------------------------------------
//
// THE CORE'S REFCOUNT NORMALLY PREVENTS THIS, so it is provoked by going round the table: a handle
// opened and then closed by the core leaves the device free, and a handle the DEVICE still holds is
// what a bypass would meet. The device is asked directly, which is the only way to see the error
// the core maps.
const direct = device();
await core.start(direct);
const fh = await direct.getFileHandle("locked", { create: true });
const held = await fh.createSyncAccessHandle();
let lockErr = "";
try {
  await fh.createSyncAccessHandle();
} catch (e) {
  lockErr = String((e && e.name) || e);
}
is("the device refuses a second handle on one name", lockErr, "NoModificationAllowedError");
held.close();

// ---- the module's own invariants ---------------------------------------------------------------

const selfed = await selfTest();
is("the ramdisk's selfTest passes", selfed.pass, true);
ok("...and it asserted something", selfed.checked > 20, `it checked ${selfed.checked}`);
for (const f of selfed.failures) failures.push(`selfTest: ${f}`);

const stats = await core.request(IO_STATS, {});
ok("the core counted its directory handles",
  stats && stats.counts && stats.counts.getDirectoryHandle >= 1,
  `counts were ${JSON.stringify(stats && stats.counts)}`);
// ONE `getDirectoryHandle` PER DIRECTORY FOR THE LIFE OF THE MODULE (constraint 24), and the
// regression it guards against is silent. Two `start()` calls in this probe means two.
ok("...and did not walk the blob directory per call",
  stats.counts.getDirectoryHandle <= 2,
  `getDirectoryHandle was called ${stats.counts.getDirectoryHandle} times for 2 starts`);

// ---- what a reader is TOLD about a volume with no measurable ceiling ---------------------------
//
// THE FIXED BUG, AS A CHECK. `STORE.quota` was `navigator.storage.estimate()` on both devices, so
// a ram volume published the ORIGIN's OPFS allowance: `statfs` sets `blocks = quota.quota`, and a
// reader about to copy a file larger than the tab's heap was told the whole allowance was free.
// The fix is `quota = null` under `ramMode`, which drops `statfs` through to its own
// `{ usage: counted.bytes, quota: 0 }`. What that renders is the half nothing was asserting, so it
// is exercised HERE through `src/bin/df.mjs` itself rather than restated: the arithmetic that
// decides "unknown" from "0% full" is that program's and must not be written down twice.
{
  const df = await import("../../src/bin/df.mjs");
  const lines = [];
  // The statfs record a RAM volume now produces: no ceiling, real inode count. `bsize` is 1, so
  // blocks are bytes (src/kernel/calls.mjs).
  const RAM_STATFS = { blocks: 0, bfree: 0, files: 9, ffree: 0, bsize: 1, namemax: 255 };
  const stdStub = {
    getopt: () => ({ flags: { h: true }, bad: null }),
    say: (_env, s) => lines.push(s),
    complain: () => 1,
    complainErrno: () => 1,
    EXIT_USAGE: 2,
  };
  const out = df.run({ argv: ["df", "-h"], std: stdStub, fs: { statfs: () => RAM_STATFS } });
  const text = lines.join("");
  ok("a volume with no measurable ceiling reports its capacity as UNKNOWN",
    out.percentUsed === null,
    `df's percentUsed is ${JSON.stringify(out.percentUsed)}, wanted null — a number here is a `
    + "claim about a ceiling nothing measured");
  ok("...and draws it as a dash rather than as 0% full",
    / - {2}\//.test(text) || text.includes("   -"),
    `df printed ${JSON.stringify(text.split("\n")[1] || text)}`);
  // THE NEGATIVE HALF, IN THE SAME CLAUSE SET: the same renderer over a volume that DOES have a
  // ceiling must print a percentage. Without it the two clauses above are satisfied by a `df`
  // that can only ever say "unknown", which would pass over the bug as readily as over the fix.
  const lines2 = [];
  const out2 = df.run({
    argv: ["df", "-h"],
    std: { ...stdStub, say: (_e, s) => lines2.push(s) },
    fs: { statfs: () => ({ ...RAM_STATFS, blocks: 1000, bfree: 250 }) },
  });
  ok("...and the same renderer DOES report a percentage where there is a ceiling",
    out2.percentUsed === 75,
    `df's percentUsed over blocks=1000 bfree=250 is ${JSON.stringify(out2.percentUsed)}, wanted 75`);
}

// ---- report -----------------------------------------------------------------------------------

console.log(`\nramdisk over the REAL src/kernel/iocore.mjs — control: ${control || "(none)"}`);
for (const f of failures) console.log(`  FAIL  ${f}`);
if (notes.length) {
  console.log(`  the core noted ${notes.length} out-of-band failure(s):`);
  for (const n of notes.slice(0, 6)) console.log(`    note: ${String(n).slice(0, 200)}`);
}
console.log(`  ${checked - failures.length} of ${checked} clause(s) passed`);

if (control) {
  // A CONTROL MUST MOVE A NAMED SUBSET. `no-lock` is about the lock clause and the selfTest that
  // asserts it; anything else moving means the control is broader than it claims.
  const moved = failures.map((f) => f.split(":")[0]);
  console.log(`  clauses the control moved: ${JSON.stringify(moved)}`);
  const wanted = failures.length > 0;
  console.log(`  ${wanted ? "ok" : "FAIL"}  the control moved at least one clause`);
  process.exit(wanted ? 0 : 3);
}
process.exit(failures.length ? 1 : 0);
