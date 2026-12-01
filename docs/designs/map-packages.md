# Map packages, document types, and a generated view

**Status: design. Nothing here is built.** The interface is specified against the ABI as it
stands; the reference implementation lands in the predecessor first and is adopted here at M7/M8.
See §9.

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
| `../../../30daymapchallenge` | Working static site. The same map stack under `assets/`, diverged. |
| `~/claude/nyccouncil` | Backend on branch `worktree-backend-scaffold`. Emits a versioned JSON bundle. `main` is empty. |
| this repo | No runtime. `src/kernel`, `src/libos` and `src/wm` are empty until M0 (`../../src/README.md:1`). |

Three facts set the shape of everything below.

**The maps are almost entirely unbuilt.** 29 of webxp's 30 day apps are the identical 33-line
stub differing in three strings; `apps/day-02-lines/` is the only real one. In
`30daymapchallenge`, all 30 rows of `assets/days.mjs:10-41` carry `dir: null` — none are built.
So there is no migration cost. A format adopted now is adopted for 59 of 60 maps.

**The map stack is already duplicated, and the copies have diverged.** By `diff`, not by
reading: `maplibre-gl.mjs` (1,098,062 B), `maplibre-gl-worker.mjs` (518,806 B) and `LICENSE.txt`
are byte-identical in both repos. `basemap.mjs` has diverged, and webxp is newer on every shared
file (2026-11-10 against 2026-11-04). `30daymapchallenge` is strictly behind and carries two
defects webxp has already fixed — its `Panel` lacks the re-entrancy guard against
`RangeError: Maximum call stack size exceeded` out of `setPaintProperty`, and its `fillCell`
lacks the `safeHref` URL-scheme check. It also credits Maxar for Esri imagery where webxp credits
Vantor.

**The per-map UI is 60% data.** `apps/day-02-lines/` splits roughly 60/40 data to code, and the
code concentrates in exactly four places (§7). `apps/basemap/app.mjs` — a complete working map —
is almost entirely data. The common case is declarable. The hard case needs four named holes, not
a free-for-all.

---

## 2. A map MUST NOT be a process

This is the load-bearing constraint, and it is not a new one. Three existing rules converge on it.

- **Constraint 15.** "No releasable resource may live in a process worker … A process holds only
  integers." A WebGL context, a tile cache and an `OffscreenCanvas` are releasable resources.
- **Constraint 41.** A process worker MUST have its realm neutered *before program text is
  evaluated*: `fetch`, `XMLHttpRequest`, `importScripts`, `indexedDB`, `caches`, `WebSocket` and
  `Worker` are deleted. MapLibre needs `fetch` and spawns its own worker.
- **`../ABI.md:125-147`.** The `host` syscall group has clocks, random, env, windows, clipboard,
  notify, tty and pty. There is **no socket, connect, or http call.** A process has no specified
  route to a tile server.

A renderer cannot run under those three. That is a result, not an obstacle: it says where the
renderer goes.

> **Rule 1.** The map renderer MUST be a host-side service in `src/wm`, not a process. A process
> MAY own a map window, and then holds only the window fd and the path of a map document.

This is the same split the project already chose for the window manager — `src/wm` is "userland
window manager" (`../../CLAUDE.md:76`), outside the kernel and outside the process realm.

It also disposes of the network gap without inventing a syscall:

> **Rule 2.** A map document MUST NOT name a network URL. Every source, style, glyph and tile a
> map reads MUST resolve to a VFS path, served by the package that installed it.

Which is what constraints 31 and 32 already demand of everything else: `require-corp` is the only
Safari-portable value, so every asset is self-hosted. A map package carries its basemap. Nothing
is fetched at render time, so no `net_*` call is needed for v1, and adding one later does not
change the document format.

---

## 3. Three artifacts, three jobs

The request names all three. Keeping them separate is what makes the result non-bespoke.

| Artifact | Analogue on macOS | What it is |
| --- | --- | --- |
| **Package manifest** — `pkg.json` | `Info.plist` / `CFBundleDocumentTypes` | A package declares what it provides and which document types it can open. |
| **Map document** — `*.map.json` | a document on disk | Declarative. One map: sources, layers, paint, legend, selection. No JavaScript. |
| **View generator** — `/usr/lib/maps/view.mjs` | the application binary | Reads a map document, produces a live window. One generator for every map. |

