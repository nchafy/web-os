# Development practices

**Normative.** Cite by number in commit messages, review comments and code comments, the way
`docs/CONSTRAINTS.md` is cited. This file governs HOW the work is done; `docs/CONSTRAINTS.md`
governs what the system must be, and `CLAUDE.md` what the code must look like.

Every rule here was **earned by an incident**, and the incident is written beside it. A rule with no
incident is a preference, and a preference in a normative file is how a file like this stops being
read.

## How this file is used

- A practice MUST carry four things: the rule, **Why** (the incident, with an address), **Stale
  when** (the concrete condition that retires it), and **Added**.
- A rule with no **Stale when** MUST NOT be added. A rule nobody can retire is a rule that
  outlives its reason, and this file exists to be pruned as well as grown.
- `scripts/check_practices.py` lints that shape. It is not a style check: a rule missing its
  staleness test is the one defect this file cannot survive.
- Numbers are permanent. A retired rule's number is NOT reused — a citation in an old commit must
  keep meaning what it meant. Retired rules move to §Retired with the date and the reason.

## Review

- The practices MUST be reviewed when a milestone completes, which is the same moment P1 fires. One
  trigger for both, because a review with its own schedule is a review that does not happen.
- A review MUST check each rule's **Stale when** against the tree, and MUST delete the rules whose
  condition has come true, in that same change.
- A review SHOULD be a delegation (P8): the reviewer MUST NOT be told the author's conclusion, and
  "which of these is now false?" is a different question from "are these good rules?"
- The review MUST record what it deleted and why. A file that only grows is not being reviewed.

---

## P1 — Restart the local server when a milestone completes

The local dev server MUST be restarted when a milestone is called done, and the restart MUST be
reported with the URL a reader opens.

**Why:** a server started mid-session is rooted at the worktree it was launched from and outlives
the session that started it. After a milestone lands — possibly on another branch or in another
worktree — a reader following an old URL is pointed at a tree nobody is working in, and nothing
says so. Measured 2026-12-02: `scripts/serve.py` resolves its root from its own path at startup,
so the root is fixed for the life of the process.

**NOT what it covers, stated because the obvious reading is wrong.** It does not make a reader's
page current. `scripts/serve.py` sends `Cache-Control: no-store` and reads from disk per request,
so the bytes are already fresh on every request; what goes stale is the *loaded* page. See P2.

**Stale when:** the server reloads its root per request, or the project stops using a long-lived
local server.

**Added:** 2026-12-02.

## P2 — A reader's page MUST be hard-reloaded before its state is believed

When a reader reports something missing, the FIRST hypothesis MUST be an un-reloaded page, and it
MUST be eliminated before any code is read.

**Why:** the owner reported seeing no `~/Desktop`. It exists — measured, `ls ~` gives
`Desktop/ bin/ include/ lib/ share/ usr/ var/` — and the page was stale. Two confident wrong
diagnoses were produced from reading `src/libos/shlex.mjs` and `src/bin/sh.mjs` before anything was
run, and both were wrong (`MILESTONES.md` §M24 carries them). An already-loaded page keeps its
module graph whatever the server sends, so P1 does not catch this and `no-store` does not either.

**Stale when:** the shell gains live reload, so a loaded page cannot be older than the tree.

**Added:** 2026-12-02.

## P3 — A control's declared subset is settled by the RUN, never by re-reading

A negative control MUST declare the expectations it moves, by name. When the run disagrees with the
declaration, the DECLARATION MUST change and the reason MUST be recorded beside it. The declaration
MUST NOT be widened to "whatever failed".

**Why:** `--negative no-install` was declared at ten clauses and is now thirteen, moved four times
by its own gates and never by argument. It first suppressed only the FIRST install, so a later
clause performed a real one and everything downstream went green in a world declared to have no
install in it. Then a blanket suppression swallowed two REFUSAL clauses and the gate printed
`CONTROL TOO WIDE: it also moved ...`. Then `and the file is gone from disk` had to LEAVE the set —
with nothing installed its ENOENT is the file's absence, not its removal. Then the registry caught
`the page's own verdict is ok`, which necessarily falls in a world that turns twelve clauses.

