/**
 * Does a mount notice when it read only the first part of an object?
 *
 *     node bench/range-optional/read-ceiling.mjs
 *     node bench/range-optional/read-ceiling.mjs --prove-failure
 *     node bench/range-optional/read-ceiling.mjs --control no-total
 *     node bench/range-optional/read-ceiling.mjs --control no-whole-test
 *
 * The defect this is about shipped, and every response in it was correct. `mountProvider` reads
 * each object with `offset 0, length READ_CEILING` and keeps whatever came back as the file's
 * contents. `READ_CEILING` was 1 MiB. `src/share/doom/doom1.wad` is 7,345,679 B. So the WAD mounted
 * as its first 1,048,576 B, `/usr` reported `ok: true` with 120 entries, and nothing was raised
 * anywhere — the 206 served exactly the interval its `Content-Range` promised, and what it promised
 * was a prefix. Measured off a real boot: `{"where":"/usr","ok":true,"bytes":2715212}` against
 * 8.6 MB of manifest.
 *
 * Why no existing check caught it. `servedLengthOf` compares a body against the interval in its own
 * header, which is the right test for a mangled response and says nothing about whether the
 * interval reached the end of the object. The one reader of the total was the digest test in
 * `src/kernel/providerfs.mjs`, which names `BUILD.TRUNCATED` for a row that came back exactly
 * `READ_CEILING` B — and that runs only over a tree carrying a build manifest. The repository has
 * none, so locally the verdict is `BUILD.ABSENT` and the length had no second reader at all. A
 * check that only fires on a published origin is not a check on the boot a developer runs.
 *
 * Both paths, because the deployed origin takes the second one. A 206 is trimmed by `readRange`
 * reading `Content-Range`'s total; a 200 — Cloudflare ignoring `Range`, which is what `local`
 * declares `rangeOptional` for — is trimmed by `sliceWhole`, where the whole object is in hand and
 * `body.length` IS the total. Two guards, because the two cannot share an expression, and a probe
 * that checked one would have left the reader's own origin broken.
 *
 * Controls:
 *   --control no-total       `readRange`'s guard removed: the 206 path accepts a prefix again.
 *                            It MUST leave the 200 path refusing, which is what tells the two
 *                            guards apart — a single guard would move both.
 *   --control no-whole-test  `sliceWhole`'s guard removed: the 200 path accepts a prefix again,
 *                            and the 206 path MUST go on refusing.
 *
 * Each control declares the clauses it must move AND the clauses it must not, and the run exits 4
 * if a declaration over-reaches or a needle stops matching. A control that patched nothing would
 * score the fixed tree as the broken one.
 */
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");
const TARGET = path.join(REPO, "src", "kernel", "providers.mjs");

const argv = process.argv.slice(2);
const control = argv.includes("--control") ? argv[argv.indexOf("--control") + 1] : "";
const proving = argv.includes("--prove-failure");

/** The two needles, one per guard. Each must be present exactly once or the run refuses: a needle
 *  that stopped matching makes a control score a tree it never patched. */
const CONTROLS = {
  "no-total": {
    what: "readRange's own total test removed, so a 206 prefix is accepted again",
    needle: "  if (wantWhole && total !== null && offset + body.length < total) {",
    becomes: "  if (false) {",
    mustMove: ["aRangedPrefixIsRefused", "andItNamesTheMissingBytes"],
  },
  "no-whole-test": {
    what: "sliceWhole's test removed, so a 200 whole object is trimmed to the ask again",
    needle: "  if (wantWhole && end < body.length) {",
    becomes: "  if (false) {",
    mustMove: ["aWholeObjectPrefixIsRefused", "andItNamesTheDroppedBytes"],
  },
};

if (control && !CONTROLS[control]) {
  console.log(`no such control: ${control}\n  ${Object.keys(CONTROLS).join("\n  ")}`);
  process.exit(2);
}

/** Load `src/kernel/providers.mjs`, or a text-patched copy of it. The copy goes under `build/` and
 *  its relative specifiers are rewritten, since it no longer sits beside its siblings. */
