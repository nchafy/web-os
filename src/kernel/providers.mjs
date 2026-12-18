// Storage providers: a block-read device behind a table that is DATA, not code.
//
// THE SECURITY PROPERTY, this being the one file in the kernel that reaches the network: A PROCESS
// CANNOT SUPPLY A URL, and there is no path by which a process-supplied string becomes a request
// origin. There is no SYS_mount; the table is built at boot. `urlFor` takes a provider ID that
// selects a committed template whose origin is a literal here, and a path that can only fill the
// `{path}` slot. Otherwise every process would hold an SSRF primitive, issuing requests from the
// browser's network position. M6 deletes `fetch` from the process realm to close the direct route
// (constraint 41); this file refuses to be the indirect one. Outbound only — nothing here listens.

import { FsError } from "../fs/vfs.mjs";
import {
  BUILD_MANIFEST, EDIT_PREFIX, HOST_PREFIX, NAME_MAX, parseBuildManifest, statusMeansNoManifest,
} from "../abi.mjs";

/**
 * The committed provider table: id, URL template, range strategy, maximum object size, auth mode
 * (docs/LEARNING-MODE.md §5). A new provider is a row here and nothing else.
 *
 * MEASURED 2026-11-12 (docs/LEARNING-MODE.md §5): `cdn.jsdelivr.net` and `raw.githubusercontent.com`
 * serve genuine ranged block reads with `Content-Range` and CORS. A host that fails that test
 * belongs in REJECTED_PROVIDERS below.
 *
 * `auth: "none"` is the only mode implemented, and the probe refuses any other value rather than
 * ignoring the field.
 *
 * `rangeOptional` IS DECLARED PER ROW AND IS NOT A FALLBACK. RFC 9110 §14.2 lets a server ignore
 * `Range` outright (<https://www.rfc-editor.org/rfc/rfc9110.html#section-14.2>), so "every 200 is a
 * broken provider" is false of a spec-compliant static host and true of a CDN that was asked for
 * 64 B and sent 999. Only `local` declares it; see that row.
 */
export const PROVIDERS = Object.freeze({
  jsdelivr: Object.freeze({
    id: "jsdelivr",
    template: "https://cdn.jsdelivr.net/{path}",
    range: "bytes",
    maxObject: 32 * 1024 * 1024,
    auth: "none",
  }),
  ghraw: Object.freeze({
    id: "ghraw",
    template: "https://raw.githubusercontent.com/{path}",
    range: "bytes",
    maxObject: 32 * 1024 * 1024,
    auth: "none",
  }),
  /**
   * The page's own origin, and the only provider a hermetic check can use. Relative, so it
   * inherits the document's origin and cannot name another host.
   *
   * THE ONE ROW THAT DECLARES `rangeOptional`, AND IT IS WHAT MAKES THE DEPLOYED PRODUCT BOOT.
   * `scripts/serve.py` answers a ranged GET with 206 + `Content-Range`; the Cloudflare Worker that
   * serves the deployed origin does not. Measured 2026-12-11,
   * `curl -sSI -H 'Range: bytes=0-15' https://nickchafy.com/src/libos/syscall.mjs`: `HTTP/2 200`,
   * `content-length: 46729` — the whole object — with NO `Content-Range` and NO `Accept-Ranges`.
   * All 111 product files answered 200 there, so nothing was missing: `/usr`, `/etc` and `/bench`
   * were each refused ENODEV `range-ignored`, `seed.why` read "there is no base to copy: /usr is
   * not mounted", and the desktop died with
   * `Error: /src/bin/term.mjs opened 0 of 1 window(s) within 10000 ms`.
   *
   * IT IS THIS ROW'S AND NOT THE INTERFACE'S. A remote CDN that ignores `Range` is still a
   * provider to reject — see `REJECTED_PROVIDERS.unpkg` — because a 32 MiB object arriving where
   * 64 B was asked for is a cost no caller can bound. The page's own origin is the one provider
   * whose bytes the document already paid for.
   *
   * WHAT THE RELAXATION COSTS, MEASURED AT THE SOCKET by `bench/range-optional/probe.mjs`
   * (node 18.20.2, two servers over this repo, one honouring `Range` and one ignoring it, no
   * cache):
   *   - NOTHING ON THE MOUNT PATH. `mountProvider` is `readRange`'s only caller and it asks for
   *     `offset 0, length READ_CEILING` = 1 MiB; the largest object in any manifest is
   *     `src/bin/files.mjs` at 227,869 B, so a 206 already carries the whole object and the sliced
   *     read transfers the same bytes. 1,203,930 B of manifest either way (that figure and the
   *     227,869 are a `stat` sum over the three manifests' rows, re-measured 2026-12-12; the one
   *     they replaced had drifted 1.9x and someone could have sized a buffer from it).
   *   - 59,986 B ONCE PER BOOT ON THE PROBE, across the three mounts: the probe asks for 64 B and
   *     is sent the whole first object of each manifest (46,427 + 79 + 13,672 B). That is +5.0% of
   *     a boot's provider traffic, paid before the HTTP cache has anything to reuse.
   * A nonzero-offset block read WOULD pay the whole object per read, and nothing in this tree issues
   * one; `bench/range-optional/probe.mjs`'s window clause is the only exercise of that path, which
   * is why it has a control of its own.
   *
   * AND WHAT IT COSTS IN EVIDENCE, WHICH IS THE PART THAT IS NOT A BYTE COUNT. A 206 carries a
   * `Content-Range`, which says the response IS the object asked for and how big that object is; a
   * plain 200 says nothing of the kind. `probeProvider` and `readRange` assert the three things
   * that are left — not redirected, inside `maxObject`, covers the window — and ONE CASE REMAINS
   * UNDETECTABLE: a host that answers 200 with a fallback document for an unmatched path. Measured
   * by an adversarial review of this change: against a stub answering 200 with a 236-byte HTML
   * body for every path, `/usr` mounted all 56 entries, 13,216 B, verdict `range-ignored-sliced`,
   * every object's bytes being the fallback document. Before this change the same host was refused
   * ENODEV. So the capability probe USED TO BE the second line of defence against
   * `not_found_handling = "single-page-application"` and no longer is, and
   * `wrangler.toml`'s comment plus `bench/m30-endpoint/probe.py`'s twelve "is not published"
   * clauses are now the only one. That is a cost of this row, recorded where a reader meets it.
   */
  local: Object.freeze({
    id: "local",
    template: "/{path}",
    range: "bytes",
    rangeOptional: true,
    /* 16 MiB so `READ_CEILING` can be 8 and still be STRICTLY under it. This row's cap and the read
     * ceiling bound different things — the request a provider will be asked for, and the bytes a
     * mount will keep from one object — and equal numbers make the two refusals indistinguishable
     * to a reader who hits either. This row is also the one the deployed origin uses, and it
     * ignores `Range`, so the whole object arrives and `sliceWhole` checks it against this. */
    maxObject: 16 * 1024 * 1024,
    auth: "none",
  }),
});

