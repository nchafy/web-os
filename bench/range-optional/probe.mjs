// DOES THE FILESYSTEM MOUNT FROM AN ORIGIN THAT IGNORES `Range`?
//
// IT DID NOT, AND NO REGISTERED CHECK COULD SEE IT. Every check in `scripts/check.py` is served by
// `scripts/serve.py`, which implements 206 — so the whole suite was green while the deployed
// product could not mount a filesystem at all. Measured against https://nickchafy.com/ on
// 2026-12-11, read off `globalThis.INDEX.notes` in a real Chrome:
//
//   /usr not mounted:   ENODEV src/libos/syscall.mjs: provider local failed its capability
//                       probe: range-ignored (status 200)
//   /etc not mounted:   ENODEV src/skel/Desktop/programs.desktop: ... range-ignored (status 200)
//   /bench not mounted: ENODEV bench/m4-fs/program.mjs: ... range-ignored (status 200)
//
// ...and therefore `seed.why` = "there is no base to copy: /usr is not mounted", and the visible
// symptom `Error: /src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms`. All 111 product files
// answered 200 on that origin: nothing was missing, and RFC 9110 §14.2 says a server MAY ignore
// `Range` (<https://www.rfc-editor.org/rfc/rfc9110.html#section-14.2>). The client was wrong.
//
// TWO REAL SERVERS AND NOT A STUB FETCH, and that is the point of this file existing beside
// `bench/m3-provider/probe.mjs`, which already stubs every verdict. The subject here is the SOCKET:
// `scripts/serve.py` is launched twice, once plain and once `--ignore-range`, and every clause below
// is asked of both. A stub cannot be wrong about `Content-Range` in the way an origin can.
//
// IT LAUNCHES `scripts/serve.py` RATHER THAN SERVING THE TREE ITSELF. A second range implementation
// in this file would be a second definition of the behaviour the suite's own server has, and the two
// would drift — `bench/m26-desktop/probe.py`'s `serve_repo` docstring is this project's record of
// what that costs: its override map answered 200 to a ranged GET, `/usr` refused to mount, and the
// symptom named nothing about ranges. So `--ignore-range` is a mode of the one server, and running
// this probe is also the gate on that switch.
//
// NODE AND NOT A BROWSER, because none of this needs one: `mountProvider` takes its `fetchImpl`, and
// `fetch` plus `node:http` are enough to put a real origin behind it. `bench/range-optional/drive.py`
// is the half that needs Chrome — the product at the bare URL, served `--ignore-range`.
//
// Usage:
//   node bench/range-optional/probe.mjs
//   node bench/range-optional/probe.mjs --control strict-local   # the field removed
//   node bench/range-optional/probe.mjs --control whole-body     # the slice not taken
//   node bench/range-optional/probe.mjs --prove-failure          # every control, scored

import { spawn } from "node:child_process";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");

/* ---- the two worlds this probe can be run in ------------------------------------------------ */

/**
 * Each control is a SOURCE PATCH applied to a copy of `src/kernel/providers.mjs`, with the exact
 * line it needs and the subset of clause tags it must move.
 *
 * A PATCH AND NOT A FLAG, because neither world may be reachable from the shipped module: a
 * `rangeOptional` that could be switched off at run time would be a second code path in the kernel
 * for a world nothing wants. The anchors are whole lines with their indentation, so a patch cannot
 * land inside a comment that quotes the same expression, and a missing anchor is STALE AS A RIG
 * rather than a control that silently applied nothing.
 */
