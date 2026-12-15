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
// imports, so a view's import list is reviewed here or nowhere (391).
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
} from "/src/abi.mjs";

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
 *  A second copy of A path `src/bin/xray.mjs` ALSO spells, and the move is blocked for the reason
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
/** The first meter's baseline, and `meterY` the pitch down the census. The band's own height is
 *  derived from the LAST meter's baseline and so is declared below `METERS`, which needs the
 *  formatters — `src/bin/xray.mjs`' `COLHEAD_Y` incident is the reason it is derived at all: A
 *  band's content positioned from the band above it moves on its own when any height between them
 *  changes, and these four lines used to be three hand-written baselines. */
const METER_Y0 = TITLE_Y + 15;
const meterY = (i) => METER_Y0 + i * LEAD;
export const ROW_H = 18;
const FOOT_H = 30;
const PAD = 8;
const TEXT_PX = 12;
const TEXT_DY = 3;

/** The right-hand pane: The processes that are inside a call. Fixed rather than proportional, for
 *  `top`'s column reason — the glyphs do not shrink with the box, so a pane that narrowed with the
 *  window would draw its rows over each other rather than showing fewer. */
const PANE_W = 250;
const PANE_GAP = 10;

/** The table's designed width, and the floor it is laid out at. A narrower client area clips the
 *  Right of the grid instead of squeezing it: The glyphs do not shrink with the box. */
const TABLE_W = 560;
/** The whole grid at its design width: Both pads, the table, the gap and the pane. */
export const GRID_W = PAD + TABLE_W + PANE_GAP + PANE_W + PAD;
/** How many table rows the default window is sized to fit. The live count is `maxRows`, derived
 *  From the client box. It is NOT how many rows are reachable — the wheel reaches the rest. */
export const ROWS_WANTED = 20;

const PAPER = 0x10151bff;
const INK = 0xe8edf4ff;
const INK_DIM = 0x9aa5b4ff;
const HEAD_INK = 0xbcc8d6ff;
const RULE = 0x29313cff;
const CURSOR_FILL = 0x2d4a6bff;
/** A loss's ink, and `src/bin/top.mjs`' zombie ink and `src/bin/xray.mjs`' failed-call ink are the
 *  Same colour for the same reason: It is the one thing in the window a reader scans for, and a
 *  colour is the only way a table says that at a glance. */
const LOSS_INK = 0xe8946cff;
/** A row whose calls all failed, or A process inside A call — the amber of a thing in flight. */
const INSIDE_INK = 0xc8b06cff;
/** The observer's own row, dimmer than the rest. An honest row and not noise, so it is drawn rather
 *  Than hidden — but a reader looking for what the system is doing should not have to subtract this
 *  window by eye. `m` is the key that takes it out of the figures. */
const SELF_INK = 0x6b7684ff;

/** The mark for A figure that was NOT measured, and it is `src/bin/files.mjs`', `src/bin/top.mjs`'
 *  And `src/bin/xray.mjs`' mark for the same question. An empty cell reads as a broken column and a
 *  `0` reads as a measurement. `CLAUDE.md` §Known second copies carries the copy and what blocks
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
    label: "ring",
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
    label: "sampled",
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
    label: "in a call",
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
    label: "answered",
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

/** Where the table rows start, and therefore the height of the whole census-and-header band.
 *  Derived from the LAST meter's baseline, so adding a fifth meter moves the column heads with it
 *  rather than drawing the new meter over them. `LEAD + 20` reproduces the spacing this band has
 *  always had between its last census line and the column heads: the shipped constants were a last
 *  baseline at 45 and a `COLHEAD_Y` of 62, which is 17 px, and the heads sit 16 px above
 *  `HEAD_H`. */
export const HEAD_H = meterY(METERS.length - 1) + LEAD + 20;
const COLHEAD_Y = HEAD_H - 16;
const RULE_Y = HEAD_H - 3;
export const DEFAULT_H = HEAD_H + ROWS_WANTED * ROW_H + FOOT_H;

