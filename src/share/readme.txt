web-os /usr/share

logo.rgba  the 16x16 logo as a DOBJ_BITMAP payload - [u32 w][u32 h] then RGBA8 rows,
           top row first - which is the one image format a display list can draw
           without a decoder.
logo.png   the same image as a real PNG.
logo.gif   the same image as a GIF.
logo.webp  the same image as a lossless WebP.
logo.jpg   the same image as a JPEG, which is LOSSY: its worst channel is 15 away
           from logo.rgba, so a check over it asserts a tolerance and never equality.
logo.svg   the same image as an SVG, and the one that does not decode. Both engines
           refuse createImageBitmap on it, so it is here as the shipped case of a
           format a program must refuse out loud.
readme.txt this file, which is what the TEXT format carries.

The command the five encodings were derived with, each file's size and sha256,
and the measured delta of each against logo.rgba, are in the repository at
src/share/PROVENANCE-images.txt. That file is NOT mounted here, deliberately:
every row of this directory is a row of USR_ENTRIES, and a file about how the
corpus was built is a fact about the repository and not about the system.
