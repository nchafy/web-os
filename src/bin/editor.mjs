// `editor`: a barebones text editor — a caret you can move, text you can change in the MIDDLE, and
// a viewport that scrolls. And a MODAL DIALOG it will not close without.
//
// The contract this program is written against is in src/bin/true.mjs.
//
// WHAT IS IN:
//
//   a caret, moved with the arrows / Home / End / PageUp / PageDown, and PLACED BY A CLICK
//   insert at the caret, Backspace before it, Delete after it, Enter splits the line
//   THE FILE OPENS AT THE TOP: line 1, column 1, scroll 0
//   the wheel scrolls and clamps at both ends; the caret is kept visible when it moves off screen
//   TWO SCROLL BARS, with a DRAGGABLE thumb that says where in the file the view is
//   ctrl-S saves, ctrl-shift-S is Save As, and the TITLE says which file and whether it is modified
//   A SELECTION, marked by dragging or by Shift plus a caret key, drawn as a solid block while the
//   keyboard is in this window and as an outline while it is not, and REPLACED by what is typed
//   over it. There is nowhere to copy it TO — see below.
//
// WHAT IS OUT: copy/paste, undo, find, word wrap, and syntax anything.
// COPY IS OUT AND THE SELECTION IS NOT, which looks like half a feature and is the honest half: a
// clipboard payload is a kernel-owned data object (`DOBJ_*`, constraint 240) and nothing in this
// program opens one, so a ctrl-C here would be a chord that silently does nothing — the live-looking
// control this project refuses to draw. What a selection buys without it is what a selection mostly
// is: marking a run and typing over it.
// A horizontal WHEEL is out too — `scrollX` is moved by the CARET and by the
// horizontal bar's own thumb and track, and by nothing else — because the bar is the drivable
// gesture and a sideways flick would fight `ensureVisible` for the same offset.
//
// THERE IS NO HELP TEXT ON THE WINDOW. A barebones editor does not narrate its own keybindings at
// the reader; the TITLE and the STATUS STRIP carry what it has to say.
//
// A SAVE WRITES BYTES TO THE FILE, AND REPORTING ONE THAT DID NOT IS THE WORST FAILURE THIS PROJECT
// HAS A NAME FOR (docs/PRD-SHELL.md R25). What a save is:
//
//   ctrl-S                 write the DOCUMENT to `savePath`, `fsync` it, and read it back through a
//                          FRESH `open` before reporting a byte count. A failure says the path and
//                          the errno and reports NO success.
//   ctrl-shift-S           the SAVE AS dialog: an owned, BLOCKING window with a name field, and
//                          ctrl-T raises its `Save as type` menu through `win_menu` — a process's
//                          own popup, drawn by the shell, so the dialog needs no drawing capability
//                          it does not have.
//   y, in the close dialog the same save, then the close. The destination is NAMED in the question,
//                          so `y` is not a blind write to somewhere a reader never saw.
//
// THE DOCUMENT IS NOT THE SCREEN, AND THE WINDOW SHOWS THE DOCUMENT AND ONLY THE DOCUMENT — one
// drawn line per `lines[i]`.
//
// THERE IS NO UNNAMED DOCUMENT. `savePath` is set before the first key arrives — the operand, or
// `std.sessionDir`'s directory plus `DEFAULT_NAME` — and it is in the TITLE.
// `sessionDir` falls back to the read-only base
// (`MNT_RO`, `mutErrno: EROFS`), and the fallback is NOT replaced here with somewhere writable: a
// save there refuses by errno, which is the truth, and Save As is the way out of it.
//
// THREE FLAGS, AND NONE BELONGS ON A PROMPT. The first two open an extra window that exists to show
// a rule rather than to be useful, so the PRODUCT path — `editor <path>`, which is what the file
// association runs for a `.txt` or `.md` — opens exactly ONE window:
//
//   -a   a second window of this process, so an APP-modal dialog can be seen blocking it where a
//        WINDOW-modal one does not. That difference is the whole reason there are two axes.
//   -p   the tool PALETTE: owned, RENDER_ABOVE, blocking nothing. It is the only thing that shows
//        the owner CHAIN apart from modality. It is a flag and not unconditional, because opening a
//        text file must not put a second window on a reader's desktop; `www/m9.html` passes it.
//   --save-to-window-fd
//        THE NEGATIVE CONTROL: every save reports the byte count it would have written and writes
//        nothing to the file. Every drawing clause MUST still hold under it — the dialog, the
//        title, the cascade, the status strip, the reported count — because only a fresh `open`
//        tells the two worlds apart. A flag and not a source mutation, for
//        `scripts/serve.py --no-isolation`'s reason: a control nobody can re-run is a control
//        nobody re-runs.
//
//   --no-resurface
//        the control a surfaced program owes: ignore `WEV_CLIENT` entirely, so the backing store
//        keeps its opening size and is CSS-stretched to whatever the frame becomes.
//        `src/bin/files.mjs` carries the same flag for the same reason.
//
// AND FOUR CONTROLS, ONE PER BEHAVIOUR THE CLAUSES ABOVE REST ON. They exist because a clause has
// to be shown coupled to a behaviour and not to a constant, and the only run that can say so is one
// with the behaviour switched off (`CLAUDE.md`: inversion alone does not prove a check is coupled
// to its subject).
//
//   --append-only
//        an insert goes to the END of the document instead of to the caret. The caret still moves,
//        the click still places it and the status strip still reports its position.
//   --caret-at-end
//        the document opens with the caret on the LAST line and the viewport scrolled to it. Every
//        edit still lands at the caret and every wheel still clamps, so the world is the OPENING
//        POSITION and nothing else.
//   --no-clamp-scroll
//        the scroll offset is not bounded above, so a wheel runs the document off the bottom of the
//        window and the caret with it. The TOP edge still clamps, which is what makes this the
//        narrow world rather than "the scroll is broken" — both edges are asserted separately for
//        that reason (constraint 273's rule applied to a bound rather than to a threshold). IT
//        DROPS THE BOUND ON BOTH AXES, which is the evidence that the wheel, the caret and both
//        thumbs share ONE clamp rather than holding four.
//   --thumb-at-top
//        the bars are DRAWN AND SAY NOTHING: the thumb sits at its track's start whatever the
//        offset is, so a reader sees two bars and still cannot tell where in the file they are.
//        The draw site carries what it scopes the control to.
//
// THIS IS THE DEFAULT OPENER FOR EVERY FILE NOTHING ELSE CLAIMS, so it must be able to say
// "that is not text" — and `std.openerForPath`'s fallback rests on this program doing it.
//
//   notTextFault   a NUL byte in the first block means the bytes are not text. Nothing is loaded,
//                  the status strip says which byte and at what offset, and the document stays
//                  empty.
//   destFault      and a save to THAT path is then refused, because the file's bytes are not in
//                  the document: writing would replace them with an empty document and report a
//                  byte count for it. That is the dishonest success `--save-to-window-fd` exists
//                  to name, with the reader's data on the other end of it.
//
// A NUL AND NOT A DECODE TEST, and the limit is stated rather than hidden. `TextDecoder` replaces
// every byte it cannot read, so a decode never fails and cannot be the test; a NUL is what `git`
// and `grep` use and the only signal in the bytes that does not need a charset guess. What it does
// NOT catch is 8-bit text in some other encoding — no NUL, so it loads, and the glyphs are wrong.
// It also does not catch a NUL past the first block.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE, EIO,
  O_WRONLY, O_CREAT, O_TRUNC, NAME_MAX, MAX_INLINE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_CLIENT, WEV_ITEM,
  WEV_POINTER, WEV_WHEEL,
  WMODAL_NONE, WMODAL_WINDOW, WMODAL_APP, WMODE_BLOCKING, WMODE_RENDER_ABOVE,
  WMOD_SHIFT, WITEM_CONTEXT, WPTR_DOWN, WPTR_UP, WPTR_MOVE, WPTR_LEAVE,
  WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END,
  WKEY_PAGE_UP, WKEY_PAGE_DOWN, WKEY_DELETE,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DL_MAX_OPS, DLT_MONO, DLT_ELLIPSIS,
  TEXT_SIZES, ADVANCE_PATH, decodeAdvances, advanceWidth,
  encodeTextRun, keyBytesOf, keysymOf, itemAt, wheelAt,
} from "/src/abi.mjs";

const NAME = "editor";

const POLL_MS = 200;
const CEILING_MS = 120000;

/** The mode a saved file is created with. 0o644 is `std`'s own default for `open` and `touch`'s
 *  `DEFAULT_MODE`; a document is not executable. */
const SAVE_MODE = 0o644;

/** The name a document gets when the caller named no file. The EXTENSION matters and is not
 *  decoration: `std.OPENS_FILES` routes `.txt` back to this program, so a saved document is one the
 *  file association can re-open (constraint 290's rule for a row a reader can use). */
const DEFAULT_NAME = "untitled.txt";

/* ---- THE KEYS, AND WHICH SPACE EACH ONE LIVES IN ---------------------------------------------
 *
 * A KEYSYM AND A KEY'S BYTES ARE DISJOINT AND EXHAUSTIVE (`src/abi.mjs`'s `keysymOf`, constraint
 * 299), and a surfaced window receives BOTH.
 *
 * SO THE SPLIT HERE IS THE ABI'S AND NOT A PREFERENCE:
 *
 *   BYTES    Enter 10, Tab 9, Backspace 127, Escape 27, and a Ctrl chord as its C0 byte — Ctrl+A
 *            is 1, so Ctrl+S is 19 and Ctrl+T is 20. Adding a keysym row for Enter, Tab or
 *            Backspace would take the key away from every program that reads them today, which is
 *            why `WKEY_*` has no row for any of the three.
 *   KEYSYMS  the arrows, Home, End, PageUp, PageDown and Delete. `a == 0` is the discriminator and
 *            `keysymOf` is the one place it is read.
 *
 * CTRL+LETTER IS THE BROWSER'S ON WINDOWS and is not on macOS, where its own chords are
 * Command-based; that bill is `src/bin/files.mjs`'s Ctrl+N (new window) already, and this project's
 * measured platform is macOS. */
const KEY_ENTER = 10;
const KEY_TAB = 9;
const KEY_ESCAPE = 27;
const KEY_BACKSPACE = 127;
const KEY_CTRL_S = 19;
const KEY_CTRL_T = 20;

/** The first byte this program types into a document. Below it are the C0 controls, which Enter and
 *  Tab are handled out of above: a stray control byte in a file is a byte no reader can see and
 *  none can retype. A byte ABOVE 0x7e is a UTF-8 lead or continuation and is kept — `std.text`
 *  decodes the sequence `keyBytesOf` carried. */
const PRINTABLE_LO = 0x20;

/** How much of a file is tested for a NUL: THE FIRST BLOCK, and a block here is `MAX_INLINE` — the
 *  most bytes one `read` returns (`src/abi.mjs`), so the window is this system's own unit rather
 *  than a number chosen here. Bounded and not the whole file, because the test must cost the same
 *  on a 4 GiB file as on a 4-byte one; the cost of the bound is the NUL at offset 100,000 that is
 *  not seen, which is `git`'s and `grep`'s bargain too. */
const SNIFF_BYTES = MAX_INLINE;

/* ---- THE GEOMETRY, CSS px ---------------------------------------------------------------------
 *
 * EVERY NUMBER BELOW IS CSS PIXELS AND EVERY NUMBER IN A DISPLAY LIST IS SURFACE PIXELS. `toSurface`
 * is the one border between them, for the reason `src/bin/files.mjs` states at its own: a
 * per-constant scaling is how two constants come to disagree, and a CSS-px box handed to
 * `win_surface` is numerically right at dpr 1 and wrong by the ratio everywhere else, with every
 * expectation green.
 */

/** The inset the text sits inside. */
const PAD = 6;
/**
 * THE TEXT SIZE, CSS px, AND IT IS 12 FOR A MEASURED REASON RATHER THAN A VISUAL ONE.
 *
 * The advance table is indexed in SURFACE px (`TEXT_SIZES`, constraint 302), so the size that
 * matters is `round(TEXT_PX * dpr)`: 12 gives 12, 18 and 24 at dpr 1, 1.5 and 2, and `TEXT_SIZES`
 * prices all three. A size whose product falls outside that set has no row, and the caret would
 * then rest on `derivedCell`'s fallback rather than on a measurement — see `monoCell`.
 */
const TEXT_PX = 12;
/** One line's box, CSS px. 16 for a 12 px run leaves 4 px of leading, which is what makes a column
 *  of lines read as lines rather than as a block. It is also the caret's height: a caret shorter
 *  than its line reads as a cursor hovering between two of them. */
const LINE_H = 16;
/** Where a run's TOP sits inside its line box — `DL_TEXT` is drawn `textBaseline: "top"`
 *  (`src/wm/surface.mjs`), so this is a top and not a baseline. Two px centres a 12 px run in a
 *  16 px line. */
const TEXT_DY = 2;
/** The status strip, CSS px: the bottom line of the client area, below the viewport. It carries
 *  `Ln N, Col N` and whatever the last save said.
 *
 *  IT IS DRAWN BEFORE THE `DL_CLIP`, and that is load-bearing rather than tidy: the clip bounds the
 *  VIEWPORT, this sits below it, and a canvas clip only ever INTERSECTS — so a strip drawn after
 *  the clip would be cut away entirely and a reader would have no status line and no error. */
const FOOT_H = 18;
/**
 * A TAB STOP, IN COLUMNS, AND WHY A TAB IS EXPANDED AT ALL.
 *
 * `advanceWidth` prices `ADV_CP_MIN..ADV_CP_MAX` — printable ASCII — and a tab is below that range,
 * so the table cannot say how wide one is and nor can the renderer be asked. A caret that counted a
 * tab as one cell would sit in the wrong place for the whole rest of the line, every line, with no
 * error anywhere.
 *
 * SO A TAB IS EXPANDED TO SPACES FOR THE DRAWING AND FOR THE ARITHMETIC, AND KEPT AS A TAB IN THE
 * DOCUMENT. That is a terminal's own model and it makes the two agree by construction: `expand` is
 * what is drawn, `visColOf` is what the caret is placed from, and both read this one number. Eight
 * is what `expand(1)` in every Unix pager uses.
 */
const TAB_W = 8;
/** The width and height the window OPENS at, CSS px. A guess, and all it may be: the first
 *  `WEV_CLIENT` replaces both, and what the frame's chrome costs is the page's to measure. */
const START_W = 520;
const START_H = 340;

/* ---- THE PALETTE ------------------------------------------------------------------------------
 *
 * A KNOWN SECOND COPY. These are the values
 * `src/bin/files.mjs` draws its own list with — `PAPER` 0x12161cff, `INK` 0xe8edf4ff, the dim ink
 * and the rule — and they are RESTATED because there is nowhere yet to import them from: a program
 * may not import kernel code, `src/wm/aero.mjs` is page-side and builds a stylesheet, and
 * `src/libos/std.mjs` has no palette. Two programs is the second caller that earns one
 * (`CLAUDE.md`: the second caller justifies the abstraction), so the condition that closes this row
 * is a `std` palette with these four names in it.
 */
const PAPER = 0x12161cff;
const INK = 0xe8edf4ff;
const INK_DIM = 0x97a1afff;
const RULE = 0x2a313bff;
/** The status strip's plate, a shade off the paper so the strip reads as chrome and not as a line
 *  of the document. `src/bin/files.mjs`'s `CRUMB_FILL`. */
