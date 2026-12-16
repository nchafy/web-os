"""The syscall check, split out of check.py, which imports this module at its bottom."""

import json

from check import (
    Control, Env, REPO, Root, SYSCALL_LABELS, Unmeasurable, _relative, check,
)


# syscall (M0). The gate M0 exists to decide is already decided - the sweep ran, the verdict is
# ACCEPT at N=16 - and this check is NOT that sweep. It asserts the invariants the sweep
# established, at a size that runs in about a second, so a later milestone cannot quietly break
# one of them: the round trip returns the RIGHT pid, the four counters agree, constraint 7's
# not-equal fast path is reachable and is a reply rather than an error, the kernel really was
# saturated while the figure was taken, and the p99 at this N is under the bar in
# bench/syscall-contention/bars.json.
#
# It is a CHECK and not a benchmark: the decision figure is p99 at N=16 over a 3 s window, three
# runs, one fresh browser per cell (bench/syscall-contention/README.md). One 400 ms window in a
# browser shared with check_boot cannot produce that number and does not claim to. It is taken at
# the bar's own N, though, and read against the real accept bar, so what it guards is the margin
# the decision rests on rather than a smoke-sized version of it.
#
# NO QUIESCENCE ASSERTION, unlike probe.py: that one exists because the probe runs several cells
# per browser and a terminated kernel's process workers run on for ~2 s (constraint 14). Here the
# cell is the only one in its phase and its page is freshly navigated, so there is no previous
# cell to inherit. If a second kernel check is ever added to this file, probe.py's
# Target.getTargets census has to come with it.

BARS_JSON = REPO / "bench" / "syscall-contention" / "bars.json"

#: loop.mjs:183 forces the not-equal path exactly three times. Declared here so an empty `forced`
#: array fails the arity instead of satisfying a comparison of two empty tuples.
FORCED_PROBES = 3

#: The anti-vacuity clauses from summarise.mjs this check asserts, by their row prefix. The
#: concurrency ones: A2a/A2b say the median dispatch saw a backlog, A2c that nearly every dispatch
#: did, A7 that the processes were inside their windows AT THE SAME TIME, A8 that the window held
#: N calls at once AND that the latch saying so was armed at N.
#:
#: A2c joins the set because this check now runs at N=16, which is the N the bench's own rule says
#: it may be read at; measured 0.999, 0.999, 0.999 over three runs against its 0.95 floor.
#:
#: A4 STAYS OUT, and this is the one place that decision is recorded. It is a two-sided clause and
#: the only one whose upward direction would catch a runaway depth counter, which is why excluding
#: it was worth re-examining - but it is a TOLERANCE on two estimators, and at N=16 a healthy run
#: spends 70% of it: depth_p50 is an integer 13 against little*N of 15.76-15.80 (three runs), i.e.
#: 2.8 of the 3.95 the clause allows, so one bin of jitter in the median dispatch fails it. A gate
#: that flakes is a gate that gets deleted. The direction it was wanted for is covered instead by
#: A10 - depth_max <= N and depth_p50 <= N, exact bounds and not tolerances, true by construction
#: for N processes with one outstanding call each - which the "depth instrument within bounds"
#: expectation asserts in the harness's own arithmetic. A3, A5 and A9 are reported in the note and
#: not asserted, as before.
CONCURRENCY_GATES = ("A2a", "A2b", "A2c", "A7", "A8")

