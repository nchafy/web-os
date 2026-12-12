// THE STORAGE DEVICE A BOOT FALLS BACK TO WHEN THE BROWSER REFUSES A SYNC ACCESS HANDLE.
//
// A reader must not have to configure their browser to open this site. Nine of the ten preflight
// capabilities are served by the ORIGIN — COOP/COEP, and everything that follows from isolation —
// and exactly one depended on the reader's own settings: `createSyncAccessHandle` answers
// `SecurityError` when the origin's storage is session-only, which Firefox's "Never remember
// history" and "block all cookies" both produce, and a private window produces on its own
// (constraint 360). That one row refused the boot, so a reader in any of those states met a refusal
// screen instead of an operating system.
//
// THIS IS A DEVICE AND NOT A FILESYSTEM, which is why it is shaped like OPFS and not like a mount.
// `src/fs/tmpfs.mjs` is the filesystem at `/tmp`; this sits one layer DOWN, where OPFS sits, under
// `src/kernel/iocore.mjs`. Linux's name for a RAM-backed block device is a ramdisk (`brd`), so that
// is the name used here rather than a second `tmpfs`.
//
// WHAT IT IS NOT: persistence. Nothing written here survives the tab, and that is the whole cost of
// the fallback. The owner's decision is that persistence is not a requirement, so a session on this
// device is a complete operating system that forgets — which is what the browser was promising the
// reader in those modes anyway.
//
// IT IMPLEMENTS THE OPFS SHAPE RATHER THAN A NEW INTERFACE, AND THAT IS THE POINT. The refcount
// table, the exclusive-lock arbitration, the copy-on-write swing and the journal's sequence rule
// are `src/kernel/iocore.mjs`'s and must stay there: a second storage edge would be a second
// implementation of constraint 47 to keep in step, and `src/kernel/store.mjs` would grow a branch.
// So `makeIoCore` is handed one of these instead of an OPFS root and does not know the difference.
//
// IT IS NOT GENTLER THAN THE THING IT STANDS FOR, which is a standing rule here (a test double that
// cannot reach the real failure tests a world that does not exist). A second
// `createSyncAccessHandle` on one name throws `NoModificationAllowedError`; a missing file throws
// `NotFoundError`; a closed handle throws `InvalidStateError`; a read past the end returns a short
// count. Each is the error `iocore.mjs`'s `errnoOf` already maps, so the kernel's refusals do not
// change shape on this device.

/** DOMException where there is one, and an Error carrying the same `name` where there is not.
 *  `errnoOf` in `src/kernel/iocore.mjs` switches on `e.name`, so the name is the load-bearing part
 *  and the class is not. Node has had `DOMException` global since 17; a worker always has it. */
function fsError(name, message) {
  if (typeof DOMException === "function") return new DOMException(message, name);
  const e = new Error(message);
  e.name = name;
  return e;
}

/** How much a write grows the backing array when it runs out of room. A file is a `Uint8Array` that
 *  is reallocated by doubling, so appending a megabyte is ~20 copies and not 20,000. `size` is the
 *  logical length and is always `<= bytes.length`; the slack past it is never readable. */
const MIN_CAPACITY = 1024;

class RamFile {
  constructor() {
    this.bytes = new Uint8Array(MIN_CAPACITY);
    this.size = 0;
    /** THE EXCLUSIVE LOCK, and it is the reason this class has state at all. One live sync access
     *  handle per file, as OPFS has — `iocore.mjs`'s `byName` table exists to arbitrate exactly
     *  this, and a device that allowed two would make that table's absence invisible. */
    this.locked = false;
  }

  reserve(need) {
    if (need <= this.bytes.length) return;
    let next = Math.max(this.bytes.length || MIN_CAPACITY, MIN_CAPACITY);
    while (next < need) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.bytes.subarray(0, this.size));
    this.bytes = grown;
  }
}

/** The handle `createSyncAccessHandle()` answers: the whole synchronous storage API, over an array.
 *
 *  THE METHODS ARE SYNCHRONOUS, as the real ones are, and that is what makes this a drop-in: the
 *  kernel's I/O edge is written against a handle it may call while a process is parked in
 *  `Atomics.wait`, so a device whose reads returned promises would not be the same device. */
class RamSyncHandle {
  constructor(file, release) {
    this.file = file;
    this.release = release;
    this.open = true;
  }

