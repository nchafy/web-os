// `/dev`: device files, generated on read, and the one renderer of `/dev/trace`. THE DROPPED-RECORD
// COUNTER IS IN THE HEADER, so a reader cannot obtain the records without the number it is missing.

import { DIR, FILE } from "../fs/vfs.mjs";
import { SynthFS, relParts } from "./synth.mjs";
import { TR_ENTER, TR_EXIT } from "./trace.mjs";
import { ADVANCE_NAME, ADVANCE_TEXT } from "./advance.mjs";
import { SYS_NAME, MAX_INLINE } from "../abi.mjs";

/** THE WIDEST ROW THIS RENDERER CAN EMIT, as a row it actually BUILDS rather than a sum of field
 *  widths. The first attempt at this added up eight guessed widths and came out 6 bytes short per
 *  row, which `bench/m32-strace/probe.mjs` caught by constructing the string — a limit derived from
 *  it then exceeded `MAX_INLINE` by 7.3% with nothing in the kernel noticing. So the derivation is
 *  the renderer's own field list, in the renderer's own order, at each field's widest.
 *
 *  `t` IS THE FIELD THAT CAUGHT IT: `toFixed(3)` on a month of uptime is 14 bytes, not the 10 a
 *  glance at a timestamp suggests. The syscall name is read out of `SYS_NAME`, so a longer name
 *  added to the ABI narrows the window rather than overflowing the reply. */
const TRACE_MONTH_MS = 30 * 24 * 60 * 60 * 1000;
const TRACE_WORST_ROW = [
  /* EVERY FIELD IS BOUNDED BY WHAT THE RECORD CAN HOLD, NOT BY WHAT TODAY'S SYSTEM PUTS IN IT.
   * The second attempt at this bounded `nr` by the highest syscall number that currently exists
   * and `pid` by a five-digit process table, and came out 2 bytes under the probe's independent
   * construction — right about this system and wrong about the record. A bound that tracks the
   * current contents is not a bound. */
  Number.MAX_SAFE_INTEGER, // seq: monotonic, never reset, and wider than the u32 it is stored in
  4294967295, // pid: u32
  65535, // nr: u16
  Object.values(SYS_NAME).reduce((w, n) => ((n || "?").length > w.length ? n : w), "?"),
  "enter", // the longer of enter/exit
  -2147483648, // r0: i32 at its widest, including the sign
  4294967295, // extra: u32
  TRACE_MONTH_MS.toFixed(3), // t: a MONTH of uptime, because a bound nobody reaches is not one
].join("\t");

/** One row plus the newline `renderTrace` joins with. Exported so the probe that measured this
 *  asserts against the kernel's own figure instead of keeping a second copy of it. */
export const TRACE_ROW_MAX = TRACE_WORST_ROW.length + 1;

/** The seven `key:\tvalue` header lines, each counter at u32/f64 width. Paid once per read. */
const TRACE_HEAD_MAX = [
  "bytes", "capacity", "written", "dropped", "available", "undersized", "shown",
].reduce((n, k) => n + k.length + 2 + 20, 0);

/** A cap, because the ring holds 524,288 records and one inline reply (`MAX_INLINE`) cannot carry
 *  them. `shown` in the header is how a truncated view says so.
 *
 *  **IT IS THE LARGEST WINDOW THAT FITS ONE READ, AND IT IS DERIVED RATHER THAN CHOSEN**, because
 *  a smaller number is a reader's loss and nothing else. It was 256 — a round figure using about a
 *  third of the reply — and the cost was measured and is the reason it moved: a reader sampling on
 *  a timer loses every record the window scrolled past between two reads, the ring having dropped
 *  none of them (constraints 352, 353). Widening the window is the one fix that costs no extra
 *  syscalls: it is more BYTES in a reply a reader was already paying for, where sampling faster
 *  would add calls of the observer's own to the very trace it is reading. */
export const TRACE_RENDER_LIMIT = Math.floor((MAX_INLINE - TRACE_HEAD_MAX) / TRACE_ROW_MAX);

const KIND_NAME = { [TR_ENTER]: "enter", [TR_EXIT]: "exit" };

/** A finite file, because this ABI has no short-read protocol for an endless stream. */
const ZERO_BYTES = new Uint8Array(256);

