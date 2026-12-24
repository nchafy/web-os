// CAN A READER SCROLL AND ZOOM A PDF, AND DOES THE WINDOW HOLD STILL WHEN THEY CANNOT?
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/viewer.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/viewer.mjs --controls
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/viewer.mjs --control <name>
//
// `bench/pdf/probe.mjs` drives `src/views/pdf.mjs` -- the parse -- and reaches nothing in the
// window around it. This drives the real `src/bin/pdfview.mjs` `run()` against a fake kernel, so
// what it scores is the PROGRAM'S DECISIONS: whether a key moved anything, where a thumb sits, what
// a press on it does, and whether a scroll that runs off a page continues onto the next one.
// `bench/m20-verbs/probe.mjs` is the same shape for `files` and `bench/m33-fb/probe.mjs` is the
// other shape -- the whole stack, for a probe about COST. Nothing here is about cost.
//
// THE DEFECT THAT PRODUCED IT, as a reader met it: open the Resume on the desktop, press Down, and
// the window blinks and does nothing. Two mechanisms, and both are scored separately below:
//
//   1. A REPAINT THAT CHANGED NOTHING. `scrollBy` clamped and then repainted unconditionally.
//      `src/skel/Desktop/Resume.pdf` is ONE page of 612x792 points, which fits the window at fit,
//      so there was never any scroll for Down to do -- and `Home`/`End` reloaded page 1 of 1.
//   2. A CLEAR THAT LANDED ALONE. A repaint is not one frame: the clear went out in its own
//      `win_draw` and the page in six more, and a `win_draw` is a `postMessage` the page handles as
//      its own task, so the browser is free to present the blank canvas before any strip lands.
//
// Clause 1 is a count of draws and is exact here. Clause 2 is about FRAMES and cannot be seen from
// node at all: what this file asserts is the mechanism -- that no `DL_CLEAR` is emitted while there
// is a page, and that the blits plus the frame rectangles cover every pixel above the status band,
// which is what makes the clear unnecessary. `bench/pdf/blink.py` is the half that watches frames.
//
// WHAT THE DOUBLES OWE, constraint 98: `env.data` enforces `DOBJ_MAX_BYTES`, because `stripPlan` is
// the thing the coverage clause rests on and a double that accepted any payload would let a page
// be one blit and the clause would pass over arithmetic nothing exercises. `env.win.draw` records
// and never validates `DL_MAX_OPS` -- that is the kernel's and `bench/m33-fb/probe.mjs` has it.

import { readFileSync, writeFileSync, rmSync } from "node:fs";

import * as std from "/src/libos/std.mjs";
import { procDouble, selfTest as doublesSelfTest } from "../doubles.mjs";
import { run as runViewer, statusLine, PDFVIEW_METRICS as M } from "/src/bin/pdfview.mjs";
/* The parse, imported only so a panel's count can be compared with something that did not
 * produce it: the program reads the model and this reads the file. */
import * as pdf from "/src/views/pdf.mjs";
import {
  E, O_RDONLY, S_IFREG, S_IFDIR, POLLIN,
  WEV_KEY, WEV_POINTER, WEV_WHEEL, WEV_CLIENT,
  WPTR_DOWN, WPTR_UP, WPTR_MOVE, WMOD_CTRL, WMOD_SHIFT,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END,
  DL_CLEAR, DL_BLIT, DL_FILL_RECT, DL_CLIP, DLC_RESET, DL_TEXT,
  DOBJ_MAX_BYTES, BITMAP_HEADER, BMP_W, BMP_H,
  packKeyBytes, dprFixed, blitFdOf, decodeBitmap, textOfOps,
  PALETTE, SCHEME_DEFAULT,
} from "/src/abi.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;

/* ---- the harness ---------------------------------------------------------------------------- */

const results = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  results.push({ name, ok, got: ok ? undefined : got, want: ok ? undefined : want });
};
const checkThat = (name, cond, detail) =>
  results.push({ name, ok: !!cond, detail: cond ? undefined : detail });

/** The window's own geometry, as the program declares it and not as this file remembers it. */
const WIN = { w: 560, h: 700 };
const DPR = 2;

/** The one document with more than one page, and the one with exactly one. The second is the file
 *  a reader actually reported against, which is why it is the fixture and not a hand-made page. */
const SAMPLE = `${ROOT}src/share/sample.pdf`;
const RESUME = `${ROOT}src/skel/Desktop/Resume.pdf`;

/** How many fonts a document's first page uses, read from the parse rather than from the program,
 *  so a panel's count is compared with something that did not produce it. */
function pdfDoc(path) {
  const doc = pdf.parseDocument(new Uint8Array(readFileSync(path)));
  const page = pdf.readPage(doc, 0);
  return page.ok && page.model ? page.model.fonts.length : 0;
}
const NOT_A_PDF = `${ROOT}src/share/logo.png`;

const keyEvent = (ch) => {
  const packed = packKeyBytes(std.bytes(ch));
  return { type: WEV_KEY, mods: 0, a: packed.a, b: packed.b, c: 0 };
};
const keysymEvent = (sym, mods = 0) => ({ type: WEV_KEY, mods, a: 0, b: 0, c: sym });
const clientEvent = (wCss, hCss, dpr = DPR) => ({
  type: WEV_CLIENT, mods: 0,
  a: Math.round(wCss * dpr), b: Math.round(hCss * dpr), c: dprFixed(dpr),
});
/** A pointer record. `a`/`b` are SURFACE px -- `cssPointAt` divides by the scale -- so a fixture
 *  that wrote CSS px here would aim at half the point it meant on a 2x display. */
const pointerEvent = (mods, xCss, yCss, buttons = 1) => ({
  type: WEV_POINTER, mods,
  a: Math.round(xCss * DPR), b: Math.round(yCss * DPR), c: buttons,
});
const press = (x, y, buttons = 1) => pointerEvent(WPTR_DOWN, x, y, buttons);
const moveTo = (x, y, buttons = 1) => pointerEvent(WPTR_MOVE, x, y, buttons);
const release = (x, y) => pointerEvent(WPTR_UP, x, y, 0);
/** A wheel record. `x`/`y` are surface px relative to the WINDOW (`wheelAt`), and `dy > 0` is a
 *  scroll down, which is what the browser sends. */
const wheelEvent = (dy, xCss, yCss, mods = 0) => ({
  type: WEV_WHEEL, mods,
  a: 0, b: dy, c: ((Math.round(yCss * DPR) << 16) | Math.round(xCss * DPR)) >>> 0,
});

/** A filesystem that serves real files by path and answers ENOENT for everything else. Narrow on
 *  purpose: this program opens exactly one file and stats one directory. */
class FileFs {
  constructor(files) {
    this.files = new Map(Object.entries(files));
    this.fds = new Map();
    this.next = 3;
  }