/** Providers that reach the public internet. A probe of one of these is allowed to be
 *  unmeasurable when the network is unreachable; a probe of `local` is not. */
export const REMOTE_PROVIDERS = Object.freeze(["jsdelivr", "ghraw"]);

/** Named so nobody re-adds it: it answered a 100-byte ranged request with 999 bytes. */
export const REJECTED_PROVIDERS = Object.freeze({
  unpkg: "ignores Range: returned 999 B for a 100 B request, measured 2026-11-12",
});

/** Every way a path could stop being a path, as a closed list rather than by escaping: escaping
 *  answers "can I make this safe", this answers "is this a filesystem path". */
function checkPath(path) {
  if (typeof path !== "string" || path.length === 0) return "empty";
  if (path.includes("\0")) return "NUL";
  // A scheme or an authority would replace the template's origin outright.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)) return "scheme";
  if (path.startsWith("//")) return "authority";
  if (path.includes("\\")) return "backslash";
  // Refused, not decoded: `%2e%2e%2f` is `../` to a server and is not to the dot check below.
  if (path.includes("%")) return "percent";
  if (path.includes("?") || path.includes("#")) return "query";
  for (const part of path.split("/")) {
    if (part === "" ) continue;
    if (part === "." || part === "..") return "dotdot";
    if (part.length > NAME_MAX) return "component too long";
  }
  return "";
}

/** THE ONLY PLACE A REQUEST URL IS CONSTRUCTED. `id` is a key of PROVIDERS — not a URL, not a
 *  template, not a host; `path` is relative to the provider's root. */
export function urlFor(id, path) {
  const provider = Object.prototype.hasOwnProperty.call(PROVIDERS, id) ? PROVIDERS[id] : null;
  if (!provider) {
    throw new FsError("ENODEV", "", `no provider ${JSON.stringify(id)}`);
  }
  const bad = checkPath(path);
  if (bad) {
    throw new FsError("EINVAL", path, `a provider path cannot contain ${bad}`);
  }
  const clean = path.replace(/^\/+/, "");
  if (clean === "") throw new FsError("EINVAL", path, "a provider path cannot be empty");
  return provider.template.replace("{path}", clean);
}

/** A refusal names WHICH capability was missing; "the provider failed" names none. */
export const PROBE = Object.freeze({
  OK: "ok",
  /** A 200 from a provider that DECLARED `rangeOptional`, whose whole object covered the probe's
   *  window. The provider is usable and every read from it will be sliced from a whole object, so
   *  it is a separate verdict from `OK` rather than `OK` with the fact dropped: `readRange` pays a
   *  different price here and a caller that cannot see which world it is in cannot say so. */
  SLICED: "range-ignored-sliced",
  /** A 200 that arrived after a REDIRECT, which is refused on the sliced path and nowhere else.
   *
   *  THE 206 PATH HAS EVIDENCE THE RESPONSE IS THE OBJECT AND THE 200 PATH HAS NONE: a
   *  `Content-Range` names the object's size and the interval served, and a plain 200 names
   *  nothing. The one piece of evidence left is that the URL was not changed under us, and it
   *  catches the measured instance: `scripts/serve.py`'s `_send_range` passes a DIRECTORY through
   *  to the whole-file path, `SimpleHTTPRequestHandler` 301s a directory to its trailing-slash
   *  spelling, `fetch` follows it, and a manifest row that named a directory by typo would
   *  otherwise mount an HTML listing AS THAT FILE'S BYTES — spawnable, at the default 0o555.
   *  Measured: `probeProvider("local", "src/kernel")` answered ok with 1,254 B of
   *  `<!doctype html>` before this refusal existed. */
  REDIRECTED: "redirected",
  /** A whole object past the provider's `maxObject`. Only reachable on the sliced path: a ranged
   *  request's SIZE is the caller's, so the 206 path cannot be handed more than it asked for,
   *  while an origin that ignores `Range` sends whatever the object is. The transfer has already
   *  happened by the time this fires — see `readRange` — so what it bounds is what is ACCEPTED. */
  OVERSIZE: "object-past-maximum",
  STATUS: "bad-status",
  NO_RANGE: "range-ignored",
  NO_CONTENT_RANGE: "no-content-range",
  SHORT: "wrong-byte-count",
  /** A 206 whose body was the wrong length, recovered by refetching the whole object and slicing.
   *
   *  Reported by A reader against the deployed origin: `wrong-byte-count (asked for 64 B, got
   *  0 B)`, in normal Chrome, while incognito worked. The deployed origin never sends 206 at all —
   *  measured, it ignores `Range` and answers 200 (347) — so the 206 was synthesised between the
   *  origin and this code: a browser HTTP cache answering a range out of a stored whole object, or
   *  an extension rewriting the response. Extensions are off in incognito by default, which is the
   *  reader's split.
   *
   *  It is A separate verdict from `SLICED` FOR `SLICED`'S own reason: the caller is paying the
   *  whole-object price AND has been handed a response that contradicted itself, which is a fact
   *  about that reader's browser rather than about the origin, and a caller that cannot tell the
   *  two apart cannot report either. Only a `rangeOptional` provider can reach it — for every
   *  other row a mangled 206 is still `SHORT` and still refuses. */
  MANGLED: "range-mangled-sliced",
  /** A 200 from a `rangeOptional` provider carrying FEWER bytes than the probe asked for. Distinct
   *  from `SHORT`, which is a 206 that contradicted its own `Content-Range`: this one is a provider
   *  behaving correctly over an object smaller than the probe's window, and the fix is the
   *  manifest's, not the host's. `mountProvider` probes `entries[0]`, so it is that row's size. */
  SHORT_OBJECT: "object-shorter-than-probe",
  CORS: "cors-blocked",
  UNREACHABLE: "unreachable",
  AUTH: "unsupported-auth",
});

/**
 * How many bytes A 206 says it served, from its own `Content-Range`, or `null` when it does not
 * say or does not parse.
 *
 * The comparison is against the header and NOT against the length that was asked for, and the
 * difference is a real case rather than pedantry: a read of `bytes=0-63` against a 20 B object is
 * answered `bytes 0-19/20` with 20 B, which is CORRECT and shorter than the request. Comparing
 * with the request would refuse that object; comparing with the header catches a body that
 * contradicts its own response and nothing else.
 *
 * `null` Is NOT A PASS. A 206 that cannot say what it served is as unattributable as one that
 * contradicts itself, so `readRange` treats the two the same way. `probeProvider` already refused
 * a missing header (`PROBE.NO_CONTENT_RANGE`); a read that fell through where the probe refused
 * would be the more permissive of the two over the same bytes.
 */
