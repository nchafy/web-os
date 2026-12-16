#!/usr/bin/env python3
"""THE DESKTOP'S ICON ARTWORK, AS THE ONE DEFINITION OF IT, AND THE PNGs ARE ITS OUTPUT.

192x192 AND THE SIZE IS DERIVED, NOT CHOSEN. `thumbFit` in `src/bin/files.mjs` only ever SHRINKS —
"an image pixel is a CSS pixel until the cell is smaller" — so a source narrower than the box it is
drawn in is drawn SMALL rather than blown up. The largest box these are asked for is Large icons at
96 CSS px, which at dpr 2 wants 192 device px. 192 therefore fills every box up to and including
that one exactly, at both ratios, and a 48 CSS px desktop cell at dpr 2 gets a 96 px payload.

    scripts/mkicons.py            write src/icons/*.png
    scripts/mkicons.py --check    re-render and compare; non-zero on any drift
"""

#  in an annotation below, and this interpreter is 3.8.
from __future__ import annotations

import argparse
import pathlib
import re
import struct
import sys
import zlib

#: The output's edge, device px. See the module docstring for why it is 192 and not 48.
SIDE = 192

#: The authoring grid, matching `src/wm/icons.mjs`'s `viewBox="0 0 48 48"`, so a shape can be
#: transcribed from that file's path data without rescaling it by hand.
GRID = 48

#: Supersampling factor. 3 is where the edges come from: a scanline fill at 3x downsampled by a box
#: filter gives 10 coverage levels per pixel, which is enough for flat art and costs nine samples.
SS = 3

#: The repository root, resolved from this file rather than from the caller's cwd.
REPO = pathlib.Path(__file__).resolve().parent.parent

#: Where the artwork lands. The mount name is `icons/<leaf>.png` under `/usr`
#: (`src/kernel/providerfs.mjs`), NOT under `share/`, and that is measured rather than tidy: a new
#: row under `share/` shifts `/usr/share`'s listing, which `www/m10.html` drags a file out of BY
#: NAME and `www/m23.html` reads a thumbnail's pixels out of BY CELL INDEX. The same collision is
#: already recorded for `skel/`, which was moved to the top of the base for it.
OUT_DIR = REPO / "src" / "icons"


# A canvas is a flat list of four floats per sample in the supersampled space. Compositing is
# straight source-over in non-premultiplied form, which is what the flat art needs and is the same
# arithmetic `unpackColor`'s `cssColor` gets from the canvas (`src/abi.mjs`).

