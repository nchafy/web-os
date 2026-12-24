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
// writes nothing. It spawns `screensaver --set-sleep`, which writes the file and signals every live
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
  WEV_KEY, WEV_POINTER, WEV_CLIENT, WEV_ITEM,
  WPTR_DOWN, WPTR_MOVE,
  WKEY_UP, WKEY_DOWN, WKEY_LEFT, WKEY_RIGHT,
  SAVER_SLEEP_AFTER_S, SAVER_WAKE_AFTER_S,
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
      find: "    const pid = env.proc.spawn(path, [SAVER_PROG, row.set, String(seconds), "
          + "\"--quiet\"]);",
      with: "    std.writeSaver(env, saverPath, { ...timings, [row.key]: seconds });\n"
          + "    const pid = 0;",
    },
    /* IT MOVES EVERY ARGV CLAUSE AND THAT IS THE POINT, not a sign the control is too broad: this
     * program's whole effect IS an argv, so a world in which it writes instead reaches every clause
     * that reads one. A control declaring two of the nine would be claiming a narrower subject than
     * it has.
     *
     * AND IT MOVES NO DROPDOWN CLAUSE, which is the edge of the subject and was over-declared at
     * first. `...counted as a pick and not as a dismissal` HELD here and the gate refused the run:
     * the popup is raised, the pick comes back and the count rises identically whether the write is
     * a spawn or a direct write — what this control breaks is where the bytes go and nothing about
     * the control a reader operates. */
    moves: [
      "picking an option spawns the program that owns the setting",
      "...with the flag for the row it was aimed at",
      "...and the seconds of the option at the index that came back",
      "the second row's dropdown writes the other field",
      "right moves the value to the next option without opening the dropdown",
      "left moves it to the previous one",
      "a stored value off the list moves UP to the first option above it",
      "...and DOWN to the first option below it",
      "picking an option does not move the value on screen; the file does",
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
  "pick-is-the-rows-own-value": {
    why: "the pick is resolved against the row's CURRENT value stepped by one instead of against the "
       + "index the kernel returned, which is the shape a dropdown gets wrong while looking entirely "
       + "correct: the popup opens, every option is drawn, a reader chooses `30 minutes` and the row "
       + "comes back one step from where it was. Choosing the option already in force then changes "
       + "the setting, and choosing anything else changes it to the wrong thing — and with the list "
       + "ordered the way a reader expects, the answer is always a plausible number of seconds",
    patch: {
      at: "src/bin/control.mjs",
      find: "    const seconds = open.options[picked.index];",
      with: "    const seconds = open.options[Math.min(open.options.length - 1,\n"
          + "      open.options.indexOf(timings[SAVER_ROWS[open.row].key]) + 1)];",
    },
    /* IT MOVES ONE CLAUSE AND THE NARROWNESS IS THE VALUE. The popup is still raised with the right
     * rows at the right point, the pick is still counted, a dismissal is still a dismissal, the
     * right flag is still written and the arrows still work — only WHICH seconds arrive is wrong.
     * That is why the index clause picks the LAST option: at index 0 this control and a correct
     * panel would agree. */
    moves: [
      "...and the seconds of the option at the index that came back",
    ],
  },
  "menu-anchored-on-the-row": {
    why: "the dropdown opens at the ROW's own corner instead of the value column's, which is the "
       + "defect `src/bin/editor.mjs` actually shipped (396): a popup the kernel draws perfectly over "
       + "the wrong point looks exactly like a popup, nothing is raised anywhere, and the reader gets "
       + "a list of seconds over the title of the thing it belongs to rather than under the value it "
       + "changes",
    patch: {
      at: "src/bin/control.mjs",
      find: "    x: VALUE_X, y: ROWS_TOP + n * ROW_H + ROW_H,",
      with: "    x: PAD, y: ROWS_TOP + n * ROW_H,",
    },
    /* IT MOVES THE ANCHOR CLAUSE AND NOTHING ELSE, which is the whole point of having it beside
     * `pick-is-the-rows-own-value`: the popup is raised, the rows are right, the pick comes back and
     * the right seconds are written — the only thing wrong is WHERE a reader is looking. A probe
     * that asserted a menu was raised and stopped there would pass over the entire broken world, and
     * the anchor clause is derived from the program's own `valueMenuAt` rather than a point spelled
     * in this file, so the patch has to move the expression and not just the digits. */
    moves: [
      "...at the value column's own corner",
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
  /** Every `win_menu` raise, in order: the rows offered and the point they opened at. */
  const menus = [];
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
      /**
       * THE DROPDOWN, RECORDED AND NOT DRAWN — the kernel's half is a popup the PAGE paints, and a
       * process may not paint its own (constraint 308), so what a probe can hold is the rows and the
       * point handed over. Both are the artifact: the rows are what a reader is offered and the
       * point is where it opens, and `src/bin/editor.mjs` shipped a correct popup over the wrong
       * point with nothing raised anywhere (396).
       *
       * IT REFUSES A ZERO-LENGTH REGION WITH -ENOENT, which the kernel does (constraint 223) and is
       * the one refusal this double would otherwise be GENTLER about (98): a row table that came out
       * empty would raise a popup here and -ENOENT in the kernel, so the probe would score an empty
       * dropdown as a working one.
       */
      menu: (fd, x, y, rows) => {
        if (!Array.isArray(rows) || rows.length === 0) return -abi.ENOENT;
        if (rows.length > abi.WIN_ITEM_CAP) return -abi.EINVAL;
        menus.push({ fd, x, y, labels: rows.map((r) => r.label), flags: rows.map((r) => r.flags) });
        /* THE ROW COUNT AND NOT 0, which is what `WinMgr.menu` returns. The panel only tests
         * `rc < 0`, so both pass — and that is exactly why the double returns the kernel's value:
         * a double is not allowed to be the reason a future `rc > 0` branch reads as correct (98). */
        return rows.length;
      },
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
  return { env, stdout, stderr, spawned, signals, files, menus };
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

/**
 * One pick out of an open dropdown, as the record the kernel sends.
 *
 * `WITEM_CONTEXT` IN `c` AND NOT IN `b`, which is `itemAt`'s own reading — `where` is `ev.c` — and
 * putting it in `b` is what the first draft did. The panel then ignored every pick, correctly, and
 * six clauses failed over a dropdown that worked: a record built by hand with a plausible field is
 * this probe's second one, after `key`'s byte count below.
 *
 * `a` IS WRITTEN WITH `getUint32` AT THE OTHER END, so a dismissal has to ride as an unsigned word
 * and `itemAt` is the signed accessor that reads it back (constraint 225). `-1 >>> 0` is how a
 * dismissal is spelled here, and spelling it `-1` makes `itemAt` answer 4294967295.
 */
const pickItem = (index) => ({
  type: WEV_ITEM, mods: 0, a: index < 0 ? (index >>> 0) : index, b: 0, c: abi.WITEM_CONTEXT,
});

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

// ---- the rows: a press raises a dropdown, and a pick is what writes --------------------------

{
  /* A PRESS RAISES AND DOES NOT WRITE, which is the whole shape of the control. A panel that spawned
   * on the press would have skipped the reader's choice entirely — and `spawned.length === 0` is
   * asserted beside the raise for that reason, since a dropdown that ALSO writes on opening is the
   * defect a clause reading only `menus` cannot see. */
  const r = drive({
    script: [[press(...rowMid(0))]],
    args: ["--page", "saver"],
  });
  is("a press on a saver row raises its dropdown and writes nothing yet",
    [r.menus.length, r.spawned.length, r.account.menus], [1, 0, 1]);
  /* THE ROWS OFFERED ARE THE ROW'S OWN OPTIONS, AS WORDS. Read against the program's own table
   * through its own formatter, so a list edited in one place and asserted in another cannot drift —
   * and asserting the LABELS rather than the count is what separates "eight rows" from "the eight
   * values this row actually has". */
  is("...offering every option the row declares, in the words the row shows",
    r.menus.length === 1 ? r.menus[0].labels : r.menus,
    M.saverOptions[0].map((s) => M.saverLabel(s)));
  /* EVERY ROW CARRIES `WITEM_CONTEXT`, AND THIS IS AN ASSERTION ABOUT A DECLARATION RATHER THAN
   * ABOUT BEHAVIOUR — stated plainly, because the first draft of this probe claimed otherwise and
   * built a control on the claim. `WinMgr.menu` validates only the count, and `activateItem` takes
   * `where` from the PAGE's own word and reads the row's flags only for `WITEM_SEPARATOR` and
   * `WITEM_DISABLED`. So rows handed over with `flags: 0` still raise a popup a reader can pick
   * from, and a control patching the flag out moved exactly nothing: a lever that cannot move,
   * which is the species `CLAUDE.md` names and which this probe nearly shipped one of. What the
   * clause is worth is the publisher's statement being present and consistent — it is what a reader
   * of this file goes on when asking which list an index belongs to (constraint 460). */
  clause("...with every row marked as an open menu's, not a published list's",
    r.menus.length === 1 && r.menus[0].flags.every((f) => (f & abi.WITEM_CONTEXT) !== 0),
    JSON.stringify(r.menus.length === 1 ? r.menus[0].flags : r.menus));
  /* WHERE IT OPENS, AS A RELATION BETWEEN TWO METRICS THE ANCHOR DOES NOT OWN — which is the second
   * thing this probe got wrong about its own subject. The first form read
   * `[menus[0].x, menus[0].y] === valueMenuAt(0)`, and `--control menu-anchored-on-the-row` moved it
   * NOT AT ALL: the program computes both sides, so patching `valueMenuAt` moved the reading and the
   * expectation together. A clause comparing a program's own answer against the same program's own
   * answer is a tautology that inverts, fires and verifies nothing.
   *
   * `VALUE_X` AND `rowBox` ARE SEPARATELY DERIVED and the patch reaches neither, so this says what a
   * reader would say: the popup opens at the value's own column and below the row it belongs to.
   * The editor's anchor was a constant and opened 28.5 px above the field it changed, with nothing
   * raised anywhere (396) — a popup the kernel draws correctly over the wrong point looks exactly
   * like a popup. */
  const band = M.rowBox(0);
  is("...at the value column's own corner",
    r.menus.length === 1 ? [r.menus[0].x, r.menus[0].y] : r.menus,
    [M.VALUE_X, band.y + band.h]);
}

{
  /* AND THE PICK IS WHAT WRITES. Two batches: the press that raises, then the kernel's answer. */
  const steps = M.saverOptions[0];
  const r = drive({
    script: [[press(...rowMid(0))], [pickItem(steps.length - 1)]],
    args: ["--page", "saver"],
  });
  clause("picking an option spawns the program that owns the setting",
    r.spawned.length === 1 && r.spawned[0].path === "/usr/bin/screensaver",
    JSON.stringify(r.spawned));
  /* THE FLAG IS THE ROW'S OWN, which is the clause a probe reading only "it spawned" would miss: the
   * two rows write two different fields and both are a plausible number of seconds, so a row wired
   * to the wrong flag is invisible in every other reading. */
  is("...with the flag for the row it was aimed at",
    r.spawned.length === 1 ? r.spawned[0].argv.slice(0, 2) : r.spawned,
    ["screensaver", "--set-sleep"]);
  /* THE SECONDS ARE THE OPTION AT THAT INDEX AND NOT THE ROW'S CURRENT VALUE. The LAST option is
   * picked on purpose: index 0 would agree with a panel that ignored the index entirely, and the
   * default sits in the middle of the list, so an off-by-one is visible at the end and nowhere
   * else. */
  is("...and the seconds of the option at the index that came back",
    r.spawned.length === 1 ? Number(r.spawned[0].argv[2]) : r.spawned, steps[steps.length - 1]);
  is("...counted as a pick and not as a dismissal",
    [r.account.picks, r.account.dismissals], [1, 0]);
}

{
  /* A DISMISSED DROPDOWN WRITES NOTHING, and it is counted apart. A reader who opens a menu and
   * presses Escape has chosen nothing, which is not the same event as a reader who never opened one
   * — and a panel that wrote on dismissal would change a setting nobody touched. `index < 0` is the
   * dismissal and not `=== -1` (constraint 307). */
  const r = drive({
    script: [[press(...rowMid(0))], [pickItem(-1)]],
    args: ["--page", "saver"],
  });
  is("a dismissed dropdown writes nothing and is counted as a dismissal",
    [r.spawned.length, r.account.dismissals, r.account.picks], [0, 1, 0]);
}

{
  /* AN ITEM WITH NO OPEN MENU IS IGNORED. The kernel is the only sender, so this is not a defence
   * against a reader — it is the clause that says the panel resolves a pick against the list it
   * HANDED OVER and holds none when there is no popup. A panel keying off the row's current value
   * instead would act on this record. */
  const r = drive({
    script: [[pickItem(0)]],
    args: ["--page", "saver"],
  });
  is("an item arriving with no dropdown open does nothing",
    [r.spawned.length, r.account.picks, r.account.dismissals], [0, 0, 0]);
}

{
  const r = drive({
    script: [[arrow(WKEY_DOWN)], [press(...rowMid(1))], [pickItem(0)]],
    args: ["--page", "saver"],
  });
  is("the second row's dropdown writes the other field",
    r.spawned.length === 1 ? r.spawned[0].argv.slice(0, 2) : r.spawned,
    ["screensaver", "--set-wake"]);
}

// ---- the keyboard's route, which is the arrows and not the dropdown ----------------------------

{
  /* RIGHT MOVES THE VALUE WITHOUT OPENING ANYTHING, which is a closed combo box's own behaviour and
   * the only path to a timing a keyboard has: the popup is the page's and takes a pointer. The
   * expectation is read against the option list the program declares rather than a number written
   * here — a list edited in one place and asserted in another is the drift this refuses.
   *
   * `menus.length === 0` IS PART OF IT. An arrow that opened the dropdown and then wrote would reach
   * the same value and satisfy every other reading, while putting a popup on the screen the reader
   * never asked for. */
  const steps = M.saverOptions[0];
  const from = steps.indexOf(SAVER_SLEEP_AFTER_S);
  const r = drive({
    script: [[arrow(WKEY_RIGHT)]],
    args: ["--page", "saver"],
    files: savedAs({ sleepAfterS: SAVER_SLEEP_AFTER_S, wakeAfterS: SAVER_WAKE_AFTER_S }),
  });
  is("right moves the value to the next option without opening the dropdown",
    [r.spawned.length === 1 ? Number(r.spawned[0].argv[2]) : -1, r.menus.length],
    [steps[from + 1], 0]);
}

{
  // Left steps DOWN, which is the half a "right advances" clause cannot see.
  const steps = M.saverOptions[0];
  const from = steps.indexOf(SAVER_SLEEP_AFTER_S);
  const r = drive({
    script: [[arrow(WKEY_LEFT)]],
    args: ["--page", "saver"],
    files: savedAs({ sleepAfterS: SAVER_SLEEP_AFTER_S, wakeAfterS: SAVER_WAKE_AFTER_S }),
  });
  is("left moves it to the previous one",
    r.spawned.length === 1 ? Number(r.spawned[0].argv[2]) : r.spawned, steps[from - 1]);
}

{
  /* AN ARROW ON THE SCHEME PAGE MOVES NOTHING, because a scheme row holds no value. The clause is
   * about a control that must NOT exist: a panel that spawned something here would be acting on a
   * row whose state is a choice among three and not a number. */
  const r = drive({ script: [[arrow(WKEY_RIGHT)], [arrow(WKEY_LEFT)]] });
  is("left and right do nothing on a page whose rows hold no value",
    [r.account.stepped.length, r.spawned.length], [0, 0]);
}

{
  /* A VALUE OFF THE LIST MOVES TO THE OPTION EITHER SIDE OF IT, AND BOTH SIDES ARE ASSERTED BY
   * NAME. 45 s is legal — a reader can type `screensaver --set-sleep 45` — and `indexOf` answers -1
   * for it, so a naive step would send them to 10 s, the shortest timeout there is.
   *
   * THE EXACT OPTION AND NOT `to > 45`, WHICH IS WHY THIS CLAUSE IS TWO. The form before this
   * asserted only "a neighbouring option, not the bottom" and passed over a step that answered 120 —
   * the option ABOVE the neighbour — because 120 is also greater than 45. A critic found the
   * off-by-one the clause was written to catch. The options are read out of the program's own table
   * rather than spelled here, so editing `SAVER_ROWS` moves the expectation with it. */
  const ladder = M.saverOptions[0];
  const wantUp = ladder.find((s) => s > 45);
  const wantDown = [...ladder].reverse().find((s) => s < 45);
  const files = savedAs({ sleepAfterS: 45, wakeAfterS: 1 });
  const up = drive({ script: [[arrow(WKEY_RIGHT)]], args: ["--page", "saver"], files });
  const down = drive({ script: [[arrow(WKEY_LEFT)]], args: ["--page", "saver"], files });
  const toUp = up.spawned.length === 1 ? Number(up.spawned[0].argv[2]) : -1;
  const toDown = down.spawned.length === 1 ? Number(down.spawned[0].argv[2]) : -1;
  clause("a stored value off the list moves UP to the first option above it",
    toUp === wantUp, `45 s moved up to ${toUp} s, wanted ${wantUp}`);
  clause("...and DOWN to the first option below it",
    toDown === wantDown, `45 s moved down to ${toDown} s, wanted ${wantDown}`);
}

// ---- what the row SHOWS, which is the file and never the press ---------------------------------

{
  /* THE PANEL DOES NOT MOVE ITS OWN VALUE. After a press the row must still read what the file says,
   * because the write is the spawned program's and may be refused. This is the same rule the scheme
   * page's mark follows (constraint 449) and it is the one a settings page gets wrong by being
   * helpful. */
  const r = drive({
    script: [[key("\n")], [pickItem(M.saverOptions[0].length - 1)]],
    args: ["--page", "saver"],
    files: savedAs({ sleepAfterS: 20, wakeAfterS: 1 }),
  });
  is("picking an option does not move the value on screen; the file does",
    [r.account.sleepAfterS, r.spawned.length], [20, 1]);
}

{
  /* AND THE RE-READ IS WHAT MOVES IT. The file changes under the panel — which is what the spawned
   * setter does — and a signal arrives; the row must follow. `poll` answering -EINTR is how a signal
   * reaches this loop, so the script is empty and the files move between the two reads. */
  const files = savedAs({ sleepAfterS: 20, wakeAfterS: 1 });
  const made = makeEnv({ script: [], args: ["--page", "saver"], files });
  let polls = 0;
  made.env.tty.poll = (set) => {
    polls += 1;
    if (polls === 1) {
      files.set(std.saverPathFor(HOME),
        new TextEncoder().encode(abi.formatSaverText({ sleepAfterS: 600, wakeAfterS: 1 })));
      return -abi.EINTR;
    }
    return { nready: 1, fds: set.map((p) => ({ fd: p.fd, revents: POLLHUP })) };
  };
  const account = panel.run(made.env);
  is("a signal re-reads the timings and the row follows the file",
    [account.sleepAfterS, account.saverReloads], [600, 1]);
}

{
  // The defaults the owner asked for are what an unset session shows.
  const r = drive({ script: [], args: ["--page", "saver"] });
  is("an unset session shows the owner's own defaults",
    [r.account.sleepAfterS, r.account.wakeAfterS, r.account.saverFromFile],
    [SAVER_SLEEP_AFTER_S, SAVER_WAKE_AFTER_S, false]);
  is("...which are twenty seconds and one second",
    [SAVER_SLEEP_AFTER_S, SAVER_WAKE_AFTER_S], [20, 1]);
  /* AND BOTH ARE ON THEIR OWN LADDER, so the first press on either row does not move a reader to a
   * value they never chose. `src/bin/control.mjs` refuses to load otherwise; this clause is what
   * says so out loud, a module that throws at load being a failure nothing else here reports. */
  clause("...and each default is a rung its row can show",
    M.saverOptions[0].includes(SAVER_SLEEP_AFTER_S)
      && M.saverOptions[1].includes(SAVER_WAKE_AFTER_S),
    `${JSON.stringify(M.saverOptions)}`);
}

{
  // `--no-spawn` is the control inside the program: the panel says what it would have run.
  const r = drive({
    script: [[key("\n")], [pickItem(0)]],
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