const CONTROLS = {
  "strict-local": {
    why: "the `local` row's `rangeOptional` declaration removed: the tree before this change",
    find: "    rangeOptional: true,\n",
    replace: "",
    // EVERY CLAUSE ABOUT THE SLICED ORIGIN, which is what removing the declaration costs. The two
    // evidence clauses are in the list for a reason worth stating: with no declaration the
    // directory and the oversized object are refused as `range-ignored` instead of as what they
    // are, so the REASON a reader is given changes even though the refusal does not.
    moves: [
      "ignoredProbeIsSliced", "onlyLocalDeclares", "usrMounts", "etcMounts", "benchMounts",
      "reportSaysSliced", "sameTotal", "bytesAgree", "windowSliced", "offsetPastEndRefused",
      "mountCostIsTheProbeAlone", "partialWindowClampsTheSameWay", "aDirectoryIsNotAFile",
      "anObjectPastTheCeilingIsRefused",
    ],
  },
  "whole-body": {
    why: "the declaration kept and the SLICE not taken: a read returns the whole object",
    find: "    return offset === 0 && end === body.length ? body : body.slice(offset, end);\n",
    replace: "    return body;\n",
    // EXACTLY ONE, AND THE NARROWNESS IS THE FINDING. `mountProvider` is `readRange`'s only caller
    // and it asks for offset 0 and a 1 MiB length, which covers every object in every manifest — so
    // a read that ignores its own window returns the right bytes on the whole mount path and every
    // other clause here stays green. Nothing in the product could see this.
    moves: ["windowSliced", "partialWindowClampsTheSameWay"],
  },
  /* THE DECLARATION GIVEN TO A REMOTE CDN, which is the world the brief forbids and which NO OTHER
   * CONTROL REACHES. An adversarial review found the three `remote*` clauses and `onlyLocalDeclares`
   * moved by neither control above, so they were four assertions over a constant: adding
   * `rangeOptional` to `jsdelivr` would have left this probe green on the one criterion it exists to
   * hold. The anchor is the `jsdelivr` template line, unique in the file. */
  "remote-declares": {
    why: "`rangeOptional` added to the `jsdelivr` row, so a remote CDN's 200 becomes acceptable",
    find: '    template: "https://cdn.jsdelivr.net/{path}",\n',
    replace: '    template: "https://cdn.jsdelivr.net/{path}",\n    rangeOptional: true,\n',
    // `unpkgStillNamed` is NOT here and cannot be: it reads a committed string, so no patch short
    // of editing that string moves it. It is declared held, and said so here rather than left to
    // be inferred from its absence.
    moves: ["onlyLocalDeclares", "remoteProbeStillRefuses", "remoteReadStillRefuses",
      "remoteMountStillRefuses"],
  },
};

/* ---- loading the kernel's modules, patched or not ------------------------------------------- */

const RELATIVE = /from "(\.[^"]+)"/g;

/**
 * `{ providers, providerfs, cleanup }`, with `patch` applied to `providers.mjs` if given.
 *
 * `providerfs.mjs` is copied too and its `./providers.mjs` specifier left alone, because a patched
 * providers module that `mountProvider` did not import would be a control that moved nothing. Every
 * OTHER relative specifier is rewritten to an absolute `file:` URL, so `src/fs/` and `src/abi.mjs`
 * are the real ones and the copy is two files rather than a copy of the tree.
 */
function load(patch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webos-range-"));
  const absolutise = (text, keep) => text.replace(RELATIVE, (whole, spec) => {
    if (keep.includes(spec)) return whole;
    return `from "${pathToFileURL(path.resolve(REPO, "src", "kernel", spec)).href}"`;
  });
  let providers = fs.readFileSync(path.join(REPO, "src/kernel/providers.mjs"), "utf8");
  if (patch) {
    const count = providers.split(patch.find).length - 1;
    if (count !== 1) {
      throw new Error(
        `STALE AS A RIG: src/kernel/providers.mjs contains ${count} copies of\n  ${
          JSON.stringify(patch.find)}\nso the control cannot be built. Fix the anchor rather than `
        + "dropping the clause.");
    }
    providers = providers.replace(patch.find, patch.replace);
  }
  const providerfs = fs.readFileSync(path.join(REPO, "src/kernel/providerfs.mjs"), "utf8");
  fs.writeFileSync(path.join(dir, "providers.mjs"), absolutise(providers, []));
  fs.writeFileSync(path.join(dir, "providerfs.mjs"),
    absolutise(providerfs, ["./providers.mjs"]));
  return {
    dir,
    load: async () => ({
      providers: await import(pathToFileURL(path.join(dir, "providers.mjs")).href),
      providerfs: await import(pathToFileURL(path.join(dir, "providerfs.mjs")).href),
    }),
  };
}