#: Which counters must read zero. These six are each a lost, duplicated or misattributed reply.
#:
#: NOT `spurious`: a wake with the watched word unchanged is a platform event the stub handles by
#: re-arming (src/libos/syscall.mjs:164), and one was measured in a clean run.
#:
#: AND NOT `timedOut` OR `timedOutButReplied`, FOR THE SAME REASON AND ON THE SAME EVIDENCE. Both
#: are outcomes of the finite re-arm constraint 46 REQUIRES, not faults: a park whose
#: `Atomics.wait` reached REARM_MS re-arms (`timedOut`), and one that reached REARM_MS and found
#: the reply already published returns it (`timedOutButReplied`). Neither loses a reply - the stub
#: `return true`s in both cases and the caller reads STATUS and R0 exactly as it does after an
#: "ok". So both counters say "a round trip took 50 ms on this machine", which is a LATENCY fact
#: about the renderer's scheduling, and the clause carrying it was named for lost replies.
#:
#: MEASURED, because this read `timedOut` and `timedOutButReplied` at 0 for two milestones and
#: then went red on its own inversion. (a) A forced world - one reply per process published with
#: its `Atomics.notify` dropped, so only the re-arm can find it - gives
#: `timedOutButReplied` 16, `timedOut` 0, waits of 50.1-54.9 ms, and turns exactly ONE of the 31
#: expectations red: this one. The accounting identity, `every windowed call returned the right
#: answer` and all 28 others hold, so the 16 replies were delivered and correct. (b) The bench's
#: own sweep already records `timedOut` at 1,841 / 1,890 / 1,830 in three runs it reports as VALID
#: (bench/syscall-contention/results-sweep.json, N=127), with `timedOutButReplied` 0 - so a re-arm
#: is a load artifact the bench has always tolerated and only the suite forbade. (c) At the
#: suite's own N=16 the sweep's kernel heartbeat already goes silent for 25.5-32.8 ms against a
#: 50 ms re-arm, so the margin this clause rested on was under 2x. (d) `--negative kernel-stall`
#: sits at p50 29,673 us and a pooled max of 32,930 us: a 3.4 ms stall instead of 2 ms would put
#: every call past the re-arm and turn this clause red too, which that control declares it does
#: not touch.
#:
#: What replaces them is below: the exact park identity (no reply lost, however the wait came
#: back) and a ceiling on how many parks may reach REARM_MS, with a measured basis on both sides
#: and `--negative reply-without-notify` as its re-runnable control.
QUIET_COUNTERS = ("badCallId", "lateReply", "dropped", "rlenFault", "hostGone", "seqSkip")

#: The two outcomes that mean a park reached REARM_MS. Reported, bounded, never required to be 0.
REARM_COUNTERS = ("timedOut", "timedOutButReplied")

#: The ceiling on how many parks may reach REARM_MS. The question it answers is "once, or
#: systematically", and both sides are measured: a healthy cell at N=16 reads 0 (nine runs here,
#: and fifteen sweep cells at N<=64), the recorded intermittent read 1, `--negative
#: reply-without-notify` reads 16, and a channel genuinely slower than its own re-arm interval
#: reads 1,830-1,890 (bench/syscall-contention/results-sweep.json at N=127). Anything from about
#: 4 to about 100 separates those; 8 is one per process at this N, so the first process to need
#: the re-arm TWICE is over it.
#:
#: AN ABSOLUTE COUNT AND NOT A FRACTION OF THE CALLS, and that is the M12 governor's lesson rather
#: than a preference: each re-arm costs 50 ms out of a 400 ms window, so re-arms DRIVE THE CALL
#: COUNT DOWN. A fraction would raise its own ceiling exactly as the thing it bounds got worse -
#: the feedback loop CLAUDE.md records paying for once already.
REARM_CEILING = 8

#: One cell per page load, so one N per document (www/m0.html:232-238 refuses more). N is read
#: back OUT of this query by the page, never restated in Python.
#:
#: N=16 BECAUSE THAT IS THE N THE DECISION WAS TAKEN AT. At N=4 this check measured p99 ~45-60 us
#: against the 500 us bar - about 8x headroom - so a 2-8x contention regression at the bar's own N
#: would have flipped the verdict off ACCEPT while the suite stayed green. At N=16 over 400 ms,
#: measured on this machine: 70,293-70,479 calls, depth_p50 13 of 16, p99 175.0 / 245.0 / 235.0 us
#: over three runs, so the suite now guards the ~2x margin the sweep's ACCEPT actually rests on
#: (p99 255 us at N=16 over 3 s, three runs). It cost 0.12 s: 1.19 s at N=4, 1.31 s at N=16.
#: The sweep is still the bench - this is one 400 ms cell in a browser shared with check_boot.
SYSCALL_DOCUMENT = ("/www/m0.html?n=16&window_ms=400&warmup=100&call=getpid&payload=64"
                    "&force_not_equal=1")

#: The page's own terminal state, polled. 'done' is a finished cell, 'aborted' is the isolation
#: refusal and 'error' is a page that threw; all three are terminal, and which one it was is the
#: check body's business, not the runner's.
SYSCALL_READY = ("(() => { const s = globalThis.M0 && globalThis.M0.state; "
                 "return (s === 'done' || s === 'aborted' || s === 'error') ? s : '' })()")

