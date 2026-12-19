// THE CONTROL PANEL'S TWO PAGES, driven as a real process under plain node: does a reader reach the
// screen saver's timings, and does a press there write the setting rather than only look like it?
//
// WHY THIS IS NOT IN `bench/theme/`: that rig drives the panel through a real browser to answer a
// question about the CHROME — a scheme switch has to reach a window frame, which only a page can
// show. The subject here is the panel's own logic: which page is open, which row the cursor is on,
// what argv a press builds, and where the value on screen comes from. None of that needs a renderer,
// and a browser is the slowest way to ask it. `bench/theme/switch.py` goes on reading
// `CONTROL_METRICS.rowBox` through the program's own metrics, so the strip this change inserts above
// the rows moves that probe's press target with it.
//
// WHAT A PRESS IS WORTH HERE, and the reason the clauses read argv rather than pixels: this program
// writes nothing. It spawns `screensaver --set-blank`, which writes the file and signals every live
// process, and the row moves when the RE-READ moves it (`src/bin/control.mjs`' own rule, constraint
// 449). So "the panel works" is two separable claims — it builds the right argv, and it draws what
// the file says and never what it just asked for — and a clause that read the row after a spawn
// would pass over a panel that moved its own mark optimistically.
//
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/control-panel/probe.mjs
//   node --experimental-loader ./bench/m20-verbs/loader.mjs bench/control-panel/probe.mjs --controls
//
// The loader is load-bearing: `src/bin/control.mjs` imports `/src/abi.mjs` by a server-absolute
// path, so a plain `node` run fails to RESOLVE rather than reporting a smaller number.

import * as fs from "node:fs";
import * as os from "node:os";
import * as nodePath from "node:path";

const argv = process.argv.slice(2);

const abi = await import("/src/abi.mjs");
const std = await import("/src/libos/std.mjs");
const shipped = await import("/src/bin/control.mjs");

const {
  POLLIN, POLLHUP,
  WEV_KEY, WEV_POINTER, WEV_CLIENT,
  WPTR_DOWN, WPTR_MOVE,
  WKEY_UP, WKEY_DOWN, WKEY_LEFT, WKEY_RIGHT,
  SAVER_BLANK_AFTER_S, SAVER_WAKE_AFTER_S,
  dprFixed,
} = abi;

const HOME = std.HOME_DIR;

/* ---- the controls -------------------------------------------------------------------------- */

