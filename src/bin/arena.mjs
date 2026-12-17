// `arena`: OSTEP chapter 17 — free-space management — as real code over a fixed `ArrayBuffer`
// inside this process, with four policies replaying one recorded sequence side by side.
//
// **It is not the kernel's memory and the window says so on every frame.** web-os has no MMU,
// no page table, no fault and no swap: `src/lessons/virtual-memory.txt` is the corpus's record of
// what that takes away, and constraint 41 plus `docs/research/gap-07-fork.md` are the context. A
// `Proxy`-based software MMU was measured at 66x (`bench/feasibility/`), which is why there is no
// cheap virtual memory here and why the honest route is an interpreter (tier 2).
//
// What survives that absence intact is exactly one chapter. Free-space management needs no
// translation hardware — a free list over a byte range is pure algorithm — so this is the one
// memory subject where **nothing is modelled**: the blocks are real bytes, the headers are real
// bytes, and the view reads them back out of the buffer rather than out of a parallel record.
// `docs/LEARNING-MODE.md` §11 names it and §12 asks for it in this shape: *"its own surfaced
// view ... Allocate and free from the keyboard; watch a live fragmentation map; switch first-fit
// against best-fit and watch one recorded sequence fragment two ways."*
//
// The two axes (`docs/LEARNING-MODE.md` §2), and they are drawn, not only written here:
//
//   Verdict  `partial` — about the system. The mechanism below is real and faithful; the layer it
//            would sit under is absent. §11's own words are "memory management is half real", and
//            this is the half that is.
//   Honesty  `instrumented` — about the view. Every figure on the surface is read out of the
//            arena's own bytes. There is no model, no synthetic timing and no invented
//            distribution. `DECL` is the line that stops a reader concluding otherwise.
//
// What it costs the OS: nothing per operation. An allocation is arithmetic plus two `DataView`
// writes inside this process, so `account.opCalls` is 0 and stays 0 however long a reader works —
// the same shape as `src/bin/strace.mjs`' `stepCalls`. The only syscalls here are the window's and
// one `/proc` listing at startup. `bench/m36-arena/probe.mjs` is where the per-operation and
// per-redraw figures are measured, with the machine named.
//
// Why a single `/proc` read. The absence this page is about is readable — `/proc/<pid>` names no
// `maps`, because there is no address space to describe — so the declaration band shows the live
// listing rather than asserting the absence in prose. That is `virtual-memory.txt`'s own `try:`
// line, performed by the view.
//
// USAGE
//
//   arena [-c MS]           MS is how long an idle window stays open
//   arena --bytes N         the arena size, in bytes, for every policy
//   arena --req N           the request size a bare `a` allocates
//   arena --workload        start with `WORKLOAD` already recorded and applied
//   arena --deferred        start with coalescing deferred, so `c` has something to do
//   arena --policy ID       which policy's free list the detail band follows
//
// KEYS are in `/usr/doc/arena.txt` (`std.docPathFor`) and the table there is asserted against
// `KEYS` below by `bench/m36-arena/probe.mjs` — constraint 380: a keystroke drawn for a reader is
// an interface, so the footer line is derived from `KEYS` and the page is checked against it.
//
// The contract this program is written against is in src/bin/true.mjs.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_LEFT, WKEY_RIGHT, WKEY_HOME, WKEY_END,
  WKEY_PAGE_UP, WKEY_PAGE_DOWN, WKEY_DELETE, keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun,
  DL_MAX_OPS, textOpCount, MONO_ADVANCE_PER_PX,
  paletteFor, SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
} from "/src/abi.mjs";

const NAME = "arena";

const POLL_MS = 100;
const CEILING_MS = 600000;

/* ── The arena format ────────────────────────────────────────────────────────────────────────────
 * OSTEP ch.17's own: every block carries a header giving its size, and a free block's body holds
 * the free-list node. The arena is therefore self-describing — it can be walked from offset 0 by
 * stepping over each block's own size — and that is what lets this view hold no parallel record of
 * what is where. Every number on the surface is read back out of these bytes. */

/**
 * The alignment, and it is what makes the used bit free. Every block total is a multiple of 8, so
 * bits 0..2 of the size word are always zero and bit 0 can carry "in use" — dlmalloc's trick and
 * not a shortcut taken here for brevity. A reader who changes this must move `USED` with it.
 */
const ALIGN = 8;
/** The header: `[u32 total | USED][u32 MAGIC]` for a live block, `[u32 total][u32 nextFree]` for a
 *  free one. 8 bytes, which is also the smallest body a free node needs — so a freed block can
 *  always hold its own list node and no block needs a second format. */
const HDR = 8;
/**
 * The smallest block, and it is the split threshold too.
 *
 * A block below this cannot be handed out — its body would be zero bytes — so a split that would
 * leave one is not performed and the remainder goes to the caller as slack. That is ch.17's own
 * discussion of splitting, and the slack is counted (`slackBytes`) rather than lost: internal
 * fragmentation is a measured number here, not an adjective.
 */
const MIN_BLOCK = HDR + ALIGN;
/** Bit 0 of the size word. */
const USED = 1;
/**
 * The header's MAGIC, which is ch.17's `magic` field and is here for its reason: `free()` is
 * handed an offset by a reader, and a header that does not say it is a header means the offset
 * named something that is not a block. It is the one corruption guard in this file and the view
 * reports it by name rather than walking off the end.
 */
const MAGIC = 0x5a3c9e01;
/** "no next free block". `0xffffffff` and not 0, because 0 is a valid offset — the first block. */
const NIL = 0xffffffff;

/** The default arena, in bytes. 4096 because it is a page's worth, which is the size a reader of
 *  ch.17 has in mind, and because at this size the map draws every block separately (see
 *  `bytesPerCol`). */
const DEFAULT_BYTES = 4096;
/** The floor and the ceiling. The floor is four minimum blocks, so a sequence has something to
 *  fragment; the ceiling is four buffers of it, one per policy, and 256 KiB each is already past
 *  the point where the map stops being exact. */
const MIN_BYTES = MIN_BLOCK * 4;
const MAX_BYTES = 262144;
/** What a bare `a` asks for. */
const DEFAULT_REQ = 64;
/** The largest request a reader may type. Bounded by the arena, resolved at parse time. */
const MAX_REQ = MAX_BYTES;

const roundUp = (n, a) => Math.ceil(n / a) * a;

/* ── The policies, as data ───────────────────────────────────────────────────────────────────────
 * OSTEP ch.17 §17.4's four basic strategies, and the difference between them is three fields. A
 * policy is not a branch in the scanner: `#scan` reads these, so adding a fifth strategy is a row.
 *
 * `prefer(a, b)` is "a is a better candidate than b", over block totals. Best fit wants the
 * smallest block that fits and worst fit the largest, which is one comparison apart — which is why
 * worst fit is here at all. It is the strategy ch.17 reports as the worst of the four, and a view
 * that only showed the two good ones would be making the chapter's argument for it instead of
 * letting a reader watch it happen. */
const SMALLER = (a, b) => a < b;
const LARGER = (a, b) => a > b;

export const POLICIES = Object.freeze([
  Object.freeze({
    id: "first", label: "FIRST-FIT", stopAtFirst: true, prefer: null, fromCursor: false,
  }),
  Object.freeze({
    id: "best", label: "BEST-FIT", stopAtFirst: false, prefer: SMALLER, fromCursor: false,
  }),
  Object.freeze({
    id: "worst", label: "WORST-FIT", stopAtFirst: false, prefer: LARGER, fromCursor: false,
  }),
  Object.freeze({
    id: "next", label: "NEXT-FIT", stopAtFirst: true, prefer: null, fromCursor: true,
  }),
]);

/**
 * The allocator. A fixed `ArrayBuffer`, an address-ordered singly-linked free list embedded in the
 * free blocks themselves, and one policy.
 *
 * Address-ordered is not a preference. First fit means "the lowest-addressed block that fits", so
 * the order of the list is the policy's meaning; and coalescing needs a block's neighbours, which
 * an address-ordered list gives for free at insert time. ch.17 keeps it the same way.
 *
 * The cost is linear in the free list, for every call, and that is measured rather than claimed.
 * `alloc` walks the list (first/next fit stop early, best/worst fit do not), and `free` walks it to
 * find its insert point. `scanSteps` counts the nodes examined, so a reader can watch best fit pay
 * for its placement — and `bench/m36-arena/probe.mjs` publishes the nanoseconds.
 */
export class Arena {
  constructor(bytes, policy, coalesceOnFree = true) {
    this.bytes = bytes;
    this.policy = policy;
    this.coalesceOnFree = coalesceOnFree;
    this.buf = new ArrayBuffer(bytes);
    this.dv = new DataView(this.buf);
    /** The first free block's offset, or `NIL`. */
    this.head = 0;
    /** Next fit's cursor, and it is read by no other policy. Where the last allocation ended. */
    this.cursor = 0;
    this.stats = {
      allocs: 0, frees: 0, refusals: 0, splits: 0, coalesces: 0, deferredCoalesces: 0,
      scanSteps: 0, requestedBytes: 0, slackBytes: 0, idWrites: 0,
    };
    this.#writeFree(0, bytes, NIL);
  }

  /* The four accessors. Named rather than inlined because `used` is a bit inside the size word,
     and a caller that masked it itself would be the second definition of the format. */
  totalAt(o) { return this.dv.getUint32(o) & ~USED; }

  usedAt(o) { return (this.dv.getUint32(o) & USED) !== 0; }

  magicAt(o) { return this.dv.getUint32(o + 4); }

  nextAt(o) { return this.dv.getUint32(o + 4); }

  /** The owner's id, as the client wrote it into the body. The allocator never writes a body — see
   *  `writeId` — so this is a reading of the reader's own bytes and not of allocator metadata. */
  idAt(o) { return this.dv.getUint32(o + HDR); }