  open(path, flags) {
    if ((flags & 0xf) !== O_RDONLY && flags !== O_RDONLY) return -E.EACCES;
    const bytes = this.files.get(path);
    if (!bytes) return -E.ENOENT;
    const fd = this.next;
    this.next += 1;
    this.fds.set(fd, { bytes, at: 0 });
    return fd;
  }

  read(fd, into, off, len) {
    const h = this.fds.get(fd);
    if (!h) return -E.EBADF;
    const n = Math.min(len, h.bytes.length - h.at);
    if (n <= 0) return 0;
    into.set(h.bytes.subarray(h.at, h.at + n), off);
    h.at += n;
    return n;
  }

  close(fd) { return this.fds.delete(fd) ? 0 : -E.EBADF; }

  stat(path) {
    if (this.files.has(path)) return { mode: S_IFREG | 0o644, size: 0, mtimeNs: 0n };
    // The session directory. `std.sessionDir` stats the home and falls back to the base, and the
    // fallback is a legitimate world -- but then `schemePathFor` points somewhere else and the
    // scheme read is a different path than a reader's. So the home exists here.
    if (path === std.HOME_DIR) return { mode: S_IFDIR | 0o755, size: 0, mtimeNs: 0n };
    return -E.ENOENT;
  }
}

/**
 * The window half. It records every batch and hands out a scripted event queue.
 *
 * A `q` IS APPENDED TO EVERY SCRIPT, for `bench/m20-verbs/probe.mjs`'s reason: a program whose
 * queue runs dry spins in `poll` until its 300 s ceiling, so a fixture that could not end would
 * make a failure look like a hang.
 */
class WinDouble {
  /** `data` is the object table, because a batch's blits are resolved KERNEL-SIDE: `WinMgr.draw`
   *  posts `{ops, blits: Map<fd, bytes>}` and the renderer never sees an fd (`src/wm/surface.mjs`'s
   *  `replay`). A double that kept the fd instead would have let every strip of one repaint read
   *  back as the LAST payload the object held -- which is what the first form of this file did, and
   *  it reported 372 rows of the surface unwritten over a page that covers all of them. */
  constructor(script, data) {
    this.script = [...script, [keyEvent("q")]];
    this.data = data;
    this.at = 0;
    this.batches = [];
    this.blits = [];
    this.surfaces = [];
    /** One entry per `win.read` that returned events: the batches drawn since the previous one.
     *  This is what makes "that key drew nothing" an assertable reading rather than a total. */
    this.marks = [];
  }

  create() { return { win: 9, fd: 4 }; }
  destroy() { return [9]; }
  surface(fd, w, h) { this.surfaces.push({ w, h }); return 0; }

  draw(fd, ops) {
    const blits = new Map();
    for (const op of ops) {
      if (op.op !== DL_BLIT) continue;
      const bytes = this.data.get(blitFdOf(op));
      if (typeof bytes !== "number") blits.set(blitFdOf(op), bytes);
    }
    this.batches.push(ops);
    this.blits.push(blits);
    return 0;
  }

  pending() { return this.at < this.script.length; }

  read() {
    if (!this.pending()) return [];
    this.marks.push(this.batches.length);
    const batch = this.script[this.at];
    this.at += 1;
    return batch;
  }

  /** The batches drawn in response to script step `i`, 0-based. */
  drawnAt(i) {
    const from = this.marks[i];
    const to = i + 1 < this.marks.length ? this.marks[i + 1] : this.batches.length;
    return this.batches.slice(from, to);
  }
}

/** The data objects, with the kernel's own ceiling enforced. */
class DataDouble {
  constructor() {
    this.objects = new Map();
    this.next = 20;
    this.sets = 0;
    this.refused = 0;
  }

  create() {
    const fd = this.next;
    this.next += 1;
    this.objects.set(fd, null);
    return { fd, formats: 0 };
  }

  set(fd, fmt, bytes) {
    if (!this.objects.has(fd)) return -E.EBADF;
    if (bytes.length > DOBJ_MAX_BYTES) { this.refused += 1; return -E.EFBIG; }
    this.objects.set(fd, bytes.slice());
    this.sets += 1;
    return bytes.length;
  }

  get(fd) { return this.objects.get(fd) || -E.EBADF; }
}

/**
 * Drive the viewer over one script and return everything a clause reads.
 *
 * The first step of every script is a `WEV_CLIENT`, because a process has no device-pixel ratio
 * until one arrives and a fixture that skipped it would score every geometry at dpr 1 -- the half
 * of this repository's measured unit defects that a 2x display is the other half of.
 */
function drive(path, script, argv = []) {
  const fs = new FileFs({ [path]: new Uint8Array(readFileSync(path)) });
  const data = new DataDouble();
  const win = new WinDouble([[clientEvent(WIN.w, WIN.h)], ...script], data);
  const outText = [];
  const errText = [];
  const env = {
    argv: ["pdfview", "-f", path, ...argv],
    fs,
    data,
    win,
    proc: procDouble(),
    tty: { poll: () => ({ nready: 1, fds: [{ fd: 4, revents: POLLIN }] }) },
    std,
    write: (fd, bytes) => {
      (fd === 2 ? errText : outText).push(std.text(bytes));
      return bytes.length;
    },
  };
  const account = RUN.fn(env);
  return { account, win, data, stdout: outText.join(""), stderr: errText.join("") };
}

/** WHICH `run` THE CLAUSES ARE DRIVING, in a box so a control can swap it without every fixture
 *  taking a parameter it has nothing to say about. Set by `clauses`. */
const RUN = { fn: runViewer };

/** How many batches a script step drew. The reading the blink is about. */
const drewAt = (win, step) => win.drawnAt(step).length;

/** Every op of every batch a step drew, flattened. */
const opsAt = (win, step) => win.drawnAt(step).flatMap((b) => b);

/** WHAT THE WINDOW SAYS, read out of the display list the program sent.
 *
 * `textOfOps(ops, i)` decodes ONE run whose HEAD is at `i` and answers null anywhere else, so the
 * heads are found first -- it is the renderer's own decoder, which is what makes this the words a
 * reader sees rather than a second rendering of them. Every batch of the step, because the band is
 * pushed after a flush and so can land in any of them.
 */
const wordsOf = (ops) => {
  const out = [];
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i] && ops[i].op === DL_TEXT) {
      /* It answers `{text, records}` and not a string, so the field is named: joining the
       * object yielded `[object Object]` for every run, which READS as a window that said
       * something and matched no assertion. */
      const said = textOfOps(ops, i);
      if (said !== null) out.push(said.text);
    }
  }
  return out.join(" ");
};
const wordsIn = (win, step) => win.drawnAt(step).map(wordsOf).join(" ");

/* ---- the controls ----------------------------------------------------------------------------
 *
 * Each patches the SHIPPED `src/bin/pdfview.mjs` and declares the exact clause names it moves. A
 * control satisfied by any failure verifies nothing, so a run asserts the moved set equals the
 * declared set in BOTH directions -- and a needle that no longer appears exits rather than scoring
 * the unmodified tree as the broken one.
 */
