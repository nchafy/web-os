/**
 * Does a file created inside the OS get a path, and does it reach the host? Plain Node, no browser.
 *
 * `path: null` is the subject. A row made after boot had no provider path, so `flush` answered 0
 * and the bytes stayed in the volume — which is correct for `/usr`, whose mapping is a hand-written
 * manifest, and wrong for a host mount, whose mapping is arithmetic. `pathFor` is the difference
 * and these clauses are about exactly that.
 *
 * It asserts BOTH mounts from one module, because the defect this closes is a mount answering the
 * OTHER one's rule: a `/usr` row that invented a path would be written to a path the server refuses
 * and `publish.py` never ships, and a host row without one is the bug being fixed.
 *
 *   node bench/hostfs/probe.mjs
 *   bash bench/hostfs/control.sh
 */

import { ProviderTree } from "../../src/kernel/providerfs.mjs";
import { hostPathOf } from "../../src/kernel/hostfs.mjs";
import { EIO } from "../../src/abi.mjs";

const MODULE = (() => {
  const i = process.argv.indexOf("--module");
  return i === -1 ? "../../src/kernel/providerfs.mjs" : process.argv[i + 1];
})();
const { ProviderTree: Tree } = await import(MODULE);

const enc = (s) => new TextEncoder().encode(s);
const dec = (u8) => new TextDecoder().decode(u8);

const clauses = [];
const clause = (name, got, want) => {
  clauses.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got, want });
};
const at = (list, i, key) => (list[i] === undefined ? null : list[i][key]);

/** A host-shaped tree: one file read at mount, and a mechanical mapping. */
function hostTree({ fail = false } = {}) {
  const sent = [];
  const failures = [];
  const tree = new Tree(
    [{ name: "notes/a.md", path: "notes/a.md", mode: 0o444, bytes: enc("from the host\n") }],
    {
      writable: true,
      pathFor: hostPathOf,
      writeThrough: ({ path, bytes }) => {
        sent.push({ path, text: dec(bytes) });
        return Promise.resolve(fail ? { ok: false, why: "stubbed refusal" } : { ok: true });
      },
      onFlushFailed: (path, why) => failures.push({ path, why }),
    });
  return { tree, sent, failures };
}

/** A provider-shaped tree: a curated manifest, so a created row must stay pathless. */
function usrTree() {
  const sent = [];
  const tree = new Tree(
    [{ name: "doc/editor.txt", path: "src/doc/editor.txt", mode: 0o444, bytes: enc("doc\n") }],
    {
      writable: true,
      writeThrough: ({ path, bytes }) => {
        sent.push({ path, text: dec(bytes) });
        return Promise.resolve({ ok: true });
      },
      onFlushFailed: () => {},
    });
  return { tree, sent };
}

// ---- the mapping itself ------------------------------------------------------------------------

clause("a key maps to a relative path", hostPathOf("/notes/a.md"), "notes/a.md");
clause("a top-level key maps too", hostPathOf("/top.txt"), "top.txt");
clause("the root maps to nothing", hostPathOf("/"), null);

// ---- a file created inside the OS ----------------------------------------------------------

{
  const { tree, sent } = hostTree();
  tree.create("/made-in-the-os.md", 0o644);
  tree.writeAt("/made-in-the-os.md", 0, enc("authored inside"));
  const r = await tree.flush("/made-in-the-os.md");
  // THE CLAUSE THIS FILE EXISTS FOR. Before `pathFor` this answered 0 having sent nothing.
  clause("a created row flushes", r, 0);
  clause("a created row reaches the host", sent.length, 1);
  clause("at its derived path", at(sent, 0, "path"), "made-in-the-os.md");
  clause("carrying its bytes", at(sent, 0, "text"), "authored inside");
}

{
  const { tree, sent } = hostTree();
  tree.mkdir("/sub", 0o755);
  tree.create("/sub/deep.md", 0o644);
  tree.writeAt("/sub/deep.md", 0, enc("nested"));
  await tree.flush("/sub/deep.md");
  clause("a nested created row reaches the host", at(sent, 0, "path"), "sub/deep.md");
}

// ---- a file read at mount still works ---------------------------------------------------------

{
  const { tree, sent } = hostTree();
  tree.writeAt("/notes/a.md", 0, enc("EDITED"));
  await tree.flush("/notes/a.md");
  clause("a mounted row still flushes to its own path", at(sent, 0, "path"), "notes/a.md");
}

// ---- a refused write is still -EIO and still dirty ---------------------------------------------

{
  const { tree, sent, failures } = hostTree({ fail: true });
  tree.create("/doomed.md", 0o644);
  tree.writeAt("/doomed.md", 0, enc("x"));
  const r = await tree.flush("/doomed.md");
  clause("a refused host write answers -EIO", r, -EIO);
  clause("and names the path", at(failures, 0, "path"), "doomed.md");
  clause("and leaves the row dirty", tree.isDirty("/doomed.md"), true);
  clause("so a retry resends", await tree.flush("/doomed.md").then(() => sent.length), 2);
}

// ---- and a provider mount is UNCHANGED ----------------------------------------------------------

{
  const { tree, sent } = usrTree();
  tree.create("/doc/new.txt", 0o644);
  tree.writeAt("/doc/new.txt", 0, enc("invented"));
  const r = await tree.flush("/doc/new.txt");
  // THE REQUEST COUNT AND NOT THE RETURN VALUE. `flush` answers 0 both for a row with nothing to
  // send and for a send that SUCCEEDED, so `r === 0` holds in both worlds and cannot tell them
  // apart — `control.sh`'s `every-mount-derives` was declared against it and moved a different
  // clause. What only a pathless row can produce is zero requests.
  clause("a created /usr row's flush is a no-op", r, 0);
  clause("a created /usr row reaches nothing", sent.length, 0);
}
{
  const { tree, sent } = usrTree();
  tree.writeAt("/doc/editor.txt", 0, enc("Z"));
  await tree.flush("/doc/editor.txt");
  clause("a mounted /usr row still flushes", at(sent, 0, "path"), "src/doc/editor.txt");
}

// ---- structure is refused rather than allowed to diverge -----------------------------------------

{
  const { tree } = hostTree();
  let why = null;
  try {
    tree.unlink("/notes/a.md");
  } catch (e) {
    why = e.code || String(e);
  }
  clause("a host unlink is refused", why, "EPERM");
}
{
  const { tree } = hostTree();
  let why = null;
  try {
    tree.rename("/notes/a.md", "/notes/b.md");
  } catch (e) {
    why = e.code || String(e);
  }
  clause("a host rename is refused", why, "EPERM");
}
{
  const { tree } = usrTree();
  tree.rename("/doc/editor.txt", "/doc/copy.txt");
  clause("a /usr rename is still allowed", tree.isDirty("/doc/copy.txt"), false);
}

// ---- report ---------------------------------------------------------------------------------

let red = 0;
for (const c of clauses) {
  if (!c.ok) red += 1;
  console.log(`${c.ok ? "  ok  " : " RED  "} ${c.name}`
    + (c.ok ? "" : `  got ${JSON.stringify(c.got)} want ${JSON.stringify(c.want)}`));
}
console.log(`\n${clauses.length - red} green / ${red} red  [${MODULE}]`);
process.exit(red === 0 ? 0 : 1);
