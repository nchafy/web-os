#!/usr/bin/env python3
"""Write `src/share/webos1.wad`: one map, in Doom's own on-disk format.

The artwork is this script and the WAD is its output, on `scripts/mkicons.py`'s precedent, so
`--check` re-renders and compares bytes. A binary in the tree with no generator is a file nobody
can correct.

Why a generated map rather than a shipped one. `doom1.wad` is id Software's and is not
redistributable; Freedoom's is GPL but arriving by download, and a dependency fetched at build time
is the one thing this repository has no step for. So the map is derived here, the licence question
does not arise, and `src/bin/doom.mjs` reads the real format either way: point it at a commercial
WAD on disk and the same parser answers, because what is generated is the format and not a
substitute for it.

What this writes is a faithful subset, and the omissions are deliberate rather than unfinished:

  `THINGS` `LINEDEFS` `SIDEDEFS` `VERTEXES` `SECTORS`   written, and read by the renderer
  `SEGS` `SSECTORS` `NODES` `BLOCKMAP` `REJECT`         written empty; nothing builds them

A node builder is a real piece of work and this renderer does not walk a BSP -- it casts a ray per
screen column against the linedefs, so the tree would be bytes nobody reads. The consequence is
stated so it is not discovered: this file is a valid WAD that the vanilla engine would refuse to
play, because that engine needs the nodes. Constraint 386 carries it.

The map is three sectors in a row, which is the smallest world that makes the renderer's
perspective visible: two rooms at different floor heights joined by a lower corridor, so a wall's
top and bottom both move with distance, a step up is drawn at a portal, and three light levels
exercise the shading.
"""

#: The ambient interpreter here is 3.8, where `tuple[bytes, bytes]` in a signature is evaluated at
#: definition time and raises. Every script in this directory carries this line for that reason.
from __future__ import annotations

import argparse
import pathlib
import struct
import sys

REPO = pathlib.Path(__file__).resolve().parent.parent
OUT = REPO / "src" / "share" / "webos1.wad"

#: The map's own name. Doom 1's episode-and-mission form rather than Doom 2's `MAP01`, because the
#: renderer's status line prints it and `E1M1` is the one every reader recognises.
MAP_NAME = "E1M1"

#: Lump record sizes, from the format. Named because a struct format string is not a size.
VERTEX_BYTES = 4
LINEDEF_BYTES = 14
SIDEDEF_BYTES = 30
SECTOR_BYTES = 26
THING_BYTES = 10

#: `0xFFFF` is the format's "no sidedef", and it is what makes a linedef one-sided. It is not -1:
#: the field is unsigned, and a reader that sign-extended it would index a sidedef at 65535.
NO_SIDEDEF = 0xFFFF

#: Linedef flag bits, of which this map uses two.
ML_BLOCKING = 0x0001
ML_TWO_SIDED = 0x0004

#: The world, in map units. Doom's player is 56 units tall with a 32-unit radius, so a 512-unit
#: room is about nine players wide -- the scale matters because the renderer's projection is in
#: these units and a room sized in pixels would render as a corridor.
ROOM_A = (0, 0, 512, 512)
CORRIDOR = (512, 192, 768, 320)
ROOM_B = (768, 0, 1280, 512)

#: (x, y) per vertex. Written out rather than derived from the rectangles above, because the two
#: portals split three walls and the split points are the whole shape of the map.
VERTEXES = [
    (0, 0),        # 0
    (512, 0),      # 1
    (512, 192),    # 2
    (512, 320),    # 3
    (512, 512),    # 4
    (0, 512),      # 5
    (768, 192),    # 6
    (768, 320),    # 7
    (768, 0),      # 8
    (1280, 0),     # 9
    (1280, 512),   # 10
    (768, 512),    # 11
]

#: (floor, ceiling, floor texture, ceiling texture, light). The corridor's ceiling is lower than
#: either room's and its floor matches room A's, so entering it from the east is a step down and a
#: duck at once.
SECTORS = [
    (0, 128, "FLOOR4_8", "CEIL3_5", 192),
    (0, 96, "FLOOR5_1", "CEIL5_1", 112),
    (32, 160, "FLOOR7_1", "CEIL3_5", 224),
]