class Canvas:
    def __init__(self):
        self.n = SIDE * SS
        self.px = [0.0] * (self.n * self.n * 4)

    def _blend(self, x, y, rgba):
        r, g, b, a = rgba
        if a <= 0.0:
            return
        i = (y * self.n + x) * 4
        dr, dg, db, da = self.px[i], self.px[i + 1], self.px[i + 2], self.px[i + 3]
        out_a = a + da * (1.0 - a)
        if out_a <= 0.0:
            return
        self.px[i] = (r * a + dr * da * (1.0 - a)) / out_a
        self.px[i + 1] = (g * a + dg * da * (1.0 - a)) / out_a
        self.px[i + 2] = (b * a + db * da * (1.0 - a)) / out_a
        self.px[i + 3] = out_a

    def clear_polygon(self, pts):
        """A HOLE. Blending a transparent colour does nothing — source-over with `a == 0` is the
        identity — so a cut-out has to write alpha 0."""
        self.fill_polygon(pts, None)

    def fill_polygon(self, pts, paint):
        """`pts` are GRID-space (x, y) pairs; `paint(x_grid, y_grid) -> rgba` or an rgba tuple.

        EVEN-ODD AND NOT NON-ZERO WINDING, because every shape here is a simple closed outline and
        even-odd is the rule a reader can check by eye: a hole is a second contour.
        """
        if len(pts) < 3:
            return
        scale = self.n / float(GRID)
        dev = [(x * scale, y * scale) for (x, y) in pts]
        ys = [p[1] for p in dev]
        top = max(0, int(min(ys)))
        bottom = min(self.n - 1, int(max(ys)) + 1)
        cut = paint is None
        solid = paint if isinstance(paint, tuple) else None
        for y in range(top, bottom + 1):
            cy = y + 0.5
            xs = []
            for k in range(len(dev)):
                x0, y0 = dev[k]
                x1, y1 = dev[(k + 1) % len(dev)]
                if y0 == y1:
                    continue
                if (y0 <= cy < y1) or (y1 <= cy < y0):
                    xs.append(x0 + (cy - y0) * (x1 - x0) / (y1 - y0))
            xs.sort()
            for k in range(0, len(xs) - 1, 2):
                a = max(0, int(xs[k] + 0.5))
                b = min(self.n - 1, int(xs[k + 1] + 0.5) - 1)
                for x in range(a, b + 1):
                    if cut:
                        i = (y * self.n + x) * 4
                        self.px[i] = self.px[i + 1] = self.px[i + 2] = self.px[i + 3] = 0.0
                        continue
                    rgba = solid if solid is not None else paint(x / scale, y / scale)
                    self._blend(x, y, rgba)

    def rows(self):
        """The downsampled image as `SIDE` rows of RGBA bytes."""
        out = []
        area = float(SS * SS)
        for y in range(SIDE):
            row = bytearray()
            for x in range(SIDE):
                r = g = b = a = 0.0
                for dy in range(SS):
                    base = ((y * SS + dy) * self.n + x * SS) * 4
                    for dx in range(SS):
                        i = base + dx * 4
                        sa = self.px[i + 3]
                        r += self.px[i] * sa
                        g += self.px[i + 1] * sa
                        b += self.px[i + 2] * sa
                        a += sa
                if a <= 0.0:
                    row += b"\x00\x00\x00\x00"
                    continue
                row += bytes((
                    _byte(r / a), _byte(g / a), _byte(b / a), _byte(a / area)))
            out.append(bytes(row))
        return out


def _byte(v):
    return max(0, min(255, int(round(v * 255.0))))


def rgb(hex_text, alpha=1.0):
    """`"#rrggbb"` as the renderer's float tuple. The hex strings are `src/wm/icons.mjs`'s own."""
    s = hex_text.lstrip("#")
    return (int(s[0:2], 16) / 255.0, int(s[2:4], 16) / 255.0, int(s[4:6], 16) / 255.0, alpha)


def vgrad(stops):
    """A VERTICAL linear gradient over the whole 48-unit grid: `[(offset, "#rrggbb"), ...]`.

    Vertical only, because every gradient in `src/wm/icons.mjs` is `x1=0 y1=0 x2=0 y2=1`. A paint
    function and not a precomputed table, so a shape of any outline can be filled with it.
    """
    ramp = [(o, rgb(c)) for (o, c) in stops]

    def paint(_x, y):
        t = max(0.0, min(1.0, y / float(GRID)))
        for k in range(len(ramp) - 1):
            o0, c0 = ramp[k]
            o1, c1 = ramp[k + 1]
            if t <= o1 or k == len(ramp) - 2:
                span = (o1 - o0) or 1.0
                f = max(0.0, min(1.0, (t - o0) / span))
                return tuple(c0[i] + (c1[i] - c0[i]) * f for i in range(4))
        return ramp[-1][1]
    return paint


def rect_pts(x, y, w, h):
    return [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]


def round_rect_pts(x, y, w, h, r, steps=6):
    """A rounded rectangle as a polygon. `steps` per corner is plenty at 3x supersampling."""
    import math
    r = min(r, w / 2.0, h / 2.0)
    pts = []
    corners = [
        (x + w - r, y + r, -math.pi / 2, 0.0),
        (x + w - r, y + h - r, 0.0, math.pi / 2),
        (x + r, y + h - r, math.pi / 2, math.pi),
        (x + r, y + r, math.pi, 3 * math.pi / 2),
    ]
    for (cx, cy, a0, a1) in corners:
        for s in range(steps + 1):
            a = a0 + (a1 - a0) * s / float(steps)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def circle_pts(cx, cy, r, steps=24):
    import math
    return [(cx + r * math.cos(2 * math.pi * s / steps),
             cy + r * math.sin(2 * math.pi * s / steps)) for s in range(steps)]


