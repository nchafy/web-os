# Development practices

**Normative.** Cite by number in commit messages, review comments and code comments, the way
`docs/CONSTRAINTS.md` is cited. This file governs how the work is done; `docs/CONSTRAINTS.md`
governs what the system must be, and `CLAUDE.md` what the code must look like.

Every rule here was earned by an incident, and the incident is written beside it.

## How this file is used

- A practice MUST carry four things: the rule, **Why** (the incident, with an address), **Stale
  when** (the concrete condition that retires it), and **Added**.
- A rule with no **Stale when** MUST NOT be added.
- `scripts/check_practices.py` lints that shape.
- Numbers are permanent. A retired rule's number is not reused. Retired rules move to §Retired with
  the date and the reason.

## Review

- The practices MUST be reviewed when a milestone completes, the same moment P1 fires.
- A review MUST check each rule's **Stale when** against the tree, and MUST delete the rules whose
  condition has come true, in that same change.
- A review SHOULD be a delegation (P8): the reviewer MUST NOT be told the author's conclusion.
- The review MUST record what it deleted and why.

---

## P1 — Restart the local server when a milestone completes

The local dev server MUST be restarted when a milestone is called done, and the restart MUST be
reported with the URL a reader opens.

**Why:** a server started mid-session is rooted at the worktree it was launched from and outlives
the session that started it. After a milestone lands, a reader following an old URL is pointed at a
tree nobody is working in. Measured 2026-12-02: `scripts/serve.py` resolves its root from its own
path at startup, so the root is fixed for the life of the process.

Does not cover a reader's loaded page: `scripts/serve.py` sends `Cache-Control: no-store` and reads
from disk per request, so the bytes are fresh. See P2.

**Stale when:** the server reloads its root per request, or the project stops using a long-lived
local server.

**Added:** 2026-12-02.

## P2 — A reader's page MUST be hard-reloaded before its state is believed

When a reader reports something missing, the first hypothesis MUST be an un-reloaded page, and it
MUST be eliminated before any code is read.

**Why:** the owner reported seeing no `~/Desktop`. It exists — measured, `ls ~` gives
`Desktop/ bin/ include/ lib/ share/ usr/ var/` — and the page was stale. Two wrong diagnoses were
produced from reading `src/libos/shlex.mjs` and `src/bin/sh.mjs` before anything was run
(`MILESTONES.md` §M24 carries them). An already-loaded page keeps its module graph whatever the
server sends, so neither P1 nor `no-store` catches this.

**Stale when:** the shell gains live reload, so a loaded page cannot be older than the tree.

**Added:** 2026-12-02.

## P3 — A control's declared subset is settled by the run, never by re-reading

A negative control MUST declare the expectations it moves, by name. When the run disagrees with the
declaration, the declaration MUST change and the reason MUST be recorded beside it. The declaration
MUST NOT be widened to "whatever failed".

**Why:** `--negative no-install` was declared at ten clauses and is now thirteen, moved four times
by its own gates and never by argument. Suppressing only the first install let a later clause
perform a real one, so everything downstream went green in a world declared to have no install in
it. A blanket suppression then swallowed two REFUSAL clauses and the gate printed `CONTROL TOO WIDE:
it also moved ...`. `and the file is gone from disk` had to leave the set — with nothing installed
its ENOENT is the file's absence, not its removal. The registry then caught `the page's own verdict
is ok`, which necessarily falls in a world that turns twelve clauses.

**Stale when:** `scripts/check.py` stops taking per-control `Expect(failed=..., held=...)`.

**Added:** 2026-12-02.

## P4 — A clause belongs on the check whose SUBJECT it is

An expectation MUST be added to the check that owns its subject. A clause that needs a new process
or a new fixture to become askable MUST be weighed against the stability of the check it is being
added to, and MUST go elsewhere when it costs that check its control.

**Why:** two clauses about `~/Desktop` were added to `check_m24` and spawned `src/bin/desktop.mjs`
to make the question askable. That page already runs about twenty `sh` processes in one kernel:
`spawn desktop` answered EIO, and every shell spawn after it returned `undefined`. The plain run
survived; the negative control tipped over and the inversion went BROKEN with 0 expectations in the
same run. The clauses were reverted; the measurement lives in `MILESTONES.md`.

**Stale when:** the process table stops being the binding limit on a page, so adding a process to a
check is free.

**Added:** 2026-12-02.

## P5 — A diagnosis MUST be measured before it is reported

A claim about behaviour MUST be run before it is stated to the owner. Reading the source is a
hypothesis, not a finding.

**Why:** three wrong diagnoses in one session, all from reading. (1) `shlex.mjs`'s `i === 0` was
read as "only the command word"; it indexes spans within one word and is correct POSIX. (2) `sh`
was said not to pass `home` for argument words; `src/bin/sh.mjs:157` passes it. (3) An apparent
ordering requirement — that `files` must surface before taking the desktop role — was measured,
written into `MILESTONES.md` and into a code comment, and was an artifact of a bench page that had
not installed the shell's stylesheet. All three were reported before they were run.

A fourth, 2026-12-03, inside a delegation brief. The M26 brief told a delegate, as established fact,
why `~` read `/usr/share`: a stale volume, `maySeed` declining, no `HOME_DIR` yet, and the lazy
`mkdir` in `src/bin/desktop.mjs` racing `src/bin/sh.mjs`'s cached home. Measured by instrumenting
`defaultHome` on the bare URL: `std.sessionDir`'s `stat` answered -EINTR on the process's first
syscall and `sessionDir` read that as "there is no home" — on a volume whose seed had just run, so
the directory existed throughout (constraint 325). A brief's cause is subject to this rule exactly
as a report's is.

**Stale when:** never, while the project has a harness.

**Added:** 2026-12-02. Amended 2026-12-03 with the fourth incident, inside a brief.

## P6 — The second engine is asked BEFORE a design rests on a capability

A capability a milestone would be designed around MUST be measured in both engines before the
design, not before the milestone is reported done.

**Why:** `CLAUDE.md` records five milestones lost to Chrome-only readings. Asked in both engines on
2026-12-02, before any ABI existed, they disagreed: `<iframe credentialless>` loads a cross-origin
frame in Chrome and is blocked in Firefox. A `WROLE_WEBVIEW` designed on the Chrome reading would
have shipped blank in Firefox. `docs/research/11-webview-feasibility.md`.

**Stale when:** the project drops its second-engine requirement, or `scripts/bidi.py` stops working.

**Added:** 2026-12-02.

## P7 — A probe goes stale as a RIG while its numbers stay good

When a probe turns red, the rig MUST be eliminated as the cause before the subject is blamed. A
stale rig MUST be recorded where a reader meets it rather than fixed by weakening the clause.

**Why:** `bench/m25-role/page.html` never installed the shell's stylesheet, so a desktop window's
body wrapped its canvas instead of filling its frame; `WinHost.#report` reads `bodyEl.clientHeight`
and handed the kernel back the surface size the program had just asked for — circular: the program
chose 176, so it was told 176. That produced a measured, code-cited finding that did not exist.
`bench/m19-hover/` and `git show 21ccf39:bench/m25-grid/probe.mjs` are the precedents — numbers
good, rig stale.

**Stale when:** never, while benches serve their own patched copies of the tree.

**Added:** 2026-12-02.

## P8 — Implementation is delegated with a written brief; the lead keeps the irreversible acts

