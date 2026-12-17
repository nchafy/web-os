// What the shipped WAD and its maps say about an automap, before one is written.
//
//   node bench/m37-doom/mapfacts.mjs
//
// Three readings `docs/designs/doom-automap.md` cites, and nothing else. This is a measurement
// tool, not a gate: it prints numbers and never passes or fails, so it carries no clause and no
// control. The gate is `bench/m37-doom/map.mjs`, which does not exist yet.
//
// Why each reading is here rather than in the design as a literal: `docs/STYLE.md` requires a
// statistic to name what produced it so it can be re-run, and `docs/PRACTICES.md` P21 is the reason
// it matters here. Every one of these three numbers was going to be assumed, and two of the three
// would have been assumed wrongly.
//
//   1. The palette. `am_map.c`'s colours are PLAYPAL indices derived from id's palette, and this
//      port ships a Freedoom-derived WAD. An index named REDS is only red if that index is red in
//      THIS palette. It is -- Freedoom's PLAYPAL is byte-identical to id's at every automap index
//      -- but a transcription that assumed it would have been right by luck.
//   2. The mark digits. `AM_loadPics` caches AMMNUM0..AMMNUM9. The shipped WAD carries none of
//      them, and `blitPatch` answers zero for an absent patch, so marks would draw nothing with
//      nothing raised. This is M37's menu-artwork defect exactly.
//   3. The linedef counts. `AM_drawWalls` walks every linedef every frame. Whether that fits in a
//      28 ms tic beside a 2.37 ms renderer is a measurement, not an inference from vanilla having
//      run on a 486.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const SHIPPED = path.join(REPO, "src", "share", "doom", "doom1.wad");
const FREEDOOM = path.join(REPO, "src", "share", "freedoom", "freedoom1.wad");

/** The WAD directory as a flat list, in file order. Duplicates are kept: a map lump run repeats. */
function directory(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = b.readUInt32LE(4);
  const at = b.readUInt32LE(8);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const o = at + i * 16;
    out.push({
      name: b.toString("ascii", o + 8, o + 16).replace(/\0.*$/, ""),
      start: b.readUInt32LE(o),
      size: b.readUInt32LE(o + 4),
    });
  }
  return { b, lumps: out };
}

/**
 * WCAG 2.x relative luminance.
 *
 * The separation against the automap's own background is the figure §17 settled on for the menu,
 * and the reason is recorded there: the floor is a measured separation and not WCAG's 4.5:1,
 * because the ink is the IWAD's and a borrowed floor is met by changing Doom's colours.
 */
