// THE AERO SKIN. Every number Windows 7's glass is made of, once, and the stylesheet derived
// from them.
//
// THERE IS NO SYSCALL IN THIS FILE, and no DOM structure either: `src/wm/window.mjs` builds the
// frame and this file says what it looks like.
//
// `backdrop-filter` filters the element's BORDER BOX
// (https://drafts.csswg.org/filter-effects-2/#BackdropFilterProperty), so one glass node with an
// opaque client child painted over its middle hides the blur without saving any of it. Measured at
// 640x440, `bench/m11-glass/probe.py`:
//
//     geometry          filtered CSS px^2   glass nodes   windows to gap-04's 58 M wall
//     one box node             281,600            1                    51
//     four strips               27,260            4                   531
//
// The box figure reproduces gap-04's own measured "~51 windows of 640x440" exactly, which is what
// makes the ring figure trustworthy: the same accounting, applied to a different geometry. So
// `docs/DECISIONS.md` D13's "~11x cheaper" is true of the ring and false of the box — 10.33x
// measured — and the ring is the only geometry in which frame-only glass is frame-only in the unit
// that costs (constraint 49, `docs/designs/REVIEW-FINDINGS.md` §3).
//
// The bill for it is FOUR offscreen buffers and four filter passes per window instead of one
// (`docs/research/05-platform-primitives.md`). gap-04 measured area as the predictor and layer
// count as free up to 60 layers; four strips at 52 windows is 208, which is past anything measured.
// M12 owns that, and `MILESTONES.md` records it as owed rather than assumed here.

import {
  WIN_CAP_H, WIN_INSET, GRIP_N_PX, GRIP_CORNER_PX, blurRingArea, blurBoxArea,
  cssColor, paletteFor, SCHEME_DEFAULT,
} from "../abi.mjs";
import { TARGET_MIN_PX, TARGET_MIN_AA_PX } from "./touch.mjs";
/* The class the terminal widget writes when the keyboard is elsewhere. Imported rather than
 * spelled, so the sheet and its one writer cannot disagree about the name. */
import { IDLE_CLASS } from "./terminal.mjs";

/* ---- The recipe
 *
 * Aero is an ADDITIVE composite, not a translucent panel (constraint 34): blurred RGB scaled by
 * blurBalance, plus a Rec.709 luminance copy tinted by the afterglow colour, plus a flat
 * colorization tint, summed with PLUS so the result can clip above 1.0. Alpha-stacked rgba() is a
 * multiplicative darkening and always reads as a grey film.
 *
 * Sources, all pinned:
 *   the shader   https://github.com/ALTaleX531/OpenGlass/blob/46e3f13cabdc4c38f43df984e278359207d37285/OpenGlass/AeroColorizationEffect.hlsl
 *   the balances https://github.com/Abdelrhman-AK/WinPaletter/blob/9a2c8c3bd4037ed578b38c4438bfa4c51e59f8fd/WinPaletter/Theme/Default/Windows7.cs
 *   the blur     https://github.com/ALTaleX531/OpenGlass/blob/46e3f13cabdc4c38f43df984e278359207d37285/Common/BlurSettings.hpp
 */

/** Windows 7's shipped ColorizationColor, RGB(116,184,252) — the "Sky" default. */
export const COLORIZATION = Object.freeze({ r: 116, g: 184, b: 252 });

/** The three shipped balances, as fractions. ColorBalance 8, AfterglowBalance 43,
 *  BlurBalance 49 (percent). */
export const BLUR_BALANCE = 0.49;
export const AFTERGLOW_BALANCE = 0.43;
export const COLOR_BALANCE = 0.08;

/** The Gaussian standard deviation, in CSS px. BlurDeviation 30 (tenths) decodes to 9.0 compositor
 *  units, and CSS `blur()` takes a standard deviation rather than a radius
 *  (https://drafts.csswg.org/filter-effects-1/#funcdef-filter-blur), so the DWM figure ports with
 *  no conversion factor. DWMBlurGlass's 20 is that application's taste, not Windows 7's. */
export const BLUR_SIGMA = 9;

/**
 * INACTIVE GLASS IS BRIGHTER AND LESS TINTED, not dimmer. Focus drives two numbers: the
 * colorization is multiplied by 0.4 and the blur balance is remapped to `0.4*b + 0.6`, so 0.49
 * becomes 0.796 — MORE of the backdrop passes through, not less. A single opacity value cannot
 * express that, which is why this is a pair.
 */
export const INACTIVE_COLOR_SCALE = 0.4;
export const inactiveBlurBalance = (b = BLUR_BALANCE) => 0.4 * b + 0.6;

/**
 * THE ONE DEPARTURE FROM THE SHADER, stated where a reader meets it.
 *
 * The afterglow term is `luminance709(blurredRGB) * afterglowRGB` — it depends on the blurred
 * backdrop's own luminance, and no CSS layer can read that: `backdrop-filter` produces one filtered
 * copy of the backdrop and a `plus-lighter` sibling layer sees a colour, never the pixels beneath
 * it.
 *
 * So the afterglow is approximated as a FLAT additive term. Under that approximation — and because
 * Windows 7 uses the same Sky colour for the afterglow and the colorization — the afterglow and
 * colorization terms sum to one additive layer, and collapsing them is exact rather than a second
 * simplification.
 *
 * What is lost: glass over a bright backdrop should afterglow more than glass over a dark one. It
 * does not. The blur, which is what constraint 50's check is about, is unaffected.
 */
export const ADDITIVE_ALPHA = AFTERGLOW_BALANCE + COLOR_BALANCE;

/* ---- The metrics
 *
 * Windows 7's own Aero frame metrics are NOT knowable from any primary source: they live in
 * aero.msstyles and are only readable from GetSystemMetrics / DWMWA_CAPTION_BUTTON_BOUNDS on a
 * running Windows 7 (`docs/research/06-aero-spec.md` §Could not determine). These come from 7.css,
 * a reimplementation validated against screenshots, which is the only sourced set that exists:
 * https://github.com/khang-nd/7.css/blob/7d3958e707ba97a0718638c273ffeef27ebed73c/gui/_window.scss
 */

/* THE CAPTION HEIGHT AND THE INSET LIVE IN `src/abi.mjs`, for the reason everything in that file
 * does: they are a fact both sides must agree on. The blur governor is the kernel's — only the
 * kernel owns the z-order it degrades by and sees every area-changing call — and constraint 49
 * requires it to account each glass element's BORDER BOX, so the ring's geometry is not the skin's
 * private business. */
export const CAP_H = WIN_CAP_H;
export const INSET = WIN_INSET;
/** 7.css's window radius, on the top corners only — a Win7 frame's bottom corners are square. */
export const RADIUS = 6;
/** Caption buttons: minimize and maximize at 29x19, close wider at 48x19. */
export const BTN_W = 29;
export const BTN_H = 19;
export const CLOSE_W = 48;

/** 9 pt at 96 DPI. The UX Guide's CaptionFont and BodyText size, and "for Segoe UI, use a 9 point
 *  font size or larger". */
export const FONT_PX = 12;

/* ---- The terminal's own two colours, and what a selection over them is
 *
 * NAMED BECAUSE THERE ARE NOW THREE READERS. The screen's rule states them, and the selection's
 * two states invert them — so a hex written out a second time is how a selection comes to sit on a
 * paper that has moved.
 */

/* THE CHROME READS THE SAME PALETTE THE PROGRAMS DO. `PALETTE` in `src/abi.mjs` is the one
 * definition; this sheet is generated, so a role arrives here as a `cssColor` of the same integer a
 * program fills a rectangle with. That is what stops the client area and the program inside it from
 * being two statements of one colour. */
let pal = paletteFor(SCHEME_DEFAULT);

/** The terminal screen's paper and its ink.
 *
 *  `let`, AND RE-EXPORTED RATHER THAN RE-READ BY ANY IMPORTER. These are read only by
 *  `styleSheet()` below, which `install` regenerates per call — so `applyScheme` rebinding them and
 *  calling `install` again is the whole of how the chrome follows the setting. An importer that
 *  captured one would hold last scheme's colour, which is why nothing outside this file reads them:
 *  `grep -rn TERM_PAPER src/ www/ bench/` is the check. */
export let TERM_PAPER = cssColor(pal.TERM_PAPER);
export let TERM_INK = cssColor(pal.TERM_INK);

/** WHERE THE TEXT IS MARKED, in both of its states: a solid block where the keyboard is, and a
 *  hairline around the same extent where it is not. Black rather than the shell's blue, by
 *  instruction.
 *
 *  ONE CONSTANT FOR THE CURSOR AND THE SELECTION, which is `src/bin/editor.mjs`'s `MARK_INK` under
 *  the same name for the same reason: a caret and a selection are both "where the text is marked",
 *  and the pair of states is the same pair. A second hex is how one of them comes to sit on a paper
 *  that has moved. The glyphs invert to `TERM_PAPER` under a selection's block and are left alone
 *  under the outline, which is why the outline needs no second ink. */
export let MARK_INK = cssColor(pal.MARK_INK);

/**
 * REBIND THE CHROME'S COLOURS TO `scheme`, AND RE-GENERATE THE SHEET AT EVERY INSTALLED ROOT.
 *
 * THE PAGE IS NOT A PROCESS, so it hears about a scheme change by a different route than the ten
 * programs do: there is no signal to deliver to a window agent, and no syscall a page may make. What
 * reaches it is a CALL — from whichever switch the reader used, or from `www/shell.mjs`'s poll of
 * the kernel's own read of the file (`readSchemeSetting`).
 *
 * `prefersDark` IS REAL HERE AND FALSE IN EVERY PROCESS. `matchMedia` exists on the page and not in
 * a process realm, so `auto` resolves properly in the chrome and resolves to light inside a program
 * (`src/abi.mjs`). A reader on `auto` with a dark browser therefore gets dark chrome around light
 * program interiors — visible, and the reason `auto` is offered with that stated rather than
 * silently half-applied.
 *
 * IT RETURNS THE SHEETS IT REWROTE, so a caller can assert the chrome actually moved rather than
 * trusting that this ran — `install`'s own rule.
 */
