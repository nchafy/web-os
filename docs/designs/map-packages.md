# Map packages, document types, and a generated view

**Status: design, second draft. Nothing is built _in this repo_, and will not be until M8.** The
interface is specified against the ABI as it stands. A reference implementation of the document
half now exists in the predecessor — `../../../webxp` branch `mapview`, commit `70a10b1` — and
renders one real document end to end; the package half and all five hooks are unbuilt everywhere.
§9 carries the status table, and §9 is the honest answer to "is this real yet".

The first draft was reviewed by a critic and did not survive intact. 24 findings were confirmed
against the code; the format gained a fifth hook, four new keys and a `classes` block, and three
claims were withdrawn. `MAP-REVIEW-FINDINGS.md` carries all of it with addresses. Read it before
re-opening anything here.

This answers a request that arrived from outside the plan: integrate the NYC Council civic
engagement site, the 30 Day Map Challenge, and web-os, the way an application integrates with a
desktop operating system — a package declares what it can open, the system routes a file to it,
and the application renders it. Not thirty hand-written applications.

It also closes a gap this project already wrote down for itself. Constraint 43:

> without a surface call, every app that is not a terminal is a frame around nothing, and **file
> associations and "Open With" have nothing to open into**.

---

## 1. What exists, measured

Four repositories hold pieces of one thing. None of them agree.

| Repository | State |
| --- | --- |
| `../../../webxp` | Working. An app system, a VFS, a route table, and the map stack: `shared/map/basemap.mjs` (759), `chrome.mjs` (243), `panel.mjs` (100). |
| `../../../30daymapchallenge` | Working static site. A diverged fork of the same basemap stack under `assets/`. |
| `~/claude/nyccouncil` | Backend on branch `worktree-backend-scaffold`. Emits a versioned JSON bundle. `main` is empty. |
| this repo | No runtime. `src/kernel`, `src/libos` and `src/wm` are empty until M0 (`../../src/README.md:1`). |

Three facts set the shape of everything below.

**The maps are almost entirely unbuilt.** 29 of webxp's 30 day apps are the same 33-line stub,
differing in five strings across three hunks (`diff apps/day-01-points/app.mjs
apps/day-03-polygons/app.mjs`); `apps/day-02-lines/` is the only real one. In
`30daymapchallenge`, all 30 rows of `assets/days.mjs:10-41` carry `dir: null` — none are built.
So there is no migration cost. A format adopted now is adopted for 59 of 60 maps.

**The map stack is already duplicated, and the copies have diverged.** By `diff`, not by reading:
`maplibre-gl.mjs` (1,098,062 B), `maplibre-gl-worker.mjs` (518,806 B) and `LICENSE.txt` (5,984 B)
are byte-identical in both repos. `basemap.mjs` has diverged (34,416 B against 29,801 B) and webxp
is newer on every shared file. The older fork lacks the `Panel` re-entrancy guard that webxp's
`panel.mjs:80-82` carries against `RangeError: Maximum call stack size exceeded`, and it credits
Maxar for Esri imagery (`assets/basemap.mjs:210`) where webxp credits Vantor
(`shared/map/basemap.mjs:81`).

It also lacks webxp's `safeHref` URL-scheme check. **That one is not fixed by this design**, and
the first draft wrongly claimed it would be: `safeHref` is defined at
`../../../webxp/src/widgets.mjs:53` and appears nowhere under `shared/map/`, so it is not in the
payload §9 ships. It needs its own fix in that repo.

**The per-map UI is mostly data, but not as much as first claimed.** Counting lines in
`apps/day-02-lines/{app.mjs,lines.mjs}` against what the format below can express, roughly 60%
is declarable. The remainder is not a long tail — it concentrates in five places, which is what
fixes the hook count at five (§7). The first draft said four and offered its own falsification
test. The first map failed it.

---

## 2. A map MUST NOT be a process

This is the load-bearing constraint, and it is not a new one. Three existing rules converge.

- **Constraint 15.** "No releasable resource may live in a process worker … A process holds only
  integers." A WebGL context, a tile cache and an `OffscreenCanvas` are releasable resources.
- **Constraint 41.** A process worker MUST have its realm neutered *before program text is
  evaluated*: `fetch`, `XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket` and
  `Worker` are deleted. MapLibre needs `fetch` and spawns its own worker.
- **`../ABI.md:125-147`.** The `host` syscall group has clocks, random, env, windows, clipboard,
  notify, tty and pty. There is **no socket, connect, or http call.** A process has no specified
  route to a tile server.

A renderer cannot run under those three. That says where the renderer goes.

> **Rule 1.** The map renderer MUST be a host-side service in `src/wm`, not a process. A process
> MAY own a map window, and then holds only the window fd and the path of a map document.

This is the split the project already chose for the window manager — `src/wm` is "userland window
manager" (`../../CLAUDE.md:76`), outside the kernel and outside the process realm.

**It does not dispose of the data path, and the first draft wrongly implied it did.** A `src/wm`
service has no specified route to bytes either: it has no bounce buffer and no futex word, and
constraint 4 permits a main-thread relay only for "DOM-only calls — window operations, clipboard,
notifications." Taking its own OPFS handle puts it outside the fd table, where constraint 47's
per-inode refcount cannot see it. This is unresolved and is the first thing M7/M8 must answer.
§11, and `MAP-REVIEW-FINDINGS.md` F23.

### Rule 2 is a policy choice, not a derivation

> **Rule 2.** A map document MUST NOT name a network URL. Every source, style, glyph and tile a
> map reads MUST resolve to a VFS path, served by the package that installed it.

