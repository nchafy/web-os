/**
 * A 206 that contradicts its own `Content-Range`, against the real provider code.
 *
 *     node bench/range-optional/mangled-206.mjs
 *     node bench/range-optional/mangled-206.mjs --control no-declaration
 *     node bench/range-optional/mangled-206.mjs --control no-recovery
 *
 * It exists because A READER'S deployed site refused to boot in normal chrome and worked in
 * INCOGNITO, with the mount naming the capability probe:
 *
 *     MOUNT: /usr not mounted - ENODEV ... provider local failed its capability probe:
 *     wrong-byte-count (asked for 64 B, got 0 B)
 *
 * `wrong-byte-count` is reachable only on the 206 path, and the deployed origin sends no 206 AT
 * ALL - measured, it ignores `Range` and answers 200 with the whole object (constraint 347). So
 * the 206 was synthesised between the origin and this code: a browser HTTP cache answering a range
 * out of a stored whole object, or an extension rewriting responses. Extensions are off in
 * incognito by default, which is the reader's split.
 *
 * What is fake here and what is NOT. The ORIGIN is a real `node:http` server reached by real
 * `fetch`, so the status line, the `Content-Range` header and the empty body are a real response
 * travelling over a real socket; `src/kernel/providers.mjs` is imported unmodified. What is
 * substituted is only the ADDRESS: `fetchImpl` rewrites the URL `urlFor` built onto this server,
 * because `local` means the page's own origin and there is no page here. The mechanism that
 * mangles the response in a reader's browser is NOT reproduced and cannot be from node - what is
 * reproduced is the response it produces, which is what this code has to survive.
 *
 * Two controls, because two separate claims are being made:
 *   --control no-declaration  the recovery must be reachable ONLY from a row that declared
 *                             `rangeOptional`. A provider that promised real ranges and broke them
 *                             must still refuse, or this fix would launder every broken CDN.
 *   --control no-recovery     the code as it shipped, with the recovery removed, which must refuse
 *                             the mount exactly as the reader saw. Without it every clause here
 *                             would pass over the unfixed tree too.
 */
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");

const argv = process.argv.slice(2);
const control = argv.includes("--control") ? argv[argv.indexOf("--control") + 1] : "";
const CONTROLS = {
  "no-declaration": "the recovery is reachable only from a row that DECLARED rangeOptional",
  "no-recovery": "the code as it shipped: a mangled 206 refuses the mount",
};
if (control && !CONTROLS[control]) {
  console.log(`no such control: ${control}\n  ${Object.keys(CONTROLS).join("\n  ")}`);
  process.exit(2);
}

/** The object the server holds. Big enough that a 64 B probe window is a strict subset. */
const OBJECT = new Uint8Array(4096);
for (let i = 0; i < OBJECT.length; i += 1) OBJECT[i] = (i * 7) & 0xff;

/**
 * The origin A READER'S browser presented, as a real server.
 *
 * A ranged request is answered `206` with a correct-looking `Content-Range` and a body of
 * `bodyBytes` bytes - 0 by default, which is what the reader's log reported. A request with no
 * `Range` gets the whole object and a 200, which is what the real deployed origin does for
 * everything and what the recovery falls back to.
 */