  #live() {
    if (!this.open) throw fsError("InvalidStateError", "the access handle is closed");
    return this.file;
  }

  getSize() {
    return this.#live().size;
  }

  /** Bytes actually read, which is SHORT at the end of the file rather than an error — the contract
   *  `src/kernel/iocore.mjs` reads a partial record against. */
  read(buf, opts = {}) {
    const file = this.#live();
    const at = Math.max(0, (opts.at | 0) || 0);
    if (at >= file.size) return 0;
    const n = Math.min(buf.length, file.size - at);
    buf.set(file.bytes.subarray(at, at + n), 0);
    return n;
  }

  /** A write past the end EXTENDS the file and the gap reads as zeros, which is the sparse-write
   *  behaviour the journal's torn-record replay is written against. */
  write(buf, opts = {}) {
    const file = this.#live();
    const at = Math.max(0, (opts.at | 0) || 0);
    const end = at + buf.length;
    file.reserve(end);
    if (at > file.size) file.bytes.fill(0, file.size, at);
    file.bytes.set(buf, at);
    if (end > file.size) file.size = end;
    return buf.length;
  }

  truncate(size) {
    const file = this.#live();
    const next = Math.max(0, size | 0);
    if (next > file.size) {
      file.reserve(next);
      file.bytes.fill(0, file.size, next);
    }
    file.size = next;
  }

  /** A NO-OP AND NOT A LIE. On OPFS this is the 260 us durability barrier (constraint 23); here
   *  there is nothing below memory to push bytes to, so the barrier is satisfied by definition. The
   *  call still exists because `fsync` is a separate syscall and the kernel must be able to make
   *  it. */
  flush() {
    this.#live();
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.release();
  }
}

class RamFileHandle {
  constructor(file, name) {
    this.kind = "file";
    this.name = name;
    this._file = file;
  }

  async createSyncAccessHandle() {
    const file = this._file;
    if (file.locked) {
      throw fsError("NoModificationAllowedError",
        `a sync access handle is already open on ${this.name}`);
    }
    file.locked = true;
    return new RamSyncHandle(file, () => { file.locked = false; });
  }

  /** The async read side, for the superblock slots and the directory listing's sizes. A `Blob`-ish
   *  object with the two members `src/kernel/iocore.mjs` reads: `size` and `arrayBuffer()`. */
  async getFile() {
    const file = this._file;
    const copy = file.bytes.slice(0, file.size);
    return {
      size: file.size,
      arrayBuffer: async () => copy.buffer,
      text: async () => new TextDecoder().decode(copy),
    };
  }
}

class RamDirHandle {
  constructor(name = "") {
    this.kind = "directory";
    this.name = name;
    this._files = new Map();
    this._dirs = new Map();
  }

  async getFileHandle(name, opts = {}) {
    const key = String(name);
    let file = this._files.get(key);
    if (!file) {
      if (opts.create !== true) throw fsError("NotFoundError", `no file named ${key}`);
      file = new RamFile();
      this._files.set(key, file);
    }
    return new RamFileHandle(file, key);
  }

  async getDirectoryHandle(name, opts = {}) {
    const key = String(name);
    let dir = this._dirs.get(key);
    if (!dir) {
      if (opts.create !== true) throw fsError("NotFoundError", `no directory named ${key}`);
      dir = new RamDirHandle(key);
      this._dirs.set(key, dir);
    }
    return dir;
  }

  async removeEntry(name, opts = {}) {
    const key = String(name);
    if (this._files.delete(key)) return;
    const dir = this._dirs.get(key);
    if (!dir) throw fsError("NotFoundError", `no entry named ${key}`);
    const empty = dir._files.size === 0 && dir._dirs.size === 0;
    if (!empty && opts.recursive !== true) {
      throw fsError("InvalidModificationError", `${key} is not empty`);
    }
    this._dirs.delete(key);
  }

  /** `[name, handle]` pairs, async-iterated, as OPFS yields them. Files first is not promised by
   *  the real API and is not promised here; `iocore.mjs`'s `list` filters on `kind`. */
  async *entries() {
    for (const [name, file] of this._files) yield [name, new RamFileHandle(file, name)];
    for (const [name, dir] of this._dirs) yield [name, dir];
  }

