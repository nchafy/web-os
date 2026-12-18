/**
 * Filling a path with no path op: a scanline rasterizer, pure, for glyph outlines.
 *
 * This module is pure. It performs no I/O, closes over no capability and imports nothing at all,
 * which is what lets `src/kernel/exec.mjs`'s `PROGRAM_IMPORTS` name it and what lets
 * `bench/pdf/raster.mjs` score every clause in it under plain node.
 *
 * ── Why a process rasterizes at all ───────────────────────────────────────────────────────────
 *
 * The display list has no path op and never will — `DL_*` in `src/abi.mjs` is rectangles, lines,
 * text runs and one blit. A PDF's letterforms live in embedded font programs as cubic and
 * quadratic outlines, so there is exactly one route from an outline to a reader's screen here: the
 * process fills the path into its own pixels and sends them through `DL_BLIT`, which is what
 * `src/bin/doom.mjs` already does for a 1993 software renderer. This is that route for type.
 *
 * ── The algorithm, and why this one ──────────────────────────────────────────────────────────
 *
 * Signed-area accumulation, which is the method `font-rs` and `stb_truetype` both use: each edge
 * deposits the AREA it covers into an accumulation buffer, one cell per pixel, and a prefix sum
 * along each row turns those deltas into coverage. It is chosen over the obvious alternative —
 * sampling each pixel against the crossing list — for two reasons a reader of the code should
 * have: it is one pass over the edges rather than one pass per sub-scanline, and its coverage is
 * an exact area rather than a count of samples, so a stem at 10 px has no stair-stepping to
 * dither away. The cost is that it computes a signed area, so it realises the NONZERO winding
 * rule and not even-odd; every glyph format this tree reads specifies nonzero, so that is the
 * rule wanted rather than a limitation accepted.
 *
 * Coverage is `min(1, abs(sum))`. The `abs` is what makes two contours wound the same way add
 * rather than cancel, and the clamp is what stops an overlapping contour drawing darker than
 * solid — a counter wound the opposite way still cancels to zero, which is how the hole in an `o`
 * appears.
 */

/** The accumulation buffer needs one cell past the right edge, because an edge landing exactly on
 *  the last pixel deposits the remainder of its area into the cell after it. Without the margin
 *  that write is dropped and a glyph's right-most column loses its coverage. */
const EDGE_MARGIN = 1;

/**
 * The flattening tolerance, as the squared deviation in pixels a chord may have from its curve.
 *
 * The test below is `sum * sum <= tol * chord_squared`, and `sum / chord` is the control points'
 * distance from the chord, so `tol` is a squared distance: 0.02 is 0.14 px of deviation.
 *
 * Measured on a circle of radius 6, whose area is 113.097, against the tolerance:
 *
 *   0.2    16 edges   110.239   2.5 per cent light
 *   0.05   32 edges   112.402   0.6 per cent
 *   0.02   32 edges   112.402   0.6 per cent
 *   0.002  64 edges   112.947   0.1 per cent
 *
 * It converges, which is what says the FILL is exact and the residual is the polygon: a square, an
 * offset square, a 45-degree triangle and a shallow 30-by-3 triangle all measure their areas to
 * the last decimal. 0.02 is the knee — tighter doubles the edge count for a tenth of a per cent,
 * and a glyph is filled once per size and cached.
 */
export const FLATNESS = 0.02;

/**
 * A path, as the flattened line segments a fill needs.
 *
 * Curves are flattened here and not in the rasterizer, because flatness is a property of the
 * transform: the same outline needs more segments at 48 px than at 8. `scale` is the number of
 * pixels one font unit becomes, and every `tolerance` below is in pixels.
 */
export class Path {
  constructor() {
    /** Flat runs of [x0, y0, x1, y1] per segment, in device pixels. */
    this.edges = [];
    this.x = 0;
    this.y = 0;
    this.startX = 0;
    this.startY = 0;
    this.minX = Infinity;
    this.minY = Infinity;
    this.maxX = -Infinity;
    this.maxY = -Infinity;
  }