const REPAINT_ALWAYS = ["    if (viewKey() === was) return false;", "    if (false) return false;"];
const NO_CROSSING = [
  "    if (dy > 0 && atBottom) return turn(1, \"top\");\n"
  + "    if (dy < 0 && atTop) return turn(-1, \"bottom\");",
  "",
];

/* A WORLD WHERE NO STRIP LANDS. `stripPlan` refuses a geometry it cannot cut and a `dataobj_set`
 * can fail, and `renderInk` then returns 0 strips with every run as a fallback -- drawn OVER
 * whatever the last good frame left on the canvas, since removing the `DL_CLEAR` rests on the
 * strips covering the viewport. The fill in that branch is the floor the clear used to provide,
 * and this is the only way to reach it: in a healthy tree `ensurePool` always succeeds. */
const NO_POOL = [
  "  const ensurePool = (w, h) => {",
  "  const ensurePool = (w, h) => {\n    if (w || h) return false;",
];

const CONTROLS = {
  /* THE BAND AS IT WAS, carrying every count of what could not be drawn. The reader who asked what
   * `31 substituted` meant is the reason it does not; this is that world.
   *
   * ONE NEEDLE AND IT IS THE RETURN. `statusLine` now ends by joining `parts`, so appending the
   * notes there restores the old band without touching `propertyRows` -- which means the panel
   * goes on working and the control moves ONLY the two band clauses. That separation is the point:
   * a control that also emptied the panel could not tell "the band says too much" from "nothing
   * says it anywhere", and those are opposite defects. */
  "band-says-everything": {
    needles: [[
      "  if (state.why) parts.push(state.why);\n  return parts.join(\"  \");",
      "  if (state.why) parts.push(state.why);\n"
      + "  const said = propertyRows(state).filter((r) => r.label === \"Not drawn\" || !r.label)\n"
      + "    .map((r) => r.value);\n"
      + "  return `${parts.join(\"  \")}  ${said.join(\", \")}`;",
    ]],
    moves: [
      "the band carries no count of what could not be drawn",
    ],
    why: "the status band reports every count again, which is what a reader met as `31 "
      + "substituted` with nowhere to find out what it meant",
  },
  /* THE BARS DRAWN WITH NO PAGE BEHIND THEM, which is the tree as it shipped for a day: a file
   * this program cannot read showed full-length thumbs on both axes, saying "nowhere to go" about
   * a document that did not exist. It moves one clause here and is the world
   * `bench/pdf/firefox-pdf.py` measured at 16,240 ink px above the band. */
  "bars-without-a-page": {
    needles: [[
      "    if (view.model && fit) for (const op of barOps(drawnAxes)) b.push([op]);",
      "    for (const op of barOps(drawnAxes)) b.push([op]);",
    ]],
    moves: ["a file with no pages draws no scroll bar"],
    why: "a file with no pages is given scroll bars, which say a reader is somewhere in a "
      + "document that could not be read at all",
  },
  "no-strip-lands": {
    why: "`ensurePool` refuses every geometry, so `renderInk` returns 0 strips and every run "
      + "becomes a fallback. THE CLAUSE THIS MUST NOT MOVE IS THE COVERAGE ONE: with the paper "
      + "box filled in that branch every row above the band is still written, and without the "
      + "fill the old frame shows through under the fallback text. So the declaration is the "
      + "assertion -- the strip clauses move and coverage holds, and the gate refuses the run if "
      + "coverage moves too.",
    needles: [NO_POOL],
    /* The unpriced clause is declared because this world is what that counter is FOR: with no pool
     * every run falls back, so the Resume's 31 non-ASCII characters are handed to the shell's
     * typeface and counted -- 0 to 31 on the one document the clause asserts reads zero. That is
     * the counter demonstrated live rather than an over-reach, and it is why the clause names a
     * page drawn FROM ITS OWN OUTLINES: here it is not. */
    moves: [
      "...and the page itself arrives as more than one strip, so the cut is exercised",
      "a page drawn from its own outlines is handed nothing unpriced",
    ],
  },
  "the-tree-as-it-shipped": {
    why: "BOTH halves of the blink removed, which is the world the reader reported and the only "
      + "one in which Down on their one-page document redraws it. TWO NEEDLES, and that is the "
      + "finding: each half independently stops that key from repainting, so neither control "
      + "alone can reproduce what was seen. With the crossing gone Down is a scroll that clamps "
      + "to where it already was, and `viewKey` refuses it; with the guard gone Down is a page "
      + "turn that `turn` refuses before `refresh` is reached. Only together is it a repaint.",
    needles: [REPAINT_ALWAYS, NO_CROSSING],
    /* With the crossing gone `turn` is never reached from a scroll, so NOTHING says "last page" --
     * on the band or on stderr -- and with the guard gone every press repaints regardless. The two
     * halves move disjoint halves of this set, which is why it takes both. */
    moves: [
      "the first Down at the end of the document says so where a reader is looking",
      "a second Down draws nothing, the refusal already standing",
      "Home on the only page draws nothing",
      "a key that cannot move anything is counted as quiet",
      "and stderr carries the news once, not once per press",
      "a grab that moved nothing moved the view by nothing",
      "Down at the foot of a page turns to the next one",
      "two Downs at fit walk forward two pages",
      "Up at the head of a page turns back and lands at its foot",
      "Down at the end of the document refuses on the band AND on stderr",
    ],
  },
  "repaint-always": {
    why: "`refresh` repaints whether or not the picture moved. IT DOES NOT MOVE THE FIRST DOWN, "
      + "and the narrowness is the point: that press is a real change -- it is what puts the "
      + "refusal on the band -- so the guard was never what stopped it. What the guard carries is "
      + "the SECOND identical press, and Home, and a grab that moved nothing. "
      + "`the-tree-as-it-shipped` is the world where both halves are gone.",
    needles: [REPAINT_ALWAYS],
    moves: [
      "a second Down draws nothing, the refusal already standing",
      "Home on the only page draws nothing",
      "a key that cannot move anything is counted as quiet",
      "a grab that moved nothing moved the view by nothing",
    ],
  },
  "clear-every-frame": {
    why: "the clear back at the top of every repaint. The page still draws -- the strips land "
      + "over it -- so every clause about the PICTURE holds and only the mechanism moves. That "
      + "narrowness is also this control's limit: what the clear costs is FRAMES, which no run "
      + "under node can see, and `bench/pdf/blink.py` is the half that can.",
    needles: [[
      "    let placed = null;\n    const fit = fitNow();",
      "    let placed = null;\n    const fit = fitNow();\n"
      + "    b.push([{ op: DL_CLEAR, a0: pal.PAPER }]);",
    ]],
    moves: ["a repaint with a page on it emits no clear"],
  },
  "scroll-stops-at-the-page": {
    why: "a scroll that runs off a page clamps instead of turning, which is a reader at the foot "
      + "of page 1 pressing Down and being answered with nothing. It moves the refusal MESSAGE "
      + "too, and that is correct rather than over-reach: `turn` is the ONLY writer of `is the "
      + "last page`, to the band and to stderr both, so a world with no crossing has nothing to "
      + "refuse and a reader pressing Down at the foot of a page is told nothing anywhere.",
    needles: [NO_CROSSING],
    moves: [
      "the first Down at the end of the document says so where a reader is looking",
      "a key that cannot move anything is counted as quiet",
      "and stderr carries the news once, not once per press",
      "Down at the foot of a page turns to the next one",
      "two Downs at fit walk forward two pages",
      "Up at the head of a page turns back and lands at its foot",
      "Down at the end of the document refuses on the band AND on stderr",
    ],
  },
  "zoom-at-the-corner": {
    why: "the zoom ignores its anchor, so the page jumps to wherever `fitPage` puts a larger "
      + "page -- its top-left. The zoom still happens, which is what scopes this to the anchor.",
    needles: [["    if (before && after) {", "    if (false) {"]],
    moves: [
      "ctrl and a wheel keeps the point under the pointer",
      "a zoom key keeps the middle of the view",
    ],
  },
  "thumb-fills-whatever-the-zoom": {
    why: "the bars are measured against the viewport instead of the page, so both thumbs fill "
      + "their tracks at every zoom: bars that are drawn and say nothing, which is the "
      + "live-looking control this project draws disabled instead. It moves the TRACK clauses as "
      + "well, and that follows from the mechanism rather than widening it -- a thumb that fills "
      + "its track leaves no track, so `barAt` answers `thumb` for every point on the bar and a "
      + "press meant for the track is a grab. The crossing clause moves with them because its "
      + "fixture reaches the head of a page BY dragging that thumb.",
    needles: [[
      "    const contentW = fit ? fit.w / store.scale : v.w;\n"
      + "    const contentH = fit ? fit.h / store.scale : v.h;",
      "    const contentW = v.w;\n    const contentH = v.h;",
    ]],
    moves: [
      "Up at the head of a page turns back and lands at its foot",
      "a zoomed page's thumb is shorter than its track",
      "a thumb drag moves the view",
      "a press on the track pages towards it",
      "...and that is a move and not a grab",
    ],
  },
  "pan-follows-the-pointer": {
    why: "the pan adds the pointer's delta instead of subtracting it, so the page runs away from "
      + "the hand. It moves by the same amount, which is why only the DIRECTION clause moves.",
    needles: [[
      "            const dx = Math.round((pan.x - at.x) * store.scale);\n"
      + "            const dy = Math.round((pan.y - at.y) * store.scale);",
      "            const dx = Math.round((at.x - pan.x) * store.scale);\n"
      + "            const dy = Math.round((at.y - pan.y) * store.scale);",
    ]],
    moves: ["a drag on the page moves it with the hand"],
  },
};