/* ── a meter's own geometry, in CSS px ──────────────────────────────────────────────────────────
 * The label is right-aligned so the four bars share one left edge: four bars that start at four
 * different x are four bars a reader cannot compare at a glance, which is the whole reason the
 * numerals were replaced. `METER_LABEL_W` is DERIVED from the longest label and is not a chosen
 * number -- `src/views/debugfs.mjs`' `TAB_W` carries the incident, which is the same one: a width
 * hand-set to the longest string of the day is a width that is wrong the moment a string grows,
 * and here the symptom would be a label drawn over its own bar.
 *
 * `MONO_ADVANCE_PER_PX` is an upper bound on a mono glyph, so a width derived through it is wide
 * enough and never tight. The size is `TEXT_PX - 1`, which is what every census run is drawn at.
 */
const METER_TEXT_PX = TEXT_PX - 1;
const METER_LABEL_MAX = Math.max(...METERS.map((m) => m.label.length));
const METER_LABEL_W = Math.ceil(METER_LABEL_MAX * MONO_ADVANCE_PER_PX * METER_TEXT_PX);
const METER_GAP = 8;
/** The bar's own box within a meter's line. `DL_TEXT`'s `y` is the TOP of the glyph box
 *  (`src/wm/surface.mjs` sets `textBaseline = "top"`), so a bar centred on the text is inset from
 *  that top rather than hung off a baseline -- `(METER_TEXT_PX - METER_BAR_H) / 2` rounded down. */
const METER_BAR_H = 9;
const METER_BAR_DY = Math.floor((METER_TEXT_PX - METER_BAR_H) / 2);
const METER_BAR_X = PAD + METER_LABEL_W + METER_GAP;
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
 * How long a bar is, at a given table right edge: whatever is left once the label, the numerals and
 * a warning worth reading have their room, clamped at both ends.
 *
 * **Derived, and the fixed version is the defect this replaces.** It was 72 CSS px,
 * which is the width a bar needs and not the width a window has: at 918 CSS px of client area the
 * band drew four 72 px bars and their numerals inside the leftmost 350, with nearly 300 px of the
 * table's own width carrying one occasional warning. A reader with a wide window got a narrow
 * instrument, which is the opposite of what more room should buy -- and a bar is the one thing here
 * that reads BETTER the longer it is, since its whole content is a length.
 *
 * `METER_BAR_MIN` is the old figure, kept as the floor: a window at `TABLE_W` must still draw a bar
 * a reader can compare, and 72 is the width that was measured legible. `METER_BAR_MAX` stops a very
 * wide window turning the band into four rules across the screen -- past about 240 px its length
 * stops carrying a ratio and starts carrying a position, and the eye has further to travel back to
 * the numerals than the comparison is worth.
 *
 * `METER_WARN_MIN` is the room a warning keeps whatever the bar does, in characters: `fmtCount` and
 * the shortest loss phrase, `NNNNN overwritten`, which is 17. A bar that grew into this would buy
 * its own length by clipping a loss, and a loss clipped to nothing is D7's defect.
 */
const METER_BAR_MIN = 72;
const METER_BAR_MAX = 240;
const METER_WARN_MIN = 17;
const meterBarW = (right) => {
  const room = right - METER_BAR_X - 2 * METER_GAP
    - (METER_VALUE_MAX + METER_WARN_MIN) * METER_TEXT_PX * MONO_ADVANCE_PER_PX;
  return Math.round(Math.max(METER_BAR_MIN, Math.min(METER_BAR_MAX, room)));
};
/** Where a meter's numerals start, which is after its bar and so moves with it. The bar and the
 *  numerals MUST read one derivation: two call sites that each worked out where the bar ends is the
 *  drift `src/views/debugfs.mjs`' `TAB_W` incident is about, one axis over. */
