// `mdview`: a window that READS a markdown file. View-only, and that is the whole point of it.
//
// The contract this program is written against is in src/bin/true.mjs.
//
//   mdview FILE            open a document, read-only
//   mdview -f FILE         the same, as an association names it (src/libos/std.mjs OPENS_FILES)
//   mdview --text FILE     the document's words on stdout, opening no window
//   mdview --outline FILE  its headings on stdout
//   mdview --links FILE    every destination it points at, on stdout
//
// WHY A `.md` opens here and not in the editor. A document is a thing to be read; a file is a thing
// to be changed, and those are two verbs. Opening markdown in a text editor shows a reader the
// asterisks instead of the emphasis they mark, which is the source and not the document. So the
// association points here (`OPENS_FILES` in `src/libos/std.mjs`) and the editor is one row of a
// context menu away -- the arrangement the file manager already uses for everything else, where
// Open is the common verb and the rest are a right-click.
//
// HOW A reader gets to the editor, and the rule behind it. The secondary button raises this
// window's own menu, whose `Edit` row spawns `editor PATH` -- the SAME argv the association would
// have used, taken from `std.editorForPath` rather than spelled here, so the two cannot disagree
// about what opening a file in an editor means. `src/bin/files.mjs` grew the same row for the same
// reason, so a reader meets `Edit` in the file list and in the document and gets one behaviour.
//
// Every row it publishes is reachable from the keyboard too (`e`, `r`), which is this project's
// rule about a drawn control rather than a courtesy: `src/bin/editor.mjs`'s dialog carries the same
// obligation, and a menu only a mouse could reach is the same defect with a reader who has no
// mouse.
//
// WHAT A reader is told they are not seeing. `src/views/markdown.mjs` counts every construct it
// could not honour and the status band says so, which is `src/bin/pdfview.mjs`'s rule: a viewer
// that quietly drops what it cannot draw leaves a reader believing they have read a document they
// have only half seen. Four such counts exist here and each is a different claim --
//
//   italic spans        parsed and drawn upright. `DL_TEXT`'s flags are a family and an alignment
//                       and there is no italic among them, so the alternative to drawing it upright
//                       is drawing it bold, which is a weight the document did not ask for.
//   images              not decoded. There is no route from a path inside a document to pixels in
//                       this window -- `src/bin/img.mjs` is the program that decodes a PNG and it
//                       opens its own window -- so the alt text is drawn as a link and counted.
//   raw HTML            not parsed, drawn as the literal text it is.
//   code lines too wide clipped and not wrapped. Wrapping code changes what it says.
//
// There is no scroll bar, and that is A DECISION. A drawn bar reads as a control and this window
// has no drag to give it -- a bar a reader could not pull would be the live-looking control
// `CLAUDE.md` names. The band says how far down the document the view is, in percent, which is the
// same fact without the false affordance. `src/bin/pdfview.mjs` answers it the same way.
//
// The column is A measure and not A FILL (`MD_METRICS.measurePx`). A maximised window is 1500 px of
// prose at one line, which is measurably harder to read than 70 characters; the column is centred,
// so widening the window still stops it being narrower than the measure.

import {
  POLLIN, POLLHUP, POLLERR, POLLNVAL, EINTR,
  WEV_KEY, WEV_CLOSE, WEV_DESTROYED, WEV_RESIZE, WEV_FOCUS, WEV_POINTER, WEV_CLIENT, WEV_WHEEL,
  WEV_ITEM, WEV_STATE, WEV_DRAG_ENTER, WEV_DRAG_LEAVE, WEV_DROP,
  DL_CLEAR, DL_FILL_RECT, DL_LINE, DL_CLIP, DLC_RESET,
  DLT_BOLD,
  WITEM_CONTEXT, WITEM_SEPARATOR, WITEM_DISABLED,
  WICON_GENERIC, WICON_TEXT,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, WKEY_PAGE_UP, WKEY_PAGE_DOWN, WPTR_DOWN,
  encodeTextRun, keyBytesOf, keysymOf, wheelAt, pointerAt, itemAt,
  ADVANCE_PATH, decodeAdvances,
  paletteFor, SCHEME_DEFAULT,
  SIGUSR1, SIG_HANDLE,
  IDLE_CEILING_MS,
} from "/src/abi.mjs";
import { Batcher } from "/src/views/batch.mjs";
import {
  parseMarkdown, layoutDoc, docText, outlineOf, linksOf, makeRuler,
  MD_METRICS, scaleMetrics, MD_MAX_BYTES, SP_LINK, SP_STRIKE,
} from "/src/views/markdown.mjs";

const NAME = "mdview";