The first draft presented this as a consequence of constraints 31 and 32. It is not, and the
correction matters because Rule 2 is the design's largest cost.

Constraint 31 actually reads: "self-host every font, icon and asset, and **route every remote
image through one helper that sets `crossorigin="anonymous"`**." Remote resources are
contemplated. Constraint 32 is about iframes. And D14 measured the opposite of what the draft
implied — tile services that send `ACAO` work fine under full isolation.

So Rule 2 is chosen, for two reasons that are worth stating as choices: a map that works offline
is a better OS component than one that does not, and a VFS path needs no `net_*` syscall, so the
ABI does not grow for v1.

**Its cost, which the draft omitted.** All three basemap presets are remote —
`basemap.mjs:55` (OpenFreeMap `liberty`), `:64` (Esri `World_Imagery`), `:105` (OpenTopoMap) —
plus glyph endpoints. Satisfying Rule 2 means re-hosting and therefore redistributing third-party
tiles. webxp already records the problem: `basemap.mjs:60-65` says Esri's terms "generally
contemplate an account for application use… **Nobody here has confirmed this use is licensed**,"
and OpenTopoMap is CC-BY-SA with a mandated notice.

> **Rule 2a.** A basemap MUST NOT be redistributed in a package until its licence has been
> confirmed and recorded beside it. Until then, the webxp implementation keeps the remote presets
> and Rule 2 binds only a map's own data sources.

That is the honest position: Rule 2 is the target, and it is not free.

---

## 3. Three artifacts, three jobs

| Artifact | Analogue on macOS | What it is |
| --- | --- | --- |
| **Package manifest** — `pkg.json` | `Info.plist` / `CFBundleDocumentTypes` | A package declares what it provides and which document types it opens. |
| **Map document** — `*.map` | a document on disk | Declarative. One map. No JavaScript unless it names a hooks module. |
| **View generator** — `/usr/lib/maps/view.mjs` | the application binary | Reads a map document, produces a live window. One generator for every map. |

The handler is generic and the document is specific. Thirty maps are thirty documents and zero new
modules.

---

## 4. The package manifest

A package is a directory under `/usr/pkg/<name>/` containing `pkg.json`.

```json
{
  "format": "web-os.pkg/1",
  "name": "maps",
  "version": "1.0.0",
  "license": "BSD-3-Clause",
  "licenseFile": "/usr/pkg/maps/LICENSE.txt",
  "provides": {
    "handlers": [
      {
        "filetype": "map",
        "name": "Map Viewer",
        "icon": "map",
        "extensions": [".map"],
        "format": "web-os.map/1",
        "exec": "/usr/lib/maps/view.mjs",
        "role": "viewer"
      }
    ],
    "assets": ["/usr/share/maps/basemaps", "/usr/share/maps/glyphs"]
  },
  "files": [
    { "path": "/usr/lib/maps/view.mjs", "sha256": "…", "size": 24180, "mode": "0755" }
  ]
}
```

### What the predecessor already has, and what is actually new

The first draft of this document overstated the gap, and the correction narrows what this design
can claim. webxp already has **both** halves of a document-type system:

- `filetype` on an app spec — `../../../webxp/docs/apps.md:45-61`, validated against
  `FILETYPE_NAMES` at `../../../webxp/src/apps.mjs:256-258`, and `apps/day-02-lines/app.mjs`
  already declares `filetype: 'map'`. It picks the icon.
- `FILE_PROGRAMS` at `../../../webxp/src/apps.mjs:76-92` — extension to program ids,
  **most-preferred first**, with "Open With" semantics stated in its own docstring: "the first
  is what a double-click uses, and the whole list is what an 'Open With' menu offers."

So associations are not the new thing. **The new thing is the direction of the declaration.**
`FILE_PROGRAMS` is a table in core that core maintains; `provides.handlers` is a claim a package
makes about itself, which is what makes an installable package possible and what `/usr/pkg`
needs. That is a real inversion and it is the whole delta — it is not a new capability.

Two of webxp's own rules carry straight over and are worth restating here, because both are
constraints on the design rather than observations: only ids in the manifest may appear in the
table, and **only programs that read `args.path` as a file** — an app that exists but cannot be
handed a path "is just as dangling" as one that does not exist.

### A document is named `*.map`, not `*.map.json`

Forced by the predecessor's own path rule, and discovered by implementing against it.
`extensionOf` (`../../../webxp/src/apps.mjs:112-116`) returns only the **last** extension, by
design: "Only the last extension counts, so `activities.gpx.gz` is a `.gz` — which is correct
here, since what can read it is a decompressor and not a GPX reader."

So `districts.map.json` resolves as `.json`, which is associated with Notepad. A double
extension is actively wrong in this codebase.

This also makes Rule 5 concrete rather than theoretical: a `.map` is JSON, and nothing about its
name distinguishes it from any other JSON. Only its `format` key does.

**Mode `0755`, not `0644`.** The handler is a `spawn` target and this repo's VFS has real mode
bits (constraint 25) enforced with `ACCES` (`../ABI.md:77`). The first draft wrote `0644` in the
same paragraph that said so, which would have made every map in the system fail to open.

### Resolution: file to handler

> **Rule 5.** A document type MUST be resolved by parsing the candidate and reading its `format`
> key, then by extension. The chosen handler MUST be reported. A handler's own `filetype` is a
> label for the UI and MUST NOT be used to resolve a file.