  #note(x, y) {
    if (x < this.minX) this.minX = x;
    if (y < this.minY) this.minY = y;
    if (x > this.maxX) this.maxX = x;
    if (y > this.maxY) this.maxY = y;
  }

  moveTo(x, y) {
    // An open contour is closed before the next one starts, which is what every glyph format
    // means by a new `moveTo`. A fill over an unclosed contour leaks along the scanline.
    this.close();
    this.x = x;
    this.y = y;
    this.startX = x;
    this.startY = y;
    this.#note(x, y);
  }

  lineTo(x, y) {
    if (x !== this.x || y !== this.y) {
      this.edges.push(this.x, this.y, x, y);
      this.x = x;
      this.y = y;
      this.#note(x, y);
    }
  }

  /** A cubic, flattened by recursive subdivision against a flatness tolerance in pixels. */
  curveTo(x1, y1, x2, y2, x3, y3, tolerance = FLATNESS) {
    this.#cubic(this.x, this.y, x1, y1, x2, y2, x3, y3, tolerance, 0);
    this.x = x3;
    this.y = y3;
    this.#note(x3, y3);
  }

  #cubic(x0, y0, x1, y1, x2, y2, x3, y3, tol, depth) {
    /* The flatness test is the control points' distance from the chord, which is the standard
     * one: a curve whose handles lie on its own chord is already a line. `depth` bounds it at 16
     * because a degenerate curve — all four points equal, which real fonts contain — has a
     * distance of zero against a chord of zero and would otherwise recurse forever. */
    if (depth >= 16) {
      this.edges.push(x0, y0, x3, y3);
      return;
    }
    const dx = x3 - x0;
    const dy = y3 - y0;
    const d1 = Math.abs((x1 - x3) * dy - (y1 - y3) * dx);
    const d2 = Math.abs((x2 - x3) * dy - (y2 - y3) * dx);
    const sum = d1 + d2;
    if (sum * sum <= tol * (dx * dx + dy * dy)) {
      this.edges.push(x0, y0, x3, y3);
      return;
    }
    const x01 = (x0 + x1) / 2;
    const y01 = (y0 + y1) / 2;
    const x12 = (x1 + x2) / 2;
    const y12 = (y1 + y2) / 2;
    const x23 = (x2 + x3) / 2;
    const y23 = (y2 + y3) / 2;
    const x012 = (x01 + x12) / 2;
    const y012 = (y01 + y12) / 2;
    const x123 = (x12 + x23) / 2;
    const y123 = (y12 + y23) / 2;
    const mx = (x012 + x123) / 2;
    const my = (y012 + y123) / 2;
    this.#cubic(x0, y0, x01, y01, x012, y012, mx, my, tol, depth + 1);
    this.#cubic(mx, my, x123, y123, x23, y23, x3, y3, tol, depth + 1);
  }

  /** A quadratic, which is TrueType's only curve. Raised to a cubic rather than given its own
   *  subdivision, so there is one flattener and not two that can disagree about tolerance. */
  quadTo(cx, cy, x, y, tolerance = FLATNESS) {
    const x1 = this.x + (2 / 3) * (cx - this.x);
    const y1 = this.y + (2 / 3) * (cy - this.y);
    const x2 = x + (2 / 3) * (cx - x);
    const y2 = y + (2 / 3) * (cy - y);
    this.curveTo(x1, y1, x2, y2, x, y, tolerance);
  }

  close() {
    if (this.edges.length && (this.x !== this.startX || this.y !== this.startY)) {
      this.edges.push(this.x, this.y, this.startX, this.startY);
      this.x = this.startX;
      this.y = this.startY;
    }
  }

  get empty() {
    return this.edges.length === 0;
  }
}

/**
 * Coverage for `path` over a `w` by `h` grid, as a `Float32Array` of `w * h` values in 0..1.
 *
 * The path's coordinates are already in that grid's pixels; a caller offsets by translating the
 * outline, not by passing an origin, because a glyph's own bounding box is where its bitmap starts
 * and the fractional part of that origin is what makes two instances of the same letter at
 * different sub-pixel positions look alike.
 */