function serveMangled({ bodyBytes = 0, noContentRange = false } = {}) {
  const server = http.createServer((req, res) => {
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d+)-(\d+)/.exec(range);
      const first = m ? Number(m[1]) : 0;
      const last = m ? Number(m[2]) : 63;
      /* `noContentRange` IS A second shape of the same fault, and it is the one the first fix
       * missed: `servedLengthOf` answers `null` for a header that is absent or unparseable, and a
       * test written as `served !== null && ...` skipped itself exactly there. `probeProvider`
       * refuses this response outright, so the READ was the more permissive of the two over the
       * same bytes — on objects 2..62, which no probe ever sees. */
      res.writeHead(206, {
        ...(noContentRange ? {} : {
          "Content-Range": `bytes ${first}-${last}/${OBJECT.length}`,
        }),
        "Content-Type": "text/javascript",
      });
      res.end(bodyBytes > 0 ? Buffer.from(OBJECT.subarray(first, first + bodyBytes)) : undefined);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/javascript" });
    res.end(Buffer.from(OBJECT));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

/* ---- the module under test, optionally with the recovery removed --------------------------- */

async function loadProviders() {
  const target = path.join(REPO, "src", "kernel", "providers.mjs");
  if (control !== "no-recovery") return import(target);
  /* The code as it shipped. Patched by TEXT, from a needle that must still be present: a control
   * that silently patched nothing would score the FIXED tree as the broken one and report this
   * whole file as verifying something it did not. */
  const fs = await import("node:fs");
  /* Two needles, one per recovery site, each asserted present exactly once. The probe's recovery
   * is reached by a positive test and the read's by falling past a negative one, so one string
   * cannot address both — and a single needle that matched only the probe would leave the READ
   * path fixed while this control claimed to be scoring the code as it shipped. */
  const needles = [
    // The probe: enter the recovery only for a declaring row. Removed by never entering it.
    /* The probe's recovery now wraps its own `fetchWhole`, so the needle is the `if` alone and
     * the `try` below it is untouched. It was the two lines together until that fix (391). */
    ['    if (provider.rangeOptional === true) {\n      /* Wrapped, for the reason the first',
      '    if (false) {\n      /* Wrapped, for the reason the first'],
    // The read: refuse a non-declaring row, then recover. Removed by refusing unconditionally.
    ['    if (provider.rangeOptional !== true) {\n      throw new FsError("EIO", path,\n'
      + '        `${complaint}. This provider does not declare that its Range may be ignored, '
      + 'so no `',
      '    if (true) {\n      throw new FsError("EIO", path,\n'
      + '        `${complaint}. This provider does not declare that its Range may be ignored, '
      + 'so no `'],
  ];
  let broken = fs.readFileSync(target, "utf8");
  for (const [needle, replacement] of needles) {
    const hits = broken.split(needle).length - 1;
    if (hits !== 1) {
      console.log(`Stale as a rig: --control no-recovery needs each of its two needles exactly `
        + `once in src/kernel/providers.mjs and found ${hits} of\n  ${needle.slice(0, 120)}`);
      process.exit(2);
    }
    broken = broken.split(needle).join(replacement);
  }
  const tmp = path.join(REPO, "build", "mangled-206-control.mjs");
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  // The module imports siblings by relative path, so the copy has to sit beside nothing it needs —
  // `build/` is one level down from `src/kernel/`, so the relative specifiers are rewritten.
  fs.writeFileSync(tmp, broken.replace(/from "\.\.\//g, `from "${REPO}/src/`)
    .replace(/from "\.\//g, `from "${REPO}/src/kernel/`));
  return import(tmp);
}

/* ---- clauses ------------------------------------------------------------------------------- */

const rows = [];
const clause = (tag, text, ok, detail) =>
  rows.push({ tag, text, ok: !!ok, detail: ok ? undefined : detail });

const { server, port } = await serveMangled();
const base = `http://127.0.0.1:${port}`;
const calls = [];
/** Real `fetch`, with only the ADDRESS substituted. See the header. */
const toServer = (url, init) => {
  calls.push(init && init.headers && init.headers.Range ? "ranged" : "whole");
  const rel = String(url).replace(/^https?:\/\/[^/]+/, "");
  return fetch(base + rel, init);
};

try {
  const mod = await loadProviders();
  const { probeProvider, readRange, PROBE, PROVIDERS } = mod;

  /* A real row that promised real ranges, and not `local` with its flag flipped: `PROVIDERS` is
   * frozen (measured — the assignment raised `TypeError: Cannot assign to read only property`),
   * and reaching past that freeze would be testing a provider table that cannot exist. `jsdelivr`
   * declares no `rangeOptional`, which is the whole of the world this control needs. */
  const row = control === "no-declaration" ? "jsdelivr" : "local";
  const declared = PROVIDERS[row].rangeOptional === true;
  if (declared === (control === "no-declaration")) {
    console.log(`Stale as a rig: row ${row} declares rangeOptional=${PROVIDERS[row].rangeOptional},`
      + " which is not the world this control needs");
    process.exit(2);
  }

  calls.length = 0;
  const probed = await probeProvider(row, "src/abi.mjs", { fetchImpl: toServer });

  clause("theProbeSawTheContradiction",
    "a 206 whose body is shorter than its own Content-Range is not taken at face value",
    probed.why !== PROBE.OK,
    { why: probed.why, detail: probed.detail });

  /* The recovery's own fetch can fail, and the probe must still answer with a verdict.
   *
   * This is a defect that shipped, found by a critic on the combined diff and confirmed here. The
   * recovery's `fetchWhole` was not wrapped, while the ranged call above it is, so a transport
   * failure during the recovery rejected out of `probeProvider` with a bare `TypeError`. The
   * consequence was not a worse message but a different code path: `mountProvider` calls the probe
   * OUTSIDE a `try`, so the rejection skipped `probeWorthRetrying`'s loop -- which exists for
   * exactly this failure -- and skipped the refusal that names the provider and the path, leaving
   * `/usr` refused on the first ask with `EIO: "Failed to fetch"` and nothing saying about what.
   *
   * A local `fetchImpl` and not the shared origin above: the fault being measured is the ABSENCE
   * of a response, which a working server cannot produce. `fetchWhole` sends no `Range`, so the
   * two requests are told apart by that and the double is faithful to the real sequence. */
  {
    const sawRange = [];
    const refusing = async (_url, init) => {
      const ranged = Boolean(init && init.headers && init.headers.Range);
      sawRange.push(ranged ? "ranged" : "whole");
      if (ranged) {
        return new Response(new Uint8Array(0), {
          status: 206, headers: { "Content-Range": "bytes 0-63/4096" },
        });
      }
      throw new TypeError("Failed to fetch");
    };
    let got = null, threw = null;
    try {
      got = await probeProvider("local", "src/abi.mjs", { want: 64, fetchImpl: refusing });
    } catch (e) {
      threw = String((e && e.message) || e);
    }
    clause("theProbeAnswersWhenTheRecoveryCannotBeMade",
      "a transport failure during the recovery is a verdict, not a rejection out of the probe",
      threw === null && got && got.ok === false && got.why === PROBE.UNREACHABLE,
      { threw, why: got && got.why, requests: sawRange.join(",") });
    clause("andTheVerdictNamesBothHalves",
      "and it names the transport failure and the header that sent it down the recovery",
      Boolean(got && String(got.detail).includes("Failed to fetch")
        && String(got.detail).includes("bytes 0-63/4096")),
      { detail: got && got.detail });
  }

  if (declared) {
    clause("theProbeRecovered",
      "the page's own origin recovers by refetching the whole object and slicing",
      probed.ok === true && probed.why === PROBE.MANGLED,
      { ok: probed.ok, why: probed.why, detail: probed.detail });
    clause("theRecoveryBypassedTheCache",
      "the retry is a cache-bypassing whole-object request, since a cache is a candidate cause",
      calls.join(",") === "ranged,whole",
      { calls: calls.join(",") });
    clause("theProbeSaidWhichWorldItIsIn",
      "the verdict is MANGLED and never SLICED: a reader's browser rewrote a response, which is "
      + "not the origin ignoring Range",
      probed.why === PROBE.MANGLED && probed.sliced === true,
      { why: probed.why, sliced: probed.sliced });
    clause("theProbeNamedBothCandidates",
      "the detail names the HTTP cache AND an extension, because the two cannot be told apart "
      + "from here",
      /cache/i.test(probed.detail || "") && /extension/i.test(probed.detail || ""),
      { detail: probed.detail });
  } else {
    clause("anUndeclaredProviderStillRefuses",
      "a provider that promised real ranges and broke them is still refused",
      probed.ok === false && probed.why === PROBE.SHORT,
      { ok: probed.ok, why: probed.why, detail: probed.detail });
  }

  /* The read is A separate subject from the probe, and this is the half that was silently wrong:
   * the 206 path in `readRange` had NO length test, so a 0 B body became 0 B of file contents with
   * nothing raised. A mount reads about 62 objects and probes one, so a passing probe said nothing
   * about any of them. */
  calls.length = 0;
  let readBytes = null;
  let readError = null;
  try {
    readBytes = await readRange(row, "src/abi.mjs", 0, 64, { fetchImpl: toServer });
  } catch (error) {
    readError = error;
  }

  if (declared) {
    clause("theReadReturnedTheRealBytes",
      "a read over a mangled 206 returns the object's actual bytes, not a truncated body",
      readBytes && readBytes.length === 64,
      { got: readBytes ? readBytes.length : null, error: readError && readError.message });
    clause("andTheyAreTheRightBytes",
      "the sliced window is the object's own content at that offset",
      readBytes && readBytes[0] === OBJECT[0] && readBytes[63] === OBJECT[63],
      { first: readBytes && readBytes[0], last: readBytes && readBytes[63],
        want: [OBJECT[0], OBJECT[63]] });
  } else {
    clause("anUndeclaredReadThrows",
      "the same read against a provider that did not declare it raises EIO rather than "
      + "returning short bytes",
      readError && readError.code === "EIO",
      { code: readError && readError.code, got: readBytes && readBytes.length });
  }

  /* And the healthy case MUST still be healthy, in the same run. Without this the clauses above
   * are satisfied by code that refetches the whole object every time, which would turn every read
   * on this origin into a whole-object transfer and cost what constraint 347 measured. */
  calls.length = 0;
  const honest = await serveMangled({ bodyBytes: 64 });
  const honestFetch = (url, init) => {
    calls.push(init && init.headers && init.headers.Range ? "ranged" : "whole");
    const rel = String(url).replace(/^https?:\/\/[^/]+/, "");
    return fetch(`http://127.0.0.1:${honest.port}` + rel, init);
  };
  const good = await probeProvider(row, "src/abi.mjs", { fetchImpl: honestFetch });
  honest.server.close();
  clause("anHonest206IsStillOk",
    "a 206 that carries the body it promised is PROBE.OK and costs exactly one request",
    good.ok === true && good.why === PROBE.OK && calls.join(",") === "ranged",
    { why: good.why, calls: calls.join(",") });

  /* A 206 that cannot say what it served. The header is absent rather than wrong, which is the
   * same unattributable body reached through the one branch the first fix skipped. */
  const headerless = await serveMangled({ noContentRange: true });
  const headerlessFetch = (url, init) => {
    const rel = String(url).replace(/^https?:\/\/[^/]+/, "");
    return fetch(`http://127.0.0.1:${headerless.port}` + rel, init);
  };
  let blindBytes = null;
  let blindError = null;
  try {
    blindBytes = await readRange(row, "src/abi.mjs", 0, 64, { fetchImpl: headerlessFetch });
  } catch (error) {
    blindError = error;
  }
  if (declared) {
    clause("aHeaderless206IsNotTakenAtFaceValue",
      "a 206 with NO Content-Range is recovered like one that contradicts itself, and never "
      + "returned as the object's bytes",
      blindBytes && blindBytes.length === 64 && blindBytes[0] === OBJECT[0]
        && blindBytes[63] === OBJECT[63],
      { got: blindBytes ? blindBytes.length : null, error: blindError && blindError.message });
  } else {
    clause("anUndeclaredHeaderless206Throws",
      "the same headerless 206 against a provider that did not declare it raises EIO",
      blindError && blindError.code === "EIO",
      { code: blindError && blindError.code, got: blindBytes && blindBytes.length });
    clause("andTheRefusalSaysNoRefetchWasTried",
      "...and says no whole-object read was attempted, rather than claiming one failed",
      blindError && /no\s+whole-object read was attempted/.test(blindError.message),
      { message: blindError && blindError.message });
  }

  /* And the recovery is countable. A read that quietly refetches the whole object pays two full
   * transfers and `mountProvider` reads `probe.why` and nothing else, so without a hook a mount
   * whose `entries[0]` was served honestly reports `probe: "ok"` while all 62 others are
   * recovering. Asserted in BOTH directions: an honest 206 must not fire it. */
  let counted = 0;
  const onMangled = () => { counted += 1; };
  let countedError = null;
  try {
    await readRange(row, "src/abi.mjs", 0, 64, { fetchImpl: headerlessFetch, onMangled });
  } catch (error) {
    countedError = error;
  }
  let honestCount = 0;
  try {
    await readRange(row, "src/abi.mjs", 0, 64,
      { fetchImpl: honestFetch, onMangled: () => { honestCount += 1; } });
  } catch { /* an honest read must not throw; the clause below reads the count either way */ }
  headerless.server.close();
  clause("aRecoveredReadIsCounted",
    "a recovery is reported through `onMangled` exactly once, and an honest 206 does not fire it",
    counted === (declared ? 1 : 0) && honestCount === 0,
    { counted, honestCount, declared, error: countedError && countedError.code });
} finally {
  server.close();
}

const red = rows.filter((r) => !r.ok);
console.log(`\nmangled 206 over the real src/kernel/providers.mjs`
  + `${control ? ` — control: ${control} (${CONTROLS[control]})` : ""}`);
for (const row of rows) {
  console.log(`  ${row.ok ? "ok  " : "RED "} ${row.tag}: ${row.text}`);
  if (!row.ok) console.log(`       ${JSON.stringify(row.detail)}`);
}
console.log(`\n${rows.length - red.length} of ${rows.length}`);
if (control) {
  // A control MUST move A named subset, and for `no-recovery` the named subset is the recovery's
  // own clauses. Reporting "something failed" would be satisfied by a rig that broke itself.
  const moved = red.map((r) => r.tag);
  console.log(`  clauses this control moved: ${JSON.stringify(moved)}`);
  const wanted = control === "no-recovery"
    ? moved.includes("theProbeRecovered") && moved.includes("theReadReturnedTheRealBytes")
    : red.length === 0;
  console.log(`  ${wanted ? "ok" : "FAIL"}  the control moved what it names`);
  process.exit(wanted ? 0 : 3);
}
console.log(`VERDICT: ${red.length ? "BAD" : "ok"}`);
process.exit(red.length ? 1 : 0);