  async *keys() {
    for (const name of this._files.keys()) yield name;
    for (const name of this._dirs.keys()) yield name;
  }
}

/** A fresh, empty device. Each call is its own disk. */
export function makeRamRoot() {
  return new RamDirHandle("");
}

/**
 * THE AGENT'S ONE DEVICE, because two of them would be two disks.
 *
 * This matters more than it looks. The headline path puts the storage edge in its OWN worker
 * (`src/kernel/io-worker.mjs`) and the dispatch kernel reaches it by message; the two agents share
 * a volume only because OPFS is per-ORIGIN and both `getDirectory()` calls land on the same bytes.
 * A ramdisk is per-AGENT, so that arrangement would give the kernel one empty disk and the I/O
 * worker another, and the superblock the kernel read would never be the one the journal was
 * appended to. The fallback therefore runs the storage edge INLINE — `src/kernel/io-inline.mjs`,
 * which already exists as M0b's negative control and implements the same `request()` surface — so
 * there is one agent, one device, and this singleton is reachable from everything that needs it.
 *
 * The measured cost of inline I/O is real and is accepted here: with the handles on the dispatch
 * thread one process calling `fsync` in a loop took every other process's p99 from 275 us to 850 at
 * N=16 (constraints 58, 59). That is the price of a session on a device that exists at all.
 */
let AGENT_DEVICE = null;

export function ramRoot() {
  if (!AGENT_DEVICE) AGENT_DEVICE = makeRamRoot();
  return AGENT_DEVICE;
}

/** Drop the device, so a test can have a first boot twice. NOT reachable from the product: a kernel
 *  that could wipe its own volume is a kernel with a reseed path in it (constraint 28). */
export function resetRamRoot() {
  AGENT_DEVICE = null;
}

/**
 * CAN THIS AGENT HOLD A SYNC ACCESS HANDLE ON THE REAL THING? `{ok, why}`.
 *
 * Asked against the ROOT it is handed, with a throwaway name it removes again, because the capability
 * is not a property of the API's presence: `createSyncAccessHandle` is a function in every engine
 * here and still answers `SecurityError` in the storage modes constraint 360 names.
 *
 * `NoModificationAllowedError` COUNTS AS WORKING AND THAT IS NOT A LENIENCY. It means some other
 * holder has the exclusive lock on the probe name — another tab's kernel — which is only possible
 * where sync access handles are being granted. Reading it as a refusal would send a reader with a
 * second tab open onto a ramdisk and lose their files.
 */
export async function syncHandleWorks(root, name = ".ramdisk-probe") {
  if (!root || typeof root.getFileHandle !== "function") {
    return { ok: false, why: "there is no storage root to probe" };
  }
  let handle = null;
  try {
    const fh = await root.getFileHandle(name, { create: true });
    handle = await fh.createSyncAccessHandle();
    return { ok: true, why: "" };
  } catch (error) {
    const why = String((error && error.name) || error);
    if (why === "NoModificationAllowedError") {
      return { ok: true, why: "another holder has the lock, so handles are being granted" };
    }
    return { ok: false, why };
  } finally {
    try {
      if (handle) handle.close();
      await root.removeEntry(name);
    } catch { /* the probe's own litter; a device that cannot clear it is already reporting */ }
  }
}

/**
 * The module's own invariants, asserted rather than described. Runs under plain node.
 * @returns {{pass: boolean, checked: number, failures: string[]}}
 */
