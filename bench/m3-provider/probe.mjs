// The provider table under Node, with a stub fetch. No network.
//
// THE SUBJECT IS THE SSRF REFUSAL. `urlFor` is the only place a request URL is built, so every way
// a path could escape the committed template's origin is tested here by asserting the refusal
// CODE, not just that something threw.
//
// AND, SINCE 358, WHETHER THE BYTES BELONG TO ONE BUILD. The two controls below break the digest
// comparison itself, in the two directions it can fail.
//
//   node bench/m3-provider/probe.mjs
//   node bench/m3-provider/probe.mjs --control always-match
//   node bench/m3-provider/probe.mjs --control wrong-field
import {
  PROVIDERS, REMOTE_PROVIDERS, REJECTED_PROVIDERS, urlFor, probeProvider, readRange, PROBE, BUILD,
  fetchBuildManifest,
} from "../../src/kernel/providers.mjs";
import { DIR, FILE } from "../../src/fs/vfs.mjs";
import { BUILD_MANIFEST, buildKeyFor, parseBuildManifest } from "../../src/abi.mjs";
import { webcrypto } from "node:crypto";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PROVIDERFS = new URL("../../src/kernel/providerfs.mjs", import.meta.url);

/**
 * THE CONTROLS, AS SOURCE SUBSTITUTIONS over the module that ships — `bench/m28-upload/probe.mjs`'s
 * idiom. A clause written against a hand-copied reproduction tests the copy.
 *
 * BOTH BREAK THE DIGEST COMPARISON AND NOT ITS SURROUNDINGS, because inverting an assertion over a
 * constant fires in every world and verifies nothing. One always matches, which is 358's defect
 * with the gate installed and asleep; the other compares the wrong field, which is verification
 * that no correct build can pass.
 */
const CONTROLS = {
  "always-match": {
    why: "the digest comparison always matches, so a mixed build mounts silently",
    find: "if (got === want) {",
    with: "if (true) {",
    moves: [
      "a row that disagrees with the manifest refuses the mount",
      "and names the path that disagreed",
      "and says it was a mixed build",
      "and carries both digests, so a reader can tell which build",
      "one disagreeing row is counted as one",
      "and the denominator is every row that was checked",
      "a mixed build names its verdict as a field, not only in the sentence",
      "and the field carries both counts",
      "a manifest the whole tree disagrees with still refuses",
      "and every checked row is counted",
      "and it is NOT reported as a mixed build",
      "and it tells the reader a reload will not help",
      "while one disagreeing row says a reload lands inside one build",
      "a stale manifest names the OTHER verdict as a field",
      "and the field counts every checked row",
      "the two refusals are different verdicts without reading either sentence",
      "and each verdict is the word its own sentence used",
      "and a disagreeing row is asked exactly once, never retried",
      "a mixed build is told apart from a row the provider lacks",
      "a read that stopped at the ceiling is EFBIG, not a mixed build",
      "and says the object may be truncated",
      "and a truncated object is not given one either",
    ],
  },
  "wrong-field": {
    why: "every row is digested against the manifest's id instead of its own row, so no correct "
       + "build can be verified — and the row NAMED is whichever came first, not the one that "
       + "actually disagrees",
    find: "const want = rows[buildKeyFor(entries[i].path)];",
    with: "const want = build.manifest.id;",
    moves: [
      "a mount whose bytes match the manifest verifies",
      "and counts every row verified",
      "and names the build it verified against",
      "and names the path that disagreed",
      "and says it was a mixed build",
      "and carries both digests, so a reader can tell which build",
      "one disagreeing row is counted as one",
      "a mixed build names its verdict as a field, not only in the sentence",
      "and the field carries both counts",
      "the two refusals are different verdicts without reading either sentence",
      "while one disagreeing row says a reload lands inside one build",
      "a manifest missing a row still mounts",
      "and says only part of the mount was verified",
      "and the unverified row is the only one not counted",
      "an origin that ignores Range still verifies, because the slice IS the object",
      "and the mount it verified was the sliced one",
      "the files that ship verify against a manifest of their own digests",
      "and every provider row is counted, not most of them",
      "a manifest that fails once is retried, so one blip does not disarm the gate",
      "and the manifest retry is counted on the read",
      "and the mount's own retry count stays its own",
    ],
  },
  /* THE WORLD THAT SHIPPED FOR TWENTY MINUTES, which is the control worth keeping (357's own
   * lesson): the manifest was the one request in a mount that was not retried, so a single
   * transport blip left every object mounted unchecked. It does not break the digest — it
   * disarms it. */
  "manifest-unretried": {
    why: "the manifest is asked once and never again, so one transport blip mounts every object "
       + "unverified in the one window 358 is about",
    find: "    attempt < READ_ATTEMPTS && !build.manifest && buildWorthRetrying(build);",
    with: "    false;",
    moves: [
      "a manifest that fails once is retried, so one blip does not disarm the gate",
      "and the manifest retry is counted on the read",
      "and that read reports all three attempts",
      "and the manifest is attempted exactly three times",
    ],
  },
  /* THE WORLD BEFORE THE READ WAS HOISTED: every mount fetches its own manifest. Three mounts could
   * then be served three builds and each would compare its own objects to its own read, so two
   * could report `verified` against DIFFERENT build ids — a false clean verdict, which is the
   * failure the gate exists to catch (358). What a single-mount probe can see of it is the EXTRA
   * READ, so that is what these clauses hold. */
  "mount-fetches-its-own": {
    why: "each mount reads its own manifest again, which is the shape that let two mounts report "
       + "`verified` against two different builds",
    find: "  const rows = build.manifest ? build.manifest.files : null;",
    with: "  const rows = (build.manifest || (await fetchBuildManifest(id, { fetchImpl })).manifest"
        + " || { files: null }).files;",
    // THE EXTRA READ ONLY HAPPENS WHERE THE PASSED VERDICT CARRIES NO MANIFEST, so the clean
    // mount's own fetch count holds and these four move: the three unverified worlds, plus the
    // two retry counters that see one ask more than the read made.
    moves: [
      "and verifies nothing",
      "and a mount given no manifest fetches none itself",
      "and the manifest is attempted exactly three times",
      "and an absent manifest is NOT retried",
    ],
  },
  /* THE WORLD WHERE BOTH REFUSALS READ THE SAME, which is how they shipped: a stale manifest and
   * one straddling row produced the same code, the same path and the same sentence, and their
   * remedies are opposite. */
  "one-world-for-both": {
    why: "a stale manifest is reported as a mixed build, so a reader is told to reload when a "
       + "reload fetches the same manifest back",
    find: "    const all = count === checked;",
    with: "    const all = false;",
    moves: [
      "and it is NOT reported as a mixed build",
      "and it tells the reader a reload will not help",
      "a stale manifest names the OTHER verdict as a field",
      "the two refusals are different verdicts without reading either sentence",
    ],
  },
  /* THE WORLD WHERE THE DISCRIMINATOR DIES AT THE KERNEL'S CATCH, which is how it shipped: both
   * counts rode the thrown error and `kernel.mjs` built its report out of `code` and `why` alone,
   * so the page had nothing but the sentence to go on and told a reader to reload in the one world
   * where a reload cannot help. The verdict is still DERIVED here — only the carrying is broken. */
  "fault-dies-at-the-catch": {
    why: "the digest verdict and its counts do not survive the throw, so a reader outside the "
       + "mount has only the prose to tell reload from purge",
    find: "  const fault = error && typeof error.buildFault === \"string\" ? error.buildFault : null;",
    with: "  const fault = null;",
    moves: [
      "a mixed build names its verdict as a field, not only in the sentence",
      "and the field carries both counts",
      "a stale manifest names the OTHER verdict as a field",
      "and the field counts every checked row",
      "the two refusals are different verdicts without reading either sentence",
      "and each verdict is the word its own sentence used",
    ],
  },
  /* ...AND THE SAME FIELD WRONG THE OTHER WAY. A verdict on every refusal is the opposite harm:
   * a row the provider simply lacks, or an object that outgrew the read ceiling, is then reported
   * as a build disagreement and a reader reloads over a missing file. */
  "fault-on-every-refusal": {
    why: "every refused mount is given a build verdict, so a read that compared no row is "
       + "reported as a mixed build",
    find: "  const fault = error && typeof error.buildFault === \"string\" ? error.buildFault : null;",
    with: "  const fault = (error && error.buildFault) || BUILD.MISMATCH;",
    moves: [
      "a refusal that compared no row carries no verdict and no counts",
      "and a truncated object is not given one either",
    ],
  },
  /* ...AND THE OPT-OUT THAT WOULD TURN THE GATE OFF IN SILENCE. A forgotten `build` must report a
   * VERDICT; a verdict-less default is a mount that verified nothing and said nothing about it. */
  "unasked-is-silent": {
    why: "a mount handed no manifest defaults to a verdict-less object, so the one world nobody "
       + "checked reports no verdict at all",
    find: "  id, entries = USR_ENTRIES, fetchImpl = fetch, build = MANIFEST_UNASKED,",
    with: "  id, entries = USR_ENTRIES, fetchImpl = fetch, build = { manifest: null, detail: \"\" },",
    moves: ["and says nobody read one"],
  },
};

