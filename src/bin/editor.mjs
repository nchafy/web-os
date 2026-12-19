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
//   y, or `Yes`, in the close dialog
//                          the same save, then the close. The destination is NAMED in the question,
//                          so `y` is not a blind write to somewhere a reader never saw.
//
// THE CLOSE DIALOG IS A SURFACE AND NOT A BLOCK OF TEXT, which is the one thing it has that the
// Save As dialog does not. A window written to with `write(2)` is drawn by the page's TERMINAL
// widget — near-white paper, a block cursor, a typeface this program draws nothing else in — so the
// question looked like a console session sitting on a desktop of dark panes. It is now the
// document's own pane: the same `PAPER`, the same `INK`, the same strip under the same one-pixel
// `RULE`, and a row of three answer buttons. `win_surface` is a ONE-WAY DOOR — `writeCells` answers
// -EINVAL once a window has a surface (`src/kernel/wins.mjs`) — so the text write is gone, not
// kept alongside.
//
// EVERY BUTTON IT DRAWS IS LIVE, by pointer and by keyboard, and that is a rule rather than a
// courtesy: this project draws the frame's minimize and maximize DISABLED instead of drawing them
// dead, and a row of answers only the keyboard could reach would be the same defect with a reader's
// unsaved document behind it. `y`/`n`/Esc still answer it from anywhere, Tab and the arrows move
// the ring, Enter answers the ring, and all five routes go through ONE `answerAsk`.
//
// THE SAVE AS DIALOG IS SURFACED TOO, with a labelled row per field, a plate under each, a caret
// after the name and the same footer. ITS `win_menu` ANCHOR IS THE ONE THING THE SURFACE CHANGES
// ABOUT IT: `win_menu` takes surface px for a surfaced window and cells for a text one (constraint
// 248), so the popup's point is the type FIELD's own bottom-left corner out of `saveAsBoxes`, and
// not a row and a column found by searching the written block for its own label.
//
// IT REPAINTS AND DOES NOT APPEND, which is the whole of what a surface costs a dialog that used to
// grow downwards. A refusal is `saveAs.note` — one line, replaced — rather than lines added under
// the field with the field re-written beneath them, so a reader sees the current state and not a
// history of attempts.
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
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE, EIO, EINVAL,
  O_WRONLY, O_CREAT, O_TRUNC, NAME_MAX, MAX_INLINE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_CLIENT, WEV_ITEM,
  WEV_POINTER, WEV_WHEEL,
  WMODAL_NONE, WMODAL_WINDOW, WMODAL_APP, WMODE_BLOCKING, WMODE_RENDER_ABOVE,
  WMOD_SHIFT, WITEM_CONTEXT, WPTR_DOWN, WPTR_UP, WPTR_MOVE, WPTR_LEAVE,
  WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END,
  WIN_CAP_H, WIN_INSET,
  WKEY_PAGE_UP, WKEY_PAGE_DOWN, WKEY_DELETE,
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_CLIP, DL_MAX_OPS, DLT_MONO, DLT_ELLIPSIS,
  TEXT_SIZES, ADVANCE_PATH, MONO_ADVANCE_PER_PX, decodeAdvances, advanceWidth,
  encodeTextRun, keyBytesOf, keysymOf, itemAt, wheelAt, pointerAt,
  paletteFor, SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
  IDLE_CEILING_MS,
} from "/src/abi.mjs";

const NAME = "editor";

const POLL_MS = 200;

/**
 * How long the editor may be IDLE before it closes, overridable with `--ceiling`.
 *
 * **IDLE TIME AND NOT THE SESSION, which is constraint 239's rule and this program broke it.** The
 * deadline was measured from the program's start, so a document open for two minutes closed itself
 * WHILE BEING TYPED INTO — the one window in this shell a reader keeps for longer than that, and
 * the window whose whole subject is unsaved bytes. `env.std.say` reports the reason on stdout and a
 * windowed program has no terminal, so what a reader sees is the window vanishing (constraint 471).
 *
 * The reason a deadline exists survives unchanged: a parked `poll` raises no error, so a stopped
 * editor is indistinguishable from a waiting one and the program carries its own deadline and
 * reports with its counters attached. Thirty minutes of silence is `src/bin/term.mjs`' default and
 * is taken from it rather than chosen again.
 */
const CEILING_MS = IDLE_CEILING_MS;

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

/** THE PRIMARY POINTER BUTTON'S BIT in a `WEV_POINTER` record's `buttons` field (`pointerAt`,
 *  `src/abi.mjs`). It is `event.buttons`' own bit 0 and so is not this program's to choose.
 *  `src/bin/files.mjs` spells its sibling `BTN_RIGHT = 2` for the same reason — a KNOWN SECOND
 *  COPY of one wire format, closable by the same `std` row as the palette above. */
const BTN_PRIMARY = 1;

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

/* ---- THE CLOSE DIALOG'S BOX, CSS px -----------------------------------------------------------
 *
 * THE DIALOG IS A SURFACED WINDOW AND NOT A BLOCK OF TEXT, which is the one thing these numbers are
 * for. A window written to with `write(2)` is drawn by the page's TERMINAL widget — near-white
 * paper, a block cursor, and a typeface this program draws nothing else in — so the question a
 * reader is asked looked like a console session sitting on a desktop of dark panes. It is the same
 * paper, the same ink and the same strip as the document behind it, drawn with the display list
 * this program already draws its own window with.
 *
 * THE CLIENT BOX AND NOT THE FRAME: `ASK_W + 20` by `ASK_H + 40` is the frame guess, which is what
 * the main window's `win_create` call makes and all a program may make — the first `WEV_CLIENT`
 * corrects it.
 */
/**
 * WIDE ENOUGH FOR THE DESTINATION, which is what sizes this window and not the button row.
 *
 * The row costs 179 CSS px (`askButtonBoxes` over `ASK_ANSWERS` plus both insets) and the question
 * costs 28 characters, so either would fit in far less. THE PATH IS WHAT NEEDS THE ROOM: at
 * `TEXT_PX` a client width of 440 holds 57 monospaced characters inside `ASK_PAD`, and
 * `/home/nchafy/<dir>/<name>.txt` — the shape `std.sessionDir` produces and the one `www/m22.html`
 * saves to — is about half of that. A path longer than the budget is CUT and said to be cut
 * (`fitMono`), because a reader who cannot see the whole destination must at least see that they
 * cannot.
 */
const ASK_W = 440;
const ASK_H = 130;
/** The inset the question sits inside. Wider than the document's `PAD`: a dialog is read once and
 *  at a glance, and the document's 6 px is a margin for a thing that scrolls. */
const ASK_PAD = 12;
/** THE COMMAND STRIP along the bottom, carrying the three answers. It is the status strip's own
 *  construction — a plate of `FOOT_FILL` under a one-pixel `RULE` — because it is the same kind of
 *  thing: chrome that is not the window's subject. */
const ASK_FOOT_H = 38;
const ASK_BTN_H = 24;
/** The inset a label keeps from its button's edges, and the gap between two buttons. */
const ASK_BTN_PAD = 10;
const ASK_BTN_GAP = 8;
/** The keyboard ring's width, SURFACE px rather than CSS — a hairline that stays a hairline, as
 *  `SEL_EDGE_W` is. */
const ASK_RING_W = 1;
/**
 * THE THREE ANSWERS, AS DATA, AND THE KEY IS THE ROW'S OWN FIELD.
 *
 * ONE ROW PER ANSWER AND NOT A SWITCH, so the keyboard, the pointer and the drawing all read the
 * same list and a fourth answer would be a row rather than an edit in three places.
 *
 * THE LABEL ANSWERS THE QUESTION AND THE ACCELERATOR IS UNDERLINED UNDER ITS OWN LETTER, which is
 * Windows' convention and is also the only honest one available here: the `y` and `n` this dialog
 * has always read are the proof pages' keys (`www/m9.html`, `www/m22.html`), so a button labelled
 * `Save` over a key spelled `y` would be a control whose own name does not say how to work it.
 * `Cancel` carries no underline because Esc is not a letter, which is the same thing Windows does
 * with it.
 */
const ASK_ANSWERS = Object.freeze([
  Object.freeze({ key: "y", label: "Yes", accel: 0 }),
  Object.freeze({ key: "n", label: "No", accel: 0 }),
  Object.freeze({ key: "esc", label: "Cancel", accel: -1 }),
]);

/**
 * THE SAVE AS DIALOG'S TWO ANSWERS, the same row shape as `ASK_ANSWERS` over the same footer.
 *
 * NEITHER CARRIES AN ACCELERATOR, and that is not an omission. Every printable key this dialog
 * receives is a character of the NAME being typed — that is the whole of what the window is for —
 * so an underlined `S` would advertise a key that types an `s` into the filename. Enter and Esc are
 * the keys, and the help line says so.
 */
const SA_ANSWERS = Object.freeze([
  Object.freeze({ key: "enter", label: "Save", accel: -1 }),
  Object.freeze({ key: "esc", label: "Cancel", accel: -1 }),
]);

/* ---- THE SAVE AS DIALOG'S LAYOUT, CSS px inside its client box -------------------------------
 *
 * IT SHARES THE CLOSE DIALOG'S PAD, FOOTER AND BUTTON METRICS rather than declaring its own: the
 * two windows are the same kind of chrome, and a reader meeting them one after the other sees one
 * design only if there is one set of numbers. What is its OWN is the stack of labelled rows, which
 * the close dialog has no equivalent of.
 *
 * THE LABEL COLUMN IS MEASURED AND NOT CHOSEN. `SA_LABEL_W` is the widest label's own advance, so
 * adding a longer one moves the column instead of overlapping its value — and `monoRunW` is an
 * upper bound, so `Math.ceil` is what keeps the value clear of it (`buttonRowBoxes`' rule).
 */
const SA_LABELS = Object.freeze(["folder", "type", "name"]);
/* `SA_LABEL_W` IS DECLARED BESIDE `saveAsBoxes` AND NOT HERE, which is constraint 301 met head on.
 * `monoRunW` is a hoisted `function` so calling it at module scope looks safe, and it is not: it
 * reads `chars`, a `const` declared hundreds of lines below, so the call threw
 * `Cannot access 'chars' before initialization` at import — the program failed to load at all.
 * `node --check` passes over it (288) because a temporal dead zone is a runtime error. */
/** The height of one labelled row: a field plus the air under it. */
const SA_ROW_H = 26;
/** A field's own height, and the inset its text keeps from the field's left edge. */
const SA_FIELD_H = 20;
const SA_FIELD_PAD = 5;
/** The caret's width in the name field, SURFACE px, as `SEL_EDGE_W` and `ASK_RING_W` are. */
const SA_CARET_W = 1;
/** The mark on the type field that says it opens a list. A text run and not a glyph op: the display
 *  list has no path op, and this program may import nothing that draws one. */
const SA_MENU_MARK = "v";
/** THE KEYS, SAID ONCE AND DRAWN ONCE. Every one of them is a key this dialog really reads, which
 *  is the test a help line has to pass: `ctrl-T` is the type menu's accelerator and is the only
 *  way to it from the keyboard, so it is named beside the field it opens. */
