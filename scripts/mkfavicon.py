#!/usr/bin/env python3
"""THE SITE'S OWN MARK — a HAL 9000 lens as pixel art — AND THE PNGs ARE ITS OUTPUT.

    scripts/mkfavicon.py            write www/favicon-*.png
    scripts/mkfavicon.py --check    re-render and compare; non-zero on any drift

NOT A ROW OF `scripts/mkicons.py`, and the separation is the subject rather than the technique.
That file is the desktop's `WICON_*` artwork: every drawing there answers an icon id the ABI
publishes, and `selfTest` in `src/wm/icons.mjs` asserts the table is covered. This mark answers no
icon id — nothing in the OS can ask for it — and is drawn by filling a pixel grid rather than by
scanline-filling polygons, because the aesthetic IS the pixel. The one thing the two share is
`png_bytes`, imported.

THREE SIZES AND EACH IS DERIVED. A browser tab draws 16 device px and a bookmark bar 32, and a
pixel grid downscaled by a non-integer ratio is the one thing this aesthetic cannot survive — so
each is its OWN grid at scale 1 rather than one grid resampled. 192 is the 32 grid at scale 6,
exact, for a home-screen tile.

THE 192 IS OPAQUE AND THE OTHER TWO ARE NOT. iOS composites a home-screen tile onto its own
background and a transparent corner comes back white, so the tile carries `K` — its own bezel
black, out of this palette — behind the lens. A tab draws on chrome whose colour this file cannot
know, so there the corners stay transparent.
"""

import argparse
import math
import pathlib
import sys

import mkicons

#: The repository root, resolved from this file rather than from the caller's cwd.
REPO = pathlib.Path(__file__).resolve().parent.parent

#: Where the artwork lands. `www/` and not `src/`: this is the page's mark, not a file the OS
#: mounts. `scripts/publish.py` publishes `www/` as the CLOSURE of `www/index.html` rather than as a
#: tree, so a file here reaches the deployed origin only because the page names it — and its `REF`
#: scan reads `.png` and not `.svg`, which is why the mark is pixels on disk and not a vector.
OUT_DIR = REPO / "www"

#: The palette, as RGBA. Eleven entries and no gradient: two yellows for the pinpoint, four reds
#: for the glow, two blacks for the bezel and three greys for the bevelled ring.
PAL = {
    ".": (0, 0, 0, 0),
    "K": (7, 9, 12, 255),
    "k": (20, 24, 30, 255),
    "d": (46, 0, 5, 255),
    "r": (125, 1, 9, 255),
    "R": (201, 4, 19, 255),
    "H": (255, 59, 34, 255),
    "y": (255, 179, 0, 255),
    "Y": (255, 242, 122, 255),
    "S": (242, 245, 248, 255),
    "s": (170, 180, 192, 255),
    "g": (89, 99, 111, 255),
}

#: The glow, as bands of the lens radius. Read in order, so each entry is an outer edge. Six bands
#: because that is what the palette has; a seventh would need a colour that is not in it.
BANDS = ((0.10, "Y"), (0.17, "y"), (0.32, "H"), (0.52, "R"), (0.76, "r"), (1.01, "d"))

#: Where the ring's light comes from, in degrees of `atan2(dy, dx)` — so 225 is up and to the left,
#: the direction the reference still has its specular in. The two cosine thresholds are what make
#: the ring a bevel rather than an outline: above the first is the specular, below the second the
#: shadow, and the arc between them is the ring's own grey.
LIGHT_DEG = 225
SPECULAR_AT = 0.55
SHADOW_AT = -0.35

