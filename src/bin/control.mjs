// `control`: the control panel. TWO PAGES — Appearance and Screen saver — and it is a window over
// `color-scheme` and `screensaver`, not a second implementation of either.
//
// WHAT A CONTROL PANEL IS FOR HERE, given a terminal command and a tray switch already exist: it is
// the only one of the three that can show a reader WHICH scheme is current and WHAT the third
// choice is. A tray row has one press and so can only toggle (`src/bin/desktop.mjs` carries why
// `auto` is not on it); `color-scheme` with no argument prints the answer but a reader has to know
// the command. A radio list is the shape that answers "what are my options" and "which am I in" at
// once, which is why Windows 7 has a Personalization page at all.
//
// IT SPAWNS AND WRITES NOTHING, WHICH IS NOW TRUE OF TWO SETTINGS. `std.writeScheme` and
// `std.writeSaver` have exactly one caller each for one reason: whoever writes a setting file must
// also signal every live process, and a second writer is a second place for that pairing to come
// apart. So this program's whole effect is an argv — the same argv a reader could type — and
// `--no-spawn` is the control that shows it.
//
// THE TAB STRIP EXISTS BECAUSE THERE IS A SECOND PAGE, AND NOT BEFORE. This file said "there is no
// second page and no page list" and refused to build the strip, on the grounds that chrome over one
// tab stands in for a decision nobody had made. The decision has now been made — the owner asked for
// the screen saver's timings HERE — so the strip arrives with the page that needs it, which is the
// order that rule was written to produce.
//
// A TIMING IS A NUMBER AND THE PANEL HAS NO NUMBER FIELD, so a saver row is a DROPDOWN: a press or
// Enter raises `win_menu` over the value, the kernel draws the popup from the rows this hands it,
// and the pick comes back as a `WEV_ITEM`. There is no text input and no slider in this display
// list — a radio mark is already two rectangles for want of a path op — and a process MUST NOT paint
// its own popup, `.window-body` being `overflow: hidden` (constraint 308). `src/bin/editor.mjs`'s
// Save As type menu is the same control.
//
// THIS FILE ARGUED AGAINST THE DROPDOWN AND THE ARGUMENT WAS WRONG ABOUT ITS OWN SUBJECT. It read
// "`win_menu` would put the popup in the kernel for a two-item choice" — but the choice is not two
// items, it is eight and six, and the kernel is where a popup belongs here by construction. The
// owner asked for a dropdown and the paragraph is replaced rather than left to read as current.
//
// LEFT AND RIGHT STILL MOVE THE VALUE WITHOUT OPENING ANYTHING, which is what a Windows combo box
// does when it is closed and is the whole keyboard route: the popup is the page's and takes a
// pointer, so a panel whose only path to a timing was the dropdown would be a settings page a
// keyboard cannot reach.

import {
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT,
  DLT_BOLD, DLT_MONO, encodeTextRun,
  POLLIN, POLLHUP, POLLERR, POLLNVAL,
  EINTR, EHOSTGONE,
  WEV_KEY, WEV_POINTER, WEV_CLOSE, WEV_DESTROYED, WEV_CLIENT, WEV_ITEM,
  WPTR_DOWN, WPTR_LEAVE, pointerAt, itemAt, WITEM_CONTEXT,
  WKEY_UP, WKEY_DOWN, WKEY_LEFT, WKEY_RIGHT, WKEY_HOME, WKEY_END, keysymOf, keyBytesOf,
  SIGUSR1, SIG_HANDLE,
  SCHEME_DEFAULT, SCHEME_LIGHT, SCHEME_DARK, SCHEME_NO_PREFERENCE, SCHEME_NAME,
  SAVER_SLEEP_AFTER_S, SAVER_WAKE_AFTER_S,
  paletteFor, advanceWidth,
  IDLE_CEILING_MS,
} from "/src/abi.mjs";

/** The PRIMARY button in a `WEV_POINTER`'s `c`, which carries the browser's `event.buttons` mask
 *  verbatim (`pointerAt`). Named here for `src/bin/files.mjs`' `BTN_RIGHT`'s reason: the ABI has no
 *  `WPTR_*` bit for a button, because the mask is already in the record and a second spelling of it
 *  would be two fields that can disagree. */
const BTN_LEFT = 1;

const NAME = "control";

/** The program every switch goes through. Named once; the argv is built from `SCHEME_NAME`, so
 *  there is no second spelling of a scheme word in this file. */
const SCHEME_PROG = "color-scheme";
/** And the program every timing goes through, which is the saver itself — it owns the setting, so it
 *  is the one writer and the one broadcaster of it (`src/bin/screensaver.mjs`' header). */
const SAVER_PROG = "screensaver";
const BIN_DIR = "/usr/bin";

/**
 * THE CHOICES, IN THE ORDER A READER READS THEM: the two that are a decision, then the one that
 * defers. The same order `color-scheme --help` lists, and for the same reason — `SCHEME_NAME` is the
 * ABI's mapping and this is its PRESENTATION, which is a different fact.
 *
 * A TITLE AND NOTHING ELSE, by instruction. Each row carried a reason line under its title and they
 * are removed: three words a reader already understands do not need a sentence each, and the one
 * that genuinely needs explaining — `Automatic` resolves against a `prefersDark` only the PAGE can
 * read, so window frames follow the browser while program interiors stay light — is documented
 * where a reader goes looking for it, in `src/doc/control.txt`, rather than printed on a control.
 */
const CHOICES = Object.freeze([
  Object.freeze({ scheme: SCHEME_LIGHT, title: "Light" }),
  Object.freeze({ scheme: SCHEME_DARK, title: "Dark" }),
  Object.freeze({ scheme: SCHEME_NO_PREFERENCE, title: "Automatic" }),
]);

/**
 * THE SCREEN SAVER'S TWO TIMINGS, each with the options its dropdown offers.
 *
 * THE OPTIONS ARE A LIST AND NOT A RANGE, because `SAVER_SLEEP_MAX_S` is a day and no control here
 * can express 86,400 values: there is no text field and no slider in this display list. The list is
 * coarse where a reader stops caring — a minute matters between 20 s and 60 s and not between
 * 10 min and 11 min — which is the same list Windows 7's own Screen Saver page offered, for the same
 * reason.
 *
 * THE OWNER'S OWN DEFAULTS ARE ON BOTH LISTS, asserted below rather than eyeballed: a default no
 * option can express is a row that silently moves a reader's setting the first time they touch it,
 * which is the quietest way a settings page can be wrong.
 *
 * `set` IS THE FLAG THE SAVER TAKES, so the argv this page builds is spelled once. A second copy
 * would be the row that writes the wrong field — the defect no reading of this file would show,
 * since both fields are a plausible number of seconds.
 */