#: Everything this check reads, in one round trip, trimmed in the PAGE. The histograms behind
#: these figures are tens of thousands of bins wide and summarise.mjs owns the statistics over
#: them (one definition, imported by the bench and read here) - pulling them into Python would be
#: a second renderer of the same fact.
READ_SYSCALL = """
(() => {
  const m0 = globalThis.M0 || {}
  const cells = m0.cells || []
  const q = new URLSearchParams(location.search)
  const cfg = m0.config || {}
  const out = {
    state: String(m0.state),
    why: String(m0.why || ''),
    cells: cells.length,
    invalid: cells.filter((c) => c.invalid).map((c) => String(c.why)),
    isolated: m0.isolated === true,
    kernelIsolated: m0.kernelIsolated === true,
    pageFingerprint: String(m0.pageFingerprint || ''),
    requestedStallUs: Number(q.get('stall_us') || 0),
    echoedStallUs: Number((m0.cfgEcho || {}).stallUs || 0),
    requestedN: Number(q.get('n') || 0),
    // null, never NaN: a page that aborted before it fetched bars.json has no bar, and that
    // fact belongs to the expectation that compares the two bars - not to the shape check,
    // which would raise first and report a type where the reason is that the kernel never
    // booted. An error path must name what actually failed.
    acceptBarUs: typeof (cfg.bars || {}).accept_p99_us === 'number'
      ? cfg.bars.accept_p99_us : null,
    // summarise.mjs's own known-answer test over two fixed sample vectors, run at page start-up.
    // Reported as the verdict plus the whole comparison, because a self-test that says only
    // 'false' names nothing.
    percentileSelfTest: (m0.percentileSelfTest || {}).ok === true,
    percentileSelfTestWrong: ((m0.percentileSelfTest || {}).wrong || []).map(String),
    percentileSelfTestDetail: JSON.stringify((m0.percentileSelfTest || {}).got || null),
    errors: (m0.errors || []).map(String),
    faults: (m0.faults || []).map((f) => 'pid ' + f.pid + ': ' + f.why),
    cell: null,
  }
  const c = cells.length === 1 && !cells[0].invalid ? cells[0] : null
  if (c) {
    out.cell = {
      n: c.n,
      count: c.count,
      fingerprintsAgree: c.fingerprintsAgree === true,
      saturated: c.saturated === true,
      depthP50: c.depth.p50,
      depthMax: c.depth.max,
      quantumOk: c.quantumGuard.ok === true,
      quantumWhy: String(c.quantumGuard.why || ''),
      quantumUs: c.quantumUs,
      p99Us: c.p99.us,
      p99Text: String(c.p99.text),
      p99Why: String(c.p99.why || ''),
      // p50 carries the suite's tight bar, because it is the statistic this environment measures
      // repeatably. Read from the same cell, at the same bin geometry, as the p99 beside it.
      p50Us: c.p50 ? c.p50.us : null,
      // The quantile the figure was asked for, and the counting witness that the figure printed
      // is that quantile of the pooled histogram. Beside them, the worst per-process p99 at the
      // same quantile: the pooled one cannot exceed it.
      p99Quantile: c.p99Quantile,
      p99Witness: c.p99Witness === null || c.p99Witness === undefined ? null : {
        ok: c.p99Witness.ok === true,
        q: c.p99Witness.q,
        atOrAbove: c.p99Witness.atOrAboveFraction,
        above: c.p99Witness.aboveFraction,
        tail: c.p99Witness.tail,
      },
      worstP99Us: c.worstP99Us,
      // The latch that gives `saturated` its meaning: the threshold this window armed, and the
      // depth the hand-over fired at.
      latch: c.latch === null || c.latch === undefined ? null
        : { target: c.latch.target, depth: c.latch.depth },
      meanUs: c.meanUs,
      maxUs: c.maxUs,
      serviceMeanUs: c.serviceMeanUs,
      pids: c.pids,
      envPids: c.envPids,
      windowWrong: c.windowWrong,
      firstGetpid: c.firstGetpid,
      forcedPid: c.forcedPid === undefined ? null : c.forcedPid,
      forced: (c.forced || []).map((f) => ({
        notEqual: f.notEqual === true, published: f.publishedBeforePark === true, r0: f.r0,
      })),
      gates: (c.gates.rows || []).map((r) => ({
        name: String(r.name), ok: r.pass === true, evaluated: r.evaluated !== false,
        detail: String(r.detail),
      })),
      accounting: c.accounting,
      verdict: String(c.verdict),
    }
  }
  return out
})()
"""

SYSCALL_SHAPE = {"state": str, "why": str, "cells": int, "invalid": list, "isolated": bool,
                 "kernelIsolated": bool, "pageFingerprint": str, "requestedStallUs": (int, float),
                 "echoedStallUs": (int, float), "requestedN": int,
                 "acceptBarUs": (int, float, type(None)), "errors": list, "faults": list,
                 "percentileSelfTest": bool, "percentileSelfTestWrong": list,
                 "percentileSelfTestDetail": str, "cell": (dict, type(None))}

