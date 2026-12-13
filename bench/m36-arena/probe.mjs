/**
 * DOES `arena` IMPLEMENT OSTEP CHAPTER 17, OR ONLY DRAW SOMETHING THAT LOOKS LIKE IT?
 *
 * `src/bin/arena.mjs`' allocator, sequence, key reducer and renderer under plain Node, with no
 * browser and no kernel. That is possible because everything above `run` in that file is PURE —
 * which is itself one of the clauses below, and is the whole reason an allocation can cost the OS
 * nothing.
 *
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m36-arena/probe.mjs
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m36-arena/probe.mjs --controls
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m36-arena/probe.mjs \
 *       --control best-is-first
 *   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m36-arena/probe.mjs \
 *       --prove-failure
 *
 * The loader is `bench/m20-verbs/loader.mjs`, unchanged: a program in `src/bin/` imports
 * `/src/abi.mjs`, which Node resolves against the FILESYSTEM root. Rewriting that import into a
 * copy would test the copy.
 *
 * **THE CONTROL THAT MATTERS IS `best-is-first`.** A clause that only checks "a map was drawn" is
 * satisfied by any policy at all and verifies nothing, so the policy clauses here are asserted
 * AGAINST EACH OTHER — different offsets, different largest-free block, one refusing what the other
 * satisfies — and the control makes best fit behave as first fit so those four must go red while
 * the other thirty-odd hold. Every control declares the subset it moves; a control satisfied by any
 * failure verifies nothing, and one that takes the whole file down proves nothing about the clause
 * it claims to be about.
 *
 * §9 DRIVES `run` ITSELF against a stub process — the real `src/libos/std.mjs`, events built with
 * `src/abi.mjs`' own codecs — because everything else here is pure, which leaves that one function
 * as the only code whose defects nobody would meet without a browser. The stub is also the SYSCALL
 * METER: `opCalls: 0` is a constant the program publishes, and `recount-proc` is the control that
 * tells the reading from the claim.
 *
 * WHAT THIS CANNOT MEASURE. The window. `frameOps` is a pure function from a snapshot to a display
 * list, so the op COUNT and the time to build one are real figures here — but nothing below them
 * is: no kernel validation of the batch, no canvas, no compositor. The redraw figure is therefore
 * the PROGRAM's half of a frame and an upper bound on nothing. A browser run is owed.
 */
import {
  DL_MAX_OPS, DL_TEXT, MAX_INLINE, DLOP_BYTES, textOfOps,
  WEV_KEY, WEV_CLIENT, POLLIN, packKeyBytes, WKEY_RIGHT, WKEY_HOME, dprFixed,
} from "../../src/abi.mjs";
import * as std from "../../src/libos/std.mjs";
import { readFileSync, writeFileSync, mkdtempSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const PROGRAM = new URL("../../src/bin/arena.mjs", import.meta.url);
const REPO = new URL("../../", import.meta.url);
const repo = (rel) => join(new URL(REPO).pathname, rel);

/**
 * THE CONTROLS, AS SOURCE SUBSTITUTIONS over the module that ships — `scripts/check.py`'s
 * `_patch_tree` idiom and `bench/m28-upload/probe.mjs`' shape. A clause written against a
 * hand-copied reproduction tests the copy.
 *
 * Each patch MUST match exactly once, and each control MUST declare the clauses it moves. Both
 * halves are scored: the declared ones must go red AND everything else must hold.
 */
const CONTROLS = {
  "best-is-first": {
    why: "best fit is made to stop at the first block that fits, which is first fit. The policy "
       + "clauses must go red: they are the only ones asserted against another policy rather than "
       + "against a constant, and a map-was-drawn clause would not notice",
    patches: [{
      find: 'Object.freeze({ id: "best", label: "BEST-FIT", stopAtFirst: false, prefer: SMALLER, fromCursor: false }),',
      with: 'Object.freeze({ id: "best", label: "BEST-FIT", stopAtFirst: true, prefer: null, fromCursor: false }),',
    }],
    moves: [
      "first fit and best fit place the same request at different offsets",
      "best fit leaves a larger largest-free block than first fit",
      "first fit refuses a request best fit satisfies",
      "best fit scans more of the free list than first fit",
    ],
  },
  "no-coalesce": {
    why: "neither neighbour is merged on free, which is the hole that never closes. It must move "
       + "the coalescing clause and NOT the free-byte or invariant clauses: merging changes how "
       + "many blocks the free space is in and never how much of it there is",
    patches: [
      { find: "if (cur !== NIL && off + total === cur) {", with: "if (false) {" },
      { find: "if (prev !== NIL && prev + this.totalAt(prev) === off) {", with: "if (false) {" },
    ],
    moves: [
      "a free between two free neighbours merges both in one call",
    ],
  },
  "split-below-minimum": {
    why: "the split threshold drops from the smallest block to the alignment, so a split may leave "
       + "an 8-byte stub. That stub can never be handed out AND it breaks the self-describing walk, "
       + "which is what the threshold is for — so this control is the evidence that MIN_BLOCK is "
       + "load-bearing and not a tidy-up",
    patches: [{
      find: "if (pickTotal - want >= MIN_BLOCK) {",
      with: "if (pickTotal - want >= ALIGN) {",
    }],
    moves: [
      "a remainder below the smallest block is given to the caller instead of being split off",
      "...and the bytes the caller did not ask for are counted as slack",
      /* BOTH WALK-DERIVED INVARIANTS GO, and that is the control's point rather than its cost: the
         walk stops at the stub, so the totals no longer add up to the arena AND the two derivations
         of free space disagree. A stub below `MIN_BLOCK` does not merely waste 8 bytes, it makes
         the arena unreadable from offset 0. */
      "the walk is never broken",
      "the block totals add up to the arena, after every op of the workload",
      "the free list and the arena walk agree about free bytes, after every op",
    ],
  },
  "no-declaration": {
    why: "the frame does not carry the sentence that says this is not the kernel's memory. It must "
       + "move exactly the declaration clause and not the axes clause, because they are two "
       + "different claims drawn in two places",
    patches: [{
      find: "  const decl = DECL(w.bytes, view.pid);",
      with: "  const decl = [];",
    }],
    moves: [
      "the declaration is in the frame's own text",
    ],
  },
  "fixed-absence": {
    why: "the `/proc` line's tail becomes the conclusion rather than a reading of the listing — the "
       + "defect this program is most able to commit, since it would list a `maps` row and deny it "
       + "in the same sentence. It must move only the paired /proc clause: the line is unchanged in "
       + "the world that ships today, which is why one fixture is not enough to catch it",
    patches: [{
      find: "      + (sawMaps\n"
          + "        ? \"INCLUDING maps, so this view's premise no longer holds: re-read it\"\n"
          + '        : "and no maps, because there is no address space to describe"),',
      with: '      + "and no maps, because there is no address space to describe",',
    }],
    moves: [
      "the /proc line follows the listing rather than spelling the conclusion",
    ],
  },
  "recount-proc": {
    why: "the key branch re-reads `/proc` on every change. THE PUBLISHED `opCalls` STAYS 0 — it is a "
       + "constant in the account — so this is the control that shows the tally clause is a reading "
       + "and the field is not. It must move the tally and nothing else: three extra calls per "
       + "change cost the OS real work and change no figure the allocator computes",
    patches: [{
      find: "        if (r.changed) { publish(); paint(); }",
      with: "        if (r.changed) { std.listDir(env, `/proc/${env.pid}`); publish(); paint(); }",
    }],
    moves: [
      "the syscalls a driven run spends are the startup's, the window's, and one draw per change",
    ],
  },
};

const argv = process.argv.slice(2);
const wanted = argv.includes("--control") ? argv[argv.indexOf("--control") + 1] : null;
const PROVE = argv.includes("--prove-failure");
if (argv.includes("--controls")) {
  for (const [name, c] of Object.entries(CONTROLS)) {
    console.log(`${name}\n    ${c.why}\n    moves ${c.moves.length}: ${c.moves.join(" | ")}`);
  }
  process.exit(0);
}
if (wanted && !CONTROLS[wanted]) {
  console.error(`no control named ${JSON.stringify(wanted)}. `
    + `Have: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}

/** Import the module that ships, or a patched copy of it. The copy lands outside the tree and its
 *  `/src/abi.mjs` import is resolved by the loader hook, which is what makes a patched copy
 *  possible at all without rewriting the import. */
async function load(control) {
  if (!control) return import(PROGRAM.href);
  let src = readFileSync(PROGRAM, "utf8");
  for (const patch of control.patches) {
    const hits = src.split(patch.find).length - 1;
    if (hits !== 1) {
      console.error(`control patch matched ${hits} times, not once: `
        + `${JSON.stringify(patch.find)}`);
      process.exit(2);
    }
    src = src.replace(patch.find, patch.with);
  }
  const at = join(mkdtempSync(join(tmpdir(), "m36-arena-")), "arena.mjs");
  writeFileSync(at, src);
  return import(pathToFileURL(at).href);
}

/* ---- the clause ledger ------------------------------------------------------------------------ */

const clauses = [];
const clause = (name, got, want) => {
  clauses.push({ name, got, want, ok: JSON.stringify(got) === JSON.stringify(want) });
};
const clauseThat = (name, cond, detail) => {
  clauses.push({ name, ok: !!cond, got: cond ? undefined : detail, want: "true" });
};
const round = (x, places = 3) => Math.round(x * 10 ** places) / 10 ** places;

/** The text a frame actually carries, decoded out of its own `DL_TEXT` runs. Reading the ops back
 *  is the only way a clause about what a reader SEES can be about the frame rather than about a
 *  string this file also holds. */
function textsOf(ops) {
  const out = [];
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i].op !== DL_TEXT) continue;
    const got = textOfOps(ops, i);
    if (got) out.push(got.text);
  }
  return out;
}

/** A source file with its comments removed, so a token scan is about CODE. A prose mention of
 *  `std.docPathFor` in a header comment is not a capability. */
const codeOf = (text) => text
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .split("\n").map((l) => l.replace(/(^|[^:"'`\\])\/\/.*$/, "$1")).join("\n");