#: (v1, v2, front sector, back sector or None, upper, lower, middle). The front sidedef faces into
#: `front`; a line with a `back` is a portal and carries a sidedef on each side.
#:
#: A one-sided line gets `ML_BLOCKING` and a two-sided one does not, which is the format's own way
#: of saying which lines stop a player -- `src/bin/doom.mjs` reads the flag rather than inferring
#: solidity from the sidedef count, so a map that marks a portal blocking is honoured.
LINEDEFS = [
    (0, 1, 0, None, "-", "-", "STARTAN3"),
    (1, 2, 0, None, "-", "-", "STARTAN3"),
    (2, 3, 0, 1, "STARTAN3", "STARTAN3", "-"),
    (3, 4, 0, None, "-", "-", "STARTAN3"),
    (4, 5, 0, None, "-", "-", "STARTAN3"),
    (5, 0, 0, None, "-", "-", "STARTAN3"),
    (2, 6, 1, None, "-", "-", "BROWN96"),
    (7, 3, 1, None, "-", "-", "BROWN96"),
    (6, 7, 1, 2, "BROWN96", "BROWN96", "-"),
    (8, 9, 2, None, "-", "-", "COMPTALL"),
    (9, 10, 2, None, "-", "-", "COMPTALL"),
    (10, 11, 2, None, "-", "-", "COMPTALL"),
    (11, 7, 2, None, "-", "-", "COMPTALL"),
    (6, 8, 2, None, "-", "-", "COMPTALL"),
]

#: (x, y, angle, type). Type 1 is player one's start and the map is unplayable without it, so
#: `src/bin/doom.mjs` refuses a map that carries none rather than picking a corner. The angle is
#: degrees counter-clockwise from east, as the format has it.
#:
#: The three barrels are not decoration: they are what makes THINGS a lump with more than one
#: record, so a parser that read only the first would be caught.
THINGS = [
    (256, 256, 0, 1),
    (640, 256, 90, 2035),
    (900, 128, 180, 2035),
    (1100, 400, 270, 2035),
]


def name8(s: str) -> bytes:
    """A lump or texture name: eight bytes, upper case, zero padded, never terminated past eight.

    The format gives the field no terminator of its own, so an eight-character name fills it
    exactly and a reader must stop at the field width rather than at a zero.
    """
    b = s.upper().encode("ascii")
    if len(b) > 8:
        raise SystemExit("mkwad: %r is longer than the format's eight bytes" % s)
    return b + b"\0" * (8 - len(b))


def vertexes() -> bytes:
    return b"".join(struct.pack("<hh", x, y) for x, y in VERTEXES)


def sectors() -> bytes:
    out = []
    for floor, ceil, ftex, ctex, light in SECTORS:
        # The trailing two zeros are `special` and `tag`: no sector here is a lift or a trigger.
        out.append(struct.pack("<hh8s8shHH", floor, ceil, name8(ftex), name8(ctex), light, 0, 0))
    return b"".join(out)


def sidedefs_and_linedefs() -> tuple[bytes, bytes]:
    """Both lumps, from one pass, because a linedef indexes sidedefs by position.

    Built together rather than in two loops over the same table: the index a linedef stores is the
    position this loop appended at, and two loops would have to agree about it twice.
    """
    sides: list[bytes] = []
    lines: list[bytes] = []
    for v1, v2, front, back, upper, lower, middle in LINEDEFS:
        front_ix = len(sides)
        sides.append(struct.pack("<hh8s8s8sH", 0, 0, name8(upper), name8(lower), name8(middle),
                                 front))
        if back is None:
            back_ix = NO_SIDEDEF
            flags = ML_BLOCKING
        else:
            back_ix = len(sides)
            # The back side's middle is empty: a portal with a middle texture is a window, and
            # nothing in this map is one.
            sides.append(struct.pack("<hh8s8s8sH", 0, 0, name8(upper), name8(lower), name8("-"),
                                     back))
            flags = ML_TWO_SIDED
        lines.append(struct.pack("<HHHHHHH", v1, v2, flags, 0, 0, front_ix, back_ix))
    return b"".join(sides), b"".join(lines)


def things() -> bytes:
    # The flag word is 7: present on all three skill levels. A zero there is a thing that spawns on
    # no skill at all, which reads as a map with no player.
    return b"".join(struct.pack("<hhhHH", x, y, a, t, 7) for x, y, a, t in THINGS)


def build() -> bytes:
    """Assemble the file: header, then the lump bodies, then the directory.

    The directory goes last because its entries carry absolute offsets, so every body has to be
    placed before any entry can be written. Both passes walk one list, so a lump cannot be in the
    directory and absent from the file.
    """
    side_bytes, line_bytes = sidedefs_and_linedefs()
    lumps: list[tuple[str, bytes]] = [
        (MAP_NAME, b""),
        ("THINGS", things()),
        ("LINEDEFS", line_bytes),
        ("SIDEDEFS", side_bytes),
        ("VERTEXES", vertexes()),
        ("SEGS", b""),
        ("SSECTORS", b""),
        ("NODES", b""),
        ("SECTORS", sectors()),
        ("REJECT", b""),
        ("BLOCKMAP", b""),
    ]

    body = bytearray()
    placed: list[tuple[str, int, int]] = []
    for name, data in lumps:
        # A zero-length lump keeps the offset it would have had. The format allows any offset for an
        # empty lump and a reader must not treat the offset as a claim that bytes are there.
        placed.append((name, 12 + len(body), len(data)))
        body += data

    table = bytearray()
    for name, pos, size in placed:
        table += struct.pack("<ii8s", pos, size, name8(name))

    # `PWAD` and not `IWAD`: this is a patch WAD, which is what a map without the game's own
    # graphics, sounds and texture lumps is. Calling it an IWAD would claim to be a complete game.
    header = struct.pack("<4sii", b"PWAD", len(placed), 12 + len(body))
    return bytes(header + body + table)


