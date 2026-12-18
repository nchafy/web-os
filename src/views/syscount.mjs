// `syscount`'s view: the readings, and the drawing made from them.
//
// WHAT LIVES HERE AND WHAT DOES NOT. This module parses the files the program reads, accounts what
// they say, and draws. It opens nothing and polls nothing of its own: it issues syscalls through an
// `env` it is HANDED and closes over none, which is the whole of a view's relationship to
// capability -- it receives one per call exactly as a program does, and holds nothing between
// calls. `src/bin/syscount.mjs` is the process that drives it and `src/bin/inspect.mjs` is the
// unified window that drives it differently; both import this file, so the picture and the
// readings behind it have ONE definition and neither program owns it.
//
// It is NOT `src/libos/` and it is NOT kernel code. A view may import `/src/abi.mjs` and other
// views and nothing else, which is a reviewable property of a short import list and is the only
// reason `PROGRAM_IMPORTS` can name it -- `linkProgram` scans a program's own text and never its
// imports, so a view's import list is reviewed here or nowhere (446).
//
// ITS TOP LEVEL MUST STAY FROZEN TABLES. Every process preloads this module, and function bodies
// cost 0.16 ms a process against 5.60 ms for the same bytes executed at module scope.
//
// The subject, the columns and every refusal are in the man page at `/usr/doc/syscount.txt`.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR, EHOSTGONE,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WPTR_DOWN, WPTR_LEAVE, WWHEEL_PAGE, WWHEEL_COALESCED,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, keyBytesOf, keysymOf, wheelAt,
  DL_CLEAR, DL_FILL_RECT, DL_CLIP, DLC_RESET,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, encodeTextRun, clipTo, monoFit,
  DL_MAX_OPS, rowsCapFor, textOpCount, MONO_ADVANCE_PER_PX, SYS_NAME,
  paletteFor, SCHEME_DEFAULT,
} from "/src/abi.mjs";

import {
  SEAM_FLOOR, SEAM_OPS_EACH, applySeamVerb, seamAt, seamFrame, seamOffsetFor, seamOps,
  seamPressVerb,
} from "/src/views/seams.mjs";
import {
  COL_MIN_CHARS, COL_MIN_GAP, COL_SEED, colAtX, colCell, colFrame, colInk, colMinWidth,
  colOfX, colSeams,
} from "/src/views/columns.mjs";
import {
  GLOSS_OPS, glossAt, glossBox, glossLines, glossOps,
} from "/src/views/glosses.mjs";

export const NAME = "syscount";

export const POLL_MS = 100;
export const CEILING_MS = 600000;

/**
 * How often the trace and `/proc` are re-read. One second, as `src/bin/top.mjs`' is, and for its
 * reason: A faster cadence would mostly measure this program's own syscalls, which land in the very
 * ring it is reading.
 *
 * It is NOT A window the figures are per. The table is cumulative from the moment the window opened
 * — bcc's `syscount` with no `-i` is too — so a slipped interval costs coverage and never a wrong
 * rate. `sampleMs` is published so the slip is a reading; `missed` is what says it cost anything.
 */
export const SAMPLE_MS = 1000;

/** Where the trace is. `src/kernel/devfs.mjs`' own row, and this program holds no other route to
 *  It.
 *
 *  A second copy of A path `src/bin/strace.mjs` ALSO spells, and the move is blocked for the reason
 *  `CLAUDE.md` §Known second copies gives for `UNKNOWN_CELL`: The one definition belongs in
 *  `src/libos/std.mjs`, no program may import that statically (`PROGRAM_IMPORTS` in
 *  `src/kernel/exec.mjs` has one entry), and this is needed at module scope. `/usr/doc` is the
 *  counter-example that shows the shape when it is reachable — `std.docPathFor` is called at run
 *  time off `env.std`, and so is derived here rather than spelled. */
export const TRACE_PATH = "/dev/trace";

/* ── the layout, in CSS pixels ──────────────────────────────────────────────────────────────────
 * Every number in this block is CSS px and `px` below is the one place they become surface px —
 * `src/bin/top.mjs`' rule, for its reason: A table is read, so its metrics belong in the reader's
 * unit, and the same integer handed to `win_surface` is half the size on the reference display. */

/** The pitch between the census meters' baselines. `DL_TEXT`'s `y` is the top of the text, not its
 *  Baseline (`src/wm/surface.mjs` sets `textBaseline = "top"`), so a row's extent is
 *  `y .. Y + size` and 13 px of lead over 11 px of text is two pixels of gap. */
const LEAD = 13;
const TITLE_Y = 4;
/** Where the table's own heading row begins, measured from the title. The census used to occupy
 *  four lines between the two and no longer does -- it is four panels down the right-hand column
 *  now -- so the band above the table is the title and the headings and nothing else. */
const HEAD_Y0 = TITLE_Y + 15;
export const ROW_H = 18;
const FOOT_H = 30;
const PAD = 8;
const TEXT_PX = 12;
const TEXT_DY = 3;

/**
 * The right-hand column, which holds two sections: the processes parked in a call, and the census.
 *
 * Fixed rather than proportional, for `top`'s column reason -- the glyphs do not shrink with the
 * box, so a column that narrowed with the window would draw its rows over each other rather than
 * showing fewer.
 *
 * 300 and not the 250 it was, because the census moved here and its numerals are the widest string
 * either section carries: `METER_VALUE_MAX` is 30 characters, which at this size is 199 CSS px, and
 * a panel has to hold that plus its own padding with room for the warning to be worth clipping
 * into. `selfTest` asserts the fit rather than trusting the arithmetic here.
 */
const PANE_W = 300;
const PANE_GAP = 10;

/** The table's designed width, and the floor it is laid out at. A narrower client area clips the
 *  Right of the grid instead of squeezing it: The glyphs do not shrink with the box. */
const TABLE_W = 560;
/** The whole grid at its design width: Both pads, the table, the gap and the pane. */
export const GRID_W = PAD + TABLE_W + PANE_GAP + PANE_W + PAD;
/** How many table rows the default window is sized to fit. The live count is `maxRows`, derived
 *  From the client box. It is NOT how many rows are reachable — the wheel reaches the rest. */
export const ROWS_WANTED = 20;

/* THE PALETTE, BOUND AND NOT OWNED — `PALETTE` in `src/abi.mjs`, which every program and the
 * chrome read. The local names are what keep each draw site reading as prose about its own
 * surfaces.
 *
 * THE SEED CALL BELOW IS MODULE-SCOPE WORK AND THIS FILE'S HEADER FORBIDS THAT, so it is measured
 * rather than argued: one `paletteFor` plus these field reads is 0.00043 ms, against the 0.16 ms a
 * function body costs a process and the 5.60 ms the header prices module-scope work at (2026-12-16,
 * 2,000 iterations under node over the real frozen `PALETTE`). `paletteFor` answers a table that
 * `src/abi.mjs` already built, so what runs here is three comparisons and nine reads. */
let pal = paletteFor(SCHEME_DEFAULT);
let PAPER, INK, INK_DIM, HEAD_INK, RULE, CURSOR_FILL, LOSS_INK, INSIDE_INK, SELF_INK;

/**
 * BIND THIS MODULE'S COLOUR NAMES TO `scheme`'S PALETTE. THE ONE PLACE THE MAPPING IS WRITTEN.
 *
 * `let` AND NOT `const`, WHICH IS WHAT MAKES A SCHEME A SETTING RATHER THAN A DEFAULT: these were
 * read once at module load, so a reader who switched got it on the next program they opened and on
 * nothing already on screen. `src/bin/editor.mjs`'s own `bindPalette` carries the full argument.
 * A declaration split from its assignment is not a second copy -- each role is written here once.
 *
 * IT IS EXPORTED BECAUSE THE PROCESS OWNS THE SIGNAL AND THIS FILE OWNS THE COLOURS. A view issues
 * no syscall and reads no setting, so `src/bin/syscount.mjs` and `src/bin/inspect.mjs` each read
 * the scheme and call this; the drawing stays one definition and neither program holds a colour.
 */
export function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  PAPER = pal.PAPER;
  INK = pal.INK;
  INK_DIM = pal.INK_DIM;
  HEAD_INK = pal.HEAD_INK;
  RULE = pal.RULE;
  CURSOR_FILL = pal.SELECT_PLATE;
  /** A loss's ink, and `src/bin/top.mjs`' zombie ink and `src/bin/strace.mjs`' failed-call ink
   *  are the Same colour for the same reason: It is the one thing in the window a reader scans
   *  for, and a colour is the only way a table says that at a glance. */
  LOSS_INK = pal.FAIL_INK;
  /** A row whose calls all failed, or A process inside A call — the amber of a thing in flight. */
  INSIDE_INK = pal.INSIDE_INK;
  /** The observer's own row, dimmer than the rest. An honest row and not noise, so it is drawn
   *  rather Than hidden — but a reader looking for what the system is doing should not have to
   *  subtract this window by eye. `m` is the key that takes it out of the figures. */
  SELF_INK = pal.SELF_INK;
}
bindPalette(SCHEME_DEFAULT);

/** The mark for A figure that was NOT measured, and it is `src/bin/files.mjs`', `src/bin/top.mjs`'
 *  And `src/bin/strace.mjs`' mark for the same question. An empty cell reads as a broken column and
 *  a `0` reads as a measurement. `CLAUDE.md` §Known second copies carries the copy and what blocks
 *  the move; this is the fourth site and the block is unchanged — no program imports
 *  `src/libos/` statically, and this is needed at module scope by `COLUMNS`. */
const UNKNOWN_CELL = "—";

/** The unit letters for a count, and the index into them is the power of 1000. */
const COUNT_UNITS = ["", "K", "M", "G"];

/**
 * A count as at most five glyphs, which is the width the figure columns are priced for. Base 1000
 * and not 1024: A thousand syscalls is a thousand syscalls, which is the same split
 * `src/bin/top.mjs`' `perSec` makes between a count and a byte figure.
 *
 * A measured zero prints `0` and is NOT the unknown mark. The two are different claims and
 * collapsing them is the defect constraint 354 names, so the test is `== null` and never falsy.
 */
export function fmtCount(v) {
  if (v == null) return UNKNOWN_CELL;
  if (!(v > 0)) return "0";
  let n = v;
  let u = 0;
  while (n >= 1000 && u < COUNT_UNITS.length - 1) { n /= 1000; u += 1; }
  return (u === 0 ? String(Math.round(n)) : (n < 10 ? n.toFixed(1) : String(Math.round(n))))
    + COUNT_UNITS[u];
}

/**
 * A duration in microseconds, as at most eight glyphs including a decimal.
 *
 * `null` is the unknown mark and never A zero, which is this program's whole honesty claim about
 * the latency columns — and `--zero-untimed` is the world where it is not, scored as its own
 * control. A measured zero is impossible here (`performance.now()` is sub-microsecond and two
 * records of one call are never the same reading), so a `0.0` in a latency cell is evidence of the
 * defect rather than of a fast call.
 */
export function fmtUs(v, { zeroUntimed = false } = {}) {
  if (v == null) return zeroUntimed ? "0.0" : UNKNOWN_CELL;
  if (v >= 100000) return String(Math.round(v));
  return v < 10 ? v.toFixed(2) : v.toFixed(1);
}

/** A percentage as four glyphs, or the unknown mark when the denominator is 0. A share of nothing
 *  Is not 0% — it is a share that was never taken — and `0.0` there would claim every call
 *  succeeded in a row that has no calls in it. */
export function fmtPct(part, whole) {
  if (!(whole > 0)) return UNKNOWN_CELL;
  const v = (part / whole) * 100;
  return v >= 99.95 ? "100" : v.toFixed(1);
}

/* ── the census, as four meters ─────────────────────────────────────────────────────────────────
 * Every figure above the table is a part of a whole, and a bar is what a part of a whole looks
 * like. The band was three mono sentences holding eleven figures between them -- 105 characters on
 * the widest line -- and a reader asking "is the ring big enough" had to find two of those figures
 * and divide them by eye. The ratio is the reading; the numerals are the corroboration.
 *
 * Four meters because there are four questions, and each one is a question about a DIFFERENT
 * instrument, which is why they are not merged into a smaller number of wider lines:
 *
 *   ring        is the kernel's ring big enough to hold what this reader samples?
 *   sampled     how much of the run does the table below actually cover?
 *   in a call   how much of the live system is parked in a syscall right now?
 *   answered    did the calls those processes made come back?
 *
 * `frac` and `of` are TWO functions and the split is load-bearing. `frac` is a function of the
 * account alone, because it is sampled into the series `sample` keeps and drawn as a graph over
 * time -- and `sample` has no formatter and no control world to hand it. `of` answers the numerals
 * and the warning and takes the two things the account does not carry: `mib`, which arrives on
 * `state` from `env.std`, and `noCensus`, which is the negative control's world. A reading that
 * went into the history through a formatter would be a reading the history could not take.
 *
 * The warning belongs to that meter and to no other. A loss drawn on the meter it is a loss OF is a
 * loss a reader can act on: the three reader-side pairing losses sat on the same baseline as the
 * coverage figure they qualify and the ring's own `dropped` sat on another, and both read as one
 * undifferentiated amber margin.
 *
 * `frac` is `null` and never 0 for a ratio with no denominator, which is `fmtPct`'s rule and
 * constraint 354's: a share that was never taken is not a share of zero, and an empty bar would
 * claim it was. A null draws the track and the unknown mark, so the reader sees that the question
 * was asked and not answered.
 *
 * The figures are `fmtCount`'s five glyphs and not the raw integers. `524288 records` is six
 * glyphs of precision nobody reads off a capacity, and the room it costs is the room the warning
 * needs -- measured: the ring sentence alone was 70 characters, which at the design width leaves
 * 22 for a warning that can run to 34.
 */