const SA_HELP = "Enter saves  ·  Esc cancels  ·  ctrl-T lists the types";
/** What a press landed on, for the fields a button row cannot express. `-1` is `buttonAt`'s own
 *  "nothing", so these start below it and the two spaces never collide. */
const SA_HIT_TYPE = -2;

/* ---- THE PALETTE, WHICH THIS PROGRAM NO LONGER OWNS -------------------------------------------
 *
 * THE ROW `CLAUDE.md` MARKED AS OWED IS CLOSED. These were a known second copy of
 * `src/bin/files.mjs`'s values, restated because there was nowhere to import them from. There is
 * now: `PALETTE` in `src/abi.mjs`, which is the one module `PROGRAM_IMPORTS` lets a program import,
 * so the condition that block named — "a palette with these four names in it" — is met at the only
 * address available to a process.
 *
 * THE NAMES STAY LOCAL AND THE VALUES DO NOT. A binding is not a copy: edit the palette and this
 * program draws the edit. What the local names buy is that every draw site below still reads as
 * prose about this program's own surfaces, and that the next scheme is one reassignment here rather
 * than forty renames in the draw code.
 *
 * `SCHEME_DEFAULT` AT MODULE SCOPE, AND THE SETTING IN `run`. This is read before `main` has an
 * `env`, so the default is what a program starts with and `applyScheme` is what replaces it — see
 * `bindPalette`.
 */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, INK_DIM, RULE, FOOT_FILL, MARK_INK, MARK_GLYPH;
let BAR_TRACK, BAR_THUMB, BAR_THUMB_EDGE;

/**
 * BIND THIS MODULE'S COLOUR NAMES TO `scheme`'S PALETTE. THE ONE PLACE THE MAPPING IS WRITTEN.
 *
 * `let` AND NOT `const`, WHICH IS WHAT MAKES A SCHEME A SETTING RATHER THAN A DEFAULT. These were
 * `const`s read once at module load, and a reader who switched scheme got it on the next program
 * they opened and on nothing already on screen. The names stay because the drawing code reads them
 * — `PAPER` is what a fill means — and a declaration split from its assignment is not a second copy
 * of the mapping: each role is still written here exactly once.
 *
 * THE DEFAULT IS BOUND AT LOAD AND THE SETTING IS READ IN `run`, which is the order a process
 * forces: this is module scope and there is no `env` yet. So every program draws the default for
 * the span of its own startup, and `applyScheme` below is what replaces it.
 */
function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  PAPER = pal.PAPER;
  INK = pal.INK;
  INK_DIM = pal.INK_DIM;
  RULE = pal.RULE;
  /** The status strip's plate, a shade off the paper so the strip reads as chrome and not as a line
   *  of the document. `src/bin/files.mjs` draws its address strip with the same role. */
  FOOT_FILL = pal.PLATE;
  /**
   * THE ONE COLOUR OF A MARK THIS PROGRAM PUTS OVER TEXT — the caret and the selection, which are two
   * facts with one decision behind them: solid while the keyboard is in this window, an outline of
   * the same box while it is elsewhere.
   *
   * BLACK BY INSTRUCTION, AND NOW BLACK WHERE THAT READS. The instruction's value is the LIGHT
   * scheme's and the light scheme is the default, so a reader meets it at 20.60 against the paper.
   * This file used to carry the figure the other way round and say so: on 0x12161c a black block
   * differed from its paper by 18 of 255 and was a weak mark. `PALETTE`'s dark scheme inverts it for
   * that reason, which is why `MARK_GLYPH` below exists.
   *
   * ONE CONSTANT AND NOT TWO, which is a claim about the design and not a saving: a caret and a
   * selection are both "where the text is marked", and giving them separate tints would be inventing
   * a distinction the reader was not offered. `www/m29.html` finds the caret by this ink and takes
   * the LAST such fill in a batch, which the caret is — it is pushed after the selection's spans.
   *
   * THE GLYPHS INVERT OVER A FILLED MARK, which is a change of data and not of rule. The rule was
   * always "the run keeps whichever of the screen's two colours stands off the mark", and this
   * document's ink used to be the near-white one. A light paper makes the ink near-black — 1.28
   * against the mark — so the glyph that stands off it is the paper, which is what the terminal has
   * always drawn. Both marks are still drawn BEFORE the runs: the glyph paints over the block, so a
   * caret sitting on a character does not hide it.
   */
  MARK_INK = pal.MARK_INK;
  MARK_GLYPH = pal.MARK_GLYPH;
  /* THE BARS' THREE TONES, and they are the plate and the two inks already in this file rather than
   * three new ones: the track is the status strip's plate (so the chrome reads as one surface), the
   * thumb is `INK_DIM`'s neighbour from `src/bin/files.mjs`'s `BAND_UNKNOWN`, and the edge is the
   * dimmer ink. A thumb the colour of the track is a thumb nobody can see; a thumb the colour of the
   * caret would claim to be the keyboard. */
  BAR_TRACK = pal.PLATE;
  BAR_THUMB = pal.BAR_THUMB;
  BAR_THUMB_EDGE = pal.BAR_THUMB_EDGE;
}
bindPalette(SCHEME_DEFAULT);
/** The unfocused outline's width, SURFACE px rather than CSS: a hairline that stays a hairline. */
const SEL_EDGE_W = 1;
/** The keysyms that extend a selection under Shift and drop one without it. A SET AND NOT A TEST
 *  ON THE SWITCH'S DEFAULT: an unbound key — a function key — must leave a selection alone, and
 *  `WKEY_DELETE` is absent because deleting a selection IS its end rather than a move. */
const SELECT_MOVERS = new Set([
  WKEY_LEFT, WKEY_RIGHT, WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, WKEY_PAGE_UP, WKEY_PAGE_DOWN,
]);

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
 * ONE LINE'S TEXT RUNS, WITH THE MARKED COLUMNS DRAWN IN THE OTHER COLOUR.
 *
 * WHY A SPLIT RUN RATHER THAN ONE RUN AND A BLEND: a display list has no blend mode and
 * `DL_TEXT` carries one colour per run (`src/abi.mjs`), so a glyph that must read differently where
 * a mark is under it is a SECOND RUN or it is nothing. Up to three — before, marked, after — and
 * exactly one when nothing on this line is marked, which is every line in most frames.
 *
 * THE COLUMNS ARE VISUAL AND THE SLICING IS BY CHARACTER. `drawn` is `expand`ed, so one column is
 * one character and a tab has already become the spaces it stands for; slicing it by code UNITS
 * would cut a surrogate pair in half and hand the renderer bytes no decoder reads back, which is
 * the hazard `chars` exists for.
 *
 * IT COSTS A HEADER PER SEGMENT and the caller's budget test already measures what this returns —
 * `run.length` is checked against `DL_MAX_OPS` before any of it is pushed — so a marked line is
 * priced by the same clause an unmarked one is.
 *
 * `emit` IS A PARAMETER AND NOT A MODULE FUNCTION, because the one that builds a run closes over
 * the FRAME's scale: `px` and `S` are per-paint, so a run encoded against a remembered scale is a
 * run placed for a window that has since resized. Reaching for the closure from module scope was
 * the first version of this function and it threw `text is not defined` on the first paint — in the
 * browser only, since a module-scope reference resolves at CALL time and every node-side import
 * check passed over it.
 */
function markedRuns(emit, run, drawn, x0, y, cellW, mark) {
  const cs = chars(drawn);
  const from = mark ? Math.max(0, Math.min(cs.length, mark.from)) : 0;
  const to = mark ? Math.max(from, Math.min(cs.length, mark.to)) : 0;
  const at = (col) => x0 + col * cellW;
  if (!mark || to <= from) {
    emit(run, drawn, { x: x0, y, rgba: INK });
    return;
  }
  if (from > 0) emit(run, cs.slice(0, from).join(""), { x: x0, y, rgba: INK });
  emit(run, cs.slice(from, to).join(""), { x: at(from), y, rgba: MARK_GLYPH });
  if (to < cs.length) emit(run, cs.slice(to).join(""), { x: at(to), y, rgba: INK });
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

/**
 * ONE MONOSPACED RUN'S WIDTH, CSS px, WITH NO TABLE READ AT ALL.
 *
 * `MONO_ADVANCE_PER_PX` is a FRACTION OF THE TYPE SIZE (`src/abi.mjs`), so this is ratio-free and
 * may be a CSS-px length — which `monoCell`'s number may not, because the advance table is indexed
 * in SURFACE px and a width derived from it moves with the display. The dialog's boxes are laid out
 * in CSS px like every other box in this file, so this is the width they are sized from.
 *
 * AN UPPER BOUND AND THAT IS THE DIRECTION IT MUST ERR IN: a button sized from it is never too
 * narrow for the label inside it. See `MONO_ADVANCE_PER_PX`'s own docstring for the three
 * thousandths of slack and what they cover.
 */
function monoRunW(s, sizeCss = TEXT_PX) {
  return chars(s).length * sizeCss * MONO_ADVANCE_PER_PX;
}

/**
 * A MONOSPACED RUN CUT TO FIT A WIDTH, KEEPING ITS TAIL, with a leading ellipsis where it was cut.
 *
 * THE PROGRAM CUTS IT AND THE RENDERER DOES NOT, AND THAT IS MEASURED RATHER THAN PREFERRED.
 * `DLT_ELLIPSIS` is documented as handing the limit to the renderer (`src/abi.mjs`), but
 * `src/wm/surface.mjs`'s `DL_TEXT` branch reads `a5` NOWHERE — `a5` is a line width for
 * `DL_STROKE_RECT` and `DL_LINE` only (`src/wm/surface.mjs:207`, `:215`) — and draws
 * `fillText(got.text, …)`, the whole string. So a run handed a `maxWidth` overflows its box
 * silently, and this dialog draws a PATH, which is the one string here with no bound on its length.
 *
 * THE TAIL AND NOT THE HEAD, because the leaf is what a reader checks before they press `Yes`. A
 * head-kept path shows `/home/u/Documents/project/…` and cuts off the filename, which is the only
 * part of the destination that answers "is this the file I was editing".
 *
 * EXACT FOR A MONO RUN. `monoRunW` is a per-character sum over one advance, so the character count
 * that fits is a division and not a search.
 */
function fitMono(s, maxCss, sizeCss = TEXT_PX) {
  const cell = sizeCss * MONO_ADVANCE_PER_PX;
  const room = Math.floor(maxCss / cell);
  const cs = chars(s);
  if (room <= 0) return "";
  if (cs.length <= room) return s;
  // ONE CELL OF THE BUDGET GOES TO THE ELLIPSIS, so the result is never wider than what was asked
  // for — the mark is a character and costs a character.
  if (room === 1) return "…";
  return `…${cs.slice(cs.length - (room - 1)).join("")}`;
}

/**
 * THE THREE ANSWER BUTTONS' RECTANGLES, CSS px, FROM ONE CLIENT BOX.
 *
 * THE DRAWING AND THE HIT TEST READ THIS AND NOTHING ELSE, which is `barBoxes`/`barAt`'s rule
 * above and `columnBoxes`/`columnAt`'s in `src/bin/files.mjs`: two readings of one rectangle are how
 * a press comes to land somewhere the paint is not. `buttonAt` is the declared inverse.
 *
 * RIGHT-ALIGNED AND LAID OUT RIGHT TO LEFT, in `ASK_ANSWERS` order, so `Cancel` sits in the corner
 * a reader's hand goes to and the row keeps its order when a label's width changes.
 *
 * EACH BOX IS ITS OWN LABEL'S WIDTH PLUS THE PADDING, not a shared width: the labels are three
 * different lengths and a common width would be the widest one, which puts `No` in the middle of a
 * box three times its size.
 *
 * IT ANSWERS THE BOXES EVEN WHEN THEY DO NOT FIT. A window dragged narrower than the row leaves
 * boxes starting left of the client area; the PAINT is what declines to draw them (see `paintAsk`),
 * because a hit test that disagreed with the paint about which boxes exist is the defect this pair
 * exists to prevent.
 */
function buttonRowBoxes(rows, clientW, clientH) {
  const y = clientH - ASK_FOOT_H + Math.round((ASK_FOOT_H - ASK_BTN_H) / 2);
  const boxes = [];
  let right = clientW - ASK_PAD;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    /* CEIL AND NOT ROUND, AND THAT IS THE WHOLE OF A FIXED DEFECT. `monoRunW` is an UPPER BOUND, so
     * the slack is what keeps the label inside its box — and `Math.round` spends it: `No` measures
     * 34.472 px and rounded to 34, a box one glyph-fraction NARROWER than the text it was sized for.
     * Rounding a bound must go the bound's own way. (`bench/m29-editor/probe.mjs` `ask-row`.) */
    const w = Math.ceil(monoRunW(rows[i].label) + ASK_BTN_PAD * 2);
    boxes[i] = { x: right - w, y, w, h: ASK_BTN_H };
    right -= w + ASK_BTN_GAP;
  }
  return boxes;
}

