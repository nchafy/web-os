#!/usr/bin/env node
// WHAT WORDS DOES A DRAG CARRY? `dragLabel` under plain node, which is the only place two of its
// three answers are reachable at all.
//
// WHY A NODE HALF EXISTS BESIDE `probe.py`. The driven clause next door asserts the one case a
// reader can produce today: a drag of ONE file, from a row whose format is known. The other two
// cases cannot be driven from the product — `src/bin/files.mjs`'s `startDrag` writes exactly one
// path and refuses a row with no format, so NEITHER a multi-path drag NOR a path-less offer has a
// gesture. A function whose refusal is unreachable through the product is still a function with a
// refusal, and this is where it is asserted (`docs/PRACTICES.md`'s own shape: assert the thing where
// it can fail).
//
// IT IMPORTS THE KERNEL'S OWN FUNCTION AND HOLDS NO COPY OF THE RULE. `src/kernel/dataobj.mjs` is
// importable under plain node because `dragLabel` closes over nothing and the module's top level
// only declares — the same property that lets `bench/m21-bin/probe.mjs` replay `VFS.applyOp`.
//
// EXIT 1 ON ANY FAILURE. `--prove-failure` inverts every expectation, so the run MUST report all
// eight as failures and EXITS 0 WHEN IT DID — `scripts/check.py`'s own convention: non-zero is
// reserved for a proof that failed.

import { dragLabel } from "../../src/kernel/dataobj.mjs";

const invert = process.argv.includes("--prove-failure");
const enc = (s) => new TextEncoder().encode(s);

/** `[what, got, want]`. The payload is NUL-separated with NO trailing NUL (`src/abi.mjs`). */
const CASES = [
  ["one path is its basename", dragLabel(enc("/home/nchafy/Desktop/dragme.txt")), "dragme.txt"],
  ["a bare name is itself", dragLabel(enc("notes.txt")), "notes.txt"],
  ["two paths name the first and count the rest",
    dragLabel(enc("/a/one.txt\u0000/b/two.txt")), "one.txt +1 more"],
  ["three paths count two more",
    dragLabel(enc("/a/1.txt\u0000/b/2.txt\u0000/c/3.txt")), "1.txt +2 more"],
  // THE THREE SHAPES OF "NO PATH LIST", EACH ASSERTED SEPARATELY, because they arrive by three
  // different routes: a format the object never offered (`Map.get` answers undefined), a format
  // offered with nothing written yet, and a list that is all separators. A single "it is empty"
  // clause would pass for a function that threw on one of them.
  ["an object offering no paths has no name", dragLabel(undefined), ""],
  ["an empty payload has no name", dragLabel(enc("")), ""],
  ["a payload of separators has no name", dragLabel(enc("\u0000\u0000")), ""],
  // A trailing separator is NOT a second file. `files.mjs` splits on NUL and drops empties, so a
  // label that counted one would disagree with the program about what it is dragging.
  ["a trailing separator is not a second file", dragLabel(enc("/a/one.txt\u0000")), "one.txt"],
];

let bad = 0;
for (const [what, got, want] of CASES) {
  const met = invert ? got !== want : got === want;
  if (!met) bad += 1;
  console.log(`${met ? "ok  " : "FAIL"} ${what}: ${JSON.stringify(got)}`
    + (met ? "" : ` (wanted ${invert ? "anything but " : ""}${JSON.stringify(want)})`));
}
console.log(`${CASES.length - bad} of ${CASES.length}${invert ? " (inverted)" : ""}`);
if (invert) {
  const proved = bad === CASES.length;
  console.log(proved
    ? "the proof SUCCEEDED: every inverted expectation failed"
    : `the proof FAILED: ${CASES.length - bad} inverted expectation(s) were met`);
  process.exit(proved ? 0 : 1);
}
process.exit(bad === 0 ? 0 : 1);