const SAVER_ROWS = Object.freeze([
  Object.freeze({
    key: "sleepAfterS", title: "Sleep after", set: "--set-sleep",
    options: Object.freeze([10, 20, 30, 60, 120, 300, 600, 1800]),
  }),
  Object.freeze({
    key: "wakeAfterS", title: "Wake after", set: "--set-wake",
    options: Object.freeze([0, 1, 2, 3, 5, 10]),
  }),
]);

/**
 * Two pages. `kind` is what a row DOES, and the strip's reason for existing is that there are now
 * two answers to that — see the header.
 *
 * `kind` AND NOT A SECOND ARRAY OF HANDLERS. One page's row is a choice among alternatives and the
 * other's is a value on a ladder, which are different enough that `choose` must branch; keying the
 * branch on the page's own declared kind is what keeps the branch to one place.
 *
 * `slug` is what `--page` takes, and it is a SEPARATE field from `title` rather than the title
 * lower-cased: "Screen saver" lower-cases to a two-word argument a reader has to quote, which is a
 * shell trap in the one flag a harness and a reader both reach for.
 */
const PAGES = Object.freeze([
  Object.freeze({ title: "Appearance", slug: "appearance", kind: "scheme", rows: CHOICES,
    blurb: "Choose how windows and programs are coloured." }),
  Object.freeze({ title: "Screen saver", slug: "saver", kind: "saver", rows: SAVER_ROWS,
    blurb: "Choose when the screen blanks, and how soon a press brings it back." }),
]);

/** The widest page, which is what the window has to be tall enough for. Derived, so a row added to
 *  either page moves the window rather than being drawn off the bottom of it. */
const MAX_ROWS = Math.max(...PAGES.map((p) => p.rows.length));

/* ---- the metrics, as one object so a driver outside the process can ask ---------------------- */

const PAD = 12;
const TEXT_PX = 13;
const LEAD = 17;
/** A choice row: a mark and a title line, with air around it. 44 while each row carried a reason
 *  line under its title; one line needs one lead plus the air, and `WIN_H` is derived from it so
 *  the window shrinks with the row rather than keeping the space the reasons used. */
const ROW_H = LEAD + 11;
const HEAD_H = 46;
const FOOT_H = 22;
/** The radio mark's box, square and left of the text. */
const MARK = 14;

/**
 * A timing as the words a reader reads. `20 seconds`, `10 minutes`, and `immediately` for zero.
 *
 * MINUTES ABOVE A MINUTE, because `1800 seconds` is a number a reader has to divide and `30 minutes`
 * is one they can act on. The threshold is exact division and not a rounding: `90` would read as
 * `1 minute` under a rounding form, which is a row showing a value it does not hold.
 *
 * ZERO IS A WORD AND NOT `0 seconds`, which is the off switch saying what it does. A grace of zero
 * means the first press wakes the screen, and "immediately" is that sentence. It is asked of the
 * GRACE ROW ONLY and there is no branch for a sleep-after of zero, because the codec forbids one:
 * `SAVER_SLEEP_MIN_S` is 1 and `formatSaverText`/`parseSaverText` both refuse 0, so no stored,
 * hand-edited or stepped value reaches here. A `"never"` branch stood here for a state the ABI does
 * not admit, which is a dead reading of a setting a reader might otherwise look for. Turning the
 * saver off is not spelled as a timeout of zero and would be a separate decision; a critic found the
 * branch claiming otherwise.
 */