const CONTROLS = {
  "panel-writes-the-file": {
    why: "the panel writes `~/.config/screensaver` itself instead of spawning the program that owns "
       + "it. The value on screen is then correct and no running saver is ever told, so the screen "
       + "goes on blanking at the old time until something restarts it — and the panel looks "
       + "perfectly correct the whole while, which is why one writer and one broadcaster is a rule "
       + "and not a preference (constraint 449)",
    patch: {
      at: "src/bin/control.mjs",
      find: "    const pid = env.proc.spawn(path, [SAVER_PROG, row.set, String(next), \"--quiet\"]);",
      with: "    std.writeSaver(env, saverPath, { ...timings, [row.key]: next });\n"
          + "    const pid = 0;",
    },
    /* IT MOVES EVERY ARGV CLAUSE AND THAT IS THE POINT, not a sign the control is too broad: this
     * program's whole effect IS an argv, so a world in which it writes instead reaches every clause
     * that reads one. A control declaring two of the seven would be claiming a narrower subject than
     * it has. */
    moves: [
      "a press on a saver row spawns the program that owns the setting",
      "...with the flag for the row it was aimed at",
      "the second row writes the other field",
      "enter steps the value to the next rung of the row's own ladder",
      "left steps the value down the ladder",
      "a stored value off the ladder steps UP to the first rung above it",
      "...and DOWN to the first rung below it",
      "a press does not move the value on screen; the file does",
    ],
  },
  "row-count-is-the-tallest-page": {
    why: "the pointer hit test uses the tallest page's row count rather than the open page's, so a "
       + "press in the band where Appearance's third row would be — on the two-row Screen saver "
       + "page — answers row 2. `SAVER_ROWS[2]` is undefined, so the press reaches a row that is "
       + "not drawn and does nothing at all: the live-looking-control defect, in the one band a "
       + "reader cannot see is different from the others",
    patch: {
      at: "src/bin/control.mjs",
      find: "        const n = CONTROL_METRICS.rowAtPoint(at.x, at.y, rowCount());",
      with: "        const n = CONTROL_METRICS.rowAtPoint(at.x, at.y);",
    },
    moves: [
      "a press below the last row of a short page reaches nothing",
    ],
  },
  "cursor-is-carried-between-pages": {
    why: "the cursor is carried across a page switch rather than clamped into the new page. A "
       + "reader on Appearance's third row who presses tab lands on Screen saver row 2, which is "
       + "not drawn — so the focus ring is nowhere on screen and Enter reaches `undefined`. Nothing "
       + "throws, because `step` checks its row; the panel simply stops responding to the keyboard",
    patch: {
      at: "src/bin/control.mjs",
      find: "    cursor = Math.min(cursor, PAGES[n].rows.length - 1);",
      with: "",
    },
    moves: [
      "a tab from a long page's last row leaves the cursor on a row the short page draws",
    ],
  },
  "one-signal-reloads-one-setting": {
    why: "the signal handler is `applyScheme() || applyTimings()`, so `||` skips the right side "
       + "whenever the scheme moved. One signal arrives for either file, so a scheme switch now "
       + "leaves the Screen saver page showing a stale timing until something else moves. It is the "
       + "short-circuit that makes it invisible: every clause about either setting alone passes",
    patch: {
      at: "src/bin/control.mjs",
      find: "        const schemeMoved = applyScheme();\n        const timingsMoved = applyTimings();",
      with: "        const schemeMoved = applyScheme() || applyTimings();\n"
          + "        const timingsMoved = false;",
    },
    moves: [
      "a signal re-reads the timings and the row follows the file",
    ],
  },
};

const control = (() => {
  const i = argv.indexOf("--control");
  return i < 0 ? "" : String(argv[i + 1] || "");
})();

if (argv.includes("--controls")) {
  for (const [name, spec] of Object.entries(CONTROLS)) {
    console.log(`--control ${name}`);
    console.log(`    ${spec.why}`);
    console.log(`    patches ${spec.patch.at}`);
    for (const m of spec.moves) console.log(`    moves: ${m}`);
  }
  process.exit(0);
}

let panel = shipped;
let patchedDir = "";
if (control) {
  const spec = CONTROLS[control];
  if (!spec) {
    console.error(`gate: no control named ${JSON.stringify(control)}`);
    process.exit(2);
  }
  const at = nodePath.join(process.cwd(), spec.patch.at);
  const src = fs.readFileSync(at, "utf8");
  const hits = src.split(spec.patch.find).length - 1;
  if (hits !== 1) {
    console.error(`gate: --control ${control}'s needle appears ${hits} times in ${spec.patch.at}, `
      + "not once, so it would patch a tree it was not written against");
    process.exit(2);
  }
  patchedDir = fs.mkdtempSync(nodePath.join(os.tmpdir(), "control-panel-"));
  const out = nodePath.join(patchedDir, "control.mjs");
  fs.writeFileSync(out, src.split(spec.patch.find).join(spec.patch.with));
  panel = await import(out);
}

const M = panel.CONTROL_METRICS;

/* ---- the clauses ----------------------------------------------------------------------------- */

let failed = 0;
let total = 0;
const moved = new Set();

function clause(name, ok, detail = "") {
  total += 1;
  if (ok) {
    if (!control) console.log(`  [ ok ] ${name}`);
    return;
  }
  moved.add(name);
  failed += 1;
  console.log(`  [FAIL] ${name}${detail ? `  -- ${detail}` : ""}`);
}

