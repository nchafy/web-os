# Doom's automap

**Design, not implementation.** What `am_map.c` is, what this port already has, the one structural
mismatch between them, and what the work owes before it can be called done.

The subject is `src/bin/doom.mjs` §18, a new section. The governing practice is
`docs/PRACTICES.md` P21 — behaviour is transcribed from the real implementation, never invented —
and this document exists because the automap is the fourth Doom feature in a row where the parts
that fail are the parts someone made up.

---

## 0. Why this is owed

The `map` row was deleted, and the deletion is recorded in four places. `src/bin/doom.mjs:7878-7884`
carries the reason in the code:

> `map` IS GONE AND WAS NEVER THERE. It carried `TAB` for the whole of M37 and no code path ever
> answered it — `applyAction` has no `map` case, so the press fell through every branch and was
> swallowed, while `src/doc/doom.txt` and §17's own page both advertised an automap. … **OWED:
> `am_map.c`**

`src/doc/doom.txt:271` says the same to a reader, `MILESTONES.md:71` lists the automap first under
"Still absent", and `docs/CONSTRAINTS.md:7517-7524` still describes `map`/Tab as a live fixed row,
which is now stale against the code and is corrected by this work.

A reader found the dead row by asking what it was for. That is the standard this feature is measured
against: not whether a press is accepted, but whether what a reader is told exists can be seen.

---

## 1. The source, pinned

Every figure below is transcribed from these files, read in full. Addresses are pinned to a commit,
never to `master`.