const meterValueX = (right) => METER_BAR_X + meterBarW(right) + METER_GAP;
const meterWarnW = (right) => right - meterValueX(right)
  - (METER_VALUE_MAX + 2) * METER_TEXT_PX * MONO_ADVANCE_PER_PX;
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
  + textOpCount(METER_VALUE_BYTES) + textOpCount(METER_WARN_BYTES));

/* ── the table's columns, as data ───────────────────────────────────────────────────────────────
 * A column is a header, an anchor, an alignment, a character budget and a function of a row —
 * `top`'s and `xray`'s shape, so a header cannot drift from the cell under it. `x` is a distance
 * from the table's left edge and `fromRight` a distance from its right edge; a column declares
 * exactly one and `colX` resolves it.
 *
 * One left anchor and seven right ones, so a window made wider grows the one gap that benefits
 * from the room — after `CALL`, where the longest syscall name goes — and every figure keeps the
 * glyph room it was priced for. `max` is in characters and is what `SYSCOUNT_METRICS.cellFits`
 * prices the grid against; the renderer does not clip, so a cell longer than its room overruns its
 * neighbour in silence (`src/bin/xray.mjs`' `clipTo` carries the measurement behind that).
 *
 * `TIMED` is NOT A spare column. It is how many of `CALLS` had a measurable duration, so it is the
 * denominator of `LAT/ms`, `us/CALL` and `MAX/us` — and without it a reader cannot tell a quiet
 * call from a call whose enters were all lost. It is constraint 353's third loss made into a cell.
 */