const POLL_MS = 200;
/** The watchdog, as `src/abi.mjs` declares it for every windowed program. `-c` overrides it; see
 *  `IDLE_CEILING_MS` for why a reader must never reach one. */
const CEILING_MS = IDLE_CEILING_MS;

/** Where `/usr/bin` is, for the one spawn this program makes. `src/bin/files.mjs` spells it the
 *  same way and for the same reason: `env.proc.spawn` takes a path and `std` publishes no
 *  directory constant for it. */
const BIN_DIR = "/usr/bin";

/** The first surface request, in device pixels, for `src/bin/img.mjs`'s stated reason: a process
 *  has no device-pixel ratio until its first `WEV_CLIENT`, so the first frame is drawn into a guess
 *  and the client event corrects both the extent and the scale. */
const FIRST_SURFACE_W_DEV = 760;
const FIRST_SURFACE_H_DEV = 820;

/** The window a document opens in, in CSS px. Wide enough for the measure plus both margins, so a
 *  document that opens at this size is not already narrower than it was laid out for. */
const WIN_W_CSS = MD_METRICS.measurePx + 2 * MD_METRICS.padPx + 24;
const WIN_H_CSS = 720;

/** The status band's height and its text size, in CSS px. */
const BAND_H_CSS = 22;
const BAND_PX_CSS = 11;

/** How far one arrow press or one wheel notch scrolls, as a fraction of the view. A fraction and
 *  not a pixel count, so the step is the same gesture on a phone and on a desktop. */
const SCROLL_STEP = 0.1;
const WHEEL_STEP = 0.18;
/** PageUp and PageDown keep a line of overlap, which is what makes a long document readable across
 *  a page turn: a reader finds the line they were on at the top of the next view. */
const PAGE_STEP = 0.9;

/**
 * The secondary mouse button, as a `WEV_POINTER`'s `c` carries it.
 *
 * `c` is the browser's own `event.buttons` mask and there is no `WPTR_*` bit for a button, so the
 * bit is the platform's numbering rather than this ABI's — which is why it is named in the program
 * that reads it, exactly as `src/bin/desktop.mjs` names it.
 */
const PTR_SECONDARY = 0x2;

/** The verbs, as names. A `WEV_ITEM` reports an INDEX into the rows this program published, so the
 *  index becomes a verb HERE and the page never learns what a row does — `src/bin/files.mjs`'s
 *  division, and the reason a menu row and a key chord can share one implementation. */
const V_EDIT = "edit";
const V_RELOAD = "reload";

/** A separator row. The label is ignored (`WITEM_SEPARATOR`) and `verb` is empty, so a report
 *  against one is refused here as well as by the kernel. */
const MENU_RULE = Object.freeze({
  verb: "", icon: WICON_GENERIC, label: "", flags: WITEM_SEPARATOR,
});

/* The palette, bound and not owned, as `src/bin/pdfview.mjs` does it: the names are read through a
 * function so a scheme change reaches a window already on screen. */
let pal = paletteFor(SCHEME_DEFAULT);

/**
 * Which palette NAME each layout role draws in.
 *
 * `src/views/markdown.mjs` names roles and never colours — a document declares none, unlike a PDF —
 * so this is the one place the two vocabularies meet. A table rather than a `switch` for the reason
 * every table in this tree is one: adding a role is a row here and not an edit to a renderer.
 *
 * `link` IS `FOCUS_RING`, which is the palette's accent and the only blue in it. It carries text
 * here, so it owes SC 1.4.3's 4.5 against `PAPER` in both schemes rather than SC 1.4.11's 3.0 for a
 * ring; `bench/markdown/probe.mjs` asserts both ratios, because a token borrowed for a second role
 * is exactly where a contrast floor goes unchecked.
 */
const ROLE_INK = Object.freeze({
  ink: "INK",
  head: "HEAD_INK",
  dim: "INK_DIM",
  link: "FOCUS_RING",
  code: "INK",
  rule: "RULE",
  plate: "PLATE",
  quote: "RULE",
});

const inkFor = (role) => pal[ROLE_INK[role] || "INK"];

/**
 * The status band's sentence, derived from the model rather than written per state.
 *
 * Every clause is conditional on its own count being non-zero, so a clean document says only where
 * in it the view is and a document with holes in it says exactly which holes. "0 images" would be
 * noise on every file in the tree; a missing clause on a document WITH one would be the dishonesty
 * this band exists to prevent.
 *
 * Printable ASCII and no em dash, which is the one typographic rule a display-list string has:
 * `advanceWidth` prices `ADV_CP_MIN`..`ADV_CP_MAX` and anything outside it is measured as a
 * substitute.
 */