const METERS = Object.freeze([
  Object.freeze({
    id: "ring",
    label: "trace ring buffer",
    /* The kernel's instrument and not the reader's: this bar is how full the ring is.
       **It saturates on the first lap and stays there**, because `TraceRing.available` is
       `min(written, capacity)` with no reader cursor (`src/kernel/trace.mjs`, whose docstring
       gives the reason: a cursor would make `stat` consume records). A 16 MiB ring is 524,288
       records, which a desktop writes in minutes -- so for most of a session this bar reads full
       and what moves is the `overwritten` figure beside it.
       That is stated rather than fixed, and the alternative was weighed: a bar of
       `available / written` -- the share of the run still readable -- moves for the whole session
       and answers "is the ring big enough" directly, but it is `1 - dropped/written` and so is the
       loss figure in disguise. `--no-census` is D7's control over whether this view REPORTS the
       loss, and a control that leaves the loss drawn as a bar with no figure beside it produces
       exactly the half-clean picture D7 exists to forbid. Occupancy keeps the control sharp. */
    frac: (a) => (a.ringCapacity > 0 ? a.ringAvailable / a.ringCapacity : null),
    of: (a, { mib, noCensus }) => ({
      text: `${fmtCount(a.ringAvailable)} of ${fmtCount(a.ringCapacity)}`
        + ` · ${mib(a.ringBytes)} MiB`,
      /* `dropped` is drawn only when there is one, and the undersized mark goes with it because an
         undersized ring is the other way the instrument itself can be the problem. A permanent
         `dropped: 0` trains a reader to stop reading the line; a figure that appears when it is
         non-zero is a figure they will see. `--no-census` is D7's world where it is omitted. */
      warn: noCensus ? "" : [
        /* Each clause stands on its own count, which is not the same as one gate over both: the
           gate was `dropped > 0 || undersized` with the figure drawn unconditionally after it, so
           an undersized ring that had not yet lapped drew `0 overwritten · ring undersized` -- a
           permanent zero on the one line whose own rule forbids one. */
        a.ringDropped > 0 ? `${fmtCount(a.ringDropped)} overwritten` : "",
        a.ringUndersized ? "ring undersized" : "",
      ].filter(Boolean).join(" · "),
    }),
  }),
  Object.freeze({
    id: "sampled",
    label: "trace coverage",
    /* Coverage, and it is deliberately NOT clamped to 100%: a window opened an hour after boot can
       never cover the records written before it existed, so the honest bar is short and says so.
       A meter that filled itself would hide exactly what `missed` is for. */
    frac: (a) => (a.ringWritten > 0 ? a.records / a.ringWritten : null),
    of: (a, { noCensus }) => ({
      text: `${fmtCount(a.records)} of ${fmtCount(a.ringWritten)} written`
        + ` · ${fmtPct(a.records, a.ringWritten)}%`,
      /* The reader's own three losses, and `missed` is the fourth and belongs to the sampling
         rather than to the ring -- which is why it is here and `overwritten` is up there. The
         distinction is the whole of `src/doc/syscount.txt`'s "missed is the loss the ring cannot
         see": the two have two causes and two fixes, and a reader who cannot tell them apart looks
         for a bigger ring to fix something no ring can fix. */
      warn: [
        !noCensus && a.missed ? `${fmtCount(a.missed)} missed` : "",
        a.lostEnters ? `${fmtCount(a.lostEnters)} enter(s) lost` : "",
        a.lostExits ? `${fmtCount(a.lostExits)} exit(s) lost` : "",
        a.mismatched ? `${fmtCount(a.mismatched)} mismatched` : "",
      ].filter(Boolean).join(" · "),
    }),
  }),
  Object.freeze({
    id: "parked",
    label: "processes in a syscall",
    /* The amber of a thing in flight, which is this file's own meaning for the colour: the pane on
       the right lists exactly these processes and a row whose calls all failed wears it too. The
       other three meters share one ink so their lengths stay comparable; this one is a different
       KIND of reading -- a state rather than a coverage -- and the colour says which. */
    ink: () => INSIDE_INK,
    frac: (a) => (a.procs > 0 ? a.parked / a.procs : null),
    of: (a) => ({
      /* Through `fmtCount` like every other meter, even though the process table's cap is four
         digits (constraint 17) and so never reaches a unit suffix. One formatter over every meter
         is what lets ONE `METER_VALUE_MAX` bound all four; a raw integer would need its own. */
      text: `${fmtCount(a.parked)} of ${fmtCount(a.procs)} processes`,
      /* The same mark the `answered` meter carries, and the repetition is the fix rather than a
         copy. A pid whose status could not be read is dropped from `procRows` (`sample`), so an
         unreadable process shortens THIS meter's numerator AND its denominator -- `3 of 7` where
         it was `3 of 8`, with the bar drawn over both. It had `warn: ""` and said nothing.
         The run this replaced covered every one of these figures at once: the old `live` line
         carried `procs`, `parked`, `procCalls`, `procReplies` and `procErrors` on one baseline and
         turned `LOSS_INK` whole whenever a read had failed, so splitting the figures onto two
         meters took the qualification off one of them. */
      warn: a.procUnread ? `${fmtCount(a.procUnread)} unreadable` : "",
    }),
  }),
  Object.freeze({
    id: "answered",
    label: "/proc reads answered",
    /* `/proc`'s own totals, over LIVE processes only, and the qualification is not a hedge: an
       exited process's counters are reaped with it, so these are not the system's lifetime totals
       and a meter labelled `calls` without it would claim they were. The label carries it -- the
       bar is replies over calls, which is a ratio only a live process can contribute to. */
    frac: (a) => (a.procCalls > 0 ? a.procReplies / a.procCalls : null),
    of: (a) => ({
      text: `${fmtCount(a.procReplies)} of ${fmtCount(a.procCalls)} live calls`,
      /* A failed read of `/proc` is a loss of its own and is not an error the system reported: the
         figures beside it are then short by an unknown amount, which is a different claim from
         `5 errors`. Both are drawn, because a reader needs to know whether the zero they are
         looking at was measured. */
      warn: [
        a.procErrors ? `${fmtCount(a.procErrors)} errors` : "",
        /* `procUnread` is this sample's count and not the window's lifetime total, which is the
           difference between a live reading and a scar. `procReadFailures` accumulates and never
           resets, so one process exiting between the `/proc` listing and its own status read --
           routine on a live desktop -- left this amber up for the life of the window while every
           later sample read everything successfully. A figure that is permanently non-zero is the
           figure a reader learns to skip, which is the rule the ring's own warning follows. */
        a.procUnread ? `${fmtCount(a.procUnread)} unreadable` : "",
      ].filter(Boolean).join(" · "),
    }),
  }),
]);

/** Where the table rows start, and therefore the height of the band above it. The census was four
 *  lines of this band and is now four panels down the right-hand column, so what is left is the
 *  title and the column heads. The heads sit 16 px above `HEAD_H` and the rule 3 px above, which is
 *  the spacing this band has always had. */
export const HEAD_H = HEAD_Y0 + 20;
const COLHEAD_Y = HEAD_H - 16;
const RULE_Y = HEAD_H - 3;

/* ── a census panel's own geometry, in CSS px ───────────────────────────────────────────────────
 * A meter was a LINE -- a label, a nine-pixel graph and its numerals, all on one baseline -- and is
 * now a BOX in the right-hand column: the label above, the graph filling the box's width, the
 * numerals under it, and the warning under those when there is one.
 *
 * The change is about the graph and not about the furniture. Sixty columns in a nine-pixel band is
 * a reading a reader has to squint at: the height carries the figure, so nine pixels is five
 * distinguishable levels and a sparkline is the most it could ever have been. A panel 44 px tall
 * over 280 px of width is a graph, and the room for it was already on the window -- the right-hand
 * column below the parked pane was empty for the whole height of the table.
 *
 * Every figure here is a part and `CEN_PANEL_H` is the sum, so a panel cannot be edited into
 * overlapping its neighbour: the stack's pitch IS the sum and not a second constant.
 */
const CEN_PAD = 8;
const CEN_LABEL_H = 15;
const CEN_VALUE_H = 15;
const CEN_WARN_H = 14;
/** Everything in a panel that is NOT the graph: the two pads and the three lines of text. */
const CEN_CHROME_H = CEN_PAD + CEN_LABEL_H + CEN_VALUE_H + CEN_WARN_H + CEN_PAD;
/**
 * The graph's own height, floored and capped, and a FUNCTION of the room because the seam above it
 * moves.
 *
 * The floor is what the stack is sized at: 44 px over about 280 of width is a graph, and it is what
 * fits four panels into the default window exactly. The cap is there because a graph taller than it
 * is wide stops reading as a series and starts reading as a bar chart of one column -- and because
 * four panels filling a 1,000 px column would put 200 px of empty track above every reading.
 *
 * This is what makes the census seam DO something. Anchored to the bottom with a fixed panel
 * height, dragging the seam up left a growing band of empty paper between the parked pane and the
 * census -- the divider moved and neither section used what it was given, which is the
 * live-looking control one step removed. The panels divide the room now, so a reader who wants
 * taller graphs drags the seam up and gets them.
 */
const CEN_GRAPH_MIN = 44;
/**
 * The graph's own FLOOR, which is not its minimum: `CEN_GRAPH_MIN` is what the stack is SIZED at
 * and this is the smallest band a panel degrades to before the stack gives up a panel instead.
 *
 * Two numbers because the question has two answers. 44 px is the height that makes a series
 * readable and it is what the default window is derived from, so it is the right RESTING figure;
 * but used as a hard floor it is what made the fourth meter disappear. The owner's report: *"on
 * reload of kernel syscall view the graphic disappears for more metrics. the graphic should
 * stay"*. Measured on this tree before the split, through `censusPanelsFor`: four panels at a
 * client box of 520 px and over, THREE at 440 to 500 and two at 400 and under.
 * `src/bin/syscount.mjs`
 * paints its first frame at `DEFAULT_H` and the first `WEV_CLIENT` then hands `relayout` the real
 * box, so a window the work area clamped shorter drew four graphs once and three ever after -- the
 * reading went away after the picture a reader had already seen, which is why it reads as a reload
 * losing it.
 *
 * Nine and not something rounder: it is the band the census HAD before the panels existed, and the
 * docstring above prices it -- five distinguishable levels, a sparkline. That is the honest
 * statement of what a degraded panel is worth, and it is still worth more than the alternative. The
 * band exists to refuse a reading that is simply absent (D7), so four sparklines beat three graphs
 * and a line of text naming what is missing, and the `+N more` run stays for the window too short
 * even for these.
 */
const CEN_GRAPH_FLOOR = 9;
/** How much of the right-hand column the census rests at, as a share. Under a half, so the parked
 *  pane stays the larger of the two: it names one process per row and a busy desktop has many,
 *  while the census has exactly four readings however much room it is given. */
const CEN_COLUMN_SHARE = 0.45;
const CEN_GRAPH_MAX = 120;
const cenGraphHFor = (room) => Math.max(CEN_GRAPH_FLOOR, Math.min(CEN_GRAPH_MAX,
  Math.floor(room / METERS.length) - CEN_CHROME_H));
/** A panel's pitch, which IS the sum of its parts and never a second constant: a panel cannot be
 *  edited into overlapping its neighbour. */
const cenPanelHFor = (room) => CEN_CHROME_H + cenGraphHFor(room);
/** The stack at its FLOOR, which is what the right-hand column gives up to the census when nothing
 *  has been dragged, and what the seam's resting position is derived from. */
const CEN_PANEL_H = CEN_CHROME_H + CEN_GRAPH_MIN;
const CEN_STACK_H = METERS.length * CEN_PANEL_H;
/** What the parked pane keeps when nothing has been dragged. Not a chosen number: at `DEFAULT_H`
 *  the right-hand column below the heads is `CEN_STACK_H` plus exactly this, so holding it is what
 *  makes `cenRestStackFor` an identity at and above the design height. */
const PANE_REST_H = 2 * ROW_H;
/**
 * The stack's resting FLOOR at a given window height -- the preferred stack where the column can
 * hold it with the pane at `PANE_REST_H`, and what the column affords where it cannot.
 *
 * `CEN_STACK_H` was that floor outright, and on a short window it is a floor the column cannot
 * reach: `seamFrame` then clamps the seam to `lo`, the census takes the whole column, the pane is
 * left its one-row minimum, and the seam has NO upward travel at all -- measured at a 440 px client
 * box, where the resting position and the floor were both 57. So the reading a reader lost could
 * not be dragged back, which is the second half of the report: *"the graphic should stay, and it
 * should be resizable as well"*.
 *
 * `Math.min` against the preferred stack and not `Math.max` against a second constant, so the
 * figure is continuous in the window height: a one-pixel resize across the point where the
 * preferred stack stops fitting moves the resting seam by one pixel, where a two-valued floor would
 * jump it 140.
 */
const cenRestStackFor = (h) => Math.min(CEN_STACK_H,
  h - FOOT_H - PANE_GAP / 2 - HEAD_H - PANE_REST_H);
export const DEFAULT_H = Math.max(HEAD_H + ROWS_WANTED * ROW_H, CEN_STACK_H + 80) + FOOT_H;
/** A panel's own top edge within the stack, and the four boxes a panel is made of, measured from
 *  it. One function per band, so a changed height moves everything below it and nothing else. */
const cenPanelTop = (i, room) => i * cenPanelHFor(room);
const cenLabelY = (top) => top + CEN_PAD;
const cenGraphTop = (top) => top + CEN_PAD + CEN_LABEL_H;
const cenValueY = (top, room) => cenGraphTop(top) + cenGraphHFor(room) + 3;
const cenWarnY = (top, room) => cenValueY(top, room) + CEN_VALUE_H;
const METER_TEXT_PX = TEXT_PX - 1;
/** The longest meter label, which prices the one text run a panel's heading costs. Derived and not
 *  a chosen number: a width hand-set to the longest string of the day is wrong the moment a string
 *  grows (`src/views/debugfs.mjs`' `TAB_W` incident). */
const METER_LABEL_MAX = Math.max(...METERS.map((m) => m.label.length));
/**
 * How many samples a meter's graph holds, and so how far back in time it reaches: at the one-second
 * refresh this window runs at, a minute.
 *
 * A COUNT of samples and not a span of seconds, because this view keeps no clock -- `sample` is
 * called by the program's own loop and the loop refreshes when at least `REFRESH_MS` has passed
 * (`makeRates`' rule in `src/bin/top.mjs`, constraint 333), so a graph labelled in seconds would be
 * labelled with the nominal figure and over-report by exactly the slip. The axis is "the last 60
 * readings" and the footer already says what the interval was.
 *
 * It bounds the op budget, which is what stops it being a free parameter: one `DL_FILL_RECT` per
 * column per meter, so 60 is 240 ops of the 2043 a batch may hold (constraint 293) before the table
 * has drawn a row. A column narrower than a device pixel is a column the reader cannot see, so the
 * count is also bounded below by `METER_BAR_MIN`: 60 columns over 72 CSS px is 1.2 px a column,
 * which at dpr 1 is the floor and the reason this is not 120.
 */
const SPARK_COLS = 60;
/** The series a meter has before its first sample. A frozen empty array and not a fresh `[]` per
 *  meter per frame: `render` runs on every keypress and this is module scope, where the cost of a
 *  table is 5.60 ms a process against 0.16 ms inside a function body (CLAUDE.md, `src/views/`). */
const EMPTY_SERIES = Object.freeze([]);
/**
 * The widest numerals a meter can carry, in characters, which is what prices the warning's room.
 *
 * The longest shape is `sampled`'s `NNNNN of NNNNN written \u00b7 NN.N%`, at 30: two `fmtCount`
 * figures of five glyphs each and `fmtPct`'s own four. The ring's is one shorter, at 28, and holds
 * a `mib` figure this file does not own -- it arrives on `state` from `env.std`, so its width is a
 * fact about another module and cannot be derived here.
 *
 * `fmtPct`'s worst is `NN.N` and NOT `100`, which is why the gate below runs a second account whose
 * coverage is a fraction: saturating every field to one value makes `records` equal `ringWritten`,
 * the percentage reads `100`, and the ceiling is tested one glyph short of its own worst case.
 *
 * Hand-set with a firing gate rather than derived, which is `PANE_RIGHT_MAX`'s shape in this file.
 * The reason is NOT module-scope cost: `selfTest()` is called at module scope two lines below the
 * gate and runs every `of` twice, so both routes pay the same, and a comment claiming otherwise
 * would have told a reader not to derive a figure they safely could.
 *
 * The reason is that a derived ceiling cannot be WRONG, and this one has to be able to be. The
 * width it bounds is shared with `meterWarnW`: a meter whose numerals grow takes room from every
 * warning on the band, and nothing clips a view's text (constraint 355). A figure computed from
 * the strings absorbs that silently and the first symptom is a loss drawn under a reading. A
 * figure a gate enforces makes it a diff.
 */
const METER_VALUE_MAX = 30;
/**
 * The room a meter's warning has, at a given table right edge: what is left after the widest
 * numerals a meter can carry, plus two glyphs of gap.
 *
 * Priced against `METER_VALUE_MAX` and never against the live string, which is the difference
 * between a bound and a coincidence. A budget measured off the numerals THIS sample holds lets a
 * short reading lend its room to a warning that the next sample's longer reading then has to draw
 * under -- and nothing clips a view's text (constraint 355), so the symptom is two strings over
 * each other on one baseline, in the one band this program keeps its losses in.
 */
/**
 * The width a panel's graph, numerals and warning each have, given the column they are drawn in.
 *
 * One derivation for all three, because they are all the panel's width less its own padding: a
 * graph that read one number and a warning that read another is the drift `src/views/debugfs.mjs`'
 * `TAB_W` incident is about, and here the symptom is a string drawn past the edge of its own box.
 * Nothing clips a view's text (constraint 355).
 *
 * The bar version of this was a derivation over the TABLE's right edge, with a floor, a ceiling and
 * a reserved warning width, because the graph, the numerals and the warning shared one baseline and
 * had to be fitted against each other. In a box they are stacked, so the only question left is how
 * wide the box is.
 */
const cenInnerW = (colW) => Math.max(1, colW - 2 * CEN_PAD);
/** The shortest loss phrase a meter can draw, in characters: `fmtCount` and `NNNNN overwritten`.
 *  A panel that fits fewer characters than this clips every warning to a stump, and a loss clipped
 *  to nothing is D7's defect. `selfTest` asserts the column clears it. */
const METER_WARN_MIN_CHARS = 17;

/* ── the two seams ─────────────────────────────────────────────────────────────────────────────
 * This view is three sections -- the table, the parked pane, and the census stack -- so it has two
 * dividers, and a reader may drag either. `src/views/seams.mjs` carries what a seam IS; these rows
 * carry only where each one rests and how far it may go.
 *
 * `of` is the derivation each divider already had, moved here so there is one of it. The seam sits
 * in the MIDDLE of the gap between the two sections, not on either section's edge: `PANE_GAP` is
 * paper belonging to neither, and a line on one section's edge reads as that section's border.
 *
 * The two are resolved in order, in `seamFrameOf`, and the order is load-bearing: the census seam
 * divides the right column, so its reach across the window depends on where the pane seam ended up.
 * Resolving both against the same box would make the census grabbable from inside the table.
 */
