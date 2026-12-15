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
background and a transparent corner comes back white, so the tile carries the bezel's own black
behind the lens. A tab draws on chrome whose colour this file cannot know, so there the corners
stay transparent.

THE COLOUR IS SAMPLED FROM STOPS AND IS NOT A FIXED PALETTE, which is a correction. The first
version held eleven colours and stepped the glow through six of them, which at a lens radius of
twelve cells draws a visible ring every two cells — banding coarse enough to read as a defect
rather than as a choice, and the reference photograph's falloff is continuous. The aesthetic is
carried by the SQUARE PIXEL and not by a small colour count, so the ramp is continuous and the grid
stays hard-edged.

THE RING'S RANGE IS NARROW ON PURPOSE, and that is the same correction. A specular of `#f2f5f8`
against a `#59636f` shadow put a white wedge across the upper left that read as a blown highlight
rather than as metal: the ring in the reference is bright nearly all the way round and varies
little. So the stops span a sixth of the brightness they did, and `SPECULAR_POWER` keeps the
brightest arc thin instead of letting it cover a quarter of the ring.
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

#: The glow, as control stops along the lens radius: 0.0 is the pinpoint and 1.0 the lens rim. The
#: shape is the reference's — a near-white core, a tight amber halo, a WIDE field of red, and a rim
#: that falls almost to black — so most of the stops crowd into the first quarter of the radius.
LENS_STOPS = ((0.00, "fff6c2"), (0.05, "ffe25c"), (0.12, "ffa41b"), (0.22, "ff4a1c"),
              (0.38, "e0101a"), (0.56, "a50010"), (0.76, "58000a"), (1.00, "190003"))

#: ...and the exponent the radius is raised to before it is sampled. Below 1 it pushes the stops
#: outward, widening the red field against the core. 0.92 and not 1.0 because a linear sample puts
#: the amber halo wide enough to read as orange rather than as a point of light.
LENS_GAMMA = 0.92

#: The ring, from its lit edge to its shadow. FOUR STOPS ACROSS A NARROW RANGE: the lightest and
#: the darkest are 126 of 255 apart where the first version's were 185, which is what stops the
#: upper left reading as a blown highlight instead of as polished metal.
RING_STOPS = ((0.00, "e9eff5"), (0.30, "c2ccd6"), (0.68, "949ea9"), (1.00, "6b747e"))

#: The bezel between the ring and the lens: its lit inner edge, then its black. The second doubles
#: as the opaque tile's background, so a home-screen corner is the bezel and not a second colour.
BEZEL_LIT = "0b0d11"
BEZEL_DARK = "05060a"

#: Where the ring's light comes from, in degrees of `atan2(dy, dx)` — so 225 is up and to the left,
#: the direction the reference still has its specular in.
LIGHT_DEG = 225

#: ...and how tightly the bright arc is held to that direction. The lit term is normalised to 0..1
#: and raised to this power, so a higher number keeps the specular thin: at 1.0 the bright half of
#: the ring is a full quarter of it, which is the wedge this replaced.
SPECULAR_POWER = 3.5

#: The ring's width and the bezel gap, as fractions of the grid's RADIUS rather than as per-size
#: constants. Both sizes therefore carry the same proportions, and the 32's are the ones they are
#: read from: 2.5 cells of ring and 1.5 of gap over a radius of 16.
#:
#: THEY WERE PER-SIZE CONSTANTS AND THE REASON FOR THAT HAS EXPIRED. The 16 spent exactly one cell
#: on each because the ring was three discrete tones, and a 1.25-cell band put a three-tone bevel
#: one cell wide in places and two in others, which read as noise. The ring is now sampled from
#: `RING_STOPS` as a continuous ramp, so there are no tone boundaries left to land badly and the
#: proportion is free to be the same at both sizes. What surfaced it was rendering this `eye` at
#: thirteen grid edges from 8 to 96 and comparing them: the 16 at the shared proportion was
#: preferred over the shipped one, whose rim was a quarter-cell thinner. The sweep was a scratch
#: render and is deliberately not cited as a path — it is reproducible from this file, and a
#: directory outside the repository is not an address a later reader can resolve.
#:
#: THE FLOOR IS ONE CELL EACH and it binds nothing here — a 16 grid gets 1.25 and 1.00 — but a
#: smaller grid would land both on the same cell, leaving the lens touching the rim. The sweep's 8,
#: 10 and 12 are that world.
RING_FRAC = 2.5 / 16
GAP_FRAC = 1.5 / 16

#: One row per output: the grid's edge, how many device px a grid cell becomes, and whether the
#: corners are the bezel's black or transparent.
#:
#: TWO OUTPUTS AND THREE WERE WRITTEN. A standalone `favicon-32.png` was emitted while the page
#: declared two `rel="icon"` rows; the page now declares one, so that file was published by
#: nothing, and `scripts/check.py`'s allowance for its 404 would have been reported dead on every
#: run. The 32 GRID is still here — the tile is it at scale 6 — so dropping the row dropped an
#: output and not a drawing.
SIZES = (
    {"leaf": "favicon-16", "grid": 16, "scale": 1, "opaque": False},
    {"leaf": "favicon-192", "grid": 32, "scale": 6, "opaque": True},
)


def ring_and_gap(grid):
    """The ring's width and the bezel gap for a grid, in cells. One cell is the floor for each."""
    radius = grid / 2.0
    return max(1.0, radius * RING_FRAC), max(1.0, radius * GAP_FRAC)


def rgb_of(text):
    """`"rrggbb"` as a triple."""
    return tuple(int(text[i:i + 2], 16) for i in (0, 2, 4))


def sample(stops, t):
    """The colour at `t` along `stops`, linearly between the two it falls between.

    `t` is clamped rather than extrapolated. The callers pass a normalised radius and a normalised
    lit term, both of which can land a hair outside 0..1 on the cell at a boundary, and a colour
    extrapolated past a stop leaves the ramp — a red that continues past the rim goes NEGATIVE and
    wraps to a bright channel.
    """
    t = min(1.0, max(0.0, t))
    for (lo, lo_hex), (hi, hi_hex) in zip(stops, stops[1:]):
        if t <= hi:
            span = hi - lo
            k = 0.0 if span <= 0 else (t - lo) / span
            a, b = rgb_of(lo_hex), rgb_of(hi_hex)
            return tuple(round(a[i] + (b[i] - a[i]) * k) for i in range(3))
    return rgb_of(stops[-1][1])


def eye(grid, ring, gap, opaque):
    """A `grid` x `grid` list of rows of RGBA tuples.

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
                row.append(rgb_of(BEZEL_DARK) + (255,) if opaque else (0, 0, 0, 0))
            elif d > inner:
                lit = math.cos(math.atan2(dy, dx) - math.radians(LIGHT_DEG))
                row.append(sample(RING_STOPS, 1.0 - ((lit + 1.0) / 2.0) ** SPECULAR_POWER) + (255,))
            elif d > lens:
                row.append(rgb_of(BEZEL_LIT if d <= lens + gap * 0.5 else BEZEL_DARK) + (255,))
            else:
                row.append(sample(LENS_STOPS, (d / lens) ** LENS_GAMMA) + (255,))
        rows.append(row)
    return rows


def render(size):
    """One size's PNG bytes."""
    ring, gap = ring_and_gap(size["grid"])
    grid = eye(size["grid"], ring, gap, size["opaque"])
    scale = size["scale"]
    out = []
    for row in grid:
        line = bytearray()
        for rgba in row:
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