export function statusLine(state) {
  const parts = [];
  parts.push(state.height > state.view
    ? `${Math.round(state.scroll / Math.max(1, state.height - state.view) * 100)}%`
    : "all of it");
  parts.push(`${state.blocks} block(s)`);
  if (state.why) return `${parts.join("  ")}  ${state.why}`;
  const notes = [];
  const c = state.counts || {};
  if (c.italics > 0) notes.push("italic drawn upright (the display list declares no italic)");
  if (c.images > 0) notes.push(`${c.images} image(s) not decoded, shown by their alt text`);
  /* The wording names what happened and not what was met. A dropped tag and an unresolved
   * reference are two different losses to a reader -- one lost its markup and kept its words, the
   * other is drawn as the source the writer typed -- and a band reading "met 3" tells them which
   * of those they are looking at. */
  if (c.html > 0) notes.push(`${c.html} HTML tag(s) dropped, their text kept`);
  if (c.references > 0) {
    notes.push(`${c.references} reference link(s) with no definition, left as written`);
  }
  if (c.truncated > 0) notes.push(`${c.truncated} unclosed code fence(s)`);
  if (state.clipped > 0) notes.push(`${state.clipped} code line(s) wider than the column`);
  if (state.substituted > 0) {
    notes.push(`${state.substituted} char(s) measured as a substitute`);
  }
  if (state.derived > 0) {
    notes.push(`${state.derived} size(s) measured by scaling a priced row`);
  }
  if (notes.length === 0) notes.push("all drawn");
  return `${parts.join("  ")}  ${notes.join(", ")}`;
}