/* ---- the stub process, for §9 ----------------------------------------------------------------- */

const ENC = new TextEncoder();
const keyByte = (ch) => ({ type: WEV_KEY, mods: 0, ...packKeyBytes(ENC.encode(ch)), c: 0 });
const keySym = (sym) => ({ type: WEV_KEY, mods: 0, a: 0, b: 0, c: sym });
const clientEv = (w, h, dpr) => ({ type: WEV_CLIENT, mods: 0, a: w, b: h, c: dprFixed(dpr) });

/**
 * AN `env` JUST REAL ENOUGH TO RUN `run` IN, with the REAL `src/libos/std.mjs` behind it — the only
 * part of this program no other clause executes, and the only part whose defects are invisible until
 * a browser loads it. `bench/m33-fb/probe.mjs` drives `fbtest` the same way.
 *
 * It is a STUB AND NOT A GENTLER KERNEL (constraint 98): the events it feeds are the records
 * `decodeWinEvent` produces, built with `src/abi.mjs`' own `packKeyBytes` and `dprFixed`, so the
 * keysym/byte split and the 16.16 ratio are the ones the kernel would send. What it does NOT stand
 * for is the kernel's validation of a batch, which is why §6's op-budget clause is arithmetic over
 * `DL_MAX_OPS` rather than a draw that came back 0.
 *
 * `script` is a list of BATCHES, one per `win_read`. After the last one it feeds `q` for ever, so a
 * program that ignores a key cannot hang this probe — it fails the clause instead.
 *
 * **IT IS ALSO THE SYSCALL METER.** `log.calls` counts every entry a process has into the system,
 * which is what turns "an allocation costs the OS nothing" from an account field this program
 * SPELLS into a tally a clause can read. The published `opCalls: 0` cannot catch a call added later;
 * this can.
 */
function stubEnv({ argv, pid = 7, script = [], create = null,
  procEntries = ["cmdline", "fd", "stat", "status"] }) {
  const DIRFD = 9;
  const WINFD = 5;
  const calls = {
    write: 0, open: 0, readdir: 0, close: 0,
    create: 0, surface: 0, draw: 0, read: 0, destroy: 0, poll: 0,
  };
  const log = {
    out: "", err: "", created: [], surfaced: [], drawn: [], destroyed: [], listed: "", calls,
  };
  const batches = script.slice();
  const env = {
    argv, pid, std,
    write(fd, bytes) {
      calls.write += 1;
      const s = new TextDecoder().decode(bytes);
      if (fd === 2) log.err += s; else log.out += s;
      return bytes.length;
    },
    fs: {
      open(path) { calls.open += 1; log.listed = path; return DIRFD; },
      readdir(fd, cookie) {
        calls.readdir += 1;
        if (fd !== DIRFD) return -8;
        if (cookie) return { done: true, entries: [], cookie };
        return { done: false, entries: procEntries.map((name) => ({ name })), cookie: 1 };
      },
      close() { calls.close += 1; return 0; },
    },
    win: {
      create(spec) {
        calls.create += 1;
        if (create !== null) return create;
        log.created.push(spec);
        return { win: 3, fd: WINFD };
      },
      surface(fd, w, h) { calls.surface += 1; log.surfaced.push({ fd, w, h }); return 0; },
      // THE OPS THEMSELVES AND NOT A COUNT: a clause about what a reader sees has to be able to
      // decode the batch back, which is `textsOf`'s job.
      draw(fd, ops) { calls.draw += 1; log.drawn.push({ fd, n: ops.length, ops }); return 0; },
      read() {
        calls.read += 1;
        return batches.length ? batches.shift() : [keyByte("q")];
      },
      destroy(fd) { calls.destroy += 1; log.destroyed.push(fd); return 0; },
    },
    tty: {
      poll(pfds) { calls.poll += 1; return { fds: [{ fd: pfds[0].fd, revents: POLLIN }] }; },
    },
  };
  return { env, log };
}

/* ---- the clauses ------------------------------------------------------------------------------ */