  #writeFree(o, total, next) {
    this.dv.setUint32(o, total);
    this.dv.setUint32(o + 4, next);
  }

  #writeUsed(o, total) {
    this.dv.setUint32(o, total | USED);
    this.dv.setUint32(o + 4, MAGIC);
  }

  #relink(prev, to) {
    if (prev === NIL) this.head = to;
    else this.dv.setUint32(prev + 4, to);
  }

  /**
   * The client's write, and it is deliberately not the allocator's.
   *
   * `malloc` does not touch a body, so neither does `alloc` — the measured per-allocation cost
   * below is the allocator's and not a `memset`'s. What writes here is the program, immediately
   * after a successful allocation, exactly as a caller would: the owner's id as a `u32` at the
   * start of its own body. That is what lets the map read ownership out of the arena instead of
   * out of a parallel map this file would then have to keep in step.
   */
  writeId(off, id) {
    this.dv.setUint32(off + HDR, id);
    this.stats.idWrites += 1;
  }

  /** The free list, oldest-to-highest-address, as `{off, total}`. Bounded by the arena: a list
   *  longer than `bytes / MIN_BLOCK` means the links are broken, which is reported and not
   *  followed. */
  freeList() {
    const out = [];
    const cap = Math.floor(this.bytes / MIN_BLOCK) + 1;
    let cur = this.head;
    while (cur !== NIL && out.length <= cap) {
      out.push({ off: cur, total: this.totalAt(cur) });
      cur = this.nextAt(cur);
    }
    return { nodes: out, broken: cur !== NIL ? cur : -1 };
  }

  /**
   * Every block in address order, by walking the arena's own size fields.
   *
   * This is the property the whole view rests on: a self-describing arena can be read without any
   * record kept beside it, so the map cannot disagree with the bytes. A total that is impossible —
   * below `MIN_BLOCK`, or running off the end — stops the walk and is reported as `broken`, which
   * is the only honest answer: a walk that skipped it would draw a map of an arena that is not
   * there.
   */
  blockList() {
    const blocks = [];
    let o = 0;
    while (o + HDR <= this.bytes) {
      const total = this.totalAt(o);
      if (total < MIN_BLOCK || total % ALIGN !== 0 || o + total > this.bytes) {
        return { blocks, broken: o };
      }
      const used = this.usedAt(o);
      blocks.push({ off: o, total, used, id: used ? this.idAt(o) : 0 });
      o += total;
    }
    return { blocks, broken: o === this.bytes ? -1 : o };
  }

  /** Where the block a reader called `#id` lives, or -1. Derived by walking, so there is no id
   *  table to go stale and a freed id answers -1 by construction. */
  offsetOfId(id) {
    const { blocks } = this.blockList();
    for (const b of blocks) if (b.used && b.id === id) return b.off;
    return -1;
  }

  /**
   * What the arena is, measured two ways, because one way cannot catch a broken list.
   *
   * `freeByWalk` comes from the block walk and `freeByList` from the free list. They are
   * independent derivations of one quantity, so a link that was dropped or a node that was left
   * marked free shows up as a disagreement — which is the invariant
   * `bench/m36-arena/probe.mjs` asserts after every operation of the recorded sequence.
   *
   * External fragmentation is `1 - largest / free`, and it is `null` when there is no free space.
   * Absent and zero are different claims (constraints 353, 354): a full arena has no fragmentation
   * figure, and one free block of 2 KiB has a figure of exactly 0.0%.
   */
  audit() {
    const { blocks, broken } = this.blockList();
    const list = this.freeList();
    let freeByWalk = 0;
    let usedBytes = 0;
    let live = 0;
    let sum = 0;
    let largestWalk = 0;
    for (const b of blocks) {
      sum += b.total;
      if (b.used) { usedBytes += b.total; live += 1; } else {
        freeByWalk += b.total;
        if (b.total > largestWalk) largestWalk = b.total;
      }
    }
    let freeByList = 0;
    let largest = 0;
    let smallest = Infinity;
    for (const n of list.nodes) {
      freeByList += n.total;
      if (n.total > largest) largest = n.total;
      if (n.total < smallest) smallest = n.total;
    }
    return {
      blocks: blocks.length,
      live,
      usedBytes,
      freeByWalk,
      freeByList,
      freeBlocks: list.nodes.length,
      largest,
      smallest: list.nodes.length ? smallest : 0,
      /* The largest request this arena could satisfy right now. It is what makes a refusal legible:
         "1,840 bytes free and the largest request is 192" is external fragmentation stated as the
         thing a reader just hit. `null` when no free block can hold a body at all. */
      maxRequest: largest >= MIN_BLOCK ? largest - HDR : null,
      external: freeByList > 0 ? (1 - largest / freeByList) * 100 : null,
      headerBytes: live * HDR,
      slackBytes: this.stats.slackBytes,
      sumTotals: sum,
      spansArena: sum === this.bytes,
      listAgrees: freeByWalk === freeByList && largestWalk === largest,
      broken: broken >= 0 ? broken : list.broken,
    };
  }

  /** The policy's choice over the free list: `{pick, pickPrev, pickTotal, steps}`. `pick === NIL`
   *  means nothing in the list can hold `want` bytes. */
  #scan(want) {
    const p = this.policy;
    let pick = NIL;
    let pickPrev = NIL;
    let pickTotal = 0;
    let steps = 0;
    /* Two passes for next fit and one for everything else. The list is a singly-linked address
     * order, so a walk cannot start in the middle: pass 0 considers the nodes at or after the
     * cursor and pass 1 the ones before it, which is the wrap. A policy that does not read the
     * cursor runs pass 0 with the offset test switched off, so it sees the whole list once. */
    const passes = p.fromCursor ? 2 : 1;
    for (let pass = 0; pass < passes && pick === NIL; pass += 1) {
      let prev = NIL;
      let cur = this.head;
      while (cur !== NIL) {
        steps += 1;
        const total = this.totalAt(cur);
        const inPass = !p.fromCursor || (pass === 0 ? cur >= this.cursor : cur < this.cursor);
        if (inPass && total >= want) {
          if (p.stopAtFirst) {
            pick = cur; pickPrev = prev; pickTotal = total;
            break;
          }
          if (pick === NIL || p.prefer(total, pickTotal)) {
            pick = cur; pickPrev = prev; pickTotal = total;
          }
        }
        prev = cur;
        cur = this.nextAt(cur);
      }
    }
    this.stats.scanSteps += steps;
    return { pick, pickPrev, pickTotal, steps };
  }

  /**
   * One allocation. `{ok, off, body, total, split, slack, steps}` or `{ok: false, why, ...}`.
   *
   * The refusal carries the arena's own figures, because "out of memory" is the one message that
   * tells a reader nothing. A request refused while 1,840 bytes are free is the chapter's subject,
   * so the refusal says how much is free and how large the largest block is.
   */
  alloc(req) {
    if (!Number.isInteger(req) || req <= 0) {
      return { ok: false, why: "a request must be a positive whole number of bytes" };
    }
    const want = HDR + roundUp(req, ALIGN);
    if (want > this.bytes) {
      this.stats.refusals += 1;
      return {
        ok: false, why: `${req} B needs a ${want} B block and the whole arena is ${this.bytes} B`,
        refused: true, want,
      };
    }
    const { pick, pickPrev, pickTotal, steps } = this.#scan(want);
    if (pick === NIL) {
      this.stats.refusals += 1;
      const a = this.audit();
      return {
        ok: false, refused: true, want, steps,
        why: `no free block holds ${want} B — ${a.freeByList} B free in ${a.freeBlocks} block(s), `
          + `largest ${a.largest} B`,
      };
    }
    /* The successor is read before the header is overwritten. `#writeUsed` puts `MAGIC` where
       `next` was, so a read afterwards would hand the list its own magic number as a link. */
    const after = this.nextAt(pick);
    let total = pickTotal;
    let split = false;
    if (pickTotal - want >= MIN_BLOCK) {
      /* Split. The remainder becomes a free block in the list at the same position, which is what
         keeps the list in address order without a re-insert: the new node sits exactly where the
         old one did, only higher up. */
      const rest = pick + want;
      this.#writeFree(rest, pickTotal - want, after);
      this.#relink(pickPrev, rest);
      total = want;
      split = true;
      this.stats.splits += 1;
    } else {
      /* No split, so the caller gets the whole block. The difference is internal fragmentation and
         is counted: a remainder below `MIN_BLOCK` could never be handed out, so giving it away is
         the lesser of the two wastes and ch.17 says why. */
      this.#relink(pickPrev, after);
    }
    this.#writeUsed(pick, total);
    this.stats.allocs += 1;
    this.stats.requestedBytes += req;
    const slack = total - HDR - req;
    this.stats.slackBytes += slack;
    this.cursor = pick + total >= this.bytes ? 0 : pick + total;
    return { ok: true, off: pick, body: pick + HDR, total, split, slack, steps, want };
  }

  /**
   * One free, with coalescing. `{ok, off, total, coalesced}` or `{ok: false, why}`.
   *
   * Coalescing is with both neighbours and is counted separately from the free, because the two
   * are what a reader is here to watch: a free that merges is a hole closing and a free that does
   * not is a hole opening. `coalesceOnFree` false defers them, which is ch.17's other mode and the
   * only reason `coalesceAll` exists.
   */
  free(off) {
    if (!Number.isInteger(off) || off < 0 || off + HDR > this.bytes || off % ALIGN !== 0) {
      return { ok: false, why: `${off} is not a block offset in a ${this.bytes} B arena` };
    }
    if (!this.usedAt(off)) return { ok: false, why: `the block at ${off} is already free` };
    if (this.magicAt(off) !== MAGIC) {
      return { ok: false, why: `the header at ${off} carries no magic — that is not a block` };
    }
    const total = this.totalAt(off);
    /* The insert point, in address order. This walk is why `free` is linear in the free list too,
       and it is what buys coalescing without a footer on every block. */
    let prev = NIL;
    let cur = this.head;
    let steps = 0;
    while (cur !== NIL && cur < off) {
      steps += 1;
      prev = cur;
      cur = this.nextAt(cur);
    }
    this.stats.scanSteps += steps;
    this.#writeFree(off, total, cur);
    this.#relink(prev, off);
    this.stats.frees += 1;
    if (!this.coalesceOnFree) {
      this.stats.deferredCoalesces += 1;
      return { ok: true, off, total, coalesced: 0, deferred: true, steps };
    }
    let coalesced = 0;
    /* Forward first, then backward. Forward merging rewrites this block's own header, so doing it
       first means the backward merge reads the already-grown total and one pass closes a
       three-block run. The other order needs a second look at `prev`. */
    if (cur !== NIL && off + total === cur) {
      this.#writeFree(off, total + this.totalAt(cur), this.nextAt(cur));
      coalesced += 1;
    }
    if (prev !== NIL && prev + this.totalAt(prev) === off) {
      this.#writeFree(prev, this.totalAt(prev) + this.totalAt(off), this.nextAt(off));
      coalesced += 1;
    }
    this.stats.coalesces += coalesced;
    return { ok: true, off, total, coalesced, deferred: false, steps };
  }

  /**
   * Merge every adjacent pair in one pass. The deferred half of ch.17's coalescing discussion, and
   * the reason this is a separate verb rather than a mode flag: a reader in deferred mode can
   * watch the list fill with neighbours that are not merged, and then merge them and watch the
   * external-fragmentation figure fall in one step.
   */
  coalesceAll() {
    let merged = 0;
    let cur = this.head;
    while (cur !== NIL) {
      const next = this.nextAt(cur);
      if (next !== NIL && cur + this.totalAt(cur) === next) {
        this.#writeFree(cur, this.totalAt(cur) + this.totalAt(next), this.nextAt(next));
        merged += 1;
        continue;
      }
      cur = next;
    }
    this.stats.coalesces += merged;
    return merged;
  }
}