Substantial implementation SHOULD be delegated. Every delegation MUST state the goal as a question
or an artifact, the acceptance criterion, the inherited constraints restated, the honesty clause
(report what could not be determined; never invent a flag or a file), and the stop condition.

The lead MUST perform, and MUST NOT delegate: a commit, a push, a published review, a deploy, and
the choice between materially different options. A subagent MAY prepare and validate any of them.

Reviewers MUST NOT inherit the author's context or be told the author's conclusion.

**Why:** the owner's instruction, 2026-12-02, that implementation be delegated and governed by
written practices. The review half is already earned: `/code-review` on `HEAD~2..HEAD` returned
seven findings, all seven verified real, including a regression the author had introduced minutes
earlier and reported as complete (`resultOf` discarding the rows it drained).

**Stale when:** the project stops using subagents.

**Added:** 2026-12-02.

## P9 — A brief MUST be verified against the code before it is delegated

Every factual claim in a delegation brief MUST be checked against the tree first. A brief is the
only context a delegate gets, so an error in it is an instruction.

**Why:** the M25 switchover brief, 2026-12-02, told an agent to "DROP `WITEM_DESKTOP`". That flag
has a second renderer the brief did not know about — `src/wm/taskbar.mjs:1375-1393` filters it to
build the start menu's right-hand places column, measured 5 rows with `data-places="5"` — so
following the brief would have silently emptied it. The same brief named three registered sites
reading the page-side desktop view when there are more: `check_m15`'s `icons > 0` clause
reads it too. Both defects were the author's, and the delegate found
both.

This rule's own count drifted: it read "there are four" for one day. The second switchover delegate
measured a fifth in `READ_LANDING`, which does `const view = I.view; const
seen = view.report()`, so `check_landing` reads the page-side view too. Verified at `f140ce2`:
`git show f140ce2:scripts/check.py | grep -n "view.report()"` names exactly `:5248` and `:17953`.
A count of call sites MUST be re-grepped and MUST NOT be cited from a file, including this one;
`CLAUDE.md`'s own `--bin` row and its `crossOriginIsolated` figure drifted the same way.

**Stale when:** delegates stop receiving a written brief as their whole context.

**Added:** 2026-12-02. Amended 2026-12-03 with the fifth site and the no-cited-counts rule.

## P10 — A delegate that stops at a blocker has done the job

A brief MUST say that stopping is a success condition. A delegate MUST NOT choose between
materially different options; it MUST stop, name the blocker with its address, and SHOULD narrow
the question before handing it back. The lead MUST then decide or escalate — never hand the same
question back down.

**Why:** the M25 switchover agent stopped with no files changed, because `~/Desktop` is empty —
every current icon is a synthetic published row — so a `files` process pointed at it would draw
zero and three registered clauses would fall (`scripts/checks/m9.py:37`, `scripts/checks/m5.py:46`,
`www/m14.html:757-764`). Rather than guess a directory, it narrowed "what do the five shortcuts
become" to one question — which directory does the desktop visualize — and found that
`src/wm/taskbar.mjs:1375-1393` already keeps the shortcuts reachable as start-menu places, so the
deletion costs them nothing.

**Stale when:** never, while a delegate can produce a passing tree by choosing wrongly.

**Added:** 2026-12-02.

## P11 — An intermittent is recorded, never re-run until green

An intermittent failure MUST be written down with its signature — the check, the clause, the
wall-clock time, and whether it passes in isolation — before the run is repeated. A re-run that
comes out green MUST NOT be reported as the answer.

**Why:** three in one day, 2026-12-01/02, all in `--only` isolation at the same wall-clock speed as
their full-suite failure, so the usual contention test said the wrong thing each time:

- `m7` failed on `one win_destroy reported both ids` at 18.15 s and passed alone at 18.36 s. A real
  race in `www/pagekernel.mjs`'s `resultOf` — the kernel's `results` posts are cumulative, so a
  query for the pid that died second consumed the first one's batch and gave up.
- `m23` failed on `aRealClickOnASegmentNavigated` at 10.10 s and passed alone at 10.39 s; four full
  suites, one red. Unexplained, and this bullet is the record — the pointer that stood here cited
  `MILESTONES.md` §M25, whose 131 lines never carried it. Seen again 2026-12-14 in the first of two
  full suites on `worktree-teaching-tier0`, the second 38 of 38, which makes it five suites and two
  reds and moves it off the tree it was found on: a branch touching none of `src/bin/files.mjs`,
  the crumb geometry or the page reproduces it, so the tree is not the variable.
- `m16` failed on `bad: select` in a full suite over a **pristine `git archive` of HEAD** and passed
  under `--only m16` on that same copy. So HEAD itself is not 31/31 on every run of this machine.
- `syscall` (m0) failed on `no error or lost-reply path` in the INVERT phase of a full
  `--prove-failure` at 3.21 s, with `timedOutButReplied: 1` and every other counter 0, and came out
  31 inverted, all failed under `--only syscall --prove-failure` at 1.87 s. 2026-12-04, during M26,
  whose change touches neither `src/libos/syscall.mjs` nor the kernel's reply path. The plain phase
  of the same tree was 31 of 31 minutes earlier.

The variable in all three is order or shared state, not duration — one browser, one origin, one
OPFS, thirty-one checks navigating into it in sequence.

In the fourth, the clause was the defect. `no error or lost-reply path` inverted and passed, so the
plain expectation was false. Recorded before any re-run (FAIL at 3.21 s, ok at 1.75 s plain, not
reproducible under `--only syscall --prove-failure` at 1.87 s). `timedOutButReplied` was never a
fault counter: it is a park whose `Atomics.wait` reached `REARM_MS` and found the reply already
published; the stub returns it and the caller reads `STATUS` and `R0` exactly as after an "ok",
which is constraint 46's finite re-arm working. Measured three ways: a forced world
(`--negative reply-without-notify`, one `Atomics.notify` dropped per process) gives 16 of them at
50.1–55.0 ms with every correctness clause green; `bench/syscall-contention/results-sweep.json`
carries `timedOut` at 1,841 / 1,890 / 1,830 in three runs it calls valid; and at the suite's own
N=16 the kernel's heartbeat goes silent for 25.5–32.8 ms against the 50 ms re-arm, so the margin was
under 2×. `timedOut` and `timedOutButReplied` are out of the quiet set; `every park returned its
reply` and `re-arms under the ceiling` replace them.

**Stale when:** the suite gives each check its own origin or its own volume, so order cannot be the
variable; or an intermittent goes a month without recurring and the record is retired with the date.

**Added:** 2026-12-02.

## P12 — A defect slower than the suite is invisible to the suite, and to its inversion

A program's own timeouts, ceilings, retry limits and expiries MUST be asserted as data — the
argument, the constant, the configured value — and MUST NOT be left to a check that waits for them.
When a change gives a long-lived program a lifetime, the clause MUST read what it was told, never
how long it lived.

**Why:** `www/shell.mjs` spawned the desktop with `argv: () => ["files", "--desktop"]` — an arrow
taking no parameter, so the `ceilingMs` its caller passed at `:444` was dropped — while
`src/bin/files.mjs` hard-coded a 300 s ceiling and broke out of `for(;;)` when it arrived. The
process exited, `reapPid` took its window and surface, and a reader who left the tab for five
minutes came back to bare wallpaper with no error anywhere, because exiting at a declared ceiling is
that program working as designed.