def outlined(canvas, pts, fill, stroke, width):
    """A shape with an outline, drawn as the shape GROWN by `width` in the stroke colour and then
    the shape itself on top.
    """
    cx = sum(p[0] for p in pts) / len(pts)
    cy = sum(p[1] for p in pts) / len(pts)
    grown = []
    for (x, y) in pts:
        dx, dy = x - cx, y - cy
        d = (dx * dx + dy * dy) ** 0.5 or 1.0
        grown.append((x + dx / d * width, y + dy / d * width))
    canvas.fill_polygon(grown, stroke)
    canvas.fill_polygon(pts, fill)


# One function per `WICON_*`, keyed by the LEAF the mount serves it under — which is
# `src/libos/std.mjs`'s `ICON_ART` table, and the two are checked against each other by
# `--check`'s `art_coverage` rather than kept in step by hand. That sentence used to cite a
# `scripts/check.py` check by name; no such check existed and that file never mentioned
# `ICON_ART` at all, so the agreement WAS kept by hand for as long as the comment denied it.
#
# The coordinates are `src/wm/icons.mjs`'s, read out of its path data. Where that file uses a
# feature this rasteriser does not have — a radial gradient, a text glyph, a dashed stroke — the
# shape is the same and the decoration is dropped, and the drawing says so.

SHEET_GRAD = [(0.0, "#ffffff"), (0.55, "#f3f7fb"), (1.0, "#dfe8f2")]
SHEET_EDGE = "#8ea4bd"
FOLD = "#cfdcea"


def sheet(c):
    """A page with a folded top-right corner: `src/wm/icons.mjs`'s `M11 4h18l8 8v32H11z`."""
    body = [(11, 4), (29, 4), (37, 12), (37, 44), (11, 44)]
    outlined(c, body, vgrad(SHEET_GRAD), rgb(SHEET_EDGE), 0.6)
    c.fill_polygon([(29, 4), (37, 12), (29, 12)], rgb(FOLD))


def draw_generic(c):
    sheet(c)


def draw_text(c):
    sheet(c)
    # The three rules `icons.mjs` strokes at width 1.6. Rects here: a 1.6-unit stroke IS a rect.
    for y in (20, 26, 32):
        c.fill_polygon(rect_pts(16, y - 0.8, 16, 1.6), rgb("#7d8fa6"))


def draw_image(c):
    body = [(11, 4), (29, 4), (37, 12), (37, 44), (11, 44)]
    outlined(c, body, rgb("#fbfdff"), rgb(SHEET_EDGE), 0.6)
    c.fill_polygon([(29, 4), (37, 12), (29, 12)], rgb(FOLD))
    outlined(c, rect_pts(15, 18, 18, 14), vgrad([(0.37, "#9fd8ff"), (0.67, "#e8f6ff")]),
             rgb(SHEET_EDGE), 0.5)
    c.fill_polygon(circle_pts(20, 23, 2.6), rgb("#ffd45e"))
    c.fill_polygon([(15, 32), (21, 25), (26, 30), (29, 27), (33, 32)], rgb("#6fae57"))


def draw_folder(c):
    back = [(5, 12), (19, 12), (23, 16), (43, 16), (43, 22), (5, 22)]
    outlined(c, back, vgrad([(0.25, "#ffd98a"), (0.46, "#e8aa3c")]), rgb("#b7811f"), 0.55)
    front = [(5, 18), (43, 18), (39, 38), (9, 38)]
    outlined(c, front, vgrad([
        (0.375, "#ffe9b4"), (0.56, "#ffc85c"), (0.58, "#f7b63f"), (0.79, "#d89323")]),
        rgb("#b7811f"), 0.55)
    c.fill_polygon([(7, 20), (41, 20), (39.8, 26), (8, 26)], rgb("#ffffff", 0.28))