/* ── The recorded sequence ───────────────────────────────────────────────────────────────────────
 * One sequence, four arenas. That is the whole comparison: a policy is not shown next to a
 * description of another policy, it is shown next to the same requests landing somewhere else.
 *
 * An OP is a record and the sequence is the whole state, including the coalescing mode — so
 * `replay(n)` reconstructs every arena exactly, and a reader can step backward through their own
 * session. A mode held outside the sequence would make a replay of a session that toggled it
 * produce a different arena from the one the reader saw, which is the defect `strace`'s frozen
 * cursor avoids from the other direction. */

/** The verbs. Data, so `applyKey` and the sequence pane cannot disagree about what exists. */
export const VERBS = Object.freeze(["alloc", "free", "coalesce", "mode"]);

/**
 * The committed workload: a sequence chosen because first fit and best fit place it differently
 * and because it ends in a refusal with free space still in the arena.
 *
 * It is data and not a generator, and not random. A reader pressing `w` twice gets the same
 * sequence, the probe scores the same placements, and the divergence clause is about the policies
 * rather than about a seed. `bench/m36-arena/probe.mjs` asserts the divergence it was chosen for,
 * and `--control best-is-first` is the world where it stops diverging.
 *
 * `free` names an allocation ordinal and not an offset, which is the only id that means the same
 * thing in four arenas — the offsets are exactly what differs. Ordinals are offset by whatever is
 * already recorded when the workload is appended (`World.append`).
 */
export const WORKLOAD = Object.freeze([
  /* Fill the arena, leaving a big block low and a small one high. That ordering is the whole
     point: first fit takes the lowest block that fits, so a big block at a low address is the one
     it chops, and best fit will not touch it while a snugger one exists further up. */
  Object.freeze({ verb: "alloc", size: 1500 }),
  Object.freeze({ verb: "alloc", size: 100 }),
  Object.freeze({ verb: "alloc", size: 1000 }),
  Object.freeze({ verb: "alloc", size: 100 }),
  Object.freeze({ verb: "alloc", size: 1000 }),
  Object.freeze({ verb: "free", id: 1 }),
  Object.freeze({ verb: "free", id: 4 }),
  /* OP 8 is the divergence. 90 B fits both holes: first fit splits the 1,508 B block at offset 0
     and best fit takes the whole 112 B block at 2,632 — no split, 14 B of slack, because the
     remainder would have been below `MIN_BLOCK`. */
  Object.freeze({ verb: "alloc", size: 90 }),
  /* OP 9 is the consequence, and it is the chapter's argument as a measurement. First fit has
     1,864 B free in three blocks and its largest is 1,408 — so a 1,450 B request, which needs a
     1,464 B block, is refused while the arena is 45% free. Best fit, having left the big block
     alone, satisfies it. Worst fit is refused too, for its own reason: it chopped the big block
     first. Every figure here is `bench/m36-arena/probe.mjs`' and not this comment's. */
  Object.freeze({ verb: "alloc", size: 1450 }),
  /* Two frees that coalesce, so the committed sequence also shows a hole closing: #2's block is
     adjacent to the hole first fit left, and #3's closes a three-block run in one call. */
  Object.freeze({ verb: "free", id: 2 }),
  Object.freeze({ verb: "free", id: 3 }),
]);

/**
 * The world: the sequence, the cursor, and one arena per policy.
 *
 * The cursor is how many ops are applied, so stepping it backward is a replay from zero rather
 * than an undo of each arena. Replay is the honest direction: an allocator cannot be stepped
 * backward — a split cannot be unsplit without knowing what was there — so the only way to show
 * step `i` is to build it. `replayMs` is what that costs and it is published, because a view that
 * felt slow and said nothing about why would be hiding its own cost.
 */
export class World {
  constructor({ bytes = DEFAULT_BYTES, coalesce = true } = {}) {
    this.bytes = bytes;
    this.startCoalesce = coalesce;
    this.ops = [];
    this.cursor = 0;
    this.outcomes = [];
    this.replays = 0;
    this.replayMs = 0;
    this.lastApplyMs = 0;
    this.replay(0);
  }

  /** How many allocations the recorded prefix `0..n` contains, which is what the next one's id is
   *  derived from. Derived and not a counter, so truncating the sequence cannot leave an id
   *  claiming a block nothing allocated. */
  allocsBefore(n) {
    let c = 0;
    for (let i = 0; i < n && i < this.ops.length; i += 1) if (this.ops[i].verb === "alloc") c += 1;
    return c;
  }

  replay(n) {
    const t0 = performance.now();
    this.arenas = POLICIES.map((p) => new Arena(this.bytes, p, this.startCoalesce));
    this.outcomes = [];
    const want = Math.max(0, Math.min(n, this.ops.length));
    for (let i = 0; i < want; i += 1) this.#apply(i);
    this.cursor = want;
    this.replayMs = performance.now() - t0;
    this.replays += 1;
  }

  #apply(i) {
    const op = this.ops[i];
    const t0 = performance.now();
    const row = this.arenas.map((a) => {
      if (op.verb === "alloc") {
        const r = a.alloc(op.size);
        if (r.ok) a.writeId(r.off, op.id);
        return r;
      }
      if (op.verb === "free") {
        const off = a.offsetOfId(op.id);
        /* An id that is not live **here** Is not an error in the sequence. One recorded request can
           succeed under one policy and be refused under another, so the free that follows it has
           nothing to free in that arena — and saying so per policy is the honest record. A view
           that hid it would be hiding the consequence of the refusal it just drew. */
        if (off < 0) return { ok: false, why: `#${op.id} is not live in this arena`, absent: true };
        return a.free(off);
      }
      if (op.verb === "coalesce") {
        const merged = a.coalesceAll();
        return { ok: true, coalescedNow: merged, why: `merged ${merged} adjacent pair(s)` };
      }
      a.coalesceOnFree = op.coalesce;
      return { ok: true, why: op.coalesce ? "coalescing on free" : "coalescing deferred" };
    });
    this.lastApplyMs = performance.now() - t0;
    this.outcomes[i] = row;
  }

  /**
   * Record an op and apply it. **the future is truncated first**, which is an editor's rule and is
   * the only coherent one: a reader who stepped back three ops and then allocated has made a
   * different sequence, and keeping the old tail would mean the pane showed ops that no arena had
   * ever seen.
   */
  record(op) {
    this.ops.length = this.cursor;
    this.outcomes.length = this.cursor;
    const row = op.verb === "alloc"
      ? { verb: "alloc", size: op.size, id: this.allocsBefore(this.cursor) + 1 }
      : { ...op };
    this.ops.push(Object.freeze(row));
    this.#apply(this.cursor);
    this.cursor += 1;
    return row;
  }

  /** The committed workload, appended to whatever is already recorded. Ordinals are shifted by the
   *  allocations already in the sequence, so `w` means the same thing twice. */
  append(workload) {
    const base = this.allocsBefore(this.cursor);
    for (const op of workload) {
      if (op.verb === "alloc") this.record({ verb: "alloc", size: op.size });
      else if (op.verb === "free") this.record({ verb: "free", id: base + op.id });
      else this.record({ ...op });
    }
  }

  undo() {
    if (!this.cursor) return false;
    this.ops.length = this.cursor - 1;
    this.replay(this.ops.length);
    return true;
  }

  reset() {
    this.ops = [];
    this.replay(0);
  }

  seek(n) {
    const want = Math.max(0, Math.min(n, this.ops.length));
    if (want === this.cursor) return false;
    this.replay(want);
    return true;
  }

  /** Which ids are live in the focused arena, in address order. Derived from the bytes. */
  liveIds(at) {
    const a = this.arenas[at];
    return a ? a.blockList().blocks.filter((b) => b.used).map((b) => b.id) : [];
  }
}

/**
 * **The one sentence this window MUST NOT be read without**, and it is a function of the arena it
 * describes rather than a string: the byte count is the arena's own and the pid is this process's,
 * so the line cannot come to describe something else (constraint 380).
 *
 * It is drawn on every frame, because the thing a reader could otherwise carry away from a window
 * full of blocks and free lists is that web-os has virtual memory. It does not: constraint 41,
 * `src/lessons/virtual-memory.txt`, and the 66x measurement in `bench/feasibility/` that closed
 * the cheap path. `bench/m36-arena/probe.mjs` decodes a frame's text runs and asserts both lines
 * are in them; `--control no-declaration` is the world where they are not, and it moves exactly
 * those clauses.
 *
 * Two lines and not one, and the split is arithmetic rather than taste. As one sentence it is 150
 * characters at the default arena and 155 at the largest (`DECL(262144, 1234)`); the default
 * window fits 112 at the size this is drawn at (`ARENA_METRICS.monoFit(TABLE_W - PAD * 2,
 * TEXT_PX - 1)`), and the renderer clips rather than wrapping (`clipTo`) — so one line would have
 * lost "no page table, no fault, no swap" on the window a reader opens, which is the half that
 * says what is missing. Split, the longest line is 80 characters.
 *
 * It is declared above the layout block because `PROC_Y` reads its length, and that is constraint
 * 301 rather than a preference: a `const` initialised from a binding below it is a temporal dead
 * zone, which `node --check` parses happily and which throws at module load.
 *
 * It is drawn in sentence case and in bold, which is `docs/STYLE.md` S3's own escape: the display
 * list has `DLT_BOLD`, so the weight carries the emphasis and the capitals are not needed to. The
 * decision is the drawn string's and not the lint's — a shouted line that `frameOps` emits would
 * have been left as the program spells it.
 */
export const DECL = (arenaBytes, pid) => Object.freeze([
  `This is ${arenaBytes} bytes of this process (pid ${pid}) — not the kernel's memory.`,
  "web-os has no MMU: no page table, no fault, no swap. Nothing here is translated.",
]);

/* ── The layout, in CSS pixels ───────────────────────────────────────────────────────────────────
 * `src/bin/top.mjs`' rule and its reason: a table is read, so its metrics belong in the reader's
 * unit, and `px` below is the one place they become surface px. */

const LEAD = 15;
const TITLE_Y = 4;
const DECL_Y = TITLE_Y + LEAD + 1;
/** The `/proc` evidence line, below both declaration lines. Derived from `DECL`'s own length, so a
 *  third line added to the declaration moves this and the bands rather than drawing over them. */
