# Doom's automap

**Design, not implementation.** What `am_map.c` is, what this port already has, the one structural
mismatch between them, and what the work owes before it can be called done.

The subject is `src/bin/doom.mjs` §18, a new section. The governing practice is
`docs/PRACTICES.md` P21 — behaviour is transcribed from the real implementation, never invented —
and this document exists because the automap is the fourth Doom feature in a row where the parts
that fail are the parts someone made up.

---

## 0. Why this is owed

The `map` row was deleted, and the deletion is recorded in four places. `src/bin/doom.mjs:7896-7902`
carries the reason in the code:

> `map` IS GONE AND WAS NEVER THERE. It carried `TAB` for the whole of M37 and no code path ever
> answered it — `applyAction` has no `map` case, so the press fell through every branch and was
> swallowed, while `src/doc/doom.txt` and §17's own page both advertised an automap. … **OWED:
> `am_map.c`**

`src/doc/doom.txt:285` says the same to a reader, `MILESTONES.md:71` lists the automap first under
"Still absent", and `docs/CONSTRAINTS.md:7528-7535` still describes `map`/Tab as a live fixed row,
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
| `doomdata.h` (the `ML_*` flags) | [same tree, `doomdata.h#L101-L135`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/doomdata.h#L101-L135) |
| `r_segs.c` (the one `ML_MAPPED` write) | [same tree, `r_segs.c#L394-L399`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/r_segs.c#L394-L399) |
| `r_bsp.c` (who calls `R_StoreWallRange`) | [same tree, `r_bsp.c`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/r_bsp.c) |
| `m_fixed.c` (`FixedMul` rounding) | [same tree, `m_fixed.c#L44-L49`](https://github.com/id-Software/DOOM/blob/4eb368a960647c8cc82d721d0183629ae10759d1/linuxdoom-1.10/m_fixed.c#L44-L49) |
| Chocolate Doom, for the values with the UB removed | [chocolate-doom@19ab27d, its own `src/doom/`](https://github.com/chocolate-doom/chocolate-doom/blob/19ab27d1c1e7e62b2c28de77c8e0d610a4e83878/src/doom/am_map.c) |
| Crispy Doom, for what a modern port adds | [crispy-doom@fddf439, its own `src/doom/`](https://github.com/fabiangreffrath/crispy-doom/blob/fddf439e2d427cfb52989a7c544dd50a040121c4/src/doom/am_map.c) |

Every bare path elsewhere in this document is this repository's. The two rows above are the only
foreign `src/` paths, and they are spelled as a directory inside the linked repository for that
reason.

**Chocolate's `AM_drawWalls`, `AM_drawCrosshair` and `AM_Drawer` are byte-identical to vanilla's**,
and its `AM_clipMline`, `AM_drawFline`, `AM_drawLineCharacter`, `AM_rotate`, `AM_drawGrid`, colour
`#define`s and arrow tables are unchanged *in every value and branch* while differing in
declarations: `AM_drawFline` has `DEH_fprintf` and `static int fuck = 0;` where vanilla has
`fprintf` and the pre-C99 `static fuck = 0;`, and `AM_clipMline` adds an unreachable
`else { tmp.x = 0; tmp.y = 0; }` to silence a maybe-uninitialised warning. Chocolate is vanilla with
the undefined behaviour removed, so it is the reference for the values and vanilla is the reference
for the intent comments. Crispy is read only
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
live constant, `FIXED_ONE = 65536` (doom.mjs:8130), exists to *derive* per-tic speeds from Doom's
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

| Vanilla | `am_map.c` | At | As `mtof` |
|---|---|---|---|
| `INITSCALEMTOF` | `(.2*FRACUNIT)` = 13107.2 | line 107 | 0.2 px/unit — **and it never reaches a frame; see below** |
| `M_ZOOMIN` | `(int)(1.02*FRACUNIT)` = 66846 | line 113 | **×1.02** per tic |
| `M_ZOOMOUT` | `(int)(FRACUNIT/1.02)` = 64250 | line 116 | **÷1.02** per tic |
| `max_scale_mtof` | `FixedDiv(f_h<<FRACBITS, 2*PLAYERRADIUS)` | line 421 | **`f_h / 32`** = 168/32 = **5.25** |
| `min_scale_mtof` | `min(FixedDiv(f_w<<FRACBITS, max_w), …f_h…max_h)` | lines 417-420 | **`min(f_w/levelW, f_h/levelH)`** |
| **the opening scale** | `FixedDiv(min_scale_mtof, (int)(0.7*FRACUNIT))` | line 548 | **`minMtof / 0.7`** |
| …and its clamp | `if (scale_mtof > max_scale_mtof) scale_mtof = min_scale_mtof;` | lines 549-550 | falls back to **min**, not max |
| `F_PANINC` | `4` px/tic, "140 pixels in 1 second" | line 110 | **`4 / mtof`** units/tic |
| grid spacing | `MAPBLOCKUNITS<<FRACBITS` | `p_local.h:38` | **128 map units** |
| `PLAYERRADIUS` | `16*FRACUNIT` | `p_local.h:46` | **16 map units** |
| arrow `R` | `(8*PLAYERRADIUS)/7` | line 160 | **18.2857 map units** |

`scale_ftom` is the reciprocal and needs no separate variable: `FTOM(p)` is `p / mtof`.

**`INITSCALEMTOF` is the opening scale that is not the opening scale, and a port that reads the
first row as the entry value gets the level wrong by a factor of three.** `scale_mtof` is
initialised to it at `am_map.c:275`, but `AM_Start` (`am_map.c:573-587`) calls `AM_LevelInit`
whenever `gamemap`/`gameepisode` differ from its `static lastlevel`/`lastepisode`, which on the
first open they always do — and `AM_LevelInit` overwrites `scale_mtof` at `am_map.c:548` before
`AM_initVariables` derives `m_w`/`m_h` from it. On E1M1, whose vertex bounding box is
x `[-704, 3248]` and y `[-1064, 2336]`, the real opening scale is
`min(320/3952, 168/3400) / 0.7` = **0.0706 px/unit**, covering 4533 × 2380 map units. Opening at
0.2 would cover 1600 × 840 and show a reader about a seventh of the area — the exact symptom the
divide-by-0.7 exists to prevent. The clamp's fallback to `min_scale_mtof` rather than
`max_scale_mtof` is a quirk no re-derivation will guess and MUST be transcribed.

**That memoisation is also the automap's lifetime.** `AM_LevelInit` runs once per level, so the
zoom, the pan and the marks survive closing the map and reopening it. A port that rebuilds the
scale on every Tab resets the reader's zoom each time they glance at the map, which is a different
feature.

**`MTOF` floors, and the one place it matters is not where it looks like it matters.** `FixedMul`
is `((long long) a * (long long) b) >> FRACBITS` (`m_fixed.c:48`) — an arithmetic shift on a signed
value, which is floor division and not truncation toward zero. The port MUST use `Math.floor` at
the `MTOF` boundary.

It is tempting to justify that by saying map coordinates go negative, and **that reason is wrong.**
`MTOF` is never applied to a raw coordinate on the drawing path: `CXMTOF(x)` is
`f_x + MTOF((x)-m_x)` and `CYMTOF(y)` is `f_y + (f_h - MTOF((y)-m_y))` (`am_map.c:122-123`), so for
any endpoint inside the window the argument lies in `[0, m_w]` and `floor` and `trunc` agree.
E1M1's leftmost vertex is x = -704; at the opening scale `m_x` is about -2970, so the argument is
+2266 and both roundings give the same pixel.

**The floor-sensitive site is `AM_doFollowPlayer`** (`am_map.c:760`), which applies `MTOF` to the
*raw* `plr->mo->x`: it snaps the window to `FTOM(MTOF(plr->mo->x)) - m_w/2`, round-tripping through
frame-buffer resolution on purpose. The player's x is negative over much of E1M1, so that is where
`trunc` shifts the whole window by a pixel. The round trip also quantises scrolling to whole pixels
and is what stops the map shimmering as the player walks; a float port that drops it gets a jitter
that looks like a rendering defect rather than a missing `floor`.

---

## 2a. The zoom and pan state machine

The scaling collapses to one float. **The state machine around it does not**, and six functions
carry behaviour that a reader meets in the first second of pressing a key. Each is transcribed.

**`AM_activateNewScale`** (`am_map.c:327-337`) is what makes zoom centre-preserving. It adds
`m_w/2`, recomputes `m_w = FTOM(f_w)` and `m_h = FTOM(f_h)`, then subtracts the new half:

```c
    m_x += m_w/2;  m_y += m_h/2;
    m_w = FTOM(f_w);  m_h = FTOM(f_h);
    m_x -= m_w/2;  m_y -= m_h/2;
    m_x2 = m_x + m_w;  m_y2 = m_y + m_h;
```

Without it the map magnifies about the window's lower-left corner, and on E1M1 the player slides
off the bottom-left inside a second instead of staying under the crosshair.

**`AM_changeWindowScale`** (`am_map.c:741-754`) applies the multiplier and clamps at **both** ends,
and the clamp is not a `min`/`max` on the number — it routes through two functions that re-centre:

```c
    scale_mtof = FixedMul(scale_mtof, mtof_zoommul);
    scale_ftom = FixedDiv(FRACUNIT, scale_mtof);
    if (scale_mtof < min_scale_mtof)       AM_minOutWindowScale();
    else if (scale_mtof > max_scale_mtof)  AM_maxOutWindowScale();
    else                                   AM_activateNewScale();
```

`AM_minOutWindowScale` (`:592`) and `AM_maxOutWindowScale` (`:602`) each pin the scale to the limit,
recompute the reciprocal and call `AM_activateNewScale`. Hold `-` for two seconds with no clamp and
E1M1 shrinks to a few pixels.

**`AM_changeWindowLoc`** (`am_map.c:429-452`) does two things beyond adding `m_paninc`, and the
first is easy to miss because it is about a different variable:

```c
    if (m_paninc.x || m_paninc.y) { followplayer = 0; f_oldloc.x = MAXINT; }
    m_x += m_paninc.x;  m_y += m_paninc.y;
    if (m_x + m_w/2 > max_x)      m_x = max_x - m_w/2;
    else if (m_x + m_w/2 < min_x) m_x = min_x - m_w/2;
```

So **panning turns follow mode off by itself** — without that, `AM_doFollowPlayer` snaps the window
back to the player on the next tic and the arrows appear dead — and **the pan is clamped so the
window centre stays inside the level's bounding box**, without which an arrow held in non-follow
mode pans into empty space for ever.

**`AM_initVariables`** (`am_map.c:458`) runs on every open, not every level: it sets
`automapactive`, zeroes the clock, the light level and `m_paninc`, sets both zoom multipliers to
`FRACUNIT`, derives `m_w`/`m_h` from the scale `AM_LevelInit` left, centres the window on the player
and calls `AM_changeWindowLoc`. The split between it and `AM_LevelInit` is the lifetime recorded in
§2: per-open state here, per-level state there.

**`AM_Ticker`** (`am_map.c:805`) is the whole per-tic update and it is four lines: return unless
active, `amclock++`, `AM_doFollowPlayer()` if following, `AM_changeWindowScale()` if
`ftom_zoommul != FRACUNIT`, `AM_changeWindowLoc()` if `m_paninc` is nonzero.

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
| `plr->mo->x`, `->angle` | `player.x`, `player.angle` | angle in **radians**, increasing **left** (doom.mjs:8175) |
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
   (doom.mjs:625) under §4's "Line flags that matter to the renderer" and `ML_SECRET = 0x0020`
   (doom.mjs:2187) under §6, 1,562 lines and two sections apart — so there is no one block to append
   to. `ML_DONTDRAW = 128` and `ML_MAPPED = 256` (`doomdata.h:132` and `:135`, verified) go **beside
   `ML_TWOSIDED` at doom.mjs:625**, because the renderer is what writes `ML_MAPPED` (§4) and the
   automap reads both; `LINE_NEVERSEE` is vanilla's own alias for `ML_DONTDRAW` (`am_map.c:126`).
   None of the port's `ML_*` constants is exported today, and a clause over the colour chain needs
   them, so the block gains `export`.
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
  (doom.mjs:9749) calls `readLevel` fresh and so rebuilds every `line` object, which resets
  `ML_MAPPED` for free. `retargetRenderer` (doom.mjs:9436) resets none of the automap's own state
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

And five more, which belong to this port rather than to Doom and which the automap path must take
over or the plan must waive by name:

4. **`r.coverage.fill(0)` (doom.mjs:863), then written.** `AM_clearFB` paints palette index 0, which
   is a *written* pixel and not a hole — the mask exists precisely because "index 0 means nothing
   was drawn" is the wrong reading, and doom.mjs:721-730 records it measuring 14,404 holes against a
   true 5,239 before the mask was added. The clear is as load-bearing as the write: coverage that is
   written but never cleared keeps the previous 3D frame's mask, so the hole count comes out
   **under**-reported, which is the direction a gate does not catch.
5. **`r.ceilClip.fill(-1)` and `r.floorClip.fill(H)`** (doom.mjs:864-865) and the `r.solid` sentinel
   reset (:867). The automap needs none of them, but the next 3D frame does, and leaving them stale
   across an automap frame is a defect that appears after the map is closed.
6. **`r.stats = stats`** (doom.mjs:836). Nothing off the `renderFrame` path builds a `stats` object,
   so the automap path passes `drawStatusBar(r, player, null)`. That works — `drawStatusBar` guards
   with `if (stats)` at doom.mjs:6970 — and saying so is better than naming a variable that is not
   in scope.

**And the loop does not currently tolerate skipping `renderFrame` at all.** `const st =
renderFrame(r, {…})` is at doom.mjs:9981 and `account.segs += st.segs` at :9978, followed by eight
more `st.*` reads through :9986, none of them guarded. The first automap frame throws
`TypeError: Cannot read properties of undefined (reading 'segs')`. §5's claim that the port
"inherits this for free" is true of the *marking* behaviour and false of the loop: the `st.*`
accounting needs a guard, or the automap branch needs to return a zeroed stats object. That is a
decision the implementation must make explicitly, and the zeroed object is the better one — a guard
at nine call sites is nine places to forget.

`drawMenu` stays last (doom.mjs:10009), matching `D_Display`'s order.

---

## 6. Where the keys hook in

Vanilla's event chain is `M_Responder` (menu) → `G_Responder` → `HU_Responder` → `ST_Responder` →
**`AM_Responder`** → the generic key-to-`ticcmd` translation (`d_main.c:161-177`,
`g_game.c:536-550`). The automap is the last named responder, which is why the menu shadows its
keys.

This port's loop already has the first link: `menuResponder(menu, ev, menuCtx)` at doom.mjs:9843,
with `if (seen.took) { … continue; }`. So:

> **`automapResponder(am, ev, …)` goes after `menuResponder` and before `handleKey`**
> (doom.mjs:9866), mirroring the vanilla order exactly.

It does **not** go in `applyAction`. `applyAction(world, player, action, run)` (doom.mjs:8167)
reaches no view state, and widening its signature for one case is the abstraction-with-a-flag that
`CLAUDE.md` §Code conventions refuses. A responder is also the shape the feature needs, because
the automap must *swallow* its keys while it is up, which a single `map` action cannot express.

**Two interactions that an invented version gets wrong, and both are transcribed:**

- **The automap does not pause the game.** Vanilla's `G_Ticker` runs `P_Ticker` under it; monsters
  move and doors tick while the map is open. §17's pause is this port's own deviation with a
  measured reason (a rebind prompt swallows the next key); that reason does not apply here, so
  `paused` is not set. A reader who opens the map is still in danger, as in Doom.

  **And in Doom they can shoot back, which at the bindings this design was written against they
  could not. That is now settled and the defaults have moved.** `AM_FOLLOWKEY` is `'f'`
  (`am_map.c:99`), and `fire` was `["f"]` — so transcribing the key table blind would have silently
  disarmed the player the moment the map opened, the exact opposite of the paragraph above. Vanilla
  has no collision because `key_fire` is RCTRL, `AM_Responder` returns false for it, and
  `gamekeydown[key_fire]` still raises `BT_ATTACK`.

  **RCTRL is not available here and the reason is not the keysym table**, which is worth stating
  because the keysym table is the obvious suspect and fixing it would not help. `bytesForKey`
  (`src/wm/terminal.mjs:26-36`) has already spent the Ctrl modifier: with it held, a one-character
  key becomes a C0 control byte — the source of Ctrl-C's 0x03 and what `ISIG` raises SIGINT on. So
  a fire on Ctrl turns `w` into byte 23 and `a` into byte 1, which `tokenOf` answers `""` for,
  while `,`, `.`, the digits and SPACE return null and never leave the page. Moving and shooting at
  once would work on the arrows alone, failing by doing nothing. C0 also collides with this
  program's own named tokens — `Ctrl-I` is byte 9 and reads as `TAB`, `Ctrl-[` is 27 and reads as
  `ESC` — and `MOD_TOKENS` already owns the string `CTRL`, so a keysym token of that name would
  collide with the namespace `isModToken` and `bindRefusal` read. Constraint 393 carries it.

  **The owner settled it (P23): fire is `SPACE`, use is `e`, and turning is the arrows and the
  mouse.** `DEFAULT_BINDS` (doom.mjs:7904) now reads `fire: ["SPACE"]`, `use: ["e"]`,
  `turnLeft: ["LEFT"]`, `turnRight: ["RIGHT"]`. SPACE is the one unspent key whose press actually
  arrives; `e` is where every game since has put use; the `q`/`e` turn aliases were this port's own
  addition and their removal returns turning to vanilla's own arrangement. **Nothing is left bound
  to nothing**, which is the whole of 393. That frees `f`, `g`, `m` and `c` — every letter
  `AM_Responder` wants — so the automap needs no further binding negotiation, and the seven
  automap keys `0 = - f g m c` stay out of `DEFAULT_BINDS` until `am_map.c` is in the tree.
- **In follow mode the arrows still turn the player.** `AM_Responder` has
  `if (!followplayer) m_paninc.x = FTOM(F_PANINC); else rc = false;` (`am_map.c:641-643`) — the
  automap *declines* the arrow when following, so it falls through to movement. `followplayer`
  defaults to 1. A port that eats the arrows unconditionally takes turning away from the default
  mode, which is the opposite of what Doom does.

**The §14 hazard, stated before it is hit.** `holds` clears `down` only on a release that reaches
`releaseHold` (doom.mjs:7074). Vanilla forces `rc = false` on every key-up, so releases always fall
through — but presses are eaten. In non-follow mode that gives a press the automap took and a
release the game sees, and entering non-follow mode while already holding a turn key leaves the
player turning under a panning map. Vanilla has a mirror leak, and it is **narrower than it first
looks**: hold a pan key, press `f` to re-enable follow, and the key-up handler's
`if (!followplayer)` is false so `m_paninc` is not zeroed — but `AM_changeWindowLoc` sets
`followplayer = 0` on the very next tic (`am_map.c:431-435`), so a release landing after that tic
does clear it. The map pans forever only if the release lands inside that one-tic window. Both
halves are the shape of §17's "opening the menu must drop every held key", and this is the first
thing a clause should go at.

**Key table**, transcribed from `am_map.c:613-735`. Tab is both `AM_STARTKEY` and `AM_ENDKEY`, which
is how it toggles. `KEY_TOKENS.TAB` already exists (doom.mjs:7838) and `tokenOf` already returns it
(doom.mjs:7856), so no ABI or token work is needed — **and the key does arrive**, which is worth an
address rather than an assumption: a surfaced window's `keydown` runs `bytesForKey`, which returns
byte 9 for Tab (`src/wm/terminal.mjs:41`), then calls `preventDefault` before delivering
(`src/wm/winhost.mjs:840-846`), so Tab reaches the process instead of moving focus out of the
window. `map-desktop.py` still owes the end-to-end proof; this says the path exists.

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
`Marked Spot`, `All Marks Cleared`. They go through `tell(...)` (doom.mjs:9695), which is
`plr->message`, and they are suppressible by the messages setting exactly as every other message is.

The bindings become a `map` row in `DEFAULT_BINDS` (doom.mjs:7904), `BIND_LABELS` (:8794),
`CONTROL_PAGE_ROWS` (:8818) and `CONFIG_KEY_ROWS` (:9256) — **the row goes back only when the code
is in**, which is what doom.mjs:7902 says and what makes this feature the repair of constraint 393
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
Three details a port gets wrong. It uses **two outcode conventions in one function** — the trivial
reject tests map coords with y up (`ml->a.y > m_y2` ⇒ `TOP`), while `DOOUTCODE` tests pixel coords
with y down (`my < 0` ⇒ `TOP`). `DOOUTCODE` is an unbraced multi-statement macro and becomes a
function here.

And **the `BOTTOM` branch is internally inconsistent, and MUST be transcribed inconsistent**
(`am_map.c:932-938`):

```c
	else if (outside & BOTTOM)
	{
	    dy = fl->a.y - fl->b.y;
	    dx = fl->b.x - fl->a.x;
	    tmp.x = fl->a.x + (dx*(fl->a.y-f_h))/dy;
	    tmp.y = f_h-1;
	}
```

x is interpolated to `y = f_h`; y is then set to `f_h-1`. `RIGHT` uses `f_w-1` in both
(`am_map.c:943-944`), and `LEFT` and `TOP` use 0 in both — so three branches of four are
self-consistent and this one is not. A port that tidies `f_h` to `f_h-1` moves the clipped x by
`dx/dy` pixels: for a near-horizontal wall crossing the bottom edge with `dx = 300, dy = 10`, that
is 30 px, a visibly different line from vanilla's.

**The four interpolations are C integer divisions, which truncate toward zero** — not `Math.floor`.
§2 mandates flooring at the `MTOF` boundary and that rule MUST NOT be carried here: a right-to-left
line (`dx < 0`) crossing `y = 0` produces a negative quotient, where `floor` and `trunc` differ by a
pixel. Two roundings, two rules, and the design states both because one rule applied everywhere is
how the wrong one spreads.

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
`applyAction` (doom.mjs:8200) and `renderFrame` (doom.mjs:816-817).

**`AM_drawGrid`** (`am_map.c:1071-1104`) is 128-unit lines, **phased to the blockmap origin and not
to the map origin** (`am_map.c:1079-1081`):

```c
    start = m_x;
    if ((start-bmaporgx)%(MAPBLOCKUNITS<<FRACBITS))
	start += (MAPBLOCKUNITS<<FRACBITS)
	    - ((start-bmaporgx)%(MAPBLOCKUNITS<<FRACBITS));
```

No shipped map's blockmap origin is a multiple of 128. Measured with
`node bench/m37-doom/mapfacts.mjs`: E1M1's is `(-712, -1072)`, remainder `(56, 80)`; E1M7's is
`(-1896, -1288)`, remainder `(24, 120)`; every one of the nine is offset. A port that draws
gridlines at multiples of 128 from the map origin puts E1M1's verticals 56 map units out — about
4 px at the opening scale and 56 px once zoomed to 1 px/unit. `readLevel` already reads
`blockmap.originX`/`originY` (doom.mjs:522-532), so the input exists; it is only absent from the
arithmetic. **`level.blockmap` is `null` when the lump is absent**, which `AM_drawGrid` has no
answer for and this port must give one.

Second-order and transcribed: in C, `(start-bmaporgx) % (MAPBLOCKUNITS<<FRACBITS)` with a negative
dividend yields a **negative** remainder, so the first gridline sits one block further out than the
naive reading suggests. JavaScript's `%` has the same sign rule as C's, so this transcribes
directly — but it MUST NOT be "corrected" to a positive modulo.

**`AM_drawCrosshair`** is `fb[(f_w*(f_h+1))/2] = color; // single point for now`, in
`XHAIRCOLORS = GRAYS` = index 96 (`am_map.c:85`). For `f_w = 320, f_h = 168` that index is 27040 —
row 84, column 160. Transcribed as the one pixel it is.

`AM_Drawer`'s last statement, `V_MarkRect(f_x, f_y, f_w, f_h)` (`am_map.c:1347`), is **dropped**:
it marks a dirty rectangle for a partial blit, and this port re-sends the whole surface through
`frameToStrips` every frame. Named here because the order above claims to be transcribed.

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
2.56:1 — and both are vanilla's own values. §17 already settled the policy and recorded why: the
floor is a measured separation and not a borrowed 4.5:1, because the ink is the IWAD's and a
borrowed floor would be met by changing Doom's colours. Both are recorded with their numbers rather
than silently adjusted.

**Only one of those two is reachable at all, and that changes what §10 can gate.** `AM_drawWalls`
row 2 tests `special == 39`, and **special 39 occurs zero times across all nine shipped maps**
(`node bench/m37-doom/mapfacts.mjs`). The shipped WAD's teleporters are special 97 (×23), 125 (×4)
and 126 (×4), none of which `AM_drawWalls` tests, because 39 is `W1 Teleport` and these are the
walk-through-repeatable and monster-only variants. So index 184 never appears on any map a reader
can load: the row is transcribed because it is in `am_map.c`, and it is **declared unreachable on
this WAD** rather than given a clause that would have to invent a level to pass. The grid at 2.56:1
is off by default, which leaves `allmap` at 4.18:1 as the lowest colour a reader meets without
pressing `g`.

---

## 9. What the shipped WAD has not got

`AM_loadPics` caches `AMMNUM0`..`AMMNUM9` (`am_map.c:502`) for the mark digits. **The shipped WAD
carries none of them.**

`node bench/m37-doom/mapfacts.mjs`, over the WAD directory of each file:

| WAD | lumps | `AMMNUM*` |
|---|---|---|
| `src/share/doom/doom1.wad` (shipped) | 1,503 | **0** — the only `AM*` match is `AMMOA0`, an ammo sprite |
| `src/share/freedoom/freedoom1.wad` | 3,163 | 10, 527 B, every one 3×5 px |

`scripts/trimwad.mjs` sweeps `ST*` by prefix (`STATUS_PREFIX`, trimwad.mjs:80) and names seven
`M_*` lumps (`MENU_LUMPS`, :97). Nothing carries `AMMNUM*`. `blitPatch` answers zero for an absent
patch, so marks would draw nothing, and nothing would raise — **exactly the defect M37 already hit
with the menu's artwork**, where all 82 `M_*` lumps were dropped and the page would have been a
blank rectangle.

The fix is the one already in the file: an `AUTOMAP_LUMPS` table named rather than taken by prefix,
beside `MENU_LUMPS` and for the same reason, plus the assembly refusal that fires if one is missing.
The cost is small enough that deferring it would be the more expensive choice — `AMMNUM0`–`AMMNUM9`
are **527 B over 10 lumps**, measured above.

**The assembly refusal is necessary and is no longer sufficient, because edit mode gave the WAD a
second way to lose a lump.** `src/share/doom/doom1.wad` is a `path:` row of `USR_ENTRIES`
(`src/kernel/providerfs.mjs:163`), and a `path:` row is what edit mode makes writable — the
allowlist is `publish.py`'s `provider_rows`, read by `scripts/serve.py:48,75-77`, and membership is
the whole test. Membership was checked rather than inferred: `provider_rows` over the shipped
manifest returns 139 rows and the WAD is one of them, alongside `src/bin/doom.mjs` and
`src/doc/doom.txt`. So under `scripts/serve.py --edit` a save to `/usr/share/doom/doom1.wad`
rewrites the working copy on disk.
`scripts/trimwad.mjs --check` guards the repository and says nothing about a volume a reader has
saved into, so the set of ways `AMMNUM3` can be absent at `AM_loadPics` time grew from one to two:
trimwad dropped it, or a reader wrote a WAD without it. The design's answer does not change —
**`AM_loadPics` refuses by name rather than letting `blitPatch` answer zero** — but it now has a
reason that a build-time gate cannot reach, which is the stronger argument for it. A running
process is unaffected either way: `parseWad` reads the file once at startup, so a mid-session edit
is seen only by the next launch.

**And `AM_drawMarks` must deviate here, with the deviation named.** Vanilla comments out the real
reads and hardcodes the size, in that order (`am_map.c:1313-1316`, verbatim):

```c
	    //      w = SHORT(marknums[i]->width);
	    //      h = SHORT(marknums[i]->height);
	    w = 5; // because something's wrong with the wad, i guess
	    h = 6; // because something's wrong with the wad, i guess
```

That hardcode is a workaround for *id's* WAD. Freedoom's `AMMNUM*` are 3×5, measured above, so the
port uses the commented-out reads — the patch's own `width`/`height` — and says in the code that it
departs from vanilla, which value it departs from, and why. A workaround carried into a tree where
its reason is absent is a defect wearing a transcription's clothes.

**What the deviation does and does not change**: `w` and `h` are read only by the bounds test at
`am_map.c:1319` (`fx >= f_x && fx <= f_w - w && fy >= f_y && fy <= f_h - h`) and never by
`V_DrawPatch`, so transcribing 5/6 against 3×5 art would change the **clipping near the window edge
and nothing else** — a mark 4 px from the right edge would be dropped where vanilla draws it.
Placement is already correct either way, because this port's `blitPatch` subtracts
`leftOffset`/`topOffset` exactly as `V_DrawPatch` does (doom.mjs:6870-6871).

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
| `secret-after-heights` | move the `ML_SECRET` test below the height comparisons | the palette index sampled on a known secret line — 176 must become 64 or 231. E1M1 has 4 such lines and the WAD has 95 |
| `zoom-off-centre` | drop `AM_activateNewScale`'s centre-preserving add/subtract | the player's pixel offset from the crosshair after ten `=` tics — must grow |
| `no-pan-clamp` | drop `AM_changeWindowLoc`'s bbox clamp | `m_x + m_w/2` after 200 pan tics — must leave `[min_x, max_x]` |
| `pan-keeps-follow` | drop `followplayer = 0` from `AM_changeWindowLoc` | window origin after a pan tic with the player still — must snap back |
| `mtof-truncates` | `Math.trunc` for `Math.floor` **in `AM_doFollowPlayer`** | the window origin in follow mode at negative player x — must shift by one pixel |
| `grid-off-blockmap` | phase the grid to the map origin instead of `bmaporgx` | the x of the first vertical gridline on E1M1 — must move 56 map units |
| `no-coverage-clear` | write `r.coverage` without clearing it first | the hole count on the first automap frame after a 3D frame — must fall **below** the true figure |
| `follow-eats-arrows` | eat the arrows in follow mode too | the player's angle change over an automap frame — must fall to zero |

**Three controls were drafted for this table and withdrawn, because each proves nothing.** Writing
them down is cheaper than someone re-deriving them:

- **`no-clip` cannot fire.** `AM_drawFline`'s own guard (`am_map.c:995-1002`) returns without
  plotting whenever any endpoint is outside the window, and §12 brings that guard in whole. Skipping
  `AM_clipMline` therefore *drops* every off-window line rather than drawing out of bounds, and a
  straight segment between two in-window endpoints cannot leave the window — so "pixels outside rows
  `0 .. ST_Y-1`" stays at zero in both worlds. Worse, a JavaScript write to a negative typed-array
  index is silently discarded, so even without the guard, lines clipped off the top would move
  nothing. The honest reading for the clip is the **count of lines drawn** on a zoomed-in view where
  most of the level is off-window, which the guard and the clip answer differently.
- **`bar-not-redrawn` cannot fire** and it contradicts §5. `AM_clearFB` clears rows `0 .. ST_Y-1`
  only, so rows `ST_Y .. H-1` still hold the previous 3D frame's `STBAR`. Skipping `drawStatusBar`
  leaves them unchanged and non-zero. The bar's redraw is only observable across a *level change* or
  a status value that moved, which is a different clause.
- **`mtof-truncates` against a line endpoint cannot fire**, for the reason §2 now gives: `CXMTOF`
  feeds `MTOF` the window-relative `x - m_x`, which is non-negative for every in-window point. It is
  retained above, pointed at `AM_doFollowPlayer`, which is the one site that floors a raw
  coordinate.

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
   `AM_drawPlayers`, `AM_drawCrosshair`, `AM_Drawer`'s order, `drawStatusBar`, and §5's eight
   `renderFrame` responsibilities including the `st.*` accounting. A day.
4. **The scale state machine.** §2a: `AM_activateNewScale`, `AM_changeWindowScale` with both
   clamps, `AM_changeWindowLoc` with the bbox clamp and the follow-off, `AM_minOutWindowScale`,
   `AM_maxOutWindowScale`, `AM_initVariables`/`AM_LevelInit`'s split lifetime, and `AM_Ticker`.
   Four of the nine controls in §10 are here. **A day, and it was budgeted at nothing** — the first
   draft of this design folded it into "follow, zoom, pan" in step 5 and named none of the six
   functions.
5. **The responder and the loop.** `automapResponder` after `menuResponder`, follow, pan, `0`, `g`,
   the messages, the `map` row restored across all four tables and the config round trip. The §6
   hazard lives here. **No longer blocked** — the `f` collision was settled before this step was
   reached and the defaults have already moved, so every key `AM_Responder` wants is free. A day.
6. **The grid, the marks and the WAD.** `AM_drawGrid` phased to `bmaporgx` with an answer for a
   null blockmap, `AUTOMAP_LUMPS` in `trimwad.mjs` with its refusal, `AM_drawMarks` with the named
   size deviation. Half a day.
7. **The desktop gate and the performance measurement.** `map-desktop.py`, the per-frame cost on
   E1M7, and a critic. Half a day.

**A standing hazard for whoever implements this.** This document cites about sixteen `doom.mjs`
line numbers, and §18 is a new section inside that file — so building it moves every anchor below
wherever it lands, and `scripts/check_links.py` resolves no `:NNN` anchor in `docs/designs/`
(`AUTHORED`, scripts/check_links.py:13-21, lists no design doc). Moving the bindings already did
this once: adding the paragraph §6 cites shifted eighteen of them by eighteen lines, all still
pointing at real code and none of it the right code. Re-resolve every anchor against the file
before this document is read as current. The identifier is the stable address; the number is not.

**Where it lands.** Appended to `MILESTONES.md`'s M37 row as a dated paragraph, following the
precedent of "Controls and pickups, 2026-12-14" and "A pause menu, 2026-12-16" — the automap is the
same shape of work on the same subject, and a new milestone row would split M37's record of Doom
across two places. New constraints append from **464**; the highest in `docs/CONSTRAINTS.md` is 463.
`docs/CONSTRAINTS.md:7528-7535` is corrected on the way, since it describes the `map` row as live.
`src/doc/doom.txt:285`'s "There is no automap" paragraph is replaced, and the "Still absent" list in
both the manual and `MILESTONES.md` loses its first entry.

Per `~/.claude/rules/adversarial-review.md`, the implementation goes to a critic before it is
reported done, briefed on the artifact and these acceptance criteria and **not** on the conclusion.
§17's own record is the argument for it: a critic found eleven further defects there and every one
was real.

---

## 13. What the critique of this document found

The design itself went to a critic before any code, briefed on the artifact and §0-§12's acceptance
criteria without the conclusions. **Eleven findings, every one verified against the source before it
was acted on, and every one real.** They are recorded because the pattern in them is the useful
part, not the individual fixes.

**Three were wrong facts stated with an address, which is the worst kind.** The eight `am_map.c`
line numbers in §2's table were each about 19 low, because they were taken from a research report
and never resolved against the pinned file this document also cites. §6 cited `am_map.c:629-654` for
a conditional at `:641-643`. §12 cited `trimwad.mjs:79` and `:100` for `:80` and `:97`. The
countermeasure is in `docs/STYLE.md` already — no gate in this repository resolves a `:NNN` anchor,
so a wrong line keeps a green run — and the lesson is narrower: **a transcribed address is a
transcribed fact and gets the same treatment as a transcribed figure.** P21 covers more than
numbers.

**Three were claims about Doom that were plausible and false.** `INITSCALEMTOF` was presented as the
entry scale when `AM_LevelInit` overwrites it before the first frame, and the clamp beside it was
missing. `AM_clipMline`'s `BOTTOM` branch was called self-consistent when it is the one branch that
is not. The justification for flooring `MTOF` named a quantity that is never negative on the
drawing path, pointing the rule and its control at the wrong site.

**Three were gates that could not fail**, which `MILESTONES.md`' rule exists for and which §10's own
preamble warns about two paragraphs above them. `no-clip` is vacuous because `AM_drawFline`'s own
guard already drops off-window lines; `bar-not-redrawn` is vacuous because `AM_clearFB` never
touches the bar's rows; `mtof-truncates` tested a quantity whose sign makes both roundings agree.
All three are withdrawn **in place, with the reason**, rather than deleted, and replaced with
readings that move.

**One was a whole section that did not exist.** The scale state machine — §2a — was budgeted at
nothing: "the whole of `am_map.c`'s scaling collapses to one float" is true of the arithmetic and
says nothing about `AM_activateNewScale`, the two zoom clamps, the pan clamp, or the fact that
panning turns follow mode off. Six functions, four of §10's controls, and a day of work.

**And one was a decision this document was not entitled to make.** `AM_FOLLOWKEY` is `'f'` and
this port's fire key was `'f'`, so a blind transcription would have disarmed the player at the
moment §6 argues they are still in danger. It went to the owner with the options priced and came
back settled: fire is `SPACE`, use is `e`, and the `q`/`e` turn aliases are gone. The defaults moved
before any automap code, so the collision is closed rather than carried — §6 records it, and
`src/bin/doom.mjs`, `src/doc/doom.txt` and constraint 393 were updated with the bindings.

Two further measurements came out of the critique and are folded into §7 and §8: **no shipped map's
blockmap origin is a multiple of 128**, so a grid phased to the map origin is 56 map units out on
E1M1; and **`special == 39` occurs zero times in the shipped WAD**, so `AM_drawWalls`' teleporter
colour is unreachable and cannot carry a clause.