function servedLengthOf(contentRange) {
  const m = /^\s*bytes\s+(\d+)\s*-\s*(\d+)\s*\//i.exec(String(contentRange || ""));
  if (!m) return null;
  const first = Number(m[1]);
  const last = Number(m[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last < first) return null;
  return last - first + 1;
}

/**
 * How long the whole object is, from the field after the slash, or `null` when the origin wrote
 * `*` or the header does not parse.
 *
 * `servedLengthOf` reads the interval and this reads the total, and the two answer different
 * questions: one is whether a body matched its own header, the other is whether the read reached
 * the END of the object. A mount asks for `READ_CEILING` bytes and keeps whatever came back as the
 * file's contents, so WITHOUT this field a 7 MB object read under a 1 MiB ceiling becomes a 1 MiB
 * file with every response correct and nothing raised: the 206 served exactly what it promised, and
 * what it promised was a prefix.
 *
 * Measured: `src/share/doom/doom1.wad` is 7,345,679 B and mounted as exactly 1,048,576 B, with
 * `/usr` reporting `ok: true` and 120 entries. The digest test in `src/kernel/providerfs.mjs` that
 * names `BUILD.TRUNCATED` covers only a tree that HAS a build manifest, and the repository has
 * none (`BUILD.ABSENT`), so locally there was no second reader of the length at all.
 */
function totalLengthOf(contentRange) {
  const m = /^\s*bytes\s+\d+\s*-\s*\d+\s*\/\s*(\d+)\s*$/i.exec(String(contentRange || ""));
  if (!m) return null;
  const total = Number(m[1]);
  return Number.isSafeInteger(total) ? total : null;
}


/**
 * The WHOLE object, with the browser's cache bypassed and no `Range` at all.
 *
 * `cache: "reload"` Is the point and NOT A PRECAUTION. The recoveries below are reached when
 * something between the origin and this code answered a ranged request with a body that
 * contradicted its own `Content-Range`, and a browser's HTTP cache is one of the two candidates —
 * so a retry served from that same cache would reproduce the fault and report it as the origin's.
 * Sending no `Range` is the other half: a request that does not ask for a range cannot be answered
 * with a mangled one.
 */
async function fetchWhole(url, fetchImpl) {
  const res = await fetchImpl(url, { cache: "reload" });
  const bytes = res.status === 200 ? new Uint8Array(await res.arrayBuffer()) : null;
  return { res, bytes };
}


/**
 * A whole object, checked and sliced to the window asked for. The three tests the probe makes,
 * applied where the bytes actually arrive: a mount reads about 62 objects and probes one.
 *
 * One definition because there are two ways to get here and they must refuse identically — a 200
 * that ignored `Range`, and a whole-object refetch after a 206 that contradicted itself. Written
 * twice, the second copy reported `EIO` for an oversized object where the first reported `EFBIG`,
 * and claimed the refetch had failed where the real fault was an offset past the end. `how` is the
 * only thing that differs, and it names the provenance in the message.
 */
function sliceWhole({ id, provider, path, res, body, offset, length, how, wantWhole }) {
  if (res.redirected === true) {
    throw new FsError("EIO", path,
      `provider ${id} redirected to ${res.url || "somewhere unreported"}, so its 200 is not `
      + "evidence of the object asked for");
  }
  if (body.length > provider.maxObject) {
    throw new FsError("EFBIG", path,
      `provider ${id} sent ${body.length} B ${how}, past its ${provider.maxObject} B maximum`);
  }
  if (offset >= body.length) {
    throw new FsError("EIO", path,
      `provider ${id} sent a ${body.length} B whole object ${how}, so offset ${offset} is past `
      + "the end");
  }
  const end = Math.min(body.length, offset + length);
  /* The same truncation the 206 path has, and on the path the deployed origin takes: Cloudflare
   * ignores `Range`, so every object on `nickchafy.com` arrives here, and an object larger than the
   * ask was being trimmed to the ask and kept as the file.
   *
   * Only when the caller said it wanted the whole object, and that condition is the whole
   * correctness of this guard. `sliceWhole` cannot infer intent: a 64 B window of a 4096 B object
   * is a correct read for `probeProvider` and a truncated file for a mount, and the bytes are
   * identical either way. Written without `wantWhole` it refused every partial read in the tree --
   * `bench/range-optional/mangled-206.mjs` went red on its own recovery, which asks for 64 B of
   * 4096 and slices, and that is the clause that caught it. */
  if (wantWhole && end < body.length) {
    throw new FsError("EFBIG", path,
      `provider ${id} sent a ${body.length} B whole object ${how} and the ${length} B ask stops `
      + `at ${end}, so ${body.length - end} B of it would be dropped`);
  }
  // The whole object IS the answer when the window covers it, and `subarray` would otherwise
  // retain the whole ArrayBuffer behind a small window.
  return offset === 0 && end === body.length ? body : body.slice(offset, end);
}


/**
 * THE CAPABILITY PROBE (MILESTONES.md M3, proof 2). A ranged GET must come back 206, with a
 * `Content-Range` header, carrying EXACTLY `want` bytes. Each is a separate assertion with its own
 * refusal because they fail independently. A VERDICT, NEVER A FALLBACK.
 *
 * THE ONE RELAXATION IS DECLARED BY THE ROW AND IS STILL A VERDICT. A provider carrying
 * `rangeOptional` may answer 200, and the probe then asserts what is left to assert — the status is
 * 200 and not 404, and the body covers the window that was asked for — and reports `PROBE.SLICED`
 * with `sliced: true`, never `PROBE.OK`. A caller that cannot tell "ranges work" from "ranges were
 * ignored and every read will be a whole object" cannot report the cost it is paying. For every
 * other provider a 200 is `PROBE.NO_RANGE` and the mount is refused, exactly as before.
 */
export async function probeProvider(id, path, { want = 64, fetchImpl = fetch } = {}) {
  const provider = PROVIDERS[id];
  if (!provider) return { ok: false, why: PROBE.STATUS, detail: `no provider ${id}` };
  if (provider.auth !== "none") {
    return { ok: false, why: PROBE.AUTH, detail: `auth ${provider.auth} is not implemented` };
  }
  const url = urlFor(id, path);
  const last = want - 1;
  let res;
  try {
    res = await fetchImpl(url, { headers: { Range: `bytes=0-${last}` } });
  } catch (e) {
    // A CORS rejection and a dead host are both a TypeError and CANNOT be told apart from script,
    // so this is unreachable-with-the-message rather than a guess at "CORS".
    return { ok: false, why: PROBE.UNREACHABLE, detail: String((e && e.message) || e), url };
  }
  if (res.status === 200 && provider.rangeOptional === true) {
    /* The whole object is on its way BY THE HOST'S RIGHT (RFC 9110 §14.2). EVERYTHING STILL
     * ASSERTABLE IS ASSERTED, and the list is short because a plain 200 carries no evidence that
     * the response IS the object: the URL was not changed under us, the object covers the window,
     * and it is inside the provider's declared ceiling. Each is a separate refusal with its own
     * `why`, because they fail independently.
     *
     * WHAT IS NOT ASSERTABLE IS WRITTEN DOWN ON THE `local` ROW: a host that answers 200 with a
     * fallback document for an unmatched path is indistinguishable from one honouring this
     * relaxation, so the probe is no longer the second line of defence against that configuration
     * and `wrangler.toml`'s `not_found_handling` is the only one. That is a cost of the decision,
     * not an oversight. */
    if (res.redirected === true) {
      return { ok: false, why: PROBE.REDIRECTED, url, redirectedTo: res.url || null,
        detail: `the request was redirected to ${res.url || "somewhere unreported"}, so a 200 `
          + "with no Content-Range is not evidence of the object asked for" };
    }
    const body = new Uint8Array(await res.arrayBuffer());
    if (body.length > provider.maxObject) {
      return {
        ok: false, why: PROBE.OVERSIZE, url, got: body.length, max: provider.maxObject,
        detail: `the whole object is ${body.length} B, past provider ${id}'s `
          + `${provider.maxObject} B maximum`,
      };
    }
    if (body.length < want) {
      return {
        ok: false, why: PROBE.SHORT_OBJECT, url, got: body.length, want,
        detail: `asked for ${want} B and the whole object is ${body.length} B`,
      };
    }
    // `bytes` IS THE WINDOW AND `objectBytes` IS WHAT CROSSED THE WIRE, two fields because they
    // are two facts and the difference IS the cost. `bytes` keeps its meaning from the 206 path —
    // "what this probe can serve a caller" — so a clause comparing it with `want` reads the same
    // in both worlds; a single field would either hide the transfer or make that clause fail here.
    return { ok: true, why: PROBE.SLICED, sliced: true, url, contentRange: null, bytes: want,
      objectBytes: body.length,
      detail: `the origin ignored Range and sent ${body.length} B; reads will be sliced` };
  }
  if (res.status !== 206) {
    // 200 is the `unpkg` failure: the range was ignored and the whole object is on its way.
    return {
      ok: false, why: res.status === 200 ? PROBE.NO_RANGE : PROBE.STATUS,
      detail: `status ${res.status}`, url, status: res.status,
    };
  }
  const contentRange = res.headers.get("Content-Range");
  if (!contentRange) {
    return { ok: false, why: PROBE.NO_CONTENT_RANGE, detail: "206 with no Content-Range", url };
  }
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.length !== want) {
    /* A 206 that contradicted itself. For the page's own origin this must not refuse the mount:
     * the response did not come from the origin (which sends no 206 at all), so refusing would
     * take a reader's whole desktop away over their browser's cache or an extension. The row
     * already DECLARES that whole-object reads are acceptable here, so the recovery is the path
     * that row exists for. Every other provider keeps refusing — see `PROBE.MANGLED`. */
    let lost = "and no whole-object read was attempted, because this provider does not declare "
      + "that its Range may be ignored";
    if (provider.rangeOptional === true) {
      /* Wrapped, for the reason the first `fetchImpl` call above is wrapped: `fetch` rejects with a
       * bare `TypeError` on a transport failure, and this function's contract is a verdict and
       * never a throw. It was unwrapped, and the consequence was not a worse message — it was a
       * different code path. `mountProvider` calls this OUTSIDE a `try`
       * (`src/kernel/providerfs.mjs`), so a rejection here skipped the `probeWorthRetrying` loop
       * that exists for exactly this failure and skipped the refusal below that names the provider
       * and the path, leaving `/usr` refused on the first ask with `EIO: "Failed to fetch"` and
       * nothing to say which of 120 objects or which provider it was about.
       *
       * `readRange`'s copy of this recovery is covered already, by `readRetrying` treating a
       * non-`FsError` as transient, which is why only the probe's was exposed. */
      let whole;
      try {
        whole = await fetchWhole(url, fetchImpl);
      } catch (e) {
        return { ok: false, why: PROBE.UNREACHABLE, url,
          detail: `a 206 contradicted its own Content-Range (${contentRange}) and the `
            + `whole-object refetch could not be made: ${String((e && e.message) || e)}` };
      }
      /* Why the recovery lost, into the refusal. Four conditions guard it and the bare
       * `asked for N B, got M B` named none of them, so a refused mount blamed `Range` and hid
       * that a second request had already been paid for. */
      lost = !whole.bytes
        ? `and the whole-object refetch answered ${whole.res.status}`
        : whole.res.redirected === true
          ? "and the whole-object refetch was redirected to "
            + (whole.res.url || "somewhere unreported")
          : whole.bytes.length < want
            ? `and the whole object is only ${whole.bytes.length} B, shorter than the `
              + "probe's window"
            : whole.bytes.length > provider.maxObject
              ? `and the whole object is ${whole.bytes.length} B, past this provider's `
                + `${provider.maxObject} B maximum`
              : "";
      if (whole.bytes && whole.bytes.length >= want
          && whole.bytes.length <= provider.maxObject && whole.res.redirected !== true) {
        return {
          ok: true, why: PROBE.MANGLED, sliced: true, url, contentRange, bytes: want,
          objectBytes: whole.bytes.length, mangled: { got: body.length, want },
          detail: `a 206 arrived carrying ${contentRange} and ${body.length} B of body where `
            + `${want} B was asked for, so Range is not usable on this transport — refetched the `
            + `whole ${whole.bytes.length} B object with the cache bypassed and reads will be `
            + "sliced. This origin sends no 206 of its own, so the 206 was synthesised by this "
            + "browser's HTTP cache or by an extension rewriting responses",
        };
      }
    }
    return {
      ok: false, why: PROBE.SHORT, url,
      detail: `asked for ${want} B, got ${body.length} B ${lost}`.trimEnd(),
      got: body.length, want,
    };
  }
  return { ok: true, why: PROBE.OK, sliced: false, url, contentRange, bytes: body.length };
}

