/**
 * **What a column header means, in a box that opens under it.**
 *
 * A reader hovers a head and gets a sentence. One definition for every grid in every observability
 * window, so a head cannot be explained twice and differently.
 *
 * What lives here and what does not. The TEXT is not here: it is the `says` field on the column's
 * own row, beside its `head`, its `max` and its `of`, so a column and its explanation cannot come
 * apart and `scripts/head_inventory.py` can gate that every drawn head has one. This module is the
 * box: where it goes, how the sentence wraps into it, what it costs in ops, and what it draws.
 *
 * **It is not a popup, and that is why it needs no kernel at all.** A process MUST NOT draw its own
 * popup -- `.window-body` is `overflow: hidden`, so anything a process paints outside its client
 * rectangle is cut (constraint 308), which is why `win_menu` exists and why the kernel draws every
 * menu in this system. A column header sits at the TOP of a window and this box opens DOWNWARD over
 * the table, so it never reaches the edge it would be cut at. The consequence is the whole design:
 * no `win_create`, no `WMODE_PASSIVE` window, no window fd, no surface budget, no new syscall, and
 * no second route from a hover into the kernel. It is ops in the display list the view already
 * sends.
 *
 * **The ops must be reserved and not spent.** A batch one op over `DL_MAX_OPS` draws NOTHING -- not
 * a clipped window, nothing (constraint 293) -- so a box that is drawn out of a budget already
 * committed to rows takes the whole window down at the moment a reader points at a head, which is
 * the worst time available. `GLOSS_OPS` is the ceiling, derived from this module's own worst case
 * rather than chosen, and every view MUST subtract it through `rowsCapWith` the way
 * `src/bin/inspect.mjs` already subtracts its tab strip.
 */

import {
  DL_FILL_RECT, DL_STROKE_RECT, DLT_MONO, encodeTextRun, textOpCount,
  MONO_ADVANCE_PER_PX, clipTo,
} from "/src/abi.mjs";

/** The paper inside the box, in CSS px. Two characters either side of the text at the size the
 *  tables are set in, which is `colGutter`'s own reasoning: a box whose text touches its edge reads
 *  as a clipped cell rather than as a panel. */
export const GLOSS_PAD = 8;

/** The widest a box may be, in CHARACTERS and not pixels, so the wrap is in the unit the text is
 *  measured in. 52 is the longest `says` any table declares, measured by
 *  `scripts/head_inventory.py`, rounded to the line a sentence reads comfortably at. A box wider
 *  than this is a paragraph and belongs in the man page. */
export const GLOSS_CHARS = 52;

/** The tallest a box may be, in lines. Three is a ceiling and not a target: a head that needs four
 *  lines is a head whose column needs renaming, and `GLOSS_OPS` is priced against this. */
export const GLOSS_LINES = 3;

/** The gap between the head band's bottom and the box's top, in CSS px. Non-zero so the box reads
 *  as over the table rather than as part of the band it explains. */
export const GLOSS_GAP = 2;

/**
 * **The op ceiling, derived.**
 *
 * One `DL_FILL_RECT` for the paper, one `DL_STROKE_RECT` for the edge, and `GLOSS_LINES` text runs
 * each priced by the renderer's own `textOpCount` at the widest line this module will emit. Every
 * term is this module's own constant, so a wider box or a fourth line moves this figure rather than
 * silently overrunning a budget sized against the old one.
 *
 * `textOpCount` and not an arithmetic of its own: a run is a header record plus continuations, so
 * the cheapest run is TWO ops and not one, and two separate derivations of that have been wrong
 * here before (`bench/m37-doom/controls.mjs`' own note on `hudOps`).
 */
export const GLOSS_OPS = 2 + GLOSS_LINES * textOpCount(GLOSS_CHARS);

/**
 * A sentence into at most `GLOSS_LINES` lines of at most `GLOSS_CHARS`, broken on spaces.
 *
 * A word longer than the budget is CUT with `clipTo`'s mark rather than left to overrun: the mark
 * is the claim that something was removed, and a silent cut publishes a wrong reading where it owes
 * a partial one. The last line is cut the same way when the text does not fit in `GLOSS_LINES`, so
 * a `says` that is too long is visibly too long instead of quietly truncated.
 */