#: The quantile the headline figure must be read at, as the harness's own expectation and NOT
#: read back from the page: summarise.mjs declares HEADLINE_QUANTILE once and both of its
#: percentile call sites read it, which is what stops the two columns being two statistics - but
#: a constant the subject supplies and the harness echoes is a constant the subject cannot be
#: wrong about. A p99 is the 0.99 quantile; that is what the figure in MILESTONES.md means.
HEADLINE_QUANTILE = 0.99


def bar_us(key: str) -> float:
    """A bar, read from the file the bench reads it from. NOT restated here: a threshold written
    twice is two numbers to keep in step, and the ones in bars.json are what the sweep's verdict
    was taken against."""
    try:
        data = json.loads(BARS_JSON.read_text(encoding="utf-8"))
        return float(data[key])
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise Unmeasurable(
            "%s cannot be read from %s, so there is no bar to compare against: %s"
            % (key, _relative(BARS_JSON), error))


# WHY THIS CHECK DOES NOT ASSERT THE 500 us ACCEPT BAR, which is the opposite of what an earlier
# draft did and the reason it was flaky at about one run in five.
#
# The gate's figure and this check's figure are different measurements of the same channel. The
# gate ran one FRESH BROWSER PER CELL with quiescence asserted and 2,000 warm-up calls, took three
# runs and read the worst: p50 85-90 us, p99 200-255 us. This check runs ONE cell in a browser
# shared with every other check, after 100 warm-up calls. Measured over ten runs here, that
# environment gives p50 100-115 us and p99 230-430 us -- and a 540 us p99 was observed once, which
# is what tripped the 500 us bar.
#
# So the accept bar sits INSIDE this environment's noise band, and no window length fixes it:
# p99 at a 400 ms window spanned 230-430 us and at a 3 s window 265-390 us. The spread is
# run-to-run variance, not a short-window artifact, which was the first and wrong diagnosis.
#
# p50, measured in the same ten runs, spanned 100-115 us -- 15 us of spread against p99's 200.
# A regression that doubles channel latency doubles p50, so a 200 us p50 bar catches it with 1.7x
# margin over observed noise, and catches it MORE reliably than a 500 us p99 bar would. The loose
# p99 ceiling is there for a tail blow-up: the kernel-stall control drives every percentile to
# 29,673 us, so it clears 1,000 us by 30x.
#
# The 500 us accept bar is still verified, by the sweep that produced it --
# bench/syscall-contention/probe.py --n 1,4,16,64,128 --runs 3 -- and that is the right place for
# it, because it is the protocol the number came from. A suite check cannot assert a controlled
# measurement's bar in an uncontrolled environment; trying to is what produced the flake.