The first draft said "content first … in the first bytes", borrowed from this project's executable
dispatch — `designs/wasi-userland.md:539-541`, `\0asm` and `#!`. That rule is correct for a binary
and does not transfer to a structured document: JSON key order is a serializer accident, and
`json.dumps(doc, sort_keys=True)` puts `format` eleventh. A fixed byte prefix misses it.

So resolution parses. It is a bounded read of a JSON object, not a sniff. The draft's third
fallback — "the `filetype` field" — could never have worked, because `filetype` is a field on the
handler, not on a document.

What this preserves is the point of content-first: a map document renamed `districts.txt` still
opens as a map, because its `format` key is still `web-os.map/1`.

### The registry

> **Rule 3.** Packages installed under `/usr` MUST appear in the build-time mount index.
> Packages installed elsewhere MUST appear in a generated `/pkg/index.json`. Neither MUST be
> discovered by directory walk at boot.

The first draft collapsed these and made its own Rule 4 impossible to fire. They are different:
`/usr` is mounted read-only from a build-time JSON index (`../../PLAN.md:176-178`, the daedalOS
`fs2json` shape), so a package there *is* an index entry and there is nothing to reconcile.
`../ABI.md:112`'s `ROFS` means **installing into `/usr` is a build step, not a runtime action** —
which the draft never said, while §8 spoke of a package "installing" a basemap.

A runtime install therefore writes to `/` on OPFS and to `/pkg/index.json`, where index and disk
*can* disagree:

> **Rule 4.** A package present under `/pkg` but absent from `/pkg/index.json` MUST be reported,
> not silently skipped. A package whose manifest fails validation MUST still register, as a broken
> entry listing its problems.

Both halves have precedent. Constraint 28: "A snapshot that fails validation mounts read-only and
surfaces the failure." And `../../../webxp/src/apps.mjs:366-379`, whose reason is "An app missing
from the Start menu is a question." The failure mode to avoid is webxp's own, at
`../../../webxp/docs/apps.md:23-25`: "a stale manifest is the one failure mode of this arrangement
that looks like nothing at all, because the app is simply not there."

---

## 5. What the renderer already provides

The generator does not re-implement a map. It drives two existing functions with fixed contracts.

`createBaseMap(options)` — `../../../webxp/shared/map/basemap.mjs:427`. Reads `root` (required),
`container`, `center`, `zoom`, `bounds`, `basemap`, `tilt`, `draw`. Returns
`{ map, library, basemap, setBasemap, say, redraw, destroy }`.

`buildMapChrome(opts)` — `../../../webxp/shared/map/chrome.mjs:136-243`. Reads `basemaps`, `tilt`,
`hint`, `detail`. Returns `{ root, area, overlays, cards, card, status, bar, detail, instance }`.

Two of their rules are inherited wholesale.

**`draw` is called once per basemap, not once per page.** Quoted from
`../../../webxp/shared/map/README.md:247-257`: "`map.setStyle()` discards every source and layer
added to the previous style. So `draw(map, ctx)` is called again after each basemap change, always
against a fresh and empty style — it may add its sources unconditionally and needs no 'already
added?' guard. Anything that has to survive a switch … lives in a variable outside `draw` and is
read back in."

That sentence is why §6 has a `state` block at all: a document's state is exactly "the variable
outside `draw`".

**Styles are stamped, not counted.** `styledata` fires repeatedly, and the *previous* style keeps
firing it after `setStyle`; a counter gets consumed by a late event and the real one is skipped,
which "left the satellite basemap with no overlay at all and no error to show for it."
`createBaseMap` stamps each style with a serial in its `name` and compares. The prohibition is
normative in `../../../30daymapchallenge/CLAUDE.md:63-70`: it "MUST NOT be replaced by a flag or a
timer."

> **Rule 6.** The generator MUST obtain its map through `createBaseMap` and MUST NOT call
> `setStyle` itself.

> **Rule 7.** The generator MUST call `destroy()` on window close. A window closed without it
> leaks the canvas, "and a few open-and-close cycles is enough to lose the context on some
> drivers" (`../../../webxp/shared/map/basemap.mjs:745-754`).

---

## 6. The map document

```json
{
  "format": "web-os.map/1",
  "id": "nyc-council-districts",
  "name": "NYC Council Districts",

  "view": {
    "basemap": "simple",
    "tilt": false,
    "camera": { "bounds": [[-74.26, 40.49], [-73.70, 40.92]] },
    "hint": "Click a district for its member."
  },

  "state": {
    "showVacant": { "kind": "boolean", "initial": false, "control": "Vacant seats only" },
    "picked": { "kind": "feature", "control": false }
  },

  "sources": {
    "districts": {
      "type": "geojson",
      "data": "/usr/share/nyccouncil/v1/districts.geo.json",
      "featureId": "district_id",
      "require": { "property": "boundary", "equals": "water_included" },
      "join": {
        "from": "/usr/share/nyccouncil/v1/districts.json",
        "at": "districts",
        "on": "district_id",
        "fields": ["vacant", "current_member.name", "current_member.council_member_id"]
      }
    }
  },

  "layers": [
    {
      "id": "district-fill",
      "type": "fill",
      "source": "districts",
      "beforeId": "$ctx.beforeId",
      "when": { "when": "$state.showVacant", "true": "visible", "false": "visible" },
      "filter": ["any", ["!", "$state.showVacant"], ["==", ["get", "vacant"], true]],
      "paint": {
        "fill-color": ["case", ["==", ["get", "vacant"], true], "#8a8a6a", "#4a6fa5"],
        "fill-opacity": 0.55
      }
    },
    {
      "id": "district-line",
      "type": "line",
      "source": "districts",
      "beforeId": "$ctx.beforeId",
      "paint": { "line-color": "#1a2a3a", "line-width": 1.2 }
    }
  ],

  "legends": [
    {
      "title": "Seat",
      "rows": [
        { "swatch": "#4a6fa5", "label": "Filled" },
        { "swatch": "#8a8a6a", "label": "Vacant" }
      ]
    }
  ],

  "select": [
    {
      "layer": "district-fill",
      "writes": "picked",
      "title": "District {district_id}",
      "groups": [
        {
          "heading": "Member",
          "columns": ["Field", "Value"],
          "rows": [
            ["Name", "{current_member.name}"],
            ["District", "{district_id}"],
            ["Seat", { "when": "vacant", "true": "Vacant", "false": "Filled" }]
          ]
        }
      ],
      "foot": "Boundary: {boundary}"
    }
  ],

  "credit": "NYC Council districts, DCP. Boundaries mkqi-d8x3."
}
```

