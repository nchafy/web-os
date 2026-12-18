// `/mnt/host`: a directory on the machine running the development server, mounted inside the OS.
//
// 9p's shape and not a new filesystem's. A VM shares a folder with its host by speaking a protocol
// over a transport; this speaks HTTP to `scripts/serve.py --host-dir`, which is the one process
// that knows which directory is offered — `docs/LEARNING-MODE.md` §6's rule that a mount never
// takes a caller-supplied path.
//
// It reuses `ProviderTree` rather than declaring a second tree. `/usr` already is an in-memory tree
// that is reader, lister and writable store at once (397), already flushes a dirty row through
// `F_SYNTH`'s `close` (463), and already reports a refused flush as -EIO with the row left dirty.
// A `HostTree` beside it would be those three roles written twice, and the second copy is the one
// that stops answering -EIO.
//
// What it adds is `pathFor`. A provider mount's name-to-path mapping is a hand-written manifest, so
// a file created after boot has no path and `flush` correctly answers 0. Here the mapping is
// arithmetic — `/notes/a.md` is `notes/a.md` under the served root — so a row made a moment ago is
// as writable as one read at mount. That is the whole of what closed `path: null`.
//
// The directory is read once, at mount. `SynthFS` is synchronous, so a filesystem answering each
// each lookup over the network would make path resolution async throughout
// `src/kernel/calls.mjs`. A
// file another program writes therefore appears at the next mount and not before, which is stated
// in `docs/designs/HOSTFS.md` rather than implied.

import { SynthFS } from "./synth.mjs";
import { FsError } from "../fs/vfs.mjs";
import { ProviderTree, DATA_MODE } from "./providerfs.mjs";
import {
  READ_CEILING, hostUrlFor, probeHost, readHostTree, writeHostObject,
} from "./providers.mjs";

/** The mode a host file gets: readable and writable, never executable.
 *
 *  A host file is data and not a program. `SYS_spawn` asks for execute permission, so a 0o555 row
 *  is spawnable and spawning one EVALUATES its bytes as a module — and these bytes are whatever a
 *  reader happens to have in a directory on their machine. `DATA_MODE` is `/usr`'s own answer for
 *  the same question; the write bit is the MOUNT's and `ProviderTree` ORs it in once (397). */
export const HOST_FILE_MODE = DATA_MODE;

/** `/notes/a.md` -> `notes/a.md`. The one place the mapping is spelled, and the reason a created
 *  row has a path at all. A leading slash is the tree's own key form; the server wants it gone. */
export function hostPathOf(key) {
  const rel = String(key).replace(/^\/+/, "");
  return rel === "" ? null : rel;
}

/**
 * `{ fs, report }` for a host directory, or a THROW naming why there is none — the caller turns
 * that into an absent mount rather than an empty one, which is `mountProvider`'s rule.
 *
 * `null` from the probe is not an error. A server without `--host-dir` 404s the capability, which
 * is every existing tree and the deployed origin both, so the caller skips the mount silently.
 */
export async function mountHost({ fetchImpl = fetch, now = Date.now } = {}) {
  const cap = await probeHost({ fetchImpl });
  if (cap === null) return null;

  const listing = await readHostTree({ fetchImpl });
  if (listing === null) {
    throw new FsError("EIO", "", "the host mount offered a capability and no listing");
  }

  // The bytes, one ranged read per file, as `/usr` does. Sequential and not fanned out: a host
  // directory is a reader's own working folder rather than the 136-row manifest `READ_CONCURRENCY`
  // was sized for, and a refused read here must name WHICH file rather than whichever lost a race.
  const rows = [];
  for (const row of listing.files) {
    if (row.size > READ_CEILING) {
      // The server skips these too and says so; counted here as well because the two bounds are
      // read from one constant and a disagreement between them would be silent.
      continue;
    }
    const bytes = await readHostObject(row.name, { fetchImpl });
    if (bytes === null) {
      throw new FsError("EIO", row.name, `the host mount could not read ${row.name}`);
    }
    rows.push({ name: row.name, bytes, mode: HOST_FILE_MODE, path: hostPathOf(`/${row.name}`) });
  }

  const tree = new ProviderTree(rows, {
    writable: true,
    now,
    // `pathFor` is what makes a new file persist. See this file's header and `ProviderTree.#add`.
    pathFor: hostPathOf,
    writeThrough: ({ path, bytes }) => writeHostObject({ path, bytes, fetchImpl }),
  });

  const fs = new SynthFS({
    name: "host",
    lookup: (rel) => tree.lookup(rel),
    list: (rel) => tree.list(rel),
    mutErrno: "EROFS",
    mut: tree,
  });

  return {
    fs,
    tree,
    report: {
      name: listing.root || cap.name,
      files: rows.length,
      bytes: tree.byteCount(),
      // Data for a gate, beside `/usr`'s own `writable`/`writeThrough` pair: a host mount and a
      // writable provider mount are the same picture from the outside.
      host: true,
      // The server dropped at least one file for being over the ceiling. Reported rather than
      // folded into the count, because "there are 3 files" and "there are 3 of 4" differ.
      truncated: listing.truncated === true,
    },
  };
}

/** One host file's bytes. Separate from `readHostTree` so a failure names the file. */
async function readHostObject(name, { fetchImpl = fetch } = {}) {
  let res;
  try {
    res = await fetchImpl(hostUrlFor(name), { cache: "no-store" });
  } catch {
    return null;
  }
  if (!res || (res.status !== 200 && res.status !== 206)) return null;
  try {
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}
