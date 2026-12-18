/**
 * EDIT MODE'S WRITE-THROUGH, under plain Node with no kernel, no SAB and no browser.
 *
 * `ProviderTree` is the one record behind every mutation of a provider mount, so the flush model
 * is assertable without mounting anything: the tree is handed a `writeThrough` that records calls
 * instead of making requests, and the clauses below read what it did.
 *
 * WHAT THIS CANNOT SEE, stated because the gap is the point of `--control`: it does not exercise
 * `files.mjs`'s `close` row, the capability probe, or the server. Those need an origin and a
 * kernel; `bench/edit-mode/drive.py` is where they belong. What is asserted here is the part a
 * browser would make slowest to read and easiest to get wrong — which rows go, when, and what a
 * failure leaves behind.
 *
 *   node bench/edit-mode/probe.mjs              # the real module
 *   bash bench/edit-mode/control.sh             # the same clauses over MUTATED copies of it
 */

// THE ABI'S OWN NUMBER AND NOT POSIX'S. This project's `EIO` is 29, not 5; a literal here passed
// against the wrong errno once already while writing this file.
import { EIO } from "../../src/abi.mjs";

/**
 * WHICH `providerfs.mjs` TO ASSERT AGAINST. Defaults to the real one; `--module` points it at a
 * MUTATED COPY, which is what makes `control.sh`'s worlds real.
 *
 * An earlier version of this file took a `--control` name and INVERTED the expected value in the
 * report loop. That proves a clause is present and proves nothing about whether it would catch a
 * regression — the subject was never changed. The module under test is the thing a control must
 * move, so it is a parameter.
 */
const MODULE = (() => {
  const i = process.argv.indexOf("--module");
  return i === -1 ? "../../src/kernel/providerfs.mjs" : process.argv[i + 1];
})();

const { ProviderTree } = await import(MODULE);

const enc = (s) => new TextEncoder().encode(s);
const dec = (u8) => new TextDecoder().decode(u8);

/** The rows a mount would build: a name in the tree and the provider path it came from. */
const ROWS = () => [
  { name: "bin/sh", path: "src/bin/sh.mjs", mode: 0o555, bytes: enc("original sh\n") },
  { name: "doc/editor.txt", path: "src/doc/editor.txt", mode: 0o444, bytes: enc("original doc\n") },
];

function makeTree({ fail = false, writeThrough = true } = {}) {
  const sent = [];
  const failures = [];
  const hook = ({ path, bytes }) => {
    sent.push({ path, text: dec(bytes) });
    return Promise.resolve(fail ? { ok: false, why: "stubbed refusal" } : { ok: true });
  };
  const tree = new ProviderTree(ROWS(), {
    writable: true,
    writeThrough: writeThrough ? hook : null,
    onFlushFailed: (path, why) => failures.push({ path, why }),
  });
  return { tree, sent, failures };
}

const clauses = [];
const clause = (name, got, want) => {
  clauses.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got, want });
};

/** Field `key` of element `i` of a recorded list, or null where there is no such element. Used for
 *  both the request log and the failure log.
 *
 *  A PROBE MUST REPORT A WORLD IT DID NOT EXPECT, NOT CRASH IN IT. Indexing `sent[0]` directly
 *  threw a TypeError under `control.sh`'s `write-marks-nothing` world — where nothing is sent, which
 *  is exactly the defect that control exists to demonstrate — and a stack trace is not a red clause.
 *  The control harness read the crash as "the probe did not move" and said so. */
const sentAt = (sent, i, key) => (sent[i] === undefined ? null : sent[i][key]);

// ---- the edit model -------------------------------------------------------------------------

{
  const { tree, sent } = makeTree();
  clause("a fresh row is not dirty", tree.isDirty("/bin/sh"), false);
  clause("a fresh tree has nothing to flush", tree.dirtyCount(), 0);

  // A clean row's flush must send NOTHING. This is the clause that keeps a `grep` over /usr from
  // rewriting every file it reads.
  const r = await tree.flush("/bin/sh");
  clause("flushing a clean row answers 0", r, 0);
  clause("flushing a clean row sends nothing", sent.length, 0);
}

{
  const { tree, sent } = makeTree();
  tree.writeAt("/bin/sh", 0, enc("edited!"));
  clause("a written row is dirty", tree.isDirty("/bin/sh"), true);
  clause("only that row is dirty", tree.dirtyCount(), 1);
  clause("the other row is untouched", tree.isDirty("/doc/editor.txt"), false);

  const r = await tree.flush("/bin/sh");
  clause("flushing a dirty row answers 0", r, 0);
  clause("one request went", sent.length, 1);
  clause("it went to the row's provider path", sentAt(sent, 0, "path"), "src/bin/sh.mjs");
  // `writeAt` OVERWRITES IN PLACE and does not truncate, so the tail of the original survives a
  // shorter write. That is the editor's business — it opens with O_TRUNC — and asserting the
  // in-place result here is what keeps this clause about the tree rather than about a program.
  clause("it carried the edited bytes", sentAt(sent, 0, "text"), "edited!l sh\n");
  clause("the row is clean afterwards", tree.isDirty("/bin/sh"), false);

  // A SECOND CLOSE MUST NOT RESEND. `close` runs per description and a save is one set of bytes.
  await tree.flush("/bin/sh");
  clause("a second flush sends nothing", sent.length, 1);
}

