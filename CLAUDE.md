# CLAUDE.md

Guidance for working in this repository. The global rules in `~/.claude/rules/` still apply. This
file adds only what is specific to web-os.

## What this is

A browser-hosted operating system: Windows 7 surface, Linux-shaped runtime. Processes with pids,
a syscall ABI, a POSIX-ish VFS, a real shell.

**The one invariant.** A process reaches the system only through the syscall channel. Not by
convention — by construction. The predecessor (`../webxp`) failed because apps were ES modules
that imported the filesystem directly and each app *was* its window, so nothing was isolated,
killable or backgroundable. Every change here is measured against whether it preserves the
boundary.

## Onboarding

Read in this order. The first four are enough to start work.

| # | File | Read it for |
| --- | --- | --- |
| 1 | `CONTEXT.md` | What a kernel, process and syscall *are*; why a browser makes this hard; what the predecessor got wrong. **Start here even if you know Unix** — §2 and §4 are project-specific. |
| 2 | `docs/CONSTRAINTS.md` | The numbered constraints. **Normative.** Cite by number in code comments and commit messages. |
| 2b | `docs/PRACTICES.md` | How the work is done, as numbered rules, each with its incident and its expiry. **Normative.** `scripts/check_practices.py` lints that shape. |
| 3 | `docs/ABI.md` | The syscall table, the SAB layout, the errno space, fd inheritance, and the five decisions that carry the design. §Two counts reconciles specified against realised. |
| 3b | `docs/PROGRAMS.md` | The same boundary from inside a process: what `env` reaches, why a program is one file, the awaits that never settle, and what a syscall costs. **Read before writing anything in `src/bin/`.** |
| 4 | `MILESTONES.md` | What is done, what is next, the proof and negative control each milestone owes. |
| 5 | `docs/DECISIONS.md` | Each decision, what it rejected, and whether it rests on a measurement or a judgement. **Read before arguing with any of them.** |
| 6 | `PLAN.md` | Why the order is the order; options A/B/C; §10 what is still unknown. |
| 7 | `docs/designs/REVIEW-FINDINGS.md` | Verified critiques. Several are traps already walked into once. |
| 7b | `docs/LEARNING-MODE.md` | Option D: the learning mode and the teaching CPU. Read §2 before writing any view. |
| 8 | `docs/GLOSSARY.md` | Lookup, not prose. Use it as you go. |

Then as needed: `docs/research/gap-04.md` for the measurements everything is sized from,
`docs/research/gap-03.md` for how the ABI was derived, `docs/research/gap-07-fork.md` for why
`fork` is unavailable, `docs/designs/*.md` for the four long-form candidate architectures.

### You are oriented when you can answer these without looking

1. Why must the kernel be a dedicated Worker rather than the main thread? (Two reasons: one is a
   thrown exception, one is a measured latency.)