function score(mod) {
  const {
    Arena, World, POLICIES, WORKLOAD, ARENA_METRICS, DECL, KEYS,
    KEY_DOC_ROWS, POINTER_DOC_ROWS, OPTION_DOC_ROWS,
    makeState, applyKey, frameOps, mapRuns,
  } = mod;
  const M = ARENA_METRICS;
  const byId = (id) => POLICIES.findIndex((p) => p.id === id);
  const FIRST = byId("first");
  const BEST = byId("best");

  /* ── §1 THE FORMAT AND THE INVARIANTS ──────────────────────────────────────────────────────── */

  const fresh = new Arena(M.DEFAULT_BYTES, POLICIES[FIRST]);
  const freshAudit = fresh.audit();
  clause("a fresh arena is one free block spanning all of it",
    { blocks: freshAudit.blocks, freeBlocks: freshAudit.freeBlocks,
      free: freshAudit.freeByList, largest: freshAudit.largest },
    { blocks: 1, freeBlocks: 1, free: M.DEFAULT_BYTES, largest: M.DEFAULT_BYTES });

  const world = new World({ bytes: M.DEFAULT_BYTES });
  world.append(WORKLOAD);

  /* THE INVARIANTS ARE CHECKED AFTER EVERY OP OF THE SEQUENCE AND FOR EVERY POLICY, not at the
     end: a walk that is broken at op 4 and healed by op 11 is a defect a final reading cannot
     see. The replay is what makes that affordable — `seek` rebuilds from zero, so the check runs
     over 4 x 11 states and costs microseconds. */
  const misaligned = [];
  const sumWrong = [];
  const disagreed = [];
  const broke = [];
  for (let n = 0; n <= WORKLOAD.length; n += 1) {
    world.seek(n);
    world.arenas.forEach((a, i) => {
      const audit = a.audit();
      const walk = a.blockList();
      for (const b of walk.blocks) {
        if (b.total % M.ALIGN !== 0 || b.total < M.MIN_BLOCK) {
          misaligned.push(`${POLICIES[i].id}@op${n}:${b.off}+${b.total}`);
        }
      }
      if (!audit.spansArena) sumWrong.push(`${POLICIES[i].id}@op${n}:${audit.sumTotals}`);
      if (!audit.listAgrees) {
        disagreed.push(`${POLICIES[i].id}@op${n}:walk=${audit.freeByWalk}/list=${audit.freeByList}`);
      }
      if (walk.broken >= 0) broke.push(`${POLICIES[i].id}@op${n}:${walk.broken}`);
    });
  }
  clause("every block total is a multiple of the alignment", misaligned.slice(0, 4), []);
  clause("the block totals add up to the arena, after every op of the workload",
    sumWrong.slice(0, 4), []);
  clause("the free list and the arena walk agree about free bytes, after every op",
    disagreed.slice(0, 4), []);
  clause("the walk is never broken", broke.slice(0, 4), []);

  world.seek(WORKLOAD.length);
  const fa = world.arenas[FIRST];
  const liveBlock = fa.blockList().blocks.find((b) => b.used);
  const holeBlock = fa.blockList().blocks.find((b) => !b.used);
  clause("a live block's header carries the magic and a free block's does not",
    { live: fa.magicAt(liveBlock.off) === M.MAGIC, hole: fa.magicAt(holeBlock.off) === M.MAGIC,
      liveUsed: fa.usedAt(liveBlock.off), holeUsed: fa.usedAt(holeBlock.off) },
    { live: true, hole: false, liveUsed: true, holeUsed: false });

  /* ── §2 SPLITTING ──────────────────────────────────────────────────────────────────────────── */

  const split1 = new Arena(M.DEFAULT_BYTES, POLICIES[FIRST]);
  const got1 = split1.alloc(1500);
  const after1 = split1.audit();
  clause("the first request splits the whole arena and the remainder is a free block",
    { off: got1.off, total: got1.total, split: got1.split, slack: got1.slack,
      freeBlocks: after1.freeBlocks, free: after1.freeByList },
    { off: 0, total: 1512, split: true, slack: 4,
      freeBlocks: 1, free: M.DEFAULT_BYTES - 1512 });

  /* THE SPLIT THRESHOLD, ON ITS OWN AND NOT THROUGH A POLICY. A request sized so the chosen block
     has exactly 8 bytes to spare — below `MIN_BLOCK` — must take the whole block. **Written over a
     single free block on purpose**: an earlier form asserted it on best fit's op-8 outcome, which
     made it a clause about best fit's PLACEMENT, and `--control best-is-first` moved it. A clause
     about a threshold must not be coupled to the policy that happened to reach it. */
  const split2 = new Arena(M.DEFAULT_BYTES, POLICIES[FIRST]);
  split2.alloc(1500);
  const snug = split2.alloc(M.DEFAULT_BYTES - 1512 - M.HDR - M.ALIGN);
  clause("a remainder below the smallest block is given to the caller instead of being split off",
    { split: snug.split, want: snug.want, total: snug.total,
      spare: snug.total - snug.want, freeBlocks: split2.audit().freeBlocks },
    { split: false, want: 2576, total: 2584, spare: 8, freeBlocks: 0 });
  clause("...and the bytes the caller did not ask for are counted as slack",
    { slack: snug.slack, arenaSlack: split2.stats.slackBytes },
    { slack: 8, arenaSlack: 12 });

  /* ── §3 COALESCING ─────────────────────────────────────────────────────────────────────────── */

  /* A HOLE BETWEEN TWO HOLES. Three blocks, free the outer two, then free the middle: one call
     merges both neighbours, which is the only shape that exercises both arms. */
  const co = new Arena(M.DEFAULT_BYTES, POLICIES[FIRST]);
  const a1 = co.alloc(100);
  const a2 = co.alloc(100);
  const a3 = co.alloc(100);
  co.alloc(100);
  co.free(a1.off);
  co.free(a3.off);
  const mid = co.free(a2.off);
  /* THE MERGED BLOCK'S OWN SIZE IS THE ASSERTION, not the block count: three 112-byte blocks
     become one 336-byte block at offset 0, and a count would also be satisfied by a list that
     dropped a node. The fourth allocation is still live, so the arena still has two free blocks —
     the merged run and the tail — which is the reading and not a shortfall. */
  const coAudit = co.audit();
  clause("a free between two free neighbours merges both in one call",
    { coalesced: mid.coalesced, mergedTotal: co.totalAt(a1.off),
      freeBlocks: coAudit.freeBlocks, largest: coAudit.largest },
    { coalesced: 2, mergedTotal: 336, freeBlocks: 2, largest: M.DEFAULT_BYTES - 448 });

  const df = new Arena(M.DEFAULT_BYTES, POLICIES[FIRST], false);
  const d1 = df.alloc(100);
  const d2 = df.alloc(100);
  const d3 = df.alloc(100);
  df.free(d1.off);
  df.free(d2.off);
  df.free(d3.off);
  const deferredAudit = df.audit();
  clause("deferred mode merges nothing on free",
    { freeBlocks: deferredAudit.freeBlocks, free: deferredAudit.freeByList },
    { freeBlocks: 4, free: M.DEFAULT_BYTES });
  const merged = df.coalesceAll();
  const afterMerge = df.audit();
  clause("...and coalescing afterwards merges them",
    { merged, freeBlocks: afterMerge.freeBlocks, largest: afterMerge.largest },
    { merged: 3, freeBlocks: 1, largest: M.DEFAULT_BYTES });
  clause("coalescing changes the block count and not the free bytes",
    { before: deferredAudit.freeByList, after: afterMerge.freeByList,
      blocksBefore: deferredAudit.freeBlocks, blocksAfter: afterMerge.freeBlocks },
    { before: M.DEFAULT_BYTES, after: M.DEFAULT_BYTES, blocksBefore: 4, blocksAfter: 1 });

  /* ── §4 THE POLICY COMPARISON — ASSERTED AGAINST EACH OTHER ────────────────────────────────── */

  world.seek(8);
  const place = world.outcomes[7];
  clause("first fit and best fit place the same request at different offsets",
    { same: place[FIRST].off === place[BEST].off,
      first: place[FIRST].off, best: place[BEST].off },
    { same: false, first: 0, best: 2632 });
  const largest8 = world.arenas.map((a) => a.audit().largest);
  clauseThat("best fit leaves a larger largest-free block than first fit",
    largest8[BEST] > largest8[FIRST],
    { first: largest8[FIRST], best: largest8[BEST] });

  /* THE CHAPTER'S ARGUMENT AS A MEASUREMENT. Op 9 is 1,450 bytes. First fit chopped the big block
     at op 8 and cannot serve it; best fit left that block alone and can. */
  world.seek(9);
  const op9 = world.outcomes[8];
  clause("first fit refuses a request best fit satisfies",
    { first: op9[FIRST].ok, best: op9[BEST].ok },
    { first: false, best: true });
  world.seek(8);
  const beforeRefusal = world.arenas[FIRST].audit();
  clause("...and the refusal happens with free space still in the arena",
    { free: beforeRefusal.freeByList, largest: beforeRefusal.largest,
      needed: M.HDR + M.roundUp(1450, M.ALIGN),
      fitsLess: beforeRefusal.largest < M.HDR + M.roundUp(1450, M.ALIGN) },
    { free: 1864, largest: 1408, needed: 1464, fitsLess: true });

  world.seek(WORKLOAD.length);
  const lists = world.arenas.map((a) => a.freeList().nodes.map((n) => `${n.off}+${n.total}`)
    .join(" "));
  clauseThat("the four policies do not all end with the same free list",
    new Set(lists).size > 1, { lists });
  const steps = world.arenas.map((a) => a.stats.scanSteps);
  clauseThat("best fit scans more of the free list than first fit",
    steps[BEST] > steps[FIRST], { first: steps[FIRST], best: steps[BEST] });

  /* ── §5 REFUSALS, EACH ASSERTED SEPARATELY ─────────────────────────────────────────────────── */

  const r1 = new Arena(M.DEFAULT_BYTES, POLICIES[FIRST]);
  const tooBig = r1.alloc(M.DEFAULT_BYTES);
  clause("a request larger than the arena is refused and says so",
    { ok: tooBig.ok, refused: tooBig.refused, saysArena: /whole arena/.test(tooBig.why) },
    { ok: false, refused: true, saysArena: true });

  const r2 = new Arena(1024, POLICIES[FIRST]);
  r2.alloc(400);
  const keep = r2.alloc(100);
  r2.alloc(400);
  r2.free(keep.off);
  const noRoom = r2.alloc(300);
  const r2audit = r2.audit();
  clause("a request no block holds is refused and the message carries the free bytes and the "
    + "largest block",
  { ok: noRoom.ok, refused: noRoom.refused,
    saysFree: noRoom.why.includes(`${r2audit.freeByList} B free`),
    saysLargest: noRoom.why.includes(`largest ${r2audit.largest} B`),
    freeWasLeft: r2audit.freeByList > 0 },
  { ok: false, refused: true, saysFree: true, saysLargest: true, freeWasLeft: true });

  clause("a request of zero bytes is refused",
    { ok: r1.alloc(0).ok, negative: r1.alloc(-8).ok, fractional: r1.alloc(1.5).ok },
    { ok: false, negative: false, fractional: false });

  const r3 = new Arena(M.DEFAULT_BYTES, POLICIES[FIRST]);
  const held = r3.alloc(100);
  /* THE MAGIC ARM NEEDS A HEADER THAT CLAIMS TO BE IN USE AND IS NOT ONE, which no sequence of
     allocations can produce — so the probe writes one. That is what a corruption IS, and
     `Arena.dv` is the arena's own view: a double that only pretended would be the gentler-fake
     defect constraint 98 names. `usedAt` is true here and `magicAt` is 0, which is the one state
     ch.17's magic field exists to catch. */
  r3.dv.setUint32(256, 32 | M.USED);
  clause("freeing an offset that is not a block is refused by name",
    { unaligned: /not a block offset/.test(r3.free(3).why || ""),
      pastEnd: /not a block offset/.test(r3.free(M.DEFAULT_BYTES).why || ""),
      alreadyFree: /already free/.test(r3.free(held.off + 8).why || ""),
      noMagic: /carries no magic/.test(r3.free(256).why || "") },
    { unaligned: true, pastEnd: true, alreadyFree: true, noMagic: true });
  r3.dv.setUint32(256, 0);
  r3.free(held.off);
  clause("freeing the same block twice is refused",
    { ok: r3.free(held.off).ok, why: /already free/.test(r3.free(held.off).why || "") },
    { ok: false, why: true });

  /* AN ID THAT ONE POLICY NEVER ALLOCATED. Op 9 is refused under first fit, so op 10's sibling
     `free #7` has nothing to free there — and that is reported per policy, which is the honest
     record of a refusal's consequence rather than a sequence error. */
  const idWorld = new World({ bytes: M.DEFAULT_BYTES });
  idWorld.append(WORKLOAD);
  idWorld.record({ verb: "free", id: 7 });
  const idRow = idWorld.outcomes[idWorld.cursor - 1];
  /* ASSERTED ON THE ARENA THAT REFUSED, and deliberately not on the one that did not: "and best
     fit still has it" is a clause about best fit's placement, which `--control best-is-first`
     moved. What this is about is that the outcome is PER POLICY and names the id. */
  clause("an id that is not live in this arena is reported per policy and not as a sequence error",
    { rows: idRow.length, absent: idRow[FIRST].absent === true,
      names: (idRow[FIRST].why || "").includes("#7"), threw: false },
    { rows: POLICIES.length, absent: true, names: true, threw: false });

  /* ── §6 WHAT IT COSTS THE OS ───────────────────────────────────────────────────────────────── */

  const src = readFileSync(PROGRAM, "utf8");
  const head = codeOf(src.slice(0, src.indexOf("export function run(env)")));
  const reaches = ["env.", "std.", "syscall", "postMessage", "Atomics", "SharedArrayBuffer",
    "fetch(", "importScripts"].filter((t) => head.includes(t));
  clauseThat("nothing above `run` reaches the system, so an allocation cannot cost a syscall",
    reaches.length === 0, { reaches, headLines: head.split("\n").length });

  /* AND NO KERNEL FILE KNOWS THIS PROGRAM EXISTS, except the one manifest row that mounts it. A
     mount row names a PATH; kernel code naming the program would mean the allocator had a kernel
     half, which is the claim this clause refuses. */
  const kernelHits = [];
  for (const f of readdirSync(repo("src/kernel"))) {
    /* COMMENTS STRIPPED FIRST, for the same reason the head scan above strips them: a comment
       SAYING where the allocator lives is the documentation working, and `providerfs.mjs`' own
       row carries three sentences of it. The claim is about code. */
    const text = codeOf(readFileSync(repo(join("src/kernel", f)), "utf8"));
    for (const m of text.matchAll(/^.*\barena\b.*$/gmi)) {
      if (/name: "(bin\/arena|doc\/arena\.txt)"/.test(m[0])) continue;
      kernelHits.push(`${f}: ${m[0].trim().slice(0, 70)}`);
    }
  }
  clause("no kernel file names this program except the manifest rows that mount it",
    kernelHits.slice(0, 4), []);

  /* THE OP BUDGET. A frame over `DL_MAX_OPS` does not draw partially — `winDraw` splits a batch
     and the kernel refuses one whose `DL_TEXT` header is parted from its data (constraint 293), so
     the window goes BLANK. The worst case is a maximally fragmented arena at the largest size in
     the widest window, which is what this builds rather than assumes. */
  const worst = makeState({ bytes: M.MAX_BYTES, req: 8 });
  const ww = worst.world;
  for (let i = 0; i < Math.floor(M.MAX_BYTES / M.MIN_BLOCK); i += 1) {
    ww.record({ verb: "alloc", size: 8 });
    if (!ww.outcomes[ww.cursor - 1][0].ok) break;
  }
  const worstAllocs = ww.allocsBefore(ww.cursor);
  for (let id = 1; id <= worstAllocs; id += 2) ww.record({ verb: "free", id });
  const frames = [[M.TABLE_W, M.DEFAULT_H, 1], [M.TABLE_W, M.DEFAULT_H, 2],
    [3840, 2160, 2], [1280, 760, 1]].map(([tw, vh, S]) => frameOps({
    state: worst, tableW: tw, viewH: vh, S,
    pid: 7, procEntries: ["fd"], procErrno: "", docPath: "/usr/doc/arena.txt",
  }).length);
  clauseThat("a frame is within the one-batch op budget, at the largest arena and the widest "
    + "window", Math.max(...frames) < DL_MAX_OPS, { frames, cap: DL_MAX_OPS });
  clause("the op budget is derived from the frame size and not written down",
    { cap: DL_MAX_OPS, derived: Math.floor(MAX_INLINE / DLOP_BYTES),
      colsDerived: M.MAP_COLS_MAX === Math.floor((DL_MAX_OPS - M.CHROME_OPS) / POLICIES.length) },
    { cap: DL_MAX_OPS, derived: DL_MAX_OPS, colsDerived: true });

  const defMap = mapRuns(world.arenas[FIRST].blockList().blocks,
    M.colsFor(M.TABLE_W), M.DEFAULT_BYTES);
  const bigMap = mapRuns(worst.world.arenas[FIRST].blockList().blocks,
    M.colsFor(M.TABLE_W), M.MAX_BYTES);
  clause("the map's resolution is published, and it hides nothing at the default arena size",
    { defaultExact: defMap.exact, defaultBytesPerCol: defMap.bytesPerCol <= M.MIN_BLOCK,
      largestExact: bigMap.exact,
      runsBounded: bigMap.runs.length <= M.colsFor(M.TABLE_W) },
    { defaultExact: true, defaultBytesPerCol: true, largestExact: false, runsBounded: true });

  /* ── §7 THE SHAPE OF THE COST ──────────────────────────────────────────────────────────────── */

  /* LINEAR PER CALL, AND QUADRATIC OVER A SEQUENCE OF FREES, measured in SCAN STEPS rather than in
     nanoseconds — a step count is the same on every machine, and the nanoseconds are published
     below. Two clauses rather than one, because the two halves have different shapes and a single
     "it is fast" clause would hide which. */
  const stepsForAllocs = (n) => {
    const a = new Arena(M.MAX_BYTES, POLICIES[FIRST]);
    for (let i = 0; i < n; i += 1) a.alloc(8);
    return a.stats.scanSteps;
  };
  const stepsForAlternateFrees = (n) => {
    const a = new Arena(M.MAX_BYTES, POLICIES[FIRST], true);
    const offs = [];
    for (let i = 0; i < n; i += 1) offs.push(a.alloc(8).off);
    const before = a.stats.scanSteps;
    for (let i = 0; i < offs.length; i += 2) a.free(offs[i]);
    return a.stats.scanSteps - before;
  };
  const allocRatio = stepsForAllocs(2000) / stepsForAllocs(1000);
  const freeRatio = stepsForAlternateFrees(2000) / stepsForAlternateFrees(1000);
  clauseThat("allocation is linear in the free list: twice the requests is about twice the scan",
    allocRatio > 1.8 && allocRatio < 2.2, { ratio: round(allocRatio) });
  clauseThat("a run of non-coalescing frees is quadratic: twice the frees is about four times the "
    + "scan", freeRatio > 3.2 && freeRatio < 4.8, { ratio: round(freeRatio) });

  /* ── §8 THE HONESTY ────────────────────────────────────────────────────────────────────────── */

  /* THE MAN PAGE'S KEYS TABLE AGAINST `KEYS`, BOTH WAYS. Constraint 380: a keystroke drawn for a
     reader is an interface, so it is derived where it is drawn and ASSERTED where it is
     documented. Parsing it and rendering it is not asserting it. */
  const docPath = repo("src/doc/arena.txt");
  const docText = existsSync(docPath) ? readFileSync(docPath, "utf8") : "";
  /* ONE SECTION AT A TIME, cut at the next heading. `scripts/check.py`'s `_doc_table_block` reads
     a page's first table to END OF FILE on purpose — it must not need to know what a heading is —
     but this clause is about two different tables, so it needs the boundary. The shape it looks
     for is the same one: a row is two spaces of indent, a label, and two or more spaces. */
  const section = (head) => {
    const at = docText.indexOf(`\n${head}\n`);
    if (at < 0) return "";
    const rest = docText.slice(at + head.length + 2);
    const end = rest.search(/\n[A-Z][A-Z ,'-]*\n\n/);
    return end < 0 ? rest : rest.slice(0, end);
  };
  const rowsOf = (text) => [...text.matchAll(/^ {2}(\S.*?)\s{2,}(\S.*)$/gm)]
    .map((m) => ({ key: m[1], what: m[2] }));
  const docKeys = rowsOf(section("KEYS"));
  const docOptions = rowsOf(section("OPTIONS"));
  const wantKeys = [...KEY_DOC_ROWS, ...POINTER_DOC_ROWS];
  clause("the man page's KEYS table names every bound key and every pointer gesture",
    wantKeys.map((r) => r.key).filter((k) => !docKeys.some((d) => d.key === k)), []);
  clause("...and every key it names is bound",
    docKeys.map((r) => r.key).filter((k) => !wantKeys.some((d) => d.key === k)), []);
  /* THE GLOSS TOO, AND NOT ONLY THE LABEL. Half these labels are single letters, so "the page has
     a row for `a`" is satisfied by almost any page; the whole row is the shortest thing that
     cannot be passed by accident, which is `_doc_flat`'s own argument in `scripts/check.py`. */
  const flat = (t) => t.split(/\s+/).join(" ");
  clause("...and the page's gloss for each is the table's own",
    wantKeys.filter((r) => !docKeys.some((d) => d.key === r.key && flat(d.what) === flat(r.what)))
      .map((r) => r.key), []);
  clause("the man page's OPTIONS table names every flag the program parses, with its own gloss",
    OPTION_DOC_ROWS.filter((r) => !docOptions
      .some((d) => d.key === r.key && flat(d.what) === flat(r.what))).map((r) => r.key), []);
  clause("...and every flag it names is parsed",
    docOptions.map((r) => r.key).filter((k) => !OPTION_DOC_ROWS.some((d) => d.key === k)), []);
  /* AND EVERY KEY IN THE TABLE IS ACTUALLY DISPATCHED. A row in the doc and a row in `KEYS` can
     agree while `applyKey` ignores it, which is the live-looking-button defect in text. */
  const unhandled = KEYS.filter((k) => k.key !== "0-9").filter((k) => {
    const s = makeState({});
    s.world.append(WORKLOAD);
    s.focus = 1;
    const r = applyKey(s, k.key, { paneRows: 8 });
    return !r.changed && !r.quit;
  }).map((k) => k.key);
  clause("every key in the table is dispatched by the reducer", unhandled, []);

  const frame = (() => {
    const s = makeState({});
    s.world.append(WORKLOAD);
    return frameOps({
      state: s, tableW: M.TABLE_W, viewH: M.DEFAULT_H, S: 2,
      pid: 7, procEntries: ["cmdline", "cwd", "environ", "fd", "status", "win"], procErrno: "",
      docPath: "/usr/doc/arena.txt",
    });
  })();
  const frameText = textsOf(frame);
  clause("the declaration is in the frame's own text",
    DECL(M.DEFAULT_BYTES, 7).filter((l) => !frameText.includes(l)), []);
  clauseThat("the two axes are in the frame's own text",
    frameText.some((t) => t.includes("partial") && t.includes("instrumented")),
    { lines: frameText.slice(0, 3) });
  clause("no line of the frame is clipped at the default window size",
    frameText.filter((t) => t.endsWith("...")), []);

  /* THE LESSON FILE. It is the corpus's half of the same two claims, so the two must agree — a
     page drawing `partial` over a file that says `live` would be two answers to one question. */
  const lessonPath = repo("src/lessons/free-space.txt");
  const lesson = existsSync(lessonPath) ? readFileSync(lessonPath, "utf8") : "";
  const headOf = (field) => {
    const m = lesson.match(new RegExp(`^${field}:\\s*(.*)$`, "m"));
    return m ? m[1].trim() : null;
  };
  clause("the lesson file declares the verdict and the honesty this program draws",
    { verdict: headOf("verdict"), honesty: headOf("honesty"),
      mounted: readFileSync(repo("src/kernel/providerfs.mjs"), "utf8")
        .includes('name: "lessons/free-space.txt"'),
      hardware: /on real hardware:/.test(lesson) },
    { verdict: "partial", honesty: "instrumented", mounted: true, hardware: true });

  /* EVERY PATH THE MAN PAGE NAMES MUST RESOLVE, which is constraint 380's first sighting: a lesson
     invited a reader to `cat` a path that did not exist. A `/usr/...` path is resolved through the
     manifest, because that is what decides whether a file reaches the OS at all. */
  const manifest = readFileSync(repo("src/kernel/providerfs.mjs"), "utf8");
  const badPaths = [];
  for (const m of docText.matchAll(/\/usr\/[\w./-]+/g)) {
    const rel = m[0].slice("/usr/".length).replace(/[.,)]$/, "");
    if (!manifest.includes(`name: "${rel}"`)) badPaths.push(m[0]);
  }
  for (const m of docText.matchAll(/\b(?:src|bench|scripts|docs|www)\/[\w./-]+/g)) {
    if (!existsSync(repo(m[0].replace(/[.,)]$/, "")))) badPaths.push(m[0]);
  }
  clause("every path the man page names exists", [...new Set(badPaths)].slice(0, 6), []);

  /* ── §9 `run` ITSELF, AGAINST A STUB PROCESS ───────────────────────────────────────────────────
   * Everything above is pure, which is what makes it measurable here — and it leaves `run` as the
   * one function no clause has executed. A typo in that function is a program that opens no window,
   * and the only reader who would ever see it is a reader with a browser. So it is driven: the real
   * `src/libos/std.mjs`, records built with `src/abi.mjs`' own codecs, and the argv a doc row
   * names. What this does NOT stand for is the kernel or the canvas — see the header. */

  const { run } = mod;
  const driven = stubEnv({
    argv: ["arena", "--workload"],
    script: [
      [clientEv(1520, 854, 2)],
      [keySym(WKEY_HOME)],
      [keySym(WKEY_RIGHT), keySym(WKEY_RIGHT)],
      [keyByte("a")],
      [keyByte("q")],
    ],
  });
  const ran = run(driven.env);
  clause("run opens one window, surfaces it, paints, and exits 0 when the reader presses q",
    { exit: ran.exit, why: ran.why, windows: driven.log.created.length,
      firstSurface: driven.log.surfaced[0], destroyed: driven.log.destroyed, keys: ran.keys,
      refusedKeys: ran.refusedKeys },
    { exit: 0, why: "the reader asked to quit", windows: 1,
      firstSurface: { fd: 5, w: M.TABLE_W, h: M.DEFAULT_H }, destroyed: [5], keys: 5,
      refusedKeys: 0 });
  /* ONE FRAME PER CHANGE AND NEVER ONE PER WAKE. Five keys arrive, four of them change something,
     and the client event re-surfaces — so six frames, and `q` is not one of them. A clause on
     `draws > 0` would pass for a program repainting on every poll, which is the cost this program
     claims not to have. */
  clause("a frame is drawn per change, and the keys are the real records",
    { draws: ran.draws, frames: driven.log.drawn.length, fds: [...new Set(driven.log.drawn.map((d) => d.fd))],
      ops: ran.ops, cursor: ran.cursor, allocs: ran.allocs },
    { draws: 6, frames: 6, fds: [5], ops: 3, cursor: 3, allocs: 3 });
  /* THE RESURFACE IS THE PAGE'S RATIO AND THE PROGRAM'S OWN READING OF IT, through `std.resurface`
     — so a program that laid out in device px would show it here as a dpr of 1. */
  clause("a client event re-asks for a surface at the box the page reported",
    { resurfaces: ran.resurfaces, refusedSurface: ran.refusedSurface, w: ran.clientW, h: ran.clientH,
      dpr: ran.dpr, asked: driven.log.surfaced[1] },
    { resurfaces: 1, refusedSurface: 0, w: 1520, h: 854, dpr: 2, asked: { fd: 5, w: 1520, h: 854 } });
  /* THE COST, PUBLISHED BY THE CODE THAT RAN rather than derived by this file. `startupCalls` is
     the one `/proc` listing — open, readdir, close — and `opCalls` is what an allocation, a free
     and a coalesce spent between them, which is the whole claim. */
  clause("the account a run returns says what it cost the OS",
    { opCalls: ran.opCalls, startupCalls: ran.startupCalls, listed: driven.log.listed,
      verdict: ran.verdict, honesty: ran.honesty, spansArena: ran.spansArena,
      listAgrees: ran.listAgrees, broken: ran.broken },
    { opCalls: 0, startupCalls: 3, listed: "/proc/7", verdict: "partial", honesty: "instrumented",
      spansArena: 1, listAgrees: 1, broken: -1 });
  /* ...AND THE TALLY, WHICH IS THE READING THE FIELD ABOVE CANNOT BE. `opCalls: 0` is a constant in
     that account: a call added to the key branch tomorrow would not move it. These are the stub's
     own counts of every entry this process made into the system over the whole run — three for the
     one `/proc` listing, one `win_create`, two `win_surface` (the scale-1 first ask and the page's
     ratio), one `win_read` per batch, one `win_destroy`, two `write`s of the startup lines, and ONE
     DRAW PER CHANGE. Eleven allocations, two frees, two coalesces and three replays happened in
     between and not one of them is here. */
  clause("the syscalls a driven run spends are the startup's, the window's, and one draw per change",
    driven.log.calls,
    { write: 2, open: 1, readdir: 2, close: 1,
      create: 1, surface: 2, draw: 6, read: 5, destroy: 1, poll: 5 });
  clause("a run says where the keys are, and the path it says resolves",
    { said: driven.log.out.includes(std.docPathFor("arena")),
      costs: driven.log.out.includes("0 syscalls"), stderr: driven.log.err,
      doc: existsSync(repo("src/doc/arena.txt")) },
    { said: true, costs: true, stderr: "", doc: true });

  /* THE ABSENCE IS A READING AND THE SENTENCE MUST FOLLOW IT. A `/proc` with a `maps` in it is the
     world this program's whole premise is about, and a fixed tail would list the row and deny it in
     the same line. Both worlds are asserted, because only the pair shows the tail is derived. */
  const procLineOf = (lg) => textsOf(lg.drawn[0].ops).find((t) => t.startsWith("/proc/")) || "";
  const noMaps = stubEnv({ argv: ["arena"] });
  const noMapsAcct = run(noMaps.env);
  const mapsRun = stubEnv({ argv: ["arena"], procEntries: ["cmdline", "fd", "maps", "stat"] });
  const mapsAcct = run(mapsRun.env);
  clause("the /proc line follows the listing rather than spelling the conclusion",
    { absentSays: procLineOf(noMaps.log), absentRead: noMapsAcct.hasMaps,
      presentSays: procLineOf(mapsRun.log), presentRead: mapsAcct.hasMaps },
    { absentSays: "/proc/7 names 4: cmdline fd stat status — and no maps, because there is no "
        + "address space to describe",
      absentRead: 0,
      presentSays: "/proc/7 names 4: cmdline fd maps stat — INCLUDING maps, so this view's premise "
        + "no longer holds: re-read it",
      presentRead: 1 });
  /* AND AN UNREADABLE LISTING IS SAID, not quietly replaced by the claim it was there to support. */
  const noProc = stubEnv({ argv: ["arena"] });
  noProc.env.fs.open = () => -44;
  const noProcAcct = run(noProc.env);
  clause("a /proc that cannot be read is reported by errno name, and the absence is not claimed",
    { says: procLineOf(noProc.log), errno: noProcAcct.procErrno, entries: noProcAcct.procEntries,
      exit: noProcAcct.exit },
    { says: "/proc/7: ENOENT — the listing could not be read, so the absence below is this "
        + "file's claim and not a reading",
      errno: "ENOENT", entries: "", exit: 0 });

  /* EVERY REFUSAL `run` OWNS, BY ITS OWN MESSAGE. A usage error that exits 0, or that opens a window
     first, is a program that half-ran — and the message is the only thing a reader gets, so it is
     asserted verbatim rather than counted. */
  const refusals = [
    { argv: ["arena", "--bytes", "7"], err: `arena: --bytes wants ${M.MIN_BYTES} to ${M.MAX_BYTES}\n` },
    { argv: ["arena", "--bytes", "abc"], err: "arena: --bytes wants a number\n" },
    { argv: ["arena", "--bytes", "100"], err: `arena: --bytes wants a multiple of ${M.ALIGN}\n` },
    { argv: ["arena", "--req", "0"], err: `arena: --req wants 1 to ${M.MAX_REQ}\n` },
    { argv: ["arena", "--policy", "nope"],
      err: `arena: --policy wants one of ${POLICIES.map((p) => p.id).join(", ")}\n` },
    { argv: ["arena", "-z"], err: "arena: unknown option -z\n" },
    { argv: ["arena", "-c", "0"], err: "arena: bad ceiling: 0\n" },
  ];
  clause("every bad argument is refused by name, with no window opened",
    refusals.map(({ argv }) => {
      const t = stubEnv({ argv });
      const r = run(t.env);
      return { argv: argv.slice(1).join(" "), exit: r.exit, err: t.log.err,
        windows: t.log.created.length };
    }),
    refusals.map(({ argv, err }) => ({ argv: argv.slice(1).join(" "), exit: std.EXIT_USAGE,
      err, windows: 0 })));

  /* A WINDOW THAT CANNOT BE HAD IS NAMED AND NOT DRAWN INTO. `win_create` answering `-ENOMEM` is
     the surface budget, and a program that painted anyway would be drawing to a fd it never got. */
  const noWin = stubEnv({ argv: ["arena"], create: -48 });
  const noWinAcct = run(noWin.env);
  clause("a refused window is reported by errno name, and nothing is drawn",
    { exit: noWinAcct.exit, why: noWinAcct.why, errno: noWinAcct.errno, draws: noWinAcct.draws,
      frames: noWin.log.drawn.length, destroyed: noWin.log.destroyed.length },
    { exit: 2, why: "win_create: ENOMEM", errno: 48, draws: 0, frames: 0, destroyed: 0 });

  return clauses;
}

