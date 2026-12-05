// M27's gate, process side: WHAT TIME AND WHAT ENTROPY CAN A REAL PROCESS ALREADY READ?
//
// The lead's premise for this unit was that a process has no clock and no entropy, so
// `clock_gettime` and `random` are capability gaps the ABI owes. `src/libos/lockdown.mjs`'s
// `TARGETS` — the one definition of what a program's realm loses — names only `fetch`,
// `XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket`, `Worker`, `SharedWorker`,
// `navigator.storage` and the two `URL` object-URL halves. That is I/O and storage. `Date`,
// `performance`, `crypto` and `Math.random` are not on it, so the premise is false as stated.
//
// READING THE LIST IS NOT THE MEASUREMENT, and M23 is the precedent that says why: `createImageBitmap`
// is absent from `TARGETS` and still unusable in two of a process's three states, because a present
// binding is not a usable one (constraint 318). So this runs as a genuine process on a real kernel,
// inside the realm `lockdown` has already stripped and under the process realm's live
// `default-src 'none'` policy, and reports per binding what it could actually DO.
//
// Four subjects, and each is scored on a CALL and not on a `typeof`:
//
//   Date.now                 does it return a plausible wall-clock ms, and does it ADVANCE?
//   performance.now          does it advance, and is it monotonic across 1,000 reads?
//   crypto.getRandomValues   does it FILL a buffer, do two calls DIFFER, and where is its ceiling?
//   Math.random              do 1,000 draws come back distinct, in [0, 1)?
//
// THE CONTROL IS THE OTHER HALF OF THE SAME TABLE AND IT IS NOT OPTIONAL. Three bindings that ARE
// in `TARGETS` — `fetch`, `indexedDB`, `navigator.storage` — are read through the SAME code path
// and MUST come back absent. A probe that reported "present and usable" for every name it was
// handed has measured its own optimism; the only thing that tells that run from this one is a name
// which must read the other way. The names arrive ON ARGV from the page, which derives them FROM
// `TARGETS` itself: a program may import nothing but `/src/abi.mjs` (the contract in
// `src/bin/true.mjs`), and inside this realm under `default-src 'none'` a second specifier does not
// resolve at all — that is what made `pkg` answer ENOEXEC. So the derivation sits in the one agent
// that can import the list, and this side reads a `typeof` for whatever name it was handed.
//
// `cspRefusesEval` is the second half of M6 (constraint 187): the policy rides the worker script's
// response and a program cannot read a header, but `script-src` without `'unsafe-eval'` makes
// `eval` throw — so a throw is the policy, measured from inside. `scripts/serve.py --no-csp` is the
// world where it does not, which is what makes "the realm under measurement is the one M6 ships" a
// reading rather than an assumption.

import { MAX_INLINE } from "/src/abi.mjs";

/** Enough draws that a stuck generator cannot pass by luck, and few enough to cost nothing: a
 *  constant source scores 1 distinct and a working one scores DRAWS. */
const DRAWS = 1000;

/** The buffer `crypto.getRandomValues` is asked to fill. 32 bytes is a key's worth and the size
 *  `random(32)` would be asked for in practice. */
const FILL_BYTES = 32;

/** `docs/ABI.md`'s host group specifies `random(n <= 65536)` "because `crypto.getRandomValues`
 *  throws `QuotaExceededError` past that". The claim is checked rather than inherited: these are
 *  the two sides of that boundary plus the one past it, and `MAX_INLINE` is carried beside them
 *  because a `random` call answering in the byte region cannot exceed it whatever the platform
 *  allows. */
const CEILING_PROBES = Object.freeze([65535, 65536, 65537]);

const msg = (e) => String((e && (e.message || e.name)) || e);

/**
 * One subject, scored on what a CALL returned.
 *
 * `kind` is the `typeof` and is reported beside the call rather than instead of it, because the two
 * disagreeing is the whole finding M23 recorded: present, and not usable.
 */
function probe(name, kind, run) {
  const row = { name, typeof: kind, usable: false, note: "", error: "" };
  if (kind !== "function" && kind !== "object") {
    row.note = "the binding is not there to call";
    return row;
  }
  try {
    const got = run(row);
    row.usable = got === true;
  } catch (e) {
    row.error = msg(e);
  }
  return row;
}

/** `Date.now`: a plausible wall clock that moves. The VALUE travels so the page can bracket it
 *  against its own two readings — the only way to say "the same clock" rather than "a clock". */