function luminance(r, g, b) {
  const channel = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Every index `am_map.c` can put on screen, with the macro that produces it and its line. */
const AUTOMAP_COLORS = Object.freeze([
  ["BACKGROUND = BLACK", 0, "am_map.c:68"],
  ["YOURCOLORS = WHITE", 209, "am_map.c:69"],
  ["WALLCOLORS = REDS", 176, "am_map.c:71"],
  ["teleporter = REDS+8", 184, "am_map.c:1140"],
  ["FDWALLCOLORS = BROWNS", 64, "am_map.c:75"],
  ["CDWALLCOLORS = YELLOWS", 231, "am_map.c:77"],
  ["TSWALLCOLORS = GRAYS", 96, "am_map.c:73"],
  ["THINGCOLORS = GREENS", 112, "am_map.c:79"],
  ["GRIDCOLORS = GRAYS+8", 104, "am_map.c:83"],
  ["allmap = GRAYS+3", 99, "am_map.c:1157"],
]);

function palette(tag, file) {
  const { b, lumps } = directory(new Uint8Array(fs.readFileSync(file)));
  const pal = lumps.find((l) => l.name === "PLAYPAL");
  if (!pal) {
    console.log(`${tag}: no PLAYPAL`);
    return null;
  }
  const rgbAt = (i) => [b[pal.start + i * 3], b[pal.start + i * 3 + 1], b[pal.start + i * 3 + 2]];
  const bgLum = luminance(...rgbAt(0));
  const rows = AUTOMAP_COLORS.map(([name, index, where]) => {
    const rgb = rgbAt(index);
    const lum = luminance(...rgb);
    const sep = (Math.max(lum, bgLum) + 0.05) / (Math.min(lum, bgLum) + 0.05);
    return { name, index, rgb, sep, where };
  });
  return rows;
}

function reportPalette() {
  console.log("== 1. the automap's palette indices, resolved against each WAD ==\n");
  const shipped = palette("shipped", SHIPPED);
  const freedoom = palette("freedoom", FREEDOOM);
  for (const row of shipped) {
    const other = freedoom.find((r) => r.index === row.index);
    const same = other && other.rgb.every((v, i) => v === row.rgb[i]);
    console.log(
      `${row.name.padEnd(23)} idx ${String(row.index).padStart(3)}`
      + `  rgb(${row.rgb.map((v) => String(v).padStart(3)).join(",")})`
      + `  vs background ${row.sep.toFixed(2)}:1`
      + `  ${same ? "" : "differs from Freedoom"}`);
  }
  const identical = shipped.every((row) => {
    const other = freedoom.find((r) => r.index === row.index);
    return other && other.rgb.every((v, i) => v === row.rgb[i]);
  });
  console.log(`\n  shipped and Freedoom agree at every automap index: ${identical}`);
  console.log("  (so `am_map.c`'s constants transcribe directly, with no substitution)");
}

function reportMarkPics() {
  console.log("\n== 2. AMMNUM0..AMMNUM9, which `AM_loadPics` caches (am_map.c:502) ==\n");
  for (const [tag, file] of [["shipped ", SHIPPED], ["freedoom", FREEDOOM]]) {
    const { b, lumps } = directory(new Uint8Array(fs.readFileSync(file)));
    const marks = lumps.filter((l) => /^AMMNUM[0-9]$/.test(l.name));
    const bytes = marks.reduce((n, l) => n + l.size, 0);
    // The patch header's own width and height, which `AM_drawMarks` reads in code it commented out.
    const shapes = [...new Set(marks.map(
      (l) => `${b.readUInt16LE(l.start)}x${b.readUInt16LE(l.start + 2)}`))];
    console.log(
      `${tag}  lumps=${String(lumps.length).padStart(4)}`
      + `  AMMNUM*=${marks.length}`
      + `  ${bytes} B`
      + `  ${shapes.length ? shapes.join(",") : "--"}`);
  }
  console.log("\n  `AM_drawMarks` hardcodes w=5 h=6 \"because something's wrong with the wad\".");
  console.log("  That hardcode is a workaround for id's WAD and misfits the art shipped here.");
}

function reportLinedefs() {
  console.log("\n== 3. linedefs per map, which `AM_drawWalls` walks in full every frame ==\n");
  const { lumps } = directory(new Uint8Array(fs.readFileSync(SHIPPED)));
  let worst = { name: "", lines: 0 };
  for (let i = 0; i < lumps.length; i += 1) {
    if (!/^E[0-9]M[0-9]$/.test(lumps[i].name)) continue;
    // A map's lumps follow its marker, in a fixed run; 10 is past the end of the longest run.
    const run = lumps.slice(i + 1, i + 11);
    const sizeOf = (name) => (run.find((l) => l.name === name) || { size: 0 }).size;
    const lines = sizeOf("LINEDEFS") / 14;
    const verts = sizeOf("VERTEXES") / 4;
    if (lines > worst.lines) worst = { name: lumps[i].name, lines };
    console.log(`${lumps[i].name}  linedefs=${String(lines).padStart(4)}  vertexes=${verts}`);
  }
  console.log(`\n  worst case: ${worst.name} at ${worst.lines} linedefs, each a clip plus a`);
  console.log("  Bresenham walk, against a 28 ms tic the renderer currently uses 2.37 ms of.");
}

reportPalette();
reportMarkPics();
reportLinedefs();
