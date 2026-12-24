// THE ONE RENDERER OF A DISPLAY LIST. A window's surface, as a canvas in the page, and the only
// place a display-list op becomes a drawing call.

import {
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT, DL_LINE, DL_TEXT, DL_TEXT_DATA, DL_CLIP, DL_BLIT,
  DLT_BOLD, DLT_MONO, DLT_RIGHT, DLT_CENTER, DLC_RESET,
  decodeDrawOps, cssColor, unpackColor, textOfOps, blitFdOf, decodeBitmap,
  /* THE TWO FAMILIES A DISPLAY LIST CAN ASK FOR, and the only typography in this file.
     IMPORTED AND NEVER RESTATED, because `src/kernel/advance.mjs` prices the published advance
     table against these exact strings — a second spelling here prices a font nothing draws, and
     every fitted column is then wrong with no error anywhere. */
  UI_FAMILY, MONO_FAMILY,
} from "../abi.mjs";

/** The pointer flags a `WEV_POINTER` carries, re-exported so the host and this file agree on one spelling. */
export { WPTR_DOWN, WPTR_UP, WPTR_MOVE } from "../abi.mjs";

/**
 * THE TWO NEGATIVE CONTROLS THIS FILE OWNS, one named subset each.
 *
 * `noFill`: the canvas is appended with no CSS box of its own, so it renders at its intrinsic size
 * — the backing store's — and stops being its client area.
 *
 * `noClip`: the `DL_CLIP` op is COUNTED and not applied, so a scrolled row paints over the header
 * a program drew.
 */
let surfaceControls = { noFill: false, noClip: false };

export function setSurfaceControls(opts = {}) {
  surfaceControls = { noFill: opts.noFill === true, noClip: opts.noClip === true };
  return { ...surfaceControls };
}

/** What is in force, read back out of the module that owns it rather than out of a page's own
 *  query parsing. A control a check believed was on and was not is a green run over an
 *  unmodified world. */
export function surfaceControlsInForce() {
  return { ...surfaceControls };
}

/** The overlap of two surface-px rectangles, EMPTY AS ZERO WIDTH OR HEIGHT rather than as `null`.
 *
 *  Zero and not null because the caller is tracking a clip, and a clip narrowed to nothing is a
 *  region that draws nothing — which is a different and more useful fact than "there is no clip".
 *  Returning `null` for it would make a run inside an empty clip look unclipped. */
/**
 * The CSS font shorthand a `DL_TEXT` op's flags and size ask for.
 *
 * THE ONE PLACE THIS STRING IS BUILT. `replay` sets it on the surface and `measureAdvances` in
 * `src/wm/measure.mjs` sets it on the canvas it prices the glyphs in, so the table and the drawing
 * cannot describe two different faces -- which is the whole failure this function exists to make
 * impossible. A second spelling would price a font nothing draws, and every fitted column would
 * then be wrong with no error anywhere (constraint 302).
 */
export function fontFor(flags, size) {
  const weight = flags & DLT_BOLD ? "bold " : "";
  const family = flags & DLT_MONO ? MONO_FAMILY : UI_FAMILY;
  return `${weight}${Math.max(1, size | 0)}px ${family}`;
}

export function intersectRect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
}

export class Surface {
  /** Whether a baseline snapshot of the 2D state is outstanding on the canvas's stack. One is,
   *  at all times once a batch has run — see `#resetClip`. */
  #clipScope = false;

  /** THE CLIP THE CANVAS IS ACTUALLY UNDER, surface px, or `null`. Distinct from `this.clip`,
   *  which is what the program ASKED for, first-of-batch, and is set even when `noClip` stops the
   *  pixels following. This one tracks the applied region so each run can carry it; a canvas clip
   *  only ever INTERSECTS, so a second clip narrows this rather than replacing it. */
  #applied = null;

  /** The scratch surface a blit's pixels are staged on, and its context. Lazy, so a page that
   *  never blits never allocates one, and GROWN AND NEVER SHRUNK, because a list of thumbnails
   *  blits the same size on every repaint. */
  #blitEl = null;