const is = (name, got, want) =>
  clause(name, JSON.stringify(got) === JSON.stringify(want),
    `${JSON.stringify(got)} != ${JSON.stringify(want)}`);

/* ---- the double -------------------------------------------------------------------------------
 *
 * The two setting files go through the REAL `src/libos/std.mjs`, which is the code under test as
 * much as the panel is. The event script is delivered one batch per `win.read`; when it runs out the
 * poll reports `POLLHUP`, which the panel reads as the window going away and leaves its loop — the
 * honest end, since this program has no ceiling short enough to wait for and `q` would make every
 * clause depend on the key handler it is sometimes the subject of.
 */
function makeEnv({ script, args = [], files = new Map() }) {
  const stdout = [];
  const stderr = [];
  const open = [];
  const spawned = [];
  const signals = [];
  let batch = 0;
  let clientSent = false;

  const fsFacade = {
    open: (p, flags) => {
      const write = (flags & 3) !== 0;
      if (!write) {
        if (!files.has(p)) return -abi.ENOENT;
        open.push({ path: p, at: 0, data: files.get(p) });
        return open.length + 2;
      }
      files.set(p, new Uint8Array(0));
      open.push({ path: p, at: 0, data: null, write: true });
      return open.length + 2;
    },
    read: (fd, buf, off, len) => {
      const h = open[fd - 3];
      if (!h || !h.data) return 0;
      const n = Math.min(len, h.data.length - h.at);
      buf.set(h.data.subarray(h.at, h.at + n), off);
      h.at += n;
      return n;
    },
    write: (fd, b) => {
      const h = open[fd - 3];
      if (!h || !h.write) return -abi.EINVAL;
      const was = files.get(h.path) || new Uint8Array(0);
      const next = new Uint8Array(was.length + b.length);
      next.set(was, 0);
      next.set(b, was.length);
      files.set(h.path, next);
      return b.length;
    },
    close: (fd) => { open[fd - 3] = null; return 0; },
    fsync: () => 0,
    stat: (p) => {
      if (p === HOME) return { mode: 0o040000 | 0o755, size: 0 };
      if (files.has(p)) return { mode: 0o100000 | 0o644, size: files.get(p).length };
      return -abi.ENOENT;
    },
  };

  const env = {
    write: (fd, b) => {
      (fd === 2 ? stderr : stdout).push(new TextDecoder().decode(b));
      return b.length;
    },
    fs: fsFacade,
    proc: {
      sigaction: () => 0,
      /** Every spawn is RECORDED AND NOT RUN, which is the whole measurement: this program's effect
       *  is an argv, so the argv is the artifact. A double that ran the setter would be testing the
       *  setter, which `bench/m38-screensaver/timings.mjs` already does. */
      spawn: (path, av) => { spawned.push({ path, argv: av }); return 500 + spawned.length; },
      kill: (pid, sig) => { signals.push({ pid, sig }); return 0; },
      envGet: () => null,
    },
    tty: {
      poll: (set) => {
        if (!clientSent || batch < script.length) {
          return { nready: 1, fds: set.map((p) => ({ fd: p.fd, revents: POLLIN })) };
        }
        return { nready: 1, fds: set.map((p) => ({ fd: p.fd, revents: POLLHUP })) };
      },
    },
    win: {
      create: () => ({ fd: 100, win: 1 }),
      surface: () => 0,
      read: () => {
        /* THE CLIENT BOX FIRST AND AT dpr 1, because every point the script carries is in CSS px and
         * `cssPointAt` divides by the ratio the last `WEV_CLIENT` reported. At any other ratio the
         * press targets below would be off by that factor — which would land them in a different row
         * and leave every clause asserting about a row nobody aimed at. */
        if (!clientSent) {
          clientSent = true;
          return [{ type: WEV_CLIENT, mods: 0, a: M.WIN_W, b: M.WIN_H, c: dprFixed(1) }];
        }
        return batch < script.length ? script[batch++] : [];
      },
      draw: () => 0,
      destroy: () => 0,
    },
    std,
    pid: 9,
    argv: ["control", ...args],
    envp: {},
  };
  return { env, stdout, stderr, spawned, signals, files };
}