function dateNow(row) {
  if (typeof Date !== "function" || typeof Date.now !== "function") return false;
  const first = Date.now();
  row.first = first;
  // A busy wait and not a sleep: this is a synchronous turn and the question is whether the value
  // moves at all, which 2 ms of spin answers without handing the turn back.
  const until = first + 2;
  let last = first;
  for (let i = 0; i < 1e7 && last < until; i += 1) last = Date.now();
  row.last = last;
  row.advancedMs = last - first;
  // 2001-09-09 is the 1e12 ms epoch: anything below it is not a wall clock, and the upper bound
  // catches a value in seconds or in microseconds rather than asserting a date this code will
  // outlive.
  row.plausible = first > 1e12 && first < 1e14;
  row.note = `${first} -> ${last}, advanced ${row.advancedMs} ms`;
  return row.plausible && row.advancedMs > 0;
}

/** `performance.now`: monotonic non-decreasing, and it moves. Chrome clamps it to 5 us, so
 *  `distinct` is reported rather than required — a clamped clock repeats a value legitimately. */
function perfNow(row) {
  if (typeof performance !== "object" || !performance
      || typeof performance.now !== "function") return false;
  const seen = [];
  for (let i = 0; i < DRAWS; i += 1) seen.push(performance.now());
  let backwards = 0;
  const distinct = new Set();
  for (let i = 0; i < seen.length; i += 1) {
    distinct.add(seen[i]);
    if (i > 0 && seen[i] < seen[i - 1]) backwards += 1;
  }
  row.reads = seen.length;
  row.distinct = distinct.size;
  row.wentBackwards = backwards;
  row.spanMs = seen[seen.length - 1] - seen[0];
  row.note = `${seen.length} reads, ${distinct.size} distinct, span ${row.spanMs.toFixed(4)} ms, `
    + `${backwards} went backwards`;
  return backwards === 0 && row.spanMs > 0;
}

/**
 * `crypto.getRandomValues`: does it FILL, do two calls DIFFER, and where does it refuse?
 *
 * All three, because each catches a different failure. A stub returning the buffer untouched passes
 * a presence test and leaves 32 zero bytes; a stub seeded once passes a fill test and returns the
 * same 32 bytes for ever. The ceiling is the ABI's own published number, read off the platform
 * instead of quoted from the document.
 */
function getRandomValues(row) {
  const c = typeof crypto === "object" ? crypto : null;
  if (!c || typeof c.getRandomValues !== "function") return false;
  const a = new Uint8Array(FILL_BYTES);
  const b = new Uint8Array(FILL_BYTES);
  c.getRandomValues(a);
  c.getRandomValues(b);
  let zeros = 0;
  let same = 0;
  for (let i = 0; i < FILL_BYTES; i += 1) {
    if (a[i] === 0) zeros += 1;
    if (a[i] === b[i]) same += 1;
  }
  row.bytes = FILL_BYTES;
  row.zeroBytes = zeros;
  row.bytesEqualAcrossTwoCalls = same;
  row.allZero = zeros === FILL_BYTES;
  row.identicalAcrossTwoCalls = same === FILL_BYTES;

  /* THE CEILING, measured on both sides of the ABI's published figure. A refusal is recorded by
   * NAME, because `QuotaExceededError` is the specified one and any other name means the document's
   * reason is wrong even where its number is right. */
  row.ceiling = {};
  for (const n of CEILING_PROBES) {
    try {
      c.getRandomValues(new Uint8Array(n));
      row.ceiling[n] = "filled";
    } catch (e) {
      row.ceiling[n] = `refused: ${(e && e.name) || msg(e)}`;
    }
  }
  /* What a `random` syscall could actually return in one call, which is NOT the platform's ceiling:
   * the byte region is `MAX_INLINE` and the ABI's own `n <= 65536` is above it. Derived here rather
   * than written, so the two cannot drift. */
  row.maxInline = MAX_INLINE;
  row.abiCeilingExceedsByteRegion = 65536 > MAX_INLINE;
  row.note = `${FILL_BYTES} bytes, ${zeros} zero, ${same} equal across two calls; `
    + `ceiling ${JSON.stringify(row.ceiling)}`;
  return !row.allZero && !row.identicalAcrossTwoCalls;
}