export function coverage(path, w, h) {
  const stride = w + EDGE_MARGIN;
  const acc = new Float32Array(stride * h);
  const e = path.edges;
  for (let i = 0; i < e.length; i += 4) {
    let x0 = e[i];
    let y0 = e[i + 1];
    let x1 = e[i + 2];
    let y1 = e[i + 3];
    if (y0 === y1) continue;
    // A horizontal edge contributes no area. Every other edge is walked downward, with its
    // direction kept as the sign of the area it deposits.
    let dir = 1;
    if (y0 > y1) {
      dir = -1;
      const tx = x0;
      const ty = y0;
      x0 = x1;
      y0 = y1;
      x1 = tx;
      y1 = ty;
    }
    const dxdy = (x1 - x0) / (y1 - y0);
    let x = x0;
    let yStart = Math.max(0, Math.floor(y0));
    const yEnd = Math.min(h, Math.ceil(y1));
    if (yStart > y0) x += dxdy * (yStart - y0);
    for (let y = yStart; y < yEnd; y += 1) {
      const row = y * stride;
      const yTop = Math.max(y, y0);
      const yBot = Math.min(y + 1, y1);
      const dy = yBot - yTop;
      if (dy <= 0) { x += dxdy; continue; }
      const xNext = x + dxdy * dy;
      const d = dy * dir;
      let xa = x;
      let xb = xNext;
      if (xa > xb) { const t = xa; xa = xb; xb = t; }
      // Clamp into the grid. An edge left of column 0 still covers every pixel to its right, so
      // its area belongs in column 0 rather than being discarded.
      if (xb <= 0) {
        acc[row] += d;
      } else if (xa >= w) {
        // Entirely right of the grid: nothing on this row is covered by it.
      } else {
        if (xa < 0) xa = 0;
        if (xb > w) xb = w;
        const xaFloor = Math.floor(xa);
        const xbCeil = Math.ceil(xb);
        const xai = xaFloor | 0;
        const xbi = xbCeil | 0;
        if (xbi <= xai + 1) {
          // The edge crosses one pixel column on this row: split `d` between that column and the
          // next by where the edge's midpoint sits inside it.
          const mid = 0.5 * (xa + xb) - xaFloor;
          acc[row + xai] += d * (1 - mid);
          acc[row + xai + 1] += d * mid;
        } else {
          /* The edge spans several columns, and each takes the area of the trapezium over it.
           *
           * Transcribed from `font-rs`' `draw_line`, whose terms these are: `s` is the reciprocal
           * of the horizontal span, `x0f` the entry point's fraction within its own column, `a0`
           * the triangle in the first column and `am` the triangle in the last, with the middle
           * columns taking `s` each and the two next to the ends taking what is left.
           *
           * The arithmetic is transcribed and not re-derived because a re-derivation was tried
           * first and was wrong: it read `a1` off `1 - x0f` where the term is `x0f`, which
           * over-filled a shallow edge by 13 per cent — a 30 by 3 triangle whose area is 45
           * measured 51, and a circle of radius 6 came out 1.1 per cent heavy. Squares and
           * 45-degree edges were exact in both versions, so only a shape with a shallow slope
           * shows it.
           */
          const s = 1 / (xb - xa);
          const x0f = xa - xaFloor;
          const oneMinus = 1 - x0f;
          const a0 = 0.5 * s * oneMinus * oneMinus;
          const x1f = xb - xbCeil + 1;
          const am = 0.5 * s * x1f * x1f;
          acc[row + xai] += d * a0;
          if (xbi === xai + 2) {
            acc[row + xai + 1] += d * (1 - a0 - am);
          } else {
            const a1 = s * (1.5 - x0f);
            acc[row + xai + 1] += d * (a1 - a0);
            for (let xi = xai + 2; xi < xbi - 1; xi += 1) acc[row + xi] += d * s;
            const a2 = a1 + (xbi - xai - 3) * s;
            acc[row + xbi - 1] += d * (1 - a2 - am);
          }
          acc[row + xbi] += d * am;
        }
      }
      x = xNext;
    }
  }
  // The prefix sum, per row, turning area deltas into coverage. `abs` is the nonzero rule and the
  // clamp is what stops overlapping contours drawing darker than solid.
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * stride;
    const dst = y * w;
    let sum = 0;
    for (let x = 0; x < w; x += 1) {
      sum += acc[row + x];
      const v = sum < 0 ? -sum : sum;
      out[dst + x] = v > 1 ? 1 : v;
    }
  }
  return out;
}

/**
 * Composite `cov` over an RGBA buffer at `ox`, `oy`, in `rgba`.
 *
 * Source-over with the coverage as alpha, which is what a glyph is: ink laid over whatever the
 * page already had. The target is `Uint8ClampedArray` so a rounding error cannot wrap a channel.
 */
export function compose(target, tw, th, cov, cw, ch, ox, oy, rgba) {
  const r = (rgba >>> 24) & 0xff;
  const g = (rgba >>> 16) & 0xff;
  const b = (rgba >>> 8) & 0xff;
  const a = ((rgba & 0xff) / 255);
  if (a <= 0) return 0;
  let drawn = 0;
  for (let y = 0; y < ch; y += 1) {
    const ty = oy + y;
    if (ty < 0 || ty >= th) continue;
    for (let x = 0; x < cw; x += 1) {
      const tx = ox + x;
      if (tx < 0 || tx >= tw) continue;
      const c = cov[y * cw + x] * a;
      if (c <= 0.0019) continue;
      const o = (ty * tw + tx) * 4;
      target[o] = target[o] + (r - target[o]) * c;
      target[o + 1] = target[o + 1] + (g - target[o + 1]) * c;
      target[o + 2] = target[o + 2] + (b - target[o + 2]) * c;
      target[o + 3] = 255;
      drawn += 1;
    }
  }
  return drawn;
}

/** Fill an axis-aligned rectangle, clipped to the target. Rectangles are most of a page's ink and
 *  rasterizing one as a path would cost four edges and a prefix sum for a shape whose coverage is
 *  known exactly. */
export function fillRect(target, tw, th, x, y, w, h, rgba) {
  const r = (rgba >>> 24) & 0xff;
  const g = (rgba >>> 16) & 0xff;
  const b = (rgba >>> 8) & 0xff;
  const a = (rgba & 0xff) / 255;
  if (a <= 0) return 0;
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(tw, Math.round(x + w));
  const y1 = Math.min(th, Math.round(y + h));
  let drawn = 0;
  for (let py = y0; py < y1; py += 1) {
    for (let px = x0; px < x1; px += 1) {
      const o = (py * tw + px) * 4;
      target[o] = target[o] + (r - target[o]) * a;
      target[o + 1] = target[o + 1] + (g - target[o + 1]) * a;
      target[o + 2] = target[o + 2] + (b - target[o + 2]) * a;
      target[o + 3] = 255;
      drawn += 1;
    }
  }
  return drawn;
}