/* ---- the two origins ------------------------------------------------------------------------ */

function freePort() {
  const sock = net.createServer();
  sock.listen(0, "127.0.0.1");
  // Synchronous enough for a port reservation: the listen is queued and `address()` is read after
  // the handle exists. A port that has gone away by the time python binds it shows up as a failed
  // readiness poll below, which names the origin.
  return new Promise((done) => {
    sock.on("listening", () => {
      const { port } = sock.address();
      sock.close(() => done(port));
    });
  });
}

/**
 * `scripts/serve.py` on a port of its own, waited for rather than slept on.
 *
 * ITS STDERR IS KEPT AND REPORTED, because the alternative was measured to be useless: with the
 * pipe discarded, a server that died of a traceback, a bad flag or a busy port produced exactly
 * one line — "never answered" — which names a symptom and no cause.
 *
 * AND THE CHILD'S OWN LIVENESS IS PART OF READINESS. A free port is reserved by binding and
 * closing, so something else could hold it by the time python starts; a readiness fetch answered
 * by a STRANGER would make every clause below a measurement of another tree. If the fetch answers
 * while the child has exited, that is the stranger, and it is a throw.
 */
async function origin(extra) {
  const port = await freePort();
  const child = spawn("python3", [path.join(REPO, "scripts/serve.py"), "--port", String(port),
    ...extra], { stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const base = `http://127.0.0.1:${port}`;
  const died = () => `exit ${child.exitCode}, signal ${child.signalCode}`;
  const deadline = Date.now() + 15000;
  for (;;) {
    let answered = false;
    try {
      const res = await fetch(`${base}/src/abi.mjs`);
      if (res.ok) { await res.arrayBuffer(); answered = true; }
    } catch { /* not listening yet */ }
    if (answered) {
      if (child.exitCode !== null) {
        throw new Error(`${base} answered but scripts/serve.py ${extra.join(" ")} is gone `
          + `(${died()}), so something else holds the port and nothing below would be about this `
          + `tree. Its stderr: ${stderr.trim() || "(silent)"}`);
      }
      break;
    }
    if (Date.now() > deadline || child.exitCode !== null) {
      child.kill("SIGKILL");
      throw new Error(`scripts/serve.py ${extra.join(" ")} never answered on ${base} `
        + `(${died()}). Its stderr: ${stderr.trim() || "(silent)"}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, child, port };
}

/** A `fetchImpl` for the provider interface, counting what crossed the wire. The provider's
 *  template is relative (`/{path}`), which is the document's origin in a browser and has to be
 *  supplied here — so this is also the only place the test chooses a host. */
function counted(base) {
  const stats = { requests: 0, bytes: 0 };
  const impl = async (url, init) => {
    stats.requests += 1;
    const res = await fetch(base + url, init);
    const buf = await res.arrayBuffer();
    stats.bytes += buf.byteLength;
    return {
      status: res.status,
      headers: res.headers,
      // FORWARDED, NOT DROPPED. `redirected` is the only evidence a plain 200 carries that it is
      // the object asked for, and a wrapper that swallowed it would make the clause asserting the
      // refusal unmeasurable while leaving it green.
      redirected: res.redirected,
      url: res.url,
      arrayBuffer: async () => buf,
    };
  };
  impl.stats = stats;
  return impl;
}

/* ---- clauses -------------------------------------------------------------------------------- */

const results = [];
const clause = (tag, text, ok, detail) =>
  results.push({ tag, text, ok: !!ok, detail: ok ? undefined : detail });
const digest = (bytes) => {
  // FNV-1a over the bytes: enough to say two reads of one object agree, and no dependency.
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i];
    h = (h * 0x01000193) >>> 0;
  }
  return `${bytes.length}:${h.toString(16)}`;
};
const thrown = async (fn) => {
  try { await fn(); return { code: "<no throw>", message: "" }; }
  catch (e) { return { code: e.code || e.name, message: String(e.message || e) }; }
};

async function run(patch) {
  const copy = load(patch);
  const { providers, providerfs } = await copy.load();
  const { PROBE, PROVIDERS, REJECTED_PROVIDERS, REMOTE_PROVIDERS, probeProvider, readRange }
    = providers;
  const { mountProvider, USR_ENTRIES, ETC_ENTRIES, BENCH_ENTRIES } = providerfs;

  // BOTH SERVERS ARE OWNED BY THE SAME `finally` BEFORE EITHER IS STARTED. Started outside it, a
  // second launch that threw would leave the first `python3` bound to its port after this process
  // exits — and CLAUDE.md records an orphaned harness as a measured cause of later BROKEN runs.
  const live = [];
  const started = async (extra) => {
    const got = await origin(extra);
    live.push(got.child);
    return got;
  };
  try {
    const ranged = await started([]);
    const ignoring = await started(["--ignore-range"]);
    // THE WORLD ITSELF, FIRST. A probe that cannot show its two origins differ is a probe whose
    // every later clause is about one origin served twice.
    const head = async (base) => {
      const res = await fetch(`${base}/src/libos/syscall.mjs`, { headers: { Range: "bytes=0-15" } });
      await res.arrayBuffer();
      return { status: res.status, cr: res.headers.get("Content-Range"),
        ar: res.headers.get("Accept-Ranges"), len: res.headers.get("Content-Length") };
    };
    const rangedHead = await head(ranged.base);
    const ignoredHead = await head(ignoring.base);
    // SIZES OFF DISK AND NOT WRITTEN DOWN: a literal here is a clause that goes red the next time
    // anyone edits `syscall.mjs`, which is a check failing for a reason that is not its subject.
    const sizeOf = (rel) => fs.statSync(path.join(REPO, rel)).size;
    const syscallSize = sizeOf("src/libos/syscall.mjs");
    clause("theRigServesRanges", "the plain origin answers a ranged GET with 206 + Content-Range",
      rangedHead.status === 206 && rangedHead.cr === `bytes 0-15/${syscallSize}`
      && rangedHead.len === "16", rangedHead);
    clause("theRigIgnoresRanges",
      "and --ignore-range answers 200, whole object, no Content-Range, no Accept-Ranges",
      ignoredHead.status === 200 && ignoredHead.cr === null && ignoredHead.ar === null
      && ignoredHead.len === String(syscallSize), ignoredHead);

    // ---- the capability probe, over both origins ------------------------------------------
    const rf = counted(ranged.base);
    const gf = counted(ignoring.base);
    const first = USR_ENTRIES[0].path;
    const rangedProbe = await probeProvider("local", first, { want: 64, fetchImpl: rf });
    const ignoredProbe = await probeProvider("local", first, { want: 64, fetchImpl: gf });
    clause("rangedProbeIsOk", "a 206 origin passes the probe as `ok` and says it did not slice",
      rangedProbe.ok === true && rangedProbe.why === PROBE.OK && rangedProbe.sliced === false
      && rangedProbe.bytes === 64, rangedProbe);
    // THE LITERAL AND NOT `PROBE.SLICED`, DELIBERATELY. The verdict reaches a reader as a WORD in
    // the kernel's boot report (`fsState().usr.probe`), so the clause pins the word; compared
    // against the module's own constant it would hold for any spelling, including `ok`.
    clause("ignoredProbeIsSliced",
      "an origin that ignores Range passes it as `range-ignored-sliced`, which is not `ok`",
      ignoredProbe.ok === true && ignoredProbe.why === "range-ignored-sliced"
      && ignoredProbe.sliced === true
      // BOTH NUMBERS, because the difference between them is the whole cost of the relaxation.
      && ignoredProbe.bytes === 64 && ignoredProbe.objectBytes === syscallSize, ignoredProbe);
    clause("onlyLocalDeclares", "and only the page's own origin is allowed to be that origin",
      Object.values(PROVIDERS).filter((r) => r.rangeOptional === true).map((r) => r.id)
        .join(",") === "local"
      && REMOTE_PROVIDERS.every((id) => PROVIDERS[id].rangeOptional !== true),
      Object.values(PROVIDERS).map((r) => [r.id, r.rangeOptional === true]));
    // THE PROBE'S OWN COST, which is the only extra traffic this relaxation buys. IT HOLDS IN BOTH
    // CONTROL WORLDS and is declared as held by both: the bytes are the ORIGIN'S behaviour, not the
    // client's, so neither patch can move it. It is here to state the cost with a producer, which
    // is what the provider row's comment cites.
    clause("probeCostIsTheWholeObject",
      "the probe pays the whole first object where a 206 origin charges it 64 B",
      rf.stats.bytes === 64 && gf.stats.bytes === syscallSize,
      { ranged: rf.stats, ignoring: gf.stats, want: syscallSize });

    // ---- the three mounts, over both origins ----------------------------------------------
    const mounts = {};
    for (const [name, entries] of [["usr", USR_ENTRIES], ["etc", ETC_ENTRIES],
      ["bench", BENCH_ENTRIES]]) {
      for (const [world, base] of [["ranged", ranged.base], ["ignoring", ignoring.base]]) {
        const impl = counted(base);
        const got = await thrown(async () => {
          mounts[`${name}.${world}`] = {
            ...(await mountProvider({ id: "local", entries, fetchImpl: impl })), stats: impl.stats,
          };
        });
        if (got.code !== "<no throw>") mounts[`${name}.${world}`] = { error: got };
      }
    }
    for (const [name, entries] of [["usr", USR_ENTRIES], ["etc", ETC_ENTRIES],
      ["bench", BENCH_ENTRIES]]) {
      const got = mounts[`${name}.ignoring`];
      clause(`${name}Mounts`,
        `/${name} mounts from an origin that ignores Range, all ${entries.length} entries`,
        !got.error && got.report && got.report.entries === entries.length && got.report.bytes > 0,
        got.error || got.report);
    }
    const usrRanged = mounts["usr.ranged"];
    const usrIgnoring = mounts["usr.ignoring"];
    clause("reportSaysSliced",
      "and the mount report says WHICH world it is in, so a reader can see the cost",
      usrRanged.report && usrRanged.report.probe === PROBE.OK
      && usrIgnoring.report && usrIgnoring.report.probe === "range-ignored-sliced",
      { ranged: usrRanged.report, ignoring: usrIgnoring.report });
    clause("sameTotal", "the two mounts read the same number of bytes into the filesystem",
      usrRanged.report && usrIgnoring.report
      && usrRanged.report.bytes === usrIgnoring.report.bytes,
      { ranged: usrRanged.report && usrRanged.report.bytes,
        ignoring: usrIgnoring.report && usrIgnoring.report.bytes });
    // THE CLAUSE THAT WOULD CATCH A WRONG SLICE: every object, byte for byte, against the origin
    // that served it as a range. A count agreeing says nothing about which bytes arrived.
    let differ = [];
    if (usrRanged.fs && usrIgnoring.fs) {
      for (const entry of USR_ENTRIES) {
        const a = digest(usrRanged.fs.bytesAt(`/${entry.name}`));
        const b = digest(usrIgnoring.fs.bytesAt(`/${entry.name}`));
        if (a !== b) differ.push({ name: entry.name, ranged: a, ignoring: b });
      }
    } else {
      differ = [{ name: "<nothing mounted>" }];
    }
    clause("bytesAgree",
      `every one of /usr's ${USR_ENTRIES.length} objects is byte-identical to the ranged read`,
      differ.length === 0, differ.slice(0, 4));
    /* AND THE WIRE COST OF A WHOLE BOOT, WHICH IS THE PROBE AND NOTHING ELSE — the number the
     * provider row's comment states, asserted rather than printed.
     *
     * `mountProvider` reads every object with `offset 0, length READ_CEILING` (1 MiB) and the
     * largest object in any manifest is smaller than that, so a 206 already carries the whole
     * object and the sliced read transfers exactly the same bytes. The ONLY delta per mount is its
     * capability probe, which asks for 64 B and is sent `entries[0]` whole. A clause comparing the
     * two totals for equality is wrong and went red on its first run: that is this reading. */
    const deltas = [];
    for (const [name, entries] of [["usr", USR_ENTRIES], ["etc", ETC_ENTRIES],
      ["bench", BENCH_ENTRIES]]) {
      const a = mounts[`${name}.ranged`];
      const b = mounts[`${name}.ignoring`];
      deltas.push({
        name,
        got: a.stats && b.stats ? b.stats.bytes - a.stats.bytes : null,
        want: sizeOf(entries[0].path) - 64,
        requests: a.stats && b.stats ? [a.stats.requests, b.stats.requests] : null,
      });
    }
    clause("mountCostIsTheProbeAlone",
      "the only byte a Range-ignoring origin costs a mount is its probe's object, in all three",
      deltas.every((d) => d.got === d.want && d.requests && d.requests[0] === d.requests[1]),
      deltas);

    // ---- the window a nonzero offset asks for ---------------------------------------------
    // NOTHING IN THE PRODUCT ISSUES ONE. `mountProvider` always asks for offset 0 and a 1 MiB
    // length, so this is the only clause here that can see a slice taken wrongly — which is what
    // `--control whole-body` demonstrates by moving this and nothing else.
    const window = { offset: 1000, length: 64 };
    const fromRanged = await readRange("local", first, window.offset, window.length,
      { fetchImpl: counted(ranged.base) });
    const fromIgnoring = await thrown(async () => {
      const got = await readRange("local", first, window.offset, window.length,
        { fetchImpl: counted(ignoring.base) });
      clause("windowSliced",
        "a read at offset 1000 for 64 B is the same 64 B from both origins",
        got.length === window.length && digest(got) === digest(fromRanged),
        { want: digest(fromRanged), got: digest(got) });
    });
    if (fromIgnoring.code !== "<no throw>") {
      clause("windowSliced", "a read at offset 1000 for 64 B is the same 64 B from both origins",
        false, fromIgnoring);
    }
    // A WINDOW THE OBJECT CANNOT COVER IS AN ERROR, in both worlds, by errno NAME and by reason.
    const pastRanged = await thrown(() => readRange("local", "src/skel/Desktop/programs.desktop",
      4096, 64, { fetchImpl: counted(ranged.base) }));
    const pastIgnoring = await thrown(() => readRange("local", "src/skel/Desktop/programs.desktop",
      4096, 64, { fetchImpl: counted(ignoring.base) }));
    clause("offsetPastEndRefused",
      "an offset past the object is EIO on both origins, and the sliced one says why",
      pastRanged.code === "EIO" && pastIgnoring.code === "EIO"
      && pastIgnoring.message.includes("past the end"),
      { ranged: pastRanged, ignoring: pastIgnoring });
    /* A PARTIAL WINDOW IS CLAMPED IN BOTH WORLDS AND IS NOT REFUSED, asserted because the
     * function's docstring claimed the opposite until an adversarial review measured it. The
     * short read nothing detects is `docs/designs/REVIEW-CODE-2026-11.md` R2 and is older than the
     * 200 branch; what matters here is that the two worlds AGREE. */
    const edge = "src/skel/Desktop/programs.desktop";
    const edgeSize = sizeOf(edge);
    // EVERY READ ON THE SLICED ORIGIN GOES THROUGH `thrown`, because `--control strict-local`
    // makes all of them refuse — an unguarded one takes the process down and scores nothing,
    // which this clause did on its first run under that control.
    const partial = {};
    for (const [world, base] of [["ranged", ranged.base], ["ignoring", ignoring.base]]) {
      const got = await thrown(async () => {
        partial[world] = digest(await readRange("local", edge, edgeSize - 8, 64,
          { fetchImpl: counted(base) }));
      });
      if (got.code !== "<no throw>") partial[world] = `threw ${got.code}`;
    }
    clause("partialWindowClampsTheSameWay",
      "a window running off the end is clamped to the same 8 bytes by both origins",
      // `8:` IS THE DIGEST'S LENGTH PREFIX, so the clause reads the count and the bytes in one
      // comparison: 64 B were asked for 8 B from the end, and both origins answered the same 8.
      partial.ranged.startsWith("8:") && partial.ranged === partial.ignoring, partial);

    /* THE EVIDENCE A PLAIN 200 DOES NOT CARRY, and the two refusals that recover what can be
     * recovered. Both are reachable ONLY on the sliced path — a 206 carries a `Content-Range`, so
     * it cannot be handed a different object or more bytes than it asked for.
     *
     * THE DIRECTORY CASE IS MEASURED AGAINST THE REAL SERVER AND IS NOT A STUB, because the route
     * is the server's: `_send_range` passes a directory through to the whole-file path and
     * `SimpleHTTPRequestHandler` 301s it to its trailing-slash spelling. Before the refusal
     * existed this answered ok with 1,254 B of `<!doctype html>`, on the RANGE-HONOURING origin
     * too, and a 0o555 manifest row would have made it spawnable. */
    const dirProbe = await probeProvider("local", "src/kernel", { want: 64,
      fetchImpl: counted(ignoring.base) });
    const dirRead = await thrown(() => readRange("local", "src/kernel", 0, 1024,
      { fetchImpl: counted(ignoring.base) }));
    clause("aDirectoryIsNotAFile",
      "a manifest row naming a directory is refused rather than mounted as an HTML listing",
      dirProbe.ok === false && dirProbe.why === "redirected"
      && dirRead.code === "EIO" && dirRead.message.includes("redirected"),
      { probe: dirProbe, read: dirRead });
    const huge = async () => ({
      status: 200, headers: { get: () => null }, redirected: false,
      arrayBuffer: async () => new Uint8Array(PROVIDERS.local.maxObject + 1).buffer,
    });
    const hugeProbe = await probeProvider("local", "x", { want: 64, fetchImpl: huge });
    const hugeRead = await thrown(() => readRange("local", "x", 0, 64, { fetchImpl: huge }));
    clause("anObjectPastTheCeilingIsRefused",
      "a whole object past the provider's maxObject is refused rather than buffered and sliced",
      hugeProbe.ok === false && hugeProbe.why === "object-past-maximum"
      && hugeRead.code === "EFBIG", { probe: hugeProbe, read: hugeRead });

    // ---- and the refusal that must NOT have moved -----------------------------------------
    const stub200 = async () => ({
      status: 200, headers: { get: () => null },
      arrayBuffer: async () => new Uint8Array(999).buffer,
    });
    const remoteProbe = await probeProvider("jsdelivr", "npm/x", { want: 64, fetchImpl: stub200 });
    const remoteRead = await thrown(() =>
      readRange("jsdelivr", "npm/x", 0, 64, { fetchImpl: stub200 }));
    const remoteMount = await thrown(() => mountProvider({ id: "jsdelivr", fetchImpl: stub200 }));
    clause("remoteProbeStillRefuses", "a REMOTE provider's 200 is still `range-ignored`",
      remoteProbe.ok === false && remoteProbe.why === PROBE.NO_RANGE, remoteProbe);
    clause("remoteReadStillRefuses",
      "and a remote read is still EIO rather than trimmed to look correct",
      remoteRead.code === "EIO" && remoteRead.message.includes("ignored Range"), remoteRead);
    clause("remoteMountStillRefuses", "and a remote mount is still refused ENODEV range-ignored",
      remoteMount.code === "ENODEV" && remoteMount.message.includes("range-ignored"), remoteMount);
    clause("unpkgStillNamed", "and unpkg is still rejected, with the measurement that rejected it",
      REJECTED_PROVIDERS.unpkg
      === "ignores Range: returned 999 B for a 100 B request, measured 2026-11-12",
      REJECTED_PROVIDERS.unpkg);

    return {
      probe: { ranged: rf.stats, ignoring: gf.stats },
      deltas,
      mounts: Object.fromEntries(Object.entries(mounts)
        .map(([k, v]) => [k, v.stats || { error: true }])),
    };
  } finally {
    for (const child of live) child.kill("SIGKILL");
    fs.rmSync(copy.dir, { recursive: true, force: true });
  }
}

/* ---- driving --------------------------------------------------------------------------------- */

const argv = process.argv.slice(2);
const proving = argv.includes("--prove-failure");
const which = argv.includes("--control") ? argv[argv.indexOf("--control") + 1] : "";
if (which && !CONTROLS[which]) {
  console.error(`no control named ${JSON.stringify(which)}. Known: ${Object.keys(CONTROLS)
    .join(", ")}`);
  process.exit(2);
}

async function once(control) {
  results.length = 0;
  const cost = await run(control ? CONTROLS[control] : null);
  const red = results.filter((r) => !r.ok);
  return { cost, red: red.map((r) => r.tag), rows: results.slice() };
}

if (proving) {
  // EVERY CONTROL, ONE AT A TIME, each scored against its own declared subset. Served together,
  // one world would write over another's absence.
  let bad = 0;
  for (const name of Object.keys(CONTROLS)) {
    const { red } = await once(name);
    const want = [...CONTROLS[name].moves].sort().join(",");
    const got = [...red].sort().join(",");
    const good = want === got;
    if (!good) bad += 1;
    console.log(`--control ${name}: ${good ? "moved exactly its declared set" : "DID NOT"}`);
    console.log(`  why     : ${CONTROLS[name].why}`);
    console.log(`  declared: ${want}`);
    console.log(`  moved   : ${got || "nothing"}`);
  }
  console.log(bad ? "VERDICT: a control proved nothing" : "VERDICT: the proof SUCCEEDED");
  process.exit(bad ? 4 : 0);
} else if (which) {
  const { red, rows } = await once(which);
  for (const row of rows) console.log(`  ${row.ok ? "ok  " : "RED "} ${row.tag}: ${row.text}`);
  const want = [...CONTROLS[which].moves].sort().join(",");
  const got = [...red].sort().join(",");
  console.log(`\ncontrol : ${which} — ${CONTROLS[which].why}`);
  console.log(`declared: ${want}`);
  console.log(`moved   : ${got || "nothing"}`);
  const good = want === got;
  console.log(`VERDICT : ${good ? "the proof SUCCEEDED" : "the control proved nothing"}`);
  process.exit(good ? 0 : 4);
} else {
  const { cost, rows } = await once("");
  for (const row of rows) {
    console.log(`  ${row.ok ? "ok  " : "RED "} ${row.tag}: ${row.text}`);
    if (!row.ok) console.log(`       ${JSON.stringify(row.detail)}`);
  }
  const red = rows.filter((r) => !r.ok);
  console.log("\nmeasured at the wire, no cache (bytes / requests):");
  for (const [name, stats] of Object.entries(cost.mounts)) {
    console.log(`  mount ${name.padEnd(16)} ${String(stats.bytes).padStart(9)} B  `
      + `${stats.requests} request(s)`);
  }
  let total = 0;
  for (const d of cost.deltas) {
    console.log(`  delta ${name(d)}`);
    total += d.got || 0;
  }
  console.log(`  a whole boot's three mounts cost ${total} B more over an origin that ignores `
    + "Range, all of it the probes'");
  console.log(`\n${rows.length - red.length} of ${rows.length}`);
  console.log(`VERDICT: ${red.length ? "BAD" : "ok"}`);
  process.exit(red.length ? 1 : 0);
}

function name(d) {
  return `/${d.name}`.padEnd(16) + ` +${d.got} B (its probe's object less the 64 B asked for: `
    + `${d.want})`;
}