const FOOT_FILL = 0x1a2027ff;
/**
 * THE ONE COLOUR OF A MARK THIS PROGRAM PUTS OVER TEXT — the caret and the selection, which are two
 * facts with one decision behind them: solid while the keyboard is in this window, an outline of
 * the same box while it is elsewhere. BLACK BY INSTRUCTION, and `src/wm/aero.mjs`'s `MARK_INK`
 * is the terminal's statement of the same choice — two programs cannot share a constant here (see
 * `PAPER`'s note above), so this is a second STATEMENT of one decision and the condition that
 * closes the row is the same `std` palette.
 *
 * ONE CONSTANT AND NOT TWO, which is a claim about the design and not a saving: a caret and a
 * selection are both "where the text is marked", and giving them separate tints would be inventing
 * a distinction the reader was not offered. `www/m29.html` finds the caret by this ink and takes
 * the LAST such fill in a batch, which the caret is — it is pushed after the selection's spans.
 *
 * ON THIS PAPER IT IS A WEAK MARK AND THAT IS WORTH SAYING. The document's paper is `PAPER`,
 * rgb(18,22,28), so a black block differs from it by 18 of 255 on the darkest channel. The
 * terminal's paper is near-white and the same black reads hard there. Changing it is one edit here
 * and one in `src/wm/aero.mjs`.
 *
 * THE GLYPHS ARE NOT INVERTED OVER IT, and the terminal's are — one rule, two papers. A mark must
 * leave its text readable, so the run keeps whichever of a screen's two colours stands off black:
 * this document's `INK` is near-white already, while the terminal's ink is near-black and so
 * inverts to its paper. Inverting here would draw `PAPER` on black and hide the marked text
 * altogether. It is why both marks are drawn BEFORE the runs: the glyph paints over the block, so
 * a caret sitting on a character does not hide it.
 */
const MARK_INK = 0x000000ff;
/** The unfocused outline's width, SURFACE px rather than CSS: a hairline that stays a hairline. */
const SEL_EDGE_W = 1;
/** The keysyms that extend a selection under Shift and drop one without it. A SET AND NOT A TEST
 *  ON THE SWITCH'S DEFAULT: an unbound key — a function key — must leave a selection alone, and
 *  `WKEY_DELETE` is absent because deleting a selection IS its end rather than a move. */
const SELECT_MOVERS = new Set([
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, WKEY_PAGE_UP, WKEY_PAGE_DOWN,
]);
/* THE BARS' THREE TONES, and they are the plate and the two inks already in this file rather than
 * three new ones: the track is the status strip's plate (so the chrome reads as one surface), the
 * thumb is `INK_DIM`'s neighbour from `src/bin/files.mjs`'s `BAND_UNKNOWN`, and the edge is the
 * dimmer ink. A thumb the colour of the track is a thumb nobody can see; a thumb the colour of the
 * caret would claim to be the keyboard. */
const BAR_TRACK = 0x1a2027ff;
const BAR_THUMB = 0x3a3f48ff;
const BAR_THUMB_EDGE = 0x97a1afff;

/** Characters, not code units: `"x".length` is 1 and `"😀".length` is 2, and a caret column that
 *  counted code units would land between the halves of a surrogate pair — bytes no decoder reads
 *  back. Every column in this program is an index into one of these arrays. */
const chars = (s) => Array.from(String(s));

/**
 * A LINE WITH ITS TABS EXPANDED, which is BOTH what is drawn and what the caret is measured
 * against. See `TAB_W` for why there is no third option.
 */
function expand(line, tabW = TAB_W) {
  const s = String(line);
  if (!s.includes("\t")) return s;
  let out = "";
  /* THE TAB STOP IS COUNTED IN CELLS AND NOT IN CODE UNITS, which is a fix and not a flourish —
   * the same one `visColOf` carries. `out.length` counts code UNITS, so one astral character
   * before a tab made the stop one short: `"\u{1f600}\t"` padded to column 8 from a count of 2
   * instead of from a count of 1, and the tab was 6 cells wide where it should be 7. Every column
   * after it was then one cell left of its glyph, and `cxOfVisCol` — which walks characters —
   * disagreed with this function about where the tab ends. `bench/m29-editor/probe.mjs` found it on
   * the sample `"\u{1f600}\t\u{1f600}"`, one clause after it found the same mistake in
   * `visColOf`. */
  let col = 0;
  for (const ch of chars(s)) {
    if (ch === "\t") {
      const pad = tabW - (col % tabW);
      out += " ".repeat(pad);
      col += pad;
    } else {
      out += ch;
      col += 1;
    }
  }
  return out;
}

/**
 * THE VISUAL COLUMN a character index sits at: how many CELLS of `expand(line)` come before it.
 * Equal to `cx` for a line with no tab, which is every line in most files.
 *
 * WHAT IS STILL A LIMIT, SAID HERE RATHER THAN DISCOVERED: a monospaced font may render an emoji
 * DOUBLE width, and the advance table prices `ADV_CP_MIN..ADV_CP_MAX` — printable ASCII — so this
 * program cannot know. One character is one cell to the caret and to the hit test, which keeps the
 * two in agreement with each other; where they can disagree with the GLYPH is for a character the
 * table does not price, and that is the same declared limit the header's NUL paragraph names for
 * 8-bit text.
 */
function visColOf(line, cx) {
  return chars(expand(chars(line).slice(0, Math.max(0, cx)).join(""))).length;
}

/**
 * `visColOf`'S PARTNER: the character index nearest a visual column.
 *
 * DECLARED INVERSES ON A BOUNDARY, AND A ROUNDING INSIDE A TAB. `cxOfVisCol(line, visColOf(line,
 * cx))` is `cx` for every `cx` — that is the pair a click has to satisfy. A column STRICTLY inside
 * an expanded tab belongs to no character at all, so it goes to the nearer of the two boundaries,
 * which is what a reader clicking in the middle of an indent means.
 */
function cxOfVisCol(line, want) {
  const cs = chars(line);
  const target = Math.max(0, want);
  let at = 0;
  for (let i = 0; i < cs.length; i += 1) {
    const next = at + (cs[i] === "\t" ? TAB_W - (at % TAB_W) : 1);
    if (target < next) return target - at <= next - target ? i : i + 1;
    at = next;
  }
  return cs.length;
}

/**
 * WHY THESE BYTES ARE NOT TEXT, as a sentence, or "" when they are.
 *
 * IT IS THIS PROGRAM'S AND NOT `src/libos/std.mjs`'s, on `CLAUDE.md`'s rule: there is one caller.
 */
export function notTextFault(bytes) {
  const n = Math.min(bytes.length, SNIFF_BYTES);
  for (let i = 0; i < n; i += 1) {
    if (bytes[i] === 0) {
      return `not text — byte ${i} of ${bytes.length} is a NUL`;
    }
  }
  return "";
}

/* ---- THE DOCUMENT, AS PURE FUNCTIONS ---------------------------------------------------------
 *
 * A STATE IS `{lines, cy, cx}` AND EVERY EDIT RETURNS A NEW ONE. This half of the program performs
 * no I/O, closes over no capability and reads no clock, which is what lets
 * `bench/m27-editor/probe.mjs` drive the real editing model under plain Node with no kernel, no
 * window and no OPFS — the same bargain `src/fs/` makes and for the same reason (`CLAUDE.md`: a
 * codec that reaches for storage inside its parse path breaks the gate).
 *
 * `changed` IS ON EVERY RESULT AND IS NOT DERIVED BY THE CALLER. A Backspace at the start of the
 * first line and a Delete at the end of the last one are legitimate no-ops; a caller comparing
 * strings to find out would be a second definition of what each edit means.
 */

/**
 * A FILE'S TEXT INTO LINES, AND THE TERMINATOR IT WAS WRITTEN WITH.
 *
 * `eol` IS CARRIED AND NOT NORMALISED AWAY. A CRLF file saved back as LF is every line of a
 * reader's file changed by a program they asked to edit one character of — a silent rewrite, and
 * the byte count in the status strip would even agree with itself. So the terminator is detected
 * once, kept, and used by `joinDoc`: `joinDoc(splitDoc(t)) === t` for either convention, which is
 * the round trip `bench/m27-editor/probe.mjs` asserts.
 *
 * A TRAILING TERMINATOR LEAVES AN EMPTY LAST LINE, deliberately: that is where a caret goes when a
 * reader presses End at the bottom of a POSIX text file, and dropping it would make the first save
 * of an untouched file shorter than the file.
 */
function splitDoc(text) {
  const s = String(text);
  const eol = s.includes("\r\n") ? "\r\n" : "\n";
  return { lines: s.split(eol), eol };
}

function joinDoc(lines, eol = "\n") {
  return lines.join(eol);
}

/** A caret inside the document. `lines` is never empty — an empty document is one empty line, so
 *  there is always a line to put a caret on and `lines[cy]` is never undefined. */
function clampCaret(lines, cy, cx) {
  const rows = lines.length > 0 ? lines : [""];
  const y = Math.min(Math.max(0, cy | 0), rows.length - 1);
  const len = chars(rows[y]).length;
  return { cy: y, cx: Math.min(Math.max(0, cx | 0), len) };
}

/**
 * THE SELECTION AS AN ORDERED PAIR, or `null` for none.
 *
 * A selection is held as an ANCHOR plus the caret, and never as an ordered pair in the state: the
 * anchor is where the gesture started and the caret is where it is now, so a reader dragging back
 * past the anchor inverts the pair and the anchor must not move. Ordering is therefore a question
 * asked at the moment of drawing or cutting, which is what this answers.
 *
 * AN EMPTY RANGE IS NO SELECTION. A click sets an anchor at the caret, so `anchor` alone does not
 * mean there is anything selected — and a 0-wide highlight drawn at the caret would be a second
 * caret in a different colour.
 */
function selectionOf(anchor, cy, cx) {
  if (!anchor) return null;
  if (anchor.cy === cy && anchor.cx === cx) return null;
  const first = anchor.cy < cy || (anchor.cy === cy && anchor.cx < cx);
  return first
    ? { from: { cy: anchor.cy, cx: anchor.cx }, to: { cy, cx } }
    : { from: { cy, cx }, to: { cy: anchor.cy, cx: anchor.cx } };
}

/**
 * ONE SPAN PER LINE THE SELECTION TOUCHES, in CHARACTER columns.
 *
 * `tail` SAYS THE LINE'S NEWLINE IS INSIDE THE SELECTION, and it is a separate field rather than a
 * column past the end for two reasons: `visColOf` is undefined past a line's last character, and
 * the mark for a selected newline is a convention of the DRAWING — a part-cell stub after the last
 * glyph — not a column anything can put a caret on. Without it a selection spanning three lines
 * draws as three runs with nothing joining them, and an empty line inside one draws as nothing at
 * all.
 *
 * CLAMPED TO THE DOCUMENT rather than trusted: the lines can shrink under a selection (an undo
 * would, if there were one), and a span naming a line that is gone would index `undefined`.
 *
 * `first`/`last` BOUND THE WORK AND NOT THE ANSWER'S MEANING, which is the difference between this
 * and a caller filtering the result. A selection over a 50,000-line file is 50,000 spans and each
 * one costs an `Array.from` over its line, so a paint that built them all and then dropped the
 * forty it could draw did that work on every frame of a drag. `tail` is still measured against the
 * SELECTION's own bottom and never the window's: the last visible line of a selection that
 * continues below the viewport carries its newline mark, or the mark says the selection ends where
 * the screen does.
 */
function selectionSpans(sel, lines, first = 0, last = Infinity) {
  if (!sel) return [];
  const rows = lines.length > 0 ? lines : [""];
  const end = Math.max(0, Math.min(sel.to.cy, rows.length - 1));
  const top = Math.max(0, Math.min(sel.from.cy, rows.length - 1), first);
  const bottom = Math.min(end, last);
  const out = [];
  for (let i = top; i <= bottom; i += 1) {
    const len = chars(rows[i]).length;
    const from = i === sel.from.cy ? Math.min(sel.from.cx, len) : 0;
    const to = i === sel.to.cy ? Math.min(sel.to.cx, len) : len;
    out.push({ line: i, from, to, tail: i < end });
  }
  return out;
}

/**
 * THE SELECTED TEXT REMOVED, with the caret left where the selection started.
 *
 * `splitLine`'s INVERSE OVER A RANGE: the head of the first line and the tail of the last become
 * one line and everything between them goes. It is the one place a multi-line cut is expressed, so
 * backspace, delete and typing over a selection are all this call followed by their own work.
 */
function cutSelection(st, sel) {
  if (!sel) return { ...st, changed: false };
  const lines = st.lines.slice();
  /* CLAMPED TO THE DOCUMENT, as `selectionSpans` is and for a sharper reason. `chars` is
   * `Array.from(String(s))`, so a line index the document does not have decodes `undefined` into
   * the nine characters of the word rather than throwing — a cut past the end wrote `aundefined`
   * into a reader's document and a save wrote it to their file. Total over any pair of points, so
   * no caller has to have checked. */
  const last = Math.max(0, lines.length - 1);
  const top = Math.max(0, Math.min(sel.from.cy, last));
  const bottom = Math.max(top, Math.min(sel.to.cy, last));
  /* A COLUMN ON A LINE THAT IS GONE IS NOT A COLUMN ON THE LINE THAT TOOK ITS PLACE, which is what
   * clamping the line index alone got wrong: `to.cx` of 0 on a vanished line 2, read against line
   * 1, kept the whole of line 1 as the tail and the cut GREW the document. A range whose end is
   * past the document runs to the end of it, so there is no tail; a range whose start is past it
   * begins at the end of the last line, so there is no head. */
  const head = sel.from.cy > last ? lines[top] : chars(lines[top]).slice(0, sel.from.cx).join("");
  const tail = sel.to.cy > last ? "" : chars(lines[bottom]).slice(sel.to.cx).join("");
  lines.splice(top, bottom - top + 1, head + tail);
  return { lines, cy: top, cx: chars(head).length, changed: true };
}

/** Text at the caret. Multi-character because one key can carry a multi-byte UTF-8 sequence that
 *  decodes to one character, and because a paste would come through here if there were one. */
function insertText(st, s) {
  const text = String(s);
  if (text === "") return { ...st, changed: false };
  const lines = st.lines.slice();
  const cs = chars(lines[st.cy]);
  lines[st.cy] = cs.slice(0, st.cx).join("") + text + cs.slice(st.cx).join("");
  return { lines, cy: st.cy, cx: st.cx + chars(text).length, changed: true };
}

/** Enter: the line is cut at the caret and the tail becomes the next line. The caret goes to column
 *  0 of that new line, which is where every editor puts it. */
function splitLine(st) {
  const lines = st.lines.slice();
  const cs = chars(lines[st.cy]);
  lines.splice(st.cy, 1, cs.slice(0, st.cx).join(""), cs.slice(st.cx).join(""));
  return { lines, cy: st.cy + 1, cx: 0, changed: true };
}

/** Backspace: THE CHARACTER BEFORE THE CARET, and not the last one in the file — which is the
 *  owner's complaint stated as a function. At column 0 it joins this line onto the end of the one
 *  above, and the caret lands at the join. */
function deleteBack(st) {
  if (st.cx > 0) {
    const lines = st.lines.slice();
    const cs = chars(lines[st.cy]);
    lines[st.cy] = cs.slice(0, st.cx - 1).join("") + cs.slice(st.cx).join("");
    return { lines, cy: st.cy, cx: st.cx - 1, changed: true };
  }
  if (st.cy === 0) return { ...st, changed: false };
  const lines = st.lines.slice();
  const above = lines[st.cy - 1];
  const at = chars(above).length;
  lines.splice(st.cy - 1, 2, above + lines[st.cy]);
  return { lines, cy: st.cy - 1, cx: at, changed: true };
}

/** Delete: the character AFTER the caret. At the end of a line it pulls the next line up, which is
 *  Backspace's case seen from the other side. */