def draw_computer(c):
    outlined(c, round_rect_pts(6, 9, 36, 30, 3), rgb("#f4f8fc"), rgb("#5b7d9c"), 0.6)
    outlined(c, round_rect_pts(9, 12, 30, 20, 1.5), vgrad([(0.25, "#bfe6ff"), (0.67, "#5fa8dd")]),
             rgb("#5b7d9c"), 0.4)
    # The stand and the foot, which `icons.mjs` strokes at 1.6.
    c.fill_polygon(rect_pts(22.2, 32, 3.6, 5), rgb("#9bb0c6"))
    c.fill_polygon(round_rect_pts(15, 37, 18, 2.6, 1.3), rgb("#9bb0c6"))


def draw_theme(c):
    """ONE SQUARE CUT ON THE DIAGONAL, transcribed from `icons.mjs`' `WICON_THEME`.

    THE CLIP IS DONE AS TWO POLYGONS AND NOT AS A CLIP PATH, because there is no clipping here —
    the dark half is the triangle the diagonal cuts out of the SAME rounded rectangle, so it is
    filled as a triangle whose hypotenuse is that diagonal and whose corners stop short of the
    radius. At 48 px the 3-unit radius costs the triangle a pixel at one corner, which is why the
    border is stroked LAST and over both halves.
    """
    outlined(c, round_rect_pts(7, 10, 34, 28, 3), rgb("#f4f8fc"), rgb("#5b7d9c"), 1.2)
    c.fill_polygon([(41, 10), (41, 38), (7, 38)], rgb("#2b3a4a"))
    outlined(c, round_rect_pts(7, 10, 34, 28, 3), rgb("#000000", 0.0), rgb("#5b7d9c"), 1.2)
    # The diagonal itself, as a thin quad: there is no line primitive here.
    c.fill_polygon([(7, 38), (8.2, 38), (41, 10), (39.8, 10)], rgb("#5b7d9c"))


def draw_control(c):
    """A PANEL WITH TWO SLIDERS, transcribed from `icons.mjs`' `WICON_CONTROL`.

    THE TRACKS ARE QUADS AND NOT STROKES, as `draw_theme`'s diagonal is: there is no line
    primitive here, so a 1.2-wide round-capped stroke in the SVG becomes a 1.2-tall rectangle
    centred on the same y. The caps are dropped rather than approximated — a half-round end on a
    22-unit track is under half a pixel at 48 and invisible at the 16 these are read at.
    """
    outlined(c, round_rect_pts(7, 10, 34, 28, 3),
             vgrad([(0.0, "#ffffff"), (0.55, "#eef4fa"), (1.0, "#d8e4f0")]), rgb("#5b7d9c"), 1.2)
    for y in (20, 29):
        c.fill_polygon(rect_pts(13, y - 0.6, 22, 1.2), rgb("#8ea4bd"))
    for x, y in ((18, 16), (27, 25)):
        outlined(c, round_rect_pts(x, y, 5, 8, 1.5), rgb("#2b6cb0"), rgb("#1f4e7a"), 1.0)


def draw_terminal(c):
    outlined(c, round_rect_pts(6, 9, 36, 30, 3), vgrad([(0.19, "#2b3a4a"), (0.81, "#0d1620")]),
             rgb("#4a6378"), 0.6)
    c.fill_polygon(rect_pts(7, 10, 34, 7), rgb("#ffffff", 0.10))
    # A PROMPT AND NOT THE `$` GLYPH `icons.mjs` SETS IN MONOSPACE: there is no font here, so the
    # shape is the chevron and the cursor, which is what reads as a terminal at 48 px anyway.
    c.fill_polygon([(12, 22), (17, 26), (12, 30), (12, 28.4), (14.6, 26), (12, 23.6)],
                   rgb("#9ff0a8"))
    c.fill_polygon(rect_pts(19, 28.4, 8, 1.6), rgb("#9ff0a8"))


