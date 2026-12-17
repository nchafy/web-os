// Derive the shipped IWAD from the full Freedoom one: episode 1, and the art episode 1 names.
//
// It imports the decoders from `src/bin/doom.mjs`, which imports `/src/abi.mjs` as a program must,
// so node needs the loader that resolves a server-absolute path:
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs scripts/trimwad.mjs
//                                       write src/share/doom/doom1.wad
//   ... scripts/trimwad.mjs --check      re-derive and compare bytes; the drift gate
//   ... scripts/trimwad.mjs --report     what is kept and why, without writing
//
// Why this is `.mjs` in an otherwise all-PYTHON `scripts/`. The trimmer has to agree with the
// engine about what a map needs, and "what a map needs" is a texture RECIPE (a list of patches with
// origins), a marker run (`S_START`..`S_END` is the only thing separating a sprite from a flat that
// shares its name) and a sprite frame table parsed out of eight-character lump names. A Python copy
// of those three would be a second definition of the formats `src/bin/doom.mjs` already owns, and
// they are precisely the decoders that fail silently into a plausible picture -- a trimmer that
// disagreed with the engine would drop art the engine then asks for, and the symptom would be a
// missing wall rather than an error. So it imports the engine's own decoders.
//
// Why the product does not ship the whole IWAD. `/usr` is an EAGER provider mount: every object is
// fetched before the desktop paints, and the mount is the boot gate. The full Freedoom IWAD is
// 28.80 MB against the rest of `/usr`'s 1.62 MB, so shipping it would make the operating system a
// rounding error on its own game data. Episode 1 is 6.99 MB.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  parseWad, lumpByName, lumpBytes, namesBetween, readLevel, readTextureDirectory,
  readSpriteDefs, THING_SPRITES, THING_MARKERS,
} from "../src/bin/doom.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SOURCE = path.join(REPO, "src", "share", "freedoom", "freedoom1.wad");
const DEST = path.join(REPO, "src", "share", "doom", "doom1.wad");

/** The nine maps of Knee-Deep in the Dead, which is what episode 1 means. */
const MAPS = Object.freeze([
  "E1M1", "E1M2", "E1M3", "E1M4", "E1M5", "E1M6", "E1M7", "E1M8", "E1M9",
]);

/** A map's own lumps, in the order a map lump run carries them. */
const MAP_LUMPS = Object.freeze([
  "THINGS", "LINEDEFS", "SIDEDEFS", "VERTEXES", "SEGS", "SSECTORS", "NODES", "SECTORS",
  "REJECT", "BLOCKMAP",
]);

/**
 * The art a player carries rather than one a map places: the weapon in hand, its muzzle flash, the
 * puff a bullet makes, blood, a rocket in flight and the two teleport fogs.
 *
 * These are kept BY NAME and not discovered, because nothing in a map file mentions them -- a
 * shotgun is not a thing placed in E1M1, it is what the player is holding. A trimmer that kept only
 * what the maps name produces a WAD in which the game is unarmed.
 */
const CARRIED_SPRITES = Object.freeze([
  "PLAY", "PUNG", "PISG", "PISF", "SHTG", "SHTF", "CHGG", "CHGF", "MISG", "MISF",
  "PLSG", "PLSF", "BFGG", "BFGF", "SAWG", "PUFF", "BLUD", "MISL", "PLSS", "PLSE",
  "BFS1", "BFE1", "BFE2", "TFOG", "IFOG", "BAL1", "BAL2", "BAL7", "APLS", "APBX", "MANF",
  /* A barrel's EXPLOSION. `BAR1` is discovered, because a map places barrels; `BEXP` is the death
   * run's own sprite and no map mentions it, so the shipped WAD had the barrel and not its blast
   * (415). The same shape as `MISL` two rows up: a sprite reached only through a state chain. */
  "BEXP",
]);

/** The lumps the engine looks up by name and would refuse to start without. */
const GLOBAL_LUMPS = Object.freeze(["PLAYPAL", "COLORMAP", "PNAMES", "TEXTURE1", "TEXTURE2"]);

/**
 * The status bar's artwork, by prefix.
 *
 * `ST*` is the whole interface: the bar itself, the big and small digit fonts, the percent sign,
 * the minus, the ARMS panel, the key icons and every frame of the face. None of it is a map thing
 * and none of it is in a sprite run, so a trim keyed on what the maps PLACE drops all of it -- the
 * first version of this script did, and the symptom was a status bar that could only be text. A
 * prefix rather than a list because the face alone is about forty lumps and naming them
 * individually is a second copy of `st_stuff.c`'s own table.
 */
const STATUS_PREFIX = "ST";

