# A map on web-os: tiles through the kernel, painted in the process

> **Scope.** This is a design, not a change. Nothing here is implemented.
>
> **Paths that do not exist yet** are `src/bin/maps.mjs`, `src/kernel/tilefs.mjs`,
> `src/mapstyle.mjs`, `scripts/mkmapstyle.py`, `src/doc/maps.txt`, `src/icons/maps.png`,
> `src/skel/Desktop/maps.desktop`, `bench/m39-tiles/` and `bench/m40-maps/`.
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
`default-src 'none'; script-src 'self' blob:; connect-src 'none'`, `scripts/serve.py:175`. The two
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
5. **A synthetic filesystem's READ cannot wait — but one of its rows now can.** `openDecision`
snapshots the bytes at open (`src/kernel/synth.mjs:241`) and `F_SYNTH`'s read is synchronous: "no
handle, so `read` returns a count and `settle()` is never entered" (`src/kernel/files.mjs:127`).
`synth.mjs`, `procfs.mjs` and `devfs.mjs` contain no `await` between them. **Edit mode changed the
rest of that claim**: `F_SYNTH`'s `close` returns `d.mut.flush(d.rel)` — a promise —
(`src/kernel/files.mjs:206`-`:208`, from `bcd881c`), and `FdTable.close` passes it to `settle`,
which parks the caller exactly as `F_OPFS` already relies on. So the machinery for a parking
synthetic row exists in the tree now, on `close`. §4.3 is where that lands.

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

| host and path | answer to a ranged GET | `Access-Control-Allow-Origin` |
| --- | --- | --- |
| `tiles.openfreemap.org/styles/liberty` | **200, `Range` ignored**, no `Content-Range` | `*` |
| `tiles.openfreemap.org/planet/…/{z}/{x}/{y}.pbf` | **200, `Range` ignored** | `*` |
| `tiles.openfreemap.org/natural_earth/ne2sr/…png` | **206**, `Content-Range: bytes 0-63/95259` | `*` |
| `tile.opentopomap.org` | **200, `Range` ignored**, `content-length: 33791` | `*` |
| `server.arcgisonline.com/.../World_Imagery` | 206, `Content-Range: bytes 0-63/14239` | `*` |
| `tile.openstreetmap.org` | 206, `Content-Range`, `Accept-Ranges: bytes` | `*` |

**One host answers two ways, and the row is therefore the right granularity.** The first three lines
are the same origin: `Range` is ignored on the style and on a vector tile and honoured on a relief
tile, re-measured 2026-12-18 with all three still live. A design that had declared the strategy per
HOST would have been correct about `tiles.openfreemap.org` for two of its three paths and wrong
about the third, with nothing raising — which is the shape of every defect in §4.5. D-c chose a
per-row declaration on an argument; this is the measurement that was not available then.
`ofmrelief` is declared `whole` anyway (§4.2): the strategy is *how many requests this row costs*,
not *what the host would permit*, and leaving a capability unused is a cost of one extra transfer
per tile that was going to be read entire regardless.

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

A 760×520 window at zoom 10 covers four to six tiles, so **the opening view is roughly 0.7–1.3 MB of
protobuf to fetch and decode**. That is the number the budget in §4.4 is set from. For scale,
`/usr` mounts 9,012,843 B (`MILESTONES.md:71`, measured when the Doom WAD landed) — so one
screenful of map is about an eighth of the whole read-only volume, fetched again every time the
reader moves. The 1,203,930 B figure at `src/kernel/providers.mjs:72` is a pre-WAD stat sum and is
not the mount's size today.

---

## 4. The delivery path

### 4.1 `tilefs`, and why the kernel composes the URL from integers

A new synthetic filesystem mounted at `/net/tiles`, one directory level per source:

```
/net/tiles/liberty/<z>/<x>/<y>.pbf
/net/tiles/topo/<z>/<x>/<y>.png
```