function drive(spec) {
  const made = makeEnv(spec);
  const account = panel.run(made.env);
  return { ...made, account, out: made.stdout.join(""), err: made.stderr.join("") };
}

/**
 * One key press, as the record the ABI delivers for a byte — built through `packKeyBytes`, which is
 * `keyBytesOf`'s declared inverse.
 *
 * NOT BY HAND, and the first draft was: `{a: text.charCodeAt(0), b: 0}` looks like the obvious
 * record and is the wrong one. `a` is the BYTE COUNT and `b` carries the bytes, so a hand-built
 * record puts 9 in `a` for a tab, `keyBytesOf` reads 9 as "nine bytes", refuses it as out of range
 * and answers empty — the key reaches the program as neither a keysym nor a character and the
 * program correctly does nothing. Four clauses failed that way, over a panel whose key handling was
 * right, while the keysym clauses beside them passed and made it look like a byte-path defect in the
 * program.
 */
const key = (text) => ({
  type: WEV_KEY, mods: 0, c: 0,
  ...abi.packKeyBytes(new TextEncoder().encode(text)),
});
/** One arrow, as the record the ABI delivers for a keysym. `a` must be 0 — that is the
 *  discriminator between the two spaces (constraint 299), and a non-zero `a` makes `keysymOf`
 *  answer nothing and the key read as a character. */
const arrow = (sym) => ({ type: WEV_KEY, mods: 0, a: 0, b: 0, c: sym });
/** A left press at a point in CSS px, with the primary button in `c` — `pointerAt` reads the
 *  browser's own `event.buttons` mask out of that word and the panel tests bit 0. */
const press = (x, y) => ({ type: WEV_POINTER, mods: WPTR_DOWN, a: x, b: y, c: 1 });

/** The middle of row `n`, in CSS px, through the program's OWN metrics. A restated y would be this
 *  probe's opinion of where a row is and not the program's — and the strip this change inserts above
 *  the rows is exactly the sort of edit that moves one and not the other. */
const rowMid = (n) => {
  const b = M.rowBox(n);
  return [b.x + 20, b.y + Math.round(b.h / 2) - 2];
};
/** And the middle of tab `n`. */
const tabMid = (n) => {
  const b = M.tabBox(n);
  return [b.x + Math.round(b.w / 2), b.y + Math.round(b.h / 2)];
};

const savedAs = (rec) => new Map([[std.saverPathFor(HOME),
  new TextEncoder().encode(abi.formatSaverText(rec))]]);

// ---- the strip -------------------------------------------------------------------------------

{
  is("there are two pages, and the saver's is one of them",
    M.pages, ["Appearance", "Screen saver"]);
  /* `tabAtPoint` IS `tabBox`' DECLARED INVERSE, asserted over every tab rather than over one: an
   * inverse that holds for tab 0 and not tab 1 is an off-by-one in the x accumulation, which is the
   * shape a strip gets wrong. */
  const roundTrip = M.pages.map((_, n) => {
    const [x, y] = tabMid(n);
    return M.tabAtPoint(x, y);
  });
  is("every tab's own middle answers that tab", roundTrip, M.pages.map((_, n) => n));
  /* AND THE GAP BETWEEN TWO TABS ANSWERS NOTHING, which is `rowAtPoint`'s rule (320): a hit test
   * must select nothing where a reader aimed at nothing, and rounding to the nearer tab would switch
   * a page off a press that missed. */
  const a = M.tabBox(0);
  clause("the gap between two tabs selects neither",
    M.tabAtPoint(a.x + a.w + Math.floor(M.TAB_GAP / 2), a.y + 2) === -1,
    `gap at x ${a.x + a.w + Math.floor(M.TAB_GAP / 2)}`);
  /* THE STRIP DOES NOT OVERLAP THE ROWS, which is what lets the pointer branch test the tab first
   * without that order being a tie-break. */
  clause("no tab overlaps the first row's band",
    M.tabBox(M.pages.length - 1).y + M.TAB_H <= M.rowsTop(),
    `strip ends ${M.tabBox(0).y + M.TAB_H}, rows start ${M.rowsTop()}`);
}