**Stale when:** `scripts/check.py` stops taking per-control `Expect(failed=..., held=...)`.

**Added:** 2026-12-02.

## P4 — A clause belongs on the check whose SUBJECT it is

An expectation MUST be added to the check that owns its subject. A clause that needs a new process
or a new fixture to become askable MUST be weighed against the stability of the check it is being
added to, and MUST go elsewhere when it costs that check its control.

**Why:** two clauses about `~/Desktop` were added to `check_m24` and spawned `src/bin/desktop.mjs`
to make the question askable. That page already runs about twenty `sh` processes in one kernel:
`spawn desktop` answered **EIO**, and every shell spawn after it returned `undefined`. **The plain
run survived and the NEGATIVE CONTROL was the run that tipped over** — the worst available shape,
because the control is the half that proves a check can fail. The inversion went BROKEN with 0
expectations in the same run. The clauses were reverted; the measurement lives in `MILESTONES.md`.

**Stale when:** the process table stops being the binding limit on a page, so adding a process to a
check is free.

**Added:** 2026-12-02.

## P5 — A diagnosis MUST be measured before it is reported

A claim about behaviour MUST be run before it is stated to the owner. Reading the source is a
hypothesis, not a finding.

**Why:** three wrong diagnoses in one session, all from reading. (1) `shlex.mjs`'s `i === 0` was
read as "only the command word"; it indexes SPANS WITHIN ONE WORD and is correct POSIX. (2) `sh`
was said not to pass `home` for argument words; `src/bin/sh.mjs:157` passes it. (3) An apparent
ORDER REQUIREMENT — that `files` must surface before taking the desktop role — was measured,
written into `MILESTONES.md` AND into a code comment, and was an artifact of a bench page that had
not installed the shell's stylesheet. All three were reported before they were run.

**AND A FOURTH, 2026-12-03, WHICH IS THIS RULE ARRIVING INSIDE A DELEGATION BRIEF.** The M26 brief
told a delegate, as established fact, why `~` read `/usr/share`: the volume is not fresh, `maySeed`
correctly declined, `HOME_DIR` did not exist yet, and the lazy `mkdir` in `src/bin/desktop.mjs`
races `src/bin/sh.mjs`'s cached home. Plausible, read out of the code, and **wrong**. Measured by
instrumenting `defaultHome` on the bare URL: `std.sessionDir`'s `stat` answered **-EINTR** on the
process's first syscall and `sessionDir` read that as "there is no home" — on a volume whose seed
had just RUN, so the directory existed throughout (constraint 325). The delegate built the decided
fix anyway, because it is correct and wanted, and it would not have fixed the symptom. **A brief's
CAUSE is subject to this rule exactly as a report's is** — P9 requires a brief's claims be checked
against the code, and a claim about BEHAVIOUR has to be run.

**Stale when:** never, while the project has a harness. This is `CLAUDE.md`'s "Measure it" applied
to what is said rather than to what is built.

**Added:** 2026-12-02. Amended 2026-12-03 with the fourth incident, inside a brief.

## P6 — The second engine is asked BEFORE a design rests on a capability

A capability a milestone would be designed around MUST be measured in both engines before the
design, not before the milestone is reported done.

**Why:** `CLAUDE.md` records five milestones lost to Chrome-only readings. On 2026-12-02 the
web-view question was asked in both engines in an afternoon, before any ABI existed, and the
engines DISAGREED: `<iframe credentialless>` loads a cross-origin frame in Chrome and is blocked in
Firefox. A `WROLE_WEBVIEW` designed on the Chrome reading would have shipped blank in Firefox.
`docs/research/11-webview-feasibility.md`.

**Stale when:** the project drops its second-engine requirement, or `scripts/bidi.py` stops working.

**Added:** 2026-12-02.

## P7 — A probe goes stale as a RIG while its numbers stay good

When a probe turns red, the rig MUST be eliminated as the cause before the subject is blamed. A
stale rig MUST be recorded where a reader meets it rather than fixed by weakening the clause.