def verify(blob: bytes) -> list[str]:
    """Read the file back through the format's own rules, and say what does not hold.

    This is not a second parser kept in step with the first: it reads the bytes that were just
    written and checks the invariants a consumer depends on. A generator that only ever writes is
    one whose output nothing has looked at -- `src/bin/doom.mjs` is the reader that matters, and
    this is the gate that keeps a malformed file from reaching it.
    """
    bad = []
    magic, numlumps, infotableofs = struct.unpack("<4sii", blob[:12])
    if magic != b"PWAD":
        bad.append("magic is %r and not PWAD" % magic)
    if infotableofs + numlumps * 16 != len(blob):
        bad.append("the directory ends at %d and the file is %d bytes"
                   % (infotableofs + numlumps * 16, len(blob)))
    seen = {}
    for i in range(numlumps):
        off = infotableofs + i * 16
        pos, size, raw = struct.unpack("<ii8s", blob[off:off + 16])
        name = raw.rstrip(b"\0").decode("ascii")
        seen[name] = (pos, size)
        if size and (pos < 12 or pos + size > infotableofs):
            bad.append("lump %s runs from %d to %d, outside the body" % (name, pos, pos + size))
    for name, width in (("VERTEXES", VERTEX_BYTES), ("LINEDEFS", LINEDEF_BYTES),
                        ("SIDEDEFS", SIDEDEF_BYTES), ("SECTORS", SECTOR_BYTES),
                        ("THINGS", THING_BYTES)):
        if name not in seen:
            bad.append("%s is missing" % name)
            continue
        size = seen[name][1]
        if size % width:
            bad.append("%s is %d bytes, not a whole number of %d-byte records"
                       % (name, size, width))
    if "VERTEXES" in seen and seen["VERTEXES"][1] // VERTEX_BYTES != len(VERTEXES):
        bad.append("VERTEXES holds %d records and this script declares %d"
                   % (seen["VERTEXES"][1] // VERTEX_BYTES, len(VERTEXES)))
    # Every linedef's sector indices must exist, which is the one error that renders as a crash
    # rather than as a wrong picture.
    if "LINEDEFS" in seen and "SIDEDEFS" in seen:
        nsides = seen["SIDEDEFS"][1] // SIDEDEF_BYTES
        pos, size = seen["LINEDEFS"]
        for i in range(size // LINEDEF_BYTES):
            off = pos + i * LINEDEF_BYTES
            v1, v2, flags, _, _, front, back = struct.unpack("<HHHHHHH",
                                                             blob[off:off + LINEDEF_BYTES])
            if max(v1, v2) >= len(VERTEXES):
                bad.append("linedef %d names vertex %d of %d" % (i, max(v1, v2), len(VERTEXES)))
            if front >= nsides:
                bad.append("linedef %d names front sidedef %d of %d" % (i, front, nsides))
            if back != NO_SIDEDEF and back >= nsides:
                bad.append("linedef %d names back sidedef %d of %d" % (i, back, nsides))
            if (back == NO_SIDEDEF) != bool(flags & ML_BLOCKING):
                bad.append("linedef %d is %s and %s blocking"
                           % (i, "one-sided" if back == NO_SIDEDEF else "two-sided",
                              "" if flags & ML_BLOCKING else "not"))
    if not any(t[3] == 1 for t in THINGS):
        bad.append("no thing of type 1, so the map has no player start")
    return bad


def main() -> int:
    ap = argparse.ArgumentParser(description="write src/share/webos1.wad")
    ap.add_argument("--check", action="store_true",
                    help="re-render and compare bytes instead of writing")
    args = ap.parse_args()

    blob = build()
    problems = verify(blob)
    if problems:
        for p in problems:
            sys.stderr.write("mkwad: %s\n" % p)
        return 1

    counts = ("%d vertexes, %d linedefs, %d sidedefs, %d sectors, %d things"
              % (len(VERTEXES), len(LINEDEFS),
                 len(sidedefs_and_linedefs()[0]) // SIDEDEF_BYTES, len(SECTORS), len(THINGS)))
    if args.check:
        if not OUT.exists():
            sys.stderr.write("mkwad: %s does not exist, so there is nothing to compare\n" % OUT)
            return 1
        have = OUT.read_bytes()
        if have != blob:
            sys.stderr.write("mkwad: %s is %d bytes and this script renders %d; run mkwad.py\n"
                             % (OUT, len(have), len(blob)))
            return 1
        print("mkwad: %s matches, %d bytes, %s" % (OUT.name, len(blob), counts))
        return 0

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(blob)
    print("mkwad: wrote %s, %d bytes, %s" % (OUT, len(blob), counts))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