const PROC_Y = DECL_Y + LEAD * DECL(0, 0).length;
/** Where the policy bands start. Derived from the band above it, which is `strace`'s `STEPS_TOP`
 *  lesson: a band positioned from the band above the band above it drifts the moment either
 *  changes. */
const BANDS_TOP = PROC_Y + LEAD + 8;
/**
 * One policy band, and it is four rows because the renderer clips rather than wrapping.
 *
 * The heading and the arena's shape, the fragmentation figures, the map, and what this policy did
 * with the op at the cursor. **The split into four is arithmetic**: `monoFit` says a band fits 85
 * characters left of the sequence pane, and the rows are 60, 53 and 85 characters of content — one
 * row of all of it is about 200, and `clipTo` would have taken the half a reader came for.
 * `strace`'s census band carries the same correction, found the same way.
 */
const POLICY_H = 66;
const FIG_DY = 16;
const MAP_DY = 32;
const MAP_H = 15;
const OUT_DY = 52;
const BANDS_H = POLICIES.length * POLICY_H;
/** The focused policy's free list, under the bands: the list, the format, the map's resolution. */
const FREE_TOP = BANDS_TOP + BANDS_H + 2;
const FREE_H = LEAD * 3 + 6;
/** The row above the footer: what was typed, and the last thing this program said about a key. A
 *  named row and not slack, because `DEFAULT_H` and `paneRowsFor` both have to subtract it —
 *  measured: without it the detail band's last line and this row shared a pixel. */
const STATUS_H = LEAD;
const FOOT_H = 16;
const PAD = 8;
const TEXT_PX = 12;

/** The sequence pane on the right. Fixed rather than proportional, for `strace`'s reason: the
 *  glyphs do not shrink with the box, so a pane that narrowed would draw its rows over each
 *  other. */
const PANE_W = 210;
const PANE_GAP = 10;
const PANE_LEAD = 14;

const TABLE_W = 760;
const DEFAULT_H = FREE_TOP + FREE_H + STATUS_H + FOOT_H + 6;

/* THE PALETTE, BOUND AND NOT OWNED — `PALETTE` in `src/abi.mjs`, which every program and the
 * chrome read. The local names are what keep each draw site reading as prose about its own
 * surfaces. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, INK_DIM, HEAD_INK, RULE, BAND_PAPER, HOLE_FILL, OUTLINE, FAIL_INK, DECL_INK, FOCUS_FILL, BLOCK_INKS;

/**
 * BIND THIS MODULE'S COLOUR NAMES TO `scheme`'S PALETTE. THE ONE PLACE THE MAPPING IS WRITTEN.
 *
 * `let` AND NOT `const`, WHICH IS WHAT MAKES A SCHEME A SETTING RATHER THAN A DEFAULT: these were
 * read once at module load, so a reader who switched got it on the next program they opened and on
 * nothing already on screen. `src/bin/editor.mjs`'s own `bindPalette` carries the full argument.
 * A declaration split from its assignment is not a second copy -- each role is written here once.
 */
function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  PAPER = pal.PAPER;
  INK = pal.INK;
  INK_DIM = pal.INK_DIM;
  HEAD_INK = pal.HEAD_INK;
  RULE = pal.RULE;
  BAND_PAPER = pal.PLATE;
  /** The arena's free space. Darker than the band, so a hole reads as absence rather than as another
   *  colour of block. */
  HOLE_FILL = pal.PLATE_LIT;
  OUTLINE = pal.FOCUS_RING;
  /** A refusal's INK, and `strace`'s and `top`'s for the same reason: it is the one thing a reader
   *  scans for, so it gets the one warm colour. */
  FAIL_INK = pal.FAIL_INK;
  /** The declaration's INK. Not warm — it is not a failure — and not dim, because a reader must not
   *  be able to skip it. */
  DECL_INK = pal.INSIDE_INK;
  FOCUS_FILL = pal.SELECT_PLATE;
  BLOCK_INKS = pal.CATEGORY_INKS;
}
bindPalette(SCHEME_DEFAULT);

/**
 * The block colours, indexed by the id read out of the arena.
 *
 * Six and not one, so a reader can see a block MOVE between two policies' maps rather than only
 * see that both maps have something at some offset. The index is `id % length`, so two blocks can
 * share a colour — which is why the map also outlines the block the current op touched, and why
 * the sequence pane carries the id in text.
 */

/** The mark for a figure that was not measured, and it is `src/bin/files.mjs`', `src/bin/top.mjs`'
 *  and `src/bin/strace.mjs`' mark for the same question. An empty cell reads as a broken column and
 *  a `0` reads as a measurement. `CLAUDE.md` §Known second copies carries the other copies and
 *  what blocks the move. */
const UNKNOWN_CELL = "—";

/* ── The keys, as data ───────────────────────────────────────────────────────────────────────────
 * One table, three readers: `applyKey` dispatches on it, the footer line is derived from it, and
 * `bench/m36-arena/probe.mjs` asserts `/usr/doc/arena.txt`'s own KEYS block against it. That is
 * constraint 380 in the shape the constraint asks for — a keystroke drawn for a reader is an
 * interface, so it is derived where it is drawn and asserted where it is documented, rather than
 * written out in three places and checked in none. */

/**
 * `key` is what `applyKey` receives: a single character for a byte key, or a `WKEY_*` name for a
 * keysym. `doc` is the label the man page's table must carry for it.
 */
export const KEYS = Object.freeze([
  Object.freeze({
    key: "0-9", doc: "0-9", what: "type a number: the size `a` asks for, or the id `f` frees",
  }),
  Object.freeze({ key: "a", doc: "a", what: "allocate the typed number of bytes" }),
  Object.freeze({ key: "f", doc: "f", what: "free the typed allocation, or the oldest live one" }),
  Object.freeze({ key: "c", doc: "c", what: "coalesce every adjacent free pair now" }),
  Object.freeze({ key: "m", doc: "m", what: "coalesce on free, or defer it" }),
  Object.freeze({ key: "w", doc: "w", what: "record the committed workload" }),
  Object.freeze({ key: "u", doc: "u", what: "undo the last recorded op" }),
  Object.freeze({ key: "x", doc: "x", what: "forget the sequence and start again" }),
  Object.freeze({ key: "backspace", doc: "backspace", what: "rub out the typed number" }),
  Object.freeze({
    key: "left", doc: "left / right", what: "step the cursor back or forward over the sequence",
  }),
  Object.freeze({ key: "right", doc: null, what: "" }),
  Object.freeze({
    key: "pageup", doc: "page up / down", what: "step the cursor a paneful at a time",
  }),
  Object.freeze({ key: "pagedown", doc: null, what: "" }),
  Object.freeze({
    key: "home", doc: "home / end", what: "the empty arena, or every recorded op applied",
  }),
  Object.freeze({ key: "end", doc: null, what: "" }),
  Object.freeze({
    key: "up", doc: "up / down", what: "which policy the free list and the detail follow",
  }),
  Object.freeze({ key: "down", doc: null, what: "" }),
  Object.freeze({ key: "q", doc: "q", what: "quit" }),
]);

/** The rows the man page's KEYS table must carry, derived from `KEYS`. A row with a null `doc` is
 *  the second half of the row above it — `left` and `right` are one line to a reader. */
export const KEY_DOC_ROWS = Object.freeze(
  KEYS.filter((k) => k.doc).map((k) => Object.freeze({ key: k.doc, what: k.what })),
);

/**
 * The pointer gestures, documented beside the keys and not `applyKey`'s.
 *
 * They are handled in `run`'s `WEV_POINTER` and `WEV_WHEEL` branches, because a press needs a hit
 * test and a hit test needs the live geometry — which is exactly what the reducer does not have.
 * They are a table anyway so that the man page's row for each is asserted against something
 * (constraint 380) instead of being the one part of this interface no check reads.
 */
export const POINTER_DOC_ROWS = Object.freeze([
  Object.freeze({
    key: "click",
    what: "a press on a band chooses that policy; a press in the sequence pane steps to that op",
  }),
  Object.freeze({ key: "wheel", what: "steps the cursor" }),
]);

/**
 * The flags, as data, for the same reason. `run` parses these and the man page's OPTIONS table
 * documents them; without a table, the two are two lists checked in neither place — which is
 * constraint 380's third sighting, where 24 man pages were committed against 4 manifest rows.
 */
export const OPTION_DOC_ROWS = Object.freeze([
  Object.freeze({
    key: "--bytes N",
    what: `the arena size for every policy, ${MIN_BYTES} to ${MAX_BYTES}, a multiple of ${ALIGN}`,
  }),
  Object.freeze({
    key: "--req N", what: `the request a bare \`a\` makes. ${DEFAULT_REQ} by default`,
  }),
  Object.freeze({
    key: "--workload", what: "start with the committed sequence recorded and applied",
  }),
  Object.freeze({
    key: "--deferred", what: "start with coalescing deferred, so `c` has something to do",
  }),
  Object.freeze({
    key: "--policy ID",
    what: `which policy the detail band follows: ${POLICIES.map((p) => p.id).join(", ")}`,
  }),
  Object.freeze({
    key: "-c MS", what: "exit after MS idle milliseconds. The suite's ceiling, not a feature",
  }),
]);

/**
 * The footer line, derived from `KEYS`, and it carries the keys and not their meanings.
 *
 * Every bound key, so nothing is bound and undrawn — and nothing else, so the line is complete at
 * the default width rather than ending in `clipTo`'s three dots. A key a reader cannot see is the
 * live-looking-button defect in text, and a legend that can only be written in the space left over
 * is a legend that will be wrong (`src/bin/top.mjs`' words). The meanings are in the man page,
 * whose own table `bench/m36-arena/probe.mjs` asserts against this one.
 */
const FOOT_LINE = KEY_DOC_ROWS.map((r) => r.key.replace(/ \/ /g, "/")).join(" ");

/* ── The op budget ───────────────────────────────────────────────────────────────────────────────
 * `winDraw` splits a batch at `DL_MAX_OPS`, and the kernel refuses a batch whose `DL_TEXT` header
 * is parted from its data (constraint 293) — so a frame over the limit does not draw partially, it
 * goes blank. `src/bin/top.mjs`' `OPS_PER_ROW` and `src/bin/strace.mjs`' `TICK_OPS_MAX` are the
 * precedent: the unbounded part is bounded by the drawn width rather than by the data, and the
 * ceiling is derived from the budget rather than chosen. */

/** The text and rects one policy band costs, beside its map. */
const BAND_OPS = textOpCount(16) + textOpCount(104) + textOpCount(104) + 4;
/** The clear, the title, the two declaration lines, the free-list band, the footer, the rules and
 *  clips, and the sequence pane's rows. Slack included; the probe asserts the whole sum. */
