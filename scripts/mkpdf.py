#!/usr/bin/env python3
"""Write `src/share/sample.pdf`, the one PDF this tree ships, and the drift gate over its bytes.

Why the file is derived and not committed as opaque bytes. `src/bin/pdfview.mjs` is scored against
this document, so what it contains is part of the measurement: a reader of `bench/pdf/probe.mjs`
has to be able to see that the document really does hold 3 pages, six rule-shaped items -- one
under the title and five under the table's rows -- and one unsupported curve, without opening
a binary. The figures here are the ones `bench/pdf/probe.mjs` asserts; three of them were
wrong in this docstring while the code and the probe agreed, which a critic found.
`scripts/mkicons.py` and `scripts/trimwad.mjs` are the precedent -- artwork and map data are their
script's output, and `--check` re-derives and compares.

What it deliberately exercises, one feature per page, because a sample that uses only the easy
subset cannot fail over the hard one:

  page 1  FlateDecode content, a standard-14 font, WinAnsiEncoding high bytes (the curly quotes and
          the em dash a word processor emits), a filled rule, and a TJ array with kerning offsets
  page 2  a table: a filled rectangle for the header band, five STROKED `m l S` segments as the
          rules under its rows, and a second font resource in the same page's dictionary
  page 3  a form XObject under its own /Matrix, a Bezier curve that this program counts and does
          not draw, and a 90-degree /Rotate

What it does not exercise, named so the gap is visible: a cross-reference STREAM, an object stream,
and a subset font with a ToUnicode CMap. Those three cannot be written by hand legibly, and
`bench/pdf/probe.mjs` builds them in memory instead -- a fixture in a probe is the right place for
a structure whose whole content is a byte table.

The bytes are deterministic: no date, no producer string carrying a version, and the xref offsets
are computed from the objects as written.
"""

import argparse
import pathlib
import sys
import zlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "share" / "sample.pdf"

#: Every number the sample's layout is made of, in points, so a probe can assert a position
#: against the figure that produced it rather than against one read off a rendering.
PAGE_W = 612
PAGE_H = 792
MARGIN = 72
TITLE_SIZE = 24
BODY_SIZE = 11
RULE_Y = PAGE_H - MARGIN - 34
RULE_H = 1.5

#: The high WinAnsi bytes the first page carries, as (byte, what a reader should see). None of the
#: three sits at that position in Latin-1, so they are the input half of `charsOf`'s WinAnsi table
#: -- and since the ASCII fold was removed (`markUnmapped` in `src/views/pdf.mjs`), what a reader
#: should see is the character itself and no longer an ASCII stand-in for it.
WINANSI_SAMPLES = ((0x93, "a left double quote"), (0x94, "a right one"), (0x97, "an em dash"))


def esc(text: str) -> bytes:
    """A literal string's bytes. Latin-1 because a PDF literal string is bytes and the font's
    encoding is what says what they mean; the escapes are the three the format reserves."""
    raw = text.encode("latin-1")
    out = bytearray()
    for b in raw:
        if b in (0x28, 0x29, 0x5C):
            out.append(0x5C)
        out.append(b)
    return bytes(out)


def page_one() -> bytes:
    """The first page's content stream, uncompressed. Compression happens in `obj_stream`."""
    quotes = "".join(chr(b) for b, _ in WINANSI_SAMPLES)
    lines = [
        b"BT /F1 %d Tf 1 0 0 1 %d %d Tm (%s) Tj ET"
        % (TITLE_SIZE, MARGIN, PAGE_H - MARGIN, esc("Reading a PDF in web-os")),
        # The rule under the title, as a filled rectangle thinner than RULE_MAX_PT, which is what
        # makes it arrive as a line rather than as a rectangle.
        b"0.15 0.33 0.52 rg %d %.1f %d %.1f re f"
        % (MARGIN, RULE_Y, PAGE_W - 2 * MARGIN, RULE_H),
        b"0 0 0 rg",
    ]
    body = [
        "This document is written by scripts/mkpdf.py and is the file bench/pdf/probe.mjs",
        "scores src/views/pdf.mjs against. Every figure in the probe comes from that script,",
        "never from a reading taken off this page.",
        "",
        "The glyphs on screen are this system's own. A PDF carries its letterforms as font",
        "programs, and a process here can rasterize none of them, so pdfview draws the words",
        "and the positions the document gives in Segoe UI or the mono stack. The words, the",
        "sizes and the places are the document's; the shapes are not.",
        "",
        f"Three WinAnsi bytes follow {quotes} and each should read as itself.",
    ]
    y = PAGE_H - MARGIN - 60
    for line in body:
        if line:
            lines.append(
                b"BT /F1 %d Tf 1 0 0 1 %d %d Tm (%s) Tj ET" % (BODY_SIZE, MARGIN, y, esc(line))
            )
        y -= 15
    # A TJ array with kerning offsets, which is how a justified line is written and the one form a
    # parser that reads only `Tj` silently gets wrong.
    lines.append(
        b"BT /F1 %d Tf 1 0 0 1 %d %d Tm [(Kerned) -400 (by) -400 (TJ) -1200 (offsets.)] TJ ET"
        % (BODY_SIZE, MARGIN, y - 15)
    )
    return b"\n".join(lines)