**Why:** `bench/m25-role/page.html` never installed the shell's stylesheet, so a desktop window's
body wrapped its canvas instead of filling its frame; `WinHost.#report` reads `bodyEl.clientHeight`
and handed the kernel back the surface size the program had just asked for. **Circular: the program
chose 176, so it was told 176.** That produced a measured, written-down, code-cited finding that
did not exist. `bench/m19-hover/` and `git show 21ccf39:bench/m25-grid/probe.mjs` are the precedents — numbers good,
rig stale.

**Stale when:** never, while benches serve their own patched copies of the tree.

**Added:** 2026-12-02.

## P8 — Implementation is delegated with a written brief; the lead keeps the irreversible acts

Substantial implementation SHOULD be delegated. Every delegation MUST state the goal as a question
or an artifact, the acceptance criterion, the inherited constraints restated, the honesty clause
(report what could not be determined; never invent a flag or a file), and the stop condition.

The lead MUST perform, and MUST NOT delegate: a commit, a push, a published review, a deploy, and
the choice between materially different options. A subagent MAY prepare and validate any of them.

Reviewers MUST NOT inherit the author's context or be told the author's conclusion.

**Why:** the owner's instruction, 2026-12-02: *"you must adopt the role of a manager where you
delegate work and then define rules, guidelines, and practices to ensure the work goes as
expected."* The review half is already earned: `/code-review` on `HEAD~2..HEAD` returned seven
findings, all seven verified real, including a regression the author had introduced minutes earlier
and reported as complete (`resultOf` discarding the rows it drained).

**Stale when:** the project stops using subagents.

**Added:** 2026-12-02.

## P9 — A brief MUST be verified against the code before it is delegated

Every factual claim in a delegation brief MUST be checked against the tree first. A brief is the
ONLY context a delegate gets, so an error in it is an instruction.

**Why:** the M25 switchover brief, 2026-12-02, told an agent to "DROP `WITEM_DESKTOP`". That flag
has a SECOND renderer the brief did not know about — `src/wm/taskbar.mjs:1375-1393` filters it to
build the start menu's right-hand places column, measured 5 rows with `data-places="5"` — so
following the brief would have silently emptied it. The same brief named three registered sites
reading the page-side desktop view when there are MORE: `scripts/check.py:5248` feeds
`check_m15`'s `icons > 0`. Both defects were the author's, both were found by the delegate, and both
were verified afterwards rather than taken on trust.

**AND THIS RULE'S OWN COUNT DRIFTED, WHICH IS THE RULE ARRIVING IN THE RULE.** It read "there are
four" for one day. The second switchover delegate measured a FIFTH at
`scripts/check.py:17952-17953` — `READ_LANDING` does `const view = I.view; const seen =
view.report()`, so `check_landing` is a registered reader of the page-side view too, and it was
absent from the author's list a second time. Verified at `f140ce2` by the lead before this edit:
`git show f140ce2:scripts/check.py | grep -n "view.report()"` names exactly `:5248` and `:17953`.
The lesson is not the number. **A COUNT OF CALL SITES MUST BE RE-GREPPED AND NEVER CITED FROM A
FILE, INCLUDING THIS ONE** — `CLAUDE.md`'s own `--bin` row and its `crossOriginIsolated` figure
drifted the same way, and each was written by someone who had just measured it.

**Stale when:** delegates stop receiving a written brief as their whole context.

**Added:** 2026-12-02. Amended 2026-12-03 with the fifth site and the no-cited-counts rule.

## P10 — A delegate that STOPS at a blocker has done the job

A brief MUST say that stopping is a success condition. A delegate MUST NOT choose between
materially different options; it MUST stop, name the blocker with its address, and SHOULD narrow
the question before handing it back. The lead MUST then decide or escalate — never hand the same
question back down.

**Why:** the M25 switchover agent stopped with no files changed, because `~/Desktop` is empty —
every current icon is a synthetic published row — so a `files` process pointed at it would draw
zero and three registered clauses would fall (`scripts/check.py:18314`, `scripts/check.py:17406`,
`www/m14.html:757-764`). It had the option of guessing a directory and producing a green-looking
tree. Instead it NARROWED "what do the five shortcuts become" to one question — which directory
does the desktop visualize — and found that `src/wm/taskbar.mjs:1375-1393` already keeps the
shortcuts reachable as start-menu places, so the deletion costs them nothing. That narrowing is
what made the decision cheap to take.

