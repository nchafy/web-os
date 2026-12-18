# A map on web-os: tiles through the kernel, painted in the process

> **Scope.** This is a design, not a change. Nothing here is implemented.
>
> **Paths that do not exist yet** are `src/bin/maps.mjs`, `src/kernel/tilefs.mjs`,
> `src/mapstyle.mjs`, `scripts/mkmapstyle.py`, `bench/m39-tiles/` and `bench/m40-maps/`.
> They are what §10 proposes. Every
> other repo path resolves on `origin/main` at `371445f`, and the line numbers were checked against
> that tree.
>
> **M39 and M40 are provisional.** M38 is the last numbered milestone with a heading
> (`MILESTONES.md`), and `bench/m33`, `bench/m34` and `bench/m37` exist without one. Whoever
> schedules this owns the numbers.
>
> **This document answers the question `docs/designs/apt.md` deferred.** That design states the
> kernel "could in principle fetch on a process's behalf … That is a new privileged syscall with a
> new trust argument, and pricing it is the connectivity unit's job, not this one's." This is that
> unit, for tiles. It prices a read path, not a syscall — §4.3 is why those are different.

The owner: *"implement default map view functionality in web-os. see map.mjs in 30daymapchallenge
and my other repos for what the basemap should be."* Two readings were settled before this was
written (P6, P23, `docs/PRACTICES.md:855`): tiles arrive **live through the kernel**, and the
renderer is **vector, carrying the satnav palette**.

**The answer in one paragraph.** A map is three things web-os does not have: bytes from a tile host,
a filled path, and a projection. The third is arithmetic. The second already exists in the process
realm and not in the ABI — `createImageBitmap` and `OffscreenCanvas` survive the M6 strip
(constraint 318, `docs/CONSTRAINTS.md:2894`), and `src/bin/files.mjs:2200` already decodes,
composes and reads back pixels, so a process can rasterize paths that `DL_BLIT` then carries whole
(`src/abi.mjs:749`). The first is the real work: a tile is a **per-read fetch of a path the
process chose**, and every byte-delivery mechanism in the kernel today is a boot-time mount of a
committed table. So the design is one new synthetic filesystem whose *open* parks, three new
provider rows whose read strategy is declared rather than assumed, and a program that is otherwise
an ordinary windowed process. The SSRF question is closed not by validating a string but by
**composing the URL from three integers**, so no process-supplied text reaches a template at all.

---

## 1. What "the default map view" is

Read off `../30daymapchallenge/assets/basemap.mjs` and `../30daymapchallenge/days/00-base/map.mjs`
— a sibling checkout, also <https://github.com/nchafy/30daymapchallenge>, cited with the prefix
the way `CLAUDE.md §Path conventions` cites `../webxp`. That repo is the reference the ask names.
The web-os surface owes:

| | |
| --- | --- |
| **Default basemap** | `simple` — OpenFreeMap `liberty`, with the SATNAV paint applied |
| **Default camera** | `[-73.95, 40.7]` at zoom 10 — New York, chosen because every basemap has real coverage there |
| **Remembered choice** | the basemap survives a restart; `30dmc:basemap` in `localStorage` there, a dotfile here (§6) |
| **Controls** | basemap switcher, zoom pair, status line, credit |
| **Credit** | rendered by the program into its own status bar, never floated over the map |
| **Click** | reads a coordinate to six decimal places, labelled as the camera's figure and not a geocoder's |

The three basemaps and their terms, from `../30daymapchallenge/docs/basemap.md` §Licensing:

| name | source | max zoom | terms |
| --- | --- | --- | --- |
| `simple` | OpenFreeMap `liberty`, vector | 18 (tiles to 14, overzoomed above) | data ODbL, OSM contributors; no SLA |
| `satellite` | Esri `World_Imagery` + `World_Boundaries_and_Places`, raster | 19 | **Esri terms, and nobody has confirmed this use is licensed** |
| `geography` | OpenTopoMap, raster | 17 | CC-BY-SA 3.0 style; ODbL + SRTM data; non-commercial, no bulk downloading |

§7 says which of the three this design ships and which it refuses, and why that is a licence
question rather than an effort question.

**What `liberty` looks like is not a matter of taste here.** `positron` was tried first in the
reference repo and measured wrong: it draws the whole `park` layer grey and ships no
`landcover_grass`, `landuse_pitch`, `landuse_cemetery` or `park_outline` at all. The satnav
palette is a per-layer paint over liberty — olive land, navy water, arterials in a yellow that
carries at arm's length — and it is deliberately saturated, because the screens it imitates were
read through a windscreen in daylight. It also re-colours liberty's own water labels, because
`#495e91` on `#1b4b8f` measures about 1.5:1 and is unreadable.