def page_two() -> bytes:
    """A table: a filled header band, one stroked rule under each of its five rows, and two
    fonts. Five and not four -- the loop writes one per row and `rows` has five."""
    top = PAGE_H - MARGIN
    rows = [
        ("Operator", "What it draws"),
        ("Tj TJ", "a run of text"),
        ("re f", "a filled rectangle"),
        ("m l S", "a straight line"),
        ("c v y", "a curve, which is counted"),
    ]
    lines = [
        b"BT /F2 %d Tf 1 0 0 1 %d %d Tm (%s) Tj ET"
        % (16, MARGIN, top, esc("What a page is made of")),
        # The header band: a rectangle tall enough to stay a rectangle.
        b"0.86 0.90 0.94 rg %d %d %d %d re f" % (MARGIN, top - 54, PAGE_W - 2 * MARGIN, 20),
        b"0 0 0 rg",
    ]
    y = top - 48
    for i, (left, right) in enumerate(rows):
        font = b"/F2" if i == 0 else b"/F1"
        lines.append(
            b"BT %s %d Tf 1 0 0 1 %d %d Tm (%s) Tj ET" % (font, BODY_SIZE, MARGIN + 6, y, esc(left))
        )
        lines.append(
            b"BT %s %d Tf 1 0 0 1 %d %d Tm (%s) Tj ET"
            % (font, BODY_SIZE, MARGIN + 150, y, esc(right))
        )
        y -= 20
        # A stroked horizontal segment under each row, which is the `m l S` path the table claims.
        lines.append(
            b"0.5 w 0.7 0.75 0.8 RG %d %d m %d %d l S" % (MARGIN, y + 14, PAGE_W - MARGIN, y + 14)
        )
    return b"\n".join(lines)


def page_three() -> bytes:
    """A form XObject, and a curve nothing here draws."""
    return b"\n".join([
        b"BT /F1 %d Tf 1 0 0 1 %d %d Tm (%s) Tj ET"
        % (14, MARGIN, PAGE_H - MARGIN, esc("A form, and a curve this program counts")),
        b"q 1 0 0 1 %d %d cm /Fm1 Do Q" % (MARGIN, 400),
        # One Bezier, filled. It is the whole reason `dropped.curves` has a non-zero expectation.
        b"0.8 0.2 0.2 rg",
        b"%d 300 m 200 380 300 220 400 300 c f" % MARGIN,
    ])


def form_one() -> bytes:
    """The form's own content, drawn under the form's /Matrix rather than the page's."""
    return b"\n".join([
        b"0.2 0.45 0.2 rg 0 0 120 40 re f",
        b"1 1 1 rg BT /F1 10 Tf 1 0 0 1 8 14 Tm (%s) Tj ET" % esc("inside a form XObject"),
    ])