const argv = process.argv.slice(2);
// `--control` WITH NO NAME IS AN ERROR AND NOT A CLEAN RUN. A harness that silently ignores the
// flag it was pointed at reports green for a control nobody ran.
const flagAt = argv.indexOf("--control");
const wanted = flagAt === -1 ? null : argv[flagAt + 1] ?? "";
if (wanted !== null && !CONTROLS[wanted]) {
  console.error(`no control named ${JSON.stringify(wanted)}. Have: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}

/** The module that ships, or a patched copy. The patch MUST match exactly once. */
async function loadProviderFs(control) {
  if (!control) return import(PROVIDERFS.href);
  const src = readFileSync(PROVIDERFS, "utf8");
  const hits = src.split(control.find).length - 1;
  if (hits !== 1) {
    console.error(`control patch matched ${hits} times, not once: ${JSON.stringify(control.find)}`);
    process.exit(2);
  }
  // The copy lands outside the tree, so every relative import is re-pointed at the real file. One
  // URL is one module instance, so `FsError` and `PROVIDERS` stay shared with this probe's.
  const patched = src.replace(control.find, control.with).replace(
    /from "(\.[^"]*)"/g,
    (_, rel) => `from ${JSON.stringify(new URL(`../../src/kernel/${rel}`, import.meta.url).href)}`);
  const at = join(mkdtempSync(join(tmpdir(), "m3-control-")), "providerfs.mjs");
  writeFileSync(at, patched);
  return import(pathToFileURL(at).href);
}

/* THE WEBCRYPTO GLOBAL, BECAUSE NODE 18 DOES NOT INSTALL ONE IN A FILE-BASED MODULE. Measured on
 * node 18.20.2: `typeof globalThis.crypto` is `undefined` in a `.mjs` file and `object` under
 * `node -e`. The kernel Worker is a secure context and always has it, so WITHOUT THIS LINE every
 * digest clause below would measure a realm the product never runs in and report unverified —
 * the stale-copy dishonesty `CLAUDE.md` names. It is installed, never faked: `webcrypto` is the
 * platform's own implementation. */
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const { mountProvider, readBuildManifest, buildFaultOf, USR_ENTRIES, READ_CEILING } =
  await loadProviderFs(CONTROLS[wanted]);

const results = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ name, ok, got: ok ? undefined : got, want: ok ? undefined : want });
};
const checkThat = (name, ok, detail) => results.push({ name, ok: !!ok, detail: ok ? undefined : detail });
const code = (fn) => { try { fn(); return "<no throw>"; } catch (e) { return e.code || e.message; } };

// ---- the table is data ------------------------------------------------------------------
check("three providers are committed", Object.keys(PROVIDERS).sort(), ["ghraw", "jsdelivr", "local"]);
checkThat("every row carries the five declared fields",
  Object.values(PROVIDERS).every((r) =>
    r.id && r.template && r.range && typeof r.maxObject === "number" && r.auth),
  Object.values(PROVIDERS));
// RANGE-OPTIONALITY IS ONE ROW'S AND IS ASSERTED AS A SET, not as `local.rangeOptional === true`:
// the claim is that the relaxation did not reach a provider that fetches the public internet, and
// a per-row assertion cannot say that about a row added later.
check("only the page's own origin may have its Range ignored",
  Object.values(PROVIDERS).filter((r) => r.rangeOptional === true).map((r) => r.id), ["local"]);
checkThat("and no remote provider declares it",
  REMOTE_PROVIDERS.every((id) => PROVIDERS[id].rangeOptional !== true), REMOTE_PROVIDERS);
checkThat("every row is frozen, so a caller cannot retarget one",
  Object.values(PROVIDERS).every(Object.isFrozen) && Object.isFrozen(PROVIDERS), "a row was mutable");
checkThat("unpkg is recorded as rejected, with the measurement",
  REJECTED_PROVIDERS.unpkg.includes("999"), REJECTED_PROVIDERS);
checkThat("unpkg is not a usable row", PROVIDERS.unpkg === undefined, "unpkg came back");
check("the remote providers are named", [...REMOTE_PROVIDERS].sort(), ["ghraw", "jsdelivr"]);

// ---- urlFor: the happy path -------------------------------------------------------------
check("a provider id plus a path makes a URL", urlFor("jsdelivr", "npm/pkg@1/file.js"),
  "https://cdn.jsdelivr.net/npm/pkg@1/file.js");
check("a leading slash is absorbed, not doubled", urlFor("jsdelivr", "/npm/a"),
  "https://cdn.jsdelivr.net/npm/a");
check("the local provider stays relative to the page origin", urlFor("local", "www/m3.html"),
  "/www/m3.html");

// ---- THE SSRF REFUSALS ------------------------------------------------------------------
// Each of these is a way a process-supplied string could have become a request origin.
for (const [what, path] of [
  ["an absolute http URL", "http://evil.example/x"],
  ["an absolute https URL", "https://evil.example/x"],
  ["a protocol-relative authority", "//evil.example/x"],
  ["a file: URL", "file:///etc/passwd"],
  ["a data: URL", "data:text/plain,x"],
  ["a javascript: URL", "javascript:alert(1)"],
  ["a dotdot escape", "../../../etc/passwd"],
  ["a dotdot in the middle", "npm/../../etc/passwd"],
  ["a single dot component", "npm/./x"],
  ["a percent-encoded dotdot", "%2e%2e%2fetc%2fpasswd"],
  ["any percent encoding at all", "npm/a%20b"],
  ["a query string", "npm/a?x=1"],
  ["a fragment", "npm/a#x"],
  ["a backslash", "npm\\..\\x"],
  ["a NUL", "npm/a\0b"],
  ["an empty path", ""],
  ["a path of only slashes", "///"],
]) {
  const got = code(() => urlFor("jsdelivr", path));
  checkThat(`urlFor refuses ${what}`, got === "EINVAL",
    `${JSON.stringify(path)} gave ${got}`);
}
// The cloud metadata endpoint, as the concrete thing SSRF reaches for.
checkThat("urlFor cannot be pointed at the cloud metadata endpoint",
  code(() => urlFor("jsdelivr", "http://169.254.169.254/latest/meta-data/")) === "EINVAL",
  "the metadata endpoint was reachable");
checkThat("and cannot be pointed at a localhost admin port",
  code(() => urlFor("jsdelivr", "http://127.0.0.1:8000/admin")) === "EINVAL",
  "localhost was reachable");
// An unknown provider is ENODEV, and a template cannot be supplied in place of an id.
check("an unknown provider id is ENODEV", code(() => urlFor("nope", "a")), "ENODEV");
check("a URL in place of a provider id is ENODEV",
  code(() => urlFor("https://evil.example/{path}", "a")), "ENODEV");
check("a prototype key is not a provider", code(() => urlFor("constructor", "a")), "ENODEV");
check("__proto__ is not a provider", code(() => urlFor("__proto__", "a")), "ENODEV");
// A long component is refused before it reaches the network.
check("an over-long component is EINVAL", code(() => urlFor("jsdelivr", "a".repeat(256))), "EINVAL");
checkThat("a component at NAME_MAX is allowed",
  urlFor("jsdelivr", "a".repeat(255)).endsWith("a".repeat(255)), "255 was refused");

// ---- the capability probe ---------------------------------------------------------------
const stub = (status, headers, bytes) => async () => ({
  status,
  headers: { get: (h) => headers[h] ?? headers[h.toLowerCase()] ?? null },
  arrayBuffer: async () => new Uint8Array(bytes).buffer,
});
const probe = (f, want = 64) => probeProvider("local", "x", { want, fetchImpl: f });
/* THE SAME PROBE AGAINST A PROVIDER THAT DOES NOT DECLARE `rangeOptional`, which is where the
 * 200-is-a-refusal clauses live now. They used to be asked of `local`, and `local` is precisely the
 * row that was given the relaxation — so asking them of it would have turned the project's record of
 * the `unpkg` failure into a record of the new behaviour, with no clause left anywhere saying a
 * remote CDN is still refused. */
const strict = (f, want = 64) => probeProvider("jsdelivr", "npm/x", { want, fetchImpl: f });

check("a correct ranged read passes",
  (await probe(stub(206, { "Content-Range": "bytes 0-63/1000" }, 64))).why, PROBE.OK);
checkThat("and says it did not have to slice",
  (await probe(stub(206, { "Content-Range": "bytes 0-63/1000" }, 64))).sliced === false, "sliced");
// THE unpkg FAILURE: 200 with the whole object, asked of a provider that reaches the internet.
check("a 200 for a ranged request is range-ignored",
  (await strict(stub(200, {}, 999))).why, PROBE.NO_RANGE);
checkThat("and the mount-refusing verdict is not ok",
  (await strict(stub(200, {}, 999))).ok === false, "a remote 200 passed the probe");
// ...AND THE ONE ROW THAT DECLARED IT: a separate verdict, never PROBE.OK.
const sliced = await probe(stub(200, {}, 999));
check("a 200 from the page's own origin is a sliced verdict", sliced.why, PROBE.SLICED);
checkThat("which is OK but says ranges were ignored",
  sliced.ok === true && sliced.sliced === true && sliced.why !== PROBE.OK, sliced);
check("and a whole object shorter than the probe's window is still refused",
  (await probe(stub(200, {}, 10))).why, PROBE.SHORT_OBJECT);
/* THE EVIDENCE A PLAIN 200 DOES NOT CARRY. A 206 names the object and the interval in
 * `Content-Range`; a 200 names nothing, so the two facts still checkable are that the URL was not
 * changed under us and that the object is inside the row's ceiling. A redirected 200 is how a
 * manifest row naming a DIRECTORY came back as an HTML listing — measured, 1,254 B of
 * `<!doctype html>` accepted as a file's bytes, on a range-honouring server at that. */
const redirected = async () => ({
  status: 200, redirected: true, url: "/src/kernel/",
  headers: { get: () => null }, arrayBuffer: async () => new Uint8Array(1254).buffer,
});
check("a 200 that arrived after a redirect is not evidence of the object",
  (await probeProvider("local", "src/kernel", { want: 64, fetchImpl: redirected })).why,
  PROBE.REDIRECTED);
check("and a whole object past the row's maximum is refused",
  (await probe(stub(200, {}, PROVIDERS.local.maxObject + 1))).why, PROBE.OVERSIZE);
check("a 404 is a bad status", (await probe(stub(404, {}, 0))).why, PROBE.STATUS);
check("a 403 is a bad status", (await probe(stub(403, {}, 0))).why, PROBE.STATUS);
check("206 with no Content-Range is refused",
  (await probe(stub(206, {}, 64))).why, PROBE.NO_CONTENT_RANGE);
check("206 with too few bytes is refused",
  (await probe(stub(206, { "Content-Range": "bytes 0-63/1000" }, 10))).why, PROBE.SHORT);
check("206 with too many bytes is refused",
  (await probe(stub(206, { "Content-Range": "bytes 0-63/1000" }, 999))).why, PROBE.SHORT);
const thrown = await probe(async () => { throw new TypeError("Failed to fetch"); });
check("a fetch rejection is unreachable, not guessed as CORS", thrown.why, PROBE.UNREACHABLE);
checkThat("and carries the message", thrown.detail.includes("Failed to fetch"), thrown);
const short = await probe(stub(206, { "Content-Range": "bytes 0-63/1000" }, 10));
checkThat("a wrong byte count reports both numbers",
  short.got === 10 && short.want === 64, short);
checkThat("every refusal names which capability was missing",
  new Set([PROBE.NO_RANGE, PROBE.STATUS, PROBE.NO_CONTENT_RANGE, PROBE.SHORT, PROBE.UNREACHABLE,
    PROBE.SHORT_OBJECT, PROBE.REDIRECTED, PROBE.OVERSIZE]).size === 8,
  "two refusals share a reason");
checkThat("and the two 200 verdicts are not one word",
  PROBE.SLICED !== PROBE.NO_RANGE && PROBE.SLICED !== PROBE.OK, PROBE);

// ---- readRange: a broken provider is never silently repaired ---------------------------
const got = await readRange("local", "x", 0, 4, {
  fetchImpl: stub(206, { "Content-Range": "bytes 0-3/9" }, [1, 2, 3, 4]),
});
check("a ranged read returns its bytes", [...got], [1, 2, 3, 4]);
let why = "";
try {
  await readRange("jsdelivr", "npm/x", 0, 4,
    { fetchImpl: stub(200, {}, [1, 2, 3, 4, 5, 6, 7, 8, 9]) });
} catch (e) { why = e.code + ":" + e.message; }
checkThat("a provider that ignored Range is EIO, not trimmed to look correct",
  why.startsWith("EIO") && why.includes("ignored Range"), why);
// ...and the declared one IS trimmed, which is the whole of the deployed fix.
const wholeObject = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const win = await readRange("local", "x", 3, 4, { fetchImpl: stub(200, {}, wholeObject) });
check("the page's own origin is sliced to the window asked for", [...win], [4, 5, 6, 7]);
const tail = await readRange("local", "x", 7, 4, { fetchImpl: stub(200, {}, wholeObject) });
check("a window past the end is clamped, as a 206 origin clamps it", [...tail], [8, 9]);
let past = "";
try { await readRange("local", "x", 9, 4, { fetchImpl: stub(200, {}, wholeObject) }); }
catch (e) { past = e.code + ":" + e.message; }
checkThat("an offset at or past the end is EIO and never a zero-byte read",
  past.startsWith("EIO") && past.includes("past the end"), past || "NO THROW");
const big = PROVIDERS.local.maxObject;
let fbig = "";
try {
  await readRange("local", "x", 0, big + 1, { fetchImpl: stub(206, {}, []) });
} catch (e) { fbig = e.code; }
check("a read past the provider's maximum is EFBIG, before the request", fbig, "EFBIG");
let fneg = "";
try { await readRange("local", "x", -1, 4, { fetchImpl: stub(206, {}, []) }); } catch (e) { fneg = e.code; }
check("a negative offset is EINVAL", fneg, "EINVAL");
let fzero = "";
try { await readRange("local", "x", 0, 0, { fetchImpl: stub(206, {}, []) }); } catch (e) { fzero = e.code; }
check("a zero length is EINVAL", fzero, "EINVAL");


// ---- /usr mounted on a provider ---------------------------------------------------------
// THE SUBJECT IS THE MOUNT REFUSING LOUDLY. MILESTONES.md M3's second negative control: point a
// provider at a 404 and the mount must fail, never silently serve an empty /usr. Four ways it can
// fail -- a 404 on the probe object, a 404 on a later object, a provider that ignores Range, and
// an unreachable host -- each asserted by its own errno and message.

// A provider that serves ranged reads correctly.
const good = async (url, init) => {
  const m = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
  const want = Number(m[2]) - Number(m[1]) + 1;
  const body = new Uint8Array(Math.min(want, 500)).fill(65);
  return { status: 206, headers: { get: (h) => h === "Content-Range" ? `bytes 0-${body.length-1}/500` : null },
           arrayBuffer: async () => body.buffer };
};
const { fs, report } = await mountProvider({ id: "local", fetchImpl: good });
check("the mount reports its provider", report.provider, "local");
check("and how many entries it read", report.entries, USR_ENTRIES.length);
checkThat("and how many bytes", report.bytes > 0, report.bytes);
check("the mount root is a directory", fs.stat({}, "/").type, DIR);
const impliedDirs = [...new Set(USR_ENTRIES
  .filter((e) => e.name.includes("/"))
  .map((e) => e.name.split("/")[0]))].sort();
check("implied directories exist", fs.listRel("/").map(e=>e.name).sort(), impliedDirs);
check("lib lists its files", fs.listRel("/lib").map(e=>e.name).sort(), ["process.mjs","syscall.mjs"]);
check("a file is a file", fs.stat({}, "/lib/syscall.mjs").type, FILE);
checkThat("a file has bytes", fs.bytesAt("/lib/syscall.mjs").length > 0, "empty");
check("mode is r-xr-xr-x", fs.stat({}, "/lib/syscall.mjs").mode, 0o555);
check("/usr refuses a write with EROFS", code(() => fs.unlink({}, "/lib/syscall.mjs")), "EROFS");
check("an absent file is ENOENT", code(() => fs.stat({}, "/lib/nope.mjs")), "ENOENT");

// THE CONTROL: a 404 on one object must refuse the WHOLE mount, not serve an empty /usr.
const probeOk404 = async (url, init) => {
  if (url.includes("syscall.mjs")) {
    const body = new Uint8Array(64).fill(65);
    return { status: 206, headers: { get: () => "bytes 0-63/500" }, arrayBuffer: async () => body.buffer };
  }
  return { status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
};
let threw = "";
try { await mountProvider({ id: "local", fetchImpl: probeOk404 }); }
catch (e) { threw = `${e.code}:${e.message}`; }
checkThat("a 404 on a manifest object refuses the mount", threw.startsWith("EIO"), threw || "NO THROW");
checkThat("and names the object that failed", threw.includes("process.mjs"), threw);

// A 404 on the probe object itself.
const all404 = async () => ({ status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) });
let t2 = "";
try { await mountProvider({ id: "local", fetchImpl: all404 }); } catch (e) { t2 = `${e.code}:${e.message}`; }
checkThat("a 404 on the probe refuses the mount", t2.startsWith("ENODEV"), t2 || "NO THROW");
checkThat("and says the probe failed", t2.includes("capability probe"), t2);

// A REMOTE provider that ignores Range (the unpkg failure) must refuse the mount, not degrade it.
const ignoresRange = async () => ({ status: 200, headers: { get: () => null },
  arrayBuffer: async () => new Uint8Array(999).buffer });
let t3 = "";
try { await mountProvider({ id: "jsdelivr", fetchImpl: ignoresRange }); }
catch (e) { t3 = `${e.code}:${e.message}`; }
checkThat("a provider ignoring Range refuses the mount", t3.startsWith("ENODEV"), t3 || "NO THROW");
checkThat("and names range-ignored", t3.includes("range-ignored"), t3);

// ...AND THE PAGE'S OWN ORIGIN MOUNTS THROUGH IT, which is the deployed defect as a clause. The
// stub answers 200 with a whole object for every request, which is `--ignore-range` in miniature.
const localIgnored = await mountProvider({ id: "local", fetchImpl: ignoresRange });
check("the page's own origin mounts over an origin that ignores Range",
  localIgnored.report.entries, USR_ENTRIES.length);
check("and the mount report says every read was sliced", localIgnored.report.probe, PROBE.SLICED);
checkThat("and there is no Content-Range to report", localIgnored.report.contentRange === null,
  localIgnored.report);
// A 200 whose whole object is shorter than the probe's window: usable for nothing, so the mount
// must refuse, and by a reason that is not `range-ignored`.
const tinyObject = async () => ({ status: 200, headers: { get: () => null },
  arrayBuffer: async () => new Uint8Array(10).buffer });
let t3b = "";
try { await mountProvider({ id: "local", fetchImpl: tinyObject }); }
catch (e) { t3b = `${e.code}:${e.message}`; }
checkThat("an object shorter than the probe's window refuses the mount",
  t3b.startsWith("ENODEV"), t3b || "NO THROW");
checkThat("and names the object, not the host", t3b.includes(PROBE.SHORT_OBJECT), t3b);

// An unreachable provider.
const dead = async () => { throw new TypeError("Failed to fetch"); };
let t4 = "";
try { await mountProvider({ id: "local", fetchImpl: dead }); } catch (e) { t4 = `${e.code}:${e.message}`; }
checkThat("an unreachable provider refuses the mount with EIO", t4.startsWith("EIO"), t4 || "NO THROW");

// ---- the mount reads concurrently, and still names ONE row when several fail (350) -----------
// Serially the error was always the earliest failing object, since nothing after it was requested.
// Concurrently several fail in one batch, so which row is named is what scheduling can change.
let open = 0;
let peak = 0;
const settleAfter = (ticks, value) => new Promise((resolve) => {
  let n = ticks;
  const step = () => (n -= 1) <= 0 ? resolve(value) : setTimeout(step, 0);
  setTimeout(step, 0);
});
const OBJECT_BYTES = 500;
// Matched on the entry's own `path`: `urlFor` owns the URL's shape, so re-deriving it here would
// assert this probe's arithmetic instead.
const entryFor = (url) => USR_ENTRIES.findIndex((e) => String(url).endsWith(e.path));
const counted = (failIndexes = []) => async (url, init) => {
  open += 1;
  peak = Math.max(peak, open);
  const idx = entryFor(url);
  // Unequal delays, so completions do not arrive in request order. Equal ones would let a serial
  // implementation pass these clauses.
  await settleAfter(1 + (idx % 5));
  open -= 1;
  const fail = failIndexes.includes(idx) ? 404 : null;
  if (fail) {
    return { status: fail, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
  }
  const m = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
  const want = Number(m[2]) - Number(m[1]) + 1;
  const body = new Uint8Array(Math.min(want, OBJECT_BYTES)).fill(65);
  body[0] = idx & 0xff;
  return {
    status: 206,
    headers: {
      get: (h) => (h === "Content-Range" ? `bytes 0-${body.length - 1}/${OBJECT_BYTES}` : null),
    },
    arrayBuffer: async () => body.buffer,
  };
};

open = 0; peak = 0;
const conc = await mountProvider({ id: "local", fetchImpl: counted() });
checkThat("a mount reads more than one object at a time",
  peak > 1, `peak concurrent reads: ${peak}`);
checkThat("and never more than the declared ceiling",
  peak <= 6, `peak concurrent reads: ${peak}`);
check("and mounts every row the manifest declares", conc.report.entries, USR_ENTRIES.length);

// Reads complete out of order, so a mount pairing the nth response with the nth entry would count
// right and serve the wrong bytes.
const misfiled = USR_ENTRIES.filter(
  (e, i) => conc.fs.bytesAt(`/${e.name}`)[0] !== (i & 0xff)).map((e) => e.name);
checkThat("and no object is paired with another row's bytes",
  misfiled.length === 0, `misfiled: ${misfiled.slice(0, 5).join(", ")}`);

// Twelve runs, because a scheduling-dependent answer can agree with the wanted one by luck.
const twoBad = [2, 4];
const named = new Set();
for (let run = 0; run < 12; run += 1) {
  let why = "<no throw>";
  try { await mountProvider({ id: "local", fetchImpl: counted(twoBad) }); }
  catch (e) { why = e.path || e.message; }
  named.add(why);
}
checkThat("two objects failing together name exactly one row",
  named.size === 1, `rows named across 12 runs: ${[...named].join(" | ")}`);
check("and it is the earlier of the two in the manifest",
  [...named][0], USR_ENTRIES[twoBad[0]].path);

// ---- a transport blip costs a retry, not the filesystem (357) --------------------------------
// The deployed origin fails about 1 request in 868, and 62 rows per boot made that ~1 boot in 7
// with no `/usr`, no seed and an empty desktop. The double THROWS rather than answering a status,
// because that is what was measured: `TypeError: Failed to fetch`, no status to read (212).
const PROBE_RANGE = "bytes=0-63";
const blippy = (failRow, times) => {
  const impl = async (url, init) => {
    const isProbe = init.headers.Range === PROBE_RANGE;
    if (!isProbe && entryFor(url) === failRow) {
      impl.rowAttempts += 1;
      if (impl.rowAttempts <= times) throw new TypeError("Failed to fetch");
    }
    return counted()(url, init);
  };
  impl.rowAttempts = 0;
  return impl;
};

check("a clean mount retries nothing", conc.report.retries, 0);

/* ---- A mount that recovered every row MUST say so (385) ---------------------------------------
 * The probe reads `entries[0]` and nothing else, so a transport that serves row 0 honestly and
 * mangles every other row leaves `probe: "ok"` on the report while 61 objects each pay a SECOND
 * full transfer. That is the argument `PROBE.SLICED` exists for, 61 times over, where no verdict
 * could see it — so the count rides the report beside `retries`.
 *
 * The stub answers A headerless request too, because that is what the recovery sends: `fetchWhole`
 * passes `{ cache: "reload" }` and no `Range` at all. */
const mangling = (keepHonest) => async (url, init) => {
  const idx = entryFor(url);
  const range = init && init.headers ? init.headers.Range : undefined;
  if (!range) {
    const whole = new Uint8Array(OBJECT_BYTES).fill(65);
    whole[0] = idx & 0xff;
    return { status: 200, redirected: false, headers: { get: () => null },
      arrayBuffer: async () => whole.buffer };
  }
  if (idx === keepHonest) return counted()(url, init);
  // A 206 promising 64 B and carrying none: the reader's own report, verbatim.
  return {
    status: 206,
    headers: { get: (h) => (h === "Content-Range" ? `bytes 0-63/${OBJECT_BYTES}` : null) },
    arrayBuffer: async () => new ArrayBuffer(0),
  };
};
// Row 1 and not row 0: `mangling(0)` is what keeps the PROBE's row honest, so the row read back
// below has to be a different one or the clause would be about the honest path.
const RECOVERED_ROW = 1;
check("a clean mount recovers nothing", conc.report.mangled, 0);
let mangledMount = null;
let mangledWhy = "<no throw>";
try { mangledMount = await mountProvider({ id: "local", fetchImpl: mangling(0) }); }
catch (e) { mangledWhy = e.message; }
checkThat("a mount whose rows answer a self-contradicting 206 still mounts",
  mangledMount !== null, mangledWhy);
check("and every recovered row is counted on the report, not hidden behind a clean probe",
  mangledMount ? mangledMount.report.mangled : -1, USR_ENTRIES.length - 1);
check("...while the probe, which read the one honest row, still says ok",
  mangledMount ? mangledMount.report.probe : "<none>", PROBE.OK);
check("and a recovered row serves its OWN bytes and not a truncated body",
  mangledMount ? mangledMount.fs.bytesAt(`/${USR_ENTRIES[RECOVERED_ROW].name}`)[0] : -1,
  RECOVERED_ROW & 0xff);

// Row 7 and not row 0: the probe reads row 0 too, so a failure there would conflate the two paths.
const BLIP_ROW = 7;
// Each mount is GUARDED, because a control that removes the retry makes these refuse — and a
// control must redden its declared clauses, not kill the run before the later ones are reached.
const oneBlip = blippy(BLIP_ROW, 1);
let retried = null;
let retriedWhy = "<no throw>";
try { retried = await mountProvider({ id: "local", fetchImpl: oneBlip }); }
catch (e) { retriedWhy = e.message; }
checkThat("a row that fails once is retried, not fatal", retried !== null, retriedWhy);
check("and the retry is counted", retried ? retried.report.retries : -1, 1);
check("and the retried row serves its own bytes",
  retried ? retried.fs.bytesAt(`/${USR_ENTRIES[BLIP_ROW].name}`)[0] : -1, BLIP_ROW & 0xff);

// A row the provider genuinely lacks must still refuse. Nothing is masked, only delayed.
const allBlips = blippy(BLIP_ROW, 99);
let deadRow = "<no throw>";
try { await mountProvider({ id: "local", fetchImpl: allBlips }); }
catch (e) { deadRow = e.path; }
check("a row that fails every attempt still refuses", deadRow, USR_ENTRIES[BLIP_ROW].path);

// Attempts are BOUNDED. Without a ceiling a dead row hangs the boot instead of reporting, which is
// worse than the refusal it replaces.
check("and it is attempted exactly three times", allBlips.rowAttempts, 3);

// THE PROBE IS RETRIED TOO, and only when it was UNREACHABLE: a provider that has stopped
// honouring `Range` is not transient, so retrying it would delay a refusal that must be loud.
let probeTries = 0;
const probeBlip = async (url, init) => {
  if (init.headers.Range === PROBE_RANGE) {
    probeTries += 1;
    if (probeTries === 1) throw new TypeError("Failed to fetch");
  }
  return counted()(url, init);
};
let probeRetried = null;
let probeRetryWhy = "<no throw>";
try { probeRetried = await mountProvider({ id: "local", fetchImpl: probeBlip }); }
catch (e) { probeRetryWhy = e.message; }
checkThat("an unreachable probe is retried", probeRetried !== null, probeRetryWhy);
checkThat("and the probe really was asked twice", probeTries >= 2, `probe requests: ${probeTries}`);

let statusProbes = 0;
const probe404 = async (url, init) => {
  if (init.headers.Range === PROBE_RANGE) {
    statusProbes += 1;
    return { status: 404, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
  }
  return counted()(url, init);
};
let probeWhy = "<no throw>";
try { await mountProvider({ id: "local", fetchImpl: probe404 }); }
catch (e) { probeWhy = e.message; }
checkThat("a probe that failed for a non-transient reason is refused", probeWhy.includes(PROBE.STATUS),
  probeWhy);
check("and a 404 probe is NOT retried", statusProbes, 1);

// ---- the two sides must agree about WHICH statuses are transient --------------------------------
// They did not. The probe retried only UNREACHABLE while a read retried every throw, so object 0 —
// the only row the probe reads — was the one row whose 503 refused the whole mount, and the same
// 503 on any other row survived three attempts. Found by a critic, not by a clause.
const statusAt = (row, status) => {
  const impl = async (url, init) => {
    const isProbe = init.headers.Range === PROBE_RANGE;
    const idx = entryFor(url);
    const mine = isProbe ? row === 0 : idx === row;
    if (mine) {
      impl.attempts += 1;
      if (impl.attempts <= 1) {
        return { status, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0) };
      }
    }
    return counted()(url, init);
  };
  impl.attempts = 0;
  return impl;
};

for (const row of [0, 7]) {
  const where = row === 0 ? "the probed row" : "a later row";
  const flaky = statusAt(row, 503);
  let mounted = null;
  let why = "<no throw>";
  try { mounted = await mountProvider({ id: "local", fetchImpl: flaky }); }
  catch (e) { why = e.message; }
  checkThat(`a 503 on ${where} is retried, not fatal`, mounted !== null, why);

  const permanent = statusAt(row, 404);
  // `statusAt` fails only the FIRST attempt, so a 404 here must be retried AND then succeed. What
  // is asserted is the ATTEMPT COUNT: a 404 must not earn a second ask at all.
  let got404 = null;
  try { got404 = await mountProvider({ id: "local", fetchImpl: permanent }); }
  catch (e) { got404 = null; }
  check(`and a 404 on ${where} is refused on the first ask`, permanent.attempts, 1);
  // NAMED FOR ITS ROW, because two clauses sharing a name cannot be addressed by a control.
  checkThat(`and that refusal on ${where} is reported, not mounted`,
    got404 === null, "it mounted anyway");
}

// ---- ONE BUILD, OR A LOUD REFUSAL (358) ---------------------------------------------------------
// A deploy is not atomic across objects, so a mount that reads 62 of them can be served two builds
// and link one against the other. `counted()` is reused for the bytes, so the manifest below prices
// exactly what the mount reads rather than a second arithmetic.
const BUILD_ID = "ab".repeat(32);
const sha256Hex = async (bytes) => [...new Uint8Array(
  await globalThis.crypto.subtle.digest("SHA-256", bytes))]
  .map((b) => b.toString(16).padStart(2, "0")).join("");
const bodyFor = (i) => {
  const body = new Uint8Array(OBJECT_BYTES).fill(65);
  body[0] = i & 0xff;
  return body;
};
const trueDigests = [];
for (let i = 0; i < USR_ENTRIES.length; i += 1) trueDigests.push(await sha256Hex(bodyFor(i)));
const manifestFor = (edit = (files) => files) => JSON.stringify({
  id: BUILD_ID,
  files: edit(Object.fromEntries(
    USR_ENTRIES.map((e, i) => [buildKeyFor(e.path), trueDigests[i]]))),
});

/* A MOUNT THAT DID NOT REFUSE HAS NO FAULT, and the sentinel is `buildFaultOf`'s own answer for an
 * error carrying none. A hand-written `{buildFault: null, ...}` would be a second copy of the shape
 * this is here to assert. */
const noFault = () => buildFaultOf(new Error("the mount did not refuse"));

/** `counted()`, plus whatever the manifest path should answer. `null` is a 404: no manifest. */
const serving = (manifestText) => {
  const impl = async (url, init) => {
    if (String(url).endsWith(BUILD_MANIFEST)) {
      impl.manifestFetches += 1;
      if (manifestText === null) {
        return { status: 404, headers: { get: () => null },
          arrayBuffer: async () => new ArrayBuffer(0) };
      }
      const bytes = new TextEncoder().encode(manifestText);
      return {
        status: 206,
        headers: { get: (h) => (h === "Content-Range"
          ? `bytes 0-${bytes.length - 1}/${bytes.length}` : null) },
        arrayBuffer: async () => bytes.buffer,
      };
    }
    return counted()(url, init);
  };
  impl.manifestFetches = 0;
  return impl;
};
const mixedAt = (row) => serving(manifestFor((files) => {
  files[buildKeyFor(USR_ENTRIES[row].path)] = "cd".repeat(32);
  return files;
}));

/**
 * THE BOOT'S TWO STEPS, IN THE ORDER `src/kernel/kernel.mjs` DOES THEM: read the manifest ONCE,
 * then mount with that verdict. The read is the CALLER's, so a probe that let `mountProvider` fetch
 * its own would be testing a path the product no longer has.
 */
const bootMount = async (fetchImpl, { id = "local", entries } = {}) => {
  const build = await readBuildManifest({ id, fetchImpl });
  const mounted = await mountProvider({ id, entries, fetchImpl, build });
  return { ...mounted, build };
};

// Every mount GUARDED: a control that makes one throw must redden its declared clauses, not kill
// the run before the later ones are reached.
const clean = serving(manifestFor());
let okBuild = null;
let okBuildWhy = "<no throw>";
try { okBuild = await bootMount(clean); }
catch (e) { okBuildWhy = `${e.code}:${e.message}`; }
checkThat("a mount whose bytes match the manifest verifies",
  okBuild !== null && okBuild.report.build === BUILD.VERIFIED,
  okBuild ? okBuild.report : okBuildWhy);
check("and counts every row verified", okBuild ? okBuild.report.verified : -1, USR_ENTRIES.length);
check("and names the build it verified against", okBuild ? okBuild.report.buildId : null, BUILD_ID);
check("and the manifest is read once, not once per object", clean.manifestFetches, 1);

/* ONE READ FOR THE WHOLE BOOT, AND A MOUNT HANDED NOTHING SAYS SO. `kernel.mjs` reads the manifest
 * once and passes the verdict to all three mounts (358), so `mountProvider`'s `build` is a
 * parameter — and a parameter that could be forgotten silently would be a gate that turns itself
 * off. The default is a VERDICT, `manifest-not-read`, and it is not `no-manifest`: one is a caller
 * that did not ask and the other a claim about the origin, and a reader acts differently on each. */
// The ORIGIN HAS a manifest here, and the mount is still unverified — because nobody read it. A
// stub with none would conflate this world with `ABSENT`.
const unaskedServing = serving(manifestFor());
let unasked = null;
let unaskedWhy = "<no throw>";
try { unasked = await mountProvider({ id: "local", fetchImpl: unaskedServing }); }
catch (e) { unaskedWhy = `${e.code}:${e.message}`; }
checkThat("a mount handed no manifest still mounts", unasked !== null, unaskedWhy);
check("and says nobody read one", unasked ? unasked.report.build : null, BUILD.UNASKED);
check("and verifies nothing", unasked ? unasked.report.verified : -1, 0);
checkThat("and that is not the same verdict as an origin with no manifest",
  BUILD.UNASKED !== BUILD.ABSENT, BUILD);
// THE COUNTER OF THE INSTANCE THAT WAS ACTUALLY USED. A fresh `serving(...)` read here would be an
// assertion over a constant: its counter is 0 in every world, including a mount that fetched twice.
// `--control mount-fetches-its-own` is what found that.
check("and a mount given no manifest fetches none itself", unaskedServing.manifestFetches, 0);

// NO MANIFEST IS THE DEVELOPMENT SERVER, AND IT MUST MOUNT: a gate that refuses a tree without one
// is a gate nobody runs. The report must still not claim a verification it did not do.
const bare = serving(null);
let bareBuild = null;
let bareWhy = "<no throw>";
try { bareBuild = await bootMount(bare); }
catch (e) { bareWhy = `${e.code}:${e.message}`; }
checkThat("a mount with no manifest still mounts", bareBuild !== null, bareWhy);
check("and reports that there was none", bareBuild ? bareBuild.report.build : null, BUILD.ABSENT);
check("and claims nothing verified", bareBuild ? bareBuild.report.verified : -1, 0);
check("and names no build", bareBuild ? bareBuild.report.buildId : "<no mount>", null);

// A document that is not a manifest is the same world. `parseBuildManifest` answers null for it.
let garbled = null;
let garbledWhy = "<no throw>";
try { garbled = await bootMount(serving("<!doctype html>")); }
catch (e) { garbledWhy = `${e.code}:${e.message}`; }
checkThat("a malformed manifest leaves the mount unverified, not refused",
  garbled !== null && garbled.report.build === BUILD.MALFORMED,
  garbled ? garbled.report.build : garbledWhy);

// A ROW WHOSE BYTES DISAGREE WITH THE MANIFEST: the measured deployed defect, as a refusal.
const MIXED_ROW = 9;
let mixedCode = "<no throw>";
let mixedPath = "";
let mixedMsg = "";
try { await bootMount(mixedAt(MIXED_ROW)); }
catch (e) { mixedCode = e.code; mixedPath = e.path; mixedMsg = e.message; }
check("a row that disagrees with the manifest refuses the mount", mixedCode, "ESTALE");
check("and names the path that disagreed", mixedPath, USR_ENTRIES[MIXED_ROW].path);
checkThat("and says it was a mixed build", mixedMsg.includes(BUILD.MISMATCH), mixedMsg);
checkThat("and carries both digests, so a reader can tell which build",
  mixedMsg.includes("cd".repeat(32)) && mixedMsg.includes(trueDigests[MIXED_ROW]), mixedMsg);

/* ONE ROW AGAINST ALL OF THEM: TWO REFUSALS WITH OPPOSITE REMEDIES, and they were byte-identical.
 * One row straddling a deploy converges on a RELOAD. A stale or cached `/build.json` makes EVERY
 * row disagree and a reload fetches the same manifest back, so the remedy is to purge it — and a
 * reader told "reload" there is worse off than one told nothing. The count is the only thing that
 * separates them, and finishing the sweep is what makes the count available. */
let mixedCount = -1;
let mixedChecked = -1;
let mixedFault = noFault();
try { await bootMount(mixedAt(MIXED_ROW)); }
catch (e) { mixedCount = e.mismatched; mixedChecked = e.checked; mixedFault = buildFaultOf(e); }
check("one disagreeing row is counted as one", mixedCount, 1);
check("and the denominator is every row that was checked", mixedChecked, USR_ENTRIES.length);
/* AND THE SAME FACTS AS FIELDS, because the thrown error does not reach the page. `kernel.mjs`
 * builds its mount report in a catch and `www/shell.mjs` reads that report, so a discriminator
 * living only on the error is a discriminator the reader never gets — which is how a stale manifest
 * came to be answered with "reload". `buildFaultOf` is the one shape both sides use. */
check("a mixed build names its verdict as a field, not only in the sentence",
  mixedFault.buildFault, BUILD.MISMATCH);
check("and the field carries both counts",
  [mixedFault.mismatched, mixedFault.checked], [1, USR_ENTRIES.length]);

const staleManifest = serving(JSON.stringify({
  id: BUILD_ID,
  files: Object.fromEntries(USR_ENTRIES.map((e) => [buildKeyFor(e.path), "cd".repeat(32)])),
}));
let staleCode = "<no throw>";
let staleMsg = "";
let staleCount = -1;
let staleFault = noFault();
try { await bootMount(staleManifest); }
catch (e) {
  staleCode = e.code; staleMsg = e.message; staleCount = e.mismatched;
  staleFault = buildFaultOf(e);
}
check("a manifest the whole tree disagrees with still refuses", staleCode, "ESTALE");
check("and every checked row is counted", staleCount, USR_ENTRIES.length);
checkThat("and it is NOT reported as a mixed build", staleMsg.includes(BUILD.ALL_MISMATCH)
  && !staleMsg.includes(BUILD.MISMATCH), staleMsg);
checkThat("and it tells the reader a reload will not help", staleMsg.includes("reload fetches"),
  staleMsg);
checkThat("while one disagreeing row says a reload lands inside one build",
  mixedMsg.includes(BUILD.MISMATCH) && mixedMsg.includes("reload lands"), mixedMsg);
check("a stale manifest names the OTHER verdict as a field",
  staleFault.buildFault, BUILD.ALL_MISMATCH);
check("and the field counts every checked row",
  [staleFault.mismatched, staleFault.checked], [USR_ENTRIES.length, USR_ENTRIES.length]);
// THE PAIR, ASSERTED AS A PAIR. Each verdict alone is a constant; what a reader needs is that the
// two worlds are not the same word, and the non-null test is what keeps "neither reported one"
// from satisfying it.
checkThat("the two refusals are different verdicts without reading either sentence",
  mixedFault.buildFault !== null && staleFault.buildFault !== null
  && mixedFault.buildFault !== staleFault.buildFault,
  `${mixedFault.buildFault} against ${staleFault.buildFault}`);
// ONE DERIVATION, so the field cannot drift from the prose beside it.
checkThat("and each verdict is the word its own sentence used",
  mixedFault.buildFault !== null && staleFault.buildFault !== null
  && mixedMsg.includes(mixedFault.buildFault) && staleMsg.includes(staleFault.buildFault),
  `${mixedFault.buildFault} / ${staleFault.buildFault}`);
/* AND THAT EVERY REFUSED MOUNT ACTUALLY CARRIES IT. A SOURCE SCAN, because `kernel.mjs` is a
 * Worker module that throws `self is not defined` under node — so this is the only reach this probe
 * has into the three catch blocks, and no control here can move it. The DENOMINATOR IS DERIVED:
 * `buildIdOf` marks a provider mount's failure report, so a fourth mount added without the fault
 * reddens this instead of passing. The three is asserted too, since 0 of 0 would satisfy a ratio. */
const KERNEL_SRC = readFileSync(new URL("../../src/kernel/kernel.mjs", import.meta.url), "utf8");
const countIn = (hay, needle) => hay.split(needle).length - 1;
const faultSpreads = countIn(KERNEL_SRC, "...buildFaultOf(error),");
const failureReports = countIn(KERNEL_SRC, "buildId: buildIdOf(");
checkThat("every refused provider mount carries the fault out of its catch",
  failureReports === 3 && faultSpreads === failureReports,
  `${faultSpreads} spread(s) over ${failureReports} mount failure report(s)`);

// A MISMATCH IS NEVER RETRIED. 358 measured that asking twice during a mixed deploy returns the
// same mixed state, and the manifest was fetched once — so an edge that converged on the second ask
// would disagree with it just as much. It is a configuration fact, like PROBE.REDIRECTED (347).
const watched = (inner, row) => {
  const impl = async (url, init) => {
    if (init.headers.Range !== PROBE_RANGE && entryFor(url) === row) impl.asks += 1;
    return inner(url, init);
  };
  impl.asks = 0;
  return impl;
};
const askWatch = watched(mixedAt(MIXED_ROW), MIXED_ROW);
let askWhy = "<no throw>";
try { await bootMount(askWatch); } catch (e) { askWhy = e.code; }
checkThat("and a disagreeing row is asked exactly once, never retried",
  askWhy === "ESTALE" && askWatch.asks === 1, `${askWhy}, asked ${askWatch.asks} time(s)`);

// TWO INSTRUCTIONS TO A READER — reload, or redeploy — so the two refusals must not share a code or
// a word.
//
// THE LACKS ARM CARRIES A VALID MANIFEST, AND THAT IS THE WHOLE POINT OF IT. It used to reuse
// `probeOk404`, which 404s the manifest path too, so the arm ran with the digest check DISABLED and
// compared a verified world against an unverified one. 357's measured world is a mount that HAS a
// manifest and whose provider 404s a row, and the refusal there must still be the read's.
const LACK_ROW = 1;
const lacksRow = async (url, init) => {
  if (init.headers.Range !== PROBE_RANGE && entryFor(url) === LACK_ROW) {
    return { status: 404, headers: { get: () => null },
      arrayBuffer: async () => new ArrayBuffer(0) };
  }
  return serving(manifestFor())(url, init);
};
let lacksCode = "<no throw>";
let lacksMsg = "";
let lacksPath = "";
let lacksFault = noFault();
try { await bootMount(lacksRow); }
catch (e) {
  lacksCode = e.code; lacksMsg = e.message; lacksPath = e.path; lacksFault = buildFaultOf(e);
}
check("a manifest-bearing mount still refuses a row the provider lacks", lacksCode, "EIO");
check("and names that row, not a digest", lacksPath, USR_ENTRIES[LACK_ROW].path);
checkThat("a mixed build is told apart from a row the provider lacks",
  lacksCode === "EIO" && mixedCode === "ESTALE" && !lacksMsg.includes(BUILD.MISMATCH),
  `lacks ${lacksCode} (${lacksMsg}) against mixed ${mixedCode}`);
/* ...AND IN THE FIELDS TOO, JOINTLY WITH THE CODE. A read that stopped the sweep compared no row,
 * so a verdict there would send a reader to reload over a provider that is simply missing a file —
 * and a zero count would read as agreement. The code is asserted in the same clause because a
 * mount that did not refuse at all carries no verdict either, and would satisfy the nulls alone. */
checkThat("a refusal that compared no row carries no verdict and no counts",
  lacksCode === "EIO" && lacksFault.buildFault === null
  && lacksFault.mismatched === null && lacksFault.checked === null,
  `${lacksCode} with ${JSON.stringify(lacksFault)}`);

// A READ THAT STOPPED EXACTLY AT THE CEILING IS A TRUNCATED OBJECT AND NOT A FOREIGN BUILD. A
// reader told the wrong one redeploys over a file that outgrew READ_CEILING.
const CEIL_ROW = 2;
const ceilBase = serving(manifestFor());
const atCeiling = async (url, init) => {
  if (init.headers.Range !== PROBE_RANGE && entryFor(url) === CEIL_ROW) {
    const body = new Uint8Array(READ_CEILING).fill(66);
    return {
      status: 206,
      headers: { get: (h) => (h === "Content-Range"
        ? `bytes 0-${body.length - 1}/${body.length}` : null) },
      arrayBuffer: async () => body.buffer,
    };
  }
  return ceilBase(url, init);
};
let ceilCode = "<no throw>";
let ceilMsg = "";
let ceilFault = noFault();
try { await bootMount(atCeiling); }
catch (e) { ceilCode = e.code; ceilMsg = e.message; ceilFault = buildFaultOf(e); }
check("a read that stopped at the ceiling is EFBIG, not a mixed build", ceilCode, "EFBIG");
checkThat("and says the object may be truncated", ceilMsg.includes(BUILD.TRUNCATED), ceilMsg);
// A truncated object is not a claim about builds, so it joins neither the tally nor the field. The
// code is the discriminator there, which is what `www/shell.mjs` already says.
checkThat("and a truncated object is not given one either",
  ceilCode === "EFBIG" && ceilFault.buildFault === null && ceilFault.mismatched === null,
  `${ceilCode} with ${JSON.stringify(ceilFault)}`);

// A MANIFEST WITH NO ROW FOR AN OBJECT IS UNVERIFIED, NOT REFUSED. Refusing would couple the mount
// to `scripts/publish.py`'s coverage, which the kernel cannot see; the count is what keeps the gap
// from being silent.
const GAP_ROW = 3;
let gapped = null;
let gappedWhy = "<no throw>";
try {
  gapped = await bootMount(serving(manifestFor((files) => {
    delete files[buildKeyFor(USR_ENTRIES[GAP_ROW].path)];
    return files;
  })));
} catch (e) { gappedWhy = `${e.code}:${e.message}`; }
checkThat("a manifest missing a row still mounts", gapped !== null, gappedWhy);
check("and says only part of the mount was verified",
  gapped ? gapped.report.build : null, BUILD.PARTIAL);
check("and the unverified row is the only one not counted",
  gapped ? gapped.report.verified : -1, USR_ENTRIES.length - 1);

// A SLICED 200 MUST NOT BE A FALSE MISMATCH, which is the one way this gate could refuse a correct
// deployment. The deployed origin ignores `Range` (347), so every object arrives whole and
// `readRange` slices it — and the slice IS the object, so the digest is the object's.
const WHOLE_DIGEST = await sha256Hex(new Uint8Array(999));
const slicedManifest = JSON.stringify({
  id: BUILD_ID,
  files: Object.fromEntries(USR_ENTRIES.map((e) => [buildKeyFor(e.path), WHOLE_DIGEST])),
});
const slicedServing = async (url, init) => {
  if (String(url).endsWith(BUILD_MANIFEST)) {
    const bytes = new TextEncoder().encode(slicedManifest);
    return { status: 200, headers: { get: () => null }, arrayBuffer: async () => bytes.buffer };
  }
  return ignoresRange(url, init);
};
let slicedBuild = null;
let slicedWhy = "<no throw>";
try { slicedBuild = await bootMount(slicedServing); }
catch (e) { slicedWhy = `${e.code}:${e.message}`; }
checkThat("an origin that ignores Range still verifies, because the slice IS the object",
  slicedBuild !== null && slicedBuild.report.build === BUILD.VERIFIED,
  slicedBuild ? slicedBuild.report : slicedWhy);
check("and the mount it verified was the sliced one",
  slicedBuild ? slicedBuild.report.probe : null, PROBE.SLICED);

/* THE REAL REPOSITORY BYTES, THROUGH THE REAL READ PATH, for every provider row.
 *
 * Every other clause here digests 500 identical stub bytes. This one digests the files that ship —
 * 46 KB of JavaScript, a PNG, a `.deb`, a prose lesson — so the key lookup is exercised against
 * every path SHAPE in the manifest (`lib/`, `bin/`, `share/archives/`, `lessons/`, `icons/`).
 *
 * IT DOES NOT EXERCISE `READ_CEILING`: the largest real object is 4x inside it, which is what the
 * clause below reports and why the ceiling's own case is CONSTRUCTED rather than waited for.
 *
 * WHAT IT DOES NOT CLOSE, said plainly: both the manifest's keys and the mount's lookup go through
 * `buildKeyFor`, so a change to that function moves both sides and this stays green. The gate for
 * THAT needs `scripts/publish.py`'s own independent `rel` beside it — see the report. */
const REPO = new URL("../../", import.meta.url);
const diskBytes = (rel) => new Uint8Array(readFileSync(new URL(rel, REPO)));
const asRange = (bytes, init) => {
  const m = /bytes=(\d+)-(\d+)/.exec(init.headers.Range);
  const start = Number(m[1]);
  const end = Math.min(bytes.length - 1, Number(m[2]));
  const slice = bytes.slice(start, end + 1);
  return {
    status: 206,
    headers: { get: (h) => (h === "Content-Range"
      ? `bytes ${start}-${end}/${bytes.length}` : null) },
    arrayBuffer: async () => slice.buffer,
  };
};
const realFiles = Object.create(null);
for (const e of USR_ENTRIES) realFiles[buildKeyFor(e.path)] = await sha256Hex(diskBytes(e.path));
const realManifest = JSON.stringify({ id: BUILD_ID, files: realFiles });
const fromDisk = async (url, init) => {
  const rel = buildKeyFor(url);
  if (rel === buildKeyFor(BUILD_MANIFEST)) {
    return asRange(new TextEncoder().encode(realManifest), init);
  }
  try { return asRange(diskBytes(rel), init); } catch {
    return { status: 404, headers: { get: () => null },
      arrayBuffer: async () => new ArrayBuffer(0) };
  }
};
let real = null;
let realWhy = "<no throw>";
try { real = await bootMount(fromDisk); } catch (e) { realWhy = `${e.code}:${e.message}`; }
checkThat("the files that ship verify against a manifest of their own digests",
  real !== null && real.report.build === BUILD.VERIFIED,
  real ? real.report.build : realWhy);
check("and every provider row is counted, not most of them",
  real ? real.report.verified : -1, USR_ENTRIES.length);
// WHAT THE REAL BYTES LEAVE UNTESTED, reported rather than assumed: no real object is near the
// ceiling, so the truncation branch is unreachable from this fixture.
const biggestReal = Math.max(...USR_ENTRIES.map((e) => diskBytes(e.path).length));
checkThat("and no real object comes near the read ceiling, so truncation needs a built one",
  biggestReal * 2 < READ_CEILING, `largest real object: ${biggestReal} B`);

// A REALM WITH NO DIGEST API IS UNVERIFIED AND NOT A REFUSAL, and it must not read as verified.
// The world is reachable rather than hypothetical: it is the one node 18 gives before the install
// above.
const realCrypto = globalThis.crypto;
delete globalThis.crypto;
let blind = null;
let blindWhy = "<no throw>";
try { blind = await bootMount(serving(manifestFor())); }
catch (e) { blindWhy = `${e.code}:${e.message}`; }
globalThis.crypto = realCrypto;
checkThat("a mount that cannot take a digest still mounts", blind !== null, blindWhy);
check("and says so rather than claiming verification",
  blind ? blind.report.build : null, BUILD.NO_DIGEST);
check("and counts nothing verified", blind ? blind.report.verified : -1, 0);

// `fetchBuildManifest`'s own verdicts: an answered status says the origin has no manifest, a dead
// fetch says nothing at all (212), and the two must not read the same.
const noManifest = await fetchBuildManifest("local", { fetchImpl: serving(null) });
check("an origin with no manifest is absent, not unreachable", noManifest.why, BUILD.ABSENT);
checkThat("and carries no manifest", noManifest.manifest === null, noManifest);
check("a dead fetch is unreachable", (await fetchBuildManifest("local", { fetchImpl: dead })).why,
  BUILD.UNREACHABLE);

/* AN ANSWER THAT IS NOT A 404 IS NEITHER OF THOSE TWO, and reporting it as either is a report
 * nobody can act on. `readRange` throws in three shapes and only one is the network: a 503 carries
 * a status, while a redirect, an oversize body and a 200 that did not cover the ask carry NONE —
 * so a test on `typeof status === "number"` called all three a dead network. */
const answered = (res) => async () => ({
  status: 200, headers: { get: () => null }, arrayBuffer: async () => new ArrayBuffer(0), ...res,
});
const EMPTY_200 = answered({});
const REDIRECTED_200 = answered({ redirected: true, url: "https://elsewhere/build.json" });
const STATUS_503 = answered({ status: 503 });
for (const [what, id, impl, want] of [
  ["a 503", "local", STATUS_503, BUILD.UNREADABLE],
  ["a zero-length 200", "local", EMPTY_200, BUILD.UNREADABLE],
  ["a 200 after a redirect", "local", REDIRECTED_200, BUILD.UNREADABLE],
  ["a 200 where Range is not optional", "jsdelivr", EMPTY_200, BUILD.UNREADABLE],
]) {
  const v = await fetchBuildManifest(id, { fetchImpl: impl });
  check(`${what} is unreadable, and neither absent nor unreachable`, v.why, want);
}
check("and a retryable status rides the verdict",
  (await fetchBuildManifest("local", { fetchImpl: STATUS_503 })).status, 503);

/* THE NEVER-THROW CONTRACT IS THE WHOLE INTERFACE, and `urlFor` throws for an unknown id. It used
 * to sit outside the try, so an unknown provider rejected against a docstring promising a verdict —
 * and `readBuildManifest` is an exported entry point with no provider guard, so that throw took a
 * whole boot where the mount it belongs to refuses ENODEV on its own. */
let badIdThrew = "<no throw>";
let badIdWhy = null;
try { badIdWhy = (await fetchBuildManifest("nope", { fetchImpl: good })).why; }
catch (e) { badIdThrew = e.code; }
check("an unknown provider id answers a verdict and does not throw", badIdThrew, "<no throw>");
check("and that verdict is unreadable, not a dead network", badIdWhy, BUILD.UNREADABLE);
let badIdRead = "<no throw>";
try { await readBuildManifest({ id: "nope", fetchImpl: good }); }
catch (e) { badIdRead = e.code; }
check("and the retried read keeps the same contract", badIdRead, "<no throw>");

/* A MANIFEST THAT FILLED THE READ CEILING WAS CUT, NOT MALFORMED. `readRange` clamps rather than
 * refusing, so an oversized manifest arrives mid-JSON — and "this is not a manifest" sends a reader
 * to fix a file that is correct.
 *
 * THE WORST CASE IS BUILT HERE, not observed. The largest object in any manifest today is 227,869 B
 * (`src/bin/files.mjs`, measured below), so nothing in this tree comes within 4x of the ceiling and
 * a clause that only reads today's sizes asserts nothing about the bound. This one pads a REAL
 * manifest past it and serves it through the SAME `asRange` clamp every other read uses, so the cut
 * is the kernel's and not a stub's claim. The whole text is asserted parseable first: without that,
 * the clause passes over a manifest that was malformed anyway. */
const padded = { ...realFiles };
for (let i = 0; JSON.stringify({ id: BUILD_ID, files: padded }).length <= READ_CEILING; i += 1) {
  for (let j = 0; j < 256; j += 1) padded[`src/pad/${i}-${j}.mjs`] = BUILD_ID;
}
const overCeiling = JSON.stringify({ id: BUILD_ID, files: padded });
checkThat("a manifest can be built past the read ceiling", overCeiling.length > READ_CEILING,
  `${overCeiling.length} B against a ${READ_CEILING} B ceiling`);
checkThat("and it is a valid manifest whole, so only the cut can break it",
  parseBuildManifest(overCeiling) !== null, "the padded manifest does not parse");
const cut = await fetchBuildManifest("local", {
  fetchImpl: async (url, init) => asRange(new TextEncoder().encode(overCeiling), init),
});
check("a manifest that filled the read ceiling is truncated, not malformed", cut.why,
  BUILD.TRUNCATED);
checkThat("and says so rather than blaming the publisher", cut.detail.includes("cut rather than"),
  cut.detail);

/* THE MANIFEST IS RETRIED ON THE SAME TABLE EVERY OTHER REQUEST USES. It was the one request in a
 * mount that was not, and the cost is not a slower boot: the manifest IS the gate, so one blip left
 * every object mounted unchecked — in the window 358 is about. */
const manifestBlip = (times) => {
  const impl = async (url, init) => {
    if (String(url).endsWith(BUILD_MANIFEST)) {
      impl.asks += 1;
      if (impl.asks <= times) throw new TypeError("Failed to fetch");
    }
    return serving(manifestFor())(url, init);
  };
  impl.asks = 0;
  return impl;
};
const oneManifestBlip = manifestBlip(1);
let blipped = null;
let blippedWhy = "<no throw>";
try { blipped = await bootMount(oneManifestBlip); }
catch (e) { blippedWhy = `${e.code}:${e.message}`; }
checkThat("a manifest that fails once is retried, so one blip does not disarm the gate",
  blipped !== null && blipped.report.build === BUILD.VERIFIED,
  blipped ? blipped.report.build : blippedWhy);
// THE READ'S RETRIES ARE THE BOOT'S AND NOT A MOUNT'S, which is why they are two numbers: the
// manifest is read once for three mounts, so folding its count into each mount's would report one
// blip three times and make `report.retries` stop naming what that mount did.
check("and the manifest retry is counted on the read", blipped ? blipped.build.retries : -1, 1);
check("and the mount's own retry count stays its own",
  blipped ? blipped.report.retries : -1, 0);
const everyManifestBlip = manifestBlip(99);
let allBlipped = null;
try { allBlipped = await bootMount(everyManifestBlip); }
catch { allBlipped = null; }
check("a manifest that fails every attempt leaves the mount unverified, not refused",
  allBlipped ? allBlipped.report.build : "<refused>", BUILD.UNREACHABLE);
check("and that read reports all three attempts", allBlipped ? allBlipped.build.retries : -1, 2);
check("and the manifest is attempted exactly three times", everyManifestBlip.asks, 3);
// A 404 IS "NOT EVER" AND MUST NOT EARN A SECOND ASK, or a development server pays three round
// trips per mount for a file it will never have.
const absent404 = serving(null);
try { await bootMount(absent404); } catch { /* guarded */ }
check("and an absent manifest is NOT retried", absent404.manifestFetches, 1);
const readManifest = await fetchBuildManifest("local", { fetchImpl: serving(manifestFor()) });
check("a manifest that parses is read, and claims no verification yet", readManifest.why, BUILD.READ);
check("and carries the build id", readManifest.manifest ? readManifest.manifest.id : null, BUILD_ID);
checkThat("every build verdict is its own word",
  new Set(Object.values(BUILD)).size === Object.keys(BUILD).length, BUILD);

// An unknown provider, and an empty manifest.
let t5 = ""; try { await mountProvider({ id: "nope", fetchImpl: good }); } catch (e) { t5 = e.code; }
check("an unknown provider is ENODEV", t5, "ENODEV");
let t6 = ""; try { await mountProvider({ id: "local", entries: [], fetchImpl: good }); } catch (e) { t6 = e.code; }
check("an empty manifest is EINVAL", t6, "EINVAL");

const failed = results.filter((r) => !r.ok);
const control = CONTROLS[wanted];
if (!control) {
  console.log(JSON.stringify({
    ok: failed.length === 0, total: results.length, failed: failed.length, failures: failed,
  }, null, 2));
  process.exit(failed.length ? 1 : 0);
}

// Under a control the declared subset MUST move and everything else MUST hold — both halves,
// because a control that takes the whole file down proves nothing about the clause it is about.
const declared = new Set(control.moves);
const names = new Set(results.map((r) => r.name));
let problems = 0;
for (const name of declared) {
  if (!names.has(name)) {
    console.log(`  [BAD ] ${name} — declared by the control and not a clause in this file`);
    problems += 1;
  }
}
// EVERY MOVED CLAUSE IS PRINTED, declared or not. Maintaining a `moves` list against a scorer that
// only shows its own complaints means guessing at the set it is comparing against.
for (const r of results) {
  if (!r.ok) console.log(`  moved  ${r.name}`);
}
for (const r of results) {
  if (!r.ok === declared.has(r.name)) continue;
  console.log(`  [FAIL] ${r.ok ? "held  " : "moved "} ${r.name}`
    + (r.ok ? " — declared to MOVE and it held" : " — not declared and it moved"));
  problems += 1;
}
console.log(`control ${wanted}: ${control.why}`);
console.log(`  ${failed.length} of ${results.length} clause(s) moved; ${declared.size} declared`);
if (problems) {
  console.log(`${problems} problem(s)`);
  process.exit(1);
}
console.log("ok");