**Stale when:** never, while a delegate can produce a passing tree by choosing wrongly.

**Added:** 2026-12-02.

## P11 — A green suite is not a deterministic suite. An intermittent is RECORDED, never re-run until green

An intermittent failure MUST be written down with its SIGNATURE — the check, the clause, the
wall-clock time, and whether it passes in isolation — before the run is repeated. A re-run that
comes out green MUST NOT be reported as the answer.

**Why:** three in one day, 2026-12-01/02, all in `--only` isolation at the SAME wall-clock speed as
their full-suite failure, so the usual contention test said the wrong thing each time:

- `m7` failed on `one win_destroy reported both ids` at 18.15 s and passed alone at 18.36 s. It was
  a real race in `www/pagekernel.mjs`'s `resultOf` — the kernel's `results` posts are cumulative,
  so a query for the pid that died SECOND consumed the first one's batch and gave up. **Found only
  because the signature was written down instead of re-run.**
- `m23` failed on `aRealClickOnASegmentNavigated` at 10.10 s and passed alone at 10.39 s; four full
  suites, one red. Unexplained, recorded in `MILESTONES.md` §M25.
- `m16` failed on `bad: select` in a full suite over a **pristine `git archive` of HEAD** and passed
  under `--only m16` on that same copy. So HEAD itself is not 31/31 on every run of this machine.
- `syscall` (m0) failed on `no error or lost-reply path` in the INVERT phase of a full
  `--prove-failure` at 3.21 s, with `timedOutButReplied: 1` and every other counter 0, and came out
  **31 inverted, all failed** under `--only syscall --prove-failure` at 1.87 s. 2026-12-04, during
  M26, whose change touches neither `src/libos/syscall.mjs` nor the kernel's reply path. The plain
  phase of the same tree was 31 of 31 minutes earlier. A FOURTH under this rule, and the first in
  the inverted phase — which matters, because the inversion is the half that proves a check can
  fail, so an intermittent there is an intermittent in the thing that measures the measurements.

The variable in all three is ORDER or shared state, not duration — one browser, one origin, one
OPFS, thirty-one checks navigating into it in sequence.

**A FOURTH, AND IT IS THE ONE THIS RULE EXISTS FOR: THE CLAUSE WAS THE DEFECT.** `syscall` reported
one red in the invert phase of `--prove-failure` — `no error or lost-reply path` INVERTED AND
PASSED, so the plain expectation was false: the page saw `timedOutButReplied: 1` with every other
counter 0. Recorded before any re-run (FAIL at 3.21 s, ok at 1.75 s plain, not reproducible under
`--only syscall --prove-failure` at 1.87 s). **The counter was never a fault counter.** A
`timedOutButReplied` is a park whose `Atomics.wait` reached `REARM_MS` and found the reply already
published; the stub returns it and the caller reads `STATUS` and `R0` exactly as after an "ok",
which is constraint 46's finite re-arm doing its job. Measured three ways: a forced world
(`--negative reply-without-notify`, one `Atomics.notify` dropped per process) gives 16 of them at
50.1–55.0 ms with **every correctness clause green**; the bench's own
`bench/syscall-contention/results-sweep.json` already carries `timedOut` at 1,841 / 1,890 / 1,830 in
three runs it calls VALID; and at the suite's own N=16 the kernel's heartbeat already goes silent
for 25.5–32.8 ms against the 50 ms re-arm, so the margin was under 2×. `timedOut` and
`timedOutButReplied` are out of the quiet set; `every park returned its reply` and `re-arms under
the ceiling` replace them. **The re-run that would have come out green four times running is
exactly what this rule forbade, and it would have left a flaky gate in place.**

**Stale when:** the suite gives each check its own origin or its own volume, so order cannot be the
variable; or an intermittent goes a month without recurring and the record is retired with the date.

**Added:** 2026-12-02.

## P12 — A DEFECT SLOWER THAN THE SUITE IS INVISIBLE TO THE SUITE, INCLUDING ITS INVERSION

A program's own timeouts, ceilings, retry limits and expiries MUST be asserted as DATA — the
argument, the constant, the configured value — and MUST NOT be left to a check that waits for them.
When a change gives a long-lived program a lifetime, the clause MUST read what it was TOLD, never
how long it lived.