  #blitG = null;

  /** `spec.into` is the window's client area. The canvas is sized in DEVICE pixels — the size the
   *  process asked for — and scaled to fill the client area by CSS, so a process that asks for a
   *  surface smaller than its frame gets a scaled one rather than a corner of one. */
  constructor(spec) {
    this.w = Math.max(1, spec.w | 0);
    this.h = Math.max(1, spec.h | 0);
    this.ops = 0;
    this.batches = 0;
    /** Ops this renderer did not know. COUNTED AND NOT IGNORED: a page that silently dropped an
     *  op a newer process sent would make a version mismatch look like a drawing bug. */
    this.unknown = 0;
    /** How many text RUNS were drawn, which a check reads back. */
    this.text = 0;
    /**
     * THE TEXT OF THE LAST BATCH, as `{x, y, size, text, flags, clip}` per run, in draw order.
     *
     * `clip` IS THE RECTANGLE IN FORCE WHEN THAT RUN WAS DRAWN, or `null` for an unclipped one,
     * and it is part of the record because WITHOUT IT THIS LIST CANNOT ANSWER WHETHER A RUN WAS
     * DRAWN. A pushed run is not a visible run: `src/bin/strace.mjs` paints one row MORE than fits
     * inside a clip bounded to `maxRows * ROW_H`, deliberately, so a partial row is cut rather
     * than left as a gap. A layout pass reading x/y alone sees that row land on the band below it
     * and reports an overlap of pixels that were never on the canvas — measured, three runs on the
     * learn view, all three clipped away.
     *
     * IT IS THE APPLIED CLIP AND NOT THE REQUESTED ONE, which is the opposite of `this.clip`'s
     * rule and deliberate for the same reason: this field answers "could the reader see it", so
     * under the `noClip` control it stays `null` and the overlap a clip was hiding becomes real to
     * whoever is reading. That is what makes `noClip` a negative control for a clip-aware pass
     * rather than a world it silently agrees with. (361)
     */
    this.runs = [];
    /* HOW MANY CLIPS THE RENDERER WAS ASKED FOR, counted the way `text` is: a page cannot read a
       canvas's clip back, so this is the only evidence the op arrived. The two are separate
       because "never clipped" and "clipped and then reset" are different states and a reader
       telling them apart is the whole of M17's header clause. */
    this.clips = 0;
    this.clipResets = 0;
    /**
     * THE LAST BATCH'S CLIP RECTANGLE, surface px, or `null` for a batch that set none.
     *
     * THE FIRST OF THE BATCH, because that is the one that opens the viewport; a second clip
     * intersects it and `DLC_RESET` is how a program leaves one. Set whether or not the `noClip`
     * control let the pixels follow, because the question is what the program ASKED for and the
     * control's whole subject is the pixels not following.
     */
    this.clip = null;
    /**
     * THE RECTANGLES OF THE LAST BATCH: `{fill, x, y, w, h, rgba}` per `DL_FILL_RECT` and
     * `DL_STROKE_RECT`, in draw order, surface px.
     */
    this.rects = [];
    /**
     * THE SEGMENTS OF THE LAST BATCH: `{x0, y0, x1, y1, rgba, width}` per `DL_LINE`, in draw order,
     * surface px.
     *
     * IT EXISTS BECAUSE `DL_LINE` WAS THE ONE OP THE RENDERER DREW AND DID NOT RECORD. `rects`,
     * `runs`, `clips`, `blits` and `text` each carry what they drew; a line was counted only in
     * `ops`, which cannot tell a picture made of lines from the same number of `DL_CLEAR`s. That
     * made a line drawing unassertable from a page — and `CLAUDE.md` is explicit that an inert frame
     * and a working one are the same picture, so a count is not evidence. `src/bin/screensaver.mjs`
     * draws nothing BUT lines, which is how the gap was found.
     *
     * THE COORDINATES ARE THE OP'S and never the half-pixel offset the segment is rendered with,
     * which is `#rect`'s rule: a reader compares them against what the program asked for.
     */
    this.lines = [];
    /* A BLIT DRAWN, and one ASKED FOR WITH NO PIXELS BEHIND IT. Two counters and not one for
       the reason `clips` and `clipResets` are two: the states differ and a reader has to tell them
       apart. */
    this.blits = 0;
    this.blitsUnbacked = 0;
    const canvas = document.createElement("canvas");
    canvas.className = "surface";
    canvas.width = this.w;
    canvas.height = this.h;
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", spec.label || "Window surface");
    /* THE CANVAS FILLS ITS CLIENT AREA, AND THIS IS NOT A SKIN CHOICE. The kernel accounts the
     * area it granted (`docs/DECISIONS.md` D31) and the governor accounts the ring around it
     * (constraint 49), so a canvas whose CSS box is not its client area makes both accounts
     * describe a rectangle nobody renders.
     * BOTH AXES, AND THE HORIZONTAL ONE IS A DIFFERENT MECHANISM. `.window-body` is a flex row, so
     * a canvas in it is a flex item whose `min-width: auto` resolves to its INTRINSIC width — the
     * backing store's. Without `minWidth: 0` the item refuses to shrink below it and the client
     * area clips the right-hand side instead of scaling it, which a `width: 100%` alone cannot
     * fix. `flex` and `minHeight` are the vertical half of the same statement. */
    if (!surfaceControls.noFill) {
      Object.assign(canvas.style, {
        display: "block", flex: "1 1 auto", minWidth: "0", minHeight: "0",
        width: "100%", height: "100%",
      });
    }
    spec.into.append(canvas);
    this.el = canvas;
    /**
     * A 1:1 SURFACE IS PINNED TO ITS BACKING STORE; A SCALING ONE KEEPS THE FILL ABOVE. The
     * question is settled by MEASURING the grant against the box, after the append, and never by
     * asking the caller — the host passes a width and a height and has no field for intent.
     *
     * WHY IT CANNOT STAY `100%` FOR EVERYONE. The fill is a live binding to the container, so
     * during a resize drag the CSS box follows `.window-body` the instant the drag handler writes
     * the frame's size, while the store only changes when the kernel grants a new surface and the
     * process repaints — one frame later. For a 1:1 surface the browser spends that frame
     * RESAMPLING: measured on the control panel at dpr 2, 40 of 136 animation frames of one drag
     * were scaled, worst 2.10%, in alternating single frames, which is a 2% pulse at ~30 Hz
     * through every glyph on the window. Pinning the box to the store spends the same frame
     * showing a strip of `.window-body` at the right and bottom edges instead, which is what a
     * native resize looks like and moves nothing a reader is reading. (453)
     *
     * WHY IT CANNOT BE PINNED FOR EVERYONE. `src/bin/doom.mjs` asks for 320x200 inside a 960x600
     * window and `src/bin/img.mjs` for a fixed first surface: the stretch IS their picture,
     * and pinning would draw them small in a corner.
     *
     * THE ACCOUNTING CLAIM ABOVE IS STRENGTHENED AND NOT WEAKENED. A 1:1 surface's pinned box
     * equals its container's at the grant, so the settled rendering is byte-identical to the
     * fill's; what changes is the TRANSIENT, where the accounted area and the rendered rectangle
     * used to disagree and now do not.
     *
     * A ZERO-SIZED BOX FALLS THROUGH TO THE FILL. A canvas in a hidden or not-yet-laid-out
     * container measures 0, and `0 * dpr` equals a grant of 0 only for a surface nobody can see —
     * so the comparison is guarded rather than allowed to classify a minimized window as 1:1.
     */
    const view = canvas.ownerDocument.defaultView || globalThis;
    const dpr = view.devicePixelRatio || 1;
    const box = canvas.getBoundingClientRect();
    /* ONE DEVICE PIXEL OF TOLERANCE PER AXIS, because a client box is fractional
       (<https://drafts.csswg.org/cssom-view/#dom-element-getboundingclientrect>) and a program
       asks in whole device pixels, so an exact test would classify a correct 1:1 surface on a
       fractional box as a scaling one. */
    this.pinned = !surfaceControls.noFill && box.width > 0 && box.height > 0
      && Math.abs(this.w - box.width * dpr) <= 1
      && Math.abs(this.h - box.height * dpr) <= 1;
    if (this.pinned) {
      Object.assign(canvas.style, {
        flex: "0 0 auto",
        width: `${this.w / dpr}px`,
        height: `${this.h / dpr}px`,
      });
    }
    // `alpha: false` is NOT used: a surface a process has not cleared should show as transparent
    this.g = canvas.getContext("2d");
  }