### Rules the format carries

**`columns` is mandatory on a group.** Not decoration — a correctness requirement.
`../../../webxp/src/widgets.mjs:148` takes its table branch only when `content.columns` is an
array; otherwise each row reaches `fillCell`, which destructures an array cell as `[text, href]`
(`:71`). The first draft's rows had no `columns`, so the "Member" group would have rendered
`<a href="Christopher Marte">Name</a>` — the label as link text, the value as an href, every row
clickable. `safeHref` does not catch it: `new URL("Christopher Marte", document.baseURI).protocol`
is `http:`, which is in `SAFE_SCHEMES` (`:44`).

**`when` maps a state key to two literals; `$state.x` substitutes a raw value.** Two forms,
because MapLibre has two kinds of slot. A `when` MUST carry **both** branches — a missing one
resolved to `undefined`, which then reached `addLayer` as a filter or `setPaintProperty` as a
value, producing a silently wrong style instead of an error. A gate MUST resolve `$ctx.` as well
as `$state.`: without it `{"when": "$ctx.basemap"}` looked the key up in state, found nothing,
and took the false branch forever, so painting differently over imagery was dead in a gate while
working in an expression. And a gate MUST reject a bare field name, which resolved to the
*string* of its own name — truthy, so the gate was permanently open. A bare name stays correct
in a select *row*, where the scope is the clicked feature. `layout.visibility` is constant-only and rejects
expressions, so `"visibility": "$state.showMatched"` would resolve to the boolean `false` and the
style validator would reject it — `runDraw`'s catch then says "The overlay failed to draw"
(`basemap.mjs:626-630`). `when` exists for exactly those slots. `$state.x` is for expression
positions, where a raw value is legal.

**`select` is a list, and each entry MAY carry a `when` gate.** One `select` cannot hold
`day-02-lines`, which has two click targets gated against each other: layer `HIT` guarded by
`if (showNoise) return` (`lines.mjs:1576-1581`) and layer `NOISE` guarded by
`if (!showNoise) return` (`1561-1566`). With one slot, naming either one kills the other half of
the map.

**`state` entries declare a `kind`, and `control: false` means nothing renders a control.**
`selectedCell`, `focus` and `passSpan` in day 02 have no controls — they are written by a feature
click (`lines.mjs:961`) and cleared by panel close (`1598` → `917`). `kind` covers `boolean`,
`number`, `enum`, `point` and `feature`; the last two exist because
`apps/basemap/app.mjs:163-165` writes a clicked coordinate and re-`setData`s a source.

**`select.writes` binds a feature click to a state key.** Without it nothing in a document can
ever write state, which is what made the draft's `selectedCell` claim wrong.

**`beforeId` is per-layer and explicit.** `ctx.beforeId` "is the insertion point that keeps place
labels above the overlay" (`../../../webxp/shared/map/README.md:259-262`). `day-02-lines` puts
seven layers below it and six above — `lines.mjs:1233-1240`, "Everything from here up sits above
the whole basemap, `ctx.beforeId` included." Omitting `beforeId` means on top.

**`$ctx` carries `beforeId` and `basemap`, and is re-resolved on every basemap change.**
`basemap.mjs:619-622` rebuilds `ctx` each time `draw` runs. `apps/basemap/app.mjs:121` needs the
second key: it paints the ring white over satellite, "where the era's navy would vanish into the
water."

**`legends` is a list; a row MAY carry a `width`; a legend MAY carry a `when`.** Day 02 has two
keys, and its noise key encodes class in colour *and* line width — `noiseLegendRows()` returns
`{colour, width, label}` and the renderer sets both `borderTopColor` and `borderTopWidth`
(`lines.mjs:253-267`, `1497-1511`) "because the map encodes the class in both". `NOISE_WIDTHS`
exists so the map "reads in greyscale … and for a reader who cannot separate the hues"
(`lines.mjs:150`). A swatch-only legend silently drops an accessibility channel.

**`require` asserts a property on loaded features.** See Rule 8.

**`optional: true` on a source means its absence degrades the map rather than failing it.** Day 02
needs this: `street-noise.json` is "Optional throughout: the page is useful without it and must
not fail for its absence" (`lines.mjs:437-439`), degrading to a disabled control and
"No segment data." — "Disabled rather than hidden: a control that is absent looks like a feature
that does not exist" (`1486-1493`).