/* ---- the measurements ------------------------------------------------------------------------- */

/**
 * THE FIGURES, AND THE MACHINE THEY WERE TAKEN ON. Published rather than asserted: a nanosecond
 * threshold on a shared machine is a flaky clause, and the SHAPE of the cost is asserted in §7
 * where it is machine-independent.
 *
 * Each number names what produced it. `warm` runs the body once before timing it, because the
 * first pass through a JIT-compiled loop is not the cost of the loop.
 */
function measure(mod) {
  const { Arena, World, POLICIES, WORKLOAD, ARENA_METRICS, makeState, frameOps } = mod;
  const M = ARENA_METRICS;
  const perOp = (build, run, n) => {
    run(build());
    const subject = build();
    const t0 = performance.now();
    run(subject);
    const ms = performance.now() - t0;
    return { ops: n, totalMs: round(ms, 3), nsPerOp: round((ms * 1e6) / n, 1) };
  };

  const N = 2000;
  const out = { machine: `node ${process.version} on ${process.platform}/${process.arch}`, ops: {} };

  for (const p of POLICIES) {
    const fill = () => new Arena(M.MAX_BYTES, p);
    out.ops[`alloc/${p.id} (fresh arena, 8 B each)`] = perOp(fill, (a) => {
      for (let i = 0; i < N; i += 1) a.alloc(8);
    }, N);
  }
  /* BEST FIT OVER A LONG FREE LIST, which is the figure that separates the policies: first fit
     stops at the first block and best fit cannot. The list is built by freeing every other block,
     so there is something to scan. */
  for (const p of POLICIES) {
    const build = () => {
      const a = new Arena(M.MAX_BYTES, p, true);
      const offs = [];
      for (let i = 0; i < N * 2; i += 1) offs.push(a.alloc(8).off);
      for (let i = 0; i < offs.length; i += 2) a.free(offs[i]);
      return a;
    };
    out.ops[`alloc/${p.id} (${N} holes in the list)`] = perOp(build, (a) => {
      for (let i = 0; i < N; i += 1) a.alloc(8);
    }, N);
  }
  const buildFull = () => {
    const a = new Arena(M.MAX_BYTES, POLICIES[0], true);
    a.offs = [];
    for (let i = 0; i < N * 2; i += 1) a.offs.push(a.alloc(8).off);
    return a;
  };
  out.ops["free (descending, coalescing every time)"] = perOp(buildFull, (a) => {
    for (let i = a.offs.length - 1; i >= 0; i -= 1) a.free(a.offs[i]);
  }, N * 2);
  out.ops["free (every other block, nothing coalesces)"] = perOp(buildFull, (a) => {
    for (let i = 0; i < a.offs.length; i += 2) a.free(a.offs[i]);
  }, N);
  const buildDeferred = () => {
    const a = new Arena(M.MAX_BYTES, POLICIES[0], false);
    const offs = [];
    for (let i = 0; i < N; i += 1) offs.push(a.alloc(8).off);
    for (const o of offs) a.free(o);
    return a;
  };
  out.ops["coalesceAll over a deferred list"] = perOp(buildDeferred, (a) => { a.coalesceAll(); }, N);

  /* THE REPLAY, which is what a keystroke costs: every arena is rebuilt from zero and the whole
     sequence re-applied, so this is the real cost of stepping the cursor. */
  const replayWorld = () => {
    const w = new World({ bytes: M.DEFAULT_BYTES });
    w.append(WORKLOAD);
    return w;
  };
  out.ops[`replay of the ${WORKLOAD.length}-op workload, all ${POLICIES.length} policies`] =
    perOp(replayWorld, (w) => { w.replay(WORKLOAD.length); }, 1);
  const longWorld = () => {
    const w = new World({ bytes: M.DEFAULT_BYTES });
    for (let i = 0; i < 20; i += 1) w.append(WORKLOAD);
    return w;
  };
  const longOps = longWorld().ops.length;
  out.ops[`replay of a ${longOps}-op sequence, all ${POLICIES.length} policies`] =
    perOp(longWorld, (w) => { w.replay(longOps); }, 1);

  /* THE REDRAW, AS THE PROGRAM'S HALF OF IT: building the display list. The kernel's validation,
     the canvas and the compositor are not here and are not claimed. */
  const frameState = (arenaBytes, fragment) => {
    const s = makeState({ bytes: arenaBytes, req: 8 });
    if (fragment) {
      const n = Math.floor(arenaBytes / M.MIN_BLOCK);
      for (let i = 0; i < n; i += 1) {
        s.world.record({ verb: "alloc", size: 8 });
        if (!s.world.outcomes[s.world.cursor - 1][0].ok) break;
      }
      const live = s.world.allocsBefore(s.world.cursor);
      for (let id = 1; id <= live; id += 2) s.world.record({ verb: "free", id });
    } else s.world.append(WORKLOAD);
    return s;
  };
  out.redraw = {};
  for (const [label, arenaBytes, fragment, tw, vh] of [
    ["default arena, the workload, 760x427", M.DEFAULT_BYTES, false, M.TABLE_W, M.DEFAULT_H],
    ["default arena, maximally fragmented, 760x427", M.DEFAULT_BYTES, true, M.TABLE_W, M.DEFAULT_H],
    ["largest arena, maximally fragmented, 3840x2160", M.MAX_BYTES, true, 3840, 2160],
  ]) {
    const s = frameState(arenaBytes, fragment);
    const view = {
      state: s, tableW: tw, viewH: vh, S: 2,
      pid: 7, procEntries: ["fd"], procErrno: "", docPath: "/usr/doc/arena.txt",
    };
    frameOps(view);
    const reps = 200;
    const t0 = performance.now();
    let ops = 0;
    for (let i = 0; i < reps; i += 1) ops = frameOps(view).length;
    const ms = performance.now() - t0;
    out.redraw[label] = {
      ops, cap: DL_MAX_OPS, msPerFrame: round(ms / reps, 4),
      framesPerSecond: Math.round(reps / (ms / 1000)),
    };
  }

  /* THE SCAN STEPS BEHIND THE NANOSECONDS, so the two can be read against each other. */
  out.scanSteps = {};
  for (const p of POLICIES) {
    const a = new Arena(M.MAX_BYTES, p, true);
    const offs = [];
    for (let i = 0; i < N * 2; i += 1) offs.push(a.alloc(8).off);
    for (let i = 0; i < offs.length; i += 2) a.free(offs[i]);
    const before = a.stats.scanSteps;
    for (let i = 0; i < N; i += 1) a.alloc(8);
    out.scanSteps[p.id] = { perAllocOver2000Holes: round((a.stats.scanSteps - before) / N, 1) };
  }
  return out;
}