// ---- reaching the page -------------------------------------------------------------------------

{
  const r = drive({ script: [[key("\t")]] });
  is("tab opens the next page", [r.account.page, r.account.pageSwitches], [1, 1]);
}

{
  const r = drive({ script: [[press(...tabMid(1))]] });
  is("a press on the strip opens that page", [r.account.page, r.account.pageSwitches], [1, 1]);
}

{
  const r = drive({ script: [], args: ["--page", "saver"] });
  is("--page opens the saver's page without a gesture",
    [r.account.page, r.account.pageSwitches], [1, 0]);
}

{
  /* THE CURSOR IS CLAMPED INTO THE SHORT PAGE. End on Appearance puts it on row 2; the Screen saver
   * page has two rows, so a carried cursor would point at a row that is not drawn. */
  const r = drive({ script: [[arrow(abi.WKEY_END)], [key("\t")]] });
  is("a tab from a long page's last row leaves the cursor on a row the short page draws",
    [r.account.page, r.account.cursor], [1, 1]);
}

{
  /* A PRESS BELOW THE LAST ROW OF THE SHORT PAGE. The band where Appearance's third row sits is
   * empty on the Screen saver page, and a press there must reach nothing — not row 2, which is
   * `SAVER_ROWS[2]` and undefined.
   *
   * THE CURSOR IS THE WITNESS AND "NOTHING WAS SPAWNED" IS NOT. The first draft read
   * `[stepped, spawned] === [0, 0]` and HELD under `--control row-count-is-the-tallest-page`, which
   * is the world this clause is named for: the hit test answers 2, `step` looks up `SAVER_ROWS[2]`,
   * finds `undefined` and returns false — so nothing is spawned in EITHER world and the clause was
   * blind to the one it was written against. What does differ is the cursor, which the pointer
   * branch moves BEFORE it calls `choose`: the broken world leaves the focus ring on a row that is
   * not drawn, and the next Enter then reaches nothing either. */
  const r = drive({
    script: [[press(...rowMid(2))]],
    args: ["--page", "saver"],
  });
  is("a press below the last row of a short page reaches nothing",
    [r.account.stepped.length, r.spawned.length, r.account.cursor], [0, 0, 0]);
}

// ---- the rows, and what a press there does -----------------------------------------------------

{
  const r = drive({
    script: [[press(...rowMid(0))]],
    args: ["--page", "saver"],
  });
  clause("a press on a saver row spawns the program that owns the setting",
    r.spawned.length === 1 && r.spawned[0].path === "/usr/bin/screensaver",
    JSON.stringify(r.spawned));
  /* THE FLAG IS THE ROW'S OWN, which is the clause a probe reading only "it spawned" would miss: the
   * two rows write two different fields and both are a plausible number of seconds, so a row wired
   * to the wrong flag is invisible in every other reading. */
  is("...with the flag for the row it was aimed at",
    r.spawned.length === 1 ? r.spawned[0].argv.slice(0, 2) : r.spawned,
    ["screensaver", "--set-blank"]);
}

{
  const r = drive({
    script: [[arrow(WKEY_DOWN)], [press(...rowMid(1))]],
    args: ["--page", "saver"],
  });
  is("the second row writes the other field",
    r.spawned.length === 1 ? r.spawned[0].argv.slice(0, 2) : r.spawned,
    ["screensaver", "--set-wake"]);
}