export async function selfTest() {
  const failures = [];
  let checked = 0;
  const is = (what, got, want) => {
    checked += 1;
    if (got !== want) failures.push(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  };
  const threw = async (what, name, body) => {
    checked += 1;
    try {
      await body();
      failures.push(`${what}: nothing was thrown, wanted ${name}`);
    } catch (e) {
      const got = String((e && e.name) || e);
      if (got !== name) failures.push(`${what}: threw ${got}, wanted ${name}`);
    }
  };

  const root = makeRamRoot();
  await threw("a missing file", "NotFoundError",
    () => root.getFileHandle("absent", { create: false }));
  await threw("a missing directory", "NotFoundError",
    () => root.getDirectoryHandle("absent", { create: false }));
  await threw("removing a missing entry", "NotFoundError", () => root.removeEntry("absent"));

  const fh = await root.getFileHandle("f", { create: true });
  const h = await fh.createSyncAccessHandle();
  is("a new file is empty", h.getSize(), 0);
  is("write returns its length", h.write(new Uint8Array([1, 2, 3]), { at: 0 }), 3);
  is("the size followed the write", h.getSize(), 3);

  const back = new Uint8Array(3);
  is("read returns its count", h.read(back, { at: 0 }), 3);
  is("the bytes came back", back.join(","), "1,2,3");

  // A SHORT READ AT THE END, not an error: the contract replay is written against.
  const over = new Uint8Array(8);
  is("a read past the end is short", h.read(over, { at: 1 }), 2);
  is("a read wholly past the end is zero", h.read(over, { at: 99 }), 0);

  // A SPARSE WRITE: the gap must read as zeros, or a torn journal record would replay as garbage
  // rather than as a record that fails its CRC.
  h.write(new Uint8Array([9]), { at: 6 });
  is("a sparse write extended the file", h.getSize(), 7);
  const sparse = new Uint8Array(7);
  h.read(sparse, { at: 0 });
  is("the gap is zeros", sparse.join(","), "1,2,3,0,0,0,9");

  // A SPARSE WRITE OVER SLACK THAT IS NOT ALREADY ZERO, which is the only form of this clause that
  // can fail — and ON ITS OWN FILE, because dirtying this one would break every clause after it.
  // `bench/ramdisk/probe.mjs --control no-sparse` removes the zero-fill and the clause above HELD:
  // a freshly allocated `Uint8Array` is already zeros, so the gap read as zeros without anyone
  // filling it, and the assertion could not fail. `truncate` shrinks the LOGICAL size and leaves
  // the bytes, which is how stale data gets underneath a later gap.
  const dirtyFh = await root.getFileHandle("slack", { create: true });
  const dirty = await dirtyFh.createSyncAccessHandle();
  dirty.write(new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), { at: 0 });
  dirty.truncate(2);
  dirty.write(new Uint8Array([7]), { at: 5 });
  const stale = new Uint8Array(6);
  dirty.read(stale, { at: 0 });
  is("a gap over stale slack still reads as zeros", stale.join(","), "255,255,0,0,0,7");
  dirty.close();
  await root.removeEntry("slack");

  h.truncate(2);
  is("truncate shrank it", h.getSize(), 2);
  h.truncate(5);
  is("truncate grew it", h.getSize(), 5);
  const grown = new Uint8Array(5);
  h.read(grown, { at: 0 });
  is("growth is zero-filled", grown.join(","), "1,2,0,0,0");

  // THE EXCLUSIVE LOCK, which is the one behaviour a gentler double would have dropped.
  await threw("a second handle on one file", "NoModificationAllowedError",
    () => fh.createSyncAccessHandle());
  h.flush();
  h.close();
  const again = await fh.createSyncAccessHandle();
  checked += 1;  // reaching here IS the assertion: close released the lock
  is("the file survived the handle", again.getSize(), 5);
  again.close();

  await threw("a closed handle", "InvalidStateError", async () => h.getSize());

  // The async read side, which the superblock slots and the listing use.
  const file = await fh.getFile();
  is("getFile reports the logical size", file.size, 5);
  is("arrayBuffer is the logical bytes", (await file.arrayBuffer()).byteLength, 5);

  // A directory, and that a listing sees files as files.
  const sub = await root.getDirectoryHandle("blobs", { create: true });
  await sub.getFileHandle("b", { create: true });
  const seen = [];
  for await (const [name, handle] of root.entries()) seen.push(`${name}:${handle.kind}`);
  is("the root lists its file and its directory", seen.sort().join(" "),
    "blobs:directory f:file");

  await threw("removing a non-empty directory", "InvalidModificationError",
    () => root.removeEntry("blobs"));
  await root.removeEntry("blobs", { recursive: true });
  await threw("the removed directory", "NotFoundError",
    () => root.getDirectoryHandle("blobs", { create: false }));

  // The probe answers `ok` against this device, which is what makes it a usable fallback AND what
  // makes the probe's own negative answer meaningful.
  const probed = await syncHandleWorks(makeRamRoot());
  is("the probe passes on a ramdisk", probed.ok, true);
  const refused = await syncHandleWorks(null);
  is("the probe refuses with no root", refused.ok, false);

  return { pass: failures.length === 0, checked, failures };
}