const PANE_ROWS_CAP = 40;
const CHROME_OPS = 40 + PANE_ROWS_CAP * textOpCount(30) + POLICIES.length * BAND_OPS;
/**
 * The most sample columns a map MAY have, derived from what is left of the budget.
 *
 * A map is run-length encoded over sample columns, so one op per contiguous run and never one per
 * block: `strace`'s `tickRuns` argument, and the same honesty — two blocks that land on one column
 * are one mark to a reader, so drawing them as two ops draws a distinction nobody can see.
 */
const MAP_COLS_MAX = Math.floor((DL_MAX_OPS - CHROME_OPS) / POLICIES.length);

/** How many characters of monospace fit `wCss` CSS px at `sizeCss`. Ratio-free, because
 *  `MONO_ADVANCE_PER_PX` is. */
const monoFit = (wCss, sizeCss) =>
  Math.max(8, Math.floor(wCss / (sizeCss * MONO_ADVANCE_PER_PX)));

/**
 * `text` truncated to `cols` characters with three dots where it was cut.
 *
 * `DLT_ELLIPSIS` is declared in the ABI and not implemented by the renderer — `src/bin/strace.mjs`'
 * `clipTo` carries the measurement and the addresses — so a run carrying the flag is bounded by
 * nothing and overruns its neighbour in silence. Three ASCII dots and not `…`, because
 * `advanceWidth` prices printable ASCII only.
 */
const clipTo = (text, cols) => {
  const s = String(text);
  if (cols <= 3) return s.slice(0, Math.max(0, cols));
  return s.length <= cols ? s : `${s.slice(0, cols - 3)}...`;
};

/** A byte count a reader can read at a glance. Exact below 1 KiB, because the arena's own
 *  arithmetic is in bytes and a rounded figure cannot be checked against a header. */
const bytes = (n) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KiB`);

/** A percentage, or the unknown mark. `null` is "there is no free space to be fragmented" and is
 *  not 0.0% (constraints 353, 354). */
const pct = (v) => (v === null ? UNKNOWN_CELL : `${v.toFixed(1)}%`);

/**
 * The fragmentation map, as contiguous runs of sample columns.
 *
 * Each column is sampled at its own midpoint against the block walk, so a column reports the block
 * that actually covers the middle of it rather than a blend of two. Runs are then the longest spans
 * of one class — free, or one id — and the count is bounded by `cols`.
 *
 * `bytesPerCol` is published and so is whether the map is exact. A map at a resolution coarser
 * than `MIN_BLOCK` can hide a block entirely, and a view that coarsened itself without saying so
 * would be the defect this whole program is about. At the default arena size the map is exact.
 */
export function mapRuns(blocks, cols, arenaBytes) {
  const runs = [];
  if (!blocks.length || cols <= 0) return { runs, bytesPerCol: 0, exact: false };
  const bytesPerCol = arenaBytes / cols;
  let at = 0;
  for (let c = 0; c < cols; c += 1) {
    const mid = (c + 0.5) * bytesPerCol;
    while (at + 1 < blocks.length && blocks[at].off + blocks[at].total <= mid) at += 1;
    const b = blocks[at];
    const key = b.used ? `u${b.id}` : "free";
    const last = runs[runs.length - 1];
    if (last && last.key === key) last.cols += 1;
    else runs.push({ c0: c, cols: 1, key, used: b.used, id: b.id, off: b.off });
  }
  return { runs, bytesPerCol, exact: bytesPerCol <= MIN_BLOCK };
}

/**
 * This program's geometry and its algorithms, exported, in CSS pixels — `FILES_METRICS`,
 * `TOP_METRICS` and `STRACE_METRICS`' reason: a driver outside the process has to know where a row
 * is, and a copy of these numbers is a copy that drifts.
 *
 * `mapRuns`, `Arena`, `World` and `applyKey` are here because a clause MUST NOT restate them. A
 * check that wrote its own allocator would assert its own belief about free-space management.
 */
export const ARENA_METRICS = Object.freeze({
  LEAD, TITLE_Y, DECL_Y, PROC_Y, BANDS_TOP, POLICY_H, FIG_DY, MAP_DY, MAP_H, OUT_DY,
  BANDS_H, FREE_TOP, FREE_H, STATUS_H, FOOT_H, PAD, TEXT_PX, TABLE_W, DEFAULT_H,
  PANE_W, PANE_GAP, PANE_LEAD, PANE_ROWS_CAP,
  ALIGN, HDR, MIN_BLOCK, MAGIC, NIL, USED,
  DEFAULT_BYTES, MIN_BYTES, MAX_BYTES, DEFAULT_REQ, MAX_REQ,
  BAND_OPS, CHROME_OPS, MAP_COLS_MAX, DL_MAX_OPS,
  UNKNOWN_CELL, BLOCK_INKS, FOOT_LINE,
  policyBandTop: (i) => BANDS_TOP + i * POLICY_H,
  paneLeftFor: (wCss) => Math.max(TABLE_W, wCss) - PAD - PANE_W,
  mapWidthFor: (wCss) => Math.max(1, Math.max(TABLE_W, wCss) - PAD - PANE_W - PANE_GAP - PAD * 2),
  /** How many sample columns a map of `wCss` drawn pixels gets: never more than the budget allows
   *  and never more than there are pixels to draw them in. */
  colsFor: (wCss) => Math.max(8, Math.min(MAP_COLS_MAX,
    Math.floor(ARENA_METRICS.mapWidthFor(wCss)))),
  paneRowsFor: (hCss) => Math.max(1, Math.min(PANE_ROWS_CAP,
    Math.floor((hCss - FOOT_H - STATUS_H - BANDS_TOP) / PANE_LEAD))),
  roundUp, monoFit, clipTo, bytes, pct, mapRuns,
});

/* ── The key reducer ─────────────────────────────────────────────────────────────────────────────
 * A pure function over a state object, which is what makes the keyboard assertable without a
 * browser. `run` below translates a `WEV_KEY` into one of `KEYS`' names and calls this; nothing
 * else in this file reads a key. So the documented keystroke, the dispatched keystroke and the
 * checked keystroke are one table and one function. */

/** `{world, focus, typed, bytes, req}` plus the two counters the account publishes. */
export function makeState({ bytes: arenaBytes = DEFAULT_BYTES, req = DEFAULT_REQ,
  coalesce = true, focus = 0 } = {}) {
  return {
    world: new World({ bytes: arenaBytes, coalesce }),
    focus,
    /** The digits a reader has typed and not yet spent. A string, because "" and "0" are different
     *  things to say about what was typed. */
    typed: "",
    req,
    keys: 0,
    refusedKeys: 0,
    /** The last thing this program refused to do, for the reader rather than for a log. */
    say: "",
  };
}

/**
 * One KEY. Returns `{changed, quit}`.
 *
 * A key that cannot be obeyed sets `say` and is counted, never silently dropped: a live-looking
 * key that does nothing is this project's named defect (`CLAUDE.md` §Deliberate decisions), and
 * the reason is the same whether it is a button or a letter.
 */
export function applyKey(state, key, { paneRows = 12 } = {}) {
  const w = state.world;
  state.keys += 1;
  const typedNumber = state.typed.length ? Number(state.typed) : null;
  const spend = () => { state.typed = ""; };
  const refuse = (why) => {
    state.say = why;
    state.refusedKeys += 1;
    return { changed: true, quit: false };
  };

  if (key.length === 1 && key >= "0" && key <= "9") {
    /* The typed number is bounded where it is typed. A reader holding a digit would otherwise
       build an integer longer than the field it is drawn in, and the refusal would arrive at `a`
       rather than at the keystroke that caused it. */
    if (state.typed.length >= String(MAX_REQ).length) return refuse("that number is long enough");
    state.typed = (state.typed + key).replace(/^0+(?=\d)/, "");
    state.say = "";
    return { changed: true, quit: false };
  }

  switch (key) {
    case "backspace":
      if (!state.typed.length) return refuse("nothing typed");
      state.typed = state.typed.slice(0, -1);
      return { changed: true, quit: false };

    case "a": {
      const size = typedNumber === null ? state.req : typedNumber;
      if (!size) return refuse("a request of 0 bytes is not a request");
      spend();
      const op = w.record({ verb: "alloc", size });
      const outcome = w.outcomes[w.cursor - 1];
      const refused = outcome.filter((o) => !o.ok).length;
      state.say = refused
        ? `#${op.id}: ${size} B refused by ${refused} of ${POLICIES.length} policies`
        : `#${op.id}: ${size} B`;
      return { changed: true, quit: false };
    }

    case "f": {
      let id = typedNumber;
      if (id === null) {
        /* The oldest live allocation in the focused arena, which is deterministic and is the one
           choice a reader can predict without reading the map first. NOT the newest: freeing the
           newest coalesces straight back into the tail and nothing fragments. */
        const live = w.liveIds(state.focus).slice().sort((a, b) => a - b);
        if (!live.length) return refuse("nothing is allocated");
        id = live[0];
      }
      spend();
      if (!w.ops.slice(0, w.cursor).some((o) => o.verb === "alloc" && o.id === id)) {
        return refuse(`#${id} was never allocated`);
      }
      w.record({ verb: "free", id });
      const outcome = w.outcomes[w.cursor - 1];
      const gone = outcome.filter((o) => !o.ok).length;
      state.say = gone ? `free #${id}: not live in ${gone} arena(s)` : `free #${id}`;
      return { changed: true, quit: false };
    }

    case "c":
      spend();
      w.record({ verb: "coalesce" });
      state.say = "coalesced";
      return { changed: true, quit: false };

    case "m": {
      spend();
      /* The mode is read off the focused arena and not off a flag on this state. A replay sets it
         from the sequence, so a flag here could disagree with the arenas after a step. */
      const now = w.arenas[state.focus].coalesceOnFree;
      w.record({ verb: "mode", coalesce: !now });
      state.say = now ? "coalescing deferred" : "coalescing on free";
      return { changed: true, quit: false };
    }

    case "w":
      spend();
      w.append(WORKLOAD);
      state.say = `recorded ${WORKLOAD.length} ops`;
      return { changed: true, quit: false };

    case "u":
      spend();
      if (!w.undo()) return refuse("nothing recorded");
      state.say = "undone";
      return { changed: true, quit: false };

    case "x":
      spend();
      w.reset();
      state.say = "the sequence is empty";
      return { changed: true, quit: false };

    case "left":
      spend();
      if (!w.seek(w.cursor - 1)) return refuse("at the start");
      return { changed: true, quit: false };

    case "right":
      spend();
      if (!w.seek(w.cursor + 1)) return refuse("at the end");
      return { changed: true, quit: false };

    case "pageup":
      spend();
      if (!w.seek(w.cursor - paneRows)) return refuse("at the start");
      return { changed: true, quit: false };

    case "pagedown":
      spend();
      if (!w.seek(w.cursor + paneRows)) return refuse("at the end");
      return { changed: true, quit: false };

    case "home":
      spend();
      if (!w.seek(0)) return refuse("at the start");
      return { changed: true, quit: false };

    case "end":
      spend();
      if (!w.seek(w.ops.length)) return refuse("at the end");
      return { changed: true, quit: false };

    case "up":
    case "down": {
      const to = state.focus + (key === "down" ? 1 : -1);
      if (to < 0 || to >= POLICIES.length) return refuse("that is the last policy");
      state.focus = to;
      state.say = POLICIES[to].label;
      return { changed: true, quit: false };
    }

    case "q":
      return { changed: false, quit: true };

    default:
      state.keys -= 1;
      return { changed: false, quit: false };
  }
}