/** The close dialog's three, and the Save As dialog's two. TWO CALLERS OF ONE LAYOUT and not two
 *  layouts: the footer strip, the gap and the padding are the same picture in both windows, and a
 *  second copy is how one of them would keep a metric the other had retuned. */
const askButtonBoxes = (clientW, clientH) => buttonRowBoxes(ASK_ANSWERS, clientW, clientH);
const saveAsButtonBoxes = (clientW, clientH) => buttonRowBoxes(SA_ANSWERS, clientW, clientH);

/** WHICH BUTTON A POINT IS IN, as an index into the row the boxes were built from, or -1 for a
 *  point in none. `buttonRowBoxes`' declared inverse, and it takes the SAME boxes the paint drew
 *  rather than recomputing them. */
function buttonAt(boxes, xCss, yCss) {
  for (let i = 0; i < boxes.length; i += 1) {
    const r = boxes[i];
    if (xCss >= r.x && xCss < r.x + r.w && yCss >= r.y && yCss < r.y + r.h) return i;
  }
  return -1;
}

/**
 * THE SAVE AS DIALOG'S ROWS, CSS px, FROM ONE CLIENT BOX — the folder line, the type field, the
 * name field, and where a note goes.
 *
 * ONE DEFINITION FOR THE PAINT, THE HIT TEST AND THE MENU ANCHOR, which is this file's standing rule
 * and is load-bearing here in a way it is not for the close dialog: `win_menu` takes a POINT, and a
 * popup that opens anywhere but under the field it changes is a popup about nothing. The anchor is
 * `type.x`/`type.y + type.h` — the field's own bottom-left, so moving the row moves the popup.
 *
 * THE TYPE AND NAME FIELDS ARE FULL-WIDTH TO THE RIGHT INSET. A field sized to its content would
 * change width as a reader types, which is a box that moves under the hand editing it.
 */
/** The label column's width: the widest label's own advance, so adding a longer label moves the
 *  column instead of overlapping its value. `Math.ceil` because `monoRunW` is an upper bound, which
 *  is `buttonRowBoxes`' measured rule. Declared HERE and not beside `SA_LABELS` — see the note
 *  there; `monoRunW` reads `chars`, which is declared above this line and below that one. */
const SA_LABEL_W = Math.ceil(Math.max(...SA_LABELS.map((s) => monoRunW(s))));

function saveAsBoxes(clientW, clientH) {
  const left = ASK_PAD + SA_LABEL_W + SA_FIELD_PAD;
  const w = Math.max(1, clientW - ASK_PAD - left);
  const top = ASK_PAD + LINE_H * 2;
  const row = (i) => ({ x: left, y: top + SA_ROW_H * i, w, h: SA_FIELD_H });
  return {
    title: { x: ASK_PAD, y: ASK_PAD },
    folder: row(0),
    type: row(1),
    name: row(2),
    /* THE NOTE SITS UNDER THE LAST FIELD AND ABOVE THE FOOTER, and it is the one row whose height
     * is not `SA_FIELD_H`: it is a line of prose and not a field, so it takes `LINE_H`. */
    note: { x: ASK_PAD, y: top + SA_ROW_H * 3, w: Math.max(1, clientW - ASK_PAD * 2), h: LINE_H },
    help: { x: ASK_PAD, y: Math.max(0, clientH - ASK_FOOT_H - LINE_H - 2), h: LINE_H },
    labelX: ASK_PAD,
  };
}

/** Whether a point is inside one rectangle of `saveAsBoxes`. HALF-OPEN on the right and bottom
 *  edges, which is `buttonAt`'s own test: two adjacent boxes must not both answer for the pixel
 *  they share. */
function inBox(r, xCss, yCss) {
  return !!r && xCss >= r.x && xCss < r.x + r.w && yCss >= r.y && yCss < r.y + r.h;
}

/**
 * WHERE THE TYPE MENU OPENS, IN SURFACE px — the unit `win_menu` takes.
 *
 * A FUNCTION AND NOT TWO LINES INSIDE `paintSaveAs`, BECAUSE THE UNIT IS THE DEFECT. `saveAsBoxes`
 * answers in CSS px and `win_menu` takes surface px (`winMenu`'s docstring, constraint 223), so the
 * conversion is the whole of what can be wrong here — and an unconverted corner is wrong BY THE
 * RATIO, which is invisible at dpr 1 and about 45 px off at this project's own dpr 2. Nothing
 * raises: the kernel opens a correct popup over the title instead of under the field.
 *
 * THE CLAUSE THAT CATCHES THAT HAS TO SCORE THE CONVERSION, so the conversion has to be reachable
 * from a probe. While it was two lines inside the painter, every clause about the anchor could only
 * read `saveAsBoxes` — which is correct in both worlds — so the clause and the control agreed about
 * a dialog whose popup landed in the wrong place. (Found by a critic on this change.)
 */
function saveAsMenuAt(clientW, clientH, scale) {
  const box = saveAsBoxes(clientW, clientH);
  return {
    x: EDITOR_METRICS.toSurface(box.type.x, scale),
    y: EDITOR_METRICS.toSurface(box.type.y + box.type.h, scale),
  };
}