The thing that makes this work is that **the handler is generic and the document is specific.**
Thirty maps are thirty documents and zero new modules.

---

## 4. The package manifest

A package is a directory under `/usr/pkg/<name>/` containing `pkg.json`. The format:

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
        "extensions": [".map.json"],
        "magic": "web-os.map/1",
        "exec": "/usr/lib/maps/view.mjs",
        "role": "viewer"
      }
    ],
    "assets": ["/usr/share/maps/basemaps", "/usr/share/maps/glyphs"]
  },
  "files": [
    { "path": "/usr/lib/maps/view.mjs", "sha256": "…", "size": 24180, "mode": "0644" }
  ]
}
```

`filetype` is not invented here. webxp's app spec already has the field —
`../../../webxp/docs/apps.md:45-61`, validated against `FILETYPE_NAMES` at
`../../../webxp/src/apps.mjs:256-258`, and `apps/day-02-lines/app.mjs` already declares
`filetype: 'map'`. Today it only picks an icon. This generalises it to a claim about what the
package can open, which is the whole of the request.

`role` distinguishes a `viewer` from an `editor`, so "Open With" can offer both and a default can
be chosen per type rather than per file.

`files` carries a sha256 and a mode per file. The mode matters because this repo's VFS has real
mode bits (constraint 25) and `spawn` enforces them (`../ABI.md:77-78`, errno `ACCES`).

### The registry, and why it is generated

> **Rule 3.** The installed-package registry MUST be a generated index at
> `/usr/pkg/index.json`. It MUST NOT be discovered by directory walk at boot.

Two reasons, and the first is not about performance. `/usr` is mounted read-only from a
build-time JSON index already — `../../PLAN.md:176-178`, the daedalOS `fs2json` shape — so the
index is the thing that exists; a walk would be re-deriving it. The second is webxp's reason,
stated at `../../../webxp/docs/apps.md:19-21`: "A browser cannot list a directory over static HTTP.
There is no request that answers 'what is in `apps/`', so something has to write the answer
down."

webxp's version of this is `apps/manifest.mjs`, a flat list of folder names, and its documented
failure mode is the one to avoid — `../../../webxp/docs/apps.md:23-25`: "a stale manifest is the one
failure mode of this arrangement that looks like nothing at all, because the app is simply not
there."

> **Rule 4.** A package present on disk but absent from the index MUST be reported, not silently
> skipped. `fsck` already sets this precedent: constraint 28, "A snapshot that fails validation
> mounts read-only and surfaces the failure."

webxp's second mechanism is also worth carrying: a package whose manifest fails validation MUST
still register, as a broken entry that lists its problems
(`../../../webxp/src/apps.mjs:366-379`). "An app missing from the Start menu is a question."

### Resolution: file to handler

> **Rule 5.** A document type MUST be resolved by content first, then by extension, then by the
> `filetype` field. The first match wins and the chosen handler MUST be reported.

Content-first is this project's own dispatch rule, from `wasi-userland.md:535-539`: read the
first bytes, `\0asm` → wasm driver, `#!` → interpreter. For a map document the magic is the
`format` key, which is why §6 makes it the first key and mandatory.

Extension-only resolution is what macOS got wrong for twenty years. A map document renamed
`districts.txt` is still a map document.

---

## 5. What the renderer already provides

The generator does not re-implement a map. It drives two existing functions, whose contracts are
fixed and tested.

`createBaseMap(options)` — `../../../webxp/shared/map/basemap.mjs:427`. Reads `root` (required),
`container`, `center`, `zoom`, `bounds`, `basemap`, `tilt`, `draw`. Returns
`{ map, library, basemap, setBasemap, say, redraw, destroy }`.

`buildMapChrome(opts)` — `../../../webxp/shared/map/chrome.mjs:136-243`. Reads `basemaps`, `tilt`,
`hint`, `detail`. Returns `{ root, area, overlays, cards, card, status, bar, detail, instance }`.

Two of their rules are inherited wholesale and MUST be preserved by the generator.

**`draw` is called once per basemap, not once per map.** Quoted from
`../../../webxp/shared/map/README.md:247-257`: "`map.setStyle()` discards every source and layer
added to the previous style. So `draw(map, ctx)` is called again after each basemap change,
always against a fresh and empty style — it may add its sources unconditionally and needs no
'already added?' guard. Anything that has to survive a switch … lives in a variable outside
`draw` and is read back in."