  /**
   * Replay one batch. `bytes` is the kernel's copy of the caller's region, so the length is
   * already a whole number of ops — `decodeDrawOps` refuses anything else rather than dropping a
   * tail, which is the same rule the window event record uses.
   *
   * `blits` is the batch's image payloads, `Map<fd, Uint8Array>`, resolved kernel-side because an
   * fd is meaningless here: this file holds no file table and must not acquire one. A `DL_BLIT`
   * whose fd is absent from the map is COUNTED and not drawn — see `blitsUnbacked`. Omitted means
   * an empty map, which is a batch with no images in it.
   */
  replay(bytes, blits = null) {
    /* THE WHOLE LENGTH, SO THE REFUSAL ABOVE IS REACHABLE. Rounding down to a whole number of ops
     * here would make `decodeDrawOps`'s "not a whole number of ops" throw unreachable from the
     * only caller that matters. A torn batch is a kernel defect and must fail loudly rather than
     * be replayed as partial garbage (harness honesty). */
    const ops = decodeDrawOps(bytes, bytes.length);
    this.batches += 1;
    this.runs = [];
    this.clip = null;
    this.rects = [];
    // Per batch, like `rects` and `runs`: these three answer "what is on the canvas now", and a
    // list that accumulated across batches would answer "what was ever on it".
    this.lines = [];
    /* THE CLIP IS DROPPED HERE, AT THE TOP OF EVERY BATCH, AND THIS CALL IS LOAD-BEARING. A clip
     * left set by batch N makes batch N+1 draw NOTHING — a window that goes blank on its next
     * repaint, with no error anywhere to say why. A canvas `clip()` only ever intersects, so
     * `restore()` is the only way back out of one and a batch boundary is the only place the
     * renderer knows a program is done with it. */
    this.#resetClip();
    /* INDEXED, because a text run is a header plus continuation records and the header has to
     * skip past its own data (`textOfOps` says how many). A `for..of` could not. */
    for (let i = 0; i < ops.length; i += 1) {
      const op = ops[i];
      this.ops += 1;
      switch (op.op) {
        case DL_CLEAR:
          /* CLEARED, THEN FILLED IF THE COLOUR IS NOT TRANSPARENT, so the op means "the surface IS
           * this colour" at every alpha. */
          this.g.clearRect(0, 0, this.w, this.h);
          if (unpackColor(op.a0).a > 0) {
            this.g.fillStyle = cssColor(op.a0);
            this.g.fillRect(0, 0, this.w, this.h);
          }
          break;
        case DL_FILL_RECT:
          this.g.fillStyle = cssColor(op.a4);
          this.g.fillRect(op.a0, op.a1, op.a2, op.a3);
          this.#rect(true, op);
          break;
        case DL_STROKE_RECT:
          this.g.strokeStyle = cssColor(op.a4);
          this.g.lineWidth = Math.max(1, op.a5);
          // HALF-PIXEL OFFSET, because a 1 px stroke on an integer coordinate straddles two rows
          // of pixels and renders as two grey lines.
          this.g.strokeRect(op.a0 + 0.5, op.a1 + 0.5, op.a2 - 1, op.a3 - 1);
          this.#rect(false, op);
          break;
        case DL_LINE:
          this.g.strokeStyle = cssColor(op.a4);
          this.g.lineWidth = Math.max(1, op.a5);
          this.g.beginPath();
          this.g.moveTo(op.a0 + 0.5, op.a1 + 0.5);
          this.g.lineTo(op.a2 + 0.5, op.a3 + 0.5);
          this.g.stroke();
          this.#line(op);
          break;
        case DL_TEXT: {
          /* THE ONE PLACE A STRING BECOMES PIXELS. `textOfOps` is the declared inverse of the
           * program's `encodeTextRun`, and it returns null for a run whose data records are
           * missing — in which case NOTHING is drawn and the batch is counted as unknown, because
           * half a filename reads as a filename. The kernel refuses such a batch before it gets
           * here (constraint 293); this is the second line of that same argument. */
          const got = textOfOps(ops, i);
          if (!got) {
            this.unknown += 1;
            break;
          }
          const size = Math.max(1, op.a2 | 0);
          this.g.font = fontFor(op.flags, size);
          this.g.fillStyle = cssColor(op.a4);
          // TOP-LEFT AND NOT A BASELINE. A list row's y is the top of the row — that is what a
          // program computing `row * ROW_H` has — and asking it to know a font's ascent would put
          // the one piece of typography a process cannot measure into every caller.
          this.g.textBaseline = "top";
          this.g.textAlign = op.flags & DLT_RIGHT ? "right"
            : op.flags & DLT_CENTER ? "center" : "left";
          this.g.fillText(got.text, op.a0, op.a1);
          this.text += 1;
          this.runs.push({
            x: op.a0 | 0, y: op.a1 | 0, size, text: got.text, flags: op.flags | 0,
            clip: this.#applied ? { ...this.#applied } : null,
          });
          // SKIP THE DATA RECORDS. They are part of this op, not ops of their own, so the loop
          // must not fall through to the `default` below and count each as unknown.
          i += got.records - 1;
          break;
        }
        case DL_CLIP:
          if (op.flags & DLC_RESET) {
            this.clipResets += 1;
            // a0..a3 ARE IGNORED. A reset is not "clip to the whole surface" — the surface is the
            // clip's default and a program that does not know its own extent could not name it.
            this.#resetClip();
            break;
          }
          /* COUNTED BEFORE THE CONTROL IS CONSULTED: the op reached the renderer either way, and
             the `noClip` world is about what the pixels then do. */
          this.clips += 1;
          // THE FIRST CLIP OF THE BATCH ONLY. See `this.clip`.
          if (!this.clip) {
            this.clip = { x: op.a0 | 0, y: op.a1 | 0, w: op.a2 | 0, h: op.a3 | 0 };
          }
          if (!surfaceControls.noClip) {
            /* `beginPath` IS NOT OPTIONAL. `DL_LINE` leaves its segment in the current path, and a
               clip built on top of it would be the region of that path plus this rectangle. */
            this.g.beginPath();
            this.g.rect(op.a0, op.a1, op.a2, op.a3);
            this.g.clip();
            /* INTERSECTED AND NEVER REPLACED, because that is what the canvas just did. A second
             * clip recorded as a replacement would widen the region a run is credited with and
             * hand a layout pass back the false positives this field exists to remove. */
            const want = { x: op.a0 | 0, y: op.a1 | 0, w: op.a2 | 0, h: op.a3 | 0 };
            this.#applied = this.#applied ? intersectRect(this.#applied, want) : want;
          }
          break;
        case DL_BLIT: {
          /* THE ONE PLACE A BITMAP BECOMES PIXELS. The op names a data-object fd and the kernel
           * resolved it into `blits`; this file decodes the header with the SAME `decodeBitmap` the
           * kernel validated with, so the two are not forming separate opinions about the layout
           * (constraint 293's rule, as it already applies to a text run). */
          const payload = blits ? blits.get(blitFdOf(op)) : null;
          const bmp = payload ? decodeBitmap(payload) : null;
          if (!bmp) {
            this.blitsUnbacked += 1;
            break;
          }
          this.g.drawImage(this.#stage(bmp), 0, 0, bmp.w, bmp.h, op.a0, op.a1, bmp.w, bmp.h);
          this.blits += 1;
          break;
        }
        case DL_TEXT_DATA:
          /* REACHED ONLY WHEN A DATA RECORD HAD NO HEADER, because a well-formed run is skipped
           * past above. That is a malformed batch, and it is counted rather than drawn. */
          this.unknown += 1;
          break;
        default:
          this.unknown += 1;
          break;
      }
    }
    return ops.length;
  }

  /**
   * BACK TO THE SURFACE'S FULL EXTENT, and a fresh baseline for the next clip to be popped to.
   * Exactly one snapshot is outstanding on the canvas's state stack once a batch has run, so a
   * `restore` here can never pop past the state the constructor left.
   *
   * `restore` also discards the fill, stroke, font and alignment an op set, which is safe only
   * because every drawing op in `replay` sets its own before drawing. An op that came to rely on
   * inherited state would start losing it at a reset.
   */
  #resetClip() {
    if (this.#clipScope) this.g.restore();
    this.g.save();
    this.#clipScope = true;
    /* AND THE RECORD OF IT, so `runs` cannot keep attributing a clip to runs the canvas is no
     * longer under. This is the one place the applied region is dropped, because it is the one
     * place the canvas state is. */
    this.#applied = null;
  }

  /**
   * A decoded bitmap, as something `drawImage` will take, with its pixels at 0,0.
   *
   * `putImageData` STRAIGHT ONTO THE SURFACE WOULD BE WRONG, AND SILENTLY SO — which is the whole
   * reason this staging step exists. It is defined to ignore the clipping region, the transform,
   * the global alpha and the composite operation
   * (<https://html.spec.whatwg.org/multipage/canvas.html#dom-context-2d-putimagedata>), so a
   * thumbnail in a scrolled list would paint straight over the header `DL_CLIP` exists to protect,
   * with no error anywhere. `drawImage` honours all four.
   *
   * SYNCHRONOUS, and that is not an accident either. `createImageBitmap` is async, and a renderer
   * that awaited one could not finish the batch it is in the middle of — constraint 219's shape,
   * and `bench/m23-blit/` is the measurement that the decode belongs in a process's own awaited
   * turn rather than anywhere on this path.
   */
  #stage(bmp) {
    if (!this.#blitEl || this.#blitEl.width < bmp.w || this.#blitEl.height < bmp.h) {
      this.#blitEl = new OffscreenCanvas(
        Math.max(bmp.w, this.#blitEl ? this.#blitEl.width : 0),
        Math.max(bmp.h, this.#blitEl ? this.#blitEl.height : 0),
      );
      this.#blitG = this.#blitEl.getContext("2d");
    }
    const img = this.#blitG.createImageData(bmp.w, bmp.h);
    img.data.set(bmp.pixels);
    this.#blitG.putImageData(img, 0, 0);
    /* THE SOURCE RECTANGLE IS THE CALLER'S TO NAME, and `replay` names it: the scratch may be
       LARGER than this bitmap, and a `drawImage` with no source rect would draw the whole scratch
       — including whatever a previous, bigger blit left in it. */
    return this.#blitEl;
  }

  /** One pixel, as `rgba(r,g,b,a)` with a 0–255 alpha — WHAT A READER WOULD SEE, read back out of
   *  the canvas the browser actually painted. A check asserts on this and not on the ops it sent,
   *  because an inert canvas and a working one are the same picture (constraint 40).
   *
   *  `src/abi.mjs`'s `pixelColor` renders the colour a process ASKED FOR into this same shape, so
   *  the two are comparable without either side writing the format out. */
  pixel(x, y) {
    const d = this.g.getImageData(x, y, 1, 1).data;
    return `rgba(${d[0]},${d[1]},${d[2]},${d[3]})`;
  }

  /** Where a browser pointer event landed, in SURFACE pixels. The canvas is scaled by CSS, so the
   *  ratio is the scale — a process knows only its own surface and must not be handed page
   *  coordinates. */
  pointAt(event) {
    const r = this.el.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) return null;
    return {
      x: Math.round((event.clientX - r.left) * (this.w / r.width)),
      y: Math.round((event.clientY - r.top) * (this.h / r.height)),
    };
  }

