// M26's owed measurement, as a REAL PROCESS: CAN A PROCESS HOLD `WROLE_DESKTOP` AND A SURFACE?
//
// `MILESTONES.md` §M25 §What is NOT done names this the first thing the next slice must MEASURE
// rather than assume: the only reading taken went through `WinHost.handle`, which is the page's
// half alone — no process asked for that surface and the kernel was not told.
//
// This program asks, for ONE order, named in argv. §What is owed says the fix is either "`files`
// must `setRole` BEFORE `win_surface`" or "`#role` must test `entry.surface`", and which of those
// is needed is a fact about which order survives — so both are run, as TWO PROCESSES one after
// the other.
//
// ONE PROCESS PER ORDER IS FORCED BY THE KERNEL AND IS NOT A STYLE CHOICE. `WinMgr.setRole`
// permits exactly one desktop and answers -EBUSY to a second (`src/kernel/wins.mjs:1290`). The
// first draft of this probe made both windows in one process and the second `setRole` was refused
// EBUSY — which left the second order UNEXERCISED while its renderer-count clause went GREEN,
// because a window that never became a desktop never grows the second renderer. A false green on
// a clause nobody drove. The desktop slot is freed when the holding process is reaped, so the
// orders must be measured in sequence.
//
// THE RING IS NOT DRAINED HERE. A window `read` blocks, so a program cannot sample its own ring
// and carry on; two earlier drafts parked in `Atomics.wait` and returned no account at all. The
// kernel's `clientW`/`clientH` in `win-state` record what it actually pushed, which is a better
// witness than a program's inference, and `bench/m25-role/page.html` reads them while this
// program holds.

import { WROLE_DESKTOP, WROLE_NORMAL, DL_FILL_RECT } from "/src/abi.mjs";

/** The surface this program asks for, DEVICE px — `win_surface`'s unit and nothing else's. Small
 *  and fixed so no clause has to know the work area: the subject is which renderer survives, not
 *  how big it is. */
const SURF_W = 320;
const SURF_H = 200;

/** THE BOX THIS PROGRAM ASKS ITS WINDOW TO BE, CSS px, declared once and reported in the account.
 *  It is the control's subject that fixes the numbers rather than taste: `Win.boxForState` re-boxes
 *  a `WROLE_DESKTOP` window onto the work area, so the only way to SEE the role do that is for this
 *  box to differ from the work area in all four terms.
 *
 *  IT WAS 800 x 600 AT 40,40 AND THAT WAS TWO OF THE FOUR BY ACCIDENT OF THE VIEWPORT. Measured on
 *  this page's 756 x 469 desktop with `setRole` never called, the kernel settled on
 *  `756x469 at 40,40`: `clampBox` caps w and h at the surface, so both COINCIDED with the work area
 *  and only the origin still discriminated. A box that fits inside the smallest desktop a run is
 *  likely to get keeps all four terms distinct — measured `420x300 at 48,48` against
 *  `756x469 at 0,0`. */
const ASKED = { x: 48, y: 48, w: 420, h: 300 };

