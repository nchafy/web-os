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
import { NAME_MAX } from "../abi.mjs";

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
   *     `src/bin/files.mjs` at 438,287 B, so a 206 already carries the whole object and the sliced
   *     read transfers the same bytes. 1,349,548 B of manifest either way.
   *   - 61,191 B ONCE PER BOOT ON THE PROBE, across the three mounts: the probe asks for 64 B and
   *     is sent the whole first object of each manifest (46,729 + 79 + 14,575 B). That is +4.5% of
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
    maxObject: 8 * 1024 * 1024,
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
    return {
      ok: false, why: PROBE.SHORT, url,
      detail: `asked for ${want} B, got ${body.length} B`, got: body.length, want,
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
export async function readRange(id, path, offset, length, { fetchImpl = fetch } = {}) {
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
    if (res.redirected === true) {
      throw new FsError("EIO", path,
        `provider ${id} redirected to ${res.url || "somewhere unreported"}, so its 200 is not `
        + "evidence of the object asked for");
    }
    if (body.length > provider.maxObject) {
      throw new FsError("EFBIG", path,
        `provider ${id} ignored Range and sent ${body.length} B, past its `
        + `${provider.maxObject} B maximum`);
    }
    if (offset >= body.length) {
      throw new FsError("EIO", path,
        `provider ${id} ignored Range and its whole object is ${body.length} B, so offset `
        + `${offset} is past the end`);
    }
    const end = Math.min(body.length, offset + length);
    // The whole object IS the answer when the window covers it, and `subarray` would otherwise
    // retain the whole ArrayBuffer behind a small window.
    return offset === 0 && end === body.length ? body : body.slice(offset, end);
  }
  return body;
}