/**
 * One ranged read, the provider interface's only data operation. A request past the provider's
 * declared `maxObject` is refused BEFORE it is issued.
 *
 * A 200 IS SLICED FOR A `rangeOptional` PROVIDER AND REFUSED FOR EVERY OTHER ONE. The refusal below
 * is the whole reason this function is not a fallback — trimming a remote CDN's 999 B down to the
 * 100 B that was asked for turns a provider nobody should use into one that looks correct, and the
 * cost stays hidden. For the page's own origin the trim is the ONLY thing available (RFC 9110 §14.2
 * lets the host ignore the header) and the cost is declared on the row.
 *
 * A 206 is checked against its own `Content-Range`, AND A recovery is counted through `onMangled`
 * (385). A read that quietly refetches the whole object pays two full transfers per object and
 * says nothing — exactly what `PROBE.SLICED` exists to stop a mount doing once, repeated 62 times
 * where no verdict can see it. `mountProvider` reads `probe.why` and nothing else, so without this
 * a mount whose `entries[0]` was served honestly reports `probe: "ok"` while every other object is
 * being recovered. `readRetrying`'s `onRetry` is the same shape for the same reason.
 *
 * AN OFFSET AT OR PAST THE END IS EIO AND NEVER A ZERO-BYTE READ, which is what a 206 origin
 * already answers for it — a 416 falls into the same branch — so the two worlds agree about the
 * refusal as well as about the bytes.
 *
 * A WINDOW THAT ONLY PARTLY COVERS THE OBJECT IS CLAMPED AND NOT REFUSED, AND THAT IS THE 206
 * ORIGIN'S BEHAVIOUR RATHER THAN A RELAXATION: `scripts/serve.py` clamps `end` to `size - 1` and
 * sends what is left, so `offset 60, length 64` over a 100-byte object is 40 bytes from either
 * world. `mountProvider` depends on it — it reads every object with a 1 MiB length and takes
 * "the real length is whatever came back" — so a length check here would refuse every mount. The
 * short read that nothing detects is `docs/designs/REVIEW-CODE-2026-11.md` R2 and is OLDER than
 * this function's 200 branch; this docstring said "a window the object cannot cover is an error",
 * which was false of both worlds, and an adversarial review measured it.
 */
