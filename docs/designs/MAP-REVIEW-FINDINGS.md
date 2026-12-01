# Map package review findings

Critiques of `map-packages.md` that survived verification against the code. Same purpose as
`REVIEW-FINDINGS.md`: a reader should not re-open a closed question, and should be able to tell a
finding that was confirmed from one that was reasoned.

The first draft of `map-packages.md` was reviewed by a critic given the artifact and the
acceptance criteria but not the author's conclusions. It returned 27 findings. Every one below was
re-verified by reading the cited code before it was acted on; four were rejected or narrowed.

**The headline result: the format as first drafted could not express the one complex map that
exists.** §7 of the first draft named four hooks and offered its own falsification test — "If a
fifth map needs a fifth hook, the format was wrong." The *first* map needed a fifth. The format
now has five, and the claim that `apps/basemap/app.mjs` renders with none has been withdrawn.

---

## Confirmed, and fixed

### F1 · No hook could write chrome DOM, and three of day 02's four panels are computed DOM

`apps/day-02-lines/` builds three cards into `chrome.cards` and writes computed content into all
of them: `buildCards()` at `lines.mjs:314-400`, `renderAggregate()` at `757-820`,
`renderReadout()` at `822-857`, and the noise caption at `1513-1546` (which takes a median across
features and branches on `noise.unit`). None of those is GeoJSON, a paint property, the detail
panel, or a camera move — so none of the four original hooks could hold them.

**Failure scenario:** a document expressing day 02 with `state`, `sources`, `layers`, `legend`,
`select` and all four original hooks renders correct geometry with no "Every run" card, no noise
caption and no "Selected run" readout — three of the four things the day exists to say.

**Fixed:** `hooks.cards`, §7. The hook count is five, and the count is now load-bearing.

### F2 · `select` rows rendered as links, with the label as the link text

`fillCell` destructures an array cell as `[text, href]` — `src/widgets.mjs:71`. `group(heading,
content)` only takes its table branch when `content.columns` is an array (`src/widgets.mjs:148`).
The first draft's example gave bare `["Name", "{current_member.name}"]` pairs and no `columns`.

Verified by reading: `SAFE_SCHEMES` is `{http:, https:, mailto:}` (`src/widgets.mjs:44`), and
`new URL("Christopher Marte", document.baseURI).protocol` is `http:`, so `safeHref` **passes** and
the anchor is created.

**Failure scenario:** the §6 example renders `<a href="Christopher Marte">Name</a>` — the value
never appears, the label is a dead link, and every row is clickable.

**Fixed:** `columns` is mandatory on a `group`, §6.

### F3 · `visibility` cannot take a substituted boolean