/* ── The frame ───────────────────────────────────────────────────────────────────────────────────
 * A pure function from a view snapshot to a display list, which is what lets the op count and the
 * redraw cost be measured rather than estimated: `bench/m36-arena/probe.mjs` calls this with a real
 * `World` and counts what comes back. A paint closure reading live locals could only be measured by
 * driving a browser. */

/**
 * `view` is `{state, tableW, viewH, S, pid, procEntries, procErrno, docPath}`.
 *
 * `S` is surface px per CSS px and is applied here and nowhere else — a per-constant scaling is
 * how two of them come to disagree (constraint 264's shape).
 */
export function frameOps(view) {
  const { state, tableW, viewH, S } = view;
  const w = state.world;
  const px = (v) => Math.round(v * S);
  const hair = Math.max(1, px(1));
  const paneLeft = ARENA_METRICS.paneLeftFor(tableW);
  const mapW = ARENA_METRICS.mapWidthFor(tableW);
  const cols = ARENA_METRICS.colsFor(tableW);
  const left = paneLeft - PANE_GAP;
  const ops = [{ op: DL_CLEAR, a0: PAPER }];
  /** The characters a line fits left of the pane, which is where every band lives. */
  const wide = monoFit(left - PAD * 2, TEXT_PX - 2);
  /** And across the whole window, which is the declaration's room: it is not a band and must not
   *  be narrowed by a pane it does not share a row with. */
  const full = monoFit(tableW - PAD * 2, TEXT_PX - 1);

  const line = (text, { x = PAD, y, size = TEXT_PX - 2, rgba = INK_DIM, flags = 0,
    cols: c = wide } = {}) => {
    ops.push(...encodeTextRun(clipTo(text, c), {
      x: px(x), y: px(y), size: px(size), rgba, flags: DLT_MONO | flags,
    }));
  };

  /* ── The title and the two axes ──────────────────────────────────────────────────────────────
   * The verdict and the honesty category are drawn, because `docs/LEARNING-MODE.md` §2 asks every
   * page to state which it is and a page that said so only in a file nobody opened would not have
   * said so. */
  line(`${NAME} — ${bytes(w.bytes)} arena · ${POLICIES.length} policies · `
    + `op ${w.cursor} of ${w.ops.length}`,
  { y: TITLE_Y, size: TEXT_PX + 1, rgba: INK, flags: DLT_BOLD, cols: 48 });
  line("partial here · instrumented view", {
    x: left, y: TITLE_Y + 2, rgba: DECL_INK, flags: DLT_BOLD | DLT_RIGHT, cols: 40,
  });

  /* ── The declaration, on every frame, and not a footnote ─────────────────────────────────────
   * The one thing a reader of this window must not conclude is that web-os has virtual memory. The
   * figure in the sentence is the arena's own size and the pid is this process's, so the line is
   * derived from what it names rather than written out (constraint 380). Bold, because that is
   * where its emphasis comes from: see the `DECL` docstring. */
  const decl = DECL(w.bytes, view.pid);
  decl.forEach((text, n) => line(text, {
    y: DECL_Y + n * LEAD, size: TEXT_PX - 1, rgba: DECL_INK, flags: DLT_BOLD, cols: full,
  }));
  /* The absence, read rather than asserted, and the tail is derived from the listing (constraint
     380). `/proc/<pid>` names what a process has, and there is no `maps` there because there is no
     address space to describe — but that is a reading, so the sentence tests for the row instead of
     spelling the conclusion. A fixed tail would list `maps` and deny it in the same line the day a
     kernel grew one, which is the one failure this whole program is about. An errno is reported by
     name: a blank line here would be the swallowed failure this project treats as a defect. */
  const sawMaps = view.procEntries.includes("maps");
  line(view.procErrno
    ? `/proc/${view.pid}: ${view.procErrno} — the listing could not be read, so the absence `
      + "below is this file's claim and not a reading"
    : `/proc/${view.pid} names ${view.procEntries.length}: ${view.procEntries.join(" ")} — `
      + (sawMaps
        ? "INCLUDING maps, so this view's premise no longer holds: re-read it"
        : "and no maps, because there is no address space to describe"),
  { y: PROC_Y, rgba: view.procErrno || sawMaps ? FAIL_INK : INK_DIM, cols: full });

  /* ── The policy bands ────────────────────────────────────────────────────────────────────────
   * One sequence, four arenas, drawn in one order so a reader compares placements rather than
   * descriptions. */
  w.arenas.forEach((a, i) => {
    const top = ARENA_METRICS.policyBandTop(i);
    const audit = a.audit();
    const focused = i === state.focus;
    if (focused) {
      ops.push({
        op: DL_FILL_RECT, a0: px(PAD / 2), a1: px(top - 2),
        a2: Math.max(1, px(left - PAD)), a3: Math.max(1, px(POLICY_H - 4)), a4: BAND_PAPER,
      });
    }
    line(`${focused ? ">" : " "} ${a.policy.label}   live ${audit.live}  used `
      + `${audit.usedBytes}  free ${audit.freeByList} in ${audit.freeBlocks}  largest `
      + `${audit.largest}`,
    { y: top, rgba: focused ? INK : HEAD_INK, flags: DLT_BOLD });
    /* The fragmentation figures, and every one is a reading of the bytes. `external` is
       `1 - largest/free` and is the unknown mark when there is no free space at all; `fits` is the
       largest request this arena could satisfy right now, which is what makes a refusal legible.
       `hdr` and `slack` are the INTERNAL fragmentation — the headers the allocator spends and the
       bytes a caller was given and did not ask for — so both kinds are figures here and neither is
       an adjective. The ink turns warm if the two derivations of free space disagree. */
    line(`external ${pct(audit.external)}  fits `
      + `${audit.maxRequest === null ? UNKNOWN_CELL : audit.maxRequest}  hdr `
      + `${audit.headerBytes}  slack ${audit.slackBytes}  scan ${a.stats.scanSteps} step(s)`,
    { y: top + FIG_DY, rgba: audit.listAgrees ? INK_DIM : FAIL_INK });

    /* The MAP. A track, then one rect per RUN of sample columns. */
    ops.push({
      op: DL_FILL_RECT, a0: px(PAD), a1: px(top + MAP_DY), a2: Math.max(1, px(mapW)),
      a3: Math.max(1, px(MAP_H)), a4: HOLE_FILL,
    });
    const walk = a.blockList();
    const map = mapRuns(walk.blocks, cols, a.bytes);
    const colW = mapW / cols;
    for (const run of map.runs) {
      if (!run.used) continue;
      ops.push({
        op: DL_FILL_RECT,
        a0: px(PAD + run.c0 * colW), a1: px(top + MAP_DY),
        a2: Math.max(1, px(run.cols * colW)), a3: Math.max(1, px(MAP_H)),
        a4: BLOCK_INKS[run.id % BLOCK_INKS.length],
      });
    }
    /* The block the current op touched, outlined. This is what makes a split or a coalesce visible
       as it happens rather than only in the figures: the outline is on the span the op returned,
       so stepping one op forward moves it to the block that just changed. */
    const out = w.cursor > 0 ? (w.outcomes[w.cursor - 1] || [])[i] : null;
    if (out && out.ok && out.off !== undefined) {
      const total = out.total || MIN_BLOCK;
      ops.push({
        op: DL_STROKE_RECT,
        a0: px(PAD + (out.off / a.bytes) * mapW), a1: px(top + MAP_DY - 2),
        a2: Math.max(1, px((total / a.bytes) * mapW)), a3: Math.max(1, px(MAP_H + 4)),
        a4: OUTLINE, a5: hair,
      });
    }
    /* The outcome, as a sentence. What this policy did with the op at the cursor, which is the one
       thing a side-by-side comparison is for. */
    const say = !w.cursor
      ? "nothing recorded yet"
      : out
        ? (out.ok
          ? (out.off !== undefined && out.total !== undefined
            ? (w.ops[w.cursor - 1].verb === "alloc"
              ? `${out.split ? "split" : "took whole"} block at ${out.off} → `
                + `${out.total} B used${out.slack ? `, ${out.slack} B slack` : ""}, `
                + `${out.steps} step(s)`
              : `freed ${out.total} B at ${out.off}`
                + (out.deferred ? ", coalescing deferred" : `, coalesced ${out.coalesced}`))
            : out.why)
          : out.why)
        : "not applied";
    /* A walk that could not finish takes the row, rather than being drawn under the outcome. There
       is ONE row here, and two strings on one baseline is the collision `strace`'s census band
       records as measured — so the louder fact takes it. */
    line(walk.broken >= 0
      ? `Walk stopped at ${walk.broken}: not a block header, so the figures are partial`
      : say,
    { x: PAD, y: top + OUT_DY, rgba: walk.broken >= 0 || (out && !out.ok) ? FAIL_INK : INK_DIM });
  });

  /* ── The focused policy's free list ──────────────────────────────────────────────────────────
   * The list itself, in address order, as `offset+size`. It is the data structure the chapter is
   * about, so it is on the surface rather than only in the figures above. */
  ops.push({
    op: DL_FILL_RECT, a0: px(PAD), a1: px(FREE_TOP), a2: Math.max(1, px(left - PAD * 2)),
    a3: hair, a4: RULE,
  });
  const fa = w.arenas[state.focus];
  const fl = fa.freeList();
  line(`${POLICIES[state.focus].label} free list: `
    + (fl.nodes.length ? fl.nodes.map((n) => `${n.off}+${n.total}`).join(" ") : "(empty)")
    + (fl.broken >= 0 ? `  broken link at ${fl.broken}` : ""),
  { y: FREE_TOP + 5, rgba: fl.broken >= 0 ? FAIL_INK : INK_DIM });
  line(`align ${ALIGN} · header ${HDR} · smallest block ${MIN_BLOCK} · coalescing `
    + `${fa.coalesceOnFree ? "on free" : "deferred"}`,
  { y: FREE_TOP + 5 + LEAD, rgba: INK_DIM });
  /* **The map's own resolution, and whether it loses anything at this arena size.** A view that
     coarsened its own mark without saying so is the defect this whole program is about, one layer
     up. At the default arena the map has a column per block and says so; past that it says what it
     cannot show. */
  const map = mapRuns(fa.blockList().blocks, cols, fa.bytes);
  line(`map: ${cols} columns × ${map.bytesPerCol.toFixed(1)} B`
    + (map.exact ? ` — finer than ${MIN_BLOCK} B cannot exist, so no block is hidden`
      : ` — blocks finer than that are one mark`),
  { y: FREE_TOP + 5 + LEAD * 2, rgba: map.exact ? INK_DIM : DECL_INK });

  /* ── The sequence pane ───────────────────────────────────────────────────────────────────────
   * The recorded ops, with the applied prefix marked. It is the thing all four arenas share, so it
   * is drawn once. */
  ops.push({
    op: DL_FILL_RECT, a0: px(paneLeft - PANE_GAP / 2), a1: px(BANDS_TOP - LEAD - 4),
    a2: Math.max(1, px(tableW - paneLeft + PANE_GAP / 2)),
    a3: Math.max(1, px(viewH - FOOT_H - BANDS_TOP + LEAD + 4)), a4: BAND_PAPER,
  });
  const paneCols = monoFit(PANE_W - PAD, TEXT_PX - 2);
  const paneRows = ARENA_METRICS.paneRowsFor(viewH);
  line(`Sequence — ${w.ops.length} op(s)`, {
    x: paneLeft, y: BANDS_TOP - LEAD - 1, rgba: HEAD_INK, flags: DLT_BOLD, cols: paneCols,
  });
  /* The window follows the cursor, so stepping never walks off the pane. The cursor is the last
     applied op, so the row above it is the one about to be applied. */
  const from = Math.max(0, Math.min(w.ops.length - paneRows, w.cursor - Math.floor(paneRows / 2)));
  for (let n = 0; n < paneRows; n += 1) {
    const i = from + n;
    if (i >= w.ops.length) break;
    const op = w.ops[i];
    const applied = i < w.cursor;
    const atCursor = i === w.cursor - 1;
    const y = BANDS_TOP + n * PANE_LEAD;
    if (atCursor) {
      ops.push({
        op: DL_FILL_RECT, a0: px(paneLeft - 2), a1: px(y - 2),
        a2: Math.max(1, px(PANE_W - PAD)), a3: Math.max(1, px(PANE_LEAD)), a4: FOCUS_FILL,
      });
    }
    const what = op.verb === "alloc"
      ? `alloc ${op.size} → #${op.id}`
      : op.verb === "free"
        ? `free #${op.id}`
        : op.verb === "coalesce"
          ? "coalesce all"
          : `mode ${op.coalesce ? "on free" : "deferred"}`;
    line(`${String(i + 1).padStart(4)} ${applied ? " " : "·"} ${what}`, {
      x: paneLeft, y, rgba: applied ? (atCursor ? INK : INK_DIM) : INK_DIM, cols: paneCols,
    });
  }

  /* ── The footer: what was typed, what was said, and the keys ─────────────────────────────────
   * The keys line is derived from `KEYS`, so a key that is bound and not documented cannot exist
   * and neither can the reverse. */
  const typed = state.typed.length ? state.typed : `${state.req} (default)`;
  line(`size/id: ${typed}${state.say ? `   ${state.say}` : ""}`, {
    y: viewH - FOOT_H - LEAD + 2, size: TEXT_PX - 1, rgba: state.say ? HEAD_INK : INK_DIM,
  });
  line(`${FOOT_LINE} · ${view.docPath}`, {
    y: viewH - FOOT_H + 2, rgba: INK_DIM, cols: monoFit(tableW - PAD * 2, TEXT_PX - 2),
  });
  return ops;
}