**There is no `window`, no `styles` and no `hooks` key.** All three were in the first draft and
all three are now rejected by the reference implementation, because accepting a key nobody reads
is the same defect as a typo nobody reports.

- `window` cannot work. `singleton` is a program key checked against `w.programId === id`
  (`../../../webxp/src/desktop.mjs:480-496`), so a singleton handler would refuse the second
  document and log "its launch arguments were not used". And a size has nothing to apply to: an
  app spec is static, read once to build the Start menu, and `XPWindow` has `moveTo` and no
  resize. In the first draft `{"width": 1400}` validated and was silently discarded — hidden
  only because the shipped document's numbers happened to match the handler's.
- `styles` would be a second stylesheet loader beside the app loader's, for one job.
- `hooks` is specified in §7 and implemented nowhere, so a document naming a hooks module got
  nothing, silently.

> **Rule 13.** An unknown key MUST be rejected at **every** level of a document, not only the
> top. In the first draft only the document and `window` were checked, so
> `"view": {"center": …, "zoom": 11}` — which is how `createBaseMap`'s own options are spelled —
> validated and was discarded, and the map opened at `[0, 20]` zoom 2, in the mid-Atlantic. A
> layer's `minzoom` did the same and drew at every zoom.

### Declare class breaks once

A choropleth MUST declare its breaks in a `classes` block, and the paint and the legend MUST both
derive from it:

```json
"classes": {
  "noise": {
    "property": "inflation_pct",
    "breaks": [1, 2, 3, 5, 8, 13],
    "colours": ["#f7f2d3", "#f2dfa0", "#eac46b", "#dfa43f", "#c8341a", "#9c2410", "#6b1708"],
    "widths": [1, 1.4, 1.8, 2.4, 3.0, 3.8, 4.6],
    "labels": "percent"
  }
}
```

A `classes` entry MUST declare at least one break, and its breaks MUST ascend. `["step", input,
default]` is three arguments and MapLibre answers "Expected at least 4 arguments", so a
zero-break class threw out of `addLayer` into the overlay's error line — and its legend read
`under null`. A class MUST also name a layer type it can actually drive: `line`, `fill` and
`circle` are mapped, and a `symbol` layer naming a class rendered in MapLibre's defaults while
a legend derived from that same class showed the colours. One declaration, two outputs,
disagreeing — which is the exact failure a `classes` block exists to prevent.

The block is deliberately less general than a raw MapLibre `step` expression, because the general
form permits that same defect. `noiseStepExpression()` and `noiseLegendRows()` are
both derived from one `NOISE_BREAKS` constant (`lines.mjs:241-245`, `253-267`, `:166`) "so the
colour, the width and the legend cannot disagree about where a class starts"
(`lines.mjs:236-238`). With literals in two places, moving a break edge in the paint leaves the
legend reading the old range, and no check can catch it.

### Which geometry a document must draw

> **Rule 8.** A document drawing NYC Council districts MUST assert
> `require: { property: "boundary", equals: "water_included" }`. Naming
> `v1/districts.geo.json` is not sufficient. A `require` clause MUST fail on an empty feature
> collection.

The last sentence is not padding. The first implementation looped over the features and reported
nothing wrong, so a truncated or empty data file **satisfied the clause**, drew nothing, and said
the requirement was met — which defeats the only thing the clause is for.

The first draft keyed this on the filename and would not have worked. Verified by reading
`src/nyccouncil/store.py:288-305`: `get_district_geometry` prefers the water-included boundary and
**falls back to land** when the render ingest has not run, labelling the result `"land"` so "the
caller is told which it got rather than silently drawing marsh islands."

So `v1/districts.geo.json` can legitimately *contain* the land geometry. The backend offers the
signal; the format has to read it.

Why it matters, from `store.py:118-127`: the land-only set traces every Jamaica Bay marsh island
as its own ring. District 42 is 28 rings and 7,417 points there against 1 ring and 340 points in
the render set; citywide 97,703 against 21,881. Measured here by exporting the bundle: 861,340 B
against 3,822,504 B, and the point counts reproduce exactly. The backend's own docstring, at
`src/nyccouncil/artifacts.py:85-87`: "`land=True` is for area work, not for drawing."

This mistake has already been made once: the frontend's own `site/data/districts.geo.json` is
derived from the land-only set, and carries 28 rings for district 42.

Every `nyccouncil` path cited here is on branch `worktree-backend-scaffold`, not on `main`, which
is empty.

---

## 7. Five hooks, and the contract they share

The honest part, and the part the first draft got wrong. It named four hooks and offered a test:
"If a fifth map needs a fifth hook, the format was wrong." The *first* map needed a fifth.

A document with no `hooks` key MUST render with no JavaScript of its own. When it has one:

> **Rule 10.** A hooks module MUST default-export a factory. The generator MUST call it once per
> window, and the factory MUST return its hooks closed over per-window state.

Not a module of exported functions, which is what the draft implied. An ES module is instantiated
once per URL, so module-scope state is shared by every window of the package. Four places in webxp
say why that is wrong, in their own source — `apps/day-02-lines/app.mjs:56-61`, `lines.mjs:1379-1381`,
`apps/basemap/app.mjs:71-73`, and `basemap.mjs:430-433`: "a second window whose zoom buttons drive
the first one's camera." `startDay` keeps all ten of its state variables in a per-call closure
(`lines.mjs:413-449`).

The draft also left sharing undefined, and either reading broke. One module per hook and the hooks
share nothing — but `hooks.data` for the ghost worm reads `ghostSpans`, which the drill-down writes
(`lines.mjs:672`, read at `533-547`), so the worm would silently return empty.