MapLibre's `layout.visibility` is a constant-only property accepting the literals `"visible"` and
`"none"`. The first draft's only substitution yielded the raw value, so `"visibility":
"$state.showMatched"` resolves to the boolean `false`. §7 of that draft listed `lines.mjs:1166`,
`1176`, `1244`, `1263`, `1280`, `1301` as "covered declaratively"; all six are `visibility`.

**Failure scenario:** MapLibre's style validator rejects `false`, `runDraw`'s catch fires, and the
map says "The overlay failed to draw" (`basemap.mjs:626-630`). Both of day 02's toggles are
unimplementable.

**Narrowed:** that MapLibre rejects expressions for `visibility` is the published style spec, not
a measurement taken here. The rest stands on the design text alone and is sufficient: `$state.x`
substituted a boolean into a string-typed slot, and `hooks.derive` was scoped to paint only.

**Fixed:** `when` maps a state key to two literals, §6.

### F4 · `apps/basemap/app.mjs` does not render with no hooks

The first draft predicted it would, and §10 made it the round-trip proof — so the proof obligation
was unsatisfiable. Three independent reasons, all verified by reading `apps/basemap/app.mjs`:

1. `:162` is `map.on('click', …)` — map-wide, no layer id. `select` requires a layer.
2. `:163-165` the click *creates* geometry at the cursor and re-`setData`s the source. There is no
   coordinate state type and no click-to-state binding.
3. `:147-157` two readout rows are `map.getZoom().toFixed(2)` and `base.basemap` — live map state,
   not feature properties, which is all `{field}` reads.

**Fixed:** the prediction is withdrawn; `$map.*` is specified; `state` carries a `point` kind and
`select.writes`, §6. That app needs `hooks.cards` for the live-state rows.

### F5 · One `select` layer cannot hold two state-gated click targets

Day 02 has two, each gated on `showNoise` and each opening a structurally different panel:
`lines.mjs:1576-1581` (layer `HIT`, guarded `if (showNoise) return`) and `1561-1566` (layer
`NOISE`, guarded `if (!showNoise) return`).

**Failure scenario:** naming `all-hit` kills the choropleth and makes the entire drill-down
unreachable; naming `noise` means no run can ever be selected, which is the day's argument.

**Fixed:** `select` is a list and each entry carries a `when` gate, §6.

### F6 · The legend lost a channel, and could not be hidden

`noiseLegendRows()` returns `{colour, width, label}` and the renderer sets both `borderTopColor`
and `borderTopWidth` (`lines.mjs:253-267`, `1497-1511`) "because the map encodes the class in
both" — `NOISE_WIDTHS` exists so the map "reads in greyscale … and for a reader who cannot
separate the hues" (`lines.mjs:150`). Visibility is bound to state at `1550`, `1559`. Day 02 has
two keys, not one.

**Failure scenario:** seven classes render as seven equal-width swatches, so the width channel
vanishes from the key while remaining on the map — a reader who cannot separate seven ambers has
no key. And a seven-row key stays visible describing a layer that is switched off.

**Fixed:** `legends` is a list; rows carry `width`; each legend takes a `when`, §6.

### F7 · Class breaks had to be written twice

`noiseStepExpression()` (`lines.mjs:241-245`) and `noiseLegendRows()` (`253-267`) are both derived
from `NOISE_BREAKS` (`:166`) "so the colour, the width and the legend cannot disagree about where a
class starts" (`lines.mjs:236-238`). The first draft put a literal `step` expression in `paint` and
literal labels in `legend`.

**Failure scenario:** move a break edge in the paint expression and the legend still reads the old
range. The map and its key disagree, and nothing can catch it.

**Fixed:** a `classes` block declares breaks, colours and widths once; paint and legend both
derive from it, §6. This is the one place the format is *less* general than MapLibre on purpose.

### F8 · `window.singleton` in a document is inert, and a singleton handler is worse

Verified at `src/desktop.mjs:480-496`: `program.singleton` is checked against
`w.programId === id`. One generic handler is one program.

**Failure scenario, from the code:** mark `apps/mapview` singleton, open two documents, and the
second never renders — `launch` focuses the first window and logs "mapview is a singleton and is
already open; its launch arguments were not used" (`desktop.mjs:488-493`). The reader is looking at
the wrong map.

**Fixed:** removed from the document format; §9 records that the handler MUST NOT be a singleton.

### F9 · Hook modules are instantiated once per URL, which is the bug both map apps warn about

An ES module is instantiated once per URL, so module-scope hook state is per-package, not
per-window. Four places in webxp say why that is wrong, in their own source:
`apps/day-02-lines/app.mjs:56-61`, `lines.mjs:1379-1381`, `apps/basemap/app.mjs:71-73`, and
`basemap.mjs:430-433` — "a second window whose zoom buttons drive the first one's camera."
`startDay` keeps all ten state variables in a per-call closure (`lines.mjs:413-449`).

The first draft also left sharing undefined. Read as one module per hook, the four hooks share no
state — and `hooks.data` for `GHOSTS` reads `ghostSpans`, which the drill-down writes
(`lines.mjs:672`, read at `533-547`), so the worm silently returns empty.

**Fixed:** a hooks module default-exports one factory called once per window, returning the five
hooks over one closure, §7.

### F10 · "Fail loudly on a missing source" contradicts required graceful degradation

`street-noise.json` is deliberately optional — `lines.mjs:437-439`: "Optional throughout: the page
is useful without it and must not fail for its absence." Two nested `try`s at `1128-1143` degrade
to a *disabled* control and "No segment data." (`1486-1493`), "Disabled rather than hidden: a
control that is absent looks like a feature that does not exist."

**Fixed:** `optional: true` on a source, and §10's negative control now targets a required source.

### F11 · A document could not bring its stylesheet

`apps/day-02-lines/app.mjs:39` is `styles: ['../../shared/map/map.css', 'app.css']`, and
`app.css` is 78 lines carrying `.readout`, `.delta`, `.key`, `.noise-legend` and more. The document
format had no `styles` key, so every card and legend rendered unstyled.

**Fixed:** `styles`, §6.

### F12 · No hook published a per-window handle, so the existing checks go dark

`win.lines` exposes ~22 accessors (`lines.mjs:1384-1453`) and `scripts/check.py` drives them.
`focusLengthAt` exists only for a check (`lines.mjs:1445-1452`) and is what asserts the day's
coastline-paradox argument. Without a handle, §10's negative control and geometry-asserted round
trip are both unimplementable — which is the obligation constraint 39 exists to impose.

**Fixed:** the factory returns an optional `expose`, published on the window, §7.

### F13 · Converting the 29 stubs empties the one desktop icon

Verified at `apps/map-challenge/app.mjs:42-45`: it filters `desktop.programs` by the id prefix
`day-`. Documents are not programs.

**Failure scenario:** convert the stubs and the 30DaysOfMaps folder — "the one icon on the
desktop" (`apps/day-02-lines/app.mjs:26-27`) — lists nothing.

Also confirmed: `src/apps.mjs:266` rejects any unrecognised app-spec key, so §4's handler fields
cannot be added to a webxp app spec without editing the key lists in `desktop.mjs` and
`window.mjs`.

**Fixed:** §9's "Nothing in webxp's window system changes" is withdrawn and the required changes
are listed.

### F14 · `mode: "0644"` on the handler makes every map fail to open

The first draft's own `pkg.json` gave `/usr/lib/maps/view.mjs` mode `0644` in the same paragraph
that said `spawn` enforces mode bits with `ACCES` (`ABI.md:77`).

**Failure scenario:** install that manifest, open any `.map.json`, get `ACCES`. No map opens.

**Fixed:** `0755`, §4.

### F15 · Rule 8 did not prevent the land geometry being drawn

Verified by reading `store.py:288-305`: `get_district_geometry` prefers the water-included
boundary and **falls back to land** when the render ingest has not run, labelling the result
`"land"` so "the caller is told which it got rather than silently drawing marsh islands."

**Failure scenario:** export a bundle before `replace_render_geometry` has run.
`v1/districts.geo.json` exists, a document names it exactly as Rule 8 required, and it contains
97,703 points of marsh island. Rule 8 was satisfied and the map drew what Rule 8 forbids.

**Fixed:** Rule 8 now asserts on the per-feature `boundary` property, not the filename. The
backend's own design anticipated this and the format was not reading the signal it offers.

### F16 · Rule 2 was presented as a consequence of constraints 31 and 32; it is a policy choice

Constraint 31 reads: "self-host every font, icon and asset, and **route every remote image through
one helper that sets `crossorigin="anonymous"`**" — remote resources are contemplated, not
forbidden. Constraint 32 is about iframes. And D14 measured the opposite of what the draft
implied: tile services with `ACAO` work fine under full isolation.

The undisclosed cost: all three basemap presets are remote (`basemap.mjs:55`, `:64`, `:105`, plus
glyphs), and re-hosting them means redistributing third-party tiles. `basemap.mjs:60-65` already
records that Esri's terms "generally contemplate an account for application use… **Nobody here has
confirmed this use is licensed**," and OpenTopoMap is CC-BY-SA with a mandated notice.

**Fixed:** Rule 2 is labelled a policy choice with its licensing cost stated, §2 and §8.
Constraint 52 is reworded.

### F17 · Rule 3 made Rule 4's check impossible to fire

Rule 3 justified a generated index on the grounds that `/usr`'s mount *is* a build-time index.
Rule 4 then required reporting "a package present on disk but absent from the index." If the index
is the only enumeration, there is no other side to compare against.

**Fixed:** §4 now separates the build-time index from installed packages under `/`, and says
plainly that installation into `/usr` is a build step — `ABI.md:112`'s `ROFS` makes a runtime
install impossible there, which the draft never said.

### F18 · Rule 2 and §9 specified mutually exclusive data paths

Rule 2 required every source to resolve to a VFS path. §9's last paragraph had the civic bundle
"serving it from the viewer's own origin," which is a network fetch. §6's example follows Rule 2,
so §9 was the wrong one — and it was the only place the design said how the civic data arrives.

**Fixed:** §9 now describes the bundle being installed into the VFS, with the HTTP path named as
the webxp-only arrangement it is.

### F19 · The first experiment tested a configuration Rule 1 excludes

§10 item 2 proposed testing `addProtocol` "inside a worker with the constraint-41 deletions
applied." Constraint 41 applies to *process* workers; Rule 1 puts the renderer in `src/wm`, whose
realm is not neutered. And a `net_*` call is a process syscall, so "whether Rule 2 is
implementable" could never turn on it.

**Fixed:** the experiment is reframed, §10. D18 inherited the same framing and is corrected.

### F20 · Content-first resolution cannot work on a JSON object key

Rule 5 resolved on `format` as a magic string "in the first bytes." JSON key order is a serializer
accident: `json.dumps(doc, sort_keys=True)` puts `credit` first and `format` eleventh. The
cascade's third step was "the `filetype` field", which per §4 lives on the *handler*, not on a
document — so it could never disambiguate anything.

**Failure scenario, which is §4's own advertised example:** a valid document with sorted keys named
`districts.txt` matches nothing and opens in no handler, while §4 claimed "a map document renamed
`districts.txt` is still a map document."

**Fixed:** resolution parses the candidate and reads `format` from anywhere in the top-level
object, §4. The "first bytes" framing was borrowed from executable dispatch, where it is correct,
and does not transfer to a structured document.

### F21 · `selectedCell`, `focus` and `passSpan` were miscategorised as declaratively covered

None has a control. `selectedCell` is written by a feature click (`lines.mjs:961`) and cleared by
panel close (`1598` → `917`). `focus` is a `{id, doc, projected}` triple (`:447`); `passSpan` is an
object (`:445`). The draft's `state` entries carried `{type, initial, label}` — a label implies a
control.

**Fixed:** `state` distinguishes `control: false` keys written by `select.writes` or a hook, §6.

### F22 · `redraw()` is not a safe re-derivation primitive

`basemap.mjs:743-746` → `runDraw()` (`613-637`) calls `draw` against the *current* style without
removing anything, and the `draw` contract is that it adds sources unconditionally. So calling
`redraw()` outside a style change re-adds existing ids, MapLibre throws, and the catch degrades to
"The overlay failed to draw."

**Fixed:** §7 states that re-derivation sets properties on existing layers and MUST NOT call
`redraw()`, and that a document needing a layer *added* on state change declares it up front with
a `when`.

---

## Confirmed, and recorded as open

### F23 · A `src/wm` renderer has no specified route to bytes. This is the deepest hole.

This is the finding that cost the design the most, and it is not fixed.

§2 disqualified a map-as-process partly because "a process has no specified route to a tile
server." The critic showed the same gap reappears on the host side. Two exhaustive cases:

- **The wm reads through the kernel.** Constraint 4 permits a main-thread relay only for "DOM-only
  calls — window operations, clipboard, notifications". The ABI is the *process* ABI, reached over
  a per-process bounce buffer and futex word; `src/wm` has neither, and on the main thread it
  cannot `Atomics.wait` at all (constraint 1).
- **The wm takes its own OPFS handle.** It is same-origin so it can, but that handle is outside the
  fd table, and constraint 47 requires sync access handles to be "refcounted per inode beneath the
  fd table." **Failure scenario:** a map window holds a handle on a tile archive; any process that
  `open()`s the same file gets `NoModificationAllowedError`. The map goes blank mid-session, or the
  other process fails, depending on order — and constraint 47's remedy is unavailable by
  construction for a reader that is not beneath the fd table.

Recorded as the first thing M7/M8 must answer, §11. It does not block the webxp implementation,
where there is no kernel and no fd table, which is part of why §9 lands there first.

### F24 · §8's `.pmtiles` argument cited the wrong constraints

The draft justified a single archive by constraint 22's 495 µs `createSyncAccessHandle` and
constraint 26's flat blob directory. Both govern the **OPFS** blob store; the cited path was under
`/usr`, which `PLAN.md:176-178` mounts read-only from a build-time JSON index — not OPFS.

The conclusion may still hold on request-count grounds. The derivation did not.

**Fixed** to the argument that was actually available — constraint 22's "`open()` MUST be rare and
fd-based I/O common" — and labelled as unmeasured, §8.

---

## Rejected or narrowed

### R1 · "`connect-src 'self'` is unsourced" — narrowed, not rejected

The critic grepped this repo and found no such policy, correctly. But the claim was about the
*frontend*, and it is true there: `/Users/chafyni/personal/council_access_nyc/_headers` carries
`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'
https://geosearch.planninglabs.nyc; …`, verified by reading.

