# web-os

A browser-hosted operating system. Windows 7 surface, Linux-shaped runtime: processes with pids, a
syscall ABI, a POSIX-ish filesystem, a real shell.

Research and plan first, kernel second. The predecessor
([webxp](https://github.com/nchafy/webxp)) was designed after it was built, and became a good
window manager that was not an operating system.

The spine and the window half are done, through M25. `MILESTONES.md` carries the status table and
what each milestone owes.

```sh
scripts/serve.py          # then open http://127.0.0.1:8000/www/
```

**That URL is the desktop.** The preflight runs, then the Windows 7 shell comes up with a terminal,
Explorer, the task manager and the icon view on it. Every row in the start menu is `/usr/bin` as a
process read it.

`www/shell.mjs` is the one definition of what that desktop is made of; its `PROGRAMS` and
`DESKTOP_HELP` are frozen data a feature adds a row to. The landing page and the live modes of
`www/m14.html` and `www/m17.html` all import it, so a program that lands lands once.

The preflight checks seven capabilities the kernel needs and refuses with the name of the missing
one rather than a blank page. `scripts/serve.py --no-isolation` fails it on purpose.

**Edit mode: a save inside the OS lands in the working copy.**

```sh
scripts/serve.py --edit    # then edit /usr/... in the OS and save
```

Without it `/usr` is read-only and a write answers `EROFS`; the deployed site mounts `/usr`
*writable* but in RAM, so a save there is thrown away on reload. `--edit` is the third world: the
kernel asks the origin whether it will take a write (`GET /edit/`, 404 everywhere else — a mode
cannot be selected by URL, because `check_landing` asserts the landing page carries no query
parameter), and a `close` on a changed row writes the object back to the file it was read from.
Only the `path:` rows of `src/kernel/providerfs.mjs` are writable, so a file created inside the OS
after boot does not reach the repository. Off by default: a browser tab that can rewrite your
working copy is a thing to ask for.

**A host directory, mounted at `/mnt/host`.**

```sh
scripts/serve.py --host-dir ~/Documents/web-os-files
```

That directory appears inside the OS, and a file created in it lands on real disk — `echo >
/mnt/host/notes.md` at a prompt writes `notes.md` under the path you named. It is where a document
you author belongs: the session's own tree persists in the browser's volume and is reachable only
from the origin that wrote it, which is how three files authored on `~/Desktop` came to be invisible
to git and to every other program on the machine.

The mapping is what makes it work: `/mnt/host/notes.md` is `notes.md` and can be nothing else, so a
file created a moment ago has a path as good as one read at mount (470). `--host-dir` is refused
when it contains this repository — the OS would otherwise be able to rewrite the code it is running
— and unlink and rename answer `EPERM` for now, because the server grew no `DELETE` and a row
removed from the mount alone comes back at the next one. `docs/designs/HOSTFS.md` carries the rest.

The proof pages at `www/m0.html` through `www/m25.html` are the harness's to open, not a reader's.
A proof stages its own windows and then blocks waiting for a driver, so a person who opens one gets
fixture windows and a thrown `nothing performed the … gesture`; each page says so in a banner when
nothing drives it. The landing page carries no proofs and reads no query string.

## Read in this order

| File | What it is |
| --- | --- |
| [CONTEXT.md](CONTEXT.md) | **Start here if operating systems are new.** What a kernel, process and syscall are; why a browser makes this hard. |
| [PLAN.md](PLAN.md) | Three options, the shared spine, and why the order is the order. |
| [MILESTONES.md](MILESTONES.md) | The tracker. What is done, what is next, the proof each milestone owes. |
| [CLAUDE.md](CLAUDE.md) | Working rules for this codebase. Architecture invariants, conventions, verification discipline. |
| [docs/LEARNING-MODE.md](docs/LEARNING-MODE.md) | Option D — the learning mode, and the RV32I teaching machine behind it. |
| [docs/CONSTRAINTS.md](docs/CONSTRAINTS.md) | The numbered constraints. Normative — cite by number. |
| [docs/designs/REVIEW-FINDINGS.md](docs/designs/REVIEW-FINDINGS.md) | Critiques that survived adversarial verification. |
| `docs/designs/*.md` | Four long-form candidate architectures. |
| `docs/research/*.md` | Raw cited evidence; append-only. Re-derive the counts with the `research-urls` recipe below. |

## The thesis

A kernel boundary in a browser is not a virtual machine. It is a **synchronous syscall channel from
a process Worker into an asynchronous kernel Worker**: `postMessage` out, `Atomics.wait` on a
SharedArrayBuffer for the reply. Measured at **14–16 µs** against an idle kernel, faster than
asynchronous message passing.

The kernel is one thread serialising every syscall, so M0 measured the channel saturated:
**p99 255 µs at 16 concurrent processes** against a 500 µs bar, and 3.06 ms at 128, where queueing
dominates and the sharded-kernel question returns. The figure is
`bench/syscall-contention/probe.py`'s. The same harness is the negative control: with a 2 ms stall
in the kernel handler it returns `KILL` at **29,673 µs**. `docs/CONSTRAINTS.md` constraint 51.

That one mechanism is what daedalOS, OS.js, win32.run and RipenOS lack, and building it forces a
process table, fd tables, pipes, credentials, and a kill that kills. Running real Linux in a tab
(v86, CheerpX) answers a different question: a real kernel as a black box behind a serial cable,
where the host cannot see guest processes or route a window to a guest pid.

## Where the numbers come from

Every measurement in `docs/CONSTRAINTS.md` and `docs/research/gap-04.md` was taken on Chrome
157.0.8103.38 headless, macOS 26.7.2, Apple M2 Pro, 120 Hz, dpr 2, by a harness that asserts
`crossOriginIsolated === true` before timing anything and aborts rather than report a figure from a
non-isolated context. Each row names the script that produced it.

Published figures from elsewhere are labelled as such. Claims that could not be verified live in
the `could_not_determine` sections of the research files and in `PLAN.md` §10. A 4× arithmetic
error is recorded with its correction in `docs/CONSTRAINTS.md` constraint 49 and `PLAN.md` §9.

## What is already verified

- **The environment, then the product.** `www/index.html` proves isolation, SAB, `Atomics.wait` in
  a worker, and an OPFS sync access handle, each in the context it has to work in, then stages the
  desktop. `scripts/check.py --only landing` derives what the desktop owes from
  `src/bin/desktop.mjs`'s own allowlist, `/usr/bin` and the kernel's mounts, so a program that
  lands and does not reach the landing page turns it red with no list to edit.
  `--negative launcher-stale` is that world, built by patching a copy of the tree.
- **The syscall channel, under contention.** M0: a kernel Worker, process Workers it spawns as
  nested workers, and the SAB ABI, measured closed-loop at N ∈ {1, 4, 16, 64, 128}. ACCEPT.
  `bench/syscall-contention/`. `scripts/check.py --negative kernel-stall` keeps the negative
  control re-runnable.
- **The harness.** `scripts/check.py` — one registry, `--prove-failure`, and named negative
  controls over every check. Re-derive the counts with the `suite` recipe below. Every row of its
  own failure-mode table has been shown firing; a row whose detector cannot fire is the defect that
  table exists to forbid.
- **There is a Windows 7 desktop, and everything on it is a process.** The icons and the start menu
  are rows `/usr/bin/desktop` published after reading the filesystem, a jump list is rows the
  program owning the window published, and a snap is a real drag the kernel records as a show
  state, so the shell is a renderer rather than an authority. `scripts/check.py --only m14` drives
  every gesture with a real pointer or a real key, and `--negative no-items` has the kernel discard
  every published row: the only run that tells this apart from a page drawing a hard-coded menu.
- **A second engine is asserted in, not just photographed.**
  `bench/m14-shell/firefox-drive.py` asks in real Firefox with real trusted input whether every
  icon opens a window, whether the icons stay reachable afterwards, and whether a start-menu row
  for a console program opens a terminal that ran it. It exists because no Chrome expectation
  covered those clauses while a reader twice reported being unable to open anything
  (constraints 289-292). `scripts/bidi.py` is what makes it possible: Firefox 156 speaks WebDriver
  BiDi.
- **The landing page gets the same question**, being the one URL a reader opens.
  `bench/shell-landing/firefox-landing.py` double-clicks each icon it found, watches the window
  count climb, hit-tests every icon's own click point afterwards, and launches the first
  "(in a terminal)" row read out of the menu rather than named in the script. Every clause comes
  out of the DOM `src/wm/` builds, so it depends on no page global. `--prove-failure` parks a
  window on the icon column: the `reachable` clause fires four times and `desktop` stays green.
- **There is a working terminal.** `scripts/serve.py`, then
  `http://127.0.0.1:8000/www/m4a.html?live=1` — a real window with `/usr/bin/sh` in its own process
  over a real pty. `ls /usr/bin`, `ps`, `echo hi` and Ctrl-C work. Typing
  `/bench/m6-realm/program.mjs p_show` prints what that shell's realm cannot reach, from inside it;
  `p_fault` runs the bypass snippet and the process dies of it.
- **A process cannot reach the system except through the syscall channel.** M6: a process worker's
  realm is stripped before its program text is evaluated, and a Content-Security-Policy on the
  response that creates that realm bounds its module loader — because `import(expr)` is not `fetch`
  and no scanner over program text can catch it. The hole is on the record both ways: with the strip
  skipped, a uid-1000 process the syscall channel refuses opens the kernel's blob for that same file
  by inode and rewrites it. `scripts/check.py --only m6`, with `--negative no-lockdown` and
  `--negative no-csp` as one control per half. **Hardening, not a security boundary** — same-origin
  is not a security boundary, and the threat model for v1 is first-party only.
- **Map tiles survive cross-origin isolation.** `bench/coep-tiles/` loads OpenFreeMap vector tiles
  plus OpenStreetMap, OpenTopoMap and Esri raster tiles under `COEP: require-corp` with zero
  blocked requests, and carries a negative control that fires, so the zero means something.

## Mockups

What remains undrawn in code is option D, the learning mode. Its intended shape is rendered:

- [`mockups/milestones.html`](mockups/milestones.html) — what is on screen at each milestone.
  Honest about the first five having no user interface at all.
- [`mockups/learning-mode.html`](mockups/learning-mode.html) — the three learning-page types
  (live, absent, and the coverage matrix across the OS principles).

`mockups/shoot.py` renders both in headless Chrome and **exits non-zero on a JS error**.
`scripts/check_links.py` asserts every repo-relative path in an authored doc resolves.

## Requirements

A Chromium-based browser, and Python for the tooling — stdlib only, except `websocket-client` for
the CDP harnesses. Verified on Python 3.8.19 and Chrome 157 on macOS 26.7.2. No build step, no
framework, no dependencies in the shipped code.

```sh
python3 -m venv .venv && .venv/bin/pip install websocket-client
.venv/bin/python bench/coep-tiles/probe.py
```

`python3 -m http.server` **will not work** — it cannot send `COOP`/`COEP`, so `SharedArrayBuffer`
is undefined. For the same reason this cannot be hosted on GitHub Pages or bare S3; Cloudflare
Pages, Netlify, Vercel, Firebase and CloudFront all can.

## Re-deriving the numbers

Every count in this file is a statistic, so each names the command that produces it.

```sh
# research-urls: distinct cited URLs in the raw evidence, and the file count beside it
grep -ohE 'https?://[^ )>]+' docs/research/*.md | sort -u | wc -l
ls docs/research/*.md | wc -l

# constraints: the numbered, normative ones. The count and the highest number must agree, or a
# constraint was deleted or duplicated and every citation to it is now ambiguous
grep -cE '^[0-9]+\.' docs/CONSTRAINTS.md
grep -oE '^[0-9]+\.' docs/CONSTRAINTS.md | tr -d '.' | sort -n | tail -1

# suite: registered checks, their committed expectation floors, and the named negative controls.
# `--list` prints its "measured nothing" line on stderr, so tail starts at the row after the header
python3 scripts/check.py --list 2>/dev/null | tail -n +2 | awk -F'|' '{n++; s+=$7} END {print n, s}'
python3 scripts/check.py --list 2>/dev/null | tail -n +2 | cut -d'|' -f5 | tr ',' '\n' \
  | sort -u | grep -vE '^(invert|no-isolation)$' | grep -c .
```

## Licence

MIT. See [LICENSE](LICENSE).
