# CLAUDE.md

Guidance for working in this repository. My global rules in `~/.claude/rules/` still apply —
this file adds only what is specific to web-os, and does not restate them.

## What this is

A browser-hosted operating system: Windows 7 surface, Linux-shaped runtime. Processes with pids,
a syscall ABI, a POSIX-ish VFS, a real shell.

**The one invariant.** A process reaches the system only through the syscall channel. Not by
convention — by construction. The predecessor (`../webxp`) failed because apps were ES modules
that imported the filesystem directly and each app *was* its window, so nothing was isolated,
killable or backgroundable. Every change here is measured against whether it preserves the
boundary.

## Onboarding

Read in this order. The whole set is about 90 minutes; the first four are about 25 and are enough
to start work.

| # | File | Read it for | Size |
| --- | --- | --- | --- |
| 1 | `CONTEXT.md` | What a kernel, process and syscall *are*; why a browser makes this hard; what the other web OSes do; what the predecessor got wrong. **Start here even if you know Unix** — §2 and §4 are project-specific. | 5 min |
| 2 | `docs/CONSTRAINTS.md` | the numbered constraints (`grep -c '^[0-9]\+\.' docs/CONSTRAINTS.md`). **Normative.** Cite by number in code comments and commit messages. | 10 min |
| 2b | `docs/PRACTICES.md` | How the work is done, as numbered rules each carrying the INCIDENT that earned it and the condition that RETIRES it. **Normative.** `scripts/check_practices.py` lints that shape, because a rule with no staleness test is one nobody will retire. | 5 min |
| 3 | `docs/ABI.md` | The syscall table — the specified and realised counts (`docs/ABI.md` §Two counts prints both; it is the one place they are reconciled and this file no longer restates them), and §Two counts is the reconciliation, with the identity that ties them — plus the SAB layout, errno space, fd inheritance, and the five decisions that carry the design. | 7 min |
| 4 | `MILESTONES.md` | What is done, what is next, the proof and negative control each milestone owes. | 5 min |
| 5 | `docs/DECISIONS.md` | 45 decisions (`grep -c '^## D[0-9]' docs/DECISIONS.md`), what each rejected, and whether it rests on a measurement or a judgement. **Read before arguing with any of them.** | 12 min |
| 6 | `PLAN.md` | Why the order is the order; options A/B/C; §9 what critics changed; §10 what is still unknown. | 15 min |
| 7 | `docs/designs/REVIEW-FINDINGS.md` | 24 verified critiques. Several are traps already walked into once. | 15 min |
| 7b | `docs/LEARNING-MODE.md` | Option D: the learning mode and the teaching CPU. Read §2 (where the honesty line sits) before writing any view. | 12 min |
| 8 | `docs/GLOSSARY.md` | Lookup, not prose. Use it as you go. | — |

Then as needed: `docs/research/gap-04.md` for the measurements everything is sized from,
`docs/research/gap-03.md` for how the ABI was derived, `docs/research/gap-07-fork.md` for why
`fork` is unavailable and why the first answer to that question was wrong, `docs/designs/*.md` for the four long-form
candidate architectures, `docs/research/01-07` for the reference-system teardowns.

### You are oriented when you can answer these without looking

1. Why must the kernel be a dedicated Worker rather than the main thread? (Two reasons: one is a
   thrown exception, one is a measured latency.)
2. What does a process actually hold, and why nothing else?
3. Why is there no `fork`, and what exactly does a shell lose?
4. What makes per-app-origin isolation and a blocking syscall channel mutually exclusive?
5. What does M6 close, and why is calling it "security" wrong?
6. Why is the OPFS blob directory flat and named by inode?
7. Why can't an Aero glass check use a flat backdrop?
8. M0 was the one milestone that could invalidate the whole plan. What did it measure, what did it
   accept on, and what did it change about the plan? (Three things it changed are in
   `MILESTONES.md` §M0; one of them makes the process table's cap advisory.)

If any answer is not available to you, the file that carries it is in the table above. If an answer
in the repo seems wrong, see §When a constraint looks wrong — do not route around it.

### What is where

```
CONTEXT.md        background: OS concepts, browser limits, the other web OSes, webxp
PLAN.md           the three options, the schedule, what critics changed, open gaps
MILESTONES.md     tracker: status, proofs, negative controls, open experiments
CLAUDE.md         this file: working rules for the codebase
README.md         orientation and the one-command start
docs/
  CONSTRAINTS.md  the numbered constraints (`grep -c '^[0-9]\+\.' docs/CONSTRAINTS.md`)  ← cite these
  PRACTICES.md    how the work is done, each rule with its incident and its expiry. The COUNT is
                  not written here — it read 10 and then 11 and was falsified both times by the
                  commit that added the next rule. `scripts/check_practices.py` prints it
  ABI.md          the syscall table: specified against realised, reconciled in §Two counts, and §Two counts reconciles them
  DECISIONS.md    decision log with evidence class per decision
  GLOSSARY.md     terms
  LEARNING-MODE.md  option D: learning mode, the teaching CPU, device providers
  designs/        4 candidate architectures + REVIEW-FINDINGS.md
  research/       507 cited claims. Raw evidence, append-only.
scripts/
  serve.py        COOP/COEP static server. --no-isolation to prove a check fails.
  cdp.py          Chrome DevTools Protocol driver, carried from webxp
  check.py        the harness: one registry, --prove-failure, the negative controls
  check_floors.json  committed min_expectations ratchet. Lowering a floor is a reviewable diff.
bench/
  coep-tiles/     worked example of the harness discipline, with a working negative control
  syscall-contention/  M0's bench: the saturation sweep and its eight controls
  feasibility/    option D feasibility: RV32I MIPS, Proxy-MMU cost, trace-ring cost
  m16-resize/     M16's half-day probe, run BEFORE its code: is a resize grip drivable over CDP,
                  can the suite be driven at a chosen dpr, and does a backing store follow its
                  client box. It also answered M17's first question as a side-effect
  m17-wheel/      M17's probes. `probe.py` measured the WHEEL'S UNIT (constraint 297) and that the
                  transport does not coalesce (298); `probe.mjs` asserts the clip RESET under node;
                  `firefox-scroll.py` scrolls the list in a SECOND ENGINE with trusted input
  m18-keys/       M18's gates. `clickcount.py` measured WHICH EVENT CARRIES THE CLICK COUNT in both
                  engines — `pointerdown.detail` 0, `mousedown.detail` 1 then 2 (constraint 300) —
                  and `firefox-keys.py` opens a row and walks a list with REAL keys in Firefox,
                  with a `--prove-failure` half that substitutes `j` for the Down arrow
  m19-advance/    M19's advance-table measurement, run BEFORE the table was published. Replays a
                  real DL_TEXT op through `src/wm/surface.mjs`'s OWN Surface and measures in the
                  context the renderer left, so the font string is nowhere in the measurement path.
                  Two engines x three ratios x 17 sizes; `table-headless.json` IS the candidate
                  table and `results-headless.json` the verdict (constraints 302, 303)
  m19-hover/      M19's hover measurement — the one constraint 223's reversal rests on. 500 driven
                  moves into a held program in three worlds, each served from its own patched COPY
                  of the tree, plus `firefox-hover.py` with REAL trusted input. STALE AS A RIG now
                  that the kernel coalesces by default; the numbers stand, the re-run misleads
  m19-host/       `drive.py`: the page's half alone — a hover delivered, a hover that is not a drag,
                  a leave, a rendered cursor and a refused one. Six clauses, `--prove-failure`
  m19-page/       `firefox-m19.py`: www/m19.html in Firefox, through the page's own `M19.listState`
                  and `M19.aimAt` — so a second engine grows no display-list reader of its own
  m19-details/    `firefox-details.py`: the sort, the range select and the hover on the LANDING
                  page in Firefox with real trusted input. Two controls, each naming its own
                  subset, and `--prove-failure`
  m19a-seed/      M19a's three measurements, run BEFORE the seed was written. `probe.mjs` drives the
                  REAL `src/kernel/store.mjs` through six mount worlds under plain Node and scores
                  the gate expression against all of them — `--control` substitutes `!store.readOnly`
                  and the run then seeds a POPULATED volume (constraint 306); `probe.py` times the
                  copy phase by phase inside a real process against a real OPFS; and the seed's own
                  journal is replayed at all 7,763 truncations and 1,109 bit flips
  m19a-seed-firefox/  `firefox-session.py`: CAN A READER CHANGE THINGS, AND DO THE CHANGES STAY? The
                  bare URL in Firefox with real trusted input — a file created in the session's tree,
                  read back out of the file manager's own rows, and still there after a reload.
                  `--prove-failure` takes the volume away between the boots
  m20-verbs/      M20's six verbs and two menus. `probe.mjs` is 99 clauses under plain Node against a
                  fake filesystem and a fake window, with `loader.mjs` — a resolve hook making
                  `/src/abi.mjs` mean this repo's, so the probe imports THE PROGRAM THAT SHIPS rather
                  than a rewritten copy. The fakes are not gentler than the real thing (98): `rename`
                  CLOBBERS, `O_EXCL` refuses EEXIST, a published data object is SEALED.
                  `firefox-verbs.py` drives the LANDING page in Firefox with real trusted input —
                  right-click, New folder, F2, Delete, reload — and scores nine named clauses with
                  five controls. **It maximizes the window with a caption double-click first**,
                  because a content-fitted `files` window has NO EMPTY PAPER inside its clip
                  (measured: client box 428x122 CSS px, viewBox `{y:22,h:74}`, last row 4 px past
                  it), so the empty-space menu is otherwise unreachable
  range-optional/ THE DEPLOYED FILESYSTEM'S OWN FAILURE AS A GATE. `probe.mjs` runs the real
                  `mountProvider` against TWO REAL `scripts/serve.py` ORIGINS under plain node — one
                  honouring `Range`, one `--ignore-range` — and compares all 56 of /usr's objects
                  byte for byte between them, because a count agreeing says nothing about which
                  bytes arrived. It LAUNCHES the one server rather than implementing a second 206.
                  `drive.py` is the browser half: the bare URL with `ranges = False`, and its control
                  reproduces the deployed notes BYTE-IDENTICALLY
  m21-bin/        M21's measurement, TAKEN BEFORE THE BIN WAS DESIGNED. `probe.mjs` enumerates the
                  whole half-state space of a delete-to-Bin: four candidate origin stores x both
                  tear orders, torn at EVERY truncation offset and EVERY single-bit flip, replayed
                  through the real `VFS.applyOp` under fsck's stop-at-first-rejection rule, plus
                  restore's two orders and the record codec's own fuzz — 26,403 cases in 0.54 s. It
                  is what made the origin record a SYMLINK (309), found restore's order FORCED (310)
                  and measured `rename` clobbering an occupied path with no tear at all (311).
                  `sidecar.mjs` is the file-sidecar format the measurement REJECTED, kept as
                  evidence; `firefox-bin.py` is the Firefox gate on the LANDING page
  m21-abi/        `probe.mjs` is `utimes` and `realpath` under node, every refusal asserted
                  separately; `mutate.py` is two mutants of the ABI's own self-test
  m21-files/      `probe.mjs` drives `files` against `src/fs/vfs.mjs` ITSELF — the real codecs with a
                  Map where the blob store would be — because the three facts this milestone turns on
                  are ones a fake would have to be TRUSTED about (98)
  m22-switch/     M22's chord measurement, TAKEN BEFORE THE TABLE WAS WRITTEN. `chords.html` is the
                  served fixture; `probe.py` drives it in BOTH engines and scores 25 candidates on
                  five clauses, running each a SECOND time with the listener cancelling nothing —
                  the per-chord positive control that tells a FREE chord from a BORROWED one (312).
                  The whole table is gated behind a bare `5` keydown, because headed Chrome here
                  delivers no key at all and an ungated run reads that as 25 taken chords. It found
                  Firefox's `key: "~"` for Shift+Backquote (313). `firefox-shell.py` is the Firefox
                  gate: 32 clauses over the LANDING desktop, with `--prove-failure` the
                  `save-to-window-fd` world that moves exactly ONE of them
  m22-pins/       `probe.py`: ARE A PIN AND A TRAY ICON ROWS A PROCESS PUBLISHED, and does the pin
                  survive a reload? It exists because one route was already wrong when it was
                  written — the pin toggle was first a `WITEM_CONTEXT` row raised from bare desktop,
                  which can NEVER be pressed (the desktop window is neither surfaced nor text, so it
                  receives no `WEV_POINTER`), and a source read cannot tell those worlds apart.
                  `--prove-failure` opens the same menu and dismisses it with Escape, which is the
                  positive control for the click. `firefox-pins.py` is the same gesture in Firefox
  m22-band/       `probe.py`: IS A BUTTON PAST THE 42 CSS px SHRINK FLOOR REACHABLE, and what does
                  `band-clips` actually take away? It measured the WHEEL'S AXIS (deltaX moves it,
                  deltaY moves it 0) and that `overflow: hidden` does NOT stop a programmatic
                  `scrollLeft` — which is what rescoped the control to the wheel clause alone.
                  `firefox-band.py` is the second engine, where the scrollbar is suppressed by a
                  different property
  m23-blit/       M23's decode measurement, TAKEN BEFORE `DL_BLIT` HAD A CALLER — CAN A PROCESS
                  DECODE AN IMAGE, AND WHERE? `program.mjs` starts a fresh decode in each of the
                  three states a process can be in (parked, spinning, awaiting) on a real kernel in
                  M6's stripped realm under its live CSP, then reads the pixels back and compares
                  them to `/usr/share/logo.rgba`. It falsified `docs/PLAN-SHELL.md` §M23's premise:
                  `createImageBitmap` is NOT in `src/libos/lockdown.mjs`'s `TARGETS`. Answer: only
                  in an AWAITED turn (318, D42). `probe.py` scores it and exits 4 on a control that
                  proved nothing; `firefox-decode.py` gates on AGREEMENT with Chrome, not on the
                  answer; `firefox-views.py` is the file manager's seven clauses in Firefox
  m23-page/       `program.mjs` is `m23blit`, a process whose surface is PINNED at 320x200 device
                  px so every pixel clause is ratio-free; `drive.py` scores four declared controls
                  and `--live` gates the BARE URL; `firefox-blit.py` reads the blit's pixels in a
                  second engine
  m23-files/      `probe.py`: the Explorer surface no registered check reaches — four of M23's five
                  R-numbers are unreachable from the Details view BY CONSTRUCTION. It is what found
                  `DL_BLIT`'s payload channel unconnected end to end, three lines in three files,
                  and said so in its own diagnosis rather than blaming the program. **It is 17 of
                  18 and exits 1**: `the pixels are the logo's` samples two px inside the op's
                  origin and the plate-centred blit is not there — see `MILESTONES.md` M23 §What is
                  owed. `firefox-files.py` is the eight-clause gate in Firefox
  m30-term/       THE TERMINAL AS A READER USES IT. `ctrlc.py`: DOES A CANCELLED COMMAND LEAVE THE
                  NEXT PROMPT ON A FRESH LINE? Reported as `~$ ;sl~$ ls~$ ls` — three prompts and
                  two dead fragments on ONE line. **NO REGISTERED CHECK COULD SEE IT**:
                  `www/m4a.html:386` sends the byte at an EMPTY prompt, where there is no abandoned
                  text for a prompt to follow, and the clause it feeds tests
                  `echo.text.includes("\u0003")` — the BYTE and not the rendering. Both were right
                  about what they asserted. This types FIRST and then cancels. `tab.py`: DOES `Desk`
                  COMPLETE TO `Desktop`? 7 clauses, 4 controls, and the ABI needed NOTHING — the
                  lead's brief said raw mode was unreachable, having grepped `TCGETS`/`tcsetattr`,
                  and this project named them `SYS_tty_get`/`SYS_tty_set` (`src/abi.mjs:125`), with
                  `bench/m4b-fs/program.mjs:321` already turning `ISIG` off through them. **IT FOUND
                  TWO DEFECTS IN ITS OWN CHANGE**, both now clauses: a raw read is not one line
                  (337), and `^D` on a typed line stopped delivering it where the discipline's VEOF
                  branch commits. Both probes import `bench/m26-desktop/probe.py`'s server, driver
                  and screen reader, so the COOP/COEP headers and the CDP connect sequence are not
                  written a second time
  m26-dragname/   WHAT FOLLOWS THE CURSOR WHEN A READER DRAGS A FILE? `probe.py` drives the LANDING
                  desktop, creates its own fixture at a real prompt and reads `[data-drag-image]`'s
                  TEXT and its COMPUTED STYLE mid-gesture — the chip read `obj 5` and nothing
                  anywhere asserted its words, only that one was up. Three controls, each scored
                  against a declared subset: `obj-id-label` restores the id, `no-kernel-name` drops
                  the field from the kernel's post and HOLDS `theChipIsTheKernelsOwnWords` — the
                  clause that makes D39's division assertable — and `undressed-chip` puts the
                  `.aero-desktop ` ancestor back on the chip's rule, which the chip can NEVER match
                  (336). THAT SECOND DEFECT WAS FOUND BY A CONTROL SCORING ITSELF: a nameless chip
                  was DECLARED to be a blank pill and measured `{w: 0, h: 0}`. The dressing clause is
                  a computed style and never a box size, because the UNDRESSED box is the LARGER —
                  84x21 of inherited monospace against 76x22 of Segoe UI. `--prove-failure` runs the
                  three ONE AT A TIME, because served together one writes words over another's
                  absence. `probe.mjs` is `dragLabel` under plain node: 8 clauses, three separate
                  no-path shapes, none of which the product can reach
mockups/
  milestones.html   what is on screen at each milestone (M0-M14, D0-D8)
  learning-mode.html the three learning-page types + the coverage matrix
  shoot.py          renders both and fails on a JS error
src/
  abi.mjs         every integer both sides agree on, and nothing else   ← see below
  fs/             the filesystem codecs, the mount table and the byte ring: PURE  ← see below
  kernel/         the only privileged code
    pipe.mjs      the pipe: a kernel-side buffer, and the EOF/EPIPE asymmetry
    pty.mjs       the pty and the line discipline. Ctrl-C lives here, not in the terminal app
    synth.mjs     ONE adapter for every generated filesystem; a new one is two functions
    procfs.mjs    /proc, regenerated per read from the live process table — never cached
    devfs.mjs     /dev, and the one renderer /dev/trace and the page both read
    trace.mjs     the syscall trace ring. Reads no clock; see constraint 72
    providers.mjs the provider table as DATA, and the only place a request URL is built
    advance.mjs   M19: the measured glyph advances, as DATA and never as a measuring capability.
                  One frozen table and the string /dev/advance serves, built once at load
    providerfs.mjs  /usr, mounted atomically over a provider or refused loudly
    seed.mjs      M19a: the read-only base copied into the writable volume ONCE (D40). `maySeed` is
                  the gate and it is three conjuncts, one per failure world; the copy is staged and
                  published by ONE rename, so a reader's tree either is the whole base or does not
                  exist. A second copy over an edited tree is constraint 28's defect (306)
    wins.mjs      M7: a window IS a file description. The event ring, the owner chain, the
                  destroy cascade, the not-responding detector. It replaced M4a's console.
                  M12's blur governor is here too: `governBlur` is an admission controller
                  over blurred area, degrading by z-order from the bottom
    dataobj.mjs   M10: the typed data object, the ONE clipboard slot and the ONE drag session.
                  Refcounted payloads a process reaches by fd, so teardown releases them
  libos/          in-process syscall stubs + realm lockdown — the trust boundary
    lockdown.mjs  M6: what a program's realm loses, as data. Fails CLOSED and says why
  bin/            the programs in /usr/bin, one file each. `true.mjs` states the program contract
    desktop.mjs   M14: the shell's CONTENTS as a process. It publishes eight `WITEM_*` kinds and
                  only ONE of them is a folder visualized — `WITEM_DESKTOP`. `WITEM_MENU` (the
                  start menu), `WITEM_JUMP` (jump lists) and `WITEM_TRAY` (the tray and the pins)
                  are genuinely the shell's, they are what `--negative no-items` is pointed at, and
                  M25 LEAVES THEM HERE: moving them would delete D39's own evidence. Its header
                  still records `raiseMenu` as unreachable because the desktop window is not
                  surfaced; surfacing it is what makes that written code live
    files.mjs     the file manager, and since M25 the ONE icon-grid arithmetic (`FILES_METRICS`)
  share/          the data files `/usr/share` mounts: a PNG nothing here decodes, the same
                  image as a DOBJ_BITMAP payload, and a text file. M10's proofs need real bytes
  skel/           `/etc/skel`'s job: what a new reader's home starts with, as FILES. Four
                  `.desktop` entries under `skel/Desktop/`, mounted read-only inside the base and
                  copied into `~/Desktop` ONCE, by the `mkdir` that created it
  wm/             userland window manager
    window.mjs    the frame: geometry, clamp, drag, arrow keys — and M11's FOUR glass strips.
                  M14's eight resize grips, Aero Snap's three thresholds and `boxForState` are
                  here too: what a docked state MEANS as geometry, in one place, so the snap
                  ghost cannot promise a rectangle the window will not take
                  It builds the structure and names nothing about how it looks, which is what
                  lets M7-M10's checks drive an unskinned frame
    aero.mjs      M11: every number Windows 7's glass is made of, once, and the stylesheet
                  derived from them. The METRICS and the area function live in `src/abi.mjs`
                  (M12, D37) because the kernel's governor accounts them too; this file
                  imports and re-exports them under the names its CSS uses
    terminal.mjs  the terminal widget. IT DOES NOT ECHO — constraint 161
    winhost.mjs   the page's half of EVERY window: one frame per kernel window, and the one
                  route from a browser event into a window's event queue
    surface.mjs   M8: the ONE renderer of a display list. A canvas per surfaced window, and
                  the only place a drawing op becomes a drawing call. `clientAt` is the declared
                  inverse of `pointAt`, which is what lets a driver drag from inside a picture
    taskbar.mjs   M14: the Superbar, the start menu, a jump list, the tray and the window menu.
                  Page-side chrome (D39) whose CONTENTS are a process's — it renders rows it was
                  published and decides nothing about what they are.
                  M22's band is here too: a real scroller with two chevrons, `switchWindow`/
                  `selectSlot` as the two public methods a chord reaches, and `pinnedRows`/`trayRows`
                  DERIVED from the published rows — `trayRows` reads `host.frames`, so an icon exists
                  because a live window publishes it and the classic outliving-tray defect has no way
                  to be produced here
                  THERE IS NO `desktop.mjs` HERE ANY MORE. M14's page-side `IconView` was deleted
                  in M25: the desktop's icons are a `files --desktop` process drawing
                  `${sessionDir}/Desktop` on a kernel-owned surface (D43), so a window is TEXT or
                  PIXELS and there is no third page-side renderer. The file is kept as EVIDENCE at
                  `git show 21ccf39:bench/m25-grid/iconview.mjs`, with a header saying so, because
                  `git show 21ccf39:bench/m25-grid/probe.mjs` is D43's own survey and a survey whose subject is
                  deleted cannot be re-run — `bench/m21-bin/sidecar.mjs` is the precedent
    icons.mjs     M14: one vector drawing per `WICON_*`, with `selfTest` asserting the ABI's
                  table is covered
    chords.mjs    M22: A14's substitute-chord table, read by the menus that LABEL a chord and by the
                  dispatcher that LISTENS for it. `BLOCKED` is the measured-disqualified set as DATA,
                  asserted at module load to be disjoint from the bound set AND from its labels
                  (312, 313, D41). `takeChord` matches and calls `preventDefault` in one call
www/
  index.html      THE LANDING PAGE: the boot preflight, which still refuses to proceed and says
                  which capability is missing, AND THEN THE DESKTOP. It carries NO proofs and
                  reads no query string, so the bare URL is the product (constraint 283) and
                  there is no mode to select. `scripts/check.py --only landing` is its gate
  m0.html         the syscall-channel bench page
  m4a.html        the window and the terminal. The one page a check types REAL keys into
  m6.html         the realm, the volume, the loader and the fault. M6's five proofs
  m7.html         M7's six proofs, and then a LIVE DESKTOP: a shell you can type into, and
                  `winopen` for as many more windows as you want. `?live=1` skips the proofs
  m8.html         M8's four proofs — a pattern read back out of the canvas, a REAL mouse drag,
                  the surface budget, the content mode — and then a desktop where `paint` is a
                  window you draw in with the mouse
  m9.html         M9's four proofs — the owner chain, a refused raise, input suppression, the
                  close request — and then a desktop where `editor` will not close without
                  asking
  m10.html        M10's four proofs — an image through the clipboard with its source KILLED, a
                  REAL mouse dragging a file row between two processes, a typed refusal, and the
                  budget — then a desktop with `files`, `imgview` and `clip`
  m11.html        M11's six proofs — the ring against its own formula, the unsevered blur chain,
                  the glass blurring across a HARD BLACK/WHITE SEAM, the caption legible on both
                  sides of it, the inert caption buttons, the active/inactive pair — then a LIVE
                  AERO DESKTOP. The pixels are read by `scripts/check.py` out of a screenshot,
                  because a `backdrop-filter` is unreachable from script
  m12.html        M12's four proofs — the accounting against the RENDERED strips, the degrade
                  from the bottom of the stack, both edges of the hysteresis, and a flattened
                  caption reading as a STEP where a glass one is a ramp — then a live desktop
                  with the governor armed at four windows, so `winopen -n 4` degrades it
  m13.html        M13's seven proofs: the geometry driven with REAL input — drag, resize, the
                  arrow keys, the clamp at both extremes, and a relayout when the viewport
                  changes under a window that was already placed
  m14.html        THE WINDOWS 7 DESKTOP, and it is what you get at the bare URL. Aero Snap, the
                  Superbar with grouped buttons and hover previews, jump lists, the start menu,
                  the tray, and a desktop of icons that snap to a grid. `?proofs=1` is the
                  HARNESS — nine proofs that stage their own windows and block for a driver, so
                  it is the harness's to open and not a reader's (constraint 283)
  m16.html        M16's seven clauses at four frame sizes and BOTH ratios — dpr 2 and dpr 1 —
                  because the defect it removes is ratio-shaped and INVISIBLE at dpr 1, where a
                  CSS-px box handed to `win_surface` is numerically right. The first page in this
                  project to drive a real RESIZE GRIP
  m17.html        M17's eleven clauses: a driven WHEEL over a 40-entry directory, the clip that
                  stops a scrolled row painting over the header (read as a PIXEL), both clamp
                  edges, and the coalescing — a 300-notch stream into a program held in its
                  declared `--no-drain` mode, scored on `queued:`/`coalesced:`/`dropped:`. The
                  bare URL is a live desktop you can scroll; `?proofs=1` is the harness
  m18.html        M18's 27 clauses over three driven proofs: a DOUBLE-CLICK that re-lists a window
                  and one that spawns the program the association names, a driven Down arrow moving
                  a cursor and Enter opening THE ROW THE ARROW REACHED, and Back over two
                  mechanisms — Alt+Left as a keysym with a modifier, Backspace as a byte. It takes
                  NO control flag deliberately: all three of its worlds live in files it does not
                  own, so they are `repo_fixture` patches and a clause asserts the page reads only
                  `proofs`. `diagnose` names the ONE fact behind several red clauses, with the
                  address
  m19.html        M19's 49 clauses over FIVE driven proofs: a header click that sorts and a second
                  that reverses, a folder with a Date cell and no Size cell, a buttonless move that
                  lights a row and a leave that clears it, an anchor-based range select, and a
                  rubber band that selects by intersection while a press on a ROW starts a drag.
                  It asks for EXACTLY 56 gestures, 41 of them the hover stream. `M19.listState` and
                  `M19.aimAt` are its own decoder and its own aim, published so a driver in another
                  engine grows neither
  m19a.html       M19a's 34 clauses over five proofs, and the only page in this project that boots
                  THREE kernels against ONE volume in one load: fresh, populated, and one whose
                  three superblock slots it corrupted in place. It WIPES the OPFS from the page
                  first — a kernel that could wipe the volume is a kernel with a reseed path in it —
                  and `wiped` is what says boot 1 really met an empty volume. `no_seed=1` is its one
                  query control. ASKS FOR NO GESTURE, because a seeded tree and an unseeded one are
                  not the same picture: `ls` answers ENOENT
  m20.html        M20's five proofs — `menu`, `past`, `item`, `verbs`, `refusals` — 61 expectations
                  over **30 DRIVEN GESTURES ASSERTED TO AN EXACT COUNT**, the most this suite drives
                  for one check. `past` reads the popup's geometry against `.window-body`'s and is
                  the page half of constraint 308; `verbs` asserts the FILESYSTEM and never the
                  drawing; `refusals` asserts four errnos separately AND a fifth refusal that must
                  carry no errno key at all. Four query controls: `no_menu_guard`, `silent_dismiss`,
                  `menu_in_surface`, `paste_clobbers`. The bare URL is a live desktop
  m21.html        M21's four proofs — `bin`, `refuse`, `drag`, `refresh` — 72 expectations over 26
                  DRIVEN GESTURES ASSERTED TO AN EXACT COUNT. It asks for NO `kind: "drag"`, because
                  `mouse_drag` passes no `modifiers` and a Ctrl-drag must be press/move/move/release.
                  `bin` asserts the origin record is a SYMLINK and the Bin's listing is the PAYLOADS
                  (309, 310); `refuse` asserts EEXIST by name AND that the occupant's bytes survived,
                  which are two facts; `drag` asserts the program's ASK and the kernel's ANSWER
                  separately; `refresh` reads the surviving selection by NAME and never by index.
                  Four query controls, all forwarded to every `files` spawn on argv:
                  `restore_overwrites`, `move_forced_copy`, `stale_listing`, `paste_clobbers`. It
                  CLEARS the Bin first, because the Bin accumulates by design and `freeFrom` would
                  otherwise number the payload `bin-me (2).txt`. The bare URL is a live desktop
  m22.html        M22's five proofs — `pins`, `save`, `switch`, `band`, `tray` — 73 expectations over
                  **TWO LOADS of one document**, which is R24's own shape and not a convenience: a
                  pin that survives a reload cannot be asserted in the load that made it. Load 1
                  makes the pin and `location.replace`s to `&phase=2`; only load 2 reaches `done`.
                  Every gesture id is prefixed `p1-`/`p2-`, because `drive_gestures` skips a `want`
                  whose id equals the last one performed and the serial restarts in a new document.
                  `M22.aimAt` publishes viewport points for a driver in another engine and
                  `M22.chords` publishes the table as DATA, so a bench script never spells "Alt+`".
                  Three query controls: `band_clips`, `save_to_window_fd`, `tray_outlives`. Its
                  `switch` proof asserts the SPLIT between chords the shell took and keys that
                  reached a window, because `host.keyCounts()` cannot see a taken chord (315), and
                  PROOF 5's note BRANCHES on `win-destroy` — with it, the kernel tore the window
                  down and a surviving row is the SHELL's (316). The bare URL is a live desktop
  m23.html        M23's three proofs — `blit` (9 clauses), `refuse` (9, SIX attempts and FIVE
                  distinct errnos), `shell` (15) — 45 expectations. `M23.blitReadback(title)` IS
                  THE FUNCTION A SECOND ENGINE MUST ASSERT WITH: a driver with its own copy of
                  "where the payload is and what colour it should be" asserts the wrong pixel the
                  first time `thumbFit` changes. `M23.aimAt(what, key)` finds the search field and
                  the view button by SCANNING `crumbHit`, never by restating `wCss - VIEWBTN_W`, and
                  returns `{error}` rather than throwing, because a throw arrives at a driver as
                  `null`. `m23blit` runs TWICE — `--once` to learn the picture, then again to be
                  sampled — because an account arrives on a process's DEATH and `reapPid` takes its
                  window with it. Five query controls: `no_payloads`, `no_refusals`,
                  `whole_payload`, `no_thumbs`, `blit_unvalidated`; `no_payloads` is armed on BOTH
                  paths because the Firefox gate drives the bare URL. The bare URL is a live desktop
  pagekernel.mjs  the page's half of a kernel, as a module: boot (with one retry), shut down,
                  spawn a program by URL, collect its result, and the GESTURE PROTOCOL — the ask,
                  the receipt, and the banner a page paints when nothing is driving it. m7, m8,
                  m11, m13 and m14 import it; the older pages still carry their own copies
  shell.mjs       the ONE DEFINITION of staging the desktop shell, a layer above `pagekernel.mjs`:
                  `PROGRAMS` and `DESKTOP_HELP` as frozen DATA a milestone adds to, `stageDesktop`
                  as the order a desktop is assembled in, and `requireIsolation` as the abort gate
                  nineteen proof pages still paste. index, m14, m17, m18 and m19 import it; it re-exports
                  `gestureAsker`/`spawnProgram`/`until`/`sleep` rather than redefining them,
                  because a second banner is a second handshake for `scripts/check.py` to agree
                  with by hand