**Why:** `www/shell.mjs` spawned the desktop with `argv: () => ["files", "--desktop"]` — an arrow
taking no parameter, so the `ceilingMs` its caller passed at `:444` was dropped — while
`src/bin/files.mjs` hard-coded a 300 s ceiling and broke out of `for(;;)` when it arrived. The
process exited, `reapPid` took its window and surface, and a reader who left the tab for five
minutes came back to bare wallpaper: no icons, no selection, no menu, **and no error anywhere**,
because exiting at a declared ceiling is that program working as designed.

**THE WHOLE HARNESS WAS GREEN THROUGHOUT.** 31 of 31 checks, 1283 expectations, and all 1283
inverted and fired. The suite's longest check is about 93 s (`m2`), so a 300 s ceiling is past every
one of them — there is no run in which the defect is reachable. `--prove-failure` cannot help
either: it inverts expectations, and no expectation was about this.

**And it was never one row.** Designing the clause that catches it found two more already wrong:
`PROGRAMS.files` and `PROGRAMS.taskmgr` passed no ceiling at all, so a file manager opened from the
start menu died at 300 s and a task manager at 600 s, both with the window reaped and no error. The
desktop's disappearance was merely the loudest symptom.

The clause is `every staged program is given the live ceiling` on `check_landing`: it CALLS each
`PROGRAMS` row's `argv` with `LIVE_CEILING_MS` and requires the value to appear in what comes back.
Derived over the table, so a future row is covered with the harness unedited, and it catches the
hard shape as well as the easy one — a declared parameter that is ignored, which a text search for
`-c` passes straight over.

**Stale when:** the suite gains a check class that can advance or fake a clock, so a program's own
ceiling is inside the reach of a run.

**Added:** 2026-12-03.

## P13 — THE TREE MUST NOT BE EDITED WHILE THE SUITE IS RUNNING

No file the suite serves MUST be edited between the start and the end of a `scripts/check.py` run.
A run that overlapped an edit MUST be discarded and re-run, and MUST NOT be reported as a baseline.

**Why:** `scripts/serve.py` reads from disk PER REQUEST and sends `Cache-Control: no-store` (which
is P1's and P2's whole subject from the other side), and a full run issues ~17,000 of those requests
over about seven minutes. On 2026-12-03 a baseline run was started and the tree was edited while it
ran; `m24` and `m25` came back **BROKEN** with `kernel: panic: boot: ReferenceError: ensureHome is
not defined` — a half-applied edit, served to a page mid-run, and reported as a harness fault. The
run cost seven minutes and established nothing, which is worse than not running it: the one thing a
baseline is for is being trusted later.

**NOT what it covers.** It is not about speed and not about contention (that is P11). The failure is
that the artifact under test CHANGED DURING THE MEASUREMENT, so the run describes no tree.

**Stale when:** the suite snapshots the tree it serves — a `git archive` into a temp root per run,
which `docs/PRACTICES.md` P11's own `m16` entry already does by hand — so an edit during a run
cannot reach it.

**Added:** 2026-12-03.

---

## Retired

None yet. A retired rule keeps its number and gains the date and the reason it stopped being true.

## Reviews

**2026-12-03, at M25's completion** (the moment P1 fires). All twelve `Stale when:` conditions were
checked against the tree rather than recalled. **Nothing was deleted, because nothing had come
true** — and the three worth naming, because they are the ones a reader would guess had expired:
`scripts/serve.py:303,330` still resolves its root ONCE at startup (`REPO` from `__file__`, `root`
from `args.root`), so P1 stands; `scripts/check.py` carries 84 `failed=` declarations, so P3 stands;
and P11 is NOT eligible for its month-of-quiet retirement because `m23` recurred the same day, a
third time, on a clause its own recorded diagnosis does not explain.

P7 and P10 both earned their keep again in this milestone — `git show 21ccf39:bench/m25-grid/probe.py` went stale as
a RIG and now refuses with its reason instead of throwing, and a delegate stopped at a blocker with
no files changed rather than guessing a view. P9 was AMENDED rather than retired: its own count of
call sites had drifted, which is the rule arriving in the rule.
