/**
 * THE DOUBLES A PROBE STANDS A KERNEL UP WITH, where more than one probe needs the same one.
 *
 * At `bench/` root and not inside a milestone directory because no milestone owns these: three
 * probes across M20, M21 and M25 build the same fake `env.proc`, and five copies of one contract is
 * how the five stop agreeing. `bench/m20-verbs/loader.mjs` is the other shared file here, and it is
 * reached by path on the command line rather than imported, which is why this is the first import
 * that crosses a milestone directory.
 *
 * WHAT A DOUBLE HERE OWES. Constraint 98: a double MUST NOT be gentler than the thing it stands
 * for. The failure that produced this file is the same rule in the other direction — a double that
 * is INCOMPLETE. `src/bin/files.mjs` grew a `sigaction` call when the colour scheme became
 * switchable, and three probes drove it with a `proc` that had `spawn` and `nanosleep` and nothing
 * else, so each died at load with `env.proc.sigaction is not a function` and reached not one
 * clause. A harness that cannot reach its subject MUST fail loudly, and these did; what they could
 * not do is keep measuring.
 *
 * A STUB RETURNING 0 WOULD HAVE BEEN THE GENTLE FIX AND IS REFUSED. `sigaction` answers the
 * PREVIOUS disposition, not success, so `() => 0` is right only for the first call on a signal and
 * silently wrong after it; and it accepts a signal the kernel refuses, which is a double admitting
 * what the thing it stands for would reject.
 */
import { SIG_DFL, SIG_IGN, SIG_HANDLE, SIGKILL, SIGSTOP, EINVAL } from "/src/abi.mjs";

/**
 * `env.proc` for a probe that drives a program against a fake kernel.
 *
 * `sigaction` is `HANDLERS.sigaction` in `src/kernel/calls.mjs`, transcribed: the same signal range,
 * the same two uncatchable signals, the same disposition set, and the previous disposition as the
 * return. `dispositions` is exposed so a probe can assert what a program armed rather than taking
 * the call's silence for it.
 *
 * It delivers nothing. A probe here runs a program to completion in one task with no SAB and no
 * control word, so there is no syscall entry for a signal to arrive at — which is why installing a
 * handler is all this can honestly stand for, and why a probe about signal DELIVERY needs the real
 * kernel instead (`bench/wchan/probe.mjs` is that shape).
 *
 * @param {object} [over] fields to override or add, merged last.
 */
export function procDouble(over = {}) {
  const dispositions = new Map();
  return {
    dispositions,
    spawn: () => 42,
    nanosleep: () => 0,
    sigaction(sig, disp) {
      if (sig < 1 || sig > 31 || sig === SIGKILL || sig === SIGSTOP) return -EINVAL;
      if (disp !== SIG_DFL && disp !== SIG_IGN && disp !== SIG_HANDLE) return -EINVAL;
      const old = dispositions.get(sig) ?? SIG_DFL;
      dispositions.set(sig, disp);
      return old;
    },
    ...over,
  };
}

/**
 * A SELF-TEST, because a double that has stopped matching its original is the defect this file
 * exists to prevent and nothing else would say so. It asserts the three readings the transcription
 * is about: a first arm answers `SIG_DFL`, a second answers what the first installed, and both
 * refusals the kernel makes are made here.
 *
 * It throws rather than returning a verdict: a probe importing this must not start on a broken one.
 */
export function selfTest() {
  const p = procDouble();
  const first = p.sigaction(10, SIG_HANDLE);
  if (first !== SIG_DFL) throw new Error(`a first arm answered ${first}, not SIG_DFL`);
  const second = p.sigaction(10, SIG_IGN);
  if (second !== SIG_HANDLE) throw new Error(`a second arm answered ${second}, not the first`);
  if (p.dispositions.get(10) !== SIG_IGN) throw new Error("the disposition was not recorded");
  if (p.sigaction(SIGKILL, SIG_HANDLE) !== -EINVAL) throw new Error("SIGKILL was catchable");
  if (p.sigaction(10, 99) !== -EINVAL) throw new Error("an unknown disposition was accepted");
  return { armed: p.dispositions.size };
}