---

## 2. What the system forbids today

Five facts. Each is why some obvious shortcut is not available.

1. **A process cannot reach the network, twice over.** `fetch`, `XMLHttpRequest` and `WebSocket` are
deleted from the realm before program text is evaluated — three of the eleven rows of `TARGETS`,
`src/libos/lockdown.mjs:17` — and the realm's response carries
`default-src 'none'; script-src 'self' blob:; connect-src 'none'`, `scripts/serve.py:121`. The two
halves are disjoint and neither is sufficient alone (constraint 139). There is no socket syscall
to grant instead.
2. **A process cannot be handed a canvas.** "A capability cannot be the reply to the call that asked
for it. This is why a window surface is kernel-owned and drawn into with a display list"
(`docs/PROGRAMS.md:68`). So MapLibre cannot run in a process: it wants a real canvas element, a
WebGL context and its own `Worker`, and `Worker` is also stripped.
3. **The display list cannot draw a map.** `DL_*` is a closed set of eight ops,
`src/abi.mjs:719`–`:749`: clear, fill-rect, stroke-rect, line, text, text-data, clip, blit.
   **There is no polygon, path, arc or curve op, and no non-rectangular clip.** `src/wm/icons.mjs`
says it outright: the shell draws its icons as SVG instead, because `DL_BLIT` has no path op
(D42). A coastline as `DL_LINE` segments is 32 B an op against `DL_MAX_OPS` of 2,043
(`src/abi.mjs:1926`), which one dense tile exhausts.
4. **A provider mount is eager, atomic and boot-only.** Every object is read by range at boot and
only then is the filesystem built, so `/usr` costs its whole size in memory
(`src/kernel/providerfs.mjs:1`-`:4`, constraint 78 at `docs/CONSTRAINTS.md:528`). That constraint
names the three things a lazy volume would want — "the lazy ranged read `providers.mjs` already
implements, a cache, and a description kind that can block on it" — as not built.
5. **A synthetic filesystem cannot wait.** `SynthFS` is synchronous throughout: `openDecision`
snapshots the bytes at open (`src/kernel/synth.mjs:241`) and `F_SYNTH` has "no handle, so `read`
returns a count and `settle()` is never entered" (`src/kernel/files.mjs:127`). Nothing under
`src/kernel/` that is synthetic contains an `await`.

**And one thing that is already permitted, which the whole renderer rests on.** Constraint 318: a
process can decode an image, and only in an awaited turn. `createImageBitmap` is not among the
eleven `TARGETS`; a decode settles at 0.30 ms in Chrome and 0.12–0.18 ms in Firefox when awaited,
settles *never* while parked in a syscall or spinning, and comes back byte-exact in both engines.
`src/bin/files.mjs:2181`-`:2227` is the shipped shape: one `await` between polls, never inside
`paint`, the `ImageBitmap` closed immediately.

---

## 3. What was measured

Run 2026-12-17 from this workstation, `curl -sS -D - -H 'Range: bytes=0-63'`. Re-runnable; §9
makes it a committed probe rather than a figure in a document.

| host | answer to a ranged GET | `Access-Control-Allow-Origin` |
| --- | --- | --- |
| `tiles.openfreemap.org` (style JSON and `.pbf`) | **200, `Range` ignored**, no `Content-Range` | `*` |
| `a.tile.opentopomap.org` | **200, `Range` ignored**, `content-length: 33791` | `*` |
| `server.arcgisonline.com/.../World_Imagery` | 206, `Content-Range: bytes 0-63/14239` | `*` |
| `tile.openstreetmap.org` | 206, `Content-Range`, `Accept-Ranges: bytes` | `*` |

**This rules out the obvious implementation.** A remote row that answers 200 is `PROBE.NO_RANGE` and
then `EIO`; `rangeOptional` is declared on `local` alone; and
`bench/m3-provider/probe.mjs:248`-`:250` asserts that exactly `["local"]` declares it and that no
remote row does. Line `:256` asserts `REMOTE_PROVIDERS` sorted is exactly `["ghraw", "jsdelivr"]`,
so **any new remote id breaks a committed clause by construction**. Two of the three basemaps
therefore cannot be provider rows as the table stands. §4.2 is the resolution, and it is a new
declared strategy rather than a relaxation of that one.

Three more facts about the tile protocol itself, measured the same day:

- **The style's vector source is a TileJSON indirection.** `styles/liberty` names
`sources.openmaptiles.url = https://tiles.openfreemap.org/planet`, which answers
`tiles: ["https://tiles.openfreemap.org/planet/20261214_190122_pt/{z}/{x}/{y}.pbf"]`,
`minzoom 0`, `maxzoom 14`, and sixteen `vector_layers`: `aerodrome_label`, `aeroway`, `boundary`,
`building`, `housenumber`, `landcover`, `landuse`, `mountain_peak`, `park`, `place`, `poi`,
`transportation`, `transportation_name`, `water`, `water_name`, `waterway`.
- **The dated build segment is ignored by the origin.**
`planet/not_a_build_at_all/14/4824/6156.pbf` returns the identical 333,097 bytes as
`planet/20261214_190122_pt/14/4824/6156.pbf`. That removes a drift risk — the client need not
track the build id — and it establishes the opposite problem: **this origin does not validate that
path segment, so a wrong path and a right one are indistinguishable by status.** It is constraint
347's undetectable case, live, on the host this design proposes to add. §4.5 is why the tile
decoder, and not the capability probe, has to be the detector.
- **An absent tile is `200` with a zero-length body**, not a 404: `14/99999/99999.pbf` returns
`200`, `0` bytes, `application/vnd.mapbox-vector-tile`. So "empty" is a legitimate answer meaning
  *no data here*, and a renderer that treats a short body as a failure will report errors over the
ocean.

**Tile sizes at the default view**, which is what sizes the cache, the budget and the first frame:

| tile | bytes |
| --- | --- |
| `10/301/385` (the default camera) | 179,750 |
| `10/300/384` | 219,765 |
| `11/602/770` | 115,849 |
| `12/1204/1540` | 89,443 |
| `13/2409/3080` | 70,136 |
| `14/4818/6160` | 22,616 |
| `14/4824/6156` (dense Manhattan) | 333,097 |

A 760×520 window at zoom 10 covers four to six tiles, so **the opening view is roughly 0.7–1.3 MB
of protobuf to fetch and decode**. That is the number the budget in §4.4 is set from, and it is an
order of magnitude more than `/usr`'s entire 1.2 MB mount.

---

## 4. The delivery path

### 4.1 `tilefs`, and why the kernel composes the URL from integers

A new synthetic filesystem mounted at `/net/tiles`, one directory level per source:

```
/net/tiles/liberty/<z>/<x>/<y>.pbf
/net/tiles/topo/<z>/<x>/<y>.png
```

`SynthFS` already takes exactly two functions — `lookup(rel)` and `list(rel)`, relative to the
mountpoint so a generator cannot depend on where it was mounted (`src/kernel/synth.mjs:62`,
constructor at `:86`). A new generated filesystem is those two functions and a row in the mount
table (D18). `list` on a tile directory answers `null`: the set is 4^z entries and must not be
enumerable.

**The path is parsed into three integers and never forwarded as a string.** `tilefs` accepts
`<z>/<x>/<y>.<ext>` only, where each component is decimal digits with no leading zero, `0 <= z <=
source.maxZoom`, and `0 <= x, y < 2^z`. Anything else is `ENOENT` before any request is formed.
The request URL is then built by the source's own template from those three numbers.

This is strictly stronger than `checkPath` (`src/kernel/providers.mjs:119`), which refuses a
closed list of ways a path stops being a path — scheme, authority, backslash, any `%`, `?`, `#`,
`.`, `..`, an over-long component. `checkPath` answers "is this a filesystem path"; the grammar
above answers "is this a tile coordinate", and a process that can only contribute three bounded
integers holds no SSRF primitive at all. The header of `src/kernel/providers.mjs` states the
property this must preserve: *a process cannot supply a URL, and there is no path by which a
process-supplied string becomes a request origin.* Under this design no process-supplied
**string** reaches `urlFor` (`src/kernel/providers.mjs:139`) either — only three numbers reach a
`%d` slot.

### 4.2 The provider rows, and a declared read strategy

Three rows, origins literal, in the frozen `PROVIDERS` table:

| id | template | strategy | maxObject |
| --- | --- | --- | --- |
| `ofmvector` | `https://tiles.openfreemap.org/planet/{build}/{z}/{x}/{y}.pbf` | `whole` | 1 MiB |
| `ofmfonts` | `https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf` | `whole` | 1 MiB |
| `opentopo` | `https://tile.opentopomap.org/{z}/{x}/{y}.png` | `whole` | 512 KiB |