class Writer:
    """The file, assembled object by object so the xref offsets are what was actually written."""

    def __init__(self) -> None:
        self.parts: list[bytes] = [b"%PDF-1.4\n"]
        # A binary comment on line 2 is what marks a file as binary for a transfer that might
        # otherwise translate its line endings. Every writer emits one.
        self.parts.append(b"%\xe2\xe3\xcf\xd3\n")
        self.offsets: dict[int, int] = {}
        self.at = sum(len(p) for p in self.parts)

    def obj(self, num: int, body: bytes) -> None:
        head = b"%d 0 obj\n" % num
        tail = b"\nendobj\n"
        self.offsets[num] = self.at
        chunk = head + body + tail
        self.parts.append(chunk)
        self.at += len(chunk)

    def stream(self, num: int, extra: bytes, data: bytes) -> None:
        """A FlateDecode stream. Level 9 and a fixed strategy, so two runs of this script on two
        machines produce the same bytes -- a drift gate over a non-deterministic compressor would
        fail for the compressor's reasons."""
        packed = zlib.compress(data, 9)
        dict_bytes = b"<< /Length %d /Filter /FlateDecode%s >>\n" % (len(packed), extra)
        self.obj(num, dict_bytes + b"stream\n" + packed + b"\nendstream")

    def finish(self, root: int, size: int) -> bytes:
        xref_at = self.at
        rows = [b"xref\n0 %d\n" % size, b"0000000000 65535 f \n"]
        for num in range(1, size):
            # `self.offsets[num]` AND NOT `.get(num, 0)`. A number below `/Size` that was never
            # written became an in-use row pointing at byte 0 -- the `%PDF` header -- so a future
            # edit that raises `size` without adding the object writes a table that silently points
            # at nothing, the reader falls through to its scan, and `probe.mjs`'s "raises no
            # warning" clause would likely still pass. A KeyError names the missing object instead.
            rows.append(b"%010d 00000 n \n" % self.offsets[num])
        trailer = b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
            size, root, xref_at,
        )
        return b"".join(self.parts + rows + [trailer])


def build() -> bytes:
    w = Writer()
    # 1 catalog, 2 page tree, 3-5 pages, 6-8 contents, 9 Helvetica, 10 Helvetica-Bold,
    # 11 the form.
    w.obj(1, b"<< /Type /Catalog /Pages 2 0 R >>")
    w.obj(2, b"<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] "
              b"/MediaBox [0 0 %d %d] >>" % (PAGE_W, PAGE_H))
    w.obj(3, b"<< /Type /Page /Parent 2 0 R /Contents 6 0 R "
              b"/Resources << /Font << /F1 9 0 R >> >> >>")
    w.obj(4, b"<< /Type /Page /Parent 2 0 R /Contents 7 0 R "
              b"/Resources << /Font << /F1 9 0 R /F2 10 0 R >> >> >>")
    # The rotation is on page 3 alone, so a reader can see the layout honour it on one page and
    # not on the others -- a document-wide rotation would be indistinguishable from none.
    w.obj(5, b"<< /Type /Page /Parent 2 0 R /Contents 8 0 R /Rotate 90 "
              b"/Resources << /Font << /F1 9 0 R >> /XObject << /Fm1 11 0 R >> >> >>")
    w.stream(6, b"", page_one())
    w.stream(7, b"", page_two())
    w.stream(8, b"", page_three())
    w.obj(9, b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica "
              b"/Encoding /WinAnsiEncoding >>")
    w.obj(10, b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold "
               b"/Encoding /WinAnsiEncoding >>")
    form = form_one()
    w.obj(11, b"<< /Type /XObject /Subtype /Form /BBox [0 0 120 40] "
               b"/Matrix [1 0 0 1 0 0] /Resources << /Font << /F1 9 0 R >> >> "
               b"/Length %d >>\nstream\n%s\nendstream" % (len(form), form))
    return w.finish(1, 12)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--check", action="store_true",
                    help="re-derive and compare bytes; write nothing")
    args = ap.parse_args()
    data = build()
    if args.check:
        if not OUT.exists():
            print(f"FAIL {OUT} does not exist; run this script without --check")
            return 1
        have = OUT.read_bytes()
        if have == data:
            print(f"ok {OUT.relative_to(ROOT)} is {len(data)} bytes "
                  "and is what this script derives")
            return 0
        print(f"FAIL {OUT.relative_to(ROOT)} is {len(have)} bytes, this script derives {len(data)}")
        return 1
    OUT.write_bytes(data)
    print(f"wrote {OUT.relative_to(ROOT)}, {len(data)} bytes, 3 pages")
    return 0


if __name__ == "__main__":
    sys.exit(main())