`SynthFS` already takes exactly two functions — `lookup(rel)` and `list(rel)`, relative to the
mountpoint so a generator cannot depend on where it was mounted (`src/kernel/synth.mjs:63`,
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
integers holds no SSRF primitive at all.

**And `urlFor` stays the only place a request URL is constructed.** It has exactly one slot —
`provider.template.replace("{path}", clean)`, `src/kernel/providers.mjs:152`, under a header
declaring that line the sole composer. So a row MUST NOT grow `{z}`, `{x}` or `{y}` slots: nothing
would fill them, and the template would be requested verbatim. `tilefs` renders the path string
itself, from the three integers it has already validated, and hands it to `urlFor` like any other
caller:

```
urlFor("ofmvector", `${z}/${x}/${y}.pbf`)
```

The string reaching `urlFor` is built by the kernel out of bounded numbers and is never supplied
by the process, which is exactly the property the header states: *a process cannot supply a URL,
and there is no path by which a process-supplied string becomes a request origin.*

**Edit mode is the precedent, and it landed while this was being written.** `editUrlFor`
(`src/kernel/providers.mjs:693`, from `29d31cc`) composes a write URL by prefixing *what `urlFor`
returns* rather than by templating alongside it, and its comment states the reason this design
needs too: `checkPath` already refuses a scheme, an authority, `%`, a backslash, a query and every
spelling of `..`, "so the write URL cannot be steered off the origin or out of the tree, and edit
mode adds no second path parser to keep in agreement with that one". A tile path MUST be composed
the same way — through `urlFor`, never beside it — and `tilefs`'s integer grammar is then a
*narrowing* of `checkPath` rather than a second parser competing with it.

### 4.2 The provider rows, and a declared read strategy

Three rows across **two** origins, literal, one `{path}` slot each, in the frozen `PROVIDERS` table:

| id | template | strategy | maxObject |
| --- | --- | --- | --- |
| `ofmvector` | `https://tiles.openfreemap.org/planet/20261214_190122_pt/{path}` | `whole` | 1 MiB |
| `ofmrelief` | `https://tiles.openfreemap.org/natural_earth/ne2sr/{path}` | `whole` | 512 KiB |
| `opentopo` | `https://tile.opentopomap.org/{path}` | `whole` | 512 KiB |

**Rows and origins are counted separately and the distinction is load-bearing.** `ofmrelief` is
D-m's hillshade and shares `ofmvector`'s host, so it is a third enumerated row under D-j — a diff a
person approves — and **not** a third outbound origin for §9's ARCC and `builder-security` pass.
Conflating the two would either over-state the security surface or let a row in unreviewed.

**The build segment is committed as a literal, not templated.** §3 measured that the origin ignores
it, so a rotation cannot break a reader — but a design resting on a quirk an origin does not
document is a design resting on a quirk, so the real id is committed and §9.4's probe is what
notices a rotation. `opentopo` names the bare host, which is the one §3 measured at 33,791 B.

**A glyph row is deliberately absent.** `fonts/{fontstack}/{range}.pbf` has two string slots and no
integer grammar, and §5.4 does not call it, so a row for it would be an outbound origin with no
bounded caller. It is owed by whatever milestone builds the SDF path, and refused here.

**`range: "whole"` is a new declared value, and it is the honest form of what §3 measured.** Today a
row declares `range: "bytes"` and `local` additionally declares `rangeOptional: true`, which
`src/kernel/providers.mjs` states is declared per row and is never a fallback: a remote 200 is
still `range-ignored` and still refuses the mount (constraint 347, D46). A tile host that
ignores `Range` is not a broken block device; it
is a host serving small whole objects, which is a different kind of thing. So:

- A `whole` row is **never mountable**. `mountProvider` refuses one by strategy, because a mount is
defined by ranged block reads and a 32 MiB object arriving where 64 B was asked for is the cost
`REJECTED_PROVIDERS.unpkg` records.
- A `whole` row is read by a new `readWhole(id, …)`, not by `readRange`, and **it MUST NOT reuse
`sliceWhole`**: that function refuses an empty body outright — `if (offset >= body.length) throw
new FsError("EIO", …)` at `src/kernel/providers.mjs:294` — and §3 measured an absent tile as a
zero-length 200. Reusing it would turn every tile over the ocean into an `EIO`. The checks that do
carry over are: not redirected, and inside `maxObject`. Emptiness is a legal answer here and is
§4.4's business, not an error.
- `rangeOptional` stays `local`-only and `bench/m3-provider/probe.mjs:247`-`:250` stays exactly as
written. **Three committed clauses do move, and all three are in §10's work:**
  - `bench/m3-provider/probe.mjs:239`, `check("three providers are committed", …, ["ghraw",
    "jsdelivr", "local"])` — an enumeration that two new rows turn red.
  - `bench/m3-provider/probe.mjs:256`, `REMOTE_PROVIDERS` sorted equals `["ghraw", "jsdelivr"]`.
    **Settled 2026-12-18: both stay enumerated and are extended to name the new rows.** Deriving
    them by strategy was rejected, and the thing it would have cost is the reason: an enumeration
    is what makes a new outbound origin a diff a person has to approve, and this is the one file
    in the tree that reaches the network. A derived clause protects the property and lets the next
    origin in unreviewed. The property SHOULD be asserted too — every remote `bytes` row refuses a
    200 — but as a clause beside the list, never instead of it.
  - `www/m3.html:259`-`:261` probes **every** `REMOTE_PROVIDERS` id at the hard-coded path
    `npm/jquery@3.7.1/package.json`. If a tile row joins that list the page requests
    `https://tiles.openfreemap.org/npm/jquery@3.7.1/package.json`; if it does not,
    `src/kernel/providers.mjs:112` leaves two public-internet rows whose probe is not
    excused when the network is unreachable. Neither branch is free. **Settled 2026-12-18: a third
    category, `tile`, probed at a committed tile coordinate** — which follows from keeping the
    enumeration, since a category that has to be named per row is the same reviewable diff.

**One mechanical consequence.** `src/kernel/providers.mjs:787` throws at module load if any row's
`maxObject <= READ_CEILING` (8 MiB), because "`READ_CEILING` is the bytes a mount keeps from one
object and `maxObject` the request a provider will be asked for, so the first must be reachable
through every one of the second". **Both proposed rows are under that ceiling, so importing
`src/kernel/providers.mjs` at all would throw on the first of them** — this is not a caveat about
one row, it is the module refusing to load. That loop is about the **mount** path, so it must be
scoped to mountable rows, and `whole` rows get the
opposite assertion: a tile cap must be *small*, and a row that permits megabytes is a row that
cannot bound a pan. Both assertions stay at module load, where a table and a constant cannot drift
silently.

**A second mechanical consequence, and it is the one that could violate a licence.**
`SynthFS.listRel` calls `lookup` on **every child** of the directory it lists
(`src/kernel/synth.mjs:179`-`:186`) — which is why `/proc/idle` is rendered by a bare `ls /proc`,
and is stated in this repository as a reason that file's renderer must tolerate a context with no
window manager. Over `tilefs` the same loop is a fetch per entry: `ls /net/tiles/14/4823` would
issue one request per listed tile, from a program that asked for a directory listing and not for a
map. OpenFreeMap's terms forbid bulk downloading, so this is a terms question and not only a
latency one. **So a tile directory MUST NOT enumerate.** `#list` answers an empty array for a
coordinate directory, which makes `ls` show nothing and `cat` of a known path still work — the
shape `/proc/<pid>/fd` does not have and `/dev/trace` does. The alternative, lazy children that
`lookup` resolves without fetching, needs `lookup` to answer a `filestat` whose size is unknown
before the fetch, and §4.3's park is on `open` rather than `stat` for exactly that reason.

### 4.3 The open parks; the read stays synchronous

**This is not a new syscall**, and the mechanism exists: `src/kernel/calls.mjs:43` states that an
ops method MAY return a promise, the call then becoming PENDING with `later()` answering it, and
`later(p, job)` runs a job off the dispatch path and drops it if the call is gone
(`src/kernel/kernel.mjs:385`, constraint 57). Twelve sites call it, six with `async` bodies.

**It is not one sentence long, and three things make it bigger than it looks.**

1. **The open handler destructures synchronously.** `src/kernel/calls.mjs:348` is
   `const { decision } = got;` and `:350` tests `decision.tmpfs`. A promise there makes both
   `decision.tmpfs` and `decision.synth` `undefined`, so control falls through to `:418` and the
   tile decision is handed to `k.store.openFd` — the OPFS durable path. So the change is a new
   branch **ahead of** `:350` that recognises a pending decision, parks it under `k.later`, and
   then runs the same `F_SYNTH` construction with the settled value. Not a return type, a branch.
2. **A rejection escapes the errno mapping.** `atPath` catches synchronously
   (`src/kernel/calls.mjs:208`-`:216`); a rejected promise is not in that `try`, and a rejection
   inside a `later` body becomes a kernel-log line plus a bare `EIO`
   (`src/kernel/kernel.mjs:386`, refusal at `:405`). So the parked body MUST map `FsError` to an
   errno itself.
   Without it, M39's control "the open fails naming the host's answer" cannot pass: the reader gets
   `EIO` and the reason goes to a log they are not reading.
3. **`openDecision` is `SynthFS`'s own method, not a hook, and it is shared.** A generated
   filesystem supplies `lookup` and `list`; `openDecision` belongs to the one adapter `/proc`,
   `/dev` and `/usr` all use (D18 is titled for it), and its `bytes` field is the synchronous
   `this.bytesAt(rel)` (`src/kernel/synth.mjs:241`, method at `:116`-`:122`). So this cannot be
   two functions in a new file. Either `SynthFS` gains a declared per-mount async open — a cost
   paid by every generated mount's open path, and asserted as off for the three that have it today
   — or `tilefs` carries its own adapter and duplicates what `SynthFS` does. **That choice is not
   made here** — **settled 2026-12-18: `SynthFS` gains the declared source**, and the precedent is
   in that same constructor. `mut` was added there for edit mode (397) with the discipline this
   needs: default `null`, so `/proc` and `/dev` pass nothing and are unchanged *by construction*
   rather than by a test somebody has to keep passing. The rejected arm duplicates `#need`,
   `#info`, `node()`, the mode checks and the refusal machinery, which is a second definition of
   the decision record — and `src/kernel/files.mjs:113` already names this `openDecision` as the
   one definition of the snapshot rule.

   **`bytes` MUST NOT be the promise, and an earlier draft of this section specified both readings
   at once.** It argued for the new branch on the grounds that a promise makes `decision.synth`
   undefined — true only if the whole *decision* is the promise — and then said four lines later
   that "only a tile mount's `bytes` is a promise". **The second reading panics the kernel.**
   `openDecision` would return `{synth: true, …, bytes: <Promise>}`, so `decision.synth` is truthy,
   the existing branch installs the description, and nothing parks. Then `fstat` is synchronous and
   outside every `try` — `src/kernel/calls.mjs:613` reads `size: synthBytes(d).length`, which is
   `undefined` — and `F_SYNTH`'s `read` does `from >= have.length` (`0 >= undefined`, false) and
   then `have.subarray(...)` on a promise, which throws a TypeError in a row whose own comment says
   what that costs: "the dispatcher wraps no handler, so a throw escaping this row panics the
   kernel" (`src/kernel/files.mjs:176`). So **the promise is the DECISION**, the branch tests for it
   before `:350`, and `bytes` is a `Uint8Array` by the time any description exists.

   **The blast radius is one branch and eight justified non-reaches.** `openDecision` has nine
   call sites across five files, and the branch makes none of them async: only a tile mount returns
   a pending decision, and only the `open` handler parks on one. Each other site is
   unreachable for its own stated reason — `src/kernel/exec.mjs:215` asks `wantX` and a tile
   carries no execute bit, `src/kernel/calls.mjs:791` asks `wantW` and a tile mount answers
   `EROFS`, `src/kernel/calls.mjs:1785`-`:1788` open directories and a tile directory node is
   synchronous because only the leaf fetches, and `seed.mjs`, `hostfiles.mjs` and `tmpfs.mjs`
   never resolve under `/net`. **M39 owes a check that each of those is still true**, because
   every one of them is a path a later edit could make reach a tile.

**Edit mode supplies the precedent, and reopens one question.** `F_SYNTH`'s `close` already
returns a promise that `settle` parks on (`src/kernel/files.mjs:206`-`:208`), so "a synth row
returns a promise and the caller parks" is no longer a mechanism this design has to argue for — it
is a shape the tree ships, and `close` was chosen there because "a save is one request rather than
one per buffer". The question it reopened is **where the tile's park belongs**, since `settle` on a
first `read` would keep the open cheap and reuse the row edit mode just proved. **Settled
2026-12-18: the park is at `open`**, on the atomicity argument below. What the rejected arm costs
is the thing that makes a tile a file: a process reading one tile in two `read()` calls could
straddle two different tiles, and `stat` would have to answer before any bytes existed.

What survives intact: the fetch happens at `open` rather than `read`, which is where the snapshot
already happens, and which is what makes a tile atomic — a process reading a tile in two `read()`
calls cannot see two different tiles, for the same reason `/proc/<pid>/status` cannot show two
different moments. `F_SYNTH` reads stay a `subarray` over that snapshot
(`src/kernel/files.mjs:127`) and are not touched.

**There is no non-blocking escape hatch, and one cannot be assumed.** `src/abi.mjs:285`-`:287` is
the complete `O_*` set and has no `O_NONBLOCK`; `src/kernel/calls.mjs:1698` refuses unknown flags
precisely so "a caller from assuming O_NONBLOCK semantics" cannot. A program that must not park
must therefore pre-warm the tile it is about to need while it is not parked, and an `O_NONBLOCK`
would be an ABI addition — a flag, a `selfTest` row and a `docs/ABI.md` edit — which this design
does not propose.

A program's loop is otherwise the shape `src/bin/files.mjs` already uses for decoding: poll, open a
tile (parked, interruptible — a signal waits one chunk, 10 µs p99, constraints 86–89), read, decode
in an awaited turn, draw.

### 4.4 The cache, and the budget that makes a pan not be a sweep

OpenTopoMap's terms forbid bulk downloading, and §3 measured the opening view at 0.7–1.3 MB. Both
make a bound mandatory rather than prudent.

- **Cache.** Keyed by `(source, z, x, y)`, LRU, bounded in **bytes** and not entries, because §3
shows one tile ranges 22 KB to 333 KB. Proposed ceiling 8 MiB, which is about one screen at the
default view plus its neighbours, and which is `READ_CEILING`'s number for a reason that does not
apply — so it must be its own constant with its own derivation beside it.
- **Budget — two limits, settled 2026-12-18.** A per-process tile allowance over a rolling window
under a system-wide ceiling, each refusing with `-EAGAIN`. Two numbers because the one-number
forms fail in opposite directions and both failures are real: a per-process allowance alone lets
two map windows double the rate a host sees from one reader, and a system allowance alone makes
one program's pan another program's refusal, with the cause living outside the process that got
refused. Both are rate limits on an outbound capability, so both belong in `src/abi.mjs` as data
and MUST be asserted as data, not by a check that waits for one (P12, `docs/PRACTICES.md:260`).
**A refusal MUST name which limit refused it**, or the two are one limit with a vague error: the
per-process case is the program's own pan to slow down and the system case is not.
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

**The relief layer joins this pipeline below the vector rules, and it is the cheap half.** D-m
puts liberty's `natural_earth` layer in scope. Transcribed from the style on 2026-12-18 rather
than assumed (P21): source `ne2_shaded`, type `raster`, `tileSize` 256, source `maxzoom` 6, layer
`maxzoom` 7 — so it is overzoomed one level and drawn at zoom 7 and below — with
`raster-opacity` an exponential-1.5 interpolation from 0.6 at zoom 0 to 0.1 at zoom 6. Measured
tiles: 183,653 B at `0/0/0`, 115,139 at `3/2/3`, 95,259 at `4/4/6`, 120,933 at `6/18/24`.

Three things follow. It is a **PNG**, so it decodes through `createImageBitmap` — the one
capability constraint 318 has already proven byte-exact in both engines, unlike the `ctx.fill()`
and `ctx.fillText()` that §9.1 still has to establish, so the relief path carries materially less
risk than the vector one. It is `drawImage` under `globalAlpha` **before** any vector rule, because
`raster-opacity` is a blend under the land and not over it. And it is **invisible at the default
camera**: zoom 10 is past the layer's `maxzoom` of 7, so a reader who never zooms out never sees
it, and a proof that samples the default view proves nothing about it. M40's clause for it MUST be
taken at zoom 6 or below.

**One capability this rests on is not yet measured in both engines, and P6 forbids resting on it
until it is.** Constraint 318 proved `createImageBitmap` plus `getImageData`; it did not prove
`ctx.fill()` over a path, `ctx.fillText`, or a `getImageData` of a 760×520 canvas, in the stripped
realm, under the live CSP, in Chrome *and* Firefox. §9 makes that the first probe, before any
renderer code.

### 5.3 The frame budget, computed

From `fbShape(w, h, strips)`, which derives rows, chunks, append recopy and syscalls per frame
from `MAX_INLINE` of 65,404:

**Three budgets bound a frame and not one, which is the correction that rewrote this section.**
`fbShape` prices the strips; it does not know about `src/kernel/dataobj.mjs`, where `DataMgr.set`
refuses a payload over `DOBJ_MAX_BYTES` (1 MiB) with `-EFBIG` at `:215`-`:218` and a *manager-wide*
total over `DOBJ_BUDGET_BYTES` (8 MiB) with `-ENOMEM` at `:220`-`:225`, and `create` refuses a
process's 33rd live object with `-EMFILE` at `:172`. A table that reports only `fbShape` reports
cost where the real answer is refusal.

| surface, in DEVICE px | best legal shape | syscalls/frame | bytes/frame | append recopy |
| --- | --- | --- | --- | --- |
| 320×200 (doom's surface) | 4 strips × 50 rows | 5 | 256,032 | 0 |
| 720×480 | 24 strips × 20 rows | 25 | 1,382,592 | 0 |
| 760×520 | **26 strips × 20 rows** | 27 | 1,581,008 | 0 |
| 1024×768 | 32 strips × 24 rows | 65 | 3,145,984 | ~2.09 MB |
| 1520×1040 (760×520 CSS at dpr 2) | 26 strips × 40 rows | 105 | 6,323,408 | ~10.2 MB — **75% of the whole system's object budget** |
| 1170×2490 (a 390×844 phone at dpr 3) | none at 8 MiB; **15 strips under D-t** | — / 181 | 11,653,440 | `-ENOMEM` / 11.1 MiB |
| 1640×2320 (an 820×1180 tablet at dpr 2) | none at 8 MiB; **16 strips under D-t** | — / 241 | 15,219,432 | `-ENOMEM` / 14.5 MiB |
| 2560×1520 (a 1280×760 laptop at dpr 2) | none at 8 MiB; **16 strips under D-t** | — / 241 | 15,564,808 | `-ENOMEM` / 14.8 MiB |
| 3840×2120 (4K maximized, dpr 1) | **no legal shape, under either budget** | — | — | `-EFBIG` at every strip count |

**The last four rows were published as costs and are refusals at the budget that ships today.**
An earlier draft of this table
gave them as 181, 262 and 513 syscalls with 29.4 MB, 68.3 MB and 251 MB of recopy, and §5.3's prose
then negotiated them — "a map is not a game, which is the reframing that makes the chunked rows
negotiable". They are not negotiable; they are unreachable. A program that drew them would write
strips until the budget ran out and then take `-ENOMEM` mid-frame: at 3840×2120 the refusal lands
around strip 9, leaving eight strips of a new frame over the rest of the old one — a half-stale
banded window with one errno nobody is reading. **No height near a true 4K maximized box has any
legal shape at all** (3840 × 2080 through 2160, every divisor of each, all refused), which also
means the earlier row labelled "4K, maximized" named a box no 4K screen produces: 2160 minus
`TASKBAR_H` of 40 is 2120, and the heights that *were* printed had been chosen because the strip
count divided them.

**D-t changes three of those four rows and cannot change the fourth, and the asymmetry is the
finding.** Recomputed against the real `fbShape`, `DOBJ_MAX_BYTES` and `DOBJ_CAP` with the budget
raised to 64 MiB: the phone becomes legal at 15 strips and 181 syscalls, the tablet and a dpr-2
laptop at 16 strips and 241, and **a maximized 4K frame stays refused** — not by the total at all.
One row 3840 px wide costs 15,360 B, so a 1 MiB object holds 68 rows; 2120's divisors at or below
`DOBJ_CAP`'s 32 are 1, 2, 4, 5, 8, 10 and 20, the most strips allowed is therefore 20, and 106 rows
is 1,628,168 B — **1.55× the per-object ceiling, at the most favourable legal strip count there
is**. The next divisor is 40, over the per-process object cap. So the refusal is `-EFBIG` from
`DOBJ_MAX_BYTES` crossed with `DOBJ_CAP` and the requirement that strips divide the height, and no
figure in `DOBJ_BUDGET_BYTES` reaches it.

**So D-p and D-t are complementary and neither makes the other redundant.** Raising the budget is
what lets a phone, a tablet and a retina laptop draw a full-window frame at all; the window cap is
what keeps any reader off the shapes that have no expression. And **the cap's number stops being a
budget question and becomes a frame-cost one**: 241 syscalls a frame against the default window's
27 is the figure that has to be defensible, which is §9.3's measurement and not arithmetic.

**The column is device pixels, and that is the whole trap.** `WEV_CLIENT` reports the client
content box in DEVICE px with the ratio riding the record, "the unit `win_surface` takes"
(`src/abi.mjs:440`-`:445`) — while a program's layout constants are CSS px. So a 760×520 CSS window
on a dpr-2 display has a 1520×1040 client box, and a surface that simply tracked it would cost the
last row of the table: 105 syscalls and 10.2 MB of kernel-side recopy a frame, against the 27 and 0
that the 760×520 row promises. Re-derived from `fbShape` and `DOBJ_CAP` directly, not read off the
earlier row.

A chunk-free strip at 760 px wide needs `rows <= 21`; at 1520 px it needs `rows <= 10`, which wants
104 strips. **Past about 760 device px wide no legal shape avoids the recopy at all**: at 1024×768
a chunk-free strip needs 15 rows or fewer, so at least 52 strips and — since `fbShape` computes
`rows = h / strips` (`src/abi.mjs:2442`) and `encodeBitmap` refuses a pixel count that is not
`w × h × 4` (`src/abi.mjs:2415`) — the smallest *integral* chunk-free count is 64, against a
`DOBJ_CAP` of 32.

**So the surface is chosen, not inherited, and doom is the precedent.** `src/bin/doom.mjs` asks for
320×200 inside a 960×600 CSS window and says why: "Larger than the surface on purpose … so a surface
pixel is visibly not a device pixel" (`src/bin/doom.mjs:44`-`:45`). A map must make the same call
explicitly — cap the surface at a device-pixel budget and let the compositor scale the rest —
because the alternative is a window that silently costs four times as much on the machine the
owner actually uses. What `WEV_CLIENT` is for here is the *aspect and the ratio*, not a promise to
match the box pixel for pixel.

**The window is dynamic and the surface is bounded, settled 2026-12-18 — and the two are not the
same decision.** The owner's instruction is that the window size follows the reader's screen,
because this is a site other people open on other resolutions. That is also what the system already
does without being asked: a normal window is mapped MAXIMIZED on a small screen, and the test is
about the screen and never about the window (constraint 369, 372). So a fixed 760×520 was wrong,
and this design no longer states one.

What cannot follow the screen is the *surface*, and the table above is why.

**An area ceiling is necessary and NOT sufficient, and treating it as sufficient was this design's
second arithmetic error.** The reasoning that produced one runs: a chunk-free strip needs
`BITMAP_HEADER + w × rows × 4 <= MAX_INLINE`, so `rows <= (MAX_INLINE − BITMAP_HEADER) / 4w`, and
`strips <= DOBJ_CAP` bounds the product at `((MAX_INLINE - BITMAP_HEADER) / 4) * DOBJ_CAP` =
523,168 device px, "about 723 px square and independent of aspect ratio". Every step is right and
the conclusion does not follow, because **`strips` must also DIVIDE `h`** — `fbShape` computes
`rows = h / strips` (`src/abi.mjs:2442`) and `encodeBitmap` refuses a pixel count that is not
`w × h × 4` (`:2415`). Checked rather than assumed: **982×532, 723×723 and 874×598 — the three boxes
that reasoning names — have ZERO legal chunk-free shapes between them.** Only about half of all
area-fitting boxes have any.

So the surface is chosen by **a search over divisors, not by an area formula**, and the honest
ceilings are lower than the formula's:

| aspect | largest legal chunk-free box | shape | syscalls/frame |
| --- | --- | --- | --- |
| 760:520 | **842×576** (484,992 px) | 32 strips × 18 rows | 33 |
| 16:10 | 893×558 (498,294 px) | 31 strips × 18 rows | 32 |
| 1:1 | 704×704 (495,616 px) | 32 strips × 22 rows | 33 |

**And every one of those takes all 32 objects, which the tree already has a discipline against.**
`DOBJ_CAP` is live objects per *process*, and `src/bin/files.mjs:1055`-`:1066` sets
`DOBJ_RESERVE = 4` with its reason stated: a cache allowed to fill the cap "would make the next Copy
answer `-EMFILE`, which is a file manager that stopped being able to copy because a reader
scrolled." A 32-strip map is that defect with a different noun — the reader's next Copy or drag gets
`-EMFILE`. Honouring the same reserve gives **789×540 (426,060 px) at 27 strips and 28 syscalls**,
and that, not 523,168, is the figure the bounded tier should be sized from.

The compositor stretches the result, and that stretch is not hoped for: `pinned` in
`src/wm/surface.mjs` is MEASURED and not declared, and a surface smaller than its container keeps
`width: 100%` — the behaviour `src/bin/doom.mjs` and `src/bin/imgview.mjs` both already depend on.
A constant belongs in `src/abi.mjs` beside `fbShape` and MUST NOT be spelled as a number; what it
cannot be is a bare area that callers divide by an aspect.

**The consequence, stated rather than discovered: a 4K reader gets a bigger map, not a sharper
one.** That is doom's bargain and it is a worse one here, because labels are glyphs and not 1993
pixels. §5.4 already concedes the type will not look like liberty; this is the second half of that
concession and §9.1 is where `fillText` at the scaled size gets looked at by a person.

**And a map is not a game, which is the reframing that makes the chunked rows negotiable.** Doom
repaints on a clock; a map repaints on a gesture and is still between gestures. 10.2 MB of recopy
once at the end of a pan is a different quantity from 10.2 MB thirty-five times a second, and
nothing in §3 or §5.3 has priced the difference. That is why open question §11.1 is coupled to this
one: whole-tile panning could afford a surface this ceiling refuses, and smooth panning cannot
afford even the 760×520 row without a browser-measured frame figure, which §9.3 says does not
exist.

Two programs already size a surface from the client box — `src/bin/files.mjs:1978` and
`src/bin/editor.mjs:1332`, both `env.win.surface(made.fd, Math.round(clientW), Math.round(clientH))`
— so re-surfacing on `WEV_CLIENT` is well-trodden; what has no precedent is re-deriving a *strip
shape* on resize, since both `fbShape` callers use a fixed `W` and `H`.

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
the glyphs, the metrics and the halo are the platform's. §4.2 refuses a glyph row and this section
inherits the reason: `fonts/{fontstack}/{range}.pbf` has two string slots and no integer grammar,
so the SDF path wants an outbound origin with no bounded caller behind it. Whatever milestone
builds that path owes the row; the first one must not pretend to it.

Note the system already refuses to hand a process a measuring capability for its own text — the
measured glyph advances are data in `/dev` and "a program reads the numbers that were measured
once, and cannot ask for one that was not". An in-process canvas sidesteps that by measuring its
own bitmap, which is a widening of what a process can learn and should be named in the decision
log, not discovered later.

### 5.5 Two renders, and a window that stops growing

Settled 2026-12-18, both halves by the owner, the second after the cost below was put to them.

**The render is two-tier: bounded while moving, full while still.** A map is static between
gestures, so the expensive frame is paid once per gesture rather than thirty-five times a second.
During a drag or a zoom the surface is the bounded one of §5.3 — 789×540, 27 strips, 28 syscalls,
no recopy — and when the gesture settles the frame is re-rendered once at a higher resolution.
**This largely moots §11.1**: the smooth-versus-whole-tile question was about what a *pan frame* may
cost, and a pan frame is now the cheap tier by construction.

**"At the window's own resolution" is wrong, though, and the ABI says so without a measurement.**
The sharp tier is bounded by the same three budgets, and the binding one is `DOBJ_BUDGET_BYTES`:
past about **2,093,553 device px** no strip shape is legal at any divisor — 1749×1197 at this
window's aspect is the largest, at 19 strips and 134 syscalls. So the sharp tier cannot follow a
large window either, and a 4K maximized map has no sharp frame at all.

**That ceiling is also where D-p's cap comes from, which is better than owing it to §9.3.** A window
whose client box exceeds the sharp tier's ceiling is a window whose sharp tier silently does not
exist, so the cap is **the box at which a 1:1 render is still legal** — an ABI consequence, not a
preference, and derived from `MAX_INLINE`, `BITMAP_HEADER`, `DOBJ_CAP`, `DOBJ_MAX_BYTES` and
`DOBJ_BUDGET_BYTES` rather than measured. What §9.3 still owes is not the cap but whether a frame
that large is *fast* enough to be worth drawing.

**One policy question the arithmetic cannot answer.** At its ceiling the sharp frame holds 8,374,364
B — **99.8% of `DOBJ_BUDGET_BYTES`, which is manager-wide and shared with every other program**. A
map at full stretch would leave nothing for any other program's clipboard, drag payload or thumbnail
cache, and `src/bin/files.mjs` would start refusing its own thumbnails. The map MUST take a declared
*share* of that budget rather than what is left, and the share is a number a person picks: §11.3.

What remains of §11.1 is narrower — how a settle is detected, and what a reader sees in the
interval, which §5.5's own re-surface finding makes sharper than it looks.

**The tile fetch follows the BOUNDED surface and never the window**, which is what keeps the
opening view a constant. Tiles are 512 CSS px (absent from the TileJSON, so MapLibre's vector
default) and the bounded surface is at most about 982×532 whatever the window, so the opening view
is **9 tiles and about 1.6 MB from 760×520 to 4K**, and 6 tiles on a phone. Fetching for the window
instead costs 54 tiles and 9.7 MB on a maximized 4K screen — more than `/usr`'s whole 9,012,843 B
mount, for one screenful before any pan, and past the budget D-i sets. The sharp tier re-renders
the tiles it already has; it does not fetch deeper ones.

**And the window itself stops growing — which is a change to shared window-manager code, not to
this program.** There is no per-window maximum in the tree: `src/wm/window.mjs:41`-`:42` declares a
`MIN_W`/`MIN_H` floor of 220×120 and `clampBox` (`:103`-`:104`) clamps a box to the *desktop*, with
no ceiling anywhere. So a cap needs all of:

1. **A selector carrying the NUMBER, kernel-side — and the CLAMP page-side.** `WIN_SET_*` runs 1 to
   6 (`src/abi.mjs:563`-`:581`); this is a seventh, and it must also join the collision assertion at
   `src/abi.mjs:3893`-`:3894` or the module-load check silently stops covering it. **The first draft
   of this section said the enforcement must be kernel-side and was wrong**, by a rule stated three
   times in the code: `src/kernel/wins.mjs:179`-`:181` — "the kernel records geometry and never
   computes it, because the surface it would have to measure is in the other agent" — `:587`-`:589`
   — "The kernel RECORDS geometry; it never decides it" — and `src/kernel/calls.mjs:1133`-`:1134`,
   "the page owns the clamp (`src/wm/window.mjs`) and reports back what it did, so the kernel's
   recorded box is never a geometry no frame ever had." Constraint 226 and
   `src/wm/winhost.mjs:649`-`:651` govern the **show state**, not the box; a page-side ceiling is
   not a second authority, it is the *same* authority that already owns `MIN_W`/`MIN_H`. A
   kernel-enforced area cap is worse than untidy: the kernel has no client box until the page
   measures and reports one, and `src/wm/winhost.mjs:1552`-`:1558` forbids deriving it, stating that
   the client box is measured and never modelled. So it could only refuse *after* the illegal frame
   was laid out, giving one rubber-band correction per grip sample. **Kernel owns the number;
   the page applies it**, which is exactly how a docked box already travels
   (`src/kernel/wins.mjs:1246`-`:1255`). **Default 0 meaning no cap**, so every existing window is
   unchanged by construction — the discipline `mut` and `sinks` already use in
   `src/kernel/synth.mjs`. It also needs a role refusal beside `setState`'s and `setRole`'s
   (`src/kernel/wins.mjs:1218`-`:1221`): a capped `WROLE_DESKTOP` leaves bare page no icon can be
   dropped on, and a capped `WROLE_SCREENSAVER` leaves the taskbar on screen.
2. **TWO clamp sites, not one, because `apply` bypasses `clampBox` for every docked state.**
   `src/wm/window.mjs:411`-`:414` is
   `this.placed = docked || (… clampBox(this.box, this.surface()))` — so a ceiling written only in
   `clampBox` is **silently dead for `WST_MAX`, `WST_SNAP_L` and `WST_SNAP_R`**, and the symptom is
   a cap that holds for a grip drag and not for Maximize, with nothing raised. The cap must live in
   `boxForState` **and** on the normal-state path. And `clampBox` is not free to change: it is a
   committed two-argument pure function that `bench/m4a-window/probe.mjs:8` imports *because* it is
   pure, with 12 declared labels and constraint 168 recording the subsets — so a third argument
   moves that probe, which §10 must own.
3. **`WST_MAX` stops meaning the work area, and that is a presentation and gesture change, not only
   a docstring.** `src/wm/window.mjs:396` is `if (state === WST_MAX) return { ...wa };`, and `:384`
   says "`WST_MAX` means 'as big as a window may be'" — no longer the same sentence under a cap, so
   the docstring MUST be edited in the same change. But `state === WST_MAX` also drives
   `is-maximized` (`:430`), which is `border-radius: 0` and `.window-grip { display: none }`
   (`src/wm/aero.mjs:715`-`:722`), and `#startResize` (`:707`) and `#barKey` (`:806`) both refuse on
   the **state** and not on whether the box is actually the work area. A capped maximized window is
   therefore square-cornered, un-resizable and un-movable while floating in the middle of a desktop.
4. **FIVE routes reach Maximize, and disabling the caption button reaches one.** The others are the
   caption **double-click** (`src/wm/window.mjs:282`-`:285` → `toggleMaximize` `:444`-`:446`), its
   touch **double-tap** twin (`src/wm/winhost.mjs:709`-`:714`), **Ctrl+ArrowUp**
   (`src/wm/window.mjs:787`-`:797`, with Ctrl+Left/Right for the snaps), and the **taskbar window
   menu's own Maximize row** (`src/wm/taskbar.mjs:1121`-`:1123`), which carries its own
   `disabled: entry.state === WST_MAX` test in a different file. A reader right-clicking the taskbar
   button gets a live Maximize that does nothing — this repo's own "a live-looking button that
   silently does nothing is the defect", reproduced by the item meant to honour it. **And `maxBtn`
   is Maximize *or* Restore depending on state** (`:495`-`:496`), so "disabled at the cap" read
   literally disables Restore and strands a window with no grips, no keyboard move and no way back.
5. **A disabled caption button is currently pixel-identical to a live one.** `src/wm/aero.mjs` has
   no `.title-box:disabled` or `[disabled]` rule, and `.title-box:hover` (`:525`) carries no
   `:not(:disabled)` — unlike `.band-chev` (`:1023`), `.tray-icon` (`:1118`) and `.shell-row`
   (`:1184`), each of which has both. So `maxBtn.disabled = true` keeps its gradient, its
   `cursor: pointer` and its hover glow. `.title-box[hidden]` at `:549` is the precedent that a
   caption button's state needs an explicit rule here.
6. **`WIN_SET_BOX` bypasses all of the above, and it is the route this program itself uses.**
   `src/kernel/calls.mjs:1130`-`:1136` validates only `w < 0 || h < 0`; `WinHost.#box`
   (`src/wm/winhost.mjs:1530`-`:1536`) assigns the box and calls `apply()`. A capped window asking
   for 4000×3000 is clamped to the desktop and is four times its cap. This is a second argument for
   item 1's split: a page-side clamp catches it by construction, a kernel-side area cap does not.
7. **Aero Snap is free if item 2 is done and broken if it is not.** `#renderSnap` reads
   `this.boxForState(this.armed)` (`src/wm/window.mjs:680`) precisely "so it cannot promise a
   rectangle the window will not take" (`:661`-`:663`). The top edge arms `WST_MAX` and not a third
   state (`:655`), so items 3 and 7 are one mechanism there. **What is not addressed anywhere:** a
   capped `WST_SNAP_L`/`WST_SNAP_R` is not half the screen, and the ghost will faithfully promise
   whatever it is.
8. **The eight resize grips must stop at it.** `src/wm/window.mjs:738`-`:749` is the grip
   arithmetic and handles only the floor. This is the one item the first draft had right, and
   `www/m16.html:416`-`:427` is its gate.

**And one thing the cap cannot do without a decision that is not yet made: coexist with the
small-screen fill rule.** `WinHost.#create` asks `WST_MAX` unconditionally for every `WROLE_NORMAL`
window whose work area fails `screenMustFill` (`src/wm/winhost.mjs:671`-`:674`), and that test reads
the work area and two defaults with no per-window term. So on a 390×844 phone at dpr 3 — a client
box near 2.8 M device px against `FB_AREA_MAX`'s 523,168 — the kernel grants `WST_MAX`, item 3's
`boxForState` returns the capped box, and the map opens as a small square in the corner of the
phone, wearing `is-maximized` and therefore holding no grips and no arrow-key move. **That is the
exact state constraints 369 and 372 exist to prevent, reached through the cap instead of through the
placement**, and warning the implementer not to merge the two rules (below) does not prevent it —
the two meet in the geometry without either calling the other. The honest resolutions are
materially different from each other and from what D-p records, so **this is an open question and
not a detail**: §11.2.

**The cap's NUMBER is owed to §9.3 and is deliberately not written here.** It cannot be a CSS
figure, because the cost it exists to bound is in device px and the ratio is the reader's: 760×520
CSS is 395,200 device px at dpr 1 and 1,580,800 at dpr 2, which are the no-recopy row and the
10.2 MB row of §5.3's table. So the cap is **an area in device px on the client box**, derived from
what the sharp tier may cost — and §9.3 says that frame has no browser-measured figure at all, only
node's 35.65 fps upper bound. Writing a number before that measurement is how this design would
commit to a frame cost nobody has priced, which is the thing §11.1 is open about. What is settled
is the mechanism and the five places it touches; what is owed is one derived constant with its
derivation beside it.

**The trap beside it is constraint 372, and it is close enough to touch.** That constraint exists
because asking "does THIS window's requested box fit" instead of "is the SCREEN small" silently
removed all 46 of M16's expectations — and M16 deliberately drives a resize grip at a box bigger
than the desktop. A per-window maximum is a per-window box test living one function away from the
test 372 forbids. **The cap MUST NOT be implemented by making the small-screen maximize rule
consult it**: the floor that maximizes on a phone and the ceiling that stops a 4K window are
independent, and merging them re-creates 372 exactly. M16's count is the gate on that.

---

## 6. The program

`src/bin/maps.mjs`, an ordinary windowed process. Its only import is `/src/abi.mjs` plus whatever
`PROGRAM_IMPORTS` grows for the style table — `src/kernel/exec.mjs:42` matches a specifier by
equality, and a miss is `-ENOEXEC` at spawn, so `src/mapstyle.mjs` must be added there or inlined.

| | |
| --- | --- |
| **Window** | dynamic, following the reader's screen (§5.3), **up to a cap it cannot be grown past** (D-p, §5.5). 760×520 is webxp's Base map size and the opening request on a desktop; the kernel maximizes it on a small screen without being asked (369, 372). Three sizes that must not be confused: the window, the cap on it, and `FB_AREA_MAX` on the surface inside it |
| **Pan** | pointer down records an anchor; every move with a button held is a sample. The kernel preserves intermediate samples deliberately (`src/kernel/wins.mjs:482`), capture keeps a drag alive off-canvas, and a leave must clear the anchor, tested as `ev.mods & WPTR_LEAVE`, because a leave carries no position |
| **Zoom** | `WEV_WHEEL` carries its own aim point, which is the anchor a zoom-about-the-cursor needs and the only one available. `Ctrl`+wheel as a second axis is already shipped precedent at `src/bin/files.mjs:4465` |
| **Keyboard** | arrows pan, `+`/`-` zoom. A key is bytes or a keysym and never both |
| **Switcher** | a menu a process raises (M20), one row per basemap — **two rows**, `simple` and `geography`, since D-k keeps `satellite` out |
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
**Asked and answered 2026-12-18: it does not ship.** So the switcher carries two rows, not three,
and the absence is a stated licence position rather than an unfinished feature.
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
| **D-d** | The *open* parks; reads stay synchronous | A new blocking description kind. The snapshot already happens at open, `src/kernel/calls.mjs:43` already permits a promise, and a tile read in two calls must not straddle two tiles |
| **D-e** | The paint table is derived and committed | Fetching and interpreting liberty's 111-layer style at runtime, which is a style-spec interpreter on the first frame's critical path |
| **D-f** | Labels via `fillText`, divergence declared | An SDF glyph pipeline, which is a text renderer and a milestone of its own. §4.2 refuses the glyph row it would need |
| **D-g** | Flat, north-up, no compass | Porting the satnav tilt. There is no 3D camera to tilt, and a compass over a fixed bearing is furniture |
| **D-h** | `SynthFS` gains the declared async source | `tilefs` carrying its own adapter, which is a second definition of the decision record. `mut` is the precedent: added to that same constructor for edit mode (397), default `null`, so the existing mounts are unchanged by construction |
| **D-i** | Two budget limits, per-process under a system ceiling | Either one alone. A per-process allowance lets two windows double the host's rate; a system allowance makes one pan another's refusal. Both failures are real, so both numbers exist and a refusal names which one it was |
| **D-j** | `REMOTE_PROVIDERS` stays enumerated | Deriving it by strategy, which protects the property and lets the next outbound origin land without a diff anyone approves. The property is asserted beside the list, never instead of it |
| **D-k** | `satellite` does not ship | Shipping it with the risk flagged. Esri's terms are unconfirmed for this use; a challenge page documenting that is not an OS published with the button wired |
| **D-l** | The program is `maps` | `mapview`, after this tree's `imgview`. GNOME's name won; the icon leaf is invented either way, `doom.png` being the precedent |
| **D-m** | Liberty's `ne2_shaded` relief is in scope | Dropping it as a stated divergence. It costs a third enumerated row but no third origin, and it decodes through the one capability already proven in both engines. It draws only at zoom 7 and below, so it is invisible at the default camera and needs its own clause |
| **D-n** | The window follows the reader's screen; the surface is bounded by a derived area | A committed window size. Other people open this site at other resolutions, and the system already maximizes a normal window on a small screen (369, 372). The surface cannot follow, because `FB_AREA_MAX` is 523,168 device px and a dpr-2 window of 760×520 CSS is three times that |
| **D-o** | Two renders: bounded while a gesture runs, full when it settles | One render path at either resolution. Always-bounded leaves a 4K reader's labels soft at 3.9× upscale; always-full costs 513 syscalls and 251 MB of recopy a frame on a maximized 4K window. A map is static between gestures, so the sharp frame is paid once per gesture |
| **D-p** | The window stops growing at a cap | Letterboxing the map inside a window that grows freely, which costs nothing outside `src/bin/maps.mjs`. The owner chose the window cap with that cost stated. It needs a seventh `WIN_SET_*`, enforced kernel-side per constraint 226; `WST_MAX` stops meaning the work area and its docstring changes with it; Maximize is drawn disabled at the cap; Snap must not arm past it; the grips must stop at it. §5.5 carries the constraint-372 trap beside it |
| **D-q** | Tiles are fetched for the bounded surface, never for the window | Fetching to cover the window, which is 54 tiles and 9.7 MB on a maximized 4K screen — more than `/usr`'s whole mount for one screenful. Following the surface holds the opening view at 9 tiles and ~1.6 MB on every screen from 760×520 to 4K |
| **D-r** | The cap is an AREA, with the work area's aspect ratio preserved | A maximum width and a maximum height. The constraint behind the cap is `w * h * 4` bytes, so it is an area, and a per-axis clamp answers a question the budget never asked. **It also dissolves the phone case rather than carving it out**: a portrait phone's work area is 313,560 px and a landscape one's 295,400, both UNDER a 484,992 px cap, so maximize fills a phone exactly as it does today and constraints 369 and 372 are untouched. A per-axis cap would have clamped a 390x804 phone to 390x576 and left 228 px of dead screen under a window whose whole purpose is to fill it. Settled with the owner 2026-12-18 |
| **D-s** | Where the cap binds, Maximize is drawn disabled | Growing to the capped box and wearing the maximized chrome, which on a 4K screen is a window covering 24% of the display with square corners, hidden grips and a Restore button. This repo already answers it: a live-looking button that silently does nothing is the defect, and Windows 7 draws an inapplicable caption command disabled. **The grips stay live** — a capped window can still be made smaller, so it is Maximize alone that is inapplicable. It binds on a laptop and up and NOT on a phone, which follows from D-r rather than being a second rule. Settled with the owner 2026-12-18 |
| **D-t** | `DOBJ_BUDGET_BYTES` is raised to one maximum surface's pixels, DERIVED, as its own change before the map | Giving the map a share of the 8 MiB that ships. **The two budgets are inconsistent by 32× and nothing had noticed**: `SURFACE_MAX_PX` lets ONE window own a 16 M px surface while `DOBJ_BUDGET_BYTES` lets EVERY live blit payload total 2 M px, so a program cannot paint one eighth of its own maximum legal surface. Only doom blits a whole frame, at 320×200 and 3% of the budget, which is why the gap was invisible. The two were also justified differently: `SURFACE_BUDGET_PX` is "just above the 58–63 M device-px wall gap-04 measured", while `src/abi.mjs:1020` calls the object budget "the surface budget's argument applied to the other kernel-owned allocation" — the principle without a number. **Derived from `SURFACE_MAX_PX * 4` rather than written as 64 MiB**, so it cannot drift, and the control writes itself: under the floor a program cannot paint its own surface. `THUMB_CAP` derives from it and moves with it. **Measuring the real heap wall was rejected** as a machine-specific figure where a derived one needs no re-measuring. Settled with the owner 2026-12-18 |

---

## 9. What must be measured before any code

P6 is explicit: the second engine is asked **before** a design rests on a capability, not before
the milestone is reported done. Five probes, each cheap, each in both engines.

1. **Can a process fill a path?** `OffscreenCanvas` + `ctx.fill()` + `ctx.fillText()` +
`getImageData` at a surface within `FB_AREA_MAX`, inside the stripped realm, under the live CSP,
Chrome and Firefox. **The whole renderer rests on this and constraint 318 does not cover it.** If
`fill` is reachable but `fillText` is not, §5.4 becomes the only label path and the milestone
shrinks. D-n adds a second half that is a person's judgement and not an assertion: the same labels
drawn at the bounded surface size and **scaled up to a large window**, looked at, because a map
whose type is unreadable on a 4K screen fails no pixel clause.
2. **What does an MVT cost?** Decode time for `10/301/385` (179,750 B) and `14/4824/6156`
(333,097 B), in-process, both engines. Against a 28 ms pace this is the number that says whether a
pan is interactive or a slideshow.
3. **What does a real frame cost in a browser?** M33 publishes 35.65 fps at a 28 ms pace from
   **node**, as an upper bound, and `bench/m33-fb/` holds no results artifact. 26 strips at
   1.58 MB a frame has no browser-measured figure at all. Measure before sizing the window.
   **Two numbers now hang off this one probe**, and both are constants a reader meets: D-p's window
   cap, which is an area in device px derived from what the sharp tier may cost, and §11.1's settle
   interval. Measure the chunked rows too — 1024×768 and 1520×1040 — and not only the free one,
   because the whole point of D-o is that a recopy paid once per gesture may be affordable where
   the same recopy paid per frame is not, and nothing in this document separates those two.
4. **Do the hosts still answer as §3 says?** The table in §3 becomes a committed probe, per
`docs/LEARNING-MODE.md`: *"A provider that silently stops supporting `Range` or CORS would make a
page show a clean picture of a broken device. The probe … belongs in the suite so the build fails
instead."* Its negative control is the HTML-fallback stub of §4.5. **An earlier draft said it
extends `bench/coep-tiles/` rather than starting beside it. That rig cannot be run.** Verified: the
directory holds `nocors/`, `plain_server.py`, `probe.py` and `README.md`; `probe.py:6` launches a
`serve.py` and `:8` a `plain.py` that are not there, and the page it drives lives in the `../webxp`
sibling checkout and is absent from this machine. So **D14 rests on a measurement nothing in the
tree can reproduce**, and this probe owes the whole rig rather than an extension to one — which
makes §9.4 larger than it looked and is the reason step 1 of the plan is sized the way it is. The
old rig is a citation (`docs/PRACTICES.md`: a stale probe is deleted and its measurement cited from
the commit that holds it), not a starting point. **It must probe per PATH and not per host**,
because §3 measured one origin answering 200 on two prefixes and 206 on a third: a probe keyed by
host would
read `tiles.openfreemap.org` off whichever path it happened to ask for and call that the row's
behaviour.
5. **How many tiles does a pan pull?** Drive the real gesture and count. The budget in §4.4 is a
guess until this exists, and OpenTopoMap's terms turn a wrong guess into a terms violation.

**Before the provider rows are written**, and not after: load the `builder-security` skill and check
ARCC. `docs/LEARNING-MODE.md` already names this for a bucket policy; adding two outbound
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
`src/bin/maps.mjs`; the MVT reader; the relief raster path; `FB_AREA_MAX` and the surface
derivation; the two-tier render and its settle detector; the strip renderer; pan, zoom, the
switcher, the credit; the man page; the desktop entry; the icon.

**And one thing that is not this program's at all.** D-p's window cap is a seventh `WIN_SET_*`, a
kernel-side field on `WinMgr`, four edits in `src/wm/window.mjs` and a `docs/ABI.md` row — shared
code every other program's windows pass through. **It SHOULD be its own change, landed and gated
before `maps` depends on it**, for the reason `MILESTONES.md` gives for milestone order generally:
a single milestone would hide which half broke. A map that draws correctly inside a cap that
silently mis-clamps every other window is a green milestone and a regression.

**Proof.** The window opens at `[-73.95, 40.7]` zoom 10 on `simple`, and what a reader would
actually hit is asserted rather than a property that implies it: the credit is hit-tested in
the status
bar, the water is sampled at a known pixel and measures navy, an arterial measures the satnav
yellow, and a drag moves the camera by the pointer delta. **Two clauses cannot be taken at that
camera**, and saying so is the point: the relief layer's `maxzoom` is 7 (D-m), so it is sampled at
zoom 6 or below or it is sampled over a layer that correctly drew nothing; and the surface
derivation is exercised at **two window sizes on one load**, since a ceiling that is never reached
is a constant nothing reads.

**Negative controls.**
- Empty the paint table: the map must draw nothing and say so, not draw a default-coloured map.
- Feed the renderer a tile with an unknown source layer: named refusal, not a silent skip.
- Hand it a window whose client box cannot be striped within `DOBJ_CAP`: it must refuse loudly
  rather than draw a quarter of a frame. **Post-D-n this control must break the derivation and not
  the box**, because a bounded surface means no reachable window size produces that state —
  a control pointed at the box is a control over a world the rig cannot build.
- Pin the surface to the client box, as the design first proposed: it must move the syscall and
  recopy counts for a large window and nothing else. If it moves a drawn pixel too, the surface
  and the picture were never separate readings.
- Fetch tiles for the window instead of the bounded surface (D-q's rejected arm): the tile count
  must go from 9 to 54 on a maximized 4K viewport, and the picture must be **unchanged**. A control
  that moves the picture means the fetch and the render were reading one size where there are two.
- Delete the settle detector so the sharp tier never fires (D-o's rejected arm): every drawn pixel
  must stay legal and only the resolution moves. **It must be shown to fire at all** — a sharp tier
  that never runs and a bounded-only renderer are the same screenshot, which is this repo's
  lever-that-cannot-move failure in its purest form.
- The cap's own controls, owed by the shared change and not by `maps`: a window driven past the cap
  by each of **the five Maximize routes** in §5.5 item 4, by each of the eight grips, by a caption
  drag, by Snap, and by `win_set(WIN_SET_BOX)` from the program itself. **Three committed sets are
  the gate, and the first draft named only one.** `www/m16.html:416`-`:427` and its 46 expectations
  cover item 8's *arithmetic*; **M14's six `WST_MAX` clauses** — "a drag to the top maximizes to the
  work area", the 49/51 px hold-and-release pair, "a maximized frame stops at the bar rather than
  covering it", "the kernel records the work area's height" and "the ghost promised the box the
  window took" — cover item 3's *semantic* change and are the ones a redefinition of `WST_MAX`
  actually moves; and `bench/m4a-window/probe.mjs`'s 12 `clampBox` labels (constraint 168) move if
  item 2 gives that function a third argument. **`scripts/check.py`'s `no-workarea` control
  (`Control.NO_WORKAREA`, `:739`) declares six of those labels by name**
  (`_NO_WORKAREA_FAILS`, `:4953`-`:4960`), so a cap on any window that page opens makes that
  declaration false and the failure reads as a work-area defect. An earlier draft of this line
  named the control `NO_WORK_AREA` and said it declares two labels; both were wrong, and the
  declared-subset rule in `docs/PRACTICES.md` P3 is what the real count makes expensive.
- The contrast clause the palette already earned: re-check the water labels, because navy water
  broke liberty's own at about 1.5:1. **And re-check them over the relief layer**, since D-m puts a
  shaded raster under the land at the zooms where country labels sit.

### What each owes the repo

Derived from real program additions rather than from a procedure, because procedure 5 mentions
neither icons nor desktop entries. The recent ones are `screensaver` (`78453ee`), `whoami`
(`3905fbb`), `control` (`69d7b5e`), `color-scheme` (`3277ca1`), `inspect` (`7a52047`) and `doom`
(`be253fc`) — and **`control` is the one that carries the icon evidence**, since it is the addition
that touched `scripts/mkicons.py`, `src/abi.mjs`, `src/wm/icons.mjs`, `src/libos/std.mjs` and a new
`src/icons/*.png` together. `inspect` reused an existing leaf and `screensaver` ships no icon, so
neither says anything about what an icon costs:

`src/bin/maps.mjs` · a `bin/` row in `USR_ENTRIES` (`src/kernel/providerfs.mjs:44`) and a `doc/`
row **carrying `mode: DATA_MODE`**, because a `0o555` text file is spawnable
(`docs/PROCEDURES.md:364`) · `src/doc/maps.txt` with a `KEYS` block, 80 columns and a
distinctive last line as the harness sentinel · `OPENS_OWN_WINDOW` in `src/bin/desktop.mjs` or it
is absent from the menu · `src/skel/Desktop/maps.desktop` and its row · `scripts/checks/m39.py` and
`m40.py`, imported in `scripts/check.py` · a blessed row each in `scripts/check_floors.json` ·
`www/m39.html` and `www/m40.html` as the checks' documents · `bench/m39-tiles/` and
`bench/m40-maps/` with a Firefox driver each · a `MILESTONES.md` status-table row each, since
`audit()` refuses to run anything when a milestone row has no check.

**And `www/shell.mjs`, which a program list does not mention and both cited precedents touched.**
`PROGRAMS` and `DESKTOP_HELP` are the frozen data a milestone adds a row to, stated in `CLAUDE.md`
and confirmed in the diffs: `69d7b5e` (`control`) is +7 lines there and `be253fc` (`doom`) is +8. A
program absent from `PROGRAMS` is not staged on the desktop at all, so M40's own page would open a
desktop the map is missing from — with nothing raised, because `stageDesktop` stages what it is
given.

**M39 owes three filesystem obligations a `SynthFS` row does not imply.** `FS_TYPES` in
`src/fs/mounts.mjs:20` is a frozen five-member set and `:43` answers `ENODEV` for anything outside
it, so `tilefs` is a sixth member and that is an edit to the pure half of the tree — inside
`scripts/fsfuzz.py`'s gate. The mount itself is registered in `src/kernel/kernel.mjs` beside the
existing provider mounts. And a mount needs **a real directory at its mountpoint**: `/net` and
`/net/tiles` do not exist, so both are new rows, and `/net` is a new top level — which
`src/lessons/`' own precedent says is a measured decision and not a free one.

**The icon is nine edits, and `WICON_LIMIT` is the one that cannot fail quietly.** A new id needs
`WICON_*` **and `WICON_LIMIT` raised** — `src/abi.mjs:929` is `WICON_LIMIT: 14`, equal to the
highest id — and an unraised limit is **the loudest failure available, not a silent one**:
`selfTest` collects every `WICON_`-prefixed key and asserts
`Math.max(...icons) === WICON_LIMIT && icons.length === WICON_LIMIT + 1` (`:3979`-`:3992`), so the
whole of `src/abi.mjs` throws at module load and nothing boots at all. An earlier draft of this
paragraph and of §13 finding 8 said the opposite. Then `ICON_ART` in `src/libos/std.mjs` (not in
`abi.mjs`), a `draw_*` in `scripts/mkicons.py`, the **generated `src/icons/maps.png` itself**, its
manifest row **with `mode: DATA_MODE`** like every other `icons/` row, a drawing in
`src/wm/icons.mjs`, and `scripts/mkicons.py`'s own `ICONS` table.

**The two that do fail quietly are `ICON_BY_NAME` and `ICON_BY_PROG`**, and neither is gated by
anything. `iconForName` answers `null` for an unknown `Icon=` by design, so a `.desktop` entry
naming a leaf no table knows falls back to the path's icon with nothing raised — which is
constraint 452's own finding, stated there about `ICON_ART` and true here about its two neighbours.
`ICON_BY_PROG` is the shell's convention for a window publishing no icon of its own, so an omitted
row gives the taskbar button a generic mark and no error anywhere. **It is at
`src/wm/icons.mjs:27`, and `CLAUDE.md`'s single-source-of-truth table places it in
`src/wm/taskbar.mjs`** — verified by grep, which finds it in `icons.mjs` and nowhere else. That is
one more address in this repository's own index that nothing gates, which is §11.4's last item. The
`art_coverage` gate in `scripts/mkicons.py --check` covers the id-to-PNG relation and neither of
these.

**Two more obligations the procedures carry and a program list does not.**
`src/kernel/exec.mjs:34`-`:36`: every `PROGRAM_IMPORTS` entry **must also be imported by
`src/libos/process.mjs`**, because a module no process has already imported is fetched once per
spawn — the herd that cost 6 of 480 connections. So adding `/src/mapstyle.mjs` to
`PROGRAM_IMPORTS` alone makes the style table a per-spawn fetch. And `docs/PROCEDURES.md:333`
requires a run of `bench/m31-bin/probe.py`, whose program set is a glob over `src/bin/*.mjs`, so
`maps` enrols itself there with no edit and must satisfy whatever that probe asserts of every
program.

**And `stat` is unanswered.** `SynthFS.stat` and `#info` are synchronous and read a size off the
node already in hand (`src/kernel/synth.mjs:157`, `:124`-`:141`), with `volatile` nodes
publishing 0. A tile has no size before its fetch, so `ls -l /net/tiles/liberty/10/301` would
report every tile as 0 bytes while `cat … | wc -c` answers 179,750 — the `/proc` divergence that
file documents, applied to something a reader will treat as an ordinary file. §4.3 changes
`openDecision` only. Whether a tile directory lists at all, and what a tile's `stat` says before it
is fetched, is M39's to decide and is not decided here.

---

## 11. Open questions

Eight were settled with the owner on 2026-12-18 and have moved to §8 as D-d and D-h through D-n:
where the park belongs, whether `SynthFS` gains the source, the budget's scope, the
`REMOTE_PROVIDERS` form, whether `satellite` ships, the program's name, whether the relief layer is
in scope, and how the window and the surface are sized. Two more were settled on the same day as
D-r, D-s and D-t. **Two remain: one is a measurement nobody has taken, and one is this document's
own debt.**

1. **What a settle is, and what a reader sees before it.** D-o replaced the smooth-versus-whole-tile
question rather than answering it. A pan frame is now the cheap tier by construction, so the
remaining question is narrower and sharper: how long a gesture must be quiet before the sharp
render fires, and what the reader looks at in between. Both candidate answers have a known failure
in this tree — a timer is a threshold on a continuous input and owes hysteresis and both edges, and
an idle count fed by the program's own drawing is constraint 456, where a saver survived 0 of 1,000
frames because its repaint reset the clock it was waiting on. §9.3 still owes the browser-measured
frame figure that prices the sharp tier at all.
2. **Settled 2026-12-18 as D-r and D-s, and the settling changed the question.** It was opened by a
critic and verified at `src/wm/winhost.mjs:671`-`:674`, as three answers for what a capped
`WST_MAX` means on a small screen. **Expressing the cap as an area rather than a per-axis box
removed the small-screen case entirely**, so what needed deciding was never the phone: both phone
orientations sit under the cap and behave exactly as they do today. What remained was one question
about a laptop and up, answered by a rule this document already cites. **D-p was put to the owner
again at the same time**, against the alternative `src/bin/doom.mjs` demonstrates — a bounded
surface inside a freely-growing window, stretched by the browser, which needs no window-manager
code at all and would delete step 2a of the plan. The owner reaffirmed the window cap with that
cost stated, so §5.5 stands and the 64 committed expectations it puts at risk are accepted.
3. **Settled 2026-12-18 as D-t, and the question turned out not to be about the map.** It was asked
as what share of the 8 MiB the map may declare. The answer is that the 8 MiB is itself the defect:
one window may own a 16 M px surface and every live blit payload together may total 2 M px, so no
program can paint one eighth of its own maximum legal surface. Raising the ceiling, derived from
`SURFACE_MAX_PX`, dissolves the share question — the map's 6 MiB is 9.4% of the derived figure
where it was 75% of the shipped one. **D-i's per-process limit still owes its own refusal errno and
its own control**, and that part is unchanged.
4. **Findings from the second critic round that are reported and not yet verified.** Listed so they
are not lost, and marked so none is cited as fact. From the renderer critic: that re-surfacing
destroys the canvas and its contents (`src/wm/winhost.mjs:1195`-`:1198`), that every blit
structured-clones its whole payload across the channel, that `std.resurface` and `std.cssPointAt`
are unavailable to a program that is not in `PROGRAM_IMPORTS`' reach, that a pointer record's unit
changes when a window gains a surface mid-gesture, and that an `ImageBitmap` cannot be held across
a park. From the delivery critic: that `/net/tiles` needs real mountpoint directories to exist
first, that nothing in the ABI bounds one fetch with a timeout, and that `source.maxZoom` is
specified 18 in one place and 14 in another — which, if 14 is the data's real ceiling, is a
permanently blank map above z14 rather than a scaled one. From the milestones critic: that §11's
own arithmetic predates D-o, D-p and D-q, and that nothing in the repository gates a path
reference inside `docs/designs/` at all, this file included. **Each owes the same treatment the
eleven got**: an address, a reading, and a correction or a written answer.

---

## 12. Risks

| risk | why it bites | what reduces it |
| --- | --- | --- |
| The renderer cannot fill a path in a stripped realm | §5 has no fallback; the milestone is dead | §9.1, before any code |
| MVT decode is too slow to pan | A map that stutters is worse than no map | §9.2; whole-tile panning; a lower default zoom |
| Two new outbound origins in the privileged realm, across three rows | This is the one file that reaches the network, and it is written to deny exactly this shape of thing | §4.1's integer composition; the ARCC and `builder-security` pass in §9; the rows stay unmountable; D-j keeps every row enumerated |
| The surface ceiling makes a 4K reader's map soft rather than sharp | Labels are glyphs, not 1993 pixels, and a reader on a large screen is the one who expects detail | D-o's sharp tier when the gesture settles; D-n states the bargain instead of discovering it; §9.1 looks at `fillText` at the scaled size with a person's eye, not a pixel assertion |
| D-p's window cap is a change to code every window passes through | A map milestone could go green while every other window mis-clamps, and constraint 372 is one function away | Land and gate the cap as its own change before `maps` depends on it (§10); keep the small-screen floor and the large-screen ceiling independent; all 46 of M16's expectations are the gate |
| The sharp tier never fires and nobody notices | A sharp tier that does not run and a bounded-only renderer are the same screenshot | A control that deletes the settle detector and must move the resolution — §10 names it, and it has to be shown to fire |
| A host changes its answer | A clean picture of a broken device | §9.4 as a committed probe with the fallback stub as its control |
| OpenTopoMap's non-commercial, no-bulk terms | A pan is not a sweep, but an unbounded cache is | §4.4's byte-bounded cache and budget, asserted as data |
| Liberty changes under the committed paint table | The map silently repaints itself | `scripts/mkmapstyle.py --check` as a drift gate, the WAD's shape |
| The satnav palette is approximated rather than transcribed | A colour this project invented, presented as the reference's | P21; `../30daymapchallenge/scripts/inspect_style.py` as the measuring tool; the pixel-sample clauses in M40's proof |

---

## 13. What a critic found

The first draft was put to a reviewer that was given this document, the tree and the acceptance
criteria, and was not told what the author believed. Everything below was verified against the code
before it was acted on. Eight findings changed the design rather than its wording:

1. **`urlFor` has one slot.** The draft's rows carried `{z}`, `{x}` and `{y}` templates that nothing
   fills, so every tile request would have gone to the literal path `/{z}/{x}/{y}.pbf`. §4.1 now has
   `tilefs` render the path from its validated integers and hand it to the one composer.
2. **A promise returned from `openDecision` falls into the OPFS store.** `src/kernel/calls.mjs:348`
   destructures synchronously, so the draft's "one sentence long" change would have handed a tile to
   `k.store.openFd`. §4.3 is rewritten around a branch, an errno mapping and the fact that
   `openDecision` belongs to a shared adapter.
3. **`sliceWhole` refuses an empty body**, which is exactly what an absent tile is. §4.2 no longer
   reuses it.
4. **There is no `O_NONBLOCK`.** The draft offered an escape hatch the ABI does not have.
5. **The frame-budget table is in device pixels**, so a 760×520 CSS window at dpr 2 costs 105
   syscalls and 10.2 MB of recopy, not 27 and none. §5.3 now says the surface is chosen rather than
   inherited, as doom's is.
6. **`/usr` mounts 9,012,843 B, not 1.2 MB.** The draft's scale comparison was inverted.
7. **Two more committed clauses move** — `bench/m3-provider/probe.mjs:239` and `www/m3.html:259` —
   neither of which the draft accounted for.
8. **The icon is not five edits.** This entry originally added that the missing one, `WICON_LIMIT`,
   fails silently; **that half was wrong and the second round corrected it** — an unraised limit
   throws from `src/abi.mjs`' own `selfTest` at module load.

Two findings were style and are not recorded. One claim the reviewer could not check — §3's network
measurements — is re-measurable from the commands §3 names, and §9.4 makes it a committed probe for
that reason.

### A second round, after the decisions were settled

Four fresh critics, none given this document's conclusions, one per subject: the window cap, the
renderer, the filesystem and the milestone obligations. Eleven findings survived verification
against the code. **Three of them are errors in numbers this document published with a measurement
beside them**, which is the half worth keeping:

1. **Three rows of §5.3's surface table were refusals, not costs.** The computation behind them
   checked `fbShape` and never `DOBJ_MAX_BYTES` or `DOBJ_BUDGET_BYTES`, so a phone, a tablet and a
   4K desktop were published with syscall counts for frames the kernel answers `-EFBIG` or
   `-ENOMEM`. §5.3 carries the corrected table and the old figures as the error.
2. **`FB_AREA_MAX` was right arithmetic and the wrong conclusion.** `strips` must also divide `h`,
   so an area ceiling is necessary and not sufficient; the three boxes the formula named have zero
   legal shapes between them. §5.3 now names the real ceilings.
3. **§4.3 specified parking two incompatible ways, and one of the two panics the kernel.** Recorded
   in §4.3 itself, where the branch is.
4. **Box authority was stated backwards.** §5.5 item 1 said the page owns the number; the kernel
   does (`src/kernel/wins.mjs:179`, `:587`, `src/kernel/calls.mjs:1133`), and the correction makes
   the cap cheaper rather than more expensive.
5. **`apply()` bypasses `clampBox` for every docked state** (`src/wm/window.mjs:411`-`:414`), so a
   cap applied only inside `clampBox` leaves `WST_MAX` uncapped. §5.5 item 2.
6. **`WIN_SET_BOX` validates only that the extents are non-negative**, so the program can ask for
   any box. §5.5 item 5.
7. **Five routes reach Maximize**, not one. §5.5 item 4 names each.
8. **`bench/coep-tiles/` cannot start.** §9.4 proposed extending it; its `probe.py` launches two
   scripts that do not exist and its probe page lives in a sibling checkout that is missing. §9.4
   now owes the rig rather than inheriting it.
9. **`SynthFS.listRel` calls `lookup` on every child** (`src/kernel/synth.mjs:179`-`:186`), so a
   bare `ls` of a tile directory is one fetch per entry against a host with no bulk licence. §4.2.
10. **`www/shell.mjs`'s `PROGRAMS` and `DESKTOP_HELP` were missing from the repo-edit list**, and
    both cited precedents touched that file.
11. **The `no-workarea` control and the icon claim**, above.

**Several further findings were reported and are not in this list, because they are not yet
verified against the code.** They are recorded in §11.4 as open rather than folded in as fact, since
a critic's mistakes arrive in the same register as its catches and three of the eleven above were
this document's own numbers.

---

## 14. What the rebase onto `742abaa` changed

This document was written against `371445f` and rebased onto `742abaa`, which landed **edit mode**
in eight commits. Re-taken per P17 rather than assumed, because every address here is load-bearing.

- **Ten cited lines moved.** `src/kernel/providers.mjs` grew 110 lines and `scripts/serve.py` 262,
  so the addresses for `urlFor`'s substitution, `sliceWhole`'s empty-body refusal, the module-load
  ceiling loop, `REMOTE_PROVIDERS`, `PROCESS_REALM_CSP`, `later`, `SynthFS.stat` and procedure 6's
  `DATA_MODE` step are all re-pointed. No cited claim changed meaning.
- **One premise was weakened, in this design's favour.** §2 said a synthetic filesystem cannot
  wait. Its read still cannot; its `close` now can, and parks through `settle`.
- **One argument gained a precedent.** `editUrlFor` composes by prefixing what `urlFor` returns and
  deliberately adds no second path parser — which is the shape §4.1 proposes for a tile path.
- **Nothing contradicted the design.** Edit mode writes only to `local` and only to rows already in
  `publish.py`'s allowlist, so it adds no outbound origin and takes nothing away from §4.2.

What it does add to §10's work: a tile mount is a **writable-adjacent** question it was not before.
`writesThrough(d)` (`src/kernel/files.mjs:141`) exists because testing `d.mut.flush` detected
nothing — every provider-tree descriptor went PENDING through `settle` on a site with no edit mode,
and a `grep` over `/usr` started paying round-trips. A tile mount MUST declare itself non-writable
and MUST NOT acquire a `mut`, or every `close` of a tile fd becomes a flush attempt against an
origin that has no handler.