function deleteForward(st) {
  const cs = chars(st.lines[st.cy]);
  if (st.cx < cs.length) {
    const lines = st.lines.slice();
    lines[st.cy] = cs.slice(0, st.cx).join("") + cs.slice(st.cx + 1).join("");
    return { lines, cy: st.cy, cx: st.cx, changed: true };
  }
  if (st.cy >= st.lines.length - 1) return { ...st, changed: false };
  const lines = st.lines.slice();
  lines.splice(st.cy, 2, lines[st.cy] + lines[st.cy + 1]);
  return { lines, cy: st.cy, cx: st.cx, changed: true };
}

/** THE CLIPPED BOX, CSS px: everything but the padding, the status strip and the two bar gutters.
 *  The ONE definition of where the document is drawn, read by the `DL_CLIP` op, by the hit test, by
 *  `scrollMax`, by `linesThatFit` and by both bars — so a click cannot land in a row the clip
 *  removed and a bar cannot promise travel the viewport does not have. */
function viewBox(wCss, hCss) {
  return {
    x: PAD,
    y: PAD,
    w: Math.max(0, wCss - PAD * 2 - BAR_W),
    h: Math.max(0, hCss - PAD - FOOT_H - BAR_W),
  };
}

/**
 * BOTH BARS ARE ALWAYS RESERVED.
 *
 * THE OBVIOUS DESIGN IS A FEEDBACK LOOP. Showing a bar only when its axis overflows makes the
 * viewport SMALLER, which can make the other axis overflow, which shows the other bar, which makes
 * the viewport smaller again — the input to the decision is the decision's own output, which is the
 * shape that settles into a stuck state (`CLAUDE.md`, the blur governor). The correction is to make
 * the input independent of the action, and a reserved gutter is that in one line, with no settling
 * pass and no hysteresis.
 */
const BAR_W = 14;
/** The shortest a thumb may be drawn, CSS px. A 50,000-line file's thumb is a fraction of a pixel
 *  of its track, and a thumb a reader cannot see is a thumb they cannot grab — so the length is
 *  floored and the POSITION arithmetic is told about it (`trackTravel`). */
const THUMB_MIN = 18;

/**
 * ONE AXIS OF A SCROLL BAR, AS NUMBERS: `{len, thumb, at, travel, max}`, all CSS px.
 *
 * ONE FUNCTION FOR BOTH BARS, AND THE AXES DIFFER ONLY IN WHAT IS HANDED TO IT. A vertical bar and
 * a horizontal one are the same arithmetic over a different content length, so a second copy is how
 * the two come to disagree about what "at the end" means — which is the defect the one-source table
 * in `CLAUDE.md` exists to prevent, stated for a thumb.
 *
 * `travel` IS THE TRACK LESS THE THUMB and is the denominator of every conversion in both
 * directions. It is returned rather than recomputed by the callers because `THUMB_MIN` makes it
 * NOT `len - len * view / content`: a floored thumb shortens the travel, and a drag that converted
 * with the unfloored figure would reach the bottom of the file before the bottom of the track.
 *
 * `max` IS `scrollMax`'S ANSWER AND IS PASSED IN. The clamp has one definition (`clampScrollY`) and
 * this must not be a second: a bar that could scroll past where the wheel can is a bar that shows
 * a reader blank paper.
 */
function barAxis(trackLen, contentLen, viewLen, offset) {
  const len = Math.max(0, trackLen);
  const max = Math.max(0, contentLen - viewLen);
  if (len <= 0) return { len: 0, thumb: 0, at: 0, travel: 0, max };
  /* A THUMB IS THE VIEWPORT'S SHARE OF THE CONTENT, and it FILLS THE TRACK when there is no
   * content past the viewport — which is how this program says "there is nowhere to go". */
  const share = contentLen > 0 ? Math.min(1, viewLen / contentLen) : 1;
  const thumb = max <= 0 ? len : Math.min(len, Math.max(THUMB_MIN, Math.round(len * share)));
  const travel = Math.max(0, len - thumb);
  const at = max <= 0 || travel <= 0 ? 0 : Math.round(travel * (Math.min(offset, max) / max));
  return { len, thumb, at, travel, max };
}

/**
 * HOW FAR THE VIEW MOVES FOR A THUMB DRAGGED `dPos` ALONG ITS TRACK — `barAxis`'s declared partner.
 *
 * A DELTA AND NOT AN ABSOLUTE POSITION, AND THAT IS WHY THE VIEW DOES NOT JUMP WHEN YOU GRAB. A
 * scrollbar that recomputed the offset from the pointer's absolute position would have to know
 * where inside the thumb the reader took hold of it, and any rounding in that round trip is a view
 * that lurches on a press that moved nothing. Against a delta the press is exactly `offset0` by
 * construction: `offsetFor(axis, 0) === 0` for every axis, which is the property a reader feels and
 * which `bench/m29-editor/probe.mjs` sweeps.
 *
 * `travel <= 0` ANSWERS 0 rather than dividing. A thumb that fills its track has nowhere to go, and
 * so has the view.
 */
function offsetFor(axis, dPos) {
  if (!axis || axis.travel <= 0 || axis.max <= 0) return 0;
  return (dPos * axis.max) / axis.travel;
}

/**
 * THE WIDEST LINE, IN VISUAL COLUMNS — the horizontal axis's content length, in cells.
 *
 * `visColOf(line, chars(line).length)` IS THE SAME ANSWER and this is the fast path: `visColOf`
 * builds an array per call, and this runs over every line of the document on every edit. A tab
 * forces the slow path, because a tab's width depends on where in the line it is.
 *
 * A LOW SURROGATE IS SKIPPED RATHER THAN COUNTED, which is `chars`' rule without the allocation:
 * `"😀".length` is 2 and it is one cell to the caret, so counting code units would make the bar
 * promise travel the document does not have.
 */
function visWidthOf(line) {
  const s = String(line);
  if (s.includes("\t")) return visColOf(s, chars(s).length);
  let n = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c >= 0xdc00 && c <= 0xdfff) continue;
    n += 1;
  }
  return n;
}

/** The document's width in visual columns: the widest line. Recomputed on every edit rather than
 *  patched, which is `CLAUDE.md`'s rule for a derived value — a `max` maintained incrementally only
 *  ever grows, so a deleted long line would leave the bar promising travel that is not there. */
function widestVisCol(lines) {
  let n = 0;
  for (const line of lines) {
    const w = visWidthOf(line);
    if (w > n) n = w;
  }
  return n;
}

/** How far the document may be scrolled, CSS px. `0` for a document shorter than its viewport,
 *  which is what makes "it clamps at the top" and "it clamps at the bottom" the same arithmetic at
 *  both edges rather than two cases. */
function scrollMax(nLines, viewH) {
  return Math.max(0, nLines * LINE_H - viewH);
}

/** Whole lines that fit the viewport. At least one, so a window dragged to nothing still shows the
 *  line the caret is on rather than none. */
function linesThatFit(viewH) {
  return Math.max(1, Math.floor(viewH / LINE_H));
}

/** The TOP of line `i` inside the client area, CSS px. `lineAtY`'s declared inverse. */
function yOfLine(i, scrollY, box) {
  return box.y + i * LINE_H - scrollY;
}

/** Which line a y lands on. `yOfLine`'s declared inverse: `lineAtY(yOfLine(i, s, b), s, b) === i`
 *  for every line and every scroll, which is the pair that makes a click select the row a reader
 *  was pointing at. It is NOT clamped — a y above the first line answers a negative index and the
 *  caller clamps, because "above the document" and "line 0" are two different facts. */
function lineAtY(yCss, scrollY, box) {
  return Math.floor((yCss - box.y + scrollY) / LINE_H);
}

/**
 * THE TWO BARS' RECTANGLES AND THE CORNER BETWEEN THEM, CSS px, from ONE viewport.
 *
 * THE DRAWING AND THE HIT TEST READ THIS AND NOTHING ELSE, which is `columnBoxes`/`columnAt`'s
 * rule in `src/bin/files.mjs`: two readings of one rectangle are how a press comes to land
 * somewhere the paint is not. `barAt` below is the inverse and it takes these same boxes.
 */
function barBoxes(box) {
  return {
    v: { x: box.x + box.w, y: box.y, w: BAR_W, h: box.h },
    h: { x: box.x, y: box.y + box.h, w: box.w, h: BAR_W },
    corner: { x: box.x + box.w, y: box.y + box.h, w: BAR_W, h: BAR_W },
  };
}

/**
 * WHICH PART OF WHICH BAR A POINT IS IN: `{axis, part, pos}`, or null for a point in neither.
 *
 * `barBoxes`'S DECLARED INVERSE. `axis` is `"v"` or `"h"`, `part` is `"thumb"` or `"track"`, and
 * `pos` is the point's distance ALONG that bar's track — the one number a drag needs, in the one
 * unit `barAxis` speaks.
 *
 * THE CORNER BELONGS TO NEITHER BAR AND ANSWERS NULL. A press there is a press on chrome, and
 * giving it to one of the two axes would make a reader aiming at the bottom-right of a window
 * scroll sideways by the height of a bar.
 *
 * THE THUMB IS TESTED AGAINST THE SAME `at`/`thumb` THE PAINT USED, passed in rather than recomputed
 * — so "on the thumb" means the pixels a reader is looking at and not a second arithmetic that
 * happens to agree today.
 */
function barAt(pointCss, box, axes) {
  const boxes = barBoxes(box);
  const inside = (r) => pointCss.x >= r.x && pointCss.x < r.x + r.w
    && pointCss.y >= r.y && pointCss.y < r.y + r.h;
  if (inside(boxes.corner)) return null;
  for (const axis of ["v", "h"]) {
    if (!inside(boxes[axis])) continue;
    const pos = axis === "v" ? pointCss.y - boxes.v.y : pointCss.x - boxes.h.x;
    const a = axes[axis];
    const onThumb = Boolean(a) && pos >= a.at && pos < a.at + a.thumb;
    return { axis, part: onThumb ? "thumb" : "track", pos };
  }
  return null;
}

export const EDITOR_METRICS = Object.freeze({
  PAD, TEXT_PX, LINE_H, TEXT_DY, FOOT_H, TAB_W, START_W, START_H,
  BAR_W, THUMB_MIN,
  chars, expand, visColOf, cxOfVisCol, visWidthOf, widestVisCol,
  splitDoc, joinDoc, clampCaret, insertText, splitLine, deleteBack, deleteForward,
  SEL_EDGE_W, selectionOf, selectionSpans, cutSelection,
  viewBox, scrollMax, linesThatFit, yOfLine, lineAtY,
  barAxis, offsetFor, barBoxes, barAt,
  /** A CSS length as a surface coordinate — the one multiplication, as in `src/bin/files.mjs`. */
  toSurface: (vCss, scale) => Math.round(vCss * scale),
});