**`range: "whole"` is a new declared value, and it is the honest form of what §3 measured.** Today a
row declares `range: "bytes"` and `local` additionally declares `rangeOptional: true`, which
`src/kernel/providers.mjs` states is declared per row and is never a fallback: a remote 200 is
still `range-ignored` and still refuses the mount (constraint 347, D46). A tile host that
ignores `Range` is not a broken block device; it
is a host serving small whole objects, which is a different kind of thing. So:

- A `whole` row is **never mountable**. `mountProvider` refuses one by strategy, because a mount is
defined by ranged block reads and a 32 MiB object arriving where 64 B was asked for is the cost
`REJECTED_PROVIDERS.unpkg` records.
- A `whole` row is read by a new `readWhole(id, …)`, not by `readRange`. The three checks that
survive the loss of `Content-Range` are the ones `sliceWhole` already applies: not redirected,
inside `maxObject`, non-empty where emptiness is not meaningful.
- `rangeOptional` stays `local`-only and `bench/m3-provider/probe.mjs:248`-`:250` stays exactly as
written. The clause that must change is `:256`, `REMOTE_PROVIDERS` — and **it should change to be
derived rather than enumerated**: partition the table by strategy and assert that every `bytes`
remote row refuses a 200, which is the property that clause was protecting.

**One mechanical consequence.** `src/kernel/providers.mjs:678` throws at module load if any row's
`maxObject <= READ_CEILING` (8 MiB), because "`READ_CEILING` is the bytes a mount keeps from one
object and `maxObject` the request a provider will be asked for, so the first must be reachable
through every one of the second". A 512 KiB tile row would refuse to load the module. That loop is
about the **mount** path, so it must be scoped to mountable rows, and `whole` rows get the
opposite assertion: a tile cap must be *small*, and a row that permits megabytes is a row that
cannot bound a pan. Both assertions stay at module load, where a table and a constant cannot drift
silently.

### 4.3 The open parks; the read stays synchronous

**This is not a new syscall.** `src/kernel/calls.mjs:43` already states the mechanism: *"An ops
method MAY return a promise; the call then becomes PENDING and later() answers it."* `later(p,
job)` runs a job off the dispatch path and answers when it settles, dropping it if the call is
gone (`src/kernel/kernel.mjs:385`, constraint 57), and five call bodies already use it for the
durable path.

So the change is one sentence long: **`openDecision` MAY return a promise.** The open handler,
which calls it at `src/kernel/calls.mjs:336`, awaits it under `k.later` exactly as the durable
path does at `:418`. Everything downstream is untouched, because the decision already carries
`bytes` (`src/kernel/synth.mjs:241`) and `F_SYNTH` reads are a `subarray` over that snapshot
(`src/kernel/files.mjs:127`).

The fetch therefore happens at `open`, not at `read`, and that is not a compromise — it is where
the snapshot already happens, and it is what makes a tile atomic: a process reading a tile in two
`read()` calls cannot see two different tiles, for the same reason `/proc/<pid>/status` cannot
show two different moments.

A program's loop is then the shape `src/bin/files.mjs` already uses for decoding: poll, open a
tile (parked, interruptible — a signal waits one chunk, 10 µs p99, constraints 86–89), read,
decode in an awaited turn, draw. `O_NONBLOCK` on a tile open answers `-EAGAIN` when the tile is
not cached, so a program that must not park has a way not to.

### 4.4 The cache, and the budget that makes a pan not be a sweep

OpenTopoMap's terms forbid bulk downloading, and §3 measured the opening view at 0.7–1.3 MB. Both
make a bound mandatory rather than prudent.

- **Cache.** Keyed by `(source, z, x, y)`, LRU, bounded in **bytes** and not entries, because §3
shows one tile ranges 22 KB to 333 KB. Proposed ceiling 8 MiB, which is about one screen at the
default view plus its neighbours, and which is `READ_CEILING`'s number for a reason that does not
apply — so it must be its own constant with its own derivation beside it.
- **Budget.** A per-process tile allowance over a rolling window, refusing with `-EAGAIN` past it.
This is a rate limit on an outbound capability, so the number belongs in `src/abi.mjs` as data and
must be asserted as data, not by a check that waits for it (P12, `docs/PRACTICES.md:260`).
- **Coalescing.** Two processes asking for the same uncached tile share one request. Without this,
two map windows double the host's load for one reader's pan.
- **What is not cached is as load-bearing.** A zero-length tile (§3) is a cached *answer*, not a
miss. Otherwise the ocean is re-fetched on every frame.

### 4.5 The decoder is the detector

Constraint 347 records that one failure mode has no in-tree defence: a host answering 200 with a
fallback document for an unmatched path. §3 measured that this is not hypothetical on
`tiles.openfreemap.org` — a nonsense build segment returns a plausible tile.

For a mount there was nothing to do about it, because the bytes are opaque. For a tile there is:
**a tile has a shape.** A `.pbf` that does not parse as a Mapbox Vector Tile whose layer names are a
subset of the sixteen in §3 is not a tile, and a `.png` whose first eight bytes are not the PNG
signature is not a tile. So the renderer refuses, by name, bytes that are not a tile — and the
negative control is a stub answering 200 with an HTML document for every tile path, which must
produce a named refusal and not an empty map. That is the control constraint 347 says the mount
path cannot have, and it is available here only because the format is known.

---

## 5. The renderer

### 5.1 The style is committed, not fetched

Liberty is 111 layers of MapLibre style spec. Interpreting that spec in-process is a renderer for
a language, not a map, and fetching it would put a second document on the critical path of the
first frame.

**So the paint table is derived once, by a script, and committed** — the shape
`scripts/trimwad.mjs` already establishes, where the shipped Doom WAD is *derived* from Freedoom's
IWAD and `--check` is the byte-drift gate. `scripts/mkmapstyle.py` reads liberty, joins each of
its 111 layers to the SATNAV override by layer id, and emits `src/mapstyle.mjs`: a flat table of
**source layer** → ordered draw rules, each rule carrying its filter, its geometry kind, its paint,
and its zoom range. `--check` re-derives and fails on drift, so liberty changing under the project
is a red gate and not a silent repaint.

**This re-keying is the work, and it must not be hand-waved.** The SATNAV palette is keyed on
liberty's *layer ids* — `road_motorway`, `landcover_grass`, `park_outline` — and a vector tile
carries *source layers*, of which there are sixteen. The join is liberty's own `source-layer` and
`filter` fields; `../30daymapchallenge/scripts/inspect_style.py` is the tool that measured those
ids in the first place and is the precedent for reading them rather than assuming them. P21
applies with full force (`docs/PRACTICES.md:797`): behaviour is transcribed from the real
implementation, never invented. A colour that is not in liberty's style or in `SATNAV` is a colour
this project made up.

### 5.2 Vector tile to pixels

The pipeline, per frame, entirely inside the process:

```
read tile bytes  ->  MVT decode (varint protobuf, geometry commands)
                 ->  ctx.fill() / ctx.stroke() per rule, in the committed order
                 ->  getImageData once
                 ->  encodeBitmap into N strip payloads
                 ->  N x dataobj_set, then one win_draw of N x DL_BLIT