export function run(env) {
  const argv = (env.argv || []).map(String);
  let route = "";
  const rest = [];
  let endOfOptions = false;
  /* The long options are stripped before `getopt`, which knows single letters only. The loop is
   * `src/bin/pdfview.mjs`'s, taken in turn from `src/bin/term.mjs`'s `--title`. */
  for (const arg of argv.slice(1)) {
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--text") { route = "text"; continue; }
      if (arg === "--outline") { route = "outline"; continue; }
      if (arg === "--links") { route = "links"; continue; }
    }
    rest.push(arg);
  }
  const { flags, operands, bad, why: badWhy } = env.std.getopt(rest, "c:f:");
  if (bad) {
    return { exit: env.std.complain(env, NAME, bad, badWhy, env.std.EXIT_USAGE), program: NAME };
  }
  /* The watchdog's own override, `src/bin/pdfview.mjs`'s block verbatim: `-c` and a value
   * `std.wholeNumber` refuses is a usage complaint, never a silent default (constraint 173). It is
   * also the only way the deadline is reachable from outside at all -- half an hour outlasts every
   * check in this repo, so a watchdog with no argv knob is one nothing can exercise. */
  let ceiling = CEILING_MS;
  if (flags.c !== undefined) {
    const ms = env.std.wholeNumber(flags.c);
    if (ms === null || ms === 0) {
      return { exit: env.std.complain(env, NAME, null, `bad ceiling: ${flags.c}`,
        env.std.EXIT_USAGE), program: NAME };
    }
    ceiling = ms;
  }

  /**
   * The document, and what no operand means.
   *
   * No operand is A usage error here and not A default document, which is the opposite of
   * `src/bin/pdfview.mjs` and for a reason that is this program's own: `pdfview` ships one sample
   * PDF because a start-menu row launches a program with argv `[name]` and a viewer that opened
   * empty could never stop being empty. `mdview` is NOT in the start menu — it owns a window but
   * `OPENS_OWN_WINDOW` lists it only so the landing check can see it, and a reader reaches it by
   * opening a `.md`. A default document would be a second, undiscoverable way in.
   */
  const path = typeof flags.f === "string" ? flags.f : operands[0];
  if (!path) {
    env.std.warn(env, `usage: ${NAME} [--text|--outline|--links] FILE\n`);
    env.std.warn(env, `${NAME}: a document is named by path. ${env.std.docPathFor(NAME)}\n`);
    return { exit: env.std.EXIT_USAGE, program: NAME };
  }

  const t0 = performance.now();
  const account = {
    program: NAME, win: 0, fd: 0, path, blocks: 0, bytes: 0,
    draws: 0, batches: 0, refusedBatches: 0, repaints: 0, keys: 0, clients: 0, resurfaced: 0,
    menus: 0, refusedMenus: 0, dismissals: 0, chosen: [], spawned: [], reloads: 0,
    counts: null, clipped: 0, substituted: 0, derived: 0, why: "", outline: [],
  };

  /**
   * Read the file and parse it. One function, because `Reload` must do exactly what opening did:
   * two code paths is how a reload comes to differ from an open.
   *
   * A file over `MD_MAX_BYTES` is refused and not truncated, which is `std.slurp`'s own choice and
   * the right one: it answers `-EFBIG` rather than handing back a prefix. Half a document rendered
   * as a whole one is the dishonesty this program's whole status band exists to prevent, and a
   * markdown file cut mid-fence parses as something the file does not say.
   */
  const load = () => {
    const text = env.std.readFileText(env, path, MD_MAX_BYTES);
    if (typeof text === "number") return { errno: text };
    const got = parseMarkdown(text);
    return { blocks: got.blocks, counts: got.counts, bytes: text.length };
  };

  const first = load();
  if (first.errno !== undefined) {
    const named = env.std.errnoName(first.errno);
    env.std.warn(env, `${NAME}: ${path}: ${named}`
      + `${named === "EFBIG" ? ` (over ${MD_MAX_BYTES} bytes)` : ""}\n`);
    return { exit: 1, ...account, why: named, errno: -first.errno };
  }
  account.blocks = first.blocks.length;
  account.bytes = first.bytes;
  account.counts = first.counts;
  account.outline = outlineOf(first.blocks).slice(0, 64);

  /* The three text routes, and why they exist. They are what make the parse checkable at a prompt
   * rather than by photograph — `mdview --text f.md | wc -l` is a reading no surface is involved in
   * — and they are what `bench/markdown/probe.mjs` scores. `src/bin/pdfview.mjs` carries the
   * argument for the same flag. */
  if (route) {
    if (route === "text") for (const ln of docText(first.blocks)) env.std.say(env, `${ln}\n`);
    if (route === "outline") {
      for (const h of outlineOf(first.blocks)) {
        env.std.say(env, `${"  ".repeat(h.level - 1)}${h.text}\n`);
      }
    }
    if (route === "links") {
      for (const l of linksOf(first.blocks)) env.std.say(env, `${l.href}\t${l.text}\n`);
    }
    return { exit: 0, ...account, why: `--${route}` };
  }

  /* ---- the advance table ----------------------------------------------------------------------
   *
   * A program cannot measure A STRING — the renderer has the font — and a document has to be
   * WRAPPED, so there is no layout at all without `/dev/advance`. `src/bin/editor.mjs` carries the
   * argument for reading it once and for treating a failure as fatal: a viewer that fell back to a
   * guessed width would wrap every paragraph in the wrong place with nothing refused anywhere.
   */
  const advText = env.std.readFileText(env, ADVANCE_PATH);
  if (typeof advText === "number") {
    env.std.warn(env, `${NAME}: ${ADVANCE_PATH}: ${env.std.errnoName(advText)}\n`);
    return { exit: 4, ...account, why: `${ADVANCE_PATH}: ${env.std.errnoName(advText)}` };
  }
  const advances = decodeAdvances(advText);
  if (!advances) {
    env.std.warn(env, `${NAME}: ${ADVANCE_PATH}: the table did not decode\n`);
    return { exit: 4, ...account, why: `${ADVANCE_PATH}: the table did not decode` };
  }
  const ruler = makeRuler(advances);
  if (!ruler.usable()) {
    /* A ruler that prices nothing measures every run at zero, and a document laid out at zero width
     * is a window of overlapping text with nothing saying why. Refused by name instead. */
    env.std.warn(env, `${NAME}: ${ADVANCE_PATH}: the table prices no proportional row\n`);
    return { exit: 4, ...account, why: `${ADVANCE_PATH}: no proportional row` };
  }

  const made = env.win.create({
    title: `${NAME} - ${path}`, w: WIN_W_CSS, h: WIN_H_CSS,
    x: env.std.WIN_ORIGIN_X, y: env.std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${env.std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  const surf = env.win.surface(made.fd, FIRST_SURFACE_W_DEV, FIRST_SURFACE_H_DEV);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${env.std.errnoName(surf)}`, errno: -surf };
  }

  /** The backing store, in surface pixels, and the factor from this file's CSS-px constants.
   *  `scale` is 1 until the first `WEV_CLIENT`, for `FIRST_SURFACE_*_DEV`'s reason. */
  const store = { w: FIRST_SURFACE_W_DEV, h: FIRST_SURFACE_H_DEV, scale: 1 };
  const px = (css) => Math.round(css * store.scale);
  const lineW = () => Math.max(1, px(1));

  /** What is on screen: the parse, its layout, and where in it the view is. `repaint` reads nothing
   *  else, so a resize, a reload and a scroll go through one path. */
  const view = {
    blocks: first.blocks, counts: first.counts,
    laid: null, scroll: 0, why: "",
  };

  /** The document's box inside the surface: the client area less the status band. */
  const pageBox = () => ({
    x: 0, y: 0, w: Math.max(1, store.w), h: Math.max(1, store.h - px(BAND_H_CSS)),
  });

  /**
   * Lay the document out for the current surface.
   *
   * It runs on A resize and A reload and not on A SCROLL, which is the whole reason the layout is
   * in document space: scrolling is a subtraction at draw time, and re-wrapping 15,000 lines per
   * wheel notch is what it would be instead.
   */
  const relayout = () => {
    const box = pageBox();
    view.laid = layoutDoc(view.blocks, {
      width: box.w, metrics: scaleMetrics(MD_METRICS, store.scale), ruler,
    });
    account.clipped = view.laid.runs.filter((r) => (r.over || 0) > 0).length;
    account.substituted = ruler.ledger.substituted;
    account.derived = ruler.ledger.derivedSizes.length;
    account.height = view.laid.height;
  };

  /** Clamp the scroll to what the document can offer at this size. Without it a reader who scrolls
   *  past the end is looking at blank paper with no way to know they have gone too far, which is
   *  indistinguishable from an empty document. */
  const clampScroll = () => {
    const box = pageBox();
    const max = Math.max(0, (view.laid ? view.laid.height : 0) - box.h);
    view.scroll = Math.max(0, Math.min(max, Math.round(view.scroll)));
  };

  /**
   * Draw the document.
   *
   * The order is paper, then each block's ground — a code plate, a table band, a quote bar — then
   * the rules, then the text, then the band. Text last because a run drawn under a later fill would
   * be hidden by it.
   *
   * Only what intersects the view is pushed. The layout is in document space, so the cull is one
   * comparison per item and a 15,000-line file costs the same frame as a ten-line one.
   */
  const repaint = () => {
    if (!view.laid) relayout();
    const box = pageBox();
    const band = px(BAND_H_CSS);
    const clip = { op: DL_CLIP, a0: box.x, a1: box.y, a2: box.w, a3: box.h };
    const b = new Batcher((ops) => {
      account.draws += 1;
      return env.win.draw(made.fd, ops);
    }, [clip]);
    b.push([{ op: DL_CLEAR, a0: pal.PAPER }]);
    b.push([clip]);

    const top = view.scroll;
    const bottom = top + box.h;
    const laid = view.laid;
    let drawn = 0;

    for (const r of laid.rects) {
      if (r.y + r.h < top || r.y > bottom) continue;
      b.push([{
        op: DL_FILL_RECT, a0: r.x, a1: r.y - top, a2: r.w, a3: r.h, a4: inkFor(r.role),
      }]);
    }
    for (const r of laid.rules) {
      if (r.y < top || r.y > bottom) continue;
      b.push([{
        op: DL_LINE, a0: r.x, a1: r.y - top, a2: r.x + r.w, a3: r.y - top,
        a4: inkFor(r.role), a5: lineW(),
      }]);
    }
    for (const r of laid.runs) {
      if (r.y + r.size < top || r.y > bottom) continue;
      const y = r.y - top;
      b.push(encodeTextRun(r.text, {
        x: r.x, y, size: r.size, rgba: inkFor(r.role), flags: r.flags,
      }));
      drawn += 1;
      /* A LINK'S underline and A STRIKE'S line are rules at A measured extent, which is what makes
       * them expressible at all: the display list has no underline flag, and this program already
       * holds every run's width because the wrap had to. Colour alone would not do for a link —
       * SC 1.4.1 is explicit that colour must not be the only means of conveying information. */
      if (r.marks & SP_LINK) {
        b.push([{
          op: DL_LINE, a0: r.x, a1: y + r.size + Math.max(1, Math.round(r.size * 0.08)),
          a2: r.x + Math.round(r.w), a3: y + r.size + Math.max(1, Math.round(r.size * 0.08)),
          a4: inkFor("link"), a5: lineW(),
        }]);
      }
      if (r.marks & SP_STRIKE) {
        const mid = y + Math.round(r.size * 0.55);
        b.push([{
          op: DL_LINE, a0: r.x, a1: mid, a2: r.x + Math.round(r.w), a3: mid,
          a4: inkFor(r.role), a5: lineW(),
        }]);
      }
    }

    /* The band needs the clip reset before it or it is never drawn at all. `DL_CLIP` intersects and
     * never replaces (`Surface.replay`), and the page's region ends where the band begins, so their
     * intersection is empty and the band would be clipped away with no errno saying so --
     * `win_draw` validates a clip against the SURFACE and not against the live region, so the batch
     * is accepted and the band is simply absent. `src/bin/pdfview.mjs` shipped exactly that once;
     * the reset is the only way out of a clip and it MUST come after `Batcher.headOps`, which
     * re-emits the page clip at the top of every later batch. */
    b.push([{ op: DL_CLIP, flags: DLC_RESET, a0: 0, a1: 0, a2: 0, a3: 0 }]);
    b.push([{ op: DL_CLIP, a0: 0, a1: Math.max(0, store.h - band), a2: store.w, a3: band }]);
    b.push([{
      op: DL_FILL_RECT, a0: 0, a1: store.h - band, a2: store.w, a3: band, a4: pal.PAPER,
    }]);
    b.push([{
      op: DL_LINE, a0: 0, a1: store.h - band, a2: store.w, a3: store.h - band,
      a4: pal.RULE, a5: lineW(),
    }]);
    const words = statusLine({
      scroll: view.scroll, height: laid.height, view: box.h, blocks: view.blocks.length,
      counts: view.counts, clipped: account.clipped, substituted: account.substituted,
      derived: account.derived, why: view.why,
    });
    b.push(encodeTextRun(words, {
      x: px(6), y: store.h - band + Math.round((band - px(BAND_PX_CSS)) / 2),
      size: px(BAND_PX_CSS), rgba: view.why ? pal.REFUSED_INK : pal.HEAD_INK,
      flags: view.why ? DLT_BOLD : 0,
    }));
    b.flush();
    account.batches += b.batches;
    account.refusedBatches += b.refused;
    account.repaints += 1;
    account.drawnRuns = drawn;
    if (b.refused) {
      // A refused batch is a document that is partly drawn with nothing saying so, which is the one
      // failure this program must not be quiet about.
      env.std.warn(env, `${NAME}: ${b.refused} of ${b.batches} draw batch(es) refused: `
        + `${env.std.errnoName(b.lastErrno)}\n`);
    }
    return b.batches;
  };

  const scrollBy = (frac) => {
    view.scroll += Math.round(frac * pageBox().h);
    clampScroll();
    repaint();
  };

  /** Say why something was refused, in one sentence, on fd 2. A verb that cannot be carried out
   *  MUST say so rather than silently doing nothing. */
  const refuse = (what, why) => {
    env.std.warn(env, `${NAME}: ${what}: ${why}\n`);
    view.why = `${what}: ${why}`;
    return false;
  };

  /**
   * Open this document in the text editor.
   *
   * The argv comes from `std.editorForPath` and is not spelled here, which is the point: the file
   * manager's `Edit` row reads the same function, so the two cannot come to mean different things.
   * A path the editor does not open — a PNG, say — answers null there and gets a DISABLED row here
   * rather than a live one that refuses, which is Windows 7's own rule for an inapplicable command
   * and this project's for a caption button.
   */
  const openEditor = () => {
    const open = env.std.editorForPath(path);
    if (!open) return refuse("Edit", "no editor in this system opens a file of that type");
    const argv = open.argv(path);
    const pid = env.proc.spawn(`${BIN_DIR}/${argv[0]}`, argv);
    if (pid < 0) return refuse("Edit", `spawn ${open.prog}: ${env.std.errnoName(pid)}`);
    account.spawned.push({ pid, argv });
    env.std.say(env, `${NAME}: ${argv.join(" ")} -> pid ${pid}\n`);
    /* The viewer stays open, and that is the arrangement rather than an omission: the reader asked
     * to edit the document, not to stop reading it, and a save in the editor is what `Reload`
     * below is for. Two windows over one file is what every system does with View and Edit. */
    return false;
  };

  /** Re-read and re-parse the file. What makes the pair work: a reader edits in the editor, saves,
   *  and asks this window for the file again. The scroll is CLAMPED and not reset — a document that
   *  grew by a line should not send the reader back to the top. */
  const reload = () => {
    const got = load();
    if (got.errno !== undefined) {
      return refuse("Reload", `${path}: ${env.std.errnoName(got.errno)}`);
    }
    view.blocks = got.blocks;
    view.counts = got.counts;
    view.why = "";
    account.blocks = got.blocks.length;
    account.bytes = got.bytes;
    account.counts = got.counts;
    account.reloads += 1;
    relayout();
    clampScroll();
    env.std.say(env, `${NAME}: reread ${path}: ${got.bytes} byte(s), `
      + `${got.blocks.length} block(s)\n`);
    return true;
  };

  /** One verb, BY NAME. The ONE place a menu row and a key chord meet: `Edit` on the menu and `e`
   *  at the keyboard must do the same thing, and two call sites is how they come to differ. */
  const runVerb = (verb) => {
    if (verb === V_EDIT) return openEditor();
    if (verb === V_RELOAD) return reload();
    return refuse(String(verb) || "a separator", "is not a verb this window has");
  };

  /** The menu, as rows. `Edit` is DISABLED rather than absent when no editor opens this path, so a
   *  reader is told the command exists and does not apply — the same reading `files` gives Paste
   *  with an empty clipboard. */
  const menuRows = () => [
    { verb: V_EDIT, icon: WICON_TEXT, label: "Edit",
      flags: env.std.editorForPath(path) ? 0 : WITEM_DISABLED },
    MENU_RULE,
    { verb: V_RELOAD, icon: WICON_GENERIC, label: "Reload" },
  ];

  /** The rows this window last published, or null. A `WEV_ITEM` carries an index into them and
   *  nothing else, so this array is the only route from that index back to a verb — and it is
   *  cleared the moment an activation or a dismissal arrives, because the kernel closes the menu on
   *  either. */
  let menu = null;

  /**
   * Raise the menu at A point the pointer named.
   *
   * `win_menu` takes SURFACE px for a surfaced window (constraint 248) and the pointer event
   * carries surface px for one too, so the point is passed through with no arithmetic at all. That
   * is deliberate: this program must not scale a number whose unit it cannot see.
   */
  const raiseMenu = (x, y) => {
    const built = menuRows();
    const rc = env.win.menu(made.fd, x, y, built.map((r) => ({
      icon: r.icon | 0, flags: (r.flags | 0) | WITEM_CONTEXT, label: String(r.label),
    })));
    if (rc < 0) {
      account.refusedMenus += 1;
      return refuse("a context menu", `win_menu: ${env.std.errnoName(rc)}`);
    }
    menu = built;
    account.menus += 1;
    env.std.say(env, `${NAME}: a ${rc}-row menu at ${x},${y}\n`);
    return false;
  };

  relayout();
  env.std.say(env, `${NAME}: win ${made.win} on fd ${made.fd}, ${path}: `
    + `${first.bytes} byte(s), ${first.blocks.length} block(s), `
    + `${view.laid.height} px tall\n`);
  env.std.say(env, "arrows and the wheel scroll, Home/End, e edits in the text editor, "
    + `r rereads the file, t text to stdout, q quits. ${env.std.docPathFor(NAME)} has the rest.\n`);
  repaint();

  /* The colour scheme this process draws in. `src/bin/editor.mjs` carries the argument for the path
   * being resolved once and the value re-read. A scheme change needs NO relayout — the layout names
   * roles and not colours — which is the whole of what that separation buys. */
  const schemePath = env.std.schemePathFor(env.std.sessionDir(env).dir);
  let scheme = SCHEME_DEFAULT;
  const applyScheme = () => {
    const got = env.std.readScheme(env, schemePath);
    if (got.scheme === scheme) return false;
    scheme = got.scheme;
    pal = paletteFor(scheme, false);
    return true;
  };
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();

  /* The clock the watchdog is measured against, set after setup and not at `t0`: reading the file,
   * laying the document out and opening the window are this program starting and not this program
   * idling, and none of it produces a wake (constraints 239, 471). `t0` stays and is the whole
   * lifetime, which `account.ms` reports and is a different reading. */
  let lastWake = performance.now();

  for (;;) {
    // Since the last wake, not since the start: see `lastWake` above.
    if (performance.now() - lastWake > ceiling) {
      account.why = `idle for ${ceiling} ms with the window still open`;
      break;
    }
    const r = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof r === "number") {
      if (r === -EINTR) {
        if (applyScheme()) repaint();
        continue;
      }
      account.why = `poll: ${env.std.errnoName(r)}`;
      break;
    }
    /* The wake, and `nready` is the kernel's own count (`src/libos/syscall.mjs`) rather than a
     * second reading of `revents` below. A timeout that expired with nothing ready leaves the clock
     * alone, which is what keeps the deadline reachable; a -EINTR is another process's signal and
     * not a reader, so it is not a wake either. */
    if (r.nready > 0) lastWake = performance.now();
    const rev = r.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) {
      account.why = "the window hung up";
      break;
    }
    if (!(rev & POLLIN)) continue;
    const evs = env.win.read(made.fd, 64);
    if (typeof evs === "number") {
      if (evs !== -EINTR) { account.why = `read: ${env.std.errnoName(evs)}`; break; }
      continue;
    }
    const client = env.std.lastClientEvent(evs);
    for (const ev of evs) {
      if (ev.type === WEV_RESIZE || ev.type === WEV_FOCUS || ev.type === WEV_STATE) continue;
      if (ev.type === WEV_DRAG_ENTER || ev.type === WEV_DRAG_LEAVE) continue;
      if (ev.type === WEV_DROP) {
        /* A drop cannot carry A DOCUMENT'S path into A viewer that is already showing one. It could
         * offer `DOBJ_PATHS`, and accepting it would make this a second route into a file, which is
         * what `OPENS_FILES` already is. Refused by name rather than ignored. */
        env.std.warn(env, `${NAME}: a drop opens nothing here; `
          + "open a document from the file manager instead\n");
        continue;
      }
      if (ev.type === WEV_CLIENT) {
        account.clients += 1;
        if (ev !== client) continue;
        const got = env.std.resurface(env, made.fd, ev);
        if (!got.ok) {
          env.std.warn(env, `${NAME}: win_surface ${got.w}x${got.h}: `
            + `${env.std.errnoName(got.errno)}\n`);
          continue;
        }
        account.resurfaced += 1;
        store.w = got.w;
        store.h = got.h;
        store.scale = got.dpr;
        account.surface = { w: got.w, h: got.h, dpr: got.dpr };
        /* A resize re-WRAPS. The column is a function of the width and the type size is a function
         * of the scale, so both halves of the layout move and neither can be carried over. */
        relayout();
        clampScroll();
        repaint();
        continue;
      }
      if (ev.type === WEV_POINTER) {
        const at = pointerAt(ev);
        if ((ev.mods & WPTR_DOWN) && (at.buttons & PTR_SECONDARY)) raiseMenu(at.x, at.y);
        continue;
      }
      if (ev.type === WEV_ITEM) {
        const picked = itemAt(ev);
        const open = menu;
        menu = null;
        if (!(picked.where & WITEM_CONTEXT)) {
          refuse(`item ${picked.index}`, "did not come from a context menu, and this window "
            + "publishes no other list");
          repaint();
          continue;
        }
        if (picked.index < 0) {
          account.dismissals += 1;
          env.std.say(env, `${NAME}: the menu was dismissed\n`);
          continue;
        }
        const row = open ? open[picked.index] : null;
        if (!row) {
          refuse(`menu row ${picked.index}`, "is not a row this process published");
          repaint();
          continue;
        }
        account.chosen.push(row.verb);
        runVerb(row.verb);
        repaint();
        continue;
      }
      if (ev.type === WEV_WHEEL) {
        const w = wheelAt(ev);
        // A wheel carries surface px for a surfaced window (constraint 248). Only the direction is
        // read: the step is this program's, so one notch is one gesture at any dpr.
        if (w.dy) scrollBy(w.dy > 0 ? WHEEL_STEP : -WHEEL_STEP);
        continue;
      }
      if (ev.type === WEV_KEY) {
        account.keys += 1;
        const sym = keysymOf(ev);
        if (sym === WKEY_DOWN) { scrollBy(SCROLL_STEP); continue; }
        if (sym === WKEY_UP) { scrollBy(-SCROLL_STEP); continue; }
        if (sym === WKEY_PAGE_DOWN) { scrollBy(PAGE_STEP); continue; }
        if (sym === WKEY_PAGE_UP) { scrollBy(-PAGE_STEP); continue; }
        if (sym === WKEY_HOME) { view.scroll = 0; repaint(); continue; }
        if (sym === WKEY_END) {
          view.scroll = view.laid.height;
          clampScroll();
          repaint();
          continue;
        }
        const keyBytes = keyBytesOf(ev);
        if (keyBytes.length !== 1) continue;
        const ch = String.fromCharCode(keyBytes[0]);
        if (ch === "q") { account.why = "q"; break; }
        if (ch === " ") { scrollBy(PAGE_STEP); continue; }
        /* the two menu rows, from the keyboard. They go through `runVerb` and not through a second
         * copy of what each does, which is the whole reason that function exists. */
        if (ch === "e") { runVerb(V_EDIT); repaint(); continue; }
        if (ch === "r") { runVerb(V_RELOAD); repaint(); continue; }
        if (ch === "t") {
          for (const ln of docText(view.blocks)) env.std.say(env, `${ln}\n`);
          continue;
        }
        if (ch === "l") {
          for (const l of linksOf(view.blocks)) env.std.say(env, `${l.href}\t${l.text}\n`);
          continue;
        }
        if (ch === "o") {
          for (const h of outlineOf(view.blocks)) {
            env.std.say(env, `${"  ".repeat(h.level - 1)}${h.text}\n`);
          }
          continue;
        }
        continue;
      }
      if (ev.type === WEV_CLOSE) { account.why = "the window asked to close"; break; }
      if (ev.type === WEV_DESTROYED) { account.why = "the window was destroyed"; break; }
    }
    if (account.why) break;
  }

  const destroyed = env.win.destroy(made.fd);
  account.destroyed = Array.isArray(destroyed) ? destroyed : [];
  account.ms = performance.now() - t0;
  env.std.say(env, `${NAME}: ${account.why}. ${account.repaints} repaint(s) in `
    + `${account.batches} batch(es), ${account.refusedBatches} refused, ${account.keys} key(s), `
    + `${account.menus} menu(s)\n`);
  return { exit: 0, ...account };
}