/**
 * The menu's artwork, NAMED rather than taken by prefix, which is the opposite of the rule above.
 *
 * `ST*` is swept by prefix because `st_stuff.c` builds its own names with `sprintf` -- the face
 * alone is about forty lumps -- so a list there would be a second copy of a GENERATED set. The
 * menu's patch names are a literal table in `m_menu.c`, and this is that table's intersection with
 * what `src/bin/doom.mjs` actually draws. A blanket `M_` prefix would also carry the fifty-odd
 * Boom and Crispy rows Freedoom ships (`M_KEYBND`, `M_CRISPY`, `M_SERIAL` ...), which no code here
 * can reach: artwork for a menu that does not exist is this repository's live-looking control in
 * byte form.
 *
 * It is ONLY the artwork that has no text equivalent. Every WORD the menu draws goes through
 * `hu_font`, which the `ST*` sweep above already carries as `STCFN033` to `STCFN095`, so there is
 * one text renderer and no patch-per-item table to keep in step with the items.
 */
const MENU_LUMPS = Object.freeze([
  // `M_DrawMainMenu`'s title, and `M_Drawer`'s cursor in both of its blink frames.
  "M_DOOM", "M_SKULL1", "M_SKULL2",
  // `M_DrawThermo`: the slider's left cap, its repeated cell, its right cap, and the dot.
  "M_THERML", "M_THERMM", "M_THERMR", "M_THERMO",
]);

function derive(wad) {
  const texdir = readTextureDirectory(wad);
  const spriteRun = namesBetween(wad, "S_START", "S_END");
  const flatRun = namesBetween(wad, "F_START", "F_END");

  const wantTex = new Set();
  const wantFlat = new Set();
  const wantSprite = new Set(CARRIED_SPRITES);
  for (const m of MAPS) {
    const lvl = readLevel(wad, m);
    for (const s of lvl.sectors) {
      if (s.floorPic) wantFlat.add(s.floorPic);
      if (s.ceilPic) wantFlat.add(s.ceilPic);
    }
    for (const s of lvl.sides) {
      for (const t of [s.upper, s.lower, s.middle]) if (t && t !== "-") wantTex.add(t);
    }
    for (const th of lvl.things) {
      if (THING_MARKERS.has(th.type)) continue;
      const info = THING_SPRITES[th.type];
      if (info) wantSprite.add(info.s);
    }
  }
  // The sky is named by the episode and not by any sector: `F_SKY1` is a flat name used as a
  // marker, and the picture behind it is a wall texture called SKY1. A trimmer keeping only what
  // sectors name drops it and the sky renders as nothing.
  wantTex.add("SKY1");
  wantFlat.delete("F_SKY1");

  // Every patch those textures are composed of. A texture is a recipe, so this cannot be done by
  // name: `STARTAN3` is not a lump.
  const wantPatch = new Set();
  const unresolved = [];
  for (const t of wantTex) {
    const def = texdir.defs.get(t);
    if (!def) { unresolved.push(t); continue; }
    for (const p of def.patches) {
      const name = texdir.pnames[p.patch];
      if (name) wantPatch.add(name);
    }
  }

  const picked = [];
  const pick = (name, bytes) => picked.push({ name, bytes });
  const byName = (name) => {
    const b = lumpByName(wad, name);
    return b === null || b === undefined ? null : b;
  };

  for (const n of GLOBAL_LUMPS) {
    const b = byName(n);
    // PNAMES, TEXTURE1 and TEXTURE2 are kept VERBATIM and not trimmed. TEXTURE1 addresses patches
    // by their index into PNAMES, so dropping an unused name renumbers every recipe after it.
    if (b) pick(n, b);
  }

  /* The status bar's art, taken by prefix from the directory rather than named.
   *
   * These sit OUTSIDE the sprite and flat marker runs, which is why neither of those sweeps found
   * them, and they are not patches in `PNAMES` either -- `st_stuff.c` looks each up by name. The
   * count is reported so a reader can see the bar arrived: zero here is a tree that will fall back
   * to a text status line with nothing raised. */
  let statusLumps = 0;
  for (const l of wad.lumps) {
    if (!l.name.startsWith(STATUS_PREFIX)) continue;
    if (l.size <= 0) continue;
    const at = wad.lumps.indexOf(l);
    pick(l.name, lumpBytes(wad, at));
    statusLumps += 1;
  }

  /* The menu's art, by name. `missingMenu` is reported rather than skipped: a lump named here and
   * absent from the source is a menu that draws nothing where its title or its cursor should be,
   * and `blitPatch` answers zero for a null patch, so the failure is a blank rectangle and not an
   * error. The assembly refuses on it below. */
  const missingMenu = [];
  for (const n of MENU_LUMPS) {
    const b = byName(n);
    if (b) pick(n, b); else missingMenu.push(n);
  }

  for (const m of MAPS) {
    const at = wad.lumps.findIndex((l) => l.name === m);
    if (at < 0) continue;
    pick(m, new Uint8Array(0));
    for (let k = 1; k <= MAP_LUMPS.length; k += 1) {
      const l = wad.lumps[at + k];
      if (!l || !MAP_LUMPS.includes(l.name)) break;
      pick(l.name, lumpBytes(wad, at + k));
    }
  }
  pick("S_START", new Uint8Array(0));
  for (const s of spriteRun) {
    if (wantSprite.has(s.name.slice(0, 4))) pick(s.name, lumpBytes(wad, s.index));
  }
  pick("S_END", new Uint8Array(0));
  pick("P_START", new Uint8Array(0));
  for (const p of wantPatch) {
    const b = byName(p);
    if (b) pick(p, b);
  }
  pick("P_END", new Uint8Array(0));
  pick("F_START", new Uint8Array(0));
  for (const f of flatRun) {
    if (wantFlat.has(f.name)) pick(f.name, lumpBytes(wad, f.index));
  }
  pick("F_END", new Uint8Array(0));

  return {
    picked,
    stats: {
      maps: MAPS.length,
      lumps: picked.length,
      textures: wantTex.size,
      patches: wantPatch.size,
      flats: wantFlat.size,
      sprites: wantSprite.size,
      status: statusLumps,
      menu: MENU_LUMPS.length - missingMenu.length,
      missingMenu,
      unresolvedTextures: unresolved,
    },
  };
}