const SEAM_PANE = Object.freeze({
  id: "pane",
  axis: "x",
  of: (box) => box.w - PAD - PANE_W - PANE_GAP / 2,
  /* The table's own floor is the pad plus a section, and the pane's is the widest value a meter
   * draws -- so dragging the seam right stops where the census numerals would start to clip rather
   * than at an arbitrary width. Nothing clips a view's text (constraint 355), so past that point a
   * reading runs off the window's edge with no mark saying it did. */
  /* The table's own minimum and not just the section's: `SEAM_FLOOR` guards the section from
     being squeezed away, and the columns anchored from its RIGHT edge are carried left with it.
     Without the first term a 200 px drag drew `SYSCALL` and `COUNT` as nothing at all
     (`colMinWidth` carries the measurement). */
  /* A FUNCTION, though it does not read the box: `COLUMNS` is declared below this table and a
     `const` read by an object literal above its own declaration is a temporal dead zone, which
     throws at module load (301). */
  lo: () => Math.max(PAD + SEAM_FLOOR,
    PAD + colMinWidth(COLUMNS, TEXT_PX - 1, PAD) + PANE_GAP / 2),
  hi: (box) => box.w - PAD - PANE_GAP / 2
    - Math.ceil(METER_VALUE_MAX * METER_TEXT_PX * MONO_ADVANCE_PER_PX) - 2 * CEN_PAD,
});
const SEAM_CENSUS = Object.freeze({
  id: "census",
  axis: "y",
  /* A SHARE of the column, floored at the stack's own minimum and capped at four full panels.
   *
   * It was `CEN_STACK_H` outright, which is right at the design height and wrong above it: a
   * 1,400 px window put four 44 px graphs at the bottom and left 950 px of empty paper above them,
   * because the stack was anchored to the bottom and could not grow. The share is under a half so
   * the parked pane stays the larger of the two -- it names one process per row and a busy desktop
   * has many, while the census has exactly four readings however much room it is given.
   *
   * The floor is what keeps the default picture unchanged: at the design height the share computes
   * smaller than the stack's floor, so `Math.max` returns the floor and the resting position is the
   * one it always was.
   *
   * The floor is `cenRestStackFor` and no longer `CEN_STACK_H`, which is the same number at and
   * above the design height and a reachable one below it. Its docstring carries the measurement. */
  of: (box) => box.h - FOOT_H - PANE_GAP / 2 - Math.min(
    METERS.length * (CEN_CHROME_H + CEN_GRAPH_MAX),
    Math.max(cenRestStackFor(box.h), Math.round(box.h * CEN_COLUMN_SHARE)),
  ),
  /* One pane row below the heads at the top, and one whole census panel above the footer at the
   * bottom. The floor is what `censusPanelsFor` gives way to: a window too short for four panels
   * draws fewer, and the seam stops rather than the stack sliding under the footer. */
  lo: HEAD_H + ROW_H,
  hi: (box) => box.h - FOOT_H - CEN_PANEL_H,
});
/* `SEAMS` is spelled where the two section seams are, and the column rows are appended where they
   are declared -- `ALL_SEAMS` below. Two names rather than one because `SEAM_PANE`/`SEAM_CENSUS`
   are read by `seamFrameOf` above `COLUMNS`, and the column rows cannot exist up here. */
const SEAMS = Object.freeze([SEAM_PANE, SEAM_CENSUS]);

/**
 * The two seams resolved against one box, pane first. See `SEAMS` for why the order matters.
 *
 * `cols` is the columns actually DRAWN, and defaulting it to `COLUMNS` is not the same as omitting
 * it. `columnsFor` drops the four `timedOnly` columns whenever no call in the table carries a
 * duration -- the state its own docstring calls permanent on this kernel -- and `SEAM_COLS` is
 * built from `COLUMNS` at module scope, so their four boundaries stayed in the frame: drawn by
 * `seamOps`, answered by `seamAt`, and ignored by `colFrame`, which is given the dropped list. A
 * reader could grab a hairline across the bar column and drag a line attached to nothing. The
 * render comment claimed the opposite -- that a dropped column's boundary goes with it -- which is
 * the form of this defect that is worth recording: the code and the sentence beside it disagreed.
 */
function seamFrameOf(box, off, cols = COLUMNS) {
  const pane = seamFrame([SEAM_PANE], box, off);
  const left = pane[0].pos + PANE_GAP / 2;
  const census = seamFrame(
    [{ ...SEAM_CENSUS, span: () => [left, box.w] }], box, off,
  );
  /* The column boundaries resolve LAST, against the pane's OWN resolved position and not against
   * `PANE_W`. The table's right edge moves when a reader drags the pane, and that edge is every
   * boundary's far bound -- a second expression spelling the constant width would leave every
   * figure column where the undragged pane left it, which is the defect this view's sibling shipped
   * with (`bench/seams/probe.mjs --control track-ignores-the-seam`).
   *
   * The resolved edge rides ON the box, which is how `src/views/strace.mjs` carries `bandH` into
   * its own frame: a seam's `of` is handed the box and nothing else, so a stage that depends on an
   * earlier stage has to be told through it. `colHeads` rides the same way and carries the DRAWN
   * set, which the column rows resolve their divisions over: a content-sized table closes up over a
   * withheld column, so a row resolved against `COLUMNS` publishes a position the budget does not
   * agree with (`src/views/columns.mjs`' `colSeams`). */
  const drawn = new Set(cols.map((c) => c.head));
  const rows = SEAM_COLS.filter((r) => drawn.has(r.id.slice(4)));
  const bounds = seamFrame(
    rows,
    { ...box, right: pane[0].pos - PANE_GAP / 2, colOff: off, colHeads: [...drawn] },
    off,
  );
  return [pane[0], census[0], ...bounds];
}

/** The column boundaries resolved for a box, as `src/views/columns.mjs`' budget rows. One frame,
 *  read by the heads, the cells and the hit test alike. */
function colFrameOf(box, off, cols = COLUMNS) {
  const frame = seamFrameOf(box, off, cols);
  return colFrame(cols, frame, box.w - PAD - paneWidthOf(box, off) - PANE_GAP,
    TEXT_PX - 1, PAD);
}

/** Where the right column begins, and where its two sections meet. Both read the frame, so the
 *  hairline a reader grabs and the sections it divides cannot disagree. */
const paneLeftOf = (box, off) => seamFrameOf(box, off)[0].pos + PANE_GAP / 2;
const censusTopOf = (box, off) => seamFrameOf(box, off)[1].pos + PANE_GAP / 2;

/** What a pane dragged to `paneLeft` leaves the pane, in CSS px. The pane's width was a constant
 *  and is now a reading, so every call site that spelled `PANE_W` asks this instead. */
const paneWidthOf = (box, off) => box.w - PAD - paneLeftOf(box, off);

/**
 * The longest warning a meter can produce, in characters, and what the band's op budget is priced
 * against. The worst is `sampled`'s four reader-side losses at once, at 74; the others are shorter.
 *
 * Priced at the full 74 even though `meterWarnW` clips it to about 26 at the design width, and the
 * conservative direction is the right one: the budget must hold at the WIDEST window, where the
 * room is real and the whole string is encoded.
 *
 * A CEILING and not a measurement, which is why `selfTest` feeds every meter a saturating account
 * and refuses to load the module if one exceeds it. The band's cost is charged to `ROWS_CAP`, and
 * a batch one op over `DL_MAX_OPS` draws NOTHING (constraint 293) -- the same failure the pane-row
 * budget shipped, where a figure nobody asserted was under by two ops a row.
 *
 * It is NOT bounded by `meterWarnW`: that is the room the text is clipped INTO, and it grows with
 * the window, so pricing the budget from it would make a wider window cost more ops than the
 * budget allows. The bound is what the strings themselves can be.
 *
 * This pair replaced `rightBudget`, which measured the room off the LIVE left-hand string. Both
 * stop the two runs on one baseline being drawn over each other -- nothing clips a view's text
 * (constraint 355) -- but a budget taken from the live string is a budget that changes with the
 * sample, so a short reading lends its room to a warning the next sample has to draw under. The
 * old function also could not price an op budget, because a number that varies per sample is not
 * a bound.
 */
const METER_WARN_MAX = 74;
/**
 * The same two ceilings in BYTES, which is the unit `textOpCount` takes and the only unit an op
 * budget can be priced in: it is `1 + ceil(len / DL_TEXT_BYTES_PER_OP)` over the UTF-8 encoding,
 * and `encodeTextRun`'s own docstring says so.
 *
 * Two constants and not one, because the two uses need two units. A WIDTH is per glyph --
 * `meterWarnW` multiplies by `MONO_ADVANCE_PER_PX`, which prices one drawn character -- and a COST
 * is per byte. Every meter string carries at least one `\u00b7`, which is one character and two
 * bytes, so the two differ by construction and a single ceiling is wrong for one of them.
 *
 * It was one ceiling, in characters, fed to both. It happened to be safe -- 30 characters is 31
 * bytes and 74 is 77, and each pair lands in the same op bucket -- but the headroom was accidental:
 * three ops covers 48 bytes and five covers 96, so 74 characters of a 2-byte separator would have
 * encoded past 96 and cost an op nothing budgeted. That is the blank window of constraint 293 and
 * the `PANE_OPS_PER_ROW` incident again, from the opposite direction.
 *
 * Exact rather than slack, so the gate is a lever that moves: an added `\u00b7`-joined field fails
 * `selfTest` and the author edits the figure deliberately.
 */
const METER_VALUE_BYTES = 31;
const METER_WARN_BYTES = 77;
/** What the whole census band costs: per meter, a track, up to `SPARK_COLS` graph columns, the
 *  label, the numerals and a warning, each text run priced by asking `textOpCount` in the unit it
 *  reads. The graph's columns are the bound and not the count a sample draws -- a column with no
 *  reading behind it is skipped -- because an op budget has to hold at the full history. */
const METER_OPS = METERS.length * (1 + SPARK_COLS + textOpCount(METER_LABEL_MAX)
  + textOpCount(METER_VALUE_BYTES) + textOpCount(METER_WARN_BYTES))
  /* Plus the one run that names the panels a short window dropped. Priced at the worst case -- the
     whole label list -- and charged unconditionally, because an op budget is a bound and not a
     measurement of the window a reader happens to have. */
  + textOpCount(16 + METERS.reduce((n, m) => n + m.label.length + 2, 0));

/* ── the table's columns, as data ───────────────────────────────────────────────────────────────
 * A column is a header, a character budget and a function of a row — `top`'s and `strace`'s shape,
 * so a header cannot drift from the cell under it. It declares no position: `src/views/columns.mjs`
 * sizes each box from its own `max` and lays them out left to right.
 *
 * `max` is in characters and is what `SYSCOUNT_METRICS.cellFits` prices the grid against; the
 * renderer does not clip, so a cell longer than its room overruns its neighbour in silence
 * (`src/bin/strace.mjs`' `clipTo` carries the measurement behind that). It is also the box's width,
 * so a `max` wider than the widest cell is paper a reader scans across.
 *
 * `TIMED` is NOT A spare column. It is how many of `COUNT` had a measurable duration, so it is the
 * denominator of `LAT/ms`, `us/CALL` and `MAX/us` — and without it a reader cannot tell a quiet
 * call from a call whose enters were all lost. It is constraint 353's third loss made into a cell.
 */
const COLUMNS = [
  {
    head: "SYSCALL", max: 16, of: (r) => r.name,
    says: "the syscall, by name from the ABI's own table",
  },
  {
    head: "COUNT", max: 6, of: (r) => fmtCount(r.calls),
    says: "how many of it returned since this window opened",
  },
  {
    head: "FAIL", max: 6, of: (r) => fmtCount(r.fails),
    says: "how many of those returned a negative errno",
  },
  {
    head: "FAIL%", max: 5, of: (r) => fmtPct(r.fails, r.calls),
    says: "FAIL over COUNT, as a percentage",
  },
  {
    head: "LAT/ms",
    max: 9,
    timedOnly: true,
    of: (r, o) => (r.timed ? r.latMs.toFixed(1) : fmtUs(null, o)),
    says: "total wall time inside this call, in milliseconds",
  },
  {
    head: "us/CALL",
    max: 8,
    timedOnly: true,
    of: (r, o) => fmtUs(r.timed ? (r.latMs * 1000) / r.timed : null, o),
    says: "mean microseconds per call: LAT over TIMED",
  },
  {
    head: "MAX/us",
    max: 9,
    timedOnly: true,
    of: (r, o) => fmtUs(r.maxUs, o),
    says: "the slowest single call, in microseconds",
  },
  {
    head: "TIMED", max: 6, timedOnly: true,
    of: (r) => fmtCount(r.timed),
    says: "how many of COUNT had a measurable duration",
  },
];

/** The columns that have a datum, given the table. `timedOnly` marks the four whose every cell is
 *  `TIMED`'s own denominator or derived from it, so when no call in the table carries a duration
 *  all four hold the unknown mark in every row and the four heads name four empty columns.
 *
 *  A column of the unknown mark is not a reading, and it costs the width a reading would need: on
 *  this kernel these four are empty always, which is 286 of the table's 434 CSS px of figures
 *  spent on nothing. The caveat line above the headers already states the count the absence is
 *  made of, so dropping the columns removes a repetition rather than a fact — and `barBoxFor`
 *  puts a reading in the room they held. The moment a kernel stamps a real exit the predicate
 *  flips and all four come back, with nothing here to edit.
 *
 *  `--zero-untimed` keeps all eight, and that clause is not a courtesy. The flag's whole subject is
 *  the three latency columns printing `0.0` where they have no reading, which is the dishonest
 *  rendering `src/bin/syscount.mjs` registers as its own negative control, and `fmtUs(null, o)`
 *  is reached from no other cell in the table. Dropping those columns under the flag makes
 *  `syscount --zero-untimed` draw the same window as `syscount`, so the control moves nothing and
 *  reports the green of a control that cannot fire. `bench/syscount/probe.mjs` could not catch it:
 *  it calls `col.of(row, fmt)` directly and never `render`, so it scores cells this window would
 *  not have drawn. */
export const columnsFor = (table, fmt = {}) =>
  (fmt.zeroUntimed || table.some((r) => r.timed > 0)
    ? COLUMNS
    : COLUMNS.filter((c) => !c.timedOnly));

/**
 * The first order at or after `from` that the table can actually be put in.
 *
 * A `SORTS` row with no `availableOver` is always offered; one that declares the predicate is
 * offered only where it holds. The walk is bounded by `SORTS.length` and falls back to `from`,
 * because an empty table satisfies no predicate and a cycle that could not stop would hang the
 * window — `calls` has no predicate, so in practice the fallback is unreachable and it is here as a
 * bound rather than as a case.
 */
export function nextAvailableSort(from, table) {
  for (let i = 0; i < SORTS.length; i += 1) {
    const at = (from + i) % SORTS.length;
    const s = SORTS[at];
    if (!s.availableOver || s.availableOver(table)) return at;
  }
  return from;
}

/* The column boundaries, as seam rows. Declared HERE and not beside the other two seams, because
   they are derived from `COLUMNS` and a `const` read above its own declaration is a temporal dead
   zone reached only once a window exists (constraint 301).

   The band is the column head's row and not the table's. A divider down every row turns a list
   into a ruled grid, and the header is where a reader reaches for one; the seam's own `span`
   confines the drawing and the grab zone together, so the two cannot end up in different bands.

   `rightOf` reads `box.right` -- put there by `seamFrameOf`'s pane stage -- and falls back to the
   design edge for a caller that resolves these rows on their own. */
/* The head row is GRABBABLE down to one px past the rule, and DRAWN in down to the rule itself --
   the two last numbers. A boundary is a divider the full height of the header; it stops above the
   rule so the two marks do not overlap, and the grab zone reaches past it so a press on the rule
   still grabs the boundary. `src/views/seams.mjs` carries why the pair rides the span, and why a
   column boundary carries no grip. */
const COL_BAND = Object.freeze([
  COLHEAD_Y - 3, RULE_Y + 1, COLHEAD_Y - 3, RULE_Y,
]);
const SEAM_COLS = colSeams(
  COLUMNS,
  (box) => (Number.isFinite(box.right) ? box.right : box.w - PAD - PANE_W - PANE_GAP),
  () => COL_BAND,
  TEXT_PX - 1,
  PAD,
);

/* Every seam this view draws and hit-tests, in the order `seamAt` walks them. The two SECTION
   dividers come first, so a press where a column boundary meets the pane's own hairline goes to the
   pane -- `bench/seams/probe.mjs`' corner rule, stated here rather than left to the order two
   arrays happen to be spread in. */
const ALL_SEAMS = Object.freeze([...SEAMS, ...SEAM_COLS]);

/** The clear space between the last figure column and the bar beside it. */
const BAR_GAP = 14;

/**
 * The heading over the magnitude bar, and what the bar is a share OF. It had none, which is how the
 * caveat that used to sit on that row came to read as one.
 *
 * The connective is lower case where every other head on this row is capitals, and the departure is
 * deliberate on both counts a reader might object to. A head of two or more capitalised words is a
 * shouted run (`scripts/check_style.py` S3) and this file carries none; and a phrase reads as a
 * phrase, where a head of three capitalised words reads as three headings over one column.
 */