2. What does a process actually hold, and why nothing else?
3. Why is there no `fork`, and what exactly does a shell lose?
4. What makes per-app-origin isolation and a blocking syscall channel mutually exclusive?
5. What does M6 close, and why is calling it "security" wrong?
6. Why is the OPFS blob directory flat and named by inode?
7. Why can't an Aero glass check use a flat backdrop?
8. What did M0 measure, what did it accept on, and what did it change about the plan?
   (`MILESTONES.md` §M0; one of the three makes the process table's cap advisory.)

The file carrying each answer is in the table above. An answer in the repo that looks wrong goes to
§When a constraint looks wrong. Do not route around it.

### What is where

One line per entry. `MILESTONES.md` carries what each milestone measured; this is only the map.

```
CONTEXT.md        background: OS concepts, browser limits, the other web OSes, webxp
PLAN.md           the three options, the schedule, open gaps
MILESTONES.md     tracker: status, proofs, negative controls, open experiments
CLAUDE.md         this file: working rules for the codebase
README.md         orientation and the one-command start
docs/
  CONSTRAINTS.md  the numbered constraints  ← cite these
  PRACTICES.md    how the work is done, each rule with its incident and its expiry
  PROCEDURES.md   what to do and in what order, per thing added; procedure 9 is the lifecycle
  ABI.md          the syscall table: specified against realised, reconciled in §Two counts
  PROGRAMS.md     the same boundary from inside a process  ← read before writing a program
  DECISIONS.md    decision log with evidence class per decision
  GLOSSARY.md     terms
  LEARNING-MODE.md  option D: learning mode, the teaching CPU, device providers
  designs/        candidate architectures + REVIEW-FINDINGS.md
  research/       raw cited evidence, append-only
scripts/
  serve.py        COOP/COEP static server. --no-isolation to prove a check fails; --name <branch>
                  for a server a human reviews, named for the branch in the host AND the tab
  cdp.py          Chrome DevTools Protocol driver, carried from webxp
  bidi.py         WebDriver BiDi driver: Firefox with real trusted input
  check.py        the harness: one registry, --prove-failure, the negative controls
  check_floors.json  committed min_expectations ratchet. Lowering a floor is a reviewable diff
  check_links.py  every path reference in the authored docs resolves
  check_pages.py  node --check over every www/*.html inline module
  check_modules.py  every module under src/ and www/*.mjs is EVALUATED, not parsed — the gate
                  `node --check` cannot be, since a temporal dead zone is a runtime error (450)
  check_practices.py  docs/PRACTICES.md carries an incident and a staleness test per rule
  fsfuzz.py       the fs codecs under node, plus 10k torn journals. No browser
  mkicons.py      the icon artwork; the PNGs are its output. --check is the drift gate, AND
                  `art_coverage` — the id-to-PNG gate, since the drift half is keyed by NAME
                  and so cannot see a renumber (452)
  mkpdf.py        the shipped sample document; src/share/sample.pdf is its output and `--check` is
                  the drift gate. What the document CONTAINS is part of the measurement, so the
                  figures `bench/pdf/probe.mjs` asserts come from this script and never from a
                  reading taken off the parse
  trimwad.mjs     the shipped Doom WAD; it DERIVES src/share/doom/doom1.wad from Freedoom's
                  IWAD of 27.46 MB, keeping episode one. `--check` is the byte drift gate. `.mjs`
                  in an otherwise all-Python scripts/ because it must agree with the engine
                  about texture recipes, marker runs and sprite frames, and a Python copy would
                  be a second definition of decoders that fail silently (386)
  png.py          band_profile/transition/local_range: how a glass seam is sampled
  publish.py      assemble build/publish: the product is the OS and nothing else
bench/            one directory per milestone, plus `range-optional/`, `shell-landing/`,
                  `surface-pin/`, `theme/`, `boot-screen/` and `coep-tiles/` named by subject. Each
                  holds the probe that ran before its code,
                  its controls and its second-engine gate; `MILESTONES.md` says what each found
mockups/
  milestones.html   what is on screen at each milestone
  learning-mode.html the three learning-page types + the coverage matrix
  shoot.py          renders both and fails on a JS error
src/
  abi.mjs         every integer both sides agree on, and nothing else  ← see below
  fs/             the filesystem codecs, the mount table and the byte ring: pure  ← see below
  kernel/         the only privileged code
    pipe.mjs      the pipe: a kernel-side buffer, and the EOF/EPIPE asymmetry
    pty.mjs       the pty and the line discipline. Ctrl-C lives here, not in the terminal app
    synth.mjs     one adapter for every generated filesystem
    procfs.mjs    /proc, regenerated per read from the live process table — never cached
    devfs.mjs     /dev, and the one renderer /dev/trace and the page both read
    trace.mjs     the syscall trace ring. Reads no clock; see constraint 72
    providers.mjs the provider table as data, and the only place a request URL is built
    advance.mjs   the measured glyph advances, as data and never as a measuring capability
    providerfs.mjs  /usr, mounted atomically over a provider or refused loudly, and `ProviderTree`
                    — the one object that is the reader, the lister AND the writable store (397)
    seed.mjs      the read-only base copied into the writable volume once (D40, 306)
    ramdisk.mjs   an OPFS-shaped device in RAM, and the capability probe that chooses it. A
                  browser whose storage is session-only refuses the sync handle (363); this is
                  what makes that a change of device and not a refused boot (364). It throws
                  DOMExceptions by name because `iocore.errnoOf` switches on `e.name`
    wins.mjs      a window is a file description: the event ring, the owner chain, the destroy
                  cascade, the not-responding detector, and `governBlur`'s admission control
    dataobj.mjs   the typed data object, the one clipboard slot and the one drag session
  libos/          in-process syscall stubs + realm lockdown — the trust boundary
    lockdown.mjs  what a program's realm loses, as data. Fails CLOSED and says why
    std.mjs       userland's conventions: paths, formats, icons, associations, the home
  bin/            the programs in /usr/bin, one file each. `true.mjs` states the program contract
    desktop.mjs   the shell's contents as a process: it publishes the `WITEM_*` rows
    files.mjs     the file manager, and the one icon-grid arithmetic (`FILES_METRICS`)
    pdfview.mjs   a window over `src/views/pdf.mjs`: the page shown, the zoom, the scroll, the
                  rotation, and a status band that COUNTS what the page holds and this program
                  could not draw. The glyphs are the shell's two typefaces and never the
                  document's, there being no path op and no rasterizer — so the band naming what
                  is missing is the feature, not a caveat. `--text` writes the words to stdout,
                  which is the reading no surface is involved in
    color-scheme.mjs  the ONE writer of the appearance setting, and the one broadcaster of it: it
                  writes `~/.config/color-scheme` and then walks `/proc` raising `SIGUSR1`, there
                  being no `kill(-1)` here. Every switch spawns it (449)
    control.mjs   the control panel. Two pages and so a tab strip — the strip arrived with the
                  second page and not before it; a radio mark is two rectangles, there being no
                  path op, and a timing is a DROPDOWN through `win_menu`, there being no text field
                  and no slider — a process may not paint its own popup (308). Arrow keys move a
                  value without opening it, which is the keyboard's only route. It spawns
                  `color-scheme` and `screensaver` and writes nothing itself
    top.mjs       the live sampler, and `makeRates` — the one rate arithmetic
    strace.mjs      M32: a frozen view of a growing trace history, stepped one record at a time.
                  A step is a record, so `stateAt` can say what each process is inside at a step.
                  Stepping costs 0 syscalls; `--learn` adds the lesson band and the census
    doom.mjs      M37: Doom's 1993 renderer. A BSP descent, a solid-range wall clip, visplanes
                  and `COLORMAP` lighting over a real IWAD, drawn through the same four-strip
                  blit `fbtest.mjs` priced. Movement is through the blockmap with Doom's step
                  rule; doors, lifts and switches run; items are collected with Doom's own
                  figures and its own refusals. Controls are `m_misc.c`'s defaults, mouse
                  included (393). Monsters run `p_enemy.c`'s state machine, wake by eye and by
                  ear (445), fire hitscans and real missiles, take damage and die. **A monster is
                  drawn from its live mobj and never from its map entry** — the thing's `x`/`y`
                  never move, so drawing from them pinned an animated copy at every spawn point
                  for the whole milestone and explained three separate reader reports at once
                  (398). `m_menu.c` is §17 — escape pauses and opens a page that PRINTS the
                  bindings and takes a key press into eight of them, and New Game is the restart,
                  `P_SetupLevel` over the renderer `R_Init` already built. **It pauses where
                  vanilla's does not**, because a rebind prompt swallows the next key (454). Still
                  owed: `P_RadiusAttack`, the 967 states of `info.c`, the episode and save pages,
                  and sound output. All of it in `src/doc/doom.txt`
    debugfs.mjs   the filesystem's own structure, from inside: one row per inode and the names
                  that reach it, the blob each one's bytes live in, the mounts as boundaries, and
                  what the superblock and the journal said at mount beside what is true now. Named
                  for ext2's `debugfs(8)`. It reads `/proc/fsstat` and `/proc/mounts` and nothing
                  else, so it holds no privilege `cat` does not
    ln.mjs        a second name for an inode, or a symlink. `SYS_link` had no caller, so every
                  inode had exactly one name and `debugfs`' directory-entries view had nothing
                  to show
    wchan.mjs     who is parked, in which call, and on whom, live. `top` prices cost and `strace`
                  steps a frozen trace; this is the one view that joins both ends of a blocking
                  relationship, through the `pipe:`/`pty:` field `src/kernel/procfs.mjs` publishes
    editor.mjs    a document as a display list, and TWO SURFACED DIALOGS — the close prompt and
                  Save As. Both draw rather than writing bytes: a text pane inside a glass frame is
                  the one window in this shell that does not look like it (396). `win_surface` is a
                  ONE-WAY DOOR, so a `fs.write` left beside a drawing is an -EINVAL nobody reads,
                  and a refusal is a REPLACED `note` rather than a line appended under the field.
                  The Save As type menu's anchor is the one thing surfacing changed about it:
                  `win_menu` takes surface px for a surfaced window and CELLS for a text one (248)
    screensaver.mjs  M38: Mystify, and the X11 division that makes a screen saver an ORDINARY
                  PROCESS. The KERNEL counts idle time — `WinMgr.feed` is the one place input
                  arrives — and publishes it on `/proc/idle`; this polls it and takes a
                  `WROLE_SCREENSAVER` window when the count crosses its own timeout, which stays
                  here because a timeout is a reader's preference and not a fact the two sides must
                  agree on — and so is a SETTING: this program is the one writer and the one
                  broadcaster of `~/.config/screensaver`, `color-scheme`'s shape, and
                  `src/bin/control.mjs` spawns it. 20 s and a 1 s wake grace, by instruction.
                  **`www/shell.mjs`'s `DESKTOP_PROGRAMS` is what RUNS it on the product**, and its
                  absence there was a whole milestone of a feature that did not exist (472).
                  **Waking is a PRESS and never any input** — a mouse pushed across the desk resets
                  the idle clock and leaves the screen dark, which is what `keys` on `/proc/idle`
                  is for — and a press inside the grace is FORGOTTEN rather than queued, or the
                  saver comes down the instant it is up over an event from before it existed.
                  While nothing is blanked it holds NO WINDOW: one small file read a
                  second, and nothing on screen that can be wrong. **An idle clock fed by any
                  syscall cannot work** — the saver's own repaint resets the clock it is waiting on,
                  0 of 1,000 frames (456). **A still pointer is not a reader** (457): a full-screen
                  window appearing under a stationary cursor makes the browser report that cursor
                  again, so counting it has the saver dismiss itself and cycle for ever. Dismissal
                  is the PRESS COUNT rising and never an event this window saw — a key goes to the
                  FOCUSED window, which is whatever the reader was last typing in
    sh.mjs        the shell
  lessons/        M32: the teaching corpus, one file per subject, mounted at `/usr/lessons`.
                  `src/bin/strace.mjs` builds its syscall map from these files' own `calls:`
                  fields, so no program carries a table. A TOP-LEVEL directory and not a `doc/`
                  row, measured: `/usr/doc` means one program's help file with a KEYS block
  share/          the data files /usr/share mounts. M10's proofs need real bytes
  skel/           what a new reader's home starts with, as files
  views/          the readings and the drawing of an observability window, with no process around
                  them: a view parses text, accounts, and returns a display list, issuing no
                  syscall and holding no capability. Two programs import one view — the standalone
                  command and the unified inspector — so a picture has ONE definition and neither
                  owns it. Named in `PROGRAM_IMPORTS`, one file per entry and never a prefix, and
                  preloaded by `src/libos/process.mjs` because `linkProgram` does not recurse into
                  a program's imports (446). Reviewed as untrusted-adjacent, like `libos/`. **Its
                  top level MUST stay frozen tables**: function bodies cost 0.16 ms a process and
                  module-scope work costs 5.60 ms for the same bytes, charged to every process
    seams.mjs     where two sections of one window meet, and what a reader may do to it. One
                  definition for four views: the line, the grab zone wider than the line, a floor
                  under each section, and the stored displacement. `debugfs` declares none — it is
                  one table, and a grip on a one-section window would be a control that does nothing
    pdf.mjs       a PDF, read far enough to put a page on a screen with no glyph outlines: the
                  object model, the filters including its own inflate, the cross-reference table
                  and stream, object streams, the page tree, the fonts and their encodings, the
                  content-stream interpreter, and the layout from points to surface pixels. The
                  one view that is not an observability window, and it is a view for this
                  directory's other property: it holds no capability, so `bench/pdf/probe.mjs`
                  drives all of it under plain node. A parse this size inside `src/bin/pdfview.mjs`
                  would be unreachable from any probe. Its module scope is tables and function
                  declarations only — the Huffman tables are built on first use, in `fixedTables`,
                  and not at load
    columns.mjs   a column boundary, which IS a seam: it declares no drag machinery of its own and
                  builds `seams.mjs`' rows instead. One definition for three views of the boundary,
                  its own grab zone, the character budget a drag leaves a column, and the clip
                  that makes narrowing mean anything. The clipping itself is `src/abi.mjs`'
                  `clipTo` and is not re-implemented here
    scrollbar.mjs a scroll bar's arithmetic: the track, the thumb's length and position, what a
                  drag of the thumb means as an offset, and which part of which bar a point is on.
                  `src/bin/editor.mjs` held it until `src/bin/pdfview.mjs` came to need a thumb —
                  a program may not import another program, so the second window's choice was a
                  copy or a view. It imports NOTHING, not even `/src/abi.mjs`. **What a press on
                  the TRACK means is deliberately not here**: both callers page towards the press
                  by their own viewport through their own clamp, so an `offsetAtTrack` would be a
                  second idea of how far a page is, in the one file that must not hold one
  wm/             userland window manager
    window.mjs    the frame: geometry, clamp, drag, arrow keys, the four glass strips, the eight
                  resize grips, Aero Snap's three thresholds, and `boxForState`
    aero.mjs      every number Windows 7's glass is made of, once, and the derived stylesheet
    terminal.mjs  the terminal widget; it does not echo — constraint 161
    winhost.mjs   the page's half of every window, and the one route from a browser event into a
                  window's event queue
    surface.mjs   the one renderer of a display list. `clientAt` is `pointAt`'s declared inverse
    taskbar.mjs   the Superbar, the start menu, a jump list, the tray, the window menu, the band,
                  and the one capture-phase chord dispatcher
    icons.mjs     one vector drawing per `WICON_*`, with `selfTest` asserting the ABI is covered
    chords.mjs    the substitute-chord table, its measured `BLOCKED` set, and `takeChord`
    touch.mjs     M35: The touchscreen as A DEVICE — one translator from a finger into the gestures
                  this shell already has. A long press IS a right press, a one-finger drag IS a
                  wheel, a tap is left to the browser's own compat mouse events. The layer Linux
                  calls `libinput`, and it invents no event for the toolkit. `TouchTrack` reads NO
                  CLOCK and touches no DOM, so `bench/m35-touch/probe.mjs` scores all five decisions
                  under plain node. The thresholds are CITED, not measured (D48)
    touchpad.mjs  the on-screen CONTROL PAD: keys that STAY DOWN, and several at once — the one
                  thing neither `touch.mjs` nor a phone's own keyboard can give a program, since
                  every gesture that file translates is an INSTANT and a software keyboard has no
                  arrows and sends some characters with no release at all. Four arrows and four
                  NAMED keys, each a `KeyboardEvent.key` the shell's own two translators already
                  answer, so a pad press and a physical key are one record. DOM elements and not
                  canvas regions, because multi-touch is then the pointer events' own. Raised per
                  WINDOW from the window menu, and only on a coarse PRIMARY pointer (482)
www/
  index.html      the landing page: the boot preflight, and then the desktop. It carries no
                  proofs and reads no query string, so the bare URL is the product (283)
  m0.html … m32.html  one proof page per milestone. The bare URL is a live desktop where the page
                  has one; `?proofs=1` is the harness, which stages fixtures and blocks for a
                  driver, so it is the harness's to open (283)
  pagekernel.mjs  the page's half of a kernel, as a module, plus the gesture protocol
  shell.mjs       the one definition of staging the desktop shell: `PROGRAMS` and `DESKTOP_HELP`
                  as frozen data, `stageDesktop` as the order, `requireIsolation` as the gate
  deskgrid.mjs    reads a drawn grid back out of the renderer's own record
```

**`src/abi.mjs` sits outside the three-directory layout deliberately.** The kernel and a process
are its two sides, so it belongs to neither. It holds integers and pure codecs, performs no reads
or writes and closes over no capability, which is why a process may import it. Do not move it under
`kernel/` (a process must not import kernel code) and do not give it behaviour.

**`src/fs/` is pure as a standing constraint, not a style.** The journal replay path is a parser
over possibly-torn bytes. `scripts/fsfuzz.py` runs 10,000 torn journals in about three seconds
because nothing in `src/fs/` touches OPFS, a SAB or a Worker, so **a codec that reaches for storage
inside its parse path breaks that gate**. Every read and write lives at the edges, in
`src/kernel/`.

The predecessor is a sibling checkout at `../webxp`, and also
<https://github.com/nchafy/webxp>. Several milestones port code from it. **If `../webxp` is not
present**, clone it beside this repo — the paths in `MILESTONES.md` assume it. Nothing in this
repo *depends* on it at runtime.

`docs/research/` is **append-only**. If a finding turns out wrong, correct
`docs/CONSTRAINTS.md` and note the correction there; do not quietly edit the research to match.

## Single sources of truth

One fact, one definition. A second copy is how the two drift, so a new call site MUST import the
row below rather than restate it.

| Fact | Its one definition |
| --- | --- |
| Syscall numbers, errnos, SAB offsets, flag bits | `src/abi.mjs`, imported by the kernel and by a process |
| The `filestat`, `statfs`, `dirent`, `termios`, `winsize` and `pollfd` records | `FST_*`, `SFS_*`, `DE_*`/`direntSize`, `TRM_*`, `WS_*`, `PFD_*` and their codecs in `src/abi.mjs` |
| The longest component a name may be | `NAME_MAX` in `src/abi.mjs`. Every `statfs` publishes it; none restates 255 |
| The largest inline payload | `MAX_INLINE` in `src/abi.mjs`. Program read buffers are sized from it, never from 65536 |
| The trace render limit, and what a reader can lose | `TRACE_RENDER_LIMIT` in `src/kernel/devfs.mjs`, **derived from `MAX_INLINE` and `TRACE_ROW_MAX` and never a round number** — any smaller window is a reader's loss and nothing else (352). `/dev/trace` and the page's `trace-read` are one renderer, so one limit, and `www/m32.html` imports it rather than spelling it. N records is N/2 complete calls and not a bound on rows: the window's edge splits pairs, so N records carry between N/2 and N rows. `TRACE_ROW_MAX` is a worst-case row the renderer builds from its own field list, because two derivations that added up field widths were both wrong — `bench/m32-strace/probe.mjs` constructs its own and refuses a narrower kernel bound. Three losses, drawn separately and only when there is one — the ring's `dropped`, a reader's gap between samples that `dropped` cannot see, and a growing history's own trim (352, 353) |
| the durable volume's own state, as a process can read it | `/proc/fsstat`, rendered by `fsstatText` in `src/kernel/procfs.mjs`. The superblock, the journal's verdict and the blob map live in `src/fs/superblock.mjs` and `src/fs/journal.mjs`, and `src/fs/` is pure — so the publishing happens at the kernel edge, by reading `Store`'s own fields, and never by making a codec reach for storage. `fsState()` in `src/kernel/kernel.mjs` is the page's renderer of that same source and this is the process's; neither derives from the other. **Two tenses and the `boot` prefix is the whole rule**: a `boot` key is what this boot found on disk, every other key is now, and `bootinodes`/`inodes` is the pair fsck compares. `groups:` is first and names the halves present, so an absent key is distinguishable from a zero (353, 354). It refuses `store`/`storeWhy` (364) and an fsck problem's paragraph. The blob table's cap is derived from `MAX_INLINE` and a worst-case row, `TRACE_RENDER_LIMIT`'s rule, and is published as `blobslimit` so a reader reads the bound. `src/bin/debugfs.mjs` is the one viewer and `bench/fs-observe/probe.mjs` the gate |
| Where the teaching corpus is, and the syscall-to-lesson map | `LESSON_DIR` + `lessonPathFor` in `src/libos/std.mjs`, with the `lessons/*.txt` rows of `USR_ENTRIES` as the mount. The map is not written anywhere: `src/bin/strace.mjs` builds it at startup from each file's own `calls:` field, so a lesson is a file plus a manifest row and nothing in any program |
| The two honesty axes, and the four verdicts | `VERDICTS` and `HONESTIES` in `src/bin/strace.mjs`, on `STRACE_METRICS`, with each lesson's own `verdict:`/`honesty:` field as the datum. Two axes: `verdict` is about the system (live/partial/inverted/absent), `honesty` about the view (instrumented/emulated/simulated). Both are drawn, so a view cannot present a model as a reading |
| Which call a process is parked in — the wait channel | `syscall:` in `/proc/<pid>/status`, written by `PID_FILES.status` in `src/kernel/procfs.mjs` from `slot.inflight.nr`, and -1 for a process in no call. It is Linux's `/proc/<pid>/wchan` (proc(5), `ps -o wchan`) with a syscall number where Linux has a kernel symbol, there being nowhere else here for a process to wait. `state` reads `running` for everything that is not a zombie, so it is the only field that separates "blocked in `read`" from "has not exited". `src/bin/wchan.mjs` is the view and treats it as authoritative: the trace's enter record is the only route to the call's first argument and is corroborated against this, never trusted beside it |
| Which pipe or pty an fd is on, so two processes can be joined to one | `pipe:` and `pty:` in `/proc/<pid>/fd/<n>`, written by `fdLine` in `src/kernel/procfs.mjs` from `Pipe.id`/`Pty.id` (`src/kernel/pipe.mjs`, `src/kernel/pty.mjs`), monotonic and never reused. Linux's `pipe:[inode]`, which is what `lsof` joins pipe ends by. Without it `kind:` says a process is on a pipe and nothing says which, so a parked reader and a parked writer are two unrelated readings — `--control no-pipe-id` in `bench/wchan/probe.mjs` is that world. It adds no capability: the number is opaque, no call takes it, and every fd row under every pid was already readable. **The direction is `FD_END` in `src/bin/wchan.mjs` and the ABI publishes none**: `F_PIPE_R` and `F_PIPE_W` are separate kinds so the ops table can refuse the wrong verb, and pairing the halves is the view's own reading |
| A window's event queue and its record | `WIN_EVENT_CAP` and `WEV_*` + `encodeWinEvent`/`decodeWinEvent`/`keyBytesOf`/`packKeyBytes` in `src/abi.mjs` |
| A text run in a display list | `DL_TEXT` + `DL_TEXT_DATA`, `DLT_*` and `encodeTextRun`/`textOfOps`/`textOpCount` in `src/abi.mjs`. A header plus continuation records, declared inverses; the kernel validates with the renderer's own codec (293) |
| A display-list op, and how many fit in a call | `DLOP_BYTES`, `DL_*` + `encodeDrawOp`/`decodeDrawOps` and `DL_MAX_OPS` in `src/abi.mjs`. `DL_MAX_OPS` is derived from `MAX_INLINE` |
| The image op, and where its fd is spelled | `DL_BLIT` + `encodeBlit(fd, x, y)`/`blitFdOf(op)` in `src/abi.mjs`, declared inverses, with `EBADMSG` for bytes that contradict their own header. The op names a **data-object fd** (240, 241). **No destination extent**: the payload's `BMP_W`/`BMP_H` fix the size at decode (319). The kernel validates with `decodeBitmap`, never a decoder (317, D42) |
| The `DOBJ_BITMAP` payload's header | `BMP_*` + `encodeBitmap`/`decodeBitmap` in `src/abi.mjs`. `8 + w*h*4` written a second time is the drift |
| A data format, its offer bit and its name | `DOBJ_*` + `fmtBit`/`fmtsOf`/`fmtName` and `DOBJ_FORMATS`/`DOBJ_FMT_ALL` in `src/abi.mjs`. The offer is a bitmask with one definition and three readers |
| What `0xRRGGBBAA` means | `unpackColor` in `src/abi.mjs`, with `cssColor` for a canvas and `pixelColor` for a pixel read back. The two APIs disagree about alpha (224) |
| The surface budget | `SURFACE_BUDGET_PX` and `SURFACE_MAX_PX` in `src/abi.mjs`; the accounting is `WinMgr.surface`/`releaseSurface` in `src/kernel/wins.mjs` |
| Whether a surface's CSS box is pinned to its backing store or stretched to its container | `this.pinned` in `Surface`'s constructor, `src/wm/surface.mjs`, and nowhere else. **MEASURED AND NOT DECLARED**: `win-surface` carries a width and a height and has no field for intent, so the grant is compared to the box AFTER the append — equal (within one device px per axis, a client box being fractional) means 1:1 and the box is pinned; smaller means the stretch IS the picture and `width: 100%` stays. `src/bin/doom.mjs` asks for 320x200 inside a 960x600 window and `src/bin/img.mjs` for a fixed first surface, so a rule that pinned everything draws both small in a corner. The fill is a LIVE BINDING, which is the defect: a resize moves the body's box a frame before the store, and the browser resamples a 1:1 surface in between — 40 of 136 frames of one drag at dpr 2, worst 2.10%, in alternating single frames, a ~30 Hz pulse through every glyph (453). The accounting claim D31 and constraint 49 rest on is strengthened: a pinned box equals its container's at the grant, so only the TRANSIENT changes. `bench/surface-pin/probe.py` is the gate and asserts the three NON-tautological readings — the settled canvas still fills the body, a scaling surface is still stretched, and the rule separates two surfaces in ONE document |
| How a frame of a process's own pixels is cut into payloads | `fbShape(w, h, strips)` in `src/abi.mjs` — strips, rows, bytes, chunks, the append recopy and the syscalls a frame, all derived from `MAX_INLINE` and `BITMAP_HEADER`. In `src/abi.mjs` and not in a program because `src/bin/fbtest.mjs` and `src/bin/doom.mjs` both draw through it and a program may import nothing else. `shapeOf(strips)` in `fbtest.mjs` keeps its own signature over it: the frame is fixed there, and the probe and `www/m33.html` both call it |
| A row's address inside a strip payload | `(y - top)` in `frameToStrips`, `src/bin/doom.mjs` — the row's position WITHIN its strip and never in the frame. A strip is a payload with its own origin, so indexing by the frame row drops every write for strips 1 to 3 past the end of a 50-row buffer: 1 of 4 strips written, measured in both engines. `--negative frame-row-offset` is that world, and `bench/m37-doom/assets.mjs --control strip-row-offset` is the node-side gate, reading each payload back by ALPHA and counting without computing a row address at all — a reader sharing the writer's arithmetic would agree about a frame neither addresses correctly. That control compared an object-valued reading with `!==` at first and so passed over a CORRECT renderer; the reading is a string for that reason |
| The z-order, and who may be raised over whom | `WinMgr.stack` and `blockingFor` in `src/kernel/wins.mjs`. The page renders the order it is sent and decides nothing (226) |
| What a modality means | `WMODAL_*` (scope) and `WMODE_*` (behaviour) in `src/abi.mjs`: two axes, because one cannot tell a tooltip from a save dialog |
| Which bindings a process realm loses | `TARGETS` in `src/libos/lockdown.mjs`. A check enumerates it; `bench/m6-realm/program.mjs` MUST import it |
| The takers of the per-inode lock | `INODE_TAKERS` in `scripts/fsfuzz.py`, linting `src/kernel/store.mjs`: an undeclared taker's `this.withInode(` call fails, as does a declared taker that takes it nowhere. The `withInode` docstring restates the list unlinted — `scripts/fsfuzz.py:141-144` strips comment lines before scanning |
| Where a symlink that leaves its filesystem is continued | `CrossMount` in `src/fs/vfs.mjs` is the signal, `walkCrossings` in `src/fs/mounts.mjs` the loop, `atPath` in `src/kernel/calls.mjs` the only driver (329). A filesystem MUST NOT resolve an absolute symlink target against its own root. The walk is a total function over a path and a table, so it stays in `src/fs/` and inside `scripts/fsfuzz.py`'s gate. **The read-only test is inside the loop.** `rename` and `link` answer -EXDEV, `realpath` under `/tmp` -ENOSYS. The bound is `MAX_LINKS` crossings |
| Where a provider request URL is built, and the provider table | `urlFor` and `PROVIDERS` in `src/kernel/providers.mjs`, and nowhere else |
| What each check asserts, and its negative control | the check's own registration in `scripts/check.py`. Inversion is a per-check `Control.INVERT`, never a tuple beside the checks |
| The expectation floors | `scripts/check_floors.json`; lowering one is a reviewable diff |
| The colour scheme, and every colour a program or the chrome draws with | `SCHEME_*`, `PALETTE`, `PALETTE_ROLES` and `paletteFor` in `src/abi.mjs`. **In the ABI and not in `src/libos/std.mjs`** for one reason: `PROGRAM_IMPORTS` is `["/src/abi.mjs"]`, and every program reads its palette at MODULE scope — its metrics object is frozen at load — so std, which arrives as `env.std` at run time, cannot carry it. It is integers and a pure accessor and so gives the module no behaviour. Ten programs and `src/wm/aero.mjs` bind local names onto it; a local name is an alias, not a copy. **`SCHEME_DEFAULT` is light, by instruction**, and `NO_PREFERENCE` resolves against a `prefersDark` the CALLER reads — `matchMedia` does not exist in a process realm, so a program that answered it itself would resolve every `auto` to light. **The two schemes' key sets, and the lengths of any array role, are asserted equal at module load**: a role present in one scheme and absent from the other is an `undefined` that encodes as 0 and paints TRANSPARENT BLACK — it draws, throws nothing, and is invisible in exactly one scheme. `mockups/theme.html` computes every pair's contrast against the surface it sits on, with the WCAG clause that governs each role as its floor, and `mockups/shoot.py` fails the page when a row drops below it. **A ROLE'S FLOOR IS AGAINST WHAT IT IS DRAWN ON, and `DESKTOP_INK` is the role that says so**: a desktop label sits on the WALLPAPER, which no scheme changes, so it is `#fbfdff` in BOTH schemes and derived from `INK` in neither (448 — the light default shipped near-black names at 3.33 and 1.11 against SC 1.4.3's 4.5, and the near-white before them never cleared it either). The desktop LOSES the cut mark for the same reason and the branch says so: white clears the floor by 0.33 at the wallpaper's lightest stop, so no dim exists there. **`src/bin/doom.mjs` is deliberately outside it**: its picture is the IWAD's own `COLORMAP` and its HUD is Doom's, not this system's |
| What is behind one row of a listing, and so what colour a dog-ear is cut in | `behindRow` in `src/bin/files.mjs`, read by `glyph` through `picture`'s `behind` argument and by `detailRow`/`cellItem` to draw the band itself — one expression, three readers. A notch is a fill of the BACKGROUND over a fill of the foreground, there being no path op, so `surfacePaper()` is right only for a row nothing was drawn under: on a SELECTED row it cut a white square into the icon over the selection's green band, reported by a reader (448). `bench/theme/legibility.py` is the gate and `--control notch-in-the-paper` the world that shipped; `anUnselectedRowStillNotchesInThePaper` must HOLD there, a notch always in the band being the same defect reversed |
| Where the chosen scheme is written, and the grammar of the file | `SCHEME_LEAF`, `SCHEME_MODE`, `SCHEME_MAX`, `parseSchemeText` and `formatSchemeText` in `src/abi.mjs`, with `schemePathFor(dir)` in `src/libos/std.mjs` placing it at `$XDG_CONFIG_HOME/color-scheme` (freedesktop's own `org.freedesktop.appearance color-scheme`, so the name is the spec's and not invented). **The codec is in the ABI and not in std for the reason the palette is**: it has three readers on two sides of the boundary — a program through `std.readScheme`, the KERNEL at boot through `readSchemeSetting`, and the page through the boot report — and `src/abi.mjs` is the one module all three may import. Pure: no read, no write, no capability. `std.readScheme`/`writeScheme` are the program's edge and **both are wrapped in `unInterrupted`** — a read whose own first syscall answers -EINTR because the signal that woke it is still pending reads as "there is no setting", which sent every program to the default, measured (449) |
| Who writes the setting, and who tells a running system about it | `src/bin/color-scheme.mjs`, and nothing else. It writes the file and then walks `/proc` raising `SIGUSR1` at every pid but its own, there being no POSIX `kill(-1)` here — `deliverSignal` takes a pid, a pgid or the caller's group. Every switch SPAWNS it: the tray row's `run` is `[color-scheme, <word>]`, the context menu's is the same, and `src/bin/control.mjs` spawns `--quiet`. **One writer and one broadcaster**, which is why no switch moves its own mark optimistically — the mark moves when the re-read does (449) |
| What the kernel knows about the scheme, and what the page does with it | `readSchemeSetting` + `SETTING_VIEW_ID` in `src/kernel/seed.mjs` — one held read under `store.withInode`, ENOENT silent and every other errno a `why` — published on the `up` post and re-answerable through the read-only `scheme-read` verb in `src/kernel/kernel.mjs`. The page is NOT a process and cannot be signalled, so `www/shell.mjs`'s `schemeState`/`wearScheme`/`watchScheme` poll that verb every `SCHEME_POLL_MS` and call `aero.applyScheme`, which rebinds `src/wm/aero.mjs`'s palette and rewrites every `style#aero-skin`. **A poll and not an event, deliberately**: making the kernel notice a write to one path would be the kernel holding a userland convention. **The verb is read-only** — a `scheme-set` would be a second writer and a second broadcaster of one fact |
| The control panel's pages and rows, and which one a press chose | `CONTROL_METRICS` in `src/bin/control.mjs` — `PAGES` (each with a `slug`, a `kind` and its rows), `CHOICES` (each with its `why`), `SAVER_ROWS` (each with the saver flag it writes and its own list of options), `rowBox`/`rowAtPoint` and `tabBox`/`tabAtPoint` as two pairs of declared inverses, and `valueMenuAt` as the dropdown's anchor, and `MAX_ROWS` derived so a row added to either page makes the window taller rather than being drawn off the bottom. A radio mark is two rectangles, there being no path op. It spawns `/usr/bin/color-scheme` and `/usr/bin/screensaver` and writes nothing itself. **A timing is a DROPDOWN** — a press or Enter raises `win_menu`, the kernel draws the popup from the rows the process hands it and the pick arrives as a `WEV_ITEM`, which is `src/bin/editor.mjs`'s Save As type menu exactly. There is no text field and no slider in the display list, and a process MUST NOT paint its own popup (308); Windows 7's own Screen Saver page offered a dropdown of minutes for the same reason. **Left and Right move the value WITHOUT opening anything**, which is a closed combo box's arrows and the keyboard's whole route — the popup is the page's and takes a pointer. A value off the list is shown as it is and an arrow goes to the option either side of it. **The pick is resolved against the options the kernel was HANDED** and never against the row's current value: `openMenu` carries them, because this program is signalled by every write and a popup can outlive the figure under it. **`valueMenuAt` is DERIVED from the value's own box**, 396's lesson — a popup the kernel draws correctly over the wrong point looks exactly like a popup, and the clause asserting it must compare against `VALUE_X` and `rowBox` rather than against `valueMenuAt` itself, which is a tautology that inverts and fires. **`slug` is a field and not the title lower-cased**: "Screen saver" lower-cases to a two-word `--page` argument a reader has to quote. **`kind` and not a second array of handlers**, so `choose`'s branch lives in one place. **The signal handler calls both re-reads into separate consts** — an `||` short-circuits the second, so one signal would reload one setting. **A press reads `ev.mods` and never `pointerAt(ev).mods`**, which does not exist: `undefined & WPTR_DOWN` is 0, so every press fell through to the hover branch and the panel drew a correct row nothing could choose (449) |
| Every number Aero's glass is made of | `src/wm/aero.mjs` — the three balances, the colorization colour, the blur deviation, the caption and inset metrics, and the stylesheet derived from them. Generated, not a `.css` file: `CAP_H` and `INSET` are `ringArea`'s terms, and there is no build step. The COLOURS of the client area are not here: `.window-body`, `.terminal` and `MARK_INK` read `PALETTE`'s roles, which is the row above |
| A frame's filtered area, and the chrome it is made of | `WIN_CAP_H`, `WIN_INSET` and `blurRingArea`/`blurBoxArea` in `src/abi.mjs` (**D37**). Constraint 49 makes the kernel account the border box. `src/wm/aero.mjs` imports and re-exports them under its stylesheet's names |
| The blur budget, and who is flat | `BLUR_OFF_AT`/`BLUR_ON_AT` in `src/abi.mjs` (two edges, for hysteresis); the accounting and degrade order are `WinMgr.governBlur` in `src/kernel/wins.mjs` (226) |
| How a glass seam is sampled, and what separates a ramp from a step | `band_profile`, `transition` and `local_range` in `scripts/png.py`. `scripts/check.py` asserts with them and `bench/m11-glass/probe.py` chose the threshold with them |
| A preview panel's width, and how many thumbnails fit a row | `THUMB_W`, `THUMB_H` and `THUMBS_PER_ROW` in `src/wm/aero.mjs`, with the panel's `max-width` derived from them (285) |
| The shell's own metrics | `TASKBAR_H`, `TASK_BTN_*`, `ORB`, `ICON_PX`, `ICON_CELL_*`, `THUMB_*` in `src/wm/aero.mjs` — `TASKBAR_H` is the strip `reserve` subtracts |
| The shrink floor a taskbar button stops at, and the chevron's width | `TASK_BTN_MIN_W = 42` and `BAND_CHEV_W = 15` in `src/wm/aero.mjs`, with `.task-btn`'s `min-width` derived from the first. A wheel over the band must carry **deltaX** — `deltaY` moves it 0 px in both engines (`bench/m22-band/probe.py`) |
| An icon's drawing | `src/wm/icons.mjs`, one function per `WICON_*`, with `selfTest` asserting the ABI's table is covered; gradient ids are per-document |
| Aero Snap's three thresholds | `SNAP_ARM_PX`, `SNAP_RELEASE_PX` and `MAX_RELEASE_PX` in `src/wm/window.mjs`, read by `releaseDistance`; the arm and the release are a hysteresis pair (273) |
| What a docked state means as geometry | `Win.boxForState` in `src/wm/window.mjs`. The snap ghost and the layout both read it |
| The work area, and the strip the shell reserved | `WinHost.reserve`/`workArea` in `src/wm/winhost.mjs`; reserving re-clamps every existing frame |
| Where a drop landed, in a window's own unit | `WinHost.#dropPointAt` in `src/wm/winhost.mjs`: surface pixels for a surfaced window, cells for a text one |
| A window's show state and role, and what a published row is | `WST_*`, `WROLE_*`, `WITEM_*`, `WICON_*` + `encodeWinItems`/`decodeWinItems`/`winItemSize` in `src/abi.mjs` |
| Whether a published row is a tray icon or a pinned button | `WITEM_TRAY` + `isTrayRow`/`isPinnedRow` in `src/abi.mjs`, the only readers. The bit is a place and not a kind, and the two are exclusive over all 256 flag words, asserted at module load |
| Which list an activation indexes, and what a dismissal is | `WITEM_CONTEXT` + `itemAt(ev)` in `src/abi.mjs`; `WinMgr.activateItem` in `src/kernel/wins.mjs` is the one place the bit is read. `itemAt` is a signed-field accessor beside `pointerAt` and `wheelAt`: `WEV_ITEM`'s `a` is read with `getUint32`, so `a = -1` arrives as `4294967295` without it (225). **A dismissal is `index < 0`, not `=== -1`** (307) |
| A menu a process raises | `SYS_win_menu` in `src/abi.mjs`, `HANDLERS.win_menu` in `src/kernel/calls.mjs`, `WinMgr.menu` in `src/kernel/wins.mjs`; the row is `win_items`' row, reused verbatim. `x`/`y` are surface px and signed (223). A zero-length region answers -ENOENT and is not a withdrawal. A process MUST NOT draw its own popup — `.window-body` is `overflow: hidden` (308) |
| A data object's lifetime, the clipboard slot and the drag session | `src/kernel/dataobj.mjs`. `WinMgr.pointer` is the one record of whether a button is down; `feed` is the one place a pointer event enters the kernel |
| A window's client box and the ratio that relates it to CSS px | `WEV_CLIENT` + `clientBoxAt`/`dprFixed` and `DPR_FIXED_ONE` in `src/abi.mjs`. The box is device px and the ratio rides the record |
| A wheel's deltas and the point it was aimed at | `WEV_WHEEL` + `wheelAt`/`packWheelPoint` and `WWHEEL_PAGE`/`WWHEEL_COALESCED` in `src/abi.mjs`. Surface px for a surfaced window, cells for a text one (248) — never device px |
| The `mods` bit namespace, as one table | `selfTest` in `src/abi.mjs`, derived from `INTS` by the prefixes `WPTR_`/`WMOD_`/`WWHEEL_` |
| A key that is not bytes | `WKEY_*` (dense 1..`WKEY_MAX`) + `keysymOf` in `src/abi.mjs`, and `KEYSYM_BY_KEY`/`keysymForKey` in `src/wm/winhost.mjs` — `event.key` and never `code` (§Verification). `a == 0` is the discriminator; the spaces are disjoint and exhaustive, asserted both ways in `selfTest` (299). **Enter, Tab and Backspace are bytes** — `bytesForKey` in `src/wm/terminal.mjs` spells them 10, 9 and 127 |
| A click count | `WPTR_CLICK2`/`WPTR_CLICK3` in `src/abi.mjs`, set by `clickBits` in `src/wm/winhost.mjs` on the down record only. The count is the platform's, read off the event that carries it: `pointerdown.detail` is 0 in both engines and only `mousedown` has it (`bench/m18-keys/clickcount.py`, 300) |
| The clip, and who resets it | `DL_CLIP` + `DLC_RESET` in `src/abi.mjs`, applied in `Surface.replay` in `src/wm/surface.mjs`, which MUST reset at the top of every batch. `bench/m17-wheel/probe.mjs` proves the reset exists |
| A leave, and the test that must not swallow it | `WPTR_LEAVE` in `src/abi.mjs`, sent as `mods` exactly that bit by `src/wm/winhost.mjs` and merged by `Window.pushPointer` in `src/kernel/wins.mjs` on full `mods` equality, because a masked test lets a following hover swallow it (304). `a`/`b` are not a position on a leave |
| Whether a buttonless move coalesces | `Window.pushPointer` in `src/kernel/wins.mjs`; `setHoverCoalesce(on)` is the one lever. A merge returns without calling `push`, so `queued` counts records that entered the ring and `coalesced` the offers that did not. 500 appended moves drop 247; tail-replaced drop 0 (`bench/m19-hover/`, 223) |
| A cursor a process asks for | `WIN_SET_CURSOR` + `WCUR_*` (dense 0..`WCUR_MAX`) and `WCUR_CSS` in `src/abi.mjs`; accounting is `WinMgr.setCursor`, rendering is `WinHost.#cursor`, which MUST index `WCUR_CSS[v]`. A number and not a string: `cursor` takes `url(...)`, which is a fetch (305). There is deliberately no `wait` |
| The glyph advances, and the sizes they are priced at | **`src/wm/measure.mjs` measures them in the page at boot, in the engine that will draw them, and `/dev/advance` serves those bytes**; `src/kernel/advance.mjs`'s committed table is the FALLBACK for a boot that could not measure. `TEXT_SIZES`, `ADVANCE_PATH`, `encodeAdvances`/`decodeAdvances`, `advanceWidth`, `advanceKey` and `ADV_CP_MIN`/`ADV_CP_MAX` are in `src/abi.mjs`. The sizes are surface px — `DL_TEXT`'s `a2` — derived from the CSS sizes programs draw at, half-up as `Math.round` is. A size outside the set has no row (302, 303). **One committed table did NOT serve both engines, and that claim was green for as long as it was only tested headless**: in HEADED Firefox the proportional rows are +4.88% to +8.72% wider on the mean and +27.61% on one code point, while the monospace rows agree within 0.21% — which is why a terminal looked right in both engines and a document did not. A program places every run itself, so an under-priced run is DRAWN OVER the one after it: 58.8 px of overrun on one line of `src/bin/mdview.mjs`, reported by a reader. The font string is `fontFor` in `src/wm/surface.mjs`, imported by the measurer so the table and the drawing cannot name two faces. `bench/advance-measured/probe.py` is the gate and **refuses to run headless**, the headless reading being the one that cannot fail |
| The two font stacks | `UI_FAMILY`/`MONO_FAMILY` in `src/abi.mjs`. The renderer and the advance table MUST agree. `bench/m19-advance/probe.py` reads the pair out of the renderer and fails if either stops being a quoted const |
| `src/bin/files.mjs`'s row geometry | `FILES_METRICS` in that file, exported. `rowMid` is what a driver outside the process reads |
| An icon grid — a desktop's and a folder's, which are one grid | `FILES_METRICS` in `src/bin/files.mjs`: `lanesIn`/`gridOf` for the shape, `itemBox`/`itemAtPoint` as declared inverses for the auto layout, and the arranged half — `slotOfCell`/`cellOfSlot`, `cellBox`/`boxOfCell`, `cellKey`, `cellAtPoint`, `nearestFreeCell`, `arrangeCells`, `focusInBox`. **A cell is `{lane, run}`**, `lane` the axis that fills first. **`cellAtPoint` and `itemAtPoint` MUST NOT be merged** (320). **An arrangement is keyed by name and holds a cell** (284, 322). The page-side half is `www/deskgrid.mjs`, once |
| The view modes, the address strip, the search and the thumbnails | `FILES_METRICS` in `src/bin/files.mjs`: `VIEWS` (largest first — the slider's order), `VIEW_BY_ID`, `VIEW_DEFAULT`, `axisOf`, `cellHOf`, `lanesOf`, `contentLength`, `crumbSegments`/`crumbHit` (declared inverses), `searchMatch` and the `SEARCH_*` bounds. **`scroll` is an offset along `axisOf(view)` and not a `y`** — List flows in columns. `HEADER_MID` and `CRUMB_MID` are exported; `VIEW_TOP / 2` is not a point in either band. `CRUMB_H` + `HEAD_H` and `FOOT_H` cost a 1280x760 grid one whole icon row, so a desktop suppresses them. `VIEW_TOP` is a module `const` many geometry call sites read, so the suppression is a process-global default (323) |
| Whether a row's mark is artwork or two rectangles | `ICON_ART_MIN = 48` in `src/bin/files.mjs`, exported on `FILES_METRICS`; `iconOf(row)` is the one expression for which icon a row has. 48 is derived from the view table. A separate test from `view.thumbs`: `DESKTOP_VIEW` declares `thumbs: false` and a 48 px icon |
| A thumbnail's size, its ceilings and its budget | `thumbFit`, `THUMB_MAX_SIDE`, `THUMB_CAP`, `THUMB_SOURCE_MAX`, `THUMB_FORMATS` on `FILES_METRICS`. Every number is derived. A clause reading a blit's pixels back MUST call `thumbFit`: a restated extent is wrong by the ratio off dpr 1 (319) |
| The Details view's columns, in both directions | `COLUMNS` (frozen data) + `columnBoxes(wCss)` and `columnAt(xCss, wCss)` on `FILES_METRICS`. `columnAt` is the declared inverse of `columnBoxes`. `dateText`/`sizeText` are the cell formatters and `UNKNOWN_CELL` the mark for a statted row with a zero stamp |
| Where the Recycle Bin is, and what an origin record is called | `BIN_NAME = "$Recycle.Bin"`, `ORIGIN_SUFFIX = ".origin"`, `binDirIn(home)` and `originRecordOf(payloadPath)` on `FILES_METRICS` in `src/bin/files.mjs`, declared partners. A driver outside the process asks rather than spelling the name |
| What a deleted file's origin record is | a **symlink** whose target is the origin path, beside the payload (309; §Deliberate decisions carries the measurement) |
| Whether a directory changed under a window | `dirSignature`/`markDirStamp`/`pollDir` in `src/bin/files.mjs`; the stamp is taken in `commitRows` and nowhere else. **`{mtimeMs, entries}` and both fields, measured**: `VFS.now()` is `Date.now()`, so a create and an unlink inside one millisecond need the count |
| A path's extension | `extOf` in `src/libos/std.mjs`. Every table keyed by extension asks this one function: `.profile` is a name and not a type |
| Which format a file's bytes are | `FORMAT_BY_EXT` + `formatForPath` in `src/libos/std.mjs`. A userland convention — the kernel knows no names |
| Which program opens a file, and with what argv | `OPENS_FILES` + `openerForPath` in `src/libos/std.mjs`. **The argv is part of the association.** `null` and never a default |
| What marks a file as a shortcut, and how much of one may be read | `DESKTOP_ENTRY_EXT = ".desktop"` and `DESKTOP_ENTRY_MAX = 4096` in `src/libos/std.mjs`, with `parseDesktopEntry` the one parser. **The suffix is the whole test** — an entry has no magic number and a `dirent` carries no type. **It is `Key=Value` under `[Group]` and not RFC822**, so it does not reuse `deb.parseControl`. It returns `null` rather than throwing, and a file over 4 KiB is refused -EFBIG into the same branch |
| Which icon an entry's `Icon=` names | `ICON_BY_NAME` + `iconForName` in `src/libos/std.mjs`. **An unknown name answers `null` and not a guess**; the caller falls back to the path's icon |
| Which PNG an icon id is drawn from | `ICON_ART` + `ICON_ART_DIR = "/usr/icons"` and `iconArtPath(id)` in `src/libos/std.mjs`. **The three tables are gated against each other by `art_coverage` in `scripts/mkicons.py --check`, and nothing gated them for a long time while a comment said one did** (452): `--check`'s drift half iterates leaf NAMES, so a renumber moves no byte and it sees nothing, and `src/wm/icons.mjs`' `selfTest` catches the missing DRAWING but not the missing `ICON_ART` ROW — `iconArtPath` then answers `null` and a row falls back to its path's icon, raising nothing. `ELSEWHERE` is the one exemption, `doom`, and it asserts its owner `scripts/mkdoomicon.mjs` still exists: the kernel carries an icon ID and knows no names (D39). **`scripts/mkicons.py` is the artwork and the PNGs are its output** — `--check` re-renders and compares bytes. `/usr/icons` and not `/usr/share/icons`: a directory under `share/` shifts a listing two pages read by name and by cell index |
| Which icon a file gets, and which a program's button gets | `iconForPath` in `src/libos/std.mjs` (userland's convention) and `ICON_BY_PROG` in `src/wm/taskbar.mjs` (the shell's, for a window publishing no icon of its own) |
| What a new reader's desktop starts with | Two mechanisms; which one a shortcut uses is constraint 328, measured by 329. `SKEL_LINKS` in `src/bin/desktop.mjs` is the locations, as symlinks; `SKEL_DESKTOP_DIR` in `src/libos/std.mjs` plus the `skel/Desktop/*` rows of `USR_ENTRIES` in `src/kernel/providerfs.mjs` is the launchers, as `.desktop` files. A symlink cannot be a manifest row: `synth.mjs`'s `lstat` throws EIO on a link node. **`scripts/check.py`'s `_landing_shortcuts` reads both sets.** **The copy is once and the gate is the `mkdir`**, so a deleted shortcut does not come back (28) |
| Where a window opens when its program has no opinion | `WIN_ORIGIN_X`/`WIN_ORIGIN_Y` in `src/libos/std.mjs`. It is not the top-left corner: that is the desktop's icon column (289). The kernel spreads what comes after by stepping an exact corner collision down-right (`WinMgr.#cascade`, 291) |
| Which programs open a window of their own, and so which ones the start menu lists | `OPENS_OWN_WINDOW` in `src/bin/desktop.mjs` — one set answering both, because an application is what a menu lists. An allowlist: everything else in `/usr/bin` writes to stdout and gets **no row**, reached from a prompt instead, which is what a Linux menu does with a program that ships no desktop entry (290) |
| Which row a published row is an ACTION on | `WIT_OWNER` in `src/abi.mjs`, carried `index + 1` so `0` means none. An owned row is not drawn inline; `openRowActions` in `src/wm/taskbar.mjs` draws it on the owning row's right-click. **It keeps `WITEM_MENU` and MUST NOT take `WITEM_CONTEXT`** — that `where` indexes an open `win_menu`'s rows and not `items`, two lists in the kernel. The pin toggles are the one publisher (460) |
| A whole file's bytes by path | `readFileBytes` in `src/libos/std.mjs` |
| What draws a picture, and what an fd adds to it | `showBytes` against `show` in `src/bin/img.mjs`. `showBytes` is the picture and takes BYTES; `show` is the data object's half — it resolves a format from an fd, reads it out, and calls `showBytes`. **`openFile` calls `showBytes` and never `show`**: the first form made an object out of the file's bytes and read them straight back so that one renderer served three gestures, which silently put `DOBJ_MAX_BYTES` in front of every file a reader could open and answered a 1,435,534 B screenshot with `dataobj_set: EFBIG` (468). One renderer for three gestures was the right instinct and the object was the wrong way to reach it. **A drop that names ONE file whose extension `TAKES` holds is resolved by `openFile`** — a dragged-in picture arrives as `DOBJ_PATHS` and nothing else (469) — and the `TAKES` test is load-bearing: `formatForPath` answers for `.txt` too, so without it a pasted text file was decoded as an image and drew a TEXT icon saying it could not be decoded. **Every branch of both returns a ROW and never an errno**, because `WEV_DROP` writes the drop point onto what came back and a number there faults the process. `TAKES_MASK` is NOT the gate: it is the hover frame's colour, and a host drop raises no `WEV_DRAG_ENTER` at all. `bench/img-formats/bigfile.py` is the gate, with one control per defect |
| One retry on -EINTR | `unInterrupted` in `src/libos/std.mjs`. `-EINTR` is a normal return and not a verdict: a first-syscall -EINTR read as "there is no home directory" sent every shell to the read-only base, measured |
| Where a program lands — the session's own tree | `SEED_DEST` in `src/kernel/seed.mjs` is where the copy lands; `HOME_DIR` in `src/libos/std.mjs` is what userland opens, with `BASE_DIR` the fallback and `sessionDir(env)` the one function that chooses and says `why`. **Two constants that must be equal**, and not an evadable copy: a process may not import kernel code, so the kernel publishes `dest` in the boot report and `www/shell.mjs`'s `seedState` compares them every boot and publishes `drifted`. A drift means every program opens a directory the seed did not create, with an empty window as the only symptom. The kernel also ensures the home on every writable boot (`ensureHome`), with `homeDrift` for it: the seed runs once per volume and the ensure every boot, so a rename can go half-done (306, D40) |
| A rate, and the interval it is per | `makeRates` in `src/bin/top.mjs`. The kernel keeps monotonic counters and the viewer subtracts two readings and divides — `top`'s own arithmetic, and the only one available (332). **The divisor is the measured interval and never `REFRESH_MS`**: the loop refreshes when at least that has passed, so the nominal figure over-reports by exactly the slip, every cell plausible. **The first sample and a backwards counter both answer `UNKNOWN_CELL`, and a measured zero answers `0`** (333) — "idle" and "not yet measured" are two claims, and a reader who cannot tell them apart kills the wrong process |
| The substitute-chord table, and which chords are forbidden | `src/wm/chords.mjs` — `CHORDS`, `BLOCKED` (each with its measured `why`), `SWITCH_NEXT`/`SWITCH_PREV`/`slotChord(n)`, `labelFor`, `chordAt`, `takeChord`. **In `src/wm/` and not `src/abi.mjs`**: a chord is not a fact the kernel and a process must agree on. **The binding is on `code` and never on `key`** (313, §Verification), the opposite of the keysym table's rule, for the opposite reason: a chord is a gesture, a keysym is a character. `takeChord` calls `preventDefault` itself, so the match and the cancel cannot come apart, and `chordAt` matches an exact modifier word. **A label is derived through `labelFor` and never written out**, and `selfTest` refuses to load the module if a bound row collides with a blocked chord or wears its label (312, D41). **The one dispatcher is a capture-phase listener in `src/wm/taskbar.mjs`, and the phase is not a detail** — `src/wm/terminal.mjs` listens deeper and bubble-phase, so a bubble dispatcher sits behind every focused widget and `preventDefault` stops the browser, not the page (315) |
| The apply-then-journal-then-free tail | `journalMeta` in `src/kernel/seed.mjs`, with three callers. `mountOp` in `src/kernel/calls.mjs` keeps its own `op === null` branch and says why: `journalMeta`'s null branch would leave the call pending where this one answers 0 synchronously |
| How a desktop shell is staged, and what is on it | `www/shell.mjs` — `PROGRAMS` and `DESKTOP_HELP` are the data a milestone adds a row to; **`DESKTOP_PROGRAMS` is WHAT THE PRODUCT ACTUALLY STAGES** and `www/index.html` passes it; `stageDesktop` is the order; `requireIsolation`/`isolationFailure` is the one abort gate. **A `PROGRAMS` row is not a running program, and that gap cost a whole milestone** (472): M38 wrote the screen saver, proved it, documented it and gave it a setting, and nothing spawned it on the bare URL — the product ran no saver at any timeout, for ever, with every m38 clause green, because `www/m38.html` spawns its own. **`DESKTOP_PROGRAMS` is deliberately NOT `stageDesktop`'s `programs = ["term"]` default**: the landing page was that default's only caller, so the product's list and the no-argument fallback were one list by accident, and `www/m29.html` still relies on the default. A daemon's row takes `windows: 0` for a third reason beyond the dock's and the desktop's — a saver holds NO window while nothing is blanked, so a `windows: 1` hangs every boot for `STAGE_WAIT_MS` and then throws. The gate is `every program the product stages is running, the screen saver included` in `scripts/checks/landing.py`, read off `report.pids` and required by the harness's own `LANDING_DAEMONS` (`PREFLIGHT_ROWS`' rule — the first form read `DESKTOP_PROGRAMS` and `--negative saver-unstaged` moved the reading and the expectation together). It carries one ordering rule a copy cannot: `term` spawns `sh` by syscall, so a `spawnsChildren` program SHOULD be last. A bad order goes into `report.notes` and the staging proceeds rather than throwing — a guard that refuses a working order is its own defect |
| What the product publishes, and where | `scripts/publish.py` — `PAGE`/`PAGE_AS` (the one document, served at `/`), `TREES`, `PROVIDER_MANIFEST` and `HEADERS_AS`. The deployed site is only the operating system, asserted as 404s by `bench/m30-endpoint/probe.py`. **`PROVIDER_MANIFEST` is derived** from `src/kernel/providerfs.mjs`'s `path:` rows and refuses an empty parse: those rows are fetched at run time and are invisible to a static scan (343). `_headers` is generated from `scripts/serve.py`'s `ISOLATION_HEADERS`, so the deployed origin and the local server cannot disagree about isolation (341) |
| What the deployed origin is | `wrangler.toml` — an assets-only Worker, read from the repository so it is reviewable in a diff. **Two keys are absent on purpose and the reasons live in that file's comments**: `run_worker_first` would stop `_headers` applying and silently drop COOP/COEP, and `not_found_handling = "single-page-application"` would answer 200 with the OS for every repository path (345) |
| The process realm's rule in the deployed `_headers` | `PROCESS_REALM_RULE` in `scripts/publish.py`, derived from `scripts/serve.py`'s `PROCESS_REALM_PREFIX` and `PROCESS_REALM_CSP` — never a literal `/src/libos/*`: a rule matching nothing sends no header and raises nothing, and a `_headers` without the policy leaves a deployed realm's module loader unbounded (346). **The rule must be its own and `/*` must carry no policy** — `connect-src 'none'` reaching `/src/kernel/kernel.mjs` stops the kernel fetching a provider. "It is there" and "it is only there" are two clauses in `bench/m30-endpoint/probe.py`, one control each |
| How many objects a mount reads at once, and how often it retries one | `READ_CONCURRENCY`, `READ_ATTEMPTS` and `RETRY_BASE_MS` in `src/kernel/providerfs.mjs`, with `readRetrying` the one retry loop and `report.retries` the one reading of what it did. Both numbers are derived from constraint 212 rather than chosen: six is HTTP/1.1's per-origin ceiling, and the backoff exists because a refused connection needs its backlog to drain. **The probe retries only `PROBE.UNREACHABLE`** — a provider that has stopped honouring `Range` is not transient, so retrying it would delay a refusal that must be loud (350, 357) |
| Whether a 206 carried the body it promised, and what the page's own origin does when it did not | `servedLengthOf` + `fetchWhole` in `src/kernel/providers.mjs`, read by `probeProvider` and `readRange` — the two places a ranged response is believed. The test is against the response's own `Content-Range` and never against the length asked for: a read of `bytes=0-63` over a 20 B object is correctly answered with 20 B. A missing or unparseable header takes the same branch as a contradicted one, because the probe refuses it and a read that fell through there would be the more permissive of the two over the same bytes. `PROBE.MANGLED` is the recovered verdict and is distinct from `PROBE.SLICED`: one is a reader's browser rewriting a response, the other an origin ignoring `Range`. A recovery pays a second full transfer, so `onMangled` counts it onto `report.mangled` beside `retries` (385) |
| Whether a provider's `Range` may be ignored | `rangeOptional` on a row of `PROVIDERS` in `src/kernel/providers.mjs`, read by `probeProvider` and `readRange` and nowhere else. One row has it — `local`, the page's own origin — and `bench/range-optional/probe.mjs --control remote-declares` is what keeps that true: the clauses holding the remote refusal were assertions over a constant until that control existed. A 200 from a declaring row is `PROBE.SLICED` and never `PROBE.OK`, because `readRange` pays a different price there and a caller that cannot see which world it is in cannot report it (347, D46) |
| Which bytes belong to one build | `BUILD_MANIFEST`, `DIGEST_HEX`, `parseBuildManifest` and `buildKeyFor` in `src/abi.mjs` — the kernel and the page are the two readers — generated by `write_build`/`build_id` in `scripts/publish.py`, which is the only deriver of the id. **`id` is a label and `files` is the check**, and an absent manifest leaves a boot unverified rather than refusing it. `/build.json` is the one file `_headers` sends `no-store` (`BUILD_RULE`). Constraint 359 carries the rest, including the length-only digest test that refused every mount from a correct origin |
| The one reference the product may carry to a file it does not publish | `UNFETCHED` in `scripts/publish.py`. Each row carries a `guard` needle in `src/libos/lockdown.mjs` that must still be present, so the allowance refuses the whole assembly when the capability comes back — an expiry, not a stale `KNOWN_RED` |
| Whether a generated mount accepts a write, and which object stores it | `mut` on a `SynthFS`, supplied by the mount and `null` by default; `ProviderTree` in `src/kernel/providerfs.mjs` is that object for `/usr`, `/etc` and `/bench`, and `providerWritable` in `src/kernel/kernel.mjs` is the one place the flag is decided — `cfg.ephemeral === true || editCap !== null`, the two worlds being a published bundle's RAM tree (397) and a developer tree's edit mode (see the row below). **Writability is the MOUNT's property and never the class's** — `/proc` and `/dev` are the same `SynthFS` and pass nothing, because a write to a filesystem regenerated per read vanishes instantly. **The store MUST be the same object `lookup` and `list` read and nothing can check that**, `lookup` being a closure, so one object is all three roles; `--control store-not-the-reader` is the world where it is not, and every verb succeeds there while no reader ever sees the result. **The flag is `cfg.ephemeral` and NOT `ramMode`**: `ramMode` is also set by a browser that refused the OPFS sync handle (363) and is forced inside the suite by `--negative patched-no-opfs`. `report.mounts.rows[].writable` is the published reading, data for a gate |
| Whether a save inside the OS reaches the file on disk, and what may be written | Edit mode. `EDIT_PREFIX` in `src/abi.mjs` is the one home for the endpoint — `scripts/serve.py` reads it through `abi_const`, so the two languages cannot disagree about a prefix whose mismatch is SILENT (a server answering one the kernel does not probe mounts read-only and loses every save). `probeEdit`/`writeObject` in `src/kernel/providers.mjs` are the kernel half, `ProviderTree.flush` the tree half, and `F_SYNTH`'s `close` row in `src/kernel/files.mjs` the flush point. **`close` and not `write`**: a save is one request there rather than one per buffer, and `FdTable.close` passes the return to `settle`, which parks the caller on a promise as `F_OPFS` already relies on — `write` is deliberately synchronous (397). **The capability is the ORIGIN'S ANSWER and never the reader's choice**, because `check_landing` asserts the landing page carries no query parameter; a published bundle has no `--edit` and 404s, which is also why `EDIT_PROBE_404` sits in `check.py`'s `ALLOWED_404` beside `BUILDCONF_404`. **The allowlist is `publish.py`'s `provider_rows`, imported and not re-parsed** — membership makes traversal a non-question, since no spelling of `..` is a `path:` row. **Refused for a non-`local` provider** (`EDIT_PROVIDER`): `/usr` can mount from a CDN and those bytes did not come from this origin. **A refused flush answers -EIO and leaves the row DIRTY**, so a retry resends rather than reporting a success the disk never saw. `bench/edit-mode/probe.mjs` is the model under plain Node with `control.sh`'s four mutated-module worlds; `bench/edit-mode/drive.py` is the browser half, where a redirection at a real prompt moved the working copy and `--control no-edit` answers `EROFS` instead. Constraint 463 carries why a published bundle cannot write and which refusal is load-bearing |
| Which device the volume is on, and why | `ramMode`/`ramWhy` in `src/kernel/kernel.mjs`, published as `store`/`storeWhy` on `fsState()` and carried to the page by `seedState` in `www/shell.mjs` — the one place the page reads `up.fs`. **Data for a gate and never rendered** (364, by instruction): a desktop on OPFS and a desktop on the ramdisk are the same picture, so a check has no other way to tell them apart. The probe is `syncHandleWorks` in `src/kernel/ramdisk.mjs`, exercised and never inferred from the API's presence. **`cfg.ephemeral` is asked BEFORE the probe** (395), because the probe is the thing that touches OPFS and a build told to forget must not open the volume at all |
| Whether this build's volume survives a reload | `BUILDCONF_AS` + `buildconf_text` in `scripts/publish.py`, read by the block in `www/index.html` that publishes `report.ephemeral` and passes `cfg.ephemeral`. **GENERATED AND NOT IN THE REPOSITORY**, which `_headers` and `/build.json` already show the shape of and which `publish.py`'s byte-for-byte contract forces — a rewritten repository file would break `theServedBytesAreTheRepoBytes`. `GENERATED_AS` is the one list `page_closure` and that clause both read. **The polarity follows from that and is NOT fail-closed**: absent means a developer's tree and persists, present means a published bundle and forgets (395). Two clauses in `bench/m30-endpoint/probe.py`, because the file the origin serves and the device the kernel chose are two readings; `--control omit-buildconf` moves exactly those two |
| Whether a preflight row may refuse the boot | the fourth field of its row in `www/index.html`'s `CHECKS`, and `addRow`'s `required` argument for the three worker-probed rows. `PREFLIGHT_ROWS` in `scripts/check.py` is the harness's own copy and is deliberately not read back from the page — an expectation derived from its subject is one the subject cannot fail — so editing one fails `check_boot` until the other is edited too. Three rows are optional for three unrelated reasons (364) |
| WHAT A FINGER's samples mean, and the numbers it is decided with | `src/wm/touch.mjs` —
`TouchTrack`, `TapCounter`, `LONG_PRESS_MS`, `SLOP_PX`, `DOUBLE_TAP_MS`, `TARGET_MIN_PX`,
`TARGET_MIN_AA_PX`, `wheelDeltaFor`, `isCoarsePrimary`, `screenMustFill`. **In `src/wm/` and not
`src/abi.mjs`**, for
`src/wm/chords.mjs`'s reason: a gesture is not a fact the kernel and a process must agree on, and
the kernel never hears of one — every decision ends in an event DISPATCHED on the page, so a process
gets the record a mouse would have produced off the same line of code. **The thresholds are cited
and NOT measured**, which is the opposite of this repo's default and is right here: GTK's
`gtk-long-press-time` (500 ms) and `gtk-dnd-drag-threshold` (8 px), WCAG 2.2 SC 2.5.5 (44 CSS px)
and SC 2.5.8 (24). A figure measured on this machine would be this machine's reflexes, not a
reader's. **`DOUBLE_TAP_MS` is Windows' own `GetDoubleClickTime()` default of 500**, GTK's 400
and Android's 300 being cited and rejected as too tight for a finger aiming at an icon rather
than a mouse already resting on one; its DISTANCE is `SLOP_PX` and not a second constant,
because Android's double-tap slop IS its touch slop. **The count it produces is a FLOOR under
`clickBits` and never a replacement** (390): Blink publishes a touch-derived click count and
WebKit publishes none, so a shell reading only `event.detail` opened a row on a double tap in
one engine and never in the other — and constraint 300's "the count is the browser's" is a
statement about a MOUSE, which is why it stands unedited beside this. **The two target floors are
separate cited constants with no arithmetic between them**:
the AA one was `TARGET_MIN_PX / 2`, which computes 22 and is UNDER the 24 a comment beside it
claimed it cleared (371). **`isCoarsePrimary` AND `screenMustFill` are two questions and MUST NOT be
merged** — one is about the pointer, one about the work area, and conflating them is a defect both
ways: a tablet wide enough to float windows still needs the long press, and a narrow browser window
on a desktop should get the phone layout and keep its mouse |
| WHERE A FINGER's gesture becomes an event, and where the keyboard goes | `WinHost.#wireTouch`,
`#focusKeyboard` and `#softKeys` in `src/wm/winhost.mjs`, on `win.bodyEl` — **the element the wheel
listener is already on, for the same reason**: it outlives every content mode, so one wiring reaches
a text window and a surfaced one. The strips and the eight grips are SIBLINGS of the body and are
deliberately untouched — a drag and a resize were already `pointerdown` gestures a finger satisfies,
once `touch-action: none` stops the browser taking the stream away (2 px against 150 px, measured —
365). **The caption is A sibling too and is NOT untouched, and that asymmetry is the finding**: a
drag it already had, but a hold reached NOTHING, so the window menu was the one gesture a
touchscreen could not make — and the taskbar's jump list was the same shape one level out, on chrome
that is not a window at all. `wireLongPress` in `src/wm/touch.mjs` is the wiring for both
(`WinHost.#create` for the caption, `Taskbar`'s button for the list), and it carries the
caption's DOUBLE tap too — maximize and restore is bound to `dblclick`, which WebKit does not
synthesise from touch, so it is dispatched here and the engine's own is swallowed beside it
(390), and it dispatches on the
element so each menu keeps one definition — `pointerdown`+`pointerup` and NO `mousedown`, because
both readers key on the first and a real right press delivers both for one gesture (279). **The
decision is shared and the wiring is NOT**: `TouchTrack` says what a hold is, while a body
dispatches at a viewport point through `elementFromPoint` and chrome dispatches on itself — merging
them needs a parameter that tells the cases apart (373). **`TouchTrack.end` RE-Tests the threshold
itself**, so `tick` is an optimisation: reading only the mark made a hold a right press only if a
`setTimeout` had run, and this OS's main thread takes long tasks by construction. A browser could
never show it — `probe.mjs`'s synchronous double did, at once (374). **The events are dispatched and
the records are NOT built by hand**, so there is no second definition of what a press is; the price
is `isTrusted: false`, counted in `stats.touchPresses`/`touchMenus`/`touchWheels`/`touchSuppressed`
rather than hidden, and **a clause about a MOUSE must read `rightPresses` MINUS `touchMenus`**
(367). `#focusKeyboard` is asked per focus and never cached, because `matchMedia` at construction
time says nothing about a reader who later docks a keyboard (370) |
| What one key press asked for, and what a mouse sample means | `DEFAULT_BINDS`, `MODIFIER_ACTIONS`/`WEAPON_ACTIONS`, `intentFor`, `pointerIntent` and `applyMotion` in `src/bin/doom.mjs`, with `DOOM_FORWARD`/`DOOM_SIDE`/`DOOM_TURN` as Doom's own `g_game.c` tables and `RUN_SCALE` derived from them — never a second constant, which is how the two stop being Doom's ratio. **A modifier needs no key release** and so is exact over an ABI that carries none (393): `WMOD_SHIFT` and `WMOD_ALT` ride the `mods` word of the event they modify, and `run: []` was bound to nothing for a milestone. **EVERY row is rebindable now and a row carries one of TWO spellings** — a modifier read off `mods`, or an ordinary key `holds` tracks — which `isModToken` tells apart and `modifierOn` is the one reader of (456). `WEAPON_KEYS` is gone: the digits were a second table `actionFor` consulted first, so a rebound slot printed on the page and selected the old gun. **Alt REPLACES the turn rather than modifying it**, so the substitution is `intentFor`'s and not `applyAction`'s. `applyAction` and `applyMotion` MUST NOT be merged: one is a tic of a named direction and the other an arbitrary vector, and a merge needs a parameter telling the cases apart. Fire cannot be Doom's right Ctrl — the keysym table has no row for a bare modifier — so it is labelled, not quietly rebound |
| What a key is CALLED, wherever a binding is written down | `tokenOf` in `src/bin/doom.mjs`, with `KEY_TOKENS` and `ARROW_TOKENS` as its range and `keyLabel` as what a reader reads. **ONE NAMESPACE, because a rebind has to write something**: the ABI delivers two disjoint kinds of key — a character in `a`/`b` or a `WKEY_*` keysym in `c` — and the old `KEYMAP` held characters with the arrows in a second object beside it, so `forward` could be bound to `w` and never to Up (454). A letter is LOWER-CASED, because a scancode has no case and `"w"`/`"W"` were two entries for one key. `validToken` is the same range stated for the config file, so a hand-edited row is refused rather than read as a key that can never match. What it cannot reach: `,` and `<` are one physical key and two characters, which needs `KeyboardEvent.code` — off this path by constraint 313 |
| Doom's menu, and every page of it | `MENUS` + `menuResponder`/`drawMenu` in `src/bin/doom.mjs` §17, from `m_menu.c`. `status` is vanilla's own and carries how the cursor moves — 1 acts, 2 takes the arrows, `-1` is skipped — which is what lets the controls page print `RUN  SHIFT` without offering to rebind a modifier whose press it could never read (393). **`took` is the return value and it is load-bearing**: `D_ProcessEvents` does `if (M_Responder(ev)) continue;`, so a key the menu took MUST NOT also reach `handleKey`. **Every WORD is `hu_font` through `writeText`**, not a patch per item, because `SETUP.EXE` held the key bindings and shipped no artwork for them; only the title, the cursor and the slider are patches, and `scripts/trimwad.mjs` carries those seven lumps BY NAME (454). **It pauses, and vanilla does not** — and opening it must drop every held direction, which the pause itself hides |
| Whether a level has ENDED, and what the screen between two levels says | `world.exitRequested` in `src/bin/doom.mjs` is the flag, written by `fireLine`'s exit verb and by §13's finale floor; **the loop's `if (wi === null && world.exitRequested)` gate is its ONE reader**, and before 473 it had none at all — three mentions in the repository, every one a write, so the exit switch set a string into a property and the level went on for ever, at every skill, on every map, with nothing raised anywhere. A flag nobody reads is not an error, which is why no probe saw it: `specials.mjs` asserted the line FIRES, and it did. §18 is `wi_stuff.c` — `startIntermission`/`tickIntermission`/`drawIntermission`, with `PAR_TIMES` from `g_game.c`'s `pars[1]`, `LEVEL_NODES` from `lnodes[0]` and `WI_ANIMS` from `epsd0animinfo`, all transcribed because a par time and a position on a picture are not derivable from anything. **The switch is the other half and it is TWO statements**: `P_UseSpecialLine` case 11 is `P_ChangeSwitchTexture(line, 0)` then `G_ExitLevel()`, and this port had only the second — the exit branch returns before every `pressSwitch` call site, so the one switch at the end of every map never looked pressed, and because the row is `once` the press was consumed and every later press answered `spent`. Ten lines move, measured and not nine: E1M7's 1436 is an exit the mapper placed already showing `SW2PIPE`, and `SWITCH_OF` is built both ways so it un-presses. **The denominators are the subtle half**: KILLS counts `world.mobjs` — the list the SKILL spawned — and not `level.things`, and ITEMS counts the nine `PICKUPS` rows carrying `countItem` (`MF_COUNTITEM`: the two bonuses, the soulsphere, the six powerups) and nothing else, because a wrong denominator is a number, in range, and plausible. **`restartAt(want, toMap)` is one setup path for two callers**, §17's New Game and §18's advance, `P_SetupLevel` being one call in vanilla for both. 33 of the 64 carried `WI*` lumps DRAW NOTHING — Freedoom ships the splat, both pointer frames and all thirty animation frames as 1x1 patches with no opaque pixel — so the world map carries no marks and `scripts/trimwad.mjs` counts them on every run rather than letting the refusal pass over them silently. **KILLS counts `MF_COUNTKILL` and not the list**: `spawnMobjs` spawns everything with a `MONSTERS` row and the exploding BARREL has one, so `world.mobjs.length` answered 51 on E1M1 against 29 monsters and 22 barrels (E1M3 110/97/13, E1M7 225/209/16) — the `countItem` defect arriving on the kills half of the same screen, and `stats.killed` was wrong the same way, so `killCount` is `player->killcount` and `stats.killed` keeps meaning every mobj that died. **An advance is `G_PlayerFinishLevel` and NOT `PST_REBORN`** — it clears `powers` and `cards` and nothing else, so `carryPlayerInto` is the one difference between `restartAt`'s two callers and a bare `spawnPlayer` took the arsenal with it. **The gameaction pass is at the TOP of the loop**, because `D_DoomLoop` runs `TryRunTics()` then `D_Display` and handles the action next iteration: below the event poll the press and the state change land in one iteration and the flipped switch is drawn ZERO times, which made the texture fix real only one layer below the reader. The stat rows are `(3 * WINUM0.h) / 2` = 22 and not `WI_SPACINGY`'s 33, which is the net-game table's pitch; `WISUCKS` is placed at its own width; the first colon is unconditional (`div==60 || t/div`), so a 30-second par reads ":30". `bench/m37-doom/intermission.mjs` is the gate, 27 clauses and eleven controls, driving `run(env)` over a WAD fixture whose E1M1 start is moved 20 units in front of line 407 with a shotgun on top of it — every exit in the episode is 653+ units from its map's start, so a scripted walk would test the collision code with the intermission as a bystander, and **a fixture must set a thing's FLAGS and not only its position**: all four of E1M1's shotguns carry `MTF_NOTSINGLE` or the easy bit alone, so none spawns at the default skill in single player |
| Which way a monster turns to chase | `newChaseDir` in `src/bin/doom.mjs`, with `DIRS`, `OPPOSITE_DIR`, `DIAG_DIR`, `CHASE_DEAD_ZONE` and `CHASE_SWAP_ROLL` beside it, from `P_NewChaseDir` (`p_enemy.c:363-489`). `DIRS`' indices ARE `dirtype_t`'s, which is what lets `opposite[]` and `diags[]` be transcribed as tables rather than rewritten as arithmetic. **The turnaround is refused at every step and taken only as the last resort** (440): the port chose by nearest angle instead and reversed on 339 of 530 direction changes against 59 of 539. **`OPPOSITE_DIR` is kept as the table even though it is `(d + 4) % 8`**, because `OPPOSITE_DIR[DI_NODIR]` must answer `DI_NODIR` and an arithmetic form invites that row away. **The `||` in the swap test keeps the original's operand order**, the roll first, so a tall approach still consumes it; reordering changes no direction and desynchronises every later `P_Random` in the game. `P_TryWalk` sets `movedir` BEFORE it steps, so the angle is taken only if a direction survived — `P_Move`'s special branch clears it and returns true |
| How one column of the frame is divided, and who owns each row of it | `cTop`/`cBot`, `bTopY`/`bBotY`, `markCeil`/`markFloor` and the two clip advances in `addSeg`, `src/bin/doom.mjs`, from `R_StoreWallRange` and `R_RenderSegLoop` (`r_segs.c`). **Three ranges that meet exactly**: the ceiling span `[ceilClip + 1, cTop - 1]`, the wall `[cTop, cBot]` and the floor span `[cBot + 1, floorClip - 1]`, which is why the TOP of a region ceils and its BOTTOM floors — rounding both leaves rows nobody owns, and marking the floor from `cBot` gives the flat the row the wall drew. **A seg that marks a plane MUST then advance the clip over the wall it revealed**, `yTop - 1`/`yBot + 1`, whether or not it drew a step: advancing it only where the BACK sector's heights land inside the opening left every seg behind marking from the same stale row, and the plane pass runs after every wall, so the farthest sector's ceiling was painted over the nearest walls (467). **`markCeil`/`markFloor` are `markceiling`/`markfloor` and not "does the plane exist"** — a line between two sectors agreeing in height, flat and light reveals nothing and marks nothing. The reading is `planeOverwrites`, counted at the WRITE in the plane pass, because the frame stays FULL in the broken world and `unwrittenPixels` reads 0 in both; `bench/m37-doom/assets.mjs` carries four controls over it, one per half of the invariant |
| Where a wall texture's row 0 hangs | the four `pegTop` expressions in `addSeg`, `src/bin/doom.mjs`, from `R_StoreWallRange`'s `rw_midtexturemid`/`rw_toptexturemid`/`rw_bottomtexturemid` (`r_segs.c:586-612`). Each is a world height, the height the texture's own row 0 sits at, and `side.yOff` is added to all four as a shift of the whole run. **`ML_DONTPEGTOP` and `ML_DONTPEGBOTTOM` are not symmetric and that asymmetry is the whole trap**: an unpegged UPPER hangs by its bottom edge, so its anchor carries `+ upTex.h`, while an unpegged LOWER hangs from the back floor and carries no height at all — the port wrote both without the height and only one of them was wrong (464). The reading is `upperFootOffBottom`, taken off the drawn column's own `vStart`/`vStep` rather than off `pegTop`, because the band is drawn, filled and counted identically in both worlds and only *which rows* of the texture are in it differs |
| How bright one wall is | `wallLightRow` in `src/bin/doom.mjs` for a wall column, a masked middle texture, a sprite and the gun; `planeLightRow` for a floor or ceiling. Two tables and not one, from `R_InitLightTables`: a wall's brightness follows its on-screen SCALE and a plane's the DISTANCE of the scanline, and one for both makes a floor and the wall standing on it disagree along the join. **`bump` is Doom's fake contrast and is a light LEVEL, not a colormap row** — a seg whose vertices share a `y` is one level darker and one whose vertices share an `x` one brighter (`r_segs.c:566-578`), the clamp is on the level so a sector at 0 cannot be darkened further, and the seg's own vertices are what vanilla reads. It is the only cue separating two perpendicular walls of one texture at one sector light, and this port had none of it for a milestone (465). A sprite and the gun take no bump, which is vanilla's `spritelights` |
| Which rows of the frame the world is shown in, and the row the horizon sits on | `VIEW_H` and `CENTER_Y = VIEW_H / 2` in `src/bin/doom.mjs` §4, with `ST_Y = VIEW_H` in §13 derived from it. The frame is `H` rows and the bar is painted over the bottom `H - VIEW_H` rather than the view being shrunk — a cost §13 states, and those rows are still DRAWN, which is what keeps every pixel written for a probe that renders with no player. **The horizon was never part of that cost**: `centery` is `viewheight / 2`, so at `H / 2` the eye line sat 16 rows below the middle of the visible rows and the view was biased a sixth of its height upward (466). The two MUST name one boundary, which is why `ST_Y` is derived and not written twice. `HALF_H` stays for what is about the frame rather than the world — §17's menu centres text on a 200-row screen. `SKY_TEXTUREMID` rides the same line: the sky's own row 100 sits on the eye line, so a sky indexed by the raw screen row is right only while `centery` is 100. The reading is `floorTopRow`/`ceilBottomRow`, taken off painted plane pixels |
| What collecting a thing does | `PICKUPS` + `collect`/`touchThings` and `CLIP_AMMO`/`MAX_AMMO`/`ammoCeiling` in `src/bin/doom.mjs`, from `p_inter.c`'s `P_TouchSpecialThing`. `THING_SPRITES` says WHICH things are collectable and this says what each is for. **A refusal is correct and is counted apart**: Doom leaves an item that would give nothing on the floor, so `pickupsRefused` is not a failure count, and an engine that always collects is identical on the first touch and strips the level. **A collected thing is marked on the thing OBJECT** — `placeThings` binned those objects by sector at load, so there is no second table keyed by index |
| The editor's two dialogs — their boxes, rows, buttons and the type menu's anchor | `EDITOR_METRICS` in `src/bin/editor.mjs`. The close prompt is `ASK_*` + `askButtonBoxes`/`buttonAt` (declared inverses); Save As is `SA_*` + `saveAsBoxes`/`inBox` and `saveAsButtonBoxes`. **One layout for both button rows** — `buttonRowBoxes` over two lists, because the footer, the gap and the padding are the same picture in both windows. **The type menu's point is DERIVED from `saveAsBoxes` and never declared beside the drawing**: it is the type field's own bottom-left corner, so moving the row moves the popup, and nothing raises when it is wrong — the kernel opens a correct popup over the name a reader is typing (`--control anchor-on-the-name-row`). **A run is cut by `fitMono` BEFORE it is encoded**, because `DLT_ELLIPSIS` is documented in `src/abi.mjs` and implemented in no renderer — `src/wm/surface.mjs` reads `a5` only as a line width (396) |
| What a seam is, and how far it may be dragged | `src/views/seams.mjs` — `SEAM_W`, `SEAM_GRAB`, `SEAM_FLOOR`, `SEAM_INK`, `seamFrame`, `seamAt`, `seamOffsetFor`, `seamOps`, `seamPressVerb`, `applySeamVerb`, `SEAM_SEED`, `SEAM_OPS_EACH`. Each view declares only a frozen table of rows — `{id, axis, of, lo?, hi?, span?}` — and reads the resolved frame for its geometry, its hit test and its drawing, so the hairline a reader grabs and the sections it divides cannot come apart. **What is stored is a DISPLACEMENT and not a position**: every view derives its dividers from the window's own size, so a stored position freezes one — a window widened by 400 px leaves the pane where it was and gives the whole gain to the table, which is `--control absolute-position`. **The line and the grab zone are two constants and MUST NOT be merged**: a hairline is right because the sections' own paper already reads as a division, and a one-pixel target is not hittable. **A seam reaches only the section it divides** (`span`), measured — without it a press at x = 10 on the census seam's own y re-divided a column the reader was not pointing at. **The grab is STICKY and only a release ends it**: the zone is 8 px and a sample arrives per frame, so a seam that moved only under the pointer stops dead under a normal drag — which is why `src/bin/inspect.mjs` forwards a buttonless pointer record at all. `wchan`'s seam is the one that reads content: undragged it floats up to meet a short list, and once dragged the float stops, because otherwise a process parking would move a divider just placed and a drag on a short list would do nothing. `bench/seams/probe.mjs` is the gate, with six controls; `bench/inspect/probe.py`'s `aDragOnTheSeamMovesBothSections` is the one real pointer |
| What a column boundary is, and what a drag leaves a cell | `src/views/columns.mjs` — `COL_MIN_CHARS`, `COL_MIN_GAP`, `COL_GRAB_MIN`, `COL_SIZE_MAX`, `colInk`, `colChars`, `anchorOf`, `colSeams`, `colFrame`, `colCell`, `COL_SEED`. **A boundary IS a seam** — it declares no drag machinery and builds `src/views/seams.mjs`' rows, so the hairline and the grid cannot come apart. **The boundary is the anchor of the column to its RIGHT**: dragging it moves that column and re-prices the room of the one to its left, and nothing else in the table moves. **Keyed by head and never by index** — `timedOnly`/`dropWhenUniform` make the column set dynamic, so an offset keyed by position follows whichever column took the slot (284's lesson). **`fromRight` is an anchor and not an alignment**: `src/views/strace.mjs`' `RESULT` is `fromRight: 86, right: false`, so a boundary keyed off `right` sits on the wrong side of its own text. **A boundary IS the table's right edge for the last column, and `colSeams` declares none for it** — that edge is the section seam's line, and `syscount`'s `col:TIMED` came out 5 px from its `pane` seam, drawn and grabbable nowhere. **Four of the six tables end at `fromRight: 0`**, so there is no slack to reflow into and a narrowed column must CLIP; clipping is therefore what the drag is for. The exceptions are `debugfs`' `NAME_COLUMNS` and `BLOB_COLUMNS`, whose last column is `NAMES` anchored by `x` with `max: NAME_MAX` — this row read "every table" until the tables were counted, and a model justified by the absence of slack was being justified over four of them. **Not every column draws at its declared `max`**: `strace` declares more characters than its width holds, so `SEQ` draws 8 of 10 at every width and the claim that widening reveals nothing was false for that view.  **Each boundary gets its OWN grab zone** — half the distance to its nearer neighbour, floored at `COL_GRAB_MIN` — because two boundaries can sit 10 px apart and `seamAt` answers the first zone that holds the point, leaving the second drawn and grabbable nowhere. **`COL_MIN_CHARS` is derived from `CLIP_MARK` and not chosen**: a cell at exactly the mark's width is cut UNMARKED, which is the one reading a resizable column must never produce. **A bound reserves the OTHER column's ink in its own gap, and the pair is not symmetric** (`reserved`): the near bound protects the column before the boundary and the intruder is the boundary's own, the far bound protects the boundary's own and the intruder is the one after it. Without it a bound floors the distance between two ANCHORS and not the room a column gets — measured through the real `syscount` at its real 674 px width, `col:CALLS` declared `lo: 40` and at 48 `CALL` drew NOTHING, no head and no cells, 26 rows of table gone at a position the module called legal. `--control anchor-gap-only` is that world. **A boundary whose bounds collapse onto its anchor cannot be dragged, and that is a true statement about the table**: `strace`'s `col:SEQ` has `STEP` right-aligned 56 px to its left and declares 10 characters, which is 78 px of ink, so its own declared width does not fit its gap. `bench/columns/probe.mjs` is the gate with nine controls, `bench/seams/probe.mjs` scores the per-view wiring, and `bench/inspect/probe.py`'s `aDragOnAColumnBoundaryNarrowsThatColumn` is the one real pointer — the browser clause that found both, over a tree where every node clause was green |
| What marks a cell as shorter than its value | `CLIP_MARK` + `clipTo` in `src/abi.mjs`, the one clipper and the one mark. **Three ASCII dots and not `…`**: `advanceWidth` prices printable ASCII, so an ellipsis character has no advance and cannot be priced by any caller measuring the result. It exists because `DLT_ELLIPSIS` is declared and implemented by NOTHING (355) — a run carrying the flag is bounded by nothing and overruns its neighbour in silence. `CLIP_MARK.length` is the budget a marked cut needs, the width the content gives up and the threshold under which a cut goes unmarked, and spelling it `3` in those three places is the drift. In `src/abi.mjs` and not in a view because `src/views/syscount.mjs` and `src/views/strace.mjs` are both readers, and it is the only module both may import. `src/views/wchan.mjs` carried a verbatim copy with a docstring that claimed the measurement rather than citing it |
| How long since a reader did anything, how many times they have, and how many of those were PRESSES | `WinMgr.lastInputAt`/`inputs`/`keys` + `noteInput`/`#readerPressed`/`idleMs`/`idleReport` in `src/kernel/wins.mjs`, reset from **`feed` and nowhere else** — the one place an input event enters the kernel, which is `WinMgr.pointer`'s reason and X11's (the server counts, because the server sees every event). **Never from a syscall** (456): a saver repaints every frame through `win_draw`, so a clock fed that way is moved by the saver's own drawing and the saver survives 0 of 1,000 frames. **`lastInputAt === 0` means no input has EVER arrived**, and `idleMs()` then answers `K.now()` — `performance.now()` in the kernel worker, so it IS the time since the kernel came up, with no boot stamp needed to say it; `inputs: 0` is what separates that from a reader who stopped a moment ago. The test in front of it is `#readerMoved`, which refuses a buttonless move to the point the pointer already occupies (457) and a leave (304), and lets a suppressed key and an unwanted release through — whether a program may ACT on an event and whether a person is THERE are different questions over one record. **`keys` is a SUBSET of `inputs` and `#readerPressed` is a second predicate inside the first** (472): blanking and waking ask different questions of one record, so a key DOWN and a pointer record carrying `WPTR_DOWN` count in both and everything else counts only in `inputs`. A release is the tail of a press already counted, so counting it would wake the screen off the keystroke that put it to sleep; a wheel is a device a sleeve can roll. The kind is Linux's — a key and a mouse button share `EV_KEY` in `input-event-codes.h` and a wheel is `EV_REL`/`REL_WHEEL` — so nothing here is invented. **It MUST NOT be merged into `#readerMoved`**: that one answers whether a person is there and this one whether they asked for something, and the nesting is sound only because every press is also a move |
| What `/proc/idle` says, and its grammar | `formatIdleText`/`parseIdleText` + `IDLE_PATH` in `src/abi.mjs`, declared inverses asserted at module load, with `idleText` in `src/kernel/procfs.mjs` as the writer and `src/bin/screensaver.mjs` as the reader. **In the ABI for `parseSchemeText`'s reason** — two readers on two sides of the boundary, and this is the one module both may import; `src/bin/debugfs.mjs` carries a `parseKeyed` of its own for `/proc/fsstat`, which is the copy this avoids being a third of. **Three fields and `keys` is the third**, the subset of `inputs` that were presses (472) — the row above carries why. **A missing key is a refusal and never a zero**: a reader that defaulted `idlems` to 0 would hold a desktop awake for ever over bytes it failed to parse, and the screen simply never blanks; a reader that defaulted `keys` to 0 would never wake. `ctx.wins ?` and not `ctx.wins()` — `SynthFS.listRel` calls `lookup` on every child, so a bare `ls /proc` renders this file and `bench/fs-observe/probe.mjs` builds a ctx with no window manager at all |
| When the screen blanks and how soon a press takes it back, and the grammar of that file | `SAVER_LEAF`, `SAVER_MODE`, `SAVER_MAX`, `SAVER_SLEEP_AFTER_S`, `SAVER_WAKE_AFTER_S`, the four bounds, `SAVER_DEFAULTS`, `parseSaverText` and `formatSaverText` in `src/abi.mjs`, with `saverPathFor(dir)` in `src/libos/std.mjs` placing it at `$XDG_CONFIG_HOME/screensaver` and `std.readSaver`/`writeSaver` as the program's edge, both wrapped in `unInterrupted` for 449's reason. **In the ABI for `parseSchemeText`'s reason, and keyed in WHOLE SECONDS** — `xset s 600`'s unit (xset(1)), which is also what makes the codec a provable declared inverse; a milliseconds record would not round-trip through a file a reader hand-edits. **The defaults are 20 and 1, BY INSTRUCTION and not X11's 600** — short on purpose, since a reader who must sit still for ten minutes to find out whether a saver works never finds out. **Its refusal polarity is the OPPOSITE of `parseIdleText`'s and deliberately so**: a bad LINE falls back to its own default and the other line is still taken, because this is a file a reader may edit and one bad line must not cost both settings, where `/proc/idle` is the kernel's own bytes and a missing field there is a defect. **One writer and one broadcaster, and it is `src/bin/screensaver.mjs`** — `--set-sleep`/`--set-wake` write the file and then walk `/proc` raising `SIGUSR1`, which is `color-scheme`'s shape; `src/bin/control.mjs` spawns it and writes nothing. **A flag beats the file permanently**, re-applied on every re-read, while the field the flag did not name still follows the file. **The saver's poll MUST NOT be wrapped in `unInterrupted`**: a retry clears the pending signal and the loop never learns it was signalled, and the form before this took the running saver DOWN on `-EINTR` with the message "interrupted". `bench/m38-screensaver/timings.mjs` is the gate with four controls |
| What the screen-saver role means, and who enforces it | `WROLE_SCREENSAVER` in `src/abi.mjs`; the kernel's half is `setRole`, `setState`, `screensaver()` and `#pinScreensaver` in `src/kernel/wins.mjs`; the geometry is **one word** in `Win.boxForState` (`src/wm/window.mjs`) — `this.surface()` and not the work area, which is the whole difference from `WST_MAX` (458); the z-index over the taskbar and an open start menu is `.is-screensaver` in `src/wm/aero.mjs`, because that chrome is the page's and the kernel does not order it. **Unique, un-owned, un-minimizable, pinned to the end of the stack.** Two savers would not LOOK like a defect, which is why -EBUSY matters more here than for the desktop: both are full-screen opaque frames and the lower one would repaint a surface nobody sees. **The pin is reachable without a reader** — `win_raise` and `win_create` are syscalls — and the raise is GRANTED rather than refused. **Nothing was added to the taskbar, Alt+Tab or `appFrames`**: `inWindowList` is an inclusion list (`role === WROLE_NORMAL`), so the new role is excluded by construction |
| What covers the boot's blank gap, and what it must never cover | `#splash` + `splashOn`/`splashPhase`/`splashOff` and `report.splash` in `www/index.html`. **TWO SCREENS IN THE ORDER A MACHINE BOOTS IN, and they are deliberately not one.** The preflight is a CONSOLE — bracketed monotonic stamps down the top left, one line per capability, signed off with `Loading, please wait…` — and `#splash` is the graphical start-up screen that follows it: Windows XP's composition with the owner's own photograph at `/www/splash.png` where the flag would be, a wordmark and a marching bar. It was briefly one element over both; the owner's answer is the division. **The whole frame and not a crop**, by instruction — 512x384, which is how a clause tells the photograph from the square crop that preceded it. `splashOn` is the only raise, it sets BOTH terms of the gate (`hidden` cleared and `[data-cover]`), and it runs only AFTER `requireIsolation` returns true; `splashOff` takes it down on three paths — after `stageDesktop`, by the `catch` before the panel reopens, and by `alertReader` (459). **The refusal path needs no undoing and that is the point**: `splashOn` is below every exit that can refuse, so a refused or a thrown boot never raised a picture, and `hidden` in the MARKUP keeps it off a load whose module failed to parse. `position: fixed` and not a flex item, or it would take height from `#desktop`, which the taskbar reserves out of. The stamp is `performance.now()` in `dmesg`'s `[%10.6f]` field, drawn by the stylesheet from `data-at` and never written into the name cell — `scripts/check.py`'s `READ_PREFLIGHT` matches `cells[0].textContent` by name. The mark's `vh` ceiling is measured at eight viewports by `bench/boot-screen/probe.py` and at both ends again in Firefox; the duration is `report.splash.ms`, measured per load, and is deliberately not a figure in any document |
| Which characters of a document reach a reader, and which the advance table cannot price | `markUnmapped` in `src/views/pdf.mjs`, with the count read at `src/bin/pdfview.mjs`' `fallbackRuns`. **There was an ASCII fold here and removing it is the fix**: a sixty-row table turned `\u2018`, `\u2014`, `\u2022`, `\u25e6` and the accented Latin letters into ASCII stand-ins, justified by `advanceWidth` pricing only `ADV_CP_MIN..ADV_CP_MAX` -- and **nothing on this path asks it**. A PDF supplies every run's own position, so neither the view nor the program calls `advanceWidth`; `encodeTextRun` is UTF-8 and `textOfOps` its inverse; `src/wm/surface.mjs` hands the string to `fillText`; `src/wm/terminal.mjs` holds a `TextDecoder("utf-8")`. Measured on `src/skel/Desktop/Resume.pdf`: 19 `\u25e6`, 5 `\u2022`, 5 `\u2013` and 2 `\u2192` replaced, on a page whose glyphs are drawn from its OWN outlines and so never read `text` at all -- the band said `31 substituted` about a picture that was correct. **What is left is a substitution and not a fold**: `charsOf` answers `\ufffd` for a code the document's `/Differences` NAMES and no table resolves, kept AS `\ufffd` because a `?` cannot be told from one the document contains. **The risk the fold was covering is real and is now COUNTED instead**: a fallback run is handed code points the shell's typeface may not have, which draws a box, so `glyphUnpriced` counts them -- read from `fallbackRuns` and not inside `renderInk`, whose five fallback decisions and four `return out` sites would be five copies of one rule. `bench/pdf/chars.mjs` is the reading that names the set a count cannot, `--control ascii-fold` the world that shipped, and adding that real document to `bench/pdf/probe.mjs`' corpus made THREE existing controls reach further -- it is a 1.5 file and exercises the cross-reference stream, the PNG predictor, the object streams and the subset fonts at once |
| What the PDF viewer's status band says, and what it deliberately does NOT | `statusLine` in `src/bin/pdfview.mjs`, over `view.why` and `view.edge` -- and `propertyRows` beside it for everything else. **The band carries only what a reader needs to USE the window** -- page N of M, the zoom, the rotation -- **and the answer to the key just pressed**. Every count of what the page HOLDS and what could not be drawn is in the panel `i` opens, by instruction: a reader met `31 substituted` on their own resume with no way to find out what it referred to, and on that page it referred to nothing wrong. **The split is by whether a reading answers a GESTURE or describes the DOCUMENT**, which is why `why`/`edge` stays and a dropped-curve count goes. **The cost is stated and owed**: the rule that a reader is never left believing they have read a page they have only half seen is now served by a surface they must open, so a page with three missing images looks complete until `i` is pressed; one WORD on the band pointing at the panel would restore it without the noise and is recorded as owed rather than added unasked. `--control band-says-everything` in `bench/pdf/viewer.mjs` is the world that shipped, and it moves exactly ONE clause -- the panel goes on working there, since a control that emptied both could not tell "the band says too much" from "nothing says it anywhere". |
| What a document's properties are, and where the panel puts them | `propertyRows` + `propsBoxCss` in `src/bin/pdfview.mjs`, on `PDFVIEW_METRICS`. **Rows and not a drawing**, so `bench/pdf/viewer.mjs` scores them under plain node and the panel is only a placement. **An OVERLAY in the window's own surface and not a second window**: `src/bin/editor.mjs` raises real owned windows for its two dialogs and that is more Windows 7, but this adds no window accounting, no owner chain and no second event loop for a read-only reading of a page already parsed -- moving it behind a `win_create` later changes no row. **The clip MUST be reset first**: every op above it is inside the paper box and the panel is centred on the larger CLIENT area, so without `DLC_RESET` it is silently cropped to the page. **Drawn after the band**, or the band's plate paints over its bottom edge. **`i` and not Alt+Enter**, Windows' own binding: a modifier chord is the shell's (constraint 312) and a program taking one borrows the window manager's. **Escape is a BYTE (27) and not a keysym** -- the `WKEY_*` table stops at the function keys -- and it falls THROUGH when no panel is open, since an unbound key is not a live-looking control. **A row is cut at the panel's foot** rather than drawn past it onto the page. The panel's draw branch is unreachable until a key opens it, which is why its clauses matter more than their size: an undefined identifier there is invisible to `node --check` AND to `scripts/check_modules.py`, which evaluates a module and not a function body (450's class, one layer in) |
| What the PDF viewer's status band says, and the two refusals it keeps apart | `statusLine` in `src/bin/pdfview.mjs`, over `view.why` and `view.edge`. **Two fields because they are two claims**: `why` is what the PARSE could not do with this page and `loadPage` owns it, `edge` is what the reader JUST ASKED FOR and could not have, written by `turn` and cleared by the next gesture that works. A reader must be able to tell "this page is broken" from "there is no page after this one". **`edge` is in `viewKey`, so setting it IS the repaint** -- a refusal that went only to `env.std.warn` left the window unchanged, fd 2 being a pty nobody reads for a viewer launched from a desktop icon, which is the live-looking-button defect arriving inside the change that cites it. **And `statusLine` read `state.why` only on the no-model branch**, so on any page it could draw, a refusal handed to it was DISCARDED; it is now the first note. **Once per refusal and not once per gesture** on stderr, because `scrollBy` reaches `turn` per wheel notch. `bench/pdf/viewer.mjs` reads the words back through the renderer's own `textOfOps` |
| What a scroll bar is, and where in a document a reader is | `src/views/scrollbar.mjs` — `BAR_W`, `THUMB_MIN`, `barAxis`, `offsetFor`, `barBoxes` and `barAt`, with `src/bin/editor.mjs` and `src/bin/pdfview.mjs` the two readers. It moved out of the editor when the viewer came to need a thumb: a program may not import another program, so the second window's choice was a copy or a view, and two bars with two ideas of where the end of a document is is the drift this table exists to stop. **It imports NOTHING, not even `/src/abi.mjs`**, which is how it meets `PROGRAM_IMPORTS`' test. **The numbers are CSS px**, so a thumb floored in surface px is half the length it claims at dpr 2 (302). **A press on the TRACK is deliberately not here**: `barAt` answers which part of which bar a point is on, and both callers then page towards it by their own viewport through their own clamp — `scrollYBy` and `scrollBy` — so an `offsetAtTrack` here would be a second idea of how far a page is. `bench/m29-editor/probe.mjs` and `bench/pdf/viewer.mjs` are the two gates |
| What a PDF says, and what this system cannot read in one | `src/views/pdf.mjs`, with `src/bin/pdfview.mjs` the only window over it. The parse is one place: the filters (`flateDecode`, `lzwDecode`, `asciiHexDecode`, `ascii85Decode`, `runLengthDecode`, `unpredict`), the object model (`Parser`, `Name`, `Ref`, `PdfStream`), the file (`parseDocument`, `PdfDocument.resolve`/`object`/`scan`), the page (`readPage`, `mediaBoxOf`, `contentOf`, `runContent`) and the layout (`fitPage`, `layoutPage`, `textLines`). **The glyphs drawn are this system's and never the document's**, the outlines being in embedded font programs the display list has no op for, so what the parse owes a reader is a COUNT of everything it could not draw: `dropped` per cause, `substituted`, `unmapped`, `invisible`, and `culled` on a layout. **A composite font with no `ToUnicode` names no characters at all** — `blind` — so its runs are drawn as bars of exactly the width its own `/W` gives and never as letters inferred from a glyph index; the invented-letter world is `--control blind-font-invents-letters` and it put 484 plausible characters on one real page. **The ceiling on `inflateRaw` is not a precaution**: encrypted bytes are noise a deflate decoder accepts and expands without end, measured at a 4,831,838,208 byte allocation on a real file, so `decodeStream` refuses an encrypted document before a filter sees it AND the decoder is bounded, two guards neither of which implies the other. `route` says whether the cross-reference table was read or the file was scanned, and a probe asserts `scanned !== true` rather than the route alone, because `object` falls back to the scan and a broken table otherwise opens a document that looks correct. `bench/pdf/probe.mjs` is the gate, with seven controls each declaring the clause subset it moves, and `scripts/mkpdf.py` owns every figure it asserts about the shipped document |
| How long a windowed program may sit IDLE before it gives up | `IDLE_CEILING_MS` in `src/abi.mjs`, 1,800,000 ms, imported by every program and by the four `src/views/` ceilings. **A watchdog and not a lifetime**: `scripts/check.py` asserts "the program exits because its windows went, not at its ceiling" and constraint 118 makes the ceiling the error path, so a reader must never reach one — they close the window or `kill` it, and this catches only a program that lost its own window loop. It was THIRTEEN constants in `src/bin/` plus four in `src/views/` with six distinct values, most measured from the program's START and reset by nothing, and `std.OPENS_FILES` passes no ceiling at all — so a double-clicked `.png` closed after five minutes and an editor after two, mid-sentence (471). In `src/abi.mjs` for `PALETTE`'s reason: `PROGRAM_IMPORTS` is `["/src/abi.mjs"]` and `std` arrives at run time, so this is the only module every program may read at module scope. `src/bin/desktop.mjs` keeps an hour and three fixtures keep `t0`, each an entry in `check_ceilings.py`'s `EXEMPT` **with a reason beside it** — an exemption without one cannot be told from an oversight, which is how five of these survived |
| The numbered constraints | `docs/CONSTRAINTS.md`. Code cites by number and does not restate the argument |

**Known second copies, not yet removed.** Addresses, not arguments. Re-grep before trusting any
count here; three successive hand-kept figures in this section were wrong
(`docs/PRACTICES.md` P9).

- `UNKNOWN_CELL` in `src/bin/files.mjs`, `src/bin/top.mjs`, `src/bin/strace.mjs` and
  `src/bin/wchan.mjs`. The one definition belongs in `src/libos/std.mjs`. **Blocked, measured**: no
  program imports `src/libos/` statically — std arrives as `env.std` at run time — and every copy
  is needed at module scope (333), each being frozen into its program's exported metrics.
- `livePids` in `src/bin/screensaver.mjs` against the same walk in `src/bin/color-scheme.mjs`: list
  `/proc`, keep the numeric names, drop your own pid. **Blocked by `PROGRAM_IMPORTS`, knowingly**:
  there is no POSIX `kill(-1)` here, so every program that broadcasts a setting it owns has to walk
  the table itself, and a program may not import another program's exported function. The one
  definition belongs in `src/libos/std.mjs`, which no program imports statically — the `BIN_DIR` row
  below carries that answer and it was the owner's. A third broadcaster is the point at which this
  stops being a cost and becomes the argument for reopening it.
- `WAITS_ON` in `src/bin/wchan.mjs` overlaps `ARG0_IS` in `src/bin/strace.mjs` by three rows —
  `read`, `write` and `waitpid` all say their first argument is an fd or a pid. **Blocked by
  `PROGRAM_IMPORTS`, and the blocker is now weaker than it was**: a program may not import another
  program's exported table however published, and the allowlist's value is that every addition is a
  reviewed decision. Since 446 the allowlist names view modules too, so a shared table IS
  expressible — in a view, not in a program. It is deliberately not done: a view exists to hold a
  renderer, and moving a program's tables into one to dodge the allowlist is the evasion the
  allowlist is for. The two are not the same fact either: `ARG0_IS` is keyed by what
  reads well in a trace row and `WAITS_ON` by the calls that can park, with two meanings — `nfds`
  and `ns` — `ARG0_IS` has no use for. `bench/wchan/probe.mjs` derives the parking set from
  `src/kernel/calls.mjs` and refuses a parking call that is in neither table.
- The caret form of a control byte (`^` + (b + 64)) in `src/kernel/pty.mjs`'s `ISIG` branch and as
  `caretOf` in `src/bin/sh.mjs`. **Both are needed**: with `ECHO` off the discipline draws nothing,
  so in raw mode the editor is the only producer. The one definition belongs in `src/abi.mjs`, the
  only module both sides may import — not `pty.mjs`, because `PROGRAM_IMPORTS` in
  `src/kernel/exec.mjs` would answer -ENOEXEC. `bench/m30-term/ctrlc.py` patches both sites.
- `BIN_DIR` in `src/bin/files.mjs` and `src/bin/desktop.mjs`. **Blocked by a stated decision, not a
  "not yet"**: closing it needs `files` to import `/src/libos/std.mjs` statically, and
  `PROGRAM_IMPORTS` does not name it. That allowlist is M6's, and the owner was asked and answered
  no. 446 added view modules to it and does NOT reopen this: the answer was about `std`, not about
  the mechanism.
- `modeString` and `joinPath` in both `src/fs/vfs.mjs` and `src/bin/ls.mjs`.
- `ProviderTree.writeAt`/`truncate` in `src/kernel/providerfs.mjs` against `TmpFS.write`/`truncate`
  in `src/kernel/tmpfs.mjs` — the same grow-and-splice arithmetic, written twice (397). **Blocked by
  the keying, not by a "not yet"**: `TmpFS` is keyed by INODE and commits a size through its `VFS`'s
  own op record, and this tree is keyed by NAME with no inode table and no journal, so the two
  cannot share an expression. The cost is real — a zero-fill or an off-by-one fixed in one is still
  wrong in the other.
- `src/wm/aero.mjs`'s `UI_FONT` is a deliberately different stack — it names Selawik for a
  licensing reason its own docstring gives (37) — so merging it would change the font the advance
  table is priced against. The cost: the DOM chrome falls back through Selawik and the canvas does
  not, so a reader without Segoe UI sees two typefaces on one window. `aero.mjs`'s `.terminal` rule
  spells the mono stack a third time.
- `class Serving` and `chrome_full_version` between `bench/fs-core/probe.py` and
  `bench/syscall-contention/probe.py`; four files hand-roll the CDP connect sequence
  `scripts/cdp.py` provides.
- The `crossOriginIsolated` abort gate: `grep -c "crossOriginIsolated !== true" www/*.html` is the
  metric, and it can reach zero. The bare identifier cannot — a dozen pages carry
  `isolated: self.crossOriginIsolated === true` inside a classic `<script>` block that runs before
  the module, and a classic script cannot `import`. A module that fails to parse publishes nothing,
  and a harness with no object to read reports a timeout where there was a syntax error
  (`www/shell.mjs`'s `newReport` docstring).
- `out`/`say` across `www/*.html` are not one function and so are not a closable copy: five newer
  pages carry a scroll-to-bottom variant and the rest do not.
- `SPLASH_Z` in `src/wm/aero.mjs` against the `z-index` in `www/index.html`'s own `<style>`.
  **Unclosable by construction, not a "not yet"**: `scripts/publish.py` copies that document byte for
  byte — asserted by `theServedBytesAreTheRepoBytes` in `bench/m30-endpoint/probe.py` — and a static
  document's inline CSS cannot import a constant. What IS closed is the ORDER: `src/wm/aero.mjs`
  asserts the five-rung ladder at module load, so the relation the number exists for cannot drift
  even though the digits can.
- `docs/designs/REVIEW-CODE-2026-11.md` carries the addresses.

**One hazard that is live.** `FILES_METRICS` is frozen at module load, so its
`VIEW_TOP`/`HEAD_H`/`FOOT_H` are the folder's numbers while a `--desktop` process has reassigned
its own to zero (`useDesktopChrome`, 323). A page that imports `cellBox` and aims at a desktop is
50 CSS px low on every cell. A grid label sits 50 px down its cell, so a name lookup answers right
by arithmetic coincidence and only a clause comparing a full cell rectangle fails.
`www/deskgrid.mjs`'s `TOP_DELTA` and `BANDS`
are the one correction, derived from `FILES_METRICS.chromeFor(true)`; a second reader of a
desktop's geometry MUST go through that module rather than call `cellBox` itself.

## Architecture rules

These are the ones a plausible-looking change breaks. Each has a constraint number.

- **The kernel is a dedicated Worker. Never the main thread.** `Atomics.wait` throws in a window
  agent, and a main-thread kernel inherits every long main-thread task as syscall latency —
  measured, 52 of 20,000 calls past 10 ms. (1, 3)
- **A process holds only integers.** No fd, OPFS handle, pipe buffer, window handle or lock lives
  in a process worker. `terminate()` offers no chance to finish, so anything releasable is
  kernel-side. (15)
- **The shell is a userland client of the same ABI — with one stated exception.** Explorer and the
  window manager use the same syscalls as a third-party app. **The taskbar is the exception**: it
  needs cross-process window enumeration that no ordinary client may have, and a per-process window
  fd cannot name another process's window. The honest form is **a second, separately-gated
  management interface** (`docs/research/09-hobbyist-os-actions.md` §4).
  **The Superbar, start menu, jump lists and desktop icons are rendered page-side** (`D39`), so no
  such endpoint exists today: the page already holds every window's frame. **The shell's contents
  are a process's** — `src/bin/desktop.mjs` reads the filesystem and publishes rows through
  `win_items`, and `scripts/check.py --negative no-items` tells that apart from a page drawing a
  hard-coded menu. Move those rows and the division loses its evidence. (275, 223)
  A popup is the structural half: `.window-body` is `overflow: hidden`, so a popup a process paints
  into its own surface is cut at the client rectangle. `win_menu` hands the kernel rows and the page
  draws the popup; `--negative menu-in-surface` is the world that demonstrates it. (308)
  The desktop's icons are the one part cashed in: a desktop icon is a directory entry, so it needs
  no window enumeration. The grid's arithmetic is `FILES_METRICS`' (320, **D43**).
  **The taskbar exception above is unchanged and MUST NOT be collapsed into this.**
- **A screen saver is a process, and the idle count is the kernel's.** The kernel counts idle time
  because `WinMgr.feed` is the one place a WINDOW'S input arrives, publishes it on `/proc/idle`,
  and knows
  nothing about screen savers; `/usr/bin/screensaver` polls that count and takes a
  `WROLE_SCREENSAVER` window. The division is X11's — the server counts and MIT-SCREEN-SAVER
  publishes, so xscreensaver is a client — and it is kept because the taskbar's stated exception
  above is about cross-process window ENUMERATION, which a saver needs none of. **No syscall was
  added**: the count is a read of `/proc`, which is what `cat` does — and the press count that
  came with the timings is a THIRD FIELD on that file and not a syscall either (472). The TIMEOUT
  stays in the program, `src/wm/chords.mjs`' rule, and so does the wake grace; both are settings
  the program itself owns and broadcasts, which is `color-scheme`'s shape and not a new mechanism.
  **The kernel publishes a COUNT and never a verdict**: it does not know what a screen saver is, so
  "which events may wake one" is the reader's program's reading of two numbers and never a flag the
  kernel sets. (456, 456, 457, 471, **D49**)
- **A touchscreen is a device, and it is translated below the window manager — never above it.**
  A long press is a right press and a one-finger drag is a wheel; `src/wm/touch.mjs` decides and
  `src/wm/winhost.mjs` dispatches a real mouse or wheel event on the element a hand would have hit.
  **The ABI gained nothing for this** — no syscall, no `WEV_*`, no flag bit — and that is the test
  any future input work has to pass. A `WEV_TOUCH` would make every program choose whether to
  handle touch, so a program that does not is broken by hand rather than by construction; and a
  second code path for one gesture is the path nobody checks, which is the shape `../webxp` failed
  in. (365, 367, 368, **D48**)
- **No `fork`.** `spawn` + `pipe` + `setpgid` only. (20)
- **Processes get fds, never paths.** Resolve a path to an inode once, in the kernel, and cache.
  `getDirectoryHandle` is 85 µs per component. (24)
- **`open()` is rare, fd reads and writes are common.** `createSyncAccessHandle` is 495 µs — 100×
  a syscall. (22)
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
- **A program's realm is stripped before its text is evaluated, and the policy is served on
  `src/libos/`.** Two halves, measurably disjoint: `src/libos/lockdown.mjs` removes the bindings
  (ambient OPFS above all) and a Content-Security-Policy on the response that creates the realm
  bounds the module loader, because `import(expr)` is not `fetch` and no scanner can catch it.
  Adding a binding back is reverting M6; a capability a userland program needs arrives as a
  syscall. It is hardening and not a security boundary — say so wherever it is described. (41, 53,
  187, 199)

## Deliberate decisions that look like bugs

Do not "fix" these. Each is load-bearing.

- **A normal window is mapped maximized on A small screen, and the test is about the screen and
  Never about the window.** Phosh — GNOME's phone shell — maximizes every toplevel, because a
  floating frame on a 390 px viewport is a frame with half of it off the screen (measured: the
  terminal booted with 176 of its 390 px reachable). The host ASKS through `askState` and the
  kernel answers, which is constraint 226's rule. **Rewriting the test to ask whether THIS window's
  requested box fits is the obvious change and it silently removes all 46 of M16's expectations** —
  M16 drives a real resize grip at four sizes on a 1280x820 desktop and one of them is deliberately
  bigger than the desktop. A desktop reader who opens an oversized window is right to get it
  clamped. (369, 372)
- **A long press means two things, resolved on movement.** Lift without moving and it was a context
  menu; move and it was a grab — the rubber band, a row drag, a paint stroke. The overload is not
  laziness: a finger has one drag and the window body must spend it on scrolling, because that is
  the only scroll a finger has. Android and GNOME Files resolve the same conflict the same way.
  **The menu fires on the LIFT**, which costs a reader feedback during the hold and buys the absence
  of a dismissal path and a popup that flickers up under a finger reaching for a drag. (367, D48)
- **`touch-action: none` is on `.aero-desktop .window` and NOT on `.aero-desktop`.** The obvious
  place is the wrong one: the value is intersected over the whole ancestor chain up to the element
  implementing the gesture, so `none` one level higher is FINAL and no descendant can put panning
  back — and `.taskbar-band` is a real scroller whose finger swipe is the gesture it exists for.
  (365)

- **The OPFS blob directory is flat, named by inode.** How a real filesystem works: it makes
  rename O(1) and hard links expressible. (26)
- **Writes are buffered; only `fsync`, snapshot and idle flush.** `flush()` is 260 µs against a
  5 µs write. This is POSIX's own contract. (23)
- **A bad superblock mounts read-only and reports.** It never reseeds (28).
- **There are two copies of the base on a seeded volume, and that is the feature.** `/usr` is the
  read-only base — install media — and the session tree is a writable copy, made once at the first
  boot of a fresh volume (`src/kernel/seed.mjs`, D40, 306). The owner's words:
  *"all operating systems to be a copy of the read only base. then each session can be modified
  freely."* Deleting the copy's half, or pointing the file manager back at the base, leaves every
  mutating verb unreachable from the one directory a reader lands in. **The seed is
  once and the gate is `maySeed`'s three conjuncts on the fresh-volume signal**; a second copy over
  an edited tree is constraint 28 again, and `--negative reseed-always` is that world.
  A half-copy is reported and never removed.
- **The home directory is ensured on every writable boot, and that is not a reseed.** `ensureHome`
  creates a name and stops, leaving an existing home as it is, empty included. **After the seed and
  never before it**, with a margin of one entry: measured over the real `src/fs/vfs.mjs`, `rename`
  onto an empty existing directory is allowed and onto a non-empty one is ENOTEMPTY.
- **A published data object is sealed, and `dataobj_set` on it answers -EPERM.** Two processes
  reading one object must not be shown different bytes. (242)
- **A drop whose event did not queue is not retained.** A target with a full queue drops its newest
  event — the drop — so retaining the payload would charge the budget for a collection that can
  never happen, and a move source would be told to delete the original. (245)
- **The glass frame is four separately filtered strips, not one node with an opaque child.**
  `backdrop-filter` filters the element's border box, so an opaque client area hides the blur and
  saves none of it. Measured at 640×440: four strips filter 27,260 CSS px² against 281,600 for the
  box, and the box figure reproduces gap-04's measured ~51 windows exactly. Twelve DOM nodes per
  frame is the price; constraint 49's governor can account the border box and still get the ring.
  (49, 255, D35)
- **A live-looking button that silently does nothing is the defect.** Windows 7 draws an
  inapplicable caption command disabled; Alt+Tab's absence from `src/wm/chords.mjs` is the same
  rule.
- **A desktop does not navigate. Double-clicking a folder on it opens a new window.** A desktop's
  chrome is suppressed (323), so it has no Back button and no address strip: a `relist` on the
  `WROLE_DESKTOP` window turns the wallpaper into a file listing with no way out. (330)
- **The address trail's separator is a text `/` and its width is not from the advance table.** The
  width is `MONO_ADVANCE_PER_PX`: `advanceWidth` is indexed in surface px and that block is all
  CSS px. (331)
- **A desktop shortcut is a symlink where a symlink can reach its target, and a `.desktop` launcher
  where it cannot. The split is the spec's, and the line between them was measured.** freedesktop
  reserves `.desktop` for an `Exec=` with arguments; a shortcut to a location is a plain symlink,
  and `vfs.symlink` is the integrity-checked way to store a path here (309). **The Recycle Bin is
  neither**: the Bin is created by the first delete, so a link would dangle on a fresh volume, and
  its path cannot be imported by `desktop` anyway (`PROGRAM_IMPORTS`). (328, 329)
- **A desktop icon is a PNG decoded in the process, and the shell's SVG is a second rendering of
  the same subjects.** `src/wm/icons.mjs` goes on drawing them as vectors for the taskbar, the
  start menu and the jump lists. A process cannot emit SVG — the display list has no path op — so
  once the desktop became a `files` process (D43) the only route from artwork to a row was pixels.
  `scripts/mkicons.py` keeps the two renderings one design by transcribing `icons.mjs`' own
  48-unit coordinates. **Rejected:** fill-rect art in the process (256 ops where a blit is one),
  and letting the shell draw over the process's canvas, which `WinHost.#surface`'s own docstring
  forbids. (317, 319, D42)
- **`rename` and `link` answer -EXDEV for a path that crosses a mount by symlink, where every other
  call follows it.** A crossing restarts resolution with one path, and these hold two: a restart
  that moved the mount under `from` while `to` kept the rel it was resolved for would edit a
  directory nobody named. -EXDEV is already this call's answer for two paths on two mounts. (329)
- **A completion expands `~` visibly.** `shlex.complete` answers candidates against the expanded
  path, so keeping the tilde would mean a second place that knows what `~` means. bash keeps the
  tilde; the path drawn here is the one the shell will run.
- **The page's own origin may answer a ranged GET with the whole object and the mount proceeds;
  a CDN doing the same is refused. The asymmetry is the decision.** RFC 9110 §14.2 lets a
  server ignore `Range`, and the deployed Cloudflare origin does, so refusing every 200 left
  `/usr`, `/etc` and `/bench` unmounted and the desktop dead with the whole suite green — every
  check is served by `scripts/serve.py`, which implements 206. What a 206 carries and a 200 does
  not is *identity*: `Content-Range` names the object and the interval. Three checks survive: not
  redirected, inside `maxObject`, covers the window. The redirect one exists because
  a manifest row naming a directory mounted an HTML listing as that file's bytes.
  **A host that answers 200 with a fallback document for every unmatched path is still
  undetectable here**, and `wrangler.toml`'s `not_found_handling` is the only thing in front of it.
  (347, D46)
- **A credential is an argument on every path call, not instance state.** Otherwise every process
  shares one identity and the mode bits are decoration. (29)
- **A clipboard payload and a drag payload are kernel-owned, and a process holds an fd.** Both
  gestures need the bytes to outlive the process that made them, so a data object is `F_DATA`:
  teardown releases it and a process still holds only integers. `read(2)` and `write(2)` on one are
  -EINVAL — an untyped read of a typed object is the ABI defect M10 removed. (240, 241)
- **The drag session is the kernel's; the page reports only where the pointer is.** The page
  hit-tests — it has the DOM — and the kernel decides which window may be a target: only the kernel
  knows a window is blocked. `WinMgr.feed` refuses the four drag records from the page's own route.
  There is no `DRAG_OVER`: an event per motion sample laps a 256-record queue in about a second and
  `push` drops the newest, which would be the drop itself. (243, 244)
- **The window surface is kernel-owned, and a process draws by sending a display list.** A
  transferred `OffscreenCanvas` does not arrive at a process that is spinning or parked in
  `Atomics.wait`, only at one that awaits a macrotask — so it cannot be the reply to the call that
  asked for it, and a surface given away cannot be accounted or revoked (219, `docs/DECISIONS.md`
  D31). The window ABI is `win_*` calls rather than a `/dev/wm` device file because a window needs
  identity, an owner and an fd — not because of a transfer.
- **`DL_BLIT` carries no destination width or height, and adding them is an ABI change rather than
  a convenience.** The extent is the payload's own `BMP_W`/`BMP_H`, so a caller scales into the
  payload and the op names where it lands and nothing else. `src/bin/img.mjs` pays that cost
  knowingly: 802,824 bytes and 13 `dataobj_set` calls per repaint at a 448×448 extent, against
  8,224 bytes of fill-rects for the SAME 16×16 source. **Constraint 319 drew the wrong conclusion
  from those two figures and now carries the correction**: the fill-rect route is one op per SOURCE
  pixel, so a 640×480 photograph is 307,200 ops against `DL_MAX_OPS`' 2,043 and cannot be drawn at
  any price. The blit's cost is flat in the source and linear in the window. **The same shape is
  why a decode is `await`ed and never folded into a syscall reply**: measured, a decode promise does
  not settle in a process that is parked or spinning (318, D42).
- **Enter, Tab and Backspace are not in the keysym table, and adding them is a regression.**
  `bytesForKey` already spells them 10, 9 and 127, so every program that reads them reads bytes,
  and a keysym row for one takes the key away from all of them. `selfTest` asserts the spaces
  disjoint both ways (299). **Enter cannot be the clause that proves the keysym path**: Enter
  reaches a process on a tree where the table does not exist.
- **A double-click's count comes from the browser and rides the down record only.** The threshold
  is the reader's own, so a program timing two presses would disagree with every other application
  on their machine. `event.detail` is meaningful on the up of a double-click too, so a program
  reading both opens a row twice for one gesture. (300)
- **A deleted file's origin is a symlink, not a file of bytes, and not an inode flag.** A symlink
  target rides one journal record and is covered by that record's CRC-32; an OPFS blob carries no
  integrity field, so an origin path held as file data is undetectably corruptible and outside
  `scripts/fsfuzz.py`'s gate. Measured over 26,403 torn-journal cases before the Bin was designed.
  (309, `bench/m21-bin/probe.mjs`)
- **A restore pre-checks its destination in userland and refuses EEXIST itself.** Not a redundant
  guard: `vfs.rename` has no `RENAME_NOREPLACE` and over a plain file refuses nothing — it clobbers
  the occupant and frees its inode in one record. Deleting the pre-check destroys, silently, a file
  the reader created in the meantime. (311, `--negative restore-overwrites`)
- **A move's original goes to the Bin and is never `unlink`ed, and a plain drag is a move only
  inside the session tree.** The kernel reports an effect for a drop that queued and not one that
  was collected (245), so a move source cannot verify the collection, and without a Bin to put the
  original in there is no safe move. Ctrl is always a copy; outside the session tree a plain drag
  is a copy too.
- **`realpath` answers -ENOSYS on `/tmp` rather than transforming the string.** `TmpFS` forwards
  `symlink` to a real VFS, so a lexical answer there would be the wrong path returned with no
  error. `LEXICAL_REALPATH` in `src/kernel/calls.mjs` is the one
  list of mounts that may be answered lexically, and it is data.
- **Alt+Tab is not offered and is labelled nowhere, even though it is delivered in both engines.**
  Chrome's host acts on it unless the page cancels, so taking it means borrowing the window
  manager's own binding. It is in `src/wm/chords.mjs`'s `BLOCKED` with its measured `why`, and
  `selfTest` fails at module load if a row is bound to it or merely wears its label. (312, D41)
- **A forward chord followed by a reverse does not return a reader to where they were.** A raise
  re-orders the kernel's stack, so Alt+\` then Alt+Shift+\` walks `4 → 3 → 2`, measured. Each
  direction is asserted against the published stack **as it was at that press**. Windows 7's
  held-chord transient order is not built.
- **The taskbar band only overflows in a narrow window, so the chevrons are a correctness fix with
  no visible change on a normal desktop.** A clipped button is in the DOM, has a non-zero rect, and
  cannot be clicked. The subject is a band narrower than its content, so both M22 probes search for
  the overflow viewport rather than opening a dozen windows.
- **`cellAtPoint` and `itemAtPoint` look like the same function written twice, and merging them is
  a regression in both directions.** A drop quantizer owes an answer for every pixel a release can
  land on, so it rounds at a cell's midpoint and clamps past the edge — 19,947 of 19,947 sampled
  points answered. A hit test must select nothing when a press lands on paper or in the gutter, so
  it floors and returns `-1` — 4,061 of the same points refused. Collapse
  them onto the quantizer and a press between two cells selects a neighbour; onto the hit test and
  a drop off the edge lands nowhere. (320)
- **`--arrange` is off by default, and the desktop is the only caller that will want it.** Explorer
  auto-arranges a folder; only a desktop lets a reader choose a square. It is a mode and not a
  control, and `--arrange-loose` is the separate control that holds the raw pixel instead of a cell
  — the world constraint 284 forbids, reachable only through the program's own declared flag.
- **A self-drop still reports a refusal, and the count is asserted exactly rather than tolerated.**
  Under `--arrange` a release back into a window's own listing succeeds as an arrangement.
  `check_m25` asserts the set is
  exactly two, neither carrying an errno: zero would go red over a message, and dropping the
  reading would let a refusal the kernel named pass unnoticed.

## Code conventions

- **No dependencies, no build step, no framework.** ES modules served as files. A dependency must
  be justified where it is introduced, and vendored with its licence beside it.
- **`.mjs` for modules, `.py` for tooling.** Python is stdlib-only except `websocket-client` for
  CDP, which lives in the AMBIENT interpreter's user site-packages. **There is no `.venv` in this
  tree** — no `pyvenv.cfg` anywhere — so **`python3 -I` MUST NOT be used for anything that drives
  a browser**: isolated mode drops user site-packages and `scripts/cdp.py` dies as
  `ModuleNotFoundError: No module named 'websocket'`, with the traceback pointing into
  `scripts/check.py` rather than at the flag.
- Layout: `src/kernel/` (the only privileged code), `src/libos/` (the in-process syscall stubs and
  the realm lockdown), `src/wm/` (userland), `scripts/` (tooling), `bench/` (harnesses that
  produce numbers), `www/` (what the browser loads).
- **`src/libos/` is the trust boundary in file form.** Anything added there runs inside a process,
  so review it as untrusted-adjacent: it must not acquire a capability the kernel did not hand it.
- A syscall number, errno or SAB offset is a named constant in one place, imported on both sides.
- **A page's entry point goes below every declaration, at the bottom of its module.** `www/m17.html`
  called `main()` about 800 lines above a `const` its live branch reads, so the bare URL threw
  `Cannot access 'LIVE_PROGRAMS' before initialization` in both engines while the suite — which
  loads `?proofs=1` — stayed green. `scripts/check_pages.py` cannot catch it: `node --check` parses
  and does not execute (288), and a temporal dead zone is a runtime error. (301)

## Verification

- **Every check needs a negative control** that breaks the thing the check is about. Breaking
  something adjacent proves nothing.
- **Preserve `--prove-failure`**: it inverts every registered check's expectations so the run must
  report failures. Inversion is a **per-check declaration, not a maintained tuple** —
  `Control.INVERT` is mandatory and the opt-out needs a reason string that `audit()` reads. It
  exits 0 when the proof *succeeded*; non-zero is reserved for a proof that failed.
- **Inversion alone does not prove a check is coupled to its subject**, because an assertion over a
  constant still inverts and still fires. Only a negative control closes that.
- **A check whose measurement does not exist without a capability must declare that**, with a
  reason. Then the no-isolation control is satisfied by the measurement going away. An *undeclared*
  unmeasurable check is a stray and fails the gate.
- **A control must move a NAMED subset of expectations**, declared in its `Expect(failed=..)`. A
  control satisfied by any failure verifies nothing.
- **A window manager cannot be checked by screenshot.** An inert frame and a working one are the
  same picture. Drive real input, read the geometry back.
- **Glass cannot be checked against a flat backdrop.** `blur(flat) == flat`, so the assertion
  passes with the blur switched off. Sample across a high-contrast seam and assert the gradient
  (50). **And "the gradient" must be its spread, not its monotonicity** — a hard step is monotonic,
  measured, so every one of M11's own negative controls satisfies a monotonicity test (256). **The
  span floor is not redundant with the spread test**, because the viewport-anchored specular
  highlight has a gradient of its own and was found satisfying the spread assertion over a flat
  desktop (259). `--negative flat-desk` is the run that found it.
- **A threshold on a continuous input gets hysteresis, and both edges get checked. But ask first
  whether the input is continuous in the governor's own output.** M12's first blur governor summed
  only the windows that still had glass, so flattening one lowered the input and re-admitted it, a
  feedback loop with a stuck state no edge could fix. Summing the all-glass cost makes
  the input independent of the action. (269)
- **A coalescing clause must use a held program, and must settle the geometry first.** Against a
  draining fixture every record goes straight to a parked reader, so there is no tail to replace
  and `coalesced` stays 0 in both worlds — the clause inverts, fires, and verifies nothing.
  `--no-drain` is what makes it assertable. And `coalesced` is shared by three mechanisms, so a
  clause that does not assert the geometry count unchanged across its stream may be reading a
  resize as a hover.
- **A table indexed by a unit must be indexed in the unit the op carries**, which decides whether
  it is ratio-shaped. The advance table is indexed in surface px — `DL_TEXT`'s
  `a2`, the space `measureText` runs in — and moves 0.0000 px across dpr 1 / 1.5 / 2 within one
  engine while moving 0.4522 px across engines. (302)
- **A size set derived in Python is not the set JavaScript draws at.** `Math.round` is half-up and
  Python's `round` is half-to-even: 11 CSS px at dpr 1.5 is JS 17 and Python 16. A set derived with
  the wrong rounding publishes a row nothing draws at and omits one two programs do, with no error
  anywhere, because an undeclared size falls back by design. (303)
- **A response header read as POLICY must come from a response the edge did not serve from store,
  and `cf-cache-status` must be recorded beside any header quoted from the deployed origin.**
  Constraint 385 first stated that the deployed origin sends no `Cache-Control` on assets, and an
  explanation about heuristic caching was built on it. Every response that was read off carried
  `cf-cache-status: HIT` and came from the PREVIOUS deploy; once the edge was purged the same three
  paths answer `public, max-age=0, must-revalidate`, so the header being called the origin's policy
  was an artefact of the cache and the mechanism blamed was never available. 385 names the error
  rather than quietly replacing the figure, because the wrong reading is the more instructive half.
- **Ask what a lever does when its subject is already correct. A lever that cannot move reports
  the same green as a passing check, and the number is the thing that lies.** Four species, three
  of them shipped on one day across three sessions, so this is a class and not three bugs. *Inert*:
  M37's first probe's `--prove-failure` reached exactly one expression and inverted nothing,
  printing `failed: 0` in every world while being the string its own `control_address` cited.
  *Attached to nothing*: its `--control` re-implemented the broken arithmetic locally and asserted
  against its own copy, so it would have passed over a renderer that had been DELETED. *Half-
  matched*: a `no-recovery` needle matched one of two recovery sites, so the control scored a
  half-fixed tree as the broken one. *Over a world the rig never built*: a cache-warming probe
  reported `0 of 8 clause(s) failed` against an origin sending `no-store`, where no cache could
  exist. None is catchable by running the thing and reading the number. What catches each is a
  control ON the control: an inversion must be shown to fire, a needle must appear a KNOWN number
  of times or the run refuses, a declaration that over-reaches must be named, and a rig must refuse
  a subject it cannot host. `bench/m37-doom/assets.mjs` carries such controls and they fire.
  A fifth species, measured 2026-12-13 and not catchable by any of the four: *shadowed*. A
  `scripts/publish.py` control pointed a manifest row at a file under a skipped prefix to exercise
  the skip gate, and an EARLIER gate — the per-object size ceiling — refused the 28.8 MB file
  first, so the gate under test never ran and the control passed having reached nothing. A
  positive control that must move nothing is indistinguishable from one whose input never
  arrived. What closes it is asserting the subject was REACHED, not only that the outcome held.
  A sixth, same day: a control compared an OBJECT-valued reading with `!==`, which differs by
  identity on every run, so it reported its subject as moved in every world including a correct
  one. A reading a control compares MUST be a primitive, or compared by value.
- **A control's sample must be chosen by what the patch changes, and not by what the clause is
  about.** A sample confined to the region a patch leaves CORRECT agrees in both worlds, so the
  clause inverts, fires, and verifies nothing. M37's strip-offset control is the measured case: the
  patch addresses a strip by the frame row, which draws strip 0 correctly and drops the other
  three, so the proposed repair — narrow the lattice to the rows the strip writes — would have read
  only the quarter the patch does not touch. What closed it was changing WHAT is sampled rather
  than where: one point per strip reading ALPHA, since `encodeBitmap` zero-fills and `renderFrame`
  fills every column, so alpha 0 is a payload nothing was written into. That is a different
  measurement, not a narrower one.
- **A deduplication must be surveyed before it is designed**, because two copies of one fact have
  already diverged and the divergence is what the merge costs. `bench/m25-grid/` ran before any
  source file was touched and found the desktop's grid and the file manager's disagree on fill
  order, pitch, what a point map owes and overflow — none visible from either file alone, one a
  live defect, and one of them not a duplication at all. **The size of a deduplication is not the
  size of the smaller copy.** (320)
- **A probe goes stale as a rig while its numbers stay good — and then it is deleted, not
  annotated.** The red such a probe reports is not a finding. A git address is a stabler citation
  than a working-tree path: a path can be edited, a sha cannot. So a rig that can no longer be
  re-run is removed and its measurement is cited from the commit that holds it. **What is not
  deleted is a file a passing check still reads.** `bench/m21-bin/sidecar.mjs` stays,
  because `bench/m21-bin/probe.mjs` scores the designs constraint 309 rejected against it, and
  deleting it would remove two of four comparison arms from a passing probe.
- **Assert each refusal's errno separately, and by name.** A single "it refused" passes for a
  filesystem that refused for the wrong reason. **The numbers are WASI preview1's and not
  Linux's** — `EEXIST` is 20 here, `ENOTDIR` 54, `EACCES` 2, `EROFS` 69 — so a clause written
  against a remembered number fails over a CORRECT refusal. Name it through `errName` in
  `src/abi.mjs`, or `std.errnoName` inside a program. (306)
- **A timeout MUST carry state.** A stopped pipeline raises no error anywhere — a parked reader and
  a parked writer are both legitimate — so the only way to tell a working pipe from a deadlocked
  one is to read the counts. `www/m4.html` attaches the kernel's park and refcount dump to its own
  timeout, and that dump located constraint 92 in one run.
- **A test double MUST NOT be gentler than the thing it stands for.** M4's pipe probe gave the
  kernel a fake `raise` that did not reap, so an entire class of double-reply defect was invisible
  to 68 passing assertions. (98)
- **`node -e "import('./src/kernel/kernel.mjs')"` is the fast syntax check.** A duplicate import
  surfaced in the browser as `worker.onerror` with the message `undefined`; node named it at once.
- **A page's inline module needs the same gate, and `scripts/check_pages.py` is it.** A `const`
  shadowing a binding fifty lines above it took `--only m14` **420 seconds** to report, as BROKEN
  with `never became true within 420.0s`. `node --check` over the extracted module names the line
  in about a second. (288)
- **The page at the obvious URL is the product, and the proofs are the opt-in.** `?proofs=1` is the
  harness. The proofs stage fixture windows and then block in `gestureAsker`, which looks exactly
  like a broken product, and three reported defects came out of that. A page blocking on a gesture
  paints a banner saying so. (283)
- **A driven wheel's delta is not in the same unit in both drivers**, so a dispatched constant is
  not an assertable distance. CDP's `deltaY` is device px and the `wheel` event reports
  `deltaY / devicePixelRatio`; WebDriver BiDi's `scroll` takes CSS px (297). **A check that
  dispatches a constant delta and asserts a constant offset is right at dpr 1 and wrong by the
  ratio everywhere else, with every expectation green.** Scale by the ratio, or assert against the
  delta the page received.
- **A key chord is bound on `event.code` and never on `event.key`**, because the two engines
  disagree about `key` on a shifted chord: Firefox delivers Shift+Backquote as `key: "~"`, both as
  `code: "Backquote"` (313). A dispatcher matching `key` works in Chrome, silently misses
  Alt+Shift+\` in Firefox, and leaves every Chrome expectation green. The keysym table binds the
  other way on purpose: `code` is a physical position, so a keysym read off it would send the wrong
  character on an AZERTY keyboard.
- **A chord a page receives is not a chord a page may have**, so a key measurement needs a second
  run that cancels nothing. All 25 of M22's candidates are delivered in both engines; only the
  uncancelled run shows that Chrome's host acts on Alt+Tab, Alt+Shift+Tab and F6 unless the page
  prevents it, and on Shift+F6 even when it does (312). **And a key measurement needs a
  reachability gate**: headed Chrome here delivers no key at all, which without the gate reads as
  "the host took all 25".
- **A platform fact must be read off the event that carries it, and both engines must be asked
  which one does.** Taking a double-click's count from `event.detail` on a `pointerdown`, where a
  pointer event carries no click count, meant no double-click reached any program in any engine,
  and 15 of 38 expectations went red with nothing thrown anywhere.
  `bench/m18-keys/clickcount.py` answers it: print the field per event kind, in both engines,
  before building a record out of it. (300)
- **Open it in a second engine before reporting a milestone done.** The suite drives Chrome only,
  and that has cost five milestones: a window that could not be dragged in Firefox (175), a policy
  under which no process started in Firefox at all (206), a blur band placed at a constant pixel
  offset where Firefox renders at dpr 1 (so the proof failed on an engine whose glass was fine), a
  `413 windows` figure that is dpr-2 only (264), and a bare URL that threw before it rendered in
  BOTH engines while the Chrome suite was green (301). **A geometry derived from a measured rect
  survives a second engine; one derived from a constant does not.** `scripts/bidi.py` speaks
  WebDriver BiDi to Firefox: `input.performActions` delivers events carrying `isTrusted === true`,
  verified by its own self-test, so a second engine can be asserted in and not only photographed
  (40). It also wraps the ratio (`set_dpr`, and the ratio survives a navigation, so it is set
  before the page loads), the size (`set_viewport`), and modifiers spanning a non-key action
  (`held(*names)` — `press(..., ctrl=True)` opens and closes the modifier inside one key sequence,
  so no pointer action can happen under it). The registered suite stays Chrome-driven: one engine,
  one set of measured constants.
- `bench/` harnesses must assert `crossOriginIsolated === true` and **abort** rather than report a
  number from a non-isolated context. `scripts/serve.py --no-isolation` exists to prove they do.

### Running the suite: one at a time, and kill only what you started

**Only one full `scripts/check.py` runs at a time, machine-wide**, and only one party starts it.
Per-check `--only` runs get a fresh browser each and survive what full sweeps do not, so that is
what a worker iterates with. With agents in parallel, the lead owns the full run; a worker that
wants a clean slate asks for one.

**An `--only` run samples the quiet end of a load curve, so it cannot clear a clause whose failure
needs a busy system.** A fresh browser driving one page is the least loaded this suite ever is, and
a clause that only fails under load is therefore close to structurally incapable of failing there —
a green `--only` is not evidence that such a clause is sound, however many times it is repeated.
Measured on `m32`'s `thePaneSaysWhetherAProcessIsIdle`, which is `joined.includes('idle')` over the
processes pane and so fails exactly when EVERY process is mid-call at the frozen step: asking that
question at every step of real `TraceRing` traces through the real `stateAt` puts the failure
condition at 13.8% to 47.4% of steps, rising smoothly with how busy the trace is rather than
needing any race. Two `--only` passes were drawn from the quiet end of that curve and read as
corroboration; the sweep that found it was the loaded end.

So **a flake is characterised by measuring its property, not by counting red sweeps.** The property
here is a total function over a trace and a step, which runs thousands of times under plain node
with no browser and no machine contention, and it answers WHY rather than how often — ten full
sweeps would cost eighty minutes to produce a worse number with no mechanism attached. It also
prices the sweep in advance: at ~25% a green `m32` is the likely outcome either way, so that line
of a sweep is close to uninformative and must not be reported as corroboration.

**The full suite is not reliably single-shot.** One of two full runs died mid-sweep with Chrome
dropping the CDP connection. **The tell is a tail of checks reporting BROKEN at 0.00 s** — the
first N green, then one `[BROKEN] … the channel to the page failed: connection closed mid-frame`,
then every later check BROKEN at 0 expectations. Re-run rather than reading it as a tree change.

**`pkill -f "showup-chrome-"` is a shared weapon.** It means "a harness-started Chrome", not "the
Chrome this run started", so it reaches a browser another run is driving. Measured 2026-12-05: two
agents in parallel ran it five and three times respectively, each obeying the rule, and each then
diagnosed the other's kills as load, for a day.

**Kill the stray harness too, which that command does not reach.** An interrupted
`scripts/check.py` keeps driving Chrome, and `pkill -f "showup-chrome-"` only takes the browser it
immediately relaunches. Measured 2026-12-04: an orphaned `--prove-failure` held ~1.5 GB of Chrome
and the next three `--only m14` runs came back BROKEN at 9 s, 4 s and 0.41 s — shorter each time,
which reads like a page defect getting worse. Killing the orphan freed 48,000 pages and the same
check came out ok in 8 s. So: `pgrep -f "scripts/check\.py"` before believing a BROKEN, and
kill by PID. **A BROKEN run measured nothing, so it is never evidence about the tree.**

**`pgrep -f` / `pkill -f` MUST NOT decide whether a run is live, for any verb.** The instrument,
its three misattribution incidents and the hold loop that parks forever on a reader are
`docs/PRACTICES.md` P14's, which also carries what this file never did: the failure direction
inverts with the verb, so one pattern is wrong in opposite ways for waiting and for killing. Kill by
PID, never by pattern. `lsof -p <pid> -a -d cwd` names a worktree and never an activity, so it is
necessary and not sufficient.

**Contention has two signatures and the tidy one is not the only one.** Measured 2026-12-11: two
sweeps started four seconds apart in different worktrees, one returning a tail of BROKEN at 0.00 s
and the other a single check BROKEN at 13 s with 15 of 22 expectations recorded, with
`pkill -f "showup-chrome-"` run in between. Each agent read the other's kill as a property of its
own subject. So the 0.00 s tail above is sufficient and not necessary — with several agents on one
machine, serialise by agreement: ask for the machine, and say when you are done.

**"The machine is free" expires the moment you start anything, and saying it is not a promise you
have kept.** Measured 2026-12-13: an agent finished a sweep, told a peer the machine was free, then
ran `bench/m35-touch/probe.py` twice — the one bench probe this file already says to serialise like
a full run — and the peer's `--only m32`, started on the strength of that message, came back BROKEN.
Both parties behaved well and the protocol still failed, because a declaration of freedom was read
as a standing state rather than a reading taken once. So the obligation is symmetrical: say when you
are done, AND say before you take Chrome again. A peer holding your "free" has no way to learn
otherwise — `pgrep` showed zero harness Chromes by the time the BROKEN was investigated, which is
the oscillating-quantity reading above.

**And "ask the other agents" is an incomplete diagnosis, not a complete one.** Every incident above
is between agents, so a reader meeting a tail of BROKEN has nothing in this file to recognise a
single-worktree cause by — and one exists: `bench/m35-touch/probe.py` launches its own Chrome per
phase, and four of its controls beside a sweep took the CDP channel down from ONE worktree, 32
BROKEN, no tree change. So the question is what else on this machine starts a browser, not only who
else does.

**A count of `showup-chrome-` does not settle it either.** `pgrep -fc "showup-chrome-"` was sampled
at 0 twice during a live sweep and read as "pre-browser"; it is equally consistent with between
browsers, since a sweep launches one per PHASE. One sample of an oscillating quantity is not
evidence about its state. **It is one browser per phase and not one per check** — measured in
`scripts/check.py`, where `cdp.Browser()` is entered once beside the phase's servers and every
check in that phase navigates the same page. That is also why `docs/PRACTICES.md` P11 is not stale:
order and shared state remain available as the explanation for an intermittent.

**Kill Firefox by its automation profile — `pkill -9 -f "showup-firefox-"`, on its own line.**
`pkill -f` matches the whole command line, so there are two hazards:

1. **`firefox` matches the shell running the command.** A compound
   `pkill -9 -f firefox; python3 …` contains the string in its own argv, so the shell kills itself
   and the run dies with exit 1 and no output at all.
2. **`"Firefox.app"` matches every Firefox on the machine, including the reader's own browser.**
   Measured 2026-12-01: `pgrep -f "Firefox.app"` matched 12 live processes, all belonging to the
   reader's `default-release` profile, and the system log recorded four SIGKILLs of
   `application.org.mozilla.firefox` in eight minutes during one run. **A harness may only kill
   what it started.**

`scripts/bidi.py` launches Firefox itself with `--profile $TMPDIR/showup-firefox-XXXX`, so that
prefix appears in the automation process's argv and in no other Firefox.

## Running it

Counts and durations go stale, so they are not written here. `python3 scripts/check.py --list`
prints the registered checks and their committed expectation floors; `--controls` prints every
negative control and what each proves. Measured 2026-12-11 from a full `python3 scripts/check.py`:
437 s wall, 34 of 34 passed, with `m2` 123.2 s, `m15` 33.4 s, `m17` 33.3 s, `m19` 20.4 s and `m7`
19.2 s the slowest.

The block below mixes comment columns — the Firefox second-engine rows comment at column 50, most
others at 34 — and a comment continues across lines at its own column. **A row MUST NOT be put
between a comment's head and its continuation.** No gate catches it: a severed comment is prose on
both sides of the cut, so `check_links.py` and `check_style.py` both pass over the split, and the
deeper-indented remainder reads as a fragment belonging to nothing. M35's rows split
`bench/m32-strace/firefox-strace.py`'s four-line entry exactly that way, and the result was then
misread by its own author as damage that had already been there — the shallower column is what
manufactured the evidence for that reading.

```sh
scripts/publish.py                   # assemble build/publish: the OS and nothing else, copied
                                     # verbatim, so "no build step" holds
scripts/serve.py --root build/publish   # ...and http://127.0.0.1:8000/ is the OS, one endpoint
python3 bench/m30-endpoint/probe.py  # does the assembled site boot, and is it only the OS? (343)
python3 bench/m30-endpoint/probe.py --prove-failure   # ...four controls, each moving its subset
python3 bench/m30-endpoint/probe.py --control omit-buildconf   # THE DEPLOYED SITE THAT REMEMBERS
                                     # EVERYTHING A VISITOR SAVES: the storage flag left out of the
                                     # bundle, which boots, mounts and draws identically (395).
                                     # TWO clauses, because the file the origin serves and the
                                     # device the KERNEL chose are two readings
python3 bench/m30-endpoint/probe.py --control headers-without-csp    # the world that shipped:
                                     # COOP/COEP in `_headers` and no realm policy, so every
                                     # deployed realm can `eval`. `headers-csp-everywhere` is the
                                     # same file wrong the other way, `no-realm-csp` the wire (346)
python3 bench/m31-bin/probe.py       # can a reader run every program in /usr/bin and still
                                     # have a session? All 35 at the real prompt, one page load
                                     # each (~13 min). Scored on the page's latency, never on a
                                     # returned prompt: eight windowed programs hold it in the
                                     # foreground. 0.3-2.8 ms, none took the session (349)
python3 bench/m31-bin/probe.py --prove-failure  # ...and `yes` writing a LINE per syscall,
                                     # which cannot answer `page.evaluate("1")` at all


scripts/serve.py                     # then http://127.0.0.1:8000/www/ is the desktop
scripts/serve.py --name "$(git branch --show-current | sed 's/^worktree-//')"
                                     # A server put up for A human to review. Answers on
                                     # http://<branch>.localhost:<port>/www/, derives the port from
                                     # the branch so two reviews cannot collide, and rewrites the
                                     # served <title> so the TAB names the branch. Measured
                                     # 2026-12-15: eight anonymous servers across six worktrees and
                                     # three tabs all reading `web-os`. docs/PRACTICES.md P22,
                                     # docs/PROCEDURES.md procedure 9 step 6
python3 bench/review-server/probe.py # does the rename cost isolation or the boot? 7 clauses: the
                                     # derived port is stable across processes, the tab and the
                                     # listing name the branch, the loopback spelling 307s to the
                                     # named one, and the desktop actually comes up on it
python3 bench/review-server/probe.py --prove-failure   # ...three worlds: the tree without --name,
                                     # named-but-not-isolated, and the port derived with `hash()`.
                                     # Each declares the clauses it moves and the run scores it
scripts/serve.py --no-isolation      # omit the headers, to prove a check fails without them
scripts/serve.py --no-csp            # omit the process realm's policy, same purpose
scripts/serve.py --cacheable         # send no `Cache-Control` on assets, as the deployed origin
                                     # does, so a rig measuring browser-cache behaviour has an
                                     # origin that can produce one. The default `no-store` makes
                                     # that whole class of defect unreachable from here (385).
                                     # `/build.json` keeps `no-store` in both modes (359)
scripts/serve.py --ignore-range      # answer a ranged GET with a plain 200 and the whole
                                     # object, as the deployed origin does (347)

scripts/check.py                     # the suite
scripts/check.py --prove-failure     # invert every expectation; the run MUST report failures
scripts/check.py --list              # the registered checks and their floors
scripts/check.py --controls          # what negative controls exist and what each proves
scripts/check.py --only <name>       # one check, with a fresh browser
scripts/check.py --negative <name>   # one control's world
scripts/check.py --negative patched-no-opfs  # Constraint 364's registered control: the OPFS probe
                                     # forced false, and the boot must PROCEED. It was
                                     # `patched-required` until the kernel grew a RAM device, and
                                     # that control is now pointed at `OffscreenCanvas` — a row
                                     # with no substitute, because a window surface IS one (219).
                                     # Two optional-row controls and not one: cosmetic and
                                     # substitutable are two reasons
scripts/check.py --negative refusal-counter-undeclared  # the arm that counts a refused file tests
                                     # an identifier no scope declares, so reporting one
                                     # refusal panics the kernel. Moves exactly two (351)
scripts/check.py --negative no-census    # D7's own control: the census is not drawn at all.
                                     # 5 red and 53 intact — the trace is still read, paired and
                                     # drawn, which is the informative half
scripts/check.py --negative naive-pairing  # ...and an orphan exit dated from the window's start
                                     # instead of having its figure withheld: the invented
                                     # duration is 0.0 us, which reads as an instant call. 2 red
scripts/check.py --negative worker-unmeasured   # one worker fault drawn as three missing
                                     # capabilities. This control cannot assert the refusal — an
                                     # unmeasurable check may name no labels — so its partner is
                                     # `bench/shell-landing/firefox-preflight.py` (348)

python3 bench/shell-landing/stale-volume.py   # Does the desktop still come up on a volume a
                                     # previous boot left? Chrome, one profile, N consecutive
                                     # loads — the half of this product's lifetime no registered
                                     # check reaches, because `cdp.Browser`'s profile is a
                                     # throwaway removed on exit and www/m19a.html WIPES the OPFS
                                     # before it boots. A reader meets a used volume every time.
                                     # `--legacy-ref 4739cf6` serves the PRE-M26 build on load 1
                                     # and this tree after it on one origin — the returning reader
                                     # whose session tree is still at /Users/Default — and the
                                     # origin must not change between the two, or the second build
                                     # gets a fresh volume and the run measures nothing
python3 bench/shell-landing/warm-cache.py --url https://nickchafy.com/  # Does it boot in A BROWSER
                                     # That already has the site cached? Two browser launches over
                                     # ONE profile, because the DISK cache is what survives
                                     # quitting Chrome — `cdp.Browser(profile=)` exists for this.
                                     # The whole suite runs with the cache off (`clear_cache`
                                     # issues `Network.setCacheDisabled`), so this half of the
                                     # product is otherwise unmeasured. `--legacy-ref REF` fills
                                     # the cache from an OLDER build and serves this one on ONE
                                     # origin: the reader who visited earlier today (385)
python3 bench/shell-landing/warm-cache.py --prove-failure   # ...two POSITIVE controls, both of
                                     # which must stay clean: `fresh-profile` (no cache is ever
                                     # warm) and `clear-between` (the profile is kept and its
                                     # cache emptied, isolating the CACHE from the rest of a
                                     # profile). A LOCAL run needs `serve.py --cacheable`:
                                     # `no-store` means no browser stores anything, and the rig's
                                     # first two runs reported 0 of 8 failed over a world they had
                                     # not built. `refuse_an_uncacheable_origin` now refuses
python3 bench/shell-landing/stale-volume.py --prove-failure  # ...three controls. `term-refused`
                                     # patches the SERVED src/bin/term.mjs so win_create
                                     # short-circuits to -33, and it is the ONE that can go RED:
                                     # it is the check for www/shell.mjs's account collection, and
                                     # it asserts the thrown message carries
                                     # `{"why":"win_create: EMFILE","errno":33}` and not a bare
                                     # window count. `wipe-between` and `fresh-profile` are the
                                     # POSITIVE controls and must stay clean — they are what make
                                     # a red on load 2 mean the VOLUME and not the second load.
                                     # The wipe navigates to a same-origin 404 FIRST, because
                                     # `createSyncAccessHandle` is an exclusive lock and a wipe in
                                     # the document that just booted answers
                                     # NoModificationAllowedError

python3 bench/boot-screen/probe.py   # TWO SCREENS, IN THE RIGHT ORDER: constraint 459's console —
                                     # the capability rows as a kernel log, stamped off
                                     # `performance.now()` — and then the XP start-up screen over the
                                     # gap. 16 clauses, one browser. ONE is read on a load nothing
                                     # touched: a MutationObserver installed at document-start
                                     # records the raise, the cover and the take-down against the
                                     # console's own last row, because every layout reading forces
                                     # `[data-cover]` by hand and so would stay green over a page
                                     # that never raised the screen at all. The console's SHAPE is
                                     # read on the refusal, where it is terminal — a healthy load's
                                     # module ends in a top-level await, so the load event does not
                                     # fire until `body.live` is on and the stamps stop being drawn
python3 bench/boot-screen/probe.py --prove-failure   # ...six worlds, each patching ONE rule or one
                                     # statement in a copy of the real document and each declaring
                                     # the clauses it moves: the mark with no `vh` ceiling (the block
                                     # then overhangs by 27, 36 and 45 px at the three short
                                     # viewports), the reveal rule as a bare `display: flex` (which
                                     # leaves the picture over the console, over a refusal and over
                                     # the desktop it was covering), `stamp()` returning a constant,
                                     # the stamp written INTO the name cell — which is the shape that
                                     # makes `READ_PREFLIGHT` report the page and its own
                                     # expectations as disagreeing — the reduced-motion rule aimed at
                                     # nothing, and `Loading, please wait` printed before the verdict
                                     # is known. Every needle's count is asserted first, so a control
                                     # cannot pass having reached nothing
python3 bench/boot-screen/firefox-boot-screen.py   # the same two screens in the OTHER engine, which
                                     # is where a layout built from `min(320px, 46vh)` can disagree.
                                     # Firefox fits the same block at both ends, reaches the same
                                     # desktop, puts a refusal's verdict at 284 of 800 px, and draws
                                     # the same `attr(data-at)` stamps at the top left. The controls
                                     # and the OBSERVED raise stay in `probe.py`: a control is about
                                     # the rule, an engine about the rendering, and a second forced
                                     # copy of a clause is a clause about this file's own forcing

scripts/check_links.py               # every path reference in the 17 authored docs resolves, AND
                                     # every `path:NNN` anchor is verified two ways: against the
                                     # identifier its own sentence names, and against whether the
                                     # cited line was rewritten after the sentence citing it. ~8 s,
                                     # not sub-second — the second method is `git blame`
scripts/check_links.py --prove-failure    # ...7 mutants, each asserting its OWN declared problem
scripts/check_pages.py               # node --check over every www/*.html inline module (1 s)
scripts/check_pages.py --prove-failure    # ...and it MUST report the redeclaration it injects
scripts/check_modules.py             # EVALUATE every module under src/ and www/*.mjs in one node
                                     # process through the m20 loader (~1 s). `node --check` parses
                                     # and does not execute, so a `let` below the call that assigns
                                     # it is invisible to it and takes the whole desktop down (450).
                                     # `src/kernel/` and the pages are out of scope with reasons;
                                     # `LOAD_NEEDS` is the one in-scope exemption and names the
                                     # substring of the throw it owes
scripts/check_modules.py --prove-failure   # ...three mutants in real files, each caught by its own
                                     # clause, reverted in a `finally`
scripts/check_probes.py              # DOES EVERY NODE PROBE THAT DRIVES A PROGRAM STILL REACH ITS
                                     # SUBJECT? 27 probes, ~12 s, no browser. Not their verdicts —
                                     # each owns its own — but the one question none can ask about
                                     # itself: did it get far enough to have a verdict. Five sat on
                                     # main reaching ZERO clauses between them, 358 expectations
                                     # unreachable, while every registered check stayed green: a
                                     # switchable scheme gave every program three new demands on its
                                     # `env` and the pin gave `Surface` a fourth, and the doubles met
                                     # none of them. **THE EXIT CODE IS NOT THE TEST** — a probe that
                                     # fails a clause exits non-zero having measured everything, as
                                     # `bench/m3-provider/probe.mjs` does and did before this — so
                                     # the test is the STACK TRACE. A verdict-string match was tried
                                     # first and called five healthy probes dead: the 20 share no
                                     # reporter, so a pattern over them is a contract none signed.
                                     # The set is DERIVED from which probes mention `src/bin/`, and
                                     # `FLOOR` refuses one that has shrunk, an empty set passing
                                     # everything being this file's own failure mode
scripts/check_probes.py --prove-failure   # ...two controls, each re-breaking one double in a real
                                     # file and reverting in a `finally`, each declaring the probes
                                     # it makes unreachable: `no-sigaction` moves 4, `no-owner-
                                     # document` moves 1. Both guards are shown able to REFUSE — a
                                     # drifted needle exits rather than passing over a control that
                                     # reached nothing, and a shrunken set exits 2
scripts/check_ceilings.py            # DOES EVERY WINDOWED PROGRAM'S WATCHDOG BOUND IDLE TIME, and
                                     # is its default the shared one? A deadline in src/bin/ is a
                                     # watchdog, not a lifetime: a reader closes a window or kills
                                     # it, and the ceiling catches only a program that lost its
                                     # window loop. Thirteen constants with six values, most
                                     # measured from the program's START, meant a reader met it
                                     # constantly -- a double-clicked .png closed after 5 min (471).
                                     # The windowed set is DERIVED from `win_create` and never
                                     # listed; exemptions are data, each with what makes it correct
scripts/check_ceilings.py --prove-failure  # ...four mutants in real files, each scored on the
                                     # problem naming ITS OWN program: the img mutant first passed
                                     # on a message about `files`, a standing problem in another
                                     # file, so the run now refuses a dirty tree before mutating
scripts/check_practices.py           # docs/PRACTICES.md carries an incident and a staleness test
scripts/check_practices.py --prove-failure   # ...and it MUST catch the five bad rules it injects,
                                     # each scored against the clause it is about and not on
                                     # whether the linter said anything at all (P16)
scripts/fsfuzz.py                    # the fs codecs under node + 10k torn journals. No browser
scripts/mkicons.py                   # write the icons; --check is the drift gate
scripts/mkpdf.py                     # write the sample document; --check is the drift gate
scripts/bidi.py                      # Firefox with real trusted input, and its own self-test

node bench/m7-win/probe.mjs          # the window table and one window, under node
node bench/m8-surface/probe.mjs      # the surface accounting and the display-list codec
node bench/m9-modal/probe.mjs        # the stack, owner chain and blocker walk
node bench/m10-data/probe.mjs        # object lifetimes, format refusals and drag edges
node bench/m12-governor/probe.mjs    # the accounting, both hysteresis edges, the degrade order
node bench/m17-wheel/probe.mjs       # the clip reset between batches
node bench/m19a-seed/probe.mjs       # the seed gate, scored against six mount worlds
node bench/ramdisk/probe.mjs         # The RAM device under the real `makeIoCore`: 44 clauses over
                                     # a real journal, a real SAB and the real zero-copy path, in
                                     # plain node. Its two controls patch a COPY of the real
                                     # `src/kernel/ramdisk.mjs` and each declares the clauses it
                                     # moves — `--control no-lock` drops the per-name exclusive
                                     # handle constraint 47 rests on, `--control no-sparse` drops
                                     # the zero-fill. The second found a defect in the probe's own
                                     # selfTest: the clause ran on a freshly allocated buffer,
                                     # where a gap reads as zeros whether or not anything fills it
node bench/m21-bin/probe.mjs         # can a delete-to-Bin survive a torn journal? (309, 310)
node bench/m21-abi/probe.mjs         # `utimes` and `realpath`, every refusal asserted separately
node bench/m23-blit/probe.mjs        # `DL_BLIT`'s codec, its five refusals and the payload map
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m38-screensaver/probe.mjs
                                     # M38: does a desktop notice nobody is there, and does the
                                     # saver STAY up once it is? 65 clauses over the real WinMgr
                                     # with an INJECTED CLOCK, so both edges of a ten-minute
                                     # timeout are reachable in microseconds rather than being
                                     # structurally untestable. The loader is load-bearing:
                                     # `src/bin/screensaver.mjs` imports `/src/abi.mjs` by a
                                     # server-absolute path, so a plain `node` run fails to resolve
                                     # rather than reporting a smaller number
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m38-screensaver/probe.mjs --controls
                                     # ...six, each declaring the clause subset it moves and
                                     # scored BOTH ways: the declared clauses must move and every
                                     # other clause must hold. `idle-from-any-syscall` is the
                                     # design this one replaced and the sharpest — a blanked saver
                                     # survives 0 of 1,000 frames there (456), with nothing thrown
                                     # and `/proc/idle` reading correctly throughout. Its FIRST
                                     # version was INERT: it renamed `noteInput` and defined an
                                     # identical one beside it, so it patched a real file, matched
                                     # its needle exactly once, and changed nothing. The gate
                                     # caught it as two declared clauses that held.
                                     # `every-input-is-a-press` and `a-move-is-a-press` are the
                                     # two halves of `#readerPressed` and are scored by an EXACT
                                     # PAIR of totals accumulated from the records actually fed:
                                     # the obvious clause, that the press count is a subset of the
                                     # input count, HELD under both, an inequality with thousands
                                     # of records of slack not being crossable by breaking half a
                                     # predicate (472)
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m38-screensaver/timings.mjs
                                     # WHEN DOES THE SCREEN GO DARK, AND WHAT BRINGS IT BACK? The
                                     # two settings, driven through `src/bin/screensaver.mjs`' own
                                     # `run` with `performance` REPLACED by a settable counter —
                                     # asserted in force at startup or the run exits 2 — so a
                                     # twenty-second timeout and a one-second grace are both
                                     # reachable in microseconds. 27 clauses: the default, the
                                     # stored value, a flag beating the file permanently while the
                                     # field it did not name still follows it, a mouse crossing a
                                     # blanked desktop NOT waking it, both edges of the grace in
                                     # one run, a zero grace, the two `--set` writes, `--timings`,
                                     # and a broadcast that could not be made still leaving the
                                     # timings written. The double delivers one real `WEV_CLIENT`
                                     # built with `dprFixed(1)`, because a double whose `win.read`
                                     # always answers `[]` is a saver that paints nothing and
                                     # reports zero frames over correct code (98)
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m38-screensaver/timings.mjs --controls
                                     # ...four. `grace-queues-the-press` is the sharpest and is the
                                     # design the forgiveness replaced: the press inside the grace
                                     # is remembered rather than forgotten, so the saver comes down
                                     # the instant the grace is up, over an event from before it
                                     # began. `timeout-ignores-the-setting` is why one clause pins
                                     # its own timeout with `-t 3` — the stored-GRACE clause
                                     # depended on the stored TIMEOUT too, so that control reached
                                     # it and the gate refused the declaration
python3 bench/m38-screensaver/product.py   # DOES THE SCREEN ACTUALLY GO DARK ON THE PRODUCT, after
                                     # sitting still for the stored timeout? The one reading nothing
                                     # else takes: `www/m38.html` spawns the saver ITSELF and every
                                     # clause on it was green while the bare URL ran none at all
                                     # (472). It sits still and polls, which is sound rather than
                                     # lucky — the idle clock is fed from `WinMgr.feed` and nothing
                                     # else (456), so `Runtime.evaluate` moves it not at all.
                                     # Measured: blanked 21.5 s after navigation with a 1.7 s boot,
                                     # which is 20 s of KERNEL uptime — on a fresh load no input has
                                     # ever arrived, so `idleMs()` answers `K.now()` and the FIRST
                                     # blank is timed from kernel start. A clock started after the
                                     # boot reads that as 18.8 s and scores a correct saver red.
                                     # Not registered, for `stale-volume.py`'s reason: it costs the
                                     # timeout in wall time, and the structural half is `landing`
scripts/check.py --negative saver-unstaged   # ...and the world as it shipped: `DESKTOP_PROGRAMS`
                                     # without its `screensaver` entry, which is `stageDesktop`'s own
                                     # default and exactly what the product passed for a milestone.
                                     # It moves EXACTLY ONE clause and leaves 27 intact — the desktop
                                     # boots, the icons draw, every help file is readable and every
                                     # menu row opens its window, because a saver that never runs is
                                     # invisible to everything that does not wait twenty seconds
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/control-panel/probe.mjs
                                     # CAN A READER CHANGE EITHER SETTING WITHOUT A PROMPT? The real
                                     # `src/bin/control.mjs` under a scripted keyboard and pointer
                                     # with a recording `spawn`, in plain node. 22 clauses, and the
                                     # press targets come from the program's OWN metrics — a probe
                                     # spelling a row's y is a probe about a layout it invented.
                                     # It asserts the strip's inverse, that the gap between two
                                     # tabs selects NEITHER, that no tab overlaps the rows, which
                                     # flag each row writes, both directions of the ladder, that
                                     # arrows do nothing on the Appearance page, that a value off
                                     # the ladder steps to the NEAREST rung, and that the drawn
                                     # value does not move on a press — it moves when the re-read
                                     # does (449)
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/control-panel/probe.mjs --controls
                                     # ...four. `panel-writes-the-file` moves SEVEN clauses and the
                                     # breadth IS the subject: this program's whole effect is an
                                     # argv, so a panel that writes the file itself moves every
                                     # clause about what it spawns. `row-count-is-the-tallest-page`
                                     # had to assert `account.cursor` as well, the pointer branch
                                     # moving the cursor BEFORE it calls `choose`: the step and
                                     # spawn counts it declared first are `0, 0` in both worlds,
                                     # `SAVER_ROWS[2]` being `undefined` either way
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/assets.mjs
                                     # M37's decode and renderer measurement, taken before the
                                     # page existed: 35 clauses over Freedoom's own 27.46 MB file
                                     # in plain node. Every asset the visuals rest on fails
                                     # silently into a plausible picture -- a patch decoded without
                                     # its pad byte still draws, a BSP descent with the partition
                                     # sign inverted still finds a subsector -- so each is asserted
                                     # against something that is not the decoder's own arithmetic.
                                     # It also sweeps all 36 maps at 8 headings and requires every
                                     # pixel of all 288 frames written, read off an explicit
                                     # coverage mask: a palette-indexed frame has no spare
                                     # sentinel, and two earlier measurements using one each
                                     # reported correct code as broken
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/assets.mjs --controls
                                     # ...the five breaks and the readings each declares it must
                                     # move and must not. `strip-row-offset` is the gate on the
                                     # payload addressing rather than the picture: it moves exactly
                                     # one reading, `16000,16000,16000,16000 of 64000` to
                                     # `16000,0,0,0 of 64000`, printed on the passing path
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/move.mjs
                                     # can a player walk the level the way Doom's player did?
                                     # 8 clauses over 5 real maps with a seeded walk, so a
                                     # control's numbers are comparable. 5,862 accepted moves and
                                     # 0 one-sided lines crossed -- checked by a segment
                                     # intersection sharing no code with the mover
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/controls.mjs
                                     # can a player use Doom's own controls, and pick anything up?
                                     # 29 clauses under plain node. The run and strafe clauses
                                     # compare against the WALKING figure rather than a constant,
                                     # so a port scaling both by one wrong number still fails, and
                                     # the pickup clauses assert the REFUSALS -- a stimpack at full
                                     # health is left on the floor, and an engine that always
                                     # collects looks identical on the first touch (393). It also
                                     # PRICES the draw batch: the widest frame a pickup can draw is
                                     # 11 ops of `DL_MAX_OPS`' 2043, measured from the longest
                                     # message in `PICKUPS` rather than assumed, because a sibling
                                     # session shipped a blank window by pricing a row at 2 ops
                                     # where it emitted 4 and the kernel refuses an oversize batch
                                     # WHOLE. **The inequality is not the gate** and its own control
                                     # proves it: under `--control hud-op-miscount` the batch goes
                                     # 11 ops to 10 and `batchFitsTheCeiling` HOLDS, because 2,000
                                     # ops of margin cannot be crossed by any plausible edit. What
                                     # guards it is the ARITHMETIC clause -- `hudOps` emits what
                                     # `textOpCount` predicts for the same strings `statusLine`
                                     # draws -- since the real defect is an estimate disagreeing
                                     # with an emitter about one row, and `textOpCount` being
                                     # `1 + ceil(len / DL_TEXT_BYTES_PER_OP)` makes the cheapest
                                     # run TWO ops and not one
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/controls.mjs --controls
                                     # ...five breaks. `no-run` is the tree as it shipped, with
                                     # `run: []` bound to nothing, and it moves the run ratio
                                     # alone; `always-collect` and `collect-keeps-the-thing` are
                                     # the two separable halves of a pickup, which is why
                                     # `clipSecondTouch` holds under the first and moves under the
                                     # second -- it was declared on the wrong one and the gate
                                     # refused the run
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m37-doom/specials.mjs
                                     # do a level's own numbers behave? 8 clauses: a door opens to
                                     # four below the lowest surrounding ceiling and not its own,
                                     # waits and shuts; a lift returns; a one-shot line is spent;
                                     # a locked door names its key. The sharp one is that a shut
                                     # door is a sector no player can stand in and opening it makes
                                     # one -- reachability was tried first and measured the map
node bench/m37-doom/mapfacts.mjs     # what the shipped WAD and its maps say about an AUTOMAP,
                                     # before one is written. Three readings
                                     # `docs/designs/doom-automap.md` cites and nothing else: it
                                     # prints numbers and never passes or fails, so it carries no
                                     # clause and no control. Two of the three were going to be
                                     # assumed and both would have been assumed WRONG -- the
                                     # shipped WAD carries 0 of the 10 `AMMNUM*` lumps
                                     # `AM_loadPics` caches, and no map's blockmap origin is a
                                     # multiple of the 128 `AM_drawGrid` phases to. The third is
                                     # the per-frame walk `AM_drawWalls` owes: 4,337 linedefs on
                                     # E1M7 against a 28 ms tic the renderer uses 2.37 ms of
node bench/range-optional/read-ceiling.mjs
                                     # does a mount notice it read only the first part of an
                                     # object? 8 clauses over two real node:http origins, one
                                     # honouring Range and one ignoring it. The defect it is about
                                     # shipped: READ_CEILING was 1 MiB, so the 7,345,679 B WAD
                                     # mounted as 1,048,576 B with /usr reporting `ok: true` and
                                     # nothing raised -- every response correct, and what the 206
                                     # promised was a prefix
node bench/range-optional/read-ceiling.mjs --prove-failure
                                     # ...one control per guard, since `readRange` and `sliceWhole`
                                     # cannot share an expression and the 200 path is the one the
                                     # deployed origin takes. Each declares its subset; a drifted
                                     # needle exits 4
node --experimental-loader ./bench/m20-verbs/loader.mjs scripts/trimwad.mjs --check
                                     # the shipped WAD is still what trimwad derives, byte
                                     # for byte. It needs the loader because it imports the
                                     # decoders from a program, and a program imports
                                     # `/src/abi.mjs` by a server-absolute path
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m32-strace/probe.mjs
                                     # M32's measurement, taken before the program existed: five
                                     # ways a trace viewer draws a clean picture of a wrong
                                     # reading, against the real TraceRing and renderTrace. 40
                                     # clauses, and it audits the corpus — 12 lessons claim all 65
                                     # syscalls, each exactly once (352-355)
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m32-strace/probe.mjs --control
                                     # ...the naive pairing beside the honest one; it refuses
                                     # (exit 4) if the two agree, since a fixture with no orphan
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/fs-observe/probe.mjs
                                     # can the filesystem be observed honestly from inside it?
                                     # 104 clauses over a real vfs, a real journal and a real
                                     # mount table in plain node: what `/proc/fsstat` publishes,
                                     # what it refuses, that it is regenerated per read, that its
                                     # blob-table cap bites and says so, and that a torn journal
                                     # is reported as torn. It also asserts the two tenses are
                                     # separable and that an absent key is never drawn as a zero
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/fs-observe/probe.mjs --controls
                                     # ...lists the four controls and the subset each declares;
                                     # `--control <name>` is what runs one, and a run asserts the
                                     # declared clauses moved and every other clause held.
                                     # `clean-over-torn` is the sharpest — a clean replay reported
                                     # over a discarded tail, D7's shape on the filesystem
node bench/writable-base/probe.mjs   # CAN A READER EDIT THE SYSTEM ITSELF? The ephemeral build's
                                     # writable /usr, /etc and /bench (397) through the REAL
                                     # dispatch table under plain node: 209 clauses over the real
                                     # `mountProvider` and the shipped manifests, in BOTH worlds —
                                     # with a store and without one, since the without-store world
                                     # is what keeps ~20 existing EROFS gates honest. Each fd verb
                                     # is asserted by its OWN name, which are not all the same:
                                     # `write` ENOSYS, `pwrite` EROFS, `ftruncate` EINVAL
node bench/writable-base/probe.mjs --controls   # ...six, and the one none of the others catch is
                                     # `store-not-the-reader`: a store that is not the object
                                     # `lookup` reads, where every VERB answers 0 and only a
                                     # READER afterwards sees it, so a probe that wrote and read
                                     # one fd back would pass over the whole broken world. It
                                     # patches the shipped providerfs.mjs, because a world
                                     # assembled in the probe is one the probe designed rather
                                     # than one `mountProvider` can produce
python3 bench/writable-base/accept.py   # ...AND THE SAME QUESTION AT A REAL PROMPT, both arms. It
                                     # publishes its own bundle and starts BOTH origins, since the
                                     # two differ by one generated file and a stale build/publish
                                     # makes the ephemeral arm a reading about a previous assembly.
                                     # ctrl-S on /usr/doc/doom.txt saves, `cat` reads the mark back
                                     # in another process, a reload restores the file — and the
                                     # developer tree answers EROFS to the same keystrokes. THE
                                     # SECOND ARM IS NOT A COURTESY: without it the first cannot
                                     # tell a writable base from a system where nothing is read-only
node bench/m28-upload/probe.mjs      # what does a drop do when one of its files is refused? a
                                     # real TmpFS and a real mount table under node (351)
node bench/m28-upload/probe.mjs --control broken-counter   # ...the typo as it shipped, with the
                                     # subset it moves declared per clause
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/wchan/probe.mjs
                                     # can a view say what is blocked on what, without inventing
                                     # any of it? 55 clauses over a real `src/kernel/pipe.mjs`
                                     # that really parks and the real `/proc` renderer, in plain
                                     # node. The subject is parking, so a double that answered a
                                     # parking call could not stand in for the kernel (98) — which
                                     # is what `--control gentle-double` is. It also measured the
                                     # thing the shape suggests and the kernel cannot do: both ends
                                     # of a pipe are never parked at once, because `write` hands
                                     # its bytes to a parked reader before it looks at the ring
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/wchan/probe.mjs --control no-pipe-id
                                     # ...the tree before `pipe:` was published: a parked reader on
                                     # a pipe, and nothing saying which or who holds the other end.
                                     # `gentle-double`, `assume-enter` and `scan-truncated` are the
                                     # other three, each declaring the clause subset it moves
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/probe.mjs
                                     # can a PDF be read with no font rasterizer, and does it say
                                     # what it could not read? 47 clauses over the real
                                     # `src/views/pdf.mjs` under plain node. Two corpora: the
                                     # shipped `src/share/sample.pdf`, whose every figure is
                                     # `scripts/mkpdf.py`'s, and in-memory fixtures for the three
                                     # structures that cannot be written legibly by hand -- a
                                     # cross-reference STREAM with a PNG predictor, an OBJECT
                                     # stream, and a subset font with a `ToUnicode` CMap. The
                                     # inflate is scored by round-tripping what `node:zlib`
                                     # compressed, an INDEPENDENT encoder being the strongest
                                     # check available on a decoder
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/probe.mjs --controls
                                     # ...the seven controls and the clause subset each declares.
                                     # Four are defects this tree really shipped, found by reading
                                     # real documents and not by inspection. `no-png-predictor` is
                                     # the sharpest: it made the table clause fail only once that
                                     # clause asserted the SCAN was never needed, `object` having
                                     # a scan fallback that opens a document over a table pointing
                                     # nowhere. `no-inflate-ceiling` RAISES the limit rather than
                                     # deleting the guard, because deleting it alone spins forever
                                     # at the allocation cap and a control that hangs reports
                                     # nothing
node bench/pdf/chars.mjs             # WHICH CHARACTERS A PAGE CARRIES, and which the advance
                                     # table cannot price. Needs the m20 loader. Prints and never
                                     # passes or fails, so it holds no clause and no control
                                     # (`bench/m37-doom/mapfacts.mjs`' shape). It exists because a
                                     # reader asking "31 substituted of what" had no way to see the
                                     # set, which is how an ASCII fold that drew 19 of a resume's
                                     # bullets as `o` survived a 58-clause probe. Measured on
                                     # `src/skel/Desktop/Resume.pdf`: 19 U+25E6, 5 U+2022, 5 U+2013,
                                     # 2 U+2192, and `substituted` 0
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/viewer.mjs
                                     # CAN A READER SCROLL AND ZOOM THE DOCUMENT, and does a key
                                     # that cannot move the page leave the window alone? 33 clauses
                                     # over the real `src/bin/pdfview.mjs` `run()` against doubles,
                                     # in plain node. The window double RESOLVES EACH BATCH'S BLITS
                                     # the way the kernel does — all six strips of one frame share
                                     # one data-object fd, so a double keeping the last payload per
                                     # fd reads every strip as the 97-row tail and reported 372 of
                                     # 0 rows written. Every gesture is scored against a BASELINE
                                     # run at the same zoom with no gesture, since an absolute
                                     # scroll includes wherever `+` left the reader
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/viewer.mjs --control band-says-everything
                                     # the band carrying every count again, which is what a reader
                                     # met as `31 substituted` with nowhere to find out what it
                                     # meant. ONE clause moves and the panel goes on working: a
                                     # control that emptied both could not tell "the band says too
                                     # much" from "nothing says it anywhere"
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/pdf/viewer.mjs --prove-failure
                                     # ...seven controls, each patching a COPY of the program and
                                     # declaring the clauses it moves, scored BOTH ways.
                                     # `the-tree-as-it-shipped` carries TWO needles and is the only
                                     # world that reproduces what the reader saw: the repaint guard
                                     # and the page crossing each stop Down redrawing a one-page
                                     # document on their own, so either alone is a control that
                                     # moves nothing
python3 bench/pdf/blink.py           # ...AND THE BLINK AS FRAMES, which node has none of.
                                     # SERIALISE IT LIKE A FULL SWEEP: it launches its own Chrome.
                                     # An in-page `requestAnimationFrame` recorder over the page
                                     # area, read out once at the end -- a per-sample
                                     # `page.evaluate` is a 15-18 ms round trip and takes one
                                     # sample per frame, which is what made three harnesses print
                                     # 0.0% (453). Two readings: `Surface.batches`, the renderer's
                                     # own record of whether the program drew, and the ink on eight
                                     # rows of the page area. **THE ASSERTION IS THAT THE INK DOES
                                     # NOT MOVE and not that it never reaches zero** -- a cleared
                                     # frame is rarely caught whole (352 of 2222 on one run, five
                                     # sixths of the page missing and an `ink == 0` test scoring it
                                     # clean), and a fraction-of-maximum threshold is ruled out
                                     # because a ZOOM legitimately changes the ink. A key that
                                     # moves nothing owes an IDENTICAL picture, so `lo == hi` needs
                                     # no constant. `+` runs in EVERY world as the positive control
                                     # and must both draw and MOVE the ink. **THE FIRST DOWN IS
                                     # SPENT BEFORE THE RECORDING STARTS**: it is a real change --
                                     # it puts the refusal on the band, which a reader must see --
                                     # so it owes exactly one repaint, and the subject is the
                                     # REPEATED press. Measured: the fixed tree holds 169 frames at
                                     # ink 2026 over eight more Downs, 0 batches
python3 bench/pdf/blink.py --control the-tree-as-it-shipped
                                     # ...and ONE control with THREE needles, which is the finding
                                     # rather than a convenience: the blink is two mechanisms and
                                     # neither is visible alone. The repaint guard removed by
                                     # itself redraws the SAME picture -- 56 wasted batches with
                                     # the ink constant at 2026, measured -- and the `DL_CLEAR` put
                                     # back by itself is UNREACHABLE, since with the guard in place
                                     # a key that cannot move the page draws nothing for a clear to
                                     # precede. Together: 56 batches and the ink dipping to 352 of
                                     # 2026, which is the window the reader reported. It patches
                                     # the SERVED file and reverts in a `finally` -- `serve.py`
                                     # reads from disk per request, so no build step stands between
node bench/m3-provider/probe.mjs     # the provider mount: reads six at a time, names the
                                     # lowest-indexed failure (350), and retries a transport
                                     # blip without masking a row the provider lacks (357)
python3 bench/m3-provider/origin-blips.py   # does the deployed origin ever fail a request for
                                     # an object that exists? 1 in 868, measured. A browser UA
                                     # is load-bearing: Cloudflare 403s `Python-urllib` (350)
node bench/range-optional/mangled-206.mjs   # what if a 206 contradicts its own `Content-Range`?
                                     # A reader's deployed site refused to boot in normal Chrome
                                     # and worked in incognito, with `wrong-byte-count (asked for
                                     # 64 B, got 0 B)` — and the origin sends no 206 at all (347),
                                     # so something between it and the kernel rewrote the response.
                                     # A real node:http origin and real `fetch`; only the address
                                     # is substituted. `--control no-recovery` is the code as it
                                     # shipped and must go red; `--control no-declaration` proves
                                     # the recovery reaches no other provider (385)
node bench/range-optional/probe.mjs  # does the filesystem mount from an origin that ignores
                                     # `Range`? Two real `serve.py` origins, all 56 of /usr's
                                     # objects compared byte for byte between them (347)
python3 bench/range-optional/drive.py   # ...and the bare URL in Chrome served `ranges = False`
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/m20-verbs/probe.mjs
                                     # the six verbs against fakes no gentler than the real thing

python3 bench/m11-glass/probe.py     # why the glass frame is four strips, as a measurement (255)
python3 bench/m12-governor/probe.py --headed   # what the blur budget binds on: area vs passes (266)
python3 bench/m16-resize/probe.py    # is a resize grip drivable, and at a dpr the run chose?
python3 bench/m17-wheel/probe.py     # what unit is a driven wheel delta? four deltas, three ratios
python3 bench/m18-keys/clickcount.py # which event carries the click count? both engines
python3 bench/m19-advance/probe.py   # can a column be fitted from a published table? (302, 303)
python3 bench/m19a-seed/probe.py     # what does copying the base cost? phase by phase
python3 bench/m21-bin/probe.mjs --control      # three control families over the Bin measurement
python3 bench/m22-switch/probe.py    # which Alt+Tab substitute is FREE? two runs per chord (312)
python3 bench/m23-blit/probe.py      # can a process decode an image, and in which state? (318)
python3 bench/img-formats/probe.py   # WHICH IMAGE FORMATS CAN A PROCESS ACTUALLY DECODE? Taken
                                     # before the drawing path: png, jpeg, gif, webp and svg read
                                     # out of /usr/share inside a real process in M6's stripped
                                     # realm, each compared to `logo.rgba`. png, gif and webp come
                                     # back pixel-exact, jpeg at a worst channel delta of 15, and
                                     # SVG IS REJECTED -- which is why there is no `DOBJ_SVG`.
                                     # Stating a MIME type changes no answer for any of the five
python3 bench/img-formats/bigfile.py # ...AND CAN A READER OPEN THE FILE THEY ACTUALLY HAVE? Three
                                     # noise PNGs sized either side of `DOBJ_MAX_BYTES` -- noise,
                                     # since flat colour compresses away -- dropped on a real `img`
                                     # window through `host-files` and then opened by the path that
                                     # staged them. TWO ROUTES AND TWO CLAUSES, because the reader's
                                     # report was two defects: a file-size ceiling nothing stated
                                     # (468) and a dragged-in file refused for its format (469)
python3 bench/img-formats/bigfile.py --controls   # ...one control per defect, each declaring the
                                     # case ids it moves ON EACH ROUTE. `object-round-trip` moves
                                     # the two over-ceiling fixtures on BOTH routes, a dropped path
                                     # being resolved by opening the file; `no-path-drop` moves all
                                     # three on the drop route and NONE on `-f`. A declaration keyed
                                     # by route and not pooled is the precision: pooled, either
                                     # control reads as having moved everything, and with one route
                                     # per control the first reads as an over-reach. Both were
                                     # written and both misreported a correct control
python3 bench/m26-desktop/probe.py   # the bare URL, looked at (docs/PRACTICES.md P12)
python3 bench/theme/legibility.py    # CAN A READER READ THE TWO THINGS A LIGHT DEFAULT PUT ON A
                                     # BACKDROP THAT DID NOT CHANGE WITH IT? A desktop name over the
                                     # wallpaper and a dog-eared corner over a selection band, both
                                     # found by a reader looking at the screen (448). TWO
                                     # INSTRUMENTS, because `Surface.report().runs` carries no
                                     # colour: the notch is read off `rects`' own `rgba`, and the
                                     # label's contrast off TWO photographs of one load — the
                                     # product, and the same page with the desktop frame hidden, so
                                     # the ink is found BY DIFFERENCE and the backdrop is the second
                                     # photograph at the same pixel
python3 bench/theme/legibility.py --controls   # ...and `--control <name>` runs one. The subsets are
                                     # disjoint, and `notch-in-the-paper` moving exactly ONE clause
                                     # is the precision: an unselected row's background IS the
                                     # paper, so a fix that painted every notch in the band's colour
                                     # would be the same defect pointing the other way
python3 bench/theme/switch.py        # DOES A SWITCH MOVE BOTH HALVES? 18 clauses over the three
                                     # surfaces — the prompt, the tray row and the control panel —
                                     # each driven as a real press and each read on two
                                     # instruments, because a program's colours live in `rects`'
                                     # own `rgba` and the chrome's in a computed
                                     # `backgroundColor`. The waits are BOUNDED and latch each
                                     # half's first sighting rather than sleeping: the program
                                     # repaints off the signal in 0.00-0.25 s and the chrome off
                                     # its 1 s poll in 0.51-1.02 s, so a fixed timer reads one
                                     # half mid-flight and scored a working panel red once in
                                     # three (449)
python3 bench/theme/switch.py --control no-signal      # ...the broadcaster deleted. It moves SEVEN
                                     # clauses and not the three a chrome-polls theory predicts,
                                     # and the run refusing the narrower declaration is the
                                     # finding: the tray row's LABEL is `desktop.mjs`' reading of
                                     # the same file, so with no signal the switch offers the
                                     # scheme already in force
python3 bench/theme/switch.py --control no-chrome-watch   # ...and the page's poll deleted: 3
                                     # clauses, the disjoint half. A clause comparing two readings
                                     # of every window's body colour HELD here, because a window
                                     # opened between them — `chrome_moved` compares the
                                     # INTERSECTION and refuses an empty overlap
python3 bench/surface-pin/probe.py   # DOES A WINDOW'S TEXT HOLD STILL WHILE THE WINDOW IS BEING
                                     # RESIZED? SERIALISE IT LIKE A FULL SWEEP — it opens two pages
                                     # and m37 mounts a 7 MB WAD, so it holds the machine for
                                     # minutes; a sweep beside it is how ONE worktree produces a
                                     # tail of BROKEN at 0.00 s with no tree change.
                                     # Two phases: the control panel's corner grip on
                                     # /www/, and doom beside files on /www/m37.html. The sampler
                                     # is an in-page `requestAnimationFrame` loop read out once at
                                     # the end, because a per-sample `page.evaluate` is a 15-18 ms
                                     # CDP round trip and so takes ONE SAMPLE PER FRAME — three
                                     # harnesses printed 0.0% and could not have printed otherwise
                                     # (453). The obvious clause is TAUTOLOGICAL after the fix, so
                                     # the three it asserts are the settled canvas still filling
                                     # the body, a scaling surface still stretched, and the rule
                                     # separating two surfaces in ONE document at ONE dpr
python3 bench/surface-pin/probe.py --control no-pin   # ...the tree as it shipped: 40 of 141 frames
                                     # resampled, worst 1.21%, and `files` back to `100%` beside
                                     # doom. It moves exactly three clauses and `doom` is NOT one —
                                     # a control that moved the scaling half would mean the rule
                                     # never separated anything
python3 bench/advance-measured/probe.py --engine firefox   # IS THE ADVANCE TABLE THE ONE THE
                                     # ENGINE WILL DRAW WITH? It opens a real document in a real
                                     # process and compares each run's INK against where the next
                                     # run on its line begins -- what a reader sees -- and never
                                     # one table against another, which agrees in every world.
                                     # **It refuses to run headless** (`--allow-headless` to
                                     # override, and the warning says why): an OffscreenCanvas and
                                     # a headless document resolve the system UI font to a face
                                     # that matches the committed table, so two rounds of
                                     # measurement across both engines and eleven ratios found
                                     # nothing. The finding was about the instrument
python3 bench/advance-measured/probe.py --engine chrome    # ...and the engine the committed table
                                     # was measured in, where the measurement moves it 0%
python3 bench/advance-measured/probe.py --engine firefox --control committed-table
                                     # ...the world as it shipped: the boot keeps the committed
                                     # table and one line of the document overruns by 58.8 px
                                     # against 0.7 px. It patches the SERVED module and reverts in
                                     # a `finally`, the page reading no query string (283), and
                                     # refuses the run if its needle does not match exactly once
python3 bench/m32-strace/drive.py      # the strace page driven directly: the account, the drawn
                                     # census, and a layout pass over `Surface.runs` in both
                                     # views — two runs sharing a baseline, or leaving the surface
python3 bench/m32-strace/drive.py --gestures  # ...and real keys on a live window: 15 clauses.
                                     # Left/Right walk one record, Home/End the ends, Enter goes
                                     # into a process, and a press on the timeline scrubs
python3 bench/m32-strace/drive.py --control overlap  # the layout pass's own served-bytes control.
                                     # It found a defect in the pass: the lesson band is
                                     # `--learn`'s and the pass read only the bare URL
python3 bench/m30-term/ctrlc.py      # does a cancelled command leave the next prompt on a line?
python3 bench/coep-tiles/probe.py    # the worked example: a real harness with a negative control

# Second-engine gates. Each takes --prove-failure. Run `pkill -9 -f "showup-firefox-"` on its
# own line first, never in a compound command.
python3 bench/shell-landing/firefox-landing.py   # can a reader open the desktop in Firefox?
python3 bench/shell-landing/firefox-preflight.py # does the capability worker run, and when it
                                                 # does not, does the page say so? `--url` reads
                                                 # the deployment with the same clauses (348)
python3 bench/shell-landing/firefox-storage-mode.py  # Which browser state refuses the OPFS sync
                                                 # handle? Four profiles, each a `user.js` on a
                                                 # throwaway profile — a storage mode is not
                                                 # reachable from a page, a query parameter or a
                                                 # served fixture, which is why `scripts/bidi.py`
                                                 # grew `prefs=`. Measured: a default profile gets
                                                 # the handle, `browser.privatebrowsing.autostart`
                                                 # and `cookieBehavior = 2` each refuse it with
                                                 # SecurityError and take EXACTLY that one row,
                                                 # sanitizeOnShutdown does not refuse it at all.
                                                 # The default-profile row is the positive control
                                                 # and runs every time: without it a machine that
                                                 # could not do OPFS would read as every mode
                                                 # being the cause (363). `--url` for a deployment
python3 bench/shell-landing/firefox-storage-mode.py --control ram-forced  # ...and does a reader in
                                                 # that mode still get a desktop? The two refusing
                                                 # modes reach `state: done` with three windows on
                                                 # `store: 'ram'`, and `ram-forced` patches THE
                                                 # KERNEL'S own probe so the ramdisk is exercised
                                                 # on a DEFAULT profile — the clause `refuse-page`
                                                 # cannot have, because that control patches the
                                                 # PAGE and the kernel probes the handle itself
                                                 # (364). Each control declares the subset it
                                                 # moves, including the clauses that MUST stay red
python3 bench/review-server/firefox-review.py    # IS `<branch>.localhost` A trustworthy origin in
                                                 # The second engine? Whether a host name is
                                                 # potentially trustworthy is a per-engine
                                                 # judgement, so Chrome's answer is not evidence
                                                 # about it — and an un-isolated origin leaves
                                                 # `SharedArrayBuffer` undefined and the desktop
                                                 # dead with every text clause green. Measured:
                                                 # isolated, 3 windows, tab named. P22
python3 bench/m14-shell/firefox-drive.py         # can a reader open anything? the launchers
python3 bench/m14-shell/firefox-hover.py         # can the pointer reach a thumbnail?
python3 bench/m17-wheel/firefox-scroll.py        # does the list scroll?
python3 bench/m18-keys/firefox-keys.py           # does a row open, and does the keyboard reach it?
python3 bench/m19-details/firefox-details.py     # does the Details view sort and light up?
python3 bench/m19a-seed-firefox/firefox-session.py  # can a reader change things, and do they stay?
python3 bench/m20-verbs/firefox-verbs.py         # can a reader right-click and actually do things?
python3 bench/m21-bin/firefox-bin.py             # can a file deleted by mistake be restored?
python3 bench/m22-switch/firefox-shell.py        # the whole shell in a second engine
python3 bench/m23-blit/firefox-views.py          # the file manager's views, search and trail
python3 bench/img-formats/firefox-formats.py     # ...and the same five formats in Firefox, through
                                                 # `verdict_of` IMPORTED from the Chrome probe, so
                                                 # the two engines are scored by one function. The
                                                 # SVG refusal is the row that matters: "The image
                                                 # could not be decoded" against Chrome's "The
                                                 # source image could not be decoded", which is one
                                                 # answer in two wordings and not two answers
python3 bench/m25-grid/firefox-desk.py           # can a reader drop a file and tidy an icon?
python3 bench/pdf/firefox-pdf.py                 # Does a PDF read inside a REAL process? The four
                                                 # things `bench/pdf/probe.mjs` cannot reach: the
                                                 # stripped realm, the allowlist, the provider
                                                 # mount, and a second engine. 13 cases -- nine at
                                                 # a real prompt on `--text`, whose output is WORDS
                                                 # rather than pixels, and an ink phase opening the
                                                 # window twice. **Its reading is the PAGE AREA and
                                                 # not the canvas**: a file with no pages still
                                                 # draws the status band, so a whole-canvas count
                                                 # cannot tell a drawn page from a drawn refusal --
                                                 # 176 colours against 166, a margin the band's own
                                                 # antialiasing accounts for. Above the band it is
                                                 # 14,342 px against 0. **The terminal MUST be
                                                 # re-focused before each command**: opening the
                                                 # viewer takes focus, and without the click the
                                                 # second command is typed into a window that reads
                                                 # `q` and nothing else, which the clause reported
                                                 # as "no window" over a program never asked to
                                                 # start
python3 bench/m37-doom/firefox-doom.py           # Does a Doom map render, and can a reader walk
                                                 # it? 29 of 29 of the page's own clauses at dpr
                                                 # 1 where Chrome drives at 2, and the rates
                                                 # agree (161.8 against 175.9 fps) -- what a
                                                 # geometry derived from measured rects looks
                                                 # like. It then drives the bare url with real
                                                 # trusted keys, because `?proofs=1` dispatches a
                                                 # synthetic `KeyboardEvent` in BOTH engines and
                                                 # so proves the handler and not the route from a
                                                 # keyboard. The presses MUST be spaced -- a
                                                 # press is one frame of movement (389), so eight
                                                 # in one `performActions` is one frame of turn
                                                 # and moved a single colour channel by 1 -- and
                                                 # the window MUST be raised by its taskbar
                                                 # button first, since `term` is staged last and
                                                 # the kernel cascades it over the canvas centre.
                                                 # Both reported a dead key path over a product
                                                 # that was fine
python3 bench/m32-strace/firefox-strace.py           # the strace, running the page's own clauses
                                                 # rather than a second opinion: 52 of 52 at
                                                 # dpr 1 where Chrome drives at dpr 2, plus
                                                 # the bare URL (301)
python3 bench/theme/firefox-switch.py            # can a reader change the appearance in a second
                                                 # engine? 15 of 15 at dpr 1, all three switches
                                                 # driven with real trusted input, and the two
                                                 # latencies reported per switch.
                                                 # `--prove-failure` PATCHES the two mechanisms on
                                                 # disk and reverts in a `finally`, because a
                                                 # proof world that wrote a bad word into the
                                                 # setting was overwritten by the first switch and
                                                 # so reached nothing (449)
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/seams/probe.mjs
                                     # can a reader re-divide a window without losing a section?
                                     # 53 clauses over the real `src/views/seams.mjs` and the real
                                     # `pressVerb` of all three views that have a seam, in plain
                                     # node. Five ways a draggable divider draws a clean picture of
                                     # a broken layout: an absolute position, a quantizing hit
                                     # test, a seam grabbable from another section, a grab that is
                                     # not sticky, and a clamp that inverts on a small window
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/seams/probe.mjs --control
                                     # ...six controls. Five patch the shared module and one patches
                                     # a VIEW — `wchan-seam-after-rows`, the world where the module
                                     # is correct and the press is answered by the row list, so the
                                     # divider is drawn and does nothing. It moves exactly the two
                                     # press-routing clauses: the reducer and the release are a
                                     # different wiring and hold. `inverted-clamp` carries TWO
                                     # needles, because the module's own `selfTest` refuses to load
                                     # in that world — which is the stronger guarantee and is
                                     # asserted as its own clause
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/columns/probe.mjs
                                     # can a reader re-divide a TABLE without being shown a figure
                                     # that is not the figure? 63 clauses over the real
                                     # `src/views/columns.mjs` and the real column tables of all
                                     # three views that have one, in plain node. Six ways a grid
                                     # lies: a budget resolved twice, an offset keyed by index, a
                                     # boundary keyed off alignment, a clip bounded by `max` alone,
                                     # two boundaries inside one grab zone, and a drag bound that
                                     # floors the distance between two ANCHORS rather than the room
                                     # a column gets. It asserts every boundary RESTS where the
                                     # view designed it, which is the clause that caught a gap
                                     # clamp moving six of wchan's columns with no drag and nothing
                                     # reporting it -- and it asks each boundary at its OWN bounds
                                     # and past them, which is what the 30-and-60 px drags above
                                     # could not see: a bound admitting a position where a column
                                     # gets ZERO characters satisfies every one of them. It also
                                     # calls each view's `render` and scores only a ReferenceError,
                                     # since a temporal dead zone is the one class a module import
                                     # cannot see and a short fixture is a TypeError
node --experimental-loader ./bench/m20-verbs/loader.mjs bench/columns/probe.mjs --controls
                                     # ...the nine controls and the subset each declares. Three
                                     # patch the module AND a copy of every view that imports it,
                                     # because `patched` alone writes `columns.controlN.mjs` while
                                     # the real views go on importing `columns.mjs` -- a control
                                     # attached to nothing, measured at `held intact: 54 of 54`
                                     # over a world it had not built.
                                     # `clip-without-a-mark` is the sharpest and the narrowest: a
                                     # silent cut is the same LENGTH as a marked one, so the budget
                                     # clause and the cut-to-exactly clause both hold in that world
                                     # and only a clause reading the cell's own TEXT can tell them
                                     # apart
python3 bench/m38-screensaver/firefox-saver.py   # does the screen saver come up in a second engine,
                                                 # and does a REAL key take it down? 15 of 15 at
                                                 # dpr 1 where the suite drives at 2. Two of the
                                                 # four defects `www/m38.html` found are
                                                 # engine-shaped — the saver's layer is a cascade
                                                 # question between a stylesheet rule and an inline
                                                 # style, and its geometry comes from a measured
                                                 # rect at a ratio the two engines disagree about.
                                                 # It is also the only rig that can deliver a
                                                 # TRUSTED key: the page dispatches a synthetic
                                                 # `KeyboardEvent`, which proves the route from
                                                 # `WinHost` inwards and nothing about the route
                                                 # from a keyboard. The key is aimed at the
                                                 # TERMINAL and never at the saver — a click lands
                                                 # on the saver because it covers everything, so a
                                                 # saver dismissed by its own event would satisfy
                                                 # the clause while the keystroke case stayed
                                                 # broken. Measured: `inputs: 97` over one run, so
                                                 # the kernel counted every trusted press the rig
                                                 # made
python3 bench/m38-screensaver/firefox-saver.py --prove-failure   # ...the z-index lift removed from
                                                 # BOTH its writers. It moves EXACTLY ONE clause and
                                                 # the narrowness is the value: the saver still
                                                 # appears, draws, repaints, covers the whole
                                                 # desktop by geometry and is still dismissed by a
                                                 # real key, and paints UNDER the taskbar. A proof
                                                 # that moved the geometry too would mean the two
                                                 # were never separate readings
node bench/m35-touch/probe.mjs       # M35: can a finger reach any of this? 57 clauses under plain
                                  # node over the real src/wm/touch.mjs — the edges a browser cannot
                                  # cheaply reach: a 7 px wander is still a hold, an 8 px one is a
                                  # drag, and a scroll can never become a grab
node bench/m35-touch/probe.mjs --control fill-by-window-size  # ...the superseded implementation,
                                  # kept verbatim as the control. It moves exactly ONE clause, and
                                  # that precision is the finding: the two tests agree about every
                                  # default window on every device, which is why the defect was
                                  # invisible until M16 drove an OVERSIZED frame (372)
python3 bench/m35-touch/probe.py     # ...and the same subject in a real Chrome over two viewports,
                                  # a phone and a tablet. 31 clauses, every gesture a real
                                  # Input.dispatchTouchEvent. Serialise it like a full sweep, not
                                  # like an `--only` run: it launches its own Chrome per phase, so
                                  # it holds the machine however much it looks like an ordinary
                                  # bench probe. Four of its Chromes beside scripts/check.py took
                                  # the CDP channel down and the suite reported 32 BROKEN — one
                                  # agent in one worktree, so this signature is self-inflictable
                                  # and not only a sign of another agent (`docs/PRACTICES.md` P14).
                                  # The tablet phase is not an extra: a phone's windows are
                                  # maximized and `.is-maximized .window-grip` is `display: none`,
                                  # so the coarse-pointer grip rule is unreachable from the phone
                                  # and a clause there scores a hidden element. Each phase gates
                                  # its own device and declares FATAL otherwise
python3 bench/m35-touch/probe.py --control no-touch-action  # ...the world where the browser claims
                                  # the drag: 3 clauses, and the caption moves 15 px of 150 (365)

# Live desktops, to type into at a real prompt
python3 bench/m7-win/drive.py --page m14 --live  # the Windows 7 desktop in a real headed Chrome
bench/m11-glass/shell.py             # `ls /usr/bin` at a real prompt on the Aero desktop
bench/m12-governor/shell.py          # type `winopen -n 4` and watch the glass go
bench/m10-data/shell.py              # `files &` and `img &`, and a real drag
bench/m9-modal/shell.py              # type `editor` and press its X; --clean inverts it
bench/m9-modal/shell.py --cmd "editor -p notes.txt" --save-as   # ...and the SAVE AS dialog, opened
                                     # with a real ctrl-shift-S. It asserts the renderer's own
                                     # record of what it drew (`Surface.runs`) and not the
                                     # screenshot: a drawn field and a live one are one picture.
                                     # It then presses ctrl-T and asserts WHERE THE TYPE MENU
                                     # LANDED, through `host.lastMenu`'s own `clientY` — at or
                                     # below the type row's drawn baseline and above the name
                                     # row's. **It drives at dpr 2 and that is load-bearing**: the
                                     # anchor crosses CSS px into surface px and `Math.round(v*1)`
                                     # is `v`, so at dpr 1 a correct conversion and a missing one
                                     # give the SAME point and the clause verifies nothing. The
                                     # unit error measured 650.0 against a 678.5 baseline — the
                                     # popup 28.5 px ABOVE the field it changes, with nothing
                                     # raised anywhere (396). A RELATION between three drawn
                                     # positions and never a pixel against a constant (297)
bench/m9-modal/shell.py --cmd "editor -p notes.txt" --save-as --batch-refusal
                                     # ...Esc with eight printable keys behind it in ONE JS task.
                                     # The guard is `if (isSaveAs && !saveAs) continue;` and
                                     # patching it out takes four frames to ONE, 3 of 3 runs — a
                                     # better gate than the close dialog's 2 of 3, because every
                                     # printable byte behind the answer reaches `saveAs.stem` where
                                     # only some batches reach `dialog.focus`. A RED is conclusive
                                     # and a green is weak evidence (396, `docs/PRACTICES.md` P11)
python3 bench/m14-shell/coreutils.py # mkdir, rm -r, cp, mv, sort, uniq at a real prompt
```

**`serve.py` defaults to the repository root**, resolved from its own path rather than the caller's
cwd, so it works from any directory and `/www/`, `/mockups/` and `/bench/` are all reachable from
one server. That default exists because `www/m0.html` imports `/src/abi.mjs` and `/bench/...` and
cannot be served from `./www`. Dot-prefixed paths 404 and are hidden from listings, since the root
contains `.git`.

`bench/syscall-contention/probe.py` binds its own server on the right root. `www/m0.html` carries a
module-graph preflight, so serving it from the wrong root says which imports 404'd rather than
rendering a blank screen.

`python3 -m http.server` **will not work** — it cannot send COOP/COEP, so `SharedArrayBuffer` is
undefined and nothing boots. `www/index.html` gates the desktop behind a preflight that refuses to
proceed and says which capability is missing, so that failure reads as a sentence rather than a
blank page.

## When a constraint looks wrong

Measure it. Do not reason it away, and do not assume the number in `docs/CONSTRAINTS.md` is stale
because it is inconvenient.

Every figure there names the harness that produced it, on Chrome 157 / macOS 26.7.2 / Apple M2
Pro / 120 Hz / dpr 2. If your machine differs, say so beside the new number rather than replacing
the old one. If a constraint is genuinely falsified, update it, cite the evidence, and note the
correction — `docs/CONSTRAINTS.md` already carries one 4× arithmetic error caught and fixed that
way.

## Scope

Milestone order is risk order: the riskiest assumption is tested first, which is why M0 is one day
and comes before anything else. Do not reorder to get something visible sooner — M4a already
exists for that reason.

Finish a milestone's proof and its negative control before starting the next. **A milestone without
a failing-capable check is not done**, however much of it is written. `audit()` enforces this:
every row in `MILESTONES.md`'s status table must be claimed by a registered check or named in
`MILESTONE_EXEMPT` with a reason.

**The local server is restarted when a milestone is called done** (`docs/PRACTICES.md` P1), with
the URL reported. A server started mid-session is rooted at the worktree it was launched from and
outlives the session that started it, so a reader following an old URL is pointed at a tree nobody
is working in. It does NOT make a reader's page current — `scripts/serve.py` already sends
`Cache-Control: no-store` and reads from disk per request, so what goes stale is the LOADED page.

**The practices are reviewed at the same moment**: a review with its own schedule is a review that
does not happen. The review deletes the rules whose `Stale when:` has come true, in that change,
and records what it deleted.

## The development lifecycle

**`docs/PROCEDURES.md` procedure 9 is the order a change travels in, from an ask to `origin/main`,
and it is the one procedure every other one sits inside.** Eight steps; the two that are a person's
are named as such. The three an agent most often skips:

- **Settle an ambiguous ask before building either reading of it** (P23). An ask with two readings
  gets a question; an ask with one does not. The test is whether the two readings would make you
  build different mechanisms.
- **Branch off `origin/main`, never off local `main`.** Measured 2026-12-15: local `main` was 7
  commits behind, and 142 behind the day before. Every worktree pushes its own branch and nothing
  pulls.
- **Put the review server up named for the branch** —
  `scripts/serve.py --name "$(git branch --show-current | sed 's/^worktree-//')"` — and hand over
  the `<branch>.localhost` URL (P22). A URL that names no branch tells a reviewer nothing about
  which of the open worktrees they are looking at, and the tab says `web-os` for all of them.

**An agent does not pass its own review.** Step 7 ends when the human says so, and "it was observed
to work" is what the agent owes them, never "it should work".

## Path conventions in the docs

Three kinds of path appear, and two of them do not exist in this repository.

- **`docs/…`, `scripts/…`, `src/…`, `bench/…`, `www/…` in `CLAUDE.md`, `README.md`, `CONTEXT.md`,
  `PLAN.md`, `MILESTONES.md`, `docs/CONSTRAINTS.md`, `docs/ABI.md`, `docs/DECISIONS.md`** — paths
  in *this* repo, written **relative to the repository root** wherever they appear. Some are
  forward references to files a milestone has not created yet, and `MILESTONES.md` records each
  as owed.
- **`../webxp/…`** — the predecessor, a sibling checkout, also
  <https://github.com/nchafy/webxp>. Always written with the prefix in the authored docs.
- **Bare `src/…` or `scripts/…` inside `docs/designs/` and `docs/research/`** — these are
  generated artifacts kept verbatim as evidence, and a bare path in them usually means either a
  webxp file or a file that design proposed and which was never built. **Do not go looking for
  them here.** Resolve against the surrounding text; the authored docs above state what exists.
