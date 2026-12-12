// The provider table under Node, with a stub fetch. No network.
//
// THE SUBJECT IS THE SSRF REFUSAL. `urlFor` is the only place a request URL is built, so every way
// a path could escape the committed template's origin is tested here by asserting the refusal
// CODE, not just that something threw.
import {
  PROVIDERS, REMOTE_PROVIDERS, REJECTED_PROVIDERS, urlFor, probeProvider, readRange, PROBE,
} from "../../src/kernel/providers.mjs";
import { mountProvider, USR_ENTRIES } from "../../src/kernel/providerfs.mjs";
import { DIR, FILE } from "../../src/fs/vfs.mjs";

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
  checkThat(`and that refusal is reported, not mounted`, got404 === null, "it mounted anyway");
}

// An unknown provider, and an empty manifest.
let t5 = ""; try { await mountProvider({ id: "nope", fetchImpl: good }); } catch (e) { t5 = e.code; }
check("an unknown provider is ENODEV", t5, "ENODEV");
let t6 = ""; try { await mountProvider({ id: "local", entries: [], fetchImpl: good }); } catch (e) { t6 = e.code; }
check("an empty manifest is EINVAL", t6, "EINVAL");

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({
  ok: failed.length === 0, total: results.length, failed: failed.length, failures: failed,
}, null, 2));
process.exit(failed.length ? 1 : 0);