export async function readRange(id, path, offset, length,
  { fetchImpl = fetch, onMangled = null, wantWhole = false } = {}) {
  const provider = PROVIDERS[id];
  if (!provider) throw new FsError("ENODEV", "", `no provider ${id}`);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new FsError("EINVAL", path, "a negative or unsafe offset");
  }
  if (!Number.isSafeInteger(length) || length <= 0) {
    throw new FsError("EINVAL", path, "a non-positive length");
  }
  if (offset + length > provider.maxObject) {
    throw new FsError("EFBIG", path,
      `${offset + length} B is past provider ${id}'s ${provider.maxObject} B maximum`);
  }
  const url = urlFor(id, path);
  const res = await fetchImpl(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
  if (res.status !== 206 && res.status !== 200) {
    // THE STATUS RIDES THE ERROR. `mountProvider` retries a 503 and refuses a 404, and parsing the
    // number back out of the message would make that decision depend on the wording (357).
    const error = new FsError("EIO", path, `provider ${id} answered ${res.status}`);
    error.status = res.status;
    throw error;
  }
  const body = new Uint8Array(await res.arrayBuffer());
  // A 200 means the range was ignored and the whole object arrived. Trimming it would turn a broken
  // provider into a working one — unless the row DECLARED that its origin may do this, in which
  // case trimming it is the read.
  if (res.status === 200) {
    if (provider.rangeOptional !== true) {
      throw new FsError("EIO", path, `provider ${id} ignored Range and sent ${body.length} B`);
    }
    // THE SAME THREE TESTS THE PROBE MAKES, because a mount reads 56 objects and probes one: a
    // redirect or an oversized object on object 2 would otherwise be accepted by a read whose
    // probe saw neither. The transfer is already paid — bounding it would mean reading the body as
    // a stream and aborting, which `fetchImpl` does not expose — so what this bounds is what
    // reaches the filesystem, and `maxObject`'s pre-request guard above still bounds the REQUEST.
    return sliceWhole({ id, provider, path, res, body, offset, length, wantWhole,
      how: "because it ignored Range" });
  }
  /* A 206 MUST carry the body its own `Content-Range` PROMISED, and MUST carry that header. This
   * path had NO length test at all, which is worse than the probe's refusal it sits behind: a 206
   * carrying 0 B returned 0 B as the object's CONTENTS, so a mangled response became a truncated
   * file with nothing raised anywhere — a module that silently linked to nothing, or an empty
   * `/usr/bin/sh`. The probe reads ONE object and a mount reads about 62, so the probe passing says
   * nothing about these.
   *
   * A missing or unreadable `Content-Range` Takes the same branch, and that is not symmetry for its
   * own sake: `probeProvider` refuses it outright (`PROBE.NO_CONTENT_RANGE`), so a read that fell
   * through there would be the MORE permissive of the two over the same bytes, and the whole class
   * of defect this is about would survive on objects 2..62.
   *
   * The recovery is the probe's, for the same reason and on the same declared row. */
  const contentRange = res.headers.get("Content-Range");
  const served = servedLengthOf(contentRange);
  if (served === null || body.length !== served) {
    /* Which of the two it was, carried into every refusal below. A message that says "the whole
     * object could not be read either" where no refetch was attempted, or where the refetch
     * succeeded and the real fault was an offset past the end, sends the next reader after the
     * wrong half of the system. */
    const complaint = served === null
      ? `provider ${id} answered 206 with `
        + (contentRange === null ? "no Content-Range at all"
          : `a Content-Range this code cannot read (${contentRange})`)
        + `, so its ${body.length} B of body is unattributable`
      : `provider ${id} answered 206 ${contentRange} with ${body.length} B of body, which `
        + "contradicts its own Content-Range";
    if (provider.rangeOptional !== true) {
      throw new FsError("EIO", path,
        `${complaint}. This provider does not declare that its Range may be ignored, so no `
        + "whole-object read was attempted");
    }
    const whole = await fetchWhole(url, fetchImpl);
    if (!whole.bytes) {
      throw new FsError("EIO", path,
        `${complaint}, and the whole-object refetch answered ${whole.res.status}`);
    }
    const sliced = sliceWhole({ id, provider, path, res: whole.res, body: whole.bytes,
      offset, length, wantWhole,
      how: "when the whole object was refetched after a 206 that contradicted itself" });
    /* After the slice and NOT before it. A recovery that then refused is not a recovery, and a
     * count including it would tell a mount it paid a double transfer for bytes it never got. */
    if (onMangled) onMangled();
    return sliced;
  }
  /* The read reached the ceiling and the object goes on past it. Every response here is correct —
   * the 206 served exactly the interval it promised — and the caller is about to keep a PREFIX as
   * the file's whole contents. That is the one failure this function could not see before: a
   * truncated object and a complete one are the same shape unless the total is read.
   *
   * EFBIG and not EIO, and it names both numbers: the remedy is to raise `READ_CEILING` or to ship
   * a smaller object, and neither is suggested by "an I/O error". A caller asking for a genuine
   * interval in the middle of a large object is NOT this case and must not be refused, so the test
   * is that the read ran to the END of what was asked for — a short answer already reached the end
   * of the object. */
  /* Only when the caller said it wanted the whole object -- `sliceWhole`'s reason, which applies
   * identically here. A 206 serving exactly the window asked for is CORRECT, and is a truncated
   * file only for a caller that meant "all of it". */
  const total = totalLengthOf(contentRange);
  if (wantWhole && total !== null && offset + body.length < total) {
    throw new FsError("EFBIG", path,
      `provider ${id} answered 206 ${contentRange}: the read filled its ${length} B ask and the `
      + `object is ${total} B, so ${total - offset - body.length} B of it were not read`);
  }
  return body;
}

