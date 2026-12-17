// BUILD A `.deb` FROM A DIRECTORY, under plain node.
//
//     node bench/m24-dpkg/mkdeb.mjs <out.deb> <control-file> <root-dir>
//
// The package's files are every regular file under `<root-dir>`, named relative to it — so a tree
// `root/usr/bin/hello` becomes the member `usr/bin/hello`, which is what `dpkg` unpacks relative
// to `/`. The MODE comes from the file on disk, because the mode is the field the installer acts
// on and inventing it here would make the package lie about what it ships
// (`bench/m24-dpkg/probe.mjs`).
//
// THE ONE PLACE A TIMESTAMP ENTERS. `src/libos/deb.mjs` is pure and takes `now` from its caller, so
// that a written archive is a function of its input; this is the edge that supplies it, and it
// takes it from `SOURCE_DATE_EPOCH` when that is set so a build can be reproducible.

import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { writeDeb, parseControl } from "../../src/libos/deb.mjs";

const [out, controlPath, root] = process.argv.slice(2);
if (!out || !controlPath || !root) {
  console.error("usage: mkdeb.mjs <out.deb> <control-file> <root-dir>");
  process.exit(2);
}

/** Every regular file under `dir`, depth first, with its mode. Directories are not members: the
 *  installer makes the parents it needs, and a package shipping a directory entry for `/usr` would
 *  be asking to chmod a mount point. */
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (st.isFile()) out.push({ full, mode: st.mode & 0o777 });
  }
  return out;
}

const control = parseControl(readFileSync(controlPath, "utf8"));
const now = Number(process.env.SOURCE_DATE_EPOCH || 0) || 0;
const files = walk(root).map((f) => ({
  // POSIX separators in the archive whatever the host uses, because a member name is a path INSIDE
  // the package and not a path on the machine that built it.
  name: relative(root, f.full).split(sep).join("/"),
  mode: f.mode,
  bytes: new Uint8Array(readFileSync(f.full)),
}));

writeFileSync(out, writeDeb({ control, files, now }));
console.log(`${out}: ${control.Package} ${control.Version} (${files.length} file(s))`);
for (const f of files) console.log(`  0o${f.mode.toString(8)}  ${f.name}  ${f.bytes.length}B`);