The harness was green throughout: 31 of 31 checks, 1283 expectations, all 1283 inverted and fired.
The suite's longest check is about 93 s (`m2`), so a 300 s ceiling is past every one of them — no
run can reach the defect. `--prove-failure` cannot help either: it inverts expectations, and no
expectation was about this.

Designing the clause found two more rows already wrong: `PROGRAMS.files` and `PROGRAMS.top`
passed no ceiling at all, so a file manager opened from the start menu died at 300 s and a task
manager at 600 s, both with the window reaped and no error.

The clause is `every staged program is given the live ceiling` on `check_landing`: it calls each
`PROGRAMS` row's `argv` with `LIVE_CEILING_MS` and requires the value to appear in what comes back.
Derived over the table, so a future row is covered with the harness unedited, and it catches a
declared parameter that is ignored, which a text search for `-c` passes over.

**Stale when:** the suite gains a check class that can advance or fake a clock, so a program's own
ceiling is inside the reach of a run.

**Added:** 2026-12-03.

## P13 — The tree MUST NOT be edited while the suite is running

No file the suite serves MUST be edited between the start and the end of a `scripts/check.py` run.
A run that overlapped an edit MUST be discarded and re-run, and MUST NOT be reported as a baseline.

**Why:** `scripts/serve.py` reads from disk per request and sends `Cache-Control: no-store`, and a
full run issues ~17,000 of those requests over about seven minutes. On 2026-12-03 a baseline run was
started and the tree was edited while it ran; `m24` and `m25` came back BROKEN with
`kernel: panic: boot: ReferenceError: ensureHome is not defined` — a half-applied edit, served to a
page mid-run, and reported as a harness fault. The run established nothing.

Not about speed and not about contention (that is P11). The artifact under test changed during the
measurement, so the run describes no tree.

**Stale when:** the suite snapshots the tree it serves — a `git archive` into a temp root per run,
which `docs/PRACTICES.md` P11's own `m16` entry already does by hand.

**Added:** 2026-12-03.

---

## P14 — `pgrep -f` / `pkill -f` MUST NOT decide whether a run is live, for any verb

A test of whether a harness is running MUST NOT be a `-f` pattern match. It MUST test the EXECUTING
argv and the ancestry:

```sh
ps -ax -ww -o pid=,ppid=,command= | awk '$3=="python3" && $4 ~ /^(scripts|bench)\//'
```

One line is one driver. This applies to KILLING, ATTRIBUTING and WAITING alike — a hold loop is the
same test wearing a different verb.

**The discriminator is the argument's position and directory, never its name.** `$3=="python3"`
with `$4` under `scripts/` or `bench/` is blind to `python3 -c` and to a wrapper shell, because
neither has a script path in `$4`. **A name allowlist was tried and failed**: a first form matching
`(probe|drive|shell|scan)\.py` missed **41 of 86** browser-driving files, every `firefox-*.py`
second-engine gate among them, while answering SEEN for the four names it listed. Enumerating names
cannot be kept true; the directory can.

**The contended resource is the browser, not the sweep.**
`grep -rl "cdp.Browser\|showup-firefox-" bench scripts` is the population — **86** files, of which
`scripts/check.py` is one — and both contention incidents this project has recorded were
browser-vs-browser. A rule naming only the sweep reports "nothing live" while someone holds a
harness Chrome, which is what `bench/m31-bin/probe.py` did, twice, during another agent's run.

**And the failure direction inverts with the verb.** For killing and attributing the hazard is
OVER-counting: a reader or a wrapper mistaken for a runner, and someone cancels a live run. For
WAITING it is UNDER-counting: a waiter that clears early launches a second browser onto a machine
somebody else is driving. So the pattern is deliberately WIDE — it matches a `bench/` rig that drives
no browser at all, and for a waiter that is the safe direction. **Killing is the one verb this
instrument does not serve**: kill by PID, never by pattern.

**Why:** `-f` matches the whole command line, so a process that merely NAMES the file is
indistinguishable from one running it, and `lsof -p <pid> -a -d cwd` cannot separate them because a
script reading the file runs from the repo too. On 2026-12-11 four sessions produced two independent
instances within one day. Three misattributed: a `python3 -c` that read the file with `.read_text()`
and regex-scanned it was counted as a sweep; a watcher shell polling for another agent's run was
counted as a sweep, because the command it was waiting to run sat in its own argv; and that watcher
plus the `check.py` it later spawned were counted as TWO sweeps seven minutes apart, when the
second's `ppid` was the first. Each of the three told a peer to cancel or kill a legitimate run. The
fourth is the worst and is the reason this is a practice and not a note: two sessions wrote
`until ! pgrep -f "scripts/check\.py"` as a hold loop, which parks forever on a reader while the
machine is free — and the symptom, a wait that never ends, is indistinguishable from a long sweep.
One of those sessions wrote the loop AFTER reading `CLAUDE.md`'s `pkill -f` warning in the same
session, because that warning is filed under killing. **The failure direction is always
over-counting**, so the rule is a disqualifier rather than a caution: a caution about one verb does
not reach the other two.

**Stale when:** a harness takes a lock or writes a pidfile that a waiter can test — then liveness has
one address and no pattern match is involved. Two checks that this rule is still needed and still
obeyed: `grep -rn 'pgrep -f\|pkill -f' scripts/ docs/`, and that every driver still lives under
`scripts/` or `bench/` —

```sh
grep -rl "cdp.Browser\|showup-firefox-" bench scripts | grep '\.py$' | grep -cv '^\(scripts\|bench\)/'
```

must be 0. A driver added anywhere else falsifies the pattern, not the rule.

**Added:** 2026-12-11.


## P15 — A clause MUST NOT compare a figure from one process against the pixels of another

A clause that reads a figure out of process A's account and looks for it in process B's drawing MUST
be rewritten to assert a SHAPE rather than an identity, or to take both readings from one process. A
cross-process identity comparison is unsound however it comes out — a red is not evidence of a
defect and a green is not evidence of correctness.