export function applyScheme(scheme, prefersDark = false, doc = document) {
  pal = paletteFor(scheme, prefersDark);
  TERM_PAPER = cssColor(pal.TERM_PAPER);
  TERM_INK = cssColor(pal.TERM_INK);
  MARK_INK = cssColor(pal.MARK_INK);
  const sheets = [...doc.querySelectorAll(`style#${STYLE_ID}`)];
  for (const style of sheets) style.textContent = styleSheet();
  return sheets;
}

/** The outline's width, CSS px. One, so it is a hairline that does not move a glyph. */
export const MARK_EDGE_PX = 1;

/* ---- The shell's own metrics
 *
 * THEY LIVE HERE FOR `CAP_H`'s REASON. The taskbar's height is not a look: it is the strip the
 * shell reserves, so `WinHost.reserve` subtracts it from the desktop and every maximized window is
 * laid out against what is left. A second copy is how a window comes to cover the taskbar.
 *
 * Windows 7's own figures where they are knowable: a 40 px taskbar with large icons, and a 48 px
 * desktop icon grid at 75 px of label pitch. The rest are 7.css's or are stated as choices.
 */

/**
 * THE CHROME LADDER: the four layers that sit above the window stack, as named constants in one
 * place, because the ORDER between them is a fact and four literals in a stylesheet cannot state it.
 *
 * The window stack's own z-indexes start at 1 and grow with the window count (`WinHost.#stack`), so
 * every number here is one no stack can reach rather than one window above the current top — a
 * taskbar a maximized window could cover is a taskbar a reader cannot get back to.
 *
 * `SCREENSAVER_Z` IS THE ONE THAT IS ALSO WRITTEN INLINE, and that is why it has to be a shared
 * constant rather than a stylesheet literal. `WinHost.#stack` writes an inline `z-index` on every
 * frame from its position in the kernel's order, and an inline style outranks every stylesheet
 * rule — so a `.is-screensaver` rule alone was overridden on every stack post and the saver painted
 * at depth 3 under a taskbar at 2147482000. `www/m38.html` is the clause that found it; the fix is
 * `WinHost.#stack` adding this base for that role, importing the number from here.
 *
 * NOT 2147483647. A value at the integer ceiling is one nothing can ever be put over, and the next
 * thing that must be is then unreachable without renumbering the whole ladder.
 */
export const TASKBAR_Z = 2147482000;
export const POPUP_Z = 2147482500;
export const SNAP_PREVIEW_Z = 2147483000;
export const SCREENSAVER_Z = 2147483500;
/**
 * THE BOOT SPLASH, WHICH IS THE ONE RUNG THIS MODULE DOES NOT WRITE.
 *
 * `www/index.html` spells this number in its own inline `<style>`, and it HAS to: the landing page
 * is a static document copied byte for byte by `scripts/publish.py`, so nothing in it can import a
 * constant and nothing may rewrite it. The number is therefore a second copy by construction, and
 * `CLAUDE.md`'s known-second-copies list carries it as one.
 *
 * WHAT IS CLOSED BY DECLARING IT HERE ANYWAY is the ORDER. It must sit above `SCREENSAVER_Z` — the
 * splash covers the boot, and a saver cannot exist before the kernel it is waiting on does, so a
 * saver over the splash would be a picture of an impossible state — and the assertion below now
 * spans all five. Without the rung, raising `SCREENSAVER_Z` by 101 would quietly put a saver over
 * the splash with nothing failing.
 */
export const SPLASH_Z = 2147483600;

/* THE LADDER IS ASSERTED AT MODULE LOAD, because its correctness is entirely in the ORDER and
 * nothing else checks it. A saver below a popup is a start menu showing through a blank screen, and
 * a taskbar above a saver is a lit strip under one — both draw, neither throws, and both read as a
 * rendering defect rather than as a layering mistake. */
for (const [lower, upper] of [["TASKBAR_Z", "POPUP_Z"], ["POPUP_Z", "SNAP_PREVIEW_Z"],
  ["SNAP_PREVIEW_Z", "SCREENSAVER_Z"], ["SCREENSAVER_Z", "SPLASH_Z"]]) {
  const pairs = { TASKBAR_Z, POPUP_Z, SNAP_PREVIEW_Z, SCREENSAVER_Z, SPLASH_Z };
  if (!(pairs[lower] < pairs[upper])) {
    throw new Error(`aero.mjs: the chrome ladder is out of order — ${lower} (${pairs[lower]}) `
      + `must be below ${upper} (${pairs[upper]})`);
  }
}

/** The taskbar's height, in CSS px. Windows 7's large-icon default. */
export const TASKBAR_H = 40;

/** A Superbar button: Windows 7 sizes these to fit the bar's height less a 2 px gutter. */
export const TASK_BTN_H = TASKBAR_H - 6;
export const TASK_BTN_W = 160;

/**
 * THE SHRINK FLOOR, in CSS px: how narrow a Superbar button is allowed to get before the band stops
 * shrinking and starts scrolling.
 *
 * 42 px is the icon plus its gutters, which is a button with no label at all.
 */
export const TASK_BTN_MIN_W = 42;

/** A band scroll chevron, in CSS px. Windows 7 puts a two-arrow pane at the end of an overflowing
 *  bar; this is one pane per direction, sized to the bar the way `show-desktop` is. */
export const BAND_CHEV_W = 15;

/** The start orb: round, and wider than it is tall because it carries the bar's full height. */
export const ORB = TASKBAR_H - 4;

/** A desktop icon's drawing, and the cell it sits in. Windows 7's own 48 px icon on a 75 px
 *  pitch, which is what makes two rows of labels fit without touching.
 *
 *  THE CELL IS NOT DRAWN FROM HERE — `src/bin/files.mjs` owns the grid and draws it (D43) — but
 *  `ICON_CELL_W` is READ, by `www/m17.html`, `www/m18.html` and `www/m19.html`, to place a live
 *  window clear of the icon column (constraint 289). It is still the honest width: the desktop
 *  view's own pitch is `cellW` 80 + `CELL_GAP` 6, the same 86. */
export const ICON_PX = 48;
export const ICON_CELL_W = 86;
export const ICON_CELL_H = 88;

/** A hover thumbnail, as Windows 7 sizes an Aero Peek preview: wide enough to read a caption. */
export const THUMB_W = 196;
export const THUMB_H = 120;

/** How many thumbnails sit in one row of a preview panel before it wraps. The panel's own width
 *  is DERIVED from this and `THUMB_W`; a cap written as a pixel number is how a strip comes to be
 *  wider than the glass it is drawn on. */
export const THUMBS_PER_ROW = 4;

/**
 * Segoe UI MUST NOT be shipped — it is not redistributable, and Microsoft routes distribution
 * licensing through Monotype (constraint 37). So the family is REFERENCED and never served: a
 * reader who has it gets it, everyone else falls through. Selawik is the only free substitute
 * Microsoft itself publishes (SIL OFL 1.1) and is named for the same reason — referenced, not
 * bundled.
 *
 * Selawik is NOT documented as metric-compatible and its own repository lists missing kerning as an
 * open issue, so constraint 37 requires every layout to be measured against both. THAT CANNOT BE
 * DONE HERE: Segoe UI cannot legally be obtained for the comparison, which is why nothing in this
 * file depends on a glyph advance. The caption is a flex row that truncates, the buttons are fixed
 * boxes, and `src/wm/winhost.mjs` measures the terminal cell from a real rendered glyph rather than
 * assuming 8x16.
 */
export const UI_FONT =
  '"Segoe UI", Selawik, system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';

/**
 * The filtered area of one window's frame, in CSS px^2 — the sum of each glass strip's own border
 * box, which is the unit `backdrop-filter` charges in and the unit constraint 49 requires a
 * governor to account.
 *
 * THIS IS THE ONE DEFINITION. M12's admission controller must call it rather than restate it: a
 * second copy is how a governor comes to believe a geometry the stylesheet does not render, which
 * is the ~17x under-read constraint 49 exists to forbid.
 */
export const ringArea = blurRingArea;

/** The same window as ONE glass node, for the comparison D13 rests on. Kept beside `ringArea` so
 *  the two are read together and the ratio is never quoted without both. */
export const boxArea = blurBoxArea;

const additive = (alpha) =>
  `rgba(${COLORIZATION.r}, ${COLORIZATION.g}, ${COLORIZATION.b}, ${alpha.toFixed(3)})`;

/**
 * The skin, as one stylesheet.
 *
 * Generated from the constants above rather than written as a `.css` file, for the reason
 * `CLAUDE.md`'s single-source table gives: `CAP_H` and `INSET` are the terms of `ringArea`, and a
 * stylesheet carrying 29 and 6 as literals is the drift that makes a governor account a frame
 * nobody renders. */