function secondsLabel(seconds) {
  if (seconds === 0) return "immediately";
  if (seconds % 60 === 0) {
    const m = seconds / 60;
    return `${m} minute${m === 1 ? "" : "s"}`;
  }
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

/* EVERY DEFAULT IS ONE OF ITS OWN OPTIONS, ASSERTED AT MODULE LOAD rather than read off the page. A
 * default no option can express makes the first use of that row move a reader's setting to something
 * they never chose — and the row would look perfectly correct until they touched it, which is why
 * this is a refusal to load and not a comment. `src/abi.mjs`' own `selfTest` is the precedent: a
 * table that cannot be right is refused where it is declared. */
for (const [row, want] of [[SAVER_ROWS[0], SAVER_SLEEP_AFTER_S], [SAVER_ROWS[1],
  SAVER_WAKE_AFTER_S]]) {
  if (!row.options.includes(want)) {
    throw new Error(`${NAME}: "${row.title}" cannot show its own default of ${want} s; `
      + `its options are ${row.options.join(", ")}`);
  }
}

/** The tab strip's band, and the air under it before the first row. A tab's WIDTH is derived per
 *  page from its own title (`tabBox`), so a longer page name widens its tab rather than being cut. */
const TAB_H = 24;
const TAB_GAP = 4;
const TAB_PAD_X = 10;
const STRIP_H = TAB_H + 10;

const WIN_W = 420;
/** Derived from the TALLEST page and not from `CHOICES`, which is the row that silently drew the
 *  second page's last row past the bottom edge when a page had more rows than the first. */
const WIN_H = HEAD_H + STRIP_H + ROW_H * MAX_ROWS + FOOT_H + PAD * 2;

/**
 * The tabs, as boxes. EQUAL WIDTHS, derived from the window and the number of pages.
 *
 * NOT MEASURED FROM THE TITLES, and the reason is a capability and not a preference: `advanceWidth`
 * takes the advance TABLE as its first argument, and that table arrives by reading `ADVANCE_PATH` at
 * run time — this program never reads it, and `CONTROL_METRICS` is frozen at module load, which is
 * where the strip's geometry has to be for a driver outside the process to read it. A first draft
 * called `advanceWidth(title, TEXT_PX)` here and the module refused to load: `Cannot destructure
 * property 'size' of 'undefined'`, the signature being `(table, text, {size})`. The import was
 * already in this file and already unused before that draft, which is how it looked available.
 *
 * Equal widths are also the right picture for two tabs: a strip of two differently-sized tabs reads
 * as one selected and one cut off.
 */
function tabBoxes() {
  const span = WIN_W - PAD * 2 - TAB_GAP * (PAGES.length - 1);
  const each = Math.floor(span / PAGES.length);
  return Object.freeze(PAGES.map((_, n) => Object.freeze({
    x: PAD + n * (each + TAB_GAP), y: PAD + HEAD_H, w: each, h: TAB_H,
  })));
}
const TABS = tabBoxes();

/** Where a saver row's value begins. A COLUMN and not a right edge, for `tabBoxes`' reason — there
 *  is no table here to measure a string against, so the value is left-aligned at a derived column
 *  rather than right-aligned against a width nothing can compute. */
const VALUE_X = PAD + Math.round((WIN_W - PAD * 2) * 0.55);

/** Where the rows start, below the heading AND the strip. Named once: four call sites read it, and
 *  a strip inserted without moving one of them draws a row under a tab. */
const ROWS_TOP = PAD + HEAD_H + STRIP_H;

/**
 * THE ROW GEOMETRY, EXPORTED, AND `rowAtPoint` IS `rowBox`' DECLARED INVERSE.
 *
 * A hit test and not a quantizer, which is `cellAtPoint`'s rule (320): a press on the padding
 * between two rows selects nothing and answers -1, because there is no drop here to round to the
 * nearest anything. A press anywhere inside a row's band picks it, the mark included — the mark is
 * a drawing of the state and was never the target.
 *
 * `tabAtPoint` IS `tabBox`' INVERSE ON THE SAME TERMS, and it refuses the GAP between two tabs: a
 * press there is a press on the strip's own ground and selects nothing, where rounding to the
 * nearer tab would switch a page a reader did not aim at.
 */
export const CONTROL_METRICS = Object.freeze({
  PAD, TEXT_PX, LEAD, ROW_H, HEAD_H, FOOT_H, MARK, WIN_W, WIN_H,
  TAB_H, TAB_GAP, STRIP_H, MAX_ROWS, VALUE_X,
  rowsTop: () => ROWS_TOP,
  rowBox: (n) => Object.freeze({
    x: PAD, y: ROWS_TOP + n * ROW_H, w: WIN_W - PAD * 2, h: ROW_H,
  }),
  /** The row a point in SURFACE px is in, or -1. `count` defaults to the TALLEST page, so a caller
   *  that does not say gets the widest hit area; a caller drawing a shorter page passes its own. */
  rowAtPoint: (x, y, count = MAX_ROWS) => {
    if (x < PAD || x > WIN_W - PAD) return -1;
    if (y < ROWS_TOP) return -1;
    const n = Math.floor((y - ROWS_TOP) / ROW_H);
    return n >= 0 && n < count ? n : -1;
  },
  /** The y a row's title sits at: CENTRED in the band rather than 4 px from its top, which is
   *  where it sat when a reason line held the rest. Derived from `ROW_H`, so the two cannot come
   *  apart. */
  titleY: (n) => ROWS_TOP + n * ROW_H + Math.round((ROW_H - LEAD) / 2),
  markBox: (n) => Object.freeze({
    x: PAD + 6,
    y: ROWS_TOP + n * ROW_H + Math.round((ROW_H - MARK) / 2),
    w: MARK, h: MARK,
  }),
  tabBox: (n) => TABS[n] || null,
  /** The tab a point in SURFACE px is in, or -1. */
  tabAtPoint: (x, y) => {
    for (let n = 0; n < TABS.length; n += 1) {
      const b = TABS[n];
      if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) return n;
    }
    return -1;
  },
  /** The value a saver row shows, as the words a reader reads. Exported because a driver outside
   *  the process has no other way to know what the row should say. */
  saverLabel: secondsLabel,
  saverRows: SAVER_ROWS.map((r) => r.title),
  saverOptions: SAVER_ROWS.map((r) => r.options),
  /**
   * WHERE ROW `n`'s DROPDOWN OPENS, in SURFACE px — the unit `win_menu` takes for a surfaced window
   * (constraint 248).
   *
   * DERIVED FROM THE VALUE'S OWN BOX AND NEVER DECLARED BESIDE THE DRAWING, which is
   * `src/bin/editor.mjs`'s measured lesson (396): the type menu's anchor was written as a constant
   * there and opened 28.5 px above the field it changed, with nothing raised anywhere, because a
   * popup the kernel draws correctly over the wrong point looks exactly like a popup. It is the
   * value column's bottom-left corner, so moving `VALUE_X` or `ROW_H` moves the popup with it.
   */
  valueMenuAt: (n) => Object.freeze({
    x: VALUE_X, y: ROWS_TOP + n * ROW_H + ROW_H,
  }),
  choices: CHOICES.map((c) => c.title),
  pages: PAGES.map((p) => p.title),
});

/* ---- the palette ----------------------------------------------------------------------------- */

let pal = paletteFor(SCHEME_DEFAULT);
let PAPER = pal.PAPER;
let INK = pal.INK;
let INK_DIM = pal.INK_DIM;
let HEAD_INK = pal.HEAD_INK;
let RULE = pal.RULE;
let PLATE = pal.PLATE;
let SELECT_PLATE = pal.SELECT_PLATE;
let FOCUS_RING = pal.FOCUS_RING;
let OK_INK = pal.OK_INK;
let FAIL_INK = pal.FAIL_INK;

/**
 * Rebind every colour this program draws with. `src/bin/editor.mjs`'s own `bindPalette` carries the
 * full argument; the short of it is that `PROGRAM_IMPORTS` is `["/src/abi.mjs"]` and the metrics
 * object is frozen at module load, so a program reads its palette at MODULE scope and a scheme
 * change has to rebind rather than re-import.
 */
function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  PAPER = pal.PAPER;
  INK = pal.INK;
  INK_DIM = pal.INK_DIM;
  HEAD_INK = pal.HEAD_INK;
  RULE = pal.RULE;
  /** A row's own ground, a shade off `PAPER` so the list reads as rows without a rule per row. */
  PLATE = pal.PLATE;
  /** The chosen row's band, which is the one thing on this page that says which scheme is live. */
  SELECT_PLATE = pal.SELECT_PLATE;
  /** The keyboard cursor, drawn as an outline so it is visible ON the selected band too. */
  FOCUS_RING = pal.FOCUS_RING;
  /** A write that landed, and one that was refused. Both are drawn: a control panel whose button
   *  does nothing visible is the live-looking-button defect. */
  OK_INK = pal.OK_INK;
  FAIL_INK = pal.FAIL_INK;
}