export const EDITOR_METRICS = Object.freeze({
  PAD, TEXT_PX, LINE_H, TEXT_DY, FOOT_H, TAB_W, START_W, START_H,
  BAR_W, THUMB_MIN,
  chars, expand, visColOf, cxOfVisCol, visWidthOf, widestVisCol,
  splitDoc, joinDoc, clampCaret, insertText, splitLine, deleteBack, deleteForward,
  SEL_EDGE_W, selectionOf, selectionSpans, cutSelection,
  viewBox, scrollMax, linesThatFit, yOfLine, lineAtY,
  barAxis, offsetFor, barBoxes, barAt,
  /* THE CLOSE DIALOG'S BOX AND ITS THREE BUTTONS, published for the reason the bars are: a driver
   * aiming at `Yes` must read the rectangle the program drew, not restate it. */
  ASK_W, ASK_H, ASK_PAD, ASK_FOOT_H, ASK_BTN_H, ASK_BTN_PAD, ASK_BTN_GAP, ASK_ANSWERS,
  /* `MONO_ADVANCE_PER_PX` IS RE-EXPORTED AND NOT RESTATED, as `FILES_METRICS` does: a check that
   * retyped 0.603 would keep passing against the old cell width the day `src/abi.mjs` retunes it,
   * which is the stale-copy failure `fitMono`'s own docstring argues against. */
  MONO_ADVANCE_PER_PX,
  monoRunW, fitMono, askButtonBoxes, buttonAt, buttonRowBoxes,
  /* THE SAVE AS DIALOG'S BOX, ITS ROWS AND ITS TWO BUTTONS, published for the close dialog's
   * reason: `bench/m9-modal/shell.py` and `www/m22.html` aim at the Save and Cancel the program
   * drew, and a driver that restated the row would be a second layout. */
  SA_ANSWERS, SA_LABEL_W, SA_ROW_H, SA_FIELD_H, SA_FIELD_PAD, SA_MENU_MARK,
  saveAsButtonBoxes, saveAsBoxes, inBox, saveAsMenuAt,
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
  let ceiling = CEILING_MS;
  const rest = [];
  let endOfOptions = false;
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--save-to-window-fd") { toWindowFd = true; continue; }
      if (arg === "--no-resurface") { frozenSurface = true; continue; }
      if (arg === "--append-only") { appendOnly = true; continue; }
      if (arg === "--caret-at-end") { caretAtEnd = true; continue; }
      if (arg === "--no-clamp-scroll") { noClampScroll = true; continue; }
      if (arg === "--thumb-at-top") { thumbAtTop = true; continue; }
      if (arg === "--ceiling") {
        /* REFUSED AND NOT SILENTLY DEFAULTED, constraint 173: `Number(x) || CEILING_MS` accepts
         * both `0` and `abc` and hands back the default, so a caller asking for a short deadline
         * gets thirty minutes with nothing said. `src/bin/term.mjs` carries the same guard. */
        const raw = argv[i + 1];
        const ms = Number(raw);
        if (raw === undefined || !Number.isFinite(ms) || ms <= 0) {
          return env.std.complain(env, NAME, "--ceiling",
            `wants a positive number of milliseconds, got ${raw}`, env.std.EXIT_USAGE);
        }
        ceiling = ms;
        i += 1;
        continue;
      }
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

  /* ---- THE COLOUR SCHEME THIS PROCESS IS DRAWING IN -------------------------------------------
   *
   * THE PATH IS RESOLVED ONCE AND THE VALUE IS RE-READ. `sessionDir` is a `stat`, so resolving it
   * per signal would charge a syscall for an answer that cannot change inside one process; the
   * FILE is what changes, and `applyScheme` is what re-reads it.
   *
   * `prefersDark` IS THE CALLER'S AND IT IS FALSE HERE, STATED RATHER THAN DEFAULTED. `auto` means
   * "follow the browser", and `matchMedia` does not exist in a process realm (`src/abi.mjs`) — so
   * a process cannot answer it and resolves `auto` to light. Carrying the reader's real preference
   * into a process needs a route that does not exist yet; until it does, `auto` is light HERE and
   * the page's own chrome resolves it properly, which is a split a reader can see.
   */
  const schemePath = env.std.schemePathFor(env.std.sessionDir(env).dir);
  let scheme = SCHEME_DEFAULT;
  const prefersDark = false;

  const account = {
    program: NAME, win: 0, fd: 0, second: 0, dialog: 0, palette: 0, saveAs: 0,
    /* WHICH SCHEME WAS DRAWN, WHERE IT CAME FROM, AND WHY NOT. Three fields because they are three
     * questions: a check asserting only the integer cannot tell a reader's choice from the default
     * it falls back to, and cannot see a setting file that was refused. */
    scheme: SCHEME_DEFAULT, schemeFromFile: false, schemeWhy: "", schemeReloads: 0,
    typed: "", keys: 0, closes: 0, refusals: 0, clients: 0, suppressedWhileModal: 0,
    /* THE DEADLINE AS DATA, so a check can tell "it survived being used" from "the deadline was
     * deleted" — the two look identical from the outside and only `wakes` separates them. `polls`
     * is the denominator: a loop that woke on every poll was never idle at all. */
    ceiling, polls: 0, wakes: 0,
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
    /* THE SAVE AS DIALOG'S OWN COUNTERS, the close dialog's set over the other window. Two sets
     * and not one: a clause about either dialog that read a shared figure could not tell which
     * window a reader had touched. */
    saveAsDraws: 0, saveAsResurfaces: 0, saveAsPointers: 0, saveAsClicks: 0,
    saveAsFocusMoves: 0, saveAsRowDropped: 0, saveAsNonPrimary: 0,
    /* ---- THE CLOSE DIALOG'S OWN RECORD, and it is a SURFACE's record because the dialog is one.
     *
     * `askClicks` AND `askKeys` ARE TWO NUMBERS FOR ONE ANSWER, which is the point: both routes end
     * in `answerAsk`, so a run where one of them is zero says which gesture was never exercised.
     * Without the split, a pointer that reached nothing passes for a dialog answered by hand.
     *
     * `askRowDropped` IS THE NARROW WINDOW, counted rather than inferred: a press that found no
     * button because the row was not drawn is a reader with no way to answer, and it must be
     * readable out of the account instead of guessed at from a screenshot. */
    askDraws: 0, askResurfaces: 0, askPointers: 0, askClicks: 0, askKeys: 0,
    askFocusMoves: 0, askRowDropped: 0, askNonPrimary: 0,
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
    const panel = env.win.create({
      title: `${NAME} — tools`, owner: made.win, w: 150, h: 90, x: 520, y: 200,
    });
    if (typeof panel !== "number") {
      const r = env.win.setModal(panel.fd, WMODAL_NONE, WMODE_RENDER_ABOVE);
      if (r < 0) {
        env.win.destroy(panel.fd);
      } else {
        palette = panel;
        account.palette = panel.win;
        env.fs.write(panel.fd, env.std.bytes(
          "tools\r\n\r\nabove the editor,\r\nand blocks nothing.\r\n"));
      }
    }
  }

  /**
   * THE OPEN CLOSE DIALOG, OR NULL:
   * `{ fd, win, S, w, h, focus, hover, press }`.
   *
   * IT CARRIES ITS OWN SCALE AND ITS OWN SURFACE EXTENT, and sharing the document's would be the
   * ratio-shaped defect this file already records four bills for: two windows are two surfaces, and
   * `WEV_CLIENT` reports each one's box and ratio separately. They agree on one display today; a
   * program that assumed so has no way to notice when they stop.
   *
   * `focus` IS AN INDEX INTO `ASK_ANSWERS` AND IS NEVER -1 — the dialog opens with the keyboard on
   * `Yes`, because a modal with no focused default is a modal whose Enter does nothing. `hover` and
   * `press` ARE -1 when the pointer is over no button, which is the state a `WPTR_LEAVE` restores.
   */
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
  /** `maxWidth` IS HONOURED HERE AND NOT BY THE RENDERER, which is a FIX and not a style: the
   *  `DL_TEXT` branch of `src/wm/surface.mjs` reads `a5` nowhere and draws `fillText(got.text, …)`
   *  — the whole string — so `DLT_ELLIPSIS` is documented in `src/abi.mjs` and implemented
   *  nowhere, and every run handed a limit overflowed its box in silence. The status strip is the
   *  caller that showed it: `report` carries the full `savePath` after a save, so a narrow window
   *  ran the saved path off the right edge. `fitMono` cuts it; the flag is kept so the day the
   *  renderer implements it the run is already declared truncatable. */
  const text = (ops, s, { x, y, rgba, maxWidth = 0 }) => ops.push(...encodeTextRun(
    maxWidth ? fitMono(s, maxWidth) : s, {
      x: px(x), y: px(y), size: px(TEXT_PX), rgba,
      flags: DLT_MONO | DLT_ELLIPSIS, maxWidth: maxWidth ? px(maxWidth) : 0,
    },
  ));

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
      /* WHICH COLUMNS OF WHICH LINE A FILLED MARK IS UNDER, collected HERE because this loop is
       * already walking the spans the viewport can see and a second walk would be a second
       * `Array.from` per line (see the note above). Keyed by line; a selection is contiguous, so
       * one range per line is the whole of it.
       *
       * ONLY WHEN `focused`, and that is the rule rather than an optimisation: an outlined mark is
       * a hairline AROUND the glyphs and leaves them alone, so inverting under one would recolour
       * text nothing is drawn over. */
      const markCols = new Map();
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
        if (focused) {
          fill(ops, x0, y, w, LINE_H, MARK_INK);
          markCols.set(span.line, { from: visColOf(row, span.from), to: visColOf(row, span.to) });
        }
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
      const caretCol = visColOf(lines[cy], cx);
      const caretX = b.x - scrollX + (caretCol * cell.w) / S;
      const caretY = yOfLine(cy, scrollY, b);
      const caretW = cell.w / S;
      if (focused) {
        fill(ops, caretX, caretY, caretW, LINE_H, MARK_INK);
        /* THE CHARACTER UNDER THE CARET INVERTS WITH IT, and it is UNIONED with the selection's
         * range rather than replacing it: the caret is at one END of a selection, so the two are
         * contiguous and `min`/`max` is the whole join. Without this the one cell a reader is
         * actually looking at is the one cell drawn in the ink the block is hiding. */
        const had = markCols.get(cy);
        markCols.set(cy, had
          ? { from: Math.min(had.from, caretCol), to: Math.max(had.to, caretCol + 1) }
          : { from: caretCol, to: caretCol + 1 });
      }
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
        markedRuns(text, run, drawn, b.x - scrollX, yOfLine(i, scrollY, b) + TEXT_DY,
                   cell.w / S, markCols.get(i) ?? null);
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

  /** Whether the Save As dialog's own chrome is worth drawing at this size. `askLive`'s rule and
   *  its reason: a window dragged narrower than its button row must not be drawn with buttons
   *  starting left of the client area, and the HIT TEST goes on answering for them so the paint and
   *  the press never disagree about which boxes exist. */
  const saveAsLive = (boxes) => saveAs !== null
    && saveAs.h > ASK_FOOT_H + ASK_BTN_H
    && boxes.length > 0 && boxes[0].x >= ASK_PAD;

  /**
   * DRAW THE SAVE AS DIALOG, AND LOCATE ITS TYPE FIELD IN SURFACE-WINDOW CSS px.
   *
   * `win_menu` takes the WINDOW's own unit, which for a SURFACED window is surface px (constraint
   * 248) — the opposite of what this dialog used while it was a text window, where the anchor was a
   * row and a column found by searching the written block for its own label. The anchor is still
   * DERIVED and not declared beside the drawing: `saveAsBoxes` is the one definition of where the
   * type field is, and the popup opens at that field's own bottom-left corner, so moving the row
   * moves the popup with it.
   *
   * A REPAINT AND NOT AN APPEND, which is the whole of the change a surface forces. The text window
   * grew downwards — every refusal added lines and `top` tracked how far down the type line had
   * slid — and a surface has no transcript: the picture is replaced, `saveAs.note` carries whatever
   * the last attempt said, and a reader sees the current state rather than a history of it.
   */
  const paintSaveAs = () => {
    /* AN ERRNO FOR THE REASON `paintAsk` GIVES: the caller tests `< 0`, so a boolean `false` here
     * would read as a successful draw of a window that does not exist. */
    if (!saveAs) return -EINVAL;
    const { dpx, dfill, dtext, dring } = painterFor(saveAs);
    const w = saveAs.w;
    const h = saveAs.h;
    const box = saveAsBoxes(w, h);
    /* SURFACE px, THROUGH THE ONE FUNCTION THAT CONVERTS IT. `saveAsMenuAt` carries the argument;
     * the painter does not restate the arithmetic, so the probe scores the same expression the
     * popup is raised from. */
    saveAs.typeAt = saveAsMenuAt(w, h, saveAs.S);

    const ops = [{ op: DL_CLEAR, a0: PAPER }];
    dtext(ops, "Save As", { x: box.title.x, y: box.title.y + TEXT_DY, rgba: INK });

    /* THE LABEL COLUMN, drawn from `SA_LABELS` so the three rows and the measured column width read
     * one list. `saveAsBoxes` keeps the rows in that order, which is why this indexes by position
     * rather than by name. */
    const rows = [box.folder, box.type, box.name];
    for (let i = 0; i < SA_LABELS.length; i += 1) {
      dtext(ops, SA_LABELS[i], {
        x: box.labelX,
        y: rows[i].y + Math.round((SA_FIELD_H - LINE_H) / 2) + TEXT_DY,
        rgba: INK_DIM,
      });
    }

    /* THE FOLDER IS NOT A FIELD AND IS NOT DRAWN AS ONE. It cannot be edited here — this dialog
     * saves into the document's own directory — so giving it a field's plate would be the
     * live-looking control the close dialog's button comment argues against. */
    dtext(ops, fitMono(saveAs.dir, box.folder.w), {
      x: box.folder.x, y: box.folder.y + Math.round((SA_FIELD_H - LINE_H) / 2) + TEXT_DY,
      rgba: INK_DIM,
    });

    /* THE TWO FIELDS, each a recessed plate under a one-pixel rule — the status strip's own
     * construction inverted, which is what a thing a reader puts something INTO looks like beside
     * chrome they only read. */
    for (const r of [box.type, box.name]) {
      dfill(ops, r.x, r.y, r.w, r.h, FOOT_FILL);
      dfill(ops, r.x, r.y, r.w, 1, RULE);
    }
    const typeLit = saveAs.hover === SA_HIT_TYPE || saveAs.menu;
    if (typeLit) dfill(ops, box.type.x, box.type.y, box.type.w, box.type.h, BAR_THUMB);
    dtext(ops, fitMono(saveAs.ext, box.type.w - SA_FIELD_PAD * 2 - monoRunW(SA_MENU_MARK)), {
      x: box.type.x + SA_FIELD_PAD,
      y: box.type.y + Math.round((SA_FIELD_H - LINE_H) / 2) + TEXT_DY,
      rgba: INK,
    });
    /* THE MARK THAT SAYS THE FIELD OPENS A LIST, at the field's right inset. Right-aligned by
     * ARITHMETIC and not by `DLT_RIGHT`: the renderer's alignment flags are honoured, but the mark
     * has to sit inside the plate's own inset rather than at the run's declared width, and mixing
     * the two is how it ends up one pad outside the box. */
    dtext(ops, SA_MENU_MARK, {
      x: box.type.x + box.type.w - SA_FIELD_PAD - monoRunW(SA_MENU_MARK),
      y: box.type.y + Math.round((SA_FIELD_H - LINE_H) / 2) + TEXT_DY,
      rgba: INK_DIM,
    });

    /* THE NAME, AND THE CARET AFTER IT. The field is cut from its RIGHT — `fitMono` keeps the tail
     * — because what a reader is typing is the end of the name, and a field showing the head of a
     * long stem hides the character that just arrived. The caret rides the drawn width, so it
     * stays with the text when the text is cut. */
    const nameRoom = box.name.w - SA_FIELD_PAD * 2 - SA_CARET_W - 1;
    const shown = fitMono(saveAs.stem, nameRoom);
    const nameY = box.name.y + Math.round((SA_FIELD_H - LINE_H) / 2) + TEXT_DY;
    dtext(ops, shown, { x: box.name.x + SA_FIELD_PAD, y: nameY, rgba: INK });
    dfill(ops, box.name.x + SA_FIELD_PAD + monoRunW(shown), nameY, SA_CARET_W, TEXT_PX, INK);
    /* THE TYPE, DRAWN AFTER THE NAME AND NOT PART OF IT. The field holds the stem alone, so the
     * reader can see what the saved file will be CALLED without the suffix being something they can
     * backspace into — `std.extOf` owns that split and the type field owns the other half. */

    if (saveAs.note) {
      dtext(ops, fitMono(saveAs.note, box.note.w), {
        x: box.note.x, y: box.note.y + TEXT_DY, rgba: INK,
      });
    }
    dtext(ops, fitMono(SA_HELP, Math.max(1, w - ASK_PAD * 2)), {
      x: box.help.x, y: box.help.y + TEXT_DY, rgba: INK_DIM,
    });

    if (h > ASK_FOOT_H) {
      dfill(ops, 0, h - ASK_FOOT_H, w, ASK_FOOT_H, FOOT_FILL);
      dfill(ops, 0, h - ASK_FOOT_H, w, 1, RULE);
    }
    const btns = saveAsButtonBoxes(w, h);
    if (saveAsLive(btns)) {
      for (let i = 0; i < SA_ANSWERS.length; i += 1) {
        const r = btns[i];
        /* A HELD PRESS OWNS THE ROW, `paintAsk`'s rule and for its measured reason: the hover and
         * the press are written independently, so a press dragged onto the other button lit both
         * and the picture stopped saying what letting go would do. */
        const held = saveAs.press >= 0;
        const lit = held ? (i === saveAs.press && i === saveAs.hover) : i === saveAs.hover;
        dfill(ops, r.x, r.y, r.w, r.h, lit ? BAR_THUMB : RULE);
        dtext(ops, SA_ANSWERS[i].label, {
          x: r.x + ASK_BTN_PAD, y: r.y + Math.round((ASK_BTN_H - LINE_H) / 2) + TEXT_DY, rgba: INK,
        });
        if (i === saveAs.focus) dring(ops, r.x, r.y, r.w, r.h, INK, ASK_RING_W);
      }
    }

    const rc = env.win.draw(saveAs.fd, ops);
    if (rc < 0) {
      account.refusedDraws += 1;
      account.drawWhy = `win_draw (save as): ${env.std.errnoName(rc)}`;
      return rc;
    }
    account.saveAsDraws += 1;
    return 0;
  };

  /** Put a sentence under the fields and redraw. THE ONE ROUTE FROM A REFUSAL TO THE PICTURE, so
   *  the five callers that report one — a bad name, a blocked destination, an errno from the write,
   *  a refused `win_menu`, a close request arriving behind this dialog — cannot differ about where
   *  it goes. It refuses a closed dialog, which is what lets a caller report after a commit without
   *  testing whether the commit closed it. */
  const noteSaveAs = (line) => {
    if (!saveAs) return;
    saveAs.note = line;
    paintSaveAs();
  };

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
    /* THE FRAME IS THE SURFACE PLUS THE CHROME, and that sum is DERIVED rather than guessed.
     * `win_create` takes the FRAME's box and `win_surface` the client's, so asking for the same
     * numbers twice CSS-stretches a `SA_W` x `SA_H` backing store into a client box smaller by the
     * caption and the insets — 0.83 vertically at this dialog's size, one visibly squashed frame
     * on every ctrl-shift-S, and a hit test using `saveAs.w`/`h` against a box that is not those
     * numbers until the first `WEV_CLIENT` lands. `ask` adds a hand-chosen 20 and 40 for the same
     * reason; these come from `WIN_CAP_H`/`WIN_INSET`, which is where the frame's own cost is
     * defined (D37). (Found by a critic on this change.) */
    const d = env.win.create({
      title: `${NAME} — Save As`, owner: made.win,
      w: SA_W + WIN_INSET * 2, h: SA_H + WIN_CAP_H + WIN_INSET, x: SA_X, y: SA_Y,
    });
    if (typeof d === "number") return d;
    const r = env.win.setModal(d.fd, appModal ? WMODAL_APP : WMODAL_WINDOW, WMODE_BLOCKING);
    if (r < 0) {
      env.win.destroy(d.fd);
      return r;
    }
    /* SURFACED, ASKED FOR IN CSS NUMBERS, for `ask`'s reason verbatim: `WEV_CLIENT` is a program's
     * only route to the display's ratio and has not arrived yet, so the first frame is drawn at
     * `S = 1` and CSS-stretched until one geometry report crosses. */
    const got = env.win.surface(d.fd, SA_W, SA_H);
    if (got < 0) {
      env.win.destroy(d.fd);
      return got;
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
      S: 1, w: SA_W, h: SA_H,
      /* THE KEYBOARD STARTS ON NO BUTTON, which is the opposite of the close dialog's `focus: 0`
       * and is the field's own doing: this window opens with a name being typed, so a ring on
       * `Save` would claim Enter belongs to a button when it belongs to the field. Tab is what puts
       * it on one. */
      focus: -1, hover: -1, press: -1,
      note: "",
      typeAt: null,
      menu: null,
    };
    account.saveAs = d.win;
    account.saveAsOpened += 1;
    /* A REFUSED FIRST FRAME IS A REFUSED DIALOG, `ask`'s rule and its reason: returning 0 here
     * leaves a blocking window over the document with no name field in it, where Enter is a blind
     * write to a path the reader cannot see. */
    const drew = paintSaveAs();
    if (drew < 0) {
      env.win.destroy(saveAs.fd);
      saveAs = null;
      account.saveAs = 0;
      return drew;
    }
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
    /* SURFACE px AND NOT A CELL, which is what surfacing this dialog changed about the anchor.
     * `win_menu` takes the window's own unit (constraint 248) and `saveAs.typeAt` is now the type
     * FIELD's bottom-left corner, written by `paintSaveAs` from `saveAsBoxes` — so the popup opens
     * under the control it changes and moving the row moves it. */
    const rc = env.win.menu(saveAs.fd, saveAs.typeAt.x, saveAs.typeAt.y, rows);
    if (rc < 0) {
      account.refusedMenus += 1;
      noteSaveAs(`win_menu: ${env.std.errnoName(rc)}`);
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
      noteSaveAs(fault);
      return false;
    }
    const path = `${saveAs.dir}/${name}`;
    /* AND THE SAME REFUSAL REACHES SAVE AS, because the reader can type the name back. The dialog
     * stays up with the reason in it, which is `nameFault`'s shape above. */
    const blocked = destFault(path);
    if (blocked) {
      account.destRefusals += 1;
      noteSaveAs(`${path}: ${blocked}`);
      return false;
    }
    const r = commitSave(path);
    if (r < 0) {
      noteSaveAs(`${path}: ${noteSaveError(path, r)} — NOT saved`);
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

  /** THE QUESTION, and the DESTINATION under it. Two lines and not one, because they are two kinds
   *  of thing: the first is what a reader is being asked, the second is the path `Yes` writes to.
   *  A question that said "save and close" without saying where is an instruction a reader cannot
   *  check before they follow it, and `www/m22.html` asserts the path is on this surface. */
  const askQuestion = () => "Save changes before closing?";
  const askDestLine = (dest) => `->  ${dest}`;

  /** Whether the answer row was DRAWN, which is the one thing the hit test and the paint must agree
   *  on. False when the leftmost box has run off the left edge or the strip has no room — a window
   *  dragged below either is a window with no buttons, and a press in that empty space must answer
   *  nothing rather than the button that would have been there. */
  const askLive = (boxes) => dialog !== null
    && dialog.h > ASK_FOOT_H + ASK_BTN_H
    && boxes.length > 0 && boxes[0].x >= ASK_PAD;

  /**
   * THE CLOSE DIALOG, DRAWN.
   *
   * IT IS THE DOCUMENT'S OWN PANE: `PAPER` under the question, the status strip's `FOOT_FILL` plate
   * under a one-pixel `RULE` along the bottom, and `INK`/`INK_DIM` for the two lines. Not one new
   * colour and not one new typeface — the dialog a reader is answering and the window behind it are
   * the same surface, and that is the whole of this drawing.
   *
   * EVERY BUTTON IT DRAWS IS LIVE. The frame's minimize and maximize are drawn DISABLED in this
   * project rather than drawn and dead, and a row of answer buttons that only the keyboard could
   * reach would be the same defect with a reader's unsaved document behind it — so `buttonAt` is
   * wired to the same `ASK_ANSWERS` row each box is drawn from.
   *
   * THE ROW IS DROPPED WHOLE WHEN IT DOES NOT FIT, and the leftmost box's `x` is the test. A window
   * dragged narrower than its own buttons would otherwise draw them overlapping the question or
   * running off the left edge, and `askButtonBoxes` deliberately keeps answering for them — the hit
   * test must not claim a button the paint declined to draw, which is why `hit` is read through
   * `askLive` below and not through the boxes alone.
   */
  /**
   * THE DRAWING PRIMITIVES OF ONE SURFACED DIALOG, over that dialog's OWN scale.
   *
   * ONE DEFINITION AND TWO CALLERS, which is why it is a function rather than a block inside
   * `paintAsk`. Both dialogs are surfaced windows of their own with their own `WEV_CLIENT` ratio, so
   * a copy of these three closures would be two places that know what a CSS pixel is on a surface —
   * and they would stop agreeing the first time one of them was taught something about dpr.
   */
  const painterFor = (entry) => {
    const s = entry.S;
    const dpx = (v) => EDITOR_METRICS.toSurface(v, s);
    return {
      dpx,
      dfill: (ops, x, y, w, h, rgba) => ops.push({
        op: DL_FILL_RECT,
        a0: dpx(x), a1: dpx(y), a2: dpx(x + w) - dpx(x), a3: dpx(y + h) - dpx(y), a4: rgba,
      }),
      /* NO `DLT_ELLIPSIS` AND NO `maxWidth`, which is the opposite of what this program's own `text`
       * helper does and is the measured choice: the renderer does not implement either (see
       * `fitMono`). Every run here is cut to its box by `fitMono` BEFORE it is encoded, so the width
       * the program believes in is the width that is drawn. */
      dtext: (ops, str, { x, y, rgba }) => ops.push(...encodeTextRun(str, {
        x: dpx(x), y: dpx(y), size: dpx(TEXT_PX), rgba, flags: DLT_MONO,
      })),
      dring: (ops, x, y, w, h, rgba, width) => ops.push({
        op: DL_STROKE_RECT,
        a0: dpx(x), a1: dpx(y), a2: dpx(x + w) - dpx(x), a3: dpx(y + h) - dpx(y),
        a4: rgba, a5: width,
      }),
    };
  };

  const paintAsk = () => {
    /* AN ERRNO AND NOT `false`, because the caller tests `< 0`: a boolean here read as success and
     * `ask` would have returned 0 for a dialog it never drew. -EINVAL is what "there is no dialog to
     * draw" is — the call named no window. */
    if (!dialog) return -EINVAL;
    const { dfill, dtext, dring } = painterFor(dialog);

    const w = dialog.w;
    const h = dialog.h;
    const ops = [{ op: DL_CLEAR, a0: PAPER }];
    const inner = Math.max(1, w - ASK_PAD * 2);
    dtext(ops, fitMono(askQuestion(), inner), {
      x: ASK_PAD, y: ASK_PAD + TEXT_DY, rgba: INK,
    });
    dtext(ops, fitMono(askDestLine(savePath), inner), {
      x: ASK_PAD, y: ASK_PAD + LINE_H * 2 + TEXT_DY, rgba: INK_DIM,
    });

    if (h > ASK_FOOT_H) {
      dfill(ops, 0, h - ASK_FOOT_H, w, ASK_FOOT_H, FOOT_FILL);
      dfill(ops, 0, h - ASK_FOOT_H, w, 1, RULE);
    }
    const boxes = askButtonBoxes(w, h);
    if (askLive(boxes)) {
      for (let i = 0; i < ASK_ANSWERS.length; i += 1) {
        const r = boxes[i];
        const row = ASK_ANSWERS[i];
        /**
         * THREE STATES AND THREE TONES ALREADY IN THIS FILE: the face is `RULE`, a pressed or
         * hovered face is the scroll thumb's `BAR_THUMB` — one step brighter, which is what a
         * surface under a hand looks like — and the keyboard's button keeps the face it had and
         * takes a near-white ring. The ring is a RING and not a fourth fill because "the keyboard is
         * here" and "the pointer is here" are two facts a reader must be able to see at once.
         *
         * A LIVE PRESS OWNS THE ROW, AND THE HOVER STOPS BEING DRAWN WHILE ONE IS HELD. The two
         * fields are written independently, so a press on `Yes` dragged onto `No` lit BOTH and the
         * reader could not tell which button — if either — the release would take. While a press is
         * held, only the pressed button lights and only while the hand is still on it, which is
         * exactly the condition the release answers on (`pressed === hit`). So the picture now
         * states what letting go will do.
         */
        const held = dialog.press >= 0;
        const lit = held
          ? (i === dialog.press && i === dialog.hover)
          : i === dialog.hover;
        dfill(ops, r.x, r.y, r.w, r.h, lit ? BAR_THUMB : RULE);
        dtext(ops, row.label, {
          x: r.x + ASK_BTN_PAD, y: r.y + Math.round((ASK_BTN_H - LINE_H) / 2) + TEXT_DY,
          rgba: INK,
        });
        /* THE ACCELERATOR'S UNDERLINE, one cell wide under its own letter. `accel` is -1 for
         * `Cancel`, which has none: Esc is not a letter, and underlining a `C` that does nothing
         * would be the live-looking mark this drawing exists to avoid. */
        if (row.accel >= 0) {
          const cellCss = TEXT_PX * MONO_ADVANCE_PER_PX;
          dfill(ops, r.x + ASK_BTN_PAD + row.accel * cellCss,
            r.y + Math.round((ASK_BTN_H - LINE_H) / 2) + TEXT_DY + TEXT_PX + 1, cellCss, 1, INK);
        }
        if (i === dialog.focus) dring(ops, r.x, r.y, r.w, r.h, INK, ASK_RING_W);
      }
    }

    /* THE ERRNO AND NOT A BOOLEAN, because `ask` reports it to the reader by name: a dialog that
     * could not be drawn must say WHICH refusal it was, and a `false` collapses every one of them
     * into "it did not work". */
    const rc = env.win.draw(dialog.fd, ops);
    if (rc < 0) {
      account.refusedDraws += 1;
      account.drawWhy = `win_draw (dialog): ${env.std.errnoName(rc)}`;
      return rc;
    }
    account.askDraws += 1;
    return 0;
  };

  /**
   * Open the dialog, owned by the editor, BLOCKING at the chosen scope. The three calls are
   * separate on purpose and IN THIS ORDER: `win_create` names the owner, `win_set` sets the
   * modality — so a window is never modal for an instant before its owner is known — and
   * `win_surface` comes last, because a surface on a window whose modality has not been set yet is a
   * window that can be drawn into and clicked through for that instant.
   *
   * A REFUSED SURFACE TAKES THE DIALOG WITH IT, and the editor then has no way to ask. The question
   * is the whole point of the close being a request, so a dialog that could not be drawn is
   * reported by errno rather than left up as an empty frame a reader cannot read or answer.
   */
  const ask = () => {
    const d = env.win.create({
      title: "Save changes?", owner: made.win,
      w: ASK_W + 20, h: ASK_H + 40, x: 150, y: 120,
    });
    if (typeof d === "number") return d;
    const scope = appModal ? WMODAL_APP : WMODAL_WINDOW;
    const r = env.win.setModal(d.fd, scope, WMODE_BLOCKING);
    if (r < 0) {
      env.win.destroy(d.fd);
      return r;
    }
    /* ASKED FOR IN CSS NUMBERS, for the document surface's reason: `WEV_CLIENT` is a program's only
     * route to the display's ratio and it has not arrived yet, so the first frame is drawn at
     * `S = 1` and CSS-stretched until one geometry report crosses. */
    const got = env.win.surface(d.fd, ASK_W, ASK_H);
    if (got < 0) {
      env.win.destroy(d.fd);
      return got;
    }
    dialog = {
      fd: d.fd, win: d.win,
      S: 1, w: ASK_W, h: ASK_H,
      focus: 0, hover: -1, press: -1,
    };
    account.dialog = d.win;
    /* THE FIRST FRAME IS PART OF OPENING IT, AND A REFUSED ONE IS A REFUSED DIALOG. The docstring
     * above promises an errno rather than an empty frame, and returning 0 here on a refused
     * `win_draw` would leave exactly that: an app-modal window over the document carrying no
     * question, no destination and no buttons, where `y` and `n` are a blind write. `drawWhy`
     * already names the errno; this is what acts on it. */
    const drew = paintAsk();
    if (drew < 0) {
      env.win.destroy(dialog.fd);
      dialog = null;
      account.dialog = 0;
      return drew;
    }
    return 0;
  };

  /**
   * ANSWER THE DIALOG, AND IT IS ONE IMPLEMENTATION FOR THE KEY AND FOR THE CLICK.
   *
   * THE KEYBOARD AND THE POINTER MUST NOT BE TWO ANSWERS. `y` and a press on `Yes` are the same
   * instruction, and writing them twice is how one of them comes to close a window the other saved
   * first. So this is the only place the three verbs live, and the two routes into it carry nothing
   * but the row's own `key`.
   *
   * IT RETURNS A WORD AND NOT A BOOLEAN, because the caller must distinguish three outcomes and only
   * the event loop may perform the one that ends it:
   *
   *   `ASK_CLOSED`  the editor is gone. The loop MUST break.
   *   `ASK_STAYED`  the dialog is gone and the editor is still here; the document owes a repaint.
   *   `""`          nothing was answered — an unknown key.
   *
   * `Yes` SAVES BEFORE IT CLOSES, AND DOES NOT CLOSE IF THE SAVE REFUSED. That is this dialog's
   * whole point: the close was asked for, the bytes did not reach the file, and a window that went
   * away anyway would be the dishonest success with the reader's work attached. The errno is
   * already in the status strip by name, which is why the dialog goes and the editor stays.
   */
  const ASK_CLOSED = "closed";
  const ASK_STAYED = "stayed";
  const answerAsk = (key) => {
    if (!dialog) return "";
    if (key === "y" || key === "n") {
      if (key === "y" && !saveNow()) {
        env.win.destroy(dialog.fd);
        dialog = null;
        account.refusals += 1;
        return ASK_STAYED;
      }
      // DESTROYING THE OWNER TAKES THE DIALOG WITH IT (the destroy cascade), so this is one call
      // and the ids it returns say both went.
      const ids = env.win.destroy(made.fd);
      account.destroyed = Array.isArray(ids) ? ids : [];
      account.why = key === "y" ? "saved and closed" : "closed without saving";
      dialog = null;
      return ASK_CLOSED;
    }
    if (key === "esc") {
      // ESC AND `Cancel`: THE REFUSAL. The dialog goes, the editor stays, and the close that was
      // asked for did not happen.
      env.win.destroy(dialog.fd);
      dialog = null;
      account.refusals += 1;
      report = "[still editing]";
      return ASK_STAYED;
    }
    return "";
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

  /**
   * RE-READ THE SETTING AND REBIND. Answers whether the scheme actually CHANGED.
   *
   * THE ANSWER IS WHAT STOPS A REPAINT PER SIGNAL. A signal says "something may have changed", not
   * "the scheme changed" — `SIGUSR1` is a general-purpose signal and anything may send one — so the
   * caller repaints on a changed scheme and does nothing on an unchanged one.
   *
   * THE REFUSAL IS RECORDED AND NOT DRAWN. A setting file that cannot be read leaves the reader on
   * whatever they already had, which is the only non-destructive answer; `account.schemeWhy` is
   * where a check reads what happened, since a program cannot report a colour it did not draw.
   */
  const applyScheme = () => {
    const got = env.std.readScheme(env, schemePath);
    account.schemeWhy = got.why;
    account.schemeFromFile = got.fromFile;
    if (got.scheme === scheme) return false;
    scheme = got.scheme;
    account.scheme = scheme;
    bindPalette(scheme, prefersDark);
    return true;
  };

  /* ARMED BEFORE THE FIRST READ, so a switch thrown between them is not lost: with the order
   * reversed, a `color-scheme dark` landing in that window would set no bit on a process whose
   * disposition was still `SIG_DFL`, and `SIGUSR1` is absent from `FATAL_DEFAULT` — so the signal
   * would be DISCARDED at the next syscall entry and this window would stay light until something
   * else woke it. */
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();

  ensureVisible();
  paint();

  /**
   * The clock the deadline is measured against.
   *
   * SET HERE AND NOT AT `t0`, constraint 239's second paragraph: everything above this line — the
   * window, the surface, the advance table, the file — is the editor STARTING and not the editor
   * idling, and none of it produces a wake. Measured against `t0` a `--ceiling 2000` editor exits
   * before its own window is drawn.
   *
   * `t0` stays, and is a different reading: it is the whole lifetime and `account.ms` is its only
   * consumer.
   */
  let lastWake = performance.now();

  for (;;) {
    // SINCE THE LAST WAKE, not since the start: see `CEILING_MS`.
    if (performance.now() - lastWake > ceiling) {
      account.why = `idle for ${ceiling} ms with the document still open`;
      break;
    }
    account.polls += 1;
    /* NOT WRAPPED IN `unInterrupted`, AND THAT IS THE WHOLE MECHANISM. A pending signal answers
     * -EINTR WITHOUT ISSUING THE CALL and clears the bit, so `unInterrupted`'s retry — correct for
     * a FIRST syscall, which is what constraint 325 is about — makes the second call succeed and
     * the loop never learns a signal arrived. Measured: with the wrapper in place a `SIGUSR1` from
     * `color-scheme` reached this process and changed nothing. A poll inside a loop is exactly
     * where POSIX expects -EINTR to be a normal wake, so it is handled here instead. */
    const r = env.tty.poll(windows(), POLL_MS);
    if (typeof r === "number") {
      if (r === -EINTR) {
        // THE ONE THING A SIGNAL MEANS TO THIS PROGRAM. `applyScheme` answers whether the setting
        // actually changed, so an unrelated signal costs a file read and NOT a repaint.
        if (applyScheme()) { account.schemeReloads += 1; paint(); }
        continue;
      }
      account.why = `poll: ${env.std.errnoName(r)}`;
      break;
    }
    /* THE WAKE, AND IT IS THE WHOLE FIX. `nready` is the kernel's own count of ready descriptors
     * (`src/libos/syscall.mjs`), so this is not a second definition of readiness derived from
     * `r.fds` below. A timeout expiring with nothing ready leaves it alone, which is what makes the
     * deadline reachable at all.
     *
     * EVERY ready descriptor counts and not only a key: a pointer, a resize, a menu pick and a
     * close request all reach this program through the same ring, and a reader dragging a scrollbar
     * for half an hour is as present as one typing. Whether a person is THERE and whether a program
     * may ACT on a record are different questions (`WinMgr.noteInput`'s own rule), and this is the
     * first of the two. A -EINTR is deliberately NOT a wake: `color-scheme` is another process. */
    if (r.nready > 0) {
      account.wakes += 1;
      lastWake = performance.now();
    }
    let repaint = false;
    /* THE DIALOG'S OWN REPAINT FLAG, and it is a SECOND flag rather than a second call per change
     * for `repaint`'s reason: a drained batch of pointer moves changes the hovered button at most a
     * few times, but it is the batch and not the record that owes a frame. The two cannot be one
     * flag — they are two surfaces, and a hover on the dialog must not redraw the document. */
    let askRepaint = false;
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
      /* AND THE SAME COLLAPSE FOR THE DIALOG'S BATCH, because it is a surfaced window too and
       * `win_surface` costs it the same rebuilt canvas. Two calls and not one: the two windows'
       * batches arrive on two fds, so one `lastClientEvent` over both would hand a dialog the
       * document's box. */
      const askClient = isDialog ? env.std.lastClientEvent(evs) : null;
      const saveAsClient = isSaveAs ? env.std.lastClientEvent(evs) : null;
      for (const ev of evs) {
        /**
         * THE DIALOG CAN GO MID-BATCH, AND `isDialog` IS A BOOLEAN TAKEN BEFORE THE FIRST EVENT.
         *
         * `answerAsk` SETS `dialog` TO NULL, and the rest of the drained batch still arrives: a
         * release is normally followed by at least one move, so a press on `Cancel` answered the
         * dialog and then the trailing move read `dialog.S` on null. The exception escapes `run`,
         * which kills the process — so the answer that MEANS "keep editing" destroyed the editor
         * and the unsaved document with it, which is the exact failure this dialog exists to
         * prevent. The keyboard half had the same shape: Esc then Tab in one batch reached
         * `dialog.focus`.
         *
         * ONE GUARD AND NOT A TEST AT EVERY DEREFERENCE. `answerAsk` already refuses a null
         * `dialog`; what was missing is that the BRANCHES kept being entered. Past this line
         * `isDialog` implies `dialog !== null`, which is what every branch below already assumed.
         * It MUST NOT fall through instead — an event on the dialog's fd reaching the document's
         * own handlers would answer a close request by asking a second time.
         */
        if (isDialog && !dialog) continue;
        /* THE SAME SHAPE ON THE OTHER DIALOG, and it was reachable by the same route. `closeSaveAs`
         * sets `saveAs` to null, and the branches below kept being entered on the rest of the
         * drained batch — Esc followed by a `WEV_ITEM` from the type menu reads `saveAs.menu` on
         * null, and a press on its Cancel reads `saveAs.S`. One guard, for the reason the comment
         * above gives: past this line `isSaveAs` implies `saveAs !== null`. */
        if (isSaveAs && !saveAs) continue;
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
          /* THE DIALOG REFITS ITS OWN SURFACE, and nothing about the document's. Its box and its
           * ratio are its own — see `dialog`'s docstring — so this branch reads `askClient` and
           * writes only `dialog`, and `frozenSurface` is honoured here too because the control is
           * about this program's surfaces and not about one of them. */
          if (isDialog) {
            if (ev !== askClient || frozenSurface) continue;
            const fit = env.std.resurface(env, dialog.fd, ev);
            if (fit.errno) {
              account.refusedSurfaces += 1;
              account.surfaceWhy = `win_surface (dialog): ${env.std.errnoName(fit.errno)}`;
              continue;
            }
            account.askResurfaces += 1;
            dialog.S = fit.dpr;
            dialog.w = fit.w / fit.dpr;
            dialog.h = fit.h / fit.dpr;
            askRepaint = true;
            continue;
          }
          /* AND THE SAME FOR THE SAVE AS DIALOG, on its OWN collapsed event. Three windows and
           * three `lastClientEvent` calls: one collapse over all three fds would hand one window
           * another's box, which is the defect the document/dialog pair's comment already names. */
          if (isSaveAs) {
            if (ev !== saveAsClient || frozenSurface) continue;
            const fit = env.std.resurface(env, saveAs.fd, ev);
            if (fit.errno) {
              account.refusedSurfaces += 1;
              account.surfaceWhy = `win_surface (save as): ${env.std.errnoName(fit.errno)}`;
              continue;
            }
            account.saveAsResurfaces += 1;
            saveAs.S = fit.dpr;
            saveAs.w = fit.w / fit.dpr;
            saveAs.h = fit.h / fit.dpr;
            paintSaveAs();
            continue;
          }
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
          /**
           * ---- A PRESS ON AN ANSWER BUTTON ------------------------------------------------------
           *
           * THE CLICK IS A DOWN AND AN UP OVER THE SAME BUTTON, which is every toolkit's rule and
           * is the one that lets a reader change their mind: a press on `Yes` dragged off it and
           * released answers NOTHING. With an unsaved document behind the dialog that is not a
           * nicety — the down is where a hand commits, and a program that answered on the down
           * alone would destroy the editor from a mis-aimed press with no way back.
           *
           * A LEAVE CARRIES NO POSITION (`a`/`b` are 0 and a program MUST NOT hit-test them,
           * constraint 304), so it CLEARS the hover rather than being hit-tested. It does NOT clear
           * `press`: the host holds a pointer capture, so a press dragged outside the canvas keeps
           * arriving and the up is what decides.
           */
          if (isDialog) {
            account.askPointers += 1;
            if (ev.mods & WPTR_LEAVE) {
              if (dialog.hover !== -1) { dialog.hover = -1; askRepaint = true; }
              continue;
            }
            const at = env.std.cssPointAt(ev, dialog.S);
            const boxes = askButtonBoxes(dialog.w, dialog.h);
            const hit = askLive(boxes) ? buttonAt(boxes, at.x, at.y) : -1;
            if (ev.mods & WPTR_MOVE) {
              if (hit !== dialog.hover) { dialog.hover = hit; askRepaint = true; }
              continue;
            }
            if (ev.mods & WPTR_DOWN) {
              /**
               * THE PRIMARY BUTTON ARMS IT AND NOTHING ELSE DOES.
               *
               * A RIGHT PRESS TRAVELS AS AN ORDINARY DOWN RECORD (`src/wm/winhost.mjs`
               * `#wirePointer`: `c` carries `event.buttons`, and there is no second event type), and
               * `pointerup` sends the matching up unconditionally — so without this test a
               * right-click on `No` was `pressed === hit` and ran `answerAsk("n")`, destroying the
               * editor and the unsaved document from a gesture that everywhere else in this shell
               * asks for a MENU. `src/bin/files.mjs`'s `BTN_RIGHT` test is the same guard at the
               * same door.
               *
               * TESTED ON THE DOWN AND NOT ON THE UP, because `event.buttons` on a release reports
               * what is STILL held — zero for a plain click — so the up has no button to require.
               * The down is where a hand commits, which is what makes it the right record for this.
               */
              if (!(pointerAt(ev).buttons & BTN_PRIMARY)) {
                account.askNonPrimary += 1;
                continue;
              }
              /* THE PRESS MOVES THE KEYBOARD TOO, so Enter afterwards answers the button under the
               * hand rather than the one that opened focused. A press on no button leaves both the
               * focus and the ring where they were: the dialog must not end up with no default. */
              if (!askLive(boxes)) account.askRowDropped += 1;
              dialog.press = hit;
              dialog.hover = hit;
              if (hit >= 0) dialog.focus = hit;
              askRepaint = true;
              continue;
            }
            if (ev.mods & WPTR_UP) {
              const pressed = dialog.press;
              dialog.press = -1;
              askRepaint = true;
              if (pressed >= 0 && pressed === hit) {
                account.askClicks += 1;
                const verdict = answerAsk(ASK_ANSWERS[pressed].key);
                if (verdict === ASK_CLOSED) break;
                if (verdict === ASK_STAYED) { repaint = true; askRepaint = false; }
              }
              continue;
            }
            continue;
          }
          /**
           * ---- A PRESS IN THE SAVE AS DIALOG ------------------------------------------------
           *
           * THE SAME DOWN-AND-UP RULE AS THE CLOSE DIALOG and for a weaker but still real version
           * of its reason: `Save` writes a file, so a mis-aimed press a reader drags off must
           * answer nothing. The code is NOT shared with the branch above, and that is a decision —
           * the two dialogs answer different things (`answerAsk`'s three verdicts against a save, a
           * cancel and a popup), so a merged branch would need a parameter telling the cases apart,
           * which is this repo's own test for when not to merge.
           *
           * THREE TARGETS AND NOT TWO: the two buttons, and the type field, which is a control
           * because `win_menu` needs a press to raise a popup from. `SA_HIT_TYPE` sits below
           * `buttonAt`'s `-1` so the two spaces never collide.
           */
          if (isSaveAs) {
            account.saveAsPointers += 1;
            if (ev.mods & WPTR_LEAVE) {
              /* A LEAVE CARRIES NO POSITION (constraint 304), so it CLEARS the hover and is never
               * hit-tested. It does NOT clear `press`: the host holds a pointer capture, so a press
               * dragged off the canvas keeps arriving and the up is what decides. */
              if (saveAs.hover !== -1) { saveAs.hover = -1; paintSaveAs(); }
              continue;
            }
            const at = env.std.cssPointAt(ev, saveAs.S);
            const btns = saveAsButtonBoxes(saveAs.w, saveAs.h);
            const box = saveAsBoxes(saveAs.w, saveAs.h);
            const onBtn = saveAsLive(btns) ? buttonAt(btns, at.x, at.y) : -1;
            const hit = onBtn >= 0 ? onBtn : (inBox(box.type, at.x, at.y) ? SA_HIT_TYPE : -1);
            if (ev.mods & WPTR_MOVE) {
              if (hit !== saveAs.hover) { saveAs.hover = hit; paintSaveAs(); }
              continue;
            }
            if (ev.mods & WPTR_DOWN) {
              /* THE PRIMARY BUTTON ONLY, for the close dialog's measured reason: a right press
               * travels as an ordinary `WPTR_DOWN` with its button in `buttons`, so without this a
               * right-click on `Save` wrote a file from the gesture that everywhere else in this
               * shell asks for a menu. Tested on the DOWN, because `event.buttons` on a release
               * reports what is still held. */
              if (!(pointerAt(ev).buttons & BTN_PRIMARY)) {
                account.saveAsNonPrimary += 1;
                continue;
              }
              if (!saveAsLive(btns)) account.saveAsRowDropped += 1;
              saveAs.press = hit;
              saveAs.hover = hit;
              /* A PRESS ON A BUTTON MOVES THE RING ONTO IT, and a press anywhere else TAKES THE
               * RING OFF — back to the name field, which is where the keyboard belongs by default
               * (see `focus: -1` in `openSaveAs`). A press in the field must not leave Enter
               * pointing at a button the reader has looked away from. */
              saveAs.focus = onBtn >= 0 ? onBtn : -1;
              paintSaveAs();
              continue;
            }
            if (ev.mods & WPTR_UP) {
              const pressed = saveAs.press;
              saveAs.press = -1;
              if (pressed >= 0 && pressed === hit) {
                account.saveAsClicks += 1;
                if (SA_ANSWERS[pressed].key === "esc") {
                  closeSaveAs();
                  account.saveAsCancels += 1;
                  continue;
                }
                if (commitSaveAs()) repaint = true;
                /* `commitSaveAs` CLOSES THE DIALOG ON SUCCESS, so the repaint below must not run
                 * over a null — `noteSaveAs` and `paintSaveAs` both refuse one, which is what makes
                 * this safe rather than ordered. */
                if (saveAs) paintSaveAs();
                continue;
              }
              if (pressed === SA_HIT_TYPE && hit === SA_HIT_TYPE) {
                account.saveAsClicks += 1;
                raiseTypeMenu();
                continue;
              }
              paintSaveAs();
              continue;
            }
            continue;
          }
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
            /* The X on the dialog is a cancel, which is the same answer as Esc and as the `Cancel`
             * button — so it goes through `answerAsk` and not through a fourth copy of the refusal.
             * It cannot close the editor, so the verdict needs no test. */
            if (answerAsk("esc") === ASK_STAYED) { repaint = true; askRepaint = false; }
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
            noteSaveAs("finish or cancel this Save As first.");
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
          paintSaveAs();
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
        /**
         * ---- THE DIALOG'S KEYBOARD ---------------------------------------------------------
         *
         * THREE ACCELERATORS AND A TRAVERSAL, and the two are not the same kind of thing. `y`, `n`
         * and Esc answer the dialog from anywhere in it and are what `www/m9.html` and
         * `www/m22.html` type; Tab and the arrows move the RING, and Enter answers whichever button
         * it is on. A reader who has never seen the underlines can still work it with Tab.
         *
         * EVERY ONE OF THEM GOES THROUGH `answerAsk`, so the keyboard cannot answer differently
         * from the pointer. Tab is in the BYTE space (9) and the arrows are KEYSYMS, which is the
         * ABI's split and not a preference (constraint 299) — so the traversal is read out of both
         * halves and the accelerators out of the byte half alone.
         */
        if (isDialog) {
          const moveFocus = (by) => {
            const n = ASK_ANSWERS.length;
            dialog.focus = ((dialog.focus + by) % n + n) % n;
            account.askFocusMoves += 1;
            askRepaint = true;
          };
          if (bytes.length === 0) {
            /* LEFT AND RIGHT WRAP, because the row is a ring of three and a traversal that stopped
             * at the ends would make `Yes` unreachable from `Cancel` by one key. UP and DOWN are
             * NOT bound: there is one row, so a vertical key here has nothing to mean. */
            if (sym === WKEY_LEFT) { moveFocus(-1); continue; }
            if (sym === WKEY_RIGHT) { moveFocus(1); continue; }
            continue;
          }
          const b0 = bytes[0];
          /* SHIFT+TAB GOES BACKWARDS and is read off the record's own modifier: `bytesForKey`
           * spells both Tab and Shift+Tab as 9, so the direction is in `mods` and nowhere else. */
          if (b0 === KEY_TAB) { moveFocus(ev.mods & WMOD_SHIFT ? -1 : 1); continue; }
          const ch = String.fromCharCode(b0);
          /* WHICH ANSWER THIS KEY IS: the row's own `key` for `y` and `n`, Esc for `Cancel`, and
           * the FOCUSED row for Enter. Read out of `ASK_ANSWERS` rather than switched on, so the
           * drawn label, the underline and the key are one list. */
          const key = b0 === KEY_ENTER ? ASK_ANSWERS[dialog.focus].key
            : (b0 === KEY_ESCAPE ? "esc"
              : (ASK_ANSWERS.some((a) => a.key === ch) ? ch : ""));
          if (key === "") continue;
          account.askKeys += 1;
          const verdict = answerAsk(key);
          if (verdict === ASK_CLOSED) break;
          if (verdict === ASK_STAYED) { repaint = true; askRepaint = false; }
          continue;
        }
        if (isSaveAs) {
          /* THE NAME FIELD TAKES ALL OF THE KEYBOARD, which is `src/bin/files.mjs`'s rename box
           * rule: Enter commits, Esc abandons, Backspace deletes and a printable byte is typed.
           * Everything else is swallowed rather than passed through, because a ctrl-S that reached
           * the editor from here would save to the path this dialog is in the middle of changing. */
          if (bytes.length === 0) {
            /* A KEY THAT IS NOT BYTES, which is the keysym space — and the only ones this dialog
             * answers are the two that move the ring. `WKEY_TAB` is not among them: Tab IS bytes
             * (constraint 299, `bytesForKey` spells it 9), so it arrives through the branch
             * below. */
            /* `sym` IS THE OUTER ONE — `keysymOf(ev)` — AND MUST NOT BE SHADOWED. A local
             * `const sym = ev.a | 0` read the BYTE COUNT: `keysymOf` returns 0 unless `ev.a` is 0
             * and puts the symbol in `ev.c` (`src/abi.mjs`), and this branch is only entered when
             * `keyBytesOf` came back empty — so `ev.a` is 0 here by construction, `step` was always
             * 0, and Left/Right moved the ring NOWHERE. Nothing threw and nothing drew wrong; the
             * two arrow keys were simply inert, where the close dialog's identical pair works. */
            const step = sym === WKEY_LEFT ? -1 : (sym === WKEY_RIGHT ? 1 : 0);
            if (step === 0 || saveAs.focus < 0) continue;
            saveAs.focus = (saveAs.focus + step + SA_ANSWERS.length) % SA_ANSWERS.length;
            account.saveAsFocusMoves += 1;
            paintSaveAs();
            continue;
          }
          const field = bytes[0];
          /* ENTER BELONGS TO THE FIELD UNTIL THE RING IS ON A BUTTON, and then it belongs to the
           * button. That is what `focus: -1` buys: a reader who never pressed Tab gets the field's
           * Enter, which is this dialog's whole purpose, and a reader who tabbed to `Cancel` gets
           * the button they are looking at rather than a save. */
          if (field === KEY_ENTER) {
            if (saveAs.focus >= 0 && SA_ANSWERS[saveAs.focus].key === "esc") {
              closeSaveAs();
              account.saveAsCancels += 1;
              continue;
            }
            if (commitSaveAs()) repaint = true;
            continue;
          }
          if (field === KEY_CTRL_T) { raiseTypeMenu(); continue; }
          if (field === KEY_ESCAPE) {
            closeSaveAs();
            account.saveAsCancels += 1;
            continue;
          }
          /* TAB MOVES THE RING ONTO THE BUTTONS AND ROUND THEM, and Shift+Tab the other way. It
           * does NOT type: Tab is bytes here (9), so without this branch it would fall through to
           * the printable test — 9 is below `PRINTABLE_LO`, so it was silently swallowed, which is
           * a dialog whose buttons no keyboard can reach. */
          if (field === KEY_TAB) {
            const back = (ev.mods | 0) & WMOD_SHIFT;
            const n = SA_ANSWERS.length;
            saveAs.focus = saveAs.focus < 0
              ? (back ? n - 1 : 0)
              : (saveAs.focus + (back ? -1 : 1) + n) % n;
            account.saveAsFocusMoves += 1;
            paintSaveAs();
            continue;
          }
          if (field === KEY_BACKSPACE) {
            if (saveAs.stem.length > 0) {
              saveAs.stem = dropLast(saveAs.stem);
              /* A REPAINT AND NOT `\b` space `\b`. That sequence was the text widget's erase — it
               * overwrites at the cursor, so the space cleared the cell and the second `\b` put the
               * cursor back on it — and a surface has no cursor to move. The field is redrawn from
               * `stem`, which is the only reading of it either way. */
              paintSaveAs();
            }
            continue;
          }
          if (field >= PRINTABLE_LO) {
            saveAs.stem += env.std.text(bytes);
            paintSaveAs();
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
    /* ONE DIALOG FRAME PER DRAINED BATCH, and the `dialog` test is not redundant with the flag: an
     * answer that destroyed the window sets `askRepaint` on its way through `answerAsk`'s caller,
     * and a draw on a destroyed fd is -EHOSTGONE counted as a refused draw. */
    if (askRepaint && dialog) paintAsk();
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