{
  /* THE STEP IS THE NEXT RUNG UP AND NOT AN INCREMENT, read against the ladder the program declares
   * rather than against a number written here — a ladder edited in one place and asserted in another
   * is the drift this clause exists to refuse. */
  const steps = M.saverSteps[0];
  const from = steps.indexOf(SAVER_BLANK_AFTER_S);
  const r = drive({
    script: [[key("\n")]],
    args: ["--page", "saver"],
    files: savedAs({ blankAfterS: SAVER_BLANK_AFTER_S, wakeAfterS: SAVER_WAKE_AFTER_S }),
  });
  is("enter steps the value to the next rung of the row's own ladder",
    r.spawned.length === 1 ? Number(r.spawned[0].argv[2]) : r.spawned, steps[from + 1]);
}

{
  // Left steps DOWN, which is the half an "enter advances" clause cannot see.
  const steps = M.saverSteps[0];
  const from = steps.indexOf(SAVER_BLANK_AFTER_S);
  const r = drive({
    script: [[arrow(WKEY_LEFT)]],
    args: ["--page", "saver"],
    files: savedAs({ blankAfterS: SAVER_BLANK_AFTER_S, wakeAfterS: SAVER_WAKE_AFTER_S }),
  });
  is("left steps the value down the ladder",
    r.spawned.length === 1 ? Number(r.spawned[0].argv[2]) : r.spawned, steps[from - 1]);
}

{
  /* AN ARROW ON THE SCHEME PAGE STEPS NOTHING, because a scheme row holds no value. The clause is
   * about a control that must NOT exist: a panel that spawned something here would be acting on a
   * row whose state is a choice among three and not a number. */
  const r = drive({ script: [[arrow(WKEY_RIGHT)], [arrow(WKEY_LEFT)]] });
  is("left and right do nothing on a page whose rows hold no value",
    [r.account.stepped.length, r.spawned.length], [0, 0]);
}

{
  /* A VALUE OFF THE LADDER STEPS TO THE RUNG EITHER SIDE OF IT, AND BOTH SIDES ARE ASSERTED BY
   * NAME. 45 s is legal — a reader can type `screensaver --set-blank 45` — and `indexOf` answers -1
   * for it, so a naive step would send them to 10 s, the shortest timeout there is.
   *
   * THE EXACT RUNG AND NOT `to > 45`, WHICH IS WHY THIS CLAUSE IS TWO. The form before this asserted
   * only "a neighbouring rung, not the bottom" and passed over a step that answered 120 — the rung
   * ABOVE the neighbour — because 120 is also greater than 45. A critic found the off-by-one the
   * clause was written to catch. The rungs are read out of the program's own ladder rather than
   * spelled here, so editing `SAVER_ROWS` moves the expectation with it. */
  const ladder = M.saverSteps[0];
  const wantUp = ladder.find((s) => s > 45);
  const wantDown = [...ladder].reverse().find((s) => s < 45);
  const files = savedAs({ blankAfterS: 45, wakeAfterS: 1 });
  const up = drive({ script: [[key("\n")]], args: ["--page", "saver"], files });
  const down = drive({ script: [[arrow(WKEY_LEFT)]], args: ["--page", "saver"], files });
  const toUp = up.spawned.length === 1 ? Number(up.spawned[0].argv[2]) : -1;
  const toDown = down.spawned.length === 1 ? Number(down.spawned[0].argv[2]) : -1;
  clause("a stored value off the ladder steps UP to the first rung above it",
    toUp === wantUp, `45 s stepped up to ${toUp} s, wanted ${wantUp}`);
  clause("...and DOWN to the first rung below it",
    toDown === wantDown, `45 s stepped down to ${toDown} s, wanted ${wantDown}`);
}

// ---- what the row SHOWS, which is the file and never the press ---------------------------------

{
  /* THE PANEL DOES NOT MOVE ITS OWN VALUE. After a press the row must still read what the file says,
   * because the write is the spawned program's and may be refused. This is the same rule the scheme
   * page's mark follows (constraint 449) and it is the one a settings page gets wrong by being
   * helpful. */
  const r = drive({
    script: [[key("\n")]],
    args: ["--page", "saver"],
    files: savedAs({ blankAfterS: 20, wakeAfterS: 1 }),
  });
  is("a press does not move the value on screen; the file does",
    [r.account.blankAfterS, r.spawned.length], [20, 1]);
}