/**
 * WHETHER THE OBJECTS A MOUNT READ BELONG TO ONE BUILD, as verdicts beside `PROBE`'s.
 *
 * Constraint 358: a deploy is not atomic across objects and a boot reads about 62 of them, so one
 * page load can be served two builds and fail linking its own modules.
 *
 * UNVERIFIED IS NOT A REFUSAL, and that is the first four rows' whole purpose. `scripts/publish.py`
 * writes the manifest at the published root and the repository has none, so a gate that refused a
 * tree without one would be a gate nobody runs.
 */
export const BUILD = Object.freeze({
  /** NOBODY READ ONE. A mount's caller owns the read (one per boot, not one per mount), so this is
   *  what a mount handed nothing reports — and it is NOT `ABSENT`, which is a claim about the
   *  origin. A caller that forgot must not look like a development server. */
  UNASKED: "manifest-not-read",
  /** `fetchBuildManifest` got one. Nothing is verified yet; `mountProvider` narrows this. */
  READ: "manifest-read",
  /** Every object read had a row and matched it. */
  VERIFIED: "verified",
  /** Every digest taken matched, and some objects had no row to check against. */
  PARTIAL: "partly-verified",
  /** THE ORIGIN SAID THERE IS NO MANIFEST: a 404 or a 410, which is a local tree's answer and
   *  "not ever" (347). Nothing to retry and nothing wrong. */
  ABSENT: "no-manifest",
  /** The origin ANSWERED and the read was refused — a 503, a redirect, an oversize body, a 200
   *  that did not cover the ask. Its own verdict and not `UNREACHABLE`, because a verdict saying
   *  "the network failed" beside a detail saying the origin answered is a report nobody can act
   *  on; and not `ABSENT`, because a development server's 404 must not read the same as a gate
   *  that was disarmed by a blip in a deploy window. `status` rides it when there is one. */
  UNREADABLE: "manifest-unreadable",
  MALFORMED: "manifest-malformed",
  /** THE FETCH ITSELF FAILED, with no status to read (212). Nothing else reaches this row. */
  UNREACHABLE: "manifest-unreachable",
  /** No `crypto.subtle` in this realm, so no digest can be taken. */
  NO_DIGEST: "no-digest-api",
  /** SOME rows' bytes are not the bytes the manifest names: objects from more than one build. */
  MISMATCH: "mixed-build",
  /** EVERY checked row disagrees. Told apart from `MISMATCH` because the two have OPPOSITE
   *  remedies: one straddling row converges on a reload, and a manifest the whole tree disagrees
   *  with comes back identical on a reload — the manifest is the odd one out, not the objects. A
   *  reader told "reload" there is worse off than one told nothing. */
  ALL_MISMATCH: "every-row-disagrees",
  /** A mismatch on a read that stopped exactly at the read ceiling. Told apart from `MISMATCH`
   *  because a truncated object and a foreign build want opposite actions from a reader. */
  TRUNCATED: "read-hit-ceiling",
});

/**
 * HOW MUCH OF ONE OBJECT A MOUNT READS. The manifest declares no sizes, so each object is read up
 * to this and the real length is whatever came back.
 *
 * ONE DEFINITION FOR THE MANIFEST DOCUMENT AND FOR EVERY ROW, because it is one fact: the most a
 * mount will accept from a single object. It lives HERE and not in `providerfs.mjs` only because
 * that module imports this one, so this is the end that both sides can reach.
 *
 * 8 MiB because `src/share/doom/doom1.wad` is 7,345,679 B, and the figure is the manifest's largest
 * row rounded up to a power of two rather than a number chosen for comfort. At 1 MiB — what it was
 * until that row landed — the WAD mounted as its first 1,048,576 B with `/usr` reporting `ok` and
 * nothing raised anywhere; `readRange` and `sliceWhole` now refuse that, so the ceiling is the
 * thing a reader must raise rather than a thing that quietly bites.
 *
 * `scripts/check_links.py` is the gate: it stats every `path:` in `USR_ENTRIES` against this
 * number, so a future row that outgrows the ceiling fails there instead of at a reader's boot.
 * A kernel module cannot take that measurement — the sizes are on disk and the manifest carries
 * none — which is why the check is in tooling and this constant is not derived.
 *
 * It MUST stay strictly under every provider's `maxObject`, which is why `local`'s rose to 16 MiB
 * with this. Equal would be worse than close: `readRange`'s pre-request guard and this ceiling
 * would refuse the same object for two different reasons, and whichever fired first would be the
 * one a reader was told about. `selfTestProviders` asserts the inequality at module load.
 */
export const READ_CEILING = 8 * 1024 * 1024;

/* `EDIT_PREFIX` is `src/abi.mjs`'s, re-exported so this module stays the one import for everything
 * about talking to a provider. Its home is the ABI because `scripts/serve.py` parses it too. */
export { EDIT_PREFIX };

/**
 * The one provider edit mode MAY write to, and it is not a preference.
 *
 * `local` is the page's own origin and its template is RELATIVE, so a PUT cannot name another host
 * (`urlFor`'s `checkPath` refuses a scheme and an authority, and the template has no `{host}`). A
 * remote row is a public CDN: a write aimed at one either 405s or, far worse, is a request this
 * project had no business sending. Enforced by `editUrlFor`, not by its callers.
 */