export function run(env) {
  const argv = (env.argv || []).map(String);
  /* THE LONG FLAGS ARE TAKEN OUT BEFORE `getopt` SEES THEM, which is `src/bin/files.mjs`'s pre-pass
   * verbatim: `getopt` reads `--save-to-window-fd` as the single letters of its spelling and
   * refuses `-s` as unknown. `--` still ends the options, so a file whose name begins with a dash
   * is reachable. */
  let toWindowFd = false;
  let frozenSurface = false;
  let appendOnly = false;
  let caretAtEnd = false;
  let noClampScroll = false;
  let thumbAtTop = false;
  const rest = [];
  let endOfOptions = false;
  for (const arg of argv.slice(1)) {
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--save-to-window-fd") { toWindowFd = true; continue; }
      if (arg === "--no-resurface") { frozenSurface = true; continue; }
      if (arg === "--append-only") { appendOnly = true; continue; }
      if (arg === "--caret-at-end") { caretAtEnd = true; continue; }
      if (arg === "--no-clamp-scroll") { noClampScroll = true; continue; }
      if (arg === "--thumb-at-top") { thumbAtTop = true; continue; }
    }
    rest.push(arg);
  }
  const { flags, operands, bad, why: badWhy } = env.std.getopt(rest, "ap");
  if (bad) return env.std.complain(env, NAME, bad, badWhy, env.std.EXIT_USAGE);
  /* ONE FILE, AND A SECOND IS REFUSED RATHER THAN DROPPED. There is one window, one document and
   * one `savePath`: a caller that named two files and was shown the first would have the second
   * silently ignored, and a ctrl-S afterwards would write over the one they were looking at. */
  if (operands.length > 1) {
    return env.std.complain(env, NAME, operands[1], "only one file can be opened at a time",
      env.std.EXIT_USAGE);
  }
  /** `-a` makes the dialog APP-modal rather than window-modal, which blocks EVERY window of the
   *  owner's process rather than just the one it belongs to. The difference is only visible with a
   *  second window, which this program opens under `-a` so there is something to block. */
  const appModal = flags.a === true;
  /* `-p`: open the tool PALETTE. A fixture for the owner-chain proof and not a product feature —
   * see the palette's own block below for what leaving it unconditional cost a reader. */
  const wantPalette = flags.p === true;
  const t0 = performance.now();
  const account = {
    program: NAME, win: 0, fd: 0, second: 0, dialog: 0, palette: 0, saveAs: 0,
    typed: "", keys: 0, closes: 0, refusals: 0, clients: 0, suppressedWhileModal: 0,
    opened: "", openError: "",
    /* THE BINARY REFUSAL'S OWN RECORD, and two counts because they are two facts. `notText` is why
     * the bytes were not loaded — the sentence the reader was shown, so a check asserts what was
     * said and not merely that something was. `destRefusals` counts saves refused at that path:
     * without it, "no save happened" passes for a reader who never pressed ctrl-S. */
    notText: "", destRefusals: 0,
    /* THE SAVE'S OWN RECORD. `saved` is one row per write that was read back and matched;
     * `saveErrors` is one row per refusal, BY ERRNO NAME, because "it did not save" passes for a
     * save that failed for the wrong reason. `toWindowFd` is reported so a check
     * can assert the control was armed rather than infer it from the bytes it did not find. */
    savePath: "", saved: [], saveErrors: [], saveFailures: 0, docBytes: 0,
    toWindowFd, windowFdSaves: 0,
    /* THE SAVE AS DIALOG'S. `menus` counts `win_menu` raises, `typePicks` the rows that came back,
     * `dismissals` the menus closed with nothing picked, and `nameFaults` the names refused before
     * any call was made. */
    menus: 0, refusedMenus: 0, typePicks: 0, dismissals: 0, nameFaults: 0,
    saveAsOpened: 0, saveAsCancels: 0,
    raiseRefused: 0, why: "",
    /* ---- THE SURFACE'S OWN RECORD, which every surfaced program owes -------------------------
     *
     * `clients` COUNTS THE EVENTS AND `resurfaces` THE CALLS, and they are two numbers because a
     * drained batch collapses to ONE re-surface (`std.lastClientEvent`): the pair is the evidence
     * that one happened per batch rather than per event. `frozenSurface` is reported so a check can
     * assert the control was armed. */
    clients: 0, resurfaces: 0, refusedSurfaces: 0, surfaceWhy: "", frozenSurface,
    /* THE CONTROL WORLDS AS THIS PROCESS SEES THEM, so a check asserts the world was ARMED rather
     * than inferring it from the clauses that went red. A world the run asked for and the program
     * did not apply is a green pass over an unmodified system. */
    appendOnly, caretAtEnd, noClampScroll, thumbAtTop,
    draws: 0, refusedDraws: 0, drawWhy: "",
    /* ---- WHAT A READER DID, AS COUNTS ---------------------------------------------------------
     *
     * `inserts`/`deletes`/`splits` ARE SEPARATE FROM `typed`. `typed` is the characters that
     * arrived, which is what tells "the keyboard reached the program"; these are the EDITS that
     * resulted, which is what tells "the document changed in the middle" from "the keys were
     * swallowed". A program reporting only the first would look identical in both worlds. */
    pointers: 0, caretPlacements: 0, caretMoves: 0,
    /* THE BARS' OWN RECORD, and `barGrabs` is separate from `barDrags` because they are two facts:
     * a grab is a PRESS that landed on a thumb and a drag is a MOVE that moved the view. A program
     * reporting only the second would look identical to one whose thumb cannot be grabbed at all
     * and whose track is being pressed instead. `trackPages` is the third gesture a bar has. */
    barGrabs: 0, barDrags: 0, trackPages: 0,
    inserts: 0, deletes: 0, splits: 0, noops: 0,
    /* ---- THE SELECTION, AS FOUR SEPARATE CLAIMS -----------------------------------------------
     *
     * `selSpans` is how many runs the LAST PAINT drew and `selFilled` which of the two marks it
     * drew them as, so a reader of this account can tell a selection that exists from one that is
     * on screen, and a focused window's mark from an unfocused one's. A program reporting only
     * "there is a selection" would look identical to one whose highlight is never painted.
     *
     * `selDrags` counts the MOVE samples a text drag consumed and `selCuts` the edits that removed
     * a marked run — two gestures, two counters, because a selection that cannot be made and one
     * that cannot be typed over are different defects. */
    selSpans: 0, selFilled: false, selDrags: 0, selCuts: 0, focusChanges: 0,
    wheels: 0, coalescedWheels: 0, pageWheels: 0, clampedScrolls: 0,
    /* ---- THE ADVANCE TABLE, AND WHETHER THE CARET RESTS ON A MEASUREMENT ----------------------
     *
     * `advanceDerived` IS THE ONE THING A READER OF THIS ACCOUNT MUST BE ABLE TO SEE. The caret's x
     * is a sum of published advances when `round(TEXT_PX * dpr)` is a priced size, and a LINEAR
     * derivation from a priced one when it is not (see `monoCell`). Both are honest; they are not
     * the same claim, and a check asserting caret positions must know which it got. */
    advanceWhy: "", advanceDerived: false, cellW: 0,
    lines: 0, caret: { ln: 1, col: 1 }, scroll: 0, scrollMax: 0,
    /* BOTH AXES, so a check can read the horizontal half the owner asked for rather than infer it.
     * `widest` is in CELLS and `scrollXMax` in CSS px, because that is what each one IS. */
    scrollXOffset: 0, scrollXMax: 0, widest: 0, bars: null,
  };

  const made = env.win.create({
    // THE FRAME IS THE CLIENT BOX PLUS A GUESS AT THE CHROME, and the guess is all it may be: what
    // the chrome costs is the page's to measure, and the first `WEV_CLIENT` corrects it.
    title: `${NAME} — ${DEFAULT_NAME}`, w: START_W + 20, h: START_H + 40,
    // CLEAR OF THE DESKTOP'S ICON COLUMN: see `WIN_ORIGIN_X` in src/libos/std.mjs.
    x: env.std.WIN_ORIGIN_X, y: env.std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${env.std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;

  /** Surface pixels per CSS pixel. `1` until the first `WEV_CLIENT`, and the display's ratio after
   *  it: `std.resurface` asks for exactly the client box in device px, so the surface and the
   *  display share a unit and ONE factor converts both directions. */
  let S = 1;
  let clientW = START_W;
  let clientH = START_H;
  /** The surface the kernel granted, DEVICE px. Kept beside `S` because the clip rect is checked
   *  against it before it is sent: `win_draw` refuses a WHOLE batch whose `DL_CLIP` starts outside
   *  the surface, and a refused batch is a window that stopped repainting with no error a reader
   *  can see. */
  let surfW = 0;
  let surfH = 0;

  /* THE SURFACE IS ASKED FOR IMMEDIATELY, BEFORE THE FILE IS EVEN READ, AND THAT ORDER IS NOT
   * COSMETIC. `WinHost.#surface` focuses a FIRST surface, and `WinHost.#create` has just focused
   * the text widget it replaces — so the two focus moves happen back to back at spawn time, which
   * is the one keyboard steal a spawning window has always cost. Reading a file first would put a
   * second steal an unbounded time later, in the middle of whatever a reader or a driver was
   * typing into some other window.
   *
   * ASKED FOR IN CSS NUMBERS, AND IT IS THE ONE REQUEST THAT CANNOT BE IN DEVICE PIXELS:
   * `WEV_CLIENT` is a program's only route to the ratio and it has not arrived yet. So the first
   * frame is drawn at `S = 1` and CSS-stretched for as long as it takes one geometry report to
   * cross, and then the client event refits it. */
  const surf = env.win.surface(made.fd, Math.round(clientW), Math.round(clientH));
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${env.std.errnoName(surf)}`, errno: -surf };
  }
  surfW = Math.round(clientW);
  surfH = Math.round(clientH);

  /* ---- THE GLYPH WIDTHS, READ OFF THE PUBLISHED TABLE ---------------------------------------
   *
   * A PROGRAM CANNOT MEASURE A STRING — the renderer has the font — so the caret's x has to be an
   * ARITHMETIC a program can do, and `/dev/advance` is the system's one answer to that: the
   * measured advances, as DATA, indexed in SURFACE px (constraints 302, 303).
   *
   * MONOSPACED, AND THAT IS WHAT MAKES THE SUM EXACT RATHER THAN A BOUND. Measured out of
   * `src/kernel/advance.mjs`: every mono row has exactly ONE distinct advance — one number per
   * size, 6.6226 at 11, 7.2246 at 12, 15.6533 at 26 — while the UI rows carry 67 distinct widths at
   * 12 px. So a mono run's width is `cells × cellW` with no error term at all.
   *
   * A TABLE THAT CANNOT BE READ IS FATAL AND SAYS SO. There is no honest caret without it, and a
   * program that fell back to a guessed width would draw a caret in the wrong place at every size
   * with nothing refused anywhere. `/dev/advance` is a static devfs node at mode 0o444
   * (`src/kernel/devfs.mjs`), so a failure here is a kernel without a `/dev` and not a transient.
   */
  const advText = env.std.readFileText(env, ADVANCE_PATH);
  if (typeof advText === "number") {
    account.advanceWhy = `${ADVANCE_PATH}: ${env.std.errnoName(advText)}`;
    env.win.destroy(made.fd);
    return { exit: 4, ...account, why: account.advanceWhy, errno: -advText };
  }
  const advances = decodeAdvances(advText);
  if (!advances) {
    account.advanceWhy = `${ADVANCE_PATH}: the table did not decode`;
    env.win.destroy(made.fd);
    return { exit: 4, ...account, why: account.advanceWhy };
  }

  /**
   * ONE MONOSPACED CELL AT A SURFACE SIZE, AND THE ONE FALLBACK, LABELLED.
   *
   * `TEXT_SIZES` IS A SHORT LIST ON PURPOSE and a size outside it has NO ROW (constraint 303). At
   * dpr 1, 1.5 and 2 the drawn size is 12, 18 and 24 and all three are priced; at dpr 1.75 — a
   * scale Windows offers — it is 21 and none is.
   *
   * SO THE FALLBACK IS A LINEAR DERIVATION FROM A PRICED SIZE, AND IT IS DERIVED FROM THE TABLE
   * RATHER THAN WRITTEN DOWN. The mono advance divided by its size is 0.602050 to 0.602055 across
   * all eleven priced sizes — a spread of 5e-6, measured out of `src/kernel/advance.mjs` — so the
   * factor is a property of the table and scaling the nearest priced row is accurate to about one
   * part in 100,000. `advanceDerived` says when that happened, because "measured" and "derived from
   * a measurement" are two claims and a check asserting a caret position must know which it has.
   */
  const monoCell = (sizeSurface) => {
    const size = Math.max(1, Math.round(sizeSurface));
    if (TEXT_SIZES.includes(size)) {
      const w = advanceWidth(advances, "M", { size, flags: DLT_MONO });
      if (w !== null) return { w, derived: false, why: `${ADVANCE_PATH} row ${size}` };
    }
    /* THE NEAREST PRICED SIZE, and `reduce` rather than a sort because the set is frozen and
     * ascending — picking the nearest is one pass and sorting a copy of eleven numbers to take an
     * end is the same answer written longer. */
    const near = TEXT_SIZES.reduce((best, s) =>
      (Math.abs(s - size) < Math.abs(best - size) ? s : best), TEXT_SIZES[0]);
    const w = advanceWidth(advances, "M", { size: near, flags: DLT_MONO });
    if (w === null) {
      return { w: 0, derived: true, why: `${ADVANCE_PATH} prices no mono row at all` };
    }
    return {
      w: (w / near) * size,
      derived: true,
      why: `${size} is not in TEXT_SIZES; derived from row ${near} (${(w / near).toFixed(6)}/px)`,
    };
  };

  /** The current cell, SURFACE px, recomputed whenever `S` changes — which is the only thing that
   *  can change the drawn size. */
  let cell = monoCell(EDITOR_METRICS.toSurface(TEXT_PX, S));
  const refitCell = () => {
    cell = monoCell(EDITOR_METRICS.toSurface(TEXT_PX, S));
    account.advanceWhy = cell.why;
    account.advanceDerived = cell.derived;
    account.cellW = cell.w;
  };
  refitCell();
  if (!(cell.w > 0)) {
    env.win.destroy(made.fd);
    return { exit: 4, ...account, why: account.advanceWhy };
  }

  /**
   * THE DOCUMENT. One string per line, and the ONLY thing a save writes.
   *
   * `lines` IS NEVER EMPTY. An empty document is one empty line, so `lines[cy]` is always a string
   * and every function above can index it without a guard — which is the difference between a
   * caret model and a pile of special cases.
   */
  let lines = [""];
  let eol = "\n";
  /** THE CARET: a line and a CHARACTER column. It opens at the TOP, which is the owner's second
   *  report and the one line of code that answers it. */
  let cy = 0;
  let cx = 0;
  /**
   * WHERE A SELECTION STARTED, or null for none. The caret is its other end, so a drag that
   * crosses back over the anchor inverts the range without moving anything (`selectionOf`).
   *
   * CLEARED BY ANY CARET MOVE THAT IS NOT AN EXTENSION, which is the whole of the model: a plain
   * arrow, a plain press and a committed edit all drop it, and Shift plus a move or a press is the
   * one thing that keeps it. State that outlives the gesture would be a selection a reader cannot
   * see the end of.
   */
  let anchor = null;
  /**
   * WHETHER THE KEYBOARD IS IN THIS WINDOW, which decides whether a selection is drawn filled or
   * outlined. TRUE FROM BIRTH: `WinHost.#surface` focuses a first surface, so the window this
   * program opens is focused before the first paint and a field starting false would draw the
   * opening frame's selection — if a reader made one before touching anything — as the idle mark.
   * `WEV_FOCUS` is the one writer, and before this change this program dropped that event.
   */
  let focused = true;
  /** The viewport's offset along each axis, CSS px. `scrollY` is the wheel's and the caret's;
   *  `scrollX` is the CARET'S ALONE (see the header and `ensureVisible`). */
  let scrollY = 0;
  let scrollX = 0;
  /** The one SENTENCE the status strip carries beside the position: what the last save said, or the
   *  reason a file was not loaded. Replaced and never appended to — a status strip that accumulated
   *  would be the transcript this rewrite removed. */
  let report = "";

  const opening = operands[0] || "";
  const home = env.std.sessionDir(env);
  let savePath = opening || `${home.dir}/${DEFAULT_NAME}`;
  account.savePath = savePath;
  /** The one path a save MUST refuse, or "": the operand whose bytes were found not to be text, so
   *  they are not in the document and a write there is a deletion. */
  let binaryPath = "";
  let dirty = false;

  /** The title, and the ONE place the modified mark is spelled. `*` before the path is Notepad's
   *  own mark and every editor's: a reader learns which file they are in and whether it is saved
   *  from the caption, which is why the two help lines this replaced are gone. */
  const retitle = () => env.win.setTitle(made.fd, `${NAME} — ${dirty ? "*" : ""}${savePath}`);

  /** Mark the document modified. The title is re-set only on the TRANSITION, not per keystroke: a
   *  `WIN_SET_TITLE` per character is a syscall per character for a caption nobody is reading
   *  letter by letter. */
  const soil = () => {
    if (dirty) return;
    dirty = true;
    retitle();
  };
  const clean = () => {
    if (!dirty) return;
    dirty = false;
    retitle();
  };

  if (opening) {
    /* BYTES AND NOT TEXT, because the decision is about the bytes. `readFileText` decodes before
     * this program can look, and `TextDecoder` turns every byte it cannot read into U+FFFD — so by
     * the time a string exists, a binary and a text file are the same picture and the mojibake is
     * already made. */
    const raw = env.std.readFileBytes(env, opening);
    account.opened = opening;
    if (typeof raw === "number") {
      /* AN OPERAND WHOSE OPEN FAILED IS STILL THE DESTINATION — a named path that is not there yet
       * is a NEW FILE and `O_CREAT` is what makes it one — and the errno is in the status strip
       * either way. */
      account.openError = env.std.errnoName(raw);
      report = `${opening}: ${account.openError}`;
    } else {
      const fault = notTextFault(raw);
      if (fault) {
        /* NOTHING IS LOADED AND THE REASON IS A SENTENCE. The save refusal is announced HERE,
         * before a reader has typed anything, so it is not discovered at the ctrl-S that would have
         * destroyed the file. */
        account.notText = fault;
        binaryPath = opening;
        report = `${opening}: ${fault} — not loaded, and a save here is refused`;
      } else {
        const doc = splitDoc(env.std.text(raw));
        lines = doc.lines;
        eol = doc.eol;
      }
    }
  }
  account.lines = lines.length;
  /**
   * A program must not describe itself in its own window (see the header). So the keys are a FILE —
   * `std.docPathFor(NAME)`, served read-only from the base — and all this program says about itself
   * is where it is. One line, in the status strip, replaced by the first thing that happens.
   *
   * ONLY WHEN THERE IS NOTHING TO REPORT. An open errno and a not-text refusal are both already in
   * `report`, and they are about the reader's FILE: an address line written over either would
   * replace the one sentence they need with a sentence they do not.
   *
   * AND IT IS A `.txt`, WHICH MEANS IT OPENS HERE. `std.OPENS_FILES` routes `.txt` to this program,
   * so a reader who double-clicks that path in the file manager reads it in an editor with a caret
   * in it — and a save there answers EROFS by name, because `/usr` is `MNT_RO`.
   */
  if (report === "") report = `keys: ${env.std.docPathFor(NAME)}`;
  /* `--caret-at-end`: THE OWNER'S SECOND SENTENCE AS A WORLD. The caret opens on the LAST line, and
   * `ensureVisible` then scrolls the viewport to it — so the world is the opening POSITION and
   * nothing else, which is what the transcript-shaped program had no choice about. Every edit still
   * lands at the caret and every wheel still clamps, so this control names its own clauses. */
  if (caretAtEnd) {
    const at = clampCaret(lines, lines.length - 1, chars(lines[lines.length - 1]).length);
    cy = at.cy;
    cx = at.cx;
  }
  retitle();

  /** A SECOND WINDOW OF THE SAME PROCESS, under `-a` only: an app-modal dialog blocks it and a
   *  window-modal one does not, and that difference is the whole reason there are two axes.
   *
   *  STILL A TEXT WINDOW, because the fact it demonstrates is about MODALITY and not about pixels. */
  let second = null;
  if (appModal) {
    const other = env.win.create({ title: `${NAME} — scratch`, w: 300, h: 140, x: 520, y: 40 });
    if (typeof other !== "number") {
      second = other;
      account.second = other.win;
      env.fs.write(other.fd, env.std.bytes(
        "a second window of the same process.\r\n"
        + "an APP-modal dialog blocks this too; a window-modal one does not.\r\n"));
    }
  }

  /**
   * A PALETTE: owned by the editor, RENDER_ABOVE and NOT modal. It is here because it is the one
   * thing that shows the owner CHAIN apart from modality — it rides up when the editor is raised
   * and it blocks nothing, so a raise that is granted still has to bring it along.
   *
   * IT IS BEHIND `-p` AND MUST NOT BE UNCONDITIONAL. The file association opens `editor <path>`
   * for a `.txt` or `.md`, so unconditionally it would put TWO windows on the desktop for one
   * double-click. A tool palette nothing in this program uses is a demonstration and not a feature,
   * and `www/m9.html` is where a demonstration belongs.
   */
  let palette = null;
  if (wantPalette) {
    const pal = env.win.create({
      title: `${NAME} — tools`, owner: made.win, w: 150, h: 90, x: 520, y: 200,
    });
    if (typeof pal !== "number") {
      const r = env.win.setModal(pal.fd, WMODAL_NONE, WMODE_RENDER_ABOVE);
      if (r < 0) {
        env.win.destroy(pal.fd);
      } else {
        palette = pal;
        account.palette = pal.win;
        env.fs.write(pal.fd, env.std.bytes(
          "tools\r\n\r\nabove the editor,\r\nand blocks nothing.\r\n"));
      }
    }
  }

  let dialog = null;
  /** The open Save As dialog, or null: `{ fd, win, dir, stem, ext, top, typeAt, menu }`. */
  let saveAs = null;

  const box = () => viewBox(clientW, clientH);

  /** Clamp a scroll offset to its own axis and count the clamp. BOTH EDGES THROUGH ONE FUNCTION,
   *  because a threshold with two implementations is a threshold with one of them wrong. */
  const clampScrollY = (v) => {
    const max = scrollMax(lines.length, box().h);
    /* `--no-clamp-scroll`: THE UPPER BOUND ALONE IS DROPPED. The lower one stays, so the world is
     * "a wheel runs the document off the bottom" and not "the scroll is broken" — which is what
     * makes it a control naming one clause instead of a blanket failure. */
    const got = noClampScroll ? Math.max(0, v) : Math.min(Math.max(0, v), max);
    if (got !== v) account.clampedScrolls += 1;
    return got;
  };

  const scrollYBy = (dCss) => {
    const was = scrollY;
    scrollY = clampScrollY(scrollY + dCss);
    return scrollY !== was;
  };

  /**
   * THE DOCUMENT'S WIDTH, CSS px — the horizontal axis's content length.
   *
   * `widestVisCol` IS IN CELLS AND THIS IS THE ONE PLACE IT BECOMES A LENGTH, through the measured
   * cell divided back out of surface px. `widest` is recomputed whenever `lines` changes rather
   * than kept incrementally: a `max` that only grows leaves the bar promising travel a deleted long
   * line took with it.
   */
  let widest = widestVisCol(lines);
  const contentW = () => (widest * cell.w) / S;

  /** THE SAME CLAMP SHAPE ON THE OTHER AXIS, and it is a separate function rather than a parameter
   *  because the two maxima come from different places: `scrollMax` counts LINES and this counts
   *  the widest one. The `--no-clamp-scroll` world drops the upper bound on both, which is what
   *  says the bar's drag and the wheel share a clamp rather than each holding one. */
  const clampScrollX = (v) => {
    const max = Math.max(0, contentW() - box().w);
    const got = noClampScroll ? Math.max(0, v) : Math.min(Math.max(0, v), max);
    if (got !== v) account.clampedScrolls += 1;
    return got;
  };

  const scrollXBy = (dCss) => {
    const was = scrollX;
    scrollX = clampScrollX(scrollX + dCss);
    return scrollX !== was;
  };

  /** BOTH AXES FROM ONE VIEWPORT, and the ONE place either is computed. The paint draws these, the
   *  hit test is handed these, and a drag converts with these — so a thumb cannot be drawn in one
   *  place and grabbed in another. */
  const axesNow = () => {
    const b = box();
    return {
      v: barAxis(b.h, lines.length * LINE_H, b.h, scrollY),
      h: barAxis(b.w, contentW(), b.w, scrollX),
    };
  };

  /** The live thumb drag, or null: `{axis, pos0, offset0}`. `pos0`/`offset0` are what makes the
   *  conversion a DELTA — see `offsetFor` for why a press must move the view by exactly nothing. */
  let barDrag = null;
  /** WHETHER A PRESS IN THE TEXT IS STILL DOWN. The anchor alone cannot say: a selection made
   *  with Shift and the arrows has an anchor and no live gesture, and a move sample arriving
   *  then must not drag it. */
  let textDrag = false;

  /**
   * KEEP THE CARET ON SCREEN, BOTH AXES, AFTER EVERY MOVE AND EVERY EDIT.
   *
   * IT MOVES THE VIEWPORT AND NEVER THE CARET, which is the direction that matters: a function that
   * clamped the caret into the visible rows would silently refuse a Down arrow at the bottom of the
   * window, and the reader's file would be unreachable past its first screen.
   *
   * THE HORIZONTAL HALF IS WHY `scrollX` EXISTS AT ALL. There is no word wrap (see the header), so
   * End on a long line puts the caret past the right edge; without this, the one mark that says
   * where the keyboard is pointing would be off screen with nothing to say so.
   */
  const ensureVisible = () => {
    const b = box();
    const top = cy * LINE_H;
    if (top < scrollY) scrollY = top;
    else if (top + LINE_H > scrollY + b.h) scrollY = top + LINE_H - b.h;
    scrollY = clampScrollY(scrollY);
    /* THE CARET'S x IN CSS px: a VISUAL column times the cell, divided back out of surface px. The
     * cell is the table's own number and the division is `cssPointAt`'s, so the two directions use
     * one factor. */
    const xCss = (visColOf(lines[cy], cx) * cell.w) / S;
    /* THE MARGIN IS THE BLOCK'S OWN WIDTH and not a constant. The caret is one CELL wide, measured
     * (`monoCell`), so a hairline margin here would scroll a block to the right edge with all but
     * one pixel of it off screen. */
    const room = Math.max(0, b.w - cell.w / S);
    if (xCss < scrollX) scrollX = xCss;
    else if (xCss > scrollX + room) scrollX = xCss - room;
    /* THROUGH THE AXIS'S OWN CLAMP AND NOT `Math.max(0, …)`, which is what this line was. A caret at
     * the end of the widest line sits exactly at the content's right edge, so the bound is the same
     * one the bar's drag and a horizontal wheel use — and a second lower bound here is the second
     * copy of a clamp this file refuses to have. */
    scrollX = clampScrollX(scrollX);
  };

  /**
   * WHAT CHANGED BECAUSE THE DOCUMENT DID: the width, and then both offsets.
   *
   * CALLED AFTER EVERY EDIT AND NOWHERE ELSE. An edit can only change the content's extent, and
   * both bars are derived from it — so a program that recomputed the thumb and not the clamp would
   * draw a thumb shorter than its track with the view already past the end of the file.
   */
  const reflow = () => {
    widest = widestVisCol(lines);
    scrollY = clampScrollY(scrollY);
    scrollX = clampScrollX(scrollX);
  };

  const px = (v) => EDITOR_METRICS.toSurface(v, S);

  /** A filled rect, converted by its EDGES so neighbouring boxes land on the same device pixel.
   *  `src/bin/files.mjs` carries the measurement behind that choice: `px(x) + px(w)` and
   *  `px(x + w)` disagree at dpr 1.75 for some widths. */
  const fill = (ops, x, y, w, h, rgba) => ops.push({
    op: DL_FILL_RECT, a0: px(x), a1: px(y), a2: px(x + w) - px(x), a3: px(y + h) - px(y), a4: rgba,
  });

  /** A monospaced run. `size` IS SURFACE PX (`src/wm/surface.mjs` sets the font from it), and
   *  `DLT_MONO` is not optional here: the caret's arithmetic is the mono cell's, so a proportional
   *  run would put the glyphs somewhere the caret does not agree with. */
  const text = (ops, s, { x, y, rgba, maxWidth = 0 }) => ops.push(...encodeTextRun(s, {
    x: px(x), y: px(y), size: px(TEXT_PX), rgba,
    flags: DLT_MONO | DLT_ELLIPSIS, maxWidth: maxWidth ? px(maxWidth) : 0,
  }));

  /**
   * THE VIEWPORT AS A `DL_CLIP` OP, or `null` when the window has no room for one.
   *
   * `win_draw` REFUSES THE WHOLE BATCH for a clip whose width or height is not positive or whose
   * origin is outside the surface, and a refused batch is a window that stopped repainting with no
   * error a reader can see — so a viewport that small is not named at all and no line is drawn
   * instead. A window dragged to its minimum height is exactly that case.
   */
  const clipOp = () => {
    const b = box();
    const x = px(b.x);
    const y = px(b.y);
    const w = px(b.x + b.w) - x;
    const h = px(b.y + b.h) - y;
    if (w <= 0 || h <= 0 || x >= surfW || y >= surfH) return null;
    return { op: DL_CLIP, a0: x, a1: y, a2: w, a3: h };
  };

  /** The status strip's text. `Ln`/`Col` are ONE-BASED because that is what every editor's status
   *  bar and every compiler's error message counts in, and a reader comparing the two must not have
   *  to add one. */
  const statusText = () => {
    const pos = `Ln ${cy + 1}, Col ${cx + 1}`;
    return report ? `${pos}   ${report}` : pos;
  };

  const paint = () => {
    const ops = [];
    ops.push({ op: DL_CLEAR, a0: PAPER });
    /* WHAT THE SELECTION DREW, ZEROED HERE AND NOT IN THE CLIPPED BRANCH. A window too small for a
     * viewport draws no document at all, and an account left at the previous frame's figures would
     * report a mark nobody can see as still on screen. */
    account.selSpans = 0;
    account.selFilled = false;

    /* THE STATUS STRIP FIRST, BEFORE THE CLIP. See `FOOT_H`: a canvas clip only intersects, so
     * anything drawn after the clip and outside it is cut away entirely. */
    const b = box();
    if (clientH > FOOT_H) {
      fill(ops, 0, clientH - FOOT_H, clientW, FOOT_H, FOOT_FILL);
      fill(ops, 0, clientH - FOOT_H, clientW, 1, RULE);
      text(ops, statusText(), {
        x: PAD, y: clientH - FOOT_H + 3, rgba: INK_DIM,
        maxWidth: Math.max(1, clientW - PAD * 2),
      });
    }

    /**
     * THE TWO BARS, ALSO BEFORE THE CLIP AND FOR THE STATUS STRIP'S REASON: they sit OUTSIDE the
     * viewport, so a bar drawn after the clip would be cut away entirely and a reader would have
     * no bars and no error.
     */
    const axes = axesNow();
    const bars = barBoxes(b);
    if (b.w > 0 && b.h > 0) {
      for (const which of ["v", "h"]) {
        const r = bars[which];
        const a = axes[which];
        fill(ops, r.x, r.y, r.w, r.h, BAR_TRACK);
        /* `--thumb-at-top`: the thumb is drawn at the track's start whatever the offset is, so the
         * bars are there and tell a reader nothing about where they are — a control that looks live
         * and is not, the defect this project draws minimize and maximize DISABLED to avoid. The
         * DRAG still works under it, which is what scopes the control to the POSITION clauses. */
        const at = thumbAtTop ? 0 : a.at;
        if (which === "v") {
          fill(ops, r.x + 2, r.y + at, r.w - 4, a.thumb, BAR_THUMB);
          fill(ops, r.x + 2, r.y + at, r.w - 4, 1, BAR_THUMB_EDGE);
        } else {
          fill(ops, r.x + at, r.y + 2, a.thumb, r.h - 4, BAR_THUMB);
          fill(ops, r.x + at, r.y + 2, 1, r.h - 4, BAR_THUMB_EDGE);
        }
      }
      // THE CORNER BELONGS TO NEITHER BAR (`barAt` answers null for it), so it is plate and not a
      // third hit target.
      fill(ops, bars.corner.x, bars.corner.y, bars.corner.w, bars.corner.h, BAR_TRACK);
    }

    const clip = clipOp();
    /* FROM HERE DOWN THE DOCUMENT IS CLIPPED. No reset follows it: `Surface.replay` resets the clip
     * at the top of every batch (`src/abi.mjs`'s `DL_CLIP` docstring), so a clip is batch-scoped
     * and a trailing `DLC_RESET` would be a second definition of that rule. */
    if (clip) {
      ops.push(clip);
      const first = Math.max(0, Math.floor(scrollY / LINE_H));
      const last = Math.min(lines.length - 1, first + linesThatFit(b.h));
      /**
       * THE SELECTION, UNDER THE TEXT AND INSIDE THE CLIP.
       *
       * BEFORE THE RUNS, so a filled block sits BEHIND its glyphs: an op is painted in order
       * (`Surface.replay`), and a fill drawn after the text would cover the text it marks.
       *
       * ONE OP PER VISIBLE LINE AND NOT PER LINE SELECTED, and the viewport's bounds are handed
       * DOWN rather than filtered afterwards — `selectionSpans` costs an `Array.from` per line it
       * is asked for, so a selection over a 50,000-line file would pay 50,000 of them on every
       * frame of a drag to draw the forty that fit. `DL_MAX_OPS` is 2,043, which is the other
       * reason the span list must not be the selection's length. The text loop's own budget test
       * runs after these and therefore accounts for them.
       *
       * FILLED OR OUTLINED, never both: `DL_FILL_RECT` while the keyboard is here and
       * `DL_STROKE_RECT` while it is not, which is the one difference between the two states.
       */
      const sel = selectionOf(anchor, cy, cx);
      let spans = 0;
      for (const span of selectionSpans(sel, lines, first, last)) {
        const row = lines[span.line];
        const x0 = b.x - scrollX + (visColOf(row, span.from) * cell.w) / S;
        const x1 = b.x - scrollX + (visColOf(row, span.to) * cell.w) / S;
        /* THE NEWLINE'S OWN MARK IS HALF A CELL, so a selection that runs on to the next line says
         * so and an empty line inside one is visible at all. Half rather than a whole cell because
         * there is no character there: a full cell would claim a glyph the line does not have. */
        const tail = span.tail ? cell.w / (2 * S) : 0;
        const w = (x1 - x0) + tail;
        if (w <= 0) continue;
        const y = yOfLine(span.line, scrollY, b);
        if (focused) fill(ops, x0, y, w, LINE_H, MARK_INK);
        else {
          ops.push({
            op: DL_STROKE_RECT,
            a0: px(x0), a1: px(y), a2: px(x0 + w) - px(x0), a3: px(y + LINE_H) - px(y),
            a4: MARK_INK, a5: SEL_EDGE_W,
          });
        }
        spans += 1;
      }
      account.selSpans = spans;
      account.selFilled = spans > 0 && focused;
      /**
       * THE CARET, A CELL-WIDE BLOCK, AND IT IS DRAWN BEFORE THE TEXT.
       *
       * A HAIRLINE WENT AFTER THE RUNS and a block must go before them, which is the opposite rule
       * for the opposite reason: a one-pixel line inside a glyph has to be on top to be seen at
       * all, while an opaque box on top HIDES the character it is sitting on. The glyph paints over
       * the block, so a caret in the middle of a word reads as that letter on a black ground.
       *
       * FILLED WHERE THE KEYBOARD IS AND AN OUTLINE WHERE IT IS NOT, which is this change's whole
       * subject and is the same pair the selection above is drawn with.
       *
       * ITS WIDTH IS THE MEASURED CELL and never a constant: `cell.w` is in SURFACE px (see
       * `monoCell`), so the division by `S` is what puts it in the CSS px every other length in
       * this function is in. `ensureVisible` keeps the same width as its right-edge margin.
       */
      const caretX = b.x - scrollX + (visColOf(lines[cy], cx) * cell.w) / S;
      const caretY = yOfLine(cy, scrollY, b);
      const caretW = cell.w / S;
      if (focused) fill(ops, caretX, caretY, caretW, LINE_H, MARK_INK);
      else {
        ops.push({
          op: DL_STROKE_RECT,
          a0: px(caretX), a1: px(caretY),
          a2: px(caretX + caretW) - px(caretX), a3: px(caretY + LINE_H) - px(caretY),
          a4: MARK_INK, a5: SEL_EDGE_W,
        });
      }
      for (let i = first; i <= last; i += 1) {
        /* ONE RUN PER LINE, BUILT APART AND MEASURED, WHICH IS WHAT `DL_MAX_OPS` COSTS. A batch
         * over the cap is refused WHOLE, so the last line that fits is drawn and the rest are
         * counted rather than silently dropped — the same bargain `src/bin/files.mjs` makes for a
         * row. An empty line costs one header op and no data ops. */
        const drawn = expand(lines[i]);
        if (drawn === "") continue;
        const run = [];
        text(run, drawn, { x: b.x - scrollX, y: yOfLine(i, scrollY, b) + TEXT_DY, rgba: INK });
        /* THE `+ 1` RESERVED THE CARET'S OP, which is now pushed BEFORE this loop and so is
         * already counted in `ops.length`. It is kept as slack rather than removed: the margin is
         * one op against a 2,043-op batch that is refused WHOLE if it overflows, and the cost of
         * being wrong here is a window that silently stops repainting. */
        if (ops.length + run.length + 1 > DL_MAX_OPS) break;
        ops.push(...run);
      }
    }

    const rc = env.win.draw(made.fd, ops);
    if (rc < 0) {
      account.refusedDraws += 1;
      account.drawWhy = `win_draw: ${env.std.errnoName(rc)}`;
      return false;
    }
    account.draws += 1;
    account.scroll = scrollY;
    account.scrollMax = scrollMax(lines.length, box().h);
    account.lines = lines.length;
    account.caret = { ln: cy + 1, col: cx + 1 };
    /* THE BARS AS THE PAINT LEFT THEM, so an account read after the program exits says where the
     * thumbs were on the last frame a reader saw — and `axes` is the object that was DRAWN with,
     * not a recomputation. */
    account.scrollXOffset = scrollX;
    account.scrollXMax = Math.max(0, contentW() - b.w);
    account.widest = widest;
    account.bars = {
      v: { ...axes.v }, h: { ...axes.h }, w: BAR_W, thumbMin: THUMB_MIN,
    };
    return true;
  };

  /**
   * WHERE A CLICK PUT THE CARET. `lineAtY` is `yOfLine`'s declared inverse and `cxOfVisCol` is
   * `visColOf`'s, so the two halves of this function are the two halves of `paint` run the other
   * way — which is what `CLAUDE.md` means by a drawing and its hit test reading ONE geometry.
   *
   * CLAMPED TO THE DOCUMENT AND NOT REFUSED. A press is a reader saying "put it there", and the
   * nearest place in the document is always an answer; `src/bin/files.mjs`'s `itemAtPoint` refuses
   * the gutter because a press on paper must select NOTHING, and an editor has no such state.
   */
  const caretAt = (xCss, yCss) => {
    const b = box();
    const line = Math.min(Math.max(0, lineAtY(yCss, scrollY, b)), lines.length - 1);
    const col = Math.round(((xCss + scrollX) - b.x) * S / cell.w);
    return { cy: line, cx: cxOfVisCol(lines[line], Math.max(0, col)) };
  };

  /** Two byte arrays, compared. The read-back's whole point is that it is a comparison and not a
   *  length check: a torn write that kept the length is the case a length test passes. */
  const sameBytes = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
    return true;
  };

  /**
   * THE DOCUMENT'S BYTES ONTO A PATH, or a NEGATIVE ERRNO. No message, no accounting: this is the
   * I/O, and the decision about what to tell the reader is `commitSave`'s.
   *
   * `fsync` IS A SEPARATE CALL (constraint 23). A write is buffered — `flush()` is 260 us against a
   * 5 us write — so a save that did not ask for durability is a save a reload can lose, which is
   * the same dishonest success in a slower form.
   *
   * A SHORT WRITE WITH NO PROGRESS IS -EIO. `std`'s `write` already loops to `MAX_INLINE` chunks and
   * returns early only when the sink stopped taking bytes, so a count short of the document is a
   * file holding a PREFIX of it and must not be reported as a save.
   */
  const writeWhole = (path, data) => {
    const fd = env.fs.open(path, O_WRONLY | O_CREAT | O_TRUNC, SAVE_MODE);
    if (fd < 0) return fd;
    let rc = env.fs.write(fd, data);
    if (rc >= 0 && rc !== data.length) rc = -EIO;
    if (rc >= 0) {
      const flushed = env.fs.fsync(fd);
      if (flushed < 0) rc = flushed;
    }
    env.fs.close(fd);
    return rc < 0 ? rc : data.length;
  };

  /**
   * THE ONE PLACE A SAVE HAPPENS. Returns the byte count that is now in the file, or a negative
   * errno. Every caller — ctrl-S, the close dialog's `y`, the Save As dialog's Enter — comes
   * through here, so there is one definition of what "saved" means.
   *
   * IT READS THE FILE BACK THROUGH A FRESH `open`, and that is the clause this exists for. A
   * `write` that returned the right count says the ABI accepted the bytes; only an independent read
   * says they are in the file, and that difference is the whole of what makes a reported save
   * honest. The comparison is of BYTES, not of a length (`sameBytes`).
   *
   * `--save-to-window-fd` IS THE WORLD WHERE IT DOES NOT. It reports the count it WOULD have
   * written and touches the filesystem not at all, so every message, every count and every frame
   * reads identically and only a reader's own `open` can tell the two apart.
   */
  const commitSave = (path) => {
    const data = env.std.bytes(joinDoc(lines, eol));
    if (toWindowFd) {
      account.windowFdSaves += 1;
      return data.length;
    }
    const wrote = writeWhole(path, data);
    if (wrote < 0) return wrote;
    const back = env.std.readFileBytes(env, path);
    if (typeof back === "number") return back;
    if (!sameBytes(back, data)) return -EIO;
    return wrote;
  };

  /** A refusal, BY PATH AND BY ERRNO NAME, recorded and said on stderr — and NOT as a success. The
   *  errno's NAME and not its number, because that is what a reader and a check both read. */
  const noteSaveError = (path, r) => {
    const named = env.std.errnoName(r);
    account.saveErrors.push({ path, errno: named });
    account.saveFailures += 1;
    env.std.warn(env, `${NAME}: ${path}: ${named}\n`);
    return named;
  };

  /**
   * WHY THIS PATH MUST NOT BE WRITTEN, as a sentence, or "".
   *
   * THE ONE CASE IS THE FILE THAT WAS NOT LOADED. Its bytes never reached the document, so
   * `commitSave` would truncate it and then report the document's length as a save — the read-back
   * passes, because the empty document really is what is in the file now. No check downstream of
   * the write can tell that apart from a correct save, which is why the refusal is here.
   *
   * A SENTENCE AND NOT AN ERRNO, which is `nameFault`'s rule: the filesystem would allow this
   * write, so there is no errno to name, and borrowing `EPERM` for a decision this program made
   * would point a reader at a permission they do not lack.
   */
  const destFault = (path) => (binaryPath && path === binaryPath
    ? "it was not loaded, so saving would replace its bytes with an empty document"
    : "");

  /** Save to the current destination. True only when the bytes are in the file. */
  const saveNow = () => {
    const blocked = destFault(savePath);
    if (blocked) {
      account.destRefusals += 1;
      env.std.warn(env, `${NAME}: ${savePath}: ${blocked}\n`);
      report = `${savePath}: ${blocked} — NOT saved`;
      return false;
    }
    const r = commitSave(savePath);
    if (r < 0) {
      report = `${savePath}: ${noteSaveError(savePath, r)} — NOT saved`;
      return false;
    }
    clean();
    account.saved.push({ path: savePath, bytes: r });
    report = `[saved ${r} byte(s) to ${savePath}]`;
    env.std.say(env, `${NAME}: saved ${r} byte(s) to ${savePath}\n`);
    return true;
  };

  /* THE SAVE AS DIALOG'S LABELS, and both are load-bearing rather than cosmetic. `SA_TYPE` is how
   * the type line is FOUND again when the menu is raised — the popup's point is derived from the
   * text that was written, so the two cannot drift — and its length is the column the type's value
   * starts at. `SA_NAME` ends the block, so a typed byte lands on the name field and `\b` erases
   * from it. */
  const SA_TYPE = "  type   ";
  const SA_NAME = "  name   ";
  const SA_W = 420;
  const SA_H = 210;
  const SA_X = 210;
  const SA_Y = 250;

  /**
   * THE TYPES A SAVE MAY TAKE, derived from `std.OPENS_FILES` and not listed here.
   *
   * The association is one table in userland (`src/libos/std.mjs`), and the rule this applies to it
   * is the only honest one available: offer the extensions that route BACK to this program, so a
   * document saved from the type menu is one a double-click re-opens here. A list written in this
   * file would be how `.md` comes to be offered by the editor and opened by something else.
   */
  const TYPES = Object.keys(env.std.OPENS_FILES)
    .filter((ext) => env.std.OPENS_FILES[ext].prog === NAME)
    .map((ext) => `.${ext}`);

  /** A string with its last CHARACTER removed, not its last code unit: `slice(0, -1)` on a
   *  surrogate pair leaves half of one, and half a character is bytes no decoder reads back. */
  const dropLast = (s) => {
    const cs = chars(s);
    cs.pop();
    return cs.join("");
  };

  /**
   * WRITE A BLOCK TO THE SAVE AS DIALOG, AND LOCATE ITS TYPE LINE IN CELLS.
   *
   * `win_menu` takes the WINDOW's own unit, which for a window with no surface is CELLS (constraint
   * 248) — so the popup's point has to be a row and a column of this window's text. It is DERIVED
   * from the block that was written rather than declared beside it: `SA_TYPE` is found in the
   * lines, its index is the row and its length is the column, so moving a line of the dialog cannot
   * move the menu off the value it changes.
   */
  const writeSaveAs = (block) => {
    const idx = block.findIndex((line) => line.startsWith(SA_TYPE));
    if (idx >= 0) saveAs.typeAt = { col: SA_TYPE.length, row: saveAs.top + idx };
    saveAs.top += block.length - 1;
    env.fs.write(saveAs.fd, env.std.bytes(block.join("\r\n")));
  };

  /** The type line, and the ONE place the accelerator it advertises is written. `writeSaveAs` finds
   *  this line again by its label to place the popup, so the two readers are one string. */
  const saveAsTypeLine = () => `${SA_TYPE}${saveAs.ext}    ctrl-T for the list`;

  const saveAsHead = () => [
    "",
    "  Save As",
    "",
    `  folder ${saveAs.dir}`,
    saveAsTypeLine(),
    "",
    "  Enter saves. Esc cancels. Backspace deletes.",
    "",
    `${SA_NAME}${saveAs.stem}`,
  ];

  /** The name field alone, re-written under whatever was said above it. */
  const saveAsField = () => ["", `${SA_NAME}${saveAs.stem}`];

  /**
   * THE SAVE AS DIALOG: owned by the editor and BLOCKING, which is the two modality axes used rather than
   * demonstrated — a name being typed must not race the document it is about to become.
   */
  const openSaveAs = () => {
    // THE CLOSE DIALOG HOLDS THE KEYBOARD WHILE IT IS UP (the kernel suppresses input to a blocked
    // window), so this cannot be reached from there — and a second Save As over the first would be
    // two name fields with one document.
    if (saveAs || dialog) return 0;
    const cut = savePath.lastIndexOf("/");
    const dir = cut > 0 ? savePath.slice(0, cut) : "/";
    const base = savePath.slice(cut + 1);
    const ext = env.std.extOf(base);
    const d = env.win.create({
      title: `${NAME} — Save As`, owner: made.win, w: SA_W, h: SA_H, x: SA_X, y: SA_Y,
    });
    if (typeof d === "number") return d;
    const r = env.win.setModal(d.fd, appModal ? WMODAL_APP : WMODAL_WINDOW, WMODE_BLOCKING);
    if (r < 0) {
      env.win.destroy(d.fd);
      return r;
    }
    saveAs = {
      fd: d.fd,
      win: d.win,
      dir,
      /* THE STEM AND THE TYPE ARE SPLIT BY `std.extOf`, the one definition of that split: a name
       * with no extension keeps its whole self as the stem and takes the first offered type, so the
       * field never shows a dot a reader did not type. */
      stem: ext ? base.slice(0, base.length - ext.length - 1) : base,
      ext: ext ? `.${ext}` : (TYPES[0] || ""),
      top: 0,
      typeAt: null,
      menu: null,
    };
    account.saveAs = d.win;
    account.saveAsOpened += 1;
    writeSaveAs(saveAsHead());
    return 0;
  };

  const closeSaveAs = () => {
    if (!saveAs) return;
    env.win.destroy(saveAs.fd);
    saveAs = null;
  };

  /** What is wrong with a name, or "". A NAME AND NOT A PATH: a slash would silently move the save
   *  to another directory, which is the folder line above the field saying something untrue.
   *  `NAME_MAX` is a BYTE count (`src/abi.mjs`), so the test encodes. */
  const nameFault = (name) => {
    if (name.length === 0) return "a name cannot be empty";
    if (name.includes("/")) return "a name cannot contain /";
    const n = env.std.bytes(name).length;
    if (n > NAME_MAX) return `a name is at most ${NAME_MAX} bytes, and that is ${n}`;
    return "";
  };

  /** THE TYPE MENU, RAISED AND NOT DRAWN. The rows are the ABI's three fields and the icon comes
   *  from `std.iconForPath` — userland's one table of which picture a file gets — so the popup
   *  shows a `.txt` the same way the desktop and the file list do. Every row carries
   *  `WITEM_CONTEXT`, which is the publisher's statement about where its rows belong. */
  const raiseTypeMenu = () => {
    if (!saveAs || !saveAs.typeAt) return;
    const rows = TYPES.map((ext) => ({
      icon: env.std.iconForPath(`${saveAs.stem}${ext}`),
      flags: WITEM_CONTEXT,
      label: ext,
    }));
    const rc = env.win.menu(saveAs.fd, saveAs.typeAt.col, saveAs.typeAt.row, rows);
    if (rc < 0) {
      account.refusedMenus += 1;
      writeSaveAs(["", `  win_menu: ${env.std.errnoName(rc)}`, ...saveAsField()]);
      return;
    }
    saveAs.menu = TYPES.slice();
    account.menus += 1;
  };

  /** Enter in the Save As dialog. The dialog stays up when the save refused: a reader whose name
   *  was rejected needs the field they were typing in, not a vanished window and an errno. */
  const commitSaveAs = () => {
    const name = `${saveAs.stem}${saveAs.ext}`;
    const fault = nameFault(name);
    if (fault) {
      account.nameFaults += 1;
      writeSaveAs(["", `  ${fault}`, ...saveAsField()]);
      return false;
    }
    const path = `${saveAs.dir}/${name}`;
    /* AND THE SAME REFUSAL REACHES SAVE AS, because the reader can type the name back. The dialog
     * stays up with the reason in it, which is `nameFault`'s shape above. */
    const blocked = destFault(path);
    if (blocked) {
      account.destRefusals += 1;
      writeSaveAs(["", `  ${path}: ${blocked}`, ...saveAsField()]);
      return false;
    }
    const r = commitSave(path);
    if (r < 0) {
      writeSaveAs(["", `  ${path}: ${noteSaveError(path, r)} — NOT saved`, ...saveAsField()]);
      return false;
    }
    savePath = path;
    account.savePath = path;
    account.saved.push({ path, bytes: r });
    closeSaveAs();
    clean();
    retitle();
    report = `[saved ${r} byte(s) to ${path}]`;
    env.std.say(env, `${NAME}: saved ${r} byte(s) to ${path}\n`);
    return true;
  };

  /** What the close dialog asks, with the DESTINATION in it. A function and not a constant because
   *  `y` writes to that path: a question that said "save and close" without saying where is an
   *  instruction a reader cannot check before they follow it. */
  const askText = (dest) => [
    "",
    "  Save changes before closing?",
    "",
    `    y   save and close   ->  ${dest}`,
    "    n   close without saving",
    "    Esc keep editing",
    "",
  ].join("\r\n");

  /** Open the dialog, owned by the editor, BLOCKING at the chosen scope. The two calls are
   *  separate on purpose: `win_create` names the owner and `win_set` sets the modality, so a
   *  window is never modal for an instant before its owner is known. */
  const ask = () => {
    const d = env.win.create({
      title: "Save changes?", owner: made.win, w: 420, h: 170, x: 150, y: 120,
    });
    if (typeof d === "number") return d;
    const scope = appModal ? WMODAL_APP : WMODAL_WINDOW;
    const r = env.win.setModal(d.fd, scope, WMODE_BLOCKING);
    if (r < 0) {
      env.win.destroy(d.fd);
      return r;
    }
    env.fs.write(d.fd, env.std.bytes(askText(savePath)));
    dialog = d;
    account.dialog = d.win;
    return 0;
  };

  const windows = () => {
    const set = [{ fd: made.fd, events: POLLIN }];
    if (second) set.push({ fd: second.fd, events: POLLIN });
    if (palette) set.push({ fd: palette.fd, events: POLLIN });
    if (dialog) set.push({ fd: dialog.fd, events: POLLIN });
    if (saveAs) set.push({ fd: saveAs.fd, events: POLLIN });
    return set;
  };

  /** A caret move. Returns whether anything moved, so a repaint is owed for a move and not for a
   *  key that did nothing — and `noops` counts the second, because a swallowed key and a key that
   *  was never delivered are the same silence otherwise. */
  const moveCaret = (ny, nx) => {
    const got = clampCaret(lines, ny, nx);
    if (got.cy === cy && got.cx === cx) { account.noops += 1; return false; }
    cy = got.cy;
    cx = got.cx;
    account.caretMoves += 1;
    ensureVisible();
    return true;
  };

  /**
   * THE SELECTED TEXT, CUT, or `null` when there is none to cut.
   *
   * THE ONE PLACE AN EDIT MEETS A SELECTION, and the only one that drops the anchor: Delete,
   * Backspace, Enter and a typed character all begin with this call, so "typing replaces the
   * selection" is one expression and not four. The caller then does its own work at the caret this
   * leaves, which is why Backspace over a selection deletes the selection AND NOT a character
   * before it — the cut has already happened and there is nothing further the key means.
   *
   * IT DOES NOT COMMIT. `lines`, `cy` and `cx` are the caller's to assign, as every other edit
   * helper in this file leaves them, so a refused edit cannot half-apply.
   */
  const takeSelection = () => {
    const sel = selectionOf(anchor, cy, cx);
    /* THE ANCHOR GOES WHETHER OR NOT THERE WAS ANYTHING TO CUT, and the order is the whole of this
     * fix. An EMPTY range leaves an anchor sitting on the caret — a Shift press that moved nothing
     * puts one there, and so does a mouse press before its release — and clearing it only on the
     * cutting path left it behind for the edit to walk away from. Measured: `"a\nb"` with the caret
     * at the start of line 2, Shift+Home (which moves nothing), Backspace (which joins the lines
     * and moves the caret to line 1) — and the anchor, still naming line 2, is now a range over a
     * line the document no longer has. The next Backspace cut it: `chars(undefined)` is
     * `Array.from("undefined")`, so the document became `aundefined` and ctrl-S saved it. An edit
     * ends a selection; there is no edit after which keeping one is right. */
    anchor = null;
    if (!sel) return null;
    return cutSelection({ lines, cy, cx }, sel);
  };

  /** THE KEYSYM HALF: the arrows, Home, End, the pages and Delete. Returns whether a repaint is
   *  owed, or `null` when this program binds no such keysym — so an unbound key falls through to
   *  nothing rather than to a repaint. */
  const moveKeysym = (sym) => {
    const b = box();
    const page = linesThatFit(b.h);
    const len = () => chars(lines[cy]).length;
    switch (sym) {
      case WKEY_LEFT:
        /* LEFT AT COLUMN 0 GOES TO THE END OF THE LINE ABOVE, which is what a caret walking
         * BACKWARDS through the text means — a left arrow that stopped at a margin would make the
         * document's first column a wall the keyboard cannot cross. */
        if (cx > 0) return moveCaret(cy, cx - 1);
        if (cy > 0) return moveCaret(cy - 1, chars(lines[cy - 1]).length);
        account.noops += 1;
        return false;
      case WKEY_RIGHT:
        if (cx < len()) return moveCaret(cy, cx + 1);
        if (cy < lines.length - 1) return moveCaret(cy + 1, 0);
        account.noops += 1;
        return false;
      /* UP AND DOWN KEEP THE COLUMN AND LET `clampCaret` SHORTEN IT, and the column is NOT
       * remembered across a short line. Notepad remembers a "goal column"; this does not, which is
       * a stated omission rather than a bug — remembering it is state that outlives the gesture
       * and the brief's barebones list does not have it. */
      case WKEY_UP: return moveCaret(cy - 1, cx);
      case WKEY_DOWN: return moveCaret(cy + 1, cx);
      case WKEY_HOME: return moveCaret(cy, 0);
      case WKEY_END: return moveCaret(cy, len());
      case WKEY_PAGE_UP: return moveCaret(cy - page, cx);
      case WKEY_PAGE_DOWN: return moveCaret(cy + page, cx);
      case WKEY_DELETE: {
        /* COUNTED AS A CUT WHEN IT WAS ONE, beside the three byte keys that do the same. `selCuts`
         * is what tells "Delete removed a marked run" from "Delete removed one character", and the
         * two are the same reading of `deletes` without it. */
        const cut = takeSelection();
        if (cut) account.selCuts += 1;
        const next = cut || deleteForward({ lines, cy, cx });
        if (!next.changed) { account.noops += 1; return false; }
        lines = next.lines; cy = next.cy; cx = next.cx;
        account.deletes += 1;
        soil();
        reflow();
        ensureVisible();
        return true;
      }
      default: return null;
    }
  };

  /**
   * THE KEYSYM HALF'S OUTER RULE: whether this key extends a selection, drops one, or leaves it
   * alone. Decided once, around the switch, because every key it covers either moves the caret or
   * edits and the rule is the same for all of the movers.
   *
   * A REPAINT IS OWED FOR A SELECTION THAT WENT AWAY EVEN THOUGH NOTHING MOVED. Right at the end of
   * the document moves no caret and `moveKeysym` rightly answers false — but it has just dropped a
   * mark a reader can see, and reporting no repaint would leave that mark on screen with no state
   * behind it.
   *
   * ONLY THE MOVERS TOUCH THE ANCHOR. An unbound keysym (a function key) must not clear a
   * selection, and `WKEY_DELETE` is excluded because deleting a selection is the selection's own
   * end: its case cuts first, and clearing the anchor here would leave nothing to cut.
   *
   * `mods` RIDES THE RECORD AND IS NOT A KEY. The ABI carries no modifier releases (393), so Shift
   * read off the event it modified is the only exact answer available.
   */
  const onKeysym = (sym, mods) => {
    const had = anchor;
    if (SELECT_MOVERS.has(sym)) {
      if (mods & WMOD_SHIFT) { if (!anchor) anchor = { cy, cx }; } else anchor = null;
    }
    const moved = moveKeysym(sym);
    if (moved === null) return null;
    return moved || had !== anchor;
  };

  /** THE BYTE HALF: Enter, Tab, Backspace, the Ctrl chords, and a printable. Returns whether a
   *  repaint is owed. */
  const onBytes = (bytes, mods) => {
    const b = bytes[0];
    if (b === KEY_CTRL_S) {
      /* CTRL-SHIFT-S IS SAVE AS, and the SHIFT is read off the record because it is not in the
       * byte: `bytesForKey` uppercases the letter before the C0 subtraction, so ctrl-S and
       * ctrl-shift-S are both byte 19 and `mods` is the only thing that tells them apart. */
      if (mods & WMOD_SHIFT) {
        const opened = openSaveAs();
        if (opened < 0) {
          account.refusals += 1;
          report = `Save As: ${env.std.errnoName(opened)}`;
        }
      } else {
        saveNow();
      }
      return true;
    }
    if (b === KEY_ESCAPE) {
      /* ESCAPE CLEARS THE REPORT AND THE SELECTION. It is the one key a reader presses to make a
       * message go away and the one they press to mean "never mind"; there is still no find bar and
       * no mode here for it to leave. BOTH, and not the first only: a reader with a message up and a
       * run marked presses it once and expects both gone. */
      const had = anchor !== null;
      anchor = null;
      if (report === "" && !had) { account.noops += 1; return false; }
      report = "";
      return true;
    }
    if (b === KEY_ENTER) {
      /* A SELECTION IS CUT FIRST AND THEN THE LINE IS SPLIT AT WHAT IS LEFT, which is what Enter
       * over a selection means everywhere: the text goes and a break takes its place. */
      const cut = takeSelection();
      if (cut) { lines = cut.lines; cy = cut.cy; cx = cut.cx; account.selCuts += 1; }
      const next = splitLine({ lines, cy, cx });
      lines = next.lines; cy = next.cy; cx = next.cx;
      account.splits += 1;
      account.typed += "\n";
      soil();
      reflow();
      ensureVisible();
      return true;
    }
    if (b === KEY_BACKSPACE) {
      /* OVER A SELECTION, BACKSPACE IS THE CUT AND NOTHING MORE. Deleting the selection and then a
       * character before it would take one more than the reader marked. */
      const cut = takeSelection();
      if (cut) {
        lines = cut.lines; cy = cut.cy; cx = cut.cx;
        account.selCuts += 1;
        account.deletes += 1;
        soil();
        reflow();
        ensureVisible();
        return true;
      }
      const next = deleteBack({ lines, cy, cx });
      if (!next.changed) { account.noops += 1; return false; }
      lines = next.lines; cy = next.cy; cx = next.cx;
      account.deletes += 1;
      soil();
      reflow();
      ensureVisible();
      return true;
    }
    /* A TAB IS A TAB IN THE DOCUMENT and `TAB_W` columns to the caret and to the drawing. See
     * `TAB_W`: expanding it for both is what keeps the glyphs and the caret in agreement, and
     * keeping the byte is what stops this program rewriting a reader's indentation. */
    const typed = b === KEY_TAB ? "\t" : (b >= PRINTABLE_LO ? env.std.text(bytes) : "");
    if (typed === "") { account.noops += 1; return false; }
    /* THE SELECTION GOES BEFORE THE CHARACTER ARRIVES, and AFTER the test above: a key that types
     * nothing must not destroy a reader's selection, which is why this is not at the top of the
     * function. `--append-only` cuts too — the flag moves where the character lands, not whether a
     * marked run survives being typed over. */
    const cut = takeSelection();
    if (cut) { lines = cut.lines; cy = cut.cy; cx = cut.cx; account.selCuts += 1; }
    /* `--append-only`: the insert goes to the end of the LAST line instead of to the caret, and the
     * caret is left where it is — so the cursor is reported in one place and the character goes to
     * another. */
    const next = appendOnly
      ? (() => {
        const last = lines.length - 1;
        const copy = lines.slice();
        copy[last] += typed;
        return { lines: copy, cy, cx, changed: true };
      })()
      : insertText({ lines, cy, cx }, typed);
    lines = next.lines; cy = next.cy; cx = next.cx;
    account.inserts += 1;
    account.typed += typed;
    soil();
    reflow();
    ensureVisible();
    return true;
  };

  ensureVisible();
  paint();

  for (;;) {
    if (performance.now() - t0 > CEILING_MS) {
      account.why = `ceiling ${CEILING_MS} ms reached`;
      break;
    }
    const r = env.std.unInterrupted(() => env.tty.poll(windows(), POLL_MS));
    if (typeof r === "number") {
      if (r === -EINTR) continue;
      account.why = `poll: ${env.std.errnoName(r)}`;
      break;
    }
    let repaint = false;
    for (const row of r.fds) {
      if (row.revents === 0) continue;
      if (row.revents & (POLLHUP | POLLERR | POLLNVAL)) {
        if (row.fd === made.fd) account.why = "the editor's window hung up";
        continue;
      }
      const evs = env.win.read(row.fd, 32);
      if (typeof evs === "number") {
        if (evs === -EHOSTGONE && row.fd === made.fd) {
          account.why = "the editor's window was destroyed";
        }
        continue;
      }
      const isDialog = dialog && row.fd === dialog.fd;
      const isSaveAs = saveAs && row.fd === saveAs.fd;
      const isDoc = row.fd === made.fd;
      /* ONE RE-SURFACE PER DRAINED BATCH, NOT PER EVENT. `win_surface` destroys and rebuilds the
       * backing store, so answering every record of a drag's worth of client events would rebuild
       * a canvas per animation frame. `std.lastClientEvent` collapses the batch. */
      const client = isDoc ? env.std.lastClientEvent(evs) : null;
      for (const ev of evs) {
        /* WHERE THE KEYBOARD WENT, which this program dropped until a mark existed to care. The
         * caret and a selection are both drawn FILLED while the keyboard is here and OUTLINED
         * while it is elsewhere, so the picture owes a repaint on a focus change and on nothing
         * else about it. The DIALOG's focus is not this document's: only `isDoc` writes the flag.
         *
         * THE REPAINT IS UNCONDITIONAL AND WAS ONCE GATED ON THERE BEING A SELECTION. There is
         * always a caret, so a window with no selection kept the filled block after the keyboard
         * had gone — which is the whole of what this change is about, drawn as a window that still
         * looks like the one being typed into. Measured: `bench/text-select/editor.py --control
         * no-drag` moved `caretOutlinedWhileIdle` with the editor otherwise correct, and the
         * control refused the run rather than the defect going out behind it. */
        if (ev.type === WEV_FOCUS) {
          if (!isDoc) continue;
          const next = (ev.a | 0) !== 0;
          if (next !== focused) {
            focused = next;
            account.focusChanges += 1;
            repaint = true;
          }
          continue;
        }
        // CELLS for a text window, and nothing here reflows on one: the document's own layout is
        // driven by `WEV_CLIENT`, which carries the box in device px and the ratio with it.
        if (ev.type === WEV_RESIZE) continue;
        if (ev.type === WEV_CLIENT) {
          if (!isDoc) continue;
          account.clients += 1;
          // COUNTED BEFORE THE COLLAPSE, so `clients` against `resurfaces` is the evidence that
          // one re-surface happened per batch rather than per event.
          if (ev !== client) continue;
          if (frozenSurface) {
            /* `--no-resurface`: NEVER ASK AGAIN. The backing store keeps its opening size and is
             * CSS-stretched to the frame, so the picture is right at the opening size and
             * progressively wrong at every other — and every expectation that reads the program's
             * own numbers stays green. Counted, so the control is visible. */
            continue;
          }
          const got = env.std.resurface(env, made.fd, ev);
          if (got.errno) {
            account.refusedSurfaces += 1;
            account.surfaceWhy = `win_surface: ${env.std.errnoName(got.errno)}`;
            continue;
          }
          account.resurfaces += 1;
          S = got.dpr;
          surfW = got.w;
          surfH = got.h;
          clientW = got.w / got.dpr;
          clientH = got.h / got.dpr;
          /* THE DRAWN SIZE MOVED, SO THE CELL MUST BE RE-PRICED. The table is indexed in SURFACE
           * px, so a ratio change changes which row prices the run — and a caret left on the old
           * row is the ratio-shaped defect `CLAUDE.md` records four bills for. */
          refitCell();
          scrollY = clampScrollY(scrollY);
          ensureVisible();
          repaint = true;
          continue;
        }
        if (ev.type === WEV_DESTROYED) {
          if (isDoc) account.why = "the editor's window was destroyed";
          continue;
        }
        if (ev.type === WEV_WHEEL) {
          if (!isDoc) continue;
          account.wheels += 1;
          const w = wheelAt(ev);
          /* A COALESCED RECORD IS A SUM, NOT A NOTCH. The kernel merges a run of identical-mods
           * notches into its tail record and says so with `WWHEEL_COALESCED`; a program that
           * scrolled by one notch's worth per record would lose the rest of the gesture. So the
           * delta is applied AS GIVEN and the flag is only counted. */
          if (ev.mods & WWHEEL_COALESCED) account.coalescedWheels += 1;
          if (ev.mods & WWHEEL_PAGE) {
            /* `WWHEEL_PAGE` MEANS THE DELTA IS IN PAGES AND IS NOT SCALED, because a page is not a
             * length the host measured — a reader's `deltaMode` said "a viewport", and the viewport
             * is this program's to define. */
            account.pageWheels += 1;
            if (scrollYBy(w.dy * box().h)) repaint = true;
            continue;
          }
          /* SURFACE PIXELS INTO CSS PIXELS, the division `cssPointAt` does for a pointer. A delta
           * read unconverted scrolls twice as far as the reader's hand at dpr 2 — the same unit
           * error as the display side, on the way in (constraint 248).
           *
           * `dx` IS READ AND IGNORED, deliberately: there is no horizontal wheel here (see the
           * header), and `scrollX` follows the CARET so a sideways flick would fight it. */
          if (scrollYBy(w.dy / S)) repaint = true;
          continue;
        }
        if (ev.type === WEV_POINTER) {
          if (!isDoc) continue;
          /* A LEAVE CARRIES NO POSITION — `a`/`b` are 0 and a program MUST NOT hit-test them
           * (constraint 304) — and this program has no hover state for one to clear, so it is
           * counted and dropped before the hit test rather than after it.
           *
           * IT DOES NOT END A THUMB DRAG EITHER, and that is the one thing it must not do: the host
           * takes a pointer CAPTURE on a press, so a drag that left the canvas keeps arriving
           * (`src/wm/winhost.mjs` `#wirePointer`) — and a leave that released the thumb would drop
           * a reader's drag the moment they pulled past the window's edge, which is the gesture a
           * scrollbar is most often used with. A drag ends on the UP, and nothing else. */
          if (ev.mods & WPTR_LEAVE) { account.pointers += 1; continue; }
          account.pointers += 1;
          const at = env.std.cssPointAt(ev, S);

          /* ---- THE THUMB DRAG, which is the only gesture here that spans three records -------
           *
           * THE MOVE IS TESTED BEFORE THE PRESS, because a live drag owns every sample until the
           * release: a move that fell through to the caret's hit test would place the caret
           * wherever a reader's hand happened to be while they were scrolling.
           *
           * THE CONVERSION IS A DELTA FROM THE PRESS (see `offsetFor`), so a grab that moves
           * nothing scrolls nothing — and both axes go through the SAME clamp the wheel uses. */
          if (barDrag && (ev.mods & WPTR_MOVE)) {
            const axes = axesNow();
            const a = axes[barDrag.axis];
            const pos = barDrag.axis === "v" ? at.y : at.x;
            const want = barDrag.offset0 + offsetFor(a, pos - barDrag.pos0);
            account.barDrags += 1;
            const was = barDrag.axis === "v" ? scrollY : scrollX;
            if (barDrag.axis === "v") scrollY = clampScrollY(want);
            else scrollX = clampScrollX(want);
            if ((barDrag.axis === "v" ? scrollY : scrollX) !== was) repaint = true;
            continue;
          }
          if (barDrag && (ev.mods & WPTR_UP)) {
            barDrag = null;
            continue;
          }
          /* ---- A DRAG THROUGH THE TEXT, which is the second gesture that spans three records ---
           *
           * TESTED AFTER THE BAR'S DRAG AND BEFORE THE PRESS, for the bar drag's own reason: a live
           * drag owns every sample until the release. The ANCHOR is left where the press put it and
           * only the caret follows the hand, which is what makes the range invert correctly when a
           * reader drags back above where they started (`selectionOf`).
           *
           * THE HOST HOLDS A POINTER CAPTURE, so a drag that leaves the canvas keeps arriving and a
           * reader can mark text by pulling past the window's edge. A `WPTR_LEAVE` is dropped above
           * and therefore cannot end this.
           */
          if (textDrag && (ev.mods & WPTR_MOVE)) {
            const got = caretAt(at.x, at.y);
            account.selDrags += 1;
            if (got.cy !== cy || got.cx !== cx) {
              cy = got.cy;
              cx = got.cx;
              ensureVisible();
              repaint = true;
            }
            continue;
          }
          if (textDrag && (ev.mods & WPTR_UP)) {
            /* THE RELEASE ENDS THE DRAG, AND A PRESS THAT MOVED NOTHING LEAVES NO SELECTION. The
             * anchor is dropped when it still sits on the caret, so a plain click does not leave an
             * empty anchor behind for the next Shift+arrow to extend from somewhere a reader has
             * forgotten they pressed. */
            textDrag = false;
            if (anchor && anchor.cy === cy && anchor.cx === cx) anchor = null;
            continue;
          }
          if (!(ev.mods & WPTR_DOWN)) continue;

          /* ---- A PRESS: a bar first, then the text -------------------------------------------
           *
           * `barAt` IS HANDED THE AXES THE PAINT DREW, so "on the thumb" means the pixels a reader
           * is looking at rather than a second arithmetic that happens to agree today.
           *
           * A PRESS ON THE TRACK PAGES, and that is not an extra feature — it is the alternative to
           * a track a reader can press and which does nothing, which is this program's own reason
           * for drawing minimize and maximize DISABLED. A page is the VIEWPORT's extent along that
           * axis, through the same `scrollYBy`/`scrollXBy` the wheel uses, so there is no second
           * clamp and no second idea of how far a page is.
           */
          const hit = barAt(at, box(), axesNow());
          if (hit) {
            const axes = axesNow();
            if (hit.part === "thumb") {
              barDrag = {
                axis: hit.axis,
                pos0: hit.axis === "v" ? at.y : at.x,
                offset0: hit.axis === "v" ? scrollY : scrollX,
              };
              account.barGrabs += 1;
              continue;
            }
            account.trackPages += 1;
            const b = box();
            const after = hit.pos >= axes[hit.axis].at;
            const step = (hit.axis === "v" ? b.h : b.w) * (after ? 1 : -1);
            if (hit.axis === "v" ? scrollYBy(step) : scrollXBy(step)) repaint = true;
            continue;
          }

          /* SURFACE PIXELS INTO CSS PIXELS, through the shared helper. `pointerAt` alone would
           * leave a press two lines off at dpr 2. A press of ANY button places the caret: there is
           * no context menu here, so a right press has nothing else to mean. */
          const got = caretAt(at.x, at.y);
          account.caretPlacements += 1;
          /* WHERE THE SELECTION STARTS, decided on the press. A plain press anchors HERE and begins
           * a drag; a Shift press keeps the anchor that is already there — or takes the caret's
           * current place, which is where a reader marking with Shift thinks they are starting
           * from — and extends to the press instead. */
          if (ev.mods & WMOD_SHIFT) {
            if (!anchor) anchor = { cy, cx };
          } else {
            anchor = { cy: got.cy, cx: got.cx };
          }
          textDrag = true;
          if (got.cy !== cy || got.cx !== cx) {
            cy = got.cy;
            cx = got.cx;
            account.caretMoves += 1;
            ensureVisible();
          }
          repaint = true;
          continue;
        }
        if (ev.type === WEV_CLOSE) {
          /* THE CLOSE IS A REQUEST AND THIS IS THE REFUSAL. Nothing is destroyed here: the X has
           * posted an event, the frame is still up, and the program decides. A clean buffer
           * closes at once; a dirty one asks. */
          account.closes += 1;
          if (isDialog) {
            // The X on the dialog is a cancel, which is the same answer as Esc.
            env.win.destroy(dialog.fd);
            dialog = null;
            account.refusals += 1;
            continue;
          }
          if (isSaveAs) {
            // The X on the Save As dialog abandons the save and nothing else. The document is
            // untouched and still dirty, so the editor's own X will ask again.
            closeSaveAs();
            account.saveAsCancels += 1;
            continue;
          }
          /* A CLOSE REQUEST REACHES A BLOCKED WINDOW — the kernel suppresses keys and pointers to
           * one, never a close, a resize or a destroy notice — so this is reachable with the Save
           * As dialog up, and answering it would put a second modal over the first with one
           * document between them. It is refused where the reader is looking. */
          if (saveAs) {
            account.refusals += 1;
            writeSaveAs(["", "  finish or cancel this Save As first.", ...saveAsField()]);
            continue;
          }
          if (!dirty) {
            account.why = "closed with nothing to save";
            break;
          }
          if (!dialog) {
            const opened = ask();
            if (opened < 0) {
              account.why = `the dialog could not open: ${env.std.errnoName(opened)}`;
              break;
            }
          }
          continue;
        }
        /**
         * A ROW OF THE TYPE MENU WAS PICKED, OR THE MENU WAS CLOSED WITH NOTHING PICKED.
         *
         * `itemAt` IS WHAT MAKES A DISMISSAL ARRIVE AS ONE: `a` is read with `getUint32`, so the
         * kernel's `-1` reads back as 4,294,967,295 raw, and the test is `index < 0` rather than
         * `=== -1` so a second reason to close a menu needs no second comparison here.
         *
         * `where` IS TESTED AND NOT ASSUMED. This program publishes no `win_items`, so a report
         * without `WITEM_CONTEXT` indexes a list it never sent.
         */
        if (ev.type === WEV_ITEM) {
          if (!isSaveAs) continue;
          const picked = itemAt(ev);
          const offered = saveAs.menu;
          saveAs.menu = null;
          if (!(picked.where & WITEM_CONTEXT)) continue;
          if (picked.index < 0) {
            account.dismissals += 1;
            continue;
          }
          const ext = offered ? offered[picked.index] : null;
          if (!ext) continue;
          account.typePicks += 1;
          saveAs.ext = ext;
          writeSaveAs([saveAsTypeLine(), "", `${SA_NAME}${saveAs.stem}`]);
          continue;
        }
        if (ev.type !== WEV_KEY) continue;
        /* A KEYSYM AND A KEY'S BYTES ARE DISJOINT AND EXHAUSTIVE (constraint 299), so exactly one
         * of these two is non-empty for any key that arrived — and that is the whole of the
         * dispatch. */
        const bytes = keyBytesOf(ev);
        const sym = bytes.length === 0 ? keysymOf(ev) : 0;
        if (bytes.length === 0 && sym === 0) continue;
        account.keys += 1;
        if (isDialog) {
          if (bytes.length === 0) continue;
          const ch = String.fromCharCode(bytes[0]);
          if (ch === "y" || ch === "n") {
            /* `y` SAVES BEFORE IT CLOSES, AND DOES NOT CLOSE IF THE SAVE REFUSED. This is the
             * row's whole point: the close was asked for, the bytes did not reach the file, and a
             * window that went away anyway would be the dishonest success with the reader's work
             * attached. The errno is already in the status strip by name. */
            if (ch === "y" && !saveNow()) {
              env.win.destroy(dialog.fd);
              dialog = null;
              account.refusals += 1;
              repaint = true;
              continue;
            }
            // DESTROYING THE OWNER TAKES THE DIALOG WITH IT (the destroy cascade), so this is one call
            // and the ids it returns say both went.
            const ids = env.win.destroy(made.fd);
            account.destroyed = Array.isArray(ids) ? ids : [];
            account.why = ch === "y" ? "saved and closed" : "closed without saving";
            dialog = null;
            break;
          }
          if (bytes[0] === KEY_ESCAPE) {
            // ESC: THE REFUSAL. The dialog goes, the editor stays, and the close that was asked
            // for did not happen.
            env.win.destroy(dialog.fd);
            dialog = null;
            account.refusals += 1;
            report = "[still editing]";
            repaint = true;
          }
          continue;
        }
        if (isSaveAs) {
          /* THE NAME FIELD TAKES ALL OF THE KEYBOARD, which is `src/bin/files.mjs`'s rename box
           * rule: Enter commits, Esc abandons, Backspace deletes and a printable byte is typed.
           * Everything else is swallowed rather than passed through, because a ctrl-S that reached
           * the editor from here would save to the path this dialog is in the middle of changing. */
          if (bytes.length === 0) continue;
          const field = bytes[0];
          if (field === KEY_ENTER) { if (commitSaveAs()) repaint = true; continue; }
          if (field === KEY_CTRL_T) { raiseTypeMenu(); continue; }
          if (field === KEY_ESCAPE) {
            closeSaveAs();
            account.saveAsCancels += 1;
            continue;
          }
          if (field === KEY_BACKSPACE) {
            if (saveAs.stem.length > 0) {
              saveAs.stem = dropLast(saveAs.stem);
              // `\b` space `\b` ERASES. The widget overwrites at the cursor, so the space is what
              // clears the cell and the second `\b` is what leaves the cursor on it.
              env.fs.write(saveAs.fd, env.std.bytes("\b \b"));
            }
            continue;
          }
          if (field >= PRINTABLE_LO) {
            const typed = env.std.text(bytes);
            saveAs.stem += typed;
            env.fs.write(saveAs.fd, env.std.bytes(typed));
          }
          continue;
        }
        if (!isDoc) continue;
        if (bytes.length === 0) {
          const moved = onKeysym(sym, ev.mods | 0);
          if (moved) repaint = true;
          continue;
        }
        if (onBytes(bytes, ev.mods | 0)) repaint = true;
      }
      if (account.why) break;
    }
    if (account.why) break;
    if (repaint) paint();
    // HOW MUCH INPUT THE MODAL ATE, read out of `/proc` rather than guessed: the kernel suppresses
    // keys to a blocked window and this is the only way the program can know it happened.
    if (dialog) {
      const text2 = env.std.readFileText(env, `/proc/${env.pid}/win/${made.win}`);
      if (typeof text2 !== "number") {
        const line = text2.split("\n").find((l) => l.startsWith("suppressed:\t"));
        if (line) account.suppressedWhileModal = Number(line.slice("suppressed:\t".length)) || 0;
      }
    }
  }

  if (dialog) env.win.destroy(dialog.fd);
  if (saveAs) env.win.destroy(saveAs.fd);
  if (palette) env.win.destroy(palette.fd);
  if (second) env.win.destroy(second.fd);
  const left = env.win.destroy(made.fd);
  account.left = Array.isArray(left) ? left : [];
  account.ms = performance.now() - t0;
  // THE DOCUMENT'S SIZE AS IT ENDED, in BYTES — the unit a save is counted in, so a report whose
  // `saved` rows are short of it says the last edit was never written.
  account.docBytes = env.std.bytes(joinDoc(lines, eol)).length;
  account.lines = lines.length;
  account.caret = { ln: cy + 1, col: cx + 1 };
  env.std.say(env, `${NAME}: ${account.why}. ${account.keys} keys, ${account.closes} close `
    + `request(s), ${account.refusals} refused, ${account.saved.length} save(s), `
    + `${account.saveFailures} refused by the filesystem\n`);
  return { exit: 0, ...account };
}