export function glossLines(says, chars = GLOSS_CHARS, lines = GLOSS_LINES) {
  const words = String(says || "").split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (next.length <= chars) { line = next; continue; }
    if (line) out.push(line);
    if (out.length === lines) { line = ""; break; }
    line = w.length <= chars ? w : clipTo(w, chars);
  }
  if (line && out.length < lines) out.push(line);
  // Anything that did not fit is announced on the last line rather than dropped.
  const spilled = words.join(" ").length > out.join(" ").length;
  if (spilled && out.length) out[out.length - 1] = clipTo(out[out.length - 1], chars);
  return out.slice(0, lines);
}

/**
 * Where the box goes, given the column it explains and the room the window has.
 *
 * **It is anchored to the COLUMN and clamped to the CLIENT**, in that order. Anchoring to the
 * pointer would make the box move while a reader reads it; anchoring to the column and never
 * clamping would put a right-hand column's box off the edge, where `overflow: hidden` cuts it and
 * the reader sees a box with its text missing rather than no box at all.
 *
 * The flip is on the RIGHT edge only. There is no bottom flip: the band is at the top of the window
 * by construction, so a downward box has the whole table beneath it -- which is the property this
 * design rests on and the one a future header band somewhere else would break.
 */
export function glossBox(colAt, bandBottom, lines, size, clientW, chars = GLOSS_CHARS) {
  const w = Math.min(clientW, chars * size * MONO_ADVANCE_PER_PX + GLOSS_PAD * 2);
  const h = lines.length * Math.round(size * 1.35) + GLOSS_PAD * 2;
  const x = Math.max(0, Math.min(colAt, clientW - w));
  return Object.freeze({ x, y: bandBottom + GLOSS_GAP, w, h, lineH: Math.round(size * 1.35) });
}

/**
 * The box as display-list ops: paper, edge, then one run a line.
 *
 * The caller supplies the colours, because a palette is `src/abi.mjs`' `PALETTE` and a view binds
 * its own local names onto it -- a module that reached for a role itself would be a second reader
 * of the scheme in a file that has no business holding one.
 */
export function glossOps(box, lines, { paper, edge, ink }, size, px = (v) => v) {
  const ops = [
    {
      op: DL_FILL_RECT, a0: px(box.x), a1: px(box.y), a2: px(box.w), a3: px(box.h), a4: paper,
    },
    {
      op: DL_STROKE_RECT, a0: px(box.x), a1: px(box.y), a2: px(box.w), a3: px(box.h), a4: edge,
    },
  ];
  lines.forEach((text, i) => {
    ops.push(...encodeTextRun(text, {
      x: px(box.x + GLOSS_PAD),
      y: px(box.y + GLOSS_PAD + i * box.lineH + size * 0.8),
      size: px(size),
      rgba: ink,
      flags: DLT_MONO,
    }));
  });
  return ops;
}

/**
 * Is the pointer on the head band, and if so which column.
 *
 * Two questions and one answer, because a caller that asked them separately would hold the band's
 * geometry twice. `-1` for "not on a head", which is also what `colAtX` answers off the table, so a
 * caller has one test.
 */
export function glossAt(yCss, bandTop, bandBottom, colIndex) {
  if (yCss < bandTop || yCss >= bandBottom) return -1;
  return colIndex;
}

export function selfTest(fail) {
  // The ceiling must be an over-estimate of what `glossOps` emits, at the worst case it declares.
  const worst = glossLines("x ".repeat(200).trim());
  if (worst.length !== GLOSS_LINES) {
    fail(`glossLines caps at ${worst.length} lines against GLOSS_LINES ${GLOSS_LINES}`);
  }
  const box = glossBox(0, 20, worst, 12, 800);
  const emitted = glossOps(box, worst, { paper: 1, edge: 2, ink: 3 }, 12).length;
  if (emitted > GLOSS_OPS) {
    fail(`glossOps emits ${emitted} ops against a declared ceiling of ${GLOSS_OPS}`);
  }
  // A cheapest run is TWO ops, so a three-line box can never be priced at four.
  if (GLOSS_OPS < 2 + GLOSS_LINES * 2) {
    fail(`GLOSS_OPS ${GLOSS_OPS} is under the floor a ${GLOSS_LINES}-line box cannot go below`);
  }
  // The box must never leave the client rectangle, which is the one thing `overflow: hidden` would
  // turn into a box with its text cut off rather than into no box.
  const right = glossBox(790, 20, worst, 12, 800);
  if (right.x + right.w > 800) {
    fail(`glossBox put a right-hand column's box at ${right.x}+${right.w} in an 800 px client`);
  }
  // An empty `says` draws nothing at all, rather than an empty box a reader would read as a defect.
  if (glossLines("").length !== 0) fail("an empty says produced a box");
}