/* ---- the program ------------------------------------------------------------------------------ */

const POLL_MS = 120;
/** The watchdog, as `src/abi.mjs` declares it for every windowed program. `-c` overrides it;
 *  see `IDLE_CEILING_MS` for why it bounds idle time and why a reader must never reach it. */
const CEILING_MS_DEFAULT = IDLE_CEILING_MS;

const USAGE = [
  `usage: ${NAME} [--page NAME] [--ceiling MS]`,
  "",
  "  The control panel. Two pages: Appearance, which chooses the colour scheme, and",
  "  Screen saver, which chooses when the screen blanks and how soon a press brings",
  "  it back.",
  "",
  "  tab         the next page; shift is not read, so tab wraps",
  "  left/right  step the value under the cursor, on a Screen saver row",
  "  up/down     move the cursor",
  "  enter       choose the row under the cursor, or step its value",
  "  q           quit",
  "",
  `  --page NAME   open on that page: ${PAGES.map((p) => p.slug).join(", ")}.`,
  `  --no-spawn    choose nothing: \`${SCHEME_PROG}\` and \`${SAVER_PROG}\` are never run.`,
  "                The control — a reader sees the cursor move and nothing else change.",
  "  --ceiling MS  give up after MS of nobody touching the window.",
].join("\n");