The finding stands as a citation defect — the claim had no address — not as a false claim. Fixed by
citing the file. Worth noting what the critic's grep did surface: this project's own measured CSP
is `connect-src 'none'`, which is a stricter environment than the frontend's and is the one a
web-os map would live in.

### R2 · "`panel.mjs` does not exist in 30daymapchallenge" — confirmed, scope corrected

Correct: that repo's `Panel` is a class inside `assets/chrome.mjs`, and there is no standalone
`panel.mjs`. §9 step 3's "single copy of … `panel.mjs`" has no file to replace; Panel must be
extracted from `chrome.mjs` first. Priced in §9.

### R3 · "The `safeHref` fix is not in the payload" — confirmed, claim withdrawn

Verified: `safeHref` is defined only at `src/widgets.mjs:53` and appears nowhere under
`shared/map/`. So shipping `basemap.mjs` / `chrome.mjs` / `panel.mjs` / vendored MapLibre does
**not** retire that defect. D19's "One package payload retires all of it" was false for one of the
two defects it named. Corrected in §1, §9 and D19.

### R4 · Minor citation defects — all confirmed, all fixed

- `wasi-userland.md:535-539` does not contain the exec-dispatch rule; it is at **539-541**. Cited
  twice, including in normative constraint 53. Verified by reading: 535 is "collected into
  `dist/LICENSES` at pack time."
- "differing in three strings" is wrong; `diff apps/day-01-points/app.mjs
  apps/day-03-polygons/app.mjs` shows **five** across three hunks.
- "`land=True` is for area work, not for drawing" is in `artifacts.py:85-87`, not
  `store.py:118-127`. The numbers in the same sentence are from `store.py` and are correct.
- "`draw` is called once per basemap, not once per **map**" was presented beside "Quoted from";
  the heading says "not once per **page**".
- "60/40 data to code" and "60% data" named no method or denominator. Both are now stated as a
  line count over named files, or dropped.

### R5 · Byte sizes for the two GeoJSON documents — resolved by measurement

The critic could not verify 861,340 B against 3,822,504 B without a populated database, and noted
the backend's docstring says "837 KB against 3.7 MB".

Both are right. Measured here by running `nyccouncil export` against the committed database: the
files are 861,340 B and 3,822,504 B, and the docstring's figures are the same numbers rounded.
Point counts also reproduce the backend's own claim exactly — 21,881 against 97,703.