export const EDIT_PROVIDER = "local";

/** The URL a row's bytes are written to, through the SAME path guard as a read.
 *
 *  `checkPath` already refuses a scheme, an authority, `%`, `\`, a query and every spelling of
 *  `..` — so the write URL cannot be steered off the origin or out of the tree, and edit mode adds
 *  no second path parser to keep in agreement with that one. */
export function editUrlFor(id, path) {
  if (id !== EDIT_PROVIDER) {
    throw new FsError("EACCES", path,
      `edit mode writes only to ${EDIT_PROVIDER}, never to ${JSON.stringify(id)}`);
  }
  // `urlFor` validates and strips the leading slash; the prefix goes in front of what it returns.
  return EDIT_PREFIX.replace(/\/$/, "") + urlFor(id, path);
}

/**
 * Ask the origin whether edit mode exists. `null` when it does not, and that is the ONLY other
 * answer: a published bundle has no such handler and 404s, which is the deployed origin's free and
 * correct refusal (`bench/m30-endpoint/probe.py` asserts it stays one).
 *
 * The origin's answer and never the reader's choice. `check_landing` asserts the landing page
 * carries no query parameter, so a mode cannot be selected by URL; discovering the capability from
 * the server is what lets edit mode exist at all without adding the one thing that check forbids.
 *
 * Refuses anything it cannot read, rather than defaulting to "on": a 200 whose body is not the
 * document this names is a host answering a fallback page for an unmatched path, which `local`'s
 * own row records as the case its capability probe can no longer detect.
 */
export async function probeEdit({ id = EDIT_PROVIDER, fetchImpl = fetch } = {}) {
  if (id !== EDIT_PROVIDER) return null;
  let res;
  try {
    res = await fetchImpl(EDIT_PREFIX, { method: "GET", cache: "no-store" });
  } catch {
    // Unreachable is NOT an error here. The probe's whole job is to answer "is there a write
    // endpoint", and "the request failed" and "there is none" lead to the same read-only mount.
    return null;
  }
  if (!res || res.status !== 200) return null;
  let doc;
  try {
    doc = await res.json();
  } catch {
    return null;
  }
  if (!doc || doc.edit !== true || doc.prefix !== EDIT_PREFIX || !Array.isArray(doc.paths)) {
    return null;
  }
  // The set the SERVER will accept, so a row the manifest holds and the server refuses is known
  // before a reader edits it rather than at the save that fails.
  return Object.freeze({ prefix: doc.prefix, paths: Object.freeze(new Set(doc.paths)) });
}

/**
 * Write one object's whole bytes back to the origin. Resolves `{ ok: true }`, or `{ ok: false,
 * why }` naming what refused — NEVER a bare throw and never a silent success.
 *
 * Whole-object and not a range. A ranged write would need the server to hold a partial file and
 * the mount to know which bytes are dirty; the tree already holds every object whole in memory
 * (`/usr` costs its whole size, per this module's header), so the whole object IS the smallest
 * honest unit and `READ_CEILING` already bounds it.
 */
export async function writeObject({ id = EDIT_PROVIDER, path, bytes, fetchImpl = fetch } = {}) {
  if (bytes.length > READ_CEILING) {
    // Refused HERE and not at the origin, so the message names the ceiling the next MOUNT will
    // apply. A file accepted now and truncated at the next boot is the save that disappears.
    return { ok: false, why: `${bytes.length} B is over READ_CEILING (${READ_CEILING} B)` };
  }
  let url;
  try {
    url = editUrlFor(id, path);
  } catch (error) {
    return { ok: false, why: (error && error.message) || String(error) };
  }
  let res;
  try {
    res = await fetchImpl(url, {
      method: "PUT",
      // `bytes` is a view on the tree's own buffer, so a slice is taken: `fetch` may read the body
      // asynchronously and a later write to the same row would otherwise change it mid-flight.
      body: bytes.slice(),
      headers: { "Content-Type": "application/octet-stream" },
      cache: "no-store",
    });
  } catch (error) {
    return { ok: false, why: `PUT ${url} did not complete: ${(error && error.message) || error}` };
  }
  if (res.status !== 204) {
    return { ok: false, why: `PUT ${url} answered ${res.status}` };
  }
  return { ok: true };
}

/* `READ_CEILING` is the bytes a mount keeps from one object and `maxObject` the request a provider
 * will be asked for, so the first must be reachable through every one of the second. A ceiling at
 * or above a provider's cap is a mount that cannot read a single object from that provider, and it
 * refuses naming the REQUEST rather than the row that is too big. Checked at module load because a
 * table and a constant drift silently otherwise — and BELOW the constant, not beside the table,
 * because a `const` is in its temporal dead zone until its own line runs (constraint 301). */
for (const row of Object.values(PROVIDERS)) {
  if (row.maxObject <= READ_CEILING) {
    throw new Error(`provider ${row.id} caps a request at ${row.maxObject} B, which is not above `
      + `the ${READ_CEILING} B read ceiling`);
  }
}

/* ASSERTED AT MODULE LOAD AND NOT IN A PROBE. Two verdicts sharing a word make a mount's report
 * ambiguous, and the shape of that claim is `src/abi.mjs`'s `selfTest`: it holds over a constant
 * table, so in a probe it would pass with the whole digest path deleted and no control could move
 * it. Here a collision refuses to load the module. */
if (new Set(Object.values(BUILD)).size !== Object.keys(BUILD).length) {
  throw new Error("providers.mjs: two BUILD verdicts share a word");
}

/** What a mount reports when its caller handed it no manifest. A VERDICT and not `null`, so the
 *  one world nobody checked still says which world it is. */
export const MANIFEST_UNASKED = Object.freeze({
  manifest: null, url: null, why: BUILD.UNASKED, status: undefined,
  detail: `nothing read ${BUILD_MANIFEST}, so no object could be checked against a build`,
});

/**
 * The build manifest, or the reason there is none. ONE FETCH, and the caller makes it before it
 * accepts any bytes.
 *
 * THROUGH `readRange` AND NOT A PLAIN GET, so the manifest document is subject to the refusals
 * every other object is — a redirect, an oversize body, a status — written once.
 *
 * `{manifest, why}` and never a throw: only `BUILD.READ` carries a manifest, and `parseBuildManifest`
 * answers `null` for the same reason this does not throw.
 */