const BAR_HEAD = "% of COUNT";
/**
 * The widest the magnitude bar is drawn, in CSS px.
 *
 * It took every pixel the dropped columns had left, which at a maximized window is most of a
 * thousand -- and a bar whose whole content is a ratio stops carrying one somewhere around a
 * couple of hundred, past which its length is a POSITION and the eye has further to travel back to
 * the figure it belongs to than the comparison is worth. `METER_BAR_MAX`'s rule, on the row rather
 * than on the band, and the same figure for the same reason.
 *
 * The room this gives back is where the census graphs go, which is why it is a ceiling and not a
 * shorter derivation: the two readings have to be laid out from one number or the band and the
 * table disagree about where the right-hand column begins.
 */
const BAR_MAX_W = 240;
/**
 * Where the magnitude bar goes, in CSS px from the table's left edge, when `columnsFor` has dropped
 * the four timed columns.
 *
 * Derived from the columns' own anchors and never written as a pair of numbers: it is the room the
 * dropped columns held, less one gap after the last column that is still drawn, capped at
 * `BAR_MAX_W`. A moved column moves the bar, and `selfTest` asserts the two do not overlap — a bar
 * drawn over a figure is two marks a reader can read neither of, which is the overlap clause's own
 * subject.
 *
 * It reads the BUDGET's own `at` and never a column's own declaration, because a column declares no
 * position: the box is a prefix sum over the drawn table, so only a resolution says where a glyph
 * is. Read off the declaration instead, at a 1600 px window, the bar was drawn from 1010 while the
 * last drawn figure ended at 278.8 -- 731 px of paper between the figures and the bar that is
 * supposed to be beside them. `selfTest`'s non-overlap assertion holds either way, because a bar
 * too far RIGHT overlaps nothing.
 *
 * There is no bar in the full-column mode: the room is the columns'.
 */
const barBoxFor = (right, budget) => {
  /* The furthest right any cell's ink reaches, over the columns actually drawn. One justification,
     so `at` is every column's first pixel and its ink runs right from there. */
  const endsAt = budget.reduce((m, b) => Math.max(m, b.at + colInk(b.chars, TEXT_PX - 1)), 0);
  const x = endsAt + BAR_GAP;
  return { x, w: Math.max(0, Math.min(BAR_MAX_W, right - x)) };
};

/** Every column head, so a lookup of one is a membership test and not a scan written twice. */
const HEADS = new Set(COLUMNS.map((c) => c.head));

/**
 * The sort orders, as data, and the call count is first because it is bcc `syscount`'s default.
 *
 * A `cmp`, a label and the column head it orders by. The label is drawn, because a table whose
 * order a reader cannot read is a table whose top row means nothing; the head is drawn too, as the
 * one column lit brighter than the rest.
 *
 * **`head` is asserted against `COLUMNS` at module load** (`selfTest`), which is constraint 380's
 * rule applied to a mark rather than to a path: The first version of this derived the lit column by
 * prefix-matching the sort's id against the head's text, and `"call"` matched both `SYSCALL` and
 * `COUNT` — two columns lit for one order. A string a program draws must be derived from what it
 * names or asserted against it, and a prefix match is neither.
 *
 * `LAT` ranks by total and NOT by mean, which is `syscount -L`'s own choice: The question "what is
 * the kernel spending its time on" is answered by a total, and a mean ranks a single slow call
 * above ten thousand fast ones.
 *
 * Sorting by NAME lights `SYSCALL`, because that is the column the order is a property of.
 */
export const SORTS = Object.freeze([
  Object.freeze({ id: "calls", label: "calls", head: "COUNT", cmp: (a, b) => b.calls - a.calls }),
  Object.freeze({
    id: "lat",
    label: "total latency",
    head: "LAT/ms",
    cmp: (a, b) => b.latMs - a.latMs,
    /**
     * An order is offered only where its column has a reading, and this is the one that can lack
     * one. On a kernel that stamps an exit with its call's entry time no call has a duration, so
     * every `latMs` is the same value and `cmp` returns 0 for every pair: the table does not move,
     * the title row says "by total latency", and a reader reads the top row as the kernel's
     * costliest call. That is the live-looking control that silently does nothing — `CLAUDE.md`
     * names it, and Windows 7 draws an inapplicable caption command disabled rather than drawing it
     * live. Here the equivalent is to pass over it in the cycle.
     *
     * Measured and not declared: the predicate reads the table, so the order comes back by itself
     * on a kernel that answers, and no constant here has to be edited to let it.
     */
    availableOver: (table) => table.some((r) => r.timed > 0),
  }),
  Object.freeze({ id: "fails", label: "failures", head: "FAIL", cmp: (a, b) => b.fails - a.fails }),
  Object.freeze({
    id: "name", label: "name", head: "SYSCALL", cmp: (a, b) => (a.name < b.name ? -1 : 1),
  }),
]);

/* How many rows one draw can carry, derived rather than chosen — `top`'s derivation, for its
   reason: `winDraw` splits a batch at `DL_MAX_OPS` and the kernel refuses a batch whose `DL_TEXT`
   header is parted from its data records (constraint 293), so a list over the limit does not
   scroll, the window goes BLANK.

   `CHROME_OPS` covers the clear, the census band, the eight column headers, the rule, the
   clip and its reset, the pane's own rows at `PANE_ROWS_CAP`, the position line and the mode line,
   with slack. The final `- 1` is the PARTIAL row a mid-row scroll offset exposes: a viewport that
   fits N rows draws N+1 whenever the offset is not a multiple of `ROW_H`. */
const OPS_PER_ROW = COLUMNS.reduce((n, c) => n + textOpCount(c.max), 0) + 1;
/** The most rows the pane will draw, so the op budget is bounded by a constant and not by the
 *  Process count. A pane that drew one op per live process would put the table's own ops at the
 *  mercy of how many processes the desktop happens to have — which is `src/bin/strace.mjs`'
 *  `TICK_OPS_MAX` incident, where the step list went blank because the ticks were unbounded. */
const PANE_ROWS_CAP = 24;
/**
 * The widest left-hand pane cell: a pid padded to four glyphs, a space, and the longest name the
 * ABI's own syscall table holds. Read out of `SYS_NAME` rather than written as a number, because a
 * syscall added with a longer name would otherwise cost an op nothing had budgeted.
 */
const PANE_LEFT_MAX = 4 + 1 + SYS_NAME.reduce((n, s) => Math.max(n, s ? s.length : 0), 0);
/** The widest right-hand pane cell: `fmtUs`' own ceiling, which its docstring states as eight
 *  glyphs including the decimal, and `UNKNOWN_CELL` is shorter than that. */
const PANE_RIGHT_MAX = 8;
/**
 * What ONE pane row costs, derived from the two runs it emits — `OPS_PER_ROW`'s derivation, for
 * `OPS_PER_ROW`'s reason.
 *
 * **This term was `PANE_ROWS_CAP * 2`, and it was a live blank window.** Each pane row emits two
 * `encodeTextRun`s, and `textOpCount` is `1 + ceil(len / DL_TEXT_BYTES_PER_OP)` — so a row is four
 * ops, not two. Measured against the real constants: the fixed chrome plus 24 pane rows plus a full
 * table at `ROWS_CAP + 1` came to 2077 ops against `DL_MAX_OPS` of 2043, and a batch over the limit
 * is a batch the kernel refuses, which is a window that draws NOTHING. It needed a full table, 24
 * processes inside a call, and a mid-row scroll offset at once, which is why it was never seen.
 *
 * `bench/syscount/probe.mjs` could not catch it either: its grid clause computed the row budget
 * FROM `CHROME_OPS`, so it asserted the constant against itself and would have passed over any
 * value at all. The clause now derives the pane's cost from the same two strings this does.
 */
const PANE_OPS_PER_ROW = textOpCount(PANE_LEFT_MAX) + textOpCount(PANE_RIGHT_MAX);
/** The chrome that is neither the pane nor the census band: the clear, the title and its mode line,
 *  the eight column headers, the rule, the clip and its reset, the pane's own two headers and its
 *  rule, the position line and the caveat, with slack. A measured figure sits beside it in
 *  `selfTest`, which refuses to load the module if the worst batch this file can build does not fit
 *  `DL_MAX_OPS`.
 *
 *  The census band is NOT in this figure and is `METER_OPS` instead, derived from the meter table.
 *  It was three hand-written lines inside the 60 and is now four meters with five runs each; a
 *  hand-set total would have absorbed the change silently, and the thing it is charged to is
 *  `ROWS_CAP`. */
/* The seams are counted with the rest of the chrome and not left to the slack: `DL_MAX_OPS` is
 * spent by construction here and a batch ONE op over it draws nothing at all (constraint 293), so
 * an uncounted hairline is a window that goes blank at the widest row count rather than losing a
 * line. `SEAM_OPS_EACH` is `src/views/seams.mjs`' own figure, derived from what it draws. */
const SEAM_OPS = ALL_SEAMS.length * SEAM_OPS_EACH;
/* The header gloss, charged unconditionally though it is drawn only under a pointer. An op budget
 * is a bound and not a belief: a box paid for out of slack is a window that draws NOTHING at the
 * moment a reader points at a head (constraint 293), on a full table at a mid-row scroll offset --
 * which is the `PANE_OPS_PER_ROW` incident's exact shape and the worst time available to meet it.
 * `GLOSS_OPS` is `src/views/glosses.mjs`' own derivation from what it draws. */
const FIXED_CHROME_OPS = 35 + METER_OPS + SEAM_OPS + GLOSS_OPS;
const CHROME_OPS = FIXED_CHROME_OPS + PANE_ROWS_CAP * PANE_OPS_PER_ROW;
/** This view's row cap, leaving `reserve` ops for whatever draws after the table. The unified
 *  window passes its tab strip's cost; a standalone command passes nothing. */
export const rowsCapWith = (reserve = 0) => rowsCapFor(CHROME_OPS, OPS_PER_ROW, reserve);
const ROWS_CAP = rowsCapWith(0);

/**
 * **Which column head a pointer is on, or -1.**
 *
 * The one reading behind the header gloss, and it is HERE rather than in the program for constraint
 * 320's reason: a second reading of this view's band geometry is how a hover explains the column
 * next to the one being pointed at. `src/bin/syscount.mjs` asks and never measures.
 *
 * The band is the head row's own, `[COLHEAD_Y - TEXT_PX, RULE_Y]` -- the ink a reader is aiming at
 * and not the whole chrome above the rule, which would put a box under a pointer that was on the
 * title. The index is into the DRAWN columns and not into `COLUMNS`, because `columnsFor` may have
 * dropped four of them and an index into the declared table would explain the wrong head (284's
 * lesson, in the small).
 */
export function glossColAt(xCss, yCss, table, wCss, fmt = {}) {
  const cols = columnsFor(table, fmt);
  if (!cols.length) return -1;
  const i = colAtX(cols, [], wCss - PAD, TEXT_PX - 1, xCss, PAD);
  return glossAt(yCss, COLHEAD_Y - (TEXT_PX - 1), RULE_Y, i);
}

/**
 * The invariants that hold this file's data tables together, asserted at module load — the shape
 * `src/abi.mjs`, `src/kernel/trace.mjs` and `src/wm/chords.mjs` all use, and for `chords.mjs`'
 * reason: A table whose rows can disagree with each other refuses to load rather than drawing a
 * mark nobody can explain.
 *
 * Throws rather than returning, because a program that failed this would draw a wrong column lit
 * and nothing anywhere would say so. A thrown module is a process that does not start, which is the
 * loud failure.
 */