#: One row per output: the grid's edge, how many device px a grid cell becomes, the ring's width
#: and the bezel gap between the ring and the lens, both in grid cells.
#:
#: THE WIDTHS ARE PER SIZE AND NOT A RATIO OF THE EDGE. A 16 grid has eight cells of radius to
#: spend: a ring of 1.33 cells there lands a bevel's three tones on a band that is one cell wide in
#: places and two in others, which reads as noise and not as metal. So 16 spends exactly one cell on
#: the ring and one on the bezel, and 32 — with twice the radius — can afford the bevel.
SIZES = (
    {"leaf": "favicon-16", "grid": 16, "scale": 1, "ring": 1.0, "gap": 1.0, "opaque": False},
    {"leaf": "favicon-32", "grid": 32, "scale": 1, "ring": 2.5, "gap": 1.5, "opaque": False},
    {"leaf": "favicon-192", "grid": 32, "scale": 6, "ring": 2.5, "gap": 1.5, "opaque": True},
)


def lens_key(t):
    """The palette key for a normalised lens radius."""
    for edge, key in BANDS:
        if t < edge:
            return key
    # Unreachable while `BANDS`' last edge exceeds 1: the one caller passes `d / lens` from the
    # branch where `d <= lens`. A plausible colour returned here would paint an edited band table's
    # gap in silence, so the gap says so instead.
    raise ValueError("lens_key: BANDS covers no radius %r; its last edge must exceed 1" % t)


def eye(grid, ring, gap):
    """A `grid` x `grid` list of rows of palette keys.

    The centre is the grid's own centre, which is a half-cell for an even edge — so the pinpoint is
    the four cells around it rather than one cell beside it. THE LENS IS SYMMETRIC UNDER BOTH FLIPS
    AND THE RING IS NOT, measured both ways: the glow is a function of radius alone, while the ring
    is lit from `LIGHT_DEG` and so is directional on purpose. A symmetry assertion over the whole
    grid is therefore the wrong assertion, and reading it as a defect would flatten the bevel.
    """
    centre = (grid - 1) / 2.0
    outer = grid / 2.0 - 0.02
    inner = outer - ring
    lens = inner - gap
    rows = []
    for y in range(grid):
        row = []
        for x in range(grid):
            dx, dy = x - centre, y - centre
            d = math.hypot(dx, dy)
            if d > outer:
                row.append(".")
            elif d > inner:
                lit = math.cos(math.atan2(dy, dx) - math.radians(LIGHT_DEG))
                row.append("S" if lit > SPECULAR_AT else ("s" if lit > SHADOW_AT else "g"))
            elif d > lens:
                row.append("k" if d <= lens + gap * 0.45 else "K")
            else:
                row.append(lens_key(d / lens))
        rows.append(row)
    return rows


def render(size):
    """One size's PNG bytes."""
    grid = eye(size["grid"], size["ring"], size["gap"])
    scale = size["scale"]
    back = PAL["K"] if size["opaque"] else PAL["."]
    out = []
    for row in grid:
        line = bytearray()
        for key in row:
            rgba = PAL[key] if key != "." else back
            line += bytes(rgba) * scale
        out.extend([bytes(line)] * scale)
    return mkicons.png_bytes(out, side=size["grid"] * scale)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true",
                    help="re-render and compare against the committed PNGs; non-zero on drift")
    args = ap.parse_args()

    drift = []
    for size in SIZES:
        path = OUT_DIR / f"{size['leaf']}.png"
        made = render(size)
        if args.check:
            have = path.read_bytes() if path.exists() else b""
            if have != made:
                drift.append(f"{path.relative_to(REPO)}: on disk {len(have)} bytes, "
                             f"re-rendered {len(made)}")
            print(f"  [{'ok ' if have == made else 'DRIFT'}] {path.relative_to(REPO)}  "
                  f"{len(made)} bytes")
            continue
        path.write_bytes(made)
        print(f"  wrote {path.relative_to(REPO)}  {len(made)} bytes")

    if args.check:
        if drift:
            print(f"\n{len(drift)} file(s) differ from what this generator produces:")
            for line in drift:
                print(f"  {line}")
            print("\nThe GRID is in scripts/mkfavicon.py. Edit it there and re-run it; a "
                  "hand-edited PNG has no source.")
            return 1
        print(f"\n{len(SIZES)} size(s) match their generator")
        return 0
    print(f"\n{len(SIZES)} size(s) in {OUT_DIR.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