{
  const { tree, sent } = makeTree();
  tree.truncate("/doc/editor.txt", 0);
  clause("truncate marks dirty", tree.isDirty("/doc/editor.txt"), true);
  await tree.flush("/doc/editor.txt");
  clause("truncate flushes the empty file", sentAt(sent, 0, "text"), "");
  clause("truncate wrote the doc's path", sentAt(sent, 0, "path"), "src/doc/editor.txt");
}

// ---- failure leaves the row dirty -----------------------------------------------------------

{
  const { tree, sent, failures } = makeTree({ fail: true });
  tree.writeAt("/bin/sh", 0, enc("x"));
  const r = await tree.flush("/bin/sh");
  clause("a refused flush answers -EIO", r, -EIO);
  clause("a refused flush names itself", failures.length, 1);
  clause("the failure names the path", sentAt(failures, 0, "path"), "src/bin/sh.mjs");
  // THE CLAUSE THIS WHOLE FILE EXISTS FOR. A save the disk never took must not look saved, or the
  // next close reports success over bytes that never left.
  clause("a refused flush leaves the row DIRTY", tree.isDirty("/bin/sh"), true);
  clause("so a retry resends", await tree.flush("/bin/sh").then(() => sent.length), 2);
}

// ---- a tree with no edit mode -----------------------------------------------------------------

{
  const { tree, sent } = makeTree({ writeThrough: false });
  tree.writeAt("/bin/sh", 0, enc("y"));
  const r = await tree.flush("/bin/sh");
  clause("without edit mode a flush answers 0", r, 0);
  clause("without edit mode nothing is sent", sent.length, 0);
}

// ---- a row with no provider path ---------------------------------------------------------------

{
  const { tree, sent } = makeTree();
  tree.create("/bin/brand-new", 0o644);
  tree.writeAt("/bin/brand-new", 0, enc("made at run time"));
  const r = await tree.flush("/bin/brand-new");
  clause("a created row flushes to nothing", r, 0);
  clause("a created row sends nothing", sent.length, 0);
}

// ---- what a rename does to a row's origin ----------------------------------------------------
//
// EVERY CLAUSE BELOW WAS A REAL DEFECT, each found by a critic over this diff and each reproduced
// against the module before it was fixed. They are the reason `#discard`, the edit number and
// `writesThrough` exist.

{
  const { tree, sent } = makeTree();
  tree.rename("/doc/editor.txt", "/doc/copy.txt");
  tree.writeAt("/doc/copy.txt", 0, enc("HIJACK"));
  await tree.flush("/doc/copy.txt");
  // `mv a b` then `echo > b` PUT to a's provider path: a source file the reader never named,
  // silently overwritten, exit status 0. `rename` carried `path` across the move.
  clause("a renamed row does not write to its old path", sentAt(sent, 0, "path"), null);
  clause("a renamed row writes nowhere at all", sent.length, 0);
}

{
  const { tree, failures } = makeTree();
  tree.writeAt("/doc/editor.txt", 0, enc("PENDING"));
  tree.rename("/doc/editor.txt", "/doc/copy.txt");
  // The mark used to stay on the OLD key for ever: `dirtyCount()` could never reach zero, and the
  // pending save was dropped with nothing said about it.
  clause("a rename clears the old key's mark", tree.dirtyCount(), 0);
  clause("and says the pending bytes were dropped", failures.length, 1);
}

{
  const { tree, failures } = makeTree();
  tree.writeAt("/doc/editor.txt", 0, enc("x"));
  tree.unlink("/doc/editor.txt");
  clause("an unlink clears the mark", tree.dirtyCount(), 0);
  clause("and names the discard", sentAt(failures, 0, "path"), "src/doc/editor.txt");
}

// ---- a write that lands during an in-flight PUT ------------------------------------------------

{
  let release;
  const gate = new Promise((res) => { release = res; });
  const sent = [];
  const tree = new ProviderTree(ROWS(), {
    writable: true,
    writeThrough: ({ path, bytes }) => {
      sent.push({ path, text: dec(bytes) });
      return gate.then(() => ({ ok: true }));
    },
    onFlushFailed: () => {},
  });
  tree.writeAt("/doc/editor.txt", 0, enc("AAA"));
  const inflight = tree.flush("/doc/editor.txt");
  tree.writeAt("/doc/editor.txt", 0, enc("BBB"));   // lands WHILE the first PUT is in flight
  release();
  await inflight;
  // The completing PUT used to clear a mark belonging to bytes that never left, so `BBB` was lost
  // and the next `close` answered 0 over it.
  clause("a write during a PUT stays dirty", tree.isDirty("/doc/editor.txt"), true);
  const second = await tree.flush("/doc/editor.txt");
  clause("and the next flush resends it", second, 0);
  clause("so both versions were sent", sent.length, 2);
  clause("the second carrying the later bytes", sentAt(sent, 1, "text"), "BBBginal doc\n");
}

// ---- a tree with no edit mode must not look like one --------------------------------------------

{
  const { tree } = makeTree({ writeThrough: false });
  // `files.mjs` used to gate `close` on `d.mut.flush`, which is a PROTOTYPE METHOD and so truthy for
  // every provider tree — including the deployed ephemeral build's, where there is no edit mode at
  // all. Every close went PENDING through `settle` for nothing.
  clause("writesThrough is false without a hook", tree.writesThrough, false);
}
{
  const { tree } = makeTree();
  clause("writesThrough is true with one", tree.writesThrough, true);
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