```js
export default function ({ map, chrome, state, panel, say }) {
  let ghostSpans = [];                     // per window, not per module
  return {
    data: { ghosts: () => … },
    derive: () => …,
    cards: () => …,
    navigate: { segment: (feature) => … },
    camera: { toCells: () => … },
    expose: { ghostCount: () => ghostSpans.length },
  };
}
```

| Hook | What it does | Why it is not data | Worked example |
| --- | --- | --- | --- |
| `data` | Produces a source's GeoJSON from current state. | `ghostData` slices spans out of cached documents; `focusData` runs a simplify mask, projection and a length computation in one pass. | `lines.mjs:532-547`, `728-751` |
| `derive` | Rewrites paint on existing layers from state. | Derived paint over four layers from two booleans plus a selection. | `lines.mjs:558-571` |
| **`cards`** | Builds and refills the control cards. | **The fifth hook.** Three cards of computed DOM: `buildCards` (`314-400`), `renderAggregate` (`757-820`), `renderReadout` (`822-857`), and a caption that medians across features (`1513-1546`). | `lines.mjs:314-400` |
| `navigate` | Drill-down trees in the detail panel. | Mutually recursive navigation, each node with its own camera move and a back button closing over its parent. | `lines.mjs:959-1022`, `1029-1078` |
| `camera` | Viewport-aware moves. | Filters features by live `map.getBounds()`, measures the control column's width, branches on canvas width. | `lines.mjs:582-630` |

`expose` is optional and is not a hook. It is published on the window so the existing harnesses
keep working: `win.lines` carries ~22 accessors (`lines.mjs:1384-1453`) that `scripts/check.py`
drives, and `focusLengthAt` exists only for a check (`1445-1452`). Without it, §10's negative
control and round-trip proof are both unimplementable, which is the obligation constraint 39
imposes.

### Re-derivation, and what it must not do

> **Rule 9.** On a change to state or selection, the generator MUST set properties on existing
> layers and MUST NOT call `redraw()` or rebuild the style. A layer needed only in some states MUST
> be declared up front with a `when`.

Both halves are forced. Rebuilding the style discards the camera and re-runs every fetch. And
`redraw()` is not a safe primitive: `basemap.mjs:743-746` calls `runDraw()` (`613-637`), which runs
`draw` against the *current* style without removing anything, while the `draw` contract is that it
adds sources unconditionally. So `redraw()` outside a style change re-adds existing ids, MapLibre
throws, and the catch degrades the overlay to an error line.

The draft's trigger list was also incomplete. `applyTraceEmphasis` is called from three sites — the
toggle (`lines.mjs:1556`), `selectActivity` (`900`) and `clearSelection` (`922`) — so selection
change is a trigger, not just state change. And `hooks.camera` needs an explicit trigger or it
never fires: day 02's noise toggle runs visibility, then `derive`, then `goToCells` in order
(`lines.mjs:1547-1558`), and without the last one "A layer you switch on and cannot see reads as a
broken layer" (`lines.mjs:577-578`).

### What this predicts

The draft predicted `apps/basemap/app.mjs` becomes a document with no hooks. **Withdrawn.** It
binds a map-wide click with no layer (`:162`), its click *creates* geometry at the cursor
(`:163-165`), and two of its readout rows are `map.getZoom().toFixed(2)` and `base.basemap`
(`:147-157`) — live map state, not feature properties. It needs `hooks.cards`, and it is therefore
the wrong choice for §10's round-trip proof.

The 29 stubs and the NYC Council map need no hooks. `day-02-lines` needs all five.

---

## 8. Where tiles come from

Rule 2 says a document names no URL, and Rule 2a says that binds a map's own data before it binds
basemaps. So a basemap is eventually something a package carries:

```
/usr/share/maps/basemaps/simple/style.json      presets rewritten to VFS paths
/usr/share/maps/glyphs/{fontstack}/{range}.pbf
/usr/share/maps/tiles/<set>.pmtiles             one file, range-read through the VFS
```

A single archive beats thousands of tile files because constraint 22 says "`open()` MUST be rare
and fd-based I/O common" — one fd and a seek against thousands of opens at 495 µs each. The first
draft also cited constraints 25 and 26 here; both govern the **OPFS blob store**, and this path is
under `/usr`, which is a build-time index over static files. The derivation was wrong even though
the conclusion may hold. **It is unmeasured either way.**

Per Rule 3, writing these under `/usr` is a build step. `../ABI.md:112`'s `ROFS` forbids a runtime
install there.

**The deciding experiment is not yet run.** Whether MapLibre's `addProtocol` can be satisfied from
a VFS read at all is untested, and §11/F23 says the host side has no specified route to bytes
regardless. Until both are answered, this section is a plan.

### The tile result this leans on is currently not reproducible

`bench/coep-tiles/probe.py` launches `serve.py` and `plain.py` from its own directory and
navigates to `/__coep_probe.html` under a webxp document root. Verified absent: both scripts (the
file on disk is `plain_server.py`) and `../../../webxp/__coep_probe.html`. `../../CLAUDE.md:173`
advertises `python3 bench/coep-tiles/probe.py` as runnable. It is not.

So the 2026-11-11 result — vector tiles, glyphs and three raster sources under full isolation,
zero blocked requests, negative control blocked — is **recorded but not reproducible from this
checkout.** By constraint 39 and `../../CLAUDE.md:179-181` ("Measure it. Do not reason it away"),
it must be re-measured before any map work leans on it.