export async function fetchBuildManifest(id, { fetchImpl = fetch } = {}) {
  let url = null;
  let bytes;
  try {
    // INSIDE THE TRY, because `urlFor` throws for an unknown id and this function's contract is a
    // verdict. `readBuildManifest` is an exported entry point with no provider guard of its own, so
    // a throw here took a whole boot where the mount it belongs to would have refused ENODEV alone.
    url = urlFor(id, BUILD_MANIFEST);
    bytes = await readRange(id, BUILD_MANIFEST, 0, READ_CEILING, { fetchImpl });
  } catch (error) {
    /* THREE WORLDS AND NOT TWO, because `readRange` throws in three shapes and only one of them is
     * the network. A `fetch` rejection is not an `FsError` at all (212). An `FsError` carrying
     * status `statusMeansNoManifest` names is the origin saying there is none — and that test is
     * `src/abi.mjs`'s, because the page decides the same thing about the same document.
     * EVERYTHING ELSE IS A REFUSED READ OF A RESPONSE THAT ARRIVED — a 503, a redirect, an
     * oversize body, a 200 that did not cover the ask — and those carry NO `.status`, so a two-way
     * test reported them as a dead network beside a detail saying the origin answered. */
    const status = error instanceof FsError ? error.status : undefined;
    let why = BUILD.UNREADABLE;
    if (!(error instanceof FsError)) why = BUILD.UNREACHABLE;
    else if (statusMeansNoManifest(status)) why = BUILD.ABSENT;
    return { manifest: null, url, why, status, detail: String((error && error.message) || error) };
  }
  const manifest = parseBuildManifest(new TextDecoder().decode(bytes));
  if (!manifest) {
    // A READ THAT STOPPED AT THE CEILING WAS CLAMPED, NOT MALFORMED. `readRange` clamps rather than
    // refusing, so a manifest past the ceiling arrives cut mid-JSON and fails to parse — and
    // "your manifest is not a manifest" sends a reader to fix a file that is correct.
    const why = bytes.length === READ_CEILING ? BUILD.TRUNCATED : BUILD.MALFORMED;
    const detail = why === BUILD.TRUNCATED
      ? `${BUILD_MANIFEST} filled the ${READ_CEILING} B read ceiling and did not parse, so it is `
        + "cut rather than malformed"
      : `${bytes.length} B at ${BUILD_MANIFEST} is not a build manifest`;
    return { manifest: null, url, why, detail };
  }
  // NOT the id, which rides the report's own field: one fact, one renderer.
  return {
    manifest, url, why: BUILD.READ,
    detail: `${bytes.length} B naming ${Object.keys(manifest.files).length} file(s)`,
  };
}

/* `HOST_PREFIX` is `src/abi.mjs`'s, re-exported so this module stays the one import for everything
 * about talking to an origin. Its home is the ABI because `scripts/serve.py` parses it too. */
export { HOST_PREFIX };

/**
 * The URL one host file's bytes live at. Through `checkPath`, as every provider read is: a scheme,
 * an authority, `%`, `\`, a query and every spelling of `..` are refused before a request is built,
 * so the kernel cannot be steered off its own origin by a name it read out of a listing.
 *
 * The server re-derives containment with `realpath` regardless — a guard on this side bounds what
 * is asked for and a guard on that side bounds what is served, and the second is the one that
 * catches a symlink inside the directory pointing out of it.
 */
export function hostUrlFor(path) {
  const bad = checkPath(path);
  if (bad) throw new FsError("EINVAL", path, `a host path cannot contain ${bad}`);
  const clean = String(path).replace(/^\/+/, "");
  if (clean === "") throw new FsError("EINVAL", path, "a host path cannot be empty");
  return `${HOST_PREFIX}f/${clean}`;
}

/**
 * Ask the origin whether a host directory is offered. `null` when it is not, and that is the only
 * other answer: a server without `--host-dir` 404s, which every existing tree and the deployed
 * origin both do.
 *
 * Refuses a body it cannot read, for `probeEdit`'s reason: a host answering 200 with a fallback
 * document for an unmatched path must not read as a capability.
 */
export async function probeHost({ fetchImpl = fetch } = {}) {
  let res;
  try {
    res = await fetchImpl(HOST_PREFIX, { method: "GET", cache: "no-store" });
  } catch {
    return null;
  }
  if (!res || res.status !== 200) return null;
  let doc;
  try {
    doc = await res.json();
  } catch {
    return null;
  }
  if (!doc || doc.host !== true || doc.prefix !== HOST_PREFIX) return null;
  return Object.freeze({ prefix: doc.prefix, name: String(doc.name || "host") });
}

/** The directory's listing, read once at mount. `null` where it cannot be read or parsed. */
export async function readHostTree({ fetchImpl = fetch } = {}) {
  let res;
  try {
    res = await fetchImpl(`${HOST_PREFIX}tree`, { cache: "no-store" });
  } catch {
    return null;
  }
  if (!res || res.status !== 200) return null;
  let doc;
  try {
    doc = await res.json();
  } catch {
    return null;
  }
  if (!doc || !Array.isArray(doc.files)) return null;
  // Every row is checked HERE rather than trusted from the wire: a name with a `..` in it would
  // otherwise become a tree key, and the tree is what later derives the write path from.
  for (const row of doc.files) {
    if (!row || typeof row.name !== "string" || checkPath(row.name)) return null;
  }
  return Object.freeze({
    root: String(doc.root || "host"),
    truncated: doc.truncated === true,
    files: Object.freeze(doc.files.map((r) => Object.freeze({
      name: r.name, size: Number(r.size) || 0, mtime: Number(r.mtime) || 0,
    }))),
  });
}

/**
 * Write one host file's whole bytes back. `{ ok }` or `{ ok: false, why }`, which is the shape
 * `ProviderTree.flush` reads — never a throw, so a refused save answers -EIO and leaves the row
 * dirty for the next close rather than faulting the writer.
 */
export async function writeHostObject({ path, bytes, fetchImpl = fetch } = {}) {
  if (bytes.length > READ_CEILING) {
    return { ok: false, why: `${bytes.length} B is over READ_CEILING (${READ_CEILING} B)` };
  }
  let url;
  try {
    url = hostUrlFor(path);
  } catch (error) {
    return { ok: false, why: (error && error.message) || String(error) };
  }
  let res;
  try {
    res = await fetchImpl(url, {
      method: "PUT",
      // Sliced for `writeObject`'s reason: `bytes` is a view on the tree's own buffer and `fetch`
      // may read the body after a later write has changed it.
      body: bytes.slice(),
      headers: { "Content-Type": "application/octet-stream" },
      cache: "no-store",
    });
  } catch (error) {
    return { ok: false, why: `PUT ${url} did not complete: ${(error && error.message) || error}` };
  }
  if (res.status !== 204) return { ok: false, why: `PUT ${url} answered ${res.status}` };
  return { ok: true };
}