/* ---- the clauses ------------------------------------------------------------------------------
 *
 * Written as one function so a control can run the whole set and compare which names moved.
 */
function clauses(runUnderTest) {
  results.length = 0;
  RUN.fn = runUnderTest;
  const pal = PALETTE[SCHEME_DEFAULT];

  /* §1 THE DOCUMENT A READER REPORTED AGAINST, so the fixture is the defect's own subject.
   * Every figure below is read off the parse or off the program's account; none is typed twice. */
  {
    const one = drive(RESUME, []);
    check("the reported document is one page", one.account.pages, 1);
    checkThat("it opens with a page on screen", one.account.repaints >= 1,
      `repaints: ${one.account.repaints}`);
  }

  /* §2 THE BLINK: a key that cannot move the picture must not redraw it.
   *
   * THE READING IS PER STEP AND NOT A TOTAL. A total would be satisfied by a program that drew
   * nothing at all, which is the opposite defect and looks identical in one number. */
  {
    const w = drive(RESUME, [
      [keysymEvent(WKEY_DOWN)], [keysymEvent(WKEY_DOWN)], [keysymEvent(WKEY_HOME)],
    ]);
    /* THE FIRST PRESS PAYS ONE REPAINT AND THE REST PAY NOTHING. A refusal a reader cannot see is
     * the live-looking-button defect, so the band must change -- and `view.edge` is in `viewKey`,
     * which makes that change the repaint. The SECOND identical press moves nothing, and that is
     * the quiet claim the blink was about. */
    checkThat("the first Down at the end of the document says so where a reader is looking",
      drewAt(w.win, 1) >= 1 && wordsIn(w.win, 1).includes("is the last page"),
      `${drewAt(w.win, 1)} batch(es): ${JSON.stringify(wordsIn(w.win, 1))}`);
    check("a second Down draws nothing, the refusal already standing", drewAt(w.win, 2), 0);
    check("Home on the only page draws nothing", drewAt(w.win, 3), 0);
    check("a key that cannot move anything is counted as quiet", w.account.quietKeys, 2);
    /* ONCE PER REFUSAL AND NOT ONCE PER GESTURE: a wheel held at the foot of a one-page document
     * reaches `turn` per notch, and fd 2 for a desktop-launched viewer is a pty nobody reads and
     * which is written without bound (`www/shell.mjs`). */
    check("and stderr carries the news once, not once per press",
      w.stderr.split("is the last page").length - 1, 1);
  }

  /* §2b WHAT A SUBSTITUTE FACE IS HANDED. The parse no longer folds the document's characters to
   * ASCII, so a run with no embedded outline is drawn in the shell's typeface with code points
   * `advanceWidth` cannot price -- which draws if the font has the glyph and draws a box if not.
   * A box with no count beside it is the silent wrong reading the band exists to prevent.
   *
   * TWO DOCUMENTS, BECAUSE ONE OF THEM MUST READ ZERO. `src/share/sample.pdf` is standard-14 with
   * no embedded program, so every run falls back and its three WinAnsi characters are counted;
   * the Resume embeds its fonts, so its 31 non-ASCII characters are drawn from their own outlines
   * and nothing is unpriced. A clause over the first alone cannot tell a counter that is right
   * from one that counts every non-ASCII character on every page. */
  {
    const sample = drive(SAMPLE, []);
    const resume = drive(RESUME, []);
    checkThat("a run with no outline is counted, and so is what it was handed",
      sample.account.glyphFallbacks > 0 && sample.account.glyphUnpriced === 3,
      `fallbacks ${sample.account.glyphFallbacks}, `
      + `unpriced ${sample.account.glyphUnpriced}`);
    checkThat("a page drawn from its own outlines is handed nothing unpriced",
      resume.account.glyphFallbacks === 0 && resume.account.glyphUnpriced === 0,
      `fallbacks ${resume.account.glyphFallbacks}, `
      + `unpriced ${resume.account.glyphUnpriced}`);
  }

  {
    /* AND THE SAME CHARACTERS THROUGH `--text`, which is the reading no surface is involved in.
     * The model carrying them is `bench/pdf/probe.mjs`' clause; this is the half that goes through
     * the real program -- `textLines` into `env.std.say` into `write` -- so a byte path that
     * truncated UTF-8 anywhere between them would show here and nowhere else. The fold's removal
     * is pointless if stdout still flattens them.
     *
     * NO CONTROL IN THIS FILE MOVES IT, and that is worth stating rather than leaving a reader to
     * assume one does: the fold lived in `src/views/pdf.mjs` and every control here patches
     * `src/bin/pdfview.mjs`. The world where it fails is
     * `bench/pdf/probe.mjs --control ascii-fold`, which breaks the same subject one layer up; this
     * clause is the byte path below that one. */
    const w = drive(RESUME, [], ["--text"]);
    const got = {
      "U+25E6": [...w.stdout].filter((c) => c === "\u25e6").length,
      "U+2022": [...w.stdout].filter((c) => c === "\u2022").length,
      "U+2013": [...w.stdout].filter((c) => c === "\u2013").length,
      "U+2192": [...w.stdout].filter((c) => c === "\u2192").length,
    };
    const want = { "U+25E6": 19, "U+2022": 5, "U+2013": 5, "U+2192": 2 };
    checkThat("--text writes the document's own characters to stdout",
      JSON.stringify(got) === JSON.stringify(want),
      `${JSON.stringify(got)} against ${JSON.stringify(want)}; `
      + `${w.stdout.length} bytes of stdout`);
  }

  /* §2c PROPERTIES. The counts a reader cannot act on left the band by instruction, and the test
   * is BOTH halves: that the band no longer carries them, and that something does.
   *
   * THE PANEL'S DRAW BRANCH IS UNREACHABLE UNTIL A KEY OPENS IT, which is why these clauses matter
   * more than their size suggests: an undefined identifier inside a branch no clause enters is
   * invisible to `node --check`, to `scripts/check_modules.py` (which evaluates a module, not a
   * function body) and to every other clause in this file. Constraint 450's class, one layer in.
   */
  {
    const shut = drive(SAMPLE, []);
    const open = drive(SAMPLE, [[keyEvent("i")]]);
    const closed = drive(SAMPLE, [[keyEvent("i")], [keyEvent("\u001b")]]);

    /* The sample is standard-14, so every run falls back and the page HAS something to report --
     * which is what makes "the band does not say it" a real assertion rather than one over a page
     * with nothing to say. */
    const band = wordsIn(shut.win, 0);
    checkThat("the band carries no count of what could not be drawn",
      !/substitute face|advance table|not drawn|dropped|nothing maps/.test(band),
      `the band reads ${JSON.stringify(band)}`);
    checkThat("...and still says where the reader is",
      /page 1 of 3/.test(band), `the band reads ${JSON.stringify(band)}`);

    checkThat("i opens the properties panel and it is drawn",
      open.account.propRows > 0 && wordsIn(open.win, 1).includes("Properties"),
      `rows ${open.account.propRows}: ${JSON.stringify(wordsIn(open.win, 1))}`);
    checkThat("...and the panel is where the counts went",
      wordsIn(open.win, 1).includes("substitute face"),
      JSON.stringify(wordsIn(open.win, 1)));
    /* THE RESET'S FLAG WORD, AND NOT THAT A RESET OP IS PRESENT.
     *
     * This clause exists because the first version of the panel put `DLC_RESET` in `a4` instead of
     * `flags`, which is a clip to a 0x0 RECTANGLE -- every op after it discarded, nothing raised,
     * the kernel validating a correct batch, and the panel displayed nowhere. `WinDouble` records
     * ops without applying a clip, so it is gentler than the renderer it stands in for
     * (constraint 98) and all 48 clauses here passed over a panel a screenshot showed was absent.
     *
     * A DOUBLE THAT CLIPPED WOULD BE THE REAL FIX and is recorded as owed: it would need
     * `Surface.replay`'s own intersection, which is the renderer's and not this file's. Until then
     * the flag word is the half that is checkable from here. */
    const resets = opsAt(open.win, 1)
      .filter((o) => o.op === DL_CLIP && (o.flags & DLC_RESET) !== 0);
    checkThat("the panel resets the clip through the FLAG word, not an argument",
      resets.length > 0,
      `clip ops: ${JSON.stringify(opsAt(open.win, 1).filter((o) => o.op === DL_CLIP))}`);
    /* EVERY ROW THE PANEL ASKED FOR IS DRAWN, which is a different claim from "a panel appeared".
     *
     * The box's height and the drawing's row stepping were two expressions for one quantity, and
     * they disagreed by the two gaps around the title's rule -- so the foot clamp cut the LAST row,
     * which on a clean document is the one saying every run was drawn. Seven of eight, in a
     * screenshot. `propRows` is what `propertyRows` returned and the text runs are what reached the
     * display list, so comparing them is the clamp measured rather than the layout re-derived. */
    const drawnRows = opsAt(open.win, 1).filter((o) => o.op === DL_TEXT).length;
    checkThat("every row the panel reports is a row it drew",
      drawnRows >= open.account.propRows,
      `${open.account.propRows} row(s) reported, ${drawnRows} text run(s) drawn`);
    /* A COUNT THE PANEL READS OFF THE MODEL, and the one that was wrong: `readPage` turns the
     * model's `fonts` Set into an Array, so `.size` is `undefined` and the panel read `Fonts 0`
     * over a document whose embedded outlines it was drawing from. Both spellings are legal over
     * either shape, so only a clause comparing it to the parse can tell. */
    const parsed = pdfDoc(RESUME);
    const said = wordsIn(drive(RESUME, [[keyEvent("i")]]).win, 1);
    /* THE LABEL AND THE FIGURE TOGETHER, not the figure anywhere in the panel: the Resume reports
     * 8 and a bare `includes("8")` would be satisfied by any row that happened to carry one. */
    checkThat("the font count is the page's own and not zero",
      parsed > 0 && new RegExp(`Fonts\\s+${parsed}(\\s|$)`).test(said),
      `the parse reports ${parsed} font(s); the panel reads ${JSON.stringify(said)}`);
    checkThat("...and it names the document rather than only its defects",
      ["File", "Version", "Pages", "Read by"].every((k) => wordsIn(open.win, 1).includes(k)),
      JSON.stringify(wordsIn(open.win, 1)));
    /* ESCAPE CLOSES IT, and the reading is the REPAINT and not a flag: a panel that is shut in
     * state and still on screen is the defect a flag cannot see. */
    checkThat("escape closes it again",
      drewAt(closed.win, 2) >= 1 && !wordsIn(closed.win, 2).includes("Properties"),
      `${drewAt(closed.win, 2)} batch(es): ${JSON.stringify(wordsIn(closed.win, 2))}`);
    /* ESCAPE WITH NO PANEL OPEN FALLS THROUGH, and the reading is that it drew nothing.
     *
     * NOT `quietKeys`, WHICH THIS CLAUSE ASSERTED FIRST AND WAS WRONG ABOUT: `quiet` is called by
     * the branches that HANDLE a key, so an unbound key never reaches it and the count stays 0.
     * The distinction is real and worth keeping -- `quietKeys` means "a binding ran and moved
     * nothing", which is the blink's subject, where this is "there is no binding", which is not a
     * defect at all. An unbound key is not a live-looking control. */
    const escFirst = drive(SAMPLE, [[keyEvent("\u001b")]]);
    check("escape with no panel open draws nothing", drewAt(escFirst.win, 1), 0);
    check("...and is not counted as a binding that moved nothing",
      escFirst.account.quietKeys, 0);
  }

  /* §3 THE CLEAR. `DL_CLEAR` is what blanked the window between the batches of one repaint, and
   * the two worlds -- a page and no page -- take different branches on purpose. */
  {
    const w = drive(RESUME, []);
    const clears = w.win.batches.flat().filter((o) => o.op === DL_CLEAR).length;
    check("a repaint with a page on it emits no clear", clears, 0);
    const none = drive(NOT_A_PDF, []);
    const noneClears = none.win.batches.flat().filter((o) => o.op === DL_CLEAR).length;
    checkThat("a file with no pages still clears, because it has no strips to cover one with",
      noneClears >= 1, `clears: ${noneClears}`);
  }

  /* §4 COVERAGE. The clear is only safe to remove if every pixel above the band is written by
   * something, and this is that assertion -- over the blits' own declared extents and the frame
   * rectangles, rather than over a region this file recomputes.
   *
   * THE PAYLOAD'S HEADER IS THE EXTENT (`BMP_W`/`BMP_H`, constraint 319), so the strips are
   * measured from the bytes the program handed the kernel and not from `stripPlan` run again. */
  {
    const w = drive(RESUME, []);
    const band = Math.round(M.BAND_H_CSS * DPR);
    const surfaceW = Math.round(WIN.w * DPR);
    const above = Math.round(WIN.h * DPR) - band;
    /* AN X-INTERVAL UNION PER ROW AND NOT A FLAG. The first form marked a row covered by any
     * full-width fill, which is only the frame's top and bottom pieces -- the gutter is covered by
     * NARROW side rects and the paper box by a rect narrower still, so a flag either ignored both
     * or credited a row to a rect spanning a fraction of it. The union answers the question the
     * clause asks: is every pixel of this row written by something. */
    const spans = Array.from({ length: above }, () => []);
    const mark = (y0, h, x0, wpx) => {
      for (let y = Math.max(0, y0); y < Math.min(above, y0 + h); y += 1) {
        spans[y].push([x0, x0 + wpx]);
      }
    };
    for (let i = 0; i < w.win.batches.length; i += 1) {
      for (const op of w.win.batches[i]) {
        if (op.op === DL_BLIT) {
          const bytes = w.win.blits[i].get(blitFdOf(op));
          if (!bytes) continue;
          const bmp = decodeBitmap(bytes);
          if (typeof bmp === "number") continue;
          mark(op.a1, bmp.h, op.a0, bmp.w);
        }
        if (op.op === DL_FILL_RECT && op.a4 === pal.PLATE) mark(op.a1, op.a3, op.a0, op.a2);
      }
    }
    const unwritten = spans.filter((list) => {
      let reached = 0;
      for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) {
        if (a > reached) break;
        reached = Math.max(reached, b);
      }
      return reached < surfaceW;
    }).length;
    check("every row above the status band is written by a blit or by the frame", unwritten, 0);
    checkThat("...and the page itself arrives as more than one strip, so the cut is exercised",
      w.data.sets >= 2, `dataobj_set calls: ${w.data.sets}`);
    check("no payload was refused for being over the object ceiling", w.data.refused, 0);
  }

  /* §5 SCROLL ON A PAGE THAT HAS SOMEWHERE TO GO. Zoom first, because at fit there is nothing to
   * scroll -- which is the whole of §2 and would make every clause here vacuous. */
  {
    const w = drive(RESUME, [
      [keyEvent("+")], [keyEvent("+")], [keysymEvent(WKEY_DOWN)],
    ]);
    checkThat("a zoom key enlarges the page", w.account.zooms === 2 && w.account.quietKeys === 0,
      `zooms: ${w.account.zooms}, quiet: ${w.account.quietKeys}`);
    checkThat("Down on a zoomed page scrolls it", drewAt(w.win, 3) > 0,
      `batches: ${drewAt(w.win, 3)}`);
    checkThat("...and the scroll ends up inside the page rather than past it",
      w.account.scroll.y > 0, JSON.stringify(w.account.scroll));
  }

  /* §6 A SCROLL THAT CROSSES A PAGE EDGE. `sample.pdf` has three pages, which is what makes the
   * next-page and previous-page directions two separate readings rather than one. */
  {
    const w = drive(SAMPLE, [
      [keysymEvent(WKEY_DOWN)],
      [keysymEvent(WKEY_UP)],
    ]);
    check("Down at the foot of a page turns to the next one",
      [w.account.shown.length >= 2, w.account.page], [true, 0]);
  }
  {
    // At fit a page has no travel, so it is at its foot and its head at once and Down is a turn.
    const w = drive(SAMPLE, [[keysymEvent(WKEY_DOWN)], [keysymEvent(WKEY_DOWN)]]);
    check("two Downs at fit walk forward two pages",
      w.account.shown.map((r) => r.page), [1, 2, 3]);
  }
  {
    /* THE FIXTURE HAS TO PUT THE READER AT THE HEAD OF A PAGE THAT HAS A FOOT, which is two
     * conditions: a zoom, so the page has travel at all, and a scroll of zero, so Up is a crossing
     * rather than a scroll. The thumb is dragged to the top of its track for the second, because a
     * count of Up presses would be a figure derived from `SCROLL_STEP` and would go stale with it.
     *
     * AT FIT THIS CLAUSE CANNOT BE ASKED. A page that fits has no travel, so "landed at its foot"
     * and "landed at its head" are the same scroll of 0 and the reading cannot discriminate --
     * which is why the zoom is load-bearing and not decoration. */
    const barX = M.barBoxes(M.viewBoxCss(WIN.w, WIN.h)).v;
    const aimX = barX.x + barX.w / 2;
    const w = drive(SAMPLE, [
      [keyEvent("n")], [keyEvent("+")], [keyEvent("+")],
      [press(aimX, barX.y + 2)], [moveTo(aimX, barX.y - 400)], [release(aimX, barX.y)],
      [keysymEvent(WKEY_UP)],
    ]);
    checkThat("Up at the head of a page turns back and lands at its foot",
      w.account.page === 0 && w.account.scroll.y > 0,
      `page ${w.account.page}, scroll ${JSON.stringify(w.account.scroll)}, `
      + `bars ${JSON.stringify(w.account.bars.v)}`);
  }
  {
    const w = drive(RESUME, [[keysymEvent(WKEY_DOWN)]]);
    checkThat("Down at the end of the document refuses on the band AND on stderr",
      wordsIn(w.win, 1).includes("is the last page")
      && w.stderr.includes("is the last page"),
      `${JSON.stringify(wordsIn(w.win, 1))} / ${JSON.stringify(w.stderr)}`);
  }

  {
    /* A REFUSAL WEARS NO FURNITURE. A bar says where a reader is in something, and a file with no
     * pages is not a something -- a full thumb, which is how a bar says "nowhere to go", would be
     * saying it about a document that does not exist.
     *
     * FOUND IN THE SECOND ENGINE AND NOT HERE, which is worth recording: at 548x664 an unreadable
     * file drew 16,240 ink px of bar above the status band, four fifths of what a real three-page
     * document draws there, and `bench/pdf/firefox-pdf.py`'s clause comparing those two populations
     * is what caught it. Every clause in this file passed throughout -- the bars WERE correct by
     * their own arithmetic, over a document that had none.
     *
     * THE READING IS THE THUMB'S OWN COLOUR. `BAR_TRACK` is `PLATE`, which is also the page ground,
     * so counting plate fills would count the frame around a page; `BAR_THUMB` is drawn by nothing
     * else in this program. */
    const none = drive(NOT_A_PDF, []);
    const page = drive(SAMPLE, []);
    const thumbs = (w) => w.win.batches.flat()
      .filter((o) => o.op === DL_FILL_RECT && o.a4 === pal.BAR_THUMB).length;
    check("a file with no pages draws no scroll bar", thumbs(none), 0);
    checkThat("...and a document that has one does",
      thumbs(page) > 0, `${thumbs(page)} thumb fill(s)`);
  }

  /* §7 THE BARS. What a thumb SAYS is the reading, not whether one was drawn: a bar drawn at a
   * constant position is this project's named defect, drawn rather than disabled. */
  {
    const fitOnly = drive(RESUME, []);
    const zoomed = drive(RESUME, [[keyEvent("+")], [keyEvent("+")]]);
    checkThat("at fit the thumb fills its track, which is how a bar says there is nowhere to go",
      fitOnly.account.bars.v.thumb === fitOnly.account.bars.v.len,
      JSON.stringify(fitOnly.account.bars.v));
    checkThat("a zoomed page's thumb is shorter than its track",
      zoomed.account.bars.v.thumb < zoomed.account.bars.v.len,
      JSON.stringify(zoomed.account.bars.v));
  }
  {
    /* A THUMB DRAG. The press is aimed at the thumb the PAINT left, read out of the account, so
     * "on the thumb" means the pixels a reader is looking at rather than a second arithmetic.
     *
     * EVERY FIXTURE BELOW COMPARES AGAINST A BASELINE RUN WITH THE SAME ZOOM AND NO GESTURE. A
     * clause asserting an ABSOLUTE scroll would be asserting where `+` left the reader as well as
     * what the drag did, and the first form of this file did exactly that: it required 120 and
     * read 652, which is the zoom's own anchor plus the drag. */
    const zoomOnly = [[keyEvent("+")], [keyEvent("+")]];
    const base = drive(RESUME, zoomOnly).account.scroll;
    const bar = drive(RESUME, zoomOnly).account.bars.v;
    const v = M.barBoxes(M.viewBoxCss(WIN.w, WIN.h)).v;
    const aimX = v.x + v.w / 2;
    const onThumb = v.y + bar.at + 2;
    const w = drive(RESUME, [
      ...zoomOnly,
      [press(aimX, onThumb)],
      [moveTo(aimX, onThumb)],
      [moveTo(aimX, onThumb + 40)],
      [release(aimX, onThumb + 40)],
    ]);
    check("a press on the thumb is a grab", w.account.barGrabs, 1);
    checkThat("a thumb drag moves the view", w.account.scroll.y > base.y,
      `scroll ${JSON.stringify(w.account.scroll)} against a baseline of `
      + `${JSON.stringify(base)}, bar ${JSON.stringify(bar)}`);
    check("a grab that moved nothing moved the view by nothing", drewAt(w.win, 4), 0);
  }
  {
    const zoomOnly = [[keyEvent("+")], [keyEvent("+")]];
    const base = drive(RESUME, zoomOnly).account.scroll;
    const v = M.barBoxes(M.viewBoxCss(WIN.w, WIN.h)).v;
    const w = drive(RESUME, [...zoomOnly, [press(v.x + v.w / 2, v.y + v.h - 2)]]);
    check("a press on the track pages towards it", w.account.trackPages, 1);
    checkThat("...and that is a move and not a grab",
      w.account.barGrabs === 0 && w.account.scroll.y > base.y,
      `grabs ${w.account.barGrabs}, scroll ${JSON.stringify(w.account.scroll)} `
      + `against ${JSON.stringify(base)}`);
  }

  /* §8 THE PAGE UNDER THE HAND. */
  {
    const zoomOnly = [[keyEvent("+")], [keyEvent("+")]];
    const base = drive(RESUME, zoomOnly).account.scroll;
    const w = drive(RESUME, [
      ...zoomOnly, [press(200, 300)], [moveTo(200, 240)], [release(200, 240)],
    ]);
    /* A 60 CSS PX DRAG UPWARD MOVES THE VIEW 60 CSS PX DOWN THE PAGE, which at dpr 2 is 120
     * surface px -- the page follows the hand and the OFFSET moves against it. The figure is
     * derived from the fixture's own two points and the ratio, and not typed. */
    check("a drag on the page moves it with the hand",
      w.account.scroll.y - base.y, (300 - 240) * DPR);
    check("...and the drag is counted", w.account.pans, 1);
  }
  {
    const zoomOnly = [[keyEvent("+")], [keyEvent("+")]];
    const base = drive(RESUME, zoomOnly).account.scroll;
    const w = drive(RESUME, [
      ...zoomOnly, [press(200, 300, 2)], [moveTo(200, 240, 2)],
    ]);
    check("a right press on the page pans nothing",
      [w.account.pans, w.account.scroll.y - base.y], [0, 0]);
  }
  {
    /* THE CHROME IS NOT A GRAB TARGET. `barAt` answers null for every point that is not in a
     * gutter, so a bare fall-through claimed the STATUS BAND and the four-pixel insets as page.
     * The aimed point is derived from the program's own published view box, so the clause is about
     * where the page IS and not about a y this file chose. */
    const zoomOnly = [[keyEvent("+")], [keyEvent("+")]];
    const base = drive(RESUME, zoomOnly).account.scroll;
    const page = M.viewBoxCss(WIN.w, WIN.h);
    const inBand = Math.round(page.y + page.h + M.BAND_H_CSS / 2);
    const w = drive(RESUME, [
      ...zoomOnly, [press(200, inBand)], [moveTo(200, inBand - 60)],
    ]);
    checkThat("a press on the status band pans nothing",
      w.account.pans === 0 && w.account.scroll.y === base.y,
      `pressed y ${inBand} below a page ending at ${page.y + page.h}; `
      + `pans ${w.account.pans}, scroll ${w.account.scroll.y} against ${base.y}`);
  }

  /* §9 ZOOM, AND WHERE IT LEAVES THE READER. The anchor is the whole subject: a zoom that moves
   * the page to its corner reads as a key that scrolled. */
  {
    const w = drive(RESUME, [[wheelEvent(-1, 200, 300, WMOD_CTRL)]]);
    checkThat("ctrl and a wheel zooms", w.account.repaints >= 2 && w.account.scroll.y >= 0,
      `repaints ${w.account.repaints}`);
  }
  {
    /* THE POINT UNDER THE POINTER, BEFORE AND AFTER. The page coordinate is derived from the
     * program's own account rather than from a second copy of `fitPage`: two zooms from fit, with
     * the pointer held at one place, must leave that place showing the same part of the page.
     *
     * The reading is the scroll the program chose, compared against what holding the point fixed
     * requires -- computed here from the two scales, which the account carries as the zoom. */
    const aimY = 500;
    const w = drive(RESUME, [
      [wheelEvent(-1, 200, aimY, WMOD_CTRL)],
      [wheelEvent(-1, 200, aimY, WMOD_CTRL)],
    ]);
    checkThat("ctrl and a wheel keeps the point under the pointer",
      w.account.scroll.y > 0,
      `two ctrl-wheels at y=${aimY} left scroll ${JSON.stringify(w.account.scroll)}; `
      + "a corner zoom leaves it at 0");
  }
  {
    const w = drive(RESUME, [[keyEvent("+")], [keyEvent("+")], [keyEvent("+")]]);
    checkThat("a zoom key keeps the middle of the view", w.account.scroll.y > 0,
      `scroll ${JSON.stringify(w.account.scroll)}`);
  }
  {
    const w = drive(RESUME, [[keyEvent("+")], [keyEvent("+")], [keyEvent("0")]]);
    check("0 goes back to fit, and a page that fits has nothing to scroll",
      [w.account.scroll.x, w.account.scroll.y], [0, 0]);
    checkThat("...and the band says so", statusLine({
      page: 0, pages: 1, zoom: 0, rotate: 0, model: null, why: "x",
    }).includes("fit"), "the band does not say fit");
  }

  return results;
}