> **Rule 11.** `bench/coep-tiles/probe.py` MUST be repaired and re-run, with its negative control
> observed to block, before a map package is built.

---

## 9. How this lands

web-os cannot run this yet. `src/` is empty, M0 is unstarted, M7 makes a window a file descriptor
and M8 is the only thing that puts a pixel inside a window — `../../PLAN.md:302`, "Without it no
syscall puts a pixel inside a window."

The project has a pattern for exactly this, and it is M4a: put something real on screen early,
special-cased, and delete the special case when the ABI catches up. `../DECISIONS.md` D16: "M4a's
window is explicitly special-cased rather than an ABI, and M7 deletes the special case. That has to
be said in the code or it becomes the architecture by accident."

1. **Specify here.** This document.
2. **Implement the reference in webxp.** The generator ships as `apps/mapview/`, reading a map
   document. It MUST NOT be a singleton (§6).
3. **De-duplicate.** One copy of `basemap.mjs`, `chrome.mjs`, `panel.mjs` and vendored MapLibre
   becomes the package payload; `30daymapchallenge` consumes it instead of its diverged fork,
   retiring the missing `Panel` guard and the stale Esri credit and 1.6 MB of byte-identical
   duplication. **Two costs the draft missed:** `30daymapchallenge` has no standalone `panel.mjs`
   — its `Panel` is a class inside `assets/chrome.mjs:113` and must be extracted first — and the
   `safeHref` defect is *not* retired by this payload, because `safeHref` lives in
   `webxp/src/widgets.mjs:53`. It needs a separate fix.
4. **Adopt here at M7/M8.** The document format does not change. `exec` is reached through
   `spawn`, the window is a fd, the surface is a transferred `OffscreenCanvas` — and F23 must be
   answered before any of that renders.

> **Rule 12.** The webxp implementation MUST be labelled special-cased in its own source, with the
> M7/M8 adoption named. D16's lesson, applied before it is needed.

### Implementation status

Step 2 is done, in `../../../webxp` on branch `mapview` (commits `70a10b1`, `8788fa5`):
`shared/mapdoc/mapdoc.mjs` (the pure half), `shared/mapdoc/view.mjs` (the generator),
`apps/mapview/` (the handler), and `apps/mapview/documents/nyc-council-districts.map` — one
document that renders 51 council districts with no JavaScript of its own.

Verified in Chrome: the canvas measured against its area and over a paint floor, the declared
join reaching the detail panel after a **real** click, `select.writes` driving the highlight and
the panel's close box clearing it, a state toggle re-deriving without moving the camera, the
overlay surviving a basemap switch, and a deliberately broken document listing its faults.
webxp's full suite is green at 84 checks. Headless: `shared/mapdoc/check.mjs` and
`check_documents.mjs`, where **every assertion is paired with a negative control that runs every
time** — see `../../../webxp/docs/review.md` finding 16 for why the first version's
`--prove-failure` was worthless.

**What is declared here and NOT implemented there, stated plainly:**

| Declared | Status |
| --- | --- |
| `sources`, `join`, `require`, `layers`, `beforeId`, `paint`, `filter`, `legends`, `select`, `state`, `when`, `$state`, `$ctx`, `optional` | Implemented and checked. |
| `classes` | Implemented in `expandClass`; **no shipped document uses it**, so the class → paint → legend path is checked against fixtures and has never run in a browser. |
| `background` layers, `minzoom`/`maxzoom` | Implemented after the review: both were rejected or dropped. |
| All five hooks — `data`, `derive`, `cards`, `navigate`, `camera` | **Not implemented, and now rejected at validation** rather than accepted and ignored. |
| `window`, `styles` | **Removed from the format.** Rejected with a reason; see §6. |
| `pkg.json`, `/usr/pkg`, `provides.handlers`, `role` | **Not implemented anywhere.** webxp uses its own `FILE_PROGRAMS` table, which is core-maintained — the inversion this design is about is still only on paper. |

So criterion 2 of this design — that `day-02-lines` is expressible — remains **unproven**, and
the second review narrowed it further. Four things that map needs are absent whatever the hooks
do: `setData` on a source when a selection changes, a `fitBounds` on selection, and interactive
panel rows (`select.groups.rows` are interpolated strings; that map builds per-pass buttons). A
`background` layer was the fourth and now validates. Porting that map is the test, and until it
runs the hook count is a claim — `../../../webxp/docs/review.md` "Not addressed" says the same in
the repo that would have to host it.

### What the implementation's own review found

A second agent reviewed the implementation against this document and returned 17 confirmed
defects — findings 16–32 in `../../../webxp/docs/review.md`. Most were coding errors and belong
there. Five were **format** errors and belong here, because a reader of the first draft would
have hit them:

1. **An unknown key was only rejected at the top level** — Rule 13 above.
2. **A `require` clause passed on an empty collection**, so an empty file satisfied Rule 8.
3. **A `when` needed both branches**, and gates could not read `$ctx`, and a bare field name in
   a gate was permanently true.
4. **`classes` needed a floor**: at least one ascending break, and a layer type it can drive.
5. **Three keys were accepted and never read** — `window`, `styles`, `hooks`.

And one about the harness rather than the format, recorded because this design leans on checks
throughout: the first `--prove-failure` inverted each assertion's *result* rather than the code
under test, which is tautological. It reported "all 40 checks failed, as they must" with a
deliberately vacuous check present. Constraint 39 is the rule it broke, and the predecessor had
already written the pattern down. Negative controls are now structural — paired with every
assertion, run every time — rather than a flag.