export function selfTest() {
  const fail = (why) => {
    throw new Error(`syscount.mjs selfTest: ${why}`);
  };
  // 380: Every sort's lit column must be a column that exists.
  for (const s of SORTS) {
    if (!HEADS.has(s.head)) {
      fail(`sort ${JSON.stringify(s.id)} lights ${JSON.stringify(s.head)}, which is not a column`);
    }
  }
  // Exactly one head per sort, or two columns light for one order — the defect this exists for.
  for (const s of SORTS) {
    const lit = COLUMNS.filter((c) => c.head === s.head);
    if (lit.length !== 1) fail(`sort ${s.id} lights ${lit.length} columns`);
  }
  // The head MUST fit its own cell budget. `max` is what the grid's gaps were priced against, and a
  // head wider than it overruns the column to its left at every ratio with nothing refused.
  for (const c of COLUMNS) {
    if (c.head.length > c.max) fail(`column ${c.head}'s head is wider than its max of ${c.max}`);
  }
  // The columns MUST NOT overlap at their widest, measured with the program's own mono arithmetic
  // at the design width. The renderer does not clip a text run, so an overlap is two figures drawn
  // over each other and a reader who cannot read either.
  const right = GRID_W - PAD - PANE_W - PANE_GAP;
  const size = TEXT_PX - 1;
  const spans = colFrame(COLUMNS, [], right, size, PAD).map((b) => ({
    head: b.head, lo: b.at, hi: b.at + b.max * size * MONO_ADVANCE_PER_PX,
  })).sort((a, b) => a.lo - b.lo);
  for (let i = 1; i < spans.length; i += 1) {
    if (spans[i].lo < spans[i - 1].hi) {
      fail(`${spans[i - 1].head} ends at ${spans[i - 1].hi.toFixed(1)} and ${spans[i].head} `
        + `starts at ${spans[i].lo.toFixed(1)} CSS px at the design width`);
    }
  }
  /* The reduced mode MUST be a strict subset and MUST cost no more per row than the budget. The
   * bar is one `DL_FILL_RECT` a row where four text columns were, so the reduced row is cheaper
   * than the one `OPS_PER_ROW` prices — but that is an arithmetic claim about `textOpCount` and
   * this asserts it rather than assuming it. A reduced row costing MORE would overrun `ROWS_CAP`
   * and the symptom is a blank window (constraint 293). */
  const reduced = columnsFor([{ timed: 0 }]);
  if (!(reduced.length < COLUMNS.length)) {
    fail(`columnsFor drops nothing over an untimed table; it returned all ${reduced.length}`);
  }
  if (columnsFor([{ timed: 0 }, { timed: 3 }]).length !== COLUMNS.length) {
    fail("columnsFor drops a column over a table where one row IS timed");
  }
  /* `--zero-untimed` keeps every column, or its own negative control cannot fire. The flag only
   * reaches `fmtUs(null, o)`, and the three cells that call it are three of the four this would
   * otherwise drop. */
  if (columnsFor([{ timed: 0 }], { zeroUntimed: true }).length !== COLUMNS.length) {
    fail("columnsFor drops a column under --zero-untimed, which is the flag's whole subject");
  }
  const reducedOps = reduced.reduce((n, c) => n + textOpCount(c.max), 0) + 1 + 1;
  if (reducedOps > OPS_PER_ROW) {
    fail(`a reduced row costs ${reducedOps} ops against a budget of ${OPS_PER_ROW}`);
  }
  /* The bar must sit BESIDE the last figure column it is drawn next to -- clear of its cells, and
   * one gap away and no further. The overlap clause above cannot see either half: the bar is a rect
   * and not a column, so it is in no `spans` list.
   *
   * Both halves, and the second is the one that was missing: a bar read off a column's own
   * declaration rather than off the budget was drawn 731 px right of the figures at a 1600 px
   * window, with every non-overlap test still satisfied. A mark too far from what it annotates is
   * the same defect as a mark on top of it, and only one of the two was asserted.
   *
   * Measured at the design width and at a window wide enough to separate the two readings, because
   * the error was proportional to the width and invisible at one figure. The budget is the resting
   * one -- an empty frame -- which is what `colFrame` falls back to. */
  const lastVisible = reduced[reduced.length - 1];
  for (const w of [right, GRID_W * 2]) {
    const budget = colFrame(reduced, [], w, TEXT_PX - 1, PAD);
    const bar = barBoxFor(w, budget);
    const lastRow = budget[budget.length - 1];
    const lastEnds = lastRow.at + colInk(lastRow.chars, TEXT_PX - 1);
    if (bar.x < lastEnds || !(bar.w > 0) || bar.x - lastEnds > BAR_GAP + 1) {
      fail(`at a ${w.toFixed(0)} px table the bar starts at ${bar.x.toFixed(1)} and is `
        + `${bar.w.toFixed(1)} wide, where ${lastVisible.head} ends at ${lastEnds.toFixed(1)} `
        + `and the gap is ${BAR_GAP}`);
    }
  }
  // A row MUST fit the op budget. `ROWS_CAP` below zero would mean one row of the table cannot be
  // drawn at all, and the symptom is a blank window (constraint 293).
  if (!(ROWS_CAP >= 1)) fail(`ROWS_CAP is ${ROWS_CAP}: one batch cannot carry a row`);
  /* A pane row MUST cost what the budget says it costs, counted by asking the encoder rather than
   * by deriving the figure a second time.
   *
   * The obvious assertion here — that `CHROME_OPS + (ROWS_CAP + 1) * OPS_PER_ROW` fits
   * `DL_MAX_OPS` — is INERT and was written first. `ROWS_CAP` is `floor((DL_MAX_OPS - CHROME_OPS) /
   * OPS_PER_ROW) - 1`, so that sum is bounded by `DL_MAX_OPS` whatever `CHROME_OPS` holds: it
   * loaded cleanly with `PANE_ROWS_CAP` at 400, and it would have loaded cleanly over the
   * under-count it was written to catch. A lever that cannot move reports the same green as a
   * passing check (`CLAUDE.md` §Verification).
   *
   * This one can move, because the two sides come from different places: `PANE_OPS_PER_ROW` adds up
   * `textOpCount`, and the right-hand side is the length of what `encodeTextRun` actually returns
   * for the widest strings a pane row can hold. The shipped budget of two ops a row fails it. */
  const paneWorst = encodeTextRun("9".repeat(PANE_LEFT_MAX), { x: 0, y: 0, size: 12, rgba: 0 })
    .length
    + encodeTextRun("9".repeat(PANE_RIGHT_MAX), { x: 0, y: 0, size: 12, rgba: 0 }).length;
  /* Every meter's own strings MUST fit the ceilings its op budget is priced against, measured by
   * running the meter's `of` over an account saturated in every field it reads rather than by
   * re-deriving the lengths here. A ceiling that is under is `METER_OPS` under, which is charged
   * to `ROWS_CAP`, and a batch over `DL_MAX_OPS` draws NOTHING (constraint 293).
   *
   * The account is saturated at the top of `fmtCount`'s own five-glyph domain and NOT at a
   * plausible figure: a five-digit input never reaches a unit suffix, so a ceiling tested against
   * one would be a ceiling tested against the easy case. `COUNT_SAT` is asserted against
   * `fmtCount` below rather than assumed -- `COUNT_UNITS` stops at `G`, so a count past 9.9995e12
   * renders SIX glyphs and `Number.MAX_SAFE_INTEGER` renders eight. That is a real property of
   * `fmtCount` and not of this band, and saturating past it would price every meter for a figure
   * no counter in this kernel can hold.
   *
   * `mib` is the program's and arrives on `state`, so the worst MiB figure is stood in for by a
   * string as long as one plausibly gets -- `src/libos/std.mjs`' `mib` is a `toFixed(1)` of a byte
   * count. `noCensus: false` is the world where the two gated warnings are drawn. */
  const COUNT_SAT = 9e12;
  if (fmtCount(COUNT_SAT).length > 5) {
    fail(`fmtCount(${COUNT_SAT}) is ${JSON.stringify(fmtCount(COUNT_SAT))}, which is past the five `
      + `glyphs its docstring promises, so the meters are priced against the wrong ceiling`);
  }
  const huge = COUNT_SAT;
  const sat = {};
  for (const k of ["ringBytes", "ringCapacity", "ringAvailable", "ringWritten", "ringDropped",
    "records", "enters", "exits", "names", "missed", "lostEnters", "lostExits", "mismatched",
    "procs", "parked", "procCalls", "procReplies", "procErrors", "procReadFailures",
    "procUnread"]) {
    sat[k] = huge;
  }
  sat.ringUndersized = true;
  /* The second account: every count saturated, but the three ratios made fractional, so `fmtPct`
     reaches its own four-glyph worst instead of the three `100` reads. */
  const partial = { ...sat, records: COUNT_SAT / 2, parked: COUNT_SAT / 2,
    procReplies: COUNT_SAT / 2 };
  const satEnv = { mib: () => "99999.9", noCensus: false };
  const utf8 = new TextEncoder();
  for (const m of METERS) for (const a of [sat, partial]) {
    const read = m.of(a, satEnv);
    /* Glyphs against the WIDTH ceiling and bytes against the COST ceiling, and both, because the
     * two are different quantities over the same string and a pass on one says nothing about the
     * other. `TextEncoder` is ambient and `src/libos/lockdown.mjs` does not take it. */
    if (read.text.length > METER_VALUE_MAX) {
      fail(`meter ${JSON.stringify(m.id)} draws ${read.text.length} glyphs of numerals against a `
        + `width budget of ${METER_VALUE_MAX}: ${JSON.stringify(read.text)}`);
    }
    if (read.warn.length > METER_WARN_MAX) {
      fail(`meter ${JSON.stringify(m.id)} draws a ${read.warn.length}-glyph warning against a `
        + `width budget of ${METER_WARN_MAX}: ${JSON.stringify(read.warn)}`);
    }
    const textBytes = utf8.encode(read.text).length;
    const warnBytes = utf8.encode(read.warn).length;
    if (textBytes > METER_VALUE_BYTES) {
      fail(`meter ${JSON.stringify(m.id)} encodes ${textBytes} bytes of numerals against an op `
        + `budget of ${METER_VALUE_BYTES}; a batch over DL_MAX_OPS draws NOTHING (293)`);
    }
    if (warnBytes > METER_WARN_BYTES) {
      fail(`meter ${JSON.stringify(m.id)} encodes a ${warnBytes}-byte warning against an op `
        + `budget of ${METER_WARN_BYTES}; a batch over DL_MAX_OPS draws NOTHING (293)`);
    }
  }
  /* The panel MUST hold its own widest numerals at the column's design width. They are the widest
   * string either section of the right-hand column carries, and nothing clips a view's text
   * (constraint 355) -- so a column narrower than its numerals draws them out of their own box and
   * over the window's edge, where there is no clause about the words that could see it.
   *
   * The warning is deliberately NOT asserted to fit: it runs to 74 characters and is clipped into
   * whatever is left, which is the arrangement it has always had. What is asserted is that there IS
   * room, because a loss clipped to nothing is D7's defect. */
  const innerAtDesign = cenInnerW(PANE_W);
  const numeralsNeed = METER_VALUE_MAX * METER_TEXT_PX * MONO_ADVANCE_PER_PX;
  if (!(innerAtDesign >= numeralsNeed)) {
    fail(`a census panel is ${innerAtDesign.toFixed(1)} CSS px wide inside its padding and its `
      + `widest numerals need ${numeralsNeed.toFixed(1)}; nothing clips a view's text (355)`);
  }
  if (!(monoFit(innerAtDesign, METER_TEXT_PX) > METER_WARN_MIN_CHARS)) {
    fail(`a census panel fits ${monoFit(innerAtDesign, METER_TEXT_PX)} characters of warning at `
      + `the design width, which is under the shortest loss phrase`);
  }
  /* The LABEL is the one panel string drawn WHOLE -- the numerals and the warning both go through
   * `clipTo` and it does not -- so it is the one with nothing in front of it, and nothing clips a
   * view's text (constraint 355): a label past its own box runs over the window's edge with no
   * mark saying it did.
   *
   * Against `METER_VALUE_MAX` and not against a width, because the two are the same bound stated in
   * the unit the label is written in. `SEAM_PANE`'s `hi` stops the drag exactly where the numerals
   * would begin to clip, so the NARROWEST panel a reader can reach is by construction the one that
   * fits `METER_VALUE_MAX` glyphs and no more -- a design-width assertion would pass a label that
   * only overruns once the seam is dragged, and re-deriving that width here would be a second copy
   * of the seam's own expression. */
  if (METER_LABEL_MAX > METER_VALUE_MAX) {
    fail(`the longest meter label is ${METER_LABEL_MAX} glyphs and the narrowest panel a seam `
      + `reaches fits ${METER_VALUE_MAX}; nothing clips a view's text (355)`);
  }
  if (PANE_OPS_PER_ROW !== paneWorst) {
    fail(`a pane row is budgeted ${PANE_OPS_PER_ROW} ops and the encoder emits ${paneWorst} for `
      + `the widest row it can hold; ${PANE_ROWS_CAP} of them is `
      + `${PANE_ROWS_CAP * (paneWorst - PANE_OPS_PER_ROW)} ops nothing accounted for, and a batch `
      + `over DL_MAX_OPS draws NOTHING (constraint 293)`);
  }
  return true;
}

selfTest();


/** How many rows a client box of `hCss` CSS px fits. The inverse of `DEFAULT_H`. */
const maxRowsFor = (hCss) =>
  Math.max(1, Math.min(ROWS_CAP, Math.floor((hCss - HEAD_H - FOOT_H) / ROW_H)));

/** The furthest the table MAY scroll, in CSS px: The rows that do not fit, and not one pixel more.
 *  One arithmetic with two callers — the live clamp and `SYSCOUNT_METRICS.maxScroll` for a driver
 *  outside the process — because a clamp a driver computes differently is a driver that aims past
 *  the end and reports the program wrong. */
export const maxScrollFor = (n, rowsFit) => Math.max(0, (n - rowsFit) * ROW_H);

/* ── what a key does here ───────────────────────────────────────────────────────────────── */

/** The keys this view answers. `src/views/debugfs.mjs` carries why the binding is data. */
export const KEYS = Object.freeze([
  Object.freeze({ sym: WKEY_DOWN, verb: "down" }),
  Object.freeze({ sym: WKEY_UP, verb: "up" }),
  Object.freeze({ sym: WKEY_HOME, verb: "first" }),
  Object.freeze({ sym: WKEY_END, verb: "last" }),
  Object.freeze({ byte: "s", verb: "sort" }),
  Object.freeze({ byte: "m", verb: "excludeSelf" }),
  Object.freeze({ byte: "z", verb: "zero" }),
  Object.freeze({ byte: "r", verb: "reread" }),
]);

/** Which verb an event asks for, or "". A keysym first: the two spaces are disjoint. */
export function verbOf(ev) {
  const sym = keysymOf(ev);
  if (sym) {
    const row = KEYS.find((k) => k.sym === sym);
    return row ? row.verb : "";
  }
  const text = new TextDecoder().decode(keyBytesOf(ev));
  const row = KEYS.find((k) => k.byte === text);
  return row ? row.verb : "";
}

/**
 * Which verb a press at `(xCss, yCss)` asks for, or "". The row bounds are the viewport band, so a
 * press on the census, the column heads or below the last drawn row finds nothing.
 *
 * The seams are tested FIRST, and the order is the whole of their reachability. A seam between the
 * table and the pane sits over the table's last column, so a row test that ran first would answer
 * `cursorTo:` for every press on the divider and the seam would never be grabbed. The reverse
 * costs the table 8 px of its rightmost column, which is paper: `barBoxFor` ends at `PANE_GAP`
 * from the seam by construction.
 */
export function pressVerb(st, xCss, yCss, down) {
  /* The SAME column set the render drew, or the press answers a boundary that is not on screen.
     `st.table` is what `columnsFor` reads, so the two cannot disagree. */
  const frame = seamFrameOf({ w: st.tableW || GRID_W, h: st.viewH || DEFAULT_H }, st.seamOffset,
    columnsFor(st.table || [], st.fmt || {}));
  const seam = seamPressVerb(st, frame, xCss, yCss, down);
  if (seam) return seam;
  if (yCss < HEAD_H || yCss >= HEAD_H + st.maxRows * ROW_H) return "";
  const i = SYSCOUNT_METRICS.rowAt(yCss, st.scroll);
  return i >= 0 && i < (st.table || []).length ? `cursorTo:${i}` : "";
}

/** The verb a RELEASE asks for, which is the only thing that ends a seam drag. The host forwards a
 *  buttonless pointer record for this; see `seamPressVerb` for why the drag is sticky. */
export function releaseVerb(st) {
  return st.seamHeld ? "seamDrop" : "";
}

/**
 * `verb` applied to `st`, the caller's own state object and the only thing mutated.
 *
 * `st` carries `{table, cursor, sortAt, excludeSelf, scroll, maxRows, account}`. The reducer owns
 * the cursor and the scroll that follows it, and the two flags; it issues no syscall, reads no clock
 * and touches no counter.
 *
 * `rebuild` and `zero` come back for the caller, and they are two returns and not one: REBUILDING
 * READS `counter.rows()` AND RE-RESOLVES THE SORT, which is the caller's table and the caller's
 * counter. A reducer that reordered the table here would be a second definition of the one place
 * the row count, the cursor's clamp and the pixels are made to agree (`rebuild` in
 * `src/bin/syscount.mjs`).
 */
export function applyVerb(st, verb) {
  const none = { changed: false, reread: false, rebuild: false, zero: false };
  /* The seam verbs are `src/views/seams.mjs`' and are answered there, so the four views do not
     carry four copies of what a drag is. It returns `null` for anything that is not one. */
  const seam = applySeamVerb(st, verb);
  if (seam) return seam;
  const clamp = (v) => Math.min(Math.max(0, v), maxScrollFor((st.table || []).length, st.maxRows));
  const setScroll = (v) => {
    st.scroll = v;
    if (st.account) {
      st.account.scrollCss = v;
      st.account.firstRow = SYSCOUNT_METRICS.firstRowAt(v);
    }
  };
  const ensureVisible = (i) => {
    const top = i * ROW_H;
    if (top < st.scroll) setScroll(clamp(top));
    else if (top + ROW_H > st.scroll + st.maxRows * ROW_H) {
      setScroll(clamp(top + ROW_H - st.maxRows * ROW_H));
    }
  };
  /* The cursor indexes the TABLE and not the viewport, so a reader can reach a row below the fold.
   * It answers whether anything moved, so an unmodified key at either end costs no repaint. */
  const moveCursorTo = (to) => {
    const table = st.table || [];
    if (!table.length) return none;
    const want = Math.max(0, Math.min(table.length - 1, to));
    if (want === st.cursor) return none;
    st.cursor = want;
    if (st.account) {
      st.account.cursorRow = want;
      st.account.cursorCall = table[want].name;
    }
    ensureVisible(want);
    return { changed: true, reread: false, rebuild: false, zero: false };
  };
  if (verb.startsWith("cursorTo:")) return moveCursorTo(Number(verb.slice(9)));
  switch (verb) {
    case "down": return moveCursorTo(st.cursor + 1);
    case "up": return moveCursorTo(st.cursor - 1);
    case "first": return moveCursorTo(0);
    case "last": return moveCursorTo((st.table || []).length - 1);
    case "sort":
      st.sortAt = (st.sortAt + 1) % SORTS.length;
      if (st.account) st.account.sorts = (st.account.sorts || 0) + 1;
      return { changed: true, reread: false, rebuild: true, zero: false };
    case "excludeSelf":
      st.excludeSelf = !st.excludeSelf;
      return { changed: true, reread: false, rebuild: true, zero: false };
    case "zero":
      if (st.account) st.account.zeros = (st.account.zeros || 0) + 1;
      setScroll(0);
      return { changed: true, reread: false, rebuild: false, zero: true };
    case "reread": return { changed: false, reread: true, rebuild: false, zero: false };
    default: return none;
  }
}

/**
 * `renderTrace`'s output, parsed back. `src/kernel/devfs.mjs` writes seven `key:\tvalue` header
 * lines and then one tab-separated row per record: `seq pid nr name kind r0 extra t`.
 *
 * It parses the served text and never A structure, because the text is the only thing a process can
 * see — which is also what makes this program evidence about the boundary rather than a view with a
 * private channel. `src/bin/strace.mjs` parses the same bytes with the same six lines, and the copy
 * is forced by the same allowlist: A shared parser would have to live somewhere both programs may
 * import. Since 446 that place exists -- a view module -- and this copy is left standing until the
 * two programs are unified rather than closed as a side effect of the directory appearing.
 *
 * A row with fewer than eight fields is skipped rather than partially read. `Number("")` is 0, so a
 * truncated row read field by field becomes a record about pid 0 doing syscall 0 — a plausible row
 * that never happened.
 */
export function parseTrace(text) {
  const head = Object.create(null);
  const rows = [];
  for (const line of String(text).split("\n")) {
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length === 2 && parts[0].endsWith(":")) {
      head[parts[0].slice(0, -1)] = parts[1];
      continue;
    }
    if (parts.length < 8) continue;
    rows.push({
      seq: Number(parts[0]), pid: Number(parts[1]), nr: Number(parts[2]), name: parts[3],
      kind: parts[4], r0: Number(parts[5]), extra: Number(parts[6]), t: Number(parts[7]),
    });
  }
  return { head, rows };
}

/** `key:\tvalue` lines into an object, which is the shape `/proc/<pid>/status` is written in for
 *  Exactly this reason: No parser (`src/kernel/procfs.mjs`). */