```

**`src/abi.mjs` sits outside the three-directory layout deliberately.** A syscall number, errno or
SAB offset must have exactly one definition imported on both sides, and the kernel and a process
are precisely the two sides — so the file can belong to neither. It holds integers and pure codecs,
performs no I/O and closes over no capability, which is why a process may import it. Do not move it
under `kernel/` (a process must not import kernel code) and do not give it behaviour.

**`src/fs/` is pure for a reason that is a standing constraint, not a style.** The journal replay
path is a parser over possibly-torn bytes, which is a fuzz target — and it is only a fuzz target
while it runs in plain Node in milliseconds. `scripts/fsfuzz.py` runs 10,000 torn journals in about
three seconds because nothing in `src/fs/` touches OPFS, a SAB or a Worker. **A codec that reaches
for storage inside its parse path breaks that gate**, which is the intended alarm: the alternative
is M2a decaying into a second implementation maintained beside the real one. All I/O lives at the
edges, in `src/kernel/`.

The predecessor is a sibling checkout at `../webxp`, and also
<https://github.com/nchafy/webxp>. Several milestones port code from it. **If `../webxp` is not
present**, clone it beside this repo — the paths in `MILESTONES.md` assume it. Nothing in this
repo *depends* on it at runtime.

`docs/research/` is **append-only**: it records what was found when. If a finding turns out wrong,
correct `docs/CONSTRAINTS.md` and note the correction there; do not quietly edit the research to
match. `docs/DECISIONS.md` §Corrections already carries two such cases.

## Single sources of truth

One fact, one definition. A second copy is how the two drift, so a new call site MUST import the
row below rather than restate it.

| Fact | Its one definition |
| --- | --- |
| Syscall numbers, errnos, SAB offsets, flag bits | `src/abi.mjs` — imported by the kernel and by a process, which are the only two sides |
| The `filestat` record | `FST_*` + `encodeFilestat`/`decodeFilestat` in `src/abi.mjs` |
| The `statfs` record | `SFS_*` + `encodeStatfs`/`decodeStatfs` in `src/abi.mjs` |
| The `dirent` record and its 4-byte padding | `DE_*` + `direntSize` in `src/abi.mjs` |
| The `termios`, `winsize` and `pollfd` records | `TRM_*`, `WS_*`, `PFD_*` + their codecs in `src/abi.mjs` |
| The longest component a name may be | `NAME_MAX` in `src/abi.mjs`. Every `statfs` implementation publishes it; none restates 255 |
| The largest inline payload | `MAX_INLINE` in `src/abi.mjs`. Program read buffers are sized from it, never from 65536 |
| The trace render limit | `TRACE_RENDER_LIMIT` in `src/kernel/devfs.mjs`. `/dev/trace` and the page's `trace-read` are one renderer, so they are one limit |
| A window's event queue and its record | `WIN_EVENT_CAP` and `WEV_*` + `encodeWinEvent`/`decodeWinEvent`/`keyBytesOf`/`packKeyBytes` in `src/abi.mjs`. The kernel writes the record and the libos reads it, which is the two sides |
| A text run in a display list | `DL_TEXT` + `DL_TEXT_DATA`, `DLT_*` and `encodeTextRun`/`textOfOps`/`textOpCount` in `src/abi.mjs`. A header plus continuation records, because a record is 32 bytes and a string is not; the two functions are declared inverses and the selfTest asserts the round trip. The kernel validates a run with the SAME codec the renderer draws it with (constraint 293) |
| `src/bin/files.mjs`'s row geometry | `FILES_METRICS` in that file, exported. `rowMid` is what a driver outside the process reads — `www/m10.html` and `bench/m10-data/shell.py` both restated it until M15 moved the rows and the drift arrived exactly as CLAUDE.md predicted (the wrong file dragged). **M19 added `FOOT_H`**, a new term in `viewBox`/`scrollMax`/`rowsThatFit`/`clientHeightFor` — a driver that ASKS here follows it and one that restated a formula does not |
| WHERE THE RECYCLE BIN IS, and what an origin record is called | `BIN_NAME = "$Recycle.Bin"`, `ORIGIN_SUFFIX = ".origin"`, `binDirIn(home)` and `originRecordOf(payloadPath)` on `FILES_METRICS` in `src/bin/files.mjs`. `binDirIn` and `originRecordOf` are declared partners: the Bin is `binDirIn(std.HOME_DIR)` and a payload's record is `originRecordOf(payload)`, so a driver outside the process ASKS rather than spelling `$Recycle.Bin` — which `bench/m21-bin/firefox-bin.py` does, through the page. **THE ROW IS HONEST ONLY WHILE ONE PROGRAM NEEDS IT.** `src/bin/desktop.mjs` now needs it too, and it names a LOCATION rather than a path for that reason; the precedent for the move is `std.sessionDir`/`HOME_DIR`, and `src/bin/files.mjs`'s own `BIN_DIR` comment already says the one definition "would have to be in `src/libos/std.mjs`". Until it moves, the Bin icon opens nothing — `MILESTONES.md` §M21 carries the measurement |
| What a deleted file's ORIGIN RECORD IS | a **SYMLINK** whose target is the origin path, beside the payload in the Bin. NOT a file of bytes and NOT a shared index: `vfs.symlink` stores its target verbatim in ONE journal record and a journal record carries a CRC-32, while an OPFS blob carries NONE (`grep -c "crc\|checksum" src/kernel/store.mjs` → 0) — so a symlink target is integrity-checked and inside `scripts/fsfuzz.py`'s gate and a sidecar is neither. The delete's time is the record's own `t`. `bench/m21-bin/sidecar.mjs` is the file format this REPLACED, kept as evidence — imported by `bench/m21-bin/probe.mjs` to score the design it lost to, and by nothing under `src/` (constraint 309) |
| The DETAILS view's columns, in both directions | `COLUMNS` (frozen data) + `columnBoxes(wCss)` and `columnAt(xCss, wCss)` on `FILES_METRICS`, in `src/bin/files.mjs`. `columnAt` is the declared inverse of `columnBoxes`, which is what makes a header press sort the column a reader is pointing at — the same pairing `#cellAt`/`#boxFor` make on the desktop. The hit test and the drawing read ONE geometry, so they cannot disagree about which column a pixel is in. `dateText`/`sizeText` are the two cell formatters and `UNKNOWN_CELL` the mark for a statted row with a zero stamp |
| A display-list op, and how many fit in a call | `DLOP_BYTES`, `DL_*` + `encodeDrawOp`/`decodeDrawOps` and `DL_MAX_OPS` in `src/abi.mjs`. `DL_MAX_OPS` is DERIVED from `MAX_INLINE`, never written |
| THE IMAGE OP, and where its fd is spelled | `DL_BLIT` + `encodeBlit(fd, x, y)`/`blitFdOf(op)` in `src/abi.mjs`, declared inverses, with `EBADMSG` for bytes that contradict their own header. **PIXELS MUST NOT TRAVEL INLINE** — six i32 arguments is six pixels, worse than one `DL_FILL_RECT` each — so the op names a **data-object fd**, whose payload is already kernel-owned and refcounted (240, 241). `a2` is spelled in exactly two places, `src/kernel/calls.mjs`'s validator and `src/wm/surface.mjs`; no third site may spell it. **THERE IS NO DESTINATION EXTENT**: the extent is the payload's `BMP_W`/`BMP_H`, so the size is chosen at DECODE time and a dpr-2 thumbnail is a `cell × dpr` payload (319). The kernel validates with `decodeBitmap` and never with a decoder — five refusals, five errnos, each assertable separately (317, D42). `Surface.blits`/`blitsUnbacked` are the two counters that tell "the payload channel dropped it" from "the program drew nothing", which are the same picture |
| A THUMBNAIL's size, its ceilings and its budget | `thumbFit`, `THUMB_MAX_SIDE`, `THUMB_CAP`, `THUMB_SOURCE_MAX` and `THUMB_FORMATS` on `FILES_METRICS` in `src/bin/files.mjs`. Every number is DERIVED — `THUMB_MAX_SIDE` from `DOBJ_MAX_BYTES` less `BITMAP_HEADER`, `THUMB_CAP` from `DOBJ_CAP` less a four-object reserve for the clipboard and a drag — so none is written down. A clause reading a blit's pixels back MUST call `thumbFit` rather than restate it: a restated extent is right at dpr 1 and wrong by the ratio everywhere else, with every expectation green (319) |
| What `0xRRGGBBAA` means | `unpackColor` in `src/abi.mjs`, with `cssColor` for a canvas and `pixelColor` for a pixel read back. The two APIs disagree about alpha and a second copy gets one of them wrong (constraint 224) |
| The surface budget | `SURFACE_BUDGET_PX` and `SURFACE_MAX_PX` in `src/abi.mjs`; the accounting is `WinMgr.surface`/`releaseSurface` in `src/kernel/wins.mjs` and nowhere else |
| The z-order, and who may be raised over whom | `WinMgr.stack` and `blockingFor` in `src/kernel/wins.mjs`. The page renders the order it is sent and decides nothing (constraint 226) |
| What a modality means | `WMODAL_*` (scope) and `WMODE_*` (behaviour) in `src/abi.mjs`. Two axes, and a design with one cannot tell a tooltip from a save dialog |
| Which bindings a process realm loses | `TARGETS` in `src/libos/lockdown.mjs`. A check enumerates it; `bench/m6-realm/program.mjs` MUST import it rather than list the names again |
| The takers of the per-inode lock | the `withInode` docstring in `src/kernel/store.mjs`. `scripts/fsfuzz.py`'s `INODE_TAKERS` mirrors that list and lints against it |
| WHERE A SYMLINK THAT LEAVES ITS FILESYSTEM IS CONTINUED | `CrossMount` in `src/fs/vfs.mjs` is the SIGNAL, `walkCrossings` in `src/fs/mounts.mjs` is the LOOP, and `atPath` in `src/kernel/calls.mjs` is the only driver (constraint 329). **A SYMLINK TARGET IS A PATH IN THE WHOLE NAMESPACE**, so a filesystem must not resolve an absolute one against its own root — `this.rootIno` is the namespace's root only for the mount at `/`, and for `/tmp` it names a different file that may well exist. The walk is in `src/fs/` and not the kernel because it is a total function over a path and a table, which keeps it inside `scripts/fsfuzz.py`'s gate; it calls no filesystem object itself, so `src/fs/` acquires no capability — `step` is the caller's, which is where the credential, the cwd and the read-only test stay. **THE READ-ONLY TEST IS INSIDE THE LOOP**: the mount that may refuse a write is the one the link POINTS AT. **`rename` and `link` do NOT continue a crossing and answer -EXDEV** — they hold two paths where a walk restarts with one — and `realpath` under `/tmp` is -ENOSYS before any filesystem is asked. The bound is `MAX_LINKS` crossings, the same constant bounding links followed inside one filesystem |
| Where a provider request URL is built | `urlFor` in `src/kernel/providers.mjs`, and nowhere else |
| The provider table | `PROVIDERS` in `src/kernel/providers.mjs`, as data |
| What each check asserts, and its negative control | the check's own registration in `scripts/check.py`. Inversion is a per-check `Control.INVERT`, never a tuple maintained beside the checks |
| The expectation floors | `scripts/check_floors.json`. Lowering one is a reviewable diff |
| Every number Aero's glass is made of | `src/wm/aero.mjs` — the three balances, the colorization colour, the blur deviation, the caption and inset metrics, and the stylesheet DERIVED from them. Generated rather than written as a `.css` file because `CAP_H` and `INSET` are the terms of `ringArea`, and there is no build step |
| A frame's FILTERED area, and the chrome it is made of | `WIN_CAP_H`, `WIN_INSET` and `blurRingArea`/`blurBoxArea` in `src/abi.mjs`. They MOVED there in M12 (**D37**) for the reason everything in that file is there: constraint 49 makes the kernel account the border box, so the ring's geometry stopped being the skin's private business. `src/wm/aero.mjs` imports them and re-exports `CAP_H`/`INSET`/`ringArea` under the names its stylesheet uses. A second copy is how a governor comes to account a frame nobody renders, which is constraint 49's ~17× under-read |
| The blur budget, and who is flat | `BLUR_OFF_AT`/`BLUR_ON_AT` in `src/abi.mjs` (two edges, because a threshold on a continuous input needs hysteresis); the accounting and the degrade order are `WinMgr.governBlur` in `src/kernel/wins.mjs` and nowhere else. The page renders the flat set it is sent and decides nothing (constraint 226's rule again) |
| How a glass seam is sampled, and what separates a ramp from a step | `band_profile`, `transition` and `local_range` in `scripts/png.py`. `scripts/check.py` asserts with them and `bench/m11-glass/probe.py` chose the threshold with them, so the gate and the measurement behind it are ONE arithmetic |
| A data format, its offer bit and its name | `DOBJ_*` + `fmtBit`/`fmtsOf`/`fmtName` and `DOBJ_FORMATS`/`DOBJ_FMT_ALL` in `src/abi.mjs`. The offer is a BITMASK in one register, so the packing has one definition and three readers: the kernel builds it, an event record carries it, a target tests it |
| The `DOBJ_BITMAP` payload's header | `BMP_*` + `encodeBitmap`/`decodeBitmap` in `src/abi.mjs`. `8 + w*h*4` written a second time is the drift this exists to stop |
| A PATH'S EXTENSION | `extOf` in `src/libos/std.mjs`. It existed FOUR times — inside `formatForPath`, inside `iconForPath`, and as `desktop.mjs`'s own `extOf` — each spelling the same split, so the rule that `.profile` is a name and not a file of type `profile` was decided four times. Every table keyed by extension asks this one function |
| Which format a file's bytes are | `FORMAT_BY_EXT` + `formatForPath` in `src/libos/std.mjs`. A USERLAND convention — the kernel knows no names — and three programs need it, so a second copy is how `clip` and `files` come to disagree about a `.rgba` |
| Which program opens a FILE, and with what argv | `OPENS_FILES` + `openerForPath` in `src/libos/std.mjs`, beside `FORMAT_BY_EXT` and `ICON_BY_EXT` and userland's for their reason. It MOVED there from `src/bin/desktop.mjs` when M18 gave `files` an activation verb — the second reader is what justified the move, and a copy in `files` is how a `.rgba` comes to open in one program from the desktop and another from the file list. **The argv is part of the association**, not a caller's business: `imgview` wants `-f PATH` and `editor` a bare path. `null` and never a default, because launching an arbitrary program on unknown bytes is how a reader is shown a binary as text |
| WHAT MARKS A FILE AS A SHORTCUT, and how much of one may be read | `DESKTOP_ENTRY_EXT = ".desktop"` and `DESKTOP_ENTRY_MAX = 4096` in `src/libos/std.mjs`, with `parseDesktopEntry` the one parser. **THE SUFFIX IS THE WHOLE TEST** — a desktop entry has no magic number and a `dirent` carries no type — and there are three readers (`src/bin/desktop.mjs` tests it twice, `src/bin/files.mjs` once), so a third spelling is how one of them comes to miss a `.DESKTOP`. **IT IS `Key=Value` UNDER `[Group]` AND NOT RFC822**, which is why it does not reuse `deb.parseControl`: a control stanza is `Key: value`, an entry is INI-shaped, they look alike in a listing and share no parser. `bench/m24-pkg/codec.mjs` asserts the refusal BOTH ways round. It returns `null` rather than throwing, for `openerForPath`'s reason — a menu reading a directory of entries must skip a bad one and keep going, and the spec says an entry of unknown `Type` "should be ignored" — with `why` on the result for a caller that wants to say which. The 4 KiB is a BOUND and not a format limit: a bigger file is refused `-EFBIG` into the same branch as an unparseable one, so the row keeps its filename |
| WHICH ICON AN ENTRY'S `Icon=` NAMES | `ICON_BY_NAME` + `iconForName` in `src/libos/std.mjs`, beside `ICON_BY_EXT` and `iconForPath` for their reason. Eight freedesktop icon names onto `WICON_*`. **AN UNKNOWN NAME ANSWERS `null` AND NOT A GUESS**, so the caller falls back to the icon it would have had from the path rather than this table owning a second default — and an `Icon=` naming a PATH gets that fallback too. The Icon Theme Specification's real lookup (a theme, an inheritance chain, a size) is deliberately absent |
| WHAT A NEW READER'S DESKTOP STARTS WITH | **TWO MECHANISMS SINCE M26, AND WHICH ONE A SHORTCUT USES IS DECIDED BY CONSTRAINT 328 AND MEASURED BY 329.** `SKEL_LINKS` in `src/bin/desktop.mjs` is the LOCATIONS, as symlinks it creates — `Computer` -> `/` and `Home` -> the session tree — and `SKEL_DESKTOP_DIR = "/usr/skel/Desktop"` in `src/libos/std.mjs` plus the `skel/Desktop/*` rows of `USR_ENTRIES` in `src/kernel/providerfs.mjs` is the LAUNCHERS, as `.desktop` files it copies — `programs.desktop` and `recycle-bin.desktop`. A symlink CANNOT be a manifest row: `src/kernel/synth.mjs`'s `lstat` throws EIO on a LINK node by design and `src/kernel/seed.mjs`'s `walkBase` refuses the WHOLE seed over one. And a launcher is not a stylistic leftover — `Programs` was made a symlink and drew a generic PAGE, because a symlink across a mount point did not resolve (329, **since fixed**; the row stays a launcher by choice), while a symlink to the Bin would DANGLE on a fresh volume. **`scripts/check.py`'s `_landing_shortcuts` reads BOTH SETS**, and a derivation that read only the manifest would have passed over a desktop missing two icons. Linux's `/etc/skel`, and the shortcuts are FILES rather than published rows — which is what makes them renameable, deletable and real. **THE COPY IS ONCE AND THE GATE IS THE `mkdir`**: `src/bin/desktop.mjs` copies only when its own `mkdir` created the folder, so a reader who deletes a shortcut does not get it back on the next boot, which is constraint 28's rule at a smaller scale. It sits at the top of the base rather than under `share/` because it is install-media TEMPLATE data and not shared data; `/usr/skel` beside `/usr/share` is D40's "the session is a copy of the read-only base" said once more |
| WHICH PNG AN ICON ID IS DRAWN FROM, and where the artwork lives | `ICON_ART` + `ICON_ART_DIR = "/usr/icons"` and `iconArtPath(id)` in `src/libos/std.mjs`, beside `ICON_BY_NAME`, `ICON_BY_EXT` and `FORMAT_BY_EXT` and userland's for their reason: the kernel carries an icon ID and knows no names (D39). Eleven rows, one per `WICON_*`. **`scripts/mkicons.py` IS THE ARTWORK AND THE PNGs ARE ITS OUTPUT**, because a committed binary has no diff — `--check` re-renders and compares bytes, so a hand-edited asset is a failing gate and not a silent divergence. The LEAVES are the Icon Naming Specification's own names where the spec has one, and `ICON_BY_NAME`'s keys are the audit rather than a second list: the four that are not keys there — `generic`, `paint`, `editor`, `files` — are exactly the ids the spec does not name. **`/usr/icons` AND NOT `/usr/share/icons`**, which keeps the spec's NAME and moves the PLACE for `skel/`'s own measured reason: a directory under `share/` SHIFTS that listing, and `www/m10.html` drags a file out of it BY NAME while `www/m23.html` reads a thumbnail's pixels out of it BY CELL INDEX. **WHEN the artwork is drawn is `FILES_METRICS.ICON_ART_MIN` and not this table** |
| WHETHER A ROW'S MARK IS ARTWORK OR TWO RECTANGLES | `ICON_ART_MIN = 48` in `src/bin/files.mjs`, exported on `FILES_METRICS`, and `iconOf(row)` is the one expression for WHICH icon a row has — `row.icon ?? std.iconForPath(...)`, which the context menu spelled and the renderer spelled nowhere, so every desktop icon was a notched page with the right id sitting unused on the row. **48 IS DERIVED FROM THE VIEW TABLE**: `view.icon` is 16 in Details, Small icons and List, and a `files` window in the DEFAULT mode creating NO data object is load-bearing — `www/m10.html` reads the kernel's global `DataMgr.bytes` as its proxy for "the drop's payload was released". It is a SEPARATE test from `view.thumbs`, because `DESKTOP_VIEW` declares `thumbs: false` and has a 48 px icon: the desktop is precisely the mode that wants artwork and not a picture of every file's own bytes. An artwork mark counts in `thumbs.drewIcons` and NOT as a third category, because `drewPictures + drewIcons === shownRows` is R26's fallback clause and is asserted elsewhere; `account.iconArt.drew` is the second reading |
| ONE RETRY ON -EINTR | `unInterrupted` in `src/libos/std.mjs`. It was written out identically in SEVEN programs over 14 call sites — `files`, `desktop`, `editor`, `imgview`, `paint`, `winopen`, `term` — and `std.sessionDir` was the eighth caller and the one that earned the move, as a DEFECT: a first-syscall -EINTR read as "there is no home directory" sent every shell to the read-only base, measured. `-EINTR` is a NORMAL RETURN and not a verdict — `src/libos/syscall.mjs:200`'s entry check "INTERRUPTS rather than observes", so a pending signal bit answers it WITHOUT issuing the call |
| WHETHER A GRID CELL DRAWS A TYPE-AND-SIZE LINE UNDER THE NAME | `sub` on a `VIEWS` row (and on `DESKTOP_VIEW`), in `src/bin/files.mjs`. It was `lines > 1`, and `lines` is ALSO how many label lines the cell is TALL — D43's amendment derives the desktop's 86 px pitch from it — so one knob controlled two behaviours and the desktop got `text · 1 KB` under every shortcut. `FORMAT_BY_EXT`'s `desktop: DOBJ_TEXT` row is NOT the cause and stays: that row is what gives a `.desktop` file a Type cell in Details and a format to be dragged under |
| WHETHER A DIRECTORY CHANGED UNDER A WINDOW | `dirSignature`/`markDirStamp`/`pollDir` in `src/bin/files.mjs`, and the stamp is taken in `commitRows` and nowhere else so it can never describe a listing the window is not showing. **`{mtimeMs, entries}` AND BOTH FIELDS, MEASURED**: `VFS.applyOp`'s `stamp(dir)` moves a directory's mtime on MKDIR, CREATE, SYMLINK, LINK, RMDIR, UNLINK and both sides of RENAME, and a directory's `size` IS its entry count — but `VFS.now()` is `Date.now()`, so a create and an unlink inside one millisecond need the count to separate them. `dirChanges` against `dirPolls` is the clause that tells a poll from an unconditional rebuild, and `dirDeferred` is a change SEEN and held back because a rename or a menu was open |
| A data object's lifetime, the clipboard slot and the drag session | `src/kernel/dataobj.mjs`, and nowhere else. `WinMgr.pointer` is the one record of whether a button is down, because `feed` is the one place a pointer event enters the kernel |
| Where a drop landed, in a window's own unit | `WinHost.#dropPointAt` in `src/wm/winhost.mjs`: surface pixels for a surfaced window, CELLS for a text one — the two units `WEV_POINTER` and `WEV_RESIZE` already use |
| A window's SHOW STATE and ROLE, and what a published row is | `WST_*`, `WROLE_*`, `WITEM_*`, `WICON_*` + `encodeWinItems`/`decodeWinItems`/`winItemSize` in `src/abi.mjs`. The kernel validates a row's index and the shell draws its label, which is the two sides |
| Aero Snap's three thresholds | `SNAP_ARM_PX`, `SNAP_RELEASE_PX` and `MAX_RELEASE_PX` in `src/wm/window.mjs`, read by `releaseDistance` and nowhere else. The arm and the release are a hysteresis PAIR (constraint 273) |
| What a docked state means as geometry | `Win.boxForState` in `src/wm/window.mjs`. The snap ghost and the layout both read it, so a preview cannot promise a rectangle the window will not take |
| The WORK AREA, and the strip the shell reserved | `WinHost.reserve`/`workArea` in `src/wm/winhost.mjs`. Reserving re-clamps every existing frame, because a maximized window laid out before the taskbar appeared is laid out against a desktop that is gone |
| The shell's own metrics | `TASKBAR_H`, `TASK_BTN_*`, `ORB`, `ICON_PX`, `ICON_CELL_*`, `THUMB_*` in `src/wm/aero.mjs`, with the stylesheet derived from them — `TASKBAR_H` is not a look, it is the strip `reserve` subtracts |
| AN ICON GRID, IN BOTH DIRECTIONS — a desktop's and a folder's, which are ONE grid | `FILES_METRICS` in `src/bin/files.mjs`: `lanesIn`/`gridOf` for the shape, `itemBox`/`itemAtPoint` as declared inverses for the auto layout, and M25's arranged half — `slotOfCell`/`cellOfSlot` (declared inverses), `cellBox`/`boxOfCell`, `cellKey`, `cellAtPoint`, `nearestFreeCell`, `arrangeCells`, `focusInBox`. **A CELL IS `{lane, run}`**, `lane` being the axis that fills first and `run` the scroll axis. **THIS ROW WAS TWO ROWS UNTIL M25, ONE PER RENDERER, WHICH IS THIS TABLE ADMITTING THE DEFECT IT EXISTS TO PREVENT** — `git show 21ccf39:bench/m25-grid/iconview.mjs` had `#grid`/`#slotCell`/`#boxFor`/`#cellAt`/`#freeCell` for the same two questions, and the copies had silently diverged on FOUR axes nobody could see from either file: fill order, pitch, what a point map owes, and overflow (constraint 320). **`cellAtPoint` AND `itemAtPoint` ARE NOT A DUPLICATE PAIR AND MUST NOT BE MERGED**: the first is a drop QUANTIZER that rounds, clamps and owes an answer for every pixel (19,947 of 19,947 answered), the second a HIT TEST that floors and refuses the gutter (4,061 of the same points refused, by design). **An arrangement is keyed by NAME and holds a CELL** — by index a `mkdir` moves an icon nobody touched, in pixels a resize strands it between cells (constraints 284, 322). **`IconView`'s copy IS DELETED** (M25): the page-side view is gone from `src/wm/`, and the frozen evidence copy at `git show 21ccf39:bench/m25-grid/iconview.mjs` is imported by two bench probes and by nothing under `src/`. The page-side half of READING that grid — labels, cells, aim, the selection off the drawn fill — is `www/deskgrid.mjs`, once |
| A preview panel's width, and how many thumbnails fit a row | `THUMB_W`, `THUMB_H` and `THUMBS_PER_ROW` in `src/wm/aero.mjs`, with the panel's `max-width` DERIVED from them. A menu's 320 px cap applied to a 208 px thumbnail is how the second one came to render outside the glass (constraint 285) |
| An icon's drawing | `src/wm/icons.mjs`, one function per `WICON_*`, with `selfTest` asserting the ABI's table is covered. Gradient ids are per-document, because two icons of one kind in one document would otherwise share them |
| Which icon a FILE gets, and which a PROGRAM's button gets | `iconForPath` in `src/libos/std.mjs` (userland's convention, beside `formatForPath`) and `ICON_BY_PROG` in `src/wm/taskbar.mjs` (the shell's, for a window that publishes no icon of its own) |
| Where a window opens when its program has no opinion | `WIN_ORIGIN_X`/`WIN_ORIGIN_Y` in `src/libos/std.mjs` — userland's convention, beside `iconForPath`, because the kernel knows nothing about icons. It is NOT the top-left corner: that is the desktop's icon column, and a window there makes the desktop stop working (constraint 289). The kernel spreads what comes after, by stepping an exact corner collision down-right (`WinMgr.#cascade`, constraint 291) |
| Which programs open a window of their own | `OPENS_OWN_WINDOW` in `src/bin/desktop.mjs`. An ALLOWLIST: everything else in `/usr/bin` writes to stdout, so a menu row runs it inside a terminal rather than spawning a process with nothing to show (constraint 290) |
| A whole file's bytes by path | `readFileBytes` in `src/libos/std.mjs`. `src/bin/clip.mjs` had its own copy until M14 needed the same three lines for `imgview -f` |
| WHERE A PROGRAM LANDS — the session's own tree | `SEED_DEST = "/home/nchafy"` in `src/kernel/seed.mjs` is where the copy LANDS; `HOME_DIR` in `src/libos/std.mjs` is what userland OPENS, with `BASE_DIR = "/usr/share"` as the fallback and `sessionDir(env)` the one function that chooses between them and says `why`. **TWO CONSTANTS AND THEY MUST BE EQUAL**, and that is not a second copy evadable: a process may not import kernel code, so the kernel publishes `dest` in the boot report (`fsState().seed.dest`) and `www/shell.mjs`'s `seedState` compares the two on every boot and publishes `drifted`. A drift means every program opens a directory the seed did not create, and the only symptom is an empty window. `DEFAULT_DIR`/`DESK_DIR` were the three restatements M19a removed; the desktop folder is `${sessionDir(env).dir}/Desktop`, resolved per publish and created by `src/bin/desktop.mjs` (constraint 306, D40). **IT WAS `/Users/Default` UNTIL M26** — two characters from `/usr`, side by side at the root, which is the one distinction D40 turns on — and `/home/<name>` is the Linux answer this runtime already half shipped with `src/skel/`. **THERE IS NOW A THIRD PATH IN THE SAME COMPARISON**: the kernel also ENSURES the home on every writable boot (`ensureHome`, published as `fs.home`), and `seedState` publishes `homeDrift` for it — the seed runs once per volume and the ensure runs every boot, so they are two acts and a rename can go half-done between any two of the three. **AN EXISTING VOLUME KEEPS ITS TREE AT `/Users/Default` AND IS NOT MIGRATED**; `MILESTONES.md` §M26 carries what that costs a returning reader |
| A window's CLIENT BOX and the ratio that relates it to CSS px | `WEV_CLIENT` + `clientBoxAt`/`dprFixed` and `DPR_FIXED_ONE` in `src/abi.mjs`. The box is DEVICE px — the unit `win_surface` takes and `SURFACE_MAX_PX` bounds — and the ratio RIDES THE RECORD because a process has no other route to it. A program's own layout constants are CSS px, and this is what converts them |
| A WHEEL's deltas and the point it was aimed at | `WEV_WHEEL` + `wheelAt`/`packWheelPoint` and `WWHEEL_PAGE`/`WWHEEL_COALESCED` in `src/abi.mjs`. Surface px for a surfaced window, CELLS for a text one (constraint 248) — never device px. `packWheelPoint` is `wheelAt`'s declared inverse, because x and y share one 32-bit word |
| The `mods` bit namespace, as ONE table | `selfTest` in `src/abi.mjs`, derived from `INTS` by the prefixes `WPTR_`/`WMOD_`/`WWHEEL_`. It was three separate clauses — pointer bits against each other, modifiers against each other, pointer against modifier — so a THIRD sub-table could collide with either, unseen. M17's wheel bits were the third one, and M18's `WMOD_META`/`WPTR_CLICK2`/`WPTR_CLICK3` are why it has to stay derived |
| A KEY THAT IS NOT BYTES | `WKEY_*` (dense 1..`WKEY_MAX`) + `keysymOf` in `src/abi.mjs`, and `KEYSYM_BY_KEY`/`keysymForKey` in `src/wm/winhost.mjs` — the ABI's table and the ONE browser-key mapping onto it, which is `event.key` and never `code`, because `code` is a physical position and would make an AZERTY keyboard send the wrong keysym. `a == 0` is the discriminator and `keysymOf` is the one place it is read, as `keyBytesOf` is the one place the bytes are unpacked: the two are disjoint and exhaustive, asserted BOTH ways in `selfTest` (constraint 299). **Enter, Tab and Backspace are BYTES** — `bytesForKey` in `src/wm/terminal.mjs` spells them 10, 9 and 127, and a keysym row for any of them would take the key away from every program reading them today |
| A CLICK COUNT | `WPTR_CLICK2`/`WPTR_CLICK3` in `src/abi.mjs`, set by `clickBits` in `src/wm/winhost.mjs` and nowhere else, on the DOWN record only — `event.detail` is meaningful on the UP of a double-click too, and a program reading both opens a row twice for one gesture. The count is the PLATFORM's and never a timer's, so it MUST be read off the event that carries it: `pointerdown.detail` is 0 in both engines and only `mousedown` has it (`bench/m18-keys/clickcount.py`, constraint 300) |
| The CLIP, and who resets it | `DL_CLIP` + `DLC_RESET` in `src/abi.mjs`, applied in `Surface.replay` in `src/wm/surface.mjs` — which MUST reset at the top of every batch, because a canvas clip only ever intersects. A clip left set by batch N makes batch N+1 draw nothing: a window blank on its next repaint with no error anywhere. `bench/m17-wheel/probe.mjs` is what proves the reset exists |
| A LEAVE, and the test that must not swallow it | `WPTR_LEAVE` in `src/abi.mjs`, sent as `mods` EXACTLY that bit by `src/wm/winhost.mjs` and merged by `Window.pushPointer` in `src/kernel/wins.mjs` on FULL `mods` equality. A masked test lets a following hover swallow the leave and a program keeps a lit row for a pointer that has gone (constraint 304). `a`/`b` are not a position on a leave — the event fires outside the surface |
| Whether a buttonless move coalesces, and the degrade it prevents | `Window.pushPointer` in `src/kernel/wins.mjs` and nowhere else; `setHoverCoalesce(on)` is the one lever that turns it off. A merge returns WITHOUT calling `push`, so `queued` counts records that ENTERED the ring and `coalesced` the offers that did not — the division M17's wheel already made. 500 appended moves into a held program drop 247; tail-replaced they drop 0 (`bench/m19-hover/`, constraint 223) |
| A CURSOR a process asks for | `WIN_SET_CURSOR` + `WCUR_*` (dense 0..`WCUR_MAX`) and `WCUR_CSS` in `src/abi.mjs`; the accounting is `WinMgr.setCursor` in `src/kernel/wins.mjs` and the rendering is `WinHost.#cursor` in `src/wm/winhost.mjs`, which MUST index `WCUR_CSS[v]` and never write a keyword of its own. A NUMBER and not a string, because `cursor` takes `url(...)` and a `url(...)` is a fetch (constraint 305). There is deliberately no `wait` |
| The GLYPH ADVANCES, and the set of sizes they are priced at | `src/kernel/advance.mjs` holds the measured table and builds the string `/dev/advance` serves; `TEXT_SIZES`, `ADVANCE_PATH`, `encodeAdvances`/`decodeAdvances`, `advanceWidth`, `advanceKey` and `ADV_CP_MIN`/`ADV_CP_MAX` are in `src/abi.mjs`. The sizes are SURFACE px — the unit `DL_TEXT`'s `a2` carries — and DERIVED from the CSS sizes programs draw at, half-UP as `Math.round` is. A size outside the set has NO ROW on purpose (constraints 302, 303). These sit beside `TEXT_SIZES` and not in `INTS`, so the device's own header is the stale-copy gate rather than `ABI_FINGERPRINT` |
| The two font stacks | `UI_FAMILY`/`MONO_FAMILY` in `src/abi.mjs`. The renderer and the advance table MUST agree about them or the table prices a font nothing draws — which is why `bench/m19-advance/probe.py` reads the pair out of `src/wm/surface.mjs` by regex and fails loudly if either stops being a quoted const. **`src/wm/surface.mjs:26-27` and `src/wm/taskbar.mjs:95` still carry copies**; that is the import this row is waiting for |
| How a desktop shell is STAGED, and what is on it | `www/shell.mjs` — `PROGRAMS` (url, argv, window count, placement, per program) and `DESKTOP_HELP` are the DATA a milestone adds a row or a line to; `stageDesktop` is the order. `www/index.html` and every milestone page's live mode import it. It was `www/m14.html`'s `bootHost()`/`live()` with a copy on each other page, which is exactly how "the landing page is always up to date with the latest features" became a promise kept by hand: a program that landed in one page's copy was absent from the rest and nothing said so. It also carries one ordering rule a copy cannot — `term` spawns `sh` by syscall, so a `spawnsChildren` program SHOULD be last in `programs`. **IT DOES NOT THROW, AND THIS ROW SAID IT DID FOR TWO MILESTONES**: `www/shell.mjs` pushes the order into `report.notes` and PROCEEDS, and the comment above it gives the reason — `bench/kernel-ready/probe.py` could not reproduce the fault the refusal existed for, four orders clean, and a guard that refuses a working order is its own defect. The only `throw` in `stageDesktop` is for a missing `report`. The claim had already propagated into a delegate's brief before it was caught |
| A MENU A PROCESS RAISES | `SYS_win_menu` in `src/abi.mjs`, `HANDLERS.win_menu` in `src/kernel/calls.mjs` and `WinMgr.menu` in `src/kernel/wins.mjs` — and the ROW is `win_items`' row, `encodeWinItems`/`decodeWinItems`, reused verbatim so a menu row and a jump-list row cannot come to disagree. `x`/`y` are SURFACE px and SIGNED, the unit the `WEV_POINTER` that asked for the menu already carried (constraint 223) — device px is `win_surface`'s unit and `win_surface`'s alone. `Window.menu` holds the open menu SEPARATELY from the published `items`, because they are two lists and row 2 of one is not row 2 of the other. **A zero-length region answers -ENOENT and is NOT a withdrawal**, which is the one place this call parts from `win_items`: a menu is transient and there is nothing to withdraw. A process MUST NOT draw its own popup — `.window-body` is `overflow: hidden` (constraint 308) |
| WHICH LIST AN ACTIVATION INDEXES, and what a dismissal is | `WITEM_CONTEXT` in `src/abi.mjs` (the seventh item flag; `WITEM_FLAGS_ALL` is `0x7f` and `selfTest` asserts it is the OR of the declared flags) + `itemAt(ev)`, and `WinMgr.activateItem` in `src/kernel/wins.mjs` is the one place the bit is read to pick the list. `itemAt` is the THIRD and last signed-field accessor, beside `pointerAt` and `wheelAt` — `WEV_ITEM`'s `a` is read with `getUint32`, so the kernel's `a = -1` arrives as `4294967295` to anything that does not go through it, and constraint 225 is the record of what the first one cost. **A dismissal is `index < 0`, not `=== -1`** (constraint 307), so a second reason to close a menu with nothing chosen is another negative value and not a second comparison at every call site |
| THE SUBSTITUTE-CHORD TABLE, and which chords are forbidden | `src/wm/chords.mjs` — `CHORDS` (11 frozen rows), `BLOCKED` (4, each with its measured `why`), `SWITCH_NEXT`/`SWITCH_PREV`/`slotChord(n)`, `labelFor`, `chordAt` and `takeChord`. **In `src/wm/` and NOT in `src/abi.mjs`**, because a chord is not a fact the kernel and a process must agree on: both readers are page-side and `KeyboardEvent.code` is a browser string. The MODIFIER side is imported from the ABI, so the bits this table compares are `WinHost.modifierBits`' own. **THE BINDING IS ON `code` AND NEVER ON `key`** — Firefox delivers Shift+Backquote as `key: "~"`, Chrome as a backquote, both as `code: "Backquote"` (constraint 313), which is the opposite of the keysym table's rule and for the opposite reason (a chord is a gesture; a keysym is a character). `takeChord` calls `preventDefault` ITSELF so the match and the cancel cannot come apart, and `chordAt` matches an EXACT modifier word — a superset match makes Alt+Shift+\` fire Alt+\` and the reverse chord unreachable. **A LABEL IS DERIVED THROUGH `labelFor` AND NEVER WRITTEN OUT**: a menu advertising an accelerator the system cannot receive is the live-looking-button defect, and `selfTest` refuses to load the module if a bound row collides with a blocked chord OR wears its label (constraint 312, D41). **THE ONE DISPATCHER IS A CAPTURE-PHASE LISTENER IN `src/wm/taskbar.mjs`, AND THE PHASE IS NOT A DETAIL** — `src/wm/terminal.mjs` listens deeper in the tree and bubble-phase, so a bubble dispatcher is behind every focused widget and `preventDefault` does not help: it stops the BROWSER, not the page. Measured bubble-phase: `prevented: true`, `switches: 0`, `where: 'terminal'`, `screenGrew: 1`. `stopPropagation` goes with the match, an unbound key is left untouched, and `modifierBits` is imported from `src/wm/winhost.mjs` because `takeChord` takes the mods from its caller (constraint 315) |
| THE VIEW MODES, the address strip, the search and the thumbnails | `FILES_METRICS` in `src/bin/files.mjs`, exported: `VIEWS` (7 rows, LARGEST FIRST — the slider's order), `VIEW_BY_ID`, `VIEW_DEFAULT`, `axisOf`, `cellHOf`, `lanesOf`, `itemBox`/`itemAtPoint` (declared inverses), `contentLength`, `crumbSegments`/`crumbHit` (declared inverses), `searchMatch` and the `SEARCH_*` bounds. **`scroll` IS AN OFFSET ALONG `axisOf(view)` AND NOT A `y`** — List flows in columns and scrolls sideways, which is the whole distinction between List and Small Icons. The old Details names are kept and CALL the general ones (`scrollMaxFor`→`scrollMax`, `pageStepFor`→`rowsThatFit`, `focusBoxFor`→`focusBox`, `bandItems`→`bandRows`), so a driver that already aims with them aims at the same pixels. **`HEADER_MID` AND `CRUMB_MID` ARE EXPORTED AND `VIEW_TOP / 2` IS NOT A POINT IN EITHER BAND**. The ARRANGED half of the same grid is the row above, not restated here. **THE CHROME IS NOT DECORATION**: `CRUMB_H` 22 + `HEAD_H` 28 at the top and `FOOT_H` 20 at the bottom cost a 1280x760 grid **76 of 760 px, which is one whole icon row (8 -> 7)**, so a desktop must suppress them — and `VIEW_TOP = CRUMB_H + HEAD_H` is a module `const` with **123 geometry call sites across 21 files** reading from it, so the suppression is a process-global default and never a new argument (constraint 323) |
| WHETHER A PUBLISHED ROW IS A TRAY ICON OR A PINNED BUTTON | `WITEM_TRAY` (the **eighth** item flag, `0x80`; `WITEM_FLAGS_ALL` is `0xff` and `selfTest` asserts both the OR and that the flag list is 8 rows) + `isTrayRow`/`isPinnedRow` in `src/abi.mjs`, which are the ONLY readers. **The bit is a PLACE and not a kind**: `WITEM_TRAY` alone is a status icon, `WITEM_TRAY \| WITEM_MENU` is a pinned button, and the two are **exclusive over all 256 flag words, asserted at module load by a loop and not a fixture**. A status icon that carries `WITEM_MENU` is drawn in the BAND — a different picture rather than an error. A pinned row's LABEL must be the program's name as `progName` reports it, because that is the Superbar's group key and the only thing that merges a pin with the window the program later opens. The kernel needed NO change: `WinMgr.activateItem` passes `where` through unvalidated |
| The shrink floor a taskbar button stops at, and the chevron's width | `TASK_BTN_MIN_W = 42` and `BAND_CHEV_W = 15` in `src/wm/aero.mjs`, with `.task-btn`'s `min-width` DERIVED from the first. The band is a real `overflow-x: auto` scroller (`.taskbar-band` inside `.taskbar-bandwrap`) and its scrollbar is suppressed in BOTH engines; it used to be `overflow: hidden` behind a comment claiming it scrolled, which is a button in the DOM with a non-zero rect that cannot be clicked. A wheel over it must carry **deltaX** — `deltaY` moves it 0 px in both engines (`bench/m22-band/probe.py`) |
| A RATE, AND THE INTERVAL IT IS PER | `makeRates` in `src/bin/taskmgr.mjs`, and nowhere else. The kernel keeps MONOTONIC COUNTERS (`Slot.calls`/`serviceMs`/`readBytes`/`writeBytes`, published per read in `/proc/<pid>/status`) and the VIEWER subtracts two readings and divides — `top`'s own arithmetic, and the only one available: the kernel cannot know a reader's cadence, `/proc` is never cached and constraint 72 keeps the trace ring clock-free (constraint 332). **THE DIVISOR IS THE MEASURED INTERVAL AND NEVER `REFRESH_MS`** — the loop refreshes when AT LEAST that has passed, so the nominal figure over-reports by exactly the slip, four-fold at a 4 s refresh and with every cell looking plausible. `account.refreshMs` is what the program was TOLD and `account.sampleMs` what it MEASURED, two fields because P12 wants a clause to read the first and the division to use the second. `KRNL%` and krnlms/sec are ONE number scaled (`/ 10`), so only one of them is ever computed. **THE FIRST SAMPLE AND A BACKWARDS COUNTER BOTH ANSWER `UNKNOWN_CELL`, AND A MEASURED ZERO ANSWERS `0`** (constraint 333) — "idle" and "not yet measured" are two claims and a reader who cannot tell them apart kills the wrong process. The totals are NOT in the table: they are in `/proc/<pid>/status`, because a tenth column is paid for out of `PROG` (constraint 334) |
| THE APPLY-THEN-JOURNAL-THEN-FREE TAIL | `journalMeta` in `src/kernel/seed.mjs`. **THREE CALLERS**: the seed, the kernel's mountpoint creation, and `mountOp` in `src/kernel/calls.mjs` — which hand-wrote the tail until the M30 crawl closed it. `mountOp` keeps its own `op === null` branch and now says why it must: `journalMeta`'s null branch would leave the call PENDING where this one answers 0 synchronously |
| WHAT THE PRODUCT PUBLISHES, AND WHERE | `scripts/publish.py` — `PAGE`/`PAGE_AS` (the ONE document, served at `/`), `TREES`, `PROVIDER_MANIFEST` and `HEADERS_AS`. The deployed site is ONLY the operating system: `docs/`, `mockups/`, `scripts/`, the 28 proof pages and every markdown file are absent, asserted as 404s by `bench/m30-endpoint/probe.py`. **`PROVIDER_MANIFEST` IS DERIVED** from `src/kernel/providerfs.mjs`'s `path:` rows and refuses an empty parse, because those rows are fetched at RUN TIME and are invisible to a static scan — omitting them ships a site that boots and is a mount short (343). `_headers` is GENERATED from `scripts/serve.py`'s `ISOLATION_HEADERS`, so the deployed origin and the local server cannot disagree about isolation (341) |
| WHAT THE DEPLOYED ORIGIN IS, AND WHICH DIRECTORY IT SERVES | `wrangler.toml` — an ASSETS-ONLY Worker, `[assets] directory = "./build/publish"` and no `main`, because the product is static files and there is no server-side code. The host reads it from the REPOSITORY so it is reviewable in a diff. **TWO KEYS ARE ABSENT ON PURPOSE AND THE REASONS LIVE IN THAT FILE'S COMMENTS** — `run_worker_first` would stop `_headers` applying and silently drop COOP/COEP, and `not_found_handling = "single-page-application"` would answer 200 with the OS for every repository path (345). The build command `python3 scripts/publish.py` and the deploy command `npx wrangler deploy` live in the host's build configuration; with the build command unset the deploy FAILS rather than publishing a half-product (344). The file is not published: `bench/m30-endpoint/probe.py`'s `noRepositoryToolingConfigIsPublished` asserts it and `.gitignore` 404 together |
| THE PROCESS REALM'S RULE IN THE DEPLOYED `_headers` | `PROCESS_REALM_RULE` in `scripts/publish.py`, and it is `serve_mod.PROCESS_REALM_PREFIX + "*"` — never the literal `/src/libos/*`. M6 is two halves and only the lockdown travels in the files: the policy is a RESPONSE HEADER, so a `_headers` without it is a deployed realm whose module loader is unbounded, which is what shipped (346). **A SECOND COPY HERE GOES STALE SILENTLY AND IS WORSE THAN MOST**: a rule matching nothing sends no header and raises nothing. The policy itself is `scripts/serve.py`'s `PROCESS_REALM_CSP`, imported. **THE RULE MUST BE ITS OWN AND `/*` MUST CARRY NO POLICY** — `connect-src 'none'` reaching `/src/kernel/kernel.mjs` stops the kernel fetching a provider — so "it is there" and "it is only there" are two clauses in `bench/m30-endpoint/probe.py` with one control each |
| WHETHER A PROVIDER'S `Range` MAY BE IGNORED, and what is still asserted when it is | `rangeOptional` on a row of `PROVIDERS` in `src/kernel/providers.mjs`, read by `probeProvider` and `readRange` and nowhere else. **ONE ROW HAS IT** — `local`, the page's own origin — and `bench/range-optional/probe.mjs --control remote-declares` is what keeps that true: the three clauses holding the remote refusal were assertions over a constant until that control existed. A 200 from a declaring row is `PROBE.SLICED` and never `PROBE.OK`, because `readRange` pays a different price there and a caller that cannot see which world it is in cannot report it (347, D46) |
| THE ONE REFERENCE THE PRODUCT MAY CARRY TO A FILE IT DOES NOT PUBLISH | `UNFETCHED` in `scripts/publish.py`. Two rows, both attack fixtures for capabilities `src/libos/lockdown.mjs` DELETES, so the URL is never fetched — and each row carries a `guard` needle in `lockdown.mjs` that must still be present, so the allowance refuses the whole assembly when the capability comes back. That guard is what makes it an exemption with an expiry rather than a stale `KNOWN_RED` |
| The numbered constraints, counted by `grep -c '^[0-9]\+\.' docs/CONSTRAINTS.md` and not written here | `docs/CONSTRAINTS.md`. Code cites by number and does not restate the argument |

**Known second copies, not yet removed.** Each is a row this table cannot honestly claim yet:
**THE UNKNOWN MARK IS THE NEWEST ONE AND IT IS THE CHEAPEST SHAPE ON THIS LIST** — two spellings of
one glyph, `UNKNOWN_CELL = "—"` in `src/bin/files.mjs` and now in `src/bin/taskmgr.mjs`, for the same
question in both: a cell whose figure was never measured. The one definition belongs in
`src/libos/std.mjs`, beside `extOf` and `FORMAT_BY_EXT`, which is where this project moves a userland
convention the moment a second reader appears — and `taskmgr` IS that second reader (constraint 333).
**WHAT BLOCKS THE MOVE IS MEASURED AND IS NOT A ONE-LINE EDIT**: no program imports `src/libos/`
statically (`grep -ln 'from "/src/libos' src/bin/*.mjs` answers nothing — std arrives as `env.std` at
RUN time), and both copies are needed at MODULE scope, `files`' being frozen into its exported
`FILES_METRICS`. So closing the row is a change to what `STD` publishes plus two readers. Until then
a renamed mark in one file leaves the other drawing a different glyph for the same fact, and
`TASKMGR_METRICS.UNKNOWN_CELL`/`FILES_METRICS.UNKNOWN_CELL` are what keep a DRIVER out of the
duplication even while the programs are in it.
**M30 ADDED ONE, AND IT IS A TWO-LINE EXPRESSION WITH A STATED REASON IT CANNOT MOVE YET.** The
CARET FORM of a control byte — `^` + (b + 64), so VINTR 3 is `^C` — now exists in
`src/kernel/pty.mjs`'s `ISIG` branch for a COOKED reader and as `caretOf` in `src/bin/sh.mjs` for
the shell's own RAW one. **BOTH ARE NEEDED AND NEITHER IS REDUNDANT**: with `ECHO` off the
discipline's branch draws nothing, so in raw mode the editor is the only producer of the cancel
marker, and leaving `ECHO` on instead would double every character the editor draws. The one
definition belongs in `src/abi.mjs`, the only module both sides may import — it cannot be
`pty.mjs`, because `PROGRAM_IMPORTS` in `src/kernel/exec.mjs` would answer -ENOEXEC. **THE COST OF
THE COPY WAS MEASURED IMMEDIATELY AND BY THE HARNESS**: `bench/m30-term/ctrlc.py`'s control patched
only the discipline's site and reported `moved: []` — a world with no caret that took only one
producer is half a world and proves nothing. It patches BOTH sites now, each with its own
STALE AS A RIG guard.
`modeString` exists in both `src/fs/vfs.mjs` and `src/bin/ls.mjs`; `joinPath` in both
`src/fs/vfs.mjs` and `src/bin/ls.mjs`; the `crossOriginIsolated` abort gate and `out`/`say` are
pasted into nine `www/*.html` pages; `class Serving` and `chrome_full_version` are duplicated
between `bench/fs-core/probe.py` and `bench/syscall-contention/probe.py`; and four files hand-roll
the CDP connect sequence that `scripts/cdp.py` already provides. **One row left this list in M14**:
`src/bin/clip.mjs`'s own open-slurp-close loop became `std.readFileBytes` when `imgview -f` needed
the same three lines. **TWO MORE LEFT IT IN M15, and the second one left by arriving**:
`src/bin/files.mjs`'s row geometry was restated in `www/m10.html` and `bench/m10-data/shell.py`
with a note saying a drift "arrives as the WRONG FILE being dragged" — then M15 moved the rows, so
both read `FILES_METRICS` now. The bench script's excuse was that it is outside the process and
cannot import the module; that was true of the PROCESS and false of the page it drives.
`docs/designs/REVIEW-CODE-2026-11.md` carries the addresses.
**The desktop-staging copy left it with the landing page**, and the isolation gate has a one
definition: `requireIsolation`/`isolationFailure` in `www/shell.mjs`. **TWELVE pages reach it through
that function** and five more were converted in the M30 crawl.

**THE IDENTIFIER COUNT IN THIS ROW WAS HAND-KEPT, READ 22 THEN 26 THEN 28, AND WAS WRONG EVERY TIME
— 29 IS THE ANSWER AND IT CANNOT GO TO ZERO.** Of those 29 hits, **12 pages carry only
`isolated: self.crossOriginIsolated === true` inside a CLASSIC `<script>` BLOCK THAT RUNS BEFORE THE
MODULE**, and a classic script cannot `import`. `www/shell.mjs`'s `newReport` docstring gives the
reason that block exists: a module that fails to parse publishes nothing, and a harness with no
object to read reports a TIMEOUT where there was a syntax error. So the identifier is obliged there.

**THE METRIC FOR THIS ROW IS THEREFORE THE ABORT GATE AND NOT THE IDENTIFIER**:
`grep -c "crossOriginIsolated !== true" www/*.html` names **17** files, down from 22. That one can
reach zero. Re-run it rather than trusting this number — three successive hand-kept figures here
were wrong, which is this list's own argument arriving inside the list for the second time.

**WHAT IS STILL BLOCKED, MEASURED.** Eight of the seventeen (`m7`-`m13`, `m16`) import only
`www/pagekernel.mjs`, so moving `requireIsolation` there with `www/shell.mjs` re-exporting it would
close them at ZERO graph cost — and arguably belongs there, since the gate is about whether a
`SharedArrayBuffer` and therefore a kernel is constructible, which is that module's subject. The
other nine (`m0`-`m6`) import no page-side module at all, and giving a kernel or filesystem proof
page a dependency on `www/shell.mjs` would pull in `src/wm/winhost.mjs`, `window.mjs`, `taskbar.mjs`,
`aero.mjs`, `src/bin/files.mjs` and `www/deskgrid.mjs` — and `src/wm/chords.mjs` THROWS at module
load if its selfTest fails, so a shell-unrelated page would acquire a new way to die.

**`out`/`say` ARE NOT ONE FUNCTION AND SO ARE NOT A CLOSABLE COPY.** Five newer pages carry a
scroll-to-bottom variant and the rest do not.
**ONE MORE LEFT IT IN M18, AND IT WAS FOUR COPIES RATHER THAN TWO**: the extension split lived
inside `formatForPath`, inside `iconForPath` and as `src/bin/desktop.mjs`'s own `extOf`, each
spelling the same `lastIndexOf(".")` rule. It is `std.extOf` now, and the file-association table
went with it — `OPENS_FILES` moved from `src/bin/desktop.mjs` to `src/libos/std.mjs` because
`files` became its second reader, which is the rule for when an abstraction is earned rather than
anticipated.
**M19's FONT ROW IS CLOSED, AND TWO OF THE THREE ADDRESSES IT CARRIED WERE WRONG — WHICH IS THE
ARGUMENT FOR THIS LIST AND AGAINST TRUSTING IT.** `UI_FAMILY` and `MONO_FAMILY` have their one
definition in `src/abi.mjs:2317-2318` and `src/wm/surface.mjs` now IMPORTS them. The row named
`src/wm/taskbar.mjs:95`, which never held a copy at all — line 95 is the `band-clips` comment. The
real copies were `taskbar.mjs:113` (`THUMB_UI_FONT`, byte-identical to `UI_FAMILY`) and
`taskbar.mjs:1121` (the mono stack inline in a `g.font` template), found by grepping for the stacks
rather than by following the row. Both are gone. The coupling was real and not tidiness: a hover
thumbnail is a PICTURE OF A WINDOW, so it must draw in the families the window's own renderer
resolves.

**TWO SPELLINGS REMAIN AND NEITHER IS THE SAME FACT.** `src/wm/aero.mjs`'s `UI_FONT` is a
DELIBERATELY DIFFERENT STACK — it names Selawik for a licensing reason its own docstring gives
(constraint 37) — and merging it would change the font the advance table is priced against, which is
the hazard rather than the fix. **The cost of that divergence is worth stating: the DOM chrome falls
back through Selawik and the canvas does not, so a reader without Segoe UI sees two typefaces on one
window.** And `aero.mjs`'s `.terminal` CSS rule spells the mono stack a third time; that one is a
one-line interpolation away from closed, and it is left only because editing a rendered stylesheet
rule is a visual change.

**THE ALARM MOVED WITH THE DEFINITION.** `bench/m19-advance/advance.html`'s `declaredFamilies` read
the pair out of `src/wm/surface.mjs` by regex; it reads `src/abi.mjs` now AND asserts the renderer
still NAMES the pair. Reading the ABI alone would be a tautology — the table is built from the ABI
too, so the clause would compare the ABI against itself and hold for a renderer drawing in any font
at all. **The old read did not fail silently when the import landed**: it answered "`UI_FAMILY` is
not a quoted const in `src/wm/surface.mjs` any more" and the run went UNDECIDED, which is what that
error string was written for.
**AND M26 CLOSED THE QUESTION THAT ROW LEFT OPEN, BY ANSWERING IT `NO` RATHER THAN BY MOVING
ANYTHING.** The Bin's location is still `src/bin/files.mjs`'s, and the move to `src/libos/std.mjs`
this table prescribes is **BLOCKED AND NOT MERELY UNDONE**: `FILES_METRICS` is frozen at module
scope, where `env.std` does not exist, so `files` would have to import `/src/libos/std.mjs`
STATICALLY — and `PROGRAM_IMPORTS` in `src/kernel/exec.mjs` is `["/src/abi.mjs"]`, matched by
`includes`, with `linkProgram` returning `{code: null, unlinkable}` for anything else. The program
would answer **-ENOEXEC and not start**. That allowlist is M6's, and the owner was asked and
answered **NO**: its value is not any single entry's safety — `std.mjs` takes `env` everywhere and
closes over nothing, so no capability would cross — but that it has ONE entry and every addition is
a reviewed decision, which a desktop shortcut's icon target is not worth spending. **So this is a
stated reason and no longer a "not yet": the TWO `BIN_DIR = "/usr/bin"` copies (`src/bin/files.mjs:448`, `src/bin/desktop.mjs:74` — this row said THREE until the M30 crawl counted them) and the Bin's
constants stay where they are until something needs that allowlist entry on its own merits.**

**M21 ADDED A ROW THAT IS A BROKEN FEATURE RATHER THAN A HAZARD, WHICH IS THE CHEAPEST FORM THIS
LIST HAS SEEN.** The Bin's location is now a fact two programs need, and the second program does
**not** hold a copy: `src/bin/desktop.mjs` publishes `["files", "--bin"]` and so names a LOCATION
rather than restating `$Recycle.Bin`. The cost of refusing the copy is that `files` has no `--bin` —
`grep -c '"--bin"' src/bin/files.mjs` → **2**: the flag EXISTS and the Bin opens.
**THIS ROW READ 0 AND SAID THE ICON "OPENS NOTHING", AND IT WAS STALE** — `--bin` landed in
`src/bin/files.mjs` during the same session that wrote the row, and the row was not updated. A
delegate reading it as fact would have built around a working flag it believed was absent, which is
the exact drift this table exists to prevent, arriving in the table itself. Re-run the grep rather
than trusting a count here (`docs/PRACTICES.md` P9). **Moving `BIN_NAME` and `binDirIn` to
`src/libos/std.mjs` closes the row AND the defect in one edit**, which is the precedent
`std.sessionDir`/`HOME_DIR` set and which `src/bin/files.mjs`'s own `BIN_DIR` comment already names.
**M25 ADDED THE LARGEST ROW THIS LIST HAS EVER CARRIED AND THEN CLOSED IT, which is the only entry
here that has ever left by the deletion it asked for.** The ICON GRID had two definitions — the
page-side view's `#grid`/`#slotCell`/`#boxFor`/`#cellAt`/`#freeCell` and `FILES_METRICS`'
`itemBox`/`itemAtPoint` — and this table carried **a single-source-of-truth row for EACH**, which is
the one form of entry that makes the table itself the defect. The one definition is `FILES_METRICS`,
which grew the arranged half the desktop's copy had and the folder's did not; the page-side view is
**deleted** from `src/wm/`, and the file is kept as frozen evidence at
`git show 21ccf39:bench/m25-grid/iconview.mjs` for the survey that measured it. **The divergence the two copies had already reached is the argument for the
row**: fill order, pitch, point-map contract and overflow, four differences none of which is visible
from either file alone (constraint 320), one of them a live defect — an icon past the last cell was
off screen and unclickable on the desktop and scrollable in a folder, and `check_m14`'s
`and every icon is reachable` is that bug as a check.
**AND THE SWITCHOVER COST ONE NEW PAGE-SIDE MODULE, WHICH IS NOT A SECOND COPY AND IS WORTH SAYING
WHY.** `www/deskgrid.mjs` reads a DRAWN grid — labels, which cell an item is in, the selection off
the fill colour, and the one aim every driver asks — from `Surface.runs`/`Surface.rects`, the
renderer's own record of what it put on the canvas. `www/m25.html` decodes the KERNEL'S posted
batches instead, and that is a different question rather than a duplicate: that page asserts what
the program SENT and these clauses assert what a reader can SEE, with the renderer the only thing
between them. The GRID ARITHMETIC in both is `FILES_METRICS`'.
**ONE HAZARD CAME WITH IT AND IT IS LIVE.** `FILES_METRICS` is frozen at module load, so its
`VIEW_TOP`/`HEAD_H`/`FOOT_H` are the FOLDER's numbers while a `--desktop` process has reassigned its
own to zero (`useDesktopChrome`, constraint 323). A page that imports `cellBox` and aims at a desktop
is 50 CSS px low on every cell — and because a grid label sits `icon + 2` = 50 px down its cell,
every LABEL still lands in the correctly-numbered box and a name lookup answers RIGHT BY ARITHMETIC
COINCIDENCE. What does not survive is any clause comparing a full cell rectangle: the selection fill
drawn at surface `{x:12, y:184}` was looked for at `{x:12, y:112}`, so a selected icon read as no
selection at all, in every world, with nothing refused anywhere. `www/deskgrid.mjs`'s `TOP_DELTA`
and `BANDS` are the one correction, derived from `FILES_METRICS.chromeFor(true)`; a second reader of
a desktop's geometry MUST go through that module rather than call `cellBox` itself.

## Architecture rules

These are the ones a plausible-looking change breaks. Each has a constraint number.

- **The kernel is a dedicated Worker. Never the main thread.** `Atomics.wait` throws in a window
  agent, and a main-thread kernel inherits every long main-thread task as syscall latency —
  measured, 52 of 20,000 calls past 10 ms. (1, 3)
- **A process holds only integers.** No fd, OPFS handle, pipe buffer, window handle or lock lives
  in a process worker. `terminate()` offers no chance to finish, so anything releasable is
  kernel-side. (15)
- **The shell is a userland client of the same ABI — with one stated exception.** Explorer and the
  window manager use the same syscalls as a third-party app, and if they need a privilege they
  cannot express as a capability they were granted, the boundary is fiction.
  **The taskbar is the exception, and the earlier blanket claim was false.** It needs cross-process
  window enumeration that no ordinary client may have, and a per-process window fd cannot name
  another process's window. SerenityOS gives its taskbar a *second* endpoint on a separate socket
  with an event mask and `(client_id, window_id)` identity pairs the ordinary endpoint cannot
  enumerate. So the honest form of the invariant is **a second, separately-gated management
  interface** — still a capability the kernel granted, so the boundary survives, but it is not the
  same interface. (`docs/research/09-hobbyist-os-actions.md` §4)
  **M14 resolved it the other way, and the resolution is `docs/DECISIONS.md` D39.** The Superbar,
  the start menu, a jump list and the desktop's icons are rendered PAGE-SIDE, so no endpoint is
  needed: the page already holds every window's frame — `win-create` built it, `win-stack` ordered
  it — and a shell reading facts the page was already told adds no capability to anything. A
  taskbar as a *process* would still need that second endpoint, and a process could not draw one
  anyway: the display list had no text op and no image op, and a `WEV_POINTER` arrives only while a
  button is down. **M15 ADDED A TEXT OP (constraint 293) AND M23 ADDED AN IMAGE OP (`DL_BLIT`,
  constraint 317), and the conclusion is unchanged**: a shell needs hover, a menu that outlives a
  button press, and a rubber band, and none of those is a drawing op. What the two ops bought is a
  process that can draw a LIST with PICTURES in it — `files` and `taskmgr` — which is what the
  missing ops had actually been costing. **What keeps the division honest is that the shell's CONTENTS are a process's**:
  `src/bin/desktop.mjs` reads the filesystem and publishes rows through `win_items`, and
  `scripts/check.py --negative no-items` is the run that tells that apart from a page drawing a
  hard-coded menu. (constraints 275, 223)
  **M19 DELIVERED HOVER AND M20 EXTENDED THE DIVISION TO A MENU ANY PROCESS CAN RAISE, and the
  reason narrowed to one.** Of the three things the paragraph above said a process could not draw a
  shell with, hover is now a buttonless `WPTR_MOVE` with `c = 0` — so that leg is gone and an
  auditor will not find it. What is left is structural and does not go away: `.window-body` is
  `overflow: hidden`, so a popup a process paints into its own surface is CUT at the client
  rectangle and loses exactly the rows a reader was reaching for. `win_menu` therefore hands the
  kernel ROWS and the page draws the popup, which is `win_items`' division at a different moment —
  the shell draws it, the process owns what it says, and `--negative menu-in-surface` is the world
  that demonstrates it, moving 46 of `check_m20`'s 61. (constraint 308)
  **M25 CASHED THE NARROWING IN FOR THE DESKTOP'S ICONS, AND FOR NOTHING ELSE.** A desktop icon is a
  directory entry, so it needs no window enumeration and never did — the icons were in D39's
  sentence because ONE MILESTONE built both halves, not because one argument covered both. The
  grid's arithmetic is now `FILES_METRICS`' (constraint 320, **D43**). **The TASKBAR exception above
  is UNCHANGED and MUST NOT be collapsed into this**: the Superbar still needs cross-process window
  enumeration no ordinary client may have. And the start menu, the jump lists and the tray stay in
  `src/bin/desktop.mjs` for a reason that is this rule's own survival — `--negative no-items` is
  what tells "the shell's contents are a process's" from a page drawing a hard-coded menu, and it
  moves **19 of `check_m14`'s 57**, measured. Move those rows and the division loses its evidence.
- **No `fork`.** `spawn` + `pipe` + `setpgid` only. (20)
- **Processes get fds, never paths.** Resolve a path to an inode once, in the kernel, and cache.
  `getDirectoryHandle` is 85 µs per component. (24)
- **`open()` is rare, fd I/O is common.** `createSyncAccessHandle` is 495 µs — 100× a syscall. (22)
- **`fsync` is a separate call from `write`.** (23)
- **Signals arrive through the SAB control word**, checked at syscall entry. A process parked in
  `Atomics.wait` cannot service `postMessage`. (16)
- **Blocking parks with a finite re-arm interval and checks a kernel heartbeat.** Never an
  unbounded wait, and never fault a process on timeout alone. (46)
- **Teardown is not reap.** At `terminate()`: close fds, destroy windows, drop the taskbar button.
  The ~2 s quarantine protects the pid and the SAB, never the pixels. (14)
- **Signals, broadcasts and sweeps are O(interested), never O(N).** Round-tripping every live
  worker costs 378 µs each. (18)
- **The process table has a hard cap.** The renderer dies between 3,200 and 4,800 workers and
  every process shares it. (17)
- **A program's realm is STRIPPED before its text is evaluated, and the policy is served on
  `src/libos/`.** Two halves, measurably disjoint: `src/libos/lockdown.mjs` removes the bindings
  (ambient OPFS above all) and a Content-Security-Policy on the response that creates the realm
  bounds the module loader, because `import(expr)` is not `fetch` and no scanner can catch it.
  Adding a binding back is reverting M6; a capability a userland program needs arrives as a
  syscall. It is HARDENING, NOT A SECURITY BOUNDARY — say so wherever it is described. (41, 53,
  187, 199)

## Deliberate decisions that look like bugs

Do not "fix" these. Each is load-bearing and each has a reason recorded.

- **The OPFS blob directory is flat, named by inode.** Not a workaround — it is how a real
  filesystem works, and it is what makes rename O(1) and hard links expressible. (26)
- **Writes are buffered; only `fsync`, snapshot and idle flush.** `flush()` is 260 µs against a
  5 µs write. This is POSIX's own contract. (23)
- **A bad superblock mounts read-only and reports.** It never reseeds. webxp reseeds; that is the
  defect being fixed, and it is silent data loss presented as success. (28)
- **THERE ARE TWO COPIES OF THE BASE ON A SEEDED VOLUME, AND THAT IS THE FEATURE.** `/usr` is the
  read-only base — install media — and `/home/nchafy` is the session's WRITABLE copy of it, made
  once at the first boot of a fresh volume (`src/kernel/seed.mjs`, D40, 306). A reader seeing `bin`,
  `include`, `lib`, `share`, `skel` and `icons` in both places is seeing the design: the owner's words are *"all
  operating systems to be a copy of the read only base. then each session can be modified freely."*
  Deleting the copy's half, or pointing the file manager back at `/usr/share`, reinstates the defect
  — every mutating verb unreachable from the one directory a reader lands in. **The seed is ONCE and
  the gate is not negotiable**: it is `maySeed`'s three conjuncts on the FRESH-volume signal, and a
  second copy over an edited tree is constraint 28 arriving through a new door.
  `scripts/check.py --negative reseed-always` is that world, measured. A half-copy left under
  `/home/.nchafy.partial` is REPORTED and never removed, for the same reason: tidying away a tree
  the reader did not ask to lose is the same data loss wearing an apron.
- **A published data object is SEALED, and `dataobj_set` on it answers -EPERM.** Two processes
  reading one object must not be shown different bytes, so a source cannot rewrite what it put on
  the clipboard. (242)
- **A drop whose event did not queue is NOT retained.** A target with a full queue drops its newest
  event — the drop — so retaining the payload would charge the budget for a collection that can
  never happen, and a MOVE source would be told to delete the original. Effect 0, counted. (245)
- **The glass frame is FOUR separately filtered strips, not one node with an opaque child.**
  `backdrop-filter` filters the element's border box, so an opaque client area hides the blur and
  saves none of it. Measured at 640×440: four strips filter 27,260 CSS px² against 281,600 for the
  box — and the box figure reproduces gap-04's measured ~51 windows exactly, which is what makes
  the ring figure trustworthy. `D13`'s "~11× cheaper" is true of the ring and false of the box.
  Twelve DOM nodes per frame is the price, and it buys the only geometry in which constraint 49's
  governor can account the border box and still get the ring. (49, 255, D35)
- **Minimize and maximize WORK, and this entry used to say they were drawn and DISABLED.** It was
  true when written and its own text named the condition that retired it — "there is nothing to
  minimize into until M14's taskbar" — and M14 shipped. Measured: `src/wm/window.mjs:231` binds
  `minBtn` to `askState(WST_MIN)` and `:233` binds `maxBtn` to `toggleMaximize()`, and
  `www/m11.html` drives a real minimize and restore round trip through the kernel. The `disabled`
  option on `#titleButton` had no caller and its stylesheet rule could only ever have turned
  `www/m11.html`'s own `!r.disabled` clause red, so both are deleted. **The RULE the entry carried
  survives and is why it is still here: a live-looking button that silently does nothing is the
  defect** — Windows 7's answer for an inapplicable caption command is to draw it disabled, and
  Alt+Tab's absence from `src/wm/chords.mjs` is the same rule honoured elsewhere. What is gone is
  the claim about these two buttons.
- **A DESKTOP DOES NOT NAVIGATE. Double-clicking a folder ON IT opens a new window, and that is
  not a convenience.** A desktop's chrome is suppressed (323), so it has no Back button and no
  address strip: a `relist` on the `WROLE_DESKTOP` window turns the wallpaper into a file listing
  with no way out. Measured — `check_m14`'s evidence showed the desktop drawing
  `['bench','dev','home','proc','tmp','usr']` after a double-click on `Computer`. Latent since M25
  for a plain folder and reachable by default only once `Computer` became a symlink to `/`. The
  `.desktop` launchers it replaced spawned, which is what every desktop does. (330)
- **THE ADDRESS TRAIL'S SEPARATOR IS A TEXT `/` AND ITS WIDTH IS NOT FROM M19's TABLE.** It was two
  fills that drew a BACKSLASH under a comment saying chevron, which a reader reported as
  `/ \ usr \ bin`. The width is `MONO_ADVANCE_PER_PX` because `advanceWidth` is indexed in SURFACE
  px and that block is all CSS px — the obvious source is the wrong one, for the reason that
  constant's own docstring gives. (331)
- **A DESKTOP SHORTCUT IS A SYMLINK WHERE A SYMLINK CAN REACH ITS TARGET, AND A `.desktop`
  LAUNCHER WHERE IT CANNOT. The split is the spec's, and the line between them was MEASURED.**
  freedesktop reserves `.desktop` for an `Exec=` with arguments; a shortcut to a location is a
  plain symlink, and `vfs.symlink` is the integrity-checked way to store a path here (309). So
  `Computer` -> `/` and `Home` -> the session tree are symlinks created by `SKEL_LINKS` under the
  once-only `mkdir` gate. **`Programs` IS NOT, and trying it is what produced constraint 329**: a
  symlink across a mount point did not resolve, `ls ~/Desktop/Programs` answered ENOENT, and the
  desktop drew a generic page with every check green. **329 IS A FIXED DEFECT NOW — resolution
  crosses mounts** (`CrossMount` in `src/fs/vfs.mjs`, `walkCrossings` in `src/fs/mounts.mjs`,
  `atPath` in `src/kernel/calls.mjs`), so `Programs` is a launcher by choice and making it a symlink
  is its own slice: the icon, `_landing_shortcuts` and the Firefox gate move together.
  **The Recycle Bin is not either**: the Bin is
  created by the first delete, so the link would DANGLE on a fresh volume, and its path cannot be
  imported by `desktop` anyway (`PROGRAM_IMPORTS`). Neither leftover is laziness — each is a
  measured reason, recorded where a reader meets it. (328, 329)
- **A DESKTOP ICON IS A PNG DECODED IN THE PROCESS, AND THE SHELL'S SVG IS A SECOND RENDERING OF THE SAME ELEVEN SUBJECTS.** That is the cost and it is recorded rather than hidden: `src/wm/icons.mjs` goes on drawing them as vectors for the taskbar, the start menu and the jump lists, where a DOM renderer wants one. A process cannot emit SVG — the display list has `DL_FILL_RECT`, `DL_TEXT` and `DL_BLIT` and no path op — so once the desktop became a `files` process (D43) the only route from artwork to a row was PIXELS, and M25's switchover silently fell back to `glyph()`'s two rectangles. It REPLACES a worse duplicate rather than adding one: `glyph()` was already a second, cruder drawing of the folder and the page, and it is still the fallback below `ICON_ART_MIN`. `scripts/mkicons.py` keeps the two renderings one design by transcribing `icons.mjs`' own 48-unit coordinates. **Rejected:** fill-rect art in the process (256 ops where a blit is one), and letting the shell draw over the process's canvas, which `WinHost.#surface`'s own docstring forbids and which partly reverts D43. (317, 319, D42)
- **The home directory is ENSURED on every writable boot, and that is not a reseed.** Constraint 28 forbids installing the base over a tree a reader has edited; `ensureHome` installs NOTHING — it creates a name and stops, and leaves a home that is already there exactly as it is, empty included. It runs inside the `cfg.noSeed` branch's `else` and not behind a test of its own, because `--negative no-seed` is the declared world with NO SESSION TREE and an empty home created there would make `std.sessionDir` answer `home: true` over a tree with nothing in it. **After the seed and never before it**, and the margin is one entry: measured over the real `src/fs/vfs.mjs`, `rename` onto an EMPTY existing directory is ALLOWED and onto a NON-EMPTY one it is ENOTEMPTY.
- **`rename` AND `link` ANSWER -EXDEV FOR A PATH THAT CROSSES A MOUNT BY SYMLINK, WHERE EVERY OTHER
  CALL FOLLOWS IT.** It reads like the one call the fix forgot. A crossing restarts resolution with
  ONE path, and these hold two: a restart that moved the mount under `from` while `to` kept the rel
  it was resolved for would edit a directory nobody named, so the crossing is left to fall out as
  `CrossMount`'s own code. -EXDEV is already this call's answer for two paths on two mounts and is
  true of the gesture unless both ends cross to the same mount. `mv ~/Desktop/Programs/a b` is
  therefore EXDEV where the narrower EROFS would be the better reason; what it is NOT is a rename
  applied to the wrong tree. (329)
- **The page's own origin may answer a ranged GET with the whole object and the mount proceeds; a
  CDN doing the same is refused. The asymmetry is the decision, not an oversight.** RFC 9110 §14.2
  lets a server ignore `Range`, and the deployed Cloudflare origin does — so refusing every 200 left
  `/usr`, `/etc` and `/bench` unmounted and the desktop dead, with the whole suite green because
  every check is served by `scripts/serve.py`, which implements 206. What a 206 carries and a 200
  does not is *identity*: `Content-Range` names the object and the interval. Three checks survive and
  are made — not redirected, inside `maxObject`, covers the window — and the redirect one exists
  because a manifest row naming a directory mounted an HTML listing as that file's bytes, spawnable.
  **A host that answers 200 with a fallback document for every unmatched path is still undetectable
  here** and `wrangler.toml`'s `not_found_handling` is the only thing standing in front of it.
  (347, D46)
- **A COMPLETION EXPANDS `~` VISIBLY.** `ls ~/Desk` + Tab draws `ls /home/nchafy/Desktop/` and not
  `ls ~/Desktop/`. `shlex.complete` answers candidates against the EXPANDED path, so keeping the
  tilde would mean re-folding the home prefix into the answer at the call site — a second place that
  knows what `~` means, which `sh.home` already is. bash keeps the tilde; this is the narrow option,
  and the path drawn is the one the shell will actually run. **And listing takes two further Tabs
  after a completion that MOVED**, because the consecutive-Tab counter resets on a move; bash lists
  after one.
- **A credential is an argument on every path call, not instance state.** Otherwise every process
  shares one identity and the mode bits are decoration. (29)
- **A clipboard payload and a drag payload are KERNEL-OWNED, and a process holds an fd.** Both
  gestures need the bytes to outlive the process that made them — a clipboard whose payload lived in
  the copying process is empty the moment it exits, and a drag must survive its source dying
  mid-gesture. So a data object is `F_DATA`: teardown releases it and a process still holds only
  integers. `read(2)` and `write(2)` on one are -EINVAL, because an untyped read of a typed object is
  the ABI defect M10 removed. (240, 241)
- **The drag SESSION is the kernel's; the page reports only where the pointer is.** The page
  hit-tests — it has the DOM — and the kernel decides which window may be a target, because only it
  knows a window is blocked. `WinMgr.feed` REFUSES the four drag records from the page's own route.
  There is no `DRAG_OVER`: an event per motion sample laps a 256-record queue in about a second and
  `push` drops the newest, which would be the drop itself. (243, 244)
- **The window surface is KERNEL-OWNED, and a process draws by sending a display list.** This
  file said the opposite until M8 measured it: a transferred `OffscreenCanvas` does not arrive at
  a process that is spinning OR parked in `Atomics.wait`, only at one that awaits a macrotask — so
  it cannot be the reply to the call that asked for it, and a surface given away cannot be
  accounted or revoked (constraint 219, `docs/DECISIONS.md` D31). The window ABI is still `win_*`
  calls rather than a `/dev/wm` device file, but for the reason a window needs identity, an owner
  and an fd — not because of a transfer.
- **`DL_BLIT` CARRIES NO DESTINATION WIDTH OR HEIGHT, and adding them is an ABI change rather than
  a convenience.** The extent is the payload's own `BMP_W`/`BMP_H`, which puts the size where the
  DECODE is: a 32×32 thumbnail is a 32×32 payload, and on a dpr-2 surface a 96 CSS px cell asks for
  192 device px. That is what keeps one unambiguous unit in the op. The cost is recorded rather than
  hidden — `src/bin/imgview.mjs` cannot use the op at all, because its picture is an integer upscale
  and a payload for it is 802,824 bytes per repaint against 8,224 bytes of fill-rects (constraint
  319). **And the same shape is why a decode is `await`ed and never folded into a syscall reply**:
  measured, a decode promise does not settle in a process that is parked or spinning (318, D42) —
  which is constraint 219's bill a second time, for a promise instead of a transfer.
- **Enter, Tab and Backspace are NOT in the keysym table, and adding them is a regression.**
  `bytesForKey` already spells them 10, 9 and 127, so every program that reads them reads bytes —
  a keysym row for any one of them takes the key away from all of them. The space is disjoint by
  construction and `selfTest` asserts it both ways (constraint 299). It is also why **Enter cannot
  be the clause that proves the keysym path**: Enter reaches a process on a tree where the table
  does not exist.
- **A double-click's count comes from the browser and rides the DOWN record only.** The threshold
  is the reader's own, so a program that timed two presses itself would disagree with every other
  application on their machine; and `event.detail` is meaningful on the UP of a double-click too, so
  a program reading both would open a row twice for one gesture (constraint 300).
- **A deleted file's origin is a SYMLINK, not a file of bytes, and not an inode flag.** A symlink
  target rides one journal record and is covered by that record's CRC-32; an OPFS blob carries no
  integrity field at all, so an origin path held as file data is undetectably corruptible and
  outside `scripts/fsfuzz.py`'s gate. It also costs two records instead of three. Measured over
  26,403 torn-journal cases before the Bin was designed (constraint 309, `bench/m21-bin/probe.mjs`).
- **A restore pre-checks its destination in USERLAND and refuses EEXIST itself.** That is not a
  redundant guard over a filesystem that would refuse: `vfs.rename` has no `RENAME_NOREPLACE` and
  over a plain file refuses nothing — it clobbers the occupant and frees its inode in one record.
  Deleting the pre-check destroys, silently, a file the reader created in the meantime
  (constraint 311, `--negative restore-overwrites`).
- **A MOVE's original goes to the Bin and is never `unlink`ed, and a plain drag is a MOVE only
  inside the session tree.** The kernel reports an effect for a drop that QUEUED and not one that
  was COLLECTED (constraint 245), so a MOVE source cannot verify the collection — and without a Bin
  to put the original in, there is no safe move. Ctrl is always a COPY; outside the session tree a
  plain drag is a COPY too, which is the same rule `www/m10.html`'s committed clause reads from
  outside.
- **`realpath` answers -ENOSYS on `/tmp` rather than transforming the string.** `TmpFS` forwards
  `symlink` to a real VFS, so a lexical answer there would be the wrong path returned with no error
  — the one outcome worse than a refusal. `LEXICAL_REALPATH` in `src/kernel/calls.mjs` is the one
  list of mounts that may be answered lexically, and it is DATA.
- **Alt+Tab is NOT offered and is labelled NOWHERE, even though it is delivered in both engines.**
  Chrome's host acts on it unless the page cancels, so taking it means borrowing the window
  manager's own binding — and a menu advertising an accelerator the system is only borrowing is the
  live-looking-button defect, the same rule that made minimize and maximize drawn and *disabled*.
  It is in `src/wm/chords.mjs`'s `BLOCKED` with its measured `why`, and `selfTest` fails at module
  load if a row is bound to it OR merely wears its label (constraint 312, D41).
- **A forward chord followed by a reverse does NOT return a reader to where they were.** A raise
  re-orders the kernel's stack, so Alt+\` then Alt+Shift+\` walks `4 → 3 → 2`, measured. Each
  direction is asserted against the published stack **as it was at that press**. Windows 7's answer
  is a held-chord transient order that commits on modifier release; it is not built, and the clause
  is written against the behaviour that exists rather than the one that is wanted.
- **The taskbar band only overflows in a narrow window, so the chevrons are a correctness fix with
  no visible change on a normal desktop.** That is precisely why it shipped broken behind a comment
  claiming the band scrolled while its CSS clipped it: a clipped button is in the DOM, has a
  non-zero rect, and cannot be clicked. Both M22 probes SEARCH for the overflow viewport rather than
  opening a dozen windows, because the subject is a band narrower than its content.
- **`cellAtPoint` AND `itemAtPoint` LOOK LIKE THE SAME FUNCTION WRITTEN TWICE AND MERGING THEM IS A
  REGRESSION IN BOTH DIRECTIONS.** They take the same arguments and return a position, so a reader
  deduplicating the grid reaches for them first. They answer different questions. A drop QUANTIZER
  owes an answer for every pixel a release can land on, so it ROUNDS at a cell's midpoint and CLAMPS
  past the edge — measured, 19,947 of 19,947 sampled points answered. A HIT TEST must select nothing
  when a press lands on paper or in the gutter, so it FLOORS and returns `-1` — 4,061 of the same
  19,947 refused, which is 20.4% and is the feature. Collapse them onto the quantizer and a press
  between two cells selects a neighbour; onto the hit test and a drop off the edge lands nowhere
  (constraint 320).
- **`--arrange` is OFF by default, and the desktop is the only caller that will want it.** Explorer
  auto-arranges a folder; only a desktop lets a reader choose a square. It is a MODE and not a
  control, it is a no-op in the `rows` flow because Details has no cell to arrange, and
  `--arrange-loose` is the separate CONTROL that holds the raw pixel instead of a cell — the world
  constraint 284 forbids, reachable only through the program's own declared flag.
- **A SELF-DROP STILL REPORTS A REFUSAL, AND THE COUNT IS ASSERTED EXACTLY RATHER THAN TOLERATED.**
  `src/bin/files.mjs` records "was dropped on its own window, so there is nothing to move" for every
  release back into a window's own listing — M21's line, written when that gesture could only mean a
  move that did nothing. Under `--arrange` the same gesture SUCCEEDS as an arrangement, so the
  refusal is now reported for something a reader ASKED FOR and GOT. `check_m25` asserts the set is
  exactly two, one per tidy drag, neither carrying an errno: asserting zero would go red over a
  message, and dropping the reading would let a refusal the KERNEL named pass unnoticed.
  `www/m25.html` pushes it to `M25.notes`. One condition closes it.

## Code conventions

- **No dependencies, no build step, no framework.** ES modules served as files, as in the
  predecessor. A dependency must be justified where it is introduced, and vendored with its
  licence beside it.
- **`.mjs` for modules, `.py` for tooling.** Python is stdlib-only except `websocket-client` for
  CDP, in a `.venv`.
- Layout: `src/kernel/` (the only privileged code), `src/libos/` (the in-process syscall stubs and
  the realm lockdown), `src/wm/` (userland), `scripts/` (tooling), `bench/` (harnesses that
  produce numbers), `www/` (what the browser loads).
- **`src/libos/` is the trust boundary in file form.** Anything added there runs inside a process,
  so review it as untrusted-adjacent: it must not acquire a capability the kernel did not hand it.
- A syscall number, errno or SAB offset is a named constant in one place, imported on both sides.
  Two copies hand-synced across the kernel/process boundary is the defect this rule exists for.
- **A page's entry point goes BELOW every declaration, at the bottom of its module.** `www/m17.html`
  called `main()` about 800 lines above a `const` its live branch reads, so the bare URL threw
  `Cannot access 'LIVE_PROGRAMS' before initialization` in both engines while the suite — which
  loads `?proofs=1` — stayed green. `scripts/check_pages.py` cannot catch it: `node --check` parses
  and does not execute (288), and a temporal dead zone is a runtime error. Below every declaration
  is the only position in which an entry point cannot be in one (301).

## Verification

The harness is the point. `../webxp/scripts/check.py` is 82 checks in 11,991 lines, and 59 of them
are not geometry assertions — `check_boot`, `check_mount`, `check_filesystem`,
`check_fs_persistence`, `check_terminal`, `check_routes` port into this project's spine.

- **Every check needs a negative control** that breaks the thing the check is about. Breaking
  something adjacent proves nothing.
- **Preserve `--prove-failure`**: it inverts every registered check's expectations so the run must
  report failures. A harness nobody has seen fail is a harness nobody has checked. Inversion is a
  **per-check declaration, not a maintained tuple** — a list kept beside the checks drifts from
  them, so `Control.INVERT` is mandatory and the opt-out needs a reason string that `audit()` reads.
  It exits 0 when the proof *succeeded*; non-zero is reserved for a proof that failed.
- **Inversion alone does not prove a check is coupled to its subject**, because an assertion over a
  constant still inverts and still fires. Only a negative control closes that, which is why every
  check must declare one that is re-runnable and scored.
- **A check whose measurement does not exist without a capability must declare that**, with a
  reason. Then the no-isolation control is satisfied by the measurement going away — which is what
  lets a kernel check, whose SAB is not constructible without COOP/COEP, be registered at all. An
  *undeclared* unmeasurable check is a stray and fails the gate.
- **A window manager cannot be checked by screenshot.** An inert frame and a working one are the
  same picture. Drive real input, read the geometry back.
- **Glass cannot be checked against a flat backdrop.** `blur(flat) == flat`, so the assertion
  passes with the blur switched off. Sample across a high-contrast seam and assert the gradient.
  (50) **And "the gradient" must be its SPREAD, not its monotonicity** — a hard step is monotonic,
  measured, so every one of M11's own negative controls satisfies a monotonicity test (256). **The
  span floor is not redundant with the spread test**, because the viewport-anchored specular
  highlight has a gradient of its own and was found satisfying the spread assertion over a flat
  desktop (259). `scripts/check.py --negative flat-desk` is the run that found it, and
  `--prove-failure` could not have: an assertion over a constant still inverts and still fires.
- **A threshold on a continuous input gets hysteresis, and both edges get checked.** **But ask
  first whether the input is continuous in the governor's OWN output.** M12's first blur governor
  summed only the windows that still had glass, so flattening one lowered the input and re-admitted
  it — a feedback loop that made two edges necessary, and that also created a stuck state no edge
  could fix. Summing the all-glass cost makes the input independent of the action: the governor
  settles in one pass and the band between the edges cannot change the outcome. The loop was the
  defect, not the absence of damping — and a `no-hysteresis` control against the corrected version
  broke nothing, so it was replaced by one that restores the loop (269).
- **A control must move a NAMED subset of expectations**, declared in its `Expect(failed=..)`. A
  control satisfied by any failure verifies nothing. M3's first control spun a poll loop hard enough
  to lap the trace ring and so also failed a proof it was not about; the poll was paced rather than
  the control re-scoped.
- **A COALESCING CLAUSE MUST USE A HELD PROGRAM, AND MUST SETTLE THE GEOMETRY FIRST.** Against a
  DRAINING fixture every record goes straight to a parked reader, so there is no tail to replace and
  `coalesced` stays 0 in both worlds — the clause inverts, fires, and verifies nothing. `--no-drain`
  is what makes it assertable, which is M17's lesson and then M19's. And `coalesced` is now shared by
  THREE mechanisms — M16's client-box replacements, M17's wheel sums, M19's hovers — so a clause that
  does not assert the geometry count unchanged across its stream may be reading a resize as a hover.
- **A TABLE INDEXED BY A UNIT MUST BE INDEXED IN THE UNIT THE OP CARRIES, and that is what decides
  whether it is ratio-shaped.** M19's advance table is indexed in SURFACE px — `DL_TEXT`'s `a2`, and
  the space `measureText` runs in — and moves **0.0000 px** across dpr 1 / 1.5 / 2 within one engine
  while moving 0.4522 px across engines. Indexed in CSS px it would have been the fourth ratio bill
  after 264, 297 and M11's band. Ask which space the measurement happens in before choosing the
  index (302).
- **A DEDUPLICATION MUST BE SURVEYED BEFORE IT IS DESIGNED, BECAUSE TWO COPIES OF ONE FACT HAVE
  ALREADY DIVERGED AND THE DIVERGENCE IS WHAT THE MERGE COSTS.** `bench/m25-grid/` ran before any
  source file was touched and found the desktop's grid and the file manager's disagree on fill
  order, pitch, what a point map owes and overflow — four differences, none visible from either file
  alone, one of them a live defect, and one of them (the quantizer against the hit test) not a
  duplication at all. A merge designed from a reading of the two files would have reversed the order
  every reader's icons sit in and called it tidying up. **The size of a deduplication is not the
  size of the smaller copy** (constraint 320).
- **A PROBE GOES STALE AS A RIG WHILE ITS NUMBERS STAY GOOD — AND THEN IT IS DELETED, NOT
  ANNOTATED.** The red such a probe reports is not a finding, and for three milestones this file
  said the answer was to record the staleness where a reader meets it. **The owner overruled that:
  "the commit history should be where the data loss should be prevented. we should be able to delete
  if no longer used."** Git holds every byte, and a git address is a stabler citation than a
  working-tree path — a path can be edited, a sha cannot. So a rig that can no longer be re-run is
  REMOVED and its measurement is cited from the commit that holds it.
  `git show 21ccf39:bench/m25-grid/probe.mjs` was the worked example: 17 of 18, the one red
  asserting that the nearest-free-cell rule had no counterpart in `FILES_METRICS` — true when the
  survey ran, false once the arranged grid landed, with the probe's own diagnostic line LISTING
  `nearestFreeCell` among the candidates it then scored BAD. It is deleted, with
  `git show 21ccf39:bench/m25-grid/probe.py` (which launched a browser and then refused with exit 3) and the
  `IconView` copy both surveys scored against — 1,965 lines.
  **WHAT IS NOT DELETED IS A FILE THAT IS STILL USED**, and the test is whether a passing check
  reads it rather than whether its subject is old: `bench/m21-bin/sidecar.mjs` stays, because
  `bench/m21-bin/probe.mjs` passes 26,403 cases and its `originCoverage` table is the one
  measurement of what constraint 309's REJECTED designs cost — `{crc: false, insideFsfuzz: false}`
  against the symlink's `{crc: true, insideFsfuzz: true}`. Deleting it would delete two of four
  comparison arms from a passing probe, which is weakening a check and not removing a dead file.
  `bench/m19-hover/` is the remaining case to judge the same way.
- **A SIZE SET DERIVED IN PYTHON IS NOT THE SET JAVASCRIPT DRAWS AT.** `Math.round` is half-UP and
  Python's `round` is half-to-EVEN: 11 CSS px at dpr 1.5 is JS 17 and Python 16. A set derived with
  the wrong rounding publishes a row nothing draws at and omits one two programs do, with no error
  anywhere, because an undeclared size falls back by design (303).
- **Assert each refusal's errno separately, and BY NAME.** A single "it refused" passes for a
  filesystem that refused for the wrong reason. M3's `truncate` answered ENOENT where it owed EROFS,
  and only the per-call assertion caught it. **The numbers are WASI preview1's and not Linux's** —
  `EEXIST` is 20 here, `ENOTDIR` 54, `EACCES` 2, `EROFS` 69 — so a clause written against a
  remembered number fails over a CORRECT refusal, which M19a's first bench draft did with 17 for
  EEXIST. Name it through `errName` in `src/abi.mjs`, or `std.errnoName` inside a program
  (constraint 306).
- **A timeout MUST carry state.** A stopped pipeline raises no error anywhere — a parked reader and
  a parked writer are both legitimate — so the only way to tell a working pipe from a deadlocked
  one is to read the counts. `www/m4.html` attaches the kernel's park and refcount dump to its own
  timeout, and that dump is what located constraint 92 in one run.
- **A test double MUST NOT be gentler than the thing it stands for.** M4's pipe probe gave the
  kernel a fake `raise` that did not reap, so an entire class of double-reply defect was invisible
  to 68 passing assertions. A fake that cannot reach the real failure tests a world that does not
  exist.
- **`node -e "import('./src/kernel/kernel.mjs')"` is the fast syntax check.** A duplicate import
  surfaced in the browser as `worker.onerror` with the message `undefined`; node named it at once.
- **A PAGE's inline module needs the same gate, and `scripts/check_pages.py` is it.** A `const`
  shadowing a binding fifty lines above it in `www/m14.html` took `--only m14` **420 seconds** to
  report, as BROKEN with `never became true within 420.0s`: the page threw before it rendered, and
  a harness can only wait for a state that will never arrive. `node --check` over the extracted
  module names the line in about a second. It parses and does not execute (constraint 288).
- **The page at the obvious URL is the PRODUCT, and the proofs are the opt-in.** `www/m14.html` is
  the desktop; `?proofs=1` is the harness. It was the other way around and three reported defects
  came out of it, none of which was a defect — the proofs stage fixture windows and then block in
  `gestureAsker`, which looks exactly like a broken product. Any page blocking on a gesture now
  paints a banner saying so (constraint 283).
- **Kill stray Chrome between control runs.** `pkill -f "showup-chrome-"`. A leftover competes for
  the renderer: a twelve-control sweep without it reported `patched-optional` BROKEN, and the same
  control passed alone.
  **BUT THAT PATTERN IS A SHARED WEAPON, AND WHEN MORE THAN ONE AGENT IS WORKING IT IS THE LEADING
  CAUSE OF A BROKEN RUN — NOT CONTENTION.** `showup-chrome-` means "a harness-started Chrome", not
  "MY harness-started Chrome", so it reaches a browser another run is driving. Measured 2026-12-05:
  two agents working in parallel ran it five times and three times respectively, each obeying the
  line above, and each then diagnosed the other's kills as load. **The signature is a browser that
  is simply GONE**: the first N checks green, then one `[BROKEN] … the channel to the page failed:
  connection closed mid-frame`, then every later check BROKEN at **0 expectations / 0.00 s**. That
  0.00 s tail is the marker, and it reproduced on a three-check run, so it is not a long-sweep
  phenomenon. A whole day was spent calling it contention, and it was only found because one agent
  volunteered what it had run — nothing in the failure named the cause.
  **So: only ONE party runs it, and only with no run live.** With agents in parallel that party is
  the lead; a worker that wants a clean slate asks for one. And **only ONE full `scripts/check.py`
  runs at a time machine-wide** — per-check `--only` runs get a fresh browser each and survive what
  full sweeps do not, which is what a worker iterates with.
  **AND KILL THE STRAY HARNESS, WHICH THAT COMMAND DOES NOT REACH.** A `scripts/check.py` that is
  interrupted — a timeout, a cancelled command, anything that leaves the python alive — keeps
  DRIVING Chrome, and `pkill -f "showup-chrome-"` only takes the browser it immediately relaunches.
  Measured 2026-12-04: an orphaned `--prove-failure` held ~1.5 GB of Chrome and the next three
  `--only m14` runs came back BROKEN with *"the channel to the page failed: connection closed
  mid-frame"* at 9 s, 4 s and 0.41 s — shorter each time, which reads exactly like a page defect
  getting worse. Killing the orphan freed 48,000 pages and the same check came out **ok in 8 s**.
  So: `pgrep -f "scripts/check\.py"` before believing a BROKEN, and kill by PID. **A BROKEN run
  measured nothing — the harness says so in as many words — so it is never evidence about the
  tree.**
- **KILL FIREFOX BY ITS AUTOMATION PROFILE — `pkill -9 -f "showup-firefox-"`, ON ITS OWN LINE.
  THERE ARE TWO HAZARDS AND THE SECOND ONE COST A READER THEIR TABS.**
  `pkill -f` matches the whole command line, so:
  1. **`firefox` matches the shell running the command.** A compound
     `pkill -9 -f firefox; python3 bench/m20-verbs/firefox-verbs.py` contains the string in its own
     argv, so the shell kills itself and the run dies with exit 1 and **no output at all**, which
     reads as a broken gate rather than as a signal. Two M20 runs were lost that way.
  2. **`"Firefox.app"` matches EVERY Firefox on the machine, including the reader's own browser.**
     This file prescribed it for three milestones. Measured on 2026-12-01: `pgrep -f "Firefox.app"`
     matched **12 live processes**, all belonging to the reader's `default-release` profile, and
     `log show` recorded **four SIGKILLs of `application.org.mozilla.firefox` in eight minutes**
     during one M25 run — `exited due to SIGKILL | sent by pkill[…]`. A benchmark killed the
     browser a person was reading in, repeatedly, and nothing in the run said so. **A harness may
     only kill what it started.**
  `scripts/bidi.py` launches Firefox itself — there is no geckodriver and no `rust_mozprofile`, so
  neither of those patterns matches anything here. It passes
  `--profile $TMPDIR/showup-firefox-XXXX` (`tempfile.mkdtemp(prefix="showup-firefox-")`), so that
  prefix appears in the automation process's argv and in no other Firefox. It is the exact shape of
  `showup-chrome-` above, which was correctly scoped from the start; the Firefox rule simply never
  followed it.
- **A DRIVEN WHEEL'S DELTA IS NOT IN THE SAME UNIT IN BOTH DRIVERS, so a dispatched constant is
  not an assertable distance.** CDP's `deltaY` is DEVICE px and the `wheel` event reports
  `deltaY / devicePixelRatio`; WebDriver BiDi's `scroll` takes CSS px. Measured 12 of 12 over four
  deltas at three ratios (constraint 297), and the dpr-1.5 non-integers are what ruled out a clamp.
  **A check that dispatches a constant delta and asserts a constant offset is right at dpr 1 and
  wrong by the ratio everywhere else, with every expectation green** — the same shape as M11's,
  M12's and M16's bills. Scale by the ratio, or assert against the delta the page received.
- **A KEY CHORD IS BOUND ON `event.code` AND NEVER ON `event.key`, BECAUSE THE TWO ENGINES DISAGREE
  ABOUT `key` ON A SHIFTED CHORD.** Firefox 156 delivers Shift+Backquote as `key: "~"` and Chrome 158
  over CDP as ``key: "`"``; both deliver `code: "Backquote"` (`bench/m22-switch/probe.py`, constraint
  313). A dispatcher matching `key` works in Chrome, silently misses Alt+Shift+\` in Firefox, and
  leaves **every Chrome expectation green** — the same shape as the five bills below. The keysym
  table binds the other way on purpose: `code` is a physical position, so a keysym read off it would
  send the wrong character on an AZERTY keyboard. **A chord is a gesture and a keysym is a
  character**, and neither table may be switched to the other's field.
- **A CHORD A PAGE RECEIVES IS NOT A CHORD A PAGE MAY HAVE, so a key measurement needs a SECOND RUN
  that cancels nothing.** All 25 of M22's candidates are delivered in both engines; only the
  uncancelled run shows that Chrome's host acts on Alt+Tab, Alt+Shift+Tab and F6 unless the page
  prevents it, and on Shift+F6 **even when it does** (constraint 312). A probe that only listened
  would have reported 25 free chords. **And a key measurement needs a REACHABILITY GATE**: headed
  Chrome here delivers no key at all, which without the gate reads as "the host took all 25" — the
  harness-honesty rule at a new door.
- **FIREFOX CAN BE DRIVEN NOW, and the rule below is why that matters.** `scripts/bidi.py` speaks
  WebDriver BiDi to Firefox 156: `input.performActions` delivers events carrying
  `isTrusted === true`, verified by its own self-test. `bench/m7-win/firefox.py`'s "Mozilla removed
  CDP, so there is no driver" was true of CDP and is no longer true of the browser. So a second
  engine can be ASSERTED in and not only photographed, which is the whole class constraint 40
  names. `bench/m14-shell/firefox-drive.py` is the first gate built on it, and it exists because a
  reader twice reported being unable to open anything on a desktop whose Chrome suite was green
  (constraints 289-292). The registered suite stays Chrome-driven: one engine, one set of measured
  constants.
  **AND FIREFOX CAN BE DRIVEN AT A CHOSEN RATIO, so "Firefox renders at dpr 1" is true of its
  DEFAULT and is no longer a limit.** `browsingContext.setViewport` with `devicePixelRatio` is
  honoured by Firefox 156, verified by reading `devicePixelRatio` back off the page at 1, 1.5 and 2 —
  which is how `bench/m19-advance/probe.py` covered three ratios in a second engine. **M23 WRAPPED
  IT**: `Firefox.set_dpr(ratio)` sets the context's ratio and `None` restores the engine's own, with
  its own self-test asserting that 2 and 1.5 both arrive UNROUNDED and that **the ratio SURVIVES A
  NAVIGATION** — so it is set BEFORE the page under test loads. **It wraps the SIZE too**:
  `Firefox.set_viewport(width, height)` takes CSS px and FORCES the viewport, which M22 needed
  because `--width`/`--height` are capped by the display, so a launched size is not reproducible
  across machines. Its own self-test asserts it.
  **A KEY WITH NO SPELLING IN `KEYS` RAISES `BidiError`, SO CHECK BEFORE ASSUMING THE GESTURE IS
  UNDRIVABLE.** `scripts/bidi.py`'s `KEYS` carries WebDriver's own code points, and M20's F2 rename
  had none until that row added `"F1".."F12"` = U+E031..U+E03C — the contiguous block ending
  immediately before the U+E03D `Meta` already used. `button: 2` needed nothing added:
  `Firefox.click(x, y, button=2)` already existed and was verified by RUNNING, not assumed —
  `{button: 2, trusted: True, defaultPrevented: True}` read back off the page.
  **A MODIFIER SPANNING ANYTHING THAT IS NOT A KEY NEEDS `Firefox.held(*names)` AND NOT
  `press(..., ctrl=True)`.** `press` opens and closes the modifier inside ONE key sequence, so no
  pointer action can happen under it, and Ctrl+click — the gesture that EXTENDS a selection instead
  of replacing it — had no spelling on this wire at all until M21 added the context manager. The
  keys go down before the block and up in a `finally`:
  `with ff.held("Control"): ff.click(x, y)` delivers `ctrlKey === true` with `isTrusted === true`,
  measured by `python3 scripts/bidi.py`'s own self-test. A Ctrl-drag is
  `with ff.held("Control"): ff.drag(start, end)`. `names` are `KEYS` rows; an unknown one raises
  `BidiError` listing them. **M23 ADDED A SECOND READING TO THAT CLAIM — WHEEL, not only pointer**:
  a `wheel` delivered inside the block carries `ctrlKey === true`, `isTrusted === true`,
  `deltaMode === 0`, **and its delta is CSS px and not CDP's device px** (constraint 297), which is
  what makes `with ff.held("Control"): ff.wheel(...)` a drivable Ctrl+wheel and not a dispatched
  constant.
  **THE CHROME DRIVER HAS THE SAME SHAPE OF GAP IN THE OTHER DIRECTION**: `scripts/check.py`'s
  `mouse_drag` passes no `modifiers`, so a Ctrl-drag in Chrome must be spelled
  press/move/move/release with the modifier on each record — which is why `www/m21.html` asks for no
  `kind: "drag"` gesture at all. And `scripts/cdp.py`'s `CDP.KEYS` still has no `F5` row, as it had
  none for `F2` or `Delete`; `www/m21.html` synthesises the key and says in a clause that it did, so
  what goes unproven in Chrome is the BINDING and not the verb.
- **The suite drives Chrome only, and that has now cost two milestones.** M4a shipped a window
  that could not be dragged in Firefox (175) and M6 shipped a policy under which no process
  started in Firefox at all (206) — both with every expectation green, both found by a human
  opening the page. Before reporting a milestone done, open it in a second engine.
  `firefox --headless --screenshot` is enough, because these pages print their own log.
  **It has now cost four.** M11's blur band was placed at a constant pixel offset and Firefox
  renders at dpr 1, where a caption's text-free gap is 3 device rows rather than 7 — so the band
  overlapped the glyphs and the proof failed on an engine whose glass was fine. **A geometry
  derived from a measured rect survives a second engine; one derived from a constant does not.**
  M12 repeated it exactly: `413 windows to the budget` is a dpr-2 figure, and Firefox at dpr 1
  needs 1,651 — so the assertion failed on an engine whose governor was fine. The claim is a floor
  now, and the exact figure lives in the host probe where the ratio is pinned (264).
  **IT HAS NOW COST FIVE, and the fifth was not a ratio.** `www/m17.html`'s bare URL threw before
  it rendered, in BOTH engines, while the Chrome suite was green — found by
  `bench/m17-wheel/firefox-scroll.py` being the first gate to load the product URL rather than
  `?proofs=1` (301). A gate in a second engine is also a gate on the path a reader takes.
  **M22 IS THE FIRST ROW WHERE THE SECOND ENGINE'S DISAGREEMENT WAS CAUGHT BEFORE ANY CODE DEPENDED
  ON IT, and it is the counting of the bill rather than a sixth entry.** Firefox's `key: "~"` for
  Shift+Backquote was found by a probe that ran BEFORE the chord table was written, so the table
  bound `code` from its first line and the engine never had a chance to make it a milestone (313).
  The measurement is cheap and the bill is not: that is the whole argument for a probe ahead of a
  design, which `MILESTONES.md` records for M0, M16, M19, M19a and M21 as well.
- **A PLATFORM FACT MUST BE READ OFF THE EVENT THAT CARRIES IT, AND BOTH ENGINES MUST BE ASKED
  WHICH ONE DOES.** M18 took a double-click's count from `event.detail` on a `pointerdown`, where
  a pointer event carries no click count — so no double-click reached any program, in any engine,
  and 15 of 38 expectations went red with nothing thrown anywhere.
  `bench/m18-keys/clickcount.py` is what answers it: print the field per event kind, in both
  engines, with the pointer capture the host really takes, before building a record out of it (300).
- `bench/` harnesses must assert `crossOriginIsolated === true` and **abort** rather than report a
  number from a non-isolated context. `scripts/serve.py --no-isolation` exists to prove they do.

## Running it

```sh
scripts/serve.py --ignore-range     # answer a ranged GET with the whole object and a plain 200,
                                  # as the deployed origin does (RFC 9110 §14.2). The world the
                                  # `local` provider's `rangeOptional` declaration exists for (347)
node bench/range-optional/probe.mjs  # DOES THE FILESYSTEM MOUNT FROM AN ORIGIN THAT IGNORES
                                  # `Range`? Two real origins, 22 clauses, all 56 of /usr's objects
                                  # compared BYTE FOR BYTE, and the cost measured at the socket
                                  # (+61,191 B a boot, all of it the probes')
node bench/range-optional/probe.mjs --prove-failure  # ...three controls. `whole-body` moves EXACTLY
                                  # the two window clauses, which IS the finding: `mountProvider`
                                  # always asks offset 0 for 1 MiB, so no product path can see a
                                  # wrong slice. `remote-declares` gives `jsdelivr` the declaration
                                  # and is the only world that proves the remote refusal is not a
                                  # constant
python3 bench/range-optional/drive.py  # ...and the BARE URL in Chrome served `ranges = False`: the
                                  # three mounts, the seed, `ls /` and `cat` at a real prompt. 9 of 9
python3 bench/range-optional/drive.py --prove-failure  # ...and with the declaration removed, the
                                  # three deployed notes come back byte-identical: 8 move, 1 holds
python3 bench/m30-endpoint/probe.py --control headers-without-csp  # THE OTHER WORLD THAT SHIPPED:
                                  # the COOP/COEP pair in `_headers` and NO process-realm policy, so
                                  # every deployed realm can `eval`. ONE clause, and the wire clauses
                                  # hold beside it because `serve.py` does not read that file (346)
python3 bench/m30-endpoint/probe.py --control headers-csp-everywhere  # ...and the same file wrong the
                                  # other way: the policy on `/*`, which would stop the kernel
                                  # fetching a provider. ONE clause
python3 bench/m30-endpoint/probe.py --control no-realm-csp  # ...and `serve.py --no-csp` over the
                                  # assembled bytes. ONE clause, with
                                  # `nothingOutsideTheRealmCarriesThePolicy` GREEN beside it
scripts/publish.py                  # ASSEMBLE THE PRODUCT: one endpoint, and it is the OS.
                                  # 113 files into build/publish — index.html at the ROOT, plus
                                  # www/, src/ and the provider manifest's run-time rows, and
                                  # NOTHING else. No docs, no proof pages, no scripts, no markdown.
                                  # Files are COPIED VERBATIM: nothing is compiled, bundled or
                                  # transformed, so "no build step" still holds for development
scripts/serve.py --root build/publish   # ...and http://127.0.0.1:8000/ IS the OS, one endpoint
python3 bench/m30-endpoint/probe.py  # DOES THE ASSEMBLED SITE BOOT, AND IS IT ONLY THE OS? 17
                                  # clauses over the PUBLISH DIRECTORY and not the repo, which is
                                  # the whole point: a manifest derived from imports ships a site
                                  # that boots a mount short (343). 12 paths asserted 404
python3 bench/m30-endpoint/probe.py --prove-failure  # ...four controls, each moving its declared
                                  # subset. `omit-providers` moves EXACTLY ONE clause while the
                                  # desktop still comes up green, which is 343 as a world
scripts/serve.py                    # ...then http://127.0.0.1:8000/www/ IS THE DESKTOP: the
                                  # preflight, and then the Windows 7 shell. No milestone page,
                                  # no query parameter. The server is the repo root with
                                  # COOP/COEP on 8000
scripts/check.py --only landing     # the landing page's gate: 20 expectations. One of them,
                                  # `every staged program is given the live ceiling`, asserts the
                                  # ARGV and not elapsed time: `files --desktop` ran on a 300 s
                                  # default because its `PROGRAMS` arrow took no parameter, and the
                                  # whole suite plus inversion stayed green while the desktop
                                  # vanished — the longest check here is ~93 s
scripts/check.py --negative launcher-stale  # ...and the world where a program landed in /usr/bin
                                  # and the desktop's launcher allowlist never heard about it
scripts/check.py --negative no-skel # ...and the world where `ensureDeskDir` MAKES the session's
                                  # Desktop and copies nothing into it: 2 / 17, and the dock's own
                                  # rows GREEN beside it. It found a product defect on its first
                                  # run — `files` refused an EMPTY directory, so a reader who
                                  # deleted every shortcut got NO DESKTOP rather than an empty one
scripts/check.py --negative worker-unmeasured  # ...and THE WORLD A READER MET IN FIREFOX (348):
                                  # the capability worker is refused, its reason is DISCARDED, and
                                  # the three rows probed INSIDE it each fall back to "this
                                  # capability is absent" — ONE fault drawn as THREE MISSING
                                  # capabilities, pointing a reader at OPFS and Atomics when
                                  # neither was asked. 2 / 24. The third patch (the rows are drawn
                                  # and NOT counted) is the harness's: with `fatal` at 3 the page
                                  # refuses, the check is UNMEASURABLE, and an UNMEASURABLE
                                  # declaration may name NO labels — so the control would be
                                  # satisfied by any breakage that aborts the page.
                                  # SO THIS CONTROL CANNOT ASSERT THE REFUSAL, AND ITS PARTNER
                                  # DOES: `bench/shell-landing/firefox-preflight.py
                                  # --prove-failure` breaks only the WORKER and asserts
                                  # `theBootStillRefuses` with `preflight: 'fail'`. The pair is
                                  # the reporting SHAPE here and the refusal there; neither alone
                                  # covers 348
python3 bench/shell-landing/firefox-landing.py  # CAN A READER OPEN THE DESKTOP IN FIREFOX?
python3 bench/shell-landing/firefox-landing.py --prove-failure  # ...and with a window parked on
                                  # the icon column, it cannot
python3 bench/shell-landing/firefox-preflight.py  # DOES THE CAPABILITY WORKER RUN, AND WHEN IT DOES
                                  # NOT, DOES THE PAGE SAY SO? 7 clauses. The preflight measures
                                  # THREE things inside ONE blob: worker, and its failure paths
                                  # discarded the reason — so one fault was rendered as three
                                  # MISSING capabilities and a reader was pointed at OPFS and
                                  # Atomics, neither of which had been asked (348)
python3 bench/shell-landing/firefox-preflight.py --url https://nickchafy.com/  # ...THE DEPLOYMENT
                                  # read by the SAME clauses. 7 of 7, which is what excluded the
                                  # origin as the cause of a reader's Firefox report
python3 bench/shell-landing/firefox-preflight.py --prove-failure  # ...and the two fault worlds, each
                                  # moving EXACTLY the declared six while
                                  # `preflightReachedAVerdict` HOLDS — the positive control for the
                                  # read, because a page that threw before rendering moves every
                                  # clause and looks like a well-reported fault. They break the two
                                  # branches SEPARATELY, one `catch` not being the other:
                                  # `no-worker` fails the LOAD and `worker-refused` makes
                                  # `URL.createObjectURL` THROW. The first is what measured
                                  # Firefox's empty error event (206) rather than trusting it
scripts/serve.py --no-isolation     # omit the headers, to prove a check fails without them
scripts/check.py                    # the suite
scripts/check.py --prove-failure    # invert every expectation; the run MUST report failures
python3 bench/m7-win/drive.py --page m14 --live   # THE WINDOWS 7 DESKTOP, in a real Chrome
                                  # --live is HEADED and waits for you to close the window; it
                                  # binds its own server on a port the OS picks and prints the URL
python3 bench/m14-shell/input-probe.py  # WHICH DOM events CDP input really delivers (279)
scripts/check.py --controls         # what negative controls exist and what each proves
node bench/m7-win/probe.mjs        # M7's window table and one window, under node
node bench/m8-surface/probe.mjs   # M8's surface accounting and the display-list codec
node bench/m12-governor/probe.mjs # M12's accounting, both hysteresis edges, the degrade order
bench/m12-governor/shell.py       # type `winopen -n 4` at a REAL prompt and watch the glass go
scripts/check.py --negative stale-costs  # ...and the world where the governor cannot settle
python3 bench/m12-governor/probe.py --headed  # WHAT the blur budget binds on: area vs passes (266)
python3 bench/m12-governor/probe.py  # ...and headless it REFUSES to conclude, which is the point
scripts/check.py --negative top-first  # the governor degrading from the wrong end of the stack
python3 bench/m11-glass/probe.py  # WHY the glass frame is four strips, as a measurement (255)
python3 bench/m11-glass/probe.py --headed   # ...in the engine gap-04 measured Aero in
bench/m11-glass/shell.py          # `ls /usr/bin` at a REAL prompt on the Aero desktop
bench/m11-glass/scan.py           # WHERE in a caption the glass is clean: one figure per row
bench/m11-glass/drive.py          # M11's page in a real Chrome, with the pixels sampled
bench/m11-glass/drive.py --live   # ...or just the Aero desktop, left open to type into
bench/m11-glass/drive.py --no-blur   # and the four worlds its controls produce: blur(0px),
bench/m11-glass/drive.py --sever     # a wrapper at opacity .99, the glow gone, and no seam
scripts/check.py --negative flat-desk  # constraint 50 as a world: blur(flat) == flat
node bench/m10-data/probe.mjs     # M10's object lifetimes, format refusals and drag edges
bench/m10-data/controls.py        # nine mutations of them, scored on which checks move
bench/m10-data/shell.py           # `files &` and `imgview &` at a REAL prompt, and a REAL drag
bench/m10-data/shell.py --row 2   # ...the SAME gesture with a text file, which must be refused
bench/m10-data/shell.py --clip    # `clip copy` then `v`, which is the route a terminal has
node bench/m9-modal/probe.mjs     # M9's stack, owner chain and blocker walk
bench/m9-modal/controls.py        # five mutations of the modality rules, scored
bench/m9-modal/shell.py           # type `editor` at a REAL prompt and press its X; --clean inverts it
bench/shell-reports/repro.py      # two bugs a reader found by USING the desktop, at a real prompt
scripts/check.py --negative no-mountpoints  # ...and the world where `ls /` prints nothing
bench/m8-surface/controls.py      # five mutations of the accounting, scored on which checks move
bench/m8-surface/probe.py         # WHY the surface is kernel-owned, as a measurement (219)
bench/m7-win/firefox.py --page m8 # M8 in a second engine; read the PNG it writes
bench/m7-win/controls.py          # five mutations of it, scored on which checks move
bench/m7-win/drive.py             # open www/m7.html in a real Chrome and print what it reported
bench/m7-win/drive.py --live      # ...or just the desktop, left open to type into
bench/kernel-churn/probe.py --drop  # the program fetch, dropped at the transport (constraint 212)
node bench/m6-realm/probe.mjs      # M6's lockdown under node, including its refusal path
bench/m6-realm/controls.py          # and three mutations of it, scored on which checks move
bench/m6-realm/csp-probe.py         # WHERE a policy must be delivered, measured not assumed
scripts/serve.py --no-csp           # omit the process realm's policy, to prove a check fails
scripts/fsfuzz.py                   # the fs codecs under Node + 10k torn journals (no browser)
                                  # 151 host tests, 22 of them CROSS-MOUNT SYMLINKS (329):
                                  # real VFS instances and a real mount table, a chain of 40
                                  # crossings resolving and 41 answering ELOOP, a cycle that
                                  # no single filesystem can see, and the WRONG ANSWER the
                                  # design avoids — an absolute target on a mount below `/`
                                  # resolved against that mount's own root
scripts/check.py --only m3          # ...and the same question through real syscalls: m3's
                                  # `crossmount` section, 33 calls from inside a process
scripts/check.py --negative no-cross-mount  # ...and the world constraint 329 recorded, as the
                                  # bytes src/fs/vfs.mjs is served as: 6 red, 54 intact, and
                                  # `ls` through a link answers ENOENT again
scripts/check_links.py              # every path reference in the authored docs resolves
scripts/check_practices.py          # docs/PRACTICES.md can be PRUNED: every rule carries an
                                  # incident and a staleness test
scripts/check_practices.py --prove-failure  # ...and it MUST catch the four bad rules it
                                  # injects, including a reason with no address
scripts/check_pages.py              # node --check over every www/*.html inline module (1 s)
scripts/check_pages.py --prove-failure  # ...and it MUST report the redeclaration it injects
scripts/bidi.py                     # FIREFOX WITH REAL TRUSTED INPUT, over WebDriver BiDi
python3 bench/m14-shell/firefox-drive.py  # CAN A READER OPEN ANYTHING? the launchers, in Firefox
python3 bench/m14-shell/firefox-drive.py --prove-failure  # ...and the world where they cannot
python3 bench/m14-shell/firefox-hover.py  # CAN THE POINTER REACH A THUMBNAIL? the flyout, crossed
python3 bench/m14-shell/firefox-hover.py --prove-failure  # ...with no grace period, it cannot
python3 bench/m14-shell/coreutils.py      # mkdir, rm -r, cp, mv, sort, uniq at a REAL prompt
python3 bench/m17-wheel/probe.py    # WHAT UNIT IS A DRIVEN WHEEL DELTA? four deltas, three ratios
node bench/m17-wheel/probe.mjs      # ...and the clip RESET between batches, under node
python3 bench/m17-wheel/firefox-scroll.py  # DOES THE LIST SCROLL IN FIREFOX? real trusted input
python3 bench/m17-wheel/firefox-scroll.py --prove-failure  # ...and with a zero delta, it must not
python3 bench/m18-keys/firefox-keys.py   # DOES A ROW OPEN AND DOES THE KEYBOARD REACH IT? in Firefox
python3 bench/m18-keys/firefox-keys.py --prove-failure  # ...and with `j` for the arrow, it must not
python3 bench/m18-keys/clickcount.py     # WHICH EVENT CARRIES THE CLICK COUNT? both engines
scripts/check.py --only m18         # M18's 38 expectations. 15 are RED on this tree, on one
                                  # listener — see MILESTONES.md M18
scripts/check.py --negative one-click-opens  # every DOWN record carries a count of 2, so a single
                                  # click activates a row
scripts/check.py --negative no-handler-table # ...and the world with no file association, where
                                  # `files` refuses BY THE ROW'S OWN NAME
scripts/check.py --negative keysym-as-byte   # ...and a keysym packed into the byte field: the
                                  # arrow clauses fall and every BYTE key holds
scripts/check.py --only m19         # M19's 60 expectations over five driven proofs, 20.3 s
python3 bench/m19-advance/probe.py  # CAN A COLUMN BE FITTED FROM A PUBLISHED TABLE? two engines,
                                  # three ratios, 17 sizes. Mono YES to 0.0000 px, proportional NO
                                  # — and the error has one sign, so the sum is an UPPER BOUND
python3 bench/m19-advance/probe.py --prove-failure  # ...four controls, each moving its own clause
python3 bench/m19-hover/probe.py    # WHAT DOES A 500-MOVE HOVER STREAM COST? appended vs replaced,
                                  # into a DRAINING program and a HELD one (constraint 223)
python3 bench/m19-hover/firefox-hover.py  # ...the held pair again, with REAL trusted input
python3 bench/m19-host/drive.py     # the PAGE's half alone: a hover, a leave, a cursor, a refusal
python3 bench/m19-host/drive.py --prove-failure  # ...and the world where the guard is back
python3 bench/m19-page/firefox-m19.py     # www/m19.html in Firefox, through the page's own decoder
python3 bench/m19-details/firefox-details.py  # DOES THE DETAILS VIEW SORT AND LIGHT UP IN FIREFOX?
                                  # on the LANDING page, with real trusted input
python3 bench/m19-details/firefox-details.py --control held-button  # ...and with the button HELD,
                                  # the three hover clauses fire and the three order ones hold
scripts/check.py --negative stable-sort-off   # a tie group that follows the sort's direction
scripts/check.py --negative folders-last      # ...and directories after files
scripts/check.py --negative no-dir-stat       # ...and a folder with no Date cell, because nobody
                                  # paid for the call
scripts/check.py --negative band-from-row     # ...and a press on a row that bands instead of dragging
scripts/check.py --negative no-hover-coalesce # ...and a hover stream APPENDED into a held program
python3 bench/m19a-seed-firefox/firefox-session.py  # CAN A READER CHANGE THINGS, AND DO THE CHANGES
                                  # STAY? the bare URL in Firefox, with real trusted input
python3 bench/m19a-seed-firefox/firefox-session.py --prove-failure  # ...and with the volume taken
                                  # away between the boots, they do not
scripts/check.py --only m19a        # M19a's 44 expectations over five proofs and THREE kernels
                                  # against one volume in one page load
node bench/m19a-seed/probe.mjs      # THE GATE, scored against six mount worlds under plain Node
node bench/m19a-seed/probe.mjs --control  # ...and `!store.readOnly`, which seeds a POPULATED volume
python3 bench/m19a-seed/probe.py    # WHAT DOES COPYING THE BASE COST? phase by phase, in a real
                                  # process against a real OPFS. 208-248 ms with a per-file fsync,
                                  # 131-164 without — and the cost is in the FIRST WRITE, not the open
python3 bench/m19a-seed/probe.py --prove-failure  # ...the UNGATED world, which must succeed
scripts/check.py --negative no-seed          # the world D40 removes: no session tree, so `files`
                                  # falls back to the read-only mount and no verb can run
scripts/check.py --negative reseed-always    # ...and constraint 28's defect restored: a seed on
                                  # every boot, installed over the tree the reader edited
scripts/check.py --negative seed-moves-base  # ...and a seed that MOVES the base instead of copying
scripts/check.py --only m20         # M20's 61 expectations over five driven proofs, 12.7-13.6 s, and
                                  # 30 DRIVEN GESTURES asserted to an exact count
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m20-verbs/probe.mjs
                                  # ...and the six verbs under plain Node: 99 clauses against fakes
                                  # that CLOBBER and refuse exactly as the real thing does
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m20-verbs/probe.mjs --prove-failure
pkill -9 -f "showup-firefox-"           # IN A SEPARATE COMMAND. See the warning below the block
python3 bench/m20-verbs/firefox-verbs.py  # CAN A READER RIGHT-CLICK AND ACTUALLY DO THINGS, AND DO
                                  # THEY STICK? the LANDING page in Firefox with real trusted input:
                                  # New folder from the menu, F2, Delete, then a reload
python3 bench/m20-verbs/firefox-verbs.py --prove-failure  # ...and with the PRIMARY button, no menu
                                  # opens: 4 of 9 clauses fire and 5 stay green
python3 bench/m20-verbs/firefox-verbs.py --help  # ...the five controls `--control` takes. WHAT EACH
                                  # MOVES is `CONTROLS` at the top of that file, not in the usage
scripts/check.py --negative no-menu-guard     # the browser's own context menu, un-prevented: 2 / 59
scripts/check.py --negative silent-dismiss    # ...and Esc swallowed, so a parked program waits for a
                                  # row that is never coming: 3 / 58
scripts/check.py --negative menu-in-surface   # ...and a process drawing its OWN popup into its
                                  # surface, where `overflow: hidden` eats it: 46 / 15, the widest
                                  # control in this suite and honestly so (constraint 308)
scripts/check.py --negative paste-clobbers    # ...and a paste that overwrites instead of refusing
                                  # EEXIST: 4 / 57 on m20, and 4 / 68 on m21, where it reaches a DROP
node bench/m21-bin/probe.mjs        # CAN A DELETE-TO-BIN SURVIVE A TORN JOURNAL? four candidate
                                  # origin stores x both orders, torn at EVERY truncation offset and
                                  # EVERY bit flip: 26,403 cases in 0.54 s. It is why the origin
                                  # record is a SYMLINK (309) and why restore's order is FORCED (310)
node bench/m21-bin/probe.mjs --control  # ...and three control families, including the INVERTED
                                  # listing join, which turns `invisible` from 0 to 1,125
scripts/check.py --only m21         # M21's 72 expectations over four driven proofs, 15.3 s, and 26
                                  # DRIVEN GESTURES asserted to an exact count
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m21-files/probe.mjs
                                  # ...and the Bin, F5 and the drop target against the REAL
                                  # src/fs/vfs.mjs: 87 clauses, no fake to be trusted about
node bench/m21-abi/probe.mjs        # `utimes` and `realpath`, every refusal asserted separately: 34
python3 bench/m21-abi/mutate.py     # ...and two mutants of the ABI self-test that must fire
pkill -9 -f "showup-firefox-"           # IN A SEPARATE COMMAND. See the warning below the block
python3 bench/m21-bin/firefox-bin.py  # IF I DELETE SOMETHING BY MISTAKE, CAN I GET IT BACK? the
                                  # LANDING page in Firefox with real trusted input, and a RELOAD.
                                  # 8 of 9 green today; `binIcon` is RED because `files` has no
                                  # `--bin` — MILESTONES.md §M21 carries the one-line fix
python3 bench/m21-bin/firefox-bin.py --prove-failure  # ...and with Esc instead of Restore, the three
                                  # restore clauses MUST fire
scripts/check.py --negative restore-overwrites # a restore that CLOBBERS the reader's file instead of
                                  # refusing EEXIST by name: 8 / 64
scripts/check.py --negative move-forced-copy  # ...and a drag that always offers COPY: 7 / 65
scripts/check.py --negative stale-listing     # ...and an F5 that serves the rows already in hand —
                                  # `refreshes` still rises, so only the three content clauses turn
python3 bench/m22-switch/probe.py   # WHICH Alt+Tab SUBSTITUTE IS FREE? 25 candidates x 2 engines x
                                  # TWO RUNS, the second with the listener cancelling nothing — which
                                  # is what tells a FREE chord from a BORROWED one (312). 14 qualify
python3 bench/m22-switch/probe.py --prove-failure  # ...and three controls, each moving ONE column:
                                  # nodispatch, nomods, nopreventdefault
python3 bench/m22-switch/probe.py --only alt-backquote,alt-tab  # ...or just the two that decided it
python3 bench/m22-switch/probe.py --headed  # headed FIREFOX agrees with headless on all 25 rows, at
                                  # dpr 2 against dpr 1. HEADED CHROME MEASURES NOTHING — its window
                                  # never takes the OS focus and no key arrives, which the
                                  # reachability gate reports instead of scoring 25 taken chords
pkill -9 -f "showup-firefox-"           # IN A SEPARATE COMMAND. See the warning below the block
python3 bench/m22-switch/firefox-shell.py  # THE WHOLE SHELL IN A SECOND ENGINE: the labels, a pinned
                                  # button, the chord, the save and the tray on the LANDING desktop.
                                  # 29 of 32 green; the three red are the GATE's own — two stale
                                  # KNOWN_RED allowances the run asks to delete, and a
                                  # `defaultPrevented` read downstream of the dispatcher's
                                  # `stopPropagation` (315). MILESTONES.md M22 §What is owed
python3 bench/m22-switch/firefox-shell.py --prove-failure  # ...the save-to-window-fd world, which
                                  # moves EXACTLY ONE clause and leaves all five drawing clauses green
python3 bench/m22-pins/probe.py     # IS A PIN A ROW A PROCESS PUBLISHED, and does it survive a
                                  # reload? 8 clauses on the bare URL. 8 of 8 ok
python3 bench/m22-pins/probe.py --prove-failure  # ...and the same menu dismissed with ESCAPE, which
                                  # is the positive control for the click
python3 bench/m22-band/probe.py     # IS A BUTTON PAST THE 42 px SHRINK FLOOR REACHABLE, and what does
                                  # `band-clips` take away? 13 of 13 ok, and it is why that control
                                  # names the WHEEL clause and not reachability
python3 bench/m22-band/firefox-band.py  # ...and the band in Firefox, where the scrollbar is
                                  # suppressed by a different property
scripts/check.py --only m22         # M22's 73 expectations over five proofs and TWO LOADS of one
                                  # document, 11.6 s, ALL GREEN
scripts/check.py --negative tray-outlives     # a shell that REMEMBERS its tray rows: 3 / 70, and the
                                  # kernel's `win-destroy` clause GREEN beside it (316)
scripts/check.py --negative band-clips        # ...and `overflow: hidden` back on the band: 3 / 70
scripts/check.py --negative save-to-window-fd # ...and the editor telling a reader their file was
                                  # saved when it was not: 5 / 68, every drawing clause GREEN (314)
python3 bench/m23-blit/probe.py     # CAN A PROCESS DECODE AN IMAGE, AND IN WHICH STATE? Parked,
                                  # spinning and awaiting, on a real kernel in M6's stripped realm.
                                  # Only AWAITED settles; 7 cold macrotask turns; pixels exact (318)
python3 bench/m23-blit/probe.py --control-never  # ...and the control that proves the reading can
                                  # tell a settled promise from one that never will
python3 bench/m23-blit/probe.py --no-csp  # ...and the world where `eval` is NOT refused, which is
                                  # what makes "M6 is live in the measured realm" a measurement
python3 bench/m23-blit/firefox-decode.py  # ...the same question in Firefox: exit 4 on DISAGREEMENT,
                                  # because a decode site available in one engine is not one
pkill -9 -f "showup-firefox-"           # IN A SEPARATE COMMAND. See the warning below the block
python3 bench/m23-blit/firefox-views.py  # THE FILE MANAGER IN A SECOND ENGINE: the view button,
                                  # Ctrl+wheel at BOTH edges, a .png and a .rgba at the same
                                  # extent, a type icon for what nothing can decode, search and the
                                  # trail. 7 of 7 on the LANDING page, with real trusted input
python3 bench/m23-blit/firefox-views.py --dpr 2  # ...and at the ratio Firefox does not pick itself,
                                  # through `scripts/bidi.py`'s new `set_dpr` (the ratio SURVIVES a
                                  # navigation, so it is set before the page loads)
python3 bench/m23-page/firefox-blit.py  # DOES THE BLIT LAND IN FIREFOX? the BARE URL, 5 clauses,
                                  # 18 of 18 `files` pixels exact at dpr 1
python3 bench/m23-files/firefox-files.py  # the crumb, the view button and a typed query: 8 of 8
python3 bench/m23-files/probe.py    # THE EXPLORER SURFACE NO REGISTERED CHECK REACHES — four of
                                  # M23's five R-numbers are unreachable from Details BY
                                  # CONSTRUCTION. 17 of 18, EXIT 1: the one red is this probe's own
                                  # aim at a plate-centred blit (MILESTONES.md M23 §What is owed)
python3 bench/m23-files/probe.py --no-thumbs  # CONTROL: the program decodes nothing, and `wanted`
                                  # still counts the candidates — which is what tells this world
                                  # from a mode that has no pictures
node bench/m23-blit/probe.mjs       # `DL_BLIT`'s codec, its five refusals and the payload map under
                                  # node: 53 clauses, exit 1 on any failure
python3 bench/m23-page/drive.py --control no_payloads  # the payload map dropped one layer below the
                                  # renderer, scored against its declared clause set (exit 4 on a
                                  # mismatch, naming what HELD and what it TURNED)
python3 bench/m23-page/drive.py --live  # ...or the BARE URL as a gate: exit 0 only on `phase: live`
                                  # with no thrown module
scripts/check.py --only m23         # M23's 45 expectations over three proofs, 10.1 s, ALL GREEN
scripts/check.py --negative no-payloads   # the renderer never gets the payloads: 6 / 39, and ALL
                                  # SIX ERRNO CLAUSES GREEN — the refusals are the kernel's
scripts/check.py --negative no-refusals   # ...and the six bad calls never made: 9 / 36. The only
                                  # world that can say the errno clauses are coupled to the calls
scripts/check.py --negative whole-payload # ...and a well-formed bitmap where the torn one goes:
                                  # 5 / 40, with the five-distinct-errnos clause still GREEN
scripts/check.py --negative no-thumbs     # ...and `files` decoding nothing: 6 / 39, with R26's
                                  # fallback arithmetic GREEN — a row keeps the icon it would have
                                  # had, which is the whole difference from a blank cell
scripts/check.py --negative blit-unvalidated  # ...and the kernel forwarding bytes `decodeBitmap`
                                  # refuses: 5 / 40. A `repo_fixture`, because there is no cfg key
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m25-arrange/probe.mjs
                                  # ...and the ARRANGED grid under plain node: 37 of 37. A cell
                                  # survives a re-list that renumbers every row, a resize re-flows
                                  # the others around it, and `--arrange` in the `rows` flow is on
                                  # and arranges nothing
pkill -9 -f "showup-firefox-"       # IN A SEPARATE COMMAND. See the warning below the block
python3 bench/m25-grid/firefox-desk.py  # CAN A READER DROP A FILE ON THE DESKTOP AND TIDY AN ICON?
                                  # the LANDING desktop in Firefox, 7 tags. FOUR are `KNOWN_RED`
                                  # today, each with the address of what owes it — a red tag NOT in
                                  # that table is reported as a regression. DELETE the row a slice
                                  # closes; a stale allowance is the defect M22's gate asks to lose
scripts/check.py --only m25          # M25's 33 expectations over three driven proofs, 8.6 s, ALL
                                  # GREEN, and 3 driven gestures asserted to an EXACT count
scripts/check.py --negative arrange-holds-pixel  # constraint 284's defect through the program's own
                                  # `--arrange-loose`: 7 / 26. A loose entry is drawn inside NO
                                  # cell, so the item leaves the layout reading altogether
scripts/check.py --negative tidy-moves-file  # ...and a tidy that MOVED the file: 10 / 23, and the
                                  # clause `the program recorded it as landing nothing` HOLDS — it
                                  # still believes it moved nothing while the file has gone
scripts/check.py --negative leaves-its-tree  # ...and the one control in this suite aimed at the
                                  # HARNESS: the proof KEEPS its fixture in the shared session tree.
                                  # 1 / 32, and the narrowness is the declaration to check first
scripts/check.py --negative arrange-needs-bytes  # M26: the ARRANGEMENT BACK ON THE DATA PATH, so
                                  # an icon with no bytes to offer cannot be moved. 4 / 56 on m14,
                                  # and the narrowness IS the finding — every other drag clause on
                                  # that page drags a `.desktop` file, the one desktop row with
                                  # bytes, so it was green while HALF THE SHIPPED ICONS could not be
                                  # dragged anywhere. `a drag of an icon with no bytes to offer
                                  # opens no drag session` HOLDS, which is what makes the two
                                  # clauses it moves readings of the ARRANGEMENT and not the refusal
python3 bench/m26-desktop/probe.py  # THE BARE URL, LOOKED AT: are the icons PICTURES, is `~` the
                                  # home, does a file touched at a real prompt appear, DOES THE
                                  # WALLPAPER SHOW BETWEEN THE ICONS, does a DRAG of one leave the
                                  # desktop alive, AND DOES THE ICON GO WHERE IT WAS PUT? 15 of 15.
                                  # It exists because the whole suite was green through SEVEN
                                  # defects a reader saw by opening the page (docs/PRACTICES.md P12)
                                  # — and then through an EIGHTH: the icon not moving at all
python3 bench/m26-desktop/probe.py --control no-icon-art  # ...the world M25 shipped: `row.icon`
                                  # resolved and read by nothing, so every mark is a notched page.
                                  # Moves EXACTLY `iconsArePictures` and `iconsDiffer`
python3 bench/m26-desktop/probe.py --control no-dir-poll  # ...and the desktop that notices nothing
                                  # until F5. Moves `touchedFileAppears` AND
                                  # `theArrangementSurvivedARelist`, because the poll is the only
                                  # re-list this probe can drive — `scripts/cdp.py`'s KEYS has no F5
python3 bench/m26-desktop/probe.py --control opaque-paper  # ...and the PROGRAM filling its paper
                                  # over the wallpaper: moves `theDesktopPaintsNoPaper` AND
                                  # `theWallpaperShowsThrough`
python3 bench/m26-desktop/probe.py --control opaque-canvas  # ...and the SKIN's half alone, which
                                  # `getImageData` cannot see: moves `theWallpaperShowsThrough` and
                                  # HOLDS the canvas clause. It is what falsified the first spelling
                                  # of the wallpaper clause — a white sheet reads a WIDER luma
                                  # spread than the gradient it hid (50.0 against 17.8)
python3 bench/m26-desktop/probe.py --control fatal-refusal  # ...and a refused drag writing
                                  # `account.why`, which is the event loop's EXIT condition: the
                                  # desktop process dies on the gesture. Moves FOUR: the two drag
                                  # clauses and both arrangement clauses, which are unmeasurable
                                  # once the process is gone — declared, not tolerated
python3 bench/m26-desktop/probe.py --control arrange-needs-bytes  # ...and the ARRANGEMENT BACK ON
                                  # THE DATA PATH: `arrangeDrop` requires `dragged`, which only a
                                  # PUBLISHED drag sets, so an icon with no bytes cannot be moved.
                                  # Moves EXACTLY the two arrangement clauses and leaves THIRTEEN
                                  # green, which is the shape the defect shipped in
python3 bench/m26-desktop/probe.py --prove-failure  # ...all six at once; exit 0 when the proof
                                  # SUCCEEDED, which is `scripts/check.py`'s own convention
scripts/mkicons.py                  # WRITE THE ELEVEN ICONS. The shapes live in this file and the
                                  # PNGs are its output, because a committed binary has no diff
scripts/mkicons.py --check          # ...and the drift gate: a hand-edited asset exits 1 by name
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m26-rates/probe.mjs
                                  # DOES A RATE COLUMN FIT, AND DOES THE SAMPLING SAY "NOT YET
                                  # MEASURED" WHEN IT IS NOT? 20 clauses against the REAL
                                  # `src/bin/taskmgr.mjs` and `src/kernel/advance.mjs`'s own table.
                                  # It prices the grid in CSS px — the pre-rates gap between `STAT`
                                  # and `CALLS` was 0.02 px and is now 4.66 — and REFUSES the tenth
                                  # column htop's `TIME+`/`CPU%` pair would need: 46.4 px paid out
                                  # of `PROG`, 20 characters of program name instead of 28. It also
                                  # FOUND A DEFECT IN THIS CHANGE: `toFixed(1)` on a percentage is
                                  # unbounded in glyphs, so a fault reading drew nine of them over
                                  # `READ/s` (constraint 334)
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m26-rates/probe.mjs --control
                                  # ...and the NOMINAL DIVISOR in place of the measured one, which
                                  # is constraint 332's defect: the same counter deltas over 4,000 ms
                                  # read 500 calls/s instead of 125. It must move EXACTLY ONE clause
scripts/check.py --negative forget-samples  # ...and the world where `taskmgr` drops the previous
                                  # sample after every read, so every figure cell is the unknown
                                  # mark — the FIRST-SAMPLE PICTURE held permanently. 5 red and 41
                                  # intact on m16, and the PARTITION clause green beside them: a
                                  # table of marks still has no third state and no minus sign
python3 bench/m16-resize/probe.py   # IS A RESIZE GRIP DRIVABLE, and at a dpr the run chose?
scripts/check.py --negative no-clip          # a scrolled row painting over its own header
scripts/check.py --negative unclamped-scroll # ...and a list that scrolls past its end
scripts/check.py --negative no-wheel-coalesce # ...and a wheel stream that laps the event ring
python3 bench/coep-tiles/probe.py   # the worked example: a real harness with a negative control
```

**`serve.py` defaults to the repository root**, resolved from its own path rather than the caller's
cwd, so it works from any directory and `/www/`, `/mockups/` and `/bench/` are all reachable from
one server. That default exists because `www/m0.html` imports `/src/abi.mjs` and `/bench/...` and
cannot be served from `./www`. Dot-prefixed paths 404 and are hidden from listings, since the root
contains `.git`.

`bench/syscall-contention/probe.py` binds its own server on the right root, so it needs none of
this. `www/m0.html` carries a module-graph preflight, so serving it from the wrong root says which
imports 404'd rather than rendering a blank screen.

`python3 -m http.server` **will not work** — it cannot send COOP/COEP, so `SharedArrayBuffer` is
undefined and nothing boots. `www/index.html` gates the desktop behind a preflight that refuses to
proceed and says which capability is missing, which is the only reason that failure reads as a
sentence rather than a blank page.

## When a constraint looks wrong

Measure it. Do not reason it away, and do not assume the number in `docs/CONSTRAINTS.md` is stale
because it is inconvenient.

Every figure there names the harness that produced it, on Chrome 157 / macOS 26.7.2 / Apple M2
Pro / 120 Hz / dpr 2. If your machine differs, say so beside the new number rather than replacing
the old one. If a constraint is genuinely falsified, update it, cite the evidence, and note the
correction — `docs/CONSTRAINTS.md` already carries one 4× arithmetic error that was caught and
fixed that way, and the record of it is more useful than a clean file.

## Scope

Milestone order is risk order: the riskiest assumption is tested first, which is why M0 is one day
and comes before anything else. Do not reorder to get something visible sooner — M4a already
exists for that reason.

Finish a milestone's proof and its negative control before starting the next. A milestone without
a failing-capable check is not done, however much of it is written.

**AND THE LOCAL SERVER IS RESTARTED WHEN A MILESTONE IS CALLED DONE** (`docs/PRACTICES.md` P1), with
the URL reported. A server started mid-session is rooted at the worktree it was launched from and
outlives the session that started it, so after a milestone lands a reader following an old URL is
pointed at a tree nobody is working in. It does NOT make a reader's page current — `scripts/serve.py`
already sends `Cache-Control: no-store` and reads from disk per request, so what goes stale is the
LOADED page, which is P2.

**The practices are reviewed at the same moment**, which is deliberate: a review with its own
schedule is a review that does not happen. The review deletes the rules whose `Stale when:` has
come true, in that change, and records what it deleted.

## Path conventions in the docs

Three kinds of path appear, and telling them apart matters because two of them do not exist in
this repository.

- **`docs/…`, `scripts/…`, `src/…`, `bench/…`, `www/…` in `CLAUDE.md`, `README.md`, `CONTEXT.md`,
  `PLAN.md`, `MILESTONES.md`, `docs/CONSTRAINTS.md`, `docs/ABI.md`, `docs/DECISIONS.md`** — paths
  in *this* repo, written **relative to the repository root** wherever they appear. Some are
  forward references to files a milestone has not created yet, and `MILESTONES.md` records each
  as owed. `scripts/check.py` is no longer one of them — it is the harness, documented above.
- **`../webxp/…`** — the predecessor, a sibling checkout, also
  <https://github.com/nchafy/webxp>. Always written with the prefix in the authored docs.
- **Bare `src/…` or `scripts/…` inside `docs/designs/` and `docs/research/`** — these are
  generated artifacts kept verbatim as evidence, and a bare path in them usually means either a
  webxp file or a file that design proposed and which was never built. **Do not go looking for
  them here.** Resolve against the surrounding text, and prefer the authored docs above as the
  statement of what exists.