async function loadProviders() {
  if (!control) return import(TARGET);
  const fs = await import("node:fs");
  const row = CONTROLS[control];
  const source = fs.readFileSync(TARGET, "utf8");
  const hits = source.split(row.needle).length - 1;
  if (hits !== 1) {
    console.log(`Stale as a rig: --control ${control} needs its needle exactly once in `
      + `src/kernel/providers.mjs and found ${hits} of\n  ${row.needle}`);
    process.exit(4);
  }
  const broken = source.split(row.needle).join(row.becomes);
  const tmp = path.join(REPO, "build", `read-ceiling-${control}.mjs`);
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  fs.writeFileSync(tmp, broken.replace(/from "\.\.\//g, `from "${REPO}/src/`)
    .replace(/from "\.\//g, `from "${REPO}/src/kernel/`));
  return import(tmp);
}

/* ---- the origin ------------------------------------------------------------------------------
 *
 * A real `node:http` server and real `fetch`, with only the address substituted. A stubbed
 * `fetchImpl` returning a hand-built Response would be this probe's own idea of what a 206 is, and
 * the defect is about what a real response carries.
 *
 * The object is deliberately larger than the ask and SMALLER than `READ_CEILING`, so the clauses
 * are about the arithmetic rather than about today's ceiling — a probe sized from the constant it
 * is checking would go green the moment the constant moved. */
const OBJECT_BYTES = 3 * 1024 * 1024;
const ASK = 1024 * 1024;

const body = Buffer.alloc(OBJECT_BYTES);
for (let i = 0; i < OBJECT_BYTES; i += 1) body[i] = i & 0xFF;

function origin(mode) {
  return http.createServer((req, res) => {
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || "");
    if (mode === "ignore" || !m) {
      res.writeHead(200, { "Content-Length": String(OBJECT_BYTES) });
      res.end(body);
      return;
    }
    const first = Number(m[1]);
    const last = Math.min(Number(m[2]), OBJECT_BYTES - 1);
    res.writeHead(206, {
      "Content-Range": `bytes ${first}-${last}/${OBJECT_BYTES}`,
      "Content-Length": String(last - first + 1),
    });
    res.end(body.subarray(first, last + 1));
  });
}

const listen = (s) => new Promise((ok) => s.listen(0, "127.0.0.1", () => ok(s.address().port)));

/* ---- clauses --------------------------------------------------------------------------------*/

const rows = [];
const clause = (tag, text, ok, detail) =>
  rows.push({ tag, text, ok: !!ok, detail: ok ? undefined : detail });

const mod = await loadProviders();
const { readRange, READ_CEILING, PROVIDERS } = mod;

if (OBJECT_BYTES >= READ_CEILING) {
  console.log(`Stale as a rig: the fixture object is ${OBJECT_BYTES} B and READ_CEILING is `
    + `${READ_CEILING} B, so a whole-object read cannot be expressed`);
  process.exit(4);
}
if (PROVIDERS.local.rangeOptional !== true) {
  console.log("Stale as a rig: `local` no longer declares rangeOptional, so the 200 path is "
    + "unreachable and half these clauses measure nothing");
  process.exit(4);
}

/* `wantWhole` is what a MOUNT passes and `probeProvider` does not, and the flag is the subject
 * here as much as the ceiling is. Without it `readRange` cannot tell "give me all of it" from
 * "give me 64 bytes of it", and the two want opposite answers over identical bytes -- the first
 * attempt at these guards omitted the flag and refused every windowed read in the tree. The
 * `wantWhole: false` clauses below are what keep that from coming back. */
async function ask(port, offset, length, wantWhole = true) {
  const fetchImpl = (_url, init) => fetch(`http://127.0.0.1:${port}/obj`, init);
  try {
    const got = await readRange("local", "obj", offset, length, { fetchImpl, wantWhole });
    return { ok: true, got: got.length };
  } catch (e) {
    return { ok: false, code: e.code || e.name, why: String(e.message) };
  }
}

const ranged = origin("range");
const rangedPort = await listen(ranged);
const ignoring = origin("ignore");
const ignoringPort = await listen(ignoring);

try {
  /* The 206 path: exactly the shape the WAD mounted in. */
  const cut206 = await ask(rangedPort, 0, ASK);
  clause("aRangedPrefixIsRefused",
    "a 206 that filled the ask while the object goes on past it is refused",
    cut206.ok === false && cut206.code === "EFBIG", cut206);
  clause("andItNamesTheMissingBytes",
    "and the refusal names how many bytes were not read",
    cut206.ok === false && String(cut206.why).includes(String(OBJECT_BYTES - ASK)), cut206);

  /* The 200 path: the deployed origin's. */
  const cut200 = await ask(ignoringPort, 0, ASK);
  clause("aWholeObjectPrefixIsRefused",
    "a 200 whole object trimmed to the ask is refused rather than kept",
    cut200.ok === false && cut200.code === "EFBIG", cut200);
  clause("andItNamesTheDroppedBytes",
    "and the refusal names how many bytes would have been dropped",
    cut200.ok === false && String(cut200.why).includes(String(OBJECT_BYTES - ASK)), cut200);

  /* The other half, and it is not decoration: a guard that refused everything would satisfy all
   * four clauses above and break every mount. These are what make the refusals specific. */
  const whole206 = await ask(rangedPort, 0, READ_CEILING);
  clause("aWholeObjectIsStillRead",
    "a 206 read that covers the whole object is accepted, with every byte of it",
    whole206.ok === true && whole206.got === OBJECT_BYTES, whole206);

  const whole200 = await ask(ignoringPort, 0, READ_CEILING);
  clause("andSoIsOneFromAnOriginThatIgnoresRange",
    "and so is a 200 whole object, which is what the deployed origin sends",
    whole200.ok === true && whole200.got === OBJECT_BYTES, whole200);

  /* A genuine middle window ending at the object's end. The test is "the read stopped before the
   * end", not "the read filled its ask", and these two differ only here. A guard written the other
   * way round passes every clause above and refuses the last page of every file. */
  const tail206 = await ask(rangedPort, OBJECT_BYTES - 1000, 1000);
  clause("aWindowEndingAtTheObjectsEndIsAccepted",
    "a window whose ask ends exactly at the object's end is not mistaken for a prefix",
    tail206.ok === true && tail206.got === 1000, tail206);

  /* And the pair of constants the ceiling rests on, asserted rather than assumed: a ceiling at or
   * above a provider's cap refuses naming the REQUEST instead of the row that is too big. The
   * module raises at load, so reaching this line at all is the evidence — but a reader of this
   * output should see the numbers. */
  /* A WINDOWED read -- what `probeProvider` makes -- must go on being answered over the very same
   * bytes that are a truncated file for a mount. This is the clause that distinguishes the guard
   * from "refuse any partial read", which is what it was at first. */
  const window206 = await ask(rangedPort, 0, ASK, false);
  clause("aWindowedReadIsStillAnswered",
    "the same short read is accepted when the caller did not ask for the whole object",
    window206.ok === true && window206.got === ASK, window206);
  const window200 = await ask(ignoringPort, 0, ASK, false);
  clause("andFromAnOriginThatIgnoresRangeToo",
    "and so is a windowed read from an origin that sent the whole object",
    window200.ok === true && window200.got === ASK, window200);

  clause("theCeilingFitsThroughEveryProvider",
    "every provider's maxObject is strictly above the read ceiling",
    Object.values(PROVIDERS).every((p) => p.maxObject > READ_CEILING),
    Object.fromEntries(Object.values(PROVIDERS).map((p) => [p.id, p.maxObject])));
} finally {
  ranged.close();
  ignoring.close();
}

/* ---- the verdict ----------------------------------------------------------------------------*/

const red = rows.filter((r) => !r.ok);
console.log(`read-ceiling: ${rows.length - red.length} of ${rows.length} clause(s) ok`
  + `${control ? ` — control: ${control} (${CONTROLS[control].what})` : ""}`);
console.log(`  object ${OBJECT_BYTES} B, ask ${ASK} B, READ_CEILING ${READ_CEILING} B`);
for (const r of rows) {
  console.log(`  ${r.ok ? "ok  " : "FAIL"} ${r.text}`);
  if (!r.ok) console.log(`       ${JSON.stringify(r.detail).slice(0, 300)}`);
}

if (control) {
  const row = CONTROLS[control];
  const moved = red.map((r) => r.tag).sort();
  const wanted = [...row.mustMove].sort();
  const over = moved.filter((t) => !wanted.includes(t));
  const under = wanted.filter((t) => !moved.includes(t));
  if (over.length || under.length) {
    console.log(`\ncontrol ${control} does not move what it declares: `
      + `${under.length ? `did not move ${under.join(", ")}; ` : ""}`
      + `${over.length ? `also moved ${over.join(", ")}` : ""}`);
    process.exit(4);
  }
  console.log(`\ncontrol ${control} moved exactly ${wanted.join(", ")} and held the other `
    + `${rows.length - wanted.length}`);
  process.exit(0);
}

if (proving) {
  /* The control on the controls. Running each one and asserting it moved its declared subset is
   * what stops an inert control reporting a pass — a `--prove-failure` that reached one expression
   * and inverted nothing is a measured failure of this repository's own (M37's first probe). */
  const { execFileSync } = await import("node:child_process");
  let bad = 0;
  for (const name of Object.keys(CONTROLS)) {
    try {
      execFileSync(process.execPath, [fileURLToPath(import.meta.url), "--control", name],
        { stdio: "pipe" });
      console.log(`  ok   --control ${name} moved exactly its declared subset`);
    } catch (e) {
      bad += 1;
      console.log(`  FAIL --control ${name} exited ${e.status}\n${String(e.stdout || "")
        .split("\n").map((l) => `       ${l}`).join("\n")}`);
    }
  }
  console.log(`\n${Object.keys(CONTROLS).length - bad} of ${Object.keys(CONTROLS).length} `
    + "control(s) fired as declared");
  process.exit(bad ? 4 : 0);
}

process.exit(red.length ? 1 : 0);