  /** THE INVERSE of `pointAt`: where a surface pixel is on the page, in client coordinates. */
  clientAt(x, y) {
    const r = this.el.getBoundingClientRect();
    if (!(r.width > 0) || !(r.height > 0)) return null;
    return {
      x: Math.round(r.left + (x + 0.5) * (r.width / this.w)),
      y: Math.round(r.top + (y + 0.5) * (r.height / this.h)),
    };
  }

  /**
   * THE CANVAS'S CSS BOX, AND THE CLIENT AREA IT IS MEANT TO FILL. Both in CSS px, both measured.
   *
   * `clientWidth`/`clientHeight` and not the parent's own rect: the rect is the BORDER box and
   * `.aero-desktop .window-body` carries a `border-top: 1px solid` (`src/wm/aero.mjs`), so the
   * rect is a pixel taller than the box the canvas fills.
   *
   * THE TOLERANCE IS THE CHECK'S AND NOT THIS METHOD'S. A `DOMRect`'s fields are doubles
   * (<https://drafts.fxtf.org/geometry/#dom-domrect>) and `clientWidth` is rounded to an integer
   * (<https://drafts.csswg.org/cssom-view/#dom-element-clientwidth>), so the two differ by up to a
   * pixel on any fractional layout. An exact-equality assertion over them fails where nothing is
   * wrong, and would fail in Firefox at dpr 1 (constraint 264).
   */
  extent() {
    const r = this.el.getBoundingClientRect();
    const into = this.el.parentElement;
    return {
      cssW: r.width,
      cssH: r.height,
      clientW: into ? into.clientWidth : 0,
      clientH: into ? into.clientHeight : 0,
    };
  }