export function run(env) {
  const std = env.std;
  let noSpawn = false;
  const rest = [];
  let endOfOptions = false;
  const argv = (env.argv || []).slice(1).map(String);
  let wantPage = 0;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--help") { std.say(env, `${USAGE}\n`); return { exit: 0, help: true }; }
      if (arg === "--no-spawn") { noSpawn = true; continue; }
      if (arg === "--page") {
        const want = String(argv[i + 1] || "").toLowerCase();
        i += 1;
        const at = PAGES.findIndex((p) => p.slug === want);
        if (at < 0) {
          return {
            exit: std.complain(env, NAME, `--page ${want}`,
              `is not one of ${PAGES.map((p) => p.slug).join(", ")}`,
              std.EXIT_USAGE),
          };
        }
        wantPage = at;
        continue;
      }
    }
    rest.push(arg);
  }
  const { flags, bad } = std.getopt(rest, "c:");
  if (bad) {
    return { exit: std.complain(env, NAME, null, `unknown option ${bad}`, std.EXIT_USAGE) };
  }
  const ceiling = Number(flags.c) > 0 ? Number(flags.c) : CEILING_MS_DEFAULT;

  const account = {
    program: NAME, pid: env.pid, win: -1, fd: -1,
    /** The scheme the file says, as a WORD, and whether a file said it. */
    scheme: "", schemeFromFile: false, schemeWhy: "",
    /** How many times a signal made this window re-read the setting and repaint. The only evidence
     *  a check has that the broadcast reached a window that is not the one that sent it. */
    schemeReloads: 0,
    /** Rows chosen, and the pids they started. A choice that spawned nothing is `refusals`' row. */
    chosen: [], launched: [], refusals: [],
    /** Which world this run is in, so a control that forgot its flag cannot read as a pass. */
    noSpawn,
    /** The saver timings as the file says, and how many times a signal made this window re-read
     *  them. `saverFromFile` separates "a reader chose this" from "nobody has chosen", which the
     *  numbers alone cannot: the defaults are a perfectly plausible pair of values. */
    sleepAfterS: 0, wakeAfterS: 0, saverFromFile: false, saverWhy: "", saverReloads: 0,
    /** Which page is open, and which rows have been stepped. A page nobody switched to is a page
     *  whose rows a check never reached. */
    page: 0, pages: PAGES.map((p) => p.title), pageSwitches: 0, stepped: [],
    /**
     * The dropdown's own three readings, counted apart. `menus` is raises, `picks` the options that
     * came back, `dismissals` the popups closed without one, `refusedMenus` the raises the kernel
     * said no to.
     *
     * FOUR AND NOT ONE, because a panel that raises nothing and a panel whose popup nobody picks
     * from are the same screen to a photograph and the same `stepped: []` to a check. The pair that
     * matters is `menus` against `picks`: equal and non-zero is a working dropdown, `menus` alone is
     * a popup a reader could not choose from, and zero of both is a row whose press reached nothing.
     */
    menus: 0, picks: 0, dismissals: 0, refusedMenus: 0,
    cursor: 0, paints: 0, why: "",
  };

  const session = std.sessionDir(env);
  const schemePath = std.schemePathFor(session.dir);
  const saverPath = std.saverPathFor(session.dir);
  let scheme = SCHEME_DEFAULT;
  /** `prefersDark` is FALSE in every process and that is not a shortcut — `matchMedia` does not
   *  exist in a process realm (M6). The `Automatic` row's own reason says so on screen. */
  const prefersDark = false;

  /** Re-read the setting and rebind. Returns whether anything moved, so an unrelated signal costs a
   *  file read and not a repaint. */
  const applyScheme = () => {
    const got = std.readScheme(env, schemePath);
    account.scheme = SCHEME_NAME[got.scheme] || String(got.scheme);
    account.schemeFromFile = got.fromFile;
    account.schemeWhy = got.why;
    if (got.scheme === scheme) return false;
    scheme = got.scheme;
    bindPalette(scheme, prefersDark);
    return true;
  };

  /**
   * The saver's timings, and whether anything moved. The SAME shape as `applyScheme` and for the
   * same reason: one signal arrives for either setting, so the handler asks both and repaints if
   * either answers yes.
   *
   * READ AND NEVER CACHED PAST A SIGNAL, which is `readPins`' rule: it is a file a reader can change
   * with `screensaver --set-sleep`, with `editor`, or with `rm`, and a cached copy is the thing every
   * one of those routes would have to remember to invalidate.
   */
  let timings = { ...std.SAVER_DEFAULTS };
  const applyTimings = () => {
    const got = std.readSaver(env, saverPath);
    account.saverFromFile = got.fromFile;
    account.saverWhy = got.why;
    const moved = got.sleepAfterS !== timings.sleepAfterS || got.wakeAfterS !== timings.wakeAfterS;
    timings = { sleepAfterS: got.sleepAfterS, wakeAfterS: got.wakeAfterS };
    account.sleepAfterS = timings.sleepAfterS;
    account.wakeAfterS = timings.wakeAfterS;
    return moved;
  };

  const made = env.win.create({
    title: "Control Panel", w: WIN_W, h: WIN_H,
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  // Scale 1 for the first surface, which is `src/bin/wchan.mjs`' reason: `win_surface` takes device
  // px and the only route to the ratio is a `WEV_CLIENT` this window has not had yet.
  const surf = env.win.surface(made.fd, WIN_W, WIN_H);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  /** The device-px ratio, as the window reports it. 1 until the first `WEV_CLIENT`. */
  let S = 1;
  const px = (v) => Math.round(v * S);

  let cursor = 0;
  /** Which page is open. `--page` sets the starting value; tab and the strip move it. */
  let page = wantPage;
  let note = "";
  let noteOk = true;
  /** Which row the pointer is over, so a reader can see what a press will take. -1 for none. */
  let hover = -1;
  /**
   * The dropdown the kernel is currently drawing: `{row, options}`, or null for none.
   *
   * THE OPTIONS ARE CARRIED AND NOT RE-READ, because a `WEV_ITEM`'s index is into the rows the kernel
   * was HANDED. This program is signalled by every write to either setting, so `SAVER_ROWS` is
   * stable but the row's own stored value is not — and resolving a pick against anything other than
   * the list actually offered is how a popup returns the option next to the one a reader chose.
   */
  let openMenu = null;

  const choiceAt = (n) => CHOICES[n] || null;
  const currentRow = () => CHOICES.findIndex((c) => c.scheme === scheme);
  /** The open page, and how many rows it has. Read rather than held, so `cursor`'s clamp and the
   *  hit test cannot be looking at different pages. */
  const openPage = () => PAGES[page];
  const rowCount = () => openPage().rows.length;

  const paint = () => {
    const ops = [{ op: DL_CLEAR, a0: PAPER }];
    const hair = Math.max(1, px(1));
    const chosen = currentRow();
    const open = openPage();

    ops.push(...encodeTextRun(open.title, {
      x: px(PAD), y: px(PAD), size: px(TEXT_PX + 3), rgba: INK, flags: DLT_BOLD,
    }));
    ops.push(...encodeTextRun(open.blurb, {
      x: px(PAD), y: px(PAD + LEAD + 4), size: px(TEXT_PX), rgba: INK_DIM,
    }));
    ops.push({
      op: DL_FILL_RECT, a0: px(PAD), a1: px(PAD + HEAD_H - 6),
      a2: px(WIN_W - PAD * 2), a3: hair, a4: RULE,
    });

    /* THE STRIP. The open tab is drawn on the selection's own plate and the others on `PLATE`, so
     * which page a reader is on is answered by the same ground a chosen row uses — one visual
     * vocabulary, not a second one invented for the strip. */
    PAGES.forEach((p, n) => {
      const b = CONTROL_METRICS.tabBox(n);
      const isOpen = n === page;
      ops.push({
        op: DL_FILL_RECT, a0: px(b.x), a1: px(b.y), a2: px(b.w), a3: px(b.h),
        a4: isOpen ? SELECT_PLATE : PLATE,
      });
      ops.push({
        op: DL_STROKE_RECT, a0: px(b.x), a1: px(b.y), a2: px(b.w), a3: px(b.h),
        a4: isOpen ? INK : RULE, a5: hair,
      });
      ops.push(...encodeTextRun(p.title, {
        x: px(b.x + TAB_PAD_X), y: px(b.y + Math.round((TAB_H - LEAD) / 2)),
        size: px(TEXT_PX), rgba: isOpen ? INK : INK_DIM, flags: isOpen ? DLT_BOLD : 0,
      }));
    });

    open.rows.forEach((row, n) => {
      const box = CONTROL_METRICS.rowBox(n);
      /* WHAT "CHOSEN" MEANS DEPENDS ON THE PAGE, and only the scheme page has such a thing: one of
       * its rows IS the live state, where a saver row HOLDS a value and none of the two is more
       * current than the other. So the selection plate is the scheme page's and the saver page draws
       * its state as the value on the right instead. */
      const isChosen = open.kind === "scheme" && n === chosen;
      const ground = isChosen ? SELECT_PLATE : (n === hover ? PLATE : PAPER);
      if (ground !== PAPER) {
        ops.push({
          op: DL_FILL_RECT, a0: px(box.x), a1: px(box.y), a2: px(box.w), a3: px(box.h - 4),
          a4: ground,
        });
      }
      if (n === cursor) {
        ops.push({
          op: DL_STROKE_RECT, a0: px(box.x), a1: px(box.y), a2: px(box.w), a3: px(box.h - 4),
          a4: FOCUS_RING, a5: hair,
        });
      }
      const mark = CONTROL_METRICS.markBox(n);
      if (open.kind === "scheme") {
        /* THE MARK IS A BOX AND A FILL AND NOT A GLYPH. There is no circle op and no path op in the
         * display list, so a radio button is two rectangles — and a filled inner square under a
         * stroked outer one reads as chosen at 13 px, which a dot drawn from four fills does not. */
        ops.push({
          op: DL_STROKE_RECT, a0: px(mark.x), a1: px(mark.y), a2: px(mark.w), a3: px(mark.h),
          a4: isChosen ? INK : INK_DIM, a5: hair,
        });
        if (isChosen) {
          const in4 = 4;
          ops.push({
            op: DL_FILL_RECT, a0: px(mark.x + in4), a1: px(mark.y + in4),
            a2: px(mark.w - in4 * 2), a3: px(mark.h - in4 * 2), a4: INK,
          });
        }
      }
      /* THE TITLE SITS WHERE THE MARK LEFT IT ON BOTH PAGES, so the two pages' rows line up when a
       * reader switches between them. A saver row draws no mark and still indents past where one
       * would be: a list that shifted sideways on a tab press reads as a different window. */
      const textX = mark.x + MARK + 8;
      ops.push(...encodeTextRun(row.title, {
        x: px(textX), y: px(CONTROL_METRICS.titleY(n)), size: px(TEXT_PX),
        rgba: INK, flags: DLT_BOLD,
      }));
      if (open.kind === "saver") {
        /* THE VALUE SITS IN ITS OWN COLUMN — see `VALUE_X`. `DLT_MONO` so the column reads as a
         * column: the two rows' values are then on one grid, where a proportional face puts
         * `immediately` and `20 seconds` on visibly different left edges at the same x. */
        ops.push(...encodeTextRun(secondsLabel(timings[row.key]), {
          x: px(VALUE_X), y: px(CONTROL_METRICS.titleY(n)), size: px(TEXT_PX),
          rgba: INK, flags: DLT_MONO,
        }));
      }
    });

    /* THE FOOT SAYS WHAT HAPPENED AND WHERE THE SETTING LIVES — the second half being what makes
     * this page honest about not owning the value: a reader can go and read the same file. The path
     * is the OPEN page's, because two pages now have two files and a foot naming the other one is a
     * reader sent to the wrong place. */
    const livePath = open.kind === "saver" ? saverPath : schemePath;
    const liveFrom = open.kind === "saver" ? account.saverFromFile : account.schemeFromFile;
    const foot = note
      || `${livePath}${liveFrom ? "" : " (no file yet)"}`
        + ` \u00b7 ${std.docPathFor(NAME)}`;
    ops.push(...encodeTextRun(foot, {
      x: px(PAD), y: px(WIN_H - FOOT_H - PAD + 4), size: px(TEXT_PX - 2),
      rgba: note ? (noteOk ? OK_INK : FAIL_INK) : INK_DIM, flags: DLT_MONO,
    }));

    account.paints += 1;
    return env.win.draw(made.fd, ops);
  };

  /**
   * Move the saver row under `n` by `by` options, and write the result. THE KEYBOARD'S ROUTE.
   *
   * A CLOSED COMBO BOX'S ARROW KEYS, which is what Left and Right are here: they move the value
   * without opening anything, so the dropdown is the pointer's control and this is the keyboard's.
   * Without it the only path to a timing is a popup the PAGE draws and a pointer aims at, which is a
   * settings page a keyboard cannot reach.
   *
   * IT WRAPS AND CLAMPS IN NEITHER DIRECTION, because stopping dead at an end would need a disabled
   * state this display list cannot draw, and `CLAUDE.md`'s rule is that a live-looking control which
   * silently does nothing is the defect.
   */
  /**
   * Write `seconds` into row `n`'s field by spawning the program that owns it.
   *
   * THE ONE WRITER, reached by both routes: the dropdown's pick and the arrow keys' step. Without it
   * the argv would be built twice and the row that writes the wrong field is the defect no reading
   * of this file would show, both fields being a plausible number of seconds.
   *
   * THE VALUE ON SCREEN IS NOT MOVED HERE, which is `choose`'s rule and the whole reason this
   * program spawns rather than writes: `screensaver --set-*` writes the file and signals every
   * process including this one, so the row moves when the RE-READ moves it. A row that moved
   * optimistically would show a timing a refused write never stored.
   */
  const setTiming = (n, seconds) => {
    const row = SAVER_ROWS[n];
    if (!row) return false;
    account.stepped.push({ row: row.title, to: seconds });
    if (noSpawn) {
      note = `--no-spawn: ${SAVER_PROG} ${row.set} ${seconds} was not run`;
      noteOk = false;
      return true;
    }
    const path = `${BIN_DIR}/${SAVER_PROG}`;
    const pid = env.proc.spawn(path, [SAVER_PROG, row.set, String(seconds), "--quiet"]);
    if (pid < 0) {
      account.refusals.push(`spawn ${path}: ${std.errnoName(pid)}`);
      note = `${SAVER_PROG} ${row.set} ${seconds}: ${std.errnoName(pid)}`;
      noteOk = false;
      return true;
    }
    account.launched.push({ pid, set: row.set, to: seconds });
    note = `${SAVER_PROG} ${row.set} ${seconds} -> pid ${pid}`;
    noteOk = true;
    return true;
  };

  /**
   * Raise row `n`'s dropdown. The kernel draws it; this hands over rows and a point.
   *
   * EVERY ROW CARRIES `WITEM_CONTEXT`, which is the publisher's statement about which list an
   * activation indexes — and it must be that bit and not `WITEM_MENU`, because the index that comes
   * back has to be read against the rows handed over here and not against a `win_items` list
   * (constraint 460). `openMenu` holds the options the kernel was given, so a pick is resolved
   * against what was actually offered rather than against whatever the row says now: the file can
   * change under an open popup, this program being signalled by every write.
   */
  const raiseMenu = (n) => {
    const row = SAVER_ROWS[n];
    if (!row || !made) return false;
    const at = CONTROL_METRICS.valueMenuAt(n);
    const rows = row.options.map((s) => Object.freeze({
      icon: 0, flags: WITEM_CONTEXT, label: secondsLabel(s),
    }));
    const rc = env.win.menu(made.fd, at.x, at.y, rows);
    if (rc < 0) {
      account.refusedMenus += 1;
      note = `win_menu: ${std.errnoName(rc)}`;
      noteOk = false;
      return true;
    }
    openMenu = { row: n, options: row.options.slice() };
    account.menus += 1;
    note = `${row.title}: ${row.options.length} option(s)`;
    noteOk = true;
    return true;
  };

  /** A pick out of an open dropdown. `index` is into the options the kernel was HANDED, which is
   *  why `openMenu` carries them. A dismissal is `index < 0` and not `=== -1` (constraint 307). */
  const pickOption = (ev) => {
    const picked = itemAt(ev);
    const open = openMenu;
    openMenu = null;
    if (!(picked.where & WITEM_CONTEXT)) return false;
    if (!open) return false;
    if (picked.index < 0) {
      account.dismissals += 1;
      note = "";
      noteOk = true;
      return true;
    }
    const seconds = open.options[picked.index];
    if (seconds === undefined) return false;
    account.picks += 1;
    return setTiming(open.row, seconds);
  };

  const step = (n, by) => {
    const row = SAVER_ROWS[n];
    if (!row) return false;
    const steps = row.options;
    const have = timings[row.key];
    const wrap = (i) => steps[((i % steps.length) + steps.length) % steps.length];
    const at = steps.indexOf(have);
    /* A STORED VALUE OFF THE LADDER STEPS TO THE NEAREST RUNG IN THE DIRECTION PRESSED, AND THE
     * DIRECTION IS WHY THERE ARE TWO INDICES. A reader who typed `screensaver --set-sleep 45` holds
     * a legal value this page cannot show; `indexOf` answers -1 for it, and stepping from -1 would
     * jump them to the bottom of the ladder.
     *
     * `above` is the first rung STRICTLY greater, so Right lands on it and Left lands on the one
     * before it -- from 45 that is 60 and 30, the two rungs either side. The form before this took
     * `findIndex(s => s >= have)` for both directions and then added `by`, which is right going DOWN
     * and skips a rung going UP: from 45 it answered 120, so the nearest rung above was unreachable
     * in one press while the comment and `src/doc/control.txt` both claimed otherwise. The probe's
     * clause asserted "a neighbouring rung, not the bottom" and passed over it. Found by a critic. */
    const above = steps.findIndex((s) => s > have);
    const hi = above >= 0 ? above : steps.length;
    const next = at >= 0 ? wrap(at + by) : wrap(by > 0 ? hi : hi - 1);
    return setTiming(n, next);
  };

  /**
   * Open page `n`, clamping the cursor into it and clearing what the last page was saying.
   *
   * THE CURSOR IS CLAMPED AND NOT CARRIED, because the pages are different heights: a cursor on the
   * third Appearance row, carried onto a two-row Screen saver page, points at a row that is not
   * drawn — and Enter on it would reach `SAVER_ROWS[2]`, which is `undefined`. The clamp is here
   * rather than in the key handler so the strip and the keyboard cannot disagree about it.
   *
   * THE NOTE IS CLEARED, because it names an action on the page being left. A foot reading
   * `color-scheme dark -> pid 14` under the Screen saver page is a reader told the wrong thing
   * about the page in front of them.
   */
  const switchPage = (n) => {
    if (n === page || !PAGES[n]) return false;
    page = n;
    account.page = page;
    account.pageSwitches += 1;
    cursor = Math.min(cursor, PAGES[n].rows.length - 1);
    account.cursor = cursor;
    note = "";
    noteOk = true;
    return true;
  };

  /** Choose row `n`: run `color-scheme <word>`. The write, the signal and the re-read are all that
   *  program's; this returns only what to say about the attempt. */
  const choose = (n) => {
    if (openPage().kind === "saver") return raiseMenu(n);
    const choice = choiceAt(n);
    if (!choice) return false;
    const word = SCHEME_NAME[choice.scheme];
    account.chosen.push(word);
    if (noSpawn) {
      /* THE CONTROL'S OWN BRANCH, AND IT MARKS NOTHING. The mark is derived from the FILE, so a
       * run that spawns nothing leaves the list showing the scheme that is still live — which is
       * exactly the defect a reader would report if the spawn silently failed. Saying so is what
       * separates the control from a broken panel. */
      note = `--no-spawn: ${SCHEME_PROG} ${word} was not run`;
      noteOk = false;
      return true;
    }
    const path = `${BIN_DIR}/${SCHEME_PROG}`;
    const pid = env.proc.spawn(path, [SCHEME_PROG, word, "--quiet"]);
    if (pid < 0) {
      account.refusals.push(`spawn ${path}: ${std.errnoName(pid)}`);
      note = `${SCHEME_PROG} ${word}: ${std.errnoName(pid)}`;
      noteOk = false;
      return true;
    }
    account.launched.push({ pid, word });
    /* THE MARK IS NOT MOVED HERE. `color-scheme` writes the file and then signals this process
     * among all the others, so the next -EINTR re-reads it and `applyScheme` moves the mark. A
     * panel that marked the row optimistically would show a choice that a refused write never
     * made. */
    note = `${SCHEME_PROG} ${word} -> pid ${pid}`;
    noteOk = true;
    return true;
  };

  /* ARMED BEFORE THE FIRST READ, so a switch thrown between the two is not lost: `SIGUSR1` is
   * absent from `FATAL_DEFAULT`, so a process still on `SIG_DFL` DISCARDS it at the next syscall
   * entry and would stay on the old scheme until something else woke it. */
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();
  applyTimings();
  bindPalette(scheme, prefersDark);
  /* THE CURSOR STARTS ON THE LIVE ROW, which on the scheme page is the chosen one and on a saver
   * page is the first — a saver page has no "current" row, every row holding a value of its own. */
  cursor = openPage().kind === "scheme" ? Math.max(0, currentRow()) : 0;
  account.cursor = cursor;
  account.page = page;
  paint();
  std.say(env, `${NAME}: win ${made.win} on fd ${made.fd}, scheme ${account.scheme}, `
    + `sleep-after ${account.sleepAfterS}s, wake-after ${account.wakeAfterS}s\n`);

  let lastWake = performance.now();
  for (;;) {
    if (performance.now() - lastWake > ceiling) {
      account.why = `idle for ${ceiling} ms`;
      break;
    }
    /* NOT WRAPPED IN `unInterrupted`, AND THAT IS THE WHOLE MECHANISM — `src/bin/editor.mjs` carries
     * the full argument. A pending signal answers -EINTR WITHOUT ISSUING THE CALL and clears the
     * bit, so the retry makes the second poll succeed and this loop never learns a signal arrived. */
    const got = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof got === "number") {
      if (got === -EINTR) {
        /* BOTH SETTINGS ARE ASKED AND THE `||` MUST NOT SHORT-CIRCUIT THE SECOND. One signal arrives
         * for either file, so a handler that stopped at the first mover would leave the other page
         * showing a stale value — and `applyScheme() || applyTimings()` is exactly that bug, since
         * `||` skips its right side when the left answers true. Both are called, then the counts are
         * taken. */
        const schemeMoved = applyScheme();
        const timingsMoved = applyTimings();
        if (schemeMoved) account.schemeReloads += 1;
        if (timingsMoved) account.saverReloads += 1;
        if (schemeMoved || timingsMoved) paint();
        continue;
      }
      account.why = `poll: ${std.errnoName(got)}`;
      break;
    }
    const rev = got.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) { account.why = "the window went away"; break; }
    if (!(rev & POLLIN)) continue;
    const evs = env.win.read(made.fd);
    if (typeof evs === "number") {
      if (evs === -EHOSTGONE) { account.why = "the window was destroyed"; break; }
      if (evs !== -EINTR) { account.why = `read(win): ${std.errnoName(evs)}`; break; }
      continue;
    }
    /* ONE RE-SURFACE PER BATCH AND NOT PER EVENT, which is `std.lastClientEvent`'s whole reason: a
     * resize that moves the pointer interleaves records, so the kernel's tail replacement stops
     * applying and a caller acting per event rebuilds the canvas once per intermediate size. */
    const client = std.lastClientEvent(evs);
    if (client) {
      const got = std.resurface(env, made.fd, client);
      if (got.ok) { S = got.dpr; paint(); }
      // A REFUSAL IS PERMANENT AND THE PREVIOUS SURFACE IS STILL THERE, so the existing `S` and
      // layout stay and the refusal is recorded rather than retried (`std.resurface`).
      else account.refusals.push(`win_surface: ${std.errnoName(-got.errno)}`);
    }
    let done = false;
    for (const ev of evs) {
      lastWake = performance.now();
      if (ev.type === WEV_CLOSE || ev.type === WEV_DESTROYED) {
        account.why = ev.type === WEV_CLOSE ? "the reader closed it" : "the window was destroyed";
        done = true;
        break;
      }
      /* A DROPDOWN'S PICK, BEFORE THE KEY AND POINTER BRANCHES. A `WEV_ITEM` is neither, so the
       * order is not load-bearing for correctness — it is here because the popup is the thing in
       * front of the reader while one is open, and a branch for it below two that cannot match reads
       * as an afterthought. `pickOption` says whether anything changed. */
      if (ev.type === WEV_ITEM) {
        if (pickOption(ev)) paint();
        continue;
      }
      if (ev.type === WEV_KEY) {
        const sym = keysymOf(ev);
        if (sym) {
          /* LEFT AND RIGHT ARE A SPINNER ON A SAVER ROW AND NOTHING ON A SCHEME ROW, which is the
           * live-looking-control rule read the other way: a scheme row holds no value, so there is
           * nothing for an arrow to step and the panel must not invent one. They are deliberately
           * NOT the page switch — a reader stepping a timing would change page by overshooting. */
          if ((sym === WKEY_LEFT || sym === WKEY_RIGHT) && openPage().kind === "saver") {
            if (step(cursor, sym === WKEY_RIGHT ? 1 : -1)) paint();
            continue;
          }
          const last = rowCount() - 1;
          let to = cursor;
          if (sym === WKEY_DOWN) to = Math.min(last, cursor + 1);
          else if (sym === WKEY_UP) to = Math.max(0, cursor - 1);
          else if (sym === WKEY_HOME) to = 0;
          else if (sym === WKEY_END) to = last;
          if (to !== cursor) { cursor = to; account.cursor = cursor; paint(); }
          continue;
        }
        const text = new TextDecoder().decode(keyBytesOf(ev));
        if (text === "q") { account.why = "the reader asked to quit"; done = true; break; }
        /* TAB IS A BYTE AND NOT A KEYSYM, the same ABI split Enter is on: `bytesForKey` spells it 9,
         * so a keysym row for it would take the key from every program that reads bytes (299).
         *
         * IT WRAPS AND DOES NOT PAIR WITH SHIFT. The ABI delivers no modifier for a TAB a program
         * reads as a byte, so Shift+Tab is the same byte — a back-tab would be a binding that
         * silently does what Tab does. With two pages, wrapping forward reaches both. */
        if (text === "\t") { switchPage((page + 1) % PAGES.length); paint(); continue; }
        // ENTER IS A BYTE AND NOT A KEYSYM, which is the ABI's own split: `bytesForKey` spells it
        // 10, so a keysym row for it would take the key from every program that reads bytes (299).
        if (text === "\n" || text === " ") { if (choose(cursor)) paint(); }
        continue;
      }
      if (ev.type === WEV_POINTER) {
        /* `ev.mods` AND NOT `pointerAt(ev).mods`, WHICH DOES NOT EXIST. `pointerAt` returns
         * `{x, y, buttons}` only (`src/abi.mjs`), so a test against `p.mods` is a test against
         * `undefined` — it is always 0, every press falls through to the hover branch, and the panel
         * draws a perfectly correct row that nothing can choose. Measured: `theControlPanelOpens`
         * held and all three of its switch clauses failed, which is the live-looking-button defect
         * with the button drawn by this program. `src/bin/files.mjs` reads `ev.mods` directly. */
        if (ev.mods & WPTR_LEAVE) {
          // `a`/`b` ARE NOT A POSITION ON A LEAVE (304), so the point is never read here.
          if (hover !== -1) { hover = -1; paint(); }
          continue;
        }
        /* `std.cssPointAt` AND NOT `p.x / S`: `pointerAt` returns SURFACE px while every constant in
         * `CONTROL_METRICS` is CSS px, and the sign extension and the division are both required —
         * a program doing one without the other gets four billion CSS pixels (`src/libos/std.mjs`). */
        const at = std.cssPointAt(ev, S);
        /* THE ROW COUNT IS THE OPEN PAGE'S AND NOT THE DEFAULT. `rowAtPoint` defaults to the tallest
         * page, so a press in the band where the Appearance page's third row would be — on the
         * two-row Screen saver page — answers 2, and `choose(2)` reaches a row that is not drawn. */
        const n = CONTROL_METRICS.rowAtPoint(at.x, at.y, rowCount());
        const tab = CONTROL_METRICS.tabAtPoint(at.x, at.y);
        const p = pointerAt(ev);
        if (ev.mods & WPTR_DOWN) {
          if (p.buttons & BTN_LEFT) {
            /* THE TAB IS TESTED FIRST AND THE TWO BANDS DO NOT OVERLAP, so the order is a statement
             * about intent rather than a tie-break: the strip sits above `ROWS_TOP` and
             * `rowAtPoint` refuses everything above it. Testing the row first would read the same
             * on this geometry and would silently become wrong if the strip ever moved under it. */
            if (tab >= 0) { if (switchPage(tab)) paint(); continue; }
            if (n >= 0) {
              cursor = n;
              account.cursor = cursor;
              choose(n);
              paint();
            }
          }
          continue;
        }
        if (n !== hover) { hover = n; paint(); }
      }
    }
    if (done) break;
  }

  env.win.destroy(made.fd);
  std.say(env, `${NAME}: ${account.why || "done"}; scheme ${account.scheme}, `
    + `${account.chosen.length} chosen, ${account.schemeReloads} reload(s)\n`);
  return { exit: 0, ...account };
}