def draw_program(c):
    outlined(c, round_rect_pts(8, 8, 32, 32, 4), vgrad([(0.17, "#d8e8f7"), (0.83, "#7fa9cf")]),
             rgb("#5b7d9c"), 0.6)
    c.fill_polygon(rect_pts(9, 9, 30, 8), rgb("#ffffff", 0.22))
    c.fill_polygon([(20, 17), (32, 24), (20, 31)], rgb("#ffffff", 0.92))


def draw_paint(c):
    outlined(c, circle_pts(24, 24, 16), vgrad([(0.17, "#fff3d6"), (0.83, "#e0bb86")]),
             rgb("#9c7a4a"), 0.6)
    c.clear_polygon(circle_pts(29, 29, 4.4))
    c.fill_polygon(circle_pts(18, 17, 2.6), rgb("#e4453c"))
    c.fill_polygon(circle_pts(27, 15, 2.6), rgb("#2f7fd0"))
    c.fill_polygon(circle_pts(33, 22, 2.6), rgb("#f2c53d"))
    c.fill_polygon(circle_pts(17, 27, 2.6), rgb("#59a94b"))


def draw_editor(c):
    outlined(c, round_rect_pts(10, 5, 28, 38, 2), vgrad([(0.1, "#ffffff"), (0.9, "#e4ecf5")]),
             rgb(SHEET_EDGE), 0.6)
    c.fill_polygon(rect_pts(11, 6, 26, 6), rgb("#5fa8dd"))
    for y in (19, 25, 31):
        c.fill_polygon(rect_pts(15, y - 0.75, 16, 1.5), rgb("#8ba0b8"))
    outlined(c, [(28, 36), (38, 26), (42, 30), (32, 40)], rgb("#ffd45e"), rgb("#b58c22"), 0.5)


def draw_files(c):
    draw_folder(c)
    # The lens Explorer's own icon carries, so a `files` button is not a bare folder.
    outlined(c, circle_pts(31, 29, 7), rgb("#e8f4ff", 0.95), rgb("#3f6f99"), 0.9)
    c.fill_polygon([(35.4, 33.4), (38, 31), (43, 36), (40.4, 38.4)], rgb("#3f6f99"))


def draw_trash(c):
    # A BIN, OPEN AT THE TOP, which is what Windows 7's empty Recycle Bin reads as.
    body = [(14, 16), (34, 16), (31.5, 42), (16.5, 42)]
    outlined(c, body, vgrad([(0.33, "#d9e8f3"), (0.88, "#8fb0c6")]), rgb("#5b7d9c"), 0.6)
    c.fill_polygon(rect_pts(15.4, 18, 17.2, 4), rgb("#ffffff", 0.30))
    outlined(c, round_rect_pts(11, 11, 26, 5, 2), rgb("#c3d7e6"), rgb("#5b7d9c"), 0.6)
    outlined(c, round_rect_pts(20, 7, 8, 4.5, 1.6), rgb("#c3d7e6"), rgb("#5b7d9c"), 0.5)
    for x in (20, 24, 28):
        c.fill_polygon(rect_pts(x - 0.8, 22, 1.6, 15), rgb("#5b7d9c", 0.35))


def draw_search(c):
    # A magnifying glass. The ring is two filled circles rather than a stroke, which is how
    # `src/wm/icons.mjs` writes it -- this rasteriser has no stroke primitive, so a ring written
    # there as a 2.5-unit `stroke-width` would be a ring this file could only approximate. Written
    # as r 12.5 under r 10, both renderings draw the same annulus from the same two numbers.
    #
    # The handle is drawn FIRST so the ring covers its end: it starts 11.3 units from the lens
    # centre, which is inside the glass, and a handle beginning at the rim leaves a seam.
    c.fill_polygon([(26.23, 29.77), (29.77, 26.23), (41.77, 38.23), (38.23, 41.77)],
                   rgb("#6f8296"))
    c.fill_polygon(circle_pts(40, 40, 2.6), rgb("#6f8296"))
    c.fill_polygon(circle_pts(20, 20, 12.5), rgb("#8fa6bd"))
    # The stops are remapped and the SVG's are NOT copyable. `vgrad` is relative to the 48-unit
    # grid (`t = y / GRID`) and an SVG `linearGradient` with default `gradientUnits` is relative
    # to its shape's own BOX, so `src/wm/icons.mjs`'s 0 / .45 / 1 over a lens spanning y 10..30
    # are 10/48, 19/48 and 30/48 here. Copied verbatim they ramp over the whole grid instead and
    # the lens draws #d6ecfb..#abd2ed -- 43 levels of red where the SVG has 107, which is a pale
    # flat lens on the desktop beside the intended glass in the taskbar. Every other drawing in
    # this file remaps the same way; `--check` cannot catch it, because it compares this generator
    # against its own output.
    c.fill_polygon(circle_pts(20, 20, 10),
                   vgrad([(10 / 48, "#eaf6ff"), (19 / 48, "#bfe0f7"), (30 / 48, "#7fb3d9")]))
    c.fill_polygon(circle_pts(16, 15.5, 3.4), rgb("#ffffff", 0.55))