const COLUMNS = [
  { head: "CALL", x: PAD, right: false, max: 16, of: (r) => r.name },
  { head: "CALLS", fromRight: 390, right: true, max: 6, of: (r) => fmtCount(r.calls) },
  { head: "FAIL", fromRight: 340, right: true, max: 6, of: (r) => fmtCount(r.fails) },
  { head: "FAIL%", fromRight: 286, right: true, max: 5, of: (r) => fmtPct(r.fails, r.calls) },
  {
    head: "LAT/ms",
    fromRight: 212,
    right: true,
    max: 9,
    timedOnly: true,
    of: (r, o) => (r.timed ? r.latMs.toFixed(1) : fmtUs(null, o)),
  },
  {
    head: "us/CALL",
    fromRight: 138,
    right: true,
    max: 8,
    timedOnly: true,
    of: (r, o) => fmtUs(r.timed ? (r.latMs * 1000) / r.timed : null, o),
  },
  {
    head: "MAX/us",
    fromRight: 68,
    right: true,
    max: 9,
    timedOnly: true,
    of: (r, o) => fmtUs(r.maxUs, o),
  },
  {
    head: "TIMED", fromRight: 0, right: true, max: 6, timedOnly: true,
    of: (r) => fmtCount(r.timed),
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

/** A column's x in CSS px, given the table's right anchor. The one resolver, so a header and the
 *  Cells under it cannot resolve the same entry two ways. */
const colX = (col, right) => (col.fromRight === undefined ? col.x : right - col.fromRight);

/** The clear space between the last figure column and the bar beside it. */
const BAR_GAP = 14;

/**
 * Where the magnitude bar goes, in CSS px from the table's left edge, when `columnsFor` has dropped
 * the four timed columns.
 *
 * Derived from the columns' own anchors and never written as a pair of numbers: it is the room the
 * dropped columns held, less one gap after the last column that is still drawn. A moved column
 * moves the bar, and `selfTest` asserts the two do not overlap — a bar drawn over a figure is two
 * marks a reader can read neither of, which is the overlap clause's own subject.
 *
 * The last visible column is right-anchored, so `colX` is where its cells end and the bar may start
 * a gap after that. There is no bar in the full-column mode: the room is the columns'.
 */
const barBoxFor = (right) => {
  const endsAt = COLUMNS.filter((c) => !c.timedOnly)
    .reduce((m, c) => Math.max(m, colX(c, right)), 0);
  return { x: endsAt + BAR_GAP, w: Math.max(0, right - endsAt - BAR_GAP) };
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
 * prefix-matching the sort's id against the head's text, and `"call"` matched both `CALL` and
 * `CALLS` — two columns lit for one order. A string a program draws must be derived from what it
 * names or asserted against it, and a prefix match is neither.
 *
 * `LAT` ranks by total and NOT by mean, which is `syscount -L`'s own choice: The question "what is
 * the kernel spending its time on" is answered by a total, and a mean ranks a single slow call
 * above ten thousand fast ones.
 *
 * Sorting by NAME lights `CALL`, because that is the column the order is a property of.
 */
export const SORTS = Object.freeze([
  Object.freeze({ id: "calls", label: "calls", head: "CALLS", cmp: (a, b) => b.calls - a.calls }),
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
    id: "name", label: "name", head: "CALL", cmp: (a, b) => (a.name < b.name ? -1 : 1),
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
 *  mercy of how many processes the desktop happens to have — which is `src/bin/xray.mjs`'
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
const FIXED_CHROME_OPS = 35 + METER_OPS;
const CHROME_OPS = FIXED_CHROME_OPS + PANE_ROWS_CAP * PANE_OPS_PER_ROW;
/** This view's row cap, leaving `reserve` ops for whatever draws after the table. The unified
 *  window passes its tab strip's cost; a standalone command passes nothing. */
export const rowsCapWith = (reserve = 0) => rowsCapFor(CHROME_OPS, OPS_PER_ROW, reserve);
const ROWS_CAP = rowsCapWith(0);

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
  // A column declares exactly one anchor, or `colX` resolves it by the silent precedence of a
  // ternary rather than by the table saying which.
  for (const c of COLUMNS) {
    const has = (c.x === undefined ? 0 : 1) + (c.fromRight === undefined ? 0 : 1);
    if (has !== 1) fail(`column ${c.head} declares ${has} anchors; exactly one is the rule`);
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
  const spans = COLUMNS.map((c) => {
    const w = c.max * size * MONO_ADVANCE_PER_PX;
    const at = colX(c, right);
    return { head: c.head, lo: c.right ? at - w : at, hi: c.right ? at : at + w };
  }).sort((a, b) => a.lo - b.lo);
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
  /* The bar must not overlap the last figure column it sits beside, at the design width and at the
   * widest cell that column can hold. The overlap clause above cannot see this: the bar is a rect
   * and not a column, so it is in no `spans` list. */
  const bar = barBoxFor(right);
  const lastVisible = reduced[reduced.length - 1];
  const lastEnds = colX(lastVisible, right);
  if (bar.x < lastEnds || !(bar.w > 0)) {
    fail(`the bar starts at ${bar.x.toFixed(1)} and is ${bar.w.toFixed(1)} wide, where `
      + `${lastVisible.head} ends at ${lastEnds.toFixed(1)} CSS px at the design width`);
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
  /* A meter's drawn x MUST NOT overlap the one after it on the same line, at the design width.
   * The label is right-aligned at `PAD + METER_LABEL_W` so it grows LEFTWARDS into the pad, and
   * the numerals start after the track -- so the clause that can actually fire is the warning's,
   * whose room shrinks as the numerals' budget grows. A non-positive budget there would clip every
   * warning to nothing, which is a loss this band exists to show going silently missing. */
  if (!(meterWarnW(PAD + TABLE_W) > 0)) {
    fail(`a meter's warning has ${meterWarnW(PAD + TABLE_W).toFixed(1)} CSS px of room at the `
      + `design width, so every loss would be clipped away`);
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

/** Which verb a press at `yCss` asks for, or "". The row bounds are the viewport band, so a press
 *  on the census, the column heads or below the last drawn row finds nothing. */
export function pressVerb(st, xCss, yCss) {
  if (yCss < HEAD_H || yCss >= HEAD_H + st.maxRows * ROW_H) return "";
  const i = SYSCOUNT_METRICS.rowAt(yCss, st.scroll);
  return i >= 0 && i < (st.table || []).length ? `cursorTo:${i}` : "";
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
 * private channel. `src/bin/xray.mjs` parses the same bytes with the same six lines, and the copy
 * is forced by the same allowlist: A shared parser would have to live somewhere both programs may
 * import. Since 391 that place exists -- a view module -- and this copy is left standing until the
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
 * premise is that it holds only integers (constraint 15). `src/bin/xray.mjs` keeps records because
 * it must — a reader steps through them — and pays `HISTORY_MAX` for it; this program needs the
 * sums, so it keeps the sums.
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
     * `bench/m32-xray/probe.mjs`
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
 * `FILES_METRICS`, `TOP_METRICS` and `XRAY_METRICS` are: A driver outside the process has to know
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
  METERS, meterY, METER_TEXT_PX, METER_LABEL_W, METER_BAR_X, METER_BAR_DY, METER_BAR_H,
  SPARK_COLS,
  METER_BAR_MIN, METER_BAR_MAX, METER_VALUE_MAX, meterBarW, meterValueX, meterWarnW,
  ROWS_WANTED, ROWS_CAP, DEFAULT_H, TEXT_PX, OPS_PER_ROW, CHROME_OPS, PANE_OPS_PER_ROW,
  UNKNOWN_CELL, SAMPLE_MS, TRACE_PATH, MONO_ADVANCE_PER_PX,
  COLUMNS, colX, SORTS,
  rowTop: (i) => HEAD_H + i * ROW_H,
  rowMid: (i) => HEAD_H + i * ROW_H + ROW_H / 2,
  rowTopAt: (i, scroll = 0) => HEAD_H + i * ROW_H - scroll,
  rowMidAt: (i, scroll = 0) => HEAD_H + i * ROW_H + ROW_H / 2 - scroll,
  rowAt: (yCss, scroll = 0) => Math.floor((yCss + scroll - HEAD_H) / ROW_H),
  firstRowAt: (scroll = 0) => Math.max(0, Math.floor(scroll / ROW_H)),
  maxRows: maxRowsFor,
  maxScroll: (n, hCss) => maxScrollFor(n, maxRowsFor(hCss)),
  /** Where the right pane starts, given the live grid width. */
  paneLeftFor: (wCss) => Math.max(GRID_W, wCss) - PAD - PANE_W,
  /** The table's right anchor, which is what every `fromRight` column resolves against. */
  tableRightFor: (wCss) => Math.max(GRID_W, wCss) - PAD - PANE_W - PANE_GAP,
  /** Which column a text run at `xCss` belongs to, by its resolved anchor, or `null`. The declared
   *  Inverse of `colX`: A right-aligned cell's x is its anchor, so the match is exact and not a
   *  nearest-neighbour search — a tolerance here would let a 1 px rounding pick the column next
   *  door, and the columns are tens of CSS px apart, not one. */
  columnOfX: (xCss, right) => COLUMNS.find((c) => Math.abs(colX(c, right) - xCss) < 0.5) || null,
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
     * column from it and `src/bin/xray.mjs` prints the number; this is the first reader to resolve
     * the number to a NAME, which `SYS_NAME` does and no table here. */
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
 * `wchan` was split, so this is not a hypothetical (391).
 */
  /**
   * One reading: The trace first and the `/proc` walk second.
   *
   * The order is NOT arbitrary. The walk is one read per live process and the trace is one read
   * full stop, so reading `/proc` first would put this program's own calls into the window it is
   * about to ask for — making the observer the largest thing in its own table. It is
   * `src/bin/xray.mjs`' ordering and its reason.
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
    procRows, px, scroll, selfPid, sortAt,
    table, viewH,
  } = state;
  const first_ = SYSCOUNT_METRICS.firstRowAt(scroll);
  const shown = table.slice(first_, first_ + maxRows + 1);
  const bandH = Math.min(table.length * ROW_H - scroll, maxRows * ROW_H);
  const paneLeft = SYSCOUNT_METRICS.paneLeftFor(gridW);
  const right = SYSCOUNT_METRICS.tableRightFor(gridW);
  const hair = Math.max(1, px(1));
  const ops = [{ op: DL_CLEAR, a0: PAPER }];

  /* The columns that have a datum, and the bar that stands in for the ones that do not. ONE
   * derivation, read by the column heads, by the cells, by the bar and by where the caveat line
   * goes — so a head cannot be drawn over a column the rows do not fill, and the sentence
   * explaining an absence cannot be drawn anywhere but in the room the absence left. */
  const cols = columnsFor(table, fmt);
  const bar = cols.length < COLUMNS.length ? barBoxFor(right) : null;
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

  /* ── the census, as four graphs over time ───────────────────────────────────────────────────
   * One loop over `METERS`, so a meter is a row of a table and not a block of drawing code. Each
   * emits a track, a column per sample in `account.series`, a right-aligned label, its numerals,
   * and its own warning when it has one, every warning right-aligned at the table's own right edge
   * -- the one x a reader's eye can follow down a column of exceptions.
   *
   * The graph replaced a single bar reading the CURRENT fraction, and the reason is that three of
   * the four fractions sit near an end of their range for most of a session: the ring saturates on
   * its first lap, coverage and answered sit near 1, and four bars that are all full carry one
   * reading between them. What a reader wants to know is whether a figure MOVED, which a length
   * cannot say and a series can. The newest reading is still drawn as numerals beside the graph, so
   * nothing was traded away for it.
   *
   * `freeY` records the baselines that took no warning, and it is what the caveat below is placed
   * from. The renderer does not clip (constraint 355), so a second right-aligned run on a baseline
   * that already holds a warning is two strings over each other, and the one it would hide is a
   * loss -- the reading this band exists to make unmissable. */
  const freeY = [];
  /* One derivation of the bar's length and one of where the numerals start, read by the track, the
     fill and the run: the band is laid out from the table's live right edge, so a second reader
     working it out again is the drift `meterValueX`'s docstring names. */
  const barW = meterBarW(right);
  const valueX = meterValueX(right);
  for (let i = 0; i < METERS.length; i += 1) {
    const m = METERS[i];
    const y = meterY(i);
    const read = m.of(account, { mib, noCensus });
    const frac = m.frac(account);
    const ink = m.ink ? m.ink() : HEAD_INK;
    ops.push(...encodeTextRun(m.label, {
      x: px(PAD + METER_LABEL_W), y: px(y), size: px(METER_TEXT_PX), rgba: INK_DIM,
      flags: DLT_MONO | DLT_RIGHT,
    }));
    ops.push({
      op: DL_FILL_RECT, a0: px(METER_BAR_X), a1: px(y + METER_BAR_DY),
      a2: px(barW), a3: px(METER_BAR_H), a4: RULE,
    });
    /* The history, oldest at the left and `now` at the right edge of the track, one column per
       sample. The columns TILE: each one's x is the rounded boundary and its width is the next
       boundary minus this one, so 60 columns cover the track exactly at any bar length and no
       gap between them is a reading. A width floored at one device pixel, because a column the
       reader cannot see is a sample that did not happen as far as they can tell.
       Three heights and three meanings, and the distinctions are the whole of it. A null draws
       NOTHING: that column was never measured, and a bar of zero there would claim it was. A
       measured zero draws a hairline along the bottom -- idle is a reading. Anything above zero
       draws at least a hairline and never more than the track, because a ring holding 5,257 of
       524,288 is 1.0% of the band and rounds to nothing: a column that vanished there would say
       the ring was EMPTY, which is the reading `src/views/xray.mjs`' census is built to refuse.
       The series is read from its TAIL. A window open for ten seconds draws ten columns against
       the right edge and leaves the rest of the track empty, rather than stretching ten readings
       across a minute's worth of axis -- which would be a graph of a history that does not
       exist. */
    const series = (account.series && account.series[m.id]) || EMPTY_SERIES;
    const barTop = px(y + METER_BAR_DY);
    const barH = px(METER_BAR_H);
    for (let k = 0; k < SPARK_COLS; k += 1) {
      const v = series[series.length - SPARK_COLS + k];
      if (v == null) continue;
      const x0 = px(METER_BAR_X + Math.round((k * barW) / SPARK_COLS));
      const x1 = px(METER_BAR_X + Math.round(((k + 1) * barW) / SPARK_COLS));
      const h = v > 0 ? Math.max(hair, Math.min(barH, Math.round(barH * v))) : hair;
      ops.push({
        op: DL_FILL_RECT, a0: x0, a1: barTop + (barH - h),
        a2: Math.max(hair, x1 - x0), a3: h, a4: ink,
      });
    }
    ops.push(...encodeTextRun(frac == null ? UNKNOWN_CELL : read.text, {
      x: px(valueX), y: px(y), size: px(METER_TEXT_PX), rgba: INK_DIM, flags: DLT_MONO,
    }));
    if (read.warn) {
      ops.push(...encodeTextRun(
        clipTo(read.warn, monoFit(meterWarnW(right), METER_TEXT_PX)), {
          x: px(right), y: px(y), size: px(METER_TEXT_PX), rgba: LOSS_INK,
          flags: DLT_MONO | DLT_RIGHT,
        },
      ));
    } else {
      freeY.push(y);
    }
  }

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
   * fails to stamp, which reads as a thing going right. */
  if (account.unstamped > 0) {
    /* The figure, and not the paragraph behind it. The sentence this once carried needed 1473 CSS
     * px to clear the census run it shares a baseline with, so it was drawn over that run at every
     * width this program opens at -- the standalone's own 856 included. The reason the column is
     * empty is four paragraphs in `/usr/doc/syscount.txt`, which is where a reader can read it;
     * what belongs here is the count, and the separation that count is for is carried by the ink
     * and the baseline rather than by the words.
     *
     * Where it goes is the column heads' row whenever the columns it explains were dropped, and
     * the move is a fix and not a preference. Shortening the sentence stopped it overlapping the
     * census run beside it, but the budget left over at a real window is 8 characters: measured in
     * the Inspector at 888 CSS px, the whole caveat rendered as `526 c...`, a stump that explains
     * nothing and that no clause about the words could see. The dropped columns' own room is
     * 272 px with nothing in it, and it is the one place a reader is already looking when they
     * wonder where those columns went -- so the explanation sits where the absence is.
     *
     * A census baseline is kept for the other case. A kernel that stamps some exits and not others
     * draws all eight columns, which leaves no room on the heads' row, and the caveat belongs with
     * the census it qualifies -- on a baseline whose warning slot is EMPTY. `freeY` is that test
     * and it has to be made rather than assumed: the slot the old code used unconditionally is now
     * the `answered` meter's, which carries the error count whenever there is one, and the caveat
     * would have been drawn over it. With every slot taken the caveat is dropped, because a loss a
     * reader can act on outranks a caveat `/usr/doc/syscount.txt` explains in full. */
    const room = bar
      ? { x: right, y: COLHEAD_Y, budget: bar.w }
      : freeY.length
        ? { x: right, y: freeY[freeY.length - 1], budget: meterWarnW(right) } : null;
    if (room) {
      ops.push(...encodeTextRun(
        clipTo(`${account.unstamped} call(s) carry no duration`,
          monoFit(room.budget, METER_TEXT_PX)), {
          x: px(room.x), y: px(room.y), size: px(METER_TEXT_PX), rgba: INK_DIM,
          flags: DLT_MONO | DLT_RIGHT,
        },
      ));
    }
  }

  for (const col of cols) {
    ops.push(...encodeTextRun(col.head, {
      x: px(colX(col, right)), y: px(COLHEAD_Y), size: px(TEXT_PX - 1),
      // The lit column is the sort's own `head`, compared exactly. `selfTest` asserts it names a
      // column that exists, which is what a prefix match could not.
      rgba: col.head === SORTS[sortAt].head ? INK : HEAD_INK,
      flags: DLT_BOLD | DLT_MONO | (col.right ? DLT_RIGHT : 0),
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
     * `src/bin/top.mjs`' treatment of its own `PROG` column. */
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
      ops.push(...encodeTextRun(col.of(row, fmt), {
        x: px(colX(col, right)), y: px(top + TEXT_DY), size: px(TEXT_PX - 1),
        rgba: col.head === "CALL" ? (allFailed ? LOSS_INK : INK) : figureInk,
        flags: DLT_MONO | (col.right ? DLT_RIGHT : 0),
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
  ops.push(...encodeTextRun("INSIDE A CALL", {
    x: px(paneLeft), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
    flags: DLT_BOLD | DLT_MONO,
  }));
  /* The figure's unit *and* the fact that it is A floor, both in the head, because a column of
   * Durations with no "at least" on it is a column claiming an exact measurement. `parkedSince`
   * carries why no exact one is available. */
  ops.push(...encodeTextRun("us, at least", {
    x: px(paneLeft + PANE_W), y: px(COLHEAD_Y), size: px(TEXT_PX - 1), rgba: HEAD_INK,
    flags: DLT_BOLD | DLT_MONO | DLT_RIGHT,
  }));
  ops.push({
    op: DL_FILL_RECT,
    a0: px(paneLeft), a1: px(RULE_Y), a2: px(PANE_W), a3: hair, a4: RULE,
  });
  const parked = procRows.filter((r) => r.syscall >= 0);
  if (!parked.length) {
    ops.push(...encodeTextRun("nothing is inside a call", {
      x: px(paneLeft), y: px(HEAD_H + TEXT_DY), size: px(TEXT_PX - 1), rgba: INK_DIM,
      flags: DLT_MONO,
    }));
  }
  parked.slice(0, Math.min(PANE_ROWS_CAP, maxRows)).forEach((r, n) => {
    const y = HEAD_H + n * ROW_H + TEXT_DY;
    /* The NAME comes out of `SYS_NAME` and NOT out of A table here, which is what makes this the
     * First view in the system to say which call a process is parked in: `src/bin/ps.mjs` derives
     * an `S`/`R` letter from the same field and `src/bin/xray.mjs` prints the bare number. A
     * number with no name attached is the unknown mark, not a guess — `nr` is a u16 and the
     * table has 65 rows, so a number outside it is a record this program cannot read. */
    const call = SYS_NAME[r.syscall] || UNKNOWN_CELL;
    const since = parkedSince(open, newestT, r.pid, r.syscall);
    ops.push(...encodeTextRun(`${String(r.pid).padStart(4)} ${call}`, {
      x: px(paneLeft), y: px(y), size: px(TEXT_PX - 1),
      rgba: r.pid === selfPid ? SELF_INK : INSIDE_INK, flags: DLT_MONO,
    }));
    ops.push(...encodeTextRun(fmtUs(since, fmt), {
      x: px(paneLeft + PANE_W), y: px(y), size: px(TEXT_PX - 1),
      rgba: r.pid === selfPid ? SELF_INK : INK_DIM, flags: DLT_MONO | DLT_RIGHT,
    }));
  });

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
  const spanLine = account.lastSampleMs > 0
    ? `sampling every ${(account.lastSampleMs / 1000).toFixed(1)}s`
      + ` · ${account.sampleCalls} calls per sample, this window's own`
    : `sampling every ${(SAMPLE_MS / 1000).toFixed(1)}s, nominal — no interval measured yet`;
  ops.push(...encodeTextRun(spanLine, {
    x: px(right), y: px(viewH - 14), size: px(TEXT_PX - 2), rgba: SELF_INK,
    flags: DLT_MONO | DLT_RIGHT,
  }));
  return ops;
}