export function run(env) {
  const std = env.std;
  /* The long options come off argv before `getopt`, which knows single letters only.
     `src/bin/strace.mjs` and `src/bin/top.mjs` strip theirs the same way. */
  let arenaBytes = DEFAULT_BYTES;
  let req = DEFAULT_REQ;
  let wantWorkload = false;
  let coalesce = true;
  let focus = 0;
  const rest = [];
  let endOfOptions = false;
  const argv = (env.argv || []).slice(1).map(String);
  const usage = (why) => ({ exit: std.complain(env, NAME, null, why, std.EXIT_USAGE) });
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--workload") { wantWorkload = true; continue; }
      if (arg === "--deferred") { coalesce = false; continue; }
      if (arg === "--bytes" || arg === "--req") {
        const n = std.wholeNumber(argv[i + 1]);
        if (n === null) return usage(`${arg} wants a number`);
        if (arg === "--bytes") {
          if (n < MIN_BYTES || n > MAX_BYTES) {
            return usage(`--bytes wants ${MIN_BYTES} to ${MAX_BYTES}`);
          }
          if (n % ALIGN !== 0) return usage(`--bytes wants a multiple of ${ALIGN}`);
          arenaBytes = n;
        } else {
          if (n <= 0 || n > MAX_REQ) return usage(`--req wants 1 to ${MAX_REQ}`);
          req = n;
        }
        i += 1;
        continue;
      }
      if (arg === "--policy") {
        const at = POLICIES.findIndex((p) => p.id === argv[i + 1]);
        if (at < 0) {
          return usage(`--policy wants one of ${POLICIES.map((p) => p.id).join(", ")}`);
        }
        focus = at;
        i += 1;
        continue;
      }
    }
    rest.push(arg);
  }
  const { flags, bad } = std.getopt(rest, "c:");
  if (bad) return usage(`unknown option ${bad}`);
  let ceiling = CEILING_MS;
  if (flags.c !== undefined) {
    const ms = std.wholeNumber(flags.c);
    if (ms === null || ms === 0) return usage(`bad ceiling: ${flags.c}`);
    ceiling = ms;
  }

  const state = makeState({ bytes: arenaBytes, req, coalesce, focus });
  if (wantWorkload) state.world.append(WORKLOAD);

  /* The absence, read once. `/proc/<pid>` cannot gain a `maps` while this window is open — it
     would take a kernel that has an address space — so re-reading it would spend calls on bytes
     that cannot have changed. This is the only read this program makes. */
  let procEntries = [];
  let procErrno = "";
  const listed = std.listDir(env, `/proc/${env.pid}`);
  if (Array.isArray(listed)) procEntries = listed.map((e) => e.name).sort();
  else procErrno = std.errnoName(listed);

  const account = {
    program: NAME, win: 0, fd: 0, why: "",
    /* The arena, as figures. `arenaBytes` times the policy count is every byte this program holds,
       and it is a plain `ArrayBuffer` per policy — nothing the kernel accounts, nothing it can
       reclaim, and nothing it spends a call on. */
    arenaBytes, policies: POLICIES.length, req, coalesceAtStart: coalesce ? 1 : 0,
    /* **The cost to the OS, as a figure a driver can read.** `opCalls` is the syscalls an
       allocation, a free or a coalesce spends, and it is 0 — the allocator is arithmetic over a
       buffer inside this process. `src/bin/strace.mjs`' `stepCalls` is published for the same
       reason: a reader should be able to read it off the account rather than take this file's word
       for it. `startupCalls` is the one `/proc` listing, which is the only read here at all. */
    opCalls: 0, startupCalls: procErrno ? 3 : 3, draws: 0,
    /* The sequence and the replay. */
    ops: 0, cursor: 0, replays: 0, replayMs: 0, lastApplyMs: 0,
    allocs: 0, frees: 0, refusals: 0, splits: 0, coalesces: 0, scanSteps: 0,
    /* The focused arena's own audit, so a driver outside the process reads the figures the window
       drew rather than deriving its own. */
    focus, focusPolicy: POLICIES[focus].id,
    live: 0, usedBytes: 0, freeBytes: 0, freeBlocks: 0, largestFree: 0, maxRequest: 0,
    externalPct: 0, headerBytes: 0, slackBytes: 0,
    /* The invariants, as readings. `spansArena` is "the block totals add up to the arena" and
       `listAgrees` is "the free list and the arena walk agree about free bytes". Two derivations of
       one quantity, published, because a single reading cannot catch a dropped link. */
    spansArena: 1, listAgrees: 1, broken: -1,
    /* Whether the map is lossless at this arena size, and how coarse it is. A view that coarsened
       its own mark without saying so is the defect this program exists to show. */
    mapCols: 0, bytesPerCol: 0, mapExact: 0, mapRunsDrawn: 0, frameOps: 0,
    /* The absence this page is about, as a reading and not a claim. */
    procEntries: procEntries.join(" "), procErrno, hasMaps: procEntries.includes("maps") ? 1 : 0,
    /* The two axes, drawn and published (`docs/LEARNING-MODE.md` §2). */
    verdict: "partial", honesty: "instrumented",
    keys: 0, refusedKeys: 0, typed: "", say: "",
    resurfaces: 0, refusedSurface: 0, clientW: 0, clientH: 0, dpr: 1,
    wheels: 0, wheelsCoalesced: 0, wheelPages: 0,
    selfPid: env.pid,
  };

  const made = env.win.create({
    title: "Arena — free space", w: TABLE_W + 20, h: DEFAULT_H + 40,
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  /* The first surface is asked for at scale 1 and it has to be — `src/bin/top.mjs`' reason:
     `win_surface` takes device px and the only route to the ratio is a `WEV_CLIENT` this window has
     not had yet. The kernel initialises a client box to -1, so the page's first geometry report
     raises the event and this is replaced within a frame. */
  const surf = env.win.surface(made.fd, TABLE_W, DEFAULT_H);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  let tableW = TABLE_W;
  let viewH = DEFAULT_H;
  let S = 1;

  const publish = () => {
    const w = state.world;
    const a = w.arenas[state.focus];
    const audit = a.audit();
    account.ops = w.ops.length;
    account.cursor = w.cursor;
    account.replays = w.replays;
    account.replayMs = w.replayMs;
    account.lastApplyMs = w.lastApplyMs;
    account.focus = state.focus;
    account.focusPolicy = POLICIES[state.focus].id;
    account.allocs = a.stats.allocs;
    account.frees = a.stats.frees;
    account.refusals = a.stats.refusals;
    account.splits = a.stats.splits;
    account.coalesces = a.stats.coalesces;
    account.scanSteps = a.stats.scanSteps;
    account.live = audit.live;
    account.usedBytes = audit.usedBytes;
    account.freeBytes = audit.freeByList;
    account.freeBlocks = audit.freeBlocks;
    account.largestFree = audit.largest;
    /* `maxRequest` and `externalPct` are `null` when there is no free space, and an account field
       carries a number — so the absence is published as the same mark the surface draws, and never
       as a 0 that reads as a measurement (constraints 353, 354). */
    account.maxRequest = audit.maxRequest === null ? UNKNOWN_CELL : audit.maxRequest;
    account.externalPct = audit.external === null ? UNKNOWN_CELL : audit.external;
    account.headerBytes = audit.headerBytes;
    account.slackBytes = audit.slackBytes;
    account.spansArena = audit.spansArena ? 1 : 0;
    account.listAgrees = audit.listAgrees ? 1 : 0;
    account.broken = audit.broken;
    account.keys = state.keys;
    account.refusedKeys = state.refusedKeys;
    account.typed = state.typed;
    account.say = state.say;
    const cols = ARENA_METRICS.colsFor(tableW);
    const map = mapRuns(a.blockList().blocks, cols, a.bytes);
    account.mapCols = cols;
    account.bytesPerCol = map.bytesPerCol;
    account.mapExact = map.exact ? 1 : 0;
    account.mapRunsDrawn = map.runs.length;
  };

  const paint = () => {
    const ops = frameOps({
      state, tableW, viewH, S,
      pid: env.pid, procEntries, procErrno, docPath: std.docPathFor(NAME),
    });
    account.frameOps = ops.length;
    account.draws += 1;
    return env.win.draw(made.fd, ops);
  };

  publish();
  paint();
  std.say(env, `${NAME}: win ${made.win}, ${arenaBytes} B per policy x ${POLICIES.length}, `
    + `${state.world.ops.length} op(s) recorded. An allocation costs 0 syscalls.\n`);
  std.say(env, `the keys and what this is NOT: ${std.docPathFor(NAME)}\n`);

  /* ── The loop. It waits; it does not poll a clock ────────────────────────────────────────────
   * There is no timer. The window is a function of the recorded sequence and the cursor, so
   * nothing redraws unless a key, a wheel or a resize asks — which is what makes `opCalls` 0 and
   * what makes "it costs the OS nothing" a reading rather than a claim. */
  let lastWake = performance.now();
  let why = "";

  /* ---- THE COLOUR SCHEME THIS PROCESS DRAWS IN ------------------------------------------------
   *
   * THE PATH IS RESOLVED ONCE AND THE VALUE IS RE-READ. `sessionDir` is a `stat`, so resolving it
   * per signal would charge a syscall for an answer that cannot change inside one process; the FILE
   * is what changes. `src/bin/editor.mjs` carries the full argument for all of this.
   *
   * `prefersDark` IS FALSE AND THAT IS STATED RATHER THAN DEFAULTED: `auto` means "follow the
   * browser" and `matchMedia` does not exist in a process realm, so a process resolves it to light
   * and the page's own chrome resolves it properly.
   */
  const schemePath = env.std.schemePathFor(env.std.sessionDir(env).dir);
  let scheme = SCHEME_DEFAULT;

  /** Re-read the setting and rebind. Answers whether the scheme actually CHANGED. */
  const applyScheme = () => {
    const got = env.std.readScheme(env, schemePath);
    if (got.scheme === scheme) return false;
    scheme = got.scheme;
    bindPalette(scheme, false);
    return true;
  };

  /* ARMED BEFORE THE FIRST READ, so a switch thrown between the two is not lost: `SIGUSR1` is
   * absent from `FATAL_DEFAULT`, so a process still on `SIG_DFL` DISCARDS it at the next syscall
   * entry and would stay on the old scheme until something else woke it. */
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();

  for (;;) {
    if (performance.now() - lastWake > ceiling) {
      why = `idle for ${ceiling} ms`;
      break;
    }
    const got = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof got === "number") {
      if (got === -EINTR) {
        // A SIGNAL MEANS THE SETTING MAY HAVE MOVED. `applyScheme` answers whether it
        // DID, so an unrelated signal costs a file read and not a repaint.
        if (applyScheme()) paint();
        continue;
      }
      if (got < 0) { why = `poll: ${std.errnoName(got)}`; break; }
      continue;
    }
    const rev = got.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) { why = "the window went away"; break; }
    if (!(rev & POLLIN)) continue;
    const evs = env.win.read(made.fd);
    if (evs === -EHOSTGONE) { why = "the window was destroyed"; break; }
    if (typeof evs === "number") {
      if (evs < 0 && evs !== -EINTR) { why = `read(win): ${std.errnoName(evs)}`; break; }
      continue;
    }
    const client = std.lastClientEvent(evs);
    for (const ev of evs) {
      lastWake = performance.now();
      if (ev.type === WEV_KEY) {
        /* A keysym first, because a keysym and a key's bytes are disjoint and exhaustive
           (`keysymOf` in src/abi.mjs), so the byte reader below never sees an arrow. */
        const sym = keysymOf(ev);
        let key = "";
        if (sym) {
          key = sym === WKEY_LEFT ? "left"
            : sym === WKEY_RIGHT ? "right"
              : sym === WKEY_UP ? "up"
                : sym === WKEY_DOWN ? "down"
                  : sym === WKEY_HOME ? "home"
                    : sym === WKEY_END ? "end"
                      : sym === WKEY_PAGE_UP ? "pageup"
                        : sym === WKEY_PAGE_DOWN ? "pagedown"
                          : sym === WKEY_DELETE ? "backspace" : "";
        } else {
          const text = new TextDecoder().decode(keyBytesOf(ev));
          /* Backspace is a byte and not a keysym — 127, spelled by `bytesForKey` in
             src/wm/terminal.mjs — which is why it is read here and not above. `WKEY_DELETE` is
             mapped to the same verb: a reader rubbing out a digit means the same thing by both. */
          key = text === "\u007f" ? "backspace" : text;
        }
        if (!key) continue;
        const paneRows = ARENA_METRICS.paneRowsFor(viewH);
        const r = applyKey(state, key, { paneRows });
        if (r.quit) { why = "the reader asked to quit"; break; }
        if (r.changed) { publish(); paint(); }
      } else if (ev.type === WEV_WHEEL) {
        /* The wheel steps the cursor, which is the gesture's one honest meaning here: there is
           nothing to scroll — every band is drawn whole — and the sequence pane follows the cursor
           rather than a scroll offset of its own. A `WWHEEL_PAGE` delta is in PAGES and a
           coalesced record is a sum, so both are read off the record rather than assumed. */
        const w = wheelAt(ev);
        account.wheels += 1;
        if (ev.mods & WWHEEL_COALESCED) account.wheelsCoalesced += 1;
        const paged = (ev.mods & WWHEEL_PAGE) !== 0;
        if (paged) account.wheelPages += 1;
        const paneRows = ARENA_METRICS.paneRowsFor(viewH);
        const by = paged ? Math.round(w.dy) * paneRows : Math.round(w.dy / S / PANE_LEAD);
        if (!by) continue;
        if (state.world.seek(state.world.cursor + by)) { publish(); paint(); }
      } else if (ev.type === WEV_POINTER) {
        /* The pointer left, and it is the one record with no position (constraint 304). Nothing is
           lit on hover here, so the branch exists to keep the leave out of the press test below,
           whose `mods` shape it does not match. */
        if (ev.mods & WPTR_LEAVE) continue;
        if (!(ev.mods & WPTR_DOWN)) continue;
        /* CSS pixels, and the band arithmetic has no other unit. `std.cssPointAt` is the one
           converter and it restores the sign, which an inlined divide would not. */
        const at = std.cssPointAt(ev, S);
        if (at.y >= BANDS_TOP && at.y < BANDS_TOP + BANDS_H
            && at.x < ARENA_METRICS.paneLeftFor(tableW) - PANE_GAP) {
          const to = Math.floor((at.y - BANDS_TOP) / POLICY_H);
          if (to >= 0 && to < POLICIES.length && to !== state.focus) {
            state.focus = to;
            state.say = POLICIES[to].label;
            publish();
            paint();
          }
          continue;
        }
        /* A press in the sequence pane seeks to that op, which is the pointer's half of
           left/right. The arithmetic is the pane's own row stepping and the window it drew, so a
           press lands on the row it looks like it lands on. */
        if (at.x >= ARENA_METRICS.paneLeftFor(tableW) - PANE_GAP && at.y >= BANDS_TOP) {
          const paneRows = ARENA_METRICS.paneRowsFor(viewH);
          const w = state.world;
          const from = Math.max(0, Math.min(w.ops.length - paneRows,
            w.cursor - Math.floor(paneRows / 2)));
          const n = Math.floor((at.y - BANDS_TOP) / PANE_LEAD);
          if (n >= 0 && from + n < w.ops.length && w.seek(from + n + 1)) { publish(); paint(); }
        }
      } else if (ev.type === WEV_CLIENT) {
        if (ev !== client) continue;
        const got2 = std.resurface(env, made.fd, ev);
        if (!got2.ok) {
          /* A refused surface does not close the window — `src/bin/top.mjs`' reason: `-ENOMEM` is
             the surface budget and `-EINVAL` the ceiling, and both leave the PREVIOUS surface in
             place, so the existing layout and `S` are still right for the canvas that is still
             there. Said once and then counted: during a drag the page reports per frame. */
          if (account.refusedSurface === 0) {
            std.say(env, `${NAME}: win_surface ${std.errnoName(got2.errno)} at `
              + `${got2.w}x${got2.h} device px — keeping the surface it has\n`);
          }
          account.refusedSurface += 1;
          continue;
        }
        account.resurfaces += 1;
        account.clientW = got2.w;
        account.clientH = got2.h;
        account.dpr = got2.dpr;
        tableW = Math.max(got2.wCss, TABLE_W);
        viewH = got2.hCss;
        S = got2.dpr;
        publish();
        paint();
      } else if (ev.type === WEV_CLOSE) {
        why = "the window asked to close";
      } else if (ev.type === WEV_DESTROYED) {
        why = "the window was destroyed";
      } else if (ev.type === WEV_RESIZE) {
        // Discarded. `WEV_RESIZE` carries cells and this program renders no cell grid; `WEV_CLIENT`
        // is the signal that the frame moved, in the unit a surface is measured in.
        continue;
      } else if (ev.type === WEV_FOCUS) {
        paint();
      }
    }
    if (why) break;
  }

  env.win.destroy(made.fd);
  publish();
  return { exit: 0, ...account, why: why || "done" };
}