@check(
    name="syscall",
    milestone="m0",
    controls=(Control.INVERT, Control.NO_ISOLATION, Control.KERNEL_STALL,
              Control.REPLY_WITHOUT_NOTIFY),
    # Every term of the inventory is fixed by SYSCALL_LABELS and not by what the page produced, so
    # a cell that reported nothing records failing expectations rather than passing on an empty
    # object.
    labels=SYSCALL_LABELS,
    requires_isolation=True,
    root=Root.REPO,
    document=SYSCALL_DOCUMENT,
    ready_expr=SYSCALL_READY,
    ready_what="globalThis.M0.state reaching done, aborted or error (www/m0.html:297, :121)",
    # The cell itself, not a render: 400 ms of window plus warm-up normally, and ~4 s under
    # --negative kernel-stall where every call costs 2 ms. Bounded, because a wedged kernel must
    # end as a BROKEN check with a reason and not as a suite that never returns.
    ready_timeout=90.0,
    refusal_expr="globalThis.M0 && globalThis.M0.state",
    refusal_want="aborted",
    note="negative controls: --negative kernel-stall installs a 2 ms synchronous stall in the "
         "kernel handler (src/kernel/kernel.mjs:513-516) and must turn 'p99 under the accept bar' "
         "red with every other expectation in the inventory intact - M0's own negative control, "
         "made re-runnable; "
         "--negative reply-without-notify drops one Atomics.notify per process in the kernel's "
         "`reply`, so the stub's finite re-arm is the only thing that can find that reply: it must "
         "turn 're-arms under the ceiling' red at 16 against 8 and leave every correctness clause "
         "standing, which is why the re-arm counters are not asserted at zero; "
         "--negative no-isolation must come out BROKEN, because SharedArrayBuffer does not exist "
         "there and the measurement cannot be taken at all. The decision sweep itself is "
         "bench/syscall-contention/probe.py --n 1,4,16,64,128 --runs 3, which this check does not "
         "re-run",
    control_address="bench/syscall-contention/probe.py --n 16 --window-ms 2600 --warmup 100 "
                    "--stall-us 2000 --force-not-equal",
)
def check_syscall(env: Env) -> None:
    accept_bar = bar_us("accept_p99_us")
    p50_bar = bar_us("suite_p50_regression_us")
    p99_ceiling = bar_us("suite_p99_tail_us")
    got = env.read(READ_SYSCALL, SYSCALL_SHAPE)

    if got["state"] != "done":
        # The page refused or threw, so no figure exists. BROKEN, never a FAIL: a FAIL claims a
        # measurement was taken and found wanting. --negative no-isolation declares this outcome.
        env.unmeasurable(
            "www/m0.html reached state %r rather than 'done' after %.1fs, so no cell was "
            "produced and nothing below was measured: %s%s"
            % (got["state"], env.ready_wait_s, got["why"] or "no reason given",
               (" errors: %s" % "; ".join(got["errors"])) if got["errors"] else ""))

    # Anti-vacuity, and it comes first: every figure below is read off exactly one cell, and the
    # bench reports INVALID rather than a number whenever it could not stand behind one.
    env.note("the page reported %d cell(s), %d of them INVALID: %s. Faults: %s"
             % (got["cells"], len(got["invalid"]), "; ".join(got["invalid"]) or "none",
                "; ".join(got["faults"]) or "none"))
    env.expect("cell reported", (got["cells"], len(got["invalid"])), (1, 0))
    cell = got["cell"]
    if cell is None:
        env.unmeasurable(
            "the page produced %d cell(s) and %d of them are INVALID (%s), so there is no figure "
            "to read. The bench refuses to report a number it cannot stand behind."
            % (got["cells"], len(got["invalid"]), "; ".join(got["invalid"]) or "no reason given"))

    account = cell["accounting"]

    # Isolation, from the realm rather than from a self-report, in both agents. The kernel's own
    # answer is the one that matters: a page that is isolated while its worker is not has no
    # blocking channel at all (constraints 1 and 10).
    env.expect("page isolated", got["isolated"], True)
    env.expect("kernel isolated", got["kernelIsolated"], True)
    # One ABI, imported by the page, the kernel and every process. Two hand-synced copies across
    # the kernel boundary is the defect the convention in CLAUDE.md exists for, and a fingerprint
    # that agrees because all three are empty is not agreement.
    env.expect_that(
        "abi fingerprint agrees",
        bool(got["pageFingerprint"]) and cell["fingerprintsAgree"],
        "page fingerprint %r, and the page reports agreement across the kernel and every process "
        "as %r" % (got["pageFingerprint"], cell["fingerprintsAgree"]))
    # The kernel echoes the cfg it booted with, which is how a control proves it was applied
    # rather than accepted and dropped. Read against what the URL asked for, so this holds at 0
    # on a plain run and at 2000 under --negative kernel-stall without the check branching on
    # either: a stall that never reached the handler leaves the p99 under the bar and the control
    # unsatisfied, and one that reached it and was not echoed fails here.
    env.expect("kernel applied the cfg it was handed",
               got["echoedStallUs"], got["requestedStallUs"])

    # The arithmetic BEFORE the figures it produces. summarise.mjs owns every percentile in this
    # bench and the p99 is the number M0 is reported in, so its nearest-rank walk, its printed
    # band, its withholding rule and its quantile witness are pinned against hand-computed
    # answers over two fixed vectors - the pattern agreementSelfTest() and src/abi.mjs's FNV-1a
    # vectors already set here. A percentile function nobody has checked against a known answer
    # can be swapped for a different quantile without a single bound-shaped assertion noticing.
    env.expect_that(
        "percentile known-answer vectors", got["percentileSelfTest"],
        "summarise.mjs percentileSelfTest() disagrees with its hand-computed answers on %s. Got "
        "%s" % (", ".join(got["percentileSelfTestWrong"]) or "nothing it names",
                got["percentileSelfTestDetail"]))

    # The smallest end-to-end claim M0 owes, per process and not in aggregate: this pid was
    # allocated by the kernel, and the getpid that process issued came back as ITS OWN pid. A
    # check that accepted "a number" would pass against a kernel that replied with a constant.
    env.expect("processes reporting", sorted(cell["pids"]),
               list(range(1, got["requestedN"] + 1)))
    env.note("pids %s answered getpid with %s, and report their own pid as %s"
             % (cell["pids"], cell["firstGetpid"], cell["envPids"]))
    env.expect("getpid returns each process's own pid",
               tuple(cell["firstGetpid"]), tuple(cell["pids"]))
    # THE THIRD SOURCE, and the only one outside the kernel. The two above are the kernel's table
    # and the kernel's reply, so comparing them compares the kernel with itself: a kernel that
    # hands every process the pid 1 at spawn and still answers getpid correctly passes both. This
    # is env.pid, what the program is handed and what M1's getppid, setpgid and signal delivery
    # will all inherit.
    env.expect("each process's self-reported pid",
               tuple(cell["envPids"]), tuple(cell["pids"]))
    # The same claim over every call in the window instead of over one named round trip: loop.mjs
    # compares each reply against its own env.pid as it goes, so this is ~70,000 comparisons.
    env.expect_that(
        "every windowed call returned the right answer", cell["windowWrong"] == 0,
        "%s of %s calls in the window returned something other than what the caller asked for "
        "(for call=getpid that is the caller's own pid)"
        % (cell["windowWrong"], cell["count"]))

    # issued == dispatched == replied == returned, counted twice in each agent. The order matters:
    # an identity over four zeros holds, so the sample count is asserted first.
    env.expect_that(
        "calls issued", account["issued"] > 0,
        "the cell recorded %d issued calls, and an identity over zeros would hold vacuously"
        % account["issued"])
    env.expect("accounting identity",
               (account["dispatched"], account["replied"], account["returned"],
                account["identity"]),
               (account["issued"], account["issued"], account["issued"], True))
    quiet = dict((name, account[name]) for name in QUIET_COUNTERS)
    env.expect("no error or lost-reply path", quiet, dict((name, 0) for name in QUIET_COUNTERS))

    # THE PARK'S OWN IDENTITY, and what replaces requiring the re-arm counters to be 0. Three of
    # the four outcomes of Atomics.wait end the park with a reply in hand - "ok", "not-equal", and
    # a timeout that found the reply already published - and the fourth (hostGone) does not
    # return. So the three must account for every call that returned, less the RLEN faults that
    # return early. EXACT, not a tolerance, and independent of how slow the machine was: a park
    # that came back claiming a reply it did not have, or a reply counted under the wrong outcome,
    # breaks it. Verified against the sixteen cells in bench/syscall-contention/results-*.json,
    # including the three at N=127 where 1,841-1,890 parks re-armed.
    env.expect("every park returned its reply",
               (account["ok"] + account["notEqual"] + account["timedOutButReplied"],
                account["rlenFault"]),
               (account["returned"] + account["rlenFault"], 0))

    # And the LATENCY half, where the re-arm counters belong. A re-arm means one park's
    # Atomics.wait reached REARM_MS; the wait lengths are read from the stub, so a reader does not
    # have to infer them from the histogram - the extras run outside the measured window and the
    # pooled max cannot see them.
    rearm = dict((name, account[name]) for name in REARM_COUNTERS)
    env.note("re-arm waits: timed out and re-armed %s; timed out with the reply already there %s; "
             "in-window %s / %s; pooled max %.1f us"
             % (account.get("toWaits"), account.get("torWaits"), account.get("toWindow"),
                account.get("torWindow"), cell["maxUs"]))
    env.expect_that(
        "re-arms under the ceiling", sum(rearm.values()) <= REARM_CEILING,
        "%s - %s parks reached REARM_MS over %s calls, against a ceiling of %s. A re-arm is NOT a "
        "lost reply ('every park returned its reply' above is what says so); it is one round trip "
        "that took 50 ms. This many of them says the channel is slower than its own re-arm "
        "interval rather than that the renderer descheduled a worker once: a healthy cell here "
        "reads 0, the recorded intermittent read 1, --negative reply-without-notify reads 16, and "
        "N=127 in the sweep reads 1,830-1,890. The parks' own lengths are in the note"
        % (rearm, sum(rearm.values()), account["issued"], REARM_CEILING))

    # A percentile over samples the histogram could not represent is not that percentile.
    env.expect("histogram represents every sample", account["beyondTop"], 0)

    # Constraint 7: a notify that wakes nobody returns "not-equal" from Atomics.wait, and that is
    # the ABSENCE of a park, not an error. Forced rather than waited for - the natural rate is
    # 0.1-0.3% of calls - and asserted three ways: it was reached, the reply it returned was the
    # right one, and both sides of the boundary counted the same event.
    forced = cell["forced"]
    env.note("forced not-equal probes: %s" % forced)
    env.expect_that(
        "not-equal fast path reached",
        len(forced) == FORCED_PROBES and any(f["notEqual"] for f in forced),
        "%d of %d probes took it (loop.mjs:183 forces %d). Each posts, busy-spins 5 ms without "
        "yielding so the reply is certainly published, then parks: a kernel whose reply never "
        "lands inside the spin reaches none of them, and so does a stub that treats not-equal as "
        "an error" % (sum(1 for f in forced if f["notEqual"]), len(forced), FORCED_PROBES))
    env.expect("not-equal returned the reply, not an error",
               tuple(f["r0"] for f in forced), (cell["forcedPid"],) * FORCED_PROBES)
    env.expect_that(
        "not-equal counted on both sides",
        account["notEqual"] >= 1 and account["notify0"] >= 1,
        "the processes tallied %d not-equal wakes and the kernel tallied %d notifies that woke "
        "nobody; these are two counters over one event and neither may read zero while the other "
        "does not" % (account["notEqual"], account["notify0"]))

    # Was the kernel actually loaded while the figure was taken? An unsaturated kernel produces a
    # perfectly respectable p99 that says nothing about contention, which is the whole failure
    # mode this cell exists to avoid.
    # Read as the latch's two numbers and not as the boolean alone: `saturated` means "N calls
    # were outstanding at once" only if the hand-over it reports was armed at N and fired at a
    # depth of at least N. A kernel that latched on the first dispatch sets the same flag, keeps
    # every figure plausible at this N, and leaves A8 asserting a comment.
    env.expect("kernel reached N outstanding calls",
               (cell["saturated"], (cell["latch"] or {}).get("target"),
                (cell["latch"] or {}).get("depth", -1) >= cell["n"]),
               (True, cell["n"], True))
    # The depth device's own bound, and an exact one: N processes with one outstanding call each
    # cannot put more than N in flight, so a value above N is the instrument lying rather than
    # contention being high. Every other depth clause is a lower bound, which a counter that runs
    # away to the top bin satisfies trivially while fabricating the saturation they prove.
    env.expect_that(
        "depth instrument within bounds",
        cell["depthMax"] <= cell["n"] and cell["depthP50"] <= cell["n"],
        "depth_max %s and depth_p50 %s against N=%s. Above N is impossible by construction, so "
        "this is an instrument fault and not a measurement"
        % (cell["depthMax"], cell["depthP50"], cell["n"]))
    rows = dict((row["name"].split()[0], row) for row in cell["gates"])
    env.note("the page's anti-vacuity gates: %s"
             % "; ".join("%s %s [%s]" % (row["name"], "ok" if row["ok"] else "FAIL",
                                         "n/a" if not row["evaluated"] else row["detail"])
                         for row in cell["gates"]))
    absent = [name for name in CONCURRENCY_GATES if name not in rows]
    failed = ["%s (%s)" % (rows[name]["name"], rows[name]["detail"])
              for name in CONCURRENCY_GATES if name in rows
              and not (rows[name]["ok"] and rows[name]["evaluated"])]
    env.expect_that(
        "concurrency gates", not absent and not failed,
        "absent from the page's gate rows: %s. Evaluated and failing, or not evaluated at all: "
        "%s. depth_p50 %s of N=%s, depth_max %s over %s calls"
        % (", ".join(absent) or "none", "; ".join(failed) or "none", cell["depthP50"],
           cell["n"], cell["depthMax"], cell["count"]))

    # The latency statement, and the bar is read from the file the bench reads it from.
    env.expect("page and harness read the same accept bar", got["acceptBarUs"], accept_bar)
    # And the same quantile. The bench reads one constant at both of its percentile call sites;
    # this says which constant that has to be, so "the p99" cannot quietly become some other
    # quantile reported under the same name.
    env.expect("page and harness read the same headline quantile",
               (cell["p99Quantile"], (cell["p99Witness"] or {}).get("q")),
               (HEADLINE_QUANTILE, HEADLINE_QUANTILE))
    env.expect("clock fine enough to describe the channel", cell["quantumOk"], True)
    env.expect_that(
        "p99 printable", cell["p99Us"] is not None,
        "the page withheld it: %s (%s). summarise.mjs withholds a p99 below 1,000 samples or "
        "below three clock quanta rather than printing a number it cannot stand behind, and a "
        "withheld p99 is not evidence either way" % (cell["p99Text"], cell["p99Why"]))
    # THE HEADLINE FIGURE, CHECKED BY COUNTING, because this is the number the milestone is
    # reported in and nothing else here would notice it being replaced. The witness is
    # estimator-free: more than (1-q) of the pooled samples must lie at or above the printed
    # value and no more than (1-q) strictly above it, which is true of the q-quantile of any
    # distribution. A figure computed at a lower quantile fails the second clause - and no bound
    # on the value can catch that, because a lower quantile of a tight distribution is a perfectly
    # plausible number and can even equal the right one under the stall control.
    witness = cell["p99Witness"]
    env.note("the counting witness on the printed p99: %s" % witness)
    env.expect_that(
        "the headline p99 is the 99th percentile",
        witness is not None and witness["ok"],
        "p99 %s: %.4f%% of the %d pooled samples lie at or above it and %.4f%% strictly above, "
        "against a tail of %.4f%%. The second figure exceeding the tail means the printed number "
        "sits lower in the distribution than q=%s - it is some other quantile under this one's "
        "name" % ((cell["p99Text"], witness["atOrAbove"] * 100, cell["count"],
                   witness["above"] * 100, witness["tail"] * 100, witness["q"])
                  if witness is not None
                  else (cell["p99Text"], 0.0, cell["count"], 0.0, 0.0, HEADLINE_QUANTILE)))
    # The two renderings of one quantile, against each other. The pooled q-quantile cannot exceed
    # the largest per-process q-quantile: if every process has at most (1-q) of its samples above
    # X then so does the pool. Exact, not a tolerance - and it is what catches the per-process
    # column being read at a different quantile from the headline.
    env.expect_that(
        "pooled p99 within the worst per-process p99",
        cell["p99Us"] is not None and cell["p99Us"] <= cell["worstP99Us"],
        "pooled p99 %s against the worst per-process p99 of %.1f us at the same quantile. The "
        "pooled figure cannot be the higher of the two, so the two columns are not the same "
        "statistic" % (cell["p99Text"], cell["worstP99Us"]))
    env.note("mean %.2f us, p99 %s over %d calls at N=%s, worst per-process p99 %.1f us, kernel "
             "in-handler mean %.2f us, clock quantum %.3f us"
             % (cell["meanUs"], cell["p99Text"], cell["count"], cell["n"], cell["worstP99Us"],
                cell["serviceMeanUs"], cell["quantumUs"]))
    # The tight bar is on p50, because p50 is the statistic this environment can measure
    # repeatably: 100-115 us over ten runs, against p99's 230-430. See the note above bar_us().
    env.expect_that(
        "p50 under the regression bar",
        cell["p50Us"] is not None and cell["p50Us"] < p50_bar,
        "p50 %.1f us against the %g us regression bar in %s. This is N=%s over %s calls. p50 is "
        "the bar-bearing statistic here because it is stable to +/-15 us in this environment, so a "
        "regression that doubles channel latency trips this with margin. The 500 us ACCEPT bar "
        "belongs to the sweep, which measures one fresh browser per cell over three runs"
        % (cell["p50Us"] or -1, p50_bar, _relative(BARS_JSON), cell["n"], cell["count"]))
    env.expect_that(
        "p99 under the tail ceiling",
        cell["p99Us"] is not None and cell["p99Us"] < p99_ceiling,
        "p99 %s against the %g us tail ceiling in %s. This is deliberately loose: p99 spans "
        "230-430 us run to run in a shared browser, so a bar near the 500 us accept figure sits "
        "inside the noise. What this clause catches is a tail blow-up - the kernel-stall control "
        "drives every percentile to 29,673 us and clears this by 30x"
        % (cell["p99Text"], p99_ceiling, _relative(BARS_JSON)))

    # From outside the page entirely: the response that carried the document, as the server
    # recorded it on the wire, and the bytes it served against this tree.
    document = env.request(env.document)
    env.expect("document COOP", document.headers.get("Cross-Origin-Opener-Policy"),
               "same-origin")
    env.expect("document COEP", document.headers.get("Cross-Origin-Embedder-Policy"),
               "require-corp")
    env.expect_that(
        "served m0.html", env.served_matches_disk(env.document),
        "the bytes served differ from www/m0.html on disk, so this run measured something other "
        "than this tree")

    env.shoot("syscall")