/** `Math.random`: distinct draws in range. A constant source scores 1 distinct. */
function mathRandom(row) {
  if (typeof Math !== "object" || typeof Math.random !== "function") return false;
  const distinct = new Set();
  let outOfRange = 0;
  for (let i = 0; i < DRAWS; i += 1) {
    const v = Math.random();
    distinct.add(v);
    if (!(v >= 0 && v < 1)) outOfRange += 1;
  }
  row.draws = DRAWS;
  row.distinct = distinct.size;
  row.outOfRange = outOfRange;
  row.note = `${DRAWS} draws, ${distinct.size} distinct, ${outOfRange} out of [0, 1)`;
  return distinct.size > DRAWS / 2 && outOfRange === 0;
}

/** `crypto.subtle`: not a subject and not a control — a FINDING either way, reported because
 *  nothing in this repo has ever looked. It is a far larger capability than `getRandomValues` and
 *  it is secure-context-gated, so its presence is a fact about the realm worth having on the
 *  record before anything is built on the assumption that it is absent. */
function subtleReport() {
  const c = typeof crypto === "object" ? crypto : null;
  const out = { "typeof crypto": typeof crypto, "typeof crypto.subtle": typeof (c && c.subtle) };
  out.isSecureContext = typeof isSecureContext === "boolean" ? isSecureContext : "absent";
  out.digest = typeof (c && c.subtle && c.subtle.digest);
  out.randomUUID = typeof (c && c.randomUUID);
  return out;
}

/**
 * Read a `typeof` for each `on.name` the page handed over on argv. The page took them from
 * `TARGETS`, so a name here is one the realm is DECLARED to have lost, and anything but `undefined`
 * is a realm that is not the one M6 ships.
 *
 * An unknown `on` is RECORDED as such and not skipped: a silent skip would report a live binding as
 * removed, which is the failure `src/libos/lockdown.mjs`'s own `container` throws over.
 */
function controlRows(names) {
  return names.map((spec) => {
    const [on, name] = spec.split(".");
    const container = on === "global" ? self : self[on];
    if (!container) return { name: spec, typeof: `no container named ${on}` };
    return { name: spec, typeof: typeof container[name] };
  });
}

export async function run(env) {
  const r = { subjects: [], controls: [], notes: [] };

  r.subjects = [
    probe("Date.now", typeof (typeof Date === "function" ? Date.now : undefined), dateNow),
    probe("performance.now",
      typeof (typeof performance === "object" && performance ? performance.now : undefined),
      perfNow),
    probe("crypto.getRandomValues",
      typeof (typeof crypto === "object" && crypto ? crypto.getRandomValues : undefined),
      getRandomValues),
    probe("Math.random", typeof Math.random, mathRandom),
  ];

  /* argv is POSIX-shaped: `argv[0]` is the program name and the control names follow. An empty
   * list is REFUSED rather than scored as a vacuous pass — `every` over nothing is `true`, and a
   * control that passes because it was never handed a subject is the shape this whole probe exists
   * to rule out. */
  const names = (env.argv || []).slice(1);
  r.controls = controlRows(names);
  r.controlHolds = names.length > 0 && r.controls.every((c) => c.typeof === "undefined");
  if (names.length === 0) {
    r.notes.push("no control names on argv: the page did not derive them from TARGETS, so this "
      + "run cannot tell a read binding from an unread one");
  }

  r.subtle = subtleReport();

  /* M6, measured from inside, so the figures above are known to be about the realm that ships. */
  try {
    // eslint-disable-next-line no-eval -- the refusal IS the measurement
    const got = self.eval("1 + 1");
    r.cspRefusesEval = `no: eval returned ${got}`;
  } catch (e) {
    r.cspRefusesEval = `yes: ${msg(e)}`;
  }
  r.lockdownStripped = "reported by the libos under `realm`, not restated here";

  /* The whole point of the unit: is there an environment to read? Asked through the syscall stubs a
   * program actually has, so a run on a tree where the calls landed answers differently from one
   * where they did not — which is what makes this probe re-runnable as a regression. */
  r.env = {
    "proc.envGet is a function": typeof (env.fs && env.proc.envGet),
    "proc.envSet is a function": typeof (env.fs && env.proc.envSet),
  };
  if (typeof env.proc.envGet === "function") {
    try {
      r.env.pathFromTheKernel = env.proc.envGet("PATH");
    } catch (e) {
      r.env.pathFromTheKernel = `threw: ${msg(e)}`;
    }
  }

  return { ...r, exit: 0 };
}