**Why:** `www/m32.html` runs the program under test TWICE, because an account arrives on a process's
DEATH and `reapPid` takes its window with it (`www/m23.html`'s measured shape): phase 1 runs it to
completion and reads the result row, phase 2 leaves one running and reads `Surface.runs`. Two
clauses then compared the two. `theAnatomyPathIsDrawn` asserted that phase 2's canvas contained
phase 1's `anatomyPath` — `/proc/3/fd` against a window drawing `/proc/4/fd` — and went **red on a
correct program**. `theSubjectIsDrawn` made the identical mistake and went **green**, because both
processes happened to select the same subject on a quiet desktop. The green one is the dangerous
half: it would have gone red the first time the desktop was busy enough for the two windows to
differ, and the diagnosis would have pointed at the program.

**What to do instead.** Assert the shape the pixels must have — a `/proc/<n>/` path is drawn, a
verdict word is drawn, the `try it:` line is drawn — or publish the second process's own account and
compare like with like. The shape clauses are not weaker: they are what a reader can actually see,
which is the thing a drawing clause is for.

**NOT what it covers.** It is not about reading the drawn output, which is exactly right and is
`www/deskgrid.mjs`' whole division (what the program SENT against what a reader can SEE). The
failure is joining two readings whose SUBJECTS are different processes.

**Stale when:** a page can read an account from a LIVE process — a `/proc/<pid>/` row carrying what
a program would have returned, or a syscall that files a result without exiting — so the figures and
the pixels can come from one process and the comparison becomes sound.

**Added:** 2026-12-11.

---

## P16 — A harness MUST tell "my subject is absent" from "my subject is correct"

A proof MUST assert the fault it injected, and the existence of the thing it is about MUST itself be
assertable. Two clauses, because the failure runs in both directions, and a rule naming one
misses the other.

Every mutant or control MUST declare the single problem it provokes, and the harness MUST assert the
gate reported THAT problem. `caught = lint(mutated)` followed by `if caught:` MUST NOT be the score.
And a control whose subject can stop existing MUST carry a clause refusing to let it quietly vanish:
a world with nothing to break satisfies "it held" exactly as a correct world does.

`--prove-failure` catches neither direction. An assertion over a constant still inverts and still
fires, and an absent subject inverts as cleanly as a present one.

This is `scripts/check.py`'s own discipline — a control MUST move a NAMED declared subset, which
`audit()` enforces as *expects a failure and does not say WHICH expectation must fail, so any
failure would satisfy it* — and it was absent from every gate written outside it.

**Why:** `scripts/check_practices.py` spliced five mutants into `docs/PRACTICES.md` and scored each
on whether the linter said anything at all. Every mutant numbered itself `P99`, which opens 83
numbering gaps, so all five tripped the *missing from the rules AND from §Retired* clause and none
was tested against its own subject. Measured 2026-12-12, both ways: with each mutant asserting its
own problem and the fix under test reverted, **3 of 5 MISSED, exit 1**; with both reverted — the
state that had shipped — **0 MISSED, exit 0**, a proof that was green over the hole it was pointed
at.

The hole it was green over was in the same file. `REQUIRED` tested the substring `Why:` while the
address test split on `**Why:**` and guarded with `if why and not has_address`, so a rule written
with an unbolded `Why:` and no address at all passed: the earlier gate saw the field, the address
test saw an empty region, and the conjunction short-circuited. `**Added:**` required its bold and
did go red, so the two fields disagreed about whether bold was load-bearing. Demonstrated by
splicing such a rule and reading **exit 0, "every one with an incident"**.

**The property failed in every standalone gate, and held only where `check.py` enforced it.** Three
more instances, found by looking for the shape rather than the bug:

`scripts/check_pages.py` counted how many modules failed under its poison and never asked why any of
them did, then printed *every module reported its injected redeclaration*. A module already broken
for an unrelated reason scored as a proof. With a poison that fails for the wrong reason the shipped
gate exits 0 with that sentence; the fixed one exits 1 and names the discrepancy (`69d978b`).

`scripts/check_links.py` had no `--prove-failure` at all, so the gate guarding every path reference
in the normative docs had never been observed to fail. Its corpus was a hand-maintained `AUTHORED`
list that five authored docs had never joined — `docs/PRACTICES.md` among them, so the file P1
through P15 live in was outside the only gate that reads doc paths, for as long as it had existed.
Widening it to 17 docs surfaced three dangling references on the first run.

A fourth instance was found and fixed the same day in a style checker not yet on `main`, which is
why this list is closed by a sweep rather than by inspection: `scripts/*.py` was searched for the
field-test shape and no other site splits on a bolded markdown field.

**The fifth instance fails in the opposite direction, and it is why the rule has two clauses.**
M32's `--negative naive-pairing` had stopped failing altogether. Widening `TRACE_RENDER_LIMIT` from
256 to 693 removed the orphan exit the control needed, so the clause it moves became true for a
reason other than the one it names — and the run reported *it HELD under this control* rather than
going red. Nothing had provoked anything, and the assertion was satisfied by the absence. The fix is
the other half: a declared flag that makes the subject exist on demand, `strace --window N`, plus
`theReadingWasNarrowedOnPurpose`, a clause that refuses to let the flag quietly do nothing.

So the three directions are distinct and no single-clause rule reaches all of them: a control that
passed on a failure it had not caused, a control scored against a clause it was not about, and a
control whose subject had vanished.

**The sixth instance is not a test harness at all, which is what shows the property is general.**
`scripts/check_links.py` resolved a path and stopped, so it could not tell *the line I cite holds
what I claim* from *the path exists* — subject absent against subject correct, in the one checker
whose entire job is citations. Every `path:NNN` in every normative document had been unchecked since
the first one was written. Five were stale: `scripts/check.py:5248` for a clause at `:19028` and
`:17952` for one at `:19633`, both in **P9 above**, whose own subject is verifying a brief against
the code and which already concedes that its count drifted; plus three in `docs/DECISIONS.md`
naming `src/kernel/providerfs.mjs:180` for `:416`, `src/bin/files.mjs:2117` for `:1290`, and
`:949` for `:487`.

**The obvious version of that gate does not work, and the number is worth keeping.** A
±300-character context window flagged **14 of 23** anchors, most of them the window's fault: it
reads a neighbouring sentence's identifiers and reports the citation for a claim it was never
making, so `src/fs/vfs.mjs:663` flagged from one document and came up clean from another.
Restricting to the citation's own sentence, looking up where the identifier **actually is** rather
than scanning a window for any mention, and refusing a vote from a name that is an English word —
`files`, `detail`, `home`, `under` all match everywhere in a 20,000-line file — gave 3 flagged and
0 false positives. The honest version of this gate is much narrower than the obvious one.

**A checker that has only ever been run in its fast form has not been checked.** The gate above was
written per-line, then batched to bring it from 13.8 s to about 8 s. Git porcelain repeats a
commit's header only on its FIRST line, so a second line from the same commit carries a sha and no
`author-time`; parsing them together dropped **19 of 35** anchors and the run still printed `ok`.
A missing subject indistinguishable from a correct one, in the gate written to catch that, in the
commit that added this rule. What found it was the DISAGREEMENT between the batched count and the
unbatched one — neither method alone, and no mutant. So an optimisation of a checker MUST be
cross-checked against the form it replaces, and the slow form MUST be kept runnable for that
purpose.

**The seventh instance is this rule's own gate, and it was found by a merge rather than by a run.**
`check_links.py`'s suspect-anchor mutant asserted that the stale anchor already in the tree was
still reported. It injected nothing. So it was green only while a real defect existed, and the day
constraint 61's stale anchor was fixed on `main` the mutant went MISS and the proof failed — a
`--prove-failure` that depended on the tree being broken. The fix gives `check_anchor_age` an
`ages` override so the proof forces one cited line's timestamp past its citing sentence's and
asserts exactly that pair appears, which no state of the tree can satisfy for it. **A mutant that
reads its fault out of the corpus instead of writing it there is a regression detector for the fix,
not a proof of the gate.**

An eighth, same family and a different mechanism: `int(box.get("y") or -1)` reads `-1` for a banner
at `y: 0`, because `0 or -1` is `-1` in Python. A banner measurably on screen — 60 px down a 980 px
viewport, 297 characters of it — scored as absent, and the harness could not tell a **reading of
zero** from a **missing reading**. Falsiness collapses the two states this rule exists to separate,
so a measurement MUST be tested against `None` and never against truthiness.

`scripts/check.py` is the one gate that never had the defect, because `audit()` refuses a control
that does not name its subset. The rule is not that six files were careless. It is that the
discipline existed in the repository and every gate written outside it lacked it.

**What to do instead.** Give each mutant a declared needle and assert it. Derive the corpus a gate
reads, or make leaving that corpus a reviewable diff carrying a reason — `NOT_AUTHORED` in
`scripts/check_links.py` is that shape. Then revert the fix under test and confirm the mutant for it
MISSES: a mutant that still scores "caught" with its subject broken is testing a different clause.

**NOT what it covers.** It is not the rule that a check needs a negative control, which the suite
already enforces. It is narrower and applies one level down: the control's own assertion must name
the thing it is about. An inversion or a mutant that fires for any reason verifies that the gate has
an error path, and nothing else.

**Stale when:** the standalone checkers under `scripts/` share the suite's declared-subset
machinery — an `Expect(failed=..)`-equivalent their proofs are audited against — so a mutant
cannot be scored against a clause it is not about, a control cannot pass with its subject
absent, and corpus membership is derived rather than listed, and every
optimised checker is cross-checked against the slow form it replaced.

**Added:** 2026-12-12.

---

## P17 — An audit MUST be taken against the merge-base, and re-taken after a rebase

A diff or integrity audit MUST name the merge-base of the two revisions it compares, not the commit
a branch was originally cut from. After a rebase the audit MUST be re-run: the base has moved and
every earlier result describes a comparison that no longer exists.

A clean result from a comparison that cannot see the change is void, and **nothing errors**, which
is what makes this worse than a wrong instrument. A wrong instrument fails loudly. A stale base
produces a correct answer to a question nobody asked.

**Why:** a register pass across the 19 authored documents asserted that no fact crossed a file
boundary and verified it by diffing the multiset of backticked tokens, constraint ids and URLs
against its own starting commit. It reported clean, with one apparent loss run down and explained.
Re-taken against the **merge-base**, the same pass had **six losses**: a single-sources-of-truth row
deleted from `CLAUDE.md` outright, taking the table from 86 rows to 85 — the provider mount's
`READ_CONCURRENCY`, `READ_ATTEMPTS`, `RETRY_BASE_MS`, `readRetrying` and `PROBE.UNREACHABLE`, with
constraints 350 and 357; both `bench/m3-provider` invocations from §Running it; the `--negative
no-census` and `--negative naive-pairing` commands, one of them D7's own control; the P14 paragraph
above with its `$3` test and its 86-driver figure; the `strace.mjs` entry in the file map; and
**M32's entire status row**. Every one of them had entered `main` *after* the branch point, so the
original base could not see their absence — there was nothing there to go missing from.

**The first external audit also under-reported, for a different reason, and that is the second
instance.** It ran against the merge-base and found two of the six, because it read its own `MOVED`
count as the headline. A MOVE is a matched pair — a fact leaves one file and ARRIVES in another — so
a row deleted from `CLAUDE.md` whose content is duplicated in `docs/CONSTRAINTS.md` leaves and
arrives nowhere, and files as `LOST`. **For `CLAUDE.md` specifically, `LOST` is the only channel
that can see the damage**, because it is the pointer layer and nearly everything in it is duplicated
somewhere by design. `MOVED 0` was true and carried none of the weight put on it.

**What to do instead.** Compute the base rather than remembering it, with `git merge-base`, and
state it beside the result, so a reader can tell which comparison produced the number. Triage the
whole loss list item by item against the current tree; a token that survives with an identical count
is a rewording artifact, and one that survives only in another file is a relocation the headline
cannot see. Re-run after every rebase before reporting.

**NOT what it covers.** It is not about choosing a good instrument. Both audits above used sound
instruments and both were shown capable of failing first, on identity and on a fabricated
relocation. The defect is in the ARGUMENT, not the tool.

**Stale when:** the audit computes its own base from the two revisions and refuses a caller-supplied
one, so a stale base cannot be passed in.

**Added:** 2026-12-12.

## P18 — A citation anchors on an identifier; a case-only edit hides in a net-zero count

A `path:NNN` citation MUST be replaced by the identifier it names when either is touched, and a new
one MUST NOT be written where an identifier exists. A line number is correct at the moment it is
written and decays with every insertion above it, by anyone, with no error at the point of damage.

A case-only or whitespace-only edit to text another branch owns MUST be reverted, and a net-zero
style count MUST NOT be read as evidence that none happened.

**Why:** two sightings a day apart, and the second is the one that matters.

Constraint 300 cited `src/wm/winhost.mjs:754`. The touchscreen work inserted a keyboard helper
above it, and 754 came to point at an unrelated `textarea` — the citation still resolved, still
looked precise, and named the wrong thing. `scripts/check_links.py` caught it because it verifies an
anchor against the identifier its own sentence names; re-anchoring to `#wirePointer` and dropping
the number makes that citation immune to every future insertion. The same week, `380` was written
carrying a line anchor into `scripts/check.py` against a branch about to add ~400 lines, and a third
session re-aimed its anchors for a 203-line insertion whose real figure turned out to be ~400 —
**a branch quoting a number about itself while it is still growing**, which has no fix other than
re-deriving after the merge.

A fourth shape is worse than those three because no branch can test for it. `docs/STYLE.md` carried
a line anchor into `scripts/check.py` that was correct on main and correct on the branch that wrote
it, and became wrong only in their child, where several hundred lines landed ahead of it. Both
parents' gates were green and neither was wrong. **A citation can be correct on both sides of a
merge and false in the result**, so a `path:NNN` is not made safe by the gate passing on the branch
that owns it — only by not being a number. Written by one session, broken by another, and caught
only once the merge commit existed.

Quoting the broken anchor here is what re-created it: this paragraph named the number beside the
identifier it pointed at, and `scripts/check_links.py` cannot tell a quoted subject from a live
citation when both sit in one sentence, so the rule's own incident report drifted. Describe the
anchor; do not reproduce it.

The casing half was found by a peer publishing a sha256 of its own constraint entry so the claim
"I did not touch your text" could be checked rather than trusted. A de-shouting sweep over this
branch had altered five lines `main` owned, and a first revert handling only the apostrophe
transform had reported the damage repaired. Three were in `CLAUDE.md`'s command block, one
lowercasing `OPFS`. Two were in `MILESTONES.md`, which quoted two verdicts the x-ray rigs print:

> control {name}: BROKEN DECLARATION
> PROVED NOTHING

`bench/m32-strace/drive.py` prints the first and both rigs print the second, so lowercasing them
left the document quoting output no reader could see and no `grep` over the probes could find. That
is constraint 380's own subject, committed in the week 380 was written, by a reader who had read it.
**The sweep is the finding and not the five lines** — the one reader most primed for the rule still
broke it, which is the strongest evidence available that it is not obvious. 380's first clause says
a string a *program* draws; a document quoting a program's output is the same interface read from
the other end, and is covered by the spirit rather than the letter.

**`scripts/check_style.py` cannot see any of it, and that is the point.** It reports a count against
a ceiling and nothing about which lines, so de-shouting twenty runs of someone else's and adding
twenty of your own is net zero: green before, green after. This branch measured its own S3 delta as
zero per file, by the gate's own `scan` over `main`'s copy of each file, and had five alterations in
it at the time. The count and the question are different questions.

**What to do instead.** Cite identifiers. Compare per line against the merge-base's copy of each
file, case-folded, and treat any surviving case-only difference as damage. Publish a hash of text
you own if you want a peer's assurance to be checkable.

A number that is the SUBJECT of a sentence MUST NOT be re-anchored, and telling it from a citation
is the whole difficulty of enforcing the first clause. A citation points at code, so the identifier
is the better anchor and the number is the rotting half. A subject IS the finding, so removing it
deletes the evidence. Three shapes exist here, and the third was only named once someone swept for
it: this rule's own `:473` and `:599` quote which citations went stale; `docs/PROCEDURES.md`'s
`scripts/check.py:108` is where a traceback POINTS, which is a third file's runtime output and not
a location in this repo's code at all. The last is the sharpest test case for any refusal, and
`scripts/check_links.py` currently classifies it correctly by accident — `websocket-client` is a
package name, so no greppable identifier is found and the line falls into the unchecked set.

Measured 2026-12-13: ~380 `path:NNN` citations tree-wide, 7 in this clause's enforceable scope,
across five commits. Most of the rest are in `docs/PLAN-SHELL.md` and `docs/PRD-SHELL.md`, which
`scripts/check_links.py` does not read, so a blanket refusal would leave the largest population
unenforced while lighting up two documents the harness deliberately excludes. The enforceable half
is narrower than the rule: **refuse a `path:NNN` on a line the branch ADDED whose sentence names a
greppable identifier**, run after a merge rather than before, since a branch quoting a number about
itself while it is still growing is the incident above.

**Stale when:** `scripts/check_links.py` refuses a `path:NNN` citation outright, so the rotting form
cannot be written; or `scripts/check_style.py` reports per-line locations against the merge-base, so
a net-zero count can no longer hide an exchange.

**Added:** 2026-12-12.

---

## P19 — Anything known about another branch is a reading with a timestamp, not a fact

A claim about a branch that has not merged MUST be re-measured at the moment it is acted on. A path,
a line number, a constraint number, or a count taken from another branch — or offered to one — is a
reading, and nothing makes it a fact until the merge.

The forms below were all met in one evening across four parallel sessions, and they are not
variations on one mistake — they fail at different times. **No count is written here on purpose**:
this rule grew by three forms in the hour after it was first drafted, and a hand-kept figure beside
a list that grows is P9's own subject. Count the rows:

- **A path that does not resolve across branches.** `scripts/check_links.py` refuses a citation to a
  file that exists only on an unpushed branch. Caught immediately, by the gate.
- **A number range reported as if reserved.** A constraint range read off another branch is what
  that branch held when asked. Two sessions renumbered three times between them.
- **A number taken twice.** Two branches appended constraint 365 independently. Caught at the
  rebase.
- **A line anchor moved by someone else's insertion into a file you both only append to.** This one
  has no symptom until a third party merges, which is what separates it from the other three.
- **A gap both parties correctly declined to duplicate.** This is the only form where neither
  party is wrong about a fact. One session named a hazard in a commit message and a conversation;
  the other, applying one fact one renderer, declined to write a second copy — and there was no
  first copy, because a commit message and a transcript are not read by the person editing the
  block. The care is what left the gap, so the obligation is positive: **before standing down on a
  duplicate, the first copy MUST be confirmed present in the FILE a reader opens.** The prose above
  `## Running it` in `CLAUDE.md` is the one that was missing.
- **A push rejected as "behind its remote counterpart" when the branch is divergent, not behind.**
  Git's hint names the remedy for the common case — pull, then push — and that remedy merges a
  superseded line into a clean tree. Measured here: `origin/worktree-style-guidelines` carried 169
  commits against main's 245, `a4f62e7` was not an ancestor of it, and 13 of its commits were
  unreachable from main although their CONTENT had landed by another lineage. **What separates the
  two worlds MUST be measured, not inferred from the hint**: `git merge-base --is-ancestor`, plus a
  check that the work is present on the target by whatever path. A new branch name is then the cheap
  correct move; a force-push would have destroyed the only copy of that history. A second session
  reported the identical shape on its own stale branch the same evening.
- **Another session's own status line, read beside a newer message from it.** A harness reported
  "Suite is underway" for a session that had already told this one Chrome was free. Neither
  statement was false: the sweep was running when the line was written, finished, and the release
  followed, so the contradiction is two true readings in an order that reads as one. **The holder
  of a shared resource MUST be established by asking the party that holds it**, and `pgrep` MUST
  NOT settle it for any verb (P14). Asking produced the answer in one round trip; the process
  listing was offered as corroboration by the party that answered and would not have been an
  answer on its own.

So the obligation is directional and not symmetric: an anchor into a shared file MUST be re-verified
AFTER the rebase and never before it. Pre-aiming an anchor at a line another branch has not yet
created is the hazard wearing the costume of the fix — a number guessed against an unmerged branch
can only be right by coincidence, and it resolves silently when it is wrong in the other direction.

A figure offered TO another session MUST carry what it is a reading of, so the receiver can re-take
it rather than trust it. And the only authority on which numbers in a shared numbered file are
taken is that file on the branch about to be landed on, read at the moment of the renumber. No
agent's statement about its own range is evidence, including one's own: the claim *"381-384 are
taken on my branch and 385 is still free"* was offered as evidence against this very hazard and was
an instance of it within the hour, because the sender's range had grown after the sentence was
written. **It is any numbered entry and not only a constraint**, and the widening was itself forced
by a collision the first draft did not anticipate: this rule was written about
`docs/CONSTRAINTS.md` and two sessions then wrote a `P18` into THIS file on the same afternoon. A
number reserved for an idle session is a worse outcome than a collision, because nobody can account
for the hole later.

**A conflict resolver MUST read the number each side actually carries and MUST NOT assert the number
it expects.** Mid-rebase, an earlier commit legitimately still carries the OLD number when the
renumber lands in a later one, so an assertion on the expected value fires over a correct tree. And
the recovery MUST be chained with `&&` and never `;`: a resolver that asserted, then ran
`git add` and `rebase --continue` after a `;`, staged and committed the conflicted file WITH its
markers, and the next commit failed to apply. `git rebase --abort` recovered it completely.

**Why:** measured 2026-12-12 across four sessions on one machine. A session re-aimed two
`docs/PRACTICES.md` anchors into `scripts/check.py` for its own insertion, and they drifted TWICE
MORE on the same branch before it committed — first because the insertion grew a negative control
and a no-isolation expectation after the first measurement, then again when that control's own
documentation was corrected. The figure it had published to a peer as "203 lines" was ~400 by the
time the peer read it, and ~460 when the branch was finally clean. The number was not stale through
carelessness; it was stale because the work was still happening, and there is no moment before the
merge at which it stops happening. A peer correctly declined to pre-aim its own anchor at the
offered figure, took the predictable red instead, and resolved it in one edit.

The same evening: `docs/CONSTRAINTS.md -> bench/m35-touch/probe.mjs` was refused because the probe
was on a peer's unpushed branch, and a second session hit the identical refusal 20 minutes earlier
citing a page that existed only on the first's. Three sessions, one structural cause.

**Stale when:** only one branch is in flight against this repository, or `scripts/check_links.py`
verifies a `path:NNN` anchor against the merge-base rather than the working tree — at which point
the anchor half of this rule is enforced rather than remembered.

**Added:** 2026-12-12.

---

## P20 — A sweep's verdict is its own summary line, and an exit code from a wrapper is not a verdict

A run MUST be judged on the total it printed about itself. `ran N passed N` is the verdict;
an exit code collected from anything that is not the harness MUST NOT be read as one.

A truncated sweep is the dangerous shape, because it is all green as far as it got. Three `[ ok ]`
rows and a zero exit is the most reassuring output a run that measured 8% of the tree can produce,
and nothing in it is false — the three checks did pass. What is missing is the only line that says
how many there were meant to be.

So the test is *did the run print its own total?* — not *did it exit zero*, and not *was anything
red*. A wait MUST be on a condition that watches for the summary line or for the process ending, and
MUST NOT be a re-read of a log after a notification.

This is the quiet half of a rule this project already has loudly: a BROKEN run measured nothing, so
it is never evidence about the tree. The loud half announces itself with a tail of BROKEN at 0.00 s.
The quiet half announces nothing at all.

**Why:** measured 2026-12-12. A session started a full `scripts/check.py` with `nohup … &` and its
harness reported *"completed exit code 0"* about forty seconds later. That code belonged to the
wrapper shell, not to the suite, which was three checks into a seven-minute run. The log at that
moment was eleven lines: a registry header, three `[ ok ]` rows, and no `ran N passed N` line. The
session caught it on the absent summary alone and re-waited on a condition; the real run came out 36
of 36. It is the gentler-double defect (constraint 98) one layer out — there the double was gentler
than the kernel, here the SIGNAL was gentler than the run.

**Stale when:** no sweep is ever started detached, or `scripts/check.py` writes a terminal sentinel
file that a waiter can poll instead of a line of stdout.

**Added:** 2026-12-12.

---

## P21 — Behaviour is transcribed from the real implementation, never invented

When porting a system that exists, its algorithm MUST be read before any of it is written. A
quantity the original computes MUST be transcribed, not approximated. Where no copy of the original
is to hand, the gap MUST be named at the point the figure is used, and the figure MUST be labelled
as this port's rather than presented as the original's.

Inventing a plausible curve in place of a known one is not a shortcut to the same place. It is a new
mechanism with its own defects, and those defects arrive looking like the subject's rather than the
author's.

**Why:** M37 ported Doom three times and the parts that kept failing were, every time, the parts
that were invented rather than transcribed. All five sites are in `src/bin/doom.mjs` and their
replacements are gated by `bench/m37-doom/controls.mjs` and `bench/m37-doom/fight.mjs`; constraint
393 carries the input half. `missileChance` was a hand-made distance curve where
`P_CheckMissileRange` exists; `hitChance` was a hand-made accuracy falloff where `P_AimLineAttack`
exists; `ATTACK_DAMAGE` held expected values where the original rolls; `THRUST_SCALE` and the hold
window were two hand-chosen figures in place of `P_Thrust` applied per tic; `PSPRITE_VISIBLE` was a
framing fudge where `R_DrawPSprite` exists. A reader reported each of them as a separate defect --
shot by enemies they could not see, movement that flew with no friction, a gun filling the screen --
and each was then fixed with a different invented number, which is the loop this rule exists to
stop. The root cause of all five was that `P_Random` had never been ported: with no deterministic
table to roll against, every probability in the port had to be a curve someone made up. The owner's
instruction closing it: *"NEVER invent any logic without referring to actual implementation
first."*

**Stale when:** the project stops porting anything whose original implementation is published.

**Added:** 2026-12-14.

## P22 — A server put up for review is named for the branch it serves

A server started for a human to look at MUST be started with `scripts/serve.py --name <branch>`, and
the URL reported MUST be the named one. A review URL that names no branch MUST NOT be handed over.

**Why:** measured 2026-12-15, before this rule existed: eight review servers were live on this
machine across six worktrees — `teaching-tier0` and `style-guidelines` holding two each — every one
of them answering `http://127.0.0.1:<port>/` and serving a page whose `<title>` is the product's. The
owner's screenshot of the tab list showed three tabs reading `web-os`, in that order, with nothing
distinguishing them. So a reviewer looking at a change had no way to establish *which tree* they
looking at, and the agent handing over the URL had no way to tell them: the port was the only
discriminator and it was chosen by hand. `--name` derives the port from the branch (`review_port`,
`scripts/serve.py`), answers on `<branch>.localhost`, and rewrites the served `<title>` so the tab
carries the branch. The rewrite is the server's and never an edit to `www/` — `scripts/publish.py`
copies the page verbatim, so a branch name written into the file would ship as the product's title.

The rename costs nothing the kernel needs, and that was measured rather than assumed:
`http://<branch>.localhost:<port>/www/` is `isSecureContext`, `crossOriginIsolated`, and boots the
desktop in **both** engines — Chrome and Firefox, 3 windows each (`bench/review-server/probe.py`,
and `bench/review-server/firefox-review.py` for the second engine). An un-isolated origin would have
left `SharedArrayBuffer` undefined and the desktop dead with every text clause green, which is why
the gate asserts the window count and not only the header.

**Stale when:** `scripts/serve.py` names every server it starts without being asked, or the project
stops running more than one worktree at a time.

**Added:** 2026-12-15.

## P23 — An ask with two readings is settled with the human before either is built

Where an ask admits two readings that lead to materially different work, the reading MUST be put to
the human before code is written against one of them. Where it admits one, it MUST NOT be: a
with an obvious answer spends a round trip and teaches the reader that questions here are noise.

**Why:** measured 2026-12-15, on the change that added P22. The ask was *"this webserver's name
should be the name of the feature branch, NOT the existing webpage name"*, and `name` had two
readings — the URL's host, and the browser tab's label. Both were put to the owner, who chose the
host; the host half was then built and verified in Chrome. The tab half arrived only afterwards,
screenshot of three identical `web-os` tabs, and it was the half the owner had meant all along. It
needed a different mechanism — a `<title>` rewrite over the served bytes, not a hostname — and it
moved `send_head`'s hook, which had tested `isfile` and so missed the `index.html` a directory URL
resolves to. The first measurement of the "finished" feature read `title: Nick Chafy` on the
one page a reviewer opens. The cost of the missing question was a verified-and-wrong
implementation, which is more expensive than an unbuilt one.

The test for which kind of ask it is: write down both readings and what each would make you
build. If the two builds differ in their mechanism, it is a question. If only in wording, not.

**Stale when:** the project stops taking asks in prose, or a requirements artifact is agreed before
work starts as a matter of course.

**Added:** 2026-12-15.

## P24 — A gate over other checks reads whether they RAN, never whether they agreed

A check whose subject is other checks MUST decide "did it reach its subject" from evidence that a
failing-but-complete run does not produce — a stack trace, a timeout, a crash. It MUST NOT read the
exit code, and it MUST NOT match the subject's report for a verdict string. Both are readings of
whether the subject AGREED, which is the subject's own business and not a second check's.

**Why:** measured 2026-12-16. Five node probes sat on `origin/main` reaching zero clauses between
them — 358 expectations and clauses unreachable — while all 34 registered checks stayed green,
because nothing asked whether a probe got far enough to have a verdict. A switchable colour scheme
gave every program three new demands on its `env` and the surface pin gave `Surface` a fourth, and
the doubles in five probes met none of them, so each died building its fixture.

The gate written for it got the test wrong twice, and both wrong forms are the rule:

- **The exit code.** `bench/m3-provider/probe.mjs` exits 1 on a failing size clause having measured
  everything, on this tree and before the commits in question. Reading the exit code made the gate a
  second, worse copy of every probe's verdict — red for a reason that was not its subject, and a
  pre-existing red at that, which is how a new gate arrives untrustworthy on its first run.
- **The verdict string.** The 20 probes share no reporter: `48 ok, 0 failed`, `37 of 37 ok`,
  `99/99 expectations`, a JSON body with a `clean` count. A pattern over them asserts a contract
  none of them signed, and the first draft called five healthy probes dead on it.

This is a seventh species of the lever-defect class in `CLAUDE.md` §Verification, and the only one
whose failure is a FALSE RED rather than a false green. It belongs with them because the mechanism
is the same: a lever reporting about something other than what it names.

**Stale when:** the probes grow one reporter with a declared success contract, which would make a
verdict match a reading of that contract rather than a guess about it.

**Added:** 2026-12-16.

## P25 — A helper that answers a duration must not be read as a boolean

Where a helper answers a measurement with a sentinel for failure, a caller MUST test the sentinel
explicitly. `if (await helper(...))` MUST NOT be written against one, and a clause MUST NOT compare
its result with `=== true`.

**Why:** measured 2026-12-16, on `www/m38.html`. `until` in `www/pagekernel.mjs` returns the elapsed
milliseconds its predicate took, or `-1` if the budget ran out — so a naive reading is wrong in
both directions at once. `-1` is truthy, so `if (appeared)` ran the drawing wait over a window
that never came; and a predicate that held on the first poll answers `0`, which is falsy, so the
same test fails over the fastest possible success. Both bit one page in one afternoon. The second was the
instructive one: `gone === true` scored a dismissal that had really happened as a failure, while a
`gone ? 'came down' : 'stayed up'` one line above printed `came down` — the log and the clause
disagreed, from the same variable, because one read it as a number and the other as a flag. A
`held(elapsed)` predicate is the fix and it belongs at the call site, since `until`'s own return is
the more useful of the two: a caller that wants the duration can have it.
`www/m36.html` carries the same `if (appeared)` shape and is not this change's to fix.

**Stale when:** `until` answers a boolean, or a tuple whose first field is one — then there is no
sentinel to mistake and the rule has nothing left to protect.

**Added:** 2026-12-16.

## Retired

None yet. A retired rule keeps its number and gains the date and the reason it stopped being true.

## Reviews

**2026-12-16, at M38's completion.** All 24 `Stale when:` conditions were checked against the tree.
**Nothing was deleted; nothing had come true.** Four are worth naming, because each was close
enough to be worth looking at: P3 still holds — `scripts/check.py` takes per-control `Expect(failed=,
held=)`, and M38's own control declares ten labels through it. P6 holds and was exercised:
`scripts/bidi.py` still drives Firefox with trusted input, which is what
`bench/m38-screensaver/firefox-saver.py` rests on. P13 holds — the suite still serves the live tree,
so the rule against editing during a run still bites, and this change's gates were run with the tree
frozen for that reason. P22 holds: `scripts/serve.py` still names a server only when asked.

**One rule was added rather than retired: P25**, on a helper that answers a duration being read as a
boolean. Its incident is this milestone's own page, which got it wrong in both directions in one
afternoon.

**2026-12-03, at M25's completion.** All twelve `Stale when:` conditions were checked against the
tree. Nothing was deleted; nothing had come true. Three worth naming:
`scripts/serve.py:303,330` still resolves its root once at startup (`REPO` from `__file__`, `root`
from `args.root`), so P1 stands; `scripts/check.py` carries 84 `failed=` declarations, so P3 stands;
and P11 is not eligible for its month-of-quiet retirement because `m23` recurred the same day, a
third time, on a clause its own recorded diagnosis does not explain.

`git show 21ccf39:bench/m25-grid/probe.py` went stale as a rig and now refuses with its reason
instead of throwing (P7), and a delegate stopped at a blocker with no files changed rather than
guessing a view (P10). P9 was amended rather than retired: its own count of call sites had drifted.

**2026-12-12, at M35's completion.** All seventeen `Stale when:` conditions were checked. Nothing
had come true, so nothing was deleted. What was measured rather than judged:

- **P11 is not stale, and the claim that made it look stale was wrong.** `scripts/check.py` enters
  `cdp.Browser()` once per PHASE, beside that phase's servers, and every check in the phase
  navigates the same page — so order and shared state are still available as the explanation for an
  intermittent. `CLAUDE.md` asserted "each check gets a fresh one", which is true of `--only` and
  false of a sweep; it is corrected in that file with the measurement beside it. P11's second
  retirement clause is also unmet: its newest signature is 2026-12-04, eight days back.
- P1 stands — `scripts/serve.py` still resolves `REPO` from `__file__` and `root` from `args.root`,
  both once. P2 stands — no `EventSource` or reload channel in `www/shell.mjs` or the server.
- P3 stands, and has grown: 98 `failed=` declarations, against 84 at the last review.
- P6 stands — `scripts/bidi.py` still carries the self-test its own docstring rests on.
- P13 stands — no `git archive` anywhere in the suite, so it still serves the live tree.
- P14 stands — the nine `O_EXCL` matches in `scripts/check.py` are all the filesystem's own
  semantics under test, not a harness lock a waiter could test.
- P15 stands — `src/kernel/procfs.mjs` publishes no row carrying a live process's account.
- P16 stands — none of the four standalone checkers under `scripts/` has adopted the suite's
  declared-subset machinery; each still scores its own mutants.
- P17 stands — no checker computes its own merge-base, so an audit still takes a caller's.

Three were exercised rather than merely surviving. P5: six defects in the touchscreen work were
measured before any code was written, and the one that mattered most — a committed finger drag
delivering no `mousedown` at all — would not have been guessed. P9: a brief was verified against the
code before delegation, and the critic returned seven findings, all of which held. P16: the new
`bench/m35-touch/probe.py` refuses with `candidates` and `viewport` when no window's close box is
inside the viewport, rather than scoring a point that has no element under it (382).

**2026-12-14, at M37's completion.** All twenty `Stale when:` conditions were checked. Nothing had
come true, so nothing was deleted. What was measured rather than judged:

- **P13 stands and is the one most nearly earned.** Its retirement clause is a `git archive` into a
  temp root per run; `grep -c "git archive" scripts/check.py` is 0, so the suite still serves the
  live worktree and an edit during a sweep still reaches the page under test.
- **P14 stands.** Its clause is a lock or a pidfile a waiter can test: `grep -c
  "pidfile\|flock\|lockfile" scripts/check.py` is 0, so liveness is still unanswerable except by
  pid, and the two-signature contention reading is still the only instrument there is.
- **P15 stands.** Its clause is a `/proc/<pid>/` row carrying what an account carries. `PID_FILES`
  in `src/kernel/procfs.mjs` has exactly one key, `status`, and `syscall:` is a wait channel rather
  than a tally — so a page still cannot read a live process's figures and must still take them from
  the account on exit.
- **P16 stands.** Its clause is the standalone checkers sharing the suite's declared-subset
  machinery. `grep -l "NegativeControl\|Expect("` over `scripts/*.py` matches `check.py` alone, so
  `check_links.py`, `check_pages.py`, `check_practices.py` and `check_style.py` each still carry
  their own `--prove-failure` and each can still be wrong in its own way.
- **P3 was exercised rather than merely checked, and it fired.** `--negative frame-row-offset`
  declared three labels and one of them held, so the registry gate refused the run. The declaration
  was corrected to two, which is P3's own rule working: the run settled the subset and a re-reading
  of the patch would have gone on agreeing with the stale declaration.
- **P4 was exercised too, in the shape it is about.** Adding `/usr/share/doom` turned `m19a` and
  `m10` red, and neither failure belongs to M37 — each landed on the check whose subject it is, the
  base's directory count and the file manager's row order, rather than on the map (392).
