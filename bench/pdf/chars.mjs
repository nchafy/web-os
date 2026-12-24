/* WHICH CHARACTERS A PAGE ACTUALLY CARRIES, and which of them the advance table cannot price.
 *
 * A reading and not a gate: it prints and never passes or fails, so it carries no clause and no
 * control (`bench/m37-doom/mapfacts.mjs`' shape). It exists because the count on the status band
 * is a number and a reader asking "31 of what" had no way to see the set -- which is how an ASCII
 * fold that drew 19 of a resume's bullets as `o` survived a 58-clause probe.
 */
import { readFileSync } from "node:fs";
import { parseDocument, readPage } from "/src/views/pdf.mjs";
import { ADV_CP_MIN, ADV_CP_MAX } from "/src/abi.mjs";

const path = process.argv[2] || "src/skel/Desktop/Resume.pdf";
const doc = parseDocument(new Uint8Array(readFileSync(path)));
console.log(`${path}: ${doc.pageRefs.length} page(s), route ${doc.route}`);

for (let i = 0; i < doc.pageRefs.length; i += 1) {
  const got = readPage(doc, i);
  if (!got.model) { console.log(`  page ${i + 1}: no model (${got.why})`); continue; }
  const m = got.model;
  const tally = new Map();
  for (const t of m.texts) {
    for (const ch of t.text) {
      const cp = ch.codePointAt(0);
      if (cp >= ADV_CP_MIN && cp <= ADV_CP_MAX) continue;
      tally.set(ch, (tally.get(ch) || 0) + 1);
    }
  }
  const outside = [...tally.values()].reduce((a, b) => a + b, 0);
  console.log(`  page ${i + 1}: runs ${m.texts.length}, `
    + `substituted ${m.substituted}, unmapped ${m.unmapped}, `
    + `${outside} char(s) outside the advance table`);
  for (const [ch, n] of [...tally].sort((a, b) => b[1] - a[1])) {
    const cp = ch.codePointAt(0).toString(16).padStart(4, "0").toUpperCase();
    console.log(`    ${String(n).padStart(4)} x U+${cp} ${JSON.stringify(ch)}`);
  }
}