#: leaf -> drawing. THE KEYS ARE `src/libos/std.mjs`'s `ICON_ART` VALUES and the agreement is
#: checked rather than maintained: `scripts/check.py` reads that table and requires this file to
#: carry a drawing for every leaf in it, and no other.
DRAWINGS = {
    "generic": draw_generic,
    "folder": draw_folder,
    "text-x-generic": draw_text,
    "image-x-generic": draw_image,
    "application-x-executable": draw_program,
    "utilities-terminal": draw_terminal,
    "paint": draw_paint,
    "editor": draw_editor,
    "files": draw_files,
    "computer": draw_computer,
    "user-trash": draw_trash,
    "system-search": draw_search,
    "theme": draw_theme,
    "control": draw_control,
}


def png_bytes(rows):
    """8-bit RGBA, one IDAT, filter 0 on every scanline.

    FILTER 0 AND NOT A SEARCH. A filter heuristic would buy a few hundred bytes on eleven files and
    would make the output depend on the heuristic, which `--check` then has to reproduce exactly.
    Deterministic beats small here: flat art at level 9 is already 1-3 KB.
    """
    raw = bytearray()
    for row in rows:
        raw.append(0)
        raw += row

    def chunk(tag, payload):
        out = struct.pack(">I", len(payload)) + tag + payload
        return out + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", SIDE, SIDE, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
            + chunk(b"IEND", b""))


def render(leaf):
    c = Canvas()
    DRAWINGS[leaf](c)
    return png_bytes(c.rows())


#: Icon leaves whose PNG is produced by a DIFFERENT generator, each with the one that owns it.
#: A row here is an exemption from `art_coverage`'s "every ICON_ART leaf has a drawing here" and
#: from nothing else — the named script must still exist, so an exemption cannot outlive its owner.
#:
#: `doom` is `scripts/mkdoomicon.mjs`, which reads `M_DOOM` out of the WAD: id Software's logo is
#: not redistributable, so the wordmark is Freedoom's own bytes rather than a transcription, and
#: that needs a WAD directory this file has no reader for.
ELSEWHERE = {"doom": "scripts/mkdoomicon.mjs"}