/** The trace as text: seven `key: value` header lines, then one line per record. */
export function renderTrace(ring, { limit = TRACE_RENDER_LIMIT } = {}) {
  if (!ring) return "trace: unavailable\n";
  const before = ring.stats();
  const records = ring.read({ limit });
  const head = [
    `bytes:\t${before.bytes}`,
    `capacity:\t${before.capacity}`,
    `written:\t${before.written}`,
    `dropped:\t${before.dropped}`,
    `available:\t${before.available}`,
    `undersized:\t${before.undersized ? 1 : 0}`,
    `shown:\t${records.length}`,
  ];
  const rows = records.map((r) => [
    r.seq, r.pid, r.nr, SYS_NAME[r.nr] ?? "?", KIND_NAME[r.kind] ?? r.kind, r.r0, r.extra,
    r.t.toFixed(3),
  ].join("\t"));
  return `${head.join("\n")}\n${rows.join("\n")}${rows.length ? "\n" : ""}`;
}

/** `ctx.trace` is `() => TraceRing | null`, called per read and never captured.
 *
 *  A ROW IS `{ make, mode, volatile }` AND NOT A BARE FUNCTION, because the mode and the
 *  volatility were two ternaries on the name `trace` — which is a per-row fact written where the
 *  rows are not, and the third row that needed either made that a table. */
export function makeDevFS(ctx) {
  const FILES = {
    // `/dev/trace` is 0o444: a process that could write a kernel log could forge a syscall record.
    // It also grows with every syscall, including this read's, so it publishes no size.
    trace: { mode: 0o444, volatile: true, make: () => renderTrace(ctx.trace()) },
    null: { mode: 0o666, make: () => new Uint8Array(0) },
    zero: { mode: 0o666, make: () => ZERO_BYTES },
    /* THE ADVANCE TABLE: per-family, per-size glyph widths in SURFACE px, as DATA. It adds no
     * measuring capability to a process realm (constraint 41) — a program reads the numbers that
     * were measured once, and cannot ask for one that was not.
     * NOT VOLATILE, and the string is built once in `src/kernel/advance.mjs`: the table cannot
     * change while the kernel runs, so it publishes its real size and a `stat` then a `read` agree
     * — which is what lets a program size one buffer and fill it. */
    /* THE BYTES ARE THE BOOT'S IF THE BOOT MEASURED ANY. `src/wm/measure.mjs` prices the glyphs
     * in the page, in the engine that will draw them, because the committed table is one engine's
     * reading and the proportional face is NOT the same across engines -- measured at +8.72% mean
     * and +27.61% worst in headed Firefox, which drew one program's text over itself. The
     * committed table stays the fallback, and `ctx.advanceText` is a function so the fallback is
     * chosen once per read rather than frozen at mount. */
    [ADVANCE_NAME]: {
      mode: 0o444,
      make: () => (ctx.advanceText && ctx.advanceText()) || ADVANCE_TEXT,
    },
  };

  const lookup = (rel) => {
    const parts = relParts(rel);
    if (parts.length === 0) return { type: DIR };
    if (parts.length !== 1) return null;
    // AN OWN-PROPERTY TEST, not a truthiness test: `FILES` inherits Object.prototype, so
    // `FILES["constructor"]` is `Object`, and without this guard `open("/dev/constructor")`
    // snapshots a plain object as the bytes and `read(2)` throws a TypeError out of a handler the
    // dispatcher does not wrap — two syscalls from an unprivileged process faulting the kernel
    // worker.
    if (!Object.prototype.hasOwnProperty.call(FILES, parts[0])) return null;
    const row = FILES[parts[0]];
    if (!row) return null;
    return {
      type: FILE, content: row.make(), mode: row.mode, volatile: row.volatile === true,
    };
  };

  const list = (rel) => (relParts(rel).length === 0 ? Object.keys(FILES) : null);

  // There is no `console` row: a window is created by `win_create`, not opened by path
  // (constraint 211).
  /* `null` IS THE ONE WRITABLE ROW. `cmd > /dev/null` is the most-used redirection a shell has, and
   * without a sink row it answers EROFS at the open. See the `sinks` note in
   * src/kernel/synth.mjs for why a sink is not a character device. */
  return new SynthFS({ name: "dev", lookup, list, mutErrno: "EROFS", sinks: ["null"] });
}