export async function run(env) {
  const noRole = env.argv.includes("--control-no-role");
  const at = env.argv.indexOf("--order");
  /* AN ABSENT OR MISSPELLED `--order` IS REFUSED AND NEVER DEFAULTED. `indexOf` answers -1 when
   * the flag is absent, so `argv[at + 1]` is `argv[0]` — the program's own name — which matches no
   * world and fell through to `role-first`. A harness that forgot the flag got a complete and
   * plausible account of a world it had not asked for, which is worse than an error. */
  const ORDERS = ["role-first", "surface-first", "role-only"];
  const asked = at >= 0 ? env.argv[at + 1] : undefined;
  if (!ORDERS.includes(String(asked))) {
    return {
      exit: 2, program: "m25role",
      why: `--order wants one of ${ORDERS.join(", ")}; got ${JSON.stringify(asked)}`,
    };
  }
  /* THREE WORLDS, AND THE THIRD IS A REGRESSION GUARD RATHER THAN A VARIANT. `role-only` is the
   * shape `src/bin/desktop.mjs` has today — a desktop that never surfaces — so it is what says
   * the page's icon-view path survived teaching `#role` to leave a live surface alone. Without
   * it, a fix that simply stopped building `IconView` would pass every other clause here and
   * take the only program that uses it down. */
  const order = asked === "surface-first" ? ["surface", "role"]
    : asked === "role-only" ? ["role"]
      : ["role", "surface"];
  const name = asked === "surface-first" ? "surface-then-role"
    : asked === "role-only" ? "role-only"
      : "role-then-surface";

  const account = {
    program: "m25role",
    controlNoRole: noRole,
    name,
    notes: [],
  };

  if (noRole) {
    account.notes.push(
      "CONTROL: setRole is never called, so this window is not a desktop and `Win.boxForState` " +
      "has no role to re-box it for. The frame must then keep the box asked for above instead of " +
      "the work area — which is what couples that reading to the ROLE. The note used to say the " +
      "RENDERER COUNT must read one; M25 deleted the renderer a role used to imply (D43), so " +
      "that sentence described a coupling the tree no longer has.",
    );
  }

  account.world = await world(env, name, order, noRole);

  /* THEN STAY ALIVE WHILE THE PAGE COUNTS THE RENDERERS, and that is not a convenience. An
   * account arrives on a process's DEATH and `reapPid` takes its windows with it (M23's own bill),
   * so a page that waited for the result would be counting renderers in a window the kernel had
   * already destroyed — and would read ZERO as cleanly as it reads ONE. The hold is declared in
   * argv so the page owns the number, and `heldMs` is what says the hold really happened. */
  const holdAt = env.argv.indexOf("--hold");
  const holdMs = holdAt >= 0 ? Math.max(0, Number(env.argv[holdAt + 1]) || 0) : 0;
  if (holdMs > 0) {
    const from = now();
    await sleep(holdMs);
    account.heldMs = Math.round(now() - from);
  } else {
    account.heldMs = 0;
    account.notes.push("no --hold: the page cannot have counted renderers in a live window.");
  }

  return { exit: 0, ...account };
}

/**
 * One world: a window, then the two steps in the given order.
 *
 * EVERY REFUSAL IS NAMED SEPARATELY. A single "it refused" passes for a kernel that refused for
 * the wrong reason, which is the rule M3's `truncate` was caught by: it answered ENOENT where it
 * owed EROFS, and only the per-call assertion saw it.
 */
async function world(env, name, order, noRole) {
  const row = {
    name, order: order.join(" -> "),
    win: 0, fd: -1,
    created: "", roleSaid: "", surfaceSaid: "",
    roleErrno: 0, surfaceErrno: 0,
    role: WROLE_NORMAL,
    surfaced: false,
    drew: "",
    why: "",
  };

  const made = env.win.create({ title: `m25role ${name}`, ...ASKED });
  if (typeof made === "number") {
    row.created = env.std.errnoName(made);
    row.why = `win_create: ${row.created}`;
    return row;
  }
  row.created = "ok";
  row.win = made.win;
  row.fd = made.fd;
  /* WHAT WAS ASKED FOR, reported so a clause can show it beside the box the kernel settled on.
   * `Win.boxForState` re-boxes a desktop onto the work area and `clampBox` caps everything else, so
   * "the kernel has X" means nothing to a reader without "the program wanted Y". */
  row.asked = { ...ASKED };

  for (const step of order) {
    if (step === "role") {
      if (noRole) { row.roleSaid = "not attempted (control)"; continue; }
      const r = env.win.setRole(made.fd, WROLE_DESKTOP);
      row.roleErrno = r < 0 ? -r : 0;
      row.roleSaid = r < 0 ? env.std.errnoName(r) : "ok";
      if (r >= 0) row.role = WROLE_DESKTOP;
    } else {
      const r = env.win.surface(made.fd, SURF_W, SURF_H);
      row.surfaceErrno = r < 0 ? -r : 0;
      row.surfaceSaid = r < 0 ? env.std.errnoName(r) : "ok";
      row.surfaced = r >= 0;
    }
  }

  /* A DRAW, because a surface nothing drew into cannot be told from a surface that was destroyed
   * under the program. One opaque rect over the whole surface. */
  if (row.surfaced) {
    const rc = env.win.draw(made.fd, [
      { op: DL_FILL_RECT, a0: 0, a1: 0, a2: SURF_W, a3: SURF_H, a4: 0x3366ccff, a5: 0 },
    ]);
    row.drew = rc < 0 ? env.std.errnoName(rc) : "ok";
  } else {
    row.drew = "not attempted";
  }

  return row;
}

const now = () => performance.now();
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