```

Each stage has its precedent: the strip discipline is `fbShape` (`src/abi.mjs:2441`) and
`src/bin/doom.mjs`; the compose-and-read-back is `src/bin/files.mjs:2200`-`:2222`; the blit is
constraint 319, which fixes the extent at the payload's own `BMP_W`/`BMP_H` because the op carries
none.

**One capability this rests on is not yet measured in both engines, and P6 forbids resting on it
until it is.** Constraint 318 proved `createImageBitmap` plus `getImageData`; it did not prove
`ctx.fill()` over a path, `ctx.fillText`, or a `getImageData` of a 760×520 canvas, in the stripped
realm, under the live CSP, in Chrome *and* Firefox. §9 makes that the first probe, before any
renderer code.

### 5.3 The frame budget, computed

From `fbShape(w, h, strips)`, which derives rows, chunks, append recopy and syscalls per frame
from `MAX_INLINE` of 65,404:

| client area | best legal shape | syscalls/frame | bytes/frame | append recopy |
| --- | --- | --- | --- | --- |
| 320×200 (doom ships this) | 4 strips × 50 rows | 5 | 256,032 | 0 |
| 760×520 | **26 strips × 20 rows** | 27 | 1,581,008 | 0 |
| 1024×768 | 32 strips × 24 rows | 65 | 3,145,984 | **~2.09 MB** |

A chunk-free strip at 760 px wide needs `rows <= 21`, and 26 strips consumes 26 of the 32 objects
a process may hold (`DOBJ_CAP`). **At 1024×768 no legal shape avoids the recopy**: 15 rows or
fewer would be needed, which wants 52 strips, and the cap is 32. So the window's size is a budget
question, not a cosmetic one, and the program must derive its shape from `WEV_CLIENT` rather than
hard-coding one — for which there is no precedent in the tree, since both `fbShape` callers use a
fixed `W` and `H`.

Two consequences for the design:

- **A pan must not repaint everything it can avoid.** Each strip is an independent data object, so
only the strips whose pixels changed need a `dataobj_set`; the blits are 32 B each against 2,043
ops and can all be re-issued. A vertical pan dirties every strip; a horizontal one dirties every
strip too, because a strip spans the full width. Panning in whole-tile steps is the cheap case and
smooth panning is the expensive one, and that trade is the program's to make explicitly.
- **Doom's measured shape is the sanity check.** It spends 2.37 ms rendering and 0.48 ms in syscalls
against a 28 ms pace, pushing 256 KB a frame. This pushes six times the bytes, and the MVT decode
of a 180 KB tile is not yet measured at all.

### 5.4 Labels, and where this stops being liberty

Liberty's labels come from glyph PBFs — `tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf` —
which is an SDF atlas, a per-glyph layout engine and a collision detector. That is a text
renderer, not a map feature.

The honest alternative is `ctx.fillText` on the same `OffscreenCanvas`, with the platform's own
fonts. **It will not look like liberty**, and that is a declared divergence rather than a defect:
the glyphs, the metrics and the halo are the platform's. The `ofmfonts` row in §4.2 exists so the
harder path stays open, and the first milestone must not pretend to it.

Note the system already refuses to hand a process a measuring capability for its own text — the
measured glyph advances are data in `/dev` and "a program reads the numbers that were measured
once, and cannot ask for one that was not". An in-process canvas sidesteps that by measuring its
own bitmap, which is a widening of what a process can learn and should be named in the decision
log, not discovered later.

---

## 6. The program

`src/bin/maps.mjs`, an ordinary windowed process. Its only import is `/src/abi.mjs` plus whatever
`PROGRAM_IMPORTS` grows for the style table — `src/kernel/exec.mjs:42` matches a specifier by
equality, and a miss is `-ENOEXEC` at spawn, so `src/mapstyle.mjs` must be added there or inlined.

| | |
| --- | --- |
| **Window** | 760×520, the size webxp's Base map used, and the one §5.3 shows is affordable |
| **Pan** | pointer down records an anchor; every move with a button held is a sample. The kernel preserves intermediate samples deliberately (`src/kernel/wins.mjs:482`), capture keeps a drag alive off-canvas, and `mods === WPTR_LEAVE` must clear the anchor because a leave carries no position |
| **Zoom** | `WEV_WHEEL` carries its own aim point, which is the anchor a zoom-about-the-cursor needs and the only one available. `Ctrl`+wheel as a second axis is already shipped precedent at `src/bin/files.mjs:4465` |
| **Keyboard** | arrows pan, `+`/`-` zoom. A key is bytes or a keysym and never both |
| **Switcher** | a menu a process raises (M20), one row per basemap |
| **Credit** | in the window's status bar, never over the canvas — the reference repo moved it there after it was covered by a panel at `z-index: 5` for a day with nothing catching it |
| **Remembered basemap** | a dotfile under the session dir. `localStorage` is not reachable from a process and should not be |
| **Status line** | what the reference repo says out loud: which basemap, and every refusal by name |

**A touchscreen needs nothing.** Touch is translated below the window manager; a program
receives the mouse and wheel events a hand would have produced and knows nothing of fingers
(D48). There is no
pinch, so zoom is the wheel path or nothing.

---

## 7. What this does not build

- **3D buildings and tilt.** The reference basemap leans to 55° and gates `fill-extrusion` layers on
pitch, with 12°/8° thresholds so a drag does not strobe. web-os has no 3D camera and no extrusion
renderer; building footprints are flat polygons here. The compass goes with it, by the reference
repo's own rule: *a compass that indicates something you cannot change is furniture.* So the map
is flat and north-up, which is `tilt: false` over there, and the controls that mode hides are the
controls this does not ship.
- **`satellite`.** Not an effort question. `../30daymapchallenge/docs/basemap.md` §Licensing
  states plainly that Esri's
terms govern ArcGIS Online basemaps and generally contemplate an account for application use, and
that **nobody has confirmed this use is licensed**. A 30-day challenge page documenting that risk
is one thing; an operating system published at `nickchafy.com` with a Satellite button is another.
It stays out until the terms are confirmed, and that is a question for a person, not a probe.
- **An in-OS web browser.** Still impossible, and for the reason D14 gives — the embedded sites' own
`X-Frame-Options`, not COEP.
- **A geocoder, routing, or search.** Each is another origin and another licence.

---

## 8. Decisions, and what each rejected

| | Decided | Rejected, and why |
| --- | --- | --- |
| **D-a** | Tiles arrive live, through the kernel | A tile archive shipped in the repo — the Doom WAD's shape, zero new network surface, boots offline. Rejected by the owner on 2026-12-17 in favour of the live path. **It remains the cheaper milestone and the better fallback**, and §12 keeps it open |
| **D-b** | The URL is composed from three integers | Validating a process-supplied path string. `checkPath` is a good filesystem-path test and a weak URL test; three bounded integers are not a string at all |
| **D-c** | `range: "whole"` as a declared strategy | Declaring `rangeOptional` on remote rows, which would weaken the one probe that catches a CDN ignoring `Range`, and break `bench/m3-provider/probe.mjs:248`-`:250` to do it |
| **D-d** | The *open* parks; reads stay synchronous | A new blocking description kind. The snapshot already happens at open, `calls.mjs:43` already permits a promise, and a tile read in two calls must not straddle two tiles |
| **D-e** | The paint table is derived and committed | Fetching and interpreting liberty's 111-layer style at runtime, which is a style-spec interpreter on the first frame's critical path |
| **D-f** | Labels via `fillText`, divergence declared | An SDF glyph pipeline, which is a text renderer and a milestone of its own. The `ofmfonts` row keeps it reachable |
| **D-g** | Flat, north-up, no compass | Porting the satnav tilt. There is no 3D camera to tilt, and a compass over a fixed bearing is furniture |

---

## 9. What must be measured before any code

P6 is explicit: the second engine is asked **before** a design rests on a capability, not before
the milestone is reported done. Five probes, each cheap, each in both engines.

1. **Can a process fill a path?** `OffscreenCanvas` + `ctx.fill()` + `ctx.fillText()` +
`getImageData` at 760×520, inside the stripped realm, under the live CSP, Chrome and Firefox.
   **The whole renderer rests on this and constraint 318 does not cover it.** If `fill` is reachable
but `fillText` is not, §5.4 becomes the only label path and the milestone shrinks.
2. **What does an MVT cost?** Decode time for `10/301/385` (179,750 B) and `14/4824/6156`
(333,097 B), in-process, both engines. Against a 28 ms pace this is the number that says whether a
pan is interactive or a slideshow.
3. **What does a real frame cost in a browser?** M33 publishes 35.65 fps at a 28 ms pace from
   **node**, as an upper bound, and `bench/m33-fb/` holds no results artifact. 26 strips at
   1.58 MB a frame has no browser-measured figure at all. Measure before sizing the window.
4. **Do the hosts still answer as §3 says?** The table in §3 becomes a committed probe, per
`docs/LEARNING-MODE.md`: *"A provider that silently stops supporting `Range` or CORS would make a
page show a clean picture of a broken device. The probe … belongs in the suite so the build fails
instead."* Its negative control is the HTML-fallback stub of §4.5.
5. **How many tiles does a pan pull?** Drive the real gesture and count. The budget in §4.4 is a
guess until this exists, and OpenTopoMap's terms turn a wrong guess into a terms violation.

**Before the provider rows are written**, and not after: load the `builder-security` skill and check
ARCC. `docs/LEARNING-MODE.md` already names this for a bucket policy; adding three outbound
origins to the one privileged realm is the same question with a different answer shape.

---

## 10. The milestones

Two, because the delivery path and the renderer fail differently and a single milestone would hide
which one broke.

### M39 — a tile reaches a process

**What lands.** `src/kernel/tilefs.mjs`; the three provider rows and `readWhole`; `range: "whole"`
and the scoping of the module-load assertion; the promise-returning `openDecision` and the open
handler's `later`; the cache and the budget.

**Proof.** At a real shell prompt: `cat /net/tiles/liberty/10/301/385.pbf | wc -c` answers 179,750,
and `/proc` shows the process parked in `open` while it is in flight. No window, no renderer.

**Negative controls**, each naming the expectations it moves (P3):
- A path outside the grammar — `99/0/0`, `10/2000/0`, `10/x/0`, `10/01/0` — is `ENOENT` with no
request issued. The control must show the refusal is coupled to the grammar and not to a constant.
- Point a row's template at a path the host does not serve: the open must fail **naming the host's
answer**, not return an empty tile.
- The HTML-fallback stub of §4.5: a 200 carrying a document must be refused by name.
- Exhaust the budget: the next open is `-EAGAIN` and the host sees no request.
- A zero-length tile is a cached answer, not a miss, and is not re-fetched.

### M40 — the map draws

**What lands.** `scripts/mkmapstyle.py` and `src/mapstyle.mjs` with its drift gate;
`src/bin/maps.mjs`; the MVT reader; the strip renderer; pan, zoom, the switcher, the credit; the
man page; the desktop entry; the icon.

**Proof.** The window opens at `[-73.95, 40.7]` zoom 10 on `simple`, and what a reader would
actually hit is asserted rather than a property that implies it: the credit is hit-tested in
the status
bar, the water is sampled at a known pixel and measures navy, an arterial measures the satnav
yellow, and a drag moves the camera by the pointer delta.

**Negative controls.**
- Empty the paint table: the map must draw nothing and say so, not draw a default-coloured map.
- Feed the renderer a tile with an unknown source layer: named refusal, not a silent skip.
- Hand it a window whose client box cannot be striped within `DOBJ_CAP`: it must refuse loudly
  rather than draw a quarter of a frame.
- The contrast clause the palette already earned: re-check the water labels, because navy water
  broke liberty's own at about 1.5:1.

### What each owes the repo

Derived from the three most recent real program additions (`doom` at `be253fc`, `inspect` at
`7a52047`, `screensaver` at `78453ee`), not from a procedure — procedure 5 does not mention icons
or desktop entries at all:

`src/bin/maps.mjs` · a `bin/` row and a `doc/` row in `USR_ENTRIES`
(`src/kernel/providerfs.mjs:44`) · `src/doc/maps.txt` with a `KEYS` block, 80 columns and a
distinctive last line as the harness sentinel · `OPENS_OWN_WINDOW` in `src/bin/desktop.mjs` or it
is absent from the menu · an icon, which is five edits (`WICON_*`, `ICON_ART`, a `draw_*` in
`scripts/mkicons.py`, a PNG manifest row, a drawing in `src/wm/icons.mjs`) ·
`src/skel/Desktop/maps.desktop` and its row · `scripts/checks/m39.py` and `m40.py`, imported in
`scripts/check.py` · a blessed row each in `scripts/check_floors.json` · `www/m39.html` and
`www/m40.html` as the checks' documents · `bench/m39-tiles/` and `bench/m40-maps/` with a Firefox
driver each · a `MILESTONES.md` status-table row each, since `audit()` refuses to run anything
when a milestone row has no check.

---

## 11. Open questions

1. **The program's name.** `maps` follows GNOME; `mapview` follows this tree's own `imgview`. The
freedesktop icon naming spec has no map icon, so the icon id is invented either way — `doom.png`
is the precedent for an app-specific leaf. Cheap to settle, cheap to change, and it should be
settled before the manifest rows are written rather than after.
2. **Which `REMOTE_PROVIDERS` clause survives.** §4.2 proposes deriving it by strategy. That is a
change to a committed assertion and wants the owner's eye, because the enumerated form is what
makes a new remote origin a visible diff — which is a feature, and this design adds three.
3. **Does the budget belong to the process or to the system?** A per-process allowance lets two map
windows double the outbound rate. A system allowance makes one program's pan another's refusal.
4. **Smooth pan or whole-tile pan.** §5.3 shows a horizontal pan dirties every strip. A map
   that pans in tile steps is cheap and feels wrong; a smooth one is 1.58 MB a frame. The
   answer is probably a
measurement (§9.3) rather than a preference.
5. **Whether `liberty`'s raster hillshade source is in scope.** The style also carries
`ne2_shaded` raster tiles to zoom 6. A vector-only renderer silently drops it, which is a
divergence worth stating rather than discovering.

---

## 12. Risks

| risk | why it bites | what reduces it |
| --- | --- | --- |
| The renderer cannot fill a path in a stripped realm | §5 has no fallback; the milestone is dead | §9.1, before any code |
| MVT decode is too slow to pan | A map that stutters is worse than no map | §9.2; whole-tile panning; a lower default zoom |
| Three new outbound origins in the privileged realm | This is the one file that reaches the network, and it is written to deny exactly this shape of thing | §4.1's integer composition; the ARCC and `builder-security` pass in §9; the rows stay unmountable |
| A host changes its answer | A clean picture of a broken device | §9.4 as a committed probe with the fallback stub as its control |
| OpenTopoMap's non-commercial, no-bulk terms | A pan is not a sweep, but an unbounded cache is | §4.4's byte-bounded cache and budget, asserted as data |
| Liberty changes under the committed paint table | The map silently repaints itself | `scripts/mkmapstyle.py --check` as a drift gate, the WAD's shape |
| The satnav palette is approximated rather than transcribed | A colour this project invented, presented as the reference's | P21; `../30daymapchallenge/scripts/inspect_style.py` as the measuring tool; the pixel-sample clauses in M40's proof |