/** The directory last, which is what `infotableofs` means. */
function assemble(picked) {
  let body = 12;
  for (const l of picked) body += l.bytes.length;
  const out = new Uint8Array(body + picked.length * 16);
  const dv = new DataView(out.buffer);
  out[0] = 0x49; out[1] = 0x57; out[2] = 0x41; out[3] = 0x44;   // "IWAD"
  dv.setInt32(4, picked.length, true);
  dv.setInt32(8, body, true);
  let at = 12;
  const places = [];
  for (const l of picked) {
    places.push({ pos: l.bytes.length ? at : 0, size: l.bytes.length, name: l.name });
    out.set(l.bytes, at);
    at += l.bytes.length;
  }
  let d = body;
  for (const p of places) {
    dv.setInt32(d, p.pos, true);
    dv.setInt32(d + 4, p.size, true);
    for (let i = 0; i < 8; i += 1) {
      out[d + 8 + i] = i < p.name.length ? p.name.charCodeAt(i) & 0x7F : 0;
    }
    d += 16;
  }
  return out;
}

const wad = parseWad(new Uint8Array(fs.readFileSync(SOURCE)));
const { picked, stats } = derive(wad);
const bytes = assemble(picked);

console.log(`source  ${path.relative(REPO, SOURCE)}  ${wad.count} lumps, `
  + `${(fs.statSync(SOURCE).size / 1048576).toFixed(2)} MB`);
console.log(`derived ${stats.lumps} lumps, ${(bytes.length / 1048576).toFixed(2)} MB`);
console.log(`        ${stats.maps} maps, ${stats.textures} textures from ${stats.patches} patches, `
  + `${stats.flats} flats, ${stats.sprites} sprite names, `
  + `${stats.status} status-bar lumps, ${stats.menu} menu lumps`);
if (stats.status === 0) {
  console.error("REFUSED: no ST* lumps were found, so the status bar would have no artwork and "
    + "the program would fall back to a text line with nothing raised");
  process.exit(3);
}
if (stats.missingMenu.length) {
  console.error(`REFUSED: the source carries no ${stats.missingMenu.join(" ")}, so the menu would `
    + "draw a blank rectangle where its title, cursor or slider belongs -- blitPatch answers zero "
    + "for an absent patch and raises nothing");
  process.exit(3);
}
if (stats.unresolvedTextures.length) {
  console.log(`        textures a map names that the directory does not define: `
    + `${stats.unresolvedTextures.join(" ")}`);
}

if (process.argv.includes("--report")) process.exit(0);

if (process.argv.includes("--check")) {
  if (!fs.existsSync(DEST)) {
    console.log(`FAIL  ${path.relative(REPO, DEST)} is not there; run without --check`);
    process.exit(1);
  }
  const have = new Uint8Array(fs.readFileSync(DEST));
  if (have.length !== bytes.length) {
    console.log(`FAIL  ${path.relative(REPO, DEST)} is ${have.length} B, derived is `
      + `${bytes.length}`);
    process.exit(1);
  }
  for (let i = 0; i < bytes.length; i += 1) {
    if (have[i] !== bytes[i]) {
      console.log(`FAIL  ${path.relative(REPO, DEST)} differs from the derived bytes at ${i}`);
      process.exit(1);
    }
  }
  console.log(`ok    ${path.relative(REPO, DEST)} is byte-identical to the derived WAD`);
  process.exit(0);
}

fs.mkdirSync(path.dirname(DEST), { recursive: true });
fs.writeFileSync(DEST, bytes);
console.log(`wrote ${path.relative(REPO, DEST)}`);