export function parseStatus(text) {
  const out = Object.create(null);
  for (const line of String(text).split("\n")) {
    const at = line.indexOf(":");
    if (at < 0) continue;
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

/** A fresh tally. Two per row — see `makeCounter`: One over every process and one over every
 *  Process but the observer, because `MAX/us` cannot be recovered by subtraction and a view that
 *  subtracted the rest would be right about four columns and wrong about one. */
const newTally = () => ({ calls: 0, fails: 0, timed: 0, untimed: 0, latMs: 0, maxUs: null });

/**
 * **the accumulator: Every reading of `/dev/trace` folded into one table.**
 *
 * It holds a tally per syscall NAME and an open-enter map, and nothing else — no record history. A
 * window left open for an hour therefore costs memory bounded by the ABI's syscall table and the
 * live process count, where keeping records would grow without bound inside a process whose whole
 * premise is that it holds only integers (constraint 15). `src/bin/strace.mjs` keeps records
 * because it must — a reader steps through them — and pays `HISTORY_MAX` for it; this program needs
 * the sums, so it keeps the sums.
 *
 * **the join is `seq` and nothing else.** It is monotonic and survives the ring's wrap
 * (`src/kernel/trace.mjs`), so "new" is exactly `seq > seenSeq` — no timestamps, no content
 * comparison, no guessing at overlap. Two readings of an idle system fold nothing in and cost three
 * calls, which is what makes the cadence affordable.
 *
 * **it carries open enters across readings**, which is the whole reason a cumulative counter can
 * time a call at all: `/dev/trace` serves a window, so a call that enters in one reading and exits
 * in the next has its two records in two different windows. A counter that paired within a reading
 * would withhold the duration of every call that straddled a boundary and report the withholding as
 * A lost enter.
 *
 * `selfPid` is A constructor argument and NOT A flag, because the `other` tallies have to be
 * maintained as the records arrive: A reader pressing `m` an hour in must get a figure that covers
 * the whole hour, not the records since the keystroke.
 */
export function makeCounter({
  selfPid = 0, naiveLatency = false, pairByNr = false,
} = {}) {
  /** The newest `seq` this counter has ever been fed. -1 for "nothing yet", which is a value no
   *  Record can have — `TR_SEQ` is a u32. */
  let seenSeq = -1;
  /** Name -> { name, nr, all, other }. Keyed by NAME and not by number, so it reads against
   *  `src/abi.mjs`' own table rather than against a column of integers, and a syscall that is
   *  renumbered does not silently merge with another's tally. */
  const by = new Map();
  /** The calls that have entered and not exited: Key -> { pid, nr, name, t }. */
  const open = new Map();

  let records = 0;
  let enters = 0;
  let exits = 0;
  let mine = 0;
  /* The four losses, each counted separately because they have four causes and A reader can act on
     the difference.
     `missed` — records the RING still had and this reader never asked for, because the window
       lapped between two readings. `dropped` in the ring's own header cannot see it: the ring
       dropped nothing (constraint 353).
     `lostEnters` — an exit with no open enter. Its latency is withheld.
     `lostExits` — a second enter for a pid that already had one open. Under this kernel a process
       is parked in the one call it issued, so the first call's exit record is gone. visible only
       because the map is PID-KEYED; `--pair-by-nr` is the world where it reads 0 for ever.
     `mismatched` — an exit whose open enter names a DIFFERENT call. One lost enter and one lost
       exit at once, and it is counted apart from both so that "the pairing is sound" is a reading
       of three zeros rather than of one. */
  let missed = 0;
  let lostEnters = 0;
  let lostExits = 0;
  let mismatched = 0;
  /**
   * A call that paired correctly and still carried no duration, because its exit's stamp did not
   * advance on its enter's.
   *
   * The fourth loss, and the only one that is not a loss at all. The other three are records the
   * reader did not get. This one is a record the reader got, holding a field the kernel does not
   * fill: `reply` in `src/kernel/kernel.mjs` writes `p.inflight.t` into the exit — its call's ENTRY
   * time — under a comment that names the consequence -- syscall duration is not in the trace --
   * a clock read per syscall having been judged more expensive than the record.
   *
   * So on this kernel it equals the number of paired calls, and `LAT/ms`, `us/CALL` and `MAX/us`
   * are the unknown mark down the whole table. It is counted rather than asserted so the window
   * can SAY that, and so the three columns light up by themselves if a kernel ever stamps a real
   * exit — the alternative was a program that hardcoded its own blankness and would go on drawing
   * it over a kernel that had started answering.
   */
  let unstamped = 0;
  /** The kernel-clock stamps of the oldest and newest records ever folded in. Kernel agent ms and
   *  Comparable only with each other — `src/kernel/trace.mjs` states the rule and `src/abi.mjs`
   *  carries it: Each agent has its own time origin, so only durations cross the boundary. Nothing
   *  here is ever compared with this program's own `performance.now()`. */
  let oldestT = null;
  let newestT = null;

  const rowFor = (name, nr) => {
    let row = by.get(name);
    if (!row) {
      row = { name, nr, all: newTally(), other: newTally() };
      by.set(name, row);
    }
    return row;
  };

  /** Add one completed call to a tally. `us` is `null` for a call whose duration was not
   *  Measurable, and the tally keeps the two apart rather than adding zero. */
  const charge = (t, failed, us) => {
    t.calls += 1;
    if (failed) t.fails += 1;
    if (us === null) { t.untimed += 1; return; }
    t.timed += 1;
    t.latMs += us / 1000;
    if (t.maxUs === null || us > t.maxUs) t.maxUs = us;
  };

  return {
    /**
     * Fold one parsed reading in. Returns what this reading contributed, so a caller can publish a
     * figure rather than a belief about one.
     */
    feed(parsed) {
      const rows = Array.isArray(parsed && parsed.rows) ? parsed.rows : [];
      if (!rows.length) return { folded: 0, missedHere: 0 };
      /* The gap is measured against what this reader had already seen, and the window is
       * Contiguous — so a hole can only be between two readings: The oldest `seq` of this one,
       * minus one past the newest of the last. Taken before the fold, because the fold moves
       * `seenSeq`. */
      let missedHere = 0;
      const oldest = rows[0].seq;
      if (seenSeq >= 0 && oldest > seenSeq + 1) missedHere = oldest - (seenSeq + 1);
      missed += missedHere;

      const fresh = rows.filter((r) => r.seq > seenSeq);
      seenSeq = rows[rows.length - 1].seq;
      /* The naive world's basis, and it is the oldest record of the reading rather than of the
       * History: That is what a reader writes first, and it is the figure
     * `bench/m32-strace/probe.mjs`
       * measured as producing `0.0 us` for a record at the window's edge. Computed here so the
       * control's arithmetic is in one place and cannot drift from the honest branch beside it. */
      const t0 = fresh.length ? fresh[0].t : 0;

      for (const r of fresh) {
        records += 1;
        if (r.pid === selfPid) mine += 1;
        if (oldestT === null) oldestT = r.t;
        if (newestT === null || r.t > newestT) newestT = r.t;
        const key = pairByNr ? `${r.pid}:${r.nr}` : String(r.pid);
        if (r.kind === "enter") {
          enters += 1;
          /* The row is created here as well as at the EXIT, and that is NOT A tidy-up. A call that
           * Has entered and not returned had no row at all in the first version of this, because
           * only `charge` created one — so a process parked in `poll` was invisible in a table
           * whose subject is what the kernel is doing right now, and `rows()`' `inflight` figure
           * was computed and then thrown away for want of a row to put it on. Measured:
           * `bench/syscount/probe.mjs`'s in-flight clause threw on the absent row. Its tallies
           * stay at zero, which is correct — an enter has no result to charge. */
          rowFor(r.name, r.nr);
          /* A second enter over an open one is A lost EXIT, and this is the branch
           * `--pair-by-nr` removes: With the key carrying `nr` the two live side by side and
           * nothing here can tell that a record went missing. */
          if (open.has(key)) lostExits += 1;
          open.set(key, { pid: r.pid, nr: r.nr, name: r.name, t: r.t });
          continue;
        }
        exits += 1;
        const had = open.get(key);
        open.delete(key);
        let us = null;
        if (had && had.nr === r.nr) {
          /* Measured and not assumed: the pair is correct, and the subtraction is still only a
           * duration where the exit's stamp advanced on the enter's — which on this kernel it never
           * does, `reply` writing the call's own entry time into its exit. Without this test the
           * expression differences a value against itself and every latency cell reads `0.0`,
           * which `fmtUs`'s docstring four hundred lines up declares impossible and therefore
           * evidence of exactly this defect. It shipped that way, with 40 of 40 clauses green,
           * because the fixture stamped its exits later than its enters (constraint 98). */
          if (r.t > had.t) us = (r.t - had.t) * 1000;
          else unstamped += 1;
        } else {
          if (had) mismatched += 1;
          else lostEnters += 1;
          /* The defect, as A world: An orphan dated from the window's start. Constraints 353/354 —
           * The invented figure is near 0.0 us for a record at the edge, which reads as an
           * instantaneous call rather than as a call nobody measured. */
          if (naiveLatency) us = (r.t - t0) * 1000;
        }
        const row = rowFor(r.name, r.nr);
        /* A call is charged at its EXIT, in both tallies, and `other` skips the observer's own.
         * See the header: An enter has no result, so counting it would put a call that may still
         * fail into `FAIL%`'s denominator. */
        charge(row.all, r.r0 < 0, us);
        if (r.pid !== selfPid) charge(row.other, r.r0 < 0, us);
      }
      return { folded: fresh.length, missedHere };
    },

    /**
     * The table, one row per syscall NAME seen, with `inflight` taken from the open map at report
     * time rather than accumulated — it is a live quantity and not a count of events, and a
     * cumulative "in flight" would only ever grow.
     *
     * `excludeSelf` picks the `other` tally, which was maintained alongside. It does NOT subtract:
     * `MAX/us` is not recoverable from two maxima, so a subtracting view would be right about four
     * columns and silently wrong about one.
     */
    rows({ excludeSelf = false } = {}) {
      const inflight = new Map();
      for (const o of open.values()) {
        if (excludeSelf && o.pid === selfPid) continue;
        inflight.set(o.name, (inflight.get(o.name) || 0) + 1);
      }
      const out = [];
      for (const row of by.values()) {
        const t = excludeSelf ? row.other : row.all;
        out.push({
          name: row.name,
          nr: row.nr,
          calls: t.calls,
          fails: t.fails,
          timed: t.timed,
          untimed: t.untimed,
          latMs: t.latMs,
          maxUs: t.maxUs,
          inflight: inflight.get(row.name) || 0,
        });
      }
      /* A row whose only calls were the observer's is dropped under `excludeSelf`, and is dropped
       * Rather than drawn as a line of zeros: A row reading `0 calls` in a table of calls made is a
       * row claiming the kernel was asked for something it was not. In-flight alone keeps a row,
       * because a call that has entered and not exited is a real thing the kernel is doing now. */
      return excludeSelf ? out.filter((r) => r.calls > 0 || r.inflight > 0) : out;
    },

    /** Every call currently open, so the caller can match a `/proc` `syscall:` field against the
     *  Record that opened it. A copy, because a view must not hold the counter's own map. */
    openCalls() {
      return [...open.values()].map((o) => ({ ...o }));
    },

    /** The counter's own census. `newestT` is the only stamp a duration may be measured against —
     *  See the declaration. */
    census() {
      return {
        records, enters, exits, mine, missed, lostEnters, lostExits, mismatched,
        unstamped,
        seenSeq, oldestT, newestT, openNow: open.size, names: by.size,
        minePct: records ? (mine / records) * 100 : 0,
        spanMs: oldestT === null || newestT === null ? 0 : newestT - oldestT,
      };
    },

    /** Start the accumulation over. The `z` key, and bcc's `syscount -i` resets the same way. The
     *  Open map goes too: An enter kept across a zero would time a call against records the table
     *  no longer counts. `seenSeq` is kept, because the records between the zero and the next
     *  reading were still seen — forgetting it would re-fold the whole current window and charge
     *  every call in it twice. */
    zero() {
      by.clear();
      open.clear();
      records = 0; enters = 0; exits = 0; mine = 0;
      missed = 0; lostEnters = 0; lostExits = 0; mismatched = 0; unstamped = 0;
      oldestT = null; newestT = null;
    },
  };
}

/**
 * **how long A process has been inside its call — as A floor, or NOT at all.**
 *
 * This is the one figure in the window that could not be measured the obvious way, and the refusal
 * is the interesting part. "Parked for N ms" wants `now - enterT`, and `now` in this process's
 * agent is not comparable with `enterT`, which is `performance.now()` in the kernel's agent: Each
 * agent has its own time origin, so only durations cross the boundary (`src/kernel/trace.mjs`'s
 * `TR_TIME` declaration states it, and `src/abi.mjs` carries the rule). Subtracting them would
 * produce a plausible number with no meaning at all.
 *
 * So it is measured against the newest record in the trace, which is the kernel's own clock on both
 * sides and therefore a real duration. It is a floor and is labelled one: Nothing has been written
 * since that record, so the process has been inside its call for at least this long.
 *
 * And it is withheld on any disagreement. `/proc` is read after the trace, so a process may have
 * entered a different call in between; if the open enter names a different `nr` than the status
 * file does, the two readings are about different calls and no figure is honest. Withheld, not
 * guessed.
 */
export function parkedSince(open, newestT, pid, nr) {
  if (newestT === null || !(nr >= 0)) return null;
  const had = open.find((o) => o.pid === pid);
  if (!had || had.nr !== nr) return null;
  /* Strictly greater, and the `>= 0` this replaces is the same defect `src/bin/wchan.mjs`'
   * `waitedFrom` carries the long form of. `newestT` is the newest record in the WINDOW and not
   * "now", so equality means this process's own enter IS the newest record: no later record exists,
   * so no elapsed time has been observed. That is not a floor of zero, it is no evidence of a floor
   * — and this function's own heading says the figure is "a floor, or not at all".
   *
   * It is also the common case rather than the rare one, because parking is what stops records
   * being produced: a process parks, nothing else runs, and its enter stays newest. So the process
   * that has been parked longest is exactly the one whose cell read `0.00 us`. */
  const us = (newestT - had.t) * 1000;
  return us > 0 ? us : null;
}

/**
 * This program's geometry and its arithmetic, exported, in CSS pixels — for the reason
 * `FILES_METRICS`, `TOP_METRICS` and `STRACE_METRICS` are: A driver outside the process has to know
 * where a row is, and a copy of these numbers is a copy that drifts.
 *
 * `makeCounter`, `parseTrace`, `parkedSince`, `fmtUs` and `fmtPct` are here because A clause MUST
 * NOT restate them. A check that wrote its own accumulator would assert its own belief about what
 * the kernel is doing; one that wrote its own formatter would assert its own belief about what the
 * unknown mark is.
 */
export const SYSCOUNT_METRICS = Object.freeze({
  HEAD_H, ROW_H, FOOT_H, PAD, TABLE_W, GRID_W, PANE_W, PANE_GAP, PANE_ROWS_CAP,
  TITLE_Y, COLHEAD_Y, RULE_Y, LEAD,
  /* The census band, as the numbers a driver outside the process needs to find a meter: which
     meters there are, where each one's baseline is, and the three x a line is built from. A probe
     that spelled any of these would be asserting its own layout against the one the view drew. */
  METERS, METER_TEXT_PX, SPARK_COLS,
  CEN_PAD, CEN_LABEL_H, CEN_VALUE_H, CEN_WARN_H, CEN_CHROME_H, CEN_PANEL_H, CEN_STACK_H,
  CEN_GRAPH_MIN, CEN_GRAPH_FLOOR, CEN_GRAPH_MAX, CEN_COLUMN_SHARE, cenGraphHFor, cenPanelHFor,
  PANE_REST_H, cenRestStackFor,
  cenPanelTop, cenLabelY, cenGraphTop, cenValueY, cenWarnY, cenInnerW,
  /** The room the stack divides, given the box and the seams a reader has dragged. Published
   *  because every panel's height comes out of it, so a driver outside the process reads the room
   *  rather than re-deriving the seam. */
  cenRoomFor: (hCss, off) => Math.max(0, hCss - FOOT_H - censusTopOf({ w: GRID_W, h: hCss }, off)),
  /** Where the census stack's first panel begins, given the client box's height AND the seams a
   *  reader has dragged. Below it is the stack and above it the parked pane, so this is the one
   *  seam between the right column's two sections and the one number a driver outside the process
   *  has to read to aim at either. Derived from the seam frame and not beside it: two derivations
   *  of one divider is how the hairline and the sections it separates come apart. */
  censusTopFor: (hCss, off) => censusTopOf({ w: GRID_W, h: hCss }, off),
  /** How many panels fit between that seam and the footer. A short window draws FEWER panels and
   *  never a panel over the footer: nothing clips a view's text (constraint 355), so a panel past
   *  the bottom edge is numerals drawn over the sampling line and a graph drawn off the window.
   *  `censusTopFor` floors at one row below the heads, so on a window too short for the stack the
   *  seam stops moving and this is what gives way instead. */
  censusPanelsFor: (hCss, off) => {
    const room = Math.max(0, hCss - FOOT_H - censusTopOf({ w: GRID_W, h: hCss }, off));
    return Math.max(0, Math.min(METERS.length, Math.floor(room / cenPanelHFor(room))));
  },
  METER_VALUE_MAX,
  ROWS_WANTED, ROWS_CAP, DEFAULT_H, TEXT_PX, OPS_PER_ROW, CHROME_OPS, PANE_OPS_PER_ROW,
  UNKNOWN_CELL, SAMPLE_MS, TRACE_PATH, MONO_ADVANCE_PER_PX,
  COLUMNS, SORTS,
  rowTop: (i) => HEAD_H + i * ROW_H,
  rowMid: (i) => HEAD_H + i * ROW_H + ROW_H / 2,
  rowTopAt: (i, scroll = 0) => HEAD_H + i * ROW_H - scroll,
  rowMidAt: (i, scroll = 0) => HEAD_H + i * ROW_H + ROW_H / 2 - scroll,
  rowAt: (yCss, scroll = 0) => Math.floor((yCss + scroll - HEAD_H) / ROW_H),
  firstRowAt: (scroll = 0) => Math.max(0, Math.floor(scroll / ROW_H)),
  maxRows: maxRowsFor,
  maxScroll: (n, hCss) => maxScrollFor(n, maxRowsFor(hCss)),
  /** Where the right pane starts, given the live grid width and the seams a reader has dragged. */
  paneLeftFor: (wCss, off) => paneLeftOf({ w: Math.max(GRID_W, wCss), h: DEFAULT_H }, off),
  /** The table's right anchor, which is what every `fromRight` column resolves against. */
  tableRightFor: (wCss, off) =>
    paneLeftOf({ w: Math.max(GRID_W, wCss), h: DEFAULT_H }, off) - PANE_GAP,
  /** The two seams, their positions and their bounds, resolved against one box. The hit test, the
   *  drawing and every geometry above read this one answer. */
  /* The FOURTH position is reserved and ignored, and the drawn column set is the FIFTH. The three
     views' fourth arguments already mean three different things -- `wchan`'s is the rows it drew
     and `strace`'s is which band is drawn -- and `bench/seams/probe.mjs` drives all three from one
     loop by passing a fourth that two of them ignore. Taking that position for `cols` made the
     probe hand this view the number 10 as a column table, which threw `cols.map is not a
     function` from inside the frame. */
  seamFrameFor: (wCss, hCss, off, _reserved, cols) =>
    seamFrameOf({ w: Math.max(GRID_W, wCss), h: hCss }, off, cols),
  SEAMS, SEAM_FLOOR,
  /* The column boundaries and what each column's cell is clipped to, published for a driver: a
     clause outside the process has to know where a boundary IS to press on it, and a copy of this
     arithmetic is a clause that agrees with itself about a grid nothing drew. */
  ALL_SEAMS, COL_BAND, COL_MIN_GAP, COL_MIN_CHARS,
  /* Floored at `GRID_W`, which is what `seamFrameFor` two rows up already does and what `render`
     does with `gridW`. Without it the budget a driver reads and the frame a driver reads are
     resolved against two different widths below the floor, and the two numbers are then about
     different tables: measured at `wCss = 700`, the frame put `col:COUNT` at 126.2 while the
     budget drew `COUNT` flush at 136.0 with its anchor at 178 -- a hairline 52 px from the column
     edge it is supposed to divide, with `render` itself correct, because `render` floors. A figure
     a driver reads must not be able to disagree with what the program drew. */
  /** `cols` is the subset a caller drew, for `src/views/wchan.mjs`' reason: a budget resolved over
   *  a different subset from the frame is a second table, and a caller that withholds a column
   *  deriving its own budget is a second definition of this one. */
  colBudgetFor: (wCss, hCss, off, cols) =>
    colFrameOf({ w: Math.max(GRID_W, wCss), h: hCss }, off, cols),
  /** Which column a text run at `xCss` belongs to, or `null`. The declared inverse of the budget's
   *  own `at`, so the match is exact and not a nearest-neighbour search — a tolerance here would
   *  let a 1 px rounding pick the column next door, and the columns are tens of CSS px apart. */
  columnOfX: (xCss, right) => colOfX(COLUMNS, right, TEXT_PX - 1, xCss, PAD),
  /** How wide `cols` characters of monospace are at `sizeCss`, in CSS px. Ratio-free, because
   *  `MONO_ADVANCE_PER_PX` is (see its docstring in `src/abi.mjs`). The one arithmetic the grid's
   *  own fit is argued from, so a clause prices the columns with the program's expression and not
   *  with its own. */
  monoWidth: (cols, sizeCss) => cols * sizeCss * MONO_ADVANCE_PER_PX,
  makeCounter, parseTrace, parseStatus, parkedSince, fmtCount, fmtUs, fmtPct,
});

/** One live pid's facts, or `null` for a pid that exited between the listing and the read. That is
 *  Not an error — it is the normal case for a sampler that ran while something exited — and a row
 *  of zeros for it would report a gone process as an idle one. */
export function statusOf(env, pid) {
  const text = env.std.readFileText(env, `/proc/${pid}/status`);
  if (typeof text !== "string") return null;
  const st = parseStatus(text);
  return {
    pid,
    state: st.state || "?",
    calls: Number(st.calls || 0),
    replies: Number(st.replies || 0),
    errors: Number(st.errors || 0),
    /* The call this process is parked in, or -1. `src/kernel/procfs.mjs` publishes it precisely
     * Because `state` is `running` for everything that is not a zombie, so without it "blocked in
     * `read`" is indistinguishable from "has not exited". `src/bin/ps.mjs` derives its `S`/`R`
     * column from it and `src/bin/strace.mjs` prints the number; this is the first reader to
     * resolve the number to a NAME, which `SYS_NAME` does and no table here. */
    syscall: Number(st.syscall ?? -1),
  };
}

/**
 * THE DRAWING, AS A TOTAL FUNCTION OF A STATE RECORD. It returns a display list and performs no
 * syscall, so the standalone program and the unified window draw the same picture from the same
 * expression and neither owns it. THE CALLER DRAWS: `render` must not know which window it is for.
 *
 * EVERY FIELD IS REQUIRED and there are no defaults. A missing one is a throw at the first read
 * rather than a panel drawn from `undefined` -- and a missing one is exactly what shipped when
 * `wchan` was split, so this is not a hypothetical (446).
 */
  /**
   * One reading: The trace first and the `/proc` walk second.
   *
   * The order is NOT arbitrary. The walk is one read per live process and the trace is one read
   * full stop, so reading `/proc` first would put this program's own calls into the window it is
   * about to ask for — making the observer the largest thing in its own table. It is
   * `src/bin/strace.mjs`' ordering and its reason.
   *
   * `spent` is counted and NOT estimated. Each `std.readFileText` is an open, at least one read and
   * A close, so three is its floor and the figure is labelled one in the man page rather than
   * dressed as exact.
   */
/**
 * Append this sample's reading of every meter to the series the band graphs.
 *
 * **In `sample` and never in `render`**, which is the whole of its correctness: `render` runs on a
 * resize, on a keypress, on a sort and on a scroll, and a history advanced there would read as the
 * system changing every time the reader touched the window. One push per sample is what makes the
 * x axis a time axis.
 *
 * A `null` is pushed and not skipped. A meter with no denominator this sample -- `/proc` refused,
 * the ring has no capacity yet -- is a column the graph leaves EMPTY, and dropping the entry would
 * shift every older reading one column to the right instead, which dates them wrongly. Constraint
 * 354's rule, on the time axis: a share that was never taken is not a share of zero.
 *
 * The ring is trimmed from the FRONT, so index 0 is the oldest and the last is `now`. `render`
 * reads the tail, so a shorter history draws fewer columns rather than a stretched graph -- a
 * window open for ten seconds must not look like a window open for a minute.
 */
export function pushSeries(account) {
  if (!account.series) account.series = {};
  for (const m of METERS) {
    const v = m.frac(account);
    const row = account.series[m.id] || (account.series[m.id] = []);
    row.push(v == null || !Number.isFinite(v) ? null : v);
    if (row.length > SPARK_COLS) row.splice(0, row.length - SPARK_COLS);
  }
}

export function sample(ctx) {
  const { env, std, account, counter } = ctx;
  let { procRows, traceHead } = ctx;
  /* One write-back for both exits. `rebuild()` is NOT here and must not be: it reorders the
   * table, re-resolves the sort, republishes the cursor and re-clamps the scroll, which are the
   * window's and not the reading's. The caller runs it on success only, which is already what
   * the control flow did -- an early errno skipped it. */
  const done = (code) => {
    Object.assign(ctx, { procRows, traceHead });
    return code;
  };
    let spent = 0;
    const text = std.readFileText(env, TRACE_PATH);
    spent += 3;
    if (typeof text === "number") return text;
    const parsed = parseTrace(text);
    traceHead = parsed.head;
    const got = counter.feed(parsed);

    const names = std.listDir(env, "/proc");
    spent += 3;
    const next = [];
    let failures = 0;
    if (Array.isArray(names)) {
      for (const entry of names) {
        if (!/^\d+$/.test(entry.name)) continue;
        const row = statusOf(env, Number(entry.name));
        spent += 3;
        if (row) next.push(row);
        else failures += 1;
      }
      next.sort((a, b) => a.pid - b.pid);
      procRows = next;
    } else {
      /* `/proc` itself refused, which is not the same as there being no processes. The previous
       * Reading is kept and the refusal is counted: Replacing the rows with an empty list would
       * draw a system with no processes in it, which is a picture no running system can have. */
      failures += 1;
    }
    /* Two fields and two tenses, which is `/proc/fsstat`'s own rule (constraints 353, 354): the
     * accumulator is what this window has missed since it opened and `procUnread` is what THIS
     * sample missed. The band draws a live reading, so the meters read the second; the first is
     * kept because "has this window ever been short" is a different question from "is it short
     * now", and a reader who only ever sees the live field cannot ask the first. */
    account.procReadFailures += failures;
    account.procUnread = failures;

    const c = counter.census();
    account.samples += 1;
    account.folded = got.folded;
    account.sampleCalls = spent;
    account.totalCalls += spent;
    account.ringBytes = Number(traceHead.bytes || 0);
    account.ringCapacity = Number(traceHead.capacity || 0);
    account.ringWritten = Number(traceHead.written || 0);
    account.ringDropped = Number(traceHead.dropped || 0);
    account.ringAvailable = Number(traceHead.available || 0);
    account.ringUndersized = Number(traceHead.undersized || 0);
    account.windowShown = Number(traceHead.shown || 0);
    account.records = c.records;
    account.enters = c.enters;
    account.exits = c.exits;
    account.missed = c.missed;
    account.lostEnters = c.lostEnters;
    account.lostExits = c.lostExits;
    account.mismatched = c.mismatched;
    account.unstamped = c.unstamped;
    account.mine = c.mine;
    account.minePct = c.minePct;
    account.openNow = c.openNow;
    account.names = c.names;
    account.traceSpanMs = c.spanMs;
    /* The coverage: This table's records against every record the kernel has ever written. NOT
     * Clamped and not expected to reach 100 — a window opened after boot can never cover the
     * records written before it, and a figure that pretended otherwise would be the one reading
     * that hides exactly what `missed` is for. */
    account.coveragePct = account.ringWritten ? (c.records / account.ringWritten) * 100 : 0;
    account.procs = procRows.length;
    account.procCalls = procRows.reduce((n, r) => n + r.calls, 0);
    account.procReplies = procRows.reduce((n, r) => n + r.replies, 0);
    account.procErrors = procRows.reduce((n, r) => n + r.errors, 0);
    account.procInflight = procRows.reduce((n, r) => n + Math.max(0, r.calls - r.replies), 0);
    account.parked = procRows.filter((r) => r.syscall >= 0).length;
    /* The census as a history, appended LAST, after every field this sample sets. A series taken
       half-way through would carry one reading from this sample and three from the one before,
       which is a graph of a state the system was never in. */
    pushSeries(account);
  return done(0);
}


export function render(state) {
  const {
    account, counter, cursor, excludeSelf, fmt,
    gridW, made, maxRows, mib, noCensus,
    procRows, px, scroll, seamHeld, seamOffset, selfPid, sortAt,
    table, viewH,
    /* Which head the pointer is on, or -1. Supplied by the program and never computed here: a
       renderer that hit-tested a pointer would hold the pointer's position, and `render` is a total
       function of its state by construction -- which is what lets a probe draw this window with no
       process and no pointer around it. -1 by DEFAULT, so every existing caller draws no box. */
    glossCol = -1,
  } = state;
  const first_ = SYSCOUNT_METRICS.firstRowAt(scroll);
  const shown = table.slice(first_, first_ + maxRows + 1);
  const bandH = Math.min(table.length * ROW_H - scroll, maxRows * ROW_H);
  /* One resolution of both dividers, read by the geometry below AND by the hairlines drawn at the
     end, so a reader grabs the line that is actually between the sections. */
  const box = { w: gridW, h: viewH };
  /* The columns that have a datum, and the bar that stands in for the ones that do not. ONE
   * derivation, read by the column heads, by the cells, by the bar and by where the caveat line
   * goes — so a head cannot be drawn over a column the rows do not fill, and the sentence
   * explaining an absence cannot be drawn anywhere but in the room the absence left.
   *
   * It is resolved BEFORE the frame, because the frame carries one boundary per drawn column and a
   * dropped column must not leave a hairline behind (`seamFrameOf`). */
  const cols = columnsFor(table, fmt);
  const frame = seamFrameOf(box, seamOffset, cols);
  const paneLeft = frame[0].pos + PANE_GAP / 2;
  const paneW = gridW - PAD - paneLeft;
  const right = paneLeft - PANE_GAP;
  /* Where the census stack begins, which is also where the parked pane has to stop. Anchored to
     the BOTTOM of the right-hand column and not to the pane's last row: the pane's length is the
     number of parked processes, which changes every sample, and a stack that followed it would
     slide four panels up and down the window while a reader was looking at one. */
  const cenTop = frame[1].pos + PANE_GAP / 2;
  const hair = Math.max(1, px(1));
  const ops = [{ op: DL_CLEAR, a0: PAPER }];

  /* Where each column sits NOW and how much of its cell survives, from the one seam frame already
     resolved above. `colFrame` is given `cols` and not `COLUMNS`, so a dropped column leaves no gap
     in the budgets -- and the boundary it owned is dropped with it, since `seamAt` only answers a
     row the frame still carries. `COLUMNS` rides beside it as the DECLARED table: the frame was
     resolved over the whole of it, and `colPack` is the one quantity a dropped column would
     otherwise change under a frame that cannot see the drop. */
  const budget = colFrame(cols, frame, right, TEXT_PX - 1, PAD);
  const budgetOf = (head) => budget.find((b) => b.head === head);
  const bar = cols.length < COLUMNS.length ? barBoxFor(right, budget) : null;
  const barTop = table.reduce((m, r) => Math.max(m, r.calls), 0);

  /* ── the title row: What the window is, and which mode the figures are in ───────────────────
   * The sort order and the self-inclusion both change what every cell means, so neither may be
   * invisible: A table ordered by total latency with its top row read as "the commonest call" is
   * A reader drawing the wrong conclusion from a correct figure. The strings are derived from
   * `SORTS` and from `selfPid` and are not written twice (constraint 380). */
  ops.push(...encodeTextRun("the kernel's own activity", {
    x: px(PAD), y: px(TITLE_Y), size: px(TEXT_PX + 1), rgba: INK, flags: DLT_BOLD,
  }));
  ops.push(...encodeTextRun(
    `by ${SORTS[sortAt].label} · ${excludeSelf ? `excluding pid ${selfPid}, this window`
      : "every process, this window included"}`, {
      x: px(right), y: px(TITLE_Y + 2), size: px(TEXT_PX - 2), rgba: INK_DIM, flags: DLT_RIGHT,
    },
  ));

  /* ── why the three latency columns are empty ────────────────────────────────────────────────
   * Not on the loss line above, and the separation is the point: those three are records the
   * reader did not get, and this is a field the kernel does not fill. A reader who cannot tell
   * them apart looks for a bigger ring to fix something no ring can fix.
   *
   * Drawn only when there is one, which is a meter warning's rule — and on this kernel there
   * always is, so the line is always up. That is the honest state of affairs and not a defect in
   * the line: `reply` stamps an exit with its call's entry time, so a paired call differences a
   * value against itself. If a kernel ever stamps a real exit, the count falls to zero, the line
   * goes away and the columns fill, with nothing here to edit.
   *
   * It is NOT a meter, and the reason is the whole of this block: a meter is a part of a whole and
   * this is a field that is absent. `unstamped of calls` would draw a bar that fills as the kernel
   * fails to stamp, which reads as a thing going right.
   *
   * It is drawn on the FOOTER, beside the sampling cadence, and the two moves it made before that
   * are both recorded here because each was a real defect. It began as a sentence on the census
   * band, where it needed 1473 CSS px to clear the run it shares a baseline with and so was drawn
   * over that run at every width this program opens at. It was then moved to the column heads'
   * row, in the room the dropped columns had left -- which put a footnote where a reader reads
   * HEADINGS, so `1215 call(s) carry no duration` read as the name of the column beside it. A
   * caveat is not a heading and a heading row is not a place to put one.
   *
   * The footer is where the other fact about the sampling already is, and it is the one band on
   * this window whose contents are all qualifications. The wording is four words rather than five:
   * `not timed` is what the empty columns say, and `carry no duration` was a sentence fragment
   * doing the work of a label. */
  /* The bar's own heading, left-aligned at the bar's left edge, which is where its own cells
     start. Without it the widest thing on this row had no name, and the first text that landed
     there -- a caveat -- was read as the name. */
  if (bar && bar.w > 0) {
    ops.push(...encodeTextRun(BAR_HEAD, {
      x: px(bar.x), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
      flags: DLT_BOLD | DLT_MONO,
    }));
  }
  for (const col of cols) {
    const b = budgetOf(col.head);
    ops.push(...encodeTextRun(colCell(col.head, b), {
      x: px(b.at), y: px(COLHEAD_Y), size: px(TEXT_PX - 1),
      // The lit column is the sort's own `head`, compared exactly. `selfTest` asserts it names a
      // column that exists, which is what a prefix match could not.
      rgba: col.head === SORTS[sortAt].head ? INK : HEAD_INK,
      flags: DLT_BOLD | DLT_MONO,
    }));
  }
  ops.push({
    op: DL_FILL_RECT, a0: px(PAD), a1: px(RULE_Y), a2: px(right - PAD), a3: hair, a4: RULE,
  });

  /* The viewport, and the rows MAY only paint inside it. It starts at `HEAD_H` and not at the
   * Rule three pixels above it, so a row scrolled up cannot touch the header or the rule. Both
   * extents floor at one surface pixel: The kernel refuses a degenerate clip and the refusal
   * takes the whole batch, so the window would go blank with no error anywhere
   * (`src/kernel/calls.mjs`). */
  ops.push({
    op: DL_CLIP,
    a0: 0, a1: px(HEAD_H), a2: Math.max(1, px(right)), a3: Math.max(1, px(maxRows * ROW_H)),
  });

  shown.forEach((row, n) => {
    const i = first_ + n;
    const top = SYSCOUNT_METRICS.rowTopAt(i, scroll);
    if (i === cursor) {
      ops.push({
        op: DL_FILL_RECT, a0: px(PAD), a1: px(top), a2: px(right - PAD), a3: px(ROW_H),
        a4: CURSOR_FILL,
      });
    }
    /* Three inks, and each is about A different fact. A row with a call in flight is amber —
     * Something is happening now; a row whose every call failed is the loss ink — the thing a
     * reader scans for; everything else is the dim figure ink with the NAME brighter, which is
     * `src/bin/top.mjs`' treatment of its own program-name column. */
    const allFailed = row.calls > 0 && row.fails === row.calls;
    const figureInk = allFailed ? LOSS_INK : (row.inflight ? INSIDE_INK : INK_DIM);
    /* The count as a LENGTH, in the room the four empty columns held. A column of five-glyph
     * figures is a column a reader has to read; a bar is a shape they see, and the shape is the
     * one question this program exists to answer. Scaled against the whole table's own top and
     * not against the rows in view, so scrolling does not rescale a bar a reader was comparing.
     *
     * The ink is the row's own, alpha-reduced — the same derivation and not a fifth colour
     * constant — so a row whose every call failed has a loss-coloured bar and a row with a call
     * in flight an amber one. One glyph-width floor, because a bar of zero px for a count of 1
     * reads as a count of 0, which is the unknown-mark-against-measured-zero confusion in
     * another unit (constraint 354). */
    if (bar && row.calls > 0 && barTop > 0) {
      ops.push({
        op: DL_FILL_RECT,
        a0: px(bar.x),
        a1: px(top + 4),
        a2: Math.max(px(2), px((bar.w * row.calls) / barTop)),
        a3: px(ROW_H - 8),
        a4: (figureInk & 0xffffff00) | 0x59,
      });
    }
    for (const col of cols) {
      const b = budgetOf(col.head);
      ops.push(...encodeTextRun(colCell(col.of(row, fmt), b), {
        x: px(b.at), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
        rgba: col.head === "SYSCALL" ? (allFailed ? LOSS_INK : INK) : figureInk,
        flags: DLT_MONO,
      }));
    }
  });

  /* The clip is dropped before the pane and the foot are drawn. A canvas clip only ever
   * Intersects, so the pane — which is to the right of the clip's width — would be cut away
   * entirely. The renderer also resets at the top of every batch, so this is not about leaking
   * state into the next paint; it is about the rest of this one. */
  ops.push({ op: DL_CLIP, flags: DLC_RESET });

  /* ── the pane: Who is inside the kernel right now ───────────────────────────────────────────
   * The one question `src/bin/top.mjs` cannot answer, because `state` reads `running` for
   * everything that is not a zombie. The `SINCE` figure is a floor against the newest trace
   * record — `parkedSince` carries why it cannot be anything else — and is the unknown mark
   * wherever the two readings disagree about which call it is. */
  const open = counter.openCalls();
  const newestT = counter.census().newestT;
  /* `BAR_HEAD`'s rule for the lower-case word: a phrase, not three headings. It was
     `INSIDE A CALL`, which is what a reader asked about -- a pane headed with a preposition says
     nothing about what is listed under it, and the answer is that these are the processes that are
     blocked in a syscall at this instant. */
  ops.push(...encodeTextRun("PARKED right now", {
    x: px(paneLeft), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
    flags: DLT_BOLD | DLT_MONO,
  }));
  /* The figure's unit *and* the fact that it is A floor, both in the head, because a column of
   * Durations with no "at least" on it is a column claiming an exact measurement. `parkedSince`
   * carries why no exact one is available. */
  ops.push(...encodeTextRun("WAITING us", {
    x: px(paneLeft + paneW), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
    flags: DLT_BOLD | DLT_MONO | DLT_RIGHT,
  }));
  ops.push({
    op: DL_FILL_RECT,
    a0: px(paneLeft), a1: px(RULE_Y), a2: px(paneW), a3: hair, a4: RULE,
  });
  /* How many rows this pane may draw: the room ABOVE the census stack, and not the table's own
     row count. The two sections share the right-hand column, so a pane bounded by the table would
     draw its rows straight through the first panel on any window with more than a handful of
     parked processes -- the table is the taller of the two by construction. */
  const paneRows = Math.max(0, Math.floor((cenTop - PANE_GAP - HEAD_H) / ROW_H));
  const parked = procRows.filter((r) => r.syscall >= 0);
  if (!parked.length) {
    ops.push(...encodeTextRun("nothing is inside a call", {
      x: px(paneLeft), y: px(HEAD_H + TEXT_DY), size: px(TEXT_PX - 1), rgba: INK_DIM,
      flags: DLT_MONO,
    }));
  }
  parked.slice(0, Math.min(PANE_ROWS_CAP, paneRows)).forEach((r, n) => {
    const y = HEAD_H + n * ROW_H + TEXT_DY;
    /* The NAME comes out of `SYS_NAME` and NOT out of A table here, which is what makes this the
     * First view in the system to say which call a process is parked in: `src/bin/ps.mjs` derives
     * an `S`/`R` letter from the same field and `src/bin/strace.mjs` prints the bare number. A
     * number with no name attached is the unknown mark, not a guess — `nr` is a u16 and the
     * table has 65 rows, so a number outside it is a record this program cannot read. */
    const call = SYS_NAME[r.syscall] || UNKNOWN_CELL;
    const since = parkedSince(open, newestT, r.pid, r.syscall);
    ops.push(...encodeTextRun(`${String(r.pid).padStart(4)} ${call}`, {
      x: px(paneLeft), y: px(y), size: px(TEXT_PX - 1),
      rgba: r.pid === selfPid ? SELF_INK : INSIDE_INK, flags: DLT_MONO,
    }));
    ops.push(...encodeTextRun(fmtUs(since, fmt), {
      x: px(paneLeft + paneW), y: px(y), size: px(TEXT_PX - 1),
      rgba: r.pid === selfPid ? SELF_INK : INK_DIM, flags: DLT_MONO | DLT_RIGHT,
    }));
  });

  /* ── the census, as four graphs over time, down the right-hand column ───────────────────────
   * One loop over `METERS`, so a meter is a panel of a stack and not a block of drawing code. Each
   * emits a box, a track, a column per sample in `account.series`, a label above the graph, the
   * newest reading's numerals under it, and its own warning under those when there is one.
   *
   * Two changes are folded into this block and each had its own reason.
   *
   * The reading became a SERIES because three of the four fractions sit near an end of their range
   * for most of a session: the ring saturates on its first lap, coverage and answered sit near 1,
   * so four bars reading the current figure carried one reading between them. What a reader wants
   * to know is whether a figure MOVED, which a length cannot say.
   *
   * The series became a BOX because a graph needs height. On one baseline it had nine pixels, which
   * is five distinguishable levels -- a sparkline, and the most it could ever have been there. The
   * room was already on the window: the right-hand column below the parked pane was empty for the
   * whole height of the table, and a panel 44 px tall is a graph a reader can read.
   *
   * It is drawn AFTER the table's clip is reset, with the pane, and that is not an ordering
   * preference: the clip is the table's rows band and a clip only ever intersects, so a panel drawn
   * inside it would be cut away entirely (constraint 293's neighbour -- the ops are emitted, the
   * pixels are not). */
  /* The room the stack has, which every panel's own height is divided out of. Measured from the
     seam a reader may have moved, so dragging it up makes the graphs taller rather than leaving
     paper behind. */
  const cenRoom = Math.max(0, viewH - FOOT_H - cenTop);
  const cenPanelH = SYSCOUNT_METRICS.cenPanelHFor(cenRoom);
  const cenGraphH = SYSCOUNT_METRICS.cenGraphHFor(cenRoom);
  const cenPanels = Math.max(0, Math.min(METERS.length, Math.floor(cenRoom / cenPanelH)));
  /* A window too short for the stack draws fewer panels, and SAYS which are missing. A reading
     that is simply absent is the defect D7 names -- a clean picture of an incomplete one -- and
     the meters are the band that exists to refuse it, so the band going quiet silently is the
     worst version of that. The names come from `METERS` itself, so a fifth meter needs no edit. */
  if (cenPanels < METERS.length) {
    ops.push(...encodeTextRun(clipTo(`+${METERS.length - cenPanels} more: `
      + METERS.slice(cenPanels).map((m) => m.label).join(", "),
    monoFit(cenInnerW(paneW), METER_TEXT_PX)), {
      x: px(paneLeft + CEN_PAD), y: px(cenTop + cenPanelTop(cenPanels, cenRoom) + CEN_PAD),
      size: px(METER_TEXT_PX), rgba: LOSS_INK, flags: DLT_MONO,
    }));
  }
  for (let i = 0; i < cenPanels; i += 1) {
    const m = METERS[i];
    const top = cenTop + cenPanelTop(i, cenRoom);
    const read = m.of(account, { mib, noCensus });
    const frac = m.frac(account);
    const ink = m.ink ? m.ink() : HEAD_INK;
    const innerW = cenInnerW(paneW);
    const fit = monoFit(innerW, METER_TEXT_PX);
    ops.push(...encodeTextRun(m.label, {
      x: px(paneLeft + CEN_PAD), y: px(cenLabelY(top)), size: px(METER_TEXT_PX), rgba: HEAD_INK,
      flags: DLT_MONO | DLT_BOLD,
    }));
    const graphTop = px(cenGraphTop(top));
    const graphH = px(cenGraphH);
    const graphX = px(paneLeft + CEN_PAD);
    const graphW = px(innerW);
    ops.push({
      op: DL_FILL_RECT, a0: graphX, a1: graphTop, a2: graphW, a3: graphH, a4: RULE,
    });
    /* The history, oldest at the left and `now` at the right edge of the track, one column per
       sample. The columns TILE: each one's x is the rounded boundary and its width is the next
       boundary minus this one, so 60 columns cover the track exactly at any panel width and no
       gap between them is a reading. A width floored at one device pixel, because a column the
       reader cannot see is a sample that did not happen as far as they can tell.
       Three heights and three meanings, and the distinctions are the whole of it. A null draws
       NOTHING: that column was never measured, and a column of zero there would claim it was. A
       measured zero draws a hairline along the bottom -- idle is a reading. Anything above zero
       draws at least a hairline and never more than the track, because a ring holding 5,257 of
       524,288 is 1.0% of the band and rounds to nothing: a column that vanished there would say
       the ring was EMPTY, which is the reading `src/views/strace.mjs`' census is built to refuse.
       The series is read from its TAIL. A window open for ten seconds draws ten columns against
       the right edge and leaves the rest of the track empty, rather than stretching ten readings
       across a minute's worth of axis -- which would be a graph of a history that does not
       exist. */
    const series = (account.series && account.series[m.id]) || EMPTY_SERIES;
    for (let k = 0; k < SPARK_COLS; k += 1) {
      const v = series[series.length - SPARK_COLS + k];
      if (v == null) continue;
      const x0 = graphX + Math.round((k * graphW) / SPARK_COLS);
      const x1 = graphX + Math.round(((k + 1) * graphW) / SPARK_COLS);
      const h = v > 0 ? Math.max(hair, Math.min(graphH, Math.round(graphH * v))) : hair;
      ops.push({
        op: DL_FILL_RECT, a0: x0, a1: graphTop + (graphH - h),
        a2: Math.max(hair, x1 - x0), a3: h, a4: ink,
      });
    }
    ops.push(...encodeTextRun(clipTo(frac == null ? UNKNOWN_CELL : read.text, fit), {
      x: px(paneLeft + CEN_PAD), y: px(cenValueY(top, cenRoom)), size: px(METER_TEXT_PX),
      rgba: INK_DIM, flags: DLT_MONO,
    }));
    if (read.warn) {
      ops.push(...encodeTextRun(clipTo(read.warn, fit), {
        x: px(paneLeft + CEN_PAD), y: px(cenWarnY(top, cenRoom)), size: px(METER_TEXT_PX),
        rgba: LOSS_INK, flags: DLT_MONO,
      }));
    }
  }

  /* Where the reader is in the table. It goes when it would not fit the client box — a run drawn
   * Past the bottom edge is a line a reader cannot see. */
  const footY = HEAD_H + Math.max(0, bandH) + 6;
  if (table.length > maxRows && footY + TEXT_PX <= viewH) {
    const last = Math.min(table.length, first_ + maxRows);
    ops.push(...encodeTextRun(`rows ${first_ + 1}-${last} of ${table.length}`, {
      x: px(PAD), y: px(footY), size: px(TEXT_PX - 1), rgba: INK_DIM, flags: DLT_MONO,
    }));
  }
  /* There is no key legend, and the refusal is `src/bin/top.mjs`' and length-bound: A legend that
   * Can only be written in the space left over is a legend that will be wrong. What is drawn is
   * the sample's own measured interval, because a cumulative table owes a reader the cadence it
   * was built at — `missed` is only legible beside it. The keys are in the man page and the path
   * is printed on stdout, derived from the program's own name. */
  const spanLine = (account.lastSampleMs > 0
    ? `sampling every ${(account.lastSampleMs / 1000).toFixed(1)}s`
      + ` · ${account.sampleCalls} calls per sample, this window's own`
    : `sampling every ${(SAMPLE_MS / 1000).toFixed(1)}s, nominal — no interval measured yet`)
    + (account.unstamped > 0 ? ` · ${fmtCount(account.unstamped)} calls not timed` : "");
  ops.push(...encodeTextRun(spanLine, {
    x: px(right), y: px(viewH - 14), size: px(TEXT_PX - 2), rgba: SELF_INK,
    flags: DLT_MONO | DLT_RIGHT,
  }));
  /* The seams LAST, over everything, because they divide what is already drawn. Drawing them
     before the sections would put the pane's own paper over the line between them -- the pane's
     rule and the census panels both fill, and a hairline under a fill is a hairline that is not
     there. The clip is already reset by the census block above. */
  ops.push(...seamOps(frame, box, px, seamHeld));
  /* The header gloss, last of all, because it is over everything by definition -- a box drawn
     before the rows would be painted over by the first row under it and a reader would see a flash.
     The clip is reset by the census block above, which is what lets it be drawn at all: the box's
     top is `RULE_Y + GLOSS_GAP`, ABOVE the viewport the rows are clipped to, so inside that clip it
     would be cut at its own first pixel.
     Its ops are already in `FIXED_CHROME_OPS`, so this push cannot overrun the batch -- see there
     for why that charge is unconditional. */
  if (glossCol >= 0 && glossCol < cols.length) {
    const says = cols[glossCol].says;
    const lines = glossLines(says);
    if (lines.length) {
      const g = glossBox(budgetOf(cols[glossCol].head).at, RULE_Y, lines, TEXT_PX - 1, right);
      ops.push(...glossOps(
        g, lines, { paper: PAPER, edge: RULE, ink: INK }, TEXT_PX - 1, px,
      ));
    }
  }
  return ops;
}