  destroy() {
    this.el.remove();
  }

  /** RECORDED AFTER IT IS DRAWN, which is `runs`' rule: `rects` holds what is on the canvas. The
   *  COORDINATES ARE THE OP'S and never the half-pixel offset a stroke is rendered with — a reader
   *  compares them against the rectangle the program asked for. */
  #rect(fill, op) {
    this.rects.push({
      fill, x: op.a0 | 0, y: op.a1 | 0, w: op.a2 | 0, h: op.a3 | 0, rgba: op.a4 >>> 0,
    });
  }

  /** `#rect`'s partner for `DL_LINE`. The width is `Math.max(1, …)` as the stroke is, so a reader
   *  comparing it against the canvas sees the width that was USED and not the one asked for — a
   *  program asking for 0 gets a hairline, and recording the 0 would describe a line nobody drew. */
  #line(op) {
    this.lines.push({
      x0: op.a0 | 0, y0: op.a1 | 0, x1: op.a2 | 0, y1: op.a3 | 0,
      rgba: op.a4 >>> 0, width: Math.max(1, op.a5 | 0),
    });
  }

  report() {
    return {
      w: this.w, h: this.h, ops: this.ops, batches: this.batches, unknown: this.unknown,
      text: this.text, runs: this.runs.map((r) => ({ ...r })), clips: this.clips,
      clipResets: this.clipResets, clip: this.clip ? { ...this.clip } : null,
      rects: this.rects.map((r) => ({ ...r })),
      lines: this.lines.map((l) => ({ ...l })),
      blits: this.blits, blitsUnbacked: this.blitsUnbacked,
      extent: this.extent(),
    };
  }
}