This is why §7 exists. A document's state is exactly "the variable outside `draw`".

**Styles are stamped, not counted.** `styledata` fires repeatedly, and the *previous* style keeps
firing it after `setStyle` is called; a counter gets consumed by a late event and the real one is
skipped, which "left the satellite basemap with no overlay at all and no error to show for it."
`createBaseMap` stamps each style with a serial in its `name` and compares. The prohibition is
normative in `../../../30daymapchallenge/CLAUDE.md:63-70`: it "MUST NOT be replaced by a flag or a
timer."

> **Rule 6.** The generator MUST obtain its map through `createBaseMap` and MUST NOT call
> `setStyle` itself.

And one obligation that is currently hand-written in every map app, which the generator removes
for good:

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

  "window": { "width": 900, "height": 640, "status": true, "singleton": true },

  "view": {
    "basemap": "simple",
    "tilt": false,
    "camera": { "bounds": [[-74.26, 40.49], [-73.70, 40.92]] },
    "hint": "Click a district for its member."
  },

  "state": {
    "showVacant": { "type": "boolean", "initial": false, "label": "Vacant seats only" }
  },

  "sources": {
    "districts": {
      "type": "geojson",
      "data": "/usr/share/nyccouncil/v1/districts.geo.json",
      "featureId": "district_id",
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

  "legend": {
    "title": "Seat",
    "rows": [
      { "swatch": "#4a6fa5", "label": "Filled" },
      { "swatch": "#8a8a6a", "label": "Vacant" }
    ]
  },

  "select": {
    "layer": "district-fill",
    "title": "District {district_id}",
    "groups": [
      {
        "heading": "Member",
        "rows": [
          ["Name", "{current_member.name}"],
          ["District", "{district_id}"],
          ["Seat", "{vacant ? Vacant : Filled}"]
        ]
      }
    ],
    "foot": { "text": "Boundary: {boundary}" }
  },

  "credit": "NYC Council districts, DCP. Boundaries mkqi-d8x3."
}
```

### Rules the format carries

**`format` is first and mandatory.** It is the magic string Rule 5 resolves on.

**`beforeId` is per-layer and explicit.** `ctx.beforeId` "is the insertion point that keeps place
labels above the overlay" (`../../../webxp/shared/map/README.md:259-262`). `day-02-lines` puts seven
layers below it and six above — `lines.mjs:1233-1240`, "Everything from here up sits above the
whole basemap, `ctx.beforeId` included." A format that cannot express both is not expressive
enough to hold the one map that exists. Omitting `beforeId` means on top.

**`$state.x` and `$ctx.y` are the only substitutions.** They are resolved by the generator before
the layer object reaches MapLibre. This is what makes "state read back into `draw`" declarative
rather than a code hook — see §7.

**`join` is mandatory for the civic data, not a nicety.** `nyccouncil`'s
`v1/districts.geo.json` carries exactly two properties per feature: `district_id` (int) and
`boundary` (string) — `src/nyccouncil/artifacts.py:82-103`, verified by reading. No member name,
no vacancy flag. Styling or labelling a district by anything but its number *requires* a join
against `v1/districts.json`. Put the join in the document and it is data; leave it out and every
civic map needs a module.

Every `nyccouncil` path cited in this document is on branch `worktree-backend-scaffold`, not on
`main`, which is empty.

**`{field}` interpolation in `select` and `title`** reads the joined feature properties. Dotted
paths traverse the joined object.

### Which geometry a document must name

> **Rule 8.** A document that draws NYC Council districts MUST name `v1/districts.geo.json`.
> `v1/districts.land.geo.json` MUST NOT be drawn.

Measured, from `src/nyccouncil/store.py:118-127`: the land-only set traces every
Jamaica Bay marsh island as its own ring. District 42 is 28 rings and 7,417 points there against
1 ring and 340 points in the render set; citywide 97,703 points against 21,881. The backend's own
docstring: "`land=True` is for area work, not for drawing." Byte sizes confirm it — 861,340 B
against 3,822,504 B.

This is the kind of mistake a format should make impossible to repeat, and it has already been
made once: the frontend's own `site/data/districts.geo.json` is derived from the land-only set.

---

## 7. State, and the four holes

The honest part. `day-02-lines` was surveyed to decide what a declarative format can cover. The
code concentrates in four places, and three of them are genuinely not data.

**Covered declaratively — `state` plus `$state.x`.** Every toggle in `day-02-lines` works by
flipping a boolean read back inside a layer literal: `showMatched` at `lines.mjs:1166`, `1176`;
`showNoise` at `1244`, `1263`, `1280`, `1301`; `selectedCell` as a filter at `1290`. That is a
declared variable, a control bound to it, and a re-derivation on change. All three are data.

> **Rule 9.** On any state change the generator MUST re-derive every layer property that
> references the changed key, and MUST NOT rebuild the style. Rebuilding would discard the
> camera and re-run every source fetch.

**Not covered. Four named hooks, and nothing else.**

| Hook | What it does | Why it cannot be data | Worked example |
| --- | --- | --- | --- |
| `hooks.data` | Produces a source's GeoJSON from current state. | `ghostData` slices spans out of cached documents; `focusData` runs a simplify mask, coordinate projection and a length computation in one pass. | `lines.mjs:532-547`, `728-751` |
| `hooks.derive` | Rewrites paint on existing layers from state. | Derived paint over four layers from two booleans plus a selection. Initial paint is data; recomputation is not. | `lines.mjs:558-571` |
| `hooks.navigate` | Drill-down trees. | Mutually recursive navigation, each node with its own camera move and a back button closing over its parent. | `lines.mjs:959-1022`, `1029-1078` |
| `hooks.camera` | Viewport-aware moves. | Filters features by live `map.getBounds()`, measures the control column's own width, and branches on canvas width. | `lines.mjs:582-630` |

> **Rule 10.** A hook MUST be a path to an ES module in the same package, named in the document.
> A document with no `hooks` key MUST render with no JavaScript of its own.

The point of naming exactly four is that it is falsifiable. If a fifth map needs a fifth hook, the
format was wrong, and that is a finding rather than a quiet `eval`.

### What this predicts

`apps/basemap/app.mjs` is 173 lines and has one source, two layers, one state variable
(`clicked`) and one click handler. It becomes a document with **no hooks**. `day-02-lines` is
1,603 lines of `lines.mjs` and needs all four. The 29 stubs and the NYC Council map need none.

---

## 8. Where tiles come from

Rule 2 says a document names no URL. The consequence is that a basemap is something a package
installs.

```
/usr/share/maps/basemaps/simple/style.json      the three presets, rewritten to VFS paths
/usr/share/maps/glyphs/{fontstack}/{range}.pbf
/usr/share/maps/tiles/<set>.pmtiles             one file, range-read through the VFS
```

`.pmtiles` is the right shape here for a reason that is already in the constraints: a single file
range-read suits a filesystem where `open()` costs 495 µs and is meant to be rare (constraint
22), and where the blob directory is flat and named by inode (constraint 26). Thousands of
individual tile files would be thousands of `open()` calls; one file is one fd and a seek.

**This is unverified and must not be built on until it is measured.** MapLibre reads tiles
through `addProtocol`, and whether a custom protocol can be satisfied from a VFS fd *inside* a
process-realm-neutered worker has not been tested. It is the first experiment this design owes.
§10.

A tile *server* remains available to the host side, where the realm is not neutered. The
`bench/coep-tiles/` result establishes that tile services with `ACAO` work under full isolation.
Which brings up the problem with that result.

### The tile result is currently not reproducible

`bench/coep-tiles/probe.py` launches `serve.py` and `plain.py` from its own directory and
navigates to `/__coep_probe.html` under a webxp document root. Verified absent: both scripts (the
file on disk is `plain_server.py`) and `../../../webxp/__coep_probe.html`. `../../CLAUDE.md:173`
advertises `python3 bench/coep-tiles/probe.py` as runnable. It is not.

So the 2026-11-11 result — vector tiles, glyphs and three raster sources under full isolation,
zero blocked requests, negative control blocked — is **recorded but not currently reproducible
from this checkout.** By constraint 39 and the house rule at `../../CLAUDE.md:179-181` ("Measure
it. Do not reason it away"), it must be re-measured before any map work leans on it.

> **Rule 11.** `bench/coep-tiles/probe.py` MUST be repaired and re-run, with its negative control
> observed to block, before a map package is built.

---

## 9. How this lands

web-os cannot run this yet. `src/` is empty, M0 is unstarted, and the two milestones that matter
are late: M7 makes a window a file descriptor, and M8 is the only thing that puts a pixel inside
a window — `../../PLAN.md:302`, "Without it no syscall puts a pixel inside a window." Option A
totals 70 days.

The project already has a pattern for exactly this situation, and it is M4a: put something real
on screen early, special-cased, and delete the special case when the ABI catches up.
`../DECISIONS.md` D16: "M4a's window is explicitly special-cased rather than an ABI, and M7
deletes the special case. That has to be said in the code or it becomes the architecture by
accident."

So:

1. **Specify here.** This document. The formats are fixed against the ABI as written.
2. **Implement the reference in webxp**, which has a working map stack, a working app system, and
   `filetype` already in its spec. The generator ships as one app — `apps/mapview/` — that reads
   a map document. The 29 stubs become 29 documents. Nothing in webxp's window system changes.
3. **De-duplicate on the way.** The single copy of `basemap.mjs`, `chrome.mjs`, `panel.mjs` and
   vendored MapLibre becomes the `maps` package's payload; `30daymapchallenge` consumes it rather
   than carrying its own diverged fork. This retires two known defects in that fork and 1.6 MB of
   byte-identical duplication.
4. **Adopt here at M7/M8.** The map document format does not change. `pkg.json` gains nothing.
   What changes is that `exec` is reached through `spawn`, the window is a fd, and the surface is
   a transferred `OffscreenCanvas`.

> **Rule 12.** The webxp implementation MUST be labelled special-cased in its own source, with
> the M7/M8 adoption named. D16's lesson, applied before it is needed rather than after.

The data side has no such dependency and can proceed immediately: `nyccouncil export --out DIR`
already emits the bundle, and serving it from the viewer's own origin needs no CSP change, since
`connect-src 'self'` already covers it.

---

## 10. What this owes before it is built

Each of these is a measurement, not an argument.

1. **Repair and re-run `bench/coep-tiles/probe.py`.** Rule 11. The negative control must be
   observed to block, or the result is discarded.
2. **Can MapLibre read tiles from a VFS fd?** `addProtocol` against a VFS-backed `.pmtiles`,
   inside a worker with the constraint-41 deletions applied. This is the one that decides whether
   Rule 2 is implementable or whether a `net_*` call is unavoidable.
3. **Does a generated view cost more than a hand-written one?** Time `apps/basemap/app.mjs` as
   code against the same map as a document. A format that costs a frame is the wrong format.
4. **A negative control for the generator.** Per constraint 39, a check that reports a rendered
   map must be shown capable of failing. A document naming a missing source must fail loudly, and
   the harness must be run against a deliberately broken document to prove the check works.
   `blur(flat) == flat` is the cautionary case: constraint 50.
5. **Does a document round-trip?** `apps/basemap/app.mjs` re-expressed as a document must render
   indistinguishably from the module it replaces, asserted on geometry rather than screenshot —
   constraint 40, "an inert frame and a working one are the same picture."

---

## 11. What this does not solve

- **No map runs as a process.** §2. A map is host-side until an ABI for surfaces and a route to
  bytes both exist. The document format is unaffected either way, which is the point of fixing it
  now.
- **No third-party basemap inside a window.** Constraint 32 and D14 stand: no iframes, ever. A
  basemap is installed, not embedded.
- **Editing is not specified.** `role: "editor"` is reserved in §4 and nothing implements it. A
  map document is read-only in v1.
- **Legislation does not join to a district.** `nyccouncil` has no district column on
  `legislation`; a bill reaches a district only transitively through its sponsor's term, and only
  for the 10,506 of 11,622 bills whose `sponsor_resolution` is `resolved`. A two-hop join is not
  in the format, and a civic map wanting bills-by-district needs `hooks.data`.
- **Bundle staleness is undetectable.** `nyccouncil`'s documents derive `vacant` and
  `current_member` from `date('now')`, and nothing in the bundle records when it was exported.
  A document cannot tell how old its data is. That is a gap in the backend, not in this format,
  and it is worth a `built_at` key there — the frontend's own manifest already has one.