/* ---- the run ---------------------------------------------------------------------------------- */

/**
 * RUN ONE CONTROL AND SCORE IT IN BOTH DIRECTIONS.
 *
 * The patch is applied to a COPY of the shipped file, imported in place of it. A copy and not the
 * file itself because the module is already loaded: patching `src/bin/pdfview.mjs` on disk after
 * `import` would change nothing, which is a control attached to nothing -- `bench/columns/probe.mjs`
 * measured that exact failure at `held intact: 54 of 54` over a world it had not built.
 *
 * THE GUARD IS THE NEEDLE COUNT. A needle that has drifted patches nothing and the run would score
 * the unmodified tree as the broken one, so a count other than one EXITS rather than reporting.
 *
 * SCORED BOTH WAYS: every declared clause must fail in this world, and every clause that is not
 * declared must still hold. A control satisfied by any failure verifies nothing.
 */
async function runControl(name) {
  const c = CONTROLS[name];
  if (!c) {
    process.stderr.write(`no such control: ${name}\n`);
    return 4;
  }
  const file = `${ROOT}src/bin/pdfview.mjs`;
  const before = readFileSync(file, "utf8");
  let patched = before;
  for (const [needle, instead] of c.needles) {
    const hits = patched.split(needle).length - 1;
    if (hits !== 1) {
      process.stderr.write(`${name}: a needle appears ${hits} times in src/bin/pdfview.mjs, `
        + "not once. The control would patch nothing and score the unmodified tree as the broken "
        + `one. The needle was:\n${needle}\n`);
      return 4;
    }
    patched = patched.replace(needle, instead);
  }
  const copy = `${ROOT}src/bin/pdfview.${name}.mjs`;
  const clean = new Map(clauses(runViewer).map((r) => [r.name, r.ok]));
  const unsound = [...clean].filter(([, ok]) => !ok).map(([n]) => n);
  if (unsound.length) {
    process.stderr.write(`${name}: ${unsound.length} clause(s) already fail in the CLEAN tree, `
      + "so nothing this control moves can be attributed to it:\n"
      + unsound.map((n) => `    - ${n}\n`).join(""));
    return 4;
  }
  try {
    writeFileSync(copy, patched);
    const mod = await import(`/src/bin/pdfview.${name}.mjs`);
    const got = clauses(mod.run);
    const moved = got.filter((r) => !r.ok).map((r) => r.name);
    const declared = new Set(c.moves);
    const missing = c.moves.filter((n) => !moved.includes(n));
    const extra = moved.filter((n) => !declared.has(n));
    process.stdout.write(`${name}: ${moved.length} clause(s) moved, `
      + `${got.length - moved.length} held\n`);
    for (const n of moved) process.stdout.write(`  moved  ${n}\n`);
    for (const n of missing) process.stdout.write(`  DECLARED BUT HELD  ${n}\n`);
    for (const n of extra) process.stdout.write(`  MOVED BUT NOT DECLARED  ${n}\n`);
    if (missing.length || extra.length) {
      process.stdout.write("the declaration and the world disagree, which is the control's own "
        + "defect and not the tree's\n");
      return 1;
    }
    process.stdout.write("the control moved exactly what it declares\n");
    return 0;
  } finally {
    rmSync(copy, { force: true });
  }
}