{
  /* AND THE RE-READ IS WHAT MOVES IT. The file changes under the panel — which is what the spawned
   * setter does — and a signal arrives; the row must follow. `poll` answering -EINTR is how a signal
   * reaches this loop, so the script is empty and the files move between the two reads. */
  const files = savedAs({ blankAfterS: 20, wakeAfterS: 1 });
  const made = makeEnv({ script: [], args: ["--page", "saver"], files });
  let polls = 0;
  made.env.tty.poll = (set) => {
    polls += 1;
    if (polls === 1) {
      files.set(std.saverPathFor(HOME),
        new TextEncoder().encode(abi.formatSaverText({ blankAfterS: 600, wakeAfterS: 1 })));
      return -abi.EINTR;
    }
    return { nready: 1, fds: set.map((p) => ({ fd: p.fd, revents: POLLHUP })) };
  };
  const account = panel.run(made.env);
  is("a signal re-reads the timings and the row follows the file",
    [account.blankAfterS, account.saverReloads], [600, 1]);
}

{
  // The defaults the owner asked for are what an unset session shows.
  const r = drive({ script: [], args: ["--page", "saver"] });
  is("an unset session shows the owner's own defaults",
    [r.account.blankAfterS, r.account.wakeAfterS, r.account.saverFromFile],
    [SAVER_BLANK_AFTER_S, SAVER_WAKE_AFTER_S, false]);
  is("...which are twenty seconds and one second",
    [SAVER_BLANK_AFTER_S, SAVER_WAKE_AFTER_S], [20, 1]);
  /* AND BOTH ARE ON THEIR OWN LADDER, so the first press on either row does not move a reader to a
   * value they never chose. `src/bin/control.mjs` refuses to load otherwise; this clause is what
   * says so out loud, a module that throws at load being a failure nothing else here reports. */
  clause("...and each default is a rung its row can show",
    M.saverSteps[0].includes(SAVER_BLANK_AFTER_S)
      && M.saverSteps[1].includes(SAVER_WAKE_AFTER_S),
    `${JSON.stringify(M.saverSteps)}`);
}

{
  // `--no-spawn` is the control inside the program: the panel says what it would have run.
  const r = drive({
    script: [[key("\n")]],
    args: ["--page", "saver", "--no-spawn"],
  });
  clause("--no-spawn runs nothing and says which argv it withheld",
    r.spawned.length === 0 && r.account.stepped.length === 1 && r.account.noSpawn === true,
    `${r.spawned.length} spawned, ${r.account.stepped.length} stepped`);
}

/* ---- the verdict ---------------------------------------------------------------------------- */

if (patchedDir) fs.rmSync(patchedDir, { recursive: true, force: true });

if (control) {
  const spec = CONTROLS[control];
  const declared = new Set(spec.moves);
  const held = spec.moves.filter((m) => !moved.has(m));
  const strays = [...moved].filter((m) => !declared.has(m));
  console.log(`\n--control ${control}`);
  console.log(`  ${spec.why}`);
  for (const m of spec.moves) console.log(`  ${moved.has(m) ? "moved" : "DID NOT MOVE"}: ${m}`);
  let bad = 0;
  if (held.length) {
    console.log(`\ngate: ${held.length} declared clause(s) HELD under this control, so whatever it `
      + "breaks is not what it is named for:");
    for (const m of held) console.log(`  ${m}`);
    bad = 1;
  }
  if (strays.length) {
    console.log(`\ngate: ${strays.length} clause(s) moved that this control does not declare, so `
      + "its reach is wider than its name:");
    for (const m of strays) console.log(`  ${m}`);
    bad = 1;
  }
  console.log(bad ? "FAILED" : "ok");
  process.exit(bad);
}

console.log(`${total - failed} of ${total} clause(s) as wanted`);
console.log(failed ? "FAILED" : "ok");
process.exit(failed ? 1 : 0);