| File | Address |
|---|---|
| `am_map.c` (1,349 lines) | [id-Software/DOOM@4eb368a `linuxdoom-1.10/am_map.c`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/am_map.c) |
| `am_map.h` | [same tree, `am_map.h`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/am_map.h) |
| `doomdata.h` (the `ML_*` flags) | [same tree, `doomdata.h#L105-L136`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/doomdata.h#L105-L136) |
| `r_segs.c` (the one `ML_MAPPED` write) | [same tree, `r_segs.c#L394-L399`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/r_segs.c#L394-L399) |
| `r_bsp.c` (who calls `R_StoreWallRange`) | [same tree, `r_bsp.c`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/r_bsp.c) |
| `m_fixed.c` (`FixedMul` rounding) | [same tree, `m_fixed.c#L44-L49`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/m_fixed.c#L44-L49) |
| Chocolate Doom, for the values with the UB removed | [chocolate-doom@19ab27d, its own `src/doom/`](https://github.com/chocolate-doom/chocolate-doom/blob/19ab27d1c1e7e62b2c28de77c8e0d610a4e83878/src/doom/am_map.c) |
| Crispy Doom, for what a modern port adds | [crispy-doom@fddf439, its own `src/doom/`](https://github.com/fabiangreffrath/crispy-doom/blob/fddf439e2d427cfb52989a7c544dd50a040121c4/src/doom/am_map.c) |

Every bare path elsewhere in this document is this repository's. The two rows above are the only
foreign `src/` paths, and they are spelled as a directory inside the linked repository for that
reason.

**Chocolate's `AM_drawWalls`, `AM_clipMline`, `AM_drawFline`, `AM_drawLineCharacter`, `AM_rotate`,
`AM_drawGrid`, `AM_drawCrosshair`, `AM_Drawer`, every colour `#define` and both arrow tables are
unchanged from vanilla.** Chocolate is vanilla with the undefined behaviour removed, so it is the
reference for the values and vanilla is the reference for the intent comments. Crispy is read only
to know what is an addition rather than a transcription; none of its additions are in scope.

Three things the research corrected, each of which a port would otherwise have carried as fact:

- **`AM_drawFline` has no `I_Error` bounds guard.** The out-of-range check is a
  `fprintf(stderr, "fuck %d \r", fuck++)` followed by a plain `return`; the line is silently
  dropped. There is no `I_Error` in that function in vanilla, Chocolate, Crispy, or Chocolate's
  Heretic.
- **`MINSCALEMTOF`, `MAXSCALEMTOF`, `MAPBITS`, `FRACTOMAPBITS` and `MAPPLAYERRADIUS` do not exist
  in vanilla.** The zoom limits are runtime variables computed in `AM_findMinMaxBoundaries`. The
  `MAP*` names are Crispy's 12-bit coordinate system and are not Doom.
- **There is no map rotation.** `AM_rotate` exists at `am_map.c:1172` but is called only from
  `AM_drawLineCharacter`, for the player arrow and the thing triangle. North is always up. Rotation
  is Crispy's `AM_rotatePoint`, and it is out of scope.

---

## 2. The one structural mismatch: fixed point against float

`am_map.c` is wall-to-wall `fixed_t`, `FixedMul`, `FixedDiv` and `<<FRACBITS`. This port has no
fixed-point layer at all: `src/bin/doom.mjs` carries map coordinates as plain JavaScript numbers
(`spawnPlayer`, doom.mjs:2428-2429) and the player angle as **radians as a float**
(doom.mjs:2431). `FRACBITS` and `FRACUNIT` appear only inside comments quoting the original; the one
live constant, `FIXED_ONE = 65536` (doom.mjs:8112), exists to *derive* per-tic speeds from Doom's
tables and is not a coordinate scale.

So the automap cannot be transcribed symbol for symbol. **P21 is satisfied by transcribing the
figures and re-deriving the mechanics, with the derivation written down** — not by picking scales
that look right. The whole of `am_map.c`'s scaling collapses to one float, and here is the algebra
that says so.

Vanilla's transforms (`am_map.c:118-123`):

```c
#define FTOM(x) FixedMul(((x)<<16),scale_ftom)
#define MTOF(x) (FixedMul((x),scale_mtof)>>16)
#define CXMTOF(x)  (f_x + MTOF((x)-m_x))
#define CYMTOF(y)  (f_y + (f_h - MTOF((y)-m_y)))
```

With a map coordinate `x` held as `u << 16` for `u` in map units, `MTOF(x)` is
`((u<<16) * scale_mtof >> 16) >> 16`, which is `u * scale_mtof / 65536`. Define

> **`mtof = scale_mtof / 65536`, in pixels per map unit.**

Every figure then reads directly, and every one is Doom's:

| Vanilla | `am_map.c` | Value | As `mtof` |
|---|---|---|---|
| `INITSCALEMTOF` | `(.2*FRACUNIT)` = 13107.2 | line 88 | **0.2** px/unit |
| `M_ZOOMIN` | `(int)(1.02*FRACUNIT)` = 66846 | line 94 | **×1.02** per tic |
| `M_ZOOMOUT` | `(int)(FRACUNIT/1.02)` = 64250 | line 97 | **÷1.02** per tic |
| `max_scale_mtof` | `FixedDiv(f_h<<FRACBITS, 2*PLAYERRADIUS)` | line 424 | **`f_h / 32`** = 168/32 = **5.25** |
| `min_scale_mtof` | `min(FixedDiv(f_w<<FRACBITS, max_w), …f_h…max_h)` | lines 419-423 | **`min(f_w/levelW, f_h/levelH)`** |
| `AM_LevelInit` scale | `FixedDiv(min_scale_mtof, (int)(0.7*FRACUNIT))` | line 553 | **`minMtof / 0.7`** |
| `F_PANINC` | `4` px/tic, "140 pixels in 1 second" | line 91 | **`4 / mtof`** units/tic |
| grid spacing | `MAPBLOCKUNITS<<FRACBITS` | `p_local.h:38` | **128 map units** |
| `PLAYERRADIUS` | `16*FRACUNIT` | `p_local.h:46` | **16 map units** |
| arrow `R` | `(8*PLAYERRADIUS)/7` | line 155 | **18.2857 map units** |

`scale_ftom` is the reciprocal and needs no separate variable: `FTOM(p)` is `p / mtof`.

**`MTOF` floors, and that is load-bearing.** `FixedMul` is
`((long long) a * (long long) b) >> FRACBITS` (`m_fixed.c:48`) — an arithmetic shift on a signed
value, which is floor division and not truncation toward zero. Doom map coordinates routinely go
negative, so `Math.trunc` would differ from `Math.floor` by one pixel across every endpoint at
negative `x` or `y`. The port MUST use `Math.floor` at the `MTOF` boundary.

That same flooring is what `AM_doFollowPlayer` (`am_map.c:760`) is built on: it snaps the window to
`FTOM(MTOF(plr->mo->x)) - m_w/2`, round-tripping through frame-buffer resolution on purpose. The
round trip quantises scrolling to whole pixels and is what stops the map shimmering as the player
walks. A float port that drops the round trip gets a map that jitters, and the jitter looks like a
rendering defect rather than a missing `floor`.

---

## 3. What the port already has, and the three things it has not

Read `readLevel` (doom.mjs:354-567) before writing anything: the field names are not Doom's.

| Doom | This port | Note |
|---|---|---|
| `lines[i].v1->x` | `level.vertX[line.v1]` | vertexes are two parallel `Int32Array`s, not objects; `line.v1` is an **index** |
| `lines[i].flags` | `line.flags` | same word, read from the WAD |
| `lines[i].special` | `line.special` | the teleporter test is `=== 39` |
| `lines[i].frontsector` | `level.sectors[level.sides[line.right].sector]` | three hops; `line.right`/`line.left` are **sidedef** indices, `-1` for absent |
| `lines[i].backsector` | `line.left < 0 ? null : level.sectors[level.sides[line.left].sector]` | the `!backsector` test becomes `line.left < 0` |
| `->floorheight` / `->ceilingheight` | `sector.floor` / `sector.ceil` | `ceil`, not `ceiling` |
| `plr->mo->x`, `->angle` | `player.x`, `player.angle` | angle in **radians**, increasing **left** (doom.mjs:8157) |
| `plr->powers[pw_allmap]` | `player.powers.allmap` | **already exists** — granted by thing type 2026 (doom.mjs:1868), listed in `INERT_POWERS` (doom.mjs:1900) and documented as having no counter because the map stays for the level |
| `screens[0]` / `fb` | `r.frame`, `Uint8Array(W*H)` | palette-indexed; `W = 320`, `H = 200` (doom.mjs:613-614) |
| `SCREENHEIGHT - 32` | `ST_Y = 168` (doom.mjs:6824) | the automap window is rows `0 .. ST_Y-1`, exactly what `dimView` already uses |

`player.powers.allmap` already being collected and already named as inert is the happiest finding
here: the computer-area-map branch of `AM_drawWalls` has a flag waiting for it.

**Three things do not exist and must be built.**

1. **No line drawer, and no pixel primitive of any kind.** There is no `drawLine`, no `hline`, no
   `fillRect`, no `putPixel`. The wall-column and visplane-span writers are inline closures inside
   `renderFrame` and are not callable. `AM_drawFline` is brought in whole.
2. **`ML_DONTDRAW` and `ML_MAPPED` are not defined.** The port defines `ML_TWOSIDED = 0x0004`
   (doom.mjs:625) and `ML_SECRET = 0x0020` (doom.mjs:2187), which match `doomdata.h`'s 4 and 32
   exactly. `ML_DONTDRAW = 128` and `ML_MAPPED = 256` (`doomdata.h:132,135`, verified) are appended
   to the same block, and `LINE_NEVERSEE` is vanilla's own alias for `ML_DONTDRAW` (`am_map.c:126`).
3. **Nothing records that a wall was seen.** No `line` object is mutated anywhere after it is built
   at doom.mjs:432-442.

---

## 4. Where "seen" is written, and why the obvious place is wrong

In Doom the automap's memory is a side effect of the 3D renderer. `grep ML_MAPPED` over
`linuxdoom-1.10/` returns three hits: the `#define`, the read in `AM_drawWalls`, and exactly one
write, in `R_StoreWallRange` (`r_segs.c:394-399`):

```c
    sidedef = curline->sidedef;
    linedef = curline->linedef;

    // mark the segment as visible for auto map
    linedef->flags |= ML_MAPPED;
```

`R_StoreWallRange` is reached only from inside the solid-range clipping — `R_ClipSolidWallSegment`
and `R_ClipPassWallSegment` call it once per *visible sub-range* (`r_bsp.c:123-164` and
`:214-237`). A wall that survives BSP traversal but is then entirely occluded by a nearer wall is
never stored, and so is never mapped.

This port has the same two-level structure. `addSeg(segIndex, frontSectorIndex)`
(doom.mjs:987) is `R_AddLine`: it does the facing test, the near-plane clip and the projection. The
inner closure `emit(xa, xb)` (doom.mjs:1065) is `R_StoreWallRange`, and it is called only from the
solid-range walk at doom.mjs:1196-1224.

> **`line.flags |= ML_MAPPED` goes in `emit`, not in `addSeg`.**

Putting it in `addSeg` would mark every wall the BSP reached, including walls completely hidden
behind a nearer one — so the automap would reveal geometry the player never saw, and would do it
silently, looking like a correct map of a room the player has not entered. This is a one-line
placement whose two options produce pictures that are both plausible, which is why it gets a named
control (§8, `mark-in-addseg`) rather than a comment.

Two consequences carried from vanilla:

- **Nothing is marked while the automap is up**, because `D_Display` skips `R_RenderPlayerView` when
  `automapactive` (`d_main.c:234-268`). The port inherits this for free by not calling `renderFrame`
  on an automap frame.
- **The flag lives in the live `lines[]` array and persists for the level.** `restartAt`
  (doom.mjs:9731) calls `readLevel` fresh and so rebuilds every `line` object, which resets
  `ML_MAPPED` for free. `retargetRenderer` (doom.mjs:9418) resets none of the automap's own state
  and gains a line for it.

---

## 5. The frame, and the two things that are easy to drop

`renderFrame` (doom.mjs:813) does three things on an automap frame's behalf that must not quietly go
missing when it is not called:

1. `r.frame.fill(0)` (doom.mjs:837) — replaced by `AM_clearFB(BACKGROUND)`, which in vanilla is
   `memset(fb, color, f_w*f_h)`, i.e. **rows `0 .. ST_Y-1` only**, not the whole frame.
2. `drawPlayerSprite` (doom.mjs:1589) — correctly gone. Vanilla draws no weapon over the automap.
3. `drawStatusBar` (doom.mjs:1591) — **must still happen.** `ST_Drawer` is called unconditionally in
   `D_Display`'s `GS_LEVEL` case and forces the bar on:
   `st_statusbaron = (!fullscreen) || automapactive` (`st_stuff.c:1108-1111`). That is the whole
   reason `finit_height` is `SCREENHEIGHT - 32`: the automap window stops above the bar so the bar
   can stay. The automap path calls `drawStatusBar(r, player, stats)` itself.

And one that belongs to this port rather than to Doom:

4. **`r.coverage` must be written.** `AM_clearFB` paints palette index 0, which is a *written*
   pixel, not a hole — the frame's coverage mask exists precisely because "index 0 means nothing was
   drawn" is the wrong reading, and doom.mjs:721-730 records that it was measured as 14,404 holes
   against a true 5,239 before the mask was added. An automap that fills 320×168 without touching
   `r.coverage` reports 53,760 holes to every gate that counts them. This is a harness-honesty
   defect, not a cosmetic one.

`drawMenu` stays last (doom.mjs:9991), matching `D_Display`'s order.

---

## 6. Where the keys hook in

Vanilla's event chain is `M_Responder` (menu) → `G_Responder` → `HU_Responder` → `ST_Responder` →
**`AM_Responder`** → the generic key-to-`ticcmd` translation (`d_main.c:161-177`,
`g_game.c:536-550`). The automap is the last named responder, which is why the menu shadows its
keys.

This port's loop already has the first link: `menuResponder(menu, ev, menuCtx)` at doom.mjs:9825,
with `if (seen.took) { … continue; }`. So:

> **`automapResponder(am, ev, …)` goes after `menuResponder` and before `handleKey`**
> (doom.mjs:9848), mirroring the vanilla order exactly.

It does **not** go in `applyAction`. `applyAction(world, player, action, run)` (doom.mjs:8149)
reaches no view state, and widening its signature for one case is the abstraction-with-a-flag that
`CLAUDE.md` §Code design refuses. A responder is also the shape the feature actually needs, because
the automap must *swallow* its keys while it is up, which a single `map` action cannot express.

**Two interactions that an invented version gets wrong, and both are transcribed:**

- **The automap does not pause the game.** Vanilla's `G_Ticker` runs `P_Ticker` under it; monsters
  move and doors tick while the map is open. §17's pause is this port's own deviation with a
  measured reason (a rebind prompt swallows the next key); that reason does not apply here, so
  `paused` is not set. A reader who opens the map is still in danger, as in Doom.
- **In follow mode the arrows still turn the player.** `AM_Responder` has
  `if (!followplayer) m_paninc.x = FTOM(F_PANINC); else rc = false;` (`am_map.c:629-654`) — the
  automap *declines* the arrow when following, so it falls through to movement. `followplayer`
  defaults to 1. A port that eats the arrows unconditionally takes turning away from the default
  mode, which is the opposite of what Doom does.

**The §14 hazard, stated before it is hit.** `holds` clears `down` only on a release that reaches
`releaseHold` (doom.mjs:7074). Vanilla forces `rc = false` on every key-up, so releases always fall
through — but presses are eaten. In non-follow mode that gives a press the automap took and a
release the game sees, and entering non-follow mode while already holding a turn key leaves the
player turning under a panning map. Vanilla has the mirror leak and it is worth naming rather than
copying blind: hold a pan key, press `f` to re-enable follow, and the key-up handler's
`if (!followplayer)` is false, so `m_paninc` is never zeroed and the map pans forever. This is the
shape of §17's "opening the menu must drop every held key", and it is the first thing a clause
should go at.

**Key table**, transcribed from `am_map.c:613-735`. Tab is both `AM_STARTKEY` and `AM_ENDKEY`, which
is how it toggles. `KEY_TOKENS.TAB` already exists (doom.mjs:7820) and `tokenOf` already returns it
(doom.mjs:7838), so no ABI or token work is needed.

| Key | Macro | Effect |
|---|---|---|
| Tab | `AM_STARTKEY` / `AM_ENDKEY` | start when inactive; stop when active |
| arrows | `AM_PAN*KEY` | pan by `FTOM(F_PANINC)` when not following; **declined** when following |
| `=` / `-` | `AM_ZOOMIN/OUTKEY` | set the zoom multipliers; cleared on key-up |
| `0` | `AM_GOBIGKEY` | toggle `bigstate`: save scale and zoom all the way out, or restore |
| `f` | `AM_FOLLOWKEY` | toggle follow, invalidate `f_oldloc`, message |
| `g` | `AM_GRIDKEY` | toggle grid, message |
| `m` | `AM_MARKKEY` | `AM_addMark`, message naming the slot **before** the advance |
| `c` | `AM_CLEARMARKKEY` | clear marks, message |

The messages are `d_englsh.h:326-333` verbatim: `Follow Mode ON` / `OFF`, `Grid ON` / `OFF`,
`Marked Spot`, `All Marks Cleared`. They go through `tell(...)` (doom.mjs:9677), which is
`plr->message`, and they are suppressible by the messages setting exactly as every other message is.

The bindings become a `map` row in `DEFAULT_BINDS` (doom.mjs:7886), `BIND_LABELS` (:8794),
`CONTROL_PAGE_ROWS` (:8818) and `CONFIG_KEY_ROWS` (:9256) — **the row goes back only when the code
is in**, which is what doom.mjs:7884 says and what makes this feature the repair of constraint 393
rather than a second instance of it.

---

## 7. The parts, in transcription order

`AM_Drawer` (`am_map.c:1332`) is the frame, and its order matters — marks paint over everything:

```
AM_clearFB(BACKGROUND) → AM_drawGrid (if grid) → AM_drawWalls → AM_drawPlayers
  → AM_drawThings (if cheating == 2) → AM_drawCrosshair → AM_drawMarks
```

Everything funnels through `AM_drawMline` (`am_map.c:1055`), which is
`if (AM_clipMline(ml, &fl)) AM_drawFline(&fl, color);`. One clip, one drawer, one entry point.

**`AM_clipMline`** (`am_map.c:846-971`) is Cohen–Sutherland with `LEFT=1, RIGHT=2, BOTTOM=4, TOP=8`.
Two details a port gets wrong: it uses **two outcode conventions in one function** — the trivial
reject tests map coords with y up (`ml->a.y > m_y2` ⇒ `TOP`), while `DOOUTCODE` tests pixel coords
with y down (`my < 0` ⇒ `TOP`) — and the clip bounds are **asymmetric**, `TOP` to `y = 0` and `LEFT`
to `x = 0` but `BOTTOM` to `f_h-1` and `RIGHT` to `f_w-1`, which is self-consistent with
`DOOUTCODE`'s `>=` tests. `DOOUTCODE` is an unbraced multi-statement macro and becomes a function
here.

**`AM_drawFline`** (`am_map.c:974-1049`) is the doubled-delta integer Bresenham: `ax = 2|dx|`,
`ay = 2|dy|`, error seeded `ay - ax/2` on the x-major branch and `ax - ay/2` on the y-major one, two
branches plus `sx`/`sy` covering all eight octants, and the endpoint test placed *after* the plot so
both endpoints always draw. `PUTDOT` is `fb[(yy)*f_w+(xx)]=(cc)`; note the stride is the **window**
width, which is 320 here too, so it coincides with the frame pitch — but it coincides, it is not the
same thing, and a comment should say so.

**`AM_drawWalls`** (`am_map.c:1117-1165`) walks **linedefs, not segs**, and its conditional chain is
the feature. Order is the whole of it:

| # | Condition | Colour | Index |
|---|---|---|---|
| gate | `cheating \|\| (flags & ML_MAPPED)`, else fall to row 8 | — | — |
| 0 | `(flags & ML_DONTDRAW) && !cheating` | `continue` | — |
| 1 | `!backsector` | `WALLCOLORS` | 176 |
| 2 | `special == 39` (teleporter) | `WALLCOLORS+WALLRANGE/2` — **no `lightlev`**, unlike every other row | 184 |
| 3 | `flags & ML_SECRET` | `SECRETWALLCOLORS` or `WALLCOLORS` | 176 either way |
| 4 | `backsector->floorheight != frontsector->floorheight` | `FDWALLCOLORS` | 64 |
| 5 | `backsector->ceilingheight != frontsector->ceilingheight` | `CDWALLCOLORS` | 231 |
| 6 | `cheating` | `TSWALLCOLORS` | 96 |
| 7 | else | **not drawn** — falls off the end of the chain | — |
| 8 | gate false, `powers[pw_allmap]`, `!(flags & ML_DONTDRAW)` | literal **`GRAYS+3`**, not a `*COLORS` macro | 99 |

Three transcription traps in that table. `ML_SECRET` is tested **before** the height comparisons,
which is what makes a secret door render as a plain one-sided-looking wall — reorder it and secret
doors become visible as doors, which is the opposite of the flag's purpose. `SECRETWALLCOLORS` is
`#define`d as `WALLCOLORS`, so rows 3 and 3′ paint the same value and the `cheating` test there is
cosmetically dead in vanilla; it is transcribed as dead rather than "fixed". And row 8 is a separate
`else if` on the outer gate, so the computer map supplies only lines the player has *not* seen, and
still honours `ML_DONTDRAW`.

**`AM_drawLineCharacter`** (`am_map.c:1191`) scales when `scale != 0`, rotates when `angle != 0`,
translates, then draws. `AM_drawPlayers` passes `scale = 0` because `player_arrow`'s `R` is already
`(8*PLAYERRADIUS)/7` = 18.2857 map units; `AM_drawThings` passes `16<<FRACBITS` because
`thintriangle_guy`'s `R` is `FRACUNIT` = 1 unit. The seven `player_arrow` entries and the sixteen
`cheat_player_arrow` entries are transcribed verbatim as data. `triangle_guy` — the equilateral one
— is defined and never used in vanilla, and is not carried: dead data is still dead.

The rotation is the one place the port's radians are an advantage rather than a mismatch.
`AM_rotate` uses `finecosine`/`finesine` indexed by a BAM angle; `player.angle` is already radians,
so `Math.cos`/`Math.sin` is the same function, and the port already does exactly this in
`applyAction` (doom.mjs:8182) and `renderFrame` (doom.mjs:816-817).

**`AM_drawCrosshair`** is `fb[(f_w*(f_h+1))/2] = color; // single point for now`. For
`f_w = 320, f_h = 168` that index is 27040 — row 84, column 160. Transcribed as the one pixel it is.

---

## 8. The colours, measured against the palette this port actually ships

`am_map.c`'s colours are `PLAYPAL` indices derived from id's palette. **This port ships a
Freedoom-derived WAD**, and an index named `REDS` is only red if that index is red in *this*
palette. Assuming it would have been the kind of guess P21 exists to stop, so it was measured.

`node bench/m37-doom/mapfacts.mjs`, reading `PLAYPAL` out of each WAD's directory and computing
WCAG relative luminance per index:

| Macro | Index | RGB | vs `BACKGROUND` |
|---|---|---|---|
| `BACKGROUND` = `BLACK` | 0 | `(0, 0, 0)` | 1.00:1 |
| `YOURCOLORS` = `WHITE` | 209 | `(255, 235, 219)` | 18.16:1 |
| `WALLCOLORS` = `REDS` | 176 | `(255, 0, 0)` | 5.25:1 |
| teleporter = `REDS+8` | 184 | `(155, 0, 0)` | **2.39:1** |
| `FDWALLCOLORS` = `BROWNS` | 64 | `(191, 123, 75)` | 6.15:1 |
| `CDWALLCOLORS` = `YELLOWS` | 231 | `(255, 255, 0)` | 19.56:1 |
| `TSWALLCOLORS` = `GRAYS` | 96 | `(131, 131, 131)` | 5.54:1 |
| `THINGCOLORS` = `GREENS` | 112 | `(119, 255, 111)` | 16.32:1 |
| `GRIDCOLORS` = `GRAYS+8` | 104 | `(79, 79, 79)` | **2.56:1** |
| `allmap` = `GRAYS+3` | 99 | `(111, 111, 111)` | 4.18:1 |

**Freedoom's `PLAYPAL` is byte-identical to id's at every one of these indices**, so vanilla's
constants transcribe directly with no substitution. That is the finding; it was not safe to assume.

Two indices sit below WCAG's 4.5:1 against black — the teleporter red at 2.39:1 and the grid at
2.56:1 — and both are vanilla's own values. §17 already settled the policy for this and recorded
why: the floor is a measured separation and not a borrowed 4.5:1, because the ink is the IWAD's and
a borrowed floor would be met by changing Doom's colours. Both are recorded here with their numbers
rather than silently adjusted. The grid is off by default and `allmap` at 4.18:1 is the lowest
colour a reader meets without pressing `g`.

---

## 9. What the shipped WAD has not got

`AM_loadPics` caches `AMMNUM0`..`AMMNUM9` (`am_map.c:502`) for the mark digits. **The shipped WAD
carries none of them.**

`node bench/m37-doom/mapfacts.mjs`, over the WAD directory of each file:

| WAD | lumps | `AMMNUM*` |
|---|---|---|
| `src/share/doom/doom1.wad` (shipped) | 1,503 | **0** — the only `AM*` match is `AMMOA0`, an ammo sprite |
| `src/share/freedoom/freedoom1.wad` | 3,163 | 10, 527 B, every one 3×5 px |

`scripts/trimwad.mjs` sweeps `ST*` by prefix (`STATUS_PREFIX`, trimwad.mjs:79) and names seven
`M_*` lumps (`MENU_LUMPS`, :100). Nothing carries `AMMNUM*`. `blitPatch` answers zero for an absent
patch, so marks would draw nothing, and nothing would raise — **exactly the defect M37 already hit
with the menu's artwork**, where all 82 `M_*` lumps were dropped and the page would have been a
blank rectangle.

The fix is the one already in the file: an `AUTOMAP_LUMPS` table named rather than taken by prefix,
beside `MENU_LUMPS` and for the same reason, plus the assembly refusal that fires if one is missing.
The cost is small enough that deferring it would be the more expensive choice — `AMMNUM0`–`AMMNUM9`
are **527 B over 10 lumps**, measured above.

**And `AM_drawMarks` must deviate here, with the deviation named.** Vanilla hardcodes the patch size
and comments out the real reads (`am_map.c:1305`):

```c
	    w = 5; // because something's wrong with the wad, i guess
	    h = 6; // because something's wrong with the wad, i guess
	    // SHORT(marknums[i]->width);
	    // SHORT(marknums[i]->height);
```

That hardcode is a workaround for *id's* WAD. Freedoom's `AMMNUM*` are 3×5, measured above, so
transcribing `5`/`6` would misplace and misclip every mark against the art this port actually ships.
The port uses the commented-out reads — the patch's own `width`/`height` — and says in the code that
it is departing from vanilla, which value it departs from, and why. A workaround carried into a tree
where its reason is absent is a defect wearing a transcription's clothes.

---

## 10. What it owes: the gates and their controls

`MILESTONES.md`: a milestone is not done until its proof passes **and its negative control fails**.
Counts are not written here; `python3 scripts/check.py --list` prints them.

**`bench/m37-doom/map.mjs`** — the clause rig, under plain node, driving `run(env)` end to end
with scripted key records built from the ABI's own codec, over the **shipped** WAD. That last part
is half the point and it is why §9 above exists: `menu.mjs` set the precedent of running against
the shipped WAD precisely because that is what found the missing artwork.

**`bench/m37-doom/map-desktop.py`** — the real-Chrome gate, following `menu-desktop.py`. `doom`
typed at the real prompt, then Tab via `Input.dispatchKeyEvent`, with the reading taken from **the
surface** and not from a counter. The reading is two-sided, and the second side makes it a check:

> the view region (rows `0 .. ST_Y-1`) changes, **and the status-bar rows do not**.

`menu-desktop.py` paid for that lesson three times before it could say anything — `wins[0]` is the
desktop and not the terminal on a real boot, `.window canvas.surface` matches the shell's own
2560×1720 surface first, and a sample over the whole canvas includes four bands of `STBAR` and so
read 17 of 24 and looked like a partial dim. Those three are inherited, not rediscovered.

**Proposed negative controls**, each naming the reading it must move. A control that moves a counter
both worlds share proves nothing, which is the error §17 made five times.

| Tag | The break | Reading it must move |
|---|---|---|
| `mark-in-addseg` | set `ML_MAPPED` in `addSeg` (doom.mjs:987) instead of `emit` (:1065) | count of mapped lines after one frame facing a wall with geometry behind it — must **rise** |
| `mtof-truncates` | `Math.trunc` for `Math.floor` in `MTOF` | pixel x of a line endpoint at negative map x — must shift by 1 |
| `no-clip` | skip `AM_clipMline` | pixels written outside rows `0 .. ST_Y-1` — must become nonzero |
| `secret-after-heights` | move the `ML_SECRET` test below the height comparisons | the colour index of a known secret line — 176 must become 64 or 231 |
| `no-coverage` | stop writing `r.coverage` | the hole count — must jump by the window area |
| `follow-eats-arrows` | eat the arrows in follow mode too | the player's angle change over an automap frame — must fall to zero |
| `bar-not-redrawn` | skip `drawStatusBar` on the automap path | pixels in rows `ST_Y .. H-1` — must fall to zero |

Two readings must be **pictures and not counts**, because §17 shipped a page where every clause was
green and `drawMenu` returned 8,261 correctly placed pixels that a reader could not read:

- the wall-colour clauses assert the **palette index at a sampled pixel** on a known line, not the
  number of lines drawn;
- the desktop gate asserts the **per-region luma split** above, not that the surface changed.

**And one measurement the design does not have.** `AM_drawWalls` walks every linedef every frame.
Measured over the shipped WAD, that is 1,175 linedefs on E1M1 and **4,337 on E1M7**
(`node bench/m37-doom/mapfacts.mjs`), each one a clip plus a Bresenham walk. The 3D renderer
currently spends 2.37 ms of a 28 ms tic. Whether the automap fits is **not yet known and MUST be
measured before the work is called done**, not asserted from the fact that vanilla did it on a 486.
If it does not fit, vanilla's own answer is available and is not a new mechanism: the clip rejects
before the draw, so the cost scales with what is on screen rather than with the level.

---

## 11. Out of scope, and said so

Out, because it is Crispy's and not Doom's: map rotation (`AM_rotatePoint`), overlay mode,
antialiased lines (`AM_drawFline_Smooth`), the extended wall-colour table, keyed-door flashing,
interpolation, and the `iddst`/`iddkt`/`iddit` reveal cheats.

Out, because it is dead in vanilla: `AM_getIslope` (defined, never called), `triangle_guy`
(defined, never used), `AM_updateLightLev` (its call site in `AM_Ticker` is commented out, so
`lightlev` is permanently 0 and every `+lightlev` in the colour chain is `+0`), `leveljuststarted`,
and `cheatstate`. **`lightlev` is transcribed as a constant 0 with the reason beside it**, rather
than dropped from the expressions, because the next reader comparing this chain against `am_map.c`
needs to see where it went.

Out, because the port has nothing behind it: multiplayer (`AM_drawPlayers`' netgame branch, the
`their_colors[]` table, the `pw_invisibility` colour 246) and the `ST_Responder` coupling —
`AM_MSGENTERED`/`AM_MSGEXITED` exist to switch a status-bar state enum and force a refresh, and this
port's `drawStatusBar` redraws unconditionally so there is no state to switch.

**Deliberately deferred, and the row stays out of the bindings until it lands**: `AM_drawThings` and
the `IDDT` cheat. The cheat sequence is transcribable — `{0xb2, 0x26, 0x26, 0x2e, 0xff}` is
`SCRAMBLE("iddt")`, confirmed by applying `m_cheat.h`'s macro rather than by recall, and note
`SCRAMBLE` leaves bits 2 and 5 in place so the bytes MUST NOT be regenerated from a bit-reversal —
but `cheating` gates three separate branches of `AM_drawWalls` and a whole draw call, and it is
worth its own clauses rather than a corner of someone else's.

**The level name is not transcribed.** `HU_Drawer` draws `w_title` only when `automapactive`
(`hu_stuff.c:491`), from `mapnames[]` in `d_englsh.h`. Those are id's level names and the shipped
art is Freedoom's; printing "Hangar" over a Freedoom map would assert something false. The port
prints `level.name` — `E1M1` — and nothing more, which is the same asymmetry that
`src/share/doom/PROVENANCE.txt` already states in its own paragraph.

---

## 12. Shape of the work

Ordered so that each step is checkable before the next depends on it. Estimates are for one
developer, and the §10 performance measurement can invalidate step 5.

1. **The flags and the mark.** `ML_DONTDRAW = 128`, `ML_MAPPED = 256`, `LINE_NEVERSEE`, and
   `line.flags |= ML_MAPPED` in `emit`. Gateable on its own: walk E1M1 and count mapped lines. Half
   a day, including the `mark-in-addseg` control.
2. **The primitives.** `AM_clipMline`, `AM_drawFline`, `AM_drawMline`, the `MTOF`/`FTOM`/`CXMTOF`/
   `CYMTOF` float transforms and the scale state. Pure functions over a frame; the densest clause
   surface and no interface yet. A day.
3. **The drawer.** `AM_clearFB`, `AM_drawWalls` with the full chain, `AM_drawLineCharacter`,
   `AM_drawPlayers`, `AM_drawCrosshair`, `AM_Drawer`'s order, `drawStatusBar` and `r.coverage`.
   A day.
4. **The responder and the loop.** `automapResponder` after `menuResponder`, `AM_Ticker`, follow,
   zoom, pan, `0`, `g`, the messages, the `map` row restored across all four tables and the config
   round trip. The §6 hazard lives here. A day.
5. **The grid, the marks and the WAD.** `AM_drawGrid`, `AUTOMAP_LUMPS` in `trimwad.mjs` with its
   refusal, `AM_drawMarks` with the named size deviation. Half a day.
6. **The desktop gate and the performance measurement.** `map-desktop.py`, the per-frame cost on
   E1M7, and a critic. Half a day.

**Where it lands.** Appended to `MILESTONES.md`'s M37 row as a dated paragraph, following the
precedent of "Controls and pickups, 2026-12-14" and "A pause menu, 2026-12-16" — the automap is the
same shape of work on the same subject, and a new milestone row would split M37's record of Doom
across two places. New constraints append from **461**; the highest in `docs/CONSTRAINTS.md` is 460.
`docs/CONSTRAINTS.md:7517-7524` is corrected on the way, since it describes the `map` row as live.
`src/doc/doom.txt:271`'s "There is no automap" paragraph is replaced, and the "Still absent" list in
both the manual and `MILESTONES.md` loses its first entry.

Per `~/.claude/rules/adversarial-review.md`, the change goes to a critic before it is reported done,
briefed on the artifact and these acceptance criteria and **not** on the conclusion. §17's own
record is the argument for it: a critic found eleven further defects there and every one was real.