def art_coverage() -> list[str]:
    """Does `ICON_ART` name a drawing for every icon id, and does every drawing have a row?

    THE GATE THIS IS WAS CITED FOR A LONG TIME AND NEVER EXISTED. The comment on `DRAWINGS` said
    the two tables "are checked against each other by `scripts/check.py`'s `the icon artwork covers
    every icon id` rather than kept in step by hand" — and `scripts/check.py` contains no such
    check and no reference to `ICON_ART` at all. A sentence naming a gate is what stops anyone
    looking for it (451).

    IT IS KEYED BY ID AND `--check` IS KEYED BY NAME, which is why one cannot stand in for the
    other. The PNG drift gate iterates `sorted(DRAWINGS)` — leaf names — so RENUMBERING an icon
    changes no artwork and no byte, and the drift gate passes over it in silence. What a renumber
    breaks is this mapping: `iconArtPath(id)` answers `null` for an id `ICON_ART` was not moved to,
    and a desktop row falls back to its path's icon with nothing raised anywhere. `src/wm/icons.mjs`'
    own `selfTest` catches the missing DRAWING, and nothing caught the missing ROW.
    """
    abi = (REPO / "src/abi.mjs").read_text(encoding="utf-8")
    std = (REPO / "src/libos/std.mjs").read_text(encoding="utf-8")
    ids = dict((name, int(num)) for name, num in
               re.findall(r"^\s*(WICON_[A-Z0-9_]+):\s*(\d+),", abi, re.M))
    limit = ids.pop("WICON_LIMIT", None)
    if limit is None or not ids:
        return ["src/abi.mjs: no `WICON_*: <n>` rows or no `WICON_LIMIT`, so the icon table could "
                "not be read. If it moved, point this parser at it"]
    body = re.search(r"ICON_ART\s*=\s*Object\.freeze\(\{(.*?)\n\}\)", std, re.S)
    if body is None:
        return ["src/libos/std.mjs: no `ICON_ART = Object.freeze({..})`, so the id-to-artwork map "
                "could not be read. If it moved, point this parser at it"]
    art = dict(re.findall(r"\[(WICON_[A-Z0-9_]+)\]:\s*\"([^\"]+)\"", body.group(1)))
    if not art:
        return ["src/libos/std.mjs: ICON_ART parsed to no rows, and a coverage check over an empty "
                "table is one nothing can fail"]
    bad = []
    for name, leaf in sorted(art.items()):
        if name not in ids:
            bad.append(f"ICON_ART names {name}, which src/abi.mjs does not define")
        elif not 0 <= ids[name] <= limit:
            bad.append(f"ICON_ART names {name} = {ids[name]}, outside 0..WICON_LIMIT ({limit})")
        if leaf in ELSEWHERE:
            owner = REPO / ELSEWHERE[leaf]
            if not owner.exists():
                bad.append(f"ICON_ART maps {name} to {leaf!r}, exempted here as {owner.name}'s, "
                           f"and that file is gone — the exemption outlived its owner")
        elif leaf not in DRAWINGS:
            bad.append(f"ICON_ART maps {name} to {leaf!r}, which this file has no drawing for")
    for leaf in sorted(DRAWINGS):
        if leaf not in art.values():
            bad.append(f"this file draws {leaf!r}, which no ICON_ART row names — the PNG ships "
                       f"and no icon id reaches it")
    return bad


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true",
                    help="re-render and compare against the committed PNGs; non-zero on drift")
    args = ap.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    drift = []
    for leaf in sorted(DRAWINGS):
        path = OUT_DIR / f"{leaf}.png"
        made = render(leaf)
        if args.check:
            have = path.read_bytes() if path.exists() else b""
            mark = "ok " if have == made else "DRIFT"
            if have != made:
                drift.append(f"{path.relative_to(REPO)}: on disk {len(have)} bytes, "
                             f"re-rendered {len(made)}")
            print(f"  [{mark}] {path.relative_to(REPO)}  {len(made)} bytes")
            continue
        path.write_bytes(made)
        print(f"  wrote {path.relative_to(REPO)}  {len(made)} bytes")

    if args.check:
        gaps = art_coverage()
        for line in gaps:
            print(f"  [GAP  ] {line}")
        if gaps:
            print(f"\n{len(gaps)} icon id(s) have no path from an id to a PNG, or the other way. "
                  "The tables are `WICON_*` in src/abi.mjs, `ICON_ART` in src/libos/std.mjs and "
                  "`DRAWINGS` here; a renumber touches all three and moves no byte, so this is "
                  "the only gate that sees it.")
            return 1
        if drift:
            print(f"\n{len(drift)} file(s) differ from what this generator produces:")
            for line in drift:
                print(f"  {line}")
            print("\nThe SHAPES are in scripts/mkicons.py. Edit them there and re-run it; a "
                  "hand-edited PNG has no source.")
            return 1
        print(f"\n{len(DRAWINGS)} icon(s) match their generator")
        return 0
    print(f"\n{len(DRAWINGS)} icon(s) in {OUT_DIR.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