/* ---- the run ---------------------------------------------------------------------------------- */

function report(rows, control) {
  let problems = 0;
  const byName = new Map(rows.map((c) => [c.name, c]));
  if (!control) {
    for (const c of rows) {
      console.log(`  [${c.ok ? " ok " : "FAIL"}] ${c.name}`
        + (c.ok ? "" : `\n          got  ${JSON.stringify(c.got)}`
          + `\n          want ${JSON.stringify(c.want)}`));
      if (!c.ok) problems += 1;
    }
    console.log(`${rows.length - problems} of ${rows.length} clause(s) as wanted`);
    return problems;
  }
  const declared = new Set(control.moves);
  for (const name of declared) {
    if (!byName.has(name)) {
      console.log(`  [BAD ] ${name} — declared by the control and not a clause in this file`);
      problems += 1;
    }
  }
  for (const c of rows) {
    const want = declared.has(c.name);
    const moved = !c.ok;
    const good = moved === want;
    console.log(`  [${good ? " ok " : "FAIL"}] ${moved ? "moved " : "held  "} ${c.name}`
      + (good ? "" : want ? "  — declared to MOVE and it held"
        : `  — not declared, got ${JSON.stringify(c.got)}`));
    if (!good) problems += 1;
  }
  console.log(`  ${declared.size} clause(s) declared to move, of ${rows.length}`);
  return problems;
}

if (PROVE) {
  /* EVERY CONTROL, IN ONE RUN. Exit 0 when every break landed and 1 when one did not, which is the
     opposite polarity to a normal run and is the point: a suite whose failure path has never fired
     has not been checked. */
  let problems = 0;
  for (const [name, control] of Object.entries(CONTROLS)) {
    const mod = await load(control);
    clauses.length = 0;
    console.log(`\n--- control ${name}\n    ${control.why}`);
    problems += report(score(mod), control);
  }
  console.log(problems
    ? `\nFAIL  the proof did not land: ${problems} problem(s)`
    : `\nPASS  ${Object.keys(CONTROLS).length} real breaks, each caught, each reddening only its `
      + "own clauses");
  process.exit(problems ? 1 : 0);
}

const mod = await load(CONTROLS[wanted]);
const rows = score(mod);
const control = CONTROLS[wanted] || null;
if (control) console.log(`control ${wanted}: ${control.why}`);
const problems = report(rows, control);
if (!control) {
  const m = measure(mod);
  console.log(`\nmeasured on ${m.machine}`);
  console.log(JSON.stringify(m, null, 2));
}
console.log(problems ? `${problems} problem(s)` : "ok");
process.exit(problems ? 1 : 0);