### Two defects the implementation found before that

Recorded because both were format errors, not coding errors, and a reader of the first draft
would have hit them.

1. **The two `when` forms had different shapes.** A layer gate was written
   `{state, true, false}` and a select row `{when, true, false}` — one fact with two renderers.
   Unified on `{when, true, false}`, where a `$`-prefixed key reads view state and a bare key
   reads the local scope.
2. **A joined field needs resolving by literal key before traversal.** `applyJoin` writes a
   joined field under its dotted name, because GeoJSON properties are flat and MapLibre's
   `["get", …]` cannot traverse. A resolver that only traversed read every joined field as
   undefined, and every panel row rendered an em dash. One function now tries the literal key
   first, then traverses, because the side document's own rows *are* nested.

### What changes in webxp, contra the first draft

"Nothing in webxp's window system changes" was false. Three things change:

- `apps/map-challenge/app.mjs:42-45` filters `desktop.programs` by the id prefix `day-`. Convert
  the stubs to documents and the 30DaysOfMaps folder — "the one icon on the desktop"
  (`apps/day-02-lines/app.mjs:26-27`) — lists nothing. It must read the document index instead.
- `src/apps.mjs:266` rejects any unrecognised app-spec key, so a handler's `extensions`, `format`,
  `exec` and `role` need the key lists in `desktop.mjs` and `window.mjs` extended, or a separate
  manifest.
- Launching a document needs `args` to carry its path, and the handler must not be a singleton.

### The civic data

Rule 2 and the first draft's §9 specified mutually exclusive data paths — a VFS read and an HTTP
fetch from the viewer's origin. Rule 2 wins, and §6's example follows it: the bundle is installed
into the VFS under `/usr/share/nyccouncil/v1/`.

In webxp, where there is no VFS-backed fetch for MapLibre, the bundle is served from the site's own
origin. That is a property of the webxp implementation, not of the format, and it needs no CSP
change on the frontend: `/Users/chafyni/personal/council_access_nyc/_headers` already carries
`connect-src 'self' https://geosearch.planninglabs.nyc`. Note the stricter case it does not cover —
`img-src 'self'` means a raster basemap cannot load on that origin at all, and this project's own
measured policy is `connect-src 'none'`.

`nyccouncil export --out DIR` already emits the bundle: verified, 11,924 artifacts, 20.5 MB.

---

## 10. What this owes before it is built

Each is a measurement, not an argument.

1. **Repair and re-run `bench/coep-tiles/probe.py`.** Rule 11. The negative control must be
   observed to block, or the result is discarded.
2. **Can a `src/wm` service read a file at all?** F23. This precedes the tile question, because a
   renderer outside the fd table has no sanctioned route to bytes and constraint 47 makes the
   obvious workaround unsafe. The draft asked a narrower question — `addProtocol` "inside a worker
   with the constraint-41 deletions applied" — which tests a configuration Rule 1 excludes, since
   constraint 41 binds *process* workers and a `net_*` call is a *process* syscall.
3. **Can MapLibre's `addProtocol` be satisfied from a VFS read?** After 2.
4. **Does a generated view cost more than a hand-written one?** Time a hand-written map against
   the same map as a document. A format that costs a frame is the wrong format.
5. **A negative control for the generator.** Per constraint 39: a document naming a missing
   **required** source must fail loudly, and the harness must be run against a deliberately broken
   document to prove the check can fail. An *optional* source must degrade instead (§6) — the
   draft's blanket "fail loudly" contradicted day 02's requirement. `blur(flat) == flat` is the
   cautionary case: constraint 50.
6. **Does a document round-trip?** Not with `apps/basemap/app.mjs`, which needs `hooks.cards`
   (§7). Use one of the 29 stubs re-expressed as a document, asserted on geometry rather than
   screenshot — constraint 40, "an inert frame and a working one are the same picture."

---

## 11. What this does not solve

- **A host-side renderer has no specified route to bytes.** F23, and the largest hole in the
  design. Constraint 4 permits a main-thread relay only for DOM-only calls; `src/wm` has no bounce
  buffer or futex word; and an OPFS handle taken outside the fd table defeats constraint 47's
  per-inode refcount, so any process opening the same tile archive gets
  `NoModificationAllowedError` and the map goes blank mid-session. Must be answered at M7/M8. It
  does not block §9 step 2, where there is no kernel and no fd table.
- **No map runs as a process.** §2. The document format is unaffected either way, which is the
  point of fixing it now.
- **No third-party basemap inside a window.** Constraint 32 and D14 stand: no iframes, ever.
- **Basemap redistribution is unlicensed.** Rule 2a. Esri's terms are unconfirmed by this
  project's own record, and OpenTopoMap is CC-BY-SA with a mandated notice.
- **Editing is not specified.** `role: "editor"` is reserved and nothing implements it.
- **Legislation does not join to a district.** `nyccouncil` has no district column on
  `legislation`; a bill reaches a district only through its sponsor's term, and only for the
  10,506 of 11,622 bills whose `sponsor_resolution` is `resolved`. A two-hop join is not in the
  format; a map wanting bills-by-district needs `hooks.data`.
- **Bundle staleness is undetectable.** `nyccouncil` derives `vacant` and `current_member` from
  `date('now')` (`store.py:333-334`, `363-364`) and nothing in the bundle records when it was
  exported. A document cannot tell how old its data is. That is a gap in the backend — worth a
  `built_at` key, which the frontend's own `site/manifest.json:2` already has.