export function styleSheet() {
  /* THE CSS BELOW IS A TEMPLATE LITERAL, SO A BACKTICK IN A COMMENT ENDS IT. Every reference in
   * these comments uses 'single quotes' for that reason, and it has broken the module twice —
   * `node --check src/wm/aero.mjs` names the line at once, and the m11 check comes out BROKEN
   * rather than failing, because nothing that imports this file loads. */
  return `
/* The one BACKDROP ROOT every strip blurs. Every window is a SIBLING under it: a wrapper per
 * window carrying opacity, a filter, a mask, a clip-path or a mix-blend-mode would become a
 * backdrop root and silently cut the blur chain for everything inside it — measured, and the
 * failure has no symptom except flat glass (docs/designs/REVIEW-FINDINGS.md §8). That is why
 * nothing below animates opacity, and why the sheen layers are DESCENDANTS of their strip. */
.aero-desktop {
  position: relative;
  overflow: hidden;
  font: ${FONT_PX}px/1.4 ${UI_FONT};
  /* The selection goes, and it is A mechanism rather than A TIDY-UP: a long press on text raises
   * the platform's own selection handles, and a long press is the shell's gesture for a context
   * menu (src/wm/touch.mjs). The terminal is a 'pre' full of real text, so without this a reader
   * holding a finger on the prompt gets Android's word selection over the OS.
   *
   * THE TERMINAL PUTS IT BACK FOR A MOUSE, and only for a mouse — see the '.terminal' rule, which
   * carries the media query and the reason. Everywhere else a selection is still nothing but an
   * obstruction: 'src/wm/terminal.mjs' is the one reader of 'window.getSelection' in this repo
   * ('grep -rn getSelection src/ www/' is the count) and it reads only its own screen.
   *
   * 'touch-action' IS *NOT* Set here, and that is deliberate. It would be the obvious place, and it
   * is the wrong one: the property is intersected over the whole ancestor chain up to the element
   * that implements the gesture
   * <https://www.w3.org/TR/pointerevents/#the-touch-action-css-property>,
   * so 'none' on this element is final and no descendant can put panning back. '.taskbar-band' is
   * a real 'overflow-x: auto' scroller (M22) and a finger swipe along it is the gesture it exists
   * for. So the frames claim their own touches, below, and the band keeps 'pan-x'. */
  user-select: none;
  -webkit-user-select: none;
  /* And the grey flash Android paints over whatever a finger lands on, which would be a flash over
     a process's own pixels. */
  -webkit-tap-highlight-color: transparent;
  background:
    radial-gradient(120% 90% at 78% 18%, rgba(104,170,222,.55) 0%, transparent 62%),
    radial-gradient(100% 80% at 8% 96%, rgba(6,22,42,.65) 0%, transparent 70%),
    linear-gradient(168deg, #3a74ab 0%, #1b4a78 52%, #0d2944 100%);
}

/* NO backdrop-filter, no opacity, no transform-with-filter: the frame is a transparent box that
 * positions four strips and a client area. Its own border box is never filtered, which is the
 * whole of why the ring is 10.33x cheaper than the box. */
.aero-desktop .window {
  /* A frame owns every touch inside it, and this one property is what says so.
   *
   * MEASURED, and it is the difference between A window that drags and one that does NOT
   * (constraint 365). Without it the browser claims a one-finger drag for panning: a caption swipe
   * at 390x844 delivers 'pointerdown', ONE 'pointermove' and then 'pointercancel', and the window
   * moves 2 px and stops. With it the stream arrives whole — nine moves, no cancel — and the same
   * swipe moves the window 168 px, with 'WinHost.stats.pointers' reading 13 against 3.
   * 'src/wm/window.mjs' needed NO change for that: the gesture was already written and the browser
   * was taking it away.
   *
   * 'none' and NOT 'manipulation'. 'manipulation' keeps panning and drops only the double-tap zoom,
   * which is the half that matters least — there is nothing to pan to, the desktop IS the viewport,
   * and panning is exactly what cancels the drag.
   *
   * On the frame and NOT on the desktop, for the reason '.aero-desktop' records: the value is
   * intersected up the ancestor chain, so 'none' one level higher would take the taskbar band's own
   * swipe away and no descendant could put it back.
   *
   * It covers the surface, the terminal and the grips because they are all inside the frame — which
   * is also why 'src/wm/surface.mjs' needs no rule of its own: a canvas replaced on every resize
   * would otherwise need one re-applied on every resize. */
  touch-action: none;
  /* POSITIONED, and this is load-bearing rather than tidy. 'src/wm/window.mjs' writes left, top,
   * width and height inline and never 'position', so a sheet that omitted it left the frame
   * 'static': the four strips then resolved their own 'bottom: 0' against the DESKTOP instead of
   * the frame, and the ring measured 41,100 CSS px^2 against a formula of 26,780 while every
   * window sat stacked at the top left. Measured, and the ring proof is what caught it. */
  position: absolute;
  /* Likewise: the strips are inset by the frame's own edges, so a content box would put the right
   * and bottom strips outside the box 'apply()' sized. */
  box-sizing: border-box;
  background: transparent;
  border: 0;
  border-radius: ${RADIUS}px ${RADIUS}px 2px 2px;
  /* The outer ring and the drop shadow. box-shadow does not establish a backdrop root, so the
   * shadow is free of the blur chain. The 1 px dark outer and 1 px light inner line are the whole
   * of the Aero edge; 7.css arrives at the same pair independently. */
  box-shadow:
    0 0 0 1px rgba(0,0,0,.70),
    inset 0 0 0 1px rgba(255,255,255,.28),
    0 12px 30px rgba(0,0,0,.45);
  color: #fff;
  font: ${FONT_PX}px/1.4 ${UI_FONT};
  display: block;
}
/* AND 'hidden' MUST STILL HIDE THE FRAME ITSELF. The rule above carries an AUTHOR 'display: block',
 * and an author declaration of 'display' beats the UA stylesheet's '[hidden] { display: none }'
 * whatever the specificity — the same trap '.title-box', '.snap-preview', '.band-chev' and
 * '.shell-popup' are each already guarded against in this file, and the one place it was missed.
 *
 * MEASURED, AND IT IS WHAT MINIMIZE DID INSTEAD OF HIDING. 'src/wm/window.mjs''s 'apply()' sets
 * 'el.hidden' for 'WST_MIN' and nothing else, so a minimized window kept 'display: block' and a
 * live 390x804 border box: it stayed DRAWN, and 'document.elementFromPoint' at its middle still
 * answered its own canvas, so it swallowed every press aimed at whatever was beneath it. On a phone
 * that is the whole product — 'screenMustFill' maximizes every window to the work area, so ONE
 * minimized window covered the entire desktop and no icon on it could be double-tapped at all,
 * while the long press still reached the shell's own listener and made the surface look alive.
 * Readings: '{state: 1, hiddenAttr: true, display: "block", rect: {x: 176, y: 40, w: 390, h: 804}}'
 * against a bare '[hidden]' div's computed 'none' in the same document.
 *
 * NOT 'visibility: hidden' AND NOT 'opacity: 0'. Visibility leaves the box in the layout, and
 * opacity does not take an element out of hit testing at all (constraint 477; the trap
 * 'bench/m35-touch/probe.py''s
 * CLIENT_CORNER records for the keyboard helper). Only 'display: none' takes the frame out of both,
 * which is what the attribute already means everywhere else in this sheet. */
.aero-desktop .window[hidden] { display: none }

/* Each strip's own border box IS part of the ring, which is the point. The filter chain carries
 * brightness(${BLUR_BALANCE}) because Aero scales the blurred backdrop by blurBalance before
 * adding the other two terms; the additive layers add them back. */
.aero-desktop .aero-strip {
  position: absolute;
  backdrop-filter: blur(${BLUR_SIGMA}px) brightness(${BLUR_BALANCE}) saturate(1.25);
  background: transparent;
  box-sizing: border-box;
}
.aero-desktop .aero-cap {
  left: 0; right: 0; top: 0; height: ${CAP_H}px;
  border-radius: ${RADIUS}px ${RADIUS}px 0 0;
  display: flex; align-items: center; gap: 6px;
  padding: 0 4px 0 ${INSET + 2}px;
}
.aero-desktop .aero-left { left: 0; top: ${CAP_H}px; bottom: 0; width: ${INSET}px }
.aero-desktop .aero-right { right: 0; top: ${CAP_H}px; bottom: 0; width: ${INSET}px }
.aero-desktop .aero-bottom {
  left: ${INSET}px; right: ${INSET}px; bottom: 0; height: ${INSET}px;
  border-radius: 0 0 2px 2px;
}

/* The additive term: the afterglow and colorization, summed (see ADDITIVE_ALPHA). plus-lighter is
 * the CSS operator matching DWM's D2D1_COMPOSITE_MODE_PLUS, so the result can clip above 1.0 and
 * reads as lit rather than painted. A DESCENDANT of its strip, never an ancestor. */
.aero-desktop .aero-sheen {
  position: absolute; inset: 0; pointer-events: none;
  background: ${additive(ADDITIVE_ALPHA)};
  mix-blend-mode: plus-lighter;
}

/* The specular highlight. ANCHORED TO THE VIEWPORT, not to the window: Aero's streak is a bitmap
 * in monitor space, so 'background-attachment: fixed' is the right primitive and a per-window
 * gradient that slid with the window would be the wrong one. 7.css reaches the same conclusion.
 *
 * DEPARTURE: Aero parallaxes the streak at 0.1 — it moves 10% of the window's own motion. 'fixed'
 * is parallax 0.0. Closing that needs the window's position in the gradient's offset, which is a
 * style write per drag frame; it is not worth a main-thread write per frame for 10% of a highlight
 * and is recorded rather than silently approximated. */
.aero-desktop .aero-light {
  position: absolute; inset: 0; pointer-events: none;
  mix-blend-mode: plus-lighter;
  background:
    linear-gradient(103deg,
      rgba(255,255,255,0) 0%,
      rgba(255,255,255,.16) 18%,
      rgba(255,255,255,.04) 34%,
      rgba(255,255,255,0) 52%,
      rgba(255,255,255,.10) 74%,
      rgba(255,255,255,0) 100%)
    left center / 100vw 100vh no-repeat fixed;
}

/* INACTIVE GLASS: more backdrop through, less tint. Two numbers, not one opacity. ':focus-within'
 * is the honest page-side reading of "this window holds the keyboard" — it needs no new state and
 * cannot disagree with where the keystrokes are actually going. */
.aero-desktop .window:not(:focus-within) .aero-strip {
  backdrop-filter: blur(${BLUR_SIGMA}px) brightness(${inactiveBlurBalance().toFixed(3)}) saturate(1.1);
}
.aero-desktop .window:not(:focus-within) .aero-sheen {
  background: ${additive(ADDITIVE_ALPHA * INACTIVE_COLOR_SCALE)};
}

/* The GLOW is load-bearing, not decoration. Caption text sits over a blurred backdrop whose
 * luminance is unknown — the same caption crosses black and white in one drag — so no single text
 * colour has a contrast ratio. Windows 7 solves it with DrawThemeTextEx and a glow size; here that
 * is a halo of the opposite luminance, which gives the glyph LOCAL contrast wherever it lands.
 * 'scripts/check.py''s m11 check asserts exactly that, at both ends of a black/white seam. */
/* THE CAPTION'S ICON. 16 px is Windows 7's own caption icon, and it sits before the title with
   the same 6 px gap the caption's flex row uses. It is EMPTY on a window whose program the shell
   does not recognise, so the rule must not reserve space for nothing. */
.aero-desktop .window-icon {
  flex: 0 0 auto;
  display: flex; align-items: center;
  position: relative; z-index: 2;
  filter: drop-shadow(0 1px 1px rgba(0,16,38,.75));
}
.aero-desktop .window-icon:empty { display: none }
.aero-desktop .window-title h2 {
  font: 600 ${FONT_PX}px/1 ${UI_FONT};
  margin: 0; flex: 1 1 auto; min-width: 0;
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  position: relative; z-index: 2;
  color: #fff;
  text-shadow:
    0 0 3px rgba(0,16,38,.95), 0 0 6px rgba(0,16,38,.85),
    0 0 10px rgba(0,16,38,.60), 0 1px 1px rgba(0,16,38,.90);
}
.aero-desktop .title-buttons {
  display: flex; align-items: center; gap: 2px;
  position: relative; z-index: 2;
}
.aero-desktop .title-box {
  font: ${FONT_PX}px/1 ${UI_FONT};
  width: ${BTN_W}px; height: ${BTN_H}px;
  display: grid; place-items: center;
  color: #0b1b2b;
  border: 1px solid rgba(0,0,0,.30);
  border-radius: 3px;
  background: linear-gradient(rgba(255,255,255,.80), rgba(255,255,255,.42) 48%, rgba(255,255,255,.60));
  box-shadow: 0 0 0 1px rgba(255,255,255,.55);
  cursor: pointer;
  padding: 0;
}
/* 7.css's radial cyan hover glow. Within the UX Guide's 50 ms hover budget. */
.aero-desktop .title-box:hover {
  background:
    radial-gradient(120% 160% at 50% 120%, rgba(120,225,255,.95) 0%, rgba(255,255,255,.55) 70%),
    linear-gradient(rgba(255,255,255,.85), rgba(255,255,255,.50));
  transition: background 50ms linear;
}
.aero-desktop .window-close { width: ${CLOSE_W}px }
.aero-desktop .window-close:hover {
  background:
    radial-gradient(120% 160% at 50% 120%, rgba(255,140,120,.95) 0%, rgba(255,235,230,.6) 70%),
    linear-gradient(rgba(255,210,200,.9), rgba(230,120,100,.75));
}
.aero-desktop .window-end {
  width: auto; padding: 0 7px;
  background: linear-gradient(rgba(255,196,186,.92), rgba(206,72,52,.86));
  color: #fff;
}
/* AND 'hidden' MUST STILL HIDE IT. '.title-box' carries 'display: grid', and an AUTHOR declaration
 * of 'display' beats the UA stylesheet's '[hidden] { display: none }' — so without this rule End
 * Process is offered on every healthy window, which is M7's not-responding affordance permanently
 * on and the escape hatch for a wedged process indistinguishable from an idle one.
 *
 * 'src/wm/window.mjs' sets the attribute correctly and M7's page is unskinned, so M7's own clause
 * asserts on a frame this rule never touches. 'scripts/check.py''s m11 check is what asserts it. */
.aero-desktop .title-box[hidden] { display: none }

/* OPAQUE, and inset on four sides so the strips surround it without overlapping — the ring area
 * is a sum of disjoint boxes or it is not the ring. Windows 7's own rule allows glass only in
 * "small regions touching the window frame without text", so an opaque client area is more
 * faithful rather than a concession. */
.aero-desktop .window-body {
  position: absolute;
  left: ${INSET}px; right: ${INSET}px; top: ${CAP_H}px; bottom: ${INSET}px;
  display: flex; min-height: 0;
  background: ${cssColor(pal.BODY_FILL)};
  border-top: 1px solid rgba(255,255,255,.65);
  box-shadow: inset 0 0 0 1px rgba(0,0,0,.18);
  color: ${cssColor(pal.INK)};
  overflow: hidden;
}
.aero-desktop .terminal {
  margin: 0; flex: 1 1 auto; min-width: 0;
  padding: 6px 8px;
  font: ${FONT_PX}px/1.45 ui-monospace, Menlo, Consolas, monospace;
  background: ${TERM_PAPER}; color: ${TERM_INK};
  white-space: pre-wrap; overflow: auto;
  outline-offset: -2px;
  /* 'position: relative' IS NOT HERE and belongs to the widget, which writes it inline: it is what
   * makes the selection overlay's boxes resolve against the screen's own padding box and scroll
   * with the glyphs, so a host without this sheet needs it too. */
}
/* THE SCREEN IS SELECTABLE AGAIN, AND ONLY WHERE A MOUSE IS. '.aero-desktop' turns the selection
 * off for a measured reason — a long press on text raises the platform's own selection handles over
 * the gesture this shell uses for a context menu — and that reason is about a FINGER. The media
 * queries are the live complement of 'isCoarsePrimary' in 'src/wm/touch.mjs'
 * ('(pointer: coarse) && !(any-pointer: fine)'), asked by the engine on every match rather than
 * once at construction, which is the property that file's own docstring argues for.
 *
 * 'user-select' is inherited but a descendant MAY override an ancestor's 'none'
 * <https://drafts.csswg.org/css-ui-4/#content-selection>, which 'touch-action' may not — so this
 * is expressible here and the 'touch-action' rule above still cannot be. */
@media (pointer: fine), (any-pointer: fine) {
  .aero-desktop .terminal { user-select: text; -webkit-user-select: text }
}
/* A SELECTION WHERE THE KEYBOARD IS: a solid block with the glyphs inverted over it, which is the
 * one thing '::selection' does and does perfectly. */
.aero-desktop .terminal::selection {
  background: ${MARK_INK};
  color: ${TERM_PAPER};
}
/* AND WHERE IT IS NOT: nothing, because the mark is then an OUTLINE, and '::selection' accepts only
 * colour, background-color, text-decoration and text-shadow
 * <https://drafts.csswg.org/css-pseudo-4/#highlight-styling> — a border is not expressible there at
 * any price. 'src/wm/terminal.mjs''s overlay draws it from the rects the browser measured for the
 * same range. The two states are exclusive, so no text is ever marked twice. */
.aero-desktop .terminal.${IDLE_CLASS}::selection {
  background: transparent;
  color: inherit;
}
/* ONLY THE MARK IS HERE. The overlay's geometry is written inline by 'src/wm/terminal.mjs', which
 * says why: a host that does not install this sheet still has to lay the boxes out of flow. */
.aero-desktop .terminal-sel-box {
  border: ${MARK_EDGE_PX}px solid ${MARK_INK};
}
/* THE CURSOR, AS A BLOCK, and the same two states: filled where the keyboard is, an outline of the
 * same cell where it is not. Only the mark is here — 'src/wm/terminal.mjs' measures the cell out of
 * a real Range and writes every length inline, for the overlay's reason.
 *
 * 'box-sizing' IS THE WIDGET'S, written inline, so the outline grows inward and the block and the
 * outline cover exactly the same cell. Without it the outline is two pixels wider than the glyph it
 * is drawn around, which reads as a cursor that moves when a window loses focus. */
.aero-desktop .terminal-cur {
  background: ${MARK_INK};
}
.aero-desktop .terminal.${IDLE_CLASS} .terminal-cur {
  background: transparent;
  border: ${MARK_EDGE_PX}px solid ${MARK_INK};
}
/* THE BACKGROUND IS THE SKIN'S AND THE EXTENT IS NOT. A surface's CSS box is its contract with the
 * kernel — the accounted area has to be the visible area or constraint 49's governor charges for a
 * rectangle nobody renders — so 'src/wm/surface.mjs' sets width, height, flex and both min-* floors
 * inline, on every host. A copy here would be a second statement of a fact with one owner, and the
 * hosts that do not load this sheet would not get it. */
.aero-desktop .window-body canvas { background: ${cssColor(pal.CANVAS_FILL)} }

.aero-desktop .is-not-responding .window-title h2 { color: #d8dde2 }
.aero-desktop .is-not-responding .aero-sheen { background: rgba(190,190,190,.28) }
.aero-desktop .is-blocked { box-shadow: 0 0 0 1px rgba(0,0,0,.55), 0 8px 18px rgba(0,0,0,.35) }
.aero-desktop .is-blocked .aero-sheen { background: ${additive(ADDITIVE_ALPHA * 0.25)} }
.aero-desktop .is-blocking .aero-cap {
  background: rgba(255,236,150,.55);
}
.aero-desktop .window[data-window-mode="3"] {
  box-shadow: 0 0 0 1px rgba(216,209,74,.95), 0 12px 30px rgba(0,0,0,.45);
}
.aero-desktop .window[data-drop-target="1"] .aero-strip {
  backdrop-filter: blur(${BLUR_SIGMA}px) brightness(${BLUR_BALANCE}) saturate(1.8);
}
.aero-desktop .window[data-drop-target="1"] .window-body {
  box-shadow: inset 0 0 0 2px rgba(120,205,255,.95);
}
/* THE FILTER GOES AND A FLAT FILL TAKES ITS PLACE. The whole point is to stop paying for the blur,
 * so this must REMOVE 'backdrop-filter' rather than change it: 'blur(0px)' still costs an offscreen
 * buffer and a filter pass, which is the cost being shed.
 *
 * The fill is the colorization colour at the same additive weight the glass carries, so a degraded
 * window reads as the same window rather than as a different theme — Windows 7's own basic theme
 * does the same thing with the same colour. */
.aero-desktop .window.is-flat .aero-strip {
  backdrop-filter: none;
  background: ${additive(ADDITIVE_ALPHA)};
}
/* And its additive layers go with it: a 'plus-lighter' layer over a flat fill is a second
 * compositing pass bought for nothing once there is no backdrop showing through. */
.aero-desktop .window.is-flat .aero-sheen,
.aero-desktop .window.is-flat .aero-light { display: none }
/* A FLAT WINDOW STILL SHOWS WHETHER IT HAS THE KEYBOARD. The inactive look is carried by the
 * strip's brightness and the sheen, and the two rules above remove both — so without this a
 * degraded unfocused caption is pixel-identical to a degraded focused one, and a desktop under the
 * governor loses the one cue that says which window you are typing into. The fill carries it
 * instead, on the same 0.4 scale the glass uses. */
.aero-desktop .window.is-flat:not(:focus-within) .aero-strip {
  background: ${additive(ADDITIVE_ALPHA * INACTIVE_COLOR_SCALE)};
}

/* THE DRAG CHIP IS NOT SCOPED TO .aero-desktop, AND THE UNSCOPED SELECTOR IS LOAD-BEARING.
   install() puts that class on the DESKTOP ELEMENT and WinHost's #dragBegan appends the chip to
   document.body, so the chip is the desktop's SIBLING and a descendant selector matches nothing:
   measured, dragme.txt then draws an 84x21 box of unstyled inherited monospace with no padding,
   and an empty name draws 0x0. Scoping by the SHEET is what keeps it Aero's: this stylesheet
   exists only on the pages that call install(), and www/m10.html -- the one page carrying a
   .drag-image rule of its own -- is not one of them, so there is no selector to collide with.

   NO BACKTICK MAY APPEAR IN THIS COMMENT. It sits inside styleSheet()'s template literal, so one
   closes the string and nothing that imports this file loads. node --check names the line. */
.drag-image {
  font: ${FONT_PX}px/1.3 ${UI_FONT};
  padding: 3px 7px; border-radius: 3px;
  background: rgba(16,38,62,.82); color: #eaf4ff;
  box-shadow: 0 0 0 1px rgba(255,255,255,.45), 0 4px 12px rgba(0,0,0,.5);
}

/* WHERE THE WINDOW WOULD LAND, drawn while the pointer holds an edge. Windows 7 shows a
   translucent pane with a bright border, and the border is the load-bearing half: over a dark
   desktop a translucent fill alone is nearly invisible.

   NO TRANSITION AND NO OPACITY ANIMATION. An animated opacity on a child of the backdrop root
   would establish one and sever the blur chain for a frame at a time, which is the failure with no
   symptom (docs/designs/REVIEW-FINDINGS.md section 8). */
/* TWO TONES, DARK OUTSIDE LIGHT, because one tone only has contrast against one backdrop. A
   near-white 2 px border is crisp over a dark desktop and INVISIBLE over a light one — reported
   from a page whose right half is white, and true of any pale wallpaper. Pairing the light ring
   with a dark one outside it means whichever tone the backdrop swallows, the other is the one that
   shows: the edge carries its own contrast rather than borrowing the desktop's. Windows 7's own
   preview pane is drawn the same way. */
.aero-desktop .snap-preview {
  z-index: ${SNAP_PREVIEW_Z};
  border-radius: 3px;
  background: rgba(146,200,245,.22);
  box-shadow:
    inset 0 0 0 2px rgba(220,240,255,.9),
    inset 0 0 0 3px rgba(10,30,52,.75),
    0 0 0 1px rgba(10,30,52,.55),
    0 0 18px rgba(120,190,245,.45);
}
.aero-desktop .snap-preview[hidden] { display: none }

/* A MAXIMIZED FRAME LOSES ITS ROUNDED TOP CORNERS, which is Windows 7's own behaviour and is not
   decoration: a rounded corner against the top of the work area shows a wedge of desktop through
   a window that is supposed to be filling it. */
.aero-desktop .window.is-maximized { border-radius: 0 }
.aero-desktop .window.is-maximized .aero-cap { border-radius: 0 }
/* The grips go with the geometry: a docked window's size is the state's, so a resize would be
   undone by the next layout. 'src/wm/window.mjs' refuses the gesture; this stops the cursor
   promising it. */
.aero-desktop .window.is-maximized .window-grip,
.aero-desktop .window.is-snapped .window-grip,
.aero-desktop .window.is-desktop .window-grip { display: none }

/* A finger cannot hit A 4 px edge, so under a coarse pointer the grips grow OUTWARD, into the
   desktop, and never inward over the frame.

   The outward offset is the whole of this rule's correctness and it was missing once. Growing the
   extents alone put a ${TARGET_MIN_AA_PX} px 'grip-n' over a ${WIN_CAP_H} px caption at z-index 3,
   above '.title-buttons' at z-index 2 -- so on a tablet the close, maximize and minimize buttons
   were covered by A resize grip and a press on Close resized the window, for a mouse as well as a
   finger, with ${WIN_CAP_H - TARGET_MIN_AA_PX} px of caption left to drag by. The corners were
   worse: ${TARGET_MIN_PX}x${TARGET_MIN_PX} over a ${GRIP_CORNER_PX} px corner ate
   ${TARGET_MIN_PX - GRIP_CORNER_PX} px of client area on both axes. Every grip SIZE assertion was
   green throughout, because a size says nothing about what a point lands on (373, 376).

   Each offset is the growth and NOT the size, so the native edge stays exactly where
   'src/wm/window.mjs' put it and only the new area is outside the frame. 'grip-n' is the one edge
   whose native extent is not 'WIN_INSET' -- it is ${GRIP_N_PX} px, because the top grip overlaps
   the caption's first few pixels by Windows 7's own geometry -- so it has its own term rather than
   sharing the inset.

   The cost, recorded rather than hidden: an outward grip hangs over the desktop and over any
   window behind this one, so on a tablet a press within ${TARGET_MIN_AA_PX - WIN_INSET} px outside
   a frame resizes it instead of reaching what is under it. That is the trade every touch window
   manager makes, and it is the right way round: the thing being covered is empty desktop rather
   than this window's own controls.
   Measured at 390x844: the eight grips are 4, 6, 6, 6 px on the edges and 10x10 at the corners
   (constraint 366). A finger's contact patch is an order of magnitude wider than that, so a resize
   is unreachable by hand on this skin as it stands.

   '(pointer: coarse)' and NOT 'any-pointer', because this is about the PRIMARY pointer's size: a
   laptop with a touchscreen answers 'any-pointer: coarse' and has a trackpad, and growing its grips
   would take 48 px of client area from a reader who never touches the screen
   <https://drafts.csswg.org/mediaqueries-4/#pointer>. 'src/wm/touch.mjs's 'isCoarsePrimary' is NOT
   the same test and
   MUST NOT be described as one: it asks '(pointer: coarse) && !(any-pointer: fine)', one conjunct
   more than this rule. They disagree on exactly one device -- a tablet with a mouse or trackpad
   paired -- where the grips grow and the keyboard helper does NOT take focus. That is deliberate
   in both directions: a grip is about the size of what is pointing, and a reader with a real
   keyboard should type into the window rather than into a hidden textarea. Two rules, two
   questions (377).

   Two sizes, and both are cited floors rather than one being arithmetic on the other. The corners
   get SC 2.5.5 Target Size (Enhanced)'s ${TARGET_MIN_PX} px because a corner is the target a hand
   actually aims for -- it resizes both axes at once -- and the edges get SC 2.5.8 (Minimum)'s
   ${TARGET_MIN_AA_PX} px, because the enhanced figure on two opposing edges would eat
   ${TARGET_MIN_PX * 2} px of a 390 px window's client area and a tap meant for a program would
   resize the window instead
   <https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html>
   <https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html>.

   The edge was 'TARGET_MIN_PX / 2' FIRST, and this comment claimed it cleared the aa floor. It
   computed 22 px, which is UNDER 24 -- a false claim sitting next to the number that falsified it.
   'bench/m35-touch/probe.py' asserts the rendered figure against 24 and not against whatever this
   rule computed, which is why it caught it (constraint 371).

   '!important' is REQUIRED and is the reason this is A separate rule. 'src/wm/window.mjs' writes
   the grip's extent INLINE, deliberately -- where a frame can be grabbed is behaviour, and a host
   that does not install this sheet still has to be resizable -- and an inline declaration outranks
   any selector. So the geometry keeps its one definition in the module that owns it, and the skin
   overrides the one axis a finger cannot reach. The alternative is a second copy of eight boxes.

   A phone never sees this, and that is NOT A CONTRADICTION: 'screenMustFill' maps a normal window
   MAXIMIZED on a narrow work area and the rule three lines above hides every grip on a docked
   window. It is the TABLET -- coarse pointer, work area wide enough to float windows -- that this
   is for, and that is exactly the device with both a finger and a floating frame. */
@media (pointer: coarse) {
  .aero-desktop .window-grip.grip-n {
    height: ${TARGET_MIN_AA_PX}px !important;
    top: ${-(TARGET_MIN_AA_PX - GRIP_N_PX)}px !important;
  }
  .aero-desktop .window-grip.grip-s {
    height: ${TARGET_MIN_AA_PX}px !important;
    bottom: ${-(TARGET_MIN_AA_PX - WIN_INSET)}px !important;
  }
  .aero-desktop .window-grip.grip-w {
    width: ${TARGET_MIN_AA_PX}px !important;
    left: ${-(TARGET_MIN_AA_PX - WIN_INSET)}px !important;
  }
  .aero-desktop .window-grip.grip-e {
    width: ${TARGET_MIN_AA_PX}px !important;
    right: ${-(TARGET_MIN_AA_PX - WIN_INSET)}px !important;
  }
  .aero-desktop .window-grip.grip-nw,
  .aero-desktop .window-grip.grip-ne,
  .aero-desktop .window-grip.grip-sw,
  .aero-desktop .window-grip.grip-se {
    width: ${TARGET_MIN_PX}px !important;
    height: ${TARGET_MIN_PX}px !important;
  }
  .aero-desktop .window-grip.grip-nw,
  .aero-desktop .window-grip.grip-ne { top: ${-(TARGET_MIN_PX - GRIP_CORNER_PX)}px !important }
  .aero-desktop .window-grip.grip-sw,
  .aero-desktop .window-grip.grip-se { bottom: ${-(TARGET_MIN_PX - GRIP_CORNER_PX)}px !important }
  .aero-desktop .window-grip.grip-nw,
  .aero-desktop .window-grip.grip-sw { left: ${-(TARGET_MIN_PX - GRIP_CORNER_PX)}px !important }
  .aero-desktop .window-grip.grip-ne,
  .aero-desktop .window-grip.grip-se { right: ${-(TARGET_MIN_PX - GRIP_CORNER_PX)}px !important }
  /* And the chevrons at either end of the band, which M22 measured at ${BAND_CHEV_W} px wide. They
     are the band's keyboard-free route to a button that scrolled out of reach, so a chevron a
     finger misses makes that button unreachable again. The band's own swipe is the other route and
     both are kept: a reader who swipes does not need these, and one who taps does. */
  .aero-desktop .band-chev { min-width: ${TARGET_MIN_AA_PX}px }

  /* The three title boxes and the tray, which the grip rules above forgot. Measured on a 390 px
   * phone: close 48x19, maximize and minimize 29x19, a tray icon 20x20 — all under SC 2.5.8's 24,
   * while the taskbar button next to them is 108x34 and was always reachable. So the close box was
   * the one control a reader could not hit by hand, and a miss lands on the caption, where a hold
   * is the window menu: the menu looked like the only way to close a window because it was the
   * only way left (384).
   *
   * 'min-height' and not 'height', because a floor is what SC 2.5.8 specifies and a minimum beats
   * the 'height' already declared above without needing '!important' to say so. The widths are
   * BTN_W 29 and CLOSE_W 48 and already clear 24, so 'min-width' here guards them rather than
   * changing them.
   *
   * The caption MUST NOT grow with them. WIN_CAP_H is 29 and the kernel accounts a frame's border
   * box from it (constraint 49, D37), so a taller caption under a media query would desync the
   * blur accounting from what is drawn, in one engine and not the other. 24 inside 29 fits and 44
   * does not, which is why these take the AA floor where a corner grip takes the AAA one. */
  .aero-desktop .title-box {
    min-height: ${TARGET_MIN_AA_PX}px;
    min-width: ${TARGET_MIN_AA_PX}px;
  }
  .aero-desktop .tray-icon {
    min-width: ${TARGET_MIN_AA_PX}px;
    min-height: ${TARGET_MIN_AA_PX}px;
  }
}

/* A DOCK WINDOW IS NEVER SEEN. WROLE_DOCK exists to publish rows the shell draws page-side and
   renders nothing of its own, so the frame leaves the LAYOUT rather than merely going transparent:
   a zero-opacity frame still takes pointer events, which would leave an invisible click target
   lying over the desktop. EWMH's _NET_WM_WINDOW_TYPE_DOCK is the model -- see
   docs/research/10-freedesktop-shell.md. */
.aero-desktop .window.is-dock { display: none }

.aero-desktop .window.is-desktop {
  box-shadow: none;
  border-radius: 0;
}
.aero-desktop .window.is-desktop .window-title,
.aero-desktop .window.is-desktop .aero-strip { display: none }
.aero-desktop .window.is-desktop .window-body {
  position: absolute; inset: 0;
  background: transparent;
  border-top: 0;
  box-shadow: none;
  overflow: hidden;
}
/* AND THE CANVAS INSIDE IT, WHICH THE RULE ABOVE DOES NOT REACH. A transparent client area is not
   a transparent window: '.window-body canvas' carries 'background: #fff' for every OTHER window,
   and the desktop IS a surfaced process (D43) — so without this its canvas covers the whole work
   area with an opaque sheet and the wallpaper is gone.
   BOTH HALVES ARE NEEDED AND NEITHER IS SUFFICIENT: this rule alone leaves the program's opaque
   DL_CLEAR, and a transparent DL_CLEAR alone leaves this white sheet. bench/m26-desktop/probe.py
   has one control per half for that reason. */
.aero-desktop .window.is-desktop .window-body canvas { background: transparent }

/* THE SCREEN SAVER COVERS EVERYTHING, AND 'everything' INCLUDES THE SHELL'S OWN CHROME.
   WROLE_SCREENSAVER's geometry is the whole surface (Win.boxForState) and not the work area, but
   geometry alone leaves it UNDER the taskbar: the bar's z-index is a number no window stack can
   reach, chosen so a maximized window can never cover it. That rule is right for a window and wrong
   for exactly this one, so the saver needs a number above the bar AND above '.shell-popup' -- a
   start menu left open when a reader walked away would otherwise read straight through the saver,
   which looks like a rendering defect rather than a screen saver. Above '.snap-preview' too, for the
   same reason one may be live when the clock runs out.

   THOSE TWO ARE ASSERTED AS A LADDER AND NOT AS A PICTURE. The module-load check below compares the
   four constants; no rig opens a start menu under a live saver and photographs the result, and
   www/m38.html says so where it used to claim otherwise. What the ladder cannot catch is a rule
   that stopped matching -- that half is the taskbar comparison in
   bench/m38-screensaver/firefox-saver.py, which reads two LIVE elements' computed z-index.

   THE INLINE Z-INDEX IS WHAT ACTUALLY WINS, AND THIS RULE IS STILL NEEDED. 'WinHost.#stack' writes
   'style.zIndex' on every frame from its position in the kernel's order, and an inline style
   outranks every stylesheet rule -- so this rule ALONE was overridden on every stack post and the
   saver painted at depth 3 under a taskbar at TASKBAR_Z. That is why '#stack' adds SCREENSAVER_Z as
   a base for this role, from the same constant. What this rule still covers is the window between a
   frame being created and the first 'win-stack' arriving, which is where a one-frame flash of an
   unlifted saver would otherwise live. One constant, two writers, no drift.

   THE KERNEL STILL ORDERS THE WINDOWS. Neither half says where the saver sits among frames --
   WinMgr pins it to the end of the stack and posts the order (constraint 226), and '#stack' adds
   this base to the position it was given -- only that the role paints above chrome the kernel does
   not order at all. */
.aero-desktop .window.is-screensaver {
  z-index: ${SCREENSAVER_Z};
  box-shadow: none;
  border-radius: 0;
}
.aero-desktop .window.is-screensaver .window-title,
.aero-desktop .window.is-screensaver .aero-strip,
.aero-desktop .window.is-screensaver .window-grip { display: none }
/* OPAQUE, AND THAT IS THE DIFFERENCE FROM THE DESKTOP'S RULE. A desktop's body and canvas are
   transparent so the wallpaper shows through; a saver that did the same would be a wallpaper with
   some lines on it. The fill is the PROGRAM'S DL_CLEAR and this is only the backstop under it, in
   the same black, so the one frame between the surface arriving and the first draw is not a white
   flash across the whole screen. */
.aero-desktop .window.is-screensaver .window-body {
  position: absolute; inset: 0;
  background: #000;
  border-top: 0;
  box-shadow: none;
  overflow: hidden;
}
.aero-desktop .window.is-screensaver .window-body canvas { background: #000 }

/* THE TASKBAR IS A GLASS STRIP, and it carries the same '.aero-strip' class the frame's four
   strips do — one definition of what glass is, so the bar cannot drift from the windows above it.
   What is added here is only its geometry and the things that sit in it. */
.aero-desktop .taskbar {
  left: 0; right: 0; bottom: 0; height: ${TASKBAR_H}px;
  display: flex; align-items: center; gap: 4px;
  padding: 0 4px;
  /* ABOVE EVERY WINDOW. The window stack's z-indexes start at 1 and grow with the window count,
     so this is a number no stack can reach rather than a number one window above the current top.
     A taskbar a maximized window could cover is a taskbar a user cannot get back to.
     THE ONE EXCEPTION IS THE SCREEN SAVER, which is lifted over this by SCREENSAVER_Z — the
     sentence above is about what a WINDOW can reach, and a saver is a role the kernel enforces
     rather than a window a reader can raise. The ladder's order is asserted where it is declared. */
  z-index: ${TASKBAR_Z};
  border-top: 1px solid rgba(255,255,255,.35);
  box-shadow: 0 -1px 0 rgba(0,0,0,.45), 0 -8px 20px rgba(0,0,0,.28);
  font: ${FONT_PX}px/1.2 ${UI_FONT};
  color: #eaf4ff;
}

/* The start orb. ROUND, GLOSSY, AND NOT A WINDOWS FLAG: the four-pane flag is Microsoft's mark,
   so the glyph here is the same little window this project draws for a program icon
   (src/wm/icons.mjs). The orb's own look — a radial sheen with a bright rim — is the Aero grammar
   and is what makes it read as a button. */
.aero-desktop .taskbar-start {
  flex: 0 0 auto;
  width: ${ORB}px; height: ${ORB}px;
  border-radius: 50%;
  border: 1px solid rgba(255,255,255,.55);
  background:
    radial-gradient(120% 120% at 35% 22%, rgba(255,255,255,.85) 0%, rgba(255,255,255,.12) 42%,
      rgba(255,255,255,0) 60%),
    radial-gradient(90% 90% at 50% 120%, rgba(120,225,255,.85) 0%, rgba(26,98,160,.95) 70%),
    linear-gradient(#2b85c8, #10436f);
  box-shadow: 0 0 0 1px rgba(0,0,0,.5), inset 0 1px 1px rgba(255,255,255,.6),
    0 2px 6px rgba(0,0,0,.45);
  display: grid; place-items: center;
  cursor: pointer; padding: 0;
}
.aero-desktop .taskbar-start:hover {
  background:
    radial-gradient(120% 120% at 35% 22%, rgba(255,255,255,.95) 0%, rgba(255,255,255,.22) 42%,
      rgba(255,255,255,0) 60%),
    radial-gradient(90% 90% at 50% 120%, rgba(170,240,255,.95) 0%, rgba(40,130,200,.95) 70%),
    linear-gradient(#3c9ade, #15568c);
}
.aero-desktop .taskbar-start .wicon { filter: drop-shadow(0 1px 1px rgba(0,0,0,.5)) }

/* The band of program buttons, and the two chevrons that reach past it.

   IT SHRINKS FIRST AND THEN SCROLLS: Windows 7 narrows its buttons to a floor and then gives the
   bar a scroll pane, and narrowing to nothing is how a label becomes unreadable. TASK_BTN_MIN_W
   is that floor, and overflow-x: auto is what makes the overflow past it REACHABLE rather than
   clipped. A clipped button is in the DOM, has a non-zero rect, and cannot be clicked.

   THE SCROLLBAR IS HIDDEN AND THE CHEVRONS ARE THE AFFORDANCE. A horizontal scrollbar inside a
   40 px bar takes its height from the buttons, and on macOS it is an overlay a reader cannot see
   until they are already scrolling. Measured in Chrome 157: a mouseWheel with deltaX: 120 over
   this element moves scrollLeft to 120 and the same event with deltaY: 120 moves it to 0, so a
   plain vertical-wheel mouse has no native route at all and the chevrons are not decoration.

   .is-clipped IS THE band-clips NEGATIVE CONTROL. */
.aero-desktop .taskbar-bandwrap {
  flex: 1 1 auto; min-width: 0;
  display: flex; align-items: center; gap: 2px;
}
.aero-desktop .taskbar-band {
  flex: 1 1 auto; min-width: 0;
  display: flex; align-items: center; gap: 3px;
  overflow-x: auto; overflow-y: hidden;
  /* A SWIPE PAST THE END MUST NOT SCROLL THE DESKTOP BEHIND IT. */
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  /* AND A finger swipe along it is the gesture it exists for. 'pan-x' and not 'auto': the band is
     the one scroller on this desktop, it scrolls in ONE axis, and a vertical swipe that started
     here must not drag the host document. M22 measured that 'deltaY' moves it 0 px, so the axis is
     already its own claim and this is the same claim in the other input's vocabulary. */
  touch-action: pan-x;
}
.aero-desktop .taskbar-band::-webkit-scrollbar { height: 0; width: 0 }
.aero-desktop .taskbar-band.is-clipped { overflow: hidden }

.aero-desktop .band-chev {
  flex: 0 0 auto;
  width: ${BAND_CHEV_W}px; height: ${TASK_BTN_H}px;
  border-radius: 2px;
  border: 1px solid rgba(255,255,255,.3);
  background: linear-gradient(rgba(255,255,255,.18), rgba(255,255,255,.05));
  color: #eaf4ff;
  font: ${FONT_PX + 2}px/1 ${UI_FONT};
  text-shadow: 0 1px 1px rgba(0,16,38,.85);
  display: grid; place-items: center;
  cursor: pointer; padding: 0;
}
.aero-desktop .band-chev:hover:not(:disabled) {
  background: linear-gradient(rgba(190,235,255,.5), rgba(255,255,255,.12));
  border-color: rgba(190,235,255,.6);
}
/* AT AN END, THE CHEVRON IS DRAWN AND DISABLED — this project's standing rule for an inapplicable
   command, and the alternative is a button that moves nothing and says nothing. */
.aero-desktop .band-chev:disabled { opacity: .35; cursor: default }
.aero-desktop .band-chev[hidden] { display: none }

/* A PINNED PROGRAM WITH NO WINDOW: the same button, drawn as an outline rather than a pane, so
   "installed and here" reads differently from "running". Windows 7's own distinction. */
.aero-desktop .task-btn.is-pinned {
  background: none;
  border-color: rgba(255,255,255,.14);
  color: #d7e6f4;
}
.aero-desktop .task-btn.is-pinned:hover {
  background: linear-gradient(rgba(255,255,255,.18), rgba(255,255,255,.06));
  border-color: rgba(190,235,255,.5);
}

.aero-desktop .task-btn {
  flex: 0 1 ${TASK_BTN_W}px;
  height: ${TASK_BTN_H}px;
  min-width: ${TASK_BTN_MIN_W}px;
  display: flex; align-items: center; gap: 6px;
  padding: 0 8px;
  border-radius: 3px;
  border: 1px solid rgba(255,255,255,.18);
  background: linear-gradient(rgba(255,255,255,.14), rgba(255,255,255,.04) 48%,
    rgba(255,255,255,.10));
  color: #eaf4ff;
  font: ${FONT_PX}px/1.2 ${UI_FONT};
  text-shadow: 0 1px 1px rgba(0,16,38,.85);
  cursor: pointer; overflow: hidden;
}
.aero-desktop .task-btn .task-label {
  flex: 1 1 auto; min-width: 0;
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis; text-align: left;
}
.aero-desktop .task-btn:hover {
  background:
    radial-gradient(120% 180% at 50% 120%, rgba(120,225,255,.45) 0%, rgba(255,255,255,.10) 70%),
    linear-gradient(rgba(255,255,255,.22), rgba(255,255,255,.08));
  border-color: rgba(190,235,255,.6);
  transition: background 50ms linear;
}
/* THE ACTIVE WINDOW'S BUTTON IS LIT, and the cue is a border plus a brighter fill rather than a
   colour: the bar is glass over an unknown backdrop, so a hue alone has no contrast to rely on. */
.aero-desktop .task-btn.is-active {
  background: linear-gradient(rgba(255,255,255,.34), rgba(255,255,255,.14) 48%,
    rgba(255,255,255,.26));
  border-color: rgba(220,245,255,.85);
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.35), 0 0 8px rgba(130,205,255,.45);
}
/* A MINIMIZED WINDOW STILL HAS A BUTTON, and it has to read as "here but not on screen" — so it
   is dimmer and flatter rather than absent. A button that disappeared on minimize would leave no
   way back. */
.aero-desktop .task-btn.is-minimized {
  background: linear-gradient(rgba(255,255,255,.07), rgba(255,255,255,.02));
  border-color: rgba(255,255,255,.12);
  color: #c9d8e6;
}
.aero-desktop .task-btn.is-group {
  box-shadow: inset -3px 0 0 rgba(255,255,255,.18), inset -6px 0 0 rgba(255,255,255,.10);
}
.aero-desktop .task-count {
  flex: 0 0 auto;
  font: 600 10px/1 ${UI_FONT};
  padding: 1px 4px; border-radius: 6px;
  background: rgba(10,30,52,.55); border: 1px solid rgba(255,255,255,.35);
}

.aero-desktop .tray {
  flex: 0 0 auto;
  display: flex; align-items: center; gap: 6px;
  padding: 0 2px 0 8px;
  border-left: 1px solid rgba(255,255,255,.18);
}
/* THE NOTIFICATION AREA. A strip of 16 px icons between the band and the clock, which is
   where Windows 7 puts it. It takes no width when no process has published one, so a desktop with
   an empty tray looks exactly like the one that had no tray at all. */
.aero-desktop .tray-icons {
  flex: 0 0 auto;
  display: flex; align-items: center; gap: 3px;
}
.aero-desktop .tray-icon {
  flex: 0 0 auto;
  width: 20px; height: 20px;
  border-radius: 2px;
  border: 1px solid transparent;
  background: none;
  display: grid; place-items: center;
  cursor: pointer; padding: 0;
}
.aero-desktop .tray-icon:hover:not(:disabled) {
  border-color: rgba(190,235,255,.55);
  background: linear-gradient(rgba(255,255,255,.2), rgba(255,255,255,.06));
}
.aero-desktop .tray-icon:disabled { opacity: .45; cursor: default }
.aero-desktop .clock {
  font: ${FONT_PX}px/1.15 ${UI_FONT};
  text-align: center; color: #f2f8ff;
  text-shadow: 0 1px 1px rgba(0,16,38,.9);
  padding: 0 4px;
  display: grid; gap: 1px;
  cursor: default;
}
.aero-desktop .clock .clock-date { font-size: 10px; opacity: .85 }
.aero-desktop .show-desktop {
  width: 14px; height: ${TASKBAR_H - 8}px;
  border-radius: 2px;
  border: 1px solid rgba(255,255,255,.35);
  background: linear-gradient(rgba(255,255,255,.22), rgba(255,255,255,.06));
  cursor: pointer; padding: 0;
}
.aero-desktop .show-desktop:hover {
  background: linear-gradient(rgba(190,235,255,.55), rgba(255,255,255,.12));
}

/* AERO PEEK: every window becomes an outline while the pointer rests on Show desktop.
   THE STRIPS AND THE CLIENT AREA GO, NOT THE FRAME — so the window keeps its place and its
   shadow-free outline shows where it is. An opacity on the frame itself would establish a backdrop
   root and sever the blur chain of everything inside it, which is the failure with no symptom. */
.aero-desktop.is-peeking .window:not(.is-desktop) .aero-strip,
.aero-desktop.is-peeking .window:not(.is-desktop) .window-body { opacity: 0 }
.aero-desktop.is-peeking .window:not(.is-desktop) {
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.8);
}

.aero-desktop .shell-popup {
  position: absolute;
  z-index: ${POPUP_Z};
  min-width: 180px; max-width: 320px;
  padding: 4px;
  border-radius: 4px;
  border: 1px solid rgba(255,255,255,.45);
  /* GLASS, LIKE THE BAR IT RISES FROM — Windows 7's own start menu is a blurred panel, and this
     one has to be: the fill is translucent, so without a blur the DESKTOP'S ICON LABELS read
     straight through the rows and both are unreadable. Blurring the backdrop is what makes a
     translucent panel legible, which is constraint 34's argument applied to a menu rather than to
     a frame.

     It is a filtered box the blur governor does not account, exactly like the taskbar — recorded
     in MILESTONES M14 under what is not done, and bounded: at most one popup exists at a time. */
  backdrop-filter: blur(${BLUR_SIGMA}px) brightness(.55) saturate(1.2);
  background: linear-gradient(rgba(22,52,84,.78), rgba(12,32,56,.86));
  box-shadow: 0 0 0 1px rgba(0,0,0,.55), 0 10px 28px rgba(0,0,0,.55);
  color: #eaf4ff;
  font: ${FONT_PX}px/1.3 ${UI_FONT};
}
.aero-desktop .shell-popup[hidden] { display: none }

/* THE ON-SCREEN CONTROL PAD. 'src/wm/touchpad.mjs' owns WHERE the keys are and this owns what they
   LOOK like — the same split the resize grips are under, and for the same reason: a host that does
   not install this sheet still has to be playable, so the module writes the geometry inline and the
   skin may only add appearance.

   TRANSLUCENT AND BLURRED, because the keys sit OVER a running program's picture. An opaque pad
   would be eight holes punched in whatever is being played; a translucent one without a blur is
   illegible over a textured wall. This is the popup's own argument (constraint 34) applied to a
   control rather than to a panel, and the pad is bounded the same way: at most one per window, and
   only where a reader asked for it.

   THE CONTAINER IS NOT DRAWN AT ALL. It spans the whole client area so the keys can be positioned
   against it, so giving it any fill would be a sheet over the program. Only the keys are visible,
   and 'pointer-events' is the module's — stated there, because a pad that LOOKED transparent and
   still swallowed presses would be the 'opacity: 0' trap in a new place (constraint 477).

   THE BORDER BELOW IS A LAYOUT BOX AND NOT ONLY A LINE, so 'src/wm/touchpad.mjs' writes
   'box-sizing: border-box' inline: without it a key laid out at 44 renders 46 px and the gap
   between two keys of a group comes out 6 against a declared 8 -- the WCAG spacing argument
   'PAD_GAP_PX' is justified by, failing for the thing on the screen. With it this sheet really may
   add any border it likes. */
.aero-desktop .touch-pad-key {
  /* 'display' IS THE SKIN'S AND NOT THE MODULE'S, and that is constraint 477's rule rather than a
     preference. Written inline it would outrank every stylesheet rule including the '[hidden]' one
     below, so a key with nowhere to go would stay drawn and still take presses -- the same trap
     '.window' had, in the change that fixed '.window'. Centring a glyph is appearance, so it lives
     here where a later rule can turn it off. */
  display: grid; place-items: center;
  border-radius: 6px;
  border: 1px solid rgba(255,255,255,.42);
  backdrop-filter: blur(${BLUR_SIGMA}px) brightness(.6) saturate(1.15);
  background: linear-gradient(rgba(28,62,98,.52), rgba(10,28,50,.62));
  box-shadow: 0 0 0 1px rgba(0,0,0,.5), 0 2px 8px rgba(0,0,0,.45);
  color: #eaf4ff;
  font: ${FONT_PX}px/1 ${UI_FONT};
  /* A label is never the subject. The arrows read at any size and the four words are short by
     design, so the one thing this must not do is wrap and push a glyph off its key. */
  white-space: nowrap;
}
.aero-desktop .touch-pad-key[hidden] { display: none }
/* THE PRESSED STATE IS THE ONLY FEEDBACK A FINGER GETS, and it is load-bearing rather than polish:
   a key held for a hundred tics looks exactly like a key not pressed at all otherwise, so a reader
   cannot tell a stuck key from a game that ignored them. 'data-pad-down' is set by the module on
   'pointerdown' and removed on every release path it wires, so the attribute and the key's own held
   state cannot drift apart. NOT ':active' — that follows the browser's own idea of a press and goes
   away the moment a captured finger slides off the element. */
.aero-desktop .touch-pad-key[data-pad-down] {
  background: linear-gradient(rgba(126,196,255,.72), rgba(48,116,182,.78));
  border-color: rgba(255,255,255,.72);
}
.aero-desktop .shell-row {
  display: flex; align-items: center; gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border: 0; border-radius: 3px;
  background: transparent; color: inherit;
  font: inherit; text-align: left;
  cursor: pointer;
}
.aero-desktop .shell-row:hover:not([disabled]) {
  background: linear-gradient(rgba(140,215,255,.35), rgba(80,165,230,.30));
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.35);
}
.aero-desktop .shell-row[disabled] { color: rgba(234,244,255,.45); cursor: default }
.aero-desktop .shell-row .shell-label {
  flex: 1 1 auto; min-width: 0;
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
/* A14's ACCELERATOR, right of the label. DIMMER AND NOT GREY-AS-DISABLED — it names a live
   binding, and this project draws an inapplicable command greyed, so the two must not look alike.
   flex: 0 0 auto because the LABEL is what truncates: a chord cut to "Alt+Shi…" advertises a
   gesture nothing listens for. */
.aero-desktop .shell-row .shell-accel {
  flex: 0 0 auto;
  margin-left: 12px;
  font: ${FONT_PX - 1}px/1.2 ${UI_FONT};
  color: rgba(226,241,255,.72);
  white-space: nowrap;
}
.aero-desktop .shell-sep {
  height: 1px; margin: 3px 6px;
  background: rgba(255,255,255,.22);
}
.aero-desktop .shell-title {
  padding: 2px 8px 6px;
  font: 600 ${FONT_PX}px/1.2 ${UI_FONT};
  color: #cfe6fb;
}

.aero-desktop .startmenu { min-width: 420px; max-width: 460px; max-height: 440px;
  display: grid; gap: 2px }
/* TWO COLUMNS, which is Windows 7's own menu: the programs on the left and the places on the
   right, with a rule between them. The right column is narrower and does not scroll — it is a
   handful of places, and a scrollbar on four rows reads as a mistake. */
.aero-desktop .startmenu .start-columns {
  display: grid; grid-template-columns: 1fr 150px; gap: 6px;
}
.aero-desktop .startmenu .start-left { min-width: 0; display: grid; gap: 2px; align-content: start }
.aero-desktop .startmenu .start-places {
  min-width: 0; display: grid; gap: 1px; align-content: start;
  padding-left: 6px;
  border-left: 1px solid rgba(255,255,255,.22);
}
.aero-desktop .startmenu .start-list { overflow: auto; max-height: 300px; display: grid; gap: 1px }
.aero-desktop .startmenu .start-search {
  width: 100%;
  margin-top: 4px;
  padding: 5px 7px;
  border-radius: 3px;
  border: 1px solid rgba(255,255,255,.45);
  background: rgba(255,255,255,.92);
  color: #10212f;
  font: ${FONT_PX}px/1.2 ${UI_FONT};
}
.aero-desktop .startmenu .start-foot {
  display: flex; justify-content: flex-end; padding-top: 4px;
}

/* A hover thumbnail: the panel, a canvas, and the window's title above it — which is the order
   Windows 7 uses, because the title is what tells two identical terminals apart.

   THE STRIP WRAPS, AND THE PANEL IS NOT CAPPED AT A MENU'S WIDTH. A width right for a menu row is
   wrong for a 208 px thumbnail, and an overflow of visible then paints the second one OUTSIDE the
   glass -- a bare white canvas on the desktop with no panel behind it (constraint 285). The cap is
   DERIVED from the thumbnail, and beyond ${THUMBS_PER_ROW} the strip wraps to a second row instead
   of leaving the panel. */
.aero-desktop .shell-popup[data-popup="thumbs"] {
  max-width: ${THUMBS_PER_ROW * (THUMB_W + 16) + 16}px;
}
.aero-desktop .task-thumbs { display: flex; flex-wrap: wrap; gap: 6px }
.aero-desktop .task-thumb {
  display: grid; gap: 4px;
  padding: 4px;
  border: 1px solid rgba(255,255,255,.28);
  border-radius: 3px;
  background: rgba(255,255,255,.06);
  cursor: pointer;
}
.aero-desktop .task-thumb:hover {
  background: rgba(140,215,255,.28);
  border-color: rgba(220,245,255,.8);
}
.aero-desktop .task-thumb canvas {
  display: block;
  width: ${THUMB_W}px; height: ${THUMB_H}px;
  background: #0d1c2c;
  border: 1px solid rgba(0,0,0,.45);
}
.aero-desktop .task-thumb .thumb-title {
  font: ${FONT_PX}px/1.2 ${UI_FONT};
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  max-width: ${THUMB_W}px;
}

/* THERE ARE NO DESKTOP-ICON RULES HERE. A desktop icon is drawn by a "files --desktop" process
   onto a kernel-owned canvas (D43), so the selection fill, the hover rim, the two-line clamp and
   the marquee are display-list ops in src/bin/files.mjs and not CSS. A canvas has no :hover; the
   hover is a buttonless WPTR_MOVE (constraint 223).
   WHAT CSS COULD DO AND A DISPLAY LIST CANNOT IS THE LABEL'S HALO -- a text-shadow over a
   wallpaper of unknown luminance (constraint 39's neighbourhood). DL_TEXT has no shadow flag, so
   a process cannot ask for one; MILESTONES.md section M25 carries it as owed. */
`;
}

/** The id the sheet is installed under, so a second `install` replaces rather than stacks. */
const STYLE_ID = "aero-skin";

/**
 * Put the skin on a document, and mark `desktop` as the one backdrop root.
 *
 * Returns the `<style>` element, so a check can read the sheet back from the DOM rather than
 * trusting that this ran.
 */
export function install(desktop, doc = desktop?.ownerDocument || document) {
  let style = doc.getElementById(STYLE_ID);
  if (!style) {
    style = doc.createElement("style");
    style.id = STYLE_ID;
    doc.head.append(style);
  }
  style.textContent = styleSheet();
  if (desktop) desktop.classList.add("aero-desktop");
  return style;
}