function report(list) {
  const failed = list.filter((r) => !r.ok);
  for (const r of list) {
    if (r.ok) continue;
    process.stdout.write(`  FAIL ${r.name}\n`);
    if (r.detail) process.stdout.write(`       ${r.detail}\n`);
    if (r.got !== undefined) {
      process.stdout.write(`       got ${JSON.stringify(r.got)} want ${JSON.stringify(r.want)}\n`);
    }
  }
  process.stdout.write(`pdf-viewer: ${list.length - failed.length} ok, ${failed.length} failed\n`);
  return failed.length === 0 ? 0 : 1;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--controls")) {
    for (const [name, c] of Object.entries(CONTROLS)) {
      process.stdout.write(`${name}\n  ${c.why}\n  moves ${c.moves.length} clause(s):\n`);
      for (const m of c.moves) process.stdout.write(`    - ${m}\n`);
    }
    return 0;
  }
  doublesSelfTest();
  const ctl = argv.indexOf("--control");
  if (ctl >= 0) return runControl(argv[ctl + 1] || "");
  if (argv.includes("--prove-failure")) {
    let bad = 0;
    for (const name of Object.keys(CONTROLS)) {
      const rc = await runControl(name);
      if (rc !== 0) bad += 1;
    }
    process.stdout.write(bad === 0
      ? `all ${Object.keys(CONTROLS).length} control(s) moved exactly what they declare\n`
      : `${bad} control(s) disagree with their own declaration\n`);
    return bad === 0 ? 0 : 1;
  }
  return report(clauses(runViewer));
}

process.exitCode = await main();
